"use strict";
const { t } = require("../../orbit-core/runtime/i18n");
const { parseFenceOpen, isFenceClose } = require("../../orbit-core/markdown/fences");
const { safePath: safeNotePath } = require("../../orbit-core/storage/vault-paths");
const { place } = require("./store-layout");

function lineEndOffset(raw, pos) {
  if (raw.startsWith("\r\n", pos)) return pos + 2;
  if (raw[pos] === "\n" || raw[pos] === "\r") return pos + 1;
  return pos;
}

const LINE_BREAK = /\r\n|\r|\n/g;
const FENCE_MARKS = Object.freeze(["```", "~~~"]);
const CLOSE_PREFIX = "<!-- orbit-task:end ";

function lineSpans(text) {
  const spans = [], breaks = new RegExp(LINE_BREAK.source, "g");
  let start = 0;
  for (let found = breaks.exec(text); found; found = breaks.exec(text)) {
    spans.push({ start, end: found.index, next: breaks.lastIndex });
    start = breaks.lastIndex;
  }
  if (start < text.length) spans.push({ start, end: text.length, next: text.length });
  return spans;
}

function maskFences(raw) {
  const source = String(raw ?? "");
  if (!FENCE_MARKS.some(mark => source.includes(mark))) return source;
  const parts = [];
  let fence = null;
  for (const { start, end, next } of lineSpans(source)) {
    const line = source.slice(start, end), eol = source.slice(end, next);
    if (fence) {
      parts.push(" ".repeat(line.length), eol);
      if (isFenceClose(line, fence)) fence = null;
    } else {
      const opened = parseFenceOpen(line);
      if (opened) { fence = opened; parts.push(" ".repeat(line.length), eol); }
      else parts.push(line, eol);
    }
  }
  return parts.join("");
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
const ANCHOR_LINE = /^.*\^orbit-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})[ \t]*\r?$/gm;
const STATUSES = ["backlog", "todo", "in-progress", "in-review", "done", "canceled"];
const TITLES = ["Backlog", "To do", "In progress", "In review", "Done", "Canceled"];
const PRIORITIES = ["none", "low", "medium", "high", "urgent"];
const FIELDS = Object.freeze(["version", "id", "title", "status", "priority", "due", "labels", "project", "cycle", "parentId", "related", "blockedBy", "links", "note", "rank", "archived", "createdAt", "updatedAt"]);
const BEGIN = "<!-- orbit-tasks:begin -->", END = "<!-- orbit-tasks:end -->", META = "<!-- orbit-meta -->";
const LABEL = Object.freeze({ parent: "↳ 父任务", priority: "优先级", due: "截止", documents: "文档" });
const PRIORITY_LABEL = Object.freeze({ low: "低", medium: "中", high: "高", urgent: "紧急" });
const MANAGED_NOTICE = "> [!info] 由 Orbit 自动维护，请在看板中编辑任务。";
const LIST_TITLE = "任务";
const PAGE_CLOCK_MS = 8 * 60 * 60 * 1000;
const QUARTER_NAME = "已完成任务", QUARTER_FILE = /(?:^|\/)已完成任务 (\d{4}) Q([1-4])\.md$/, PERIOD = /^(\d{4})-Q([1-4])$/;
const eolOf = raw => raw.includes("\r\n") ? "\r\n" : "\n";
const encodeTarget = text => text.replace(/[%\s()<>[\]\\^`]/g, char => ({ "(": "%28", ")": "%29" })[char] || encodeURIComponent(char));
const linkLabel = text => String(text).replace(/[\\[\]]/g, "\\$&").replace(/</g, "&lt;").replace(/\s+/g, " ").trim();
function noteLink(label, path, fragment = "") { return `[${linkLabel(label)}](${path ? encodeTarget(path) : ""}${fragment ? `#${fragment}` : ""})`; }

function metaLine(data, context = {}) {
  const parts = [], parent = data.parentId ? context.parent : null;
  if (parent?.title) parts.push(`${LABEL.parent}：${parent.blockId ? noteLink(parent.title, parent.path && parent.path !== context.path ? parent.path : "", `^${parent.blockId}`) : parent.path ? noteLink(parent.title, parent.path) : linkLabel(parent.title)}`);
  if (PRIORITY_LABEL[data.priority]) parts.push(`${LABEL.priority}：${PRIORITY_LABEL[data.priority]}`);
  if (data.due) parts.push(`${LABEL.due}：${data.due}`);
  if (data.links?.length) parts.push(`${LABEL.documents}：${data.links.map(path => noteLink(path.split("/").at(-1).replace(/\.md$/i, ""), path)).join(" · ")}`);
  return parts.length ? `${parts.join(" · ")} ${META}` : "";
}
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

function taskDocumentKind(properties) {
  if (!properties || typeof properties !== "object" || properties.orbit_kind !== "tasks") return "";
  return properties.orbit_period === undefined || properties.orbit_period === null || properties.orbit_period === "" ? "list" : "quarter";
}
function isRolledTaskPath(path) { return typeof path === "string" && QUARTER_FILE.test(path); }
function isPersonalTaskPath(path, app = null) {
  if (typeof path !== "string" || !path) return false;
  try {
    const file = app?.vault?.getAbstractFileByPath?.(path), cache = file ? app.metadataCache?.getFileCache?.(file) : null;
    if (cache) return taskDocumentKind(cache.frontmatter) !== "";
  } catch {}
  return path === place("tasks") || isRolledTaskPath(path);
}
function quarterOf(at) {
  const time = new Date(at + PAGE_CLOCK_MS);
  return `${time.getUTCFullYear()}-Q${Math.floor(time.getUTCMonth() / 3) + 1}`;
}
function quarterPagePath(listPath, period) {
  const match = PERIOD.exec(String(period || ""));
  if (!match) throw new Error(`Invalid quarter ${period}.`);
  return `${listPath.slice(0, listPath.lastIndexOf("/") + 1)}${QUARTER_NAME} ${match[1]} Q${match[2]}.md`;
}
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
  if (data.related !== undefined && (!Array.isArray(data.related) || data.related.length > 100 || data.related.some(id => !ID.test(id) || id === data.id) || new Set(data.related).size !== data.related.length)) throw new Error("Invalid personal task related tasks.");
  if (data.rank !== undefined && !Number.isFinite(data.rank)) throw new Error("Invalid personal task rank.");
  if (data.archived !== undefined && typeof data.archived !== "boolean") throw new Error("Invalid personal task archived value.");
  for (const field of ["createdAt", "updatedAt"]) if (data[field] !== undefined && (typeof data[field] !== "string" || data[field].length > 40 || !Number.isFinite(Date.parse(data[field])))) throw new Error(`Invalid personal task ${field}.`);
}
function taskData(values) {
  const data = { version: 1, id: values.id, title: values.title, status: values.status, priority: values.priority ?? "none", due: values.due ?? "",
    labels: values.labels ?? [], project: values.project ?? "", cycle: values.cycle ?? "", parentId: values.parentId ?? "", related: values.related ?? [],
    blockedBy: values.blockedBy ?? [], links: values.links ?? [], note: values.note ?? "", rank: values.rank, archived: values.archived ?? false,
    createdAt: values.createdAt, updatedAt: values.updatedAt };
  for (const key of ["rank", "createdAt", "updatedAt"]) if (data[key] === undefined) delete data[key];
  return data;
}
function onlyLine(hits, text, required) {
  if (hits.length > 1 || (required && !hits.length)) throw new Error(`Missing or ambiguous managed delimiter: ${text}`);
  return hits[0] || null;
}
function uniqueLine(raw, text, required = true, masked = maskFences(raw), spans = lineSpans(masked)) {
  const hits = [];
  for (const span of spans) {
    if (span.end - span.start === text.length && masked.startsWith(text, span.start) && raw.startsWith(text, span.start)) hits.push({ start: span.start, end: span.next });
  }
  return onlyLine(hits, text, required);
}
function closingLines(raw, masked, spans) {
  const found = new Map();
  for (const span of spans) {
    if (!masked.startsWith(CLOSE_PREFIX, span.start)) continue;
    const text = masked.slice(span.start, span.end);
    if (!raw.startsWith(text, span.start)) continue;
    const hits = found.get(text);
    if (hits) hits.push({ start: span.start, end: span.next }); else found.set(text, [{ start: span.start, end: span.next }]);
  }
  return found;
}
function contentRange(block, masked = maskFences(block)) {
  const begin = uniqueLine(block, "<!-- orbit-content:begin -->", false, masked), end = uniqueLine(block, "<!-- orbit-content:end -->", false, masked);
  if (Boolean(begin) !== Boolean(end) || (begin && begin.end > end.start)) throw new Error("Invalid task content delimiters; preserve the manual text.");
  return begin ? { start: begin.end, end: end.start } : null;
}
function parsePersonalTasks(raw) {
  const masked = maskFences(raw), spans = lineSpans(masked);
  const begin = uniqueLine(raw, BEGIN, false, masked, spans), end = uniqueLine(raw, END, false, masked, spans);
  if (!begin && !end) return null;
  if (!begin || !end || begin.end > end.start) throw new Error("Invalid personal task region; no text was rewritten.");
  const regionMasked = masked.slice(begin.end, end.start);
  const headings = [...regionMasked.matchAll(/^## [^\r\n]+ <!-- orbit-status-section:([a-z-]+) -->\r?$/gm)]
    .map(match => ({ status: match[1], start: begin.end + match.index, end: lineEndOffset(raw, begin.end + match.index + match[0].length) }));
  if (headings.length !== STATUSES.length || headings.some((heading, index) => heading.status !== STATUSES[index])) throw new Error("Personal task status headings are missing, duplicated or out of order.");
  const tasks = [], ids = new Set(), closings = closingLines(raw, masked, spans);
  const markers = [...regionMasked.matchAll(/^<!-- orbit-task:(\{[^\r\n]*\}) -->\r?$/gm)];
  if ([...regionMasked.matchAll(/^<!-- orbit-task:(?!end )/gm)].length !== markers.length) throw new Error("Invalid personal task metadata delimiter.");
  for (const match of markers) {
    const stored = JSON.parse(match[1]); validateMetadata(stored);
    const data = taskData(stored);
    if (ids.has(data.id)) throw new Error("Personal task has multiple primary anchors or duplicate IDs."); ids.add(data.id);
    const start = begin.end + match.index, metadataEnd = lineEndOffset(raw, start + match[0].length);
    const closeText = `${CLOSE_PREFIX}${data.id} -->`, close = onlyLine(closings.get(closeText) || [], closeText, true);
    if (close.start < metadataEnd || close.end > end.start || (tasks.length && start < tasks.at(-1).end)) throw new Error("Overlapping personal task blocks.");
    const section = headings.findLast(heading => heading.start < start);
    if (!section || close.end > (headings[headings.indexOf(section) + 1]?.start ?? end.start)) throw new Error("A task crosses a status heading.");
    const block = raw.slice(start, close.end), blockMasked = masked.slice(start, close.end), innerMasked = masked.slice(metadataEnd, close.start);
    const anchors = [...innerMasked.matchAll(ANCHOR_LINE)].filter(match => match[1] === data.id);
    if (anchors.length !== 1) throw new Error(anchors.length ? "Task has multiple primary anchors." : "Task is missing its primary checkbox anchor.");
    const anchorLine = raw.slice(metadataEnd + anchors[0].index, metadataEnd + anchors[0].index + anchors[0][0].length);
    const primary = /^- \[([^\]])\] (.*) \^orbit-[0-9a-f-]{36}[ \t]*\r?$/.exec(anchorLine);
    if (!primary) throw new Error("Task is missing its primary checkbox anchor.");
    uniqueLine(raw.slice(metadataEnd, close.start), anchorLine.replace(/\r$/, ""), true, innerMasked);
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
function emptyRegion(eol = "\n") {
  return `${BEGIN}${eol}${STATUSES.map((status, i) => `${eol}## ${t(TITLES[i])} <!-- orbit-status-section:${status} -->${eol}${eol}`).join("")}${END}${eol}`;
}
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
  if (patch.title !== undefined || patch.status !== undefined) {
    const start = task.primaryStart - task.start, end = task.primaryEnd - task.start;
    edits.push({ start, end, text: `- [${data.status === "done" ? "x" : " "}] ${data.title} ^orbit-${id}` });
  }
  const meta = metaEdit(block, task, metaLine(data, parentContext(parsed, data, context)), eol, task.blockMasked);
  if (meta) edits.push(meta);
  for (const edit of edits.sort((a, b) => b.start - a.start)) block = block.slice(0, edit.start) + edit.text + block.slice(edit.end);
  block = metadataLine(data) + eol + block.slice(task.metadataEnd - task.start);
  if (data.status !== task.section) {
    const end = lineEndOffset(raw, task.end);
    return insertBlock(raw.slice(0, task.start) + raw.slice(end), block, data.status);
  }
  return raw.slice(0, task.start) + block + raw.slice(task.end);
}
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
function insertBlocks(raw, blocks) {
  const parsed = parsePersonalTasks(raw);
  if (!parsed) throw new Error("Missing task region or invalid status.");
  const known = new Set(parsed.tasks.map(task => task.data.id));
  if (blocks.some(block => known.has(block.data.id))) throw new Error("Task already exists; nothing was overwritten.");
  if (!blocks.length) return raw;
  const eol = eolOf(raw), bySection = new Map();
  for (const block of blocks) {
    const index = STATUSES.indexOf(block.data.status);
    if (index < 0) throw new Error("Missing task region or invalid status.");
    const limit = parsed.headings[index + 1]?.start ?? parsed.end.start;
    let at = Math.min(parsed.headings[index].end, limit);
    if (raw.startsWith(eol, at) && at + eol.length <= limit) at += eol.length;
    const texts = bySection.get(at);
    const text = `${block.text.replace(/\r\n|\r|\n/g, eol)}${eol}`;
    if (texts) texts.push(text); else bySection.set(at, [text]);
  }
  let next = "", from = 0;
  for (const at of [...bySection.keys()].sort((a, b) => a - b)) {
    next += raw.slice(from, at) + bySection.get(at).join("");
    from = at;
  }
  next += raw.slice(from);
  parsePersonalTasks(next);
  return next;
}
module.exports = { STATUSES, PRIORITIES, FIELDS, BEGIN, END, MANAGED_NOTICE, taskDocumentKind, isPersonalTaskPath, isRolledTaskPath, quarterOf, quarterPagePath, periodOfPath,
  staleParentLabel, stableJson, taskData, parsePersonalTasks, emptyRegion, taskListText, quarterPageText, taskBlock, appendTask, updatePersonalTask, removeBlocks, insertBlocks };
