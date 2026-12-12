// Перетаскивание плиток мышью и пальцем (долгое нажатие) — без HTML5 drag-and-drop, поэтому работает и на телефоне.
// dnd(root, { item, zone, onDrop(el, zone, before), canDrag(el), sort, scroll })
//   item — плитка, zone — куда кладём; sort: true — показывать место вставки (before — плитка, перед которой положили);
//   grid: true — плитки стоят по несколько в ряд (рабочий стол): место ищется по строке и столбцу, подсвечивается соседняя плитка.
import { zk } from "./ui.js?v=27";
const LIVE = new Set();
export let dndAt = 0; // когда закончилось последнее перетаскивание (чтобы не сработал щелчок)
export const justDragged = () => Date.now() - dndAt < 350;

export function dnd(root, o) {
  for (const off of [...LIVE]) if (!off.root.isConnected || off.root === root) off(); // убрать обработчики со старых экранов и прежние на этом же месте
  let st = null, raf = 0;
  const pt = (e) => (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || e;
  const begin = (e, touch) => {
    const el = e.target.closest(o.item);
    if (!el || !root.contains(el) || e.target.closest(o.ignore || "input,select,textarea,button,a,label,[data-nodrag]")) return;
    if (o.canDrag && !o.canDrag(el)) return;
    const p = pt(e);
    st = { el, x0: p.clientX, y0: p.clientY, x: p.clientX, y: p.clientY, touch, on: false };
    if (touch) st.timer = setTimeout(() => { if (st && !st.on) start(); }, o.longPress || 380);
  };
  const start = () => {
    st.on = true;
    const r = st.el.getBoundingClientRect();
    st.dx = Math.min(st.x0 - r.left, r.width - 10); st.dy = Math.min(st.y0 - r.top, r.height - 6);
    st.ghost = st.el.cloneNode(true);
    st.k = zk(); st.ghost.classList.add("dnd-ghost"); st.ghost.style.width = r.width / st.k + "px";
    document.body.appendChild(st.ghost);
    st.el.classList.add("dnd-src"); document.body.classList.add("dnd-on");
    if (st.touch && navigator.vibrate) try { navigator.vibrate(12); } catch (e) {}
    place(); tick();
  };
  const zoneAt = (x, y) => {
    st.ghost.style.display = "none";
    const under = document.elementFromPoint(x, y);
    st.ghost.style.display = "";
    const z = under && under.closest(o.zone);
    return z && root.contains(z) ? z : null;
  };
  const place = () => {
    st.ghost.style.transform = `translate(${(st.x - st.dx) / st.k}px,${(st.y - st.dy) / st.k}px)`;
    const z = zoneAt(st.x, st.y);
    if (st.zone !== z) { if (st.zone) st.zone.classList.remove("dnd-over"); st.zone = z; if (z) z.classList.add("dnd-over"); }
    if (o.sort) {
      let before = null;
      const zw = z && o.grid ? z.getBoundingClientRect().width : 0;
      if (z) for (const it of z.querySelectorAll(o.item)) {
        if (it === st.el) continue;
        const r = it.getBoundingClientRect(), row = o.grid && r.width < zw * 0.9; // плитка не во всю ширину — место по строке и столбцу
        if (row ? st.y < r.top || (st.y <= r.bottom && st.x < r.left + r.width / 2) : st.y < r.top + r.height / 2) { before = it; break; }
      }
      st.before = before;
      if (o.grid) {
        const rest = z ? [...z.querySelectorAll(o.item)].filter((x) => x !== st.el) : [];
        const hl = before || rest[rest.length - 1] || null, cls = before ? "dnd-before" : "dnd-after";
        if (st.hl && (st.hl !== hl || st.hlc !== cls)) st.hl.classList.remove(st.hlc);
        if (hl) hl.classList.add(cls);
        st.hl = hl; st.hlc = cls;
      } else {
        if (!st.mark) { st.mark = document.createElement("div"); st.mark.className = "dnd-mark"; }
        if (z) { const host = before ? before.parentNode : (o.list && z.querySelector(o.list)) || z; host.insertBefore(st.mark, before); } else st.mark.remove();
      }
    }
  };
  // автопрокрутка у края списка и окна, пока держим плитку
  const tick = () => {
    if (!st || !st.on) return;
    const edge = 48, sp = 14, H = window.innerHeight;
    if (st.y < edge) window.scrollBy(0, -sp); else if (st.y > H - edge) window.scrollBy(0, sp);
    const box = st.zone && (o.scroll ? st.zone.querySelector(o.scroll) || st.zone : st.zone);
    if (box && box.scrollHeight > box.clientHeight) { const r = box.getBoundingClientRect(); if (st.y < r.top + edge) box.scrollTop -= sp; else if (st.y > r.bottom - edge) box.scrollTop += sp; }
    const hs = o.hscroll && (root.matches(o.hscroll) ? root : root.querySelector(o.hscroll));
    if (hs && hs.scrollWidth > hs.clientWidth) { const r = hs.getBoundingClientRect(); if (st.x < r.left + edge) hs.scrollLeft -= sp; else if (st.x > r.right - edge) hs.scrollLeft += sp; }
    raf = requestAnimationFrame(tick);
  };
  const move = (e) => {
    if (!st) return;
    const p = pt(e); st.x = p.clientX; st.y = p.clientY;
    if (!st.on) {
      const dist = Math.abs(st.x - st.x0) + Math.abs(st.y - st.y0);
      if (st.touch) { if (dist > 10) { clearTimeout(st.timer); st = null; } return; } // палец поехал раньше долгого нажатия — это прокрутка
      if (dist < 6) return;
      start();
    }
    if (e.cancelable) e.preventDefault();
    place();
  };
  const end = async () => {
    if (!st) return;
    clearTimeout(st.timer); cancelAnimationFrame(raf);
    const s = st; st = null;
    if (!s.on) return;
    dndAt = Date.now();
    s.ghost.remove(); s.el.classList.remove("dnd-src"); document.body.classList.remove("dnd-on");
    if (s.zone) s.zone.classList.remove("dnd-over");
    if (s.mark) s.mark.remove();
    if (s.hl) s.hl.classList.remove(s.hlc);
    if (s.zone) { try { await o.onDrop(s.el, s.zone, s.before || null); } catch (e) { console.error(e); } }
  };
  const md = (e) => { if (e.button === 0) begin(e, false); };
  const ts = (e) => begin(e, true);
  const cm = (e) => { if (st && st.touch) e.preventDefault(); }; // долгое нажатие не открывает меню телефона
  root.addEventListener("mousedown", md);
  root.addEventListener("touchstart", ts, { passive: true });
  root.addEventListener("contextmenu", cm);
  document.addEventListener("mousemove", move);
  document.addEventListener("touchmove", move, { passive: false });
  document.addEventListener("mouseup", end);
  document.addEventListener("touchend", end);
  document.addEventListener("touchcancel", end);
  const off = () => {
    root.removeEventListener("mousedown", md); root.removeEventListener("touchstart", ts); root.removeEventListener("contextmenu", cm);
    document.removeEventListener("mousemove", move); document.removeEventListener("touchmove", move);
    document.removeEventListener("mouseup", end); document.removeEventListener("touchend", end); document.removeEventListener("touchcancel", end);
    LIVE.delete(off);
  };
  off.root = root; LIVE.add(off);
  return off;
}
