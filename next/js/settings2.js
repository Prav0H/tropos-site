// Настройки → Рабочие настройки → Шаблоны задач, и постановка задач из шаблона во внедрение или проект.
// Исполнитель задачи в шаблоне — конкретный человек (должностей больше нет).
import { sb, S, check, loadRefs } from "./db.js?v=22.4";
import { esc, $, $$, toast, modal, confirmBox, field } from "./ui.js?v=22.4";
import { today, addDays, addWorkdays, nextWorkday, isWorkday } from "./calendar.js?v=22.4";
import { isOwnerP } from "./access.js?v=22.4";
import { PRESETS, objPeople, resetObjMeta } from "./objlib.js?v=22.4";

/* ================= шаблоны задач ================= */
const nid = () => "t" + Math.random().toString(36).slice(2, 9);
// важность задачи шаблона; у старых шаблонов было поле priority (high/medium/low)
const impOf = (t) => (t.important != null ? !!t.important : t.priority !== "low");
const activePeople = () => S.people.filter((x) => x.active !== false).sort((a, b) => a.name.localeCompare(b.name, "ru"));
const personOk = (id) => !!id && S.people.some((x) => x.id === id && x.active !== false);
const count = (t) => (t.stages || []).reduce((a, s) => a + s.tasks.length, 0);

export async function templatesSettings(root, main, openId) {
  await loadRefs();
  const owner = isOwnerP();
  const used = check(await sb.from("projects").select("template_id")).reduce((m, p) => { if (p.template_id) m[p.template_id] = (m[p.template_id] || 0) + 1; return m; }, {});
  if (openId) { const t = S.ttpls.find((x) => x.id === openId); if (t) return templateEditor(root, main, t); }
  root.innerHTML = `<div class="row between" style="margin-bottom:12px"><span class="small muted">Шаблон — этапы и задачи, которые разом ставятся во внедрение или проект: карточка → «Задачи» → «Задачи из шаблона…». Исполнитель задачи — конкретный человек.</span>${owner ? `<button class="btn primary" id="nt">+ Шаблон</button>` : ""}</div>
    ${S.ttpls.length ? `<div class="pj-grid">${S.ttpls.map((t) => `<a class="pj" href="javascript:void 0" data-t="${t.id}" style="--pc:var(--gold)"><div class="pj-head"><h3>${esc(t.name)}</h3></div>
      <div class="pj-meta"><span>${t.stages.length} этап.</span><span>· ${count(t)} задач</span>${used[t.id] ? `<span>· применён ${used[t.id]} раз</span>` : ""}</div>
      ${t.description ? `<div class="pj-desc">${esc(t.description)}</div>` : ""}${t.source ? `<div class="small muted" style="margin-top:6px">${esc(t.source)}</div>` : ""}</a>`).join("")}</div>` : `<div class="empty">Шаблонов нет.</div>`}`;
  $$("[data-t]", root).forEach((a) => (a.onclick = () => templateEditor(root, main, S.ttpls.find((x) => x.id === a.dataset.t))));
  const nt = $("#nt", root); if (nt) nt.onclick = async () => { const t = check(await sb.from("task_templates").insert({ name: "Новый шаблон", stages: [{ id: nid(), name: "Этап 1", optional: false, trigger: null, tasks: [] }], sort: S.ttpls.length + 1 }).select().single()); await loadRefs(); templateEditor(root, main, S.ttpls.find((x) => x.id === t.id)); };
}

function templateEditor(root, main, src) {
  const T = JSON.parse(JSON.stringify(src)), owner = isOwnerP(), dis = owner ? "" : " disabled";
  let dirty = false;
  const allTasks = () => T.stages.flatMap((s) => s.tasks.map((t) => ({ ...t, stage: s.name })));
  const whoOpts = (v) => `<option value="">— кто ставит задачи —</option>${activePeople().map((x) => `<option value="${x.id}"${x.id === v ? " selected" : ""}>${esc(x.name)}</option>`).join("")}${v && !personOk(v) ? `<option value="${v}" selected>— человек удалён или не работает —</option>` : ""}`;
  const draw = () => {
    const tasksAll = allTasks();
    root.innerHTML = `<a href="javascript:void 0" class="small" id="back">← Шаблоны задач</a>
      <div class="row between" style="margin:8px 0 12px"><div class="grow" style="min-width:260px"><input id="tn" value="${esc(T.name)}" style="font:700 20px var(--display);border:1px solid var(--line);border-radius:8px;padding:6px 10px;width:100%"${dis}>
        <input id="td" value="${esc(T.description)}" placeholder="Описание шаблона" style="margin-top:6px;border:1px solid var(--line);border-radius:8px;padding:6px 10px;width:100%;font:13px var(--body)"${dis}></div>
        ${owner ? `<div class="row"><button class="btn primary" id="sv">Сохранить</button><button class="btn" id="cp">Копировать</button><button class="btn danger" id="dl">Удалить</button></div>` : ""}</div>
      <p class="small muted" style="margin-top:0">Шаг — порядок внутри этапа (задачи одного шага идут параллельно). Срок — рабочих дней от даты применения (пусто — без срока). Чек-лист — по пункту на строку. Исполнитель не выбран — задачу получит тот, кто ставит задачи из шаблона. Срочность выставится сама: задача со сроком на сегодня или завтра попадёт в «Срочно…». ${esc(T.source || "")}</p>
      ${T.stages.map((s, si) => `<div class="tt-st" data-si="${si}"><div class="tt-sh"><b class="small muted">${si + 1}.</b><input class="nm" data-sf="name" value="${esc(s.name)}"${dis}>
          <label class="chk small"><input type="checkbox" data-sf="optional"${s.optional ? " checked" : ""}${dis}> отключаемый</label>
          <select data-sf="trigger" style="max-width:280px;font-size:12.5px"${dis}><option value="">старт: сразу при применении</option>${tasksAll.filter((t) => !s.tasks.some((x) => x.id === t.id)).map((t) => `<option value="${t.id}"${s.trigger === t.id ? " selected" : ""}>после: ${esc(t.title.slice(0, 60))}</option>`).join("")}</select>
          ${owner ? `<button class="btn sm ghost danger" data-sdel>Удалить этап</button>` : ""}</div>
        ${s.tasks.map((t, ti) => `<div class="tt-t" data-ti="${ti}"><input type="number" min="1" data-tf="step" value="${t.step || 1}" title="Шаг"${dis}>
          <div><input data-tf="title" value="${esc(t.title)}" placeholder="Задача"${dis}>
            <div class="tt-more"><textarea data-tf="description" rows="2" placeholder="Описание"${dis}>${esc(t.description || "")}</textarea><textarea data-tf="checklist" rows="2" placeholder="Чек-лист: пункт на строку"${dis}>${esc((t.checklist || []).join("\n"))}</textarea></div>
            ${t.result ? `<div class="small muted" style="margin-top:4px">Результат: ${esc(t.result)}</div>` : ""}</div>
          <div><select data-tf="person_id" title="Исполнитель"${dis}>${whoOpts(t.person_id)}</select><div class="tt-more" style="grid-template-columns:1fr 1fr"><input type="number" min="0" data-tf="deadline" value="${t.deadline ?? ""}" placeholder="срок, дн" title="Срок, рабочих дней"${dis}><select data-tf="important" title="Важность"${dis}><option value="1"${impOf(t) ? " selected" : ""}>Важно</option><option value="0"${impOf(t) ? "" : " selected"}>Неважно</option></select></div></div>
          ${owner ? `<button class="x" data-tdel title="Удалить задачу">🗑</button>` : "<span></span>"}</div>`).join("")}
        ${owner ? `<div style="padding:8px 12px;border-top:1px solid var(--line)"><button class="btn sm" data-tadd>+ Задача</button></div>` : ""}</div>`).join("")}
      ${owner ? `<button class="btn" id="sadd">+ Этап</button>` : ""}`;
    $("#back", root).onclick = async () => { if (dirty && !(await confirmBox("Есть несохранённые изменения. Выйти без сохранения?", "Выйти"))) return; templatesSettings(root, main); };
    if (!owner) return;
    const mark = () => { dirty = true; $("#sv", root).textContent = "Сохранить •"; };
    $("#tn", root).oninput = (e) => { T.name = e.target.value; mark(); };
    $("#td", root).oninput = (e) => { T.description = e.target.value; mark(); };
    $$("[data-si]", root).forEach((box) => {
      const s = T.stages[+box.dataset.si];
      $$("[data-sf]", box).forEach((el) => (el.onchange = () => { const f = el.dataset.sf; s[f] = el.type === "checkbox" ? el.checked : f === "trigger" ? el.value || null : el.value; mark(); }));
      $$("[data-ti]", box).forEach((row) => {
        const t = s.tasks[+row.dataset.ti];
        $$("[data-tf]", row).forEach((el) => (el.onchange = () => {
          const f = el.dataset.tf, v = el.value;
          if (f === "checklist") t.checklist = v.split("\n").map((x) => x.trim()).filter(Boolean);
          else if (f === "step") t.step = Math.max(1, +v || 1);
          else if (f === "deadline") t.deadline = v === "" ? null : Math.max(0, +v);
          else if (f === "person_id") { t.person_id = v || null; delete t.role_id; }
          else if (f === "important") { t.important = v === "1"; delete t.priority; }
          else t[f] = v;
          mark();
        }));
        $("[data-tdel]", row).onclick = () => { s.tasks.splice(+row.dataset.ti, 1); T.stages.forEach((x) => { if (x.trigger === t.id) x.trigger = null; x.tasks.forEach((y) => (y.deps = (y.deps || []).filter((d) => d !== t.id))); }); mark(); draw(); };
      });
      $("[data-tadd]", box).onclick = () => { const last = s.tasks[s.tasks.length - 1]; s.tasks.push({ id: nid(), title: "", description: "", result: "", checklist: [], important: true, step: last ? last.step : 1, deadline: null, person_id: null, deps: [] }); mark(); draw(); const ins = $$(`[data-si="${box.dataset.si}"] [data-tf=title]`, root); ins[ins.length - 1].focus(); };
      $("[data-sdel]", box).onclick = async () => { if (s.tasks.length && !(await confirmBox(`Удалить этап «${s.name}» и ${s.tasks.length} задач?`, "Удалить"))) return; T.stages.splice(+box.dataset.si, 1); mark(); draw(); };
    });
    $("#sadd", root).onclick = () => { T.stages.push({ id: nid(), name: "Новый этап", optional: true, trigger: null, tasks: [] }); mark(); draw(); };
    $("#sv", root).onclick = async () => {
      T.stages.forEach((s) => (s.tasks = s.tasks.filter((t) => t.title.trim())));
      const r = await sb.from("task_templates").update({ name: T.name.trim() || "Без названия", description: T.description, stages: T.stages }).eq("id", T.id);
      if (r.error) return toast(r.error.message, true); dirty = false; await loadRefs(); toast("Шаблон сохранён"); draw();
    };
    $("#cp", root).onclick = async () => { const r = check(await sb.from("task_templates").insert({ name: (T.name + " (копия)").slice(0, 200), description: T.description, source: T.source, stages: T.stages, sort: S.ttpls.length + 1 }).select().single()); await loadRefs(); templateEditor(root, main, S.ttpls.find((x) => x.id === r.id)); toast("Создана копия — удалите лишнее"); };
    $("#dl", root).onclick = async () => { if (!(await confirmBox(`Удалить шаблон «${T.name}»? Задачи, уже поставленные из него, останутся.`, "Удалить"))) return; check(await sb.from("task_templates").delete().eq("id", T.id)); await loadRefs(); templatesSettings(root, main); };
  };
  draw();
}

/* ================= поставить задачи из шаблона во внедрение или проект ================= */
export function applyTemplateDialog(project, done, members = null) {
  if (!S.ttpls.length) return toast("Шаблонов задач нет — создайте в «Настройки → Рабочие настройки → Шаблоны задач»", true);
  const start0 = project.start_date || nextWorkday(today());
  modal({
    title: "Поставить задачи из шаблона",
    wide: true,
    body: `${field("Шаблон", "tpl", project.template_id || S.ttpls[0].id, { options: S.ttpls.map((t) => [t.id, `${t.name} — ${count(t)} задач`]) })}
      ${field("Дата отсчёта сроков", "start", start0, { type: "date", hint: "Срок задачи = эта дата + «срок, дн» из шаблона (рабочие дни)" })}
      <div class="sec-t" style="margin-top:8px">Этапы</div><div id="stl"></div>`,
    footer: `<button class="btn" data-close>Отмена</button><button class="btn primary" data-ok>Поставить задачи</button>`,
    onMount: (el, close) => {
      const sel = el.querySelector("[name=tpl]");
      const drawSt = () => { const t = S.ttpls.find((x) => x.id === sel.value); el.querySelector("#stl").innerHTML = t.stages.map((s, i) => `<label class="chk"><input type="checkbox" data-st="${i}" checked${s.optional ? "" : " disabled"}> ${esc(s.name)} <span class="small muted">· ${s.tasks.length} задач${s.optional ? "" : " · обязательный"}</span></label>`).join(""); };
      sel.onchange = drawSt; drawSt();
      el.querySelector("[data-ok]").onclick = async () => {
        const t = S.ttpls.find((x) => x.id === sel.value);
        let start = el.querySelector("[name=start]").value || start0; if (!isWorkday(start)) start = nextWorkday(start);
        const on = new Set($$("[data-st]", el).filter((c) => c.checked).map((c) => +c.dataset.st));
        const me = S.profile.person_id || null;
        const who = (k) => (personOk(k.person_id) ? k.person_id : me);
        const soon = addDays(today(), 1);
        const rows = [];
        t.stages.forEach((s, i) => { if (!on.has(i)) return; s.tasks.forEach((k) => { const due = k.deadline != null ? (k.deadline === 0 ? start : addWorkdays(start, k.deadline)) : null; rows.push({
          project_id: project.id, title: String(k.title || "Задача").slice(0, 300), important: impOf(k), urgent: !!due && due <= soon, priority: impOf(k) ? "high" : "medium", assignee: who(k), stage_name: s.name, step: k.step || 1,
          description: [k.description, k.result ? "Результат: " + k.result : ""].filter(Boolean).join("\n\n"),
          checklist: (k.checklist || []).map((x) => ({ t: x, done: false })),
          due_at: due ? new Date(`${due}T18:00:00`).toISOString() : null,
        }); }); });
        if (!rows.length) return toast("Нет задач для постановки", true);
        const had = check(await sb.from("tasks").select("id").eq("project_id", project.id).neq("stage_name", "").is("gpr_id", null).limit(1));
        if (had.length && !(await confirmBox("В проекте уже есть задачи из шаблона. Поставить ещё раз? Задачи продублируются.", "Поставить ещё раз"))) return;
        // исполнители, которых нет среди участников, становятся участниками («Исполнитель»): иначе они не увидят свои задачи
        const inObj = new Set(objPeople(project.id, members).map((x) => x.id));
        const add = [...new Set(rows.map((x) => x.assignee).filter((x) => x && !inObj.has(x)))];
        if (add.length) { const m = await sb.from("project_members").insert(add.map((pid) => ({ project_id: project.id, person_id: pid, perms: PRESETS.worker.perms }))); if (m.error) return toast(m.error.message, true); resetObjMeta(); }
        const r = await sb.from("tasks").insert(rows); if (r.error) return toast(r.error.message, true);
        await sb.from("projects").update({ template_id: t.id }).eq("id", project.id);
        close(); toast(`Поставлено задач: ${rows.length}${add.length ? ` · добавлены участники: ${add.length}` : ""}`); done && done();
      };
    },
  });
}
