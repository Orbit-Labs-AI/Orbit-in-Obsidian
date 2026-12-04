"use strict";

const { historySource } = require("./history-source");
const { trackAnchor } = require("./anchor-track");
const { normalized, resolveAnchor } = require("./comment-anchor");

const CACHE_MAX = 256, VERSIONS_MS = 60000, LAST_MAX = 600, TRAIL_MAX = 20;

function remember(map, key, value) {
  map.delete(key); map.set(key, value);
  while (map.size > CACHE_MAX) map.delete(map.keys().next().value);
  return value;
}

function summary(result) {
  if (!result) return null;
  const last = result.last ? { text: String(result.last.text || "").slice(0, LAST_MAX), version: result.last.version || "" } : null;
  return Object.freeze({ state: result.state, rule: result.rule || "", changed: Boolean(result.changed), since: result.since || "", sinceAt: result.sinceAt ?? null,
    endedAt: result.endedAt || "", last, trail: (result.trail || []).slice(-TRAIL_MAX).map(step => ({ version: step.version, rule: step.rule })), original: result.original ?? "" });
}

function followKey(follow) { return follow ? [follow.state, follow.rule, follow.changed, follow.endedAt, follow.since].join("|") : ""; }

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

function placedIn(anchor, raw) {
  try { const found = resolveAnchor(anchor, raw, []); return found.status === "attached" && found.to > found.from && raw.slice(found.from, found.to) === anchor.quote ? { from: found.from, to: found.to } : null; }
  catch { return null; }
}

function createAnchorFollower(app) {
  const results = new Map(), histories = new Map();
  const historyOf = (source, path, basis) => {
    let revision = "";
    try { revision = String(source.revision?.() || ""); } catch { revision = ""; }
    const key = [path, basis.blob, basis.hash, basis.at, basis.quote, revision].join("\n"), known = histories.get(key);
    if (known && (revision || Date.now() - known.at < VERSIONS_MS) && known.source === source) return known.promise;
    const promise = Promise.resolve().then(() => source.versions(path, { blob: basis.blob, hash: basis.hash, at: basis.at, quote: basis.quote })).catch(() => null);
    remember(histories, key, { at: Date.now(), source, promise });
    return promise;
  };
  return {
    async follow(root, { path, raw, hash = "" }) {
      const basis = basisOf(root);
      if (!basis || (!basis.blob && !basis.hash)) return null;
      const source = historySource(app);
      if (!source) return null;
      const current = normalized(raw), key = [root.id, basis.blob, basis.hash, basis.from, basis.to, path, hash || current.length].join("\n");
      const known = results.get(key);
      if (known) return known;
      const history = await historyOf(source, path, basis);
      if (!history || typeof history.base?.text !== "string") return remember(results, key, summary({ state: "not-followed", rule: "E4" }));
      const versions = history.versions.map(version => ({ id: version.id, at: version.at, text: version.text === null ? null : normalized(version.text) }));
      const newest = versions.length ? versions[versions.length - 1].text : normalized(history.base.text);
      if (newest !== current) versions.push({ id: "", at: Date.now(), text: current });
      const baseText = normalized(history.base.text), quote = root.values.anchor.quote;
      const fits = !history.base.nearest && baseText.slice(basis.from, basis.to) === quote, start = fits ? { from: basis.from, to: basis.to } : placedIn(root.values.anchor, baseText);
      if (!start) return remember(results, key, summary({ state: "not-followed", rule: "E4" }));
      const tracked = trackAnchor({ base: { id: history.base.id, text: baseText, from: start.from, to: start.to }, versions, kind: basis.kind, mode: basis.mode });
      return remember(results, key, Object.freeze({ ...summary({ ...tracked, since: history.base.id, sinceAt: history.base.at ?? null, original: baseText.slice(start.from, start.to).slice(0, LAST_MAX) }), from: tracked.from, to: tracked.to }));
    },
    dispose() { results.clear(); histories.clear(); },
  };
}

module.exports = { createAnchorFollower, followKey, basisOf };
