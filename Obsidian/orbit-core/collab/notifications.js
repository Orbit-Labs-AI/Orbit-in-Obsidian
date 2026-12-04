"use strict";

const { validLogin } = require("../runtime/login");
const { digest } = require("../markdown/markdown");
const { t, language } = require("../runtime/i18n");
const HASH = /^[a-f0-9]{64}$/, SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/, REASON = /^[a-z][a-z0-9-]{0,63}$/;
const LIMIT = 20000, INBOX = 500, MINUTE = 60000, DAY = 86400000, RETENTION = 30 * DAY, FOLD_MAX = 240, PAGE_GRACE = 2 * MINUTE;
const CAP = 15000, RECENT = 300;
const ITEM_CHARS = 40, EXCERPT_CHARS = 120;
const KINDS = Object.freeze(["mention", "comment", "edit", "decision", "review", "agent", "task"]), LEGACY_KINDS = KINDS.slice(0, 6);
const STATUSES = ["baseline", "pending", "submitted", "folded", "snoozed", "failed"];
const ROW_KINDS = ["mention", "comment", "edit", "decision", "assignment", "summary", "notice", "agent", "release", "task", "message"];
const FEED = 2;
const CATEGORIES = ["assignment", "mention-candidate", "decision-request-candidate", "deadline", "document-review", "vote", "draft", "expired", "comment-mention", "page-review",
  "page-rereview", "page-revise", "decision-tie", "decision-unanswered", "decision-edited", "decision-ended", "sync-conflict", "release-update", "decision-close"];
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
const TEMPLATES = Object.fromEntries(REASONS.flatMap(([code, pair, alias]) => [[code, pair], ...(alias ? [[alias, pair]] : [])]));
const UPDATED = ["{name} updated {item}", "{name} updated something that concerns you"], CLOSED = ["Decision {item} closed", "Decision closed"];
const RANK = Object.fromEntries(REASONS.flatMap(([code, , alias], order) => [[code, order], ...(alias ? [[alias, order]] : [])]));
const REVIEW = [["{name} asked you to review {item}", "{name} asked you to review this page"], ["{item} waits for your review", "An agent page waits for your review"]];
const REMINDERS = {
  "page-review": REVIEW, "document-review": REVIEW,
  "page-rereview": [["{name} revised {item}: please review it again", "{name} revised this page: please review it again"], ["{item} was revised: please review it again", "Revised page waits for your re-review"]],
  "page-revise": [["{name} requested changes to {item}", "{name} requested changes to your page"], ["Changes were requested to {item}", "Changes were requested on your page"]],
  assignment: [["{name} assigned you the task {item}", "{name} assigned you this task"], ["Your task {item}", "Your task"]],
  deadline: [null, ["Task {item} is due soon", "This task is due soon"]], overdue: [null, ["Task {item} is overdue", "This task is overdue"]],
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
const rank = reason => (Object.hasOwn(RANK, reason) ? RANK[reason] : -1);
const HEADLINE = ["kind", "reason", "line", "endLine", "lineKey", "blockKey", "base", "eventId", "commentId", "topicKind", "topicId", "decisionId", "request", "head"];
const NOTICES = {
  "history-rewritten": "Git history changed; activity between {from} and {to} may be incomplete",
  "feed-unavailable": "Git activity failed three times in a row. Reminders still arrive; the status above shows the reason.",
  "file-too-large": "A changed file is over 1 MiB, so its activity was not analyzed.",
  "event-unreadable": "A collaboration event file could not be read, so its activity was not analyzed.",
  "git-failed": "Git could not read a changed file, so its activity was not analyzed.",
};
const clone = value => JSON.parse(JSON.stringify(value));
const object = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const stamp = value => Number.isSafeInteger(value) && value >= 0;
const text = max => value => typeof value === "string" && value.length <= max;
const strings = max => value => Array.isArray(value) && value.length <= 20 && value.every(text(max));
const minutes = min => value => Number.isSafeInteger(value) && value >= min && value <= FOLD_MAX;
const receipt = (status, at, until = 0) => Object.freeze({ status, at, until });
const emptyActor = () => ({ receipts: {}, folds: {}, cursor: null, inbox: [], rebaseline: true, feed: FEED, recent: [] });
const PRUNE_INTERVAL_MS = 10 * MINUTE;
const BANNER_FACTS_TIMEOUT_MS = 10000;
const PREFERENCE_KEYS = Object.freeze(["enabled", "previews", "foldMinutes", "threadFoldMinutes", "kinds"]);
const BUCKET_PARTS = Object.freeze(["receipts", "folds", "cursor", "inbox", "rebaseline", "feed", "recent"]);
const STATE_KEYS = Object.freeze(["actors", "enabled", "foldMinutes", "kinds", "previews", "schema", "threadFoldMinutes"]);
const BUCKET_KEYS = Object.freeze(["cursor", "feed", "folds", "inbox", "rebaseline", "receipts", "recent"]);
const RECEIPT_KEYS = Object.freeze(["at", "status", "until"]);
const NO_ROWS = Object.freeze([]);
const exactKeys = (value, keys) => { const own = Object.keys(value); return own.length === keys.length && keys.every(key => Object.hasOwn(value, key)); };
const validReceipt = (id, entry) => HASH.test(id) && object(entry) && exactKeys(entry, RECEIPT_KEYS) && STATUSES.includes(entry.status) && stamp(entry.at) && stamp(entry.until);
const validFold = (group, time) => FIELDS.group(group) && stamp(time);
const sameCursor = (a, b) => (a === null || b === null ? a === b : a.head === b.head && a.at === b.at);
function frozenRow(row) {
  for (const value of Object.values(row)) if (value && typeof value === "object") Object.freeze(value);
  return Object.freeze(row);
}
const copiedRow = row => frozenRow(Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Array.isArray(value) ? [...value] : object(value) ? { ...value } : value])));
const copiedRecent = entry => Object.freeze({ ...entry, paths: Object.freeze([...entry.paths]) });
const byCodeUnits = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
class BucketDraft {
  constructor(base, created = false) {
    this.base = base; this.created = created; this.parts = new Set(created ? BUCKET_PARTS : []);
    this.receiptIds = new Set(); this.foldGroups = new Set();
    for (const part of BUCKET_PARTS) this[part] = base[part];
  }
  get changed() { return this.parts.size > 0; }
  ownReceipts() { if (this.receipts === this.base.receipts) this.receipts = { ...this.base.receipts }; this.parts.add("receipts"); return this.receipts; }
  ownFolds() { if (this.folds === this.base.folds) this.folds = { ...this.base.folds }; this.parts.add("folds"); return this.folds; }
  setReceipt(id, entry) { this.ownReceipts()[id] = entry; this.receiptIds.add(id); }
  dropReceipt(id) { if (!Object.hasOwn(this.receipts, id)) return; delete this.ownReceipts()[id]; this.receiptIds.add(id); }
  setFold(group, time) { this.ownFolds()[group] = time; this.foldGroups.add(group); }
  dropFold(group) { if (!Object.hasOwn(this.folds, group)) return; delete this.ownFolds()[group]; this.foldGroups.add(group); }
  restoreFold(group, time) { if (time === undefined) this.dropFold(group); else this.setFold(group, time); }
  set(part, value) { if (this[part] === value) return; this[part] = value; this.parts.add(part); }
  check(actor) {
    const parts = this.parts, kept = parts.has("inbox") && !this.created ? new Set(this.base.inbox) : new Set();
    if (!validLogin(actor) || typeof this.rebaseline !== "boolean" || !Number.isSafeInteger(this.feed) || this.feed < 1 || !validCursor(this.cursor)
      || (parts.has("recent") && (!Array.isArray(this.recent) || this.recent.length > RECENT || !this.recent.every(validRecent)))
      || (parts.has("inbox") && (!Array.isArray(this.inbox) || this.inbox.length > INBOX || new Set(this.inbox.map(row => row.id)).size !== this.inbox.length
        || !this.inbox.every(row => kept.has(row) || validRow(row))))) throw new Error("Invalid notification recipient state.");
    if (parts.has("folds") && ([...this.foldGroups].some(group => Object.hasOwn(this.folds, group) && !validFold(group, this.folds[group])) || Object.keys(this.folds).length > LIMIT)) throw new Error("Invalid notification fold times.");
    for (const id of this.receiptIds) if (Object.hasOwn(this.receipts, id) && !validReceipt(id, this.receipts[id])) throw new Error("Invalid notification receipt.");
  }
  build() {
    if (!this.changed) return this.base;
    return Object.freeze({ receipts: this.receipts, folds: this.folds, cursor: this.cursor, inbox: Object.freeze(this.inbox), rebaseline: this.rebaseline, feed: this.feed, recent: Object.freeze(this.recent) });
  }
}
const SHA_TEXT = value => typeof value === "string" && SHA.test(value);
function validRecent(entry) {
  return object(entry) && Object.keys(entry).sort().join(",") === "at,base,firstAt,key,paths,sender,session" && typeof entry.key === "string" && /^[scb]:[0-9a-f]{12,64}$/.test(entry.key)
    && typeof entry.sender === "string" && entry.sender.length > 0 && entry.sender.length <= 330 && strings(1024)(entry.paths) && entry.paths.length >= 1 && entry.paths.length <= 8
    && SHA_TEXT(entry.base) && stamp(entry.at) && stamp(entry.firstAt) && typeof entry.session === "string" && /^(?:[0-9a-f]{12})?$/.test(entry.session);
}
const rowId = (actor, ...parts) => digest(JSON.stringify([actor, ...parts]));
const FIELDS = {
  id: value => typeof value === "string" && HASH.test(value), group: value => typeof value === "string" && value.length > 0 && value.length <= 1600,
  kind: value => ROW_KINDS.includes(value), reason: value => typeof value === "string" && REASON.test(value),
  sender: value => value === "" || validLogin(value), senders: value => Array.isArray(value) && value.length <= 50 && value.every(validLogin),
  path: text(1024), line: value => Number.isSafeInteger(value) && value >= 0, eventId: text(256), commentId: text(256), topicKind: text(32), topicId: text(256), decisionId: text(256),
  agent: value => typeof value === "boolean", request: value => typeof value === "boolean", at: stamp, count: value => Number.isSafeInteger(value) && value >= 1 && value <= 1e6,
  head: value => value === "" || (typeof value === "string" && SHA.test(value)), base: value => value === "" || (typeof value === "string" && SHA.test(value)),
  paths: strings(1024), decisions: strings(256), tasks: strings(256), summary: text(200), read: value => typeof value === "boolean",
  added: value => Number.isSafeInteger(value) && value >= 0 && value <= 1e6, removed: value => Number.isSafeInteger(value) && value >= 0 && value <= 1e6,
  endLine: value => Number.isSafeInteger(value) && value >= 0, lineKey: value => typeof value === "string" && /^[0-9a-f]{16}$/.test(value),
  blockKey: value => typeof value === "string" && /^[0-9a-f]{16}$/.test(value),
  change: value => validChange(value),
};
function validChange(value) {
  return object(value) && Object.keys(value).sort().join(",") === "at,base,editor,head,path" && typeof value.path === "string" && value.path.length > 0 && value.path.length <= 1024
    && (value.base === "" || SHA_TEXT(value.base)) && SHA_TEXT(value.head) && validLogin(value.editor) && typeof value.at === "string" && Number.isFinite(Date.parse(value.at)) && value.at.length <= 40;
}
const REQUIRED = ["id", "group", "kind", "reason", "at", "count", "read"];
const SETTINGS = { enabled: value => typeof value === "boolean", previews: value => typeof value === "boolean", foldMinutes: minutes(5), threadFoldMinutes: minutes(1),
  kinds: value => object(value) && Object.entries(value).every(([kind, on]) => KINDS.includes(kind) && typeof on === "boolean") };
const storedKinds = kinds => { const copy = { ...kinds }; if (copy.task !== false) delete copy.task; return copy; };
const withKinds = kinds => ({ ...Object.fromEntries(KINDS.map(kind => [kind, true])), ...kinds });
function initialState() {
  return { schema: 3, enabled: true, previews: false, foldMinutes: 30, threadFoldMinutes: 5, kinds: Object.fromEntries(KINDS.map(kind => [kind, true])), actors: {} };
}
function validRow(row) {
  return object(row) && REQUIRED.every(key => Object.hasOwn(row, key)) && Object.entries(row).every(([key, value]) => Object.hasOwn(FIELDS, key) && FIELDS[key](value));
}
function validCursor(value) {
  return value === null || (object(value) && Object.keys(value).sort().join(",") === "at,head" && typeof value.head === "string" && SHA.test(value.head) && stamp(value.at));
}
function checkPreferences(value) {
  if (!object(value) || !exactKeys(value, STATE_KEYS) || value.schema !== 3
    || !SETTINGS.enabled(value.enabled) || !SETTINGS.previews(value.previews) || !SETTINGS.foldMinutes(value.foldMinutes) || !SETTINGS.threadFoldMinutes(value.threadFoldMinutes)
    || !SETTINGS.kinds(value.kinds) || !LEGACY_KINDS.every(kind => Object.hasOwn(value.kinds, kind)) || !object(value.actors)) throw new Error("Invalid notification state. Preserve data.json and repair it before enabling delivery.");
}
function validateBucket(actor, bucket) {
  if (!validLogin(actor) || !object(bucket) || !exactKeys(bucket, BUCKET_KEYS) || typeof bucket.rebaseline !== "boolean"
    || !Number.isSafeInteger(bucket.feed) || bucket.feed < 1 || !Array.isArray(bucket.recent) || bucket.recent.length > RECENT || !bucket.recent.every(validRecent)
    || !object(bucket.receipts) || !object(bucket.folds) || !validCursor(bucket.cursor) || !Array.isArray(bucket.inbox) || bucket.inbox.length > INBOX
    || !bucket.inbox.every(validRow) || new Set(bucket.inbox.map(row => row.id)).size !== bucket.inbox.length) throw new Error("Invalid notification recipient state.");
  const folds = Object.entries(bucket.folds);
  if (folds.length > LIMIT || folds.some(([group, time]) => !validFold(group, time))) throw new Error("Invalid notification fold times.");
  for (const id in bucket.receipts) if (!validReceipt(id, bucket.receipts[id])) throw new Error("Invalid notification receipt.");
}
function checkState(value) {
  checkPreferences(value);
  for (const [actor, bucket] of Object.entries(value.actors)) validateBucket(actor, bucket);
}
function validateState(value) {
  checkState(value);
  const result = clone(value); result.kinds = withKinds(result.kinds);
  return result;
}
function withBucketDefaults(bucket) {
  if (!object(bucket) || (Object.hasOwn(bucket, "feed") && Object.hasOwn(bucket, "recent"))) return bucket;
  return { ...bucket, ...(Object.hasOwn(bucket, "feed") ? {} : { feed: 1 }), ...(Object.hasOwn(bucket, "recent") ? {} : { recent: [] }) };
}
function upgradeSchemaOne(value) {
  if (Object.keys(value).sort().join(",") !== "actors,enabled,previews,schema" || typeof value.enabled !== "boolean" || typeof value.previews !== "boolean" || !object(value.actors)) throw new Error("Invalid notification state. Preserve data.json and repair it before enabling delivery.");
  const next = { ...initialState(), enabled: value.enabled, previews: value.previews };
  for (const [actor, receipts] of Object.entries(value.actors)) {
    if (!validLogin(actor) || !object(receipts)) throw new Error("Invalid notification recipient receipts.");
    next.actors[actor] = { ...emptyActor(), receipts };
  }
  return next;
}
function publishedBucket(bucket) {
  return Object.freeze({ receipts: bucket.receipts, folds: bucket.folds, cursor: bucket.cursor && Object.freeze({ ...bucket.cursor }), inbox: Object.freeze(bucket.inbox.map(copiedRow)),
    rebaseline: bucket.rebaseline, feed: bucket.feed, recent: Object.freeze(bucket.recent.map(copiedRecent)) });
}
function adoptState(value) {
  const source = object(value) && value.schema === 1 ? upgradeSchemaOne(value) : value;
  const upgradable = object(source) && [2, 3].includes(source.schema) && object(source.actors);
  const candidate = upgradable ? { ...source, schema: 3, actors: Object.fromEntries(Object.entries(source.actors).map(([actor, bucket]) => [actor, withBucketDefaults(bucket)])) } : source;
  checkState(candidate);
  const actors = Object.fromEntries(Object.entries(candidate.actors).map(([actor, bucket]) => [actor, publishedBucket(bucket)]));
  return Object.freeze({ ...candidate, kinds: Object.freeze(withKinds(candidate.kinds)), actors: Object.freeze(actors) });
}
function migrateState(value) { return clone(adoptState(value)); }
function validRows(rows) {
  if (!Array.isArray(rows) || rows.length > LIMIT || rows.some(row => !object(row) || !HASH.test(row.id) || !REMINDER_KINDS.includes(row.kind) || typeof row.targetId !== "string"
    || typeof row.title !== "string" || typeof row.reason !== "string" || (row.sender !== undefined && !validLogin(row.sender)) || (row.acknowledged !== undefined && typeof row.acknowledged !== "boolean")
    || (row.category !== undefined && !CATEGORIES.includes(row.category)) || (row.sourcePath !== undefined && typeof row.sourcePath !== "string"))) throw new Error("Invalid reminder inbox. Update matching Orbit plugins before delivery.");
  return [...new Map(rows.map(row => [row.id, row])).values()];
}

function inboxRow(input, now) {
  if (!object(input) || !FIELDS.id(input.id)) return null;
  const row = { id: input.id, group: FIELDS.group(input.group) ? input.group : `row:${input.id}`, kind: FIELDS.kind(input.kind) ? input.kind : "notice",
    reason: FIELDS.reason(input.reason) ? input.reason : "activity", at: stamp(input.at) ? input.at : now, count: FIELDS.count(input.count) ? input.count : 1, read: false };
  for (const key of Object.keys(FIELDS)) {
    if (Object.hasOwn(row, key) || (key === "summary" && row.kind !== "agent")) continue;
    let value = input[key];
    if (key === "senders" && Array.isArray(value)) value = [...new Set(value.filter(validLogin))].slice(0, 50);
    if (value === undefined || value === null || value === "" || value === false || value === 0 || (Array.isArray(value) && !value.length) || !FIELDS[key](value)) continue;
    row[key] = Array.isArray(value) ? [...value] : object(value) ? clone(value) : value;
  }
  return frozenRow(row);
}
const UNREAD_FOLD = DAY;
const SEPARATE = new Set(["mention", "mention-all", "decision-request", "comment-mention", "comment-mention-all", "assigned-page", "assigned-task"]);
const lasting = row => !SEPARATE.has(row.reason) && !["notice", "release", "message"].includes(row.kind);
function cluster(rows, { foldMinutes = 30, threadMinutes = 5 } = {}) {
  const sorted = [...rows].sort((a, b) => b.at - a.at || byCodeUnits(String(a.id), String(b.id))), last = new Map(), open = new Map(), edits = new Map(), threads = new Map(), out = [];
  const join = (entry, row) => { entry.rows.push(row); entry.oldest = row.at; entry.unread &&= row.read !== true && lasting(row); };
  for (const row of sorted) {
    const window = (String(row.group).startsWith("thread:") ? threadMinutes : foldMinutes) * MINUTE, solo = ["notice", "release", "message", "agent"].includes(row.kind);
    if (row.kind === "edit" && row.path) {
      const previous = edits.get(row.path);
      if (previous && row.sender && previous.sender === row.sender && (previous.oldest - row.at < window || previous.unread === (row.read !== true))) { join(previous, row); continue; }
      const next = { rows: [row], oldest: row.at, newest: row.at, unread: row.read !== true && lasting(row), sender: row.sender || "" };
      out.push(next); edits.set(row.path, next);
      continue;
    }
    if (row.kind === "comment" && row.topicKind === "document" && row.topicId) {
      const thread = threads.get(row.topicId);
      if (thread) { join(thread, row); continue; }
      const next = { rows: [row], oldest: row.at, newest: row.at, unread: row.read !== true && lasting(row), thread: true };
      out.push(next); threads.set(row.topicId, next);
      continue;
    }
    const fold = row.kind === "comment" && row.topicId ? `${row.group}\n${row.topicKind || ""}:${row.topicId}` : row.group;
    const near = solo ? null : last.get(fold), entry = solo ? null : open.get(fold);
    if (near && near.oldest - row.at < window) { join(near, row); continue; }
    if (entry && row.read !== true && lasting(row) && entry.unread && entry.newest - row.at < UNREAD_FOLD) { join(entry, row); continue; }
    const next = { rows: [row], oldest: row.at, newest: row.at, unread: row.read !== true && lasting(row) };
    out.push(next);
    if (!solo) { last.set(fold, next); if (lasting(row)) open.set(fold, next); }
  }
  return out.map(({ rows: members, thread }) => {
    const lead = members[0], best = thread ? lead : members.reduce((top, row) => (rank(row.reason) > rank(top.reason) ? row : top), lead);
    const entry = { ...lead, rows: members, count: members.reduce((sum, row) => sum + (row.count || 1), 0) };
    if (best !== lead) for (const key of HEADLINE) { if (Object.hasOwn(best, key)) entry[key] = best[key]; else delete entry[key]; }
    entry.senders = [...new Set(members.flatMap(row => row.senders || (row.sender ? [row.sender] : [])))].slice(0, 50);
    for (const key of ["added", "removed"]) { const sum = members.reduce((total, row) => total + (row[key] || 0), 0); if (sum) entry[key] = Math.min(1e6, sum); else delete entry[key]; }
    return entry;
  });
}
function prune(bucket, rows, now) {
  const keep = new Set([...rows.map(row => row.id), ...bucket.inbox.map(row => row.id)]);
  const needed = (id, entry) => keep.has(id) || (entry.status === "snoozed" && entry.until > now);
  for (const [id, entry] of Object.entries(bucket.receipts)) if (!needed(id, entry) && now - entry.at > RETENTION) bucket.dropReceipt(id);
  const all = Object.entries(bucket.receipts);
  if (all.length > CAP) for (const [id] of all.filter(([id, entry]) => !needed(id, entry)).sort((a, b) => a[1].at - b[1].at).slice(0, all.length - CAP)) bucket.dropReceipt(id);
  for (const [group, time] of Object.entries(bucket.folds)) if (now - time >= FOLD_MAX * MINUTE) bucket.dropFold(group);
}
function members(context) { try { const list = context?.getMembers?.(); return Array.isArray(list) ? list : []; } catch { return []; } }
function plainText(markdown, limit = 160) {
  const kept = [], keep = value => `\u0000${kept.push(String(value).trim()) - 1}\u0000`;
  let text = String(markdown ?? "").replace(/\u0000/g, "").replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?(?:-->|$)/g, " ").replace(/%%[\s\S]*?(?:%%|$)/g, " ")
    .replace(/(^|\n)(`{3,}|~{3,})[^\n]*\n([\s\S]*?)(?:\n\2[^\n]*(?=\n|$)|(?![\s\S]))/g, (_, lead, fence, code) => lead + keep(code))
    .replace(/(?<!`)(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (_, ticks, code) => keep(code)).replace(/\\\$/g, () => keep("$"))
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => keep(tex))
    .replace(/(^|[^\\$])\$(?=\S)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g, (_, lead, tex) => lead + keep(tex))
    .replace(/\\([\\`*_{}[\]()#+\-.!|~=<>])/g, (_, character) => keep(character));
  const page = target => target.replace(/\.md(?=#|$)/i, "").split("/").at(-1).replace(/#\^?/g, " > ");
  text = text.replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_, target) => page(target)).replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/\[\[([^\]]+)\]\]/g, (_, target) => page(target))
    .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^)]*\))*(?:\s+"[^"]*")?\)/g, "$1").replace(/\[\^[^\]]+\]/g, "")
    .replace(/^[ \t]{0,3}>[ \t]?\[![^\]]*\][+-]?[ \t]*/gm, "").replace(/^[ \t]{0,3}(?:>[ \t]?)+/gm, "").replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[.\][ \t]+)?/gm, "").replace(/^[ \t]*\|?[ \t]*:?-{3,}(?!-)(?:(?::[ \t]*(?:\|[ \t]*)?:?|[ \t]+(?:\|[ \t]*)?:?|\|[ \t]*:?)-{3,}(?!-))*:?[ \t]*\|?[ \t]*$/gm, " ")
    .replace(/^[ \t]*\|(.*)$/gm, (_, row) => row.replace(/\|/g, " "))
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2").replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, "$1$2").replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1$2")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1").replace(/==(?=\S)([\s\S]*?\S)==/g, "$1").replace(/<\/?[A-Za-z][^>]*>/g, "")
    .replace(/(^|\s)\^[A-Za-z0-9-]+(?=\s*$)/gm, "$1")
    .replace(/\u0000(\d+)\u0000/g, (_, index) => kept[Number(index)]).replace(/\s+/g, " ").trim();
  const characters = [...text];
  return characters.length > limit ? `${characters.slice(0, Math.max(1, limit - 1)).join("").trimEnd()}…` : text;
}
const plainTitle = (value, limit = 80) => plainText(value, limit).replace(/^[\s:：,，;；、·.。\-–—]+/u, "");
function displayName(login, roster = [], agent = false) {
  const label = login ? roster.find(member => member?.id === login)?.label : "";
  const name = typeof label === "string" && label.trim() ? label.trim() : login ? `@${login}` : t("Someone");
  return agent ? t("{name} (Agent)", { name }) : name;
}
const quote = title => t("“{title}”", { title: plainTitle(title, ITEM_CHARS) });
const dateFormats = new Map();
function dateText(iso) {
  try {
    const locale = language() === "en" ? "en" : "zh-CN";
    if (!dateFormats.has(locale)) dateFormats.set(locale, new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }));
    return dateFormats.get(locale).format(new Date(iso));
  } catch { return String(iso || "").slice(0, 10); }
}
function activityText(row, name, item = "", facts = {}) {
  const own = (map, key, fallback) => (Object.hasOwn(map, key) ? map[key] : fallback);
  if (row.kind === "notice") return t(own(NOTICES, row.reason, "Some Git activity could not be analyzed ({reason})."), { from: (row.base || "").slice(0, 7), to: (row.head || "").slice(0, 7), reason: row.reason });
  const pair = row.reason === "decision-result" && !facts.outcome ? CLOSED : own(TEMPLATES, row.reason, UPDATED);
  return t(pair[item ? 0 : 1], { name, item, count: row.count, outcome: facts.outcome || "", title: plainTitle(facts.title || facts.item || "", ITEM_CHARS) });
}
function reminderText(row, name, item = "", facts = {}) {
  const category = row.category === "deadline" && row.reason === "Overdue" ? "overdue" : row.category === "assignment" && row.reason === ACCEPTANCE ? "acceptance" : row.category;
  const pair = Object.hasOwn(REMINDERS, category) ? REMINDERS[category] : row.sender && category === undefined ? REMINDERS["comment-mention"] : null;
  const personal = (row.sender || facts.sender) && pair?.[0];
  const reason = t(row.reason, { date: row.due ? dateText(row.due) : "" });
  if (DECISION_REASONS.has(category) && !personal) return item ? t("Decision {item}: {reason}", { item, reason }) : reason;
  if (!pair) return reason;
  const [inline, body] = personal ? pair[0] : pair[1];
  return t(item ? inline : body, { name, item });
}
function contextText(parts = []) {
  return parts.map(part => (typeof part === "string" ? part : Array.isArray(part?.size) ? `+${part.size[0]} −${part.size[1]}` : part?.text || "")).filter(Boolean).join(" · ");
}

class NotificationDelivery {
  constructor({ state = initialState(), save, notify, current = () => true, clickable = current, open = async () => {}, report = () => {}, title = row => (typeof row.title === "string" ? row.title : ""),
    facts = async () => ({}), preview = async () => "", clock = Date.now, setTimer = (callback, ms) => setTimeout(callback, ms), clearTimer = handle => clearTimeout(handle), shared = {} }) {
    this.state = adoptState(state); this.save = save; this.notify = notify; this.current = current; this.clickable = clickable; this.open = open; this.report = report; this.title = title; this.facts = facts;
    this.preview = preview; this.clock = clock; this.setTimer = setTimer; this.clearTimer = clearTimer;
    const call = (name, fallback) => (...args) => { try { return typeof shared[name] === "function" ? shared[name](...args) : fallback; } catch { return fallback; } };
    const read = typeof shared.read === "function" ? call("read", false) : row => row?.read === true;
    const readReminder = typeof shared.readReminder === "function" ? call("readReminder", false) : id => this.shared.seen(id, false);
    const archived = typeof shared.archived === "function" ? call("archived", false) : () => false;
    this.shared = { seen: call("seen", false), snooze: call("snooze", null), deliveredAt: call("deliveredAt", 0), delivered: call("delivered", undefined), read, readReminder, archived };
    this.queue = Promise.resolve(); this.disposed = false;
    this.prunedAt = new Map(); this.inboxViews = new WeakMap(); this.rowViews = new WeakMap();
  }
  serial(action) { const result = this.queue.then(() => { if (this.disposed) throw new Error("Notifications are disabled."); return action(); }); this.queue = result.catch(() => {}); return result; }
  async persist(actor, bucket) {
    bucket.check(actor);
    const next = Object.freeze({ ...this.state, actors: Object.freeze({ ...this.state.actors, [actor]: bucket.build() }) });
    await this.commit(next, { settings: false, actors: { [actor]: [...bucket.parts] } });
  }
  async commit(next, change) { await this.save({ ...next, kinds: storedKinds(next.kinds) }, change); this.state = next; }
  unavailable(actor, context) {
    let transient = false;
    if (validLogin(actor) && this.clickable !== this.current) { try { transient = this.clickable(actor, context) === true; } catch { transient = false; } }
    return transient ? { status: "unavailable", transient: true } : { status: "unavailable" };
  }
  settle(task, fallback) {
    return new Promise((resolve, reject) => {
      let pending;
      try { pending = Promise.resolve(task()); } catch (error) { reject(error); return; }
      const timer = this.setTimer(() => resolve(fallback), BANNER_FACTS_TIMEOUT_MS);
      pending.then(value => { this.clearTimer(timer); resolve(value); }, error => { this.clearTimer(timer); reject(error); });
    });
  }
  cursor(actor) { return this.state.actors[actor]?.cursor || null; }
  receipt(actor, id) { return this.state.actors[actor]?.receipts[id] || null; }
  inbox(actor) {
    const bucket = this.state.actors[actor];
    if (!bucket) return NO_ROWS;
    let views = this.inboxViews.get(bucket);
    if (!views) {
      views = Object.freeze(bucket.inbox.map(row => this.rowView(row, bucket.receipts[row.id]?.status || "")));
      this.inboxViews.set(bucket, views);
    }
    return views;
  }
  rowView(row, delivery) {
    const known = this.rowViews.get(row);
    if (known?.delivery === delivery) return known;
    const view = Object.freeze({ ...row, delivery });
    this.rowViews.set(row, view);
    return view;
  }
  recent(state, bucket, group, now) {
    const time = bucket.folds[group];
    return time !== undefined && now - time < (group.startsWith("thread:") ? state.threadFoldMinutes : state.foldMinutes) * MINUTE;
  }
  unreadEntry(inbox, receipts, row) {
    if (!lasting(row)) return false;
    return inbox.some(item => item.group === row.group && item.id !== row.id && Math.abs(item.at - row.at) < UNREAD_FOLD && lasting(item)
      && ["submitted", "folded"].includes(receipts[item.id]?.status) && !this.shared.read(item));
  }
  pruneWhenDue(actor, bucket, rows, now) {
    const last = this.prunedAt.get(actor);
    if (last !== undefined && now - last < PRUNE_INTERVAL_MS && now >= last) return;
    this.prunedAt.set(actor, now);
    prune(bucket, rows, now);
  }
  async settings(patch) {
    return this.serial(async () => {
      if (!object(patch) || !Object.keys(patch).length || Object.entries(patch).some(([key, value]) => !Object.hasOwn(SETTINGS, key) || !SETTINGS[key](value))) throw new Error("Invalid notification preferences.");
      const next = { ...this.state, ...patch, kinds: Object.freeze(withKinds({ ...this.state.kinds, ...patch.kinds })) };
      checkPreferences(next);
      await this.commit(Object.freeze(next), { settings: true, actors: {} });
    });
  }
  ingest(actor, batch, context) {
    return this.serial(async () => {
      if (!validLogin(actor) || !this.current(actor, context)) return { ...this.unavailable(actor, context), added: 0, folded: 0, duplicates: 0 };
      const rows = batch?.rows ?? [], notices = batch?.notices ?? [];
      if (!object(batch) || !Array.isArray(rows) || !Array.isArray(notices) || (batch.cursor !== undefined && !validCursor(batch.cursor))
        || (batch.remove !== undefined && !Array.isArray(batch.remove))) throw new Error("Invalid activity batch.");
      const now = this.clock(), state = this.state, fresh = !Object.hasOwn(state.actors, actor), bucket = new BucketDraft(state.actors[actor] || emptyActor(), fresh), created = new Map();
      const rebuilding = bucket.cursor === null;
      let inbox = batch.reset === true ? [] : [...bucket.inbox];
      let added = 0, folded = 0, duplicates = 0;
      if (Array.isArray(batch.remove) && batch.remove.length) {
        const gone = new Set(batch.remove.filter(id => FIELDS.id(id)));
        const kept = inbox.filter(row => !gone.has(row.id));
        if (kept.length !== inbox.length) {
          for (const row of inbox) if (gone.has(row.id)) bucket.dropReceipt(row.id);
          inbox = kept;
        }
      }
      if (Array.isArray(batch.recent)) {
        const recent = batch.recent.filter(validRecent).slice(-RECENT);
        if (JSON.stringify(recent) !== JSON.stringify(bucket.recent)) bucket.set("recent", Object.freeze(recent.map(copiedRecent)));
      }
      const listed = new Map(inbox.map((row, index) => [row.id, index]));
      const keep = row => { listed.set(row.id, inbox.push(row) - 1); };
      for (const [input, notice] of [...rows.map(row => [row, false]), ...notices.map(row => [row, true])]) {
        const row = inboxRow(notice && object(input) ? { ...input, kind: "notice", group: input.group || `notice:${input.id}` } : input, now);
        if (!row) throw new Error("Activity rows need a SHA-256 id.");
        const known = listed.get(row.id);
        if (known === undefined && bucket.receipts[row.id]) { if (rebuilding) keep(row); duplicates++; continue; }
        if (known !== undefined) {
          const before = JSON.stringify(inbox[known]), next = { ...row, read: inbox[known].read };
          if (JSON.stringify(next) !== before) inbox[known] = frozenRow(next);
          duplicates++; continue;
        }
        if (notice) { keep(row); bucket.setReceipt(row.id, receipt("baseline", now)); added++; continue; }
        if (batch.quiet === true) { keep(row); bucket.setReceipt(row.id, receipt("baseline", now)); added++; continue; }
        const recent = this.recent(state, bucket, row.group, now) || created.has(row.group) || this.unreadEntry(inbox, bucket.receipts, row);
        keep(row); created.set(row.group, row); bucket.setReceipt(row.id, receipt(recent ? "folded" : "pending", now));
        if (recent) folded++; else added++;
      }
      inbox.sort((a, b) => b.at - a.at);
      if (inbox.length > INBOX) {
        const waiting = row => bucket.receipts[row.id]?.status === "pending";
        const drop = new Set([...inbox].sort((a, b) => waiting(a) - waiting(b) || a.at - b.at).slice(0, inbox.length - INBOX).map(row => row.id));
        for (const id of drop) if (bucket.receipts[id]?.status === "pending") bucket.setReceipt(id, receipt("folded", now));
        inbox = inbox.filter(row => !drop.has(row.id));
      }
      if (inbox.length !== bucket.inbox.length || inbox.some((row, index) => row !== bucket.inbox[index])) bucket.set("inbox", Object.freeze(inbox));
      if (batch.cursor !== undefined) {
        const cursor = batch.cursor && Object.freeze({ head: batch.cursor.head, at: batch.cursor.at });
        if (!sameCursor(cursor, bucket.cursor)) bucket.set("cursor", cursor);
      }
      if (Number.isSafeInteger(batch.feed) && batch.feed >= 1) bucket.set("feed", batch.feed);
      if (!bucket.changed) return { status: "ingested", added, folded, duplicates };
      await this.persist(actor, bucket);
      return { status: "ingested", added, folded, duplicates };
    });
  }
  refresh(actor, input, context) {
    return this.serial(async () => {
      if (!validLogin(actor) || !this.current(actor, context)) return { ...this.unavailable(actor, context), count: 0 };
      const { reminders = [], feedHealthy = false, analyzed = () => true, held = () => false } = Array.isArray(input) ? { reminders: input } : object(input) ? input : {};
      const rows = validRows(reminders), now = this.clock(), state = this.state, fresh = !Object.hasOwn(state.actors, actor);
      const bucket = new BucketDraft(state.actors[actor] || emptyActor(), fresh);
      let baseline = false;
      if (bucket.rebaseline) {
        for (const row of rows) if (!bucket.receipts[row.id]) bucket.setReceipt(row.id, receipt("baseline", now));
        bucket.set("rebaseline", false); baseline = true;
      }
      this.pruneWhenDue(actor, bucket, rows, now);
      if (!state.enabled) { if (bucket.changed) await this.persist(actor, bucket); return { status: baseline ? "baseline" : "disabled", count: 0 }; }
      const banner = [], quiet = [], previous = new Map(), shared = this.shared;
      const reserve = group => { if (!previous.has(group)) previous.set(group, bucket.folds[group]); bucket.setFold(group, now); };
      for (const row of bucket.inbox) if (bucket.receipts[row.id]?.status === "pending") (row.kind !== "notice" && state.kinds[ACTIVITY_KIND[row.kind]] !== false && !shared.seen(row.id, true) && !shared.read(row) ? banner : quiet).push({ activity: true, row });
      for (const row of rows) {
        const snooze = shared.snooze(row.id), entry = bucket.receipts[row.id];
        if (!snooze || !Number.isSafeInteger(snooze.until) || (entry && entry.at >= snooze.at) || (entry?.status === "snoozed" && entry.until === snooze.until)) continue;
        bucket.setReceipt(row.id, receipt("snoozed", now, snooze.until));
      }
      banner.sort((a, b) => (b.row.kind === "agent") - (a.row.kind === "agent") || b.row.at - a.row.at);
      for (const { row } of banner) { reserve(row.group); if (row.kind === "agent") for (const path of row.paths || []) reserve(`review:${path}`); }
      const docWindow = state.foldMinutes * MINUTE;
      for (const row of rows) {
        const entry = bucket.receipts[row.id];
        if (row.kind === "page" && !row.acknowledged && !entry && !this.recent(state, bucket, `review:${row.targetId}`, now)) {
          bucket.setReceipt(row.id, receipt("pending", now, now + PAGE_GRACE)); continue;
        }
        const waiting = row.kind === "page" && entry?.status === "pending";
        if (waiting && entry.until > now) continue;
        if (row.acknowledged || shared.archived(row) || (entry && !waiting && !(entry.status === "snoozed" && entry.until <= now))) continue;
        const kind = row.kind === "page" ? "review" : REMINDER_KIND[row.category] || "", task = row.kind === "task" && TASK_REMINDERS.has(row.category);
        const holding = path => { try { return Boolean(path) && held(path) === true; } catch { return false; } };
        const source = row.sourcePath || "";
        const announced = QUIET.has(row.category) && (row.category === "comment-mention" ? feedHealthy : analyzed(source) && (feedHealthy || holding(source)));
        const snoozed = entry?.status === "snoozed", snooze = snoozed ? shared.snooze(row.id) : null;
        if (snoozed && snooze && shared.deliveredAt(row.id) > snooze.at) { quiet.push({ activity: false, row }); continue; }
        const silent = row.kind === "release" || shared.readReminder(row.id) || (kind && state.kinds[kind] === false)
          || (!snoozed && (announced || shared.seen(row.id, false)
            || (row.category === "assignment" && row.sourcePath && Object.entries(bucket.folds).some(([group, time]) => group.startsWith(`doc:${row.sourcePath}:`) && now - time < docWindow))
            || (row.kind === "page" && this.recent(state, bucket, `review:${row.targetId}`, now))
            || (task && this.recent(state, bucket, `task:${row.targetId}`, now))));
        (silent ? quiet : banner).push({ activity: false, row });
        if (!silent && row.kind === "page") reserve(`review:${row.targetId}`);
        if (!silent && task) reserve(`task:${row.targetId}`);
      }
      for (const { row } of quiet) bucket.setReceipt(row.id, receipt("folded", now));
      if (!banner.length) { if (bucket.changed) await this.persist(actor, bucket); return { status: baseline ? "baseline" : "unchanged", count: 0 }; }
      const lead = banner[0];
      let facts = {}, excerpt = "", item = "";
      try { facts = (await this.settle(() => this.facts(lead.row, lead.activity, context), {})) || {}; } catch { facts = {}; }
      try { item = plainTitle(String(facts.item || (await this.settle(() => this.title(lead.row, context), "")) || ""), ITEM_CHARS); } catch { item = ""; }
      if (state.previews) { try { excerpt = plainText(await this.settle(() => this.preview(lead.row, lead.activity, context), ""), EXCERPT_CHARS); } catch { excerpt = ""; } }
      if (this.disposed || !this.current(actor, context)) return { status: "changed", count: 0 };
      for (const { row } of banner) bucket.setReceipt(row.id, receipt("submitted", now));
      await this.persist(actor, bucket);
      shared.delivered(banner.map(({ row }) => row.id));
      const fail = async () => {
        const failed = new BucketDraft(this.state.actors[actor]);
        for (const { row } of banner) { const entry = failed.receipts[row.id]; failed.setReceipt(row.id, receipt("failed", entry.at, entry.until)); }
        for (const [group, time] of previous) failed.restoreFold(group, time);
        await this.persist(actor, failed);
      };
      if (this.disposed || !this.current(actor, context)) { await fail(); return { status: "changed", count: 0 }; }
      const first = this.line(lead, state, context, facts, excerpt), id = banner.length === 1 ? lead.row.id : null;
      const body = banner.length === 1 ? first : t("{count} new updates · {text}", { count: banner.length, text: first });
      let result;
      try { result = this.notify({ title: item || "Orbit", body, tag: `orbit-${actor}`, onClick: () => { if (!this.disposed && this.clickable(actor, context)) return this.open(actor, id, context); } }); }
      catch { result = { ok: false, status: "error" }; }
      if (!result?.ok) {
        await fail();
        this.report("Native delivery was unavailable. Your notifications stay in the inbox; grant notification permission and use Retry failed banners.");
      }
      return { status: result?.ok ? "submitted" : "failed", count: banner.length, ids: banner.map(({ row }) => row.id) };
    });
  }
  line({ activity, row }, state, context, facts = {}, excerpt = "") {
    const name = displayName(row.sender || facts.sender || "", members(context), row.agent === true && row.kind !== "agent");
    const text = [activity ? activityText(row, name, "", facts) : reminderText(row, name, "", facts), contextText(facts.context)].filter(Boolean).join(" · ");
    return state.previews && excerpt ? t("{text}: {excerpt}", { text, excerpt }) : text;
  }
  snooze(actor, id, milliseconds, rows, context) {
    return this.serial(async () => {
      if (!this.current(actor, context) || !validLogin(actor) || !validRows(rows).some(row => row.id === id && !row.acknowledged)) throw new Error("Reminder or identity changed; refresh before snoozing.");
      if (!Number.isSafeInteger(milliseconds) || milliseconds < 60000 || milliseconds > 30 * DAY) throw new Error("Snooze must be between one minute and 30 days.");
      const now = this.clock();
      if (!Object.hasOwn(this.state.actors, actor)) throw new Error("Wait for the notification baseline before snoozing.");
      const bucket = new BucketDraft(this.state.actors[actor]);
      bucket.setReceipt(id, receipt("snoozed", now, now + milliseconds)); await this.persist(actor, bucket);
    });
  }
  retry(actor, rows, context) {
    return this.serial(async () => {
      if (!validLogin(actor) || !this.current(actor, context)) throw new Error("Refresh the current identity before retrying.");
      if (!Object.hasOwn(this.state.actors, actor)) return;
      const bucket = new BucketDraft(this.state.actors[actor]);
      for (const row of validRows(rows)) if (!row.acknowledged && bucket.receipts[row.id]?.status === "failed") bucket.dropReceipt(row.id);
      for (const row of bucket.inbox) if (bucket.receipts[row.id]?.status === "failed") bucket.setReceipt(row.id, receipt("pending", this.clock()));
      if (bucket.changed) await this.persist(actor, bucket);
    });
  }
  dispose() { this.disposed = true; }
}

const {
  documentLifecycle,
  deletedDocument,
  documentEvents,
  reviewPagePath,
  boundDecision,
  documentArchived,
  deletedThread,
} = require("./notification-links");
module.exports = { ACCEPTANCE, TEMPLATES, REMINDERS, NotificationDelivery, initialState, validateState, validateBucket, migrateState, validRecent, validChange, validRows, displayName, activityText, reminderText, contextText, quote, plainText, plainTitle, rowId, dateText, cluster, LIMIT, INBOX, KINDS, FEED, BUCKET_PARTS, PREFERENCE_KEYS, PRUNE_INTERVAL_MS, BANNER_FACTS_TIMEOUT_MS,
  documentLifecycle, deletedDocument, documentEvents, reviewPagePath, boundDecision, documentArchived, deletedThread };
