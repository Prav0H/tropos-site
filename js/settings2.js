// Настройки → Рабочие настройки → Шаблоны задач, и постановка задач из шаблона во внедрение или проект.
// v23: шаблон — шаги по очереди, задачи внутри шага — одновременно. Шаги (вместе с задачами) и задачи перетаскиваются за ⋮⋮,
// номеров вручную нет. Задачи ставятся по шагам: первый — сразу, следующий ставит сама база, когда выполнены все задачи
// текущего шага — из программы или из бота (sql/20_v23.sql: apply_task_template, task_runs, триггер tasks_run_advance).
// Срок задачи = день постановки + её рабочие дни. Ответственный по умолчанию — владелец.
import { sb, S, check, loadRefs } from "./db.js?v=42";
import { esc, $, $$, toast, modal, confirmBox, field, busy, plural } from "./ui.js?v=42";
import { isOwnerP } from "./access.js?v=42";
import { resetObjMeta } from "./objlib.js?v=42";
import { dnd } from "./drag.js?v=42";

const nid = (p = "t") => p + Math.random().toString(36).slice(2, 9);
const activePeople = () => S.people.filter((x) => x.active !== false).sort((a, b) => a.name.localeCompare(b.name, "ru"));
const ownerPerson = () => (S.profiles.filter((x) => x.role === "owner" && x.person_id).sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at)))[0] || {}).person_id || null;
const personOk = (id) => !!id && S.people.some((x) => x.id === id && x.active !== false);
const stepsOf = (t) => (t && Array.isArray(t.steps) ? t.steps : []);
const count = (t) => stepsOf(t).reduce((a, s) => a + (s.tasks || []).length, 0);
const nSteps = (n) => `${n} ${plural(n, ["шаг", "шага", "шагов"])}`;
const nTasks = (n) => `${n} ${plural(n, ["задача", "задачи", "задач"])}`;

/* ================= список шаблонов ================= */
export async function templatesSettings(root, main, openId) {
  await loadRefs();
  const owner = isOwnerP();
  const used = check(await sb.from("projects").select("template_id").not("template_id", "is", null)).reduce((m, p) => { m[p.template_id] = (m[p.template_id] || 0) + 1; return m; }, {});
  if (openId) { const t = S.ttpls.find((x) => x.id === openId); if (t) return templateEditor(root, main, t); }
  root.innerHTML = `${owner ? `<div class="row" style="margin-bottom:12px"><button class="btn primary" id="nt">+ Шаблон</button></div>` : ""}
    ${S.ttpls.length ? `<div class="pj-grid">${S.ttpls.map((t) => `<a class="pj" href="javascript:void 0" data-t="${t.id}" style="--pc:var(--gold)"><div class="pj-head"><h3>${esc(t.name)}</h3></div>
      <div class="pj-meta"><span>${nSteps(stepsOf(t).length)}</span><span>· ${nTasks(count(t))}</span>${used[t.id] ? `<span>· применён ${used[t.id]} раз</span>` : ""}</div>
      ${t.description ? `<div class="pj-desc">${esc(t.description)}</div>` : ""}</a>`).join("")}</div>` : `<div class="empty">Шаблонов нет</div>`}`;
  $$("[data-t]", root).forEach((a) => (a.onclick = () => templateEditor(root, main, S.ttpls.find((x) => x.id === a.dataset.t))));
  const nt = $("#nt", root);
  if (nt) nt.onclick = async () => {
    const r = await sb.from("task_templates").insert({ name: "Новый шаблон", description: "", steps: [{ id: nid("s"), name: "", optional: false, tasks: [] }], stages: [], sort: S.ttpls.length + 1 }).select().single();
    if (r.error) return toast(r.error.message, true);
    await loadRefs(); templateEditor(root, main, S.ttpls.find((x) => x.id === r.data.id) || r.data);
  };
}

/* ================= редактор шаблона ================= */
function templateEditor(root, main, src) {
  const T = JSON.parse(JSON.stringify(src));
  T.steps = stepsOf(T).map((s) => ({ id: s.id || nid("s"), name: s.name || "", optional: !!s.optional, tasks: (s.tasks || []).map((k) => ({ ...k, id: k.id || nid() })) }));
  const owner = isOwnerP(), dis = owner ? "" : " disabled", me0 = ownerPerson();
  let dirty = false;
  const who = (k) => (personOk(k.person_id) ? k.person_id : me0);
  const whoOpts = (v) => activePeople().map((x) => `<option value="${x.id}"${x.id === v ? " selected" : ""}>${esc(x.name)}</option>`).join("");
  const detTxt = (k) => [k.description ? "описание" : "", (k.checklist || []).length ? `чек-лист ${(k.checklist || []).length}` : ""].filter(Boolean).join(" · ") || "описание и чек-лист";
  const taskRow = (k, ti) => `<div class="tpt" data-ti="${ti}">
      ${owner ? `<span class="dh" title="Перетащите задачу" aria-hidden="true">⋮⋮</span>` : `<span></span>`}
      <div class="tpt-main"><input data-tf="title" value="${esc(k.title || "")}" placeholder="Задача" aria-label="Задача"${dis}>
        <details class="tpt-det"><summary>${esc(detTxt(k))}</summary><div class="tt-more"><textarea data-tf="description" rows="2" placeholder="Описание" aria-label="Описание"${dis}>${esc(k.description || "")}</textarea><textarea data-tf="checklist" rows="2" placeholder="Чек-лист: пункт на строку" aria-label="Чек-лист"${dis}>${esc((k.checklist || []).join("\n"))}</textarea></div>
          ${k.result ? `<div class="small muted" style="margin-top:4px">Результат: ${esc(k.result)}</div>` : ""}</details></div>
      <label class="tpt-days" title="Срок: рабочих дней с момента, когда задача поставлена. Пусто — без срока"><input type="number" min="0" max="365" data-tf="days" value="${k.days ?? ""}" placeholder="—" aria-label="Срок, рабочих дней"${dis}><span>дн.</span></label>
      <select data-tf="person_id" title="Ответственный" aria-label="Ответственный"${dis}>${whoOpts(who(k))}</select>
      ${owner ? `<button class="x" data-tdel title="Удалить задачу" aria-label="Удалить задачу">🗑</button>` : `<span></span>`}</div>`;
  const stepHtml = (s, si) => `<div class="ts" data-si="${si}">
      <div class="ts-h">${owner ? `<span class="dh" title="Перетащите шаг вместе с задачами" aria-hidden="true">⋮⋮</span>` : ""}<b class="ts-n">Шаг ${si + 1}</b>
        <input class="nm" data-sf="name" value="${esc(s.name)}" placeholder="Название шага" aria-label="Название шага"${dis}>
        <label class="chk small"><input type="checkbox" data-sf="optional"${s.optional ? " checked" : ""}${dis}> можно пропустить</label>
        ${owner ? `<button class="x" data-sdel title="Удалить шаг" aria-label="Удалить шаг">🗑</button>` : ""}</div>
      <div class="ts-tl" data-tl>${s.tasks.map(taskRow).join("")}</div>
      ${owner ? `<div class="ts-f"><button class="btn sm ghost" data-tadd>+ Задача</button></div>` : ""}</div>`;
  const draw = () => {
    root.innerHTML = `<a href="javascript:void 0" class="small" id="back">← Шаблоны задач</a>
      <div class="tpl-top"><div class="grow" style="min-width:240px"><input id="tn" class="tpl-name" value="${esc(T.name)}" aria-label="Название шаблона"${dis}>
        <input id="td" class="tpl-desc" value="${esc(T.description || "")}" placeholder="Описание шаблона" aria-label="Описание шаблона"${dis}></div>
        ${owner ? `<div class="row"><button class="btn primary" id="sv">Сохранить${dirty ? " •" : ""}</button><button class="btn" id="cp">Копировать</button><button class="btn danger" id="dl">Удалить</button></div>` : ""}</div>
      <div class="ts-list" data-steps>${T.steps.map(stepHtml).join("")}</div>
      ${owner ? `<button class="btn" id="sadd">+ Шаг</button>` : ""}`;
    bind();
  };
  const mark = () => { if (dirty) return; dirty = true; const b = $("#sv", root); if (b) b.textContent = "Сохранить •"; };
  const bind = () => {
    $("#back", root).onclick = async () => { if (dirty && !(await confirmBox("Есть несохранённые изменения. Выйти без сохранения?", "Выйти"))) return; templatesSettings(root, main); };
    if (!owner) return;
    $("#tn", root).oninput = (e) => { T.name = e.target.value; mark(); };
    $("#td", root).oninput = (e) => { T.description = e.target.value; mark(); };
    $$("[data-si]", root).forEach((box) => {
      const si = +box.dataset.si, s = T.steps[si];
      $$("[data-sf]", box).forEach((el) => (el[el.type === "checkbox" ? "onchange" : "oninput"] = () => { s[el.dataset.sf] = el.type === "checkbox" ? el.checked : el.value; mark(); }));
      $$("[data-ti]", box).forEach((row) => {
        const k = s.tasks[+row.dataset.ti];
        $$("[data-tf]", row).forEach((el) => (el[el.tagName === "SELECT" ? "onchange" : "oninput"] = () => {
          const f = el.dataset.tf, v = el.value;
          if (f === "checklist") k.checklist = v.split("\n").map((x) => x.trim()).filter(Boolean);
          else if (f === "days") k.days = v === "" ? null : Math.min(365, Math.max(0, Math.floor(+v) || 0));
          else if (f === "person_id") k.person_id = v || null;
          else k[f] = v;
          mark();
        }));
        $("[data-tdel]", row).onclick = () => { s.tasks.splice(s.tasks.indexOf(k), 1); mark(); draw(); };
      });
      $("[data-tadd]", box).onclick = () => {
        s.tasks.push({ id: nid(), title: "", description: "", result: "", checklist: [], days: null, person_id: me0 }); mark(); draw();
        const ins = $$(`[data-si="${si}"] [data-tf=title]`, root); if (ins.length) ins[ins.length - 1].focus();
      };
      $("[data-sdel]", box).onclick = async () => {
        if (s.tasks.length && !(await confirmBox(`Удалить шаг ${si + 1}${s.name ? ` «${s.name}»` : ""} и ${nTasks(s.tasks.length)}?`, "Удалить"))) return;
        T.steps.splice(si, 1); mark(); draw();
      };
    });
    $("#sadd", root).onclick = () => { T.steps.push({ id: nid("s"), name: "", optional: false, tasks: [] }); mark(); draw(); const n = $$("[data-sf=name]", root); if (n.length) n[n.length - 1].focus(); };
    $("#sv", root).onclick = async (e) => {
      const steps = T.steps.map((s) => ({ id: s.id, name: s.name.trim(), optional: !!s.optional, tasks: s.tasks.filter((k) => (k.title || "").trim()).map((k) => ({ ...k, title: k.title.trim() })) }));
      busy(e.target, true, "Сохраняю…");
      const r = await sb.from("task_templates").update({ name: (T.name || "").trim() || "Без названия", description: T.description || "", steps }).eq("id", T.id);
      busy(e.target, false);
      if (r.error) return toast(r.error.message, true);
      T.steps = steps; dirty = false; await loadRefs(); toast("Шаблон сохранён"); draw();
    };
    $("#cp", root).onclick = async () => {
      if (dirty && !(await confirmBox("Копия сделается из сохранённого шаблона, несохранённые изменения в неё не попадут. Продолжить?", "Копировать"))) return;
      const r = await sb.from("task_templates").insert({ name: `${src.name} (копия)`.slice(0, 200), description: src.description || "", source: src.source || "", steps: stepsOf(src), stages: [], sort: S.ttpls.length + 1 }).select().single();
      if (r.error) return toast(r.error.message, true);
      await loadRefs(); toast("Копия создана"); templateEditor(root, main, S.ttpls.find((x) => x.id === r.data.id) || r.data);
    };
    $("#dl", root).onclick = async () => {
      if (!(await confirmBox(`Удалить шаблон «${T.name}»? Задачи, уже поставленные из него, останутся.`, "Удалить"))) return;
      const r = await sb.from("task_templates").delete().eq("id", T.id); if (r.error) return toast(r.error.message, true);
      await loadRefs(); templatesSettings(root, main);
    };
    // перетаскивание: шаг целиком (за шапку) и задачи — внутри шага и между шагами
    dnd($("[data-steps]", root), {
      item: ".ts", zone: "[data-steps]", sort: true, ignore: "input,select,textarea,button,a,label,summary,details,[data-nodrag],.tpt",
      onDrop: (el, zone, before) => {
        const s = T.steps[+el.dataset.si], tgt = before ? T.steps[+before.dataset.si] : null;
        if (tgt === s) return;
        T.steps.splice(T.steps.indexOf(s), 1);
        T.steps.splice(tgt ? T.steps.indexOf(tgt) : T.steps.length, 0, s); mark(); draw();
      },
    });
    dnd(root, {
      item: ".tpt", zone: "[data-tl]", sort: true, ignore: "input,select,textarea,button,a,label,summary,details,[data-nodrag]",
      onDrop: (el, zone, before) => {
        const fs = T.steps[+el.closest("[data-si]").dataset.si], ts = T.steps[+zone.closest("[data-si]").dataset.si];
        const k = fs.tasks[+el.dataset.ti], tgt = before ? ts.tasks[+before.dataset.ti] : null;
        if (!k || tgt === k) return;
        fs.tasks.splice(fs.tasks.indexOf(k), 1);
        ts.tasks.splice(tgt ? ts.tasks.indexOf(tgt) : ts.tasks.length, 0, k); mark(); draw();
      },
    });
  };
  draw();
}

/* ================= поставить задачи из шаблона во внедрение или проект ================= */
export async function applyTemplateDialog(project, done) {
  const list = S.ttpls.filter((t) => count(t));
  if (!list.length) return toast("Шаблонов задач нет — создайте в «Настройки → Рабочие настройки → Шаблоны задач»", true);
  const runs = await sb.from("task_runs").select("id,name").eq("project_id", project.id).is("done_at", null);
  modal({
    title: "Задачи из шаблона",
    body: `${field("Шаблон", "tpl", list.some((t) => t.id === project.template_id) ? project.template_id : list[0].id, { options: list.map((t) => [t.id, t.name]) })}
      <div class="small muted" data-sum></div><div class="stack" style="gap:6px;margin-top:10px" data-stl></div>`,
    footer: `<button class="btn" data-close>Отмена</button><button class="btn primary" data-ok>Поставить</button>`,
    onMount: (el, close) => {
      const sel = el.querySelector("[name=tpl]");
      const drawSt = () => {
        const t = list.find((x) => x.id === sel.value), st = stepsOf(t);
        $("[data-sum]", el).textContent = `${nSteps(st.length)}, ${nTasks(count(t))}. Сейчас ставится первый шаг, следующий — когда выполнены все задачи предыдущего.`;
        $("[data-stl]", el).innerHTML = st.map((s, i) => `<label class="chk"><input type="checkbox" data-st="${esc(s.id)}" checked${s.optional ? "" : " disabled"}> Шаг ${i + 1}${s.name ? ` · ${esc(s.name)}` : ""} <span class="small muted">· ${nTasks((s.tasks || []).length)}</span></label>`).join("");
      };
      sel.onchange = drawSt; drawSt();
      el.querySelector("[data-ok]").onclick = async (e) => {
        const active = (runs.data || []).length ? runs.data[0] : null;
        if (active && !(await confirmBox(`В объекте уже идёт шаблон «${active.name}». Запустить ещё один?`, "Запустить"))) return;
        const skip = $$("[data-st]", el).filter((c) => !c.checked).map((c) => c.dataset.st);
        busy(e.target, true, "Ставлю…");
        const r = await sb.rpc("apply_task_template", { p_project: project.id, p_template: sel.value, p_skip: skip });
        busy(e.target, false);
        if (r.error) return toast(r.error.message, true);
        resetObjMeta(); close();
        toast(r.data ? `Поставлено: ${nTasks(r.data)}` : "В выбранных шагах нет задач", !r.data);
        done && done();
      };
    },
  });
}

/** Ход шаблонов в объекте: «Шаблон «…»: шаг 3 из 12 · Остановить» (останавливает владелец). Пусто — ничего не рисует. */
export async function runBar(host, project, re) {
  const r = await sb.from("task_runs").select("id,name,cur,steps").eq("project_id", project.id).is("done_at", null).order("created_at");
  if (!host || !host.isConnected || r.error) return;
  const own = isOwnerP();
  host.innerHTML = r.data.map((x) => { const st = x.steps || [], s = st[x.cur] || {}; return `<span class="ob-run">Шаблон «${esc(x.name)}»: шаг ${Math.min(x.cur + 1, st.length)} из ${st.length}${s.name ? ` · ${esc(s.name)}` : ""}${own ? ` <button class="btn sm ghost" data-rstop="${x.id}">Остановить</button>` : ""}</span>`; }).join("");
  const bar = host.closest("[data-rb]"); if (bar) bar.hidden = !r.data.length && !bar.querySelector("[data-tpl]");
  $$("[data-rstop]", host).forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox("Остановить шаблон? Уже поставленные задачи останутся, следующие шаги ставиться не будут.", "Остановить"))) return;
    const d = await sb.from("task_runs").delete().eq("id", b.dataset.rstop).select("id");
    if (d.error || !d.data.length) return toast(d.error ? d.error.message : "Нет права", true);
    toast("Шаблон остановлен"); re && re();
  }));
}
