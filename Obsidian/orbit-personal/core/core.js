"use strict";

const { randomUUID } = require("node:crypto");
const execFile = () => { throw new Error("Orbit Personal starts no process."); };
const fs = require("node:fs");
const paths = require("node:path");
const { assertPhysicalPath, safePath } = require("./markdown");
const { PERMISSIONS, assertCanEdit } = require("./permissions");
const { validateAnchor } = require("./comment-anchor");
const { OPTIONS: REVIEW_OPTIONS } = require("./review-state");

const { place, recordAt, recordName, currentLayout, monthFolder } = require("./store-layout");

// Store places resolve at call time by the vault's layout (store-layout.js): layout 1 keeps them in Agent/collaboration/,
// layout 2 in collaboration/log/ and collaboration/team/ (events by month).
const ROOT_OF = () => place("events");
const LEGACY_ROOT = ".orbit-collab/events";
// Deletion receipts: content-free files naming the records hidden from every view. Their events stay in `events/` (or a
// history pack) and Git, so removing a receipt restores them. Receipts written before 2026-10-21 came with removed events.
const PURGED_OF = () => place("purged");
const PURGEABLE = ["comment", "decision"];
// Flag files: content-free marks on single records; "archived" freezes a decision and lists it apart. Builds that
// predate flags never read this folder and show the record as before. A "tiebreak" flag (decision format 2) also
// carries the tie-breaker's `choice`; the owner's device then closes the vote with it.
const FLAGS_OF = () => place("flags");
const FLAGGABLE = Object.freeze({ archived: ["decision"], tiebreak: ["decision"] });
// Team settings and device readiness (Identity reads and writes both). Builds before decision format 2 never read them.
const TEAM_OF = () => place("team");
const DEVICES_OF = () => place("devices");
// The highest decision format this build reads. Format 2 adds definition edits, decision links and tie-break flags;
// every build of this core accepts them, and writes them only once team.json switches the team to format 2.
const DECISION_FORMAT = 2;
const EDITING_OFF = "Decision editing is not switched on for this team yet.";
const TIEBREAK_IGNORED = "A tie-break record from someone other than the tie-breaker was ignored.";
const ARCHIVED = "This decision is archived. Restore it before changing it, voting or commenting.";
// Admins change others' comments in everything but their words.
const ADMIN_WORDS = "Admins can change others' comments but never their words.";
// Admin receipts: content-free files naming the admin behind an event written in an owner's name (see Journal.mutate).
// Builds before this one never read this folder; the event alone is what every build since 0.0.3 accepts.
const ADMIN_OF = () => place("admin");
const ADMIN_RECEIPT_SKIPPED = "An admin receipt was skipped; the change it names shows its owner as author.";
// History packs: settled topics (decisions that are not open, resolved threads, old deletions) leave `events/` for
// immutable pairs of a body (the events exactly as their loose files held them) and a small index. Startup reads only
// the indexes; a body is read when something needs its records. Builds that predate packs never read this folder.
const PACKS_OF = () => place("packs");
// Where an event file goes: events/<id>.json in layout 1, log/events/<YYYY-MM>/<id>.json (the UTC month of `at`) in 2.
const eventPath = (event) => recordAt("events", event.id, event.at);
const parentOf = (path) => path.slice(0, path.lastIndexOf("/"));
const VERSION = 1;
// Writes stop only for a runaway active set (loose events of visible records); deleting and packing free room, and the
// patches that let a topic settle stay allowed.
const MAX_ACTIVE_EVENTS = 50000;
const MAX_RECEIPT_ENTITIES = 10000;
// mutate refuses a record's 1,001st event, and loading flags such a record as read-only; a record above the safety limit
// is left out on its own. Neither ever blocks the journal.
const MAX_RECORD_EVENTS = 1000, MAX_SAFE_EVENTS = 5000;
const MAX_BYTES = 65536;
const MAX_PACK_EVENTS = 4000, MAX_PACK_BYTES = 4 * 1048576, MAX_INDEX_BYTES = 512 * 1024;
// Days before a settled decision or thread, and a deletion, are packed; shorter under pressure (settleTimes).
const SETTLE_DAYS = 180, HIDDEN_DAYS = 30, DAY = 86400000;
const PACK_MISSING = "A history pack is missing or unreadable; finish Git sync before writing.";
const INVALID_PACK = "Invalid history pack.";
const INVALID_REQUEST = "Invalid request for older history.";
const ACTIVE_FULL = "The shared log has reached 50,000 active entries. Resolve finished threads, close old decisions, or delete what you no longer need; Orbit then moves settled history into packs. If this keeps happening, look for a tool writing in a loop.";
const RECORD_FULL = "This item has reached 1,000 changes and is now read-only. Copy it into a new item to continue.";
const RECORD_LEFT_OUT = "An item has more than 5,000 changes and was left out; its files stay in the vault for review.";
const PACK_SKIPPED = "A history pack file could not be read and was skipped; it stays in the vault for review.";
// Layout-neutral: the diagnostic's path names the folder.
const PACKS_IGNORED = () => "Git ignores the journal's pack folder, so packing stopped before removing anything. Remove the ignore rule so packs reach the team.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// A UUID string; RegExp.test alone would accept a one-element array.
const isUuid = (value) => typeof value === "string" && UUID.test(value);
const STATUSES = Object.freeze(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
const PRIORITIES = Object.freeze(["none", "low", "medium", "high", "urgent"]);
const FIELDS = {
  member: ["label", "aliases"],
  task: ["title", "description", "status", "assignee", "priority", "labels", "project", "cycle", "due", "note", "decisionId", "blockedBy", "rank", "archived", "parentId", "permission", "editors"],
  decision: ["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt", "status", "outcome", "rationale", "taskId", "priority", "permission", "editors", "links"],
  ballot: ["decisionId", "choices", "otherText", "withdrawn"],
  reaction: ["commentId", "value"],
  comment: ["taskId", "text", "deleted", "decisionId", "parentId", "documentId", "anchor", "resolved"],
  view: ["name", "filters", "groupBy", "sortBy"],
};
// Optional additive fields keep every pre-upgrade event valid and byte-exact.
const OPTIONAL = {
  member: { aliases: [] }, task: { parentId: "", permission: "team", editors: [] },
  decision: { priority: "none", permission: "team", editors: [], links: [] }, comment: { decisionId: "", parentId: "", documentId: "", anchor: null, resolved: false },
};
// A decision's definition: its owner may change it in place under decision format 2 (later events may set these fields;
// kept option IDs never change). Older builds treat these fields as immutable and reject such events.
const DEFINITION = Object.freeze(["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt"]);
// The fields whose change marks earlier ballots pre-edit and asks the voters to look again and vote (the tally, the
// decision-edited reminder and feed row): what was voted on. A new deadline, quorum or voter list asks nobody to vote
// again; a ballot that an eligibility or deadline change rejects is void instead.
const RECHECK_FIELDS = Object.freeze(["title", "options", "mode", "allowOther"]);
// The definition fields that decide which ballots count and when voting ends (all but the question): a vote changed in
// them after a deadline step ends at that change at the earliest (voteDeadline).
const TALLY_FIELDS = Object.freeze(["options", "mode", "allowOther", "eligible", "quorum", "closesAt"]);
// Decision format 2 (rule 7): a vote that nobody, or fewer voters than its quorum, answered by its deadline runs on in
// steps of 3 days. Every device computes the steps; nothing is written for them.
const EXTENSION_DAYS = 3;
// Decision format 2 only (0.1.0-dev.5). A vote steps at most this many times; when the last step ends unanswered too, the
// vote ends and waits for its owner. And a deadline settles only after this grace period, so a ballot cast just before it
// on another device can sync first: until then the vote is being counted (decisionState `counting`), nothing extends and
// no ballot is taken. Orbit Decisions waits the same two minutes before a tie-break (results.js GRACE_MS).
const MAX_EXTENSIONS = 3, VOTE_GRACE_MS = 2 * 60 * 1000;
const frozenFields = kind => kind === "ballot" ? ["decisionId"] : kind === "reaction" ? ["commentId"] : kind === "comment" ? ["taskId", "decisionId", "documentId", "parentId"] : [];
// Option IDs, ballot choices and outcomes share one shape.
const OPTION_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
// Decision links: tasks and pages are plain links; another decision is superseded, followed or related.
const LINK_RELATIONS = Object.freeze({ task: ["link"], page: ["link"], decision: ["supersedes", "follows", "related"] });
const MAX_LINKS = 50;
const fieldValue = (kind, values, field) => has(values, field) ? values[field] : OPTIONAL[kind]?.[field];
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const clone = (value) => JSON.parse(JSON.stringify(value));
// Freezes a JSON value and everything in it; returns the value.
function freeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Array.isArray(value) ? value : Object.values(value)) freeze(item);
  }
  return value;
}
// The journal reads files that are new, changed or have no stat this many at a time (READ_BATCH). Its device-local cache
// (Journal.cacheDir) is written a few seconds after the load that changed it, and the files taken from it are read again
// in the background once a session (Journal.verify).
const READ_BATCH = 32, CACHE_SCHEMA = 1, CACHE_WRITE_MS = 5000, VERIFY_MS = 15000, NONE = Object.freeze([]);
// Runs `work` over `items`, `size` at a time. `work` handles its own failures.
async function inBatches(items, size, work) { for (let at = 0; at < items.length; at += size) await Promise.all(items.slice(at, at + size).map(work)); }
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
function ensure(condition, message) { if (!condition) throw new Error(message); }
function validLogin(value) { return typeof value === "string" && /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(value); }
function loginFromEmail(email) {
  if (typeof email !== "string") return null;
  const match = /^(?:[0-9]+\+)?([a-z0-9-]+)@users\.noreply\.github\.com$/i.exec(email.trim());
  const login = match?.[1]?.toLowerCase();
  return validLogin(login) ? login : null;
}
function readIdentity() { return Promise.resolve(require("../plugins/orbit-personal/src/account").ACCOUNT); }
function readGitIdentity(basePath) {
  return new Promise((resolve, reject) => {
    execFile("git", ["-C", basePath, "rev-parse", "--show-toplevel"], { timeout: 5000, maxBuffer: 8192, windowsHide: true }, (error, stdout) => {
      if (error) return reject(new Error("Cannot read this vault's Git repository. Git must be installed and the vault must be a repository."));
      // Do not borrow a parent repository's identity for a nested, unrelated vault.
      const { resolve: resolvePath } = require("node:path");
      const { realpathSync } = require("node:fs");
      try { ensure(realpathSync(resolvePath(stdout.trim())) === realpathSync(resolvePath(basePath)), "The vault must be the Git repository root."); }
      catch (failure) { return reject(failure); }
      execFile("git", ["-C", basePath, "config", "--get", "user.email"], { timeout: 5000, maxBuffer: 8192, windowsHide: true }, (failure, email) => {
        if (failure && failure.code !== 1) return reject(new Error("Git user.email could not be read. No identity was selected."));
        resolve(loginFromEmail(email));
      });
    });
  });
}
function safeNotePath(path) {
  return typeof path === "string" && path.length > 3 && path.length <= 1024 && /\.md$/i.test(path)
    && !/[\\:*?"<>|\u0000-\u001f\u007f#]/.test(path) && path === path.trim()
    && path.split("/").every((part) => part && part === part.trim() && !part.startsWith(".") && !part.endsWith(".")
      && !/^(?:private|archive|archives|archived|私有|私人|归档)$/i.test(part));
}
function newId() { return randomUUID(); }
function text(value, max, name, nonempty = false) {
  ensure(typeof value === "string" && value.length <= max && !value.includes("\0") && (!nonempty || value.trim().length > 0), `Invalid ${name}.`);
}
function array(value, max, check, name) {
  ensure(Array.isArray(value) && value.length <= max && value.every(check) && new Set(value.map(stable)).size === value.length, `Invalid ${name}.`);
}
function iso(value) {
  try { return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && new Date(value).toISOString() === value; }
  catch { return false; }
}
// Now, or 1 ms after the latest of `times` (ISO times or epoch milliseconds) when that is later. A time more than a day
// ahead (a device whose clock is far off) is ignored rather than followed.
function stampAfter(...times) {
  const now = Date.now();
  let floor = now;
  for (const time of times) {
    const ms = typeof time === "number" ? time : typeof time === "string" && time ? Date.parse(time) : NaN;
    if (Number.isFinite(ms) && ms + 1 > floor && ms <= now + DAY) floor = ms + 1;
  }
  return new Date(floor).toISOString();
}
function date(value) {
  try { return /^\d{4}-\d\d-\d\d$/.test(value) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value; }
  catch { return false; }
}
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (plain(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function validId(kind, id) {
  if (kind === "member") return validLogin(id);
  if (["ballot", "reaction"].includes(kind)) {
    if (typeof id !== "string") return false;
    return UUID.test(id.slice(0, 36)) && id.slice(36, 38) === "--" && validLogin(id.slice(38));
  }
  return typeof id === "string" && UUID.test(id);
}
function validateFields(kind, values, full = false) {
  ensure(has(FIELDS, kind) && plain(values), "Unknown record kind or invalid fields.");
  ensure(Object.keys(values).every((key) => key === "owner" || FIELDS[kind].includes(key)), "Unknown record field. Update the plugin instead of dropping data.");
  if (full) ensure(["owner", ...FIELDS[kind].filter(key => !has(OPTIONAL[kind] || {}, key))].every((key) => has(values, key)), `Incomplete ${kind} record.`);
  for (const [key, value] of Object.entries(values)) {
    if (key === "owner") ensure(validLogin(value), "Invalid owner.");
    else if (["label", "name", "title"].includes(key)) text(value, key === "title" ? 300 : 120, key, true);
    else if (["description", "text", "rationale", "otherText"].includes(key)) text(value, 10000, key, key === "text");
    else if (["project", "cycle"].includes(key)) text(value, 120, key);
    else if (key === "status") ensure((kind === "task" ? STATUSES : ["draft", "open", "closed"]).includes(value), "Invalid status.");
    else if (key === "assignee") ensure(value === "" || validLogin(value), "Use a lowercase GitHub login for assignee.");
    else if (key === "priority") ensure(PRIORITIES.includes(value), "Invalid priority.");
    else if (key === "permission") ensure(PERMISSIONS.includes(value), "Invalid permission.");
    else if (key === "editors") array(value, 100, validLogin, key);
    else if (key === "aliases") array(value, 100, item => typeof item === "string" && item.trim() === item && item.length > 0 && item.length <= 120 && !/[\u0000-\u001f\u007f{}@\\/]/.test(item), key);
    else if (key === "parentId") ensure(value === "" || (typeof value === "string" && UUID.test(value)), "Invalid parentId.");
    else if (key === "labels") array(value, 30, (item) => typeof item === "string" && item.trim().length > 0 && item.length <= 60, key);
    else if (key === "due") ensure(value === "" || date(value), "Invalid due date.");
    else if (key === "note") ensure(value === "" || safeNotePath(value), "Unsafe linked note path.");
    else if (key === "anchor") { if (value !== null) validateAnchor(value); }
    else if (key === "commentId") ensure(typeof value === "string" && UUID.test(value), "Invalid commentId.");
    else if (key === "value") ensure(["like", "dislike", "neutral"].includes(value), "Invalid reaction value.");
    else if (["taskId", "decisionId", "documentId"].includes(key)) ensure((value === "" && kind !== "ballot") || (typeof value === "string" && UUID.test(value)), `Invalid ${key}.`);
    else if (key === "blockedBy") array(value, 100, (item) => typeof item === "string" && UUID.test(item), key);
    else if (key === "rank") ensure(typeof value === "number" && Number.isFinite(value), "Invalid rank.");
    else if (["archived", "allowOther", "withdrawn", "deleted", "resolved"].includes(key)) ensure(typeof value === "boolean", `Invalid ${key}.`);
    else if (key === "options") {
      array(value, 20, (item) => plain(item) && Object.keys(item).length === 2 && /^[a-z0-9][a-z0-9-]{0,31}$/.test(item.id)
        && item.id !== "other" && typeof item.label === "string" && item.label.trim().length > 0 && item.label.length <= 200, key);
      ensure(value.length >= 2 && new Set(value.map((item) => item.id)).size === value.length, "Use 2–20 distinct options.");
    } else if (key === "mode") ensure(["single", "multiple"].includes(value), "Invalid voting mode.");
    else if (key === "eligible") array(value, 500, validLogin, key);
    else if (key === "quorum") ensure(Number.isInteger(value) && value >= 0 && value <= 10000, "Invalid quorum.");
    else if (key === "closesAt") ensure(value === "" || iso(value), "Use an ISO UTC deadline.");
    else if (key === "outcome") ensure(typeof value === "string" && (value === "" || /^[a-z0-9][a-z0-9-]{0,31}$/.test(value)), "Invalid outcome.");
    else if (key === "choices") array(value, 21, (item) => typeof item === "string" && /^[a-z0-9][a-z0-9-]{0,31}$/.test(item), key);
    else if (key === "links") {
      // Task and decision targets are UUIDs (the scanner's candidate IDs share the shape); pages are note paths.
      array(value, MAX_LINKS, (link) => plain(link) && Object.keys(link).sort().join(",") === "kind,relation,target" && typeof link.kind === "string" && has(LINK_RELATIONS, link.kind)
        && LINK_RELATIONS[link.kind].includes(link.relation) && (link.kind === "page" ? safeNotePath(link.target) : isUuid(link.target)), key);
      ensure(new Set(value.map((link) => `${link.kind}:${link.target}`)).size === value.length, "Link each task, page or decision only once.");
    }
    else if (key === "groupBy") ensure(["status", "assignee"].includes(value), "Invalid grouping.");
    else if (key === "sortBy") ensure(["rank", "priority", "due"].includes(value), "Invalid sorting.");
    else if (key === "filters") {
      ensure(plain(value) && Object.keys(value).every((name) => ["assignee", "status", "priority", "label", "project", "cycle", "query"].includes(name)), "Invalid filters.");
      Object.values(value).forEach((item) => text(item, 300, "filter"));
    }
  }
  if (kind === "decision" && full) ensure(!values.outcome || values.options.some((item) => item.id === values.outcome) || (values.allowOther && values.outcome === "other"), "Outcome is not an option.");
  if (kind === "comment" && full) {
    ensure([values.taskId, values.decisionId, values.documentId].filter(Boolean).length === 1, "A comment must belong to exactly one task, decision or document.");
    ensure(!values.parentId || (!values.anchor && !values.resolved), "Only a root comment can have an anchor or resolved state.");
    ensure(values.documentId && !values.parentId ? Boolean(values.anchor) : !values.anchor, "Only a document root must have an anchor.");
  }
}
// Rules of a complete record that need its ID.
function validateRecord(kind, id, values) {
  if (kind === "decision") ensure(!(values.links || []).some((link) => link.kind === "decision" && link.target === id), "A decision cannot link to itself.");
}
// A marked admin event (an admin's write into another member's record, written by 0.0.9 only) carries `admin: true`;
// nothing else may appear there. Later builds never write the mark (builds before 0.0.9 reject it) but keep reading it.
const ADMIN_KINDS = Object.freeze(["comment", "decision", "task"]);
// An admin receipt names the admin behind an event that the journal wrote in the record owner's name. Exact keys, no
// content: logins, IDs and the event's time.
function adminReceiptEnvelope(receipt) {
  ensure(plain(receipt) && Object.keys(receipt).sort().join(",") === "admin,at,entity,entityId,event,owner,schema", "Invalid admin receipt.");
  ensure(receipt.schema === VERSION && UUID.test(receipt.event) && ADMIN_KINDS.includes(receipt.entity) && validId(receipt.entity, receipt.entityId)
    && validLogin(receipt.admin) && validLogin(receipt.owner) && receipt.admin !== receipt.owner && iso(receipt.at), "Invalid admin receipt.");
}
function envelope(event) {
  const keys = plain(event) && has(event, "admin") ? "actor,admin,at,entity,entityId,id,parents,patch,schema" : "actor,at,entity,entityId,id,parents,patch,schema";
  ensure(plain(event) && Object.keys(event).sort().join(",") === keys && (!has(event, "admin") || event.admin === true), "Invalid event envelope.");
  ensure(event.schema === VERSION && UUID.test(event.id) && has(FIELDS, event.entity) && validId(event.entity, event.entityId), "Unsupported schema or invalid event ID.");
  ensure(validLogin(event.actor) && iso(event.at), "Invalid actor or event timestamp.");
  array(event.parents, MAX_RECORD_EVENTS, (id) => UUID.test(id) && id !== event.id, "parents");
  validateFields(event.entity, event.patch);
  ensure(Object.keys(event.patch).length > 0, "Empty events are not allowed.");
}
// A receipt lists [entity, entityId] pairs and never their content. Events of a listed record, including
// late ones from a device that edited it before syncing the deletion, are ignored instead of blocking writes.
function receiptEnvelope(receipt) {
  ensure(plain(receipt) && Object.keys(receipt).sort().join(",") === "actor,at,entities,id,schema", "Invalid deletion receipt.");
  ensure(receipt.schema === VERSION && isUuid(receipt.id) && validLogin(receipt.actor) && iso(receipt.at), "Invalid deletion receipt.");
  array(receipt.entities, MAX_RECEIPT_ENTITIES, (item) => Array.isArray(item) && item.length === 2 && has(FIELDS, item[0]) && validId(item[0], item[1]), "deleted records");
  ensure(receipt.entities.length > 0, "A deletion receipt must name at least one record.");
}
// A tiebreak flag alone carries `choice` (an option ID or "other").
function flagEnvelope(flag) {
  const keys = plain(flag) && flag.flag === "tiebreak" ? "actor,at,choice,entities,flag,id,schema" : "actor,at,entities,flag,id,schema";
  ensure(plain(flag) && Object.keys(flag).sort().join(",") === keys, "Invalid record flag.");
  ensure(flag.schema === VERSION && isUuid(flag.id) && validLogin(flag.actor) && iso(flag.at) && typeof flag.flag === "string" && has(FLAGGABLE, flag.flag), "Invalid record flag.");
  ensure(Array.isArray(flag.entities) && flag.entities.length === 1 && Array.isArray(flag.entities[0]) && flag.entities[0].length === 2
    && FLAGGABLE[flag.flag].includes(flag.entities[0][0]) && validId(flag.entities[0][0], flag.entities[0][1]), "A flag must name exactly one record of a supported kind.");
  if (flag.flag === "tiebreak") ensure(typeof flag.choice === "string" && OPTION_ID.test(flag.choice), "Invalid record flag.");
}
// Team settings (`team.json`): validated and normalized, or an error that names the problem. Unknown keys are refused.
// `changedBy` and `changedAt` name who wrote the file last and when (both or neither).
const TEAM_KEYS = Object.freeze(["schema", "tieBreaker", "decisionFormat", "decisionFormatBy", "decisionFormatAt", "changedBy", "changedAt"]);
const TEAM_DEFAULTS = Object.freeze({ tieBreaker: "", decisionFormat: 1, decisionFormatBy: "", decisionFormatAt: "", changedBy: "", changedAt: "" });
function validateTeam(value) {
  ensure(plain(value) && Object.keys(value).every((key) => TEAM_KEYS.includes(key)) && ["schema", "tieBreaker", "decisionFormat"].every((key) => has(value, key)) && value.schema === VERSION,
    "Team settings need schema 1, tieBreaker and decisionFormat, and no other keys.");
  ensure((value.tieBreaker === "" || validLogin(value.tieBreaker)) && (value.decisionFormat === 1 || value.decisionFormat === 2),
    "Use a lowercase GitHub login or an empty text for tieBreaker, and 1 or 2 for decisionFormat.");
  const by = has(value, "decisionFormatBy"), at = has(value, "decisionFormatAt");
  ensure((value.decisionFormat === 2 ? by && at : by === at) && (!by || validLogin(value.decisionFormatBy)) && (!at || iso(value.decisionFormatAt)),
    "Decision format 2 names who switched it on and when (decisionFormatBy, decisionFormatAt).");
  const changed = has(value, "changedBy");
  ensure(changed === has(value, "changedAt") && (!changed || (validLogin(value.changedBy) && iso(value.changedAt))),
    "Team settings name who changed them last and when together (changedBy, changedAt).");
  return { tieBreaker: value.tieBreaker, decisionFormat: value.decisionFormat, decisionFormatBy: by ? value.decisionFormatBy : "", decisionFormatAt: at ? value.decisionFormatAt : "",
    changedBy: changed ? value.changedBy : "", changedAt: changed ? value.changedAt : "" };
}
// The settings the journal applies (from Identity's `team()`): an invalid value means no tie-breaker and format 1.
function teamOf(value) {
  const team = plain(value) ? value : {};
  return { tieBreaker: validLogin(team.tieBreaker) ? team.tieBreaker : "", decisionFormat: team.decisionFormat === 2 ? 2 : 1 };
}
// A device's readiness record (`devices/<login>--<device>.json`), written by builds that read decision format 2.
const BUILD = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;
function validateDevice(value, file) {
  ensure(plain(value) && Object.keys(value).sort().join(",") === "at,build,decisionFormat,device,login,schema" && value.schema === VERSION
    && validLogin(value.login) && isUuid(value.device) && typeof value.build === "string" && BUILD.test(value.build)
    && Number.isSafeInteger(value.decisionFormat) && value.decisionFormat >= 1 && value.decisionFormat <= 1000 && iso(value.at), "Invalid device readiness record.");
  ensure(file === `${value.login}--${value.device}.json`, "A device readiness file must be named <login>--<device>.json.");
  return value;
}
function project(kind, id, events) {
  ensure(events.length <= MAX_SAFE_EVENTS, RECORD_LEFT_OUT);
  const byId = new Map(events.map((event) => [event.id, event]));
  const roots = events.filter((event) => !event.parents.length).sort((a, b) => a.id.localeCompare(b.id));
  ensure(roots.length > 0 && (roots.length === 1 || ["member", "ballot", "reaction"].includes(kind)), "Missing or ambiguous record creation.");
  const root = roots[0];
  const owner = root.actor;
  for (const genesis of roots) {
    ensure(genesis.patch.owner === genesis.actor && genesis.actor === owner, "Creation owner must equal its actor and agree across devices.");
    validateFields(kind, genesis.patch, true);
    if (kind === "comment" && genesis.patch.documentId) ensure(genesis.patch.parentId ? genesis.patch.documentId !== id : genesis.patch.documentId === id, "Document topic identity must reference its root comment.");
    if (kind === "ballot") ensure(genesis.patch.decisionId === root.patch.decisionId, "Concurrent ballots must reference the same decision.");
    if (kind === "reaction") ensure(genesis.patch.commentId === root.patch.commentId, "Concurrent reactions must reference the same comment.");
  }
  // Causal order, parents first (every parent present, no cycle), in time linear in the history: records up to the
  // safety limit project without per-event ancestor sets.
  const children = new Map(), waiting = new Map();
  for (const event of events) {
    for (const parentId of event.parents) {
      ensure(byId.has(parentId), `Missing causal parent ${parentId}. Finish Git sync before writing.`);
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(event);
    }
    waiting.set(event.id, event.parents.length);
  }
  const order = [], ready = events.filter((event) => !event.parents.length);
  while (ready.length) {
    const event = ready.pop();
    order.push(event);
    for (const child of children.get(event.id) || []) { waiting.set(child.id, waiting.get(child.id) - 1); if (!waiting.get(child.id)) ready.push(child); }
  }
  ensure(order.length === events.length, "Cyclic event history.");
  for (const event of events) {
    // A marked event never creates a record and exists only for comments, decisions and tasks. Who is an admin is the
    // write path's guard (Journal.mutate), as for tasks: the projection cannot know the list deterministically.
    const admin = event.admin === true;
    if (admin) ensure(event.parents.length > 0 && ADMIN_KINDS.includes(kind), "Invalid admin event.");
    if (kind !== "task") ensure(event.actor === owner || (admin && (kind !== "comment" || Object.keys(event.patch).every((field) => field === "resolved"))), `Only the owner may write ${kind} history.`);
    if (kind === "member") ensure(id === event.actor, "Member identity mismatch.");
    if (kind === "ballot") ensure(id === `${root.patch.decisionId}--${event.actor}`, "Ballot identity mismatch.");
    if (kind === "reaction") ensure(id === `${root.patch.commentId}--${event.actor}`, "Reaction identity mismatch.");
    if (event.parents.length) {
      ensure(!has(event.patch, "owner"), "Owner is immutable.");
      for (const field of frozenFields(kind)) if (has(event.patch, field)) ensure(stable(event.patch[field]) === stable(fieldValue(kind, root.patch, field)), `${field} is immutable.`);
      if (kind === "task" && ["permission", "editors"].some(field => has(event.patch, field))) ensure(event.actor === owner || admin, "Only the owner can change permissions.");
    }
  }
  const allParents = new Set(events.flatMap((event) => event.parents));
  const heads = events.filter((event) => !allParents.has(event.id)).map((event) => event.id).sort();
  // The fields written below each event (children first): a write is the latest for its field when no descendant
  // writes that field again.
  const below = new Map();
  for (let index = order.length - 1; index >= 0; index--) {
    const fields = new Set();
    for (const child of children.get(order[index].id) || []) {
      for (const field of Object.keys(child.patch)) fields.add(field);
      for (const field of below.get(child.id)) fields.add(field);
    }
    below.set(order[index].id, fields);
  }
  const values = {};
  const conflicts = {};
  for (const field of ["owner", ...FIELDS[kind]]) {
    const latest = events.filter((event) => has(event.patch, field) && !below.get(event.id).has(field));
    const distinct = new Set(latest.map((event) => stable(event.patch[field])));
    if (distinct.size === 1) values[field] = clone(latest[0].patch[field]);
    else if (distinct.size > 1) conflicts[field] = latest.sort((a, b) => a.id.localeCompare(b.id)).map((event) => ({ value: clone(event.patch[field]), event: event.id, actor: event.actor, at: event.at }));
  }
  for (const [field, value] of Object.entries(OPTIONAL[kind] || {})) if (!has(values, field) && !has(conflicts, field)) values[field] = clone(value);
  // Fieldwise convergence may create combinations that never existed in one edit.
  // Leave them visible but block appending/tallying until an explicit full repair.
  if (!Object.keys(conflicts).length) { validateFields(kind, values, true); validateRecord(kind, id, values); }
  return { kind, id, values, heads, conflicts, history: [...events].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)) };
}
// `deadline` is when voting ends (voteDeadline: the stored one, or under decision format 2 a later step).
function validateBallot(decision, ballot, actor, at, deadline = decision.values.closesAt) {
  const values = decision.values;
  ensure(!Object.keys(decision.conflicts).length, "Decision has unresolved conflicts.");
  ensure(!values.eligible.length || values.eligible.includes(actor), "This identity is not eligible for this decision.");
  ensure(!deadline || Date.parse(at) <= Date.parse(deadline), "The decision deadline has passed.");
  ensure(ballot.decisionId === decision.id, "Ballot references another decision.");
  if (ballot.withdrawn) {
    ensure(ballot.choices.length === 0 && ballot.otherText === "", "A withdrawn ballot must have no choices or input.");
    return;
  }
  ensure(ballot.choices.length > 0 && (values.mode === "multiple" || ballot.choices.length === 1), "Choose the required number of options.");
  const allowed = new Set([...values.options.map((item) => item.id), ...(values.allowOther ? ["other"] : [])]);
  ensure(ballot.choices.every((item) => allowed.has(item)), "Unknown ballot option.");
  ensure(ballot.choices.includes("other") ? ballot.otherText.trim().length > 0 : ballot.otherText === "", "Other requires your own text; remove it when not selected.");
}
// The time of the latest change of `fields` (by default what a decision asks), or "" when they never changed: the
// latest event (in causal order) that set one of them to a value its parents did not hold. A patch that repeats a value
// changes nothing.
function definitionChangedAt(decision, fields = RECHECK_FIELDS) {
  const events = decision?.history || [], states = new Map(), CONFLICT = {};
  let latest = "";
  if (events.length < 2) return latest;
  for (const event of causalOrder(events)) {
    const parents = event.parents.map((id) => states.get(id)).filter(Boolean), state = {};
    let changed = false;
    for (const field of fields) {
      const before = !parents.length ? undefined : parents.every((parent) => parent[field] === parents[0][field]) ? parents[0][field] : CONFLICT;
      state[field] = has(event.patch, field) ? stable(event.patch[field]) : before;
      if (parents.length && has(event.patch, field) && state[field] !== before) changed = true;
    }
    states.set(event.id, state);
    if (changed && event.at > latest) latest = event.at;
  }
  return latest;
}
// Why the current definition rejects a well-formed ballot ("" when it does not). The ballot stays in the journal; it is
// left out of the counts with this reason until its voter casts it again. A ballot later than `deadline` (when voting
// ended) is void.
function voidReason(values, actor, choices, at, deadline = values.closesAt) {
  if (values.eligible.length && !values.eligible.includes(actor)) return "eligibility";
  if (deadline && Date.parse(at) > Date.parse(deadline)) return "deadline";
  const options = new Set(values.options.map((item) => item.id));
  if (choices.some((choice) => choice !== "other" && !options.has(choice))) return "option-removed";
  if (choices.includes("other") && !values.allowOther) return "other-disabled";
  if (values.mode !== "multiple" && choices.length > 1) return "mode";
  return "";
}
// Counts the valid ballots under the current definition. `ballots` lists the counted ones with their latest time and
// whether they predate the latest definition change (`preEdit`); `void` lists ballots the definition now rejects, with
// the reason; `excluded` counts everything not counted (void, withdrawn, conflicted or invalid). `result` is what ending
// the vote yields: a single-choice vote's unique top option (`winner`) or its top options (`tied`), only when someone
// voted (`empty`) and the quorum is met (`belowQuorum`); a multiple-choice vote's result is its counts. `deadline` is
// when voting ends ("" for never), by default the stored one; decisionState passes the computed one (voteDeadline).
// `format` is the team's decision format (1 by default). Under format 2 "Other" never wins or ties as one answer, because
// it counts different answers under one key: when it leads a single-choice vote, alone or level with an option, the
// result has `other: true` and neither `winner` nor `tied`, and the owner decides (decisionState `waiting: "owner"`).
function tallyDecision(decision, ballots, now = Date.now(), { deadline, format = 1 } = {}) {
  const values = decision.values;
  const tally = { counts: {}, voters: 0, quorumMet: false, ballots: [], excluded: 0, closed: true, void: [], editedAt: "",
    result: { kind: values?.mode === "multiple" ? "multiple" : "single", empty: true, belowQuorum: false } };
  if (Object.keys(decision.conflicts).length) return tally;
  const ends = deadline === undefined ? values.closesAt : deadline;
  for (const item of values.options) tally.counts[item.id] = 0;
  if (values.allowOther) tally.counts.other = 0;
  tally.closed = values.status !== "open" || Boolean(ends && now >= Date.parse(ends));
  tally.editedAt = definitionChangedAt(decision);
  const seen = new Set();
  for (const ballot of ballots) {
    if (ballot.values.decisionId !== decision.id && !ballot.id.startsWith(`${decision.id}--`)) continue;
    let actor, at;
    try {
      ensure(!Object.keys(ballot.conflicts).length, "Conflicting ballot.");
      actor = ballot.values.owner;
      ensure(validLogin(actor) && ballot.id === `${decision.id}--${actor}` && !seen.has(actor), "Invalid ballot owner.");
      validateFields("ballot", ballot.values, true);
      ensure(ballot.values.decisionId === decision.id, "Ballot references another decision.");
      at = ballot.history.reduce((latest, event) => event.at > latest ? event.at : latest, "");
    } catch { tally.excluded++; continue; }
    seen.add(actor);
    const { choices, otherText, withdrawn } = ballot.values;
    // Withdrawn and malformed ballots count nothing, whatever the definition says.
    if (withdrawn || !choices.length || (choices.includes("other") ? !otherText.trim() : otherText !== "")) { tally.excluded++; continue; }
    const reason = voidReason(values, actor, choices, at, ends);
    if (reason) { tally.excluded++; tally.void.push({ actor, choices: [...choices], otherText, at, reason }); continue; }
    tally.voters++;
    for (const choice of choices) tally.counts[choice]++;
    tally.ballots.push({ actor, choices: [...choices], otherText, at, preEdit: Boolean(tally.editedAt) && at < tally.editedAt });
  }
  tally.ballots.sort((a, b) => a.actor.localeCompare(b.actor));
  tally.void.sort((a, b) => a.actor.localeCompare(b.actor));
  tally.quorumMet = tally.voters >= values.quorum;
  const result = tally.result;
  result.empty = tally.voters === 0; result.belowQuorum = tally.voters < values.quorum;
  if (result.kind === "single" && !result.empty && !result.belowQuorum) {
    // Explicit order (options, then Other): object keys would put numeric option IDs first.
    const order = [...values.options.map((item) => item.id), ...(values.allowOther ? ["other"] : [])];
    const top = Math.max(...order.map((id) => tally.counts[id])), leaders = order.filter((id) => tally.counts[id] === top);
    if (format >= DECISION_FORMAT && leaders.includes("other")) result.other = true;
    else if (leaders.length === 1) result.winner = leaders[0]; else result.tied = leaders;
  }
  return tally;
}
// When voting ends, as every device computes it from the records it has: the stored deadline; under decision format 2,
// while nobody or fewer voters than the quorum had voted by a deadline step (each valid ballot counted at its latest
// change), the next step 3 days later, up to the first step after `now`. A vote whose owner changed what it counts
// (TALLY_FIELDS) after the step that ends it ends at that change instead, so the ballots cast until then count. Returns
// `deadline` ("" for none), the number of steps taken (`extensions`) and why the last one was taken (`unanswered`:
// "empty", "quorum" or ""). A step is decided only once its grace period has passed (VOTE_GRACE_MS): until then the
// deadline stays where it is, so no ballot of the next step is taken while a ballot cast in time may still arrive. After
// MAX_EXTENSIONS steps the vote ends at its last deadline, answered or not (`unanswered` then says why it waits).
function voteDeadline(record, ballots, format, now) {
  const values = record.values, closesAt = values.closesAt;
  if (!closesAt || format < DECISION_FORMAT) return { deadline: closesAt || "", extensions: 0, unanswered: "" };
  const times = tallyDecision(record, ballots, now, { deadline: "" }).ballots.map((ballot) => Date.parse(ballot.at)).sort((a, b) => a - b);
  const changed = Date.parse(definitionChangedAt(record, TALLY_FIELDS)), last = times.length ? times[times.length - 1] : -Infinity, length = EXTENSION_DAYS * DAY;
  let at = Date.parse(closesAt), extensions = 0, unanswered = "", counted = 0;
  while (at + VOTE_GRACE_MS <= now) {
    while (counted < times.length && times[counted] <= at) counted++;
    if (counted > 0 && counted >= values.quorum) break;
    unanswered = counted ? "quorum" : "empty";
    if (extensions >= MAX_EXTENSIONS) break;
    // After the last ballot nothing changes any more: straight on to the first step whose grace period has not passed.
    const steps = Math.min(MAX_EXTENSIONS - extensions, at >= last ? Math.floor((now - VOTE_GRACE_MS - at) / length) + 1 : 1);
    at += steps * length; extensions += steps;
  }
  return { deadline: new Date(changed > at ? changed : at).toISOString(), extensions, unanswered };
}
// A decision's vote as every device computes it from the records it has (`ballots`: any list that holds its ballots);
// nothing in it is ever written by itself. `phase` is "draft", "voting" (before `deadline`, or without one until the owner
// ends it), "ended" (from `deadline` on) or "closed" (ended by its owner). `deadline` and `extensions` come from
// voteDeadline, for a closed vote as it stood when its owner ended it. `tally` counts the ballots up to the deadline, and
// `result` is its result. `outcome` is the owner's for a closed vote; for an ended one the top option of a single-choice
// vote, or for a tie the choice of the tie-break that counts (`record.tiebreak`); a multiple-choice vote's result is its
// counts (`outcome` ""). `decidedBy` says where the result came from: "votes", "tiebreak", "owner" or "" (none yet).
// `waiting` names who has to act: "tiebreak" (the tie-breaker, for a tie without a tie-break that counts) or "owner" (for
// a vote that nobody or too few answered by its deadline under decision format 1, which never moves its deadline, or for
// a record with unresolved conflicts, `conflicted`; under decision format 2 also for a vote that stayed unanswered through
// its last step, and for a single-choice vote that "Other" leads, `result.other`). `counting` is true under decision
// format 2 for the grace period after the deadline (VOTE_GRACE_MS): the phase stays "voting", yet no ballot is taken and
// nothing is settled or extended until it has passed. `team` is Identity's `team()` (format 1 without one); `now` is a
// time in milliseconds or a Date.
function decisionState(record, ballots = [], { team = null, now = Date.now() } = {}) {
  const settings = teamOf(team), time = now instanceof Date ? now.getTime() : Number(now), values = record.values;
  const state = { phase: "voting", deadline: typeof values.closesAt === "string" ? values.closesAt : "", extensions: 0, unanswered: "", tally: null, result: null,
    outcome: "", decidedBy: "", waiting: "", counting: false, conflicted: Object.keys(record.conflicts || {}).length > 0 };
  if (state.conflicted || values.status === "draft") {
    state.tally = tallyDecision(record, ballots, time); state.result = state.tally.result;
    if (values.status === "draft") state.phase = "draft";
    else if (values.status === "closed") state.phase = "closed";
    else if (state.deadline && time >= Date.parse(state.deadline)) state.phase = "ended";
    if (state.conflicted) state.waiting = "owner";
    return state;
  }
  // A closed vote counts as it stood when its owner ended it, also the ballots of a step then running.
  const closedAt = values.status === "closed" ? Date.parse(latestWith(record.history, "status")?.at || "") : NaN;
  Object.assign(state, voteDeadline(record, ballots, settings.decisionFormat, closedAt < time ? closedAt : time));
  state.tally = tallyDecision(record, ballots, time, { deadline: state.deadline, format: settings.decisionFormat });
  const result = state.result = state.tally.result;
  if (values.status === "closed") Object.assign(state, { phase: "closed", outcome: values.outcome || "", decidedBy: "owner" });
  else if (settings.decisionFormat >= DECISION_FORMAT && state.deadline && time >= Date.parse(state.deadline) && time < Date.parse(state.deadline) + VOTE_GRACE_MS) state.counting = true;
  else if (state.deadline && time >= Date.parse(state.deadline)) {
    state.phase = "ended";
    if (result.empty || result.belowQuorum) state.waiting = "owner";
    else if (result.kind === "multiple") state.decidedBy = "votes";
    else if (result.winner) Object.assign(state, { outcome: result.winner, decidedBy: "votes" });
    else if (result.other) state.waiting = "owner";
    else if (record.tiebreak && (result.tied || []).includes(record.tiebreak.choice)) Object.assign(state, { outcome: record.tiebreak.choice, decidedBy: "tiebreak" });
    else state.waiting = "tiebreak";
  }
  return state;
}
// The options tied when voting ended, if it had ended by `time` (voteDeadline at that time); none otherwise.
function tiedAt(record, ballots, team, time) {
  const { deadline } = voteDeadline(record, ballots, teamOf(team).decisionFormat, time);
  if (!deadline || time < Date.parse(deadline)) return [];
  return tallyDecision(record, ballots, time, { deadline, format: teamOf(team).decisionFormat }).result.tied || [];
}
// When the current round of voting started: the latest event that set the status to open ("" when none did).
function openedAt(record) {
  let latest = "";
  for (const event of record.history || []) if (event.patch.status === "open" && event.at > latest) latest = event.at;
  return latest;
}
// A tie-break answers the vote as it stood after its last opening and its last definition change (any definition field:
// a new deadline, quorum or voter list can change the tie too); a tiebreak flag counts only when written after both.
function tiebreakSince(record) {
  const opened = openedAt(record), changed = definitionChangedAt(record, DEFINITION);
  return opened > changed ? opened : changed;
}
// The latest event of a history that wrote `field`, in causal order (an event after its parents; equal depths by
// time), so events written in the same millisecond or by devices with different clocks never swap; null when none did.
function latestWith(history, field) {
  const byEvent = new Map((history || []).map((event) => [event.id, event])), depth = new Map();
  for (const event of causalOrder(history || [])) depth.set(event.id, Math.max(-1, ...event.parents.map((parent) => byEvent.has(parent) ? depth.get(parent) ?? -1 : -1)) + 1);
  let latest = null;
  for (const event of history || []) {
    if (!has(event.patch || {}, field)) continue;
    const order = (depth.get(event.id) ?? 0) - (latest ? depth.get(latest.id) ?? 0 : 0);
    if (!latest || order > 0 || (order === 0 && (event.at > latest.at || (event.at === latest.at && event.id > latest.id)))) latest = event;
  }
  return latest;
}
// The tie-break that counts for a decision: the latest tiebreak flag by its tie-breaker (team.json's, else the
// decision's owner) written after `tiebreakSince`, once voting had ended by the flag's own time, with one of the options
// tied then. Each flag is checked at its own time, so the answer never depends on when a device loads. A flag that no
// longer counts lets the tie-breaker record a new one. While the vote is open, a flag by anyone else is ignored with a
// notice.
function tiebreakOf(record, flags, team, notes, ballots = []) {
  if (record.kind !== "decision") return null;
  const breaker = team.tieBreaker || record.values.owner, since = tiebreakSince(record);
  let found = null;
  for (const flag of flags) {
    if (flag.flag !== "tiebreak" || flag.at <= since) continue;
    if (flag.actor !== breaker) { if (record.values.status === "open") notes.push({ path: `${FLAGS_OF()}/${flag.id}.json`, message: TIEBREAK_IGNORED }); continue; }
    // Flags arrive earliest first, so the last valid one wins.
    if (tiedAt(record, ballots, team, Date.parse(flag.at)).includes(flag.choice)) found = { choice: flag.choice, actor: flag.actor, at: flag.at, flag: flag.id };
  }
  return found;
}
function parseDecisionBlock(source) {
  ensure(typeof source === "string" && source.length <= 1024, "Decision reference is too large.");
  const value = JSON.parse(source);
  ensure(plain(value) && Object.keys(value).length === 1 && UUID.test(value.id), "Expected JSON containing only a UUID id.");
  return value;
}

const REVIEW_OPTION_IDS = REVIEW_OPTIONS.map((option) => option.id).join(",");
// A review decision of an agent page, recognized by its own shape (as in reminders.js).
const isReviewDecision = (values) => String(values?.title || "").startsWith("审阅：") && (values?.options || []).map((option) => option.id).join(",") === REVIEW_OPTION_IDS;
const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const keyOf = (event) => `${event.entity}/${event.entityId}`;
const splitKey = (key) => [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)];
// The topics of a packed record: one name, or an array when it was packed under several.
const namesOf = (value) => value === undefined ? [] : Array.isArray(value) ? value : [value];
// Byte length of a one-line pack file; a checkout that turned the final newline into CRLF still matches.
const textBytes = (text) => Buffer.byteLength(text.endsWith("\r\n") ? `${text.slice(0, -2)}\n` : text, "utf8");
const TOPIC_KINDS = Object.freeze({ decision: ["decision", "ballot", "comment", "reaction"], thread: ["comment", "reaction"], hidden: Object.keys(FIELDS) });
// Topic entries of a pack: kind, id, last event time and the records whose events the pack holds, plus a decision's
// status (and review: true for a review decision) or a thread's document path and task. Returns "kind/id" → topic.
function packTopics(topics) {
  ensure(Array.isArray(topics) && topics.length > 0 && topics.length <= MAX_PACK_EVENTS, INVALID_PACK);
  const records = new Map(), names = new Set();
  for (const topic of topics) {
    ensure(plain(topic) && has(TOPIC_KINDS, topic.kind), INVALID_PACK);
    const extra = topic.kind === "decision" ? ["status", ...(has(topic, "review") ? ["review"] : [])] : topic.kind === "thread" ? ["path", "taskId"] : [];
    ensure(Object.keys(topic).sort().join(",") === ["id", "kind", "last", "records", ...extra].sort().join(",") && isUuid(topic.id) && iso(topic.last), INVALID_PACK);
    if (topic.kind === "decision") ensure(["draft", "open", "closed"].includes(topic.status) && (!has(topic, "review") || topic.review === true), INVALID_PACK);
    if (topic.kind === "thread") ensure((topic.path === "" || safePath(topic.path)) && (topic.taskId === "" || (typeof topic.taskId === "string" && UUID.test(topic.taskId))), INVALID_PACK);
    ensure(Array.isArray(topic.records) && topic.records.length > 0 && topic.records.length <= MAX_PACK_EVENTS && !names.has(`${topic.kind}:${topic.id}`), INVALID_PACK);
    names.add(`${topic.kind}:${topic.id}`);
    for (const item of topic.records) {
      // A record belongs to exactly one topic of a pack.
      ensure(Array.isArray(item) && item.length === 2 && TOPIC_KINDS[topic.kind].includes(item[0]) && validId(item[0], item[1]) && !records.has(`${item[0]}/${item[1]}`), INVALID_PACK);
      records.set(`${item[0]}/${item[1]}`, `${topic.kind}:${topic.id}`);
    }
  }
  return records;
}
function packHeader(value, file, keys, suffix) {
  ensure(plain(value) && Object.keys(value).sort().join(",") === keys && value.schema === VERSION && isUuid(value.id) && validLogin(value.actor) && iso(value.at), INVALID_PACK);
  ensure(file === `${value.id}${suffix}`, "History pack ID does not match filename.");
}
function packIndex(index, file) {
  packHeader(index, file, "actor,at,bytes,count,id,schema,topics", ".index.json");
  ensure(Number.isSafeInteger(index.count) && index.count > 0 && index.count <= MAX_PACK_EVENTS && Number.isSafeInteger(index.bytes) && index.bytes > 0 && index.bytes <= MAX_PACK_BYTES, INVALID_PACK);
  packTopics(index.topics);
  return index;
}
// A body holds complete events exactly as their loose files did, sorted by ID and unique; its topics list every record
// it holds exactly once and nothing else. With its index, both must describe the same pack.
function packBody(body, text, file, index = null) {
  packHeader(body, file, "actor,at,events,id,schema,topics", ".json");
  ensure(textBytes(text) <= MAX_PACK_BYTES, "History pack is too large.");
  ensure(Array.isArray(body.events) && body.events.length > 0 && body.events.length <= MAX_PACK_EVENTS, INVALID_PACK);
  const listed = packTopics(body.topics), held = new Set();
  let previous = "";
  for (const event of body.events) {
    envelope(event);
    ensure(typeof event.id === "string" && event.parents.every((parent) => typeof parent === "string") && event.id > previous && listed.has(keyOf(event)), INVALID_PACK);
    ensure(Buffer.byteLength(`${JSON.stringify(event, null, 2)}\n`, "utf8") <= MAX_BYTES, "Event is too large.");
    previous = event.id; held.add(keyOf(event));
  }
  ensure(held.size === listed.size, INVALID_PACK);
  if (index) {
    ensure(index.id === body.id && index.actor === body.actor && index.at === body.at && index.count === body.events.length
      && index.bytes === textBytes(text) && stable(index.topics) === stable(body.topics), "History pack index does not match its body.");
  }
  return body;
}
// Records a loose event refers to: a comment's decision, document root and parent, a reaction's comment, a ballot's
// decision (also encoded in their IDs) and a task's decision.
function references(event) {
  const patch = event.patch, refs = [];
  if (event.entity === "ballot" || event.entity === "reaction") refs.push(`${event.entity === "ballot" ? "decision" : "comment"}/${event.entityId.slice(0, 36)}`);
  if (patch.decisionId) refs.push(`decision/${patch.decisionId}`);
  if (patch.commentId) refs.push(`comment/${patch.commentId}`);
  if (event.entity === "comment" && patch.documentId) refs.push(`comment/${patch.documentId}`);
  if (event.entity === "comment" && patch.parentId) refs.push(`comment/${patch.parentId}`);
  return refs;
}
// Records a write touches or references: the record itself and its decision, document root, comment, task and parent.
function refKeys(kind, id, values = {}) {
  const keys = [`${kind}/${id}`];
  if ((kind === "ballot" || kind === "reaction") && typeof id === "string") keys.push(`${kind === "ballot" ? "decision" : "comment"}/${id.slice(0, 36)}`);
  for (const [field, type] of [["decisionId", "decision"], ["documentId", "comment"], ["commentId", "comment"], ["taskId", "task"], ["parentId", kind === "task" ? "task" : "comment"]]) {
    if (typeof values?.[field] === "string" && values[field]) keys.push(`${type}/${values[field]}`);
  }
  return keys;
}
// Records a write touches: the record itself and those it lives under (a comment's decision, document root and parent, a
// ballot's decision, a reaction's comment). A task's link to a decision is a reference, not a touch.
function touchKeys(kind, id, values = {}) {
  const keys = [`${kind}/${id}`];
  if ((kind === "ballot" || kind === "reaction") && typeof id === "string") keys.push(`${kind === "ballot" ? "decision" : "comment"}/${id.slice(0, 36)}`);
  if (kind === "comment") for (const [field, type] of [["decisionId", "decision"], ["documentId", "comment"], ["parentId", "comment"]]) {
    if (typeof values?.[field] === "string" && values[field]) keys.push(`${type}/${values[field]}`);
  }
  return keys;
}
// Settle times shrink under pressure: at 60 % of the active limit 60 and 14 days, at 80 % 14 and 7.
function settleTimes(active, limit) {
  const [topics, hidden] = active >= limit * 0.8 ? [14, 7] : active >= limit * 0.6 ? [60, 14] : [SETTLE_DAYS, HIDDEN_DAYS];
  return { days: topics, hiddenDays: hidden, topics: topics * DAY, hidden: hidden * DAY };
}
// Parents before their children within each record (iterative, for long histories): an interrupted write-back leaves
// every record's loose events closed under their parents. retireOrder is the reverse, for removals.
function causalOrder(events) {
  const index = new Map(events.map((event) => [event.id, event])), done = new Set(), order = [];
  for (const start of events) {
    if (done.has(start.id)) continue;
    done.add(start.id);
    const stack = [{ event: start, next: 0 }];
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (top.next < top.event.parents.length) {
        const parent = index.get(top.event.parents[top.next++]);
        if (parent && !done.has(parent.id)) { done.add(parent.id); stack.push({ event: parent, next: 0 }); }
      } else { order.push(top.event); stack.pop(); }
    }
  }
  return order;
}
const retireOrder = (events) => causalOrder(events).reverse();
// Whether Git ignores any of these vault paths (`git check-ignore --no-index -q`): true or false, or null without a vault
// path, a repository or Git. Packing removes loose files only when its packs reach the team.
function gitIgnores(base, paths) {
  return Promise.resolve(null);
  return new Promise((resolve) => execFile("git", ["-C", base, "check-ignore", "--no-index", "-q", "--", ...paths], { timeout: 5000, maxBuffer: 8192, windowsHide: true },
    (error) => resolve(!error ? true : error.code === 1 ? false : null)));
}

class Journal {
  constructor({ adapter, actor, onChange = () => {}, externalTask = () => false, externalDocument = () => null, fileStat = null, limits = {}, checkIgnore = null, team = null, isAdmin = null, adminReady = null, logger = null, configDir = ".obsidian" }) {
    // Diagnostics (diagnostics.js): journal loads are timed; a load that fails is recorded once per message.
    this.logger = logger;
    this.adapter = adapter;
    this.actor = actor;
    // The team's admins (Identity: its maintainers); without them nobody is an admin. `adminReady` (0.0.9) is accepted
    // and ignored: admin writes no longer wait for members' builds (see mutate).
    this.adminOf = typeof isAdmin === "function" ? isAdmin : () => false;
    void adminReady;
    // Admin receipts by event ID, read on every load (never blocking: an unreadable receipt is a notice).
    this.adminReceipts = new Map();
    // Team settings from Identity (`team.json`): the tie-breaker and the decision format. Without them: no tie-breaker,
    // format 1, so format-2 data is read but never written.
    this.team = typeof team === "function" ? team : () => null;
    this.onChange = onChange;
    this.externalTask = externalTask;
    this.externalDocument = externalDocument;
    // A sync stat source (Obsidian's file index) tells whether a cached file changed without disk I/O; without it the
    // adapter's stat decides, and a file with no stat at all is read again on every load.
    this.fileStat = typeof fileStat === "function" ? fileStat : null;
    // Whether Git ignores pack files (tests replace it); by default `git check-ignore` in the vault.
    this.checkIgnore = typeof checkIgnore === "function" ? checkIgnore : (paths) => gitIgnores(this.adapter.getBasePath?.(), paths);
    const active = limits?.activeEvents;
    this.limits = Object.freeze({ activeEvents: Number.isSafeInteger(active) && active > 0 ? active : MAX_ACTIVE_EVENTS });
    this.records = new Map();
    this.purged = new Set();
    // receipt ID → receipt; "kind/id" → the earliest receipt hiding it; hidden records projected from their kept events.
    this.receipts = new Map();
    this.hiddenBy = new Map();
    this.hiddenRecords = new Map();
    // "kind/id" → flag files naming it, earliest first.
    this.flagged = new Map();
    this.diagnostics = [];
    this.signature = "";
    this.queue = Promise.resolve();
    this.loading = Promise.resolve();
    // Parsed immutable files by path, kept pack events by pack ID and projections by record key, reused across loads.
    this.looseFiles = new Map(); this.metaFiles = new Map(); this.bodies = new Map(); this.projections = new Map();
    this.generations = { loose: 0, meta: 0, thawed: 0, ids: 0, content: 0 };
    this.loads = 0; this.lastIds = new Set(); this.snapshot = null; this.verified = new WeakMap(); this.packListing = ""; this.coldCache = null;
    // What the last complete load listed besides the loose events (receipts, flags, packs, admin receipts and their
    // notices): the journal's own next event joins it without listing anything again (loadInner).
    this.listed = null;
    // The device-local cache of parsed journal files (0.1.0-dev.5), so a start reads no file that it already read in an
    // earlier session: <vault>/<configDir>/plugins/orbit-personal/journal-cache/, one file per store folder (a month of
    // events is one file, which is rewritten only when a file of that month changes). `cacheGroups` holds one group per
    // store folder of this load's layout; `links` the symbolic links among the files listed by the current load; and
    // `unverified` counts the files taken from the cache that verify() has not read again yet.
    this.configDir = typeof configDir === "string" && configDir ? configDir : ".obsidian";
    this.cacheGroups = new Map(); this.cacheLayout = ""; this.cacheListed = false; this.cacheTimer = null; this.cacheFailure = ""; this.disposed = false;
    this.links = new Set(); this.unverified = 0; this.verifyTimer = null; this.verifying = false; this.counts = { read: 0, cached: 0 };
    // Copies for callers by record object (attributed), and the records by kind (list); both follow the projections.
    this.copies = new WeakMap(); this.byKind = null; this.receiptIndex = null;
    // Non-blocking notices: of the last load (skipped pack files, oversized records) and of the last packing pass.
    this.notes = []; this.passNotes = []; this.packFailures = new Map();
    // Topics warmed in this session stay warm until restart; a failed automatic thaw waits for the pack files to change.
    this.thawed = new Set(); this.thawRequests = new Map();
    // Storage tiers of the last complete load: loaded events by record and by ID, loose events and their files, pack
    // events in memory, the pack files, cold records and topics, warm topics and the counts behind capacity().
    this.groups = new Map(); this.loaded = new Map(); this.loose = new Map(); this.rootPaths = new Map(); this.legacyIds = new Set();
    this.packedEvents = new Map(); this.packedTopics = new Map(); this.listings = new WeakMap(); this.packFiles = new Map(); this.coldTopicInfo = new Map();
    this.recordTopics = new Map(); this.warm = new Set();
    this.stats = { active: 0, hidden: 0, loose: 0, packs: 0 }; this.lastLoose = null;
  }
  serialize(action) {
    const pending = this.queue.then(action);
    this.queue = pending.catch(() => {});
    return pending;
  }
  errors() { return clone(this.diagnostics); }
  isAdmin(login) { try { return validLogin(login) && this.adminOf(login) === true; } catch { return false; } }
  // The admin behind event `eventId`, or "" when the event is its actor's own. A receipt counts only while its event is
  // loaded, is not a creation, matches the receipt's record and time, and was written in the name of the record's owner
  // (the event's actor, the receipt's owner and the record's owner agree), and while the login it names is an admin. A
  // marked 0.0.9 event names its admin itself.
  authorOf(eventId) {
    const event = this.loaded.get(eventId);
    if (!event) return "";
    if (event.admin === true) return "";
    const receipt = this.adminReceipts.get(eventId);
    if (!receipt || !event.parents.length || receipt.entity !== event.entity || receipt.entityId !== event.entityId || receipt.at !== event.at
      || receipt.owner !== event.actor) return "";
    const key = `${event.entity}/${event.entityId}`, record = this.records.get(key) || this.hiddenRecords.get(key);
    return record && record.values.owner === receipt.owner && this.isAdmin(receipt.admin) ? receipt.admin : "";
  }
  // A number that changes whenever list() or get() could return something else. A load replaces the projected records
  // and the admin receipts that annotate copies; neither changes in place, so their identities are the version.
  revision() {
    if (this.revisionOf?.records !== this.records || this.revisionOf.admin !== this.adminReceipts) {
      this.revisionOf = { records: this.records, admin: this.adminReceipts, value: (this.revisionOf?.value || 0) + 1 };
    }
    return this.revisionOf.value;
  }
  // A copy of a record for callers: history entries that an admin wrote in the owner's name gain `by: <admin>` (the
  // `actor` stays the owner). Only copies are annotated; the journal's own events, which packing and write-back compare
  // with files, never carry `by`. The copy is made once per projected record and frozen, so list() and get() hand the
  // same object to every caller until the record changes, or until the admins behind its events do (the team's admins
  // can change without a load). A caller that wants to change a record copies what it changes.
  attributed(record) {
    const receipts = this.adminReceipts.size ? this.receiptsOf(`${record.kind}/${record.id}`) : NONE;
    const authors = receipts.map((receipt) => this.authorOf(receipt.event)), key = authors.join(","), hit = this.copies.get(record);
    if (hit && hit.key === key) return hit.copy;
    const copy = clone(record), by = new Map(receipts.map((receipt, index) => [receipt.event, authors[index]]));
    if (by.size && Array.isArray(copy.history)) for (const event of copy.history) if (by.get(event.id)) event.by = by.get(event.id);
    if (by.size) for (const list of Object.values(copy.conflicts || {})) for (const item of list) if (by.get(item.event)) item.by = by.get(item.event);
    this.copies.set(record, { key, copy: freeze(copy) });
    return copy;
  }
  // The admin receipts that name record `key`: authorOf accepts a receipt only for an event of the record it names.
  receiptsOf(key) {
    if (this.receiptIndex?.source !== this.adminReceipts) {
      const map = new Map();
      for (const receipt of this.adminReceipts.values()) { const name = `${receipt.entity}/${receipt.entityId}`; if (!map.has(name)) map.set(name, []); map.get(name).push(receipt); }
      this.receiptIndex = { source: this.adminReceipts, map };
    }
    return this.receiptIndex.map.get(key) || NONE;
  }
  teamSettings() { try { return teamOf(this.team()); } catch { return teamOf(null); } }
  // Non-blocking notices ({path, message, detail?}): skipped pack files, oversized records and packing stops.
  notices() { return clone([...this.notes, ...this.passNotes]); }
  // A new array on every call (a caller may sort or filter it in place) of the shared frozen copies.
  list(kind) {
    if (this.byKind?.source !== this.records) {
      const map = new Map();
      for (const record of this.records.values()) { if (!map.has(record.kind)) map.set(record.kind, []); map.get(record.kind).push(record); }
      this.byKind = { source: this.records, map };
    }
    return (this.byKind.map.get(kind) || NONE).map((record) => this.attributed(record));
  }
  // A miss on a packed record warms its topics in the background; the reload's onChange lets views render it.
  get(kind, id) {
    const key = `${kind}/${id}`, record = this.records.get(key);
    if (record) return this.attributed(record);
    if (this.isColdKey(key)) this.autoThaw(key);
    return null;
  }
  // One background thaw per record, never while the journal has diagnostics. A missing or invalid pack (or a thaw whose
  // load failed and was undone) is retried only after the pack files change; other failures once diagnostics clear.
  autoThaw(key) {
    const state = this.thawRequests.get(key);
    if (this.diagnostics.length || state === true || state === this.packListing) return;
    this.thawRequests.set(key, true);
    this.thaw({ keys: [key] }).then(() => this.thawRequests.delete(key),
      (error) => { if (error?.code === "ORBIT_PACK") this.thawRequests.set(key, this.packListing); else this.thawRequests.delete(key); });
  }
  // A packed record counts as cold while any topic that lists it is not warm, so a partly loaded record loads the rest.
  isColdKey(key) { return namesOf(this.recordTopics.get(key)).some((name) => !this.warm.has(name)); }
  isCold(kind, id) { return this.isColdKey(`${kind}/${id}`); }
  // The packed copy of an event of record `key`, or null when no pack holds it; read from the bodies of the packs that
  // list the record. The Git activity feed uses it to tell events written back from a pack apart from new ones. A pack
  // that arrived with the same sync may not be loaded yet, so an unknown record refreshes first, at most once per
  // `batch` (any value the caller keeps for one feed batch).
  async packedEvent(id, key, batch) {
    if (!this.recordTopics.has(key) && (batch === undefined || batch !== this.packedBatch)) {
      this.packedBatch = batch;
      try { await this.refresh(); } catch { /* The last complete snapshot answers. */ }
    }
    const packs = new Set();
    for (const name of namesOf(this.recordTopics.get(key))) for (const pack of this.coldTopicInfo.get(name)?.packs || []) packs.add(pack);
    if (!packs.size) return null;
    const { out } = await this.packEvents(new Map([...packs].map((pack) => [pack, new Set([key])])), this.packFiles);
    for (const entry of out.values()) for (const event of entry.events.get(key) || []) if (event.id === id) return clone(event);
    return null;
  }
  refresh() { return this.serialize(() => this.load()); }
  // Loads never overlap, also for callers outside the write queue, so the caches stay consistent. `written` is the
  // journal's own new event file ({path, event, info, receipt}), which joins the last complete load without a listing.
  load(written = null) {
    const run = this.loading.then(() => this.loadOnce(written));
    this.loading = run.catch(() => {});
    return run;
  }
  async loadOnce(written) {
    const span = this.logger?.span?.("journal.load");
    this.counts = { read: 0, cached: 0 };
    try { return await this.loadInner(written); }
    finally {
      span?.end({ events: this.loose?.size ?? 0, ...this.counts });
      this.scheduleCache(); this.scheduleVerify();
    }
  }
  async loadInner(written = null) {
    const errors = [], load = ++this.loads, notes = [];
    let purged = new Set(), receipts = new Map(), hiddenBy = new Map(), flagged = new Map(), packs = new Map(), adminReceipts = new Map();
    // The team settings decide which tie-break flags count, so a change of them projects the flags again.
    const team = this.teamSettings(), teamKey = `${team.tieBreaker}:${team.decisionFormat}`;
    let loose = null, next = null;
    try {
      if (written) {
        // Nothing is listed again for the journal's own event: the receipts, flags and packs of the load that the write
        // just validated against stand, and the next load reads whatever else changed meanwhile.
        ({ purged, receipts, hiddenBy, flagged, packs, adminReceipts } = this.listed);
        notes.push(...this.listed.notes);
        if (written.receipt) adminReceipts = new Map(adminReceipts).set(written.receipt.event, written.receipt);
        loose = this.insertLoose(written, load);
      } else {
        this.links = new Set();
        // A layout switch or a store root spelled another way moves every folder: the cache groups start again.
        const layout = `${currentLayout()}:${ROOT_OF()}`;
        if (layout !== this.cacheLayout) { this.cacheLayout = layout; this.cacheGroups.clear(); this.cacheListed = false; }
        try {
          await this.readReceipts(errors, load, receipts, purged, hiddenBy);
          await this.readFlags(errors, load, flagged);
          await this.readPacks(errors, load, packs, notes);
          await this.readAdminReceipts(load, adminReceipts, notes);
          this.sweep(this.metaFiles, load, "meta");
          loose = await this.readLoose(errors, load);
          this.cacheListed = true;
        } finally { this.releaseCache(); }
        if (!errors.length) this.listed = { purged, receipts, hiddenBy, flagged, packs, adminReceipts, notes: [...notes] };
        const snapshot = this.snapshot;
        if (!errors.length && snapshot && snapshot.meta === this.generations.meta && snapshot.loose === this.generations.loose && snapshot.thawed === this.generations.thawed
          && snapshot.team === teamKey) {
          // Nothing changed on disk or in this session: the last complete projection stands, and so does the Map of
          // admin receipts (the same files hold the same values), so revision() keeps its value.
          this.diagnostics = [];
          this.notes = [...notes, ...snapshot.notes];
          if (snapshot.signature !== this.signature) { this.signature = snapshot.signature; this.onChange(); }
          return;
        }
      }
      next = await this.assemble({ purged, flagged, packs, loose, team }, errors);
    } catch (error) { errors.push({ path: ROOT_OF(), message: error.message }); }
    // The change signature: event IDs (compared as a set, not stringified), error messages, receipt, flag and pack IDs,
    // warm topics, the team settings, and a counter for an event file whose content changed in place.
    const ids = next?.events || new Map();
    let same = ids.size === this.lastIds.size;
    if (same) for (const id of ids.keys()) if (!this.lastIds.has(id)) { same = false; break; }
    if (!same) { this.lastIds = new Set(ids.keys()); this.generations.ids++; }
    const signature = `${this.generations.ids}:${this.generations.content}:${JSON.stringify([errors.map(({ path, message }) => [path, message]), [...receipts.keys()].sort(),
      [...flagged.values()].flat().map((flag) => flag.id).sort(), [...packs.keys()].sort(), next ? [...next.warm].sort() : [], teamKey, [...adminReceipts.keys()].sort()])}`;
    this.diagnostics = errors;
    this.notes = [...notes, ...(next?.notes || this.snapshot?.notes || [])];
    // Retain the last complete snapshot on a partial Git checkout or corruption.
    // Consumers must show errors; never let a partial snapshot authorize writes.
    if (!errors.length && next) {
      this.records = next.records; this.purged = purged; this.receipts = receipts; this.adminReceipts = adminReceipts; this.hiddenBy = hiddenBy; this.hiddenRecords = next.hidden; this.flagged = flagged;
      this.groups = next.groups; this.loaded = next.events; this.loose = loose.events; this.rootPaths = loose.rootPaths; this.legacyIds = loose.legacy;
      this.packedEvents = next.packed; this.packedTopics = next.packedTopics; this.packFiles = packs; this.coldTopicInfo = next.cold.topics; this.recordTopics = next.cold.byRecord;
      this.warm = next.warm; this.stats = next.stats;
      this.snapshot = { meta: this.generations.meta, loose: this.generations.loose, thawed: this.generations.thawed, team: teamKey, signature, notes: next.notes };
      if (written) this.listed = { ...this.listed, adminReceipts };
    }
    if (signature !== this.signature) { this.signature = signature; this.onChange(); }
    const failure = errors.length ? errors[0].message : "";
    if (failure !== this.loggedFailure) { this.loggedFailure = failure; if (failure) this.logger?.warn?.("journal.load-failed", { count: errors.length, path: errors[0].path, error: failure }); }
    if (errors.length) throw new Error(`Collaboration journal needs attention: ${errors[0].message}`);
  }
  // Stat of a file without reading it: Obsidian's index when it has the file, else the adapter's stat (a file the index
  // has not seen yet, or a dot folder it never lists), else undefined. The stat is kept with the parsed file, so the next
  // load recognizes the file whichever source answers then.
  syncStat(path) { try { return this.fileStat(path) || undefined; } catch { return undefined; } }
  async statOf(path) { return (this.fileStat && this.syncStat(path)) || (this.adapter.stat ? await this.adapter.stat(path) || undefined : undefined); }
  // Reads a file that a size limit guards. A stat in hand answers the limit before the read, without one the adapter's
  // stat does, and the text is measured after the read either way (the index may lag behind the disk).
  async readFile(path, limit, tooLarge, info) {
    if (info || this.adapter.stat) ensure((info || await this.adapter.stat(path))?.size <= limit, tooLarge);
    const body = await this.adapter.read(path);
    ensure(Buffer.byteLength(body, "utf8") <= limit, tooLarge);
    this.counts.read++;
    return body;
  }
  // The vault's folder on disk, or "" for an adapter without one (tests, a synthetic base path).
  diskBase() {
    if (this.disk === undefined) {
      try { const base = this.adapter.getBasePath?.(); this.disk = typeof base === "string" && base && fs.existsSync(base) ? base : ""; }
      catch { this.disk = ""; }
    }
    return this.disk;
  }
  // The files and folders of a store folder (vault paths), or null when it does not exist. On disk one directory read
  // answers, without a stat per entry. An entry that is a symbolic link is remembered in `links` and checked on its own
  // when it is read (readEvent); every other entry lies in the folder that the caller checked, so it needs no check.
  async entries(root) {
    const base = this.diskBase();
    if (!base) {
      if (!await this.adapter.exists(root)) return null;
      const listing = await this.adapter.list(root);
      return { files: listing.files, folders: listing.folders };
    }
    let list;
    try { list = await fs.promises.readdir(paths.join(base, ...root.split("/")), { withFileTypes: true }); }
    catch (error) { if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return null; throw error; }
    const files = [], folders = [];
    for (const entry of list) {
      const path = `${root}/${entry.name}`;
      let folder = entry.isDirectory();
      if (entry.isSymbolicLink()) {
        this.links.add(path);
        try { folder = (await fs.promises.stat(paths.join(base, ...path.split("/")))).isDirectory(); } catch { folder = false; }
      }
      (folder ? folders : files).push(path);
    }
    return { files, folders };
  }
  // Layout 2 files events by month: the root holds only month folders (and its README), each month folder only files.
  async monthListing(root, nested) {
    assertPhysicalPath(this.adapter.getBasePath?.(), root);
    const listing = await this.entries(root), out = [];
    if (!listing) return out;
    ensure(listing.folders.every((folder) => monthFolder(folder.slice(root.length + 1))), nested);
    out.push(...listing.files.filter((path) => path !== `${root}/.DS_Store` && path !== `${root}/README.md`));
    for (const folder of [...listing.folders].sort()) out.push(...await this.listing(folder, nested));
    return out;
  }
  async listing(root, nested, options) {
    assertPhysicalPath(this.adapter.getBasePath?.(), root, options);
    const listing = await this.entries(root);
    if (!listing) return [];
    ensure(!listing.folders.length, nested);
    return listing.files.filter((path) => path !== `${root}/.DS_Store` && path !== `${root}/README.md`);
  }

  // ---- The device-local cache -----------------------------------------------------------------------------------------
  // The cache folder (an absolute path), or "" where there is none: the vault needs a folder on disk in which Identity
  // is installed. Everything in it is derived from the journal's files and may be deleted at any time (resetCache).
  cacheDir() {
    if (this.cacheRoot === undefined) {
      this.cacheRoot = "";
      try {
        const base = this.diskBase(), home = base ? paths.join(base, ...this.configDir.split("/"), "plugins", "orbit-personal") : "";
        if (home && fs.existsSync(home)) this.cacheRoot = paths.join(home, "journal-cache");
      } catch { this.cacheRoot = ""; }
    }
    return this.cacheRoot;
  }
  // The cache group of a store folder, read from <name>.json when the folder is first listed in a session:
  // {schema: 1, folder, entries: {<file>: [size, mtime, value]}}. `entries` are only candidates: one is used when the
  // file's stat is the same, and its value then passes every check that the file's text passes (readEvent, cachedMeta).
  // A cache file that is missing, unreadable, of another schema or of another folder gives no candidates and is written
  // again after the load.
  async cacheGroup(folder, name) {
    let group = this.cacheGroups.get(folder);
    if (!group) {
      group = { name, entries: null, adopted: 0, dirty: false };
      this.cacheGroups.set(folder, group);
      const dir = this.cacheDir();
      if (dir) {
        try {
          const value = JSON.parse(await fs.promises.readFile(paths.join(dir, `${name}.json`), "utf8"));
          ensure(plain(value) && value.schema === CACHE_SCHEMA && value.folder === folder && plain(value.entries), "Unexpected cache file.");
          group.entries = new Map(Object.entries(value.entries).filter(([, entry]) => Array.isArray(entry) && entry.length === 3 && Number.isFinite(entry[0]) && Number.isFinite(entry[1])));
        } catch (error) {
          group.dirty = true;
          if (error?.code !== "ENOENT") this.logger?.warn?.("journal.cache-ignored", { file: `${name}.json`, error: error?.name || "Error" });
        }
      }
    }
    return group;
  }
  // The cached value of a file whose stat is `info`, or null.
  cachedValue(path, info) {
    const group = this.cacheGroups.get(parentOf(path)), entry = info && group?.entries?.get(path.slice(path.lastIndexOf("/") + 1));
    return entry && entry[0] === info.size && entry[1] === info.mtime ? entry : null;
  }
  // A parsed file of `path` changed, came or went: its folder's cache file is written again.
  touch(path) { const group = this.cacheGroups.get(parentOf(path)); if (group) group.dirty = true; }
  // After a listing the candidates are no longer needed; a cache file that held more than the load took is stale.
  releaseCache() {
    for (const group of this.cacheGroups.values()) {
      if (group.entries && group.adopted !== group.entries.size) group.dirty = true;
      group.entries = null;
    }
  }
  scheduleCache() {
    if (this.cacheTimer || this.disposed || !this.cacheDir() || ![...this.cacheGroups.values()].some((group) => group.dirty)) return;
    this.cacheTimer = setTimeout(() => { this.cacheTimer = null; void this.writeCache(); }, CACHE_WRITE_MS);
    this.cacheTimer.unref?.();
  }
  // Writes the cache files of the folders that changed: the text goes to a temporary name and replaces the file in one
  // rename, so a reader never sees half a file. A folder without files loses its cache file, and after a complete
  // listing so does every file in the cache folder that belongs to no folder of this session (a month whose events were
  // all packed, the other layout's folders, a temporary file of an interrupted write).
  async writeCache() {
    const dir = this.cacheDir();
    if (!dir) return;
    try {
      const texts = new Map();
      for (const cache of [this.looseFiles, this.metaFiles]) for (const [path, entry] of cache) {
        const folder = parentOf(path);
        if (!this.cacheGroups.get(folder)?.dirty || entry.local || !Number.isFinite(entry.size) || !Number.isFinite(entry.mtime)) continue;
        if (!texts.has(folder)) texts.set(folder, {});
        texts.get(folder)[path.slice(folder.length + 1)] = [entry.size, entry.mtime, cache === this.looseFiles ? entry.event : entry.value];
      }
      const groups = [...this.cacheGroups].filter(([, group]) => group.dirty), names = new Set([...this.cacheGroups.values()].map((group) => `${group.name}.json`));
      for (const [folder, group] of groups) { group.dirty = false; texts.set(folder, texts.has(folder) ? JSON.stringify({ schema: CACHE_SCHEMA, folder, entries: texts.get(folder) }) : ""); }
      await fs.promises.mkdir(dir, { recursive: true });
      for (const [folder, group] of groups) {
        const file = paths.join(dir, `${group.name}.json`);
        if (!texts.get(folder)) { await fs.promises.rm(file, { force: true }); continue; }
        await fs.promises.writeFile(`${file}.tmp`, texts.get(folder), "utf8");
        await fs.promises.rename(`${file}.tmp`, file);
      }
      if (this.cacheListed) for (const name of await fs.promises.readdir(dir)) if (!names.has(name)) await fs.promises.rm(paths.join(dir, name), { force: true, recursive: true });
      this.cacheFailure = "";
    } catch (error) {
      // The cache only saves time: a failure is reported once and the next load writes again.
      const message = error?.code || error?.name || "Error";
      if (message !== this.cacheFailure) { this.cacheFailure = message; this.logger?.warn?.("journal.cache-write-failed", { error: message }); }
    }
  }
  scheduleVerify() {
    if (this.verifyTimer || this.verifying || this.disposed || !this.unverified) return;
    this.verifyTimer = setTimeout(() => { this.verifyTimer = null; void this.verify(); }, VERIFY_MS);
    this.verifyTimer.unref?.();
  }
  // Reads every file that a load took from the cache once more, off the critical path, and compares it with the cached
  // value. A file that differs is read by the next load like a file that changed in place: its record is projected
  // again and views are told. So each session still reads every journal file once. Resolves with the number of files
  // that differed.
  async verify() {
    if (this.verifying || this.disposed) return 0;
    this.verifying = true;
    const span = this.logger?.span?.("journal.verify"), items = [];
    let differing = 0;
    try {
      for (const cache of [this.looseFiles, this.metaFiles]) for (const [path, entry] of cache) if (entry.unverified) items.push([path, entry, cache === this.looseFiles ? entry.event : entry.value]);
      this.unverified = 0;
      await inBatches(items, READ_BATCH, async ([path, entry, value]) => {
        delete entry.unverified;
        let text;
        // A file that went or cannot be read now is the next load's matter.
        try { text = await this.adapter.read(path); } catch { return; }
        let same = false;
        try { same = stable(JSON.parse(text)) === stable(value); } catch { same = false; }
        // No stat equals NaN, so the next load reads the file.
        if (!same) { differing++; entry.size = NaN; this.touch(path); }
      });
      if (differing) {
        this.logger?.warn?.("journal.cache-mismatch", { files: differing, checked: items.length });
        try { await this.refresh(); } catch { /* Diagnostics stay visible to the next refresh. */ }
      }
    } finally { this.verifying = false; span?.end({ files: items.length, differing }); }
    return differing;
  }
  // Stops the background work of this journal and writes its cache now (Identity calls it when it unloads).
  async dispose() {
    this.disposed = true;
    clearTimeout(this.verifyTimer); clearTimeout(this.cacheTimer); this.verifyTimer = this.cacheTimer = null;
    await this.writeCache();
  }
  // Removes the device-local cache and reads every journal file again (Identity's "rebuild caches"). Views are told
  // once, whether or not anything differs.
  resetCache() {
    return this.serialize(async () => {
      clearTimeout(this.cacheTimer); this.cacheTimer = null;
      const dir = this.cacheDir();
      if (dir) await fs.promises.rm(dir, { recursive: true, force: true });
      this.cacheGroups.clear(); this.looseFiles.clear(); this.metaFiles.clear(); this.bodies.clear(); this.packFailures.clear();
      this.lastLoose = null; this.snapshot = null; this.listed = null; this.unverified = 0;
      this.generations.loose++; this.generations.meta++; this.generations.content++;
      await this.load();
    });
  }

  // Receipts, flags, admin receipts and pack indexes are parsed once and reused while their stat is unchanged. A file
  // without a stat is read again on every load and keeps its cached value while unchanged; a failure is never cached.
  // `check(value, text)` validates the parsed JSON and returns what is kept; a value from the device-local cache passes
  // the same check with `text` null (`cacheable` false for a check that needs the text).
  async cachedMeta(path, load, limit, tooLarge, check, cacheable = true) {
    const info = await this.statOf(path), hit = this.metaFiles.get(path);
    if (hit && info && hit.size === info.size && hit.mtime === info.mtime) { hit.load = load; return hit.value; }
    const cached = cacheable && !hit && info?.size <= limit ? this.cachedValue(path, info) : null;
    let value, unverified = false;
    if (cached) { try { value = check(cached[2], null); unverified = true; } catch { unverified = false; } }
    if (!unverified) { const text = await this.readFile(path, limit, tooLarge, info); value = check(JSON.parse(text), text); }
    if (hit && stable(hit.value) === stable(value)) { Object.assign(hit, { size: info?.size, mtime: info?.mtime, load }); this.touch(path); return hit.value; }
    this.metaFiles.set(path, { size: info?.size, mtime: info?.mtime, value, load, ...(unverified ? { unverified } : {}), ...(cacheable ? {} : { local: true }) });
    this.generations.meta++;
    this.adopt(path, unverified);
    return value;
  }
  // Counts a parsed file that is new to this session: one from the cache waits for verify(), one from its file makes its
  // folder's cache file stale.
  adopt(path, unverified) {
    if (!unverified) { this.touch(path); return; }
    const group = this.cacheGroups.get(parentOf(path));
    if (group) group.adopted++;
    this.unverified++; this.counts.cached++;
  }
  // Reads the meta files of one listing in parallel batches: path → {value} or {error}, for the caller to apply in its
  // own order.
  async metaBatch(list, read) {
    const out = new Map();
    await inBatches(list, READ_BATCH, async (path) => { try { out.set(path, { value: await read(path) }); } catch (error) { out.set(path, { error }); } });
    return out;
  }
  // A path that left its listing leaves the cache.
  sweep(cache, load, generation) {
    let gone = false;
    for (const [path, entry] of cache) if (entry.load !== load) { cache.delete(path); this.touch(path); gone = true; }
    if (gone) this.generations[generation]++;
  }
  async readReceipts(errors, load, receipts, purged, hiddenBy) {
    const list = (await this.listing(PURGED_OF(), "Unexpected nested deletion-receipt folder. Preserve it and inspect before writing.")).sort();
    if (list.length) await this.cacheGroup(PURGED_OF(), "purged");
    const read = await this.metaBatch(list, (path) => {
      const file = path.slice(PURGED_OF().length + 1);
      ensure(path.startsWith(`${PURGED_OF()}/`) && /^[0-9a-f-]{36}\.json$/.test(file), "Unexpected deletion-receipt filename; keep it for review.");
      return this.cachedMeta(path, load, MAX_BYTES * 8, "Deletion receipt is too large.", (value) => {
        receiptEnvelope(value);
        ensure(file === `${value.id}.json`, "Deletion receipt ID does not match filename.");
        return value;
      });
    });
    for (const path of list) {
      const { value: receipt, error } = read.get(path);
      if (error) { errors.push({ path, message: error.message }); continue; }
      receipts.set(receipt.id, receipt);
      for (const [entity, entityId] of receipt.entities) {
        const key = `${entity}/${entityId}`;
        purged.add(key);
        if (!hiddenBy.has(key) || receipts.get(hiddenBy.get(key)).at > receipt.at) hiddenBy.set(key, receipt.id);
      }
    }
  }
  async readFlags(errors, load, flagged) {
    const list = (await this.listing(FLAGS_OF(), "Unexpected nested flag folder. Preserve it and inspect before writing.")).sort();
    if (list.length) await this.cacheGroup(FLAGS_OF(), "flags");
    const read = await this.metaBatch(list, (path) => {
      const file = path.slice(FLAGS_OF().length + 1);
      ensure(path.startsWith(`${FLAGS_OF()}/`) && /^[0-9a-f-]{36}\.json$/.test(file), "Unexpected flag filename; keep it for review.");
      return this.cachedMeta(path, load, MAX_BYTES, "Flag is too large.", (value) => {
        flagEnvelope(value);
        ensure(file === `${value.id}.json`, "Flag ID does not match filename.");
        return value;
      });
    });
    for (const path of list) {
      const { value: flag, error } = read.get(path);
      if (error) { errors.push({ path, message: error.message }); continue; }
      // Two devices may archive one record before syncing; the earliest flag names it, unarchiving removes all.
      const key = `${flag.entities[0][0]}/${flag.entities[0][1]}`;
      flagged.set(key, [...(flagged.get(key) || []), flag].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)));
    }
  }
  // Admin receipts by event ID. They only attribute events, so nothing about them blocks the journal: a folder or file
  // that cannot be read is a notice and is skipped. Layout 2 files them by month, like events.
  async readAdminReceipts(load, adminReceipts, notes) {
    const root = ADMIN_OF(), nested = "Unexpected nested admin receipt folder.";
    let list = [];
    try {
      list = (currentLayout() === 2 ? await this.monthListing(root, nested) : await this.listing(root, nested)).filter((path) => !path.slice(path.lastIndexOf("/") + 1).startsWith(".")).sort();
      for (const folder of new Set(list.map(parentOf))) await this.cacheGroup(folder, folder === root ? "admin" : `admin-${folder.slice(root.length + 1)}`);
    } catch (error) { notes.push({ path: root, message: ADMIN_RECEIPT_SKIPPED, detail: error.message }); return; }
    const read = await this.metaBatch(list, (path) => {
      const file = path.slice(path.lastIndexOf("/") + 1);
      ensure(/^[0-9a-f-]{36}\.json$/.test(file), "Unexpected admin receipt filename.");
      return this.cachedMeta(path, load, MAX_BYTES, "Admin receipt is too large.", (value) => {
        adminReceiptEnvelope(value);
        ensure(file === `${value.event}.json` && path === recordAt("admin", value.event, value.at), "Admin receipt is not filed under its event.");
        return value;
      });
    });
    for (const path of list) {
      const { value: receipt, error } = read.get(path);
      if (error) notes.push({ path, message: ADMIN_RECEIPT_SKIPPED, detail: error.message });
      else if (!adminReceipts.has(receipt.event)) adminReceipts.set(receipt.event, receipt);
    }
  }
  // Pack indexes (bodies are only listed); a body without its index, left by a crash between the two renames, is read
  // once to recover its topics in memory. Files still under their temporary `.tmp` names are not packs yet. An index or
  // an index-less body that cannot be read is a notice, never a diagnostic: the pack is skipped and kept for review
  // (an unreadable index falls back to its body).
  async readPacks(errors, load, packs, notes) {
    const names = [], list = (await this.listing(PACKS_OF(), "Unexpected nested history pack folder. Preserve it and inspect before writing.")).sort();
    if (list.length) await this.cacheGroup(PACKS_OF(), "packs");
    for (const path of list) {
      const file = path.slice(PACKS_OF().length + 1), match = /^([0-9a-f-]{36})(\.index)?\.json$/.exec(file);
      if (path.startsWith(`${PACKS_OF()}/`) && /^[0-9a-f-]{36}(?:\.index)?\.json\.tmp$/.test(file)) continue;
      if (!path.startsWith(`${PACKS_OF()}/`) || !match) { errors.push({ path, message: "Unexpected history pack filename; keep it for review." }); continue; }
      names.push(file);
      if (!packs.has(match[1])) packs.set(match[1], {});
      const pack = packs.get(match[1]);
      if (!match[2]) { pack.body = true; continue; }
      try { pack.index = await this.cachedPack(path, load, MAX_INDEX_BYTES + 1, "History pack index is too large.", (value) => packIndex(value, file)); }
      catch (error) { notes.push({ path, message: PACK_SKIPPED, detail: error.message }); }
    }
    if (names.join("|") !== this.packListing) { this.packListing = names.join("|"); this.generations.meta++; }
    for (const [id, pack] of packs) {
      if (!pack.body || pack.index) continue;
      const path = `${PACKS_OF()}/${id}.json`;
      try {
        pack.index = await this.cachedPack(path, load, MAX_PACK_BYTES + 1, "History pack is too large.", (value, text) => {
          const body = packBody(value, text, `${id}.json`);
          return { schema: VERSION, id, actor: body.actor, at: body.at, topics: body.topics, count: body.events.length, bytes: textBytes(text) };
        }, false);
        pack.derived = true;
      } catch (error) { notes.push({ path, message: PACK_SKIPPED, detail: error.message }); }
    }
  }
  // A pack file read like the other meta files; a failure is remembered while the file's stat is unchanged, so a skipped
  // file is not parsed again on every poll.
  async cachedPack(path, load, limit, tooLarge, check, cacheable = true) {
    const failed = this.packFailures.get(path), info = await this.statOf(path);
    if (failed && info && failed.size === info.size && failed.mtime === info.mtime) throw new Error(failed.message);
    try { const value = await this.cachedMeta(path, load, limit, tooLarge, check, cacheable); this.packFailures.delete(path); return value; }
    catch (error) { this.packFailures.set(path, { size: info?.size, mtime: info?.mtime, message: error.message }); throw error; }
  }
  async readLoose(errors, load) {
    const failures = [], listed = [], pending = [];
    let files = 0, kept = 0;
    // Unchanged files are not read again; with Obsidian's index the check is synchronous, so an unchanged reload costs
    // one directory read per folder and one lookup per file.
    for (const root of [LEGACY_ROOT, ROOT_OF()]) {
      const nested = "Unexpected nested journal folder. Preserve it and inspect before writing.";
      const list = root === LEGACY_ROOT || currentLayout() !== 2 ? await this.listing(root, nested, { allowHiddenRoots: [".orbit-collab"] }) : await this.monthListing(root, nested);
      listed.push(list);
      for (const path of list) {
        files++;
        const hit = this.looseFiles.get(path), info = this.fileStat ? this.syncStat(path) : undefined;
        if (hit && info && hit.size === info.size && hit.mtime === info.mtime) { hit.load = load; kept++; continue; }
        pending.push({ root, path, hit, info });
      }
    }
    // What is left is new, changed or has no stat in Obsidian's index: these files are read in parallel batches, or taken
    // from the cache of their folder (a month of events, the flat events folder of layout 1, or the legacy folder).
    for (const folder of new Set(pending.map((item) => parentOf(item.path)))) await this.cacheGroup(folder, this.eventsCacheName(folder));
    await inBatches(pending, READ_BATCH, async (item) => {
      try { await this.readEvent(item, load); kept++; }
      catch (error) { failures.push({ path: item.path, message: error.message }); }
    });
    if (kept !== this.looseFiles.size) this.sweep(this.looseFiles, load, "loose");
    if (!failures.length && this.lastLoose?.generation === this.generations.loose) return this.lastLoose;
    const events = new Map(), rootPaths = new Map(), legacy = new Set();
    listed.forEach((list, index) => {
      for (const path of list) {
        const hit = this.looseFiles.get(path);
        if (hit?.load !== load) continue;
        const event = hit.event, copy = events.get(event.id);
        if (index === 0) legacy.add(event.id); else rootPaths.set(event.id, path);
        if (!copy) events.set(event.id, event);
        else if (copy !== event && this.verified.get(copy) !== event) {
          if (stable(copy) === stable(event)) this.verified.set(copy, event);
          else failures.push({ path, message: "Legacy and Agent event copies disagree; preserve both and review." });
        }
      }
    });
    errors.push(...failures.sort((a, b) => a.path.localeCompare(b.path)));
    const result = { generation: this.generations.loose, events, rootPaths, legacy, files };
    this.lastLoose = failures.length ? null : result;
    return result;
  }
  // The cache file of an events folder: the month of a month folder, "events" for layout 1's one folder, "legacy".
  eventsCacheName(folder) { return folder === LEGACY_ROOT ? "legacy" : folder === ROOT_OF() ? "events" : folder.slice(folder.lastIndexOf("/") + 1); }
  // The checks of an event file's content, the same for a file's text and for a value from the device-local cache.
  checkEvent(event, file) {
    ensure(plain(event) && typeof event.id === "string" && Array.isArray(event.parents) && event.parents.every((parent) => typeof parent === "string"), "Invalid event envelope.");
    envelope(event);
    ensure(file === `${event.id}.json`, "Event ID does not match filename.");
  }
  // One event file that is new, changed or has no stat in Obsidian's index. A file without any stat (an adapter without
  // one) is read on every load and keeps its cached event while its content is the same.
  async readEvent({ root, path, hit, info }, load) {
    const file = root === LEGACY_ROOT ? path.slice(root.length + 1) : recordName("events", path);
    ensure(path.startsWith(`${root}/`) && /^[0-9a-f-]{36}\.json$/.test(file) && !file.includes("/"), "Unexpected journal filename; keep conflicting files for review.");
    // The listing checked the folder; only a symbolic link can lead elsewhere.
    if (this.links.has(path)) assertPhysicalPath(this.adapter.getBasePath?.(), path, { allowHiddenRoots: [".orbit-collab"] });
    if (!info && this.adapter.stat) info = await this.adapter.stat(path) || undefined;
    if (hit && info && hit.size === info.size && hit.mtime === info.mtime) { hit.load = load; return; }
    if (info || this.adapter.stat) ensure(info?.size <= MAX_BYTES, "Event is too large.");
    // A cached event passes every check that a file's text passes; only the read is saved. One that fails is read.
    const cached = hit ? null : this.cachedValue(path, info);
    let event = null;
    if (cached) { try { this.checkEvent(cached[2], file); event = cached[2]; } catch { event = null; } }
    const unverified = Boolean(event);
    if (!event) { event = JSON.parse(await this.readFile(path, MAX_BYTES, "Event is too large.", info)); this.checkEvent(event, file); }
    if (hit && stable(hit.event) === stable(event)) { Object.assign(hit, { size: info?.size, mtime: info?.mtime, load }); this.touch(path); return; }
    // Event files are immutable; one changed in place re-projects its record and notifies views.
    if (hit) this.generations.content++;
    this.looseFiles.set(path, { size: info?.size, mtime: info?.mtime, event, load, ...(unverified ? { unverified } : {}) });
    this.generations.loose++;
    this.adopt(path, unverified);
  }
  // The journal's own new event file joins the loose events as a listing would find it (load `written`).
  insertLoose({ path, event, info }, load) {
    const last = this.lastLoose;
    this.looseFiles.set(path, { size: info?.size, mtime: info?.mtime, event, load });
    this.generations.loose++;
    // The first event of a new month opens that month's cache file.
    const folder = parentOf(path);
    if (!this.cacheGroups.has(folder)) this.cacheGroups.set(folder, { name: this.eventsCacheName(folder), entries: null, adopted: 0, dirty: true });
    this.touch(path);
    return (this.lastLoose = { generation: this.generations.loose, events: new Map(last.events).set(event.id, event), rootPaths: new Map(last.rootPaths).set(event.id, path), legacy: last.legacy, files: last.files + 1 });
  }
  // Packed topics from the indexes, deduplicated across packs, and the topics of each packed record (one name, or an
  // array for a record packed under several); rebuilt only when pack files change.
  coldMaps(packs) {
    if (this.coldCache?.meta === this.generations.meta) return this.coldCache;
    const topics = new Map(), byRecord = new Map();
    for (const id of [...packs.keys()].sort()) {
      const index = packs.get(id).index;
      if (!index) continue;
      for (const entry of index.topics) {
        const name = `${entry.kind}:${entry.id}`;
        if (!topics.has(name)) topics.set(name, { kind: entry.kind, id: entry.id, last: "", status: "", review: false, path: "", taskId: "", records: new Set(), packs: new Set() });
        const info = topics.get(name);
        // A topic packed more than once is described by its newest entry.
        if (entry.last >= info.last) {
          info.last = entry.last;
          if (entry.kind === "decision") { info.status = entry.status; info.review = entry.review === true; }
          if (entry.kind === "thread") { info.path = entry.path; info.taskId = entry.taskId; }
        }
        info.packs.add(id);
        for (const [kind, recordId] of entry.records) {
          const key = `${kind}/${recordId}`, current = byRecord.get(key);
          info.records.add(key);
          if (current === undefined) byRecord.set(key, name);
          else if (current !== name && !(Array.isArray(current) && current.includes(name))) byRecord.set(key, [].concat(current, name));
        }
      }
    }
    return (this.coldCache = { meta: this.generations.meta, topics, byRecord });
  }
  // Warm topics, their pack events merged with the loose events by ID, and projections (reused while a record's events
  // are the same objects).
  async assemble({ purged, flagged, packs, loose, team = teamOf(null) }, errors) {
    const cold = this.coldMaps(packs), warm = new Set();
    for (const name of this.thawed) if (cold.topics.has(name)) warm.add(name);
    if (cold.byRecord.size) {
      const looseKeys = new Set();
      for (const event of loose.events.values()) looseKeys.add(keyOf(event));
      const warmRecord = (key) => { for (const name of namesOf(cold.byRecord.get(key))) warm.add(name); };
      // Records with a loose event, and records a loose event refers to, need their packed history.
      for (const key of looseKeys) warmRecord(key);
      for (const event of loose.events.values()) references(event).forEach(warmRecord);
      // Records on screen whose loose files another device packed stay warm until restart.
      for (const map of [this.records, this.hiddenRecords]) for (const key of map.keys()) {
        if (looseKeys.has(key) || !cold.byRecord.has(key)) continue;
        for (const name of namesOf(cold.byRecord.get(key))) {
          warm.add(name);
          if (!this.thawed.has(name)) { this.thawed.add(name); this.generations.thawed++; }
        }
      }
      // A topic that shares a record with a warm topic warms too (to a fixpoint), so every loaded record has all of its
      // packed events and never projects from a part of its history.
      const queue = [...warm];
      while (queue.length) {
        for (const key of cold.topics.get(queue.pop()).records) {
          for (const name of namesOf(cold.byRecord.get(key))) if (!warm.has(name)) { warm.add(name); queue.push(name); }
        }
      }
    }
    const needs = new Map();
    for (const name of warm) {
      const info = cold.topics.get(name);
      for (const pack of info.packs) {
        if (!needs.has(pack)) needs.set(pack, new Set());
        for (const key of info.records) needs.get(pack).add(key);
      }
    }
    const { out, failures } = await this.packEvents(needs, packs);
    for (const { path, message } of failures) errors.push({ path, message });
    const events = out.size ? new Map(loose.events) : loose.events, packed = new Map(), packedTopics = new Map();
    for (const [pack, entry] of out) {
      const wanted = needs.get(pack), listing = this.listingOf(packs.get(pack)?.index);
      for (const [key, list] of entry.events) {
        if (!wanted.has(key)) continue;
        for (const event of list) {
          const copy = events.get(event.id);
          if (!copy) events.set(event.id, event);
          else if (copy !== event && this.verified.get(copy) !== event) {
            if (stable(copy) === stable(event)) this.verified.set(copy, event);
            else errors.push({ path: `${PACKS_OF()}/${pack}.json`, message: "Event copies disagree; preserve both and review." });
          }
          if (!packed.has(event.id)) packed.set(event.id, event);
          // The topics under which packs hold the event: a loose copy only leaves when a pack lists it under its own topic.
          const name = listing.get(key), current = packedTopics.get(event.id);
          if (name && current === undefined) packedTopics.set(event.id, name);
          else if (name && current !== name && !(Array.isArray(current) && current.includes(name))) packedTopics.set(event.id, [].concat(current, name));
        }
      }
    }
    const groups = new Map();
    for (const event of events.values()) {
      const key = keyOf(event);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(event);
    }
    const records = new Map(), hidden = new Map(), notes = [];
    for (const [key, group] of groups) {
      // An oversized record never blocks the journal: above 1,000 events it is read-only, above the safety limit it is
      // left out on its own.
      if (group.length > MAX_SAFE_EVENTS) { if (!purged.has(key)) notes.push({ path: key, message: RECORD_LEFT_OUT }); continue; }
      if (group.length > MAX_RECORD_EVENTS && !purged.has(key)) notes.push({ path: key, message: RECORD_FULL });
      if (group.length > 1) group.sort(byId);
      const result = this.projection(key, group), target = purged.has(key) ? hidden : records;
      if (result.record) target.set(key, result.record);
      // Hidden records only label receipts for restoring; a broken one never blocks the journal.
      else if (target === records) errors.push({ path: ROOT_OF(), message: `${key}: ${result.error}` });
    }
    if (this.projections.size > groups.size) for (const key of this.projections.keys()) if (!groups.has(key)) this.projections.delete(key);
    // A tie-break counts only while its choice is still tied, so its decision's ballots are tallied (rare: tied votes).
    let ballots = null;
    const ballotsOf = (id) => {
      if (!ballots) { ballots = new Map(); for (const [ballotKey, ballot] of records) if (ballot.kind === "ballot") { const owner = ballotKey.slice(7, 43); if (!ballots.has(owner)) ballots.set(owner, []); ballots.get(owner).push(ballot); } }
      return ballots.get(id) || [];
    };
    for (const [key, flags] of flagged) {
      const record = records.get(key);
      if (!record) continue;
      const archived = flags.find((flag) => flag.flag === "archived"), tiebreak = flags.some((flag) => flag.flag === "tiebreak") ? tiebreakOf(record, flags, team, notes, ballotsOf(record.id)) : null;
      // Cached projections are shared across loads: per-load fields go on a shallow copy.
      if (archived || tiebreak) records.set(key, { ...record, ...(archived ? { archived: { flag: archived.id, actor: archived.actor, at: archived.at } } : {}), ...(tiebreak ? { tiebreak } : {}) });
    }
    let active = 0, hiddenEvents = 0;
    for (const event of loose.events.values()) if (purged.has(keyOf(event))) hiddenEvents++; else active++;
    return { records, hidden, groups, events, packed, packedTopics, cold, warm, notes, stats: { active, hidden: hiddenEvents, loose: loose.files, packs: packs.size } };
  }
  // "kind/id" → topic name in one pack index, kept per index object.
  listingOf(index) {
    if (!index) return new Map();
    let listing = this.listings.get(index);
    if (!listing) {
      listing = new Map();
      for (const topic of index.topics) for (const [kind, id] of topic.records) listing.set(`${kind}/${id}`, `${topic.kind}:${topic.id}`);
      this.listings.set(index, listing);
    }
    return listing;
  }
  projection(key, group) {
    const hit = this.projections.get(key);
    if (hit && hit.events.length === group.length && hit.events.every((event, index) => event === group[index])) return hit;
    const [kind, id] = splitKey(key);
    let result;
    try { result = { events: group, record: project(kind, id, group) }; }
    catch (error) { result = { events: group, error: error.message }; }
    this.projections.set(key, result);
    return result;
  }
  // Events of the records each pack must supply (pack ID → "kind/id" keys), read and validated once per pack and kept
  // only for those records; a later need for more records of a pack reads it again.
  async packEvents(needs, packs) {
    const out = new Map(), failures = [], base = this.adapter.getBasePath?.();
    for (const [id, keys] of needs) {
      const path = `${PACKS_OF()}/${id}.json`;
      try {
        let info;
        try { info = await this.statOf(path); } catch { info = undefined; }
        const hit = this.bodies.get(id), same = Boolean(hit && info) && hit.size === info.size && hit.mtime === info.mtime;
        if (same && [...keys].every((key) => hit.keys.has(key))) { out.set(id, hit); continue; }
        let text, body;
        try {
          assertPhysicalPath(base, path);
          text = await this.readFile(path, MAX_PACK_BYTES + 1, PACK_MISSING, info);
          body = JSON.parse(text);
        } catch { throw new Error(PACK_MISSING); }
        const pack = packs.get(id);
        packBody(body, text, `${id}.json`, pack?.derived ? null : pack?.index || null);
        const keep = new Set(keys), events = new Map();
        // The file is immutable: records kept before keep their event objects, so their projections are reused.
        if (same) for (const [key, list] of hit.events) { keep.add(key); events.set(key, list); }
        for (const event of body.events) {
          const key = keyOf(event);
          if (!keep.has(key) || (same && hit.events.has(key))) continue;
          if (!events.has(key)) events.set(key, []);
          events.get(key).push(event);
        }
        const entry = { size: info?.size, mtime: info?.mtime, keys: keep, events };
        this.bodies.set(id, entry);
        out.set(id, entry);
      } catch (error) { failures.push({ id, path, message: error.message }); }
    }
    for (const id of this.bodies.keys()) if (!packs.has(id)) this.bodies.delete(id);
    return { out, failures };
  }
  // These topics and every topic that shares a record with them, to a fixpoint: a record warms with all of its packs.
  closure(names) {
    const all = new Set(names), queue = [...names];
    while (queue.length) {
      for (const key of this.coldTopicInfo.get(queue.pop())?.records || []) {
        for (const name of namesOf(this.recordTopics.get(key))) if (!all.has(name)) { all.add(name); queue.push(name); }
      }
    }
    return [...all];
  }
  // Reads the bodies these cold topics (and their closure) need, failing on a missing or invalid one before anything
  // changes, then keeps the topics warm for this session; returns the topics added.
  async warmTopics(names) {
    const all = this.closure(names).filter((name) => !this.thawed.has(name)), needs = new Map();
    for (const name of all) {
      const info = this.coldTopicInfo.get(name);
      for (const pack of info?.packs || []) {
        if (!needs.has(pack)) needs.set(pack, new Set());
        for (const key of info.records) needs.get(pack).add(key);
      }
    }
    const { failures } = await this.packEvents(needs, this.packFiles);
    if (failures.length) throw Object.assign(new Error(failures[0].message), { code: "ORBIT_PACK" });
    for (const name of all) this.thawed.add(name);
    this.generations.thawed++;
    return all;
  }
  // Warms topics for this session and reloads. When that load fails (topics whose events do not fit together), the
  // topics leave the session's set again and the journal reloads, so an optional thaw never blocks writes.
  async thawNames(names) {
    const added = await this.warmTopics(names);
    try { await this.load(); }
    catch (error) {
      for (const name of added) this.thawed.delete(name);
      this.generations.thawed++;
      try { await this.load(); } catch { /* Diagnostics the thaw did not cause stay visible. */ }
      throw Object.assign(error, { code: "ORBIT_PACK" });
    }
    return added;
  }
  // Writes first warm the cold records they touch or reference, so validation sees their complete history.
  async prepare(keysFor) {
    await this.load();
    for (let round = 0; round < 3; round++) {
      const names = new Set();
      for (const key of keysFor()) if (this.isColdKey(key)) for (const name of namesOf(this.recordTopics.get(key))) if (!this.warm.has(name)) names.add(name);
      if (!names.size) return;
      await this.thawNames([...names]);
    }
  }
  // The cold, not yet warm topics a request names: {keys: ["kind/id", …]} (topics holding those records),
  // {kind: "decision", review?}, {kind: "thread", path?}, {hidden: true}, or {} (all, for coldTopics only).
  selectTopics(spec, required) {
    ensure(plain(spec) && Object.keys(spec).every((key) => ["keys", "kind", "path", "review", "hidden"].includes(key)), INVALID_REQUEST);
    const { keys, kind, path, review, hidden } = spec, modes = [keys, kind, hidden].filter((value) => value !== undefined).length;
    ensure(modes <= 1 && (modes === 1 || !required) && (kind === undefined || ["decision", "thread"].includes(kind)) && (hidden === undefined || hidden === true)
      && (path === undefined || (kind === "thread" && typeof path === "string")) && (review === undefined || (kind === "decision" && typeof review === "boolean")), INVALID_REQUEST);
    const names = new Set();
    if (keys !== undefined) {
      ensure(Array.isArray(keys) && keys.length > 0 && keys.length <= 1000 && keys.every((key) => typeof key === "string" && key.includes("/")
        && has(FIELDS, splitKey(key)[0]) && validId(...splitKey(key))), INVALID_REQUEST);
      for (const key of keys) for (const name of namesOf(this.recordTopics.get(key))) if (!this.warm.has(name)) names.add(name);
      return [...names];
    }
    for (const [name, info] of this.coldTopicInfo) {
      if (this.warm.has(name)) continue;
      let deleted = 0;
      if (hidden || kind) for (const key of info.records) if (this.purged.has(key)) deleted++;
      // A deletion counts as hidden until restored; a topic whose records are all deleted is no thread or decision.
      if (hidden ? (info.kind === "hidden" && this.receipts.has(info.id)) || deleted > 0
        : kind ? info.kind === kind && deleted < info.records.size && (path === undefined || info.path === path) && (review === undefined || info.review === review)
          : true) names.add(name);
    }
    return [...names];
  }
  // Index facts (never content) of the cold topics a request names, newest first.
  coldTopics(spec = {}) {
    const topics = this.selectTopics(spec, false).map((name) => {
      const info = this.coldTopicInfo.get(name);
      return { kind: info.kind, id: info.id, last: info.last, records: [...info.records].map(splitKey),
        ...(info.kind === "decision" ? { status: info.status, review: info.review } : info.kind === "thread" ? { path: info.path, taskId: info.taskId } : {}) };
    }).sort((a, b) => b.last.localeCompare(a.last) || a.id.localeCompare(b.id));
    return { count: topics.length, topics };
  }
  // Warms the named cold topics for this session; resolves with how many became warm. A missing or invalid body fails
  // the thaw and changes nothing.
  thaw(spec) {
    return this.serialize(async () => {
      this.selectTopics(spec, true);
      await this.load();
      const names = this.selectTopics(spec, true);
      if (!names.length) return 0;
      await this.thawNames(names);
      return names.filter((name) => this.warm.has(name)).length;
    });
  }
  capacity() {
    const { active, hidden, loose, packs } = this.stats, limit = this.limits.activeEvents;
    let coldTopics = 0;
    for (const name of this.coldTopicInfo.keys()) if (!this.warm.has(name)) coldTopics++;
    return { active, limit, hidden, loose, packs, coldTopics, settleDays: settleTimes(active, limit).days,
      warning: active >= limit ? "full" : active >= limit * 0.6 ? "near" : loose > 100000 ? "files" : "" };
  }
  // A decision patch as the team's decision format allows it. Under format 1 a definition change or a nonempty link list
  // is refused, and an empty `links` that changes nothing is left out of the event, so builds that predate format 2
  // keep loading it. A new option never reuses the ID of an option the decision had before, so a ballot for a removed
  // option stays void instead of counting for a different answer.
  decisionPatch(patch, previous) {
    const format = this.teamSettings().decisionFormat, current = previous?.values || {};
    let result = patch;
    if (has(patch, "links") && format < DECISION_FORMAT) {
      ensure(!patch.links.length && !fieldValue("decision", current, "links").length, EDITING_OFF);
      result = { ...patch };
      delete result.links;
    }
    if (!previous) return result;
    // Resolving a conflict with one of its versions (for example two owner devices that ended a vote differently)
    // writes no new definition, so it needs no format 2.
    const versions = (field) => has(previous.conflicts, field) ? previous.conflicts[field].map((entry) => stable(entry.value)) : [stable(fieldValue("decision", current, field))];
    const edits = DEFINITION.filter((field) => has(patch, field) && !versions(field).includes(stable(patch[field])));
    if (edits.length) ensure(format >= DECISION_FORMAT, EDITING_OFF);
    if (edits.includes("options")) {
      const versions = has(previous.conflicts, "options") ? previous.conflicts.options.map((entry) => entry.value) : [current.options || []];
      const kept = new Set(versions.flat().map((item) => item.id)), used = new Set(previous.history.flatMap((event) => Array.isArray(event.patch.options) ? event.patch.options.map((item) => item.id) : []));
      ensure(patch.options.every((item) => kept.has(item.id) || !used.has(item.id)), "A new option needs a new ID: the IDs of removed options cannot be used again.");
    }
    return result;
  }
  // The time of the latest tiebreak flag that could count for a decision ("" when none): one by its tie-breaker, written
  // after `tiebreakSince`. A flag by anyone else never moves the time of the owner's next event.
  latestTiebreakAt(id) {
    const record = this.records.get(`decision/${id}`);
    if (!record) return "";
    const breaker = this.teamSettings().tieBreaker || record.values.owner, since = tiebreakSince(record);
    let latest = "";
    for (const flag of this.flagged.get(`decision/${id}`) || []) if (flag.flag === "tiebreak" && flag.actor === breaker && flag.at > since && flag.at > latest) latest = flag.at;
    return latest;
  }
  // The loaded ballots of a decision, not copied, for the tallies inside the journal.
  decisionBallots(id) {
    const ballots = [];
    for (const record of this.records.values()) if (record.kind === "ballot" && (record.values.decisionId === id || record.id.startsWith(`${id}--`))) ballots.push(record);
    return ballots;
  }
  mutate(kind, id, patch, options = {}) {
    return this.serialize(async () => {
      // An admin's edit of another member's task that changes its permission or editors together with other fields goes
      // out as two events: the other fields in the admin's own name, then permission and editors in the owner's name
      // (writeRecord), so builds that never read admin receipts credit the owner with the policy change alone.
      if (kind === "task" && plain(patch)) {
        await this.prepare(() => refKeys(kind, id, { ...(this.records.get(`${kind}/${id}`)?.values || {}), ...patch }));
        const previous = this.records.get(`${kind}/${id}`), actor = this.actor();
        const policy = previous && !Object.keys(previous.conflicts || {}).length && previous.values.owner !== actor && this.isAdmin(actor)
          ? Object.keys(patch).filter((field) => ["permission", "editors"].includes(field)) : [];
        if (policy.length && policy.length < Object.keys(patch).length) {
          await this.writeRecord(kind, id, Object.fromEntries(Object.entries(patch).filter(([field]) => !policy.includes(field))), options, true);
          return this.writeRecord(kind, id, Object.fromEntries(policy.map((field) => [field, patch[field]])), { ...options, expectedHeads: undefined });
        }
        // The load above is this write's load: nothing ran in between.
        return this.writeRecord(kind, id, patch, options, true);
      }
      return this.writeRecord(kind, id, patch, options);
    });
  }
  // One event of mutate(), inside its serialized action; an admin's write into another member's record also writes its
  // admin receipt. `prepared`: the caller loaded the journal and warmed this write's records just before.
  writeRecord(kind, id, patch, { resolve = false, expectedHeads, beforeWrite, notBefore } = {}, prepared = false) {
    return (async () => {
      if (!prepared) await this.prepare(() => refKeys(kind, id, { ...(this.records.get(`${kind}/${id}`)?.values || {}), ...(plain(patch) ? patch : {}) }));
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      ensure(has(FIELDS, kind) && validId(kind, id), "Invalid record kind or ID.");
      validateFields(kind, patch);
      ensure(!has(patch, "owner") && Object.keys(patch).length > 0, "Supply changed fields only; owner is managed by identity.");
      const previous = this.get(kind, id);
      ensure(!this.purged.has(`${kind}/${id}`), "This item was deleted. Refresh to see the current list.");
      if (kind === "decision") patch = this.decisionPatch(patch, previous);
      ensure(Object.keys(patch).length > 0, "Supply changed fields only; owner is managed by identity.");
      if (kind === "reaction") ensure(Array.isArray(expectedHeads), "Provide expectedHeads for your reaction.");
      if (expectedHeads !== undefined) {
        ensure(Array.isArray(expectedHeads) && stable([...expectedHeads].sort()) === stable(previous?.heads || []), "This record changed during your action. Refresh and review before saving; your draft is not discarded.");
      }
      const conflicts = Object.keys(previous?.conflicts || {});
      ensure(!conflicts.length || (resolve && conflicts.every((field) => has(patch, field))), "Review and explicitly resolve every conflicting field before writing.");
      // An admin's write into another member's record goes out in the owner's name where builds since 0.0.3 accept only
      // the owner: any change of a decision, of a comment (never its words), and a task's permission or editors. Every
      // check here runs with the admin as actor; an admin receipt (below) names the admin for builds that read it.
      // Others' tasks stay open to everyone the task allows, in the writer's own name.
      const foreign = Boolean(previous) && previous.values.owner !== actor, admin = foreign && this.isAdmin(actor);
      const onBehalf = admin && (kind === "task" ? ["permission", "editors"].some((field) => has(patch, field)) : ADMIN_KINDS.includes(kind));
      if (previous && kind !== "task" && !(admin && ADMIN_KINDS.includes(kind))) ensure(previous.values.owner === actor, "You can edit only your own record.");
      if (onBehalf && kind === "comment") ensure(!has(patch, "text"), ADMIN_WORDS);
      if (kind === "member") ensure(id === actor, "You can edit only your own member card.");
      const values = { ...(previous?.values || { owner: actor }), ...clone(patch) };
      validateFields(kind, values, true);
      validateRecord(kind, id, values);
      // An archived decision is read-only, with its ballots and discussion, until its owner restores it.
      ensure(!this.archived(kind, id) && !(["ballot", "comment"].includes(kind) && values.decisionId && this.archived("decision", values.decisionId)), ARCHIVED);
      if (previous) {
        for (const field of frozenFields(kind)) if (has(patch, field)) ensure(stable(patch[field]) === stable(fieldValue(kind, previous.values, field)), `${field} is immutable. Create a new record for a revised definition.`);
        if (kind === "task" && !admin) assertCanEdit({ ...previous, conflicts: resolve ? {} : previous.conflicts }, actor, patch);
      }
      if (kind === "member") {
        const tokens = [values.label, ...(values.aliases || [])].map(value => value.normalize("NFKC").toLowerCase());
        for (const member of this.list("member")) if (member.id !== id) {
          const other = [member.id, member.values.label, ...(member.values.aliases || [])].filter(Boolean).map(value => value.normalize("NFKC").toLowerCase());
          ensure(!tokens.some(value => other.includes(value)), "This alias already belongs to another member.");
        }
      }
      // A runaway active set stops new events, except the patches that let a topic settle (closing a decision, resolving
      // or soft-deleting a comment); deleting and packing free room.
      const settling = Boolean(previous) && (kind === "decision" ? patch.status === "closed" && Object.keys(patch).every((field) => ["status", "outcome", "rationale"].includes(field))
        : kind === "comment" && Object.entries(patch).every(([field, value]) => ["resolved", "deleted"].includes(field) && value === true));
      ensure(this.stats.active < this.limits.activeEvents || settling, ACTIVE_FULL);
      ensure(!previous || previous.history.length < MAX_RECORD_EVENTS, RECORD_FULL);
      ensure(notBefore === undefined || (typeof notBefore === "number" && Number.isFinite(notBefore)) || iso(notBefore), "Invalid write time.");
      // The event's time comes after the newest event it answers, also when this device's clock is behind (and after
      // `notBefore`): a reopening or a definition change after every tie-break of the vote that could count, so those
      // stop counting, and a ballot after the vote's latest change of what it asks, so it is not pre-edit, though never
      // as late as the end of voting (a change stamped that late by a clock ahead leaves the ballot pre-edit, not void).
      const decision = kind === "ballot" ? this.get("decision", values.decisionId) : null, format = this.teamSettings().decisionFormat;
      const ends = (time) => decision && !Object.keys(decision.conflicts).length ? voteDeadline(decision, this.decisionBallots(decision.id), format, time).deadline : undefined;
      let ballotFloor = decision ? definitionChangedAt(decision) : "";
      const deadline = ballotFloor ? ends(Date.now()) : "";
      if (ballotFloor && deadline && Date.parse(ballotFloor) >= Date.parse(deadline) - 1) ballotFloor = Date.parse(deadline) - 2;
      const at = stampAfter(notBefore, kind === "decision" && previous && (patch.status === "open" || DEFINITION.some((field) => has(patch, field))) ? this.latestTiebreakAt(id) : "", ballotFloor);
      if (kind === "ballot") {
        ensure(id === `${values.decisionId}--${actor}`, "You can write only your own ballot.");
        ensure(decision && decision.values.status === "open", "Decision missing or closed.");
        // Under decision format 2 voting can run past the stored deadline (voteDeadline), as of the ballot's time.
        validateBallot(decision, values, actor, at, ends(Date.parse(at)));
      }
      const requireRecord = (type, target) => {
        const record = this.get(type, target);
        const external = type === "task" && this.externalTask(target);
        const linked = record || external;
        ensure(linked && !Object.keys(linked.conflicts || {}).length, `Linked ${type} is missing or conflicted.`);
        return linked;
      };
      if (kind === "task") {
        ensure(!values.blockedBy.includes(id), "A task cannot block itself.");
        for (const target of values.blockedBy) requireRecord("task", target);
        const visited = new Set();
        const checkCycle = (target) => {
          ensure(target !== id, "Task dependencies would form a cycle.");
          if (visited.has(target)) return;
          visited.add(target);
          for (const parent of this.get("task", target)?.values.blockedBy || []) checkCycle(parent);
        };
        values.blockedBy.forEach(checkCycle);
        // A link to a deleted decision is inert; it must not lock the task against further edits.
        if (values.decisionId && !this.purged.has(`decision/${values.decisionId}`)) requireRecord("decision", values.decisionId);
        const parents = new Set([id]); let parent = values.parentId;
        while (parent) {
          ensure(!parents.has(parent), "Subtasks would form a cycle."); parents.add(parent);
          const record = requireRecord("task", parent);
          parent = record.values?.parentId;
        }
      }
      if (kind === "decision" && values.taskId) requireRecord("task", values.taskId);
      const checkComment = () => {
        if (kind !== "comment") return;
        const type = values.decisionId ? "decision" : "task", target = values.decisionId || values.taskId;
        const topic = values.documentId ? this.externalDocument(values, id) : requireRecord(type, target);
        // Admins pass the topic's permission (they may edit every item), also without a permission resolver.
        if (!topic || Object.keys(topic.conflicts || {}).length || !this.isAdmin(actor)) assertCanEdit(topic, actor);
        if (values.documentId) {
          ensure(values.parentId ? values.documentId !== id : values.documentId === id, "A document topic ID must be its root comment ID.");
          if (values.parentId) {
            const root = requireRecord("comment", values.documentId);
            ensure(root.values.documentId === values.documentId && !root.values.parentId, "Document thread root is unavailable.");
          }
        }
        const seen = new Set([id]); let parentId = values.parentId;
        while (parentId) {
          ensure(!seen.has(parentId), "Comment parents would form a cycle."); seen.add(parentId);
          const parent = requireRecord("comment", parentId);
          ensure((parent.values.taskId || "") === (values.taskId || "") && (parent.values.decisionId || "") === (values.decisionId || "") && (parent.values.documentId || "") === (values.documentId || ""), "Reply must belong to the same topic.");
          if (!previous) ensure(!parent.values.resolved, "Reopen the resolved thread before replying.");
          parentId = parent.values.parentId;
        }
      };
      const checkReaction = () => {
        if (kind !== "reaction") return;
        ensure(id === `${values.commentId}--${actor}`, "You can write only your own reaction.");
        const comment = requireRecord("comment", values.commentId);
        ensure(!comment.values.deleted, "Cannot react to a deleted comment.");
        ensure(!comment.values.decisionId || !this.archived("decision", comment.values.decisionId), "This decision is archived. Restore it before changing it, voting or commenting.");
        const topic = comment.values.documentId ? this.externalDocument(comment.values, comment.id)
          : requireRecord(comment.values.decisionId ? "decision" : "task", comment.values.decisionId || comment.values.taskId);
        if (!topic || Object.keys(topic.conflicts || {}).length || !this.isAdmin(actor)) assertCanEdit(topic, actor);
      };
      checkComment(); checkReaction();
      const event = { schema: VERSION, id: newId(), entity: kind, entityId: id, actor: onBehalf ? previous.values.owner : actor, at,
        parents: previous?.heads || [], patch: previous ? clone(patch) : values };
      envelope(event);
      const receipt = onBehalf ? { schema: VERSION, event: event.id, entity: kind, entityId: id, admin: actor, owner: event.actor, at } : null;
      if (receipt) adminReceiptEnvelope(receipt);
      const body = `${JSON.stringify(event, null, 2)}\n`;
      ensure(Buffer.byteLength(body, "utf8") <= MAX_BYTES, "Event is too large.");
      // Validate the proposed history before creating the immutable event.
      project(kind, id, [...(previous?.history || []), event]);
      const path = eventPath(event);
      await this.ensureFolder(parentOf(path));
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      ensure(!await this.adapter.exists(path), "UUID collision: no file was overwritten. Retry the action.");
      ensure(this.actor() === actor, "Identity changed before the journal append.");
      if (previous && kind === "task" && !admin) assertCanEdit({ ...previous, conflicts: resolve ? {} : previous.conflicts }, actor, patch);
      checkComment(); checkReaction();
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before the journal append.");
      checkComment(); checkReaction();
      const unpacked = await this.unpack(touchKeys(kind, id, values));
      // The admin receipt goes first, so no device sees the event without it for long; a failed event write removes it.
      let receiptPath = "";
      if (receipt) {
        receiptPath = recordAt("admin", event.id, at);
        await this.ensureFolder(parentOf(receiptPath));
        assertPhysicalPath(this.adapter.getBasePath?.(), receiptPath);
        ensure(!await this.adapter.exists(receiptPath), "UUID collision: no file was overwritten. Retry the action.");
        await this.adapter.write(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
      }
      try { await this.adapter.write(path, body); }
      catch (error) {
        if (receiptPath) { try { await this.adapter.remove(receiptPath); } catch { /* An orphan receipt names no loaded event and counts for nothing. */ } }
        throw error;
      }
      // The load that validated this write is seconds old at most: the new event joins it without a second listing,
      // unless packed events went back to loose files, which only a listing finds.
      let info;
      try { info = this.adapter.stat ? await this.adapter.stat(path) || undefined : undefined; } catch { info = undefined; }
      const joins = !unpacked && this.listed && this.lastLoose?.generation === this.generations.loose && !this.looseFiles.has(path);
      await this.load(joins ? { path, event: JSON.parse(body), info, receipt } : null);
      return this.get(kind, id);
    })();
  }
  // Records removed together with `kind/id`: a comment takes its replies (a document root its whole thread) and
  // their reactions; a decision takes its ballots and its discussion. Keys are "entity/entityId".
  purgeTargets(kind, id) {
    const keys = new Set([`${kind}/${id}`]), comments = this.list("comment");
    const thread = (rootId) => {
      const queue = [rootId];
      while (queue.length) {
        const current = queue.shift(); keys.add(`comment/${current}`);
        for (const child of comments) if (child.values.parentId === current && !keys.has(`comment/${child.id}`)) queue.push(child.id);
      }
    };
    if (kind === "comment") {
      if (this.get("comment", id)?.values.documentId === id) for (const comment of comments) if (comment.values.documentId === id) keys.add(`comment/${comment.id}`);
      thread(id);
    }
    if (kind === "decision") {
      for (const ballot of this.list("ballot")) if (ballot.values.decisionId === id || ballot.id.startsWith(`${id}--`)) keys.add(`ballot/${ballot.id}`);
      for (const comment of comments) if (comment.values.decisionId === id) thread(comment.id);
    }
    for (const reaction of this.list("reaction")) if (keys.has(`comment/${reaction.values.commentId}`)) keys.add(`reaction/${reaction.id}`);
    return [...keys];
  }
  // Creates a store folder and its parents (layout 1: Agent, Agent/collaboration, the folder).
  async ensureFolder(root) {
    const parts = root.split("/");
    for (const folder of parts.map((_, index) => parts.slice(0, index + 1).join("/"))) {
      if (!await this.adapter.exists(folder)) {
        try { await this.adapter.mkdir(folder); }
        catch (error) { if (!await this.adapter.exists(folder)) throw error; }
      }
    }
  }
  archived(kind, id) { return this.records.get(`${kind}/${id}`)?.archived || null; }
  // The receipt that hides `kind/id` ({ receipt, actor, at }), or null; for "deleted" placeholders and undo.
  hidden(kind, id) {
    const receipt = this.receipts.get(this.hiddenBy.get(`${kind}/${id}`));
    return receipt ? { receipt: receipt.id, actor: receipt.actor, at: receipt.at } : null;
  }
  // Deletion receipts, newest first. Each hidden record carries a short label from its kept events; `available` is true
  // while those events are loaded or packed (a label needs them loaded), and `restorable` is false when they are gone
  // (receipts written before hiding replaced removal).
  receiptList() {
    return [...this.receipts.values()].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id)).map((receipt) => {
      const entities = receipt.entities.map(([kind, id]) => {
        const values = this.hiddenRecords.get(`${kind}/${id}`)?.values;
        const label = String(values?.title || values?.text || "").replace(/\s+/g, " ").trim().slice(0, 80);
        return { kind, id, available: Boolean(values) || this.isColdKey(`${kind}/${id}`), ...(label ? { label } : {}) };
      });
      return { id: receipt.id, actor: receipt.actor, at: receipt.at, entities, restorable: entities.some((entity) => entity.available) };
    });
  }
  // Writes packed-only events of these records back as loose files, byte-equal to what mutate wrote; existing files stay.
  async writeBack(keys) {
    const base = this.adapter.getBasePath?.();
    let written = 0;
    for (const key of keys) for (const event of causalOrder(this.groups.get(key) || [])) {
      if (this.loose.has(event.id)) continue;
      const path = eventPath(event), body = `${JSON.stringify(event, null, 2)}\n`;
      assertPhysicalPath(base, path);
      if (await this.adapter.exists(path)) continue;
      ensure(Buffer.byteLength(body, "utf8") <= MAX_BYTES, "Event is too large.");
      await this.ensureFolder(parentOf(path));
      await this.adapter.write(path, body);
      written++;
    }
    return written;
  }
  // Before a write touches a packed record, or one under a packed topic, every packed event of that topic goes back to
  // a loose file (byte-equal, as restore writes them): an active topic is fully loose for every build, and it settles and
  // leaves again by the normal rules. The records' topics must be warm (prepare). Returns the files written.
  async unpack(keys) {
    const records = new Set();
    for (const key of keys) for (const name of namesOf(this.recordTopics.get(key))) for (const record of this.coldTopicInfo.get(name)?.records || []) records.add(record);
    return records.size ? this.writeBack([...records]) : 0;
  }
  // Removes the actor's own deletion receipt, so its records return from their kept events (a record also named by
  // another receipt stays hidden). The packed topics of the named records are first written back as loose files, so
  // every device and build sees them; a crash before the receipt goes leaves hidden duplicates, never a gap. Returns
  // the keys visible again.
  restore(receiptId, { beforeWrite } = {}) {
    return this.serialize(async () => {
      const named = () => (this.receipts.get(receiptId)?.entities || []).map(([kind, id]) => `${kind}/${id}`);
      await this.prepare(named);
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      const receipt = this.receipts.get(receiptId);
      ensure(receipt, "This deletion no longer exists. Refresh to see the current list.");
      // Admins may undo anyone's deletion: receipts are separate files whose readers never check who wrote them.
      ensure(receipt.actor === actor || this.isAdmin(actor), "Only the member who deleted these items can restore them.");
      ensure(receipt.entities.some(([kind, id]) => this.hiddenRecords.has(`${kind}/${id}`) || this.isColdKey(`${kind}/${id}`)), "These items' events are no longer in the vault. Restore them from Git history.");
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before the restore.");
      const path = `${PURGED_OF()}/${receipt.id}.json`;
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      ensure(await this.adapter.exists(path), "This deletion no longer exists. Refresh to see the current list.");
      await this.unpack(named());
      await this.adapter.remove(path);
      await this.load();
      return receipt.entities.map(([kind, id]) => `${kind}/${id}`).filter((key) => this.records.has(key));
    });
  }
  // Archives the actor's own decision with a content-free flag: it stays readable with its ballots and discussion,
  // refuses every change, and is listed apart. `unarchive` removes the flag.
  archive(kind, id, { expectedHeads, beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys(kind, id, this.records.get(`${kind}/${id}`)?.values));
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      ensure(FLAGGABLE.archived.includes(kind) && validId(kind, id), "Only decisions can be archived.");
      const record = this.get(kind, id);
      ensure(record, "This item no longer exists. Refresh to see the current list.");
      // Admins archive others' decisions too: flags are separate files whose readers never check who wrote them.
      ensure(record.values.owner === actor || this.isAdmin(actor), "You can archive only your own decisions.");
      ensure(!record.archived, "This decision is already archived.");
      ensure(Array.isArray(expectedHeads) && stable([...expectedHeads].sort()) === stable(record.heads), "This item changed during your action. Review it before archiving.");
      const flag = { schema: VERSION, id: newId(), actor, at: new Date().toISOString(), flag: "archived", entities: [[kind, id]] };
      flagEnvelope(flag);
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before archiving.");
      await this.ensureFolder(FLAGS_OF());
      const path = `${FLAGS_OF()}/${flag.id}.json`;
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      ensure(!await this.adapter.exists(path), "UUID collision: no file was overwritten. Retry the action.");
      await this.adapter.write(path, `${JSON.stringify(flag, null, 2)}\n`);
      await this.load();
      return this.get(kind, id);
    });
  }
  unarchive(kind, id, { beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys(kind, id, this.records.get(`${kind}/${id}`)?.values));
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      const record = this.get(kind, id);
      ensure(record?.archived, "This decision is not archived. Refresh to see the current list.");
      ensure(record.values.owner === actor || this.isAdmin(actor), "You can restore only your own decisions.");
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before restoring.");
      for (const flag of this.flagged.get(`${kind}/${id}`) || []) {
        if (flag.flag !== "archived") continue;
        const path = `${FLAGS_OF()}/${flag.id}.json`;
        assertPhysicalPath(this.adapter.getBasePath?.(), path);
        if (await this.adapter.exists(path)) await this.adapter.remove(path);
      }
      await this.load();
      return this.get(kind, id);
    });
  }
  // The tie-breaker's choice for a single-choice vote tied when voting ended (decision format 2): a content-free flag
  // naming the decision and one of the tied options, since only the owner writes the decision itself. Every device then
  // computes the outcome from it (`record.tiebreak`, decisionState); nothing else is written. A recorded one that no
  // longer counts (its choice is no longer tied, or the vote opened again or changed after it) leaves room for a new one.
  // Its time follows the end of voting, the vote's last opening and definition change and every earlier tie-break that
  // could count, also when this device's clock is behind.
  tiebreak(id, choice, { beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys("decision", id, this.records.get(`decision/${id}`)?.values));
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      ensure(isUuid(id) && typeof choice === "string" && OPTION_ID.test(choice), "Invalid tie-break.");
      const team = this.teamSettings();
      ensure(team.decisionFormat >= DECISION_FORMAT, EDITING_OFF);
      const record = this.get("decision", id);
      ensure(record, "This item no longer exists. Refresh to see the current list.");
      ensure(!record.archived, ARCHIVED);
      ensure(!Object.keys(record.conflicts).length, "Decision has unresolved conflicts.");
      ensure(actor === (team.tieBreaker || record.values.owner), "Only the tie-breaker can break this tie.");
      const state = decisionState(record, this.decisionBallots(id), { team });
      ensure(state.phase !== "closed", "Its owner has already ended this vote.");
      ensure(state.phase === "ended", "Voting has not ended yet, so there is no tie to break.");
      ensure(state.result.kind === "single" && (state.result.tied || []).includes(choice), "Only a tied single-choice vote can be broken, with one of its tied options.");
      ensure(state.waiting === "tiebreak", "This tie is already broken.");
      const flag = { schema: VERSION, id: newId(), actor, at: stampAfter(tiebreakSince(record), this.latestTiebreakAt(id), Date.parse(state.deadline) - 1), flag: "tiebreak", entities: [["decision", id]], choice };
      flagEnvelope(flag);
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before the tie-break.");
      await this.ensureFolder(FLAGS_OF());
      const path = `${FLAGS_OF()}/${flag.id}.json`;
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      ensure(!await this.adapter.exists(path), "UUID collision: no file was overwritten. Retry the action.");
      await this.adapter.write(path, `${JSON.stringify(flag, null, 2)}\n`);
      await this.load();
      return this.get("decision", id);
    });
  }
  // Deletion of the actor's own comment or decision from every view: a content-free receipt hides the records; their
  // events stay in `events/` (or a pack) and Git, so `restore(receiptId)` brings them back. Returns the hidden keys.
  purge(kind, id, { expectedHeads, beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys(kind, id, this.records.get(`${kind}/${id}`)?.values));
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      ensure(PURGEABLE.includes(kind) && validId(kind, id), "Only comments and decisions can be deleted.");
      const record = this.get(kind, id);
      ensure(record, "This item no longer exists. Refresh to see the current list.");
      // Admins may delete others' comments and decisions: no build checks who wrote a deletion receipt (verified back
      // to 0.0.3), so the receipt names the admin.
      ensure(record.values.owner === actor || this.isAdmin(actor), "You can delete only your own comments and decisions.");
      ensure(Array.isArray(expectedHeads) && stable([...expectedHeads].sort()) === stable(record.heads), "This item changed during your action. Review it before deleting.");
      const keys = this.purgeTargets(kind, id);
      const receipt = { schema: VERSION, id: newId(), actor, at: new Date().toISOString(), entities: keys.map((key) => [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)]) };
      receiptEnvelope(receipt);
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before the deletion.");
      await this.unpack(keys);
      await this.ensureFolder(PURGED_OF());
      const receiptPath = `${PURGED_OF()}/${receipt.id}.json`;
      assertPhysicalPath(this.adapter.getBasePath?.(), receiptPath);
      ensure(!await this.adapter.exists(receiptPath), "UUID collision: no file was overwritten. Retry the action.");
      await this.adapter.write(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
      await this.load();
      return keys;
    });
  }
  // Topics of the loaded records: "decision:<id>" (the decision, its ballots, its comments and their reactions),
  // "thread:<root>" (a root comment outside decisions with its document topic or its replies, and their reactions)
  // and "hidden:<receipt>" (the records that receipt hides). Members, views, tasks and orphans belong to none.
  topicMap() {
    const topics = new Map(), topicOf = new Map(), children = new Map(), comments = [];
    const add = (name, key) => {
      if (!topics.has(name)) topics.set(name, { kind: name.slice(0, name.indexOf(":")), id: name.slice(name.indexOf(":") + 1), keys: [] });
      topics.get(name).keys.push(key);
      topicOf.set(key, name);
    };
    for (const [key, record] of this.records) {
      if (record.kind === "decision") add(`decision:${record.id}`, key);
      if (record.kind !== "comment") continue;
      comments.push(record);
      const parent = record.values.parentId;
      if (parent) { if (!children.has(parent)) children.set(parent, []); children.get(parent).push(record); }
    }
    for (const [key, record] of this.records) {
      if (record.kind !== "ballot") continue;
      const decision = record.values.decisionId || record.id.slice(0, 36);
      if (topics.has(`decision:${decision}`)) add(`decision:${decision}`, key);
    }
    for (const record of comments) {
      const { decisionId, documentId, parentId, taskId } = record.values, key = `comment/${record.id}`;
      if (decisionId) { if (topics.has(`decision:${decisionId}`)) add(`decision:${decisionId}`, key); }
      else if (documentId) {
        const root = this.records.get(`comment/${documentId}`);
        if (root && root.values.documentId === root.id && !root.values.parentId) add(`thread:${documentId}`, key);
      } else if (!parentId && taskId) {
        // A task thread: the root and every reply below it.
        const queue = [record];
        while (queue.length) {
          const current = queue.shift();
          add(`thread:${record.id}`, `comment/${current.id}`);
          for (const child of children.get(current.id) || []) if (!topicOf.has(`comment/${child.id}`) && !child.values.decisionId && !child.values.documentId) queue.push(child);
        }
      }
    }
    for (const [key, record] of this.records) {
      const name = record.kind === "reaction" && topicOf.get(`comment/${record.values.commentId}`);
      if (name) add(name, key);
    }
    // Hidden records belong only to the receipt that hides them.
    for (const key of this.hiddenRecords.keys()) {
      const name = `hidden:${this.hiddenBy.get(key)}`;
      if (!topics.has(name)) topics.set(name, { kind: "hidden", id: this.hiddenBy.get(key), keys: [] });
      topics.get(name).keys.push(key);
    }
    return topics;
  }
  // Loaded topics that may leave the loose files now, with their pack entry: a settled decision (a draft, one its owner
  // ended, or one whose voting ended with a result or with counts, by decisionState), a thread whose root is resolved or
  // soft-deleted (both without conflicts and untouched for the settle time) and a deletion older than its settle time that
  // hides no unsettled decision. A decision whose voting ended by its deadline settles then (or when the tie-break that
  // decided it was written), unless its last event is later. A topic with an event under the legacy root never qualifies.
  settledTopics(now, settle) {
    const result = [], team = this.teamSettings();
    for (const [name, topic] of this.topicMap()) {
      const records = topic.keys.map((key) => this.records.get(key) || this.hiddenRecords.get(key)), events = records.flatMap((record) => record.history);
      if (events.some((event) => this.legacyIds.has(event.id))) continue;
      const last = events.reduce((latest, event) => event.at > latest ? event.at : latest, "");
      // When a decision of the topic settled: "" for a draft or a closed vote (its last event counts), null while it is
      // still voting or waits for someone.
      const settled = (decision) => {
        const state = decisionState(decision, records.filter((record) => record.kind === "ballot"), { team, now });
        if (state.phase === "draft" || state.phase === "closed") return "";
        if (state.phase !== "ended" || state.waiting) return null;
        return state.decidedBy === "tiebreak" && decision.tiebreak.at > state.deadline ? decision.tiebreak.at : state.deadline;
      };
      let owner, since = last, threshold = settle.topics, entry;
      if (topic.kind === "hidden") {
        const receipt = this.receipts.get(topic.id);
        if (!receipt || records.some((record) => record.kind === "decision" && settled(record) === null)) continue;
        owner = receipt.actor; since = receipt.at; threshold = settle.hidden;
        entry = { kind: "hidden", id: topic.id, last, records: [] };
      } else {
        if (records.some((record) => Object.keys(record.conflicts).length)) continue;
        const head = this.records.get(`${topic.kind === "decision" ? "decision" : "comment"}/${topic.id}`).values;
        // A task's threads never leave the loose files: every device projects them into member task documents.
        if (topic.kind === "thread" && head.taskId) continue;
        const ended = topic.kind === "decision" ? settled(this.records.get(`decision/${topic.id}`)) : "";
        if (topic.kind === "decision" ? ended === null : head.resolved !== true && head.deleted !== true) continue;
        if (ended > since) since = ended;
        owner = head.owner;
        entry = topic.kind === "decision" ? { kind: "decision", id: topic.id, last, records: [], status: head.status, ...(isReviewDecision(head) ? { review: true } : {}) }
          : { kind: "thread", id: topic.id, last, records: [], path: head.documentId ? head.anchor?.path || "" : "", taskId: head.taskId || "" };
      }
      if (!last || Date.parse(since) > now - threshold) continue;
      result.push({ name, keys: topic.keys, owner, since, threshold, entry, events });
    }
    return result;
  }
  // The retirement plan, or null when it is not worth writing yet: the owner retires a topic, or anyone once the owner
  // has written nothing for the settle time; a pass writes once eligible topics hold 100 loose events or one of them is
  // 30 days past its threshold. An event that a pack already holds under this same topic only leaves the loose files;
  // one held only under another topic (a restored deletion) goes into a new pack, so its topic can be found again.
  retirement(now, settle, actor) {
    const latest = new Map();
    for (const event of this.loaded.values()) if ((latest.get(event.actor) || "") < event.at) latest.set(event.actor, event.at);
    const topics = this.settledTopics(now, settle)
      .filter((topic) => topic.owner === actor || !latest.has(topic.owner) || Date.parse(latest.get(topic.owner)) <= now - settle.topics)
      .map((topic) => ({ ...topic, loose: topic.events.filter((event) => this.rootPaths.has(event.id)).sort(byId) }))
      .filter((topic) => topic.loose.length)
      .sort((a, b) => a.since.localeCompare(b.since) || a.name.localeCompare(b.name));
    const count = topics.reduce((sum, topic) => sum + topic.loose.length, 0);
    if (!topics.length || (count < 100 && !topics.some((topic) => Date.parse(topic.since) <= now - topic.threshold - 30 * DAY))) return null;
    const packed = [], fresh = [];
    for (const topic of topics) {
      const own = new Map();
      for (const event of topic.loose) {
        const copy = this.packedEvents.get(event.id);
        if (copy && namesOf(this.packedTopics.get(event.id)).includes(topic.name)) {
          ensure(stable(copy) === stable(event), "Event copies disagree; preserve both and review.");
          packed.push(copy);
          continue;
        }
        if (!own.has(keyOf(event))) own.set(keyOf(event), []);
        own.get(keyOf(event)).push(event);
      }
      if (own.size) fresh.push({ ...topic, own });
    }
    // The packs that already hold the removal-only events, for the Git-ignore check.
    const holders = new Set(topics.filter((topic) => this.coldTopicInfo.has(topic.name)).flatMap((topic) => [...this.coldTopicInfo.get(topic.name).packs]));
    return { topics: topics.length, packed, holders, packs: this.planPacks(fresh) };
  }
  // Groups new events into bodies within the bounds, whole topics in order; a record stays in one body unless it alone
  // is larger than one.
  planPacks(topics) {
    const packs = [], size = (value) => Buffer.byteLength(JSON.stringify(value), "utf8") + 1;
    const BODY = MAX_PACK_BYTES - 4096, INDEX = MAX_INDEX_BYTES - 4096;
    let pack = null;
    const open = () => { pack = { entries: new Map(), listed: new Set(), events: [], topicBytes: 0, eventBytes: 0 }; packs.push(pack); };
    const room = (count, events, topics) => Boolean(pack) && pack.events.length + count <= MAX_PACK_EVENTS
      && pack.topicBytes + topics + pack.eventBytes + events <= BODY && pack.topicBytes + topics <= INDEX;
    for (const topic of topics) {
      const base = size(topic.entry);
      for (const [key, events] of topic.own) {
        const pair = splitKey(key), bytes = events.map(size);
        const cost = () => (pack?.listed.has(key) ? 0 : size(pair)) + (pack?.entries.has(topic.name) ? 0 : base);
        if (!room(events.length, bytes.reduce((sum, value) => sum + value, 0), cost())) open();
        let start = 0;
        while (start < events.length) {
          let end = start, used = 0;
          while (end < events.length && room(end - start + 1, used + bytes[end], cost())) used += bytes[end++];
          if (end === start) { ensure(pack.events.length, "History pack is too large."); open(); continue; }
          if (!pack.entries.has(topic.name)) { pack.entries.set(topic.name, { ...topic.entry, records: [] }); pack.topicBytes += base; }
          if (!pack.listed.has(key)) { pack.entries.get(topic.name).records.push(pair); pack.listed.add(key); pack.topicBytes += size(pair); }
          pack.events.push(...events.slice(start, end));
          pack.eventBytes += used;
          start = end;
        }
      }
    }
    return packs.map((item) => ({ topics: [...item.entries.values()], events: item.events.sort(byId) }));
  }
  // Writes one pack: both texts validated in memory, written under temporary names and renamed body first (a partly
  // written file is never a pack), then read back and compared. Loose files go only after every pack of the pass.
  async writePack({ topics, events }, actor) {
    const id = newId(), at = new Date().toISOString(), base = this.adapter.getBasePath?.();
    const bodyText = `${JSON.stringify({ schema: VERSION, id, actor, at, topics, events })}\n`;
    const indexText = `${JSON.stringify({ schema: VERSION, id, actor, at, topics, count: events.length, bytes: textBytes(bodyText) })}\n`;
    ensure(textBytes(bodyText) <= MAX_PACK_BYTES && textBytes(indexText) <= MAX_INDEX_BYTES, "History pack is too large.");
    packBody(JSON.parse(bodyText), bodyText, `${id}.json`, packIndex(JSON.parse(indexText), `${id}.index.json`));
    await this.ensureFolder(PACKS_OF());
    const bodyPath = `${PACKS_OF()}/${id}.json`, indexPath = `${PACKS_OF()}/${id}.index.json`;
    for (const path of [bodyPath, indexPath, `${bodyPath}.tmp`, `${indexPath}.tmp`]) {
      assertPhysicalPath(base, path);
      ensure(!await this.adapter.exists(path), "UUID collision: no file was overwritten. Retry the action.");
    }
    ensure(this.actor() === actor, "Identity changed before the journal append.");
    if (typeof this.adapter.rename === "function") {
      await this.adapter.write(`${bodyPath}.tmp`, bodyText);
      await this.adapter.write(`${indexPath}.tmp`, indexText);
      await this.adapter.rename(`${bodyPath}.tmp`, bodyPath);
      await this.adapter.rename(`${indexPath}.tmp`, indexPath);
    } else {
      await this.adapter.write(bodyPath, bodyText);
      await this.adapter.write(indexPath, indexText);
    }
    const bodyBack = await this.adapter.read(bodyPath), indexBack = await this.adapter.read(indexPath);
    const body = packBody(JSON.parse(bodyBack), bodyBack, `${id}.json`, packIndex(JSON.parse(indexBack), `${id}.index.json`));
    ensure(body.events.length === events.length && body.events.every((event, index) => stable(event) === stable(events[index])), "The written history pack differs from its events; nothing was removed.");
    return { id, events: body.events, files: [bodyPath, indexPath] };
  }
  // Pack files that an interrupted pass left under temporary names, older than a day.
  async removeTemporary(now) {
    if (!await this.adapter.exists(PACKS_OF())) return 0;
    const base = this.adapter.getBasePath?.();
    let removed = 0;
    for (const path of (await this.adapter.list(PACKS_OF())).files) {
      if (!/^[0-9a-f-]{36}(?:\.index)?\.json\.tmp$/.test(path.slice(PACKS_OF().length + 1))) continue;
      const info = await this.statOf(path);
      if (!info || !(now - info.mtime > DAY)) continue;
      assertPhysicalPath(base, path);
      await this.adapter.remove(path);
      removed++;
    }
    return removed;
  }
  // A topic with new activity is active again and goes back to loose files whole, as a write to a packed topic would:
  // when a record's loose events lack their creation or a parent (an edit by a device that had not synced a
  // retirement), or when the topic has a loose event that no pack holds (a new reply, ballot or reaction from such a
  // device) while some of its events are packed only. Builds without packs then load it whole: never a reply without
  // its root. Hidden topics need no heal (every build hides their records), and a record outside the topic never
  // triggers it, so a pass never writes back what it then packs again.
  async heal() {
    const keys = new Set();
    for (const key of this.records.keys()) {
      const events = this.groups.get(key) || [], loose = events.filter((event) => this.loose.has(event.id));
      if (!loose.length || loose.length === events.length) continue;
      const ids = new Set(loose.map((event) => event.id));
      if (!loose.some((event) => !event.parents.length) || loose.some((event) => event.parents.some((parent) => !ids.has(parent)))) keys.add(key);
    }
    for (const topic of this.topicMap().values()) {
      if (topic.kind === "hidden") continue;
      let fresh = false, packedOnly = false;
      for (const key of topic.keys) for (const event of this.groups.get(key) || []) {
        if (!this.loose.has(event.id)) packedOnly = true;
        else if (!this.packedEvents.has(event.id)) fresh = true;
      }
      if (fresh && packedOnly) for (const key of topic.keys) keys.add(key);
    }
    const written = keys.size ? await this.unpack([...keys]) : 0;
    if (written) await this.load();
    return written;
  }
  // Removes loose copies of packed events, each read and compared first; descendants go before their parents. A copy
  // another device already removed is skipped; a differing copy stops the pass.
  async removeLoose(events, summary) {
    const base = this.adapter.getBasePath?.();
    for (const event of retireOrder(events)) {
      const path = this.rootPaths.get(event.id) || eventPath(event);
      assertPhysicalPath(base, path);
      if (!await this.adapter.exists(path)) continue;
      ensure(stable(JSON.parse(await this.adapter.read(path))) === stable(event), "Event copies disagree; preserve both and review.");
      await this.adapter.remove(path);
      summary.removed++;
    }
  }
  // A hidden topic packed before someone removed its receipt (a build without storage tiers restores without writing
  // events back): its records come back as loose files unless a pack already lists them under a live topic. Settled
  // ones are packed again under their own topic by the same pass, so the repair never repeats.
  async repair() {
    const restored = [...this.coldTopicInfo].filter(([, info]) => info.kind === "hidden" && !this.receipts.has(info.id));
    if (!restored.length) return 0;
    // Decided from the indexes first: only records that no live topic lists need writing back, and only their topics
    // (with the topics sharing their records) are warmed.
    const gone = new Set(restored.map(([name]) => name)), keys = new Set();
    for (const [, info] of restored) for (const key of info.records) {
      if (!this.purged.has(key) && !namesOf(this.recordTopics.get(key)).some((name) => !gone.has(name))) keys.add(key);
    }
    if (!keys.size) return 0;
    const cold = [...new Set([...keys].flatMap((key) => namesOf(this.recordTopics.get(key))))].filter((name) => !this.warm.has(name));
    if (cold.length) { try { await this.thawNames(cold); } catch { return 0; } }
    const written = await this.writeBack([...keys]);
    if (written) await this.load();
    return written;
  }
  // Moves settled topics from loose files into history packs (serialized). Runs only after a load without diagnostics
  // and with a valid actor; returns {packs, topics, events, removed, repaired, healed, temporary, reason?}.
  compact({ now = Date.now() } = {}) {
    return this.serialize(async () => {
      const summary = { packs: [], topics: 0, events: 0, removed: 0, repaired: 0, healed: 0, temporary: 0 };
      try { await this.load(); } catch { return { ...summary, reason: "diagnostics" }; }
      const actor = this.actor();
      if (!validLogin(actor)) return { ...summary, reason: "identity" };
      if (typeof this.adapter.remove !== "function") return { ...summary, reason: "unsupported" };
      try {
        const settle = settleTimes(this.stats.active, this.limits.activeEvents);
        summary.temporary = await this.removeTemporary(now);
        summary.healed = await this.heal();
        summary.repaired = await this.repair();
        const plan = this.retirement(now, settle, actor);
        if (!plan) return summary.repaired || summary.healed || summary.temporary ? summary : { ...summary, reason: "not-ready" };
        // Every pack of the pass is written and verified before anything is removed; on any failure the pass stops:
        // duplicates are fine, gaps are not.
        const written = [];
        for (const pack of plan.packs) written.push(await this.writePack(pack, actor));
        for (const pack of written) { summary.packs.push(pack.id); summary.events += pack.events.length; }
        // Removing loose files only makes sense when Git shares the packs.
        const files = [...written.flatMap((pack) => pack.files), ...[...plan.holders].flatMap((id) => [`${PACKS_OF()}/${id}.json`, `${PACKS_OF()}/${id}.index.json`])];
        let ignored = false;
        try { ignored = (await this.checkIgnore(files)) === true; } catch { ignored = false; }
        this.passNotes = ignored ? [{ path: `${PACKS_OF()}/`, message: PACKS_IGNORED() }] : [];
        if (ignored) return { ...summary, reason: "ignored" };
        await this.removeLoose([...written.flatMap((pack) => pack.events), ...plan.packed], summary);
        summary.topics = plan.topics;
        return summary;
      } finally {
        try { await this.load(); } catch { /* Diagnostics stay visible to the next refresh. */ }
      }
    });
  }
}

module.exports = { Journal, newId, validLogin, loginFromEmail, readIdentity, safeNotePath, parseDecisionBlock, tallyDecision, definitionChangedAt,
  STATUSES, PRIORITIES, project, validateFields, receiptEnvelope, flagEnvelope, adminReceiptEnvelope, LEGACY_ROOT, PURGEABLE, FLAGGABLE,
  MAX_ACTIVE_EVENTS, gitIgnores, DEFINITION, RECHECK_FIELDS, LINK_RELATIONS, DECISION_FORMAT, TEAM_DEFAULTS, validateTeam, validateDevice,
  tiebreakSince, latestWith, stampAfter, decisionState, voteDeadline, TALLY_FIELDS, EXTENSION_DAYS, MAX_EXTENSIONS, VOTE_GRACE_MS, eventPath };
// The store paths by the active layout, read at access time; `const { ROOT } = require(...)` keeps the value it read, so
// code that runs after a plugin loaded calls the functions or reads these properties when it needs them.
for (const [name, get] of Object.entries({ ROOT: ROOT_OF, PURGED_ROOT: PURGED_OF, FLAGS_ROOT: FLAGS_OF, PACKS_ROOT: PACKS_OF, TEAM_PATH: TEAM_OF, DEVICES_ROOT: DEVICES_OF, ADMIN_ROOT: ADMIN_OF })) {
  Object.defineProperty(module.exports, name, { get, enumerable: true });
}
