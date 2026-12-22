"use strict";

const { ORDER } = require("./property-order");
const AGENT_ID = "agent";
const PAGE_TYPES = Object.freeze(["Guide", "Plan", "Design", "Meeting", "Report", "Content", "Board", "Note", "Changelog", "Log", "Research", "Summary"]);
const TYPES = Object.freeze({
  added: "date", updated: "date", created: "date", author: "multitext", owner: "text", agent: "multitext", reviewer: "multitext", types: "multitext",
  origin: "text", orbit_reviewers: "multitext", orbit_review: "text", orbit_review_round: "number", orbit_review_decision: "text",
  orbit_owner: "text", orbit_member: "text", orbit_folder_token: "text",
  orbit_kind: "text", orbit_permission: "text", orbit_editors: "multitext", orbit_assignees: "multitext", orbit_status: "text", orbit_priority: "text",
  orbit_due: "date", orbit_decision: "text", orbit_document_id: "text",
  orbit_notify_round: "number", orbit_notify_senders: "multitext", orbit_notify_rewrites: "checkbox", status: "text", workspace: "text",
  aliases: "aliases", tags: "tags", cssclasses: "multitext", sources: "multitext",
  "editor-width": "number", orbit_related: "multitext", orbit_published: "text",
});
const SET_KEYS = Object.freeze(["Author", "Agent", "Reviewer", "Types", "orbit_reviewers", "orbit_assignees", "orbit_editors", "orbit_notify_senders", "aliases", "tags", "cssclasses", "sources", "orbit_related"]);
const LATEST_KEYS = Object.freeze(["updated"]);
const HUMAN_OPTIONAL = Object.freeze([
  "created", "Owner", "Agent", "Reviewer", "Types", "orbit_kind", "orbit_permission", "orbit_editors", "orbit_assignees",
  "orbit_status", "orbit_priority", "orbit_due", "orbit_decision", "orbit_document_id", "orbit_notify_round",
  "orbit_notify_senders", "orbit_notify_rewrites", "workspace", "aliases", "tags", "cssclasses", "sources",
  "editor-width", "orbit_related", "orbit_published",
]);
const KINDS = Object.freeze({
  human: { required: ["added", "updated", "Author", "Owner", "Agent", "Reviewer", "Types"], optional: HUMAN_OPTIONAL },
  "member-board": { required: ["added", "updated", "Author", "Owner", "Agent", "Reviewer", "Types"], optional: ["orbit_kind", "orbit_owner", "orbit_member", "orbit_folder_token"] },
  "agent-file": { required: ["added", "updated"], optional: ["created", "sources", "status", "workspace", "name", "description"] },
});
const REVIEW_KEYS = Object.freeze(["origin", "status", "orbit_reviewers", "orbit_review", "orbit_review_round", "orbit_review_decision"]);
const BOARD_KEYS = Object.freeze(["orbit_member", "orbit_folder_token"]);
const BOARD_KINDS = Object.freeze(["personal-tasks", "personal-board"]);
const LEGACY_KEYS = Object.freeze(["orbit_author", "author", "authors", "agent", "agents", "reviewed_by", "reviewed_at", "review_basis", "orbit_owner", ...REVIEW_KEYS, ...BOARD_KEYS]);
const FORBIDDEN_HUMAN_WRITE_KEYS = Object.freeze([
  "orbit_priority", "orbit_permission", "orbit_editors", "orbit_assignees", "orbit_document_id", "orbit_owner",
  "orbit_status", "orbit_due", "orbit_related", "orbit_decision", "orbit_notify_round", "orbit_notify_senders",
  "orbit_notify_rewrites", "orbit_published", "orbit_member", "orbit_folder_token", "orbit_kind",
  "orbit_reviewers", "orbit_review", "orbit_review_round", "orbit_review_decision",
]);
const FORBIDDEN_WRITE_SET = new Set(FORBIDDEN_HUMAN_WRITE_KEYS);
const COMPAT_PATCH_KEYS = new Set([...REVIEW_KEYS, "orbit_owner"]);
const ORDER_RANK = new Map(ORDER.map((k, i) => [k, i]));
const ORDER_SET = new Set(ORDER), SET_KEY_SET = new Set(SET_KEYS), LEGACY_KEY_SET = new Set(LEGACY_KEYS);
const BAD_KEY_START = new Set(["#", "'", '"', "{", "}", "[", "]", ",", "?", "&", "*", "!", "|", ">", "%", "@", "`", ":"]);
const PARSE_LRU_MAX = 512, PARSE_LRU_MAX_CHARS = 1048576, PARSE_LRU = new Map();
let parseLruChars = 0;
const DATE_KEYS = new Set(["added", "updated", "created", "orbit_due"]);
const LOGIN_LISTS = new Set(["Author", "Reviewer", "orbit_reviewers", "orbit_editors", "orbit_assignees", "orbit_notify_senders"]);
const LOGIN_VALUES = new Set(["Owner", "orbit_owner", "orbit_member"]);
const NUMBER_KEYS = new Set(["orbit_review_round", "orbit_notify_round", "editor-width"]);
const BOOLEAN_KEYS = new Set(["orbit_notify_rewrites"]);
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const MAX_LINES = 2000;
const BOARD_FILE = /^(?:[^/]+\/)*[^/]+ \(@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\)\/(?:(任务与待办|已完成任务 \d{4} Q[1-4])|(个人看板))\.md$/i;
const HARNESSES = Object.freeze({
  "claude-code": "Claude Code", "claude code": "Claude Code", claudecode: "Claude Code", pi: "Pi",
  codex: "Codex", dsh: "DSH", antigravity: "Antigravity", agy: "Antigravity", gemini: "Gemini CLI", cursor: "Cursor", opencode: "OpenCode",
});
const MODEL_NAMES = Object.freeze([
  [/^claude-(opus|sonnet|haiku|fable)-(\d+)[-.](\d+)$/i, m => `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}.${m[3]}`],
  [/^gemini-\d+(?:\.\d+)?-([a-z]+)$/i, m => `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}`],
  [/^deepseek-v?(\d+(?:\.\d+)?)-flash$/i, m => `DeepSeek V${m[1]} Flash`],
  [/^deepseek-flash$/i, () => "DeepSeek Flash"],
  [/^gpt-(\d+(?:\.\d+)?)$/i, m => `GPT-${m[1]}`],
  [/^orchestrator$/i, () => ""],
]);

const has = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
const listOf = v => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);
const login = v => {
  if (typeof v !== "string") return null;
  const id = v.trim().replace(/^@/, "").toLowerCase();
  return LOGIN.test(id) ? id : null;
};
const person = v => {
  const id = login(v);
  return id && id !== AGENT_ID ? id : null;
};
function boardKindOf(p, fm = null) {
  if (BOARD_KINDS.includes(fm?.orbit_kind)) return fm.orbit_kind;
  const m = typeof p === "string" ? BOARD_FILE.exec(p) : null;
  return m ? (m[2] ? "personal-board" : "personal-tasks") : null;
}

function agentLabel(value) {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/\s+/g, " ");
  if (!text) return null;
  if (text.includes(" · ")) return text.split(" · ").map(p => p.trim()).filter(Boolean).join(" · ");
  const colon = text.indexOf(":");
  const harnessText = colon < 0 ? text : text.slice(0, colon).trim(), modelText = colon < 0 ? "" : text.slice(colon + 1).trim();
  const harness = HARNESSES[harnessText.toLowerCase()] || harnessText;
  if (!modelText) return harness;
  const named = MODEL_NAMES.find(([pat]) => pat.test(modelText));
  const model = named ? named[1](named[0].exec(modelText)) : modelText;
  return model ? `${harness} · ${model}` : harness;
}

const pageType = v => (typeof v !== "string" ? null : PAGE_TYPES.find(t => t.toLowerCase() === v.trim().replace(/^#/, "").toLowerCase()) || null);
const rank = k => ORDER_RANK.get(k) ?? ORDER.length;
function ordered(fm) {
  const sorted = Object.keys(fm || {}).map((k, i) => [k, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]);
  const out = {};
  for (const [k] of sorted) out[k] = fm[k];
  return out;
}
function reorder(fm) {
  if (!fm || typeof fm !== "object") return false;
  const before = Object.keys(fm), next = ordered(fm), after = Object.keys(next);
  if (before.every((k, i) => k === after[i])) return false;
  for (const k of before) delete fm[k];
  for (const k of after) fm[k] = next[k];
  return true;
}
const kindOf = (fm = {}, { section = null, path = "" } = {}) => (boardKindOf(path, fm) ? "member-board" : section === "agent" ? "agent-file" : "human");
const pageProperties = (owner, { authors = [owner] } = {}) => ({ Author: [...authors], Owner: owner, Agent: [], Reviewer: [owner], Types: [] });
const missing = (fm = {}, kind = kindOf(fm)) => (KINDS[kind]?.required || []).filter(k => !has(fm, k) || fm[k] === null || fm[k] === undefined);

function migrateTags(fm, changes, final) {
  if (!has(fm, "tags")) return;
  const tags = listOf(fm.tags), types = [], rest = [];
  for (const tag of tags) {
    const text = typeof tag === "string" ? tag.trim().replace(/^#/, "").toLowerCase() : "";
    if (final && (text === "orbit/log" || text.startsWith("orbit/log/"))) types.push("Log");
    else if (final && (text === "orbit/agent" || text.startsWith("orbit/agent/"))) types.push("Research");
    else if (!/^people\//.test(text)) rest.push(tag);
  }
  if (rest.length === tags.length) return;
  if (rest.length) fm.tags = rest;
  else delete fm.tags;
  changes.push("tags");
  if (types.length) {
    const existing = listOf(fm.Types).map(pageType).filter(Boolean);
    fm.Types = [...new Set([...existing, ...(existing.some(t => ["Log", "Changelog", "State"].includes(t)) ? types.filter(t => t !== "Log") : types)])];
    changes.push("Types");
  }
}

function migrate(frontmatter = {}, { kind = kindOf(frontmatter), location = null, final = false } = {}) {
  const fm = { ...frontmatter }, changes = [], kept = [];
  const drop = k => {
    if (!has(fm, k)) return;
    delete fm[k];
    changes.push(k);
  };
  const fold = (target, sources, valid, canonical) => {
    const present = sources.filter(k => has(fm, k));
    if (!present.length) return;
    const values = present.flatMap(k => listOf(fm[k]));
    if (values.some(v => !valid(v))) {
      kept.push(...present);
      return;
    }
    const existing = has(fm, target) ? listOf(fm[target]) : null;
    const base = existing && existing.every(v => canonical(v)) ? existing.map(canonical) : existing || [];
    const merged = [...new Set([...base, ...values.map(canonical)])];
    if (!existing || JSON.stringify(merged) !== JSON.stringify(existing)) {
      fm[target] = merged;
      changes.push(target);
    }
    for (const k of present) drop(k);
  };
  if (kind === "agent-file") {
    for (const k of ["orbit_author", "author", "authors", "orbit_owner", ...BOARD_KEYS]) drop(k);
    for (const k of ["Author", "Owner"]) if (has(fm, k) && !listOf(fm[k]).length) drop(k);
  } else {
    if (has(fm, "orbit_author") && !has(fm, "Author") && !has(fm, "Owner") && !has(fm, "orbit_owner") && person(fm.orbit_author)) {
      fm.Owner = person(fm.orbit_author);
      changes.push("Owner");
    }
    fold("Author", ["orbit_author", "author", "authors"], v => Boolean(login(v)), login);
    if (final) {
      if (has(fm, "orbit_owner")) {
        const owner = person(fm.orbit_owner);
        if (!owner) kept.push("orbit_owner");
        else {
          if (!has(fm, "Owner")) {
            fm.Owner = owner;
            changes.push("Owner");
          }
          drop("orbit_owner");
        }
      }
      if (BOARD_KINDS.includes(fm.orbit_kind)) drop("orbit_kind");
      for (const k of BOARD_KEYS) drop(k);
      drop("orbit_notify_round");
    }
  }
  fold("Agent", ["agent", "agents"], v => typeof v === "string" && Boolean(v.trim()), v => agentLabel(v) || String(v).trim());
  if (final) {
    if (kind === "agent-file") {
      for (const k of REVIEW_KEYS) if (k !== "status") drop(k);
    } else {
      if (has(fm, "orbit_reviewers")) {
        const merged = [...new Set([
          ...listOf(fm.Reviewer).map(person).filter(Boolean),
          ...listOf(fm.orbit_reviewers).map(person).filter(Boolean),
        ])];
        if (merged.length && JSON.stringify(merged) !== JSON.stringify(listOf(fm.Reviewer))) {
          fm.Reviewer = merged;
          changes.push("Reviewer");
        }
      }
      if (fm.origin === "agent" && !listOf(fm.Author).length) {
        fm.Author = [AGENT_ID];
        changes.push("Author");
      }
      for (const k of REVIEW_KEYS) drop(k);
      for (const k of ["Author", "Agent", "Reviewer", "Types"]) {
        if (!has(fm, k)) {
          fm[k] = [];
          changes.push(k);
        }
      }
      const owner = person(fm.Owner) || listOf(fm.Author).map(person).find(Boolean);
      if (!has(fm, "Owner") && owner) {
        fm.Owner = owner;
        changes.push("Owner");
      }
      if (!listOf(fm.Author).some(v => login(v)) && person(fm.Owner)) {
        fm.Author = [person(fm.Owner)];
        changes.push("Author");
      }
      if (!listOf(fm.Reviewer).some(v => person(v)) && person(fm.Owner)) {
        fm.Reviewer = [person(fm.Owner)];
        changes.push("Reviewer");
      }
    }
  }
  for (const k of ["reviewed_by", "reviewed_at", "review_basis"]) drop(k);
  if (kind === "member-board") drop("origin");
  if (fm.status === "approved" && kind !== "agent-file") drop("status");
  if (location && has(fm, "workspace") && fm.workspace === location) drop("workspace");
  migrateTags(fm, changes, final);
  return { frontmatter: fm, changes: [...new Set(changes)], kept: [...new Set(kept)] };
}

function validDate(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
function dateValue(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const utc = value.getUTCHours() === 0 && value.getUTCMinutes() === 0 && value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0;
    const y = utc ? value.getUTCFullYear() : value.getFullYear(), mo = (utc ? value.getUTCMonth() : value.getMonth()) + 1, d = utc ? value.getUTCDate() : value.getDate();
    return `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  if (typeof value !== "string") return undefined;
  const text = value.trim(), slashed = /^(\d{4})[/.](\d{2})[/.](\d{2})$/.exec(text);
  const date = slashed ? `${slashed[1]}-${slashed[2]}-${slashed[3]}` : /^\d{4}-\d{2}-\d{2}(?:[T ]|$)/.test(text) ? text.slice(0, 10) : "";
  return validDate(date) ? date : undefined;
}
function canonicalValue(key, value) {
  if (value === null || value === undefined || value === "") return SET_KEY_SET.has(key) ? [] : null;
  if (DATE_KEYS.has(key)) return dateValue(value);
  if (LOGIN_LISTS.has(key)) {
    const items = typeof value === "string" ? value.split(/[\s,]+/).filter(Boolean) : listOf(value);
    const ids = items.map(item => (key === "orbit_notify_senders" && typeof item === "string" && item.trim().replace(/^@/, "").toLowerCase() === "all") ? "all" : key === "Author" ? login(item) : person(item));
    return ids.every(Boolean) ? [...new Set(ids)] : undefined;
  }
  if (SET_KEY_SET.has(key)) {
    const items = key === "tags" && typeof value === "string" ? value.split(/[\s,]+/).filter(Boolean) : listOf(value);
    if (items.some(i => typeof i !== "string" || !i.trim())) return undefined;
    if (key === "Types") { const ts = items.map(pageType); return ts.every(Boolean) ? [...new Set(ts)].sort((a, b) => PAGE_TYPES.indexOf(a) - PAGE_TYPES.indexOf(b)) : undefined; }
    if (key === "Agent") { const ls = [...new Set(items.map(agentLabel).filter(Boolean))]; return ls.filter(l => l.includes(" · ") || !ls.some(o => o.startsWith(`${l} · `))); }
    if (key !== "tags") return items;
    const tags = items.map(i => i.trim().replace(/^#/, ""));
    return tags.every(Boolean) ? tags : undefined;
  }
  if (LOGIN_VALUES.has(key)) return typeof value === "string" ? person(value) || undefined : undefined;
  if (NUMBER_KEYS.has(key)) { const n = typeof value === "string" && /^-?\d+$/.test(value.trim()) ? Number(value.trim()) : value; return Number.isSafeInteger(n) ? n : undefined; }
  if (BOOLEAN_KEYS.has(key)) return value === true || value === "true" ? true : value === false || value === "false" ? false : undefined;
  return typeof value === "string" && !/[\x00-\x1f]/.test(value) ? value : undefined;
}
function samePropVal(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  return false;
}
function normalizeValues(frontmatter = {}, { kind = kindOf(frontmatter) } = {}) {
  const fm = { ...frontmatter }, changes = [], kept = [], required = new Set(KINDS[kind]?.required || []);
  for (const key of Object.keys(fm)) {
    if (!ORDER_SET.has(key)) continue;
    const next = canonicalValue(key, fm[key]);
    if (next === undefined) { kept.push(key); continue; }
    if ((next === null || (Array.isArray(next) && !next.length)) && !required.has(key)) { delete fm[key]; changes.push({ key, what: "removed" }); continue; }
    if (next === null) { kept.push(key); continue; }
    if (!samePropVal(next, fm[key])) { fm[key] = next; changes.push({ key, what: "value" }); }
  }
  return { frontmatter: fm, changes, kept };
}

function frontMatterScan(text) {
  if (typeof text !== "string") return { block: null, overLimit: false };
  const bom = text.charCodeAt(0) === 0xFEFF ? 1 : 0;
  if (text.charCodeAt(bom) !== 45 || text.charCodeAt(bom + 1) !== 45 || text.charCodeAt(bom + 2) !== 45) return { block: null, overLimit: false };
  const c3 = text.charCodeAt(bom + 3);
  let eol, start;
  if (c3 === 10) { eol = "\n"; start = bom + 4; }
  else if (c3 === 13 && text.charCodeAt(bom + 4) === 10) { eol = "\r\n"; start = bom + 5; }
  else return { block: null, overLimit: false };
  const lines = [];
  for (let at = start, count = 0; count <= MAX_LINES; count++) {
    let end = text.indexOf("\n", at);
    const last = end < 0;
    if (last) end = text.length;
    const lineEnd = end > at && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
    if (lineEnd - at === 3) {
      const c0 = text.charCodeAt(at);
      if ((c0 === 45 && text.charCodeAt(at + 1) === 45 && text.charCodeAt(at + 2) === 45)
        || (c0 === 46 && text.charCodeAt(at + 1) === 46 && text.charCodeAt(at + 2) === 46)) {
        return { block: { bom: Boolean(bom), eol, to: at + 3, lines }, overLimit: false };
      }
    }
    if (last) return { block: null, overLimit: false };
    lines.push(text.slice(at, lineEnd));
    at = end + 1;
  }
  return { block: null, overLimit: true };
}
const span = text => frontMatterScan(text).block;
const lineEnd = (text, block = span(text)) => block?.eol || (text.includes("\r\n") ? "\r\n" : "\n");

const NULL = /^(?:~|null|Null|NULL)$/, BOOL = /^(?:true|True|TRUE|false|False|FALSE)$/;
const INT = /^[-+]?[0-9]+$/, OCT = /^0o[0-7]+$/, HEX = /^0x[0-9a-fA-F]+$/;
const FLOAT = /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/, SPECIAL = /^(?:[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
const resolves = t => NULL.test(t) || BOOL.test(t) || INT.test(t) || OCT.test(t) || HEX.test(t) || FLOAT.test(t) || SPECIAL.test(t);
const DOUBLE_QUOTED = /^"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"$/;

function plainValue(t) {
  if (t === "" || NULL.test(t)) return null;
  if (BOOL.test(t)) return /^t/i.test(t);
  if (INT.test(t) || FLOAT.test(t)) return Number(t);
  if (OCT.test(t)) return parseInt(t.slice(2), 8);
  if (HEX.test(t)) return parseInt(t.slice(2), 16);
  if (SPECIAL.test(t)) return /nan/i.test(t) ? NaN : t.startsWith("-") ? -Infinity : Infinity;
  return t;
}

function scalarOf(text, flow = false) {
  if (text.startsWith('"')) {
    let end = 1;
    while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
    if (end >= text.length) return null;
    const raw = text.slice(0, end + 1);
    if (!DOUBLE_QUOTED.test(raw)) return null;
    try { return { value: JSON.parse(raw), rest: text.slice(end + 1) }; } catch { return null; }
  }
  if (text.startsWith("'")) {
    let decoded = "", end = -1;
    for (let i = 1; i < text.length; i++) {
      if (text[i] === "'") { if (text[i + 1] === "'") { decoded += "'"; i++; continue; } end = i; break; }
      decoded += text[i];
    }
    return end >= 0 ? { value: decoded, rest: text.slice(end + 1) } : null;
  }
  if (/^[[\]{}&*!|>%@`]/.test(text)) return null;
  const end = flow ? text.search(/[,\]]/) : -1, body = end < 0 ? text : text.slice(0, end);
  const comment = body.search(/(?:^|[ \t])#/), plain = (comment < 0 ? body : body.slice(0, comment)).trim();
  if (/:(?:[ \t]|$)/.test(plain)) return null;
  return { value: plainValue(plain), rest: (comment < 0 ? "" : body.slice(comment)) + (end < 0 ? "" : text.slice(end)) };
}
const commentOnly = rest => /^[ \t]*#/.test(rest);
const finishValue = (rest, value) => (commentOnly(rest) ? { comment: true, value } : rest.trim() ? {} : { value });
function readValue(inline, more) {
  const text = inline.trim();
  if (!text) {
    if (!more.length) return { value: null };
    const items = [], noted = {};
    for (const line of more) {
      const m = /^[ \t]*-(?:[ \t]+(.*))?$/.exec(line), item = m && (m[1] === undefined ? { value: null, rest: "" } : scalarOf(m[1]));
      const checked = item ? finishValue(item.rest, item.value) : {};
      if (checked.comment) noted.comment = true;
      if (!has(checked, "value")) return noted;
      items.push(item.value);
    }
    return { ...noted, value: items };
  }
  if (more.length) return commentOnly(text) ? { comment: true } : {};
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
    return finishValue(rest, items);
  }
  const item = scalarOf(text);
  return item ? finishValue(item.rest, item.value) : {};
}

function cloneParsed(cached) {
  const fm = {};
  for (const k of Object.keys(cached.frontmatter)) { const v = cached.frontmatter[k]; fm[k] = Array.isArray(v) ? v.slice() : v; }
  return {
    span: { bom: cached.span.bom, eol: cached.span.eol, to: cached.span.to, lines: cached.span.lines.slice() },
    entries: cached.entries.map(e => ({ key: e.key, lines: e.lines.slice(), known: e.known })),
    frontmatter: fm, refused: cached.refused,
  };
}

function parse(text) {
  if (typeof text !== "string") return { span: null, entries: [], frontmatter: {}, refused: "" };
  const bom = text.charCodeAt(0) === 0xFEFF ? 1 : 0;
  if (text.charCodeAt(bom) !== 45 || text.charCodeAt(bom + 1) !== 45 || text.charCodeAt(bom + 2) !== 45) return { span: null, entries: [], frontmatter: {}, refused: "" };
  const scanned = frontMatterScan(text), block = scanned.block, result = { span: block, entries: [], frontmatter: {}, refused: scanned.overLimit ? "long" : "" };
  if (!block) return result;
  const fmSlice = block.to <= 8192 ? text.slice(0, block.to) : "";
  if (fmSlice) {
    const cached = PARSE_LRU.get(fmSlice);
    if (cached) { PARSE_LRU.delete(fmSlice); PARSE_LRU.set(fmSlice, cached); return cloneParsed(cached); }
  }
  const finish = () => {
    if (fmSlice) {
      PARSE_LRU.set(fmSlice, cloneParsed(result));
      parseLruChars += fmSlice.length;
      for (const oldest of PARSE_LRU.keys()) {
        if (PARSE_LRU.size <= PARSE_LRU_MAX && parseLruChars <= PARSE_LRU_MAX_CHARS) break;
        PARSE_LRU.delete(oldest);
        parseLruChars -= oldest.length;
      }
    }
    return result;
  };
  let blank = [];
  for (const line of block.lines) {
    if (!line.trim()) { blank.push(line); continue; }
    const entry = result.entries.at(-1);
    if (/^[ \t]/.test(line) || /^-(?:[ \t]|$)/.test(line)) {
      if (!entry) { result.refused = "syntax"; return finish(); }
      entry.lines.push(...blank, line);
      blank = [];
      continue;
    }
    blank = [];
    if (line.startsWith("#")) { result.refused = "comment"; return finish(); }
    if (!line || /\s/.test(line[0]) || BAD_KEY_START.has(line[0])) { result.refused = "syntax"; return finish(); }
    const colon = line.indexOf(":");
    if (colon <= 0) { result.refused = "syntax"; return finish(); }
    const key = line.slice(0, colon).replace(/[ \t]+$/, "");
    if (!key) { result.refused = "syntax"; return finish(); }
    const afterColon = line.slice(colon + 1);
    let inline = "";
    if (afterColon.length > 0) {
      if (afterColon[0] !== " " && afterColon[0] !== "\t") { result.refused = "syntax"; return finish(); }
      let pos = 1;
      while (pos < afterColon.length && (afterColon[pos] === " " || afterColon[pos] === "\t")) pos++;
      inline = afterColon.slice(pos);
    }
    result.entries.push({ key, inline, lines: [line], known: false });
  }
  const seen = new Set();
  for (const entry of result.entries) {
    if (seen.has(entry.key)) { result.refused = "duplicate"; return finish(); }
    seen.add(entry.key);
    const read = readValue(entry.inline, entry.lines.slice(1).filter(l => l.trim()));
    delete entry.inline;
    if (read.comment && (ORDER_SET.has(entry.key) || LEGACY_KEY_SET.has(entry.key))) { result.refused = "comment"; return finish(); }
    entry.known = has(read, "value") && !read.comment;
    if (entry.known) result.frontmatter[entry.key] = read.value;
  }
  return finish();
}

function scalarText(value) {
  if (value === null) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = String(value);
  const plain = text !== "" && !/[\r\n\x00-\x1f]/.test(text) && !resolves(text)
    && !/^[\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|:[ \t]|[ \t]#|[\t :]$/.test(text);
  if (plain) return text;
  return text.includes('"') && !text.includes("'") && !/[\r\n\x00-\x1f]/.test(text) ? `'${text}'` : JSON.stringify(text);
}
function entryLines(key, value) {
  if (value instanceof Date) value = dateValue(value);
  if (Array.isArray(value)) return value.length ? [`${key}:`, ...value.map(i => `  - ${scalarText(i)}`)] : [`${key}: []`];
  if (value !== null && typeof value === "object") throw new Error(`The property ${key} holds a nested value.`);
  const text = scalarText(value);
  return [text ? `${key}: ${text}` : `${key}:`];
}
const serialize = (fm = {}) => `---\n${Object.entries(ordered(fm)).flatMap(([k, v]) => entryLines(k, v)).map(l => `${l}\n`).join("")}---\n`;

const REFUSALS = Object.freeze({
  duplicate: "a property appears twice", comment: "a comment among the properties", syntax: "a line that is not a property",
  value: "a value Orbit cannot read", drawing: "a drawing keeps its own properties", long: "properties too long to read",
});
const drawing = (p, keys) => /\.excalidraw\.md$/i.test(p || "") || keys.includes("excalidraw-plugin");
const patchable = k => ORDER_SET.has(k) || COMPAT_PATCH_KEYS.has(k);

function plan(text, { section = null, location = null, path = "", patch = null, fill = false, final = false, allowLegacyWrite = true } = {}) {
  const source = typeof text === "string" ? text : "", read = parse(source), block = read.span;
  const result = { path, kind: null, changed: false, text: source, to: 0, insert: "", frontmatter: read.frontmatter, changes: [], missing: [], kept: [], refused: read.refused };
  if (read.refused) return result;
  const keys = read.entries.map(e => e.key);
  if (drawing(path, keys)) { result.refused = "drawing"; return result; }
  const unread = new Set(read.entries.filter(e => !e.known).map(e => e.key));
  if (patch && Object.keys(patch).some(k => unread.has(k))) { result.refused = "value"; return result; }
  const migrated = migrate(read.frontmatter, { kind: kindOf(read.frontmatter, { section, path }), location, final });
  const fm = migrated.frontmatter, changes = migrated.changes.map(key => ({ key, what: "legacy" }));
  for (const key of Object.keys(patch || {})) {
    if (!patchable(key)) throw new Error(`Only standard properties can be patched: ${key}`);
    if (!allowLegacyWrite && patch[key] !== undefined && FORBIDDEN_WRITE_SET.has(key)) throw new Error(`Property ${key} belongs in the Orbit store, not in page frontmatter.`);
    const before = JSON.stringify(fm[key]);
    if (patch[key] === undefined) delete fm[key];
    else fm[key] = patch[key];
    if (JSON.stringify(fm[key]) !== before && !changes.some(i => i.key === key)) changes.push({ key, what: "patch" });
  }
  const kind = kindOf(fm, { section, path });
  if (fill && !has(fm, "updated") && dateValue(fm.added)) { fm.updated = dateValue(fm.added); changes.push({ key: "updated", what: "fill" }); }
  const values = normalizeValues(fm, { kind }), next = values.frontmatter, kept = new Set(values.kept);
  for (const c of values.changes) if (!changes.some(i => i.key === c.key)) changes.push(c);
  const original = new Map(read.entries.map(e => [e.key, e])), patchedKeys = new Set(changes.filter(i => i.what === "patch").map(i => i.key));
  const names = Object.keys(ordered(Object.fromEntries([...Object.keys(next), ...[...unread].filter(k => !has(next, k))].map(k => [k, true]))));
  const lines = [];
  for (const key of names) {
    const entry = original.get(key), keptAsRead = kept.has(key) && JSON.stringify(next[key]) === JSON.stringify(read.frontmatter[key]);
    const own = Boolean(entry) && !patchedKeys.has(key) && (!ORDER_SET.has(key) || unread.has(key) || keptAsRead);
    const written = own ? entry.lines : entryLines(key, next[key]);
    if (entry && !own && !changes.some(i => i.key === key) && written.join("\n") !== entry.lines.join("\n")) changes.push({ key, what: "format" });
    if (ORDER_SET.has(key) && (kept.has(key) || unread.has(key))) result.kept.push(key);
    lines.push(...written);
  }
  if (keys.filter(k => names.includes(k)).join("\n") !== names.filter(k => keys.includes(k)).join("\n")) changes.push({ key: null, what: "order" });
  const bom = source.startsWith("\uFEFF");
  if (bom) changes.push({ key: null, what: "bom" });
  if (block && block.lines.length !== read.entries.reduce((s, e) => s + e.lines.length, 0)) changes.push({ key: null, what: "blank" });
  Object.assign(result, { kind, frontmatter: next, missing: missing(next, kind) });
  if (!block && !lines.length) return result;
  const eol = lineEnd(source, block);
  result.to = block ? block.to : Number(bom);
  result.insert = `---${eol}${lines.map(l => `${l}${eol}`).join("")}---${block ? "" : eol}`;
  result.text = result.insert + source.slice(result.to);
  result.changed = result.text !== source;
  result.changes = result.changed ? changes : [];
  return result;
}

module.exports = {
  ORDER, TYPES, SET_KEYS, LATEST_KEYS, KINDS, LEGACY_KEYS, REVIEW_KEYS, AGENT_ID, PAGE_TYPES,
  rank, ordered, reorder, kindOf, migrate, missing, login, person, boardKindOf, agentLabel, pageType, pageProperties,
  normalizeValues, span, lineEnd, parse, readValue, serialize, plan, REFUSALS,
};
