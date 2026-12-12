/* Хранилище содержимого файлов в IndexedDB.
   Дерево файлов (имена, папки, даты) остаётся в localStorage, а сами файлы — здесь.
   localStorage вмещает всего несколько мегабайт, IndexedDB — гигабайты, поэтому
   файлы до 500 МБ сохраняются. В памяти бинарные файлы доступны как blob:-URL
   (их можно сразу ставить в src у img/audio/video), текстовые — как строки. */
'use strict';

const Blobs = (() => {
  const DB_NAME = 'w12-files';
  const STORE = 'blobs';
  const MAX_FILE = 500 * 1024 * 1024;

  let db = null;
  let persistent = false;
  let openP = null;
  const memo = new Map();   // id -> { v: текст или blob-URL, b: Blob или строка }
  const byUrl = new Map();  // blob-URL -> Blob

  function sizeOf(value) {
    if (value instanceof Blob) return value.size;
    let b = 0;
    for (let i = 0; i < value.length; i++) { const c = value.charCodeAt(i); b += c < 0x80 ? 1 : c < 0x800 ? 2 : 3; }
    return b;
  }

  /** Приводит содержимое к виду Blob (бинарное) или строке (текст) */
  function toValue(content) {
    if (content instanceof Blob) return content;
    const s = content == null ? '' : String(content);
    if (s.startsWith('blob:') && byUrl.has(s)) return byUrl.get(s);
    if (s.startsWith('data:')) return dataURLtoBlob(s);
    return s;
  }

  /** Освобождает прежнее содержимое узла (отзывает blob-URL) */
  function release(id) {
    const e = memo.get(id);
    if (!e) return;
    if (typeof e.b !== 'string') { URL.revokeObjectURL(e.v); byUrl.delete(e.v); }
    memo.delete(id);
  }

  /** Кладёт значение в память и возвращает вид для узла (строка или blob-URL) */
  function setMemo(id, value) {
    const e = typeof value === 'string' ? { v: value, b: value } : { v: URL.createObjectURL(value), b: value };
    if (typeof value !== 'string') byUrl.set(e.v, value);
    memo.set(id, e);
    return e.v;
  }

  let opened = false;   // база открыта и файлы загружены
  let queued = [];      // записи, которые пришли до открытия (например, ярлык DOOM при загрузке)

  function runTx(fn) {
    if (!db) return Promise.resolve(false);
    return new Promise(res => {
      try {
        const t = db.transaction(STORE, 'readwrite');
        fn(t.objectStore(STORE));
        t.oncomplete = () => res(true);
        t.onerror = t.onabort = () => { console.warn('IndexedDB: ошибка записи', t.error); res(false); };
      } catch (e) { console.warn(e); res(false); }
    });
  }

  /** Запись в IndexedDB. До открытия базы откладывается и выполняется сразу после неё. */
  function idbWrite(fn) {
    if (!opened) return new Promise(res => queued.push({ fn, res }));
    return runTx(fn);
  }

  /** Записывает содержимое файла: в память и в IndexedDB. Возвращает { v, size } */
  function put(id, content) {
    const value = toValue(content);
    release(id);
    const v = setMemo(id, value);
    idbWrite(st => st.put(value, id));
    return { v, size: sizeOf(value) };
  }

  function remove(ids) {
    ids.forEach(release);
    idbWrite(st => ids.forEach(id => st.delete(id)));
  }

  function wipe() {
    [...memo.keys()].forEach(release);
    byUrl.clear();
    return idbWrite(st => st.clear());
  }

  function view(id) { return memo.get(id)?.v ?? null; }
  function has(id) { return memo.has(id); }
  function blobOf(url) { return byUrl.get(url) || null; }
  function isPersistent() { return persistent; }

  /** Для сохранения в localStorage (обои, экспорт): blob-URL превращаем в data URL */
  function toDataURL(url) {
    const b = byUrl.get(url);
    return b ? readFileAs(b) : Promise.resolve(url);
  }

  /** Все файлы в виде data URL / текста — для резервной копии */
  async function exportAll() {
    const out = {};
    for (const [id, e] of memo) out[id] = typeof e.b === 'string' ? e.b : await readFileAs(e.b);
    return out;
  }

  /** Восстанавливает файлы из резервной копии (ждёт записи в IndexedDB) */
  async function importAll(obj) {
    const ops = Object.entries(obj || {}).map(([id, content]) => { release(id); const value = toValue(content); setMemo(id, value); return [id, value]; });
    await idbWrite(st => ops.forEach(([id, value]) => st.put(value, id)));
  }

  function loadAll() {
    if (!db) return Promise.resolve();
    return new Promise(resolve => {
      const t = db.transaction(STORE, 'readonly');
      const st = t.objectStore(STORE);
      const keys = st.getAllKeys();
      const vals = st.getAll();
      t.oncomplete = () => { keys.result.forEach((k, i) => setMemo(k, vals.result[i])); resolve(); };
      t.onerror = t.onabort = () => { console.warn('IndexedDB: не удалось прочитать файлы', t.error); resolve(); };
    });
  }

  /** Открывает базу и загружает все файлы в память. Вызывается один раз при старте. */
  function open() {
    if (openP) return openP;
    openP = new Promise(resolve => {
      if (!('indexedDB' in self)) return resolve();
      let rq;
      try { rq = indexedDB.open(DB_NAME, 1); } catch (e) { return resolve(); }
      rq.onupgradeneeded = () => { if (!rq.result.objectStoreNames.contains(STORE)) rq.result.createObjectStore(STORE); };
      rq.onsuccess = () => { db = rq.result; persistent = true; resolve(); };
      rq.onerror = rq.onblocked = () => { console.warn('IndexedDB недоступна', rq.error); resolve(); };
    }).then(loadAll).then(() => {
      opened = true;
      const q = queued;
      queued = [];
      q.forEach(({ fn, res }) => runTx(fn).then(res));
    });
    return openP;
  }

  return {
    MAX_FILE, open, put, remove, wipe, view, has, blobOf, toDataURL, exportAll, importAll, isPersistent, sizeOf,
  };
})();
