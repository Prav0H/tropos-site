// В хранилище браузера остаётся только штатный сеанс Supabase. Код входа не сохраняем.
import { sb, S, check, clearRecent, isOwner } from "./db.js?v=45";
import { runLeave } from "./ui.js?v=45";
import { resetObjMeta } from "./objlib.js?v=45";

function reset() {
  runLeave();
  clearRecent();
  resetObjMeta();
  S.user = S.profile = null;
  S.people = S.profiles = S.memberships = [];
  for (const id of ["modalRoot","toastRoot","app"]) document.getElementById(id)?.replaceChildren();
  document.querySelectorAll(".dcv-scrim,dialog[open]").forEach(el => el.remove());
}

let exiting = false;
export async function leaveDevice() {
  if (exiting) return;
  exiting = true;
  reset();
  history.replaceState(null, "", "#/");
  try { await sb.auth.signOut({scope:"local"}); }
  finally {
    try { localStorage.removeItem("tropos_auth"); } catch {}
    location.reload();
  }
}

async function memberships(person) {
  return check(await sb.from("project_members").select("project_id,perms,projects(kind)").eq("person_id",person).order("project_id"));
}

export async function loadScope(initial) {
  S.memberships = [];
  if (!S.profile) return false;
  if (isOwner()) return true;
  const person = S.people.find(p => p.id === S.profile.person_id);
  if (!person || person.active === false) return false;
  S.memberships = initial?.memberships ?? await memberships(person.id);
  return true;
}

// Изменение прав владельцем должно отразиться и в уже открытой вкладке.
const signature = data => JSON.stringify(data, (_, v) => v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v);
let checking = false, checkedAt = 0;
async function syncScope(force = false) {
  const id = S.user?.id, profile = S.profile;
  if (!id || !profile || checking || exiting || document.hidden || !document.getElementById("main")) return;
  if (!force && Date.now() - checkedAt < 10000) return;
  checking = true;
  try {
    const {data,error} = await sb.auth.getSession();
    if (error || S.user?.id !== id) return;
    if (data.session?.user?.id !== id) return location.reload();
    const current = check(await sb.from("profiles").select("role,person_id").eq("id",id).maybeSingle());
    if (S.user?.id !== id) return;
    if (!current || current.role !== profile.role || current.person_id !== profile.person_id) return location.reload();
    if (!isOwner()) {
      const me = S.people.find(p => p.id === current.person_id);
      const [person, rights] = await Promise.all([
        sb.from("people").select("active,permissions").eq("id",current.person_id).maybeSingle().then(check),
        memberships(current.person_id)
      ]);
      if (S.user?.id !== id) return;
      if (!person || person.active === false || signature(person.permissions) !== signature(me?.permissions) ||
          signature(rights) !== signature(S.memberships)) {
        reset();
        location.reload();
      }
    }
    checkedAt = Date.now();
  } catch { /* Сбой связи не равен отзыву доступа. Данные всегда запрашиваются с проверкой прав в базе. */ }
  finally { checking = false; }
}

// Открытие видимой страницы отделяем от продления входа и фоновых проверок прав.
let visitAt = 0;
export async function recordVisit() {
  if (document.hidden || exiting || !S.user?.id || !S.profile || !document.getElementById("main")) return;
  const now = Date.now();
  if (now - visitAt < 15000) return;
  visitAt = now;
  try {
    const r = await sb.rpc("record_app_visit");
    if (r.error && visitAt === now) visitAt = 0;
  } catch { if (visitAt === now) visitAt = 0; }
}

export function observeSession() {
  // storage приходит только из другой вкладки. Свой вход по коду не перезапускаем.
  window.addEventListener("storage", e => {
    if (e.key === "tropos_auth" && e.newValue && !exiting && !S.user && document.querySelector(".login"))
      location.reload();
  });
  sb.auth.onAuthStateChange((event, session) => {
    if (exiting || !S.user) return;
    if (event === "SIGNED_OUT" || (event === "SIGNED_IN" && session?.user?.id !== S.user.id)) {
      reset();
      location.reload();
    }
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { syncScope(); recordVisit(); } });
  window.addEventListener("online", () => { syncScope(true); if (!visitAt) recordVisit(); });
  window.addEventListener("pageshow", e => { if (e.persisted) { syncScope(true); recordVisit(); } });
  setInterval(() => syncScope(), 60000);
}
