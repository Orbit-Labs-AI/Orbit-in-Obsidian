"use strict";
const { t } = require("../../orbit-core/runtime/i18n");
const { parseFenceOpen, isFenceClose } = require("../../orbit-core/markdown/fences");
const { safePath: safeNotePath } = require("../../orbit-core/storage/vault-paths");
const { parseDay } = require("../../orbit-core/ui/dates");
const { place } = require("./store-layout");

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DUE_DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const ANCHOR_LINE = /^.*\^orbit-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})[ \t]*\r?$/gm;
const STATUSES = ["backlog", "todo", "in-progress", "in-review", "done", "canceled"];
const TITLES = ["Backlog", "To do", "In progress", "In review", "Done", "Canceled"];
const PRIORITIES = ["none", "low", "medium", "high", "urgent"];
const FIELDS = Object.freeze(["version", "id", "title", "status", "priority", "due", "labels", "project", "cycle", "parentId", "related", "blockedBy",
  "links", "note", "rank", "archived", "createdAt", "updatedAt"]);
const BEGIN = "<!-- orbit-tasks:begin -->", END = "<!-- orbit-tasks:end -->", CLOSE_PREFIX = "<!-- orbit-task:end ";
const CONTENT_BEGIN = "<!-- orbit-content:begin -->", CONTENT_END = "<!-- orbit-content:end -->", TASK_LINE = /^<!-- orbit-task:\{.*?"id":"([0-9a-f-]{36})"/;
const MANAGED_NOTICE = "> [!info] Managed by Orbit.";
const QUARTER_NAME = "已完成任务", QUARTER_FILE = /(?:^|\/)已完成任务 (\d{4}) Q([1-4])\.md$/, PERIOD = /^(\d{4})-Q([1-4])$/;
const eolOf = raw => raw.includes("\r\n") ? "\r\n" : "\n";
const lineEndOffset = (raw, pos) => raw.startsWith("\r\n", pos) ? pos + 2 : (raw[pos] === "\n" || raw[pos] === "\r" ? pos + 1 : pos);
const storedDueDate = v => v === "" || (typeof v === "string" && DUE_DATE.test(v));
const validDueDate = v => v === "" || (typeof v === "string" && Boolean(parseDay(v)));
const stableJson = v => {
  const s = x => Array.isArray(x) ? x.map(s) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map(k => [k, s(x[k])])) : x;
  return JSON.stringify(s(v)).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
};
function lineSpans(text) {
  const spans = [], re = /\r\n|\r|\n/g;
  let start = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) { spans.push({ start, end: m.index, next: re.lastIndex }); start = re.lastIndex; }
  if (start < text.length) spans.push({ start, end: text.length, next: text.length });
  return spans;
}
function maskFences(raw) {
  const src = String(raw ?? "");
  if (!src.includes("```") && !src.includes("~~~")) return src;
  const parts = [], spans = lineSpans(src), lineAt = index => (spans[index] ? src.slice(spans[index].start, spans[index].end) : "");
  let fence = null, id = "", isContent = false;
  for (const [index, { end, next }] of spans.entries()) {
    const line = lineAt(index), eol = src.slice(end, next);
    if (fence && isContent && line === CONTENT_END && endsTask(src, lineAt(index + 1), id)) fence = null;
    if (fence) {
      parts.push(" ".repeat(line.length), eol);
      if (isFenceClose(line, fence)) fence = null;
      continue;
    }
    fence = parseFenceOpen(line);
    parts.push(fence ? " ".repeat(line.length) : line, eol);
    if (line === CONTENT_BEGIN || line === CONTENT_END) isContent = line === CONTENT_BEGIN;
    else if (!fence) id = TASK_LINE.exec(line)?.[1] || id;
  }
  return parts.join("");
}
function endsTask(raw, line, id) {
  const close = `${CLOSE_PREFIX}${id} -->`;
  return line === close && raw.indexOf(close) === raw.lastIndexOf(close);
}
function hasUnclosedFence(text) {
  let fence = null;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (fence) {
      if (isFenceClose(line, fence)) fence = null;
    } else fence = parseFenceOpen(line);
    }
  return fence !== null;
}
const taskDocumentKind = p => (!p || typeof p !== "object" || p.orbit_kind !== "tasks") ? "" : (!p.orbit_period ? "list" : "quarter");
function isPersonalTaskPath(p, app = null) {
  if (typeof p !== "string" || !p) return false;
  try { const f = app?.vault?.getAbstractFileByPath?.(p), c = f ? app.metadataCache?.getFileCache?.(f) : null;
  if (c) return taskDocumentKind(c.frontmatter) !== "";
  } catch {}
  return p === place("tasks") || QUARTER_FILE.test(p);
}
function validateMetadata(d) {
  if (!d || typeof d !== "object" || Array.isArray(d) || d.version !== 1 || !ID.test(d.id || "")) throw new Error("Personal task has an invalid orbit_id or metadata version.");
  if (!STATUSES.includes(d.status) || typeof d.title !== "string" || !d.title.trim() || d.title.length > 300
    || /[\r\n\0]/.test(d.title)) throw new Error("Invalid personal task title.");
  if (d.priority !== undefined && !PRIORITIES.includes(d.priority)) throw new Error("Invalid personal task priority.");
  if (d.due !== undefined && !storedDueDate(d.due)) throw new Error("Use a valid YYYY-MM-DD due date.");
  if (d.parentId !== undefined && (typeof d.parentId !== "string" || (d.parentId && !ID.test(d.parentId)))) throw new Error("Invalid personal task parentId.");
  if (d.links !== undefined && (!Array.isArray(d.links) || d.links.some(p => !safeNotePath(p)))) throw new Error("Invalid personal task links.");
}
function taskData(v) {
  const d = { version: 1, id: v.id, title: v.title, status: v.status, priority: v.priority ?? "none", due: v.due ?? "", labels: v.labels ?? [],
    project: v.project ?? "", cycle: v.cycle ?? "", parentId: v.parentId ?? "", related: v.related ?? [], blockedBy: v.blockedBy ?? [],
    links: v.links ?? [], note: v.note ?? "", rank: v.rank, archived: v.archived ?? false, createdAt: v.createdAt, updatedAt: v.updatedAt };
  for (const k of ["rank", "createdAt", "updatedAt"]) if (d[k] === undefined) delete d[k];
  return d;
}
function uniqueLine(raw, text, required = true, masked = maskFences(raw), spans = lineSpans(masked)) {
  const hits = [];
  for (const s of spans) if (s.end - s.start === text.length && masked.startsWith(text, s.start) && raw.startsWith(text, s.start)) hits.push({ start: s.start, end: s.next });
  if (hits.length > 1 || (required && !hits.length)) throw new Error("Unmatched personal task delimiters; preserve all blocks.");
  return hits[0] || null;
}
function contentRange(block, masked = maskFences(block)) {
  const b = uniqueLine(block, CONTENT_BEGIN, false, masked), e = uniqueLine(block, CONTENT_END, false, masked);
  if (Boolean(b) !== Boolean(e) || (b && b.end > e.start)) throw new Error("Invalid task content delimiters; preserve the manual text.");
  return b ? { start: b.end, end: e.start } : null;
}
function parsePersonalTasks(raw) {
  const masked = maskFences(raw), spans = lineSpans(masked);
  const begin = uniqueLine(raw, BEGIN, false, masked, spans), end = uniqueLine(raw, END, false, masked, spans);
  if (!begin && !end) return null;
  if (!begin || !end || begin.end > end.start) throw new Error("Invalid personal task region; no text was rewritten.");
  const regionMasked = masked.slice(begin.end, end.start);
  const headings = [...regionMasked.matchAll(/^## [^\r\n]+ <!-- orbit-status-section:([a-z-]+) -->\r?$/gm)]
    .map(m => ({ status: m[1], start: begin.end + m.index, end: lineEndOffset(raw, begin.end + m.index + m[0].length) }));
  if (headings.length !== STATUSES.length || headings.some((h, i) => h.status !== STATUSES[i])) throw new Error("Personal task status headings are missing, duplicated or out of order.");
  const tasks = [], ids = new Set(), closings = new Map();
  for (const s of spans) if (masked.startsWith(CLOSE_PREFIX, s.start)) {
    const line = masked.slice(s.start, s.end);
    if (raw.startsWith(line, s.start)) {
      const arr = closings.get(line);
      if (arr) arr.push({ start: s.start, end: s.next });
      else closings.set(line, [{ start: s.start, end: s.next }]);
      }
  }
  const markers = [...regionMasked.matchAll(/^<!-- orbit-task:(\{[^\r\n]*\}) -->\r?$/gm)];
  for (const m of markers) {
    const stored = JSON.parse(m[1]); validateMetadata(stored);
    const data = taskData(stored);
    if (ids.has(data.id)) throw new Error("Personal task has multiple primary anchors or duplicate IDs.");
    ids.add(data.id);
    const start = begin.end + m.index, metadataEnd = lineEndOffset(raw, start + m[0].length);
    const closeList = closings.get(`${CLOSE_PREFIX}${data.id} -->`) || [];
    if (closeList.length !== 1) throw new Error("Unmatched personal task delimiters; preserve all blocks.");
    const close = closeList[0];
    if (close.start < metadataEnd || close.end > end.start || (tasks.length && start < tasks.at(-1).end)) throw new Error("Overlapping personal task blocks.");
    const section = headings.findLast(h => h.start < start);
    if (!section || close.end > (headings[headings.indexOf(section) + 1]?.start ?? end.start)) throw new Error("A task crosses a status heading.");
    const block = raw.slice(start, close.end), blockMasked = masked.slice(start, close.end), innerMasked = masked.slice(metadataEnd, close.start);
    const anchors = [...innerMasked.matchAll(ANCHOR_LINE)].filter(a => a[1] === data.id);
    if (anchors.length !== 1) throw new Error("Task is missing its primary checkbox anchor.");
    const anchorLine = raw.slice(metadataEnd + anchors[0].index, metadataEnd + anchors[0].index + anchors[0][0].length);
    const primary = /^- \[([^\]])\] (.*) \^orbit-[0-9a-f-]{36}[ \t]*\r?$/.exec(anchorLine);
    if (!primary) throw new Error("Task is missing its primary checkbox anchor.");
    const content = contentRange(block, blockMasked);
    tasks.push({ data, start, end: close.end, metadataEnd, closeStart: close.start, section: section.status, text: block, blockMasked,
      primaryStart: metadataEnd + anchors[0].index, primaryEnd: metadataEnd + anchors[0].index + anchorLine.trimEnd().length,
      checkbox: primary[1], shown: primary[2].trim(), description: content ? block.slice(content.start, content.end).replace(/\r?\n$/, "") : "" });
  }
  if ([...regionMasked.matchAll(/^<!-- orbit-task:end [^\r\n]+ -->\r?$/gm)].length !== tasks.length) throw new Error("Unmatched personal task delimiters; preserve all blocks.");
  return { begin, end, headings, tasks };
}
const emptyRegion = (eol = "\n") => `${BEGIN}${eol}${STATUSES.map((s, i) => `${eol}## ${t(TITLES[i])} <!-- orbit-status-section:${s} -->${eol}${eol}`).join("")}${END}${eol}`;
const taskListText = (eol = "\n") => `---${eol}orbit_kind: tasks${eol}---${eol}${MANAGED_NOTICE}${eol}${eol}# ${t("Tasks")}${eol}${eol}${emptyRegion(eol)}`;
function quarterPageText(period, eol = "\n") {
  const m = PERIOD.exec(String(period || ""));
  if (!m) throw new Error(`Invalid quarter ${period}.`);
  return `---${eol}orbit_kind: tasks${eol}orbit_period: ${period}${eol}---${eol}${MANAGED_NOTICE}${eol}${eol}# ${QUARTER_NAME} ${m[1]} Q${m[2]}${eol}${eol}${emptyRegion(eol)}`;
}
function taskBlock(data, content = "", eol = "\n") {
  validateMetadata(data);
  if (hasUnclosedFence(content) || /(?:^|\n)<!-- orbit-(?:tasks|task|content):/.test(maskFences(content))) throw new Error("Invalid task content.");
  return `<!-- orbit-task:${stableJson(data)} -->${eol}- [${data.status === "done"
    ? "x" : " "}] ${data.title} ^orbit-${data.id}${eol}${eol}<!-- orbit-content:begin -->${eol}${content.replace(/\r?\n/g,
    eol)}${eol}<!-- orbit-content:end -->${eol}<!-- orbit-task:end ${data.id} -->${eol}`;
}
function insertBlocks(raw, blocks) {
  const parsed = parsePersonalTasks(raw);
  if (!parsed) throw new Error("Missing task region.");
  const known = new Set(parsed.tasks.map(x => x.data.id));
  if (blocks.some(b => known.has(b.data.id))) throw new Error("Task already exists; nothing was overwritten.");
  if (!blocks.length) return raw;
  const eol = eolOf(raw), bySection = new Map();
  for (const b of blocks) {
    const idx = STATUSES.indexOf(b.data.status);
    if (idx < 0) throw new Error("Invalid status.");
    const limit = parsed.headings[idx + 1]?.start ?? parsed.end.start;
    let at = Math.min(parsed.headings[idx].end, limit);
    if (raw.startsWith(eol, at) && at + eol.length <= limit) at += eol.length;
    const text = `${b.text.replace(/\r\n|\r|\n/g, eol)}${eol}`;
    const arr = bySection.get(at); if (arr) arr.push(text); else bySection.set(at, [text]);
  }
  let next = "", from = 0;
  for (const at of [...bySection.keys()].sort((a, b) => a - b)) { next += raw.slice(from, at) + bySection.get(at).join(""); from = at; }
  next += raw.slice(from);
  parsePersonalTasks(next);
  return next;
}
function removeBlocks(raw, ids) {
  const parsed = parsePersonalTasks(raw), wanted = new Set(ids), tasks = (parsed?.tasks || []).filter(x => wanted.has(x.data.id));
  if (tasks.length !== wanted.size) throw new Error("A task block to move is no longer in its note.");
  let next = raw;
  for (const task of [...tasks].reverse()) next = next.slice(0, task.start) + next.slice(lineEndOffset(raw, task.end));
  return { raw: next, blocks: tasks.map(x => ({ data: x.data, text: x.text })) };
}
function updatePersonalTask(raw, id, patch) {
  const parsed = parsePersonalTasks(raw), task = parsed?.tasks.find(x => x.data.id === id);
  if (!task) throw new Error("Personal task no longer exists.");
  if (!patch || !Object.keys(patch).length) return raw;
  const eol = eolOf(raw), data = taskData({ ...task.data, ...patch });
  let block = task.text;
  if (patch.description !== undefined) {
    const range = contentRange(block, task.blockMasked);
    if (!range) throw new Error("Task content region is missing.");
    block = block.slice(0, range.start) + patch.description.replace(/\r?\n/g, eol) + eol + block.slice(range.end);
  }
  if (patch.title !== undefined || patch.status !== undefined) {
    block = block.slice(0, task.primaryStart - task.start) + `- [${data.status === "done" ? "x" : " "}] ${data.title} ^orbit-${id}` + block.slice(task.primaryEnd - task.start);
  }
  validateMetadata(data);
  block = `<!-- orbit-task:${stableJson(data)} -->${eol}${block.slice(task.metadataEnd - task.start)}`;
  if (data.status !== task.section) return insertBlocks(raw.slice(0, task.start) + raw.slice(lineEndOffset(raw, task.end)), [{ data, text: block }]);
  return raw.slice(0, task.start) + block + raw.slice(task.end);
}
function writtenValues({ data, checkbox, shown, description }) {
  const isTicked = checkbox.toLowerCase() === "x", status = isTicked === (data.status === "done") ? data.status : isTicked ? "done" : "todo";
  return { ...data, title: shown || data.title, status, description };
}
function extractLegacyMarkdown(raw) {
  const parsed = parsePersonalTasks(raw);
  if (!parsed) return { tasks: [], keptText: raw, stats: { imported: 0, preservedBlocks: 0 } };
  const keptText = [raw.slice(0, parsed.begin.start).trimEnd(), raw.slice(parsed.end.end).trimStart()].filter(Boolean).join("\n\n");
  return { tasks: parsed.tasks.map(writtenValues), keptText, stats: {
    imported: parsed.tasks.length, preservedBlocks: keptText ? 1 : 0
  } };
}
module.exports = {
  STATUSES, PRIORITIES, FIELDS, BEGIN, END, MANAGED_NOTICE, storedDueDate, validDueDate, taskDocumentKind, isPersonalTaskPath, stableJson, taskData,
    parsePersonalTasks, emptyRegion, taskListText, quarterPageText, taskBlock, updatePersonalTask, removeBlocks, insertBlocks, writtenValues, extractLegacyMarkdown };
