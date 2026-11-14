"use strict";

// Orbit Board's shared helpers: constants, DOM builders, how values read, the filters, the order and ranks of tasks,
// menus, the list rows of the dialogs, and the relations between tasks (parent, subtasks, related tasks, prerequisites).
const { Menu, setIcon } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { renderSafePersonalMarkdown } = require("../../../core/safe-markdown");
const { normalize, blocks, displayLines } = require("../../../core/excerpt");
const { t, language } = require("../../../../orbit-core/runtime/i18n");
const { formatFrequency } = require("../../../../orbit-core/ui/pickers");
const { PRIORITIES } = require("../../../core/constants");
const graph = require("../../../core/task-graph");

const VIEW_TYPE = "orbit-board";
const DRAG_TYPE = "application/x-orbit-board-task";
// The fields of a task that the task editor reads and writes.
const TASK_FIELDS = ["title", "description", "status", "priority", "labels", "project", "cycle", "due", "parentId", "blockedBy", "rank", "archived"];
const STATUS_LABELS = {
  backlog: "Backlog", todo: "Todo", "in-progress": "In progress", "in-review": "In review",
  done: "Done", canceled: "Canceled", archived: "Archived",
};
const DEFAULT_TASK = {
  title: "", description: "", status: "todo", priority: "none", labels: [], project: "", cycle: "", due: "",
  parentId: "", blockedBy: [], rank: 1024, archived: false,
};
const FIELD_LABELS = { parentId: "Parent task", blockedBy: "Blocked by", related: "Related tasks", links: "Related documents", due: "Due date" };

// A checkbox of a note (nativeKind "todo"), as opposed to a task of the task list: it keeps the Markdown of its note,
// so the Board changes only its title and its completion.
const isTodo = record => record?.nativeKind === "todo";

function element(parent, tag, className, text) {
  const node = parent.ownerDocument.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = t(String(text));
  parent.appendChild(node);
  return node;
}

function input(parent, type = "text", value = "") {
  const node = element(parent, "input");
  node.type = type;
  if (type === "checkbox") node.checked = Boolean(value);
  else node.value = String(value ?? "");
  return node;
}

function options(select, entries, value, preserveFocus = false) {
  const choices = entries.map((entry) => typeof entry === "string" ? [entry, entry] : entry);
  if (value && !choices.some(([id]) => id === value)) choices.push([value, t("Unavailable selection")]);
  const signature = JSON.stringify(choices);
  if (preserveFocus && select.ownerDocument.activeElement === select) return;
  if (select.dataset.options !== signature) {
    select.replaceChildren();
    for (const [id, text, disabled] of choices) {
      const option = element(select, "option", "", text);
      option.value = id;
      option.disabled = Boolean(disabled);
    }
    select.dataset.options = signature;
  }
  select.value = value;
}

function select(parent, entries, value) {
  const node = element(parent, "select");
  options(node, entries, value);
  return node;
}

function titleCase(value) {
  return STATUS_LABELS[value] || (value ? value[0].toUpperCase() + value.slice(1) : "None");
}

function same(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => same(value, b[index]));
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && same(a[key], b[key]));
}

function copy(value) {
  return JSON.parse(JSON.stringify(value));
}

function display(value) {
  if (value === undefined) return "Not set";
  if (typeof value === "string") return value || "—";
  return JSON.stringify(value, null, 2);
}

function dateTime(value) {
  if (!value) return t("Time unavailable");
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : String(value);
}

function taskTitle(record) {
  return friendly(record?.values?.title) || t("Untitled task");
}

// Record IDs and content hashes never show as labels.
function friendly(value) {
  return String(value ?? "").replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b[0-9a-f]{40,64}\b/gi, t("Reference"));
}
function richText(record, full = false) {
  const text = full ? record.source?.text || record.values.description || record.values.title : record.values.title;
  return String(text || "").replace(/<!--\s*orbit-[\s\S]*?-->/g, "").replace(/\s+\^orbit-[\w-]+(?=\s|$)/g, "");
}
// A checkbox's block rendered on its own as it reads in its note: the indentation a nested item or a continuation has in
// the note is removed, so it never turns into a code block, and code fences and $$ math keep both delimiters. Orbit's
// markers stay out.
function sourceMarkdown(record) {
  const text = record?.source?.text;
  if (typeof text !== "string" || !text.trim()) return richText(record, true);
  const source = normalize(text);
  return displayLines(source.split("\n"), [...new Set(blocks(source).map(block => block.type))]) || richText(record, true);
}
function renderMarkdown(app, parent, text, sourcePath, owner) {
  const target = element(parent, "div", "orbit-board-rich markdown-rendered");
  void Promise.resolve(renderSafePersonalMarkdown(app, text || "", target, sourcePath || "", owner)).catch(() => {
    target.textContent = t("Preview unavailable. Open the source to read this content.");
  });
  return target;
}
// Labels by ID for one list of tasks, built once per list and language: a dialog asks for several labels per refresh,
// and each listing sorts every task.
const entryCache = new WeakMap();
function entryLabels(records, fallback) {
  let byKind = entryCache.get(records);
  if (!byKind) entryCache.set(records, byKind = new Map());
  const key = `${fallback}:${language()}`;
  if (!byKind.has(key)) byKind.set(key, new Map(recordEntries(records, fallback)));
  return byKind.get(key);
}
// A unique label per task: its title, then its project (a task of the task list) or its note and line (a checkbox).
function recordEntries(records, fallback) {
  const entries = [...records].sort((a, b) => a.id.localeCompare(b.id));
  const counts = new Map(), used = new Set();
  return entries.map(record => {
    const title = friendly(record.values.title) || t(fallback);
    const context = record.source?.personal ? friendly(record.values.project || "") : record.source?.path ? `${friendly(record.source.path)}:${(record.source.line || 0) + 1}` : "";
    const label = context ? `${title} — ${context}` : title;
    let count = (counts.get(label) || 0) + 1, unique = count > 1 ? `${label} (${count})` : label;
    while (used.has(unique)) { count++; unique = `${label} (${count})`; }
    counts.set(label, count); used.add(unique);
    return [record.id, unique];
  });
}
function fieldLabel(field) {
  return t(FIELD_LABELS[field] || titleCase(field));
}
// How a stored value reads: tasks by their titles, documents by their names, statuses and priorities in words.
function fieldValue(field, value, snapshot = {}) {
  const lookup = id => (snapshot.tasks ? entryLabels(snapshot.tasks, "Unavailable task").get(id) : null) || t("Unavailable task");
  const list = Array.isArray(value) ? value : value ? [value] : [];
  if (value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)) return t("None");
  if (field === "parentId") return lookup(value);
  if (field === "blockedBy" || field === "related") return list.map(lookup).join(t(", "));
  if (field === "links" || field === "note") return list.map(noteName).join(t(", "));
  if (field === "status" || field === "priority") return t(titleCase(value));
  if (field === "cycle") return friendly(formatFrequency(value));
  if (field === "labels") return list.map(friendly).join(t(", "));
  if (typeof value === "boolean") return t(value ? "Yes" : "No");
  return friendly(display(value));
}

// Keep every visible item, even when its parent is filtered, in another status, missing, or cyclic. Only parents in the
// same group decide the order and the indentation.
function hierarchy(records) {
  const byId = new Map(records.map(record => [record.id, record])), children = new Map(), seen = new Set(), result = [];
  for (const record of records) {
    const parentId = record.values.parentId;
    const parent = parentId !== record.id && byId.has(parentId) ? parentId : "";
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(record);
  }
  const walk = roots => {
    const pending = roots.map(record => [record, 0]).reverse();
    while (pending.length) {
      const [record, depth] = pending.pop();
      if (seen.has(record.id)) continue; seen.add(record.id); result.push({ record, depth });
      pending.push(...(children.get(record.id) || []).map(child => [child, depth + 1]).reverse());
    }
  };
  walk(children.get("") || []);
  for (const record of records) if (!seen.has(record.id)) walk([record]);
  return result;
}

// A filter's values: a list, or one text that holds several values on separate lines.
const filterList = value => Array.isArray(value) ? value : value ? String(value).split("\n").filter(Boolean) : [];
// Due date filters: overdue (open tasks only), due today, due within the next 7 days, no due date.
function dueMatch(value, kinds) {
  const today = localDay(), soon = new Date(); soon.setDate(soon.getDate() + 7);
  const due = value.due || "", week = localDay(soon);
  return kinds.some(kind => kind === "none" ? !due : kind === "overdue" ? isOverdue(value) : kind === "today" ? due === today : kind === "week" ? Boolean(due) && due >= today && due <= week : false);
}

// The Tasks filters ({ status, priority, labels, project, due, query }). Archived is a status: the status filter's
// Archived lists archived tasks, and every view without it hides them.
function matches(task, filters = {}) {
  const value = task.values;
  const statuses = filterList(filters.status), archived = statuses.includes("archived");
  if (value.archived ? !archived : statuses.length && !statuses.includes(value.status)) return false;
  for (const key of ["priority", "project"]) {
    const list = filterList(filters[key]);
    if (list.length && !list.includes(key === "priority" ? value.priority || "none" : value[key] || "")) return false;
  }
  const labels = filterList(filters.labels);
  if (labels.length && !(value.labels || []).some(label => labels.includes(label))) return false;
  const due = filterList(filters.due);
  if (due.length && !dueMatch(value, due)) return false;
  const query = String(filters.query || "").trim().toLocaleLowerCase();
  // The note's path is searchable too, so a note's name finds the checkboxes written in it.
  return !query || [value.title, value.description, value.project, value.cycle, task.source?.path, ...(value.labels || [])]
    .some((part) => String(part || "").toLocaleLowerCase().includes(query));
}

// Tasks reachable from `id` through `linked(task)` (the IDs a task points at), at any depth, without `id` itself:
// subtasks through parentId, the tasks that wait for it through blockedBy.
function reachable(id, tasks, linked) {
  const found = new Set(), pending = [id];
  while (pending.length) {
    const from = pending.pop();
    for (const task of tasks) if (task.id !== id && !found.has(task.id) && linked(task).includes(from)) { found.add(task.id); pending.push(task.id); }
  }
  return found;
}
// A task's subtasks at any depth; none of them can become its parent.
const descendantsOf = (id, tasks) => reachable(id, tasks, task => [task.values.parentId]);

// The documents a task of the task list links (`links`). A checkbox links none: its note is its source.
function documentLinks(record) {
  return record?.source?.personal ? [...(record.values.links || [])] : [];
}
const noteName = path => friendly(String(path).split("/").at(-1).replace(/\.md$/i, ""));
// Whether a linked document is gone from the vault.
const missingNote = (app, path) => !app?.vault?.getAbstractFileByPath?.(path);

function rank(record) {
  return Number.isFinite(record.values.rank) ? record.values.rank : 0;
}

// When a task was created, for "Newest first": its `createdAt`, else a rank that is a timestamp, else nothing.
// [known, value]: tasks with a time come first, newest first; the others follow by rank, the highest first.
function createdKey(record) {
  const at = Date.parse(record.values?.createdAt || "");
  if (Number.isFinite(at)) return [0, at];
  const value = rank(record);
  return Math.abs(value) >= 1e11 ? [0, Math.abs(value)] : [1, value];
}
function newerFirst(a, b) {
  const [ka, va] = createdKey(a), [kb, vb] = createdKey(b);
  return ka - kb || vb - va;
}

// Each sort key has its own direction (most urgent, earliest due, newest and A to Z first); `direction` "asc" or "desc"
// may reverse it (Manual order has none), and tasks without a priority or a due date stay last either way. "updated"
// needs the caller's clock. Ties go newest first, then by rank.
const NATURAL_ORDER = { priority: "desc", due: "asc", updated: "desc", title: "asc", created: "desc" };
function compareTasks(sortBy, updatedAt, direction) {
  const titles = sortBy === "title" ? collator() : null, sign = direction && NATURAL_ORDER[sortBy] && direction !== NATURAL_ORDER[sortBy] ? -1 : 1;
  return (a, b) => {
    let order = 0;
    if (sortBy === "priority") {
      const pa = PRIORITIES.indexOf(a.values.priority), pb = PRIORITIES.indexOf(b.values.priority);
      order = Number(pa <= 0) - Number(pb <= 0) || sign * (pb - pa);
    }
    if (sortBy === "due") order = Number(!a.values.due) - Number(!b.values.due) || sign * String(a.values.due || "").localeCompare(String(b.values.due || ""));
    if (sortBy === "updated" && updatedAt) order = sign * (updatedAt(b) - updatedAt(a));
    if (sortBy === "rank") order = rank(a) - rank(b);
    if (titles) order = sign * titles.compare(friendly(a.values.title), friendly(b.values.title));
    if (sortBy === "created") order = sign * newerFirst(a, b);
    return order || newerFirst(a, b) || rank(a) - rank(b) || a.id.localeCompare(b.id);
  };
}
// Names sort the way the interface language reads them (pinyin order in Chinese), with numbers in numeric order.
function collator() {
  try { return new Intl.Collator(language() === "en" ? "en" : "zh-CN", { numeric: true, sensitivity: "base" }); }
  catch { return { compare: (a, b) => String(a).localeCompare(String(b)) }; }
}

function between(before, after) {
  const low = before ? rank(before) : null;
  const high = after ? rank(after) : null;
  const value = low === null ? (high === null ? 1024 : high - 1024) : high === null ? low + 1024 : low / 2 + high / 2;
  if (!Number.isFinite(value) || (low !== null && value <= low) || (high !== null && value >= high)) {
    throw new Error("These ranks have no space between them. Edit a task's Rank to separate them, then retry.");
  }
  return value;
}

function nextRank(tasks) {
  const maximum = tasks.reduce((value, task) => Math.max(value, rank(task)), 0);
  return between({ values: { rank: maximum } }, null);
}

// The rank of a new task: before every other, so it comes first in Manual order.
function firstRank(tasks) {
  const minimum = tasks.reduce((value, task) => Math.min(value, rank(task)), 0);
  return between(null, { values: { rank: minimum } });
}

function changedFields(base, draft) {
  return Object.fromEntries(Object.entries(draft).filter(([key, value]) => !same(base[key], value)));
}

function assertUnchanged(base, current, fields) {
  const changed = fields.filter((field) => !same(base[field], current[field]));
  if (changed.length) {
    throw new Error(t("Changed elsewhere: {fields}. Your inputs are kept. Review the latest values and explicitly reload before saving.", { fields: changed.map(fieldLabel).join(", ") }));
  }
}

module.exports = {
  VIEW_TYPE, DRAG_TYPE, TASK_FIELDS, STATUS_LABELS, DEFAULT_TASK, isTodo, reachable, descendantsOf, documentLinks, noteName, missingNote,
  element, input, options, select, titleCase, same, copy, display, dateTime, taskTitle, friendly, richText, sourceMarkdown, renderMarkdown,
  recordEntries, fieldLabel, fieldValue, hierarchy, matches, rank, compareTasks, collator, between, nextRank, firstRank, changedFields, assertUnchanged,
};

// Inline errors, due dates, subtask progress and the jump to a task's place in its note.

// Localized, ID-free text for an inline status line. Untranslated low-level text falls back to a generic message.
function errorText(error) {
  const source = error instanceof Error ? error.message : "The action could not be completed.";
  // Placeholders of a coded error come from error.values.
  const message = t(source, error instanceof Error && error.values && typeof error.values === "object" ? error.values : {});
  const localized = message !== source || language() === "en" || /[㐀-鿿]/u.test(message);
  return friendly(localized ? message : t("The action could not be completed. Review the current item and diagnostics before retrying; your input is kept."));
}
function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function isOverdue(values) {
  return Boolean(values?.due) && values.due < localDay() && !["done", "canceled"].includes(values.status);
}
// Month and day in the current year, the full date otherwise; the interface language decides the format.
function dueLabel(value) {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value || "");
  if (!match) return friendly(value);
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  try { return date.toLocaleDateString(language() === "en" ? "en-US" : "zh-CN", { month: "short", day: "numeric", ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) }); }
  catch { return value; }
}
// The record service's progress; the fallback counts the subtasks that are neither canceled nor archived.
function subtaskProgress(task, tasks = []) {
  if (Number.isFinite(task.progress?.total) && Number.isFinite(task.progress?.done)) return { done: task.progress.done, total: task.progress.total };
  const children = tasks.filter(record => record.id !== task.id && record.values.parentId === task.id && record.values.status !== "canceled" && !record.values.archived);
  return { done: children.filter(record => record.values.status === "done").length, total: children.length };
}
// Every task has one place to jump to: its block in the task list, or its checkbox line in its note.
function taskLocation(record) {
  return record?.source?.path ? "source" : "";
}
async function openTaskLocation(plugin, record) {
  if (!record?.source?.path) throw new Error("This task has no source document.");
  const api = plugin.provider();
  if (!api) throw new Error("Enable Orbit Personal first.");
  return api.workspace.openSource(record.id);
}
Object.assign(module.exports, { errorText, localDay, isOverdue, dueLabel, subtaskProgress, taskLocation, openTaskLocation });

// Tinted chips, menus and the click-versus-selection check.
// The kit's tinted pill (orbit-ui-chip) for a state or a priority; text is translated unless raw (the person's own text
// such as labels). `options` is { raw, className }, or `true` for raw.
function chip(parent, text, tone = "gray", options = {}) {
  const { raw = false, className = "" } = typeof options === "boolean" ? { raw: options } : options || {};
  const node = element(parent, "span", `orbit-ui-chip${className ? ` ${className}` : ""}`);
  if (raw) node.textContent = String(text ?? ""); else node.textContent = t(String(text ?? ""));
  node.dataset.tone = tone; return node;
}
// Entries: { title, icon, action, disabled, checked, warning, label } or "separator"; `label` shows the person's text
// as it is. Opens at the pointer, or under the anchor when the keyboard activated it. Failures go to the view's status
// line.
function openMenu(plugin, entries, event, anchor, view = null) {
  if (typeof Menu !== "function") return null;
  const menu = new Menu();
  let separated = true;
  for (const entry of entries) {
    if (entry === "separator") { if (!separated) menu.addSeparator(); separated = true; continue; }
    separated = false;
    menu.addItem(item => {
      item.setTitle(entry.label ?? t(entry.title));
      if (entry.icon) item.setIcon(entry.icon);
      if (entry.checked !== undefined) item.setChecked?.(Boolean(entry.checked));
      if (entry.disabled) item.setDisabled?.(true);
      if (entry.warning) item.setWarning?.(true);
      item.onClick(() => { if (!entry.disabled) void plugin.run(entry.title, entry.action, null, view); });
    });
  }
  const box = anchor?.getBoundingClientRect?.();
  if (event && event.detail !== 0 && (event.clientX || event.clientY)) menu.showAtMouseEvent(event);
  else if (box) menu.showAtPosition({ x: box.left, y: box.bottom + 4 }, anchor.ownerDocument);
  return menu;
}
// A click that ends a text selection inside the node is reading, not navigation.
function selectionWithin(node) {
  const selection = node?.ownerDocument?.getSelection?.();
  return Boolean(selection && !selection.isCollapsed && node.contains(selection.anchorNode));
}
Object.assign(module.exports, { chip, openMenu, selectionWithin });

// The kit's list rows (`orbit-ui-list`, in the record service's stylesheet): the related items of a task (subtasks,
// documents, prerequisites, related tasks) as one uniform row each, in their stored order: a grip that shows on hover,
// a leading checkbox or icon, the title (opens the item), a meta line, a status chip, then ⋯ and × on hover. A list
// with `onMove` sorts by drag (from the grip; one accent line shows where the row lands; Escape cancels) and by keyboard
// (Move up and Move down in the row's ⋯ menu, also Alt+Arrow on a focused row). `onMove(ids, id)` receives the whole
// new order and the moved ID; `onRemove(id)` removes one. Rows: { id, check: { checked, disabled, label, onChange },
// icon, title (text) or render(node), hint, onOpen, openLabel, meta, chip: { text, tone }, sortable, removable, status }.
// Failures of onMove, onRemove and onChange go to `run(label, action, control)`.
let listSerial = 0;
function sortableList(plugin, parent, { rows = [], run, onMove, onRemove, removeLabel = "Remove", focusKey = "list", empty = "", className = "" } = {}) {
  const doc = parent.ownerDocument, list = element(parent, "div", `orbit-ui-list${className ? ` ${className}` : ""}`);
  list.setAttribute("role", "list");
  const type = `application/x-orbit-list-${++listSerial}`, ids = rows.map(row => row.id);
  const act = (label, action, control) => run ? run(label, action, control) : plugin.run(label, action, control);
  const sortable = row => Boolean(onMove) && rows.length > 1 && row.sortable !== false;
  const moveTo = (id, index) => {
    const from = ids.indexOf(id), order = ids.filter(item => item !== id);
    const to = Math.max(0, Math.min(order.length, index));
    order.splice(to, 0, id);
    if (from === order.indexOf(id)) return;
    act("Change order", () => onMove(order, id));
  };
  let dragged = null, line = null;
  const clear = () => { line?.remove(); for (const node of list.querySelectorAll(".is-dragging")) node.classList.remove("is-dragging"); dragged = null; };
  for (const [index, row] of rows.entries()) {
    const item = element(list, "div", "orbit-ui-list-row");
    item.setAttribute("role", "listitem"); item.dataset.id = row.id;
    if (row.status) item.dataset.status = row.status;
    item.classList.toggle("is-unavailable", Boolean(row.unavailable));
    const movable = sortable(row);
    if (movable) {
      const grip = element(item, "span", "orbit-ui-list-grip");
      setIcon(grip, "grip-vertical"); grip.setAttribute("aria-hidden", "true"); grip.title = t("Drag to reorder");
      // Only the grip starts a drag, so selecting a title's text or clicking a control never moves the row.
      item.addEventListener("pointerdown", event => { item.draggable = Boolean(event.target.closest?.(".orbit-ui-list-grip")); });
      item.addEventListener("dragstart", event => {
        if (!item.draggable || !event.dataTransfer) { event.preventDefault(); return; }
        dragged = row.id; event.dataTransfer.setData(type, row.id); event.dataTransfer.effectAllowed = "move";
        item.classList.add("is-dragging");
      });
      // A drag cancelled by Escape or dropped elsewhere changes nothing.
      item.addEventListener("dragend", () => { item.draggable = false; clear(); });
    } else if (onMove && rows.length > 1) element(item, "span", "orbit-ui-list-grip is-placeholder").setAttribute("aria-hidden", "true");
    if (row.check) {
      const check = input(item, "checkbox", row.check.checked); check.className = "orbit-ui-list-check";
      check.disabled = Boolean(row.check.disabled); check.setAttribute("aria-label", row.check.label || row.hint || "");
      check.dataset.focusKey = `${focusKey}-${row.id}-check`;
      check.addEventListener("change", () => act("Toggle task", () => row.check.onChange(check.checked), check));
    } else if (row.icon) setIcon(element(item, "span", "orbit-ui-list-icon"), row.icon);
    const title = element(item, row.onOpen ? "button" : "span", "orbit-ui-list-title");
    if (row.onOpen) { title.type = "button"; title.addEventListener("click", () => act(row.openLabel || "Open details", () => row.onOpen(row.id))); }
    title.dataset.focusKey = `${focusKey}-${row.id}-open`;
    if (row.hint) title.title = row.hint;
    const text = element(title, "span", "orbit-ui-list-text");
    // Rendered Markdown inside the title button must not nest active controls.
    if (typeof row.render === "function") row.render(text)?.setAttribute?.("inert", "");
    else text.textContent = String(row.title ?? "");
    if (row.meta) element(title, "span", "orbit-ui-list-meta").textContent = row.meta;
    if (row.chip?.text) chip(item, row.chip.text, row.chip.tone || "gray", { raw: true, className: "orbit-ui-list-chip" });
    const actions = element(item, "span", "orbit-ui-list-actions");
    const entries = [
      movable && { title: "Move up", icon: "arrow-up", disabled: index === 0, action: () => moveTo(row.id, index - 1) },
      movable && { title: "Move down", icon: "arrow-down", disabled: index === rows.length - 1, action: () => moveTo(row.id, index + 1) },
      movable && onRemove && row.removable !== false && "separator",
      onRemove && row.removable !== false && { title: removeLabel, icon: "x", action: () => act(removeLabel, () => onRemove(row.id)) },
    ].filter(Boolean);
    if (movable) {
      const more = kit.iconButton(actions, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: event => openMenu(plugin, entries, event, more) });
      more.classList.add("orbit-ui-list-more-btn"); more.setAttribute("aria-haspopup", "menu");
      more.dataset.focusKey = `${focusKey}-${row.id}-more`;
      item.addEventListener("contextmenu", event => { if (event.target.closest?.("a, input")) return; event.preventDefault(); openMenu(plugin, entries, event, more); });
      item.addEventListener("keydown", event => {
        const arrow = event.altKey && /^Arrow(Up|Down)$/.exec(event.key);
        if (!arrow) return;
        event.preventDefault(); moveTo(row.id, index + (/Up$/.test(event.key) ? -1 : 1));
      });
    }
    if (onRemove && row.removable !== false) {
      const label = t("Remove {name}", { name: row.title || "" });
      const remove = kit.iconButton(actions, { icon: "x", label, size: "small", onClick: () => act(removeLabel, () => onRemove(row.id), remove) });
      remove.classList.add("orbit-ui-list-remove");
      remove.dataset.focusKey = `${focusKey}-${row.id}-remove`;
    }
  }
  if (!rows.length && empty) element(list, "p", "orbit-ui-list-empty", empty);
  if (!onMove || rows.length < 2) return list;
  // Drop targets: the line sits between rows at the pointer's half of the row below it.
  const slot = event => {
    const items = [...list.children].filter(node => node.classList?.contains("orbit-ui-list-row") && node.dataset.id !== dragged);
    const index = items.findIndex(node => { const box = node.getBoundingClientRect(); return event.clientY < box.top + box.height / 2; });
    return { items, index: index < 0 ? items.length : index };
  };
  list.addEventListener("dragover", event => {
    if (!dragged || !event.dataTransfer?.types?.includes?.(type)) return;
    event.preventDefault(); event.dataTransfer.dropEffect = "move";
    const { items, index } = slot(event), below = items[index], above = items[index - 1];
    line ||= Object.assign(doc.createElement("div"), { className: "orbit-ui-drop-line" });
    if (line.parentNode !== list) list.appendChild(line);
    line.style.top = `${Math.max(0, below ? below.offsetTop - 1 : above ? above.offsetTop + above.offsetHeight - 1 : 0)}px`;
  });
  list.addEventListener("dragleave", event => { if (!list.contains(event.relatedTarget)) line?.remove(); });
  list.addEventListener("drop", event => {
    if (!dragged || !event.dataTransfer?.types?.includes?.(type)) return;
    event.preventDefault();
    const id = dragged, { index } = slot(event);
    clear();
    moveTo(id, index);
  });
  return list;
}
Object.assign(module.exports, { sortableList });

// Relations between tasks: parent, subtasks, related tasks and prerequisites, in the dialogs and on the whiteboard.
// Whether a task stores `related`: a task of the task list does, a checkbox of a note does not.
const holdsRelated = record => Boolean(record?.source?.personal);
// Plain text of a title for messages.
const plainTitleOf = record => taskTitle(record).replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (match, target, alias) => alias || target)
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`/g, "").trim();
// The tasks with a dialog's unsaved task in place of its stored version (or added, for a new task), and the subtasks it
// would adopt pointing at it, so the checks see the relations as they would be after saving.
function draftTasks(tasks, draft, adopted = []) {
  if (!draft) return tasks;
  const ids = new Set(adopted), found = tasks.some(task => task.id === draft.id);
  const merged = tasks.map(task => task.id === draft.id ? { ...task, values: { ...task.values, ...draft.values } }
    : ids.has(task.id) ? { ...task, values: { ...task.values, parentId: draft.id } } : task);
  return found ? merged : [...merged, { id: draft.id, nativeKind: "task", source: { personal: true }, values: { parentId: "", blockedBy: [], related: [], ...draft.values } }];
}
// Why the edge `kind` from `from` to `to` cannot be added (task-graph.js: `parent` makes `to` a subtask of `from`,
// `blocks` makes `to` wait for `from`, `related` relates them), or "" when it can. A related edge needs one of the two
// tasks to be a task of the task list, which stores it. `tasks` may come from draftTasks.
function relationRefusal(snapshot, kind, from, to, tasks = snapshot.tasks) {
  const reason = graph.refusal(tasks, kind, from, to);
  if (reason) return t(reason);
  if (kind !== "related") return "";
  const find = id => tasks.find(task => task.id === id), source = find(from), target = find(to);
  if (graph.relatedOf(source).includes(to) || graph.relatedOf(target).includes(from)) return "";
  return [source, target].some(holdsRelated) ? "" : t("Checkboxes of notes cannot hold related tasks.");
}
// One relation edit as an idempotent set operation on one field of one task (parentId, blockedBy or related): `change`
// maps the field's current value to the new one. Every task of the task list carries the revision of the whole list, so
// a write refused as changed reads the task again and applies the same operation while the field still holds what was
// displayed (`shown`, when given); at most two retries. Returns false when nothing changed.
async function editRelation(plugin, id, field, change, shown) {
  for (let attempt = 0; ; attempt++) {
    const api = await plugin.readyProvider(true), task = api.get("task", id);
    if (!task) throw new Error("This task is no longer available.");
    const current = field === "parentId" ? task.values.parentId || "" : [...(task.values[field] || [])];
    if (shown !== undefined && !same(current, shown)) throw new Error(t("“{title}” changed since it was displayed. Review it and try again.", { title: plainTitleOf(task) }));
    const next = change(current);
    if (same(next, current)) return false;
    try { await api.workspace.updateTask(id, { [field]: next }, { expectedHeads: task.heads }); return true; }
    catch (error) { if (attempt >= 2 || !/changed/i.test(String(error?.message || ""))) throw error; }
  }
}
// Adds the edge `kind` from `from` to `to`: the subtask's parentId, the waiting task's blockedBy, or `related` on the
// first of the two tasks that can hold it. Refusals throw readable messages.
async function addRelation(plugin, kind, from, to) {
  const snapshot = plugin.snapshot(), refused = relationRefusal(snapshot, kind, from, to);
  if (refused) throw new Error(refused);
  const find = id => snapshot.tasks.find(task => task.id === id);
  if (kind === "parent") return editRelation(plugin, to, "parentId", () => from, find(to).values.parentId || "");
  if (kind === "blocks") return editRelation(plugin, to, "blockedBy", list => list.includes(from) ? list : [...list, from]);
  const [store, other] = [[from, to], [to, from]].find(([id]) => holdsRelated(find(id))) || [];
  if (!store) throw new Error(t("Checkboxes of notes cannot hold related tasks."));
  return editRelation(plugin, store, "related", list => list.includes(other) ? list : [...list, other]);
}
// Removes an edge from the task that stores it; a related edge may be stored on either side.
async function removeRelation(plugin, kind, from, to) {
  if (kind === "parent") return editRelation(plugin, to, "parentId", value => value === from ? "" : value);
  if (kind === "blocks") return editRelation(plugin, to, "blockedBy", list => list.filter(id => id !== from));
  const snapshot = plugin.snapshot(), find = id => snapshot.tasks.find(task => task.id === id);
  const store = (find(from)?.values?.related || []).includes(to) ? from : to, other = store === from ? to : from;
  return editRelation(plugin, store, "related", list => list.filter(id => id !== other));
}
// The tasks related to `record` in either direction (the record service's `relatedIds` hold both).
function relatedTasks(snapshot, record) {
  return graph.relatedOf(record);
}
Object.assign(module.exports, { relatedTasks, holdsRelated, draftTasks, relationRefusal, editRelation, addRelation, removeRelation, plainTitleOf });
