/* Мастер первого запуска (в духе Windows 11): регион, раскладка, сеть, учётная запись, конфиденциальность,
   восстановление из резервной копии. На любом шаге можно нажать «Пропустить» — тогда все параметры
   ставятся по умолчанию и система сразу открывается. Вызывается из Power.boot, пока firstRun = true. */
'use strict';

const Setup = (() => {
  const REGIONS = [
    ['Россия', 'Москва'], ['Беларусь', 'Минск'], ['Казахстан', 'Алматы'], ['Украина', 'Киев'],
    ['США', 'Нью-Йорк'], ['Германия', 'Берлин'], ['Другая страна', 'Москва'],
  ];
  const KEYBOARDS = ['Русская', 'Английская (США)', 'Русская и английская'];
  const NETWORKS = [
    { name: 'W12-Home', secured: true }, { name: 'Кафе Free Wi-Fi', secured: false }, { name: 'Office-5G', secured: true },
  ];
  const COLORS = ['#7a5cff', '#4f8cff', '#10893e', '#ff8c00', '#e81123', '#00b7c3', '#e3008c', '#68768a'];

  /** Значения по умолчанию: при «Пропустить» применяются они */
  const choices = () => ({
    region: 'Россия', keyboard: 'Русская', network: null, netPass: '', name: 'Пользователь',
    color: COLORS[0], password: '', privacy: { location: false, diagnostics: true, ads: false },
  });

  const CHIP = (label, on, data) => `<button class="su-choice ${on ? 'on' : ''}" data-v="${esc(data)}"><span>${esc(label)}</span>${on ? Icons.ui('check', 16) : ''}</button>`;

  /** Записывает выбор в настройки. skipped — пользователь нажал «Пропустить». */
  function apply(c, skipped) {
    if (!skipped) {
      const city = (REGIONS.find(r => r[0] === c.region) || [])[1] || 'Москва';
      Store.set('region', c.region);
      Store.set('weatherCity', city);
      Store.set('keyboard', c.keyboard);
      if (c.network) { Store.set('wifi', true); Store.set('wifiName', c.network); }
      Store.set('userName', (c.name || '').trim() || 'Пользователь');
      Store.set('avatarColor', c.color);
      Store.set('password', c.password ? Power.hash(c.password) : '');
      Store.set('lockOnStart', !!c.password);
      Store.set('privacy', { ...c.privacy });
    } else {
      Store.set('lockOnStart', false);
    }
    Store.set('firstRun', false);
  }

  /** Шаги мастера. Каждый возвращает HTML и функцию привязки обработчиков. */
  const STEPS = [
    {
      id: 'welcome', next: 'Начать настройку', extra: 'У меня есть резервная копия', hideBack: true,
      html: () => `<div class="su-hero">${Icons.get('start', 64)}</div>
        <h1>Добро пожаловать</h1>
        <p class="su-lead">Давайте настроим Windows 12. Это займёт пару минут.</p>`,
      onExtra: api => api.goto('restore'),
    },
    {
      id: 'region', title: 'Выберите страну или регион', next: 'Далее',
      html: c => `<div class="su-list">${REGIONS.map(([r]) => CHIP(r, c.region === r, r)).join('')}</div>`,
      bind: (card, c) => bindChoices(card, v => { c.region = v; }),
    },
    {
      id: 'keyboard', title: 'Какую раскладку клавиатуры использовать?', next: 'Далее',
      html: c => `<div class="su-list">${KEYBOARDS.map(k => CHIP(k, c.keyboard === k, k)).join('')}</div>`,
      bind: (card, c) => bindChoices(card, v => { c.keyboard = v; }),
    },
    {
      id: 'network', title: 'Подключитесь к сети', next: 'Далее', sub: 'Сеть можно выбрать позже в быстрых настройках.',
      html: c => `<div class="su-list">${NETWORKS.map(n => `<button class="su-choice ${c.network === n.name ? 'on' : ''}" data-v="${esc(n.name)}">
          <span>${Icons.ui('wifi', 16)} ${esc(n.name)}${n.secured ? ' · защищена' : ''}</span>${c.network === n.name ? Icons.ui('check', 16) : ''}</button>`).join('')}</div>
        <div class="su-field" ${c.network && NETWORKS.find(n => n.name === c.network)?.secured ? '' : 'hidden'}>
          <input class="input" type="password" placeholder="Пароль сети" autocomplete="off"></div>`,
      bind: (card, c) => {
        bindChoices(card, v => { c.network = v; }, () => { $('.su-field', card).hidden = !NETWORKS.find(n => n.name === c.network)?.secured; });
        const inp = $('.su-field input', card);
        inp.value = c.netPass;
        inp.oninput = () => { c.netPass = inp.value; };
      },
    },
    {
      id: 'account', title: 'Создайте учётную запись', next: 'Далее',
      sub: 'Пароль необязателен. Без пароля система откроется сразу, без экрана входа.',
      html: c => `<label class="su-label">Имя пользователя</label>
        <input class="input su-name" maxlength="40" spellcheck="false">
        <label class="su-label">Цвет аватара</label>
        <div class="su-colors">${COLORS.map(col => `<button class="su-color ${c.color === col ? 'on' : ''}" data-v="${col}" style="background:${col}"></button>`).join('')}</div>
        <label class="su-label">Пароль (необязательно)</label>
        <input class="input su-pass" type="password" autocomplete="new-password" placeholder="Оставьте пустым, если пароль не нужен">`,
      bind: (card, c) => {
        const name = $('.su-name', card), pass = $('.su-pass', card);
        name.value = c.name;
        pass.value = c.password;
        name.oninput = () => { c.name = name.value; };
        pass.oninput = () => { c.password = pass.value; };
        bindChoices(card, v => { c.color = v; }, null, '.su-color');
      },
    },
    {
      id: 'privacy', title: 'Параметры конфиденциальности', next: 'Далее',
      sub: 'Вы можете изменить их в любое время в «Параметрах».',
      html: c => [
        ['location', 'Определять местоположение', 'Для погоды и часов'],
        ['diagnostics', 'Отправлять диагностические данные', 'Помогает улучшать систему'],
        ['ads', 'Персонализированные рекомендации', 'Подбор приложений и советов'],
      ].map(([k, t, d]) => `<label class="su-toggle"><span><b>${t}</b><small>${d}</small></span>
          <input type="checkbox" data-k="${k}" ${c.privacy[k] ? 'checked' : ''}></label>`).join(''),
      bind: (card, c) => $$('input[data-k]', card).forEach(i => { i.onchange = () => { c.privacy[i.dataset.k] = i.checked; }; }),
    },
    {
      id: 'restore', title: 'Восстановить данные?', next: 'Не сейчас', extra: 'Импортировать из резервной копии',
      sub: 'Если вы раньше пользовались Windows 12, загрузите файл резервной копии. Файлы и настройки будут восстановлены.',
      html: () => `<div class="su-hero small">${Icons.ui('upload', 48)}</div>`,
      onExtra: async api => {
        try {
          const j = await Backup.pickFile();
          if (!j) return;
          api.busy(true);
          await Backup.restore(j);   // перезагружает систему; мастер больше не понадобится
        } catch (e) {
          api.busy(false);
          UI.alert('Восстановление', e.message, 'error');
        }
      },
    },
    {
      id: 'done', title: 'Всё готово!', next: 'Открыть рабочий стол', hideBack: true,
      html: () => `<div class="su-hero">${Icons.get('shield', 64)}</div>
        <p class="su-lead">Windows 12 настроена. Горячие клавиши и возможности системы описаны в файле «Прочти меня» на рабочем столе.</p>`,
    },
  ];

  /** Выбор одного значения из списка кнопок с классом .su-choice (или другого селектора) */
  function bindChoices(card, set, after, sel = '.su-choice') {
    $$(sel, card).forEach(btn => btn.onclick = () => {
      set(btn.dataset.v);
      // перерисовываем подсветку выбранного
      $$(sel, card).forEach(x => x.classList.toggle('on', x === btn));
      if (after) after();
    });
  }

  /** Показывает мастер и ждёт, пока пользователь его закроет (настройки уже записаны) */
  function run() {
    return new Promise(resolve => {
      const c = choices();
      const root = h(`<div class="su" role="dialog" aria-label="Настройка Windows 12">
        <div class="su-top"><span class="su-brand">${Icons.get('start', 18)} Windows 12</span>
          <button class="su-skip">Пропустить</button></div>
        <div class="su-stage"><div class="su-card"></div></div>
        <div class="su-foot"><button class="btn su-back">Назад</button><div class="su-dots"></div>
          <div class="su-nav"><button class="btn su-extra" hidden></button><button class="btn primary su-next"></button></div></div>
      </div>`);
      root.style.backgroundImage = Desktop.wallpaperCSS();
      document.body.append(root);
      const card = $('.su-card', root), dots = $('.su-dots', root);
      let i = 0;
      let busy = false;

      const api = {
        goto(id) { i = STEPS.findIndex(s => s.id === id); show(); },
        busy(v) { busy = v; root.classList.toggle('busy', v); },
      };

      function finish(skipped) {
        apply(c, skipped);
        root.classList.add('out');
        setTimeout(() => { root.remove(); resolve(); }, 300);
      }

      function show() {
        const s = STEPS[i];
        card.innerHTML = `${s.title ? `<h2>${esc(s.title)}</h2>` : ''}${s.sub ? `<p class="su-sub">${esc(s.sub)}</p>` : ''}<div class="su-body"></div>`;
        const body = $('.su-body', card);
        body.innerHTML = s.html(c);
        // шаги с «Добавить»/«Далее» в одном ряду
        const nextBtn = $('.su-next', root), extra = $('.su-extra', root), back = $('.su-back', root);
        nextBtn.textContent = s.next;
        extra.hidden = !s.extra;
        extra.textContent = s.extra || '';
        back.hidden = !!s.hideBack || i === 0;
        $('.su-skip', root).hidden = s.id === 'done';
        dots.innerHTML = STEPS.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('');
        s.bind && s.bind(card, c, api);
        extra.onclick = () => s.onExtra && s.onExtra(api);
        card.classList.remove('slide'); void card.offsetWidth; card.classList.add('slide');
      }

      function next() {
        if (busy) return;
        if (i === STEPS.length - 1) return finish(false);
        i++;
        show();
      }

      $('.su-next', root).onclick = () => next();
      $('.su-back', root).onclick = () => { if (!busy && i > 0) { i--; show(); } };
      $('.su-skip', root).onclick = () => { if (!busy) finish(true); };

      root.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.target.matches('textarea, .su-choice, .su-color, button')) { e.preventDefault(); $('.su-next', root).click(); }
      });
      show();
    });
  }

  return { run, STEPS };
})();
