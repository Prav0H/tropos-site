// В кэше только файлы программы. Вход, права и данные всегда проверяются на сервере.
const CACHE = "tropos-v45";
const ROOT = self.registration.scope;
const version = CACHE.slice("tropos-v".length);
const previous = "tropos-v" + (Number(version) - 1);
const previousFile = key => caches.match(key, { cacheName: previous }).catch(() => null);
const safePut = async (cache, key, value) => {
  if (cache && (value.ok || value.type === "opaque") && !value.redirected) {
    try { await cache.put(key, value.clone()); return true; } catch {} // нехватка места не мешает запуску
  }
};
const openCache = () => caches.open(CACHE).catch(() => null);

// Первый визит ещё не перехватывается этим обработчиком. Сохраняем уже
// загруженные файлы из HTTP-кэша, чтобы не ждать второго открытия.
async function warm(signal) {
  const cache = await openCache();
  if (!cache) return;
  const page = await fetch(ROOT, { cache: "force-cache", signal });
  if (!page.ok || page.redirected) return;
  const html = await page.clone().text();
  const bundle = "js/app.bundle.js?v=" + version;
  if (!html.includes('src="' + bundle + '"')) return;
  const files = [bundle, "js/vendor/supabase-2.45.4.min.js",
    ...["app","team","metal","auto"].map(name => "css/" + name + ".css?v=" + version)];
  if (html.includes('src="js/boot.js?v=' + version + '"')) files.push("js/boot.js?v=" + version);
  await Promise.all(files.map(async path => {
    const url = new URL(path, ROOT).href;
    const response = await fetch(url, { cache: "force-cache", signal });
    if (!response.ok || response.redirected) throw new Error("incomplete");
    if (!await safePut(cache, url, response)) throw new Error("cache incomplete");
  }));
  return safePut(cache, ROOT, page);
}
self.addEventListener("install", e => e.waitUntil(self.skipWaiting()));
self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    await self.clients.claim();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 3000);
    let ready = false;
    try { ready = await warm(ctl.signal); } catch {} finally { clearTimeout(timer); }
    // При прерванном обновлении оставляем предыдущую рабочую оболочку.
    await caches.keys().then(keys => Promise.all(keys.filter(k => /^tropos-v\d+$/.test(k)
      && Number(k.slice("tropos-v".length)) < Number(version) && (ready || k !== previous))
      .map(k => caches.delete(k)))).catch(() => {});
  })());
});

self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  const external = ["fonts.googleapis.com", "fonts.gstatic.com", "cdn.jsdelivr.net", "cdnjs.cloudflare.com"].includes(u.hostname);
  if (r.method !== "GET" || (!external && !r.url.startsWith(ROOT)) || u.searchParams.has("authorization_id")) return;
  const path = external ? null : u.pathname.slice(new URL(ROOT).pathname.length);
  if (path === "agent.html" || path === "sw.js") return;
  if (r.mode === "navigate" && (path === "" || path === "index.html")) {
    // На медленной сети открываем сохранённую оболочку. Ссылки и параметры
    // входа не сохраняем. Принудительное обновление всегда идёт через сеть.
    const cached = openCache().then(c => c?.match(ROOT)).catch(() => null)
      .then(hit => hit || previousFile(ROOT));
    const request = fetch(r);
    if (!u.search) e.waitUntil(request.then(async res => {
      if (!res.ok || res.redirected) return;
      const page = res.clone();
      if ((await page.clone().text()).includes('src="js/app.bundle.js?v=' + version + '"'))
        await safePut(await openCache(), ROOT, page);
    }).catch(() => {}));
    const network = request.then(async res => {
      if (res.status >= 500) return (await cached) || res;
      return res;
    }, async error => {
      const hit = await cached;
      if (hit) return hit;
      throw error;
    });
    if (r.cache === "reload" || r.cache === "no-store" || u.search) e.respondWith(network);
    else e.respondWith(Promise.race([network, new Promise(resolve => setTimeout(resolve, 1200))
      .then(async () => (await cached) || network)]));
    return;
  }
  const old = !external && u.searchParams.get("v") === String(Number(version) - 1);
  const fixed = external || /^(js|css|icons|fonts)\//.test(path) && (old || u.searchParams.get("v") === version || /^(icons|fonts|js\/vendor)\//.test(path));
  if (!fixed || r.cache === "reload" || r.cache === "no-store") return;
  const file = (async () => {
    if (old) return { response: (await previousFile(r)) || (await fetch(r)) };
    const c = await openCache();
    const hit = await c?.match(r).catch(() => null) || (!external && await previousFile(r));
    if (hit) return { response: hit };
    const response = await fetch(r);
    return { response, saving: safePut(c, r, response) };
  })();
  e.respondWith(file.then(x => x.response));
  e.waitUntil(file.then(x => x.saving).catch(() => {}));
});
