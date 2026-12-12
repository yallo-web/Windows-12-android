/* Локальные офисные приложения и каталог приложений. Совместимые редакторы, не официальные клиенты Microsoft. */
'use strict';
const OfficeSuite = (() => {
  const definitions = [
    ['word','Word','file','Текстовые документы','Создавайте и редактируйте документы'],
    ['excel','Excel','grid','Таблицы и расчёты','Редактируйте таблицы и формулы'],
    ['powerpoint','PowerPoint','display','Презентации','Создавайте слайды и заметки'],
    ['onenote','OneNote','note','Цифровые заметки','Собирайте заметки по разделам'],
    ['outlook','Outlook','calendar','Почта и календарь','Локальный черновик почты и контакты'],
    ['appstore','Microsoft Store','apps','Каталог приложений','Каталог доступных приложений Windows 12']
  ];
  const escH = s => esc(String(s ?? ''));
  function open(id) {
    if (id === 'appstore') return store();
    const def = definitions.find(x=>x[0]===id); if (!def) return;
    const w = WM.open({app:id,title:def[1],width:900,height:650,minWidth:480,minHeight:360});
    const body = w.body; body.classList.add('of-app');
    const ext = id==='excel' ? 'csv' : id==='powerpoint' ? 'pptx.txt' : id==='outlook' ? 'eml' : 'txt';
    const folder = id==='onenote' ? FS.P.docs : FS.P.docs;
    let filePath = null;
    body.innerHTML = `<div class="of-toolbar"><button class="btn of-new">Новый</button><button class="btn of-open">Открыть</button><button class="btn primary of-save">Сохранить</button><span class="of-status">Локальный режим · данные остаются на устройстве</span></div><div class="of-work"></div>`;
    const work = $('.of-work',body);
    if (id==='excel') {
      work.innerHTML = `<div class="of-sheetbar"><span>fx</span><input class="input of-formula" placeholder="Значение ячейки"></div><div class="of-grid-wrap"><table class="of-grid"><tbody></tbody></table></div>`;
      const table=$('.of-grid tbody',work); let cells=Array.from({length:12},()=>Array(8).fill(''));
      function render(){table.innerHTML=cells.map((row,r)=>`<tr><th>${r+1}</th>${row.map((v,c)=>`<td><input data-r="${r}" data-c="${c}" value="${escH(v)}" aria-label="${String.fromCharCode(65+c)}${r+1}"></td>`).join('')}</tr>`).join('');}
      render(); table.addEventListener('input',e=>{const el=e.target;if(el.matches('input[data-r]'))cells[+el.dataset.r][+el.dataset.c]=el.value;});
      table.addEventListener('focusin',e=>{if(e.target.matches('input[data-r]'))$('.of-formula',work).value=e.target.value;});
      $('.of-formula',work).addEventListener('change',e=>{const a=table.querySelector('input:focus');if(a){a.value=e.target.value;a.dispatchEvent(new Event('input',{bubbles:true}));}});
      work._read=()=>cells.map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\n');
      work._write=txt=>{cells=txt.split(/\r?\n/).map(line=>line.split(',').map(v=>v.replace(/^"|"$/g,'').replace(/""/g,'"'))).slice(0,100);while(cells.length<12)cells.push(Array(8).fill(''));cells=cells.map(r=>{while(r.length<8)r.push('');return r.slice(0,8)});render();};
    } else if (id==='powerpoint') {
      work.innerHTML=`<div class="of-slide-layout"><aside class="of-slide-list"><button class="btn of-addslide">＋ Слайд</button><div class="of-slide-items"></div></aside><section class="of-slide"><input class="of-slide-title" placeholder="Заголовок слайда"><textarea class="of-editor of-slide-text" placeholder="Текст слайда"></textarea></section></div>`;
      let slides=[{title:'Моя презентация',text:'Добавьте содержание презентации'}],active=0;
      const list=$('.of-slide-items',work);
      function show(){list.innerHTML=slides.map((s,i)=>`<button class="of-slide-thumb ${i===active?'on':''}" data-i="${i}">${i+1}. ${escH(s.title||'Без заголовка')}</button>`).join('');$('.of-slide-title',work).value=slides[active].title;$('.of-slide-text',work).value=slides[active].text;}
      function sync(){slides[active]={title:$('.of-slide-title',work).value,text:$('.of-slide-text',work).value};}
      list.onclick=e=>{const q=e.target.closest('[data-i]');if(q){sync();active=+q.dataset.i;show();}};
      $('.of-addslide',work).onclick=()=>{sync();slides.push({title:'Новый слайд',text:''});active=slides.length-1;show();};
      $('.of-slide-title',work).oninput=sync;$('.of-slide-text',work).oninput=sync;
      work._read=()=>{sync();return slides.map((s,i)=>`СЛАЙД ${i+1}\n${s.title}\n${s.text}`).join('\n\n---\n\n');};
      work._write=txt=>{slides=txt.split(/\n---\n/).map((part,i)=>{const a=part.split('\n');return {title:a[1]||`Слайд ${i+1}`,text:a.slice(2).join('\n')}});if(!slides.length)slides=[{title:'Новый слайд',text:''}];active=0;show();};show();
    } else if (id==='outlook') {
      work.innerHTML=`<div class="of-mail"><input class="input of-to" placeholder="Кому"><input class="input of-subject" placeholder="Тема"><textarea class="of-editor of-mail-body" placeholder="Текст письма"></textarea><p class="of-muted">Это локальный черновик. Отправка почты требует подключения почтового аккаунта.</p></div>`;
      work._read=()=>`Кому: ${$('.of-to',work).value}\nТема: ${$('.of-subject',work).value}\n\n${$('.of-mail-body',work).value}`;
      work._write=txt=>{const m=txt.match(/^Кому: (.*)\nТема: (.*)\n\n([\s\S]*)$/);if(m){$('.of-to',work).value=m[1];$('.of-subject',work).value=m[2];$('.of-mail-body',work).value=m[3]}else $('.of-mail-body',work).value=txt;};
    } else {
      const placeholder=id==='word'?'Начните вводить текст документа…': 'Введите заметку…';
      work.innerHTML=`<div class="of-doc-head"><input class="input of-doc-name" value="${id==='onenote'?'Моя заметка':'Новый документ'}"></div><textarea class="of-editor of-doc-text" placeholder="${placeholder}"></textarea>`;
      work._read=()=>`# ${$('.of-doc-name',work).value}\n\n${$('.of-doc-text',work).value}`;
      work._write=txt=>{const m=txt.match(/^# (.*)\n\n([\s\S]*)$/);if(m){$('.of-doc-name',work).value=m[1];$('.of-doc-text',work).value=m[2]}else $('.of-doc-text',work).value=txt;};
    }
    function content(){return work._read?work._read():'';}
    $('.of-save',body).onclick=async()=>{const suggested=(id==='excel'?'Таблица.csv':id==='powerpoint'?'Презентация.txt':id==='outlook'?'Черновик.eml':id==='onenote'?'Заметка.txt':'Документ.txt');const p=filePath||await UI.filePicker({mode:'save',dir:folder,name:suggested,ext:'txt',title:'Сохранить документ'});if(!p)return;try{FS.write(p,content());filePath=p;$('.of-status',body).textContent='Сохранено: '+FS.basename(p);}catch(e){UI.alert(def[1],e.message,'error');}};
    $('.of-open',body).onclick=async()=>{const p=await UI.filePicker({mode:'open',dir:folder,kinds:['text'],typeLabel:'Текстовые файлы'});if(!p)return;try{work._write?.(FS.read(p));filePath=p;$('.of-status',body).textContent='Открыто: '+FS.basename(p);}catch(e){UI.alert(def[1],e.message,'error');}};
    $('.of-new',body).onclick=()=>{if(work._write)work._write('');filePath=null;$('.of-status',body).textContent='Новый документ';};
    return w;
  }
  function store(){
    const w=WM.open({app:'appstore',title:'Microsoft Store · Каталог',width:850,height:620,minWidth:480,minHeight:360});const b=w.body;b.classList.add('of-app');
    b.innerHTML=`<div class="of-store-head"><div><h2>Каталог приложений</h2><p>Приложения Windows 12 · локальная коллекция</p></div><input class="input of-store-search" placeholder="Поиск приложений…"></div><div class="of-store-grid"></div>`;
    const grid=$('.of-store-grid',b);function render(q=''){grid.innerHTML=definitions.filter(d=>d[0]!=='appstore'&&(d[1]+' '+d[3]).toLowerCase().includes(q.toLowerCase())).map(d=>`<article class="of-store-card"><div class="of-store-icon">${Icons.ui(d[2],30)}</div><div><b>${d[1]}</b><p>${d[3]}</p><small>${d[4]}</small></div><button class="btn primary" data-open="${d[0]}">Открыть</button></article>`).join('')||'<p>Ничего не найдено.</p>';}
    $('.of-store-search',b).oninput=e=>render(e.target.value);grid.onclick=e=>{const btn=e.target.closest('[data-open]');if(btn)Apps.launch(btn.dataset.open)};render();return w;
  }
  definitions.forEach(d=>Apps.register({id:d[0],name:d[1],icon:d[2],desc:d[3],keywords:`${d[1]} ${d[3]} office microsoft`,launch:()=>open(d[0])}));
  return {definitions};
})();
