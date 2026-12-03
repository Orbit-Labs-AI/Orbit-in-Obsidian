"use strict";
const { archivedPath, safePath } = require("../../orbit-collab-core/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { readGitHeadSignature } = require("./git-head");
const { rowId, FEED } = require("../../orbit-collab-core/notifications");
const BACKOFF = [5000, 30000, 120000, 300000], PART = 200, GRACE = 120000, DAY = 86400000, BACKFILL_DAYS = 30;
const LIMITS = { maxPaths: 2000, bulkFiles: 20, budget: 30000 }, UNLIMITED = { maxPaths: Number.MAX_SAFE_INTEGER, bulkFiles: 20 };
const RUN_BUDGET = 15000, POOL = 4, BULK = 20, INGEST_EVERY = 40, ARRIVALS = 50000;
const RECENT_MS = 6 * 3600000, RECENT_MAX = 300;
const EPISODE_MS = DAY;
const FATAL = ["ENOENT", "EACCES", "ORBIT_GIT_DISPOSED"];
const FEED_BUSY_RETRY_MS = 2000, IDENTITY_BUSY = "ORBIT_NOTIFY_IDENTITY_BUSY", IDENTITY_CHANGED = "ORBIT_NOTIFY_IDENTITY_CHANGED";
const idle = actor => ({ state: "idle", reason: "", actor, at: 0, failures: 0, since: 0, freshUntil: 0, catchingUp: false });
function reach(graph, sha) {
  const seen = new Set(), stack = [sha];
  while (stack.length) { const at = stack.pop(); if (seen.has(at) || !graph.has(at)) continue; seen.add(at); stack.push(...graph.get(at)); }
  return seen;
}
function descends(graph, from, target) {
  if (from === target) return true;
  const seen = new Set(), stack = [from];
  while (stack.length) {
    const at = stack.pop();
    if (seen.has(at) || !graph.has(at)) continue;
    seen.add(at);
    for (const parent of graph.get(at)) { if (parent === target) return true; stack.push(parent); }
  }
  return false;
}
class ActivityFeed {
  constructor({ app, delivery, current, sameIdentity = () => false, parseYaml, git, dropGit = () => {}, clock = Date.now, onStart = () => {}, maintainers = async () => [], headSignature = readGitHeadSignature }) {
    Object.assign(this, { app, delivery, current, sameIdentity, parseYaml, git, dropGit, clock, onStart, maintainers, headSignature });
    this.status = idle(""); this.retryAt = 0; this.running = null; this.disposed = false; this.checked = "";
    this.memory = this.fresh("");
  }
  fresh(actor) { return { actor, arrived: new Map(), done: new Set(), eventsTo: "", backfill: null, window: null, held: new Set() }; }
  held(actor, path) { return this.memory.actor === actor && this.memory.held.has(path); }
  hasHeld(actor) { return this.memory.actor === actor && this.memory.held.size > 0; }
  heldPaths(actor) { return this.memory.actor === actor ? [...this.memory.held] : []; }
  modules() { return { ...require("../../orbit-collab-core/git-history"), ...require("../../orbit-collab-core/activity") }; }
  root() { return this.app.vault.adapter?.getBasePath?.() || ""; }
  healthy(actor) {
    return !this.disposed && this.status.state === "ok" && this.clock() >= this.status.freshUntil && this.status.actor === actor && Boolean(this.delivery.cursor(actor));
  }
  watch(onChange) {
    const root = this.root();
    if (!root || this.disposed) return () => {};
    try { return this.modules().watchHead({ root, onChange, app: this.app }); }
    catch (error) { this.status = { ...idle(this.status.actor), state: "unavailable", reason: error?.message || "Git activity is unavailable." }; return () => {}; }
  }
  run(actor, api, options = {}) {
    if (!this.running) this.running = this.once(actor, api, options).finally(() => { this.running = null; });
    return this.running;
  }
  allowed(path, api) { try { return Boolean(api.workspace?.allowedSource?.(path)) && !archivedPath(path, this.app); } catch { return false; } }
  relevant(path, api) { return typeof path === "string" && safePath(path) && !inStore(path) && this.allowed(path, api); }
  async once(actor, api, { force = false } = {}) {
    if (this.disposed) return {};
    if (this.status.actor !== actor) { this.status = idle(actor); this.retryAt = 0; this.lastHeadSig = ""; this.lastHeadCursor = ""; }
    if (this.memory.actor !== actor) this.memory = this.fresh(actor);
    if (!force && this.clock() < this.retryAt) return {};
    const root = this.root();
    const headSig = root ? await this.headSignature(root) : "";
    const cursorNow = this.delivery.cursor(actor);
    if (!force && headSig && headSig === this.lastHeadSig && cursorNow && cursorNow === this.lastHeadCursor && !this.hasHeld(actor) && !this.memory.backfill && this.status.state === "ok") {
      return {};
    }
    let result = {};
    try {
      if (!root) throw new Error("Git activity needs a desktop vault folder.");
      const modules = this.modules(), { planBatch } = modules, git = await this.git(), checked = `${git.root}\0${git.gitPath}`;
      if (this.checked !== checked) { if (!(await git.available())) throw new Error("The vault is not a Git repository with commits."); this.checked = checked; }
      const bucket = this.delivery.state.actors[actor];
      if (bucket && bucket.feed < FEED) {
        await this.ingest(actor, api, { reset: true, cursor: null, feed: FEED, quiet: true });
        this.memory = this.fresh(actor);
      }
      const cursor = this.delivery.cursor(actor);
      let plan;
      if (!cursor) {
        const head = await git.head();
        if (!head) plan = { action: "none" };
        else {
          if (!this.memory.backfill) {
            await this.onStart(actor);
            const base = (await git.commitBefore(head, this.clock() - BACKFILL_DAYS * DAY)) || (await git.rootOf(head)) || head;
            this.memory.backfill = { base };
          }
          const base = this.memory.backfill.base;
          plan = base === head ? { action: "settle", head } : { action: "window", base, head, quiet: true };
        }
      } else {
        const planned = await planBatch({ git, cursor: cursor.head });
        plan = planned.action === "analyze" ? { action: "window", base: planned.base, head: planned.head, quiet: false } : planned;
      }
      if (plan.action === "settle") { await this.ingest(actor, api, { cursor: { head: plan.head, at: this.clock() } }); this.memory.backfill = null; }
      else if (plan.action === "rewritten") {
        this.memory = this.fresh(actor);
        await this.ingest(actor, api, { notices: [{ id: rowId(actor, "history-rewritten", cursor?.head || "", plan.head), kind: "notice", reason: "history-rewritten", base: cursor?.head || "", head: plan.head, at: this.clock() }],
          cursor: { head: plan.head, at: this.clock() } });
      } else if (plan.action === "window") result = await this.window(actor, api, git, modules, plan);
      else if (plan.action !== "none") throw new Error(`Unknown activity plan: ${plan.action}`);
      if (plan.action !== "window") this.memory.held = new Set();
      const settled = plan.action === "settle" || plan.action === "rewritten";
      const freshUntil = settled ? this.clock() + GRACE : this.status.freshUntil || 0;
      this.status = { ...idle(actor), state: "ok", at: this.clock(), freshUntil, catchingUp: Boolean(result.more) }; this.retryAt = 0;
      if (headSig && !result.more && !this.hasHeld(actor)) {
        this.lastHeadSig = headSig;
        this.lastHeadCursor = this.delivery.cursor(actor) || "";
      } else if (force || result.more) {
        this.lastHeadSig = "";
      }
    } catch (error) { this.lastHeadSig = ""; await this.fail(actor, api, error); result = error?.code === IDENTITY_BUSY ? { retry: true } : {}; }
    return result;
  }
  async windowOf(git, base, head) {
    const last = this.memory.window;
    if (last?.base === base && last.head === head) return last;
    if (last && (base === last.base || descends(last.graph, base, last.base)) && (head === last.head || await git.isAncestor(last.head, head))) {
      let commits = last.commits, graph = last.graph;
      if (head !== last.head) {
        const [more, added] = await Promise.all([git.log(last.head, head, { details: true }), git.graph(last.head, head)]);
        commits = [...commits, ...more]; graph = new Map([...added, ...graph]);
      }
      if (base !== last.base) { const behind = reach(graph, base); commits = commits.filter(commit => !behind.has(commit.sha)); graph = new Map([...graph].filter(([sha]) => !behind.has(sha))); }
      return { base, head, commits, graph };
    }
    const [commits, graph] = await Promise.all([git.log(base, head, { details: true }), git.graph(base, head)]);
    return { base, head, commits, graph };
  }
  async window(actor, api, git, { analyzeBatch, groupChanges, sameText }, { base, head, quiet }) {
    const memory = this.memory, started = this.clock();
    memory.window = await this.windowOf(git, base, head);
    const { commits, graph } = memory.window, index = new Map(commits.map((commit, at) => [commit.sha, at])), now = this.clock();
    for (const commit of commits) if (!memory.arrived.has(commit.sha)) memory.arrived.set(commit.sha, now);
    if (memory.arrived.size > ARRIVALS) for (const sha of [...memory.arrived.keys()].slice(0, memory.arrived.size - ARRIVALS)) memory.arrived.delete(sha);
    const relevance = new Map(), relevant = path => { if (!relevance.has(path)) relevance.set(path, this.relevant(path, api)); return relevance.get(path); };
    const pages = commit => (commit.paths || []).filter(entry => /\.md$/i.test(entry.path) && relevant(entry.path)).length;
    const recent = (this.delivery.state.actors[actor]?.recent || []).filter(entry => now - entry.at < RECENT_MS);
    const { units } = groupChanges(commits, { now, arrived: sha => memory.arrived.get(sha) || now, bulk: commit => pages(commit) > BULK, seeds: recent,
      relevant: (path, previous) => relevant(path) || Boolean(previous && relevant(previous)) });
    const doneKey = unit => `${unit.key}\0${unit.type === "bulk" ? unit.commit.sha : `${unit.paths[0]}\0${unit.last}`}`;
    const windowKeys = new Set(units.map(doneKey));
    for (const key of memory.done) if (!windowKeys.has(key)) memory.done.delete(key);
    const identity = entry => `${entry.key}\0${entry.sender}\0${entry.paths[0]}`;
    const remembered = new Map(recent.map(entry => [identity(entry), entry]));
    const remember = unit => {
      if (unit.type !== "change" || !unit.base) return;
      remembered.delete(identity(unit));
      remembered.set(identity(unit), { key: unit.key, sender: unit.sender, paths: unit.paths.slice(0, 8), base: unit.base, at: unit.at, firstAt: unit.firstAt || unit.at, session: unit.session || "" });
    };
    const memoryList = () => [...remembered.values()].filter(entry => now - entry.at < RECENT_MS).slice(-RECENT_MAX);
    const thawed = new Set();
    const thawOnce = spec => {
      if (typeof api.thaw !== "function") return 0;
      const keys = Array.isArray(spec?.keys) ? spec.keys.filter(key => !thawed.has(key)) : null;
      if (keys && !keys.length) return 0;
      for (const key of keys || []) thawed.add(key);
      return api.thaw(keys ? { ...spec, keys } : spec);
    };
    const journal = { get: (kind, id) => api.get(kind, id), list: kind => api.list(kind), hidden: (kind, id) => (typeof api.hidden === "function" ? api.hidden(kind, id) : null),
      packedEvent: (id, key, batch) => (typeof api.packedEvent === "function" ? api.packedEvent(id, key, batch) : null), thaw: thawOnce };
    const maintainers = await this.maintainers().catch(() => []);
    const analyze = (from, to, extra) => analyzeBatch({ git, actor, members: api.getMembers(), base: from, head: to, allowed: path => this.allowed(path, api), parseYaml: this.parseYaml,
      journal, locate: id => api.comments?.location?.(id) ?? null, maintainers, ...extra });
    if (memory.eventsTo !== head) {
      let from = base, since = commits;
      if (memory.eventsTo && memory.eventsTo !== base && graph.has(memory.eventsTo) && descends(graph, memory.eventsTo, base)) {
        const seen = reach(graph, memory.eventsTo);
        from = memory.eventsTo; since = commits.filter(commit => !seen.has(commit.sha));
      }
      await this.events(actor, api, git, analyze, from, head, quiet, since);
      memory.eventsTo = head;
    }
    const waiting = units.filter(unit => unit.finished && unit.sender !== actor && !memory.done.has(doneKey(unit)));
    memory.held = new Set(units.filter(unit => unit.type === "change" && !unit.finished && unit.sender !== actor).flatMap(unit => unit.paths));
    let rows = [], notices = [], remove = [], next = 0, more = false;
    let memoryDirty = false;
    const flush = async () => {
      if (rows.length || notices.length || remove.length || memoryDirty) { const batch = { rows, notices, remove, quiet, recent: memoryList() }; rows = []; notices = []; remove = []; memoryDirty = false; await this.ingest(actor, api, batch); }
    };
    const one = async unit => {
      if (!unit.base) return;
      if (unit.type === "bulk") {
        const part = await analyze(unit.base, unit.commit.sha, { scope: { events: false }, commits: [unit.commit], limits: UNLIMITED });
        rows.push(...part.rows); notices.push(...part.notices); return;
      }
      const from = index.get(unit.first) ?? 0, to = index.get(unit.last) ?? commits.length - 1, names = new Set(unit.paths);
      const span = commits.slice(from, to + 1).filter(commit => (commit.paths || []).some(entry => names.has(entry.path) || names.has(entry.oldPath)));
      const part = await analyze(unit.base, unit.last, { scope: { paths: unit.paths, sender: unit.sender, key: unit.key, at: unit.at, events: false }, commits: span, limits: UNLIMITED });
      const episode = this.episode(actor, unit, rows);
      let edits = part.rows.filter(row => row.kind === "edit");
      if (episode) {
        const names = [...new Set([...unit.paths, episode.path, episode.change.path])];
        const span = await git.log(episode.change.base, unit.last, { details: true, paths: names });
        const net = await analyze(episode.change.base, unit.last, { scope: { paths: names, sender: unit.sender, key: unit.key, at: unit.at, events: false }, commits: span, limits: UNLIMITED });
        edits = net.rows.filter(row => row.kind === "edit").slice(0, 1).map(row => ({ ...row, id: episode.id }));
        notices.push(...net.notices);
      }
      const own = unit.paths.map(path => rowId(actor, "edit", path, unit.sender, unit.key)), kept = new Set(edits.map(row => row.id));
      const undone = !edits.length && await this.restored(git, sameText, episode ? episode.change.base : unit.base, unit.last, [...unit.paths, ...(episode ? [episode.path, episode.change.path] : [])]);
      const gone = edits.length || undone ? [...own, ...(episode ? [episode.id] : [])].filter(id => !kept.has(id)) : [], drop = new Set([...gone, ...kept]);
      rows = rows.filter(row => !drop.has(row.id));
      rows.push(...part.rows.filter(row => row.kind !== "edit"), ...edits); notices.push(...part.notices); remove.push(...gone);
    };
    const failed = (unit, error) => {
      if (FATAL.includes(error?.code)) throw error;
      notices.push({ id: rowId(actor, "notice", "git-failed", unit.path || "", unit.key), kind: "notice", reason: "git-failed", ...(unit.path ? { path: unit.path } : {}), at: unit.at || this.clock() });
    };
    while (next < waiting.length) {
      if (this.disposed || !this.current(actor, api)) throw this.identityError(actor, api);
      if (this.clock() - started > RUN_BUDGET) { more = true; break; }
      const slice = [], busy = new Set();
      while (next < waiting.length && slice.length < POOL) {
        const unit = waiting[next], keys = unit.type === "change" ? unit.paths.map(path => `${unit.sender}\0${path}`) : [];
        if (slice.length && keys.some(key => busy.has(key))) break;
        for (const key of keys) busy.add(key);
        slice.push(unit); next++;
      }
      const outcomes = await Promise.allSettled(slice.map(unit => one(unit)));
      outcomes.forEach((outcome, at) => { if (outcome.status === "rejected") failed(slice[at], outcome.reason); memory.done.add(doneKey(slice[at])); remember(slice[at]); memoryDirty = true; });
      if (rows.length + notices.length >= INGEST_EVERY) await flush();
    }
    await flush();
    if (quiet && more) return { more };
    const open = units.filter(unit => unit.sender !== actor && !memory.done.has(doneKey(unit))).map(unit => (unit.type === "bulk" ? unit.commit.sha : unit.first));
    const settled = this.settle(memory.window, open), cursor = this.delivery.cursor(actor);
    if (settled && settled !== cursor?.head && (settled !== base || !cursor)) await this.ingest(actor, api, { cursor: { head: settled, at: this.clock() } });
    else if (!settled && !cursor) await this.ingest(actor, api, { cursor: { head: base, at: this.clock() } });
    if (quiet) memory.backfill = null;
    return { more };
  }
  async restored(git, sameText, base, head, names) {
    if (!base || !head || typeof sameText !== "function") return false;
    const list = [...new Set(names.filter(Boolean))], specs = list.flatMap(path => [`${base}:${path}`, `${head}:${path}`]);
    let blobs;
    try { blobs = await git.blobs(specs); } catch (error) { if (FATAL.includes(error?.code)) throw error; return false; }
    const first = commit => list.map(path => blobs.get(`${commit}:${path}`)).find(blob => typeof blob?.text === "string")?.text;
    return sameText(first(base), first(head));
  }
  episode(actor, unit, pending = []) {
    if (!unit.sender || unit.sender.startsWith("email:")) return null;
    const bucket = this.delivery.state.actors[actor];
    const listed = new Set(pending.map(row => row.id)), inbox = [...pending, ...(bucket?.inbox || []).filter(row => !listed.has(row.id))];
    const names = new Set(unit.paths), own = new Set(unit.paths.map(path => rowId(actor, "edit", path, unit.sender, unit.key)));
    const read = row => { if (listed.has(row.id)) return false; try { return Boolean(this.delivery.shared?.read?.(row)); } catch { return row.read === true; } };
    const first = unit.firstAt || unit.at;
    const found = inbox.filter(row => row.kind === "edit" && row.sender === unit.sender && (names.has(row.path) || names.has(row.change?.path)) && row.change?.base
      && !own.has(row.id) && row.at <= unit.at && first - row.at < EPISODE_MS && !read(row)).sort((a, b) => b.at - a.at)[0];
    return found || null;
  }
  settle({ base, head, graph }, open) {
    if (!open.length) return head;
    const firsts = new Set(open), onPath = new Set(), held = new Set();
    for (const sha of [...graph.keys()].reverse()) {
      const parents = graph.get(sha);
      if (parents.some(parent => parent === base || onPath.has(parent))) onPath.add(sha);
      if (firsts.has(sha) || parents.some(parent => held.has(parent))) held.add(sha);
    }
    const chain = [], seen = new Set();
    let current = head;
    while (current && current !== base && onPath.has(current) && !seen.has(current)) {
      seen.add(current); chain.push(current);
      current = graph.get(current).find(parent => parent === base || onPath.has(parent));
    }
    if (current !== base) return null;
    let found = null;
    for (const sha of chain.reverse()) { if (held.has(sha)) break; found = sha; }
    return found;
  }
  async events(actor, api, git, analyze, from, head, quiet, commits) {
    const batch = (a, b, limits, given) => analyze(a, b, { scope: { pages: false }, limits, ...(given ? { commits: given } : {}) });
    const whole = await batch(from, head, LIMITS, commits);
    if (!whole.tooLarge) return this.ingest(actor, api, { rows: whole.rows, notices: whole.notices, quiet });
    let start = from, rest = [...whole.tooLarge.commits];
    while (start !== head) {
      let budget = PART, part, to;
      for (;;) {
        to = await this.splitPoint(git, start, rest, budget, head);
        part = await batch(start, to, budget === 1 ? UNLIMITED : LIMITS);
        if (!part.tooLarge) break;
        if (budget === 1) throw new Error("A commit is too large to analyze.");
        budget = Math.max(1, Math.floor(budget / 2));
      }
      await this.ingest(actor, api, { rows: part.rows, notices: part.notices, quiet });
      const at = rest.indexOf(to); rest = at < 0 ? [] : rest.slice(at + 1); start = to;
    }
  }
  async splitPoint(git, from, rest, budget, head) {
    if (rest.length <= budget) return head;
    for (let index = budget - 1; index < rest.length; index++) if (await git.isAncestor(from, rest[index])) return rest[index];
    return head;
  }
  async ingest(actor, api, batch) {
    if (this.disposed || !this.current(actor, api)) throw this.identityError(actor, api);
    const result = await this.delivery.ingest(actor, { rows: [], notices: [], ...batch }, api);
    if (result.status === "unavailable") throw this.identityError(actor, api, result.transient === true);
  }
  identityError(actor, api, transient = false) {
    let same = false;
    try { same = !this.disposed && (transient || this.sameIdentity(actor, api) === true); } catch { same = false; }
    return Object.assign(new Error(same ? "Identity reported diagnostics during Git analysis; the cursor was kept." : "Identity changed during Git analysis; the cursor was kept."),
      { code: same ? IDENTITY_BUSY : IDENTITY_CHANGED });
  }
  async fail(actor, api, error) {
    if (error?.code === IDENTITY_BUSY) { this.retryAt = this.clock() + FEED_BUSY_RETRY_MS; return; }
    this.checked = "";
    if (error?.code === "ENOENT") this.dropGit();
    const now = this.clock(), failures = this.status.failures + 1, since = this.status.since || now;
    this.status = { state: "unavailable", reason: String(error?.message || "Git activity failed.").slice(0, 300), actor, at: now, failures, since, freshUntil: this.status.freshUntil || 0, catchingUp: false };
    this.memory.held = new Set();
    this.retryAt = now + BACKOFF[Math.min(failures, BACKOFF.length) - 1];
    if (failures !== 3 || this.disposed) return;
    try { await this.delivery.ingest(actor, { notices: [{ id: rowId(actor, "feed-unavailable", since), kind: "notice", reason: "feed-unavailable", at: now }] }, api); }
    catch {}
  }
  dispose() { this.disposed = true; }
}
module.exports = { ActivityFeed, FEED_BUSY_RETRY_MS, IDENTITY_BUSY, IDENTITY_CHANGED };
