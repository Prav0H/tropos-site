// Настройки. Владелец: «Люди» (люди, вход, фото, доступы к разделам), «Компания» (реквизиты, прайс, договор и календарь),
// «Рабочие настройки» (этапы внедрения, счета и статьи, шаблоны задач, воронки, резервная копия). У всех — «Моё меню».
import { sb, S, check, loadRefs, isOwner } from "./db.js?v=21.1";
import { esc, $, $$, toast, modal, confirmBox, field, formData, saveBlob, busy } from "./ui.js?v=21.1";
import { today, DEFAULT_HOLIDAYS } from "./calendar.js?v=21.1";
import { CONTRACT_TEMPLATE, CONTRACT_TEMPLATE_VERSION } from "./templates.js?v=21.1";
import { RESOURCES, closePerms, uncheck, NEW_PERSON_PERMS } from "./access.js?v=21.1";
import { ava, avaRaw, pickAvatar, saveCard } from "./people.js?v=21.1";
import { nameCard, bindNameCard, menuCard, bindMenu } from "./me.js?v=21.1";
import { templatesSettings } from "./settings2.js?v=21.1";
import { finSetup } from "./finance.js?v=21.1";
import { priceList } from "./offers.js?v=21.1";
import { serviceForm, packageForm } from "./views.js?v=21.1";
import { implStagesDialog } from "./objects.js?v=21.1";
import { delRec } from "./del.js?v=21.1";

// старые адреса вкладок → новые
const OLD = { access: ["people"], roles: ["people"], dirs: ["people"], price: ["company", "price"], docs: ["company", "docs"], finance: ["work", "finance"], templates: ["work", "templates"] };
const SUB = {
  company: [["req", "Реквизиты и сроки"], ["price", "Прайс"], ["docs", "Договор и календарь"]],
  work: [["stages", "Этапы внедрения"], ["finance", "Счета и статьи"], ["templates", "Шаблоны задач"], ["sales", "Воронки продаж"], ["backup", "Резервная копия"]],
};

export async function settings(main, tab, sub) {
  await loadRefs();
  if (OLD[tab]) return location.replace(`#/settings/${OLD[tab].join("/")}`);
  const own = isOwner();
  const TABS = own ? [["people", "Люди"], ["company", "Компания"], ["work", "Рабочие настройки"], ["mine", "Моё меню"]] : [["mine", "Моё меню"]];
  if (!TABS.some((t) => t[0] === tab)) tab = TABS[0][0];
  const subs = SUB[tab] || [];
  if (subs.length && !subs.some((s) => s[0] === sub)) sub = subs[0][0];
  main.innerHTML = `<div class="page-head"><h1>Настройки</h1></div>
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
  if (sub === "sales") { box.innerHTML = `<div class="card"><div class="sec-t">Воронки продаж</div><p class="small muted" style="margin-top:0">Этапы воронок, обязательные поля и автозадачи на этапах.</p><a class="btn" href="#/pipelines">Открыть настройки воронок →</a></div>`; return; }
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
async function peopleTab(box, selId) {
  const ownerIds = new Set(S.profiles.filter((x) => x.role === "owner").map((x) => x.person_id));
  const login = (id) => S.profiles.find((x) => x.person_id === id);
  const list = [...S.people].sort((a, b) => (a.active === false) - (b.active === false) || a.name.localeCompare(b.name, "ru"));
  let cur = list.find((p) => p.id === selId) || list.find((p) => !ownerIds.has(p.id) && p.active !== false) || list[0] || null;
  const sections = (p) => RESOURCES.filter((r) => { const x = (p.permissions || {})[r.key] || {}; return x.watch || x.watchOwn || x.watchAll; }).length;
  const draw = async () => {
    const pin = cur && login(cur.id) ? (await sb.from("pins").select("pin").eq("person_id", cur.id).maybeSingle()).data : null;
    const isOwn = cur && ownerIds.has(cur.id), perms = cur ? closePerms(cur.permissions) : {};
    const groups = [...new Set(RESOURCES.map((r) => r.group))];
    box.innerHTML = `<div class="rl"><div><div class="rl-list">${list.map((p) => `<button data-p="${p.id}" class="${cur && cur.id === p.id ? "on" : ""}${p.active === false ? " off" : ""}">${ava(p.id)}<span class="grow">${esc(p.name)}<small>${ownerIds.has(p.id) ? "владелец · видит всё" : `${p.active === false ? "не работает · " : ""}${sections(p)} разд.${login(p.id) ? " · есть вход" : ""}`}</small></span></button>`).join("")}</div>
        <button class="btn sm" data-add style="margin-top:10px">+ Человек</button>
        <p class="small muted">Вход в программу (почта и пароль) создаёт Claude по просьбе Левона. Код для входа и галочки — здесь.</p></div>
      <div class="card">${cur ? `<div class="pc-h"><button class="ava-pick" data-ava title="Сменить фото" aria-label="Сменить фото">${avaRaw(cur.name, cur.avatar, "l")}</button>
          <div class="grow" style="min-width:0"><label class="f">Фамилия и имя<input data-name value="${esc(cur.name)}" maxlength="80"></label>
            <div class="row" style="gap:6px;margin-top:6px"><button class="btn primary sm" data-save>Сохранить</button>${cur.avatar ? `<button class="btn sm ghost" data-noava>Убрать фото</button>` : ""}</div></div></div>
        <div class="pc-opts"><label class="chk"><input type="checkbox" data-f="active"${cur.active !== false ? " checked" : ""}${isOwn ? " disabled" : ""}> Работает</label>
          <label class="chk"><input type="checkbox" data-f="takes_leads"${cur.takes_leads ? " checked" : ""}> Получает новые заявки и встречи в Telegram («кто первый взял»)</label></div>
        ${login(cur.id) ? `<div class="pc-pin"><label class="f">Код для входа (4 цифры)<input data-pin inputmode="numeric" maxlength="4" value="${esc(pin ? pin.pin : "")}" style="width:120px;letter-spacing:.3em" autocomplete="off"></label><button class="btn sm" data-savepin>Сохранить код</button><span class="small muted">Человек выбирает себя на экране входа и вводит код. Пусто — вход только по почте.</span></div>` : `<p class="small muted">Входа в программу нет — человек может быть исполнителем и участником, но сам не заходит.</p>`}
        ${isOwn ? `<div class="note" style="margin-top:12px">Владелец видит и меняет всё — галочки ему не нужны.</div>` : `
        <div class="row between" style="margin-top:14px"><div class="sec-t" style="margin:0">Разделы в меню</div>
          <div class="row" style="gap:6px">${list.filter((p) => p.id !== cur.id && !ownerIds.has(p.id)).length ? `<select data-copy style="width:auto" aria-label="Скопировать доступы"><option value="">Скопировать от…</option>${list.filter((p) => p.id !== cur.id && !ownerIds.has(p.id)).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select>` : ""}<button class="btn sm ghost" data-none>Снять все</button></div></div>
        <p class="small muted" style="margin:6px 0 0">Галочка включает и то, без чего она не работает. Сохраняется сразу. «Внедрение» и «Проекты» — только пункт меню: какие объекты человек видит и что в них, решается в самом объекте (вкладка «Участники»).</p>
        ${groups.map((g) => `<div class="pm-g">${g}</div>${RESOURCES.filter((r) => r.group === g).map((r) => `<div class="pm"><div><b>${r.title}</b><small>${r.desc}</small></div>
          <div class="pm-c">${r.perms.map((p) => { const on = !!(perms[r.key] || {})[p.key]; return `<label class="${on ? "on" : ""}"><input type="checkbox" data-res="${r.key}" data-key="${p.key}"${on ? " checked" : ""}>${on ? "✓ " : ""}${p.title}</label>`; }).join("")}</div></div>`).join("")}`).join("")}
        <div class="row" style="margin-top:16px"><button class="btn sm ghost danger" data-del>Удалить человека</button></div>`}` : `<div class="empty">Людей нет</div>`}</div></div>`;
    bind();
  };
  const reload = async (id) => { await loadRefs(); list.splice(0, list.length, ...[...S.people].sort((a, b) => (a.active === false) - (b.active === false) || a.name.localeCompare(b.name, "ru"))); cur = list.find((p) => p.id === (id || (cur && cur.id))) || list[0] || null; draw(); };
  const bind = () => {
    $$("[data-p]", box).forEach((b) => (b.onclick = () => { cur = list.find((p) => p.id === b.dataset.p); draw(); }));
    $("[data-add]", box).onclick = () => modal({
      title: "Новый человек", body: `${field("Фамилия и имя", "name", "", { req: true, attrs: 'maxlength="80"' })}<p class="small muted" style="margin:0">Сначала у него свои задачи, рабочий стол, календарь и пункты «Внедрение» и «Проекты» в меню. Остальное — галочками.</p>`,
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
      const v = $("[data-pin]", box).value.trim();
      if (v && !/^\d{4}$/.test(v)) return toast("Код — ровно 4 цифры", true);
      if (v && (/^(\d)\1{3}$/.test(v) || "0123456789".includes(v) || "9876543210".includes(v))) return toast("Слишком простой код (1111, 1234…)", true);
      const r = v ? await sb.from("pins").upsert({ person_id: cur.id, pin: v, failed: 0, locked_until: null, updated_at: new Date().toISOString() }) : await sb.from("pins").delete().eq("person_id", cur.id);
      if (r.error) return toast(r.error.message, true); toast(v ? "Код сохранён" : "Код убран — вход только по почте");
    };
    const savePerms = async (p) => { if (await upd({ permissions: p })) draw(); };
    $$("[data-res]", box).forEach((cb) => (cb.onchange = () => { let p = closePerms(cur.permissions); if (cb.checked) { p[cb.dataset.res][cb.dataset.key] = true; p = closePerms(p); } else uncheck(p, cb.dataset.res, cb.dataset.key); savePerms(p); }));
    const nn = $("[data-none]", box); if (nn) nn.onclick = async () => { if (await confirmBox(`Снять все галочки у «${cur.name}»? Человек увидит только «Моё меню» и свой профиль.`, "Снять")) savePerms({}); };
    const cp = $("[data-copy]", box); if (cp) cp.onchange = async () => { const src = list.find((p) => p.id === cp.value); if (!src) return; if (await confirmBox(`Сделать разделы «${cur.name}» такими же, как у «${src.name}»?`, "Скопировать")) savePerms(closePerms(src.permissions)); else cp.value = ""; };
    const dl = $("[data-del]", box); if (dl) dl.onclick = () => delRec({ table: "people", id: cur.id, what: `«${cur.name}»`, fkHint: "У человека есть задачи, сделки, доли или выплаты — снимите галочку «Работает», чтобы скрыть его из списков.", done: () => { cur = null; reload(); } });
  };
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
      <div class="grid4">${field("Приёмка акта, раб. дней", "acceptance_days", o.acceptance_days || 5, { type: "number" })}${field("Предоплата, раб. дней", "prepay_days", o.prepay_days || 3, { type: "number" })}${field("Срок оплаты счёта, раб. дней", "invoice_due_days", o.invoice_due_days || 3, { type: "number" })}${field("Ключ DaData (API-ключ)", "dadata_key", st.dadata_key, { type: "password", attrs: 'autocomplete="off"', hint: "для «Заполнить по ИНН»: dadata.ru → Профиль → API-ключ" })}</div>
      <button class="btn primary" id="saveop" style="margin-top:10px">Сохранить</button></div>
    <div class="card" id="sh"><div class="sec-t">Доли по умолчанию для новых договоров</div>
      <div class="tw"><table class="t">${(st.shares || []).map((s, i) => `<tr><td>${esc(s.label)}</td><td style="width:120px"><input type="number" step="0.5" data-sh="${i}" value="${s.pct}" aria-label="Доля, %"></td></tr>`).join("")}</table></div>
      <button class="btn primary" id="savesh" style="margin-top:10px">Сохранить доли</button></div>`;
  $("#saveex", box).onclick = () => { const v = formData($("#ex", box)); saveSettings({ executor: { ...e, ...v, short_name: "ИП " + v.full_name } }); };
  $("#saveop", box).onclick = () => { const v = formData($("#op", box)); const key = v.dadata_key; delete v.dadata_key; saveSettings({ options: { ...o, ...v }, dadata_key: key }); };
  $("#savesh", box).onclick = () => { const sh = (st.shares || []).map((s, i) => ({ ...s, pct: Number($(`[data-sh="${i}"]`, box).value) || 0 })); const sum = sh.reduce((a, s) => a + s.pct, 0); if (sum !== 100) return toast(`Сумма долей ${sum}%, нужно 100%`, true); saveSettings({ shares: sh }); };
}
async function saveSettings(patch, msg = "Сохранено") { try { check(await sb.from("settings").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", 1)); await loadRefs(); toast(msg); return true; } catch (err) { toast(err.message, true); return false; } }

/* ---------- Компания: шаблон договора и праздники ---------- */
function docsTab(box, re) {
  const st = S.settings, tpl = (st.templates && st.templates.contract) || CONTRACT_TEMPLATE;
  const hol = st.holidays && Object.keys(st.holidays).length ? st.holidays : DEFAULT_HOLIDAYS;
  box.innerHTML = `<div class="card"><div class="sec-t">Шаблон договора</div>
      <p class="small muted" style="margin-top:0">Разметка: «# » заголовок, «^ » подзаголовок, «= » раздел, «&lt;&gt; слева || справа». Блоки {{intro}}, {{services}}, {{stages}}, {{payment}}, {{requisites}} собираются автоматически. Переменные: {number}, {date_text}, {city}, {total_words}, {tax_text}, {months_work_text}, {support_sentence}, {acceptance_days_text}, {court}. Жирный — **текст**.</p>
      <textarea id="tpl" rows="18" style="font:12.5px/1.45 ui-monospace,Consolas,monospace">${esc(tpl)}</textarea>
      <div class="row" style="margin-top:10px"><button class="btn primary" id="savetpl">Сохранить шаблон</button><button class="btn" id="resettpl">Вернуть исходный</button><span class="small muted">Версия: ${esc((st.templates && st.templates.version) || CONTRACT_TEMPLATE_VERSION)}</span></div></div>
    <div class="card"><div class="sec-t">Праздники (производственный календарь)</div>
      <p class="small muted" style="margin-top:0">Нерабочие дни, кроме суббот и воскресений, по годам. 2027 год — проверьте, когда выйдет постановление о переносах.</p>
      <textarea id="hol" rows="6" style="font:12.5px ui-monospace,Consolas,monospace">${esc(JSON.stringify(hol, null, 1))}</textarea>
      <button class="btn primary" id="savehol" style="margin-top:10px">Сохранить календарь</button></div>`;
  $("#savetpl", box).onclick = () => saveSettings({ templates: { ...(st.templates || {}), contract: $("#tpl", box).value, version: "custom-" + today() } }, "Шаблон сохранён");
  $("#resettpl", box).onclick = async () => { if (await confirmBox("Вернуть исходный текст договора? Ваши правки шаблона пропадут.", "Вернуть")) { await saveSettings({ templates: {} }, "Возвращён исходный шаблон"); re(); } };
  $("#savehol", box).onclick = () => { let j; try { j = JSON.parse($("#hol", box).value); } catch (e) { return toast("Ошибка в формате календаря", true); } saveSettings({ holidays: j }, "Календарь сохранён"); };
}

/* ---------- Рабочие настройки: этапы внедрения ---------- */
function stagesTab(box, re) {
  box.innerHTML = `<div class="card"><div class="row between"><div class="sec-t" style="margin:0">Этапы внедрения</div><button class="btn sm" data-ed>Изменить этапы</button></div>
    <p class="small muted">Колонки доски «Внедрение». Плитку клиента переносят мышкой с этапа на этап; на телефоне — выбором этапа на плитке. Цикл ручной: после последнего этапа плитку можно вернуть на первый.</p>
    <div class="stg-view">${S.implStages.map((s, i) => `<span class="ob-pill" style="--sc:${esc(s.color)}">${i + 1}. ${esc(s.name)}</span>`).join("") || `<span class="muted">Этапов нет</span>`}</div></div>`;
  $("[data-ed]", box).onclick = () => implStagesDialog(re);
}

/* ---------- Рабочие настройки: резервная копия ---------- */
const BACKUP = ["settings", "people", "profiles", "pins", "clients", "contracts", "contract_events", "invoices", "acts", "payments", "payouts", "offers", "packages", "services",
  "pipelines", "stages", "stage_tasks", "deal_fields", "deals", "deal_events", "tasks", "task_notes", "task_templates", "projects", "project_members", "impl_stages", "obj_messages", "obj_money",
  "fin_accounts", "fin_categories", "fin_ops", "fin_budget", "meetings", "busy", "vs_requests", "login_links", "tg_links"];
function backupTab(box) {
  box.innerHTML = `<div class="card"><div class="sec-t">Резервная копия</div>
    <p class="small" style="margin-top:0">Скачивает все данные программы одним файлом (JSON): клиенты, договоры, задачи, внедрения, финансы, чаты. Файлы (PDF, сканы, вложения) в копию не входят — они лежат в закрытом хранилище.</p>
    <div class="note">В файле — личные данные клиентов и сотрудников. Храните его у себя (например, на отдельном диске), никому не пересылайте и не кладите в общие папки.</div>
    <button class="btn primary" data-bk style="margin-top:10px">Скачать копию</button> <span class="small muted" data-bks></span></div>`;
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
