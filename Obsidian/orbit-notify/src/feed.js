"use strict";
// Git activity feed host. The Git reader and the classifier load lazily: if either fails, the feed reports
// "unavailable" while reminders keep their banners. Git is read, never written.
//
// Every device of a reader derives the same rows (feed 2): commits are grouped into editing changes per note
// (activity.groupChanges, from Orbit Sync's session trailers or author and time), and each finished change is analyzed
// as one net diff with IDs and times taken from its commits, never from when this device pulled. Changes that are still
// being edited are held: they are neither shown nor announced until they end. Journal events (comments, decisions) keep
// their event IDs and are analyzed as they arrive. The cursor is the newest commit before which every change has ended
// and been analyzed; a device without one (a new device, or the first run of feed 2) backfills the last 30 days quietly.
//
// Edit rows (Orbit Collab 0.0.6): one row per page and editor while the reader has not read it. A later change by the same
// editor joins that row's episode: it is analyzed as one net diff from the episode's base (the version before the
// editor's first change) to the newest commit and updates the row in place (same ID: no second banner). When that net
// diff is empty, because the editor restored the text, the row leaves the inbox. A read row ends its episode; the next
// change starts a new row.
const { archivedPath, within, safePath } = require("../../orbit-collab-core/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { rowId, FEED } = require("../../orbit-collab-core/notifications");
const BACKOFF = [5000, 30000, 120000, 300000], PART = 200, GRACE = 120000, DAY = 86400000, BACKFILL_DAYS = 30;
// A batch over 2,000 paths or 30 seconds is split; a single commit is analyzed whatever its size.
const LIMITS = { maxPaths: 2000, bulkFiles: 20, budget: 30000 }, UNLIMITED = { maxPaths: Number.MAX_SAFE_INTEGER, bulkFiles: 20 };
// One run analyzes changes for at most RUN_BUDGET, then yields (the plugin runs again shortly), POOL changes at a time.
// A commit that changes more than BULK pages is a unit of its own (one bulk summary instead of its edit rows).
const RUN_BUDGET = 15000, POOL = 4, BULK = 20, INGEST_EVERY = 40, ARRIVALS = 50000;
// Analyzed changes are remembered (data.json `recent`) for RECENT_MS by commit time, at most RECENT_MAX: later commits that
// belong to one of them join it and update its row in place.
const RECENT_MS = 6 * 3600000, RECENT_MAX = 300;
// An unread edit row takes later changes of its page and editor for at most a day (the inbox's unread fold).
const EPISODE_MS = DAY;
const FATAL = ["ENOENT", "EACCES", "ORBIT_GIT_DISPOSED"];
const idle = actor => ({ state: "idle", reason: "", actor, at: 0, failures: 0, since: 0, freshUntil: 0, catchingUp: false });
class ActivityFeed {
  // onStart(actor) runs once when a reader's feed starts from scratch (a new device or a rebuild), before its backfill.
  // maintainers() lists the team's maintainers, who may always send a page's mentions again (activity.js mayResend).
  constructor({ app, delivery, current, parseYaml, clock = Date.now, onStart = () => {}, maintainers = async () => [] }) {
    Object.assign(this, { app, delivery, current, parseYaml, clock, onStart, maintainers });
    this.status = idle(""); this.retryAt = 0; this.running = null; this.disposed = false; this.checked = "";
    this.memory = this.fresh("");
  }
  // Per reader and session: when each commit first arrived here, the changes already analyzed, how far journal events
  // were read, the backfill in progress and the last window's commits.
  fresh(actor) { return { actor, arrived: new Map(), done: new Set(), eventsTo: "", backfill: null, window: null, held: new Set() }; }
  // Pages with a change by another member that is still being edited (held): their mention reminders stay quiet, and the
  // feed's row announces the finished change.
  held(actor, path) { return this.memory.actor === actor && this.memory.held.has(path); }
  modules() { return { ...require("../../orbit-collab-core/git-history"), ...require("../../orbit-collab-core/activity") }; }
  root() { return this.app.vault.adapter?.getBasePath?.() || ""; }
  // Healthy means Git answered, a cursor exists and the last run succeeded; only then do mention reminders stay quiet.
  // A run that only (re)set the cursor analyzed nothing, so for a short grace period it cannot vouch for reminders
  // that Identity lists for the commits it skipped.
  healthy(actor) {
    return !this.disposed && this.status.state === "ok" && this.clock() >= this.status.freshUntil && this.status.actor === actor && Boolean(this.delivery.cursor(actor));
  }
  watch(onChange) {
    const root = this.root();
    if (!root || this.disposed) return () => {};
    try { return this.modules().watchHead({ root, onChange }); }
    catch (error) { this.status = { ...idle(this.status.actor), state: "unavailable", reason: error?.message || "Git activity is unavailable." }; return () => {}; }
  }
  // Resolves to { more: true } while a backfill or a long catch-up still has changes to analyze.
  run(actor, api, options = {}) {
    if (!this.running) this.running = this.once(actor, api, options).finally(() => { this.running = null; });
    return this.running;
  }
  allowed(path, api) { try { return Boolean(api.workspace?.allowedSource?.(path)) && !archivedPath(path, this.app); } catch { return false; } }
  // Paths that can carry document activity: visible, in scope, outside the Orbit store.
  relevant(path, api) { return typeof path === "string" && safePath(path) && !inStore(path) && this.allowed(path, api); }
  async once(actor, api, { force = false } = {}) {
    if (this.disposed) return {};
    if (this.status.actor !== actor) { this.status = idle(actor); this.retryAt = 0; }
    if (this.memory.actor !== actor) this.memory = this.fresh(actor);
    if (!force && this.clock() < this.retryAt) return {};
    let git, result = {};
    try {
      const root = this.root();
      if (!root) throw new Error("Git activity needs a desktop vault folder.");
      const modules = this.modules(), { GitHistory, gitBinary, planBatch } = modules;
      const gitPath = await gitBinary(this.app), checked = `${root}\0${gitPath}`;
      git = this.remembering(new GitHistory({ root, gitPath }), checked);
      // The repository check runs once per root and Git binary; any failure repeats it.
      if (this.checked !== checked) { if (!(await git.available())) throw new Error("The vault is not a Git repository with commits."); this.checked = checked; }
      // A reader whose rows predate feed 2 starts again from an empty inbox (its receipts stay, so unchanged IDs stay silent).
      const bucket = this.delivery.state.actors[actor];
      if (bucket && bucket.feed < FEED) {
        await this.ingest(actor, api, { reset: true, cursor: null, feed: FEED, quiet: true });
        this.memory = this.fresh(actor);
      }
      const cursor = this.delivery.cursor(actor);
      let plan;
      if (!cursor) {
        // Backfill: the last 30 days by commit time, quietly. It may take several runs; the cursor is set at its end.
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
      // A reset cursor (rewritten history, or a backfill with no history to read) analyzed nothing, so mention reminders
      // keep their banners for a while. A backfill that analyzed its window vouches for them at once.
      const settled = plan.action === "settle" || plan.action === "rewritten";
      const freshUntil = settled ? this.clock() + GRACE : this.status.freshUntil || 0;
      this.status = { ...idle(actor), state: "ok", at: this.clock(), freshUntil, catchingUp: Boolean(result.more) }; this.retryAt = 0;
    } catch (error) { await this.fail(actor, api, error); result = {}; }
    finally { try { git?.dispose(); } catch { /* Already closed. */ } }
    return result;
  }
  // Whether one commit is an ancestor of another, and their merge base, never change for the same two commits. Every
  // refresh plans its batch again and reads the same few, so the answers are kept per vault and Git binary (at most 512);
  // anything else, a missing commit included, always asks Git.
  remembering(git, checked) {
    if (this.facts?.checked !== checked) this.facts = { checked, answers: new Map() };
    const answers = this.facts.answers, full = value => typeof value === "string" && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(value);
    for (const name of ["isAncestor", "mergeBase"]) {
      const ask = git[name].bind(git);
      git[name] = async (a, b) => {
        if (!full(a) || !full(b)) return ask(a, b);
        const key = `${name}\0${a}\0${b}`;
        if (answers.has(key)) return answers.get(key);
        const answer = await ask(a, b);
        if (answers.size >= 512) answers.clear();
        answers.set(key, answer);
        return answer;
      };
    }
    return git;
  }
  // One window base..head: journal events first, then every finished change that is not analyzed yet, then the cursor.
  async window(actor, api, git, { analyzeBatch, groupChanges, sameText }, { base, head, quiet }) {
    const memory = this.memory, started = this.clock();
    if (memory.window?.base !== base || memory.window?.head !== head) memory.window = { base, head, commits: await git.log(base, head, { details: true }) };
    const commits = memory.window.commits, index = new Map(commits.map((commit, at) => [commit.sha, at])), now = this.clock();
    for (const commit of commits) if (!memory.arrived.has(commit.sha)) memory.arrived.set(commit.sha, now);
    if (memory.arrived.size > ARRIVALS) for (const sha of [...memory.arrived.keys()].slice(0, memory.arrived.size - ARRIVALS)) memory.arrived.delete(sha);
    // Every commit of the window is grouped again on each run, and the same paths recur across commits: one answer per
    // path for this run.
    const relevance = new Map(), relevant = path => { if (!relevance.has(path)) relevance.set(path, this.relevant(path, api)); return relevance.get(path); };
    const pages = commit => (commit.paths || []).filter(entry => /\.md$/i.test(entry.path) && relevant(entry.path)).length;
    const recent = (this.delivery.state.actors[actor]?.recent || []).filter(entry => now - entry.at < RECENT_MS);
    const { units } = groupChanges(commits, { now, arrived: sha => memory.arrived.get(sha) || now, bulk: commit => pages(commit) > BULK, seeds: recent,
      relevant: (path, previous) => relevant(path) || Boolean(previous && relevant(previous)) });
    // The memory after this window: every change analyzed here replaces its entry. One commit without a trailer that
    // touches several notes makes one change per note under the same key, so entries are told apart by author and note.
    const identity = entry => `${entry.key}\0${entry.sender}\0${entry.paths[0]}`;
    const remembered = new Map(recent.map(entry => [identity(entry), entry]));
    const remember = unit => {
      if (unit.type !== "change" || !unit.base) return;
      remembered.delete(identity(unit));
      remembered.set(identity(unit), { key: unit.key, sender: unit.sender, paths: unit.paths.slice(0, 8), base: unit.base, at: unit.at, firstAt: unit.firstAt || unit.at, session: unit.session || "" });
    };
    const memoryList = () => [...remembered.values()].filter(entry => now - entry.at < RECENT_MS).slice(-RECENT_MAX);
    const journal = { get: (kind, id) => api.get(kind, id), list: kind => api.list(kind), hidden: (kind, id) => (typeof api.hidden === "function" ? api.hidden(kind, id) : null),
      // packedEvent skips events written back from a history pack; thaw loads the packed records new events refer to.
      packedEvent: (id, key, batch) => (typeof api.packedEvent === "function" ? api.packedEvent(id, key, batch) : null), thaw: spec => (typeof api.thaw === "function" ? api.thaw(spec) : 0) };
    const maintainers = await this.maintainers().catch(() => []);
    const analyze = (from, to, extra) => analyzeBatch({ git, actor, members: api.getMembers(), base: from, head: to, allowed: path => this.allowed(path, api), parseYaml: this.parseYaml,
      journal, locate: id => api.comments?.location?.(id) ?? null, maintainers, ...extra });
    // Journal events (comments, decisions) as they arrive, from where the last run stopped.
    if (memory.eventsTo !== head) {
      let from = base;
      if (memory.eventsTo && memory.eventsTo !== base && await git.isAncestor(base, memory.eventsTo) && await git.isAncestor(memory.eventsTo, head)) from = memory.eventsTo;
      await this.events(actor, api, git, analyze, from, head, quiet);
      memory.eventsTo = head;
    }
    // Finished changes by other members, oldest first; this reader's own changes need no analysis.
    const doneKey = unit => `${unit.key}\0${unit.type === "bulk" ? unit.commit.sha : `${unit.paths[0]}\0${unit.last}`}`;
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
      // The commits between the change's first and last that touch its note, other members' included (blame tells them apart).
      const from = index.get(unit.first) ?? 0, to = index.get(unit.last) ?? commits.length - 1, names = new Set(unit.paths);
      const span = commits.slice(from, to + 1).filter(commit => (commit.paths || []).some(entry => names.has(entry.path) || names.has(entry.oldPath)));
      const part = await analyze(unit.base, unit.last, { scope: { paths: unit.paths, sender: unit.sender, key: unit.key, at: unit.at, events: false }, commits: span, limits: UNLIMITED });
      const episode = this.episode(actor, unit, rows);
      let edits = part.rows.filter(row => row.kind === "edit");
      if (episode) {
        // The episode's net diff, from the version before the editor's first change: every commit since then counts, so
        // Git reads the whole range (blame still tells other members' lines apart).
        const names = [...new Set([...unit.paths, episode.path, episode.change.path])];
        const net = await analyze(episode.change.base, unit.last, { scope: { paths: names, sender: unit.sender, key: unit.key, at: unit.at, events: false }, limits: UNLIMITED });
        edits = net.rows.filter(row => row.kind === "edit").slice(0, 1).map(row => ({ ...row, id: episode.id }));
        notices.push(...net.notices);
      }
      // A change that joined an episode drops the row it made on its own before (it grew into the episode's row). When the
      // analysis finds no edit row, the row goes only if the editor's change is really undone: the page at the episode's
      // base says the same as at the newest commit. Otherwise (a deletion while the reader also edited the page, a change
      // that does not touch the reader's lines) the existing row stays as it is. Rows of this run that are not ingested
      // yet are replaced or dropped here too.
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
      if (this.disposed || !this.current(actor, api)) throw new Error("Identity changed during Git analysis; the cursor was kept.");
      if (this.clock() - started > RUN_BUDGET) { more = true; break; }
      // Changes of one page and editor run one after the other, so a later one finds the row of the earlier one (its episode).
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
    // The cursor moves to the newest commit of the parent chain that no unanalyzed change reaches back past.
    const open = units.filter(unit => unit.sender !== actor && !memory.done.has(doneKey(unit))).map(unit => (unit.type === "bulk" ? unit.commit.sha : unit.first));
    const settled = await this.settle(git, base, head, open, index), cursor = this.delivery.cursor(actor);
    if (settled && settled !== cursor?.head && (settled !== base || !cursor)) await this.ingest(actor, api, { cursor: { head: settled, at: this.clock() } });
    // Nothing settled yet (a change right after the backfill's start is still open): the backfill's start is the cursor.
    else if (!settled && !cursor) await this.ingest(actor, api, { cursor: { head: base, at: this.clock() } });
    if (quiet) memory.backfill = null;
    return { more };
  }
  // Whether the note reads the same at base and head (sameText): its first name found at each commit. A missing version
  // (created, deleted) or an unreadable one is never "the same".
  async restored(git, sameText, base, head, names) {
    if (!base || !head || typeof sameText !== "function") return false;
    const list = [...new Set(names.filter(Boolean))], specs = list.flatMap(path => [`${base}:${path}`, `${head}:${path}`]);
    let blobs;
    try { blobs = await git.blobs(specs); } catch (error) { if (FATAL.includes(error?.code)) throw error; return false; }
    const first = commit => list.map(path => blobs.get(`${commit}:${path}`)).find(blob => typeof blob?.text === "string")?.text;
    return sameText(first(base), first(head));
  }
  // The unread edit row of the change's page and editor that the change joins, or null: same sender (a login), one of the
  // change's paths, a base to diff from, not the change's own row, at most EPISODE_MS older than the change, and unread on
  // every device of the account (the read marks). Read timing can differ between devices for a moment; once the marks
  // arrive every device agrees again for later changes.
  episode(actor, unit, pending = []) {
    if (!unit.sender || unit.sender.startsWith("email:")) return null;
    const bucket = this.delivery.state.actors[actor];
    // Rows of this run that are not ingested yet count first (they are unread).
    const listed = new Set(pending.map(row => row.id)), inbox = [...pending, ...(bucket?.inbox || []).filter(row => !listed.has(row.id))];
    const names = new Set(unit.paths), own = new Set(unit.paths.map(path => rowId(actor, "edit", path, unit.sender, unit.key)));
    const read = row => { if (listed.has(row.id)) return false; try { return Boolean(this.delivery.shared?.read?.(row)); } catch { return row.read === true; } };
    const first = unit.firstAt || unit.at;
    const found = inbox.filter(row => row.kind === "edit" && row.sender === unit.sender && (names.has(row.path) || names.has(row.change?.path)) && row.change?.base
      && !own.has(row.id) && row.at <= unit.at && first - row.at < EPISODE_MS && !read(row)).sort((a, b) => b.at - a.at)[0];
    return found || null;
  }
  // The newest commit of the chain base -> head that has none of the open changes' first commits among its ancestors
  // (that only grows towards base, so a binary search finds it); head when nothing is open, null when none qualifies.
  async settle(git, base, head, open, index) {
    if (!open.length) return head;
    const chain = await git.ancestry(base, head);
    if (!chain.length) return null;
    // The earliest open commits decide; a few suffice, since later changes mostly descend from them.
    const firsts = [...new Set(open)].sort((a, b) => (index.get(a) ?? 0) - (index.get(b) ?? 0)).slice(0, 8);
    const clear = async sha => { for (const first of firsts) if (first === sha || await git.isAncestor(first, sha)) return false; return true; };
    let low = 0, high = chain.length - 1, found = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (await clear(chain[middle])) { found = middle; low = middle + 1; } else high = middle - 1;
    }
    return found >= 0 ? chain[found] : null;
  }
  // Journal events of from..head, split at commits of the ancestry chain when the batch is too large. Each part ingests
  // on its own; the cursor is not touched here (stable event row IDs make a repeat silent).
  async events(actor, api, git, analyze, from, head, quiet) {
    const batch = (a, b, limits) => analyze(a, b, { scope: { pages: false }, limits });
    const whole = await batch(from, head, LIMITS);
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
    if (this.disposed || !this.current(actor, api)) throw new Error("Identity changed during Git analysis; the cursor was kept.");
    const result = await this.delivery.ingest(actor, { rows: [], notices: [], ...batch }, api);
    if (result.status === "unavailable") throw new Error("Identity changed during Git analysis; the cursor was kept.");
  }
  // The cursor stays and the feed never rebaselines silently: it retries with backoff, and the third failure in a
  // row adds one visible inbox notice.
  async fail(actor, api, error) {
    this.checked = "";
    const now = this.clock(), failures = this.status.failures + 1, since = this.status.since || now;
    this.status = { state: "unavailable", reason: String(error?.message || "Git activity failed.").slice(0, 300), actor, at: now, failures, since, freshUntil: this.status.freshUntil || 0, catchingUp: false };
    // A failed run vouches for nothing: no page counts as held until the feed answers again.
    this.memory.held = new Set();
    this.retryAt = now + BACKOFF[Math.min(failures, BACKOFF.length) - 1];
    if (failures !== 3 || this.disposed) return;
    try { await this.delivery.ingest(actor, { notices: [{ id: rowId(actor, "feed-unavailable", since), kind: "notice", reason: "feed-unavailable", at: now }] }, api); }
    catch { /* The status line still shows the failure. */ }
  }
  dispose() { this.disposed = true; }
}
module.exports = { ActivityFeed };
