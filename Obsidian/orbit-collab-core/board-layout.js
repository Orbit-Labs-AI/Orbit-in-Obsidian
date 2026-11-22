"use strict";
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const AT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const MAX_COORDINATE = 1e7, MAX_NODES = 10000, MAX_SKEW_MS = 24 * 60 * 60 * 1000;
const DEVICE_FILE = /^([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)--([0-9a-f-]{36})\.jsonl$/;

function node(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { id, x, y, at } = value;
  if (typeof id !== "string" || !ID.test(id) || typeof at !== "string" || !AT.test(at) || !Number.isFinite(Date.parse(at))) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE) return null;
  return { id, x, y, at };
}
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function newer(next, current, { now, maxFutureMs = MAX_SKEW_MS } = {}) {
  if (!current) return true;
  const a = Date.parse(next.at), b = Date.parse(current.at);
  if (Number.isFinite(now)) {
    const aFuture = a > now + maxFutureMs, bFuture = b > now + maxFutureMs;
    if (aFuture !== bFuture) return !aFuture;
  }
  return a !== b ? a > b : compare(JSON.stringify([next.x, next.y]), JSON.stringify([current.x, current.y])) > 0;
}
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
function serialize(nodes) {
  return fold([nodes]).map(entry => `${JSON.stringify({ id: entry.id, x: entry.x, y: entry.y, at: entry.at })}\n`).join("");
}
function fold(lists, options = {}) {
  const found = new Map();
  for (const list of lists || []) for (const value of Array.isArray(list) ? list : []) {
    const entry = node(value);
    if (entry && newer(entry, found.get(entry.id), options)) found.set(entry.id, entry);
  }
  return [...found.values()].sort((a, b) => compare(a.id, b.id));
}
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
function merge(own, nodes, exists = () => true, { peers = [], maxSkewMs = MAX_SKEW_MS } = {}) {
  const adjusted = peers && peers.length ? advanceClockSkew(own, nodes, peers, { maxSkewMs }) : advanceClockSkew(own, nodes, [], { maxSkewMs });
  let kept = fold([own, adjusted]).filter(entry => exists(entry.id));
  if (kept.length > MAX_NODES) kept = kept.sort((a, b) => compare(b.at, a.at)).slice(0, MAX_NODES).sort((a, b) => compare(a.id, b.id));
  return kept;
}
function fileName(login, device) { return `${login}--${device}.jsonl`; }
function fileOwner(name) { const match = DEVICE_FILE.exec(String(name || "")); return match ? { login: match[1], device: match[2] } : null; }

module.exports = { MAX_NODES, MAX_SKEW_MS, node, parse, serialize, fold, advanceClockSkew, merge, fileName, fileOwner };
