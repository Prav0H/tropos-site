// Мелкие помощники интерфейса.
import { fmtMoney } from "./words.js?v=41";
import { dmy } from "./calendar.js?v=41";

export const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const rub = (n) => fmtMoney(n).replace(/,00$/, "") + " ₽";
export const d = (s) => (s ? dmy(s) : "—");
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
/** v27: увеличение всей программы (CSS zoom 1.17 на широком экране). Координаты мыши и getBoundingClientRect — в точках экрана,
 *  а left/top/width в style — в точках страницы: экранные величины делить на zk(). На телефоне zk() = 1. */
export const zk = () => { const h = document.documentElement; return h.currentCSSZoom || parseFloat(getComputedStyle(h).zoom) || 1; };
/** Что сделать при уходе со страницы (отписаться от чата, снять обработчики). main.js вызывает runLeave() перед каждым переходом. */
const LEAVE = [];
export const onLeave = (fn) => LEAVE.push(fn);
export const runLeave = () => { while (LEAVE.length) { try { LEAVE.pop()(); } catch (e) { console.error(e); } } };

export function toast(text, err = false) {
  const r = document.getElementById("toastRoot");
  r.innerHTML = `<div class="toast${err ? " err" : ""}">${esc(text)}</div>`;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (r.innerHTML = ""), err ? 5000 : 2500);
}

/** Модальное окно. Возвращает элемент окна и функцию закрытия. */
export function modal({ title, body, footer = "", wide = false, onMount, onClose }) {
  const root = document.getElementById("modalRoot");
  const wrap = document.createElement("div");
  wrap.className = "scrim";
  wrap.innerHTML = `<div class="modal${wide ? " wide" : ""}" role="dialog" aria-label="${esc(title)}">
    <div class="mh"><h2>${esc(title)}</h2><button class="btn ghost" data-close aria-label="Закрыть">✕</button></div>
    <div class="mb">${body}</div>${footer ? `<div class="mf">${footer}</div>` : ""}</div>`;
  root.appendChild(wrap);
  const close = () => {
    if (!wrap.isConnected || wrap.hasAttribute("aria-busy")) return;
    document.removeEventListener("keydown", onKey);
    wrap.remove();
    onClose?.();
  };
  wrap.addEventListener("click", (e) => { if (e.target === wrap || e.target.closest("[data-close]")) close(); });
  const onKey = (e) => { if (e.key === "Escape" && root.lastElementChild === wrap) close(); };
  document.addEventListener("keydown", onKey);
  const el = wrap.querySelector(".modal");
  if (onMount) onMount(el, close);
  const first = el.querySelector("[autofocus]") || el.querySelector("input:not([type=hidden]):enabled,select:enabled,textarea:enabled");
  if (first) setTimeout(() => first.focus(), 30);
  return { el, close };
}

/** Окно подтверждения внутри страницы (вместо confirm). */
export function confirmBox(text, okLabel = "Да") {
  return new Promise((res) => {
    // v28: ответ приходит при любом закрытии окна, в том числе по Esc (раньше Esc оставлял вопрос «висеть»)
    let done = false;
    const fin = (v) => { if (done) return; done = true; document.removeEventListener("keydown", onEsc); res(v); };
    const onEsc = (e) => { if (e.key === "Escape") fin(false); };
    document.addEventListener("keydown", onEsc);
    modal({
      title: "Подтверждение", body: `<p style="margin:0">${esc(text)}</p>`,
      footer: `<button class="btn" data-close>Отмена</button><button class="btn primary" data-ok>${esc(okLabel)}</button>`,
      onMount: (el, close) => {
        el.querySelector("[data-ok]").onclick = () => { close(); fin(true); };
        el.closest(".scrim").addEventListener("click", (e) => { if (e.target.closest("[data-close]") || e.target.classList.contains("scrim")) fin(false); });
      },
    });
  });
}

/** Поле формы. */
export function field(label, name, value = "", opts = {}) {
  const { type = "text", ph = "", req = false, rows = 0, options = null, hint = "", attrs = "" } = opts;
  let input;
  if (options) {
    input = `<select name="${name}" ${attrs}>${options.map((o) => {
      const [v, l] = Array.isArray(o) ? o : [o, o];
      return `<option value="${esc(v)}"${String(v) === String(value ?? "") ? " selected" : ""}>${esc(l)}</option>`;
    }).join("")}</select>`;
  } else if (rows) input = `<textarea name="${name}" rows="${rows}" placeholder="${esc(ph)}" ${attrs}>${esc(value)}</textarea>`;
  else input = `<input name="${name}" type="${type}" value="${esc(value ?? "")}" placeholder="${esc(ph)}"${req ? " required" : ""} ${attrs}>`;
  return `<label class="f">${esc(label)}${req ? " *" : ""}${input}${hint ? `<span class="small muted">${esc(hint)}</span>` : ""}</label>`;
}

/** Собрать значения полей [name] внутри элемента. */
export function formData(root) {
  const o = {};
  $$("[name]", root).forEach((el) => {
    if (el.type === "checkbox") o[el.name] = el.checked;
    else if (el.type === "number") o[el.name] = el.value === "" ? null : Number(el.value);
    else o[el.name] = el.value.trim();
  });
  return o;
}

export const STATUS = {
  contract: {
    draft: ["Черновик", ""], sent: ["Отправлен", "info"], signed: ["Подписан", "acc"], work: ["В работе", "warn"],
    delivered: ["Сдан", "good"], support: ["Сопровождение", "info"], closed: ["Закрыт", "good"], terminated: ["Расторгнут", "bad"],
  },
  invoice: { issued: ["Выставлен", "info"], paid: ["Оплачен", "good"], overdue: ["Просрочен", "bad"], cancelled: ["Отменён", ""] },
  act: { draft: ["Не отправлен", ""], sent: ["Отправлен", "info"], signed: ["Подписан", "good"], rejected: ["Мотивированный отказ", "bad"], accepted_default: ["Принят по умолчанию", "warn"] },
  vs: { sent: ["Передано", "info"], work: ["В работе", "warn"], done: ["Сделано", "good"], rejected: ["Отклонено", ""] },
};
export function pill(kind, s) {
  const [l, c] = (STATUS[kind] && STATUS[kind][s]) || [s, ""];
  return `<span class="st ${c}">${esc(l)}</span>`;
}

/** Скачать файл (Blob) с именем. */
export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}

export function busy(btn, on, text) {
  if (!btn) return;
  if (on) { btn.dataset.t = btn.textContent; btn.disabled = true; if (text) btn.textContent = text; }
  else { btn.disabled = false; if (btn.dataset.t) btn.textContent = btn.dataset.t; }
}

/** Подгрузить скрипт один раз (тяжёлые библиотеки PDF и Word — только когда нужны). */
const _scripts = {};
// отпечатки библиотек (Subresource Integrity): подменённый на CDN файл браузер не запустит. Новая версия библиотеки — новый отпечаток (sha384, base64).
const SRI = {
  "https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.10/pdfmake.min.js?sri=1": "sha384-vseuUuO/VRMn00lXYd5m/Pk4l/7RjMqhXGf6G0RALy+On0txYb39dQsUQDAd7q5L",
  "https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.10/vfs_fonts.min.js?sri=1": "sha384-nXUiXap6sIVQQCtbYdJPsTOTJwv3rZjOdv8Ckh+3udRCVp3YLpdgHnjpPHD/LaC0",
  "https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.js?sri=1": "sha384-4xaIisuLEy2lo2HkB2C4rEf7v8jbTb2kuogX6TkuEt9feTWKBSFSOzsqNNbV+sKh",
};
export function loadScript(src) {
  return (_scripts[src] = _scripts[src] || new Promise((res, rej) => { const e = document.createElement("script"); e.src = src; if (SRI[src]) { e.integrity = SRI[src]; e.crossOrigin = "anonymous"; } e.onload = res; e.onerror = () => { delete _scripts[src]; rej(new Error("Не загрузилась библиотека документов — проверьте интернет")); }; document.head.appendChild(e); }));
}
export async function needPdf() { if (!window.pdfMake) await loadScript("https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.10/pdfmake.min.js?sri=1"); if (!window.pdfMake.vfs) await loadScript("https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.10/vfs_fonts.min.js?sri=1"); }
export async function needDocx() { if (!window.docx) await loadScript("https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.js?sri=1"); }
/** PDF из описания pdfmake. Не висит вечно: если библиотека споткнулась (битый шрифт, сбой) — понятная ошибка, а не вечная «загрузка». */
export function pdfBlob(dd) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("PDF не сформировался за минуту. Обновите страницу и попробуйте ещё раз")), 60000);
    try { window.pdfMake.createPdf(dd).getBlob((b) => { clearTimeout(t); res(b); }); } catch (e) { clearTimeout(t); rej(e); }
  });
}

/** Склонение: plural(5, ["день", "дня", "дней"]) → «дней». */
export const plural = (n, f) => { n = Math.abs(n) % 100; const n1 = n % 10; if (n > 10 && n < 20) return f[2]; if (n1 > 1 && n1 < 5) return f[1]; if (n1 === 1) return f[0]; return f[2]; };

/**
 * Раскрывающийся список с галочками (выбор нескольких).
 * msel(host, { label, opts: [[value, label]], sel: [values], def: [values], onChange(sel), text(sel, names) })
 * Возвращает { get(), set(sel), setOpts(opts) }.
 */
export function msel(host, o) {
  let sel = [...(o.sel || [])], opts = o.opts || [], pop = null;
  host.classList.add("ms");
  host.innerHTML = `<button type="button" class="ms-b" aria-haspopup="listbox" aria-expanded="false"><span></span><i aria-hidden="true">▾</i></button>`;
  const b = host.firstElementChild, span = b.firstElementChild;
  const same = (a, c) => a.length === c.length && a.every((v) => c.includes(v));
  const paint = () => {
    const names = opts.filter(([v]) => sel.includes(v)).map(([, l]) => l);
    span.textContent = o.text ? o.text(sel, names) : !names.length ? o.label : names.length === 1 ? `${o.label}: ${names[0]}` : `${o.label} · ${names.length}`;
    b.classList.toggle("on", !o.text && !same(sel, o.def || []));
  };
  const close = () => { if (!pop) return; pop.remove(); pop = null; b.setAttribute("aria-expanded", "false"); document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", key, true); };
  const out = (e) => { if (!host.contains(e.target)) close(); };
  const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); b.focus(); } };
  const emit = () => { paint(); if (o.onChange) o.onChange([...sel]); };
  b.onclick = () => {
    if (pop) return close();
    pop = document.createElement("div"); pop.className = "ms-pop"; pop.setAttribute("role", "listbox"); pop.setAttribute("aria-multiselectable", "true");
    pop.innerHTML = (opts.length ? opts.map(([v, l]) => `<label class="ms-o"><input type="checkbox" value="${esc(v)}"${sel.includes(v) ? " checked" : ""}><span>${esc(l)}</span></label>`).join("") : `<div class="ms-none">Нет вариантов</div>`)
      + (opts.length > 1 ? `<div class="ms-f"><button type="button" data-all>Все</button><button type="button" data-none>Сбросить</button></div>` : "");
    host.appendChild(pop); b.setAttribute("aria-expanded", "true");
    const r = pop.getBoundingClientRect(); if (r.right > innerWidth - 8) { pop.style.left = "auto"; pop.style.right = "0"; }
    pop.onchange = () => { sel = [...pop.querySelectorAll("input:checked")].map((i) => i.value); emit(); };
    pop.onclick = (e) => {
      const all = e.target.closest("[data-all]"), none = e.target.closest("[data-none]"); if (!all && !none) return;
      sel = all ? opts.map(([v]) => v) : []; pop.querySelectorAll("input").forEach((i) => (i.checked = !!all)); emit();
    };
    setTimeout(() => { document.addEventListener("pointerdown", out, true); document.addEventListener("keydown", key, true); });
  };
  paint();
  return { get: () => [...sel], set: (s) => { sel = [...s]; paint(); }, setOpts: (x) => { opts = x; paint(); } };
}

/**
 * Поле с поиском — выбор одного варианта: пишешь — список совпадений; выбор мышью или стрелками и Enter, Esc — закрыть список.
 * Значение — в скрытом поле name (его собирает formData). Стёр текст и ушёл из поля — значение пустое.
 * spick(host, { name, opts: [[value, label]], value, ph }) → { get(), set(value) }
 */
export function spick(host, o) {
  const opts = o.opts || [], lab = (v) => { const x = opts.find(([k]) => String(k) === String(v)); return x ? x[1] : ""; };
  let pop = null, list = [], hi = -1;
  host.classList.add("sp");
  host.innerHTML = `<input type="text" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" placeholder="${esc(o.ph || "Начните вводить…")}"><input type="hidden" name="${esc(o.name)}">`;
  const inp = host.firstElementChild, hid = host.lastElementChild;
  const close = () => { if (!pop) return; pop.remove(); pop = null; inp.setAttribute("aria-expanded", "false"); };
  const set = (v) => { hid.value = v == null ? "" : String(v); inp.value = lab(hid.value); close(); };
  const draw = (all) => {
    const q = all ? "" : inp.value.trim().toLowerCase();
    list = opts.filter(([, l]) => !q || String(l).toLowerCase().includes(q)).slice(0, 60);
    if (!pop) {
      pop = document.createElement("div"); pop.className = "ms-pop sp-pop"; pop.setAttribute("role", "listbox"); host.appendChild(pop); inp.setAttribute("aria-expanded", "true");
      pop.onmousedown = (e) => e.preventDefault(); // фокус остаётся в поле
      pop.onclick = (e) => { const x = e.target.closest("[data-v]"); if (x) set(x.dataset.v); };
    }
    hi = list.length ? Math.min(Math.max(hi, 0), list.length - 1) : -1;
    pop.innerHTML = list.length ? list.map(([v, l], i) => `<div class="ms-o${i === hi ? " hi" : ""}" role="option" aria-selected="${i === hi}" data-v="${esc(v)}">${esc(l)}</div>`).join("") : `<div class="ms-none">Ничего не найдено</div>`;
    const h = pop.querySelector(".hi"); if (h) h.scrollIntoView({ block: "nearest" });
  };
  const typed = () => !!inp.value.trim() && inp.value !== lab(hid.value);
  // фокус (в том числе возврат в окно): набранный текст не теряется — список по нему; иначе весь список и текст выделен
  inp.onfocus = () => { hi = -1; const t = typed(); draw(!t); if (!t) inp.select(); };
  inp.oninput = () => { hi = 0; draw(false); };
  inp.onblur = () => { if (!inp.value.trim()) hid.value = ""; inp.value = lab(hid.value); close(); };
  inp.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!pop) draw(!typed()); const k = list.length; if (!k) return; hi = e.key === "ArrowDown" ? (hi + 1) % k : hi <= 0 ? k - 1 : hi - 1; draw(!typed()); }
    else if (e.key === "Enter" && pop) { e.preventDefault(); e.stopPropagation(); if (list[hi]) set(list[hi][0]); }
    else if (e.key === "Escape" && pop) { e.stopPropagation(); close(); }
  };
  set(o.value);
  return { get: () => hid.value, set };
}
