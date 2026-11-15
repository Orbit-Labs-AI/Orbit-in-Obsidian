"use strict";
// This module owns only delimited task blocks. Text outside those blocks is never regenerated.
const { createHash } = require("node:crypto");
const { t } = require("../runtime/i18n");
// core.js loads markdown.js, which loads this module; look the helper up at call time so the cycle never sees a
// half-initialized core.
const { safeNotePath } = require("../storage/vault-paths");
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const STATUSES = ["backlog", "todo", "in-progress", "in-review", "done", "canceled"];
const TITLES = ["Backlog", "To do", "In progress", "In review", "Done", "Canceled"];
const BEGIN = "<!-- orbit-tasks:begin -->", END = "<!-- orbit-tasks:end -->", META = "<!-- orbit-meta -->";
// Generated lines are a shared data format: every member's device must write identical bytes, so these labels
// and the comment clock (team time, UTC+08:00) never follow the local UI language or time zone.
const LABEL = Object.freeze({ parent: "↳ 父任务", assignees: "负责", priority: "优先级", due: "截止", documents: "文档", source: "来源", comments: "评论", deleted: "（已删除）" });
const PRIORITY_LABEL = Object.freeze({ low: "低", medium: "中", high: "高", urgent: "紧急" });
// The one neutral line in Orbit-managed member files (任务与待办.md, 个人看板.md); vault data, not UI text.
const MANAGED_NOTICE = "> [!info] 由 Orbit 自动维护，请在看板中编辑任务。";
const TEAM_OFFSET_MS = 8 * 60 * 60 * 1000;
const hash = text => createHash("sha256").update(text).digest("hex");
const eolOf = raw => raw.includes("\r\n") ? "\r\n" : "\n";
const commentHash = text => hash(String(text || "").replace(/\r\n?/g, "\n"));
const FENCE_RE = /^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/;
function maskCodeFences(raw) {
  if (!raw.includes("```") && !raw.includes("~~~")) return raw;
  const chunks = [];
  let fence = null, pos = 0, copyStart = 0;
  while (pos <= raw.length) {
    const nl = raw.indexOf("\n", pos);
    const lineEnd = nl === -1 ? raw.length : nl;
    const hasCr = lineEnd > pos && raw.charCodeAt(lineEnd - 1) === 13;
    const bodyEnd = hasCr ? lineEnd - 1 : lineEnd;
    let masked = false;
    if (fence) {
      masked = true;
      if (raw.indexOf(fence, pos) !== -1 && raw.indexOf(fence, pos) < bodyEnd) {
        const marker = FENCE_RE.exec(raw.slice(pos, bodyEnd));
        if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      }
    } else {
      const bt = raw.indexOf("```", pos), tl = raw.indexOf("~~~", pos);
      if ((bt !== -1 && bt < bodyEnd) || (tl !== -1 && tl < bodyEnd)) {
        const marker = FENCE_RE.exec(raw.slice(pos, bodyEnd));
        if (marker && !(marker[1][0] === "`" && marker[2].includes("`"))) {
          masked = true;
          fence = marker[1];
        }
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
const encodeTarget = text => text.replace(/[%\s()<>[\]\\^`]/g, char => ({ "(": "%28", ")": "%29" })[char] || encodeURIComponent(char));
const linkLabel = text => String(text).replace(/[\\[\]]/g, "\\$&").replace(/</g, "&lt;").replace(/\s+/g, " ").trim();
function noteLink(label, path, fragment = "") { return `[${linkLabel(label)}](${path ? encodeTarget(path) : ""}${fragment ? `#${fragment}` : ""})`; }
// One readable line under the checkbox; machine data stays in the metadata comment. Same-note parents use a block link
// that survives status moves; other notes are linked by vault path so Obsidian can update them on rename.
function metaLine(data, context = {}) {
  const parts = [], parent = data.parentId ? context.parent : null;
  if (parent?.title) parts.push(`${LABEL.parent}：${parent.blockId ? noteLink(parent.title, parent.path && parent.path !== context.path ? parent.path : "", `^${parent.blockId}`) : parent.path ? noteLink(parent.title, parent.path) : linkLabel(parent.title)}`);
  if (data.assignees.length) parts.push(`${LABEL.assignees}：${data.assignees.map(login => `@${login}`).join(" ")}`);
  if (PRIORITY_LABEL[data.priority]) parts.push(`${LABEL.priority}：${PRIORITY_LABEL[data.priority]}`);
  if (data.due) parts.push(`${LABEL.due}：${data.due}`);
  // Linked documents stay readable links in the member file: 文档：[name](path) · [name](path).
  if (data.links?.length) parts.push(`${LABEL.documents}：${data.links.map(path => noteLink(path.split("/").at(-1).replace(/\.md$/i, ""), path)).join(" · ")}`);
  if (data.sourceId && data.note) {
    const heading = data.sourceHeading || "", name = data.note.split("/").at(-1).replace(/\.md$/i, "");
    const shown = heading.replace(/(^|\s)@(?:\{[^{}\r\n]*\}|[\p{L}\p{N}_-]+)/gu, "$1").replace(/\s+/g, " ").trim();
    // Obsidian matches heading links after replacing its reserved link characters with spaces.
    const target = heading.replace(/%%|\[\[|\]\]|[#|^\\:[\]]/g, " ").replace(/\s+/g, " ").trim();
    parts.push(`${LABEL.source}：${noteLink(shown ? `${name} › ${shown}` : name, data.note, data.sourceBlock ? `^${data.sourceBlock}` : target ? encodeTarget(target) : "")}`);
  }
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
// The meta line lives between the checkbox and the first managed region. Insert it only there and never touch a
// handwritten line; ambiguous copies are left alone.
function metaEdit(block, task, meta, eol) {
  const from = task.primaryEnd - task.start, region = /^<!-- orbit-(?:content|comments):begin\b/m.exec(block.slice(from));
  const to = region ? from + region.index : task.closeStart - task.start;
  const hits = [...maskCodeFences(block.slice(from, to)).matchAll(/^[^\r\n]*<!-- orbit-meta -->\r?$/gm)];
  if (hits.length > 1) return null;
  if (hits.length) {
    const start = from + hits[0].index; let end = start + hits[0][0].length; if (block[end] === "\n") end++;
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
// A member's task list: 任务与待办.md directly in a folder named "<alias> (@<login>)", wherever the member root puts it
// (0.1.0; builds before 0.1.0 knew only 团队/成员与分工/<member>/).
const MEMBER_FILE = name => new RegExp(`^(?:[^/]+/)*[^/]+ \\(@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\\)/${name}$`, "i");
const TASK_FILE = MEMBER_FILE("任务与待办\\.md");
// A period page beside it (0.1.0-dev.5): "已完成任务 <YYYY> Q<n>.md" holds the closed tasks that the owner's device rolled
// out of the live file, as a whole member task document (`orbit_kind: personal-tasks`, the same region and blocks), so
// every build indexes them with the same IDs. Vault data, not UI text; the name holds no archive word, because sources
// under an archive segment are never scanned.
const ROLLED_NAME = "已完成任务", ROLLED_FILE = MEMBER_FILE(`${ROLLED_NAME} \\d{4} Q[1-4]\\.md`);
function isLiveTaskPath(path) { return typeof path === "string" && TASK_FILE.test(path); }
function isRolledTaskPath(path) { return typeof path === "string" && ROLLED_FILE.test(path); }
// A member task document by its path: the live file or one of its period pages.
function isPersonalTaskPath(path) { return isLiveTaskPath(path) || isRolledTaskPath(path); }
// The period page of a task last changed at `at` (ms), beside the member task document `path`: by quarter, on the team
// clock (UTC+08:00), so every device of the member names the same page.
function rolledTaskPath(path, at) {
  const time = new Date(at + TEAM_OFFSET_MS), folder = path.slice(0, path.lastIndexOf("/") + 1);
  return `${folder}${ROLLED_NAME} ${time.getUTCFullYear()} Q${Math.floor(time.getUTCMonth() / 3) + 1}.md`;
}
// A period page's own name, for its heading.
function rolledTitle(path) { return path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, ""); }
function validateMetadata(data) {
  if (!data || data.version !== 1 || !ID.test(data.id || "")) throw new Error("Personal task has an invalid orbit_id or metadata version.");
  if (!STATUSES.includes(data.status)) throw new Error("Personal task has an unsupported orbit_status.");
  if (!LOGIN.test(data.owner || "") || typeof data.title !== "string" || !data.title.trim() || data.title.length > 300 || /[\r\n\0]/.test(data.title)) throw new Error("Invalid personal task owner or title.");
  for (const field of ["assignees", "editors"]) if (!Array.isArray(data[field]) || data[field].length > 100 || data[field].some(login => !LOGIN.test(login))) throw new Error(`Invalid personal task ${field}.`);
  if (!["team", "participants", "owner"].includes(data.permission) || !["none", "low", "medium", "high", "urgent"].includes(data.priority)) throw new Error("Invalid personal task priority or permission.");
  if (data.parentId !== undefined && (typeof data.parentId !== "string" || (data.parentId && !ID.test(data.parentId)))) throw new Error("Invalid personal task parentId.");
  for (const field of ["project", "cycle", "due", "note", "decisionId", "sourceId", "sourceBlock", "sourceHeading"]) if (data[field] !== undefined && (typeof data[field] !== "string" || data[field].length > 1024 || data[field].includes("\0"))) throw new Error(`Invalid personal task ${field}.`);
  for (const field of ["decisionId", "sourceId"]) if (data[field] && !ID.test(data[field])) throw new Error(`Invalid personal task ${field}.`);
  for (const field of ["labels", "blockedBy"]) if (data[field] !== undefined && (!Array.isArray(data[field]) || data[field].length > 100 || data[field].some(value => typeof value !== "string" || value.length > 100 || (field === "blockedBy" && !ID.test(value))))) throw new Error(`Invalid personal task ${field}.`);
  // Optional linked documents. Older builds ignore the field and keep it when they rewrite the metadata.
  if (data.links !== undefined && (!Array.isArray(data.links) || data.links.length > 20 || data.links.some(path => !safeNotePath(path)) || new Set(data.links).size !== data.links.length)) throw new Error("Invalid personal task links.");
  // Optional linked mentions (Orbit Collab 0.0.6): candidate IDs in the member's chosen order. Builds before 0.0.6 do
  // not read the field, and keep it when they rewrite the metadata ({ ...data, ...patch }).
  if (data.mentions !== undefined && (!Array.isArray(data.mentions) || data.mentions.length > 100 || data.mentions.some(id => !ID.test(id)) || new Set(data.mentions).size !== data.mentions.length)) throw new Error("Invalid personal task mentions.");
  // Optional related tasks (0.1.0-dev.5): task IDs, stored once on the task the member was editing; the index gives both
  // sides `relatedIds`. The readable meta line never shows them. Builds before 0.1.0-dev.5 do not read the field and
  // keep it when they rewrite the metadata ({ ...data, ...patch }).
  if (data.related !== undefined && (!Array.isArray(data.related) || data.related.length > 100 || data.related.some(id => !ID.test(id) || id === data.id) || new Set(data.related).size !== data.related.length)) throw new Error("Invalid personal task related tasks.");
  if (data.rank !== undefined && !Number.isFinite(data.rank)) throw new Error("Invalid personal task rank.");
  if (data.archived !== undefined && typeof data.archived !== "boolean") throw new Error("Invalid personal task archived value.");
  // When and by whom the task was created and last changed through Orbit (0.1.0). Builds before 0.1.0 do not read these
  // fields and keep them when they rewrite the metadata ({ ...data, ...patch }).
  for (const field of ["createdAt", "updatedAt"]) if (data[field] !== undefined && (typeof data[field] !== "string" || data[field].length > 40 || !Number.isFinite(Date.parse(data[field])))) throw new Error(`Invalid personal task ${field}.`);
  for (const field of ["createdBy", "updatedBy"]) if (data[field] !== undefined && !LOGIN.test(data[field])) throw new Error(`Invalid personal task ${field}.`);
}
function uniqueLine(raw, text, required = true, masked = null) {
  const source = masked ?? maskCodeFences(raw);
  const tLen = text.length, sLen = source.length;
  let hitStart = -1;
  if (tLen === 0) {
    const hits = [...source.matchAll(/^.*$/gm)].filter(match => match[0].replace(/\r$/, "") === text);
    if (hits.length > 1 || (required && !hits.length)) throw new Error(`Missing or ambiguous managed delimiter: ${text}`);
    if (!hits[0]) return null;
    const end = hits[0].index;
    return { start: end, end: end + (raw.startsWith("\r\n", end) ? 2 : raw[end] === "\n" ? 1 : 0) };
  }
  let from = 0;
  while (from <= sLen - tLen) {
    const idx = source.indexOf(text, from);
    if (idx === -1) break;
    const atLineStart = idx === 0 || source.charCodeAt(idx - 1) === 10;
    const after = idx + tLen;
    const nlPos = after < sLen && source.charCodeAt(after) === 13 ? after + 1 : after;
    const atLineEnd = nlPos === sLen || source.charCodeAt(nlPos) === 10;
    if (atLineStart && atLineEnd) {
      if (hitStart !== -1) throw new Error(`Missing or ambiguous managed delimiter: ${text}`);
      hitStart = idx;
    }
    from = idx + 1;
  }
  if (hitStart === -1) {
    if (required) throw new Error(`Missing or ambiguous managed delimiter: ${text}`);
    return null;
  }
  const end = hitStart + tLen;
  return { start: hitStart, end: end + (raw.startsWith("\r\n", end) ? 2 : raw[end] === "\n" ? 1 : 0) };
}
function contentRange(block, masked = null) {
  const source = masked ?? maskCodeFences(block);
  const begin = uniqueLine(block, "<!-- orbit-content:begin -->", false, source), end = uniqueLine(block, "<!-- orbit-content:end -->", false, source);
  if (Boolean(begin) !== Boolean(end) || (begin && begin.end > end.start)) throw new Error("Invalid task content delimiters; preserve the manual text.");
  return begin ? { start: begin.end, end: end.start } : null;
}
function commentRange(block, id, masked = null) {
  const source = masked ?? maskCodeFences(block);
  const openings = [...source.matchAll(/^<!-- orbit-comments:begin ([0-9a-f-]{36}) ([0-9a-f]{64}) -->\r?$/gm)];
  const end = uniqueLine(block, `<!-- orbit-comments:end ${id} -->`, false, source);
  if (!openings.length && !end) return null;
  if (openings.length !== 1 || openings[0][1] !== id || !end) throw new Error("Invalid projected comment delimiters.");
  const match = openings[0], start = match.index, from = start + match[0].length + (block[start + match[0].length] === "\n" ? 1 : 0);
  const slice = block.slice(from, end.start);
  if (from > end.start || (commentHash(slice) !== match[2] && hash(slice) !== match[2])) throw new Error("Projected comments were edited manually; preserve them and review before syncing.");
  return { start, end: end.end, from, to: end.start };
}
const parsedPersonalCache = new Map();
const PARSED_PERSONAL_CACHE_MAX = 16;
function cloneTaskData(data) {
  const out = { ...data };
  for (const key of ["assignees", "editors", "labels", "blockedBy", "links", "mentions", "related"]) {
    if (Array.isArray(data[key])) out[key] = data[key].slice();
  }
  return out;
}
function cloneParsedPersonal(parsed) {
  if (!parsed) return null;
  return {
    begin: { ...parsed.begin },
    end: { ...parsed.end },
    headings: parsed.headings.map(h => ({ ...h })),
    tasks: parsed.tasks.map(t => ({ ...t, data: cloneTaskData(t.data) })),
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
  const begin = uniqueLine(raw, BEGIN, false, masked), end = uniqueLine(raw, END, false, masked);
  if (!begin && !end) {
    if (cacheable) {
      if (parsedPersonalCache.size >= PARSED_PERSONAL_CACHE_MAX) parsedPersonalCache.delete(parsedPersonalCache.keys().next().value);
      parsedPersonalCache.set(raw, null);
    }
    return null;
  }
  if (!begin || !end || begin.end > end.start) throw new Error("Invalid personal task region; no text was rewritten.");
  const regionMasked = masked.slice(begin.end, end.start);
  const headings = [...regionMasked.matchAll(/^## [^\r\n]+ <!-- orbit-status-section:([a-z-]+) -->\r?$/gm)].map(match => ({ status: match[1], start: begin.end + match.index, end: begin.end + match.index + match[0].length + 1 }));
  if (headings.length !== STATUSES.length || headings.some((heading, index) => heading.status !== STATUSES[index])) throw new Error("Personal task status headings are missing, duplicated or out of order.");
  const tasks = [], ids = new Set();
  const markers = [...regionMasked.matchAll(/^<!-- orbit-task:(\{[^\r\n]*\}) -->\r?$/gm)];
  if ([...regionMasked.matchAll(/^<!-- orbit-task:(?!end )/gm)].length !== markers.length) throw new Error("Invalid personal task metadata delimiter.");
  const endings = [...regionMasked.matchAll(/^<!-- orbit-task:end ([^\r\n]+) -->\r?$/gm)];
  const outsideEnd = masked.indexOf("<!-- orbit-task:end ") !== -1 && (masked.indexOf("<!-- orbit-task:end ") < begin.end || masked.lastIndexOf("<!-- orbit-task:end ") >= end.start);
  const closeById = new Map();
  if (!outsideEnd) {
    for (let i = 0; i < endings.length; i++) {
      const m = endings[i], id = m[1];
      if (closeById.has(id)) { closeById.set(id, null); continue; }
      const cStart = begin.end + m.index;
      const lineLen = m[0].endsWith("\r") ? m[0].length - 1 : m[0].length;
      const cTextEnd = cStart + lineLen;
      closeById.set(id, { start: cStart, end: cTextEnd + (raw.startsWith("\r\n", cTextEnd) ? 2 : raw[cTextEnd] === "\n" ? 1 : 0) });
    }
  }
  let secIdx = 0;
  for (const match of markers) {
    const data = JSON.parse(match[1]); validateMetadata(data);
    if (ids.has(data.id)) throw new Error("Personal task has multiple primary anchors or duplicate IDs."); ids.add(data.id);
    const start = begin.end + match.index, metadataEnd = start + match[0].length + 1;
    const close = closeById.get(data.id) || uniqueLine(raw, `<!-- orbit-task:end ${data.id} -->`, true, masked);
    if (close.start < metadataEnd || close.end > end.start || (tasks.length && start < tasks.at(-1).end)) throw new Error("Overlapping personal task blocks.");
    while (secIdx + 1 < headings.length && headings[secIdx + 1].start < start) secIdx++;
    const section = headings[secIdx]?.start < start ? headings[secIdx] : headings.findLast(heading => heading.start < start);
    const sectionIndex = section === headings[secIdx] ? secIdx : headings.indexOf(section);
    if (!section || close.end > (headings[sectionIndex + 1]?.start ?? end.start)) throw new Error("A task crosses a status heading.");
    const block = raw.slice(start, close.end), blockMasked = masked.slice(start, close.end), innerMasked = masked.slice(metadataEnd, close.start);
    const anchorToken = `^orbit-${data.id}`;
    let anchorLineStart = -1, anchorLineEnd = -1, searchPos = 0;
    while (searchPos < innerMasked.length) {
      const hit = innerMasked.indexOf(anchorToken, searchPos);
      if (hit === -1) break;
      const tailPos = hit + anchorToken.length;
      let p = tailPos;
      while (p < innerMasked.length && (innerMasked.charCodeAt(p) === 32 || innerMasked.charCodeAt(p) === 9 || innerMasked.charCodeAt(p) === 13)) p++;
      if (p === innerMasked.length || innerMasked.charCodeAt(p) === 10) {
        if (anchorLineStart !== -1) throw new Error("Task has multiple primary anchors.");
        const prevNl = innerMasked.lastIndexOf("\n", hit - 1);
        anchorLineStart = prevNl === -1 ? 0 : prevNl + 1;
        anchorLineEnd = p;
        searchPos = p + 1;
      } else {
        searchPos = hit + 1;
      }
    }
    if (anchorLineStart === -1) throw new Error("Task is missing its primary checkbox anchor.");
    const anchorLine = innerMasked.slice(anchorLineStart, anchorLineEnd);
    const primary = /^- \[([^\]])\] (.*) \^orbit-[0-9a-f-]{36}\s*$/.exec(anchorLine);
    if (!primary) throw new Error("Task is missing its primary checkbox anchor.");
    const rawAnchorLine = raw.slice(metadataEnd + anchorLineStart, metadataEnd + anchorLineEnd).replace(/\r$/, "");
    if (rawAnchorLine !== anchorLine.replace(/\r$/, "")) throw new Error(`Missing or ambiguous managed delimiter: ${anchorLine.replace(/\r$/, "")}`);
    const content = contentRange(block, blockMasked), primaryOffset = metadataEnd + anchorLineStart - start;
    if (content && primaryOffset >= content.start && primaryOffset < content.end) throw new Error("The primary checkbox overlaps user-editable content.");
    tasks.push({ data, start, end: close.end, metadataEnd, closeStart: close.start, section: section.status, text: block,
      primaryStart: metadataEnd + anchorLineStart, primaryEnd: metadataEnd + anchorLineStart + anchorLine.trimEnd().length,
      checkbox: primary[1], description: content ? block.slice(content.start, content.end).replace(/\r?\n$/, "") : "" });
  }
  if (endings.length !== tasks.length) throw new Error("Unmatched personal task delimiters; preserve all blocks.");
  const result = { begin, end, headings, tasks };
  if (cacheable) {
    if (parsedPersonalCache.size >= PARSED_PERSONAL_CACHE_MAX) parsedPersonalCache.delete(parsedPersonalCache.keys().next().value);
    parsedPersonalCache.set(raw, result);
    return cloneParsedPersonal(result);
  }
  return result;
}
function emptyRegion(eol = "\n") {
  return `${BEGIN}${eol}${STATUSES.map((status, i) => `${eol}## ${t(TITLES[i])} <!-- orbit-status-section:${status} -->${eol}${eol}`).join("")}${END}${eol}`;
}
function metadataLine(data) { validateMetadata(data); return `<!-- orbit-task:${stableJson(data)} -->`; }
function taskBlock(data, content = "", eol = "\n", context = {}) {
  if (/(?:^|\n)<!-- orbit-(?:tasks|task|content|comments):/.test(maskCodeFences(content))) throw new Error("Task content contains reserved managed delimiters.");
  const meta = metaLine(data, context);
  return `${metadataLine(data)}${eol}- [${data.status === "done" ? "x" : " "}] ${data.title} ^orbit-${data.id}${eol}${eol}${meta ? `${meta}${eol}` : ""}<!-- orbit-content:begin -->${eol}${content.replace(/\r?\n/g, eol)}${eol}<!-- orbit-content:end -->${eol}<!-- orbit-task:end ${data.id} -->${eol}`;
}
// New blocks and status moves go to the top of their section (0.1.0), below the heading and its blank line, so the
// newest task reads first. Builds before 0.1.0 append at the end of the section; both orders parse the same.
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
  const eol = eolOf(raw), data = { ...task.data, ...patch };
  delete data.description; delete data.assignee;
  if (patch.assignee !== undefined && patch.assignees === undefined) data.assignees = patch.assignee ? [patch.assignee] : [];
  let block = task.text; const edits = [];
  if (patch.description !== undefined) {
    if (/(?:^|\n)<!-- orbit-(?:tasks|task|content|comments):/.test(maskCodeFences(patch.description))) throw new Error("Task content contains reserved managed delimiters.");
    const range = contentRange(block); if (!range) throw new Error("Task content region is missing; preserve its manual text.");
    edits.push({ ...range, text: patch.description.replace(/\r?\n/g, eol) + eol });
  }
  // Replace only the primary checkbox line, never any subordinate checklist or prose.
  if (patch.title !== undefined || patch.status !== undefined) {
    const start = task.primaryStart - task.start, end = task.primaryEnd - task.start;
    edits.push({ start, end, text: `- [${data.status === "done" ? "x" : " "}] ${data.title} ^orbit-${id}` });
  }
  const meta = metaEdit(block, task, metaLine(data, parentContext(parsed, data, context)), eol);
  if (meta) edits.push(meta);
  for (const edit of edits.sort((a, b) => b.start - a.start)) block = block.slice(0, edit.start) + edit.text + block.slice(edit.end);
  block = metadataLine(data) + eol + block.slice(task.metadataEnd - task.start);
  if (data.status !== task.section) {
    // Take the separator line that insertion added with the block, so repeated moves do not pile up blank lines.
    const end = task.end + (raw.startsWith("\r\n", task.end) ? 2 : raw[task.end] === "\n" ? 1 : 0);
    return insertBlock(raw.slice(0, task.start) + raw.slice(end), block, data.status);
  }
  return raw.slice(0, task.start) + block + raw.slice(task.end);
}
// Takes whole task blocks out of a member task document: { raw, blocks } with the text that remains and the blocks
// ({ data, text }) in their order. A block leaves with the separator line that insertion added, like a status move.
function removeBlocks(raw, ids) {
  const parsed = parsePersonalTasks(raw), wanted = new Set(ids), tasks = (parsed?.tasks || []).filter(task => wanted.has(task.data.id));
  if (tasks.length !== wanted.size) throw new Error("A task block to move is no longer in its note.");
  let next = raw;
  for (const task of [...tasks].reverse()) {
    const end = task.end + (raw.startsWith("\r\n", task.end) ? 2 : raw[task.end] === "\n" ? 1 : 0);
    next = next.slice(0, task.start) + next.slice(end);
  }
  return { raw: next, blocks: tasks.map(task => ({ data: task.data, text: task.text })) };
}
// Puts whole blocks (from removeBlocks) into a member task document, each in the section of its status, in their order.
// The text of a block is kept byte for byte: description, comments and their digest move as they are.
function insertBlocks(raw, blocks) {
  const parsed = parsePersonalTasks(raw);
  if (!parsed) throw new Error("Missing task region or invalid status.");
  const known = new Set(parsed.tasks.map(task => task.data.id));
  if (blocks.some(block => known.has(block.data.id))) throw new Error("Task already exists; nothing was overwritten.");
  if (blocks.some(block => block.text.includes("\r\n") !== (eolOf(raw) === "\r\n") && block.text.includes("\n"))) throw new Error("The two task notes use different line endings; nothing was moved.");
  let next = raw;
  for (const block of [...blocks].reverse()) next = insertBlock(next, block.text, block.data.status);
  return next;
}
function projectComments(comments, taskId, eol = "\n") {
  const items = comments.filter(record => record.values.taskId === taskId);
  if (items.some(record => Object.keys(record.conflicts || {}).length)) throw new Error("Resolve comment conflicts before projection.");
  const byId = new Map(items.map(record => [record.id, record]));
  const depth = (record, seen = new Set()) => {
    if (seen.has(record.id)) throw new Error("Comment parents form a cycle."); seen.add(record.id);
    const parent = record.values.parentId;
    if (!parent) return 0;
    if (!byId.has(parent)) throw new Error("Comment parent is missing or belongs to another task.");
    return 1 + depth(byId.get(parent), seen);
  };
  for (const record of items) depth(record);
  const children = new Map();
  for (const record of items) { const parent = record.values.parentId || ""; if (!children.has(parent)) children.set(parent, []); children.get(parent).push(record); }
  for (const list of children.values()) list.sort((a, b) => createdAt(a).localeCompare(createdAt(b)) || a.id.localeCompare(b.id));
  // Deleted comments are omitted; one keeps a bare placeholder only while live replies still hang below it.
  const visible = new Map(), shown = record => {
    if (!visible.has(record.id)) visible.set(record.id, !record.values.deleted || (children.get(record.id) || []).some(shown));
    return visible.get(record.id);
  };
  const lines = [];
  const emit = (parent = "", level = 0) => {
    for (const record of children.get(parent) || []) {
      const value = record.values, indent = "  ".repeat(level);
      if (!LOGIN.test(value.owner || "") || typeof value.text !== "string") throw new Error("Invalid journal comment projection.");
      if (!shown(record)) continue;
      if (value.deleted) lines.push(`${indent}- ${LABEL.deleted}`);
      else {
        const time = teamTime(createdAt(record)), head = `${indent}- @${value.owner}${time ? ` · ${time}` : ""}：`, rows = commentRows(value.text);
        if (/^\s*(?:`{3,}|~{3,}|\$\$|#{1,6}\s|[-*+]\s|\d+[.)]\s|>)/.test(rows[0])) lines.push(head, `${indent}  `, ...rows.map(line => `${indent}  ${line}`));
        else lines.push(`${head}${rows[0]}`, ...rows.slice(1).map(line => `${indent}  ${line}`));
      }
      emit(record.id, level + 1);
    }
  };
  emit(); return lines.length ? `${LABEL.comments}：${eol}${lines.join(eol)}${eol}` : "";
}
function createdAt(record) {
  const history = Array.isArray(record.history) ? record.history : [];
  const at = (history.find(event => Array.isArray(event.parents) && !event.parents.length) || history[0])?.at;
  return typeof at === "string" ? at : "";
}
function teamTime(at) { const time = Date.parse(at); return Number.isFinite(time) ? new Date(time + TEAM_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ") : ""; }
function commentRows(text) {
  // Escape managed delimiters and this task's anchor; close a dangling fence so it cannot hide the delimiters below.
  const rows = text.replace(/\r\n?/g, "\n").replace(/<!--/g, "&lt;!--").replace(/\^(orbit-[0-9a-f-]{36}[ \t]*)$/gm, "&#94;$1").split("\n");
  let fence = null;
  for (const row of rows) {
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(row); if (!marker) continue;
    if (!fence) fence = marker[1]; else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
  }
  if (fence) rows.push(fence);
  return rows;
}
function syncComments(raw, id, comments) {
  const task = parsePersonalTasks(raw)?.tasks.find(item => item.data.id === id);
  if (!task) throw new Error("Personal task no longer exists.");
  const eol = eolOf(raw), projected = projectComments(comments, id, eol), range = commentRange(task.text, id), content = contentRange(task.text);
  if (range && content && range.start < content.end && range.end > content.start) throw new Error("Projected comments overlap user-editable content; nothing was overwritten.");
  if (range && task.primaryStart - task.start >= range.start && task.primaryStart - task.start < range.end) throw new Error("Projected comments overlap the primary checkbox.");
  const next = `<!-- orbit-comments:begin ${id} ${commentHash(projected)} -->${eol}${projected}<!-- orbit-comments:end ${id} -->${eol}`;
  if (range && task.text.slice(range.start, range.end) === next) return raw;
  if (!range && !projected) return raw;
  const start = task.start + (range?.start ?? task.closeStart - task.start), end = task.start + (range?.end ?? task.closeStart - task.start);
  return raw.slice(0, start) + next + raw.slice(end);
}
module.exports = { STATUSES, BEGIN, END, MANAGED_NOTICE, MEMBER_FILE, isPersonalTaskPath, isLiveTaskPath, isRolledTaskPath, rolledTaskPath, rolledTitle, staleParentLabel, stableJson, parsePersonalTasks, emptyRegion, appendTask, updatePersonalTask, removeBlocks, insertBlocks, syncComments, projectComments };
