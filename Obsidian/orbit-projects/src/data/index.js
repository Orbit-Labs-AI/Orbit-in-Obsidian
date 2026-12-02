"use strict";

const { t } = require("../../../orbit-core/runtime/i18n");
const { optimisticLayer, optimistic } = require("../../../orbit-core/ui/optimistic");
const { GitHubError, HTML_TYPE, JSON_TYPE, PAGE_SIZE, cardKey, cardSummary, isCardBaseCompatible, loopbackHttpAllowed, parseCardUrl } = require("../github");
const entities = require("./entities");
const { PULL_STATE_BATCH, pullStateQuery, parsePullStates, isSchemaError } = require("./graphql");
const { createRateTracker } = require("./rate");
const { createStore } = require("./store");
const { LEGACY_IMPORT_STORAGE_KEY, readLegacyCache } = require("./legacy-cache");

const LIST_KINDS = Object.freeze(["pulls", "issues"]);
const LIST_STATES = Object.freeze(["open", "closed", "all"]);
const DATA_REASONS = Object.freeze(["connection", "lists", "items", "cards", "inbox", "status"]);
const DETAIL_SECTIONS = Object.freeze(["item", "comments", "reviews", "checks", "files"]);
const REVIEW_EVENTS = Object.freeze({ APPROVE: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED", COMMENT: "COMMENTED" });
const MAX_LIST_PAGES = 5;
const MAX_ISSUE_SCAN_PAGES = 25;
const MAX_LIST_ITEMS = 500;
const PAGE_CONCURRENCY = 3;
const REST_STATE_CONCURRENCY = 4;
const MAX_TIMELINE_PAGES = 5;
const MAX_REVIEW_PAGES = 3;
const MAX_FILE_PAGES = 30;
const MAX_CHECK_PAGES = 3;
const CARD_REUSE_MS = 60 * 60 * 1000;
const CARD_GONE_MS = 60 * 60 * 1000;
const MAX_SESSION_CARDS = 2000;
const MAX_SESSION_ITEMS = 200;
const INBOX_REPOS_PER_QUERY = 6;
const INBOX_PAGE_SIZE = 50;
const LAST_LOGIN_STORAGE_KEY = "orbit-projects-last-login";
const REPO_PATTERN = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const BRANCH_PATTERN = /^(?!\/|.*(?:\/\/|\.\.|@\{|\.lock(?:\/|$)|\/$|\.$))[^\s~^:?*[\\\u0000-\u001f\u007f]{1,250}$/;

const isoAt = ms => new Date(ms).toISOString();
const pageNumberOf = url => { try { const page = Number(new URL(url).searchParams.get("page")); return Number.isInteger(page) && page > 0 ? page : 0; } catch { return 0; } };
const withPage = (url, page) => { const next = new URL(url); next.searchParams.set("page", String(page)); return next.toString(); };
const encodePath = path => String(path).split("/").map(encodeURIComponent).join("/");
const errorCode = error => (typeof error?.code === "string" ? error.code : error?.name || "error");
const ITEM_URL = /\/(?:issues|pulls)\/(\d+)(?:\/comments|\/reviews)?(?:[?]|$)/g;
const itemUrlPattern = number => ({ test: url => [...String(url).matchAll(ITEM_URL)].some(match => match[1] === String(number)) });
const remember = (map, key, value, max) => {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value);
};

function notConnectedError() {
  const error = new Error(t("Connect GitHub first."));
  error.code = "not-connected";
  return error;
}

function checkRepo(repo) {
  if (!REPO_PATTERN.test(String(repo || "")) || /\/\.{1,2}$/.test(String(repo))) throw new GitHubError("invalid");
  return String(repo);
}

function checkQuery(query) {
  checkRepo(query?.repo);
  if (!LIST_KINDS.includes(query.kind) || !LIST_STATES.includes(query.state)) throw new GitHubError("invalid");
  return query;
}

async function limited(items, concurrency, work) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

function createProjectsData({ app, connection, session, http, pluginDir = "", logger = null, now = () => Date.now(), store = null, rate = null } = {}) {
  if (!connection || typeof connection.restore !== "function") throw new TypeError("createProjectsData needs the GitHub connection.");
  const tracker = rate || createRateTracker({ now });
  const db = store || createStore({ app, now });
  const layer = optimisticLayer({ app });
  const listeners = new Set();
  const runningLists = new Map();
  const runningDetails = new Map();
  const runningStates = new Map();
  const listErrors = new Map();
  const sectionStates = new Map();
  const failedPosts = new Map();
  const heads = new Map();
  const cardFetches = new Map();
  const cardGone = new Map();
  const cardFetchedAt = new Map();
  const cardRecent = new Map();
  const listMemo = new Map();
  let graphqlState = "unknown";
  let layerRevision = 0;
  let pendingEvents = null;
  let disposed = false;
  let legacyImport = null;
  let cardsLoading = null;
  let cardsAccount = null;
  let inboxRunning = null;
  let sequence = 0;

  function emit(reason, keys = []) {
    if (disposed) return;
    if (!pendingEvents) {
      pendingEvents = new Map();
      queueMicrotask(flushEvents);
    }
    const set = pendingEvents.get(reason) || new Set();
    for (const key of keys) set.add(key);
    pendingEvents.set(reason, set);
  }

  function flushEvents() {
    const batch = pendingEvents;
    pendingEvents = null;
    if (!batch || disposed) return;
    for (const [reason, keys] of batch) {
      for (const listener of [...listeners]) {
        try { listener({ reason, keys: [...keys] }); } catch (error) { logger?.warn?.("projects.listener-failed", { code: errorCode(error) }); }
      }
    }
  }

  layer.onChange(({ key }) => {
    layerRevision++;
    const itemKey = String(key).replace(/^(?:item|detail):/, "");
    emit("items", [itemKey]);
    emit("lists", [itemKey.split("#")[0]]);
  });
  tracker.onChange(() => emit("status"));

  const currentSession = () => { try { return typeof session === "function" ? session() : null; } catch { return null; } };
  const hostOf = base => { try { return new URL(base).host.toLowerCase(); } catch { return ""; } };
  const accountOf = (login, apiBase) => (login ? `${String(login).toLowerCase()}@${hostOf(apiBase)}` : "");
  const lastLoginOf = apiBase => { try { return String(app?.loadLocalStorage?.(`${LAST_LOGIN_STORAGE_KEY}:${hostOf(apiBase)}`) || ""); } catch { return ""; } };
  const rememberLogin = (apiBase, login) => {
    if (lastLoginOf(apiBase) === login) return;
    try { app?.saveLocalStorage?.(`${LAST_LOGIN_STORAGE_KEY}:${hostOf(apiBase)}`, login); } catch {}
  };

  function guessAccount() {
    const current = currentSession();
    if (!current?.apiBase) return "";
    const live = connection.state();
    if (live.connected && live.login && live.base) return accountOf(live.login, live.base);
    return accountOf(current.expectedActor || current.actor || lastLoginOf(current.apiBase), current.apiBase);
  }

  function syncAccount() {
    const next = guessAccount();
    if (db.use(next)) {
      listErrors.clear(); sectionStates.clear(); listMemo.clear(); failedPosts.clear(); heads.clear();
      cardGone.clear(); cardFetchedAt.clear(); cardRecent.clear(); cardsLoading = null;
      emit("lists"); emit("items"); emit("cards"); emit("inbox");
    }
    return db.account;
  }

  function connected() {
    const current = currentSession();
    return Boolean(current?.source && connection.usable(current.source, current.apiBase, current.actor));
  }

  async function client({ force = false } = {}) {
    const current = currentSession();
    if (!current?.source || disposed) return null;
    const before = connection.state().connected;
    const login = await connection.restore({ source: current.source, apiBase: current.apiBase, actor: current.actor || "", expectedActor: current.expectedActor || "",
      request: http, force, requireActor: current.requireActor !== false });
    if (disposed) return null;
    if (before !== Boolean(login)) emit("connection");
    if (!login) return null;
    rememberLogin(current.apiBase, login);
    syncAccount();
    void importLegacyOnce();
    return connection.client({ request: http, rate: tracker });
  }

  function gate(resource, { background = false, group = "" } = {}) {
    if (tracker.allows(resource, { background, group })) return;
    if (background && tracker.offline()) throw new GitHubError("offline");
    throw new GitHubError("rate", 0, now() + tracker.waitMs(resource, { background, group }));
  }

  async function guarded(work, group) {
    try { return await work(); } catch (error) { tracker.noteFailure(error, { group }); throw error; }
  }

  async function validated(gh, repo, url, { accept = JSON_TYPE, transform, background = false, group = "" }) {
    gate("core", { background, group });
    const stored = db.validator(repo, url);
    const answer = await guarded(() => gh.conditional(url, { etag: stored?.etag || "", accept }), group);
    if (answer.status === 304 && stored) return stored.value;
    const value = transform(answer.body);
    if (answer.etag) db.putValidator(repo, url, { etag: answer.etag, value });
    return value;
  }

  async function validatedPages(gh, repo, firstUrl, { accept = JSON_TYPE, transform, maxPages, background = false, group = "" }) {
    const values = [];
    let next = firstUrl;
    for (let page = 0; next && page < maxPages; page++) {
      gate("core", { background, group });
      const stored = db.validator(repo, next);
      const usable = stored?.links ? stored : null;
      const answer = await guarded(() => gh.conditional(next, { etag: usable?.etag || "", accept }), group);
      let value, links;
      if (answer.status === 304 && usable) { value = usable.value; links = usable.links; }
      else {
        value = transform(answer.body);
        links = answer.links || { next: null, last: null };
        if (answer.etag) db.putValidator(repo, next, { etag: answer.etag, value, links });
      }
      values.push(...value);
      next = links?.next || null;
    }
    return values;
  }

  function itemLayerKey(repo, number) { return `item:${entities.itemKey(repo, number)}`; }
  function shownEntity(repo, number) {
    const entity = db.entity(repo, number);
    return entity ? layer.apply(itemLayerKey(repo, number), entity) : null;
  }

  function list(query) {
    const { repo, kind, state } = checkQuery(query);
    syncAccount();
    const key = `${entities.repoKey(repo)}|${kind}|${state}`;
    const part = db.partition(repo);
    if (!part.loaded) void db.ready(repo).then(() => emit("lists", [key]), () => {});
    const stored = db.query(repo, kind, state);
    let items = null;
    if (stored) {
      const memo = listMemo.get(key);
      if (memo && memo.query === stored && memo.queryRevision === stored.revision && memo.partRevision === part.revision && memo.layerRevision === layerRevision) items = memo.items;
      else {
        items = stored.ids.map(number => shownEntity(repo, number)).filter(Boolean);
        listMemo.set(key, { query: stored, queryRevision: stored.revision, partRevision: part.revision, layerRevision, items });
      }
    }
    return { key, repo, kind, state, items, fetchedAt: stored?.fetchedAt || 0, complete: Boolean(stored?.complete), loaded: part.loaded,
      loading: runningLists.has(key), error: listErrors.get(key) || null, revision: `${stored?.revision || 0}.${part.revision}.${layerRevision}` };
  }

  async function runList({ repo, kind, state }, key, chunkListeners, { background, fresh }) {
    const gh = await client();
    if (!gh) throw notConnectedError();
    await db.ready(repo);
    const stored = db.query(repo, kind, state);
    const storedPages = new Map((stored?.pages || []).map(page => [page.url, page]));
    const maxPages = kind === "issues" ? MAX_ISSUE_SCAN_PAGES : MAX_LIST_PAGES;
    const changedNumbers = new Set();
    const pages = [];
    let matched = 0, lastPage = 0;
    const fetchPage = async url => {
      gate("core", { background, group: "lists" });
      const previous = fresh ? null : storedPages.get(url);
      const conditional = Boolean(previous?.links && previous.etag);
      const answer = await guarded(() => gh.conditional(url, { etag: conditional ? previous.etag : "" }), "lists");
      if (answer.status === 304 && conditional) return { url, etag: previous.etag, links: previous.links, ids: previous.ids };
      const found = (Array.isArray(answer.body) ? answer.body : []).map(raw => entities.slimItem(raw, repo)).filter(Boolean);
      for (const number of db.putEntities(repo, found)) changedNumbers.add(number);
      const ids = found.filter(entity => kind === "pulls" || entity.kind === "issue").map(entity => entity.number);
      return { url, etag: answer.etag || "", links: answer.links || { next: null, last: null }, ids };
    };
    const deliver = page => {
      pages.push(page);
      matched += page.ids.length;
      lastPage = Math.max(lastPage, pageNumberOf(page.links?.last || ""));
      const items = page.ids.map(number => shownEntity(repo, number)).filter(Boolean);
      for (const listener of [...chunkListeners]) {
        try { listener(items, { page: pages.length, done: pages.length, total: lastPage ? Math.min(lastPage, maxPages) : null }); } catch (error) { logger?.warn?.("projects.chunk-failed", { code: errorCode(error) }); }
      }
      if (!stored) {
        db.putQuery(repo, kind, state, { pages: pages.map(({ url, etag, links, ids }) => ({ url, etag, links, ids })), fetchedAt: now(), complete: false });
        emit("lists", [key]);
      }
    };
    const firstUrl = gh.url(`${gh.repoPath(repo)}/${kind}`, { per_page: PAGE_SIZE, state });
    deliver(await fetchPage(firstUrl));
    let complete;
    if (lastPage) {
      let planned = 1;
      while (planned < Math.min(lastPage, maxPages) && matched < MAX_LIST_ITEMS) {
        const wave = [];
        for (let page = planned + 1; page <= Math.min(lastPage, maxPages) && wave.length < PAGE_CONCURRENCY; page++) wave.push(withPage(pages[0].links.last, page));
        planned += wave.length;
        for (const page of await Promise.all(wave.map(fetchPage))) deliver(page);
      }
      complete = planned >= lastPage;
    } else {
      let next = pages[0].links?.next || null;
      while (next && pages.length < maxPages && matched < MAX_LIST_ITEMS) {
        const page = await fetchPage(next);
        deliver(page);
        next = page.links?.next || null;
      }
      complete = !next;
    }
    db.putQuery(repo, kind, state, { pages: pages.map(({ url, etag, links, ids }) => ({ url, etag, links, ids })), fetchedAt: now(), complete });
    listErrors.delete(key);
    if (changedNumbers.size) emit("cards", [...changedNumbers].map(number => entities.itemKey(repo, number)));
    return list({ repo, kind, state });
  }

  function loadList(query, { onChunk = null, signal = null, background = false, fresh = false } = {}) {
    const { repo, kind, state } = checkQuery(query);
    syncAccount();
    const key = `${entities.repoKey(repo)}|${kind}|${state}`;
    const running = runningLists.get(key);
    const listener = typeof onChunk === "function" ? onChunk : null;
    if (signal && listener) signal.addEventListener?.("abort", () => runningLists.get(key)?.chunkListeners.delete(listener), { once: true });
    if (running) {
      if (listener) running.chunkListeners.add(listener);
      return running.promise;
    }
    const chunkListeners = new Set(listener ? [listener] : []);
    const promise = runList({ repo, kind, state }, key, chunkListeners, { background, fresh })
      .catch(error => {
        if (!background) listErrors.set(key, error);
        logger?.warn?.("projects.fetch-failed", { code: errorCode(error) });
        throw error;
      })
      .finally(() => {
        if (runningLists.get(key)?.promise === promise) runningLists.delete(key);
        emit("lists", [key]);
      });
    runningLists.set(key, { promise, chunkListeners });
    emit("lists", [key]);
    return promise;
  }

  async function graphqlStates(gh, repo, numbers, background) {
    const out = new Map();
    for (let index = 0; index < numbers.length;) {
      const batch = numbers.slice(index, index + PULL_STATE_BATCH);
      gate("graphql", { background, group: "graphql" });
      const variant = graphqlState === "rollup" ? "rollup" : "counts";
      const { query, variables, numbers: asked } = pullStateQuery(repo, batch, variant);
      let answer;
      try {
        answer = await guarded(() => gh.graphql(query, variables), "graphql");
      } catch (error) {
        if (isSchemaError(error?.graphqlErrors)) {
          graphqlState = variant === "counts" ? "rollup" : "unavailable";
          if (graphqlState === "rollup") continue;
        }
        if (error?.code === "access" && (error.status === 404 || error.status === 410)) graphqlState = "unavailable";
        throw error;
      }
      tracker.observeGraphql(answer.data?.rateLimit);
      for (const [number, state] of parsePullStates(answer.data, asked, now())) out.set(number, state);
      if (graphqlState === "unknown") graphqlState = "available";
      index += PULL_STATE_BATCH;
    }
    return out;
  }

  async function restState(gh, repo, number, background) {
    const entity = db.entity(repo, number);
    const sha = entity?.head?.sha && /^[0-9a-f]{40}$/.test(entity.head.sha) ? entity.head.sha : "";
    const base = gh.repoPath(repo);
    const [reviews, runs, statuses] = await Promise.all([
      validatedPages(gh, repo, gh.url(`${base}/pulls/${number}/reviews`, { per_page: PAGE_SIZE }), {
        transform: body => (Array.isArray(body) ? body : []).map(entities.slimReview).filter(Boolean).map(({ author, state, at }) => ({ author, state, at })),
        maxPages: MAX_REVIEW_PAGES, background, group: "states",
      }),
      sha ? validatedPages(gh, repo, gh.url(`${base}/commits/${sha}/check-runs`, { per_page: PAGE_SIZE }), {
        transform: body => (Array.isArray(body?.check_runs) ? body.check_runs : []).map(entities.slimCheckRun).filter(Boolean),
        maxPages: MAX_CHECK_PAGES, background, group: "states",
      }) : [],
      sha ? validated(gh, repo, gh.url(`${base}/commits/${sha}/status`, { per_page: PAGE_SIZE }), {
        transform: body => (Array.isArray(body?.statuses) ? body.statuses : []).map(entities.slimStatus).filter(Boolean),
        background, group: "states",
      }) : [],
    ]);
    return {
      review: entities.reviewSummary(reviews, { requested: entity?.requested || [], requestedTeams: entity?.requestedTeams || [], at: now() }),
      checks: entities.checksSummary([...runs, ...statuses], sha, now()),
    };
  }

  function applyStates(repo, states) {
    const keys = [];
    for (const [number, state] of states) {
      if (!state) continue;
      const updated = db.patchEntity(repo, number, entity => {
        const next = { ...entity, review: state.review, checks: state.checks };
        if (state.merge) next.merge = { ...entity.merge, ...state.merge, behind: entity.merge?.behind ?? null, state: entity.merge?.state ?? null };
        if (state.draft !== undefined) next.draft = state.draft;
        if (state.comments !== undefined) next.comments = state.comments;
        if (state.review?.requested) next.requested = state.review.requested;
        if (state.review?.requestedTeams) next.requestedTeams = state.review.requestedTeams;
        if (state.headSha) next.head = { ...(entity.head || { ref: "" }), sha: state.headSha };
        return next;
      });
      if (updated) keys.push(entities.itemKey(repo, number));
    }
    if (keys.length) { emit("items", keys); emit("lists", [entities.repoKey(repo)]); }
    return keys;
  }

  function pullStates({ repo, numbers }, { background = false } = {}) {
    checkRepo(repo);
    const wanted = [...new Set(Array.isArray(numbers) ? numbers : [])].filter(number => Number.isInteger(number) && number > 0).sort((a, b) => a - b);
    if (!wanted.length) return Promise.resolve(new Map());
    const key = `${entities.repoKey(repo)}|${wanted.join(",")}`;
    const running = runningStates.get(key);
    if (running) return running;
    const promise = (async () => {
      syncAccount();
      const gh = await client();
      if (!gh) throw notConnectedError();
      await db.ready(repo);
      let states = null;
      if (graphqlState !== "unavailable") {
        try { states = await graphqlStates(gh, repo, wanted, background); }
        catch (error) {
          if (error?.code === "offline") throw error;
          states = null;
        }
      }
      if (!states) {
        states = new Map();
        const answers = await limited(wanted, REST_STATE_CONCURRENCY, number => restState(gh, repo, number, background).catch(error => error));
        let failure = null;
        answers.forEach((answer, index) => { if (answer instanceof Error) failure ||= answer; else states.set(wanted[index], answer); });
        if (!states.size && failure) throw failure;
      }
      applyStates(repo, states);
      return states;
    })().finally(() => { if (runningStates.get(key) === promise) runningStates.delete(key); });
    runningStates.set(key, promise);
    return promise;
  }

  function item({ repo, number }) {
    checkRepo(repo);
    syncAccount();
    return shownEntity(repo, number);
  }

  function timelineOf(comments, reviews) {
    const shown = [...(comments || []), ...(reviews || []).filter(review => review.bodyHtml || review.body || review.state !== "COMMENTED")];
    return shown.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  }

  function detail({ repo, number }) {
    checkRepo(repo);
    syncAccount();
    const key = entities.itemKey(repo, number);
    const part = db.partition(repo);
    if (!part.loaded) void db.ready(repo).then(() => emit("items", [key]), () => {});
    const stored = db.detail(repo, number);
    const entity = shownEntity(repo, number);
    const shown = layer.apply(`detail:${key}`, stored || { timeline: null });
    if (!stored && !entity && !(shown?.timeline || []).length) return null;
    const sections = sectionStates.get(key) || {};
    return {
      key, repo, number,
      kind: entity?.kind || stored?.kind || null,
      entity,
      body: stored?.body ?? null,
      timeline: shown?.timeline ?? null,
      files: stored?.files ?? null,
      checks: stored?.checks ?? null,
      merge: entity?.merge ?? null,
      sections: Object.fromEntries(DETAIL_SECTIONS.map(name => [name, sections[name] || (runningDetails.has(key) ? "loading" : stored?.[`${name}At`] ? "ready" : "idle")])),
      failed: [...(failedPosts.get(key) || [])],
      at: stored?.at || 0,
    };
  }

  async function runDetail(repo, number, kind, { onSection, files, background }) {
    const key = entities.itemKey(repo, number);
    const gh = await client();
    if (!gh) throw notConnectedError();
    await db.ready(repo);
    const base = gh.repoPath(repo);
    const states = { ...sectionStates.get(key) };
    const mark = (name, status) => { states[name] = status; remember(sectionStates, key, { ...states }, MAX_SESSION_ITEMS); emit("items", [key]); };
    const update = patch => { const current = db.detail(repo, number) || { at: 0 }; db.putDetail(repo, number, { ...current, ...patch, at: now() }); };
    const section = async (name, work) => {
      mark(name, "loading");
      try {
        const value = await work();
        mark(name, "ready");
        try { onSection?.(name, value); } catch (error) { logger?.warn?.("projects.section-failed", { code: errorCode(error) }); }
        return value;
      } catch (error) {
        mark(name, "error");
        logger?.warn?.("projects.fetch-failed", { code: errorCode(error), section: name });
        throw error;
      }
    };
    let itemKind = kind || db.entity(repo, number)?.kind || null;
    const loadItem = () => section("item", async () => {
      const raw = await validated(gh, repo, gh.url(`${base}/${itemKind === "pull" ? "pulls" : "issues"}/${number}`), {
        accept: HTML_TYPE, background, group: "items",
        transform: body => ({ entity: entities.slimItem(body, repo), body: { html: typeof body?.body_html === "string" ? body.body_html : null, text: typeof body?.body === "string" ? body.body : null } }),
      });
      if (raw.entity) {
        if (db.putEntities(repo, [raw.entity]).length) emit("cards", [key]);
        itemKind = raw.entity.kind;
      }
      update({ kind: itemKind, body: raw.body, itemAt: now() });
      return db.entity(repo, number);
    });
    const knownKind = itemKind;
    let itemTask = loadItem();
    if (!knownKind) {
      const first = await itemTask.catch(() => null);
      if (first?.kind === "pull") itemTask = loadItem();
    }
    const tasks = [itemTask];
    const comments = section("comments", () => validatedPages(gh, repo, gh.url(`${base}/issues/${number}/comments`, { per_page: PAGE_SIZE }), {
      accept: HTML_TYPE, maxPages: MAX_TIMELINE_PAGES, background, group: "items",
      transform: body => (Array.isArray(body) ? body : []).map(entities.slimComment).filter(Boolean),
    }));
    tasks.push(comments);
    let reviews = Promise.resolve([]);
    if (itemKind === "pull") {
      reviews = section("reviews", () => validatedPages(gh, repo, gh.url(`${base}/pulls/${number}/reviews`, { per_page: PAGE_SIZE }), {
        accept: HTML_TYPE, maxPages: MAX_REVIEW_PAGES, background, group: "items",
        transform: body => (Array.isArray(body) ? body : []).map(entities.slimReview).filter(Boolean),
      }));
      tasks.push(reviews);
      const checks = section("checks", async () => {
        const knownSha = db.entity(repo, number)?.head?.sha;
        const sha = /^[0-9a-f]{40}$/.test(knownSha || "") ? knownSha : (await itemTask.catch(() => null))?.head?.sha;
        if (!/^[0-9a-f]{40}$/.test(sha || "")) return { runs: [], summary: entities.checksSummary([], "", now()) };
        const [runs, statuses] = await Promise.all([
          validatedPages(gh, repo, gh.url(`${base}/commits/${sha}/check-runs`, { per_page: PAGE_SIZE }), {
            maxPages: MAX_CHECK_PAGES, background, group: "items",
            transform: body => (Array.isArray(body?.check_runs) ? body.check_runs : []).map(entities.slimCheckRun).filter(Boolean),
          }),
          validated(gh, repo, gh.url(`${base}/commits/${sha}/status`, { per_page: PAGE_SIZE }), {
            background, group: "items",
            transform: body => (Array.isArray(body?.statuses) ? body.statuses : []).map(entities.slimStatus).filter(Boolean),
          }),
        ]);
        const all = [...runs, ...statuses];
        const value = { runs: all, summary: entities.checksSummary(all, sha, now()) };
        update({ checks: value, checksAt: now() });
        db.patchEntity(repo, number, entity => ({ ...entity, checks: value.summary }));
        return value;
      });
      tasks.push(checks);
      if (files) {
        tasks.push(section("files", async () => {
          const value = await validatedPages(gh, repo, gh.url(`${base}/pulls/${number}/files`, { per_page: PAGE_SIZE }), {
            maxPages: MAX_FILE_PAGES, background, group: "items",
            transform: body => (Array.isArray(body) ? body : []).map(entities.slimFile).filter(Boolean),
          });
          update({ files: value, filesAt: now() });
          return value;
        }));
      }
    }
    const [commentList, reviewList] = await Promise.all([comments.catch(() => null), reviews.catch(() => null)]);
    if (commentList || reviewList) {
      const previous = db.detail(repo, number);
      const previousComments = (previous?.timeline || []).filter(entry => entry.kind === "comment");
      const previousReviews = (previous?.timeline || []).filter(entry => entry.kind === "review");
      update({ timeline: timelineOf(commentList || previousComments, reviewList || previousReviews), commentsAt: commentList ? now() : previous?.commentsAt, reviewsAt: reviewList ? now() : previous?.reviewsAt });
      emit("items", [key]);
    }
    const outcomes = await Promise.allSettled(tasks);
    const failures = outcomes.filter(outcome => outcome.status === "rejected");
    if (failures.length === outcomes.length) throw failures[0].reason;
    return detail({ repo, number });
  }

  function loadDetail({ repo, number, kind = null }, { onSection = null, files = false, background = false } = {}) {
    checkRepo(repo);
    if (!Number.isInteger(number) || number < 1) return Promise.reject(new GitHubError("invalid"));
    syncAccount();
    const key = entities.itemKey(repo, number);
    const runKey = `${key}|${files ? "files" : "main"}`;
    const running = runningDetails.get(runKey);
    if (running) return running;
    const promise = runDetail(repo, number, kind, { onSection, files, background })
      .finally(() => { if (runningDetails.get(runKey) === promise) runningDetails.delete(runKey); emit("items", [key]); });
    runningDetails.set(runKey, promise);
    return promise;
  }

  function loadFiles({ repo, number }, options = {}) {
    return loadDetail({ repo, number, kind: "pull" }, { ...options, files: true }).then(shown => shown?.files || []);
  }

  function addFailure(key, entry) {
    const list = failedPosts.get(key) || [];
    failedPosts.set(key, [...list.filter(item => item.id !== entry.id), entry]);
    emit("items", [key]);
  }

  function discardFailed({ repo, number, id }) {
    const key = entities.itemKey(repo, number);
    const list = (failedPosts.get(key) || []).filter(entry => entry.id !== id);
    if (list.length) failedPosts.set(key, list); else failedPosts.delete(key);
    emit("items", [key]);
  }

  function recordPosted(repo, number, posted, { comments = 0 } = {}) {
    const key = entities.itemKey(repo, number);
    const current = db.detail(repo, number);
    if (current?.timeline) db.putDetail(repo, number, { ...current, timeline: timelineOf([...current.timeline.filter(entry => entry.kind === "comment"), ...(posted.kind === "comment" ? [posted] : [])],
      [...current.timeline.filter(entry => entry.kind === "review"), ...(posted.kind === "review" ? [posted] : [])]) });
    if (comments) db.patchEntity(repo, number, entity => ({ ...entity, ...(Number.isInteger(entity.comments) ? { comments: entity.comments + comments } : {}), updatedAt: posted.at || entity.updatedAt }));
    emit("items", [key]);
  }

  async function comment({ repo, number, body }) {
    checkRepo(repo);
    const text = String(body || "").trim();
    if (!text) throw new Error(t("Write a comment first."));
    const key = entities.itemKey(repo, number);
    const pendingEntry = { id: `pending-${++sequence}`, kind: "comment", author: connection.state().login || "", body: text, at: isoAt(now()), pending: true };
    const baseCount = db.entity(repo, number)?.comments;
    let posted = null;
    return optimistic(layer, {
      key: [`detail:${key}`, `item:${key}`],
      patch: (record, layerKey) => (layerKey.startsWith("detail:")
        ? { ...record, timeline: [...(record?.timeline || []), pendingEntry] }
        : Number.isInteger(record?.comments) ? { ...record, comments: record.comments + 1 } : record),
      write: async () => {
        const gh = await client();
        if (!gh) throw notConnectedError();
        const answer = await guarded(() => gh.addComment(repo, number, text), "posts");
        posted = entities.slimComment(answer) || { ...pendingEntry, id: `c-${pendingEntry.id}`, pending: false };
        db.dropValidators(repo, url => itemUrlPattern(number).test(url));
        recordPosted(repo, number, posted, { comments: 1 });
        return posted;
      },
      settled: (live, layerKey) => (layerKey.startsWith("detail:")
        ? Boolean(posted && (live?.timeline || []).some(entry => entry.id === posted.id))
        : Boolean(posted) && (!Number.isInteger(baseCount) || (live?.comments || 0) >= baseCount + 1)),
    }).catch(error => {
      addFailure(key, { id: pendingEntry.id, kind: "comment", body: text, at: pendingEntry.at, failed: true, code: errorCode(error), message: error?.message || "" });
      throw error;
    });
  }

  async function review({ repo, number, event, body = "" }) {
    checkRepo(repo);
    const state = REVIEW_EVENTS[event];
    if (!state) throw new Error(t("Unknown action."));
    const text = String(body || "").trim();
    if (event === "REQUEST_CHANGES" && !text) throw new Error(t("Say what should change."));
    if (event === "COMMENT" && !text) throw new Error(t("Write a comment first."));
    const viewer = connection.state().login || "";
    const login = viewer.toLowerCase();
    const known = db.entity(repo, number);
    if (event !== "COMMENT" && known && (known.kind !== "pull" || known.state !== "open" || known.author.toLowerCase() === login)) {
      throw new Error(t("Only an open pull request by someone else can be reviewed here."));
    }
    const key = entities.itemKey(repo, number);
    const pendingEntry = { id: `pending-${++sequence}`, kind: "review", state, author: viewer, body: text, at: isoAt(now()), pending: true };
    const opinion = state !== "COMMENTED";
    const reviewed = entity => {
      const latest = { ...entity?.review?.latest };
      if (opinion) latest[login] = state;
      const requested = (entity?.requested || []).filter(name => name.toLowerCase() !== login);
      const summary = entities.reviewSummary(Object.entries(latest).map(([author, value]) => ({ author, state: value })), { requested, requestedTeams: entity?.requestedTeams || [], at: now() });
      return { ...entity, requested, review: { ...summary, decision: summary.decision } };
    };
    let posted = null;
    return optimistic(layer, {
      key: [`detail:${key}`, `item:${key}`],
      patch: (record, layerKey) => (layerKey.startsWith("detail:") ? { ...record, timeline: [...(record?.timeline || []), pendingEntry] } : reviewed(record)),
      write: async () => {
        const gh = await client();
        if (!gh) throw notConnectedError();
        if (event !== "COMMENT" && !known) {
          const pull = await guarded(() => gh.pull(repo, number), "posts");
          if (pull?.state !== "open" || String(pull?.user?.login || "").toLowerCase() === login) throw new Error(t("Only an open pull request by someone else can be reviewed here."));
        }
        const answer = await guarded(() => gh.review(repo, number, { event, body: text }), "posts");
        posted = entities.slimReview(answer) || { ...pendingEntry, id: `r-${pendingEntry.id}`, pending: false };
        db.dropValidators(repo, url => url.includes(`/pulls/${number}/reviews`));
        db.patchEntity(repo, number, reviewed);
        recordPosted(repo, number, posted);
        return posted;
      },
      settled: (live, layerKey) => (layerKey.startsWith("detail:")
        ? Boolean(posted && (live?.timeline || []).some(entry => entry.id === posted.id))
        : Boolean(posted) && (!opinion || live?.review?.latest?.[login] === state)),
    }).catch(error => {
      addFailure(key, { id: pendingEntry.id, kind: "review", event, state, body: text, at: pendingEntry.at, failed: true, code: errorCode(error), message: error?.message || "" });
      throw error;
    });
  }

  async function importLegacyOnce() {
    if (!pluginDir || legacyImport || !db.account || !connection.state().connected) return legacyImport;
    let done = false;
    try { done = app?.loadLocalStorage?.(LEGACY_IMPORT_STORAGE_KEY) === "1"; } catch { done = false; }
    if (done) return null;
    const account = db.account;
    legacyImport = (async () => {
      const model = await readLegacyCache(app, pluginDir);
      if (!model || db.account !== account) return;
      await db.cardsReady();
      for (const [key, card] of model.cards) if (!db.card(key)) db.putCard(key, card, "", 0);
      for (const imported of model.lists) {
        await db.ready(imported.repo);
        if (db.account !== account) return;
        db.putEntities(imported.repo, imported.entities);
        if (!db.query(imported.repo, imported.kind, imported.state)) {
          db.putQuery(imported.repo, imported.kind, imported.state, { pages: [{ url: "", etag: "", links: null, ids: imported.ids }], fetchedAt: imported.at, complete: false });
        }
      }
      try { app?.saveLocalStorage?.(LEGACY_IMPORT_STORAGE_KEY, "1"); } catch {}
      emit("cards"); emit("lists");
    })().catch(error => { logger?.warn?.("projects.cache-failed", { code: errorCode(error) }); });
    return legacyImport;
  }

  function ensureCards() {
    if (cardsLoading && cardsAccount === db.account) return cardsLoading;
    cardsAccount = db.account;
    cardsLoading = db.cardsReady().then(() => { emit("cards"); return importLegacyOnce(); }).catch(() => null);
    return cardsLoading;
  }

  function lookup(url) {
    const at = parseCardUrl(url);
    if (!at) return null;
    syncAccount();
    if (!db.cardsLoaded()) { void ensureCards(); return null; }
    let best = null;
    if (at.kind === "issue" || at.kind === "pull") best = entities.cardOf(db.entity(at.repo, at.number));
    const stored = db.card(cardKey(at));
    if (stored && (!best || String(stored.updated || "") > String(best.updated || ""))) best = stored;
    if (!best && at.kind === "commit" && at.sha.length < 40) {
      const prefix = `${at.repo.toLowerCase()}@${at.sha}`;
      for (const [key, entry] of db.cardEntries()) if (key.startsWith(prefix)) { best = entry.card; break; }
    }
    return best;
  }

  async function fetchCard(url, options = {}) {
    const at = parseCardUrl(url);
    if (!at || !connected()) return null;
    const current = currentSession();
    if (!isCardBaseCompatible(current.apiBase, { allowLoopbackHttp: loopbackHttpAllowed() })) return options?.status ? { state: "mismatch" } : null;
    const key = cardKey(at), force = Boolean(options?.force);
    if (!force) {
      const gone = cardGone.get(key);
      if (gone && now() - gone.at < CARD_GONE_MS) return options?.status ? { state: "gone", status: gone.status } : null;
      if (now() - (cardFetchedAt.get(key) || 0) < CARD_REUSE_MS) return lookup(url) || cardRecent.get(key) || null;
      syncAccount();
      await ensureCards();
      const stored = db.cardEntry(key);
      if (stored?.card && now() - (Number(stored.at) || 0) < CARD_REUSE_MS) return lookup(url) || stored.card;
    }
    let pending = cardFetches.get(key);
    if (!pending) {
      pending = (async () => {
        try {
          const gh = await client();
          if (!gh) return { card: null };
          await ensureCards();
          gate("core", { group: "cards" });
          const path = at.kind === "repo" ? gh.repoPath(at.repo) : at.kind === "commit" ? `${gh.repoPath(at.repo)}/commits/${at.sha}` : `${gh.repoPath(at.repo)}/issues/${at.number}`;
          const stored = db.cardEntry(key);
          const answer = await guarded(() => gh.conditional(gh.url(path), { etag: stored?.etag || "" }), "cards");
          const card = answer.status === 304 && stored ? stored.card : cardSummary(answer.body, at);
          if (card) {
            cardGone.delete(key);
            remember(cardRecent, key, card, MAX_SESSION_CARDS);
            remember(cardFetchedAt, key, now(), MAX_SESSION_CARDS);
            db.putCard(key, card, answer.etag || "");
          }
          return { card };
        } catch (error) {
          logger?.warn?.("projects.fetch-failed", { code: errorCode(error) });
          if (error?.code === "access" && (error.status === 404 || error.status === 410)) {
            remember(cardGone, key, { at: now(), status: error.status }, MAX_SESSION_CARDS);
            return { goneStatus: error.status };
          }
          return { card: null };
        } finally {
          if (cardFetches.get(key) === pending) cardFetches.delete(key);
        }
      })();
      cardFetches.set(key, pending);
    }
    const outcome = await pending;
    if (outcome?.goneStatus) return options?.status ? { state: "gone", status: outcome.goneStatus } : null;
    return outcome?.card || null;
  }

  async function remoteHead({ repo, branch } = {}) {
    try {
      checkRepo(repo);
      if (!BRANCH_PATTERN.test(String(branch || "")) || !connected()) return null;
      const current = currentSession();
      if (!isCardBaseCompatible(current.apiBase, { allowLoopbackHttp: loopbackHttpAllowed() })) return null;
      if (!tracker.allows("core", { background: true, group: "heads" })) return null;
      const gh = await client();
      if (!gh) return null;
      const key = `${entities.repoKey(repo)}|${branch}`;
      const previous = heads.get(key);
      const answer = await guarded(() => gh.conditional(gh.url(`${gh.repoPath(repo)}/git/ref/heads/${encodePath(branch)}`), { etag: previous?.etag || "" }), "heads");
      const notModified = answer.status === 304 && Boolean(previous);
      const sha = notModified ? previous.sha : String(answer.body?.object?.sha || "");
      if (!/^[0-9a-f]{40}$/.test(sha)) return null;
      heads.set(key, { etag: answer.etag || "", sha });
      return { sha, changed: !notModified, notModified };
    } catch (error) {
      logger?.warn?.("projects.head-failed", { code: errorCode(error) });
      return null;
    }
  }

  function inbox() {
    syncAccount();
    const value = db.inbox();
    if (!value) void db.inboxReady().then(() => emit("inbox"), () => {});
    return value ? { rows: value.rows, fetchedAt: value.fetchedAt } : null;
  }

  function reviewRequests({ repos = [] } = {}, { background = true } = {}) {
    if (inboxRunning) return inboxRunning;
    inboxRunning = (async () => {
      const wanted = [...new Set((Array.isArray(repos) ? repos : []).filter(repo => REPO_PATTERN.test(String(repo || ""))).map(String))];
      syncAccount();
      if (!wanted.length || !connected()) return null;
      const gh = await client();
      if (!gh) return null;
      await db.inboxReady();
      const previous = db.inbox();
      const validators = previous?.validators || {};
      const used = {};
      const rows = new Map();
      for (let index = 0; index < wanted.length; index += INBOX_REPOS_PER_QUERY) {
        const group = wanted.slice(index, index + INBOX_REPOS_PER_QUERY);
        const query = ["is:open", "is:pr", "review-requested:@me", "archived:false", ...group.map(repo => `repo:${repo}`)].join(" ");
        const url = gh.url("/search/issues", { q: query, per_page: INBOX_PAGE_SIZE, sort: "updated", order: "desc" });
        gate("search", { background, group: "inbox" });
        const stored = validators[url];
        const answer = await guarded(() => gh.conditional(url, { etag: stored?.etag || "" }), "inbox");
        const found = answer.status === 304 && stored ? stored.rows : (Array.isArray(answer.body?.items) ? answer.body.items : []).map(entities.inboxRowOf).filter(Boolean);
        used[url] = { etag: answer.etag || "", rows: found };
        for (const row of found) rows.set(row.id, row);
      }
      const sorted = [...rows.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      const changed = JSON.stringify(sorted) !== JSON.stringify(previous?.rows || null);
      db.putInbox({ rows: sorted, fetchedAt: now(), validators: used });
      if (changed) emit("inbox");
      return sorted;
    })().finally(() => { inboxRunning = null; });
    return inboxRunning;
  }

  async function preload(repos = []) {
    syncAccount();
    const wanted = [...new Set((Array.isArray(repos) ? repos : []).filter(repo => REPO_PATTERN.test(String(repo || ""))))];
    await Promise.allSettled([ensureCards(), ...wanted.map(repo => db.ready(repo))]);
    emit("lists", wanted.map(entities.repoKey));
  }

  return Object.freeze({
    reasons: DATA_REASONS,
    subscribe(listener) {
      if (typeof listener !== "function") throw new TypeError("subscribe needs a listener function.");
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    account: () => syncAccount(),
    viewer: () => connection.state().login || "",
    connected,
    client,
    list,
    loadList,
    pullStates,
    item,
    detail,
    loadDetail,
    loadFiles,
    comment,
    review,
    discardFailed,
    lookup,
    fetchCard,
    remoteHead,
    inbox,
    reviewRequests,
    preload,
    status() {
      const { offline, offlineSince, blockedUntil, ...rate } = tracker.snapshot();
      return { rate, offline, offlineSince, blockedUntil, graphql: graphqlState, account: db.account, connected: connected() };
    },
    setOnline(online) {
      tracker.setOnline(Boolean(online));
      if (online) connection.noteOnline?.();
      emit("status");
    },
    async clear() {
      await db.clear();
      listErrors.clear(); sectionStates.clear(); listMemo.clear(); failedPosts.clear(); heads.clear();
      cardGone.clear(); cardFetchedAt.clear(); cardRecent.clear(); cardsLoading = null; graphqlState = "unknown";
      emit("lists"); emit("items"); emit("cards"); emit("inbox");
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
  LIST_KINDS,
  LIST_STATES,
  DATA_REASONS,
  DETAIL_SECTIONS,
  MAX_LIST_PAGES,
  MAX_ISSUE_SCAN_PAGES,
  MAX_LIST_ITEMS,
  PAGE_CONCURRENCY,
  REST_STATE_CONCURRENCY,
  CARD_REUSE_MS,
  CARD_GONE_MS,
  MAX_SESSION_CARDS,
  MAX_SESSION_ITEMS,
  MAX_TIMELINE_PAGES,
  MAX_REVIEW_PAGES,
  MAX_FILE_PAGES,
  MAX_CHECK_PAGES,
  INBOX_PAGE_SIZE,
  LAST_LOGIN_STORAGE_KEY,
  INBOX_REPOS_PER_QUERY,
  createProjectsData,
};
