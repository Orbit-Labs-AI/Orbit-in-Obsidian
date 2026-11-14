"use strict";
// Whiteboard positions (Orbit Collab 0.1.0-dev.5): where each task card sits on Board's whiteboard. Pure: text in,
// plain values out; nothing here reads the vault or imports Obsidian.
//
// Every device keeps its own file, `<store>/state/boards/default/<login>--<device>.jsonl`, and rewrites only that one,
// so two devices never write the same file. A file is JSON Lines, one line per task this device moved, sorted by task
// ID, so a rewrite changes only the lines of the tasks that moved:
//
//   {"id":"<task>","x":0,"y":0,"at":"<ISO time of the move>"}
//
// The layout everyone sees is the fold of all files: for each task the entry with the newest `at`. A line that is no
// valid entry is skipped, never repaired: the next move of that task writes a good one.
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const AT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
// A board is a drawing surface, not a number line: positions beyond this are a slip, and a file holds at most this
// many entries (the index holds at most 10,000 items).
const MAX_COORDINATE = 1e7, MAX_NODES = 10000, MAX_SKEW_MS = 24 * 60 * 60 * 1000;
const DEVICE_FILE = /^([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)--([0-9a-f-]{36})\.jsonl$/;

// One entry in its stored form, or null when `value` is none.
function node(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { id, x, y, at } = value;
  if (typeof id !== "string" || !ID.test(id) || typeof at !== "string" || !AT.test(at) || !Number.isFinite(Date.parse(at))) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE) return null;
  return { id, x, y, at };
}
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
// Whether `next` replaces `current` for the same task: the later move wins. When `now` is given, timestamps beyond
// `now + maxFutureMs` (rogue future device clocks) yield to plausible timestamps instead of freezing the card.
function newer(next, current, { now, maxFutureMs = MAX_SKEW_MS } = {}) {
  if (!current) return true;
  const a = Date.parse(next.at), b = Date.parse(current.at);
  if (Number.isFinite(now)) {
    const aFuture = a > now + maxFutureMs, bFuture = b > now + maxFutureMs;
    if (aFuture !== bFuture) return !aFuture;
  }
  return a !== b ? a > b : compare(JSON.stringify([next.x, next.y]), JSON.stringify([current.x, current.y])) > 0;
}
// The entries of one file's text; invalid lines are skipped, and of two lines for one task the newer stays.
function parse(text) {
  const found = new Map();
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    let value = null;
    try { value = JSON.parse(line); } catch { continue; }
    const entry = node(value);
    if (entry && newer(entry, found.get(entry.id))) found.set(entry.id, entry);
  }
  return [...found.values()];
}
// The file text of `nodes`: one line each, sorted by task ID, every line ending in "\n" ("" for no entries).
function serialize(nodes) {
  return fold([nodes]).map(entry => `${JSON.stringify({ id: entry.id, x: entry.x, y: entry.y, at: entry.at })}\n`).join("");
}
// The layout of several lists of entries (one per device file): for each task the newest entry, sorted by task ID.
function fold(lists, options = {}) {
  const found = new Map();
  for (const list of lists || []) for (const value of Array.isArray(list) ? list : []) {
    const entry = node(value);
    if (entry && newer(entry, found.get(entry.id), options)) found.set(entry.id, entry);
  }
  return [...found.values()].sort((a, b) => compare(a.id, b.id));
}
// Ensures intentional moves in `nodes` stay strictly newer than `own` and any plausible `peers` timestamps (within
// `maxSkewMs` ahead of each moved node's timestamp), so a slow local clock does not snap back after dragging.
function advanceClockSkew(own, nodes, peers = [], { maxSkewMs = MAX_SKEW_MS } = {}) {
  const baseline = new Map(fold([own, peers]).map(entry => [entry.id, entry]));
  return (Array.isArray(nodes) ? nodes : []).map(item => {
    const entry = node(item);
    if (!entry) return item;
    const ref = baseline.get(entry.id);
    if (!ref) return entry;
    const entryMs = Date.parse(entry.at), refMs = Date.parse(ref.at);
    if (!Number.isFinite(entryMs) || !Number.isFinite(refMs) || refMs < entryMs || refMs - entryMs > maxSkewMs) return entry;
    return { ...entry, at: new Date(refMs + 1).toISOString() };
  });
}
// This device's entries after it moved `nodes`: per task the newer of what it had and what it is given, without the
// tasks that `exists(id)` says are gone, at most MAX_NODES (the oldest moves leave first).
function merge(own, nodes, exists = () => true, { peers = [], maxSkewMs = MAX_SKEW_MS } = {}) {
  const adjusted = peers && peers.length ? advanceClockSkew(own, nodes, peers, { maxSkewMs }) : advanceClockSkew(own, nodes, [], { maxSkewMs });
  let kept = fold([own, adjusted]).filter(entry => exists(entry.id));
  if (kept.length > MAX_NODES) kept = kept.sort((a, b) => compare(b.at, a.at)).slice(0, MAX_NODES).sort((a, b) => compare(a.id, b.id));
  return kept;
}
// The name of a device's file, and its parts back from a name (null for any other file).
function fileName(login, device) { return `${login}--${device}.jsonl`; }
function fileOwner(name) { const match = DEVICE_FILE.exec(String(name || "")); return match ? { login: match[1], device: match[2] } : null; }

module.exports = { MAX_NODES, MAX_SKEW_MS, node, parse, serialize, fold, advanceClockSkew, merge, fileName, fileOwner };
