import { providers, privateAddress, activeHelper, changeTeam, instructions } from "./ai_projects.js?v=43";
import { sb, check, personName } from "./db.js?v=43";
import { $, $$, esc, toast, modal, confirmBox, onLeave } from "./ui.js?v=43";

const names={gpt:"GPT",claude:"Claude"};
const states={queued:"В очереди",running:"В работе",hold:"Нужно решение",failed:"Нужна проверка",done:"Готово",skipped:"Остановлено"};
const kinds={vector:"Вектор",decision:"Решение",fact:"Факт",result:"Результат"};
const fields=[
 ["reply","Отвечать в чате","Только Левону, если сообщение начинается с «ГПТ,» или «Клод,»."],
 ["accept","Принимать задачи","Начинать работу по новым назначениям."],
 ["create_tasks","Создавать задачи","Передавать поручения из чата в задачник."],
 ["review","Проверять друг друга","Второй помощник проверит ответ до отправки."],
 ["approval","Согласовывать предложения","Спрашивать перед созданием задачи по инициативе ИИ."]
];
const time=s=>new Date(s).toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
const label=x=>esc(personName(x)||"Участник");
const toggle=(k,on,title)=>`<button type="button" class="ai-toggle" role="switch" aria-label="${esc(title)}" aria-checked="${!!on}" data-enable="${k}"><span></span></button>`;
const get=async promise=>{const r=await promise;check(r);return r.data};
const cut=s=>s.length>190?s.slice(0,187)+"…":s;
export async function aiPanel(box,p){
 let renderedLive=false,links={};
 let active=true,working=false,refreshing=false,filter="",cfg,logs=[],memory=[],pulse,primary=false;
 box.innerHTML='<div class="boot">Открываем команду…</div>';
 const id=p.id;
 const recent=()=>get(sb.from("ai_jobs").select("id,lead,together,input,state,outcome,details,review_note,reviewed_by,task_id,result_task,created_at,updated_at").eq("project_id",id).order("created_at",{ascending:false}).limit(30));
 const load=async()=>{
  const [settings,items,events,heartbeat,actor,personal]=await Promise.all([
   get(sb.from("ai_settings").select("*").eq("project_id",id).maybeSingle()),
   get(sb.from("ai_memory").select("id,kind,body,created_at,author").eq("project_id",id).eq("archived",false).order("created_at",{ascending:false}).limit(500)),
   recent(),get(sb.from("ai_pulse").select("seen_at").limit(1).maybeSingle()),get(sb.rpc("ai_actor")),
   sb.from("ai_chat_links").select("provider,url").eq("project_id",id)
  ]);
  cfg=settings||{enabled:false,gpt_enabled:true,claude_enabled:true,reply:true,accept:true,review:true,approval:true,create_tasks:true,lead:"gpt"};
  links={};
  if(actor==="owner")for(const row of personal?.data||[]){
   const url=privateAddress(row.provider,row.url);
   if(url)links[row.provider]=url;
  }
  memory=items||[];logs=events||[];pulse=heartbeat?.seen_at;primary=actor==="owner";
 };
 const save=async patch=>{
  if(!primary||working)return;
  working=true;
  try{
   const table=sb.from("ai_settings");
   if(cfg.updated_at){
    const saved=await get(table.update(patch).eq("project_id",id).eq("updated_at",cfg.updated_at).select("project_id").maybeSingle());
    if(!saved){await load();draw();toast("Настройки обновились на другом устройстве. Проверь выбор.",true);return}
   }else await get(table.insert({project_id:id,...cfg,...patch}));
   await load();draw();toast("Настройки сохранены");
  }catch(e){toast(e.message||"Не удалось сохранить",true);draw()}finally{working=false}
 };
 const setupChat=key=>{
   if(!primary||!Object.hasOwn(providers,key))return;
   const app=providers[key],saved=links[key]||"";
   modal({
    title:app.name+" · "+p.name,
    body:`<div class="ai-binding">
     ${saved?`<a class="btn primary" href="${esc(saved)}" target="_blank" rel="noopener noreferrer">Открыть мою переписку ↗</a>`:""}
     <details ${saved?"":"open"}><summary>Как подключить личный чат</summary>
      <div class="ai-bind-steps">
       <p>Скопируй инструкцию и <a href="${app.home}" target="_blank" rel="noopener noreferrer">открой ${app.name} ↗</a>. Выбери подключение <b>${app.plugin}</b> и отправь текст в новом разговоре.</p>
       <textarea readonly data-binding aria-label="Инструкция для личного чата" rows="3"></textarea>
       <button class="btn sm" data-copy>Скопировать инструкцию</button>
       <p class="small muted">Проверь название проекта в ответе. Дальше пиши в этой же беседе. «Пауза Tropos» и «Продолжить Tropos» действуют как инструкции для этого разговора.</p>
      </div>
     </details>
     <label>Адрес личной переписки<input data-chat-url type="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${app.prefix}…" value="${esc(saved)}"></label>
     <p class="small muted">Скопируй адрес из строки браузера после ответа. Ссылка из меню «Поделиться» здесь не подходит. Сохранённая кнопка появится на твоих устройствах.</p>
     <div role="status" data-copy-msg></div></div>`,
    footer:(saved?'<button class="btn ghost sm" data-unlink>Отвязать</button>':"")+'<button class="btn" data-close>Закрыть</button><button class="btn primary" data-save-chat>Сохранить</button>',
    onMount(el,close){
     const field=$("[data-binding]",el),input=$("[data-chat-url]",el),msg=$("[data-copy-msg]",el);
     field.value=instructions(p,key);
     $("[data-copy]",el).onclick=async()=>{
      try{await navigator.clipboard.writeText(field.value);msg.textContent="Текст скопирован. Отправь его в новый чат "+app.name+"."}
      catch{field.focus();field.select();msg.textContent="Текст выделен. Выбери «Копировать»."}
     };
     const commit=async remove=>{
      if(working||!active)return;
      const url=remove?"":privateAddress(key,input.value);
      if(!remove&&!url){msg.textContent="Нужен личный адрес вида "+app.prefix+"…";input.focus();return}
      if(!remove&&url===saved){close();return}
      if(saved&&!await confirmBox(remove?"Убрать ссылку из Tropos? Переписка в "+app.name+" сохранится.":"Заменить ссылку на личную переписку?",remove?"Отвязать":"Заменить"))return;
      if(!el.isConnected||!active||working)return;
      el.setAttribute("aria-busy","true");working=true;
      try{
       const db=sb.from("ai_chat_links");
       const query=saved?(remove?db.delete():db.update({url})).eq("project_id",id).eq("provider",key):db.insert({project_id:id,provider:key,url});
       const {error,data}=await query.select("provider");
       if(error||data?.length!==1){
        msg.textContent=error?.code==="23505"?"Этот чат уже привязан. Для каждого проекта нужен отдельный разговор.":"Не удалось сохранить. Обнови страницу и проверь адрес.";
        return;
       }
       if(remove)delete links[key];else links[key]=url;
       el.removeAttribute("aria-busy");close();draw();toast(remove?"Ссылка убрана":"Ссылка сохранена");
      }catch{msg.textContent="Нет связи. Повтори сохранение."}
      finally{working=false;el.removeAttribute("aria-busy")}
     };
     $("[data-save-chat]",el).onclick=()=>commit(false);
     const detach=$("[data-unlink]",el);if(detach)detach.onclick=()=>commit(true);
    }
   });
 };
 const assistantCard=key=>{
  const app=providers[key],url=links[key],on=activeHelper(cfg,key);
  return `<section class="ai-assistant ${on?"selected":""}">
   <div class="ai-who"><i aria-hidden="true">${names[key][0]}</i><div><b>${names[key]}</b><small>${on?"Включён в проекте":"Выключен в проекте"}</small></div>
    ${toggle(key+"_enabled",on,"Автоматическая работа "+names[key])}</div>
   ${primary?`<div class="ai-private">${url?`<a class="btn sm" data-private="${key}" href="${esc(url)}" rel="noopener noreferrer" target="_blank">Открыть ${app.name} ↗</a><button class="ai-link" data-bind="${key}" aria-label="Настроить ссылку ${app.name}">Настроить</button>`:`<button class="btn sm" data-bind="${key}">Подключить личный чат ${app.name}</button>`}</div>`:""}
  </section>`;
 };
 const addMemory=()=>modal({
   title:"Добавить в память проекта",
   body:'<label class="ai-field">Тип<select data-kind><option value="vector">Вектор развития</option><option value="decision">Решение</option><option value="fact">Факт</option></select></label><label class="ai-field">Что нужно учитывать<textarea data-body rows="5" maxlength="4000" placeholder="Например, каждую пятницу готовим короткий отчёт по этапам"></textarea></label><p class="small muted">Эту запись увидят владельцы. Помощники учтут её в пределах этого проекта.</p>',
   footer:'<button class="btn" data-close>Отмена</button><button class="btn primary" data-store>Сохранить</button>',
   onMount(el,close){
    const b=$("[data-store]",el),field=$("[data-body]",el);field.focus();
    b.onclick=async()=>{const body=field.value.trim();if(!body){field.focus();return}b.disabled=true;
     try{await get(sb.rpc("ai_remember",{p_project:id,p_kind:$("[data-kind]",el).value,p_body:body}));close();filter="";await load();draw()}
     catch(e){toast(e.message||"Запись не сохранена",true)}finally{b.disabled=false}
    };
   }
 });
 const card=m=>`<article class="ai-note ${m.kind==='vector'?'ai-vector':''}">
    <header><b>${kinds[m.kind]}</b><small>${label(m.author)} · ${time(m.created_at)}</small></header>
    <p>${esc(cut(m.body))}</p>
    <div>${m.body.length>190?`<button class="ai-link" data-more="${m.id}">Читать полностью</button>`:""}
    ${primary?`<button class="ai-link" data-forget="${m.id}">В архив</button>`:""}</div></article>`;
 const event=j=>`<details data-job="${j.id}" class="ai-event"><summary>
   <i class="ai-state ${j.state}">${states[j.state]}</i><span>${esc(cut(j.input))}</span><small>${names[j.lead]}${j.reviewed_by?" + "+label(j.reviewed_by):""} · ${time(j.created_at)}</small></summary>
   <div class="ai-e-body">${j.outcome?`<b>${esc(j.outcome)}</b>`:""}${j.details?`<p>${esc(j.details)}</p>`:""}
   ${j.review_note?`<aside>Проверка · ${label(j.reviewed_by)}<p>${esc(j.review_note)}</p></aside>`:""}
   ${primary?`<div class="ai-decide">${j.state==="hold"?'<button class="btn primary sm" data-command="approve">Создать задачу</button>':""}
   ${j.state==="failed"?'<button class="btn sm" data-command="retry">Повторить</button>':""}
   ${["queued","running","hold","failed"].includes(j.state)?'<button class="btn sm" data-command="cancel">Отменить</button>':""}</div>`:""}</div></details>`;
 function draw(){
  if(!active||!box.isConnected)return;
  const live=pulse&&Date.now()-Date.parse(pulse)<150000;
  renderedLive=!!live;
  const opened=$$("details[open]",box).map(el=>el.dataset.job);


  const filtered=memory.filter(m=>!filter||m.kind===filter).sort((a,b)=>Number(b.kind==="vector")-Number(a.kind==="vector"));
  const paused=["done","archive","paused","cancelled"].includes(p.status);
  const on=!paused&&cfg.enabled;
  const pair=activeHelper(cfg,"gpt")&&activeHelper(cfg,"claude");
  const team=Object.keys(names).filter(k=>activeHelper(cfg,k)).map(k=>names[k]).join(" и ");
  const resume=cfg.gpt_enabled===false&&cfg.claude_enabled===false?"Включить обоих":cfg.gpt_enabled===false?"Включить Claude":cfg.claude_enabled===false?"Включить GPT":"Включить обоих";
  const pending=logs.filter(j=>["failed","hold","running","queued"].includes(j.state));
  const busy=pending.some(j=>j.state==="running");
  box.innerHTML=`<section class="ai-team">
    <div class="ai-strip"><div class="ai-mark" aria-hidden="true"><i>G</i><i>C</i></div><div class="ai-title"><h2>${team||"Команда ИИ"}</h2>
      <span class="ai-health ${on&&(live||busy)?"here":""}">${paused?"Проект на паузе или закрыт":!on?"Команда выключена":busy?"Идёт работа":live?"На связи · компьютер Левона":"Ожидаем компьютер Левона"}</span></div>
      <div class="ai-master"><b>${cfg.enabled?"Автоматически":resume}</b>${toggle("enabled",cfg.enabled,cfg.enabled?"Автоматическая работа":resume)}</div></div>
    <div class="ai-pair">${assistantCard("gpt")}${assistantCard("claude")}</div>
    ${primary?`<p class="ai-tip">Переключатели управляют автоматической работой только в этом проекте. Личные чаты доступны отдельно, даже когда компьютер выключен. Новые поручения из очереди выполнятся после входа в Windows.</p>`:""}
    <div class="ai-columns">
      <section class="ai-box"><header><h3>Правила работы</h3></header>
       ${pair?`<div class="ai-lead"><span>Кто принимает поручения без имени из личных чатов</span><div>${Object.entries(names).map(([k,n])=>`<button data-lead="${k}" aria-pressed="${cfg.lead===k}">${n}</button>`).join("")}</div></div>`:""}
       ${fields.filter(([k])=>k!=="review"||pair).map(([k,t,d])=>`<div class="ai-rule"><div><b>${t}</b><small>${d}</small></div>${toggle(k,cfg[k],t)}</div>`).join("")}
       <p class="ai-explain">${pair?"Для совместной работы начни с «ГПТ и Клод, …».":"Обращения и задачи для двоих работают, когда включены оба помощника."} Сообщения без обращения и переписка коллег служат контекстом. Финансовые операции, удаление и изменение доступов автоматически не выполняются.</p>
      </section>
      <section class="ai-box"><header><h3>Память проекта</h3>${primary?'<button class="btn primary sm" data-add-note>+ Запись</button>':""}</header>
       <div class="ai-memhead"><select data-ai-filter aria-label="Фильтр памяти"><option value="">Все записи</option>${Object.entries(kinds).map(([k,n])=>`<option value="${k}" ${k===filter?"selected":""}>${n}</option>`).join("")}</select><small>Записей · ${filtered.length}</small></div>
       <div class="ai-notes">${filtered.map(card).join("")||'<div class="ai-none">Здесь появятся цели, решения и результаты. Напиши в чат «ГПТ, запомни…».</div>'}</div>
      </section>
    </div>
    <section class="ai-box ai-log"><header><h3>История работы</h3><small>${pending.length?"Требуют внимания или в работе · "+pending.length:"Последние поручения"}</small></header>
      ${logs.map(event).join("")||'<div class="ai-none">Новых поручений пока нет.</div>'}
    </section></section>`;
  $$("[data-job]",box).forEach(d=>{d.open=opened.includes(d.dataset.job)});
  $$("[data-enable],[data-lead]",box).forEach(b=>b.disabled=!primary);
  $("[data-ai-filter]",box).onchange=e=>{filter=e.target.value;draw()};
  box.onclick=async e=>{
   const b=e.target.closest("button");if(!b||working)return;
   const {enable,lead,more,forget,command}=b.dataset;
   if(b.hasAttribute("data-bind"))return setupChat(b.dataset.bind);
   if(enable){
    const patch=changeTeam(cfg,enable);
    const stops=cfg.enabled&&cfg[enable]&&["enabled","gpt_enabled","claude_enabled","reply","accept"].includes(enable);
    if(stops&&pending.some(j=>j.state!=="failed")&&!await confirmBox("Остановить затронутые поручения и убрать их из очереди?","Отключить"))return;
    await save(patch);return;
   }
   if(lead)return save({lead});
   if(b.hasAttribute("data-add-note"))return addMemory();
   if(more){const m=memory.find(v=>v.id===more);return modal({title:kinds[m.kind],body:`<div class="ai-content">${esc(m.body)}</div>`})}
   if(forget&&!await confirmBox("Убрать запись из активной памяти? Она больше не будет подставляться в задания.","В архив"))return;
   if(!command&&!forget)return;
   try{
     working=true;b.disabled=true;
     if(forget)await get(sb.from("ai_memory").update({archived:true}).eq("id",forget).eq("project_id",id));
     else await get(sb.rpc("ai_decide",{p_job:b.closest("[data-job]").dataset.job,p_action:command}));
     await load();draw();
   }catch(err){toast(err.message||"Не удалось обновить",true)}finally{working=false;b.disabled=false}
  };
 }
 const refresh=async()=>{
   if(!active||refreshing||working||document.hidden||!box.isConnected||box.contains(document.activeElement))return;
   refreshing=true;
   try{
    const old=JSON.stringify([cfg,links,memory,logs,renderedLive]);
    await load();
    if(JSON.stringify([cfg,links,memory,logs,!!pulse&&Date.now()-Date.parse(pulse)<150000])!==old)draw();
   }catch{}finally{refreshing=false}
 };
 const timer=setInterval(refresh,25000);
 onLeave(()=>{active=false;clearInterval(timer);box.onclick=null});
 await load();draw();
}
