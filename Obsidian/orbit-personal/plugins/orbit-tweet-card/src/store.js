"use strict";
const { fetchCard } = require("./fetch");
const OFFLINE_KEY = "orbit-cards-offline", SCHEMA = 1, RETRY_MS = 60e3, GONE_MS = 3600e3;
function isOffline(app) {
  try { const v = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(OFFLINE_KEY) : globalThis.localStorage?.getItem?.(OFFLINE_KEY);
  return v === true || v === "true" || v === "1";
  } catch {
    return false;
    }
}
function setOffline(app, on) {
  const flag = Boolean(on);
  try { if (typeof app?.saveLocalStorage === "function") app.saveLocalStorage(OFFLINE_KEY, flag);
  else globalThis.localStorage?.setItem?.(OFFLINE_KEY, flag ? "true" : "false");
  } catch {}
  return flag;
}
class CardStore {
  constructor({ adapter, cachePath = "", limit = 300, ttlMs = 12 * 3600e3 } = {}) {
    this.adapter = adapter; this.cachePath = cachePath; this.limit = limit; this.ttlMs = ttlMs;
    this.map = new Map(); this.failures = new Map(); this.inflight = new Map(); this.writeQueue = Promise.resolve();
  }
  get(key) { const e = this.map.get(key); if (!e) return null; this.map.delete(key); this.map.set(key, e); return e; }
  set(key, card, fetched = Date.now()) {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, { card, fetched });
    while (this.map.size > Math.max(this.limit, 1)) this.map.delete(this.map.keys().next().value);
    this.failures.delete(key);
  }
  peek(key, now = Date.now()) {
    const e = this.get(key); if (e) return { state: "ok", card: e.card, stale: now - e.fetched > this.ttlMs };
    const f = this.failures.get(key); return f && now - f.at < (f.state === "gone" ? GONE_MS : RETRY_MS) ? f : null;
  }
  async loadFromDisk() {
    if (!this.adapter || !this.cachePath) return 0;
    try {
      if (typeof this.adapter.exists === "function" && !(await this.adapter.exists(this.cachePath))) return 0;
      const p = JSON.parse(await this.adapter.read(this.cachePath));
      if (p?.schema !== SCHEMA || !Array.isArray(p.entries)) return 0;
      for (const [k, v] of p.entries) if (typeof k === "string" && v?.card) this.set(k, v.card, Number(v.fetched) || 0);
      return this.map.size;
    } catch { return 0; }
  }
  saveToDisk() {
    if (!this.adapter || !this.cachePath) return Promise.resolve();
    const payload = JSON.stringify({ schema: SCHEMA, entries: [...this.map.entries()].slice(-this.limit) });
    this.writeQueue = this.writeQueue.then(() => this.adapter.write(this.cachePath, payload)).catch(() => {});
    return this.writeQueue;
  }
  async resolve(url, loader = null, { offline = false, force = false, projectsApi = null } = {}) {
    if (!force) { const hit = this.peek(url); if (hit && (hit.state !== "ok" || !hit.stale || offline)) return hit; }
    if (offline) return { state: "offline", url };
    if (this.inflight.has(url)) return this.inflight.get(url);
    const job = Promise.resolve().then(() => (loader || (u => fetchCard(u, { projectsApi })))(url)).then(res => {
      if (res?.state === "ok" && res.card) { this.set(url, res.card); void this.saveToDisk(); return res; }
      const f = { state: res?.state || "error", at: Date.now() }; this.failures.set(url, f); return f;
    }, () => { const f = {
      state: "error", at: Date.now() };
      this.failures.set(url, f);
      return f;
      }).finally(() => this.inflight.delete(url));
    this.inflight.set(url, job);
    return job;
  }
  forget(urls) { for (const u of urls) { this.map.delete(u); this.failures.delete(u); } return this.saveToDisk(); }
  clear() { this.map.clear(); this.failures.clear(); return this.saveToDisk(); }
}
module.exports = { OFFLINE_KEY, isOffline, setOffline, CardStore };
