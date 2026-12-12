// Люди: имя и фото. Должностей и оргсхемы нет. Без фото показываем имя без фамилии (имя хранится как «Фамилия Имя Отчество»).
// Своё имя и фото меняет каждый (функция set_my_card), чужие — только владелец («Настройки → Люди»).
import { sb, S, check, loadRefs } from "./db.js?v=27";
import { esc, toast } from "./ui.js?v=27";

export const personOf = (id) => S.people.find((p) => p.id === id) || null;
export const firstName = (name) => { const a = String(name || "").trim().split(/\s+/).filter(Boolean); return a.length >= 2 ? a[1] : a[0] || "—"; };
export const shortName = (id) => { const p = personOf(id); return p ? firstName(p.name) : "—"; };
const okAva = (s) => typeof s === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);

/** Аватар человека: фото или имя без фамилии. size: s — плитки, m — списки, l — карточка. */
export function ava(id, size = "s") {
  const p = personOf(id);
  if (!p) return `<span class="ava ava-${size} none" title="Не назначен">—</span>`;
  if (okAva(p.avatar)) return `<img class="ava ava-${size}" src="${esc(p.avatar)}" alt="${esc(p.name)}" title="${esc(p.name)}">`;
  return `<span class="ava ava-${size} nm" title="${esc(p.name)}">${esc(firstName(p.name))}</span>`;
}
/** v27: кружок 24 px для списков (рабочий стол, график): фото или первая буква имени на своём цвете. */
export const AVC = [["#332d1c", "#f0d98a"], ["#3a2430", "#f0a3c4"], ["#21302a", "#8fd8b0"], ["#2c2536", "#c9b2f2"], ["#382a20", "#f2b48a"], ["#2a2f22", "#cfe08a"]];
export function avaDot(id) {
  const p = personOf(id);
  if (!p) return `<span class="ava-d none" title="Не назначен">?</span>`;
  if (okAva(p.avatar)) return `<img class="ava-d" src="${esc(p.avatar)}" alt="${esc(p.name)}" title="${esc(p.name)}">`;
  const c = AVC[Math.max(0, S.people.indexOf(p)) % AVC.length];
  return `<span class="ava-d" style="background:${c[0]};color:${c[1]}" title="${esc(p.name)}">${esc((firstName(p.name)[0] || "?").toUpperCase())}</span>`;
}
/** Фото для заданной строки (для владельца в настройках — ещё не сохранённое). */
export function avaRaw(name, avatar, size = "l") {
  if (okAva(avatar)) return `<img class="ava ava-${size}" src="${esc(avatar)}" alt="${esc(name)}">`;
  return `<span class="ava ava-${size} nm">${esc(firstName(name))}</span>`;
}

/** Выбрать картинку и ужать до квадрата 192×192 (около 15 КБ). Возвращает data:image/jpeg или null. */
export function pickAvatar() {
  return new Promise((res) => {
    const i = document.createElement("input"); i.type = "file"; i.accept = "image/*";
    i.onchange = async () => {
      const f = i.files && i.files[0]; if (!f) return res(null);
      try { res(await squareJpeg(f, 192)); } catch (e) { toast("Не удалось открыть картинку — попробуйте JPG или PNG", true); res(null); }
    };
    i.click();
  });
}
async function squareJpeg(file, size) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = url; });
    const s = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement("canvas");
    c.width = c.height = size;
    const g = c.getContext("2d"); g.fillStyle = "#17171a"; g.fillRect(0, 0, size, size);
    g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    return c.toDataURL("image/jpeg", 0.86);
  } finally { URL.revokeObjectURL(url); }
}

/** Сохранить имя и фото: своё — через set_my_card, чужое — владелец напрямую. */
export async function saveCard(personId, name, avatar) {
  const n = String(name || "").trim();
  if (!n) throw new Error("Введите имя");
  if (personId === (S.profile && S.profile.person_id)) check(await sb.rpc("set_my_card", { p_name: n, p_avatar: avatar || "" }));
  else check(await sb.from("people").update({ name: n, avatar: avatar || null }).eq("id", personId));
  await loadRefs();
}
