import { taskIds, taskNames } from "./assignees.js?v=43";
// Календарь внутри «Задач» (v26): встречи, задачи со сроком и занятость — день, неделя, месяц.
// Фильтр — только «Ответственные», общий с матрицей (tasks.js). У каждой задачи — подпись, из какого объекта, проекта или сделки она.
// Просроченные задачи переезжают на сегодня и горят красным. Встречи, которые никто не взял, видны всем при любом фильтре.
// Встречи, «Я занят», настройки записи и ссылка для клиентов — окна из cal.js. Что видно — решает база (права calendar и tasks).
import { sb, S, check, personName } from "./db.js?v=43";
import { esc, d, $, $$, zk } from "./ui.js?v=43";
import { today, iso, addDays, addMonths } from "./calendar.js?v=43";
import { can, isOwnerP } from "./access.js?v=43";
import { firstName } from "./people.js?v=43";
import { objOf } from "./objlib.js?v=43";
import { cfg, meetForm, busyForm, settingsForm, clientLinkDialog, slotDialog } from "./cal.js?v=43";

const WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const MON = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const MON_G = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const COLORS = ["#d4af37", "#7db6ea", "#c58af0", "#5cc98f", "#4fc3c8", "#e889b4", "#a3c45a", "#b5b0a5"]; // оранжевый — только у встреч без ведущего
const PXM = 0.9; // пикселей на минуту: час — 54 px (в CSS --hr у .wc — та же сетка)
const MAXT = 4;   // задач в дне недели, остальное — «ещё N»
const pad = (n) => String(n).padStart(2, "0");
const hm = (x) => `${pad(x.getHours())}:${pad(x.getMinutes())}`;
const toMin = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + (m || 0); };
const wdOf = (s) => (new Date(s + "T12:00:00").getDay() + 6) % 7; // 0 — понедельник
const monday = (s) => addDays(s, -wdOf(s));
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem("tr_" + k); localStorage.setItem("tr_" + k, v); } catch (e) { return null; } };
const phone = () => window.innerWidth <= 760;
const color = (pid) => { const i = S.people.filter((p) => p.active !== false).findIndex((p) => p.id === pid); return i < 0 ? "#b5b0a5" : COLORS[i % COLORS.length]; };

const CV = { scale: null, day: null, open: {}, h0: 420, at: "", top: 0 }; // масштаб, опорный день, раскрытые «ещё», прокрутка — на время сеанса
let CACHE = { key: "", at: 0, M: [], B: [] };
let SEQ = 0;
/** Сбросить запомненные встречи и занятость (после сохранения встречи). */
export const calReset = () => { CACHE.key = ""; };
/** Зашли в «Задачи» заново — календарь открывается на сегодня (вид День/Неделя/Месяц запоминается). */
export const calHome = () => { CV.day = today(); CV.open = {}; CV.at = ""; };

/** Видимые дни: [с, по) в формате ГГГГ-ММ-ДД. */
function span(scale, day) {
  if (scale === "day") return [day, addDays(day, 1)];
  if (scale === "week") { const m = monday(day); return [m, addDays(m, 7)]; }
  const first = day.slice(0, 8) + "01", last = addDays(addMonths(first, 1), -1);
  return [monday(first), addDays(monday(last), 7)];
}
function label(scale, day) {
  const D = new Date(day + "T12:00:00");
  if (scale === "day") return `${WD[wdOf(day)]}, ${D.getDate()} ${MON_G[D.getMonth()]}`;
  if (scale === "month") return `${MONTHS[D.getMonth()]} ${D.getFullYear()}`;
  const a = monday(day), A = new Date(a + "T12:00:00"), B = new Date(addDays(a, 6) + "T12:00:00");
  return A.getMonth() === B.getMonth() ? `${A.getDate()}–${B.getDate()} ${MON_G[B.getMonth()]}` : `${A.getDate()} ${MON[A.getMonth()]} – ${B.getDate()} ${MON[B.getMonth()]}`;
}
async function load(from, to) {
  const key = from + "|" + to;
  if (CACHE.key === key && Date.now() - CACHE.at < 60000) return CACHE;
  const [M, B] = await Promise.all([
    sb.from("meetings").select("*").gte("end_at", new Date(from + "T00:00:00").toISOString()).lt("start_at", new Date(to + "T00:00:00").toISOString()).neq("status", "cancelled").order("start_at"),
    sb.from("busy").select("*"),
  ]).then((r) => r.map(check));
  CACHE = { key, at: Date.now(), M, B };
  return CACHE;
}
/** Занятость в этот день: разовая и каждую неделю. */
function busyOn(B, day) {
  const d0 = new Date(day + "T00:00:00"), d1 = new Date(addDays(day, 1) + "T00:00:00"), out = [];
  B.forEach((b) => {
    if (b.kind === "once") { if (!b.start_at || !b.end_at) return; const s = new Date(b.start_at), e = new Date(b.end_at); if (e > d0 && s < d1) out.push({ b, s: s < d0 ? d0 : s, e: e > d1 ? d1 : e }); }
    else if (wdOf(day) + 1 === b.weekday && b.t_from && b.t_to) out.push({ b, s: new Date(`${day}T${String(b.t_from).slice(0, 5)}:00`), e: new Date(`${day}T${String(b.t_to).slice(0, 5)}:00`) });
  });
  return out;
}
/** Встречи, которые идут одновременно, — рядом, а не друг на друге. */
function lanes(items) {
  let group = [], end = -Infinity, ends = [];
  const flush = () => { group.forEach((x) => (x.n = ends.length)); group = []; ends = []; };
  items.sort((a, b) => a.s - b.s).forEach((x) => {
    if (group.length && x.s >= end) flush();
    let k = ends.findIndex((e) => e <= x.s);
    if (k < 0) { k = ends.length; ends.push(x.e); } else ends[k] = x.e;
    x.lane = k; group.push(x); end = Math.max(end, x.e);
  });
  flush();
  return items;
}

const srcText = (s) => (!s ? "" : (s.kind === "deal" ? "Сделка: " : "") + s.name);
const srcTip = (s) => (!s ? "" : (s.kind === "client" ? "Внедрение: " : s.kind === "dev" ? "Проект: " : "Сделка: ") + s.name);
function chip(x, ctx, me) {
  const t = x.t, s = ctx.src(t), cap = srcText(s), who = taskIds(t).filter(id=>id!==me).map(id=>firstName(personName(id))).join(", ");
  const tip = [t.title, srcTip(s), taskIds(t).length && "Ответственные · " + taskNames(t), x.moved ? "Срок был " + d(x.due) : ""].filter(Boolean).join("\n");
  return `<button type="button" class="wc-t k-${s ? s.kind : "none"}${x.late ? " late" : ""}${t.status === "done" ? " done" : ""}" data-t="${t.id}" title="${esc(tip)}"><span class="wc-tt">${esc(t.title)}</span>${cap || who ? `<span class="wc-tc"><small>${esc(cap)}</small>${who ? `<i>${esc(who)}</i>` : ""}</span>` : ""}</button>`;
}
const meetTip = (m) => { const s = new Date(m.start_at), e = new Date(m.end_at), o = m.project_id && objOf(m.project_id); return [`${hm(s)}–${hm(e)} ${m.client_name || m.title}`, m.person_id ? "Проводит: " + personName(m.person_id) : "Никто не взял", o ? "Объект: " + o.name : "", m.note].filter(Boolean).join("\n"); };

function barHtml() {
  return `<div class="wc-nav"><button type="button" class="btn sm" data-cnav="-1" aria-label="Назад">‹</button><b class="wc-lbl">${esc(label(CV.scale, CV.day))}</b><button type="button" class="btn sm" data-cnav="1" aria-label="Вперёд">›</button><button type="button" class="btn sm ghost" data-ctoday>Сегодня</button></div>
    <div class="seg sm" role="group" aria-label="Масштаб календаря">${[["day", "День"], ["week", "Неделя"], ["month", "Месяц"]].map(([k, l]) => `<button type="button" data-cscale="${k}" aria-pressed="${CV.scale === k}">${l}</button>`).join("")}</div>
    <span class="grow"></span>
    <button type="button" class="btn sm" data-qlink title="Страница, на которой клиент отвечает на вопросы и сам записывается на встречу">Ссылка<span class="wc-x"> для клиентов</span></button>
    ${can("calendar", "edit") ? `<button type="button" class="btn sm" data-cset title="Часы записи, длительность встречи, кто принимает заявки" aria-label="Запись клиентов">⚙<span class="wc-x"> Запись клиентов</span></button>` : ""}
    <button type="button" class="btn sm" data-nbusy title="Время, когда клиенты не смогут к вам записаться">Я занят…</button>
    ${can("calendar", "create") ? `<button type="button" class="btn sm" data-nmeet>+ Встреча</button>` : ""}`;
}

function gridHtml(days, byDay, M, B, ctx, me) {
  const C = cfg(), td = today(), now = new Date();
  const h0 = Math.floor(Math.min(toMin(C.from), 7 * 60) / 60) * 60, h1 = Math.ceil(Math.max(toMin(C.to), 21 * 60) / 60) * 60, H = (h1 - h0) * PXM, n = days.length;
  CV.h0 = h0;
  const top = (x) => Math.max(0, (x.getHours() * 60 + x.getMinutes() - h0) * PXM);
  const hgt = (s, e) => Math.min(H, (e - s) / 6e4 * PXM);
  const offA = (toMin(C.from) - h0) * PXM, offB = (toMin(C.to) - h0) * PXM;
  return `<div class="wc-wrap"><div class="wc-g${n === 1 ? " wc-one" : ""}" style="--n:${n};--h:${H}px">
    <div class="wc-hd wc-c0" aria-hidden="true"></div>${days.map((day) => `<button type="button" class="wc-hd${day === td ? " now" : ""}${wdOf(day) > 4 ? " we" : ""}" data-goday="${day}"${n === 1 ? " disabled" : ""}>${WD[wdOf(day)]} <b>${+day.slice(8)}</b></button>`).join("")}
    <div class="wc-adl">Задачи</div>${days.map((day) => {
      const l = byDay[day] || [], lim = n === 1 || CV.open[day] ? l.length : MAXT;
      return `<div class="wc-ad${day === td ? " now" : ""}" data-ad="${day}">${l.slice(0, lim).map((x) => chip(x, ctx, me)).join("")}${l.length > lim ? `<button type="button" class="wc-more" data-more="${day}">ещё ${l.length - lim}</button>` : ""}</div>`; }).join("")}
    <div class="wc-hours">${[...Array(Math.ceil((h1 - h0) / 60))].map((_, i) => `<span style="top:${i * 60 * PXM}px">${pad(Math.floor(h0 / 60) + i)}:00</span>`).join("")}</div>
    ${days.map((day) => {
      const ms = lanes(M.filter((m) => iso(new Date(m.start_at)) === day).map((m) => ({ m, s: new Date(m.start_at), e: new Date(m.end_at) })));
      const bs = busyOn(B, day);
      return `<div class="wc-col${day === td ? " now" : ""}" data-day="${day}">
        ${offA > 0 ? `<i class="wc-off" style="top:0;height:${offA}px"></i>` : ""}${offB < H ? `<i class="wc-off" style="top:${offB}px;bottom:0"></i>` : ""}
        ${bs.map((x) => `<button type="button" class="wc-busy" data-busy="${x.b.id}" style="top:${top(x.s)}px;height:${Math.max(14, hgt(x.s, x.e))}px;--c:${color(x.b.person_id)}" title="${esc(`${personName(x.b.person_id)} занят ${hm(x.s)}–${hm(x.e)}${x.b.note ? ": " + x.b.note : ""}${x.b.kind === "weekly" ? " (каждую неделю)" : ""}`)}">${esc(firstName(personName(x.b.person_id)))} занят${x.b.note ? " · " + esc(x.b.note) : ""}</button>`).join("")}
        ${ms.map((x) => { const m = x.m, free = !m.person_id, o = m.project_id && objOf(m.project_id);
          return `<button type="button" class="wc-m${free ? " free" : ""} st-${esc(m.status)}" data-meet="${m.id}" style="top:${top(x.s)}px;height:${Math.max(22, hgt(x.s, x.e))}px;left:calc(${x.lane} * 100% / ${x.n} + 2px);width:calc(100% / ${x.n} - 4px);--c:${free ? "var(--free)" : color(m.person_id)}" title="${esc(meetTip(m))}"><b>${x.n > 1 && n > 1 ? hm(x.s) : `${hm(x.s)}–${hm(x.e)}`}</b><span>${esc(m.client_name || m.title)}</span><small>${free ? "никто не взял" : esc(firstName(personName(m.person_id)))}${o ? " · " + esc(o.name) : ""}</small></button>`; }).join("")}
        ${day === td && now.getHours() * 60 + now.getMinutes() >= h0 && now.getHours() * 60 + now.getMinutes() <= h1 ? `<u class="wc-now" style="top:${top(now)}px"></u>` : ""}
      </div>`; }).join("")}
  </div></div>`;
}

/** На телефоне в месяце вместо плашек — счётчики: встречи (оранжевым, если есть без ведущего) и задачи (красным, если есть просроченные). */
function mcount(ms, ts, day) {
  const free = ms.some((m) => !m.person_id), late = ts.some((x) => x.late);
  return `<button type="button" class="wc-mc" data-goday="${day}" aria-label="${esc(d(day))}: встреч ${ms.length}, задач ${ts.length}">${ms.length ? `<i class="m${free ? " free" : ""}">${ms.length}</i>` : ""}${ts.length ? `<i class="t${late ? " late" : ""}">${ts.length}</i>` : ""}</button>`;
}
function monthHtml(from, to, byDay, M, ctx, me) {
  const td = today(), cur = CV.day.slice(0, 7), days = [];
  for (let x = from; x < to; x = addDays(x, 1)) days.push(x);
  const mBy = {}; M.forEach((m) => { const k = iso(new Date(m.start_at)); (mBy[k] = mBy[k] || []).push(m); });
  return `<div class="wc-wrap"><div class="wc-mo">${WD.map((w, i) => `<div class="wc-mh${i > 4 ? " we" : ""}">${w}</div>`).join("")}
    ${days.map((day) => {
      const items = [...(mBy[day] || []).map((m) => ["m", m]), ...(byDay[day] || []).map((x) => ["t", x])];
      return `<div class="wc-md${day.slice(0, 7) !== cur ? " other" : ""}${day === td ? " now" : ""}"><button type="button" class="wc-mn" data-goday="${day}" aria-label="${esc(d(day))} — открыть день">${+day.slice(8)}</button>
        ${items.slice(0, 3).map(([k, v]) => (k === "m" ? `<button type="button" class="wc-ml${v.person_id ? "" : " free"}" data-meet="${v.id}" style="--c:${v.person_id ? color(v.person_id) : "var(--free)"}" title="${esc(meetTip(v))}"><b>${hm(new Date(v.start_at))}</b> ${esc(v.client_name || v.title)}</button>` : chip(v, ctx, me))).join("")}
        ${items.length > 3 ? `<button type="button" class="wc-more" data-goday="${day}">ещё ${items.length - 3}</button>` : ""}
        ${items.length ? mcount(mBy[day] || [], byDay[day] || [], day) : ""}</div>`; }).join("")}
  </div></div><div class="wc-leg small muted"><i class="m">1</i> встречи <i class="m free">1</i> без ведущего <i class="t">1</i> задачи <i class="t late">1</i> есть просроченные</div>`;
}

/**
 * Календарь в «Задачах».
 * ctx: { tasks() — задачи после фильтра «Ответственные», people() — выбранные люди (пусто — все), src(t) — откуда задача {kind, name},
 *        openTask(t), newTask(day) — или null, если создавать задачи нельзя }.
 */
export async function calView(box, ctx) {
  if (!box) return;
  CV.scale = CV.scale || pref("cscale") || (phone() ? "day" : "week");
  CV.day = CV.day || today();
  const [from, to] = span(CV.scale, CV.day), my = ++SEQ;
  if (CACHE.key !== from + "|" + to) box.innerHTML = `<div class="wc-bar">${barHtml()}</div><div class="boot">Загрузка…</div>`;
  let data;
  try { data = await load(from, to); } catch (e) {
    if (my !== SEQ || !box.isConnected) return;
    box.innerHTML = `<div class="empty">Не удалось загрузить календарь: ${esc(e.message)}<br><br><button class="btn" data-retry>Повторить</button></div>`;
    $("[data-retry]", box).onclick = () => { calReset(); calView(box, ctx); };
    return;
  }
  if (my !== SEQ || !box.isConnected) return; // пока грузилось, переключили неделю — рисует последний запрос
  const old = $(".wc-wrap", box), view = CV.scale + "|" + from;
  if (old && CV.at === view) CV.top = old.scrollTop;
  const F = ctx.people(), me = S.profile.person_id, td = today(), now = new Date();
  const M = data.M.filter((m) => !m.person_id || !F.length || F.includes(m.person_id));
  const B = data.B.filter((b) => !F.length || F.includes(b.person_id));
  const byDay = {};
  ctx.tasks().forEach((t) => {
    if (!t.due_at) return;
    const due = iso(new Date(t.due_at)), late = t.status !== "done" && new Date(t.due_at) < now, moved = late && due < td;
    (byDay[moved ? td : due] = byDay[moved ? td : due] || []).push({ t, late, moved, due });
  });
  Object.values(byDay).forEach((l) => l.sort((a, b) => (a.t.status === "done") - (b.t.status === "done") || b.late - a.late || new Date(a.t.due_at) - new Date(b.t.due_at)));
  const unclaimed = data.M.filter((m) => !m.person_id && m.status === "planned" && new Date(m.end_at) > now).length;
  const noTakers = isOwnerP() && !S.people.some((p) => p.active !== false && p.takes_leads);
  const days = []; for (let x = from; x < to; x = addDays(x, 1)) days.push(x);
  box.innerHTML = `<div class="wc-bar">${barHtml()}</div>
    ${unclaimed ? `<div class="note wc-note">Встреч без ведущего: <b>${unclaimed}</b>. Нажмите на оранжевую встречу и выберите, кто проводит, или возьмите её в Telegram.</div>` : ""}
    ${noTakers ? `<div class="note wc-note">Никто не отмечен как принимающий заявки — клиенты не увидят свободного времени. Отметьте людей в «⚙ Запись клиентов».</div>` : ""}
    ${CV.scale === "month" ? monthHtml(from, to, byDay, M, ctx, me) : gridHtml(days, byDay, M, B, ctx, me)}`;
  // прокрутка: тот же вид — где была; новый — к текущему часу (или к началу записи)
  const wrap = $(".wc-wrap", box), nl = $(".wc-now", box);
  if (wrap) {
    if (CV.at === view) wrap.scrollTop = CV.top;
    else if (CV.scale !== "month") wrap.scrollTop = nl ? Math.max(0, nl.offsetTop - 60 * PXM) : Math.max(0, (toMin(cfg().from) - CV.h0) * PXM); // строка задач закреплена — сверху виден час до текущего
    CV.at = view; wrap.onscroll = () => (CV.top = wrap.scrollTop);
  }
  bind(box, ctx, data);
}

function bind(box, ctx, data) {
  const re = () => calView(box, ctx);
  const refresh = () => { calReset(); re(); };
  $$("[data-cnav]", box).forEach((b) => (b.onclick = () => { const k = +b.dataset.cnav; CV.day = CV.scale === "day" ? addDays(CV.day, k) : CV.scale === "week" ? addDays(CV.day, 7 * k) : addMonths(CV.day.slice(0, 8) + "01", k); CV.open = {}; re(); }));
  $("[data-ctoday]", box).onclick = () => { CV.day = today(); CV.open = {}; re(); };
  $$("[data-cscale]", box).forEach((b) => (b.onclick = () => { CV.scale = b.dataset.cscale; pref("cscale", CV.scale); re(); }));
  $$("[data-goday]", box).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); CV.day = b.dataset.goday; CV.scale = "day"; re(); }));
  $$("[data-more]", box).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); CV.open[b.dataset.more] = true; re(); }));
  $("[data-qlink]", box).onclick = clientLinkDialog;
  const cs = $("[data-cset]", box); if (cs) cs.onclick = () => settingsForm(refresh);
  $("[data-nbusy]", box).onclick = () => busyForm({ person_id: S.profile.person_id, kind: "once", date: CV.day < today() ? today() : CV.day, from: "13:00", to: "14:00" }, refresh);
  const nm = $("[data-nmeet]", box); if (nm) nm.onclick = () => meetForm({ date: CV.day < today() ? today() : CV.day, from: "12:00", person_id: S.profile.person_id }, refresh);
  $$("[data-t]", box).forEach((el) => (el.onclick = (e) => { e.stopPropagation(); const t = ctx.tasks().find((x) => x.id === el.dataset.t); if (t) ctx.openTask(t); }));
  $$("[data-meet]", box).forEach((el) => (el.onclick = (e) => { e.stopPropagation(); const m = data.M.find((x) => x.id === el.dataset.meet); if (m) meetForm(m, refresh); }));
  $$("[data-busy]", box).forEach((el) => (el.onclick = (e) => {
    e.stopPropagation(); const b = data.B.find((x) => x.id === el.dataset.busy); if (!b) return;
    busyForm({ ...b, date: b.start_at ? iso(new Date(b.start_at)) : CV.day, from: b.start_at ? hm(new Date(b.start_at)) : String(b.t_from).slice(0, 5), to: b.end_at ? hm(new Date(b.end_at)) : String(b.t_to).slice(0, 5) }, refresh);
  }));
  $$(".wc-col", box).forEach((col) => (col.onclick = (e) => {
    if (e.target.closest("[data-meet],[data-busy]")) return;
    const r = col.getBoundingClientRect(), min = Math.min(23 * 60 + 30, Math.max(0, Math.round(((e.clientY - r.top) / zk() / PXM + CV.h0) / 30) * 30));
    slotDialog(col.dataset.day, `${pad(Math.floor(min / 60))}:${pad(min % 60)}`, refresh);
  }));
  if (ctx.newTask) $$("[data-ad]", box).forEach((cell) => { cell.title = "Нажмите на пустое место — новая задача на этот день"; cell.onclick = (e) => { if (!e.target.closest("button")) ctx.newTask(cell.dataset.ad); }; });
}
