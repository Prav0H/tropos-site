// Права доступа у каждого человека — по образцу «Включи систему» (RoleResourceEnum):
// раздел → набор галочек, у каждой галочки «implies» (включает нужные ей). Владелец видит всё.
// Галочки проверяет и база (has_perm, sql/16_objects_security.sql). Объекты «Внедрение» и «Проекты» — по участникам (obj_can).
import { S } from "./db.js?v=43";

const W = (t = "Просмотр") => ({ key: "watch", title: t });
const OWN = (t) => ({ key: "watchOwn", title: t });
const ALL = (t, im = ["watchOwn"]) => ({ key: "watchAll", title: t, implies: im });
const CR = (im, t = "Создание") => ({ key: "create", title: t, implies: im });
const ED = (im, t = "Редактирование") => ({ key: "edit", title: t, implies: im });
const DL = (t = "Удаление") => ({ key: "delete", title: t, implies: ["edit"] });

export const RESOURCES = [
  { group: "Работа", key: "dashboard", title: "Главная", desc: "Рабочий стол: задачи на сегодня, сделки, внедрение.", perms: [W(), { key: "money", title: "Видеть деньги", implies: ["watch"] }] },
  { group: "Работа", key: "tasks", title: "Задачи", desc: "Свои задачи и задачи сделок. Задачи внедрения и проектов открываются галочками участника в самом объекте.", perms: [OWN("Свои задачи"), ALL("Все вне проектов и внедрений"), CR(["watchOwn"]), ED(["watchOwn"]), DL()] },
  { group: "Работа", key: "deals", title: "Продажи", desc: "Воронки и карточки сделок.", perms: [OWN("Свои сделки"), ALL("Все сделки"), CR(["watchOwn"]), ED(["watchOwn"]), DL()] },
  { group: "Работа", key: "calendar", title: "Календарь", desc: "Встречи с клиентами и занятость сотрудников (календарь — в «Задачах»).", perms: [W(), CR(["watch"]), ED(["watch"], "Редактирование и настройки"), DL()] },
  { group: "Работа", key: "clients", title: "Клиенты", desc: "Карточки клиентов и реквизиты.", perms: [W(), CR(["watch"]), ED(["watch"]), DL()] },
  { group: "Работа", key: "impl", title: "Внедрение", desc: "Участнику раздел открывается автоматически. Права на конкретное внедрение задаются в нём.", perms: [W("Раздел в меню")] },
  { group: "Документация", key: "contracts", title: "Договоры", desc: "Договоры, платежи, начисления (вкладка в «Документации»).", perms: [W(), CR(["watch"]), ED(["watch"]), DL()] },
  { group: "Документация", key: "offers", title: "КП", desc: "Коммерческие предложения (первая вкладка «Документации»).", perms: [W(), CR(["watch"]), DL()] },
  { group: "Документация", key: "docs", title: "Счета и акты", desc: "Счета и акты (вкладки в «Документации»).", perms: [W(), CR(["watch"]), { key: "delete", title: "Удаление", implies: ["watch"] }] },
  { group: "Компания", key: "finance", title: "Финансы", desc: "Доступ ко всем деньгам компании. Для одного проекта или внедрения откройте в нём «Участники».", perms: [OWN("Своя зарплата"), ALL("Финансы компании"), ED(["watchAll"], "Вносить операции и выплаты"), DL()] },
  { group: "Компания", key: "projects", title: "Проекты", desc: "Участнику раздел открывается автоматически. Видны только назначенные проекты.", perms: [W("Раздел в меню")] },
  { group: "Компания", key: "analytics", title: "Аналитика", desc: "План и факт продаж.", perms: [W()] },
  { group: "Компания", key: "requests", title: "Запросы в ВС", desc: "Запросы на доработку «Включи систему» по модулям.", perms: [W(), CR(["watch"]), { key: "delete", title: "Удаление", implies: ["watch"] }] },
];
// адрес раздела → раздел прав (настройки и профиль есть у всех: там «Моё меню»)
export const NAV_RES = { dashboard: "dashboard", deals: "deals", pipelines: "deals", tasks: "tasks", impl: "impl", projects: "projects", offers: "offers", contracts: "contracts", clients: "clients", invoices: "docs", acts: "docs", analytics: "analytics", calendar: "calendar", me: null, finance: "finance", payouts: "finance", requests: "requests", settings: null };

// пункты меню по порядку (main.js рисует, «Моё меню» — список «показывать в меню»)
export const NAV = [
  ["dashboard", "Главная", "#/"],
  ["tasks", "Задачи", "#/tasks"],
  ["deals", "Продажи", "#/deals"],
  ["clients", "Клиенты", "#/clients"],
  ["impl", "Внедрение", "#/impl"],
  ["contracts", "Документация", "#/contracts"],
  ["finance", "Финансы", "#/finance"],
  ["projects", "Проекты", "#/projects"],
  ["analytics", "Аналитика", "#/analytics"],
  ["requests", "Запросы в ВС", "#/requests"],
  ["sep"],
  ["settings", "Настройки", "#/settings"],
];
// свой порядок разделов («Моё меню» → profiles.prefs.menu_order); разделов нет в списке — в конце; «Настройки» сюда не входят (всегда внизу)
export function navOrdered(order) {
  const items = NAV.filter((n) => n[0] !== "sep" && n[0] !== "settings"), ord = Array.isArray(order) ? order : [];
  const pos = (k) => { const i = ord.indexOf(k); return i < 0 ? 1000 + items.findIndex((n) => n[0] === k) : i; };
  return [...items].sort((a, b) => pos(a[0]) - pos(b[0]));
}
// что видно в меню: «Документация» — если доступна хоть одна её вкладка; «Настройки» — всем (у сотрудника там только «Моё меню»)
export function navSee(k) {
  if (k === "contracts") return ["contracts", "offers", "docs"].some(r => can(r, "see"));
  return k === "settings" || can(NAV_RES[k], "see");
}

// Членство открывает раздел для своих объектов. Общие галочки при этом не меняются.
function hasObjectSection(res) {
  return !!S.memberships?.some(m => {
    if (res === "finance") return m.perms?.fin_view;
    if (res === "tasks") return m.perms?.tasks_own || m.perms?.tasks_all;
    if (res === "impl") return m.projects?.kind === "client";
    if (res === "projects") return m.projects?.kind === "dev";
    return false;
  });
}

/** Дозаполнить implies до неподвижной точки (как SubscriberRolePermissionsSchema::setData). */
export function closePerms(perms) {
  const out = JSON.parse(JSON.stringify(perms || {}));
  for (const r of RESOURCES) {
    const p = out[r.key] || (out[r.key] = {});
    let ch = true;
    while (ch) { ch = false; for (const d of r.perms) if (p[d.key]) for (const i of d.implies || []) if (!p[i]) { p[i] = true; ch = true; } }
  }
  return out;
}
/** Снять галочку → снять всё, что от неё зависит. */
export function uncheck(perms, res, key) {
  const r = RESOURCES.find((x) => x.key === res), p = perms[res] || {};
  p[key] = false;
  let ch = true;
  while (ch) { ch = false; for (const d of r.perms) if (p[d.key] && (d.implies || []).some((i) => !p[i])) { p[d.key] = false; ch = true; } }
  perms[res] = p;
}

export const isOwnerP = () => S.profile && S.profile.role === "owner";
export const myPerson = () => S.people.find((x) => x.id === (S.profile && S.profile.person_id));
/** Галочки по умолчанию для нового человека: свои задачи, рабочий стол, календарь, разделы «Внедрение» и «Проекты». */
export const NEW_PERSON_PERMS = { dashboard: { watch: true }, tasks: { watchOwn: true, create: true, edit: true }, calendar: { watch: true }, impl: { watch: true }, projects: { watch: true } };
export function can(res, key) {
  if (isOwnerP()) return true;
  const me = myPerson();
  const p = ((me && me.permissions) || {})[res] || {};
  if (key === "see") return !!(p.watch || p.watchOwn || p.watchAll || hasObjectSection(res));
  return !!p[key];
}
/** Видит только своё (есть «свои», нет «все»). */
export const onlyOwn = (res) => !isOwnerP() && can(res, "watchOwn") && !can(res, "watchAll");

/** После отрисовки раздела: спрятать кнопки создания/удаления, закрыть правку — по правам раздела. */
export function applyUi(res) {
  const R = RESOURCES.find((x) => x.key === res), B = document.body.classList;
  // задачи и объекты: права у каждой задачи и объекта свои (task_can, obj_can) — кнопки прячет сам раздел
  if (!R || isOwnerP() || ["tasks", "impl", "projects"].includes(res)) { B.remove("no-create", "no-delete", "no-edit"); return; }
  const has = (k) => R.perms.some((p) => p.key === k);
  // галочки, которых у раздела нет, ничего не запрещают (на «Главной» кнопка договора — по праву на договоры)
  B.toggle("no-create", has("create") ? !can(res, "create") : res === "dashboard" ? !can("contracts", "create") : false);
  B.toggle("no-delete", has("delete") ? !can(res, "delete") : false);
  B.toggle("no-edit", has("edit") && res !== "finance" ? !can(res, "edit") && !(has("create") && can(res, "create")) : false);
}

let obs = null, queued = false;
function tag(root) {
  queued = false;
  root.querySelectorAll("button:not([data-pt]),a.btn:not([data-pt])").forEach((b) => {
    b.dataset.pt = "1";
    const t = (b.textContent || "").trim();
    if (/^\+/.test(t) || /Новый|Новая|Добавить|Создать/.test(t)) b.dataset.pc = "1";
    if (/Удалить/.test(t) || b.classList.contains("danger") || [...b.attributes].some((a) => /^data-.*del/.test(a.name))) b.dataset.pd = "1";
  });
}
/** Помечать кнопки создания и удаления по мере появления — не чаще раза за кадр. */
export function watchUi() {
  if (obs) return;
  obs = new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(() => tag(document.body)); } });
  obs.observe(document.body, { childList: true, subtree: true });
  tag(document.body);
}
