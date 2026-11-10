"use strict";

// Shared Board constants and DOM/format helpers used by several panels and modals.
const { MarkdownRenderer, Menu, setIcon } = require("obsidian");
const { normalize, blocks, displayLines } = require("../../orbit-collab-core/excerpt");
const { canEdit } = require("../../orbit-collab-core/permissions");
const { t, language } = require("../../orbit-collab-core/i18n");
const relevance = require("../../orbit-collab-core/relevance");
const { PRIORITIES, safeNotePath } = require("./core");

const VIEW_TYPE = "orbit-board";
const DRAG_TYPE = "application/x-orbit-board-task";
const OTHER_ASSIGNEES = "@unregistered";
const TASK_FIELDS = [
  "title", "description", "status", "assignee", "priority", "labels", "project",
  "cycle", "due", "note", "decisionId", "blockedBy", "rank", "archived", "parentId", "permission",
];
const CORE_STATUSES = ["todo", "in-progress", "in-review", "done"];
// Lifecycle lanes Tasks shows only on request (View options, or the status filter).
const SECONDARY_STATUSES = ["backlog", "canceled"];
// Scanned records that are not tasks: mentions and decision requests (Mentions & requests).
const MENTION_KINDS = ["mention", "request"];
const PERMISSION_LABELS = { team: "Team", participants: "Participants", owner: "Owner only" };
const FILTER_FIELDS = ["assignee", "status", "priority", "label", "project", "cycle", "query"];
const STATUS_LABELS = {
  backlog: "Backlog", todo: "Todo", "in-progress": "In progress", "in-review": "In review",
  done: "Done", canceled: "Canceled", archived: "Archived",
};
const DEFAULT_TASK = {
  title: "", description: "", status: "todo", assignee: "", priority: "none",
  labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [],
  rank: 1024, archived: false, parentId: "", permission: "team",
};

function element(parent, tag, className, text) {
  const node = parent.ownerDocument.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = t(String(text));
  parent.appendChild(node);
  return node;
}

function button(parent, text, onClick, className = "") {
  const node = element(parent, "button", className, text);
  node.type = "button";
  if (onClick) node.addEventListener("click", onClick);
  return node;
}

function asyncButton(plugin, parent, text, action, className = "") {
  const node = button(parent, text, () => { void plugin.run(text, action, node); }, className);
  return node;
}

function iconButton(plugin, parent, icon, label, action, className = "") {
  // The label names the action in inline errors (label, colon, message); the button itself shows only the icon.
  const control = button(parent, "", () => { void plugin.run(label, action, control); }, `orbit-board-icon-button clickable-icon${className ? ` ${className}` : ""}`);
  setIcon(control, icon); control.title = t(label); control.setAttribute("aria-label", t(label)); return control;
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

function property(parent, name, help, wide = false) {
  const wrap = element(parent, "label", `orbit-board-property${wide ? " is-wide" : ""}`);
  element(wrap, "span", "orbit-board-property-name", name);
  if (help) element(wrap, "span", "orbit-board-help", help);
  return wrap;
}

function titleCase(value) {
  return STATUS_LABELS[value] || (value ? value[0].toUpperCase() + value.slice(1) : "None");
}

function conflicted(record) {
  return Object.keys(record?.conflicts || {}).length > 0;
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

function short(value, length = 140) {
  const text = display(value);
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

function dateTime(value) {
  if (!value) return t("Time unavailable");
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : String(value);
}

function taskTitle(record) {
  return friendly(record?.values?.title) || t(conflicted(record) ? "Task needs resolution" : "Untitled task");
}

// Never use journal IDs, document hashes or generated filenames as UI labels.
function friendly(value) {
  return String(value ?? "").replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b[0-9a-f]{40,64}\b/gi, t("Reference"));
}
function sourceLabel(record) {
  return record?.source?.managed ? taskTitle(record) : friendly(record?.source?.path || record?.values?.note || "");
}
function richText(record, full = false) {
  const text = full ? record.source?.text || record.values.description || record.values.title : record.values.title;
  return String(text || "").replace(/<!--\s*orbit-[\s\S]*?-->/g, "").replace(/\s+\^orbit-[\w-]+(?=\s|$)/g, "");
}
// A source block (a mention, an inline todo line) rendered on its own as it reads in its note (R7): the indentation a
// nested item or continuation has in the note is removed, so it never turns into a code block, and code fences and $$
// math keep both delimiters. Orbit markers stay out.
function sourceMarkdown(record) {
  const text = record?.source?.text;
  if (typeof text !== "string" || !text.trim()) return richText(record, true);
  const source = normalize(text);
  return displayLines(source.split("\n"), [...new Set(blocks(source).map(block => block.type))]) || richText(record, true);
}
function renderMarkdown(app, parent, text, sourcePath, owner) {
  const target = element(parent, "div", "orbit-board-rich markdown-rendered");
  void Promise.resolve(MarkdownRenderer.render(app, text || "", target, sourcePath || "", owner)).then(() => tidyMentions(target), () => {
    target.textContent = t("Preview unavailable. Open the source to read this content.");
  });
  return target;
}
// Chinese text puts no space before full-width punctuation: "@Alice ：" reads "@Alice：", and a mention drawn as a
// circle never leaves an orphaned gap before "：". Only whitespace next to a rendered mention pill changes.
const FULL_WIDTH_AFTER = /^\s+(?=[：，。；、！？）】」』])/u, FULL_WIDTH_BEFORE = /(?<=[（【「『])\s+$/u;
function tidyMentions(root) {
  for (const mention of root?.querySelectorAll?.(".orbit-mention") || []) {
    const next = mention.nextSibling, previous = mention.previousSibling;
    if (next?.nodeType === 3 && FULL_WIDTH_AFTER.test(next.textContent)) next.textContent = next.textContent.replace(FULL_WIDTH_AFTER, "");
    if (previous?.nodeType === 3 && FULL_WIDTH_BEFORE.test(previous.textContent)) previous.textContent = previous.textContent.replace(FULL_WIDTH_BEFORE, "");
  }
}
// Labels by ID for one record list (a snapshot's tasks or decisions), built once per list, fallback and language: a
// dialog asks for several labels per refresh, and each listing sorts every record.
const entryCache = new WeakMap();
function entryLabels(records, fallback) {
  let byKind = entryCache.get(records);
  if (!byKind) entryCache.set(records, byKind = new Map());
  const key = `${fallback}:${language()}`;
  if (!byKind.has(key)) byKind.set(key, new Map(recordEntries(records, fallback)));
  return byKind.get(key);
}
function recordEntries(records, fallback) {
  const entries = [...records].sort((a, b) => a.id.localeCompare(b.id));
  const counts = new Map(), used = new Set();
  return entries.map(record => {
    const title = friendly(record.values.title) || t(fallback);
    const context = record.source?.managed ? record.values.project : sourceLabel(record) && `${sourceLabel(record)}:${(record.source?.line || 0) + 1}`;
    const label = context ? `${title} — ${context}` : title;
    let count = (counts.get(label) || 0) + 1, unique = count > 1 ? `${label} (${count})` : label;
    while (used.has(unique)) { count++; unique = `${label} (${count})`; }
    counts.set(label, count); used.add(unique);
    return [record.id, `${unique}${conflicted(record) ? ` · ${t("Conflict")}` : ""}`];
  });
}
function fieldLabel(field) {
  return t({ parentId: "Parent task", decisionId: "Linked decision", taskId: "Linked task", blockedBy: "Blocked by", permission: "Permissions", assignee: "Assigned to", due: "Due date" }[field] || titleCase(field));
}
function fieldValue(field, value, snapshot = {}, record) {
  const lookup = (records, id, fallback) => (records ? entryLabels(records, fallback).get(id) : null) || t(fallback);
  if (["parentId", "taskId"].includes(field)) return value ? lookup(snapshot.tasks, value, "Unavailable task") : t("None");
  if (field === "blockedBy") return (value || []).map(id => lookup(snapshot.tasks, id, "Unavailable task")).join(", ") || t("None");
  if (field === "decisionId") return value ? lookup(snapshot.decisions, value, "Unavailable decision") : t("None");
  if (field === "permission") return t(PERMISSION_LABELS[value] || "Team");
  if (field === "outcome") return value ? friendly(record?.values.options?.find(option => option.id === value)?.label) || t("Unavailable option") : t("Not finalized");
  if (field === "options") return (value || []).map(option => friendly(option.label)).join("\n");
  if (typeof value === "boolean") return t(value ? "Yes" : "No");
  return friendly(t(display(value)));
}
function canWriteTask(record, actor, resolve = false) {
  if (!record) return false;
  if (resolve && !record.conflicts?.permission && !record.conflicts?.owner) return canEdit({ ...record, conflicts: {} }, actor);
  return canEdit(record, actor);
}

// Keep every visible item, even when its parent is filtered, in another status,
// missing, or cyclic. Only same-group parents determine ordering/indentation.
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

function emptyFilters() {
  return Object.fromEntries(FILTER_FIELDS.map((field) => [field, ""]));
}

// Members by login, sorted, once per snapshot (snapshots are cached per data revision): every card's people line asks.
const memberCache = new WeakMap();
function memberEntries(snapshot) {
  if (memberCache.has(snapshot)) return memberCache.get(snapshot);
  const members = new Map();
  for (const member of snapshot.members) {
    if (!conflicted(member)) members.set(member.id, member.values.label || member.id);
  }
  // Source mentions are not membership records.
  if (snapshot.actor && !members.has(snapshot.actor)) members.set(snapshot.actor, snapshot.actor);
  const entries = [...members].sort(([a], [b]) => a.localeCompare(b)).map(([id, label]) => [id, label === id ? `@${id}` : `${label} · @${id}`]);
  memberCache.set(snapshot, entries);
  return entries;
}
// The same members as a Map from login to label, once per snapshot.
const memberMaps = new WeakMap();
function memberIndex(snapshot) {
  if (!memberMaps.has(snapshot)) memberMaps.set(snapshot, new Map(memberEntries(snapshot)));
  return memberMaps.get(snapshot);
}

function assigneesOf(task) {
  return task.assignees || (task.values.assignee ? [task.values.assignee] : []);
}

function hasOnlyUnregisteredAssignees(task, members) {
  const assigned = assigneesOf(task);
  return assigned.length > 0 && !assigned.some(id => members.has(id));
}

// What a snapshot knows about relations (relevance.js), built once per snapshot: the mentions a task converted or
// linked, and the documents assigned to each member.
const relationCache = new WeakMap();
function relations(snapshot) {
  let context = relationCache.get(snapshot);
  if (!context) {
    const tasks = snapshot.tasks || [], assigned = new Map();
    context = { converted: relevance.convertedMentions(tasks), assigned: login => {
      if (!assigned.has(login)) assigned.set(login, relevance.assignedDocuments(tasks, login));
      return assigned.get(login);
    } };
    relationCache.set(snapshot, context);
  }
  return context;
}

// The member filter. "Related to me" (@me) is relevance.md's rule for the record's kind; a member avatar lists the tasks
// assigned to that member and the mentions that name them in their own lines. `context` is relations(snapshot) plus
// `broadcast` (Mentions' "Include @all"). Other symbols (@unassigned aside) do not narrow.
function memberMatch(task, member, actor, context) {
  if (!member) return true;
  if (member === "@unassigned") return !assigneesOf(task).length;
  if (member.startsWith("@") && member !== "@me") return true;
  const login = member === "@me" ? actor : member;
  if (!login) return false;
  if (MENTION_KINDS.includes(task.nativeKind)) {
    return relevance.mentionRelated(task, login, { converted: context.converted, assignedDocuments: context.assigned(login), broadcast: context.broadcast === true });
  }
  return member === "@me" ? relevance.taskRelated(task, login) : assigneesOf(task).includes(login);
}

function matches(task, state, actor, context = {}) {
  const value = task.values;
  const f = state.filters;
  // Archived is a status: the status filter's Archived lists only archived tasks, and every other view hides them. Under
  // Archived, "Related to me" asks whether the task was related before it was archived.
  if (conflicted(task)) return false;
  if (f.status === "archived" ? !value.archived : value.archived) return false;
  if (!memberMatch(f.status === "archived" ? { ...task, values: { ...value, archived: false } } : task, f.assignee, actor, context)) return false;
  for (const key of ["status", "priority", "project", "cycle"]) {
    if (f[key] && !(key === "status" && f.status === "archived") && value[key] !== f[key]) return false;
  }
  if (f.label && !(value.labels || []).includes(f.label)) return false;
  const query = f.query.trim().toLocaleLowerCase();
  // The source path is searchable too, so a document's name or path finds the tasks written in it.
  return !query || [task.id, value.title, value.description, value.assignee, value.project, value.cycle, task.source?.path, value.note, ...(value.labels || [])]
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

// Documents a task links. Member task notes keep a list (`links`); other tasks have their single linked note, if it is
// not the task's own source.
function documentLinks(record) {
  if (record?.source?.personal) return [...(record.values.links || [])];
  const note = record?.values?.note;
  return note && note !== record.source?.path ? [note] : [];
}
const noteName = path => friendly(String(path).split("/").at(-1).replace(/\.md$/i, ""));

function rank(record) {
  return Number.isFinite(record.values.rank) ? record.values.rank : 0;
}

// When a task was created, for "Newest first": its `createdAt` (from 0.1.0), else a rank that is a timestamp (the
// bridge's default rank was Date.now() and is −Date.now() from 0.1.0), else nothing. [known, value]: tasks with a time
// come first, newest first; the others follow by rank, the highest (the latest added before 0.1.0) first.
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

// rank|priority|due are the shareable keys; "updated" needs the caller's clock (journal or file time) and "title" the UI
// language. Ties go newest first, then by rank.
function compareTasks(sortBy, updatedAt) {
  const titles = sortBy === "title" ? collator() : null;
  return (a, b) => {
    let order = 0;
    if (sortBy === "priority") order = PRIORITIES.indexOf(b.values.priority) - PRIORITIES.indexOf(a.values.priority);
    if (sortBy === "due") order = (a.values.due || "9999-99-99").localeCompare(b.values.due || "9999-99-99");
    if (sortBy === "updated" && updatedAt) order = updatedAt(b) - updatedAt(a);
    if (sortBy === "rank") order = rank(a) - rank(b);
    if (titles) order = titles.compare(friendly(a.values.title), friendly(b.values.title));
    return order || newerFirst(a, b) || rank(a) - rank(b) || a.id.localeCompare(b.id);
  };
}
// Names sort the way the UI language reads them (pinyin order in Chinese), with numbers in numeric order.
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
  const maximum = tasks.filter((task) => !conflicted(task)).reduce((value, task) => Math.max(value, rank(task)), 0);
  return between({ values: { rank: maximum } }, null);
}

// The rank of a new task: before every other, so it comes first in Manual order (0.1.0).
function firstRank(tasks) {
  const minimum = tasks.filter((task) => !conflicted(task)).reduce((value, task) => Math.min(value, rank(task)), 0);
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

function renderConflicts(parent, record, snapshot) {
  for (const [field, candidates] of Object.entries(record.conflicts || {})) {
    const detail = element(parent, "details", "orbit-board-conflict");
    element(detail, "summary", "", t("{field} · conflicting versions", { field: fieldLabel(field) }));
    for (const candidate of candidates) {
      element(detail, "p", "orbit-board-help", `${candidate.by || candidate.actor ? `@${candidate.by || candidate.actor}` : t("Unknown")} · ${dateTime(candidate.at)}`);
      element(detail, "pre", "orbit-board-plain", fieldValue(field, candidate.value, snapshot, record));
    }
  }
}

module.exports = {
  VIEW_TYPE, DRAG_TYPE, OTHER_ASSIGNEES, TASK_FIELDS, CORE_STATUSES, SECONDARY_STATUSES, MENTION_KINDS, relations, memberMatch, memberIndex,
  reachable, descendantsOf, documentLinks, noteName, PERMISSION_LABELS, FILTER_FIELDS, STATUS_LABELS, DEFAULT_TASK,
  element, button, asyncButton, iconButton, input, options, select, property, titleCase, conflicted, same, copy, display, short, dateTime,
  taskTitle, friendly, sourceLabel, richText, sourceMarkdown, renderMarkdown, recordEntries, fieldLabel, fieldValue, canWriteTask, hierarchy, emptyFilters,
  memberEntries, assigneesOf, hasOnlyUnregisteredAssignees, matches, rank, compareTasks, between, nextRank, firstRank, changedFields, assertUnchanged,
  renderConflicts,
};

// Tasks panel helpers: inline errors, compact due dates, subtask progress, the single jump target and assignee picking.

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
// Month and day in the current year, the full date otherwise; the UI language decides the format.
function dueLabel(value) {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value || "");
  if (!match) return friendly(value);
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  try { return date.toLocaleDateString(language() === "en" ? "en-US" : "zh-CN", { month: "short", day: "numeric", ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) }); }
  catch { return value; }
}
// Prefer the store's progress; the fallback also counts task-like children that are neither canceled nor archived.
function subtaskProgress(task, tasks = []) {
  if (Number.isFinite(task.progress?.total) && Number.isFinite(task.progress?.done)) return { done: task.progress.done, total: task.progress.total };
  const children = tasks.filter(record => record.id !== task.id && record.values.parentId === task.id && !MENTION_KINDS.includes(record.nativeKind)
    && record.values.status !== "canceled" && !record.values.archived);
  return { done: children.filter(record => record.values.status === "done").length, total: children.length };
}
// One jump per task: its member-document block, inline todo line or document task; a journal task falls back to its linked note.
function taskLocation(record) {
  return record?.source?.path ? "source" : record?.values?.note ? "note" : "";
}
async function openTaskLocation(plugin, record) {
  if (record.source?.path) {
    const api = plugin.provider();
    if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
    return api.workspace.openSource(record.id);
  }
  if (record.values.note) return plugin.openNote(record.values.note);
  throw new Error("This task has no source document.");
}
// Opens the member picker and saves against the displayed revision; `run` reports errors inline.
function pickAssignees(plugin, task, run) {
  const api = plugin.provider();
  const save = selected => run(async () => {
    const current = await plugin.readyProvider(true);
    if (!canEdit(current.get("task", task.id), current.getActor())) throw new Error("You do not have permission to edit this item.");
    await current.mutate("task", task.id, task.source ? { assignees: selected } : { assignee: selected[0] || "" }, { expectedHeads: task.heads });
  });
  if (task.source) api?.pickMembers(assigneesOf(task), save);
  else api?.pickMember(selected => save(selected ? [selected] : []), true);
}
// Small non-interactive icon whose text is visually hidden, instead of an aria-label tooltip.
function iconLabel(parent, className, glyph, text, hidden = true) {
  const node = element(parent, "span", className);
  setIcon(element(node, "span", "orbit-board-glyph"), glyph);
  element(node, "span", hidden ? "orbit-board-sr-only" : "", text);
  return node;
}
Object.assign(module.exports, { errorText, localDay, isOverdue, dueLabel, subtaskProgress, taskLocation, openTaskLocation, pickAssignees, iconLabel });

// Orbit Comments renders every discussion. Reacquire its API for each render: null while it is disabled, outdated or unloading.
const COMMENTS_MISSING = "Enable Orbit Comments to read and write comments.";
const retiredComments = new WeakSet();
function commentsApi(app) {
  const api = app?.plugins?.plugins?.["orbit-comments"]?.api;
  return api?.version === 1 && typeof api.renderDiscussion === "function" && !retiredComments.has(api) ? api : null;
}
// An unloading instance may still expose its API while it disposes the threads it rendered; never render through it again.
function retireComments(app) {
  const api = app?.plugins?.plugins?.["orbit-comments"]?.api;
  if (api && typeof api === "object") retiredComments.add(api);
}
// One muted line where a thread would be.
function commentsPlaceholder(parent) {
  return element(parent, "p", "orbit-board-comments-missing", COMMENTS_MISSING);
}
function relativeTime(at, now = Date.now()) {
  const time = Date.parse(at || "");
  if (!Number.isFinite(time)) return "";
  const seconds = Math.round((time - now) / 1000), size = Math.abs(seconds);
  if (size < 45) return t("Just now");
  const [unit, span] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600]].find(([, length]) => size >= length) || ["minute", 60];
  try { return new Intl.RelativeTimeFormat(language(), { numeric: "auto" }).format(Math.round(seconds / span), unit); }
  catch { return new Date(time).toLocaleString(); }
}
Object.assign(module.exports, { COMMENTS_MISSING, commentsApi, retireComments, commentsPlaceholder, relativeTime });

// Board UI kit helpers: tinted chips, overflow menus and click-versus-selection checks.
// A highlighter pill; text is translated unless raw (user content such as member names or values).
function chip(parent, text, tone = "gray", { raw = false, className = "" } = {}) {
  const node = element(parent, "span", `orbit-ui-chip${className ? ` ${className}` : ""}`);
  if (raw) node.textContent = String(text ?? ""); else node.textContent = t(String(text ?? ""));
  node.dataset.tone = tone; return node;
}
// Entries: { title, icon, action, disabled, checked, warning, label } or "separator"; `label` shows user text as is.
// Opens at the pointer, or under the anchor when the keyboard activated it. Failures go to the view's status line.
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
Object.assign(module.exports, { chip, openMenu, selectionWithin, tidyMentions, collator });

// Where a stored document path lives now (Identity's moves; the path itself while it exists or when nothing is known).
function followPath(api, path) {
  let next = null;
  try { next = typeof api?.moves?.resolve === "function" ? api.moves.resolve(path) : null; } catch { next = null; }
  return next && safeNotePath(next) ? next : path;
}
// Journal tasks (older builds) keep their related note in the journal; the Board shows it at its current path. Indexed
// tasks already come followed from the workspace.
function followTasks(api, tasks) {
  return tasks.map(task => {
    const note = task?.values?.note;
    if (task?.source || typeof note !== "string" || !note) return task;
    const next = followPath(api, note);
    return next === note ? task : { ...task, values: { ...task.values, note: next } };
  });
}
Object.assign(module.exports, { followPath, followTasks });

// The admin role (Orbit Identity 0.0.9+, feature-detected): whether the reader is one of the team's admins. An admin's
// write into another member's item goes out in a form every build reads (the journal writes it in the owner's name with
// an admin receipt), so it never waits for members' builds: `ready` is true for every admin. Never throws.
function adminState(app) {
  let api = null;
  try { api = app?.plugins?.plugins?.["orbit-identity"]?.api || null; } catch { api = null; }
  let admin = false;
  try { admin = api?.isAdmin?.() === true; } catch { admin = false; }
  return { admin, ready: admin, waiting: [] };
}
Object.assign(module.exports, { adminState });

// Orbit list rows (kit `orbit-ui-list`, Identity's stylesheet): the related items of a task (subtasks, documents,
// prerequisites, linked mentions) as one uniform row each, in their stored order: a grip that shows on hover, a leading
// checkbox or icon, the title (opens the item), a meta line, a status chip, people, then ⋯ and × on hover. A list with
// `onMove` sorts by drag (from the grip; one accent line shows where the row lands; Escape cancels) and by keyboard
// (Move up and Move down in the row's ⋯ menu, also Alt+Arrow on a focused row). `onMove(ids, id)` receives the whole
// new order and the moved ID; `onRemove(id)` unlinks one. Rows: { id, check: { checked, disabled, label, onChange },
// icon, title (text) or render(node), hint, onOpen, openLabel, meta, chip: { text, tone }, people: [login], sortable, removable,
// status }. Failures of onMove, onRemove and onChange go to `run(label, action, control)`.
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
    const title = row.onOpen ? button(item, "", () => act(row.openLabel || "Open details", () => row.onOpen(row.id)), "orbit-ui-list-title") : element(item, "span", "orbit-ui-list-title");
    title.dataset.focusKey = `${focusKey}-${row.id}-open`;
    if (row.hint) title.title = row.hint;
    const text = element(title, "span", "orbit-ui-list-text");
    // Rendered Markdown inside the title button must not nest active controls.
    if (typeof row.render === "function") row.render(text)?.setAttribute?.("inert", "");
    else text.textContent = String(row.title ?? "");
    if (row.meta) element(title, "span", "orbit-ui-list-meta").textContent = row.meta;
    if (row.chip?.text) chip(item, row.chip.text, row.chip.tone || "gray", { raw: true, className: "orbit-ui-list-chip" });
    if (row.people?.length) {
      const people = element(item, "span", "orbit-ui-list-people");
      for (const login of row.people.slice(0, 3)) plugin.provider?.()?.renderPerson?.(people, login);
      if (row.people.length > 3) element(people, "span", "orbit-ui-list-more", `+${row.people.length - 3}`);
    }
    const actions = element(item, "span", "orbit-ui-list-actions");
    const entries = [
      movable && { title: "Move up", icon: "arrow-up", disabled: index === 0, action: () => moveTo(row.id, index - 1) },
      movable && { title: "Move down", icon: "arrow-down", disabled: index === rows.length - 1, action: () => moveTo(row.id, index + 1) },
      movable && onRemove && row.removable !== false && "separator",
      onRemove && row.removable !== false && { title: removeLabel, icon: "x", action: () => act(removeLabel, () => onRemove(row.id)) },
    ].filter(Boolean);
    if (movable) {
      const more = button(actions, "", event => openMenu(plugin, entries, event, more), "orbit-ui-icon-btn mod-small orbit-ui-list-more-btn");
      setIcon(more, "more-horizontal"); more.title = t("More actions"); more.setAttribute("aria-label", more.title); more.setAttribute("aria-haspopup", "menu");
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
      const remove = button(actions, "", () => act(removeLabel, () => onRemove(row.id), remove), "orbit-ui-icon-btn mod-small orbit-ui-list-remove");
      setIcon(remove, "x"); remove.title = t(removeLabel); remove.setAttribute("aria-label", label);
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

// Task relations (0.1.0-dev.5): parent, subtasks, related tasks and prerequisites, in the dialogs and on the whiteboard.
const graph = require("../../orbit-collab-core/task-graph");
const RELATION_FIELDS = { parent: "parentId", blocks: "blockedBy", related: "related" };
// Whether a task stores `related`: member task blocks and front-matter tasks do; inline to-dos and journal tasks do not.
const holdsRelated = record => Boolean(record?.source && (record.source.managed || record.source.documentTask));
// Plain text of a title for messages.
const plainTitleOf = record => taskTitle(record).replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (match, target, alias) => alias || target)
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`/g, "").trim();
// The snapshot's tasks with a dialog's unsaved task in place of its stored version (or added, for a new task), and the
// subtasks it would adopt pointing at it, so the checks see the relations as they would be after saving.
function draftTasks(tasks, draft, adopted = []) {
  if (!draft) return tasks;
  const ids = new Set(adopted), found = tasks.some(task => task.id === draft.id);
  const merged = tasks.map(task => task.id === draft.id ? { ...task, values: { ...task.values, ...draft.values } }
    : ids.has(task.id) ? { ...task, values: { ...task.values, parentId: draft.id } } : task);
  return found ? merged : [...merged, { id: draft.id, conflicts: {}, values: { parentId: "", blockedBy: [], related: [], ...draft.values } }];
}
// Why the reader cannot add the edge `kind` from `from` to `to` (task-graph.js: `parent` makes `to` a subtask of
// `from`, `blocks` makes `to` wait for `from`, `related` relates them), or "" when they can: the graph's checks, then
// the permission to edit the task that stores the edge, and for a parent whose permission is owner or participants the
// permission to edit that parent. `tasks` may come from draftTasks.
function relationRefusal(snapshot, kind, from, to, tasks = snapshot.tasks) {
  const reason = graph.refusal(tasks, kind, from, to);
  if (reason) return t(reason);
  const find = id => tasks.find(task => task.id === id), source = find(from), target = find(to);
  // A task the dialog is still creating has no stored version yet; its creator will store it.
  const stored = record => snapshot.tasks.find(task => task.id === record.id), editable = record => !stored(record) || canEdit(stored(record), snapshot.actor);
  if (kind === "related") {
    if (graph.relatedOf(source).includes(to) || graph.relatedOf(target).includes(from)) return "";
    return [source, target].some(record => (!stored(record) || holdsRelated(stored(record))) && editable(record)) ? ""
      : t("Neither task can hold this relation for you: you may not edit them, or they are inline to-dos or older tasks.");
  }
  if (!editable(target)) return t("You may not edit “{title}”.", { title: plainTitleOf(target) });
  if (kind === "parent" && ["owner", "participants"].includes(source.values.permission) && !editable(source)) return t("You may not add subtasks to “{title}”.", { title: plainTitleOf(source) });
  return "";
}
// One relation edit as an idempotent set operation on one field of one task (parentId, blockedBy or related): `change`
// maps the field's current value to the new one. A task in a member task note changes its heads whenever another block
// of that note changes, so a write refused as changed reads the task again and applies the same operation while the
// field still holds what was displayed (`shown`, when given); at most two retries. Returns false when nothing changed.
async function editRelation(plugin, id, field, change, shown) {
  for (let attempt = 0; ; attempt++) {
    const api = await plugin.readyProvider(true), task = api.get("task", id);
    if (!task || conflicted(task)) throw new Error(t("The task is missing or has unresolved conflicts. Refresh and resolve it before moving."));
    if (!canEdit(task, api.getActor())) throw new Error(t("You may not edit “{title}”.", { title: plainTitleOf(task) }));
    const current = field === "parentId" ? task.values.parentId || "" : [...(task.values[field] || [])];
    if (shown !== undefined && !same(current, shown)) throw new Error(t("“{title}” changed since it was displayed. Review it and try again.", { title: plainTitleOf(task) }));
    const next = change(current);
    if (same(next, current)) return false;
    try { await api.mutate("task", id, { [field]: next }, { expectedHeads: task.heads }); return true; }
    catch (error) { if (attempt >= 2 || !/changed/i.test(String(error?.message || ""))) throw error; }
  }
}
// Adds the edge `kind` from `from` to `to` as the reader may: the subtask's parentId, the waiting task's blockedBy, or
// `related` on the first of the two tasks the reader may edit that can hold it. Refusals throw readable messages.
async function addRelation(plugin, kind, from, to) {
  const snapshot = plugin.snapshot(), refused = relationRefusal(snapshot, kind, from, to);
  if (refused) throw new Error(refused);
  const find = id => snapshot.tasks.find(task => task.id === id);
  if (kind === "parent") return editRelation(plugin, to, "parentId", () => from, find(to).values.parentId || "");
  if (kind === "blocks") return editRelation(plugin, to, "blockedBy", list => list.includes(from) ? list : [...list, from]);
  const [store, other] = [[from, to], [to, from]].find(([id]) => holdsRelated(find(id)) && canEdit(find(id), snapshot.actor)) || [];
  if (!store) throw new Error(t("Neither task can hold this relation for you: you may not edit them, or they are inline to-dos or older tasks."));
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
// The tasks related to `record` in either direction: what it stores, its `relatedIds` (the workspace's union, from
// 0.1.0-dev.5) and, without them, the tasks that store it.
function relatedTasks(snapshot, record) {
  const own = graph.relatedOf(record);
  const stored = Array.isArray(record?.relatedIds) ? [] : snapshot.tasks.filter(task => task.id !== record.id && (task.values?.related || []).includes(record.id)).map(task => task.id);
  return [...new Set([...own, ...stored])];
}
Object.assign(module.exports, { relatedTasks, RELATION_FIELDS, holdsRelated, draftTasks, relationRefusal, editRelation, addRelation, removeRelation, plainTitleOf });
