"use strict";
const { archivedPath, safePath } = require("../../orbit-collab-core/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { readGitHeadSignature } = require("./git-head");
const { rowId, FEED } = require("../../orbit-collab-core/notifications");

const BACKOFF = [5000, 30000, 120000, 300000], PART = 200, GRACE = 120000, DAY = 86400000, BACKFILL_DAYS = 30;
const LIMITS = { maxPaths: 2000, bulkFiles: 20, budget: 30000 }, UNLIMITED = { maxPaths: Number.MAX_SAFE_INTEGER, bulkFiles: 20 };
const RUN_BUDGET = 15000, POOL = 4, BULK = 20, INGEST_EVERY = 40, ARRIVALS = 50000, RECENT_MS = 6 * 3600000, RECENT_MAX = 300;
const FATAL = ["ENOENT", "EACCES", "ORBIT_GIT_DISPOSED"], FEED_BUSY_RETRY_MS = 2000;
const IDENTITY_BUSY = "ORBIT_NOTIFY_IDENTITY_BUSY", IDENTITY_CHANGED = "ORBIT_NOTIFY_IDENTITY_CHANGED";
const idle = actor => ({ state: "idle", reason: "", actor, at: 0, failures: 0, since: 0, freshUntil: 0, catchingUp: false });

function walk(graph, start, target = null) {
  if (target && start === target) return true;
  const seen = new Set(), stack = [start];
  while (stack.length) {
    const at = stack.pop();
    if (seen.has(at) || !graph.has(at)) continue;
    seen.add(at);
    for (const parent of graph.get(at)) {
      if (target && parent === target) return true;
      stack.push(parent);
    }
  }
  return target ? false : seen;
}

class ActivityFeed {
  constructor(opts) {
    Object.assign(this, {
      sameIdentity: () => false, dropGit: () => {}, clock: Date.now, onStart: () => {},
      maintainers: async () => [], headSignature: readGitHeadSignature, ...opts,
      status: idle(""), retryAt: 0, running: null, disposed: false, checked: "",
    });
    this.memory = this.fresh("");
  }
  fresh(actor) { return { actor, arrived: new Map(), done: new Set(), eventsTo: "", backfill: null, window: null, held: new Set() }; }
  held(actor, path) { return this.memory.actor === actor && this.memory.held.has(path); }
  hasHeld(actor) { return this.memory.actor === actor && this.memory.held.size > 0; }
  heldPaths(actor) { return this.memory.actor === actor ? [...this.memory.held] : []; }
  modules() { return { ...require("../../orbit-collab-core/git-history"), ...require("../../orbit-collab-core/activity") }; }
  root() { return this.app.vault.adapter?.getBasePath?.() || ""; }
  healthy(actor) { return !this.disposed && this.status.state === "ok" && this.clock() >= this.status.freshUntil && this.status.actor === actor && Boolean(this.delivery.cursor(actor)); }
  allowed(path, api) { try { return Boolean(api.workspace?.allowedSource?.(path)) && !archivedPath(path, this.app); } catch { return false; } }
  relevant(path, api) { return typeof path === "string" && safePath(path) && !inStore(path) && this.allowed(path, api); }
  dispose() { this.disposed = true; }

  watch(onChange) {
    const root = this.root();
    if (!root || this.disposed) return () => {};
    try { return this.modules().watchHead({ root, onChange, app: this.app }); }
    catch (error) {
      this.status = { ...idle(this.status.actor), state: "unavailable", reason: error?.message || "Git activity is unavailable." };
      return () => {};
    }
  }

  run(actor, api, options = {}) {
    if (!this.running) this.running = this.once(actor, api, options).finally(() => { this.running = null; });
    return this.running;
  }

  async once(actor, api, { force = false } = {}) {
    if (this.disposed) return {};
    if (this.status.actor !== actor) Object.assign(this, { status: idle(actor), retryAt: 0, lastHeadSig: "", lastHeadCursor: "" });
    if (this.memory.actor !== actor) this.memory = this.fresh(actor);
    if (!force && this.clock() < this.retryAt) return {};
    const root = this.root(), headSig = root ? await this.headSignature(root) : "", cursorNow = this.delivery.cursor(actor);
    if (!force && headSig && headSig === this.lastHeadSig && cursorNow && cursorNow === this.lastHeadCursor && !this.hasHeld(actor) && !this.memory.backfill && this.status.state === "ok") return {};
    let result = {};
    try {
      if (!root) throw new Error("Git activity needs a desktop vault folder.");
      const modules = this.modules(), git = await this.git(), checked = `${git.root}\0${git.gitPath}`;
      if (this.checked !== checked) {
        if (!(await git.available())) throw new Error("The vault is not a Git repository with commits.");
        this.checked = checked;
      }
      if (this.delivery.state.actors[actor]?.feed < FEED) {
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
            this.memory.backfill = { base: (await git.commitBefore(head, this.clock() - BACKFILL_DAYS * DAY)) || (await git.rootOf(head)) || head };
          }
          const { base } = this.memory.backfill;
          plan = base === head ? { action: "settle", head } : { action: "window", base, head, quiet: true };
        }
      } else {
        const planned = await modules.planBatch({ git, cursor: cursor.head });
        plan = planned.action === "analyze" ? { action: "window", base: planned.base, head: planned.head, quiet: false } : planned;
      }
      if (plan.action === "settle") {
        await this.ingest(actor, api, { cursor: { head: plan.head, at: this.clock() } });
        this.memory.backfill = null;
      } else if (plan.action === "rewritten") {
        this.memory = this.fresh(actor);
        const notice = { id: rowId(actor, "history-rewritten", cursor?.head || "", plan.head), kind: "notice", reason: "history-rewritten", base: cursor?.head || "", head: plan.head, at: this.clock() };
        await this.ingest(actor, api, { notices: [notice], cursor: { head: plan.head, at: this.clock() } });
      } else if (plan.action === "window") {
        result = await this.window(actor, api, git, modules, plan);
      } else if (plan.action !== "none") {
        throw new Error(`Unknown activity plan: ${plan.action}`);
      }
      if (plan.action !== "window") this.memory.held = new Set();
      const freshUntil = plan.action === "settle" || plan.action === "rewritten" ? this.clock() + GRACE : this.status.freshUntil || 0;
      this.status = { ...idle(actor), state: "ok", at: this.clock(), freshUntil, catchingUp: Boolean(result.more) };
      this.retryAt = 0;
      if (headSig && !result.more && !this.hasHeld(actor)) { this.lastHeadSig = headSig; this.lastHeadCursor = this.delivery.cursor(actor) || ""; }
      else if (force || result.more) this.lastHeadSig = "";
    } catch (error) {
      this.lastHeadSig = "";
      await this.fail(actor, api, error);
      result = error?.code === IDENTITY_BUSY ? { retry: true } : {};
    }
    return result;
  }

  async windowOf(git, base, head) {
    const last = this.memory.window;
    if (last?.base === base && last.head === head) return last;
    if (last && (base === last.base || walk(last.graph, base, last.base)) && (head === last.head || await git.isAncestor(last.head, head))) {
      let { commits, graph } = last;
      if (head !== last.head) {
        const [more, added] = await Promise.all([git.log(last.head, head, { details: true }), git.graph(last.head, head)]);
        commits = [...commits, ...more];
        graph = new Map([...added, ...graph]);
      }
      if (base !== last.base) {
        const behind = walk(graph, base);
        commits = commits.filter(c => !behind.has(c.sha));
        graph = new Map([...graph].filter(([sha]) => !behind.has(sha)));
      }
      return { base, head, commits, graph };
    }
    const [commits, graph] = await Promise.all([git.log(base, head, { details: true }), git.graph(base, head)]);
    return { base, head, commits, graph };
  }

  async window(actor, api, git, { analyzeBatch, groupChanges, sameText }, { base, head, quiet }) {
    const memory = this.memory, started = this.clock();
    memory.window = await this.windowOf(git, base, head);
    const { commits, graph } = memory.window, index = new Map(commits.map((c, at) => [c.sha, at])), now = this.clock();
    for (const c of commits) if (!memory.arrived.has(c.sha)) memory.arrived.set(c.sha, now);
    if (memory.arrived.size > ARRIVALS) for (const sha of [...memory.arrived.keys()].slice(0, memory.arrived.size - ARRIVALS)) memory.arrived.delete(sha);
    const relevance = new Map(), relevant = p => (relevance.has(p) ? relevance.get(p) : relevance.set(p, this.relevant(p, api)).get(p));
    const recent = (this.delivery.state.actors[actor]?.recent || []).filter(e => now - e.at < RECENT_MS);
    const { units } = groupChanges(commits, {
      now, arrived: sha => memory.arrived.get(sha) || now, seeds: recent,
      bulk: c => (c.paths || []).filter(e => /\.md$/i.test(e.path) && relevant(e.path)).length > BULK,
      relevant: (p, prev) => relevant(p) || Boolean(prev && relevant(prev)),
    });
    const doneKey = u => `${u.key}\0${u.type === "bulk" ? u.commit.sha : `${u.paths[0]}\0${u.last}`}`;
    const windowKeys = new Set(units.map(doneKey));
    for (const key of memory.done) if (!windowKeys.has(key)) memory.done.delete(key);
    const identity = e => `${e.key}\0${e.sender}\0${e.paths[0]}`, remembered = new Map(recent.map(e => [identity(e), e]));
    const remember = u => {
      if (u.type !== "change" || !u.base) return;
      const k = identity(u);
      remembered.delete(k);
      remembered.set(k, { key: u.key, sender: u.sender, paths: u.paths.slice(0, 8), base: u.base, at: u.at, firstAt: u.firstAt || u.at, session: u.session || "" });
    };
    const thawed = new Set();
    const journal = {
      get: (k, id) => api.get(k, id), list: k => api.list(k),
      hidden: (k, id) => (typeof api.hidden === "function" ? api.hidden(k, id) : null),
      packedEvent: (id, k, b) => (typeof api.packedEvent === "function" ? api.packedEvent(id, k, b) : null),
      thaw: spec => {
        if (typeof api.thaw !== "function") return 0;
        const keys = Array.isArray(spec?.keys) ? spec.keys.filter(k => !thawed.has(k)) : null;
        if (keys && !keys.length) return 0;
        for (const k of keys || []) thawed.add(k);
        return api.thaw(keys ? { ...spec, keys } : spec);
      },
    };
    const maintainers = await this.maintainers().catch(() => []);
    const analyze = (from, to, extra) => analyzeBatch({
      git, actor, members: api.getMembers(), base: from, head: to, allowed: p => this.allowed(p, api),
      parseYaml: this.parseYaml, journal, locate: id => api.comments?.location?.(id) ?? null, maintainers, ...extra,
    });
    if (memory.eventsTo !== head) {
      let from = base, since = commits;
      if (memory.eventsTo && memory.eventsTo !== base && graph.has(memory.eventsTo) && walk(graph, memory.eventsTo, base)) {
        const seen = walk(graph, memory.eventsTo);
        from = memory.eventsTo;
        since = commits.filter(c => !seen.has(c.sha));
      }
      await this.events(actor, api, git, analyze, from, head, quiet, since);
      memory.eventsTo = head;
    }
    const waiting = units.filter(u => u.finished && u.sender !== actor && !memory.done.has(doneKey(u)));
    memory.held = new Set(units.filter(u => u.type === "change" && !u.finished && u.sender !== actor).flatMap(u => u.paths));
    let rows = [], notices = [], remove = [], next = 0, more = false, memoryDirty = false;
    const flush = async () => {
      if (!rows.length && !notices.length && !remove.length && !memoryDirty) return;
      const batch = { rows, notices, remove, quiet, recent: [...remembered.values()].filter(e => now - e.at < RECENT_MS).slice(-RECENT_MAX) };
      rows = []; notices = []; remove = []; memoryDirty = false;
      await this.ingest(actor, api, batch);
    };
    const one = async (unit, pending) => {
      if (!unit.base) return null;
      if (unit.type === "bulk") {
        const part = await analyze(unit.base, unit.commit.sha, { scope: { events: false }, commits: [unit.commit], limits: UNLIMITED });
        return { addRows: part.rows, addNotices: part.notices, drop: null, gone: [] };
      }
      const names = new Set(unit.paths);
      const span = commits.slice(index.get(unit.first) ?? 0, (index.get(unit.last) ?? commits.length - 1) + 1)
        .filter(c => (c.paths || []).some(e => names.has(e.path) || names.has(e.oldPath)));
      const scope = { paths: unit.paths, sender: unit.sender, key: unit.key, at: unit.at, events: false };
      const part = await analyze(unit.base, unit.last, { scope, commits: span, limits: UNLIMITED });
      const episode = this.episode(actor, unit, pending);
      let edits = part.rows.filter(r => r.kind === "edit");
      const extraNotices = [];
      if (episode) {
        const allPaths = [...new Set([...unit.paths, episode.path, episode.change.path])];
        const epSpan = await git.log(episode.change.base, unit.last, { details: true, paths: allPaths });
        const net = await analyze(episode.change.base, unit.last, { scope: { ...scope, paths: allPaths }, commits: epSpan, limits: UNLIMITED });
        edits = net.rows.filter(r => r.kind === "edit").slice(0, 1).map(r => ({ ...r, id: episode.id }));
        extraNotices.push(...net.notices);
      }
      const own = unit.paths.map(p => rowId(actor, "edit", p, unit.sender, unit.key)), kept = new Set(edits.map(r => r.id));
      const undone = !edits.length && await this.restored(git, sameText, episode ? episode.change.base : unit.base, unit.last, [...unit.paths, ...(episode ? [episode.path, episode.change.path] : [])]);
      const gone = edits.length || undone ? [...own, ...(episode ? [episode.id] : [])].filter(id => !kept.has(id)) : [];
      return { addRows: [...part.rows.filter(r => r.kind !== "edit"), ...edits], addNotices: [...extraNotices, ...part.notices], drop: new Set([...gone, ...kept]), gone };
    };
    while (next < waiting.length) {
      if (this.disposed || !this.current(actor, api)) throw this.identityError(actor, api);
      if (this.clock() - started > RUN_BUDGET) { more = true; break; }
      const slice = [], busy = new Set();
      while (next < waiting.length && slice.length < POOL) {
        const unit = waiting[next], keys = unit.type === "change" ? unit.paths.map(p => `${unit.sender}\0${p}`) : [];
        if (slice.length && keys.some(k => busy.has(k))) break;
        for (const k of keys) busy.add(k);
        slice.push(unit);
        next++;
      }
      const snapshot = [...rows], outcomes = await Promise.allSettled(slice.map(u => one(u, snapshot)));
      for (let at = 0; at < outcomes.length; at++) {
        const unit = slice[at], outcome = outcomes[at];
        if (outcome.status === "rejected") {
          if (FATAL.includes(outcome.reason?.code)) throw outcome.reason;
          notices.push({ id: rowId(actor, "notice", "git-failed", unit.path || "", unit.key), kind: "notice", reason: "git-failed", ...(unit.path ? { path: unit.path } : {}), at: unit.at || this.clock() });
        } else if (outcome.value) {
          const { addRows, addNotices, drop, gone } = outcome.value;
          if (drop?.size) rows = rows.filter(r => !drop.has(r.id));
          rows.push(...addRows); notices.push(...addNotices); remove.push(...gone);
        }
        memory.done.add(doneKey(unit));
        remember(unit);
        memoryDirty = true;
      }
      if (rows.length + notices.length >= INGEST_EVERY) await flush();
    }
    await flush();
    if (quiet && more) return { more };
    const open = units.filter(u => u.sender !== actor && !memory.done.has(doneKey(u))).map(u => (u.type === "bulk" ? u.commit.sha : u.first));
    const settled = this.settle(memory.window, open), cursor = this.delivery.cursor(actor);
    if (settled && settled !== cursor?.head && (settled !== base || !cursor)) await this.ingest(actor, api, { cursor: { head: settled, at: this.clock() } });
    else if (!settled && !cursor) await this.ingest(actor, api, { cursor: { head: base, at: this.clock() } });
    if (quiet) memory.backfill = null;
    return { more };
  }

  async restored(git, sameText, base, head, names) {
    if (!base || !head || typeof sameText !== "function") return false;
    const list = [...new Set(names.filter(Boolean))];
    let blobs;
    try { blobs = await git.blobs(list.flatMap(p => [`${base}:${p}`, `${head}:${p}`])); }
    catch (error) { if (FATAL.includes(error?.code)) throw error; return false; }
    const first = c => list.map(p => blobs.get(`${c}:${p}`)).find(b => typeof b?.text === "string")?.text;
    return sameText(first(base), first(head));
  }

  episode(actor, unit, pending = []) {
    if (!unit.sender || unit.sender.startsWith("email:")) return null;
    const listed = new Set(pending.map(r => r.id)), names = new Set(unit.paths);
    const inbox = [...pending, ...(this.delivery.state.actors[actor]?.inbox || []).filter(r => !listed.has(r.id))];
    const own = new Set(unit.paths.map(p => rowId(actor, "edit", p, unit.sender, unit.key)));
    const isRead = r => (!listed.has(r.id) && (() => { try { return Boolean(this.delivery.shared?.read?.(r)); } catch { return r.read === true; } })());
    const first = unit.firstAt || unit.at;
    return inbox.filter(r => r.kind === "edit" && r.sender === unit.sender && (names.has(r.path) || names.has(r.change?.path)) && r.change?.base
      && !own.has(r.id) && r.at <= unit.at && first - r.at < DAY && !isRead(r)).sort((a, b) => b.at - a.at)[0] || null;
  }

  settle({ base, head, graph }, open) {
    if (!open.length) return head;
    const firsts = new Set(open), onPath = new Set(), held = new Set(), chain = [], seen = new Set();
    for (const sha of [...graph.keys()].reverse()) {
      const parents = graph.get(sha);
      if (parents.some(p => p === base || onPath.has(p))) onPath.add(sha);
      if (firsts.has(sha) || parents.some(p => held.has(p))) held.add(sha);
    }
    let current = head;
    while (current && current !== base && onPath.has(current) && !seen.has(current)) {
      seen.add(current);
      chain.push(current);
      current = graph.get(current).find(p => p === base || onPath.has(p));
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
      const at = rest.indexOf(to);
      rest = at < 0 ? [] : rest.slice(at + 1);
      start = to;
    }
  }

  async splitPoint(git, from, rest, budget, head) {
    if (rest.length <= budget) return head;
    for (let i = budget - 1; i < rest.length; i++) if (await git.isAncestor(from, rest[i])) return rest[i];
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
    return Object.assign(new Error(same ? "Identity reported diagnostics during Git analysis; the cursor was kept." : "Identity changed during Git analysis; the cursor was kept."), { code: same ? IDENTITY_BUSY : IDENTITY_CHANGED });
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
    try { await this.delivery.ingest(actor, { notices: [{ id: rowId(actor, "feed-unavailable", since), kind: "notice", reason: "feed-unavailable", at: now }] }, api); } catch {}
  }
}

module.exports = { ActivityFeed, FEED_BUSY_RETRY_MS, IDENTITY_BUSY };
