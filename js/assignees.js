// Одна задача и общий статус. assignee остаётся для старых задач и шаблонов.
import { S, personName } from "./db.js?v=40";
import { $, $$, esc, modal, toast } from "./ui.js?v=40";
import { avaDot } from "./people.js?v=40";

export function taskIds(t) {
  return [...new Set([t.assignee, ...(t.assignees || [])].filter(Boolean))];
}
export function assignment(ids) {
  const assignees = [...new Set(ids.filter(Boolean))];
  return {assignees, assignee: assignees[0] || null};
}
export const assignedTo = (t, person) => !!person && (t.assignee === person || !!t.assignees?.includes(person));
export function matchesPeople(t, filter) {
  if (!filter.length) return true;
  const ids = taskIds(t);
  return ids.length ? ids.some(id => filter.includes(id)) : filter.includes("none");
}
export const taskNames = t => taskIds(t).map(personName).join(", ") || "Без ответственных";
export function teamIcons(t, withNames = false) {
  const ids = taskIds(t);
  if (!ids.length) return "";
  const caption = taskNames(t);
  return `<span class="ta-people" title="${esc(caption)}" aria-label="Ответственные — ${esc(caption)}">
    <span class="ta-faces">${ids.slice(0,3).map(avaDot).join("")}${ids.length > 3 ? `<span class="ava-d ta-more">+${ids.length - 3}</span>` : ""}</span>
    ${withNames ? `<span class="ta-names">${esc(caption)}</span>` : ""}</span>`;
}

// Только те, кому база разрешит увидеть назначенную задачу.
export function eligible(pid, members = []) {
  if (!pid) return S.people.filter(p => p.active !== false);
  const ids = new Set(members.filter(m => m.project_id === pid && (m.perms?.tasks_own || m.perms?.tasks_all)).map(m => m.person_id));
  for (const p of S.profiles) if (p.role === "owner") ids.add(p.person_id);
  return S.people.filter(p => p.active !== false && ids.has(p.id));
}

export function chooseTeam(options, current, save) {
  const ids = new Set(current.filter(id => options.some(p => p.id === id)));
  modal({
    title: "Ответственные",
    body: `<div class="ta-pick">
      <div class="ta-hint">У всех один срок и общий статус. Если один из ответственных завершит задачу, она закроется у всех.</div>
      ${options.length>6?'<input data-find placeholder="Найти по имени" aria-label="Поиск ответственного">':""}
      <div class="row"><span class="grow small" data-count></span><button type="button" class="btn sm ghost" data-clear>Снять выбор</button></div>
      <div class="ta-list">${options.map(p => `<label><input type="checkbox" value="${p.id}" ${ids.has(p.id)?"checked":""}>${avaDot(p.id)}<span>${esc(p.name)}</span></label>`).join("") || '<div class="muted">Нет участников с доступом к задачам</div>'}</div>
      <div class="small muted" hidden data-empty>По этому имени никого нет</div></div>`,
    footer: '<button class="btn" data-close>Отмена</button><button class="btn primary" data-pt="1" data-ok>Применить</button>',
    onMount(el, close) {
      const boxes = $$(".ta-list input",el), count=$("[data-count]",el);
      const update=()=>{ count.textContent = "Выбрано · " + ids.size; };
      for (const b of boxes) b.onchange=()=>{ if (b.checked) ids.add(b.value); else ids.delete(b.value); update(); };
      $("[data-clear]",el).onclick=()=>{ ids.clear(); for (const b of boxes) b.checked=false; update(); };
      const find=$("[data-find]",el);
      if(find) find.oninput=()=>{
        for(const b of boxes) b.parentElement.hidden=!b.parentElement.textContent.toLowerCase().includes(find.value.toLowerCase().trim());
        $("[data-empty]",el).hidden=boxes.some(b=>!b.parentElement.hidden);
      };
      update();
      const ok=$("[data-ok]",el);
      ok.onclick=async()=>{
        if(ok.disabled)return;
        ok.disabled=true;
        try { if(await save([...ids]) !== false) close(); }
        catch(e){ toast(e.message,true); }
        finally {ok.disabled=false;}
      };
    }
  });
}
export function teamInput(host, options, initial) {
  let ids=initial.filter(id=>options.some(p=>p.id===id));
  const draw=()=>{
    host.innerHTML=`<button type="button" data-team class="ta-field" aria-label="Выбрать ответственных">${teamIcons(assignment(ids),true) || "Без ответственных"}<span aria-hidden="true">＋</span></button>`;
    host.firstElementChild.onclick=()=>chooseTeam(options, ids, next=>{ids=next;draw();});
  };
  draw();
  return { get:()=>ids, setOptions(list) {options=list;ids=ids.filter(id=>options.some(p=>p.id===id));draw();} };
}
