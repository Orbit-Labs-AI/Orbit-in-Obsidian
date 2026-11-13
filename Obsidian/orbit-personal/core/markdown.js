"use strict";
// The vault scan's reading of notes: the scan scope, safe paths, and the records of one note. A task document (the task
// list or a quarter page, `orbit_kind: tasks`) gives its tasks (personal-tasks.js); any other note gives its checkboxes,
// read as they are written. Pure apart from the physical path check, which asks the file system.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const paths = require("node:path");
const { parsePersonalTasks, taskDocumentKind } = require("./personal-tasks");
const { inStore } = require("./store-layout");
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STATES = ["backlog", "todo", "in-progress", "in-review", "done", "canceled"];
// The scope while Orbit/data/scope.json does not exist: the whole vault. The limits hold for every scope.
const DEFAULT_SCOPE = Object.freeze({ version: 1, watchedFolders: Object.freeze([""]), excludedFolders: Object.freeze([]), maxFiles: 5000, maxFileBytes: 1048576 });
// Whether a path is one of Obsidian's "Excluded files" (Settings › Files and links). Only the path is inspected, never
// the file. Every Orbit plugin leaves such paths out.
function archivedPath(path, app = null) {
  if (typeof path !== "string" || !path) return false;
  try { return app?.metadataCache?.isUserIgnored?.(path) === true; } catch { return false; }
}
// Hidden (dot) segments hold tool data such as .obsidian or .trash, never notes.
function hiddenPath(path) { return typeof path === "string" && path.split("/").some(part => part.startsWith(".")); }
// Paths that no Orbit plugin reads or writes: hidden ones.
function protectedPath(path) { return typeof path !== "string" || hiddenPath(path); }
function digest(text) { return createHash("sha256").update(text).digest("hex"); }
function stableId(text) { const h = digest(text); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; }
// A vault-relative path that Orbit may read and write: no hidden segment, no characters that some file systems refuse,
// no empty or padded segment, and (by default) a Markdown file.
function safePath(path, extension = "md") {
  return typeof path === "string" && path.length > 0 && path.length <= 1024 && path === path.trim()
    && (!extension || path.toLowerCase().endsWith(`.${extension}`)) && !/[\\:*?"<>|\u0000-\u001f\u007f#]/.test(path)
    && path.split("/").every(part => part && part === part.trim() && !part.startsWith(".") && !part.endsWith("."));
}
// Every check walks the path with synchronous lstat/realpath calls, and one scan asks for the same paths thousands of
// times. A result (pass, or the outside-the-vault error) is reused per base, path and hidden roots until the record
// service forgets all of them, which it does on every vault create, delete and rename: a link that Obsidian sees appear
// is checked again at once. Dot folders raise no vault events, so a path through one is reused for PHYSICAL_TTL ms only;
// PHYSICAL_BACKSTOP bounds every other result, for a change that Obsidian's file watcher missed. Unexpected file system
// errors are never cached.
const PHYSICAL_TTL = 2000, PHYSICAL_BACKSTOP = 600000, PHYSICAL_MAX = 20000, physicalChecks = new Map();
function forgetPhysicalPaths() { physicalChecks.clear(); }
function assertPhysicalPath(base, relative, { allowHiddenRoots = [] } = {}) {
  const key = `${base}\0${relative}\0${allowHiddenRoots.join("\0")}`, now = Date.now(), cached = physicalChecks.get(key);
  if (cached && now - cached.at < (hiddenPath(relative) ? PHYSICAL_TTL : PHYSICAL_BACKSTOP)) { if (cached.outside) throw new Error("Source resolves outside the vault or into a protected path."); return; }
  let outside = false;
  try { checkPhysicalPath(base, relative, allowHiddenRoots); }
  catch (error) { if (error?.physical !== true) throw error; outside = true; }
  if (physicalChecks.size >= PHYSICAL_MAX) physicalChecks.clear();
  physicalChecks.set(key, { at: now, outside });
  if (outside) throw new Error("Source resolves outside the vault or into a protected path.");
}
function checkPhysicalPath(base, relative, allowHiddenRoots) {
  if (!base || !fs.existsSync(base)) return; // Synthetic adapters have no file system root.
  const root = fs.realpathSync(base);
  let candidate = paths.join(base, relative);
  while (true) {
    try { fs.lstatSync(candidate); break; }
    catch (error) { if (error.code !== "ENOENT") throw error; candidate = paths.dirname(candidate); }
  }
  const target = fs.realpathSync(candidate); const resolved = paths.relative(root, target);
  let visible = resolved.split(paths.sep).join("/");
  for (const prefix of allowHiddenRoots) if (within(visible, prefix)) { visible = `Hidden${visible.slice(prefix.length)}`; break; }
  if (resolved === ".." || resolved.startsWith(`..${paths.sep}`) || paths.isAbsolute(resolved)
    || (resolved && !safePath(`${visible}/probe.md`))) throw Object.assign(new Error("Source resolves outside the vault or into a protected path."), { physical: true });
}
function within(path, folder) { return folder === "" || path === folder || path.startsWith(`${folder}/`); }
// Whether a note is read for checkboxes: a safe Markdown path outside the store, inside a watched folder ("" is the whole
// vault) and inside no excluded folder. Obsidian's excluded files are the caller's to check (archivedPath).
function inScope(path, scope) {
  if (!safePath(path) || inStore(path)) return false;
  if ((scope.excludedFolders || []).some(folder => within(path, folder))) return false;
  return (scope.watchedFolders || []).some(folder => within(path, folder));
}
// The scan scope from Orbit/data/scope.json: {"version": 1, "watchedFolders": [...], "excludedFolders": [...]}.
function validateScope(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || value.version !== 1) throw new Error("Unsupported scan scope version.");
  for (const name of ["watchedFolders", "excludedFolders"]) {
    if (!Array.isArray(value[name]) || value[name].length > 100 || value[name].some(p => typeof p !== "string" || (p !== "" && !safePath(`${p}/scope.md`)))) throw new Error(`Invalid ${name}; use safe vault-relative folder paths.`);
  }
  return { ...DEFAULT_SCOPE, watchedFolders: [...new Set(value.watchedFolders)], excludedFolders: [...new Set(value.excludedFolders)] };
}
function splitFrontmatter(raw, parseYaml) {
  const match = /^(?:﻿)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
  if (!match) return { properties: {}, body: raw, prefix: "", offset: 0 };
  const properties = parseYaml(match[1]) || {};
  if (!properties || Array.isArray(properties) || typeof properties !== "object") throw new Error("Frontmatter must be an object.");
  return { properties, body: raw.slice(match[0].length), prefix: match[0], offset: match[0].split("\n").length - 1 };
}
// The block structure of a note's lines: headings, block quotes, list items and paragraphs, each with its parent (the
// heading, quote or list item it belongs to). Code, math and HTML comment blocks are skipped.
function structuralBlocks(lines) {
  const nodes = [];
  const indent = line => /^\s*/.exec(line)[0].replace(/\t/g, "    ").length;
  const list = line => /^( {0,3})([-*+]|\d+[.)])\s+(.*)$/.exec(line);
  const heading = line => /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
  const fence = line => /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  const quote = line => /^ {0,3}> ?/.test(line);
  const math = line => /^ {0,3}\$\$/.test(line);
  const trimEnd = (rows, start, end) => { while (end > start && !rows[end].text.trim()) end--; return end; };
  const richEnd = (rows, start) => {
    const opening = fence(rows[start].text);
    if (math(rows[start].text) && /^\s*\$\$.+\$\$\s*$/.test(rows[start].text)) return start;
    for (let end = start + 1; end < rows.length; end++) {
      if (opening) { const close = fence(rows[end].text); if (close && close[1][0] === opening[1][0] && close[1].length >= opening[1].length && !close[2].trim()) return end; }
      else if (/^\s*\$\$\s*$/.test(rows[end].text)) return end;
    }
    return rows.length - 1;
  };
  const parse = (rows, parent = null) => {
    const headings = []; let i = 0;
    const context = () => headings.at(-1) || parent;
    const add = (type, start, end, ownText, extra = {}) => {
      const node = { type, start: rows[start].line, end: rows[end].line, ownText, parent: context(), ...extra }; nodes.push(node); return node;
    };
    while (i < rows.length) {
      const text = rows[i].text;
      if (!text.trim()) { i++; continue; }
      if (fence(text) || math(text)) { i = richEnd(rows, i) + 1; continue; }
      if (/^\s*<!--/.test(text)) { while (!rows[i].text.includes("-->") && i + 1 < rows.length) i++; i++; continue; }
      if (indent(text) >= 4) { i++; continue; } // Standalone indented code, not a nested list.
      const h = heading(text), setext = !h && i + 1 < rows.length && /^ {0,3}(?:=+|-+)\s*$/.test(rows[i + 1].text) && !list(text) && !quote(text);
      if (h || setext) {
        const level = h ? h[1].length : rows[i + 1].text.trim()[0] === "=" ? 1 : 2;
        while (headings.length && headings.at(-1).level >= level) headings.pop().end = rows[Math.max(0, i - 1)].line;
        const node = add("heading", i, rows.length - 1, h ? h[2] : text, { level }); headings.push(node); i += setext ? 2 : 1; continue;
      }
      if (quote(text)) {
        let end = i;
        while (end + 1 < rows.length && (quote(rows[end + 1].text) || (!rows[end + 1].text.trim() && quote(rows[end + 2]?.text || "")))) end++;
        const children = rows.slice(i, end + 1).map(row => ({ ...row, text: row.text.replace(/^ {0,3}> ?/, "") }));
        const node = add("blockquote", i, end, children[0].text);
        parse(children, node); i = end + 1; continue;
      }
      const marker = list(text);
      if (marker) {
        const width = marker[0].length - marker[3].length, base = marker[1].length;
        let end = i;
        while (end + 1 < rows.length) {
          const next = rows[end + 1].text;
          if (next.trim() && indent(next) <= base) break;
          end++;
        }
        end = trimEnd(rows, i, end);
        const node = add("list", i, end, marker[3], { checkbox: /^\[([^\]])\]\s+/.exec(marker[3])?.[1] ?? null });
        const children = rows.slice(i + 1, end + 1).map(row => ({ ...row, text: row.text.replace(new RegExp(`^ {0,${width}}`), "") }));
        const childStart = nodes.length;
        parse(fence(marker[3]) || math(marker[3]) ? [{ text: marker[3], line: rows[i].line }, ...children] : children, node);
        node.ownText += nodes.slice(childStart).filter(child => child.parent === node && child.type === "paragraph").map(child => `\n${child.ownText}`).join("");
        i = end + 1; continue;
      }
      let end = i;
      while (end + 1 < rows.length && rows[end + 1].text.trim() && !heading(rows[end + 1].text) && !list(rows[end + 1].text) && !quote(rows[end + 1].text)
        && !fence(rows[end + 1].text) && !math(rows[end + 1].text) && !/^\s*<!--/.test(rows[end + 1].text)
        && !/^ {0,3}(?:=+|-+)\s*$/.test(rows[end + 1].text) && indent(rows[end + 1].text) < 4) end++;
      const ownEnd = end;
      // Adjacent display math or code belongs to the paragraph, including its blank separator.
      while (end + 1 < rows.length) {
        let next = end + 1; if (!rows[next].text.trim()) next++;
        if (next >= rows.length || (!fence(rows[next].text) && !math(rows[next].text))) break;
        end = richEnd(rows, next);
      }
      add("paragraph", i, end, rows.slice(i, ownEnd + 1).map(row => row.text).join("\n")); i = end + 1;
    }
  };
  parse(lines.map((text, line) => ({ text, line })));
  for (const node of nodes) while (node.end > node.start && !lines[node.end].trim()) node.end--;
  return nodes;
}
function checkState(checkbox) { return checkbox === null ? "backlog" : /x/i.test(checkbox) ? "done" : checkbox === "-" ? "canceled" : checkbox === "/" ? "in-progress" : "todo"; }
// Obsidian Tasks priority markers, highest first; "lowest" has no Orbit level below low.
const PRIORITY_EMOJI = [["🔺", "urgent"], ["⏫", "high"], ["🔼", "medium"], ["🔽", "low"], ["⏬", "low"]];
function emojiPriority(text) { return PRIORITY_EMOJI.find(([emoji]) => text.includes(emoji))?.[1] || ""; }
// A line without its inline code, HTML comments and links, where a priority marker means nothing.
const plainLine = text => text.replace(/(`+)[^`]*?\1|<!--[\s\S]*?(?:-->|$)|\[\[[^\]]*\]\]|!?\[[^\]]*\]\([^)]*\)/g, match => " ".repeat(match.length));
const TASK_KINDS = new Set(["task", "todo"]);
// Direct children for indentation and subtasks, progress over open or done children (never canceled or archived ones),
// and `relatedIds`: the tasks a task is related to in both directions. A related edge is stored once (`values.related`
// of one side), and the other side learns it here; a task keeps what it stores even when the other task is not among the
// records.
function linkChildren(records) {
  const byId = new Map(records.map(record => [record.id, record]));
  for (const record of records) { record.childIds = []; record.progress = { done: 0, total: 0 }; record.relatedIds = []; }
  const relate = (record, id) => { if (id !== record.id && !record.relatedIds.includes(id)) record.relatedIds.push(id); };
  for (const record of records) for (const id of Array.isArray(record.values.related) ? record.values.related : []) {
    if (typeof id !== "string" || !id) continue;
    relate(record, id);
    const other = byId.get(id);
    if (other && TASK_KINDS.has(other.nativeKind)) relate(other, record.id);
  }
  for (const record of records) {
    const parent = byId.get(record.parentId || record.values.parentId || "");
    if (!parent || parent === record) continue;
    parent.childIds.push(record.id);
    if (TASK_KINDS.has(record.nativeKind) && record.values.status !== "canceled" && !record.values.archived) {
      parent.progress.total++; if (record.values.status === "done") parent.progress.done++;
    }
  }
  return records;
}
// A record: `nativeKind` "task" (a task of a task document) or "todo" (a checkbox of a note).
function makeRecord(nativeKind, id, values, source) {
  return { id, kind: "task", nativeKind, parentId: values.parentId || "", depth: 0, values, source, heads: [source.documentHash] };
}
// The tasks of a task document.
function taskRecords(path, raw, hashes) {
  const parsed = parsePersonalTasks(raw), records = [];
  for (const task of parsed?.tasks || []) {
    const { data } = task, text = task.text.replace(/\r\n/g, "\n").replace(/\n$/, "");
    if (data.note && !safePath(data.note)) throw new Error("Personal task has an unsafe related-note path.");
    if (Buffer.byteLength(text, "utf8") > 65536) throw new Error("A task block exceeds 64 KiB.");
    const line = raw.slice(0, task.start).split("\n").length - 1;
    records.push(makeRecord("task", data.id, { ...data, description: task.description, rank: data.rank ?? line },
      { path, ...hashes, line, endLine: line + text.split("\n").length - 1, primaryLine: raw.slice(0, task.primaryStart).split("\n").length - 1, blockId: `orbit-${data.id}`,
        text, hash: digest(text), checkbox: task.checkbox, checkStatus: checkState(task.checkbox), managed: true, personal: true, stable: true, structure: "task", section: task.section, headings: [] }));
  }
  // Parents inside one task document must not form a cycle; the depth counts the parents found in the same note.
  const byId = new Map(records.map(record => [record.id, record]));
  for (const record of records) {
    const seen = new Set([record.id]); let parent = byId.get(record.parentId);
    while (parent) { if (seen.has(parent.id)) throw new Error("Task parents form a cycle."); seen.add(parent.id); record.depth++; parent = byId.get(parent.parentId); }
  }
  return records;
}
// The checkboxes of a note. A checkbox keeps its ID across edits when it carries a block ID (^orbit-<id>) or an
// orbit-id marker; otherwise its ID derives from the note, its text and how many identical checkboxes come before it.
function todoRecords(path, body, offset, hashes) {
  const lines = body.split(/\r?\n/), nodes = structuralBlocks(lines), records = [], provisional = [], duplicate = new Map();
  const headingText = node => node.ownText.replace(/<!--[\s\S]*?(?:-->|$)/g, " ").replace(/\s+\^[\w-]+\s*$/, "").replace(/\s+/g, " ").trim();
  for (const node of nodes) {
    if (node.type !== "list" || node.checkbox === null) continue;
    const checkbox = node.checkbox, primary = lines[node.start], block = lines.slice(node.start, node.end + 1).join("\n");
    const anchor = /\s\^([A-Za-z0-9-]+)\s*$/.exec(primary)?.[1] || "", markerId = /<!--\s*orbit-id:([0-9a-f-]{36})\s*-->/.exec(primary)?.[1];
    const explicit = anchor.startsWith("orbit-") && ID.test(anchor.slice(6)) ? anchor.slice(6) : ID.test(markerId || "") ? markerId : null;
    const clean = node.ownText.replace(/^\[[^\]]\]\s+/, "").replace(/<!--\s*orbit-(?:status:[a-z-]+|id:[0-9a-f-]{36})\s*-->/g, "").replace(/\s+\^[\w-]+\s*$/, "");
    const key = `${path}\0${anchor || clean.replace(/\s+/g, " ").trim()}`, nth = duplicate.get(key) || 0; duplicate.set(key, nth + 1);
    if (Buffer.byteLength(block, "utf8") > 65536) throw new Error("A checkbox block exceeds 64 KiB; split it before indexing.");
    const inlineStatus = /<!--\s*orbit-status:([a-z-]+)\s*-->/.exec(primary)?.[1], checkStatus = checkState(checkbox);
    const status = /x/i.test(checkbox) ? "done" : STATES.includes(inlineStatus) ? inlineStatus : checkStatus;
    const title = clean.split("\n")[0].replace(/\s+\^[\w-]+\s*$/, "").replace(/\s+/g, " ").trim().slice(0, 300) || "Untitled";
    const trail = []; for (let parent = node.parent; parent; parent = parent.parent) if (parent.type === "heading") trail.unshift(parent);
    const record = makeRecord("todo", explicit || stableId(`${key}\0${nth}`),
      { title, description: "", status, priority: emojiPriority(plainLine(primary)) || "none", labels: [], project: "", cycle: "", due: /📅\s*(\d{4}-\d\d-\d\d)/.exec(node.ownText)?.[1] || "",
        note: path, parentId: "", blockedBy: [], archived: false, rank: offset + node.start },
      { path, ...hashes, line: offset + node.start, primaryLine: offset + node.start, anchorLine: offset + node.start, endLine: offset + node.end, blockId: anchor, text: block, hash: digest(block),
        checkbox, checkStatus, managed: false, stable: Boolean(explicit), structure: "list", headings: trail.map(headingText).filter(Boolean) });
    node.record = record; records.push(record);
    if (!explicit) provisional.push({ record, key, nth });
  }
  // Pinned IDs are reserved before derived ones are given out, even when the pinned checkbox moved or changed text.
  const persistent = records.filter(record => record.source.stable).map(record => record.id), used = new Set(persistent);
  if (used.size !== persistent.length) throw new Error("Duplicate task IDs or multiple primary anchors; keep both and resolve before editing.");
  for (const entry of provisional) {
    let { nth } = entry; while (used.has(entry.record.id)) entry.record.id = stableId(`${entry.key}\0${++nth}`); used.add(entry.record.id);
  }
  // A checkbox nested in another checkbox's list item is its subtask.
  for (const node of nodes) if (node.record) {
    let parent = node.parent; while (parent && !parent.record) parent = parent.parent;
    node.record.parentId = node.record.values.parentId = parent?.record.id || "";
    node.record.depth = parent ? parent.record.depth + 1 : 0;
  }
  return records;
}
// The records of one note: the tasks of a task document, or the checkboxes of any other note.
function scanMarkdown(path, raw, parseYaml) {
  if (!safePath(path)) return [];
  if (/^(<<<<<<<|=======|>>>>>>>)(?:\s|$)/m.test(raw)) throw new Error("Conflict markers in source; no task edits or index overwrite allowed.");
  const { properties, body, offset } = splitFrontmatter(raw, parseYaml);
  // Excalidraw drawings store their labels as Markdown text; they are drawings, not tasks.
  if (/\.excalidraw\.md$/i.test(path) || Object.prototype.hasOwnProperty.call(properties, "excalidraw-plugin")) return [];
  const hashes = { documentHash: digest(raw), editorHash: digest(raw.replace(/\r\n/g, "\n").replace(/^﻿/, "")) };
  if (taskDocumentKind(properties)) return linkChildren(taskRecords(path, raw, hashes));
  // The task documents of Orbit Personal 0.0.1 hold data that the workspace's importLegacy carries over, not notes.
  if (["personal-tasks", "personal-board"].includes(properties.orbit_kind)) return [];
  return linkChildren(todoRecords(path, body, offset, hashes));
}
// Rewrites the line of a checkbox (`record`, a todo) for `patch` ({ title?, status? }) and gives it its block ID
// (^orbit-<id>) when it has none, so its ID holds after the edit. The note must be byte for byte what the record was
// read from.
function patchBlock(raw, record, patch) {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n"; const lines = raw.split(/\r?\n/);
  const source = record.source;
  if (digest(raw) !== source.documentHash) throw new Error("Source document changed. Refresh before editing; no other identical paragraph was selected.");
  const actual = lines.slice(source.line, source.endLine + 1).join("\n");
  if (actual !== source.text || digest(actual) !== source.hash) throw new Error("Source paragraph changed. Refresh and review before editing.");
  const blockLines = actual.split("\n"), primaryIndex = (source.primaryLine ?? source.line) - source.line, checkbox = /^((?:\s*> ?)*\s*(?:[-*+]|\d+[.)])\s+)\[[^\]]\]/;
  let block = blockLines[primaryIndex];
  if (!checkbox.test(block)) throw new Error("Source paragraph changed. Refresh and review before editing.");
  if (patch.title !== undefined && (typeof patch.title !== "string" || !patch.title.trim() || /[\r\n]/.test(patch.title))) throw new Error("Task titles must be one nonempty line.");
  // A title that is the one the record shows leaves the line as it is. A new title replaces the line's text; the record's
  // title is that text with its spaces collapsed, cut at 300 characters, so a longer line cannot be renamed from here
  // without losing its end (a link, a date, a tag).
  if (patch.title !== undefined && patch.title.trim() !== String(record.values?.title ?? "").trim()) {
    const marker = /^((?:\s*> ?)*\s*(?:[-*+]|\d+[.)])\s+\[[^\]]\]\s+)/.exec(block)?.[1] || "";
    const anchor = /\s+\^[\w-]+\s*$/.exec(block)?.[0] || "";
    const marks = /\s*<!--\s*orbit-(?:status:[a-z-]+|id:[0-9a-f-]{36})\s*-->/g;
    const metadata = [...block.matchAll(marks)].map(match => match[0]).join("");
    const text = block.slice(marker.length, block.length - anchor.length).replace(marks, "").replace(/\s+/g, " ").trim();
    if (text.length > 300) throw new Error("This checkbox is longer than its title shows. Edit it in its note.");
    block = `${marker}${patch.title.trim()}${metadata}${anchor}`;
  }
  if (patch.status !== undefined) {
    if (!STATES.includes(patch.status)) throw new Error("Unknown task status.");
    block = block.replace(checkbox, `$1[${patch.status === "done" ? "x" : " "}]`).replace(/\s*<!--\s*orbit-status:[a-z-]+\s*-->/g, "");
    if (!["todo", "done"].includes(patch.status)) {
      const anchor = /\s+\^[\w-]+\s*$/.exec(block)?.[0] || "";
      block = `${anchor ? block.slice(0, -anchor.length) : block} <!-- orbit-status:${patch.status} -->${anchor}`;
    }
  }
  const anchorIndex = source.blockId ? (source.anchorLine ?? source.primaryLine ?? source.line) - source.line : primaryIndex;
  let anchored = anchorIndex === primaryIndex ? block : blockLines[anchorIndex];
  const existingAnchor = /\s\^([\w-]+)\s*$/.exec(anchored);
  if (!existingAnchor) anchored = `${anchored.trimEnd()} ^orbit-${record.id}`;
  else if (existingAnchor[1] !== `orbit-${record.id}` && !actual.includes(`orbit-id:${record.id}`)) anchored = `${anchored.slice(0, existingAnchor.index).trimEnd()} <!-- orbit-id:${record.id} -->${existingAnchor[0]}`;
  blockLines[primaryIndex] = block; blockLines[anchorIndex] = anchored;
  lines.splice(source.line, source.endLine - source.line + 1, ...blockLines);
  return lines.join(eol);
}
module.exports = { DEFAULT_SCOPE, digest, stableId, safePath, archivedPath, hiddenPath, protectedPath, assertPhysicalPath, forgetPhysicalPaths, within, inScope, validateScope,
  splitFrontmatter, scanMarkdown, patchBlock, linkChildren, emojiPriority };
