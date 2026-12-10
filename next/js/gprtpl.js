// Настройки → Рабочие настройки → Шаблоны графиков (v23): график работ без дат — этапы, работы, длительности, связи, суммы.
// Редактор — тот же, что в объекте (gpr.js, режим tpl: недели и дни по номерам). Шаблон выбирается при создании
// внедрения или проекта и копируется в объект; дальше копия правится свободно, шаблон не меняется.
import { sb, S, isOwner, loadRefs } from "./db.js?v=23.4";
import { esc, $, $$, toast, confirmBox, plural } from "./ui.js?v=23.4";
import { today, nextWorkday, isWorkday } from "./calendar.js?v=23.4";
import { gprEditor, resolve } from "./gpr.js?v=23.4";

const info = (g) => {
  const st = (g && g.stages) || [], w = st.reduce((a, s) => a + (s.works || []).length, 0);
  let days = 0; try { days = st.length ? resolve({ stages: st.map((s) => ({ ...s, works: s.works || [] })) }).total : 0; } catch (e) { days = 0; }
  return `${st.length} ${plural(st.length, ["этап", "этапа", "этапов"])} · ${w} ${plural(w, ["работа", "работы", "работ"])}${days ? ` · ${days} раб. ${plural(days, ["день", "дня", "дней"])}` : ""}`;
};

export async function gprTemplates(root) {
  await loadRefs();
  const own = isOwner();
  const r = await sb.from("gpr_templates").select("id,name,gpr,sort").order("sort").order("created_at");
  if (r.error) { root.innerHTML = `<div class="note">${esc(r.error.message)}</div>`; return; }
  const rows = r.data;
  root.innerHTML = `${own ? `<div class="row" style="margin-bottom:12px"><button class="btn primary" data-new>+ Шаблон графика</button></div>` : ""}
    ${rows.length ? `<div class="pj-grid">${rows.map((t) => `<a class="pj" href="javascript:void 0" data-t="${t.id}" style="--pc:var(--gold)"><div class="pj-head"><h3>${esc(t.name)}</h3></div><div class="pj-meta"><span>${info(t.gpr)}</span></div></a>`).join("")}</div>` : `<div class="empty">Шаблонов графиков нет</div>`}`;
  $$("[data-t]", root).forEach((a) => (a.onclick = () => editor(root, rows.find((x) => x.id === a.dataset.t))));
  const nb = $("[data-new]", root);
  if (nb) nb.onclick = async () => {
    const x = await sb.from("gpr_templates").insert({ name: "Новый шаблон графика", gpr: { stages: [] }, sort: rows.length + 1 }).select().single();
    if (x.error) return toast(x.error.message, true);
    editor(root, x.data);
  };
}

function editor(root, t) {
  const own = isOwner(), start = isWorkday(today()) ? today() : nextWorkday(today());
  root.innerHTML = `<a href="javascript:void 0" class="small" data-back>← Шаблоны графиков</a>
    <div class="tpl-top"><input class="tpl-name grow" data-name value="${esc(t.name)}" aria-label="Название шаблона"${own ? "" : " disabled"}>
      ${own ? `<div class="row"><button class="btn" data-copy>Копировать</button><button class="btn danger" data-del>Удалить</button></div>` : ""}</div>
    <div data-ed></div>`;
  let pending = Promise.resolve();
  const put = (patch) => (pending = pending.then(async () => {
    const r = await sb.from("gpr_templates").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", t.id);
    if (r.error) toast(r.error.message, true);
  }));
  $("[data-back]", root).onclick = async () => { await pending; gprTemplates(root); };
  gprEditor($("[data-ed]", root), {
    gpr: JSON.parse(JSON.stringify(t.gpr && t.gpr.stages ? t.gpr : { stages: [] })), start, tpl: true, readOnly: !own, money: true,
    people: S.people.filter((p) => p.active !== false), services: S.services,
    onSave: (g) => { t.gpr = g; put({ gpr: g }); },
  });
  if (!own) return;
  const nm = $("[data-name]", root);
  nm.onchange = () => { const v = nm.value.trim() || "Шаблон графика"; nm.value = v; t.name = v; put({ name: v.slice(0, 200) }); toast("Название сохранено"); };
  $("[data-copy]", root).onclick = async () => {
    await pending;
    const x = await sb.from("gpr_templates").insert({ name: `${t.name} (копия)`.slice(0, 200), gpr: t.gpr || { stages: [] }, sort: (t.sort || 0) + 1 }).select().single();
    if (x.error) return toast(x.error.message, true);
    toast("Копия создана"); editor(root, x.data);
  };
  $("[data-del]", root).onclick = async () => {
    if (!(await confirmBox(`Удалить шаблон графика «${t.name}»? Графики, уже созданные из него, останутся.`, "Удалить"))) return;
    await pending;
    const x = await sb.from("gpr_templates").delete().eq("id", t.id);
    if (x.error) return toast(x.error.message, true);
    toast("Шаблон удалён"); gprTemplates(root);
  };
}

/** Копия шаблона для объекта: строки получают новые номера, связи переставляются на них, отметки «выполнено» снимаются. */
export function gprCopy(g) {
  const src = JSON.parse(JSON.stringify(g && g.stages ? g : { stages: [] })), map = {}, fresh = () => "r" + Math.random().toString(36).slice(2, 9);
  src.stages.forEach((s) => { map[s.id] = fresh(); (s.works || []).forEach((w) => (map[w.id] = fresh())); });
  const fix = (x) => { x.id = map[x.id] || fresh(); x.done = false; if (x.rel && x.rel.dep) x.rel.dep = map[x.rel.dep] || null; };
  src.stages.forEach((s) => { fix(s); s.works = s.works || []; s.works.forEach(fix); });
  return { stages: src.stages };
}
