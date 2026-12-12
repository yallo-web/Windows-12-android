/* Лицензирование Windows 12. Локальная демонстрационная проверка; для защиты от подделки нужен сервер. */
'use strict';
const License = (() => {
  const KEY = 'w12.licenses.v1';
  const CATALOG = {
    'W12-HOME-26-7K4P-9M2X': {kind:'edition', edition:'Home', label:'Windows 12 Home'},
    'W12-PRO-26-4D8N-2Q6R': {kind:'edition', edition:'Pro', label:'Windows 12 Pro'},
    'W12-EDU-26-8F3A-5L1C': {kind:'edition', edition:'Education', label:'Windows 12 Education'},
    'W12-ULT-26-5R9C-3V7B': {kind:'edition', edition:'Ultimate', label:'Windows 12 Ultimate'},
    'W12-OFFICE-26-3M8Q-6T2A': {kind:'feature', feature:'office', label:'Office Pack'},
    'W12-PAINT-26-9N4K-2X7D': {kind:'feature', feature:'paint', label:'Paint Studio'},
    'W12-CREATOR-26-6P2L-8H5W': {kind:'all', label:'Creator All Apps'},
    'W12-ULTIMATE-ALL-26-2B7F-9K4M': {kind:'all', label:'Windows 12 Ultimate All Access'},
    'W12-LIFETIME-26-8C3D-5J1Q': {kind:'all', label:'Lifetime All Access'}
  };
  let state;
  try { state = JSON.parse(localStorage.getItem(KEY)) || {edition:'Home',keys:[]}; }
  catch { state = {edition:'Home',keys:[]}; }
  const norm = s => String(s || '').toUpperCase().replace(/[\s_]+/g,'-').trim();
  function record(key) { return CATALOG[norm(key)] || null; }
  function has(feature) {
    return state.keys.some(k => { const x=record(k); return x && (x.kind==='all' || (x.kind==='feature' && x.feature===feature)); });
  }
  function activate(key) {
    const k=norm(key), item=record(k);
    if (!item) return {ok:false,message:'Ключ не найден. Проверьте ввод.'};
    if (!state.keys.includes(k)) state.keys.push(k);
    if (item.kind==='edition') state.edition=item.edition;
    persist();
    return {ok:true,item};
  }
  function persist(){ try{localStorage.setItem(KEY,JSON.stringify(state));}catch(e){console.warn('License save failed',e);} }
  function requiredForApp(id) {
    if (['word','excel','powerpoint','onenote'].includes(id)) return 'office';
    if (id==='paint') return 'paint';
    return null;
  }
  function canLaunch(id) { const f=requiredForApp(id); return !f || has(f); }
  function prompt(id) {
    const feature=requiredForApp(id), name=feature==='office'?'Office Pack':'Paint Studio';
    if (has(feature)) return true;
    if (typeof UI!=='undefined') UI.alert('Требуется лицензия', `${name} не активирован. Остальные приложения и установка любой редакции Windows 12 доступны без лицензии. Откройте «Лицензии Windows 12», чтобы активировать ключ.`, 'info');
    return false;
  }
  function openManager() {
    const w=WM.open({app:'licenses',title:'Лицензии Windows 12',width:760,height:620,minWidth:420,minHeight:420});
    const b=w.body; b.classList.add('of-app');
    b.innerHTML=`<div style="padding:22px;display:grid;gap:14px;overflow:auto;height:100%">
      <header><h2 style="margin:0">Активация Windows 12</h2><p>Выбирайте редакцию и активируйте дополнительные приложения отдельными ключами.</p></header>
      <section class="card" style="padding:16px"><b>Редакция системы</b><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
      ${['Home','Pro','Education','Ultimate'].map(x=>`<button class="btn ${state.edition===x?'primary':''}" data-ed="${x}">${x}</button>`).join('')}</div>
      <small>Установка и использование базовой системы доступны без лицензии.</small></section>
      <section class="card" style="padding:16px"><b>Ключ продукта</b><div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><input class="input lic-key" placeholder="W12-XXXX-..." style="flex:1;min-width:190px"><button class="btn primary lic-activate">Активировать</button></div><p class="lic-status" aria-live="polite"></p></section>
      <section class="card" style="padding:16px"><b>Состояние компонентов</b><div class="lic-features" style="display:grid;gap:8px;margin-top:10px"></div></section>
      <section class="card" style="padding:16px"><b>Активированные лицензии</b><div class="lic-list" style="display:grid;gap:6px;margin-top:10px"></div></section>
      <small>Это локальная лицензия демонстрационной сборки. Она хранится на устройстве и не подтверждает право на продукты Microsoft.</small>
    </div>`;
    const features=$('.lic-features',b), list=$('.lic-list',b), status=$('.lic-status',b);
    function render(){
      features.innerHTML=[['office','Word · Excel · PowerPoint · OneNote'],['paint','Paint']].map(([f,n])=>`<div>${has(f)?'✅':'🔒'} ${n} — ${has(f)?'активировано':'требуется ключ'}</div>`).join('');
      list.innerHTML=state.keys.length?state.keys.map(k=>`<div>✓ ${esc(CATALOG[k]?.label||k)}</div>`).join(''):'<span>Нет активированных лицензий</span>';
      $$('[data-ed]',b).forEach(x=>x.classList.toggle('primary',x.dataset.ed===state.edition));
    }
    b.addEventListener('click',e=>{
      const ed=e.target.closest('[data-ed]'); if(ed){state.edition=ed.dataset.ed;persist();render();}
    });
    $('.lic-activate',b).onclick=()=>{const r=activate($('.lic-key',b).value);status.textContent=r.ok?`Активировано: ${r.item.label}`:r.message;status.style.color=r.ok?'#16a36a':'#d44';if(r.ok){$('.lic-key',b).value='';render();}};
    render(); return w;
  }
  return {activate,has,canLaunch,prompt,openManager,get edition(){return state.edition;},catalog:Object.keys(CATALOG)};
})();
Apps.register({id:'licenses',name:'Лицензии Windows 12',icon:'key',desc:'Активация редакций и приложений',keywords:'лицензия активация ключ product key',launch:()=>License.openManager()});
