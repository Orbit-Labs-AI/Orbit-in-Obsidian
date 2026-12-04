"use strict";

const { normalizeAgent, authorsOf, agentAuthored } = require("./agent-identity");
const { excerpt } = require("./comment-origin");
const { lineAt } = require("./comment-anchor");
const { parseStructure, blockAt, headingsAt } = require("./structure");

const THREAD_PAGE_MAX = 100, THREAD_PAGE_DEFAULT = 50;
const STATES = Object.freeze(["open", "resolved", "all"]), WRITERS = Object.freeze(["agent", "human", "any"]), DOCUMENTS = Object.freeze(["live", "archived", "deleted", "any"]);
const FILTER_KEYS = Object.freeze(["path", "state", "author", "writer", "since", "limit", "cursor", "document"]);
const LOGIN = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const conflicted = r => Object.keys(r?.conflicts || {}).length > 0;
const coded = (msg, code) => Object.assign(new Error(msg), { code });
const genesisOf = r => { const h = Array.isArray(r?.history) ? r.history : []; return h.find(e => !e?.parents?.length) || h[0] || null; };
const agentOf = v => { const a = v?.agent ? normalizeAgent(v.agent) : null; return a ? { harness: a.harness, model: a.model } : null; };

function originModel(record, genesis) {
  const o = record.values.origin, at = genesis?.at || null;
  if (o) {
    const placed = o.state !== "document";
    return {
      at, recorded: true, version: { hash: o.version.hash, blob: o.version.blob }, state: o.state, quote: o.quote, length: o.length,
      startLine: placed ? o.line + 1 : null, endLine: o.state === "range" ? o.endLine + 1 : placed ? o.line + 1 : null,
      headings: [...o.headings], block: o.block === "document" ? null : o.block,
    };
  }
  const a = record.values.parentId ? null : record.values.anchor;
  if (!a) return { at, recorded: false, version: null, state: null, quote: "", length: 0, startLine: null, endLine: null, headings: [], block: null };
  return {
    at, recorded: false, version: { hash: a.documentHash, blob: null }, state: a.kind === "range" ? "range" : "document",
    quote: excerpt(a.quote, 0, a.quote.length), length: a.quote.length, startLine: null, endLine: null, headings: [], block: null,
  };
}

function changesOf(record) {
  const out = [];
  for (const e of record.history || []) {
    if (!e?.parents?.length) continue;
    const p = e.patch || {}, authors = [...authorsOf(p.authors, e.actor)], agent = p.authors ? agentOf(p) : null;
    const add = to => out.push({ at: e.at, by: authors[authors.length - 1] || e.actor, authors, to, agent });
    if (Object.hasOwn(p, "resolved")) add(p.resolved ? "resolved" : "open");
    if (Object.hasOwn(p, "deleted")) add(p.deleted ? "deleted" : "restored");
    if (Object.hasOwn(p, "text")) add("edited");
    if (Object.hasOwn(p, "anchor")) add("reanchored");
  }
  return out;
}

function commentModel(record, depth, { reactionsOf }) {
  const genesis = genesisOf(record), edits = (record.history || []).filter(e => e?.parents?.length && Object.hasOwn(e.patch || {}, "text")), rx = reactionsOf(record.id) || {};
  return {
    id: record.id, parentId: record.values.parentId || null, depth, author: record.values.owner,
    authors: [...authorsOf(record.values.authors, record.values.owner)], agent: record.values.authors ? agentOf(record.values) : null,
    createdAt: genesis?.at || null, editedAt: edits.length ? edits[edits.length - 1].at : null,
    body: record.values.deleted || conflicted(record) ? "" : String(record.values.text || ""), deleted: Boolean(record.values.deleted), conflicted: conflicted(record),
    heads: [...(record.heads || [])], reactions: { like: rx.like || 0, dislike: rx.dislike || 0 }, origin: originModel(record, genesis), changes: changesOf(record),
  };
}

function heldComment(record, depth) {
  const e = record.held, actor = e.actor || "";
  return {
    id: record.id, parentId: record.values.parentId || null, depth, author: actor || null, authors: actor ? [actor] : [],
    agent: null, createdAt: e.at || null, editedAt: null, body: "", deleted: false, conflicted: false, heads: [],
    reactions: { like: 0, dislike: 0 }, origin: null, changes: [],
    held: { state: e.hold === "newer" ? "newer" : "repair", reason: String(e.reason || "") },
  };
}

function orderedReplies(rootId, replies) {
  const kids = new Map(), ids = new Set(replies.map(r => r.id)), atOf = r => String(genesisOf(r)?.at || "");
  for (const r of replies) { const p = ids.has(r.values.parentId) ? r.values.parentId : rootId; (kids.get(p) || kids.set(p, []).get(p)).push(r); }
  for (const list of kids.values()) list.sort((a, b) => atOf(a).localeCompare(atOf(b)) || a.id.localeCompare(b.id));
  const out = [], seen = new Set();
  const visit = (id, d) => { for (const c of kids.get(id) || []) { if (seen.has(c.id)) continue; seen.add(c.id); out.push([c, d]); visit(c.id, d + 1); } };
  visit(rootId, 1);
  return out;
}

function anchorModel(root, loc, text, mode, key) {
  const a = root.values.anchor, whole = !a || a.kind !== "range", status = whole ? "document" : loc?.status || "pending", att = !whole && status === "attached", str = typeof text === "string";
  const st = att && str ? parseStructure(text, key) : null, block = st ? blockAt(st, loc.from) : null;
  const fb = !whole && !att && loc?.fallback && str ? { level: loc.fallback.level, startLine: loc.fallback.line + 1, endLine: lineAt(text, Math.min(loc.fallback.to, text.length)) + 1 } : null;
  return {
    mode: whole ? "document" : mode, status: att && loc.exact === false ? "moved" : status, detached: !whole && !att,
    block: block ? block.kind : null, headings: st ? headingsAt(st, loc.from) : [],
    startLine: att ? loc.line + 1 : null, endLine: att && str ? lineAt(text, Math.min(Math.max(loc.from, loc.to - 1), text.length)) + 1 : null,
    from: att ? loc.from : null, to: att ? loc.to : null, quote: att && str && loc.to > loc.from ? excerpt(text, loc.from, loc.to) : "",
    length: att ? loc.to - loc.from : 0, original: whole ? "" : excerpt(a.quote, 0, a.quote.length),
    lastLine: !whole && !att && Number.isInteger(loc?.lastLine) ? loc.lastLine + 1 : null, fallback: fb, follow: !whole && loc?.follow ? loc.follow : null,
  };
}

function threadModel(root, replies, { path, location, text, textKey = "", mode = "text", reactionsOf = () => null, document = null, held = [] }) {
  const opts = { reactionsOf }, known = new Set(replies.map(r => r.id));
  const stubs = (held || []).filter(e => !known.has(e.id)).map(e => ({ id: e.id, values: { parentId: e.parentId || "", owner: e.actor || "" }, history: [{ at: e.at || "" }], held: e }));
  const comments = [commentModel(root, 0, opts), ...orderedReplies(root.id, [...replies, ...stubs]).map(([r, d]) => r.held ? heldComment(r, d) : commentModel(r, d, opts))];
  const times = [root, ...replies].flatMap(r => (r.history || []).map(e => String(e?.at || ""))).filter(Boolean).sort();
  const doc = document
    ? { state: document.state, path: document.path || path, at: document.at || null, by: document.by || null, kept: Boolean(document.kept) }
    : { state: "unknown", path, at: null, by: null, kept: false };
  return {
    id: root.id, path, state: root.values.resolved ? "resolved" : "open", deleted: Boolean(root.values.deleted), conflicted: conflicted(root),
    heads: [...(root.heads || [])], createdAt: comments[0].createdAt, lastActivity: times.length ? times[times.length - 1] : comments[0].createdAt,
    anchor: anchorModel(root, location, text, mode, textKey), comments, document: doc,
  };
}

function threadFilter(filters = {}) {
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) throw coded("Give the filters as an object.", "INVALID_ARGUMENT");
  if (Object.keys(filters).some(k => !FILTER_KEYS.includes(k) && k !== "operation")) throw coded(`comment.threads takes ${FILTER_KEYS.join(", ")}.`, "INVALID_ARGUMENT");
  const spec = { path: "", state: "all", author: "", writer: "any", since: "", limit: THREAD_PAGE_DEFAULT, cursor: null, document: "live" };
  const check = (cond, msg) => { if (!cond) throw coded(msg, "INVALID_ARGUMENT"); };
  if (filters.path !== undefined) { check(typeof filters.path === "string" && filters.path && filters.path.length <= 1024, "path names one document of the vault."); spec.path = filters.path; }
  if (filters.state !== undefined) { check(STATES.includes(filters.state), "state is open, resolved or all."); spec.state = filters.state; }
  if (filters.author !== undefined) { check(typeof filters.author === "string" && LOGIN.test(filters.author), "author is a member's login."); spec.author = filters.author; }
  if (filters.document !== undefined) { check(DOCUMENTS.includes(filters.document), "document is live, archived, deleted or any."); spec.document = filters.document; }
  if (filters.writer !== undefined) { check(WRITERS.includes(filters.writer), "writer is agent, human or any."); spec.writer = filters.writer; }
  if (filters.since !== undefined) { check(typeof filters.since === "string" && Number.isFinite(Date.parse(filters.since)), "since is an ISO time."); spec.since = new Date(Date.parse(filters.since)).toISOString(); }
  if (filters.limit !== undefined) { check(Number.isInteger(filters.limit) && filters.limit >= 1 && filters.limit <= THREAD_PAGE_MAX, `limit is 1 to ${THREAD_PAGE_MAX}.`); spec.limit = filters.limit; }
  if (filters.cursor !== undefined && filters.cursor !== null) {
    const m = typeof filters.cursor === "string" ? /^(.+)\|([^|]+)$/.exec(filters.cursor) : null;
    check(Boolean(m), "cursor is the next value of the previous page.");
    spec.cursor = { at: m[1], id: m[2] };
  }
  return spec;
}

function threadMatches(thread, spec) {
  const page = thread.document?.state || "unknown";
  if ((spec.document || "live") === "live" && !["live", "restored", "unknown"].includes(page) && !thread.document?.kept) return false;
  if ((spec.document === "archived" || spec.document === "deleted") && page !== spec.document) return false;
  if (spec.state !== "all" && thread.state !== spec.state) return false;
  if (spec.author && !thread.comments.some(c => c.authors.includes(spec.author))) return false;
  if (spec.writer === "agent" && !thread.comments.some(c => agentAuthored(c.authors))) return false;
  if (spec.writer === "human" && !thread.comments.some(c => !agentAuthored(c.authors))) return false;
  return !spec.since || String(thread.lastActivity || "") >= spec.since;
}

const byActivity = (a, b) => String(b.lastActivity).localeCompare(String(a.lastActivity)) || a.id.localeCompare(b.id);
const afterCursor = (t, c) => !c || String(t.lastActivity) < c.at || (String(t.lastActivity) === c.at && t.id > c.id);
const cursorOf = t => `${t.lastActivity}|${t.id}`;

module.exports = { THREAD_PAGE_MAX, THREAD_PAGE_DEFAULT, threadModel, threadFilter, threadMatches, byActivity, afterCursor, cursorOf, genesisOf, orderedReplies };
