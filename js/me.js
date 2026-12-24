// Вход только по коду (без выбора имени) и по личной ссылке; «Профиль» — код, Telegram, уведомления, ссылки для входа. Доступен всем.
import { sb, S, SB_URL, check, loadRefs } from "./db.js?v=42";
import { esc, d, $, $$, toast, modal, field, formData, busy, confirmBox } from "./ui.js?v=42";
import { iso } from "./calendar.js?v=42";
import { telegramDialog } from "./cal.js?v=42";
import { navSee, navOrdered } from "./access.js?v=42";
import { dnd } from "./drag.js?v=42";
import { avaRaw, pickAvatar, saveCard } from "./people.js?v=42";

const FN = SB_URL + "/functions/v1/tg";
const BASE = location.origin + location.pathname;
async function call(body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), body.login === "cfg" ? 8000 : 20000);
  let r, j;
  try {
    r = await fetch(FN, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctrl.signal });
    j = await r.json();
  } catch {
    throw new Error("Служба входа не ответила. Проверьте сеть и повторите попытку.");
  } finally { clearTimeout(timer); }
  if (!r.ok || j.error) throw new Error(j.error || "Сервер не ответил, попробуйте ещё раз");
  return j;
}
async function enter(token_hash) {
  const { error } = await sb.auth.verifyOtp({ token_hash, type: "magiclink" });
  if (error) throw error;
}

// Новый одноразовый ключ запрашиваем только если код уже принят,
// а ответ на обмен ключа потерялся. Отказ или неверный код не повторяем.
async function enterByCode(code, screen) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const j = await call({login:"code", code});
    if (!screen.isConnected) return false;
    if (!j.token_hash) throw new Error("Служба входа не подтвердила код.");
    try {
      await enter(j.token_hash);
      return true;
    } catch (e) {
      const offline = e.name === "Связь" || (e.name === "AuthRetryableFetchError" && !e.status);
      if (!offline) throw e;
      if (attempt || !screen.isConnected) throw new Error("Связь прервалась при входе. Проверьте интернет и повторите попытку.");
      await new Promise(resolve => setTimeout(resolve, 450));
      if (!screen.isConnected) return false;
    }
  }
}
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem("tr_" + k); localStorage.setItem("tr_" + k, v); } catch (e) { return null; } };

/** Вход по личной ссылке: адрес вида …/#/k/<ключ>. Возвращает true, если вошли. */
export async function linkLogin() {
  const m = location.hash.match(/^#\/k\/([A-Za-z0-9_-]{20,})/);
  if (!m) return false;
  history.replaceState(null, "", BASE + "#/");
  try { const j = await call({ login: "link", token: m[1] }); await enter(j.token_hash); return true; }
  catch (e) { toast(e.message, true); return false; }
}

/** Экран входа: только код. Длину кода (4 или 6 цифр) сообщает сервер. Почта и пароль — запасной вариант. */
export async function pinLogin(app, onDone, fallback, msg = "") {
  pref("people", ""); pref("last_person", ""); // прежний экран хранил имена на устройстве
  app.innerHTML = `<div class="login"><div class="box pinbox"><div class="logo">tropos <span class="pill"></span></div><div class="bar"></div><div id="pb"></div>
    <button class="btn ghost sm" id="byMail" style="align-self:center">Войти по почте и паролю</button></div></div>`;
  $("#byMail", app).onclick = () => { document.onkeydown = null; fallback(); };
  const pb = $("#pb", app);
  let len = 4, code = "";
  const dots = () => $$(".pin-dots i", pb).forEach((x, i) => x.classList.toggle("on", i < code.length));
  const draw = (err = "") => {
    code = "";
    pb.innerHTML = `<h2>Введите код</h2><div class="small muted">Вход сохранится на этом устройстве</div>
      <div class="pin-dots" aria-hidden="true">${"<i></i>".repeat(len)}</div><div class="pin-err" role="alert">${esc(err)}</div>
      <div class="pin-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, "", 0, "⌫"].map((k) => k === "" ? "<span></span>" : `<button data-k="${k}" aria-label="${k === "⌫" ? "Стереть" : k}">${k}</button>`).join("")}</div>`;
    $$("[data-k]", pb).forEach((b) => (b.onclick = () => press(b.dataset.k)));
  };
  const go = async () => {
    pb.classList.add("busy");
    try { if (await enterByCode(code, pb)) { document.onkeydown = null; onDone(); } }
    catch (e) { pb.classList.remove("busy"); draw(e.message); $(".pin-dots", pb).classList.add("shake"); }
  };
  const press = (k) => { if (pb.classList.contains("busy")) return; if (k === "⌫") code = code.slice(0, -1); else if (code.length < len) code += k; dots(); if (code.length === len) go(); };
  const keyboard = (e) => { if (!pb.isConnected || !$(".pin-pad", pb)) return (document.onkeydown = null); if (/^[0-9]$/.test(e.key)) press(e.key); if (e.key === "Backspace") press("⌫"); };
  async function settings() {
    pb.classList.add("busy");
    pb.innerHTML = '<div role="status">Проверяем связь…</div>';
    try {
      const cfg = await call({ login: "cfg" });
      if (![4, 6].includes(cfg.len)) throw new Error("Не удалось получить настройки входа.");
      len = cfg.len; draw(msg);
      pb.classList.remove("busy");
      if (pb.isConnected) document.onkeydown = keyboard;
    } catch (e) {
      pb.classList.remove("busy");
      pb.innerHTML = '<div role="alert"></div><button class="btn primary" data-again>Повторить</button>';
      pb.firstChild.textContent = e.message;
      pb.lastChild.onclick = settings;
    }
  }
  settings();
}

/** Окно со ссылкой для входа: показывается один раз, кнопка «Скопировать». */
export function showLink(url, done) {
  modal({ title: "Ссылка готова", body: `<p class="small" style="margin:0">Откройте её на нужном устройстве и сохраните в закладки или на экран «Домой». <b>Ссылка показывается один раз.</b></p><textarea rows="3" readonly id="lk">${esc(url)}</textarea>`,
    footer: `<button class="btn primary" data-cp>Скопировать</button>`,
    onMount: (e2, c2) => (e2.querySelector("[data-cp]").onclick = async () => { try { await navigator.clipboard.writeText(url); toast("Скопировано"); c2(); if (done) done(); } catch (er) { e2.querySelector("#lk").select(); toast("Выделено — нажмите Ctrl+C"); } }) });
}

/* ====================== Профиль ====================== */
const NOTIFY = [["task", "Новая задача мне"], ["done", "Мою задачу выполнили"], ["lead", "Новые заявки"], ["meeting", "Новые встречи"], ["remind", "Напоминание о встрече за 30 минут"], ["digest", "Утренняя сводка в 8:00"]];
export const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
export const sha = async (t) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t))), (b) => b.toString(16).padStart(2, "0")).join("");

/** Имя и фото: каждый меняет своё сам (функция set_my_card в базе). Без фото везде показывается имя. */
export function nameCard(me) {
  return `<div class="card" id="mycard"><div class="sec-t">Имя и фото</div>
    <div class="row" style="gap:14px;align-items:center;flex-wrap:nowrap"><button class="ava-pick" data-ava title="Сменить фото" aria-label="Сменить фото">${avaRaw(me.name, me.avatar, "l")}</button>
      <div class="grow" style="min-width:0"><label class="f">Фамилия и имя<input data-myname value="${esc(me.name)}" maxlength="80" autocomplete="name"></label>
        <div class="row" style="gap:6px;margin-top:8px"><button class="btn primary sm" data-savename>Сохранить имя</button>${me.avatar ? `<button class="btn sm ghost" data-noava>Убрать фото</button>` : ""}</div></div></div>
    </div>`;
}
export function bindNameCard(main, me, re) {
  const save = async (name, avatar, msg) => { try { await saveCard(me.id, name, avatar); toast(msg); window.dispatchEvent(new Event("tropos:menu")); } catch (e) { toast(e.message, true); } };
  $("[data-ava]", main).onclick = async () => { const a = await pickAvatar(); if (a) await save(me.name, a, "Фото обновлено"); };
  $("[data-savename]", main).onclick = () => { const n = $("[data-myname]", main).value.trim(); if (!n) return toast("Введите имя", true); save(n, me.avatar, "Имя сохранено"); };
  const na = $("[data-noava]", main); if (na) na.onclick = () => save(me.name, "", "Фото убрано");
}

/** «Моё меню»: свой порядок разделов (перетащить за ⋮⋮) и какие показывать. Доступ не меняется — раздел можно вернуть. */
export function menuCard() {
  const hidden = new Set(S.profile.menu_hidden || []);
  const items = navOrdered((S.profile.prefs || {}).menu_order).filter((n) => navSee(n[0]));
  return `<div class="card" id="mymenu"><div class="sec-t">Моё меню</div>
    <div class="mn-list" data-mnl>${items.map(([k, l]) => `<div class="mn-i" data-mk="${k}"><span class="mn-h" title="Перетащите, чтобы поменять порядок" aria-hidden="true">⋮⋮</span><label class="ntf"><input type="checkbox" data-mn="${k}"${hidden.has(k) ? "" : " checked"}><span class="wsw-i"></span><span><b>${l}</b></span></label></div>`).join("")}</div></div>`;
}
export function bindMenu(main) {
  $$("[data-mn]", main).forEach((cb) => (cb.onchange = async () => {
    const hidden = new Set(S.profile.menu_hidden || []);
    if (cb.checked) hidden.delete(cb.dataset.mn); else hidden.add(cb.dataset.mn);
    const list = [...hidden];
    const r = await sb.rpc("set_my_menu", { hidden: list });
    if (r.error) { cb.checked = !cb.checked; return toast(r.error.message, true); }
    S.profile.menu_hidden = list;
    toast(cb.checked ? "Раздел вернулся в меню" : "Раздел скрыт из меню");
    window.dispatchEvent(new Event("tropos:menu"));
  }));
  const box = $("[data-mnl]", main);
  if (box) dnd(box, { item: ".mn-i", zone: "[data-mnl]", sort: true, onDrop: async (el, zone, before) => {
    if (before !== el) zone.insertBefore(el, before);
    const order = $$("[data-mk]", zone).map((x) => x.dataset.mk);
    const r = await sb.rpc("set_my_prefs", { p: { menu_order: order } });
    if (r.error) return toast(r.error.message, true);
    S.profile.prefs = { ...(S.profile.prefs || {}), menu_order: order };
    toast("Порядок меню сохранён");
    window.dispatchEvent(new Event("tropos:menu"));
  } });
}

export async function profilePage(main, o = {}) {
  await loadRefs();
  const me = S.people.find((p) => p.id === S.profile.person_id);
  if (!me) { main.innerHTML = `<div class="page-head"><h1>Профиль</h1><button class="btn sm" data-device-exit>Выйти на этом устройстве</button></div><div class="cols"><div class="stack"><div class="note">Ваш вход не связан с человеком в «Настройки → Люди». Напишите владельцу.</div></div></div>`; return; }
  const [pin, links, tg] = await Promise.all([sb.from("pins").select("pin").eq("person_id", me.id).maybeSingle(), sb.from("login_links").select("*").eq("person_id", me.id).order("created_at"), sb.from("tg_links").select("*").eq("person_id", me.id).maybeSingle()]);
  const N = { task: true, done: true, lead: true, meeting: true, remind: true, digest: true, ...(me.notify || {}) };
  const re = () => profilePage(main);
  main.innerHTML = `<div class="page-head"><h1>Профиль</h1><button class="btn sm" data-device-exit>Выйти на этом устройстве</button></div>
    <div class="cols"><div class="stack">
      ${nameCard(me)}
      <div class="card"><div class="sec-t">Уведомления в Telegram</div>
        ${tg.data ? "" : `<div class="note" style="margin-bottom:10px">Telegram не подключён — уведомлений не будет. <button class="btn sm" id="tgc">Подключить</button></div>`}
        <div class="stack" style="gap:10px">${NOTIFY.map(([k, l]) => `<label class="ntf"><input type="checkbox" data-n="${k}"${N[k] !== false ? " checked" : ""}><span class="wsw-i"></span><span><b>${l}</b></span></label>`).join("")}</div></div>
      <div class="card"><div class="row between"><div class="sec-t" style="margin:0">Личные ссылки для входа</div><button class="btn sm" id="nl">+ Ссылка</button></div>
        ${links.data && links.data.length ? `<div class="tw"><table class="t">${links.data.map((l) => `<tr><td><b>${esc(l.label || "Ссылка")}</b><div class="small muted">создана ${d(iso(new Date(l.created_at)))}${l.last_used ? ` · вход ${new Date(l.last_used).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : " · ещё не входили"}</div></td><td class="n"><button class="btn sm ghost danger" data-lr="${l.id}">Отозвать</button></td></tr>`).join("")}</table></div>` : `<div class="muted small">Ссылок нет</div>`}</div>
    </div><div class="stack">
      <div class="card"><div class="sec-t">Код для входа</div>
        <div class="pin-show">${pin.data ? `<b data-pin>${"•".repeat(pin.data.pin.length)}</b><button class="btn sm ghost" id="sp">Показать</button>` : `<span class="muted">не задан</span>`}</div>
        <button class="btn sm" id="sv" style="margin-top:10px">${pin.data ? "Новый код" : "Получить код"}</button></div>
      <div class="card"><div class="sec-t">Telegram</div>${tg.data ? `<div>Подключён${tg.data.username ? ` к @${esc(tg.data.username)}` : ""}</div>` : `<div class="muted">Не подключён</div>`}<button class="btn sm" id="tgc2" style="margin-top:8px">${tg.data ? "Настроить" : "Подключить"}</button></div>
      <div class="card"><div class="sec-t">Приложение на телефоне</div><p class="small" style="margin:0">iPhone: откройте Tropos в Safari → кнопка «Поделиться» → «На экран „Домой“». Войдите в приложении один раз — дальше оно помнит вход.</p><p class="small muted" style="margin:8px 0 0">Версия программы: ${+(new URL(import.meta.url).searchParams.get("v") || 0) || "—"}</p></div>
    </div></div>`;
  $$("[data-n]", main).forEach((cb) => (cb.onchange = async () => { const r = await sb.rpc("set_my_notify", { p: { [cb.dataset.n]: cb.checked } }); if (r.error) return toast(r.error.message, true); toast(cb.checked ? "Включено" : "Выключено"); await loadRefs(); }));
  bindNameCard(main, me, re);
  ["#tgc", "#tgc2"].forEach((s) => { const b = $(s, main); if (b) b.onclick = telegramDialog; });
  let shown = false;
  const showPin = (v) => { shown = v; const b = $("[data-pin]", main), sp = $("#sp", main); if (!b || !pin.data) return; b.textContent = v ? pin.data.pin : "•".repeat(pin.data.pin.length); sp.textContent = v ? "Скрыть" : "Показать"; };
  const sp = $("#sp", main); if (sp) sp.onclick = () => showPin(!shown);
  if (o.showPin) showPin(true);
  // свой код не выбирается: иначе по ответу «код занят» можно найти чужой. База выдаёт новый случайный и показывает его.
  $("#sv", main).onclick = async (e) => {
    if (pin.data && !(await confirmBox("Выдать новый код? Старый перестанет работать.", "Новый код"))) return;
    busy(e.target, true, "…"); const r = await sb.rpc("new_pin", {}); busy(e.target, false);
    if (r.error) return toast(r.error.message, true);
    await profilePage(main, { showPin: true });
    toast("Новый код выдан — запомните его");
  };
  $("#nl", main).onclick = () => modal({
    title: "Новая ссылка для входа", body: field("Для какого устройства", "label", "", { ph: "Мой iPhone" }),
    footer: `<button class="btn" data-close>Отмена</button><button class="btn primary" data-ok>Создать</button>`,
    onMount: (el, close) => (el.querySelector("[data-ok]").onclick = async () => {
      const label = formData(el).label || "Ссылка", tok = randomToken();
      const r = await sb.from("login_links").insert({ person_id: me.id, token_hash: await sha(tok), label }); if (r.error) return toast(r.error.message, true);
      close(); showLink(`${BASE}#/k/${tok}`, re); re();
    }),
  });
  $$("[data-lr]", main).forEach((b) => (b.onclick = async () => { if (!(await confirmBox("Отозвать ссылку? По ней больше нельзя будет войти.", "Отозвать"))) return; const r = await sb.from("login_links").delete().eq("id", b.dataset.lr); if (r.error) return toast(r.error.message, true); toast("Ссылка отозвана"); re(); }));
}
