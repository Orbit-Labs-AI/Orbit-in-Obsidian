"use strict";
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const AT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const MAX_COORDINATE = 1e7, MAX_NODES = 10000;
const STATE_NAME = "whiteboard", STATE_EXTENSION = "jsonl";

function node(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { id, x, y, at } = value;
  if (typeof id !== "string" || !ID.test(id) || typeof at !== "string" || !AT.test(at) || !Number.isFinite(Date.parse(at))) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE) return null;
  return { id, x, y, at };
}
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function newer(next, current) {
  if (!current) return true;
  const a = Date.parse(next.at), b = Date.parse(current.at);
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
function fold(lists) {
  const found = new Map();
  for (const list of lists || []) for (const value of Array.isArray(list) ? list : []) {
    const entry = node(value);
    if (entry && newer(entry, found.get(entry.id))) found.set(entry.id, entry);
  }
  return [...found.values()].sort((a, b) => compare(a.id, b.id));
}
function merge(own, nodes, exists = () => true) {
  let kept = fold([own, nodes]).filter(entry => exists(entry.id));
  if (kept.length > MAX_NODES) kept = kept.sort((a, b) => compare(b.at, a.at)).slice(0, MAX_NODES).sort((a, b) => compare(a.id, b.id));
  return kept;
}
module.exports = { MAX_NODES, STATE_NAME, STATE_EXTENSION, node, parse, serialize, fold, merge };
