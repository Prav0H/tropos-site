import { taskIds, assignment, matchesPeople, teamIcons, eligible, chooseTeam, teamInput } from "./assignees.js?v=41";
// Задачник: одна доска из 5 столбцов — «Срочно Важно», «Срочно Неважно», «Важно Несрочно», «Неважно Несрочно», «Выполнено» (за 14 дней).
// Кнопка «Фильтр»: ответственные, период сроков, «Сегодня», «Просрочено», объект; «Запомнить» — у каждого своё (profiles.prefs).
// Рядом — «Все / Внедрение / Проекты». Та же доска — внутри объекта (вкладка «Задачи»).
// v26: в общем задачнике переключатель «Матрица / Календарь» (запоминается на устройстве, адрес #/tasks/cal); в календаре (workcal.js)
// фильтр только «Ответственные» — тот же, что в матрице.
// Плитки перетаскиваются мышью и пальцем (долгое нажатие). Что можно — решает база (task_can), экран лишь прячет кнопки.
import { sb, S, check, shortRead } from "./db.js?v=41";
import { esc, d, $, $$, toast, modal, field, formData, msel, zk, confirmBox } from "./ui.js?v=41";
import { today, iso, addDays } from "./calendar.js?v=41";
import { isOwnerP, can } from "./access.js?v=41";
import { delRec } from "./del.js?v=41";
import { ava, personOf, firstName } from "./people.js?v=41";
import { loadObjMeta, myPerms, taskCan, objOf, objPeople, objHref, KIND } from "./objlib.js?v=41";
import { putFile, openFile, kb } from "./files.js?v=41";
import { dnd, justDragged } from "./drag.js?v=41";
import { calView, calReset, calHome } from "./workcal.js?v=41";

export const COLS = [
  ["q1", "Срочно Важно", { urgent: true, important: true }],
  ["q3", "Срочно Неважно", { urgent: true, important: false }],
  ["q2", "Важно Несрочно", { urgent: false, important: true }],
  ["q4", "Неважно Несрочно", { urgent: false, important: false }],
  ["done", "Выполнено", null],
];
export const colOf = (t) => (t.status === "done" ? "done" : t.urgent ? (t.important ? "q1" : "q3") : t.important ? "q2" : "q4");
const HEADERS = { contact: "📞", meeting: "👥", video: "🎥" };
const DONE_DAYS = 14;
const kindOne = (p) => (KIND[p && p.kind] || KIND.client).one;

export const dueDate = (t) => (t.due_at ? iso(new Date(t.due_at)) : null);
const dueTime = (t) => { if (!t.due_at) return ""; const x = new Date(t.due_at); const h = x.getHours(), m = x.getMinutes(); return h === 0 && m === 0 ? "" : `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`; };
export const isOverdue = (t) => t.status !== "done" && !!t.due_at && new Date(t.due_at) < new Date();
function whenDay(dd) {
  const td = today();
  if (dd === td) return "сегодня"; if (dd === addDays(td, 1)) return "завтра"; if (dd === addDays(td, -1)) return "вчера";
  return new Date(dd + "T12:00:00").toLocaleDateString("ru-RU", { day: "numeric", month: "short" }).replace(".", "");
}
function dueLabel(t) {
  if (t.status === "done") return { text: t.done_at ? "✓ " + whenDay(iso(new Date(t.done_at))) : "✓", cls: "ok" };
  if (!t.due_at) return { text: "", cls: "" };
  const dd = dueDate(t), tm = dueTime(t);
  return { text: whenDay(dd) + (tm && dd === today() ? " " + tm : ""), cls: isOverdue(t) ? "late" : dd === today() ? "today" : "" };
}
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem("tr_" + k); localStorage.setItem("tr_" + k, v); } catch (e) { return null; } };

/** Источник задачи: объект или сделка. */
function srcOf(t, deals) {
  if (t.project_id) { const p = objOf(t.project_id); return p ? { kind: p.kind, name: p.name, obj: p } : { kind: "client", name: "объект скрыт" }; }
  if (t.deal_id) { const dl = (deals || []).find((x) => x.id === t.deal_id); return { kind: "deal", name: dl ? dl.title || "Сделка" : "Сделка", deal: dl }; }
  return null;
}

/* ====================== фильтр ====================== */
const EMPTY_F = () => ({ people: [], from: "", to: "", today: false, overdue: false, obj: "", q: "" });
let SESSION = null; // фильтр общего задачника до перезагрузки страницы
function savedState() {
  const p = (S.profile && S.profile.prefs && S.profile.prefs.tasks) || null;
  return { scope: (p && p.scope) || "all", F: { ...EMPTY_F(), ...((p && p.F) || {}), q: "" } };
}
const fCount = (F, embedded) => (F.people.length ? 1 : 0) + (F.from || F.to ? 1 : 0) + (F.today ? 1 : 0) + (F.overdue ? 1 : 0) + (!embedded && F.obj ? 1 : 0);

// Заранее можно получить задачи одновременно с шапкой объекта.
export function boardRows(projectId, force = false) {
  const request = () => {
    const since = new Date(Date.now() - DONE_DAYS * 864e5).toISOString();
    let qo = sb.from("tasks").select("*").neq("status", "done").order("due_at", { ascending: true, nullsFirst: false }).limit(3000);
    let qd = sb.from("tasks").select("*").eq("status", "done").gte("done_at", since).order("done_at", { ascending: false }).limit(500);
    if (projectId) { qo = qo.eq("project_id", projectId); qd = qd.eq("project_id", projectId); }
    return Promise.all([qo, qd]);
  };
  return force ? request() : shortRead("tasks:" + (projectId || "all"), request);
}

/* ====================== доска ====================== */
/**
 * Задачник внутри элемента. opts: { projectId, members, title } — внутри объекта; без projectId — общий задачник.
 * @returns {{reload: Function}}
 */
export async function taskBoard(root, opts = {}) {
  const embedded = !!opts.projectId;
  const st = embedded ? { scope: "all", F: EMPTY_F() } : (SESSION = SESSION || savedState());
  let tasks = [], deals = [], meta = null;
  let openDone = pref("tdone") ? pref("tdone") === "1" : window.innerWidth > 760;
  let view = embedded ? "matrix" : opts.view === "cal" || opts.view === "matrix" ? opts.view : pref("tview") === "cal" ? "cal" : "matrix";

  let initial = opts.initialBoard;
  const load = async (force = false) => {
    const board = initial || Promise.all([boardRows(opts.projectId, force), loadObjMeta(force || !isOwnerP())]);
    initial = null;
    const [[a, b], m] = await board;
    tasks = [...check(a), ...check(b)]; meta = m;
    const dIds = [...new Set(tasks.filter((t) => t.deal_id).map((t) => t.deal_id))];
    deals = dIds.length ? check(await sb.from("deals").select("id,title,pipeline_id").in("id", dIds)) : [];
  };
  const members = () => opts.members || (meta && meta.members) || [];

  const inScope = (t) => {
    if (embedded || st.scope === "all") return true;
    const p = t.project_id && objOf(t.project_id);
    return !!p && (st.scope === "impl" ? p.kind === "client" : p.kind === "dev");
  };
  const pass = (t) => {
    const F = st.F;
    if (!inScope(t)) return false;
    if (F.q && !(t.title + " " + (t.description || "")).toLowerCase().includes(F.q.toLowerCase())) return false;
    if (!matchesPeople(t, F.people)) return false;
    if (!embedded && F.obj && t.project_id !== F.obj) return false;
    const dd = dueDate(t);
    if ((F.from || F.to) && (!dd || (F.from && dd < F.from) || (F.to && dd > F.to))) return false;
    if (F.today || F.overdue) { const okT = F.today && dd === today(), okO = F.overdue && isOverdue(t); if (!okT && !okO) return false; }
    return true;
  };

  const tile = (t) => {
    const dl = dueLabel(t), s = embedded ? null : srcOf(t, deals), edit = taskCan(t, "edit", members());
    const tip = s ? (s.kind === "deal" ? "Сделка: " : kindOne(s.obj || { kind: s.kind }) + ": ") + s.name : "";
    return `<div class="tt${t.status === "done" ? " is-done" : ""}${isOverdue(t) ? " is-late" : ""}${edit ? "" : " ro"}" data-t="${t.id}" data-id="${t.id}">
      <button class="tt-ck" data-done="${t.id}" data-pt="1" title="${t.status === "done" ? "Вернуть в работу" : "Выполнить"}" aria-label="${t.status === "done" ? "Вернуть в работу" : "Выполнить"}"${edit ? "" : " disabled"}></button>
      <div class="tt-b"><div class="tt-tl">${t.header && HEADERS[t.header] ? HEADERS[t.header] + " " : ""}${esc(t.title)}</div>
        <div class="tt-f">${dl.text ? `<span class="tt-d ${dl.cls}">${esc(dl.text)}</span>` : ""}${s ? `<span class="tt-s k-${s.kind}" title="${esc(tip)}">${esc(s.name)}</span>` : ""}<span class="grow"></span>${teamIcons(t)}</div></div></div>`;
  };

  const objOpts = () => (meta ? meta.objects : []).filter((p) => !["done", "archive", "cancelled"].includes(p.status) || p.id === st.F.obj).filter((p) => st.scope === "all" || (st.scope === "impl" ? p.kind === "client" : p.kind === "dev"));
  const canCreate = () => (embedded ? !!myPerms(opts.projectId, members()).tasks_create : isOwnerP() || can("tasks", "create") || (meta && meta.objects.some((p) => p.status !== "done" && myPerms(p.id, members()).tasks_create)));

  const tm = (v) => (v ? new Date(v).getTime() : Infinity);
  const byDue = (a, b) => tm(a.due_at) - tm(b.due_at) || tm(a.created_at) - tm(b.created_at);
  const byDone = (a, b) => (b.done_at ? new Date(b.done_at).getTime() : 0) - (a.done_at ? new Date(a.done_at).getTime() : 0);
  const draw = () => {
    if (!embedded && view === "cal") return drawCal();
    const list = tasks.filter(pass);
    const n = fCount(st.F, embedded);
    const chips = [];
    if (st.F.people.length) chips.push(["people", st.F.people.map((id) => (id === "none" ? "без исполнителя" : id === S.profile.person_id ? "я" : firstName((personOf(id) || {}).name))).join(", ")]);
    if (st.F.from || st.F.to) chips.push(["period", `${st.F.from ? d(st.F.from).slice(0, 5) : "…"} — ${st.F.to ? d(st.F.to).slice(0, 5) : "…"}`]);
    if (st.F.today) chips.push(["today", "сегодня"]);
    if (st.F.overdue) chips.push(["overdue", "просрочено"]);
    if (!embedded && st.F.obj) chips.push(["obj", (objOf(st.F.obj) || {}).name || "объект"]);
    const createOk = canCreate();
    root.innerHTML = `<div class="tb-bar">${opts.title ? `<h1 class="tb-h1">${esc(opts.title)}</h1>` : ""}${viewSeg()}
        <button class="btn sm tb-fbtn${n ? " on" : ""}" data-filter data-pt="1" aria-haspopup="dialog">Фильтр${n ? ` <em>${n}</em>` : ""}</button>
        ${embedded ? "" : `<div class="seg sm tb-scope" role="group" aria-label="Какие задачи">${[["all", "Все"], ["impl", "Внедрение"], ["proj", "Проекты"]].map(([k, l]) => `<button data-scope="${k}" data-pt="1" aria-pressed="${st.scope === k}">${l}</button>`).join("")}</div>`}
        ${chips.map(([k, l]) => `<span class="tb-chip">${esc(l)}<button data-unf="${k}" data-pt="1" aria-label="Убрать условие «${esc(l)}»">✕</button></span>`).join("")}
        <input class="tb-q" data-q type="search" placeholder="Поиск" value="${esc(st.F.q)}" aria-label="Поиск по задачам">
        <span class="grow"></span><span class="small muted tb-cnt">${list.filter((t) => t.status !== "done").length} в работе</span>
        ${createOk ? `<button class="btn primary sm" data-new data-pt="1">+ Задача</button>` : ""}</div>
      <div class="tb5${openDone ? " done-open" : ""}">${COLS.map(([k, l]) => { const col = list.filter((t) => colOf(t) === k).sort(k === "done" ? byDone : byDue);
        return `<section class="tb-col c-${k}" data-col="${k}" aria-label="${l}"><header class="tb-ch"><b>${l}</b><em>${col.length}</em>${k === "done" ? `<button class="tb-tg" data-tdone-open data-pt="1" aria-expanded="${openDone}" aria-label="${openDone ? "Свернуть выполненные" : "Показать выполненные"}">${openDone ? "−" : "+"}</button>` : createOk ? `<button class="tb-add" data-add="${k}" data-pt="1" title="Новая задача в «${l}»" aria-label="Новая задача в «${l}»">+</button>` : ""}</header>
          <div class="tb-list">${col.map(tile).join("") || `<div class="tb-empty">${k === "done" ? `За ${DONE_DAYS} дней пусто` : "Пусто"}</div>`}</div></section>`; }).join("")}</div>`;
    bind();
  };

  /* ---------- вид: матрица или календарь ---------- */
  const viewSeg = () => (embedded ? "" : `<div class="seg sm tb-view" role="group" aria-label="Вид задач"><button data-view="matrix" data-pt="1" aria-pressed="${view === "matrix"}">Матрица</button><button data-view="cal" data-pt="1" aria-pressed="${view === "cal"}">Календарь</button></div>`);
  const bindView = () => $$("[data-view]", root).forEach((b) => (b.onclick = () => {
    if (view === b.dataset.view) return;
    view = b.dataset.view; pref("tview", view);
    try { history.replaceState(null, "", view === "cal" ? "#/tasks/cal" : "#/tasks"); } catch (e) { /* адрес — не главное */ }
    draw();
  }));
  const passWho = (t) => matchesPeople(t, st.F.people);
  const peopleOpts = () => {
    const me = S.profile.person_id, ppl = S.people.filter((p) => p.active !== false);
    return [...ppl.filter((p) => p.id === me), ...ppl.filter((p) => p.id !== me)].map((p) => [p.id, p.id === me ? "Я" : p.name]).concat([["none", "Без исполнителя"]]);
  };
  // в календаре фильтров объекта и «Все / Внедрение / Проекты» нет — новая задача без скрытых условий матрицы
  const newTaskOn = (day) => taskForm({ project_id: null, assignee: S.profile.person_id, urgent: false, important: true, ...(day ? { due_at: new Date(`${day}T18:00:00`).toISOString() } : {}) }, reload, { members: members(), scope: "all" });
  const calCtx = () => ({ tasks: () => tasks.filter(passWho), people: () => st.F.people, src: (t) => srcOf(t, deals), openTask: (t) => taskCanvas(t, reload, { members: members(), deals }), newTask: canCreate() ? newTaskOn : null });
  const drawCal = () => {
    const createOk = canCreate();
    root.innerHTML = `<div class="tb-bar">${opts.title ? `<h1 class="tb-h1">${esc(opts.title)}</h1>` : ""}${viewSeg()}<div class="tb-who" data-who></div>
        <span class="grow"></span>${createOk ? `<button class="btn primary sm" data-new data-pt="1">+ Задача</button>` : ""}</div><div class="wc" data-cal></div>`;
    msel($("[data-who]", root), { label: "Ответственные", sel: st.F.people, opts: peopleOpts(),
      text: (sel, names) => (!names.length ? "Ответственные: все" : names.length <= 2 ? "Ответственные: " + names.join(", ") : `Ответственные: ${names.length}`),
      onChange: (v) => { st.F.people = v; calView($("[data-cal]", root), calCtx()); } });
    bindView();
    const nb = $("[data-new]", root); if (nb) nb.onclick = () => newTaskOn(null);
    calReset(); calView($("[data-cal]", root), calCtx());
  };

  const patchTask = async (t, patch) => {
    const old = { ...t };
    if ("status" in patch) patch.done_at = patch.status === "done" ? new Date().toISOString() : null;
    Object.assign(t, patch); draw();
    const r = await sb.from("tasks").update(patch).eq("id", t.id).select("id");
    if (r.error || !r.data || !r.data.length) { Object.assign(t, old); draw(); toast(r.error ? r.error.message : "Нет права менять эту задачу", true); return false; }
    // задача из шаблона выполнена — база могла поставить задачи следующего шага: перечитать
    if (t.run_id && patch.status === "done" && old.status !== "done") reload();
    return true;
  };
  const toCol = (t, k) => { if (k === "done") return { status: "done" }; const f = COLS.find((c) => c[0] === k)[2]; return { ...(t.status === "done" ? { status: "todo" } : {}), ...f, priority: f.important ? "high" : "medium" }; };

  const filterPanel = (btn) => {
    const old = document.querySelector(".tb-pop"); if (old) { old.remove(); return; }
    const F = { ...st.F, people: [...st.F.people] };
    const pop = document.createElement("div"); pop.className = "tb-pop"; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Фильтр задач");
    const ppl = embedded ? objPeople(opts.projectId, members()) : S.people.filter((p) => p.active !== false);
    const me = S.profile.person_id;
    const ordered = [...ppl.filter((p) => p.id === me), ...ppl.filter((p) => p.id !== me)];
    const close = () => { pop.remove(); document.removeEventListener("mousedown", outside, true); document.removeEventListener("keydown", onKey); };
    const outside = (e) => { if (!pop.contains(e.target) && !e.target.closest("[data-filter]")) close(); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    const render = () => {
      const oo = objOpts();
      pop.innerHTML = `<div class="tb-pop-h"><b>Фильтр</b><button class="btn ghost sm" data-x data-pt="1" aria-label="Закрыть">✕</button></div>
        <div class="sec-t">Ответственные</div><div class="tb-ppl" data-ppl></div>
        <div class="sec-t">Срок</div><div class="row" style="gap:6px"><button class="btn sm" data-fl="today" data-pt="1" aria-pressed="${F.today}">Сегодня</button><button class="btn sm" data-fl="overdue" data-pt="1" aria-pressed="${F.overdue}">Просрочено</button></div>
        <div class="tb-per"><label>с<input type="date" data-d="from" value="${F.from}"></label><label>по<input type="date" data-d="to" value="${F.to}"></label></div>
        ${embedded ? "" : `<div class="sec-t">Объект</div><select data-obj aria-label="Объект"><option value="">${st.scope === "impl" ? "Всё внедрение" : st.scope === "proj" ? "Все проекты" : "Все объекты"}</option>${oo.map((p) => `<option value="${p.id}"${F.obj === p.id ? " selected" : ""}>${esc((st.scope === "all" ? kindOne(p) + ": " : "") + p.name)}</option>`).join("")}</select>`}
        <div class="tb-pop-f"><button class="btn sm ghost" data-reset data-pt="1">Сбросить</button><span class="grow"></span>${embedded ? "" : `<button class="btn sm" data-remember data-pt="1" title="Этот фильтр будет открываться у вас по умолчанию">Запомнить</button>`}<button class="btn sm primary" data-apply data-pt="1">Показать</button></div>`;
      $("[data-x]", pop).onclick = close;
      msel($("[data-ppl]", pop), { label: "Все", sel: F.people, opts: [...ordered.map((p) => [p.id, p.id === me ? "Я" : p.name]), ["none", "Без исполнителя"]],
        text: (sel, names) => (!names.length ? "Все" : names.length <= 2 ? names.join(", ") : `Выбрано: ${names.length}`), onChange: (v) => (F.people = v) });
      $$("[data-fl]", pop).forEach((b) => (b.onclick = () => { F[b.dataset.fl] = !F[b.dataset.fl]; render(); }));
      $$("[data-d]", pop).forEach((i) => (i.onchange = () => (F[i.dataset.d] = i.value)));
      const os = $("[data-obj]", pop); if (os) os.onchange = () => (F.obj = os.value);
      $("[data-reset]", pop).onclick = () => { Object.assign(F, EMPTY_F(), { q: st.F.q }); render(); };
      $("[data-apply]", pop).onclick = () => { st.F = { ...F }; close(); draw(); };
      const rm = $("[data-remember]", pop);
      if (rm) rm.onclick = async () => {
        st.F = { ...F };
        const saved = { scope: st.scope, F: { ...st.F, q: "" } };
        const r = await sb.rpc("set_my_prefs", { p: { tasks: saved } });
        if (r.error) return toast(r.error.message, true);
        S.profile.prefs = { ...(S.profile.prefs || {}), tasks: saved };
        close(); draw(); toast("Фильтр запомнен — он будет открываться у вас по умолчанию");
      };
    };
    render();
    document.body.appendChild(pop);
    if (window.innerWidth > 640) { const k = zk(), r = btn.getBoundingClientRect(); pop.style.left = Math.max(8, Math.min(r.left / k, window.innerWidth / k - pop.offsetWidth - 12)) + "px"; pop.style.top = r.bottom / k + 6 + "px"; }
    setTimeout(() => { document.addEventListener("mousedown", outside, true); document.addEventListener("keydown", onKey); }, 0);
  };

  const newTask = (k) => taskForm({ project_id: opts.projectId || st.F.obj || null, assignee: S.profile.person_id, ...(k && k !== "done" ? COLS.find((c) => c[0] === k)[2] : { urgent: false, important: true }) }, reload, { members: members(), scope: embedded ? null : st.scope, fixed: embedded });
  const bind = () => {
    bindView();
    $("[data-filter]", root).onclick = (e) => filterPanel(e.currentTarget);
    $$("[data-scope]", root).forEach((b) => (b.onclick = () => { st.scope = b.dataset.scope; const o = st.F.obj && objOf(st.F.obj); if (o && st.scope !== "all" && (st.scope === "impl") !== (o.kind === "client")) st.F.obj = ""; draw(); }));
    $$("[data-unf]", root).forEach((b) => (b.onclick = () => { const k = b.dataset.unf; if (k === "people") st.F.people = []; else if (k === "period") { st.F.from = ""; st.F.to = ""; } else if (k === "obj") st.F.obj = ""; else st.F[k] = false; draw(); }));
    const q = $("[data-q]", root);
    q.oninput = () => { st.F.q = q.value; clearTimeout(q.t); q.t = setTimeout(() => { const pos = q.selectionStart; draw(); const n = $("[data-q]", root); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} }, 200); };
    const nb = $("[data-new]", root); if (nb) nb.onclick = () => newTask(null);
    $$("[data-add]", root).forEach((b) => (b.onclick = () => newTask(b.dataset.add)));
    const tg = $("[data-tdone-open]", root); if (tg) tg.onclick = () => { openDone = !openDone; pref("tdone", openDone ? "1" : "0"); draw(); };
    $$("[data-done]", root).forEach((b) => (b.onclick = async (e) => { e.stopPropagation(); const t = tasks.find((x) => x.id === b.dataset.done); if ((await patchTask(t, { status: t.status === "done" ? "todo" : "done" })) && t.status === "done") toast("Задача выполнена"); }));
    $$("[data-t]", root).forEach((el) => (el.onclick = (e) => { if (justDragged() || e.target.closest("button")) return; const t = tasks.find((x) => x.id === el.dataset.t); taskCanvas(t, reload, { members: members(), deals }); }));
  };
  const reload = async () => { await load(true); if (root.isConnected) draw(); if (opts.onReload) opts.onReload(); };

  dnd(root, {
    item: ".tt", zone: ".tb-col", scroll: ".tb-list", hscroll: ".tb5",
    canDrag: (el) => !el.classList.contains("ro"),
    onDrop: async (el, zone) => { const t = tasks.find((x) => x.id === el.dataset.id), k = zone.dataset.col; if (!t || colOf(t) === k) return; if ((await patchTask(t, toCol(t, k))) && k === "done") toast("Задача выполнена"); },
  });
  await load();
  draw();
  return { reload };
}

/* ====================== новая задача ====================== */
/**
 * Короткая форма новой задачи. t — заготовка (project_id, deal_id, assignee, urgent, important, due_at).
 * o: { members, scope, fixed } — fixed: объект не меняется (задача из карточки объекта).
 */
export async function taskForm(t, done, o = {}) {
  if (t.id) return taskCanvas(t, done, o);
  const meta = await loadObjMeta();
  const members = (o && o.members) || meta.members;
  const canObj = (p) => p.status !== "done" && (isOwnerP() || !!myPerms(p.id, members).tasks_create);
  const scope = o && o.scope;
  const objs = t.deal_id || (o && o.fixed) ? [] : meta.objects.filter(canObj).filter((p) => !scope || scope === "all" || (scope === "impl" ? p.kind === "client" : p.kind === "dev"));
  const freeOk = isOwnerP() || can("tasks", "create");
  const peopleFor = pid => eligible(pid, members);
  const due0 = t.due_at ? dueDate(t) : addDays(today(), 1);
  const fixedObj = o && o.fixed && t.project_id ? objOf(t.project_id) : null;
  modal({
    title: "Новая задача",
    body: `${field("Задача", "title", "", { req: true, attrs: 'maxlength="300" autocomplete="off"' })}${field("Описание", "description", "", { rows: 3 })}
      <div class="grid2">${field("Срок", "due", due0, { type: "date" })}${field("Время", "time", "18:00", { type: "time" })}</div><div class="f">Ответственные<div data-who></div></div>
      ${t.deal_id ? "" : fixedObj ? `<div class="small muted">${esc(kindOne(fixedObj))}: ${esc(fixedObj.name)}</div>` : `<label class="f">Источник<select name="project_id" data-obj>${freeOk ? `<option value="">— без привязки —</option>` : ""}${objs.map((p) => `<option value="${p.id}"${p.id === t.project_id ? " selected" : ""}>${esc(kindOne(p) + ": " + p.name)}</option>`).join("")}</select></label>`}
      <div class="row tq-flags"><label class="chk"><input type="checkbox" name="urgent"${t.urgent ? " checked" : ""}> Срочно</label><label class="chk"><input type="checkbox" name="important"${t.important ? " checked" : ""}> Важно</label><span class="small muted" data-col></span></div>`,
    footer: `<button class="btn" data-close>Отмена</button><button class="btn primary" data-ok data-pt="1">Создать</button>`,
    onMount: (el, close) => {
      const who = $("[data-who]", el), obj = $("[data-obj]", el);
      const team = teamInput(who, peopleFor(obj ? obj.value : t.project_id), taskIds(t));
      const colTxt = () => { const u = el.querySelector("[name=urgent]").checked, i = el.querySelector("[name=important]").checked; $("[data-col]", el).textContent = "→ «" + COLS.find((c) => c[0] === colOf({ urgent: u, important: i }))[1] + "»"; };
      colTxt();
      if (obj) obj.onchange = () => team.setOptions(peopleFor(obj.value));
      $$("[name=urgent],[name=important]", el).forEach((c) => (c.onchange = colTxt));
      const ok = el.querySelector("[data-ok]");
      const submit = async () => {
        if (ok.disabled) return; // Enter, пока первая задача ещё сохраняется, — не создавать вторую
        const v = formData(el); if (!v.title) return toast("Введите название задачи", true);
        const row = { title: v.title.slice(0, 300), description: v.description, ...assignment(team.get()), urgent: !!v.urgent, important: !!v.important, priority: v.important ? "high" : "medium",
          project_id: (obj ? v.project_id : t.project_id) || null, deal_id: t.deal_id || null, due_at: v.due ? new Date(`${v.due}T${v.time || "18:00"}:00`).toISOString() : null };
        ok.disabled = true;
        const r = await sb.from("tasks").insert(row);
        ok.disabled = false;
        if (r.error) return toast(/policy|security/i.test(r.error.message) ? "Нет права ставить задачи сюда" : r.error.message, true);
        close(); toast("Задача создана"); done && done();
      };
      ok.onclick = submit;
      el.querySelector("[name=title]").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } };
    },
  });
}

/* ====================== карточка задачи ====================== */
/** Карточка задачи — шторка справа (около четверти экрана, v28): параметры сверху, ниже комментарии, отчёты и файлы,
 *  внизу — маленькое поле комментария. Свой комментарий удаляет автор, любой — владелец. o: { members, deals } */
export async function taskCanvas(t, done, o = {}) {
  const known = o && !Array.isArray(o) ? o : {};
  let deals = known.deals || [];
  const hasContext = !t.project_id || (known.members && (known.project || objOf(t.project_id)));
  const root = document.getElementById("modalRoot");
  const wrap = document.createElement("div"); wrap.className = "dcv-scrim tdr-s"; root.appendChild(wrap);
  const close = () => { wrap.remove(); document.removeEventListener("keydown", onKey); done && done(); };
  // Esc закрывает шторку, только если поверх неё нет окна (например, «Удалить?» — его Esc закрывает само)
  const onKey = (e) => { if (e.key === "Escape" && !(e.target.closest && e.target.closest("input,textarea,select")) && !wrap.nextElementSibling) close(); };
  document.addEventListener("keydown", onKey);
  let notes = [];
  const loadNotes = async () => { const r = await sb.from("task_notes").select("*").eq("task_id", t.id).order("created_at"); notes = r.error ? [] : r.data; };
  // Карточка открывается сразу, независимые данные запрашиваются параллельно.
  wrap.innerHTML = `<div class="dcv tdr" role="dialog" aria-label="Задача" aria-busy="true">
    <header class="dcv-head"><div class="dcv-title grow">${esc(t.title)}</div><button class="dcv-hbtn" data-close data-pt="1" aria-label="Закрыть">✕</button></header>
    <div class="boot">Загружаю подробности…</div></div>`;
  wrap.onclick = e => { if (e.target === wrap || e.target.closest("[data-close]")) close(); };
  let members;
  try {
    const [meta, dealRows] = await Promise.all([
      hasContext ? null : loadObjMeta(),
      t.deal_id && !deals.some(x=>x.id===t.deal_id) ? sb.from("deals").select("id,title,pipeline_id").eq("id",t.deal_id) : null,
      loadNotes()
    ]);
    if (!wrap.isConnected) return;
    if (dealRows) deals = dealRows.error ? [] : dealRows.data;
    members = known.members || meta?.members || [];
  } catch(e) {
    if (wrap.isConnected) { close(); toast(e.message,true); }
    return;
  }
  const E = () => taskCan(t, "edit", members), DEL = () => taskCan(t, "delete", members);
  const save = async (patch) => {
    const r = await sb.from("tasks").update(patch).eq("id", t.id).select("id");
    if (r.error || !r.data || !r.data.length) { toast(r.error ? r.error.message : "Нет права менять эту задачу", true); return false; }
    Object.assign(t, patch); return true;
  };
  const row = (key, label, display, editable) => `<div class="dcv-f${editable ? "" : " ro"}" ${editable ? `data-fk="${key}" tabindex="0" role="button"` : ""}><div class="dcv-fl">${label}</div><div class="dcv-fv${display ? "" : " is-empty"}">${display || "—"}</div></div>`;
  const canDelNote = (n) => n.person_id === S.profile.person_id || isOwnerP();
  const render = () => {
    const prev = wrap.querySelector("#ctext"), draft = prev ? prev.value : "", pb = wrap.querySelector(".tdr-body"), top = pb ? pb.scrollTop : 0;
    const s = t.project_id && known.project?.id===t.project_id ? {obj:known.project, name:known.project.name, kind:known.project.kind} : srcOf(t,deals), dl = dueLabel(t), e = E(), comments = Array.isArray(t.comments) ? t.comments : [];
    const srcHtml = !s ? "Без привязки" : s.obj ? `<span class="tc-src k-${s.kind}">${esc(kindOne(s.obj))}</span> ${esc(s.name)} <button class="btn sm" data-open-obj data-pt="1">Открыть ↗</button>` : s.kind === "deal" && s.deal ? `<span class="tc-src k-deal">Сделка</span> ${esc(s.name)} <button class="btn sm" data-open-deal data-pt="1">Открыть ↗</button>` : esc(s.name);
    const feed = [...comments.map((c, i) => ({ at: c.at, who: c.user, text: c.text, ci: i })), ...notes.map((n) => ({ at: n.created_at, who: (personOf(n.person_id) || {}).name || "—", pid: n.person_id, text: n.text, n }))].sort((a, b) => String(a.at).localeCompare(String(b.at)));
    // крестик «удалить»: свой комментарий — автору, любой — владельцу; старые комментарии из карточки — тому, кто правит задачу
    const delB = (c) => ((c.n ? canDelNote(c.n) : e) ? `<button type="button" class="tdr-x" ${c.n ? `data-ndel="${c.n.id}"` : `data-cdel="${c.ci}"`} title="Удалить комментарий" aria-label="Удалить комментарий">✕</button>` : "");
    wrap.innerHTML = `<div class="dcv tdr" role="dialog" aria-label="Задача">
      <header class="dcv-head"><div class="grow" style="min-width:0"><div class="dcv-title"><span ${e ? `data-title tabindex="0" role="button" title="Нажмите, чтобы изменить"` : ""} class="dcv-title-t">${t.header && HEADERS[t.header] ? HEADERS[t.header] + " " : ""}${esc(t.title)}</span>${t.status === "done" ? `<span class="st good">выполнена</span>` : isOverdue(t) ? `<span class="st bad">просрочена</span>` : ""}</div>
        <div class="dcv-sub">создана ${d(iso(new Date(t.created_at)))}${t.created_person ? " · поставил(а) " + esc(firstName((personOf(t.created_person) || {}).name)) : ""}${t.auto ? " · автозадача" : ""}</div></div>
        ${DEL() ? `<button class="dcv-hbtn danger" data-del data-pt="1" title="Удалить задачу" aria-label="Удалить задачу">🗑</button>` : ""}<button class="dcv-hbtn" data-close data-pt="1" title="Закрыть (Esc)" aria-label="Закрыть">✕</button></header>
      <div class="tdr-body">
        <div class="tc-quad" role="group" aria-label="Столбец">${COLS.slice(0, 4).map(([k, l, f]) => `<button data-q="${k}" data-pt="1" class="c-${k}" aria-pressed="${t.urgent === f.urgent && t.important === f.important}"${e ? "" : " disabled"}>${l}</button>`).join("")}</div>
        <div class="dcv-fields">
          ${row("assignee", "Ответственные", teamIcons(t,true) || "Без ответственных", e)}
          ${row("due", "Срок", t.due_at ? `<span class="tt-d ${dl.cls}">${esc(new Date(t.due_at).toLocaleString("ru-RU", { day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit" }))}</span>` : "", e)}
          <div class="dcv-f ro"><div class="dcv-fl">Источник</div><div class="dcv-fv">${srcHtml}</div></div>
          ${t.stage_name || t.run_id ? `<div class="dcv-f ro"><div class="dcv-fl">Шаг шаблона</div><div class="dcv-fv">${t.step ? esc(t.step) : ""}${t.step && t.stage_name ? " · " : ""}${esc(t.stage_name || "")}</div></div>` : ""}
          ${Array.isArray(t.checklist) && t.checklist.length ? `<div class="tc-desc"><div class="dcv-fl" style="margin-bottom:4px">Чек-лист · ${t.checklist.filter((c) => c.done).length}/${t.checklist.length}</div><div class="tk-cl">${t.checklist.map((c, i) => `<label class="${c.done ? "done" : ""}"><input type="checkbox" data-cl="${i}"${c.done ? " checked" : ""}${e ? "" : " disabled"}><span>${esc(c.t)}</span></label>`).join("")}</div></div>` : ""}
          <div class="tc-desc"><div class="dcv-fl" style="margin-bottom:6px">Описание</div>${e ? `<textarea id="tdesc" rows="4" placeholder="Подробности, ссылки…">${esc(t.description)}</textarea>` : `<div class="dcv-fv" style="white-space:pre-wrap">${esc(t.description) || `<span class="muted">—</span>`}</div>`}</div>
        </div>
        <div class="dcv-contact"><label class="chk" style="font-weight:600"><input type="checkbox" data-complete${t.status === "done" ? " checked" : ""}${e ? "" : " disabled"}> ${t.status === "done" ? "Выполнена " + (t.done_at ? d(iso(new Date(t.done_at))) : "") : "Отметить выполненной"}</label></div>
        <section class="tdr-cm" aria-label="Комментарии"><div class="tdr-cm-h">Комментарии, отчёты и файлы${feed.length ? " · " + feed.length : ""}</div>
          <div class="tdr-feed" id="tfeed">${feed.map((c) => `<div class="dcv-note${c.n && c.n.via === "telegram" ? " tg" : ""}"><div class="dcv-note-h">${c.pid ? ava(c.pid) : ""}<b>${esc(c.who)}</b>${c.n && c.n.via === "telegram" ? `<span class="tg-b">Telegram</span>` : ""}<span class="muted">${new Date(c.at).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>${delB(c)}</div>${c.text ? `<div class="dcv-note-t">${esc(c.text)}</div>` : ""}${c.n && c.n.file_path ? `<button class="tn-file" data-nf="${c.n.id}" data-pt="1">📎 ${esc(c.n.file_name || "файл")}${c.n.file_size ? ` <span class="muted">· ${kb(c.n.file_size)}</span>` : ""}</button>` : ""}</div>`).join("") || `<div class="muted small tdr-none">Комментариев пока нет</div>`}</div></section>
      </div>
      <div class="tdr-composer"><div class="dcv-pill"><button class="dcv-clip" id="cfile" data-pt="1" title="Прикрепить файл" aria-label="Прикрепить файл">📎</button><textarea id="ctext" rows="1" placeholder="Комментарий или отчёт" maxlength="4000" aria-label="Комментарий"></textarea><button class="dcv-send" id="csend" data-pt="1" title="Отправить (Ctrl+Enter)" aria-label="Отправить">➤</button></div></div></div>`;
    wrap.firstElementChild.style.animation = "none";
    bind();
    if (draft) $("#ctext", wrap).value = draft;
    $(".tdr-body", wrap).scrollTop = top;
  };
  // после нового комментария — прокрутить шторку вниз, к нему
  const toEnd = () => { const b = $(".tdr-body", wrap); if (b) b.scrollTop = b.scrollHeight; };
  const edit = (rowEl) => {
    const key = rowEl.dataset.fk, box = rowEl.querySelector(".dcv-fv");
    if (box.querySelector("input,select")) return;
    if (key === "assignee") {
      return chooseTeam(eligible(t.project_id, members), taskIds(t), async ids => {
        if (!await save(assignment(ids))) return false;
        render();
      });
    }
    const html = `<div class="row" style="gap:6px;flex-wrap:nowrap"><input type="date" aria-label="Дата" value="${t.due_at ? dueDate(t) : ""}"><input type="time" aria-label="Время" value="${dueTime(t)}"></div>`;
    box.classList.remove("is-empty"); box.innerHTML = html;
    if (key === "due") {
      const [di, ti] = box.querySelectorAll("input"); di.focus();
      const commit = () => setTimeout(async () => { if (box.contains(document.activeElement)) return; const v = di.value ? new Date(`${di.value}T${ti.value || "18:00"}:00`).toISOString() : null; if (v !== t.due_at) await save({ due_at: v }); render(); }, 0);
      di.onblur = ti.onblur = commit; return;
    }
  };
  const bind = () => {
    $$("[data-close]", wrap).forEach((b) => (b.onclick = close));
    $$("[data-fk]", wrap).forEach((r) => { r.onclick = (e) => { if (e.target.closest("input,select")) return; edit(r); }; r.onkeydown = (e) => { if (e.key === "Enter" && e.target === r) edit(r); }; });
    $$("[data-q]", wrap).forEach((b) => (b.onclick = async () => { const f = COLS.find((c) => c[0] === b.dataset.q)[2]; if (await save({ ...f, priority: f.important ? "high" : "medium" })) render(); }));
    $("[data-complete]", wrap).onchange = async (e) => { const on = e.target.checked; if (!(await save({ status: on ? "done" : "todo", done_at: on ? new Date().toISOString() : null }))) e.target.checked = !on; render(); };
    $$("[data-cl]", wrap).forEach((cb) => (cb.onchange = async () => { const cl = t.checklist.map((c, i) => (i === +cb.dataset.cl ? { ...c, done: cb.checked } : c)); if (await save({ checklist: cl })) render(); }));
    const td = $("#tdesc", wrap);
    if (td) { const saved = t.description; td.onchange = async () => { const v = td.value; t.description = v; if (!(await save({ description: v }))) t.description = saved; else toast("Описание сохранено"); }; }
    const tt = $("[data-title]", wrap);
    const editTitle = (sp) => {
      const inp = document.createElement("input"); inp.className = "dcv-title-in"; inp.value = t.title; inp.maxLength = 300; inp.setAttribute("aria-label", "Название задачи"); sp.replaceWith(inp); inp.focus();
      inp.onkeydown = (ev) => { if (ev.key === "Enter") inp.blur(); if (ev.key === "Escape") { inp.onblur = null; render(); } };
      inp.onblur = async () => { const v = inp.value.trim(); if (v && v !== t.title) await save({ title: v }); render(); };
    };
    if (tt) { tt.onclick = (e) => editTitle(e.currentTarget); tt.onkeydown = (e) => { if (e.key === "Enter") editTitle(e.currentTarget); }; }
    const oo = $("[data-open-obj]", wrap); if (oo) oo.onclick = () => window.open(objHref(known.project || objOf(t.project_id)), "_blank", "noopener");
    const od = $("[data-open-deal]", wrap); if (od) od.onclick = () => { const dl = deals.find((x) => x.id === t.deal_id); window.open(location.origin + location.pathname + `#/deals/${dl.pipeline_id}`, "_blank", "noopener"); };
    // «Удалить задачу»: окно «Удалить?» открывается поверх шторки; пока оно открыто, кнопка не нажимается второй раз
    const tdl = $("[data-del]", wrap);
    if (tdl) tdl.onclick = async () => { tdl.disabled = true; const ok = await delRec({ table: "tasks", id: t.id, what: `задачу «${t.title}»`, files: notes.map((n) => n.file_path).filter(Boolean), done: close }); if (!ok && tdl.isConnected) tdl.disabled = false; };
    $$("[data-ndel]", wrap).forEach((b) => (b.onclick = async () => {
      const n = notes.find((x) => x.id === b.dataset.ndel); if (!n) return;
      const fileOnly = n.file_path && !n.text, both = n.file_path && n.text, fn = n.file_name || "файл";
      if (!(await confirmBox(fileOnly ? `Удалить файл «${fn}»?` : both ? `Удалить комментарий и файл «${fn}»?` : "Удалить комментарий?", "Удалить"))) return;
      const r = await sb.from("task_notes").delete().eq("id", n.id).select("id");
      if (r.error || !r.data || !r.data.length) return toast(r.error ? r.error.message : "Удалить комментарий может только автор или владелец", true);
      if (n.file_path) { try { await sb.storage.from("docs").remove([n.file_path]); } catch (er) { /* файл останется в хранилище — не страшно */ } }
      await loadNotes(); render(); toast(fileOnly ? "Файл удалён" : both ? "Комментарий и файл удалены" : "Комментарий удалён");
    }));
    $$("[data-cdel]", wrap).forEach((b) => (b.onclick = async () => {
      const i = +b.dataset.cdel, list = Array.isArray(t.comments) ? t.comments : [];
      if (!list[i] || !(await confirmBox("Удалить комментарий?", "Удалить"))) return;
      if (await save({ comments: list.filter((_, k) => k !== i) })) { render(); toast("Комментарий удалён"); }
    }));
    const ta = $("#ctext", wrap);
    const send = async () => {
      const text = ta.value.trim(); if (!text) return;
      const b = $("#csend", wrap); b.disabled = true;
      const r = await sb.from("task_notes").insert({ task_id: t.id, person_id: S.profile.person_id, text: text.slice(0, 4000), via: "app" });
      b.disabled = false;
      if (r.error) return toast(r.error.message, true);
      ta.value = ""; await loadNotes(); render(); toEnd(); $("#ctext", wrap).focus();
    };
    ta.oninput = () => { ta.style.height = "auto"; ta.style.height = Math.min(120, ta.scrollHeight) + "px"; };
    ta.onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send(); };
    $("#csend", wrap).onclick = send;
    $$("[data-nf]", wrap).forEach((b) => (b.onclick = () => { const n = notes.find((x) => x.id === b.dataset.nf); openFile(n.file_path, n.file_name); }));
    $("#cfile", wrap).onclick = () => {
      const i = document.createElement("input"); i.type = "file"; i.multiple = true;
      i.onchange = async () => {
        let ok = 0;
        for (const f of i.files) {
          try { const up = await putFile(`tasks/${t.id}`, f); check(await sb.from("task_notes").insert({ task_id: t.id, person_id: S.profile.person_id, text: "", file_path: up.path, file_name: up.name, file_size: up.size, via: "app" })); ok++; }
          catch (e) { toast(e.message, true); }
        }
        await loadNotes(); render(); toEnd(); if (ok) toast(ok > 1 ? `Прикреплено файлов: ${ok}` : "Файл прикреплён");
      };
      i.click();
    };
  };
  wrap.onclick = (e) => { if (e.target === wrap) close(); };
  render();
}

/** Раздел «Задачи». */
export async function tasksPage(main, view) {
  main.innerHTML = `<div class="tb-page" id="tb"></div>`;
  calHome();
  await taskBoard($("#tb", main), { title: "Задачи", view: view === "cal" || view === "matrix" ? view : "" });
}
