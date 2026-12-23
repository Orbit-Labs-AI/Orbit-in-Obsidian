"use strict";

const RESERVES = { core: 300, graphql: 300, search: 5 };

function createRateTracker({ now = () => Date.now(), retryDelay, retryPending } = {}) {
  const mk = n => ({ limit: n, remaining: n, resetAt: 0 });
  const res = { core: mk(5000), graphql: mk(5000), search: mk(30) };
  const sec = new Map();
  let offlineSince = 0;
  let sent = 0;
  let lostTogether = 0;
  let waits = 0;
  let askAgainAt = 0;
  const bOf = n => res[n] || res.core;
  const blockedUntil = (r = "core", g = "default") => {
    const t0 = now();
    const b = bOf(r);
    const s = sec.get(g);
    return Math.max(b.remaining <= 0 && b.resetAt > t0 ? b.resetAt : 0, s?.until > t0 ? s.until : 0);
  };
  const noteOffline = (until = 0) => {
    const at = now();
    offlineSince ||= at;
    lostTogether = sent;
    if (until > at) askAgainAt = until;
    else if (askAgainAt <= at) askAgainAt = at + retryDelay(++waits);
  };
  return {
    noteHeaders(h, fb = "core") {
      if (!h || typeof h !== "object") return;
      const b = bOf(String(h["x-ratelimit-resource"] || fb).toLowerCase());
      const [l, r, rst] = [+h["x-ratelimit-limit"], +h["x-ratelimit-remaining"], +h["x-ratelimit-reset"]];
      if (l > 0) b.limit = l;
      if (Number.isFinite(r) && r >= 0) b.remaining = r;
      if (rst > 0) b.resetAt = rst * 1000;
    },
    noteGraphQL(rl) {
      if (!rl || typeof rl !== "object") return;
      if (Number.isFinite(+rl.remaining)) res.graphql.remaining = +rl.remaining;
      const p = Date.parse(String(rl.resetAt || ""));
      if (p > 0) res.graphql.resetAt = p;
    },
    noteRateError(e, g = "default") {
      const t0 = now();
      if (e?.limit === "secondary") {
        const ms = sec.get(g)?.ms ? Math.min(sec.get(g).ms * 2, 600000) : 60000;
        sec.set(g, { ms, until: Math.max(+e.reset || 0, t0 + ms) });
        return;
      }
      const b = bOf(String(e?.resource || "core").toLowerCase());
      b.remaining = 0;
      b.resetAt = +e?.reset > t0 ? +e.reset : b.resetAt > t0 ? b.resetAt : t0 + 60000;
    },
    noteSuccess(g = "default") { sec.delete(g); },
    noteAnswer() {
      const was = offlineSince > 0;
      offlineSince = waits = askAgainAt = 0;
      return was;
    },
    noteOffline,
    noteRequest: () => ++sent,
    noteLost(request) {
      if (!offlineSince) { offlineSince = now(); lostTogether = sent; }
      else if (request > lostTogether) noteOffline();
    },
    blockedUntil,
    refusal(r = "core", { background = false, group = "default" } = {}) {
      const at = now();
      if (askAgainAt && !retryPending(askAgainAt, at)) askAgainAt = 0;
      if (background && askAgainAt) return "offline";
      if (blockedUntil(r, group) > at) return "rate";
      const b = bOf(r);
      if (b.resetAt > 0 && b.resetAt <= at) b.remaining = b.limit;
      return background && b.remaining <= (RESERVES[r] ?? 300) ? "rate" : "";
    },
    snapshot() {
      const max = Math.max(
        ...Object.keys(res).map(k => blockedUntil(k)),
        ...[...sec.values()].map(s => (s.until > now() ? s.until : 0)),
        0
      );
      return {
        core: { ...res.core },
        graphql: { ...res.graphql },
        search: { ...res.search },
        offline: offlineSince > 0,
        offlineSince,
        blockedUntil: max,
      };
    },
  };
}

module.exports = { createRateTracker };
