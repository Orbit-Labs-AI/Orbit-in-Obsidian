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

const differing = (a = {}, b = {}) => Object.keys(a).filter(key => key !== "values" && key !== "source" && a[key] !== undefined && b[key] !== undefined && stable(a[key]) !== stable(b[key]));
function observedChange(entry, id) {
  const find = list => Array.isArray(list) ? list.find(item => item?.id === id) : undefined;
  const full = [find(entry.before), find(entry.after)], [before, after] = full.map(observedItem);
  if (!before && !after) return null;
  const key = before && after ? stable(changedPair(before, after)) : stable([before, after]);
  if ((!before || !after) && full.find(Boolean)?.source?.stable === false) return null;
  if (!before) return { key, text: entry.action === "initial-index" ? "First recorded" : "Appeared in the source" };
  if (!after) return { key, text: "Removed from the source" };
  const item = differing(before, after), source = differing(before.source, after.source), changed = new Set(differing(before.values, after.values));
  if (!item.length && !source.length && !changed.size) return null;
  if (item.includes("assignees")) changed.add("assignee");
  if (item.includes("parentId")) changed.add("parentId");
  const moved = source.includes("path");
  if (moved && before.values?.note === before.source.path && after.values?.note === after.source.path) changed.delete("note");
  const fields = TASK_FIELDS.filter(field => changed.has(field));
  if (fields.length) return { key, fields };
  if (moved) return { key, text: "Source moved to {name}", name: noteName(after.source.path) };
  return { key, text: source.includes("text") ? "The source text changed" : "The source document changed" };
}
function observerMark(row, login, api) {
  const mark = element(row, "span", "orbit-board-activity-icon"), label = api?.getMembers?.().find(member => member.id === login)?.label;
  setIcon(mark, "eye"); mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", t("Recorded by {name}'s device; who made the change is unknown", { name: label && label !== login ? `${label} (@${login})` : `@${login}` }));
}
function movedRows(api, record, since = "") {
  const moves = api?.moves, rows = [], seen = new Set();
  if (typeof moves?.history !== "function" || !record) return rows;
  const name = (path, other) => noteName(path) !== noteName(other) ? noteName(path) : String(path).replace(/\.md$/i, "");
  const add = (path, text) => {
    if (typeof path !== "string" || !path || seen.has(path)) return;
    seen.add(path);
    let chain = [];
    try { chain = moves.history(path) || []; } catch { chain = []; }
    for (const move of chain) {
      const at = new Date(move.at).toISOString();
      if (since && at < since) continue;
      rows.push({ at, actor: move.login || "", text, from: name(move.from, move.to), to: name(move.to, move.from), moved: true });
    }
  };
  const links = documentLinks(record);
  for (const path of links) add(path, "Related document “{from}” moved to “{to}”");
  const note = record.values?.note;
  if (note && note !== record.source?.path && !links.includes(note)) add(note, "Source note “{from}” moved to “{to}”");
  return rows;
}
function lifecycleRows(app, record, since = "") {
  const lifecycle = documentLifecycle(app), rows = [], seen = new Set();
  if (!lifecycle || !record) return rows;
  const add = (path, kind) => {
    if (typeof path !== "string" || !path || seen.has(path)) return;
    seen.add(path);
    for (const entry of documentEvents(app, path, lifecycle)) {
      if (!["deleted", "restored"].includes(entry.event)) continue;
      const at = new Date(entry.at).toISOString();
      if (since && at < since) continue;
      const text = entry.event === "deleted" ? (kind === "source" ? "Source note “{from}” was deleted" : "Related document “{from}” was deleted")
        : kind === "source" ? "Source note “{from}” was restored" : "Related document “{from}” was restored";
      rows.push({ at, actor: entry.by || "", text, from: noteName(entry.path || path), lifecycle: true });
    }
  };
  const links = documentLinks(record);
  for (const path of links) add(path, "related");
  const note = record.values?.note;
  if (note && note !== record.source?.path && !links.includes(note)) add(note, "source");
  return rows;
}
function observedRows(audit, id) {
  const rows = [];
  for (const entry of audit.filter(item => OBSERVATIONS.has(item.action)).sort((a, b) => a.at.localeCompare(b.at))) {
    const change = observedChange(entry, id);
    if (!change || rows.at(-1)?.key === change.key || (entry.action === "initial-index" && rows.length)) continue;
    rows.push({ ...change, at: entry.at, actor: entry.observedBy || "", observed: true });
  }
  return rows.reverse();
}

async function activityEntries(plugin, app, id) {
  const api = plugin.provider(), record = api?.get?.("task", id);
  const audit = typeof api?.workspace?.history === "function" ? await api.workspace.history(id, 200) : [];
  const intents = new Map(audit.map(entry => [entry.id, entry]));
  let entries = [...audit.filter(entry => ACTIVITY[entry.action]).map(entry => ({ at: entry.at, actor: entry.actor || entry.observedBy || "", text: ACTIVITY[entry.action],
    fields: Object.keys(intents.get(entry.intent)?.patch || {}), name: typeof entry.to === "string" ? noteName(entry.to) : "" })), ...observedRows(audit, id)].sort((a, b) => b.at.localeCompare(a.at));
  if (!entries.length) entries = (record?.history || []).map((event, index) => ({ at: event.at, actor: event.by || event.actor, admin: Boolean(event.by) || event.admin === true,
    text: index ? "Updated the task" : "Created the task", fields: index ? Object.keys(event.patch || {}) : [] })).reverse();
  const shown = followTasks(api, [record].filter(Boolean))[0], times = [...audit.map(entry => entry.at), ...(record?.history || []).map(event => event.at)].filter(at => typeof at === "string").sort();
  return [...entries, ...movedRows(api, shown, times[0] || ""), ...lifecycleRows(app, shown, times[0] || "")].sort((a, b) => b.at.localeCompare(a.at));
}

function drawActivity(plugin, list, entries) {
  const api = plugin.provider();
  for (const entry of entries.slice(0, ROWS)) {
    const row = element(list, "div", `orbit-board-activity-row${entry.observed ? " is-observed" : ""}`);
    if (entry.observed) observerMark(row, entry.actor, api);
    else if (entry.actor) api?.renderPerson?.(row, entry.actor);
    if (entry.admin) element(row, "span", "orbit-ui-chip orbit-board-activity-admin", "Admin").dataset.tone = "purple";
    const text = element(row, "span", "orbit-board-activity-text");
    const known = [...new Set((entry.fields || []).filter(field => TASK_FIELDS.includes(field) || field === "assignees").map(field => field === "assignees" ? "assignee" : field))];
    text.textContent = known.length ? t(entry.observed ? "{fields} changed" : "Changed {fields}", { fields: known.map(fieldLabel).join(t(", ")) }) : t(entry.text, { name: entry.name, from: entry.from, to: entry.to });
    const time = element(row, "time", "orbit-board-activity-time");
    time.textContent = relativeTime(entry.at); time.title = dateTime(entry.at);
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
    onChange: snapshot => {
      if (current()) { surface.update(snapshot); return; }
      surface.destroy();
      queueMicrotask(() => holder.load.destroy());
    },
  });
  return holder.load.request(() => activityEntries(plugin, app, id));
}

module.exports = { renderActivity, ACTIVITY_SKELETON_ROWS };
