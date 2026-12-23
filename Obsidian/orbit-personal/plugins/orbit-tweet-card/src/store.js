"use strict";
const { cacheAge } = require("../../../../orbit-core/runtime/cache-age");
const { fetchCard } = require("./fetch");
const OFFLINE_KEY = "orbit-cards-offline";
const SCHEMA = 1;
const RETRY_MS = 60e3;
const GONE_MS = 3600e3;
const JOB_MS = 20e3;
const MAX_FAILURES = 500;
const keyOf = url => {
  try {
    return new URL(url).href;
  } catch {
    return String(url);
  }
};
function isOffline(app) {
  try {
    const v = typeof app?.loadLocalStorage === "function"
      ? app.loadLocalStorage(OFFLINE_KEY)
      : globalThis.localStorage?.getItem?.(OFFLINE_KEY);
    return v === true || v === "true" || v === "1";
  } catch {
    return false;
  }
}
function setOffline(app, on) {
  const flag = Boolean(on);
  try {
    if (typeof app?.saveLocalStorage === "function") app.saveLocalStorage(OFFLINE_KEY, flag);
    else globalThis.localStorage?.setItem?.(OFFLINE_KEY, flag ? "true" : "false");
  } catch {}
  return flag;
}
class CardStore {
  constructor({ adapter, cachePath = "", limit = 300, ttlMs = 12 * 3600e3 } = {}) {
    this.adapter = adapter;
    this.cachePath = cachePath;
    this.limit = limit;
    this.ttlMs = ttlMs;
    this.map = new Map();
    this.failures = new Map();
    this.inflight = new Map();
    this.running = new Set();
    this.disposed = false;
    this.writeQueue = Promise.resolve();
    this.loaded = false;
    this.dirty = false;
  }
  get(url) {
    const key = keyOf(url);
    const e = this.map.get(key);
    if (!e) return null;
    this.map.delete(key);
    this.map.set(key, e);
    return e;
  }
  put(url, card, fetched = Date.now()) {
    const key = keyOf(url);
    this.map.delete(key);
    this.map.set(key, { card, fetched });
    while (this.map.size > Math.max(this.limit, 1)) {
      this.map.delete(this.map.keys().next().value);
    }
    this.failures.delete(key);
  }
  set(url, card, fetched = Date.now()) {
    this.put(url, card, fetched);
    this.dirty = true;
  }
  recentFailure(url, now = Date.now()) {
    const f = this.failures.get(keyOf(url));
    return f && cacheAge(f.at, now) < (f.state === "gone" ? GONE_MS : RETRY_MS) ? f : null;
  }
  peek(url, now = Date.now()) {
    const e = this.get(url), f = this.recentFailure(url, now);
    return e ? { state: "ok", card: e.card, stale: !f && cacheAge(e.fetched, now) > this.ttlMs } : f;
  }
  async loadFromDisk() {
    if (!this.adapter || !this.cachePath) {
      this.loaded = true;
      return 0;
    }
    try {
      if (typeof this.adapter.exists === "function" && !(await this.adapter.exists(this.cachePath))) {
        this.loaded = true;
        return 0;
      }
      const raw = await this.adapter.read(this.cachePath);
      let p = null;
      try {
        p = JSON.parse(raw);
      } catch {
        p = null;
      }
      if (p?.schema === SCHEMA && Array.isArray(p.entries)) {
        for (const [k, v] of p.entries) {
          if (typeof k === "string" && v?.card) this.put(k, v.card, Number(v.fetched) || 0);
        }
      }
      this.loaded = true;
      return this.map.size;
    } catch {
      return 0;
    }
  }
  saveToDisk() {
    if (!this.loaded || !this.adapter || !this.cachePath) return Promise.resolve();
    const payload = JSON.stringify({
      schema: SCHEMA,
      entries: [...this.map.entries()].slice(-this.limit),
    });
    this.dirty = false;
    this.writeQueue = this.writeQueue
      .then(() => this.adapter.write(this.cachePath, payload))
      .catch(() => {
        this.dirty = true;
      });
    return this.writeQueue;
  }
  async resolve(url, loader = null, { offline = false, force = false, projectsApi = null } = {}) {
    const hit = this.peek(url);
    if (offline) return hit?.state === "ok" ? hit : { state: "offline", url };
    if (this.disposed) return { state: "error" };
    if (!force && hit && !hit.stale) return hit;
    const key = keyOf(url);
    if (this.inflight.has(key)) return this.inflight.get(key);
    const job = this.run(url, loader || ((u, signal) => fetchCard(u, { projectsApi, signal })))
      .then(res => this.settle(url, res), error => (error === this.cancelled ? { state: this.disposed ? "error" : "offline", url } : this.settle(url, null)))
      .finally(() => {
        if (this.inflight.get(key) === job) this.inflight.delete(key);
      });
    this.inflight.set(key, job);
    return job;
  }
  run(url, loader) {
    const controller = new AbortController(), { signal } = controller;
    this.running.add(controller);
    const deadline = setTimeout(() => controller.abort(new Error("Request timeout")), JOB_MS);
    return new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      Promise.resolve().then(() => (signal.aborted ? null : loader(url, signal))).then(resolve, reject);
    }).finally(() => {
      clearTimeout(deadline);
      this.running.delete(controller);
    });
  }
  settle(url, res) {
    const key = keyOf(url), kept = this.map.get(key);
    const shown = kept && { state: "ok", card: kept.card };
    if (res?.state === "ok" && res.card && !(res.card.partial && kept && !kept.card.partial)) {
      this.set(url, res.card);
      void this.saveToDisk();
      return res;
    }
    const f = { state: res?.state === "gone" ? "gone" : "error", at: Date.now() };
    this.failures.delete(key);
    this.failures.set(key, f);
    if (this.failures.size > MAX_FAILURES) this.failures.delete(this.failures.keys().next().value);
    if (f.state !== "gone") return shown || f;
    if (this.map.delete(key)) {
      this.dirty = true;
      void this.saveToDisk();
    }
    return f;
  }
  cancel() {
    this.cancelled ||= new Error("Cancelled");
    this.inflight.clear();
    for (const controller of [...this.running]) controller.abort(this.cancelled);
  }
  dispose() {
    this.disposed = true;
    this.cancel();
  }
  expire(urls) {
    for (const url of urls) {
      const key = keyOf(url), e = this.map.get(key);
      if (e) e.fetched = 0;
      this.failures.delete(key);
    }
  }
  clear() {
    this.map.clear();
    this.failures.clear();
    this.dirty = true;
    return this.saveToDisk();
  }
}
module.exports = { OFFLINE_KEY, isOffline, setOffline, CardStore };
