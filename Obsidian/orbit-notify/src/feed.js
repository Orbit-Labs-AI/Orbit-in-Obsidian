"use strict";
const { archivedPath, safePath } = require("../../orbit-core/collab/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { FEED, RECENT } = require("../../orbit-collab-core/notifications");
const { rowId, namesOfPage, partsOf, combined, MAX_PARTS } = require("../../orbit-core/collab/activity-parts");
const { DAY, headSigOf } = require("./common");
const { PageOverTime } = require("./page-over-time");
const { FeedRetries, backoff } = require("./feed-retries");

const QUIET_FAILURES = 2, NAMED_FAILURES = 20;
const LIMITS = { maxPaths: 2000, bulkFiles: 20, budget: 30000 }, UNLIMITED = { maxPaths: Number.MAX_SAFE_INTEGER, bulkFiles: 20 };
const FATAL = ["ENOENT", "EACCES", "ORBIT_GIT_DISPOSED"], FEED_BUSY_RETRY_MS = 2000, NAMES_WAIT_MS = 600000, NAMES_RETRY_MS = 10000;
const IDENTITY_BUSY = "ORBIT_NOTIFY_IDENTITY_BUSY", IDENTITY_CHANGED = "ORBIT_NOTIFY_IDENTITY_CHANGED", NAMES_UNREAD = "ORBIT_NOTIFY_NAMES_UNREAD";
const idle = actor => ({ state: "idle", reason: "", actor, at: 0, failures: 0, since: 0, freshUntil: 0, catchingUp: false });

function walk(graph, start, target = null) {
  if (target && start === target) return true;
  const seen = new Set(), stack = [start];
  while (stack.length) {
    const at = stack.pop();
    if (seen.has(at) || !graph.has(at)) continue;
    seen.add(at);
    for (const p of graph.get(at)) {
      if (target && p === target) return true;
      stack.push(p);
    }
  }
  return target ? false : seen;
}

class ActivityFeed {
  constructor(opts) {
    Object.assign(this, {
      sameIdentity: () => false, dropGit: () => {}, clock: Date.now, onStart: () => {},
      maintainers: async () => [], headSignature: headSigOf, placeOf: row => row.path, ...opts,
      status: idle(""), retryAt: 0, running: null, disposed: false, checked: "",
    });
    this.memory = this.fresh("");
  }
  fresh(actor) { return { actor, arrived: new Map(), done: new Set(), early: false, eventsTo: "", backfill: null, window: null, unnamed: 0, held: new Set(), retries: new FeedRetries(() => this.clock()) }; }
  held(actor, path) { return this.memory.actor === actor && this.memory.held.has(path); }
  hasHeld(actor) { return this.memory.actor === actor && (this.memory.early || this.memory.held.size > 0); }
  awaits(actor, { path = "", commentId = "" } = {}) {
    if (this.status.actor === actor && this.status.failures > 0 && this.status.failures <= QUIET_FAILURES) return true;
    if (this.memory.actor !== actor) return false;
    return commentId ? this.memory.retries.items().some(([, e]) => e.commentId === commentId) : this.memory.held.has(path);
  }
  postpone(key, error, item) {
    if (FATAL.includes(error?.code)) throw error;
    return this.memory.retries.postpone(key, error, item);
  }
  retryIn() { const ms = this.memory.retries.nextIn(); return ms === undefined ? {} : { retryIn: ms }; }
  heldPaths(actor) { return this.memory.actor === actor ? [...this.memory.held] : []; }
  modules() { return { ...require("../../orbit-collab-core/git-history"), ...require("../../orbit-core/collab/activity") }; }
  root() { return this.app.vault.adapter?.getBasePath?.() || ""; }
  healthy(actor) { return !this.disposed && this.status.state === "ok" && this.clock() >= this.status.freshUntil && this.status.actor === actor && Boolean(this.delivery.cursor(actor)); }
  allowed(p, api) { try { return Boolean(api.workspace?.allowedSource?.(p)) && !archivedPath(p, this.app); } catch { return false; } }
  relevant(p, api) { return typeof p === "string" && safePath(p) && !inStore(p) && this.allowed(p, api); }
  dispose() { this.disposed = true; }
  watch(onChange) {
    const root = this.root();
    if (!root || this.disposed) return () => {};
    try { return this.modules().watchHead({ root, onChange, app: this.app }); }
    catch (e) {
      this.status = { ...idle(this.status.actor), state: "unavailable", reason: e?.message || "Git activity is unavailable." };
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
    if (!force && headSig && headSig === this.lastHeadSig && cursorNow && cursorNow === this.lastHeadCursor && !this.hasHeld(actor) && !this.memory.retries.size && !this.memory.backfill && this.status.state === "ok") return {};
    let result = {};
    try {
      if (!root) throw new Error("Git activity needs a desktop vault folder.");
      const mods = this.modules(), git = await this.git(), checked = `${git.root}\0${git.gitPath}`;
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
            this.memory.backfill = { base: (await git.commitBefore(head, this.clock() - 30 * DAY)) || (await git.rootOf(head)) || head };
          }
          const { base } = this.memory.backfill;
          plan = base === head ? { action: "settle", head } : { action: "window", base, head, quiet: true };
        }
      } else {
        const planned = await mods.planBatch({ git, cursor: cursor.head });
        plan = planned.action === "analyze" ? { action: "window", base: planned.base, head: planned.head, quiet: false } : planned;
      }
      if (plan.action === "settle") {
        await this.ingest(actor, api, { cursor: { head: plan.head, at: this.clock() } });
        this.memory.backfill = null;
      } else if (plan.action === "rewritten") {
        this.memory = this.fresh(actor);
        const notice = { id: rowId(actor, "history-rewritten", cursor?.head || "", plan.head), kind: "notice", reason: "history-rewritten", base: cursor?.head || "", head: plan.head, at: this.clock() };
        await this.ingest(actor, api, { notices: [notice], cursor: { head: plan.head, at: this.clock() } });
      } else if (plan.action === "window") result = await this.window(actor, api, git, mods, plan, force);
      else if (plan.action !== "none") throw new Error(`Unknown activity plan: ${plan.action}`);
      if (plan.action !== "window") { this.memory.held = new Set(); this.memory.early = false; }
      const freshUntil = plan.action === "settle" || plan.action === "rewritten" ? this.clock() + 120000 : this.status.freshUntil || 0;
      this.status = { ...idle(actor), state: "ok", at: this.clock(), freshUntil, catchingUp: Boolean(result.more) };
      this.retryAt = 0;
      if (headSig && !result.more && !this.hasHeld(actor) && !this.memory.retries.size) { this.lastHeadSig = headSig; this.lastHeadCursor = this.delivery.cursor(actor) || ""; }
      else if (force || result.more) this.lastHeadSig = "";
    } catch (e) {
      this.lastHeadSig = "";
      await this.fail(actor, api, e);
      result = e?.code === IDENTITY_BUSY ? { retry: true } : { retryIn: this.retryAt - this.clock() };
    }
    return result;
  }
  async namesRead({ moves }, mem) {
    const isRead = typeof moves?.names !== "function" || await Promise.resolve(moves.current()).catch(() => false);
    mem.unnamed = isRead ? 0 : mem.unnamed || this.clock();
    if (!isRead && this.clock() - mem.unnamed < NAMES_WAIT_MS) throw Object.assign(new Error("Identity is still reading which page had which name; the cursor was kept."), { code: NAMES_UNREAD });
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
  async window(actor, api, git, { analyzeBatch, groupChanges, sameText }, { base, head, quiet }, force = false) {
    const mem = this.memory, started = this.clock();
    mem.window = await this.windowOf(git, base, head);
    const { commits, graph } = mem.window, index = new Map(commits.map((c, i) => [c.sha, i])), now = this.clock();
    for (const c of commits) if (!mem.arrived.has(c.sha)) mem.arrived.set(c.sha, now);
    if (mem.arrived.size > 50000) for (const sha of [...mem.arrived.keys()].slice(0, mem.arrived.size - 50000)) mem.arrived.delete(sha);
    await this.namesRead(api, mem);
    const relMap = new Map(), rel = p => (relMap.has(p) ? relMap.get(p) : relMap.set(p, this.relevant(p, api)).get(p));
    const recent = this.delivery.state.actors[actor]?.recent || [], legacy = quiet && this.legacyBefore?.(actor);
    const historical = row => legacy && row.at <= legacy;
    const read = row => !historical(row) && this.delivery.shared?.read?.(row) === true;
    const { units } = groupChanges(commits, {
      now, arrived: sha => mem.arrived.get(sha) || now, seeds: recent,
      bulk: c => (c.paths || []).filter(e => /\.md$/i.test(e.path) && rel(e.path)).length > 20,
      relevant: (p, prev) => rel(p) || Boolean(prev && rel(prev)),
    });
    const doneKey = u => `${u.key}\0${u.type === "bulk" ? u.commit.sha : `${u.paths[0]}\0${u.last}${u.early ? "\0early" : ""}`}`;
    const liveKeys = new Set(units.map(doneKey));
    for (const k of mem.done) if (!liveKeys.has(k)) mem.done.delete(k);
    mem.retries.keep((k, event) => event || liveKeys.has(k));
    const idOf = e => `${e.key}\0${e.sender}\0${e.paths[0]}`, remembered = new Map(recent.map(e => [idOf(e), e]));
    const thawed = new Set();
    const journal = {
      get: (k, id) => api.get(k, id), list: k => api.list(k),
      hidden: (k, id) => (typeof api.hidden === "function" ? api.hidden(k, id) : null),
      packedEvent: (id, k, b) => (typeof api.packedEvent === "function" ? api.packedEvent(id, k, b) : null),
      isCold: (k, id) => typeof api.isCold !== "function" || api.isCold(k, id) === true,
      thaw: async spec => {
        if (typeof api.thaw !== "function") return 0;
        const keys = Array.isArray(spec?.keys) ? spec.keys.filter(k => !thawed.has(k)) : null;
        if (keys && !keys.length) return 0;
        const count = await api.thaw(keys ? { ...spec, keys } : spec);
        for (const k of keys || []) thawed.add(k);
        return count;
      },
    };
    const maintainers = await this.maintainers().catch(() => []);
    const isAnnounced = (id, path, commit) => (this.delivery.state.actors[actor]?.inbox || [])
      .some(row => row.kind === "mention" && partsOf(row).includes(id) && this.placeOf(row, api) === this.placeOf({ path, at: started, head: commit }, api));
    const analyze = (from, to, extra) => analyzeBatch({
      git, actor, members: api.getMembers(), base: from, head: to, allowed: p => this.allowed(p, api),
      parseYaml: this.parseYaml, journal, locate: id => api.comments?.location?.(id) ?? null, maintainers,
      takenAt: (p, commit) => namesOfPage(api.moves, p, { commit, since: started })[0].took, isAnnounced, ...extra,
    });
    const analyzePage = async (from, page, scope) => {
      const to = page.last, last = commits[index.get(to)], names = page.names, was = await page.nameAt(from);
      let span;
      if (last?.parents?.length === 1 && last.parents[0] === from) span = [last];
      else if (graph.has(to) && (from === base || walk(graph, from, base))) {
        const through = walk(graph, to), before = walk(graph, from);
        span = commits.filter(c => through.has(c.sha) && !before.has(c.sha)
          && (c.paths || []).some(e => names.has(e.path) || names.has(e.oldPath)));
      } else span = await git.log(from, to, { details: true, paths: [...names] });
      const over = was ? { paths: [page.path], renamed: was === page.path ? null : { path: page.path, oldPath: was } } : { paths: [...page.written] };
      return { ...await analyze(from, to, { scope: { ...scope, ...over }, commits: was ? page.commitsUnder(was, span) : span, limits: UNLIMITED }), was };
    };
    if (mem.eventsTo !== head) {
      let from = base, since = commits;
      if (mem.eventsTo && mem.eventsTo !== base && graph.has(mem.eventsTo) && walk(graph, mem.eventsTo, base)) {
        const seen = walk(graph, mem.eventsTo);
        from = mem.eventsTo;
        since = commits.filter(c => !seen.has(c.sha));
      }
      await this.events(actor, api, git, analyze, from, head, quiet, since);
      mem.eventsTo = head;
    }
    await this.eventsAgain(actor, api, analyze, force);
    const lanesOf = u => (u.type === "change" ? u.paths.map(p => `${u.sender}\0${p}`) : []), stopped = new Set();
    mem.early = units.some(u => u.early && u.sender !== actor);
    const waiting = units.filter(u => (u.finished || u.early) && u.sender !== actor && !mem.done.has(doneKey(u)));
    const mayRead = u => {
      const wait = lanesOf(u).some(k => stopped.has(k)) || (!force && mem.retries.waits(doneKey(u)));
      if (wait) for (const k of lanesOf(u)) stopped.add(k);
      return !wait;
    };
    const holdPages = () => {
      mem.held = new Set(units.filter(u => u.sender !== actor && !mem.done.has(doneKey(u)) && ((u.type === "change" && !u.finished) || mem.retries.has(doneKey(u))))
        .flatMap(u => u.paths || (u.commit.paths || []).map(e => e.path)));
    };
    holdPages();
    let rows = [], notices = [], remove = [], pendingDone = [], next = 0, more = false, dirty = false;
    const pendingRemembered = new Map(), mustBeUnread = new Set(), replacements = [];
    const flush = async () => {
      if (!rows.length && !notices.length && !remove.length && !pendingRemembered.size) {
        for (const k of pendingDone) mem.done.add(k);
        pendingDone = []; dirty = false;
        return;
      }
      const merged = new Map(remembered);
      for (const [k, v] of pendingRemembered) { merged.delete(k); merged.set(k, v); }
      const batch = { rows, notices, remove, quiet, recent: [...merged.values()].slice(-RECENT), unread: [...mustBeUnread] };
      if ((await this.ingest(actor, api, batch)).status === "stale") return false;
      if (this.current(actor, api)) for (const { prior, change, head, ids } of replacements) {
        if (rows.some(row => row.mentionChange === change) && (prior ? read(prior) : this.readHead?.(actor, change, head))) {
          this.markAliases?.(actor, ids);
        }
      }
      replacements.length = 0;
      mustBeUnread.clear();
      for (const k of pendingDone) mem.done.add(k);
      for (const [k, v] of pendingRemembered) { remembered.delete(k); remembered.set(k, v); }
      rows = []; notices = []; remove = []; pendingDone = []; pendingRemembered.clear(); dirty = false;
    };
    const one = async (unit, pending) => {
      if (!unit.base) return null;
      if (unit.type === "bulk") {
        const part = await analyze(unit.base, unit.commit.sha, { scope: { events: false }, commits: [unit.commit], limits: UNLIMITED });
        return { addRows: part.rows, addNotices: part.notices, failed: part.failed || [], drop: null, gone: [] };
      }
      const page = new PageOverTime({ git, moves: api.moves, unit, isNamed: !mem.unnamed });
      const scope = { sender: unit.sender, key: unit.key, at: unit.at, events: false,
        mentionRead: id => read({ kind: "mention", id, path: unit.path, at: unit.at }) };
      const part = await analyzePage(unit.base, page, scope);
      if (unit.early) part.rows = part.rows.filter(r => r.kind === "mention" || r.kind === "assignment");
      const alone = { addRows: part.rows, addNotices: part.notices, failed: part.failed || [], drop: null, gone: [] };
      if (alone.failed.length) return alone;
      try { return await joined(unit, page, part, scope, pending); } catch (error) { return { ...alone, failed: [{ path: unit.path, error }] }; }
    };
    const resumedMentions = async (unit, page, part, scope, inbox) => {
      const other = [];
      const mentions = part.rows.filter(r => r.kind === "mention");
      if (!mentions.length) return other;
      const mentionChange = rowId(actor, "mentions", unit.paths[0], unit.sender, unit.key);
      const earlier = inbox.filter(r => r.mentionChange === mentionChange);
      let prior = earlier[0], fresh = mentions;
      const priorRead = prior && read(prior);
      const head = prior ? prior.head : unit.shas?.findLast(sha => sha !== unit.last && this.readHead?.(actor, mentionChange, sha));
      if (head) {
        const known = new Set(earlier.flatMap(partsOf));
        if (head === unit.last || mentions.every(r => partsOf(r).every(id => known.has(id)))) return other;
        const delta = await analyzePage(head, page, scope);
        if (delta.failed?.length) throw delta.failed[0].error;
        fresh = delta.rows.filter(r => r.kind === "mention" && !known.has(r.id));
        const added = new Set(fresh.flatMap(partsOf));
        const ids = mentions.flatMap(partsOf).filter(id => !known.has(id) && !added.has(id));
        if (ids.length) {
          replacements.push({ prior, change: mentionChange, head, ids });
          const mended = { ...mentions[0], id: ids[0], parts: ids, mentionChange };
          if (!prior) other.push(mended);
          else if (partsOf(prior).length + ids.length <= MAX_PARTS) {
            prior = combined(prior, mended);
            other.push(prior);
          }
        }
      }
      for (const row of fresh) {
        const next = { ...row, mentionChange };
        if (prior && !priorRead && partsOf(prior).length + partsOf(next).length <= MAX_PARTS) {
          if (!historical(earlier[0])) mustBeUnread.add(earlier[0]);
          if (other.at(-1) === prior) other.pop();
          other.push(combined(prior, next));
        } else other.push(next);
      }
      return other;
    };
    const joined = async (unit, page, part, scope, pending) => {
      const inbox = this.delivery.state.actors[actor]?.inbox || [];
      const other = part.rows.filter(r => r.kind !== "edit" && r.kind !== "mention");
      other.push(...await resumedMentions(unit, page, part, scope, inbox));
      if (unit.early) return { addRows: other, addNotices: part.notices, failed: [], drop: null, gone: [] };
      const editId = (path, key) => rowId(actor, "edit", path, unit.sender, key);
      const ids = unit.paths.map(p => editId(p, unit.key));
      const previous = inbox.find(r => r.kind === "edit" && partsOf(r).some(id => ids.includes(id)));
      const change = ids.find(id => previous?.editHeads?.[id]) || ids[0];
      const prevHead = previous?.editHeads?.[change] || previous?.head;
      if (previous && (prevHead === unit.last || (unit.at <= previous.at && await page.isUnchangedSince(prevHead, sameText)))) {
        return { addRows: other, addNotices: part.notices, failed: [], drop: null, gone: [] };
      }
      const marked = sha => sha && this.readHead?.(actor, change, sha), previousRead = previous && read(previous);
      const boundary = unit.shas?.findLast(marked)
        || (previousRead ? prevHead : marked(previous?.base) ? previous.base : "");
      const after = boundary && boundary !== unit.last ? boundary : "";
      const key = after ? `${unit.key}:${after}` : unit.key;
      const own = unit.paths.map(p => editId(p, key));
      const isSamePage = row => (mem.unnamed ? row.id === previous?.id : this.placeOf(row, api) === this.placeOf({ path: unit.path, at: unit.at, head: unit.last }, api));
      let ep = this.episode(actor, unit, pending, read, own, page.names, isSamePage);
      if (ep) page.include(ep.path, ep.change.path);
      const extraNotices = [];
      const compared = async from => {
        const net = await analyzePage(from, page, { ...scope, key });
        if (net.failed?.length) throw net.failed[0].error;
        extraNotices.push(...net.notices);
        return net;
      };
      const editOf = ({ rows: found }) => found.filter(r => r.kind === "edit" && (r.path === unit.path || !r.line)).slice(0, 1);
      const since = ep?.change.base || after || unit.base, net = ep || after ? await compared(since) : part;
      let found = editOf(net);
      const undone = !found.length && await page.isUnchangedSince(since, sameText);
      if (ep && !found.length && !undone) {
        found = editOf(after ? await compared(after) : part);
        if (!net.was) ep = null;
      }
      const edits = found.map(r => {
        const next = { ...r, editHeads: { [change]: unit.last }, ...(change !== r.id ? { parts: [change] } : {}) };
        return ep ? combined(ep, next) : next;
      });
      if (ep && !historical(ep)) mustBeUnread.add(ep);
      if (previous && !historical(previous) && !previousRead) mustBeUnread.add(previous);
      const kept = new Set(edits.map(r => r.id));
      const gone = edits.length || undone ? [...own, ...(ep ? [ep.id] : [])].filter(id => !kept.has(id)) : [];
      return { addRows: [...other, ...edits], addNotices: [...extraNotices, ...part.notices], failed: [], drop: new Set([...gone, ...kept]), gone };
    };
    const unread = (u, p) => ({ id: rowId(actor, "notice", "git-failed", p || "", u.key), kind: "notice", reason: "git-failed", ...(p ? { path: p } : {}), at: u.at || this.clock() });
    while (next < waiting.length) {
      if (this.disposed || !this.current(actor, api)) throw this.identityError(actor, api);
      if (this.clock() - started > 15000) { more = true; break; }
      const slice = [], busy = new Set();
      while (next < waiting.length && slice.length < 4) {
        const unit = waiting[next], keys = lanesOf(unit);
        if (slice.length && keys.some(k => busy.has(k))) break;
        if (!mayRead(unit)) { next++; continue; }
        for (const k of keys) busy.add(k);
        slice.push(unit);
        next++;
      }
      const snapshot = [...rows], outcomes = await Promise.allSettled(slice.map(u => one(u, snapshot)));
      for (let i = 0; i < outcomes.length; i++) {
        const u = slice[i], out = outcomes[i], failed = out.status === "rejected" ? [{ path: u.path, error: out.reason }] : out.value?.failed || [];
        if (failed.length && this.postpone(doneKey(u), failed[0].error)) { for (const k of lanesOf(u)) stopped.add(k); continue; }
        mem.retries.drop(doneKey(u));
        if (out.value) {
          const { addRows, addNotices, drop, gone } = out.value;
          if (drop?.size) rows = rows.filter(r => !drop.has(r.id));
          rows.push(...addRows); notices.push(...addNotices); remove.push(...gone);
        }
        notices.push(...failed.slice(0, NAMED_FAILURES).map(f => unread(u, f.path)));
        pendingDone.push(doneKey(u));
        if (u.type === "change" && u.base && u.finished) {
          const k = idOf(u);
          pendingRemembered.delete(k);
          pendingRemembered.set(k, { key: u.key, sender: u.sender, paths: u.paths.slice(0, 8), base: u.base, at: u.at, firstAt: u.firstAt || u.at, session: u.session || "" });
        }
        dirty = true;
      }
      if (rows.length + notices.length >= 40 && await flush() === false) return { more: true };
    }
    if (await flush() === false) return { more: true };
    holdPages();
    if (quiet && (more || mem.retries.size)) return { more, ...this.retryIn() };
    const events = mem.retries.items().map(([, e]) => commits.find(c => (c.paths || []).some(p => p.path === e.path))?.sha || "");
    const open = [...units.filter(u => u.sender !== actor && (u.early || !mem.done.has(doneKey(u)))).map(u => (u.type === "bulk" ? u.commit.sha : u.first)), ...events];
    const settled = events.includes("") ? null : this.settle(mem.window, open), cursor = this.delivery.cursor(actor);
    if (settled && settled !== cursor?.head && (settled !== base || !cursor)) await this.ingest(actor, api, { cursor: { head: settled, at: this.clock() } });
    else if (!settled && !cursor) await this.ingest(actor, api, { cursor: { head: base, at: this.clock() } });
    if (quiet) mem.backfill = null;
    return { more, ...this.retryIn() };
  }
  episode(actor, unit, pending, isRead, own, names, isSamePage) {
    if (!unit.sender || unit.sender.startsWith("email:")) return null;
    const listed = new Set(pending.map(r => r.id));
    const inbox = [...pending, ...(this.delivery.state.actors[actor]?.inbox || []).filter(r => !listed.has(r.id))];
    const first = unit.firstAt || unit.at;
    return inbox.filter(r => r.kind === "edit" && r.sender === unit.sender && (names.has(r.path) || names.has(r.change?.path)) && r.change?.base
      && partsOf(r).length < MAX_PARTS && !own.includes(r.id) && r.at <= unit.at && first - r.at < DAY && !isRead(r) && isSamePage(r)).sort((a, b) => b.at - a.at)[0] || null;
  }
  settle({ base, head, graph }, open) {
    if (!open.length) return head;
    const firsts = new Set(open), onPath = new Set(), held = new Set(), chain = [], seen = new Set();
    for (const sha of [...graph.keys()].reverse()) {
      const parents = graph.get(sha);
      if (parents.some(p => p === base || onPath.has(p))) onPath.add(sha);
      if (firsts.has(sha) || parents.some(p => held.has(p))) held.add(sha);
    }
    let cur = head;
    while (cur && cur !== base && onPath.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      chain.push(cur);
      cur = graph.get(cur).find(p => p === base || onPath.has(p));
    }
    if (cur !== base) return null;
    let found = null;
    for (const sha of chain.reverse()) { if (held.has(sha)) break; found = sha; }
    return found;
  }
  eventNotice(actor, { path, eventId, commentId }) {
    return { id: rowId(actor, "notice", "git-failed", path, eventId), kind: "notice", reason: "git-failed", path, ...(commentId ? { commentId } : {}), at: this.clock() };
  }
  async events(actor, api, git, analyze, from, head, quiet, commits) {
    const batch = (a, b, limits, given) => analyze(a, b, { scope: { pages: false }, limits, ...(given ? { commits: given } : {}) });
    const take = (part, a, b) => {
      const notices = [...(part.notices || [])];
      for (const { path, eventId, commentId, error } of part.failed || []) {
        const event = { path, eventId, commentId, from: a, to: b, quiet };
        if (!this.postpone(`event\0${path}`, error, event)) notices.push(this.eventNotice(actor, event));
      }
      return this.ingest(actor, api, { rows: part.rows, notices, quiet });
    };
    const whole = await batch(from, head, LIMITS, commits);
    if (!whole.tooLarge) return take(whole, from, head);
    let start = from, rest = [...whole.tooLarge.commits];
    while (start !== head) {
      let budget = 200, part, to;
      for (;;) {
        to = await this.splitPoint(git, start, rest, budget, head);
        part = await batch(start, to, budget === 1 ? UNLIMITED : LIMITS);
        if (!part.tooLarge) break;
        if (budget === 1) throw new Error("A commit is too large to analyze.");
        budget = Math.max(1, Math.floor(budget / 2));
      }
      await take(part, start, to);
      const at = rest.indexOf(to);
      rest = at < 0 ? [] : rest.slice(at + 1);
      start = to;
    }
  }
  async eventsAgain(actor, api, analyze, force) {
    const { retries } = this.memory;
    for (const [key, e] of retries.items()) {
      if (!force && retries.waits(key)) continue;
      let part, error;
      try { part = await analyze(e.from, e.to, { scope: { pages: false, eventPaths: [e.path] }, limits: UNLIMITED, final: retries.last(key) }); error = part.failed?.[0]?.error; }
      catch (err) { error = err; }
      if (error && this.postpone(key, error, e)) continue;
      const rows = part?.rows || [], notices = [...(part?.notices || [])];
      if (error && !rows.length) notices.push(this.eventNotice(actor, e));
      await this.ingest(actor, api, { rows, notices, quiet: e.quiet });
      retries.drop(key);
    }
  }
  async splitPoint(git, from, rest, budget, head) {
    if (rest.length <= budget) return head;
    for (let i = budget - 1; i < rest.length; i++) if (await git.isAncestor(from, rest[i])) return rest[i];
    return head;
  }
  async ingest(actor, api, batch) {
    if (this.disposed || !this.current(actor, api)) throw this.identityError(actor, api);
    const res = await this.delivery.ingest(actor, { rows: [], notices: [], ...batch }, api);
    if (res.status === "unavailable") throw this.identityError(actor, api, res.transient === true);
    return res;
  }
  identityError(actor, api, transient = false) {
    let same = false;
    try { same = !this.disposed && (transient || this.sameIdentity(actor, api) === true); } catch {}
    const msg = same
      ? "Identity reported diagnostics during Git analysis; the cursor was kept."
      : "Identity changed during Git analysis; the cursor was kept.";
    return Object.assign(new Error(msg), { code: same ? IDENTITY_BUSY : IDENTITY_CHANGED });
  }
  async fail(actor, api, error) {
    if (error?.code === IDENTITY_BUSY) { this.retryAt = this.clock() + FEED_BUSY_RETRY_MS; return; }
    if (error?.code === NAMES_UNREAD) { this.retryAt = this.clock() + NAMES_RETRY_MS; return; }
    this.checked = "";
    if (error?.code === "ENOENT") this.dropGit();
    const now = this.clock(), failures = this.status.failures + 1, since = this.status.since || now;
    this.status = { state: "unavailable", reason: String(error?.message || "Git activity failed.").slice(0, 300), actor, at: now, failures, since, freshUntil: this.status.freshUntil || 0, catchingUp: false };
    this.memory.held = new Set();
    this.memory.early = false;
    this.retryAt = now + backoff(failures);
    if (failures !== 3 || this.disposed) return;
    try { await this.delivery.ingest(actor, { notices: [{ id: rowId(actor, "feed-unavailable", since), kind: "notice", reason: "feed-unavailable", at: now }] }, api); } catch {}
  }
}

module.exports = { ActivityFeed, FEED_BUSY_RETRY_MS, IDENTITY_BUSY };
