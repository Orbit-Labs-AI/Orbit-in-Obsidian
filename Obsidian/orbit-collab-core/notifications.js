"use strict";

// Device-local delivery state for Orbit Notify: receipts, fold times, the Git activity cursor and the activity
// inbox. Rows keep kinds, logins, paths, lines, IDs and times only; titles and text come from the live vault. What the
// member's devices must agree on (read marks, delivered banners, snoozes) lives in Notify's account state; the plugin
// passes it in through the `shared` hooks.
const { validLogin } = require("./core");
const { digest } = require("./markdown");
const { t, language } = require("./i18n");
const HASH = /^[a-f0-9]{64}$/, SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/, REASON = /^[a-z][a-z0-9-]{0,63}$/;
const LIMIT = 20000, INBOX = 500, MINUTE = 60000, DAY = 86400000, RETENTION = 30 * DAY, FOLD_MAX = 240, PAGE_GRACE = 2 * MINUTE;
// Receipts per identity stay below CAP: beyond it the oldest that no listed reminder or inbox row needs leave first.
// RECENT: at most this many finished editing changes are remembered per identity (activity.groupChanges seeds).
const CAP = 15000, RECENT = 300;
// Banner previews stay short: the native adapter caps the body at 500 characters, and a lock screen shows less. Items
// (the titles that notifications name) are cut to about 40 characters.
const ITEM_CHARS = 40, EXCERPT_CHARS = 120;
// `task` (task updates: a task you created was completed) came with Orbit Collab 0.0.6. Builds before it refuse a
// `kinds` object that names it, so a saved state leaves `task` out while it is on (the default); see persist().
const KINDS = Object.freeze(["mention", "comment", "edit", "decision", "review", "agent", "task"]), LEGACY_KINDS = KINDS.slice(0, 6);
const STATUSES = ["baseline", "pending", "submitted", "folded", "snoozed", "failed"];
const ROW_KINDS = ["mention", "comment", "edit", "decision", "assignment", "summary", "notice", "agent", "release", "task"];
// The activity feed's format: rows of feed 2 are keyed by editing change, so every device of a reader derives the same
// rows. A bucket of an older feed is rebuilt once (FEED below).
const FEED = 2;
// `expired` comes only from Identity builds before the computed vote state; `decision-ended` replaced it.
const CATEGORIES = ["assignment", "mention-candidate", "decision-request-candidate", "deadline", "document-review", "vote", "draft", "expired", "comment-mention", "page-review",
  "page-rereview", "page-revise", "decision-tie", "decision-unanswered", "decision-edited", "decision-ended", "sync-conflict", "release-update", "decision-close"];
// Reminder kinds: Identity's (task, decision, document, page) and Notify's own: sync conflicts from Orbit Sync and
// suite updates from release records.
const REMINDER_KINDS = ["task", "decision", "document", "page", "sync", "release"];
// Decision reminders that say why in their reason: the inbox prefixes the decision, the banner body is the reason itself.
const DECISION_REASONS = new Set(["expired", "decision-tie", "decision-unanswered", "decision-edited"]);
// Task reminders that an assigned-task activity row about the same task already announces (or that announce it first).
const TASK_REMINDERS = new Set(["assignment", "deadline"]);
// While the Git feed is healthy it announces these events with a sender, so their reminders stay quiet.
const QUIET = new Set(["mention-candidate", "decision-request-candidate", "comment-mention"]);
const ACTIVITY_KIND = { mention: "mention", assignment: "mention", comment: "comment", edit: "edit", summary: "edit", decision: "decision", agent: "agent", release: "release", task: "task" };
// `decision-ended` tells that a vote one could answer is over, like a result: the Decision results switch covers it.
const REMINDER_KIND = { "mention-candidate": "mention", "decision-request-candidate": "mention", "comment-mention": "comment", "page-review": "review", "decision-ended": "decision" };
// The reason of a task submitted for acceptance (status in-review), Identity's to-do for the task's owner. Its category
// stays `assignment`, which every Notify build accepts; the reason picks its sentence.
const ACCEPTANCE = "Waiting for your acceptance";
// The words of every notification name who did what to which item. Each pair is the inbox headline, with the quoted
// item as {item}, and the banner body, whose banner title is the item itself. Activity reasons: comment relations accept
// both the activity module's spelling and the shorter one.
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
];
const TEMPLATES = Object.fromEntries(REASONS.flatMap(([code, pair, alias]) => [[code, pair], ...(alias ? [[alias, pair]] : [])]));
const UPDATED = ["{name} updated {item}", "{name} updated something that concerns you"], CLOSED = ["Decision {item} closed", "Decision closed"];
// Rows that fold into one inbox row show the most specific reason among them (a later entry above ranks higher).
const RANK = Object.fromEntries(REASONS.flatMap(([code, , alias], order) => [[code, order], ...(alias ? [[alias, order]] : [])]));
// Reminder sentences by category: [with the person behind the reminder (author, reviewer, owner, commenter), without one].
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
  // The member whose change met yours; Orbit Sync names the other side of the conflict.
  "sync-conflict": [["Sync conflict in {item} with {name}", "Sync conflict with {name}"], ["Sync conflict in {item}", "Sync conflict on a page"]],
  // A suite release that this device does not run yet; it completes by itself once every plugin of the release runs.
  "release-update": [["{name} released an update: {item}", "{name} released an update"], ["Update to {item}", "Update Orbit"]],
  // The owner who edited the decision; without one, the reason says it (DECISION_REASONS).
  "decision-edited": [["{name} edited the decision {item}: please review it and vote again", "{name} edited this decision: please review it and vote again"], null],
  // Voting ended by its deadline (computed, so nobody sent it); it never names a result.
  "decision-ended": [null, ["Voting on {item} has ended: open it to see the result", "This vote has ended: open it to see the result"]],
  // Every eligible member voted on the reader's vote without a deadline (0.0.9): only its owner ends it.
  "decision-close": [null, ["Everyone voted on {item}: end the vote to record the result", "Everyone voted: end the vote to record the result"]],
  // An assignment row whose reason is ACCEPTANCE: the reader owns a task that was submitted for acceptance.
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
const receipt = (status, at, until = 0) => ({ status, at, until });
const emptyActor = () => ({ receipts: {}, folds: {}, cursor: null, inbox: [], rebaseline: true, feed: FEED, recent: [] });
// A finished editing change the feed already analyzed: later commits that belong to it (a late push, a window that starts
// inside it) join it under the same key, so its row is updated in place instead of a second row appearing.
const SHA_TEXT = value => typeof value === "string" && SHA.test(value);
function validRecent(entry) {
  return object(entry) && Object.keys(entry).sort().join(",") === "at,base,firstAt,key,paths,sender,session" && typeof entry.key === "string" && /^[scb]:[0-9a-f]{12,64}$/.test(entry.key)
    && typeof entry.sender === "string" && entry.sender.length > 0 && entry.sender.length <= 330 && strings(1024)(entry.paths) && entry.paths.length >= 1 && entry.paths.length <= 8
    && SHA_TEXT(entry.base) && stamp(entry.at) && stamp(entry.firstAt) && typeof entry.session === "string" && /^(?:[0-9a-f]{12})?$/.test(entry.session);
}
// The key formula of activity.rowId, kept here so Notify's own rows never depend on the feed modules.
const rowId = (actor, ...parts) => digest(JSON.stringify([actor, ...parts]));
const FIELDS = {
  id: value => typeof value === "string" && HASH.test(value), group: value => typeof value === "string" && value.length > 0 && value.length <= 1600,
  kind: value => ROW_KINDS.includes(value), reason: value => typeof value === "string" && REASON.test(value),
  sender: value => value === "" || validLogin(value), senders: value => Array.isArray(value) && value.length <= 50 && value.every(validLogin),
  path: text(1024), line: value => Number.isSafeInteger(value) && value >= 0, eventId: text(256), commentId: text(256), topicKind: text(32), topicId: text(256), decisionId: text(256),
  agent: value => typeof value === "boolean", request: value => typeof value === "boolean", at: stamp, count: value => Number.isSafeInteger(value) && value >= 1 && value <= 1e6,
  head: value => value === "" || (typeof value === "string" && SHA.test(value)), base: value => value === "" || (typeof value === "string" && SHA.test(value)),
  paths: strings(1024), decisions: strings(256), tasks: strings(256), summary: text(200), read: value => typeof value === "boolean",
  // Edit sizes: lines another member added and removed on the page (numbers, never text).
  added: value => Number.isSafeInteger(value) && value >= 0 && value <= 1e6, removed: value => Number.isSafeInteger(value) && value >= 0 && value <= 1e6,
  // Where a row's lines are at head and the content keys that find them again after later edits (reveal.js digests,
  // never text); rows stored before these fields existed load as they are.
  endLine: value => Number.isSafeInteger(value) && value >= 0, lineKey: value => typeof value === "string" && /^[0-9a-f]{16}$/.test(value),
  blockKey: value => typeof value === "string" && /^[0-9a-f]{16}$/.test(value),
  // An edit row's change (changes.js): the note, the net diff's base and head commits, the editor and the head's time.
  change: value => validChange(value),
};
function validChange(value) {
  return object(value) && Object.keys(value).sort().join(",") === "at,base,editor,head,path" && typeof value.path === "string" && value.path.length > 0 && value.path.length <= 1024
    && (value.base === "" || SHA_TEXT(value.base)) && SHA_TEXT(value.head) && validLogin(value.editor) && typeof value.at === "string" && Number.isFinite(Date.parse(value.at)) && value.at.length <= 40;
}
const REQUIRED = ["id", "group", "kind", "reason", "at", "count", "read"];
const SETTINGS = { enabled: value => typeof value === "boolean", previews: value => typeof value === "boolean", foldMinutes: minutes(5), threadFoldMinutes: minutes(1),
  kinds: value => object(value) && Object.entries(value).every(([kind, on]) => KINDS.includes(kind) && typeof on === "boolean") };
// The kinds as stored: `task` stays out while it is on, so builds before 0.0.6 still read a file (or the team settings
// Orbit Sync shares) that this build wrote; a missing `task` reads as on.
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
function validateState(value) {
  if (!object(value) || Object.keys(value).sort().join(",") !== "actors,enabled,foldMinutes,kinds,previews,schema,threadFoldMinutes" || value.schema !== 3
    || !SETTINGS.enabled(value.enabled) || !SETTINGS.previews(value.previews) || !SETTINGS.foldMinutes(value.foldMinutes) || !SETTINGS.threadFoldMinutes(value.threadFoldMinutes)
    || !SETTINGS.kinds(value.kinds) || !LEGACY_KINDS.every(kind => Object.hasOwn(value.kinds, kind)) || !object(value.actors)) throw new Error("Invalid notification state. Preserve data.json and repair it before enabling delivery.");
  for (const [actor, bucket] of Object.entries(value.actors)) {
    if (!validLogin(actor) || !object(bucket) || Object.keys(bucket).sort().join(",") !== "cursor,feed,folds,inbox,rebaseline,receipts,recent" || typeof bucket.rebaseline !== "boolean"
      || !Number.isSafeInteger(bucket.feed) || bucket.feed < 1 || !Array.isArray(bucket.recent) || bucket.recent.length > RECENT || !bucket.recent.every(validRecent)
      || !object(bucket.receipts) || !object(bucket.folds) || !validCursor(bucket.cursor) || !Array.isArray(bucket.inbox) || bucket.inbox.length > INBOX
      || !bucket.inbox.every(validRow) || new Set(bucket.inbox.map(row => row.id)).size !== bucket.inbox.length) throw new Error("Invalid notification recipient state.");
    const folds = Object.entries(bucket.folds);
    if (folds.length > LIMIT || folds.some(([group, time]) => !FIELDS.group(group) || !stamp(time))) throw new Error("Invalid notification fold times.");
    for (const [id, entry] of Object.entries(bucket.receipts)) {
      if (!HASH.test(id) || !object(entry) || Object.keys(entry).sort().join(",") !== "at,status,until" || !STATUSES.includes(entry.status) || !stamp(entry.at) || !stamp(entry.until)) throw new Error("Invalid notification receipt.");
    }
  }
  const result = clone(value); result.kinds = withKinds(result.kinds);
  return result;
}
// Schema 1 kept receipts only. Its receipts stay; current reminders are rebaselined quietly at the next refresh,
// because reminder IDs became stable per subject in schema 2. Schema 2 buckets gain `feed: 1`, so the activity feed
// rebuilds them once in the deterministic format (feed 2).
function migrateState(value) {
  // Schema 3 files of builds before the changes memory lack `recent`.
  if (object(value) && [2, 3].includes(value.schema) && object(value.actors)) {
    const next = clone(value); next.schema = 3;
    for (const bucket of Object.values(next.actors)) {
      if (!object(bucket)) continue;
      if (!Object.hasOwn(bucket, "feed")) bucket.feed = 1;
      if (!Object.hasOwn(bucket, "recent")) bucket.recent = [];
    }
    return validateState(next);
  }
  if (!object(value) || value.schema !== 1) return validateState(value);
  if (Object.keys(value).sort().join(",") !== "actors,enabled,previews,schema" || typeof value.enabled !== "boolean" || typeof value.previews !== "boolean" || !object(value.actors)) throw new Error("Invalid notification state. Preserve data.json and repair it before enabling delivery.");
  const next = { ...initialState(), enabled: value.enabled, previews: value.previews };
  for (const [actor, receipts] of Object.entries(value.actors)) {
    if (!validLogin(actor) || !object(receipts)) throw new Error("Invalid notification recipient receipts.");
    next.actors[actor] = { ...emptyActor(), receipts: clone(receipts) };
  }
  return validateState(next);
}
function validRows(rows) {
  if (!Array.isArray(rows) || rows.length > LIMIT || rows.some(row => !object(row) || !HASH.test(row.id) || !REMINDER_KINDS.includes(row.kind) || typeof row.targetId !== "string"
    || typeof row.title !== "string" || typeof row.reason !== "string" || (row.sender !== undefined && !validLogin(row.sender)) || (row.acknowledged !== undefined && typeof row.acknowledged !== "boolean")
    || (row.category !== undefined && !CATEGORIES.includes(row.category)) || (row.sourcePath !== undefined && typeof row.sourcePath !== "string"))) throw new Error("Invalid reminder inbox. Update matching Orbit plugins before delivery.");
  return [...new Map(rows.map(row => [row.id, row])).values()];
}
function pendingRows(state, actor, rows, now) {
  const receipts = state.actors[actor]?.receipts || {};
  return validRows(rows).filter(row => !row.acknowledged && (!receipts[row.id] || (receipts[row.id].status === "snoozed" && receipts[row.id].until <= now)));
}
// Copy only known, well-typed fields: a feed row never carries comment text or quotations into data.json.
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
  return row;
}
// The inbox's folding, computed when it shows rows (never stored, so every device folds the same rows alike): rows of
// one group less than the group's fold window apart (thread groups use threadMinutes) form one entry, newest first. While
// an entry is unread, older unread rows of its group up to UNREAD_FOLD before its newest row fold into it (one entry per
// person and page until the reader reads it; a read row starts a new entry). Each entry leads with its newest row and
// carries `rows` (all of them, newest first), `count`, `senders`, the summed `added` and `removed`, and the most specific
// reason among them as `reason` (with that row's headline fields). Notices and release rows never fold; agent rows fold
// per group (one page's repeated review requests). Mention, request and assignment rows (SEPARATE) take no part in the unread
// fold: they fold only within the window.
const UNREAD_FOLD = DAY;
// Mentions, requests and assignments always stay their own entry with their own banner: they fold only within the normal window.
const SEPARATE = new Set(["mention", "mention-all", "decision-request", "comment-mention", "comment-mention-all", "assigned-page", "assigned-task"]);
const lasting = row => !SEPARATE.has(row.reason) && !["notice", "release"].includes(row.kind);
function cluster(rows, { foldMinutes = 30, threadMinutes = 5 } = {}) {
  // last: the group's most recent entry (the window fold); open: its most recent entry that can still take unread rows,
  // which a separate mention entry in between does not end.
  const sorted = [...rows].sort((a, b) => b.at - a.at || String(a.id).localeCompare(String(b.id))), last = new Map(), open = new Map(), out = [];
  const join = (entry, row) => { entry.rows.push(row); entry.oldest = row.at; entry.unread &&= row.read !== true && lasting(row); };
  for (const row of sorted) {
    const window = (String(row.group).startsWith("thread:") ? threadMinutes : foldMinutes) * MINUTE, solo = ["notice", "release"].includes(row.kind);
    const near = solo ? null : last.get(row.group), entry = solo ? null : open.get(row.group);
    if (near && near.oldest - row.at < window) { join(near, row); continue; }
    if (entry && row.read !== true && lasting(row) && entry.unread && entry.newest - row.at < UNREAD_FOLD) { join(entry, row); continue; }
    const next = { rows: [row], oldest: row.at, newest: row.at, unread: row.read !== true && lasting(row) };
    out.push(next);
    if (!solo) { last.set(row.group, next); if (lasting(row)) open.set(row.group, next); }
  }
  return out.map(({ rows: members }) => {
    const lead = members[0], best = members.reduce((top, row) => (rank(row.reason) > rank(top.reason) ? row : top), lead);
    const entry = { ...lead, rows: members, count: members.reduce((sum, row) => sum + (row.count || 1), 0) };
    if (best !== lead) for (const key of HEADLINE) { if (Object.hasOwn(best, key)) entry[key] = best[key]; else delete entry[key]; }
    entry.senders = [...new Set(members.flatMap(row => row.senders || (row.sender ? [row.sender] : [])))].slice(0, 50);
    for (const key of ["added", "removed"]) { const sum = members.reduce((total, row) => total + (row[key] || 0), 0); if (sum) entry[key] = Math.min(1e6, sum); else delete entry[key]; }
    return entry;
  });
}
// Receipts keep only {status, at, until}, so an unlisted reminder receipt and an activity receipt look alike: both
// expire after 30 days (activity row IDs are stable, and a row older than the inbox keeps no banner anyway). Receipts of
// listed reminders, of inbox rows (every pending activity row) and of running snoozes always stay. Beyond CAP receipts,
// the oldest of the others leave first, so the file never stops accepting writes.
function prune(bucket, rows, now) {
  let changed = false;
  const keep = new Set([...rows.map(row => row.id), ...bucket.inbox.map(row => row.id)]);
  const needed = (id, entry) => keep.has(id) || (entry.status === "snoozed" && entry.until > now);
  for (const [id, entry] of Object.entries(bucket.receipts)) if (!needed(id, entry) && now - entry.at > RETENTION) { delete bucket.receipts[id]; changed = true; }
  const all = Object.entries(bucket.receipts);
  if (all.length > CAP) {
    for (const [id] of all.filter(([id, entry]) => !needed(id, entry)).sort((a, b) => a[1].at - b[1].at).slice(0, all.length - CAP)) delete bucket.receipts[id];
    changed = true;
  }
  for (const [group, time] of Object.entries(bucket.folds)) if (now - time >= FOLD_MAX * MINUTE) { delete bucket.folds[group]; changed = true; }
  return changed;
}
function members(context) { try { const list = context?.getMembers?.(); return Array.isArray(list) ? list : []; } catch { return []; } }
// Plain text for OS banners: Markdown syntax goes, code and math keep their literal text ($x$ becomes x), whitespace
// collapses and the result stays within `limit` characters. Banners cannot render Markdown, so they never show syntax.
function plainText(markdown, limit = 160) {
  const kept = [], keep = value => `\u0000${kept.push(String(value).trim()) - 1}\u0000`;
  let text = String(markdown ?? "").replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?(?:-->|$)/g, " ").replace(/%%[\s\S]*?(?:%%|$)/g, " ")
    .replace(/(^|\n)(`{3,}|~{3,})[^\n]*\n([\s\S]*?)(?:\n\2[^\n]*(?=\n|$)|(?![\s\S]))/g, (_, lead, fence, code) => lead + keep(code))
    .replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, ticks, code) => keep(code)).replace(/\\\$/g, () => keep("$"))
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => keep(tex))
    .replace(/(^|[^\\$])\$(?=\S)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g, (_, lead, tex) => lead + keep(tex))
    .replace(/\\([\\`*_{}[\]()#+\-.!|~=<>])/g, (_, character) => keep(character));
  const page = target => target.replace(/\.md(?=#|$)/i, "").split("/").at(-1).replace(/#\^?/g, " > ");
  text = text.replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_, target) => page(target)).replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/\[\[([^\]]+)\]\]/g, (_, target) => page(target))
    .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^)]*\))*(?:\s+"[^"]*")?\)/g, "$1").replace(/\[\^[^\]]+\]/g, "")
    .replace(/^[ \t]{0,3}>[ \t]?\[![^\]]*\][+-]?[ \t]*/gm, "").replace(/^[ \t]{0,3}(?:>[ \t]?)+/gm, "").replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[.\][ \t]+)?/gm, "").replace(/^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|?)+[ \t]*$/gm, " ")
    .replace(/^[ \t]*\|(.*)$/gm, (_, row) => row.replace(/\|/g, " "))
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2").replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, "$1$2").replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1$2")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1").replace(/==(?=\S)([\s\S]*?\S)==/g, "$1").replace(/<\/?[A-Za-z][^>]*>/g, "")
    .replace(/(^|\s)\^[A-Za-z0-9-]+(?=\s*$)/gm, "$1")
    .replace(/\u0000(\d+)\u0000/g, (_, index) => kept[Number(index)]).replace(/\s+/g, " ").trim();
  const characters = [...text];
  return characters.length > limit ? `${characters.slice(0, Math.max(1, limit - 1)).join("").trimEnd()}…` : text;
}
// A title as one plain line; a separator left at its start (a candidate line "@alice ：…") is dropped.
const plainTitle = (value, limit = 80) => plainText(value, limit).replace(/^[\s:：,，;；、·.。\-–—]+/u, "");
// Aliases are user content: they are values of t(), never keys.
function displayName(login, roster = [], agent = false) {
  const label = login ? roster.find(member => member?.id === login)?.label : "";
  const name = typeof label === "string" && label.trim() ? label.trim() : login ? `@${login}` : t("Someone");
  return agent ? t("{name} (Agent)", { name }) : name;
}
// The item a notification names: a title quoted and cut to about 40 characters ("「…」" in Chinese).
const quote = title => t("“{title}”", { title: plainTitle(title, ITEM_CHARS) });
// A time in the reader's language, as plain text (when a vote that ran past its deadline now ends).
function dateText(iso) {
  try { return new Intl.DateTimeFormat(language() === "en" ? "en" : "zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)); }
  catch { return String(iso || "").slice(0, 10); }
}
// The sentence of an activity row: with item (the quoted title, or a marker the inbox replaces) it is the inbox headline;
// without it, the banner body under a banner title that names the item. facts.outcome names a decision's result.
function activityText(row, name, item = "", facts = {}) {
  const own = (map, key, fallback) => (Object.hasOwn(map, key) ? map[key] : fallback);
  if (row.kind === "notice") return t(own(NOTICES, row.reason, "Some Git activity could not be analyzed ({reason})."), { from: (row.base || "").slice(0, 7), to: (row.head || "").slice(0, 7), reason: row.reason });
  const pair = row.reason === "decision-result" && !facts.outcome ? CLOSED : own(TEMPLATES, row.reason, UPDATED);
  return t(pair[item ? 0 : 1], { name, item, count: row.count, outcome: facts.outcome || "", title: plainTitle(facts.title || facts.item || "", ITEM_CHARS) });
}
// The sentence of a reminder, named the same way. The person behind it (facts.sender: the page's author, the reviewer who
// asked for changes, the task's owner) or a comment's sender picks the personal form.
function reminderText(row, name, item = "", facts = {}) {
  const category = row.category === "deadline" && row.reason === "Overdue" ? "overdue" : row.category === "assignment" && row.reason === ACCEPTANCE ? "acceptance" : row.category;
  // Older Identity builds sent comment mentions without a category; only those carry a sender.
  const pair = Object.hasOwn(REMINDERS, category) ? REMINDERS[category] : row.sender && category === undefined ? REMINDERS["comment-mention"] : null;
  const personal = (row.sender || facts.sender) && pair?.[0];
  // A decision reason may name when voting now ends: {date}, the row's due time.
  const reason = t(row.reason, { date: row.due ? dateText(row.due) : "" });
  if (DECISION_REASONS.has(category) && !personal) return item ? t("Decision {item}: {reason}", { item, reason }) : reason;
  if (!pair) return reason;
  const [inline, body] = personal ? pair[0] : pair[1];
  return t(item ? inline : body, { name, item });
}
// One line of context after the action: due date, priority, review round, section, size or state, as plain text.
function contextText(parts = []) {
  return parts.map(part => (typeof part === "string" ? part : Array.isArray(part?.size) ? `+${part.size[0]} −${part.size[1]}` : part?.text || "")).filter(Boolean).join(" · ");
}

class NotificationDelivery {
  // facts(row, activity, context) reads what a banner names, live: { item, sender, outcome, context: [parts] }.
  // shared: the member's account state, as hooks. seen(id, activity) is true when another device of the account delivered
  // or read the row; snooze(id) is { until, at } when a device of the account snoozed the reminder (at: when);
  // deliveredAt(id) is when a device of the account last delivered it; delivered(ids) records a banner; read(row) is true
  // when the member read that activity row.
  constructor({ state = initialState(), save, notify, current = () => true, open = async () => {}, report = () => {}, title = row => (typeof row.title === "string" ? row.title : ""),
    facts = async () => ({}), preview = async () => "", clock = Date.now, shared = {} }) {
    this.state = migrateState(state); this.save = save; this.notify = notify; this.current = current; this.open = open; this.report = report; this.title = title; this.facts = facts;
    this.preview = preview; this.clock = clock;
    const call = (name, fallback) => (...args) => { try { return typeof shared[name] === "function" ? shared[name](...args) : fallback; } catch { return fallback; } };
    // read(row): whether the member read that activity row on any device (the account's read marks); the row's own flag otherwise.
    const read = typeof shared.read === "function" ? call("read", false) : row => row?.read === true;
    this.shared = { seen: call("seen", false), snooze: call("snooze", null), deliveredAt: call("deliveredAt", 0), delivered: call("delivered", undefined), read };
    this.queue = Promise.resolve(); this.disposed = false;
  }
  serial(action) { const result = this.queue.then(() => { if (this.disposed) throw new Error("Notifications are disabled."); return action(); }); this.queue = result.catch(() => {}); return result; }
  async persist(next) { validateState(next); const saved = clone(next); saved.kinds = storedKinds(saved.kinds); await this.save(saved); this.state = next; }
  cursor(actor) { return this.state.actors[actor]?.cursor || null; }
  receipt(actor, id) { return this.state.actors[actor]?.receipts[id] || null; }
  inbox(actor) { const bucket = this.state.actors[actor]; return bucket ? bucket.inbox.map(row => ({ ...clone(row), delivery: bucket.receipts[row.id]?.status || "" })) : []; }
  recent(state, bucket, group, now) {
    const time = bucket.folds[group];
    return time !== undefined && now - time < (group.startsWith("thread:") ? state.threadFoldMinutes : state.foldMinutes) * MINUTE;
  }
  // An unread inbox row of the same group, at most UNREAD_FOLD apart, that already had its banner (or was folded under one).
  unreadEntry(bucket, row) {
    if (!lasting(row)) return false;
    return bucket.inbox.some(item => item.group === row.group && item.id !== row.id && Math.abs(item.at - row.at) < UNREAD_FOLD && lasting(item)
      && ["submitted", "folded"].includes(bucket.receipts[item.id]?.status) && !this.shared.read(item));
  }
  async settings(patch) {
    return this.serial(async () => {
      if (!object(patch) || !Object.keys(patch).length || Object.entries(patch).some(([key, value]) => !Object.hasOwn(SETTINGS, key) || !SETTINGS[key](value))) throw new Error("Invalid notification preferences.");
      const next = { ...clone(this.state), ...clone(patch) };
      if (patch.kinds) next.kinds = withKinds({ ...this.state.kinds, ...patch.kinds });
      await this.persist(next);
    });
  }
  // Adds activity rows to the inbox and moves the cursor in one save. A crash before that save replays the batch;
  // stable row IDs and their receipts make the replay silent. Rows are never merged: every device of the reader keeps
  // the same rows, and the inbox folds a group's rows only when it shows them. A row whose group had a banner within its
  // fold window waits as `folded` (no banner). quiet: true (a backfill or rebuild) records every row as `baseline`.
  ingest(actor, batch, context) {
    return this.serial(async () => {
      if (!validLogin(actor) || !this.current(actor, context)) return { status: "unavailable", added: 0, folded: 0, duplicates: 0 };
      const rows = batch?.rows ?? [], notices = batch?.notices ?? [];
      if (!object(batch) || !Array.isArray(rows) || !Array.isArray(notices) || (batch.cursor !== undefined && !validCursor(batch.cursor))
        || (batch.remove !== undefined && !Array.isArray(batch.remove))) throw new Error("Invalid activity batch.");
      const now = this.clock(), next = clone(this.state), fresh = !Object.hasOwn(next.actors, actor), bucket = next.actors[actor] || (next.actors[actor] = emptyActor()), created = new Map();
      const was = { cursor: JSON.stringify(bucket.cursor), feed: bucket.feed, size: bucket.inbox.length };
      // A rebuild starts from an empty inbox; receipts stay, so rows whose IDs did not change stay silent.
      if (batch.reset === true) bucket.inbox = [];
      let added = 0, folded = 0, duplicates = 0, updated = 0;
      // Rows whose subject went away again (an edit the editor undid: its net diff is empty) leave with their receipts,
      // so the same change growing again later brings its row back. A replayed batch removes it again.
      if (Array.isArray(batch.remove) && batch.remove.length) {
        const gone = new Set(batch.remove.filter(id => FIELDS.id(id)));
        const kept = bucket.inbox.filter(row => !gone.has(row.id));
        if (kept.length !== bucket.inbox.length) {
          for (const row of bucket.inbox) if (gone.has(row.id)) delete bucket.receipts[row.id];
          bucket.inbox = kept; updated++;
        }
      }
      if (Array.isArray(batch.recent)) {
        const recent = batch.recent.filter(validRecent).slice(-RECENT);
        if (JSON.stringify(recent) !== JSON.stringify(bucket.recent)) { bucket.recent = recent; updated++; }
      }
      for (const [input, notice] of [...rows.map(row => [row, false]), ...notices.map(row => [row, true])]) {
        const row = inboxRow(notice && object(input) ? { ...input, kind: "notice", group: input.group || `notice:${input.id}` } : input, now);
        if (!row) throw new Error("Activity rows need a SHA-256 id.");
        if (bucket.receipts[row.id] && !bucket.inbox.some(item => item.id === row.id)) { duplicates++; continue; }
        // A row already in the inbox (a change that grew, a replayed batch) is updated in place: same ID, no banner.
        const known = bucket.inbox.findIndex(item => item.id === row.id);
        if (known >= 0) {
          const before = JSON.stringify(bucket.inbox[known]), next = { ...row, read: bucket.inbox[known].read };
          if (JSON.stringify(next) !== before) { bucket.inbox[known] = next; updated++; }
          duplicates++; continue;
        }
        if (notice) { bucket.inbox.push(row); bucket.receipts[row.id] = receipt("baseline", now); added++; continue; }
        if (batch.quiet === true) { bucket.inbox.push(row); bucket.receipts[row.id] = receipt("baseline", now); added++; continue; }
        // A group that had a banner within its fold window (or earlier in this batch), or whose unread entry already had its
        // banner (the inbox folds the row into it), adds its row without a banner.
        const recent = this.recent(next, bucket, row.group, now) || created.has(row.group) || this.unreadEntry(bucket, row);
        bucket.inbox.push(row); created.set(row.group, row); bucket.receipts[row.id] = receipt(recent ? "folded" : "pending", now);
        if (recent) folded++; else added++;
      }
      bucket.inbox.sort((a, b) => b.at - a.at);
      // Over the limit, the oldest rows that already had their turn leave first, and their receipts stay. A pending
      // row leaves (folded, without a banner) only when nothing else can.
      if (bucket.inbox.length > INBOX) {
        const waiting = row => bucket.receipts[row.id]?.status === "pending";
        const drop = new Set([...bucket.inbox].sort((a, b) => waiting(a) - waiting(b) || a.at - b.at).slice(0, bucket.inbox.length - INBOX).map(row => row.id));
        for (const id of drop) if (bucket.receipts[id]?.status === "pending") bucket.receipts[id] = receipt("folded", now);
        bucket.inbox = bucket.inbox.filter(row => !drop.has(row.id));
      }
      if (batch.cursor !== undefined) bucket.cursor = batch.cursor && { head: batch.cursor.head, at: batch.cursor.at };
      if (Number.isSafeInteger(batch.feed) && batch.feed >= 1) bucket.feed = batch.feed;
      // A batch that changed nothing (every row known, the same cursor) is not written again.
      if (!fresh && !added && !folded && !updated && batch.reset !== true && was.cursor === JSON.stringify(bucket.cursor) && was.feed === bucket.feed && was.size === bucket.inbox.length) return { status: "ingested", added, folded, duplicates };
      await this.persist(next);
      return { status: "ingested", added, folded, duplicates };
    });
  }
  refresh(actor, input, context) {
    return this.serial(async () => {
      if (!validLogin(actor) || !this.current(actor, context)) return { status: "unavailable", count: 0 };
      // analyzed(path) tells whether the Git feed reads that page at all; candidates on other pages keep their banners.
      // held(path): another member is still editing that page; its mention reminders wait for the feed's row instead.
      const { reminders = [], feedHealthy = false, analyzed = () => true, held = () => false } = Array.isArray(input) ? { reminders: input } : object(input) ? input : {};
      const rows = validRows(reminders), now = this.clock(), next = clone(this.state);
      let dirty = !Object.hasOwn(next.actors, actor), baseline = false;
      const bucket = next.actors[actor] || (next.actors[actor] = emptyActor());
      // First activation per identity and the schema migration record current reminders quietly. A returning
      // device keeps its receipts, so work that arrived while Obsidian was closed is not baselined.
      if (bucket.rebaseline) {
        for (const row of rows) if (!bucket.receipts[row.id]) bucket.receipts[row.id] = receipt("baseline", now);
        bucket.rebaseline = false; dirty = baseline = true;
      }
      if (prune(bucket, rows, now)) dirty = true;
      if (!next.enabled) { if (dirty) await this.persist(next); return { status: baseline ? "baseline" : "disabled", count: 0 }; }
      const banner = [], quiet = [], previous = new Map(), shared = this.shared;
      const reserve = group => { if (!previous.has(group)) previous.set(group, bucket.folds[group]); bucket.folds[group] = now; };
      // Another device of the account that delivered or read a row already told the member: no second banner.
      for (const row of bucket.inbox) if (bucket.receipts[row.id]?.status === "pending") (row.kind !== "notice" && next.kinds[ACTIVITY_KIND[row.kind]] !== false && !shared.seen(row.id, true) ? banner : quiet).push({ activity: true, row });
      // Snoozes follow the account: a snooze newer than this device's own receipt applies here too.
      for (const row of rows) {
        const snooze = shared.snooze(row.id), entry = bucket.receipts[row.id];
        if (!snooze || !Number.isSafeInteger(snooze.until) || (entry && entry.at >= snooze.at) || (entry?.status === "snoozed" && entry.until === snooze.until)) continue;
        bucket.receipts[row.id] = receipt("snoozed", now, snooze.until); dirty = true;
      }
      banner.sort((a, b) => (b.row.kind === "agent") - (a.row.kind === "agent") || b.row.at - a.row.at);
      // Activity groups are reserved first, so reminders about the same page fold into this run's banner.
      for (const { row } of banner) { reserve(row.group); if (row.kind === "agent") for (const path of row.paths || []) reserve(`review:${path}`); }
      const docWindow = next.foldMinutes * MINUTE;
      for (const row of rows) {
        const entry = bucket.receipts[row.id];
        // A new agent page waits briefly: the agent's notify.review, sent when it finishes, then carries the one
        // banner for it. Without such a notice the page reminder banners once the grace period ends.
        if (row.kind === "page" && !row.acknowledged && !entry && !this.recent(next, bucket, `review:${row.targetId}`, now)) {
          bucket.receipts[row.id] = receipt("pending", now, now + PAGE_GRACE); dirty = true; continue;
        }
        const waiting = row.kind === "page" && entry?.status === "pending";
        if (waiting && entry.until > now) continue;
        if (row.acknowledged || (entry && !waiting && !(entry.status === "snoozed" && entry.until <= now))) continue;
        const kind = row.kind === "page" ? "review" : REMINDER_KIND[row.category] || "", task = row.kind === "task" && TASK_REMINDERS.has(row.category);
        // An expired snooze is the member's own request, so it fires once per account: not when another device of the
        // account already delivered it after the snooze was set.
        const holding = path => { try { return Boolean(path) && held(path) === true; } catch { return false; } };
        // Only pages the feed reads for mentions can be announced (or held) by it; member task pages and boards keep banners.
        const source = row.sourcePath || "";
        const announced = QUIET.has(row.category) && (row.category === "comment-mention" ? feedHealthy : analyzed(source) && (feedHealthy || holding(source)));
        const snoozed = entry?.status === "snoozed", snooze = snoozed ? shared.snooze(row.id) : null;
        if (snoozed && snooze && shared.deliveredAt(row.id) > snooze.at) { quiet.push({ activity: false, row }); continue; }
        // Release to-dos stay quiet: their activity row carries the banner.
        const silent = !snoozed && (announced || row.kind === "release" || shared.seen(row.id, false) || (kind && next.kinds[kind] === false)
          || (row.category === "assignment" && row.sourcePath && Object.entries(bucket.folds).some(([group, time]) => group.startsWith(`doc:${row.sourcePath}:`) && now - time < docWindow))
          || (row.kind === "page" && this.recent(next, bucket, `review:${row.targetId}`, now))
          || (task && this.recent(next, bucket, `task:${row.targetId}`, now)));
        (silent ? quiet : banner).push({ activity: false, row });
        if (!silent && row.kind === "page") reserve(`review:${row.targetId}`);
        // A task reminder that banners first holds the task's group, so the Git feed's assigned-task row for it folds.
        if (!silent && task) reserve(`task:${row.targetId}`);
      }
      for (const { row } of quiet) bucket.receipts[row.id] = receipt("folded", now);
      if (!banner.length) { if (dirty || quiet.length) await this.persist(next); return { status: baseline ? "baseline" : "unchanged", count: 0 }; }
      // Every banner names its item (the banner title) and adds one line of context; previews (off by default) add the
      // start of the text. Both are read from the live vault before anything is reserved; an identity change meanwhile
      // leaves every row pending for the next cycle.
      const lead = banner[0];
      let facts = {}, excerpt = "", item = "";
      try { facts = (await this.facts(lead.row, lead.activity, context)) || {}; } catch { facts = {}; }
      try { item = plainTitle(String(facts.item || (await this.title(lead.row, context)) || ""), ITEM_CHARS); } catch { item = ""; }
      if (next.previews) { try { excerpt = plainText(await this.preview(lead.row, lead.activity, context), EXCERPT_CHARS); } catch { excerpt = ""; } }
      if (this.disposed || !this.current(actor, context)) return { status: "changed", count: 0 };
      // Reserve BEFORE native delivery: reloads/crashes cannot produce a burst of duplicates. A crash in this
      // small window can lose a banner, not the inbox.
      for (const { row } of banner) bucket.receipts[row.id] = receipt("submitted", now);
      await this.persist(next);
      shared.delivered(banner.map(({ row }) => row.id));
      const fail = async () => {
        const failed = clone(next), target = failed.actors[actor];
        for (const { row } of banner) target.receipts[row.id].status = "failed";
        for (const [group, time] of previous) if (time === undefined) delete target.folds[group]; else target.folds[group] = time;
        await this.persist(failed);
      };
      if (this.disposed || !this.current(actor, context)) { await fail(); return { status: "changed", count: 0 }; }
      // One native banner per refresh, regardless of batch size. Every row stays in the inbox or the To do list.
      const first = this.line(lead, next, context, facts, excerpt), id = banner.length === 1 ? lead.row.id : null;
      const body = banner.length === 1 ? first : t("{count} new updates · {text}", { count: banner.length, text: first });
      let result;
      try { result = this.notify({ title: item || "Orbit", body, tag: `orbit-${actor}`, onClick: () => { if (!this.disposed && this.current(actor, context)) return this.open(actor, id, context); } }); }
      catch { result = { ok: false, status: "error" }; }
      if (!result?.ok) {
        await fail();
        this.report("Native delivery was unavailable. Your notifications stay in the inbox; grant notification permission and use Retry failed banners.");
      }
      return { status: result?.ok ? "submitted" : "failed", count: banner.length, ids: banner.map(({ row }) => row.id) };
    });
  }
  // Banner body: who did what, then one line of context ("Bob assigned you this task · Due Oct 28 · High") under a title
  // that names the item; previews add the start of the text. Plain text only: banners cannot render Markdown or math.
  line({ activity, row }, state, context, facts = {}, excerpt = "") {
    const name = displayName(row.sender || facts.sender || "", members(context), row.agent === true && row.kind !== "agent");
    const text = [activity ? activityText(row, name, "", facts) : reminderText(row, name, "", facts), contextText(facts.context)].filter(Boolean).join(" · ");
    return state.previews && excerpt ? t("{text}: {excerpt}", { text, excerpt }) : text;
  }
  snooze(actor, id, milliseconds, rows, context) {
    return this.serial(async () => {
      if (!this.current(actor, context) || !validLogin(actor) || !validRows(rows).some(row => row.id === id && !row.acknowledged)) throw new Error("Reminder or identity changed; refresh before snoozing.");
      if (!Number.isSafeInteger(milliseconds) || milliseconds < 60000 || milliseconds > 30 * DAY) throw new Error("Snooze must be between one minute and 30 days.");
      const next = clone(this.state), now = this.clock();
      if (!Object.hasOwn(next.actors, actor)) throw new Error("Wait for the notification baseline before snoozing.");
      next.actors[actor].receipts[id] = receipt("snoozed", now, now + milliseconds); await this.persist(next);
    });
  }
  retry(actor, rows, context) {
    return this.serial(async () => {
      if (!validLogin(actor) || !this.current(actor, context)) throw new Error("Refresh the current identity before retrying.");
      const next = clone(this.state), bucket = next.actors[actor];
      if (!bucket) return;
      for (const row of validRows(rows)) if (!row.acknowledged && bucket.receipts[row.id]?.status === "failed") delete bucket.receipts[row.id];
      for (const row of bucket.inbox) if (bucket.receipts[row.id]?.status === "failed") bucket.receipts[row.id] = receipt("pending", this.clock());
      await this.persist(next);
    });
  }
  // Read state is device-local, like the rest of this file; null marks every row of the actor.
  setRead(actor, ids, read, context) {
    return this.serial(async () => {
      if (!validLogin(actor) || !this.current(actor, context)) throw new Error("Identity changed. Refresh before acting on notifications.");
      if (ids !== null && (!Array.isArray(ids) || ids.length > INBOX || ids.some(id => typeof id !== "string" || !HASH.test(id)))) throw new Error("Invalid notification IDs.");
      const next = clone(this.state), wanted = ids && new Set(ids);
      let changed = 0;
      for (const row of next.actors[actor]?.inbox || []) if (row.read !== read && (!wanted || wanted.has(row.id))) { row.read = read; changed++; }
      if (changed) await this.persist(next);
      return { changed };
    });
  }
  markRead(actor, ids, context) { return this.setRead(actor, ids, true, context); }
  markUnread(actor, ids, context) { if (!Array.isArray(ids)) return Promise.reject(new Error("Invalid notification IDs.")); return this.setRead(actor, ids, false, context); }
  markAllRead(actor, context) { return this.markRead(actor, null, context); }
  dispose() { this.disposed = true; }
}

// Deleted documents (Orbit Collab 0.1.0). Orbit Identity's `api.documentLifecycle` (version 1) records what happened to
// each page: live, moved, archived, deleted or unknown. Board, Decisions, Notify and the reminder service read it through
// these helpers, which are synchronous and never throw. Only `deleted` hides or archives anything, and only while the
// page stays deleted: a restore brings everything back. `moved` follows the page (up to four hops), and `archived` and
// `unknown` (a sync may be in progress) change nothing. A page that exists in the vault is never deleted, whatever the
// record says. Without the API (an older Identity build) nothing counts as deleted, so every view behaves as before.
const LIFECYCLE_EVENTS = new Set(["created", "moved", "archived", "deleted", "restored"]);
function identityApi(app) { try { return app?.plugins?.plugins?.["orbit-identity"]?.api || null; } catch { return null; } }
function documentLifecycle(app) {
  let api = null;
  try { api = identityApi(app)?.documentLifecycle || null; } catch { api = null; }
  return api && api.version === 1 && typeof api.status === "function" ? api : null;
}
const exists = (app, path) => { try { return Boolean(app?.vault?.getAbstractFileByPath?.(path)); } catch { return false; } };
// `{path, at, by, commit}` of a deleted page (`at` in ms, `by` a login or ""), or null.
function deletedDocument(app, path, lifecycle = documentLifecycle(app)) {
  if (!lifecycle || typeof path !== "string" || !path) return null;
  try {
    let current = path, status = null;
    for (let hop = 0; hop < 4; hop++) {
      if (exists(app, current)) return null;
      status = lifecycle.status(current);
      if (status?.state !== "moved" || typeof status.path !== "string" || !status.path || status.path === current) break;
      current = status.path;
    }
    if (status?.state !== "deleted" || exists(app, current)) return null;
    const at = Number(status.at);
    return { path: current, at: Number.isFinite(at) && at > 0 ? at : 0, by: validLogin(status.by) ? status.by : "", commit: typeof status.commit === "string" ? status.commit : "" };
  } catch { return null; }
}
// The page's lifecycle entries, oldest first: `{event, path, to, at, by, commit}` (`at` in ms); [] without the API.
function documentEvents(app, path, lifecycle = documentLifecycle(app)) {
  if (!lifecycle || typeof lifecycle.history !== "function" || typeof path !== "string" || !path) return [];
  try {
    const list = lifecycle.history(path);
    return (Array.isArray(list) ? list : []).filter(entry => entry && LIFECYCLE_EVENTS.has(entry.event) && Number.isFinite(Number(entry.at)))
      .map(entry => ({ event: entry.event, path: typeof entry.path === "string" ? entry.path : path, to: typeof entry.to === "string" ? entry.to : "", at: Number(entry.at),
        by: validLogin(entry.by) ? entry.by : "", commit: typeof entry.commit === "string" ? entry.commit : "" }))
      .sort((a, b) => a.at - b.at);
  } catch { return []; }
}
// The page a review decision reviews: the decision has the review shape (title "审阅：…", options approve and revise in
// this order) and its rationale links the page (`审阅 [[path|title]]`, written by the review service). "" otherwise.
const REVIEW_SHAPE = ["approve", "revise"].join(",");
function reviewPagePath(values) {
  if (!values || !String(values.title || "").startsWith("审阅：")) return "";
  if ((Array.isArray(values.options) ? values.options : []).map(option => option?.id).join(",") !== REVIEW_SHAPE) return "";
  const match = /\[\[([^\]|#^]+)(?:[|#^][^\]]*)?\]\]/.exec(String(values.rationale || ""));
  const target = match ? match[1].trim() : "";
  return !target ? "" : /\.md$/i.test(target) ? target : `${target}.md`;
}
// A document-bound decision of a deleted page: `{path, at, by, commit, reason}` or null. `reason` is "review" for the
// review decision of a deleted agent page and "block" for a decision whose every block placement was in pages that are
// now deleted and that has no other home (Orbit Decisions' api.documentBound decides that; without it only reviews count).
function boundDecision(app, record, lifecycle = documentLifecycle(app)) {
  if (!lifecycle || !record || typeof record.id !== "string" || !record.values) return null;
  const page = reviewPagePath(record.values);
  if (page) { const gone = deletedDocument(app, page, lifecycle); return gone ? { ...gone, reason: "review" } : null; }
  let found = null;
  try {
    const api = app?.plugins?.plugins?.["orbit-decisions"]?.api;
    found = api?.version === 1 && typeof api.documentBound === "function" ? api.documentBound(record.id) : null;
  } catch { found = null; }
  if (!found || typeof found.path !== "string" || !found.path) return null;
  const at = Number(found.at);
  return { path: found.path, at: Number.isFinite(at) && at > 0 ? at : 0, by: validLogin(found.by) ? found.by : "", commit: typeof found.commit === "string" ? found.commit : "", reason: "block" };
}
// The record as views read it: a document-bound decision of a deleted page counts as archived (read-only, out of open
// lists, counts and reminders) with `archived.derived` "document-deleted"; nothing is written. A record its owner
// archived keeps its own archive entry.
function documentArchived(record, bound) {
  if (!record || !bound || record.archived) return record;
  return { ...record, archived: { actor: bound.by || "", at: bound.at ? new Date(bound.at).toISOString() : "", derived: "document-deleted", path: bound.path } };
}
// A document comment thread whose page is deleted: Orbit Comments reports it (`archived("document", id)` and
// `location(id).status === "deleted"`), else its location's page is deleted by the lifecycle. `{path, at, by}` or null.
function deletedThread(app, id, lifecycle = documentLifecycle(app)) {
  if (!lifecycle || typeof id !== "string" || !id) return null;
  let location = null;
  try { location = identityApi(app)?.comments?.location?.(id) || null; } catch { location = null; }
  if (location?.status === "deleted") {
    const at = Number(location.at), path = typeof location.path === "string" ? location.path : "";
    // A page back in the vault is live, whatever a location computed a moment earlier says.
    if (path && exists(app, path)) return null;
    const known = path ? deletedDocument(app, path, lifecycle) : null;
    return known || { path, at: Number.isFinite(at) && at > 0 ? at : Number.isFinite(Date.parse(location.at)) ? Date.parse(location.at) : 0, by: validLogin(location.by) ? location.by : "", commit: "" };
  }
  return typeof location?.path === "string" && location.path ? deletedDocument(app, location.path, lifecycle) : null;
}
module.exports = { ACCEPTANCE, NotificationDelivery, initialState, validateState, migrateState, validRecent, validChange, pendingRows, validRows, displayName, activityText, reminderText, contextText, quote, plainText, plainTitle, rowId, dateText, cluster, LIMIT, INBOX, KINDS, FEED,
  documentLifecycle, deletedDocument, documentEvents, reviewPagePath, boundDecision, documentArchived, deletedThread };
