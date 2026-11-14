"use strict";

// A task's History section (task details): audit actions, observed changes, moves and deletions of its documents, as one
// list of rows, newest first. Read when History opens, never on a refresh.
const { setIcon } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { observedItem, stable, changedPair } = require("../../orbit-collab-core/history-store");
const { documentEvents, documentLifecycle } = require("../../orbit-core/collab/notification-links");
const { relativeTime } = require("../../orbit-collab-core/ui-kit");
const { TASK_FIELDS, element, errorText, dateTime, fieldLabel, followTasks, documentLinks, noteName } = require("./ui");

// Audit actions worth showing in a task's history; intents and internal bookkeeping stay hidden. A reconcile is listed
// because the device that wrote it leaves the task out of its next observation.
const ACTIVITY = {
  "create-task-completed": "Created the task", "accept-candidate-completed": "Accepted it as a task", "task-update-completed": "Updated the task",
  "tasks-api-toggle-completed": "Changed completion", "source-edit-completed": "Edited the source text", "native-bases-reconcile-completed": "Changed completion",
  "apply-decision-completed": "Applied a decision outcome", "pin-source-completed": "Pinned the source block",
  // Closed tasks rolled into a quarterly page of the member's folder (`to`), and a reopened one moved back (0.1.0-dev.5).
  "tasks-rolled": "Moved to {name}", "tasks-returned": "Moved back to the task list",
};
// Observations are described from what changed for this task (observedChange); old records carry whole documents.
const OBSERVATIONS = new Set(["source-observation", "initial-index"]);
const ROWS = 40;

// Keys that both projections hold and that differ. A key only one side has is no change: builds before 2026-10-20
// did not write every field yet.
const differing = (a = {}, b = {}) => Object.keys(a).filter(key => key !== "values" && key !== "source" && a[key] !== undefined && b[key] !== undefined && stable(a[key]) !== stable(b[key]));
// What one observation says about the task, or null when nothing worth recording changed for it: older builds
// recorded every item of a document whenever line numbers or hashes moved. Rows are worded passively, because the
// observer only saw the change. An item without a stable identity gets a new ID when edited, so its appearance or
// removal is not shown (newer builds no longer record it).
function observedChange(entry, id) {
  const find = list => Array.isArray(list) ? list.find(item => item?.id === id) : undefined;
  const full = [find(entry.before), find(entry.after)], [before, after] = full.map(observedItem);
  if (!before && !after) return null;
  // The key names the change itself (the fields that differ), so a whole record of builds before 0.1.0 and a field-only
  // record of the same change by another observer show once.
  const key = before && after ? stable(changedPair(before, after)) : stable([before, after]);
  if ((!before || !after) && full.find(Boolean)?.source?.stable === false) return null;
  if (!before) return { key, text: entry.action === "initial-index" ? "First recorded" : "Appeared in the source" };
  if (!after) return { key, text: "Removed from the source" };
  const item = differing(before, after), source = differing(before.source, after.source), changed = new Set(differing(before.values, after.values));
  if (!item.length && !source.length && !changed.size) return null;
  if (item.includes("assignees")) changed.add("assignee");
  if (item.includes("parentId")) changed.add("parentId");
  // A scanned item's note is its own path, so a move is not a new linked note.
  const moved = source.includes("path");
  if (moved && before.values?.note === before.source.path && after.values?.note === after.source.path) changed.delete("note");
  const fields = TASK_FIELDS.filter(field => changed.has(field));
  if (fields.length) return { key, fields };
  if (moved) return { key, text: "Source moved to {name}", name: noteName(after.source.path) };
  return { key, text: source.includes("text") ? "The source text changed" : "The source document changed" };
}
// Observed rows show an eye, not the observer's avatar: the observer's device only recorded the change.
function observerMark(row, login, api) {
  const mark = element(row, "span", "orbit-board-activity-icon"), label = api?.getMembers?.().find(member => member.id === login)?.label;
  setIcon(mark, "eye"); mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", t("Recorded by {name}'s device; who made the change is unknown", { name: label && label !== login ? `${label} (@${login})` : `@${login}` }));
}
// Moves of the task's related documents and of its source note (another note than the task's own), from Identity's
// moves (Git renames and this session's): the unified log shows them like changes, with who moved it and when. Only
// moves after `since` (the task's first record) belong to it. Rows carry no notification; they are read here.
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
// Deletions and restores of the task's related documents and of its source note (another note than the task's own),
// from Identity's document lifecycle (0.1.0), like movedRows; only those after `since` belong to the task.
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
// Observation rows, newest first. One change seen by several members (equal projections, one after the other) shows
// once, at the earliest time, with that observer; a member's first index only when nothing earlier is known.
function observedRows(audit, id) {
  const rows = [];
  for (const entry of audit.filter(item => OBSERVATIONS.has(item.action)).sort((a, b) => a.at.localeCompare(b.at))) {
    const change = observedChange(entry, id);
    if (!change || rows.at(-1)?.key === change.key || (entry.action === "initial-index" && rows.length)) continue;
    rows.push({ ...change, at: entry.at, actor: entry.observedBy || "", observed: true });
  }
  return rows.reverse();
}

// Every row of a task's history: Board audit entries for scanned tasks, journal events otherwise, plus moves and
// deletions of its documents.
async function activityEntries(plugin, app, id) {
  const api = plugin.provider(), record = api?.get?.("task", id);
  // Old observations carry whole documents and mostly drop out, so read further back than the rows shown.
  const audit = typeof api?.workspace?.history === "function" ? await api.workspace.history(id, 200) : [];
  const intents = new Map(audit.map(entry => [entry.id, entry]));
  let entries = [...audit.filter(entry => ACTIVITY[entry.action]).map(entry => ({ at: entry.at, actor: entry.actor || entry.observedBy || "", text: ACTIVITY[entry.action],
    fields: Object.keys(intents.get(entry.intent)?.patch || {}), name: typeof entry.to === "string" ? noteName(entry.to) : "" })), ...observedRows(audit, id)].sort((a, b) => b.at.localeCompare(a.at));
  // An admin's change in the owner's name names the admin (`by`, from the journal's admin receipts), as a marked
  // 0.0.9 event does with its actor; both carry the Admin chip.
  if (!entries.length) entries = (record?.history || []).map((event, index) => ({ at: event.at, actor: event.by || event.actor, admin: Boolean(event.by) || event.admin === true,
    text: index ? "Updated the task" : "Created the task", fields: index ? Object.keys(event.patch || {}) : [] })).reverse();
  const shown = followTasks(api, [record].filter(Boolean))[0], times = [...audit.map(entry => entry.at), ...(record?.history || []).map(event => event.at)].filter(at => typeof at === "string").sort();
  return [...entries, ...movedRows(api, shown, times[0] || ""), ...lifecycleRows(app, shown, times[0] || "")].sort((a, b) => b.at.localeCompare(a.at));
}

// Fills `list` with the task's history. `current()` says whether this load is still the one the dialog wants: a load
// that a newer one replaced, or that finishes after the dialog closed, draws nothing, so rows never appear twice.
async function renderActivity(plugin, app, id, list, current) {
  let entries;
  try { entries = await activityEntries(plugin, app, id); }
  catch (error) {
    if (!current()) return;
    list.replaceChildren();
    element(list, "p", "orbit-ui-field-help").textContent = errorText(error);
    return;
  }
  if (!current()) return;
  list.replaceChildren();
  if (!entries.length) { element(list, "p", "orbit-board-dialog-empty", "No recorded activity yet."); return; }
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

module.exports = { renderActivity, observedChange, observedRows, movedRows, lifecycleRows };
