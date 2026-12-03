"use strict";

const { validLogin } = require("../runtime/login");
const { safePath, safeNotePath } = require("../storage/vault-paths");
const { place, recordAt, monthFolder } = require("./store-layout");
const { PERMISSIONS, assertCanEdit, canEdit } = require("./permissions");
const { validateAnchor } = require("./comment-anchor");
const { OPTIONS: REVIEW_OPTIONS } = require("./review-state");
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
const DECISION_FORMAT = 2;
const EDITING_OFF = "Decision editing is not switched on for this team yet.";
const TIEBREAK_IGNORED = "A tie-break record from someone other than the tie-breaker was ignored.";
const ARCHIVED = "This decision is archived. Restore it before changing it, voting or commenting.";
const ADMIN_WORDS = "Admins can change others' comments but never their words.";
const ADMIN_OF = () => place("admin");
const ADMIN_RECEIPT_SKIPPED = "An admin receipt was skipped; the change it names shows its owner as author.";
const PACKS_OF = () => place("packs");
const eventPath = (event) => recordAt("events", event.id, event.at);
const parentOf = (path) => path.slice(0, path.lastIndexOf("/"));
const VERSION = 1;
const RECORD_TITLE_MAX_CHARS = 300;
const DECISION_OPTIONS_MAX = 20;
const OPTION_LABEL_MAX_CHARS = 200;
const MAX_ACTIVE_EVENTS = 50000;
const MAX_RECEIPT_ENTITIES = 10000;
const MAX_RECORD_EVENTS = 1000, MAX_SAFE_EVENTS = 5000;
const MAX_BYTES = 65536;
const MAX_PACK_EVENTS = 4000, MAX_PACK_BYTES = 4 * 1048576, MAX_INDEX_BYTES = 512 * 1024;
const DAY = 86400000;
const PACK_MISSING = "A history pack is missing or unreadable; finish Git sync before writing.";
const INVALID_PACK = "Invalid history pack.";
const INVALID_REQUEST = "Invalid request for older history.";
const ACTIVE_FULL = "The shared log has reached 50,000 active entries. Resolve finished threads, close old decisions, or delete what you no longer need; Orbit then moves settled history into packs. If this keeps happening, look for a tool writing in a loop.";
const RECORD_FULL = "This item has reached 1,000 changes and is now read-only. Copy it into a new item to continue.";
const RECORD_LEFT_OUT = "An item has more than 5,000 changes and was left out; its files stay in the vault for review.";
const PACK_SKIPPED = "A history pack file could not be read and was skipped; it stays in the vault for review.";
const PACKS_IGNORED = () => "Git ignores the journal's pack folder, so packing stopped before removing anything. Remove the ignore rule so packs reach the team.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const isUuid = (value) => typeof value === "string" && UUID.test(value);
const STATUSES = Object.freeze(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
const PRIORITIES = Object.freeze(["none", "low", "medium", "high", "urgent"]);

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

const DEFINITION = Object.freeze(["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt"]);
const RECHECK_FIELDS = Object.freeze(["title", "options", "mode", "allowOther"]);
const TALLY_FIELDS = Object.freeze(["options", "mode", "allowOther", "eligible", "quorum", "closesAt"]);
const EXTENSION_DAYS = 3;
const MAX_EXTENSIONS = 3, VOTE_GRACE_MS = 2 * 60 * 1000;
const frozenFields = kind => kind === "ballot" ? ["decisionId"] : kind === "reaction" ? ["commentId"] : kind === "comment" ? ["taskId", "decisionId", "documentId", "parentId", "origin"] : [];
const authorshipFields = kind => kind === "comment" ? commentRecords().AUTHORSHIP_FIELDS : [];
const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index]);
const OPTION_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const LINK_RELATIONS = Object.freeze({ task: ["link"], page: ["link"], decision: ["supersedes", "follows", "related"] });
const MAX_LINKS = 50;

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const fieldValue = (kind, values, field) => has(values, field) ? values[field] : OPTIONAL[kind]?.[field];
const clone = (value) => JSON.parse(JSON.stringify(value));

function freeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Array.isArray(value) ? value : Object.values(value)) freeze(item);
  }
  return value;
}

const READ_BATCH = 32, CACHE_SCHEMA = 1, CACHE_WRITE_MS = 5000, VERIFY_MS = 15000, NONE = Object.freeze([]);
const VERIFY_SAMPLE_FILES = 8, VERIFY_SAMPLE_EVERY = 8;
async function inBatches(items, size, work) { for (let at = 0; at < items.length; at += size) await Promise.all(items.slice(at, at + size).map(work)); }
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
function ensure(condition, message) { if (!condition) throw Object.assign(new Error(message), { code: "INVALID_ARGUMENT" }); }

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
  if (full) ensure(["owner", ...FIELDS[kind].filter(key => !has(OPTIONAL[kind] || {}, key) && !(kind === "comment" && [...commentRecords().AUTHORSHIP_FIELDS, ...commentRecords().PLACEMENT_FIELDS].includes(key)))].every((key) => has(values, key)), `Incomplete ${kind} record.`);
  for (const [key, value] of Object.entries(values)) {
    if (key === "owner") ensure(validLogin(value), "Invalid owner.");
    else if (["label", "name", "title"].includes(key)) text(value, key === "title" ? RECORD_TITLE_MAX_CHARS : 120, key, true);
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
    else if (key === "authors") ensure(sameList(agentIdentity().normalizeAuthors(value), value), "Invalid comment authors.");
    else if (key === "agent") { const agent = agentIdentity().normalizeAgent(value); ensure(Boolean(agent) && Object.keys(value).length === 2 && agent.harness === value.harness && agent.model === value.model, "Invalid comment agent."); }
    else if (key === "origin") commentRecords().validateOrigin(value);
    else if (key === "range") commentRecords().validateRange(value);
    else if (key === "commentId") ensure(typeof value === "string" && UUID.test(value), "Invalid commentId.");
    else if (key === "value") ensure(["like", "dislike", "neutral"].includes(value), "Invalid reaction value.");
    else if (["taskId", "decisionId", "documentId"].includes(key)) ensure((value === "" && kind !== "ballot") || (typeof value === "string" && UUID.test(value)), `Invalid ${key}.`);
    else if (key === "blockedBy") array(value, 100, (item) => typeof item === "string" && UUID.test(item), key);
    else if (key === "rank") ensure(typeof value === "number" && Number.isFinite(value), "Invalid rank.");
    else if (["archived", "allowOther", "withdrawn", "deleted", "resolved"].includes(key)) ensure(typeof value === "boolean", `Invalid ${key}.`);
    else if (key === "options") {
      array(value, DECISION_OPTIONS_MAX, (item) => plain(item) && Object.keys(item).length === 2 && /^[a-z0-9][a-z0-9-]{0,31}$/.test(item.id)
        && item.id !== "other" && typeof item.label === "string" && item.label.trim().length > 0 && item.label.length <= OPTION_LABEL_MAX_CHARS, key);
      ensure(value.length >= 2 && new Set(value.map((item) => item.id)).size === value.length, "Use 2–20 distinct options.");
    } else if (key === "mode") ensure(["single", "multiple"].includes(value), "Invalid voting mode.");
    else if (key === "eligible") array(value, 500, validLogin, key);
    else if (key === "quorum") ensure(Number.isInteger(value) && value >= 0 && value <= 10000, "Invalid quorum.");
    else if (key === "closesAt") ensure(value === "" || iso(value), "Use an ISO UTC deadline.");
    else if (key === "outcome") ensure(typeof value === "string" && (value === "" || /^[a-z0-9][a-z0-9-]{0,31}$/.test(value)), "Invalid outcome.");
    else if (key === "choices") array(value, 21, (item) => typeof item === "string" && /^[a-z0-9][a-z0-9-]{0,31}$/.test(item), key);
    else if (key === "links") {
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
  if (kind === "comment") {
    ensure(!has(values, "agent") || has(values, "authors"), "An agent's comment names its authors.");
    const writer = has(values, "authors") ? values.authors[values.authors.length - 1] : "";
    if (has(values, "authors")) ensure(writer !== agentIdentity().AGENT_AUTHOR && sameList(values.authors, agentIdentity().authorsFor(writer, has(values, "agent") ? values.agent : null)), "Authors are the writer, with the agent first for agent content.");
  }
  if (kind === "comment" && full) {
    ensure([values.taskId, values.decisionId, values.documentId].filter(Boolean).length === 1, "A comment must belong to exactly one task, decision or document.");
    ensure(!values.parentId || (!values.anchor && !values.resolved), "Only a root comment can have an anchor or resolved state.");
    ensure(values.documentId && !values.parentId ? Boolean(values.anchor) : !values.anchor, "Only a document root must have an anchor.");
    if (has(values, "authors")) ensure(values.authors[values.authors.length - 1] === values.owner, "A comment's authors end with its writer.");
    ensure(!has(values, "range") || (values.documentId && !values.parentId && values.anchor?.kind === "range"), "Only a document root with a range anchor has a range.");
  }
}

function validateRecord(kind, id, values) {
  if (kind === "decision") ensure(!(values.links || []).some((link) => link.kind === "decision" && link.target === id), "A decision cannot link to itself.");
}

const ADMIN_KINDS = Object.freeze(["comment", "decision", "task"]);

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

function receiptEnvelope(receipt) {
  ensure(plain(receipt) && Object.keys(receipt).sort().join(",") === "actor,at,entities,id,schema", "Invalid deletion receipt.");
  ensure(receipt.schema === VERSION && isUuid(receipt.id) && validLogin(receipt.actor) && iso(receipt.at), "Invalid deletion receipt.");
  array(receipt.entities, MAX_RECEIPT_ENTITIES, (item) => Array.isArray(item) && item.length === 2 && has(FIELDS, item[0]) && validId(item[0], item[1]), "deleted records");
  ensure(receipt.entities.length > 0, "A deletion receipt must name at least one record.");
}

function flagEnvelope(flag) {
  const keys = plain(flag) && flag.flag === "tiebreak" ? "actor,at,choice,entities,flag,id,schema" : "actor,at,entities,flag,id,schema";
  ensure(plain(flag) && Object.keys(flag).sort().join(",") === keys, "Invalid record flag.");
  ensure(flag.schema === VERSION && isUuid(flag.id) && validLogin(flag.actor) && iso(flag.at) && typeof flag.flag === "string" && has(FLAGGABLE, flag.flag), "Invalid record flag.");
  ensure(Array.isArray(flag.entities) && flag.entities.length === 1 && Array.isArray(flag.entities[0]) && flag.entities[0].length === 2
    && FLAGGABLE[flag.flag].includes(flag.entities[0][0]) && validId(flag.entities[0][0], flag.entities[0][1]), "A flag must name exactly one record of a supported kind.");
  if (flag.flag === "tiebreak") ensure(typeof flag.choice === "string" && OPTION_ID.test(flag.choice), "Invalid record flag.");
}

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

function teamOf(value) {
  const team = plain(value) ? value : {};
  return { tieBreaker: validLogin(team.tieBreaker) ? team.tieBreaker : "", decisionFormat: team.decisionFormat === 2 ? 2 : 1 };
}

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
    const admin = event.admin === true;
    if (admin) ensure(event.parents.length > 0 && ADMIN_KINDS.includes(kind), "Invalid admin event.");
    if (kind !== "task") {
      if (kind === "decision" && event.actor !== owner && !admin) {
        const ancestors = causalAncestors(event, byId);
        const { values: ancestorValues, conflicts: ancestorConflicts } = ancestors.size
          ? reduceSnapshot(kind, order.filter((item) => ancestors.has(item)), children, ancestors)
          : { values: {}, conflicts: {} };
        ensure(canTransitionReviewDecision(ancestorValues, event.actor, event.patch, ancestorConflicts), `Only the owner may write ${kind} history.`);
      } else {
        ensure(event.actor === owner || (admin && (kind !== "comment" || Object.keys(event.patch).every((field) => field === "resolved" || authorshipFields(kind).includes(field)))), `Only the owner may write ${kind} history.`);
      }
    }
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
  const { values, conflicts } = reduceSnapshot(kind, order, children, null);
  if (!Object.keys(conflicts).length) { validateFields(kind, values, true); validateRecord(kind, id, values); }
  return { kind, id, values, heads, conflicts, history: [...events].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)) };
}

const REVIEW_OPTION_IDS = REVIEW_OPTIONS.map((option) => option.id).join(",");
const REVIEW_TRANSITION_FIELDS = Object.freeze(["status", "outcome"]);
const REVIEW_CLOSE_OUTCOMES = Object.freeze(["approve", "revise"]);
const REVIEW_PROTECTED_METADATA = Object.freeze(["owner", "title", "options", "allowOther", "eligible", "permission", "editors"]);
const isReviewDecision = (values) => String(values?.title || "").startsWith("审阅：") && (values?.options || []).map((option) => option.id).join(",") === REVIEW_OPTION_IDS;

function canTransitionReviewDecision(values, actor, patch, conflicts = {}) {
  if (!values || !validLogin(actor) || !plain(patch)) return false;
  if (REVIEW_PROTECTED_METADATA.some((field) => has(conflicts, field))) return false;
  if (!isReviewDecision(values) || values.allowOther !== false) return false;
  const keys = Object.keys(patch);
  if (!keys.length || !keys.every((field) => REVIEW_TRANSITION_FIELDS.includes(field))) return false;
  const eligible = Array.isArray(values.eligible) && values.eligible.includes(actor);
  if (patch.status === "closed") return REVIEW_CLOSE_OUTCOMES.includes(patch.outcome) && eligible;
  if (patch.status === "open") return (!has(patch, "outcome") || patch.outcome === "") && (eligible || canEdit({ values, conflicts: {} }, actor, { admin: false }));
  return false;
}

function causalAncestors(event, byId) {
  const seen = new Set();
  const queue = [...event.parents];
  while (queue.length) {
    const parent = byId.get(queue.pop());
    if (!parent || seen.has(parent)) continue;
    seen.add(parent);
    for (const parentId of parent.parents) queue.push(parentId);
  }
  return seen;
}

function reduceSnapshot(kind, ordered, children, include) {
  const below = new Map();
  for (let index = ordered.length - 1; index >= 0; index--) {
    const current = ordered[index];
    const fields = new Set();
    for (const child of children.get(current.id) || []) {
      if (include && !include.has(child)) continue;
      for (const field of Object.keys(child.patch)) fields.add(field);
      for (const field of below.get(child.id)) fields.add(field);
    }
    below.set(current.id, fields);
  }
  const values = {};
  const conflicts = {};
  for (const field of ["owner", ...FIELDS[kind]]) {
    const latest = authorshipFields(kind).includes(field) ? ordered.filter((event) => !event.parents.length && has(event.patch, field)) : ordered.filter((event) => has(event.patch, field) && !below.get(event.id).has(field));
    const distinct = new Set(latest.map((event) => stable(event.patch[field])));
    if (distinct.size === 1) values[field] = clone(latest[0].patch[field]);
    else if (distinct.size > 1) conflicts[field] = latest.sort((a, b) => a.id.localeCompare(b.id)).map((event) => ({ value: clone(event.patch[field]), event: event.id, actor: event.actor, at: event.at }));
  }
  for (const [field, value] of Object.entries(OPTIONAL[kind] || {})) if (!has(values, field) && !has(conflicts, field)) values[field] = clone(value);
  return { values, conflicts };
}
const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const keyOf = (event) => `${event.entity}/${event.entityId}`;
const splitKey = (key) => [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)];
const namesOf = (value) => value === undefined ? [] : Array.isArray(value) ? value : [value];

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

module.exports = {
  ROOT_OF, LEGACY_ROOT, PURGED_OF, PURGEABLE, FLAGS_OF, FLAGGABLE, TEAM_OF, DEVICES_OF, ADMIN_OF, PACKS_OF,
  DECISION_FORMAT, EDITING_OFF, TIEBREAK_IGNORED, ARCHIVED, ADMIN_WORDS, ADMIN_RECEIPT_SKIPPED,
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
};
