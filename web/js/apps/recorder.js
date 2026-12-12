/* Запись экрана с микрофоном.
   • В браузере на компьютере (Chrome, Edge): экран выбирает пользователь в системном диалоге (getDisplayMedia),
     микрофон — getUserMedia, звук экрана/вкладки можно добавить. Файл .webm.
   • В приложении для Android: запись ведёт нативная часть (MediaProjection, см. ScreenRecorder.java).
     Веб-часть запускает её через мост W12Native, ждёт результата и сохраняет файл .mp4 в «Видео».
     Звук экрана на телефоне не пишется, только микрофон.
   Результат сохраняется в «Документы → Видео» (FS.P.videos).
   Управлять записью можно и без окна: Recorder.start({ mic }) / Recorder.stop() — это использует Ассистент. */
'use strict';

/** Мост Android (есть только в приложении) с поддержкой записи экрана */
const NativeRec = (typeof W12Native !== 'undefined' && typeof W12Native.recordStart === 'function') ? W12Native : null;
const RecSupported = () => !!NativeRec || !!(navigator.mediaDevices?.getDisplayMedia && window.MediaRecorder);

/** Почему запись экрана недоступна в этом браузере (текст для пользователя) или null, если всё работает */
function recUnavailableReason() {
  if (NativeRec || RecSupported()) return null;
  if (!window.isSecureContext) return 'Страница открыта по незащищённому адресу (http). Запись экрана работает только по https или на localhost. Откройте Windows 12 по https-адресу.';
  if (/Android/i.test(navigator.userAgent)) return 'Chrome на Android не умеет записывать экран веб-страниц. Запись работает в приложении Windows 12 для Android (APK): там она ведётся нативно.';
  if (!navigator.mediaDevices) return 'Браузер не предоставил доступ к записи экрана. Откройте Windows 12 в Chrome или Edge на компьютере.';
  return 'Этот браузер не поддерживает запись экрана. Откройте Windows 12 в Chrome или Edge на компьютере.';
}

/** Открытое окно записи (его управление). Пока окна нет — null. */
let recCurrent = null;

Apps.register({
  id: 'recorder', name: 'Запись экрана', icon: 'recorder', desc: 'Запись экрана вместе с микрофоном', single: true,
  keywords: 'запись экрана видео записать screen recorder микрофон захват',
  launch: args => openRecorder(args),
});

/** Управление записью без окна: используется Ассистентом */
const Recorder = {
  /** Начать запись. opts.mic — писать ли микрофон. Если окна нет, оно откроется. */
  start(opts = {}) {
    if (recCurrent) return recCurrent.start(opts);
    openRecorder({ autostart: true, mic: opts.mic });
  },
  /** Остановить запись. Возвращает true, если запись шла. */
  stop() { return recCurrent ? recCurrent.stop() : false; },
  isActive() { return !!recCurrent && recCurrent.isActive(); },
  supported: RecSupported,
};

function openRecorder(args = {}) {
  const supported = RecSupported();

  const win = WM.open({ app: 'recorder', title: 'Запись экрана', width: 440, height: 430, minWidth: 360, minHeight: 360 });
  const b = win.body;
  b.innerHTML = `
    <div class="rc">
      <div class="rc-screen">
        <div class="rc-dot"></div>
        <div class="rc-time">00:00</div>
        <div class="rc-status">${supported ? 'Готово к записи' : 'Запись недоступна'}</div>
      </div>
      <div class="rc-opts">
        <label class="rc-check"><input type="checkbox" class="rc-mic" checked><span>Записывать микрофон</span></label>
        <label class="rc-check" ${NativeRec ? 'hidden' : ''}><input type="checkbox" class="rc-sys"><span>Записывать звук экрана или вкладки</span></label>
      </div>
      <div class="rc-actions">
        <button class="btn primary rc-start" ${supported ? '' : 'disabled'}>● Начать запись</button>
        <button class="btn rc-pause" hidden>Пауза</button>
        <button class="btn danger rc-stop" hidden>■ Остановить</button>
      </div>
      <div class="rc-note">${NativeRec
        ? 'Нажмите «Начать запись» и подтвердите запись экрана в системном окне Android. Видео сохранится в «Видео». Звук экрана на телефоне не записывается, только микрофон.'
        : supported
          ? 'Нажмите «Начать запись», затем выберите, что записывать: весь экран, окно или вкладку. Файл сохранится в «Видео».'
          : esc(recUnavailableReason())}</div>
      <div class="rc-result" hidden>
        <video class="rc-video" controls></video>
        <div class="rc-saved"></div>
        <div class="rc-res-actions">
          <button class="btn rc-open">Показать в Проводнике</button>
          <button class="btn primary rc-again">Новая запись</button>
        </div>
      </div>
    </div>`;

  const $t = s => $(s, b);
  const timeEl = $t('.rc-time'), statusEl = $t('.rc-status'), dot = $t('.rc-dot'), note = $t('.rc-note');
  const startBtn = $t('.rc-start'), pauseBtn = $t('.rc-pause'), stopBtn = $t('.rc-stop');
  const result = $t('.rc-result');

  // Состояние браузерной записи
  let display = null, mic = null, mixCtx = null, rec = null, chunks = [];
  let elapsed = 0, segStart = 0, ticker = null, stopping = false;
  // Состояние нативной записи (Android)
  let nat = null, natTimer = 0;
  let lastState = 'idle';

  const fmt = ms => {
    const s = Math.floor(ms / 1000);
    const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
    return (hh ? hh + ':' : '') + String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
  };
  const nowMs = () => elapsed + (rec && rec.state === 'recording' ? Date.now() - segStart : 0);
  const isActive = () => !!(rec && rec.state !== 'inactive') || !!nat;

  function setState(state) {
    // state: idle | starting | rec | paused | saving
    lastState = state;
    const recording = state === 'rec' || state === 'paused';
    const busy = state === 'starting' || state === 'saving';
    startBtn.hidden = recording || busy;
    startBtn.disabled = state === 'saving' || !supported;
    pauseBtn.hidden = !recording || !!NativeRec;     // на Android пауза не поддерживается
    pauseBtn.textContent = state === 'paused' ? 'Продолжить' : 'Пауза';
    stopBtn.hidden = !(recording || state === 'starting');
    dot.classList.toggle('on', state === 'rec');
    statusEl.textContent = {
      idle: supported ? 'Готово к записи' : 'Запись недоступна',
      starting: 'Ждём разрешения на запись экрана…',
      rec: 'Идёт запись', paused: 'Пауза', saving: 'Сохранение…',
    }[state];
    $t('.rc-mic').disabled = recording || busy;
    const sys = $t('.rc-sys');
    if (sys) sys.disabled = recording || busy;
  }

  function tick() { if (!nat) timeEl.textContent = fmt(nowMs()); }

  function pickMime() {
    return ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m)) || '';
  }

  function stopTracks() {
    [display, mic].forEach(s => s?.getTracks().forEach(t => t.stop()));
    display = mic = null;
    mixCtx?.close().catch(() => {});
    mixCtx = null;
  }

  function stamp() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
  }

  /** Сохраняет готовую запись в «Видео». Работает и когда окно уже закрыто. */
  function saveRecording(blob, ext, ms) {
    const open = b.isConnected;   // окно могло быть закрыто во время записи
    try {
      FS.mkdirp(FS.P.videos);
      const name = `Запись экрана ${stamp()}.${ext}`;
      const path = FS.write(FS.P.videos + '/' + FS.unique(FS.P.videos, name), blob);
      UI.notify({ title: 'Запись сохранена', body: FS.basename(path), icon: 'camera', onClick: () => Apps.launch('explorer', { path: FS.P.videos, select: path }) });
      if (open) {
        $t('.rc-video').src = FS.read(path);
        $t('.rc-saved').textContent = `Сохранено: ${FS.display(path)} · ${fmtBytes(blob.size)} · ${fmt(ms)}`;
        result.hidden = false;
        $t('.rc-open').onclick = () => Apps.launch('explorer', { path: FS.P.videos, select: path });
      }
    } catch (e) {
      UI.alert('Запись экрана', 'Не удалось сохранить запись: ' + e.message, 'error');
    }
  }

  // ---------- Браузер: getDisplayMedia + MediaRecorder ----------

  async function startWeb(wantMic, wantSys) {
    let screen;
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: wantSys });
    } catch (e) {
      if (e.name === 'AbortError') return;   // пользователь закрыл окно выбора экрана
      const embedded = window.top !== window.self;
      const msg = e.name === 'NotAllowedError' && embedded
        ? 'Окно Windows 12 встроено в другую страницу, и она запрещает запись экрана. Откройте Windows 12 в отдельной вкладке.'
        : e.name === 'NotAllowedError'
          ? 'Запись экрана запрещена. Разрешите доступ к экрану в браузере и попробуйте снова.'
          : 'Не удалось начать запись: ' + e.message;
      note.textContent = msg;
      UI.alert('Запись экрана', msg, 'error');
      return;
    }
    display = screen;
    if (wantMic) {
      try {
        mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch (e) {
        UI.notify({ title: 'Микрофон недоступен', body: 'Запись пойдёт без голоса. Разрешите доступ к микрофону и попробуйте снова.', icon: 'mic', transient: true });
      }
    }

    // Собираем звук: звук экрана/вкладки и микрофон — в одну дорожку
    const tracks = [...screen.getVideoTracks()];
    const sysAudio = screen.getAudioTracks();
    if (sysAudio.length && mic?.getAudioTracks().length) {
      mixCtx = new AudioContext();
      const dest = mixCtx.createMediaStreamDestination();
      mixCtx.createMediaStreamSource(new MediaStream(sysAudio)).connect(dest);
      mixCtx.createMediaStreamSource(new MediaStream(mic.getAudioTracks())).connect(dest);
      tracks.push(...dest.stream.getAudioTracks());
    } else {
      tracks.push(...sysAudio, ...(mic ? mic.getAudioTracks() : []));
    }

    const mime = pickMime();
    rec = new MediaRecorder(new MediaStream(tracks), mime ? { mimeType: mime, videoBitsPerSecond: 4000000 } : undefined);
    chunks = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = finishWeb;
    // Пользователь нажал «Остановить показ» в браузере — сохраняем запись
    screen.getVideoTracks()[0]?.addEventListener('ended', () => stopWeb());
    rec.start(1000);

    elapsed = 0;
    segStart = Date.now();
    clearInterval(ticker);
    ticker = setInterval(tick, 250);
    tick();
    note.textContent = '';
    result.hidden = true;
    setState('rec');
  }

  function pauseWeb() {
    if (!rec) return;
    if (rec.state === 'recording') {
      rec.pause();
      elapsed += Date.now() - segStart;
      setState('paused');
    } else if (rec.state === 'paused') {
      rec.resume();
      segStart = Date.now();
      setState('rec');
    }
    tick();
  }

  function stopWeb() {
    if (!rec || rec.state === 'inactive' || stopping) return;
    stopping = true;
    if (rec.state === 'recording') elapsed += Date.now() - segStart;
    clearInterval(ticker);
    tick();
    setState('saving');
    rec.stop();
  }

  function finishWeb() {
    const type = (rec && rec.mimeType) || 'video/webm';
    const blob = new Blob(chunks, { type });
    const ms = elapsed;
    chunks = [];
    stopTracks();
    rec = null;
    stopping = false;
    saveRecording(blob, 'webm', ms);
    setState('idle');
  }

  // ---------- Android: нативная запись через мост W12Native ----------

  const natStatus = () => { try { return JSON.parse(NativeRec.recordStatus() || '{}'); } catch { return {}; } };

  function startNative(wantMic) {
    NativeRec.recordStart(wantMic);
    nat = { phase: 'starting', wantMic };
    result.hidden = true;
    note.textContent = '';
    setState('starting');
    natPoll();
  }

  /** Следим за состоянием нативной записи, пока она запускается или идёт */
  function natPoll() {
    clearTimeout(natTimer);
    if (!nat) return;
    const st = natStatus();
    if (st.state === 'rec') {
      if (nat.phase !== 'rec') {
        nat.phase = 'rec';
        setState('rec');
        if (nat.wantMic && !st.mic) note.textContent = 'Микрофон недоступен: запись пойдёт без голоса. Разрешите доступ к микрофону в настройках Android.';
      }
      timeEl.textContent = fmt(st.elapsed || 0);
      natTimer = setTimeout(natPoll, 500);
    } else if (st.state === 'starting' || st.state === 'saving') {
      natTimer = setTimeout(natPoll, 300);
    } else if (st.state === 'done') {
      natFinish(st);
    } else {
      // idle или error: запись не началась (или прервана системой)
      const wasRec = nat.phase === 'rec';
      nat = null;
      setState('idle');
      if (!wasRec) note.textContent = st.error || 'Запись не начата: доступ к записи экрана не выдан.';
      else note.textContent = st.error || 'Запись прервана системой.';
    }
  }

  function stopNative() {
    if (!nat) return;
    clearTimeout(natTimer);
    NativeRec.recordStop();
    nat.phase = 'saving';
    setState('saving');
    natWaitDone();
  }

  function natWaitDone() {
    clearTimeout(natTimer);
    const st = natStatus();
    if (st.state === 'saving' || st.state === 'rec' || st.state === 'starting') { natTimer = setTimeout(natWaitDone, 300); return; }
    if (st.state === 'done') return natFinish(st);
    nat = null;
    setState('idle');
    note.textContent = st.error ? 'Не удалось сохранить запись: ' + st.error : 'Запись не сохранена.';
  }

  /** Забираем готовый файл из нативной части частями и сохраняем */
  function natFinish(st) {
    clearTimeout(natTimer);
    nat = null;
    const size = st.size || 0;
    try {
      if (size <= 0) throw new Error('файл пустой (запись была слишком короткой)');
      const CH = 512 * 1024;
      const parts = [];
      for (let off = 0; off < size; off += CH) {
        const bin = atob(NativeRec.recordChunk(off, CH));
        const u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        parts.push(u);
      }
      NativeRec.recordDiscard();
      saveRecording(new Blob(parts, { type: 'video/mp4' }), 'mp4', st.elapsed || 0);
    } catch (e) {
      UI.alert('Запись экрана', 'Не удалось сохранить запись: ' + e.message, 'error');
    }
    setState('idle');
  }

  // ---------- Общее управление (кнопки, Ассистент) ----------

  /** Начать запись. opts.mic — переопределяет переключатель микрофона. */
  function start(opts = {}) {
    if (!supported || isActive()) return false;
    const micBox = $t('.rc-mic');
    if (typeof opts.mic === 'boolean') micBox.checked = opts.mic;
    const wantMic = micBox.checked;
    if (NativeRec) { startNative(wantMic); return true; }
    const wantSys = $t('.rc-sys').checked;
    startWeb(wantMic, wantSys);
    return true;
  }

  function stop() {
    if (!isActive()) return false;
    if (nat) stopNative(); else stopWeb();
    return true;
  }

  function pause() {
    if (!NativeRec) pauseWeb();
  }

  // Закрытие окна во время записи: останавливаем запись, сохранится то, что успело записаться
  win.onClose = () => {
    clearInterval(ticker);
    clearTimeout(natTimer);
    recCurrent = null;
    if (nat) { stopNative(); }
    else if (rec && rec.state !== 'inactive') { stopping = true; rec.stop(); }
    else stopTracks();
  };

  recCurrent = { start, stop, isActive };

  startBtn.onclick = () => start();
  pauseBtn.onclick = pause;
  stopBtn.onclick = stop;
  $t('.rc-again').onclick = () => { result.hidden = true; timeEl.textContent = '00:00'; setState('idle'); };
  setState('idle');
  if (args.autostart && supported) start({ mic: args.mic });
  return win;
}
