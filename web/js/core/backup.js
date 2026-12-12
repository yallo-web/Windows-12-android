/* Резервная копия: экспорт всех файлов и настроек в JSON и восстановление из него.
   Используется в «Параметрах → Резервная копия» и в мастере первого запуска (setup.js). */
'use strict';

const Backup = (() => {
  /** Сохраняет резервную копию на компьютер пользователя (скачивание файла) */
  async function exportFile() {
    Store.flush();
    FS.flush();
    const data = {};
    Object.keys(localStorage).filter(k => k.startsWith('w12.')).forEach(k => (data[k] = localStorage.getItem(k)));
    // содержимое файлов лежит в IndexedDB — кладём его в копию отдельно (version 2)
    const files = await Blobs.exportAll();
    downloadBlob(`windows12-backup-${dateKey(new Date())}.json`, JSON.stringify({ format: 'w12-backup', version: 2, data, files }), 'application/json');
  }

  /** Открывает выбор файла и возвращает разобранную копию (или null, если файл не выбран) */
  function pickFile() {
    return new Promise((resolve, reject) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.json,application/json';
      inp.onchange = async () => {
        const file = inp.files && inp.files[0];
        if (!file) return resolve(null);
        try {
          const j = JSON.parse(await readFileAs(file, 'text'));
          if (!j || j.format !== 'w12-backup' || !j.data) throw new Error('Это не резервная копия Windows 12.');
          resolve(j);
        } catch (e) { reject(e); }
      };
      inp.click();
    });
  }

  /** Заменяет все файлы и настройки данными из копии и перезагружает систему */
  async function restore(j) {
    await Store.resetAll();
    Object.entries(j.data).forEach(([k, v]) => localStorage.setItem(k, v));
    if (j.files) await Blobs.importAll(j.files);
    location.reload();
  }

  return { exportFile, pickFile, restore };
})();
