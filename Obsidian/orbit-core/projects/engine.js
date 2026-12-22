"use strict";

const { t } = require("../runtime/i18n");
const { optimisticLayer, optimistic } = require("../ui/optimistic");
const { viewSnapshot } = require("../storage/view-snapshot");
const entities = require("./entities");

const { REPO_RE, repoKey, itemKey, revisionKey, mergeEntity, sameValue } = entities;
const SNAPSHOT_VERSION = 1;
const DEVICE_ID_KEY = "orbit-projects-device";
const MAX_PATCH_BYTES = 200 * 1024;
const LIST_KINDS = Object.freeze(["pulls", "issues"]);
const LIST_STATES = Object.freeze(["open", "closed", "all"]);
const DATA_REASONS = Object.freeze(["lists", "items", "detail", "cards", "inbox", "status"]);
const MAX_LIST_PAGES = 5;
const MAX_ISSUE_SCAN_PAGES = 25;
const MAX_LIST_ITEMS = 500;
const PAGE_CONCURRENCY = 3;
const PAGE_SIZE = 100;
const CARD_REUSE_MS = 3600000;
const CARD_GONE_MS = 600000;
const MAX_SESSION_CARDS = 400;
const REPO_STATE_REUSE_MS = 120000;
const LAST_LOGIN_STORAGE_KEY = "orbit-projects-last-login";
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,255}$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const REVIEW_EVENTS = { APPROVE: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED", COMMENT: "COMMENTED" };
const RESERVES = { core: 300, graphql: 300, search: 5 };
const HTML_TYPE = "application/vnd.github.html+json";
const FULL_TYPE = "application/vnd.github.full+json";

const listKey = (r, k, s) => `${repoKey(r)}|${k}|${s}`;
const errCode = e => String(e?.code || "failed");
const QUIET_FAILURES = Object.freeze(new Set(["not-connected", "offline"]));
const slug = r => repoKey(r).replace(/[^a-z0-9._-]+/g, ".").replace(/^\.+|\.+$/g, "").slice(0, 120) || "repo";
const posInt = k => {
  const n = Number(k);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const remember = (m, k, v, max) => {
  m.delete(k);
  m.set(k, v);
  while (m.size > max) m.delete(m.keys().next().value);
};
const dedupe = (m, k, fn) => {
  if (m.has(k)) return m.get(k);
  const p = Promise.resolve().then(fn).finally(() => {
    if (m.get(k) === p) m.delete(k);
  });
  m.set(k, p);
  return p;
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
      if (typeof f?.patch !== "string" || (kept += f.patch.length) <= MAX_PATCH_BYTES) return f;
      const { patch: _, ...rest } = f;
      return { ...rest, patchDropped: true };
    }),
  };
}

function createProjectsStore({ app, pluginDir, now = () => Date.now(), saveDelayMs = 1000, storageReady = null } = {}) {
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
    if (typeof a?.write !== "function") return;
    if (!dirReady && typeof a.mkdir === "function") {
      try {
        if (typeof a.exists !== "function" || !(await a.exists(dir))) await a.mkdir(dir);
      } catch {}
      dirReady = true;
    }
    try { await a.write(fp, JSON.stringify(payload)); } catch {}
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
  const loadOnce = (p, apply) => {
    if (!p) return Promise.resolve(null);
    if (p.loaded) return Promise.resolve(p);
    return (p.loading ||= readJson(p.file).then(d => {
      if (!p.retired && d?.v === SNAPSHOT_VERSION && d.account === p.account) apply(p, d);
      p.loaded = true;
      p.loading = null;
      return p;
    }));
  };

  async function flush() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const jobs = [];
    for (const p of parts.values()) {
      if (!p.needsSave || p.retired) continue;
      p.needsSave = false;
      const head = { v: SNAPSHOT_VERSION, account: p.account, savedAt: now() };
      if (p.kind === "repo") {
        trimMap(p.entities, 2000, e => Date.parse(e?.updatedAt || "") || e?.number || 0);
        trimMap(p.details, 20, d => +d?.touchedAt || 0);
        trimMap(p.validators, 300, v => +v?.at || 0);
        const details = Object.fromEntries([...p.details].map(([k, d]) => [k, trimDetail(d)]));
        jobs.push([p.file, {
          ...head,
          repo: p.repo,
          entities: Object.fromEntries(p.entities),
          queries: Object.fromEntries(p.queries),
          details,
          validators: Object.fromEntries(p.validators),
        }]);
      } else if (p.kind === "cards") {
        trimMap(p.cards, 600, e => +e?.at || 0);
        jobs.push([p.file, { ...head, cards: Object.fromEntries(p.cards) }]);
      } else if (p.value) {
        jobs.push([p.file, { ...head, ...p.value }]);
      }
    }
    if (jobs.length) {
      flushing = flushing.then(async () => {
        for (const [fp, d] of jobs) await writeJson(fp, d);
      });
    }
    return flushing;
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
      hydrate(p.entities, d.entities, posInt, Boolean);
      for (const [n, row] of p.entities) if (row.checks) p.entities.set(n, mergeEntity(null, row));
      hydrate(p.queries, d.queries, k => k, e => Array.isArray(e?.pages));
      hydrate(p.details, d.details, posInt, Boolean);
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
        const merged = mergeEntity(prev, inc);
        if (prev && sameValue(prev, merged)) continue;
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
    setValidator(repo, url, etag) {
      const p = rp(repo);
      if (!p || !etag) return;
      const prev = p.validators.get(url);
      if (prev?.etag === etag) { prev.at = now(); return; }
      p.validators.set(url, { etag, at: now() });
      mark(p);
    },
    dropValidators(repo, match) {
      const p = rp(repo, false);
      if (!p) return;
      let n = 0;
      for (const u of [...p.validators.keys()]) {
        if (!match || match(u)) { p.validators.delete(u); n++; }
      }
      if (n) mark(p);
    },
    putCard(k, card, etag = "") {
      const p = cp();
      if (!p) return;
      const prev = p.cards.get(k);
      const same = Boolean(prev && sameValue(prev.card, card) && prev.etag === etag);
      p.cards.set(k, { card, etag, at: now() });
      if (!same) mark(p);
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

function createRateTracker({ now = () => Date.now() } = {}) {
  const mk = n => ({ limit: n, remaining: n, resetAt: 0 });
  const res = { core: mk(5000), graphql: mk(5000), search: mk(30) };
  const sec = new Map();
  let offline = false;
  let offlineSince = 0;
  const bOf = n => res[n] || res.core;
  const blockedUntil = (r = "core", g = "default") => {
    const t0 = now();
    const b = bOf(r);
    const s = sec.get(g);
    return Math.max(b.remaining <= 0 && b.resetAt > t0 ? b.resetAt : 0, s?.until > t0 ? s.until : 0);
  };
  return {
    noteHeaders(h, fb = "core") {
      if (!h || typeof h !== "object") return;
      const b = bOf(String(h["x-ratelimit-resource"] || fb).toLowerCase());
      const [l, r, rst] = [+h["x-ratelimit-limit"], +h["x-ratelimit-remaining"], +h["x-ratelimit-reset"]];
      if (l > 0) b.limit = l;
      if (Number.isFinite(r) && r >= 0) b.remaining = r;
      if (rst > 0) b.resetAt = rst * 1000;
    },
    noteGraphQL(rl) {
      if (!rl || typeof rl !== "object") return;
      if (Number.isFinite(+rl.remaining)) res.graphql.remaining = +rl.remaining;
      const p = Date.parse(String(rl.resetAt || ""));
      if (p > 0) res.graphql.resetAt = p;
    },
    noteRateError(e, g = "default") {
      const t0 = now();
      if (e?.limit === "secondary") {
        const ms = sec.get(g)?.ms ? Math.min(sec.get(g).ms * 2, 600000) : 60000;
        sec.set(g, { ms, until: Math.max(+e.reset || 0, t0 + ms) });
        return;
      }
      const b = bOf(String(e?.resource || "core").toLowerCase());
      b.remaining = 0;
      b.resetAt = Math.max(+e?.reset || 0, t0 + 60000);
    },
    noteSuccess(g = "default") {
      offline = false;
      offlineSince = 0;
      sec.delete(g);
    },
    setOnline(v) {
      offline = !v;
      offlineSince = offline ? (offlineSince || now()) : 0;
    },
    blockedUntil,
    allows(r = "core", { background = false, group = "default" } = {}) {
      if ((background && offline) || blockedUntil(r, group) > now()) return false;
      const b = bOf(r);
      if (b.resetAt > 0 && b.resetAt <= now()) b.remaining = b.limit;
      return !background || b.remaining > (RESERVES[r] ?? 300);
    },
    snapshot() {
      const max = Math.max(
        ...Object.keys(res).map(k => blockedUntil(k)),
        ...[...sec.values()].map(s => (s.until > now() ? s.until : 0)),
        0
      );
      return {
        core: { ...res.core },
        graphql: { ...res.graphql },
        search: { ...res.search },
        offline,
        offlineSince,
        blockedUntil: max,
      };
    },
  };
}

async function runPool(items, limit, work) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await work(items[i++]);
  }));
}

const sessionChanged = () => Object.assign(new Error(t("The GitHub connection changed. Check the account and try again.")), { code: "session-changed" });
const emptyList = () => ({ items: null, fetchedAt: 0, complete: false, loading: false, error: null });
const emptyDetail = () => ({
  entity: null, body: null, timeline: null, checks: null, files: null, at: 0,
  reactions: null, threads: null, commits: null, extras: null, failed: [],
  sections: { item: "idle", comments: "idle", reviews: "idle", checks: "idle", files: "idle" },
});

function projectStatus(tracker, graphql, account, connected) {
  const { offline, offlineSince, blockedUntil, ...rate } = tracker.snapshot();
  return { rate, offline, offlineSince, blockedUntil, graphql, account, connected };
}

function afterDispose(name) {
  switch (name) {
    case "account": case "viewer": return "";
    case "connected": case "discardFailed": return false;
    case "lookup": case "item": case "inbox": case "invalidateItem": case "setOnline": return null;
    case "list": return emptyList();
    case "detail": return emptyDetail();
    case "status": return projectStatus(createRateTracker(), "unknown", "", false);
    case "loadList": return Promise.resolve(emptyList());
    case "loadDetail": return Promise.resolve(emptyDetail());
    case "loadFiles": return Promise.resolve([]);
    case "pullStates": return Promise.resolve(new Map());
    case "fetchCard": case "client": case "loadExtras": case "remoteHead": case "reviewRequests": case "preload": case "flush": return Promise.resolve(null);
    default: return Promise.reject(sessionChanged());
  }
}

function createProjectsData(options) {
  const { session, connection } = options;
  const listeners = new Set();
  const pending = new Set();
  let active = null;
  let disposed = false;
  let revision = 0;
  let clearing = null;
  const context = () => (typeof session === "function" ? session() : session) || {};
  const key = s => JSON.stringify([revision, connection.generation?.(), s.actor, s.expectedActor, s.requireActor, s.source, s.apiBase]);
  const retire = () => {
    if (!active) return;
    const old = active;
    active = null;
    old.controller.abort();
    const saved = old.data.dispose().finally(() => pending.delete(saved));
    pending.add(saved);
  };
  function notify(event) {
    for (const fn of [...listeners]) {
      try { fn(event); } catch {}
    }
  }
  function current() {
    const config = { ...context() };
    const id = key(config);
    if (active?.id === id) return active.data;
    retire();
    const controller = new AbortController();
    const valid = () => !disposed && !controller.signal.aborted && id === key(context());
    const data = sessionData({ ...options, session: config, valid, signal: controller.signal, storageReady: clearing?.catch(() => null) });
    active = { id, data, controller };
    data.subscribe(event => { if (valid()) notify(event); });
    return data;
  }
  const api = Object.fromEntries(Object.entries(current()).map(([name, value]) => [name, typeof value === "function"
    ? (...args) => disposed ? afterDispose(name) : current()[name](...args) : value]));
  return Object.freeze({
    ...api,
    subscribe(fn) {
      if (typeof fn !== "function") throw new TypeError("subscribe needs a listener function.");
      if (disposed) return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    clear() {
      if (clearing) return clearing;
      if (disposed) return Promise.reject(sessionChanged());
      const previous = current();
      revision++;
      retire();
      clearing = Promise.all([...pending]).then(() => previous.clear()).then(() => {
        for (const reason of ["lists", "items", "cards", "inbox"]) notify({ reason, keys: [] });
      }).finally(() => { clearing = null; });
      return clearing;
    },
    async dispose() {
      disposed = true;
      listeners.clear();
      retire();
      await Promise.all([...pending, clearing?.catch(() => null)]);
    },
  });
}

const postStorageError = () => Object.assign(new Error(t("Could not save the post on this device; keep your text and try again.")), { code: "post-storage" });

function postBox(app, account, item) {
  const key = `orbit-projects-outbox:${account}:${item}`;
  const active = new Map();
  let last, entries;
  function read() {
    try {
      if (!account) throw postStorageError();
      const raw = app.loadLocalStorage(key) ?? null;
      if (last === raw) return entries;
      const list = raw === null ? [] : JSON.parse(raw);
      if (!Array.isArray(list) || list.some(e => !e?.id || typeof e.body !== "string" || typeof e.unknown !== "boolean"
        || !(e.kind === "comment" || (e.kind === "review" && Object.hasOwn(REVIEW_EVENTS, e.event))))) throw postStorageError();
      last = raw;
      entries = list;
      return entries;
    } catch { throw postStorageError(); }
  }
  function replace(id, entry = null) {
    const next = read().filter(e => e.id !== id);
    if (entry) next.push(entry);
    const raw = next.length ? JSON.stringify(next) : null;
    try {
      app.saveLocalStorage(key, raw);
      if ((app.loadLocalStorage(key) ?? null) !== raw) throw postStorageError();
    } catch { throw postStorageError(); }
    entries = next;
    last = raw;
  }
  return { read, replace, active };
}

function sessionData({ app, connection, session, http, pluginDir, logger = null, now = () => Date.now(), githubHelpers, valid, signal, storageReady }) {
  const { GitHubError, isCardBaseCompatible, loopbackHttpAllowed, parseCardUrl, cardKey, cardSummary } = githubHelpers;
  const db = createProjectsStore({ app, pluginDir, now, storageReady });
  const tracker = createRateTracker({ now });
  const layer = optimisticLayer({ app });
  const listeners = new Set();
  const pendingEvents = new Map();
  const running = new Map();
  const clearables = Array.from({ length: 7 }, () => new Map());
  const [listErrors, sectionStates, listMemo, failedPosts, heads, cardMemo, detailExtras] = clearables;
  let cardsLoading = null;
  let cardsAccount = "";
  let graphqlState = "unknown";
  let flushQueued = false;
  let disposed = false;

  const curSession = () => valid() ? session : {};
  const assertCurrent = () => {
    if (!valid()) throw sessionChanged();
  };
  const checkRepo = r => { if (!REPO_RE.test(String(r || ""))) throw new GitHubError("invalid"); };
  const checkItem = (r, n) => {
    checkRepo(r);
    if (!Number.isInteger(n) || n < 1) throw new GitHubError("invalid");
  };
  const connected = () => {
    const c = curSession();
    return Boolean(c?.source && connection.usable(c.source, c.apiBase, c.actor));
  };
  const entityOf = (repo, n) => db.rp(repo, false)?.entities.get(n) || null;
  const detailOf = (repo, n) => db.rp(repo, false)?.details.get(n) || null;
  const queryOf = (repo, k, s) => db.rp(repo, false)?.queries.get(`${k}:${s}`) || null;
  const overlay = e => (e ? layer.apply(`item:${itemKey(e.repo, e.number)}`, e) : null);
  const setSec = (k, n, v) => {
    const m = sectionStates.get(k) || {};
    m[n] = v;
    sectionStates.set(k, m);
  };

  function syncAccount() {
    const cur = curSession();
    const st = connection.state();
    const login = cur.source ? String(cur.expectedActor || cur.actor || (!cur.requireActor && st.login) || "").toLowerCase() : "";
    const base = String(cur.apiBase || "https://api.github.com").replace(/^https?:\/\//i, "").replace(/\/+$/, "");
    if (db.setAccount(login ? `${login}@${base}` : "")) {
      for (const m of clearables) m.clear();
      cardsLoading = null;
      graphqlState = "unknown";
    }
    return db.account;
  }

  function emit(reason, keys = []) {
    if (disposed) return;
    const set = pendingEvents.get(reason) || new Set();
    pendingEvents.set(reason, set);
    for (const k of Array.isArray(keys) ? keys : [keys]) if (k) set.add(k);
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(() => {
      flushQueued = false;
      if (disposed) return;
      const batch = [...pendingEvents.entries()];
      pendingEvents.clear();
      for (const [r, ks] of batch) {
        for (const fn of [...listeners]) {
          try { fn({ reason: r, keys: [...ks] }); } catch {}
        }
      }
    });
  }

  layer.onChange(({ key }) => {
    if (key.startsWith("item:")) emit("items", key.slice(5));
    else if (key.startsWith("detail:")) emit("detail", key.slice(7));
  });

  async function client({ force = false } = {}) {
    const cur = curSession();
    if (!cur.source) return null;
    const req = typeof http === "function" ? async request => {
      assertCurrent();
      const response = await http({ ...request, signal: request.signal ? AbortSignal.any([request.signal, signal]) : signal });
      assertCurrent();
      return response;
    } : undefined;
    const allow = Boolean(loopbackHttpAllowed?.());
    const state = connection.state();
    if (!state.connected || state.actor !== cur.actor || state.source !== cur.source || state.base !== cur.apiBase
      || (cur.expectedActor || cur.actor) && state.login.toLowerCase() !== (cur.expectedActor || cur.actor).toLowerCase()) {
      const login = await connection.restore({ ...cur, request: req, allowLoopbackHttp: allow, force });
      if (!login) return null;
      assertCurrent();
    }
    syncAccount();
    return connection.client({ request: req, allowLoopbackHttp: allow, rate: tracker });
  }

  async function readyClient(repo) {
    if (repo) await db.ready(repo);
    const gh = await client();
    if (!gh) throw new GitHubError("auth", 401);
    return gh;
  }

  function gate(r = "core", opts = {}) {
    if (tracker.allows(r, opts)) return;
    throw opts.background && tracker.snapshot().offline
      ? new GitHubError("offline")
      : new GitHubError("rate", 429, tracker.blockedUntil(r, opts.group));
  }

  async function guarded(work, group = "default") {
    try {
      const ans = await work();
      assertCurrent();
      if (ans?.headers) tracker.noteHeaders(ans.headers);
      if (ans?.data?.rateLimit) tracker.noteGraphQL(ans.data.rateLimit);
      tracker.noteSuccess(group);
      return ans;
    } catch (e) {
      if (e?.code === "offline") { tracker.setOnline(false); emit("status"); }
      else if (e?.code === "rate") { tracker.noteRateError(e, group); emit("status"); }
      throw e;
    }
  }

  async function getCond(gh, repo, url, { accept, fresh = false, group = `detail:${repo}`, commitValidator = true, signal } = {}) {
    const etag = fresh ? "" : db.rp(repo, false)?.validators.get(url)?.etag || "";
    const a = await guarded(() => gh.conditional(url, { etag, fresh, ...(accept ? { accept } : {}), ...(signal ? { signal } : {}) }), group);
    if (commitValidator && a.etag) db.setValidator(repo, url, a.etag);
    return a;
  }

  async function fetchChecks(gh, repo, sha, { group, fresh = false, safe = false, cachedRuns = null } = {}) {
    if (!sha) return null;
    const rp = gh.repoPath(repo);
    const u1 = gh.url(`${rp}/commits/${sha}/check-runs`, { per_page: PAGE_SIZE });
    const u2 = gh.url(`${rp}/commits/${sha}/status`);
    const ask = (u, forceFresh = fresh) => {
      const p = getCond(gh, repo, u, { fresh: forceFresh, group });
      return safe ? p.catch(() => null) : p;
    };
    let [r1, r2] = await Promise.all([ask(u1), ask(u2)]);
    if (r1?.status === 304 && r2?.status === 304 && (safe || cachedRuns)) return { notMod: true, runs: cachedRuns || [] };
    if (r1?.status === 304 && !cachedRuns) r1 = await ask(u1, true);
    if (r2?.status === 304 && !cachedRuns) r2 = await ask(u2, true);
    const prevRuns = Array.isArray(cachedRuns) ? cachedRuns : [];
    const checkRuns = r1?.status === 304
      ? prevRuns.filter(r => !String(r?.id || "").startsWith("status:"))
      : (r1?.status === 200 && Array.isArray(r1.body?.check_runs) ? r1.body.check_runs.map(entities.slimCheckRun).filter(Boolean) : []);
    const statuses = r2?.status === 304
      ? prevRuns.filter(r => String(r?.id || "").startsWith("status:"))
      : (r2?.status === 200 && Array.isArray(r2.body?.statuses) ? r2.body.statuses.map(entities.slimStatus).filter(Boolean) : []);
    return { notMod: false, runs: [...checkRuns, ...statuses] };
  }

  async function fetchPages(gh, repo, startUrl, maxPages, { accept, background, fresh } = {}) {
    const out = [];
    const pendingValidators = [];
    let url = startUrl;
    for (let pg = 0; url && pg < maxPages; pg++) {
      gate("core", { background, group: `detail:${repo}` });
      let ans = await getCond(gh, repo, url, { accept, fresh: fresh || pg > 0, commitValidator: false });
      if (ans.status === 304) {
        if (pg === 0) return { notModified: true, items: null };
        ans = await getCond(gh, repo, url, { accept, fresh: true, commitValidator: false });
      }
      if (ans.etag) pendingValidators.push([url, ans.etag]);
      if (Array.isArray(ans.body)) out.push(...ans.body);
      url = ans.links?.next || "";
    }
    for (const [u, etag] of pendingValidators) db.setValidator(repo, u, etag);
    return { notModified: false, items: out };
  }

  function list({ repo, kind = "pulls", state = "open" } = {}) {
    syncAccount();
    if (!REPO_RE.test(String(repo || "")) || !LIST_KINDS.includes(kind) || !LIST_STATES.includes(state)) {
      return emptyList();
    }
    const lk = listKey(repo, kind, state);
    if (db.account && !db.rp(repo, false)?.loaded) void db.ready(repo).then(() => emit("lists", lk), () => {});
    const stored = queryOf(repo, kind, state);
    const loading = running.has(`L:${lk}`);
    const error = listErrors.get(lk) || null;
    if (!stored) return { items: null, fetchedAt: 0, complete: false, loading, error };
    const ids = stored.pages.flatMap(p => p.ids || []);
    const memo = listMemo.get(lk);
    let items = memo?.stored === stored && memo.len === ids.length
      && ids.every((id, i) => memo.items[i] === overlay(entityOf(repo, id)))
      ? memo.items
      : null;
    if (!items) {
      items = ids.map(id => overlay(entityOf(repo, id))).filter(Boolean);
      listMemo.set(lk, { stored, len: ids.length, items });
    }
    return { items, fetchedAt: stored.fetchedAt || 0, complete: Boolean(stored.complete), loading, error };
  }

  function loadList({ repo, kind = "pulls", state = "open" } = {}, { fresh = false, background = false, onChunk = null, signal } = {}) {
    checkRepo(repo);
    if (!LIST_KINDS.includes(kind) || !LIST_STATES.includes(state)) throw new GitHubError("invalid");
    syncAccount();
    const lk = listKey(repo, kind, state);
    return dedupe(running, `L:${lk}`, async () => {
      try {
        const gh = await readyClient(repo);
        const stored = queryOf(repo, kind, state);
        const prevPages = stored?.pages || [];
        const pageUrl = p => gh.url(`${gh.repoPath(repo)}/${kind}`, { state, per_page: PAGE_SIZE, page: p });
        const maxPages = kind === "issues" ? MAX_ISSUE_SCAN_PAGES : MAX_LIST_PAGES;
        const changedCards = [];
        const pages = [];
        let collected = 0;

        const fetchPage = async (idx, url) => {
          const prev = prevPages[idx]?.url === url ? prevPages[idx] : null;
          gate("core", { background, group: `list:${repo}` });
          const ans = await guarded(() => gh.conditional(url, { etag: fresh ? "" : prev?.etag || "", ...(signal ? { signal } : {}) }), `list:${repo}`);
          const notMod = ans.status === 304 && Boolean(prev);
          const links = notMod ? (ans.links?.next || ans.links?.last ? ans.links : prev.links) : ans.links;
          let ids;
          if (notMod) {
            ids = prev.ids;
          } else {
            const slim = (Array.isArray(ans.body) ? ans.body : []).map(e => entities.slimItem(e, repo)).filter(Boolean);
            changedCards.push(...db.putEntities(repo, slim));
            ids = (kind === "issues" ? slim.filter(e => e.kind === "issue") : slim).map(e => e.number);
          }
          pages[idx] = { url, etag: ans.etag || (notMod ? prev.etag : ""), links, ids };
          collected += ids.length;
          return { notMod, links, rows: ids.map(id => overlay(entityOf(repo, id))).filter(Boolean) };
        };

        const p1 = await fetchPage(0, pageUrl(1));
        const lastPg = p1.links?.last ? Number(new URL(p1.links.last).searchParams.get("page")) : 0;
        const est = Math.min(maxPages, lastPg > 0 ? lastPg : (p1.links?.next ? 2 : 1));
        let complete = !p1.links?.next;
        if (!complete && collected < MAX_LIST_ITEMS && !p1.notMod) {
          db.putQuery(repo, kind, state, { pages: pages.filter(Boolean), fetchedAt: now(), complete: false });
          emit("lists", lk);
        }
        if (p1.rows.length) onChunk?.(p1.rows, { page: 1, done: 1, total: est });

        const total = kind === "pulls" ? Math.min(MAX_LIST_PAGES, lastPg || MAX_LIST_PAGES) : maxPages;
        let nextUrl = p1.links?.next || "";
        for (let pg = 2; !complete && pg <= total && collected < MAX_LIST_ITEMS && (kind === "pulls" || nextUrl);) {
          const batch = kind === "pulls"
            ? Array.from({ length: Math.min(PAGE_CONCURRENCY, total - pg + 1) }, (_, i) => [pg + i, pageUrl(pg + i)])
            : [[pg, nextUrl]];
          pg += batch.length;
          const resList = await Promise.all(batch.map(async ([n, u]) => [n, await fetchPage(n - 1, u)]));
          for (const [n, rec] of resList) {
            if (rec.rows.length) onChunk?.(rec.rows, { page: n, done: n, total: Math.max(n, kind === "pulls" ? total : est) });
            nextUrl = rec.links?.next || "";
            if (!nextUrl) { complete = true; break; }
          }
        }

        const trimmed = [];
        let budget = MAX_LIST_ITEMS;
        for (const p of pages.filter(Boolean)) {
          if (budget <= 0) { complete = false; break; }
          if (p.ids.length <= budget) { trimmed.push(p); budget -= p.ids.length; }
          else { trimmed.push({ ...p, ids: p.ids.slice(0, budget) }); budget = 0; complete = false; }
        }
        db.putQuery(repo, kind, state, { pages: trimmed, fetchedAt: now(), complete });
        listErrors.delete(lk);
        emit("lists", lk);
        if (changedCards.length) emit("cards", [...new Set(changedCards)]);
        return list({ repo, kind, state });
      } catch (e) {
        if (!background || !queryOf(repo, kind, state)) {
          listErrors.set(lk, { code: errCode(e), message: e?.message || "", at: now() });
        }
        emit("lists", lk);
        throw e;
      }
    });
  }

  function applyStates(repo, states, revisions) {
    const changed = [];
    for (const [n, s] of states) {
      if (!s || revisionKey(entityOf(repo, n)) !== revisions.get(n)) continue;
      const patch = {
        draft: s.draft,
        state: s.state,
        updatedAt: s.updatedAt,
        requested: s.review.requested,
        requestedTeams: s.review.requestedTeams,
        review: s.review,
        checks: s.checks,
        ...(s.state === "open" ? { closedAt: null, mergedAt: null } : {}),
      };
      for (const k of ["mergedAt", "closedAt", "comments", "additions", "deletions", "changedFiles"]) {
        if (s[k] !== undefined && s[k] !== null) patch[k] = s[k];
      }
      const ok = db.patchEntity(repo, n, p => {
        if (s.headSha) patch.head = { ...(p.head || { ref: "" }), sha: s.headSha };
        if (s.base) patch.base = s.base;
        const next = mergeEntity(p, patch);
        return { ...next, merge: { behind: null, state: null, ...next.merge, ...s.merge } };
      });
      if (ok) changed.push(itemKey(repo, n));
    }
    if (changed.length) emit("items", changed);
    return states;
  }

  function pullStates({ repo, numbers = [] } = {}, { background = true } = {}) {
    checkRepo(repo);
    syncAccount();
    const allWanted = [...new Set(numbers)].filter(n => Number.isInteger(n) && n > 0);
    if (!allWanted.length) return Promise.resolve(new Map());
    return dedupe(running, `S:${repoKey(repo)}|${allWanted.join(",")}`, async () => {
      await db.ready(repo);
      const gh = await client();
      if (!gh) return new Map();
      const combined = new Map();
      const group = `states:${repo}`;
      for (let i = 0; i < allWanted.length; i += entities.PULL_STATE_BATCH) {
        const wanted = allWanted.slice(i, i + entities.PULL_STATE_BATCH);
        const revisions = new Map(wanted.map(n => [n, revisionKey(entityOf(repo, n))]));
        const at = now();
        let batchStates = null;
        if (graphqlState !== "unavailable") {
          const ask = async v => {
            gate("graphql", { background, group });
            const q = entities.pullStateQuery(repo, wanted, v);
            return { q, res: await guarded(() => gh.graphql(q.query, q.variables), group) };
          };
          for (const variant of graphqlState === "rollup" ? ["rollup"] : ["counts", "rollup"]) {
            try {
              const { q, res } = await ask(variant);
              if (res.data?.repository == null && res.errors?.length) {
                const types = res.errors.map(e => String(e?.type || "").toUpperCase());
                if (types.includes("RATE_LIMITED")) {
                  const err = new GitHubError("rate", 429);
                  tracker.noteRateError(err, group);
                  emit("status");
                  throw err;
                }
                if (types.includes("FORBIDDEN")) throw new GitHubError("permissions", 403);
              }
              if (variant === "counts" && entities.isSchemaError(res.errors)) { graphqlState = "rollup"; continue; }
              if (graphqlState === "unknown") graphqlState = "available";
              batchStates = entities.parsePullStates(res.data, q.numbers, at);
              break;
            } catch (e) {
              if (e?.status === 404 || e?.code === "access") { graphqlState = "unavailable"; break; }
              if (variant === "counts" && (entities.isSchemaError(e?.graphqlErrors) || e?.code === "invalid")) { graphqlState = "rollup"; continue; }
              throw e;
            }
          }
        }
        if (!batchStates) {
          batchStates = new Map();
          await runPool(wanted, 4, async n => {
            const e = entityOf(repo, n);
            const sha = e?.head?.sha || "";
            const cachedChecks = detailOf(repo, n)?.checks;
            gate("core", { background, group });
            const [revR, chk] = await Promise.all([
              getCond(gh, repo, gh.url(`${gh.repoPath(repo)}/pulls/${n}/reviews`, { per_page: PAGE_SIZE }), { group }).catch(() => null),
              fetchChecks(gh, repo, sha, { group, safe: true, cachedRuns: cachedChecks?.sha === sha ? cachedChecks.runs : null }),
            ]);
            const revs = revR?.status === 200 && Array.isArray(revR.body) ? revR.body.map(entities.slimReview).filter(Boolean) : null;
            const reqMeta = { requested: e?.requested || [], requestedTeams: e?.requestedTeams || [], at };
            batchStates.set(n, {
              draft: Boolean(e?.draft),
              state: e?.state || "open",
              updatedAt: e?.updatedAt || "",
              headSha: sha,
              review: revs ? entities.reviewSummary(revs, reqMeta) : (e?.review || entities.reviewSummary([], reqMeta)),
              checks: chk?.runs?.length ? entities.checksSummary(chk.runs, sha, at) : (e?.checks || entities.checksSummary([], sha, at)),
              merge: e?.merge || { mergeable: "UNKNOWN", behind: null, state: null },
            });
          });
        }
        applyStates(repo, batchStates, revisions);
        for (const [k, v] of batchStates) combined.set(k, v);
      }
      return combined;
    });
  }

  function outbox(key) {
    if (!failedPosts.has(key)) failedPosts.set(key, postBox(app, db.account, key));
    return failedPosts.get(key);
  }

  function postMessage(e) {
    if (e.code === "pull-changed") return pullChanged().message;
    if (e.code === "post-matched") return t("A matching post is on GitHub; your copy was kept and not sent again.");
    if (e.unknown) return t("GitHub may have received this post; Retry checks without sending it again.");
    return t("The post was not sent; your text is saved on this device.");
  }

  function failedFor(key) {
    if (!db.account) return [];
    const box = outbox(key);
    try {
      return box.read().filter(e => !box.active.has(e.id)).map(e => ({ ...e, failed: true, message: postMessage(e) }));
    } catch { return []; }
  }

  function detail({ repo, number } = {}) {
    syncAccount();
    if (!REPO_RE.test(String(repo || "")) || !Number.isInteger(number)) return null;
    const key = itemKey(repo, number);
    const entity = overlay(entityOf(repo, number));
    const s = detailOf(repo, number);
    const tl = s && (Array.isArray(s.comments) || Array.isArray(s.reviews))
      ? [...(s.comments || []), ...(s.reviews || [])].sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")))
      : null;
    const revision = revisionKey(entity);
    const checks = revision && s?.checks?.sha === entity.head.sha ? s.checks : null;
    const files = revision && s?.filesRevision === revision ? s.files : null;
    const comb = layer.apply(`detail:${key}`, { entity, body: s?.body || null, timeline: tl, checks, files });
    const extra = detailExtras.get(key);
    const extras = extra?.revision === revision ? extra : null;
    const map = sectionStates.get(key) || {};
    const mBusy = running.has(`D:${key}|main`);
    const fBusy = running.has(`D:${key}|files:${revision}`);
    const sections = {};
    for (const [n, field, busy] of [
      ["item", "body", mBusy],
      ["comments", "comments", mBusy],
      ["reviews", "reviews", mBusy],
      ["checks", "checks", mBusy],
      ["files", "files", fBusy],
    ]) {
      sections[n] = map[n] || (s?.[field] !== undefined ? "ready" : busy ? "loading" : "idle");
    }
    if (!files && sections.files === "ready") sections.files = fBusy ? "loading" : "idle";
    if (!checks && sections.checks === "ready") sections.checks = mBusy ? "loading" : "idle";
    return {
      entity,
      ...comb,
      at: s?.touchedAt || 0,
      reactions: extras?.reactions || null,
      threads: extras?.threads || null,
      commits: extras?.commits || null,
      extras,
      sections,
      failed: failedFor(key),
    };
  }

  async function loadSection(gh, repo, number, sec, path, slimFn, { maxPages = 5, accept, background, fresh, onData, onDone, revision } = {}) {
    const key = itemKey(repo, number);
    setSec(key, sec, "loading");
    if (sec === "files") emit("detail", key);
    try {
      const res = await fetchPages(gh, repo, gh.url(`${gh.repoPath(repo)}${path}`, { per_page: PAGE_SIZE }), maxPages, { accept, background, fresh });
      if (revision) await verifyPull(gh, repo, number, revision);
      if (!res.notModified && res.items) {
        const arr = res.items.map(slimFn).filter(Boolean);
        db.putDetail(repo, number, { [sec]: arr, ...(revision ? { filesRevision: revisionKey(revision) } : {}) });
        onData?.(arr);
      } else if (!detailOf(repo, number)?.[sec]) {
        db.putDetail(repo, number, { [sec]: [] });
      }
      setSec(key, sec, "ready");
      emit("detail", key);
      onDone?.(sec);
      return detailOf(repo, number)?.[sec] || [];
    } catch (e) {
      if (!revision || revisionKey(entityOf(repo, number)) === revisionKey(revision)) setSec(key, sec, "error");
      emit("detail", key);
      throw e;
    }
  }

  function loadDetail({ repo, number, kind } = {}, { fresh = false, background = false, onSection = null } = {}) {
    checkItem(repo, number);
    syncAccount();
    const key = itemKey(repo, number);
    return dedupe(running, `D:${key}|main`, async () => {
      const gh = await readyClient(repo);
      const known = entityOf(repo, number);
      const rp = gh.repoPath(repo);
      let resolved = kind || known?.kind || "";
      const done = (n, st = "ready") => {
        setSec(key, n, st);
        emit("detail", key);
        if (st === "ready") onSection?.(n);
      };

      const loadItem = async () => {
        setSec(key, "item", "loading");
        const pk = resolved === "pull" ? "pulls" : "issues";
        const ans = await getCond(gh, repo, gh.url(`${rp}/${pk}/${number}`), { accept: HTML_TYPE, fresh });
        if (ans.status === 200 && ans.body) {
          let raw = ans.body;
          if (pk === "issues" && raw.pull_request) {
            resolved = "pull";
            const prAns = await getCond(gh, repo, gh.url(`${rp}/pulls/${number}`), { accept: HTML_TYPE, fresh });
            if (prAns.status === 200 && prAns.body) raw = prAns.body;
          }
          const slim = entities.slimItem(raw, repo);
          if (slim) {
            db.putEntities(repo, [slim]);
            emit("items", key);
          }
          db.putDetail(repo, number, {
            body: { html: typeof raw.body_html === "string" ? raw.body_html : null, text: typeof raw.body === "string" ? raw.body : "" },
          });
        }
        done("item");
        return entityOf(repo, number);
      };

      const loadReviews = () => loadSection(gh, repo, number, "reviews", `/pulls/${number}/reviews`, entities.slimReview, {
        accept: HTML_TYPE,
        background,
        fresh,
        onDone: onSection,
        onData: revs => db.patchEntity(repo, number, e => ({
          ...e,
          review: entities.reviewSummary(revs, { requested: e.requested || [], requestedTeams: e.requestedTeams || [], at: now() }),
        })),
      });

      const loadChecks = async sha => {
        if (!sha) { done("checks"); return; }
        setSec(key, "checks", "loading");
        try {
          const prevChecks = detailOf(repo, number)?.checks;
          const chk = await fetchChecks(gh, repo, sha, {
            group: `detail:${repo}`,
            fresh,
            cachedRuns: prevChecks?.sha === sha ? prevChecks.runs : null,
          });
          if (sha !== entityOf(repo, number)?.head?.sha) return;
          if (chk && !(chk.notMod && prevChecks?.sha === sha)) {
            const summary = entities.checksSummary(chk.runs, sha, now());
            db.putDetail(repo, number, { checks: { sha, summary, runs: chk.runs } });
            db.patchEntity(repo, number, e => ({ ...e, checks: summary }));
            emit("items", key);
          }
          done("checks");
        } catch (e) {
          if (sha === entityOf(repo, number)?.head?.sha) done("checks", "error");
          throw e;
        }
      };

      const startedAsPull = resolved === "pull";
      const itemP = loadItem();
      const tasks = [
        itemP,
        loadSection(gh, repo, number, "comments", `/issues/${number}/comments`, entities.slimComment, { accept: HTML_TYPE, background, fresh, onDone: onSection }),
      ];
      const checked = startedAsPull && known?.head?.sha;
      if (startedAsPull) tasks.push(loadReviews());
      if (checked) tasks.push(loadChecks(checked));
      const outcomes = await Promise.allSettled(tasks);
      const latest = entityOf(repo, number);
      if (latest?.kind === "pull" && (!checked || checked !== latest.head?.sha)) {
        await Promise.allSettled([!startedAsPull && loadReviews(), loadChecks(latest.head?.sha || "")]);
      }
      if (outcomes[0].status === "rejected") { done("item", "error"); throw outcomes[0].reason; }
      return detail({ repo, number });
    });
  }

  const pullChanged = () => Object.assign(new Error(t("The pull request changed or could not be verified; nothing was submitted, so refresh and review it again.")), { code: "pull-changed" });

  async function verifyPull(gh, repo, number, revision) {
    const expected = revisionKey(revision);
    const matches = () => expected && expected === revisionKey(entityOf(repo, number));
    if (!matches()) throw pullChanged();
    const pull = await guarded(() => gh.pull(repo, number, { fresh: true }), `detail:${repo}`);
    if (!matches() || pull?.number !== number) throw pullChanged();
    if (revisionKey(pull) !== expected) {
      const slim = entities.slimItem(pull, repo);
      if (slim?.head?.sha) {
        db.putEntities(repo, [slim]);
        emit("items", itemKey(repo, number));
      }
      throw pullChanged();
    }
    return pull;
  }

  function loadFiles({ repo, number } = {}, { fresh = false } = {}) {
    checkItem(repo, number);
    syncAccount();
    const revision = entityOf(repo, number);
    const key = revisionKey(revision);
    if (!key) return Promise.reject(pullChanged());
    return dedupe(running, `D:${itemKey(repo, number)}|files:${key}`, async () => loadSection(
      await readyClient(repo), repo, number, "files", `/pulls/${number}/files`, entities.slimFile,
      { maxPages: 10, fresh: fresh || detailOf(repo, number)?.filesRevision !== key, revision }
    ));
  }

  async function loadExtras({ repo, number } = {}) {
    checkItem(repo, number);
    if (graphqlState === "unavailable") return null;
    syncAccount();
    const revision = revisionKey(entityOf(repo, number));
    const gh = await client();
    if (typeof gh?.graphql !== "function") return null;
    try {
      const q = entities.pullThreadsQuery(repo, number);
      const parsed = entities.parsePullExtras((await guarded(() => gh.graphql(q.query, q.variables), `extras:${repo}`)).data);
      if (parsed) {
        const current = entityOf(repo, number);
        if (revisionKey(current) !== revision || (revision && parsed.headSha !== current.head.sha)
          || (parsed.baseSha && parsed.baseSha !== current?.base?.sha) || (parsed.baseRef && parsed.baseRef !== current?.base?.ref)) return null;
        const k = itemKey(repo, number);
        remember(detailExtras, k, { ...parsed, revision }, 300);
        emit("detail", k);
      }
      return parsed;
    } catch {
      return null;
    }
  }

  async function checkDelivery(repo, number, box, entry) {
    const gh = await readyClient(null);
    const review = entry.kind === "review";
    const path = review ? `/pulls/${number}/reviews` : `/issues/${number}/comments`;
    const url = gh.url(gh.repoPath(repo) + path, { per_page: PAGE_SIZE, ...(!review ? { sort: "created", direction: "desc" } : {}) });
    const res = await guarded(() => gh.conditional(url, { fresh: true, accept: FULL_TYPE }), "posts");
    const login = connection.state().login?.toLowerCase();
    const match = login && Array.isArray(res.body) && res.body.some(row => row?.id && row.user?.login?.toLowerCase() === login
      && (row.body || "").trim() === entry.body.trim() && (!review || (row.state === entry.state && row.commit_id === entry.sha)));
    const code = match ? "post-matched" : "post-unknown";
    if (box.read().some(e => e.id === entry.id && e.unknown)) {
      box.replace(entry.id, { ...entry, code });
      emit("detail", itemKey(repo, number));
    }
    throw Object.assign(new Error(postMessage({ ...entry, code })), { code });
  }

  function postMutation({ repo, number, pending, patchEntity, writeFn, settledEntity, failMeta, retryId }) {
    syncAccount();
    const key = itemKey(repo, number);
    const box = outbox(key);
    const old = box.read().find(e => (!retryId || e.id === retryId) && e.kind === failMeta.kind && e.event === failMeta.event && e.body === failMeta.body);
    if (retryId && !old) throw new GitHubError("invalid");
    if (old && box.active.has(old.id)) {
      if (old.sha !== failMeta.sha) throw pullChanged();
      return box.active.get(old.id);
    }
    if (old?.unknown) return dedupe(running, `verify:${old.id}`, () => checkDelivery(repo, number, box, old));
    if (old && retryId && old.sha !== failMeta.sha) throw pullChanged();
    pending.id = old?.id || `pending-${require("node:crypto").randomUUID()}`;
    const entry = { id: pending.id, at: pending.at, ...failMeta, unknown: true };
    box.replace(entry.id, entry);
    let posted = null, attempted = false;
    const send = async submit => {
      attempted = true;
      const result = await guarded(submit, "posts");
      if (!result?.id) throw new GitHubError("failed");
      return result;
    };
    const job = optimistic(layer, {
      key: [`detail:${key}`, `item:${key}`],
      patch: (rec, lk) => (lk.startsWith("detail:") ? { ...rec, timeline: [...(rec?.timeline || []), pending] } : patchEntity(rec)),
      write: async () => {
        const gh = await readyClient(null);
        posted = await writeFn(gh, send);
        const f = posted.kind === "review" ? "reviews" : "comments";
        const cur = detailOf(repo, number)?.[f] || [];
        if (!cur.some(x => x.id === posted.id)) db.putDetail(repo, number, { [f]: [...cur, posted] });
        box.replace(entry.id);
        return posted;
      },
      settled: (live, lk) => (lk.startsWith("detail:")
        ? Boolean(posted && (live?.timeline || []).some(e => e.id === posted.id))
        : Boolean(posted) && settledEntity(live)),
    }).catch(e => {
      const refused = e?.status >= 400 && e.status < 500 && e.status !== 408;
      if (valid() && (!attempted || refused)) box.replace(entry.id, { ...entry, unknown: false, code: errCode(e) });
      throw e;
    }).finally(() => {
      box.active.delete(entry.id);
      emit("detail", key);
    });
    box.active.set(entry.id, job);
    return job;
  }

  const ensureCards = () => (cardsLoading && cardsAccount === db.account
    ? cardsLoading
    : (cardsAccount = db.account, cardsLoading = db.cardsReady().then(() => emit("cards")).catch(() => null)));

  function lookup(url) {
    const at = parseCardUrl(url);
    if (!at || !isCardBaseCompatible(curSession().apiBase, { allowLoopbackHttp: loopbackHttpAllowed() })) return null;
    if (!syncAccount()) return null;
    const cp = db.cp(false);
    if (!cp?.loaded) { void ensureCards(); return null; }
    let best = at.kind === "issue" || at.kind === "pull" ? entities.cardOf(entityOf(at.repo, at.number)) : null;
    const stored = cp.cards.get(cardKey(at))?.card || null;
    if (stored && (!best || String(stored.updated || "") > String(best.updated || ""))) best = stored;
    if (!best && at.kind === "commit" && at.sha.length < 40) {
      const pfx = `${at.repo.toLowerCase()}@${at.sha}`;
      for (const [k, e] of cp.cards) if (k.startsWith(pfx)) { best = e.card; break; }
    }
    return best;
  }

  async function fetchCard(url, opts = {}) {
    const at = parseCardUrl(url);
    if (!at || !connected()) return null;
    if (!isCardBaseCompatible(curSession().apiBase, { allowLoopbackHttp: loopbackHttpAllowed() })) {
      return opts?.status ? { state: "mismatch" } : null;
    }
    syncAccount();
    const key = cardKey(at);
    if (!opts?.force) {
      const m = cardMemo.get(key);
      if (m?.gone && now() - m.gone.at < CARD_GONE_MS) return opts?.status ? { state: "gone", status: m.gone.status } : null;
      if (m?.fetchedAt && now() - m.fetchedAt < CARD_REUSE_MS) return lookup(url) || m.card || null;
      syncAccount();
      await ensureCards();
      const s = db.cp(false)?.cards.get(key) || null;
      if (s?.card && now() - (+s.at || 0) < CARD_REUSE_MS) return lookup(url) || s.card;
    }
    if (!valid()) return null;
    const out = await dedupe(running, `C:${key}`, async () => {
      try {
        const gh = await client();
        if (!gh) return { card: null };
        await ensureCards();
        gate("core", { group: "cards" });
        const rp = gh.repoPath(at.repo);
        const path = at.kind === "repo" ? rp : at.kind === "commit" ? `${rp}/commits/${at.sha}` : `${rp}/issues/${at.number}`;
        const s = db.cp(false)?.cards.get(key) || null;
        const ans = await guarded(() => gh.conditional(gh.url(path), { etag: s?.etag || "" }), "cards");
        const card = ans.status === 304 && s ? s.card : cardSummary(ans.body, at);
        if (card) {
          remember(cardMemo, key, { card, fetchedAt: now() }, MAX_SESSION_CARDS);
          db.putCard(key, card, ans.etag || "");
          if (!sameValue(s?.card, card)) emit("cards", at.kind === "repo" ? repoKey(at.repo) : key);
        }
        return { card };
      } catch (e) {
        if (!QUIET_FAILURES.has(errCode(e))) logger?.warn?.("projects.fetch-failed", { code: errCode(e) });
        if (e?.code === "access" && (e.status === 404 || e.status === 410)) {
          remember(cardMemo, key, { gone: { at: now(), status: e.status } }, MAX_SESSION_CARDS);
          return { goneStatus: e.status };
        }
        return { card: null };
      }
    });
    if (!valid()) return null;
    return out?.goneStatus ? (opts?.status ? { state: "gone", status: out.goneStatus } : null) : out?.card || null;
  }

  return Object.freeze({
    reasons: DATA_REASONS,
    subscribe(fn) {
      if (typeof fn !== "function") throw new TypeError("subscribe needs a listener function.");
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    account: () => syncAccount(),
    viewer: () => connection.state().login || "",
    connected,
    client,
    list,
    loadList,
    pullStates,
    item: ({ repo, number } = {}) => {
      syncAccount();
      return REPO_RE.test(String(repo || "")) && Number.isInteger(number) ? overlay(entityOf(repo, number)) : null;
    },
    detail,
    loadDetail,
    loadFiles,
    loadExtras,
    invalidateItem: (repo, n) => db.dropValidators(repo, u => u.includes(`/${n}`) || u.endsWith("/pulls") || u.endsWith("/issues")),
    async comment({ repo, number, body, retryId }) {
      checkItem(repo, number);
      const text = String(body || "");
      if (!text.trim()) throw new Error(t("Write a comment first."));
      const pending = { kind: "comment", author: connection.state().login || "", body: text, at: new Date(now()).toISOString(), pending: true };
      const bump = r => ({ ...r, comments: (+r?.comments || 0) + 1 });
      return postMutation({
        repo,
        number,
        pending,
        retryId,
        failMeta: { kind: "comment", body: text },
        patchEntity: bump,
        settledEntity: () => true,
        writeFn: async (gh, send) => {
          const ans = await send(() => gh.addComment(repo, number, text));
          db.dropValidators(repo, u => u.includes(`/issues/${number}/comments`));
          db.patchEntity(repo, number, bump);
          return entities.slimComment(ans);
        },
      });
    },
    async mergePull({ repo, number, method, revision }) {
      checkItem(repo, number);
      const gh = await readyClient(repo);
      const pull = await verifyPull(gh, repo, number, revision);
      if (pull.state !== "open" || pull.draft) throw pullChanged();
      try {
        const result = await guarded(() => gh.mergePull(repo, number, { method, sha: pull.head.sha }), "posts");
        if (result?.merged !== true) throw new Error(t("GitHub did not merge the pull request."));
      } catch (error) {
        if (error?.status !== 409) throw error;
        await loadDetail({ repo, number, kind: "pull" }, { fresh: true }).catch(() => null);
        throw pullChanged();
      }
    },
    async review({ repo, number, event, body = "", revision, retryId }) {
      checkItem(repo, number);
      const state = REVIEW_EVENTS[event];
      const text = String(body || "");
      if (!state) throw new Error(t("Unknown action."));
      if (!text.trim() && event !== "APPROVE") {
        throw new Error(t(event === "REQUEST_CHANGES" ? "Say what should change." : "Write a comment first."));
      }
      if (!revisionKey(revision)) throw pullChanged();
      const viewer = connection.state().login || "";
      const login = viewer.toLowerCase();
      const known = entityOf(repo, number);
      if (event !== "COMMENT" && known && (known.kind !== "pull" || known.state !== "open" || known.author.toLowerCase() === login)) {
        throw new Error(t("Only an open pull request by someone else can be reviewed here."));
      }
      const pending = { kind: "review", state, author: viewer, body: text, at: new Date(now()).toISOString(), pending: true };
      const opinion = state !== "COMMENTED";
      const applyRev = e => {
        if (revisionKey(e) !== revisionKey(revision)) return e;
        const latest = { ...e?.review?.latest, ...(opinion ? { [login]: state } : {}) };
        const req = (e?.requested || []).filter(n => n.toLowerCase() !== login);
        return {
          ...e,
          requested: req,
          review: entities.reviewSummary(
            Object.entries(latest).map(([author, v]) => ({ author, state: v })),
            { requested: req, requestedTeams: e?.requestedTeams || [], at: now(), participants: [...(e?.review?.reviewedBy || []), login] }
          ),
        };
      };
      return postMutation({
        repo,
        number,
        pending,
        retryId,
        failMeta: { kind: "review", event, state, body: text, sha: revision.head.sha },
        patchEntity: applyRev,
        settledEntity: live => !opinion || live?.review?.latest?.[login] === state,
        writeFn: async (gh, send) => {
          const p = await verifyPull(gh, repo, number, revision);
          if (event !== "COMMENT" && (p.state !== "open" || String(p.user?.login || "").toLowerCase() === login)) {
            throw new Error(t("Only an open pull request by someone else can be reviewed here."));
          }
          const ans = await send(() => gh.review(repo, number, { event, body: text, sha: p.head.sha }));
          db.dropValidators(repo, u => u.includes(`/pulls/${number}/reviews`));
          db.patchEntity(repo, number, applyRev);
          return entities.slimReview(ans);
        },
      });
    },
    discardFailed({ repo, number, id } = {}) {
      syncAccount();
      const k = itemKey(repo, number);
      const box = outbox(k);
      if (box.active.has(id) || !box.read().some(e => e.id === id)) return false;
      box.replace(id);
      emit("detail", k);
      return true;
    },
    lookup,
    fetchCard,
    async remoteHead({ repo, branch } = {}) {
      try {
        checkRepo(repo);
        if (!BRANCH_RE.test(String(branch || "")) || !connected()
          || !isCardBaseCompatible(curSession().apiBase, { allowLoopbackHttp: loopbackHttpAllowed() })
          || !tracker.allows("core", { background: true, group: "heads" })) {
          return null;
        }
        const gh = await client();
        if (!gh) return null;
        const k = `${repoKey(repo)}|${branch}`;
        const prev = heads.get(k);
        const refPath = String(branch).split("/").map(encodeURIComponent).join("/");
        const ans = await guarded(() => gh.conditional(gh.url(`${gh.repoPath(repo)}/git/ref/heads/${refPath}`), { etag: prev?.etag || "" }), "heads");
        const notMod = ans.status === 304 && Boolean(prev);
        const sha = notMod ? prev.sha : String(ans.body?.object?.sha || "");
        if (!SHA_RE.test(sha)) return null;
        heads.set(k, { etag: ans.etag || "", sha });
        return { sha, changed: !notMod, notModified: notMod };
      } catch (e) {
        logger?.warn?.("projects.head-failed", { code: errCode(e) });
        return null;
      }
    },
    inbox() {
      syncAccount();
      const v = db.ip(false)?.value || null;
      if (!v) void db.inboxReady().then(() => emit("inbox"), () => {});
      return v ? { rows: v.rows, fetchedAt: v.fetchedAt } : null;
    },
    reviewRequests({ repos = [] } = {}, { background = true } = {}) {
      return dedupe(running, "inbox", async () => {
        const wanted = [...new Set((Array.isArray(repos) ? repos : []).filter(r => REPO_RE.test(String(r || ""))).map(String))];
        syncAccount();
        const gh = wanted.length && connected() ? await client() : null;
        if (!gh) return null;
        await db.inboxReady();
        const prev = db.ip(false)?.value || null;
        const used = {};
        const rows = new Map();
        for (let i = 0; i < wanted.length; i += 10) {
          const q = ["is:open", "is:pr", "review-requested:@me", "archived:false", ...wanted.slice(i, i + 10).map(r => `repo:${r}`)].join(" ");
          const url = gh.url("/search/issues", { q, per_page: 50, sort: "updated", order: "desc" });
          gate("search", { background, group: "inbox" });
          const st = prev?.validators?.[url];
          const ans = await guarded(() => gh.conditional(url, { etag: st?.etag || "" }), "inbox");
          const found = ans.status === 304 && st
            ? st.rows
            : (Array.isArray(ans.body?.items) ? ans.body.items : []).map(entities.inboxRowOf).filter(Boolean);
          used[url] = { etag: ans.etag || "", rows: found };
          for (const r of found) rows.set(r.id, r);
        }
        const sorted = [...rows.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
        db.putInbox({ rows: sorted, fetchedAt: now(), validators: used });
        if (!sameValue(sorted, prev?.rows || null)) emit("inbox");
        return sorted;
      });
    },
    async preload(repos = []) {
      syncAccount();
      const wanted = [...new Set((Array.isArray(repos) ? repos : []).filter(r => REPO_RE.test(String(r || ""))))];
      await Promise.allSettled([ensureCards(), ...wanted.map(r => db.ready(r))]);
      emit("lists", wanted.map(repoKey));
    },
    status: () => projectStatus(tracker, graphqlState, db.account, connected()),
    setOnline(v) {
      tracker.setOnline(Boolean(v));
      if (v) connection.noteOnline?.();
      emit("status");
    },
    async clear() {
      await db.clear();
      for (const m of clearables) m.clear();
      cardsLoading = null;
      graphqlState = "unknown";
    },
    flush: () => db.flush(),
    async dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      layer.dispose();
      await db.dispose();
    },
  });
}

function createRepoStates({ plugin, now = () => Date.now() }) {
  let account = null;
  let snap = null;
  let model = { repos: {}, validators: {} };
  const running = new Map();
  const touched = new Map();
  const objOf = v => (v && typeof v === "object" && !Array.isArray(v) ? { ...v } : {});
  const norm = s => ({ ...s, fetchedAt: 0, head: { ...s.head, checks: s.head?.checks ? { ...s.head.checks, at: 0 } : null } });

  function sync() {
    const next = plugin.data.account();
    if (next === account) return;
    snap?.dispose();
    account = next;
    snap = next ? viewSnapshot(plugin.app, { plugin: "orbit-projects", view: "repos", account: next, version: 1 }) : null;
    const stored = snap?.read()?.model;
    model = { repos: objOf(stored?.repos), validators: objOf(stored?.validators) };
  }

  const get = repo => (REPO_RE.test(String(repo || "")) ? (sync(), model.repos[repoKey(repo)] || null) : null);

  async function cond(gh, url, fn) {
    const st = model.validators[url];
    const ans = await gh.conditional(url, { etag: st?.etag || "" });
    if (ans.status === 304 && st) return st.value;
    const val = fn(ans.body);
    if (ans.etag) model.validators[url] = { etag: ans.etag, value: val };
    else delete model.validators[url];
    return val;
  }

  const load = (repo, { background = false } = {}) => (!REPO_RE.test(String(repo || "")) ? Promise.resolve(null) : dedupe(running, repoKey(repo), async () => {
    const key = repoKey(repo);
    sync();
    touched.set(key, String(repo));
    const st = plugin.data.status();
    if (background && (st.offline || (Number.isFinite(st.rate?.core?.remaining) && st.rate.core.remaining <= 50))) return get(repo);
    const gh = await plugin.data.client();
    if (!gh) return get(repo);
    const loadedFor = account;
    const base = gh.repoPath(repo);
    const info = await cond(gh, gh.url(base), b => ({
      defaultBranch: String(b?.default_branch || ""),
      private: Boolean(b?.private),
      pushedAt: String(b?.pushed_at || "") || null,
    }));
    const branch = info.defaultBranch || "main";
    const head = await cond(gh, gh.url(`${base}/branches/${branch.split("/").map(encodeURIComponent).join("/")}`), b => ({
      sha: String(b?.commit?.sha || ""),
      at: String(b?.commit?.commit?.committer?.date || b?.commit?.commit?.author?.date || "") || null,
    }));
    let checks = null;
    if (SHA_RE.test(head.sha)) {
      const [runs, statuses] = await Promise.all([
        cond(gh, gh.url(`${base}/commits/${head.sha}/check-runs`, { per_page: PAGE_SIZE }), b => (Array.isArray(b?.check_runs) ? b.check_runs : []).map(entities.slimCheckRun).filter(Boolean)),
        cond(gh, gh.url(`${base}/commits/${head.sha}/status`), b => (Array.isArray(b?.statuses) ? b.statuses : []).map(entities.slimStatus).filter(Boolean)),
      ]);
      checks = entities.checksSummary([...runs, ...statuses], head.sha, now());
    }
    if (account !== loadedFor) return get(repo);
    const state = { repo: String(repo), defaultBranch: branch, private: info.private, pushedAt: info.pushedAt, head: { ...head, checks }, fetchedAt: now() };
    const prev = model.repos[key];
    model.repos[key] = state;
    const ks = Object.keys(model.repos).sort((a, b) => (model.repos[b]?.fetchedAt || 0) - (model.repos[a]?.fetchedAt || 0));
    for (const k of ks.slice(50)) delete model.repos[k];
    const kept = new Set(Object.keys(model.repos));
    for (const u of Object.keys(model.validators)) {
      const m = /\/repos\/([^/]+)\/([^/?]+)/.exec(u);
      const rk = m ? `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`.toLowerCase() : "";
      const cm = /\/commits\/([0-9a-f]{40})\//i.exec(u);
      if (!rk || !kept.has(rk) || (cm && cm[1].toLowerCase() !== String(model.repos[rk]?.head?.sha || "").toLowerCase())) {
        delete model.validators[u];
      }
    }
    snap?.write(model);
    if (!prev || !sameValue(norm(prev), norm(state))) plugin.changed("repos", [key]);
    return state;
  }));

  return {
    get,
    load,
    revalidate: () => (typeof plugin.hasOpenView === "function" && !plugin.hasOpenView()
      ? Promise.resolve([])
      : Promise.allSettled(
        [...touched]
          .filter(([k]) => now() - (model.repos[k]?.fetchedAt || 0) >= REPO_STATE_REUSE_MS)
          .map(([k, orig]) => load(model.repos[k]?.repo || orig, { background: true }))
      )),
    clear() {
      sync();
      model = { repos: {}, validators: {} };
      touched.clear();
      snap?.clear();
    },
    dispose() {
      snap?.dispose();
      snap = null;
    },
  };
}

module.exports = {
  DEVICE_ID_KEY, MAX_PATCH_BYTES, LIST_KINDS, LIST_STATES, DATA_REASONS,
  MAX_LIST_PAGES, MAX_ISSUE_SCAN_PAGES, MAX_LIST_ITEMS, PAGE_CONCURRENCY,
  CARD_REUSE_MS, CARD_GONE_MS, MAX_SESSION_CARDS, REPO_STATE_REUSE_MS,
  LAST_LOGIN_STORAGE_KEY, deviceIdOf, createProjectsStore, createRateTracker,
  createProjectsData, createRepoStates,
};
