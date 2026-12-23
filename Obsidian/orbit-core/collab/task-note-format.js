"use strict";

const { createHash } = require("node:crypto");
const { safeNotePath } = require("../storage/vault-paths");

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const STATUSES = ["backlog", "todo", "in-progress", "in-review", "done", "canceled"];
const SECTION_TITLES = Object.freeze(["待规划", "待处理", "进行中", "待验收", "已完成", "已取消"]);
const BEGIN = "<!-- orbit-tasks:begin -->", END = "<!-- orbit-tasks:end -->", META = "<!-- orbit-meta -->";
const LABEL = Object.freeze({ parent: "↳ 父任务", assignees: "负责", priority: "优先级", due: "截止", documents: "文档", source: "来源", comments: "评论", deleted: "（已删除）" });
const PRIORITY_LABEL = Object.freeze({ low: "低", medium: "中", high: "高", urgent: "紧急" });
const MEMBER_FILE = name => new RegExp(`^(?:[^/]+/)*[^/]+ \\(@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\\)/${name}$`, "i");
const TASK_FILE = MEMBER_FILE("任务与待办\\.md");
const ROLLED_NAME = "已完成任务", ROLLED_FILE = MEMBER_FILE(`${ROLLED_NAME} \\d{4} Q[1-4]\\.md`);
const PARSED_PERSONAL_CACHE_MAX = 16, PARSED_PERSONAL_CACHE_MAX_CHARACTERS = 1048576;
const ARRAY_FIELDS = ["assignees", "editors", "labels", "blockedBy", "links", "mentions", "related"];
const parsedPersonalCache = new Map();
let parsedPersonalCacheCharacters = 0;

const hash = t => createHash("sha256").update(t).digest("hex");
const eolOf = raw => (raw.includes("\r\n") ? "\r\n" : "\n");
const commentHash = t => hash(String(t || "").replace(/\r\n?/g, "\n"));
const lineEndAfter = (raw, pos) => pos + (raw.startsWith("\r\n", pos) ? 2 : raw[pos] === "\n" ? 1 : 0);
const lineError = (message, raw, at) => Object.assign(new Error(message), { line: raw.slice(0, at).split("\n").length });
const isLiveTaskPath = p => typeof p === "string" && TASK_FILE.test(p);
const isRolledTaskPath = p => typeof p === "string" && ROLLED_FILE.test(p);
const isPersonalTaskPath = p => isLiveTaskPath(p) || isRolledTaskPath(p);

function taskEnds(lines) {
  const ends = new Map();
  for (let i = 0; i < lines.length; i++) {
    const id = /^<!-- orbit-task:end ([0-9a-f-]{36}) -->\r?$/.exec(lines[i])?.[1];
    if (id) ends.set(id, ends.has(id) ? -1 : i);
  }
  return ends;
}
function provenEnd(lines, tail, close, id) {
  if (!(close > tail)) return false;
  if (close !== tail + 1 && !lines[tail + 1].startsWith("<!-- orbit-comments:begin " + id + " ")) return false;
  let next = close + 1;
  while (next < lines.length && !lines[next].trim()) next++;
  if (next < lines.length && !/^(?:<!-- orbit-(?:task:\{|tasks:end -->)|## .+ <!-- orbit-status-section:)/.test(lines[next])) return false;
  if (close === tail + 1) return true;
  const projected = lines.slice(tail + 1, close).join("\n") + "\n";
  const marks = commentMarks(projected, id, projected);
  return marks && !marks.typed && marks.start === 0 && marks.end === projected.length;
}
function scanTaskFences(raw) {
  const recovered = new Set();
  if (!raw.includes("```") && !raw.includes("~~~")) return { masked: raw, recovered };
  const { fenceTracker } = require("../markdown/fences");
  const lines = raw.split("\n"), masked = [];
  let track = fenceTracker(), ends, id = "", content = false, start = 0, ambiguous = 0;
  for (let i = 0; i < lines.length; i++) {
    const row = lines[i], line = row.endsWith("\r") ? row.slice(0, -1) : row;
    const primary = /^- \[[^\]]\] .* \^orbit-[0-9a-f-]{36}\s*$/.test(line);
    let code = track(primary ? line.slice(0, 6) : line);
    if (code?.fenceOpen) start = i + 1;
    if (code && content && /^<!-- orbit-(?:tasks|task|content|comments):/.test(line)) {
      if (ambiguous !== start && line === "<!-- orbit-content:end -->" && provenEnd(lines, i, (ends ||= taskEnds(lines)).get(id), id)) {
        recovered.add(id);
        track = fenceTracker();
        code = null;
      } else ambiguous = start;
    }
    if (code) { masked.push(" ".repeat(line.length) + row.slice(line.length)); continue; }
    masked.push(row);
    if (line === "<!-- orbit-content:end -->") { content = false; ambiguous = 0; }
    else if (line === "<!-- orbit-content:begin -->") content = ID.test(id);
    else if (line.startsWith("<!-- orbit-task:{") && line.endsWith(" -->")) {
      try { id = JSON.parse(line.slice("<!-- orbit-task:".length, -" -->".length)).id; } catch { id = ""; }
    }
  }
  if (ambiguous) throw Object.assign(new Error("Close the code fence on this line before editing the task; no text was changed."), { line: ambiguous });
  return { masked: masked.join("\n"), recovered };
}
const maskCodeFences = raw => scanTaskFences(raw).masked;

const linkLabel = t => String(t).replace(/[\\[\]]/g, "\\$&").replace(/</g, "&lt;").replace(/\s+/g, " ").trim();
function relativeNotePath(path, from) {
  const base = from.split("/").slice(0, -1), parts = path.split("/");
  let shared = 0;
  while (shared < base.length && shared < parts.length - 1 && base[shared] === parts[shared]) shared++;
  const up = base.length - shared;
  return `${up ? "../".repeat(up) : "./"}${parts.slice(shared).join("/")}`;
}
function linkedNotePath(target, from) {
  if (!/^\.\.?\//.test(target)) return target;
  const parts = from.split("/").slice(0, -1);
  for (const part of target.split("/")) if (part === "..") parts.pop(); else if (part !== ".") parts.push(part);
  return parts.join("/");
}
const linkDestination = target => (/^[^\s()<>[\]\\`%]*$/u.test(target) ? target : `<${target.replace(/[<>\\]/g, c => encodeURIComponent(c))}>`);
const noteLink = (label, p, fragment = "", from = "") => {
  const base = p ? (typeof from === "string" && from ? relativeNotePath(p, from) : p) : "";
  return `[${linkLabel(label)}](${linkDestination(fragment ? `${base}#${fragment}` : base)})`;
};
const parentPart = (parent, ctx, from) => (parent.blockId
  ? noteLink(parent.title, parent.path && parent.path !== ctx.path ? parent.path : "", `^${parent.blockId}`, from)
  : parent.path ? noteLink(parent.title, parent.path, "", from) : linkLabel(parent.title));
function sourcePart(data, from) {
  const heading = data.sourceHeading || "", name = data.note.split("/").at(-1).replace(/\.md$/i, "");
  const shown = heading.replace(/(^|\s)@(?:\{[^{}\r\n]*\}|[\p{L}\p{N}_-]+)/gu, "$1").replace(/\s+/g, " ").trim();
  const target = heading.replace(/%%|\[\[|\]\]|[#|^\\:[\]]/g, " ").replace(/\s+/g, " ").trim();
  return noteLink(shown ? `${name} › ${shown}` : name, data.note, data.sourceBlock ? `^${data.sourceBlock}` : target, from);
}
function metaLine(data, ctx = {}) {
  const parts = [], parent = data.parentId ? ctx.parent : null, from = ctx.path || "";
  if (parent?.title) parts.push(`${LABEL.parent}：${parentPart(parent, ctx, from)}`);
  if (data.assignees.length) parts.push(`${LABEL.assignees}：${data.assignees.map(l => `@${l}`).join(" ")}`);
  if (PRIORITY_LABEL[data.priority]) parts.push(`${LABEL.priority}：${PRIORITY_LABEL[data.priority]}`);
  if (data.due) parts.push(`${LABEL.due}：${data.due}`);
  if (data.links?.length) parts.push(`${LABEL.documents}：${data.links.map(p => noteLink(p.split("/").at(-1).replace(/\.md$/i, ""), p, "", from)).join(" · ")}`);
  if (data.sourceId && data.note) parts.push(`${LABEL.source}：${sourcePart(data, from)}`);
  return parts.length ? `${parts.join(" · ")} ${META}` : "";
}
function staleParentLabel(text, title) {
  const line = String(text || "").split(/\r?\n/).find(r => /<!-- orbit-meta -->\s*$/.test(r)), prefix = `${LABEL.parent}：`;
  if (!line?.startsWith(prefix) || typeof title !== "string" || !title) return false;
  const shown = line.slice(prefix.length), lbl = linkLabel(title);
  return !(shown.startsWith(`[${lbl}](`) || shown.startsWith(`${lbl} · `) || shown.startsWith(`${lbl} ${META}`));
}

function stableJson(value) {
  const sorted = x => (Array.isArray(x) ? x.map(sorted) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map(k => [k, sorted(x[k])])) : x);
  return JSON.stringify(sorted(value)).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

function checkList(val, max, ok, msg, unique = false) {
  if (!Array.isArray(val) || val.length > max || !val.every(v => ok(v)) || (unique && new Set(val).size !== val.length)) throw new Error(msg);
}
function validateMetadata(data) {
  if (!data || data.version !== 1 || !ID.test(data.id || "")) throw new Error("Personal task has an invalid orbit_id or metadata version.");
  if (!STATUSES.includes(data.status)) throw new Error("Personal task has an unsupported orbit_status.");
  if (!LOGIN.test(data.owner || "") || typeof data.title !== "string" || !data.title.trim() || data.title.length > 300 || /[\r\n\0]/.test(data.title)) {
    throw new Error("Invalid personal task owner or title.");
  }
  for (const f of ["assignees", "editors"]) checkList(data[f], 100, l => LOGIN.test(l), `Invalid personal task ${f}.`);
  if (!["team", "participants", "owner"].includes(data.permission) || !["none", "low", "medium", "high", "urgent"].includes(data.priority)) {
    throw new Error("Invalid personal task priority or permission.");
  }
  if (data.parentId !== undefined && (typeof data.parentId !== "string" || (data.parentId && !ID.test(data.parentId)))) throw new Error("Invalid personal task parentId.");
  for (const f of ["project", "cycle", "due", "note", "decisionId", "sourceId", "sourceBlock", "sourceHeading"]) {
    if (data[f] !== undefined && (typeof data[f] !== "string" || data[f].length > 1024 || data[f].includes("\0"))) throw new Error(`Invalid personal task ${f}.`);
  }
  for (const f of ["decisionId", "sourceId"]) if (data[f] && !ID.test(data[f])) throw new Error(`Invalid personal task ${f}.`);
  for (const f of ["labels", "blockedBy"]) {
    if (data[f] !== undefined) checkList(data[f], 100, v => typeof v === "string" && v.length <= 100 && (f !== "blockedBy" || ID.test(v)), `Invalid personal task ${f}.`);
  }
  if (data.links !== undefined) checkList(data.links, 20, safeNotePath, "Invalid personal task links.", true);
  if (data.mentions !== undefined) checkList(data.mentions, 100, id => ID.test(id), "Invalid personal task mentions.", true);
  if (data.related !== undefined) checkList(data.related, 100, id => ID.test(id) && id !== data.id, "Invalid personal task related tasks.", true);
  if (data.rank !== undefined && !Number.isFinite(data.rank)) throw new Error("Invalid personal task rank.");
  if (data.archived !== undefined && typeof data.archived !== "boolean") throw new Error("Invalid personal task archived value.");
  for (const f of ["createdAt", "updatedAt"]) {
    if (data[f] !== undefined && (typeof data[f] !== "string" || data[f].length > 40 || !Number.isFinite(Date.parse(data[f])))) throw new Error(`Invalid personal task ${f}.`);
  }
  for (const f of ["createdBy", "updatedBy"]) if (data[f] !== undefined && !LOGIN.test(data[f])) throw new Error(`Invalid personal task ${f}.`);
}

function uniqueLine(raw, text, required = true, masked = null) {
  const source = masked ?? maskCodeFences(raw), tLen = text.length, sLen = source.length;
  let hitStart = -1;
  if (!tLen) {
    const hits = [...source.matchAll(/^.*$/gm)].filter(m => m[0].replace(/\r$/, "") === "");
    if (hits.length > 1 || (required && !hits.length)) throw new Error(`Missing or ambiguous managed delimiter: ${text}`);
    return hits[0] ? { start: hits[0].index, end: lineEndAfter(raw, hits[0].index) } : null;
  }
  for (let from = 0; from <= sLen - tLen;) {
    const idx = source.indexOf(text, from);
    if (idx === -1) break;
    const atStart = idx === 0 || source.charCodeAt(idx - 1) === 10, after = idx + tLen;
    const nlPos = after < sLen && source.charCodeAt(after) === 13 ? after + 1 : after;
    if (atStart && (nlPos === sLen || source.charCodeAt(nlPos) === 10)) {
      if (hitStart !== -1) throw new Error(`Missing or ambiguous managed delimiter: ${text}`);
      hitStart = idx;
    }
    from = idx + 1;
  }
  if (hitStart === -1) {
    if (required) throw new Error(`Missing or ambiguous managed delimiter: ${text}`);
    return null;
  }
  return { start: hitStart, end: lineEndAfter(raw, hitStart + tLen) };
}

function contentRange(block, masked = null) {
  const source = masked ?? maskCodeFences(block);
  const begin = uniqueLine(block, "<!-- orbit-content:begin -->", false, source);
  const end = uniqueLine(block, "<!-- orbit-content:end -->", false, source);
  if (Boolean(begin) !== Boolean(end) || (begin && begin.end > end.start)) {
    throw new Error("Invalid task content delimiters; preserve the manual text.");
  }
  return begin ? { start: begin.end, end: end.start } : null;
}

function commentMarks(block, id, source) {
  const openings = [...source.matchAll(/^<!-- orbit-comments:begin ([0-9a-f-]{36}) ([0-9a-f]{64}) -->\r?$/gm)];
  const end = uniqueLine(block, `<!-- orbit-comments:end ${id} -->`, false, source);
  if (!openings.length && !end) return null;
  if (openings.length !== 1 || openings[0][1] !== id || !end) throw new Error("Invalid projected comment delimiters.");
  const m = openings[0], start = m.index;
  const from = start + m[0].length + (block[start + m[0].length] === "\n" ? 1 : 0);
  const slice = block.slice(from, end.start);
  return { start, end: end.end, from, to: end.start, typed: from > end.start || (commentHash(slice) !== m[2] && hash(slice) !== m[2]) };
}
function commentRange(block, id, masked = null) {
  const marks = commentMarks(block, id, masked ?? maskCodeFences(block));
  if (marks?.typed) throw new Error("Projected comments were edited manually; preserve them and review before syncing.");
  return marks;
}

function rememberParsed(raw, value) {
  if (parsedPersonalCache.has(raw)) parsedPersonalCacheCharacters -= raw.length;
  parsedPersonalCache.set(raw, value);
  parsedPersonalCacheCharacters += raw.length;
  for (const key of parsedPersonalCache.keys()) {
    if (parsedPersonalCache.size <= PARSED_PERSONAL_CACHE_MAX && parsedPersonalCacheCharacters <= PARSED_PERSONAL_CACHE_MAX_CHARACTERS) break;
    parsedPersonalCache.delete(key);
    parsedPersonalCacheCharacters -= key.length;
  }
}
function cloneParsedPersonal(p) {
  if (!p) return null;
  return {
    begin: { ...p.begin }, end: { ...p.end }, headings: p.headings.map(h => ({ ...h })),
    tasks: p.tasks.map(t => {
      const data = { ...t.data };
      for (const k of ARRAY_FIELDS) if (Array.isArray(data[k])) data[k] = data[k].slice();
      return { ...t, data };
    }),
  };
}

function parsePersonalTasks(raw) {
  const cacheable = typeof raw === "string" && raw.length <= 262144;
  if (cacheable && parsedPersonalCache.has(raw)) {
    const cached = parsedPersonalCache.get(raw);
    parsedPersonalCache.delete(raw);
    parsedPersonalCache.set(raw, cached);
    return cloneParsedPersonal(cached);
  }
  const { masked, recovered } = scanTaskFences(raw);
  const begin = uniqueLine(raw, BEGIN, false, masked);
  const end = uniqueLine(raw, END, false, masked);
  if (!begin && !end) {
    if (cacheable) rememberParsed(raw, null);
    return null;
  }
  if (!begin || !end || begin.end > end.start) throw new Error("Invalid personal task region; no text was rewritten.");
  const regionMasked = masked.slice(begin.end, end.start);
  const headings = [...regionMasked.matchAll(/^## [^\r\n]+ <!-- orbit-status-section:([a-z-]+) -->\r?$/gm)].map(m => {
    const s = begin.end + m.index, rawEnd = s + m[0].length;
    return { status: m[1], start: s, end: rawEnd + (raw[rawEnd] === "\n" ? 1 : 0) };
  });
  if (headings.length !== STATUSES.length || headings.some((h, i) => h.status !== STATUSES[i])) {
    throw new Error("Personal task status headings are missing, duplicated or out of order.");
  }
  const tasks = [], ids = new Set();
  const markers = [...regionMasked.matchAll(/^<!-- orbit-task:(\{[^\r\n]*\}) -->\r?$/gm)];
  const opened = [...regionMasked.matchAll(/^<!-- orbit-task:(?!end )/gm)];
  if (opened.length !== markers.length) {
    const sound = new Set(markers.map(m => m.index)), broken = opened.find(m => !sound.has(m.index));
    throw lineError("Invalid personal task metadata delimiter.", raw, begin.end + (broken?.index ?? 0));
  }
  const endings = [...regionMasked.matchAll(/^<!-- orbit-task:end ([^\r\n]+) -->\r?$/gm)];
  const outsideEnd = /^<!-- orbit-task:end /m.test(masked.slice(0, begin.end))
    || /^<!-- orbit-task:end /m.test(masked.slice(end.start));
  const closeById = new Map();
  if (!outsideEnd) {
    for (const m of endings) {
      const id = m[1];
      if (closeById.has(id)) {
        closeById.set(id, null);
        continue;
      }
      const cStart = begin.end + m.index;
      const lineLen = m[0].endsWith("\r") ? m[0].length - 1 : m[0].length;
      closeById.set(id, { start: cStart, end: lineEndAfter(raw, cStart + lineLen) });
    }
  }
  let secIdx = 0;
  for (const m of markers) {
    const data = JSON.parse(m[1]);
    validateMetadata(data);
    if (ids.has(data.id)) throw new Error("Personal task has multiple primary anchors or duplicate IDs.");
    ids.add(data.id);
    const start = begin.end + m.index, rawEnd = start + m[0].length, metadataEnd = rawEnd + (raw[rawEnd] === "\n" ? 1 : 0);
    const close = closeById.get(data.id) || uniqueLine(raw, `<!-- orbit-task:end ${data.id} -->`, true, masked);
    if (close.start < metadataEnd || close.end > end.start || (tasks.length && start < tasks.at(-1).end)) throw new Error("Overlapping personal task blocks.");
    while (secIdx + 1 < headings.length && headings[secIdx + 1].start < start) secIdx++;
    const section = headings[secIdx]?.start < start ? headings[secIdx] : headings.findLast(h => h.start < start);
    const sectionIndex = section === headings[secIdx] ? secIdx : headings.indexOf(section);
    if (!section || close.end > (headings[sectionIndex + 1]?.start ?? end.start)) throw new Error("A task crosses a status heading.");
    const block = raw.slice(start, close.end), blockMasked = masked.slice(start, close.end), innerMasked = masked.slice(metadataEnd, close.start);
    const anchorToken = `^orbit-${data.id}`;
    let anchorLineStart = -1, anchorLineEnd = -1, searchPos = 0;
    while (searchPos < innerMasked.length) {
      const hit = innerMasked.indexOf(anchorToken, searchPos);
      if (hit === -1) break;
      let p = hit + anchorToken.length;
      while (p < innerMasked.length && [32, 9, 13].includes(innerMasked.charCodeAt(p))) p++;
      if (p === innerMasked.length || innerMasked.charCodeAt(p) === 10) {
        if (anchorLineStart !== -1) throw new Error("Task has multiple primary anchors.");
        const prevNl = innerMasked.lastIndexOf("\n", hit - 1);
        anchorLineStart = prevNl === -1 ? 0 : prevNl + 1;
        anchorLineEnd = p;
        searchPos = p + 1;
      } else searchPos = hit + 1;
    }
    if (anchorLineStart === -1) throw new Error("Task is missing its primary checkbox anchor.");
    const anchorLine = innerMasked.slice(anchorLineStart, anchorLineEnd), primary = /^- \[([^\]])\] (.*) \^orbit-[0-9a-f-]{36}\s*$/.exec(anchorLine);
    if (!primary) throw new Error("Task is missing its primary checkbox anchor.");
    const rawLine = raw.slice(metadataEnd + anchorLineStart, metadataEnd + anchorLineEnd).replace(/\r$/, "");
    if (rawLine !== anchorLine.replace(/\r$/, "")) throw new Error(`Missing or ambiguous managed delimiter: ${anchorLine.replace(/\r$/, "")}`);
    const content = contentRange(block, blockMasked), primaryOffset = metadataEnd + anchorLineStart - start;
    if (content && primaryOffset >= content.start && primaryOffset < content.end) throw new Error("The primary checkbox overlaps user-editable content.");
    tasks.push({
      data, ...(recovered.has(data.id) ? { unfinishedFence: true } : {}), start, end: close.end, metadataEnd, closeStart: close.start, section: section.status, text: block,
      primaryStart: metadataEnd + anchorLineStart, primaryEnd: metadataEnd + anchorLineStart + anchorLine.trimEnd().length,
      checkbox: primary[1], shown: primary[2], description: content ? block.slice(content.start, content.end).replace(/\r?\n$/, "") : "",
    });
  }
  if (endings.length !== tasks.length) throw new Error("Unmatched personal task delimiters; preserve all blocks.");
  const result = { begin, end, headings, tasks };
  if (cacheable) {
    rememberParsed(raw, result);
    return cloneParsedPersonal(result);
  }
  return result;
}

const emptyRegion = (eol = "\n") =>
  `${BEGIN}${eol}${STATUSES.map((s, i) => `${eol}## ${SECTION_TITLES[i]} <!-- orbit-status-section:${s} -->${eol}${eol}`).join("")}${END}${eol}`;
const metadataLine = data => {
  validateMetadata(data);
  return `<!-- orbit-task:${stableJson(data)} -->`;
};
function insertBlock(raw, block, status, parsed = parsePersonalTasks(raw)) {
  const index = STATUSES.indexOf(status);
  if (!parsed || index < 0) throw new Error("Missing task region or invalid status.");
  const eol = eolOf(raw), limit = parsed.headings[index + 1]?.start ?? parsed.end.start;
  let at = Math.min(parsed.headings[index].end, limit);
  if (raw.startsWith(eol, at) && at + eol.length <= limit) at += eol.length;
  return raw.slice(0, at) + block + eol + raw.slice(at);
}

function writtenText({ data, text }) {
  const block = text.replace(/\r\n/g, "\n"), masked = maskCodeFences(block), from = block.indexOf("\n") + 1;
  const region = masked.slice(from).search(/^<!-- orbit-(?:content|comments):begin\b/m), head = masked.slice(from, region < 0 ? masked.length : from + region);
  const meta = /^[^\n]*<!-- orbit-meta -->\n/m.exec(head), derived = [{ start: 0, end: from }];
  if (meta) derived.push({ start: from + meta.index, end: from + meta.index + meta[0].length });
  let comments = null;
  try { comments = commentRange(block, data.id, masked); } catch {}
  if (comments) derived.push(comments);
  return derived.reverse().reduce((rest, part) => rest.slice(0, part.start) + rest.slice(part.end), block).replace(/\n{2,}/g, "\n").trim();
}
const sameTaskBlock = (a, b) => stableJson(a.data) === stableJson(b.data) && writtenText(a) === writtenText(b);
const sameMaking = (a, b) => a.createdAt === b.createdAt && a.createdBy === b.createdBy;
const APART = /[\s\p{P}\p{S}]/u;
function retitled(shown, from, to) {
  if (shown === from) return to;
  if (shown.startsWith(from) && APART.test(shown[from.length])) return to + shown.slice(from.length);
  if (shown.endsWith(from) && APART.test(shown[shown.length - from.length - 1])) return shown.slice(0, -from.length) + to;
  return shown;
}
function insertBlocks(raw, blocks) {
  const parsed = parsePersonalTasks(raw);
  if (!parsed) throw new Error("Missing task region or invalid status.");
  const known = new Set(parsed.tasks.map(t => t.data.id));
  if (blocks.some(b => known.has(b.data.id))) throw new Error("Task already exists; nothing was overwritten.");
  if (blocks.some(b => b.text.includes("\r\n") !== (eolOf(raw) === "\r\n") && b.text.includes("\n"))) {
    throw new Error("The two task notes use different line endings; nothing was moved.");
  }
  let next = raw;
  for (const b of [...blocks].reverse()) next = insertBlock(next, b.text, b.data.status);
  return next;
}

module.exports = {
  STATUSES, BEGIN, END, MEMBER_FILE, PARSED_PERSONAL_CACHE_MAX_CHARACTERS, isPersonalTaskPath, isLiveTaskPath, isRolledTaskPath,
  staleParentLabel, stableJson, parsePersonalTasks, emptyRegion, insertBlocks, sameTaskBlock, sameMaking, retitled,
  ARRAY_FIELDS, LABEL, META, linkedNotePath, maskCodeFences, contentRange, commentMarks, metaLine, metadataLine,
  LOGIN, ROLLED_NAME, eolOf, lineEndAfter, commentHash, commentRange, insertBlock,
};
