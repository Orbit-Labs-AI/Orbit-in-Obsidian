"use strict";

const { validLogin } = require("../runtime/login");
const activityParts = () => require("./activity-parts");
const rowId = (...args) => activityParts().rowId(...args);
const { t, language } = require("../runtime/i18n");
const links = require("./notification-links");

const HASH = /^[a-f0-9]{64}$/, SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/, REASON = /^[a-z][a-z0-9-]{0,63}$/, HEX16 = /^[0-9a-f]{16}$/;
const LIMIT = 20000, INBOX = 500, MINUTE = 60000, DAY = 86400000, RETENTION = 30 * DAY, FOLD_MAX = 240, PAGE_GRACE = 2 * MINUTE;
const CAP = 15000, RECENT = 300, ITEM_CHARS = 40, EXCERPT_CHARS = 120, FEED = 2, UNREAD_FOLD = DAY;
const PRUNE_INTERVAL_MS = 10 * MINUTE, BANNER_FACTS_TIMEOUT_MS = 10000;
const KINDS = Object.freeze(["mention", "comment", "edit", "decision", "review", "agent", "task"]), LEGACY_KINDS = KINDS.slice(0, 6);
const STATUSES = ["baseline", "pending", "submitted", "folded", "snoozed", "failed"];
const ROW_KINDS = ["mention", "comment", "edit", "decision", "assignment", "summary", "notice", "agent", "release", "task", "message"];
const CATEGORIES = [
  "assignment", "mention-candidate", "decision-request-candidate", "deadline", "document-review", "vote", "draft",
  "expired", "comment-mention", "page-review", "page-rereview", "page-revise", "decision-tie", "decision-unanswered",
  "decision-edited", "decision-ended", "sync-conflict", "release-update", "decision-close",
];
const REMINDER_KINDS = ["task", "decision", "document", "page", "sync", "release"];
const DECISION_REASONS = new Set(["expired", "decision-tie", "decision-unanswered", "decision-edited"]);
const TASK_REMINDERS = new Set(["assignment", "deadline"]);
const QUIET = new Set(["mention-candidate", "decision-request-candidate", "comment-mention"]);
const ACTIVITY_KIND = { mention: "mention", assignment: "mention", comment: "comment", edit: "edit", summary: "edit", decision: "decision", agent: "agent", release: "release", task: "task", message: "agent" };
const REMINDER_KIND = { "mention-candidate": "mention", "decision-request-candidate": "mention", "comment-mention": "comment", "page-review": "review", "decision-ended": "decision" };
const ACCEPTANCE = "Waiting for your acceptance";
const REASONS = [
  ["bulk-change", ["{name} changed {count} pages, including {item}", "{name} changed {count} pages, including yours"]],
  ["edited-your-page", ["{name} edited your page {item}", "{name} edited your page"]],
  ["edited-your-text", ["{name} edited your text in {item}", "{name} edited your text"]],
  ["replied-in-thread", ["{name} replied in a thread you joined on {item}", "{name} replied in a thread you joined"], "thread-reply"],
  ["commented-your-decision", ["{name} commented on your decision {item}", "{name} commented on your decision"], "comment-your-decision"],
  ["commented-your-task", ["{name} commented on your task {item}", "{name} commented on your task"], "comment-your-task"],
  ["commented-your-document", ["{name} commented on your page {item}", "{name} commented on your page"], "comment-your-page"],
  ["commented-your-text", ["{name} commented on your text in {item}", "{name} commented on your text"], "comment-your-text"],
  ["replied-to-you", ["{name} replied to your comment on {item}", "{name} replied to your comment"], "reply"],
  ["assigned-page", ["{name} assigned the page {item} to you", "{name} assigned this page to you"]],
  ["assigned-task", ["{name} assigned you the task {item}", "{name} assigned you this task"]],
  ["mention-all", ["{name} mentioned everyone in {item}", "{name} mentioned everyone"]],
  ["comment-mention-all", ["{name} mentioned everyone in a comment on {item}", "{name} mentioned everyone in a comment"]],
  ["mention", ["{name} mentioned you in {item}", "{name} mentioned you"]],
  ["comment-mention", ["{name} mentioned you in a comment on {item}", "{name} mentioned you in a comment"]],
  ["decision-request", ["{name} asked for your decision in {item}", "{name} asked for your decision"]],
  ["decision-edited", ["{name} edited the decision {item}: please review it and vote again", "{name} edited this decision: please review it and vote again"]],
  ["decision-result", ["Decision {item} closed: {outcome}", "Decision closed: {outcome}"]],
  ["agent-finished", ["Your agent asks you to review {item}", "Your agent finished a task: please review"]],
  ["release-published", ["{name} released {item}", "{name} released {title}"]],
  ["completed-your-task", ["{name} completed your task {item}", "{name} completed your task"]],
  ["notice-you", ["{name} left you a message: {item}", "{name} left you a message"]],
  ["notice-everyone", ["{name} posted a notice for everyone: {item}", "{name} posted a notice for everyone"]],
];
const TEMPLATES = Object.fromEntries(REASONS.flatMap(([c, p, a]) => [[c, p], ...(a ? [[a, p]] : [])]));
const RANK = Object.fromEntries(REASONS.flatMap(([c, , a], i) => [[c, i], ...(a ? [[a, i]] : [])]));
const UPDATED = ["{name} updated {item}", "{name} updated something that concerns you"], CLOSED = ["Decision {item} closed", "Decision closed"];
const REVIEW = [["{name} asked you to review {item}", "{name} asked you to review this page"], ["{item} waits for your review", "An agent page waits for your review"]];
const REMINDERS = {
  "page-review": REVIEW, "document-review": REVIEW,
  "page-rereview": [["{name} revised {item}: please review it again", "{name} revised this page: please review it again"], ["{item} was revised: please review it again", "Revised page waits for your re-review"]],
  "page-revise": [["{name} requested changes to {item}", "{name} requested changes to your page"], ["Changes were requested to {item}", "Changes were requested on your page"]],
  assignment: [["{name} assigned you the task {item}", "{name} assigned you this task"], ["Your task {item}", "Your task"]],
  deadline: [null, ["Task {item} is due soon", "This task is due soon"]],
  overdue: [null, ["Task {item} is overdue", "This task is overdue"]],
  "mention-candidate": [null, ["You were mentioned in {item}", "You were mentioned on a page"]],
  "decision-request-candidate": [null, ["Your decision is requested in {item}", "Your decision is requested on a page"]],
  vote: [null, ["Decision {item} awaits your vote", "This decision awaits your vote"]],
  draft: [null, ["Your draft decision {item} has not started voting", "Your draft decision has not started voting"]],
  "comment-mention": [["{name} mentioned you in a comment on {item}", "{name} mentioned you in a comment"], ["You were mentioned in a comment on {item}", "You were mentioned in a comment"]],
  "sync-conflict": [["Sync conflict in {item} with {name}", "Sync conflict with {name}"], ["Sync conflict in {item}", "Sync conflict on a page"]],
  "release-update": [["{name} released an update: {item}", "{name} released an update"], ["Update to {item}", "Update Orbit"]],
  "decision-edited": [["{name} edited the decision {item}: please review it and vote again", "{name} edited this decision: please review it and vote again"], null],
  "decision-ended": [null, ["Voting on {item} has ended: open it to see the result", "This vote has ended: open it to see the result"]],
  "decision-close": [null, ["Everyone voted on {item}: end the vote to record the result", "Everyone voted: end the vote to record the result"]],
  acceptance: [null, ["Task {item} waits for your acceptance", "This task waits for your acceptance"]],
};
const NOTICES = {
  "history-rewritten": "Git history changed; activity between {from} and {to} may be incomplete",
  "feed-unavailable": "Git activity failed three times in a row. Reminders still arrive; the status above shows the reason.",
  "file-too-large": "A changed file is over 1 MiB, so its activity was not analyzed.",
  "event-unreadable": "A collaboration event file could not be read, so its activity was not analyzed.",
  "git-failed": "Part of the history could not be read, so some activity may be missing here; your work is safe.",
};
const PAGE_NOTICES = {
  "git-failed": "Git could not read {item} after several tries, so changes to it may be missing here. The page itself is safe.",
};
const HEADLINE = ["kind", "reason", "line", "endLine", "lineKey", "blockKey", "base", "eventId", "commentId", "topicKind", "topicId", "decisionId", "request", "head"];
const PREFERENCE_KEYS = Object.freeze(["enabled", "previews", "foldMinutes", "threadFoldMinutes", "kinds"]);
const BUCKET_PARTS = Object.freeze(["receipts", "folds", "cursor", "inbox", "rebaseline", "feed", "recent"]);
const STATE_KEYS = Object.freeze(["actors", "enabled", "foldMinutes", "kinds", "previews", "schema", "threadFoldMinutes"]);
const BUCKET_KEYS = Object.freeze(["cursor", "feed", "folds", "inbox", "rebaseline", "receipts", "recent"]);
const RECEIPT_KEYS = Object.freeze(["at", "status", "until"]);
const CHANGE_KEYS = Object.freeze(["at", "base", "editor", "head", "path"]);
const RECENT_KEYS = Object.freeze(["at", "base", "firstAt", "key", "paths", "sender", "session"]);
const SEPARATE = new Set(["mention", "mention-all", "decision-request", "comment-mention", "comment-mention-all", "assigned-page", "assigned-task"]);
const NO_ROWS = Object.freeze([]), REQUIRED = ["id", "group", "kind", "reason", "at", "count", "read"];

const clone = v => JSON.parse(JSON.stringify(v));
const object = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const bool = v => typeof v === "boolean";
const stamp = v => Number.isSafeInteger(v) && v >= 0;
const int = (min, max) => v => Number.isSafeInteger(v) && v >= min && v <= max;
const text = max => v => typeof v === "string" && v.length <= max;
const strings = max => v => Array.isArray(v) && v.length <= 20 && v.every(text(max));
const startOf = row => (row.kind === "page" && Date.parse(row.since || "")) || 0;
const receipt = (status, at, until = 0) => Object.freeze({ status, at, until });
const emptyActor = () => ({ receipts: {}, folds: {}, cursor: null, inbox: [], rebaseline: true, feed: FEED, recent: [] });
const exactKeys = (v, ks) => { const own = Object.keys(v); return own.length === ks.length && ks.every(k => Object.hasOwn(v, k)); };
const shaText = v => typeof v === "string" && SHA.test(v);
const optSha = v => v === "" || shaText(v);
const hex16 = v => typeof v === "string" && HEX16.test(v);
const rank = r => (Object.hasOwn(RANK, r) ? RANK[r] : -1);
const lasting = r => !SEPARATE.has(r.reason) && !["notice", "release", "message"].includes(r.kind);
const frozenRow = row => { for (const v of Object.values(row)) if (v && typeof v === "object") Object.freeze(v); return Object.freeze(row); };
const copiedRow = row => frozenRow(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Array.isArray(v) ? [...v] : object(v) ? { ...v } : v])));
const copiedRecent = e => Object.freeze({ ...e, paths: Object.freeze([...e.paths]) });
const byCodeUnits = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const validChange = v => object(v) && exactKeys(v, CHANGE_KEYS) && typeof v.path === "string" && v.path.length > 0 && v.path.length <= 1024
  && optSha(v.base) && shaText(v.head) && validLogin(v.editor) && typeof v.at === "string" && Number.isFinite(Date.parse(v.at)) && v.at.length <= 40;
const validRecent = e => object(e) && exactKeys(e, RECENT_KEYS) && typeof e.key === "string" && /^[scb]:[0-9a-f]{12,64}$/.test(e.key)
  && typeof e.sender === "string" && e.sender.length > 0 && e.sender.length <= 330 && strings(1024)(e.paths) && e.paths.length >= 1 && e.paths.length <= 8
  && shaText(e.base) && stamp(e.at) && stamp(e.firstAt) && typeof e.session === "string" && /^(?:[0-9a-f]{12})?$/.test(e.session);
const FIELDS = {
  id: v => typeof v === "string" && HASH.test(v), group: v => typeof v === "string" && v.length > 0 && v.length <= 1600,
  kind: v => ROW_KINDS.includes(v), reason: v => typeof v === "string" && REASON.test(v),
  sender: v => v === "" || validLogin(v), senders: v => Array.isArray(v) && v.length <= 50 && v.every(validLogin),
  path: text(1024), line: stamp, eventId: text(256), commentId: text(256), topicKind: text(32), topicId: text(256), decisionId: text(256),
  agent: bool, request: bool, at: stamp, count: int(1, 1e6), head: optSha, base: optSha, paths: strings(1024),
  decisions: strings(256), tasks: strings(256), summary: text(200), read: bool, added: int(0, 1e6), removed: int(0, 1e6),
  endLine: stamp, lineKey: hex16, blockKey: hex16, change: validChange,
  parts: v => Array.isArray(v) && v.length > 0 && v.length <= activityParts().MAX_PARTS && v.every(id => FIELDS.id(id)),
  mentionChange: v => FIELDS.id(v),
  editHeads: v => object(v) && Object.keys(v).length <= activityParts().MAX_PARTS && Object.entries(v).every(([id, head]) => FIELDS.id(id) && shaText(head)),
};
const validReceipt = (id, e) => HASH.test(id) && object(e) && exactKeys(e, RECEIPT_KEYS) && STATUSES.includes(e.status) && stamp(e.at) && stamp(e.until);
const validFold = (g, tm) => FIELDS.group(g) && stamp(tm);
const validRow = r => object(r) && REQUIRED.every(k => Object.hasOwn(r, k)) && Object.entries(r).every(([k, v]) => Object.hasOwn(FIELDS, k) && FIELDS[k](v));
const validCursor = v => v === null || (object(v) && exactKeys(v, ["at", "head"]) && shaText(v.head) && stamp(v.at));
const sameCursor = (a, b) => (a === null || b === null ? a === b : a.head === b.head && a.at === b.at);
const SETTINGS = {
  enabled: bool, previews: bool, foldMinutes: int(5, FOLD_MAX), threadFoldMinutes: int(1, FOLD_MAX),
  kinds: v => object(v) && Object.entries(v).every(([k, on]) => KINDS.includes(k) && bool(on)),
};
const storedKinds = k => { const c = { ...k }; if (c.task !== false) delete c.task; return c; };
const withKinds = k => ({ ...Object.fromEntries(KINDS.map(x => [x, true])), ...k });
const initialState = () => ({ schema: 3, enabled: true, previews: false, foldMinutes: 30, threadFoldMinutes: 5, kinds: Object.fromEntries(KINDS.map(k => [k, true])), actors: {} });

function checkBucket(actor, b, { parts = null, kept = null, foldGroups = null, receiptIds = null } = {}) {
  const full = !parts;
  const checkRecent = full || parts.has("recent"), checkInbox = full || parts.has("inbox"), checkFolds = full || parts.has("folds");
  const badBase = !validLogin(actor) || (full && (!object(b) || !exactKeys(b, BUCKET_KEYS) || !object(b.receipts) || !object(b.folds)))
    || !bool(b.rebaseline) || !Number.isSafeInteger(b.feed) || b.feed < 1 || !validCursor(b.cursor)
    || (checkRecent && (!Array.isArray(b.recent) || b.recent.length > RECENT || !b.recent.every(validRecent)))
    || (checkInbox && (!Array.isArray(b.inbox) || b.inbox.length > INBOX || new Set(b.inbox.map(r => r.id)).size !== b.inbox.length
      || !b.inbox.every(r => (kept && kept.has(r)) || validRow(r))));
  if (badBase) throw new Error("Invalid notification recipient state.");
  if (checkFolds) {
    const groups = foldGroups || Object.keys(b.folds);
    if (Object.keys(b.folds).length > LIMIT || [...groups].some(g => Object.hasOwn(b.folds, g) && !validFold(g, b.folds[g]))) {
      throw new Error("Invalid notification fold times.");
    }
  }
  const ids = receiptIds || Object.keys(b.receipts);
  for (const id of ids) if (Object.hasOwn(b.receipts, id) && !validReceipt(id, b.receipts[id])) throw new Error("Invalid notification receipt.");
}

class BucketDraft {
  constructor(base, created = false) {
    this.base = base;
    this.created = created;
    this.parts = new Set(created ? BUCKET_PARTS : []);
    this.receiptIds = new Set();
    this.foldGroups = new Set();
    for (const p of BUCKET_PARTS) this[p] = base[p];
  }
  get changed() { return this.parts.size > 0; }
  _own(part) {
    if (this[part] === this.base[part]) this[part] = { ...this.base[part] };
    this.parts.add(part);
    return this[part];
  }
  setReceipt(id, e) {
    this._own("receipts")[id] = e;
    this.receiptIds.add(id);
  }
  dropReceipt(id) {
    if (!Object.hasOwn(this.receipts, id)) return;
    delete this._own("receipts")[id];
    this.receiptIds.add(id);
  }
  setFold(g, time) {
    this._own("folds")[g] = time;
    this.foldGroups.add(g);
  }
  dropFold(g) {
    if (!Object.hasOwn(this.folds, g)) return;
    delete this._own("folds")[g];
    this.foldGroups.add(g);
  }
  restoreFold(g, time) {
    if (time === undefined) this.dropFold(g);
    else this.setFold(g, time);
  }
  set(part, value) {
    if (this[part] === value) return;
    this[part] = value;
    this.parts.add(part);
  }
  check(actor) {
    const kept = this.parts.has("inbox") && !this.created ? new Set(this.base.inbox) : null;
    checkBucket(actor, this, { parts: this.parts, kept, foldGroups: this.foldGroups, receiptIds: this.receiptIds });
  }
  build() {
    if (!this.changed) return this.base;
    return Object.freeze({
      receipts: this.receipts, folds: this.folds, cursor: this.cursor,
      inbox: Object.freeze(this.inbox), rebaseline: this.rebaseline,
      feed: this.feed, recent: Object.freeze(this.recent),
    });
  }
}

function checkPreferences(v) {
  const ok = object(v) && exactKeys(v, STATE_KEYS) && v.schema === 3
    && SETTINGS.enabled(v.enabled) && SETTINGS.previews(v.previews)
    && SETTINGS.foldMinutes(v.foldMinutes) && SETTINGS.threadFoldMinutes(v.threadFoldMinutes)
    && SETTINGS.kinds(v.kinds) && LEGACY_KINDS.every(k => Object.hasOwn(v.kinds, k)) && object(v.actors);
  if (!ok) throw new Error("Invalid notification state. Preserve data.json and repair it before enabling delivery.");
}
const validateBucket = (actor, b) => checkBucket(actor, b);
function checkState(v) {
  checkPreferences(v);
  for (const [a, b] of Object.entries(v.actors)) validateBucket(a, b);
}
function validateState(v) {
  checkState(v);
  const r = clone(v);
  r.kinds = withKinds(r.kinds);
  return r;
}
function adoptState(v) {
  let src = v;
  if (object(v) && v.schema === 1) {
    if (!exactKeys(v, ["actors", "enabled", "previews", "schema"]) || !bool(v.enabled) || !bool(v.previews) || !object(v.actors)) {
      throw new Error("Invalid notification state. Preserve data.json and repair it before enabling delivery.");
    }
    src = { ...initialState(), enabled: v.enabled, previews: v.previews };
    for (const [a, r] of Object.entries(v.actors)) {
      if (!validLogin(a) || !object(r)) throw new Error("Invalid notification recipient receipts.");
      src.actors[a] = { ...emptyActor(), receipts: r };
    }
  }
  const upgradeActor = b => (!object(b) || (Object.hasOwn(b, "feed") && Object.hasOwn(b, "recent"))
    ? b : { ...b, ...(Object.hasOwn(b, "feed") ? {} : { feed: 1 }), ...(Object.hasOwn(b, "recent") ? {} : { recent: [] }) });
  const cand = object(src) && [2, 3].includes(src.schema) && object(src.actors)
    ? { ...src, schema: 3, actors: Object.fromEntries(Object.entries(src.actors).map(([a, b]) => [a, upgradeActor(b)])) } : src;
  checkState(cand);
  const freezeActor = b => Object.freeze({
    receipts: b.receipts, folds: b.folds, cursor: b.cursor && Object.freeze({ ...b.cursor }),
    inbox: Object.freeze(b.inbox.map(copiedRow)), rebaseline: b.rebaseline, feed: b.feed, recent: Object.freeze(b.recent.map(copiedRecent)),
  });
  const actors = Object.fromEntries(Object.entries(cand.actors).map(([a, b]) => [a, freezeActor(b)]));
  return Object.freeze({ ...cand, kinds: Object.freeze(withKinds(cand.kinds)), actors: Object.freeze(actors) });
}
const migrateState = v => clone(adoptState(v));
function validRows(rows) {
  const bad = !Array.isArray(rows) || rows.length > LIMIT || rows.some(r =>
    !object(r) || !HASH.test(r.id) || !REMINDER_KINDS.includes(r.kind) || typeof r.targetId !== "string"
    || typeof r.title !== "string" || typeof r.reason !== "string" || (r.sender !== undefined && !validLogin(r.sender))
    || (r.acknowledged !== undefined && !bool(r.acknowledged)) || (r.category !== undefined && !CATEGORIES.includes(r.category))
    || (r.sourcePath !== undefined && typeof r.sourcePath !== "string"));
  if (bad) throw new Error("Invalid reminder inbox. Update matching Orbit plugins before delivery.");
  return [...new Map(rows.map(r => [r.id, r])).values()];
}

function inboxRow(input, now) {
  if (!object(input) || !FIELDS.id(input.id)) return null;
  const row = {
    id: input.id, group: FIELDS.group(input.group) ? input.group : `row:${input.id}`,
    kind: FIELDS.kind(input.kind) ? input.kind : "notice", reason: FIELDS.reason(input.reason) ? input.reason : "activity",
    at: stamp(input.at) ? input.at : now, count: FIELDS.count(input.count) ? input.count : 1, read: false,
  };
  for (const k of Object.keys(FIELDS)) {
    if (Object.hasOwn(row, k) || (k === "summary" && row.kind !== "agent")) continue;
    let v = input[k];
    if (k === "senders" && Array.isArray(v)) v = [...new Set(v.filter(validLogin))].slice(0, 50);
    if (v == null || v === "" || v === false || v === 0 || (Array.isArray(v) && !v.length) || !FIELDS[k](v)) continue;
    row[k] = Array.isArray(v) ? [...v] : object(v) ? clone(v) : v;
  }
  return frozenRow(row);
}

function cluster(rows, { foldMinutes = 30, threadMinutes = 5 } = {}) {
  const sorted = [...rows].sort((a, b) => b.at - a.at || byCodeUnits(String(a.id), String(b.id)));
  const last = new Map(), open = new Map(), edits = new Map(), threads = new Map(), out = [];
  const make = (r, extra = {}) => ({ rows: [r], oldest: r.at, newest: r.at, unread: r.read !== true && lasting(r), ...extra });
  const join = (e, r) => {
    e.rows.push(r);
    e.oldest = r.at;
    e.unread &&= r.read !== true && lasting(r);
  };
  for (const r of sorted) {
    const win = (String(r.group).startsWith("thread:") ? threadMinutes : foldMinutes) * MINUTE;
    const solo = ["notice", "release", "message", "agent"].includes(r.kind);
    if (r.kind === "edit" && r.path) {
      const prev = edits.get(r.path);
      if (prev && r.sender && prev.sender === r.sender && (prev.oldest - r.at < win || prev.unread === (r.read !== true))) {
        join(prev, r);
        continue;
      }
      const next = make(r, { sender: r.sender || "" });
      out.push(next);
      edits.set(r.path, next);
      continue;
    }
    if (r.kind === "comment" && r.topicKind === "document" && r.topicId) {
      const th = threads.get(r.topicId);
      if (th) {
        join(th, r);
        continue;
      }
      const next = make(r, { thread: true });
      out.push(next);
      threads.set(r.topicId, next);
      continue;
    }
    const fold = r.kind === "comment" && r.topicId ? `${r.group}\n${r.topicKind || ""}:${r.topicId}` : r.group;
    const near = solo ? null : last.get(fold);
    const entry = solo ? null : open.get(fold);
    if (near && near.oldest - r.at < win) {
      join(near, r);
      continue;
    }
    if (entry && r.read !== true && lasting(r) && entry.unread && entry.newest - r.at < UNREAD_FOLD) {
      join(entry, r);
      continue;
    }
    const next = make(r);
    out.push(next);
    if (!solo) {
      last.set(fold, next);
      if (lasting(r)) open.set(fold, next);
    }
  }
  return out.map(({ rows: ms, thread }) => {
    const lead = ms[0];
    const best = thread ? lead : ms.reduce((top, r) => (rank(r.reason) > rank(top.reason) ? r : top), lead);
    const entry = { ...lead, rows: ms, count: ms.reduce((s, r) => s + (r.count || 1), 0) };
    if (best !== lead) {
      for (const k of HEADLINE) {
        if (Object.hasOwn(best, k)) entry[k] = best[k];
        else delete entry[k];
      }
    }
    entry.senders = [...new Set(ms.flatMap(r => r.senders || (r.sender ? [r.sender] : [])))].slice(0, 50);
    for (const k of ["added", "removed"]) {
      const s = ms.reduce((acc, r) => acc + (r[k] || 0), 0);
      if (s) entry[k] = Math.min(1e6, s);
      else delete entry[k];
    }
    return entry;
  });
}

function missedByFeed({ inbox, receipts }, now = Date.now()) {
  const lost = new Map(), keyOf = r => (r.commentId ? `c:${r.commentId}` : `p:${r.path || r.sourcePath || ""}`);
  for (const r of inbox) if (r.kind === "notice" && r.reason === "git-failed" && receipts[r.id]?.at > (lost.get(keyOf(r)) || 0)) lost.set(keyOf(r), receipts[r.id].at);
  return r => {
    const since = lost.get(keyOf(r)), told = receipts[r.id]?.at ?? now;
    return since !== undefined && told >= since && told - since < PAGE_GRACE;
  };
}

function prune(bucket, rows, now, isRemembered) {
  const keep = new Set([...rows.map(r => r.id), ...bucket.inbox.map(r => r.id)]);
  const needed = (id, e) => keep.has(id) || (e.status === "snoozed" && e.until > now);
  for (const [id, e] of Object.entries(bucket.receipts)) if (!needed(id, e) && now - e.at > RETENTION && !isRemembered(id)) bucket.dropReceipt(id);
  const all = Object.entries(bucket.receipts);
  if (all.length > CAP) {
    for (const [id] of all.filter(([id, e]) => !needed(id, e)).sort((a, b) => a[1].at - b[1].at).slice(0, all.length - CAP)) bucket.dropReceipt(id);
  }
  for (const [g, tm] of Object.entries(bucket.folds)) if (now - tm >= FOLD_MAX * MINUTE) bucket.dropFold(g);
}

const members = ctx => { try { const l = ctx?.getMembers?.(); return Array.isArray(l) ? l : []; } catch { return []; } };
function plainText(markdown, limit = 160) {
  const kept = [], keep = v => `\u0000${kept.push(String(v).trim()) - 1}\u0000`;
  const page = target => target.replace(/\.md(?=#|$)/i, "").split("/").at(-1).replace(/#\^?/g, " > ");
  const out = String(markdown ?? "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/%%[\s\S]*?(?:%%|$)/g, " ")
    .replace(/(^|\n)(`{3,}(?!`)|~{3,}(?!~))[^\n]*\n([\s\S]*?)(?:\n\2[^\n]*(?=\n|$)|(?![\s\S]))/g, (_, l, _f, c) => l + keep(c))
    .replace(/(?<!`)(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (_, _t, c) => keep(c))
    .replace(/\\\$/g, () => keep("$"))
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, x) => keep(x))
    .replace(/(^|[^\\$])\$(?=\S)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g, (_, l, x) => l + keep(x))
    .replace(/\\([\\`*_{}[\]()#+\-.!|~=<>])/g, (_, c) => keep(c))
    .replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_, tg) => page(tg))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, (_, tg) => page(tg))
    .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^)]*\))*(?:\s+"[^"]*")?\)/g, "$1")
    .replace(/\[\^[^\]]+\]/g, "")
    .replace(/^[ \t]{0,3}>[ \t]?\[![^\]]*\][+-]?[ \t]*/gm, "")
    .replace(/^[ \t]{0,3}(?:>[ \t]?)+/gm, "")
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[.\][ \t]+)?/gm, "")
    .replace(/^[ \t]*\|?[ \t]*:?-{3,}(?!-)(?:(?::[ \t]*(?:\|[ \t]*)?:?|[ \t]+(?:\|[ \t]*)?:?|\|[ \t]*:?)-{3,}(?!-))*:?[ \t]*\|?[ \t]*$/gm, " ")
    .replace(/^[ \t]*\|(.*)$/gm, (_, r) => r.replace(/\|/g, " "))
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, "$1$2")
    .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1$2")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")
    .replace(/==(?=\S)([\s\S]*?\S)==/g, "$1")
    .replace(/<\/?[A-Za-z][^>]*>/g, "")
    .replace(/(^|\s)\^[A-Za-z0-9-]+(?=\s*$)/gm, "$1")
    .replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)])
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...out];
  return chars.length > limit ? `${chars.slice(0, Math.max(1, limit - 1)).join("").trimEnd()}…` : out;
}
const plainTitle = (v, limit = 80) => plainText(v, limit).replace(/^[\s:：,，;；、·.。\-–—]+/u, "");
function displayName(login, roster = [], agent = false) {
  const lbl = login ? roster.find(m => m?.id === login)?.label : "";
  const name = typeof lbl === "string" && lbl.trim() ? lbl.trim() : login ? `@${login}` : t("Someone");
  return agent ? t("{name} (Agent)", { name }) : name;
}
const quote = title => t("“{title}”", { title: plainTitle(title, ITEM_CHARS) });
const dateFormats = new Map();
function dateText(iso) {
  try {
    const loc = language() === "en" ? "en" : "zh-CN";
    if (!dateFormats.has(loc)) dateFormats.set(loc, new Intl.DateTimeFormat(loc, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }));
    return dateFormats.get(loc).format(new Date(iso));
  } catch { return String(iso || "").slice(0, 10); }
}
function activityText(row, name, item = "", facts = {}) {
  const own = (m, k, fb) => (Object.hasOwn(m, k) ? m[k] : fb);
  if (row.kind === "notice") {
    const page = /\.md$/i.test(row.path || "") ? row.path.split("/").at(-1).replace(/\.md$/i, "") : "";
    return t((page && own(PAGE_NOTICES, row.reason, "")) || own(NOTICES, row.reason, "Some Git activity could not be analyzed ({reason})."), {
      from: (row.base || "").slice(0, 7), to: (row.head || "").slice(0, 7), reason: row.reason, item: page && quote(page),
    });
  }
  const pair = row.reason === "decision-result" && !facts.outcome ? CLOSED : own(TEMPLATES, row.reason, UPDATED);
  return t(pair[item ? 0 : 1], { name, item, count: row.count, outcome: facts.outcome || "", title: plainTitle(facts.title || facts.item || "", ITEM_CHARS) });
}
function reminderText(row, name, item = "", facts = {}) {
  const cat = row.category === "deadline" && row.reason === "Overdue" ? "overdue"
    : row.category === "assignment" && row.reason === ACCEPTANCE ? "acceptance" : row.category;
  const pair = Object.hasOwn(REMINDERS, cat) ? REMINDERS[cat] : row.sender && cat === undefined ? REMINDERS["comment-mention"] : null;
  const personal = (row.sender || facts.sender) && pair?.[0], reason = t(row.reason, { date: row.due ? dateText(row.due) : "" });
  if (DECISION_REASONS.has(cat) && !personal) return item ? t("Decision {item}: {reason}", { item, reason }) : reason;
  if (!pair) return reason;
  const [inline, body] = personal ? pair[0] : pair[1];
  return t(item ? inline : body, { name, item });
}
const contextText = (parts = []) => parts.map(p => (typeof p === "string" ? p : Array.isArray(p?.size) ? `+${p.size[0]} −${p.size[1]}` : p?.text || "")).filter(Boolean).join(" · ");

class NotificationDelivery {
  constructor({
    state = initialState(), save, notify, current = () => true, clickable = current, open = async () => {},
    report = () => {}, title = r => (typeof r.title === "string" ? r.title : ""), facts = async () => ({}),
    preview = async () => "", clock = Date.now, setTimer = (cb, ms) => setTimeout(cb, ms), clearTimer = h => clearTimeout(h), shared = {},
  }) {
    Object.assign(this, { state: adoptState(state), save, notify, current, clickable, open, report, title, facts, preview, clock, setTimer, clearTimer });
    const call = (n, fb) => (...a) => { try { return typeof shared[n] === "function" ? shared[n](...a) : fb; } catch { return fb; } };
    this.shared = {
      seen: call("seen", false), snooze: call("snooze", null), deliveredAt: call("deliveredAt", 0), delivered: call("delivered", undefined),
      read: typeof shared.read === "function" ? call("read", false) : r => r?.read === true,
      readReminder: typeof shared.readReminder === "function" ? call("readReminder", false) : id => this.shared.seen(id, false),
      archived: typeof shared.archived === "function" ? call("archived", false) : () => false, remembered: call("remembered", false),
    };
    this.queue = Promise.resolve();
    this.disposed = false;
    this.prunedAt = new Map();
    this.inboxViews = new WeakMap();
    this.rowViews = new WeakMap();
  }
  serial(fn) {
    const res = this.queue.then(() => {
      if (this.disposed) throw new Error("Notifications are disabled.");
      return fn();
    });
    this.queue = res.catch(() => {});
    return res;
  }
  async persist(actor, bucket) {
    bucket.check(actor);
    const next = Object.freeze({ ...this.state, actors: Object.freeze({ ...this.state.actors, [actor]: bucket.build() }) });
    await this.commit(next, { settings: false, actors: { [actor]: [...bucket.parts] } });
  }
  async commit(next, change) {
    await this.save({ ...next, kinds: storedKinds(next.kinds) }, change);
    this.state = next;
  }
  unavailable(actor, ctx) {
    let t0 = false;
    if (validLogin(actor) && this.clickable !== this.current) {
      try { t0 = this.clickable(actor, ctx) === true; } catch {}
    }
    return t0 ? { status: "unavailable", transient: true } : { status: "unavailable" };
  }
  settle(task, fb) {
    return new Promise((resolve, reject) => {
      let p;
      try { p = Promise.resolve(task()); } catch (err) { reject(err); return; }
      const timer = this.setTimer(() => resolve(fb), BANNER_FACTS_TIMEOUT_MS);
      p.then(
        v => { this.clearTimer(timer); resolve(v); },
        err => { this.clearTimer(timer); reject(err); },
      );
    });
  }
  cursor(actor) { return this.state.actors[actor]?.cursor || null; }
  receipt(actor, id) { return this.state.actors[actor]?.receipts[id] || null; }
  inbox(actor) {
    const b = this.state.actors[actor];
    if (!b) return NO_ROWS;
    let views = this.inboxViews.get(b);
    if (!views) {
      views = Object.freeze(b.inbox.map(r => this.rowView(r, b.receipts[r.id]?.status || "")));
      this.inboxViews.set(b, views);
    }
    return views;
  }
  rowView(row, delivery) {
    const k = this.rowViews.get(row);
    if (k?.delivery === delivery) return k;
    const v = Object.freeze({ ...row, delivery });
    this.rowViews.set(row, v);
    return v;
  }
  recent(st, b, g, now) { const tm = b.folds[g]; return tm !== undefined && now - tm < (g.startsWith("thread:") ? st.threadFoldMinutes : st.foldMinutes) * MINUTE; }
  unreadEntry(inbox, receipts, r) {
    return lasting(r) && inbox.some(i => i.group === r.group && i.id !== r.id && Math.abs(i.at - r.at) < UNREAD_FOLD
      && lasting(i) && ["submitted", "folded"].includes(receipts[i.id]?.status) && !this.shared.read(i));
  }
  pruneWhenDue(actor, b, rows, now) {
    const last = this.prunedAt.get(actor);
    if (last !== undefined && now - last < PRUNE_INTERVAL_MS && now >= last) return;
    this.prunedAt.set(actor, now);
    prune(b, rows, now, this.shared.remembered);
  }
  settings(patch) {
    return this.serial(async () => {
      if (!object(patch) || !Object.keys(patch).length || Object.entries(patch).some(([k, v]) => !Object.hasOwn(SETTINGS, k) || !SETTINGS[k](v))) {
        throw new Error("Invalid notification preferences.");
      }
      const next = { ...this.state, ...patch, kinds: Object.freeze(withKinds({ ...this.state.kinds, ...patch.kinds })) };
      checkPreferences(next);
      await this.commit(Object.freeze(next), { settings: true, actors: {} });
    });
  }
  ingest(actor, batch, ctx) {
    return this.serial(async () => {
      if (!validLogin(actor) || !this.current(actor, ctx)) return { ...this.unavailable(actor, ctx), added: 0, folded: 0, duplicates: 0 };
      const rows = batch?.rows ?? [], notices = batch?.notices ?? [];
      if (!object(batch) || !Array.isArray(rows) || !Array.isArray(notices) || (batch.cursor !== undefined && !validCursor(batch.cursor)) || (batch.remove !== undefined && !Array.isArray(batch.remove))) {
        throw new Error("Invalid activity batch.");
      }
      if (batch.unread?.some(row => this.shared.read(row))) return { status: "stale" };
      const now = this.clock(), st = this.state, b = new BucketDraft(st.actors[actor] || emptyActor(), !Object.hasOwn(st.actors, actor));
      const rebuilding = b.cursor === null;
      let inbox = batch.reset === true ? [] : [...b.inbox], added = 0, folded = 0, duplicates = 0;
      if (Array.isArray(batch.remove) && batch.remove.length) {
        const gone = new Set(batch.remove.filter(id => FIELDS.id(id)));
        const kept = inbox.filter(r => !gone.has(r.id));
        if (kept.length !== inbox.length) {
          for (const r of inbox) if (gone.has(r.id)) b.dropReceipt(r.id);
          inbox = kept;
        }
      }
      if (Array.isArray(batch.recent)) {
        const rec = batch.recent.filter(validRecent).slice(-RECENT);
        if (JSON.stringify(rec) !== JSON.stringify(b.recent)) b.set("recent", Object.freeze(rec.map(copiedRecent)));
      }
      const listed = new Map(inbox.map((r, i) => [r.id, i]));
      const keep = r => listed.set(r.id, inbox.push(r) - 1);
      for (const [input, notice] of [...rows.map(r => [r, false]), ...notices.map(r => [r, true])]) {
        const r = inboxRow(notice && object(input) ? { ...input, kind: "notice", group: input.group || `notice:${input.id}` } : input, now);
        if (!r) throw new Error("Activity rows need a SHA-256 id.");
        const known = listed.get(r.id);
        if (known === undefined && b.receipts[r.id]) {
          if (rebuilding) keep(r);
          duplicates++;
          continue;
        }
        if (known !== undefined) {
          const next = { ...r, read: inbox[known].read };
          if (JSON.stringify(next) !== JSON.stringify(inbox[known])) inbox[known] = frozenRow(next);
          duplicates++;
          continue;
        }
        if (notice || batch.quiet === true) {
          keep(r);
          b.setReceipt(r.id, receipt("baseline", now));
          added++;
          continue;
        }
        const rec = this.recent(st, b, r.group, now) || this.unreadEntry(inbox, b.receipts, r);
        keep(r);
        b.setReceipt(r.id, receipt(rec ? "folded" : "pending", now));
        if (rec) folded++;
        else added++;
      }
      inbox.sort((a, b0) => b0.at - a.at);
      if (inbox.length > INBOX) {
        const wait = r => b.receipts[r.id]?.status === "pending";
        const drop = new Set([...inbox].sort((a, b0) => wait(a) - wait(b0) || a.at - b0.at).slice(0, inbox.length - INBOX).map(r => r.id));
        for (const id of drop) if (b.receipts[id]?.status === "pending") b.setReceipt(id, receipt("folded", now));
        inbox = inbox.filter(r => !drop.has(r.id));
      }
      if (inbox.length !== b.inbox.length || inbox.some((r, i) => r !== b.inbox[i])) b.set("inbox", Object.freeze(inbox));
      if (batch.cursor !== undefined) {
        const cur = batch.cursor && Object.freeze({ head: batch.cursor.head, at: batch.cursor.at });
        if (!sameCursor(cur, b.cursor)) b.set("cursor", cur);
      }
      if (Number.isSafeInteger(batch.feed) && batch.feed >= 1) b.set("feed", batch.feed);
      if (b.changed) await this.persist(actor, b);
      return { status: "ingested", added, folded, duplicates };
    });
  }
  refresh(actor, input, ctx) {
    return this.serial(async () => {
      if (!validLogin(actor) || !this.current(actor, ctx)) return { ...this.unavailable(actor, ctx), count: 0 };
      const { reminders = [], teller = () => "reminder", told = () => false, waits = () => false, followed = () => null } = Array.isArray(input) ? { reminders: input } : object(input) ? input : {};
      const rows = validRows(reminders), now = this.clock(), st = this.state;
      const b = new BucketDraft(st.actors[actor] || emptyActor(), !Object.hasOwn(st.actors, actor));
      let baseline = false;
      for (const r of rows) {
        const e = followed(r, id => (b.receipts[id]?.status === "pending" ? null : b.receipts[id]));
        if (e && e.id !== r.id) b.setReceipt(r.id, receipt(e.status, Math.max(e.at, startOf(r)), e.until));
      }
      if (b.rebaseline) {
        for (const r of rows) if (!b.receipts[r.id]) b.setReceipt(r.id, receipt("baseline", now));
        b.set("rebaseline", false);
        baseline = true;
      }
      this.pruneWhenDue(actor, b, rows, now);
      if (!st.enabled) {
        if (b.changed) await this.persist(actor, b);
        return { status: baseline ? "baseline" : "disabled", count: 0 };
      }
      const groups = new Map(), quiet = [], previous = new Map(), shared = this.shared;
      const reserve = g => {
        if (!previous.has(g)) previous.set(g, b.folds[g]);
        b.setFold(g, now);
      };
      for (const r of b.inbox) {
        if (b.receipts[r.id]?.status !== "pending") continue;
        const show = r.kind !== "notice" && st.kinds[ACTIVITY_KIND[r.kind]] !== false
          && !shared.seen(r.id, true) && !shared.read(r) && !told(r);
        const item = { activity: true, row: r }, lead = groups.get(r.group);
        if (!show || (lead && rank(lead.row.reason) >= rank(r.reason))) quiet.push(item);
        else {
          if (lead) quiet.push(lead);
          groups.set(r.group, item);
        }
      }
      for (const r of rows) {
        const sn = shared.snooze(r.id, startOf(r)), e = b.receipts[r.id];
        if (!sn || !Number.isSafeInteger(sn.until) || (e?.status === "snoozed" && e.until === sn.until)) continue;
        if (!e || e.at < sn.at || (["baseline", "pending"].includes(e.status) && sn.until > now)) b.setReceipt(r.id, receipt("snoozed", now, sn.until));
      }
      const banner = [...groups.values()];
      banner.sort((a, b0) => (b0.row.kind === "agent") - (a.row.kind === "agent") || b0.row.at - a.row.at);
      for (const { row } of banner) {
        reserve(row.group);
        if (row.kind === "agent") for (const p of row.paths || []) reserve(`review:${p}`);
      }
      const docWin = st.foldMinutes * MINUTE, wake = {};
      for (const r of rows) {
        const start = startOf(r);
        let e = b.receipts[r.id];
        if (e?.at < start) e = undefined;
        if (r.kind === "page" && !r.acknowledged && !e && !this.recent(st, b, `review:${r.targetId}`, now)) {
          e = receipt("pending", Math.max(now, start), now + PAGE_GRACE);
          b.setReceipt(r.id, e);
        }
        const waiting = r.kind === "page" && e?.status === "pending";
        if (waiting && e.until > now) {
          if (!r.acknowledged) wake.wakeAt = Math.min(wake.wakeAt ?? Infinity, e.until);
          continue;
        }
        if (r.acknowledged || waits(r) || shared.archived(r) || (e && !waiting && !(e.status === "snoozed" && e.until <= now))) continue;
        const kind = r.kind === "page" ? "review" : REMINDER_KIND[r.category] || "";
        const task = r.kind === "task" && TASK_REMINDERS.has(r.category), who = QUIET.has(r.category) ? teller(r) : "reminder";
        if (who === "later" && !e) continue;
        const announced = who !== "reminder";
        const snoozed = e?.status === "snoozed", sn = snoozed ? shared.snooze(r.id, start) : null, asked = snoozed ? sn?.at ?? e.at : 0;
        if (snoozed && sn && shared.deliveredAt(r.id) > sn.at) {
          quiet.push({ activity: false, row: r });
          continue;
        }
        const foldedDoc = r.category === "assignment" && r.sourcePath
          && Object.entries(b.folds).some(([g, tm]) => g.startsWith(`doc:${r.sourcePath}:`) && now - tm < docWin);
        const silent = r.kind === "release" || shared.readReminder(r.id, Math.max(asked, start - 1)) || (kind && st.kinds[kind] === false)
          || (!snoozed && (announced || shared.seen(r.id, false, start) || foldedDoc
            || (r.kind === "page" && this.recent(st, b, `review:${r.targetId}`, now))
            || (task && this.recent(st, b, `task:${r.targetId}`, now))));
        (silent ? quiet : banner).push({ activity: false, row: r });
        if (!silent && r.kind === "page") reserve(`review:${r.targetId}`);
        if (!silent && task) reserve(`task:${r.targetId}`);
      }
      const mark = (row, status) => b.setReceipt(row.id, receipt(status, Math.max(now, startOf(row))));
      for (const { row } of quiet) mark(row, "folded");
      if (!banner.length) {
        if (b.changed) await this.persist(actor, b);
        return { status: baseline ? "baseline" : "unchanged", count: 0, ...wake };
      }
      const lead = banner[0];
      let facts = {}, excerpt = "", item = "";
      try { facts = (await this.settle(() => this.facts(lead.row, lead.activity, ctx), {})) || {}; } catch {}
      try { item = plainTitle(String(facts.item || (await this.settle(() => this.title(lead.row, ctx), "")) || ""), ITEM_CHARS); } catch {}
      if (st.previews) try { excerpt = plainText(await this.settle(() => this.preview(lead.row, lead.activity, ctx), ""), EXCERPT_CHARS); } catch {}
      if (this.disposed || !this.current(actor, ctx)) return { status: "changed", count: 0 };
      for (const { row } of banner) mark(row, "submitted");
      await this.persist(actor, b);
      const fail = async () => {
        const failed = new BucketDraft(this.state.actors[actor]);
        for (const { row } of banner) {
          const e = failed.receipts[row.id];
          failed.setReceipt(row.id, receipt("failed", e.at, e.until));
        }
        for (const [g, tm] of previous) failed.restoreFold(g, tm);
        await this.persist(actor, failed);
      };
      if (this.disposed || !this.current(actor, ctx)) {
        await fail();
        return { status: "changed", count: 0 };
      }
      const first = this.line(lead, st, ctx, facts, excerpt), id = banner.length === 1 ? lead.row.id : null, ids = banner.map(({ row }) => row.id);
      const body = banner.length === 1 ? first : t("{count} new updates · {text}", { count: banner.length, text: first });
      let res;
      try {
        res = this.notify({
          title: item || "Orbit", body, tag: `orbit-${actor}`,
          onClick: () => { if (!this.disposed && this.clickable(actor, ctx)) return this.open(actor, id, ctx); },
        });
      } catch { res = { ok: false, status: "error" }; }
      if (res?.ok) shared.delivered(ids);
      else {
        await fail();
        this.report("Native delivery was unavailable. Your notifications stay in the inbox; grant notification permission and use Retry failed banners.");
      }
      return { status: res?.ok ? "submitted" : "failed", count: banner.length, ids, ...wake };
    });
  }
  line({ activity, row }, st, ctx, facts = {}, excerpt = "") {
    const name = displayName(row.sender || facts.sender || "", members(ctx), row.agent === true && row.kind !== "agent");
    const tx = [activity ? activityText(row, name, "", facts) : reminderText(row, name, "", facts), contextText(facts.context)].filter(Boolean).join(" · ");
    return st.previews && excerpt ? t("{text}: {excerpt}", { text: tx, excerpt }) : tx;
  }
  snooze(actor, id, ms, rows, ctx) {
    return this.serial(async () => {
      if (!this.current(actor, ctx) || !validLogin(actor) || !validRows(rows).some(r => r.id === id && !r.acknowledged)) {
        throw new Error("Reminder or identity changed; refresh before snoozing.");
      }
      if (!Number.isSafeInteger(ms) || ms < 60000 || ms > 30 * DAY) throw new Error("Snooze must be between one minute and 30 days.");
      if (!Object.hasOwn(this.state.actors, actor)) throw new Error("Wait for the notification baseline before snoozing.");
      const now = this.clock(), b = new BucketDraft(this.state.actors[actor]);
      b.setReceipt(id, receipt("snoozed", now, now + ms));
      await this.persist(actor, b);
    });
  }
  retry(actor, rows, ctx) {
    return this.serial(async () => {
      if (!validLogin(actor) || !this.current(actor, ctx)) throw new Error("Refresh the current identity before retrying.");
      if (!Object.hasOwn(this.state.actors, actor)) return;
      const b = new BucketDraft(this.state.actors[actor]);
      for (const r of validRows(rows)) if (!r.acknowledged && b.receipts[r.id]?.status === "failed") b.dropReceipt(r.id);
      for (const r of b.inbox) if (b.receipts[r.id]?.status === "failed") b.setReceipt(r.id, receipt("pending", this.clock()));
      if (b.changed) await this.persist(actor, b);
    });
  }
  dispose() { this.disposed = true; }
}

module.exports = {
  ACCEPTANCE, TEMPLATES, REMINDERS, NotificationDelivery, initialState, validateState, validateBucket, migrateState,
  validRecent, validChange, validRows, displayName, activityText, reminderText, contextText, quote, plainText, plainTitle,
  rowId, RECENT, dateText, cluster, missedByFeed, LIMIT, INBOX, KINDS, FEED, BUCKET_PARTS, PREFERENCE_KEYS, PRUNE_INTERVAL_MS, BANNER_FACTS_TIMEOUT_MS,
  ...links,
};
