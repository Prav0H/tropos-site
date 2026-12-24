import { assignedTo } from "./assignees.js?v=40";
// Объекты: «Внедрение» (projects.kind = client) и «Проекты» (kind = dev). Участники и их галочки по 5 подразделам.
// Те же правила проверяет база (sql/16_objects_security.sql: obj_can, task_can, pm_norm) — здесь только для кнопок на экране.
import { sb, S, check, shortRead } from "./db.js?v=40";
import { can, isOwnerP } from "./access.js?v=40";
import { esc } from "./ui.js?v=40";

export const KIND = {
  client: { title: "Внедрение", one: "Внедрение", path: "impl", res: "impl" },
  dev: { title: "Проекты", one: "Проект", path: "projects", res: "projects" },
};
/** Статусы объекта. «Завершён» и «Архив» на доске и в списке не показываются, пока их не выбрали в фильтре. */
export const STATUS = [["planned", "Планирование"], ["active", "В работе"], ["paused", "Приостановлен"], ["done", "Завершён"], ["archive", "Архив"]];
export const statusName = (s) => (STATUS.find((x) => x[0] === s) || [0, s === "cancelled" ? "Отменён" : "В работе"])[1];
export const isClosed = (p) => ["done", "archive", "cancelled"].includes(p && p.status);
export const statusPill = (p) => `<span class="ob-st st-${esc(p.status || "active")}">${statusName(p.status)}</span>`;
export const objUrl = (p) => `#/${(KIND[p && p.kind] || KIND.client).path}/${p.id}`;
/** Ссылка на объект для новой вкладки. */
export const objHref = (p) => location.origin + location.pathname + objUrl(p);

// галочки участника: группа → [ключ, подпись]
export const PERM_GROUPS = [
  ["gpr", "График", [["gpr_view", "Видеть"], ["gpr_edit", "Редактировать"]]],
  ["tasks", "Задачи", [["tasks_own", "Видеть свои"], ["tasks_all", "Все задачи объекта"], ["tasks_create", "Создавать"], ["tasks_edit_own", "Редактировать свои"], ["tasks_edit_all", "Редактировать все"], ["tasks_del_own", "Удалять свои"], ["tasks_del_all", "Удалять все"]]],
  ["chat", "Чат", [["chat_read", "Читать"], ["chat_write", "Писать и прикреплять файлы"], ["chat_del_own", "Удалять свои сообщения"]]],
  ["files", "Документы и папки", [["files_view", "Просмотр и скачивание"], ["files_add", "Добавление"], ["files_edit", "Папки, названия и версии"], ["files_del", "Корзина и восстановление"]]],
  ["fin", "Финансы", [["fin_view", "Видеть финансы объекта"], ["fin_add", "Вносить операции"], ["fin_del", "Удалять операции"]]],
];
// что включает галочка (как pm_norm в базе)
const IMPLIES = {
  files_add: ["files_view"], files_edit: ["files_view"], files_del: ["files_view"],
  gpr_edit: ["gpr_view"], tasks_edit_all: ["tasks_all", "tasks_edit_own"], tasks_del_all: ["tasks_all", "tasks_del_own", "tasks_edit_all"],
  tasks_del_own: ["tasks_edit_own"], tasks_all: ["tasks_own"], tasks_create: ["tasks_own"], tasks_edit_own: ["tasks_own"],
  chat_del_own: ["chat_write"], chat_write: ["chat_read"], fin_add: ["fin_view"], fin_del: ["fin_view"],
};
export const PRESETS = {
  worker: { name: "Исполнитель", perms: { gpr_view: true, tasks_own: true, tasks_create: true, tasks_edit_own: true, chat_read: true, chat_write: true } },
  viewer: { name: "Только смотреть", perms: { gpr_view: true, tasks_all: true, tasks_own: true, chat_read: true } },
  full: { name: "Полный доступ", perms: Object.fromEntries(PERM_GROUPS.flatMap((g) => g[2].map(([k]) => [k, true]))) },
};
export const FULL = PRESETS.full.perms;

const KEYS = new Set(PERM_GROUPS.flatMap((g) => g[2].map((x) => x[0])));
/** Дополнить галочками, без которых отмеченные не работают. */
export function closeP(p) {
  const o = {}; for (const [k, v] of Object.entries(p || {})) if (v === true && KEYS.has(k)) o[k] = true;
  let ch = true;
  while (ch) { ch = false; for (const [k, im] of Object.entries(IMPLIES)) if (o[k]) for (const i of im) if (!o[i]) { o[i] = true; ch = true; } }
  return o;
}
/** Снять галочку и всё, что без неё не работает. */
export function uncheckP(p, key) {
  const o = closeP(p); delete o[key];
  let ch = true;
  while (ch) { ch = false; for (const [k, im] of Object.entries(IMPLIES)) if (o[k] && im.some((i) => !o[i])) { delete o[k]; ch = true; } }
  return o;
}

/* ---------- кэш объектов и участников на время одного экрана ---------- */
let META = null;
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => { META = null; });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && META) META.at = 0; });
}
sb.auth?.onAuthStateChange?.((event) => {
  if (event === "SIGNED_OUT") META = null;
});
/** Видимые объекты (id, name, kind, status, …) и участники. База отдаёт только то, что человеку можно видеть. */
export async function loadObjMeta(force = false) {
  if (META && META.user === S.user?.id && !force && Date.now() - META.at < 15000) return META;
  const user = S.user?.id;
  const [o, m] = await Promise.all([
    sb.from("projects").select("id,name,kind,status,stage_id,client_id,contract_id,sort,start_date,end_date,created_at,done_at").order("sort").order("created_at"),
    sb.from("project_members").select("project_id,person_id,perms"),
  ]);
  if (user !== S.user?.id) throw new Error('Пользователь изменился. Обновите страницу.');
  META = { user, at: m.error ? 0 : Date.now(), objects: check(o) || [], members: m.error ? [] : m.data || [] };
  return META;
}
export const resetObjMeta = () => (META = null);
export const objOf = (id) => (META && META.user === S.user?.id && META.objects.find((x) => x.id === id)) || null;

/** Мои галочки в объекте: владелец — всё, участник — свои, иначе пусто. */
export function myPerms(pid, members) {
  if (isOwnerP()) return FULL;
  const me = S.profile && S.profile.person_id;
  const m = (members || (META && META.user === S.user?.id && META.members) || []).find((x) => x.project_id === pid && x.person_id === me);
  return m ? closeP(m.perms) : {};
}
/** Кого можно назначить исполнителем задачи объекта: участники и владелец. */
export function objPeople(pid, members) {
  const ids = new Set((members || (META && META.user === S.user?.id && META.members) || []).filter((x) => x.project_id === pid).map((x) => x.person_id));
  S.profiles.filter((p) => p.role === "owner" && p.person_id).forEach((p) => ids.add(p.person_id));
  return S.people.filter((p) => ids.has(p.id) && p.active !== false);
}

/** Может ли человек с задачей: see | edit | delete | create (как task_can в базе). */
export function taskCan(t, what, members) {
  if (isOwnerP()) return true;
  const me = S.profile && S.profile.person_id;
  const own = (assignedTo(t,me)) || (!!t.created_person && t.created_person === me) || (!!t.created_by && t.created_by === S.profile.id) || !t.id;
  if (t.project_id) {
    const p = myPerms(t.project_id, members);
    if (what === "see") return !!(p.tasks_all || (own && p.tasks_own));
    if (what === "edit") return !!(p.tasks_edit_all || (own && p.tasks_edit_own));
    if (what === "delete") return !!(p.tasks_del_all || (own && p.tasks_del_own));
    if (what === "create") return !!p.tasks_create;
    return false;
  }
  if (what === "see") return (own && can("tasks", "watchOwn")) || can("tasks", "watchAll") || !!t.deal_id;
  if (what === "edit") return ((own || can("tasks", "watchAll")) && can("tasks", "edit")) || (!!t.deal_id && can("deals", "edit"));
  if (what === "delete") return can("tasks", "delete") && (own || can("tasks", "watchAll"));
  if (what === "create") return can("tasks", "create") || (!!t.deal_id && can("deals", "edit"));
  return false;
}

/** Непрочитанные сообщения чатов: { project_id: n }. */
export async function unreadMap() {
  const r = await shortRead("unread", () => sb.rpc("obj_unread"), 3000);
  const out = {}; if (!r.error) (r.data || []).forEach((x) => (out[x.project_id] = x.n));
  return out;
}
