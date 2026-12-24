// Чат объекта: сообщения и файлы участников, непрочитанные, удаление своих сообщений.
// Новые сообщения приходят сразу (Supabase Realtime — доступ проверяют те же правила базы, что и для чтения).
// Безопасность: текст всегда экранируется; кликабельны только ссылки http(s), они открываются в новой вкладке без доступа к программе;
// файлы лежат в закрытом хранилище (chat/<объект>/…), ссылки на них временные; HTML и прочее открывается только скачиванием.
import { sb, S } from "./db.js?v=41";
import { esc, $, $$, toast, confirmBox, onLeave, zk } from "./ui.js?v=41";
import { ava, personOf, firstName } from "./people.js?v=41";
import { putFile, openFile, thumbUrls, isImage, kb } from "./files.js?v=41";

const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi;
/** Текст сообщения → безопасный HTML: всё экранировано, ссылки http(s) — кликабельные. */
export function richText(s) {
  const str = String(s || ""), out = [];
  let last = 0;
  for (const m of str.matchAll(URL_RE)) {
    const url = m[0].replace(/[.,;:!?)\]}»]+$/, ""); // знак препинания в конце — не часть ссылки
    out.push(esc(str.slice(last, m.index)), `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(url)}</a>`);
    last = m.index + url.length;
  }
  out.push(esc(str.slice(last)));
  return out.join("");
}
const dayKey = (iso) => new Date(iso).toDateString();
const dayText = (iso) => { const x = new Date(iso), t = new Date(); const y = new Date(); y.setDate(t.getDate() - 1); if (x.toDateString() === t.toDateString()) return "Сегодня"; if (x.toDateString() === y.toDateString()) return "Вчера"; return x.toLocaleDateString("ru-RU", { day: "numeric", month: "long", ...(x.getFullYear() !== t.getFullYear() ? { year: "numeric" } : {}) }); };
const hm = (iso) => new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
const coarse = () => window.matchMedia && window.matchMedia("(pointer: coarse)").matches;

/**
 * Чат в элементе root. perms — галочки человека в объекте (chat_read, chat_write, chat_del_own).
 * onRead() — после отметки «прочитано» (обновить значки непрочитанных).
 */
export async function chatView(root, p, perms, onRead, compact = false) {
  const me = S.profile && S.profile.person_id;
  const owner = S.profile && S.profile.role === "owner";
  let msgs = [], thumbs = {}, alive = true, sending = false;
  root.innerHTML = `<div class="ch" data-ch><div class="ch-feed" data-feed role="log" aria-live="polite" aria-label="Сообщения"><div class="boot">Загрузка…</div></div>
    ${owner ? `<a hidden class="ch-team" data-team-status role="status" aria-live="polite" href="#/${p.kind === "client" ? "impl" : "projects"}/${p.id}/ai" title="Открыть историю работы команды"><i aria-hidden="true"></i><span></span></a>` : ""}
    ${perms.chat_write ? `<div class="ch-comp"><button type="button" class="ch-clip" data-clip data-pt="1" title="Прикрепить файл" aria-label="Прикрепить файл">📎</button><textarea data-text rows="1" maxlength="8000" placeholder="${owner ? 'Сообщение или «ГПТ, …» / «Клод, …»' : 'Сообщение'}" aria-label="Сообщение"></textarea><button type="button" class="ch-send" data-send data-pt="1" title="Отправить" aria-label="Отправить">➤</button></div>` : `<div class="ch-ro small muted">Вы можете только читать этот чат</div>`}</div>`;
  const box = $("[data-ch]", root), feed = $("[data-feed]", root), ta = $("[data-text]", root);
  const fit = () => {
    if (compact || !box.isConnected) return;
    const k = zk(), main = box.closest("main");
    const bottom = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
    const h = window.visualViewport?.height || window.innerHeight;
    const top = box.getBoundingClientRect().top - (window.visualViewport?.offsetTop || 0);
    const atEnd = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 20;
    box.style.height = Math.max(190, (h - top) / k - bottom - 2) + "px";
    if (atEnd) feed.scrollTop = feed.scrollHeight;
  };
  const head = compact ? null : root.previousElementSibling;
  const observer = head ? new ResizeObserver(fit) : null;
  if (head) observer.observe(head);

  const load = async () => {
    const before = new Set(msgs.map((m) => m.id));
    const r = await sb.from("obj_messages").select("*").eq("project_id", p.id).order("created_at", { ascending: false }).limit(compact ? 25 : 300);
    if (r.error) { feed.innerHTML = `<div class="empty">${esc(r.error.message)}</div>`; return false; }
    // Не теряем сообщения, полученные, пока подгружалась история.
    const history = (r.data || []).reverse();
    const seen = new Set(history.map((m) => m.id));
    const newer = msgs.filter((m) => !before.has(m.id) && !seen.has(m.id));
    msgs = newer.length ? history.concat(newer).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).slice(compact ? -25 : -300) : history;
    await loadThumbs();
    return true;
  };
  const loadThumbs = async () => { const need = msgs.filter((m) => m.file_path && isImage(m.file_name) && !thumbs[m.file_path]).map((m) => m.file_path); if (need.length) Object.assign(thumbs, await thumbUrls(need)); };
  let readT = null, visible = !compact, loaded = false, lastRead = null;
  const markRead = () => {
    if (!me || document.hidden || !alive || !loaded || !visible || !nearBottom() || !msgs.length || lastRead === msgs.at(-1).id) return;
    const last = msgs.at(-1);
    clearTimeout(readT);
    readT = setTimeout(() => {
      if (!alive || !visible || document.hidden || !nearBottom()) return;
      sb.from("obj_reads").upsert({ project_id: p.id, person_id: me, read_at: last.created_at }).then((r) => { if (!r.error && alive) { lastRead = last.id; onRead?.(); } });
    }, 350);
  };
  const nearBottom = () => feed.scrollHeight - feed.scrollTop - feed.clientHeight < 140;

  // Временная строка владельца. Не добавляет сообщений, не меняет счётчик непрочитанных.
  const indicator = $("[data-team-status]", root);
  let timer, checking = false, again = false, watched = false;
  const display = (text, busy = false) => {
    if (!indicator || !alive) return;
    const stick = nearBottom();
    const info = $("span", indicator);
    if (info.textContent !== text) info.textContent = text;
    indicator.classList.toggle("working", busy);
    indicator.hidden = !text;
    if (stick) feed.scrollTop = feed.scrollHeight;
  };
  const schedule = (ms = 0) => {
    clearTimeout(timer);
    if (alive && indicator && !document.hidden && visible) timer = setTimeout(checkTeam, ms);
  };
  async function checkTeam() {
    if (!alive || document.hidden || !visible) return;
    if (checking) { again = true; return; }
    checking = true;
    let next = 0;
    try {
      const { data: jobs, error } = await sb.from("ai_jobs")
        .select("state,lead,checking,reviewed_by,attempts,response_id,updated_at,created_at,message_id,task_id")
        .eq("project_id", p.id).order("created_at", { ascending: false }).limit(12);
      if (!alive) return;
      if (error) throw error;
      const active = jobs.find(j => j.state === "running") || jobs.find(j => j.state === "queued");
      const latest = jobs[0];
      const label = active?.lead === "claude" ? "Claude" : "GPT";
      // При обрыве мгновенной доставки подхватить готовый ответ из чата.
      const missing = jobs.filter(j => j.response_id && !msgs.some(m => m.id === j.response_id)
        && Date.parse(j.updated_at) > Date.now() - 3600000 && Date.parse(j.updated_at) >= (Date.parse(msgs[0]?.created_at) || 0))
        .map(j => j.response_id);
      if (missing.length) {
        const res = await sb.from("obj_messages").select("*").eq("project_id", p.id).in("id", missing);
        if (res.error) throw res.error;
        if (!alive) return;
        for (const row of res.data) await add(row);
        markRead();
      }
      watched = !!active;
      if (active) {
        next = 3500;
        const partner = active.lead === "claude" ? "GPT" : "Claude";
        if (active.state === "queued") display(active.attempts ? "Команда повторит попытку" : "Запрос в очереди · ждём компьютер");
        else if (active.reviewed_by) display(label + " отправляет результат", true);
        else if (active.checking) display(partner + " проверяет ответ " + label, true);
        else display(label + (active.task_id ? " работает над задачей" : " готовит ответ"), true);
      } else if (latest?.state === "failed") display("Не удалось ответить · открыть и повторить ›");
      else if (latest?.state === "hold") display("Команда ждёт твоего решения ›");
      else if (latest?.state === "done" && !latest.response_id && latest.message_id && msgs.at(-1)?.id === latest.message_id)
        display("Команда прочитала сообщение · при необходимости уточни поручение");
      else display("");
    } catch {
      if (watched) { display("Проверяем связь с командой…"); next = 12000; }
    } finally {
      checking = false;
      if (again || next) schedule(again ? 200 : next);
      again = false;
    }
  }

  const msgHtml = (m, prev) => {
    const mine = !!me && m.person_id === me;
    const grouped = prev && prev.person_id === m.person_id && dayKey(prev.created_at) === dayKey(m.created_at) && new Date(m.created_at) - new Date(prev.created_at) < 5 * 60000;
    const canDel = mine ? !!perms.chat_del_own : owner;
    let file = "";
    if (m.file_path) {
      const img = isImage(m.file_name) && thumbs[m.file_path];
      file = img ? `<button class="ch-img" data-file="${m.id}" data-pt="1" aria-label="Открыть картинку ${esc(m.file_name)}"><img src="${esc(thumbs[m.file_path])}" alt="${esc(m.file_name)}" loading="lazy"></button>`
        : `<button class="ch-file" data-file="${m.id}" data-pt="1"><span class="ch-fi" aria-hidden="true">📄</span><span><b>${esc(m.file_name || "файл")}</b><small>${m.file_size ? kb(m.file_size) : ""}</small></span></button>`;
    }
    const pp = personOf(m.person_id);
    return `${!prev || dayKey(prev.created_at) !== dayKey(m.created_at) ? `<div class="ch-day"><span>${dayText(m.created_at)}</span></div>` : ""}
      <div class="ch-m${mine ? " me" : ""}${grouped ? " grp" : ""}" data-m="${m.id}">${mine ? "" : `<div class="ch-av">${grouped ? "" : ava(m.person_id)}</div>`}
        <div class="ch-b">${!mine && !grouped ? `<div class="ch-a">${esc(pp ? firstName(pp.name) : "Бывший участник")}</div>` : ""}${file}${m.text ? `<div class="ch-t">${richText(m.text)}</div>` : ""}
          <div class="ch-meta">${hm(m.created_at)}${canDel ? `<button class="ch-del" data-mdel="${m.id}" data-pt="1" title="Удалить сообщение" aria-label="Удалить сообщение">Удалить</button>` : ""}</div></div></div>`;
  };
  const draw = (stick) => {
    const keep = stick || nearBottom(), y = feed.scrollTop;
    feed.innerHTML = msgs.length ? msgs.map((m, i) => msgHtml(m, msgs[i - 1])).join("") : `<div class="ch-empty">Сообщений пока нет.${perms.chat_write ? " Напишите первым — увидят все участники." : ""}</div>`;
    feed.scrollTop = keep ? feed.scrollHeight : y;
    $$("[data-file]", feed).forEach((b) => (b.onclick = () => { const m = msgs.find((x) => x.id === b.dataset.file); if (m) openFile(m.file_path, m.file_name); }));
    $$("[data-mdel]", feed).forEach((b) => (b.onclick = async () => {
      const m = msgs.find((x) => x.id === b.dataset.mdel); if (!m) return;
      if (!(await confirmBox("Удалить сообщение? Его больше никто не увидит.", "Удалить"))) return;
      const r = await sb.from("obj_messages").delete().eq("id", m.id).select("id");
      if (r.error || !r.data || !r.data.length) return toast(r.error ? r.error.message : "Нет права удалить это сообщение", true);
      if (m.file_path) await sb.storage.from("docs").remove([m.file_path]);
      msgs = msgs.filter((x) => x.id !== m.id); draw();
    }));
  };
  const add = async (row) => { if (!row || msgs.some((m) => m.id === row.id)) return; msgs.push(row); msgs.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))); if (compact && msgs.length > 25) msgs = msgs.slice(-25); await loadThumbs(); draw(row.person_id === me); if (row.person_id === me || watched) schedule(150); };

  const send = async () => {
    if (sending || !ta) return;
    const text = ta.value.trim(); if (!text) return;
    sending = true; const btn = $("[data-send]", root); btn.disabled = true;
    const r = await sb.from("obj_messages").insert({ project_id: p.id, text: text.slice(0, 8000) }).select().single();
    sending = false; btn.disabled = false;
    if (r.error) return toast(/policy|security/i.test(r.error.message) ? "Нет права писать в этот чат" : r.error.message, true);
    if (ta.value.trim() === text) { ta.value = ""; ta.style.height = ""; }
    ta.focus();
    await add(r.data); markRead();
  };
  const upload = async (files) => {
    if (!perms.chat_write) return;
    const list = [...files].slice(0, 10);
    for (const f of list) {
      toast(`Загружаю «${f.name}»…`);
      try {
        const up = await putFile(`chat/${p.id}`, f);
        const r = await sb.from("obj_messages").insert({ project_id: p.id, text: "", file_path: up.path, file_name: up.name, file_size: up.size, file_type: up.type }).select().single();
        if (r.error) { await sb.storage.from("docs").remove([up.path]); throw new Error(r.error.message); }
        await add(r.data);
      } catch (e) { toast(e.message, true); }
    }
    toast(list.length > 1 ? `Отправлено файлов: ${list.length}` : "Файл отправлен"); markRead();
  };
  if (ta) {
    ta.oninput = () => { ta.style.height = "auto"; ta.style.height = Math.min(180, ta.scrollHeight) + "px"; };
    ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !coarse()) { e.preventDefault(); send(); } };
    ta.onpaste = (e) => { const fs = [...((e.clipboardData && e.clipboardData.files) || [])]; if (fs.length) { e.preventDefault(); upload(fs); } };
    $("[data-send]", root).onclick = send;
    $("[data-clip]", root).onclick = () => { const i = document.createElement("input"); i.type = "file"; i.multiple = true; i.onchange = () => upload(i.files); i.click(); };
    box.addEventListener("dragover", (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) { e.preventDefault(); box.classList.add("drop"); } });
    box.addEventListener("dragleave", (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove("drop"); });
    box.addEventListener("drop", (e) => { e.preventDefault(); box.classList.remove("drop"); if (e.dataTransfer && e.dataTransfer.files.length) upload(e.dataTransfer.files); });
  }

  // мгновенная доставка; при возврате на вкладку — перечитать (вдруг связь пропадала)
  const chan = sb.channel("chat-" + p.id + "-" + Math.random().toString(36).slice(2, 7))
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "obj_messages", filter: `project_id=eq.${p.id}` }, async (ev) => { if (!alive) return; await add(ev.new); markRead(); })
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "obj_messages" }, (ev) => { const id = ev.old && ev.old.id; if (alive && id && msgs.some((m) => m.id === id)) { msgs = msgs.filter((m) => m.id !== id); draw(); } })
    .subscribe();
  const vis = async () => { if (document.hidden || !alive) return; if (await load()) { draw(); markRead(); schedule(); } };
  const visibility = compact ? new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting && entry.intersectionRatio >= .5;
    if (visible) { markRead(); if (loaded) schedule(); }
  }, { threshold: [0, .5] }) : null;
  visibility?.observe(feed);
  feed.addEventListener("scroll", markRead, {passive:true});
  document.addEventListener("visibilitychange", vis);
  window.addEventListener("resize", fit);
  if (!compact) window.visualViewport?.addEventListener("resize", fit);
  onLeave(() => { alive = false; clearTimeout(timer); observer?.disconnect(); window.visualViewport?.removeEventListener("resize", fit); visibility?.disconnect(); clearTimeout(readT); sb.removeChannel(chan); document.removeEventListener("visibilitychange", vis); window.removeEventListener("resize", fit); });

  fit();
  if (await load() && alive) { loaded = true; draw(true); markRead(); schedule(); }
  if (ta && alive && !compact && !coarse()) ta.focus();
}
