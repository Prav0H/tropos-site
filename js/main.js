// Вход, каркас и переходы между разделами.
import { sb, S, loadRefs, isOwner } from "./db.js?v=45";
import { esc, toast, runLeave } from "./ui.js?v=45";
import * as V from "./views.js?v=45";
import * as CRM from "./crm.js?v=45";
import { tasksPage } from "./tasks.js?v=45";
import { objectsPage, objectPage } from "./objects.js?v=45";
import { settings } from "./settings.js?v=45";
import { unreadMap, loadObjMeta } from "./objlib.js?v=45";
import { avaDot } from "./people.js?v=45";
import { offerNew } from "./offers.js?v=45";
import { financePage } from "./finance.js?v=45";
import { telegramDialog } from "./cal.js?v=45";
import { dashboard } from "./dash.js?v=45";
import { observeSession, leaveDevice, loadScope, recordVisit } from "./session.js?v=45";
import { pinLogin, linkLogin, profilePage } from "./me.js?v=45";
import { can, NAV_RES, NAV, navSee, navOrdered, applyUi, watchUi } from "./access.js?v=45";

export const APP_VERSION = "1.0.0";
// v27: номер версии — из адреса этого файла (main.js?v=N); на сервере версия записана в sw.js («tropos-vN»)
export const VER = +(new URL(import.meta.url).searchParams.get("v") || 0);
const app = document.getElementById("app");


// значки меню (контурные, 24×24)
const ICONS = {
  dashboard: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  tasks: '<path d="m8 11 3 3 9-9"/><path d="M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h10"/>',
  deals: '<path d="M3 4h18l-7 8.5V19l-4 2v-8.5z"/>',
  clients: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>',
  contracts: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  impl: '<path d="m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
  projects: '<path d="M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Zm0 2h18"/>',
  finance: '<ellipse cx="14" cy="5.5" rx="7" ry="3"/><path d="M7 5.5v5M21 5.5v9c0 1.6-2.6 3-6 3M21 10c0 1.7-3 3-7 3"/><ellipse cx="8" cy="14" rx="6" ry="3"/><path d="M2 14v4c0 4 12 4 12 0v-4"/>',
  analytics: '<path d="M5 20V10M11 20V4M17 20v-7M2 20h20"/>',
  requests: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/><path d="M8 14h3v3H8z"/>',
  settings: '<path d="M4 6h8M18 6h2M4 12h2M12 12h8M4 18h10M20 18h0"/><circle cx="15" cy="6" r="2.2"/><circle cx="9" cy="12" r="2.2"/><circle cx="17" cy="18" r="2.2"/>',
};
const HUB_TAB = { offers: "offers", list: "contracts", invoices: "docs", acts: "docs" };
const MOVED = { calendar: "#/tasks/cal", invoices: "#/contracts/invoices", acts: "#/contracts/acts", payouts: "#/finance/salary", price: "#/settings/company/price", catalog: "#/settings/company/price", org: "#/settings/people" };
// старые вкладки карточки проекта → новые
const OBJ_TAB = { schedule: "gpr", money: "fin", members: "people", accept: "gpr" };

function loginView(msg = "") { return pinLogin(app, start, (m) => mailLogin(m || msg), msg); }
function mailLogin(msg = "") {
  app.innerHTML = `<div class="login"><form class="box" id="lf">
    <div class="logo">tropos <span class="pill"></span></div>
    <div class="bar"></div>
    <h2>Вход</h2>
    <label class="f">Почта<input name="email" type="email" inputmode="email" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
    <label class="f">Пароль<span class="pw"><input name="password" type="password" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" required><button type="button" class="pw-eye" aria-label="Показать пароль">👁</button></span></label>
    ${msg ? `<div class="note">${esc(msg)}</div>` : ""}
    <button class="btn primary" type="submit">Войти</button>
    <span class="small muted">Доступ выдаёт владелец. Забыли пароль — напишите Левону.</span><button type="button" class="btn ghost sm" id="byPin">← Войти по коду</button>
  </form></div>`;
  const bp = document.getElementById("byPin"); if (bp) bp.onclick = () => loginView();
  const eye = document.querySelector(".pw-eye"); if (eye) eye.onclick = () => { const i = document.querySelector("#lf [name=password]"); i.type = i.type === "password" ? "text" : "password"; };
  document.getElementById("lf").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector("button");
    btn.disabled = true; btn.textContent = "Вхожу…";
    const email = f.email.value.trim().toLowerCase(), password = f.password.value.replace(/\s+$/, "");
    let error;
    try { ({ error } = await sb.auth.signInWithPassword({ email, password })); } catch (err) { error = err; }
    if (error) {
      const m = String(error.message || error);
      loginView(/invalid login|credentials/i.test(m) ? "Неверная почта или пароль. Проверьте раскладку клавиатуры." : /fetch|network|load failed/i.test(m) ? "Нет связи с сервером. Проверьте интернет и попробуйте ещё раз." : /confirm/i.test(m) ? "Почта не подтверждена — напишите Левону." : "Не удалось войти: " + m);
      const fe = document.querySelector("#lf [name=email]"); if (fe) fe.value = email;
    } else start();
  };
}

function shell() {
  const hidden = new Set(S.profile.menu_hidden || []);
  const top = navOrdered((S.profile.prefs || {}).menu_order).filter((n) => navSee(n[0]) && !hidden.has(n[0]));
  const nav = [...top, ...(top.length ? [["sep"]] : []), NAV.find((n) => n[0] === "settings")];
  app.innerHTML = `<div class="shell">
    <aside class="side">
      <a class="logo" href="#/" aria-label="Tropos — рабочий стол"><span class="lg-t" aria-hidden="true">T</span><span class="lg-w">tropos</span></a>
      ${nav.map(([k, l, h]) => (k === "sep" ? `<div class="nav-sep"></div>` : `<a class="nav" data-k="${k}" href="${h}"><svg class="ni" viewBox="0 0 24 24" aria-hidden="true">${ICONS[k] || ""}</svg>${l}${k === "impl" || k === "projects" ? `<em class="nav-n" data-nn="${k}" hidden></em>` : ""}</a>`)).join("")}
      <div class="sp"></div>
      <div class="me">${S.profile.person_id ? `<a href="#/me" class="me-ava" aria-label="Профиль" data-mebtn aria-haspopup="true" aria-expanded="false" title="${esc(S.profile.name)}">${avaDot(S.profile.person_id)}</a>` : ""}<span class="ver">v${VER}</span><div class="me-txt"><a href="#/me" class="me-link"><b>${esc(S.profile.name)}</b> · ${isOwner() ? "владелец" : "сотрудник"}</a><br><a href="#/me" class="me-sm">Профиль</a> · <button id="tgcon">Telegram</button> · <button id="logout">Выйти на этом устройстве</button></div></div>
    </aside>
    <main id="main"></main>
  </div>`;
  document.getElementById("tgcon").onclick = telegramDialog;
  // узкое меню (компьютер): имя, «Профиль», «Telegram», «Выйти» — во всплывающем окошке по нажатию на фото
  const me = app.querySelector(".side .me"), mb = app.querySelector("[data-mebtn]");
  if (me && mb) {
    mb.onclick = (e) => { if (window.innerWidth <= 860) return; e.preventDefault(); const on = !me.classList.contains("open"); me.classList.toggle("open", on); mb.setAttribute("aria-expanded", String(on)); };
    document.addEventListener("click", (e) => { if (me.classList.contains("open") && !me.contains(e.target)) { me.classList.remove("open"); mb.setAttribute("aria-expanded", "false"); } });
    me.querySelectorAll(".me-txt a, .me-txt button").forEach((x) => x.addEventListener("click", () => me.classList.remove("open")));
  }
  document.getElementById("logout").onclick = leaveDevice;
}

let routeN = 0;
async function route(initial) {
  const main = document.getElementById("main");
  if (!main) return;
  const h = location.hash.replace(/^#\/?/, "");
  const [sec = "", id = "", sub = ""] = h.split("/");
  const key = sec || "dashboard";
  runLeave(); // отписаться от чата и прочего с прошлого экрана
  if (key === "dev") return location.replace(`#/projects${id ? "/" + id + (sub ? "/" + (OBJ_TAB[sub] ?? sub) : "") : ""}`);
  if ((key === "impl" || key === "projects") && sub in OBJ_TAB) return location.replace(`#/${key}/${id}${OBJ_TAB[sub] ? "/" + OBJ_TAB[sub] : ""}`);
  // старые адреса разделов, которые переехали во вкладки
  if (MOVED[key] || (key === "offers" && id !== "new")) return location.replace(MOVED[key] || "#/contracts/offers");
  // «Документация»: КП, договоры, счета, акты; без вкладки в адресе — первая доступная
  const hubTab = key !== "contracts" ? "" : HUB_TAB[id] ? id : !id ? ["offers", "list", "invoices"].find((t) => can(HUB_TAB[t], "see")) || "offers" : "";
  const navKey = key === "pipelines" ? "deals" : key === "offers" ? "contracts" : key;
  // раздел прав: у вкладки «Документации» — свой; настройки открыты всем (у сотрудника там только «Моё меню»)
  const res = hubTab ? HUB_TAB[hubTab] : NAV_RES[key];
  document.querySelectorAll(".side a.nav").forEach((a) => a.classList.toggle("on", a.dataset.k === navKey));
  const my = ++routeN; // если пока грузится раздел, человек ушёл в другой — старый не рисуем поверх
  const box = document.createElement("div"); box.innerHTML = `<div class="boot boot-late">Загрузка…</div>`; // надпись — только если раздел грузится дольше 0,3 с
  main.replaceChildren(box);
  if (key === "dashboard" && !can("dashboard","see")) {
    const first = app.querySelector(".side a.nav");
    return location.replace(first?.getAttribute("href") || "#/me");
  }
  if (res && !can(res, "see")) { box.innerHTML = `<div class="empty">Нет доступа к разделу. Доступ выдаёт владелец в «Настройки → Люди».</div>`; return; }
  applyUi(res);
  try {
    if (key === "dashboard") await dashboard(box);
    else if (key === "clients") id ? await V.clientCard(box, id) : await V.clients(box);
    else if (key === "contracts") id === "new" ? await V.wizard(box, sub) : id && !hubTab ? await V.contractCard(box, id) : await V.contractsHub(box, hubTab);
    else if (key === "finance") await financePage(box, id);
    else if (key === "requests") await V.requests(box);
    else if (key === "me") await profilePage(box);
    else if (key === "deals") await CRM.dealsPage(box, id);
    else if (key === "pipelines") await CRM.pipelinesSettings(box);
    else if (key === "analytics") await CRM.analytics(box);
    else if (key === "tasks") await tasksPage(box, id);
    else if (key === "impl") id ? await objectPage(box, "client", id, sub) : await objectsPage(box, "client", initial?.listing);
    else if (key === "projects") id ? await objectPage(box, "dev", id, sub) : await objectsPage(box, "dev", initial?.listing);
    else if (key === "offers") await offerNew(box, sub);
    else if (key === "settings") await settings(box, id, sub);
    else box.innerHTML = `<div class="empty">Раздел не найден</div>`;
  } catch (e) {
    console.error(e);
    if (my === routeN) {
      box.innerHTML = `<div class="empty">Не удалось загрузить раздел: ${esc(e.message)}<br><br><button class="btn grad" data-retry>Повторить</button> <button class="btn ghost" data-reload>Обновить страницу</button></div>`;
      const rb = box.querySelector("[data-retry]"); if (rb) rb.onclick = () => route();
      box.querySelector("[data-reload]").onclick = () => location.reload();
    }
  }
  if (my !== routeN) return;
  window.scrollTo(0, 0);
  refreshBadges(initial?.listing?.unread);
}

/* непрочитанные сообщения чатов — числа у «Внедрения» и «Проектов» в меню */
let badgeT = 0;
async function refreshBadges(known) {
  if (Date.now() - badgeT < 3000) return; badgeT = Date.now();
  try {
    const un = known ?? await unreadMap();
    const meta = Object.keys(un).length ? await loadObjMeta() : { objects: [] };
    const sum = { impl: 0, projects: 0 };
    for (const [pid, n] of Object.entries(un)) { const o = meta.objects.find((x) => x.id === pid); if (o) sum[o.kind === "dev" ? "projects" : "impl"] += n; }
    document.querySelectorAll("[data-nn]").forEach((em) => { const n = sum[em.dataset.nn] || 0; em.hidden = !n; em.textContent = n > 99 ? "99+" : n; em.title = n ? `Непрочитанных сообщений: ${n}` : ""; });
  } catch (e) { /* значки — не главное */ }
}
window.addEventListener("tropos:unread", () => { badgeT = 0; refreshBadges(); });
setInterval(() => { if (!document.hidden && document.getElementById("main")) refreshBadges(); }, 60000);

// ожидание с пределом: не висеть на «Загрузке» вечно
const limit = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("timeout")), ms))]);
function bootStuck() {
  window.__dismissPin?.();
  app.innerHTML = `<div class="boot" style="padding:40px 20px;line-height:1.5">Tropos долго не отвечает.<br><small class="muted">Проверьте интернет и нажмите «Обновить». Не помогло — «Войти заново».</small><br><br>
    <button class="btn primary" data-reload>Обновить</button> <button class="btn" id="relog">Войти заново</button></div>`;
  app.querySelector("[data-reload]").onclick = () => location.reload();
  document.getElementById("relog").onclick = () => { try { localStorage.removeItem("tropos_auth"); } catch (e) {} location.reload(); };
}

async function start() {
  window.__booted = true; clearTimeout(window.__bootTimer);
  try {
    if (location.hash.startsWith("#/k/")) await limit(linkLogin(), 20000);
    const { data, error } = await limit(sb.auth.getSession(), 15000);
    if (error) return bootStuck();
    if (!data.session) return loginView();
    window.__dismissPin?.();
    if (app.querySelector(".login")) app.innerHTML = '<div class="boot" role="status">Загружаем рабочий стол…</div>';
    S.user = data.session.user;
  } catch (e) { return bootStuck(); }
  let initial;
  try {
    const kind = ({"#/projects":"dev","#/impl":"client"})[location.hash] || null;
    initial = await limit(loadRefs(kind), 20000);
    if (!await limit(loadScope(initial), 16000)) {
      S.user = S.profile = null;
      await sb.auth.signOut({scope:"local"});
      return loginView("Доступ к программе закрыт. Обратитесь к владельцу.");
    }
  } catch { return bootStuck(); }
  shell();
  watchUi();
  route(initial);
  recordVisit();
}

// профиль: скрыли или вернули раздел — перерисовать меню
window.addEventListener("tropos:menu", () => { shell(); route(); });
window.addEventListener("hashchange", route);
document.addEventListener("click", e => { if (e.target.closest?.("[data-device-exit]")) leaveDevice(); });
// ссылки-кнопки href="javascript:void 0": переход по ним запрещён правилом безопасности страницы — гасим его, обработчик кнопки срабатывает как обычно
document.addEventListener("click", (e) => { const a = e.target.closest && e.target.closest('a[href^="javascript:"]'); if (a) e.preventDefault(); }, true);
// двойной щелчок по кнопке «создать / сохранить» не должен делать запись дважды (две встречи, две сделки): второй щелчок двойного нажатия гасим.
// Только главные кнопки, «Сохранить» в окнах и кнопки «+ …», «Создать», «Копировать» и т. п.; стрелки календаря, ↑↓ и прочие щёлкаются как обычно.
const ONCE_TXT = /^\s*(\+|Создать|Сохранить|Добавить|Скопировать|Копировать|Отправить|Сформировать)/;
document.addEventListener("click", (e) => {
  if (e.detail < 2 || !e.target.closest) return;
  const b = e.target.closest("button, a.btn");
  if (b && (b.matches(".primary, .grad, [data-ok]") || ONCE_TXT.test(b.textContent))) { e.stopPropagation(); e.preventDefault(); }
}, true);
window.addEventListener("unhandledrejection", (e) => toast((e.reason && e.reason.message) || "Ошибка", true));
observeSession();
start();

/* ---------- v27: «Вышла новая версия — Обновить» ----------
   Открытая страница и приложение на iPhone сами не перезагружаются. Раз в 10 минут и при возвращении в программу
   читаем sw.js с сервера (мимо кэша): если там версия новее — показываем плашку с кнопкой «Обновить». */
let verShown = false;
async function checkVersion() {
  if (verShown || !VER || document.hidden) return;
  try {
    const r = await fetch(new URL("../sw.js", import.meta.url), { cache: "no-store" });
    if (!r.ok) return;
    const m = /tropos-v(\d+)/.exec(await r.text());
    if (m && +m[1] > VER) showUpdate(+m[1]);
  } catch (e) {}
}
function showUpdate(n) {
  verShown = true;
  const b = document.createElement("div");
  b.className = "upd"; b.setAttribute("role", "status");
  b.innerHTML = `<span>Вышла новая версия ${n}</span><button type="button" class="btn primary sm" data-upd>Обновить</button><button type="button" class="upd-x" data-updx aria-label="Напомнить позже">✕</button>`;
  document.body.appendChild(b);
  b.querySelector("[data-upd]").onclick = async () => {
    b.querySelector("[data-upd]").disabled = true;
    try { const reg = navigator.serviceWorker && (await navigator.serviceWorker.getRegistration()); if (reg) await reg.update(); } catch (e) {}
    // страница могла остаться в кэше браузера (до 10 минут) — сначала забираем свежую с сервера
    const base = new URL("../", import.meta.url);
    await Promise.all([fetch(base, { cache: "reload" }), fetch(new URL("index.html", base), { cache: "reload" })].map((p) => p.catch(() => {})));
    location.reload();
  };
  b.querySelector("[data-updx]").onclick = () => { b.remove(); setTimeout(() => { verShown = false; }, 60 * 60 * 1000); };
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkVersion(); });
setInterval(checkVersion, 10 * 60 * 1000);
setTimeout(checkVersion, 8000);
