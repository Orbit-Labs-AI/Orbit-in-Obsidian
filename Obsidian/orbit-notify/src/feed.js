"use strict";
// Git activity feed host. The Git reader and the classifier load lazily: if either fails, the feed reports
// "unavailable" while reminders keep their banners. Git is read, never written.
const { archivedPath } = require("../../orbit-collab-core/markdown");
const { rowId } = require("../../orbit-collab-core/notifications");
const BACKOFF = [5000, 30000, 120000, 300000], PART = 200, GRACE = 120000;
// A batch over 2,000 paths or 30 seconds is split; a single commit is analyzed whatever its size.
const LIMITS = { maxPaths: 2000, bulkFiles: 20, budget: 30000 }, UNLIMITED = { maxPaths: Number.MAX_SAFE_INTEGER, bulkFiles: 20 };
const idle = actor => ({ state: "idle", reason: "", actor, at: 0, failures: 0, since: 0, freshUntil: 0 });
class ActivityFeed {
  constructor({ app, delivery, current, parseYaml, clock = Date.now }) {
    Object.assign(this, { app, delivery, current, parseYaml, clock });
    this.status = idle(""); this.retryAt = 0; this.running = null; this.disposed = false; this.checked = "";
  }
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
  run(actor, api, options = {}) {
    if (!this.running) this.running = this.once(actor, api, options).finally(() => { this.running = null; });
    return this.running;
  }
  allowed(path, api) { try { return Boolean(api.workspace?.allowedSource?.(path)) && !archivedPath(path, this.app); } catch { return false; } }
  async once(actor, api, { force = false } = {}) {
    if (this.disposed) return;
    if (this.status.actor !== actor) { this.status = idle(actor); this.retryAt = 0; }
    if (!force && this.clock() < this.retryAt) return;
    let git;
    try {
      const root = this.root();
      if (!root) throw new Error("Git activity needs a desktop vault folder.");
      const { GitHistory, gitBinary, planBatch, analyzeBatch } = this.modules();
      const gitPath = await gitBinary(this.app), checked = `${root}\0${gitPath}`;
      git = new GitHistory({ root, gitPath });
      // The repository check runs once per root and Git binary; any failure repeats it.
      if (this.checked !== checked) { if (!(await git.available())) throw new Error("The vault is not a Git repository with commits."); this.checked = checked; }
      const cursor = this.delivery.cursor(actor), plan = await planBatch({ git, cursor: cursor?.head || null });
      if (plan.action === "baseline") await this.ingest(actor, api, { cursor: { head: plan.head, at: this.clock() } });
      else if (plan.action === "rewritten") {
        await this.ingest(actor, api, { notices: [{ id: rowId(actor, "history-rewritten", cursor?.head || "", plan.head), kind: "notice", reason: "history-rewritten", base: cursor?.head || "", head: plan.head, at: this.clock() }],
          cursor: { head: plan.head, at: this.clock() } });
      } else if (plan.action === "analyze") await this.analyze(actor, api, git, analyzeBatch, plan.base, plan.head);
      else if (plan.action !== "none") throw new Error(`Unknown activity plan: ${plan.action}`);
      const freshUntil = ["baseline", "rewritten"].includes(plan.action) ? this.clock() + GRACE : this.status.freshUntil || 0;
      this.status = { ...idle(actor), state: "ok", at: this.clock(), freshUntil }; this.retryAt = 0;
    } catch (error) { await this.fail(actor, api, error); }
    finally { try { git?.dispose(); } catch { /* Already closed. */ } }
  }
  async analyze(actor, api, git, analyzeBatch, base, head) {
    const batch = (from, to, limits) => analyzeBatch({ git, actor, members: api.getMembers(), base: from, head: to, allowed: path => this.allowed(path, api), parseYaml: this.parseYaml,
      // packedEvent skips events written back from a history pack; thaw loads the packed records new events refer to.
      journal: { get: (kind, id) => api.get(kind, id), list: kind => api.list(kind), hidden: (kind, id) => (typeof api.hidden === "function" ? api.hidden(kind, id) : null),
        packedEvent: (id, key, batch) => (typeof api.packedEvent === "function" ? api.packedEvent(id, key, batch) : null), thaw: spec => (typeof api.thaw === "function" ? api.thaw(spec) : 0) },
      locate: id => api.comments?.location?.(id) ?? null, limits });
    const whole = await batch(base, head, LIMITS);
    if (!whole.tooLarge) return this.ingest(actor, api, { rows: whole.rows, notices: whole.notices, cursor: { head, at: this.clock() } });
    // Each part ends at a commit that descends from the previous end, so every part is a true net change and the
    // saved cursor never passes an unanalyzed commit.
    let from = base, rest = [...whole.tooLarge.commits];
    while (from !== head) {
      let budget = PART, part, to;
      for (;;) {
        to = await this.splitPoint(git, from, rest, budget, head);
        part = await batch(from, to, budget === 1 ? UNLIMITED : LIMITS);
        if (!part.tooLarge) break;
        if (budget === 1) throw new Error("A commit is too large to analyze.");
        budget = Math.max(1, Math.floor(budget / 2));
      }
      await this.ingest(actor, api, { rows: part.rows, notices: part.notices, cursor: { head: to, at: this.clock() } });
      const index = rest.indexOf(to); rest = index < 0 ? [] : rest.slice(index + 1); from = to;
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
    this.status = { state: "unavailable", reason: String(error?.message || "Git activity failed.").slice(0, 300), actor, at: now, failures, since, freshUntil: this.status.freshUntil || 0 };
    this.retryAt = now + BACKOFF[Math.min(failures, BACKOFF.length) - 1];
    if (failures !== 3 || this.disposed) return;
    try { await this.delivery.ingest(actor, { notices: [{ id: rowId(actor, "feed-unavailable", since), kind: "notice", reason: "feed-unavailable", at: now }] }, api); }
    catch { /* The status line still shows the failure. */ }
  }
  dispose() { this.disposed = true; }
}
module.exports = { ActivityFeed };
