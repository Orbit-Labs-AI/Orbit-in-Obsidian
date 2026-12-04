"use strict";

const { t } = require("../runtime/i18n");
const { optimisticLayer, optimistic } = require("../ui/optimistic");
const { viewSnapshot } = require("../storage/view-snapshot");
const entities = require("./entities");
const { createProjectsStore } = require("./store");

const { REPO_RE, repoKey, itemKey, sameValue } = entities;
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

const listKey = (r, k, s) => `${repoKey(r)}|${k}|${s}`;
const errCode = e => String(e?.code || "failed");
const remember = (m, k, v, max) => {
  m.delete(k);
  m.set(k, v);
  while (m.size > max) m.delete(m.keys().next().value);
};
const dedupe = (m, k, fn) => m.get(k) || (() => {
  const p = Promise.resolve().then(fn).finally(() => { if (m.get(k) === p) m.delete(k); });
  m.set(k, p);
  return p;
})();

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
    noteSuccess(g = "default") { offline = false; offlineSince = 0; sec.delete(g); },
    setOnline(v) { offline = !v; offlineSince = offline ? (offlineSince || now()) : 0; },
    blockedUntil,
    allows(r = "core", { background = false, group = "default" } = {}) {
      if ((background && offline) || blockedUntil(r, group) > now()) return false;
      const b = bOf(r);
      if (b.resetAt > 0 && b.resetAt <= now()) b.remaining = b.limit;
      return !background || b.remaining > (RESERVES[r] ?? 300);
    },
    snapshot() {
      const max = Math.max(...Object.keys(res).map(k => blockedUntil(k)), ...[...sec.values()].map(s => (s.until > now() ? s.until : 0)), 0);
      return { core: { ...res.core }, graphql: { ...res.graphql }, search: { ...res.search }, offline, offlineSince, blockedUntil: max };
    },
  };
}

async function runPool(items, limit, work) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (i < items.length) await work(items[i++]); }));
}

function createProjectsData({ app, connection, session, http, pluginDir, logger = null, now = () => Date.now(), githubHelpers }) {
  const { GitHubError, isCardBaseCompatible, loopbackHttpAllowed, parseCardUrl, cardKey, cardSummary } = githubHelpers;
  const db = createProjectsStore({ app, pluginDir, now });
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
  let seq = 0;
  let disposed = false;

  const curSession = () => (typeof session === "function" ? session() : session) || {};
  const checkRepo = r => { if (!REPO_RE.test(String(r || ""))) throw new GitHubError("invalid"); };
  const checkItem = (r, n) => { checkRepo(r); if (!Number.isInteger(n) || n < 1) throw new GitHubError("invalid"); };
  const ls = (k, v) => {
    try { return v === undefined ? app?.loadLocalStorage?.(k) : app?.saveLocalStorage?.(k, v); }
    catch { return ""; }
  };
  const connected = () => {
    const c = curSession();
    return Boolean(c?.source && connection.usable(c.source, c.apiBase, c.actor));
  };
  const overlay = e => (e ? layer.apply(`item:${itemKey(e.repo, e.number)}`, e) : null);
  const setSec = (k, n, v) => { const m = sectionStates.get(k) || {}; m[n] = v; sectionStates.set(k, m); };

  function syncAccount() {
    const cur = curSession();
    const st = connection.state();
    const prev = ls(LAST_LOGIN_STORAGE_KEY);
    const login = (st.login || cur.expectedActor || cur.actor || (typeof prev === "string" ? prev : "") || "").toLowerCase();
    const base = String(cur.apiBase || "https://api.github.com").replace(/^https?:\/\//i, "").replace(/\/+$/, "").toLowerCase();
    if (st.login) ls(LAST_LOGIN_STORAGE_KEY, String(st.login).toLowerCase());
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
      for (const [r, ks] of batch) for (const fn of [...listeners]) try { fn({ reason: r, keys: [...ks] }); } catch {}
    });
  }

  layer.onChange(({ key }) => {
    if (key.startsWith("item:")) emit("items", key.slice(5));
    else if (key.startsWith("detail:")) emit("detail", key.slice(7));
  });

  async function client({ force = false } = {}) {
    const cur = curSession();
    if (!cur.source) return null;
    const req = typeof http === "function" ? http : undefined;
    const allow = Boolean(loopbackHttpAllowed?.());
    if (!connection.state().connected) {
      const login = await connection.restore({ ...cur, request: req, allowLoopbackHttp: allow, force });
      if (!login) return null;
      ls(LAST_LOGIN_STORAGE_KEY, String(login).toLowerCase());
      syncAccount();
    }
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
    throw opts.background && tracker.snapshot().offline ? new GitHubError("offline") : new GitHubError("rate", 429, tracker.blockedUntil(r, opts.group));
  }

  async function guarded(work, group = "default") {
    try {
      const ans = await work();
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

  async function getCond(gh, repo, url, { accept, fresh = false, group = `detail:${repo}` } = {}) {
    const a = await guarded(() => gh.conditional(url, { etag: fresh ? "" : db.validator(repo, url), ...(accept ? { accept } : {}) }), group);
    if (a.etag) db.setValidator(repo, url, a.etag);
    return a;
  }

  async function fetchChecks(gh, repo, sha, { group, fresh = false, safe = false } = {}) {
    if (!sha) return null;
    const rp = gh.repoPath(repo);
    const ask = u => (safe ? getCond(gh, repo, u, { fresh, group }).catch(() => null) : getCond(gh, repo, u, { fresh, group }));
    const [r1, r2] = await Promise.all([ask(gh.url(`${rp}/commits/${sha}/check-runs`, { per_page: PAGE_SIZE })), ask(gh.url(`${rp}/commits/${sha}/status`))]);
    const runs = [
      ...(r1?.status === 200 && Array.isArray(r1.body?.check_runs) ? r1.body.check_runs.map(entities.slimCheckRun) : []),
      ...(r2?.status === 200 && Array.isArray(r2.body?.statuses) ? r2.body.statuses.map(entities.slimStatus) : []),
    ].filter(Boolean);
    return { notMod: r1?.status === 304 && r2?.status === 304, runs };
  }

  async function fetchPages(gh, repo, startUrl, maxPages, { accept, background, fresh } = {}) {
    const out = [];
    let url = startUrl;
    let changed = false;
    for (let pg = 0; url && pg < maxPages; pg++) {
      gate("core", { background, group: `detail:${repo}` });
      const ans = await getCond(gh, repo, url, { accept, fresh });
      if (ans.status === 304) return { notModified: pg === 0 && !changed, items: null };
      changed = true;
      if (Array.isArray(ans.body)) out.push(...ans.body);
      url = ans.links?.next || "";
    }
    return { notModified: false, items: out };
  }

  function list({ repo, kind = "pulls", state = "open" } = {}) {
    syncAccount();
    if (!REPO_RE.test(String(repo || "")) || !LIST_KINDS.includes(kind) || !LIST_STATES.includes(state)) {
      return { items: null, fetchedAt: 0, complete: false, loading: false, error: null };
    }
    const lk = listKey(repo, kind, state);
    if (!db.loaded(repo)) void db.ready(repo).then(() => emit("lists", lk), () => {});
    const stored = db.query(repo, kind, state);
    const loading = running.has(`L:${lk}`);
    const error = listErrors.get(lk) || null;
    if (!stored) return { items: null, fetchedAt: 0, complete: false, loading, error };
    const ids = stored.pages.flatMap(p => p.ids || []);
    const memo = listMemo.get(lk);
    let items = memo?.stored === stored && memo.len === ids.length && ids.every((id, i) => memo.items[i] === overlay(db.entity(repo, id))) ? memo.items : null;
    if (!items) {
      items = ids.map(id => overlay(db.entity(repo, id))).filter(Boolean);
      listMemo.set(lk, { stored, len: ids.length, items });
    }
    return { items, fetchedAt: stored.fetchedAt || 0, complete: Boolean(stored.complete), loading, error };
  }

  function loadList({ repo, kind = "pulls", state = "open" } = {}, { fresh = false, background = false, onChunk = null } = {}) {
    checkRepo(repo);
    if (!LIST_KINDS.includes(kind) || !LIST_STATES.includes(state)) throw new GitHubError("invalid");
    syncAccount();
    const lk = listKey(repo, kind, state);
    return dedupe(running, `L:${lk}`, async () => {
      try {
        const gh = await readyClient(repo);
        const stored = db.query(repo, kind, state);
        const prevPages = stored?.pages || [];
        const pageUrl = p => gh.url(`${gh.repoPath(repo)}/${kind}`, { state, per_page: PAGE_SIZE, page: p });
        const maxPages = kind === "issues" ? MAX_ISSUE_SCAN_PAGES : MAX_LIST_PAGES;
        const changedCards = [];
        const pages = [];
        let collected = 0;

        const fetchPage = async (idx, url) => {
          const prev = prevPages[idx]?.url === url ? prevPages[idx] : null;
          gate("core", { background, group: `list:${repo}` });
          const ans = await guarded(() => gh.conditional(url, { etag: fresh ? "" : prev?.etag || "" }), `list:${repo}`);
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
          return { notMod, links, rows: ids.map(id => overlay(db.entity(repo, id))).filter(Boolean) };
        };

        const p1 = await fetchPage(0, pageUrl(1));
        const lastPg = p1.links?.last ? Number(new URL(p1.links.last).searchParams.get("page")) : 0;
        const est = Math.min(maxPages, lastPg > 0 ? lastPg : (p1.links?.next ? 2 : 1));
        let complete = !p1.links?.next;
        if (!complete && collected < MAX_LIST_ITEMS && !p1.notMod) {
          db.putQuery(repo, kind, state, { pages: pages.filter(Boolean), fetchedAt: now(), complete: false });
          emit("lists", lk);
        }
        if (p1.rows.length) onChunk?.(p1.rows, { page: 1, total: est });

        const total = kind === "pulls" ? Math.min(MAX_LIST_PAGES, lastPg || MAX_LIST_PAGES) : maxPages;
        let nextUrl = p1.links?.next || "";
        for (let pg = 2; !complete && pg <= total && collected < MAX_LIST_ITEMS && (kind === "pulls" || nextUrl);) {
          const batch = kind === "pulls"
            ? Array.from({ length: Math.min(PAGE_CONCURRENCY, total - pg + 1) }, (_, i) => [pg + i, pageUrl(pg + i)])
            : [[pg, nextUrl]];
          pg += batch.length;
          const resList = await Promise.all(batch.map(async ([n, u]) => [n, await fetchPage(n - 1, u)]));
          for (const [n, rec] of resList) {
            if (rec.rows.length) onChunk?.(rec.rows, { page: n, total: Math.max(n, kind === "pulls" ? total : est) });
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
        if (stored && stored.complete === complete && sameValue(trimmed.map(p => p.ids), prevPages.map(p => p.ids))) {
          stored.fetchedAt = now();
        } else {
          db.putQuery(repo, kind, state, { pages: trimmed, fetchedAt: now(), complete });
        }
        listErrors.delete(lk);
        emit("lists", lk);
        if (changedCards.length) emit("cards", [...new Set(changedCards)]);
        return list({ repo, kind, state });
      } catch (e) {
        if (!background || !db.query(repo, kind, state)) listErrors.set(lk, { code: errCode(e), message: e?.message || "", at: now() });
        emit("lists", lk);
        throw e;
      }
    });
  }

  function applyStates(repo, states) {
    const changed = [];
    for (const [n, s] of states) {
      if (!s) continue;
      const patch = {
        draft: s.draft, state: s.state, updatedAt: s.updatedAt,
        requested: s.review.requested, requestedTeams: s.review.requestedTeams,
        review: s.review, checks: s.checks, merge: s.merge,
      };
      for (const k of ["mergedAt", "closedAt", "comments", "additions", "deletions", "changedFiles"]) {
        if (s[k] !== undefined && s[k] !== null) patch[k] = s[k];
      }
      if (db.patchEntity(repo, n, p => ({ ...p, ...patch, ...(s.headSha ? { head: { ...(p.head || { ref: "" }), sha: s.headSha } } : {}) }))) {
        changed.push(itemKey(repo, n));
      }
    }
    if (changed.length) emit("items", changed);
    return states;
  }

  function pullStates({ repo, numbers = [] } = {}, { background = true } = {}) {
    checkRepo(repo);
    syncAccount();
    const wanted = [...new Set(numbers)].filter(n => Number.isInteger(n) && n > 0).slice(0, entities.PULL_STATE_BATCH);
    if (!wanted.length) return Promise.resolve(new Map());
    return dedupe(running, `S:${repoKey(repo)}|${wanted.join(",")}`, async () => {
      await db.ready(repo);
      const gh = await client();
      if (!gh) return new Map();
      const at = now();
      const group = `states:${repo}`;
      if (graphqlState !== "unavailable") {
        const ask = async v => {
          gate("graphql", { background, group });
          const q = entities.pullStateQuery(repo, wanted, v);
          return { q, res: await guarded(() => gh.graphql(q.query, q.variables), group) };
        };
        for (const variant of graphqlState === "rollup" ? ["rollup"] : ["counts", "rollup"]) {
          try {
            const { q, res } = await ask(variant);
            if (variant === "counts" && entities.isSchemaError(res.errors)) { graphqlState = "rollup"; continue; }
            if (graphqlState === "unknown") graphqlState = "available";
            return applyStates(repo, entities.parsePullStates(res.data, q.numbers, at));
          } catch (e) {
            if (e?.status === 404 || e?.code === "access") { graphqlState = "unavailable"; break; }
            if (variant === "counts" && (entities.isSchemaError(e?.graphqlErrors) || e?.code === "invalid")) { graphqlState = "rollup"; continue; }
            throw e;
          }
        }
      }
      const states = new Map();
      await runPool(wanted, 4, async n => {
        const e = db.entity(repo, n);
        const sha = e?.head?.sha || "";
        gate("core", { background, group });
        const [revR, chk] = await Promise.all([
          getCond(gh, repo, gh.url(`${gh.repoPath(repo)}/pulls/${n}/reviews`, { per_page: PAGE_SIZE }), { group }).catch(() => null),
          fetchChecks(gh, repo, sha, { group, safe: true }),
        ]);
        const revs = revR?.status === 200 && Array.isArray(revR.body) ? revR.body.map(entities.slimReview).filter(Boolean) : null;
        const reqMeta = { requested: e?.requested || [], requestedTeams: e?.requestedTeams || [], at };
        states.set(n, {
          draft: Boolean(e?.draft), state: e?.state || "open", updatedAt: e?.updatedAt || "", headSha: sha,
          review: revs ? entities.reviewSummary(revs, reqMeta) : (e?.review || entities.reviewSummary([], reqMeta)),
          checks: chk?.runs?.length ? entities.checksSummary(chk.runs, sha, at) : (e?.checks || entities.checksSummary([], sha, at)),
          merge: e?.merge || { mergeable: "UNKNOWN", behind: null, state: null },
        });
      });
      return applyStates(repo, states);
    });
  }

  function detail({ repo, number } = {}) {
    syncAccount();
    if (!REPO_RE.test(String(repo || "")) || !Number.isInteger(number)) return null;
    const key = itemKey(repo, number);
    const entity = overlay(db.entity(repo, number));
    const s = db.detail(repo, number) || null;
    const tl = s && (Array.isArray(s.comments) || Array.isArray(s.reviews))
      ? [...(s.comments || []), ...(s.reviews || [])].sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")))
      : null;
    const comb = layer.apply(`detail:${key}`, { entity, body: s?.body || null, timeline: tl, checks: s?.checks || null, files: s?.files || null });
    const extras = detailExtras.get(key) || null;
    const map = sectionStates.get(key) || {};
    const mBusy = running.has(`D:${key}|main`);
    const fBusy = running.has(`D:${key}|files`);
    const sections = {};
    for (const [n, field, busy] of [["item", "body", mBusy], ["comments", "comments", mBusy], ["reviews", "reviews", mBusy], ["checks", "checks", mBusy], ["files", "files", fBusy]]) {
      sections[n] = map[n] || (s?.[field] !== undefined ? "ready" : busy ? "loading" : "idle");
    }
    return {
      entity, ...comb, at: s?.touchedAt || 0,
      reactions: extras?.reactions || null, threads: extras?.threads || null, commits: extras?.commits || null, extras,
      sections, failed: [...(failedPosts.get(key) || [])],
    };
  }

  async function loadSection(gh, repo, number, sec, path, slimFn, { maxPages = 5, accept, background, fresh, onData, onDone } = {}) {
    const key = itemKey(repo, number);
    setSec(key, sec, "loading");
    if (sec === "files") emit("detail", key);
    const res = await fetchPages(gh, repo, gh.url(`${gh.repoPath(repo)}${path}`, { per_page: PAGE_SIZE }), maxPages, { accept, background, fresh });
    if (!res.notModified && res.items) {
      const arr = res.items.map(slimFn).filter(Boolean);
      db.putDetail(repo, number, { [sec]: arr });
      onData?.(arr);
    } else if (!db.detail(repo, number)?.[sec]) {
      db.putDetail(repo, number, { [sec]: [] });
    }
    setSec(key, sec, "ready");
    emit("detail", key);
    onDone?.(sec);
    return db.detail(repo, number)?.[sec] || [];
  }

  function loadDetail({ repo, number, kind } = {}, { fresh = false, background = false, onSection = null } = {}) {
    checkItem(repo, number);
    syncAccount();
    const key = itemKey(repo, number);
    return dedupe(running, `D:${key}|main`, async () => {
      const gh = await readyClient(repo);
      const known = db.entity(repo, number);
      const rp = gh.repoPath(repo);
      let resolved = kind || known?.kind || "";
      const done = (n, st = "ready") => { setSec(key, n, st); emit("detail", key); if (st === "ready") onSection?.(n); };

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
          if (slim) { db.putEntities(repo, [slim]); emit("items", key); }
          db.putDetail(repo, number, { body: { html: typeof raw.body_html === "string" ? raw.body_html : null, text: typeof raw.body === "string" ? raw.body : "" } });
        }
        done("item");
        return db.entity(repo, number);
      };

      const loadReviews = () => loadSection(gh, repo, number, "reviews", `/pulls/${number}/reviews`, entities.slimReview, {
        accept: HTML_TYPE, background, fresh, onDone: onSection,
        onData: revs => db.patchEntity(repo, number, e => ({
          ...e,
          review: entities.reviewSummary(revs, { requested: e.requested || [], requestedTeams: e.requestedTeams || [], at: now() }),
        })),
      });

      const loadChecks = async sha => {
        if (!sha) { done("checks"); return; }
        setSec(key, "checks", "loading");
        const chk = await fetchChecks(gh, repo, sha, { group: `detail:${repo}`, fresh });
        if (chk && !(chk.notMod && db.detail(repo, number)?.checks)) {
          const summary = entities.checksSummary(chk.runs, sha, now());
          db.putDetail(repo, number, { checks: { sha, summary, runs: chk.runs } });
          db.patchEntity(repo, number, e => ({ ...e, checks: summary }));
          emit("items", key);
        }
        done("checks");
      };

      const itemP = loadItem();
      const tasks = [itemP, loadSection(gh, repo, number, "comments", `/issues/${number}/comments`, entities.slimComment, { accept: HTML_TYPE, background, fresh, onDone: onSection })];
      if (resolved === "pull") tasks.push(loadReviews(), known?.head?.sha ? loadChecks(known.head.sha) : itemP.then(e => loadChecks(e?.head?.sha || "")));
      const outcomes = await Promise.allSettled(tasks);
      if (resolved !== "pull" && db.entity(repo, number)?.kind === "pull") {
        await Promise.allSettled([loadReviews(), loadChecks(db.entity(repo, number)?.head?.sha || "")]);
      }
      if (outcomes[0].status === "rejected") { done("item", "error"); throw outcomes[0].reason; }
      return detail({ repo, number });
    });
  }

  function loadFiles({ repo, number } = {}, { fresh = false } = {}) {
    checkItem(repo, number);
    syncAccount();
    const key = itemKey(repo, number);
    return dedupe(running, `D:${key}|files`, async () => loadSection(
      await readyClient(repo), repo, number, "files", `/pulls/${number}/files`, entities.slimFile, { maxPages: 10, fresh }
    ));
  }

  async function loadExtras({ repo, number } = {}) {
    checkItem(repo, number);
    if (graphqlState === "unavailable") return null;
    syncAccount();
    const gh = await client();
    if (typeof gh?.graphql !== "function") return null;
    try {
      const q = entities.pullThreadsQuery(repo, number);
      const parsed = entities.parsePullExtras((await guarded(() => gh.graphql(q.query, q.variables), `extras:${repo}`)).data);
      if (parsed) { const k = itemKey(repo, number); remember(detailExtras, k, parsed, 300); emit("detail", k); }
      return parsed;
    } catch {
      return null;
    }
  }

  function postMutation({ repo, number, pending, patchEntity, writeFn, settledEntity, failMeta }) {
    const key = itemKey(repo, number);
    let posted = null;
    return optimistic(layer, {
      key: [`detail:${key}`, `item:${key}`],
      patch: (rec, lk) => (lk.startsWith("detail:") ? { ...rec, timeline: [...(rec?.timeline || []), pending] } : patchEntity(rec)),
      write: async () => {
        const gh = await readyClient(null);
        posted = await writeFn(gh);
        const f = posted.kind === "review" ? "reviews" : "comments";
        const cur = db.detail(repo, number)?.[f] || [];
        if (!cur.some(x => x.id === posted.id)) db.putDetail(repo, number, { [f]: [...cur, posted] });
        emit("detail", key);
        return posted;
      },
      settled: (live, lk) => (lk.startsWith("detail:")
        ? Boolean(posted && (live?.timeline || []).some(e => e.id === posted.id))
        : Boolean(posted) && settledEntity(live)),
    }).catch(e => {
      const cur = failedPosts.get(key) || [];
      cur.push({ id: pending.id, ...failMeta, at: pending.at, failed: true, code: errCode(e), message: e?.message || "" });
      failedPosts.set(key, cur);
      emit("detail", key);
      throw e;
    });
  }

  const ensureCards = () => (cardsLoading && cardsAccount === db.account
    ? cardsLoading
    : (cardsAccount = db.account, cardsLoading = db.cardsReady().then(() => emit("cards")).catch(() => null)));

  function lookup(url) {
    const at = parseCardUrl(url);
    if (!at) return null;
    syncAccount();
    if (!db.cardsLoaded()) { void ensureCards(); return null; }
    let best = at.kind === "issue" || at.kind === "pull" ? entities.cardOf(db.entity(at.repo, at.number)) : null;
    const stored = db.card(cardKey(at));
    if (stored && (!best || String(stored.updated || "") > String(best.updated || ""))) best = stored;
    if (!best && at.kind === "commit" && at.sha.length < 40) {
      const pfx = `${at.repo.toLowerCase()}@${at.sha}`;
      for (const [k, e] of db.cardEntries()) if (k.startsWith(pfx)) { best = e.card; break; }
    }
    return best;
  }

  async function fetchCard(url, opts = {}) {
    const at = parseCardUrl(url);
    if (!at || !connected()) return null;
    if (!isCardBaseCompatible(curSession().apiBase, { allowLoopbackHttp: loopbackHttpAllowed() })) {
      return opts?.status ? { state: "mismatch" } : null;
    }
    const key = cardKey(at);
    if (!opts?.force) {
      const m = cardMemo.get(key);
      if (m?.gone && now() - m.gone.at < CARD_GONE_MS) return opts?.status ? { state: "gone", status: m.gone.status } : null;
      if (m?.fetchedAt && now() - m.fetchedAt < CARD_REUSE_MS) return lookup(url) || m.card || null;
      syncAccount();
      await ensureCards();
      const s = db.cardEntry(key);
      if (s?.card && now() - (+s.at || 0) < CARD_REUSE_MS) return lookup(url) || s.card;
    }
    const out = await dedupe(running, `C:${key}`, async () => {
      try {
        const gh = await client();
        if (!gh) return { card: null };
        await ensureCards();
        gate("core", { group: "cards" });
        const rp = gh.repoPath(at.repo);
        const path = at.kind === "repo" ? rp : at.kind === "commit" ? `${rp}/commits/${at.sha}` : `${rp}/issues/${at.number}`;
        const s = db.cardEntry(key);
        const ans = await guarded(() => gh.conditional(gh.url(path), { etag: s?.etag || "" }), "cards");
        const card = ans.status === 304 && s ? s.card : cardSummary(ans.body, at);
        if (card) {
          remember(cardMemo, key, { card, fetchedAt: now() }, MAX_SESSION_CARDS);
          db.putCard(key, card, ans.etag || "");
        }
        return { card };
      } catch (e) {
        logger?.warn?.("projects.fetch-failed", { code: errCode(e) });
        if (e?.code === "access" && (e.status === 404 || e.status === 410)) {
          remember(cardMemo, key, { gone: { at: now(), status: e.status } }, MAX_SESSION_CARDS);
          return { goneStatus: e.status };
        }
        return { card: null };
      }
    });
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
    item: ({ repo, number } = {}) => (syncAccount(), REPO_RE.test(String(repo || "")) && Number.isInteger(number) ? overlay(db.entity(repo, number)) : null),
    detail,
    loadDetail,
    loadFiles,
    loadExtras,
    invalidateItem: (repo, n) => db.dropValidators(repo, u => u.includes(`/${n}`) || u.endsWith("/pulls") || u.endsWith("/issues")),
    async comment({ repo, number, body }) {
      checkRepo(repo);
      const text = String(body || "").trim();
      if (!text) throw new Error(t("Write a comment first."));
      const pending = { id: `pending-${++seq}`, kind: "comment", author: connection.state().login || "", body: text, at: new Date(now()).toISOString(), pending: true };
      const bump = r => ({ ...r, comments: (+r?.comments || 0) + 1 });
      return postMutation({
        repo, number, pending, failMeta: { kind: "comment", body: text }, patchEntity: bump, settledEntity: () => true,
        writeFn: async gh => {
          const ans = await guarded(() => gh.addComment(repo, number, text), "posts");
          db.dropValidators(repo, u => u.includes(`/issues/${number}/comments`));
          db.patchEntity(repo, number, bump);
          return entities.slimComment(ans) || { ...pending, id: `c-${pending.id}`, pending: false };
        },
      });
    },
    async review({ repo, number, event, body = "" }) {
      checkRepo(repo);
      const state = REVIEW_EVENTS[event];
      const text = String(body || "").trim();
      if (!state) throw new Error(t("Unknown action."));
      if (!text && event !== "APPROVE") throw new Error(t(event === "REQUEST_CHANGES" ? "Say what should change." : "Write a comment first."));
      const viewer = connection.state().login || "";
      const login = viewer.toLowerCase();
      const known = db.entity(repo, number);
      if (event !== "COMMENT" && known && (known.kind !== "pull" || known.state !== "open" || known.author.toLowerCase() === login)) {
        throw new Error(t("Only an open pull request by someone else can be reviewed here."));
      }
      const pending = { id: `pending-${++seq}`, kind: "review", state, author: viewer, body: text, at: new Date(now()).toISOString(), pending: true };
      const opinion = state !== "COMMENTED";
      const applyRev = e => {
        const latest = { ...e?.review?.latest, ...(opinion ? { [login]: state } : {}) };
        const req = (e?.requested || []).filter(n => n.toLowerCase() !== login);
        return {
          ...e, requested: req,
          review: entities.reviewSummary(Object.entries(latest).map(([author, v]) => ({ author, state: v })), { requested: req, requestedTeams: e?.requestedTeams || [], at: now() }),
        };
      };
      return postMutation({
        repo, number, pending, failMeta: { kind: "review", event, state, body: text }, patchEntity: applyRev,
        settledEntity: live => !opinion || live?.review?.latest?.[login] === state,
        writeFn: async gh => {
          if (event !== "COMMENT" && !known) {
            const p = await guarded(() => gh.pull(repo, number), "posts");
            if (p?.state !== "open" || String(p?.user?.login || "").toLowerCase() === login) {
              throw new Error(t("Only an open pull request by someone else can be reviewed here."));
            }
          }
          const ans = await guarded(() => gh.review(repo, number, { event, body: text }), "posts");
          db.dropValidators(repo, u => u.includes(`/pulls/${number}/reviews`));
          db.patchEntity(repo, number, applyRev);
          return entities.slimReview(ans) || { ...pending, id: `r-${pending.id}`, pending: false };
        },
      });
    },
    discardFailed({ repo, number, id } = {}) {
      const k = itemKey(repo, number);
      const kept = (failedPosts.get(k) || []).filter(e => e.id !== id);
      if (kept.length) failedPosts.set(k, kept);
      else failedPosts.delete(k);
      emit("detail", k);
    },
    lookup,
    fetchCard,
    async remoteHead({ repo, branch } = {}) {
      try {
        checkRepo(repo);
        if (!BRANCH_RE.test(String(branch || "")) || !connected()
          || !isCardBaseCompatible(curSession().apiBase, { allowLoopbackHttp: loopbackHttpAllowed() })
          || !tracker.allows("core", { background: true, group: "heads" })) return null;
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
      const v = db.inbox();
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
        const prev = db.inbox();
        const used = {};
        const rows = new Map();
        for (let i = 0; i < wanted.length; i += 10) {
          const q = ["is:open", "is:pr", "review-requested:@me", "archived:false", ...wanted.slice(i, i + 10).map(r => `repo:${r}`)].join(" ");
          const url = gh.url("/search/issues", { q, per_page: 50, sort: "updated", order: "desc" });
          gate("search", { background, group: "inbox" });
          const st = prev?.validators?.[url];
          const ans = await guarded(() => gh.conditional(url, { etag: st?.etag || "" }), "inbox");
          const found = ans.status === 304 && st ? st.rows : (Array.isArray(ans.body?.items) ? ans.body.items : []).map(entities.inboxRowOf).filter(Boolean);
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
    status() {
      const { offline, offlineSince, blockedUntil, ...rate } = tracker.snapshot();
      return { rate, offline, offlineSince, blockedUntil, graphql: graphqlState, account: db.account, connected: connected() };
    },
    setOnline(v) { tracker.setOnline(Boolean(v)); if (v) connection.noteOnline?.(); emit("status"); },
    async clear() {
      await db.clear();
      for (const m of clearables) m.clear();
      cardsLoading = null;
      graphqlState = "unknown";
      for (const r of ["lists", "items", "cards", "inbox"]) emit(r);
    },
    flush: () => db.flush(),
    async dispose() { if (!disposed) { disposed = true; listeners.clear(); layer.dispose(); await db.dispose(); } },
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
    const info = await cond(gh, gh.url(base), b => ({ defaultBranch: String(b?.default_branch || ""), private: Boolean(b?.private), pushedAt: String(b?.pushed_at || "") || null }));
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
      if (!m || !kept.has(`${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`.toLowerCase())) delete model.validators[u];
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
      : Promise.allSettled([...touched].filter(([k]) => now() - (model.repos[k]?.fetchedAt || 0) >= REPO_STATE_REUSE_MS).map(([k, orig]) => load(model.repos[k]?.repo || orig, { background: true })))),
    clear() { sync(); model = { repos: {}, validators: {} }; touched.clear(); snap?.clear(); },
    dispose() { snap?.dispose(); snap = null; },
  };
}

module.exports = {
  LIST_KINDS, LIST_STATES, DATA_REASONS, MAX_LIST_PAGES, MAX_ISSUE_SCAN_PAGES,
  MAX_LIST_ITEMS, PAGE_CONCURRENCY, CARD_REUSE_MS, CARD_GONE_MS, MAX_SESSION_CARDS,
  REPO_STATE_REUSE_MS, LAST_LOGIN_STORAGE_KEY, createRateTracker, createProjectsData, createRepoStates,
};
