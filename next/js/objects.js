// «Внедрение» — доска этапов (клиенты и договоры) и «Проекты» — внутренние, списком.
// Карточка объекта: График, Задачи, Чат, Финансы, Участники. Что видно — галочки участника (objlib.js; в базе — obj_can).
// Менять объект, этапы и участников может только владелец; участник с галочкой «График: редактировать» — только график.
import { sb, S, check } from "./db.js?v=20.3";
import { esc, rub, d, $, $$, toast, modal, confirmBox, field, formData, busy } from "./ui.js?v=20.3";
import { today, nextWorkday, isWorkday, iso, addDays } from "./calendar.js?v=20.3";
import { isOwnerP } from "./access.js?v=20.3";
import { taskBoard } from "./tasks.js?v=20.3";
import { gprEditor, gprEnd, gprSummary, leaves, planDates, mkS, mkW, syncStageDone } from "./gpr.js?v=20.3";
import { KIND, PERM_GROUPS, PRESETS, closeP, uncheckP, myPerms, objPeople, objUrl, objHref, unreadMap, resetObjMeta } from "./objlib.js?v=20.3";
import { ava, personOf, firstName } from "./people.js?v=20.3";
import { dnd, justDragged } from "./drag.js?v=20.3";
import { chatView } from "./chat.js?v=20.3";
import { delRec } from "./del.js?v=20.3";
import { applyTemplateDialog } from "./settings2.js?v=20.3";

const owner = () => isOwnerP();
const clientLabel = (c) => (c ? `${c.kind === "ИП" ? "ИП" : c.kind || ""} ${c.name}`.trim() : "");
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem("tr_" + k); localStorage.setItem("tr_" + k, v); } catch (e) { return null; } };
const startOf = (p) => p.start_date || nextWorkday(today());
const unreadChanged = () => window.dispatchEvent(new Event("tropos:unread"));
const ownerPeople = () => new Set(S.profiles.filter((x) => x.role === "owner").map((x) => x.person_id));
const sgn = (v) => (v < 0 ? "−" : "") + rub(Math.abs(v));
const firstStage = () => S.implStages[0] || null;
const stageOf = (p) => S.implStages.find((s) => s.id === p.stage_id) || firstStage();

/* ====================== список и доска ====================== */
async function loadList(kind) {
  const [o, m, t, u] = await Promise.all([
    sb.from("projects").select("id,name,kind,status,stage_id,client_id,contract_id,sort,start_date,end_date,done_at,created_at,description,gpr").eq("kind", kind).order("sort").order("created_at"),
    sb.from("project_members").select("project_id,person_id,perms"),
    sb.from("tasks").select("project_id,due_at,status").not("project_id", "is", null).neq("status", "done").limit(5000),
    unreadMap(),
  ]);
  const objs = check(o), cids = [...new Set(objs.map((x) => x.client_id).filter(Boolean))];
  const cl = cids.length ? await sb.from("clients").select("id,kind,name").in("id", cids) : { data: [] };
  return { objs, members: m.error ? [] : m.data, tasks: t.error ? [] : t.data, unread: u, clients: cl.error ? [] : cl.data || [] };
}
function stats(p, L) {
  const ts = L.tasks.filter((t) => t.project_id === p.id), now = new Date();
  const g = myPerms(p.id, L.members).gpr_view ? gprSummary(p.gpr, startOf(p)) : null;
  return { open: ts.length, late: ts.filter((t) => t.due_at && new Date(t.due_at) < now).length, g, unread: L.unread[p.id] || 0, members: L.members.filter((m) => m.project_id === p.id) };
}
const avaRow = (ms, max = 3) => `<span class="ob-av">${ms.slice(0, max).map((m) => ava(m.person_id)).join("")}${ms.length > max ? `<span class="ava ava-s more">+${ms.length - max}</span>` : ""}</span>`;
function badges(s) {
  return `${s.open ? `<span class="ob-n" title="Открытых задач">✓ ${s.open}</span>` : ""}${s.late ? `<span class="ob-n bad" title="Просроченных задач">! ${s.late}</span>` : ""}${s.unread ? `<span class="ob-n un" title="Непрочитанных сообщений">💬 ${s.unread}</span>` : ""}`;
}
const progress = (g) => (g && g.n ? `<div class="ob-prog${g.late ? " late" : ""}" title="Работ выполнено: ${g.done} из ${g.n}${g.late ? `, просрочено ${g.late}` : ""}"><i style="width:${Math.round((g.done / g.n) * 100)}%"></i></div>` : "");

function tileHtml(p, L) {
  const s = stats(p, L), c = L.clients.find((x) => x.id === p.client_id);
  return `<div class="ob-tile${p.status === "done" ? " is-done" : ""}" data-o="${p.id}" tabindex="0" role="link" aria-label="${esc(p.name)}">
    <div class="ob-tt">${esc(p.name)}</div>${c && !p.name.includes(c.name) ? `<div class="ob-cl">${esc(clientLabel(c))}</div>` : ""}
    ${progress(s.g)}
    <div class="ob-f">${badges(s)}<span class="grow"></span>${avaRow(s.members)}</div>
    ${p.kind === "client" && owner() && p.status !== "done" && S.implStages.length > 1 ? `<select class="ob-sel" data-stsel="${p.id}" aria-label="Этап">${S.implStages.map((st) => `<option value="${st.id}"${st.id === (stageOf(p) || {}).id ? " selected" : ""}>${esc(st.name)}</option>`).join("")}</select>` : ""}</div>`;
}
function rowHtml(p, L) {
  const s = stats(p, L), desc = String(p.description || "").split("\n")[0];
  return `<div class="pl-row${p.status === "done" ? " is-done" : ""}" data-o="${p.id}" tabindex="0" role="link" aria-label="${esc(p.name)}">
    ${owner() && p.status !== "done" ? `<span class="pl-grip" title="Перетащите, чтобы поменять порядок" aria-hidden="true">⋮⋮</span>` : ""}
    <div class="pl-main"><b>${esc(p.name)}</b>${desc ? `<small>${esc(desc.slice(0, 140))}</small>` : ""}</div>
    <div class="pl-prog">${progress(s.g)}${s.g && s.g.n ? `<small>${s.g.done}/${s.g.n}${s.g.end ? " · до " + d(s.g.end).slice(0, 5) : ""}</small>` : ""}</div>
    <div class="pl-b">${badges(s)}</div>${avaRow(s.members, 4)}</div>`;
}

/** Раздел «Внедрение» (kind = client) или «Проекты» (kind = dev). */
export async function objectsPage(main, kind) {
  const K = KIND[kind];
  let L = await loadList(kind);
  let arch = pref("arch_" + kind) === "1";
  const coarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  const draw = () => {
    const act = L.objs.filter((p) => p.status !== "done"), done = L.objs.filter((p) => p.status === "done");
    let body;
    if (kind === "client") {
      if (!S.implStages.length) body = `<div class="empty">Этапы внедрения не настроены.${owner() ? ` <button class="btn sm" data-stages>Настроить этапы</button>` : ""}</div>`;
      else body = `<div class="ob-board">${S.implStages.map((st) => { const list = act.filter((p) => (stageOf(p) || {}).id === st.id);
        return `<section class="ob-col" data-st="${st.id}" style="--sc:${esc(st.color)}" aria-label="${esc(st.name)}"><header class="ob-ch"><i aria-hidden="true"></i><b>${esc(st.name)}</b><em>${list.length}</em></header>
          <div class="ob-list">${list.map((p) => tileHtml(p, L)).join("") || `<div class="ob-empty">Пусто</div>`}</div></section>`; }).join("")}</div>`;
    } else body = `<div class="pl-list" data-pl>${act.map((p) => rowHtml(p, L)).join("") || `<div class="empty">Проектов пока нет.${owner() ? " Нажмите «+ Проект»." : ""}</div>`}</div>`;
    main.innerHTML = `<div class="ob-top"><h1>${K.title}</h1><span class="ob-cnt">${act.length}</span><span class="grow"></span>
        ${done.length ? `<label class="chk small"><input type="checkbox" data-arch${arch ? " checked" : ""}> Показать завершённые (${done.length})</label>` : ""}
        ${owner() && kind === "client" ? `<button class="btn sm" data-stages data-pt="1">Этапы…</button>` : ""}
        ${owner() ? `<button class="btn primary sm" data-new data-pt="1">+ ${K.one}</button>` : ""}</div>
      ${!L.objs.length && !owner() ? `<div class="empty">Вас пока не добавили ни в один ${kind === "client" ? "объект внедрения" : "проект"}.</div>` : body}
      ${arch && done.length ? `<div class="ob-arch"><div class="sec-t">Завершённые</div><div class="ob-arch-grid">${done.map((p) => tileHtml(p, L)).join("")}</div></div>` : ""}`;
    bind();
  };
  const open = (p, e) => { if (e && (e.ctrlKey || e.metaKey || e.button === 1)) window.open(objHref(p), "_blank", "noopener"); else location.hash = objUrl(p); };
  const moveStage = async (p, stId) => {
    if ((stageOf(p) || {}).id === stId) return;
    const old = p.stage_id; p.stage_id = stId; draw();
    const r = await sb.from("projects").update({ stage_id: stId }).eq("id", p.id).select("id");
    if (r.error || !r.data || !r.data.length) { p.stage_id = old; draw(); return toast(r.error ? r.error.message : "Нет права менять этап", true); }
    toast(`«${p.name}» → ${(S.implStages.find((s) => s.id === stId) || {}).name}`);
  };
  const bind = () => {
    $$("[data-o]", main).forEach((el) => {
      const p = L.objs.find((x) => x.id === el.dataset.o);
      el.onclick = (e) => { if (justDragged() || e.target.closest("select,button,input")) return; open(p, e); };
      el.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); open(p, e); } };
      el.onkeydown = (e) => { if (e.key === "Enter" && e.target === el) open(p, e); };
    });
    $$("[data-stsel]", main).forEach((s) => { s.onclick = (e) => e.stopPropagation(); s.onchange = () => moveStage(L.objs.find((x) => x.id === s.dataset.stsel), s.value); });
    const ar = $("[data-arch]", main); if (ar) ar.onchange = () => { arch = ar.checked; pref("arch_" + kind, arch ? "1" : "0"); draw(); };
    const nb = $("[data-new]", main); if (nb) nb.onclick = () => objForm({ kind }, (p) => (location.hash = objUrl(p)));
    $$("[data-stages]", main).forEach((b) => (b.onclick = () => implStagesDialog(() => draw())));
    if (!owner()) return;
    const board = $(".ob-board", main);
    if (board && !coarse) dnd(board, { item: ".ob-tile", zone: ".ob-col", scroll: ".ob-list", hscroll: ".ob-board", onDrop: (el, zone) => moveStage(L.objs.find((x) => x.id === el.dataset.o), zone.dataset.st) });
    const pl = $("[data-pl]", main);
    if (pl) dnd(pl, { item: ".pl-row", zone: "[data-pl]", sort: true, canDrag: (el) => !el.classList.contains("is-done"), onDrop: async (el, zone, before) => {
      const act = L.objs.filter((p) => p.status !== "done"), ids = act.map((p) => p.id).filter((id) => id !== el.dataset.o);
      ids.splice(before ? ids.indexOf(before.dataset.o) : ids.length, 0, el.dataset.o);
      const changed = [];
      ids.forEach((id, i) => { const p = L.objs.find((x) => x.id === id); if (p.sort !== i + 1) { p.sort = i + 1; changed.push(p); } });
      if (!changed.length) return;
      L.objs.sort((a, b) => (a.sort || 0) - (b.sort || 0)); draw();
      const res = await Promise.all(changed.map((p) => sb.from("projects").update({ sort: p.sort }).eq("id", p.id)));
      if (res.some((r) => r.error)) { toast("Порядок не сохранился — обновите страницу", true); L = await loadList(kind); draw(); }
    } });
  };
  draw();
}

/* ====================== этапы внедрения ====================== */
export function implStagesDialog(done) {
  let list = S.implStages.map((s) => ({ ...s }));
  modal({
    title: "Этапы внедрения",
    body: `<p class="small muted" style="margin-top:0">Колонки доски «Внедрение» слева направо. Плитки переносят мышкой, на телефоне — выбором этапа на плитке.</p><div class="stg-list" data-sl></div><button class="btn sm" data-add>+ Этап</button>`,
    footer: `<button class="btn" data-close>Отмена</button><button class="btn primary" data-ok>Сохранить</button>`,
    onMount: (el, close) => {
      const draw = () => {
        $("[data-sl]", el).innerHTML = list.map((s, i) => `<div class="stg-row" data-i="${i}"><input type="color" data-c value="${esc(s.color)}" aria-label="Цвет этапа"><input data-n value="${esc(s.name)}" maxlength="60" aria-label="Название этапа">
          <button class="btn sm ghost" data-up${i ? "" : " disabled"} aria-label="Выше">↑</button><button class="btn sm ghost" data-down${i < list.length - 1 ? "" : " disabled"} aria-label="Ниже">↓</button><button class="btn sm ghost danger" data-x${list.length > 1 ? "" : " disabled"} aria-label="Удалить этап">✕</button></div>`).join("");
        $$("[data-i]", el).forEach((row) => {
          const i = +row.dataset.i, s = list[i];
          $("[data-n]", row).oninput = (e) => (s.name = e.target.value);
          $("[data-c]", row).oninput = (e) => (s.color = e.target.value);
          $("[data-up]", row).onclick = () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; draw(); };
          $("[data-down]", row).onclick = () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; draw(); };
          $("[data-x]", row).onclick = () => { list.splice(i, 1); draw(); };
        });
      };
      draw();
      $("[data-add]", el).onclick = () => { list.push({ name: "Новый этап", color: "#d4af37" }); draw(); const ins = $$("[data-n]", el); ins[ins.length - 1].select(); };
      $("[data-ok]", el).onclick = async (e) => {
        if (list.some((s) => !s.name.trim())) return toast("У каждого этапа должно быть название", true);
        const gone = S.implStages.filter((s) => !list.some((x) => x.id === s.id));
        if (gone.length && !(await confirmBox(`Удалить этапы: ${gone.map((s) => "«" + s.name + "»").join(", ")}? Внедрения с них переедут на первый этап.`, "Удалить"))) return;
        busy(e.target, true, "Сохраняю…");
        try {
          for (const [i, s] of list.entries()) {
            const row = { name: s.name.trim().slice(0, 60), color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : "#d4af37", sort: i + 1 };
            if (s.id) check(await sb.from("impl_stages").update(row).eq("id", s.id)); else s.id = check(await sb.from("impl_stages").insert(row).select("id").single()).id;
          }
          for (const g of gone) { await sb.from("projects").update({ stage_id: list[0].id }).eq("stage_id", g.id); check(await sb.from("impl_stages").delete().eq("id", g.id)); }
          const r = await sb.from("impl_stages").select("*").order("sort"); S.implStages = check(r);
          close(); toast("Этапы сохранены"); done && done();
        } catch (err) { toast(err.message, true); busy(e.target, false); }
      };
    },
  });
}

/* ====================== создать / изменить ====================== */
export async function objForm(p0, done) {
  const kind = p0.kind, isNew = !p0.id;
  const [cls, cts] = kind === "client" ? (await Promise.all([sb.from("clients").select("id,kind,name").order("name"), sb.from("contracts").select("id,number,date,client_id,total,services,start_date,plan_end,package_name").order("date", { ascending: false })])).map((r) => (r.error ? [] : r.data)) : [[], []];
  const ow = ownerPeople(), people = S.people.filter((x) => x.active !== false && !ow.has(x.id));
  modal({
    title: isNew ? (kind === "client" ? "Новое внедрение" : "Новый проект") : "Изменить",
    wide: true,
    body: `${field("Название", "name", p0.name || "", { req: true, attrs: 'maxlength="200"' })}
      ${kind === "client" ? `<div class="grid2"><label class="f">Клиент<select name="client_id" data-cl><option value="">— без клиента —</option>${cls.map((c) => `<option value="${c.id}"${c.id === p0.client_id ? " selected" : ""}>${esc(clientLabel(c))}</option>`).join("")}</select></label><label class="f">Договор<select name="contract_id" data-ct></select></label></div>` : ""}
      <div class="grid2">${kind === "client" && S.implStages.length ? `<label class="f">Этап<select name="stage_id">${S.implStages.map((s) => `<option value="${s.id}"${s.id === (p0.stage_id || (firstStage() || {}).id) ? " selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label>` : ""}${field("Начало работ", "start_date", p0.start_date || "", { type: "date" })}</div>
      ${field("Описание", "description", p0.description || "", { rows: 3 })}
      ${isNew && people.length ? `<div class="sec-t">Участники <span class="muted" style="font-weight:400">— набор «Исполнитель», галочки можно поменять во вкладке «Участники»</span></div><div class="pp-pick">${people.map((x) => `<label class="chk"><input type="checkbox" data-mem="${x.id}"> ${ava(x.id)} ${esc(x.name)}</label>`).join("")}</div>` : ""}
      ${isNew && kind === "client" ? `<label class="chk" data-buildw hidden><input type="checkbox" name="build" checked> Собрать график работ из услуг договора</label>` : ""}`,
    footer: `${!isNew ? `<button class="btn danger" data-del>Удалить</button>` : ""}<button class="btn" data-close>Отмена</button><button class="btn primary" data-ok>${isNew ? "Создать" : "Сохранить"}</button>`,
    onMount: (el, close) => {
      const cl = $("[data-cl]", el), ct = $("[data-ct]", el), nm = el.querySelector("[name=name]"), bw = $("[data-buildw]", el);
      const fillCt = () => {
        const list = cts.filter((c) => !cl.value || c.client_id === cl.value);
        ct.innerHTML = `<option value="">— без договора —</option>${list.map((c) => `<option value="${c.id}"${c.id === p0.contract_id ? " selected" : ""}>№ ${esc(c.number)} от ${d(c.date)}${c.package_name ? " · " + esc(c.package_name) : ""}</option>`).join("")}`;
        syncBuild();
      };
      const syncBuild = () => { if (!bw) return; const c = cts.find((x) => x.id === ct.value); bw.hidden = !(c && (c.services || []).length); };
      if (cl) {
        fillCt();
        cl.onchange = () => { fillCt(); if (isNew && !nm.value.trim()) { const c = cls.find((x) => x.id === cl.value); if (c) nm.value = clientLabel(c); } };
        ct.onchange = () => { syncBuild(); const c = cts.find((x) => x.id === ct.value); if (c && !cl.value) { cl.value = c.client_id || ""; fillCt(); ct.value = c.id; syncBuild(); } };
      }
      const del = $("[data-del]", el); if (del) del.onclick = () => { close(); delObj(p0); };
      el.querySelector("[data-ok]").onclick = async (e) => {
        const v = formData(el);
        if (!v.name) return toast("Укажите название", true);
        const row = { name: v.name.slice(0, 200), description: v.description, start_date: v.start_date || null };
        if (kind === "client") Object.assign(row, { client_id: v.client_id || null, contract_id: v.contract_id || null, stage_id: v.stage_id || (firstStage() || {}).id || null });
        busy(e.target, true, "Сохраняю…");
        try {
          let p;
          if (isNew) {
            const mx = await sb.from("projects").select("sort").eq("kind", kind).order("sort", { ascending: false }).limit(1);
            p = check(await sb.from("projects").insert({ ...row, kind, status: "active", sort: ((mx.data && mx.data[0] && mx.data[0].sort) || 0) + 1 }).select().single());
            const mem = $$("[data-mem]", el).filter((c) => c.checked).map((c) => ({ project_id: p.id, person_id: c.dataset.mem, perms: PRESETS.worker.perms }));
            if (mem.length) check(await sb.from("project_members").insert(mem));
            const c = cts.find((x) => x.id === row.contract_id);
            if (v.build && c && (c.services || []).length) await buildSchedule(p, c);
          } else {
            p = check(await sb.from("projects").update(row).eq("id", p0.id).select().single());
          }
          resetObjMeta(); close(); toast(isNew ? "Создано" : "Сохранено"); done && done(p);
        } catch (err) { toast(err.message, true); busy(e.target, false); }
      };
    },
  });
}

async function delObj(p) {
  const [msgs, tks] = await Promise.all([sb.from("obj_messages").select("file_path").eq("project_id", p.id).not("file_path", "is", null), sb.from("tasks").select("id").eq("project_id", p.id)]);
  let files = (msgs.data || []).map((m) => m.file_path);
  const tids = (tks.data || []).map((t) => t.id);
  for (let i = 0; i < tids.length; i += 100) { const n = await sb.from("task_notes").select("file_path").in("task_id", tids.slice(i, i + 100)).not("file_path", "is", null); files = files.concat((n.data || []).map((x) => x.file_path)); }
  await delRec({ table: "projects", id: p.id, what: `${p.kind === "client" ? "внедрение" : "проект"} «${p.name}»`, warn: "Вместе с ним удалятся график, задачи, чат и файлы. Операции в «Финансах» останутся, но без привязки.", files, done: () => { resetObjMeta(); location.hash = `#/${KIND[p.kind].path}`; } });
}

/* ====================== график: сохранение, договор ====================== */
/** Сохранить график. Суммы по строкам — отдельно (obj_money): их видят только те, кому открыты финансы. */
export async function saveGpr(p, gpr, start, money) {
  const amounts = {}, plain = JSON.parse(JSON.stringify(gpr));
  (plain.stages || []).forEach((s) => [s, ...(s.works || [])].forEach((x) => { if (x.amount && x.amount.mode !== "none" && +x.amount.value) amounts[x.id] = x.amount; x.amount = { mode: "none", value: 0 }; }));
  const end = gprEnd(plain, start);
  const r = await sb.from("projects").update({ gpr: plain, start_date: start, end_date: end }).eq("id", p.id).select("id");
  if (r.error) throw new Error(r.error.message);
  if (!r.data || !r.data.length) throw new Error("Нет права менять график");
  if (money) { const m = await sb.from("obj_money").upsert({ project_id: p.id, amounts, updated_at: new Date().toISOString() }); if (m.error) throw new Error(m.error.message); }
  p.gpr = plain; p.start_date = start; p.end_date = end;
}
async function mergeAmounts(pid, gpr) {
  const r = await sb.from("obj_money").select("amounts").eq("project_id", pid).maybeSingle();
  const a = (r.data && r.data.amounts) || {};
  gpr.stages.forEach((s) => [s, ...s.works].forEach((x) => { if (a[x.id]) x.amount = a[x.id]; }));
}

/** Внедрение из договора (кнопка в карточке договора): график из услуг. */
export async function projectFromContract(c, client) {
  const ex = check(await sb.from("projects").select("id,kind").eq("contract_id", c.id));
  if (ex.length) return ex[0];
  const name = `${clientLabel(client)} — ${c.package_name || "внедрение"}`;
  const mx = await sb.from("projects").select("sort").eq("kind", "client").order("sort", { ascending: false }).limit(1);
  const p = check(await sb.from("projects").insert({ kind: "client", name, client_id: client.id, contract_id: c.id, status: "active", stage_id: (firstStage() || {}).id || null, start_date: c.start_date || null, end_date: c.plan_end || null, sort: ((mx.data && mx.data[0] && mx.data[0].sort) || 0) + 1 }).select().single());
  await buildSchedule(p, c);
  resetObjMeta();
  return p;
}

/** График из услуг договора: этапы = категории услуг, работы = услуги, подряд; дальше правится мышкой. */
export async function buildSchedule(p, c) {
  let start = c.start_date || p.start_date || nextWorkday(today());
  if (!isWorkday(start)) start = nextWorkday(start);
  const stages = [];
  for (const s of c.services || []) {
    const cat = S.services.find((x) => x.id === s.service_id) || S.services.find((x) => x.name === s.name);
    const days = Math.max(1, Number(s.days) || (cat && cat.days) || 5);
    const group = (cat && cat.category) || s.category || "Работы";
    let st = stages.find((x) => x.title === group); if (!st) stages.push((st = mkS(group, [])));
    st.works.push(mkW(s.name, days));
  }
  await saveGpr(p, { stages, scale: "day" }, start, false);
  return stages.reduce((a, x) => a + x.works.length, 0);
}

/** Работы с ответственным → задачи (одна на работу, срок — конец работы по плану). */
async function makeTasks(p, gpr, start) {
  const have = check(await sb.from("tasks").select("gpr_id").eq("project_id", p.id).not("gpr_id", "is", null));
  const got = new Set(have.map((t) => t.gpr_id)), PD = planDates(gpr, start), soon = addDays(today(), 1);
  const rows = leaves(gpr).filter((l) => l.x.who && !l.x.done && !got.has(l.x.id)).map((l) => ({
    project_id: p.id, title: (l.x.title || "Работа").slice(0, 300), assignee: l.x.who, stage_name: l.solo ? "" : l.stage.title || "", auto: true, gpr_id: l.x.id,
    due_at: new Date(`${PD[l.x.id].e}T18:00:00`).toISOString(), important: true, urgent: PD[l.x.id].e <= soon, priority: "high",
    description: "Работа из графика. Когда закончите — отметьте задачу выполненной: в графике работа тоже станет выполненной.",
  }));
  if (rows.length) check(await sb.from("tasks").insert(rows));
  return rows.length;
}
/** Выполненные задачи по работам графика отмечают работы выполненными. */
async function syncFromTasks(p, gpr, start, money) {
  const r = await sb.from("tasks").select("gpr_id,status").eq("project_id", p.id).not("gpr_id", "is", null);
  if (r.error || !r.data.length) return;
  const L = leaves(gpr); let ch = false;
  r.data.forEach((t) => { const l = L.find((q) => q.x.id === t.gpr_id); if (l && t.status === "done" && !l.x.done) { l.x.done = true; ch = true; } });
  if (ch) { syncStageDone(gpr); try { await saveGpr(p, gpr, start, money); } catch (e) { console.warn(e); } }
}

/* ====================== карточка объекта ====================== */
export async function objectPage(main, kind, id, tab) {
  const r = await sb.from("projects").select("*").eq("id", id).maybeSingle();
  if (r.error) throw new Error(r.error.message);
  const p = r.data;
  if (!p) { main.innerHTML = `<a href="#/${KIND[kind].path}" class="small">← ${KIND[kind].title}</a><div class="empty" style="margin-top:12px">Объект не найден или у вас нет к нему доступа.</div>`; return; }
  if (p.kind !== kind) return location.replace(objUrl(p) + (tab ? "/" + tab : ""));
  const K = KIND[p.kind];
  const [mr, cl, ct, un] = await Promise.all([
    sb.from("project_members").select("*").eq("project_id", id).order("created_at"),
    p.client_id ? sb.from("clients").select("id,kind,name").eq("id", p.client_id).maybeSingle() : { data: null },
    p.contract_id ? sb.from("contracts").select("id,number,date,total,services,start_date,plan_end,package_name").eq("id", p.contract_id).maybeSingle() : { data: null },
    unreadMap(),
  ]);
  const members = mr.error ? [] : mr.data, client = cl.error ? null : cl.data, contract = ct.error ? null : ct.data;
  const perms = myPerms(id, members);
  const TABS = [perms.gpr_view && ["gpr", "График"], (perms.tasks_own || perms.tasks_all) && ["tasks", "Задачи"], perms.chat_read && ["chat", "Чат", un[id] || 0], perms.fin_view && ["fin", "Финансы"], ["people", "Участники", members.length]].filter(Boolean);
  if (!TABS.some((t) => t[0] === tab)) tab = TABS[0][0];
  const st = p.kind === "client" ? stageOf(p) : null, done = p.status === "done";
  main.innerHTML = `<div class="ob-head">
      <a href="#/${K.path}" class="small ob-back">← ${K.title}</a>
      <div class="ob-hrow"><div class="grow" style="min-width:0"><h1 class="ob-h1">${esc(p.name)}</h1>
        <div class="ob-sub">${st ? (owner() && !done && S.implStages.length > 1 ? `<select class="ob-stage" data-stage style="--sc:${esc(st.color)}" aria-label="Этап">${S.implStages.map((s) => `<option value="${s.id}"${s.id === st.id ? " selected" : ""}>${esc(s.name)}</option>`).join("")}</select>` : `<span class="ob-pill" style="--sc:${esc(st.color)}">${esc(st.name)}</span>`) : ""}
          ${done ? `<span class="st good">${p.kind === "client" ? "договор выполнен" : "завершён"}${p.done_at ? " " + d(iso(new Date(p.done_at))) : ""}</span>` : ""}
          ${client ? `<a href="#/clients/${client.id}">${esc(clientLabel(client))}</a>` : ""}${contract ? `<a href="#/contracts/${contract.id}">договор № ${esc(contract.number)}</a>` : ""}
          ${p.start_date ? `<span class="muted">${d(p.start_date)}${p.end_date ? " — " + d(p.end_date) : ""}</span>` : ""}</div></div>
        ${owner() ? `<div class="ob-act"><button class="btn sm${done ? "" : " primary"}" data-fin data-pt="1">${done ? "Вернуть в работу" : p.kind === "client" ? "Договор выполнен" : "Завершить проект"}</button><button class="btn sm" data-edit data-pt="1">Изменить</button></div>` : ""}</div>
      ${p.description ? `<div class="ob-desc" data-desc title="Нажмите, чтобы развернуть">${esc(p.description)}</div>` : ""}
      <nav class="tabs ob-tabs">${TABS.map(([k, l, n]) => `<a href="#/${K.path}/${id}/${k}" class="${tab === k ? "on" : ""}"${tab === k ? ' aria-current="page"' : ""}>${l}${n ? ` <em class="tab-n${k === "chat" ? " un" : ""}" data-tn="${k}">${n}</em>` : ""}</a>`).join("")}</nav></div>
    <div id="obb" class="ob-body ob-${tab}"></div>`;
  const re = () => objectPage(main, kind, id, tab);
  const sg = $("[data-stage]", main);
  if (sg) sg.onchange = async () => { const r2 = await sb.from("projects").update({ stage_id: sg.value }).eq("id", id).select("id"); if (r2.error || !r2.data.length) return toast(r2.error ? r2.error.message : "Нет права", true); p.stage_id = sg.value; sg.style.setProperty("--sc", stageOf(p).color); toast("Этап: " + stageOf(p).name); };
  const fb = $("[data-fin]", main);
  if (fb) fb.onclick = async () => {
    if (!done && !(await confirmBox(p.kind === "client" ? `Отметить договор выполненным? «${p.name}» уйдёт в завершённые (их можно показать галочкой на доске).` : `Завершить проект «${p.name}»?`, done ? "Вернуть" : "Да"))) return;
    const r2 = await sb.from("projects").update(done ? { status: "active", done_at: null } : { status: "done", done_at: new Date().toISOString() }).eq("id", id).select("id");
    if (r2.error) return toast(r2.error.message, true);
    resetObjMeta(); toast(done ? "Снова в работе" : p.kind === "client" ? "Договор выполнен" : "Проект завершён"); re();
  };
  const eb = $("[data-edit]", main); if (eb) eb.onclick = () => objForm(p, () => re());
  const ds = $("[data-desc]", main); if (ds) ds.onclick = () => ds.classList.toggle("open");
  const box = $("#obb", main);
  if (tab === "gpr") return gprTab(box, p, contract, perms, members);
  if (tab === "tasks") {
    const tp = S.ttpls.find((t) => t.id === p.template_id);
    box.innerHTML = `${owner() || perms.tasks_create ? `<div class="ob-tbar small muted">${tp ? `Шаблон задач: <b>${esc(tp.name)}</b>` : ""}<span class="grow"></span>${owner() && S.ttpls.length ? `<button class="btn sm" data-tpl data-pt="1">Задачи из шаблона…</button>` : ""}</div>` : ""}<div data-tb></div>`;
    const tb = $("[data-tpl]", box); if (tb) tb.onclick = () => applyTemplateDialog(p, re, members);
    return taskBoard($("[data-tb]", box), { projectId: id, members });
  }
  if (tab === "chat") return chatView(box, p, perms, () => { const em = $('[data-tn="chat"]', main); if (em) em.remove(); unreadChanged(); });
  if (tab === "fin") return finTab(box, p, perms, contract);
  return peopleTab(box, p, members, perms, re);
}

/* ---------- График ---------- */
async function gprTab(box, p, contract, perms, members) {
  const edit = !!perms.gpr_edit;
  const money = !!perms.fin_view && (!edit || owner() || !!perms.fin_add); // редактор без права вносить финансы сумм не видит
  const gpr = p.gpr && p.gpr.stages ? JSON.parse(JSON.stringify(p.gpr)) : { stages: [] };
  gpr.stages.forEach((s) => (s.works = s.works || []));
  if (money) await mergeAmounts(p.id, gpr);
  const start = startOf(p);
  if (edit) await syncFromTasks(p, gpr, start, money);
  const people = objPeople(p.id, members).map((x) => ({ id: x.id, name: x.name }));
  box.innerHTML = `<div data-ed></div>`;
  const extra = `${owner() && contract && (contract.services || []).length ? `<button class="btn sm" data-fromc data-pt="1">Собрать из услуг договора</button>` : ""}${edit && perms.tasks_create ? `<button class="btn sm" data-mk data-pt="1" title="Каждой работе с ответственным — задача со сроком по плану">Задачи по графику</button>` : ""}`;
  const ed = gprEditor($("[data-ed]", box), {
    gpr, start, total: contract ? contract.total : 0, people, readOnly: !edit, money, extraButtons: extra,
    onSave: async (g) => { try { await saveGpr(p, g, start, money); } catch (e) { toast("График не сохранён: " + e.message, true); } },
    onStart: async (ns, g) => { const s2 = isWorkday(ns) ? ns : nextWorkday(ns); try { ed.cancel(); await saveGpr(p, g, s2, money); toast("Начало работ: " + d(s2)); gprTab(box, p, contract, perms, members); } catch (e) { toast(e.message, true); } },
    onDone: (x, on) => { sb.from("tasks").update({ status: on ? "done" : "todo", done_at: on ? new Date().toISOString() : null }).eq("project_id", p.id).eq("gpr_id", x.id).then(() => {}); },
  });
  const fc = $("[data-fromc]", box);
  if (fc) fc.onclick = async () => { if (gpr.stages.length && !(await confirmBox("Собрать график заново из услуг договора? Текущий график заменится.", "Собрать"))) return; ed.cancel(); const n = await buildSchedule(p, contract); toast(`Работ в графике: ${n}`); gprTab(box, p, contract, perms, members); };
  const mk = $("[data-mk]", box);
  if (mk) mk.onclick = async () => { busy(mk, true, "Ставлю…"); try { await ed.flush(); const n = await makeTasks(p, p.gpr, startOf(p)); toast(n ? `Поставлено задач: ${n}` : "Новых задач нет: у работ с ответственным задачи уже есть"); } catch (e) { toast(e.message, true); } busy(mk, false); };
}

/* ---------- Финансы: план и факт ---------- */
async function finTab(box, p, perms, contract) {
  const [ops, cats, accs] = await Promise.all([
    sb.from("fin_ops").select("*").eq("project_id", p.id).order("date", { ascending: false }).limit(2000),
    sb.from("fin_categories").select("id,name,type,active").order("sort"),
    owner() ? sb.from("fin_accounts").select("id,name,active").order("sort") : { data: [] },
  ]);
  const rows = check(ops), C = cats.error ? [] : cats.data, A = accs.data || [];
  let flt = pref("finflt") || "all";
  const sum = (type, planned) => rows.filter((r) => r.type === type && !!r.planned === planned).reduce((a, r) => a + Number(r.amount), 0);
  const draw = () => {
    const fi = sum("in", false), fo = sum("out", false), pi = sum("in", true), po = sum("out", true);
    const list = rows.filter((r) => flt === "all" || (flt === "plan") === !!r.planned);
    const catName = (id) => (C.find((c) => c.id === id) || {}).name || "Без статьи";
    box.innerHTML = `<div class="fin-k">
        <div class="card kpi"><div class="small muted">Приход</div><div class="v pos">${rub(fi)}</div><div class="s">${pi ? "ещё ожидается " + rub(pi) : "плановых нет"}</div></div>
        <div class="card kpi"><div class="small muted">Расход</div><div class="v neg">${rub(fo)}</div><div class="s">${po ? "ещё в плане " + rub(po) : "плановых нет"}</div></div>
        <div class="card kpi"><div class="small muted">Итог сейчас</div><div class="v">${sgn(fi - fo)}</div><div class="s">приход минус расход</div></div>
        <div class="card kpi"><div class="small muted">Итог с планом</div><div class="v">${sgn(fi + pi - fo - po)}</div><div class="s">${contract && contract.total ? "по договору " + rub(contract.total) : "если всё пройдёт по плану"}</div></div></div>
      <div class="row fin-bar"><div class="seg sm" role="group" aria-label="Какие операции">${[["all", "Все"], ["fact", "Факт"], ["plan", "План"]].map(([k, l]) => `<button data-f="${k}" data-pt="1" aria-pressed="${flt === k}">${l}</button>`).join("")}</div><span class="grow"></span>${perms.fin_add ? `<button class="btn primary sm" data-new data-pt="1">+ Операция</button>` : ""}</div>
      <div class="card flush">${list.length ? `<div class="tw"><table class="t fin-t"><tr><th>Дата</th><th>Операция</th><th>Статья</th><th>Комментарий</th><th class="n">Сумма</th></tr>${list.map((r) => `<tr class="${perms.fin_add || owner() ? "click" : ""}" data-op="${r.id}"><td class="nowrap">${d(r.date)}</td><td>${r.type === "in" ? `<span class="st good">приход</span>` : r.type === "out" ? `<span class="st bad">расход</span>` : `<span class="st">перевод</span>`}${r.planned ? ` <span class="st warn">план</span>` : ""}</td><td>${esc(catName(r.category_id))}</td><td class="small">${esc(r.comment)}</td><td class="n nowrap ${r.type === "in" ? "pos" : "neg"}">${rub(r.amount)}</td></tr>`).join("")}</table></div>` : `<div class="empty" style="border:0">${rows.length ? "Таких операций нет" : "Операций пока нет." + (perms.fin_add ? " Внесите плановые платежи и фактические расходы — здесь сразу будет видно, сходится ли." : "")}</div>`}</div>
      <p class="small muted">Операции объекта видны и в разделе «Финансы» (у тех, кому он открыт). Оплаты клиента по договору появляются здесь сами.</p>`;
    $$("[data-f]", box).forEach((b) => (b.onclick = () => { flt = b.dataset.f; pref("finflt", flt); draw(); }));
    const nb = $("[data-new]", box); if (nb) nb.onclick = () => opForm({ type: "out", date: today(), planned: false }, p, C, A, perms, () => finTab(box, p, perms, contract));
    $$("[data-op]", box).forEach((tr) => (tr.onclick = () => { if (!(perms.fin_add || owner())) return; opForm(rows.find((r) => r.id === tr.dataset.op), p, C, A, perms, () => finTab(box, p, perms, contract)); }));
  };
  draw();
}
function opForm(o, p, C, A, perms, done) {
  const synced = !!(o.payment_id || o.payout_id || o.type === "transfer");
  const canEdit = !!perms.fin_add && !synced;
  const catOpts = (type) => [["", "Без статьи"], ...C.filter((c) => c.type === type && (c.active !== false || c.id === o.category_id)).map((c) => [c.id, c.name])];
  modal({
    title: o.id ? `${o.type === "in" ? "Приход" : o.type === "out" ? "Расход" : "Перевод"}${o.planned ? " (план)" : ""}` : "Новая операция",
    body: `${synced ? `<div class="note info">Операция создана автоматически (оплата по договору, выплата или перевод). Меняется в разделе «Финансы».</div>` : ""}
      <div class="grid3">${field("Операция", "type", o.type || "out", { options: [["in", "Приход"], ["out", "Расход"]], attrs: canEdit ? "" : "disabled" })}${field("Дата", "date", o.date || today(), { type: "date", attrs: canEdit ? "" : "disabled" })}${field("Сумма, ₽", "amount", o.amount, { type: "number", attrs: `min="0" step="0.01"${canEdit ? "" : " disabled"}` })}</div>
      <div class="grid2"><div data-cat>${field("Статья", "category_id", o.category_id || "", { options: catOpts(o.type === "in" ? "in" : "out"), attrs: canEdit ? "" : "disabled" })}</div>${A.length ? field("Счёт", "account_id", o.account_id || "", { options: [["", "— основной —"], ...A.filter((a) => a.active !== false || a.id === o.account_id).map((a) => [a.id, a.name])], attrs: canEdit ? "" : "disabled" }) : ""}</div>
      ${field("Комментарий", "comment", o.comment || "", { attrs: `maxlength="500"${canEdit ? "" : " disabled"}` })}
      <label class="chk"><input type="checkbox" name="planned"${o.planned ? " checked" : ""}${canEdit ? "" : " disabled"}> План — платёж ещё не прошёл</label>`,
    footer: canEdit ? `${o.id && perms.fin_del ? `<button class="btn danger" data-del>Удалить</button>` : ""}${o.id && o.planned ? `<button class="btn" data-run>Провести сегодня</button>` : ""}<button class="btn" data-close>Отмена</button><button class="btn primary" data-ok>Сохранить</button>` : `<button class="btn" data-close>Закрыть</button>`,
    onMount: (el, close) => {
      if (!canEdit) return;
      const ty = el.querySelector("[name=type]");
      ty.onchange = () => ($("[data-cat]", el).innerHTML = field("Статья", "category_id", "", { options: catOpts(ty.value) }));
      const write = async (row) => {
        const r = o.id ? await sb.from("fin_ops").update(row).eq("id", o.id).select("id") : await sb.from("fin_ops").insert({ ...row, project_id: p.id, contract_id: p.contract_id || null }).select("id");
        if (r.error) return toast(/policy|security/i.test(r.error.message) ? "Нет права на эту операцию" : r.error.message, true);
        if (!r.data || !r.data.length) return toast("Нет права менять эту операцию", true);
        close(); toast("Сохранено"); done();
      };
      el.querySelector("[data-ok]").onclick = () => {
        const v = formData(el);
        if (!(v.amount > 0)) return toast("Укажите сумму", true);
        const row = { type: v.type === "in" ? "in" : "out", date: v.date || today(), amount: Math.round(v.amount * 100) / 100, category_id: v.category_id || null, comment: v.comment, planned: !!v.planned };
        if (A.length && v.account_id) row.account_id = v.account_id;
        write(row);
      };
      const run = $("[data-run]", el); if (run) run.onclick = () => write({ planned: false, date: today() });
      const del = $("[data-del]", el);
      if (del) del.onclick = async () => { if (!(await confirmBox("Удалить операцию? Вернуть будет нельзя.", "Удалить"))) return; const r = await sb.from("fin_ops").delete().eq("id", o.id).select("id"); if (r.error || !r.data.length) return toast(r.error ? r.error.message : "Нет права удалить", true); close(); toast("Удалено"); done(); };
    },
  });
}

/* ---------- Участники и их галочки ---------- */
const sameP = (a, b) => { const ka = Object.keys(a).filter((k) => a[k]).sort().join(), kb = Object.keys(b).filter((k) => b[k]).sort().join(); return ka === kb; };
const presetName = (pm) => { const c = closeP(pm), k = Object.values(PRESETS).find((v) => sameP(closeP(v.perms), c)); return k ? k.name : Object.keys(c).length ? "Свой набор" : "Ничего не открыто"; };
function peopleTab(box, p, members, perms, re) {
  const own = owner(), me = S.profile.person_id;
  const nameOf = (id) => (personOf(id) || {}).name || "Бывший сотрудник";
  const ow = ownerPeople(), used = new Set(members.map((m) => m.person_id));
  const free = S.people.filter((x) => x.active !== false && !used.has(x.id) && !ow.has(x.id));
  const none = !perms.gpr_view && !perms.tasks_own && !perms.chat_read && !perms.fin_view;
  const card = (m) => {
    const c = closeP(m.perms), showPerms = own || m.person_id === me;
    return `<div class="pmc" data-mp="${m.person_id}"><div class="pmc-h">${ava(m.person_id, "m")}<div class="grow" style="min-width:0"><b>${esc(nameOf(m.person_id))}</b><small>${presetName(m.perms)}</small></div>
      ${own ? `<select data-preset aria-label="Набор доступов"><option value="">Набор…</option>${Object.entries(PRESETS).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join("")}</select>
        ${members.length > 1 ? `<select data-copy aria-label="Скопировать доступы"><option value="">Скопировать от…</option>${members.filter((x) => x.person_id !== m.person_id).map((x) => `<option value="${x.person_id}">${esc(nameOf(x.person_id))}</option>`).join("")}</select>` : ""}
        <button class="btn sm ghost danger" data-rm data-pt="1">Убрать</button>` : ""}</div>
      ${showPerms ? `<div class="pmc-g">${PERM_GROUPS.map(([, title, keys]) => `<fieldset><legend>${title}</legend>${keys.map(([k, l]) => `<label class="chk"><input type="checkbox" data-k="${k}"${c[k] ? " checked" : ""}${own ? "" : " disabled"}> ${l}</label>`).join("")}</fieldset>`).join("")}</div>` : ""}</div>`;
  };
  box.innerHTML = `${none && !own ? `<div class="note">Вам пока не открыт ни один подраздел этого объекта. Если нужен доступ — напишите Левону.</div>` : ""}
    <p class="small muted" style="margin-top:0">${own ? "Участник видит объект у себя в списке, даже если все галочки сняты. Галочки — что ему открыто внутри; сохраняются сразу. Владелец видит всё." : "Кто работает над этим объектом. Доступы меняет владелец."}</p>
    <div class="pm-list">${members.map(card).join("") || `<div class="empty">Участников пока нет</div>`}</div>
    ${own ? (free.length ? `<div class="pm-add"><select data-np aria-label="Сотрудник">${free.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select><select data-npre aria-label="Набор доступов">${Object.entries(PRESETS).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join("")}</select><button class="btn primary sm" data-add data-pt="1">+ Добавить участника</button></div>` : `<p class="small muted">Все сотрудники уже участвуют. Новых людей добавляют в «Настройки → Люди».</p>`) : ""}`;
  if (!own) return;
  const save = async (pid, np) => {
    const r = await sb.from("project_members").update({ perms: closeP(np) }).eq("project_id", p.id).eq("person_id", pid).select().single();
    if (r.error) { toast(r.error.message, true); return peopleTab(box, p, members, perms, re); }
    members.find((x) => x.person_id === pid).perms = r.data.perms; resetObjMeta();
    peopleTab(box, p, members, perms, re); toast("Сохранено");
  };
  $$("[data-mp]", box).forEach((cardEl) => {
    const pid = cardEl.dataset.mp, m = members.find((x) => x.person_id === pid);
    $$("[data-k]", cardEl).forEach((cb) => (cb.onchange = () => save(pid, cb.checked ? closeP({ ...closeP(m.perms), [cb.dataset.k]: true }) : uncheckP(m.perms, cb.dataset.k))));
    const pr = $("[data-preset]", cardEl); if (pr) pr.onchange = () => { if (pr.value) save(pid, PRESETS[pr.value].perms); };
    const cp = $("[data-copy]", cardEl);
    if (cp) cp.onchange = async () => { const src = members.find((x) => x.person_id === cp.value); if (!src) return; if (await confirmBox(`Сделать доступы «${nameOf(pid)}» такими же, как у «${nameOf(src.person_id)}»?`, "Скопировать")) save(pid, src.perms); else cp.value = ""; };
    const rm = $("[data-rm]", cardEl);
    if (rm) rm.onclick = async () => { if (!(await confirmBox(`Убрать ${nameOf(pid)} из участников? Объект пропадёт у него из списка.`, "Убрать"))) return; const r = await sb.from("project_members").delete().eq("project_id", p.id).eq("person_id", pid); if (r.error) return toast(r.error.message, true); resetObjMeta(); re(); };
  });
  const add = $("[data-add]", box);
  if (add) add.onclick = async () => { const r = await sb.from("project_members").insert({ project_id: p.id, person_id: $("[data-np]", box).value, perms: PRESETS[$("[data-npre]", box).value].perms }); if (r.error) return toast(r.error.message, true); resetObjMeta(); toast("Участник добавлен"); re(); };
}
