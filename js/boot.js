// Если программа не запустилась — показать причину вместо пустого экрана. Срабатывает только пока идёт запуск.
// Отдельным файлом, а не внутри index.html: правило безопасности страницы (Content-Security-Policy) запрещает встроенные скрипты.
// Не задерживаем запуск из-за внешнего сервиса шрифтов.
const typefaces = document.getElementById("typefaces");
if (typefaces) {
  const activate = () => { typefaces.media = "all"; };
  if (typefaces.sheet) activate();
  else typefaces.addEventListener("load", activate, { once: true });
}
window.__booted = false;
window.__bootFail = function (msg) {
  if (window.__booted) return;
  var a = document.getElementById("app");
  if (!a) return;
  a.innerHTML = '<div class="boot" style="padding:40px 20px;line-height:1.5">Не удалось открыть Tropos.<br><small style="color:#999">' + String(msg || "").replace(/[<>&]/g, "") + '</small><br><br><button type="button" data-reload style="padding:10px 18px;border-radius:10px;border:1px solid #444;background:#17171a;color:#ece8df;font:inherit">Обновить</button></div>';
  var b = a.querySelector("[data-reload]");
  if (b) b.addEventListener("click", function () { location.reload(); });
};
window.addEventListener("error", function (e) { if (e.target && e.target.tagName === "SCRIPT") window.__bootFail("не загрузилась часть программы, проверьте интернет"); }, true);
window.__bootTimer = setTimeout(function () { window.__bootFail("Очень медленный интернет — нажмите «Обновить»"); }, 30000);
if (!document.currentScript?.hasAttribute("data-no-worker") && "serviceWorker" in navigator) addEventListener("load", function () { navigator.serviceWorker.register("sw.js").catch(function () {}); });
