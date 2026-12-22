"use strict";

const { t } = require("../runtime/i18n");
const { repoKey, itemKey, mergeEntity, sameValue } = require("./entities");

const SNAPSHOT_VERSION = 1;
const DEVICE_ID_KEY = "orbit-projects-device";
const MAX_PATCH_BYTES = 200 * 1024;

const slug = r => repoKey(r).replace(/[^a-z0-9._-]+/g, ".");
const posInt = k => {
  const n = Number(k);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const trimMap = (map, limit, score) => {
  if (map.size <= limit) return;
  const top = [...map.entries()].sort((a, b) => score(b[1]) - score(a[1])).slice(0, limit);
  map.clear();
  for (const [k, v] of top) map.set(k, v);
};
const hydrate = (map, obj, keyOf, ok) => {
  for (const [raw, v] of Object.entries(obj || {})) {
    const k = keyOf(raw);
    if (k !== null && !map.has(k) && ok(v)) map.set(k, v);
  }
};

function deviceIdOf(app) {
  const stored = app?.loadLocalStorage?.(DEVICE_ID_KEY);
  if (typeof stored === "string" && /^[a-z0-9-]{6,40}$/i.test(stored)) return stored;
  let fresh = "";
  try {
    fresh = require("node:crypto").randomBytes(6).toString("hex");
  } catch {
    fresh = Math.random().toString(16).slice(2, 14).padEnd(12, "0");
  }
  try { app?.saveLocalStorage?.(DEVICE_ID_KEY, fresh); } catch {}
  return fresh;
}

function trimDetail(d) {
  if (!Array.isArray(d?.files)) return d;
  let kept = 0;
  return {
    ...d,
    files: d.files.map(f => {
      if (typeof f?.patch !== "string" || (kept += Buffer.byteLength(f.patch, "utf8")) <= MAX_PATCH_BYTES) return f;
      const { patch: _, ...rest } = f;
      return { ...rest, patchDropped: true };
    }),
  };
}

function createProjectsStore({ app, pluginDir, now = () => Date.now(), saveDelayMs = 1000, storageReady = null, onError = null } = {}) {
  const device = deviceIdOf(app);
  const dir = `${String(pluginDir || ".obsidian/plugins/orbit-projects").replace(/\/+$/, "")}/snapshots`;
  const pathOf = n => `${dir}/${n}.${device}.json`;
  const parts = new Map();
  let account = "";
  let dirReady = false;
  let timer = null;
  let flushing = Promise.resolve();
  let disposed = false;
  const fs = () => app?.vault?.adapter || null;

  async function readJson(fp) {
    if (storageReady) await storageReady;
    const a = fs();
    if (typeof a?.read !== "function") return null;
    try {
      if (typeof a.exists === "function" && !(await a.exists(fp))) return null;
      const raw = await a.read(fp);
      return typeof raw === "string" && raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  async function writeJson(fp, payload) {
    if (storageReady) await storageReady;
    const a = fs();
    if (!dirReady && typeof a.mkdir === "function") {
      if (typeof a.exists !== "function" || !(await a.exists(dir))) await a.mkdir(dir);
      dirReady = true;
    }
    await a.write(fp, JSON.stringify(payload));
  }

  const mark = p => {
    if (!p || p.retired || disposed) return;
    p.needsSave = true;
    if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        void flush();
      }, saveDelayMs);
    }
  };
  const reset = () => {
    for (const p of parts.values()) p.retired = true;
    parts.clear();
  };
  const part = (id, create, init) => {
    if (!account) return null;
    let p = parts.get(id);
    if (!p && create) {
      p = { id, account, loaded: false, loading: null, needsSave: false, retired: false, ...init() };
      parts.set(id, p);
    }
    return p || null;
  };
  const rp = (repo, create = true) => part(`r:${repoKey(repo)}`, create, () => ({
    kind: "repo",
    repo: String(repo),
    file: pathOf(`repo-${slug(repo)}`),
    entities: new Map(),
    checkedAt: new WeakMap(),
    queries: new Map(),
    details: new Map(),
    validators: new Map(),
  }));
  const cp = (create = true) => part("cards", create, () => ({
    kind: "cards",
    file: pathOf("cards"),
    cards: new Map(),
  }));
  const ip = (create = true) => part("inbox", create, () => ({
    kind: "inbox",
    file: pathOf("inbox"),
    value: null,
  }));
  async function readPart(p) {
    const data = await readJson(p.file);
    if (data || p.kind !== "repo") return data;
    const legacy = slug(p.repo).replace(/^\.+|\.+$/g, "").slice(0, 120) || "repo";
    const file = pathOf(`repo-${legacy}`);
    return file !== p.file ? readJson(file) : null;
  }
  const loadOnce = (p, apply) => {
    if (!p) return Promise.resolve(null);
    if (p.loaded) return Promise.resolve(p);
    return (p.loading ||= readPart(p).then(d => {
      if (!p.retired && d?.v === SNAPSHOT_VERSION && d.account === p.account) apply(p, d);
      p.loaded = true;
      p.loading = null;
      return p;
    }));
  };

  let reported = false;
  async function writeDirty() {
    const jobs = [];
    for (const p of parts.values()) {
      if (!p.needsSave || p.retired) continue;
      p.needsSave = false;
      const head = { v: SNAPSHOT_VERSION, account: p.account, savedAt: now() };
      if (p.kind === "repo") {
        trimMap(p.entities, 2000, e => Date.parse(e?.updatedAt || "") || e?.number || 0);
        trimMap(p.details, 20, d => +d?.touchedAt || 0);
        for (const [url, v] of p.validators) if (v.number && !p.details.has(v.number)) p.validators.delete(url);
        trimMap(p.validators, 300, v => +v?.at || 0);
        const details = Object.fromEntries([...p.details].map(([k, d]) => [k, trimDetail(d)]));
        jobs.push([p, {
          ...head,
          repo: p.repo,
          entities: Object.fromEntries(p.entities),
          queries: Object.fromEntries(p.queries),
          details,
          validators: Object.fromEntries(p.validators),
        }]);
      } else if (p.kind === "cards") {
        trimMap(p.cards, 600, e => +e?.at || 0);
        jobs.push([p, { ...head, cards: Object.fromEntries(p.cards) }]);
      } else if (p.value) {
        jobs.push([p, { ...head, ...p.value }]);
      }
    }
    let failed = false;
    for (const [p, data] of jobs) {
      if (p.retired) continue;
      try {
        await writeJson(p.file, data);
      } catch (error) {
        dirReady = false;
        if (!p.retired) p.needsSave = true;
        if (!reported && !failed) {
          const code = ["EIO", "ENOSPC", "EACCES", "EPERM", "EROFS", "ENOENT"].includes(error?.code) ? error.code : "storage";
          try { onError?.(code); } catch {}
        }
        failed = true;
      }
    }
    if (jobs.length) reported = failed;
  }

  function flush() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    return flushing = flushing.then(writeDirty);
  }

  return {
    get account() { return account; },
    rp,
    cp,
    ip,
    mark,
    setAccount(next) {
      const clean = typeof next === "string" && next.length > 0 && next.length <= 200 ? next : "";
      if (clean === account) return false;
      account = clean;
      reset();
      return true;
    },
    ready: repo => loadOnce(rp(repo), (p, d) => {
      if (repoKey(d.repo) !== repoKey(p.repo)) return;
      hydrate(p.entities, d.entities, posInt, Boolean);
      hydrate(p.queries, d.queries, k => k, e => Array.isArray(e?.pages));
      hydrate(p.details, d.details, posInt, Boolean);
      for (const [n, row] of p.entities) {
        const reviews = p.details.get(n)?.reviews;
        if (row.checks || reviews) p.entities.set(n, mergeEntity(null, row, reviews));
      }
      hydrate(p.validators, d.validators, k => k, v => typeof v?.etag === "string");
    }),
    cardsReady: () => loadOnce(cp(), (p, d) => hydrate(p.cards, d.cards, k => k, Boolean)),
    inboxReady: () => loadOnce(ip(), (p, d) => {
      if (!p.value && Array.isArray(d.rows)) {
        p.value = { rows: d.rows, fetchedAt: +d.fetchedAt || 0, validators: d.validators || {} };
      }
    }),
    putEntities(repo, list) {
      const p = rp(repo);
      const changed = [];
      if (!p) return changed;
      for (const inc of list) {
        if (!Number.isInteger(inc?.number)) continue;
        const prev = p.entities.get(inc.number);
        const merged = mergeEntity(prev, inc, p.details.get(inc.number)?.reviews);
        const unchanged = prev && sameValue(prev, merged);
        p.checkedAt.set(unchanged ? prev : merged, now());
        if (unchanged) continue;
        p.entities.set(inc.number, merged);
        changed.push(itemKey(p.repo, inc.number));
      }
      if (changed.length) mark(p);
      return changed;
    },
    patchEntity(repo, n, fn) {
      const p = rp(repo);
      const prev = p?.entities.get(n);
      const next = prev ? fn(prev) : null;
      if (!next || sameValue(prev, next)) return prev || null;
      p.checkedAt.set(next, p.checkedAt.get(prev) || 0);
      p.entities.set(n, next);
      mark(p);
      return next;
    },
    putQuery(repo, kind, state, val) {
      const p = rp(repo);
      if (!p) return;
      const k = `${kind}:${state}`;
      const prev = p.queries.get(k);
      const same = Boolean(prev && prev.complete === val.complete && sameValue(prev.pages, val.pages));
      p.queries.set(k, val);
      if (!same) mark(p);
    },
    putDetail(repo, n, patch) {
      const p = rp(repo);
      if (!p) return;
      const prev = p.details.get(n) || {};
      const next = { ...prev, ...patch, touchedAt: now() };
      p.details.set(n, next);
      if (!sameValue({ ...prev, touchedAt: 0 }, { ...next, touchedAt: 0 })) mark(p);
    },
    setValidator(repo, url, etag, meta) {
      const p = rp(repo);
      if (!p) return;
      if (!etag) {
        if (p.validators.delete(url)) mark(p);
        return;
      }
      const prev = p.validators.get(url);
      const next = { ...meta, etag, at: now() };
      p.validators.set(url, next);
      if (!prev || !sameValue({ ...prev, at: next.at }, next)) mark(p);
    },
    dropValidators(repo, match) {
      const p = rp(repo, false);
      if (!p) return;
      let n = 0;
      for (const u of [...p.validators.keys()]) {
        if (!match || match(u, p.validators.get(u))) { p.validators.delete(u); n++; }
      }
      if (n) mark(p);
    },
    putCard(k, card, etag = "") {
      const p = cp();
      if (!p) return;
      p.cards.set(k, { card, etag, at: now() });
      mark(p);
    },
    putInbox(val) {
      const p = ip();
      if (!p) return;
      const prev = p.value;
      const same = Boolean(prev && sameValue(prev.rows, val.rows) && sameValue(prev.validators, val.validators));
      p.value = val;
      if (!same) mark(p);
    },
    flush,
    async clear() {
      reset();
      await flushing;
      const a = fs();
      if (typeof a?.list !== "function" || typeof a?.remove !== "function") return;
      try {
        for (const f of (await a.list(dir))?.files || []) {
          if (f.endsWith(`.${device}.json`)) await a.remove(f);
        }
      } catch {
        if (typeof a.exists !== "function" || await a.exists(dir)) throw new Error(t("Some GitHub cache files could not be cleared. Try again."));
      }
    },
    async dispose() {
      const p = flush();
      disposed = true;
      await p;
    },
  };
}

module.exports = { DEVICE_ID_KEY, MAX_PATCH_BYTES, createProjectsStore, deviceIdOf };
