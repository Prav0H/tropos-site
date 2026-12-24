import { assignedTo, teamIcons } from "./assignees.js?v=42";
// Главная — рабочий стол. v27 — по макету «Рабочий стол» (knowledge/ui-rules.md): плитки на сетке 12 колонок
// с шириной и высотой (строка 56 px); что не влезло — прокрутка внутри плитки. Плитки показывают то, что требует
// внимания сегодня, фильтры — прямо в плитке: «Задачи» (сроки, мои / все, важность с выбором нескольких),
// «Внедрение» (объекты, где сегодня что-то нужно: встреча, просрочка, задачи, «назначить встречу»; этап — в шапке),
// «Проекты» (только проекты с задачами на сегодня, под проектом — задачи). «Настроить стол»: перетащить плитку,
// размер — за правый нижний угол (или стрелками), скрыть, «Добавить». Стол у каждого свой и хранится в базе
// (profiles.prefs.dash) — одинаковый на телефоне и компьютере; новому сотруднику — «Задачи», «Внедрение», «Проекты».
import { withProjectExtras, sb, S, autoAcceptActs, shortRead } from "./db.js?v=42";
import { esc, rub, d, $, $$, toast, zk } from "./ui.js?v=42";
import { today, iso, addDays, workdaysUntil } from "./calendar.js?v=42";
import { can, onlyOwn } from "./access.js?v=42";
import { taskCanvas, taskForm } from "./tasks.js?v=42";
import { planDates, leaves } from "./gpr.js?v=42";
import { avaDot } from "./people.js?v=42";
import { dnd } from "./drag.js?v=42";

const W = {
  today: { title: "Задачи", href: "#/tasks", w: 8, h: 6, see: () => can("tasks", "see") },
  projects: { title: "Внедрение", href: "#/impl", w: 4, h: 3, see: () => can("impl", "see") },
  dev: { title: "Проекты", href: "#/projects", w: 4, h: 3, see: () => can("projects", "see") },
  deals: { title: "Сделки", href: "#/deals", w: 4, h: 4, see: () => can("deals", "see") },
  finance: { title: "Финансы", href: "#/finance", w: 5, h: 4, see: () => can("finance", "watchAll") },
  docs: { title: "Документы", href: "#/contracts/invoices", w: 3, h: 4, see: () => can("docs", "see") || can("contracts", "see") },
  sales: { title: "План продаж", href: "#/analytics", w: 4, h: 3, see: () => can("analytics", "see") || can("contracts", "see") },
  requests: { title: "Запросы в ВС", href: "#/requests", w: 4, h: 3, see: () => can("requests", "see") },
  feed: { title: "Лента событий", href: "", w: 8, h: 3, see: () => can("deals", "see") || can("contracts", "see") },
};
const DEF = ["today", "projects", "dev"]; // стол нового сотрудника: «Задачи» 8×6, справа «Внедрение» и «Проекты» по 4×3
const OLD_DEF = [["today", 12], ["projects", 6], ["dev", 6]]; // так выглядел нетронутый стол до v27
const QK = ["q1", "q3", "q2", "q4"]; // порядок как в задачнике
const QN = { q1: "Срочно Важно", q3: "Срочно Неважно", q2: "Важно Несрочно", q4: "Неважно Несрочно" };
const QC = { q1: "var(--bad)", q3: "var(--warn)", q2: "var(--info)", q4: "#857f74" }; // те же цвета, что у столбцов задачника
const QO = { q1: 0, q3: 1, q2: 2, q4: 3 };
const DONE_ST = ["done", "archive", "cancelled"];
const quad = (t) => (t.urgent ? (t.important ? "q1" : "q3") : t.important ? "q2" : "q4");

const VIEW = () => ({ v: 27, tf: "all", tw: S.profile.role === "owner" ? "all" : "mine", imp: [], implF: "all", fin: "week" });
const lay0 = (id) => ({ id, w: W[id].w, h: W[id].h, on: DEF.includes(id) });
const fresh = () => ({ ...VIEW(), lay: [...DEF, ...Object.keys(W).filter((id) => !DEF.includes(id))].map(lay0) });
const clamp = (v, a, b, def) => Math.max(a, Math.min(b, Math.round(+v) || def));
// сохранённый стол: новые плитки добавить скрытыми, неизвестные убрать, ширина 3–12, высота 2–10
const norm = (s) => {
  if (!s.v) { // стол до v27: нетронутый стол нового сотрудника — сразу новый вид, иначе только добавить высоту
    const on = (s.lay || []).filter((l) => l && l.on);
    if (on.length === OLD_DEF.length && OLD_DEF.every(([id, w], i) => on[i].id === id && +on[i].w === w)) return fresh();
  }
  const lay = (s.lay || []).filter((l) => l && W[l.id]).map((l) => ({ id: l.id, w: clamp(l.w, 3, 12, W[l.id].w), h: clamp(l.h, 2, 10, W[l.id].h), on: !!l.on }));
  Object.keys(W).forEach((id) => { if (!lay.some((l) => l.id === id)) lay.push({ ...lay0(id), on: false }); });
  const v = VIEW();
  return { v: 27, lay,
    tf: ["all", "late", "today"].includes(s.tf) ? s.tf : v.tf,
    tw: ["mine", "all"].includes(s.tw) ? s.tw : s.scope === "mine" ? "mine" : s.scope === "team" ? "all" : v.tw,
    imp: Array.isArray(s.imp) ? s.imp.filter((k) => QK.includes(k)) : [],
    implF: typeof s.implF === "string" ? s.implF : "all",
    fin: ["day", "week", "month"].includes(s.fin) ? s.fin : v.fin };
};
let ST = null, PID = null, saveT = 0;
const OLD_KEY = () => "tr_dash_v1_" + (S.profile && S.profile.person_id); // до v24 стол хранился только на устройстве
const load = () => {
  const p = (S.profile.prefs || {}).dash;
  if (p && p.lay) return { st: norm(JSON.parse(JSON.stringify(p))), moved: !p.v };
  try { const o = JSON.parse(localStorage.getItem(OLD_KEY())); if (o && o.lay) return { st: norm(o), moved: true }; } catch (e) {}
  return { st: fresh(), moved: false };
};
// в базу — не чаще раза в 0,8 с (стол одинаковый на всех устройствах)
const save = () => {
  const snap = JSON.parse(JSON.stringify(ST));
  S.profile.prefs = { ...(S.profile.prefs || {}), dash: snap };
  clearTimeout(saveT);
  saveT = setTimeout(async () => { const r = await sb.rpc("set_my_prefs", { p: { dash: snap } }); if (r.error) toast("Стол не сохранён: " + r.error.message, true); }, 800);
};

const DAYS = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
const MON = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const MONN = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return n + " " + (m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c); };
const dueD = (t) => (t.due_at ? iso(new Date(t.due_at)) : null);
const hhmm = (s) => { const x = new Date(s); return x.getHours() || x.getMinutes() ? x.toTimeString().slice(0, 5) : ""; };
const dd5 = (s) => (s ? d(s).slice(0, 5) : "");
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
const col = (c) => (/^#[0-9a-f]{3,8}$/i.test(String(c || "")) ? c : "#9b968b"); // цвет из настроек — только как #rrggbb
const sv = (p, w = 16, sw = 2) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const IC = {
  plus: sv('<path d="M12 5v14M5 12h14"/>', 15, 2.2),
  check: sv('<path d="M20 6L9 17l-5-5"/>', 16, 2.4),
  sliders: sv('<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>', 16, 1.9),
  x: sv('<path d="M18 6L6 18M6 6l12 12"/>', 15),
  open: sv('<path d="M7 17L17 7M8 7h9v9"/>', 15),
  grip: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
  corner: sv('<path d="M20 11l-9 9M20 16l-4 4"/>', 16, 2),
  tick: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#141416" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>',
};

// D0 — уже загруженные данные: смена вида (фильтры, размер плиток) рисует из них, без новых запросов
export async function dashboard(main, D0) {
  if (!ST || PID !== S.profile.person_id) { const l = load(); ST = l.st; PID = S.profile.person_id; if (l.moved) save(); }
  // У скрытых плиток нет запросов. При добавлении плитки получаем её данные.
  const visible = ST.lay.filter((l) => l.on && W[l.id]?.see()).map((l) => l.id);
  const wants = (...names) => names.some((n) => visible.includes(n));
  const signature = [...visible].sort().join(",");
  const key = "home:" + today() + ":" + signature;
  const same = D0 && visible.every((id) => D0.visible.includes(id));
  const D = same ? D0 : await shortRead(key, async () => {
    // Только видимые плитки. При просроченном акте выполняем прежнюю проверку и заново читаем данные.
    if (!window.__mockDB) {
      const r = await sb.rpc("app_home", {p_widgets:visible, p_today:today()});
      const data = r.data;
      if (!r.error && data?.uid === S.user?.id && data?.rows?.length === 13 && !data.accept_due) {
        return { all:data.rows.map(rows => rows || []), visible, partial:false };
      }
    }
    // Только актам и истории договоров нужен результат ежедневной проверки.
    // Списки задач и объектов загружаются одновременно с ней.
    const actsReady = D0 ? Promise.resolve() : autoAcceptActs();
    let partial = false;
    const q = (needed, p) => !needed ? [] : p.then((r) => {
      if (r.error) { partial = true; return []; }
      return r.data || [];
    });
    const all = await Promise.all([
      q(wants("today", "projects", "dev", "deals"), sb.from("tasks").select("*").order("due_at", { ascending: true, nullsFirst: false })),
      q(wants("today", "deals", "feed"), sb.from("deals").select("id,title,stage_id,pipeline_id,responsible,amount,created_at")),
      q(wants("deals"), sb.from("stages").select("id,name,kind,color,pipeline_id")),
      q(wants("today", "projects", "dev"), wants("projects") ? withProjectExtras(sb.from("projects").select("id,name,kind,status,end_date,start_date,stage_id")) : sb.from("projects").select("id,name,kind,status")),
      q(wants("finance") && can("finance", "watchAll"), sb.from("fin_ops").select("date,type,amount,planned,comment,category_id")),
      q(wants("finance", "docs"), sb.from("invoices").select("number,amount,due_date,contract_id").in("status", ["issued", "overdue"])),
      actsReady.then(() => q(wants("docs"), sb.from("acts").select("number,amount,deadline,status,contract_id").in("status", ["sent", "accepted_default"]))),
      q(wants("requests"), sb.from("vs_requests").select("summary,blocking,promised_date,status,module").in("status", ["sent", "work"])),
      q(wants("docs", "sales", "feed"), sb.from("contracts").select("id,number,status,client_id,total,date")),
      q(wants("docs", "sales"), sb.from("clients").select("id,kind,name")),
      q(wants("feed"), sb.from("deal_events").select("at,deal_id,user_name,text").order("at", { ascending: false }).limit(30)),
      actsReady.then(() => q(wants("feed"), sb.from("contract_events").select("at,contract_id,user_name,text").order("at", { ascending: false }).limit(30))),
      q(wants("projects"), sb.from("meetings").select("id,start_at,end_at,project_id,title,note,status").eq("status", "planned").gte("end_at", new Date().toISOString()).order("start_at")),
    ]);
    return { all, visible, partial };
  });
  const [tasks, deals, stages, projects, ops, invs, acts, reqs, cs, cls, dev, cev, meets] = D.all;
  const me = S.profile.person_id, t0 = today(), t1 = addDays(t0, 1), now = new Date();
  const re = () => dashboard(main); // данные изменились — загрузить заново
  const redraw = () => dashboard(main, D); // изменился только вид
  const editing = main.dataset.dashEdit === "1";
  const M = can("dashboard", "money");
  const P = Object.fromEntries(projects.map((p) => [p.id, p])), DL = Object.fromEntries(deals.map((x) => [x.id, x]));
  const seg = (key, cur, opts, label) => `<div class="seg sm" role="group" aria-label="${label}">${opts.map(([k, l]) => `<button data-${key}="${k}" class="${cur === k ? "on" : ""}" aria-pressed="${cur === k}">${l}</button>`).join("")}</div>`;

  /* ---------- задачи ---------- */
  const lateT = (t) => t.status !== "done" && !!dueD(t) && dueD(t) < t0;
  const byDue = (a, b) => String(a.due_at || "9999").localeCompare(String(b.due_at || "9999")) || QO[quad(a)] - QO[quad(b)];
  // В проекте база уже отобрала задачи по правам участника.
  const scopeT = (t) => !!t.project_id || !onlyOwn("tasks") || assignedTo(t,me);
  const mineOnly = onlyOwn("tasks") && !S.memberships.some(m => m.perms?.tasks_all);
  const SRCN = { deal: "Продажи", client: "Внедрение", dev: "Проекты" };
  const srcOf = (t) => (t.deal_id ? "deal" : t.project_id ? ((P[t.project_id] || {}).kind === "dev" ? "dev" : "client") : "none");
  const subOf = (t) => { const s = srcOf(t); if (s === "none") return "Без привязки"; const n = s === "deal" ? (DL[t.deal_id] || {}).title : (P[t.project_id] || {}).name; return (n ? n + " · " : "") + SRCN[s]; };
  const when = (t) => { const x = dueD(t); if (!x) return "без срока"; if (x < t0) return `просрочено ${daysBetween(x, t0)} дн.`; if (x === t0) return hhmm(t.due_at) || "сегодня"; if (x === t1) return "завтра"; return dd5(x); };
  const wTasks = () => {
    const tw = mineOnly ? "mine" : ST.tw;
    const base = tasks.filter((t) => (tw === "all" || assignedTo(t,me)) && (!ST.imp.length || ST.imp.includes(quad(t))));
    const open = base.filter((t) => t.status !== "done" && (ST.tf === "all" || (ST.tf === "late" ? lateT(t) : dueD(t) === t0))).sort(byDue);
    // выполненные сегодня остаются в списке зачёркнутыми
    const done = ST.tf === "late" ? [] : base.filter((t) => t.status === "done" && t.done_at && iso(new Date(t.done_at)) === t0).sort((a, b) => String(a.done_at).localeCompare(String(b.done_at)));
    const row = (t) => { const dn = t.status === "done", lt = lateT(t), k = quad(t);
      return `<div class="dt-row${dn ? " done" : ""}" data-task="${t.id}">
        <button class="dt-ck${lt ? " late" : ""}" data-tdone="${t.id}" aria-pressed="${dn}" aria-label="${dn ? "Вернуть задачу" : "Выполнить задачу"}: ${esc(t.title)}"><span>${dn ? IC.tick : ""}</span></button>
        <div class="dt-m"><span class="dt-t"><i style="background:${QC[k]}" role="img" aria-label="${QN[k]}" title="${QN[k]}"></i><span>${esc(t.title)}</span></span><span class="dt-s">${esc(subOf(t))}</span></div>
        <span class="dt-d${lt ? " late" : ""}">${esc(dn ? "выполнено" : when(t))}</span>${teamIcons(t)}</div>`; };
    return { n: open.length,
      tools: can("tasks", "create") ? `<button class="dw-ic" data-tadd aria-label="Новая задача" title="Новая задача">${IC.plus}</button>` : "",
      body: `<div class="dt-f">${seg("tf", ST.tf, [["all", "Все сроки"], ["late", "Просроченные"], ["today", "Сегодня"]], "Срок")}
        ${mineOnly ? "" : seg("tw", tw, [["mine", "Мои"], ["all", "Все"]], "Ответственный")}
        <div class="dt-imp" role="group" aria-label="Важность">${QK.map((k) => `<button class="dt-chip" data-imp="${k}" aria-pressed="${ST.imp.includes(k)}"><i style="background:${QC[k]}"></i>${QN[k]}</button>`).join("")}${ST.imp.length ? `<button class="dt-reset" data-impreset>Сбросить</button>` : ""}</div></div>
        ${open.length + done.length ? open.map(row).join("") + done.map(row).join("") : `<div class="dw-empty">${ST.tf === "late" ? "Просроченных задач нет" : ST.tf === "today" ? "На сегодня задач нет" : "Задач нет"}</div>`}` };
  };

  /* ---------- внедрение: где сегодня что-то нужно ---------- */
  const meetOf = {};
  meets.forEach((m) => { if (m.project_id && (!meetOf[m.project_id] || m.start_at < meetOf[m.project_id].start_at)) meetOf[m.project_id] = m; });
  const stOfP = (p) => S.implStages.find((s) => s.id === p.stage_id) || S.implStages[0] || null;
  const implAll = () => projects.filter((p) => p.kind === "client" && !DONE_ST.includes(p.status)).map((p) => {
    const ts = tasks.filter((t) => t.project_id === p.id && t.status !== "done" && scopeT(t)).sort(byDue);
    const over = ts.filter(lateT), tod = ts.filter((t) => dueD(t) === t0);
    const m = meetOf[p.id], md = m ? iso(new Date(m.start_at)) : null, soon = !!md && md <= t1;
    // работы графика: план закончился, а галочки нет; и что идёт сейчас
    let gl = 0, glT = "", cur = "";
    if (p.gpr && (p.gpr.stages || []).length) {
      try { const PD = planDates(p.gpr, p.start_date || t0); leaves(p.gpr).forEach((l) => { const r = PD[l.x.id]; if (!r || l.x.done) return; if (r.e < t0) { const n = daysBetween(r.e, t0); if (n > gl) { gl = n; glT = l.x.title; } } else if (!cur && r.s <= t0) cur = l.x.title; }); } catch (e) {}
    }
    const lateN = Math.max(over.length ? daysBetween(dueD(over[0]), t0) : 0, gl);
    const st = stOfP(p), ask = !!(st && st.ask_meeting) && !m;
    const rank = soon && md <= t0 ? 0 : lateN ? 1 : soon ? 2 : tod.length ? 3 : ask ? 4 : -1;
    if (rank < 0) return null;
    const r1 = rank === 0 ? [`встреча ${hhmm(m.start_at)}`.trim(), "ink"] : rank === 1 ? [`просрочено ${lateN} дн.`, "late"] : rank === 2 ? [`встреча завтра ${hhmm(m.start_at)}`.trim(), "ink"] : rank === 3 ? ["сегодня", ""] : ["назначить встречу", "gold"];
    const sub = (soon && m.note) || (over[0] || tod[0] || {}).title || glT || cur || "";
    return { p, st, rank, r1, sub, key: rank === 0 || rank === 2 ? m.start_at : rank === 1 ? String(1e6 - lateN).padStart(7, "0") : "" };
  }).filter(Boolean).sort((a, b) => a.rank - b.rank || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const wImpl = () => {
    const all = implAll(), f = S.implStages.some((s) => s.id === ST.implF) ? ST.implF : "all";
    const list = f === "all" ? all : all.filter((x) => x.st && x.st.id === f), cnt = (id) => all.filter((x) => x.st && x.st.id === id).length;
    return { n: list.length,
      tools: !S.implStages.length ? "" : `<select class="dw-sel" data-implf aria-label="Этап внедрения"><option value="all">Все этапы · ${all.length}</option>${S.implStages.map((s) => `<option value="${s.id}"${s.id === f ? " selected" : ""}>${esc(s.name)} · ${cnt(s.id)}</option>`).join("")}</select>`,
      body: list.length ? list.map((x) => `<a class="dl" href="#/impl/${x.p.id}"><span class="dl-1"><b>${esc(x.p.name)}</b><span class="dl-r ${x.r1[1]}">${esc(x.r1[0])}</span></span>
        <span class="dl-2"><span class="dl-s">${esc(x.sub)}</span>${x.st ? `<span class="dl-pill st" style="--pc:${col(x.st.color)}">${esc(x.st.name)}</span>` : ""}</span></a>`).join("")
        : `<div class="dw-empty">${f === "all" ? "Сегодня по внедрению ничего не горит" : "На этом этапе сегодня ничего"}</div>` };
  };

  /* ---------- проекты: только с задачами на сегодня ---------- */
  const wDev = () => {
    const list = projects.filter((p) => p.kind === "dev" && !DONE_ST.includes(p.status))
      .map((p) => ({ p, ts: tasks.filter((t) => t.project_id === p.id && t.status !== "done" && scopeT(t) && dueD(t) && dueD(t) <= t0).sort(byDue) }))
      .filter((x) => x.ts.length).sort((a, b) => b.ts.filter(lateT).length - a.ts.filter(lateT).length || b.ts.length - a.ts.length);
    return { n: list.length, body: list.length ? list.map(({ p, ts }) => `<div class="dp"><div class="dp-h"><a href="#/projects/${p.id}">${esc(p.name)}</a><span class="${ts.some(lateT) ? "late" : ""}">${plural(ts.length, "задача", "задачи", "задач")} на сегодня</span></div>
        ${ts.map((t) => { const c = lateT(t) ? "late" : hhmm(t.due_at) ? "time" : ""; return `<div class="dp-t" data-task="${t.id}" role="button" tabindex="0"><i class="${c}"></i><span>${esc(t.title)}</span><b class="${c}">${esc(when(t))}</b></div>`; }).join("")}</div>`).join("")
      : `<div class="dw-empty">Задач на сегодня по проектам нет</div>` };
  };

  /* ---------- сделки ---------- */
  const stOf = (id) => stages.find((s) => s.id === id) || {};
  const wDeals = () => {
    const mine = onlyOwn("deals") ? deals.filter((x) => x.responsible === me) : deals;
    const list = mine.filter((x) => stOf(x.stage_id).kind === "open").map((x) => {
      const ts = tasks.filter((t) => t.deal_id === x.id && t.status !== "done" && scopeT(t));
      return { x, r: ts.some(lateT) ? 0 : ts.some((t) => dueD(t) === t0) ? 1 : !ts.length ? 2 : 3 };
    }).sort((a, b) => a.r - b.r || String(b.x.created_at).localeCompare(String(a.x.created_at)));
    const PILL = [["просрочено", "red"], ["задача сегодня", "gold"], ["без задач", "amber"]];
    return { n: list.filter((o) => o.r < 3).length, body: list.length ? list.map(({ x, r }) => `<a class="dl" href="#/deals/${x.pipeline_id}"><span class="dl-1"><b>${esc(x.title)}</b>${M && Number(x.amount) ? `<span class="dl-r ink">${rub(x.amount)}</span>` : ""}</span>
        <span class="dl-2"><i class="dl-dot" style="background:${col(stOf(x.stage_id).color)}"></i><span class="dl-s">${esc(stOf(x.stage_id).name || "")}</span>${PILL[r] ? `<span class="dl-pill ${PILL[r][1]}">${PILL[r][0]}</span>` : ""}</span></a>`).join("")
      : `<div class="dw-empty">Открытых сделок нет</div>` };
  };

  /* ---------- финансы ---------- */
  const wFin = () => {
    const [a, b] = ST.fin === "day" ? [t0, t0] : ST.fin === "week" ? [t0, addDays(t0, 6)] : [t0.slice(0, 8) + "01", iso(new Date(+t0.slice(0, 4), +t0.slice(5, 7), 0))];
    const inP = (x) => x >= a && x <= b, sum = (f) => ops.filter(f).reduce((s, o) => s + Number(o.amount), 0);
    const fIn = sum((o) => !o.planned && o.type === "in" && inP(o.date)), fOut = sum((o) => !o.planned && o.type === "out" && inP(o.date));
    const invP = invs.filter((i) => inP(i.due_date && i.due_date >= t0 ? i.due_date : t0)).reduce((s, i) => s + Number(i.amount), 0);
    const pIn = sum((o) => o.planned && o.type === "in" && inP(o.date < t0 ? t0 : o.date)) + invP, pOut = sum((o) => o.planned && o.type === "out" && inP(o.date < t0 ? t0 : o.date));
    const near = [...ops.filter((o) => o.planned && o.date <= b).map((o) => ({ date: o.date < t0 ? t0 : o.date, amt: o.type === "in" ? +o.amount : -o.amount, label: o.comment || "плановая операция" })),
      ...invs.map((i) => ({ date: !i.due_date || i.due_date < t0 ? t0 : i.due_date, amt: +i.amount, label: "Счёт № " + i.number }))].filter((x) => x.date <= b).sort((x, y) => x.date.localeCompare(y.date)).slice(0, 6);
    const card = (l, v, p, cls) => `<div><span>${l}</span><b class="${cls || ""}">${rub(v)}</b>${p == null ? "" : `<span class="df-bar"><i style="width:${p ? Math.min(100, Math.round((v / p) * 100)) : v ? 100 : 0}%"></i></span><small>план ${rub(p)}</small>`}</div>`;
    return { body: `<div class="df">${seg("fin", ST.fin, [["day", "День"], ["week", "Неделя"], ["month", "Месяц"]], "Период")}
      <div class="df-c">${card("Поступления", fIn, pIn)}${card("Расходы", fOut, pOut)}${card("Итог", fIn - fOut, null, fIn - fOut < 0 ? "neg" : "")}</div>
      <span class="df-t">Ближайшие платежи</span>
      <div>${near.length ? near.map((x) => `<div class="df-p"><time>${dd5(x.date)}</time><span>${esc(x.label)}</span><b class="${x.amt > 0 ? "pos" : ""}">${x.amt < 0 ? "−" : "+"}${rub(Math.abs(x.amt))}</b></div>`).join("") : `<div class="dw-empty">Плановых платежей нет</div>`}</div></div>` };
  };

  /* ---------- документы, план продаж, запросы, лента ---------- */
  const cname = (cid) => { const c = cs.find((x) => x.id === cid), cl = c && cls.find((x) => x.id === c.client_id); return cl ? (cl.kind === "ИП" ? "ИП " : cl.kind + " ") + cl.name : ""; };
  const wDocs = () => {
    const soon = (a) => a.deadline && workdaysUntil(a.deadline) <= 2;
    const rows = [
      ...invs.map((i) => { const ov = i.due_date && i.due_date < t0; return { k: ov ? 0 : 2, dt: i.due_date || "9", href: `#/contracts/${i.contract_id}`, t: `Счёт № ${i.number}`, amt: i.amount, sub: cname(i.contract_id), pill: ov ? [`просрочен ${daysBetween(i.due_date, t0)} дн.`, "red"] : [i.due_date ? `оплата до ${dd5(i.due_date)}` : "к оплате", ""] }; }),
      ...acts.map((a) => ({ k: a.status === "accepted_default" || soon(a) ? 1 : 3, dt: a.deadline || "9", href: `#/contracts/${a.contract_id}`, t: `Акт № ${a.number}`, amt: a.amount, sub: cname(a.contract_id),
        pill: a.status === "accepted_default" ? ["принят — подпишите", "amber"] : [a.deadline ? `приёмка до ${dd5(a.deadline)}` : "на приёмке", soon(a) ? "amber" : ""] })),
    ].sort((x, y) => x.k - y.k || String(x.dt).localeCompare(String(y.dt)));
    return { n: rows.length, body: rows.length ? rows.map((r) => `<a class="dl" href="${r.href}"><span class="dl-1"><b>${esc(r.t)}</b>${M && Number(r.amt) ? `<span class="dl-r ink">${rub(r.amt)}</span>` : ""}</span>
        <span class="dl-2"><span class="dl-s">${esc(r.sub)}</span><span class="dl-pill ${r.pill[1]}">${esc(r.pill[0])}</span></span></a>`).join("") : `<div class="dw-empty">Ничего не ждёт</div>` };
  };
  const wSales = () => {
    const o = S.settings.options || {}, pn = Number(o.plan_contracts) || 2, ps = Number(o.plan_amount) || 100000, mk = t0.slice(0, 7);
    const mc = cs.filter((c) => !["draft", "terminated"].includes(c.status) && String(c.date).slice(0, 7) === mk).sort((x, y) => String(x.date).localeCompare(String(y.date)));
    const sum = mc.reduce((s, c) => s + +c.total, 0), pct = Math.round(M ? (sum / ps) * 100 : (mc.length / pn) * 100);
    const who = (c) => { const cl = cls.find((x) => x.id === c.client_id); return cl ? cl.name : "Договор № " + c.number; };
    return { body: `<div class="ds">${M ? `<div class="ds-1"><b>${rub(sum)}</b><span>план ${rub(ps)}</span></div>` : `<div class="ds-1"><b>${mc.length} из ${pn}</b><span>договоров</span></div>`}
      <span class="ds-bar"><i style="width:${Math.min(100, pct)}%"></i></span><span class="ds-2">${MONN[now.getMonth()]} · ${plural(mc.length, "договор", "договора", "договоров")}${M ? ` из ${pn}` : ""} · ${pct}%</span></div>
      ${mc.map((c) => `<a class="dl" href="#/contracts/${c.id}"><span class="dl-1"><b>${esc(who(c))}</b>${M ? `<span class="dl-r ink">${rub(c.total)}</span>` : ""}</span><span class="dl-2"><span class="dl-s">Договор № ${esc(c.number)} от ${dd5(c.date)}</span></span></a>`).join("")}` };
  };
  const wReq = () => {
    const list = reqs.slice().sort((a, b) => (b.blocking - a.blocking) || String(a.promised_date || "9").localeCompare(String(b.promised_date || "9")));
    return { n: list.length, body: list.length ? list.map((r) => { const ov = r.promised_date && r.promised_date < t0;
      const pill = ov ? [`просрочен ${daysBetween(r.promised_date, t0)} дн.`, "red"] : r.blocking ? ["блокирует", "amber"] : r.status === "work" ? ["в работе", "gold"] : ["отправлен", ""];
      return `<a class="dl" href="#/requests"><span class="dl-1"><b>${esc(r.summary)}</b>${r.promised_date && !ov ? `<span class="dl-r">к ${dd5(r.promised_date)}</span>` : ""}</span><span class="dl-2"><span class="dl-s">${esc(r.module || "без модуля")}</span><span class="dl-pill ${pill[1]}">${pill[0]}</span></span></a>`; }).join("")
      : `<div class="dw-empty">Открытых запросов нет</div>` };
  };
  const wFeed = () => {
    const ev = [...dev.map((e) => { const dl = DL[e.deal_id]; return { at: e.at, who: e.user_name, text: e.text, href: dl ? `#/deals/${dl.pipeline_id}` : "", where: dl ? dl.title + " · Продажи" : "" }; }),
      ...cev.filter((e) => cs.some((c) => c.id === e.contract_id)).map((e) => ({ at: e.at, who: e.user_name, text: e.text, href: `#/contracts/${e.contract_id}`, where: "Договор № " + ((cs.find((c) => c.id === e.contract_id) || {}).number || "") }))]
      .sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 15);
    const at = (s) => { const x = new Date(s), dd = iso(x); return dd === t0 ? x.toTimeString().slice(0, 5) : dd === addDays(t0, -1) ? "вчера" : dd5(dd); };
    return { body: ev.length ? ev.map((e) => { const tag = e.href ? `a href="${e.href}"` : "div";
      return `<${tag} class="dl"><span class="dl-1"><b class="n">${esc(e.who || "Система")}: ${esc(e.text)}</b><span class="dl-r">${at(e.at)}</span></span>${e.where ? `<span class="dl-2"><span class="dl-s">${esc(e.where)}</span></span>` : ""}</${e.href ? "a" : "div"}>`; }).join("")
      : `<div class="dw-empty">Событий пока нет</div>` };
  };
  const R = { today: wTasks, projects: wImpl, dev: wDev, deals: wDeals, finance: wFin, docs: wDocs, sales: wSales, requests: wReq, feed: wFeed };

  /* ---------- раскладка ---------- */
  const keep = {}; // прокрутка внутри плиток переживает перерисовку
  $$(".dw[data-w]", main).forEach((el) => { const b = $(".dw-b", el); if (b) keep[el.dataset.w] = b.scrollTop; });
  const vis = ST.lay.filter((l) => l.on && W[l.id] && W[l.id].see());
  const shelf = ST.lay.filter((l) => !l.on && W[l.id] && W[l.id].see());
  const rzLabel = (w, l) => `Размер плитки «${w.title}»: ${l.w} × ${l.h}. Тяните за угол или нажимайте стрелки`;
  main.innerHTML = `<div class="dsh-h"><div class="dsh-t"><h1>Рабочий стол</h1><span>${DAYS[now.getDay()]}, ${now.getDate()} ${MON[now.getMonth()]}</span></div>
      ${editing ? `<div class="dsh-ed">${shelf.length ? `<span class="dsh-al">Добавить:</span>${shelf.map((l) => `<button class="dsh-add" data-show="${l.id}">${IC.plus}${W[l.id].title}</button>`).join("")}` : ""}<button class="btn primary" data-edit>${IC.check}Готово</button></div>`
        : `<button class="btn" data-edit>${IC.sliders}Настроить стол</button>`}</div>
    <div class="dg${editing ? " edit" : ""}">${vis.map((l) => { const w = W[l.id], r = R[l.id]();
      return `<section class="dw" data-w="${l.id}" style="--w:${l.w};--wm:${l.w >= 7 ? 12 : 6};--h:${l.h}" aria-label="${w.title}">
        <div class="dw-h">${editing ? `<span class="dw-g" aria-hidden="true">${IC.grip}</span>` : ""}<h2>${w.title}</h2>${r.n ? `<span class="dw-n">${r.n}</span>` : ""}<span class="dw-sp"></span>
          ${editing ? `<span class="dw-sz" data-sz>${l.w} × ${l.h}</span><button class="dw-ic" data-hide="${l.id}" aria-label="Скрыть плитку «${w.title}»" title="Скрыть">${IC.x}</button>`
            : `${r.tools || ""}${w.href ? `<a class="dw-ic" href="${w.href}" aria-label="Открыть раздел «${w.title}»" title="Открыть раздел">${IC.open}</a>` : ""}`}</div>
        <div class="dw-b">${r.body}</div>
        ${editing ? `<button class="dw-rz" data-rz data-nodrag aria-label="${rzLabel(w, l)}" title="Размер: тяните за угол">${IC.corner}</button>` : ""}</section>`; }).join("")}</div>
    ${!vis.length && !editing ? `<div class="note">Стол пуст. Плитки добавляются в «Настроить стол».</div>` : ""}`;
  $$(".dw[data-w]", main).forEach((el) => { const b = $(".dw-b", el); if (b && keep[el.dataset.w]) b.scrollTop = keep[el.dataset.w]; });

  /* ---------- события ---------- */
  const set = (fn) => { fn(); save(); redraw(); };
  $$("[data-edit]", main).forEach((b) => (b.onclick = () => { main.dataset.dashEdit = editing ? "" : "1"; redraw(); }));
  if (editing) {
    $$("[data-hide]", main).forEach((b) => (b.onclick = () => set(() => (ST.lay.find((x) => x.id === b.dataset.hide).on = false))));
    $$("[data-show]", main).forEach((b) => (b.onclick = () => set(() => { const l = ST.lay.find((x) => x.id === b.dataset.show); l.on = true; ST.lay = [...ST.lay.filter((x) => x !== l), l]; })));
    // порядок: перетащить плитку (мышью или долгим нажатием)
    dnd($(".dg", main), { item: ".dw", zone: ".dg", sort: true, grid: true, ignore: "button,a,input,select,textarea,label,[data-nodrag]",
      onDrop: (el, zone, before) => set(() => {
        const item = ST.lay.splice(ST.lay.findIndex((x) => x.id === el.dataset.w), 1)[0];
        const b = before ? ST.lay.findIndex((x) => x.id === before.dataset.w) : -1;
        ST.lay.splice(b < 0 ? ST.lay.length : b, 0, item);
      }) });
    // размер: тянуть правый нижний угол (ширина 3–12 колонок, высота 2–10 строк) или стрелки на уголке
    $$("[data-rz]", main).forEach((h) => {
      const el = h.closest(".dw"), l = ST.lay.find((x) => x.id === el.dataset.w), lab = $("[data-sz]", el);
      const apply = (w, hh) => {
        w = Math.max(3, Math.min(12, w)); hh = Math.max(2, Math.min(10, hh));
        if (w === l.w && hh === l.h) return false;
        l.w = w; l.h = hh; el.style.setProperty("--w", w); el.style.setProperty("--wm", w >= 7 ? 12 : 6); el.style.setProperty("--h", hh);
        if (lab) lab.textContent = `${w} × ${hh}`; h.setAttribute("aria-label", rzLabel(W[l.id], l));
        return true;
      };
      h.onpointerdown = (e) => {
        if (e.button > 0) return;
        e.preventDefault(); e.stopPropagation();
        const grid = el.parentElement, cs2 = getComputedStyle(grid), gap = parseFloat(cs2.columnGap) || 16, rg = parseFloat(cs2.rowGap) || 16, k = zk();
        const colW = (grid.clientWidth - gap * 11) / 12 + gap, rowH = (parseFloat(cs2.gridAutoRows) || 56) + rg, x0 = e.clientX, y0 = e.clientY, w0 = l.w, h0 = l.h;
        try { h.setPointerCapture(e.pointerId); } catch (er) {}
        document.body.classList.add("dash-rz");
        const mv = (ev) => apply(w0 + Math.round((ev.clientX - x0) / k / colW), h0 + Math.round((ev.clientY - y0) / k / rowH));
        const up = () => { h.removeEventListener("pointermove", mv); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up); document.body.classList.remove("dash-rz"); save(); };
        h.addEventListener("pointermove", mv); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
      };
      h.onkeydown = (e) => {
        const dd = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
        if (!dd) return;
        e.preventDefault(); e.stopPropagation();
        if (apply(l.w + dd[0], l.h + dd[1])) save();
      };
    });
    return;
  }
  $$("[data-tf]", main).forEach((b) => (b.onclick = () => set(() => (ST.tf = b.dataset.tf))));
  $$("[data-tw]", main).forEach((b) => (b.onclick = () => set(() => (ST.tw = b.dataset.tw))));
  $$("[data-imp]", main).forEach((b) => (b.onclick = () => set(() => { const k = b.dataset.imp; ST.imp = ST.imp.includes(k) ? ST.imp.filter((x) => x !== k) : [...ST.imp, k]; })));
  const ir = $("[data-impreset]", main); if (ir) ir.onclick = () => set(() => (ST.imp = []));
  const isel = $("[data-implf]", main); if (isel) isel.onchange = () => set(() => (ST.implF = isel.value));
  $$("[data-fin]", main).forEach((b) => (b.onclick = () => set(() => (ST.fin = b.dataset.fin))));
  const ta = $("[data-tadd]", main); if (ta) ta.onclick = () => taskForm({ assignee: me, urgent: true, important: true, due_at: new Date(`${t0}T18:00:00`).toISOString() }, re, {});
  // кружок: выполнить / вернуть — сразу на экране, потом в базу (следующий шаг шаблона подтянется перезагрузкой)
  $$("[data-tdone]", main).forEach((b) => (b.onclick = async (e) => {
    e.stopPropagation();
    const t = tasks.find((x) => x.id === b.dataset.tdone); if (!t) return;
    const done = t.status !== "done", prev = { status: t.status, done_at: t.done_at };
    t.status = done ? "done" : "todo"; t.done_at = done ? new Date().toISOString() : null; redraw();
    const r = await sb.from("tasks").update({ status: t.status, done_at: t.done_at }).eq("id", t.id);
    if (r.error) { Object.assign(t, prev); toast(r.error.message, true); return redraw(); }
    if (done) toast("Задача выполнена");
    re();
  }));
  const openTask = (id) => { const t = tasks.find((x) => x.id === id); if (t) taskCanvas(t, re, { deals }); };
  $$("[data-task]", main).forEach((el) => {
    el.onclick = (e) => { if (e.target.closest("button,a")) return; openTask(el.dataset.task); };
    el.onkeydown = (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === el) { e.preventDefault(); openTask(el.dataset.task); } };
  });
}
