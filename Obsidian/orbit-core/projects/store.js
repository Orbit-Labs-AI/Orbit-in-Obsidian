"use strict";

const { repoKey, itemKey, mergeEntity, sameEntity, sameValue } = require("./entities");

const SNAPSHOT_VERSION = 1;
const SNAPSHOT_DIR = "snapshots";
const DEVICE_ID_KEY = "orbit-projects-device";
const MAX_PATCH_BYTES = 200 * 1024;

function deviceIdOf(app) {
  const stored = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(DEVICE_ID_KEY) : "";
  if (typeof stored === "string" && /^[a-z0-9-]{6,40}$/i.test(stored)) return stored;
  let fresh = "";
  try { fresh = require("node:crypto").randomBytes(6).toString("hex"); } catch { fresh = Math.random().toString(16).slice(2, 14).padEnd(12, "0"); }
  try { app?.saveLocalStorage?.(DEVICE_ID_KEY, fresh); } catch {}
  return fresh;
}

const repoSlug = r => repoKey(r).replace(/[^a-z0-9._-]+/g, ".").replace(/^\.+|\.+$/g, "").slice(0, 120) || "repo";
const queryKey = (k, s) => `${k}:${s}`;

function trimMap(map, limit, scoreOf) {
  if (map.size <= limit) return;
  const top = [...map.entries()].sort((a, b) => scoreOf(b[1]) - scoreOf(a[1])).slice(0, limit);
  map.clear();
  for (const [k, v] of top) map.set(k, v);
}

function trimDetail(detail) {
  if (!Array.isArray(detail?.files)) return detail;
  let kept = 0;
  return {
    ...detail,
    files: detail.files.map(f => {
      if (typeof f?.patch !== "string") return f;
      kept += f.patch.length;
      if (kept <= MAX_PATCH_BYTES) return f;
      const { patch: _drop, ...rest } = f;
      return { ...rest, patchDropped: true };
    }),
  };
}

function createProjectsStore({ app, pluginDir, now = () => Date.now(), saveDelayMs = 1000 } = {}) {
  const device = deviceIdOf(app);
  const dir = `${String(pluginDir || ".obsidian/plugins/orbit-projects").replace(/\/+$/, "")}/${SNAPSHOT_DIR}`;
  const pathOf = name => `${dir}/${name}.${device}.json`;
  const repoPath = repo => pathOf(`repo-${repoSlug(repo)}`);
  const partitions = new Map();
  let account = "", cards = null, inbox = null, dirReady = false, writeTimer = null, flushing = Promise.resolve(), disposed = false;
  const adapter = () => app?.vault?.adapter || null;

  async function readJson(filePath) {
    const fs = adapter();
    if (typeof fs?.read !== "function") return null;
    try {
      if (typeof fs.exists === "function" && !(await fs.exists(filePath))) return null;
      const raw = await fs.read(filePath);
      return typeof raw === "string" && raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }

  async function writeJson(filePath, payload) {
    const fs = adapter();
    if (typeof fs?.write !== "function") return;
    if (!dirReady && typeof fs.mkdir === "function") {
      try { if (typeof fs.exists !== "function" || !(await fs.exists(dir))) await fs.mkdir(dir); } catch {}
      dirReady = true;
    }
    try { await fs.write(filePath, JSON.stringify(payload)); } catch {}
  }

  const markChanged = part => {
    if (!part || part.retired || disposed) return;
    part.needsSave = true;
    if (!writeTimer) writeTimer = setTimeout(() => { writeTimer = null; void flush(); }, saveDelayMs);
  };

  function resetMemory() {
    for (const p of partitions.values()) p.retired = true;
    partitions.clear();
    if (cards) cards.retired = true;
    if (inbox) inbox.retired = true;
    cards = null; inbox = null;
  }

  function loadOnce(part, filePath, apply) {
    if (!part) return Promise.resolve(null);
    if (part.loaded) return Promise.resolve(part);
    return (part.loading ||= readJson(filePath).then(data => {
      if (!part.retired && data?.v === SNAPSHOT_VERSION && data.account === part.account) apply(part, data);
      part.loaded = true; part.loading = null;
      return part;
    }));
  }

  function repoPart(repo, create = true) {
    if (!account) return null;
    const key = repoKey(repo);
    let part = partitions.get(key);
    if (!part && create) {
      part = { repo: String(repo), key, account, entities: new Map(), queries: new Map(), details: new Map(), validators: new Map(), loaded: false, loading: null, needsSave: false, retired: false };
      partitions.set(key, part);
    }
    return part || null;
  }

  const cardsPart = () => (account ? (cards ||= { account, cards: new Map(), loaded: false, loading: null, needsSave: false, retired: false }) : null);
  const inboxPart = () => (account ? (inbox ||= { account, value: null, loaded: false, loading: null, needsSave: false, retired: false }) : null);

  async function flush() {
    if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; }
    const jobs = [];
    for (const p of partitions.values()) {
      if (!p.needsSave || p.retired) continue;
      p.needsSave = false;
      trimMap(p.entities, 2000, e => Date.parse(e?.updatedAt || "") || e?.number || 0);
      trimMap(p.details, 20, d => Number(d?.touchedAt) || 0);
      trimMap(p.validators, 300, v => Number(v?.at) || 0);
      const details = {};
      for (const [k, d] of p.details) details[k] = trimDetail(d);
      jobs.push([repoPath(p.repo), { v: SNAPSHOT_VERSION, account: p.account, repo: p.repo, savedAt: now(), entities: Object.fromEntries(p.entities), queries: Object.fromEntries(p.queries), details, validators: Object.fromEntries(p.validators) }]);
    }
    if (cards?.needsSave && !cards.retired) {
      cards.needsSave = false;
      trimMap(cards.cards, 600, e => Number(e?.at) || 0);
      jobs.push([pathOf("cards"), { v: SNAPSHOT_VERSION, account: cards.account, savedAt: now(), cards: Object.fromEntries(cards.cards) }]);
    }
    if (inbox?.needsSave && !inbox.retired && inbox.value) {
      inbox.needsSave = false;
      jobs.push([pathOf("inbox"), { v: SNAPSHOT_VERSION, account: inbox.account, savedAt: now(), ...inbox.value }]);
    }
    if (!jobs.length) return flushing;
    flushing = flushing.then(async () => { for (const [p, data] of jobs) await writeJson(p, data); });
    return flushing;
  }

  return {
    get account() { return account; },
    device, dir,
    setAccount(next) {
      const clean = typeof next === "string" && next.length > 0 && next.length <= 200 ? next : "";
      if (clean === account) return false;
      account = clean; resetMemory(); return true;
    },
    ready: repo => loadOnce(repoPart(repo, true), repoPath(repo), (p, d) => {
      for (const [k, e] of Object.entries(d.entities || {})) { const n = Number(k); if (Number.isInteger(n) && n > 0 && e && !p.entities.has(n)) p.entities.set(n, e); }
      for (const [k, e] of Object.entries(d.queries || {})) if (Array.isArray(e?.pages) && !p.queries.has(k)) p.queries.set(k, e);
      for (const [k, e] of Object.entries(d.details || {})) { const n = Number(k); if (Number.isInteger(n) && n > 0 && e && !p.details.has(n)) p.details.set(n, e); }
      for (const [k, v] of Object.entries(d.validators || {})) if (typeof v?.etag === "string" && !p.validators.has(k)) p.validators.set(k, v);
    }),
    loaded: repo => Boolean(repoPart(repo, false)?.loaded),
    entity: (repo, n) => repoPart(repo, false)?.entities.get(n) || null,
    entities: repo => repoPart(repo, false)?.entities || null,
    putEntities(repo, list) {
      const p = repoPart(repo, true), changed = [];
      if (!p) return changed;
      for (const inc of list) {
        if (!Number.isInteger(inc?.number)) continue;
        const prev = p.entities.get(inc.number), merged = mergeEntity(prev, inc);
        if (prev && sameEntity(prev, merged)) continue;
        p.entities.set(inc.number, merged);
        changed.push(itemKey(p.repo, inc.number));
      }
      if (changed.length) markChanged(p);
      return changed;
    },
    patchEntity(repo, n, fn) {
      const p = repoPart(repo, true), prev = p?.entities.get(n);
      if (!prev) return null;
      const next = fn(prev);
      if (!next || sameEntity(prev, next)) return prev;
      p.entities.set(n, next); markChanged(p); return next;
    },
    query: (repo, kind, state) => repoPart(repo, false)?.queries.get(queryKey(kind, state)) || null,
    putQuery(repo, kind, state, val) {
      const p = repoPart(repo, true);
      if (!p) return false;
      const k = queryKey(kind, state), prev = p.queries.get(k);
      const same = Boolean(prev && prev.complete === val.complete && sameValue(prev.pages, val.pages));
      p.queries.set(k, val);
      if (!same) markChanged(p);
      return !same;
    },
    detail: (repo, n) => repoPart(repo, false)?.details.get(n) || null,
    putDetail(repo, n, patch) {
      const p = repoPart(repo, true);
      if (!p) return null;
      const prev = p.details.get(n) || {}, next = { ...prev, ...patch, touchedAt: now() };
      const { touchedAt: _a, ...pr } = prev, { touchedAt: _b, ...nr } = next;
      p.details.set(n, next);
      if (!sameValue(pr, nr)) markChanged(p);
      return next;
    },
    validator: (repo, url) => repoPart(repo, false)?.validators.get(url)?.etag || "",
    setValidator(repo, url, etag) {
      const p = repoPart(repo, true);
      if (!p || !etag) return;
      const prev = p.validators.get(url);
      if (prev?.etag === etag) { prev.at = now(); return; }
      p.validators.set(url, { etag, at: now() }); markChanged(p);
    },
    dropValidators(repo, match) {
      const p = repoPart(repo, false);
      if (!p) return;
      let n = 0;
      for (const url of [...p.validators.keys()]) if (!match || match(url)) { p.validators.delete(url); n++; }
      if (n) markChanged(p);
    },
    cardsLoaded: () => Boolean(cards?.loaded),
    cardsReady: () => loadOnce(cardsPart(), pathOf("cards"), (p, d) => { for (const [k, e] of Object.entries(d.cards || {})) if (!p.cards.has(k)) p.cards.set(k, e); }),
    card: k => cards?.cards.get(k)?.card || null,
    cardEntry: k => cards?.cards.get(k) || null,
    cardEntries: () => (cards ? [...cards.cards.entries()] : []),
    putCard(k, card, etag = "", at = now()) {
      const p = cardsPart();
      if (!p) return false;
      const prev = p.cards.get(k), next = { card, etag, at }, same = Boolean(prev && sameValue(prev.card, next.card) && prev.etag === next.etag);
      p.cards.set(k, next);
      if (!same) markChanged(p);
      return !same;
    },
    inbox: () => inbox?.value || null,
    inboxReady: () => loadOnce(inboxPart(), pathOf("inbox"), (p, d) => { if (!p.value && Array.isArray(d.rows)) p.value = { rows: d.rows, fetchedAt: Number(d.fetchedAt) || 0, validators: d.validators || {} }; }),
    putInbox(val) {
      const p = inboxPart();
      if (!p) return false;
      const prev = p.value, same = Boolean(prev && sameValue(prev.rows, val.rows) && sameValue(prev.validators, val.validators));
      p.value = val;
      if (!same) markChanged(p);
      return !same;
    },
    flush,
    async clear() {
      resetMemory();
      const fs = adapter();
      if (typeof fs?.list !== "function" || typeof fs?.remove !== "function") return;
      try { for (const f of (await fs.list(dir))?.files || []) if (f.endsWith(`.${device}.json`)) await fs.remove(f).catch(() => null); } catch {}
    },
    async dispose() { const pending = flush(); disposed = true; await pending; },
  };
}

module.exports = { SNAPSHOT_VERSION, SNAPSHOT_DIR, DEVICE_ID_KEY, MAX_PATCH_BYTES, deviceIdOf, createProjectsStore };
