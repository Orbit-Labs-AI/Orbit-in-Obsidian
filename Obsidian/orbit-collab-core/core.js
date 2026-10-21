"use strict";

const { randomUUID } = require("node:crypto");
const { execFile } = require("node:child_process");
const { assertPhysicalPath } = require("./markdown");
const { PERMISSIONS, assertCanEdit } = require("./permissions");
const { validateAnchor } = require("./comment-anchor");

const ROOT = "Agent/collaboration/events";
const LEGACY_ROOT = ".orbit-collab/events";
// Deletion receipts: content-free files naming the records whose events were removed for good.
const PURGED_ROOT = "Agent/collaboration/purged";
const PURGEABLE = ["comment", "decision"];
const VERSION = 1;
const MAX_EVENTS = 10000;
const MAX_RECORD_EVENTS = 1000;
const MAX_BYTES = 65536;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STATUSES = Object.freeze(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
const PRIORITIES = Object.freeze(["none", "low", "medium", "high", "urgent"]);
const FIELDS = {
  member: ["label", "aliases"],
  task: ["title", "description", "status", "assignee", "priority", "labels", "project", "cycle", "due", "note", "decisionId", "blockedBy", "rank", "archived", "parentId", "permission", "editors"],
  decision: ["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt", "status", "outcome", "rationale", "taskId", "priority", "permission", "editors"],
  ballot: ["decisionId", "choices", "otherText", "withdrawn"],
  reaction: ["commentId", "value"],
  comment: ["taskId", "text", "deleted", "decisionId", "parentId", "documentId", "anchor", "resolved"],
  view: ["name", "filters", "groupBy", "sortBy"],
};
// Optional additive fields keep every pre-upgrade event valid and byte-exact.
const OPTIONAL = {
  member: { aliases: [] }, task: { parentId: "", permission: "team", editors: [] },
  decision: { priority: "none", permission: "team", editors: [] }, comment: { decisionId: "", parentId: "", documentId: "", anchor: null, resolved: false },
};
const DEFINITION = ["title", "options", "mode", "allowOther", "eligible", "quorum", "closesAt"];
const frozenFields = kind => kind === "decision" ? DEFINITION : kind === "ballot" ? ["decisionId"] : kind === "reaction" ? ["commentId"] : kind === "comment" ? ["taskId", "decisionId", "documentId", "parentId"] : [];
const fieldValue = (kind, values, field) => has(values, field) ? values[field] : OPTIONAL[kind]?.[field];
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const clone = (value) => JSON.parse(JSON.stringify(value));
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
function readIdentity(basePath) {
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
function envelope(event) {
  ensure(plain(event) && Object.keys(event).sort().join(",") === "actor,at,entity,entityId,id,parents,patch,schema", "Invalid event envelope.");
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
  ensure(receipt.schema === VERSION && UUID.test(receipt.id) && validLogin(receipt.actor) && iso(receipt.at), "Invalid deletion receipt.");
  array(receipt.entities, MAX_EVENTS, (item) => Array.isArray(item) && item.length === 2 && has(FIELDS, item[0]) && validId(item[0], item[1]), "deleted records");
  ensure(receipt.entities.length > 0, "A deletion receipt must name at least one record.");
}
function project(kind, id, events) {
  ensure(events.length <= MAX_RECORD_EVENTS, "Record history limit reached (1000 events); export and plan a migration before further edits.");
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
  const visiting = new Set();
  const ancestors = new Map();
  function visit(event) {
    if (ancestors.has(event.id)) return ancestors.get(event.id);
    ensure(!visiting.has(event.id), "Cyclic event history.");
    visiting.add(event.id);
    const parents = new Set();
    for (const parentId of event.parents) {
      const parent = byId.get(parentId);
      ensure(parent, `Missing causal parent ${parentId}. Finish Git sync before writing.`);
      parents.add(parentId);
      for (const ancestor of visit(parent)) parents.add(ancestor);
    }
    visiting.delete(event.id);
    ancestors.set(event.id, parents);
    return parents;
  }
  for (const event of events) {
    visit(event);
    if (kind !== "task") ensure(event.actor === owner, `Only the owner may write ${kind} history.`);
    if (kind === "member") ensure(id === event.actor, "Member identity mismatch.");
    if (kind === "ballot") ensure(id === `${root.patch.decisionId}--${event.actor}`, "Ballot identity mismatch.");
    if (kind === "reaction") ensure(id === `${root.patch.commentId}--${event.actor}`, "Reaction identity mismatch.");
    if (event.parents.length) {
      ensure(!has(event.patch, "owner"), "Owner is immutable.");
      for (const field of frozenFields(kind)) if (has(event.patch, field)) ensure(stable(event.patch[field]) === stable(fieldValue(kind, root.patch, field)), `${field} is immutable.`);
      if (kind === "task" && ["permission", "editors"].some(field => has(event.patch, field))) ensure(event.actor === owner, "Only the owner can change permissions.");
    }
  }
  const allParents = new Set(events.flatMap((event) => event.parents));
  const heads = events.filter((event) => !allParents.has(event.id)).map((event) => event.id).sort();
  const values = {};
  const conflicts = {};
  for (const field of ["owner", ...FIELDS[kind]]) {
    const candidates = events.filter((event) => has(event.patch, field));
    const latest = candidates.filter((candidate) => !candidates.some((other) => other.id !== candidate.id && ancestors.get(other.id).has(candidate.id)));
    const distinct = new Set(latest.map((event) => stable(event.patch[field])));
    if (distinct.size === 1) values[field] = clone(latest[0].patch[field]);
    else if (distinct.size > 1) conflicts[field] = latest.sort((a, b) => a.id.localeCompare(b.id)).map((event) => ({ value: clone(event.patch[field]), event: event.id, actor: event.actor, at: event.at }));
  }
  for (const [field, value] of Object.entries(OPTIONAL[kind] || {})) if (!has(values, field) && !has(conflicts, field)) values[field] = clone(value);
  // Fieldwise convergence may create combinations that never existed in one edit.
  // Leave them visible but block appending/tallying until an explicit full repair.
  if (!Object.keys(conflicts).length) validateFields(kind, values, true);
  return { kind, id, values, heads, conflicts, history: [...events].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)) };
}
function validateBallot(decision, ballot, actor, at) {
  const values = decision.values;
  ensure(!Object.keys(decision.conflicts).length, "Decision has unresolved conflicts.");
  ensure(!values.eligible.length || values.eligible.includes(actor), "This identity is not eligible for this decision.");
  ensure(!values.closesAt || Date.parse(at) <= Date.parse(values.closesAt), "The decision deadline has passed.");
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
function tallyDecision(decision, ballots, now = Date.now()) {
  const values = decision.values;
  const result = { counts: {}, voters: 0, quorumMet: false, ballots: [], excluded: 0, closed: true };
  if (Object.keys(decision.conflicts).length) return result;
  for (const item of values.options) result.counts[item.id] = 0;
  if (values.allowOther) result.counts.other = 0;
  result.closed = values.status !== "open" || Boolean(values.closesAt && now >= Date.parse(values.closesAt));
  const seen = new Set();
  for (const ballot of ballots) {
    if (ballot.values.decisionId !== decision.id && !ballot.id.startsWith(`${decision.id}--`)) continue;
    try {
      ensure(!Object.keys(ballot.conflicts).length, "Conflicting ballot.");
      const actor = ballot.values.owner;
      ensure(validLogin(actor) && ballot.id === `${decision.id}--${actor}` && !seen.has(actor), "Invalid ballot owner.");
      validateFields("ballot", ballot.values, true);
      const latestTime = ballot.history.reduce((latest, event) => event.at > latest ? event.at : latest, "");
      validateBallot(decision, ballot.values, actor, latestTime);
      seen.add(actor);
      if (ballot.values.withdrawn) { result.excluded++; continue; }
      result.voters++;
      for (const choice of ballot.values.choices) result.counts[choice]++;
      result.ballots.push({ actor, choices: [...ballot.values.choices], otherText: ballot.values.otherText });
    } catch { result.excluded++; }
  }
  result.ballots.sort((a, b) => a.actor.localeCompare(b.actor));
  result.quorumMet = result.voters >= values.quorum;
  return result;
}
function parseDecisionBlock(source) {
  ensure(typeof source === "string" && source.length <= 1024, "Decision reference is too large.");
  const value = JSON.parse(source);
  ensure(plain(value) && Object.keys(value).length === 1 && UUID.test(value.id), "Expected JSON containing only a UUID id.");
  return value;
}

class Journal {
  constructor({ adapter, actor, onChange = () => {}, externalTask = () => false, externalDocument = () => null }) {
    this.adapter = adapter;
    this.actor = actor;
    this.onChange = onChange;
    this.externalTask = externalTask;
    this.externalDocument = externalDocument;
    this.records = new Map();
    this.purged = new Set();
    this.diagnostics = [];
    this.signature = "";
    this.queue = Promise.resolve();
  }
  serialize(action) {
    const pending = this.queue.then(action);
    this.queue = pending.catch(() => {});
    return pending;
  }
  errors() { return clone(this.diagnostics); }
  list(kind) { return [...this.records.values()].filter((record) => record.kind === kind).map(clone); }
  get(kind, id) { const record = this.records.get(`${kind}/${id}`); return record ? clone(record) : null; }
  refresh() { return this.serialize(() => this.load()); }
  async load() {
    const errors = [];
    const records = new Map();
    const events = [];
    const purged = new Set();
    try {
      assertPhysicalPath(this.adapter.getBasePath?.(), PURGED_ROOT);
      if (await this.adapter.exists(PURGED_ROOT)) {
        const listing = await this.adapter.list(PURGED_ROOT);
        ensure(!listing.folders.length, "Unexpected nested deletion-receipt folder. Preserve it and inspect before writing.");
        for (const path of listing.files.sort()) {
          if ([`${PURGED_ROOT}/.DS_Store`, `${PURGED_ROOT}/README.md`].includes(path)) continue;
          try {
            const file = path.slice(PURGED_ROOT.length + 1);
            ensure(path.startsWith(`${PURGED_ROOT}/`) && /^[0-9a-f-]{36}\.json$/.test(file), "Unexpected deletion-receipt filename; keep it for review.");
            if (this.adapter.stat) ensure((await this.adapter.stat(path))?.size <= MAX_BYTES * 8, "Deletion receipt is too large.");
            const receipt = JSON.parse(await this.adapter.read(path));
            receiptEnvelope(receipt);
            ensure(file === `${receipt.id}.json`, "Deletion receipt ID does not match filename.");
            for (const [entity, entityId] of receipt.entities) purged.add(`${entity}/${entityId}`);
          } catch (error) { errors.push({ path, message: error.message }); }
        }
      }
      const eventIds = new Map();
      for (const root of [LEGACY_ROOT, ROOT]) {
        assertPhysicalPath(this.adapter.getBasePath?.(), root, { allowHiddenRoots: [".orbit-collab"] });
        if (!await this.adapter.exists(root)) continue;
        const listing = await this.adapter.list(root);
        ensure(!listing.folders.length, "Unexpected nested journal folder. Preserve it and inspect before writing.");
        ensure(listing.files.filter((path) => ![`${root}/.DS_Store`, `${root}/README.md`].includes(path)).length <= MAX_EVENTS, "Journal limit reached (10000 events); plan a migration before further edits.");
        for (const path of listing.files.sort()) {
          if ([`${root}/.DS_Store`, `${root}/README.md`].includes(path)) continue;
          try {
            const file = path.slice(root.length + 1);
            ensure(path.startsWith(`${root}/`) && /^[0-9a-f-]{36}\.json$/.test(file) && !file.includes("/"), "Unexpected journal filename; keep conflicting files for review.");
            assertPhysicalPath(this.adapter.getBasePath?.(), path, { allowHiddenRoots: [".orbit-collab"] });
            if (this.adapter.stat) ensure((await this.adapter.stat(path))?.size <= MAX_BYTES, "Event is too large.");
            const body = await this.adapter.read(path);
            ensure(Buffer.byteLength(body, "utf8") <= MAX_BYTES, "Event is too large.");
            const event = JSON.parse(body);
            envelope(event);
            ensure(file === `${event.id}.json`, "Event ID does not match filename.");
            if (eventIds.has(event.id)) ensure(stable(eventIds.get(event.id)) === stable(event), "Legacy and Agent event copies disagree; preserve both and review.");
            else { eventIds.set(event.id, event); events.push(event); }
          } catch (error) { errors.push({ path, message: error.message }); }
        }
      }
      ensure(events.length <= MAX_EVENTS, "Journal capacity exceeded across legacy and Agent events.");
      const groups = new Map();
      for (const event of events) {
        const key = `${event.entity}/${event.entityId}`;
        if (purged.has(key)) continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(event);
      }
      for (const [key, group] of groups) {
        try { records.set(key, project(group[0].entity, group[0].entityId, group)); }
        catch (error) { errors.push({ path: ROOT, message: `${key}: ${error.message}` }); }
      }
    } catch (error) { errors.push({ path: ROOT, message: error.message }); }
    const signature = stable([events, errors, [...purged].sort()]);
    this.diagnostics = errors;
    // Retain the last complete snapshot on a partial Git checkout or corruption.
    // Consumers must show errors; never let a partial snapshot authorize writes.
    if (!errors.length) { this.records = records; this.eventCount = events.length; this.purged = purged; }
    if (signature !== this.signature) { this.signature = signature; this.onChange(); }
    if (errors.length) throw new Error(`Collaboration journal needs attention: ${errors[0].message}`);
  }
  mutate(kind, id, patch, { resolve = false, expectedHeads, beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.load();
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      ensure(has(FIELDS, kind) && validId(kind, id), "Invalid record kind or ID.");
      validateFields(kind, patch);
      ensure(!has(patch, "owner") && Object.keys(patch).length > 0, "Supply changed fields only; owner is managed by identity.");
      const previous = this.get(kind, id);
      ensure(!this.purged.has(`${kind}/${id}`), "This item was deleted. Refresh to see the current list.");
      if (kind === "reaction") ensure(Array.isArray(expectedHeads), "Provide expectedHeads for your reaction.");
      if (expectedHeads !== undefined) {
        ensure(Array.isArray(expectedHeads) && stable([...expectedHeads].sort()) === stable(previous?.heads || []), "This record changed during your action. Refresh and review before saving; your draft is not discarded.");
      }
      const conflicts = Object.keys(previous?.conflicts || {});
      ensure(!conflicts.length || (resolve && conflicts.every((field) => has(patch, field))), "Review and explicitly resolve every conflicting field before writing.");
      if (previous && kind !== "task") ensure(previous.values.owner === actor, "You can edit only your own record.");
      if (kind === "member") ensure(id === actor, "You can edit only your own member card.");
      const values = { ...(previous?.values || { owner: actor }), ...clone(patch) };
      validateFields(kind, values, true);
      if (previous) {
        for (const field of frozenFields(kind)) if (has(patch, field)) ensure(stable(patch[field]) === stable(fieldValue(kind, previous.values, field)), `${field} is immutable. Create a new record for a revised definition.`);
        if (kind === "task") assertCanEdit({ ...previous, conflicts: resolve ? {} : previous.conflicts }, actor, patch);
      }
      if (kind === "member") {
        const tokens = [values.label, ...(values.aliases || [])].map(value => value.normalize("NFKC").toLowerCase());
        for (const member of this.list("member")) if (member.id !== id) {
          const other = [member.id, member.values.label, ...(member.values.aliases || [])].filter(Boolean).map(value => value.normalize("NFKC").toLowerCase());
          ensure(!tokens.some(value => other.includes(value)), "This alias already belongs to another member.");
        }
      }
      ensure(this.eventCount < MAX_EVENTS, "Journal capacity reached (10000 events). No event was written; export and plan a migration before continuing.");
      const at = new Date().toISOString();
      if (kind === "ballot") {
        ensure(id === `${values.decisionId}--${actor}`, "You can write only your own ballot.");
        const decision = this.get("decision", values.decisionId);
        ensure(decision && decision.values.status === "open", "Decision missing or closed.");
        validateBallot(decision, values, actor, at);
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
        assertCanEdit(topic, actor);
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
        const topic = comment.values.documentId ? this.externalDocument(comment.values, comment.id)
          : requireRecord(comment.values.decisionId ? "decision" : "task", comment.values.decisionId || comment.values.taskId);
        assertCanEdit(topic, actor);
      };
      checkComment(); checkReaction();
      const event = { schema: VERSION, id: newId(), entity: kind, entityId: id, actor, at,
        parents: previous?.heads || [], patch: previous ? clone(patch) : values };
      envelope(event);
      const body = `${JSON.stringify(event, null, 2)}\n`;
      ensure(Buffer.byteLength(body, "utf8") <= MAX_BYTES, "Event is too large.");
      // Validate the proposed history before creating the immutable event.
      project(kind, id, [...(previous?.history || []), event]);
      for (const folder of ["Agent", "Agent/collaboration", ROOT]) {
        if (!await this.adapter.exists(folder)) {
          try { await this.adapter.mkdir(folder); }
          catch (error) { if (!await this.adapter.exists(folder)) throw error; }
        }
      }
      const path = `${ROOT}/${event.id}.json`;
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      ensure(!await this.adapter.exists(path), "UUID collision: no file was overwritten. Retry the action.");
      ensure(this.actor() === actor, "Identity changed before the journal append.");
      if (previous && kind === "task") assertCanEdit({ ...previous, conflicts: resolve ? {} : previous.conflicts }, actor, patch);
      checkComment(); checkReaction();
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before the journal append.");
      checkComment(); checkReaction();
      await this.adapter.write(path, body);
      await this.load();
      return this.get(kind, id);
    });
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
  // True deletion of the actor's own comment or decision: write a content-free receipt, then remove every event
  // file of the affected records. Returns the deleted keys. Text stays only in Git history, never in the vault.
  purge(kind, id, { expectedHeads, beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.load();
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      ensure(PURGEABLE.includes(kind) && validId(kind, id), "Only comments and decisions can be deleted.");
      const record = this.get(kind, id);
      ensure(record, "This item no longer exists. Refresh to see the current list.");
      ensure(record.values.owner === actor, "You can delete only your own comments and decisions.");
      ensure(Array.isArray(expectedHeads) && stable([...expectedHeads].sort()) === stable(record.heads), "This item changed during your action. Review it before deleting.");
      const keys = this.purgeTargets(kind, id);
      const receipt = { schema: VERSION, id: newId(), actor, at: new Date().toISOString(), entities: keys.map((key) => [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)]) };
      receiptEnvelope(receipt);
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before the deletion.");
      for (const folder of ["Agent", "Agent/collaboration", PURGED_ROOT]) {
        if (!await this.adapter.exists(folder)) {
          try { await this.adapter.mkdir(folder); }
          catch (error) { if (!await this.adapter.exists(folder)) throw error; }
        }
      }
      const receiptPath = `${PURGED_ROOT}/${receipt.id}.json`;
      assertPhysicalPath(this.adapter.getBasePath?.(), receiptPath);
      ensure(!await this.adapter.exists(receiptPath), "UUID collision: no file was overwritten. Retry the action.");
      // The receipt goes first: if a removal fails, the receipt still hides every remaining event of these records.
      await this.adapter.write(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
      for (const key of keys) {
        for (const event of this.records.get(key)?.history || []) {
          for (const root of [ROOT, LEGACY_ROOT]) {
            const path = `${root}/${event.id}.json`;
            assertPhysicalPath(this.adapter.getBasePath?.(), path, { allowHiddenRoots: [".orbit-collab"] });
            if (await this.adapter.exists(path)) await this.adapter.remove(path);
          }
        }
      }
      await this.load();
      return keys;
    });
  }
}

module.exports = { Journal, newId, validLogin, loginFromEmail, readIdentity, safeNotePath, parseDecisionBlock, tallyDecision,
  STATUSES, PRIORITIES, project, validateFields, receiptEnvelope, ROOT, LEGACY_ROOT, PURGED_ROOT, PURGEABLE };
