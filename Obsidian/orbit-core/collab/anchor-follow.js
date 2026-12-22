"use strict";

const { historySource } = require("./history-source");
const { trackAnchor, fastKey, passageKey } = require("./anchor-track");
const { normalized, resolveAnchor, anchorHash } = require("./comment-anchor");
const { resolveRange } = require("./comment-origin");

const CACHE_MAX = 256, LAST_MAX = 600, TRAIL_MAX = 20, CHUNK = 128, SLICE_MS = 12, NOTIFY_MS = 1000, SAVE_MS = 2000;
const STORE_KEY = "orbit-comments-anchor-follow", STORE_VERSION = 2, ENTRY_MAX = 32768, ENTRIES_MAX = 512, STORE_MAX_BYTES = 512 * 1024, HITS_MAX = 2000, TEXT_CAP = 2048;
const PENDING = Object.freeze({ state: "pending" });

function remember(map, key, value) {
  map.delete(key); map.set(key, value);
  if (map.size > CACHE_MAX) map.delete(map.keys().next().value);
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
  return Object.freeze({
    state: result.state, rule: result.rule || "", reason: result.reason || "", widened: Boolean(result.widened), changed: Boolean(result.changed),
    since: result.since || "", sinceAt: result.sinceAt ?? null, endedAt: result.endedAt || "", last,
    trail: (result.trail || []).slice(-TRAIL_MAX).map(step), original: result.original ?? "",
  });
}

const followKey = f => f ? [f.state, f.rule, f.reason || "", f.widened ? 1 : 0, f.changed, f.endedAt, f.since].join("|") : "";

const anchorOfHint = h => ({
  kind: "range", path: h.path, documentKey: h.documentKey, documentHash: h.documentHash, textHash: h.textHash,
  from: h.from, to: h.to, quote: h.quote, prefix: h.prefix, suffix: h.suffix,
});

function anchoredAt(root) {
  const history = Array.isArray(root?.history) ? root.history : [];
  return history.findLast(e => e?.patch && Object.hasOwn(e.patch, "anchor"))?.at || history[0]?.at || root?.values?.createdAt || "";
}

function basisOf(root, chosen = null) {
  const recorded = root?.values?.anchor;
  if (!recorded || recorded.kind !== "range") return null;
  const anchor = chosen ? anchorOfHint(chosen) : recorded, origin = chosen ? null : root.values.origin;
  const range = !chosen && root.values.range?.anchor === anchorHash(recorded) ? root.values.range : null;
  const first = origin?.state === "range" && origin.version?.hash === anchor.documentHash && origin.from === anchor.from && origin.to >= anchor.to;
  return {
    anchor, range,
    blob: first && typeof origin.version.blob === "string" ? origin.version.blob : "",
    hash: typeof anchor.documentHash === "string" ? anchor.documentHash : "",
    from: anchor.from, to: range ? anchor.from + range.length : first ? origin.to : anchor.to,
    mode: range?.mode === "structure" ? "structure" : "text",
    at: Date.parse(chosen ? chosen.at : anchoredAt(root)) || null,
    quote: typeof anchor.quote === "string" ? anchor.quote : "",
    kind: range?.structure?.kind || (first && origin.block) || "paragraph",
  };
}

const basisKey = b => [b.blob, b.hash, b.from, b.to, b.mode, b.kind, b.quote.length, b.quote.slice(0, 64)].join("|");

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

function startIn(basis, text, given, nearest) {
  const { anchor, range, quote } = basis;
  if (!given && !nearest && basis.to <= text.length && text.startsWith(quote, basis.from)) return { from: basis.from, to: basis.to };
  const place = given || placedIn(anchor, text);
  if (!place || !range || range.length <= quote.length) return place;
  const whole = resolveRange(range, text, { status: "attached", ...place, quote, exact: true, strong: true });
  return whole.status === "attached" ? { from: whole.from, to: whole.to } : place;
}

function placedIn(anchor, raw) {
  try { const found = resolveAnchor(anchor, raw, []); return found.status === "attached" && found.to > found.from && raw.slice(found.from, found.to) === anchor.quote ? { from: found.from, to: found.to } : null; }
  catch { return null; }
}

const revisionOf = source => { try { return String(source.revision?.() || ""); } catch { return ""; } };
const yieldSlice = () => new Promise(resolve => {
  if (typeof setImmediate === "function") setImmediate(resolve);
  else setTimeout(resolve, 0);
});

function lean(state) {
  const out = { ...state, trail: (state.trail || []).slice(-TRAIL_MAX) };
  if (typeof out.original === "string" && out.original.length > TEXT_CAP) {
    out.originalKey = out.originalKey || passageKey(out.original);
    out.original = out.original.slice(0, LAST_MAX);
  }
  if (!out.ended && out.last && typeof out.last.text === "string" && out.last.text.length > TEXT_CAP) {
    out.last = { ...out.last, text: out.last.text.slice(0, LAST_MAX) };
  }
  return out;
}

function createAnchorFollower(app, { onCaughtUp = null, perf = null, onError = null } = {}) {
  const results = new Map(), queue = new Map(), points = new Map(), walks = new Map(), tries = new Map();
  let running = null, saveTimer = null, disposed = false, notifiedAt = 0, dirty = false, unsaved = false;
  let activeId = "", activeKey = "", activePath = "", lastPath = "";
  try {
    const stored = app?.loadLocalStorage?.(STORE_KEY);
    if (stored?.v === STORE_VERSION && stored.items && typeof stored.items === "object") {
      for (const [id, point] of Object.entries(stored.items)) if (point && typeof point.key === "string") points.set(id, point);
    }
  } catch {}
  const save = () => {
    clearTimeout(saveTimer); saveTimer = null; unsaved = false;
    const recent = [...points].slice(-ENTRIES_MAX);
    const keepList = [];
    let total = 32;
    for (let i = recent.length - 1; i >= 0; i--) {
      const [id, point] = recent[i];
      let size = 0;
      try { size = JSON.stringify(point).length + id.length + 8; } catch { continue; }
      if (size > ENTRY_MAX) continue;
      if (total + size > STORE_MAX_BYTES && keepList.length) break;
      total += size;
      keepList.push([id, point]);
    }
    keepList.reverse();
    const write = slice => app?.saveLocalStorage?.(STORE_KEY, { v: STORE_VERSION, items: Object.fromEntries(slice) });
    try { write(keepList); } catch {
      try { write(keepList.slice(Math.ceil(keepList.length / 2))); } catch {}
    }
  };
  const saveSoon = () => { unsaved = true; if (!saveTimer && !disposed) saveTimer = setTimeout(save, SAVE_MS); };
  const keep = (id, point) => { points.delete(id); points.set(id, point); unsaved = true; };
  const notify = force => {
    if (!dirty || (!force && Date.now() - notifiedAt < NOTIFY_MS)) return;
    dirty = false; notifiedAt = Date.now();
    try { onCaughtUp?.(); } catch {}
  };
  const unreadable = (id, key, revision) => { keep(id, { key, unreadable: true, revision }); saveSoon(); return true; };
  const fetchVersions = (source, path, probe, opts, report = true) => Promise.resolve()
    .then(() => source.versions(path, probe, opts))
    .catch(error => { if (report) { try { onError?.(error, { path }); } catch {} } return null; });

  async function walk(id, { path, basis, key }) {
    const source = historySource(app);
    if (!source) return false;
    const probe = { blob: basis.blob, hash: basis.hash, at: basis.at, quote: basis.quote, locate: standsIn(basis.anchor) };
    let point = points.get(id);
    if (point && (point.key !== key || point.unreadable)) point = null;
    let sliceStart = Date.now();
    for (;;) {
      if (disposed) return false;
      const started = Date.now();
      let history = await fetchVersions(source, path, probe, { base: point?.base || "", after: point?.version || "", limit: CHUNK });
      if (disposed) return false;
      if (!history) return unreadable(id, key, revisionOf(source));
      if (point && !history.start) point = null;
      let state, text, version, blob = "";
      if (point) {
        if (history.start.text !== null && typeof history.start.text !== "string") return unreadable(id, key, revisionOf(source));
        state = point.state; text = history.start.text === null ? null : normalized(history.start.text); version = history.start.id; blob = history.start.blob || "";
      } else {
        if (typeof history.base?.text !== "string") return unreadable(id, key, revisionOf(source));
        let baseText = normalized(history.base.text);
        const given = Number.isInteger(history.base.from) && Number.isInteger(history.base.to) ? { from: history.base.from, to: history.base.to } : null;
        let start = startIn(basis, baseText, given, history.base.nearest);
        if (!start && !given && probe.locate) {
          const stands = await fetchVersions(source, path, { locate: probe.locate }, { limit: CHUNK }, false);
          if (disposed) return false;
          if (typeof stands?.base?.text === "string" && Number.isInteger(stands.base.from)) { history = stands; baseText = normalized(stands.base.text); start = startIn(basis, baseText, { from: stands.base.from, to: stands.base.to }, false); }
        }
        if (!start) return unreadable(id, key, revisionOf(source));
        state = trackAnchor({ base: { id: history.base.id, blob: history.base.blob || "", text: baseText, from: start.from, to: start.to }, versions: [], kind: basis.kind, mode: basis.mode }).checkpoint;
        text = baseText; version = history.base.id; blob = history.base.blob || "";
        point = { key, base: history.base.id, baseAt: history.base.at ?? null, version, state: lean(state) };
      }
      let longest = 0;
      for (const next of history.versions) {
        const after = next.text === null ? null : normalized(next.text), begun = Date.now(), nextBlob = next.blob || "";
        state = trackAnchor({ base: { id: version, blob, text }, versions: [{ id: next.id, blob: nextBlob, text: after }], resume: state }).checkpoint;
        longest = Math.max(longest, Date.now() - begun); text = after; version = next.id; blob = nextBlob;
        if (Date.now() - sliceStart >= SLICE_MS) { point = { ...point, version, state: lean(state) }; keep(id, point); saveSoon(); await yieldSlice(); sliceStart = Date.now(); if (disposed) return false; }
      }
      point = { ...point, version, state: lean(state) }; keep(id, point);
      try { perf?.("comments.follow-chunk", Date.now() - started, { versions: history.versions.length, total: history.total ?? null, step: longest }); } catch {}
      if (!history.more || !history.versions.length) break;
      if (Date.now() - sliceStart >= SLICE_MS) { await yieldSlice(); sliceStart = Date.now(); }
    }
    saveSoon();
    return true;
  }

  function pickNext() {
    if (lastPath) for (const entry of queue.entries()) if (entry[1].path === lastPath) return entry;
    return queue.entries().next().value;
  }

  function enqueue(id, job) {
    if (disposed || (activeId === id && activeKey === job.key && activePath === job.path)) return;
    queue.set(id, job);
    if (running) return;
    running = (async () => {
      let burst = Date.now();
      while (queue.size && !disposed) {
        const [next, task] = pickNext();
        queue.delete(next);
        activeId = next; activeKey = task.key; activePath = task.path; lastPath = task.path;
        let moved = false;
        try { moved = await walk(next, task); } catch (error) { try { onError?.(error, { path: task.path }); } catch {} moved = unreadable(next, task.key, ""); }
        activeId = ""; activeKey = ""; activePath = "";
        walks.set(next, (walks.get(next) || 0) + 1);
        if (moved) dirty = true;
        notify(queue.size === 0);
        if (queue.size && Date.now() - burst >= SLICE_MS) { await yieldSlice(); burst = Date.now(); }
      }
    })().finally(() => { running = null; activeId = ""; activeKey = ""; activePath = ""; notify(true); });
  }

  return {
    mark(id) {
      const point = points.get(id), walked = walks.get(id) || 0;
      if (!point) return walked ? ":" + walked : "";
      if (!point.unreadable) return (point.version || "") + ":" + walked;
      const source = historySource(app);
      return "!" + (source ? revisionOf(source) : "") + ":" + walked;
    },
    async follow(root, { path, raw, hash = "", chosen = null }) {
      const basis = basisOf(root, chosen);
      if (!basis || (!basis.blob && !basis.hash && !basis.quote)) return null;
      const source = historySource(app);
      if (!source) return null;
      const key = basisKey(basis), point = points.get(root.id), revision = revisionOf(source), job = { path, basis, key };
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
      const current = normalized(raw), currentSig = hash || fastKey(current), resultKey = [root.id, key, point.version, revision, path, currentSig].join("\n"), known = results.get(resultKey);
      if (known) return known;
      const history = await fetchVersions(source, path, { blob: basis.blob, hash: basis.hash, at: basis.at, quote: basis.quote }, { base: point.base, after: point.version, limit: 0 });
      if (!history || !history.start || (history.start.text !== null && typeof history.start.text !== "string")) return retry();
      if (history.more) { enqueue(root.id, job); return PENDING; }
      tries.delete(root.id);
      const startText = history.start.text === null ? null : normalized(history.start.text);
      const tracked = trackAnchor({ base: { id: history.start.id, blob: history.start.blob || "", text: startText }, versions: startText === current ? [] : [{ id: "", text: current }], resume: point.state });
      const info = summary({ ...tracked, since: point.base, sinceAt: point.baseAt ?? null, original: String(point.state.original || "").slice(0, LAST_MAX) });
      return remember(results, resultKey, Object.freeze({ ...info, from: tracked.from, to: tracked.to }));
    },
    retain(ids) {
      const live = new Set(ids);
      let dropped = false;
      for (const id of [...points.keys()]) if (!live.has(id)) { points.delete(id); dropped = true; }
      if (dropped) saveSoon();
    },
    async idle() { while (running) await running; },
    dispose() { disposed = true; queue.clear(); if (saveTimer || unsaved) save(); results.clear(); },
  };
}

module.exports = { createAnchorFollower, followKey, basisOf, standsIn };
