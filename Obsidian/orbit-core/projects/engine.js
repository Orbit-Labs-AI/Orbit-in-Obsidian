"use strict";

const { t } = require("../runtime/i18n");
const { cacheAge } = require("../runtime/cache-age");
const { optimisticLayer, optimistic } = require("../ui/optimistic");
const entities = require("./entities");
const { conditional, incomplete, readPages } = require("./pages");
const { createRateTracker } = require("./rate");
const { PAGE_SIZE, REPO_STATE_REUSE_MS, SHA_RE, createRepoStates, dedupe, readChecks } = require("./repo-states");
const { DEVICE_ID_KEY, MAX_PATCH_BYTES, createProjectsStore, deviceIdOf } = require("./store");

const { REPO_RE, repoKey, itemKey, revisionKey, mergeEntity, sameValue } = entities;
const LIST_KINDS = Object.freeze(["pulls", "issues"]);
const LIST_STATES = Object.freeze(["open", "closed", "all"]);
const DATA_REASONS = Object.freeze(["lists", "items", "detail", "cards", "inbox", "status"]);
const MAX_LIST_PAGES = 5;
const MAX_ISSUE_SCAN_PAGES = 25;
const MAX_LIST_ITEMS = 500;
const PAGE_CONCURRENCY = 3;
const INBOX_GROUP = 6;
const INBOX_LIMIT = 200;
const SEARCH_PAGE_SIZE = 50;
const CARD_REUSE_MS = 3600000;
const CARD_GONE_MS = 600000;
const MAX_SESSION_CARDS = 400;
const LAST_LOGIN_STORAGE_KEY = "orbit-projects-last-login";
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,255}$/;
const REVIEW_EVENTS = { APPROVE: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED", COMMENT: "COMMENTED" };
const HTML_TYPE = "application/vnd.github.html+json";
const FULL_TYPE = "application/vnd.github.full+json";

const listKey = (r, k, s) => `${repoKey(r)}|${k}|${s}`;
const errCode = e => String(e?.code || "failed");
const QUIET_FAILURES = Object.freeze(new Set(["not-connected", "offline"]));
const unanswered = e => ["offline", "rate", "not-connected"].includes(errCode(e));
const mayPass = e => unanswered(e) || errCode(e) === "failed" || Boolean(e.graphqlErrors?.every(error => !error.type));
const quietMiss = (e, background) => background && unanswered(e);

const remember = (m, k, v, max) => {
  m.delete(k);
  m.set(k, v);
  while (m.size > max) m.delete(m.keys().next().value);
};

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
  reactions: null, threads: null, commits: null, extras: null, failed: [], truncated: [], stale: [],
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
    case "loadExtras": return Promise.resolve("unavailable");
    case "fetchCard": case "client": case "remoteHead": case "reviewRequests": case "preload": case "flush": return Promise.resolve(null);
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
    const storageReady = pending.size || clearing ? Promise.allSettled([...pending, clearing]) : null;
    const data = sessionData({ ...options, session: config, valid, signal: controller.signal, storageReady });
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

function sessionData({ app, connection, session, http, pluginDir, logger = null, now = () => Date.now(), githubHelpers, valid, signal, storageReady, onCacheError }) {
  const { GitHubError, retryDelay, retryPending, isCardBaseCompatible, loopbackHttpAllowed, parseCardUrl, cardKey, cardSummary } = githubHelpers;
  const db = createProjectsStore({
    app, pluginDir, now, storageReady,
    onError(code) {
      logger?.warn?.("projects.cache-failed", { code });
      if (valid()) onCacheError?.();
    },
  });
  const tracker = createRateTracker({ now, retryDelay, retryPending });
  const layer = optimisticLayer({ app });
  const listeners = new Set();
  const pendingEvents = new Map();
  const running = new Map();
  const clearables = Array.from({ length: 10 }, () => new Map());
  const [listErrors, sectionStates, listMemo, failedPosts, heads, cardMemo, detailExtras, previews, statePages, missedCards] = clearables;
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
  const askableCards = () => tracker.refusal("core", { background: true, group: "cards" }) ? [] : [...missedCards.keys()];
  const backOnline = () => {
    const cards = askableCards();
    for (const name of cards) missedCards.delete(name);
    emit("status", cards);
  };
  const answered = () => { if (tracker.noteAnswer() || askableCards().length) backOnline(); };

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

  async function client({ force = false, background = false, group = "default" } = {}) {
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
      gate("core", { background, group });
      let replied = false;
      const checkLogin = req && (async request => {
        const response = await req(request);
        if (response?.status) {
          replied = true;
          tracker.noteHeaders(response.headers);
        }
        return response;
      });
      const retry = force || (!background && connection.problem?.()?.transient);
      const login = await connection.restore({ ...cur, request: checkLogin, allowLoopbackHttp: allow, force: retry });
      assertCurrent();
      if (!login) {
        const problem = connection.problem?.();
        if (problem?.code === "rate") tracker.noteRateError({ reset: problem.until });
        if (problem?.code === "offline") tracker.noteOffline(problem.until);
        else if (replied) answered();
        if (problem?.transient) emit("status");
        return null;
      }
      answered();
    }
    syncAccount();
    const rate = {
      noteHeaders: tracker.noteHeaders,
      request(resource, work) {
        gate(resource, { background, group });
        return guarded(work, group);
      },
    };
    return connection.client({ request: req, allowLoopbackHttp: allow, rate });
  }

  async function readyClient(repo, options) {
    if (repo) await db.ready(repo);
    const gh = await client(options);
    if (gh) return gh;
    const problem = connection.problem?.();
    const code = problem?.code || "not-connected";
    throw new GitHubError(code, code === "auth" ? 401 : 0, problem?.until, problem?.message);
  }

  function gate(r = "core", opts = {}) {
    const refusal = tracker.refusal(r, opts);
    if (refusal === "offline") throw new GitHubError("offline");
    if (refusal) throw new GitHubError("rate", 429, tracker.blockedUntil(r, opts.group));
  }

  async function guarded(work, group = "default") {
    const request = tracker.noteRequest();
    try {
      const ans = await work();
      assertCurrent();
      if (ans?.data?.rateLimit) tracker.noteGraphQL(ans.data.rateLimit);
      tracker.noteSuccess(group);
      answered();
      return ans;
    } catch (e) {
      if (e?.status) answered();
      if (e?.code === "offline") { tracker.noteLost(request); emit("status"); }
      else if (e?.code === "rate") { tracker.noteRateError(e, group); emit("status"); }
      throw e;
    }
  }

  function cachedPages(repo, number, section, items) {
    const validators = db.rp(repo)?.validators;
    return url => {
      const v = validators?.get(url);
      if (v?.number !== number || v.section !== section || !Array.isArray(items) || v.length !== items.length) return null;
      const rows = items.slice(v.offset, v.offset + v.size);
      return rows.length === v.size && !rows.some(r => r.patchDropped) ? { ...v, url, rows } : null;
    };
  }

  function savePages(repo, number, section, pages) {
    const length = pages.reduce((n, p) => n + p.rows.length, 0);
    const urls = new Set();
    let offset = 0;
    for (const { url, etag, links, size, total, rows } of pages) {
      urls.add(url);
      db.setValidator(repo, url, etag, { number, section, offset, length, links, size, total });
      offset += rows.length;
    }
    db.dropValidators(repo, (url, v) => v.number === number && v.section === section && !urls.has(url));
  }

  function invalidateItem(repo, number, kind) {
    connection.forgetReads?.();
    const key = itemKey(repo, number);
    running.delete(`D:${key}|main`);
    db.dropValidators(repo, (_, v) => v.number === number);
    const prefix = `S:${repoKey(repo)}|`;
    for (const k of running.keys()) {
      if (k.startsWith(prefix) && k.slice(prefix.length).split(",").includes(String(number))) running.delete(k);
    }
    return LIST_STATES.filter(state => {
      const lk = listKey(repo, kind, state);
      const loading = running.delete(`L:${lk}`);
      const partial = previews.delete(lk);
      const stored = queryOf(repo, kind, state);
      if (stored) db.putQuery(repo, kind, state, { ...stored, fetchedAt: 0, pages: stored.pages.map(page => ({ ...page, etag: "" })) });
      return stored || loading || partial;
    });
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
    if (!stored) return { items: previews.get(lk) || null, partial: previews.has(lk), fetchedAt: 0, complete: false, loading, error };
    const all = stored.pages.flatMap(p => p.ids || []);
    const ids = [...new Set(all)].filter(id => {
      const e = entityOf(repo, id);
      return e && (state === "all" || (e.state === "open") === (state === "open"));
    });
    const memo = listMemo.get(lk);
    let items = memo?.stored === stored && memo.len === ids.length
      && ids.every((id, i) => memo.items[i] === overlay(entityOf(repo, id)))
      ? memo.items
      : null;
    if (!items) {
      items = ids.map(id => overlay(entityOf(repo, id))).filter(Boolean);
      listMemo.set(lk, { stored, len: ids.length, items });
    }
    return { items, fetchedAt: stored.fetchedAt || 0, complete: Boolean(stored.complete && items.length === all.length), continues: stored.complete === false, loading, error };
  }

  function loadList({ repo, kind = "pulls", state = "open" } = {}, { fresh = false, background = false, force = false, onChunk = null } = {}) {
    checkRepo(repo);
    if (!LIST_KINDS.includes(kind) || !LIST_STATES.includes(state)) throw new GitHubError("invalid");
    syncAccount();
    const lk = listKey(repo, kind, state);
    return dedupe(running, `L:${lk}`, async current => {
      try {
        const gh = await readyClient(repo, { background, force, group: `list:${repo}` });
        if (!current()) return list({ repo, kind, state });
        const stored = queryOf(repo, kind, state);
        const previous = new Map();
        for (const p of stored?.pages || []) {
          if (!Array.isArray(p.ids) || !p.links) continue;
          const rows = p.ids.map(id => entityOf(repo, id));
          if (rows.every(Boolean)) previous.set(p.url, { ...p, rows, size: p.size ?? rows.length });
        }
        const url = gh.url(`${gh.repoPath(repo)}/${kind}`, { state, per_page: PAGE_SIZE, page: 1 });
        const result = await readPages(gh.conditional, url, {
          maxPages: kind === "issues" ? MAX_ISSUE_SCAN_PAGES : MAX_LIST_PAGES,
          width: kind === "pulls" ? PAGE_CONCURRENCY : 1, limit: MAX_LIST_ITEMS, truncate: true,
          previous: u => previous.get(u), fresh: fresh || listErrors.get(lk)?.code === "incomplete",
          slim: r => entities.slimItem(r, repo), key: r => r.number, include: r => kind !== "issues" || r.kind === "issue",
          onChunk(rows, progress) {
            if (!current()) return;
            const chunk = rows.map(overlay);
            if (!stored) {
              const shown = new Map((previews.get(lk) || []).map(row => [row.number, row]));
              for (const row of chunk) shown.set(row.number, row);
              previews.set(lk, [...shown.values()].sort((a, b) => b.number - a.number));
              emit("lists", lk);
            }
            onChunk?.(chunk, progress);
          },
        });
        assertCurrent();
        if (!current()) return list({ repo, kind, state });
        const changedCards = [];
        let budget = MAX_LIST_ITEMS;
        const pages = result.pages.map(p => {
          const rows = p.rows.slice(0, budget);
          budget -= rows.length;
          if (previous.get(p.url) !== p) changedCards.push(...db.putEntities(repo, rows));
          else for (const row of rows) db.rp(repo).checkedAt.set(row, now());
          return { url: p.url, etag: rows.length === p.rows.length ? p.etag : "", links: p.links, size: p.size, ids: rows.map(r => r.number) };
        });
        db.putQuery(repo, kind, state, { pages, fetchedAt: now(), complete: result.complete });
        previews.delete(lk);
        listErrors.delete(lk);
        emit("lists", lk);
        if (changedCards.length) emit("cards", [...new Set(changedCards)]);
        return list({ repo, kind, state });
      } catch (e) {
        if (!current()) return list({ repo, kind, state });
        if (!quietMiss(e, background) || !(queryOf(repo, kind, state) || listErrors.has(lk))) {
          listErrors.set(lk, { code: errCode(e), message: e?.message || "", reset: e?.reset, at: now() });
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
    return dedupe(running, `S:${repoKey(repo)}|${allWanted.join(",")}`, async current => {
      await db.ready(repo);
      const group = `states:${repo}`;
      const gh = await client({ background, group });
      if (!gh) return new Map();
      const combined = new Map();
      for (let i = 0; i < allWanted.length; i += entities.PULL_STATE_BATCH) {
        const wanted = allWanted.slice(i, i + entities.PULL_STATE_BATCH);
        const revisions = new Map(wanted.map(n => [n, revisionKey(entityOf(repo, n))]));
        const at = now();
        let batchStates = null;
        if (graphqlState !== "unavailable") {
          const ask = async v => {
            const q = entities.pullStateQuery(repo, wanted, v);
            return { q, res: await gh.graphql(q.query, q.variables) };
          };
          for (const variant of graphqlState === "rollup" ? ["rollup"] : ["counts", "rollup"]) {
            try {
              const { q, res } = await ask(variant);
              if (res.data?.repository == null && res.errors?.length) {
                const types = res.errors.map(e => String(e?.type || "").toUpperCase());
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
            const previous = url => statePages.get(url);
            const url = gh.url(`${gh.repoPath(repo)}/pulls/${n}/reviews`, { per_page: PAGE_SIZE });
            const [reviews, checks] = await Promise.all([
              readPages(gh.conditional, url, { maxPages: 5, slim: entities.slimReview, previous }).catch(() => null),
              sha ? readChecks(gh, repo, sha, { previous }).catch(error => error) : null,
            ]);
            for (const page of reviews?.pages || []) {
              const rows = page.rows.map(({ id, author, state }) => ({ id, author, state }));
              remember(statePages, page.url, { ...page, rows }, 300);
            }
            for (const page of checks?.pages || []) remember(statePages, page.url, page, 300);
            const reqMeta = { requested: e?.requested || [], requestedTeams: e?.requestedTeams || [], at };
            batchStates.set(n, {
              draft: Boolean(e?.draft),
              state: e?.state || "open",
              updatedAt: e?.updatedAt || "",
              headSha: sha,
              review: reviews ? entities.reviewSummary(reviews.rows, reqMeta) : (e?.review || entities.reviewSummary([], reqMeta)),
              checks: checks?.runs ? entities.checksSummary(checks.runs, sha, at) : checks?.code === "incomplete" ? null : e?.checks || null,
              merge: e?.merge || { mergeable: "UNKNOWN", behind: null, state: null },
            });
          });
        }
        if (!current()) return combined;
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

  const checkOnly = entry => entry.unknown && entry.code !== "post-missing";

  function postMessage(e) {
    if (e.code === "pull-changed") return pullChanged().message;
    if (e.code === "post-missing") return t("GitHub did not show this post. Your copy is saved. Choose Retry to confirm and check again before resending.");
    if (e.code === "post-matched") return t("A matching post is on GitHub; your copy was kept and not sent again.");
    if (e.unknown) return t("GitHub may have received this post; Retry checks without sending it again.");
    const reason = e.code ? new GitHubError(e.code).message : "";
    return [reason, t("The post was not sent; your text is saved on this device.")].filter(Boolean).join(" ");
  }

  function failedFor(key) {
    if (!db.account) return [];
    const box = outbox(key);
    try {
      return box.read().filter(e => !box.active.has(e.id)).map(e => ({ ...e, failed: true, checkOnly: checkOnly(e), message: postMessage(e) }));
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
    const sections = {}, stale = [];
    for (const [n, value, busy] of [
      ["item", s?.body, mBusy],
      ["comments", s?.comments, mBusy],
      ["reviews", s?.reviews, mBusy],
      ["checks", checks, mBusy],
      ["files", files, fBusy],
    ]) {
      const state = map[n] === "loading" && !busy ? "" : map[n];
      sections[n] = state && state !== "ready" ? state : value != null ? "ready" : busy ? "loading" : "idle";
      if (state === "error" && value != null) stale.push(n);
    }
    return {
      entity,
      ...comb,
      at: s?.touchedAt || 0,
      reactions: extras?.reactions || null,
      threads: extras?.threads || null,
      commits: extras?.commits || null,
      extras,
      sections,
      stale,
      truncated: s?.truncated || [],
      failed: failedFor(key),
    };
  }

  async function loadSection(gh, repo, number, sec, path, slimFn, { maxPages = 5, accept, fresh, background, onData, onDone, revision, current = () => true } = {}) {
    const key = itemKey(repo, number);
    if (!background) setSec(key, sec, "loading");
    if (sec === "files") emit("detail", key);
    try {
      const url = gh.url(`${gh.repoPath(repo)}${path}`, { per_page: PAGE_SIZE });
      const { rows, pages, complete } = await readPages(gh.conditional, url, {
        maxPages, truncate: true, slim: slimFn, key: r => r.id ?? `${r.status} ${r.path}`, accept, fresh,
        previous: cachedPages(repo, number, sec, detailOf(repo, number)?.[sec]),
      });
      if (!current()) return [];
      if (revision) await verifyPull(gh, repo, number, revision);
      const truncated = (detailOf(repo, number)?.truncated || []).filter(name => name !== sec);
      if (!complete) truncated.push(sec);
      db.putDetail(repo, number, { [sec]: rows, truncated, ...(revision ? { filesRevision: revisionKey(revision) } : {}) });
      savePages(repo, number, sec, pages);
      if (complete) onData?.(rows);
      setSec(key, sec, "ready");
      emit("detail", key);
      onDone?.(sec);
      return detailOf(repo, number)?.[sec] || [];
    } catch (e) {
      if (!current()) return [];
      if (!quietMiss(e, background) && (!revision || revisionKey(entityOf(repo, number)) === revisionKey(revision))) setSec(key, sec, "error");
      emit("detail", key);
      throw e;
    }
  }

  function loadDetail({ repo, number, kind } = {}, { fresh = false, background = false, force = false, onSection = null } = {}) {
    checkItem(repo, number);
    syncAccount();
    const key = itemKey(repo, number);
    return dedupe(running, `D:${key}|main`, async current => {
      const group = `detail:${repo}`;
      const failed = (e, ...sections) => {
        if (!current()) return;
        if (!quietMiss(e, background)) for (const name of sections) setSec(key, name, "error");
        emit("detail", key);
      };
      const gh = await readyClient(repo, { background, force, group }).catch(e => {
        failed(e, "item", "comments");
        throw e;
      });
      if (!current()) return detail({ repo, number });
      if (background) gate("core", { background, group });
      const known = entityOf(repo, number);
      const rp = gh.repoPath(repo);
      let resolved = kind || known?.kind || "";
      const done = n => {
        setSec(key, n, "ready");
        emit("detail", key);
        onSection?.(n);
      };

      const loadItem = async () => {
        if (!background) setSec(key, "item", "loading");
        const pk = resolved === "pull" ? "pulls" : "issues";
        let url = gh.url(`${rp}/${pk}/${number}`);
        const old = known && (pk !== "pulls" || known.base?.sha) && detailOf(repo, number)?.body;
        const tag = db.rp(repo).validators.get(url);
        const cached = old && tag?.number === number && tag.section === "body" ? tag : null;
        let ans = await conditional(gh.conditional, url, cached, { accept: HTML_TYPE, fresh });
        if (pk === "issues" && ans.body?.pull_request) {
          resolved = "pull";
          url = gh.url(`${rp}/pulls/${number}`);
          ans = await conditional(gh.conditional, url, null, { accept: HTML_TYPE, fresh });
        }
        if (!current()) return null;
        if (ans.status === 304) {
          if (!entityOf(repo, number)) db.putEntities(repo, [known]);
          db.rp(repo).checkedAt.set(known, now());
          db.putDetail(repo, number, { body: old });
        } else {
          const raw = ans.body;
          const slim = entities.slimItem(raw, repo);
          if (slim?.number !== number) throw incomplete();
          db.putEntities(repo, [slim]);
          db.putDetail(repo, number, {
            body: { html: typeof raw.body_html === "string" ? raw.body_html : null, text: typeof raw.body === "string" ? raw.body : "" },
          });
          db.setValidator(repo, url, ans.etag, { number, section: "body" });
          emit("items", key);
        }
        done("item");
        return entityOf(repo, number);
      };

      const loadReviews = () => loadSection(gh, repo, number, "reviews", `/pulls/${number}/reviews`, entities.slimReview, {
        accept: HTML_TYPE,
        fresh,
        background,
        current, onDone: onSection,
        onData: revs => db.patchEntity(repo, number, e => ({
          ...e,
          review: entities.reviewSummary(revs, { requested: e.requested || [], requestedTeams: e.requestedTeams || [], at: now() }),
        })),
      });

      const loadChecks = async sha => {
        if (!sha) { done("checks"); return; }
        if (!background) setSec(key, "checks", "loading");
        try {
          const prevChecks = detailOf(repo, number)?.checks;
          const { runs, pages } = await readChecks(gh, repo, sha, {
            fresh, previous: cachedPages(repo, number, "checks", prevChecks?.sha === sha ? prevChecks.runs : null),
          });
          if (!current() || sha !== entityOf(repo, number)?.head?.sha) return;
          const summary = entities.checksSummary(runs, sha, now());
          db.putDetail(repo, number, { checks: { sha, summary, runs } });
          savePages(repo, number, "checks", pages);
          db.patchEntity(repo, number, e => ({ ...e, checks: summary }));
          emit("items", key);
          done("checks");
        } catch (e) {
          if (current() && sha === entityOf(repo, number)?.head?.sha) {
            if (e?.code === "incomplete") {
              db.putDetail(repo, number, { checks: null });
              db.patchEntity(repo, number, row => ({ ...row, checks: null }));
              emit("items", key);
            }
            failed(e, "checks");
          }
          throw e;
        }
      };

      const startedAsPull = resolved === "pull";
      const itemP = loadItem();
      const tasks = [
        itemP,
        loadSection(gh, repo, number, "comments", `/issues/${number}/comments`, entities.slimComment, { accept: HTML_TYPE, fresh, background, current, onDone: onSection }),
      ];
      const checked = startedAsPull && known?.head?.sha;
      if (startedAsPull) tasks.push(loadReviews());
      if (checked) tasks.push(loadChecks(checked));
      const outcomes = await Promise.allSettled(tasks);
      if (!current()) return detail({ repo, number });
      const latest = entityOf(repo, number);
      if (latest?.kind === "pull" && (!checked || checked !== latest.head?.sha)) {
        await Promise.allSettled([!startedAsPull && loadReviews(), loadChecks(latest.head?.sha || "")]);
      }
      if (outcomes[0].status === "rejected") { failed(outcomes[0].reason, "item"); throw outcomes[0].reason; }
      return detail({ repo, number });
    });
  }

  const pullChanged = () => Object.assign(new Error(t("The pull request changed or could not be verified; nothing was submitted, so refresh and review it again.")), { code: "pull-changed" });

  async function verifyPull(gh, repo, number, revision) {
    const expected = revisionKey(revision);
    const matches = () => expected && expected === revisionKey(entityOf(repo, number));
    if (!matches()) throw pullChanged();
    const pull = await gh.pull(repo, number, { fresh: true });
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

  function loadFiles({ repo, number } = {}, { fresh = false, background = false } = {}) {
    checkItem(repo, number);
    syncAccount();
    const revision = entityOf(repo, number);
    const key = revisionKey(revision);
    if (!key) return Promise.reject(pullChanged());
    return dedupe(running, `D:${itemKey(repo, number)}|files:${key}`, async () => loadSection(
      await readyClient(repo, { background, group: `detail:${repo}` }), repo, number, "files", `/pulls/${number}/files`, entities.slimFile,
      { maxPages: 10, fresh: fresh || detailOf(repo, number)?.filesRevision !== key, background, revision }
    ));
  }

  async function loadExtras({ repo, number } = {}, { background = false } = {}) {
    checkItem(repo, number);
    if (graphqlState === "unavailable") return "unavailable";
    syncAccount();
    const revision = revisionKey(entityOf(repo, number));
    try {
      const gh = await readyClient(null, { background, group: `extras:${repo}` });
      if (typeof gh.graphql !== "function") return "unavailable";
      const q = entities.pullThreadsQuery(repo, number);
      const parsed = entities.parsePullExtras((await gh.graphql(q.query, q.variables)).data);
      if (!parsed) return "unavailable";
      const current = entityOf(repo, number);
      if (revisionKey(current) !== revision || (revision && parsed.headSha !== current.head.sha)
        || (parsed.baseSha && parsed.baseSha !== current?.base?.sha) || (parsed.baseRef && parsed.baseRef !== current?.base?.ref)) return "unavailable";
      const k = itemKey(repo, number);
      remember(detailExtras, k, { ...parsed, revision }, 300);
      emit("detail", k);
      return "ready";
    } catch (e) {
      return mayPass(e) ? "retry" : "unavailable";
    }
  }

  async function postHistory(gh, repo, number, entry) {
    const review = entry.kind === "review";
    const path = review ? `/pulls/${number}/reviews` : `/issues/${number}/comments`;
    const url = gh.url(gh.repoPath(repo) + path, { per_page: PAGE_SIZE });
    const login = connection.state().login?.toLowerCase();
    if (!login) throw sessionChanged();
    const text = entry.body.replace(/\r\n/g, "\n");
    const { rows } = await readPages(gh.conditional, url, {
      maxPages: 50, fresh: true, accept: FULL_TYPE,
      slim(row) {
        if (!Number.isSafeInteger(row?.id) || row.id <= 0) return null;
        const result = { id: row.id };
        if (!entry.unknown || row.id <= entry.seenThroughId) return result;
        if (!row.user?.login) return null;
        if (row.user.login.toLowerCase() !== login) return result;
        if (review && (!row.commit_id || !row.state)) return null;
        if (review && (row.state !== entry.state || row.commit_id !== entry.sha)) return result;
        if (typeof row.body !== "string" && !(review && row.body == null && !text)) return null;
        if ((row.body || "").replace(/\r\n/g, "\n") === text) result.post = review ? entities.slimReview(row) : entities.slimComment(row);
        return result;
      },
    });
    assertCurrent();
    return { seenThroughId: Math.max(0, ...rows.map(row => row.id)), match: rows.find(row => row.post)?.post };
  }

  async function checkDelivery(repo, number, box, entry, resend) {
    const gh = await readyClient(null, { group: "posts" });
    const { seenThroughId, match } = await postHistory(gh, repo, number, entry);
    if (!sameValue(box.read().find(e => e.id === entry.id), entry)) throw new GitHubError("invalid");
    if (!match && !checkOnly(entry)) return resend(seenThroughId);
    const delivered = match && Number.isSafeInteger(entry.seenThroughId);
    const next = delivered ? null : { ...entry, code: match ? "post-matched" : "post-missing" };
    box.replace(entry.id, next);
    emit("detail", itemKey(repo, number));
    if (delivered) return match;
    throw Object.assign(new Error(postMessage(next)), { code: next.code });
  }

  function postMutation(options) {
    const { repo, number, failMeta, retryId } = options;
    syncAccount();
    const box = outbox(itemKey(repo, number));
    const old = box.read().find(e => (!retryId || e.id === retryId) && e.kind === failMeta.kind && e.event === failMeta.event && e.body === failMeta.body);
    if (retryId && !old) throw new GitHubError("invalid");
    if (old && box.active.has(old.id)) {
      if (old.sha !== failMeta.sha) throw pullChanged();
      return box.active.get(old.id);
    }
    const send = seenThroughId => writePost(options, box, old, seenThroughId);
    if (old?.unknown) return dedupe(running, `verify:${old.id}`, () => checkDelivery(repo, number, box, old, send));
    return send();
  }

  function writePost({ repo, number, pending, patchEntity, writeFn, settledEntity, failMeta }, box, old, seenThroughId) {
    const key = itemKey(repo, number);
    pending.id = old?.id || `pending-${require("node:crypto").randomUUID()}`;
    const entry = { id: pending.id, at: pending.at, ...failMeta, unknown: false };
    if (!old?.unknown) box.replace(entry.id, entry);
    let posted = null, attempted = false;
    const send = async submit => {
      box.replace(entry.id, { ...entry, seenThroughId, unknown: true });
      attempted = true;
      const result = await submit();
      if (!result?.id) throw new GitHubError("failed");
      return result;
    };
    const job = optimistic(layer, {
      key: [`detail:${key}`, `item:${key}`],
      patch: (rec, lk) => (lk.startsWith("detail:") ? { ...rec, timeline: [...(rec?.timeline || []), pending] } : patchEntity(rec)),
      write: async () => {
        const gh = await readyClient(null, { group: "posts" });
        seenThroughId ??= (await postHistory(gh, repo, number, entry)).seenThroughId;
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
      const refused = e?.notSent || (e?.status >= 300 && e.status < 500 && e.status !== 408);
      if (valid() && (attempted ? refused : !old?.unknown)) box.replace(entry.id, { ...entry, code: errCode(e) });
      throw e;
    }).finally(() => {
      box.active.delete(entry.id);
      emit("detail", key);
    });
    box.active.set(entry.id, job);
    return job;
  }

  async function ensureInbox() {
    const part = db.ip();
    if (!part || part.loaded) return part?.value || null;
    const starting = !part.loading;
    await db.inboxReady();
    if (starting && !part.retired && part.value?.rows.length) emit("inbox");
    return part.value;
  }

  const ensureCards = () => (cardsLoading && cardsAccount === db.account
    ? cardsLoading
    : (cardsAccount = db.account, cardsLoading = db.cardsReady().then(() => emit("cards")).catch(() => null)));

  function cardHit(card, fetchedAt = 0) {
    return card ? { ...card, fetchedAt, stale: cacheAge(fetchedAt, now()) >= CARD_REUSE_MS } : null;
  }

  function lookup(url) {
    const at = parseCardUrl(url);
    if (!at || !isCardBaseCompatible(curSession().apiBase, { allowLoopbackHttp: loopbackHttpAllowed() })) return null;
    if (!syncAccount()) return null;
    const cp = db.cp(false);
    if (!cp?.loaded) void ensureCards();
    const row = at.number ? entityOf(at.repo, at.number) : null;
    const hit = row && cardHit(entities.cardOf(row), db.rp(at.repo).checkedAt.get(row));
    const key = cardKey(at);
    let stored = cp?.cards.get(key);
    if (!stored && cp && at.kind === "commit" && at.sha.length < 40) {
      const pfx = `${at.repo.toLowerCase()}@${at.sha}`;
      for (const [k, e] of cp.cards) if (k.startsWith(pfx)) { stored = e; break; }
    }
    const current = now();
    const missingAt = cardMemo.get(key)?.gone?.at ?? (stored?.card === null ? stored.at : null);
    if (missingAt != null) {
      const age = cacheAge(missingAt, current);
      return hit && Number.isFinite(age) && cacheAge(hit.fetchedAt, current) < age ? hit : null;
    }
    const card = cardHit(stored?.card, stored?.at);
    if (!card || !hit) return card || hit;
    const newer = card.updated === hit.updated
      ? cacheAge(card.fetchedAt, current) <= cacheAge(hit.fetchedAt, current)
      : card.updated > hit.updated;
    return newer ? card : hit;
  }

  async function fetchCard(url, opts = {}) {
    const at = parseCardUrl(url);
    if (!at || !connected()) return null;
    if (!isCardBaseCompatible(curSession().apiBase, { allowLoopbackHttp: loopbackHttpAllowed() })) {
      return opts?.status ? { state: "mismatch" } : null;
    }
    syncAccount();
    const key = cardKey(at);
    const name = at.kind === "repo" ? repoKey(at.repo) : key;
    const noCard = missed => {
      if (missed) remember(missedCards, name, true, MAX_SESSION_CARDS);
      return { card: null };
    };
    if (!opts?.force) {
      const m = cardMemo.get(key);
      if (m?.gone && cacheAge(m.gone.at, now()) < CARD_GONE_MS) {
        return lookup(url) || (opts?.status ? { state: "gone", status: m.gone.status } : null);
      }
      if (cacheAge(m?.fetchedAt, now()) < CARD_REUSE_MS) return lookup(url) || cardHit(m.card, m.fetchedAt);
      syncAccount();
      await ensureCards();
      const s = db.cp(false)?.cards.get(key) || null;
      if (s?.card && cacheAge(s.at, now()) < CARD_REUSE_MS) return lookup(url) || cardHit(s.card, s.at);
    }
    if (!valid()) return null;
    const out = await dedupe(running, `C:${key}`, async () => {
      try {
        const gh = await client({ background: !opts?.force, group: "cards" });
        if (!gh) return noCard(connection.problem?.()?.transient);
        await ensureCards();
        const rp = gh.repoPath(at.repo);
        const path = at.kind === "repo" ? rp : at.kind === "commit" ? `${rp}/commits/${at.sha}` : `${rp}/issues/${at.number}`;
        const s = db.cp(false)?.cards.get(key) || null;
        const ans = await conditional(gh.conditional, gh.url(path), s?.card ? s : null);
        const card = ans.status === 304 && s ? s.card : cardSummary(ans.body, at);
        if (card) {
          remember(cardMemo, key, { card, fetchedAt: now() }, MAX_SESSION_CARDS);
          db.putCard(key, card, ans.etag || "");
          if (!sameValue(s?.card, card)) emit("cards", name);
        }
        return { card: card && lookup(url) };
      } catch (e) {
        if (!QUIET_FAILURES.has(errCode(e))) logger?.warn?.("projects.fetch-failed", { code: errCode(e) });
        if (e?.code === "access" && (e.status === 404 || e.status === 410)) {
          const previous = lookup(url);
          remember(cardMemo, key, { gone: { at: now(), status: e.status } }, MAX_SESSION_CARDS);
          if (previous) {
            db.putCard(key, null);
            emit("cards", name);
          }
          return { goneStatus: e.status };
        }
        return noCard(unanswered(e));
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
    invalidateItem,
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
      const gh = await readyClient(repo, { group: "posts" });
      const pull = await verifyPull(gh, repo, number, revision);
      if (pull.state !== "open" || pull.draft) throw pullChanged();
      try {
        const result = await gh.mergePull(repo, number, { method, sha: pull.head.sha });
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
        throw new GitHubError("review-unavailable");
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
            throw new GitHubError("review-unavailable");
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
          || tracker.refusal("core", { background: true, group: "heads" })) {
          return null;
        }
        const gh = await client({ background: true, group: "heads" });
        if (!gh) return null;
        const k = `${repoKey(repo)}|${branch}`;
        const prev = heads.get(k);
        const refPath = String(branch).split("/").map(encodeURIComponent).join("/");
        const ans = await conditional(gh.conditional, gh.url(`${gh.repoPath(repo)}/git/ref/heads/${refPath}`), prev?.sha ? prev : null);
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
      const part = db.ip();
      if (part && !part.loaded && !part.loading) void ensureInbox().catch(() => {});
      const v = part?.value;
      return v ? { rows: v.rows, fetchedAt: v.fetchedAt } : null;
    },
    reviewRequests({ repos = [] } = {}, { background = true } = {}) {
      return dedupe(running, "inbox", async () => {
        const wanted = [...new Set((Array.isArray(repos) ? repos : []).filter(r => REPO_RE.test(String(r || ""))).map(String))];
        syncAccount();
        if (!wanted.length || !connected()) return null;
        const gh = await readyClient(null, { background, group: "inbox" });
        const prev = await ensureInbox();
        const used = {};
        const rows = new Map();
        for (let i = 0; i < wanted.length; i += INBOX_GROUP) {
          const group = wanted.slice(i, i + INBOX_GROUP);
          const q = ["is:open", "is:pr", "review-requested:@me", "archived:false", ...group.map(r => `repo:${r}`)].join(" ");
          const url = gh.url("/search/issues", { q, per_page: SEARCH_PAGE_SIZE, sort: "updated", order: "desc" });
          const result = await readPages(gh.conditional, url, {
            maxPages: INBOX_LIMIT / SEARCH_PAGE_SIZE, limit: INBOX_LIMIT, truncate: true,
            field: "items", slim: entities.inboxRowOf, previous: u => prev?.validators?.[u],
          });
          for (const page of result.pages) used[page.url] = page;
          for (const row of result.rows) rows.set(row.id, row);
        }
        const sorted = [...rows.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, INBOX_LIMIT);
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
      if (v) { tracker.noteAnswer(); connection.noteOnline?.(); backOnline(); }
      else { tracker.noteOffline(); emit("status"); }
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

module.exports = {
  DEVICE_ID_KEY, MAX_PATCH_BYTES, LIST_KINDS, LIST_STATES, DATA_REASONS,
  MAX_LIST_PAGES, MAX_ISSUE_SCAN_PAGES, MAX_LIST_ITEMS, PAGE_CONCURRENCY,
  CARD_REUSE_MS, CARD_GONE_MS, MAX_SESSION_CARDS, REPO_STATE_REUSE_MS,
  LAST_LOGIN_STORAGE_KEY, deviceIdOf, createProjectsStore, createRateTracker,
  createProjectsData, createRepoStates,
};
