// Редактор графика работ (ГПР) — функции из прототипа «Тариф ГПР v3»: этапы и работы, полосы мышкой,
// растягивание срока, связи «после / вместе / с середины / на N-й день / свободно», связь с любой строкой (v28),
// перетаскивание строк, плюсики «+ работа / + этап» на границах строк, «Отвязать все / Связать все», суммы ₽ или %.
// Шкала — рабочие дни от даты начала проекта (выходные и праздники пропускаются).
// v20: режим «только просмотр» (readOnly), вид «Работы / Этапы», отметка «выполнено», просроченные работы красным,
// дата начала в шапке (onStart), суммы — только тем, кому видны финансы (money).
// v22: настройки вида под одной кнопкой (этапы/все работы, недели/дни, столбцы, связать/отвязать все), выбор нескольких
// строк и действия над ними, полосы без подписей, подсказки работ из прайса при вводе названия (opts.services).
// v23: режим шаблона (opts.tpl) — без дат: недели и рабочие дни по номерам, без отметок «выполнено» и линии «сегодня».
// v27: «Просмотр» и «Планирование», календарная шкала, бежевое поле, «+» у строки (см. блок «редактор»).
// v28: шкала — все дни подряд, выходные и праздники ничем не выделены; график целиком, без своей прокрутки (в «Просмотре»
// и «Неделях» — по ширине окна); связь с любой строкой (нельзя только замкнутый круг); стрелки, связанные строки и сроки идут
// за полосой при перетаскивании; «Этапы» — работы видны, но без сроков; строки двигаются за ⠿ (мышь, палец, ↑ ↓, меню).
// v29: шаг правки — как у шкалы: в «Днях» полоса двигается и тянется по дню, в «Неделях» — на целые недели;
// новая работа в «Неделях» — неделя (5 раб. дней), запас шкалы справа — не меньше трёх недель.
import { esc, rub, d, toast, confirmBox, zk } from "./ui.js?v=43";
import { today, nextWorkday, isWorkday, parse, addDays } from "./calendar.js?v=43";

const nid = () => "r" + Math.random().toString(36).slice(2, 9);
const REL0 = () => ({ type: "after", days: 0, day: 1, dep: null });
export const mkW = (title, dur, o = {}) => ({ id: nid(), title, dur, rel: o.rel || REL0(), amount: o.amount || { mode: "none", value: 0 }, done: false });
export const mkS = (title, works, o = {}) => ({ id: nid(), title, dur: o.dur || 5, rel: o.rel || REL0(), amount: o.amount || { mode: "none", value: 0 }, done: false, works });
const REL_TEXT = { after: "после", with: "вместе с", mid: "с середины", lag: "на N-й день", free: "свободно" };
const plural = (n, f) => { n = Math.abs(n) % 100; const n1 = n % 10; if (n > 10 && n < 20) return f[2]; if (n1 > 1 && n1 < 5) return f[1]; if (n1 === 1) return f[0]; return f[2]; };
const daysText = (n) => `${n} раб. ${plural(n, ["день", "дня", "дней"])}`;
const fmtP = (n) => (Math.round(n * 10) / 10).toLocaleString("ru-RU") + " %";

/* ---------- расчёт ---------- */
// v28: строка может зависеть от любой другой — выше или ниже. Строки считаются по зависимостям (не сверху вниз):
// работа — после своей связи, иначе после предыдущей работы этапа, первая — от начала этапа; этап (его начало) — после своей
// связи, иначе после предыдущего этапа; полоса этапа — от начала до конца самой поздней из его работ (но не короче своего срока).
// Замкнутый круг (А после Б, Б после А — в том числе через порядок этапов) не учитывается: cycle = true, связь берётся по умолчанию.
// v30: cycles — сколько раз связи замкнулись (редактор не даёт правке их прибавить), warn — строки, у которых связь сорвалась.
export function resolve(t) {
  const res = {}, warn = {}, info = {}, anc = {}, busy = new Set(), CYC = "связь по кругу — не учтена";
  let cycles = 0;
  t.stages.forEach((s, si) => { info[s.id] = { s, si }; (s.works || []).forEach((w, wi) => (info[w.id] = { s, si, w, wi })); });
  const startFrom = (r, pred, fb) => {
    if (r.type === "free") return Math.max(0, (r.day || 1) - 1);
    if (!pred) return fb;
    if (r.type === "after") return pred.end;
    if (r.type === "with") return pred.start;
    if (r.type === "mid") return pred.start + Math.floor(pred.dur / 2);
    if (r.type === "lag") return pred.start + Math.max(0, r.days || 0);
    return fb;
  };
  const bar = (p) => (p ? { start: p.start, end: p.end, dur: p.dur } : null);
  // строка целиком (этап — вместе с работами); null — строка уже считается выше по цепочке, то есть связи замкнулись в круг
  const get = (id) => {
    if (res[id]) return res[id];
    const it = info[id]; if (!it) return null;
    if (busy.has(id)) { cycles++; return null; }
    busy.add(id);
    if (it.w) work(it); else stage(it);
    busy.delete(id);
    return res[id] || null;
  };
  // начало этапа: от своей связи или после предыдущего этапа
  const anchorOf = (s, si) => {
    if (anc[s.id]) return anc[s.id];
    const key = "a:" + s.id;
    if (busy.has(key)) { cycles++; return { anchor: 0, pred: null, explicit: false, cyc: true }; }
    busy.add(key);
    let pred = null, explicit = false;
    // связь этапа со своей же работой не учитывается (интерфейс её не даёт; в старых графиках — как в v27) и кругом не считается
    const dep = s.rel.dep && info[s.rel.dep] && info[s.rel.dep].s !== s ? s.rel.dep : null;
    if (s.rel.type !== "free") {
      if (dep) { pred = get(dep); if (pred) explicit = true; else warn[s.id] = CYC; }
      if (!pred && si > 0) { pred = get(t.stages[si - 1].id); if (!pred) warn[s.id] = CYC; }
    }
    busy.delete(key);
    return (anc[s.id] = { anchor: startFrom(s.rel, pred, 0), pred, explicit });
  };
  const work = (it) => {
    const { s, si, w, wi } = it;
    let p = null, explicit = false;
    // связь работы со своим же этапом не учитывается (интерфейс её не даёт; в старых графиках — как в v27) и кругом не считается
    const dep = w.rel.dep && w.rel.dep !== s.id && info[w.rel.dep] ? w.rel.dep : null;
    if (w.rel.type !== "free") {
      if (dep) { p = get(dep); if (p) explicit = true; else warn[w.id] = CYC; }
      if (!p && wi > 0) { p = get(s.works[wi - 1].id); if (!p) warn[w.id] = CYC; }
      // начало этапа нужно, только если работе не от чего отсчитываться (v30: раньше бралось всегда, и лишняя зависимость
      // давала ложный круг: этап после работы, которая ждёт работу этого этапа со своей связью)
      if (!p) { const A = anchorOf(s, si); if (A.cyc) warn[w.id] = CYC; p = { id: s.id, start: A.anchor, end: A.anchor, dur: 0 }; }
    }
    const start = startFrom(w.rel, p, 0);
    res[w.id] = { id: w.id, start, dur: w.dur, end: start + w.dur, predId: p ? p.id : null, predBar: bar(p), explicit };
  };
  const stage = (it) => {
    const { s, si } = it, A = anchorOf(s, si), anchor = A.anchor;
    let minS = Infinity, maxE = -Infinity;
    (s.works || []).forEach((w) => { const r = get(w.id); if (!r) return; minS = Math.min(minS, r.start); maxE = Math.max(maxE, r.end); });
    const has = maxE > -Infinity, st0 = has ? Math.min(anchor, minS) : anchor, en0 = has ? Math.max(anchor + s.dur, maxE) : anchor + s.dur;
    // у этапа свой срок; работы расширяют полосу этапа, только если выходят за неё
    res[s.id] = { id: s.id, start: st0, dur: en0 - st0, end: en0, anchor, span: false, predId: s.rel.type === "free" || !A.pred ? null : A.pred.id, predBar: bar(A.pred), explicit: A.explicit };
  };
  t.stages.forEach((s) => { get(s.id); (s.works || []).forEach((w) => get(w.id)); });
  let total = 0; Object.values(res).forEach((r) => (total = Math.max(total, r.end)));
  return { res, warn, total, cycle: cycles > 0, cycles };
}

/** Даты рабочих дней: dates[i] — i-й рабочий день от начала. */
export function workDates(start, n) {
  let cur = start || nextWorkday(today()); if (!isWorkday(cur)) cur = nextWorkday(cur);
  const out = [cur]; for (let i = 1; i < n; i++) out.push((cur = nextWorkday(cur)));
  return out;
}

export function amountOf(a, total) {
  if (!a || a.mode === "none" || !+a.value) return { rub: 0, pct: 0, has: false };
  if (a.mode === "rub") return { rub: +a.value, pct: total ? (+a.value / total) * 100 : 0, has: true };
  return { rub: total ? (total * +a.value) / 100 : 0, pct: +a.value, has: true };
}
const worksHaveAmounts = (st) => st.works.some((w) => w.amount.mode !== "none" && +w.amount.value);
function stageAmount(st, total) {
  if (st.amount.mode !== "none" && +st.amount.value && !worksHaveAmounts(st)) return { ...amountOf(st.amount, total), own: true };
  let r = 0, p = 0, has = false;
  st.works.forEach((w) => { const a = amountOf(w.amount, total); r += a.rub; p += a.pct; has = has || a.has; });
  return { rub: r, pct: p, has, own: false };
}

/** Работы графика: работы этапов, а этап без работ сам считается работой. */
export const leaves = (gpr) => ((gpr && gpr.stages) || []).flatMap((s) => ((s.works || []).length ? s.works.map((w) => ({ x: w, stage: s })) : [{ x: s, stage: s, solo: true }]));
/** Плановые даты строк: { id: { s, e } } (рабочие дни). */
export function planDates(gpr, start) {
  const { res, total } = resolve(gpr), dates = workDates(start, Math.max(1, total));
  const out = {};
  Object.values(res).forEach((r) => (out[r.id] = { s: dates[Math.min(r.start, dates.length - 1)], e: dates[Math.min(dates.length - 1, Math.max(r.start, r.end - 1))] }));
  return out;
}
/** Этап выполнен, когда выполнены все его работы. */
export const syncStageDone = (gpr) => gpr.stages.forEach((s) => { if ((s.works || []).length) s.done = s.works.every((w) => w.done); });
/** Сводка: всего работ, выполнено, просрочено (план закончился, а не выполнено). */
export function gprSummary(gpr, start) {
  if (!gpr || !gpr.stages || !gpr.stages.length) return { n: 0, done: 0, late: 0, end: null, cur: null };
  const L = leaves(gpr), PD = planDates(gpr, start), td = today();
  const late = L.filter((l) => !l.x.done && PD[l.x.id] && PD[l.x.id].e < td).length;
  const cur = gpr.stages.find((s) => !s.done);
  return { n: L.length, done: L.filter((l) => l.x.done).length, late, end: gprEnd(gpr, start), cur: cur ? cur.title : null };
}

/* ---------- редактор ---------- */
// v27 — вид по образцу «Включи систему» (knowledge/ui-rules.md). По умолчанию «Просмотр»: таблица слева (работа, ответственный,
// сумма) и шкала справа, правится только кружок «выполнено». Кнопка «Планирование» открывает правку: этапы, работы,
// связи, «Из шаблона», дни/недели, этапы/работы, столбцы; «Завершить планирование» возвращает просмотр.
// v28: шкала — все календарные дни подряд (суббота, воскресенье и праздники — как обычные дни, без своего цвета); график
// показывается целиком: без своей прокрутки по высоте, в «Просмотре» и «Неделях» — по ширине окна; «Дни» (только в
// планировании) — крупно, при длинном графике прокручиваются вбок. Работа вставляется в любое место: «+» слева у строки.
const ROW_H = 40, HEAD_H = 46, DW = { day: 48 };
const WD2 = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"], MON3 = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const AV = [["#332d1c", "#f0d98a"], ["#3a2430", "#f0a3c4"], ["#21302a", "#8fd8b0"], ["#2c2536", "#c9b2f2"], ["#382a20", "#f2b48a"], ["#2a2f22", "#cfe08a"]];
const sv = (p, w = 16, sw = 2) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICON = {
  pen: sv('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  plus: sv('<path d="M12 5v14M5 12h14"/>', 15, 2.2),
  link: sv('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>', 15),
  tpl: sv('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>', 15),
  cols: sv('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>', 15),
  check: sv('<path d="M20 6L9 17l-5-5"/>', 16, 2.4),
  tick: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#141416" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>',
  tickS: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>',
  chev: sv('<path d="M6 9l6 6 6-6"/>', 16),
  grip: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
  dots: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>',
};
/* ---------- шкала и шаг правки (v29; проверяются в tests/gpr.test.mjs) ---------- */
// шаг правки в столбцах шкалы: «Дни» — день; «Недели» — неделя (7 дней календаря, в шаблоне — 5 рабочих)
export const stepCols = (scale, tpl) => (scale === "week" ? (tpl ? 5 : 7) : 1);
// сдвиг мыши (в точках страницы) → сдвиг в столбцах, кратный шагу
export const snapCols = (px, dw, unit) => Math.round(px / dw / unit) * unit;
// конец полосы при растягивании: не левее начала; при шаге больше дня — только целыми шагами от прежнего конца
export function endColSnap(c0, c1, dc, unit) { let c = c1 + dc; if (unit > 1) while (c < c0) c += unit; return Math.max(c0, c); }
// При явном выборе недель и просмотр, и планирование показывают целые недели.
// Храним геометрию в днях, чтобы были точны даты и края полос внутри недели.
export const weeksHead = (plan, scale) => scale === "week";
export function weekAxis(need, avail, tpl, narrow) {
  const step = tpl ? 5 : 7, count = Math.ceil(need / step);
  const width = Math.max(narrow ? 42 : 36, Math.floor(avail / count));
  return { n: count * step, dw: width / step };
}
export function weekRange(monday, last, width) {
  const from = parse(monday), to = parse(last);
  const a = d(monday).slice(0, 5), b = d(last).slice(0, 5);
  const short = a.slice(0, 2) + "–" + b.slice(0, 2);
  const cross = from.getMonth() !== to.getMonth();
  const months = cross ? (width >= 54 ? MON3[from.getMonth()] + "–" + MON3[to.getMonth()] : a.slice(3) + "/" + b.slice(3)) : MON3[from.getMonth()];
  return { range: width >= 100 ? a + " – " + b : short, months };
}
export function durationLabel(days, weekly) {
  if (!weekly || days < 5) return days + " д";
  return Math.floor(days / 5) + " нед." + (days % 5 ? " " + days % 5 + " д" : "");
}
// Автоматическая шкала общего просмотра, когда дни не помещаются.
export function weekLabel(w, monday, last, newMonth) {
  if (w >= 106) return `<b>${d(monday).slice(0, 5)} – ${d(last).slice(0, 5)}</b>`;
  if (w >= 42) return `<b>${d(monday).slice(0, 5)}</b>`;
  const x = parse(monday);
  return `<b>${x.getDate()}</b><i>${newMonth ? MON3[x.getMonth()] : ""}</i>`;
}
// запас справа в «Просмотре» (столбцов шкалы): под подпись последней полосы («12 д») — около 30 точек, но шкала
// не мельче minDw точек на день (иначе появилась бы прокрутка) и не меньше 2 столбцов
export const viewTail = (base, avail, minDw) => Math.max(2, Math.min(Math.ceil((30 * base) / Math.max(1, avail - 30)), Math.floor(avail / minDw) - base));
// сроки в шаблоне графика (без дат): «день 3» или «дни 3–5»
export const tplRangeText = (start, dur) => (!dur ? "" : dur === 1 ? `день ${start + 1}` : `дни ${start + 1}–${start + dur}`);
// шкала из столбцов календаря: столбец рабочего дня и рабочий день в столбце (выходной или праздник — ближайший рабочий)
export function finishAxis(cols, dw, scroll) {
  const colOf = [], last = cols.length - 1; cols.forEach((c, i) => { if (c.wd != null) colOf[c.wd] = i; });
  const find = (c, step) => { for (let j = c; j >= 0 && j <= last; j += step) if (cols[j].wd != null) return cols[j].wd; return null; };
  return {
    cols, dw, w: cols.length * dw, scroll,
    colOfWd: (i) => (colOf[Math.max(0, i)] != null ? colOf[Math.max(0, i)] : last),
    // рабочий день в столбце c; выходной или праздник — ближайший рабочий вперёд (dir 1) или назад (dir −1)
    wdAt: (c, dir) => { c = Math.max(0, Math.min(last, c)); const a = find(c, dir < 0 ? -1 : 1); return a != null ? a : find(c, dir < 0 ? 1 : -1) || 0; },
  };
}

let cleanup = null;
/**
 * @param root  контейнер
 * @param opts  { gpr, start, total, onSave(gpr), onStart(date), onDone(x, on), people:[{id,name}], readOnly, money, tpl, actions, services, fromTpl() }
 */
export function gprEditor(root, opts) {
  if (cleanup) cleanup();
  const T = opts.gpr && opts.gpr.stages ? opts.gpr : { stages: [] };
  T.stages.forEach((s) => { s.works = s.works || []; });
  const RO = !!opts.readOnly, MONEY = opts.money !== false, narrow = window.innerWidth < 700, TPL = !!opts.tpl;
  const CAN_DONE = !RO && !TPL;
  const lsGet = (k, def) => { try { return localStorage.getItem(k) || def; } catch (e) { return def; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  // вид у каждого свой (на этом устройстве): дни или недели, этапы или работы, столбцы
  const ui = { mode: TPL && !RO ? "plan" : "view", scale: lsGet("tr_gprscale", "day") === "week" ? "week" : "day", view: lsGet("tr_gprview2", "works") === "stages" ? "stages" : "works",
    fold: new Set(), sel: null, picking: false, pick: new Set(), last: null, linkMode: false, linkSrc: null, pop: null, scrolled: false,
    cols: (() => { const def = { who: true, amt: true, dates: true, dur: false }; try { return { ...def, ...JSON.parse(lsGet("tr_gprcols", "{}")) }; } catch (e) { return def; } })() };
  const PLAN = () => ui.mode === "plan";
  const totalSum = MONEY ? Number(opts.total) || 0 : 0;
  const people = opts.people || [];
  // имя хранится как «Фамилия Имя Отчество»: показываем «Имя Ф.», в кружке — буква имени
  const nm = (n) => String(n || "").trim().split(/\s+/).filter(Boolean);
  const short = (n) => { const a = nm(n); return a.length > 1 ? `${a[1]} ${a[0][0]}.` : a[0] || ""; };
  const letter = (n) => { const a = nm(n); return ((a.length > 1 ? a[1] : a[0] || "?")[0] || "?").toUpperCase(); };
  const personOf = (id) => people.find((x) => x.id === id) || null;
  const nameOf = (id) => { const p = personOf(id); return p ? short(p.name) : ""; };
  const avatar = (id) => { const p = personOf(id); if (!p) return `<span class="gp-av none">?</span>`; const c = AV[Math.max(0, people.indexOf(p)) % AV.length]; return `<span class="gp-av" style="background:${c[0]};color:${c[1]}">${esc(letter(p.name))}</span>`; };
  const colItems = [["who", "Ответственный"], ...(MONEY ? [["amt", "Сумма"]] : []), ["dates", "Сроки"], ["dur", "Длительность"]];
  let saveT = null;
  const save = () => { if (RO) return; clearTimeout(saveT); saveT = setTimeout(() => { saveT = null; opts.onSave(JSON.parse(JSON.stringify(T))); }, 500); };

  const flatRows = () => { const out = []; T.stages.forEach((s, si) => { out.push({ kind: "stage", ref: s, stage: s, si }); s.works.forEach((w, wi) => out.push({ kind: "work", ref: w, stage: s, si, wi })); }); return out; };
  const findRow = (id) => flatRows().find((r) => r.ref.id === id) || null;
  const getRef = (id) => { const r = findRow(id); return r ? r.ref : null; };
  const titleOf = (id) => { const r = findRow(id); return r ? r.ref.title || (r.kind === "stage" ? "Этап" : "Работа") : "?"; };
  const predLabel = (row) => {
    const x = row.ref;
    if (x.rel.dep && getRef(x.rel.dep)) return `«${titleOf(x.rel.dep)}»`;
    if (row.kind === "stage") return row.si > 0 ? "предыдущего этапа" : null;
    return row.wi === 0 ? "начала этапа" : "предыдущей работы";
  };
  const relText = (row) => {
    const x = row.ref, pl = predLabel(row);
    if (x.rel.type === "free") return `свободно: день ${x.rel.day || 1}`;
    if (!pl) return "с 1-го дня";
    if (row.kind === "work" && row.wi === 0 && !x.rel.dep) return x.rel.type === "lag" ? `на ${(x.rel.days || 0) + 1}-й день этапа` : "в начале этапа";
    if (x.rel.type === "lag") return `на ${(x.rel.days || 0) + 1}-й день ${pl}`;
    return `${REL_TEXT[x.rel.type]} ${pl}`;
  };

  root.innerHTML = `<div class="gp-head" data-head></div><div class="gp-bulk" data-bulk hidden></div>
    <div class="gp-wrap gp-hd" data-ghd hidden><div class="gp-body" data-ghb></div></div><div class="gp-wrap${narrow ? " gp-narrow" : ""}" data-gw><div class="gp-body" data-gb></div></div>
    <div class="gp-menu" data-menu hidden></div>`;
  const head = root.querySelector("[data-head]"), gw = root.querySelector("[data-gw]"), body = root.querySelector("[data-gb]"), menu = root.querySelector("[data-menu]"), bulk = root.querySelector("[data-bulk]");
  // v31: в «Днях» график листается вбок, а шапка с датами нарисована отдельно над ним (hd, см. renderGrid): прилипает к верху окна
  // и двигается вбок вместе с графиком; колесо вбок (или с Shift) над шапкой листает график
  const hd = root.querySelector("[data-ghd]"), hdb = root.querySelector("[data-ghb]");
  gw.addEventListener("scroll", () => { if (!hd.hidden) hd.scrollLeft = gw.scrollLeft; }, { passive: true });
  hd.addEventListener("wheel", (e) => { const dx = e.deltaX || (e.shiftKey ? e.deltaY : 0); if (!dx) return; e.preventDefault(); gw.scrollLeft += dx; }, { passive: false });

  function render() { renderGrid(); renderHead(); save(); }

  /* --- шапка: «Выполнено N из M» и «Планирование»; в планировании — панель правки --- */
  const segH = (key, items, cur) => `<div class="seg sm" role="group">${items.map(([v, l]) => `<button type="button" data-${key}="${v}" aria-pressed="${cur === v}"${cur === v ? ' class="on"' : ""}>${l}</button>`).join("")}</div>`;
  function renderHead() {
    closePop();
    const scaleSeg = segH("s", [["day", "Дни"], ["week", "Недели"]], ui.scale);
    if (!PLAN()) {
      const L = leaves(T), dn = L.filter((l) => l.x.done).length, pct = L.length ? Math.round((dn / L.length) * 100) : 0;
      head.className = "gp-head";
      head.innerHTML = `${TPL || !L.length ? "" : `<div class="gp-prog"><b>Выполнено ${dn} из ${L.length}</b><span class="gp-pb" aria-hidden="true"><i style="width:${pct}%"></i></span><span class="gp-pct">${pct}%</span></div>`}
        <span class="grow"></span>${RO ? "" : `<button type="button" class="btn primary" data-mode="plan">${ICON.pen}Планирование</button>`}`;
      return;
    }
    head.className = "gp-head plan";
    head.innerHTML = `<span class="gp-pl">${ICON.pen}Планирование</span>
      <button type="button" class="btn sm" data-addstage>${ICON.plus}Этап</button>
      <button type="button" class="btn sm" data-linkmode aria-pressed="${ui.linkMode}">${ICON.link}Связать</button>
      ${opts.fromTpl ? `<button type="button" class="btn sm" data-fromtpl>${ICON.tpl}Из шаблона</button>` : ""}
      <span class="gp-sep" aria-hidden="true"></span>${scaleSeg}
      ${segH("v", [["stages", "Этапы"], ["works", "Работы"]], ui.view)}
      ${narrow ? "" : `<div class="gp-dd"><button type="button" class="btn sm" data-pop="cols" aria-expanded="false">${ICON.cols}Столбцы<i aria-hidden="true">▾</i></button></div>`}
      <div class="gp-dd"><button type="button" class="btn sm" data-pop="more" aria-expanded="false">Ещё<i aria-hidden="true">▾</i></button></div>
      <span class="grow"></span>${TPL ? "" : `<button type="button" class="btn primary" data-mode="view">${ICON.check}Завершить планирование</button>`}`;
  }
  function openPop(kind, btn) {
    if (ui.pop === kind) return closePop();
    closePop();
    const p = document.createElement("div");
    p.className = "gp-pop"; p.dataset.popbox = kind;
    if (kind === "cols") p.innerHTML = `<div class="gp-pop-t">Показывать столбцы</div>${colItems.map(([k, l]) => `<label class="gp-pop-o"><input type="checkbox" data-col="${k}"${ui.cols[k] ? " checked" : ""}>${l}</label>`).join("")}`;
    else p.innerHTML = `${TPL ? "" : `<label class="gp-pop-r"><span>Начало работ</span><input type="date" data-start value="${esc(opts.start || "")}"></label><div class="sep"></div>`}
      <button type="button" data-linkall>Связать все сроки</button><button type="button" data-unlinkall>Отвязать все сроки</button>
      <button type="button" data-pickmode>${ui.picking ? "Закончить выбор" : "Выбрать несколько строк"}</button>
      ${(opts.actions || []).map((a, i) => `<div class="sep"></div><button type="button" data-act2="${i}">${esc(a.label)}</button>`).join("")}`;
    btn.parentElement.appendChild(p); btn.setAttribute("aria-expanded", "true"); ui.pop = kind;
    const r = p.getBoundingClientRect(); if (r.right > innerWidth - 8) { p.style.left = "auto"; p.style.right = "0"; }
  }
  function closePop() { head.querySelectorAll("[data-popbox]").forEach((p) => p.remove()); head.querySelectorAll("[data-pop]").forEach((b) => b.setAttribute("aria-expanded", "false")); ui.pop = null; }

  /* --- выбор нескольких строк и действия над ними --- */
  // v28: в виде «Этапы» работы тоже видны — без полос и сроков; скрыть работы этапа — стрелкой у этапа
  const visRows = () => flatRows().filter((r) => r.kind === "stage" || !ui.fold.has(r.stage.id));
  const pickedRows = () => flatRows().filter((r) => ui.pick.has(r.ref.id));
  const pickedLeaves = () => leaves(T).map((l) => l.x).filter((x) => ui.pick.has(x.id));
  function togglePick(id, range) {
    const vis = visRows().map((r) => r.ref.id), on = range || !ui.pick.has(id);
    const i0 = vis.indexOf(ui.last), i1 = vis.indexOf(id);
    const ids = range && i0 >= 0 && i1 >= 0 ? vis.slice(Math.min(i0, i1), Math.max(i0, i1) + 1) : [id];
    ids.forEach((k) => {
      const r = findRow(k); if (!r) return;
      [k, ...(r.kind === "stage" ? r.ref.works.map((w) => w.id) : [])].forEach((q) => (on ? ui.pick.add(q) : ui.pick.delete(q)));
      if (!on && r.kind === "work") ui.pick.delete(r.stage.id);
    });
    ui.last = id; ui.picking = true; renderGrid(); renderBulk();
  }
  function renderBulk() {
    if (!ui.picking) { bulk.hidden = true; bulk.innerHTML = ""; return; }
    const n = pickedLeaves().length, dis = n ? "" : " disabled";
    bulk.hidden = false;
    bulk.innerHTML = `<b>Выбрано работ: ${n}</b>${TPL ? "" : `<button class="btn sm" data-bk="done"${dis}>✓ Выполнено</button><button class="btn sm" data-bk="undone"${dis}>Не выполнено</button>`}<button class="btn sm" data-bk="link"${dis}>Связать</button><button class="btn sm" data-bk="unlink"${dis}>Отвязать</button>${people.length ? `<select data-bkwho aria-label="Ответственный для выбранных"${dis}><option value="">Ответственный…</option>${people.map((p) => `<option value="${p.id}">${esc(short(p.name))}</option>`).join("")}<option value="-">— убрать —</option></select>` : ""}<span class="grow"></span><button class="btn sm ghost" data-bk="all">Выбрать все</button>${n ? `<button class="btn sm ghost" data-bk="none">Снять выбор</button>` : ""}<button class="btn sm" data-bk="exit">Готово</button>`;
  }
  function bulkAct(a) {
    if (a === "enter") { ui.picking = true; renderGrid(); return renderBulk(); }
    if (a === "exit") { ui.picking = false; ui.pick.clear(); ui.last = null; renderGrid(); return renderBulk(); }
    if (a === "all") { flatRows().forEach((r) => ui.pick.add(r.ref.id)); renderGrid(); return renderBulk(); }
    if (a === "none") { ui.pick.clear(); renderGrid(); return renderBulk(); }
    if (a === "done" || a === "undone") {
      const on = a === "done"; let k = 0;
      pickedLeaves().forEach((x) => { if (!!x.done === on) return; x.done = on; k++; if (opts.onDone) opts.onDone(x, on); });
      syncStageDone(T); render(); renderBulk();
      return toast(k ? `${on ? "Отмечено выполненными" : "Снята отметка"}: ${k} ${plural(k, ["работа", "работы", "работ"])}` : "Ничего не изменилось");
    }
    if (a === "link") { linkAll(pickedRows()); return renderBulk(); }
    if (a === "unlink") { unlinkAll(pickedRows()); return renderBulk(); }
  }

  /* --- шкала (v28): все календарные дни подряд, рабочий день i графика стоит в своём столбце. Выходные и праздники — обычные
     столбцы без своего цвета (длительности по-прежнему в рабочих днях). «Просмотр» и «Недели» — весь график по ширине окна,
     «Дни» — 48 точек на день; если не влезает — прокрутка вбок (только в планировании). --- */
  let LW = 0, COLS = null, AX = null, lastW = 0, reflow = false;
  const FIT = () => !PLAN() || ui.scale === "week";
  // шаг перетаскивания и растягивания в столбцах шкалы: день; в «Неделях» — неделя (7 дней календаря, в шаблоне — 5 рабочих)
  const STEP = () => stepCols(ui.scale, TPL);
  const WKS = () => weeksHead(PLAN(), ui.scale);
  const colSet = () => {
    const P = PLAN();
    if (narrow) return { lead: P ? (ui.picking ? 80 : 56) : 40, name: P ? (WKS() ? 148 : 190) : 150, who: 0, amt: 0, dts: 0, dur: 0 };
    const compactWeek = P && WKS() && gw.clientWidth < 1220;
    return { lead: P ? (ui.picking ? 96 : 72) : 44, name: compactWeek ? 200 : 300, who: ui.cols.who ? 140 : 0, amt: MONEY && ui.cols.amt ? (compactWeek ? 125 : P ? 150 : 112) : 0, dts: P && ui.cols.dates ? 116 : 0, dur: P && ui.cols.dur ? 80 : 0 };
  };
  function axis(total) {
    const P = PLAN(), cw = gw.clientWidth || 1000, avail = Math.max(narrow ? 100 : 200, cw - LW - 2);
    let first = null, s0 = null, base;
    if (TPL) base = total;
    else {
      s0 = workDates(opts.start, 1)[0];
      first = addDays(s0, -((parse(s0).getDay() + 6) % 7)); // понедельник недели начала
      let last = total ? workDates(s0, total)[total - 1] : s0;
      const td = today();
      if (!P && td > last && td <= addDays(last, 14)) last = td; // график недавно закончился — «сегодня» тоже видно
      base = Math.round((parse(last) - parse(first)) / 864e5) + 1;
    }
    // запас справа: в планировании — чтобы было куда тянуть полосу (в «Неделях» — не меньше трёх недель, чтобы последнюю
    // полосу можно было удлинить на неделю-другую); в просмотре — под подпись последней полосы (viewTail, около 30 точек)
    const minDw = narrow ? 3 : 2.5;
    const tail = P ? Math.max(ui.scale === "week" ? (TPL ? 15 : 21) : 5, Math.ceil(total * 0.15)) : viewTail(base, avail, minDw);
    const need = Math.max(base + tail, 7);
    let dw = DW.day;
    if (FIT()) { dw = avail / need; dw = dw >= 6 ? Math.floor(dw) : Math.max(minDw, dw); }
    let n = Math.max(need, Math.floor(avail / dw));
    if (WKS()) ({ n, dw } = weekAxis(need, avail, TPL, narrow));
    const scroll = n * dw > avail + 1;
    if (TPL) return { ...finishAxis(Array.from({ length: n }, (_, i) => ({ wd: i, date: null, wk: Math.floor(i / 5) })), dw, scroll), cw };
    const cols = []; let cur = first, k = 0;
    for (let i = 0; i < n; i++) {
      const work = cur >= s0 && isWorkday(cur);
      cols.push({ date: cur, dow: parse(cur).getDay(), wd: work ? k : null });
      if (work) k++;
      cur = addDays(cur, 1);
    }
    return { ...finishAxis(cols, dw, scroll), cw };
  }
  const dateOfWd = (i) => (TPL ? null : AX.cols[AX.colOfWd(i)].date);
  const wdLabel = (i) => (TPL ? `день ${i + 1}` : d(workDates(opts.start, i + 1)[i]));
  const daysAgo = (s) => Math.max(1, Math.round((parse(today()) - parse(s)) / 864e5));
  const rangeText = (r) => (!r.dur ? "" : TPL ? tplRangeText(r.start, r.dur) : `${d(dateOfWd(r.start)).slice(0, 5)}–${d(dateOfWd(r.end - 1)).slice(0, 5)}`);
  // полоса: от первого до последнего своего столбца, с маленьким отступом (на мелкой шкале — меньше)
  const barPad = () => Math.min(2, AX.dw / 6);
  const barBox = (r) => { const p = barPad(), c0 = AX.colOfWd(r.start), c1 = AX.colOfWd(r.end - 1); return { x: c0 * AX.dw + p, w: Math.max(4, (c1 - c0 + 1) * AX.dw - 2 * p) }; };
  const groups = (cols, keyOf) => { const g = []; cols.forEach((c) => { const key = keyOf(c), l = g[g.length - 1]; if (!l || l.key !== key) g.push({ key, a: c, b: c, n: 1 }); else { l.b = c; l.n++; } }); return g; };
  // подписи шкалы — по ширине дня: число и день недели → только число → недели → месяцы
  function headCells() {
    const { cols, dw } = AX, td = today(), cell = (w, cls, inner) => `<div class="hc${cls}" style="width:${w}px">${inner}</div>`;
    if (WKS()) {
      const size = TPL ? 5 : 7, width = Math.round(dw * size);
      let labels = "";
      for (let i = 0; i < cols.length; i += size) {
        const number = i / size + 1, start = cols[i].date, end = cols[i + size - 1].date;
        const label = TPL ? { range: number, months: width >= 54 ? "неделя" : "нед." } : weekRange(start, end, width);
        const title = "Неделя " + number + (TPL ? "" : " · " + d(start) + " – " + d(end));
        const active = !TPL && start <= td && td <= end;
        labels += cell(width, " wk gp-week-range" + (width < 52 ? " tight" : "") + (active ? " td" : ""),
          `<b title="${esc(title)}">${label.range}</b><i>${!TPL && width >= 100 ? "Неделя " + number : label.months}</i>`);
      }
      return labels;
    }
    if (TPL) {
      if (dw >= 20) return cols.map((c) => cell(dw, "", `<b>${c.wd + 1}</b><i>${c.wd % 5 === 0 && dw * 5 >= 40 ? "нед " + (c.wk + 1) : ""}</i>`)).join("");
      return groups(cols, (c) => c.wk).map((g) => cell(g.n * dw, " wk", `<b>${g.n * dw >= 52 ? "нед. " + (g.key + 1) : g.key + 1}</b>`)).join("");
    }
    if (dw >= 20) {
      // под первым числом месяца (и в первом столбце) — «дек», «янв» вместо дня недели; отдельной строки с месяцем нет
      let pm = -1;
      return cols.map((c) => { const x = parse(c.date), m = x.getMonth(), nm = m !== pm; pm = m; return cell(dw, `${c.date === td ? " td" : ""}${nm ? " mon" : ""}`, `<b>${x.getDate()}</b><i>${nm ? MON3[m] : dw >= 26 ? WD2[c.dow] : ""}</i>`); }).join("");
    }
    const has = (g) => g.a.date <= td && td <= g.b.date;
    if (dw >= 6) {
      // неделя: широкая — «07.12 – 13.12», средняя — «07.12», узкая — число понедельника, а под первым понедельником месяца — «янв»
      let pm = -1;
      return groups(cols, (c) => addDays(c.date, -((c.dow + 6) % 7))).map((g) => {
        const w = g.n * dw, m = parse(g.key).getMonth(), nm = m !== pm; pm = m;
        return cell(w, ` wk${w < 42 ? " wkn" : ""}${has(g) ? " td" : ""}`, weekLabel(w, g.key, g.b.date, nm));
      }).join("");
    }
    return groups(cols, (c) => c.date.slice(0, 7)).map((g) => { const x = parse(g.a.date); return cell(g.n * dw, ` wk${has(g) ? " td" : ""}`, `<b>${g.n * dw >= 34 ? MON3[x.getMonth()] + (g.n * dw >= 62 ? " " + String(x.getFullYear()).slice(2) : "") : ""}</b>`); }).join("");
  }

  function renderGrid() {
    const sl = gw.scrollLeft, P = PLAN();
    COLS = colSet(); LW = COLS.lead + COLS.name + COLS.who + COLS.amt + COLS.dts + COLS.dur;
    const { res, total } = resolve(T);
    AX = axis(total);
    const dw = AX.dw, td = today();
    gw.classList.toggle("gp-plan", P); gw.classList.toggle("gp-wk", dw < 20 || WKS()); gw.classList.toggle("gp-nogrid", dw < 4 && !WKS()); gw.classList.toggle("gp-scroll", !!AX.scroll); gw.classList.toggle("gp-picking", P && ui.picking); gw.classList.toggle("gp-linkmode", P && ui.linkMode);
    body.style.cssText = `--rh:${ROW_H}px;--lw:${LW}px;--gw:${AX.w}px;--dw:${dw}px;--wk:${(TPL ? 5 : 7) * dw}px;--c-lead:${COLS.lead}px;--c-name:${COLS.name}px;--c-amt:${COLS.amt}px`;
    const rows = visRows(), geo = {};
    const L = leaves(T), sumAll = MONEY ? L.reduce((a, l) => a + amountOf(l.x.amount, totalSum).rub, 0) : 0;
    const hh = `<div class="gr ghead"><div class="gl"><div class="c lead">${P && ui.picking ? `<input type="checkbox" class="pk" data-pickall aria-label="Выбрать все"${rows.length && rows.every((r) => ui.pick.has(r.ref.id)) ? " checked" : ""}>` : ""}</div>
      <div class="c title"><b>${ui.view === "stages" ? "Сроки по этапам" : "Этапы и работы"}</b><span>${L.length} ${plural(L.length, ["работа", "работы", "работ"])}${sumAll ? " · " + rub(sumAll) : ""}</span></div>
      ${COLS.who ? `<div class="c who">Ответственный</div>` : ""}${COLS.amt ? `<div class="c amt">Сумма</div>` : ""}${COLS.dts ? `<div class="c dts">Сроки</div>` : ""}${COLS.dur ? `<div class="c dur">Длит., дн.</div>` : ""}</div>
      <div class="grt">${headCells()}</div></div>`;
    // прокрутка вбок (компьютер): шапка — в hd над графиком, в графике на её месте пустая строка той же высоты (стрелки и «сегодня» не сдвигаются)
    const OUT = rows.length > 0 && !!AX.scroll && !matchMedia("(max-width:860px)").matches;
    let h = OUT ? `<div class="gr ghead" aria-hidden="true"></div>` : hh;
    const active = T.stages.find(s => !s.done);
    rows.forEach((row) => (h += rowHtml(row, res, geo, td, active)));
    if (!rows.length) h = `<div class="gp-empty">Графика пока нет.${RO ? "" : ` <button type="button" class="btn primary" data-addstage>${ICON.plus}Добавить первый этап</button>`}</div>`;
    else {
      const ti = TPL ? -1 : AX.cols.findIndex((c) => c.date >= td), exact = ti >= 0 && AX.cols[ti].date === td;
      if (ti > 0 || exact) h += `<div class="gp-now" style="left:${LW + ti * dw + (exact ? Math.floor(dw / 2) : 0)}px"></div>`;
      if (ti >= 0 && !ui.scrolled && AX.scroll) {
        ui.scrolled = true;
        const pos = WKS() ? (Math.floor(ti / 7) - 1) * 7 : ti - 3;
        const current = AX;
        requestAnimationFrame(() => { if (current === AX) gw.scrollLeft = Math.max(0, pos * dw); });
      }
    }
    body.innerHTML = h;
    if (rows.length && P) drawConnectors(res, rows, geo);
    hd.className = ["gp-wrap", "gp-hd", ...[...gw.classList].filter((c) => c !== "gp-wrap" && c !== "gp-scroll")].join(" "); hd.hidden = !OUT;
    hdb.style.cssText = body.style.cssText; hdb.innerHTML = OUT ? hh : "";
    gw.scrollLeft = sl; lastW = gw.clientWidth;
    if (OUT) { hdb.style.minWidth = gw.scrollWidth + "px"; hd.scrollLeft = gw.scrollLeft; }
    // пока рисовали, ширина могла измениться (появилась полоса прокрутки страницы) — пересчитать шкалу один раз
    if (lastW && Math.abs(lastW - AX.cw) > 1 && !reflow) { reflow = true; try { renderGrid(); } finally { reflow = false; } }
  }
  function rowHtml(row, res, geo, td, active) {
    const P = PLAN(), r = res[row.ref.id], x = row.ref, isS = row.kind === "stage", hasW = isS && x.works.length > 0;
    const endD = !TPL && r.dur > 0 ? dateOfWd(r.end - 1) : null, startD = !TPL && r.dur > 0 ? dateOfWd(r.start) : null;
    const lateW = (w) => { const q = res[w.id]; return !w.done && q && q.dur > 0 && dateOfWd(q.end - 1) < td; };
    const late = !TPL && !x.done && r.dur > 0 && (hasW ? x.works.some(lateW) : endD < td);
    const now = !TPL && !x.done && r.dur > 0 && (isS ? x === active : !late && startD <= td && td <= endD);
    const nm = esc(x.title) || (isS ? "Этап" : "Работа");
    const SV = ui.view === "stages", noBar = SV && !isS; // «Этапы»: у работ нет полос и сроков, у этапа — полная полоса
    // слева: кружок «выполнено» (просмотр) или «+» и ручка перетаскивания (планирование)
    let lead = "";
    if (P) {
      if (ui.picking) lead += `<input type="checkbox" class="pk" data-pick="${x.id}"${ui.pick.has(x.id) ? " checked" : ""} aria-label="Выбрать: ${esc(x.title || "строка")}">`;
      const tip = isS ? "Добавить работу в начало этапа" : "Добавить работу ниже";
      lead += `<button type="button" class="gp-plus" data-ins="${x.id}" aria-label="${tip}" title="${tip}">${ICON.plus}</button><button type="button" class="gp-grip" data-grip="${x.id}" title="Переместить: перетащите вверх или вниз или нажмите" aria-label="Переместить ${isS ? "этап" : "работу"}: ${esc(x.title || "")}">${ICON.grip}</button>`;
    } else if (!hasW && !TPL) {
      const cls = `gp-ck${x.done ? " on" : late ? " late" : ""}`, inner = `<span>${x.done ? ICON.tick : ""}</span>`;
      lead = CAN_DONE ? `<button type="button" class="${cls}" data-done="${x.id}" aria-pressed="${!!x.done}" aria-label="${x.done ? "Вернуть в работу" : "Закрыть работу"}: ${esc(x.title || "")}">${inner}</button>` : `<span class="${cls} ro" role="img" aria-label="${x.done ? "Выполнено" : "Не выполнено"}">${inner}</span>`;
    }
    const guide = !isS ? `<i class="gp-tree${row.wi === row.stage.works.length - 1 ? " last" : ""}" aria-hidden="true"></i>` : "";
    let title;
    if (P) title = `${guide}<span class="ttl fld${x.title ? "" : " ph"}" data-edit="${x.id}" title="${esc(x.title)}">${esc(x.title) || (isS ? "Название этапа" : "Название работы")}</span><button type="button" class="gp-more" data-more="${x.id}" aria-label="Ещё действия: ${esc(x.title || "строка")}">${ICON.dots}</button>`;
    else if (isS) { const open = !ui.fold.has(x.id); title = `${hasW ? `<button type="button" class="gp-fold" data-fold="${x.id}" aria-expanded="${open}" aria-label="${open ? "Свернуть" : "Показать работы"}: ${esc(x.title || "этап")}">${ICON.chev}</button>` : `<span class="gp-fold-sp"></span>`}<span class="ttl" title="${esc(x.title)}">${nm}</span>`; }
    else title = `${guide}<span class="ttl" title="${esc(x.title)}">${nm}</span>`;
    let who = "";
    if (COLS.who && !hasW) {
      if (P) who = `<select data-f="who" data-id="${x.id}" class="${x.who ? "" : "none"}" aria-label="Ответственный"><option value="">Не назначен</option>${people.map((p) => `<option value="${p.id}"${p.id === x.who ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select>`;
      else who = x.who && personOf(x.who) ? `${avatar(x.who)}<span class="gp-wn">${esc(nameOf(x.who))}</span>` : `${avatar(null)}<span class="gp-wn none">Не назначен</span>`;
    }
    let amt = "";
    if (COLS.amt) {
      if (hasW && worksHaveAmounts(x)) { const a = stageAmount(x, totalSum); amt = `<span class="calc-t b">${a.rub ? rub(a.rub) : fmtP(a.pct)}</span>`; }
      else if (!P) { const a = amountOf(x.amount, totalSum); amt = a.has ? `<span class="calc-t${isS ? " b" : ""}">${a.rub ? rub(a.rub) : fmtP(a.pct)}</span>` : ""; }
      else if (x.amount.mode === "none") amt = `<button type="button" class="lnk-b amt-add" data-amtadd="${x.id}">+ сумма</button>`;
      else {
        const a = x.amount; let calc = "";
        if (a.mode === "rub" && +a.value && totalSum) calc = `= ${fmtP((+a.value / totalSum) * 100)}`;
        if (a.mode === "pct" && +a.value && totalSum) calc = `= ${rub((totalSum * a.value) / 100)}`;
        amt = `<span class="join"><input class="num" data-f="amt" data-id="${x.id}" type="number" min="0" step="${a.mode === "pct" ? 0.5 : 1}" value="${a.value || ""}" aria-label="Сумма"><select data-f="amtmode" data-id="${x.id}" aria-label="Рубли или проценты"><option value="rub"${a.mode === "rub" ? " selected" : ""}>₽</option><option value="pct"${a.mode === "pct" ? " selected" : ""}>%</option><option value="none">—</option></select></span>${calc ? `<span class="calc">${calc}</span>` : ""}`;
      }
    }
    const trange = rangeText(r);
    const dts = COLS.dts && !noBar ? trange : "";
    const dur = !COLS.dur || noBar ? "" : hasW && !SV ? `<span class="muted">${r.dur}</span>` : `<input class="num" type="number" min="1" max="999" data-f="dur" data-id="${x.id}" value="${hasW ? r.dur : x.dur}" aria-label="Длительность, рабочих дней">`;
    // полоса: светлая кремовая; идёт — золотая; выполнено — зелёная; просрочено — красная; этап — сводка с долей выполненного
    let bar = "";
    if (r.dur > 0 && !noBar) {
      const { x: bx, w: bw } = barBox(r);
      geo[x.id] = { x: bx, w: bw };
      const tip = `${x.title || (isS ? "Этап" : "Работа")}: ${trange}, ${daysText(r.dur)}${!hasW && nameOf(x.who) ? " · " + nameOf(x.who) : ""}${P ? ". Начало: " + relText(row) : ""}${x.done ? " · выполнено" : ""}`;
      const sel = P && ui.sel === x.id ? " sel" : "", src = ui.linkSrc === x.id ? " src" : "";
      const stc = x.done ? " done" : now ? " now" : late ? " late" : "";
      if (hasW && !SV) {
        const pct = Math.round((x.works.filter((w) => w.done).length / x.works.length) * 100);
        bar = `<div class="bar sb${stc}${sel}${src}" data-bar="${x.id}" style="left:${bx}px;width:${bw}px" title="${esc(tip)}"><i style="width:${pct}%"></i>${x.done && bw >= 16 ? ICON.tickS : ""}</div>`;
      } else {
        // этап в виде «Этапы» — полная полоса (тянется и двигается, как работа); зелёная часть — доля выполненных работ
        const pr = hasW ? `<i class="pr" style="width:${Math.round((x.works.filter((w) => w.done).length / x.works.length) * 100)}%"></i>` : "";
        bar = `<div class="bar${isS && SV ? " stg" : ""}${stc}${P && x.rel.type === "free" ? " free" : ""}${sel}${src}" data-bar="${x.id}" style="left:${bx}px;width:${bw}px" title="${esc(tip)}">${pr}${x.done && bw >= 16 ? ICON.tickS : ""}${P ? `<span class="rz" data-rz="${x.id}"></span>` : ""}</div>`;
        const lx = bx + bw + (P ? 24 : 6);
        bar += `<span class="blb${late && !P ? " late" : ""}" style="left:${lx}px;max-width:${Math.max(0, AX.w - lx)}px">${durationLabel(r.dur, WKS())}${late && !P ? ` · просрочено ${daysAgo(endD)} дн.` : ""}</span>`;
      }
      if (P) bar += `<span class="lk" data-lk="${x.id}" style="left:${bx + bw + 5}px" title="Потяните к другой строке — связь"></span>`;
    }
    return `<div class="gr ${row.kind}${hasW ? " has-w" : ""}${x.done ? " is-done" : ""}${late ? " is-late" : ""}${ui.pick.has(x.id) ? " picked" : ""}" data-row="${x.id}" data-kind="${row.kind}">
      <div class="gl"><div class="c lead">${lead}</div><div class="c title">${title}</div>${COLS.who ? `<div class="c who">${who}</div>` : ""}${COLS.amt ? `<div class="c amt">${amt}</div>` : ""}${COLS.dts ? `<div class="c dts${late ? " late" : ""}">${dts}</div>` : ""}${COLS.dur ? `<div class="c dur">${dur}</div>` : ""}</div>
      <div class="grt">${bar}</div></div>`;
  }

  function drawConnectors(res, rows, geo) {
    const idx = {}; rows.forEach((r, i) => (idx[r.ref.id] = i));
    const y = (id) => HEAD_H + idx[id] * ROW_H + ROW_H / 2;
    let paths = "", caps = "";
    const pad = barPad(), xs = (i) => AX.colOfWd(i) * AX.dw + pad, xe = (i) => (AX.colOfWd(i) + 1) * AX.dw - pad;
    rows.forEach((row) => {
      const id = row.ref.id, r = res[id]; if (!r || !r.predId || idx[r.predId] == null || !geo[id] || !geo[r.predId] || !r.predBar) return;
      if (row.kind === "work" && r.predId === row.stage.id && !r.explicit) return; // первая работа начинается вместе с этапом
      if (row.kind === "stage" && ui.view === "works" && !r.explicit) return; // цепочка этапов видна в режиме «Этапы»
      const type = row.ref.rel.type, c = r.explicit ? "explicit" : "", p = r.predBar;
      const toX = geo[id].x, toY = y(id), fromY = y(r.predId), fromX = type === "after" ? (p.dur > 0 ? xe(p.end - 1) : xs(p.start)) : toX, bh = 22;
      if (type === "after" && Math.abs(toX - fromX) >= 2) {
        paths += toX >= fromX + 4 ? `<path class="${c}" d="M${fromX},${fromY} H${fromX + 6} V${toY} H${toX - 1}"/>` : `<path class="${c}" d="M${fromX},${fromY} H${fromX + 8} V${toY - bh / 2 - 4} H${toX - 8} V${toY} H${toX - 1}"/>`;
        caps += `<polygon class="${c}" points="${toX},${toY} ${toX - 6},${toY - 4} ${toX - 6},${toY + 4}"/>`;
      } else if (Math.abs(toY - fromY) > ROW_H / 2) {
        const sy = fromY + (toY > fromY ? bh / 2 : -bh / 2), ey = toY + (toY > fromY ? -bh / 2 : bh / 2);
        paths += `<path class="${c}" d="M${fromX},${sy} V${ey}"/>`;
        caps += toY > fromY ? `<polygon class="${c}" points="${fromX},${ey} ${fromX - 4},${ey - 6} ${fromX + 4},${ey - 6}"/>` : `<polygon class="${c}" points="${fromX},${ey} ${fromX - 4},${ey + 6} ${fromX + 4},${ey + 6}"/>`;
      }
    });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "conn"); svg.setAttribute("width", AX.w); svg.setAttribute("height", HEAD_H + rows.length * ROW_H);
    svg.innerHTML = paths + caps + '<path class="temp" data-temp d="" style="display:none"/>';
    body.appendChild(svg);
  }

  /* --- правки --- */
  function startEdit(id) {
    const span = body.querySelector(`[data-edit="${id}"]`); if (!span) return;
    const row = findRow(id), x = row.ref, inp = document.createElement("input");
    inp.className = "ttl-inp"; inp.value = x.title; inp.maxLength = 255; inp.autocomplete = "off"; inp.setAttribute("aria-label", row.kind === "stage" ? "Название этапа" : "Название работы");
    span.replaceWith(inp); inp.focus(); inp.select();
    let fin = false, ac = null, hi = -1, items = [];
    // подсказки из прайса: начните вводить — предложит работы; выбор подставит название и цену
    const price = row.kind === "work" ? (opts.services || []).filter((s) => s.active !== false && s.name) : [];
    const fresh0 = !x.title || /^Новая работа$/i.test(x.title);
    const closeAc = () => { if (ac) { ac.remove(); ac = null; } };
    const drawAc = () => {
      if (!price.length || fin) return closeAc();
      const raw = inp.value.trim(), q = raw.toLowerCase(), all = !raw || (fresh0 && raw === x.title);
      items = price.filter((s) => all || s.name.toLowerCase().includes(q) || String(s.category || "").toLowerCase().includes(q));
      if (!items.length) return closeAc();
      if (!ac) {
        ac = document.createElement("div"); ac.className = "gp-ac"; ac.setAttribute("role", "listbox"); document.body.appendChild(ac);
        ac.addEventListener("mousedown", (e) => { e.preventDefault(); const it = e.target.closest("[data-i]"); if (it) pick(items[+it.dataset.i]); });
      }
      if (hi >= items.length) hi = items.length - 1;
      let cat = null;
      ac.innerHTML = items.map((s, i) => { const c = s.category || "Прочее", hd = c !== cat ? `<div class="gp-ac-g">${esc((cat = c))}</div>` : ""; return `${hd}<div class="gp-ac-i${i === hi ? " on" : ""}" data-i="${i}" role="option"><span>${esc(s.name)}</span>${MONEY && +s.price ? `<small>${rub(s.price)}</small>` : ""}</div>`; }).join("");
      // экран увеличен (zoom) — координаты окна переводим в единицы страницы
      const k = zk(), r0 = inp.getBoundingClientRect(), r = { left: r0.left / k, top: r0.top / k, bottom: r0.bottom / k, width: r0.width / k }, W = innerWidth / k, H = innerHeight / k;
      const w = Math.min(Math.max(r.width, 340), W - 16), below = H - r.bottom;
      ac.style.width = w + "px"; ac.style.left = Math.max(8, Math.min(r.left, W - w - 8)) + "px";
      if (below < 220 && r.top > below) { ac.style.top = "auto"; ac.style.bottom = H - r.top + 2 + "px"; ac.style.maxHeight = Math.min(320, r.top - 10) + "px"; }
      else { ac.style.bottom = "auto"; ac.style.top = r.bottom + 2 + "px"; ac.style.maxHeight = Math.min(320, below - 10) + "px"; }
      const on = ac.querySelector(".on"); if (on) on.scrollIntoView({ block: "nearest" });
    };
    const onScroll = (e) => { if (ac && (e.target === ac || ac.contains(e.target))) return; closeAc(); };
    const done = () => { fin = true; closeAc(); gw.removeEventListener("scroll", closeAc); window.removeEventListener("scroll", onScroll, true); };
    const finish = (ok) => { if (fin) return; done(); if (ok) x.title = inp.value.trim(); render(); };
    const pick = (s) => { if (fin) return; done(); x.title = s.name; if (MONEY && +s.price) x.amount = { mode: "rub", value: +s.price }; render(); };
    inp.addEventListener("blur", () => finish(true));
    inp.addEventListener("input", () => { hi = -1; drawAc(); });
    inp.addEventListener("keydown", (e) => {
      if (ac && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); const k = items.length; hi = e.key === "ArrowDown" ? (hi + 1) % k : hi <= 0 ? k - 1 : hi - 1; drawAc(); return; }
      if (e.key === "Enter") { e.preventDefault(); if (ac && hi >= 0) pick(items[hi]); else finish(true); }
      if (e.key === "Escape") finish(false);
    });
    gw.addEventListener("scroll", closeAc); window.addEventListener("scroll", onScroll, true);
    if (fresh0) drawAc();
  }
  function removeRow(id) {
    for (const s of T.stages) { const i = s.works.findIndex((w) => w.id === id); if (i >= 0) return s.works.splice(i, 1)[0]; }
    const i = T.stages.findIndex((s) => s.id === id); if (i >= 0) return T.stages.splice(i, 1)[0];
    return null;
  }
  function moveRow(srcId, tgtId, pos) {
    if (srcId === tgtId) return;
    const src = findRow(srcId), tgt = findRow(tgtId); if (!src || !tgt) return;
    const m = mark();
    if (src.kind === "stage") {
      if (tgt.stage.id === srcId) return;
      const s = removeRow(srcId); let i = T.stages.findIndex((x) => x.id === tgt.stage.id);
      if (tgt.kind === "work" || pos === "after") i += 1;
      T.stages.splice(i, 0, s);
    } else {
      const w = removeRow(srcId);
      if (tgt.kind === "work") { const st = T.stages.find((s) => s.id === tgt.stage.id); let i = st.works.findIndex((x) => x.id === tgtId); if (pos === "after") i += 1; st.works.splice(i, 0, w); }
      else { const si = T.stages.findIndex((s) => s.id === tgtId); if (pos === "after" || si === 0) T.stages[si].works.splice(0, 0, w); else T.stages[si - 1].works.push(w); }
    }
    if (!refuse(m, noMove(src.ref))) render();
  }
  // mark — строка, у которой рисуется золотая черта (сверху — «до», снизу — «после»)
  function dropTargetFor(srcId, rowEl, cy) {
    const src = findRow(srcId), tid = rowEl.dataset.row, tgt = findRow(tid); if (!src || !tgt) return null;
    if (src.kind === "stage") {
      // этап кладётся до или после целого этапа вместе с его работами: верхняя половина блока — до, нижняя — после
      const st = tgt.stage; if (st.id === srcId) return null;
      const els = [st.id, ...(ui.fold.has(st.id) ? [] : st.works.map((w) => w.id))].map((id) => body.querySelector(`[data-row="${id}"]`)).filter(Boolean);
      if (!els.length) return null;
      const top = els[0].getBoundingClientRect().top, bot = els[els.length - 1].getBoundingClientRect().bottom;
      return cy > (top + bot) / 2 ? { id: st.id, pos: "after", mark: els[els.length - 1].dataset.row } : { id: st.id, pos: "before", mark: st.id };
    }
    if (tid === srcId) return null;
    const rc = rowEl.getBoundingClientRect(), after = cy > rc.top + rc.height / 2;
    // над строкой этапа — в конец предыдущего этапа (у первого этапа — некуда), под ней — в начало этого этапа
    if (tgt.kind === "stage" && !after && tgt.si === 0) return null;
    return { id: tid, pos: after ? "after" : "before", mark: tid };
  }
  function applyStart(x, ns, quiet) {
    const r = resolve(T).res[x.id];
    const free = () => { x.rel.type = "free"; x.rel.day = Math.max(1, ns + 1); };
    if (x.rel.type === "free" || !r.predId || !r.predBar) return free();
    const p = r.predBar, off = ns - p.start;
    if (off < 0) { free(); if (!quiet) toast("Начало раньше предшественника — срок отвязан"); return; }
    if (p.dur > 0 && off === p.dur) { x.rel.type = "after"; return; }
    if (off === 0) { x.rel.type = p.dur > 0 ? "with" : "after"; return; }
    if (p.dur > 1 && off === Math.floor(p.dur / 2)) { x.rel.type = "mid"; return; }
    x.rel.type = "lag"; x.rel.days = off;
  }
  function linkKeep(x) { const s0 = resolve(T).res[x.id].start; x.rel.type = "after"; if (x.rel.dep && !getRef(x.rel.dep)) x.rel.dep = null; applyStart(x, s0); return x.rel.type !== "free"; }
  function linkRows(srcId, tgtId) {
    if (srcId === tgtId) return;
    const s = findRow(srcId), t = findRow(tgtId); if (!s || !t) return;
    if (s.kind === "stage" && t.kind === "work" && t.stage.id === srcId) return toast("Работа не может зависеть от своего этапа", true);
    if (t.kind === "stage" && s.kind === "work" && s.stage.id === tgtId) return toast("Этап не может зависеть от своей работы", true);
    // v28: связать можно с любой строкой — выше или ниже. Если зависимая строка стоит выше своего предшественника в том же
    // этапе (или этап — выше этапа), а иначе получился бы круг, она переносится сразу под предшественника. Настоящий круг — нельзя.
    // v30: сравниваем число кругов до и после (в старом графике круг мог уже быть — новый всё равно нельзя)
    const snap = JSON.stringify(T.stages), n0 = resolve(T).cycles, tn = t.ref.title || (t.kind === "stage" ? "Этап" : "Работа"), sn = s.ref.title || "строка";
    t.ref.rel.dep = srcId; t.ref.rel.type = "after";
    let moved = false;
    if (resolve(T).cycles > n0) {
      const same = s.kind === t.kind && (t.kind === "stage" || s.stage.id === t.stage.id);
      if (same) { placeAfter(tgtId, srcId); moved = true; }
      if (!same || resolve(T).cycles > n0) { restoreStages(snap); renderGrid(); return toast(`Так связать нельзя: «${sn}» сама идёт после «${tn}» — получился бы круг. Переставьте строки или отвяжите срок.`, true); }
    }
    render();
    toast(moved ? `«${tn}» перенесена под «${sn}» и идёт после неё` : `«${tn}» теперь после «${sn}»`);
  }
  function toggleLink(id) {
    const x = getRef(id); if (!x) return;
    if (x.rel.type === "free") { const m = mark(); if (linkKeep(x)) { if (refuse(m, NO_LINK)) return; toast("Срок привязан: " + relText(findRow(id))); } }
    else { x.rel.type = "free"; x.rel.day = resolve(T).res[id].start + 1; toast("Срок отвязан — строка стоит на своём дне"); }
    render();
  }
  function unlinkAll(list) { const { res } = resolve(T); let n = 0; list.forEach((r) => { const x = r.ref; if (x.rel.type === "free") return; x.rel.type = "free"; x.rel.day = res[x.id].start + 1; x.rel.dep = null; n++; }); render(); toast(n ? `Отвязано сроков: ${n}` : "Все сроки уже свободные"); }
  function linkAll(list) { const m = mark(); let n = 0, sk = 0; list.forEach((r) => { if (r.ref.rel.type !== "free") return; if (linkKeep(r.ref)) n++; else sk++; }); if (refuse(m, NO_LINK)) return; render(); toast(n ? `Связано строк: ${n}${sk ? `, не связано ${sk} (начинаются раньше предшественника)` : ""}` : sk ? "Эти строки начинаются раньше предшественников — сначала сдвиньте их" : "Все сроки уже связаны"); }
  async function deleteRow(id) {
    const row = findRow(id); if (!row) return; const x = row.ref, isS = row.kind === "stage";
    if (isS && x.works.length && !(await confirmBox(`Удалить этап «${x.title}» и ${x.works.length} ${plural(x.works.length, ["работу", "работы", "работ"])}? Связи других строк с ними будут сняты.`, "Удалить"))) return;
    const m = mark();
    removeRow(id);
    flatRows().forEach((rr) => { if (rr.ref.rel.dep === id || (isS && x.works.some((w) => w.id === rr.ref.rel.dep))) rr.ref.rel.dep = null; });
    if (refuse(m, `«${x.title || (isS ? "Этап" : "Работа")}» нельзя удалить: без ${isS ? "него" : "неё"} связи соседних строк замкнулись бы в круг. Сначала отвяжите их сроки.`)) return;
    if (ui.sel === id) ui.sel = null;
    render(); toast(isS ? "Этап удалён" : "Работа удалена");
  }
  function insertWork(rowId) {
    const row = findRow(rowId); if (!row) return;
    const w = mkW("Новая работа", ui.scale === "week" ? 5 : 3);
    if (row.kind === "stage") { row.ref.works.unshift(w); ui.fold.delete(row.ref.id); } else row.stage.works.splice(row.wi + 1, 0, w);
    ui.sel = w.id; render(); startEdit(w.id);
  }
  function insertStage(afterIdx) { const s = mkS("Новый этап", []); T.stages.splice(afterIdx, 0, s); ui.sel = s.id; render(); startEdit(s.id); }
  // выбранная полоса — толще рамка; строка цветом не выделяется (решение Левона 11.12)
  function select(id) { ui.sel = id; body.querySelectorAll(".bar.sel").forEach((b) => b.classList.remove("sel")); const b = body.querySelector(`[data-bar="${id}"]`); if (b) b.classList.add("sel"); }
  function addStage() { const s = mkS("Новый этап", []); T.stages.push(s); ui.sel = s.id; render(); const ne = body.querySelector(`[data-row="${s.id}"]`); if (ne) ne.scrollIntoView({ block: "nearest" }); startEdit(s.id); }
  // перенести строку сразу под другую того же уровня (работу — в том же этапе, этап — среди этапов)
  function placeAfter(id, afterId) {
    const r = findRow(id), a = findRow(afterId); if (!r || !a || r.kind !== a.kind) return;
    if (r.kind === "stage") { const [st] = T.stages.splice(r.si, 1); T.stages.splice(T.stages.findIndex((x) => x.id === afterId) + 1, 0, st); }
    else { const st = r.stage, [w] = st.works.splice(r.wi, 1); st.works.splice(st.works.findIndex((x) => x.id === afterId) + 1, 0, w); }
  }
  const restoreStages = (snap) => T.stages.splice(0, T.stages.length, ...JSON.parse(snap));
  // v30: никакая правка (перестановка, удаление, привязка) не замыкает связи в круг — иначе сроки встают неверно,
  // а неверный срок конца уходит в базу. mark() — график до правки; refuse() — если кругов стало больше, откат и объяснение
  const mark = () => ({ snap: JSON.stringify(T.stages), n: resolve(T).cycles });
  function refuse(m, msg) { if (resolve(T).cycles <= m.n) return false; restoreStages(m.snap); render(); toast(msg, true); return true; }
  const NO_LINK = "Так связать нельзя: получился бы круг. Переставьте строки или отвяжите срок.";
  const noMove = (x) => `«${x.title || "Строка"}» нельзя поставить сюда${x.rel.type !== "free" && x.rel.dep && findRow(x.rel.dep) ? ` — она идёт после «${titleOf(x.rel.dep)}»` : ""}: получился бы круг. Сначала отвяжите срок или свяжите с другой строкой.`;
  // строку на одно место выше (−1) или ниже (1); работа с края этапа переходит в соседний этап
  function nudgeRow(id, dir, focus) {
    const row = findRow(id); if (!row) return;
    const m = mark();
    if (row.kind === "stage") {
      const j = row.si + dir; if (j < 0 || j >= T.stages.length) return toast(dir < 0 ? "Этап и так первый" : "Этап и так последний");
      const [st] = T.stages.splice(row.si, 1); T.stages.splice(j, 0, st);
    } else {
      const st = row.stage, j = row.wi + dir;
      if (j >= 0 && j < st.works.length) { const [w] = st.works.splice(row.wi, 1); st.works.splice(j, 0, w); }
      else {
        const k = row.si + dir; if (k < 0 || k >= T.stages.length) return toast(dir < 0 ? "Работа и так первая" : "Работа и так последняя");
        const [w] = st.works.splice(row.wi, 1); if (dir < 0) T.stages[k].works.push(w); else T.stages[k].works.unshift(w); ui.fold.delete(T.stages[k].id);
      }
    }
    if (!refuse(m, noMove(row.ref))) render();
    if (focus) { const g = body.querySelector(`[data-grip="${id}"]`); if (g) g.focus(); }
  }
  const placeMenu = (pos) => { const k = zk(), W = innerWidth / k, H = innerHeight / k; menu.style.left = Math.max(8, Math.min(pos.x / k, W - 330)) + "px"; menu.style.top = Math.max(8, Math.min(pos.y / k, H - menu.offsetHeight - 10)) + "px"; };
  // нажали ⠿ без перетаскивания — маленькое меню «Выше / Ниже» (остаётся открытым, можно нажимать несколько раз)
  function openMoveMenu(id, pos) {
    const row = findRow(id); if (!row) return;
    menu.innerHTML = `<div class="ttl">Переместить ${row.kind === "stage" ? "этап" : "работу"} «${esc(row.ref.title || "")}»</div><button type="button" data-mv="-1">↑ Выше</button><button type="button" data-mv="1">↓ Ниже</button><div class="ttl">или перетащите строку за ⠿</div>`;
    menu.hidden = false; placeMenu(pos);
    menu.onclick = (e) => {
      const b = e.target.closest("[data-mv]"); if (!b) return;
      nudgeRow(id, +b.dataset.mv);
      const g = body.querySelector(`[data-grip="${id}"]`); if (g) { const r = g.getBoundingClientRect(); placeMenu({ x: r.left, y: r.bottom + 4 }); }
    };
  }
  // предпросмотр при перетаскивании: полосы, подписи, сроки и стрелки встают по расчёту res; таблица не перерисовывается
  function layout(res) {
    const rows = visRows(), geo = {}, P = PLAN();
    rows.forEach((row) => {
      const id = row.ref.id, r = res[id], el = body.querySelector(`[data-row="${id}"]`); if (!r || !el) return;
      const bar = el.querySelector(`[data-bar="${id}"]`);
      if (bar && r.dur > 0) {
        const b = barBox(r); geo[id] = b; bar.style.left = b.x + "px"; bar.style.width = b.w + "px";
        const lb = el.querySelector(".blb"); if (lb) { const lx = b.x + b.w + (P ? 24 : 6); lb.style.left = lx + "px"; lb.style.maxWidth = Math.max(0, AX.w - lx) + "px"; if (P) lb.textContent = `${r.dur} д`; }
        const lk = el.querySelector(".lk"); if (lk) lk.style.left = b.x + b.w + 5 + "px";
      }
      const dt = el.querySelector(".c.dts"); if (dt && dt.textContent) dt.textContent = rangeText(r);
    });
    const old = body.querySelector("svg.conn"); if (old) old.remove();
    if (P) drawConnectors(res, rows, geo);
  }
  function setMode(m) {
    ui.mode = m; ui.linkMode = false; ui.linkSrc = null; ui.sel = null;
    if (m === "view" && ui.picking) { ui.picking = false; ui.pick.clear(); ui.last = null; }
    menu.hidden = true; ui.scrolled = false; renderHead(); renderGrid(); renderBulk();
  }
  function pickLink(id) {
    if (!ui.linkSrc) { ui.linkSrc = id; renderGrid(); return toast("Теперь нажмите на работу, которая пойдёт после неё"); }
    if (ui.linkSrc === id) { ui.linkSrc = null; return renderGrid(); }
    const a = ui.linkSrc; ui.linkSrc = null; linkRows(a, id);
    if (!findRow(id) || getRef(id).rel.dep !== a) renderGrid();
  }

  function openMenu(id, pos) {
    const row = findRow(id); if (!row) return;
    const x = row.ref, isS = row.kind === "stage", pl = predLabel(row), first = !isS && row.wi === 0 && !x.rel.dep, on = (t) => (x.rel.type === t ? "on" : "");
    const it = [`<div class="ttl">${isS ? "Этап" : "Работа"} · начало: ${esc(relText(row))}</div>`];
    if (isS && x.works.length && people.length) it.push(`<div class="ttl">Ответственный за все работы этапа</div><select data-whoall><option value="">выбрать…</option>${people.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select><div class="sep"></div>`);
    if (pl && !first) it.push(`<button class="${on("after")}" data-act="after">→ После ${esc(pl)}</button><button class="${on("with")}" data-act="with">∥ Вместе с ${esc(pl)}</button><button class="${on("mid")}" data-act="mid">½ С середины ${esc(pl)}</button>`);
    else if (first) it.push(`<button class="${x.rel.type !== "free" ? "on" : ""}" data-act="after">→ В начале этапа</button>`);
    if (x.rel.type !== "free" && pl) it.push(`<button data-act="unlink">⛓ Отвязать срок (оставить на своём дне)</button>`);
    if (x.rel.type === "free" && pl) it.push(`<button data-act="relink">🔗 Привязать срок к предыдущей (полоса не двигается)</button>`);
    if (x.rel.dep) it.push(`<button data-act="undep">↺ Связать с предыдущей строкой вместо «${esc(titleOf(x.rel.dep)).slice(0, 24)}»</button>`);
    if (isS && x.works.length) it.push(`<div class="sep"></div><button data-act="unlinkstage">⛓ Отвязать сроки всех работ этапа</button><button data-act="linkstage">🔗 Связать все работы этапа</button>`);
    it.push(`<div class="sep"></div><button data-act="up">↑ Переместить выше</button><button data-act="down">↓ Переместить ниже</button><div class="sep"></div><button data-act="insw">+ ${isS ? "Работа в начало этапа" : "Работа ниже"}</button>${isS ? `<button data-act="inss">+ Этап ниже</button>` : ""}<button class="danger" data-act="del">Удалить ${isS ? "этап" : "работу"}</button>`);
    menu.innerHTML = it.join(""); menu.hidden = false; placeMenu(pos);
    const wa = menu.querySelector("[data-whoall]"); if (wa) wa.onchange = () => { if (!wa.value) return; x.works.forEach((w) => (w.who = wa.value)); menu.hidden = true; render(); toast("Ответственный назначен на все работы этапа"); };
    menu.onclick = (e) => {
      const b = e.target.closest("[data-act]"); if (!b) return; menu.hidden = true;
      const a = b.dataset.act;
      if (a === "unlinkstage") return unlinkAll(flatRows().filter((r) => r.kind === "work" && r.stage.id === x.id));
      if (a === "linkstage") return linkAll(flatRows().filter((r) => r.kind === "work" && r.stage.id === x.id));
      if (a === "up" || a === "down") return nudgeRow(x.id, a === "up" ? -1 : 1);
      if (a === "insw") return insertWork(x.id);
      if (a === "inss") return insertStage(row.si + 1);
      if (a === "del") return deleteRow(x.id);
      const m = mark();
      if (a === "after" || a === "with" || a === "mid") x.rel.type = a;
      if (a === "unlink") { x.rel.type = "free"; x.rel.day = resolve(T).res[id].start + 1; }
      if (a === "relink") linkKeep(x);
      if (a === "undep") { x.rel.dep = null; x.rel.type = "after"; }
      if (refuse(m, NO_LINK)) return;
      render();
    };
  }

  /* --- мышь и палец (только в планировании). v28: связанные строки, сроки и стрелки идут за полосой во время перетаскивания;
     строки двигаются за ⠿ — мышью, пальцем (на телефоне), стрелками ↑ ↓ с клавиатуры или из меню ⠿ --- */
  let ds = null, raf = 0, dragEnd = 0, ro = null;
  const tipEl = () => { let t = body.querySelector(".gp-tip"); if (!t) { t = document.createElement("div"); t.className = "gp-tip"; body.appendChild(t); } return t; };
  const showTip = (e, txt) => { const t = tipEl(), br = body.getBoundingClientRect(), k = zk(); t.textContent = txt; t.style.left = (e.clientX - br.left) / k + "px"; t.style.top = (e.clientY - br.top) / k + "px"; };
  const hideTip = () => { const t = body.querySelector(".gp-tip"); if (t) t.remove(); };
  body.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !PLAN() || RO) return;
    if (ui.linkMode) { const b = e.target.closest("[data-bar]"); if (b) { e.preventDefault(); pickLink(b.dataset.bar); } return; }
    const grip = e.target.closest("[data-grip]"), row = e.target.closest("[data-row]");
    if (grip && row) { ds = { kind: "row", id: row.dataset.row, rowEl: row, x0: e.clientX, y0: e.clientY, started: false, target: null, grip: true }; return; }
    const lk = e.target.closest("[data-lk]");
    if (lk) { e.preventDefault(); const bar = body.querySelector(`[data-bar="${lk.dataset.lk}"]`); if (!bar) return; ds = { kind: "link", id: lk.dataset.lk, fromX: bar.offsetLeft + bar.offsetWidth + 6, fromY: bar.closest(".gr").offsetTop + ROW_H / 2, target: null, k: zk() }; gw.classList.add("linking"); return; }
    const rz = e.target.closest("[data-rz]");
    if (rz) { e.preventDefault(); const x = getRef(rz.dataset.rz), bar = rz.closest(".bar"), r = resolve(T).res[x.id]; ds = { kind: "resize", x, bar, x0: e.clientX, c0: AX.colOfWd(r.start), c1: AX.colOfWd(r.end - 1), start0: r.start, off: r.anchor != null ? r.anchor - r.start : 0, nd: x.dur, k: zk() }; bar.classList.add("moving"); return; }
    const bar = e.target.closest("[data-bar]");
    if (bar) { e.preventDefault(); const x = getRef(bar.dataset.bar), r = resolve(T).res[x.id]; ds = { kind: "move", x, bar, x0: e.clientX, c0: AX.colOfWd(r.start), start0: r.start, ns: r.start, k: zk(), moved: false }; bar.classList.add("moving"); select(x.id); return; }
    if (e.target.closest(".gl") && row && !e.target.closest("input,select,button")) ds = { kind: "row", id: row.dataset.row, rowEl: row, x0: e.clientX, y0: e.clientY, started: false, target: null, edit: e.target.closest("[data-edit]") };
  });
  const colDelta = (e, s) => snapCols((e.clientX - s.x0) / s.k, AX.dw, STEP());
  // конец полосы при растягивании; в «Неделях» шаг всегда неделя — короче остатка недели полоса не становится
  const endCol = (s, dc) => endColSnap(s.c0, s.c1, dc, STEP());
  // предпросмотр: на время считаем график с новым началом или сроком строки и двигаем всё на экране; сами данные не меняются
  const preview = (s) => {
    const e = s.ev; if (!e) return;
    if (s.kind === "move") {
      const dc = colDelta(e, s); if (dc) s.moved = true;
      const ns = Math.max(0, AX.wdAt(s.c0 + dc, 1));
      if (ns !== s.ns) { s.ns = ns; const keep = JSON.stringify(s.x.rel); applyStart(s.x, ns, true); const R = resolve(T).res; s.x.rel = JSON.parse(keep); layout(R); }
      showTip(e, `с ${wdLabel(ns)}`);
    } else {
      const c1 = endCol(s, colDelta(e, s)), nd = Math.max(1, AX.wdAt(c1, -1) - s.start0 + 1), dur = Math.max(1, nd - s.off);
      if (dur !== s.nd) { s.nd = dur; const keep = s.x.dur; s.x.dur = dur; const R = resolve(T).res; s.x.dur = keep; layout(R); }
      showTip(e, STEP() === 1 ? daysText(nd) : TPL ? `дни ${s.start0 + 1}–${s.start0 + nd} · ${daysText(nd)}` : `до ${wdLabel(s.start0 + nd - 1)} · ${daysText(nd)}`);
    }
  };
  // строку тянут к краю окна — страница сама прокручивается (у графика больше нет своей прокрутки)
  const edgeScroll = (y) => { const m = 56; if (y < m) window.scrollBy(0, -14); else if (y > innerHeight - m) window.scrollBy(0, 14); };
  const onMove = (e) => {
    if (!ds) return;
    if (ds.kind === "move" || ds.kind === "resize") { ds.ev = { clientX: e.clientX, clientY: e.clientY }; if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (ds && (ds.kind === "move" || ds.kind === "resize")) preview(ds); }); return; }
    if (ds.kind === "link") {
      const br = body.getBoundingClientRect(), tmp = body.querySelector("[data-temp]");
      if (tmp) { tmp.style.display = ""; tmp.setAttribute("d", `M${ds.fromX},${ds.fromY} L${(e.clientX - br.left) / ds.k - LW},${(e.clientY - br.top) / ds.k}`); }
      body.querySelectorAll(".bar.drag-target").forEach((b) => b.classList.remove("drag-target"));
      const el = document.elementFromPoint(e.clientX, e.clientY), row = el && el.closest("[data-row]");
      ds.target = row && row.dataset.row !== ds.id ? row.dataset.row : null;
      if (ds.target) { const b = row.querySelector(".bar"); if (b) b.classList.add("drag-target"); }
    } else if (ds.kind === "row") {
      if (!ds.started) { if (Math.abs(e.clientX - ds.x0) + Math.abs(e.clientY - ds.y0) < 5) return; ds.started = true; ds.rowEl.classList.add("dragging"); document.body.classList.add("rowdrag"); }
      body.querySelectorAll(".drop-before,.drop-after").forEach((r) => r.classList.remove("drop-before", "drop-after"));
      const el = document.elementFromPoint(e.clientX, e.clientY), row = el && el.closest ? el.closest("[data-row]") : null;
      ds.target = row && body.contains(row) ? dropTargetFor(ds.id, row, e.clientY) : null;
      if (ds.target) { const m = body.querySelector(`[data-row="${ds.target.mark}"]`); if (m) m.classList.add(ds.target.pos === "after" ? "drop-after" : "drop-before"); }
      edgeScroll(e.clientY);
    }
  };
  const endDrag = () => {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    const x = ds; ds = null; hideTip(); gw.classList.remove("linking"); document.body.classList.remove("rowdrag");
    body.querySelectorAll(".drop-before,.drop-after,.dragging").forEach((r) => r.classList.remove("drop-before", "drop-after", "dragging"));
    return x;
  };
  const onUp = (e) => {
    if (!ds) return;
    const x = endDrag();
    if (x.kind === "move") { x.bar.classList.remove("moving"); const dc = colDelta(e, x); if (!x.moved || !dc) return renderGrid(); const ns = Math.max(0, AX.wdAt(x.c0 + dc, 1)); if (ns === x.start0) return renderGrid(); applyStart(x.x, ns); render(); }
    else if (x.kind === "resize") {
      x.bar.classList.remove("moving");
      const c1 = endCol(x, colDelta(e, x)), nd = Math.max(1, AX.wdAt(c1, -1) - x.start0 + 1);
      x.x.dur = Math.max(1, nd - x.off); render();
      if (x.x.works && x.x.works.length && resolve(T).res[x.x.id].dur > nd) toast("Этап не может быть короче своих работ. Чтобы сократить его, уменьшите работы в виде «Работы».");
    }
    else if (x.kind === "link") { if (x.target) linkRows(x.id, x.target); else renderGrid(); }
    else if (x.kind === "row") {
      if (x.started) { dragEnd = Date.now(); if (x.target) moveRow(x.id, x.target.id, x.target.pos); }
      else if (x.grip) return; // нажатие на ⠿ без перетаскивания — меню «Выше / Ниже» (см. click)
      else if (ui.picking || e.ctrlKey || e.metaKey || e.shiftKey) togglePick(x.id, e.shiftKey && !!ui.last);
      else { select(x.id); if (x.edit) startEdit(x.id); }
    }
  };
  // палец ушёл в прокрутку страницы или окно потеряло фокус — перетаскивание отменяется, всё встаёт на место
  const onCancel = () => { if (!ds) return; endDrag(); renderGrid(); };
  const onDocClick = (e) => {
    if (!menu.hidden && !e.target.closest("[data-menu]") && !e.target.closest("[data-more]") && !e.target.closest("[data-grip]")) menu.hidden = true;
    if (ui.pop && e.target.isConnected && !e.target.closest("[data-popbox],[data-pop]")) closePop();
  };
  const onKey = (e) => { if (e.key !== "Escape") return; menu.hidden = true; closePop(); if (ui.linkSrc) { ui.linkSrc = null; renderGrid(); } };
  document.addEventListener("pointermove", onMove); document.addEventListener("pointerup", onUp); document.addEventListener("pointercancel", onCancel);
  window.addEventListener("blur", onCancel); // v30: Alt+Tab посреди перетаскивания — кнопку отпустят уже в другом окне
  document.addEventListener("click", onDocClick); document.addEventListener("keydown", onKey);
  // окно стало шире или уже (свернули меню, повернули телефон) — шкала заново подстраивается под ширину
  if (typeof ResizeObserver === "function") { ro = new ResizeObserver(() => { const w = gw.clientWidth; if (!gw.isConnected || !w || Math.abs(w - lastW) < 2 || ds) return; renderGrid(); }); ro.observe(gw); }
  cleanup = () => {
    document.removeEventListener("pointermove", onMove); document.removeEventListener("pointerup", onUp); document.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("blur", onCancel);
    document.removeEventListener("click", onDocClick); document.removeEventListener("keydown", onKey); if (ro) ro.disconnect();
  };
  // ⠿ с клавиатуры: ↑ и ↓ двигают строку
  body.addEventListener("keydown", (e) => { const g = e.target.closest && e.target.closest("[data-grip]"); if (!g || !PLAN() || RO || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return; e.preventDefault(); nudgeRow(g.dataset.grip, e.key === "ArrowUp" ? -1 : 1, true); });

  body.addEventListener("contextmenu", (e) => { if (!PLAN() || RO) return; const b = e.target.closest("[data-bar]") || e.target.closest("[data-row]"); if (!b) return; e.preventDefault(); openMenu(b.dataset.bar || b.dataset.row, { x: e.clientX, y: e.clientY }); });
  body.addEventListener("change", (e) => {
    if (RO) return;
    const el = e.target.closest("[data-f]"); if (!el) return; const x = getRef(el.dataset.id); if (!x) return;
    if (el.dataset.f === "who") x.who = el.value || null;
    if (el.dataset.f === "amt") x.amount.value = Math.max(0, +el.value || 0);
    if (el.dataset.f === "amtmode") { x.amount.mode = el.value; if (el.value === "none") x.amount.value = 0; }
    if (el.dataset.f === "dur") x.dur = Math.max(1, Math.min(999, Math.round(+el.value) || 1));
    render();
    if (el.dataset.f === "dur" && x.works && x.works.length && resolve(T).res[x.id].dur > x.dur) toast("Этап не может быть короче своих работ. Чтобы сократить его, уменьшите работы в виде «Работы».");
  });
  root.addEventListener("click", (e) => {
    const t = e.target;
    const sc = t.closest("[data-s]"); if (sc) { ui.scale = sc.dataset.s; ui.scrolled = false; gw.scrollLeft = 0; lsSet("tr_gprscale", ui.scale); renderHead(); renderGrid(); return; }
    const fd = t.closest("[data-fold]"); if (fd) { const id = fd.dataset.fold; if (ui.fold.has(id)) ui.fold.delete(id); else ui.fold.add(id); renderGrid(); return; }
    const dn = t.closest("[data-done]"); if (dn) { if (!CAN_DONE) return; const x = getRef(dn.dataset.done); if (!x) return; x.done = !x.done; syncStageDone(T); if (opts.onDone) opts.onDone(x, x.done); render(); return; }
    if (RO) return;
    const md = t.closest("[data-mode]"); if (md) return setMode(md.dataset.mode);
    if (t.closest("[data-addstage]")) { if (!PLAN()) setMode("plan"); return addStage(); }
    if (!PLAN()) return;
    const gp = t.closest("[data-grip]"); if (gp) { if (Date.now() - dragEnd < 400) return; const r = gp.getBoundingClientRect(); return openMoveMenu(gp.dataset.grip, { x: r.left, y: r.bottom + 4 }); }
    const vw = t.closest("[data-v]"); if (vw) { ui.view = vw.dataset.v; lsSet("tr_gprview2", ui.view); renderHead(); renderGrid(); return; }
    const pp = t.closest("[data-pop]"); if (pp) return openPop(pp.dataset.pop, pp);
    if (t.closest("[data-linkmode]")) { ui.linkMode = !ui.linkMode; ui.linkSrc = null; renderHead(); renderGrid(); return; }
    if (t.closest("[data-fromtpl]")) { if (opts.fromTpl) opts.fromTpl(); return; }
    if (t.closest("[data-pickmode]")) { closePop(); return bulkAct(ui.picking ? "exit" : "enter"); }
    const bk = t.closest("[data-bk]"); if (bk) return bulkAct(bk.dataset.bk);
    if (t.closest("[data-unlinkall]")) { closePop(); return unlinkAll(flatRows()); }
    if (t.closest("[data-linkall]")) { closePop(); return linkAll(flatRows()); }
    const a2 = t.closest("[data-act2]"); if (a2) { closePop(); const a = (opts.actions || [])[+a2.dataset.act2]; if (a) a.run(); return; }
    const ins = t.closest("[data-ins]"); if (ins) return insertWork(ins.dataset.ins);
    const mo = t.closest("[data-more]"); if (mo) { if (!menu.hidden) { menu.hidden = true; return; } const r = mo.getBoundingClientRect(); return openMenu(mo.dataset.more, { x: r.left, y: r.bottom + 4 }); }
    const aa = t.closest("[data-amtadd]"); if (aa) { const x = getRef(aa.dataset.amtadd); x.amount.mode = totalSum ? "pct" : "rub"; render(); const i = body.querySelector(`[data-f="amt"][data-id="${x.id}"]`); if (i) i.focus(); return; }
  });
  root.addEventListener("change", (e) => {
    const t = e.target;
    if (t.matches("[data-start]")) { if (!t.value) { t.value = opts.start || ""; return; } closePop(); if (opts.onStart) opts.onStart(t.value, JSON.parse(JSON.stringify(T))); return; }
    if (t.matches("[data-col]")) { ui.cols[t.dataset.col] = t.checked; lsSet("tr_gprcols", JSON.stringify(ui.cols)); renderGrid(); return; }
    if (t.matches("[data-pickall]")) { if (t.checked) flatRows().forEach((r) => ui.pick.add(r.ref.id)); else ui.pick.clear(); renderGrid(); return renderBulk(); }
    if (t.matches("[data-pick]")) return togglePick(t.dataset.pick, false);
    if (t.matches("[data-bkwho]") && t.value) {
      const v = t.value === "-" ? null : t.value, L = pickedLeaves(); L.forEach((x) => (x.who = v)); render(); renderBulk();
      toast(v ? `Ответственный назначен: ${L.length} ${plural(L.length, ["работа", "работы", "работ"])}` : "Ответственный убран");
    }
  });
  // v28: у графика нет своей прокрутки по высоте — он целиком на странице
  renderHead(); renderGrid(); renderBulk();
  // flush — сохранить несохранённое сразу (перед переключением вкладки или сборкой графика заново)
  return { cancel: () => clearTimeout(saveT), flush: async () => { if (!saveT) return; clearTimeout(saveT); saveT = null; await opts.onSave(JSON.parse(JSON.stringify(T))); } };
}

/** Даты строк графика — для синхронизации с таблицей этапов (обзор, дашборд). */
export function gprStageRows(gpr, start) {
  const { res, total } = resolve(gpr), dates = workDates(start, Math.max(1, total));
  return gpr.stages.map((s, i) => { const r = res[s.id]; return { name: s.title || "Этап", start_date: r.dur ? dates[r.start] : dates[Math.min(r.start, dates.length - 1)], end_date: dates[Math.max(r.start, r.end - 1)] || dates[dates.length - 1], days: Math.max(1, r.dur), done: !!s.done, sort: i + 1 }; });
}
export function gprEnd(gpr, start) { const { total } = resolve(gpr); return total ? workDates(start, total)[total - 1] : null; }
