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

function savedSection(saved, name) {
  const section = saved?.v === CACHE_VERSION ? saved[name] : null;
  return section && typeof section === 'object' && !Array.isArray(section) ? section : {};
}

function deadlineError() {
  return new Error('timeout');
}

class CardStore {
  constructor(saved, persist, providers = byId) {
    this.providers = providers;
    this.entries = new Map();
    this.heights = new Map();
    this.failures = new Map();
    this.loading = new Map();
    this.queue = [];
    this.active = 0;
    this.deadlines = new Set();
    this.persist = persist;
    this.limit = DEFAULTS.cacheSize;
    this.staleAfter = DEFAULTS.refreshHours * 3600e3;
    this.offline = false;
    this.app = null;
    this.savedCount = 0;
    this.hydrate(saved);
  }

  hydrate(saved) {
    const entries = Object.entries(savedSection(saved, 'entries'));
    for (const [id, entry] of entries) if (!this.entries.has(id) && this.valid(id, entry)) this.entries.set(id, entry);
    this.savedCount = entries.length;
    for (const [key, height] of Object.entries(savedSection(saved, 'heights'))) {
      if (!this.heights.has(key) && Number.isFinite(height) && height > 0) this.heights.set(key, height);
    }
    while (this.heights.size > MAX_REMEMBERED_HEIGHTS) this.heights.delete(this.heights.keys().next().value);
  }

  static migrate(cache) {
    const entries = {};
    for (const [id, entry] of Object.entries(cache && typeof cache === 'object' ? cache : {})) {
      if (/^\d{1,20}$/.test(id) && entry?.post?.v === SCHEMA && Number.isFinite(entry.fetched)) {
        entries[`x:${id}`] = { data: entry.post, fetched: entry.fetched, used: Number(entry.used) || entry.fetched };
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
    if (entry) {
      entry.used = Date.now();
      const stale = !this.offline && Date.now() - entry.fetched > this.ttl(ref) && !this.recentFailure(ref.id);
      return { state: 'ok', data: entry.data, stale };
    }
    return this.recentFailure(ref.id);
  }

  load(ref, options = {}) {
    if (this.offline) return Promise.resolve({ state: 'offline' });
    const force = Boolean(options?.force);
    if (force) this.failures.delete(ref.id);
    if (this.loading.has(ref.id)) return this.loading.get(ref.id);
    const previous = this.entries.get(ref.id) || null;
    const job = this.schedule(() => this.timed(ref, () => ref.provider.fetch(ref, { app: this.app, previous, force })), ref)
      .then((result) => this.settle(ref, result), () => this.fail(ref, 'error'))
      .finally(() => this.loading.delete(ref.id));
    this.loading.set(ref.id, job);
    return job;
  }

  settle(ref, result) {
    const { id } = ref, now = Date.now(), entry = this.entries.get(id);
    if (result.state === 'connect' || result.state === 'refused') return this.fail(ref, result.state);
    if (result.state === 'gone') {
      if (entry) {
        this.entries.delete(id);
        this.persist();
      }
      return this.fail(ref, 'gone');
    }
    if (result.state === 'same' && entry) {
      entry.fetched = now;
      this.failures.delete(id);
      this.persist();
      return { state: 'ok', data: entry.data };
    }
    if (result.state !== 'ok') return this.fail(ref, 'error');
    if (result.partial && entry && !entry.partial) {
      this.fail(ref, 'error');
      return { state: 'ok', data: entry.data };
    }
    const saved = { data: result.data, fetched: now, used: now };
    if (result.partial) saved.partial = true;
    if (result.etag) saved.etag = result.etag;
    this.entries.set(id, saved);
    this.failures.delete(id);
    this.trim();
    this.persist();
    return { state: 'ok', data: result.data };
  }

  fail(ref, state) {
    const previous = this.failures.get(ref.id);
    const failure = { state, at: Date.now(), count: previous?.state === state ? previous.count + 1 : 1 };
    this.failures.set(ref.id, failure);
    return failure;
  }

  async timed(ref, fetch) {
    const started = Date.now();
    try {
      const result = await fetch();
      this.report?.(Date.now() - started, result.state, null, ref.provider.id);
      return result;
    } catch (error) {
      this.report?.(Date.now() - started, 'error', error, ref.provider.id);
      throw error;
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
        const error = deadlineError();
        if (job.ref) this.report?.(FETCH_JOB_DEADLINE_MS, 'error', error, job.ref.provider.id);
        job.reject(error);
      }, FETCH_JOB_DEADLINE_MS);
      this.deadlines.add(deadline);
      Promise.resolve().then(job.task).then((value) => { if (release()) job.resolve(value); }, (error) => { if (release()) job.reject(error); });
    }
  }

  dispose() {
    this.disposed = true;
    for (const deadline of this.deadlines) clearTimeout(deadline);
    this.deadlines.clear();
    this.queue.length = 0;
  }

  recent() {
    return [...this.entries.entries()].sort((a, b) => b[1].used - a[1].used);
  }

  trim() {
    const keep = Math.max(this.limit, MIN_ENTRIES_IN_MEMORY);
    if (this.entries.size > keep) this.recent().slice(keep).forEach(([id]) => this.entries.delete(id));
    const now = Date.now();
    for (const [id, failure] of this.failures) if (now - failure.at >= retryAfter(failure)) this.failures.delete(id);
    if (this.failures.size > MAX_FAILURES) {
      [...this.failures.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, this.failures.size - MAX_FAILURES)
        .forEach(([id]) => this.failures.delete(id));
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
    this.heights.delete(key);
    this.heights.set(key, height);
    if (this.heights.size > MAX_REMEMBERED_HEIGHTS) this.heights.delete(this.heights.keys().next().value);
    this.persist();
  }

  serialize() {
    const parts = [];
    let size = 0;
    for (const [id, entry] of this.recent().slice(0, this.limit)) {
      const part = `${JSON.stringify(id)}:${JSON.stringify(entry)}`;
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

module.exports = {
  CACHE_VERSION, RETRY_AFTER, RETRY_MAX, GONE_AFTER, CONNECT_RECHECK_MS, MAX_PARALLEL, MAX_FAILURES, FETCH_JOB_DEADLINE_MS,
  CACHE_FILE_MAX_CHARS, MIN_ENTRIES_IN_MEMORY, MAX_REMEMBERED_HEIGHTS, retryAfter, CardStore,
};
