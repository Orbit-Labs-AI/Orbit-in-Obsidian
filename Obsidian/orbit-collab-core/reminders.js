"use strict";

const { Modal } = require("obsidian");
const { digest, mentions, archivedPath } = require("./markdown");
const { t } = require("../orbit-core/runtime/i18n");
const kit = () => require("./ui-kit");
const { reviewState, reviewRequester, waitsFor } = require("./review-state");
const { decisionState } = require("../orbit-core/collab/decisions-tally");
const { isReviewDecision, VOTE_GRACE_MS } = require("../orbit-core/collab/core-constants");
const { dateText, ACCEPTANCE } = require("./notifications");
const { documentLifecycle, boundDecision, deletedThread } = require("../orbit-core/collab/notification-links");
const { AccountState } = require("./account-state");
const { taskRelated, mentionRelated, convertedMentions, decisionTodos, assignedDocuments: assignedDocumentsOf } = require("./relevance");
const restarts = () => require("./restarts");
const targets = () => require("./reminder-targets");

const clean = r => r && !Object.keys(r.conflicts || {}).length;
const dateKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const DAY = 864e5;
const RECEIPT = Object.freeze({ shown: "reminder.shown:", acknowledged: "reminder.ack:" });
const TOUCH_AFTER = 60 * DAY, MIGRATE_MAX = 5000, LEGACY_DAYS = 90, PENDING = Symbol("pending");
const LATE_CATEGORIES = Object.freeze(["decision-close"]);
const STORE_FIRST_LOAD_WAIT_MS = 300, HISTORY_LIMIT = 200, HISTORY_DELAY_MS = 1000, RECEIPT_WRITE_WAIT_MS = 10000;
const STORE_RETRY_MS = 30000, STORE_RETRY_MAX_MS = 600000, REFRESH_DELAY_MS = 500, BOUNDARY_RECHECK_MAX_MS = 15 * 60000, DIALOG_MAX_ROWS = 200;
const REMINDERS_CHANGED = "orbit-reminders:changed", ONBOARDING_KEY = "onboarding.v1";
const SERVICE_EVENTS = Object.freeze(["orbit-workspace:changed", "orbit-collab:changed", "orbit-identity:changed", "orbit-comments:changed", "orbit-identity:lifecycle"]);
const INPUT_EVENTS = Object.freeze(["orbit-moves:changed", "orbit-reviews:changed"]);
const VAULT_EVENTS = Object.freeze(["create", "delete", "rename"]);
const REVIEW_KEYS = Object.freeze(["origin", "status", "orbit_reviewers", "orbit_review", "orbit_review_round", "orbit_review_decision", "Reviewer", "Author", "orbit_author"]);

const UNANSWERED = Object.freeze({
  empty: "No votes by the deadline: the vote waits until decision editing is switched on",
  quorum: "Too few voters by the deadline: the vote waits until decision editing is switched on",
});
const EXTENDED = Object.freeze({
  empty: "No votes by the deadline: the vote now runs until {date}",
  quorum: "Too few voters by the deadline: the vote now runs until {date}",
});
const DEC_REASON = Object.freeze({
  other: "Other leads at the deadline: decide the outcome",
  ended: "Voting has ended: open it to see the result",
  close: "All votes are in: end the vote to record the result",
  vote: "Your vote is requested",
  voided: "Your vote no longer counts after an edit: vote again",
  edited: "Edited after your vote: review it and vote again",
});

function decisionReason(todo, state, team, value) {
  if (DEC_REASON[todo.variant]) return DEC_REASON[todo.variant];
  if (todo.variant === "tie") {
    return team.decisionFormat === 2 || (team.tieBreaker || value.owner) === value.owner
      ? "Tied at the deadline: break the tie"
      : "Tied at the deadline: you can break the tie once decision editing is switched on";
  }
  if (todo.variant === "unanswered") return UNANSWERED[state.result.empty ? "empty" : "quorum"];
  if (todo.variant === "extended") return EXTENDED[state.unanswered];
  return "Draft decision needs owner action";
}
const notReadyError = () => Object.assign(new Error(t("Local reminders are not ready.")), { notReady: true });
const msgOf = e => e?.message || String(e);
const openLegacyReview = fm => fm?.origin === "agent" && fm.status === "review" && Object.hasOwn(fm, "orbit_reviewers");
const unrefTimer = tm => { tm?.unref?.(); return tm; };
function settledWithin(promise, ms) {
  let tm = null;
  return Promise.race([promise, new Promise(r => { tm = unrefTimer(setTimeout(r, ms)); })]).finally(() => clearTimeout(tm));
}
const rowsKey = rows => rows.map(r => `${r.id}:${r.reason}`).join(",");
const receiptKeys = keys => !keys || typeof keys[Symbol.iterator] !== "function" || [...keys].some(k => typeof k !== "string" || k.startsWith("reminder."));
const workspaceMatters = d => !d || typeof d !== "object" || d.records === null || d.documents === null || Boolean(d.records?.changed?.length || d.records?.removed?.length || d.documents?.removed?.length);

const REMINDER_ID_CACHE = new Map(), REMINDER_ID_MAX = 8192, COMMENT_MENTIONS = new WeakMap();
function reminderId(actor, key) {
  let k = typeof actor === "string" && !actor.includes("\x1f") ? actor : null;
  if (k !== null) {
    for (let i = 0; i < key.length; i++) {
      const part = key[i];
      if (typeof part === "string" && !part.includes("\x1f")) k += `\x1fs:${part}`;
      else if (typeof part === "number" && Number.isFinite(part)) k += `\x1fn:${part}`;
      else { k = null; break; }
    }
  }
  if (k !== null) {
    const hit = REMINDER_ID_CACHE.get(k);
    if (hit) return hit;
    const id = digest(JSON.stringify([actor, ...key]));
    if (REMINDER_ID_CACHE.size >= REMINDER_ID_MAX) REMINDER_ID_CACHE.clear();
    REMINDER_ID_CACHE.set(k, id);
    return id;
  }
  return digest(JSON.stringify([actor, ...key]));
}
function membersSignature(members) {
  let out = "";
  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    out += `${i ? "\x1e" : ""}${m?.id || ""}\x1f${m?.label || ""}\x1f${Array.isArray(m?.aliases) ? m.aliases.join(",") : ""}`;
  }
  return out;
}

function computeReminders({
  actor, tasks = [], decisions = [], ballots = [], comments = [], members = [],
  documentTopic = () => null, pages = [], team = {}, bound = () => null, history = () => null, now = new Date(),
}) {
  if (!actor) return { rows: [], nextChangeAt: Infinity };
  const rst = restarts(), mSig = membersSignature(members);
  const today = dateKey(now), soon = new Date(now); soon.setDate(soon.getDate() + 3);
  const soonKey = dateKey(soon), nowMs = now.getTime();
  let nextChangeAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const changesAt = at => { if (Number.isFinite(at) && at > nowMs && at < nextChangeAt) nextChangeAt = at; };
  const tasksById = new Map(), decsById = new Map(), ballotsById = new Map(), ballotsByDec = new Map();
  for (const r of tasks) if (r?.id) tasksById.set(r.id, r);
  for (const r of decisions) if (r?.id) decsById.set(r.id, r);
  for (const r of ballots) {
    if (!r?.id) continue;
    ballotsById.set(r.id, r);
    const dId = r.values?.decisionId || String(r.id).split("--")[0];
    if (dId) { let b = ballotsByDec.get(dId); if (!b) ballotsByDec.set(dId, (b = [])); b.push(r); }
  }
  const memberIds = members.filter(m => m && m.agent !== true && m.id && m.id !== "agent").map(m => m.id);
  const rows = [], assignedDocs = assignedDocumentsOf(tasks, actor);
  const reviews = pages.filter(p => typeof p?.path === "string").map(p => ({ page: p, info: p.info || reviewState(p.frontmatter) })).filter(({ info }) => info);
  const reviewed = new Set(reviews.filter(({ info }) => info.reviewers.includes(actor)).map(({ page }) => page.path));
  const converted = new Set([...convertedMentions(tasks), ...decisions.map(r => r.values?.taskId).filter(Boolean)]);
  const reviewDecs = new Set(reviews.map(({ info }) => info.decisionId).filter(Boolean));
  const isRevDec = r => reviewDecs.has(r.id) || isReviewDecision(r.values);
  const add = (kind, rec, reason, key, category, title = rec.values.title, extra = {}) => rows.push({
    id: reminderId(actor, key), kind, targetId: rec.id, reason, category,
    title: title || t("Untitled"), sourcePath: rec.source?.path || rec.values.note || "", due: rec.values.due || "", ...extra,
  });

  for (const rec of tasks) {
    if (!clean(rec) || rec.values.archived) continue;
    const assigned = rec.assignees || (rec.values.assignee ? [rec.values.assignee] : []), owner = rec.values.owner, createdBy = rec.values.createdBy;
    const cand = rec.nativeKind === "mention" || rec.nativeKind === "request";
    if (cand ? !mentionRelated(rec, actor, { converted, assignedDocuments: rec.source?.structure === "document" ? null : assignedDocs }) : !taskRelated(rec, actor)) continue;
    const submitted = !cand && rec.values.status === "in-review" && (typeof owner === "string" && owner !== "" || typeof createdBy === "string" && createdBy !== "");
    let starts = null;
    const since = cat => {
      if (cand) return {};
      const list = Array.isArray(rec.history) && rec.history.length ? null : history(rec.id);
      starts ||= rst.taskStartsOf(rec, actor, list);
      return rst.sinceField(rst.taskSince(starts, cat));
    };
    if (submitted && (owner === actor || createdBy === actor)) add("task", rec, ACCEPTANCE, [rec.id, "acceptance"], "assignment", undefined, since("assignment"));
    if (!cand && !assigned.includes(actor)) continue;
    if (rec.source?.structure === "document" && rec.values.documentReview && !reviewed.has(rec.source.path)) {
      add("task", rec, "Document review pending", [rec.id, "document-review"], "document-review", undefined, since("document-review"));
    }
    if (submitted || rec.values.status === "done" || rec.values.status === "canceled") continue;
    const assignKey = [rec.id, "assignment"];
    if (cand) {
      const reason = rec.nativeKind === "request" ? "Decision requested" : "Mentioned or assigned";
      const cat = rec.nativeKind === "request" ? "decision-request-candidate" : "mention-candidate";
      add("task", rec, reason, assignKey, cat);
    } else if (!rec.values.due) {
      add("task", rec, "Deadline needs confirmation", assignKey, "assignment", undefined, since("assignment"));
    } else if (rec.values.due <= soonKey) {
      const reason = rec.values.due < today ? "Overdue" : "Due soon";
      add("task", rec, reason, [rec.id, reason, rec.values.due, today], "deadline", undefined, since("deadline"));
    } else {
      add("task", rec, "Assigned to you", assignKey, "assignment", undefined, since("assignment"));
    }
  }
  for (const rec of decisions) {
    if (!clean(rec) || rec.archived || isRevDec(rec) || bound(rec)) continue;
    const v = rec.values, st = v.status === "open" ? decisionState(rec, ballotsByDec.get(rec.id) || [], { team, now }) : null;
    if (st) changesAt(Date.parse(st.deadline || "") + (st.counting ? VOTE_GRACE_MS : 0));
    const start = rst.decisionStart(rec);
    for (const todo of decisionTodos(rec, st, actor, { team, memberIds, ballot: ballotsById.get(`${rec.id}--${actor}`) || null })) {
      const reason = decisionReason(todo, st, team, v), since = rst.sinceField(rst.decisionSince(start, todo.category, st?.tally?.editedAt));
      add("decision", rec, reason, [rec.id, ...todo.key], todo.category, v.title, todo.category === "draft" || todo.category === "decision-close" ? since
        : { due: todo.due, ...(todo.category === "decision-edited" && v.owner !== actor ? { sender: v.owner } : {}), ...since });
    }
  }
  for (const rec of comments) {
    const text = rec?.values?.text || "";
    if (!clean(rec) || rec.values.deleted || rec.values.owner === actor || !text.includes("@")) continue;
    let mentioned = COMMENT_MENTIONS.get(rec);
    if (!mentioned || mentioned.text !== text || (mentioned.members !== members && mentioned.mSig !== mSig)) {
      mentioned = { text, members, mSig, ids: mentions(text, members) };
      COMMENT_MENTIONS.set(rec, mentioned);
    }
    if (!mentioned.ids.includes(actor)) continue;
    const dec = rec.values.decisionId ? decsById.get(rec.values.decisionId) : undefined;
    const task = rec.values.taskId ? tasksById.get(rec.values.taskId) : undefined;
    const doc = rec.values.documentId ? documentTopic(rec) : null;
    const topic = dec || task || doc;
    if (!clean(topic) || (dec && bound(dec))) continue;
    add(dec ? "decision" : doc ? "document" : "task", topic, "Mentioned in a comment", [rec.id, "comment-mention"], "comment-mention", topic.values.title, { sender: rec.values.owner, commentId: rec.id });
  }
  const reqOf = info => { const r = info.decisionId ? decsById.get(info.decisionId) || null : null; return clean(r) ? reviewRequester(info, r, ballotsById.get(`${r.id}--${r.values.owner}`)) : ""; };
  for (const { page, info } of reviews) {
    const title = page.path.split("/").at(-1).replace(/\.md$/i, "");
    const base = { kind: "page", targetId: page.path, title, sourcePath: page.path, due: "", review: info.state, round: info.round, ...(info.round > 1 && info.since ? { since: info.since } : {}) };
    if (info.reviewers.includes(actor) && info.state === "pending") {
      rows.push({
        id: reminderId(actor, ["page", page.path, ...(info.round > 1 ? [info.round] : [])]),
        reason: "Agent page waits for your review", category: "page-review", ...base, agent: true,
      });
    } else if (info.reviewers.includes(actor) && info.state === "revised") {
      rows.push({
        id: reminderId(actor, ["page-revised", page.path, info.round]),
        reason: "Revised page waits for your re-review", category: "page-rereview", ...base, agent: true,
      });
    } else if (info.state === "changes-requested" && waitsFor(info, actor, reqOf(info))) {
      rows.push({
        id: reminderId(actor, ["page-changes", page.path, info.round]),
        reason: "Changes were requested on your page", category: "page-revise", ...base,
      });
    }
  }
  return { rows, nextChangeAt };
}
const collectReminders = input => computeReminders(input).rows;

class ReminderService {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, disposed: false, started: false, state: { schema: 1, shown: {}, acknowledged: {} },
      queue: Promise.resolve(), modals: new Set(), store: null, storeActor: undefined, storeReady: false, legacyBlocked: false,
      storeDevice: null, storeLoading: null, storeFailures: 0, storeRetryTimer: null, timer: null, boundaryTimer: null,
      listing: null, inputsEpoch: 0, reviewPaths: new Set(), reported: new Set(),
      histories: new Map(), historyWanted: new Set(), historyLoading: null, historyTimer: null, historyWatch: null,
    });
  }
  get path() { return `${this.app.vault.configDir}/plugins/orbit-identity/reminders.json`; }
  async readLegacy() {
    const adapter = this.app.vault.adapter;
    try {
      if (!await adapter.exists(this.path)) return;
      const st = JSON.parse(await adapter.read(this.path));
      if (
        st.schema !== 1
        || ![st.shown, st.acknowledged].every(
          m => m && typeof m === "object" && !Array.isArray(m) && Object.entries(m).every(([id, tm]) => /^[a-f0-9]{64}$/.test(id) && Number.isFinite(tm)),
        )
      ) throw new Error("invalid");
      this.state = st;
      this.plugin.setIssue?.("reminder-receipts", null);
    } catch {
      this.legacyBlocked = true;
      this.plugin.setIssue?.(
        "reminder-receipts",
        new Error(t("Orbit could not read the earlier reminder receipts in {path}, so they were not moved to your account; the file is kept as it is.", { path: this.path })),
      );
    }
  }
  async start() {
    if (this.started || this.disposed) return;
    await this.readLegacy();
    if (this.disposed) return;
    this.started = true;
    const listen = (src, ev, fn) => { const ref = src?.on?.(ev, fn); if (ref) this.plugin.registerEvent(ref); };
    for (const ev of SERVICE_EVENTS) listen(this.app.workspace, ev, d => {
      if (ev !== "orbit-workspace:changed" || workspaceMatters(d)) this.inputsEpoch++;
      for (const m of this.modals) m.render();
      this.schedule();
    });
    for (const ev of INPUT_EVENTS) listen(this.app.workspace, ev, () => this.inputsChanged());
    for (const ev of VAULT_EVENTS) listen(this.app.vault, ev, () => this.inputsChanged());
    listen(this.app.workspace, "orbit-notify:changed", () => { this.syncVisibility(); this.schedule(); });
    listen(this.app.metadataCache, "changed", (file, _d, cache) => {
      if (this.reviewPaths.has(file?.path) || (cache?.frontmatter && (Object.hasOwn(cache.frontmatter, "orbit_reviewers") || Object.hasOwn(cache.frontmatter, "Reviewer")))) this.schedule();
    });
    this.status = this.plugin.addStatusBarItem();
    this.status.addClass?.("orbit-identity-reminders"); this.syncVisibility();
    this.status.setAttribute("role", "button"); this.status.setAttribute("tabindex", "0");
    this.plugin.registerDomEvent(this.status, "click", () => { void this.show().catch(e => this.plugin.notifyError(e)); });
    this.plugin.registerDomEvent(this.status, "keydown", ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); void this.show().catch(e => this.plugin.notifyError(e)); } });
    this.schedule();
    await this.awaitReceipts();
  }
  inputsChanged() { this.inputsEpoch++; this.schedule(); }
  async awaitReceipts(limitMs = STORE_FIRST_LOAD_WAIT_MS) {
    this.accountStore();
    if (this.storeLoading && !this.storeReady) await settledWithin(this.storeLoading, limitMs);
  }
  notifyRunning() {
    const p = this.app?.plugins, n = p?.plugins?.["orbit-notify"];
    return Boolean(n?.api?.version === 1 && (!p.enabledPlugins?.has || p.enabledPlugins.has("orbit-notify")));
  }
  syncVisibility() { if (this.status) { const h = this.notifyRunning(); if (this.status.hidden !== h) this.status.hidden = h; } }
  assertAvailable() {
    if (this.disposed || !this.started) throw notReadyError();
    if (this.plugin.settingsTrusted === false || this.plugin.workspaceService.scopeError || this.plugin.workspaceService.diagnostics.length || this.plugin.journal.errors().length) {
      throw new Error(t("Resolve collaboration diagnostics before reading reminders."));
    }
  }
  receiptsReady() { return !this.store || this.storeReady; }
  list({ requireReady = false } = {}) {
    this.assertAvailable();
    const store = this.accountStore();
    if (requireReady && store === PENDING) throw notReadyError();
    const pending = store === PENDING;
    return this.currentListing().rows.map(row => ({
      ...row,
      acknowledged: pending ? false : this.receiptHolds("acknowledged", row),
      ...(pending ? { receiptsPending: true } : {}),
    }));
  }
  receiptHolds(kind, row) { const tm = this.receipt(kind, row.id), since = Date.parse(row.since || ""); return tm > 0 && !(tm < since); }
  historyOf(id) { this.historyWanted.add(id); return this.histories.get(id)?.records || null; }
  watchHistory() {
    const store = this.plugin.workspaceService?.historyStore;
    if (this.disposed || !store) return;
    if (this.historyWatch?.store !== store) {
      this.historyWatch?.stop?.();
      this.historyWatch = { store, stop: typeof store.subscribe === "function" ? store.subscribe(() => this.historyChanged()) : null };
    }
    if (this.historyLoading) return;
    let actor = "";
    try { actor = this.plugin.api?.getActor?.() || ""; } catch {}
    for (const id of this.histories.keys()) if (!this.historyWanted.has(id)) this.histories.delete(id);
    const rev = store.revision || 0, stale = [...this.historyWanted].filter(id => { const h = this.histories.get(id); return !h || h.revision !== rev || h.actor !== actor; });
    if (!stale.length || !actor) return;
    this.historyLoading = this.loadHistories(stale, rev, actor).catch(e => this.reportOnce("reminders.history-failed", e)).finally(() => {
      this.historyLoading = null;
      if ((store.revision || 0) !== rev) this.historyChanged();
    });
  }
  historyChanged() {
    if (this.disposed) return;
    clearTimeout(this.historyTimer);
    this.historyTimer = unrefTimer(setTimeout(() => { this.historyTimer = null; this.watchHistory(); }, HISTORY_DELAY_MS));
  }
  async loadHistories(ids, revision, actor) {
    const ws = this.plugin.workspaceService;
    if (typeof ws?.history !== "function") return;
    let changed = false;
    for (const id of ids) {
      let recs = [];
      try { recs = await ws.history(id, HISTORY_LIMIT); } catch (e) { this.reportOnce("reminders.history-failed", e); }
      if (this.disposed) return;
      const list = Array.isArray(recs) ? recs.filter(Boolean) : [], key = list.map(r => r.id).sort().join(",");
      if ((this.histories.get(id)?.key ?? "") !== key) changed = true;
      this.histories.set(id, { revision, actor, key, records: list });
    }
    if (!changed) return;
    this.inputsEpoch++;
    for (const m of this.modals) m.render();
    this.schedule();
    this.app.workspace.trigger(REMINDERS_CHANGED, { cause: "history" });
  }
  currentListing() {
    const pages = this.reviewPages(), now = Date.now(), key = this.listingKey(pages, now), held = this.listing;
    if (held && key !== null && held.key === key && now < held.nextChangeAt) return held;
    this.historyWanted = new Set();
    const { rows, nextChangeAt } = this.computeListing(pages, now);
    this.listing = { key, rows, nextChangeAt };
    this.reviewPaths = new Set(pages.map(p => p.path));
    this.armBoundary(nextChangeAt);
    this.watchHistory();
    return this.listing;
  }
  listingKey(pages, now = Date.now()) {
    const api = this.plugin.api, ws = this.plugin.workspaceService;
    let journal = null;
    try { journal = typeof api.journalRevision === "function" ? api.journalRevision() : null; } catch {}
    if (journal === null || !Number.isInteger(ws?.recordsRevision)) return null;
    let ignored = null;
    try { ignored = this.app.vault.getConfig?.("userIgnoreFilters") ?? null; } catch {}
    const d = new Date(now);
    const membersSig = (api.getMembers() || []).map(m => `${m?.id || ""}:${m?.agent ? 1 : 0}`).join(",");
    const pagesSig = pages.map(p => `${p.path}:${p.info ? `${p.info.state}:${p.info.round}:${p.info.decisionId || ""}` : JSON.stringify(p.frontmatter)}`).join("|");
    return JSON.stringify([
      this.inputsEpoch, journal, ws.recordsRevision, dateKey(d), d.getTimezoneOffset(), api.getActor(),
      api.team?.() || {}, membersSig, ws.scope ?? null, this.plugin.settings?.excludedFolders ?? null,
      this.plugin.settingsTrusted ?? null, ignored, pagesSig,
    ]);
  }
  taskRecords() {
    const api = this.plugin.api, ws = this.plugin.workspaceService, j = this.plugin.journal;
    const snap = typeof ws?.snapshot === "function" && typeof j?.list === "function" ? ws.snapshot() : null;
    if (!Array.isArray(snap?.records) || typeof snap.has !== "function") return api.list("task");
    return [...snap.records, ...j.list("task").filter(r => !snap.has(r.id))];
  }
  computeListing(pages, now) {
    const api = this.plugin.api, ws = this.plugin.workspaceService, allowed = new Map();
    const allowedSrc = p => { if (!allowed.has(p)) allowed.set(p, ws.allowedSource(p)); return allowed.get(p); };
    const tasks = this.taskRecords().filter(r => !r.source || allowedSrc(r.source.path));
    const lifecycle = documentLifecycle(this.app), boundCache = new Map();
    const bound = r => { if (!lifecycle) return null; if (!boundCache.has(r.id)) boundCache.set(r.id, boundDecision(this.app, r, lifecycle)); return boundCache.get(r.id); };
    const documentTopic = r => {
      const root = api.get("comment", r.values.documentId);
      if (!clean(root) || root.values.resolved) return null;
      if (lifecycle && (this.plugin.commentsService?.archived?.("document", root.id) === true || deletedThread(this.app, root.id, lifecycle))) return null;
      const doc = this.plugin.commentsService?.sourceFor(r.values, r.id);
      if (!doc || !allowedSrc(doc.source.path)) return null;
      return { ...root, source: doc.source, values: { ...root.values, title: doc.source.path.split("/").at(-1).replace(/\.md$/i, "") } };
    };
    return computeReminders({
      actor: api.getActor(), tasks, decisions: api.list("decision"), ballots: api.list("ballot"),
      comments: api.list("comment"), members: api.getMembers(), documentTopic, pages,
      team: api.team?.() || {}, bound, history: id => this.historyOf(id), now: new Date(now),
    });
  }
  reviewPages() {
    const review = this.plugin.reviewService, ws = this.plugin.workspaceService;
    if (typeof review?.list === "function" && typeof review.describe === "function") {
      return review.list().filter(r => r.state !== "approved" && ws.allowedSource(r.path) && !archivedPath(r.path, this.app))
        .map(r => ({ path: r.path, info: r, frontmatter: {} })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    }
    const cache = this.app.metadataCache, pages = [];
    const fmOf = f => (typeof review?.frontmatterOf === "function" ? review.frontmatterOf(f) : cache?.getFileCache?.(f)?.frontmatter);
    const docs = typeof review?.pageFiles === "function" && typeof ws.documents?.get === "function"
      ? review.pageFiles().map(f => ws.documents.get(f.path)).filter(Boolean) : ws.documents?.values?.() || [];
    for (const doc of docs) {
      const p = doc?.source?.path, f = doc?.file, fm = f && f.path === p ? fmOf(f) : null;
      if (!openLegacyReview(fm) || this.app.vault.getAbstractFileByPath(p) !== f || !ws.allowedSource(p) || archivedPath(p, this.app)) continue;
      pages.push({ path: p, frontmatter: Object.fromEntries(REVIEW_KEYS.filter(k => Object.hasOwn(fm, k)).map(k => [k, fm[k]])) });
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
    let cur = null;
    try { this.assertAvailable(); cur = this.currentListing(); } catch { return; }
    if (rowsKey(cur.rows) === rowsKey(held.rows)) return;
    for (const m of this.modals) m.render();
    this.schedule();
    this.app.workspace.trigger(REMINDERS_CHANGED, { cause: "time" });
  }
  schedule() {
    if (this.disposed || !this.started) return;
    if (this.notifyRunning() && !this.modals.size) { clearTimeout(this.timer); this.timer = null; this.syncVisibility(); return; }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.refresh().catch(e => {
        this.lastError = e.message; this.syncVisibility();
        this.status?.setText(t("Reminders unavailable")); this.status?.setAttribute("title", e.message);
        for (const m of this.modals) m.render();
      });
    }, REFRESH_DELAY_MS);
  }
  accountStore() {
    if (this.disposed) return null;
    let actor = null;
    try { actor = this.plugin.getActor?.() || null; } catch {}
    if (this.storeActor !== actor) this.openStore(actor);
    return this.store ? (this.storeReady ? this.store : PENDING) : null;
  }
  openStore(actor) {
    const old = this.store;
    clearTimeout(this.storeRetryTimer);
    Object.assign(this, { store: null, storeReady: false, storeActor: actor, storeDevice: null, storeLoading: null, storeFailures: 0, storeRetryTimer: null });
    if (old) void old.dispose();
    let device = null;
    try { device = this.plugin.deviceId?.() || null; } catch {}
    if (!actor || !device || !this.app?.vault) return;
    let store;
    try { store = new AccountState(this.app, { login: actor, namespace: "identity", device, forever: [ONBOARDING_KEY], onChange: ks => { if (receiptKeys(ks)) this.remoteChanged(); } }); }
    catch (e) { this.reportOnce("reminders.store-failed", e); return; }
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
    }, e => {
      if (this.store !== store || this.disposed) return;
      this.storeFailures++;
      this.reportOnce("reminders.store-load-failed", e);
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
      const entries = Object.entries(this.state[kind] || {}).filter(([, tm]) => tm > oldest).sort((a, b) => b[1] - a[1]).slice(0, MIGRATE_MAX);
      for (const [id, tm] of entries) if (!store.has(RECEIPT[kind] + id)) values[RECEIPT[kind] + id] = Math.floor(tm);
    }
    values[marker] = Date.now();
    try { store.setMany(values); } catch (e) { console.error("Orbit reminders", e); }
  }
  remoteChanged() {
    if (this.disposed) return;
    for (const m of this.modals) m.render();
    this.schedule();
    this.app.workspace.trigger(REMINDERS_CHANGED, { cause: "receipts" });
  }
  reportOnce(event, error) {
    if (this.reported?.has(event)) return;
    (this.reported ??= new Set()).add(event);
    try { this.plugin.logger?.warn?.(event, { error: msgOf(error) }); } catch {}
  }
  receipt(kind, id) {
    if (this.storeReady && this.store) { const v = this.store.get(RECEIPT[kind] + id); return Number.isFinite(v) ? v : 0; }
    return this.state[kind]?.[id] || 0;
  }
  legacyRetired() {
    let device = null;
    try { device = this.plugin.deviceId?.() || null; } catch {}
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
    const now = Date.now(), timeOf = id => { const s = since?.get?.(id); return Number.isFinite(s) && s > now ? s : now; };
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
      for (const r of rows) for (const pre of Object.values(RECEIPT)) {
        const k = pre + r.id;
        if (store.has(k) && now - store.stamp(k) > TOUCH_AFTER) store.touch(k);
      }
    } catch (e) { this.reportOnce("reminders.keep-alive-failed", e); }
  }
  save() {
    if (this.legacyBlocked) return Promise.resolve();
    const op = this.queue.then(async () => {
      for (const n of ["shown", "acknowledged"]) {
        const recent = Object.entries(this.state[n]).filter(([, tm]) => Date.now() - tm < 90 * DAY);
        this.state[n] = Object.fromEntries(recent.sort((a, b) => b[1] - a[1]).slice(0, 10000));
      }
      await this.app.vault.adapter.write(this.path, `${JSON.stringify(this.state, null, 2)}\n`);
    });
    this.queue = op.catch(() => {});
    return op;
  }
  async refresh() {
    if (this.accountStore() === PENDING) { this.syncVisibility(); return; }
    const rows = this.list(), pending = rows.filter(r => !r.acknowledged);
    this.lastError = "";
    this.keepAlive?.(rows);
    this.syncVisibility();
    this.status?.setText(t("Reminders: {count}", { count: pending.length }));
    for (const m of this.modals) m.render();
    if (!this.plugin.settings.remindersEnabled || !this.plugin.getActor()) return;
    const unseen = pending.filter(r => !this.receiptHolds("shown", r));
    if (!unseen.length) return;
    this.status?.setAttribute("title", t("Orbit: {count} new reminder(s). Open Show my reminders to review them.", { count: unseen.length }));
    try { await this.record("shown", unseen.map(r => r.id), { since: new Map(unseen.map(r => [r.id, Date.parse(r.since || "")])) }); }
    catch (e) { this.reportOnce("reminders.shown-failed", e); }
  }
  async acknowledge(id) {
    const row = this.list().find(i => i.id === id);
    if (!row) throw new Error(t("Reminder changed or disappeared; refresh before acknowledging it."));
    await this.record("acknowledged", [id], { wait: true, since: new Map([[id, Date.parse(row.since || "")]]) });
    this.remoteChanged();
    return { id, acknowledged: true, deviceLocal: !this.store };
  }
  async open(row) {
    const { openReminderTarget, resolveMovedPage } = targets(), list = this.list();
    let cur = list.find(i => i.id === row.id);
    if (!cur && row.kind === "page") {
      const moved = resolveMovedPage(this.app, row.targetId, this.plugin?.moves);
      if (moved) cur = list.find(i => i.kind === "page" && i.targetId === moved && i.category === row.category);
    }
    if (!cur) throw new Error(t("Reminder changed or disappeared; refresh before opening it."));
    if (cur.kind === "page") {
      const target = resolveMovedPage(this.app, cur.targetId, this.plugin?.moves), file = target ? this.app.vault.getAbstractFileByPath(target) : null;
      if (!file || file.extension !== "md" || file.path !== target) throw new Error(t("This page is no longer available."));
    }
    await openReminderTarget(this.app, cur, { get: (k, id) => this.plugin.api.get(k, id), comments: this.plugin.commentsService, moves: this.plugin?.moves });
  }
  async show() {
    if (this.disposed || !this.started) throw notReadyError();
    const notify = this.app.plugins?.plugins?.["orbit-notify"]?.api;
    if (notify?.version === 1 && typeof notify.open === "function") { await notify.open(); return; }
    const modal = new ReminderModal(this); this.modals.add(modal); modal.open();
  }
  dispose() {
    this.disposed = true;
    for (const tm of [this.timer, this.boundaryTimer, this.storeRetryTimer, this.historyTimer]) clearTimeout(tm);
    this.timer = this.boundaryTimer = this.storeRetryTimer = this.historyTimer = null;
    this.historyWatch?.stop?.(); this.historyWatch = null;
    if (this.store) { void this.store.dispose(); this.store = null; this.storeReady = false; }
    for (const m of [...this.modals]) m.close();
    this.status?.remove();
  }
}

class ReminderModal extends Modal {
  constructor(service) { super(service.app); this.service = service; this.renderedKey = null; }
  onOpen() { this.render(); }
  render() {
    let rows = null, failure = null;
    const late = r => r.reason === "Overdue" || r.category === "expired";
    try {
      rows = this.service.list()
        .filter(r => !r.acknowledged)
        .sort((a, b) => Number(late(b)) - Number(late(a)) || String(a.due || "9").localeCompare(String(b.due || "9")) || String(a.title).localeCompare(String(b.title)));
    }
    catch (e) { failure = e; }
    const key = JSON.stringify([t("My reminders"), failure ? msgOf(failure) : rows.map(r => [r.id, r.title, r.reason, r.due])]);
    if (key === this.renderedKey) return;
    this.renderedKey = key;
    this.contentEl.replaceChildren();
    this.contentEl.createEl("h2", { text: t("My reminders") });
    this.contentEl.createEl("p", { text: t("Your reminders. Acknowledging one archives it on all your devices after they sync; other members see only their own reminders.") });
    if (failure) { this.contentEl.createEl("p", { cls: "orbit-identity-inline-error", text: t(failure.message) }); return; }
    if (!rows.length) this.contentEl.createEl("p", { text: t("No pending reminders.") });
    const { runBusy } = require("../orbit-core/ui/loading");
    for (const row of rows.slice(0, DIALOG_MAX_ROWS)) {
      const item = this.contentEl.createDiv({ cls: "orbit-reminder" });
      item.createEl("h3", { text: row.title });
      item.createEl("p", { text: `${t(row.reason, { date: row.due ? dateText(row.due) : "" })}${row.due ? ` · ${row.due}` : ""}` });
      const errEl = item.createDiv({ cls: "orbit-identity-inline-error", attr: { role: "alert" } });
      const actions = item.createDiv({ cls: "orbit-ui-toolbar orbit-reminder-actions" });
      for (const [label, action, variant, name] of [["Open item", () => this.service.open(row), "", "open"], ["Acknowledge", () => this.service.acknowledge(row.id), "quiet", "acknowledge"]]) {
        const btn = kit().button(actions, { label: t(label), variant, size: "small" });
        btn.dataset.action = name;
        btn.addEventListener("click", () => { errEl.setText(""); void runBusy(btn, () => action()).then(() => this.render(), f => errEl.setText(t(f.message))); });
      }
    }
    if (rows.length > DIALOG_MAX_ROWS) this.contentEl.createEl("p", { text: t("Showing the first 200 reminders. Acknowledge reviewed items to see more.") });
  }
  onClose() { this.service.modals.delete(this); this.contentEl.replaceChildren(); this.renderedKey = null; }
}

module.exports = {
  ReminderService, collectReminders, computeReminders, LATE_CATEGORIES,
  openReminderTarget: (...a) => targets().openReminderTarget(...a),
  revealPage: (...a) => targets().revealPage(...a),
  revealSource: (...a) => targets().revealSource(...a),
  revealThread: (...a) => targets().revealThread(...a),
  REMINDERS_CHANGED, STORE_FIRST_LOAD_WAIT_MS, RECEIPT_WRITE_WAIT_MS, STORE_RETRY_MS, STORE_RETRY_MAX_MS, REFRESH_DELAY_MS, BOUNDARY_RECHECK_MAX_MS, DIALOG_MAX_ROWS,
};
