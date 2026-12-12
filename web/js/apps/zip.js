/* ZIP-архиватор: просмотр и безопасное извлечение локальных файлов */
'use strict';

Apps.register({
  id: 'zip', name: 'ZIP-архиватор', icon: 'zip', desc: 'Открытие и извлечение ZIP-архивов',
  keywords: 'zip архив архиватор распаковать извлечь',
  launch: args => openZip(args),
});

function openZip(args = {}) {
  const win = WM.open({ app: 'zip', title: 'ZIP-архиватор', width: 760, height: 520, minWidth: 440, minHeight: 340 });
  const b = win.body;
  b.innerHTML = `<div style="height:100%;display:flex;flex-direction:column;gap:12px;padding:16px;box-sizing:border-box">
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><div style="font-size:22px;font-weight:700">ZIP-архиватор</div><span class="muted" style="font-size:12px">Локальная распаковка</span><span class="spacer"></span><button class="btn sm z-open">Открыть ZIP</button><button class="btn sm primary z-extract" disabled>Извлечь всё</button></div>
    <div class="z-info muted" style="padding:12px;border:1px solid var(--border);border-radius:12px">Выберите ZIP-файл в Проводнике или нажмите «Открыть ZIP».</div>
    <div class="z-list" style="flex:1;min-height:80px;overflow:auto;border:1px solid var(--border);border-radius:12px;padding:8px"></div>
    <div class="muted" style="font-size:12px">Поддерживаются ZIP без шифрования (методы Store и Deflate). Извлечение выполняется в виртуальную файловую систему Windows 12.</div>
  </div>`;
  const info = $('.z-info', b), list = $('.z-list', b), extractBtn = $('.z-extract', b);
  let entries = [], archiveName = '', archivePath = '';

  function message(s) { info.textContent = s; }
  function bytesOf(path) {
    const v = FS.read(path);
    if (v instanceof Blob) return v.arrayBuffer();
    const blob = Blobs.blobOf(v);
    if (blob) return blob.arrayBuffer();
    if (typeof v === 'string' && v.startsWith('data:')) return fetch(v).then(r => r.arrayBuffer());
    throw new Error('Не удалось прочитать содержимое архива.');
  }
  function u16(d, o) { return d.getUint16(o, true); }
  function u32(d, o) { return d.getUint32(o, true); }
  async function inflate(data) {
    if (typeof DecompressionStream === 'undefined') throw new Error('В этой версии Android WebView нет поддержки Deflate ZIP. Обновите Android System WebView или Chrome.');
    let stream;
    try { stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')); }
    catch (_) { throw new Error('Этот Android WebView не поддерживает формат Deflate ZIP. Обновите Android System WebView или Chrome.'); }
    try { return new Uint8Array(await new Response(stream).arrayBuffer()); }
    catch (_) { throw new Error('Не удалось распаковать Deflate-поток. Архив может быть повреждён или использовать неподдерживаемое сжатие.'); }
  }
  async function parse(path) {
    archivePath = path; archiveName = FS.basename(path);
    message('Читаю архив…'); list.innerHTML = '';
    const buffer = await bytesOf(path);
    if (buffer.byteLength < 22) throw new Error('Файл слишком мал и не похож на ZIP-архив.');
    const d = new DataView(buffer), u8 = new Uint8Array(buffer);
    let eocd = -1;
    for (let i = Math.max(0, buffer.byteLength - 65557); i <= buffer.byteLength - 22; i++) {
      if (u32(d, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Не найден каталог ZIP. Архив повреждён или использует неподдерживаемый формат.');
    const count = u16(d, eocd + 10), centralSize = u32(d, eocd + 12), centralOff = u32(d, eocd + 16);
    if (count > 20000 || centralOff + centralSize > buffer.byteLength) throw new Error('Архив слишком сложный или повреждён.');
    entries = []; let off = centralOff, total = 0;
    const decoder = new TextDecoder();
    for (let i = 0; i < count; i++) {
      if (u32(d, off) !== 0x02014b50) throw new Error('Ошибка каталога ZIP.');
      const flags = u16(d, off + 8), method = u16(d, off + 10), crc = u32(d, off + 16), comp = u32(d, off + 20), size = u32(d, off + 24);
      const nl = u16(d, off + 28), el = u16(d, off + 30), cl = u16(d, off + 32), local = u32(d, off + 42);
      const nameBytes = u8.slice(off + 46, off + 46 + nl);
      const name = decoder.decode(nameBytes);
      off += 46 + nl + el + cl;
      if (!name || name.startsWith('/') || name.split('/').some(x => x === '..') || name.includes('\\')) continue;
      if (flags & 1) continue; // encrypted
      if (![0, 8].includes(method)) continue;
      total += size;
      if (total > 500 * 1024 * 1024) throw new Error('Общий размер распакованных файлов превышает 500 МБ.');
      entries.push({ name, method, crc, comp, size, local, dir: name.endsWith('/') });
    }
    render();
    message(`${archiveName} · ${entries.length} элементов · ${(total / 1048576).toFixed(1)} МБ после распаковки`);
    extractBtn.disabled = !entries.some(x => !x.dir);
  }
  function render() {
    list.innerHTML = '';
    if (!entries.length) { list.textContent = 'В архиве нет поддерживаемых файлов.'; return; }
    for (const e of entries) {
      const row = h(`<div style="display:flex;align-items:center;gap:10px;padding:8px;border-bottom:1px solid var(--border)"><span>${e.dir ? '📁' : '📄'}</span><span style="flex:1;overflow-wrap:anywhere">${esc(e.name)}</span><span class="muted" style="font-size:12px">${e.dir ? 'Папка' : (e.size / 1024).toFixed(1) + ' КБ'}</span></div>`);
      list.append(row);
    }
  }
  async function extract() {
    if (!archivePath || !entries.length) return;
    extractBtn.disabled = true;
    const base = FS.P.downloads + '/' + FS.unique(FS.P.downloads, FS.stem(archiveName) || 'Архив');
    try {
      FS.mkdir(base);
      const buffer = await bytesOf(archivePath), d = new DataView(buffer), u8 = new Uint8Array(buffer);
      let done = 0;
      for (const e of entries) {
        const p = base + '/' + e.name.replace(/\/$/, '');
        if (e.dir) { FS.mkdirp(p); continue; }
        const nl = u16(d, e.local + 26), el = u16(d, e.local + 28), start = e.local + 30 + nl + el;
        if (start < 0 || start + e.comp > u8.length) throw new Error('Повреждённая запись ZIP: ' + e.name);
        const packed = u8.slice(start, start + e.comp);
        const data = e.method === 0 ? packed : await inflate(packed);
        if (data.byteLength !== e.size) throw new Error('Размер файла не совпал: ' + e.name);
        FS.mkdirp(FS.parent(p));
        FS.write(p, new Blob([data], { type: 'application/octet-stream' }));
        done++;
        message(`Извлечено ${done} из ${entries.filter(x => !x.dir).length}: ${e.name}`);
      }
      message(`Готово: ${done} файлов извлечено в «Загрузки/${FS.basename(base)}».`);
      UI.notify({ title: 'Архив распакован', body: `${done} файлов сохранено в «Загрузки».`, icon: 'explorer', onClick: () => Apps.launch('explorer', { path: base }) });
      Apps.launch('explorer', { path: base });
    } catch (e) { UI.alert('Ошибка распаковки', e.message, 'error'); }
    finally { extractBtn.disabled = false; }
  }
  $('.z-open', b).onclick = () => {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.zip,application/zip';
    input.onchange = async () => { const files = [...(input.files || [])]; const saved = await FileOps.importFiles(files, FS.P.downloads); if (saved[0]) win.onArgs({ path: saved[0] }); };
    input.click();
  };
  extractBtn.onclick = extract;
  const off = FS.on('change', () => {
    if (!archivePath) return;
    const node = FS.get(archivePath);
    if (!node) { message('Архив был удалён.'); archivePath = ''; }
  });
  win.onClose = () => off();
  win.onArgs = a => { if (a.path) parse(FS.realPath(a.path)).catch(e => UI.alert('ZIP-архиватор', e.message, 'error')); };
  if (args.path) win.onArgs(args);
  return win;
}
