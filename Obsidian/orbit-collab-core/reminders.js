"use strict";

const { Modal } = require("obsidian");
const { digest, mentions, archivedPath } = require("./markdown");
const { t } = require("../orbit-core/runtime/i18n");
const kit = require("./ui-kit");
const clean = record => record && !Object.keys(record.conflicts || {}).length;
const dateKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const DAY = 86400000;
const { reviewState, reviewRequester, waitsFor } = require("./review-state");
const { decisionState } = require("../orbit-core/collab/decisions-tally");
const { isReviewDecision, VOTE_GRACE_MS } = require("../orbit-core/collab/core-constants");
const { dateText, ACCEPTANCE } = require("./notifications");
const { documentLifecycle, boundDecision, deletedThread } = require("../orbit-core/collab/notification-links");
const { AccountState } = require("./account-state");
const { taskRelated, mentionRelated, convertedMentions, decisionTodos, assignedDocuments: assignedDocumentsOf } = require("./relevance");
const restarts = () => require("./restarts");
const targets = () => require("./reminder-targets");
const RECEIPT = Object.freeze({ shown: "reminder.shown:", acknowledged: "reminder.ack:" });
const TOUCH_AFTER = 60 * DAY, MIGRATE_MAX = 5000, LEGACY_DAYS = 90;
const PENDING = Symbol("pending");
const ALL_VOTED = "All votes are in: end the vote to record the result";
const LATE_CATEGORIES = Object.freeze(["decision-close"]);
const TIE = "Tied at the deadline: break the tie", TIE_LATER = "Tied at the deadline: you can break the tie once decision editing is switched on";
const UNANSWERED = Object.freeze({ empty: "No votes by the deadline: the vote waits until decision editing is switched on", quorum: "Too few voters by the deadline: the vote waits until decision editing is switched on" });
const EXTENDED = Object.freeze({ empty: "No votes by the deadline: the vote now runs until {date}", quorum: "Too few voters by the deadline: the vote now runs until {date}" });
const ENDED = "Voting has ended: open it to see the result";
const OTHER = "Other leads at the deadline: decide the outcome";
const EDITED = "Edited after your vote: review it and vote again", VOIDED = "Your vote no longer counts after an edit: vote again";

function decisionReason(todo, state, team, value) {
  switch (todo.variant) {
    case "other": return OTHER;
    case "tie": return team.decisionFormat === 2 || (team.tieBreaker || value.owner) === value.owner ? TIE : TIE_LATER;
    case "unanswered": return UNANSWERED[state.result.empty ? "empty" : "quorum"];
    case "ended": return ENDED;
    case "extended": return EXTENDED[state.unanswered];
    case "close": return ALL_VOTED;
    case "vote": return "Your vote is requested";
    case "voided": return VOIDED;
    case "edited": return EDITED;
    default: return "Draft decision needs owner action";
  }
}
function notReadyError() { return Object.assign(new Error(t("Local reminders are not ready.")), { notReady: true }); }

function computeReminders({ actor, tasks = [], decisions = [], ballots = [], comments = [], members = [], documentTopic = () => null, pages = [], team = {}, bound = () => null, history = () => null, now = new Date() }) {
  if (!actor) return { rows: [], nextChangeAt: Infinity };
  const today = dateKey(now), soon = new Date(now); soon.setDate(soon.getDate() + 3);
  const soonKey = dateKey(soon);
  const nowMs = now.getTime();
  let nextChangeAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const changesAt = at => { if (Number.isFinite(at) && at > nowMs && at < nextChangeAt) nextChangeAt = at; };
  const tasksById = new Map(), decisionsById = new Map(), ballotsById = new Map(), ballotsByDecision = new Map();
  for (const r of tasks) if (r?.id) tasksById.set(r.id, r);
  for (const r of decisions) if (r?.id) decisionsById.set(r.id, r);
  for (const r of ballots) {
    if (!r?.id) continue;
    ballotsById.set(r.id, r);
    const decId = r.values?.decisionId || String(r.id).split("--")[0];
    if (decId) {
      let bucket = ballotsByDecision.get(decId);
      if (!bucket) { bucket = []; ballotsByDecision.set(decId, bucket); }
      bucket.push(r);
    }
  }
  const memberIds = members.map(member => member?.id).filter(Boolean);
  const rows = [], assignedDocuments = assignedDocumentsOf(tasks, actor);
  const reviews = pages.filter(page => typeof page?.path === "string").map(page => ({ page, info: page.info || reviewState(page.frontmatter) })).filter(({ info }) => info);
  const reviewed = new Set(reviews.filter(({ info }) => info.reviewers.includes(actor)).map(({ page }) => page.path));
  const converted = new Set([...convertedMentions(tasks), ...decisions.map(r => r.values?.taskId).filter(Boolean)]);
  const reviewDecisions = new Set(reviews.map(({ info }) => info.decisionId).filter(Boolean));
  const reviewDecision = record => reviewDecisions.has(record.id) || isReviewDecision(record.values);
  const add = (kind, record, reason, key, category, title = record.values.title, extra = {}) => rows.push({
    id: digest(JSON.stringify([actor, ...key])), kind, targetId: record.id, reason, category,
    title: title || t("Untitled"), sourcePath: record.source?.path || record.values.note || "", due: record.values.due || "", ...extra,
  });
  for (const record of tasks) {
    if (!clean(record) || record.values.archived) continue;
    const assigned = record.assignees || (record.values.assignee ? [record.values.assignee] : []), owner = record.values.owner;
    const candidate = ["mention", "request"].includes(record.nativeKind);
    if (candidate ? !mentionRelated(record, actor, { converted, assignedDocuments: record.source?.structure === "document" ? null : assignedDocuments }) : !taskRelated(record, actor)) continue;
    const submitted = !candidate && record.values.status === "in-review" && typeof owner === "string" && owner !== "";
    let starts = null;
    const since = category => { if (candidate) return {}; starts ||= restarts().taskStartsOf(record, actor, Array.isArray(record.history) && record.history.length ? null : history(record.id)); return restarts().sinceField(restarts().taskSince(starts, category)); };
    if (submitted && owner === actor) add("task", record, ACCEPTANCE, [record.id, "acceptance"], "assignment", undefined, since("assignment"));
    if (!candidate && !assigned.includes(actor)) continue;
    if (record.source?.structure === "document" && record.values.documentReview && !reviewed.has(record.source.path)) add("task", record, "Document review pending", [record.id, "document-review"], "document-review", undefined, since("document-review"));
    if (submitted || ["done", "canceled"].includes(record.values.status)) continue;
    const assignment = [record.id, "assignment"];
    if (candidate) add("task", record, record.nativeKind === "request" ? "Decision requested" : "Mentioned or assigned", assignment, record.nativeKind === "request" ? "decision-request-candidate" : "mention-candidate");
    else if (!record.values.due) add("task", record, "Deadline needs confirmation", assignment, "assignment", undefined, since("assignment"));
    else if (record.values.due <= soonKey) { const reason = record.values.due < today ? "Overdue" : "Due soon"; add("task", record, reason, [record.id, reason, record.values.due, today], "deadline", undefined, since("deadline")); }
    else add("task", record, "Assigned to you", assignment, "assignment", undefined, since("assignment"));
  }
  for (const record of decisions) {
    if (!clean(record) || record.archived || reviewDecision(record) || bound(record)) continue;
    const value = record.values, state = value.status === "open" ? decisionState(record, ballotsByDecision.get(record.id) || [], { team, now }) : null;
    if (state) changesAt(Date.parse(state.deadline || "") + (state.counting ? VOTE_GRACE_MS : 0));
    const start = restarts().decisionStart(record);
    for (const todo of decisionTodos(record, state, actor, { team, memberIds, ballot: ballotsById.get(`${record.id}--${actor}`) || null })) {
      const reason = decisionReason(todo, state, team, value), since = restarts().sinceField(restarts().decisionSince(start, todo.category, state?.tally?.editedAt));
      add("decision", record, reason, [record.id, ...todo.key], todo.category, value.title, todo.category === "draft" || todo.category === "decision-close" ? since
        : { due: todo.due, ...(todo.category === "decision-edited" && value.owner !== actor ? { sender: value.owner } : {}), ...since });
    }
  }
  for (const record of comments) {
    const text = record?.values?.text || "";
    if (!clean(record) || record.values.deleted || record.values.owner === actor || text.indexOf("@") === -1 || !mentions(text, members).includes(actor)) continue;
    const decision = record.values.decisionId ? decisionsById.get(record.values.decisionId) : undefined;
    const task = record.values.taskId ? tasksById.get(record.values.taskId) : undefined;
    const document = record.values.documentId ? documentTopic(record) : null;
    const topic = decision || task || document;
    if (!clean(topic) || (decision && bound(decision))) continue;
    add(decision ? "decision" : document ? "document" : "task", topic, "Mentioned in a comment", [record.id, "comment-mention"], "comment-mention", topic.values.title,
      { sender: record.values.owner, commentId: record.id });
  }
  const requester = info => {
    const record = info.decisionId ? decisionsById.get(info.decisionId) || null : null;
    return clean(record) ? reviewRequester(info, record, ballotsById.get(`${record.id}--${record.values.owner}`)) : "";
  };
  for (const { page, info } of reviews) {
    const title = page.path.split("/").at(-1).replace(/\.md$/i, ""), base = { kind: "page", targetId: page.path, title, sourcePath: page.path, due: "", review: info.state, round: info.round,
      ...(info.round > 1 && typeof info.since === "string" && info.since ? { since: info.since } : {}) };
    if (info.reviewers.includes(actor) && info.state === "pending") rows.push({ id: digest(JSON.stringify([actor, "page", page.path, ...(info.round > 1 ? [info.round] : [])])), reason: "Agent page waits for your review", category: "page-review", ...base, agent: true });
    else if (info.reviewers.includes(actor) && info.state === "revised") rows.push({ id: digest(JSON.stringify([actor, "page-revised", page.path, info.round])), reason: "Revised page waits for your re-review", category: "page-rereview", ...base, agent: true });
    else if (info.state === "changes-requested" && waitsFor(info, actor, requester(info))) rows.push({ id: digest(JSON.stringify([actor, "page-changes", page.path, info.round])), reason: "Changes were requested on your page", category: "page-revise", ...base });
  }
  return { rows, nextChangeAt };
}
function collectReminders(input) { return computeReminders(input).rows; }

const STORE_FIRST_LOAD_WAIT_MS = 300;
const HISTORY_LIMIT = 200, HISTORY_DELAY_MS = 1000;
const RECEIPT_WRITE_WAIT_MS = 10000;
const STORE_RETRY_MS = 30000, STORE_RETRY_MAX_MS = 600000;
const REFRESH_DELAY_MS = 500;
const BOUNDARY_RECHECK_MAX_MS = 15 * 60000;
const DIALOG_MAX_ROWS = 200;
const REMINDERS_CHANGED = "orbit-reminders:changed";
const ONBOARDING_KEY = "onboarding.v1";
const SERVICE_EVENTS = Object.freeze(["orbit-workspace:changed", "orbit-collab:changed", "orbit-identity:changed", "orbit-comments:changed", "orbit-identity:lifecycle"]);
const INPUT_EVENTS = Object.freeze(["orbit-moves:changed", "orbit-reviews:changed"]);
const VAULT_EVENTS = Object.freeze(["create", "delete", "rename"]);
const REVIEW_KEYS = Object.freeze(["origin", "status", "orbit_reviewers", "orbit_review", "orbit_review_round", "orbit_review_decision", "Reviewer", "Author", "orbit_author"]);

const messageOf = error => error?.message || String(error);
const openLegacyReview = frontmatter => frontmatter?.origin === "agent" && frontmatter.status === "review" && Object.hasOwn(frontmatter, "orbit_reviewers");
const unrefTimer = timer => { timer?.unref?.(); return timer; };
function settledWithin(promise, limitMs) {
  let timer = null;
  const limit = new Promise(resolve => { timer = unrefTimer(setTimeout(resolve, limitMs)); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}
const rowsKey = rows => rows.map(row => `${row.id}:${row.reason}`).join(",");
const receiptKeys = keys => !keys || typeof keys[Symbol.iterator] !== "function" || [...keys].some(key => typeof key !== "string" || key.startsWith("reminder."));
const hasDeltaEntries = delta => Boolean(delta?.changed?.length || delta?.removed?.length);
function workspaceChangeMatters(detail) {
  if (!detail || typeof detail !== "object") return true;
  return detail.records === null || detail.documents === null || hasDeltaEntries(detail.records) || Boolean(detail.documents?.removed?.length);
}

class ReminderService {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app; this.disposed = false; this.started = false;
    this.state = { schema: 1, shown: {}, acknowledged: {} }; this.queue = Promise.resolve(); this.modals = new Set();
    this.store = null; this.storeActor = undefined; this.storeReady = false; this.legacyBlocked = false;
    this.storeDevice = null; this.storeLoading = null; this.storeFailures = 0; this.storeRetryTimer = null;
    this.timer = null; this.boundaryTimer = null; this.listing = null; this.inputsEpoch = 0; this.reviewPaths = new Set(); this.reported = new Set();
    this.histories = new Map(); this.historyWanted = new Set(); this.historyLoading = null; this.historyTimer = null; this.historyWatch = null;
  }
  get path() { return `${this.app.vault.configDir}/plugins/orbit-identity/reminders.json`; }
  async readLegacy() {
    const adapter = this.app.vault.adapter;
    try {
      if (!await adapter.exists(this.path)) return;
      const state = JSON.parse(await adapter.read(this.path));
      if (state.schema !== 1 || ![state.shown, state.acknowledged].every(map => map && typeof map === "object" && !Array.isArray(map)
        && Object.entries(map).every(([id, time]) => /^[a-f0-9]{64}$/.test(id) && Number.isFinite(time)))) throw new Error("invalid");
      this.state = state;
      this.plugin.setIssue?.("reminder-receipts", null);
    } catch {
      this.legacyBlocked = true;
      this.plugin.setIssue?.("reminder-receipts", new Error(t("Orbit could not read the earlier reminder receipts in {path}, so they were not moved to your account; the file is kept as it is.", { path: this.path })));
    }
  }
  async start() {
    if (this.started || this.disposed) return;
    await this.readLegacy();
    if (this.disposed) return;
    this.started = true;
    const listen = (source, event, handler) => { const ref = source?.on?.(event, handler); if (ref) this.plugin.registerEvent(ref); };
    for (const event of SERVICE_EVENTS) listen(this.app.workspace, event, detail => {
      if (event !== "orbit-workspace:changed" || workspaceChangeMatters(detail)) this.inputsEpoch++;
      for (const modal of this.modals) modal.render();
      this.schedule();
    });
    for (const event of INPUT_EVENTS) listen(this.app.workspace, event, () => this.inputsChanged());
    for (const event of VAULT_EVENTS) listen(this.app.vault, event, () => this.inputsChanged());
    listen(this.app.workspace, "orbit-notify:changed", () => { this.syncVisibility(); this.schedule(); });
    listen(this.app.metadataCache, "changed", (file, _data, cache) => {
      if (this.reviewPaths.has(file?.path) || (cache?.frontmatter && (Object.hasOwn(cache.frontmatter, "orbit_reviewers") || Object.hasOwn(cache.frontmatter, "Reviewer")))) this.schedule();
    });
    this.status = this.plugin.addStatusBarItem();
    this.status.addClass?.("orbit-identity-reminders"); this.syncVisibility();
    this.status.setAttribute("role", "button"); this.status.setAttribute("tabindex", "0");
    this.plugin.registerDomEvent(this.status, "click", () => { void this.show().catch(error => this.plugin.notifyError(error)); });
    this.plugin.registerDomEvent(this.status, "keydown", event => {
      if (["Enter", " "].includes(event.key)) { event.preventDefault(); void this.show().catch(error => this.plugin.notifyError(error)); }
    });
    this.schedule();
    await this.awaitReceipts();
  }
  inputsChanged() {
    this.inputsEpoch++;
    this.schedule();
  }
  async awaitReceipts(limitMs = STORE_FIRST_LOAD_WAIT_MS) {
    this.accountStore();
    const loading = this.storeLoading;
    if (loading && !this.storeReady) await settledWithin(loading, limitMs);
  }
  notifyRunning() {
    const plugins = this.app?.plugins, notify = plugins?.plugins?.["orbit-notify"];
    return Boolean(notify?.api?.version === 1 && (!plugins.enabledPlugins?.has || plugins.enabledPlugins.has("orbit-notify")));
  }
  syncVisibility() {
    if (!this.status) return;
    const hidden = this.notifyRunning();
    if (this.status.hidden !== hidden) this.status.hidden = hidden;
  }
  assertAvailable() {
    if (this.disposed || !this.started) throw notReadyError();
    if (this.plugin.settingsTrusted === false || this.plugin.workspaceService.scopeError || this.plugin.workspaceService.diagnostics.length || this.plugin.journal.errors().length) throw new Error(t("Resolve collaboration diagnostics before reading reminders."));
  }
  list() {
    this.assertAvailable();
    this.accountStore();
    return this.currentListing().rows.map(row => ({ ...row, acknowledged: this.receiptHolds("acknowledged", row) }));
  }
  receiptHolds(kind, row) {
    const time = this.receipt(kind, row.id), since = Date.parse(row.since || "");
    return time > 0 && !(time < since);
  }
  historyOf(id) {
    this.historyWanted.add(id);
    return this.histories.get(id)?.records || null;
  }
  watchHistory() {
    const store = this.plugin.workspaceService?.historyStore;
    if (this.disposed || !store) return;
    if (this.historyWatch?.store !== store) {
      this.historyWatch?.stop?.();
      const stop = typeof store.subscribe === "function" ? store.subscribe(() => this.historyChanged()) : null;
      this.historyWatch = { store, stop };
    }
    if (this.historyLoading) return;
    let actor = "";
    try { actor = this.plugin.api?.getActor?.() || ""; } catch { actor = ""; }
    for (const id of this.histories.keys()) if (!this.historyWanted.has(id)) this.histories.delete(id);
    const revision = store.revision || 0, stale = [...this.historyWanted].filter(id => { const held = this.histories.get(id); return !held || held.revision !== revision || held.actor !== actor; });
    if (!stale.length || !actor) return;
    this.historyLoading = this.loadHistories(stale, revision, actor).catch(error => this.reportOnce("reminders.history-failed", error)).finally(() => {
      this.historyLoading = null;
      if ((store.revision || 0) !== revision) this.historyChanged();
    });
  }
  historyChanged() {
    if (this.disposed) return;
    clearTimeout(this.historyTimer);
    this.historyTimer = unrefTimer(setTimeout(() => { this.historyTimer = null; this.watchHistory(); }, HISTORY_DELAY_MS));
  }
  async loadHistories(ids, revision, actor) {
    const workspace = this.plugin.workspaceService;
    if (typeof workspace?.history !== "function") return;
    let changed = false;
    for (const id of ids) {
      let records = [];
      try { records = await workspace.history(id, HISTORY_LIMIT); } catch (error) { this.reportOnce("reminders.history-failed", error); }
      if (this.disposed) return;
      const own = (Array.isArray(records) ? records : []).filter(record => record?.observedBy === actor), key = own.map(record => record.id).sort().join(",");
      if ((this.histories.get(id)?.key ?? "") !== key) changed = true;
      this.histories.set(id, { revision, actor, key, records: own });
    }
    if (!changed) return;
    this.inputsEpoch++;
    for (const modal of this.modals) modal.render();
    this.schedule();
    this.app.workspace.trigger(REMINDERS_CHANGED, { cause: "history" });
  }
  currentListing() {
    const pages = this.reviewPages(), key = this.listingKey(pages), now = Date.now(), held = this.listing;
    if (held && key !== null && held.key === key && now < held.nextChangeAt) return held;
    this.historyWanted = new Set();
    const { rows, nextChangeAt } = this.computeListing(pages, now);
    this.listing = { key, rows, nextChangeAt };
    this.reviewPaths = new Set(pages.map(page => page.path));
    this.armBoundary(nextChangeAt);
    this.watchHistory();
    return this.listing;
  }
  listingKey(pages) {
    const api = this.plugin.api, workspace = this.plugin.workspaceService;
    let journal = null;
    try { journal = typeof api.journalRevision === "function" ? api.journalRevision() : null; } catch { journal = null; }
    if (journal === null || !Number.isInteger(workspace?.recordsRevision)) return null;
    let ignored = null;
    try { ignored = this.app.vault.getConfig?.("userIgnoreFilters") ?? null; } catch { ignored = null; }
    return JSON.stringify([this.inputsEpoch, journal, workspace.recordsRevision, api.getActor(), api.team?.() || {}, api.getMembers(), workspace.scope ?? null,
      this.plugin.settings?.excludedFolders ?? null, this.plugin.settingsTrusted ?? null, ignored, pages]);
  }
  taskRecords() {
    const api = this.plugin.api, workspace = this.plugin.workspaceService, journal = this.plugin.journal;
    const snapshot = typeof workspace?.snapshot === "function" && typeof journal?.list === "function" ? workspace.snapshot() : null;
    if (!Array.isArray(snapshot?.records) || typeof snapshot.has !== "function") return api.list("task");
    return [...snapshot.records, ...journal.list("task").filter(record => !snapshot.has(record.id))];
  }
  computeListing(pages, now) {
    const api = this.plugin.api, workspace = this.plugin.workspaceService, allowed = new Map();
    const allowedSource = path => {
      if (!allowed.has(path)) allowed.set(path, workspace.allowedSource(path));
      return allowed.get(path);
    };
    const tasks = this.taskRecords().filter(record => !record.source || allowedSource(record.source.path));
    const lifecycle = documentLifecycle(this.app), boundCache = new Map();
    const bound = record => {
      if (!lifecycle) return null;
      if (!boundCache.has(record.id)) boundCache.set(record.id, boundDecision(this.app, record, lifecycle));
      return boundCache.get(record.id);
    };
    const documentTopic = record => {
      const root = api.get("comment", record.values.documentId);
      if (!clean(root) || root.values.resolved) return null;
      if (lifecycle && (this.plugin.commentsService?.archived?.("document", root.id) === true || deletedThread(this.app, root.id, lifecycle))) return null;
      const doc = this.plugin.commentsService?.sourceFor(record.values, record.id);
      if (!doc || !allowedSource(doc.source.path)) return null;
      return { ...root, source: doc.source, values: { ...root.values, title: doc.source.path.split("/").at(-1).replace(/\.md$/i, "") } };
    };
    return computeReminders({ actor: api.getActor(), tasks, decisions: api.list("decision"), ballots: api.list("ballot"), comments: api.list("comment"), members: api.getMembers(), documentTopic, pages,
      team: api.team?.() || {}, bound, history: id => this.historyOf(id), now: new Date(now) });
  }
  reviewRows(review) {
    const workspace = this.plugin.workspaceService;
    return review.list().filter(row => row.state !== "approved" && workspace.allowedSource(row.path) && !archivedPath(row.path, this.app))
      .map(row => ({ path: row.path, info: row, frontmatter: {} })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }
  reviewPages() {
    const review = this.plugin.reviewService;
    if (typeof review?.list === "function" && typeof review.describe === "function") return this.reviewRows(review);
    return this.legacyReviewPages(review);
  }
  legacyReviewPages(review) {
    const workspace = this.plugin.workspaceService, cache = this.app.metadataCache, pages = [];
    const frontmatterOf = file => (typeof review?.frontmatterOf === "function" ? review.frontmatterOf(file) : cache?.getFileCache?.(file)?.frontmatter);
    const documents = typeof review?.pageFiles === "function" && typeof workspace.documents?.get === "function"
      ? review.pageFiles().map(file => workspace.documents.get(file.path)).filter(Boolean)
      : workspace.documents?.values?.() || [];
    const listed = (path, file) => this.app.vault.getAbstractFileByPath(path) === file && workspace.allowedSource(path) && !archivedPath(path, this.app);
    for (const doc of documents) {
      const path = doc?.source?.path, file = doc?.file, frontmatter = file && file.path === path ? frontmatterOf(file) : null;
      if (!openLegacyReview(frontmatter) || !listed(path, file)) continue;
      pages.push({ path, frontmatter: Object.fromEntries(REVIEW_KEYS.filter(key => Object.hasOwn(frontmatter, key)).map(key => [key, frontmatter[key]])) });
    }
    return pages.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }
  armBoundary(at) {
    clearTimeout(this.boundaryTimer); this.boundaryTimer = null;
    if (this.disposed || !this.started || !Number.isFinite(at)) return;
    this.boundaryTimer = unrefTimer(setTimeout(() => this.boundaryReached(), Math.max(0, Math.min(at - Date.now(), BOUNDARY_RECHECK_MAX_MS))));
  }
  boundaryReached() {
    this.boundaryTimer = null;
    const held = this.listing;
    if (this.disposed || !this.started || !held) return;
    if (Date.now() < held.nextChangeAt) { this.armBoundary(held.nextChangeAt); return; }
    let current = null;
    try { this.assertAvailable(); current = this.currentListing(); } catch { return; }
    if (rowsKey(current.rows) === rowsKey(held.rows)) return;
    for (const modal of this.modals) modal.render();
    this.schedule();
    this.app.workspace.trigger(REMINDERS_CHANGED, { cause: "time" });
  }
  schedule() {
    if (this.disposed || !this.started) return;
    if (this.notifyRunning() && !this.modals.size) { clearTimeout(this.timer); this.timer = null; this.syncVisibility(); return; }
    clearTimeout(this.timer); this.timer = setTimeout(() => { this.timer = null; void this.refresh().catch(error => {
      this.lastError = error.message;
      this.syncVisibility(); this.status?.setText(t("Reminders unavailable"));
      this.status?.setAttribute("title", error.message);
      for (const modal of this.modals) modal.render();
    }); }, REFRESH_DELAY_MS);
  }
  accountStore() {
    if (this.disposed) return null;
    let actor = null;
    try { actor = this.plugin.getActor?.() || null; } catch { actor = null; }
    if (this.storeActor !== actor) this.openStore(actor);
    return this.store ? (this.storeReady ? this.store : PENDING) : null;
  }
  openStore(actor) {
    const old = this.store;
    clearTimeout(this.storeRetryTimer);
    Object.assign(this, { store: null, storeReady: false, storeActor: actor, storeDevice: null, storeLoading: null, storeFailures: 0, storeRetryTimer: null });
    if (old) void old.dispose();
    let device = null;
    try { device = this.plugin.deviceId?.() || null; } catch { device = null; }
    if (!actor || !device || !this.app?.vault) return;
    let store;
    try { store = new AccountState(this.app, { login: actor, namespace: "identity", device, forever: [ONBOARDING_KEY], onChange: keys => { if (receiptKeys(keys)) this.remoteChanged(); } }); }
    catch (error) { this.reportOnce("reminders.store-failed", error); return; }
    Object.assign(this, { store, storeDevice: device });
    void this.loadStore(store);
  }
  loadStore(store) {
    if (this.storeLoading) return this.storeLoading;
    const loading = Promise.resolve().then(() => store.load()).then(() => {
      if (this.store !== store || this.disposed || this.storeReady) return;
      this.migrate(store, this.storeDevice);
      this.storeReady = true; this.storeFailures = 0;
      if (this.listing) this.remoteChanged();
    }, error => {
      if (this.store !== store || this.disposed) return;
      this.storeFailures++;
      this.reportOnce("reminders.store-load-failed", error);
      clearTimeout(this.storeRetryTimer);
      this.storeRetryTimer = unrefTimer(setTimeout(() => {
        this.storeRetryTimer = null;
        if (this.store === store && !this.disposed && !this.storeReady) void this.loadStore(store);
      }, Math.min(STORE_RETRY_MAX_MS, STORE_RETRY_MS * 2 ** (this.storeFailures - 1))));
    }).finally(() => { if (this.storeLoading === loading) this.storeLoading = null; });
    this.storeLoading = loading;
    return loading;
  }
  migrate(store, device) {
    const marker = `reminders.migrated:${device}`;
    if (this.legacyBlocked || store.has(marker)) return;
    const values = {}, oldest = Date.now() - LEGACY_DAYS * DAY;
    for (const kind of ["shown", "acknowledged"]) {
      const entries = Object.entries(this.state[kind] || {}).filter(([, time]) => time > oldest).sort((a, b) => b[1] - a[1]).slice(0, MIGRATE_MAX);
      for (const [id, time] of entries) if (!store.has(RECEIPT[kind] + id)) values[RECEIPT[kind] + id] = Math.floor(time);
    }
    values[marker] = Date.now();
    try { store.setMany(values); } catch (error) { console.error("Orbit reminders", error); }
  }
  remoteChanged() {
    if (this.disposed) return;
    for (const modal of this.modals) modal.render();
    this.schedule();
    this.app.workspace.trigger(REMINDERS_CHANGED, { cause: "receipts" });
  }
  reportOnce(event, error) {
    if (this.reported?.has(event)) return;
    (this.reported ??= new Set()).add(event);
    try { this.plugin.logger?.warn?.(event, { error: messageOf(error) }); } catch { return; }
  }
  receipt(kind, id) {
    const store = this.storeReady ? this.store : null;
    if (store) { const value = store.get(RECEIPT[kind] + id); return Number.isFinite(value) ? value : 0; }
    return this.state[kind]?.[id] || 0;
  }
  legacyRetired() {
    let device = null;
    try { device = this.plugin.deviceId?.() || null; } catch { device = null; }
    return Boolean(device && this.storeReady && this.store?.has(`reminders.migrated:${device}`));
  }
  async record(kind, ids, { wait = false, since = null } = {}) {
    let store = this.accountStore();
    if (store === PENDING) {
      if (!wait) return false;
      const pending = this.store;
      clearTimeout(this.storeRetryTimer); this.storeRetryTimer = null;
      await settledWithin(this.loadStore(pending), RECEIPT_WRITE_WAIT_MS);
      store = this.store === pending && this.storeReady ? pending : this.accountStore();
      if (store === PENDING) throw notReadyError();
    }
    const now = Date.now(), timeOf = id => { const start = since?.get?.(id); return Number.isFinite(start) && start > now ? start : now; };
    if (store) {
      store.setMany(Object.fromEntries(ids.map(id => [RECEIPT[kind] + id, timeOf(id)])));
      if (wait) await store.flush();
      return true;
    }
    for (const id of ids) this.state[kind][id] = timeOf(id);
    await this.save();
    return true;
  }
  keepAlive(rows) {
    const store = this.storeReady ? this.store : null, now = Date.now();
    if (!store || store.writable === false || store.readOnly === true) return;
    try {
      for (const row of rows) for (const prefix of Object.values(RECEIPT)) {
        const key = prefix + row.id;
        if (store.has(key) && now - store.stamp(key) > TOUCH_AFTER) store.touch(key);
      }
    } catch (error) { this.reportOnce("reminders.keep-alive-failed", error); }
  }
  save() {
    if (this.legacyBlocked) return Promise.resolve();
    const operation = this.queue.then(async () => {
      for (const name of ["shown", "acknowledged"]) this.state[name] = Object.fromEntries(Object.entries(this.state[name])
        .filter(([, time]) => Date.now() - time < 90 * DAY).sort((a, b) => b[1] - a[1]).slice(0, 10000));
      await this.app.vault.adapter.write(this.path, `${JSON.stringify(this.state, null, 2)}\n`);
    });
    this.queue = operation.catch(() => {}); return operation;
  }
  async refresh() {
    const rows = this.list(), pending = rows.filter(row => !row.acknowledged); this.lastError = "";
    this.keepAlive?.(rows);
    this.syncVisibility(); this.status?.setText(t("Reminders: {count}", { count: pending.length }));
    for (const modal of this.modals) modal.render();
    if (!this.plugin.settings.remindersEnabled || !this.plugin.getActor()) return;
    const unseen = pending.filter(row => !this.receiptHolds("shown", row));
    if (!unseen.length) return;
    this.status?.setAttribute("title", t("Orbit: {count} new reminder(s). Open Show my reminders to review them.", { count: unseen.length }));
    try { await this.record("shown", unseen.map(row => row.id), { since: new Map(unseen.map(row => [row.id, Date.parse(row.since || "")])) }); }
    catch (error) { this.reportOnce("reminders.shown-failed", error); }
  }
  async acknowledge(id) {
    const row = this.list().find(item => item.id === id);
    if (!row) throw new Error(t("Reminder changed or disappeared; refresh before acknowledging it."));
    await this.record("acknowledged", [id], { wait: true, since: new Map([[id, Date.parse(row.since || "")]]) });
    this.remoteChanged();
    return { id, acknowledged: true, deviceLocal: !this.store };
  }
  async open(row) {
    const { openReminderTarget, resolveMovedPage } = targets();
    const list = this.list();
    let current = list.find(item => item.id === row.id);
    if (!current && row.kind === "page") {
      const moved = resolveMovedPage(this.app, row.targetId, this.plugin?.moves);
      if (moved) current = list.find(item => item.kind === "page" && item.targetId === moved && item.category === row.category);
    }
    if (!current) throw new Error(t("Reminder changed or disappeared; refresh before opening it."));
    if (current.kind === "page") {
      const target = resolveMovedPage(this.app, current.targetId, this.plugin?.moves);
      const file = target ? this.app.vault.getAbstractFileByPath(target) : null;
      if (!file || file.extension !== "md" || file.path !== target) throw new Error(t("This page is no longer available."));
    }
    await openReminderTarget(this.app, current, { get: (kind, id) => this.plugin.api.get(kind, id), comments: this.plugin.commentsService, moves: this.plugin?.moves });
  }
  async show() {
    if (this.disposed || !this.started) throw notReadyError();
    const notify = this.app.plugins?.plugins?.["orbit-notify"]?.api;
    if (notify?.version === 1 && typeof notify.open === "function") { await notify.open(); return; }
    const modal = new ReminderModal(this); this.modals.add(modal); modal.open();
  }
  dispose() {
    this.disposed = true;
    for (const timer of [this.timer, this.boundaryTimer, this.storeRetryTimer, this.historyTimer]) clearTimeout(timer);
    this.timer = this.boundaryTimer = this.storeRetryTimer = this.historyTimer = null;
    this.historyWatch?.stop?.(); this.historyWatch = null;
    if (this.store) { void this.store.dispose(); this.store = null; this.storeReady = false; }
    for (const modal of [...this.modals]) modal.close(); this.status?.remove();
  }
}
class ReminderModal extends Modal {
  constructor(service) { super(service.app); this.service = service; this.renderedKey = null; }
  onOpen() { this.render(); }
  render() {
    let rows = null, failure = null;
    const late = row => row.reason === "Overdue" || row.category === "expired";
    try {
      rows = this.service.list().filter(row => !row.acknowledged)
        .sort((a, b) => Number(late(b)) - Number(late(a)) || String(a.due || "9").localeCompare(String(b.due || "9")) || String(a.title).localeCompare(String(b.title)));
    }
    catch (error) { failure = error; }
    const key = JSON.stringify([t("My reminders"), failure ? messageOf(failure) : rows.map(row => [row.id, row.title, row.reason, row.due])]);
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    this.contentEl.replaceChildren(); this.contentEl.createEl("h2", { text: t("My reminders") });
    this.contentEl.createEl("p", { text: t("Your reminders. Acknowledging one archives it on all your devices after they sync; other members see only their own reminders.") });
    if (failure) { this.contentEl.createEl("p", { cls: "orbit-identity-inline-error", text: t(failure.message) }); return; }
    if (!rows.length) this.contentEl.createEl("p", { text: t("No pending reminders.") });
    const { runBusy } = require("../orbit-core/ui/loading");
    for (const row of rows.slice(0, DIALOG_MAX_ROWS)) {
      const item = this.contentEl.createDiv({ cls: "orbit-reminder" });
      item.createEl("h3", { text: row.title });
      item.createEl("p", { text: `${t(row.reason, { date: row.due ? dateText(row.due) : "" })}${row.due ? ` · ${row.due}` : ""}` });
      const error = item.createDiv({ cls: "orbit-identity-inline-error", attr: { role: "alert" } });
      const actions = item.createDiv({ cls: "orbit-ui-toolbar orbit-reminder-actions" });
      for (const [label, action, variant, name] of [["Open item", () => this.service.open(row), "", "open"], ["Acknowledge", () => this.service.acknowledge(row.id), "quiet", "acknowledge"]]) {
        const button = kit.button(actions, { label: t(label), variant, size: "small" });
        button.dataset.action = name;
        button.addEventListener("click", () => { error.setText(""); void runBusy(button, () => action()).then(() => this.render(), failure => error.setText(t(failure.message))); });
      }
    }
    if (rows.length > DIALOG_MAX_ROWS) this.contentEl.createEl("p", { text: t("Showing the first 200 reminders. Acknowledge reviewed items to see more.") });
  }
  onClose() { this.service.modals.delete(this); this.contentEl.replaceChildren(); this.renderedKey = null; }
}
module.exports = {
  ReminderService, collectReminders, computeReminders, LATE_CATEGORIES,
  openReminderTarget: (...args) => targets().openReminderTarget(...args),
  revealPage: (...args) => targets().revealPage(...args),
  revealSource: (...args) => targets().revealSource(...args),
  revealThread: (...args) => targets().revealThread(...args),
  REMINDERS_CHANGED, STORE_FIRST_LOAD_WAIT_MS, RECEIPT_WRITE_WAIT_MS, STORE_RETRY_MS, STORE_RETRY_MAX_MS, REFRESH_DELAY_MS, BOUNDARY_RECHECK_MAX_MS, DIALOG_MAX_ROWS,
};
