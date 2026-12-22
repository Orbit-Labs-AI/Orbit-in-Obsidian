"use strict";

const { validLogin } = require("../runtime/login");
const { safePath, safeNotePath } = require("../storage/vault-paths");
const { place, recordAt, monthFolder } = require("./store-layout");
const { PERMISSIONS, assertCanEdit, canEdit } = require("./permissions");
const { validateAnchor } = require("./comment-anchor");
const { OPTIONS: REVIEW_OPTIONS } = require("./review-options");
let _docAst = null;
const compareIsoTime = (a, b) => (_docAst ||= require("../markdown/doc-ast")).compareIsoTime(a, b);
const agentIdentity = () => require("./agent-identity");
const commentRecords = () => require("./comment-records");

const ROOT_OF = () => place("events");
const LEGACY_ROOT = ".orbit-collab/events";
const PURGED_OF = () => place("purged");
const PURGEABLE = ["comment", "decision"];
const FLAGS_OF = () => place("flags");
const FLAGGABLE = Object.freeze({ archived: ["decision"], tiebreak: ["decision"] });
const TEAM_OF = () => place("team");
const DEVICES_OF = () => place("devices");
const ADMIN_OF = () => place("admin");
const PACKS_OF = () => place("packs");
const DECISION_FORMAT = 2, VERSION = 1, DAY = 86400000;
const EDITING_OFF = "Decision editing is not switched on for this team yet.";
const TIEBREAK_IGNORED = "A tie-break record from someone other than the tie-breaker was ignored.";
const ARCHIVED = "This decision is archived. Restore it before changing it, voting or commenting.";
const ACCOUNT_CHANGED = "Your account changed before this was saved, so nothing was changed. Check the account in Orbit Identity and try again.";
const ADMIN_WORDS = "Admins can change others' comments but never their words.";
const ADMIN_RECEIPT_SKIPPED = "An admin receipt was skipped; the change it names shows its owner as author.";
const PACK_MISSING = "A history pack is missing or unreadable; finish Git sync before writing.";
const INVALID_PACK = "Invalid history pack.", INVALID_REQUEST = "Invalid request for older history.";
const ACTIVE_FULL = "The shared log has reached 50,000 active entries. Resolve finished threads, close old decisions, or delete what you no longer need; "
  + "Orbit then moves settled history into packs. If this keeps happening, look for a tool writing in a loop.";
const RECORD_FULL = "This item has reached 1,000 changes and is now read-only. Copy it into a new item to continue.";
const RECORD_LEFT_OUT = "An item has more than 5,000 changes and was left out; its files stay in the vault for review.";
const PACK_SKIPPED = "A history pack file could not be read and was skipped; it stays in the vault for review.";
const PACKS_IGNORED = () => "Git ignores the journal's pack folder, so packing stopped before removing anything. Remove the ignore rule so packs reach the team.";
const eventPath = ev => recordAt("events", ev.id, ev.at);
const parentOf = p => p.slice(0, p.lastIndexOf("/"));

const RECORD_TITLE_MAX_CHARS = 300;
const DECISION_OPTIONS_MAX = 20;
const OPTION_LABEL_MAX_CHARS = 200;
const MAX_ACTIVE_EVENTS = 50000;
const MAX_RECEIPT_ENTITIES = 10000;
const MAX_RECORD_EVENTS = 1000;
const MAX_SAFE_EVENTS = 5000;
const MAX_BYTES = 65536;
const MAX_PACK_EVENTS = 4000;
const MAX_PACK_BYTES = 4 * 1048576;
const MAX_INDEX_BYTES = 512 * 1024;
const EXTENSION_DAYS = 3;
const MAX_EXTENSIONS = 3;
const VOTE_GRACE_MS = 120000;
const MAX_LINKS = 50;
const READ_BATCH = 32;
const CACHE_SCHEMA = 1;
const CACHE_WRITE_MS = 5000;
const VERIFY_MS = 15000;
const VERIFY_SAMPLE_FILES = 8;
const VERIFY_SAMPLE_EVERY = 8;
const NONE = Object.freeze([]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const OPTION_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const BUILD = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;
const STATUSES = Object.freeze(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
const PRIORITIES = Object.freeze(["none", "low", "medium", "high", "urgent"]);
const LINK_RELATIONS = Object.freeze({ task: ["link"], page: ["link"], decision: ["supersedes", "follows", "related"] });
const ADMIN_KINDS = Object.freeze(["comment", "decision", "task"]);
const DEFINITION = Object.freeze(["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt"]);
const RECHECK_FIELDS = Object.freeze(["title", "options", "mode", "allowOther"]);
const TALLY_FIELDS = Object.freeze(["options", "mode", "allowOther", "eligible", "quorum", "closesAt"]);
const TEAM_KEYS = Object.freeze(["schema", "tieBreaker", "decisionFormat", "decisionFormatBy", "decisionFormatAt", "changedBy", "changedAt"]);
const TEAM_DEFAULTS = Object.freeze({ tieBreaker: "", decisionFormat: 1, decisionFormatBy: "", decisionFormatAt: "", changedBy: "", changedAt: "" });
const REVIEW_OPTION_IDS = REVIEW_OPTIONS.map(o => o.id).join(",");
const REVIEW_TRANSITION_FIELDS = Object.freeze(["status", "outcome"]);
const REVIEW_CLOSE_OUTCOMES = Object.freeze(["approve", "revise"]);
const REVIEW_PROTECTED_METADATA = Object.freeze(["owner", "title", "options", "allowOther", "eligible", "permission", "editors"]);
const FILTER_KEYS = ["assignee", "status", "priority", "label", "project", "cycle", "query"];

const FIELDS = {
  member: ["label", "aliases"],
  task: ["title", "description", "status", "assignee", "priority", "labels", "project", "cycle", "due", "note", "decisionId", "blockedBy", "rank", "archived", "parentId", "permission", "editors"],
  decision: ["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt", "status", "outcome", "rationale", "taskId", "priority", "permission", "editors", "links"],
  ballot: ["decisionId", "choices", "otherText", "withdrawn"],
  reaction: ["commentId", "value"],
  comment: ["taskId", "text", "deleted", "decisionId", "parentId", "documentId", "anchor", "resolved", "authors", "agent", "origin", "range"],
  view: ["name", "filters", "groupBy", "sortBy"],
};
const OPTIONAL = {
  member: { aliases: [] },
  task: { parentId: "", permission: "team", editors: [] },
  decision: { priority: "none", permission: "team", editors: [], links: [] },
  comment: { decisionId: "", parentId: "", documentId: "", anchor: null, resolved: false },
};
const FROZEN = { ballot: ["decisionId"], reaction: ["commentId"], comment: ["taskId", "decisionId", "documentId", "parentId", "origin"] };

const isUuid = v => typeof v === "string" && UUID.test(v);
const frozenFields = k => FROZEN[k] || [];
const authorshipFields = k => (k === "comment" ? commentRecords().AUTHORSHIP_FIELDS : []);
const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const fieldValue = (k, v, f) => (has(v, f) ? v[f] : OPTIONAL[k]?.[f]);
const clone = v => JSON.parse(JSON.stringify(v));
function freeze(v) {
  if (v === null || typeof v !== "object" || Object.isFrozen(v)) return v;
  Object.freeze(v);
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) freeze(v[i]);
  } else {
    for (const k in v) if (Object.prototype.hasOwnProperty.call(v, k)) freeze(v[k]);
  }
  return v;
}
const inBatches = async (items, size, work) => {
  for (let at = 0; at < items.length; at += size) {
    await Promise.all(items.slice(at, at + size).map(work));
  }
};
const plain = v => v !== null && typeof v === "object" && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const exactKeys = (v, expected) => plain(v) && Object.keys(v).sort().join(",") === expected;
const ensure = (cond, msg, code = "INVALID_ARGUMENT") => {
  if (!cond) throw Object.assign(new Error(msg), { code });
};
const text = (v, max, name, nonempty = false) => ensure(
  typeof v === "string" && v.length <= max && !v.includes("\0") && (!nonempty || v.trim().length > 0),
  `Invalid ${name}.`,
);
const stable = v => {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (plain(v)) return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`;
  return JSON.stringify(v);
};
const array = (v, max, check, name) => ensure(
  Array.isArray(v) && v.length <= max && v.every(check) && new Set(v.map(stable)).size === v.length,
  `Invalid ${name}.`,
);
const MONTH_DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const isDig = (s, i) => { const c = s.charCodeAt(i); return c >= 48 && c <= 57; };
const dig2 = (s, i) => (s.charCodeAt(i) - 48) * 10 + (s.charCodeAt(i + 1) - 48);
function validYmd(s) {
  if (!isDig(s, 0) || !isDig(s, 1) || !isDig(s, 2) || !isDig(s, 3) || !isDig(s, 5) || !isDig(s, 6) || !isDig(s, 8) || !isDig(s, 9)) return false;
  const y = dig2(s, 0) * 100 + dig2(s, 2), m = dig2(s, 5), d = dig2(s, 8);
  if (m < 1 || m > 12 || d < 1) return false;
  const maxD = m === 2 && (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 29 : MONTH_DAYS[m];
  return d <= maxD;
}
function iso(v) {
  if (typeof v !== "string" || v.length !== 24 || v.charCodeAt(4) !== 45 || v.charCodeAt(7) !== 45
    || v.charCodeAt(10) !== 84 || v.charCodeAt(13) !== 58 || v.charCodeAt(16) !== 58
    || v.charCodeAt(19) !== 46 || v.charCodeAt(23) !== 90) return false;
  if (!validYmd(v)) return false;
  if (!isDig(v, 11) || !isDig(v, 12) || !isDig(v, 14) || !isDig(v, 15) || !isDig(v, 17) || !isDig(v, 18)
    || !isDig(v, 20) || !isDig(v, 21) || !isDig(v, 22)) return false;
  return dig2(v, 11) <= 23 && dig2(v, 14) <= 59 && dig2(v, 17) <= 59;
}
const date = v => typeof v === "string" && v.length === 10 && v.charCodeAt(4) === 45 && v.charCodeAt(7) === 45 && validYmd(v);

function stampAfter(...times) {
  const now = Date.now();
  let floor = now;
  for (const tm of times) {
    const ms = typeof tm === "number" ? tm : typeof tm === "string" && tm ? Date.parse(tm) : NaN;
    if (Number.isFinite(ms) && ms + 1 > floor && ms <= now + DAY) floor = ms + 1;
  }
  return new Date(floor).toISOString();
}
function validId(kind, id) {
  if (kind === "member") return validLogin(id);
  if (kind === "ballot" || kind === "reaction") return typeof id === "string" && UUID.test(id.slice(0, 36)) && id.slice(36, 38) === "--" && validLogin(id.slice(38));
  return isUuid(id);
}

const boolField = (v, k) => ensure(typeof v === "boolean", `Invalid ${k}.`);
const optUuid = (v, k, kind) => ensure((v === "" && kind !== "ballot") || isUuid(v), `Invalid ${k}.`);
const FIELD_CHECKS = {
  owner: v => ensure(validLogin(v), "Invalid owner."),
  label: (v, k) => text(v, 120, k, true),
  name: (v, k) => text(v, 120, k, true),
  title: (v, k) => text(v, RECORD_TITLE_MAX_CHARS, k, true),
  description: (v, k) => text(v, 10000, k),
  text: (v, k) => text(v, 10000, k, true),
  rationale: (v, k) => text(v, 10000, k),
  otherText: (v, k) => text(v, 10000, k),
  project: (v, k) => text(v, 120, k),
  cycle: (v, k) => text(v, 120, k),
  status: (v, _k, kind) => ensure((kind === "task" ? STATUSES : ["draft", "open", "closed"]).includes(v), "Invalid status."),
  assignee: v => ensure(v === "" || validLogin(v), "Use a lowercase GitHub login for assignee."),
  priority: v => ensure(PRIORITIES.includes(v), "Invalid priority."),
  permission: v => ensure(PERMISSIONS.includes(v), "Invalid permission."),
  editors: (v, k) => array(v, 100, validLogin, k),
  aliases: (v, k) => array(v, 100, i => typeof i === "string" && i.trim() === i && i.length > 0 && i.length <= 120 && !/[\u0000-\u001f\u007f{}@\\/]/.test(i), k),
  parentId: v => ensure(v === "" || isUuid(v), "Invalid parentId."),
  labels: (v, k) => array(v, 30, i => typeof i === "string" && i.trim().length > 0 && i.length <= 60, k),
  due: v => ensure(v === "" || date(v), "Invalid due date."),
  note: v => ensure(v === "" || safeNotePath(v), "Unsafe linked note path."),
  anchor: v => { if (v !== null) validateAnchor(v); },
  authors: v => ensure(sameList(agentIdentity().normalizeAuthors(v), v), "Invalid comment authors."),
  agent: v => { const a = agentIdentity().normalizeAgent(v); ensure(Boolean(a) && Object.keys(v).length === 2 && a.harness === v.harness && a.model === v.model, "Invalid comment agent."); },
  origin: v => commentRecords().validateOrigin(v),
  range: v => commentRecords().validateRange(v),
  commentId: v => ensure(isUuid(v), "Invalid commentId."),
  value: v => ensure(["like", "dislike", "neutral"].includes(v), "Invalid reaction value."),
  taskId: optUuid,
  decisionId: optUuid,
  documentId: optUuid,
  blockedBy: (v, k) => array(v, 100, isUuid, k),
  rank: v => ensure(typeof v === "number" && Number.isFinite(v), "Invalid rank."),
  archived: boolField,
  allowOther: boolField,
  withdrawn: boolField,
  deleted: boolField,
  resolved: boolField,
  options: (v, k) => {
    const ok = i => plain(i) && Object.keys(i).length === 2 && OPTION_ID.test(i.id) && i.id !== "other"
      && typeof i.label === "string" && i.label.trim().length > 0 && i.label.length <= OPTION_LABEL_MAX_CHARS;
    array(v, DECISION_OPTIONS_MAX, ok, k);
    ensure(v.length >= 2 && new Set(v.map(i => i.id)).size === v.length, "Use 2–20 distinct options.");
  },
  mode: v => ensure(["single", "multiple"].includes(v), "Invalid voting mode."),
  eligible: (v, k) => array(v, 500, validLogin, k),
  quorum: v => ensure(Number.isInteger(v) && v >= 0 && v <= 10000, "Invalid quorum."),
  closesAt: v => ensure(v === "" || iso(v), "Use an ISO UTC deadline."),
  outcome: v => ensure(typeof v === "string" && (v === "" || OPTION_ID.test(v)), "Invalid outcome."),
  choices: (v, k) => array(v, 21, i => typeof i === "string" && OPTION_ID.test(i), k),
  links: (v, k) => {
    const ok = l => exactKeys(l, "kind,relation,target") && typeof l.kind === "string" && has(LINK_RELATIONS, l.kind)
      && LINK_RELATIONS[l.kind].includes(l.relation) && (l.kind === "page" ? safeNotePath(l.target) : isUuid(l.target));
    array(v, MAX_LINKS, ok, k);
    ensure(new Set(v.map(l => `${l.kind}:${l.target}`)).size === v.length, "Link each task, page or decision only once.");
  },
  groupBy: v => ensure(["status", "assignee"].includes(v), "Invalid grouping."),
  sortBy: v => ensure(["rank", "priority", "due"].includes(v), "Invalid sorting."),
  filters: v => {
    ensure(plain(v) && Object.keys(v).every(n => FILTER_KEYS.includes(n)), "Invalid filters.");
    Object.values(v).forEach(i => text(i, 300, "filter"));
  },
};

const outcomeStands = v => !v.outcome || v.options.some(i => i.id === v.outcome) || (v.allowOther && v.outcome === "other");

function validateFields(kind, values, full = false) {
  ensure(has(FIELDS, kind) && plain(values), "Unknown record kind or invalid fields.");
  ensure(Object.keys(values).every(k => k === "owner" || FIELDS[kind].includes(k)), "Unknown record field. Update the plugin instead of dropping data.");
  if (full) {
    const skip = kind === "comment" ? [...commentRecords().AUTHORSHIP_FIELDS, ...commentRecords().PLACEMENT_FIELDS] : [];
    const req = ["owner", ...FIELDS[kind].filter(k => !has(OPTIONAL[kind] || {}, k) && !skip.includes(k))];
    ensure(req.every(k => has(values, k)), `Incomplete ${kind} record.`);
  }
  for (const [k, v] of Object.entries(values)) FIELD_CHECKS[k]?.(v, k, kind);
  if (kind === "decision" && full) {
    ensure(outcomeStands(values), "Outcome is not an option.");
  }
  if (kind === "comment") {
    ensure(!has(values, "agent") || has(values, "authors"), "An agent's comment names its authors.");
    if (has(values, "authors")) {
      const ai = agentIdentity(), w = values.authors.at(-1);
      ensure(w !== ai.AGENT_AUTHOR && sameList(values.authors, ai.authorsFor(w, has(values, "agent") ? values.agent : null)), "Authors are the writer, with the agent first for agent content.");
    }
    if (full) {
      ensure([values.taskId, values.decisionId, values.documentId].filter(Boolean).length === 1, "A comment must belong to exactly one task, decision or document.");
      ensure(!values.parentId || (!values.anchor && !values.resolved), "Only a root comment can have an anchor or resolved state.");
      ensure(values.documentId && !values.parentId ? Boolean(values.anchor) : !values.anchor, "Only a document root must have an anchor.");
      if (has(values, "authors")) ensure(values.authors.at(-1) === values.owner, "A comment's authors end with its writer.");
      ensure(!has(values, "range") || (values.documentId && !values.parentId && values.anchor?.kind === "range"), "Only a document root with a range anchor has a range.");
    }
  }
}

const validateRecord = (kind, id, values) => {
  if (kind === "decision") ensure(!(values.links || []).some(l => l.kind === "decision" && l.target === id), "A decision cannot link to itself.");
};
function adminReceiptEnvelope(r) {
  const ok = exactKeys(r, "admin,at,entity,entityId,event,owner,schema") && r.schema === VERSION && UUID.test(r.event)
    && ADMIN_KINDS.includes(r.entity) && validId(r.entity, r.entityId) && validLogin(r.admin) && validLogin(r.owner) && r.admin !== r.owner && iso(r.at);
  ensure(ok, "Invalid admin receipt.");
}
function envelope(ev) {
  const keys = plain(ev) && has(ev, "admin") ? "actor,admin,at,entity,entityId,id,parents,patch,schema" : "actor,at,entity,entityId,id,parents,patch,schema";
  ensure(exactKeys(ev, keys) && (!has(ev, "admin") || ev.admin === true), "Invalid event envelope.");
  ensure(ev.schema === VERSION && UUID.test(ev.id) && has(FIELDS, ev.entity) && validId(ev.entity, ev.entityId), "Unsupported schema or invalid event ID.");
  ensure(validLogin(ev.actor) && iso(ev.at), "Invalid actor or event timestamp.");
  array(ev.parents, MAX_RECORD_EVENTS, id => UUID.test(id) && id !== ev.id, "parents");
  validateFields(ev.entity, ev.patch);
  ensure(Object.keys(ev.patch).length > 0, "Empty events are not allowed.");
}
function receiptEnvelope(r) {
  ensure(exactKeys(r, "actor,at,entities,id,schema") && r.schema === VERSION && isUuid(r.id) && validLogin(r.actor) && iso(r.at), "Invalid deletion receipt.");
  array(r.entities, MAX_RECEIPT_ENTITIES, i => Array.isArray(i) && i.length === 2 && has(FIELDS, i[0]) && validId(i[0], i[1]), "deleted records");
  ensure(r.entities.length > 0, "A deletion receipt must name at least one record.");
}
function flagEnvelope(f) {
  const keys = plain(f) && f.flag === "tiebreak" ? "actor,at,choice,entities,flag,id,schema" : "actor,at,entities,flag,id,schema";
  ensure(exactKeys(f, keys) && f.schema === VERSION && isUuid(f.id) && validLogin(f.actor) && iso(f.at) && typeof f.flag === "string" && has(FLAGGABLE, f.flag), "Invalid record flag.");
  const target = Array.isArray(f.entities) && f.entities.length === 1 && Array.isArray(f.entities[0]) && f.entities[0].length === 2 ? f.entities[0] : null;
  ensure(Boolean(target) && FLAGGABLE[f.flag].includes(target[0]) && validId(target[0], target[1]), "A flag must name exactly one record of a supported kind.");
  if (f.flag === "tiebreak") ensure(typeof f.choice === "string" && OPTION_ID.test(f.choice), "Invalid record flag.");
}
function validateTeam(v) {
  ensure(plain(v) && Object.keys(v).every(k => TEAM_KEYS.includes(k)) && ["schema", "tieBreaker", "decisionFormat"].every(k => has(v, k)) && v.schema === VERSION,
    "Team settings need schema 1, tieBreaker and decisionFormat, and no other keys.");
  ensure((v.tieBreaker === "" || validLogin(v.tieBreaker)) && (v.decisionFormat === 1 || v.decisionFormat === 2),
    "Use a lowercase GitHub login or an empty text for tieBreaker, and 1 or 2 for decisionFormat.");
  const by = has(v, "decisionFormatBy"), at = has(v, "decisionFormatAt"), changed = has(v, "changedBy");
  ensure((v.decisionFormat === 2 ? by && at : by === at) && (!by || validLogin(v.decisionFormatBy)) && (!at || iso(v.decisionFormatAt)),
    "Decision format 2 names who switched it on and when (decisionFormatBy, decisionFormatAt).");
  ensure(changed === has(v, "changedAt") && (!changed || (validLogin(v.changedBy) && iso(v.changedAt))),
    "Team settings name who changed them last and when together (changedBy, changedAt).");
  return {
    tieBreaker: v.tieBreaker, decisionFormat: v.decisionFormat,
    decisionFormatBy: by ? v.decisionFormatBy : "", decisionFormatAt: at ? v.decisionFormatAt : "",
    changedBy: changed ? v.changedBy : "", changedAt: changed ? v.changedAt : "",
  };
}
const teamOf = v => { const t = plain(v) ? v : {}; return { tieBreaker: validLogin(t.tieBreaker) ? t.tieBreaker : "", decisionFormat: t.decisionFormat === 2 ? 2 : 1 }; };
function validateDevice(v, file) {
  const ok = exactKeys(v, "at,build,decisionFormat,device,login,schema") && v.schema === VERSION && validLogin(v.login) && isUuid(v.device)
    && typeof v.build === "string" && BUILD.test(v.build) && Number.isSafeInteger(v.decisionFormat) && v.decisionFormat >= 1 && v.decisionFormat <= 1000 && iso(v.at);
  ensure(ok, "Invalid device readiness record.");
  ensure(file === `${v.login}--${v.device}.json`, "A device readiness file must be named <login>--<device>.json.");
  return v;
}

const isReviewDecision = v => String(v?.title || "").startsWith("审阅：") && (v?.options || []).map(o => o.id).join(",") === REVIEW_OPTION_IDS;
function canTransitionReviewDecision(values, actor, patch, conflicts = {}) {
  if (!values || !validLogin(actor) || !plain(patch) || REVIEW_PROTECTED_METADATA.some(f => has(conflicts, f)) || !isReviewDecision(values) || values.allowOther !== false) return false;
  const keys = Object.keys(patch);
  if (!keys.length || !keys.every(f => REVIEW_TRANSITION_FIELDS.includes(f))) return false;
  const eligible = Array.isArray(values.eligible) && values.eligible.includes(actor);
  if (patch.status === "closed") return REVIEW_CLOSE_OUTCOMES.includes(patch.outcome) && eligible;
  return patch.status === "open" && (!has(patch, "outcome") || patch.outcome === "") && (eligible || canEdit({ values, conflicts: {} }, actor, { admin: false }));
}
function causalAncestors(ev, byIdMap) {
  const seen = new Set(), q = [...ev.parents];
  while (q.length) {
    const p = byIdMap.get(q.pop());
    if (!p || seen.has(p)) continue;
    seen.add(p);
    for (const pid of p.parents) q.push(pid);
  }
  return seen;
}
function standingWriters(events, field) {
  const replaced = new Set(), standing = [];
  for (const ev of causalOrder(events).reverse()) {
    const writes = has(ev.patch || {}, field);
    if (writes && !replaced.has(ev.id)) standing.push(ev);
    if (writes || replaced.has(ev.id)) for (const pid of ev.parents) replaced.add(pid);
  }
  return standing;
}
function snapshotOf(kind, events) {
  const children = new Map();
  for (const ev of events) for (const pid of ev.parents) children.set(pid, [...(children.get(pid) || []), ev]);
  return reduceSnapshot(kind, causalOrder(events), children, null);
}
function reduceSnapshot(kind, ordered, children, include) {
  const below = new Map();
  for (let i = ordered.length - 1; i >= 0; i--) {
    const cur = ordered[i], fields = new Set();
    for (const ch of children.get(cur.id) || []) {
      if (include && !include.has(ch)) continue;
      for (const f of Object.keys(ch.patch)) fields.add(f);
      for (const f of below.get(ch.id)) fields.add(f);
    }
    below.set(cur.id, fields);
  }
  const values = {}, conflicts = {};
  for (const f of ["owner", ...FIELDS[kind]]) {
    const latest = authorshipFields(kind).includes(f)
      ? ordered.filter(e => !e.parents.length && has(e.patch, f))
      : ordered.filter(e => has(e.patch, f) && !below.get(e.id).has(f));
    const distinct = new Set(latest.map(e => stable(e.patch[f])));
    if (distinct.size === 1) values[f] = clone(latest[0].patch[f]);
    else if (distinct.size > 1) conflicts[f] = latest.sort((a, b) => a.id.localeCompare(b.id)).map(e => ({ value: clone(e.patch[f]), event: e.id, actor: e.actor, at: e.at }));
  }
  for (const [f, val] of Object.entries(OPTIONAL[kind] || {})) if (!has(values, f) && !has(conflicts, f)) values[f] = clone(val);
  return { values, conflicts };
}

function project(kind, id, events) {
  ensure(events.length <= MAX_SAFE_EVENTS, RECORD_LEFT_OUT);
  const byIdMap = new Map(events.map(e => [e.id, e])), roots = events.filter(e => !e.parents.length).sort((a, b) => a.id.localeCompare(b.id));
  ensure(roots.length > 0 && (roots.length === 1 || ["member", "ballot", "reaction"].includes(kind)), "Missing or ambiguous record creation.");
  const root = roots[0], owner = root.actor;
  for (const g of roots) {
    ensure(g.patch.owner === g.actor && g.actor === owner, "Creation owner must equal its actor and agree across devices.");
    validateFields(kind, g.patch, true);
    if (kind === "comment" && g.patch.documentId) ensure(g.patch.parentId ? g.patch.documentId !== id : g.patch.documentId === id, "Document topic identity must reference its root comment.");
    if (kind === "ballot") ensure(g.patch.decisionId === root.patch.decisionId, "Concurrent ballots must reference the same decision.");
    if (kind === "reaction") ensure(g.patch.commentId === root.patch.commentId, "Concurrent reactions must reference the same comment.");
  }
  const children = new Map(), waiting = new Map();
  for (const ev of events) {
    for (const pid of ev.parents) {
      ensure(byIdMap.has(pid), `Missing causal parent ${pid}. Finish Git sync before writing.`);
      if (!children.has(pid)) children.set(pid, []);
      children.get(pid).push(ev);
    }
    waiting.set(ev.id, ev.parents.length);
  }
  const order = [], ready = events.filter(e => !e.parents.length);
  while (ready.length) {
    const ev = ready.pop();
    order.push(ev);
    for (const ch of children.get(ev.id) || []) {
      const left = waiting.get(ch.id) - 1;
      waiting.set(ch.id, left);
      if (!left) ready.push(ch);
    }
  }
  ensure(order.length === events.length, "Cyclic event history.");
  for (const ev of events) {
    const admin = ev.admin === true;
    if (admin) ensure(ev.parents.length > 0 && ADMIN_KINDS.includes(kind), "Invalid admin event.");
    if (kind !== "task") {
      if (kind === "decision" && ev.actor !== owner && !admin) {
        const anc = causalAncestors(ev, byIdMap);
        const snap = anc.size ? reduceSnapshot(kind, order.filter(i => anc.has(i)), children, anc) : { values: {}, conflicts: {} };
        ensure(canTransitionReviewDecision(snap.values, ev.actor, ev.patch, snap.conflicts), `Only the owner may write ${kind} history.`);
      } else {
        const allowAdmin = admin
          && (kind !== "comment" || Object.keys(ev.patch).every(f => f === "resolved" || authorshipFields(kind).includes(f)));
        ensure(ev.actor === owner || allowAdmin, `Only the owner may write ${kind} history.`);
      }
    }
    if (kind === "member") ensure(id === ev.actor, "Member identity mismatch.");
    if (kind === "ballot") ensure(id === `${root.patch.decisionId}--${ev.actor}`, "Ballot identity mismatch.");
    if (kind === "reaction") ensure(id === `${root.patch.commentId}--${ev.actor}`, "Reaction identity mismatch.");
    if (ev.parents.length) {
      ensure(!has(ev.patch, "owner"), "Owner is immutable.");
      for (const f of frozenFields(kind)) {
        if (has(ev.patch, f)) ensure(stable(ev.patch[f]) === stable(fieldValue(kind, root.patch, f)), `${f} is immutable.`);
      }
      if (kind === "task" && ["permission", "editors"].some(f => has(ev.patch, f))) {
        ensure(ev.actor === owner || admin, "Only the owner can change permissions.");
      }
    }
  }
  const allParents = new Set(events.flatMap(e => e.parents));
  const heads = events.filter(e => !allParents.has(e.id)).map(e => e.id).sort();
  const { values, conflicts } = reduceSnapshot(kind, order, children, null);
  if (kind === "decision" && !Object.keys(conflicts).length && !outcomeStands(values)) {
    conflicts.outcome = standingWriters(events, "outcome").sort((a, b) => a.id.localeCompare(b.id)).map(e => ({ value: e.patch.outcome, event: e.id, actor: e.actor, at: e.at }));
    delete values.outcome;
  }
  if (!Object.keys(conflicts).length) {
    validateFields(kind, values, true);
    validateRecord(kind, id, values);
  }
  return {
    kind, id, values, heads, conflicts,
    history: [...events].sort((a, b) => compareIsoTime(a.at, b.at) || a.id.localeCompare(b.id)),
  };
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const keyOf = ev => `${ev.entity}/${ev.entityId}`;
const splitKey = key => [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)];
const namesOf = v => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
function causalOrder(events) {
  const index = new Map(events.map(e => [e.id, e])), done = new Set(), order = [];
  for (const start of events) {
    if (done.has(start.id)) continue;
    done.add(start.id);
    const stack = [{ event: start, next: 0 }];
    while (stack.length) {
      const top = stack.at(-1);
      if (top.next < top.event.parents.length) {
        const p = index.get(top.event.parents[top.next++]);
        if (p && !done.has(p.id)) {
          done.add(p.id);
          stack.push({ event: p, next: 0 });
        }
      } else {
        order.push(top.event);
        stack.pop();
      }
    }
  }
  return order;
}
const retireOrder = events => causalOrder(events).reverse();

module.exports = {
  ROOT_OF, LEGACY_ROOT, PURGED_OF, PURGEABLE, FLAGS_OF, FLAGGABLE, TEAM_OF, DEVICES_OF, ADMIN_OF, PACKS_OF,
  DECISION_FORMAT, EDITING_OFF, TIEBREAK_IGNORED, ARCHIVED, ACCOUNT_CHANGED, ADMIN_WORDS, ADMIN_RECEIPT_SKIPPED,
  eventPath, parentOf, monthFolder, assertCanEdit, PERMISSIONS,
  VERSION, RECORD_TITLE_MAX_CHARS, DECISION_OPTIONS_MAX, OPTION_LABEL_MAX_CHARS, MAX_ACTIVE_EVENTS, MAX_RECEIPT_ENTITIES, MAX_RECORD_EVENTS, MAX_SAFE_EVENTS, MAX_BYTES,
  MAX_PACK_EVENTS, MAX_PACK_BYTES, MAX_INDEX_BYTES, DAY,
  PACK_MISSING, INVALID_PACK, INVALID_REQUEST, ACTIVE_FULL, RECORD_FULL, RECORD_LEFT_OUT, PACK_SKIPPED, PACKS_IGNORED,
  UUID, isUuid, STATUSES, PRIORITIES, FIELDS, OPTIONAL, DEFINITION, RECHECK_FIELDS, TALLY_FIELDS,
  EXTENSION_DAYS, MAX_EXTENSIONS, VOTE_GRACE_MS, frozenFields, OPTION_ID, LINK_RELATIONS, MAX_LINKS,
  has, fieldValue, clone, freeze, READ_BATCH, CACHE_SCHEMA, CACHE_WRITE_MS, VERIFY_MS, VERIFY_SAMPLE_FILES, VERIFY_SAMPLE_EVERY, NONE, inBatches,
  plain, ensure, validLogin, text, array, iso, stampAfter, date, stable, validId, safeNotePath, safePath,
  validateFields, validateRecord, ADMIN_KINDS, adminReceiptEnvelope, envelope, receiptEnvelope, flagEnvelope,
  TEAM_KEYS, TEAM_DEFAULTS, validateTeam, teamOf, BUILD, validateDevice, project,
  REVIEW_OPTION_IDS, isReviewDecision, canTransitionReviewDecision, byId, keyOf, splitKey, namesOf, causalOrder, retireOrder,
  causalAncestors, standingWriters, snapshotOf, outcomeStands,
};
