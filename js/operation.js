// Одна форма для компании, карточек объектов и списка «Мои объекты».
import { sb, S, check } from "./db.js?v=39";
import { can } from "./access.js?v=39";
import { esc, $, $$, toast, modal, confirmBox, spick } from "./ui.js?v=39";
import { today } from "./calendar.js?v=39";

const kinds = { out:"Расход", in:"Доход", transfer:"Перевод" };
const receiptStore = () => sb.storage.from("finance-receipts");
const maxSize = 10*1024*1024;
const formats = {png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp",pdf:"application/pdf"};
const options = (pairs, chosen) => pairs.map(([key,label]) =>
  `<option value="${esc(key)}"${key===chosen?" selected":""}>${esc(label)}</option>`).join("");
const line = (label,html,key) => `<div class="op-line" data-row-key="${key}"><span>${label}</span><i></i>${html}</div>`;
const pick = (label,key,opts,value) => line(label,`<select aria-label="${label}" name="${key}">${options(opts,value)}</select>`,key);
const paperclip = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M20 11 11 20a6 6 0 0 1-8-8L13 2a4 4 0 0 1 6 6L9 18a2 2 0 0 1-3-3l9-9"/></svg>';

async function receiptType(blob,name) {
  const ext = name.split(".").pop().toLowerCase();
  if (!blob.size || blob.size>maxSize) throw Error("Выберите непустой файл до 10 МБ");
  const b = new Uint8Array(await blob.slice(0,12).arrayBuffer());
  const head = String.fromCharCode(...b);
  const detected = head.startsWith("%PDF-") ? "application/pdf" :
    head.startsWith("\x89PNG\r\n\x1a\n") ? "image/png" :
    head.startsWith("\xff\xd8\xff") ? "image/jpeg" :
    head.startsWith("RIFF") && head.slice(8)==="WEBP" ? "image/webp" : "";
  if (!detected || formats[ext]!==detected) throw Error("Нужен чек в PDF, JPG, PNG или WebP");
  return detected;
}

export function operation(o, refs, done) {
  const { project, permissions:pm, scoped }=refs, local=!!(project||scoped);
  const synced=!!(o.payment_id||o.payout_id);
  const fixed=local && (synced||o.type==="transfer"||!!o.person_id);
  const edit=local ? !fixed && (project ? !!pm.fin_add : scoped.length>0) : can("finance","edit");
  const remove=!!o.id && !fixed && !synced && (project ? !!pm.fin_del : can("finance","delete"));
  const lock=!!o.id && (synced||!edit);
  const id=o.id||crypto.randomUUID();
  const accounts=(refs.acc||[]).filter(a=>a.active!==false||a.id===o.account_id||a.id===o.to_account_id).map(a=>[a.id,a.name]);
  const accList=[["","Выбрать счёт"],...accounts];
  const typeNames=local && o.type!=="transfer"?["out","in"]:Object.keys(kinds);
  const types=typeNames.map(t=>`<button type="button" data-kind="${t}" aria-pressed="${t===o.type}" ${lock?"disabled":""}>${t==="in"?"↙":t==="transfer"?"⇄":"↗"} ${kinds[t]}</button>`).join("");
  const choice=project?`<strong title="${esc(project.name)}">${esc(project.name)}</strong>`:
    scoped?`<select name="project_id" aria-label="Объект">${options(scoped.map(p=>[p.id,p.name]),o.project_id)}</select>`:'<div data-prj></div>';
  const account=accounts.length||!local?pick("Счёт","account_id",accList,o.account_id||accounts[0]?.[0]||""):
    (!o.id?line("Счёт","<strong>Основной</strong>","account_id"):"");
  let file=null, sending=false, type=o.type||"out", url="", receipt=o.receipt_path, ticket=0;
  const opener=document.activeElement;
  const background=document.querySelector("#app .shell");
  const {el,close}=modal({
    title:o.id?kinds[type]:"Новая операция",
    body:`${synced||fixed?'<div class="note">Связанная операция. Сумма и дата меняются в источнике.</div>':""}
      <section class="op-ticket">
        <div class="op-top">
          <div class="op-kinds" role="group" aria-label="Вид операции">${types}</div>
          <div class="op-amount"><input autofocus inputmode="decimal" autocomplete="off" maxlength="18" name="amount"
            value="${esc(o.amount??"")}" placeholder="0" aria-label="Сумма в рублях" ${lock?"readonly":""}><b>₽</b></div>
          <input name="comment" class="op-purpose" placeholder="Назначение платежа" aria-label="Назначение платежа" maxlength="500" value="${esc(o.comment)}">
        </div>
        <div class="op-fields">
          ${pick("Статус","planned",[["fact","Оплачено"],["plan","Запланировано"]],o.planned?"plan":"fact")}
          ${account}
          ${local?"":pick("На счёт","to_account_id",accList,o.to_account_id)}
          ${line("Дата",`<input type="date" name="date" aria-label="Дата" value="${esc(o.date||today())}">`,"date")}
          ${line("Объект",choice,"project")}
          ${pick("Статья","category_id",[])}
        </div>
        <div class="op-receipt">
          <input type="file" accept=".jpg,.jpeg,.png,.pdf,.webp" hidden>
          <button type="button" data-view hidden></button>
          ${edit?`<button type="button" data-attach>${paperclip}<span></span></button>
          <button type="button" data-clear-file hidden>Убрать</button>`:""}
        </div>
        <div data-image hidden></div>
      </section>`,
    footer:`${remove?'<button class="btn danger" data-pt="1" data-del>Удалить</button>':""}
      ${edit&&o.planned&&!synced?'<button class="btn" data-run>Провести сегодня</button>':""}
      ${edit?'<button class="btn primary" data-pt="1" data-ok></button>':'<button class="btn" data-close>Закрыть</button>'}`,
    onClose:()=>{
      if(background)background.inert=false;
      if(url) URL.revokeObjectURL(url);
      window.removeEventListener("hashchange",close);
      if(opener?.isConnected) opener.focus({preventScroll:true});
    }
  });
  const wrap=el.closest(".scrim");
  if(background)background.inert=true;
  wrap.classList.add("op-scrim");
  if(!o.id) wrap.classList.add("op-drawer");
  el.classList.add("op-modal");
  el.setAttribute("aria-modal","true");
  window.addEventListener("hashchange",close);
  const input=k=>$('[name="'+k+'"]',el);
  const amount=input("amount"),category=input("category_id"),status=input("planned");
  const btn=$("[data-ok]",el),viewer=$("[data-image]",el),view=$("[data-view]",el),attach=$("[data-attach]",el);
  const clear=$("[data-clear-file]",el),picker=$('input[type="file"]',el);
  if(!local) {
    spick($("[data-prj]",el),{name:"project_id",value:o.project_id||"",ph:"Без объекта",
      opts:refs.prj.map(p=>[p.id,(p.kind==="dev"?"Проект · ":"Внедрение · ")+p.name]).sort((a,b)=>a[1].localeCompare(b[1],"ru"))});
    $("[data-prj] input",el).setAttribute("aria-label","Найти проект или внедрение");
  }
  if(lock) {status.disabled=true;input("date").disabled=true;}
  if(!edit) $$("input,select",el).forEach(i=>i.disabled=true);
  const syncAmount=()=>{
    amount.style.width=Math.max(1,amount.value.length+0.2)+"ch";
    amount.parentElement.classList.toggle("long",amount.value.length>9);
  };
  amount.onblur=()=>{
    const raw=amount.value.trim().replace(/\s/g,"").replace(".",",");
    if(/^\d{1,12}(,\d{1,2})?$/.test(raw)) {
      const [whole,cents]=raw.split(",");
      amount.value=Number(whole).toLocaleString("ru-RU")+(cents!==undefined?","+cents:"");
      syncAmount();
    }
  };
  syncAmount();amount.oninput=syncAmount;amount.onblur();
  function sync() {
    el.dataset.type=type;
    $$("[data-kind]",el).forEach(b=>b.setAttribute("aria-pressed",b.dataset.kind===type));
    const tr=type==="transfer";
    category.parentElement.hidden=tr;
    if(input("to_account_id")) input("to_account_id").parentElement.hidden=!tr;
    const categories=refs.cat.filter(c=>c.type===type&&(c.active!==false||c.id===o.category_id));
    category.innerHTML=options([["","Без статьи"],...categories.map(c=>[c.id,c.name])],type===o.type?o.category_id:null);
    if(btn) btn.textContent=o.id?"Сохранить":({out:"Добавить расход",in:"Добавить доход",transfer:"Перевести"})[type];
  }
  function statusLabel(){
    status.classList.toggle("paid",status.value==="fact");
    if(!o.id&&btn) btn.textContent=status.value==="plan"?"Запланировать":({out:"Добавить расход",in:"Добавить доход",transfer:"Перевести"})[type];
  }
  $$("[data-kind]",el).forEach(b=>b.onclick=()=>{
    if(type===b.dataset.kind)return;
    type=b.dataset.kind;sync();statusLabel();
  });
  sync();status.onchange=statusLabel;statusLabel();

  function refreshFile() {
    ticket++;
    if(url) URL.revokeObjectURL(url);
    url="";viewer.hidden=true; viewer.replaceChildren();
    view.hidden=!file&&!receipt;
    view.textContent=file?.name||(receipt?o.receipt_name:"");
    if(attach) {
      $("span",attach).textContent=file||receipt?"Заменить чек":"Прикрепить чек";
      clear.hidden=!file&&!receipt;
      clear.textContent=file&&o.receipt_path?"Отменить замену":"Убрать";
    }
    $(".op-receipt",el).hidden=!edit&&!receipt;
  }
  refreshFile();
  if(attach) {
    attach.onclick=()=>picker.click();
    clear.onclick=()=>{receipt=file?o.receipt_path:null;file=null;refreshFile();};
    picker.onchange=async()=>{
      const next=picker.files[0];picker.value="";
      if(!next)return;
      try {
        await receiptType(next,next.name);
        if(next.name.length>200) throw Error("Сократите название чека до 200 символов");
        file=next;refreshFile();
      } catch(e) {toast(e.message,true);}
    };
  }
  view.onclick=async()=>{
    if(!viewer.hidden){viewer.hidden=true;return;}
    const current=++ticket;
    try {
      const blob=file||check(await receiptStore().download(receipt));
      const mime=await receiptType(blob,view.textContent);
      if(current!==ticket||!el.isConnected)return;
      if(background)background.inert=false;
      if(url) URL.revokeObjectURL(url);
      url=URL.createObjectURL(blob.slice(0,blob.size,mime));
      viewer.innerHTML=`${mime==="application/pdf"?`<iframe title="Чек" src="${url}"></iframe>`:`<img alt="Чек" src="${url}">`}
        <a download="${esc(view.textContent)}" href="${url}">Скачать чек</a>`;
      viewer.hidden=false;viewer.scrollIntoView({block:"nearest"});
    } catch {toast("Не удалось открыть чек. Проверьте подключение и доступ.",true);}
  };

  function collect(run) {
    const number=amount.value.trim().replace(/[\s\u00a0]/g,"").replace(",",".");
    if(!synced&&(!/^\d{1,12}(\.\d{1,2})?$/.test(number)||Number(number)<=0)) throw Error("Укажите сумму больше нуля с точностью до копейки");
    const accountId=input("account_id")?.value;
    if(!local&&!accountId) throw Error("Выберите счёт");
    const to=input("to_account_id")?.value;
    if(type==="transfer"&&(!to||to===accountId)) throw Error("Выберите другой счёт для перевода");
    const row={comment:input("comment").value.trim(),category_id:type==="transfer"?null:category.value||null};
    if(accountId) row.account_id=accountId;
    if(!project || !o.id) {
      row.project_id=project?.id||input("project_id")?.value||null;
      if(local) {
        const p=project||scoped.find(p=>p.id===row.project_id);
        if(!p) throw Error("Выберите доступный объект");
        row.contract_id=p.contract_id||null;
      }
    }
    if(!synced) {
      if(!input("date").value) throw Error("Укажите дату");
      Object.assign(row,{type,amount:Number(number),date:run?today():input("date").value,planned:!run&&status.value==="plan"});
      if(!local) row.to_account_id=type==="transfer"?to:null;
    }
    return row;
  }

  async function send(action) {
    if(sending)return;
    sending=true;
    let uploaded=null, saved=false;
    try {
      const deleting=action==="delete";
      if(deleting&&!await confirmBox("Удалить операцию вместе с чеком?","Удалить"))return;
      const row=deleting?{}:collect(action==="run");
      wrap.setAttribute("aria-busy","true");el.inert=true;
      if(btn) btn.textContent="Сохраняем…";
      if(!deleting&&file) {
        const area=(project?.id||row.project_id||"company");
        const path=S.user.id+"/"+area+"/"+id+"/"+crypto.randomUUID();
        const contentType=await receiptType(file,file.name);
        const upload=await receiptStore().upload(path,file,{contentType,cacheControl:"0",upsert:false});
        if(upload.error) throw Error("Чек не загружен. Проверьте доступ и размер файла. Операция не сохранена.");
        uploaded=path;row.receipt_path=path;row.receipt_name=file.name;
      } else if(!deleting&&o.receipt_path&&!receipt) {
        row.receipt_path=null;row.receipt_name=null;
      }
      const table=sb.from("fin_ops");
      const query=deleting?table.delete().eq("id",id):o.id?table.update(row).eq("id",id):table.insert({...row,id});
      const result=await query.select("id");
      if(result.error||!result.data?.length) {
        if(result.error?.code==="23505") throw Error("Операция уже существует. Закройте окно и обновите список.");
        if(result.error?.message?.match(/fetch|network|соединен|нет ответа/i)) throw Error("Связь прервалась. Проверьте список операций перед повтором.");
        throw Error("Операция не сохранена. Проверьте поля и права на этот объект.");
      }
      saved=true;
      if(o.receipt_path&&(deleting||uploaded||!receipt)) receiptStore().remove([o.receipt_path]).catch(()=>{});
    } catch(e) {
      if(uploaded&&!saved) receiptStore().remove([uploaded]).catch(()=>{});
      toast(e.message,true);
    } finally {
      sending=false;
      wrap.removeAttribute("aria-busy");el.inert=false;
      if(saved) {
        close();toast(action==="delete"?"Удалено":"Сохранено");
        done?.();
      } else {syncButton();}
    }
  }
  function syncButton() {
    if(!btn)return;
    btn.textContent=o.id?"Сохранить":"Добавить";
    statusLabel();
  }
  if(btn)btn.onclick=()=>send("save");
  if($("[data-run]",el)) $("[data-run]",el).onclick=()=>send("run");
  if($("[data-del]",el)) $("[data-del]",el).onclick=()=>send("delete");
}


// Размер одной выдачи Supabase ограничен. Финансовые итоги должны учитывать всю историю.
export async function readOperations(projects,fields="*") {
  const ops=[];
  for(let offset=0;;offset+=500) {
    let query=sb.from("fin_ops").select(fields);
    if(projects) query=query.in("project_id",projects);
    const page=check(await query.order("date",{ascending:false}).order("created_at",{ascending:false}).order("id").range(offset,offset+499));
    ops.push(...page);
    if(page.length<500)return ops;
  }
}
