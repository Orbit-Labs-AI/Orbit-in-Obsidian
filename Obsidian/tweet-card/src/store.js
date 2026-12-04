'use strict';

const { DEFAULTS } = require('./settings');
const { SCHEMA } = require('./providers/x');
const { byId } = require('./registry');

const CACHE_VERSION = 3;
const RETRY_AFTER = 60e3;
const RETRY_MAX = 5 * 60e3;
const GONE_AFTER = 3600e3;
const CONNECT_RECHECK_MS = 10 * 60e3;
const MAX_PARALLEL = 4;
const MAX_FAILURES = 500;
const FETCH_JOB_DEADLINE_MS = 20e3;
const CACHE_FILE_MAX_CHARS = 2e6;
const MIN_ENTRIES_IN_MEMORY = 50;
const MAX_REMEMBERED_HEIGHTS = 500;

function retryAfter(failure) {
  if (failure.state === 'gone') return GONE_AFTER;
  if (failure.state === 'connect') return CONNECT_RECHECK_MS;
  return Math.min(RETRY_AFTER * 2 ** ((failure.count || 1) - 1), RETRY_MAX);
}

function savedSection(saved, key) {
  const val = saved?.v === CACHE_VERSION ? saved[key] : null;
  return val && typeof val === 'object' && !Array.isArray(val) ? val : {};
}

class CardStore {
  constructor(saved, persist, providers = byId, persistHeights = null) {
    this.providers = providers;
    this.entries = new Map();
    this.heights = new Map();
    this.failures = new Map();
    this.loading = new Map();
    this.queue = [];
    this.active = 0;
    this.deadlines = new Set();
    this.persist = persist;
    this.persistHeights = persistHeights;
    this.limit = DEFAULTS.cacheSize;
    this.staleAfter = DEFAULTS.refreshHours * 3600e3;
    this.offline = false;
    this.app = null;
    this.savedCount = 0;
    this.hydrate(saved);
  }

  hydrate(saved) {
    const list = Object.entries(savedSection(saved, 'entries'));
    const fresh = list
      .filter(([id, entry]) => !this.entries.has(id) && this.valid(id, entry))
      .sort((a, b) => (a[1].used || 0) - (b[1].used || 0));
    const existing = [...this.entries.entries()];
    this.entries.clear();
    for (const [id, entry] of fresh) this.entries.set(id, entry);
    for (const [id, entry] of existing) this.entries.set(id, entry);
    this.savedCount = list.length;
    for (const [key, height] of Object.entries(savedSection(saved, 'heights'))) {
      if (!this.heights.has(key) && Number.isFinite(height) && height > 0) this.heights.set(key, height);
    }
    while (this.heights.size > MAX_REMEMBERED_HEIGHTS) {
      this.heights.delete(this.heights.keys().next().value);
    }
  }

  static migrate(cache) {
    const entries = {};
    for (const [id, entry] of Object.entries(cache && typeof cache === 'object' ? cache : {})) {
      if (/^\d{1,20}$/.test(id) && entry?.post?.v === SCHEMA && Number.isFinite(entry.fetched)) {
        entries[`x:${id}`] = {
          data: entry.post,
          fetched: entry.fetched,
          used: Number(entry.used) || entry.fetched,
        };
      }
    }
    return { v: CACHE_VERSION, entries };
  }

  valid(id, entry) {
    const provider = this.providers.get(id.slice(0, id.indexOf(':')));
    return Boolean(provider && entry && Number.isFinite(entry.fetched) && provider.valid(entry.data));
  }

  ttl(ref) {
    return ref.provider.ttl?.(ref.key) ?? this.staleAfter;
  }

  recentFailure(id) {
    const failure = this.failures.get(id);
    return failure && Date.now() - failure.at < retryAfter(failure) ? failure : null;
  }

  peek(ref) {
    const entry = this.entries.get(ref.id);
    if (!entry) return this.recentFailure(ref.id);
    entry.used = Date.now();
    this.entries.delete(ref.id);
    this.entries.set(ref.id, entry);
    const stale = !this.offline
      && Date.now() - entry.fetched > this.ttl(ref)
      && !this.recentFailure(ref.id);
    return { state: 'ok', data: entry.data, stale };
  }

  load(ref, opts = {}) {
    if (this.offline) return Promise.resolve({ state: 'offline' });
    const force = Boolean(opts?.force);
    if (force) this.failures.delete(ref.id);
    if (this.loading.has(ref.id)) return this.loading.get(ref.id);
    const previous = this.entries.get(ref.id) || null;
    const job = this.schedule(
      () => this.timed(ref, () => ref.provider.fetch(ref, { app: this.app, store: this, previous, force })),
      ref,
    )
      .then((res) => this.settle(ref, res), () => this.fail(ref, 'error'))
      .finally(() => this.loading.delete(ref.id));
    this.loading.set(ref.id, job);
    return job;
  }

  settle(ref, res) {
    const { id } = ref;
    const now = Date.now();
    const entry = this.entries.get(id);
    if (res.state === 'connect' || res.state === 'refused') return this.fail(ref, res.state);
    if (res.state === 'gone') {
      if (entry) {
        this.entries.delete(id);
        this.persist();
      }
      return this.fail(ref, 'gone');
    }
    if (res.state === 'same' && entry) {
      entry.fetched = now;
      entry.used = now;
      this.entries.delete(id);
      this.entries.set(id, entry);
      this.failures.delete(id);
      this.persist();
      return { state: 'ok', data: entry.data };
    }
    if (res.state !== 'ok') return this.fail(ref, 'error');
    if (res.partial && entry && !entry.partial) {
      this.fail(ref, 'error');
      return { state: 'ok', data: entry.data };
    }
    const saved = {
      data: res.data,
      fetched: now,
      used: now,
      ...(res.partial ? { partial: true } : {}),
      ...(res.etag ? { etag: res.etag } : {}),
    };
    this.entries.delete(id);
    this.entries.set(id, saved);
    this.failures.delete(id);
    this.trim();
    this.persist();
    return { state: 'ok', data: res.data };
  }

  fail(ref, state) {
    const prev = this.failures.get(ref.id);
    const failure = { state, at: Date.now(), count: prev?.state === state ? prev.count + 1 : 1 };
    this.failures.delete(ref.id);
    this.failures.set(ref.id, failure);
    return failure;
  }

  async timed(ref, fn) {
    const t0 = Date.now();
    try {
      const res = await fn();
      this.report?.(Date.now() - t0, res.state, null, ref.provider.id);
      return res;
    } catch (err) {
      this.report?.(Date.now() - t0, 'error', err, ref.provider.id);
      throw err;
    }
  }

  schedule(task, ref = null) {
    return new Promise((resolve, reject) => {
      this.queue.push({ task, resolve, reject, ref });
      this.pump();
    });
  }

  pump() {
    while (!this.disposed && this.active < MAX_PARALLEL && this.queue.length) {
      const job = this.queue.shift();
      this.active += 1;
      let open = true;
      const release = () => {
        if (!open) return false;
        open = false;
        clearTimeout(deadline);
        this.deadlines.delete(deadline);
        this.active -= 1;
        this.pump();
        return true;
      };
      const deadline = setTimeout(() => {
        if (!release()) return;
        const err = new Error('timeout');
        if (job.ref) this.report?.(FETCH_JOB_DEADLINE_MS, 'error', err, job.ref.provider.id);
        job.reject(err);
      }, FETCH_JOB_DEADLINE_MS);
      this.deadlines.add(deadline);
      Promise.resolve()
        .then(job.task)
        .then(
          (val) => {
            if (release()) job.resolve(val);
          },
          (err) => {
            if (release()) job.reject(err);
          },
        );
    }
  }

  dispose() {
    this.disposed = true;
    for (const timer of this.deadlines) clearTimeout(timer);
    this.deadlines.clear();
    this.queue.length = 0;
  }

  trim() {
    const keep = Math.max(this.limit, MIN_ENTRIES_IN_MEMORY);
    while (this.entries.size > keep) this.entries.delete(this.entries.keys().next().value);
    const now = Date.now();
    for (const [id, failure] of this.failures) {
      if (now - failure.at >= retryAfter(failure)) this.failures.delete(id);
    }
    while (this.failures.size > MAX_FAILURES) this.failures.delete(this.failures.keys().next().value);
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
    this.heights.delete(key);
    this.heights.set(key, height);
    if (this.heights.size > MAX_REMEMBERED_HEIGHTS) {
      this.heights.delete(this.heights.keys().next().value);
    }
    if (this.persistHeights) this.persistHeights();
    else this.persist();
  }

  serialize() {
    const parts = [];
    const all = [...this.entries.entries()];
    let size = 0;
    let count = 0;
    for (let i = all.length - 1; i >= 0 && count < this.limit; i -= 1) {
      const part = `${JSON.stringify(all[i][0])}:${JSON.stringify(all[i][1])}`;
      if (size + part.length > CACHE_FILE_MAX_CHARS) break;
      size += part.length + 1;
      parts.push(part);
      count += 1;
    }
    return `{"v":${CACHE_VERSION},"entries":{${parts.join(',')}},"heights":${JSON.stringify(Object.fromEntries(this.heights))}}`;
  }

  toJSON() {
    return JSON.parse(this.serialize());
  }
}

module.exports = {
  CACHE_VERSION,
  RETRY_AFTER,
  RETRY_MAX,
  GONE_AFTER,
  CONNECT_RECHECK_MS,
  MAX_PARALLEL,
  MAX_FAILURES,
  FETCH_JOB_DEADLINE_MS,
  CACHE_FILE_MAX_CHARS,
  MIN_ENTRIES_IN_MEMORY,
  MAX_REMEMBERED_HEIGHTS,
  retryAfter,
  CardStore,
};
