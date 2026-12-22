"use strict";

const { createHash } = require("node:crypto");
const { safeNotePath } = require("../storage/vault-paths");
let _docAst = null;
const compareIsoTime = (a, b) => (_docAst ||= require("../markdown/doc-ast")).compareIsoTime(a, b);

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const STATUSES = ["backlog", "todo", "in-progress", "in-review", "done", "canceled"];
const SECTION_TITLES = Object.freeze(["待规划", "待处理", "进行中", "待验收", "已完成", "已取消"]);
const BEGIN = "<!-- orbit-tasks:begin -->", END = "<!-- orbit-tasks:end -->", META = "<!-- orbit-meta -->";
const LABEL = Object.freeze({ parent: "↳ 父任务", assignees: "负责", priority: "优先级", due: "截止", documents: "文档", source: "来源", comments: "评论", deleted: "（已删除）" });
const PRIORITY_LABEL = Object.freeze({ low: "低", medium: "中", high: "高", urgent: "紧急" });
const MANAGED_NOTICE = "> [!info] 由 Orbit 自动维护，请在看板中编辑任务。";
const FENCE_RE = /^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/;
const TASKS_PLUGIN_DATE = /(?:\s+[✅❌]\uFE0F?\s*\d{4}-\d{2}-\d{2})+$/;
const RESERVED_DELIM = /(?:^|\n)<!-- orbit-(?:tasks|task|content|comments):/;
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
const localOffsetMs = ms => -new Date(ms).getTimezoneOffset() * 60000;
const isLiveTaskPath = p => typeof p === "string" && TASK_FILE.test(p);
const isRolledTaskPath = p => typeof p === "string" && ROLLED_FILE.test(p);
const isPersonalTaskPath = p => isLiveTaskPath(p) || isRolledTaskPath(p);
const rolledTitle = p => p.slice(p.lastIndexOf("/") + 1).replace(/\.md$/i, "");
const checkReserved = content => { if (RESERVED_DELIM.test(maskCodeFences(content))) throw new Error("Task content contains reserved managed delimiters."); };

function rolledTaskPath(path, at, offsetMs = null) {
  const ms = Number(at), off = Number.isFinite(offsetMs) ? offsetMs : localOffsetMs(ms);
  const time = new Date(ms + off), folder = path.slice(0, path.lastIndexOf("/") + 1);
  return `${folder}${ROLLED_NAME} ${time.getUTCFullYear()} Q${Math.floor(time.getUTCMonth() / 3) + 1}.md`;
}

function maskCodeFences(raw) {
  if (!raw.includes("```") && !raw.includes("~~~")) return raw;
  const chunks = [];
  let fence = null, pos = 0, copyStart = 0, backticks = -2, tildes = -2, closer = -2;
  while (pos <= raw.length) {
    const nl = raw.indexOf("\n", pos), lineEnd = nl === -1 ? raw.length : nl;
    const hasCr = lineEnd > pos && raw.charCodeAt(lineEnd - 1) === 13, bodyEnd = hasCr ? lineEnd - 1 : lineEnd;
    let masked = false;
    if (fence) {
      masked = true;
      if (closer !== -1 && closer < pos) closer = raw.indexOf(fence, pos);
      if (closer !== -1 && closer < bodyEnd) {
        const m = FENCE_RE.exec(raw.slice(pos, bodyEnd));
        if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null;
      }
    } else {
      if (backticks !== -1 && backticks < pos) backticks = raw.indexOf("```", pos);
      if (tildes !== -1 && tildes < pos) tildes = raw.indexOf("~~~", pos);
      if ((backticks !== -1 && backticks < bodyEnd) || (tildes !== -1 && tildes < bodyEnd)) {
        const m = FENCE_RE.exec(raw.slice(pos, bodyEnd));
        if (m && !(m[1][0] === "`" && m[2].includes("`"))) { masked = true; fence = m[1]; closer = -2; }
      }
    }
    if (masked) {
      if (pos > copyStart) chunks.push(raw.slice(copyStart, pos));
      chunks.push(" ".repeat(bodyEnd - pos));
      if (hasCr) chunks.push("\r");
      if (nl !== -1) chunks.push("\n");
      copyStart = nl === -1 ? raw.length : nl + 1;
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  if (!chunks.length) return raw;
  if (copyStart < raw.length) chunks.push(raw.slice(copyStart));
  return chunks.join("");
}

const linkLabel = t => String(t).replace(/[\\[\]]/g, "\\$&").replace(/</g, "&lt;").replace(/\s+/g, " ").trim();
function relativeNotePath(path, from) {
  const base = from.split("/").slice(0, -1), parts = path.split("/");
  let shared = 0;
  while (shared < base.length && shared < parts.length - 1 && base[shared] === parts[shared]) shared++;
  const up = base.length - shared;
  return `${up ? "../".repeat(up) : "./"}${parts.slice(shared).join("/")}`;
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
  const masked = maskCodeFences(raw);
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
      data, start, end: close.end, metadataEnd, closeStart: close.start, section: section.status, text: block,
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
function taskBlock(data, content = "", eol = "\n", ctx = {}) {
  checkReserved(content);
  const meta = metaLine(data, ctx);
  return [
    metadataLine(data), `- [${data.status === "done" ? "x" : " "}] ${data.title} ^orbit-${data.id}`, "",
    ...(meta ? [meta] : []), "<!-- orbit-content:begin -->", content.replace(/\r?\n/g, eol),
    "<!-- orbit-content:end -->", `<!-- orbit-task:end ${data.id} -->`, "",
  ].join(eol);
}
function insertBlock(raw, block, status, parsed = parsePersonalTasks(raw)) {
  const index = STATUSES.indexOf(status);
  if (!parsed || index < 0) throw new Error("Missing task region or invalid status.");
  const eol = eolOf(raw), limit = parsed.headings[index + 1]?.start ?? parsed.end.start;
  let at = Math.min(parsed.headings[index].end, limit);
  if (raw.startsWith(eol, at) && at + eol.length <= limit) at += eol.length;
  return raw.slice(0, at) + block + eol + raw.slice(at);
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
    checkReserved(patch.description);
    const r = contentRange(block);
    if (!r) throw new Error("Task content region is missing; preserve its manual text.");
    edits.push({ ...r, text: patch.description.replace(/\r?\n/g, eol) + eol });
  }
  if (patch.title !== undefined || patch.status !== undefined) {
    const box = patch.status === undefined ? task.checkbox : data.status === "done" ? "x" : " ", typed = task.shown === task.data.title ? task.shown : task.shown.replace(TASKS_PLUGIN_DATE, "");
    const shown = patch.title === undefined ? typed : data.title;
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
function removeBlocks(raw, ids) {
  const parsed = parsePersonalTasks(raw), wanted = new Set(ids), tasks = (parsed?.tasks || []).filter(t => wanted.has(t.data.id));
  if (tasks.length !== wanted.size) throw new Error("A task block to move is no longer in its note.");
  let next = raw;
  for (const t of [...tasks].reverse()) next = next.slice(0, t.start) + next.slice(lineEndAfter(raw, t.end));
  return { raw: next, blocks: tasks.map(t => ({ data: t.data, text: t.text })) };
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

const createdAt = r => {
  const h = Array.isArray(r.history) ? r.history : [];
  const at = (h.find(e => Array.isArray(e.parents) && !e.parents.length) || h[0])?.at;
  return typeof at === "string" ? at : "";
};
const teamTime = (at, offsetMs = null) => {
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? new Date(ms + (Number.isFinite(offsetMs) ? offsetMs : localOffsetMs(ms))).toISOString().slice(0, 16).replace("T", " ") : "";
};
function commentRows(text) {
  const rows = text.replace(/\r\n?/g, "\n").replace(/<!--/g, "&lt;!--").replace(/\^(orbit-[0-9a-f-]{36}[ \t]*)$/gm, "&#94;$1").split("\n");
  let fence = null;
  for (const row of rows) {
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(row);
    if (!m) continue;
    if (!fence) fence = m[1];
    else if (m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null;
  }
  if (fence) rows.push(fence);
  return rows;
}
function projectComments(comments, taskId, eol = "\n", offsetMs = null) {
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
        const time = teamTime(createdAt(r), offsetMs), head = `${indent}- @${v.owner}${time ? ` · ${time}` : ""}：`, rows = commentRows(v.text);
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
  emptyRegion, appendTask, updatePersonalTask, removeBlocks, insertBlocks, sameTaskBlock, syncComments, projectComments,
  ARRAY_FIELDS, LABEL, META, maskCodeFences, contentRange, commentMarks, metaLine, metadataLine,
};
