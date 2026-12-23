// Указать только после согласования размещения, добавления домена в CSP и проверки сервера.
import { sb } from "./db.js?v=35";
import { toast, onLeave } from "./ui.js?v=35";

const OFFICE_ORIGIN = "";
let library;
function officeApi() {
  if(window.DocsAPI) return Promise.resolve();
  if(!library) library=new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    script.src=OFFICE_ORIGIN+"/web-apps/apps/api/documents/api.js";
    script.onload=resolve;
    script.onerror=()=>{library=null;reject(new Error("Редактор не ответил. Можно скачать файл."));};
    document.head.appendChild(script);
  });
  return library;
}

export function officeButton(pane,row,p,rights,load) {
  if(!OFFICE_ORIGIN || !pane.isConnected) return;
  const btn=document.createElement("button");
  btn.className="btn primary";btn.textContent=rights.files_edit?"Редактировать":"Открыть в редакторе";
  pane.firstElementChild.appendChild(btn);
  btn.onclick=async()=>{
    btn.disabled=true;
    try {
      const {data,error}=await sb.functions.invoke("project-office",{body:{id:row.id,version:row.version}});
      if(error||!data?.token||data.origin!==OFFICE_ORIGIN) throw new Error("Проверьте доступ и текущую версию документа");
      await officeApi();
      if(!pane.isConnected) return;
      const frame=document.createElement("dialog");frame.className="office-window";
      frame.innerHTML='<header><b></b><button class="btn" type="button">Завершить</button></header><div class="office-place"><div id="office-root"></div></div>';
      frame.querySelector("b").textContent=row.name;
      document.body.appendChild(frame); frame.showModal();
      let editor,closed=false;
      const finish=async()=>{
        if(closed)return;
        closed=true;editor?.destroyEditor();frame.close();frame.remove();
        if(!rights.files_edit||!pane.isConnected)return;
        toast("Если вы внесли правки, новая версия появится после сохранения сервером");
        for(let n=0;n<6 && pane.isConnected;n++) {
          await new Promise(r=>setTimeout(r,3000));
          if(!pane.isConnected)return;
          const state=await sb.from("project_documents").select("version").eq("id",row.id).maybeSingle();
          if(!state.data||state.data.version!==row.version) {
            if(pane.isConnected) await load(row.id);
            return;
          }
        }
      };
      frame.querySelector("button").onclick=()=>finish().catch(e=>toast(e.message,true));
      frame.oncancel=e=>{e.preventDefault();};
      onLeave(()=>finish().catch(()=>{}));
      try {
        editor=new window.DocsAPI.DocEditor("office-root",{...data.config,token:data.token,events:{
          onError:()=>toast("Ошибка редактора. Сохраните локальную копию перед выходом.",true)
        }});
      } catch(e) {frame.remove();throw e;}
    } catch(e) {toast(e.message,true);} finally {btn.disabled=false;}
  };
}
