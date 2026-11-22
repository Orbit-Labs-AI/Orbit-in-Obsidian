"use strict";

const { fileSnapshot, FILE_SNAPSHOT_FOLDER } = require("../../../orbit-core/storage/view-snapshot");
const { newId } = require("../../../orbit-core/runtime/ids");
const { repoKey, mergeEntity } = require("./entities");

const STORE_VERSION = 2;
const STORE_PLUGIN = "orbit-projects";
const MAX_ENTITIES_PER_REPO = 2000;
const MAX_DETAILS_PER_REPO = 20;
const MAX_VALIDATORS_PER_REPO = 300;
const MAX_CARDS = 2000;
const MAX_PERSISTED_PATCH_BYTES = 200 * 1024;
const DEVICE_STORAGE_KEY = "orbit-identity-device";
const DEVICE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const REPO_FILE_PREFIX = "repo-";
const CARDS_FILE = "cards";
const INBOX_FILE = "inbox";

function deviceIdOf(app) {
  try {
    const id = app?.plugins?.plugins?.["orbit-identity"]?.api?.deviceId?.();
    if (DEVICE_PATTERN.test(id || "")) return id;
  } catch {}
  try {
    const stored = app?.loadLocalStorage?.(DEVICE_STORAGE_KEY);
    if (DEVICE_PATTERN.test(stored || "")) return stored;
  } catch {}
  const generated = String(newId()).toLowerCase();
  try { app?.saveLocalStorage?.(DEVICE_STORAGE_KEY, generated); } catch {}
  return generated;
}

const repoFileOf = repo => `${REPO_FILE_PREFIX}${repoKey(repo).replace("/", ".")}`;
const lazy = build => ({ toJSON: build });
const plainModel = model => (model && typeof model.toJSON === "function" ? model.toJSON() : model);

function persistedDetail(number, detail) {
  const files = Array.isArray(detail.files)
    ? detail.files.map(file => (typeof file.patch === "string" && file.patch.length > MAX_PERSISTED_PATCH_BYTES ? { ...file, patch: undefined, patchDropped: true } : file))
    : detail.files;
  return { ...detail, number, files };
}

function createStore({ app, plugin = STORE_PLUGIN, device = () => deviceIdOf(app), now = () => Date.now(), snapshots = fileSnapshot } = {}) {
  let account = "";
  let parts = new Map();
  let cards = null;
  let inbox = null;
  let deviceId = "";
  const deviceOf = () => (deviceId ||= String(device() || "unknown"));
  const open = name => snapshots(app, { plugin, name, version: STORE_VERSION, account, device: deviceOf() });

  function markDirty(part) {
    if (part.retired || !part.loaded) return;
    part.revision++;
    part.snapshot.write(part.model);
  }

  function serializePart(part) {
    const queries = {};
    for (const [key, query] of part.queries) queries[key] = { pages: query.pages, fetchedAt: query.fetchedAt, complete: query.complete };
    const validators = {};
    for (const [url, entry] of part.validators) validators[url] = entry;
    return {
      repo: part.repo,
      entities: [...part.entities.values()],
      queries,
      validators,
      details: [...part.details].map(([number, detail]) => persistedDetail(number, detail)),
    };
  }

  function hydrate(part, raw) {
    const model = plainModel(raw);
    if (!model || typeof model !== "object") return;
    for (const entity of Array.isArray(model.entities) ? model.entities : []) {
      if (!entity || !Number.isInteger(entity.number)) continue;
      part.entities.set(entity.number, mergeEntity(entity, part.entities.get(entity.number) || entity));
    }
    for (const [key, query] of Object.entries(model.queries && typeof model.queries === "object" ? model.queries : {})) {
      if (part.queries.has(key) || !query || !Array.isArray(query.pages)) continue;
      const pages = query.pages.filter(page => page && typeof page.url === "string" && Array.isArray(page.ids));
      part.queries.set(key, { pages, ids: pages.flatMap(page => page.ids), fetchedAt: Number(query.fetchedAt) || 0, complete: Boolean(query.complete), revision: 1 });
    }
    for (const [url, entry] of Object.entries(model.validators && typeof model.validators === "object" ? model.validators : {})) {
      if (!part.validators.has(url) && entry && typeof entry.etag === "string") part.validators.set(url, entry);
    }
    for (const detail of Array.isArray(model.details) ? model.details : []) {
      if (detail && Number.isInteger(detail.number) && !part.details.has(detail.number)) part.details.set(detail.number, detail);
    }
  }

  function partition(repo) {
    const key = repoKey(repo);
    let part = parts.get(key);
    if (!part) {
      part = { key, repo: String(repo), loaded: false, loading: null, retired: false, revision: 0, entities: new Map(), queries: new Map(), validators: new Map(), details: new Map(), snapshot: null };
      part.model = lazy(() => serializePart(part));
      parts.set(key, part);
    }
    return part;
  }

  function ready(repo) {
    const part = partition(repo);
    if (part.loaded) return Promise.resolve(part);
    part.loading ||= (async () => {
      part.snapshot = open(repoFileOf(repo));
      let stored = null;
      try { stored = await part.snapshot.read(); } catch { stored = null; }
      if (part.retired) return part;
      hydrate(part, stored?.model);
      part.loaded = true;
      part.revision++;
      return part;
    })();
    return part.loading;
  }

  function enforceEntityBudget(part) {
    if (part.entities.size <= MAX_ENTITIES_PER_REPO) return;
    const referenced = new Set(part.details.keys());
    for (const query of part.queries.values()) for (const id of query.ids) referenced.add(id);
    const candidates = [...part.entities.values()].filter(entity => !referenced.has(entity.number)).sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)));
    for (const entity of candidates) {
      if (part.entities.size <= MAX_ENTITIES_PER_REPO) break;
      part.entities.delete(entity.number);
    }
  }

  function cardsReady() {
    if (cards?.loaded) return Promise.resolve(cards);
    if (!cards) cards = { loaded: false, loading: null, map: new Map(), snapshot: null, retired: false };
    const current = cards;
    current.loading ||= (async () => {
      current.snapshot = open(CARDS_FILE);
      let stored = null;
      try { stored = await current.snapshot.read(); } catch { stored = null; }
      if (current.retired) return current;
      for (const [key, entry] of Object.entries(plainModel(stored?.model)?.cards || {})) if (!current.map.has(key) && entry?.card) current.map.set(key, entry);
      current.loaded = true;
      current.model = lazy(() => ({ cards: Object.fromEntries(current.map) }));
      return current;
    })();
    return current.loading;
  }

  function inboxReady() {
    if (inbox?.loaded) return Promise.resolve(inbox);
    if (!inbox) inbox = { loaded: false, loading: null, value: null, snapshot: null, retired: false };
    const current = inbox;
    current.loading ||= (async () => {
      current.snapshot = open(INBOX_FILE);
      let stored = null;
      try { stored = await current.snapshot.read(); } catch { stored = null; }
      if (current.retired) return current;
      const model = plainModel(stored?.model);
      if (!current.value && model && Array.isArray(model.rows)) current.value = model;
      current.loaded = true;
      return current;
    })();
    return current.loading;
  }

  async function retireAll() {
    const flushes = [];
    for (const part of parts.values()) { part.retired = true; if (part.snapshot) flushes.push(part.snapshot.dispose()); }
    if (cards) { cards.retired = true; if (cards.snapshot) flushes.push(cards.snapshot.dispose()); }
    if (inbox) { inbox.retired = true; if (inbox.snapshot) flushes.push(inbox.snapshot.dispose()); }
    parts = new Map(); cards = null; inbox = null;
    await Promise.allSettled(flushes);
  }

  return {
    get account() { return account; },
    use(next) {
      const value = String(next || "");
      if (value === account) return false;
      void retireAll();
      account = value;
      return true;
    },
    partition,
    ready,
    loaded: repo => Boolean(parts.get(repoKey(repo))?.loaded),
    revision: repo => parts.get(repoKey(repo))?.revision || 0,
    loadedPartitions: () => [...parts.values()].filter(part => part.loaded && !part.retired),
    entity(repo, number) { return parts.get(repoKey(repo))?.entities.get(number) || null; },
    putEntities(repo, list) {
      const part = partition(repo);
      const changed = [];
      for (const next of list) {
        if (!next) continue;
        const previous = part.entities.get(next.number);
        const merged = mergeEntity(previous, next);
        if (previous && JSON.stringify(previous) === JSON.stringify(merged)) continue;
        part.entities.set(next.number, merged);
        changed.push(next.number);
      }
      if (changed.length) { enforceEntityBudget(part); markDirty(part); }
      return changed;
    },
    patchEntity(repo, number, patch) {
      const part = partition(repo);
      const previous = part.entities.get(number);
      if (!previous) return null;
      const next = typeof patch === "function" ? patch(previous) : { ...previous, ...patch };
      if (JSON.stringify(previous) === JSON.stringify(next)) return previous;
      part.entities.set(number, next);
      markDirty(part);
      return next;
    },
    query(repo, kind, state) { return parts.get(repoKey(repo))?.queries.get(`${kind}|${state}`) || null; },
    putQuery(repo, kind, state, { pages, fetchedAt, complete }) {
      const part = partition(repo);
      const key = `${kind}|${state}`;
      const previous = part.queries.get(key);
      const same = previous && previous.complete === complete && JSON.stringify(previous.pages) === JSON.stringify(pages);
      if (same) {
        previous.fetchedAt = fetchedAt;
        markDirty(part);
        return { query: previous, changed: false };
      }
      const query = { pages, ids: pages.flatMap(page => page.ids), fetchedAt, complete, revision: (previous?.revision || 0) + 1 };
      part.queries.set(key, query);
      markDirty(part);
      return { query, changed: true };
    },
    touchQuery(repo, kind, state, fetchedAt) {
      const part = partition(repo);
      const query = part.queries.get(`${kind}|${state}`);
      if (!query) return null;
      query.fetchedAt = fetchedAt;
      markDirty(part);
      return query;
    },
    validator(repo, url) { return parts.get(repoKey(repo))?.validators.get(url) || null; },
    putValidator(repo, url, entry) {
      const part = partition(repo);
      part.validators.delete(url);
      part.validators.set(url, { etag: String(entry.etag || ""), value: entry.value, at: now(), ...(entry.links ? { links: { next: entry.links.next || null, last: entry.links.last || null } } : {}) });
      while (part.validators.size > MAX_VALIDATORS_PER_REPO) part.validators.delete(part.validators.keys().next().value);
      markDirty(part);
    },
    dropValidators(repo, predicate) {
      const part = parts.get(repoKey(repo));
      if (!part) return;
      let dropped = false;
      for (const url of [...part.validators.keys()]) if (predicate(url)) { part.validators.delete(url); dropped = true; }
      if (dropped) markDirty(part);
    },
    detail(repo, number) { return parts.get(repoKey(repo))?.details.get(number) || null; },
    putDetail(repo, number, detail) {
      const part = partition(repo);
      part.details.delete(number);
      part.details.set(number, { ...detail, usedAt: now() });
      while (part.details.size > MAX_DETAILS_PER_REPO) part.details.delete(part.details.keys().next().value);
      markDirty(part);
      return part.details.get(number);
    },
    cardsReady,
    cardsLoaded: () => Boolean(cards?.loaded),
    card(key) { return cards?.map.get(key)?.card || null; },
    cardEntry(key) { return cards?.map.get(key) || null; },
    cardEntries() { return cards?.loaded ? cards.map : new Map(); },
    putCard(key, card, etag = "", at = now()) {
      if (!cards?.loaded) return;
      cards.map.delete(key);
      cards.map.set(key, { card, at: Number.isFinite(at) ? at : 0, ...(etag ? { etag: String(etag) } : {}) });
      while (cards.map.size > MAX_CARDS) cards.map.delete(cards.map.keys().next().value);
      if (!cards.retired) cards.snapshot.write(cards.model);
    },
    inboxReady,
    inbox: () => (inbox?.loaded ? inbox.value : null),
    putInbox(value) {
      if (!inbox?.loaded || inbox.retired) return;
      inbox.value = value;
      inbox.snapshot.write(value);
    },
    async flush() {
      const waits = [];
      for (const part of parts.values()) if (part.snapshot) waits.push(part.snapshot.flush());
      if (cards?.snapshot) waits.push(cards.snapshot.flush());
      if (inbox?.snapshot) waits.push(inbox.snapshot.flush());
      await Promise.allSettled(waits);
    },
    dispose: () => retireAll(),
    async clear() {
      const known = [...parts.values()].map(part => part.snapshot).concat(cards?.snapshot || [], inbox?.snapshot || []).filter(Boolean);
      for (const part of parts.values()) part.retired = true;
      parts = new Map(); cards = null; inbox = null;
      await Promise.allSettled(known.map(snapshot => snapshot.clear()));
      const adapter = app?.vault?.adapter;
      const configDir = typeof app?.vault?.configDir === "string" && app.vault.configDir ? app.vault.configDir : ".obsidian";
      const folder = `${configDir}/plugins/${plugin}/${FILE_SNAPSHOT_FOLDER}`;
      if (typeof adapter?.list !== "function" || typeof adapter?.remove !== "function") return;
      let listing = null;
      try { listing = await adapter.list(folder); } catch { listing = null; }
      const suffix = `.${deviceOf()}.json`;
      for (const path of listing?.files || []) {
        const name = String(path).slice(String(path).lastIndexOf("/") + 1);
        if (!name.endsWith(suffix)) continue;
        const base = name.slice(0, -suffix.length);
        if (base.startsWith(REPO_FILE_PREFIX) || base === CARDS_FILE || base === INBOX_FILE) {
          try { await adapter.remove(path); } catch {}
        }
      }
    },
  };
}

module.exports = {
  STORE_VERSION,
  MAX_ENTITIES_PER_REPO,
  MAX_DETAILS_PER_REPO,
  MAX_VALIDATORS_PER_REPO,
  MAX_CARDS,
  MAX_PERSISTED_PATCH_BYTES,
  DEVICE_STORAGE_KEY,
  deviceIdOf,
  repoFileOf,
  createStore,
};
