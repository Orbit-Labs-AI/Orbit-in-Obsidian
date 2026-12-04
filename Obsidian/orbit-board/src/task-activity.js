"use strict";

const { setIcon } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { observedItem, stable, changedPair } = require("../../orbit-collab-core/history-store");
const { documentEvents, documentLifecycle } = require("../../orbit-core/collab/notification-links");
const { relativeTime } = require("../../orbit-collab-core/ui-kit");
const { TASK_FIELDS, element, dateTime, fieldLabel, followTasks, documentLinks, noteName } = require("./ui");

const ACTIVITY = {
  "create-task-completed": "Created the task", "accept-candidate-completed": "Accepted it as a task", "task-update-completed": "Updated the task",
  "tasks-api-toggle-completed": "Changed completion", "source-edit-completed": "Edited the source text", "native-bases-reconcile-completed": "Changed completion",
  "apply-decision-completed": "Applied a decision outcome", "pin-source-completed": "Pinned the source block",
  "tasks-rolled": "Moved to {name}", "tasks-returned": "Moved back to the task list",
};
const OBSERVATIONS = new Set(["source-observation", "initial-index"]);
const ROWS = 40;
const ACTIVITY_SKELETON_ROWS = 3;

const differing = (a = {}, b = {}) => Object.keys(a).filter(k => k !== "values" && k !== "source" && a[k] !== undefined && b[k] !== undefined && stable(a[k]) !== stable(b[k]));

function observedChange(entry, id) {
  const find = list => Array.isArray(list) ? list.find(item => item?.id === id) : undefined;
  const full = [find(entry.before), find(entry.after)], [before, after] = full.map(observedItem);
  if (!before && !after) return null;
  const key = before && after ? stable(changedPair(before, after)) : stable([before, after]);
  if ((!before || !after) && full.find(Boolean)?.source?.stable === false) return null;
  if (!before) return { key, text: entry.action === "initial-index" ? "First recorded" : "Appeared in the source" };
  if (!after) return { key, text: "Removed from the source" };
  const item = differing(before, after), src = differing(before.source, after.source), changed = new Set(differing(before.values, after.values));
  if (!item.length && !src.length && !changed.size) return null;
  if (item.includes("assignees")) changed.add("assignee");
  if (item.includes("parentId")) changed.add("parentId");
  const moved = src.includes("path");
  if (moved && before.values?.note === before.source.path && after.values?.note === after.source.path) changed.delete("note");
  const fields = TASK_FIELDS.filter(f => changed.has(f));
  if (fields.length) return { key, fields };
  if (moved) return { key, text: "Source moved to {name}", name: noteName(after.source.path) };
  return { key, text: src.includes("text") ? "The source text changed" : "The source document changed" };
}

function docPathsOf(record) {
  const links = documentLinks(record), out = links.map(p => [p, "related"]);
  const note = record.values?.note;
  if (note && note !== record.source?.path && !links.includes(note)) out.push([note, "source"]);
  return out;
}

function extraDocRows(app, api, record, since = "") {
  if (!record) return [];
  const rows = [], seenM = new Set(), seenL = new Set(), moves = api?.moves, lifecycle = documentLifecycle(app);
  const label = (p, o) => noteName(p) !== noteName(o) ? noteName(p) : String(p).replace(/\.md$/i, "");
  for (const [path, kind] of docPathsOf(record)) {
    if (typeof path !== "string" || !path) continue;
    if (typeof moves?.history === "function" && !seenM.has(path)) {
      seenM.add(path);
      let chain = []; try { chain = moves.history(path) || []; } catch {}
      const text = kind === "source" ? "Source note “{from}” moved to “{to}”" : "Related document “{from}” moved to “{to}”";
      for (const m of chain) {
        const at = new Date(m.at).toISOString();
        if (!since || at >= since) rows.push({ at, actor: m.login || "", text, from: label(m.from, m.to), to: label(m.to, m.from), moved: true });
      }
    }
    if (lifecycle && !seenL.has(path)) {
      seenL.add(path);
      for (const e of documentEvents(app, path, lifecycle)) {
        if (e.event !== "deleted" && e.event !== "restored") continue;
        const at = new Date(e.at).toISOString();
        if (since && at < since) continue;
        const text = e.event === "deleted"
          ? (kind === "source" ? "Source note “{from}” was deleted" : "Related document “{from}” was deleted")
          : (kind === "source" ? "Source note “{from}” was restored" : "Related document “{from}” was restored");
        rows.push({ at, actor: e.by || "", text, from: noteName(e.path || path), lifecycle: true });
      }
    }
  }
  return rows;
}

async function activityEntries(plugin, app, id) {
  const api = plugin.provider(), record = api?.get?.("task", id);
  const audit = typeof api?.workspace?.history === "function" ? await api.workspace.history(id, 200) : [];
  const intents = new Map(audit.map(e => [e.id, e])), obs = [];
  for (const e of audit.filter(i => OBSERVATIONS.has(i.action)).sort((a, b) => a.at.localeCompare(b.at))) {
    const ch = observedChange(e, id);
    if (ch && obs.at(-1)?.key !== ch.key && !(e.action === "initial-index" && obs.length)) obs.push({ ...ch, at: e.at, actor: e.observedBy || "", observed: true });
  }
  let entries = [
    ...audit.filter(e => ACTIVITY[e.action]).map(e => ({ at: e.at, actor: e.actor || e.observedBy || "", text: ACTIVITY[e.action], fields: Object.keys(intents.get(e.intent)?.patch || {}), name: typeof e.to === "string" ? noteName(e.to) : "" })),
    ...obs.reverse(),
  ].sort((a, b) => b.at.localeCompare(a.at));
  if (!entries.length) entries = (record?.history || []).map((ev, i) => ({ at: ev.at, actor: ev.by || ev.actor, admin: Boolean(ev.by) || ev.admin === true, text: i ? "Updated the task" : "Created the task", fields: i ? Object.keys(ev.patch || {}) : [] })).reverse();
  const shown = followTasks(api, [record].filter(Boolean))[0];
  const since = [...audit.map(e => e.at), ...(record?.history || []).map(e => e.at)].filter(at => typeof at === "string").sort()[0] || "";
  return [...entries, ...extraDocRows(app, api, shown, since)].sort((a, b) => b.at.localeCompare(a.at));
}

function drawActivity(plugin, list, entries) {
  const api = plugin.provider();
  for (const e of entries.slice(0, ROWS)) {
    const row = element(list, "div", `orbit-board-activity-row${e.observed ? " is-observed" : ""}`);
    if (e.observed) {
      const mark = element(row, "span", "orbit-board-activity-icon"), label = api?.getMembers?.().find(m => m.id === e.actor)?.label;
      setIcon(mark, "eye"); mark.setAttribute("role", "img");
      mark.setAttribute("aria-label", t("Recorded by {name}'s device; who made the change is unknown", { name: label && label !== e.actor ? `${label} (@${e.actor})` : `@${e.actor}` }));
    } else if (e.actor) api?.renderPerson?.(row, e.actor);
    if (e.admin) element(row, "span", "orbit-ui-chip orbit-board-activity-admin", "Admin").dataset.tone = "purple";
    const known = [...new Set((e.fields || []).filter(f => TASK_FIELDS.includes(f) || f === "assignees").map(f => f === "assignees" ? "assignee" : f))];
    element(row, "span", "orbit-board-activity-text").textContent = known.length
      ? t(e.observed ? "{fields} changed" : "Changed {fields}", { fields: known.map(fieldLabel).join(t(", ")) })
      : t(e.text, { name: e.name, from: e.from, to: e.to });
    const time = element(row, "time", "orbit-board-activity-time");
    time.textContent = relativeTime(e.at); time.title = dateTime(e.at);
  }
}

async function renderActivity(plugin, app, id, list, current) {
  const { createLoadState } = require("../../orbit-core/ui/load-state");
  const { loadSurface } = require("../../orbit-core/ui/loading");
  list.replaceChildren();
  const holder = { load: null };
  const surface = loadSurface(list, {
    skeleton: { shape: "rows", count: ACTIVITY_SKELETON_ROWS, avatar: true },
    label: t("Loading history…"),
    render: (host, entries) => drawActivity(plugin, host, entries),
    renderEmpty: host => { element(host, "p", "orbit-board-dialog-empty", "No recorded activity yet."); },
    retry: () => holder.load?.retry(),
  });
  holder.load = createLoadState({
    isEmpty: entries => !entries?.length,
    onChange: snap => {
      if (current()) { surface.update(snap); return; }
      surface.destroy(); queueMicrotask(() => holder.load.destroy());
    },
  });
  return holder.load.request(() => activityEntries(plugin, app, id));
}

module.exports = { renderActivity, ACTIVITY_SKELETON_ROWS };
