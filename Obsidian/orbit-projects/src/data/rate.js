"use strict";

const RATE_RESOURCES = Object.freeze(["core", "graphql", "search"]);
const BACKGROUND_RESERVE = Object.freeze({ core: 50, graphql: 100, search: 2 });
const SECONDARY_LIMIT_FIRST_MS = 60 * 1000;
const SECONDARY_LIMIT_MAX_MS = 10 * 60 * 1000;
const RESET_FALLBACK_MS = 60 * 1000;

function createRateTracker({ now = () => Date.now() } = {}) {
  const resources = new Map();
  const secondary = new Map();
  let offlineSince = 0;
  let onChange = null;
  const changed = () => { try { onChange?.(); } catch {} };

  const resourceOf = name => (RATE_RESOURCES.includes(name) ? name : "core");
  const blockedUntil = name => {
    const entry = resources.get(resourceOf(name));
    return entry && entry.remaining <= 0 && entry.reset > now() ? entry.reset : 0;
  };

  return {
    observe(headers = {}, { status = 0 } = {}) {
      const limit = Number(headers["x-ratelimit-limit"]);
      const remaining = Number(headers["x-ratelimit-remaining"]);
      if (Number.isFinite(remaining) && headers["x-ratelimit-remaining"] !== undefined) {
        const name = resourceOf(String(headers["x-ratelimit-resource"] || "core"));
        const resetSeconds = Number(headers["x-ratelimit-reset"]);
        resources.set(name, { limit: Number.isFinite(limit) ? limit : 0, remaining, reset: Number.isFinite(resetSeconds) && resetSeconds > 0 ? resetSeconds * 1000 : now() + RESET_FALLBACK_MS, at: now() });
      }
      if (status && offlineSince) { offlineSince = 0; changed(); }
    },
    observeGraphql(rateLimit) {
      if (!rateLimit || typeof rateLimit !== "object") return;
      const remaining = Number(rateLimit.remaining), reset = Date.parse(String(rateLimit.resetAt || ""));
      if (!Number.isFinite(remaining)) return;
      const previous = resources.get("graphql");
      resources.set("graphql", { limit: previous?.limit || 0, remaining, reset: Number.isFinite(reset) ? reset : now() + RESET_FALLBACK_MS, at: now() });
    },
    noteFailure(error, { group = "" } = {}) {
      if (error?.code === "offline") {
        if (!offlineSince) { offlineSince = now(); changed(); }
        return;
      }
      if (error?.code !== "rate") return;
      const reset = Number(error.reset) || 0;
      if (error.limit !== "primary") {
        const key = group || "default";
        const previous = secondary.get(key);
        const wait = Math.min(SECONDARY_LIMIT_MAX_MS, previous && previous.until > now() - SECONDARY_LIMIT_MAX_MS ? previous.wait * 2 : SECONDARY_LIMIT_FIRST_MS);
        secondary.set(key, { until: Math.max(now() + wait, reset), wait });
      } else {
        const name = resourceOf(error.resource || group);
        const entry = resources.get(name);
        resources.set(name, { limit: entry?.limit || 0, remaining: 0, reset: reset > now() ? reset : now() + RESET_FALLBACK_MS, at: now() });
      }
      changed();
    },
    setOnline(online) {
      if (online && offlineSince) { offlineSince = 0; changed(); }
      else if (!online && !offlineSince) { offlineSince = now(); changed(); }
    },
    offline: () => Boolean(offlineSince),
    waitMs(name = "core", { background = false, group = "" } = {}) {
      const resource = resourceOf(name);
      const until = Math.max(blockedUntil(resource), secondary.get(group || "default")?.until || 0);
      if (until > now()) return until - now();
      const entry = resources.get(resource);
      if (background && entry && entry.reset > now() && entry.remaining < BACKGROUND_RESERVE[resource]) return entry.reset - now();
      return 0;
    },
    allows(name = "core", options = {}) {
      if (options.background && offlineSince) return false;
      return this.waitMs(name, options) === 0;
    },
    snapshot() {
      const out = { offline: Boolean(offlineSince), offlineSince };
      for (const name of RATE_RESOURCES) {
        const entry = resources.get(name);
        out[name] = entry ? { limit: entry.limit, remaining: entry.remaining, reset: entry.reset, blocked: blockedUntil(name) > 0 } : null;
      }
      out.blockedUntil = Math.max(0, ...RATE_RESOURCES.map(blockedUntil), ...[...secondary.values()].map(entry => (entry.until > now() ? entry.until : 0)));
      return out;
    },
    onChange(listener) { onChange = typeof listener === "function" ? listener : null; },
  };
}

module.exports = { RATE_RESOURCES, BACKGROUND_RESERVE, SECONDARY_LIMIT_FIRST_MS, SECONDARY_LIMIT_MAX_MS, RESET_FALLBACK_MS, createRateTracker };
