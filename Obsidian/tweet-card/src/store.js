'use strict';

const { DEFAULTS } = require('./settings');
const cacheAge = (at, now) => require('../../orbit-core/runtime/cache-age').cacheAge(at, now);

const CACHE_VERSION = 3;
const RETRY_MAX = 5 * 60e3;
const MAX_PARALLEL = 4;
const FETCH_JOB_DEADLINE_MS = 20e3;
const CACHE_FILE_MAX_CHARS = 2e6;

const touch = (map, k, v) => {
  map.delete(k);
  map.set(k, v);
};

const capMap = (map, max) => {
  while (map.size > max) map.delete(map.keys().next().value);
};

const retryAfter = (f) => (
  f.state === 'gone' ? 3600e3
    : f.state === 'connect' ? 10 * 60e3
    : Math.min(60e3 * 2 ** ((f.count || 1) - 1), RETRY_MAX)
);

const cacheable = (id, entry) => !id.startsWith('github:') || entry?.public === true;

const section = (saved, key) => {
  const val = saved?.v === CACHE_VERSION ? saved[key] : null;
  return val && typeof val === 'object' && !Array.isArray(val) ? val : {};
};

class CardStore {
  constructor(saved, persist, providers = null, persistHeights = null) {
    Object.assign(this, {
      providers, persist, persistHeights,
      entries: new Map(), heights: new Map(), failures: new Map(), loading: new Map(),
      queue: [], active: new Set(),
      limit: DEFAULTS.cacheSize, staleAfter: DEFAULTS.refreshHours * 3600e3, offline: false, app: null, savedCount: 0,
    });
    this.hydrate(saved);
  }

  hydrate(saved) {
    const list = Object.entries(section(saved, 'entries'));
    const fresh = list
      .filter(([id, e]) => !this.entries.has(id) && this.valid(id, e))
      .sort((a, b) => (a[1].used || 0) - (b[1].used || 0));
    const existing = [...this.entries.entries()];
    this.entries.clear();
    for (const [id, e] of [...fresh, ...existing]) this.entries.set(id, e);
    this.savedCount = list.length;
    for (const [k, h] of Object.entries(section(saved, 'heights'))) {
      if (!this.heights.has(k) && Number.isFinite(h) && h > 0) this.heights.set(k, h);
    }
    capMap(this.heights, 500);
    return list.some(([id, entry]) => !cacheable(id, entry));
  }

  valid(id, entry) {
    const prov = (this.providers || require('./registry').byId).get(id.slice(0, id.indexOf(':')));
    return Boolean(prov && entry && cacheable(id, entry) && Number.isFinite(entry.fetched) && prov.valid(entry.data));
  }

  get offline() { return this._offline; }

  set offline(value) {
    this._offline = Boolean(value);
    if (this._offline) this.cancelRequests();
  }

  recentFailure(id, now) {
    const f = this.failures.get(id);
    return f && cacheAge(f.at, now) < retryAfter(f) ? f : null;
  }

  peek(ref) {
    const entry = this.entries.get(ref.id);
    const now = Date.now();
    if (!entry) return this.recentFailure(ref.id, now);
    entry.used = now;
    touch(this.entries, ref.id, entry);
    const ttl = ref.provider.ttl?.(ref.key) ?? this.staleAfter;
    const stale = !this.offline && cacheAge(entry.fetched, now) > ttl && !this.recentFailure(ref.id, now);
    return { state: 'ok', data: entry.data, stale };
  }

  load(ref, opts = {}) {
    if (this.disposed) return Promise.resolve({ state: 'error' });
    if (this.offline) return Promise.resolve({ state: 'offline' });
    const force = Boolean(opts?.force);
    if (force) this.failures.delete(ref.id);
    if (this.loading.has(ref.id)) return this.loading.get(ref.id);
    const previous = this.entries.get(ref.id) || null;
    const current = () => this.loading.get(ref.id) === job;
    const task = async (signal) => {
      if (this.offline || signal.aborted || !current()) return { state: 'error' };
      const t0 = Date.now();
      try {
        const res = await ref.provider.fetch(ref, { app: this.app, store: this, previous, force, signal });
        if (!signal.aborted) this.report?.(Date.now() - t0, res.state, null, ref.provider.id);
        return res;
      } catch (err) {
        if (!signal.aborted) this.report?.(Date.now() - t0, 'error', err, ref.provider.id);
        throw err;
      }
    };
    const job = new Promise((resolve, reject) => {
      this.queue.push({ task, resolve, reject, ref });
      this.pump();
    })
      .catch(() => ({ state: 'error' }))
      .then((res) => current() ? this.settle(ref, res) : { state: this.offline ? 'offline' : 'error' })
      .finally(() => { if (current()) this.loading.delete(ref.id); });
    this.loading.set(ref.id, job);
    return job;
  }

  settle(ref, res) {
    const { id } = ref;
    const now = Date.now();
    const entry = this.entries.get(id);
    if (res.state === 'connect' || res.state === 'refused') return this.fail(ref, res.state);
    if (res.state === 'gone') {
      if (this.entries.delete(id)) this.persist();
      return this.fail(ref, 'gone');
    }
    if (res.state === 'same' && entry) {
      entry.fetched = entry.used = now;
      touch(this.entries, id, entry);
      this.failures.delete(id);
      this.persist();
      return { state: 'ok', data: entry.data };
    }
    if (res.state !== 'ok') return this.fail(ref, 'error');
    if (res.partial && entry && !entry.partial) {
      this.fail(ref, 'error');
      return { state: 'ok', data: entry.data };
    }
    this.failures.delete(id);
    if (!cacheable(id, res)) return { state: 'ok', data: res.data };
    const saved = {
      data: res.data,
      ...(res.public ? { public: true } : {}),
      fetched: now,
      used: now,
      ...(res.partial ? { partial: true } : {}),
      ...(res.etag ? { etag: res.etag } : {}),
    };
    touch(this.entries, id, saved);
    this.trim();
    this.persist();
    return { state: 'ok', data: res.data };
  }

  fail(ref, state) {
    const prev = this.failures.get(ref.id);
    const at = Date.now();
    const repeated = prev?.state === state && Number.isFinite(cacheAge(prev.at, at));
    const failure = { state, at, count: repeated ? prev.count + 1 : 1 };
    touch(this.failures, ref.id, failure);
    return failure;
  }

  pump() {
    while (!this.disposed && !this.offline && this.active.size < MAX_PARALLEL && this.queue.length) {
      const job = this.queue.shift();
      const controller = new AbortController();
      const release = () => {
        if (!this.active.delete(cancel)) return false;
        clearTimeout(deadline);
        this.pump();
        return true;
      };
      const cancel = (err) => {
        if (!release()) return;
        controller.abort(err);
        if (err) this.report?.(FETCH_JOB_DEADLINE_MS, 'error', err, job.ref.provider.id);
        job.reject(err);
      };
      const deadline = setTimeout(() => cancel(new Error('timeout')), FETCH_JOB_DEADLINE_MS);
      this.active.add(cancel);
      Promise.resolve().then(() => job.task(controller.signal)).then(
        (v) => { if (release()) job.resolve(v); },
        (e) => { if (release()) job.reject(e); },
      );
    }
  }

  cancelRequests() {
    this.loading.clear();
    for (const job of this.queue.splice(0)) job.resolve({ state: 'error' });
    for (const cancel of this.active) cancel();
  }

  dispose() {
    this.disposed = true;
    this.cancelRequests();
  }

  trim() {
    capMap(this.entries, Math.max(this.limit, 50));
    const now = Date.now();
    for (const id of this.failures.keys()) {
      if (!this.recentFailure(id, now)) this.failures.delete(id);
    }
    capMap(this.failures, 500);
  }

  invalidateRequests(provider) {
    for (const map of [this.failures, this.loading]) {
      for (const id of map.keys()) if (id.startsWith(`${provider}:`)) map.delete(id);
    }
  }

  forget(ids) {
    let removed = false;
    for (const id of ids) {
      if (this.entries.delete(id)) removed = true;
      this.failures.delete(id);
    }
    if (removed) this.persist();
  }

  clear() {
    this.forget([...this.entries.keys(), ...this.failures.keys()]);
  }

  recordHeight(key, height) {
    if (!(height > 0) || this.heights.get(key) === height) return;
    touch(this.heights, key, height);
    capMap(this.heights, 500);
    (this.persistHeights || this.persist)();
  }

  serialize() {
    const parts = [];
    const all = [...this.entries.entries()];
    let size = 0;
    for (let i = all.length - 1; i >= 0 && parts.length < this.limit; i -= 1) {
      if (!cacheable(...all[i])) continue;
      const part = `${JSON.stringify(all[i][0])}:${JSON.stringify(all[i][1])}`;
      if (size + part.length > CACHE_FILE_MAX_CHARS) break;
      size += part.length + 1;
      parts.push(part);
    }
    return `{"v":${CACHE_VERSION},"entries":{${parts.join(',')}},"heights":${JSON.stringify(Object.fromEntries(this.heights))}}`;
  }

  toJSON() {
    return JSON.parse(this.serialize());
  }
}

module.exports = { CACHE_VERSION, RETRY_MAX, MAX_PARALLEL, FETCH_JOB_DEADLINE_MS, CACHE_FILE_MAX_CHARS, retryAfter, CardStore };
