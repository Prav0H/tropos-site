// Только загрузка данных. Вход, пароли, файлы и любые изменения идут напрямую в Supabase.
const BACKUP = "https://xn----8sbjtihmdcacilregm.xn--p1ai/tropos-read/index.php";
const operations = new Set(["app_start", "app_home", "app_projects", "project_extras", "obj_unread"]);
let preferBackupUntil = 0;

export function entryRequest(url, method, init, base) {
  if (method !== "POST" || !url.startsWith(base + "/rest/v1/rpc/")) return null;
  const op = url.slice((base + "/rest/v1/rpc/").length);
  if (!operations.has(op)) return null;
  if (globalThis.location?.origin !== "https://prav0h.github.io" ||
      !location.pathname.startsWith("/tropos-site/")) return { op };
  const headers = new Headers(init.headers);
  const api = headers.get("apikey");
  const session = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(headers.get("authorization"))?.[1];
  if (!api || !session || api === session) return { op };
  try {
    const args = JSON.parse(init.body || "{}");
    if (!args || Array.isArray(args) || typeof args !== "object") return { op };
    return { op, body: JSON.stringify({ op, args, api, session }) };
  } catch { return { op }; }
}

// fetch завершается при получении заголовков. Держим таймер и на время
// передачи самих данных. Оборванный ответ не отдаём библиотеке как успешный.
export async function receive(input, init, signal, json = false) {
  const r = await fetch(input, { ...init, signal });
  if (!r.body) return r;
  const bytes = await r.arrayBuffer();
  if (json && r.ok) JSON.parse(new TextDecoder().decode(bytes));
  const headers = new Headers(r.headers);
  headers.delete("Content-Encoding");
  headers.delete("Content-Length");
  return new Response(bytes, { status:r.status, statusText:r.statusText, headers });
}

// Если основной путь успел, копию не запрашиваем. На обрыве сразу запускаем
// второй путь, на медленном ответе — через 1,5 с. Учитывается только полный ответ.
export async function loadEntry(input, init, entry, signal) {
  const backupFirst = Date.now() < preferBackupUntil;
  async function run(backup) {
    if (signal.aborted) throw new Error("Запрос отменён");
    if (!backup) return { backup, result:await receive(input, init, signal, true) };
    const result = await receive(BACKUP, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: entry.body,
      credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer"
    }, signal, true);
    if (result.headers.get("X-Tropos-Read") !== "1") throw new Error("Нет ответа от базы");
    return { backup, result };
  }
  let timer, done = false, launched = false;
  const first = run(backupFirst);
  const other = new Promise(resolve => {
    function launch() {
      if (done || launched) return;
      launched = true;
      resolve(run(!backupFirst));
    }
    timer = setTimeout(launch, 1500);
    first.catch(launch);
  });
  try {
    const { backup, result } = await Promise.any([first, other]);
    if (result.ok) preferBackupUntil = backup ? Date.now() + 180000 : 0;
    return result;
  } finally { done = true; clearTimeout(timer); }
}
