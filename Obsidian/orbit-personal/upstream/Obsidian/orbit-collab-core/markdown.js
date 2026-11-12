"use strict";
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const paths = require("node:path");
const { parsePersonalTasks, isPersonalTaskPath } = require("./personal-tasks");
const { documentAuthors, documentOwner } = require("./document-metadata");
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STATES = ["backlog", "todo", "in-progress", "in-review", "done", "canceled"];
const { LEGACY_ROOT, inStore, place, currentLayout } = require("./store-layout");
const { agentFolderOf, within: withinFolder } = require("./vault-paths");
// The layout 1 store root, kept for callers that predate layouts. Resolve places through store-layout.js (place, inStore).
const STORE = LEGACY_ROOT;
// Applies only while no settings.json exists; a configured scope is never changed automatically.
const DEFAULT_SCOPE = Object.freeze({ version: 1, rosterSource: "", watchedFolders: [""],
  excludedFolders: ["Templates", "Attachments", "Tools", "Memory", "Guides", "Collaboration", "templates", "attachments", "tools", "memory", "guides", "materials", "collaboration", "Agent/templates", "Agent/attachments"], maxFiles: 5000, maxFileBytes: 1048576 });
const ARCHIVE_SEGMENT = /^(?:archive|archives|archived|归档)$/i, PROTECTED_SEGMENT = /^(?:private|archive|archives|archived|私有|私人|归档)$/i;
// Archived content is absent for every Orbit plugin: any Archive path segment, or Obsidian's Excluded files
// (metadataCache.isUserIgnored, e.g. TeamHub's "Archive/"). Only the path is inspected, never the file.
function archivedPath(path, app = null) {
  if (typeof path !== "string" || !path) return false;
  if (path.split("/").some(part => ARCHIVE_SEGMENT.test(part))) return true;
  try { return app?.metadataCache?.isUserIgnored?.(path) === true; } catch { return false; }
}
// Hidden (dot) segments hold tool data such as .orbit-collab, .agents or .github, never collaboration notes.
function hiddenPath(path) { return typeof path === "string" && path.split("/").some(part => part.startsWith(".")); }
// Hidden, private and archive segments are protected: no collaboration input, completion or blocks there.
function protectedPath(path) { return typeof path !== "string" || hiddenPath(path) || path.split("/").some(part => PROTECTED_SEGMENT.test(part)); }
function digest(text) { return createHash("sha256").update(text).digest("hex"); }
function stableId(text) { const h = digest(text); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; }
function safePath(path, extension = "md") {
  return typeof path === "string" && path.length > 0 && path.length <= 1024 && path === path.trim()
    && (!extension || path.toLowerCase().endsWith(`.${extension}`)) && !/[\\:*?"<>|\u0000-\u001f\u007f#]/.test(path)
    && path.split("/").every(part => part && part === part.trim() && !part.startsWith(".") && !part.endsWith(".")
      && !/^(private|archive|archives|archived|私有|私人|归档)$/i.test(part));
}
// Every check walks the path with synchronous lstat/realpath calls, and one scan, refresh or comment pass asks for the
// same paths thousands of times. A result (pass, or the outside-the-vault error) is reused per base, path and hidden
// roots until Identity forgets all of them, which it does on every vault create, delete and rename: a link that Obsidian
// sees appear is checked again at once, and scans that follow edits (which change no path) check nothing again. Dot
// folders raise no vault events, so a path through one is reused for PHYSICAL_TTL ms only; PHYSICAL_BACKSTOP bounds
// every other result, for a change that Obsidian's file watcher missed. Unexpected filesystem errors are never cached.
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
  if (!base || !fs.existsSync(base)) return; // Synthetic adapters have no filesystem root.
  const root = fs.realpathSync(base);
  let candidate = paths.join(base, relative);
  while (true) {
    try { fs.lstatSync(candidate); break; }
    catch (error) { if (error.code !== "ENOENT") throw error; candidate = paths.dirname(candidate); }
  }
  const target = fs.realpathSync(candidate); const resolved = paths.relative(root, target);
  let visible = resolved.split(paths.sep).join("/");
  for (const prefix of allowHiddenRoots) if (within(visible, prefix)) { visible = `Legacy${visible.slice(prefix.length)}`; break; }
  if (resolved === ".." || resolved.startsWith(`..${paths.sep}`) || paths.isAbsolute(resolved)
    || (resolved && !safePath(`${visible}/probe.md`))) throw Object.assign(new Error("Source resolves outside the vault or into a protected path."), { physical: true });
}
function within(path, folder) { return folder === "" || path === folder || path.startsWith(`${folder}/`); }
// A scope folder that names an agent folder (vault-paths.js: Tools, Guides, Collaboration …) matches either spelling of its
// first segment, so a scope written before TeamHub's 2026-11-09 restructure ("tools") still excludes Tools/; Human folders
// compare exactly.
function scopeWithin(path, folder) { return within(path, folder) || (agentFolderOf(folder) !== null && withinFolder(path, folder)); }
function inScope(path, scope, managed = true) {
  if (!safePath(path)) return false;
  const storeTask = managed && within(path, place("tasks")) && !path.endsWith("/README.md");
  // Layout 2's root, collaboration/, is a default exclusion; the store's task folder is scanned whatever the scope says.
  if (storeTask && currentLayout() === 2) return true;
  if ((scope.excludedFolders || []).some(folder => scopeWithin(path, folder))) return false;
  if (managed && (storeTask || isPersonalTaskPath(path))) return true;
  if (inStore(path)) return false;
  return (scope.watchedFolders || []).some(folder => scopeWithin(path, folder));
}
function validateScope(value) {
  if (!value || value.version !== 1) throw new Error("Unsupported collaboration scope version.");
  for (const name of ["watchedFolders", "excludedFolders"]) {
    if (!Array.isArray(value[name]) || value[name].length > 100 || value[name].some(p => typeof p !== "string" || (p !== "" && !safePath(`${p}/scope.md`)))) throw new Error(`Invalid ${name}; use safe vault-relative folder paths.`);
  }
  if (value.rosterSource && !safePath(value.rosterSource)) throw new Error("Use a safe Markdown roster source path.");
  return { ...DEFAULT_SCOPE, rosterSource: value.rosterSource || "", watchedFolders: [...new Set(value.watchedFolders)], excludedFolders: [...new Set(value.excludedFolders)] };
}
// Broadcast mentions (@all, @所有人, @everyone, also braced) name every roster member; they are never a login or an alias.
const BROADCAST_TOKENS = Object.freeze(["all", "所有人", "everyone"]);
function isBroadcastToken(token) {
  if (typeof token !== "string") return false;
  return BROADCAST_TOKENS.includes(token.normalize("NFKC").trim().replace(/^@/, "").replace(/^\{([^{}]*)\}$/, "$1").trim().toLowerCase());
}
function memberIds(members) { return [...new Set(members.map(member => String(member.id || member.login || "").toLowerCase()).filter(login => LOGIN.test(login)))]; }
function loginList(value) {
  const values = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\s,]+/) : [];
  return [...new Set(values.filter(v => typeof v === "string").map(v => v.replace(/^@/, "").toLowerCase()).filter(v => LOGIN.test(v) && !isBroadcastToken(v)))];
}
function ownerLogin(value) {
  const owners = Array.isArray(value) ? value : [value];
  if (owners.length !== 1 || typeof owners[0] !== "string") return null;
  const login = owners[0].replace(/^@/, "").toLowerCase();
  return LOGIN.test(login) ? login : null;
}
function maskLiterals(text) {
  // Preserve UTF-16 offsets for editor/DOM consumers, including astral characters.
  let fence = null, math = false;
  const masked = text.split(/(?<=\n)/).map(line => {
    const plain = line.replace(/^(?:\s{0,3}> ?)+/, "").replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[^\]]\]\s+)?/, "");
    const marker = /^\s*(`{3,}|~{3,})(.*)/.exec(plain);
    if (fence) { if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null; return line.replace(/[^\r\n]/g, " "); }
    if (marker) { fence = marker[1]; return line.replace(/[^\r\n]/g, " "); }
    if (/^\s*\$\$/.test(plain)) { if (!/^\s*\$\$.+\$\$\s*$/.test(plain)) math = !math; return line.replace(/[^\r\n]/g, " "); }
    return math ? line.replace(/[^\r\n]/g, " ") : line;
  }).join("");
  return masked.replace(/(`+)[\s\S]*?\1|<!--[\s\S]*?(?:-->|$)|https?:\/\/\S+|\[\[[^\]]*\]\]|!?\[[^\]]*\]\([^)]*\)|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|(?<!\\)\$(?!\$)(?:\\.|[^$\n])+\$|\\@/g, match => " ".repeat(match.length));
}
function memberAliases(members) {
  const names = new Map();
  const add = (name, login) => {
    if (typeof name !== "string" || !name.trim()) return;
    const key = name.trim().normalize("NFKC").toLowerCase();
    if (!names.has(key)) names.set(key, new Set()); names.get(key).add(login);
  };
  for (const member of members) {
    const login = String(member.id || member.login || "").toLowerCase(); if (!LOGIN.test(login)) continue;
    for (const name of [login, member.label, member.alias, ...(Array.isArray(member.aliases) ? member.aliases : [])]) add(name, login);
  }
  return names;
}
function mentionSpans(text, members = []) {
  const masked = maskLiterals(text), names = memberAliases(members), result = [];
  // A token followed by "/" is a package scope or path (@orbit/sdk), never a person.
  // A token directly followed by "." and a letter or digit is a file name or a domain (@name.md, @name.example), never a
  // person; a full stop that ends the sentence ("ask @name.") still leaves the mention.
  const re = members.length ? /(^|[^\p{L}\p{N}_@/\\.+-])@(?:\{([^{}\r\n]+)\}|([\p{L}\p{N}_-]+)(?![\p{L}\p{N}_/-]|\.[\p{L}\p{N}]))/gu
    : /(^|[^\w@/])@([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?)(?![\w-]|\.[\p{L}\p{N}])/gu;
  for (const match of masked.matchAll(re)) {
    const token = members.length ? match[2] || match[3] : match[2], key = token.normalize("NFKC").toLowerCase();
    const choices = names.get(key), from = match.index + match[1].length, to = match.index + match[0].length;
    // A broadcast token never resolves through a login or alias. Without a roster the broadcast pass below decides,
    // so a login-shaped prefix of a longer word (@all中文) is neither.
    if (isBroadcastToken(token)) { if (members.length) result.push({ login: "", all: true, from, to }); continue; }
    // An ambiguous alias (including a collision with a login) never picks a person.
    const login = members.length ? choices ? choices.size === 1 ? [...choices][0] : null : LOGIN.test(key) ? key : null : LOGIN.test(key) ? key : null;
    if (login) result.push({ login, from, to });
  }
  if (members.length) return result;
  // The login pattern cannot see @所有人 or @{all}; this zero-width pass resumes right after each "@", as that pattern does.
  for (const match of masked.matchAll(/(^|[^\w@/])@(?=\{([^{}\r\n]+)\}|([\p{L}\p{N}_-]+)(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}]))/gu)) {
    if (!isBroadcastToken(match[2] ?? match[3])) continue;
    const from = match.index + match[1].length;
    result.push({ login: "", all: true, from, to: from + 1 + (match[2] === undefined ? match[3].length : match[2].length + 2) });
  }
  return result.sort((a, b) => a.from - b.from);
}
// A broadcast names every member in roster order, deduplicated with the other logins; without a roster it names nobody.
function mentions(text, members = []) { return [...new Set(mentionSpans(text, members).flatMap(item => item.all ? memberIds(members) : [item.login]))]; }
// The people a text names itself: explicit logins in order, and whether it holds a broadcast. A broadcast is never
// expanded here, so "related to me" (relevance.js) can tell a personal mention from @all.
function ownPeople(text, members = []) {
  const logins = []; let all = false;
  for (const span of mentionSpans(text, members)) { if (span.all) all = true; else if (!logins.includes(span.login)) logins.push(span.login); }
  return { logins, all };
}
// The same for an `orbit_assignees` value, which resolveAssignments expands.
function ownAssignments(value, members = []) {
  const entries = Array.isArray(value) ? value : typeof value === "string" ? value.split(/,\s*/) : [];
  const names = memberAliases(members), logins = []; let all = false;
  for (const item of entries) {
    if (typeof item !== "string") continue;
    if (item.startsWith("@")) { const own = ownPeople(item, members); all ||= own.all; logins.push(...own.logins); continue; }
    if (isBroadcastToken(item)) { all = true; continue; }
    const tokens = item.trim().split(/\s+/), alias = names.has(item.trim().normalize("NFKC").toLowerCase());
    if (!alias && tokens.some(isBroadcastToken)) { all = true; logins.push(...resolveAssignments(tokens.filter(token => !isBroadcastToken(token)), members)); }
    else logins.push(...resolveAssignments([item], members));
  }
  return { logins: [...new Set(logins)], all };
}
function resolveAssignments(value, members = []) {
  if (!members.length) return loginList(value);
  const entries = Array.isArray(value) ? value : typeof value === "string" ? value.split(/,\s*/) : [];
  const names = memberAliases(members), everyone = memberIds(members);
  return [...new Set(entries.flatMap(item => {
    if (typeof item !== "string") return [];
    if (item.startsWith("@")) return mentions(item, members);
    if (isBroadcastToken(item)) return everyone; // Checked before aliases: a member card can never claim it.
    const key = item.trim().normalize("NFKC").toLowerCase();
    if (names.has(key)) return names.get(key).size === 1 ? [...names.get(key)] : [];
    return item.split(/\s+/).flatMap(login => isBroadcastToken(login) ? everyone : LOGIN.test(login) ? [login] : []);
  }))];
}
function replaceMentions(text, members, roster = []) {
  let result = text;
  for (const span of mentionSpans(text, roster).reverse()) result = result.slice(0, span.from) + result.slice(span.to);
  const anchor = /\s+\^[A-Za-z0-9-]+\s*$/.exec(result);
  const suffix = anchor?.[0] || "";
  if (suffix) result = result.slice(0, -suffix.length);
  return `${result.trimEnd()}${members.length ? ` ${members.map(id => `@${id}`).join(" ")}` : ""}${suffix}`;
}
function splitFrontmatter(raw, parseYaml) {
  const match = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
  if (!match) return { properties: {}, body: raw, prefix: "", offset: 0 };
  const properties = parseYaml(match[1]) || {};
  if (!properties || Array.isArray(properties) || typeof properties !== "object") throw new Error("Frontmatter must be an object.");
  return { properties, body: raw.slice(match[0].length), prefix: match[0], offset: match[0].split("\n").length - 1 };
}
function lineContext(text) {
  const lines = text.split(/\r?\n/); let fence = null, yaml = lines[0] === "---", comment = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (yaml) { if (i > 0 && line === "---") yaml = false; continue; }
    const marker = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) { if (!fence) fence = marker[1]; else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null; }
    if (line.includes("<!--")) comment = true;
    if (line.includes("-->")) comment = false;
  }
  return { fence, yaml, comment };
}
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
        // A callout/quote's leading assignment is inherited by all of its children.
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
      // Adjacent display math/code belongs to the rich paragraph, including its blank separator.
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
const DECISION_TAG = /(?:^|\s)#(?:decision|decision-needed|决策|待决策)(?![\w/-])/;
const PRIORITIES = ["none", "low", "medium", "high", "urgent"];
// Obsidian Tasks priority markers, highest first; "lowest" has no Orbit level below low.
const PRIORITY_EMOJI = [["🔺", "urgent"], ["⏫", "high"], ["🔼", "medium"], ["🔽", "low"], ["⏬", "low"]];
function emojiPriority(text) { return PRIORITY_EMOJI.find(([emoji]) => text.includes(emoji))?.[1] || ""; }
const TASK_KINDS = new Set(["task", "todo", "document-task"]);
// Direct children for indentation; progress counts open or done task-like children, never mentions or canceled work.
// relatedIds (0.1.0-dev.5) are the tasks a task is related to, in both directions: a related edge is stored once
// (`values.related` of one side), and the other side learns it here. A task keeps what it stores even when the other
// task is not among the records (a journal task, a note that is not indexed).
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
function scanMarkdown(path, raw, parseYaml, members = []) {
  if (!safePath(path)) return [];
  if (/^(<<<<<<<|=======|>>>>>>>)(?:\s|$)/m.test(raw)) throw new Error("Git conflict markers in source; no task edits or index overwrite allowed.");
  const { properties: fm, body, offset } = splitFrontmatter(raw, parseYaml);
  // Excalidraw drawings store their labels as Markdown text; they are diagrams, not tasks or mentions.
  if (/\.excalidraw\.md$/i.test(path) || Object.prototype.hasOwnProperty.call(fm, "excalidraw-plugin")) return [];
  const lines = body.split(/\r?\n/), records = [], provisional = [], duplicate = new Map();
  const documentHash = digest(raw), editorHash = digest(raw.replace(/\r\n/g, "\n").replace(/^\uFEFF/, ""));
  const own = documentOwner(fm), managed = fm.orbit_kind === "task", documentTask = fm.orbit_kind === "document-task";
  if (managed && !ID.test(fm.orbit_id || "")) throw new Error("Task note has an invalid orbit_id; preserve its source and repair the identity.");
  if ((managed || documentTask) && fm.orbit_status !== undefined && !STATES.includes(fm.orbit_status)) throw new Error("Task note has an unsupported orbit_status.");
  if (fm.orbit_due && (typeof fm.orbit_due !== "string" || !/^\d{4}-\d\d-\d\d$/.test(fm.orbit_due) || Number.isNaN(Date.parse(fm.orbit_due)) || new Date(fm.orbit_due).toISOString().slice(0, 10) !== fm.orbit_due)) throw new Error("Use a valid YYYY-MM-DD due date.");
  if (fm.orbit_permission !== undefined && !["team", "participants", "owner"].includes(fm.orbit_permission)) throw new Error("Unsupported document permission; repair it before editing.");
  const defaults = { owner: own, authors: documentAuthors(fm), documentReview: fm.status === "review", description: "", status: "backlog", assignee: "", priority: PRIORITIES.includes(fm.orbit_priority) ? fm.orbit_priority : "none",
    permission: fm.orbit_permission || "team", editors: loginList(fm.orbit_editors), parentId: "", labels: Array.isArray(fm.orbit_labels) ? fm.orbit_labels.filter(v => typeof v === "string") : [],
    project: String(fm.orbit_project || ""), cycle: String(fm.orbit_cycle || ""), due: String(fm.orbit_due || "").slice(0, 10), note: path,
    decisionId: ID.test(fm.orbit_decision || "") ? fm.orbit_decision : "", blockedBy: Array.isArray(fm.orbit_blocked_by) ? fm.orbit_blocked_by.filter(v => ID.test(v)) : [], archived: fm.orbit_archived === true };
  // Related tasks of a task note or a document task (`orbit_related`); inline items store none.
  const relatedTasks = Array.isArray(fm.orbit_related) ? [...new Set(fm.orbit_related.filter(v => ID.test(v)))] : [];
  const makeRecord = (id, kind, assignees, values, source) => ({ id, kind: "task", nativeKind: kind, assignees, parentId: values.parentId || "", depth: 0,
    values: { ...defaults, ...values, assignee: assignees[0] || "" }, source: { path, documentHash, editorHash, ...source }, heads: [documentHash], conflicts: {}, history: [] });
  const personal = (isPersonalTaskPath(path) || fm.orbit_kind === "personal-tasks" || raw.includes("<!-- orbit-tasks:")) ? parsePersonalTasks(raw) : null;
  if (personal) {
    for (const task of personal.tasks) {
      const { data } = task, text = task.text.replace(/\r\n/g, "\n").replace(/\n$/, "");
      if (data.note && !safePath(data.note)) throw new Error("Personal task has an unsafe related-note path.");
      if (Buffer.byteLength(text, "utf8") > 65536) throw new Error("A task block exceeds 64 KiB.");
      const line = raw.slice(0, task.start).split("\n").length - 1;
      records.push(makeRecord(data.id, "task", data.assignees, { ...data, description: task.description, note: data.note || "", rank: data.rank ?? line },
        { line, endLine: line + text.split("\n").length - 1, primaryLine: raw.slice(0, task.primaryStart).split("\n").length - 1, blockId: `orbit-${data.id}`, text, hash: digest(text), checkbox: task.checkbox, checkStatus: checkState(task.checkbox), managed: true, personal: true, stable: true, structure: "task", section: task.section, headings: [], headingLink: "" }));
    }
    const start = raw.slice(0, personal.begin.start).split("\n").length - 1 - offset, end = raw.slice(0, personal.end.start).split("\n").length - 1 - offset;
    for (let i = Math.max(0, start); i <= end && i < lines.length; i++) lines[i] = "";
  }
  const nodes = structuralBlocks(lines), assignedDocument = resolveAssignments(fm.orbit_assignees, members);
  const firstLine = lines.findIndex(line => line.trim()), declaration = lines[firstLine] || "";
  const declared = mentions(declaration, members);
  const isDeclaration = !managed && !personal && declared.length && /^[\s,，;；、]*$/.test(replaceMentions(declaration, [], members));
  if (isDeclaration) assignedDocument.push(...declared.filter(login => !assignedDocument.includes(login)));
  // What the document's own assignment names: `orbit_assignees` and the declaration line, broadcasts not expanded.
  const documentOwn = ownAssignments(fm.orbit_assignees, members);
  if (isDeclaration) { const own = ownPeople(declaration, members); documentOwn.all ||= own.all; documentOwn.logins = [...new Set([...documentOwn.logins, ...own.logins])]; }
  let document = null;
  if (!managed && !personal && (assignedDocument.length || documentTask) && body.trim()) {
    document = { type: "document", start: 0, end: lines.length - 1, ownText: String(fm.orbit_title || path.split("/").at(-1).replace(/\.md$/i, "")), parent: null };
    if (isDeclaration) { const index = nodes.findIndex(node => node.start === firstLine && node.type === "paragraph" && node.end === firstLine); if (index >= 0) nodes.splice(index, 1); }
    nodes.unshift(document); for (const node of nodes.slice(1)) if (!node.parent) node.parent = document;
  }
  const maskedBody = maskLiterals(lines.join("\n")); let position = 0;
  const assignmentLines = lines.map(line => { const masked = maskedBody.slice(position, position + line.length); position += line.length + 1; return masked; });
  // Lines whose people and #decision tags belong to a node. The document is assigned only by frontmatter or its declaration.
  for (const node of nodes) node.lines = node.type === "document" ? [] : node.type === "paragraph" ? Array.from({ length: node.end - node.start + 1 }, (_, index) => node.start + index) : [node.start];
  // A list item owns its continuation paragraphs, so their mentions assign the item instead of adding a duplicate row.
  for (const node of nodes) if (node.type === "paragraph" && node.parent?.type === "list") node.parent.lines.push(...node.lines);
  const textOf = numbers => numbers.map(line => assignmentLines[line]).join("\n");
  const claimed = (node, line) => { for (let parent = node.parent; parent; parent = parent.parent) if (parent.lines.includes(line)) return true; return false; };
  const headingText = node => replaceMentions(node.ownText.replace(/<!--[\s\S]*?(?:-->|$)/g, " "), [], members).replace(/\s+\^[\w-]+\s*$/, "").replace(/\s+/g, " ").trim();
  const headingLink = node => node.ownText.replace(/<!--[\s\S]*?(?:-->|$)/g, " ").replace(/\s+\^[\w-]+\s*$/, "").replace(/\s+/g, " ").trim(); // Raw heading text as Obsidian links it.
  let primaryFound = false;
  const folded = new Set();
  for (const node of nodes) {
    const inherited = node.parent?.assigned || assignedDocument;
    const assignmentText = textOf(node.lines), ownText = textOf(node.lines.filter(line => !claimed(node, line)));
    const assigned = [...new Set([...inherited, ...mentions(assignmentText, members)])]; node.assigned = assigned;
    const checkbox = node.checkbox ?? null, primary = lines[node.start], block = lines.slice(node.start, node.end + 1).join("\n");
    const request = DECISION_TAG.test(assignmentText), ownRequest = DECISION_TAG.test(ownText);
    const ownsAnchor = !["document", "blockquote"].includes(node.type), anchorText = node.type === "paragraph" ? node.ownText : primary;
    const anchor = ownsAnchor ? /\s\^([A-Za-z0-9-]+)\s*$/.exec(anchorText)?.[1] || "" : "", markerId = ownsAnchor ? /<!--\s*orbit-id:([0-9a-f-]{36})\s*-->/.exec(anchorText)?.[1] : null;
    const anchorLine = offset + node.start + (node.type === "paragraph" && anchor ? node.ownText.split("\n").length - 1 : 0);
    const containerId = node.type === "document" ? fm.orbit_document_id : node.type === "blockquote" ? /<!--\s*orbit-container-id:([0-9a-f-]{36})\s*-->/.exec(primary)?.[1] : null;
    const explicit = ID.test(containerId || "") ? containerId : anchor.startsWith("orbit-") && ID.test(anchor.slice(6)) ? anchor.slice(6) : ID.test(markerId || "") ? markerId : null;
    if (managed && (checkbox === null || anchor !== `orbit-${fm.orbit_id}`)) continue;
    if (managed && primaryFound) throw new Error("Task note has multiple primary anchors; preserve both and resolve before editing.");
    if (checkbox === null && !assigned.length && !request && !(documentTask && node.type === "document")) continue;
    const clean = node.ownText.replace(/^\[[^\]]\]\s+/, "").replace(/<!--\s*orbit-(?:status:[a-z-]+|(?:container-)?id:[0-9a-f-]{36})\s*-->/g, "").replace(/\s+\^[\w-]+\s*$/, "");
    const key = `${path}\0${anchor || clean.replace(/\s+/g, " ").trim()}`, nth = duplicate.get(key) || 0; duplicate.set(key, nth + 1);
    // A listed mention container (assigned document, section, list item or quote) already shows its whole text, so
    // prose inside it is not listed again: its people join that container instead. Checkbox tasks, pinned blocks and
    // #decision requests are still extracted, and a task never gains assignees this way. Counted above so surviving
    // siblings keep their IDs.
    let container = null;
    if (!managed && checkbox === null && !explicit && !ownRequest) {
      let parent = node.parent; while (parent && !parent.record) parent = parent.parent;
      if (parent && ["mention", "request"].includes(parent.record.nativeKind)) container = parent;
    }
    if (container) {
      for (const login of mentions(ownText, members)) if (!container.record.assignees.includes(login)) folded.add(container), (container.folded ||= new Set()).add(login);
      // The container shows this prose as its own text, so the people it names are the container's own mentions too.
      const own = ownPeople(ownText, members);
      if (own.logins.length || own.all) { folded.add(container); container.foldedOwn = [...(container.foldedOwn || []), ...own.logins]; container.foldedAll ||= own.all; }
      continue;
    }
    // A block that only inherits people is already inside its assigned parent's text. Count it above so surviving
    // siblings keep their IDs, but list it only when pinned (comments, decisions or history may reference it).
    if (!managed && checkbox === null && node.type !== "document" && !explicit && !ownRequest && !mentions(ownText, members).length) continue;
    if (Buffer.byteLength(block, "utf8") > 65536) throw new Error("A candidate block exceeds 64 KiB; split it before indexing.");
    const id = managed ? fm.orbit_id : explicit || stableId(`${key}\0${nth}`), assignees = managed ? assignedDocument : assigned;
    const inlineStatus = /<!--\s*orbit-status:([a-z-]+)\s*-->/.exec(primary)?.[1], checkStatus = checkState(checkbox);
    const wholeTask = documentTask && node.type === "document";
    let status = (managed || wholeTask) && STATES.includes(fm.orbit_status) ? fm.orbit_status : STATES.includes(inlineStatus) ? inlineStatus : checkStatus;
    if (!managed && checkbox !== null && /x/i.test(checkbox)) status = "done";
    let lead = replaceMentions(clean.split("\n")[0].replace(/\s+\^[\w-]+\s*$/, ""), [], members);
    if (node.type === "blockquote" || node.parent?.type === "blockquote") lead = lead.replace(/^\s*\[![^\]\s]+\][+-]?\s+(?=\S)/, ""); // A callout's title, not its [!type] marker.
    lead = lead.replace(/^[\s:：,，;；、]+/, ""); // "- @alice ：每天…" is titled "每天…", not "：每天…".
    const title = String(managed ? fm.orbit_title || clean : lead).replace(/\s+/g, " ").trim().slice(0, 300) || "Assignment";
    const trail = []; for (let parent = node.parent; parent; parent = parent.parent) if (parent.type === "heading") trail.unshift(parent);
    const target = node.type === "heading" ? node : trail.at(-1), priority = !managed && checkbox !== null ? emojiPriority(assignmentLines[node.start]) : "";
    const record = makeRecord(id, wholeTask ? "document-task" : managed ? "task" : checkbox !== null ? "todo" : ownRequest || (node.type === "document" && fm.type === "decision") ? "request" : "mention", assignees,
      { title, status, due: managed || wholeTask ? defaults.due : /📅\s*(\d{4}-\d\d-\d\d)/.exec(node.ownText)?.[1] || "", description: managed || wholeTask ? String(fm.orbit_description || "") : "",
        note: managed ? String(fm.orbit_related_note || "") : path, parentId: managed || wholeTask ? String(fm.orbit_parent_id || "") : "", rank: Number.isFinite(fm.orbit_rank) ? fm.orbit_rank : offset + node.start, ...(priority ? { priority } : {}),
        ...((managed || wholeTask) && relatedTasks.length ? { related: relatedTasks.filter(other => other !== id) } : {}) },
      { line: offset + node.start, primaryLine: offset + node.start, anchorLine, endLine: offset + node.end, blockId: anchor, text: block, hash: digest(block), checkbox, managed, documentTask: wholeTask, stable: Boolean(explicit || managed), checkStatus, structure: node.type,
        headings: trail.map(headingText).filter(Boolean), headingLink: target ? headingLink(target) : "" });
    // A mention, a request and an inline to-do also say who their own lines name (never inherited people, never the
    // expansion of a broadcast) and whether they hold a broadcast; `assignees` stays as every build reads it.
    if (!managed && !wholeTask) {
      const own = node.type === "document" ? documentOwn : ownPeople(assignmentText, members);
      record.ownMentions = [...own.logins]; if (own.all) record.broadcast = true;
    }
    node.record = record; records.push(record);
    if (!managed && !explicit) provisional.push({ record, key, nth });
    if (managed) primaryFound = true;
  }
  if (managed && !primaryFound) throw new Error("Task note is missing its matching primary checkbox anchor; no substitute task was selected.");
  // People mentioned inside a listed container follow its own assignees, so member filters still find it.
  for (const node of folded) {
    node.record.assignees = [...new Set([...node.record.assignees, ...(node.folded || [])])];
    node.record.ownMentions = [...new Set([...node.record.ownMentions, ...(node.foldedOwn || [])])];
    if (node.foldedAll) node.record.broadcast = true;
  }
  // Reserve pinned IDs before allocating transient siblings, even when they moved or changed text.
  const persistent = records.filter(record => record.source.stable).map(record => record.id), used = new Set(persistent);
  if (used.size !== persistent.length) throw new Error("Duplicate task IDs or multiple primary anchors; keep both and resolve before editing.");
  for (const entry of provisional) {
    let { nth } = entry; while (used.has(entry.record.id)) entry.record.id = stableId(`${entry.key}\0${++nth}`); used.add(entry.record.id);
  }
  for (const node of nodes) if (node.record && !managed && !node.record.source.documentTask) {
    let parent = node.parent; while (parent && !parent.record) parent = parent.parent;
    node.record.parentId = node.record.values.parentId = parent?.record.id || "";
    node.record.depth = parent ? parent.record.depth + 1 : 0;
  }
  const byId = new Map(records.map(record => [record.id, record]));
  for (const record of records) if (record.source.personal || record.source.documentTask) {
    const seen = new Set([record.id]); let parent = byId.get(record.parentId);
    while (parent) { if (seen.has(parent.id)) throw new Error("Task parents form a cycle."); seen.add(parent.id); record.depth++; parent = byId.get(parent.parentId); }
  }
  return linkChildren(records);
}
function patchBlock(raw, record, patch, promote = false, members = []) {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n"; const lines = raw.split(/\r?\n/);
  const source = record.source;
  if (digest(raw) !== source.documentHash) throw new Error("Source document changed. Refresh before editing; no other identical paragraph was selected.");
  const actual = lines.slice(source.line, source.endLine + 1).join("\n");
  if (actual !== source.text || digest(actual) !== source.hash) throw new Error("Source paragraph changed. Refresh and review before editing.");
  if (promote) throw new Error("Acceptance creates a separate personal task; original prose is not converted.");
  if (source.structure === "document") throw new Error("Edit this structural container in its source; accept it without rewriting the original.");
  if (source.structure === "blockquote") {
    if (Object.keys(patch).length) throw new Error("Edit this structural container in its source; accept it without rewriting the original.");
    if (!source.stable) lines[source.line] += ` <!-- orbit-container-id:${record.id} -->`;
    return lines.join(eol);
  }
  const blockLines = actual.split("\n"), primaryIndex = (source.primaryLine ?? source.line) - source.line;
  let block = blockLines[primaryIndex];
  if (patch.title !== undefined) {
    // Keep the mentions as written: a broadcast stays @all instead of expanding to today's roster.
    const assigned = [...new Set(mentionSpans(block, members).map(span => span.all ? "all" : span.login))];
    if (typeof patch.title !== "string" || !patch.title.trim() || /[\r\n]/.test(patch.title)) throw new Error("Task titles must be one nonempty line.");
    const marker = /^((?:\s*> ?)*\s*(?:[-*+]|\d+[.)])\s+\[[^\]]\]\s+)/.exec(block)?.[1] || /^(\s*#{1,6}\s+|(?:\s*> ?)+|\s*(?:[-*+]|\d+[.)])\s+)/.exec(block)?.[1] || "";
    const anchor = /\s+\^[\w-]+\s*$/.exec(block)?.[0] || "";
    const metadata = [...block.matchAll(/\s*<!--\s*orbit-(?:status:[a-z-]+|id:[0-9a-f-]{36})\s*-->/g)].map(match => match[0]).join("");
    block = `${marker}${patch.title.trim()}${metadata}${anchor}`;
    if (!source.managed) block = replaceMentions(block, assigned, members);
  }
  if (patch.assignees !== undefined || patch.assignee !== undefined) block = replaceMentions(block, loginList(patch.assignees ?? patch.assignee), members);
  if (patch.status !== undefined) {
    if (!STATES.includes(patch.status)) throw new Error("Unknown task status.");
    if (!/^((?:\s*> ?)*\s*(?:[-*+]|\d+[.)])\s+)\[[^\]]\]/.test(block)) throw new Error("Accept this candidate as a native task before changing status.");
    block = block.replace(/^((?:\s*> ?)*\s*(?:[-*+]|\d+[.)])\s+)\[[^\]]\]/, `$1[${patch.status === "done" ? "x" : " "}]`).replace(/\s*<!--\s*orbit-status:[a-z-]+\s*-->/g, "");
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
module.exports = { STORE, DEFAULT_SCOPE, digest, stableId, safePath, archivedPath, hiddenPath, protectedPath, assertPhysicalPath, forgetPhysicalPaths, within, inScope, validateScope, loginList, ownerLogin, BROADCAST_TOKENS, isBroadcastToken, mentions, mentionSpans, ownPeople, resolveAssignments, replaceMentions, splitFrontmatter, lineContext, scanMarkdown, patchBlock, linkChildren, emojiPriority };
