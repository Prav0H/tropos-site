// Только загрузка данных. Вход, пароли, файлы и любые изменения идут напрямую в Supabase.
const APP = "https://app.xn----8sbjtihmdcacilregm.xn--p1ai";
const SITE = "https://xn----8sbjtihmdcacilregm.xn--p1ai";
const READ = "/tropos-read/index.php";
const operations = new Set(["app_start", "app_home", "app_projects", "project_extras", "obj_unread"]);
let preferOtherUntil = 0;

export function entryRequest(url, method, init, base) {
  if (method !== "POST" || !url.startsWith(base + "/rest/v1/rpc/")) return null;
  const op = url.slice((base + "/rest/v1/rpc/").length);
  if (!operations.has(op)) return null;
  const page = globalThis.location;
  const hosted = page?.origin === APP && ["/", "/index.html"].includes(page.pathname);
  const github = page?.origin === "https://prav0h.github.io" && page.pathname.startsWith("/tropos-site/");
  if (!hosted && !github) return { op };
  const headers = new Headers(init.headers);
  const api = headers.get("apikey");
  const session = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(headers.get("authorization"))?.[1];
  if (!api || !session || api === session) return { op };
  try {
    const args = JSON.parse(init.body || "{}");
    if (!args || Array.isArray(args) || typeof args !== "object") return { op };
    return { op, hosted, body: JSON.stringify({ op, args, api, session }) };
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
  // На app читаем через свой хостинг, на GitHub сначала обращаемся прямо к базе.
  // После сбоя три минуты используем успешный путь в пределах этой вкладки.
  const viaHostFirst = entry.hosted !== (Date.now() < preferOtherUntil);
  async function run(viaHost) {
    if (signal.aborted) throw new Error("Запрос отменён");
    if (!viaHost) return { viaHost, result:await receive(input, init, signal, true) };
    const result = await receive((entry.hosted ? APP : SITE) + READ, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: entry.body,
      credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: entry.hosted ? "strict-origin" : "no-referrer"
    }, signal, true);
    if (result.headers.get("X-Tropos-Read") !== "1") throw new Error("Нет ответа от базы");
    return { viaHost, result };
  }
  let timer, done = false, launched = false;
  const first = run(viaHostFirst);
  const other = new Promise(resolve => {
    function launch() {
      if (done || launched) return;
      launched = true;
      resolve(run(!viaHostFirst));
    }
    timer = setTimeout(launch, 1500);
    first.catch(launch);
  });
  try {
    const { viaHost, result } = await Promise.any([first, other]);
    if (result.ok) preferOtherUntil = viaHost !== entry.hosted ? Date.now() + 180000 : 0;
    return result;
  } finally { done = true; clearTimeout(timer); }
}
