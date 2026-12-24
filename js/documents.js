import { sb, S, check } from "./db.js?v=36";
import { esc, $, $$, modal, confirmBox, toast, onLeave, zk } from "./ui.js?v=36";
import { extOf, kb } from "./files.js?v=36";
import { objUrl } from "./objlib.js?v=36";
import { shortName } from "./people.js?v=36";

const bucket = () => sb.storage.from("project-docs");
const LIMIT = 50*1024*1024;
const format = (r) => r.folder ? "Папка" : extOf(r.name).toUpperCase() || "Файл";
const imageType = {__proto__:null,jpg:"jpeg",jpeg:"jpeg",gif:"gif",png:"png",webp:"webp",avif:"avif",bmp:"bmp"};
const date = v => new Date(v).toLocaleDateString("ru",{day:"numeric",month:"short",year:"numeric"});
const author = r => esc(shortName(r.author));
const button = (action,title,extra="")=>`<button type="button" class="btn sm ${extra}" data-action="${action}">${title}</button>`;
const report = e => toast(e.message || "Не удалось выполнить действие",true);
async function allRows(make) {
  const result=[];
  for(let offset=0;;offset+=500) {
    const page=check(await make().range(offset,offset+499));
    result.push(...page);
    if(page.length<500) return result;
  }
}
function versions(row) {
  return allRows(()=>sb.from("document_versions").select("*").eq("document_id",row.id).order("version",{ascending:false}));
}
async function fileBlob(v) {
  if(!v) throw new Error("Версия недоступна");
  const blob=check(await bucket().download(v.path));
  if(!blob || blob.size!==Number(v.bytes)) throw new Error("Не удалось загрузить файл целиком");
  return blob;
}
function icon(row) {
  return row.folder ? '<span class="df-folder" aria-hidden="true"></span>' :
    `<span class="df-icon" data-kind="${format(row)}">${esc(format(row).slice(0,5))}</span>`;
}
function keepURL(blob, urls) {
  const url=URL.createObjectURL(blob); urls.add(url); return url;
}
function release(urls) { urls.forEach(url=>URL.revokeObjectURL(url)); urls.clear(); }
async function saveCopy(v,row) {
  const blob=await fileBlob(v), a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([blob],{type:"application/octet-stream"}));
  a.download=row.name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}

export async function fileCards(box,p) {
  const rows=check(await sb.from("project_documents").select("*").eq("project_id",p.id).eq("folder",false)
    .is("trash_id",null).order("pinned",{ascending:false}).order("updated_at",{ascending:false}).limit(3));
  if(!box.isConnected) return;
  const urls=new Set(); onLeave(()=>release(urls));
  box.className="ov-docs";
  box.innerHTML=rows.map(r=>`<a href="${objUrl(p)}/files/${r.id}" title="${esc(r.name)}">
    <div class="ov-sheet" data-kind="${format(r)}"><small>tropos</small><b>${esc(r.name.replace(/\.[^.]+$/,""))}</b><i></i></div>
    <strong>${r.pinned?"★ ":""}${esc(r.name)}</strong><small>${format(r)} · ${kb(r.bytes)}</small></a>`).join("") ||
    `<a class="ov-none" href="${objUrl(p)}/files">Открыть папку проекта →</a>`;
  rows.forEach(async(r,i)=>{
    const mime=imageType[extOf(r.name)];
    const ext=extOf(r.name);
    if((!mime&&!["docx","xlsx","pptx"].includes(ext)) || r.bytes>400*1024 || navigator.connection?.saveData) return;
    try {
      const v=check(await sb.from("document_versions").select("*").eq("document_id",r.id).eq("version",r.version).single());
      const blob=await fileBlob(v);
      if(!mime){
        const {officePreview}=await import("./officepreview.js?v=36");
        const html=await officePreview(blob,ext,true);
        if(html&&box.isConnected) $$(".ov-sheet",box)[i].innerHTML=html;
        return;
      }
      if(box.isConnected) $$(".ov-sheet",box)[i].innerHTML=`<img alt="" src="${keepURL(blob.slice(0,blob.size,"image/"+mime),urls)}">`;
    } catch { /* При недоступной миниатюре остаётся обложка. */ }
  });
}

export async function documents(box,p,rights) {
  let viewer=null;
  let records=[], selected=null, parent=null, mode="all", filter="", loading=false, previewToken=0;
  const urls=new Set();
  onLeave(()=>{previewToken++;viewer?.close();release(urls);});
  const get=id=>records.find(r=>r.id===id);
  const folders=()=>records.filter(r=>r.folder&&!r.trash_id);
  const chain=id=>{
    const route=[],seen=new Set();
    while(id && get(id) && !seen.has(id)) { seen.add(id);route.unshift(get(id));id=get(id).parent_id; }
    return route;
  };
  const path=id=>["Документы",...chain(id).map(f=>f.name)].join(" / ");
  const route=location.hash.split("/")[4];
  box.innerHTML=`<div class="df-head"><h2>Документы</h2><input type="search" placeholder="Найти документ" aria-label="Поиск по всем папкам">
    ${rights.files_add?button("folder","+ Папка")+button("upload","↑ Загрузить","primary"):""}
    ${button("widths","Сбросить ширину")}${button("refresh","Обновить")}<input type="file" multiple hidden></div>
    <div class="df-grid"><nav aria-label="Папки" class="df-nav"></nav><div class="df-list"></div><section class="df-detail"></section></div>`;
  const nav=$(".df-nav",box), list=$(".df-list",box), detail=$(".df-detail",box);
  columnWidths($(".df-grid",box), $("[data-action=widths]",box));
  const search=$('input[type="search"]',box), picker=$('input[type="file"]',box);
  async function load(focus) {
    records=await allRows(()=>sb.from("project_documents").select("*").eq("project_id",p.id).order("id"));
    if(parent && (!get(parent) || get(parent).trash_id)) parent=null;
    if(focus && get(focus) && !get(focus).trash_id) {
      selected=focus; parent=get(focus).parent_id; mode="all"; clearFilter();
    }
    draw();
  }
  function clearFilter() { search.value=""; filter=""; }
  function enter(folder=null,view="all") {
    parent=folder; mode=view; selected=null; clearFilter(); draw();
  }
  function draw() {
    if(!box.isConnected) return;
    const bin=mode==="trash";
    const navItem=(key,label,active,depth=0)=>`<button data-folder="${key}" class="${active?"chosen":""}" style="--level:${depth}" title="${esc(label)}">${esc(label)}</button>`;
    nav.innerHTML=navItem("root","Все файлы",!parent&&mode==="all")+navItem("pinned","★ Закреплённые",mode==="pinned")+
      folders().sort((a,b)=>path(a.id).localeCompare(path(b.id),"ru")).map(f=>navItem(f.id,"▱  "+f.name,parent===f.id,Math.min(chain(f.id).length-1,5))).join("")+
      (rights.files_del?navItem("trash","Корзина",bin):"");
    const rows=records.filter(r=>bin?r.trash_id===r.id:!r.trash_id && (mode==="pinned"?r.pinned:filter||r.parent_id===parent))
      .filter(r=>r.name.toLowerCase().includes(filter))
      .sort((a,b)=>Number(b.folder)-Number(a.folder)||Number(b.pinned)-Number(a.pinned)||a.name.localeCompare(b.name,"ru",{numeric:true}));
    if(!rows.some(r=>r.id===selected)) selected=rows[0]?.id || null;
    const title=bin?"Корзина":mode==="pinned"?"Закреплённые":filter?"Результаты поиска":path(parent);
    list.innerHTML=`<div class="df-path">${parent?'<button data-up aria-label="На уровень выше">↑</button>':""}${esc(title)}</div>`+
      (rows.map(r=>`<div class="df-row ${r.id===selected?"chosen":""}" data-row="${r.id}" ${rights.files_edit&&!bin?'draggable="true"':""}>
      <button data-select="${r.id}">${icon(r)}<span><b>${r.pinned?"★ ":""}${esc(r.name)}</b>
      <small>${filter||bin||mode==="pinned"?esc(path(r.parent_id)):author(r)} · ${date(r.updated_at)}</small></span></button>
      ${r.folder&&!bin?`<button class="df-open" data-folder="${r.id}" aria-label="Открыть папку ${esc(r.name)}">›</button>`:""}</div>`).join("")||
      '<div class="ov-none">Здесь пока пусто</div>');
    $$('[data-action="folder"],[data-action="upload"]',box).forEach(b=>b.disabled=bin||loading);
    show(get(selected)).catch(report);
  }
  async function show(row) {
    const token=++previewToken; release(urls);
    detail.innerHTML="";
    if(!row) return;
    const bin=!!row.trash_id;
    detail.innerHTML=`<header><strong>${esc(row.name)}</strong><small>${row.folder?"Папка":kb(row.bytes)+" · Версия "+row.version}</small></header>
      <div class="df-actions">${bin?button("restore","Восстановить","primary"):
        (row.folder?button("open","Открыть","primary"):button("download","Скачать","primary"))+
        (rights.files_edit?button("rename","Переименовать")+button("move","Переместить")+button("pin",row.pinned?"Открепить":"Закрепить")+
        (row.folder?"":button("version","Новая версия")):"")+(rights.files_del?button("trash","В корзину","danger"):"")}</div>`;
    if(bin||row.folder) return;
    const history=await versions(row);
    if(token!==previewToken||!box.isConnected) return;
    const v=history[0];
    if(!v || v.version!==row.version) throw new Error("Список изменился. Нажмите «Обновить»");
    detail.insertAdjacentHTML("beforeend",`<div class="df-view"></div><details><summary>История версий (${history.length})</summary>
      ${history.map((v,i)=>`<div class="df-history"><span>№ ${v.version} · ${date(v.created_at)} · ${author(v)}</span>
      <button data-download="${i}">Скачать</button>${i&&rights.files_edit?`<button data-revert="${v.version}">Вернуть</button>`:""}</div>`).join("")}</details>`);
    $$("[data-download]",detail).forEach(b=>b.onclick=()=>saveCopy(history[Number(b.dataset.download)],row).catch(report));
    const pane=$(".df-view",detail), ext=extOf(row.name), mime=imageType[ext];
    const office=["docx","xlsx","pptx"].includes(ext);
    const plain=["txt","csv","md","log","json","tsv"].includes(ext);
    const fallback=()=>{pane.innerHTML=`<div class="df-cover">${icon(row)}<b>${esc(row.name)}</b><small>Для просмотра скачайте оригинал</small></div>`;};
    if(!mime && ext!=="pdf" && !plain && !(office && v.bytes<=8*1024*1024)) return fallback();
    pane.textContent="Открываем файл…";
    try {
      const blob=await fileBlob(v);
      if(token!==previewToken||!pane.isConnected) return;
      if(office) {
        const {officePreview}=await import("./officepreview.js?v=36");
        const html=await officePreview(blob,ext);
        if(!html) return fallback();
        pane.innerHTML=html;
      } else if(plain) {
        const max=512*1024;
        const text=await blob.slice(0,max).text();
        if(text.includes("\0")) return fallback();
        const pre=document.createElement("pre");
        pre.className="df-paper";
        pre.textContent=text+(blob.size>max?"\n… Показано начало файла. Скачайте оригинал, чтобы увидеть всё.":"");
        pane.replaceChildren(pre);
      } else {
        if(!mime && await blob.slice(0,5).text()!=="%PDF-") return fallback();
        if(token!==previewToken||!pane.isConnected) return;
        const src=keepURL(blob.slice(0,blob.size,mime?"image/"+mime:"application/pdf"),urls);
        pane.innerHTML=mime?`<img alt="${esc(row.name)}" src="${src}">`:`<iframe title="Просмотр PDF" src="${src}"></iframe>`;
        if(mime) pane.firstElementChild.onerror=()=>{fallback();$(".df-expand",detail)?.remove();};
      }
      if(token!==previewToken||!pane.isConnected) return;
      const expand=document.createElement("button");
      expand.className="btn sm df-expand";expand.textContent="На весь экран";
      expand.onclick=()=>{
        const dlg=document.createElement("dialog");
        viewer=dlg;
        dlg.className="df-reader";
        dlg.setAttribute("aria-label",row.name);
        dlg.innerHTML=`<header><strong>${esc(row.name)}</strong><button class="btn sm">Скачать</button><button class="btn sm" autofocus>Закрыть</button></header>`;
        const [save,close]=$$("button",dlg);
        save.onclick=()=>saveCopy(v,row).catch(report);
        close.onclick=()=>dlg.close();
        dlg.onclose=()=>{dlg.remove();if(viewer===dlg)viewer=null;};
        const large=pane.cloneNode(true);
        dlg.append(large);
        if (!mime && !large.querySelector("iframe")) {
          const zoom=document.createElement("select");
          zoom.setAttribute("aria-label","Масштаб");
          for (const pct of [75,90,100,110,125,150,175,200]) zoom.add(new Option(pct+"%",String(pct),pct===100,pct===100));
          zoom.onchange=()=>{ $(".df-paper",large).style.setProperty("--read-size",Number(zoom.value)/100); };
          save.before(zoom);
        }
        document.body.append(dlg);dlg.showModal();
      };
      $(".df-actions",detail).prepend(expand);
    } catch { fallback(); }
  }

  async function change(action,row,options={}) {
    const result=check(await sb.rpc("document_change",{p_project:p.id,p_action:action,p_id:row?.id||null,...options}));
    if(!result) throw new Error("Сервер не подтвердил изменение");
    return result;
  }
  async function run(fn) {
    if(loading) return;
    loading=true;box.setAttribute("aria-busy","true");
    try { const id=await fn(); if(box.isConnected) await load(id); }
    catch(e){ report(e); }
    finally { loading=false;box.removeAttribute("aria-busy"); $$('[data-action="folder"],[data-action="upload"]',box).forEach(b=>b.disabled=mode==="trash"); }
  }
  function dialog(action,row) {
    const move=action==="move",rename=action==="rename";
    const choices=[{id:null},...folders().filter(f=>!chain(f.id).some(a=>a.id===row?.id))];
    modal({title:move?"Переместить":rename?"Переименовать":"Новая папка",
      body:move?`<label class="f">Куда переместить<select>${choices.map(f=>`<option value="${f.id||""}" ${row.parent_id===f.id?"selected":""}>${esc(path(f.id))}</option>`).join("")}</select></label>`:
        `<label class="f">Название<input maxlength="200" value="${rename?esc(row.name):""}" required></label>`,
      footer:'<button class="btn" data-close>Отмена</button><button class="btn primary" data-save>Сохранить</button>',
      onMount(el,close) {
        const input=$("input,select",el),save=$("[data-save]",el);
        input.onkeydown=e=>{if(e.key==="Enter") save.click();};
        save.onclick=()=>run(async()=>{
          if(!move&&!input.value.trim()) throw new Error("Введите название");
          const id=await change(action,action==="folder"?null:row,move?{p_parent:input.value||null}:
            {p_name:input.value.trim(),p_parent:parent});
          close(); return id;
        });
      }});
  }
  async function upload(files,row,folder) {
    let last=null,count=0;
    for(const file of files) {
      if(file.size>LIMIT||file.name.length>200) throw new Error("Предел — 50 МБ и 200 символов в названии");
      if(row&&extOf(row.name)!==extOf(file.name)) throw new Error("Формат новой версии должен совпадать");
    }
    const progress=$("[data-action=upload]",box);
    try {
      for(const file of files) {
        progress.textContent=`Загрузка ${count+1}/${files.length}`;
        const path=`${p.id}/${S.user.id}/${crypto.randomUUID()}`;
        check(await bucket().upload(path,file,{contentType:"application/octet-stream",upsert:false,cacheControl:"0"}));
        try {
          last=await change(row?"version":"upload",row,{p_name:file.name,p_parent:folder,p_path:path,p_expected:row?.version??null});
          count++;
        } catch(e) {
          // Сервер разрешит удалить только ещё не опубликованную загрузку.
          await bucket().remove([path]).catch(()=>{}); throw e;
        }
      }
      return last;
    } catch(e) {
      if(count) await load(last);
      throw e;
    } finally { progress.textContent="↑ Загрузить"; }
  }
  function choose(row) {
    const folder=parent;
    picker.multiple=!row; picker.value="";
    picker.onchange=()=>{ const files=Array.from(picker.files); if(files.length) run(()=>upload(files,row,folder)); };
    picker.click();
  }
  box.onclick=async e=>{
    const b=e.target.closest("button"); if(!b||loading) return;
    const a=b.dataset.action, row=get(selected), folder=b.dataset.folder;
    if(folder) return ["root","pinned","trash"].includes(folder)?enter(null,folder==="root"?"all":folder):enter(folder);
    if(b.hasAttribute("data-up")) return enter(get(parent)?.parent_id||null);
    if(b.dataset.select) {selected=b.dataset.select;draw();return;}
    if(a==="refresh") return run(()=>null);
    if(a==="upload") return choose(null);
    if(a==="folder") return dialog(a,null);
    if(!row) return;
    if(a==="open") return enter(row.id);
    if(a==="version") return choose(row);
    if(a==="rename"||a==="move") return dialog(a,row);
    if(a==="download") return versions(row).then(h=>saveCopy(h.find(v=>v.version===row.version),row)).catch(report);
    if(a==="pin") return run(()=>change(a,row,{p_pin:!row.pinned}));
    if(a==="restore") return run(()=>change(a,row));
    if(a==="trash" && await confirmBox(`Переместить «${row.name}»${row.folder?" со всем содержимым":""} в корзину?`,"В корзину"))
      return run(async()=>{await change(a,row);return null;});
    if(b.dataset.revert && await confirmBox("Вернуть эту версию? Она сохранится как новая.","Вернуть"))
      return run(()=>change("revert",row,{p_source:Number(b.dataset.revert),p_expected:row.version}));
  };
  search.oninput=()=>{filter=search.value.toLowerCase().trim();draw();};
  box.ondragstart=e=>{
    const source=e.target.closest("[data-row]");
    if(source&&rights.files_edit) e.dataTransfer.setData("application/x-tropos-item",source.dataset.row);
  };
  function destination(e) {
    const target=e.target.closest("[data-folder],[data-row]");
    const id=target?.dataset.folder||target?.dataset.row;
    if(id==="root") return null;
    if(!id) return parent;
    if(get(id)?.folder&&!get(id)?.trash_id) return id;
  }
  box.ondragover=e=>{
    e.preventDefault();
    const file=Array.from(e.dataTransfer.types).includes("Files");
    e.dataTransfer.dropEffect=mode==="trash"||destination(e)===undefined?"none":file?(rights.files_add?"copy":"none"):(rights.files_edit?"move":"none");
  };
  box.ondrop=e=>{
    e.preventDefault();
    const dest=destination(e); if(loading||mode==="trash"||dest===undefined) return;
    const files=Array.from(e.dataTransfer.files);
    if(files.length&&rights.files_add) return run(()=>upload(files,null,dest));
    const row=get(e.dataTransfer.getData("application/x-tropos-item"));
    if(row&&rights.files_edit&&row.parent_id!==dest) run(()=>change("move",row,{p_parent:dest}));
  };
  await load(route);
  if(route==="new"&&rights.files_add) {
    history.replaceState(null,"",objUrl(p)+"/files");
    const uploadButton=$('[data-action="upload"]',box);
    uploadButton.focus(); uploadButton.scrollIntoView({block:"nearest"});
  }
}

// Ширины запоминаются в долях экрана, отдельно для каждого сотрудника.
function columnWidths(grid, reset) {
  const key="tr_doc_columns_"+S.user.id;
  const handles=["Папки","Файлы"].map((label,i)=>{
    const grip=document.createElement("div");
    grip.className="df-grip df-grip-"+i;
    grip.tabIndex=0;
    grip.setAttribute("role","separator");
    grip.setAttribute("aria-orientation","vertical");
    grip.setAttribute("aria-label","Ширина столбца «"+label+"»");
    grip.title="Потяните за границу. Двойной щелчок вернёт исходную ширину";
    grid.append(grip);
    return grip;
  });
  const defaults=[0.18,0.32,0.36];
  let widths=defaults.slice();
  try {
    const saved=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(saved)&&saved.length===3&&saved.every(x=>Number.isFinite(x)&&x>0&&x<1)) widths=saved;
  } catch {}
  const mode=()=>matchMedia("(max-width:850px)").matches?0:matchMedia("(max-width:1150px)").matches?2:3;
  const clamp=(n,min,max)=>Math.round(Math.max(min,Math.min(max,n)));
  let drag=null;
  function paint(index=null,value=0) {
    const w=grid.clientWidth,cols=mode();
    if(!cols||!w) return;
    const i=cols===3?1:2, spare=w-260;
    let a=cols===3?clamp(w*widths[0],128,spare-180):0,b=clamp(w*widths[i],180,spare-a);
    if(index===0) a=clamp(value,128,spare-b);
    if(index===1) b=clamp(value,180,spare-a);
    if(index!==null) widths[index===0?0:i]=(index===0?a:b)/w;
    grid.style.setProperty("--folders",a+"px");
    grid.style.setProperty("--file-list",b+"px");
    handles.forEach((g,n)=>{
      const size=n?b:a;
      g.style.left=(n?a+b:a)+"px";
      g.setAttribute("aria-valuenow",size);
      g.setAttribute("aria-valuetext",size+" пикселей");
      g.setAttribute("aria-valuemin",n?180:128);
      g.setAttribute("aria-valuemax",spare-(n?a:b));
    });
  }
  const save=()=>{try{localStorage.setItem(key,JSON.stringify(widths));}catch{}};
  reset.onclick=()=>{widths=defaults.slice();paint();save();};
  handles.forEach((g,n)=>{
    g.ondblclick=reset.onclick;
    g.onpointerdown=e=>{
      if(e.button!==0||drag)return;
      e.preventDefault();
      g.setPointerCapture(e.pointerId);
      g.focus({preventScroll:true});
      drag={id:e.pointerId,x:e.clientX,from:Number(g.getAttribute("aria-valuenow"))};
      grid.classList.add("sizing");
    };
    g.onpointermove=e=>{if(drag?.id===e.pointerId) paint(n,drag.from+(e.clientX-drag.x)/zk());};
    g.onlostpointercapture=()=>{drag=null;grid.classList.remove("sizing");save();};
    g.onkeydown=e=>{
      if(e.key==="Home") return reset.onclick();
      if(e.key!=="ArrowRight"&&e.key!=="ArrowLeft")return;
      e.preventDefault();
      paint(n,Number(g.getAttribute("aria-valuenow"))+(e.key==="ArrowRight"?1:-1)*(e.shiftKey?40:10));save();
    };
  });
  const observer=new ResizeObserver(()=>paint());
  observer.observe(grid);
  onLeave(()=>observer.disconnect());
  paint();
}
