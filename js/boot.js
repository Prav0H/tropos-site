// Этому файлу не нужны модули рабочего стола. На странице без сеанса
// форма готова к вводу, пока загружаются остальные разделы.
(() => {
  const test = document.currentScript?.hasAttribute("data-no-worker");
  const typefaces = document.getElementById("typefaces");
  if (typefaces) {
    const activate = () => { typefaces.media = "all"; };
    if (typefaces.sheet) activate();
    else typefaces.addEventListener("load", activate, { once: true });
  }

  let app;
  window.__booted = false;
  let active;
  window.__bootFail = (message) => {
    if (window.__booted || !app) return;
    active?.dispose();
    app.innerHTML = '<div class="boot">Не удалось открыть Tropos.<br><small></small><br><br><button type="button" class="btn primary" data-reload>Обновить</button></div>';
    app.querySelector("small").textContent = message;
    app.querySelector("[data-reload]").onclick = () => location.reload();
  };
  window.addEventListener("error", e => {
    if (e.target?.tagName === "SCRIPT") window.__bootFail("Не загрузилась часть программы. Проверьте связь и обновите страницу.");
    else if (e.target === window && e.filename?.startsWith(location.origin + "/"))
      window.__bootFail("Ошибка при запуске программы. Обновите страницу.");
  }, true);
  window.__bootTimer = setTimeout(() => window.__bootFail("Загрузка заняла больше 30 секунд. Попробуйте ещё раз."), 30000);
  setTimeout(() => {
    const status = app?.querySelector("[data-start-status]");
    if (status) status.textContent = window.__booted ? "Проверяем вход и загружаем рабочий стол…" : "Загружаем программу…";
  }, 3000);

  // На сервер до проверки сеанса идёт только запрос длины кода. Сам код
  // остаётся в этой форме до подключения штатного обработчика входа.
  function createPin(root, url, message) {
    active?.dispose();
    root.innerHTML = '<div class="login"><div class="box pinbox"><div class="logo">tropos <span class="pill"></span></div><div class="bar"></div><div id="pb"></div><button type="button" class="btn ghost sm" id="byMail" style="align-self:center">Войти по почте и паролю</button></div></div>';
    const pb = root.querySelector("#pb"), mail = root.querySelector("#byMail");
    let len, code = "", submit, fallback, pending = "", sending = false;
    function dispose() {
      code = pending = "";
      document.removeEventListener("keydown", keyboard);
    }
    function press(key) {
      if (!pb.isConnected || pending || sending || !pb.querySelector(".pin-pad")) return;
      code = key === "⌫" ? code.slice(0, -1) : code + key;
      pb.querySelectorAll(".pin-dots i").forEach((x, i) => x.classList.toggle("on", i < code.length));
      if (code.length === len) proceed("pin");
    }
    function keyboard(e) {
      if (!pb.isConnected) return dispose();
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("⌫");
    }
    function draw(error = "") {
      code = pending = "";
      sending = false;
      mail.disabled = false;
      pb.classList.remove("busy");
      pb.innerHTML = `<h2>Введите код</h2><div class="small muted">Вход сохранится на этом устройстве</div>
        <div class="pin-dots" aria-hidden="true">${"<i></i>".repeat(len)}</div><div class="pin-err" role="alert"></div>
        <div class="pin-pad">${[1,2,3,4,5,6,7,8,9,"",0,"⌫"].map(k => k === "" ? "<span></span>" : `<button type="button" data-k="${k}" aria-label="${k === "⌫" ? "Стереть" : k}">${k}</button>`).join("")}</div>`;
      pb.querySelector(".pin-err").textContent = error;
      pb.querySelectorAll("[data-k]").forEach(b => b.onclick = () => press(b.dataset.k));
      document.addEventListener("keydown", keyboard);
    }
    async function proceed(kind) {
      if (!pb.isConnected || sending) return;
      pending = kind;
      if (kind === "mail") code = "";
      mail.disabled = true;
      pb.classList.add("busy");
      if (!submit) {
        const note = pb.querySelector(".pin-err") || pb.firstElementChild;
        if (note) note.textContent = "Завершаем загрузку…";
        return;
      }
      if (kind === "mail") { dispose(); fallback(); return; }
      sending = true;
      const value = code;
      code = "";
      try {
        if (await submit(value, pb)) dispose();
      } catch (error) {
        if (!pb.isConnected) return;
        draw(error.message);
        pb.querySelector(".pin-dots").classList.add("shake");
      }
    }
    async function settings() {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 8000);
      pb.classList.add("busy");
      pb.innerHTML = '<div role="status">Проверяем связь…</div>';
      try {
        const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ login: "cfg" }), signal: ctl.signal });
        const cfg = await r.json();
        if (!r.ok || ![4, 6].includes(cfg.len)) throw new Error();
        if (!pb.isConnected || pending) return;
        len = cfg.len;
        draw(message);
      } catch {
        if (!pb.isConnected || pending) return;
        pb.classList.remove("busy");
        pb.innerHTML = '<div role="alert">Служба входа не ответила. Проверьте связь.</div><button type="button" class="btn primary" data-again>Повторить</button>';
        pb.lastChild.onclick = settings;
      } finally { clearTimeout(timer); }
    }
    mail.onclick = () => proceed("mail");
    settings();
    return { pb, dispose, attach(accept, byMail) {
      submit = accept;
      fallback = byMail;
      if (pending) proceed(pending);
    }};
  }
  window.__showPin = (root, url, accept, byMail, message = "") => {
    if (!active?.pb.isConnected || message) active = createPin(root, url, message);
    active.attach(accept, byMail);
  };
  window.__dismissPin = () => { active?.dispose(); active = null; };

  // В собранной странице этот код выполняется в head до появления #app.
  function prepare() {
    app = document.getElementById("app");
    const api = document.getElementById("tropos-api");
    let signedOut = false;
    try { signedOut = localStorage.getItem("tropos_auth") === null; } catch {}
    if (!test && app && api && signedOut && !location.hash.startsWith("#/k/")) {
      active = createPin(app, new URL("/functions/v1/tg", api.href).href, "");
    }
  }
  if (document.readyState === "loading") document.addEventListener("readystatechange", prepare, { once: true });
  else prepare();
  if (!test && "serviceWorker" in navigator) window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  });
})();
