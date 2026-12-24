import { teamIcons } from "./assignees.js?v=41";
import { sb, check } from "./db.js?v=41";
import { esc, d, $, $$, toast } from "./ui.js?v=41";
import { today, nextWorkday, addDays, iso, parse } from "./calendar.js?v=41";
import { planDates, gprSummary } from "./gpr.js?v=41";
import { objUrl } from "./objlib.js?v=41";
import { shortName } from "./people.js?v=41";
import { taskForm } from "./tasks.js?v=41";
import { meetForm } from "./cal.js?v=41";
import { chatView } from "./chat.js?v=41";

const day = (s) => parse(s).toLocaleDateString("ru", {day:"numeric", month:"short"}).replace(".","");
const delta = (a,b) => Math.round((parse(b)-parse(a))/86400000);
function roadmap(p) {
  const start = p.start_date || nextWorkday(today());
  const stages = p.gpr?.stages || [], href = objUrl(p)+"/gpr";
  const sum = gprSummary(p.gpr,start);
  const title = `<header><a href="${href}">План проекта ↗</a><span class="grow"></span>
    ${p.responsible ? `<small>Руководитель · ${esc(shortName(p.responsible))}</small>` : ""}
    ${sum.n ? `<small>Готово <b>${Math.round(100*sum.done/sum.n)}%</b></small>` : ""}
    ${p.end_date ? `<small>Срок <b>${day(p.end_date)}</b></small>` : ""}</header>`;
  if (!stages.length) return title + `<a class="ov-none" href="${href}">Открыть график работ →</a>`;
  const dates = planDates(p.gpr,start);
  const span = Math.max(1, delta(start,sum.end)+1), ticks = Math.min(10, span);
  const pct = (s, extra=0) => Math.min(100,Math.max(0,100*(delta(start,s)+extra)/span));
  const now = today(), active = stages.find(x=>!x.done);
  const mark = now>=start && now<=sum.end ? `<i class="ov-now" style="left:${pct(now,0.5)}%" title="Сегодня"></i>` : "";
  return title + `<a href="${href}" class="ov-road" aria-label="Открыть подробный график">
    <strong>Этапы</strong><div class="ov-days">${Array.from({length:ticks},(_,i)=>{
      const date=addDays(start,Math.floor(span*i/ticks));
      return `<span class="${date===now?"current":""}">${date===now?"Сегодня":day(date)}</span>`;
    }).join("")}</div>
    ${stages.map(s=>{
      const r=dates[s.id]; if(!r) return "";
      return `<strong title="${esc(s.title)}">${esc(s.title)}</strong><div class="ov-track" style="--step:${100/ticks}%">${mark}
        <i class="ov-bar ${s.done?"complete":s===active?"current":""}" title="${d(r.s)} — ${d(r.e)}"
          style="left:${pct(r.s)}%;width:${pct(r.e,1)-pct(r.s)}%">${s.done?"✓":""}</i></div>`;
    }).join("")}</a>`;
}

export async function overview(box,p,perms,members,re,loadMeet,meetWhen,onRead) {
  const href=objUrl(p), tasks=perms.tasks_own || perms.tasks_all;
  box.innerHTML=`<div class="ov-grid">
    ${perms.gpr_view?`<section class="ov-panel ov-plan">${roadmap(p)}<div data-next></div></section>`:'<div data-next class="ov-wide"></div>'}
    ${tasks?`<section class="ov-panel"><header><a href="${href}/tasks">Ближайшие задачи ↗</a></header><div data-upcoming></div></section>`:""}
    ${perms.chat_read?`<section class="ov-panel ov-chat"><header><a href="${href}/chat">Чат проекта ↗</a><span class="grow"></span><small>Последние сообщения</small></header><div data-chat></div></section>`:""}
    ${!tasks&&!perms.chat_read&&!perms.gpr_view?'<div class="ov-none">Выберите доступную вкладку выше</div>':""}
  </div>`;
  async function upcoming() {
    const list=check(await sb.from("tasks").select("*").eq("project_id",p.id).neq("status","done").order("due_at",{ascending:true,nullsFirst:false}).limit(5));
    const node=$("[data-upcoming]",box);
    node.innerHTML=list.map(t=>{
      const due=t.due_at && iso(new Date(t.due_at)), late=t.due_at && new Date(t.due_at)<new Date();
      return `<button type="button" class="ov-task" data-task="${t.id}"><span>○</span><span class="grow">${esc(t.title)}</span>${teamIcons(t)}
        <time class="${late?"late":due===today()?"current":""}">${!due?"Без срока":due===today()?"Сегодня":day(due)}</time></button>`;
    }).join("") || '<div class="ov-none">Нет открытых задач</div>';
    $$("[data-task]",node).forEach((b,i)=>b.onclick=()=>taskForm(list[i],re,{members,project:p}).catch(e=>toast(e.message,true)));
  }
  async function meeting() {
    const r=await sb.from("meetings").select("*").eq("project_id",p.id).eq("status","planned").gte("end_at",new Date().toISOString()).order("start_at").limit(1);
    const m=check(r)?.[0], slot=$("[data-next]",box);
    if(!m) { slot.hidden=true; if(p.kind==="client") await loadMeet(null); return; }
    slot.innerHTML=`<button class="ov-meeting">▣　Ближайшая встреча　·　${esc(m.title||"Встреча")}　·　${esc(meetWhen(m))}</button>`;
    slot.firstChild.onclick=()=>meetForm(m,re);
  }
  const showError=selector=>e=>{ const el=$(selector,box); if(el) el.innerHTML=`<div class="ov-none">${esc(e.message)}</div>`; };
  await Promise.all([meeting().catch(showError("[data-next]")),tasks&&upcoming().catch(showError("[data-upcoming]")),
    perms.chat_read&&box.isConnected&&chatView($("[data-chat]",box),p,perms,onRead,true).catch(showError("[data-chat]"))]);
}
