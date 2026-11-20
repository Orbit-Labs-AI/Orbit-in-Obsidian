"use strict";
// The task list and its quarter pages: notes that Orbit keeps, marked by the property `orbit_kind: tasks` (a quarter page
// adds `orbit_period: <YYYY>-Q<n>`). Their tasks are blocks inside one region, under six status sections:
//
//   <!-- orbit-tasks:begin -->
//   ## 待处理 <!-- orbit-status-section:todo -->
//
//   <!-- orbit-task:{"id":"…","title":"…",…} -->
//   - [ ] Title ^orbit-<id>
//
//   ↳ 父任务：[Parent](#^orbit-<parent id>) · 优先级：高 · 截止：2026-11-20 <!-- orbit-meta -->
//   <!-- orbit-content:begin -->
//   Description
//   <!-- orbit-content:end -->
//   <!-- orbit-task:end <id> -->
//   …
//   <!-- orbit-tasks:end -->
//
// This module reads and writes only those blocks; text outside them is never regenerated. Pure: text in, text out.
const { t } = require("../../orbit-core/runtime/i18n");
const { parseFenceOpen, isFenceClose } = require("../../orbit-core/markdown/fences");
const { safePath: safeNotePath } = require("../../orbit-core/storage/vault-paths");
const { place } = require("./store-layout");

function lineEndOffset(raw, pos) {
  if (raw.startsWith("\r\n", pos)) return pos + 2;
  if (raw[pos] === "\n" || raw[pos] === "\r") return pos + 1;
  return pos;
}

// Replaces fenced code lines (including opening/closing fence lines) with equal-length spaces, preserving all line
// endings and character offsets so task delimiter scanning skips fenced examples cleanly.
function maskFences(raw) {
  const source = String(raw ?? "");
  let out = "", pos = 0, fence = null;
  while (pos < source.length) {
    const lf = source.indexOf("\n", pos), cr = source.indexOf("\r", pos);
    let end, eolLen = 0;
    if (cr !== -1 && (lf === -1 || cr < lf)) { end = cr; eolLen = source[cr + 1] === "\n" ? 2 : 1; }
    else if (lf !== -1) { end = lf; eolLen = 1; }
    else end = source.length;
    const line = source.slice(pos, end), eol = source.slice(end, end + eolLen);
    if (fence) {
      out += " ".repeat(line.length) + eol;
      if (isFenceClose(line, fence)) fence = null;
    } else {
      const opened = parseFenceOpen(line);
      if (opened) { fence = opened; out += " ".repeat(line.length) + eol; }
      else out += line + eol;
    }
    pos = end + eolLen;
  }
  return out;
}

function hasUnclosedFence(text) {
  let fence = null;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (fence) { if (isFenceClose(line, fence)) fence = null; }
    else fence = parseFenceOpen(line);
  }
  return fence !== null;
}
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STATUSES = ["backlog", "todo", "in-progress", "in-review", "done", "canceled"];
const TITLES = ["Backlog", "To do", "In progress", "In review", "Done", "Canceled"];
const PRIORITIES = ["none", "low", "medium", "high", "urgent"];
// The fields of a task block's JSON, and nothing else.
const FIELDS = Object.freeze(["version", "id", "title", "status", "priority", "due", "labels", "project", "cycle", "parentId", "related", "blockedBy", "links", "note", "rank", "archived", "createdAt", "updatedAt"]);
const BEGIN = "<!-- orbit-tasks:begin -->", END = "<!-- orbit-tasks:end -->", META = "<!-- orbit-meta -->";
// The generated lines are a data format: every device writes the same bytes, so these labels and the quarter clock never
// follow the interface language or the device's time zone.
const LABEL = Object.freeze({ parent: "↳ 父任务", priority: "优先级", due: "截止", documents: "文档" });
const PRIORITY_LABEL = Object.freeze({ low: "低", medium: "中", high: "高", urgent: "紧急" });
// The one line of prose in a task document; vault data, not interface text.
const MANAGED_NOTICE = "> [!info] 由 Orbit 自动维护，请在看板中编辑任务。";
const LIST_TITLE = "任务";
// Quarter pages are named on one fixed clock (UTC+08:00), so every device names the same page wherever it is.
const PAGE_CLOCK_MS = 8 * 60 * 60 * 1000;
const QUARTER_NAME = "已完成任务", QUARTER_FILE = /(?:^|\/)已完成任务 (\d{4}) Q([1-4])\.md$/, PERIOD = /^(\d{4})-Q([1-4])$/;
const eolOf = raw => raw.includes("\r\n") ? "\r\n" : "\n";
const encodeTarget = text => text.replace(/[%\s()<>[\]\\^`]/g, char => ({ "(": "%28", ")": "%29" })[char] || encodeURIComponent(char));
const linkLabel = text => String(text).replace(/[\\[\]]/g, "\\$&").replace(/</g, "&lt;").replace(/\s+/g, " ").trim();
function noteLink(label, path, fragment = "") { return `[${linkLabel(label)}](${path ? encodeTarget(path) : ""}${fragment ? `#${fragment}` : ""})`; }

// The readable line under a task's checkbox: its parent, priority, due date and linked documents. The JSON above the
// checkbox holds the data. A parent in the same note is linked by its block ID, which survives status moves; a parent or
// a document in another note is linked by its vault path, so Obsidian updates the link when that note is renamed.
function metaLine(data, context = {}) {
  const parts = [], parent = data.parentId ? context.parent : null;
  if (parent?.title) parts.push(`${LABEL.parent}：${parent.blockId ? noteLink(parent.title, parent.path && parent.path !== context.path ? parent.path : "", `^${parent.blockId}`) : parent.path ? noteLink(parent.title, parent.path) : linkLabel(parent.title)}`);
  if (PRIORITY_LABEL[data.priority]) parts.push(`${LABEL.priority}：${PRIORITY_LABEL[data.priority]}`);
  if (data.due) parts.push(`${LABEL.due}：${data.due}`);
  if (data.links?.length) parts.push(`${LABEL.documents}：${data.links.map(path => noteLink(path.split("/").at(-1).replace(/\.md$/i, ""), path)).join(" · ")}`);
  return parts.length ? `${parts.join(" · ")} ${META}` : "";
}
// True when a task block's meta line names its parent with another title than `title` (the parent was renamed since).
function staleParentLabel(text, title) {
  const line = String(text || "").split(/\r?\n/).find(row => /<!-- orbit-meta -->\s*$/.test(row)), prefix = `${LABEL.parent}：`;
  if (!line?.startsWith(prefix) || typeof title !== "string" || !title) return false;
  const shown = line.slice(prefix.length);
  return !(shown.startsWith(`[${linkLabel(title)}](`) || shown.startsWith(`${linkLabel(title)} · `) || shown.startsWith(`${linkLabel(title)} ${META}`));
}
function parentContext(parsed, data, context = {}) {
  if (!data.parentId || context.parent !== undefined) return context;
  const parent = parsed?.tasks.find(task => task.data.id === data.parentId);
  return { ...context, parent: parent ? { title: parent.data.title, path: context.path || "", blockId: `orbit-${parent.data.id}` } : null };
}
// The meta line lives between the checkbox and the content region. It is inserted only there, a handwritten line is
// never touched, and ambiguous copies are left alone.
function metaEdit(block, task, meta, eol, blockMasked = maskFences(block)) {
  const from = task.primaryEnd - task.start, region = /^<!-- orbit-content:begin\b/m.exec(blockMasked.slice(from));
  const to = region ? from + region.index : task.closeStart - task.start;
  const hits = [...blockMasked.slice(from, to).matchAll(/^[^\r\n]*<!-- orbit-meta -->\r?$/gm)];
  if (hits.length > 1) return null;
  if (hits.length) {
    const start = from + hits[0].index, end = lineEndOffset(block, start + hits[0][0].length);
    const text = meta ? `${meta}${eol}` : "";
    return block.slice(start, end) === text ? null : { start, end, text };
  }
  if (!meta) return null;
  const previous = block.slice(0, to).replace(/\r?\n$/, ""), blank = !previous.slice(previous.lastIndexOf("\n") + 1).trim();
  return { start: to, end: to, text: blank ? `${meta}${eol}` : `${eol}${meta}${eol}` };
}
function stableJson(value) {
  const sorted = item => Array.isArray(item) ? item.map(sorted) : item && typeof item === "object"
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, sorted(item[key])])) : item;
  return JSON.stringify(sorted(value)).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

// What a note is by its properties: "list" (the task list), "quarter" (a quarter page) or "" (no task document).
function taskDocumentKind(properties) {
  if (!properties || typeof properties !== "object" || properties.orbit_kind !== "tasks") return "";
  return properties.orbit_period === undefined || properties.orbit_period === null || properties.orbit_period === "" ? "list" : "quarter";
}
// Whether `path` is named like a quarter page.
function isRolledTaskPath(path) { return typeof path === "string" && QUARTER_FILE.test(path); }
// Whether `path` is a task document. With Obsidian's `app`, by the note's properties wherever the note is; without it, or
// before Obsidian has read the note, by the default place of the task list and the name of a quarter page.
function isPersonalTaskPath(path, app = null) {
  if (typeof path !== "string" || !path) return false;
  try {
    const file = app?.vault?.getAbstractFileByPath?.(path), cache = file ? app.metadataCache?.getFileCache?.(file) : null;
    if (cache) return taskDocumentKind(cache.frontmatter) !== "";
  } catch { /* Decided by the path below. */ }
  return path === place("tasks") || isRolledTaskPath(path);
}
// The quarter (<YYYY>-Q<n>) of a time in milliseconds, on the page clock.
function quarterOf(at) {
  const time = new Date(at + PAGE_CLOCK_MS);
  return `${time.getUTCFullYear()}-Q${Math.floor(time.getUTCMonth() / 3) + 1}`;
}
// The quarter page of `period` beside the task list at `listPath`.
function quarterPagePath(listPath, period) {
  const match = PERIOD.exec(String(period || ""));
  if (!match) throw new Error(`Invalid quarter ${period}.`);
  return `${listPath.slice(0, listPath.lastIndexOf("/") + 1)}${QUARTER_NAME} ${match[1]} Q${match[2]}.md`;
}
// The quarter that a quarter page's file name names, or "".
function periodOfPath(path) { const match = QUARTER_FILE.exec(String(path || "")); return match ? `${match[1]}-Q${match[2]}` : ""; }

function validateMetadata(data) {
  if (!data || typeof data !== "object" || Array.isArray(data) || data.version !== 1 || !ID.test(data.id || "")) throw new Error("Personal task has an invalid orbit_id or metadata version.");
  if (!STATUSES.includes(data.status)) throw new Error("Personal task has an unsupported orbit_status.");
  if (typeof data.title !== "string" || !data.title.trim() || data.title.length > 300 || /[\r\n\0]/.test(data.title)) throw new Error("Invalid personal task title.");
  if (data.priority !== undefined && !PRIORITIES.includes(data.priority)) throw new Error("Invalid personal task priority.");
  if (data.parentId !== undefined && (typeof data.parentId !== "string" || (data.parentId && !ID.test(data.parentId)))) throw new Error("Invalid personal task parentId.");
  for (const field of ["project", "cycle", "due", "note"]) if (data[field] !== undefined && (typeof data[field] !== "string" || data[field].length > 1024 || data[field].includes("\0"))) throw new Error(`Invalid personal task ${field}.`);
  for (const field of ["labels", "blockedBy"]) if (data[field] !== undefined && (!Array.isArray(data[field]) || data[field].length > 100 || data[field].some(value => typeof value !== "string" || value.length > 100 || (field === "blockedBy" && !ID.test(value))))) throw new Error(`Invalid personal task ${field}.`);
  if (data.links !== undefined && (!Array.isArray(data.links) || data.links.length > 20 || data.links.some(path => !safeNotePath(path)) || new Set(data.links).size !== data.links.length)) throw new Error("Invalid personal task links.");
  // Related tasks are stored once, on the task that was being edited; the index gives both sides `relatedIds`.
  if (data.related !== undefined && (!Array.isArray(data.related) || data.related.length > 100 || data.related.some(id => !ID.test(id) || id === data.id) || new Set(data.related).size !== data.related.length)) throw new Error("Invalid personal task related tasks.");
  if (data.rank !== undefined && !Number.isFinite(data.rank)) throw new Error("Invalid personal task rank.");
  if (data.archived !== undefined && typeof data.archived !== "boolean") throw new Error("Invalid personal task archived value.");
  for (const field of ["createdAt", "updatedAt"]) if (data[field] !== undefined && (typeof data[field] !== "string" || data[field].length > 40 || !Number.isFinite(Date.parse(data[field])))) throw new Error(`Invalid personal task ${field}.`);
}
// A task block's JSON from `values`: exactly the fields of FIELDS, with their defaults. Keys outside FIELDS (the
// description, which lives in the content region, or fields of an older format) are left out. `rank`, `createdAt` and
// `updatedAt` are written only when known.
function taskData(values) {
  const data = { version: 1, id: values.id, title: values.title, status: values.status, priority: values.priority ?? "none", due: values.due ?? "",
    labels: values.labels ?? [], project: values.project ?? "", cycle: values.cycle ?? "", parentId: values.parentId ?? "", related: values.related ?? [],
    blockedBy: values.blockedBy ?? [], links: values.links ?? [], note: values.note ?? "", rank: values.rank, archived: values.archived ?? false,
    createdAt: values.createdAt, updatedAt: values.updatedAt };
  for (const key of ["rank", "createdAt", "updatedAt"]) if (data[key] === undefined) delete data[key];
  return data;
}
function uniqueLine(raw, text, required = true, masked = maskFences(raw)) {
  const hits = [];
  let pos = 0;
  while (pos < masked.length) {
    const lf = masked.indexOf("\n", pos), cr = masked.indexOf("\r", pos);
    let end, nextPos;
    if (cr !== -1 && (lf === -1 || cr < lf)) { end = cr; nextPos = masked[cr + 1] === "\n" ? cr + 2 : cr + 1; }
    else if (lf !== -1) { end = lf; nextPos = lf + 1; }
    else { end = masked.length; nextPos = masked.length; }
    if (raw.slice(pos, end) === text && masked.slice(pos, end) === text) hits.push({ start: pos, end: nextPos });
    pos = nextPos;
  }
  if (hits.length > 1 || (required && !hits.length)) throw new Error(`Missing or ambiguous managed delimiter: ${text}`);
  return hits[0] || null;
}
function contentRange(block, masked = maskFences(block)) {
  const begin = uniqueLine(block, "<!-- orbit-content:begin -->", false, masked), end = uniqueLine(block, "<!-- orbit-content:end -->", false, masked);
  if (Boolean(begin) !== Boolean(end) || (begin && begin.end > end.start)) throw new Error("Invalid task content delimiters; preserve the manual text.");
  return begin ? { start: begin.end, end: end.start } : null;
}
// The task region of a note: { begin, end, headings, tasks }, or null when the note has none. Each task carries its
// `data` (taskData of its JSON), its block's offsets and text, its section, its checkbox and its description. A block
// whose JSON holds fields of an older format reads the same: those fields are left out of `data`.
function parsePersonalTasks(raw) {
  const masked = maskFences(raw);
  const begin = uniqueLine(raw, BEGIN, false, masked), end = uniqueLine(raw, END, false, masked);
  if (!begin && !end) return null;
  if (!begin || !end || begin.end > end.start) throw new Error("Invalid personal task region; no text was rewritten.");
  const regionMasked = masked.slice(begin.end, end.start);
  const headings = [...regionMasked.matchAll(/^## [^\r\n]+ <!-- orbit-status-section:([a-z-]+) -->\r?$/gm)]
    .map(match => ({ status: match[1], start: begin.end + match.index, end: lineEndOffset(raw, begin.end + match.index + match[0].length) }));
  if (headings.length !== STATUSES.length || headings.some((heading, index) => heading.status !== STATUSES[index])) throw new Error("Personal task status headings are missing, duplicated or out of order.");
  const tasks = [], ids = new Set();
  const markers = [...regionMasked.matchAll(/^<!-- orbit-task:(\{[^\r\n]*\}) -->\r?$/gm)];
  if ([...regionMasked.matchAll(/^<!-- orbit-task:(?!end )/gm)].length !== markers.length) throw new Error("Invalid personal task metadata delimiter.");
  for (const match of markers) {
    const stored = JSON.parse(match[1]); validateMetadata(stored);
    const data = taskData(stored);
    if (ids.has(data.id)) throw new Error("Personal task has multiple primary anchors or duplicate IDs."); ids.add(data.id);
    const start = begin.end + match.index, metadataEnd = lineEndOffset(raw, start + match[0].length);
    const close = uniqueLine(raw, `<!-- orbit-task:end ${data.id} -->`, true, masked);
    if (close.start < metadataEnd || close.end > end.start || (tasks.length && start < tasks.at(-1).end)) throw new Error("Overlapping personal task blocks.");
    const section = headings.findLast(heading => heading.start < start);
    if (!section || close.end > (headings[headings.indexOf(section) + 1]?.start ?? end.start)) throw new Error("A task crosses a status heading.");
    const block = raw.slice(start, close.end), blockMasked = masked.slice(start, close.end), innerMasked = masked.slice(metadataEnd, close.start);
    const anchors = [...innerMasked.matchAll(new RegExp(`^.*\\^orbit-${data.id}[ \\t]*\\r?$`, "gm"))];
    if (anchors.length !== 1) throw new Error(anchors.length ? "Task has multiple primary anchors." : "Task is missing its primary checkbox anchor.");
    const anchorLine = raw.slice(metadataEnd + anchors[0].index, metadataEnd + anchors[0].index + anchors[0][0].length);
    const primary = /^- \[([^\]])\] (.*) \^orbit-[0-9a-f-]{36}[ \t]*\r?$/.exec(anchorLine);
    if (!primary) throw new Error("Task is missing its primary checkbox anchor.");
    uniqueLine(raw.slice(metadataEnd, close.start), anchorLine.replace(/\r$/, ""), true, innerMasked); // A code example cannot substitute for the primary checkbox.
    const content = contentRange(block, blockMasked), primaryOffset = metadataEnd + anchors[0].index - start;
    if (content && primaryOffset >= content.start && primaryOffset < content.end) throw new Error("The primary checkbox overlaps user-editable content.");
    tasks.push({ data, start, end: close.end, metadataEnd, closeStart: close.start, section: section.status, text: block, blockMasked,
      primaryStart: metadataEnd + anchors[0].index, primaryEnd: metadataEnd + anchors[0].index + anchorLine.trimEnd().length,
      checkbox: primary[1], description: content ? block.slice(content.start, content.end).replace(/\r?\n$/, "") : "" });
  }
  const endings = [...regionMasked.matchAll(/^<!-- orbit-task:end [^\r\n]+ -->\r?$/gm)];
  if (endings.length !== tasks.length) throw new Error("Unmatched personal task delimiters; preserve all blocks.");
  return { begin, end, headings, tasks };
}
// An empty task region: the six status sections, headed in the interface language.
function emptyRegion(eol = "\n") {
  return `${BEGIN}${eol}${STATUSES.map((status, i) => `${eol}## ${t(TITLES[i])} <!-- orbit-status-section:${status} -->${eol}${eol}`).join("")}${END}${eol}`;
}
// The text of a new task list, and of a new quarter page of `period` (<YYYY>-Q<n>).
function taskListText(eol = "\n") {
  return `---${eol}orbit_kind: tasks${eol}---${eol}${MANAGED_NOTICE}${eol}${eol}# ${LIST_TITLE}${eol}${eol}${emptyRegion(eol)}`;
}
function quarterPageText(period, eol = "\n") {
  const match = PERIOD.exec(String(period || ""));
  if (!match) throw new Error(`Invalid quarter ${period}.`);
  return `---${eol}orbit_kind: tasks${eol}orbit_period: ${period}${eol}---${eol}${MANAGED_NOTICE}${eol}${eol}# ${QUARTER_NAME} ${match[1]} Q${match[2]}${eol}${eol}${emptyRegion(eol)}`;
}
function metadataLine(data) { validateMetadata(data); return `<!-- orbit-task:${stableJson(data)} -->`; }
function assertSafeTaskContent(content) {
  if (hasUnclosedFence(content)) throw new Error("Task content has an unclosed code fence.");
  if (/(?:^|\n)<!-- orbit-(?:tasks|task|content):/.test(maskFences(content))) throw new Error("Task content contains reserved managed delimiters.");
}
function taskBlock(data, content = "", eol = "\n", context = {}) {
  assertSafeTaskContent(content);
  const meta = metaLine(data, context);
  return `${metadataLine(data)}${eol}- [${data.status === "done" ? "x" : " "}] ${data.title} ^orbit-${data.id}${eol}${eol}${meta ? `${meta}${eol}` : ""}<!-- orbit-content:begin -->${eol}${content.replace(/\r?\n/g, eol)}${eol}<!-- orbit-content:end -->${eol}<!-- orbit-task:end ${data.id} -->${eol}`;
}
// New blocks and status moves go to the top of their section, below the heading and its blank line, so the newest task
// reads first.
function insertBlock(raw, block, status) {
  const parsed = parsePersonalTasks(raw), index = STATUSES.indexOf(status);
  if (!parsed || index < 0) throw new Error("Missing task region or invalid status.");
  const eol = eolOf(raw), limit = parsed.headings[index + 1]?.start ?? parsed.end.start;
  let at = Math.min(parsed.headings[index].end, limit);
  if (raw.startsWith(eol, at) && at + eol.length <= limit) at += eol.length;
  return raw.slice(0, at) + block + eol + raw.slice(at);
}
function appendTask(raw, data, content = "", context = {}) {
  const eol = eolOf(raw);
  if (!parsePersonalTasks(raw)) raw += `${raw && !raw.endsWith("\n") ? eol : ""}${eol}${emptyRegion(eol)}`;
  const parsed = parsePersonalTasks(raw);
  if (parsed.tasks.some(task => task.data.id === data.id)) throw new Error("Task already exists; nothing was overwritten.");
  return insertBlock(raw, taskBlock(data, content, eol, parentContext(parsed, data, context)), data.status);
}
// Applies `patch` (task fields, and `description` for the content region) to the block of task `id`. The JSON is written
// again from taskData, so fields of an older format leave with the first write.
function updatePersonalTask(raw, id, patch, context = {}) {
  const parsed = parsePersonalTasks(raw), task = parsed?.tasks.find(item => item.data.id === id);
  if (!task) throw new Error("Personal task no longer exists.");
  const eol = eolOf(raw), data = taskData({ ...task.data, ...patch });
  let block = task.text; const edits = [];
  if (patch.description !== undefined) {
    assertSafeTaskContent(patch.description);
    const range = contentRange(block, task.blockMasked); if (!range) throw new Error("Task content region is missing; preserve its manual text.");
    edits.push({ ...range, text: patch.description.replace(/\r?\n/g, eol) + eol });
  }
  // Only the primary checkbox line is replaced, never a checklist or prose below it.
  if (patch.title !== undefined || patch.status !== undefined) {
    const start = task.primaryStart - task.start, end = task.primaryEnd - task.start;
    edits.push({ start, end, text: `- [${data.status === "done" ? "x" : " "}] ${data.title} ^orbit-${id}` });
  }
  const meta = metaEdit(block, task, metaLine(data, parentContext(parsed, data, context)), eol, task.blockMasked);
  if (meta) edits.push(meta);
  for (const edit of edits.sort((a, b) => b.start - a.start)) block = block.slice(0, edit.start) + edit.text + block.slice(edit.end);
  block = metadataLine(data) + eol + block.slice(task.metadataEnd - task.start);
  if (data.status !== task.section) {
    // The separator line that insertion added leaves with the block, so repeated moves do not pile up blank lines.
    const end = lineEndOffset(raw, task.end);
    return insertBlock(raw.slice(0, task.start) + raw.slice(end), block, data.status);
  }
  return raw.slice(0, task.start) + block + raw.slice(task.end);
}
// Takes whole task blocks out of a task document: { raw, blocks } with the text that remains and the blocks
// ({ data, text }) in their order. A block leaves with the separator line that insertion added, like a status move.
function removeBlocks(raw, ids) {
  const parsed = parsePersonalTasks(raw), wanted = new Set(ids), tasks = (parsed?.tasks || []).filter(task => wanted.has(task.data.id));
  if (tasks.length !== wanted.size) throw new Error("A task block to move is no longer in its note.");
  let next = raw;
  for (const task of [...tasks].reverse()) {
    const end = lineEndOffset(raw, task.end);
    next = next.slice(0, task.start) + next.slice(end);
  }
  return { raw: next, blocks: tasks.map(task => ({ data: task.data, text: task.text })) };
}
// Puts whole blocks ({ data, text }) into a task document, each at the top of the section of its status, in their order.
// Line endings in moved blocks normalize to the destination task document's line ending.
function insertBlocks(raw, blocks) {
  const parsed = parsePersonalTasks(raw);
  if (!parsed) throw new Error("Missing task region or invalid status.");
  const known = new Set(parsed.tasks.map(task => task.data.id));
  if (blocks.some(block => known.has(block.data.id))) throw new Error("Task already exists; nothing was overwritten.");
  const eol = eolOf(raw);
  let next = raw;
  for (const block of [...blocks].reverse()) next = insertBlock(next, block.text.replace(/\r\n|\r|\n/g, eol), block.data.status);
  return next;
}
module.exports = { STATUSES, PRIORITIES, FIELDS, BEGIN, END, MANAGED_NOTICE, taskDocumentKind, isPersonalTaskPath, isRolledTaskPath, quarterOf, quarterPagePath, periodOfPath,
  staleParentLabel, stableJson, taskData, parsePersonalTasks, emptyRegion, taskListText, quarterPageText, taskBlock, appendTask, updatePersonalTask, removeBlocks, insertBlocks };
