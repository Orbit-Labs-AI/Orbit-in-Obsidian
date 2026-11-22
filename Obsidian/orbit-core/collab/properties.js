"use strict";

const ORDER = Object.freeze([
  "added", "updated", "created",
  "Author", "Agent",
  "origin", "status",
  "orbit_reviewers", "orbit_review", "orbit_review_round", "orbit_review_decision",
  "orbit_kind", "orbit_owner", "orbit_member", "orbit_folder_token",
  "orbit_permission", "orbit_editors", "orbit_assignees", "orbit_status", "orbit_priority", "orbit_due", "orbit_decision",
  "orbit_document_id",
  "orbit_notify_round", "orbit_notify_senders", "orbit_notify_rewrites",
  "workspace",
  "aliases", "tags", "cssclasses",
  "sources",
  "editor-width",
  "orbit_related", "orbit_published",
]);
const TYPES = Object.freeze({
  added: "date", updated: "date", created: "date", author: "multitext", agent: "multitext", origin: "text", status: "text",
  orbit_reviewers: "multitext", orbit_review: "text", orbit_review_round: "number", orbit_review_decision: "text",
  orbit_kind: "text", orbit_owner: "text", orbit_member: "text", orbit_folder_token: "text",
  orbit_permission: "text", orbit_editors: "multitext", orbit_assignees: "multitext", orbit_status: "text", orbit_priority: "text",
  orbit_due: "date", orbit_decision: "text", orbit_document_id: "text",
  orbit_notify_round: "number", orbit_notify_senders: "multitext", orbit_notify_rewrites: "checkbox", workspace: "text",
  aliases: "aliases", tags: "tags", cssclasses: "multitext", sources: "multitext",
  "editor-width": "number", orbit_related: "multitext", orbit_published: "text",
});
const SET_KEYS = Object.freeze(["Author", "Agent", "orbit_reviewers", "orbit_assignees", "orbit_editors", "orbit_notify_senders", "aliases", "tags", "cssclasses", "sources", "orbit_related"]);
const LATEST_KEYS = Object.freeze(["updated"]);
const KINDS = Object.freeze({
  human: { required: ["added", "updated", "Author"], optional: ["created", "orbit_owner", "Agent", "orbit_permission", "orbit_editors", "orbit_assignees", "orbit_status", "orbit_priority", "orbit_due", "orbit_decision", "orbit_document_id", "orbit_notify_round", "orbit_notify_senders", "orbit_notify_rewrites", "workspace", "aliases", "tags", "cssclasses", "editor-width", "orbit_related", "orbit_published"] },
  "agent-page": { required: ["added", "updated", "Author", "Agent", "origin", "orbit_reviewers"], optional: ["created", "status", "orbit_review", "orbit_review_round", "orbit_review_decision", "orbit_owner", "orbit_document_id", "orbit_notify_round", "orbit_notify_senders", "orbit_notify_rewrites", "workspace", "aliases", "tags", "cssclasses", "sources", "editor-width", "orbit_published"] },
  "member-board": { required: ["added", "updated", "Author", "orbit_kind", "orbit_owner", "orbit_member"], optional: ["orbit_folder_token"] },
  "agent-file": { required: ["added", "updated"], optional: ["created", "sources", "status", "workspace", "name", "description"] },
});
const LEGACY_KEYS = Object.freeze(["orbit_author", "author", "authors", "agent", "agents", "reviewed_by", "reviewed_at", "review_basis"]);
const ORDER_RANK = new Map(ORDER.map((key, index) => [key, index]));
const ORDER_SET = new Set(ORDER);
const SET_KEY_SET = new Set(SET_KEYS);
const LEGACY_KEY_SET = new Set(LEGACY_KEYS);
const BAD_KEY_START = new Set(["#", "'", '"', "{", "}", "[", "]", ",", "?", "&", "*", "!", "|", ">", "%", "@", "`", ":"]);
const PARSE_LRU_MAX = 512;
const PARSE_LRU = new Map();
const DATE_KEYS = new Set(["added", "updated", "created", "orbit_due"]);
const LOGIN_LISTS = new Set(["Author", "orbit_reviewers", "orbit_editors", "orbit_assignees", "orbit_notify_senders"]);
const LOGIN_VALUES = new Set(["orbit_owner", "orbit_member"]);
const NUMBER_KEYS = new Set(["orbit_review_round", "orbit_notify_round", "editor-width"]);
const BOOLEAN_KEYS = new Set(["orbit_notify_rewrites"]);
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const MAX_LINES = 2000;
const has = (object, key) => object != null && Object.prototype.hasOwnProperty.call(object, key);
const listOf = value => Array.isArray(value) ? value : value === undefined || value === null || value === "" ? [] : [value];
function login(value) {
  if (typeof value !== "string") return null;
  const id = value.trim().replace(/^@/, "").toLowerCase();
  return LOGIN.test(id) ? id : null;
}
const rank = key => { const index = ORDER_RANK.get(key); return index === undefined ? ORDER.length : index; };
function ordered(frontmatter) {
  const keys = Object.keys(frontmatter || {});
  const sorted = keys.map((key, index) => ({ key, index })).sort((a, b) => rank(a.key) - rank(b.key) || a.index - b.index).map(item => item.key);
  const result = {};
  for (const key of sorted) result[key] = frontmatter[key];
  return result;
}
function reorder(frontmatter) {
  if (!frontmatter || typeof frontmatter !== "object") return false;
  const before = Object.keys(frontmatter), next = ordered(frontmatter), after = Object.keys(next);
  if (before.every((key, index) => key === after[index])) return false;
  for (const key of before) delete frontmatter[key];
  for (const key of after) frontmatter[key] = next[key];
  return true;
}
function kindOf(frontmatter = {}, { section = null } = {}) {
  if (["personal-tasks", "personal-board"].includes(frontmatter?.orbit_kind)) return "member-board";
  if (section === "agent") return "agent-file";
  if (frontmatter?.origin === "agent") return "agent-page";
  return "human";
}
function migrate(frontmatter = {}, { kind = kindOf(frontmatter), location = null } = {}) {
  const fm = { ...(frontmatter || {}) }, changes = [], kept = [];
  const drop = key => { if (has(fm, key)) { delete fm[key]; changes.push(key); } };
  const fold = (target, sources, valid) => {
    const present = sources.filter(key => has(fm, key));
    if (!present.length) return;
    const values = present.flatMap(key => listOf(fm[key]));
    if (values.some(value => !valid(value))) { kept.push(...present); return; }
    const existing = has(fm, target) ? listOf(fm[target]) : null;
    const base = target === "Author" && existing?.every(value => login(value)) ? existing.map(login) : existing || [];
    const merged = [...new Set([...base, ...values.map(value => target === "Author" ? login(value) : String(value).trim())])];
    if (!existing || JSON.stringify(merged) !== JSON.stringify(existing)) { fm[target] = merged; changes.push(target); }
    for (const key of present) drop(key);
  };
  if (kind === "agent-file") {
    for (const key of ["orbit_author", "author", "authors"]) drop(key);
    for (const key of ["Author", "orbit_owner"]) if (has(fm, key) && !listOf(fm[key]).length) drop(key);
  } else {
    if (has(fm, "orbit_author") && !has(fm, "Author") && !has(fm, "orbit_owner") && login(fm.orbit_author)) { fm.orbit_owner = login(fm.orbit_author); changes.push("orbit_owner"); }
    fold("Author", ["orbit_author", "author", "authors"], value => Boolean(login(value)));
  }
  fold("Agent", ["agent", "agents"], value => typeof value === "string" && Boolean(value.trim()));
  for (const key of ["reviewed_by", "reviewed_at", "review_basis"]) drop(key);
  if (kind === "member-board") drop("origin");
  if (has(fm, "status") && fm.status === "approved" && kind !== "agent-file") drop("status");
  if (location && has(fm, "workspace") && fm.workspace === location) drop("workspace");
  if (has(fm, "tags")) {
    const tags = listOf(fm.tags), rest = tags.filter(tag => !(typeof tag === "string" && /^#?people\//.test(tag.trim())));
    if (rest.length !== tags.length) { if (rest.length) fm.tags = rest; else delete fm.tags; changes.push("tags"); }
  }
  return { frontmatter: fm, changes: [...new Set(changes)], kept: [...new Set(kept)] };
}
function missing(frontmatter = {}, kind = kindOf(frontmatter)) {
  return (KINDS[kind]?.required || []).filter(key => !has(frontmatter, key) || frontmatter[key] === null || frontmatter[key] === undefined);
}

function validDate(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
  return date.getUTCFullYear() === +match[1] && date.getUTCMonth() === +match[2] - 1 && date.getUTCDate() === +match[3];
}
function dateValue(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value !== "string") return undefined;
  const text = value.trim(), slashed = /^(\d{4})[/.](\d{2})[/.](\d{2})$/.exec(text);
  const date = slashed ? `${slashed[1]}-${slashed[2]}-${slashed[3]}` : /^\d{4}-\d{2}-\d{2}(?:[T ]|$)/.test(text) ? text.slice(0, 10) : "";
  return validDate(date) ? date : undefined;
}
function loginListValue(value, key) {
  const items = typeof value === "string" ? value.split(/[\s,]+/).filter(Boolean) : listOf(value);
  const ids = items.map(item => key === "orbit_notify_senders" && typeof item === "string" && item.trim().replace(/^@/, "").toLowerCase() === "all" ? "all" : login(item));
  return ids.every(Boolean) ? [...new Set(ids)] : undefined;
}
function textListValue(value, key) {
  const items = key === "tags" && typeof value === "string" ? value.split(/[\s,]+/).filter(Boolean) : listOf(value);
  if (items.some(item => typeof item !== "string" || !item.trim())) return undefined;
  if (key !== "tags") return items;
  const tags = items.map(item => item.trim().replace(/^#/, ""));
  return tags.every(Boolean) ? tags : undefined;
}
function canonicalValue(key, value) {
  if (value === null || value === undefined || value === "") return SET_KEY_SET.has(key) ? [] : null;
  if (DATE_KEYS.has(key)) return dateValue(value);
  if (LOGIN_LISTS.has(key)) return loginListValue(value, key);
  if (SET_KEY_SET.has(key)) return textListValue(value, key);
  if (LOGIN_VALUES.has(key)) return typeof value === "string" ? login(value) || undefined : undefined;
  if (NUMBER_KEYS.has(key)) {
    const number = typeof value === "string" && /^-?\d+$/.test(value.trim()) ? Number(value.trim()) : value;
    return Number.isSafeInteger(number) ? number : undefined;
  }
  if (BOOLEAN_KEYS.has(key)) return value === true || value === "true" ? true : value === false || value === "false" ? false : undefined;
  return typeof value === "string" && !/[\x00-\x1f]/.test(value) ? value : undefined;
}
function normalizeValues(frontmatter = {}, { kind = kindOf(frontmatter) } = {}) {
  const fm = { ...(frontmatter || {}) }, changes = [], kept = [], required = new Set(KINDS[kind]?.required || []);
  for (const key of Object.keys(fm)) {
    if (!ORDER_SET.has(key)) continue;
    const next = canonicalValue(key, fm[key]);
    if (next === undefined) { kept.push(key); continue; }
    const empty = next === null || (Array.isArray(next) && !next.length);
    if (empty && !required.has(key)) { delete fm[key]; changes.push({ key, what: "removed" }); continue; }
    if (next === null) { kept.push(key); continue; }
    if (JSON.stringify(next) !== JSON.stringify(fm[key])) { fm[key] = next; changes.push({ key, what: "value" }); }
  }
  return { frontmatter: fm, changes, kept };
}

function span(text) {
  if (typeof text !== "string") return null;
  const bom = text.startsWith("﻿") ? 1 : 0, open = /^---(\r?\n)/.exec(text.slice(bom));
  if (!open) return null;
  const lines = [];
  for (let at = bom + open[0].length, count = 0; count <= MAX_LINES; count++) {
    let end = text.indexOf("\n", at);
    const last = end < 0;
    if (last) end = text.length;
    const line = text.slice(at, end).replace(/\r$/, "");
    if (line === "---") return { bom: Boolean(bom), eol: open[1], to: at + 3, lines };
    if (last) return null;
    lines.push(line);
    at = end + 1;
  }
  return null;
}
const NULL = /^(?:~|null|Null|NULL)$/, BOOL = /^(?:true|True|TRUE|false|False|FALSE)$/;
const INT = /^[-+]?[0-9]+$/, OCT = /^0o[0-7]+$/, HEX = /^0x[0-9a-fA-F]+$/;
const FLOAT = /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/, SPECIAL = /^(?:[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
const resolves = text => NULL.test(text) || BOOL.test(text) || INT.test(text) || OCT.test(text) || HEX.test(text) || FLOAT.test(text) || SPECIAL.test(text);
function plainValue(text) {
  if (text === "" || NULL.test(text)) return null;
  if (BOOL.test(text)) return /^t/i.test(text);
  if (INT.test(text) || FLOAT.test(text)) return Number(text);
  if (OCT.test(text)) return parseInt(text.slice(2), 8);
  if (HEX.test(text)) return parseInt(text.slice(2), 16);
  if (SPECIAL.test(text)) return /nan/i.test(text) ? NaN : text.startsWith("-") ? -Infinity : Infinity;
  return text;
}
function scalarOf(text, flow = false) {
  if (text.startsWith('"')) {
    let end = 1;
    while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
    if (end >= text.length) return null;
    const raw = text.slice(0, end + 1);
    if (/[\x00-\x1f]/.test(raw) || /\\[^"\\/bfnrtu]/.test(raw)) return null;
    try { return { value: JSON.parse(raw), rest: text.slice(end + 1) }; } catch { return null; }
  }
  if (text.startsWith("'")) {
    let decoded = "";
    let end = -1;
    for (let i = 1; i < text.length; i++) {
      if (text[i] === "'") {
        if (text[i + 1] === "'") { decoded += "'"; i++; continue; }
        end = i;
        break;
      }
      decoded += text[i];
    }
    return end >= 0 ? { value: decoded, rest: text.slice(end + 1) } : null;
  }
  if (/^[[\]{}&*!|>%@`]/.test(text)) return null;
  const end = flow ? text.search(/[,\]]/) : -1, body = end < 0 ? text : text.slice(0, end);
  const comment = body.search(/[ \t]#/), plain = (comment < 0 ? body : body.slice(0, comment)).trim();
  if (/:(?:[ \t]|$)/.test(plain)) return null;
  return { value: plainValue(plain), rest: (comment < 0 ? "" : body.slice(comment)) + (end < 0 ? "" : text.slice(end)) };
}
const commentOnly = rest => /^[ \t]*#/.test(rest);
function valueOf(inline, more) {
  const text = inline.trim();
  if (!text) {
    if (!more.length) return { value: null };
    const items = [];
    for (const line of more) {
      const match = /^[ \t]*-(?:[ \t]+(.*))?$/.exec(line);
      if (!match) return {};
      const item = match[1] === undefined ? { value: null, rest: "" } : scalarOf(match[1]);
      if (!item) return {};
      if (commentOnly(item.rest)) return { comment: true };
      if (item.rest.trim()) return {};
      items.push(item.value);
    }
    return { value: items };
  }
  if (more.length) return {};
  if (text.startsWith("[")) {
    const items = [];
    let rest = text.slice(1).trimStart();
    if (rest.startsWith("]")) rest = rest.slice(1);
    else for (;;) {
      const item = scalarOf(rest, true);
      if (!item) return {};
      items.push(item.value);
      rest = item.rest.trimStart();
      if (rest.startsWith(",")) { rest = rest.slice(1).trimStart(); continue; }
      if (!rest.startsWith("]")) return {};
      rest = rest.slice(1);
      break;
    }
    if (commentOnly(rest)) return { comment: true };
    return rest.trim() ? {} : { value: items };
  }
  const item = scalarOf(text);
  if (!item) return {};
  if (commentOnly(item.rest)) return { comment: true };
  return item.rest.trim() ? {} : { value: item.value };
}
function cloneParsedResult(cached) {
  const fm = {};
  for (const key of Object.keys(cached.frontmatter)) {
    const val = cached.frontmatter[key];
    fm[key] = Array.isArray(val) ? val.slice() : val;
  }
  return {
    span: { bom: cached.span.bom, eol: cached.span.eol, to: cached.span.to, lines: cached.span.lines.slice() },
    entries: cached.entries.map(entry => ({ key: entry.key, lines: entry.lines.slice(), known: entry.known })),
    frontmatter: fm,
    refused: cached.refused,
  };
}

function parse(text) {
  if (typeof text !== "string") return { span: null, entries: [], frontmatter: {}, refused: "" };
  const bom = text.charCodeAt(0) === 0xFEFF ? 1 : 0;
  if (text.charCodeAt(bom) !== 45 || text.charCodeAt(bom + 1) !== 45 || text.charCodeAt(bom + 2) !== 45) {
    return { span: null, entries: [], frontmatter: {}, refused: "" };
  }
  const block = span(text), result = { span: block, entries: [], frontmatter: {}, refused: "" };
  if (!block) return result;
  const fmSlice = block.to <= 8192 ? text.slice(0, block.to) : "";
  if (fmSlice) {
    const cached = PARSE_LRU.get(fmSlice);
    if (cached) {
      PARSE_LRU.delete(fmSlice);
      PARSE_LRU.set(fmSlice, cached);
      return cloneParsedResult(cached);
    }
  }
  const cacheAndReturn = () => {
    if (fmSlice) {
      if (PARSE_LRU.size >= PARSE_LRU_MAX) PARSE_LRU.delete(PARSE_LRU.keys().next().value);
      PARSE_LRU.set(fmSlice, cloneParsedResult(result));
    }
    return result;
  };
  let blank = [];
  for (const line of block.lines) {
    if (!line.trim()) { blank.push(line); continue; }
    const entry = result.entries.at(-1);
    if (/^[ \t]/.test(line) || /^-(?:[ \t]|$)/.test(line)) {
      if (!entry) { result.refused = "syntax"; return cacheAndReturn(); }
      entry.lines.push(...blank, line); blank = [];
      continue;
    }
    blank = [];
    if (line.startsWith("#")) { result.refused = "comment"; return cacheAndReturn(); }
    if (!line || /\s/.test(line[0]) || BAD_KEY_START.has(line[0])) { result.refused = "syntax"; return cacheAndReturn(); }
    const colon = line.indexOf(":");
    if (colon <= 0) { result.refused = "syntax"; return cacheAndReturn(); }
    const key = line.slice(0, colon).replace(/[ \t]+$/, "");
    if (!key) { result.refused = "syntax"; return cacheAndReturn(); }
    const afterColon = line.slice(colon + 1);
    let inline = "";
    if (afterColon.length > 0) {
      if (afterColon[0] !== " " && afterColon[0] !== "\t") { result.refused = "syntax"; return cacheAndReturn(); }
      let pos = 1;
      while (pos < afterColon.length && (afterColon[pos] === " " || afterColon[pos] === "\t")) pos++;
      inline = afterColon.slice(pos);
    }
    result.entries.push({ key, inline, lines: [line], known: false });
  }
  const seen = new Set();
  for (const entry of result.entries) {
    if (seen.has(entry.key)) { result.refused = "duplicate"; return cacheAndReturn(); }
    seen.add(entry.key);
    const read = valueOf(entry.inline, entry.lines.slice(1).filter(line => line.trim()));
    delete entry.inline;
    if (read.comment && (ORDER_SET.has(entry.key) || LEGACY_KEY_SET.has(entry.key))) { result.refused = "comment"; return cacheAndReturn(); }
    entry.known = has(read, "value");
    if (entry.known) result.frontmatter[entry.key] = read.value;
  }
  return cacheAndReturn();
}
function scalarText(value) {
  if (value === null) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = String(value);
  const plain = text !== "" && !/[\r\n]/.test(text) && !resolves(text)
    && !/^[\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|:[ \t]|[ \t]#|[\t :]$/.test(text);
  if (plain) return text;
  return text.includes('"') && !text.includes("'") ? `'${text}'` : JSON.stringify(text);
}
function entryLines(key, value) {
  if (value instanceof Date) value = dateValue(value);
  if (Array.isArray(value)) return value.length ? [`${key}:`, ...value.map(item => `  - ${scalarText(item)}`)] : [`${key}: []`];
  if (value !== null && typeof value === "object") throw new Error(`The property ${key} holds a nested value.`);
  const text = scalarText(value);
  return [text ? `${key}: ${text}` : `${key}:`];
}
function serialize(frontmatter = {}) {
  const lines = Object.entries(ordered(frontmatter)).flatMap(([key, value]) => entryLines(key, value));
  return `---\n${lines.map(line => `${line}\n`).join("")}---\n`;
}
const REFUSALS = Object.freeze({ duplicate: "a property appears twice", comment: "a comment among the properties",
  syntax: "a line that is not a property", value: "a value Orbit cannot read", drawing: "a drawing keeps its own properties" });
const drawing = (path, keys) => /\.excalidraw\.md$/i.test(path || "") || keys.includes("excalidraw-plugin");
function plan(text, { section = null, location = null, path = "", patch = null, fill = false } = {}) {
  const source = typeof text === "string" ? text : "";
  const read = parse(source), block = read.span;
  const result = { path, kind: null, changed: false, text: source, to: 0, insert: "", frontmatter: read.frontmatter, changes: [], missing: [], kept: [], refused: read.refused };
  if (read.refused) return result;
  const keys = read.entries.map(entry => entry.key);
  if (drawing(path, keys)) { result.refused = "drawing"; return result; }
  const unread = new Set(read.entries.filter(entry => !entry.known).map(entry => entry.key));
  if (patch && Object.keys(patch).some(key => unread.has(key))) { result.refused = "value"; return result; }
  const migrated = migrate(read.frontmatter, { kind: kindOf(read.frontmatter, { section }), location });
  const fm = migrated.frontmatter, changes = migrated.changes.map(key => ({ key, what: "legacy" }));
  for (const key of Object.keys(patch || {})) {
    if (!ORDER.includes(key)) throw new Error(`Only standard properties can be patched: ${key}`);
    const before = JSON.stringify(fm[key]);
    if (patch[key] === undefined) delete fm[key]; else fm[key] = patch[key];
    if (JSON.stringify(fm[key]) !== before && !changes.some(item => item.key === key)) changes.push({ key, what: "patch" });
  }
  const kind = kindOf(fm, { section });
  if (fill) {
    if (!has(fm, "updated") && dateValue(fm.added)) { fm.updated = dateValue(fm.added); changes.push({ key: "updated", what: "fill" }); }
    if (kind === "agent-page" && !has(fm, "Author")) { fm.Author = []; changes.push({ key: "Author", what: "fill" }); }
  }
  const values = normalizeValues(fm, { kind }), next = values.frontmatter, kept = new Set(values.kept);
  for (const change of values.changes) if (!changes.some(item => item.key === change.key)) changes.push(change);
  const original = new Map(read.entries.map(entry => [entry.key, entry]));
  const names = Object.keys(ordered(Object.fromEntries([...Object.keys(next), ...[...unread].filter(key => !has(next, key))].map(key => [key, true]))));
  const lines = [];
  for (const key of names) {
    const entry = original.get(key), keptAsRead = kept.has(key) && JSON.stringify(next[key]) === JSON.stringify(read.frontmatter[key]);
    const own = Boolean(entry) && (!ORDER.includes(key) || unread.has(key) || keptAsRead);
    const written = own ? entry.lines : entryLines(key, next[key]);
    if (entry && !own && !changes.some(item => item.key === key) && written.join("\n") !== entry.lines.join("\n")) changes.push({ key, what: "format" });
    if (ORDER.includes(key) && (kept.has(key) || unread.has(key))) result.kept.push(key);
    lines.push(...written);
  }
  if (keys.filter(key => names.includes(key)).join("\n") !== names.filter(key => keys.includes(key)).join("\n")) changes.push({ key: null, what: "order" });
  if (block?.bom) changes.push({ key: null, what: "bom" });
  if (block && block.lines.length !== read.entries.reduce((sum, entry) => sum + entry.lines.length, 0)) changes.push({ key: null, what: "blank" });
  Object.assign(result, { kind, frontmatter: next, missing: missing(next, kind) });
  if (!block && !lines.length) return result;
  const eol = block ? block.eol : source.includes("\r\n") ? "\r\n" : "\n";
  result.to = block ? block.to : 0;
  result.insert = `---${eol}${lines.map(line => `${line}${eol}`).join("")}---${block ? "" : eol}`;
  result.text = result.insert + source.slice(result.to);
  result.changed = result.text !== source;
  result.changes = result.changed ? changes : [];
  return result;
}

module.exports = { ORDER, TYPES, SET_KEYS, LATEST_KEYS, KINDS, LEGACY_KEYS, ordered, reorder, kindOf, migrate, missing, login,
  dateValue, normalizeValues, span, parse, serialize, plan, REFUSALS };
