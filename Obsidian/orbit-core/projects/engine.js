"use strict";

const { t } = require("../runtime/i18n");
const { optimisticLayer, optimistic } = require("../ui/optimistic");
const entities = require("./entities");
const { createProjectsStore } = require("./store");

const LIST_KINDS = Object.freeze(["pulls", "issues"]);
const LIST_STATES = Object.freeze(["open", "closed", "all"]);
const DATA_REASONS = Object.freeze(["lists", "items", "detail", "cards", "inbox", "status"]);
const MAX_LIST_PAGES = 5, MAX_ISSUE_SCAN_PAGES = 25, MAX_LIST_ITEMS = 500, PAGE_CONCURRENCY = 3, PAGE_SIZE = 100;
const CARD_REUSE_MS = 3600000, CARD_GONE_MS = 600000, MAX_SESSION_CARDS = 400, LEGACY_CACHE_MAX_BYTES = 16 * 1024 * 1024;
const LAST_LOGIN_STORAGE_KEY = "orbit-projects-last-login", LEGACY_IMPORT_STORAGE_KEY = "orbit-projects-legacy-cache-imported";
const LIST_PAGE_KEY = /^(?:full |part )?https?:\/\/[^/\s]+(?:\/api\/v3)?\/repos\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/(pulls|issues)\?([^\s]*)$/;
const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/, BRANCH_RE = /^[A-Za-z0-9._/-]{1,255}$/;
const REVIEW_EVENTS = Object.freeze({ APPROVE: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED", COMMENT: "COMMENTED" });
const RESERVES = Object.freeze({ core: 300, graphql: 300, search: 5 });
const HTML_TYPE = "application/vnd.github.html+json";

const listKey = (r, k, s) => `${entities.repoKey(r)}|${k}|${s}`;
const errCode = e => String(e?.code || "failed");
const remember = (m, k, v, max) => { m.delete(k); m.set(k, v); while (m.size > max) m.delete(m.keys().next().value); };
const dedupe = (m, k, fn) => {
  if (m.has(k)) return m.get(k);
  const p = Promise.resolve().then(fn).finally(() => { if (m.get(k) === p) m.delete(k); });
  m.set(k, p);
  return p;
};

function createRateTracker({ now = () => Date.now() } = {}) {
  const res = { core: { limit: 5000, remaining: 5000, resetAt: 0 }, graphql: { limit: 5000, remaining: 5000, resetAt: 0 }, search: { limit: 30, remaining: 30, resetAt: 0 } };
  const sec = new Map();
  let offline = false, offlineSince = 0;
  const bOf = n => res[n] || res.core;
  const blockedUntil = (r = "core", g = "default") => {
    const t0 = now(), b = bOf(r), s = sec.get(g);
    return Math.max(b.remaining <= 0 && b.resetAt > t0 ? b.resetAt : 0, s?.until > t0 ? s.until : 0);
  };
  return {
    noteHeaders(h, fb = "core") {
      if (!h || typeof h !== "object") return;
      const b = bOf(String(h["x-ratelimit-resource"] || fb).toLowerCase());
      const l = +h["x-ratelimit-limit"], r = +h["x-ratelimit-remaining"], rst = +h["x-ratelimit-reset"];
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
      } else {
        const b = bOf(String(e?.resource || "core").toLowerCase());
        b.remaining = 0; b.resetAt = Math.max(+e?.reset || 0, t0 + 60000);
      }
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
      let max = Math.max(...Object.keys(res).map(k => blockedUntil(k)), ...[...sec.values()].map(s => (s.until > now() ? s.until : 0)), 0);
      return { core: { ...res.core }, graphql: { ...res.graphql }, search: { ...res.search }, offline, offlineSince, blockedUntil: max };
    },
  };
}

function legacyCacheModel(text, { cardSummary, cardKey, parseCardUrl }) {
  let entries;
  try { entries = JSON.parse(text)?.entries; } catch { return null; }
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) return null;
  const cards = new Map(), lists = [];
  const addCard = c => { if (c) { const k = cardKey(c), old = cards.get(k); if (!old || String(c.updated || "") >= String(old.updated || "")) cards.set(k, c); } };
  for (const [k, e] of Object.entries(entries)) {
    if (!e || typeof e !== "object") continue;
    const m = LIST_PAGE_KEY.exec(k);
    if (m && Array.isArray(e.body)) {
      const p = new URLSearchParams(m[4]), st = p.get("state") || "open";
      if ((p.get("page") || "1") === "1" && !p.has("head") && !p.has("since") && LIST_STATES.includes(st)) {
        const repo = `${m[1]}/${m[2]}`, kind = m[3], items = e.body.map(i => entities.slimItem(i, repo)).filter(Boolean);
        lists.push({ repo, kind, state: st, entities: items, ids: items.filter(x => kind === "pulls" || x.kind === "issue").map(x => x.number), at: +e.at || 0 });
        for (const i of e.body) addCard(cardSummary(i, parseCardUrl(i?.html_url)));
        continue;
      }
    }
    if (!Array.isArray(e.body)) addCard(cardSummary(e.body));
  }
  return { cards, lists };
}

async function runPool(items, limit, work) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (i < items.length) await work(items[i++]); }));
}

function createProjectsData({ app, connection, session, http, pluginDir, logger = null, now = () => Date.now(), githubHelpers }) {
  const { GitHubError, isCardBaseCompatible, loopbackHttpAllowed, parseCardUrl, cardKey, cardSummary } = githubHelpers;
  const db = createProjectsStore({ app, pluginDir, now }), tracker = createRateTracker({ now }), layer = optimisticLayer({ app });
  const listeners = new Set(), pendingEvents = new Map(), runningLists = new Map(), runningDetails = new Map(), runningStates = new Map(), cardFetches = new Map();
  const clearables = [new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), new Map()];
  const [listErrors, sectionStates, listMemo, failedPosts, heads, cardGone, cardFetchedAt, cardRecent, detailExtras] = clearables;
  let inboxRunning = null, cardsLoading = null, cardsAccount = "", legacyImport = null, graphqlState = "unknown", flushScheduled = false, sequence = 0, disposed = false;

  const curSession = () => (typeof session === "function" ? session() : session) || {};
  const checkRepo = r => { if (!REPO_RE.test(String(r || ""))) throw new GitHubError("invalid"); };
  const ls = (k, v) => { try { return v === undefined ? app?.loadLocalStorage?.(k) : app?.saveLocalStorage?.(k, v); } catch { return ""; } };
  const connected = () => { const c = curSession(); return Boolean(c?.source && connection.usable(c.source, c.apiBase, c.actor)); };
  const overlay = e => (e ? layer.apply(`item:${entities.itemKey(e.repo, e.number)}`, e) : null);
  const setSec = (k, n, v) => { const m = sectionStates.get(k) || (sectionStates.set(k, {}), sectionStates.get(k)); m[n] = v; };

  function syncAccount() {
    const cur = curSession(), st = connection.state(), prev = ls(LAST_LOGIN_STORAGE_KEY);
    const login = (st.login || cur.expectedActor || cur.actor || (typeof prev === "string" ? prev : "") || "").toLowerCase();
    const base = String(cur.apiBase || "https://api.github.com").replace(/^https?:\/\//i, "").replace(/\/+$/, "").toLowerCase();
    if (st.login) ls(LAST_LOGIN_STORAGE_KEY, String(st.login).toLowerCase());
    if (db.setAccount(login ? `${login}@${base}` : "")) {
      for (const m of clearables) m.clear();
      cardsLoading = legacyImport = null; graphqlState = "unknown";
    }
    return db.account;
  }

  function emit(reason, keys = []) {
    if (disposed) return;
    const set = pendingEvents.get(reason) || (pendingEvents.set(reason, new Set()), pendingEvents.get(reason));
    for (const k of Array.isArray(keys) ? keys : [keys]) if (k) set.add(k);
    if (flushScheduled) return;
    flushScheduled = true;
    queueMicrotask(() => {
      flushScheduled = false;
      if (disposed) return;
      const batch = [...pendingEvents.entries()]; pendingEvents.clear();
      for (const [r, ks] of batch) for (const fn of [...listeners]) try { fn({ reason: r, keys: [...ks] }); } catch {}
    });
  }

  layer.onChange(({ key }) => { if (key.startsWith("item:")) emit("items", key.slice(5)); else if (key.startsWith("detail:")) emit("detail", key.slice(7)); });

  async function client({ force = false } = {}) {
    const cur = curSession(), req = typeof http === "function" ? http : undefined, allow = Boolean(loopbackHttpAllowed?.());
    if (!cur.source) return null;
    if (!connection.state().connected) {
      const login = await connection.restore({ source: cur.source, apiBase: cur.apiBase, actor: cur.actor, expectedActor: cur.expectedActor, requireActor: cur.requireActor, request: req, allowLoopbackHttp: allow, force });
      if (!login) return null;
      ls(LAST_LOGIN_STORAGE_KEY, String(login).toLowerCase()); syncAccount();
    }
    return connection.client({ request: req, allowLoopbackHttp: allow, rate: tracker });
  }

  async function readyClient(repo) {
    await db.ready(repo);
    const gh = await client();
    if (!gh) throw new GitHubError("auth", 401);
    return gh;
  }

  const gate = (r = "core", opts = {}) => {
    if (tracker.allows(r, opts)) return;
    throw opts.background && tracker.snapshot().offline ? new GitHubError("offline") : new GitHubError("rate", 429, tracker.blockedUntil(r, opts.group));
  };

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
    const rp = gh.repoPath(repo), ask = u => (safe ? getCond(gh, repo, u, { fresh, group }).catch(() => null) : getCond(gh, repo, u, { fresh, group }));
    const [r1, r2] = await Promise.all([ask(gh.url(`${rp}/commits/${sha}/check-runs`, { per_page: PAGE_SIZE })), ask(gh.url(`${rp}/commits/${sha}/status`))]);
    const notMod = r1?.status === 304 && r2?.status === 304;
    const runs = [
      ...(r1?.status === 200 && Array.isArray(r1.body?.check_runs) ? r1.body.check_runs.map(entities.slimCheckRun).filter(Boolean) : []),
      ...(r2?.status === 200 && Array.isArray(r2.body?.statuses) ? r2.body.statuses.map(entities.slimStatus).filter(Boolean) : []),
    ];
    return { notMod, runs };
  }

  function list({ repo, kind = "pulls", state = "open" } = {}) {
    syncAccount();
    if (!REPO_RE.test(String(repo || "")) || !LIST_KINDS.includes(kind) || !LIST_STATES.includes(state)) return { items: null, fetchedAt: 0, complete: false, loading: false, error: null };
    const lk = listKey(repo, kind, state);
    if (!db.loaded(repo)) void db.ready(repo).then(() => emit("lists", lk), () => {});
    const stored = db.query(repo, kind, state), loading = runningLists.has(lk), error = listErrors.get(lk) || null;
    if (!stored) return { items: null, fetchedAt: 0, complete: false, loading, error };
    const ids = stored.pages.flatMap(p => p.ids || []), memo = listMemo.get(lk);
    const items = memo && memo.stored === stored && memo.idsLen === ids.length && ids.every((id, i) => memo.items[i] === overlay(db.entity(repo, id)))
      ? memo.items
      : (listMemo.set(lk, { stored, idsLen: ids.length, items: ids.map(id => overlay(db.entity(repo, id))).filter(Boolean) }), listMemo.get(lk).items);
    return { items, fetchedAt: stored.fetchedAt || 0, complete: Boolean(stored.complete), loading, error };
  }

  async function fetchListPage(gh, url, { etag, kind, repo, fresh, background }) {
    gate("core", { background, group: `list:${repo}` });
    const ans = await guarded(() => gh.conditional(url, { etag: fresh ? "" : etag }), `list:${repo}`);
    if (ans.status === 304) return { notModified: true, etag: ans.etag || etag, links: ans.links };
    const slim = (Array.isArray(ans.body) ? ans.body : []).map(e => entities.slimItem(e, repo)).filter(Boolean);
    return { notModified: false, etag: ans.etag || "", links: ans.links, slim, kept: kind === "issues" ? slim.filter(e => e.kind === "issue") : slim };
  }

  function loadList({ repo, kind = "pulls", state = "open" } = {}, { fresh = false, background = false, onChunk = null } = {}) {
    checkRepo(repo);
    if (!LIST_KINDS.includes(kind) || !LIST_STATES.includes(state)) throw new GitHubError("invalid");
    syncAccount();
    const lk = listKey(repo, kind, state);
    return dedupe(runningLists, lk, async () => {
      try {
        const gh = await readyClient(repo), stored = db.query(repo, kind, state), prevPages = stored?.pages || [];
        const pageUrl = p => gh.url(`${gh.repoPath(repo)}/${kind}`, { state, per_page: PAGE_SIZE, page: p });
        const maxPages = kind === "issues" ? MAX_ISSUE_SCAN_PAGES : MAX_LIST_PAGES, changedCards = [], pages = [];
        let collected = 0;
        const record = (idx, url, res, prev) => {
          const links = res.notModified && prev ? (res.links?.next || res.links?.last ? res.links : prev.links) : res.links;
          if (!res.notModified || !prev) changedCards.push(...db.putEntities(repo, res.slim));
          const ids = res.notModified && prev ? prev.ids : res.kept.map(e => e.number);
          pages[idx] = { url, etag: res.etag || (res.notModified && prev ? prev.etag : ""), links, ids };
          collected += ids.length;
          return { rows: ids.map(id => overlay(db.entity(repo, id))).filter(Boolean), links };
        };
        const u1 = pageUrl(1), prev1 = prevPages[0]?.url === u1 ? prevPages[0] : null;
        const first = await fetchListPage(gh, u1, { etag: prev1?.etag || "", kind, repo, fresh, background });
        const p1 = record(0, u1, first, prev1);
        const lastPg = p1.links?.last ? Number(new URL(p1.links.last).searchParams.get("page")) : 0;
        const est = Math.min(maxPages, lastPg > 0 ? lastPg : (p1.links?.next ? 2 : 1));
        const hasMore = Boolean(p1.links?.next) && collected < MAX_LIST_ITEMS;
        if (hasMore && !first.notModified) { db.putQuery(repo, kind, state, { pages: pages.filter(Boolean), fetchedAt: now(), complete: false }); emit("lists", lk); }
        if (p1.rows.length) onChunk?.(p1.rows, { page: 1, total: est });
        let complete = !p1.links?.next;
        if (hasMore) {
          const total = kind === "pulls" ? Math.min(MAX_LIST_PAGES, lastPg || MAX_LIST_PAGES) : maxPages;
          let nextUrl = p1.links.next;
          for (let pg = 2; pg <= total && collected < MAX_LIST_ITEMS && (kind === "pulls" || nextUrl);) {
            const batch = kind === "pulls" ? Array.from({ length: Math.min(PAGE_CONCURRENCY, total - pg + 1) }, (_, i) => ({ n: pg + i, u: pageUrl(pg + i) })) : [{ n: pg, u: nextUrl }];
            pg += batch.length;
            const resList = await Promise.all(batch.map(async b => { const prev = prevPages[b.n - 1]?.url === b.u ? prevPages[b.n - 1] : null; return { ...b, prev, res: await fetchListPage(gh, b.u, { etag: prev?.etag || "", kind, repo, fresh, background }) }; }));
            let stop = false;
            for (const { n, u, prev, res } of resList) {
              const rec = record(n - 1, u, res, prev);
              if (rec.rows.length) onChunk?.(rec.rows, { page: n, total: Math.max(n, kind === "pulls" ? total : est) });
              nextUrl = rec.links?.next || "";
              if (!nextUrl) { complete = true; stop = true; break; }
            }
            if (stop) break;
          }
        }
        const trimmed = [];
        let budget = MAX_LIST_ITEMS;
        for (const p of pages.filter(Boolean)) {
          if (budget <= 0) { complete = false; break; }
          if (p.ids.length <= budget) { trimmed.push(p); budget -= p.ids.length; }
          else { trimmed.push({ ...p, ids: p.ids.slice(0, budget) }); budget = 0; complete = false; }
        }
        const same = Boolean(stored && trimmed.length === prevPages.length && stored.complete === complete && trimmed.every((p, i) => prevPages[i] && p.ids.length === prevPages[i].ids.length && p.ids.every((id, j) => id === prevPages[i].ids[j])));
        if (same) stored.fetchedAt = now();
        else db.putQuery(repo, kind, state, { pages: trimmed, fetchedAt: now(), complete });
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
      if (db.patchEntity(repo, n, p => ({
        ...p, draft: s.draft, state: s.state || p.state, updatedAt: s.updatedAt || p.updatedAt,
        ...(s.mergedAt ? { mergedAt: s.mergedAt } : {}), ...(s.closedAt ? { closedAt: s.closedAt } : {}),
        ...(s.comments !== undefined ? { comments: s.comments } : {}),
        ...(s.additions !== undefined ? { additions: s.additions, deletions: s.deletions, changedFiles: s.changedFiles } : {}),
        requested: s.review.requested, requestedTeams: s.review.requestedTeams, review: s.review, checks: s.checks, merge: s.merge,
        ...(s.headSha ? { head: { ...(p.head || { ref: "" }), sha: s.headSha } } : {}),
      }))) changed.push(entities.itemKey(repo, n));
    }
    if (changed.length) emit("items", changed);
    return states;
  }

  function pullStates({ repo, numbers = [] } = {}, { background = true } = {}) {
    checkRepo(repo); syncAccount();
    const wanted = [...new Set(numbers)].filter(n => Number.isInteger(n) && n > 0).slice(0, entities.PULL_STATE_BATCH);
    if (!wanted.length) return Promise.resolve(new Map());
    return dedupe(runningStates, `${entities.repoKey(repo)}|${wanted.join(",")}`, async () => {
      await db.ready(repo);
      const gh = await client();
      if (!gh) return new Map();
      const at = now(), group = `states:${repo}`;
      if (graphqlState !== "unavailable") {
        const variant = graphqlState === "rollup" ? "rollup" : "counts";
        const ask = async v => { gate("graphql", { background, group }); const q = entities.pullStateQuery(repo, wanted, v); return { q, res: await guarded(() => gh.graphql(q.query, q.variables), group) }; };
        try {
          let { q, res } = await ask(variant);
          if (variant === "counts" && entities.isSchemaError(res.errors)) { graphqlState = "rollup"; ({ q, res } = await ask("rollup")); }
          else if (graphqlState === "unknown") graphqlState = "available";
          return applyStates(repo, entities.parsePullStates(res.data, q.numbers, at));
        } catch (e) {
          if (e?.status === 404 || e?.code === "access") graphqlState = "unavailable";
          else if (variant === "counts" && (entities.isSchemaError(e?.graphqlErrors) || e?.code === "invalid")) { graphqlState = "rollup"; const { q, res } = await ask("rollup"); return applyStates(repo, entities.parsePullStates(res.data, q.numbers, at)); }
          else throw e;
        }
      }
      const states = new Map();
      await runPool(wanted, 4, async n => {
        const e = db.entity(repo, n), sha = e?.head?.sha || "", rp = gh.repoPath(repo);
        gate("core", { background, group });
        const [revR, chk] = await Promise.all([getCond(gh, repo, gh.url(`${rp}/pulls/${n}/reviews`, { per_page: PAGE_SIZE }), { group }).catch(() => null), fetchChecks(gh, repo, sha, { group, safe: true })]);
        const revs = revR?.status === 200 && Array.isArray(revR.body) ? revR.body.map(entities.slimReview).filter(Boolean) : null;
        states.set(n, {
          draft: Boolean(e?.draft), state: e?.state || "open", updatedAt: e?.updatedAt || "", headSha: sha,
          review: revs ? entities.reviewSummary(revs, { requested: e?.requested || [], requestedTeams: e?.requestedTeams || [], at }) : (e?.review || entities.reviewSummary([], { requested: e?.requested || [], requestedTeams: e?.requestedTeams || [], at })),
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
    const key = entities.itemKey(repo, number), entity = overlay(db.entity(repo, number)), s = db.detail(repo, number) || null;
    const baseTl = s && (Array.isArray(s.comments) || Array.isArray(s.reviews)) ? [...(s.comments || []), ...(s.reviews || [])].sort((a, b) => String(a.at || "").localeCompare(String(b.at || ""))) : null;
    const comb = layer.apply(`detail:${key}`, { entity, body: s?.body || null, timeline: baseTl, checks: s?.checks || null, files: s?.files || null });
    const extras = detailExtras.get(key) || null, map = sectionStates.get(key) || {}, mBusy = runningDetails.has(`${key}|main`), fBusy = runningDetails.has(`${key}|files`);
    const sec = (n, has, busy) => map[n] || (has ? "ready" : busy ? "loading" : "idle");
    return {
      entity, body: comb.body, timeline: comb.timeline, checks: comb.checks, files: comb.files, at: s?.touchedAt || 0,
      reactions: extras?.reactions || null, threads: extras?.threads || null, commits: extras?.commits || null, extras,
      sections: { item: sec("item", s?.body !== undefined, mBusy), comments: sec("comments", s?.comments !== undefined, mBusy), reviews: sec("reviews", s?.reviews !== undefined, mBusy), checks: sec("checks", s?.checks !== undefined, mBusy), files: sec("files", s?.files !== undefined, fBusy) },
      failed: [...(failedPosts.get(key) || [])],
    };
  }

  async function fetchPages(gh, repo, startUrl, maxPages, { accept, background, fresh } = {}) {
    const out = [];
    let url = startUrl, changed = false;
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

  function loadDetail({ repo, number, kind } = {}, { fresh = false, background = false, onSection = null } = {}) {
    checkRepo(repo);
    if (!Number.isInteger(number) || number < 1) throw new GitHubError("invalid");
    syncAccount();
    const key = entities.itemKey(repo, number);
    return dedupe(runningDetails, `${key}|main`, async () => {
      const gh = await readyClient(repo), known = db.entity(repo, number), rp = gh.repoPath(repo);
      let resolvedKind = kind || known?.kind || "";
      const done = (n, st = "ready") => { setSec(key, n, st); emit("detail", key); if (st === "ready") onSection?.(n); };
      const loadItem = async () => {
        setSec(key, "item", "loading");
        const pk = resolvedKind === "pull" ? "pulls" : "issues";
        const ans = await getCond(gh, repo, gh.url(`${rp}/${pk}/${number}`), { accept: HTML_TYPE, fresh });
        if (ans.status === 200 && ans.body) {
          let raw = ans.body;
          if (pk === "issues" && raw.pull_request) {
            resolvedKind = "pull";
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
      const loadSec = async (sec, path, slimFn, onData) => {
        setSec(key, sec, "loading");
        const res = await fetchPages(gh, repo, gh.url(`${rp}${path}`, { per_page: PAGE_SIZE }), 5, { accept: HTML_TYPE, background, fresh });
        if (!res.notModified && res.items) { const arr = res.items.map(slimFn).filter(Boolean); db.putDetail(repo, number, { [sec]: arr }); onData?.(arr); }
        else if (!db.detail(repo, number)?.[sec]) db.putDetail(repo, number, { [sec]: [] });
        done(sec);
      };
      const loadReviews = () => loadSec("reviews", `/pulls/${number}/reviews`, entities.slimReview, revs => db.patchEntity(repo, number, e => ({ ...e, review: entities.reviewSummary(revs, { requested: e.requested || [], requestedTeams: e.requestedTeams || [], at: now() }) })));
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
      const itemP = loadItem(), tasks = [itemP, loadSec("comments", `/issues/${number}/comments`, entities.slimComment)];
      if (resolvedKind === "pull") tasks.push(loadReviews(), known?.head?.sha ? loadChecks(known.head.sha) : itemP.then(e => loadChecks(e?.head?.sha || "")));
      const outcomes = await Promise.allSettled(tasks);
      if (resolvedKind !== "pull" && db.entity(repo, number)?.kind === "pull") await Promise.allSettled([loadReviews(), loadChecks(db.entity(repo, number)?.head?.sha || "")]);
      if (outcomes[0].status === "rejected") { done("item", "error"); throw outcomes[0].reason; }
      return detail({ repo, number });
    });
  }

  function loadFiles({ repo, number } = {}, { fresh = false } = {}) {
    checkRepo(repo);
    if (!Number.isInteger(number) || number < 1) throw new GitHubError("invalid");
    syncAccount();
    const key = entities.itemKey(repo, number);
    return dedupe(runningDetails, `${key}|files`, async () => {
      const gh = await readyClient(repo);
      setSec(key, "files", "loading"); emit("detail", key);
      const res = await fetchPages(gh, repo, gh.url(`${gh.repoPath(repo)}/pulls/${number}/files`, { per_page: PAGE_SIZE }), 10, { fresh });
      if (!res.notModified && res.items) db.putDetail(repo, number, { files: res.items.map(entities.slimFile).filter(Boolean) });
      else if (!db.detail(repo, number)?.files) db.putDetail(repo, number, { files: [] });
      setSec(key, "files", "ready"); emit("detail", key);
      return db.detail(repo, number)?.files || [];
    });
  }

  async function loadExtras({ repo, number } = {}) {
    checkRepo(repo);
    if (!Number.isInteger(number) || number < 1 || graphqlState === "unavailable") return null;
    syncAccount();
    const gh = await client();
    if (typeof gh?.graphql !== "function") return null;
    try {
      const q = entities.pullThreadsQuery(repo, number), parsed = entities.parsePullExtras((await guarded(() => gh.graphql(q.query, q.variables), `extras:${repo}`)).data);
      if (parsed) { const k = entities.itemKey(repo, number); remember(detailExtras, k, parsed, 300); emit("detail", k); }
      return parsed;
    } catch { return null; }
  }

  function postMutation({ repo, number, pending, patchEntity, writeFn, settledEntity, failMeta }) {
    const key = entities.itemKey(repo, number);
    let posted = null;
    return optimistic(layer, {
      key: [`detail:${key}`, `item:${key}`],
      patch: (rec, lk) => (lk.startsWith("detail:") ? { ...rec, timeline: [...(rec?.timeline || []), pending] } : patchEntity(rec)),
      write: async () => {
        const gh = await client();
        if (!gh) throw new GitHubError("auth", 401);
        posted = await writeFn(gh);
        const f = posted.kind === "review" ? "reviews" : "comments", cur = db.detail(repo, number)?.[f] || [];
        if (!cur.some(x => x.id === posted.id)) db.putDetail(repo, number, { [f]: [...cur, posted] });
        emit("detail", key);
        return posted;
      },
      settled: (live, lk) => (lk.startsWith("detail:") ? Boolean(posted && (live?.timeline || []).some(e => e.id === posted.id)) : Boolean(posted) && settledEntity(live)),
    }).catch(e => {
      const cur = failedPosts.get(key) || [];
      cur.push({ id: pending.id, ...failMeta, at: pending.at, failed: true, code: errCode(e), message: e?.message || "" });
      failedPosts.set(key, cur);
      emit("detail", key);
      throw e;
    });
  }

  async function importLegacyOnce() {
    if (!pluginDir || legacyImport || !db.account || !connection.state().connected || ls(LEGACY_IMPORT_STORAGE_KEY) === "1") return legacyImport;
    const acct = db.account;
    return (legacyImport = (async () => {
      const fs = app?.vault?.adapter, fp = `${pluginDir}/cache.json`;
      if (typeof fs?.read !== "function" || (typeof fs.exists === "function" && !(await fs.exists(fp))) || (typeof fs.stat === "function" && +(await fs.stat(fp))?.size > LEGACY_CACHE_MAX_BYTES)) return;
      const raw = await fs.read(fp), model = typeof raw === "string" && raw.length <= LEGACY_CACHE_MAX_BYTES ? legacyCacheModel(raw, { cardSummary, cardKey, parseCardUrl }) : null;
      if (!model || db.account !== acct) return;
      await db.cardsReady();
      for (const [k, c] of model.cards) if (!db.card(k)) db.putCard(k, c, "", 0);
      for (const l of model.lists) {
        await db.ready(l.repo);
        if (db.account !== acct) return;
        db.putEntities(l.repo, l.entities);
        if (!db.query(l.repo, l.kind, l.state)) db.putQuery(l.repo, l.kind, l.state, { pages: [{ url: "", etag: "", links: null, ids: l.ids }], fetchedAt: l.at, complete: false });
      }
      ls(LEGACY_IMPORT_STORAGE_KEY, "1");
      emit("cards"); emit("lists");
    })().catch(e => logger?.warn?.("projects.cache-failed", { code: errCode(e) })));
  }

  const ensureCards = () => (cardsLoading && cardsAccount === db.account ? cardsLoading : (cardsAccount = db.account, cardsLoading = db.cardsReady().then(() => { emit("cards"); return importLegacyOnce(); }).catch(() => null)));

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
    if (!isCardBaseCompatible(curSession().apiBase, { allowLoopbackHttp: loopbackHttpAllowed() })) return opts?.status ? { state: "mismatch" } : null;
    const key = cardKey(at);
    if (!opts?.force) {
      const gone = cardGone.get(key);
      if (gone && now() - gone.at < CARD_GONE_MS) return opts?.status ? { state: "gone", status: gone.status } : null;
      if (now() - (cardFetchedAt.get(key) || 0) < CARD_REUSE_MS) return lookup(url) || cardRecent.get(key) || null;
      syncAccount(); await ensureCards();
      const s = db.cardEntry(key);
      if (s?.card && now() - (+s.at || 0) < CARD_REUSE_MS) return lookup(url) || s.card;
    }
    const out = await dedupe(cardFetches, key, async () => {
      try {
        const gh = await client();
        if (!gh) return { card: null };
        await ensureCards();
        gate("core", { group: "cards" });
        const path = at.kind === "repo" ? gh.repoPath(at.repo) : at.kind === "commit" ? `${gh.repoPath(at.repo)}/commits/${at.sha}` : `${gh.repoPath(at.repo)}/issues/${at.number}`;
        const s = db.cardEntry(key), ans = await guarded(() => gh.conditional(gh.url(path), { etag: s?.etag || "" }), "cards");
        const card = ans.status === 304 && s ? s.card : cardSummary(ans.body, at);
        if (card) { cardGone.delete(key); remember(cardRecent, key, card, MAX_SESSION_CARDS); remember(cardFetchedAt, key, now(), MAX_SESSION_CARDS); db.putCard(key, card, ans.etag || ""); }
        return { card };
      } catch (e) {
        logger?.warn?.("projects.fetch-failed", { code: errCode(e) });
        if (e?.code === "access" && (e.status === 404 || e.status === 410)) { remember(cardGone, key, { at: now(), status: e.status }, MAX_SESSION_CARDS); return { goneStatus: e.status }; }
        return { card: null };
      }
    });
    return out?.goneStatus ? (opts?.status ? { state: "gone", status: out.goneStatus } : null) : out?.card || null;
  }

  return Object.freeze({
    reasons: DATA_REASONS,
    subscribe(fn) { if (typeof fn !== "function") throw new TypeError("subscribe needs a listener function."); listeners.add(fn); return () => listeners.delete(fn); },
    account: () => syncAccount(),
    viewer: () => connection.state().login || "",
    connected, client, list, loadList, pullStates,
    item: ({ repo, number } = {}) => { syncAccount(); return REPO_RE.test(String(repo || "")) && Number.isInteger(number) ? overlay(db.entity(repo, number)) : null; },
    detail, loadDetail, loadFiles, loadExtras,
    invalidateItem: (repo, n) => db.dropValidators(repo, u => u.includes(`/${n}`) || u.endsWith("/pulls") || u.endsWith("/issues")),
    async comment({ repo, number, body }) {
      checkRepo(repo);
      const text = String(body || "").trim();
      if (!text) throw new Error(t("Write a comment first."));
      const pending = { id: `pending-${++sequence}`, kind: "comment", author: connection.state().login || "", body: text, at: new Date(now()).toISOString(), pending: true };
      return postMutation({
        repo, number, pending, failMeta: { kind: "comment", body: text },
        patchEntity: r => ({ ...r, comments: (+r?.comments || 0) + 1 }), settledEntity: () => true,
        writeFn: async gh => {
          const ans = await guarded(() => gh.addComment(repo, number, text), "posts");
          db.dropValidators(repo, u => u.includes(`/issues/${number}/comments`));
          db.patchEntity(repo, number, e => ({ ...e, comments: (+e.comments || 0) + 1 }));
          return entities.slimComment(ans) || { ...pending, id: `c-${pending.id}`, pending: false };
        },
      });
    },
    async review({ repo, number, event, body = "" }) {
      checkRepo(repo);
      const state = REVIEW_EVENTS[event], text = String(body || "").trim();
      if (!state) throw new Error(t("Unknown action."));
      if (event === "REQUEST_CHANGES" && !text) throw new Error(t("Say what should change."));
      if (event === "COMMENT" && !text) throw new Error(t("Write a comment first."));
      const viewer = connection.state().login || "", login = viewer.toLowerCase(), known = db.entity(repo, number);
      if (event !== "COMMENT" && known && (known.kind !== "pull" || known.state !== "open" || known.author.toLowerCase() === login)) throw new Error(t("Only an open pull request by someone else can be reviewed here."));
      const pending = { id: `pending-${++sequence}`, kind: "review", state, author: viewer, body: text, at: new Date(now()).toISOString(), pending: true }, opinion = state !== "COMMENTED";
      const applyRev = e => {
        const latest = { ...e?.review?.latest };
        if (opinion) latest[login] = state;
        const req = (e?.requested || []).filter(n => n.toLowerCase() !== login);
        return { ...e, requested: req, review: entities.reviewSummary(Object.entries(latest).map(([author, v]) => ({ author, state: v })), { requested: req, requestedTeams: e?.requestedTeams || [], at: now() }) };
      };
      return postMutation({
        repo, number, pending, failMeta: { kind: "review", event, state, body: text },
        patchEntity: applyRev, settledEntity: live => !opinion || live?.review?.latest?.[login] === state,
        writeFn: async gh => {
          if (event !== "COMMENT" && !known) {
            const p = await guarded(() => gh.pull(repo, number), "posts");
            if (p?.state !== "open" || String(p?.user?.login || "").toLowerCase() === login) throw new Error(t("Only an open pull request by someone else can be reviewed here."));
          }
          const ans = await guarded(() => gh.review(repo, number, { event, body: text }), "posts");
          db.dropValidators(repo, u => u.includes(`/pulls/${number}/reviews`));
          db.patchEntity(repo, number, applyRev);
          return entities.slimReview(ans) || { ...pending, id: `r-${pending.id}`, pending: false };
        },
      });
    },
    discardFailed({ repo, number, id } = {}) {
      const k = entities.itemKey(repo, number), cur = failedPosts.get(k);
      if (!cur) return;
      const kept = cur.filter(e => e.id !== id);
      if (kept.length) failedPosts.set(k, kept); else failedPosts.delete(k);
      emit("detail", k);
    },
    lookup, fetchCard,
    async remoteHead({ repo, branch } = {}) {
      try {
        checkRepo(repo);
        if (!BRANCH_RE.test(String(branch || "")) || !connected() || !isCardBaseCompatible(curSession().apiBase, { allowLoopbackHttp: loopbackHttpAllowed() }) || !tracker.allows("core", { background: true, group: "heads" })) return null;
        const gh = await client();
        if (!gh) return null;
        const k = `${entities.repoKey(repo)}|${branch}`, prev = heads.get(k);
        const ans = await guarded(() => gh.conditional(gh.url(`${gh.repoPath(repo)}/git/ref/heads/${String(branch).split("/").map(encodeURIComponent).join("/")}`), { etag: prev?.etag || "" }), "heads");
        const notMod = ans.status === 304 && Boolean(prev), sha = notMod ? prev.sha : String(ans.body?.object?.sha || "");
        if (!/^[0-9a-f]{40}$/.test(sha)) return null;
        heads.set(k, { etag: ans.etag || "", sha });
        return { sha, changed: !notMod, notModified: notMod };
      } catch (e) { logger?.warn?.("projects.head-failed", { code: errCode(e) }); return null; }
    },
    inbox() { syncAccount(); const v = db.inbox(); if (!v) void db.inboxReady().then(() => emit("inbox"), () => {}); return v ? { rows: v.rows, fetchedAt: v.fetchedAt } : null; },
    reviewRequests({ repos = [] } = {}, { background = true } = {}) {
      return (inboxRunning ||= (async () => {
        const wanted = [...new Set((Array.isArray(repos) ? repos : []).filter(r => REPO_RE.test(String(r || ""))).map(String))];
        syncAccount();
        const gh = wanted.length && connected() ? await client() : null;
        if (!gh) return null;
        await db.inboxReady();
        const prev = db.inbox(), validators = prev?.validators || {}, used = {}, rows = new Map();
        for (let i = 0; i < wanted.length; i += 10) {
          const q = ["is:open", "is:pr", "review-requested:@me", "archived:false", ...wanted.slice(i, i + 10).map(r => `repo:${r}`)].join(" ");
          const url = gh.url("/search/issues", { q, per_page: 50, sort: "updated", order: "desc" });
          gate("search", { background, group: "inbox" });
          const st = validators[url], ans = await guarded(() => gh.conditional(url, { etag: st?.etag || "" }), "inbox");
          const found = ans.status === 304 && st ? st.rows : (Array.isArray(ans.body?.items) ? ans.body.items : []).map(entities.inboxRowOf).filter(Boolean);
          used[url] = { etag: ans.etag || "", rows: found };
          for (const r of found) rows.set(r.id, r);
        }
        const sorted = [...rows.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
        db.putInbox({ rows: sorted, fetchedAt: now(), validators: used });
        if (!entities.sameValue(sorted, prev?.rows || null)) emit("inbox");
        return sorted;
      })().finally(() => { inboxRunning = null; }));
    },
    async preload(repos = []) {
      syncAccount();
      const wanted = [...new Set((Array.isArray(repos) ? repos : []).filter(r => REPO_RE.test(String(r || ""))))];
      await Promise.allSettled([ensureCards(), ...wanted.map(r => db.ready(r))]);
      emit("lists", wanted.map(entities.repoKey));
    },
    status() { const { offline, offlineSince, blockedUntil, ...rate } = tracker.snapshot(); return { rate, offline, offlineSince, blockedUntil, graphql: graphqlState, account: db.account, connected: connected() }; },
    setOnline(v) { tracker.setOnline(Boolean(v)); if (v) connection.noteOnline?.(); emit("status"); },
    async clear() {
      await db.clear();
      for (const m of clearables) m.clear();
      cardsLoading = null; graphqlState = "unknown";
      emit("lists"); emit("items"); emit("cards"); emit("inbox");
    },
    flush: () => db.flush(),
    async dispose() { if (!disposed) { disposed = true; listeners.clear(); layer.dispose(); await db.dispose(); } },
  });
}

module.exports = { LIST_KINDS, LIST_STATES, DATA_REASONS, MAX_LIST_PAGES, MAX_ISSUE_SCAN_PAGES, MAX_LIST_ITEMS, PAGE_CONCURRENCY, CARD_REUSE_MS, CARD_GONE_MS, MAX_SESSION_CARDS, LAST_LOGIN_STORAGE_KEY, LEGACY_IMPORT_STORAGE_KEY, createRateTracker, legacyCacheModel, createProjectsData };
