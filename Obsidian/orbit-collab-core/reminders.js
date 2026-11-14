"use strict";

const { Modal } = require("obsidian");
const { digest, mentions, archivedPath, protectedPath } = require("./markdown");
const { t } = require("../orbit-core/runtime/i18n");
const kit = require("./ui-kit");
const clean = record => record && !Object.keys(record.conflicts || {}).length;
const dateKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const DAY = 86400000;
const { reviewState, reviewRequester, waitsFor, OPTIONS: REVIEW_OPTIONS, MARKER: REVIEW_MARKER } = require("./review-state");
const { revealInNote, lineKey, blockKey } = require("./reveal");
const { decisionState } = require("../orbit-core/collab/decisions-tally");
const { dateText, ACCEPTANCE } = require("./notifications");
const { documentLifecycle, boundDecision, deletedThread } = require("../orbit-core/collab/notification-links");
const { AccountState } = require("./account-state");
const { taskRelated, mentionRelated, convertedMentions, assignedDocuments: assignedDocumentsOf } = require("./relevance");
// Receipts live in the account state (namespace "identity"), so every device of one account agrees: acknowledging on
// one device archives the reminder on all. Keys are `reminder.shown:<id>` and `reminder.ack:<id>`, values the time (ms).
const RECEIPT = Object.freeze({ shown: "reminder.shown:", acknowledged: "reminder.ack:" });
// A receipt of a reminder that is still listed is refreshed when it is this old, so retention never drops it while the
// reminder applies (an acknowledged reminder must not come back). Migration copies at most this many of each map.
const TOUCH_AFTER = 60 * DAY, MIGRATE_MAX = 5000, LEGACY_DAYS = 90;
const PENDING = Symbol("pending");
// Decision reminders follow the vote as every device computes it (core decisionState); nothing is written at a deadline.
// Under decision format 2 a vote that nobody, or fewer voters than its quorum, answered by its deadline runs on in steps
// of 3 days, and each step tells the tie-breaker. Once voting ended, the tie-breaker hears about a tie that waits for
// them (they can break it only under format 2, unless they own the vote) and, under format 1, about a vote nobody or too
// few answered; everyone else eligible, and the owner, hears that voting ended, never who won.
// A vote without a deadline ends only when its owner ends it: once every eligible member's vote counts, that is the
// owner's to-do (0.0.9). Its category is newer than the reminder inboxes of builds before 0.0.9, which reject unknown
// categories, so Identity lists it only to callers that accept it (`reminders.list` with `accept`).
const ALL_VOTED = "All votes are in: end the vote to record the result";
const LATE_CATEGORIES = Object.freeze(["decision-close"]);
const TIE = "Tied at the deadline: break the tie", TIE_LATER = "Tied at the deadline: you can break the tie once decision editing is switched on";
const UNANSWERED = Object.freeze({ empty: "No votes by the deadline: the vote waits until decision editing is switched on", quorum: "Too few voters by the deadline: the vote waits until decision editing is switched on" });
const EXTENDED = Object.freeze({ empty: "No votes by the deadline: the vote now runs until {date}", quorum: "Too few voters by the deadline: the vote now runs until {date}" });
const ENDED = "Voting has ended: open it to see the result";
// Decision format 2: "Other" leads a single-choice vote at its deadline, so its owner decides the outcome.
const OTHER = "Other leads at the deadline: decide the outcome";
const EDITED = "Edited after your vote: review it and vote again", VOIDED = "Your vote no longer counts after an edit: vote again";

function notReadyError() { return Object.assign(new Error(t("Local reminders are not ready.")), { notReady: true }); }

// Deterministic local inbox. Never sends watched note text to a network service.
// Reminder IDs are stable per subject (one per task assignment, vote, comment mention or review page), so a status,
// due-date or co-assignee change never repeats a banner. Task deadline keys renew daily on purpose; a vote's end, tie,
// unanswered deadline and deadline step are keyed by the deadline they concern.
// `bound(record)` names a document-bound decision of a deleted page (notifications.js boundDecision): it is archived by
// derivation, so it reminds nobody, like an archived decision, and neither do comment mentions in its frozen discussion.
function collectReminders({ actor, tasks = [], decisions = [], ballots = [], comments = [], members = [], documentTopic = () => null, pages = [], team = {}, bound = () => null, now = new Date() }) {
  if (!actor) return [];
  const today = dateKey(now), soon = new Date(now); soon.setDate(soon.getDate() + 3);
  const soonKey = dateKey(soon);
  // Pre-index records by ID and ballots by decision so large collaboration stores run in O(N) instead of O(N*M).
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
  // Whether an item concerns the actor follows the suite's one definition (relevance.js); the reminder rules below then
  // pick what the actor has to do about it.
  const rows = [], assignedDocuments = assignedDocumentsOf(tasks, actor);
  // Agent pages under review: reviewers act on pending and revised pages, the page's authors on requested changes.
  const reviews = pages.filter(page => typeof page?.path === "string").map(page => ({ page, info: reviewState(page.frontmatter) })).filter(({ info }) => info);
  const reviewed = new Set(reviews.filter(({ info }) => info.reviewers.includes(actor)).map(({ page }) => page.path));
  // A mention or request already turned into a task (sourceId), linked to an existing task (mentions) or turned into a
  // decision (taskId) is one to-do: the result's.
  const converted = new Set([...convertedMentions(tasks), ...decisions.map(r => r.values?.taskId).filter(Boolean)]);
  // A page's review decision is that review's vote: the page's review row is its one to-do. A page links it through
  // orbit_review_decision; an approved or out-of-scope page is recognized by the decision's own shape.
  const reviewDecisions = new Set(reviews.map(({ info }) => info.decisionId).filter(Boolean));
  const reviewOptions = REVIEW_OPTIONS.map(option => option.id).join(",");
  const reviewDecision = record => reviewDecisions.has(record.id) || (String(record.values.title || "").startsWith("审阅：")
    && (record.values.options || []).map(option => option.id).join(",") === reviewOptions);
  const add = (kind, record, reason, key, category, title = record.values.title, extra = {}) => rows.push({
    id: digest(JSON.stringify([actor, ...key])), kind, targetId: record.id, reason, category,
    title: title || t("Untitled"), sourcePath: record.source?.path || record.values.note || "", due: record.values.due || "", ...extra,
  });
  for (const record of tasks) {
    if (!clean(record) || record.values.archived) continue;
    const assigned = record.assignees || (record.values.assignee ? [record.values.assignee] : []), owner = record.values.owner;
    const candidate = ["mention", "request"].includes(record.nativeKind);
    // A mention or request reminds the people its own lines name, unless it became a task or decision; a block inside a
    // document assigned to the actor that does not name them repeats that assignment (relevance.js mentionRelated).
    if (candidate ? !mentionRelated(record, actor, { converted, assignedDocuments: record.source?.structure === "document" ? null : assignedDocuments }) : !taskRelated(record, actor)) continue;
    // A task submitted for acceptance (`in-review`, Board's 待验收) waits for its owner, not for its assignees: the owner
    // gets one to-do that Complete accepts, with the due date as context; the assignees' assignment and deadline
    // reminders end, because their part is handed in. A task without a known owner keeps reminding its assignees.
    const submitted = !candidate && record.values.status === "in-review" && typeof owner === "string" && owner !== "";
    if (submitted && owner === actor) add("task", record, ACCEPTANCE, [record.id, "acceptance"], "assignment");
    if (!candidate && !assigned.includes(actor)) continue;
    // An agent page that names the reader as reviewer shows one review row, not a second document review.
    if (record.source?.structure === "document" && record.values.documentReview && !reviewed.has(record.source.path)) add("task", record, "Document review pending", [record.id, "document-review"], "document-review");
    if (submitted || ["done", "canceled"].includes(record.values.status)) continue;
    const assignment = [record.id, "assignment"];
    if (candidate) add("task", record, record.nativeKind === "request" ? "Decision requested" : "Mentioned or assigned", assignment, record.nativeKind === "request" ? "decision-request-candidate" : "mention-candidate");
    else if (!record.values.due) add("task", record, "Deadline needs confirmation", assignment, "assignment");
    else if (record.values.due <= soonKey) { const reason = record.values.due < today ? "Overdue" : "Due soon"; add("task", record, reason, [record.id, reason, record.values.due, today], "deadline"); }
    else add("task", record, "Assigned to you", assignment, "assignment");
  }
  for (const record of decisions) {
    // An archived decision is frozen: no vote, draft or deadline reminder until its owner restores it.
    if (!clean(record) || record.archived || reviewDecision(record) || bound(record)) continue;
    const value = record.values;
    if (value.status === "draft" && value.owner === actor) add("decision", record, "Draft decision needs owner action", [record.id, "draft"], "draft");
    if (value.status !== "open") continue;
    // The tie-breaker is team.json's, else the owner; `due` is when voting ends (the effective deadline).
    const decisionBallots = ballotsByDecision.get(record.id) || [];
    const state = decisionState(record, decisionBallots, { team, now }), breaker = team.tieBreaker || value.owner, due = state.deadline;
    const eligible = !value.eligible?.length || value.eligible.includes(actor);
    if (state.phase === "ended") {
      // One reminder per member and end (a new end after an edit is announced again).
      if (state.waiting === "owner" && state.result?.other) {
        if (value.owner === actor) add("decision", record, OTHER, [record.id, "other", due], "decision-unanswered", value.title, { due });
      } else if (state.waiting && breaker === actor) {
        const tie = state.waiting === "tiebreak";
        add("decision", record, tie ? (team.decisionFormat === 2 || breaker === value.owner ? TIE : TIE_LATER) : UNANSWERED[state.result.empty ? "empty" : "quorum"],
          [record.id, tie ? "tie" : "unanswered", due], tie ? "decision-tie" : "decision-unanswered", value.title, { due });
      } else if ((value.owner === actor || eligible) && !(state.decidedBy === "tiebreak" && record.tiebreak?.actor === actor)) {
        add("decision", record, ENDED, [record.id, "ended", due], "decision-ended", value.title, { due });
      }
      continue;
    }
    // Each step that moved the deadline of a vote nobody (or too few) answered tells the tie-breaker (decision format 2).
    // While the deadline's grace period runs (decision format 2, `counting`) nothing is announced as ended or unanswered.
    if (!state.counting && state.extensions && state.unanswered && breaker === actor) add("decision", record, EXTENDED[state.unanswered], [record.id, "extended", due], "decision-unanswered", value.title, { due });
    if (value.owner === actor && !due && state.phase === "voting") {
      const voted = new Set(state.tally.ballots.filter(item => !item.preEdit).map(item => item.actor));
      const everyone = value.eligible?.length ? value.eligible : memberIds;
      if (everyone.length && everyone.every(login => voted.has(login))) add("decision", record, ALL_VOTED, [record.id, "close", state.tally.editedAt || ""], "decision-close", value.title);
    }
    if (!eligible) continue;
    const ballot = ballotsById.get(`${record.id}--${actor}`);
    if (!clean(ballot) || ballot.values.withdrawn) { add("decision", record, "Your vote is requested", [record.id, "vote"], "vote", value.title, { due }); continue; }
    // A ballot that an edit of the definition made void, or that predates the latest edit, asks for a new look and vote:
    // one reminder per edit.
    const tally = state.tally, lost = tally.void.some(item => item.actor === actor);
    if (lost || tally.ballots.some(item => item.actor === actor && item.preEdit)) add("decision", record, lost ? VOIDED : EDITED, [record.id, "edited", tally.editedAt], "decision-edited", value.title,
      { due, ...(value.owner !== actor ? { sender: value.owner } : {}) });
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
  // Changes requested on a page that names no member author (an agent page keeps `Author: []`): the to-do goes to the
  // owner of its review decision, the member whose agent asked for the review, so the open vote is never nobody's.
  // A reviewer who owns the decision asked for the review only when the decision existed before their first verdict: a
  // verdict on a page without one creates it together with that ballot (review.js decisionFor), owned by the reviewer.
  const requester = info => {
    const record = info.decisionId ? decisionsById.get(info.decisionId) || null : null;
    return clean(record) ? reviewRequester(info, record, ballotsById.get(`${record.id}--${record.values.owner}`)) : "";
  };
  for (const { page, info } of reviews) {
    const title = page.path.split("/").at(-1).replace(/\.md$/i, ""), base = { kind: "page", targetId: page.path, title, sourcePath: page.path, due: "", review: info.state, round: info.round };
    // The first round keeps the earlier reminder ID, so pages that waited before this change are not announced twice.
    // An agent wrote the page and asked for its review (or re-review), so these rows carry `agent: true`; a request for
    // changes is the reviewer's own step and does not.
    if (info.reviewers.includes(actor) && info.state === "pending") rows.push({ id: digest(JSON.stringify([actor, "page", page.path, ...(info.round > 1 ? [info.round] : [])])), reason: "Agent page waits for your review", category: "page-review", ...base, agent: true });
    else if (info.reviewers.includes(actor) && info.state === "revised") rows.push({ id: digest(JSON.stringify([actor, "page-revised", page.path, info.round])), reason: "Revised page waits for your re-review", category: "page-rereview", ...base, agent: true });
    else if (info.state === "changes-requested" && waitsFor(info, actor, requester(info))) rows.push({ id: digest(JSON.stringify([actor, "page-changes", page.path, info.round])), reason: "Changes were requested on your page", category: "page-revise", ...base });
  }
  return rows;
}

// One click, one place (the suite's navigation matrix): a page opens at its review banner, else its top; a mention at its
// block; a document thread at its passage with the margin card; a task or decision in its details, scrolled to the comment
// that the reminder is about. Every path resolves after the target is on screen, or throws a short user-facing message.
const CANDIDATE_CATEGORIES = new Set(["mention-candidate", "decision-request-candidate"]);
const pluginApi = (app, id) => { const api = app.plugins?.plugins?.[id]?.api; return api?.version === 1 ? api : null; };
const OPEN = { "orbit-board": ["openTask", "Enable Orbit Board to open this task."], "orbit-decisions": ["openDecision", "Enable Orbit Decisions to open this decision."] };
async function openDetails(app, id, targetId, options) {
  const [method, missing] = OPEN[id], api = pluginApi(app, id);
  if (typeof api?.[method] !== "function") throw new Error(t(missing));
  return api[method](targetId, options);
}
// Every reveal helper takes the reveal options last ({ newLeaf, leaf, focus, flashMs }; Orbit Notify passes the leaf it
// opens rows in) and forwards them to revealInNote and to Orbit Comments' api.reveal.
// A page at its agent review banner (a callout on its first body line), else at its first line.
async function revealPage(app, path, options) {
  const file = app.vault.getAbstractFileByPath(path);
  let line;
  try { const lines = file ? (await app.vault.cachedRead(file)).replace(/\r\n?/g, "\n").split("\n") : []; const index = lines.findIndex(text => text.startsWith(REVIEW_MARKER)); if (index >= 0) line = index; }
  catch { line = undefined; }
  return revealInNote(app, { path, line }, options);
}
// A scanned block (a mention or request candidate's source): its block ID, else its content, else its recorded line.
function revealSource(app, source, options) {
  const text = typeof source.text === "string" ? source.text : "", first = text.split("\n").find(line => line.trim()) || "";
  return revealInNote(app, { path: source.path, line: source.line, endLine: source.endLine, blockId: source.blockId || "", lineKey: first ? lineKey(first) : "", blockKey: text ? blockKey(text) : "" }, options);
}
// A document thread: Orbit Comments reveals the passage and opens its margin card; without that API the thread's proven
// location (Identity's CommentsService) or, failing that, the recorded page still opens.
async function revealThread(app, { topicId, commentId = "", comments = null, path = "", line } = {}, options) {
  const api = pluginApi(app, "orbit-comments");
  let failure = null;
  if (typeof api?.reveal === "function") {
    try { const result = await api.reveal({ ...(options || {}), topicId, commentId }); if (result?.ok !== false) return result; }
    catch (error) { failure = error; }
  }
  let location = null;
  try { location = comments?.location?.(topicId) || null; } catch { location = null; }
  const at = location?.path || path;
  if (!at) throw failure || new Error(t("Enable Orbit Comments to open this comment."));
  if (location?.status === "attached" && location.to > location.from) return revealInNote(app, { path: at, from: location.from, to: location.to, line: location.line }, options);
  return revealInNote(app, { path: at, line: Number.isInteger(location?.line) ? location.line : line }, options);
}
function resolveMovedPage(app, path, moves) {
  if (typeof path !== "string" || !path) return "";
  let current = path;
  if (!app?.vault?.getAbstractFileByPath?.(current) && typeof moves?.resolve === "function") {
    try { const next = moves.resolve(current); if (typeof next === "string" && next) current = next; } catch { /* Keep stored path. */ }
  }
  return archivedPath(current, app) || protectedPath(current) ? "" : current;
}
// A reminder row (collectReminders, or Notify's own rows of the same shape) opened by the matrix. get(kind, id) reads the
// journal; comments is Identity's CommentsService for the thread fallback; `options` are the reveal options of a page or
// a thread (also read from the second argument's `newLeaf` and `leaf` when no fourth argument is given).
async function openReminderTarget(app, row, { get = () => null, comments = null, moves = null, newLeaf, leaf } = {}, options = undefined) {
  const reveal = options ?? (newLeaf !== undefined || leaf ? { ...(newLeaf !== undefined ? { newLeaf } : {}), ...(leaf ? { leaf } : {}) } : undefined);
  const extra = row.commentId ? { commentId: row.commentId } : undefined;
  if (row.kind === "page") {
    const target = resolveMovedPage(app, row.targetId, moves);
    if (!target) throw new Error(t("This page is no longer available."));
    return revealPage(app, target, reveal);
  }
  if (row.kind === "document") return revealThread(app, { topicId: row.targetId, commentId: row.commentId || "", comments, path: row.sourcePath || "" }, reveal);
  if (row.kind === "decision") return openDetails(app, "orbit-decisions", row.targetId, extra);
  if (row.kind === "task") {
    let record = null; try { record = get("task", row.targetId); } catch { record = null; }
    if (CANDIDATE_CATEGORIES.has(row.category)) {
      if (!record?.source?.path) throw new Error(t("This mention is no longer available."));
      return revealSource(app, record.source, reveal);
    }
    if (row.category === "document-review" && record?.source?.path) return revealPage(app, record.source.path, reveal);
    return openDetails(app, "orbit-board", row.targetId, extra);
  }
  throw new Error(t("Enable the matching collaboration plugin to open this reminder."));
}

class ReminderService {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app; this.disposed = false; this.started = false;
    this.state = { schema: 1, shown: {}, acknowledged: {} }; this.queue = Promise.resolve(); this.modals = new Set();
    // The account store of the current actor (null while there is none or it cannot open), ready once loaded.
    this.store = null; this.storeActor = undefined; this.storeReady = false; this.legacyBlocked = false;
  }
  get path() { return `${this.app.vault.configDir}/plugins/orbit-identity/reminders.json`; }
  // The receipts this device kept before they moved to the account (reminders.json) are read once: they seed the
  // account state and still count as receipts. An unreadable or invalid file is left as it is (never rewritten) and
  // reported; reminders keep working.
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
    for (const event of ["orbit-workspace:changed", "orbit-collab:changed", "orbit-identity:changed", "orbit-comments:changed", "orbit-identity:lifecycle"]) this.plugin.registerEvent(this.app.workspace.on(event, () => {
      // Immediately replace stale actor/scope content, even if the next poll fails.
      for (const modal of this.modals) modal.render();
      this.schedule();
    }));
    // Orbit Notify says when it loads and unloads (and after each of its refreshes): the fallback count follows at once.
    this.plugin.registerEvent(this.app.workspace.on("orbit-notify:changed", () => { this.syncVisibility(); this.schedule(); }));
    // Review requests live in front matter, which can change before the workspace rescans the page.
    const reviews = this.app.metadataCache?.on?.("changed", (file, _data, cache) => { if (cache?.frontmatter && Object.hasOwn(cache.frontmatter, "orbit_reviewers")) this.schedule(); });
    if (reviews) this.plugin.registerEvent(reviews);
    this.plugin.registerInterval(setInterval(() => this.schedule(), 60000));
    this.status = this.plugin.addStatusBarItem();
    this.status.addClass?.("orbit-identity-reminders"); this.syncVisibility();
    this.status.setAttribute("role", "button"); this.status.setAttribute("tabindex", "0");
    this.plugin.registerDomEvent(this.status, "click", () => { void this.show().catch(error => this.plugin.notifyError(error)); });
    this.plugin.registerDomEvent(this.status, "keydown", event => {
      if (["Enter", " "].includes(event.key)) { event.preventDefault(); void this.show().catch(error => this.plugin.notifyError(error)); }
    });
    this.schedule();
  }
  // Orbit Notify owns the status bar's to-do count while it runs (its api is set at load and cleared at unload); this
  // count is the fallback for a vault without Notify.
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
    this.accountStore(); // Follows an actor change before receipts are read.
    const api = this.plugin.api;
    const tasks = api.list("task").filter(record => !record.source || this.plugin.workspaceService.allowedSource(record.source.path));
    // A deleted page reminds nobody: its review rows leave with its front matter, and its threads and document-bound
    // decisions are archived by derivation while it stays deleted (Orbit Identity's documentLifecycle).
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
      if (!doc || !this.plugin.workspaceService.allowedSource(doc.source.path)) return null;
      return { ...root, source: doc.source, values: { ...root.values, title: doc.source.path.split("/").at(-1).replace(/\.md$/i, "") } };
    };
    return collectReminders({ actor: api.getActor(), tasks, decisions: api.list("decision"), ballots: api.list("ballot"), comments: api.list("comment"), members: api.getMembers(), documentTopic, pages: this.reviewPages(),
      team: api.team?.() || {}, bound })
      .map(row => ({ ...row, acknowledged: Boolean(this.receipt("acknowledged", row.id)) }));
  }
  // Candidates come only from pages that the last workspace scan allowed; each match is rechecked before it becomes
  // a reminder. Only cached front matter is consulted, never file contents.
  reviewPages() {
    const workspace = this.plugin.workspaceService, cache = this.app.metadataCache, pages = [];
    for (const doc of workspace.documents?.values?.() || []) {
      const path = doc?.source?.path, file = doc?.file, frontmatter = file && file.path === path ? cache?.getFileCache?.(file)?.frontmatter : null;
      if (frontmatter?.origin !== "agent" || frontmatter.status !== "review" || !Object.hasOwn(frontmatter, "orbit_reviewers")) continue;
      if (this.app.vault.getAbstractFileByPath(path) !== file || !workspace.allowedSource(path) || archivedPath(path, this.app)) continue;
      const keep = ["origin", "status", "orbit_reviewers", "orbit_review", "orbit_review_round", "orbit_review_decision", "Author", "orbit_author"];
      pages.push({ path, frontmatter: Object.fromEntries(keep.filter(key => Object.hasOwn(frontmatter, key)).map(key => [key, frontmatter[key]])) });
    }
    return pages;
  }
  // While Orbit Notify runs it lists the reminders itself (reminders.list keeps their receipts alive) and this count is
  // hidden, so nothing is computed here unless this service's own dialog is open.
  schedule() {
    if (this.disposed || !this.started) return;
    if (this.notifyRunning() && !this.modals.size) { clearTimeout(this.timer); this.syncVisibility(); return; }
    clearTimeout(this.timer); this.timer = setTimeout(() => { void this.refresh().catch(error => {
      this.lastError = error.message;
      this.syncVisibility(); this.status?.setText(t("Reminders unavailable"));
      this.status?.setAttribute("title", error.message);
      for (const modal of this.modals) modal.render();
    }); }, 500);
  }
  // The account store for the current actor: the store once loaded, PENDING while it loads, null when there is no actor
  // or no device ID (receipts then stay in reminders.json, as before). A new actor gets a new store.
  accountStore() {
    if (this.disposed) return null;
    let actor = null;
    try { actor = this.plugin.getActor?.() || null; } catch { actor = null; }
    if (this.storeActor !== actor) this.openStore(actor);
    return this.store ? (this.storeReady ? this.store : PENDING) : null;
  }
  openStore(actor) {
    const old = this.store;
    Object.assign(this, { store: null, storeReady: false, storeActor: actor });
    if (old) void old.dispose();
    let device = null;
    try { device = this.plugin.deviceId?.() || null; } catch { device = null; }
    if (!actor || !device || !this.app?.vault) return;
    let store;
    // The first-run guide's mark (guide.js) shares this store and never expires.
    try { store = new AccountState(this.app, { login: actor, namespace: "identity", device, forever: ["onboarding.v1"], onChange: () => this.remoteChanged() }); }
    catch (error) { console.error("Orbit reminders", error); return; }
    this.store = store;
    void store.load().then(() => {
      if (this.store !== store || this.disposed) return;
      this.migrate(store, device);
      this.storeReady = true;
      this.remoteChanged();
    }).catch(error => console.error("Orbit reminders", error));
  }
  // Copies this device's earlier receipts into its own account file once (values keep their times; entries older than
  // the old 90-day limit are dropped, so a later rerun never revives anything).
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
  // Another device of the account changed receipts (or the store finished loading): show it everywhere at once.
  remoteChanged() {
    if (this.disposed) return;
    for (const modal of this.modals) modal.render();
    this.schedule();
    this.plugin.changed?.(true);
  }
  // When a receipt was written (ms), else 0: the account's once its store is ready (the migration copied this device's
  // earlier receipts into it), else this device's earlier file. reminders.json therefore stops counting after the
  // migration, and the cleanup command may remove it then.
  receipt(kind, id) {
    const store = this.storeReady ? this.store : null;
    if (store) { const value = store.get(RECEIPT[kind] + id); return Number.isFinite(value) ? value : 0; }
    return this.state[kind]?.[id] || 0;
  }
  // Whether this device's reminders.json is no longer needed: the account store holds this device's migration marker.
  legacyRetired() {
    let device = null;
    try { device = this.plugin.deviceId?.() || null; } catch { device = null; }
    return Boolean(device && this.storeReady && this.store?.has(`reminders.migrated:${device}`));
  }
  // Records receipts. While the store loads, shown receipts wait for the next refresh; an acknowledgement waits for it.
  async record(kind, ids, { wait = false } = {}) {
    let store = this.accountStore();
    if (store === PENDING) {
      if (!wait) return false;
      const pending = this.store;
      await pending.load();
      store = this.store === pending && this.storeReady ? pending : this.accountStore();
      if (store === PENDING) throw notReadyError();
    }
    const time = Date.now();
    if (store) {
      store.setMany(Object.fromEntries(ids.map(id => [RECEIPT[kind] + id, time])));
      if (wait) await store.flush();
      return true;
    }
    for (const id of ids) this.state[kind][id] = time;
    await this.save();
    return true;
  }
  // Keeps receipts of reminders that are still listed from expiring (at most one write per key in TOUCH_AFTER).
  keepAlive(rows) {
    const store = this.storeReady ? this.store : null, now = Date.now();
    if (!store) return;
    for (const row of rows) for (const prefix of Object.values(RECEIPT)) {
      const key = prefix + row.id;
      if (store.has(key) && now - store.stamp(key) > TOUCH_AFTER) store.touch(key);
    }
  }
  // Fallback only (no actor store): this device's reminders.json, never rewritten when it was invalid.
  save() {
    // An invalid earlier file is kept for review: receipts then stay in memory for this session.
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
    const unseen = pending.filter(row => !this.receipt("shown", row.id));
    if (!unseen.length) return;
    // Show a persistent local status, not a new popup on each synchronization cycle.
    this.status?.setAttribute("title", t("Orbit: {count} new reminder(s). Open Show my reminders to review them.", { count: unseen.length }));
    await this.record("shown", unseen.map(row => row.id));
  }
  async acknowledge(id) {
    const row = this.list().find(item => item.id === id);
    if (!row) throw new Error(t("Reminder changed or disappeared; refresh before acknowledging it."));
    await this.record("acknowledged", [id], { wait: true }); this.schedule();
    // deviceLocal: false once the receipt is the account's (every device of this login), true on the reminders.json fallback.
    return { id, acknowledged: true, deviceLocal: !this.store };
  }
  async open(row) {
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
    // The matrix never opens a sidebar: a thread opens at its passage, a task or decision in its details.
    await openReminderTarget(this.app, current, { get: (kind, id) => this.plugin.api.get(kind, id), comments: this.plugin.commentsService, moves: this.plugin?.moves });
  }
  async show() {
    // Diagnostics render inside the inbox instead of a toast; only an unloaded service refuses.
    if (this.disposed || !this.started) throw notReadyError();
    // Orbit Notify's sidebar inbox replaces the modal when it is enabled.
    const notify = this.app.plugins?.plugins?.["orbit-notify"]?.api;
    if (notify?.version === 1 && typeof notify.open === "function") { await notify.open(); return; }
    const modal = new ReminderModal(this); this.modals.add(modal); modal.open();
  }
  dispose() {
    this.disposed = true; clearTimeout(this.timer);
    if (this.store) { void this.store.dispose(); this.store = null; this.storeReady = false; }
    for (const modal of [...this.modals]) modal.close(); this.status?.remove();
  }
}
class ReminderModal extends Modal {
  constructor(service) { super(service.app); this.service = service; }
  onOpen() { this.render(); }
  render() {
    this.contentEl.replaceChildren(); this.contentEl.createEl("h2", { text: t("My reminders") });
    this.contentEl.createEl("p", { text: t("Your reminders. Acknowledging one archives it on all your devices after they sync; other members see only their own reminders.") });
    let rows;
    // Ordered as Orbit Notify orders its to-dos, without its per-device arrival times: overdue first, then by due date
    // and title (0.1.0).
    const late = row => row.reason === "Overdue" || row.category === "expired";
    try {
      rows = this.service.list().filter(row => !row.acknowledged)
        .sort((a, b) => Number(late(b)) - Number(late(a)) || String(a.due || "9").localeCompare(String(b.due || "9")) || String(a.title).localeCompare(String(b.title)));
    }
    catch (error) { this.contentEl.createEl("p", { cls: "orbit-identity-inline-error", text: t(error.message) }); return; }
    if (!rows.length) this.contentEl.createEl("p", { text: t("No pending reminders.") });
    // Bound the DOM without marking hidden entries as read.
    for (const row of rows.slice(0, 200)) {
      const item = this.contentEl.createDiv({ cls: "orbit-reminder" });
      item.createEl("h3", { text: row.title });
      // A decision reason may name when voting now ends ({date}, the row's due time).
      item.createEl("p", { text: `${t(row.reason, { date: row.due ? dateText(row.due) : "" })}${row.due ? ` · ${row.due}` : ""}` });
      const error = item.createDiv({ cls: "orbit-identity-inline-error", attr: { role: "alert" } });
      // Small kit buttons in a kit row (orbit-ui-toolbar keeps them 8px apart): opening is the alternative, acknowledging
      // the quiet step. A list of reminders has no single primary action.
      const actions = item.createDiv({ cls: "orbit-ui-toolbar orbit-reminder-actions" });
      for (const [label, action, variant] of [["Open item", () => this.service.open(row), ""], ["Acknowledge", () => this.service.acknowledge(row.id), "quiet"]]) {
        const button = kit.button(actions, { label: t(label), variant, size: "small" });
        button.addEventListener("click", () => { button.disabled = true; error.setText(""); void action().then(() => this.render()).catch(failure => { button.disabled = false; error.setText(t(failure.message)); }); });
      }
    }
    if (rows.length > 200) this.contentEl.createEl("p", { text: t("Showing the first 200 reminders. Acknowledge reviewed items to see more.") });
  }
  onClose() { this.service.modals.delete(this); this.contentEl.replaceChildren(); }
}
module.exports = { ReminderService, collectReminders, openReminderTarget, revealPage, revealSource, revealThread, LATE_CATEGORIES };
