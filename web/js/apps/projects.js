/* Локальные проекты.
   Проект — это папка «Документы → Проекты» с файлом index.html (или отдельный .html в этой папке).
   • «Открыть» запускает проект прямо в Браузере Windows 12. Все файлы проекта (html, css, js, картинки,
     шрифты, json и т.д.) передаются в песочницу как data:-URL, поэтому работают относительные ссылки,
     fetch/XHR к файлам проекта, ES-модули (import) и переходы между страницами проекта.
   • «По локальной сети» (только в приложении для Android) раздаёт файлы проекта встроенным HTTP-сервером,
     так что проект открывается и на других устройствах в той же Wi-Fi сети. Сервер поднимает нативная часть
     приложения (MainActivity.java → W12Native). В обычном браузере эта опция скрыта. */
'use strict';

const Projects = (() => {
  const MIME = {
    html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript',
    json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', mp3: 'audio/mpeg', wav: 'audio/wav',
    ogg: 'audio/ogg', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm', woff: 'font/woff', woff2: 'font/woff2',
    ttf: 'font/ttf', txt: 'text/plain', md: 'text/plain; charset=utf-8', csv: 'text/csv', xml: 'application/xml',
  };
  const mimeOf = name => MIME[FS.ext(name)] || 'application/octet-stream';
  const ROOT = () => FS.P.docs + '/Проекты';
  const native = () => (typeof W12Native !== 'undefined' ? W12Native : null);
  const lanState = () => Persist.get('projects.lan', {});

  /** Список проектов: подпапки и .html-файлы в «Проекты», а также сама папка, если в ней есть index.html */
  function list() {
    const root = ROOT();
    if (!FS.isDir(root)) return [];
    const out = [];
    if (FS.exists(root + '/index.html')) out.push({ kind: 'folder', name: FS.basename(root), path: FS.realPath(root) });
    const rootIsProject = out.length > 0;   // index.html прямо в «Проекты» уже входит в проект «Проекты»
    FS.list(root).forEach(it => {
      if (it.isDir) { if (pickEntry(it.path)) out.push({ kind: 'folder', name: it.name, path: it.path }); }
      else if (/\.html?$/i.test(it.name) && !(rootIsProject && it.name.toLowerCase() === 'index.html')) out.push({ kind: 'file', name: it.name, path: it.path });
    });
    return out;
  }

  /** Все файлы проекта, пути — относительно его папки */
  function filesOf(dir) {
    const base = FS.realPath(dir);
    const out = [];
    FS.walk(base, (p, n) => { if (n.t === 'f') out.push({ rel: p.slice(base.length + 1), node: n, mime: mimeOf(p) }); });
    return out;
  }

  /** Файл входа: index.html, иначе первый .html в корне проекта */
  function pickEntry(dir) {
    const files = filesOf(dir);
    if (files.some(f => f.rel === 'index.html')) return 'index.html';
    const html = files.find(f => !f.rel.includes('/') && /\.html?$/i.test(f.rel));
    return html ? html.rel : null;
  }

  const isBinary = node => Blobs.blobOf(node.c) !== null;
  /** Содержимое узла как Blob (для бинарных — настоящий файл, для текста — новый Blob) */
  const blobOfNode = (node, mime) => Blobs.blobOf(node.c) || new Blob([node.c || ''], { type: mime });
  const textOf = node => (isBinary(node) ? null : (node.c || ''));
  const dataURLOf = (node, mime) => readFileAs(blobOfNode(node, mime));

  /** Текст → data:-URL в UTF-8 (для переписанных модулей) */
  function textDataURL(mime, s) {
    const bytes = new TextEncoder().encode(s);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return `data:${mime};base64,${btoa(bin)}`;
  }

  /** Путь ref относительно файла fromRel: 'css/a.css' + '../img/x.png' → 'img/x.png' */
  function joinRel(fromRel, ref) {
    const parts = fromRel.split('/').slice(0, -1);
    for (const seg of ref.split('/')) {
      if (seg === '..') parts.pop();
      else if (seg && seg !== '.') parts.push(seg);
    }
    return parts.join('/');
  }

  const safeDecode = s => { try { return decodeURIComponent(s); } catch { return s; } };

  /** localStorage проектов: { «папка проекта»: { ключ: значение } } */
  const storageOf = dir => Persist.get('projects.storage', {})[FS.realPath(dir)] || {};
  /** Сохраняет localStorage проекта (присылается страницей проекта при каждом изменении) */
  function saveStorage(dir, data) {
    const all = Persist.get('projects.storage', {});
    all[FS.realPath(dir)] = data && typeof data === 'object' ? data : {};
    Persist.set('projects.storage', all);
  }

  /**
   * Код, который внедряется в страницу проекта первым. Выполняется внутри песочницы и перенаправляет
   * относительные адреса (fetch, XHR, src/href, которые задаёт сам JS) на файлы проекта (data:-URL),
   * а переходы по ссылкам на другие страницы проекта передаёт Браузеру (postMessage).
   * Функция не должна обращаться к внешним переменным: её текст вставляется в страницу.
   * M — карта «путь → data:-URL», P — путь текущей страницы, S — сохранённый localStorage проекта.
   * В песочнице без allow-same-origin настоящего localStorage нет: вместо него — объект в памяти,
   * который при каждом изменении отправляется Браузеру и сохраняется вместе с проектом.
   */
  function bootstrap(M, P, S) {
    var ORIGIN = 'https://w12-project.local';
    function makeStorage(data, onChange) {
      var api = {
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? String(data[k]) : null; },
        setItem: function (k, v) { data[k] = String(v); onChange(); },
        removeItem: function (k) { delete data[k]; onChange(); },
        clear: function () { Object.keys(data).forEach(function (k) { delete data[k]; }); onChange(); },
        key: function (i) { var ks = Object.keys(data); return i < ks.length ? ks[i] : null; },
      };
      Object.defineProperty(api, 'length', { get: function () { return Object.keys(data).length; } });
      return api;
    }
    try {
      var lsData = S || {};
      var ls = makeStorage(lsData, function () { parent.postMessage({ w12: 'ls', data: lsData }, '*'); });
      var ss = makeStorage({}, function () {});
      Object.defineProperty(window, 'localStorage', { configurable: true, get: function () { return ls; } });
      Object.defineProperty(window, 'sessionStorage', { configurable: true, get: function () { return ss; } });
    } catch (e) { /* среда не позволяет подменить хранилище: оставляем как есть */ }
    function mapURL(u) {
      try {
        var s = String(u);
        if (/^(data|blob|mailto|tel|javascript|about):/i.test(s)) return u;
        var r = new URL(s, ORIGIN + '/' + P);
        if (r.origin !== ORIGIN) return u;
        var k = decodeURIComponent(r.pathname).replace(/^\//, '');
        return Object.prototype.hasOwnProperty.call(M, k) ? M[k] : u;
      } catch (e) { return u; }
    }
    var origFetch = window.fetch;
    window.fetch = function (input, init) {
      if (typeof input === 'string' || input instanceof URL) input = mapURL(input);
      return origFetch.call(window, input, init);
    };
    var xhrOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      var args = Array.prototype.slice.call(arguments);
      args[1] = mapURL(url);
      return xhrOpen.apply(this, args);
    };
    var setAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      if (this.tagName !== 'A' && /^(src|href|poster)$/i.test(name)) value = mapURL(value);
      return setAttr.call(this, name, value);
    };
    [[window.HTMLImageElement, 'src'], [window.HTMLScriptElement, 'src'], [window.HTMLSourceElement, 'src'],
     [window.HTMLMediaElement, 'src'], [window.HTMLIFrameElement, 'src'], [window.HTMLLinkElement, 'href']].forEach(function (p) {
      if (!p[0]) return;
      var d = Object.getOwnPropertyDescriptor(p[0].prototype, p[1]);
      if (!d || !d.set) return;
      Object.defineProperty(p[0].prototype, p[1], {
        configurable: true, enumerable: d.enumerable, get: d.get,
        set: function (v) { d.set.call(this, mapURL(v)); },
      });
    });
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a || a.hasAttribute('download')) return;
      var href = a.getAttribute('href') || '';
      if (href.charAt(0) === '#') return;
      var r;
      try { r = new URL(href, ORIGIN + '/' + P); } catch (err) { return; }
      if (r.origin !== ORIGIN) return;
      var k = decodeURIComponent(r.pathname).replace(/^\//, '');
      if (!/\.html?$/i.test(k) || !Object.prototype.hasOwnProperty.call(M, k)) return;
      e.preventDefault();
      parent.postMessage({ w12: 'nav', page: k }, '*');
    }, true);
  }

  /**
   * Собирает страницу проекта для песочницы iframe. Все файлы превращаются в data:-URL
   * (blob:-ссылки в песочнице не работают с fetch и import). page — путь страницы относительно проекта,
   * по умолчанию — входная страница проекта.
   */
  async function localHTML(dir, page) {
    const files = filesOf(dir);
    const byRel = new Map(files.map(f => [f.rel, f]));
    const map = {};
    for (const f of files) map[f.rel] = await dataURLOf(f.node, f.mime);

    const entry = page || pickEntry(dir);
    if (!entry || !byRel.has(entry)) throw new Error(`В проекте нет файла ${entry || 'index.html'}.`);

    /** Локальный путь из ссылки в файле fromRel, или null для внешних и отсутствующих ресурсов */
    const localRel = (fromRel, ref) => {
      const clean = String(ref || '').trim().split(/[?#]/)[0];
      if (!clean || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(clean)) return null;
      const r = joinRel(clean.startsWith('/') ? 'x' : fromRel, safeDecode(clean));
      return byRel.has(r) ? r : null;
    };

    const rewriteCSS = (fromRel, css) => css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, ref) => {
      const r = localRel(fromRel, ref);
      return r ? `url("${map[r]}")` : m;
    });

    // ES-модули: импорты заменяются data:-URL модулей (рекурсивно). В цикле ссылка остаётся прежней.
    const modCache = new Map();
    const MODULE_JS = /\.m?js$/i;
    const moduleURL = r => {
      if (!MODULE_JS.test(r)) return map[r];
      if (modCache.has(r)) return modCache.get(r) || map[r];
      modCache.set(r, null);
      const url = textDataURL('text/javascript', rewriteModule(r, textOf(byRel.get(r).node) ?? ''));
      modCache.set(r, url);
      return url;
    };
    const SPEC = /\b(from|import)(\s*\(?\s*)(['"])([^'"\n]+)\3/g;
    const rewriteModule = (fromRel, code) => code.replace(SPEC, (m, kw, mid, q, spec) => {
      const r = localRel(fromRel, spec);
      return r ? `${kw}${mid}${q}${moduleURL(r)}${q}` : m;
    });

    const doc = new DOMParser().parseFromString(textOf(byRel.get(entry).node) ?? '', 'text/html');

    for (const el of [...doc.querySelectorAll('link[rel~="stylesheet"][href]')]) {
      const r = localRel(entry, el.getAttribute('href'));
      if (!r) continue;
      const st = doc.createElement('style');
      st.textContent = rewriteCSS(r, textOf(byRel.get(r).node) ?? '');
      el.replaceWith(st);
    }
    for (const st of [...doc.querySelectorAll('style')]) st.textContent = rewriteCSS(entry, st.textContent);

    for (const el of [...doc.querySelectorAll('script[src]')]) {
      const r = localRel(entry, el.getAttribute('src'));
      if (!r) continue;
      if (/module/i.test(el.getAttribute('type') || '')) { el.setAttribute('src', moduleURL(r)); continue; }
      const sc = doc.createElement('script');
      sc.textContent = (textOf(byRel.get(r).node) ?? '').replace(/<\/script/gi, '<\\/script');
      el.replaceWith(sc);
    }
    for (const sc of [...doc.querySelectorAll('script:not([src])')]) {
      if (/module/i.test(sc.getAttribute('type') || '')) sc.textContent = rewriteModule(entry, sc.textContent);
    }

    for (const el of [...doc.querySelectorAll('img[src], source[src], video[src], audio[src], iframe[src], video[poster], link[rel~="icon"][href]')]) {
      const attr = el.hasAttribute('src') ? 'src' : el.hasAttribute('poster') ? 'poster' : 'href';
      const r = localRel(entry, el.getAttribute(attr));
      if (r) el.setAttribute(attr, map[r]);
    }
    // Ссылки на другие страницы проекта перехватывает bootstrap (открываются внутри Браузера),
    // остальные файлы проекта открываются по data:-URL
    for (const a of [...doc.querySelectorAll('a[href]')]) {
      const r = localRel(entry, a.getAttribute('href'));
      if (r && !/\.html?$/i.test(r)) a.setAttribute('href', map[r]);
    }

    const J = v => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    const boot = doc.createElement('script');
    boot.textContent = `(${bootstrap.toString()})(${J(map)}, ${J(entry)}, ${J(storageOf(dir))});`;
    doc.head.prepend(boot);
    return '<!doctype html>\n' + doc.documentElement.outerHTML;
  }

  // ---------- Локальная сеть (только в приложении для Android) ----------
  const base64 = async blob => { const d = await readFileAs(blob); return d.slice(d.indexOf(',') + 1); };

  function lanInfo() {
    try { return JSON.parse(native()?.info() || 'null'); } catch { return null; }
  }

  /** Адрес проекта в сети. По умолчанию — адрес этого устройства в локальной сети. */
  function lanURL(dir, host) {
    const i = lanInfo();
    if (!i) return null;
    const entry = pickEntry(dir) || '';
    return `http://${host || i.ip}:${i.port}/${encodeURIComponent(FS.basename(dir))}/${entry.split('/').map(encodeURIComponent).join('/')}`;
  }

  /** Раздать проект по сети или перестать раздавать */
  async function setLan(dir, on) {
    const n = native();
    if (!n) return false;
    const key = FS.basename(dir);
    const st = lanState();
    if (on) st[FS.realPath(dir)] = true; else delete st[FS.realPath(dir)];
    Persist.set('projects.lan', st);
    n.unpublish(key);
    if (!on) return true;
    for (const f of filesOf(dir)) n.publish(key, f.rel, await base64(blobOfNode(f.node, f.mime)), f.mime);
    return true;
  }

  const isLan = dir => !!lanState()[FS.realPath(dir)];

  /** После запуска приложения заново раздаём проекты, которые были включены */
  function restoreLan() {
    if (!native()) return;
    Object.keys(lanState()).forEach(p => {
      if (FS.isDir(p) && FS.exists(p)) setLan(p, true).catch(() => {});
      else { const st = lanState(); delete st[p]; Persist.set('projects.lan', st); }
    });
  }

  // ---------- Страница «Локальные проекты» (about:projects) ----------
  const ICON = '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

  function page({ openFolder, openFile }) {
    const wrap = h(`<div class="pj">
      <div class="pj-head">
        <div><b>Локальные проекты</b><div class="muted small">Папка «Документы → Проекты». Проект — папка с файлом index.html. Нажмите «Открыть», чтобы запустить его в этом браузере.</div></div>
        <button class="btn sm pj-refresh">Обновить</button>
      </div>
      <div class="pj-list"></div>
    </div>`);
    const box = $('.pj-list', wrap);
    const draw = () => {
      box.innerHTML = '';
      const items = list();
      if (!items.length) {
        box.innerHTML = '<div class="pj-empty">Проектов пока нет. Создайте в «Документы → Проекты» папку с файлом index.html — или перетащите туда свой сайт.</div>';
        return;
      }
      items.forEach(p => {
        const dir = p.path;
        const isFolder = p.kind === 'folder';
        const count = isFolder ? filesOf(dir).length : 1;
        const row = h(`<div class="pj-item">
          <div class="pj-ic">${ICON}</div>
          <div class="pj-info"><b>${esc(p.name)}</b><span class="muted small">${isFolder ? `${count} ${plural(count, 'файл', 'файла', 'файлов')} · запуск с index.html` : 'HTML-страница'}</span></div>
          <div class="pj-actions"><button class="btn primary pj-open">Открыть</button></div>
          <div class="pj-lan"></div>
        </div>`);
        $('.pj-open', row).onclick = () => (isFolder ? openFolder(dir) : openFile(dir));
        if (isFolder && native()) {
          const lanBox = $('.pj-lan', row);
          const on = isLan(dir);
          lanBox.innerHTML = `<label class="pj-switch"><input type="checkbox" ${on ? 'checked' : ''}><span>Открыть по локальной сети</span></label>
            ${on ? `<div class="pj-url"><code>${esc(lanURL(dir) || 'Сеть недоступна')}</code>${lanURL(dir) ? '<button class="btn sm pj-copy">Копировать</button>' : ''}</div>` : ''}`;
          $('input', lanBox).onchange = async e => { await setLan(dir, e.target.checked); draw(); };
          $('.pj-copy', lanBox)?.addEventListener('click', () => navigator.clipboard?.writeText(lanURL(dir)).catch(() => {}));
        }
        box.append(row);
      });
    };
    $('.pj-refresh', wrap).onclick = draw;
    draw();
    return wrap;
  }

  return { list, filesOf, pickEntry, localHTML, saveStorage, page, isLan, setLan, lanURL, lanInfo, restoreLan, native };
})();
