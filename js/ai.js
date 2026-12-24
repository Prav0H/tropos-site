import { sb, check, personName } from "./db.js?v=42";
import { $, $$, esc, toast, modal, confirmBox, onLeave } from "./ui.js?v=42";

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
 let renderedLive=false;
 let active=true,working=false,refreshing=false,filter="",cfg,logs=[],memory=[],pulse,primary=false;
 box.innerHTML='<div class="boot">Открываем команду…</div>';
 const id=p.id;
 const recent=()=>get(sb.from("ai_jobs").select("id,lead,together,input,state,outcome,details,review_note,reviewed_by,task_id,result_task,created_at,updated_at").eq("project_id",id).order("created_at",{ascending:false}).limit(30));
 const load=async()=>{
  const [settings,items,events,heartbeat,actor]=await Promise.all([
   get(sb.from("ai_settings").select("*").eq("project_id",id).maybeSingle()),
   get(sb.from("ai_memory").select("id,kind,body,created_at,author").eq("project_id",id).eq("archived",false).order("created_at",{ascending:false}).limit(500)),
   recent(),get(sb.from("ai_pulse").select("seen_at").limit(1).maybeSingle()),get(sb.rpc("ai_actor"))
  ]);
  cfg=settings||{enabled:false,reply:true,accept:true,review:true,approval:true,create_tasks:true,lead:"gpt"};
  memory=items||[];logs=events||[];pulse=heartbeat?.seen_at;primary=actor==="owner";
 };
 const save=async patch=>{
  if(!primary||working)return;
  working=true;
  try{
   await get(sb.from("ai_settings").upsert({project_id:id,...cfg,...patch},{onConflict:"project_id"}));
   await load();draw();toast("Настройки сохранены");
  }catch(e){toast(e.message||"Не удалось сохранить",true);draw()}finally{working=false}
 };
 const setupChat=()=> {
   const instruction=app=>[
     'Этот чат ведём только по проекту «'+p.name+'» в Tropos (ID '+p.id+').',
     'Пользуйся подключением '+app+'. Перед вопросами о проекте и его задачах сам проверяй актуальные данные, решения и память этого проекта.',
     'Если я прямо прошу поставить задачу, зафиксировать вектор или решение, запиши это в тот же проект один раз и подтверди результат после проверки.',
     'Не публикуй обсуждение или личные сведения. В чат проекта отправляй только краткий итог. Если подключение недоступно или проект не совпадает, остановись и сообщи мне.',
     'Сейчас только прочитай проект и назови его и последний вектор. Ничего не записывай.'
   ].join(" ");
   modal({
    title:"Связать личный чат с проектом",
    body:`<div class="ai-binding">
     <p>Открой отдельный чат для «${esc(p.name)}». Выбери подключение один раз и отправь в этот чат текст ниже.</p>
     <label>Где будешь работать<select data-app><option value="Tropos Cloud">ChatGPT · Tropos Cloud</option><option value="Tropos claude">Claude · Tropos claude</option></select></label>
     <textarea readonly data-binding aria-label="Инструкция для личного чата"></textarea>
     <p class="small muted">Дальше возвращайся в этот же разговор. Чтобы сохранить правило для новых разговоров, добавь его в инструкции отдельного проекта в ChatGPT или Claude. Сервис может попросить выбрать подключение или подтвердить запись.</p>
     <div role="status" data-copy-msg></div></div>`,
    footer:'<button class="btn" data-close>Закрыть</button><button class="btn primary" data-copy>Скопировать инструкцию</button>',
    onMount(el){
      const field=$("[data-binding]",el),app=$("[data-app]",el),msg=$("[data-copy-msg]",el);
      app.onchange=()=>{ field.value=instruction(app.value);msg.textContent="" };
      app.onchange();
      $("[data-copy]",el).onclick=async()=>{
        try{await navigator.clipboard.writeText(field.value);msg.textContent="Скопировано. Вставь текст в отдельный чат."}
        catch{field.focus();field.select();msg.textContent="Текст выделен. Выбери «Копировать»."}
      };
    }
   });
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
  const pending=logs.filter(j=>["failed","hold","running","queued"].includes(j.state));
  const busy=pending.some(j=>j.state==="running");
  box.innerHTML=`<section class="ai-team">
    <div class="ai-strip"><div class="ai-mark" aria-hidden="true"><i>G</i><i>C</i></div><div class="ai-title"><h2>GPT и Claude</h2>
      <span class="ai-health ${on&&(live||busy)?"here":""}">${paused?"Проект на паузе или закрыт":!on?"Команда выключена":busy?"Идёт работа":live?"На связи · компьютер Левона":"Ожидаем компьютер Левона"}</span></div>
      ${primary?'<button class="btn sm ai-bind" data-bind>Чат на телефоне</button>':""}
      <div class="ai-master"><b>${cfg.enabled?"Автоматически":"Включить"}</b>${toggle("enabled",cfg.enabled,"Автоматическая работа")}</div></div>
    <div class="ai-columns">
      <section class="ai-box"><header><h3>Правила работы</h3></header>
       <div class="ai-lead"><span>Кто принимает поручения без имени из личных чатов</span><div>${Object.entries(names).map(([k,n])=>`<button data-lead="${k}" aria-pressed="${cfg.lead===k}">${n}</button>`).join("")}</div></div>
       ${fields.map(([k,t,d])=>`<div class="ai-rule"><div><b>${t}</b><small>${d}</small></div>${toggle(k,cfg[k],t)}</div>`).join("")}
       <p class="ai-explain">Для совместной работы начни с «ГПТ и Клод, …». Сообщения без обращения и переписка коллег служат контекстом. Финансовые операции, удаление и изменение доступов автоматически не выполняются.</p>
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
   if(b.hasAttribute("data-bind"))return setupChat();
   if(enable){
    if(enable==="enabled"&&cfg.enabled&&pending.length&&!await confirmBox("Остановить команду и отменить ожидающие поручения этого проекта?","Остановить"))return;
    await save({[enable]:!cfg[enable]});return;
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
    const old=JSON.stringify([cfg,memory,logs,renderedLive]);
    await load();
    if(JSON.stringify([cfg,memory,logs,!!pulse&&Date.now()-Date.parse(pulse)<150000])!==old)draw();
   }catch{}finally{refreshing=false}
 };
 const timer=setInterval(refresh,25000);
 onLeave(()=>{active=false;clearInterval(timer);box.onclick=null});
 await load();draw();
}
