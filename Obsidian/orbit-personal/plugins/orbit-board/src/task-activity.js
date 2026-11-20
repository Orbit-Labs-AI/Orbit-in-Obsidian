"use strict";

// A task's History section (task details): the lines of the record service's task history (workspace.history), newest
// first, one row per change: the task was created, a field changed (its name with the old and the new value), it moved
// to another note, or it was removed. Read when History opens, never on a refresh.
const { t } = require("../../../../orbit-core/runtime/i18n");
const { relativeTime } = require("../../../../orbit-core/ui/ui-kit");
const { element, errorText, dateTime, fieldLabel, fieldValue, noteName } = require("./ui");

// The history lines read for one task, and the rows shown at most.
const LINES = 100, ROWS = 60;
// The recorded fields in the order their rows read; `path` (the note that holds the task) reads as a move.
const ORDER = ["title", "status", "priority", "due", "labels", "project", "cycle", "parentId", "related", "blockedBy", "links", "note", "description", "archived"];
// A recorded description longer than 240 characters is stored as its digest: only the change is known.
const DIGEST = /^sha256:[0-9a-f]{64}$/;

// The rows of one history line: { at, text }.
function lineRows(line, snapshot) {
  const at = line.at;
  if (line.event === "created") return [{ at, text: t("Created the task") }];
  if (line.event === "removed") return [{ at, text: t("Removed the task") }];
  if (line.event !== "changed") return [];
  const before = line.before || {}, after = line.after || {}, keys = new Set([...Object.keys(before), ...Object.keys(after)]), rows = [];
  for (const field of [...ORDER, ...[...keys].filter(key => !ORDER.includes(key) && key !== "path").sort()]) {
    if (!keys.has(field)) continue;
    const from = before[field], to = after[field];
    if (field === "archived") rows.push({ at, text: t(to ? "Archived" : "Unarchived") });
    else if (field === "description" || DIGEST.test(String(from ?? "")) || DIGEST.test(String(to ?? ""))) rows.push({ at, text: t("{fields} changed", { fields: fieldLabel(field) }) });
    else rows.push({ at, text: t("{field}: {from} → {to}", { field: fieldLabel(field), from: fieldValue(field, from, snapshot), to: fieldValue(field, to, snapshot) }) });
  }
  if (keys.has("path") && after.path) rows.push({ at, text: t("Moved to {name}", { name: noteName(after.path) }) });
  return rows;
}

// Fills `list` with the task's history. `current()` says whether this load is still the one the dialog wants: a load
// that a newer one replaced, or that finishes after the dialog closed, draws nothing, so rows never appear twice.
async function renderActivity(plugin, id, list, current) {
  let lines;
  try {
    const api = plugin.provider();
    lines = typeof api?.workspace?.history === "function" ? await api.workspace.history(id, LINES) : [];
  } catch (error) {
    if (!current()) return;
    list.replaceChildren();
    element(list, "p", "orbit-ui-field-help").textContent = errorText(error);
    return;
  }
  if (!current()) return;
  list.replaceChildren();
  const snapshot = plugin.snapshot(), rows = lines.flatMap(line => lineRows(line, snapshot));
  if (!rows.length) { element(list, "p", "orbit-board-dialog-empty", "No recorded activity yet."); return; }
  for (const entry of rows.slice(0, ROWS)) {
    const row = element(list, "div", "orbit-board-activity-row");
    element(row, "span", "orbit-board-activity-text").textContent = entry.text;
    const time = element(row, "time", "orbit-board-activity-time");
    time.textContent = relativeTime(Date.parse(entry.at)); time.title = dateTime(entry.at);
    time.dateTime = entry.at;
  }
}

module.exports = { renderActivity, lineRows };
