// Файлы в хранилище: загрузка с безопасным именем и открытие по временной ссылке.
// Картинки и PDF открываются для просмотра, всё остальное — только скачиванием (чужой HTML или скрипт не откроется в браузере).
import { sb, check } from "./db.js?v=24.2";
import { toast } from "./ui.js?v=24.2";

export const MAX_FILE = 25 * 1024 * 1024;
const VIEW = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", pdf: "application/pdf" };
export const extOf = (name) => (String(name || "").split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
export const isImage = (name) => /^(jpe?g|png|webp|gif)$/.test(extOf(name));
export const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1).replace(".0", "") + " МБ" : Math.max(1, Math.round((n || 0) / 1024)) + " КБ");

/** Загрузить файл в папку prefix (например chat/<объект>). Возвращает { path, name, size, type }. */
export async function putFile(prefix, file) {
  if (file.size > MAX_FILE) throw new Error(`«${file.name}» больше 25 МБ`);
  const ext = extOf(file.name) || "bin";
  const type = VIEW[ext] || "application/octet-stream"; // svg, html и прочее — как «просто данные»
  const path = `${prefix}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  check(await sb.storage.from("docs").upload(path, file, { upsert: false, contentType: type }));
  return { path, name: String(file.name || "файл").slice(0, 200), size: file.size, type };
}

/** Временная ссылка на 10 минут: для просмотра (картинка, PDF) или со скачиванием. */
export async function fileUrl(path, name, view = true) {
  const canView = view && !!VIEW[extOf(name || path)];
  const { data, error } = await sb.storage.from("docs").createSignedUrl(path, 600, canView ? undefined : { download: name || true });
  if (error) throw new Error(error.message);
  return data.signedUrl;
}
export async function openFile(path, name) {
  const w = window.open("", "_blank"); // открыть окно сразу — иначе телефон заблокирует всплывающее окно после ожидания
  try { const u = await fileUrl(path, name); if (w) { w.opener = null; w.location.href = u; } else location.href = u; }
  catch (e) { if (w) w.close(); toast("Файл недоступен: " + e.message, true); }
}

/** Ссылки для нескольких картинок сразу (для превью в чате). */
export async function thumbUrls(paths) {
  if (!paths.length) return {};
  const { data, error } = await sb.storage.from("docs").createSignedUrls(paths, 3600);
  if (error) return {};
  const o = {}; (data || []).forEach((x) => { if (x.signedUrl) o[x.path] = x.signedUrl; });
  return o;
}
