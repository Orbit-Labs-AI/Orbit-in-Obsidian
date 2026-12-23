"use strict";

const { historySource } = require("./history-source");
const { digest } = require("../markdown/markdown");
const { createTracker, passageKey } = require("./anchor-track");
const { normalized, anchorHash, weightedLength, EVIDENCE_MIN, commonPrefix, ANCHOR_CONTEXT } = require("./comment-anchor");
const { extendedEnds } = require("./comment-origin");

const CACHE_MAX = 256, LAST_MAX = 600, TRAIL_MAX = 20, CHUNK = 128, SLICE_MS = 12, NOTIFY_MS = 1000, SAVE_MS = 2000;
const STORE_KEY = "orbit-comments-anchor-follow", STORE_VERSION = 5, ENTRY_MAX = 32768, ENTRIES_MAX = 512, STORE_MAX_BYTES = 512 * 1024, HITS_MAX = 2000, TEXT_CAP = 2048;
const PROOF = Object.freeze({ around: 3, above: 2, below: 1 }), NEEDED = Object.freeze({ far: PROOF.around, earlier: PROOF.above, later: PROOF.below });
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

function standsIn(anchor, range = null) {
  const [quote, prefix, suffix] = ["quote", "prefix", "suffix"].map(key => (typeof anchor?.[key] === "string" ? anchor[key] : ""));
  if (!quote) return null;
  const proofAt = (text, at) => {
    const end = at + quote.length;
    const left = prefix ? (prefix.length === ANCHOR_CONTEXT || prefix.length < anchor.from || at === anchor.from) && text.slice(Math.max(0, at - prefix.length), at) === prefix : at === 0;
    const right = suffix ? text.startsWith(suffix, end) : end === text.length;
    if (left && right && (prefix.trim() || suffix.trim())) return PROOF.around;
    if (left && prefix.trim()) return PROOF.above;
    if (!prefix && at === 0) {
      const shared = commonPrefix(suffix, text.slice(end, end + suffix.length));
      if (weightedLength(suffix.slice(0, shared).trim()) >= EVIDENCE_MIN) return PROOF.above;
    }
    return right && suffix.trim() && weightedLength(quote.trim()) >= EVIDENCE_MIN ? PROOF.below : 0;
  };
  return (raw, when = "far") => {
    const text = normalized(raw);
    if (range && range.length > quote.length) {
      const ends = extendedEnds(range, text, quote);
      if (!ends) return null;
      const proof = ends.above && ends.below ? PROOF.around : ends.above ? PROOF.above : PROOF.below;
      return proof >= NEEDED[when] ? { from: ends.from, to: ends.to, proof } : null;
    }
    let best = null, tied = false, seen = 0;
    for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) {
      if (++seen > HITS_MAX) return null;
      const proof = proofAt(text, at);
      if (!best || proof > best.proof) { best = { from: at, to: at + quote.length, proof }; tied = false; }
      else if (proof === best.proof) tied = true;
    }
    return !best || tied || best.proof < NEEDED[when] || (best.proof === PROOF.below && seen > 1) ? null : best;
  };
}

const startIn = (basis, text) => (basis.to <= text.length && text.startsWith(basis.quote, basis.from) ? { from: basis.from, to: basis.to } : null);

const blobOf = version => version.blob ?? null;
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
  const certainOf = async (source, path, probe, point) => {
    const found = point.state.ended ? await fetchVersions(source, path, probe, { base: point.base, after: point.state.last?.version || "", limit: 0 }) : null;
    return typeof found?.start?.text === "string" ? { id: found.start.id, text: normalized(found.start.text) } : null;
  };

  async function advance(tracker, version, slice) {
    for (const _ of tracker.advance(version)) {
      if (Date.now() - slice.start < SLICE_MS) continue;
      await yieldSlice();
      if (disposed) return false;
      slice.start = Date.now();
    }
    return true;
  }

  async function walk(id, { path, basis, key }) {
    const source = historySource(app);
    if (!source) return false;
    const binding = digest(JSON.stringify([basis.anchor, basis.range]));
    const probe = { blob: basis.blob, hash: basis.hash, at: basis.at, binding, locate: standsIn(basis.anchor, basis.range) };
    let point = points.get(id);
    if (point && (point.key !== key || point.unreadable)) point = null;
    const slice = { start: Date.now() };
    let tracker = null;
    const kept = (version, blob) => { point = { ...point, version, blob, state: lean(tracker.result().checkpoint) }; keep(id, point); };
    for (;;) {
      if (disposed) return false;
      const started = Date.now();
      let history = await fetchVersions(source, path, probe, { base: point?.base || "", after: point?.version || "", limit: CHUNK });
      if (disposed) return false;
      if (!history) return unreadable(id, key, revisionOf(source));
      if (point && !history.start) point = tracker = null;
      if (point && point.blob !== blobOf(history.start)) { point = tracker = null; continue; }
      let version = point?.version, blob = point?.blob;
      if (point && !tracker) {
        const { start } = history, certain = await certainOf(source, path, probe, point);
        if (disposed) return false;
        if (start.text !== null && typeof start.text !== "string") return unreadable(id, key, revisionOf(source));
        if (point.state.ended && !certain) { point = null; continue; }
        tracker = createTracker({ base: { id: start.id, text: start.text === null ? null : normalized(start.text) }, certain, resume: point.state });
      } else if (!point) {
        if (typeof history.base?.text !== "string") return unreadable(id, key, revisionOf(source));
        const given = ({ base }) => (Number.isInteger(base.from) && Number.isInteger(base.to) ? { from: base.from, to: base.to } : null);
        let baseText = normalized(history.base.text), start = given(history) || startIn(basis, baseText);
        if (!start && probe.locate) {
          const stands = await fetchVersions(source, path, { at: basis.at, binding, locate: probe.locate }, { limit: CHUNK }, false);
          if (disposed) return false;
          if (typeof stands?.base?.text === "string" && given(stands)) { history = stands; baseText = normalized(stands.base.text); start = given(stands); }
        }
        if (!start) return unreadable(id, key, revisionOf(source));
        tracker = createTracker({ base: { id: history.base.id, text: baseText, from: start.from, to: start.to }, kind: basis.kind, mode: basis.mode });
        version = history.base.id; blob = blobOf(history.base);
        point = { key, base: version, baseAt: history.base.at ?? null };
      }
      let longest = 0;
      for (const next of history.versions) {
        const begun = Date.now(), previous = slice.start;
        if (!await advance(tracker, { id: next.id, text: next.text === null ? null : normalized(next.text) }, slice)) return false;
        longest = Math.max(longest, Date.now() - begun); version = next.id; blob = blobOf(next);
        const due = Date.now() - slice.start >= SLICE_MS;
        if (due || previous !== slice.start) { kept(version, blob); saveSoon(); }
        if (due) { await yieldSlice(); slice.start = Date.now(); if (disposed) return false; }
      }
      kept(version, blob);
      try { perf?.("comments.follow-chunk", Date.now() - started, { versions: history.versions.length, total: history.total ?? null, step: longest }); } catch {}
      if (!history.more || !history.versions.length) break;
      if (Date.now() - slice.start >= SLICE_MS) { await yieldSlice(); slice.start = Date.now(); }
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
      const source = historySource(app), point = points.get(id);
      if (!source) return "";
      return point?.unreadable ? "!" + revisionOf(source) : "+" + (point?.version || "");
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
      const current = normalized(raw), currentSig = hash || digest(current), resultKey = [root.id, key, point.version, walks.get(root.id) || 0, revision, path, currentSig].join("\n"), known = results.get(resultKey);
      if (known) return known;
      const history = await fetchVersions(source, path, { blob: basis.blob, hash: basis.hash, at: basis.at }, { base: point.base, after: point.version, limit: 0 });
      if (!history || !history.start || (history.start.text !== null && typeof history.start.text !== "string")) return retry();
      if (history.more || point.blob !== blobOf(history.start)) { enqueue(root.id, job); return PENDING; }
      const certain = await certainOf(source, path, { blob: basis.blob, hash: basis.hash, at: basis.at }, point);
      if (point.state.ended && !certain) return retry();
      tries.delete(root.id);
      const startText = history.start.text === null ? null : normalized(history.start.text);
      const tracker = createTracker({ base: { id: history.start.id, text: startText }, certain, resume: point.state });
      if (startText !== current && !await advance(tracker, { id: "", text: current }, { start: Date.now() })) return null;
      const tracked = tracker.result();
      const info = summary({ ...tracked, since: point.base, sinceAt: point.baseAt ?? null, original: String(point.state.original || "").slice(0, LAST_MAX) });
      return remember(results, resultKey, Object.freeze({ ...info, from: tracked.from, to: tracked.to }));
    },
    retain(ids) {
      const live = new Set(ids);
      let dropped = false;
      for (const id of [...points.keys()]) if (!live.has(id)) { points.delete(id); dropped = true; }
      for (const map of [walks, tries]) for (const id of map.keys()) if (!live.has(id)) map.delete(id);
      if (dropped) saveSoon();
    },
    async idle() { while (running) await running; },
    dispose() { disposed = true; queue.clear(); if (saveTimer || unsaved) save(); results.clear(); },
  };
}

module.exports = { createAnchorFollower, followKey, basisOf, standsIn };
