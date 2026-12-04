"use strict";

const { frameScheduler, windowTiming } = require("./frame");
const { windowHidden, windowOf } = require("./visibility");

const CHANGES_REGISTRY_KEY = Symbol.for("orbit.changes.v1");
const CHANGES_REVISION = 1;
const CHANGE_KINDS = Object.freeze(["vault.content", "vault.metadata", "store.records", "git.head", "sync.state", "sync.delivery", "identity.actor", "settings"]);
const CHANGE_BUS_FALLBACK_MS = 100;
const CHANGE_LISTENER_REPORT_INTERVAL_MS = 60000;
const LIST_FIELDS = Object.freeze({ "vault.content": ["paths"], "vault.metadata": ["paths"], "store.records": ["keys", "places"], "git.head": ["added", "modified", "deleted"] });
const PATH_FIELDS = Object.freeze({ "vault.content": ["paths"], "vault.metadata": ["paths"], "git.head": ["added", "modified", "deleted"], "sync.delivery": ["paths"] });
const HEAD_FIELD = Object.freeze({ A: "added", M: "modified", D: "deleted" });
const HEAD_AFTER = Object.freeze({ A: { A: "A", M: "A", D: null }, M: { A: "M", M: "M", D: "D" }, D: { A: "M", M: "M", D: "D" } });

const stringList = v => (Array.isArray(v) ? [...new Set(v.filter(x => typeof x === "string" && x))] : null);
const unionLists = (a, b) => (a === null || b === null ? null : [...new Set([...a, ...b])]);
const normPrefix = p => String(p).replace(/^\/+/, "").replace(/\/+$/, "");
const underPrefix = (p, pref) => pref === "" || p === pref || p.startsWith(`${pref}/`);

function normalizedDetail(kind, detail) {
  const src = detail && typeof detail === "object" ? detail : {}, out = { ...src };
  if (kind === "git.head") { out.before = typeof src.before === "string" ? src.before : ""; out.after = typeof src.after === "string" ? src.after : ""; out.own = src.own === true; }
  const lists = LIST_FIELDS[kind] || [];
  for (const f of lists) out[f] = stringList(src[f]);
  for (const [f, v] of Object.entries(out)) if (Array.isArray(v) && !lists.includes(f)) out[f] = [...new Set(v)];
  return out;
}

function mergeDetails(kind, earlier, later) {
  if (kind === "git.head") {
    const out = { ...earlier, ...later, before: earlier.before || later.before, after: later.after || earlier.after, own: earlier.own && later.own };
    if (!earlier.after || earlier.after !== later.before || !["added", "modified", "deleted"].every(f => Array.isArray(earlier[f]) && Array.isArray(later[f]))) {
      out.added = out.modified = out.deleted = null;
      return out;
    }
    const net = new Map();
    for (const [c, f] of Object.entries(HEAD_FIELD)) for (const p of earlier[f]) net.set(p, c);
    for (const [c, f] of Object.entries(HEAD_FIELD)) for (const p of later[f]) {
      const prev = net.get(p), next = prev ? HEAD_AFTER[prev][c] : c;
      if (next) net.set(p, next); else net.delete(p);
    }
    out.added = []; out.modified = []; out.deleted = [];
    for (const [p, c] of net) out[HEAD_FIELD[c]].push(p);
    return out;
  }
  const out = { ...earlier }, lists = LIST_FIELDS[kind] || [];
  for (const [f, v] of Object.entries(later)) {
    out[f] = lists.includes(f) ? unionLists(earlier[f], v) : (Array.isArray(v) && Array.isArray(earlier[f]) ? [...new Set([...earlier[f], ...v])] : v);
  }
  return out;
}

function frozenDetail(detail) {
  const copy = {};
  for (const [f, v] of Object.entries(detail)) copy[f] = Array.isArray(v) ? Object.freeze([...v]) : v;
  return Object.freeze(copy);
}

function narrowedDetail(kind, detail, prefixes) {
  const fields = PATH_FIELDS[kind];
  if (!prefixes || !fields) return detail;
  let matched = false, narrowed = null;
  for (const f of fields) {
    const list = detail[f];
    if (!Array.isArray(list)) { matched = true; continue; }
    const kept = list.filter(p => prefixes.some(pref => underPrefix(p, pref)));
    if (kept.length) matched = true;
    if (kept.length !== list.length) (narrowed ||= { ...detail })[f] = Object.freeze(kept);
  }
  return matched ? (narrowed ? Object.freeze(narrowed) : detail) : null;
}

function createChangeBus(app) {
  const timing = windowTiming(windowOf(app)), subscribers = new Set();
  let pending = new Map(), cancelFrame = null, cancelTimer = null, disposed = false;

  const cancelDispatch = () => { cancelFrame?.(); cancelTimer?.(); cancelFrame = cancelTimer = null; };

  function requestDispatch() {
    if (disposed || cancelFrame || cancelTimer) return;
    if (timing.win && !windowHidden(timing.win)) cancelFrame = frameScheduler(timing.win).write(dispatch);
    cancelTimer = timing.later(dispatch, CHANGE_BUS_FALLBACK_MS);
  }

  function publish(kind, detail) {
    if (typeof kind !== "string" || !kind) throw new TypeError("publish needs a change kind.");
    if (disposed || !subscribers.size) return;
    if (kind === "sync.delivery") {
      const paths = stringList(detail?.paths), state = typeof detail?.state === "string" ? detail.state : "";
      if (!paths?.length || !state) return;
      let bucket = pending.get("sync.delivery");
      if (!bucket) pending.set("sync.delivery", (bucket = { kind: "sync.delivery", states: new Map() }));
      for (const p of paths) { bucket.states.delete(p); bucket.states.set(p, state); }
      requestDispatch();
      return;
    }
    const norm = normalizedDetail(kind, detail);
    const key = kind === "settings" ? `settings\u0000${String(norm.plugin ?? "")}` : kind;
    const bucket = pending.get(key);
    if (bucket) bucket.detail = mergeDetails(kind, bucket.detail, norm);
    else pending.set(key, { kind, detail: norm });
    requestDispatch();
  }

  function dispatch() {
    cancelDispatch();
    if (disposed) return;
    const buckets = pending;
    pending = new Map();
    const batch = [];
    for (const b of buckets.values()) {
      if (b.kind !== "sync.delivery") { batch.push([b.kind, frozenDetail(b.detail)]); continue; }
      const byState = new Map();
      for (const [p, s] of b.states) { let l = byState.get(s); if (!l) byState.set(s, (l = [])); l.push(p); }
      for (const [s, paths] of byState) batch.push([b.kind, frozenDetail({ paths, state: s })]);
    }
    const listeners = [...subscribers];
    for (const [kind, detail] of batch) {
      for (const sub of listeners) {
        if (!sub.active || !sub.kinds.has(kind)) continue;
        const shown = narrowedDetail(kind, detail, sub.prefixes);
        if (!shown) continue;
        try { sub.listener(shown, kind); }
        catch (error) {
          const t = timing.monotonicNow();
          if (sub.reportedAt !== null && t - sub.reportedAt < CHANGE_LISTENER_REPORT_INTERVAL_MS) { sub.suppressed += 1; continue; }
          if (app && typeof app === "object") {
            try { const d = require("./diagnostics"); d.sinkOf(app).push({ plugin: "orbit", level: "error", event: "changes.listener-failed", data: { kind, suppressed: sub.suppressed, error: d.errorFields(error) } }); } catch {}
          }
          sub.reportedAt = t; sub.suppressed = 0;
        }
      }
    }
  }

  function subscribe(kinds, listener, { paths = null } = {}) {
    const names = (Array.isArray(kinds) ? kinds : [kinds]).filter(k => typeof k === "string" && k);
    if (!names.length) throw new TypeError("subscribe needs at least one change kind.");
    if (typeof listener !== "function") throw new TypeError("subscribe needs a listener function.");
    const list = paths == null ? null : (Array.isArray(paths) ? paths : [paths]).filter(p => typeof p === "string");
    const sub = { kinds: new Set(names), listener, prefixes: list ? [...new Set(list.map(normPrefix))] : null, active: true, reportedAt: null, suppressed: 0 };
    subscribers.add(sub);
    return () => {
      sub.active = false;
      subscribers.delete(sub);
      if (!subscribers.size) { cancelDispatch(); pending = new Map(); }
    };
  }

  function dispose() {
    disposed = true; cancelDispatch(); pending = new Map();
    for (const s of subscribers) s.active = false;
    subscribers.clear();
  }

  return { publish, subscribe, dispose };
}

function changeBus(app) {
  if (!app || typeof app !== "object") throw new TypeError("changeBus needs the Obsidian app.");
  const existing = app[CHANGES_REGISTRY_KEY];
  if (existing && typeof existing.publish === "function" && typeof existing.subscribe === "function") return existing;
  const bus = createChangeBus(app);
  const shared = Object.freeze({ revision: CHANGES_REVISION, kinds: CHANGE_KINDS, publish: bus.publish, subscribe: bus.subscribe });
  try { Object.defineProperty(app, CHANGES_REGISTRY_KEY, { value: shared, configurable: true, enumerable: false, writable: false }); }
  catch { app[CHANGES_REGISTRY_KEY] = shared; }
  return shared;
}

module.exports = { CHANGES_REGISTRY_KEY, CHANGES_REVISION, CHANGE_KINDS, CHANGE_BUS_FALLBACK_MS, CHANGE_LISTENER_REPORT_INTERVAL_MS, changeBus, createChangeBus };
