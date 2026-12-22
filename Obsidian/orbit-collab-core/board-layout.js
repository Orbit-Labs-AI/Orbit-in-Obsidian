"use strict";
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const MAX_COORDINATE = 1e7, MAX_NODES = 10000, MAX_SKEW_MS = 864e5;
const DEVICE_FILE = /^([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)--([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
let _docAst = null;
const cmpTime = (a, b) => (_docAst ||= require("../orbit-core/markdown/doc-ast")).compareIsoTime(a, b);

function node(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { id, x, y, at } = value;
  if (typeof id !== "string" || !ID.test(id) || typeof at !== "string" || !AT.test(at) || !Number.isFinite(Date.parse(at))) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE) return null;
  return { id, x, y, at };
}
function newer(next, current, { now, maxFutureMs = MAX_SKEW_MS } = {}) {
  if (!current) return true;
  const a = Date.parse(next.at), b = Date.parse(current.at);
  if (Number.isFinite(now)) {
    const af = a > now + maxFutureMs, bf = b > now + maxFutureMs;
    if (af !== bf) return !af;
  }
  return a !== b ? a > b : cmp(JSON.stringify([next.x, next.y]), JSON.stringify([current.x, current.y])) > 0;
}
function parse(text) {
  const found = new Map();
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    let value;
    try { value = JSON.parse(line); } catch { continue; }
    const e = node(value);
    if (e && newer(e, found.get(e.id))) found.set(e.id, e);
  }
  return [...found.values()];
}
const serialize = nodes => fold([nodes]).map(e => `${JSON.stringify({ id: e.id, x: e.x, y: e.y, at: e.at })}\n`).join("");
function fold(lists, options = {}) {
  const found = new Map();
  for (const list of lists || []) for (const v of Array.isArray(list) ? list : []) {
    const e = node(v);
    if (e && newer(e, found.get(e.id), options)) found.set(e.id, e);
  }
  return [...found.values()].sort((a, b) => cmp(a.id, b.id));
}
function samePosition(a, b) {
  return a && b ? a.x === b.x && a.y === b.y && a.at === b.at : a === b;
}
function advanceClockSkew(own, nodes, peers = [], { maxSkewMs = MAX_SKEW_MS, onConflict, now } = {}) {
  const base = new Map(fold([own, peers], { now }).map(e => [e.id, e]));
  return (Array.isArray(nodes) ? nodes : []).map(item => {
    const e = node(item);
    if (!e) return item;
    const ref = base.get(e.id) || null;
    if (item.base !== undefined && !samePosition(item.base, ref)) {
      if (!samePosition(e, ref)) onConflict?.(e.id, ref);
      return null;
    }
    if (!ref) return e;
    const em = Date.parse(e.at), rm = Date.parse(ref.at);
    if (!Number.isFinite(em) || !Number.isFinite(rm) || rm < em || rm - em > maxSkewMs) return e;
    return { ...e, at: new Date(rm + 1).toISOString() };
  });
}
function merge(own, nodes, exists = () => true, { peers = [], ...options } = {}) {
  let kept = fold([own, advanceClockSkew(own, nodes, peers, options)], options).filter(e => exists(e.id));
  if (kept.length > MAX_NODES) kept = kept.sort((a, b) => cmpTime(b.at, a.at)).slice(0, MAX_NODES).sort((a, b) => cmp(a.id, b.id));
  return kept;
}
const fileName = (login, device) => `${login}--${device}.jsonl`;
function fileOwner(name) {
  const m = DEVICE_FILE.exec(String(name || ""));
  return m ? { login: m[1].toLowerCase(), device: m[2].toLowerCase() } : null;
}

module.exports = { MAX_NODES, MAX_SKEW_MS, node, parse, serialize, fold, advanceClockSkew, merge, fileName, fileOwner };
