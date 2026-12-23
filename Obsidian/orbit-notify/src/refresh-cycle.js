"use strict";
const { inStore, placeOf } = require("../../orbit-core/collab/store-layout");
const { armTimer, clearTimers } = require("../../orbit-core/runtime/timers");
const { ERR, IDENTITY_READY, SNOOZE_SLACK_MS, isObj, record, workspaceQuiet, leadingEdge, cycleRunner } = require("./common");

const ROSTER_READY = "identity:journal";
const POLL_INTERVAL_MS = 60000, POLL_MAX_INTERVAL_MS = 600000, MORE_DELAY_MS = 1500;
const FOCUS_REFRESH_AFTER_MS = 30000, HELD_RECHECK_MS = 15000, SNOOZE_TIMER_MAX_MS = 86400000;
const SYNC_ALERTS = ["auth", "unavailable", "blocked", "error", "unsupported", "paused"];
const QUIET_PLACES = new Set(["accounts", "devices", "anchors", "index", "conflicts", "boards", "diagnostics", "explorer", "history", "historyPacks", "reports", "catalog", "staging"]);
const isInt = Number.isSafeInteger, isArr = Array.isArray;
const feedPath = p => typeof p === "string" && (!inStore(p) || !QUIET_PLACES.has(placeOf(p)?.key || ""));
const headMoveOf = d => {
  const lists = ["added", "modified", "deleted"].map(k => d?.[k]);
  return { paths: lists.every(isArr) ? lists.flat().filter(p => typeof p === "string") : null, pulled: d?.own !== true, own: d?.own === true };
};

class RefreshCycle {
  constructor({
    active, identity, actorNow, ensureAccount, delivery, feed, syncApi, startup, signal, logger,
    headSignature, invalidateStorePaths, snoozeEnds, ingestStores, gone, snapshot, keepSnapshot, deliver, afterFeed,
    newEpoch, changed, lastError, clearError, fail,
  }) {
    Object.assign(this, {
      active, identity, actorNow, ensureAccount, delivery, feed, syncApi, startup, signal, logger,
      headSignature, invalidateStorePaths, snoozeEnds, ingestStores, gone, snapshot, keepSnapshot, deliver, afterFeed,
      newEpoch, changed, lastError, clearError, fail,
      feedPending: false, releasesPending: false, forceFeed: false, cycled: false, lastCycleAt: 0, lastSignature: null, journalAsked: new Set(),
      identityWait: null, identityGaveUp: false, polling: false, pollDelay: POLL_INTERVAL_MS, pollTimer: null, moreTimer: null,
      pageWakeAt: Infinity, snoozeTimer: null, watching: false, stopWatch: null, lastKnownHeadSig: "", lastPulledSig: "",
      lastSyncAlertSig: null, workspaceSeen: null, reviewDigests: new Map(),
    });
    this.cycles = cycleRunner(() => this.cycle());
    this.edge = leadingEdge(() => { void this.attempt(() => this.cycles.request()); });
  }
  schedule({ feed = false, releases = false } = {}) {
    if (!this.active()) return;
    if (feed) this.feedPending = true;
    if (releases) this.releasesPending = true;
    this.edge.arm();
  }
  async refresh({ force = false, feed = true, releases = force } = {}) {
    if (!this.delivery()) throw new Error(this.lastError() || ERR.receipts);
    if (force) this.forceFeed = true;
    if (feed || force) this.feedPending = true;
    if (releases || force) this.releasesPending = true;
    return this.cycles.request();
  }
  async attempt(action) {
    try {
      const res = await action();
      this.identityGaveUp = false;
      return res;
    } catch (e) { if (this.active() && !e?.transient && !this.awaitIdentity(e)) this.fail(e); }
  }
  awaitIdentity(err) {
    if (err?.notReady !== true || !this.startup || this.startup.reached(IDENTITY_READY)) return false;
    if (this.identityWait) return true;
    if (this.identityGaveUp) return false;
    const wait = this.startup.schedule(({ missed } = {}) => {
      if (this.identityWait === wait) this.identityWait = null;
      if (isArr(missed) && missed.includes(IDENTITY_READY)) this.identityGaveUp = true;
      this.schedule({ feed: true });
    }, { priority: "user", after: [IDENTITY_READY], label: "notify:identity-ready", signal: this.signal });
    this.identityWait = wait;
    wait.catch(() => { if (this.identityWait === wait) this.identityWait = null; });
    return true;
  }
  async cycle() {
    if (!this.active()) return;
    const delivery = this.delivery();
    if (!delivery) throw new Error(this.lastError() || ERR.receipts);
    const { actor, api } = this.identity(), feed = this.feed();
    const span = this.logger?.span("notify.refresh"), startedAt = Date.now(), { state } = delivery, error = this.lastError();
    const { at: _bAt, ...before } = feed?.status || {};
    let changed = false;
    try {
      const forced = this.forceFeed, wantsFeed = this.feedPending || feed?.status?.actor !== actor, runReleases = this.releasesPending;
      this.forceFeed = this.feedPending = this.releasesPending = false;
      await this.ensureAccount(actor, api);
      if (wantsFeed && this.feedReady(api)) await this.runFeed(actor, api, forced);
      else if (wantsFeed) { this.feedPending = true; this.forceFeed ||= forced; }
      await this.ingestStores(actor, api, { force: forced || runReleases });
      if (this.journalBehind(actor, api)) { try { await api.refresh(); } catch (e) { this.logger?.warn("notify.journal-refresh-failed", { error: e?.name || "Error" }); } }
      const snap = await this.snapshot({ fresh: forced || runReleases });
      if (snap.actor !== actor || snap.api !== api) { this.cycles.again(); return; }
      if (snap.signature !== this.lastSignature) {
        this.lastSignature = snap.signature;
        this.keepSnapshot(api);
        changed = true;
      }
      this.clearError();
      const delivered = await this.deliver(snap);
      this.cycled = true;
      this.lastCycleAt = startedAt;
      this.pageWakeAt = delivered?.wakeAt ?? Infinity;
      this.armSnooze();
      if (feed.hasHeld(actor) && this.polling && this.pollDelay > HELD_RECHECK_MS) {
        this.pollDelay = HELD_RECHECK_MS;
        this.schedulePoll(HELD_RECHECK_MS);
      }
    } finally { span?.end(); }
    const { at: _nAt, ...now } = feed?.status || {};
    if (changed || delivery.state !== state || JSON.stringify(now) !== JSON.stringify(before) || error !== this.lastError()) this.changed();
  }
  feedReady(api) { return (!this.startup || this.startup.reached(ROSTER_READY)) && api.workspace?.scopeLoaded !== false; }
  async runFeed(actor, api, force) {
    const release = this.startup && !this.startup.reached("idle") ? await this.startup.gitSlot({ signal: this.signal }).catch(() => null) : null;
    let ran;
    try { ran = await this.feed().run(actor, api, { force }); } finally { release?.(); }
    this.afterFeed();
    const wait = ran?.more ? MORE_DELAY_MS : ran?.retry ? require("./feed").FEED_BUSY_RETRY_MS : ran?.retryIn;
    if (wait !== undefined) armTimer(this, "moreTimer", wait, () => this.schedule({ feed: true }));
  }
  journalBehind(actor, api) {
    const bucket = this.delivery()?.state.actors[actor], asked = this.journalAsked;
    const behind = (bucket?.inbox || []).filter(r => {
      const id = r.kind === "comment" ? r.commentId : r.decisionId || r.topicId;
      return bucket.receipts[r.id]?.status === "pending" && (r.kind === "comment" || r.kind === "decision")
        && !asked.has(r.id) && !record(api, r.kind, id) && !this.gone(api, r.kind, id, true, r.eventId);
    });
    for (const r of behind) asked.add(r.id);
    return behind.length > 0;
  }
  watch() {
    const feed = this.feed();
    this.stopWatch = feed?.watch(() => { void this.noteHeadMove({ paths: null }); }) || null;
    this.watching = Boolean(this.stopWatch && feed?.root?.());
    this.schedulePoll(POLL_INTERVAL_MS);
  }
  resetPollBackoff() { this.pollDelay = POLL_INTERVAL_MS; if (this.active() && this.polling) this.schedulePoll(POLL_INTERVAL_MS); }
  schedulePoll(delay = this.pollDelay) {
    clearTimers(this, "pollTimer");
    if (!this.active()) return;
    this.polling = true;
    armTimer(this, "pollTimer", delay, () => { void this.pollTick(); });
  }
  async pollTick() {
    if (!this.active()) return;
    const actor = this.actorNow() || "", feed = this.feed(), hasHeld = Boolean(actor && feed?.hasHeld?.(actor));
    if (globalThis.document?.hidden === true && !hasHeld) { this.pollDelay = POLL_MAX_INTERVAL_MS; this.schedulePoll(this.pollDelay); return; }
    const sync = this.syncApi(), syncOn = Boolean(sync && !sync.status?.()?.paused);
    const needFeed = hasHeld || Boolean(feed && feed.status?.state !== "ok") || (!syncOn && !this.watching);
    if (needFeed || this.hasSnoozeDue()) { this.pollDelay = hasHeld ? HELD_RECHECK_MS : POLL_INTERVAL_MS; this.schedule({ feed: needFeed }); }
    else this.pollDelay = Math.min(POLL_MAX_INTERVAL_MS, Math.round(this.pollDelay * 2));
    this.schedulePoll(this.pollDelay);
  }
  onFocus() {
    if (!this.active()) return;
    this.resetPollBackoff();
    const actor = this.actorNow() || "", held = Boolean(actor && this.feed()?.hasHeld?.(actor));
    if (held || this.hasSnoozeDue() || Date.now() - this.lastCycleAt >= FOCUS_REFRESH_AFTER_MS) this.schedule({ feed: held });
  }
  hasSnoozeDue(now = Date.now()) { return this.pageWakeAt <= now || this.snoozeEnds().some(u => u <= now && u > this.lastCycleAt); }
  armSnooze(now = Date.now()) {
    clearTimers(this, "snoozeTimer");
    const next = Math.min(this.pageWakeAt, ...this.snoozeEnds().filter(u => u > now));
    if (this.active() && Number.isFinite(next)) armTimer(this, "snoozeTimer", Math.min(next - now + SNOOZE_SLACK_MS, SNOOZE_TIMER_MAX_MS), () => this.schedule());
  }
  async noteHeadMove({ paths = null, pulled = false, own = false } = {}) {
    if (!this.active()) return;
    const sig = await this.headSignature();
    if (!this.active() || (sig && sig === (pulled ? this.lastPulledSig : this.lastKnownHeadSig))) return;
    if (sig) { this.lastKnownHeadSig = sig; if (pulled) this.lastPulledSig = sig; }
    const feed = !own && (paths === null || paths.some(feedPath));
    const releases = this.invalidateStorePaths(paths);
    if (pulled) this.newEpoch();
    this.resetPollBackoff();
    if (feed || releases || pulled) this.schedule({ feed, releases });
  }
  onHeadMoved(delta) { return this.noteHeadMove(headMoveOf(delta)); }
  onSyncPulled(info) {
    if (!this.active()) return Promise.resolve();
    const lists = ["added", "modified", "deleted"].filter(k => isArr(info?.[k]));
    const paths = lists.length ? lists.flatMap(k => info[k]) : isArr(info?.changed) ? info.changed : null;
    return this.noteHeadMove({ paths: paths?.filter(p => typeof p === "string") || null, pulled: true });
  }
  onSyncChanged(info) {
    if (!this.active()) return;
    const st = info && SYNC_ALERTS.includes(info.state) ? info.state : "normal";
    const sig = info ? JSON.stringify([st, info.conflicts || 0, info.heldDeletes?.count || 0, (info.heldAccess || []).length]) : "";
    const base = '["normal",0,0,0]', prev = this.lastSyncAlertSig ?? (sig === base ? base : "");
    this.lastSyncAlertSig = sig;
    if (sig === prev && info) return;
    this.newEpoch();
    this.schedule();
  }
  workspaceMoved(d) {
    if (!isObj(d)) return true;
    if (workspaceQuiet(d)) return false;
    const next = { records: d.recordsRevision, documents: d.documentsRevision };
    if (!isInt(next.records) || !isInt(next.documents)) return true;
    const prev = this.workspaceSeen;
    this.workspaceSeen = next;
    return !prev || prev.records !== next.records || prev.documents !== next.documents;
  }
  reviewFieldsMoved(path, fm) {
    const seen = this.reviewDigests, rv = require("../../orbit-core/collab/review-state");
    const now = Object.hasOwn(fm, "orbit_reviewers") || Object.hasOwn(fm, "Reviewer") ? JSON.stringify([rv.reviewersOf(fm), rv.reviewState(fm) || {}]) : "";
    const before = seen.get(path) ?? "";
    if (now) seen.set(path, now); else seen.delete(path);
    return now !== before;
  }
  dispose() {
    this.edge.dispose();
    this.cycles.dispose();
    clearTimers(this, "pollTimer", "moreTimer", "snoozeTimer");
    this.stopWatch?.();
  }
}

module.exports = { RefreshCycle };
