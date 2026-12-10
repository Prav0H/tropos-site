// Главная — рабочий стол по прототипу «Включи систему»: виджеты на сетке 12 колонок,
// главный — «Задачи» (период день / неделя / даты, «Срочные», вкладки по источнику, мои / команда);
// списки сделок и проектов — верх по срочным и сегодняшним задачам, однословные фильтры, «Ещё / Свернуть»;
// финансы план / факт за день / неделю / месяц; лента событий. «Настроить стол»: перетаскивание (мышью и долгим нажатием),
// ширина — за правый край плитки, убрать, добавить. v24: стол у каждого свой и хранится в базе (profiles.prefs.dash) —
// одинаковый на телефоне и компьютере; готовых видов нет; новому сотруднику — «Задачи», «Внедрение», «Проекты».
import { sb, S, check, personName, autoAcceptActs } from "./db.js?v=24.3";
import { esc, rub, d, $, $$, toast } from "./ui.js?v=24.3";
import { today, iso, addDays, workdaysUntil } from "./calendar.js?v=24.3";
import { can, onlyOwn } from "./access.js?v=24.3";
import { taskCanvas, taskForm } from "./tasks.js?v=24.3";
import { gprSummary } from "./gpr.js?v=24.3";
import { ava } from "./people.js?v=24.3";
import { dnd } from "./drag.js?v=24.3";

const W = {
  today: { title: "Задачи", desc: "Из сделок, внедрения и проектов", href: "#/tasks", w: 8, see: () => can("tasks", "see") },
  deals: { title: "Сделки", desc: "С задачами, без задач, просроченные", href: "#/deals", w: 4, see: () => can("deals", "see") },
  projects: { title: "Внедрение", desc: "Сроки и просрочка по клиентам", href: "#/impl", w: 6, see: () => can("impl", "see") },
  dev: { title: "Проекты", desc: "Сроки и задачи внутренних проектов", href: "#/projects", w: 6, see: () => can("projects", "see") },
  finance: { title: "Финансы", desc: "План и факт: день, неделя, месяц", href: "#/finance", w: 8, see: () => can("finance", "watchAll") },
  docs: { title: "Документы", desc: "Счета к оплате и акты на приёмке", href: "#/contracts/invoices", w: 4, see: () => can("docs", "see") || can("contracts", "see") },
  sales: { title: "План продаж", desc: "Договоры и сумма за месяц", href: "#/analytics", w: 4, see: () => can("analytics", "see") || can("contracts", "see") },
  requests: { title: "Запросы в ВС", desc: "Открытые и просроченные", href: "#/requests", w: 4, see: () => can("requests", "see") },
  feed: { title: "Лента событий", desc: "Что произошло в компании", href: "", w: 8, see: () => can("deals", "see") || can("contracts", "see") },
};
const DEF = [["today", 12], ["projects", 6], ["dev", 6]]; // стол нового сотрудника
const VIEW = () => ({ period: "day", from: today(), to: addDays(today(), 7), urgent: false, src: "all", scope: S.profile.role === "owner" ? "team" : "mine", f: { deals: "today", projects: "today", dev: "today" }, open: {}, fin: "week" });
const ix = (id) => { const i = DEF.findIndex((x) => x[0] === id); return i < 0 ? 99 : i; };
const fresh = () => ({ ...VIEW(), lay: Object.keys(W).map((id) => { const o = DEF.find((x) => x[0] === id); return { id, w: o ? o[1] : W[id].w, on: !!o }; }).sort((a, b) => ix(a.id) - ix(b.id)) });
// сохранённый стол: новые плитки добавить выключенными, неизвестные убрать, ширина 3–12
const norm = (s) => {
  const lay = (s.lay || []).filter((l) => l && W[l.id]).map((l) => ({ id: l.id, w: Math.max(3, Math.min(12, Math.round(+l.w) || W[l.id].w)), on: !!l.on }));
  Object.keys(W).forEach((id) => { if (!lay.some((l) => l.id === id)) lay.push({ id, w: W[id].w, on: false }); });
  const v = VIEW(), out = { ...v, ...s, lay, f: { ...v.f, ...(s.f || {}) }, open: s.open || {} };
  delete out.preset; return out;
};
let ST = null, PID = null, saveT = 0;
const OLD_KEY = () => "tr_dash_v1_" + (S.profile && S.profile.person_id); // до v24 стол хранился только на устройстве
const load = () => {
  const p = (S.profile.prefs || {}).dash;
  if (p && p.lay) return { st: norm(JSON.parse(JSON.stringify(p))), moved: false };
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
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return n + " " + (m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c); };
const dueD = (t) => (t.due_at ? iso(new Date(t.due_at)) : null);
const hhmm = (t) => { const x = new Date(t.due_at); return x.getHours() || x.getMinutes() ? x.toTimeString().slice(0, 5) : ""; };

// D0 — уже загруженные данные: смена вида (период, вкладки, ширина виджетов) рисует из них, без новых запросов
export async function dashboard(main, D0) {
  if (!ST || PID !== S.profile.person_id) { const l = load(); ST = l.st; PID = S.profile.person_id; if (l.moved) save(); }
  if (!D0) await autoAcceptActs();
  const q = (p) => p.then((r) => (r.error ? [] : r.data));
  const [tasks, deals, stages, projects, ops, invs, acts, reqs, cs, cls, dev, cev] = D0 ? D0.all : await Promise.all([
    q(sb.from("tasks").select("*").order("due_at", { ascending: true, nullsFirst: false })),
    q(sb.from("deals").select("id,title,stage_id,pipeline_id,responsible,amount,created_at,fields")),
    q(sb.from("stages").select("id,name,kind,color,pipeline_id")),
    q(sb.from("projects").select("id,name,kind,status,end_date,start_date,gpr")),
    can("finance", "watchAll") ? q(sb.from("fin_ops").select("date,type,amount,planned,comment,category_id")) : [],
    q(sb.from("invoices").select("*").in("status", ["issued", "overdue"])),
    q(sb.from("acts").select("*").in("status", ["sent", "accepted_default"])),
    q(sb.from("vs_requests").select("*").in("status", ["sent", "work"])),
    q(sb.from("contracts").select("id,number,status,client_id,total,date")),
    q(sb.from("clients").select("id,kind,name")),
    q(sb.from("deal_events").select("*").order("at", { ascending: false }).limit(30)),
    q(sb.from("contract_events").select("*").order("at", { ascending: false }).limit(30)),
  ]);
  const D = { tasks, deals, stages, projects, ops, invs, acts, reqs, cs, cls, dev, cev, all: [tasks, deals, stages, projects, ops, invs, acts, reqs, cs, cls, dev, cev] };
  const me = S.profile.person_id, t0 = today();
  const now = new Date();
  const re = () => dashboard(main); // данные изменились — загрузить заново
  const redraw = () => dashboard(main, D); // изменился только вид
  let editing = main.dataset.edit === "1";

  /* ---------- задачи ---------- */
  const srcOf = (t) => (t.deal_id ? "deal" : t.project_id ? ((projects.find((p) => p.id === t.project_id) || {}).kind === "dev" ? "dev" : "project") : "none");
  const SRC = { deal: "Сделки", project: "Внедрение", dev: "Проекты", none: "Без привязки" };
  const parent = (t) => (t.deal_id ? (deals.find((x) => x.id === t.deal_id) || {}).title : t.project_id ? (projects.find((x) => x.id === t.project_id) || {}).name : "") || "";
  const inScope = (t) => (ST.scope === "team" && !onlyOwn("tasks")) || t.assignee === me;
  const late = (t) => t.status !== "done" && t.due_at && new Date(t.due_at) < now;
  const range = () => (ST.period === "day" ? [t0, t0] : ST.period === "week" ? [t0, addDays(t0, 6)] : [ST.from, ST.to]);
  const urgent = (t) => late(t) || dueD(t) === t0 || t.urgent;
  const taskRows = () => {
    const [a, b] = range();
    return tasks.filter((t) => inScope(t) && (t.status !== "done" ? (late(t) || (dueD(t) && dueD(t) >= a && dueD(t) <= b)) : t.done_at && iso(new Date(t.done_at)) >= a && iso(new Date(t.done_at)) <= b) && (!ST.urgent || urgent(t)));
  };
  const wToday = () => {
    const all = taskRows(), list = all.filter((t) => ST.src === "all" || srcOf(t) === ST.src);
    const open = list.filter((t) => t.status !== "done"), done = list.filter((t) => t.status === "done");
    const groups = [["Просрочено", open.filter(late)], ...Object.entries(SRC).map(([k, l]) => [l, open.filter((t) => !late(t) && srcOf(t) === k)]), ["Выполнено", done]].filter((g) => g[1].length);
    const row = (t) => { const lt = late(t), dd = dueD(t); const when = !dd ? "без срока" : lt ? (dd === addDays(t0, -1) ? "вчера" : `${Math.max(1, Math.round((new Date(t0) - new Date(dd)) / 864e5))} дн. назад`) : dd === t0 ? hhmm(t) || "сегодня" : dd === addDays(t0, 1) ? "завтра" : `${+dd.slice(8)} ${MON[+dd.slice(5, 7) - 1]}`;
      return `<div class="wt${t.status === "done" ? " done" : ""}" data-task="${t.id}"><input type="checkbox" data-tdone="${t.id}"${t.status === "done" ? " checked" : ""} aria-label="Выполнено">
        <div class="wt-m"><div class="wt-t">${t.urgent && t.important && t.status !== "done" ? `<b class="wt-pr" title="Срочно Важно">!!</b> ` : ""}${esc(t.title)}</div>${parent(t) ? `<div class="wt-p">${esc(SRC[srcOf(t)])}: ${esc(parent(t))}</div>` : ""}</div>
        <span class="wt-d${lt ? " over" : ""}">${esc(when)}</span>${t.assignee ? ava(t.assignee) : ""}</div>`; };
    const cnt = (k) => all.filter((t) => t.status !== "done" && (k === "all" || srcOf(t) === k)).length;
    const [a, b] = range();
    return `<div class="wtb">
        <div class="seg sm">${[["day", "День"], ["week", "Неделя"], ["dates", "Даты"]].map(([k, l]) => `<button data-per="${k}" class="${ST.period === k ? "on" : ""}">${l}</button>`).join("")}</div>
        ${ST.period === "dates" ? `<input type="date" data-from value="${ST.from}"><input type="date" data-to value="${ST.to}">` : `<span class="small muted">${ST.period === "day" ? cap(DAYS[now.getDay()]) + ", " + now.getDate() + " " + MON[now.getMonth()] : d(a).slice(0, 5) + " — " + d(b).slice(0, 5)}</span>`}
        <span class="grow"></span>
        <label class="wsw"><input type="checkbox" data-urg${ST.urgent ? " checked" : ""}><i></i>Срочные</label>
        ${onlyOwn("tasks") ? "" : `<div class="seg sm">${[["mine", "Мои"], ["team", "Команда"]].map(([k, l]) => `<button data-scope="${k}" class="${ST.scope === k ? "on" : ""}">${l}</button>`).join("")}</div>`}
        <button class="btn sm" data-tadd>+ Задача</button></div>
      <div class="wtabs">${[["all", "Все"], ...Object.entries(SRC)].map(([k, l]) => `<button data-src="${k}" class="${ST.src === k ? "on" : ""}">${l}<em>${cnt(k)}</em></button>`).join("")}</div>
      <div class="wt-list">${groups.length ? groups.map(([h, g]) => `<div class="wt-g${h === "Просрочено" ? " over" : ""}">${h}<em>${g.length}</em></div>${g.map(row).join("")}`).join("") : `<div class="w-empty">${ST.urgent ? "Срочных задач нет" : "На этот период задач нет"} 🎉</div>`}</div>`;
  };

  /* ---------- сделки и проекты: верх по срочности ---------- */
  const tStat = (key, id) => { const ts = tasks.filter((t) => t[key] === id && t.status !== "done" && inScope(t)); return { all: ts.length, today: ts.filter((t) => dueD(t) === t0).length, over: ts.filter(late).length }; };
  const listWidget = (k, items, FIL, rowFn) => {
    const f = FIL.find((x) => x[0] === ST.f[k]) || FIL[0], list = items.filter(f[2]).sort((a, b) => b._s.over * 100 + b._s.today * 10 - (a._s.over * 100 + a._s.today * 10));
    const open = ST.open[k], shown = open ? list : list.slice(0, 3);
    return `<div class="wf">${FIL.map(([fk, l, fn]) => `<button data-f="${k}:${fk}" class="${f[0] === fk ? "on" : ""}">${l} <em>${items.filter(fn).length}</em></button>`).join("")}</div>
      <div class="wl">${shown.map(rowFn).join("") || `<div class="w-empty">Пусто</div>`}</div>
      ${list.length > 3 ? `<button class="w-more" data-more="${k}">${open ? "Свернуть" : `Ещё ${list.length - 3}`}</button>` : ""}`;
  };
  const stOf = (id) => stages.find((s) => s.id === id) || {};
  const wDeals = () => {
    const mine = onlyOwn("deals") ? deals.filter((x) => x.responsible === me) : deals;
    const items = mine.filter((x) => stOf(x.stage_id).kind === "open").map((x) => ({ ...x, _s: tStat("deal_id", x.id) }));
    const FIL = [["today", "Сегодня", (x) => x._s.today > 0], ["over", "Просрочено", (x) => x._s.over > 0], ["idle", "Без задач", (x) => !x._s.all], ["new", "Новые", (x) => iso(new Date(x.created_at)) >= addDays(t0, -7)]];
    return listWidget("deals", items, FIL, (x) => `<a class="wl-r" href="#/deals/${x.pipeline_id}" data-deal="${x.id}"><i style="background:${esc(stOf(x.stage_id).color || "#999")}"></i><div class="wl-m"><b>${esc(x.title)}</b><span>${esc(stOf(x.stage_id).name || "")}${Number(x.amount) && can("dashboard", "money") ? " · " + rub(x.amount) : ""}</span></div>${badges(x._s)}</a>`);
  };
  const wObj = (kind, k, base) => {
    const items = projects.filter((p) => p.kind === kind && !["done", "archive", "cancelled"].includes(p.status)).map((p) => { const g = gprSummary(p.gpr, p.start_date || t0); return { ...p, _s: tStat("project_id", p.id), g, ready: g.n ? Math.round((g.done / g.n) * 100) : 0, lateEnd: g.late > 0 }; });
    const FIL = [["today", "Сегодня", (x) => x._s.today > 0], ["over", "Просрочено", (x) => x._s.over > 0 || x.lateEnd], ["all", "Все", () => true]];
    return listWidget(k, items, FIL, (x) => `<a class="wl-r" href="${base}${x.id}"><i style="background:${x.lateEnd ? "var(--bad)" : "var(--accent)"}"></i><div class="wl-m"><b>${esc(x.name)}</b><span>${x.g.n ? `готово ${x.ready}%` : "графика нет"}${x.g.end ? " · до " + d(x.g.end).slice(0, 5) : ""}${x.g.late ? ` · <span style="color:var(--bad)">просрочено работ: ${x.g.late}</span>` : ""}</span></div>${badges(x._s)}</a>`);
  };
  const wProjects = () => wObj("client", "projects", "#/impl/");
  const wDev = () => wObj("dev", "dev", "#/projects/");
  const badges = (s) => `<span class="wl-b">${s.over ? `<em class="over">${s.over}</em>` : ""}${s.today ? `<em class="today">${s.today}</em>` : ""}${!s.all ? `<em class="idle">нет задач</em>` : ""}</span>`;

  /* ---------- финансы ---------- */
  const wFinance = () => {
    const [a, b] = ST.fin === "day" ? [t0, t0] : ST.fin === "week" ? [t0, addDays(t0, 6)] : [t0.slice(0, 8) + "01", iso(new Date(+t0.slice(0, 4), +t0.slice(5, 7), 0))];
    const inP = (x) => x >= a && x <= b, sum = (f) => ops.filter(f).reduce((s, o) => s + Number(o.amount), 0);
    const fIn = sum((o) => !o.planned && o.type === "in" && inP(o.date)), fOut = sum((o) => !o.planned && o.type === "out" && inP(o.date));
    const invP = invs.filter((i) => inP(i.due_date && i.due_date >= t0 ? i.due_date : t0)).reduce((s, i) => s + Number(i.amount), 0);
    const pIn = sum((o) => o.planned && o.type === "in" && inP(o.date < t0 ? t0 : o.date)) + invP, pOut = sum((o) => o.planned && o.type === "out" && inP(o.date < t0 ? t0 : o.date));
    const bar = (f, p, cls) => `<div class="wfin-b"><i class="${cls}" style="width:${p || f ? Math.min(100, (f / Math.max(f, p)) * 100) : 0}%"></i></div>`;
    const near = [...ops.filter((o) => o.planned && o.date <= b).map((o) => ({ date: o.date < t0 ? t0 : o.date, amt: o.type === "in" ? +o.amount : -o.amount, label: o.comment || "плановая операция" })), ...invs.map((i) => ({ date: !i.due_date || i.due_date < t0 ? t0 : i.due_date, amt: +i.amount, label: "Счёт № " + i.number }))].filter((x) => x.date <= b).sort((x, y) => x.date.localeCompare(y.date)).slice(0, 5);
    return `<div class="wtb"><div class="seg sm">${[["day", "День"], ["week", "Неделя"], ["month", "Месяц"]].map(([k, l]) => `<button data-fin="${k}" class="${ST.fin === k ? "on" : ""}">${l}</button>`).join("")}</div></div>
      <div class="wfin"><div><span>Поступления</span><b class="pos">${rub(fIn)}</b><small>план ${rub(pIn)}</small>${bar(fIn, pIn, "in")}</div>
        <div><span>Расходы</span><b class="neg">${rub(fOut)}</b><small>план ${rub(pOut)}</small>${bar(fOut, pOut, "out")}</div>
        <div><span>Итог</span><b class="${fIn - fOut < 0 ? "neg" : ""}">${rub(fIn - fOut)}</b><small>по плану ${rub(pIn - pOut)}</small></div></div>
      ${near.length ? `<div class="sec-t" style="margin:12px 0 6px">Ожидается</div>${near.map((x) => `<div class="wl-line"><span class="muted">${d(x.date).slice(0, 5)}</span><span class="grow">${esc(x.label)}</span><b class="${x.amt < 0 ? "neg" : "pos"}">${x.amt < 0 ? "−" : "+"}${rub(Math.abs(x.amt))}</b></div>`).join("")}` : `<div class="w-empty">Плановых платежей нет</div>`}`;
  };
  /* ---------- документы, план продаж, запросы, лента ---------- */
  const cname = (cid) => { const c = cs.find((x) => x.id === cid), cl = c && cls.find((x) => x.id === c.client_id); return cl ? (cl.kind === "ИП" ? "ИП " : cl.kind + " ") + cl.name : ""; };
  const M = can("dashboard", "money");
  const wDocs = () => {
    const ov = invs.filter((i) => i.due_date && i.due_date < t0), soon = acts.filter((a) => a.status === "sent" && a.deadline && workdaysUntil(a.deadline) <= 2), def = acts.filter((a) => a.status === "accepted_default");
    const rows = [...ov.map((i) => [`#/contracts/${i.contract_id}`, `Счёт № ${i.number}`, cname(i.contract_id), `просрочен с ${d(i.due_date).slice(0, 5)}`, "over"]), ...invs.filter((i) => !ov.includes(i)).map((i) => [`#/contracts/${i.contract_id}`, `Счёт № ${i.number}`, cname(i.contract_id), `оплата до ${d(i.due_date).slice(0, 5)}`, ""]),
      ...soon.map((a) => [`#/contracts/${a.contract_id}`, `Акт № ${a.number}`, cname(a.contract_id), `приёмка до ${d(a.deadline).slice(0, 5)}`, "today"]), ...def.map((a) => [`#/contracts/${a.contract_id}`, `Акт № ${a.number}`, cname(a.contract_id), "принят по умолчанию — подпишите", "today"])];
    return `<div class="wkpi"><div><b>${M ? rub(invs.reduce((s, i) => s + +i.amount, 0)) : invs.length}</b><span>${M ? `к оплате, ${invs.length} сч.` : "счетов к оплате"}</span></div><div><b class="${ov.length ? "neg" : ""}">${ov.length}</b><span>просрочено</span></div><div><b>${acts.filter((a) => a.status === "sent").length}</b><span>актов на приёмке</span></div></div>
      <div class="wl">${rows.slice(0, 5).map(([h, a, b2, c, cl]) => `<a class="wl-r" href="${h}"><div class="wl-m"><b>${esc(a)}</b><span>${esc(b2)}</span></div><span class="wl-s ${cl}">${esc(c)}</span></a>`).join("") || `<div class="w-empty">Ничего не ждёт</div>`}</div>`;
  };
  const wSales = () => {
    const o = S.settings.options || {}, pn = Number(o.plan_contracts) || 2, ps = Number(o.plan_amount) || 100000, mk = t0.slice(0, 7);
    const mc = cs.filter((c) => !["draft", "terminated"].includes(c.status) && String(c.date).slice(0, 7) === mk), sum = mc.reduce((s, c) => s + +c.total, 0);
    const openD = deals.filter((x) => stOf(x.stage_id).kind === "open").length;
    return `<div class="wsale"><div><span>Договоры</span><b>${mc.length} <small>из ${pn}</small></b><div class="bar"><i style="width:${Math.min(100, (mc.length / pn) * 100)}%"></i></div></div>
      ${M ? `<div><span>Сумма</span><b>${rub(sum)} <small>из ${rub(ps)}</small></b><div class="bar"><i style="width:${Math.min(100, (sum / ps) * 100)}%"></i></div></div>` : ""}
      <div class="small muted">В работе сделок: ${openD}. ${new Date().getDate() > 20 && mc.length < pn ? "До конца месяца меньше 10 дней." : ""}</div></div>`;
  };
  const wReq = () => { const lt = reqs.filter((r) => r.promised_date && r.promised_date < t0);
    return `<div class="wkpi"><div><b>${reqs.length}</b><span>открыто</span></div><div><b class="${lt.length ? "neg" : ""}">${lt.length}</b><span>просрочено</span></div><div><b>${reqs.filter((r) => r.blocking).length}</b><span>блокируют</span></div></div>
      <div class="wl">${reqs.slice().sort((a, b) => (b.blocking - a.blocking) || String(a.promised_date || "9").localeCompare(String(b.promised_date || "9"))).slice(0, 4).map((r) => `<a class="wl-r" href="#/requests"><div class="wl-m"><b>${esc(r.summary)}</b><span>${esc(r.module || "без модуля")}</span></div><span class="wl-s ${r.promised_date && r.promised_date < t0 ? "over" : ""}">${r.promised_date ? "к " + d(r.promised_date).slice(0, 5) : "без срока"}</span></a>`).join("") || `<div class="w-empty">Открытых запросов нет</div>`}</div>`; };
  const wFeed = () => {
    const ev = [...dev.map((e) => ({ at: e.at, who: e.user_name, text: e.text, href: (() => { const dl = deals.find((x) => x.id === e.deal_id); return dl ? `#/deals/${dl.pipeline_id}` : ""; })(), where: (deals.find((x) => x.id === e.deal_id) || {}).title })), ...cev.filter((e) => cs.some((c) => c.id === e.contract_id)).map((e) => ({ at: e.at, who: e.user_name, text: e.text, href: `#/contracts/${e.contract_id}`, where: "Договор № " + ((cs.find((c) => c.id === e.contract_id) || {}).number || "") }))].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 12);
    const when = (s) => { const x = new Date(s), dd = iso(x); return dd === t0 ? x.toTimeString().slice(0, 5) : dd === addDays(t0, -1) ? "вчера" : d(dd).slice(0, 5); };
    return ev.length ? `<div class="wfeed">${ev.map((e) => `<a ${e.href ? `href="${e.href}"` : ""}><time>${when(e.at)}</time><span><b>${esc(e.who || "Система")}</b> ${esc(e.text)}${e.where ? ` <em>· ${esc(e.where)}</em>` : ""}</span></a>`).join("")}</div>` : `<div class="w-empty">Событий пока нет</div>`;
  };
  const R = { today: wToday, deals: wDeals, projects: wProjects, dev: wDev, finance: wFinance, docs: wDocs, sales: wSales, requests: wReq, feed: wFeed };
  const cap = (s) => s[0].toUpperCase() + s.slice(1);

  /* ---------- раскладка ---------- */
  const vis = ST.lay.filter((l) => l.on && W[l.id] && W[l.id].see());
  const shelf = ST.lay.filter((l) => !l.on && W[l.id] && W[l.id].see());
  const hello = () => { const h = now.getHours(); return (h < 5 ? "Доброй ночи" : h < 12 ? "Доброе утро" : h < 18 ? "Добрый день" : "Добрый вечер") + ", " + esc(String(S.profile.name || "").split(/\s+/)[0]); };
  const myOpen = tasks.filter((t) => t.assignee === me && t.status !== "done"), myLate = myOpen.filter(late), myToday = myOpen.filter((t) => dueD(t) === t0);
  main.innerHTML = `<div class="dash-head"><div><h1>${hello()}</h1><div class="small muted">${cap(DAYS[now.getDay()])}, ${now.getDate()} ${MON[now.getMonth()]} · у вас ${plural(myToday.length, "задача", "задачи", "задач")} на сегодня${myLate.length ? `, <span style="color:var(--bad)">${myLate.length} просрочено</span>` : ""}</div></div>
      <div class="row">${editing ? `<button class="btn primary" data-edit>Готово</button>` : `<button class="btn" data-edit>⚙ Настроить стол</button>${can("contracts", "create") ? `<a class="btn grad" href="#/contracts/new">+ Договор</a>` : ""}`}</div></div>
    <div class="dash${editing ? " editing" : ""}">${vis.map((l) => `<section class="w" data-w="${l.id}" style="--span:${l.w}">
        <header>${editing ? `<span class="w-h" aria-hidden="true">⋮⋮</span>` : ""}<h3 class="grow">${W[l.id].title}</h3>
          ${editing ? `<div class="w-ed"><span data-wspan>${l.w}/12</span><button data-hide="${l.id}" title="Убрать со стола" aria-label="Убрать «${W[l.id].title}» со стола">✕</button></div>` : W[l.id].href ? `<a class="w-go" href="${W[l.id].href}" title="Открыть раздел">→</a>` : ""}</header>
        <div class="w-b">${R[l.id]()}</div>${editing ? `<span class="w-rz" data-rz data-nodrag title="Ширина плитки" aria-hidden="true"></span>` : ""}</section>`).join("")}</div>
    ${!vis.length && !editing ? `<div class="note">Стол пуст. Плитки добавляются в «⚙ Настроить стол».</div>` : ""}
    ${editing && shelf.length ? `<div class="dash-shelf"><div class="sec-t">Добавить на стол</div><div class="row">${shelf.map((l) => `<button class="dash-add" data-show="${l.id}"><b>+ ${W[l.id].title}</b><span>${W[l.id].desc}</span></button>`).join("")}</div></div>` : ""}`;

  /* ---------- события ---------- */
  const set = (fn) => { fn(); save(); redraw(); };
  $$("[data-edit]", main).forEach((b) => (b.onclick = () => { main.dataset.edit = editing ? "" : "1"; redraw(); }));
  $$("[data-hide]", main).forEach((b) => (b.onclick = () => set(() => (ST.lay.find((x) => x.id === b.dataset.hide).on = false))));
  $$("[data-show]", main).forEach((b) => (b.onclick = () => set(() => { const l = ST.lay.find((x) => x.id === b.dataset.show); l.on = true; ST.lay = [...ST.lay.filter((x) => x !== l), l]; })));
  if (editing) {
    // порядок: перетащить плитку (мышью или долгим нажатием); ширина: тянуть правый край — от 3 до 12 долей
    dnd($(".dash", main), { item: ".w", zone: ".dash", sort: true, grid: true, ignore: "button,a,input,select,textarea,label,[data-nodrag]",
      onDrop: (el, zone, before) => set(() => {
        const item = ST.lay.splice(ST.lay.findIndex((x) => x.id === el.dataset.w), 1)[0];
        const b = before ? ST.lay.findIndex((x) => x.id === before.dataset.w) : -1;
        ST.lay.splice(b < 0 ? ST.lay.length : b, 0, item);
      }) });
    $$("[data-rz]", main).forEach((h) => (h.onpointerdown = (e) => {
      if (e.button > 0) return;
      e.preventDefault(); e.stopPropagation();
      const el = h.closest(".w"), grid = el.parentElement, gap = parseFloat(getComputedStyle(grid).columnGap) || 16;
      const colW = (grid.clientWidth - gap * 11) / 12, left = el.getBoundingClientRect().left, l = ST.lay.find((x) => x.id === el.dataset.w), lab = $("[data-wspan]", el);
      try { h.setPointerCapture(e.pointerId); } catch (er) {}
      document.body.classList.add("dash-rz");
      const mv = (ev) => { const w = Math.max(3, Math.min(12, Math.round((ev.clientX - left + gap) / (colW + gap)))); if (w !== l.w) { l.w = w; el.style.setProperty("--span", w); if (lab) lab.textContent = w + "/12"; } };
      const up = () => { h.removeEventListener("pointermove", mv); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up); document.body.classList.remove("dash-rz"); save(); };
      h.addEventListener("pointermove", mv); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
    }));
    return;
  }
  $$("[data-per]", main).forEach((b) => (b.onclick = () => set(() => (ST.period = b.dataset.per))));
  const fr = $("[data-from]", main); if (fr) { fr.onchange = () => set(() => (ST.from = fr.value || ST.from)); $("[data-to]", main).onchange = (e) => set(() => (ST.to = e.target.value || ST.to)); }
  const ug = $("[data-urg]", main); if (ug) ug.onchange = () => set(() => (ST.urgent = ug.checked));
  $$("[data-scope]", main).forEach((b) => (b.onclick = () => set(() => (ST.scope = b.dataset.scope))));
  $$("[data-src]", main).forEach((b) => (b.onclick = () => set(() => (ST.src = b.dataset.src))));
  $$("[data-f]", main).forEach((b) => (b.onclick = () => set(() => { const [k, v] = b.dataset.f.split(":"); ST.f[k] = v; ST.open[k] = false; })));
  $$("[data-more]", main).forEach((b) => (b.onclick = () => set(() => (ST.open[b.dataset.more] = !ST.open[b.dataset.more]))));
  $$("[data-fin]", main).forEach((b) => (b.onclick = () => set(() => (ST.fin = b.dataset.fin))));
  const ta = $("[data-tadd]", main); if (ta) ta.onclick = () => taskForm({ assignee: me, urgent: true, important: true, due_at: new Date(`${t0}T18:00:00`).toISOString() }, re, {});
  $$("[data-tdone]", main).forEach((cb) => (cb.onclick = (e) => e.stopPropagation(), cb.onchange = async () => { const r = await sb.from("tasks").update({ status: cb.checked ? "done" : "todo", done_at: cb.checked ? new Date().toISOString() : null }).eq("id", cb.dataset.tdone); if (r.error) return toast(r.error.message, true); if (cb.checked) toast("Задача выполнена"); re(); }));
  $$("[data-task]", main).forEach((el) => (el.onclick = (e) => { if (e.target.closest("input")) return; taskCanvas(tasks.find((t) => t.id === el.dataset.task), re, { deals }); }));
}
