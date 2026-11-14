'use strict';

// The card cache and the request queue. Entries are keyed `<provider>:<key>` and saved in the plugin's own cache.json
// as { v, entries: { id: { data, fetched, used, partial?, etag? } } }, never in data.json, so a cache write cannot
// race Orbit Sync's writes of the team settings.
//
// Failure policy: a failed request is remembered for a minute, then two, four and so on up to an hour, and a cached
// card is not refreshed again while that lasts; a link that is gone (deleted, private) loses its entry and is checked
// again after an hour; a partial answer (X's text-only fallback) never replaces a full entry.

const { DEFAULTS } = require('./settings');
const { SCHEMA } = require('./providers/x');
const { byId } = require('./registry');

const CACHE_VERSION = 3;           // cache.json; data.json's `cache` (Tweet Card up to 0.1.0-dev.4) held X posts only
const RETRY_AFTER = 60e3;          // the first retry after a failed load
const RETRY_MAX = 5 * 60e3;        // cap transient retry backoff at 5 minutes instead of locking for an hour
const GONE_AFTER = 3600e3;         // deleted or private links are re-checked hourly
const MAX_PARALLEL = 4;
const MAX_FAILURES = 500;

function retryAfter(failure) {
  return failure.state === 'gone' ? GONE_AFTER : Math.min(RETRY_AFTER * 2 ** ((failure.count || 1) - 1), RETRY_MAX);
}

class CardStore {
  constructor(saved, persist, providers = byId) {
    this.providers = providers;
    this.entries = new Map();
    const entries = saved?.v === CACHE_VERSION && saved.entries && typeof saved.entries === 'object' ? saved.entries : {};
    for (const [id, entry] of Object.entries(entries)) if (this.valid(id, entry)) this.entries.set(id, entry);
    this.failures = new Map();
    this.loading = new Map();
    this.queue = [];
    this.active = 0;
    this.persist = persist;
    this.limit = DEFAULTS.cacheSize;
    this.staleAfter = DEFAULTS.refreshHours * 3600e3;
    this.offline = false;
    this.app = null;
  }

  // The old cache in data.json ({ <post id>: { post, fetched, used } }) in this store's saved shape.
  static migrate(cache) {
    const entries = {};
    for (const [id, entry] of Object.entries(cache && typeof cache === 'object' ? cache : {})) {
      if (/^\d{1,20}$/.test(id) && entry?.post?.v === SCHEMA && Number.isFinite(entry.fetched)) {
        entries[`x:${id}`] = { data: entry.post, fetched: entry.fetched, used: Number(entry.used) || entry.fetched };
      }
    }
    return { v: CACHE_VERSION, entries };
  }

  // Entries of an unknown provider or of another data schema are dropped.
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

  // Synchronous lookup so cached cards render without a loading flash: { state: 'ok', data, stale }, a recent failure,
  // or null. A stale entry is not fetched here; the caller refreshes it when the card comes near view.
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
    if (!force && this.loading.has(ref.id)) return this.loading.get(ref.id);
    if (force && this.loading.has(ref.id)) return this.loading.get(ref.id);
    const previous = this.entries.get(ref.id) || null;
    const job = this.schedule(() => this.timed(ref, () => ref.provider.fetch(ref, { app: this.app, previous, force })))
      .then((result) => this.settle(ref, result), () => this.fail(ref, 'error'))
      .finally(() => this.loading.delete(ref.id));
    this.loading.set(ref.id, job);
    return job;
  }

  settle(ref, result) {
    const { id } = ref, now = Date.now(), entry = this.entries.get(id);
    // Orbit Projects is not ready to answer for GitHub: nothing is cached, not even a failure.
    if (result.state === 'connect') return result;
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

  // Runs one request; `report` (set by the plugin) hears how long it took and how it ended, without the card's data.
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

  schedule(task) {
    return new Promise((resolve, reject) => {
      this.queue.push({ task, resolve, reject });
      this.pump();
    });
  }

  pump() {
    while (this.active < MAX_PARALLEL && this.queue.length) {
      const { task, resolve, reject } = this.queue.shift();
      this.active += 1;
      task().then(resolve, reject).finally(() => {
        this.active -= 1;
        this.pump();
      });
    }
  }

  recent() {
    return [...this.entries.entries()].sort((a, b) => b[1].used - a[1].used);
  }

  // Memory keeps at least a working set even when nothing is saved to disk; failures past their retry time go.
  trim() {
    const keep = Math.max(this.limit, 50);
    if (this.entries.size > keep) this.recent().slice(keep).forEach(([id]) => this.entries.delete(id));
    const now = Date.now();
    for (const [id, failure] of this.failures) if (now - failure.at >= retryAfter(failure)) this.failures.delete(id);
    if (this.failures.size > MAX_FAILURES) {
      [...this.failures.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, this.failures.size - MAX_FAILURES)
        .forEach(([id]) => this.failures.delete(id));
    }
  }

  forget(ids) {
    for (const id of ids) {
      this.entries.delete(id);
      this.failures.delete(id);
    }
    this.persist();
  }

  clear() {
    this.forget([...this.entries.keys(), ...this.failures.keys()]);
  }

  toJSON() {
    return { v: CACHE_VERSION, entries: Object.fromEntries(this.recent().slice(0, this.limit)) };
  }
}

module.exports = { CACHE_VERSION, RETRY_AFTER, RETRY_MAX, GONE_AFTER, MAX_PARALLEL, retryAfter, CardStore };
