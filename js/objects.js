// «Внедрение» — доска этапов (клиенты и договоры) и «Проекты» — внутренние, списком.
// Карточка объекта: Обзор, График, Задачи, Документы, Чат, Финансы, Участники. Что видно — галочки участника (objlib.js; в базе — obj_can).
// Менять объект, этапы и участников может только владелец; участник с галочкой «График: редактировать» — только график.
import { sb, S, check, personName, shortRead, withProjectExtras } from "./db.js?v=35";
import { esc, rub, d, $, $$, toast, modal, confirmBox, field, formData, busy, msel, plural } from "./ui.js?v=35";
import { today, nextWorkday, isWorkday, iso, parse, workdaysUntil } from "./calendar.js?v=35";
import { isOwnerP, can } from "./access.js?v=35";
import { overview } from "./overview.js?v=35";
import { documents } from "./documents.js?v=35";
import { taskBoard, boardRows } from "./tasks.js?v=35";
import { gprEditor, gprEnd, gprSummary, leaves, mkS, mkW, syncStageDone } from "./gpr.js?v=35";
import { KIND, PERM_GROUPS, PRESETS, STATUS, statusName, statusPill, isClosed, closeP, uncheckP, myPerms, objPeople, objUrl, objHref, unreadMap, resetObjMeta, loadObjMeta } from "./objlib.js?v=35";
import { ava, personOf, firstName } from "./people.js?v=35";
import { dnd, justDragged } from "./drag.js?v=35";
import { chatView } from "./chat.js?v=35";
import { delRec } from "./del.js?v=35";
import { applyTemplateDialog, runBar } from "./settings2.js?v=35";
import { gprCopy } from "./gprtpl.js?v=35";
import { meetOnMove, meetForm } from "./cal.js?v=35";

const owner = () => isOwnerP();
const clientLabel = (c) => (c ? `${c.kind === "другое" ? "" : c.kind || ""} ${c.name}`.trim() : "");
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem("tr_" + k); localStorage.setItem("tr_" + k, v); } catch (e) { return null; } };
const startOf = (p) => p.start_date || nextWorkday(today());
const unreadChanged = () => window.dispatchEvent(new Event("tropos:unread"));
const ownerPeople = () => new Set(S.profiles.filter((x) => x.role === "owner").map((x) => x.person_id));
const sgn = (v) => (v < 0 ? "−" : "") + rub(Math.abs(v));
const firstStage = () => S.implStages[0] || null;
const stageOf = (p) => S.implStages.find((s) => s.id === p.stage_id) || firstStage();
/** У этапа галочка «спросить встречу»: при уходе объекта с него открывается окно встречи (v26). */
const askMeet = (stId) => !!(S.implStages.find((s) => s.id === stId) || {}).ask_meeting;
const WD2 = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const p2 = (n) => String(n).padStart(2, "0");
/** «пн 15.12, 11:00 · Никита» */
const meetWhen = (m) => { const x = new Date(m.start_at); return `${WD2[x.getDay()]} ${p2(x.getDate())}.${p2(x.getMonth() + 1)}, ${p2(x.getHours())}:${p2(x.getMinutes())} · ${m.person_id ? firstName(personName(m.person_id)) : "никто не взял"}`; };

/* ====================== список и доска ====================== */
const CLIENT_SEL = "client:clients(id,kind,name,phone)";
// В интерфейсе бюджет относится к внедрению и нужен только владельцу.
const projectFields = "id,name,kind,status,stage_id,client_id,contract_id,sort,start_date,end_date,done_at,created_at,description,responsible";
async function loadList(kind) {
  const [o, m, t, u] = await Promise.all([
    withProjectExtras(sb.from("projects").select(`${projectFields},${CLIENT_SEL}`).eq("kind", kind).order("sort").order("created_at"), null, kind),
    sb.from("project_members").select("project_id,person_id,perms"),
    sb.from("tasks").select(kind === "client" ? "project_id,due_at,status,title,urgent,important" : "project_id,due_at,status").not("project_id", "is", null).neq("status", "done").limit(5000),
    unreadMap(),
  ]);
  return { objs: check(o), members: m.error ? [] : m.data, tasks: t.error ? [] : t.data, taskError: !!t.error, partial: !!m.error, unread: u };
}
const dueTime = (t) => t && t.due_at ? Date.parse(t.due_at) : Infinity;
function stats(p, L) {
  const ts = L.tasks.filter((t) => t.project_id === p.id), now = new Date();
  const g = myPerms(p.id, L.members).gpr_view ? gprSummary(p.gpr, startOf(p)) : null;
  const next = p.kind === "client" ? ts.sort((a, b) => dueTime(a) - dueTime(b) || Number(b.urgent) - Number(a.urgent) || Number(b.important) - Number(a.important))[0] : null;
  return { next, open: ts.length, late: ts.filter((t) => t.due_at && new Date(t.due_at) < now).length, g, unread: L.unread[p.id] || 0, members: L.members.filter((m) => m.project_id === p.id) };
}
const avaRow = (ms, max = 3) => `<span class="ob-av">${ms.slice(0, max).map((m) => ava(m.person_id)).join("")}${ms.length > max ? `<span class="ava ava-s more">+${ms.length - max}</span>` : ""}</span>`;
function badges(s) {
  return `${s.open ? `<span class="ob-n" title="Открытых задач">✓ ${s.open}</span>` : ""}${s.late ? `<span class="ob-n bad" title="Просроченных задач">! ${s.late}</span>` : ""}${s.unread ? `<span class="ob-n un" title="Непрочитанных сообщений">💬 ${s.unread}</span>` : ""}`;
}
const progress = (g) => (g && g.n ? `<div class="ob-prog${g.late ? " late" : ""}" title="Работ выполнено: ${g.done} из ${g.n}${g.late ? `, просрочено ${g.late}` : ""}"><i style="width:${Math.round((g.done / g.n) * 100)}%"></i></div>` : "");
/** Сроки «12.01–28.02»; прошедший срок незавершённого — красным. */
function datesHtml(p) {
  if (!p.start_date && !p.end_date) return "";
  const late = p.end_date && p.end_date < today() && !isClosed(p);
  const full = `${p.start_date ? d(p.start_date) : "…"} — ${p.end_date ? d(p.end_date) : "…"}`;
  return `<span class="ob-dt${late ? " late" : ""}" title="${full}">${p.start_date ? d(p.start_date).slice(0, 5) : "…"}–${p.end_date ? d(p.end_date).slice(0, 5) : "…"}</span>`;
}
const coarseP = () => !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);

function tileHtml(p, s) {
  const c = p.client;
  return `<div class="ob-tile${isClosed(p) ? " is-done" : ""}" data-o="${p.id}" tabindex="0" role="link" aria-label="${esc(p.name)}">
    <div class="ob-tt"><span>${esc(p.name)}</span>${statusPill(p)}</div>${c && !p.name.includes(c.name) ? `<div class="ob-cl">${esc(clientLabel(c))}</div>` : ""}
    ${progress(s.g)}
    <div class="ob-f">${badges(s)}<span class="grow"></span>${datesHtml(p)}${avaRow(s.members)}</div>
    ${p.kind === "client" && owner() && coarseP() && S.implStages.length > 1 ? `<select class="ob-sel" data-stsel="${p.id}" aria-label="Этап">${S.implStages.map((st) => `<option value="${st.id}"${st.id === (stageOf(p) || {}).id ? " selected" : ""}>${esc(st.name)}</option>`).join("")}</select>` : ""}</div>`;
}
// По сроку ближайшей открытой задачи. Порядок на доске остаётся прежним.
function implList(list, stats, taskError) {
  if (!list.length) return '<div class="empty">Нет внедрений по этим условиям</div>';
  const withBudget = owner();
  const sorted = [...list].sort((a, b) => dueTime(stats.get(a.id).next) - dueTime(stats.get(b.id).next) || a.name.localeCompare(b.name, "ru"));
  return `<div class="il${withBudget ? " il-money" : ""}">
    <div class="il-row il-label"><span>Внедрение · этап</span><span>Ближайшая задача ↑</span><span>График</span>${withBudget ? "<span>Бюджет</span>" : ""}</div>
    ${sorted.map((p) => {
      const s = stats.get(p.id), t = s.next, stage = stageOf(p);
      const due = t && t.due_at ? d(iso(new Date(t.due_at))).slice(0, 5) : "Без срока";
      return `<div class="il-row">
        <a class="il-name" href="${objUrl(p)}"><b>${esc(p.name)}</b><small>${stage ? esc(stage.name) : "Без этапа"} · ${esc(statusName(stOf(p)))}</small></a>
        ${t ? `<a class="il-task" href="${objUrl(p)}/tasks"><span class="${s.late ? "il-late" : ""}">${due}</span>${esc(t.title)}${s.open > 1 ? ` <small>ещё ${s.open - 1}</small>` : ""}</a>`
          : `<span class="muted">${taskError ? "Задачи не загрузились" : "Нет открытых задач"}</span>`}
        <div class="il-work">${s.g && s.g.n ? `<small>${s.g.done} из ${s.g.n} работ</small>${progress(s.g)}` : "—"}</div>
        ${withBudget ? `<b class="il-amount">${rub(p.budget || 0)}</b>` : ""}
      </div>`;
    }).join("")}</div>`;
}
function rowHtml(p, s) {
  const desc = String(p.description || "").split("\n")[0], c = p.client;
  return `<div class="pl-row${isClosed(p) ? " is-done" : ""}" data-o="${p.id}" tabindex="0" role="link" aria-label="${esc(p.name)}">
    ${owner() ? `<span class="pl-grip" aria-hidden="true">⋮⋮</span>` : ""}
    <div class="pl-main"><b><span>${esc(p.name)}</span>${statusPill(p)}</b>${c ? `<small>${esc(clientLabel(c))}</small>` : desc ? `<small>${esc(desc.slice(0, 140))}</small>` : ""}</div>
    <div class="pl-prog">${progress(s.g)}${s.g && s.g.n ? `<small>${s.g.done}/${s.g.n}</small>` : ""}</div>
    <div class="pl-b">${badges(s)}</div>${datesHtml(p)}${avaRow(s.members, 4)}</div>`;
}

/* фильтр: всё — выбор нескольких вариантов; помнится на этом устройстве */
const LATE_F = [["tasks", "Задачи просрочены"], ["works", "Работы графика просрочены"]];
const DUE_F = [["past", "Срок прошёл"], ["month", "Заканчивается в этом месяце"], ["next", "В следующем месяце"], ["later", "Позже"], ["none", "Без срока"]];
const F0 = () => ({ q: "", st: ["planned", "active", "paused"], late: [], due: [], stage: [], who: [] });
function dueOf(p) {
  if (!p.end_date) return "none";
  const t = today(), m = t.slice(0, 7), nx = iso(new Date(+t.slice(0, 4), +t.slice(5, 7), 1)).slice(0, 7), em = p.end_date.slice(0, 7);
  if (p.end_date < t) return "past";
  return em === m ? "month" : em === nx ? "next" : "later";
}
const stOf = (p) => (p.status === "cancelled" ? "archive" : p.status || "active");

/** Раздел «Внедрение» (kind = client, доска этапов) или «Проекты» (kind = dev, список). */
export async function objectsPage(main, kind) {
  const K = KIND[kind], impl = kind === "client";
  let listMode = impl && pref("impl_view") === "list";
  let L = await shortRead("list:" + kind, () => loadList(kind)), SM = new Map();
  const calc = () => (SM = new Map(L.objs.map((p) => [p.id, stats(p, L)])));
  calc();
  let F = (() => { try { const v = JSON.parse(pref("objf2_" + kind) || "{}"); const f = F0(); for (const k of Object.keys(f)) if (Array.isArray(v[k])) f[k] = v[k]; return f; } catch (e) { return F0(); } })();
  const saveF = () => pref("objf2_" + kind, JSON.stringify({ ...F, q: "" }));
  const coarse = coarseP();
  const stageOpts = () => [...new Set(L.objs.map((p) => SM.get(p.id).g && SM.get(p.id).g.cur).filter(Boolean))].map((x) => [x, x]);
  const whoOpts = () => [...new Set(L.members.filter((m) => L.objs.some((p) => p.id === m.project_id)).map((m) => m.person_id))].map((id) => personOf(id)).filter(Boolean).map((x) => [x.id, x.name]);
  const FD = { st: ["Статус", () => STATUS], late: ["Просрочено", () => LATE_F], due: ["Срок", () => DUE_F], stage: ["Этап работ", stageOpts], who: ["Ответственные", whoOpts] };
  const isDef = () => Object.keys(FD).every((k) => F[k].length === F0()[k].length && F[k].every((v) => F0()[k].includes(v)));
  main.innerHTML = `<div class="ob-top"><h1>${K.title}</h1><span class="ob-cnt" data-cnt></span>
    ${impl && owner() ? '<span class="il-total" data-total aria-live="polite"></span>' : ""}<span class="grow"></span>
    ${impl ? '<div class="seg" role="group" aria-label="Вид внедрений"><button data-view="board">Доска</button><button data-view="list">Список</button></div>' : ""}${owner() ? `<button class="btn primary sm" data-new data-pt="1">+ ${K.one}</button>` : ""}</div>
    <div class="ob-fbar"><input class="ob-q" type="search" data-q placeholder="Поиск" aria-label="Поиск по названию, клиенту, описанию">${Object.keys(FD).map((k) => `<span data-fk="${k}"></span>`).join("")}<button class="btn sm ghost" data-freset hidden>Сбросить</button></div>
    <div data-body></div>`;
  const MS = {};
  for (const [k, [label, opts]] of Object.entries(FD)) {
    const host = $(`[data-fk="${k}"]`, main), o = opts();
    MS[k] = msel(host, { label, opts: o, sel: F[k], def: F0()[k], onChange: (v) => { F[k] = v; saveF(); drawBody(); } });
    host.hidden = !o.length && !F[k].length;
  }
  const match = (p) => {
    const s = SM.get(p.id);
    if (F.st.length && !F.st.includes(stOf(p))) return false;
    if (F.q) { const hay = [p.name, p.description, p.client && p.client.name].join(" ").toLowerCase(); if (!hay.includes(F.q.toLowerCase())) return false; }
    if (F.late.length && !F.late.some((k) => (k === "tasks" ? s.late > 0 : !!(s.g && s.g.late)))) return false;
    if (F.due.length && !F.due.includes(dueOf(p))) return false;
    if (F.stage.length && !(s.g && F.stage.includes(s.g.cur || ""))) return false;
    if (F.who.length && !s.members.some((m) => F.who.includes(m.person_id))) return false;
    return true;
  };
  const drawBody = () => {
    const list = L.objs.filter(match), body = $("[data-body]", main);
    $("[data-cnt]", main).textContent = list.length;
    const total = $("[data-total]", main);
    if (total) total.textContent = "Бюджет " + rub(list.reduce((sum, p) => sum + Math.round(Number(p.budget || 0) * 100), 0) / 100);
    $$("[data-view]", main).forEach((b) => b.setAttribute("aria-pressed", String(listMode === (b.dataset.view === "list"))));
    $("[data-freset]", main).hidden = isDef() && !F.q;
    if (!L.objs.length && !owner()) { body.innerHTML = `<div class="empty">Вас пока не добавили ни в один ${kind === "client" ? "объект внедрения" : "проект"}.</div>`; return; }
    if (listMode) { body.innerHTML = implList(list, SM, L.taskError); return; }
    if (kind === "client") {
      body.innerHTML = !S.implStages.length ? `<div class="empty">Этапы внедрения не настроены.${owner() ? ` <a class="btn sm" href="#/settings/work/stages">Настроить этапы</a>` : ""}</div>`
        : `<div class="ob-board">${S.implStages.map((st) => { const col = list.filter((p) => (stageOf(p) || {}).id === st.id);
          return `<section class="ob-col" data-st="${st.id}" style="--sc:${esc(st.color)}" aria-label="${esc(st.name)}"><header class="ob-ch"><i aria-hidden="true"></i><b>${esc(st.name)}</b><em>${col.length}</em></header>
            <div class="ob-list">${col.map((p) => tileHtml(p, SM.get(p.id))).join("")}</div></section>`; }).join("")}</div>`;
    } else body.innerHTML = `<div class="pl-list" data-pl>${list.map((p) => rowHtml(p, SM.get(p.id))).join("") || `<div class="empty">${L.objs.length ? "Ничего не найдено" : "Проектов пока нет"}</div>`}</div>`;
    bindBody();
  };
  const open = (p, e) => { if (e && (e.ctrlKey || e.metaKey || e.button === 1)) window.open(objHref(p), "_blank", "noopener"); else location.hash = objUrl(p); };
  // перестановка: стадия (колонка) и место внутри неё; порядок хранится в sort, одинаковом для всех колонок
  const reorder = async (id, stId, beforeId) => {
    const p = L.objs.find((x) => x.id === id); if (!p) return;
    const oldStage = (stageOf(p) || {}).id, rest = L.objs.filter((x) => x !== p);
    if (stId) p.stage_id = stId;
    let at = beforeId ? rest.findIndex((x) => x.id === beforeId) : -1;
    if (at < 0) { // в конец колонки (или списка): после последнего из той же колонки
      const same = rest.map((x, i) => [x, i]).filter(([x]) => !stId || (stageOf(x) || {}).id === stId);
      at = same.length ? same[same.length - 1][1] + 1 : rest.length;
    }
    rest.splice(at, 0, p);
    const changed = []; rest.forEach((x, i) => { if (x.sort !== i + 1) { x.sort = i + 1; changed.push(x); } });
    const moved = stId && oldStage !== stId;
    L.objs = rest; drawBody();
    if (!changed.length && !moved) return;
    const res = await Promise.all([...changed.filter((x) => x !== p).map((x) => sb.from("projects").update({ sort: x.sort }).eq("id", x.id)),
      sb.from("projects").update(moved ? { sort: p.sort, stage_id: stId } : { sort: p.sort }).eq("id", p.id).select("id")]);
    const last = res[res.length - 1];
    if (res.some((r) => r.error) || !last.data || !last.data.length) { toast("Не сохранилось — обновите страницу", true); L = await loadList(kind); calc(); return drawBody(); }
    if (moved) {
      toast(`«${p.name}» → ${(S.implStages.find((s) => s.id === stId) || {}).name}`);
      if (askMeet(oldStage)) meetOnMove(p, p.client, null);
    }
  };
  const bindBody = () => {
    $$("[data-o]", main).forEach((el) => {
      const p = L.objs.find((x) => x.id === el.dataset.o);
      el.onclick = (e) => { if (justDragged() || e.target.closest("select,button,input")) return; open(p, e); };
      el.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); open(p, e); } };
      el.onkeydown = (e) => { if (e.key === "Enter" && e.target === el) open(p, e); };
    });
    $$("[data-stsel]", main).forEach((s) => { s.onclick = (e) => e.stopPropagation(); s.onchange = () => reorder(s.dataset.stsel, s.value, null); });
    if (!owner()) return;
    const board = $(".ob-board", main);
    if (board && !coarse) dnd(board, { item: ".ob-tile", zone: ".ob-col", list: ".ob-list", scroll: ".ob-list", hscroll: ".ob-board", sort: true, onDrop: (el, zone, before) => reorder(el.dataset.o, zone.dataset.st, before && before.dataset.o) });
    const pl = $("[data-pl]", main);
    if (pl) dnd(pl, { item: ".pl-row", zone: "[data-pl]", sort: true, onDrop: (el, zone, before) => reorder(el.dataset.o, null, before && before.dataset.o) });
  };
  $$("[data-view]", main).forEach((b) => { b.onclick = () => { listMode = b.dataset.view === "list"; pref("impl_view", b.dataset.view); drawBody(); }; });
  const q = $("[data-q]", main); let qt = 0;
  q.oninput = () => { clearTimeout(qt); qt = setTimeout(() => { F.q = q.value.trim(); drawBody(); }, 160); };
  $("[data-freset]", main).onclick = () => { clearTimeout(qt); q.value = F.q = ""; const f = F0(); for (const k of Object.keys(FD)) { F[k] = f[k]; MS[k].set(f[k]); } saveF(); drawBody(); };
  const nb = $("[data-new]", main); if (nb) nb.onclick = () => objForm({ kind }, (p) => (location.hash = objUrl(p)));
  drawBody();
}

/* ====================== этапы внедрения ====================== */
export function implStagesDialog(done) {
  let list = S.implStages.map((s) => ({ ...s }));
  const hasAsk = S.implStages.some((s) => "ask_meeting" in s); // поле появилось в sql/23 — до него галочки нет
  modal({
    title: "Этапы внедрения",
    body: `<div class="stg-list" data-sl></div><button class="btn sm" data-add>+ Этап</button>`,
    footer: `<button class="btn" data-close>Отмена</button><button class="btn primary" data-ok>Сохранить</button>`,
    onMount: (el, close) => {
      const draw = () => {
        $("[data-sl]", el).innerHTML = list.map((s, i) => `<div class="stg-row" data-i="${i}"><input type="color" data-c value="${esc(s.color)}" aria-label="Цвет этапа"><input data-n value="${esc(s.name)}" maxlength="60" aria-label="Название этапа">
          <button class="btn sm ghost" data-up${i ? "" : " disabled"} aria-label="Выше">↑</button><button class="btn sm ghost" data-down${i < list.length - 1 ? "" : " disabled"} aria-label="Ниже">↓</button><button class="btn sm ghost danger" data-x${list.length > 1 ? "" : " disabled"} aria-label="Удалить этап">✕</button>
          ${hasAsk ? `<label class="stg-ask small"><input type="checkbox" data-a${s.ask_meeting ? " checked" : ""}> когда объект уходит с этого этапа — спросить дату встречи</label>` : ""}</div>`).join("");
        $$("[data-i]", el).forEach((row) => {
          const i = +row.dataset.i, s = list[i];
          $("[data-n]", row).oninput = (e) => (s.name = e.target.value);
          $("[data-c]", row).oninput = (e) => (s.color = e.target.value);
          const a = $("[data-a]", row); if (a) a.onchange = (e) => (s.ask_meeting = e.target.checked);
          $("[data-up]", row).onclick = () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; draw(); };
          $("[data-down]", row).onclick = () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; draw(); };
          $("[data-x]", row).onclick = () => { list.splice(i, 1); draw(); };
        });
      };
      draw();
      $("[data-add]", el).onclick = () => { list.push({ name: "Новый этап", color: "#d4af37" }); draw(); const ins = $$("[data-n]", el); ins[ins.length - 1].select(); };
      $("[data-ok]", el).onclick = async (e) => {
        if (list.some((s) => !s.name.trim())) return toast("У каждого этапа должно быть название", true);
        const gone = S.implStages.filter((s) => !list.some((x) => x.id === s.id));
        if (gone.length && !(await confirmBox(`Удалить этапы: ${gone.map((s) => "«" + s.name + "»").join(", ")}? Внедрения с них переедут на первый этап.`, "Удалить"))) return;
        busy(e.target, true, "Сохраняю…");
        try {
          for (const [i, s] of list.entries()) {
            const row = { name: s.name.trim().slice(0, 60), color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : "#d4af37", sort: i + 1 };
            if (hasAsk) row.ask_meeting = !!s.ask_meeting;
            if (s.id) check(await sb.from("impl_stages").update(row).eq("id", s.id)); else s.id = check(await sb.from("impl_stages").insert(row).select("id").single()).id;
          }
          for (const g of gone) { await sb.from("projects").update({ stage_id: list[0].id }).eq("stage_id", g.id); check(await sb.from("impl_stages").delete().eq("id", g.id)); }
          const r = await sb.from("impl_stages").select("*").order("sort"); S.implStages = check(r);
          close(); toast("Этапы сохранены"); done && done();
        } catch (err) { toast(err.message, true); busy(e.target, false); }
      };
    },
  });
}

/* ====================== создать / изменить ====================== */
export async function objForm(p0, done) {
  const kind = p0.kind, isNew = !p0.id, isImpl = kind === "client";
  const refs = await Promise.all([sb.from("clients").select("id,kind,name").order("name"), sb.from("contracts").select("id,number,date,client_id,total,services,start_date,plan_end,package_name").order("date", { ascending: false }),
    isNew ? sb.from("gpr_templates").select("id,name,gpr").order("sort").order("created_at") : null]);
  if (refs.some((r) => r && r.error)) return toast("Не удалось загрузить данные формы. Повторите открытие.", true);
  const [cls, cts, gts] = refs.map((r) => r ? r.data : []);
  const ow = ownerPeople(), people = S.people.filter((x) => x.active !== false && !ow.has(x.id));
  const byGpr = !!(p0.gpr && leaves(p0.gpr).length); // срок окончания считает график
  const second = isImpl && S.implStages.length
    ? `<label class="f">Этап<select name="stage_id">${S.implStages.map((s) => `<option value="${s.id}"${s.id === (p0.stage_id || (firstStage() || {}).id) ? " selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label>`
    : `<label class="f">Статус<select name="status">${STATUS.map(([k, l]) => `<option value="${k}"${k === (p0.status === "cancelled" ? "archive" : p0.status || "planned") ? " selected" : ""}>${l}</option>`).join("")}</select></label>`;
  modal({
    title: isNew ? (isImpl ? "Новое внедрение" : "Новый проект") : "Изменить",
    wide: true,
    body: `<div class="grid2">${field("Название", "name", p0.name || "", { req: true, attrs: 'maxlength="200"' })}${second}</div>
      <div class="grid2"><label class="f">Клиент<select name="client_id" data-cl><option value="">— без клиента —</option>${cls.map((c) => `<option value="${c.id}"${c.id === p0.client_id ? " selected" : ""}>${esc(clientLabel(c))}</option>`).join("")}</select></label><label class="f">Договор<select name="contract_id" data-ct></select></label></div>
      <div class="grid2">${field("Начало работ", "start_date", p0.start_date || "", { type: "date" })}${field("Завершение работ", "end_date", p0.end_date || "", { type: "date", attrs: byGpr ? 'disabled title="Срок окончания считается по графику"' : "" })}</div>
      ${isImpl && owner() ? field("Бюджет внедрения, ₽", "budget", p0.budget ?? 0, { attrs: 'inputmode="decimal"', hint: "Плановая сумма. Счета и платежи учитываются отдельно." }) : ""}
      <label class="f">Руководитель<select name="responsible"><option value="">Не назначен</option>${S.people.filter(x=>x.active !== false || x.id === p0.responsible).map(x=>`<option value="${x.id}"${x.id===p0.responsible?" selected":""}>${esc(x.name)}</option>`).join("")}</select></label>
      ${field("Описание", "description", p0.description || "", { rows: 3 })}
      ${isNew ? `<div class="grid2">${people.length ? `<div class="f">Участники<div data-mem></div></div>` : ""}<label class="f" data-gsw hidden>График работ<select name="gsrc" data-gsrc></select></label></div>` : ""}`,
    footer: `${!isNew ? `<button class="btn danger" data-del>Удалить</button>` : ""}<button class="btn" data-close>Отмена</button><button class="btn primary" data-ok>${isNew ? "Создать" : "Сохранить"}</button>`,
    onMount: (el, close) => {
      const cl = $("[data-cl]", el), ct = $("[data-ct]", el), nm = el.querySelector("[name=name]"), gw = $("[data-gsw]", el), gs = $("[data-gsrc]", el), mh = $("[data-mem]", el);
      const mem = mh ? msel(mh, { label: "Участники", opts: people.map((x) => [x.id, x.name]), text: (s, names) => (names.length ? names.join(", ") : "— выбрать —") }) : null;
      const fillCt = () => {
        const list = cts.filter((c) => !cl.value || c.client_id === cl.value);
        ct.innerHTML = `<option value="">— без договора —</option>${list.map((c) => `<option value="${c.id}"${c.id === p0.contract_id ? " selected" : ""}>№ ${esc(c.number)} от ${d(c.date)}${c.package_name ? " · " + esc(c.package_name) : ""}</option>`).join("")}`;
        syncBuild();
      };
      // график нового объекта: пустой, из услуг договора (внедрение с договором) или из шаблона графика
      const syncBuild = () => {
        if (!gs) return;
        const c = cts.find((x) => x.id === ct.value), svc = isImpl && !!c && (c.services || []).length > 0, was = gs.value;
        gs.innerHTML = `<option value="">Пустой</option>${svc ? `<option value="contract">Из услуг договора</option>` : ""}${gts.map((t) => `<option value="t:${t.id}">Шаблон: ${esc(t.name)}</option>`).join("")}`;
        gs.value = was && [...gs.options].some((o) => o.value === was) ? was : svc ? "contract" : "";
        gw.hidden = gs.options.length < 2;
      };
      fillCt();
      cl.onchange = () => { fillCt(); if (isNew && !nm.value.trim()) { const c = cls.find((x) => x.id === cl.value); if (c) nm.value = clientLabel(c); } };
      ct.onchange = () => {
        syncBuild(); const c = cts.find((x) => x.id === ct.value); if (!c) return;
        if (!cl.value) { cl.value = c.client_id || ""; fillCt(); ct.value = c.id; syncBuild(); }
        const sd = el.querySelector("[name=start_date]"), ed = el.querySelector("[name=end_date]");
        if (!sd.value && c.start_date) sd.value = c.start_date;
        if (!ed.disabled && !ed.value && c.plan_end) ed.value = c.plan_end;
      };
      const del = $("[data-del]", el); if (del) del.onclick = () => { close(); delObj(p0); };
      el.querySelector("[data-ok]").onclick = async (e) => {
        const v = formData(el);
        if (!v.name) return toast("Укажите название", true);
        if (!byGpr && v.start_date && v.end_date && v.end_date < v.start_date) return toast("Завершение раньше начала", true);
        const row = { responsible: v.responsible || null, name: v.name.slice(0, 200), description: v.description, start_date: v.start_date || null, client_id: v.client_id || null, contract_id: v.contract_id || null };
        if (isImpl && owner()) {
          const raw = v.budget.replace(/[ \u00a0\u202f]/g, "").replace(",", ".");
          if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(raw)) return toast("Укажите бюджет от 0 до 9 999 999 999,99 ₽", true);
          if (isNew || Number(raw) !== Number(p0.budget || 0)) row.budget = Number(raw);
        }
        if (!byGpr) row.end_date = v.end_date || null;
        else if (row.start_date !== p0.start_date) {
          if (!row.start_date) return toast("У графика должна быть дата начала", true);
          if (!isWorkday(row.start_date)) row.start_date = nextWorkday(row.start_date);
          row.end_date = gprEnd(p0.gpr, row.start_date);
        }
        if (isImpl && S.implStages.length) row.stage_id = v.stage_id || (firstStage() || {}).id || null;
        if (v.status) { row.status = v.status; row.done_at = ["done", "archive"].includes(v.status) ? p0.done_at || new Date().toISOString() : null; }
        busy(e.target, true, "Сохраняю…");
        let p;
        try {
          if (isNew) {
            // новый — сверху списка (наименьший порядковый номер)
            const mn = await sb.from("projects").select("sort").eq("kind", kind).order("sort", { ascending: true }).limit(1);
            p = check(await sb.from("projects").insert({ status: "planned", ...row, kind, sort: ((mn.data && mn.data[0] && mn.data[0].sort) || 1) - 1 }).select(projectFields).single());
            const rows = (mem ? mem.get() : []).map((pid) => ({ project_id: p.id, person_id: pid, perms: PRESETS.worker.perms }));
            if (rows.length) check(await sb.from("project_members").insert(rows));
            const c = cts.find((x) => x.id === row.contract_id), gt = gts.find((t) => v.gsrc === "t:" + t.id);
            if (v.gsrc === "contract" && c && (c.services || []).length) await buildSchedule(p, c);
            else if (gt) { let st = p.start_date || nextWorkday(today()); if (!isWorkday(st)) st = nextWorkday(st); await saveGpr(p, gprCopy(gt.gpr), st, isOwnerP()); }
          } else {
            p = check(await sb.from("projects").update(row).eq("id", p0.id).select(projectFields).single());
          }
          resetObjMeta(); close(); toast(isNew ? "Создано" : "Сохранено"); done && done(p);
        } catch (err) {
          if (isNew && p && p.id) {
            resetObjMeta(); close();
            toast("Объект создан. Проверьте участников и график. " + err.message, true);
            done && done(p); return;
          }
          toast(err.message, true); busy(e.target, false);
        }
      };
    },
  });
}

async function delObj(p) {
  const [msgs, tks] = await Promise.all([sb.from("obj_messages").select("file_path").eq("project_id", p.id).not("file_path", "is", null), sb.from("tasks").select("id").eq("project_id", p.id)]);
  let files = (msgs.data || []).map((m) => m.file_path);
  const tids = (tks.data || []).map((t) => t.id);
  for (let i = 0; i < tids.length; i += 100) { const n = await sb.from("task_notes").select("file_path").in("task_id", tids.slice(i, i + 100)).not("file_path", "is", null); files = files.concat((n.data || []).map((x) => x.file_path)); }
  await delRec({ table: "projects", id: p.id, what: `${p.kind === "client" ? "внедрение" : "проект"} «${p.name}»`, warn: "Вместе с ним удалятся график, задачи, чат и файлы. Операции в «Финансах» останутся, но без привязки.", files, done: () => { resetObjMeta(); location.hash = `#/${KIND[p.kind].path}`; } });
}

/* ====================== график: сохранение, договор ====================== */
/** Сохранить график. Суммы по строкам — отдельно (obj_money): их видят только те, кому открыты финансы. */
export async function saveGpr(p, gpr, start, money) {
  const amounts = {}, plain = JSON.parse(JSON.stringify(gpr));
  (plain.stages || []).forEach((s) => [s, ...(s.works || [])].forEach((x) => { if (x.amount && x.amount.mode !== "none" && +x.amount.value) amounts[x.id] = x.amount; x.amount = { mode: "none", value: 0 }; }));
  const end = gprEnd(plain, start);
  const r = await sb.from("projects").update({ gpr: plain, start_date: start, end_date: end }).eq("id", p.id).select("id");
  if (r.error) throw new Error(r.error.message);
  if (!r.data || !r.data.length) throw new Error("Нет права менять график");
  if (money) { const m = await sb.from("obj_money").upsert({ project_id: p.id, amounts, updated_at: new Date().toISOString() }); if (m.error) throw new Error(m.error.message); }
  p.gpr = plain; p.start_date = start; p.end_date = end;
}

/** Внедрение из договора (кнопка в карточке договора): график из услуг. */
export async function projectFromContract(c, client) {
  const ex = check(await sb.from("projects").select("id,kind").eq("contract_id", c.id));
  if (ex.length) return ex[0];
  const name = `${clientLabel(client)} — ${c.package_name || "внедрение"}`;
  const mn = await sb.from("projects").select("sort").eq("kind", "client").order("sort", { ascending: true }).limit(1);
  const p = check(await sb.from("projects").insert({ kind: "client", name, client_id: client.id, contract_id: c.id, status: "planned", stage_id: (firstStage() || {}).id || null, start_date: c.start_date || null, end_date: c.plan_end || null, sort: ((mn.data && mn.data[0] && mn.data[0].sort) || 1) - 1 }).select(projectFields).single());
  await buildSchedule(p, c);
  resetObjMeta();
  return p;
}

/** График из услуг договора: этапы = категории услуг, работы = услуги, подряд; дальше правится мышкой. */
export async function buildSchedule(p, c) {
  let start = c.start_date || p.start_date || nextWorkday(today());
  if (!isWorkday(start)) start = nextWorkday(start);
  const stages = [];
  for (const s of c.services || []) {
    const cat = S.services.find((x) => x.id === s.service_id) || S.services.find((x) => x.name === s.name);
    const days = Math.max(1, Number(s.days) || (cat && cat.days) || 5);
    const group = (cat && cat.category) || s.category || "Работы";
    let st = stages.find((x) => x.title === group); if (!st) stages.push((st = mkS(group, [])));
    st.works.push(mkW(s.name, days));
  }
  await saveGpr(p, { stages, scale: "day" }, start, false);
  return stages.reduce((a, x) => a + x.works.length, 0);
}

/** Выполненные задачи по работам графика отмечают работы выполненными. */
async function syncFromTasks(p, gpr, start, money, rows) {
  const L = leaves(gpr); let ch = false;
  rows.forEach((t) => { const l = L.find((q) => q.x.id === t.gpr_id); if (l && t.status === "done" && !l.x.done) { l.x.done = true; ch = true; } });
  if (ch) { syncStageDone(gpr); try { await saveGpr(p, gpr, start, money); } catch (e) { console.warn(e); } }
}

/* ====================== карточка объекта ====================== */
/** «(осталось 12 раб. дней)» или «(просрочено на 3 дня)» — рядом со сроками. */
function leftHtml(p) {
  if (!p.end_date || isClosed(p)) return "";
  const t = today();
  if (p.end_date < t) { const n = Math.round((parse(t) - parse(p.end_date)) / 864e5); return `<span class="ob-left late">(просрочено на ${n} ${plural(n, ["день", "дня", "дней"])})</span>`; }
  const n = workdaysUntil(p.end_date) + (isWorkday(t) ? 1 : 0);
  return `<span class="ob-left">(${n === 1 ? "остался" : "осталось"} ${n} раб. ${plural(n, ["день", "дня", "дней"])})</span>`;
}
const contractFields = () => owner() ? "id,number,date,total,services,start_date,plan_end,package_name" : "id,number,date";
function readSchedule(id, money, edit) {
  return Promise.all([
    money ? sb.from("obj_money").select("amounts").eq("project_id", id).maybeSingle() : null,
    edit ? sb.from("tasks").select("gpr_id,status").eq("project_id", id).not("gpr_id", "is", null) : null,
  ]);
}

export async function objectPage(main, kind, id, tab) {
  // У владельца права известны заранее. Для остальных сначала читаем права на объект.
  const schedule = owner() && tab === "gpr" ? readSchedule(id, true, true) : null;
  const rows = owner() && tab === "tasks" ? Promise.all([boardRows(id), loadObjMeta()]) : null;
  // Если карточка закрыта или недоступна, вложенная вкладка может не понадобиться.
  schedule?.catch(() => {}); rows?.catch(() => {});
  // объект вместе с клиентом и договором — одним запросом; участники и непрочитанные — параллельно
  const [r, mr, un] = await Promise.all([
    withProjectExtras(sb.from("projects").select(`${projectFields},${CLIENT_SEL},contract:contracts!projects_contract_id_fkey(${contractFields()})`).eq("id", id).maybeSingle(), id),
    sb.from("project_members").select("*").eq("project_id", id).order("created_at"),
    unreadMap(),
  ]);
  if (r.error) throw new Error(r.error.message);
  const p = r.data;
  if (!p) { main.innerHTML = `<a href="#/${KIND[kind].path}" class="small">← ${KIND[kind].title}</a><div class="empty" style="margin-top:12px">Объект не найден или у вас нет к нему доступа.</div>`; return; }
  if (p.kind !== kind) return location.replace(objUrl(p) + (tab ? "/" + tab : ""));
  const client = p.client || null, contract = p.contract || null; delete p.client; delete p.contract;
  const K = KIND[p.kind], own = owner();
  const members = mr.error ? [] : mr.data;
  const perms = myPerms(id, members);
  const TABS = [(perms.gpr_view || perms.tasks_own || perms.files_view) && ["overview", "Обзор"], perms.gpr_view && ["gpr", "График"], (perms.tasks_own || perms.tasks_all) && ["tasks", "Задачи"], perms.files_view && ["files", "Документы"], perms.chat_read && ["chat", "Чат", un[id] || 0], perms.fin_view && ["fin", "Финансы"], own && ["people", "Участники", members.length]].filter(Boolean);
  if (TABS.length && !TABS.some((t) => t[0] === tab)) tab = TABS[0][0];
  const st = p.kind === "client" ? stageOf(p) : null;
  const stageCtl = !st ? "" : own && S.implStages.length > 1 ? `<select class="ob-stage" data-stage style="--sc:${esc(st.color)}" aria-label="Этап">${S.implStages.map((s) => `<option value="${s.id}"${s.id === st.id ? " selected" : ""}>${esc(s.name)}</option>`).join("")}</select>` : `<span class="ob-pill" style="--sc:${esc(st.color)}">${esc(st.name)}</span>`;
  const datesInner = () => (!p.start_date && !p.end_date ? `<span class="muted">не заданы</span>` : `${p.start_date ? d(p.start_date) : "…"} — ${p.end_date ? d(p.end_date) : "…"} ${leftHtml(p)}`);
  const statusCtl = own ? `<select class="ob-st ob-stsel st-${stOf(p)}" data-status aria-label="Статус">${STATUS.map(([k, l]) => `<option value="${k}"${k === stOf(p) ? " selected" : ""}>${l}</option>`).join("")}</select>` : statusPill(p);
  main.innerHTML = `<div class="ob-head">
      <a href="#/${K.path}" class="small ob-back">← ${K.title}</a>
      <div class="ob-hrow"><h1 class="ob-h1">${esc(p.name)}</h1>${statusCtl}<span class="grow"></span>${avaRow(members, 4)}${own ? `<button class="btn sm" data-edit data-pt="1">Изменить</button>` : ""}</div>
      <div class="ob-meta">
        ${st ? `<div class="ob-mi"><small>Этап</small>${stageCtl}</div>` : ""}
        ${client ? `<div class="ob-mi"><small>Клиент</small><a href="#/clients/${client.id}">${esc(clientLabel(client))}</a></div>` : ""}
        ${contract ? `<div class="ob-mi"><small>Договор</small><a href="#/contracts/${contract.id}">№ ${esc(contract.number)} от ${d(contract.date)}</a></div>` : ""}
        ${own && p.kind === "client" ? `<div class="ob-mi"><small>Бюджет внедрения</small><b class="il-amount">${rub(p.budget || 0)}</b></div>` : ""}
        <div class="ob-mi"><small>Сроки</small><span data-dates>${datesInner()}</span></div>
        ${p.kind === "client" ? `<div class="ob-mi" data-meetbox hidden><small>Встреча</small><span></span></div>` : ""}
      </div>
      ${p.description ? `<div class="ob-desc" data-desc title="Нажмите, чтобы развернуть">${esc(p.description)}</div>` : ""}
      ${TABS.length ? `<nav class="tabs ob-tabs">${TABS.map(([k, l, n]) => `<a href="#/${K.path}/${id}/${k}" class="${tab === k ? "on" : ""}"${tab === k ? ' aria-current="page"' : ""}>${l}${n ? ` <em class="tab-n${k === "chat" ? " un" : ""}" data-tn="${k}">${n}</em>` : ""}</a>`).join("")}</nav>` : ""}</div>
    <div id="obb" class="ob-body ob-${tab}"></div>`;
  const re = () => objectPage(main, kind, id, tab);
  const mb = $("[data-meetbox]", main);
  const loadMeet = async () => {
    if (!mb) return;
    const r3 = await sb.from("meetings").select("*").eq("project_id", id).eq("status", "planned").gte("end_at", new Date().toISOString()).order("start_at").limit(1);
    if (!mb.isConnected) return;
    const m = !r3.error && r3.data && r3.data[0], sp = mb.querySelector("span");
    sp.innerHTML = "";
    if (m) { sp.innerHTML = `<a href="#/tasks/cal" data-om title="Открыть встречу">${esc(meetWhen(m))}</a>`; sp.firstChild.onclick = (e) => { e.preventDefault(); meetForm(m, loadMeet); }; }
    else if (own && can("calendar", "create") && !r3.error) { sp.innerHTML = `<button class="btn sm ghost ob-addm" data-nm>+ Назначить</button>`; sp.firstChild.onclick = () => meetOnMove(p, client, loadMeet, { cancel: "Отмена" }); }
    mb.hidden = !sp.firstChild;
  };
  if (tab !== "overview") loadMeet();
  const sg = $("[data-stage]", main);
  if (sg) sg.onchange = async () => {
    const old = (stageOf(p) || {}).id;
    const r2 = await sb.from("projects").update({ stage_id: sg.value }).eq("id", id).select("id");
    if (r2.error || !r2.data.length) { sg.value = old; return toast(r2.error ? r2.error.message : "Нет права", true); }
    p.stage_id = sg.value; sg.style.setProperty("--sc", stageOf(p).color); resetObjMeta(); toast("Этап: " + stageOf(p).name);
    if (askMeet(old) && old !== sg.value) meetOnMove(p, client, loadMeet);
  };
  const ss = $("[data-status]", main);
  if (ss) ss.onchange = async () => {
    const v = ss.value, row = { status: v, done_at: ["done", "archive"].includes(v) ? p.done_at || new Date().toISOString() : null };
    const r2 = await sb.from("projects").update(row).eq("id", id).select("id");
    if (r2.error || !r2.data.length) { ss.value = stOf(p); return toast(r2.error ? r2.error.message : "Нет права", true); }
    Object.assign(p, row); ss.className = `ob-st ob-stsel st-${v}`; resetObjMeta(); toast("Статус: " + statusName(v));
    $("[data-dates]", main).innerHTML = datesInner();
  };
  const eb = $("[data-edit]", main); if (eb) eb.onclick = () => objForm(p, () => re());
  const ds = $("[data-desc]", main); if (ds) ds.onclick = () => ds.classList.toggle("open");
  const box = $("#obb", main);
  if (!TABS.length) { box.innerHTML = `<div class="note">Вам пока не открыт ни один раздел этого объекта. Если нужен доступ — напишите Левону.</div>`; return; }
  if (tab === "overview") return overview(box, p, perms, members, re, loadMeet, meetWhen);
  if (tab === "files") return documents(box, p, perms);
  if (tab === "gpr") return gprTab(box, p, contract, perms, members, { re, schedule, dates: () => { const el = $("[data-dates]", main); if (el) el.innerHTML = datesInner(); } });
  if (tab === "tasks") {
    const canTpl = own && S.ttpls.length;
    box.innerHTML = `<div class="ob-tbar small muted" data-rb${canTpl ? "" : " hidden"}><span class="grow" data-run></span>${canTpl ? `<button class="btn sm" data-tpl data-pt="1">Задачи из шаблона…</button>` : ""}</div><div data-tb></div>`;
    const tb = $("[data-tpl]", box); if (tb) tb.onclick = () => applyTemplateDialog(p, re);
    const rb = () => runBar($("[data-run]", box), p, re);
    rb();
    return taskBoard($("[data-tb]", box), { projectId: id, members, initialBoard: rows, onReload: rb });
  }
  if (tab === "chat") return chatView(box, p, perms, () => { const em = $('[data-tn="chat"]', main); if (em) em.remove(); unreadChanged(); });
  if (tab === "fin") return finTab(box, p, perms, contract);
  return peopleTab(box, p, members, perms, re);
}

/* ---------- График ---------- */
async function gprTab(box, p, contract, perms, members, hooks) {
  const edit = !!perms.gpr_edit;
  const money = !!perms.fin_view && (!edit || owner() || !!perms.fin_add); // редактор без права вносить финансы сумм не видит
  const gpr = p.gpr && p.gpr.stages ? JSON.parse(JSON.stringify(p.gpr)) : { stages: [] };
  gpr.stages.forEach((s) => (s.works = s.works || []));
  const start = startOf(p);
  // суммы и отметки «выполнено» из задач — параллельно
  const [mo, tk] = await (hooks.schedule || readSchedule(p.id, money, edit));
  // При ошибке чтения нельзя записывать пустые суммы поверх сохранённых.
  if (mo && mo.error) {
    box.innerHTML = '<div class="note">Не удалось загрузить суммы графика. Правки временно недоступны. <button class="btn sm" data-retry>Повторить</button></div>';
    $("[data-retry]", box).onclick = hooks.re;
    return;
  }
  if (mo && mo.data && mo.data.amounts) { const a = mo.data.amounts; gpr.stages.forEach((s) => [s, ...s.works].forEach((x) => { if (a[x.id]) x.amount = a[x.id]; })); }
  if (tk && !tk.error && tk.data.length) await syncFromTasks(p, gpr, start, money, tk.data);
  const people = objPeople(p.id, members).map((x) => ({ id: x.id, name: x.name }));
  box.innerHTML = `<div data-ed></div>`;
  const actions = owner() && contract && (contract.services || []).length ? [{ label: "Собрать заново из услуг договора", run: async () => {
    if (gpr.stages.length && !(await confirmBox("Собрать график заново из услуг договора? Текущий график заменится.", "Собрать"))) return;
    ed.cancel(); const n = await buildSchedule(p, contract); toast(`Работ в графике: ${n}`); hooks.re();
  } }] : [];
  // «Из шаблона» (v27, в «Планировании»): заменить график готовым шаблоном из «Настройки → Шаблоны графиков»
  const fromTpl = edit ? async () => {
    const r = await sb.from("gpr_templates").select("id,name,gpr").order("sort").order("created_at");
    const list = (r.data || []).filter((t) => t.gpr && (t.gpr.stages || []).length);
    if (r.error || !list.length) return toast(r.error ? "Шаблоны не загрузились: " + r.error.message : "Шаблонов графиков пока нет — их заводит владелец в «Настройки → Шаблоны графиков»", !!r.error);
    modal({ title: "График из шаблона", body: `<p class="small muted" style="margin:0 0 10px">${gpr.stages.length ? "Текущие этапы и работы заменятся этапами шаблона." : "Этапы и работы шаблона встанут в график."} Начало работ — ${d(start)}.</p>
      <div class="tpl-pick">${list.map((t) => { const n = leaves(t.gpr).length; return `<button class="tpl-it" data-gt="${t.id}"><b>${esc(t.name)}</b><span>${t.gpr.stages.length} ${plural(t.gpr.stages.length, ["этап", "этапа", "этапов"])} · ${n} ${plural(n, ["работа", "работы", "работ"])}</span></button>`; }).join("")}</div>`,
      onMount: (el, close) => $$("[data-gt]", el).forEach((b) => (b.onclick = async () => {
        const t = list.find((x) => x.id === b.dataset.gt);
        if (gpr.stages.length && !(await confirmBox(`Заменить график шаблоном «${t.name}»? Текущие этапы и работы удалятся.`, "Заменить"))) return;
        close(); ed.cancel();
        try { await saveGpr(p, gprCopy(t.gpr), start, money); toast(`График — из шаблона «${t.name}»`); hooks.re(); } catch (e) { toast("График не сохранён: " + e.message, true); }
      })) });
  } : null;
  const ed = gprEditor($("[data-ed]", box), {
    gpr, start, total: contract ? contract.total : 0, people, readOnly: !edit, money, actions, services: S.services, fromTpl,
    onSave: async (g) => { try { await saveGpr(p, g, start, money); hooks.dates(); } catch (e) { toast("График не сохранён: " + e.message, true); } },
    onStart: async (ns, g) => { const s2 = isWorkday(ns) ? ns : nextWorkday(ns); try { ed.cancel(); await saveGpr(p, g, s2, money); toast("Начало работ: " + d(s2)); hooks.re(); } catch (e) { toast(e.message, true); } },
    onDone: async (x, on) => {
      try {
        check(await sb.from("tasks").update({ status: on ? "done" : "todo", done_at: on ? new Date().toISOString() : null }).eq("project_id", p.id).eq("gpr_id", x.id));
      } catch (e) { toast("Не удалось обновить связанные задачи. Проверьте вкладку «Задачи».", true); }
    },
  });
}

/* ---------- Финансы: план и факт ---------- */
async function finTab(box, p, perms, contract) {
  const [ops, cats, accs] = await Promise.all([
    sb.from("fin_ops").select("*").eq("project_id", p.id).order("date", { ascending: false }).limit(2000),
    sb.from("fin_categories").select("id,name,type,active").order("sort"),
    owner() ? sb.from("fin_accounts").select("id,name,active").order("sort") : { data: [] },
  ]);
  const rows = check(ops), C = cats.error ? [] : cats.data, A = accs.data || [];
  let flt = pref("finflt") || "all";
  const sum = (type, planned) => rows.filter((r) => r.type === type && !!r.planned === planned).reduce((a, r) => a + Number(r.amount), 0);
  const draw = () => {
    const fi = sum("in", false), fo = sum("out", false), pi = sum("in", true), po = sum("out", true);
    const list = rows.filter((r) => flt === "all" || (flt === "plan") === !!r.planned);
    const catName = (id) => (C.find((c) => c.id === id) || {}).name || "Без статьи";
    box.innerHTML = `<div class="fin-k">
        <div class="card kpi"><div class="small muted">Приход</div><div class="v pos">${rub(fi)}</div><div class="s">${pi ? "ещё ожидается " + rub(pi) : "плановых нет"}</div></div>
        <div class="card kpi"><div class="small muted">Расход</div><div class="v neg">${rub(fo)}</div><div class="s">${po ? "ещё в плане " + rub(po) : "плановых нет"}</div></div>
        <div class="card kpi"><div class="small muted">Итог сейчас</div><div class="v">${sgn(fi - fo)}</div><div class="s">приход минус расход</div></div>
        <div class="card kpi"><div class="small muted">Итог с планом</div><div class="v">${sgn(fi + pi - fo - po)}</div><div class="s">${contract && contract.total ? "по договору " + rub(contract.total) : "если всё пройдёт по плану"}</div></div></div>
      <div class="row fin-bar"><div class="seg sm" role="group" aria-label="Какие операции">${[["all", "Все"], ["fact", "Факт"], ["plan", "План"]].map(([k, l]) => `<button data-f="${k}" data-pt="1" aria-pressed="${flt === k}">${l}</button>`).join("")}</div><span class="grow"></span>${perms.fin_add ? `<button class="btn primary sm" data-new data-pt="1">+ Операция</button>` : ""}</div>
      <div class="card flush">${list.length ? `<div class="tw"><table class="t fin-t"><tr><th>Дата</th><th>Операция</th><th>Статья</th><th>Комментарий</th><th class="n">Сумма</th></tr>${list.map((r) => `<tr class="${perms.fin_add || owner() ? "click" : ""}" data-op="${r.id}"><td class="nowrap">${d(r.date)}</td><td>${r.type === "in" ? `<span class="st good">приход</span>` : r.type === "out" ? `<span class="st bad">расход</span>` : `<span class="st">перевод</span>`}${r.planned ? ` <span class="st warn">план</span>` : ""}</td><td>${esc(catName(r.category_id))}</td><td class="small">${esc(r.comment)}</td><td class="n nowrap ${r.type === "in" ? "pos" : "neg"}">${rub(r.amount)}</td></tr>`).join("")}</table></div>` : `<div class="empty" style="border:0">${rows.length ? "Таких операций нет" : "Операций пока нет." + (perms.fin_add ? " Внесите плановые платежи и фактические расходы — здесь сразу будет видно, сходится ли." : "")}</div>`}</div>`;
    $$("[data-f]", box).forEach((b) => (b.onclick = () => { flt = b.dataset.f; pref("finflt", flt); draw(); }));
    const nb = $("[data-new]", box); if (nb) nb.onclick = () => opForm({ type: "out", date: today(), planned: false }, p, C, A, perms, () => finTab(box, p, perms, contract));
    $$("[data-op]", box).forEach((tr) => (tr.onclick = () => { if (!(perms.fin_add || owner())) return; opForm(rows.find((r) => r.id === tr.dataset.op), p, C, A, perms, () => finTab(box, p, perms, contract)); }));
  };
  draw();
}
function opForm(o, p, C, A, perms, done) {
  const synced = !!(o.payment_id || o.payout_id || o.type === "transfer");
  const canEdit = !!perms.fin_add && !synced;
  const catOpts = (type) => [["", "Без статьи"], ...C.filter((c) => c.type === type && (c.active !== false || c.id === o.category_id)).map((c) => [c.id, c.name])];
  modal({
    title: o.id ? `${o.type === "in" ? "Приход" : o.type === "out" ? "Расход" : "Перевод"}${o.planned ? " (план)" : ""}` : "Новая операция",
    body: `${synced ? `<div class="note info">Операция создана автоматически (оплата по договору, выплата или перевод). Меняется в разделе «Финансы».</div>` : ""}
      <div class="grid3">${field("Операция", "type", o.type || "out", { options: [["in", "Приход"], ["out", "Расход"]], attrs: canEdit ? "" : "disabled" })}${field("Дата", "date", o.date || today(), { type: "date", attrs: canEdit ? "" : "disabled" })}${field("Сумма, ₽", "amount", o.amount, { type: "number", attrs: `min="0" step="0.01"${canEdit ? "" : " disabled"}` })}</div>
      <div class="grid2"><div data-cat>${field("Статья", "category_id", o.category_id || "", { options: catOpts(o.type === "in" ? "in" : "out"), attrs: canEdit ? "" : "disabled" })}</div>${A.length ? field("Счёт", "account_id", o.account_id || "", { options: [["", "— основной —"], ...A.filter((a) => a.active !== false || a.id === o.account_id).map((a) => [a.id, a.name])], attrs: canEdit ? "" : "disabled" }) : ""}</div>
      ${field("Комментарий", "comment", o.comment || "", { attrs: `maxlength="500"${canEdit ? "" : " disabled"}` })}
      <label class="chk"><input type="checkbox" name="planned"${o.planned ? " checked" : ""}${canEdit ? "" : " disabled"}> План — платёж ещё не прошёл</label>`,
    footer: canEdit ? `${o.id && perms.fin_del ? `<button class="btn danger" data-del>Удалить</button>` : ""}${o.id && o.planned ? `<button class="btn" data-run>Провести сегодня</button>` : ""}<button class="btn" data-close>Отмена</button><button class="btn primary" data-ok>Сохранить</button>` : `<button class="btn" data-close>Закрыть</button>`,
    onMount: (el, close) => {
      if (!canEdit) return;
      const ty = el.querySelector("[name=type]");
      ty.onchange = () => ($("[data-cat]", el).innerHTML = field("Статья", "category_id", "", { options: catOpts(ty.value) }));
      const write = async (row) => {
        const r = o.id ? await sb.from("fin_ops").update(row).eq("id", o.id).select("id") : await sb.from("fin_ops").insert({ ...row, project_id: p.id, contract_id: p.contract_id || null }).select("id");
        if (r.error) return toast(/policy|security/i.test(r.error.message) ? "Нет права на эту операцию" : r.error.message, true);
        if (!r.data || !r.data.length) return toast("Нет права менять эту операцию", true);
        close(); toast("Сохранено"); done();
      };
      el.querySelector("[data-ok]").onclick = () => {
        const v = formData(el);
        if (!(v.amount > 0)) return toast("Укажите сумму", true);
        const row = { type: v.type === "in" ? "in" : "out", date: v.date || today(), amount: Math.round(v.amount * 100) / 100, category_id: v.category_id || null, comment: v.comment, planned: !!v.planned };
        if (A.length && v.account_id) row.account_id = v.account_id;
        write(row);
      };
      const run = $("[data-run]", el); if (run) run.onclick = () => write({ planned: false, date: today() });
      const del = $("[data-del]", el);
      if (del) del.onclick = async () => { if (!(await confirmBox("Удалить операцию? Вернуть будет нельзя.", "Удалить"))) return; const r = await sb.from("fin_ops").delete().eq("id", o.id).select("id"); if (r.error || !r.data.length) return toast(r.error ? r.error.message : "Нет права удалить", true); close(); toast("Удалено"); done(); };
    },
  });
}

/* ---------- Участники и их галочки ---------- */
const sameP = (a, b) => { const ka = Object.keys(a).filter((k) => a[k]).sort().join(), kb = Object.keys(b).filter((k) => b[k]).sort().join(); return ka === kb; };
const presetName = (pm) => { const c = closeP(pm), k = Object.values(PRESETS).find((v) => sameP(closeP(v.perms), c)); return k ? k.name : Object.keys(c).length ? "Свой набор" : "Ничего не открыто"; };
function peopleTab(box, p, members, perms, re) {
  const own = owner(), me = S.profile.person_id;
  const nameOf = (id) => (personOf(id) || {}).name || "Бывший сотрудник";
  const ow = ownerPeople(), used = new Set(members.map((m) => m.person_id));
  const free = S.people.filter((x) => x.active !== false && !used.has(x.id) && !ow.has(x.id));
  const none = !perms.gpr_view && !perms.tasks_own && !perms.chat_read && !perms.files_view && !perms.fin_view;
  const card = (m) => {
    const c = closeP(m.perms), showPerms = own || m.person_id === me;
    return `<div class="pmc" data-mp="${m.person_id}"><div class="pmc-h">${ava(m.person_id, "m")}<div class="grow" style="min-width:0"><b>${esc(nameOf(m.person_id))}</b><small>${presetName(m.perms)}</small></div>
      ${own ? `<select data-preset aria-label="Набор доступов"><option value="">Набор…</option>${Object.entries(PRESETS).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join("")}</select>
        ${members.length > 1 ? `<select data-copy aria-label="Скопировать доступы"><option value="">Скопировать от…</option>${members.filter((x) => x.person_id !== m.person_id).map((x) => `<option value="${x.person_id}">${esc(nameOf(x.person_id))}</option>`).join("")}</select>` : ""}
        <button class="btn sm ghost danger" data-rm data-pt="1">Убрать</button>` : ""}</div>
      ${showPerms ? `<div class="pmc-g">${PERM_GROUPS.map(([, title, keys]) => `<fieldset><legend>${title}</legend>${keys.map(([k, l]) => `<label class="chk"><input type="checkbox" data-k="${k}"${c[k] ? " checked" : ""}${own ? "" : " disabled"}> ${l}</label>`).join("")}</fieldset>`).join("")}</div>` : ""}</div>`;
  };
  box.innerHTML = `${none && !own ? `<div class="note">Вам пока не открыт ни один подраздел этого объекта. Если нужен доступ — напишите Левону.</div>` : ""}
    <div class="pm-list">${members.map(card).join("") || `<div class="empty">Участников пока нет</div>`}</div>
    ${own ? (free.length ? `<div class="pm-add"><select data-np aria-label="Сотрудник">${free.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select><select data-npre aria-label="Набор доступов">${Object.entries(PRESETS).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join("")}</select><button class="btn primary sm" data-add data-pt="1">+ Добавить участника</button></div>` : `<p class="small muted">Все сотрудники уже участвуют. Новых людей добавляют в «Настройки → Люди».</p>`) : ""}`;
  if (!own) return;
  const save = async (pid, np) => {
    const r = await sb.from("project_members").update({ perms: closeP(np) }).eq("project_id", p.id).eq("person_id", pid).select().single();
    if (r.error) { toast(r.error.message, true); return peopleTab(box, p, members, perms, re); }
    members.find((x) => x.person_id === pid).perms = r.data.perms; resetObjMeta();
    peopleTab(box, p, members, perms, re); toast("Сохранено");
  };
  $$("[data-mp]", box).forEach((cardEl) => {
    const pid = cardEl.dataset.mp, m = members.find((x) => x.person_id === pid);
    $$("[data-k]", cardEl).forEach((cb) => (cb.onchange = () => save(pid, cb.checked ? closeP({ ...closeP(m.perms), [cb.dataset.k]: true }) : uncheckP(m.perms, cb.dataset.k))));
    const pr = $("[data-preset]", cardEl); if (pr) pr.onchange = () => { if (pr.value) save(pid, PRESETS[pr.value].perms); };
    const cp = $("[data-copy]", cardEl);
    if (cp) cp.onchange = async () => { const src = members.find((x) => x.person_id === cp.value); if (!src) return; if (await confirmBox(`Сделать доступы «${nameOf(pid)}» такими же, как у «${nameOf(src.person_id)}»?`, "Скопировать")) save(pid, src.perms); else cp.value = ""; };
    const rm = $("[data-rm]", cardEl);
    if (rm) rm.onclick = async () => { if (!(await confirmBox(`Убрать ${nameOf(pid)} из участников? Объект пропадёт у него из списка.`, "Убрать"))) return; const r = await sb.from("project_members").delete().eq("project_id", p.id).eq("person_id", pid); if (r.error) return toast(r.error.message, true); resetObjMeta(); re(); };
  });
  const add = $("[data-add]", box);
  if (add) add.onclick = async () => { const r = await sb.from("project_members").insert({ project_id: p.id, person_id: $("[data-np]", box).value, perms: PRESETS[$("[data-npre]", box).value].perms }); if (r.error) return toast(r.error.message, true); resetObjMeta(); toast("Участник добавлен"); re(); };
}
