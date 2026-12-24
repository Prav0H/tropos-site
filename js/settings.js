// Настройки. Владелец: «Люди» (люди, вход, фото, доступы к разделам), «Компания» (реквизиты, прайс, шаблон договора),
// «Рабочие настройки» (этапы внедрения, счета и статьи, шаблоны задач и графиков, воронки, резервная копия). У всех — «Моё меню».
// v23: производственного календаря больше нет (праздники встроены в js/calendar.js), лишние пояснения убраны.
import { sb, S, check, loadRefs, isOwner } from "./db.js?v=42";
import { esc, d, $, $$, toast, modal, confirmBox, field, formData, saveBlob, busy } from "./ui.js?v=42";
import { today, iso } from "./calendar.js?v=42";
import { CONTRACT_TEMPLATE, CONTRACT_TEMPLATE_VERSION } from "./templates.js?v=42";
import { RESOURCES, closePerms, uncheck, NEW_PERSON_PERMS } from "./access.js?v=42";
import { ava, avaRaw, pickAvatar, saveCard } from "./people.js?v=42";
import { nameCard, randomToken, sha, showLink, bindNameCard, menuCard, bindMenu } from "./me.js?v=42";
import { templatesSettings } from "./settings2.js?v=42";
import { gprTemplates } from "./gprtpl.js?v=42";
import { finSetup } from "./finance.js?v=42";
import { priceList } from "./offers.js?v=42";
import { serviceForm, packageForm } from "./views.js?v=42";

// номер версии — из адреса этого файла (?v=N, как у всех файлов программы); внизу меню его больше нет (v31)
const VER = +(new URL(import.meta.url).searchParams.get("v") || 0);
import { implStagesDialog } from "./objects.js?v=42";
import { delRec } from "./del.js?v=42";

// старые адреса вкладок → новые
const OLD = { access: ["people"], roles: ["people"], dirs: ["people"], price: ["company", "price"], docs: ["company", "docs"], finance: ["work", "finance"], templates: ["work", "templates"] };
const SUB = {
  company: [["req", "Реквизиты и сроки"], ["price", "Прайс"], ["docs", "Шаблон договора"]],
  work: [["stages", "Этапы внедрения"], ["finance", "Счета и статьи"], ["templates", "Шаблоны задач"], ["gpr", "Шаблоны графиков"], ["sales", "Воронки продаж"], ["backup", "Резервная копия"]],
};

export async function settings(main, tab, sub) {
  await loadRefs();
  if (OLD[tab]) return location.replace(`#/settings/${OLD[tab].join("/")}`);
  const own = isOwner();
  const TABS = own ? [["work", "Рабочие настройки"], ["people", "Люди"], ["company", "Компания"], ["mine", "Моё меню"]] : [["mine", "Моё меню"]];
  if (!TABS.some((t) => t[0] === tab)) tab = TABS[0][0];
  const subs = SUB[tab] || [];
  if (subs.length && !subs.some((s) => s[0] === sub)) sub = subs[0][0];
  main.innerHTML = `<div class="page-head"><h1>Настройки</h1><span class="ver" title="Версия программы">Версия ${VER}</span></div>
    <nav class="set-tabs">${TABS.map(([k, l]) => `<a href="#/settings/${k}" class="${tab === k ? "on" : ""}"${tab === k ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</nav>
    ${subs.length ? `<nav class="seg set-sub">${subs.map(([k, l]) => `<a href="#/settings/${tab}/${k}" aria-pressed="${sub === k}">${l}</a>`).join("")}</nav>` : ""}
    <div id="sb"></div>`;
  const box = $("#sb", main), re = () => settings(main, tab, sub);
  if (tab === "mine") return mineTab(box, re);
  if (tab === "people") return peopleTab(box);
  if (tab === "company") {
    if (sub === "price") { box.classList.add("hub-sub"); return priceList(box, { serviceForm, packageForm }); }
    return sub === "docs" ? docsTab(box, re) : reqTab(box);
  }
  if (sub === "finance") return finSetup(box);
  if (sub === "templates") return templatesSettings(box, main);
  if (sub === "gpr") return gprTemplates(box);
  if (sub === "sales") { box.innerHTML = `<div class="card"><div class="sec-t">Воронки продаж</div><a class="btn" href="#/pipelines">Открыть настройки воронок →</a></div>`; return; }
  if (sub === "backup") return backupTab(box);
  return stagesTab(box, re);
}

/* ---------- Моё меню: имя, фото, разделы ---------- */
function mineTab(box, re) {
  const me = S.people.find((p) => p.id === S.profile.person_id);
  box.innerHTML = `<div class="cols"><div class="stack">${me ? nameCard(me) : `<div class="note">Ваш вход не связан с человеком — имя и фото поменять нельзя. Напишите владельцу.</div>`}</div><div class="stack">${menuCard()}</div></div>`;
  if (me) bindNameCard(box, me, re);
  bindMenu(box);
}

/* ---------- Люди: список, карточка, доступы ---------- */
const MY_LINK = "Личная ссылка"; // так подписана ссылка, которую выдаёт владелец (owner_new_link)
const pinLen = () => (Number((S.settings.options || {}).pin_len) === 6 ? 6 : 4);
async function peopleTab(box, selId) {
  const ownerIds = new Set(S.profiles.filter((x) => x.role === "owner").map((x) => x.person_id));
  const login = (id) => S.profiles.find((x) => x.person_id === id);
  const list = [...S.people].sort((a, b) => (a.active === false) - (b.active === false) || a.name.localeCompare(b.name, "ru"));
  let cur = list.find((p) => p.id === selId) || list.find((p) => !ownerIds.has(p.id) && p.active !== false) || list[0] || null;
  // Время берём с сервера, у всех участников одна часовая зона.
  const formatter = new Intl.DateTimeFormat("ru-RU", { timeZone:"Europe/Moscow", day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit", hour12:false });
  const when = t => t ? formatter.format(new Date(t)) : "Пока нет данных";
  let access = new Map(), pendingTimes = false, timeError = false, revision = 0;
  const timeSummary = id => {
    if (!login(id)) return "Без учётной записи";
    if (timeError) return "Не удалось получить время";
    const t = access.get(id);
    if (!t) return pendingTimes ? "Загрузка…" : "Пока нет данных";
    const last = Math.max(Date.parse(t.visited_at) || 0, Date.parse(t.signed_in_at) || 0);
    return last ? when(last) : "Пока не заходил";
  };
  const timeDetails = id => {
    if (!login(id)) return "";
    if (timeError) return "Данные о посещениях недоступны";
    const t = access.get(id);
    return `<div><small>Открытие Tropos · МСК</small><b>${esc(when(t?.visited_at))}</b></div>
      <div><small>Авторизация · МСК</small><b>${esc(t ? (t.signed_in_at ? when(t.signed_in_at) : "Ещё не входил") : "Пока нет данных")}</b></div>`;
  };
  const readTimes = async () => {
    if (pendingTimes) return;
    pendingTimes = true;
    const button = $("[data-refresh-times]",box);
    if (button) button.disabled = true;
    try {
      const {data,error} = await sb.rpc("people_access_times");
      if (error || !Array.isArray(data)) throw Error();
      access = new Map(data.map(x=>[x.person_id,x]));
      timeError = false;
    } catch { timeError = true; }
    finally {
      pendingTimes = false;
      $$("[data-last-visit]",box).forEach(el=>{el.textContent=timeSummary(el.dataset.lastVisit)});
      const detail=$("[data-visit-detail]",box);
      if (detail) detail.innerHTML=timeDetails(detail.dataset.visitDetail);
      const refresh=$("[data-refresh-times]",box);
      if (refresh) refresh.disabled=false;
    }
  };
  const sections = (p) => RESOURCES.filter((r) => { const x = (p.permissions || {})[r.key] || {}; return x.watch || x.watchOwn || x.watchAll; }).length;
  let pin = null, links = []; // код и ссылки текущего человека — их видят и кнопки карточки (bind)
  const draw = async () => {
    const current = ++revision;
    const [pr, lr] = cur && login(cur.id) ? await Promise.all([sb.from("pins").select("pin").eq("person_id", cur.id).maybeSingle(), sb.from("login_links").select("id,label,created_at,last_used").eq("person_id", cur.id).order("created_at", { ascending: false })]) : [{}, {}];
    if (current !== revision || !box.isConnected) return;
    pin = pr.data || null; links = lr.data || []; const plen = pinLen();
    const own = links.filter((l) => l.label === MY_LINK), other = links.filter((l) => l.label !== MY_LINK); // свои ссылки человек делает в профиле, Кайрос — ключи телефона
    const lastUse = own.map((l) => l.last_used).filter(Boolean).sort().pop();
    const linkInfo = (own.length ? `Личная ссылка: создана ${d(iso(new Date(own[0].created_at)))}${lastUse ? `, вход ${new Date(lastUse).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ", по ней ещё не входили"}` : "Личной ссылки нет")
      + (other.length ? ` · другие ссылки входа: ${other.length} (${[...new Set(other.map((l) => l.label || "без названия"))].join(", ")})` : "");
    const isOwn = cur && ownerIds.has(cur.id), perms = cur ? closePerms(cur.permissions) : {};
    const groups = [...new Set(RESOURCES.map((r) => r.group))];
    box.innerHTML = `<div class="rl"><div><div class="pc-last-head"><span>Последний визит · МСК</span><button type="button" class="btn sm" data-refresh-times title="Обновить время визитов" aria-label="Обновить время визитов"${pendingTimes?" disabled":""}>↻</button></div><div class="rl-list">${list.map((p) => `<button data-p="${p.id}" class="${cur && cur.id === p.id ? "on" : ""}${p.active === false ? " off" : ""}">${ava(p.id)}<span class="grow">${esc(p.name)}<small>${ownerIds.has(p.id) ? "владелец · видит всё" : `${p.active === false ? "не работает · " : ""}${sections(p)} разд.${login(p.id) ? " · есть вход" : ""}`}</small><small data-last-visit="${p.id}">${esc(timeSummary(p.id))}</small></span></button>`).join("")}</div>
        <button class="btn sm" data-add style="margin-top:10px">+ Человек</button>
        <label class="f pc-plen">Код входа<select data-plen aria-label="Длина кода входа"><option value="4"${pinLen() === 4 ? " selected" : ""}>4 цифры</option><option value="6"${pinLen() === 6 ? " selected" : ""}>6 цифр</option></select></label></div>
      <div class="card">${cur ? `<div class="pc-h"><button class="ava-pick" data-ava title="Сменить фото" aria-label="Сменить фото">${avaRaw(cur.name, cur.avatar, "l")}</button>
          <div class="grow" style="min-width:0"><label class="f">Фамилия и имя<input data-name value="${esc(cur.name)}" maxlength="80"></label>
            <div class="row" style="gap:6px;margin-top:6px"><button class="btn primary sm" data-save>Сохранить</button>${cur.avatar ? `<button class="btn sm ghost" data-noava>Убрать фото</button>` : ""}</div></div></div>
        ${login(cur.id) ? `<div class="pc-visits" data-visit-detail="${cur.id}">${timeDetails(cur.id)}</div>` : ""}
        <div class="pc-opts"><label class="chk"><input type="checkbox" data-f="active"${cur.active !== false ? " checked" : ""}${isOwn ? " disabled" : ""}> Работает</label>
          <label class="chk"><input type="checkbox" data-f="takes_leads"${cur.takes_leads ? " checked" : ""}> Получает новые заявки и встречи в Telegram («кто первый взял»)</label></div>
        ${login(cur.id) ? `<div class="pc-pin"><label class="f">Код для входа<input data-pin inputmode="numeric" maxlength="${plen}" value="${esc(pin ? pin.pin : "")}" style="width:120px;letter-spacing:.3em" autocomplete="off"></label><button class="btn sm" data-savepin>Сохранить код</button><button class="btn sm ghost" data-rndpin>Случайный</button></div>
        <div class="pc-link"><span class="grow small">${esc(linkInfo)}</span><button class="btn sm" data-newlink>Новая ссылка</button>${links.length ? `<button class="btn sm ghost danger" data-dellink>Отозвать</button>` : ""}</div>` : `<p class="small muted">Входа в программу нет</p>`}
        ${isOwn ? `<div class="note" style="margin-top:12px">Владелец видит и меняет всё — галочки ему не нужны.</div>` : `
        <div class="row between" style="margin-top:14px"><div class="sec-t" style="margin:0">Общие права сотрудника</div>
          <div class="row" style="gap:6px">${list.filter((p) => p.id !== cur.id && !ownerIds.has(p.id)).length ? `<select data-copy style="width:auto" aria-label="Скопировать доступы"><option value="">Скопировать от…</option>${list.filter((p) => p.id !== cur.id && !ownerIds.has(p.id)).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select>` : ""}<button class="btn sm ghost" data-none>Снять общие права</button></div></div>
        ${groups.map((g) => `<div class="pm-g">${g}</div>${RESOURCES.filter((r) => r.group === g).map((r) => `<div class="pm"><div><b>${r.title}</b><small>${r.desc}</small></div>
          <div class="pm-c">${r.perms.map((p) => { const on = !!(perms[r.key] || {})[p.key]; return `<label class="${on ? "on" : ""}"><input type="checkbox" data-res="${r.key}" data-key="${p.key}"${on ? " checked" : ""}>${on ? "✓ " : ""}${p.title}</label>`; }).join("")}</div></div>`).join("")}`).join("")}
        <div class="row" style="margin-top:16px"><button class="btn sm ghost danger" data-del>Удалить человека</button></div>`}` : `<div class="empty">Людей нет</div>`}</div></div>`;
    bind();
  };
  const reload = async (id) => { await loadRefs(); readTimes(); list.splice(0, list.length, ...[...S.people].sort((a, b) => (a.active === false) - (b.active === false) || a.name.localeCompare(b.name, "ru"))); cur = list.find((p) => p.id === (id || (cur && cur.id))) || list[0] || null; draw(); };
  const bind = () => {
    $("[data-refresh-times]",box).onclick = readTimes;
    $$("[data-p]", box).forEach((b) => (b.onclick = () => { cur = list.find((p) => p.id === b.dataset.p); draw(); }));
    $("[data-add]", box).onclick = () => modal({
      title: "Новый человек", body: `${field("Фамилия и имя", "name", "", { req: true, attrs: 'maxlength="80"' })}`,
      footer: `<button class="btn" data-close>Отмена</button><button class="btn primary" data-ok>Добавить</button>`,
      onMount: (el, close) => (el.querySelector("[data-ok]").onclick = async () => {
        const name = formData(el).name; if (!name) return toast("Введите имя", true);
        const r = await sb.from("people").insert({ name, active: true, status: "selfemployed", permissions: NEW_PERSON_PERMS }).select("id").single();
        if (r.error) return toast(r.error.message, true); close(); toast("Человек добавлен"); reload(r.data.id);
      }),
    });
    if (!cur) return;
    const upd = async (patch, msg = "Сохранено") => { const r = await sb.from("people").update(patch).eq("id", cur.id); if (r.error) { toast(r.error.message, true); return false; } Object.assign(cur, patch); toast(msg); return true; };
    $("[data-ava]", box).onclick = async () => { const a = await pickAvatar(); if (!a) return; try { await saveCard(cur.id, cur.name, a); toast("Фото обновлено"); reload(); } catch (e) { toast(e.message, true); } };
    const na = $("[data-noava]", box); if (na) na.onclick = async () => { try { await saveCard(cur.id, cur.name, ""); toast("Фото убрано"); reload(); } catch (e) { toast(e.message, true); } };
    $("[data-save]", box).onclick = async () => { const n = $("[data-name]", box).value.trim(); if (!n) return toast("Введите имя", true); try { await saveCard(cur.id, n, cur.avatar); toast("Сохранено"); reload(); window.dispatchEvent(new Event("tropos:menu")); } catch (e) { toast(e.message, true); } };
    $$("[data-f]", box).forEach((cb) => (cb.onchange = async () => { if (!(await upd({ [cb.dataset.f]: cb.checked }))) cb.checked = !cb.checked; else if (cb.dataset.f === "active") reload(); }));
    const sp = $("[data-savepin]", box);
    if (sp) sp.onclick = async () => {
      const v = $("[data-pin]", box).value.trim(), n = pinLen();
      if (v && !new RegExp(`^\\d{${n}}$`).test(v)) return toast(`Код — ровно ${n} цифр${n === 4 ? "ы" : ""}`, true);
      if (v && (/^(\d)\1+$/.test(v) || "0123456789".includes(v) || "9876543210".includes(v))) return toast("Слишком простой код (1111, 1234…)", true);
      const r = v ? await sb.from("pins").upsert({ person_id: cur.id, pin: v, failed: 0, locked_until: null, updated_at: new Date().toISOString() }) : await sb.from("pins").delete().eq("person_id", cur.id);
      if (r.error) return toast(r.error.code === "23505" ? "Такой код уже у другого человека — выберите другой" : r.error.message, true);
      toast(v ? "Код сохранён" : "Код убран — вход только по ссылке или почте");
    };
    const rp = $("[data-rndpin]", box);
    if (rp) rp.onclick = async () => {
      if (pin && !(await confirmBox(`Выдать «${cur.name}» новый случайный код? Старый перестанет работать.`, "Новый код"))) return;
      const r = await sb.rpc("new_pin", { p_person: cur.id }); if (r.error) return toast(r.error.message, true);
      await draw(); toast("Новый код: " + r.data);
    };
    const nl = $("[data-newlink]", box);
    if (nl) nl.onclick = async () => {
      if (links.some((l) => l.label === MY_LINK) && !(await confirmBox(`Выдать «${cur.name}» новую личную ссылку? Старая перестанет работать.`, "Новая ссылка"))) return;
      const tok = randomToken(), r = await sb.rpc("owner_new_link", { p_person: cur.id, p_hash: await sha(tok) });
      if (r.error) return toast(r.error.message, true);
      showLink(location.origin + location.pathname + "#/k/" + tok); draw();
    };
    const dk = $("[data-dellink]", box);
    if (dk) dk.onclick = async () => {
      const kai = links.some((l) => /^Кайрос/.test(l.label || ""));
      if (!(await confirmBox(`Отозвать все ссылки входа «${cur.name}» (${links.length})${kai ? ", в том числе ключи Кайроса на телефоне" : ""}? Войти по ним больше нельзя — останутся код и почта.`, "Отозвать все"))) return;
      const r = await sb.from("login_links").delete().eq("person_id", cur.id); if (r.error) return toast(r.error.message, true);
      toast("Ссылки отозваны"); draw();
    };
    const pl = $("[data-plen]", box);
    if (pl) pl.onchange = async () => {
      const n = +pl.value;
      if (!(await confirmBox(`Сделать коды входа из ${n} цифр? Всем, у кого код другой длины, будет выдан новый случайный код — он появится в карточке человека, старый перестанет работать.`, "Сменить"))) { pl.value = String(pinLen()); return; }
      const r = await sb.rpc("set_pin_len", { p_len: n }); if (r.error) { pl.value = String(pinLen()); return toast(r.error.message, true); }
      await loadRefs(); draw(); toast(r.data ? `Коды из ${n} цифр. Новых кодов: ${r.data} — сообщите их людям` : `Коды из ${n} цифр`);
    };
    const savePerms = async (p) => { if (await upd({ permissions: p })) draw(); };
    $$("[data-res]", box).forEach((cb) => (cb.onchange = () => { let p = closePerms(cur.permissions); if (cb.checked) { p[cb.dataset.res][cb.dataset.key] = true; p = closePerms(p); } else uncheck(p, cb.dataset.res, cb.dataset.key); savePerms(p); }));
    const nn = $("[data-none]", box); if (nn) nn.onclick = async () => { if (await confirmBox(`Снять общие права у «${cur.name}»? Участие в проектах и внедрениях сохранится. Для отзыва доступа к объекту уберите человека из его участников.`, "Снять")) savePerms({}); };
    const cp = $("[data-copy]", box); if (cp) cp.onchange = async () => { const src = list.find((p) => p.id === cp.value); if (!src) return; if (await confirmBox(`Сделать разделы «${cur.name}» такими же, как у «${src.name}»?`, "Скопировать")) savePerms(closePerms(src.permissions)); else cp.value = ""; };
    const dl = $("[data-del]", box); if (dl) dl.onclick = () => delRec({ table: "people", id: cur.id, what: `«${cur.name}»`, fkHint: "У человека есть задачи, сделки, доли или выплаты — снимите галочку «Работает», чтобы скрыть его из списков.", done: () => { cur = null; reload(); } });
  };
  readTimes();
  draw();
}

/* ---------- Компания: реквизиты, сроки, доли ---------- */
function reqTab(box) {
  const st = S.settings, e = st.executor || {}, o = st.options || {};
  box.innerHTML = `<div class="card" id="ex"><div class="sec-t">Реквизиты исполнителя</div>
      <div class="grid2">${field("ФИО", "full_name", e.full_name)}${field("ИНН", "inn", e.inn)}${field("ОГРНИП", "ogrnip", e.ogrnip)}${field("Основание", "basis", e.basis)}</div>
      <div class="grid2">${field("Юридический адрес", "legal_address", e.legal_address)}${field("Почтовый адрес", "postal_address", e.postal_address)}</div>
      <div class="grid4">${field("Расчётный счёт", "account", e.account)}${field("Банк", "bank", e.bank)}${field("БИК", "bik", e.bik)}${field("Корр. счёт", "corr_account", e.corr_account)}</div>
      <div class="grid4">${field("Телефон", "phone", e.phone)}${field("E-mail", "email", e.email)}${field("Сайт", "site", e.site)}${field("Город договоров", "city", e.city)}</div>
      ${field("Суд для споров (в предложном падеже)", "court", e.court)}${field("Налоговый режим — текст для документов", "tax_text", e.tax_text)}
      <button class="btn primary" id="saveex" style="margin-top:10px">Сохранить реквизиты</button></div>
    <div class="card" id="op"><div class="sec-t">Сроки и ключи</div>
      <div class="grid4">${field("Приёмка акта, раб. дней", "acceptance_days", o.acceptance_days || 5, { type: "number" })}${field("Предоплата, раб. дней", "prepay_days", o.prepay_days || 3, { type: "number" })}${field("Срок оплаты счёта, раб. дней", "invoice_due_days", o.invoice_due_days || 3, { type: "number" })}${field("Ключ DaData (API-ключ)", "dadata_key", st.dadata_key, { type: "password", attrs: 'autocomplete="off"' })}</div>
      <button class="btn primary" id="saveop" style="margin-top:10px">Сохранить</button></div>
    <div class="card" id="sh"><div class="sec-t">Доли по умолчанию для новых договоров</div>
      <div class="tw"><table class="t">${(st.shares || []).map((s, i) => `<tr><td>${esc(s.label)}</td><td style="width:120px"><input type="number" step="0.5" data-sh="${i}" value="${s.pct}" aria-label="Доля, %"></td></tr>`).join("")}</table></div>
      <button class="btn primary" id="savesh" style="margin-top:10px">Сохранить доли</button></div>`;
  $("#saveex", box).onclick = () => { const v = formData($("#ex", box)); saveSettings({ executor: { ...e, ...v, short_name: "ИП " + v.full_name } }); };
  $("#saveop", box).onclick = () => { const v = formData($("#op", box)); const key = v.dadata_key; delete v.dadata_key; saveSettings({ options: { ...o, ...v }, dadata_key: key }); };
  $("#savesh", box).onclick = () => { const sh = (st.shares || []).map((s, i) => ({ ...s, pct: Number($(`[data-sh="${i}"]`, box).value) || 0 })); const sum = sh.reduce((a, s) => a + s.pct, 0); if (sum !== 100) return toast(`Сумма долей ${sum}%, нужно 100%`, true); saveSettings({ shares: sh }); };
}
async function saveSettings(patch, msg = "Сохранено") { try { check(await sb.from("settings").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", 1)); await loadRefs(); toast(msg); return true; } catch (err) { toast(err.message, true); return false; } }

/* ---------- Компания: шаблон договора ---------- */
function docsTab(box, re) {
  const st = S.settings, tpl = (st.templates && st.templates.contract) || CONTRACT_TEMPLATE;
  box.innerHTML = `<div class="card"><div class="sec-t">Шаблон договора</div>
      <details class="tpl-help"><summary class="small muted">Разметка шаблона</summary><p class="small muted" style="margin:6px 0 0">«# » заголовок, «^ » подзаголовок, «= » раздел, «&lt;&gt; слева || справа». Блоки {{intro}}, {{services}}, {{stages}}, {{payment}}, {{requisites}} собираются автоматически. Переменные: {number}, {date_text}, {city}, {total_words}, {tax_text}, {months_work_text}, {support_sentence}, {acceptance_days_text}, {court}. Жирный — **текст**.</p></details>
      <textarea id="tpl" rows="18" style="font:12.5px/1.45 ui-monospace,Consolas,monospace;margin-top:8px">${esc(tpl)}</textarea>
      <div class="row" style="margin-top:10px"><button class="btn primary" id="savetpl">Сохранить шаблон</button><button class="btn" id="resettpl">Вернуть исходный</button><span class="small muted">Версия: ${esc((st.templates && st.templates.version) || CONTRACT_TEMPLATE_VERSION)}</span></div></div>`;
  $("#savetpl", box).onclick = () => saveSettings({ templates: { ...(st.templates || {}), contract: $("#tpl", box).value, version: "custom-" + today() } }, "Шаблон сохранён");
  $("#resettpl", box).onclick = async () => { if (await confirmBox("Вернуть исходный текст договора? Ваши правки шаблона пропадут.", "Вернуть")) { await saveSettings({ templates: {} }, "Возвращён исходный шаблон"); re(); } };
}

/* ---------- Рабочие настройки: этапы внедрения ---------- */
function stagesTab(box, re) {
  box.innerHTML = `<div class="card"><div class="row between"><div class="sec-t" style="margin:0">Этапы внедрения</div><button class="btn sm" data-ed>Изменить этапы</button></div>
    <div class="stg-view">${S.implStages.map((s, i) => `<span class="ob-pill" style="--sc:${esc(s.color)}">${i + 1}. ${esc(s.name)}</span>`).join("") || `<span class="muted">Этапов нет</span>`}</div>
    ${S.implStages.some((s) => s.ask_meeting) ? `<p class="small muted" style="margin:10px 0 0">Когда объект уходит с этапа ${S.implStages.filter((s) => s.ask_meeting).map((s) => "«" + esc(s.name) + "»").join(", ")}, программа спрашивает дату встречи с клиентом и ставит её в календарь.</p>` : ""}</div>`;
  $("[data-ed]", box).onclick = () => implStagesDialog(re);
}

/* ---------- Рабочие настройки: резервная копия ---------- */
const BACKUP = ["settings", "people", "profiles", "pins", "clients", "contracts", "contract_events", "invoices", "acts", "payments", "payouts", "offers", "packages", "services",
  "pipelines", "stages", "stage_tasks", "deal_fields", "deals", "deal_events", "tasks", "task_notes", "task_templates", "projects", "project_members", "impl_stages", "obj_messages", "obj_money",
  "fin_accounts", "fin_categories", "fin_ops", "fin_budget", "meetings", "busy", "vs_requests", "login_links", "tg_links", "task_runs", "gpr_templates"];
function backupTab(box) {
  box.innerHTML = `<div class="card"><div class="sec-t">Резервная копия</div>
    <p class="small" style="margin-top:0">Все данные программы одним файлом, без вложенных файлов.</p>
    <button class="btn primary" data-bk>Скачать копию</button> <span class="small muted" data-bks></span></div>`;
  $("[data-bk]", box).onclick = async (e) => {
    busy(e.target, true, "Собираю…");
    const out = { made_at: new Date().toISOString(), source: "Tropos", tables: {} }, skipped = [];
    for (const t of BACKUP) {
      $("[data-bks]", box).textContent = t;
      const rows = [];
      for (let from = 0; ; from += 1000) {
        const r = await sb.from(t).select("*").range(from, from + 999);
        if (r.error) { skipped.push(t); break; }
        rows.push(...r.data); if (r.data.length < 1000) break;
      }
      out.tables[t] = rows;
    }
    saveBlob(new Blob([JSON.stringify(out)], { type: "application/json" }), `tropos-backup-${today()}.json`);
    busy(e.target, false); $("[data-bks]", box).textContent = skipped.length ? `Готово. Не удалось прочитать: ${skipped.join(", ")}` : "Готово";
  };
}
