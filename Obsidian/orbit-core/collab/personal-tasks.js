"use strict";

const {
  STATUSES, BEGIN, END, MEMBER_FILE, PARSED_PERSONAL_CACHE_MAX_CHARACTERS, isPersonalTaskPath, isLiveTaskPath, isRolledTaskPath,
  staleParentLabel, stableJson, parsePersonalTasks, emptyRegion, insertBlocks, sameTaskBlock,
  ARRAY_FIELDS, LABEL, META, linkedNotePath, maskCodeFences, contentRange, commentMarks, metaLine, metadataLine,
  LOGIN, ROLLED_NAME, eolOf, lineEndAfter, commentHash, commentRange, insertBlock, retitled,
} = require("./task-note-format");
let _docAst = null;
const compareIsoTime = (a, b) => (_docAst ||= require("../markdown/doc-ast")).compareIsoTime(a, b);

const { MANAGED_NOTICE } = require("./board-page");
const TASKS_PLUGIN_DATE = /(?:\s+[✅❌]\uFE0F?\s*\d{4}-\d{2}-\d{2})+$/;
const RESERVED_DELIM = /(?:^|\n)<!-- orbit-(?:tasks|task|content|comments):/;
const TEAM_OFFSET_MS = 8 * 3600000;
const teamClock = ms => new Date(ms + TEAM_OFFSET_MS);
const rolledTitle = p => p.slice(p.lastIndexOf("/") + 1).replace(/\.md$/i, "");
function closeCodeFence(text, eol) {
  if (!text.includes("```") && !text.includes("~~~")) return text;
  const track = require("../markdown/fences").fenceTracker();
  let open;
  for (const line of text.split(/\r?\n/)) open = track(line)?.open;
  if (!open || open.itemStart) return text;
  const prefix = open.scope.map(level => level === ">" ? "> " : " ".repeat(level)).join("");
  return text + (text.endsWith("\n") ? "" : eol) + prefix + open.marker;
}
function descriptionText(content, eol) {
  const text = closeCodeFence(content.replace(/\r?\n/g, eol), eol);
  if (RESERVED_DELIM.test(maskCodeFences(text))) throw new Error("Task content contains reserved managed delimiters.");
  return text;
}

function rolledTaskPath(path, at) {
  const time = teamClock(Number(at)), folder = path.slice(0, path.lastIndexOf("/") + 1);
  return `${folder}${ROLLED_NAME} ${time.getUTCFullYear()} Q${Math.floor(time.getUTCMonth() / 3) + 1}.md`;
}

function parentContext(parsed, data, ctx = {}) {
  if (!data.parentId || ctx.parent !== undefined) return ctx;
  const parent = parsed?.tasks.find(t => t.data.id === data.parentId);
  return { ...ctx, parent: parent ? { title: parent.data.title, path: ctx.path || "", blockId: `orbit-${parent.data.id}` } : null };
}
function metaEdit(block, task, meta, eol) {
  const from = lineEndAfter(block, task.primaryEnd - task.start), region = /^<!-- orbit-(?:content|comments):begin\b/m.exec(block.slice(from));
  const to = region ? from + region.index : Math.max(from, task.closeStart - task.start);
  const hits = [...maskCodeFences(block.slice(from, to)).matchAll(/^[^\r\n]*<!-- orbit-meta -->\r?$/gm)];
  if (hits.length > 1) return null;
  if (hits.length) {
    const start = from + hits[0].index, end = start + hits[0][0].length + (block[start + hits[0][0].length] === "\n" ? 1 : 0);
    const text = meta ? `${meta}${eol}` : "";
    return block.slice(start, end) === text ? null : { start, end, text };
  }
  if (!meta) return null;
  const previous = block.slice(0, to).replace(/\r?\n$/, ""), blank = !previous.slice(previous.lastIndexOf("\n") + 1).trim();
  return { start: to, end: to, text: blank ? `${meta}${eol}` : `${eol}${meta}${eol}` };
}

function taskBlock(data, content = "", eol = "\n", ctx = {}) {
  const meta = metaLine(data, ctx);
  return [
    metadataLine(data), `- [${data.status === "done" ? "x" : " "}] ${data.title} ^orbit-${data.id}`, "",
    ...(meta ? [meta] : []), "<!-- orbit-content:begin -->", descriptionText(content, eol),
    "<!-- orbit-content:end -->", `<!-- orbit-task:end ${data.id} -->`, "",
  ].join(eol);
}
function appendTask(raw, data, content = "", ctx = {}) {
  const eol = eolOf(raw);
  let parsed = parsePersonalTasks(raw);
  if (!parsed) { raw += `${raw && !raw.endsWith("\n") ? eol : ""}${eol}${emptyRegion(eol)}`; parsed = parsePersonalTasks(raw); }
  if (parsed.tasks.some(t => t.data.id === data.id)) throw new Error("Task already exists; nothing was overwritten.");
  return insertBlock(raw, taskBlock(data, content, eol, parentContext(parsed, data, ctx)), data.status, parsed);
}
function updatePersonalTask(raw, id, patch, ctx = {}) {
  const parsed = parsePersonalTasks(raw), task = parsed?.tasks.find(i => i.data.id === id);
  if (!task) throw new Error("Personal task no longer exists.");
  const eol = eolOf(raw), data = { ...task.data, ...patch };
  delete data.description;
  delete data.assignee;
  if (patch.assignee !== undefined && patch.assignees === undefined) data.assignees = patch.assignee ? [patch.assignee] : [];
  let block = task.text;
  const edits = [];
  if (patch.description !== undefined) {
    const r = contentRange(block);
    if (!r) throw new Error("Task content region is missing; preserve its manual text.");
    edits.push({ ...r, text: descriptionText(patch.description, eol) + eol });
  }
  if (patch.title !== undefined || patch.status !== undefined) {
    const box = patch.status === undefined ? task.checkbox : data.status === "done" ? "x" : " ", typed = task.shown === task.data.title ? task.shown : task.shown.replace(TASKS_PLUGIN_DATE, "");
    const shown = retitled(typed, task.data.title, data.title);
    edits.push({ start: task.primaryStart - task.start, end: task.primaryEnd - task.start, text: `- [${box}] ${shown} ^orbit-${id}` });
  }
  const meta = metaEdit(block, task, metaLine(data, parentContext(parsed, data, ctx)), eol);
  if (meta) edits.push(meta);
  edits.sort((a, b) => b.start - a.start || b.end - a.end);
  for (const e of edits) block = block.slice(0, e.start) + e.text + block.slice(e.end);
  block = metadataLine(data) + eol + block.slice(task.metadataEnd - task.start);
  if (data.status !== task.section) return insertBlock(raw.slice(0, task.start) + raw.slice(lineEndAfter(raw, task.end)), block, data.status);
  return raw.slice(0, task.start) + block + raw.slice(task.end);
}
function renumberTasks(raw, ids, contextOf) {
  let next = raw;
  for (const task of [...(parsePersonalTasks(raw)?.tasks || [])].reverse()) {
    const { id: old } = task.data, id = ids.get(old);
    if (!id) continue;
    const marks = commentMarks(task.text, old, maskCodeFences(task.text)), renamed = end => { const at = next.lastIndexOf(old, end - 1); next = next.slice(0, at) + id + next.slice(at + old.length); };
    for (const end of [task.end, ...(marks ? [task.start + marks.end, task.start + marks.from] : []), task.primaryEnd].sort((a, b) => b - a)) renamed(end);
    next = next.slice(0, task.start) + metadataLine({ ...task.data, id }) + eolOf(raw) + next.slice(task.metadataEnd);
  }
  for (const { data } of parsePersonalTasks(next)?.tasks || []) {
    const patch = {};
    if (ids.has(data.parentId)) patch.parentId = ids.get(data.parentId);
    for (const field of ["blockedBy", "related"]) if (data[field]?.some(id => ids.has(id))) patch[field] = data[field].map(id => ids.get(id) || id);
    if (Object.keys(patch).length) next = updatePersonalTask(next, data.id, patch, contextOf(data));
  }
  return next;
}
function removeBlocks(raw, ids) {
  const parsed = parsePersonalTasks(raw), wanted = new Set(ids), tasks = (parsed?.tasks || []).filter(t => wanted.has(t.data.id));
  if (tasks.length !== wanted.size) throw new Error("A task block to move is no longer in its note.");
  let next = raw;
  for (const t of [...tasks].reverse()) next = next.slice(0, t.start) + next.slice(lineEndAfter(raw, t.end));
  return { raw: next, blocks: tasks.map(t => ({ data: t.data, text: t.text })) };
}

const createdAt = r => {
  const h = Array.isArray(r.history) ? r.history : [];
  const at = (h.find(e => Array.isArray(e.parents) && !e.parents.length) || h[0])?.at;
  return typeof at === "string" ? at : "";
};
const teamTime = at => {
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? teamClock(ms).toISOString().slice(0, 16).replace("T", " ") : "";
};
function commentRows(text) {
  const escaped = text.replace(/\r\n?/g, "\n").replace(/<!--/g, "&lt;!--").replace(/\^(orbit-[0-9a-f-]{36}[ \t]*)$/gm, "&#94;$1");
  return closeCodeFence(escaped, "\n").split("\n");
}
function projectComments(comments, taskId, eol = "\n") {
  const items = comments.filter(r => r.values.taskId === taskId);
  if (items.some(r => Object.keys(r.conflicts || {}).length)) throw new Error("Resolve comment conflicts before projection.");
  const byId = new Map(items.map(r => [r.id, r]));
  const depth = (r, seen = new Set()) => {
    if (seen.has(r.id)) throw new Error("Comment parents form a cycle.");
    seen.add(r.id);
    const p = r.values.parentId;
    if (!p) return 0;
    if (!byId.has(p)) throw new Error("Comment parent is missing or belongs to another task.");
    return 1 + depth(byId.get(p), seen);
  };
  for (const r of items) depth(r);
  const children = new Map();
  for (const r of items) {
    const p = r.values.parentId || "";
    if (!children.has(p)) children.set(p, []);
    children.get(p).push(r);
  }
  for (const list of children.values()) list.sort((a, b) => compareIsoTime(createdAt(a), createdAt(b)) || a.id.localeCompare(b.id));
  const visible = new Map();
  const shown = r => {
    if (!visible.has(r.id)) visible.set(r.id, !r.values.deleted || (children.get(r.id) || []).some(shown));
    return visible.get(r.id);
  };
  const lines = [];
  const emit = (parent = "", level = 0) => {
    for (const r of children.get(parent) || []) {
      const v = r.values, indent = "  ".repeat(level);
      if (!LOGIN.test(v.owner || "") || typeof v.text !== "string") throw new Error("Invalid journal comment projection.");
      if (!shown(r)) continue;
      if (v.deleted) lines.push(`${indent}- ${LABEL.deleted}`);
      else {
        const time = teamTime(createdAt(r)), head = `${indent}- @${v.owner}${time ? ` · ${time}` : ""}：`, rows = commentRows(v.text);
        if (/^\s*(?:`{3,}|~{3,}|\$\$|#{1,6}\s|[-*+]\s|\d+[.)]\s|>)/.test(rows[0])) lines.push(head, `${indent}  `, ...rows.map(l => `${indent}  ${l}`));
        else lines.push(`${head}${rows[0]}`, ...rows.slice(1).map(l => `${indent}  ${l}`));
      }
      emit(r.id, level + 1);
    }
  };
  emit();
  return lines.length ? `${LABEL.comments}：${eol}${lines.join(eol)}${eol}` : "";
}
function syncComments(raw, id, comments) {
  const task = parsePersonalTasks(raw)?.tasks.find(i => i.data.id === id);
  if (!task) throw new Error("Personal task no longer exists.");
  const eol = eolOf(raw), projected = projectComments(comments, id, eol), range = commentRange(task.text, id), content = contentRange(task.text);
  if (range && content && range.start < content.end && range.end > content.start) throw new Error("Projected comments overlap user-editable content; nothing was overwritten.");
  if (range && task.primaryStart - task.start >= range.start && task.primaryStart - task.start < range.end) throw new Error("Projected comments overlap the primary checkbox.");
  const next = `<!-- orbit-comments:begin ${id} ${commentHash(projected)} -->${eol}${projected}<!-- orbit-comments:end ${id} -->${eol}`;
  if ((range && task.text.slice(range.start, range.end) === next) || (!range && !projected)) return raw;
  const start = task.start + (range?.start ?? task.closeStart - task.start), end = task.start + (range?.end ?? task.closeStart - task.start);
  return raw.slice(0, start) + next + raw.slice(end);
}

module.exports = {
  STATUSES, BEGIN, END, MANAGED_NOTICE, MEMBER_FILE, PARSED_PERSONAL_CACHE_MAX_CHARACTERS, isPersonalTaskPath,
  isLiveTaskPath, isRolledTaskPath, rolledTaskPath, rolledTitle, staleParentLabel, stableJson, parsePersonalTasks,
  emptyRegion, appendTask, updatePersonalTask, renumberTasks, removeBlocks, insertBlocks, sameTaskBlock, syncComments, projectComments,
  ARRAY_FIELDS, LABEL, META, linkedNotePath, maskCodeFences, contentRange, commentMarks, metaLine, metadataLine,
};
