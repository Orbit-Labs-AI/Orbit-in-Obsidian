"use strict";

const { historySource } = require("./history-source");
const { trackAnchor } = require("./anchor-track");
const { normalized, resolveAnchor } = require("./comment-anchor");

const CACHE_MAX = 256, LAST_MAX = 600, TRAIL_MAX = 20, CHUNK = 32, SLICE_MS = 12, PAUSE_MS = 16, NOTIFY_MS = 1000, SAVE_MS = 2000;
const STORE_KEY = "orbit-comments-anchor-follow", STORE_VERSION = 1, ENTRY_MAX = 32768, ENTRIES_MAX = 4096, HITS_MAX = 2000;
const PENDING = Object.freeze({ state: "pending" });

function remember(map, key, value) {
  map.delete(key); map.set(key, value);
  while (map.size > CACHE_MAX) map.delete(map.keys().next().value);
  return value;
}

function step(item) {
  const out = { version: item.version, rule: item.rule };
  if (item.reason) out.reason = item.reason;
  if (typeof item.selection === "string") out.selection = item.selection.slice(0, LAST_MAX);
  return out;
}

function summary(result) {
  if (!result) return null;
  const last = result.last ? { text: String(result.last.text || "").slice(0, LAST_MAX), version: result.last.version || "" } : null;
  return Object.freeze({ state: result.state, rule: result.rule || "", reason: result.reason || "", widened: Boolean(result.widened), changed: Boolean(result.changed), since: result.since || "", sinceAt: result.sinceAt ?? null,
    endedAt: result.endedAt || "", last, trail: (result.trail || []).slice(-TRAIL_MAX).map(step), original: result.original ?? "" });
}

function followKey(follow) { return follow ? [follow.state, follow.rule, follow.reason || "", follow.widened ? 1 : 0, follow.changed, follow.endedAt, follow.since].join("|") : ""; }

function basisOf(root) {
  const anchor = root?.values?.anchor, origin = root?.values?.origin, range = root?.values?.range;
  if (!anchor || anchor.kind !== "range") return null;
  const placed = origin?.state === "range" && Number.isInteger(origin.from) && Number.isInteger(origin.to) && origin.to > origin.from;
  return {
    blob: typeof origin?.version?.blob === "string" ? origin.version.blob : "",
    hash: typeof origin?.version?.hash === "string" ? origin.version.hash : typeof anchor.documentHash === "string" ? anchor.documentHash : "",
    from: placed ? origin.from : anchor.from, to: placed ? origin.to : anchor.to,
    mode: range?.mode === "structure" ? "structure" : "text",
    at: Date.parse(root?.history?.[0]?.at || root?.values?.createdAt || "") || null,
    quote: typeof anchor.quote === "string" ? anchor.quote : "",
    kind: range?.structure?.kind || origin?.block || "paragraph",
  };
}

const basisKey = basis => [basis.blob, basis.hash, basis.from, basis.to, basis.mode, basis.kind, basis.quote.length, basis.quote.slice(0, 64)].join("|");

function standsIn(anchor) {
  const quote = typeof anchor?.quote === "string" ? anchor.quote : "", prefix = typeof anchor?.prefix === "string" ? anchor.prefix : "", suffix = typeof anchor?.suffix === "string" ? anchor.suffix : "";
  if (!quote) return null;
  const place = Number.isInteger(anchor.from) ? anchor.from : 0;
  return raw => {
    const text = normalized(raw);
    let best = -1, seen = 0;
    for (let at = text.indexOf(quote); at !== -1 && seen < HITS_MAX; at = text.indexOf(quote, at + 1), seen++) {
      if (text.slice(Math.max(0, at - prefix.length), at) !== prefix || text.slice(at + quote.length, at + quote.length + suffix.length) !== suffix) continue;
      if (best === -1 || Math.abs(at - place) < Math.abs(best - place)) best = at;
    }
    return best === -1 ? null : { from: best, to: best + quote.length };
  };
}

function placedIn(anchor, raw) {
  try { const found = resolveAnchor(anchor, raw, []); return found.status === "attached" && found.to > found.from && raw.slice(found.from, found.to) === anchor.quote ? { from: found.from, to: found.to } : null; }
  catch { return null; }
}

const revisionOf = source => { try { return String(source.revision?.() || ""); } catch { return ""; } };
const pause = () => new Promise(resolve => setTimeout(resolve, PAUSE_MS));
const lean = state => ({ ...state, trail: (state.trail || []).slice(-TRAIL_MAX) });

function createAnchorFollower(app, { onCaughtUp = null, perf = null, onError = null } = {}) {
  const results = new Map(), queue = new Map(), points = new Map(), walks = new Map(), tries = new Map();
  let running = null, saveTimer = null, disposed = false, notifiedAt = 0, dirty = false;
  try {
    const stored = app?.loadLocalStorage?.(STORE_KEY);
    if (stored?.v === STORE_VERSION && stored.items && typeof stored.items === "object") for (const [id, point] of Object.entries(stored.items)) if (point && typeof point.key === "string") points.set(id, point);
  } catch {}
  const save = () => {
    clearTimeout(saveTimer); saveTimer = null;
    try {
      const items = {};
      for (const [id, point] of [...points].slice(-ENTRIES_MAX)) if (JSON.stringify(point).length <= ENTRY_MAX) items[id] = point;
      app?.saveLocalStorage?.(STORE_KEY, { v: STORE_VERSION, items });
    } catch {}
  };
  const saveSoon = () => { if (!saveTimer && !disposed) saveTimer = setTimeout(save, SAVE_MS); };
  const keep = (id, point) => { points.delete(id); points.set(id, point); };
  const notify = force => {
    if (!dirty || (!force && Date.now() - notifiedAt < NOTIFY_MS)) return;
    dirty = false; notifiedAt = Date.now();
    try { onCaughtUp?.(); } catch {}
  };
  const unreadable = (id, key, revision) => { keep(id, { key, unreadable: true, revision }); saveSoon(); return true; };
  async function walk(id, { path, basis, key, anchor }) {
    const source = historySource(app);
    if (!source) return false;
    const revision = revisionOf(source), probe = { blob: basis.blob, hash: basis.hash, at: basis.at, quote: basis.quote, locate: standsIn(anchor) };
    let point = points.get(id);
    if (point && (point.key !== key || point.unreadable)) point = null;
    for (;;) {
      if (disposed) return false;
      const started = Date.now();
      let history = await Promise.resolve().then(() => source.versions(path, probe, { base: point?.base || "", after: point?.version || "", limit: CHUNK })).catch(error => { try { onError?.(error, { path }); } catch {} return null; });
      if (disposed) return false;
      if (!history) return unreadable(id, key, revision);
      if (point && !history.start) point = null;
      let state, text, version;
      if (point) { state = point.state; text = history.start.text === null ? null : normalized(history.start.text); version = history.start.id; }
      else {
        if (typeof history.base?.text !== "string") return unreadable(id, key, revision);
        let baseText = normalized(history.base.text);
        const given = Number.isInteger(history.base.from) && Number.isInteger(history.base.to) ? { from: history.base.from, to: history.base.to } : null;
        let start = given || (!history.base.nearest && baseText.slice(basis.from, basis.to) === anchor.quote ? { from: basis.from, to: basis.to } : placedIn(anchor, baseText));
        if (!start && !given && probe.locate) {
          const stands = await Promise.resolve().then(() => source.versions(path, { locate: probe.locate }, { limit: CHUNK })).catch(() => null);
          if (disposed) return false;
          if (typeof stands?.base?.text === "string" && Number.isInteger(stands.base.from)) { history = stands; baseText = normalized(stands.base.text); start = { from: stands.base.from, to: stands.base.to }; }
        }
        if (!start) return unreadable(id, key, revision);
        state = trackAnchor({ base: { id: history.base.id, text: baseText, from: start.from, to: start.to }, versions: [], kind: basis.kind, mode: basis.mode }).checkpoint;
        text = baseText; version = history.base.id;
        point = { key, base: history.base.id, baseAt: history.base.at ?? null, version, state: lean(state) };
      }
      let slice = Date.now(), longest = 0;
      for (const next of history.versions) {
        const after = next.text === null ? null : normalized(next.text), begun = Date.now();
        state = trackAnchor({ base: { id: version, text }, versions: [{ id: next.id, text: after }], resume: state }).checkpoint;
        longest = Math.max(longest, Date.now() - begun); text = after; version = next.id;
        if (Date.now() - slice >= SLICE_MS) { point = { ...point, version, state: lean(state) }; keep(id, point); await pause(); slice = Date.now(); if (disposed) return false; }
      }
      point = { ...point, version, state: lean(state) }; keep(id, point);
      try { perf?.("comments.follow-chunk", Date.now() - started, { versions: history.versions.length, total: history.total ?? null, step: longest }); } catch {}
      if (!history.more || !history.versions.length) break;
      await pause();
    }
    saveSoon();
    return true;
  }
  function enqueue(id, job) {
    if (disposed) return;
    queue.set(id, job);
    if (running) return;
    running = (async () => {
      while (queue.size && !disposed) {
        const [next, task] = queue.entries().next().value;
        queue.delete(next);
        let moved = false;
        try { moved = await walk(next, task); } catch (error) { try { onError?.(error, { path: task.path }); } catch {} moved = unreadable(next, task.key, ""); }
        walks.set(next, (walks.get(next) || 0) + 1);
        if (moved) dirty = true;
        notify(queue.size === 0);
        if (queue.size) await pause();
      }
    })().finally(() => { running = null; notify(true); });
  }
  return {
    mark(id) {
      const point = points.get(id), walked = walks.get(id) || 0;
      if (!point) return walked ? ":" + walked : "";
      if (!point.unreadable) return (point.version || "") + ":" + walked;
      const source = historySource(app);
      return "!" + (source ? revisionOf(source) : "") + ":" + walked;
    },
    async follow(root, { path, raw, hash = "" }) {
      const basis = basisOf(root);
      if (!basis || (!basis.blob && !basis.hash && !basis.quote)) return null;
      const source = historySource(app);
      if (!source) return null;
      const key = basisKey(basis), point = points.get(root.id), revision = revisionOf(source), job = { path, basis, key, anchor: root.values.anchor };
      const retry = () => {
        const count = (tries.get(root.id) || 0) + 1;
        tries.set(root.id, count);
        if (count > 3) return summary({ state: "not-followed", rule: "E4" });
        enqueue(root.id, job); return PENDING;
      };
      if (!point || point.key !== key) { enqueue(root.id, job); return PENDING; }
      if (point.unreadable) {
        if (point.revision === revision) return remember(results, [root.id, key, "!", revision].join("\n"), summary({ state: "not-followed", rule: "E4" }));
        enqueue(root.id, job); return PENDING;
      }
      const current = normalized(raw), resultKey = [root.id, key, point.version, revision, path, hash || current.length].join("\n"), known = results.get(resultKey);
      if (known) return known;
      const history = await Promise.resolve().then(() => source.versions(path, { blob: basis.blob, hash: basis.hash, at: basis.at, quote: basis.quote }, { base: point.base, after: point.version, limit: 0 })).catch(error => { try { onError?.(error, { path }); } catch {} return null; });
      if (!history || !history.start) return retry();
      if (history.more) { enqueue(root.id, job); return PENDING; }
      tries.delete(root.id);
      const startText = history.start.text === null ? null : normalized(history.start.text);
      const tracked = trackAnchor({ base: { id: history.start.id, text: startText }, versions: startText === current ? [] : [{ id: "", text: current }], resume: point.state });
      return remember(results, resultKey, Object.freeze({ ...summary({ ...tracked, since: point.base, sinceAt: point.baseAt ?? null, original: String(point.state.original || "").slice(0, LAST_MAX) }), from: tracked.from, to: tracked.to }));
    },
    retain(ids) {
      const live = new Set(ids);
      let dropped = false;
      for (const id of [...points.keys()]) if (!live.has(id)) { points.delete(id); dropped = true; }
      if (dropped) saveSoon();
    },
    async idle() { while (running) await running; },
    dispose() { disposed = true; queue.clear(); if (saveTimer) save(); results.clear(); },
  };
}

module.exports = { createAnchorFollower, followKey, basisOf, standsIn };
