// Окна календаря: встреча, «Я занят», настройки записи, ссылка для клиентов, подключение Telegram.
// Сам календарь с v26 — внутри «Задач» (js/workcal.js); отдельного раздела «Календарь» больше нет.
import { sb, S, check, personName, loadRefs } from "./db.js?v=26";
import { esc, d, $, $$, toast, modal, field, formData, busy } from "./ui.js?v=26";
import { today, iso, nextWorkday } from "./calendar.js?v=26";
import { can, isOwnerP } from "./access.js?v=26";
import { delRec } from "./del.js?v=26";
import { objOf } from "./objlib.js?v=26";

const WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const ST = { planned: ["Запланирована", "info"], done: ["Проведена", "good"], cancelled: ["Отменена", ""], noshow: ["Не пришёл", "bad"] };
const BOT = "mytroposbot";
const Q_URL = location.origin + location.pathname.replace(/[^/]*$/, "") + "q.html";
const pad = (n) => String(n).padStart(2, "0");
const hm = (x) => `${pad(x.getHours())}:${pad(x.getMinutes())}`;
const toMin = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + (m || 0); };
export const cfg = () => Object.assign({ from: "07:00", to: "21:00", dur: 60, gap: 15, days: 14, notice: 3, link: "" }, (S.settings.options || {}).calendar || {});

/** Ссылка на страницу записи для клиентов. */
export function clientLinkDialog() {
  modal({ title: "Ссылка для клиентов", body: `<p class="small muted" style="margin:0">Клиент открывает страницу, отвечает на вопросы и сам выбирает время встречи. Сделка появляется в «Продажах», а вам и коллегам приходит уведомление в Telegram.</p><textarea rows="2" readonly id="ql">${esc(Q_URL)}</textarea>`,
    footer: `<a class="btn" href="${esc(Q_URL)}" target="_blank" rel="noopener">Открыть</a><button class="btn primary" data-cp>Скопировать</button>`,
    onMount: (el) => (el.querySelector("[data-cp]").onclick = async () => { try { await navigator.clipboard.writeText(Q_URL); toast("Ссылка скопирована"); } catch (e) { el.querySelector("#ql").select(); toast("Выделено — нажмите Ctrl+C"); } }) });
}

/** Щелчок по пустому времени в календаре: встреча или «я занят». */
export function slotDialog(day, from, done) {
  const C = cfg(), x = toMin(from) + C.dur, to = `${pad(Math.floor(x / 60) % 24)}:${pad(x % 60)}`, create = can("calendar", "create");
  modal({ title: `${d(day)}, ${from}`, body: `<p style="margin:0">Что добавить?</p>`, footer: `<button class="btn" data-b>Я занят в это время</button>${create ? `<button class="btn primary" data-m>Встреча</button>` : ""}`,
    onMount: (el, close) => {
      el.querySelector("[data-b]").onclick = () => { close(); busyForm({ person_id: S.profile.person_id, kind: "once", date: day, from, to }, done); };
      const m = el.querySelector("[data-m]"); if (m) m.onclick = () => { close(); meetForm({ date: day, from, person_id: S.profile.person_id }, done); };
    } });
}

/** «1,5» → 90 минут; пусто или ерунда → null. */
export function hoursToMin(v) {
  const n = parseFloat(String(v || "").replace(",", ".").replace(/[^0-9.]/g, ""));
  return n > 0 && n <= 12 ? Math.round(n * 60) : null;
}
const minToHours = (m) => String(Math.round((m / 60) * 100) / 100).replace(".", ",");

/** Встречи человека, которые пересекаются с промежутком (для предупреждения). */
async function clashes(personId, s, e, skipId) {
  if (!personId) return [];
  const r = await sb.from("meetings").select("id,start_at,end_at,title,client_name,status").eq("person_id", personId).eq("status", "planned").lt("start_at", e.toISOString()).gt("end_at", s.toISOString());
  return (r.data || []).filter((m) => m.id !== skipId);
}

/**
 * Объект внедрения ушёл с этапа «Назначить встречу» (у этапа галочка «спросить встречу»): дата, время, длительность в часах, комментарий.
 * Объект уже перенесён; «Без встречи» просто закрывает окно. Встреча привязана к объекту (meetings.project_id).
 */
export function meetOnMove(p, client, done, o = {}) {
  const C = cfg(), me = S.profile.person_id;
  const ppl = S.people.filter((x) => x.active !== false);
  const who = ppl.some((x) => x.id === me) ? me : (ppl[0] || {}).id || "";
  const cl = client ? `${client.kind === "ИП" ? "ИП" : client.kind || ""} ${client.name}`.trim() : "";
  modal({
    title: "Встреча с клиентом",
    body: `<p class="small muted" style="margin:0">${esc(p.name)}${cl && !p.name.includes(client.name) ? " · " + esc(cl) : ""}</p>
      <div class="grid3">${field("Дата", "date", nextWorkday(today()), { type: "date" })}${field("Время", "from", "", { type: "time" })}${field("Длительность, ч", "hours", minToHours(C.dur || 60), { ph: "1,5", attrs: 'inputmode="decimal" autocomplete="off"' })}</div>
      ${field("Кто проводит", "person_id", who, { options: ppl.map((x) => [x.id, x.name]) })}
      ${field("Комментарий", "note", "", { rows: 3, ph: "О чём договорились, что подготовить" })}
      <div class="note warn" data-clash hidden></div>`,
    footer: `<button class="btn" data-close>${esc(o.cancel || "Без встречи")}</button><button class="btn primary" data-ok>Сохранить встречу</button>`,
    onMount: (el, close) => {
      const ok = el.querySelector("[data-ok]"), warn = el.querySelector("[data-clash]");
      setTimeout(() => { const t = el.querySelector("[name=from]"); if (t) t.focus(); }, 60); // дата уже подставлена — сразу время
      let warned = "";
      ok.onclick = async () => {
        const v = formData(el), min = hoursToMin(v.hours);
        if (!v.date) return toast("Укажите дату встречи", true);
        if (!v.from) return toast("Укажите время встречи", true);
        if (!min) return toast("Длительность — число часов, например 1 или 1,5", true);
        const s = new Date(`${v.date}T${v.from}:00`), e = new Date(s.getTime() + min * 6e4);
        if (isNaN(s)) return toast("Проверьте дату и время", true);
        const key = [v.person_id, s.toISOString(), min].join("|");
        if (warned !== key) {
          const cl2 = await clashes(v.person_id, s, e);
          if (cl2.length) {
            warned = key; warn.hidden = false;
            warn.textContent = `В это время у ${personName(v.person_id)} уже ${cl2.length > 1 ? "встречи" : "встреча"}: ${cl2.map((m) => `${hm(new Date(m.start_at))}–${hm(new Date(m.end_at))} «${m.client_name || m.title}»`).join(", ")}. Нажмите «Сохранить встречу» ещё раз, если всё верно.`;
            return;
          }
        }
        ok.disabled = true;
        const row = { title: "Встреча: " + p.name, person_id: v.person_id || null, project_id: p.id, client_name: cl, contact: (client && client.phone) || "", link: C.link || "", note: v.note || "", start_at: s.toISOString(), end_at: e.toISOString(), status: "planned", source: "impl" };
        const r = await sb.from("meetings").insert(row);
        if (r.error) { ok.disabled = false; return toast(r.error.message, true); }
        close(); toast(`Встреча ${d(v.date).slice(0, 5)} в ${v.from} — в календаре`); done && done();
      };
    },
  });
}

/* ---------- встреча ---------- */
export function meetForm(m, done) {
  const C = cfg(), s = m.start_at ? new Date(m.start_at) : null, e = m.end_at ? new Date(m.end_at) : null;
  const date = s ? iso(s) : m.date, from = s ? hm(s) : m.from, to = e ? hm(e) : (() => { const x = toMin(m.from) + C.dur; return `${pad(Math.floor(x / 60))}:${pad(x % 60)}`; })();
  const ro = m.id && !can("calendar", "edit") && m.person_id !== S.profile.person_id;
  modal({
    title: m.id ? m.title : "Новая встреча", wide: true,
    body: `${m.source === "qualifier" ? `<div class="note info">Клиент записался сам через страницу-квалификатор.</div>` : ""}
      <div class="grid3">${field("Дата", "date", date, { type: "date" })}${field("Начало", "from", from, { type: "time" })}${field("Конец", "to", to, { type: "time" })}</div>
      <div class="grid2">${field("Название", "title", m.title || "Встреча")}${field("Кто проводит", "person_id", m.person_id || "", { options: [["", "— никто не взял —"], ...S.people.filter((p) => p.active !== false).map((p) => [p.id, p.name])] })}</div>
      <div class="grid2">${field("Клиент", "client_name", m.client_name)}${field("Контакт", "contact", m.contact)}</div>
      ${field("Ссылка на встречу", "link", m.id ? m.link : C.link, { ph: "https://telemost.yandex.ru/…" })}
      ${field("Заметки", "note", m.note, { rows: 4 })}
      ${m.id ? field("Статус", "status", m.status, { options: Object.entries(ST).map(([k, [l]]) => [k, l]) }) : ""}
      ${m.deal_id ? `<a href="#/deals" data-deal="${m.deal_id}" class="small">Открыть сделку →</a>` : ""}
      ${m.project_id ? `<a href="#/impl/${m.project_id}" data-close class="small">Открыть объект${objOf(m.project_id) ? " «" + esc(objOf(m.project_id).name) + "»" : ""} →</a>` : ""}`,
    footer: `${m.id ? (can("calendar", "delete") ? `<button class="btn danger" data-del>Удалить</button>` : "") : ""}<button class="btn" data-close>Отмена</button>${ro ? "" : `<button class="btn primary" data-ok>Сохранить</button>`}`,
    onMount: (el, close) => {
      const ok = el.querySelector("[data-ok]"); if (ok) ok.onclick = async () => {
        const v = formData(el); if (!v.date || !v.from || !v.to || v.to <= v.from) return toast("Проверьте дату и время", true);
        const row = { title: v.title || "Встреча", person_id: v.person_id || null, client_name: v.client_name, contact: v.contact, link: v.link, note: v.note, start_at: new Date(`${v.date}T${v.from}:00`).toISOString(), end_at: new Date(`${v.date}T${v.to}:00`).toISOString(), ...(m.id ? { status: v.status } : {}) };
        const r = m.id ? await sb.from("meetings").update(row).eq("id", m.id) : await sb.from("meetings").insert(row);
        if (r.error) return toast(r.error.message, true); close(); toast("Сохранено"); done();
      };
      const del = el.querySelector("[data-del]"); if (del) del.onclick = () => { close(); delRec({ table: "meetings", id: m.id, what: `встречу «${m.client_name || m.title}»`, done }); };
      const dl = el.querySelector("[data-deal]"); if (dl) dl.onclick = async (e) => { e.preventDefault(); close(); const { dealCard } = await import("./crm.js?v=26"); const r = await sb.from("deals").select("*").eq("id", m.deal_id).maybeSingle(); if (r.data) dealCard(r.data, done); else toast("Сделка не найдена — возможно, её удалили", true); };
    },
  });
}

/* ---------- занятость ---------- */
export function busyForm(b, done) {
  const mine = b.person_id === S.profile.person_id, other = can("calendar", "edit");
  modal({
    title: b.id ? "Занятость" : "Когда я не могу",
    body: `<p class="small muted" style="margin:0">В это время клиенты не смогут записаться к ${mine ? "вам" : "этому человеку"}. Если свободен кто-то другой из принимающих — запись будет к нему.</p>
      ${other ? field("Кто", "person_id", b.person_id, { options: S.people.filter((p) => p.active !== false).map((p) => [p.id, p.name]) }) : ""}
      <div class="seg" data-kind><button type="button" data-k="once" class="${b.kind !== "weekly" ? "on" : ""}">Один раз</button><button type="button" data-k="weekly" class="${b.kind === "weekly" ? "on" : ""}">Каждую неделю</button></div>
      <div class="grid3"><div data-once>${field("Дата", "date", b.date, { type: "date" })}</div><div data-weekly>${field("День недели", "weekday", b.weekday || ((new Date(b.date + "T12:00:00").getDay() + 6) % 7) + 1, { options: WD.map((x, i) => [i + 1, ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"][i]]) })}</div>${field("С", "from", b.from, { type: "time" })}${field("До", "to", b.to, { type: "time" })}</div>
      ${field("Причина (видна коллегам)", "note", b.note, { ph: "Обед, другая встреча, дорога…" })}`,
    footer: `${b.id && (mine || can("calendar", "delete")) ? `<button class="btn danger" data-del>Удалить</button>` : ""}<button class="btn" data-close>Отмена</button>${b.id && !mine && !other ? "" : `<button class="btn primary" data-ok>Сохранить</button>`}`,
    onMount: (el, close) => {
      let kind = b.kind === "weekly" ? "weekly" : "once";
      const sync = () => { el.querySelector("[data-once]").style.display = kind === "once" ? "" : "none"; el.querySelector("[data-weekly]").style.display = kind === "weekly" ? "" : "none"; $$("[data-k]", el).forEach((x) => x.classList.toggle("on", x.dataset.k === kind)); };
      $$("[data-k]", el).forEach((x) => (x.onclick = () => { kind = x.dataset.k; sync(); })); sync();
      const ok = el.querySelector("[data-ok]"); if (ok) ok.onclick = async () => {
        const v = formData(el); if (!v.from || !v.to || v.to <= v.from) return toast("Проверьте время", true);
        const row = kind === "once" ? { kind, start_at: new Date(`${v.date}T${v.from}:00`).toISOString(), end_at: new Date(`${v.date}T${v.to}:00`).toISOString(), weekday: null, t_from: null, t_to: null } : { kind, weekday: +v.weekday, t_from: v.from, t_to: v.to, start_at: null, end_at: null };
        row.note = v.note || ""; row.person_id = v.person_id || b.person_id;
        const r = b.id ? await sb.from("busy").update(row).eq("id", b.id) : await sb.from("busy").insert(row);
        if (r.error) return toast(r.error.message, true); close(); toast("Сохранено"); done();
      };
      const del = el.querySelector("[data-del]"); if (del) del.onclick = () => { close(); delRec({ table: "busy", id: b.id, what: "эту занятость", done }); };
    },
  });
}

/* ---------- настройки записи ---------- */
export function settingsForm(done) {
  const C = cfg(), own = isOwnerP();
  modal({
    title: "Настройки записи на встречи",
    body: `<div class="grid3">${field("Записываться с", "from", C.from, { type: "time" })}${field("до", "to", C.to, { type: "time" })}${field("Длительность встречи, мин", "dur", C.dur, { type: "number" })}</div>
      <div class="grid3">${field("Перерыв между встречами, мин", "gap", C.gap, { type: "number" })}${field("Запись вперёд, дней", "days", C.days, { type: "number" })}${field("Не раньше чем через, ч", "notice", C.notice, { type: "number" })}</div>
      ${field("Постоянная ссылка на встречу (Zoom, Телемост)", "link", C.link, { ph: "https://telemost.yandex.ru/j/…", hint: "Клиент увидит её сразу после записи" })}
      <div><div class="sec-t">Кто принимает заявки и проводит встречи</div><div class="stack" style="gap:6px">${S.people.filter((p) => p.active !== false).map((p) => `<label class="chk"><input type="checkbox" data-tl="${p.id}"${p.takes_leads ? " checked" : ""}${own ? "" : " disabled"}> ${esc(p.name)}</label>`).join("")}</div>
        <div class="small muted" style="margin-top:6px">Им приходят новые заявки и встречи в Telegram, кто первый нажал «Взять» — того и встреча. Клиенту доступно время, когда свободен хотя бы один из них.</div></div>`,
    footer: own ? `<button class="btn" data-close>Отмена</button><button class="btn primary" data-ok>Сохранить</button>` : `<span class="small muted">Менять настройки может владелец</span>`,
    onMount: (el, close) => {
      const ok = el.querySelector("[data-ok]"); if (!ok) return;
      ok.onclick = async (e) => {
        const v = formData(el); if (!v.from || !v.to || v.to <= v.from) return toast("Проверьте часы записи", true);
        busy(e.target, true, "Сохраняю…");
        try {
          const o = { ...(S.settings.options || {}), calendar: { from: v.from, to: v.to, dur: Math.max(15, v.dur || 60), gap: Math.max(0, v.gap ?? 15), days: Math.max(1, v.days || 14), notice: Math.max(0, v.notice ?? 3), link: v.link || "" } };
          check(await sb.from("settings").update({ options: o }).eq("id", 1));
          for (const cb of $$("[data-tl]", el)) { const p = S.people.find((x) => x.id === cb.dataset.tl); if (!!p.takes_leads !== cb.checked) check(await sb.from("people").update({ takes_leads: cb.checked }).eq("id", p.id)); }
          await loadRefs(); close(); toast("Настройки сохранены"); done();
        } catch (err) { toast(err.message, true); busy(e.target, false); }
      };
    },
  });
}

/* ---------- Telegram ---------- */
export async function telegramDialog() {
  const me = S.profile.person_id;
  if (!me) return toast("Ваш вход не связан с человеком в «Настройки → Люди»", true);
  const { data: link } = await sb.from("tg_links").select("*").eq("person_id", me).maybeSingle();
  const code = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => "abcdefghjkmnpqrstuvwxyz23456789"[x % 31]).join("");
  modal({
    title: "Telegram-бот Tropos",
    body: link ? `<div class="note info">Подключено${link.username ? ` к @${esc(link.username)}` : ""} с ${d(iso(new Date(link.linked_at)))}.</div><p class="small" style="margin:0">Бот присылает новые задачи, заявки и встречи, по будням в 8:00 — сводку. В задаче: «✅ Выполнено», отчёт, файлы, перенос на завтра.</p>`
      : `<p style="margin:0">Бот @${BOT} будет присылать ваши задачи, новые заявки и встречи. В нём можно отмечать задачи выполненными, писать отчёты и отправлять файлы.</p><ol class="small" style="margin:0;padding-left:20px"><li>Нажмите «Подключить» — откроется Telegram.</li><li>В чате с ботом нажмите «Старт».</li></ol><div class="small muted">Ссылка одноразовая и действует сутки.</div>`,
    footer: link ? `<button class="btn danger" data-off>Отключить</button><a class="btn primary" href="https://t.me/${BOT}" target="_blank" rel="noopener">Открыть бота</a>` : `<button class="btn" data-close>Позже</button><button class="btn primary" data-on>Подключить</button>`,
    onMount: (el, close) => {
      const on = el.querySelector("[data-on]"); if (on) on.onclick = async () => {
        const r = await sb.from("tg_codes").insert({ code, person_id: me }); if (r.error) return toast(r.error.message, true);
        window.open(`https://t.me/${BOT}?start=${code}`, "_blank", "noopener"); close(); toast("Нажмите «Старт» в Telegram");
      };
      const off = el.querySelector("[data-off]"); if (off) off.onclick = async () => { await sb.from("tg_links").delete().eq("person_id", me); close(); toast("Telegram отключён"); };
    },
  });
}
