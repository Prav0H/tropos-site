// Направления работы (v17): «Включи систему», Никита, интеграции, Дентдилер, Потолочники, контент…
// Выбранное направление хранится на устройстве; пусто — «Все направления».
// Человеку владелец может ограничить список (people.directions; пусто — все).
import { S } from "./db.js?v=18";
import { esc } from "./ui.js?v=18";

const KEY = "tr_dir";
const isOwner = () => S.profile && S.profile.role === "owner";
const me = () => S.people.find((p) => p.id === (S.profile && S.profile.person_id));

/** Список разрешённых направлений: null — все. */
export function allowedIds() {
  if (isOwner()) return null;
  const m = me(), a = m && m.directions;
  return Array.isArray(a) && a.length ? a : null;
}
/** Направления, которые человек может выбрать. */
export function myDirs() {
  const al = allowedIds();
  return (S.directions || []).filter((d) => d.active !== false && (!al || al.includes(d.id)));
}
export function curDir() {
  let v = ""; try { v = localStorage.getItem(KEY) || ""; } catch (e) {}
  return myDirs().some((d) => d.id === v) ? v : "";
}
export function setDir(id) { try { localStorage.setItem(KEY, id || ""); } catch (e) {} }
export const dirById = (id) => (S.directions || []).find((d) => d.id === id);

/** Виден ли элемент с этим направлением при текущем выборе и ограничениях. Без направления — виден всем, кроме режима «одно направление». */
export function dirOk(id) {
  const cur = curDir();
  if (cur) return id === cur;
  const al = allowedIds();
  return !al || !id || al.includes(id);
}
/** Направление задачи: своё, иначе — проекта или сделки. */
export const taskDir = (t, projects = [], deals = []) => t.direction_id || (projects.find((p) => p.id === t.project_id) || {}).direction_id || (deals.find((x) => x.id === t.deal_id) || {}).direction_id || null;

/** Варианты для поля «Направление» в формах. */
export const dirOptions = () => [["", "— без направления —"], ...myDirs().map((d) => [d.id, d.name])];
/** Для нового элемента — выбранное сейчас направление. */
export const dirDefault = (v) => (v === undefined ? curDir() : v || "");
/** Цветная метка направления. */
export function dirTag(id) {
  const d = dirById(id); if (!d) return "";
  return `<span class="dir-tag" style="--dc:${esc(d.color)}">${esc(d.name)}</span>`;
}
/** Переключатель в меню. */
export function dirSwitch() {
  const list = myDirs(); if (!list.length) return "";
  const cur = curDir();
  return `<label class="dir-sw"><span>Направление</span><select id="dirsw" aria-label="Направление"><option value="">Все направления</option>${list.map((d) => `<option value="${d.id}"${d.id === cur ? " selected" : ""}>${esc(d.name)}</option>`).join("")}</select></label>`;
}
