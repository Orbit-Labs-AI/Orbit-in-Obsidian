"use strict";

const {
  LABEL, META, stableJson, parsePersonalTasks, maskCodeFences, contentRange, commentMarks, metaLine, metadataLine, emptyRegion, insertBlocks,
} = require("./task-note-format");

const REGION = "<!-- orbit-tasks:", DATA_START = "<!-- orbit-task:{", CONTENT_BEGIN = "<!-- orbit-content:begin -->", COMMENTS_END = "<!-- orbit-comments:end ";
const MANAGED = /<!-- orbit-(?:tasks?|content|comments|status-section|meta)\b/, BLOCK_MAX_BYTES = 65536;
const LINE_FIELDS = ["parentId", "assignees", "priority", "due", "links", "sourceId", "sourceBlock", "sourceHeading", "note"];
const PARENT_PART = new RegExp(`^${LABEL.parent}：(?:\\[(?:\\\\.|[^\\]\\\\])*\\]\\((?:<[^>\\n]*>|[^)\\s]*)\\)|.*?)(?= · | ${META})`);
const CLASH = Symbol("clash");

const same = (a, b) => a === b || (typeof a === "object" && typeof b === "object" && stableJson(a) === stableJson(b));
const pick = (base, ours, theirs) => (same(ours, theirs) || same(theirs, base) ? ours : same(ours, base) ? theirs : CLASH);
const parentOf = data => data.parentId || "";
const lineFields = data => stableJson(LINE_FIELDS.map(field => data[field] || ""));

function readNote(text) {
  if (!text.includes(REGION)) return null;
  try { return parsePersonalTasks(text); } catch { return null; }
}
const taskIn = (raw, id) => readNote(raw)?.tasks.find(item => item.data.id === id);

function blockOf(text) {
  const head = /^<!-- orbit-task:(\{[^\r\n]*\}) -->\n/.exec(text);
  try {
    const [task] = head ? parsePersonalTasks(insertBlocks(emptyRegion(), [{ data: JSON.parse(head[1]), text }])).tasks : [];
    return task?.text === text ? task : null;
  } catch { return null; }
}

function partsOf(task) {
  const block = task.text, masked = maskCodeFences(block), close = task.closeStart - task.start, start = task.primaryStart - task.start;
  const content = contentRange(block, masked), comments = commentMarks(block, task.data.id, masked);
  if (!content) return null;
  const end = block.indexOf("\n", task.primaryEnd - task.start) + 1;
  const regions = Math.min(masked.lastIndexOf(CONTENT_BEGIN, content.start), comments?.start ?? close);
  const metas = [...masked.slice(end, Math.max(end, regions)).matchAll(/^[^\n]*<!-- orbit-meta -->$/gm)];
  if (metas.length > 1) return null;
  const meta = metas.length ? [end + metas[0].index, end + metas[0].index + metas[0][0].length + 1] : [regions, regions];
  const spans = [[start, end], meta, [content.start, content.end], comments ? [comments.start, comments.end] : [close, close]];
  const words = [];
  let at = task.metadataEnd - task.start;
  for (const [from, to] of [...spans, [close, close]]) {
    if (from < at) return null;
    words.push(block.slice(at, from));
    at = to;
  }
  const [line, metaText, contentText, commentText] = spans.map(([from, to]) => block.slice(from, to));
  return {
    words, line, meta: metaText, content: contentText, comments: commentText, typed: Boolean(comments?.typed),
    shown: task.shown, end: block.slice(close),
  };
}

function regionOf(task, part) {
  const masked = maskCodeFences(task.text), content = part === "description" && contentRange(task.text, masked), comments = part === "comments" && commentMarks(task.text, task.data.id, masked);
  const [from, to] = content ? [content.start, content.end] : comments ? [comments.from, comments.to] : [0, task.text.length];
  return { from: task.start + from, to: task.start + to };
}

function commentLines(comments) {
  const from = comments.indexOf("\n") + 1, to = comments.lastIndexOf(COMMENTS_END);
  return [comments.slice(0, from), comments.slice(from, to), comments.slice(to)];
}

function joined(parts) {
  const out = { text: "", conflicts: [] };
  for (const { text, conflicts = [] } of parts) {
    for (const entry of conflicts) out.conflicts.push({ ...entry, from: entry.from + out.text.length, to: entry.to + out.text.length });
    out.text += text;
  }
  return out;
}

function dataLine(data, disputed) {
  const member = (key, value) => (value === undefined ? "" : stableJson({ [key]: value }).slice(1, -1));
  const conflicts = [];
  let text = DATA_START;
  for (const key of Object.keys(data).sort()) {
    if (text !== DATA_START) text += ",";
    const ours = member(key, data[key]), other = disputed.get(key);
    if (other) {
      conflicts.push({
        kind: "frontmatter", pointer: [{ id: data.id, title: data.title }, key], from: text.length, to: text.length + ours.length,
        base: member(key, other.base), ours, theirs: member(key, other.theirs),
      });
    }
    text += ours;
  }
  text += "} -->";
  if (text !== metadataLine(data)) throw new Error("The merged task data cannot be written.");
  return { text: `${text}\n`, conflicts };
}

function readableLine(data, sides, path) {
  const alike = sides.filter(side => lineFields(side.task.data) === lineFields(data));
  if (alike.length === 2) {
    const [x, y, z] = [alike[0].base, ...alike].map(side => side?.parts.meta), text = pick(x, y, z);
    return text === CLASH ? y : text;
  }
  if (alike.length) return alike[0].parts.meta;
  const source = parentOf(data) && sides.find(side => parentOf(side.task.data) === parentOf(data));
  const parent = source ? PARENT_PART.exec(source.parts.meta)?.[0] || "" : "", rest = metaLine({ ...data, parentId: "" }, { path });
  return rest ? `${parent && `${parent} · `}${rest}\n` : parent && `${parent} ${META}\n`;
}

function writeBlock({ data, disputed = new Map(), state, shown, sides, path, parts }) {
  const box = `- [${state.checkbox}] `, primary = `${box}${shown.text} ^orbit-${data.id}`;
  const line = sides.map(side => side.parts.line).find(text => text.trimEnd() === primary) ?? `${primary}\n`;
  const meta = readableLine(data, sides, path), [head, afterLine, beforeContent, afterContent, tail] = parts.words;
  const apart = meta && !sides.some(side => side.parts.meta) && !/(?:^|\n)[ \t]*\n$/.test(afterLine.text) ? "\n" : "";
  const out = joined([
    dataLine(data, disputed), head, { text: box }, shown, { text: line.slice(box.length + shown.text.length) }, afterLine, { text: apart + meta },
    beforeContent, parts.content, afterContent, parts.comments, tail, { text: parts.end },
  ]);
  const task = Buffer.byteLength(out.text, "utf8") > BLOCK_MAX_BYTES ? null : blockOf(out.text);
  if (!task) throw new Error("The merged task block cannot be read.");
  return { ...task, section: state.section, conflicts: out.conflicts };
}

function rewritten(raw, task, { path = "", data = task.data, shown = task.shown, state = { checkbox: task.checkbox, section: task.section } }) {
  const parts = partsOf(task);
  if (!parts) return null;
  const written = { words: parts.words.map(text => ({ text })), content: { text: parts.content }, comments: { text: parts.comments }, end: parts.end };
  return withTask(raw, task, writeBlock({ data, state, shown: { text: shown }, sides: [{ task, parts }], path, parts: written }));
}

const withoutTask = (raw, task) => raw.slice(0, task.start) + raw.slice(raw[task.end] === "\n" ? task.end + 1 : task.end);

function withTask(raw, task, { data, text, section }) {
  if (section === task.section) return raw.slice(0, task.start) + text + raw.slice(task.end);
  return insertBlocks(withoutTask(raw, task), [{ data: { ...data, status: section }, text }]);
}

module.exports = { CLASH, MANAGED, same, pick, parentOf, readNote, taskIn, blockOf, partsOf, regionOf, commentLines, joined, writeBlock, rewritten, withTask, withoutTask };
