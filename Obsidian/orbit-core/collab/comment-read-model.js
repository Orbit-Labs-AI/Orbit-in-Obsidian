"use strict";

const { normalizeAgent, authorsOf, agentAuthored } = require("./agent-identity");
const { excerpt } = require("./comment-origin");
const { lineAt } = require("./comment-anchor");
const { parseStructure, blockAt, headingsAt } = require("./structure");

const THREAD_PAGE_MAX = 100, THREAD_PAGE_DEFAULT = 50;
const STATES = Object.freeze(["open", "resolved", "all"]);
const WRITERS = Object.freeze(["agent", "human", "any"]);
const DOCUMENTS = Object.freeze(["live", "archived", "deleted", "any"]);
const FILTER_KEYS = Object.freeze(["path", "state", "author", "writer", "since", "limit", "cursor", "document"]);
const LOGIN = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;

const conflicted = record => Object.keys(record?.conflicts || {}).length > 0;
const coded = (message, code) => Object.assign(new Error(message), { code });

function genesisOf(record) {
  const history = Array.isArray(record?.history) ? record.history : [];
  return history.find(event => !event?.parents?.length) || history[0] || null;
}

function agentOf(value) {
  const agent = value?.agent ? normalizeAgent(value.agent) : null;
  return agent ? { harness: agent.harness, model: agent.model } : null;
}

function originModel(record, genesis) {
  const origin = record.values.origin;
  if (origin) {
    const placed = origin.state !== "document";
    return { at: genesis?.at || null, recorded: true, version: { hash: origin.version.hash, blob: origin.version.blob }, state: origin.state, quote: origin.quote, length: origin.length,
      startLine: placed ? origin.line + 1 : null, endLine: origin.state === "range" ? origin.endLine + 1 : placed ? origin.line + 1 : null, headings: [...origin.headings], block: origin.block === "document" ? null : origin.block };
  }
  const anchor = record.values.parentId ? null : record.values.anchor;
  if (anchor) {
    return { at: genesis?.at || null, recorded: false, version: { hash: anchor.documentHash, blob: null }, state: anchor.kind === "range" ? "range" : "document", quote: excerpt(anchor.quote, 0, anchor.quote.length),
      length: anchor.quote.length, startLine: null, endLine: null, headings: [], block: null };
  }
  return { at: genesis?.at || null, recorded: false, version: null, state: null, quote: "", length: 0, startLine: null, endLine: null, headings: [], block: null };
}

function changesOf(record) {
  const out = [];
  for (const event of record.history || []) {
    if (!event?.parents?.length) continue;
    const patch = event.patch || {}, authors = [...authorsOf(patch.authors, event.actor)], agent = patch.authors ? agentOf(patch) : null;
    const change = to => out.push({ at: event.at, by: authors[authors.length - 1] || event.actor, authors, to, agent });
    if (Object.hasOwn(patch, "resolved")) change(patch.resolved ? "resolved" : "open");
    if (Object.hasOwn(patch, "deleted")) change(patch.deleted ? "deleted" : "restored");
    if (Object.hasOwn(patch, "text")) change("edited");
    if (Object.hasOwn(patch, "anchor")) change("reanchored");
  }
  return out;
}

function commentModel(record, depth, { reactionsOf }) {
  const genesis = genesisOf(record);
  const edits = (record.history || []).filter(event => event?.parents?.length && Object.hasOwn(event.patch || {}, "text"));
  const reactions = reactionsOf(record.id) || {};
  return {
    id: record.id, parentId: record.values.parentId || null, depth, author: record.values.owner, authors: [...authorsOf(record.values.authors, record.values.owner)], agent: record.values.authors ? agentOf(record.values) : null,
    createdAt: genesis?.at || null, editedAt: edits.length ? edits[edits.length - 1].at : null,
    body: record.values.deleted || conflicted(record) ? "" : String(record.values.text || ""), deleted: Boolean(record.values.deleted), conflicted: conflicted(record),
    heads: [...(record.heads || [])], reactions: { like: reactions.like || 0, dislike: reactions.dislike || 0 },
    origin: originModel(record, genesis), changes: changesOf(record),
  };
}

const HELD_STATES = Object.freeze({ newer: "newer" });
function heldStub(entry) {
  return { id: entry.id, values: { parentId: entry.parentId || "", owner: entry.actor || "" }, history: [{ at: entry.at || "" }], held: entry };
}
function heldComment(record, depth) {
  const entry = record.held, actor = entry.actor || "";
  return { id: record.id, parentId: record.values.parentId || null, depth, author: actor || null, authors: actor ? [actor] : [], agent: null, createdAt: entry.at || null, editedAt: null,
    body: "", deleted: false, conflicted: false, heads: [], reactions: { like: 0, dislike: 0 }, origin: null, changes: [], held: { state: HELD_STATES[entry.hold] || "repair", reason: String(entry.reason || "") } };
}

function orderedReplies(rootId, replies) {
  const children = new Map(), ids = new Set(replies.map(record => record.id));
  const createdAt = record => String(genesisOf(record)?.at || "");
  for (const record of replies) {
    const parent = ids.has(record.values.parentId) ? record.values.parentId : rootId;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(record);
  }
  for (const list of children.values()) list.sort((a, b) => createdAt(a).localeCompare(createdAt(b)) || a.id.localeCompare(b.id));
  const out = [], seen = new Set();
  const visit = (id, depth) => { for (const child of children.get(id) || []) { if (seen.has(child.id)) continue; seen.add(child.id); out.push([child, depth]); visit(child.id, depth + 1); } };
  visit(rootId, 1);
  return out;
}

function anchorModel(root, location, text, mode, key) {
  const anchor = root.values.anchor, whole = !anchor || anchor.kind !== "range";
  const status = whole ? "document" : location?.status || "pending", attached = !whole && status === "attached";
  const structure = attached && typeof text === "string" ? parseStructure(text, key) : null;
  const block = structure ? blockAt(structure, location.from) : null;
  const fallback = !whole && !attached && location?.fallback && typeof text === "string"
    ? { level: location.fallback.level, startLine: location.fallback.line + 1, endLine: lineAt(text, Math.min(location.fallback.to, text.length)) + 1 } : null;
  return {
    mode: whole ? "document" : mode,
    status: attached && location.exact === false ? "moved" : status,
    detached: !whole && !attached,
    block: block ? block.kind : null,
    headings: structure ? headingsAt(structure, location.from) : [],
    startLine: attached ? location.line + 1 : null,
    endLine: attached && typeof text === "string" ? lineAt(text, Math.min(location.to, text.length)) + 1 : null,
    from: attached ? location.from : null, to: attached ? location.to : null,
    quote: attached && typeof text === "string" && location.to > location.from ? excerpt(text, location.from, location.to) : "",
    length: attached ? location.to - location.from : 0,
    original: whole ? "" : excerpt(anchor.quote, 0, anchor.quote.length),
    lastLine: !whole && !attached && Number.isInteger(location?.lastLine) ? location.lastLine + 1 : null,
    fallback,
    follow: !whole && location?.follow ? location.follow : null,
  };
}

function threadModel(root, replies, { path, location, text, textKey = "", mode = "text", reactionsOf = () => null, document = null, held = [] }) {
  const options = { reactionsOf }, known = new Set(replies.map(record => record.id)), stubs = (held || []).filter(entry => !known.has(entry.id)).map(heldStub);
  const comments = [commentModel(root, 0, options), ...orderedReplies(root.id, [...replies, ...stubs]).map(([record, depth]) => record.held ? heldComment(record, depth) : commentModel(record, depth, options))];
  const times = [root, ...replies].flatMap(record => (record.history || []).map(event => String(event?.at || ""))).filter(Boolean).sort();
  return {
    id: root.id, path, state: root.values.resolved ? "resolved" : "open", deleted: Boolean(root.values.deleted), conflicted: conflicted(root), heads: [...(root.heads || [])],
    createdAt: comments[0].createdAt, lastActivity: times.length ? times[times.length - 1] : comments[0].createdAt,
    anchor: anchorModel(root, location, text, mode, textKey), comments,
    document: document ? { state: document.state, path: document.path || path, at: document.at || null, by: document.by || null, kept: Boolean(document.kept) } : { state: "unknown", path, at: null, by: null, kept: false },
  };
}

function threadFilter(filters = {}) {
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) throw coded("Give the filters as an object.", "INVALID_ARGUMENT");
  const unknown = Object.keys(filters).filter(key => !FILTER_KEYS.includes(key) && key !== "operation");
  if (unknown.length) throw coded(`comment.threads takes ${FILTER_KEYS.join(", ")}.`, "INVALID_ARGUMENT");
  const spec = { path: "", state: "all", author: "", writer: "any", since: "", limit: THREAD_PAGE_DEFAULT, cursor: null, document: "live" };
  if (filters.path !== undefined) { if (typeof filters.path !== "string" || !filters.path || filters.path.length > 1024) throw coded("path names one document of the vault.", "INVALID_ARGUMENT"); spec.path = filters.path; }
  if (filters.state !== undefined) { if (!STATES.includes(filters.state)) throw coded("state is open, resolved or all.", "INVALID_ARGUMENT"); spec.state = filters.state; }
  if (filters.author !== undefined) { if (typeof filters.author !== "string" || !LOGIN.test(filters.author)) throw coded("author is a member's login.", "INVALID_ARGUMENT"); spec.author = filters.author; }
  if (filters.document !== undefined) { if (!DOCUMENTS.includes(filters.document)) throw coded("document is live, archived, deleted or any.", "INVALID_ARGUMENT"); spec.document = filters.document; }
  if (filters.writer !== undefined) { if (!WRITERS.includes(filters.writer)) throw coded("writer is agent, human or any.", "INVALID_ARGUMENT"); spec.writer = filters.writer; }
  if (filters.since !== undefined) { if (typeof filters.since !== "string" || !Number.isFinite(Date.parse(filters.since))) throw coded("since is an ISO time.", "INVALID_ARGUMENT"); spec.since = new Date(Date.parse(filters.since)).toISOString(); }
  if (filters.limit !== undefined) { if (!Number.isInteger(filters.limit) || filters.limit < 1 || filters.limit > THREAD_PAGE_MAX) throw coded(`limit is 1 to ${THREAD_PAGE_MAX}.`, "INVALID_ARGUMENT"); spec.limit = filters.limit; }
  if (filters.cursor !== undefined && filters.cursor !== null) {
    const match = typeof filters.cursor === "string" ? /^(.+)\|([^|]+)$/.exec(filters.cursor) : null;
    if (!match) throw coded("cursor is the next value of the previous page.", "INVALID_ARGUMENT");
    spec.cursor = { at: match[1], id: match[2] };
  }
  return spec;
}

function threadMatches(thread, spec) {
  const page = thread.document?.state || "unknown";
  if ((spec.document || "live") === "live" && !["live", "restored", "unknown"].includes(page) && !thread.document?.kept) return false;
  if (["archived", "deleted"].includes(spec.document) && page !== spec.document) return false;
  if (spec.state !== "all" && thread.state !== spec.state) return false;
  if (spec.author && !thread.comments.some(comment => comment.authors.includes(spec.author))) return false;
  if (spec.writer === "agent" && !thread.comments.some(comment => agentAuthored(comment.authors))) return false;
  if (spec.writer === "human" && !thread.comments.some(comment => !agentAuthored(comment.authors))) return false;
  if (spec.since && String(thread.lastActivity || "") < spec.since) return false;
  return true;
}

const byActivity = (a, b) => String(b.lastActivity).localeCompare(String(a.lastActivity)) || a.id.localeCompare(b.id);
const afterCursor = (thread, cursor) => !cursor || String(thread.lastActivity) < cursor.at || (String(thread.lastActivity) === cursor.at && thread.id > cursor.id);
const cursorOf = thread => `${thread.lastActivity}|${thread.id}`;

module.exports = { THREAD_PAGE_MAX, THREAD_PAGE_DEFAULT, threadModel, threadFilter, threadMatches, byActivity, afterCursor, cursorOf, genesisOf, orderedReplies };
