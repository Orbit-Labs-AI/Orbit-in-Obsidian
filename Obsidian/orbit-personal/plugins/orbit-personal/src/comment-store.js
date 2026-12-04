"use strict";

const { place, recordPath, monthFolder } = require("../../../core/store-layout");
const { newId } = require("../../../core/constants");
const { validateAnchor } = require("../../../../orbit-core/collab/comment-anchor");
const { validateOrigin, validateRange } = require("../../../../orbit-core/collab/comment-records");
const { validateAuthors, validateAgent, agentAuthored } = require("../../../../orbit-core/collab/agent-identity");

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
const PERSON = "me";
const EVENT_KEYS = "at,entity,entityId,id,parents,patch,schema";
const FIELDS = Object.freeze(["documentId", "parentId", "anchor", "text", "resolved", "deleted", "authors", "agent", "origin", "range"]);
const CREATION = Object.freeze(["documentId", "parentId", "origin"]);
const PER_CHANGE = Object.freeze(["authors", "agent"]);
const CHANGES = Object.freeze(["text", "resolved", "deleted", "anchor", "range"]);
const TEXT_MAX = 20000, PARENTS_MAX = 16, EVENT_BYTES = 65536, READ_BATCH = 16;

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isoTime = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && new Date(value).toISOString() === value;
const order = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const coded = (message, code) => Object.assign(new Error(message), { code });

function validatePatch(patch, { genesis, root }) {
  if (!plain(patch)) throw coded("A comment event needs a patch.", "INVALID_EVENT");
  const keys = Object.keys(patch);
  if (keys.some(key => !FIELDS.includes(key))) throw coded(`A comment event names a field this build does not know: ${keys.filter(key => !FIELDS.includes(key)).join(", ")}.`, "NEWER_BUILD");
  const authors = validateAuthors(patch.authors);
  if (agentAuthored(authors)) validateAgent(patch.agent);
  else if (patch.agent !== undefined) throw coded("Only agent content names an agent.", "INVALID_EVENT");
  if (patch.text !== undefined && (typeof patch.text !== "string" || patch.text.length > TEXT_MAX)) throw coded("A comment's text is a string of at most 20,000 characters.", "INVALID_EVENT");
  for (const key of ["resolved", "deleted"]) if (patch[key] !== undefined && typeof patch[key] !== "boolean") throw coded(`${key} is true or false.`, "INVALID_EVENT");
  if (patch.anchor !== undefined) validateAnchor(patch.anchor);
  if (patch.range !== undefined) validateRange(patch.range);
  if (genesis) {
    if (typeof patch.text !== "string" || !patch.text.trim()) throw coded("A new comment needs its text.", "INVALID_EVENT");
    if (!ID.test(patch.documentId || "")) throw coded("A comment names its thread.", "INVALID_EVENT");
    validateOrigin(patch.origin);
    if (root ? Boolean(patch.parentId) || !patch.anchor : !ID.test(patch.parentId || "") || patch.anchor !== undefined || patch.range !== undefined) throw coded("A thread starts with an anchor; a reply names its parent and no anchor.", "INVALID_EVENT");
    if (patch.range !== undefined && patch.anchor?.kind !== "range") throw coded("Only a range anchor carries a range.", "INVALID_EVENT");
  } else {
    if (CREATION.some(key => patch[key] !== undefined)) throw coded("A later change keeps the thread, the parent and the origin of a comment.", "INVALID_EVENT");
    if (!CHANGES.some(key => patch[key] !== undefined)) throw coded("A later change changes something.", "INVALID_EVENT");
  }
  return patch;
}

function validateEvent(value) {
  if (!plain(value) || Object.keys(value).sort().join(",") !== EVENT_KEYS || value.schema !== 1 || value.entity !== "comment") throw coded("Not a comment event of this build.", value?.schema > 1 ? "NEWER_BUILD" : "INVALID_EVENT");
  if (!ID.test(value.id) || !ID.test(value.entityId) || !isoTime(value.at)) throw coded("A comment event needs IDs and a time.", "INVALID_EVENT");
  if (!Array.isArray(value.parents) || value.parents.length > PARENTS_MAX || value.parents.some(parent => !ID.test(parent)) || new Set(value.parents).size !== value.parents.length) throw coded("A comment event names its parents by ID.", "INVALID_EVENT");
  const genesis = value.parents.length === 0;
  validatePatch(value.patch, { genesis, root: genesis && value.patch?.documentId === value.entityId });
  return value;
}

function topological(events) {
  const byId = new Map(events.map(event => [event.id, event])), indegree = new Map(), children = new Map();
  for (const event of events) { indegree.set(event.id, 0); children.set(event.id, []); }
  for (const event of events) for (const parent of event.parents) if (byId.has(parent)) { indegree.set(event.id, indegree.get(event.id) + 1); children.get(parent).push(event); }
  const ready = events.filter(event => indegree.get(event.id) === 0).sort(order), out = [];
  while (ready.length) {
    const next = ready.shift(); out.push(next);
    for (const child of children.get(next.id)) { indegree.set(child.id, indegree.get(child.id) - 1); if (indegree.get(child.id) === 0) { ready.push(child); ready.sort(order); } }
  }
  return { out, children };
}

function fold(entityId, events) {
  const genesis = events.filter(event => event.parents.length === 0);
  const ids = new Set(events.map(event => event.id));
  const missing = events.flatMap(event => event.parents.filter(parent => !ids.has(parent)));
  if (genesis.length !== 1 || missing.length) return { id: entityId, held: genesis.length > 1 ? "ambiguous-creation" : missing.length ? "missing-parent" : "no-creation", events };
  const { out, children } = topological(events);
  if (out.length !== events.length) return { id: entityId, held: "cycle", events };
  const root = genesis[0].patch.documentId === entityId, valuesAt = new Map(), conflicts = {};
  if (!root && events.some(event => event.parents.length && ["anchor", "range", "resolved"].some(key => event.patch[key] !== undefined))) return { id: entityId, held: "reply-with-thread-field", events };
  for (const event of out) {
    let values;
    if (!event.parents.length) values = { ...event.patch };
    else {
      const parents = event.parents.map(id => valuesAt.get(id));
      values = { ...parents[0] };
      for (const other of parents.slice(1)) for (const key of CHANGES) if (!same(values[key], other[key])) values[key] = other[key];
      for (const key of CHANGES) if (event.patch[key] !== undefined) values[key] = event.patch[key];
      for (const key of PER_CHANGE) values[key] = parents[0][key];
    }
    valuesAt.set(event.id, values);
  }
  const heads = out.filter(event => children.get(event.id).length === 0);
  const headValues = heads.map(event => valuesAt.get(event.id));
  const values = { ...headValues[headValues.length - 1] };
  for (const key of CHANGES) {
    const seen = [...new Map(headValues.map(value => [JSON.stringify(value[key] ?? null), value[key]])).values()];
    if (heads.length > 1 && seen.length > 1) conflicts[key] = seen;
  }
  values.owner = PERSON; values.resolved = Boolean(values.resolved); values.deleted = Boolean(values.deleted); values.parentId = values.parentId || "";
  if (!root) delete values.anchor;
  return { id: entityId, values, history: out.map(event => ({ id: event.id, at: event.at, actor: PERSON, parents: [...event.parents], patch: event.patch })), heads: heads.map(event => event.id).sort(), conflicts };
}

class CommentStore {
  constructor(app, { onChange = () => {}, logger = null, now = () => new Date() } = {}) {
    this.app = app; this.onChange = onChange; this.logger = logger; this.now = now;
    this.files = new Map(); this.events = new Map(); this.records = new Map(); this.held = new Map(); this.setAside = new Map();
    this.loaded = false; this.loading = null; this.revision = 0; this.writes = Promise.resolve();
  }
  get adapter() { return this.app.vault.adapter; }
  owns(path) { return typeof path === "string" && path.startsWith(`${place("comments")}/`); }
  load() { return (this.loading ||= this.readAll().then(() => { this.loaded = true; })); }
  async readAll() {
    const adapter = this.adapter, root = place("comments");
    if (!(await adapter.exists(root))) return;
    const months = (await adapter.list(root)).folders.filter(folder => monthFolder(folder.slice(folder.lastIndexOf("/") + 1)));
    const paths = [];
    for (const month of months) for (const path of (await adapter.list(month)).files) if (FILE.test(path.slice(path.lastIndexOf("/") + 1))) paths.push(path);
    for (let index = 0; index < paths.length; index += READ_BATCH) await Promise.all(paths.slice(index, index + READ_BATCH).map(path => this.readFile(path)));
    this.rebuild([...new Set([...this.events.values()].map(event => event.entityId))]);
  }
  async readFile(path) {
    let event = null;
    try {
      const text = await this.adapter.read(path);
      if (text.length > EVENT_BYTES) throw coded("A comment event is at most 64 KiB.", "INVALID_EVENT");
      event = validateEvent(JSON.parse(text));
      if (`${event.id}.json` !== path.slice(path.lastIndexOf("/") + 1)) throw coded("A comment event's file is named by its ID.", "INVALID_EVENT");
    } catch (error) {
      this.setAside.set(path, { path, reason: error?.code || "INVALID_EVENT" });
      this.logger?.warn?.("comments.event-set-aside", { path, reason: error?.code || error?.name || "Error" });
      this.dropFile(path);
      return null;
    }
    this.setAside.delete(path);
    const known = this.events.get(event.id);
    if (known && !same(known, event)) { this.setAside.set(path, { path, reason: "DUPLICATE_ID" }); return null; }
    this.files.set(path, event.id); this.events.set(event.id, event);
    return event;
  }
  dropFile(path) {
    const id = this.files.get(path);
    if (!id) return null;
    this.files.delete(path);
    const event = this.events.get(id);
    if (event && ![...this.files.values()].includes(id)) this.events.delete(id);
    return event?.entityId || null;
  }
  rebuild(entityIds) {
    for (const entityId of entityIds) {
      const events = [...this.events.values()].filter(event => event.entityId === entityId);
      this.records.delete(entityId); this.held.delete(entityId);
      if (!events.length) continue;
      const record = fold(entityId, events);
      if (record.held) this.held.set(entityId, record); else this.records.set(entityId, record);
    }
    this.revision++;
  }
  async fileChanged(path, removed = false, { reread = false } = {}) {
    if (!this.owns(path) || !this.loaded) return false;
    if (!removed && !reread && this.files.has(path)) return false;
    const before = this.files.get(path) ? this.events.get(this.files.get(path))?.entityId : null;
    const entity = removed ? this.dropFile(path) : (await this.readFile(path))?.entityId || null;
    const touched = [...new Set([before, entity].filter(Boolean))];
    if (!touched.length && !removed) return false;
    this.rebuild(touched);
    this.onChange({ entities: touched });
    return true;
  }
  get(id) { return this.records.get(id) || null; }
  list() { return [...this.records.values()]; }
  async append(entityId, patch, { parents = [] } = {}) {
    const run = async () => {
      const at = this.now().toISOString(), id = newId();
      const event = validateEvent({ schema: 1, id, entity: "comment", entityId, at, parents: [...parents], patch });
      const path = recordPath(1, "comments", id, at), folder = path.slice(0, path.lastIndexOf("/")), temporary = `${folder}/.${id}.json.part`;
      await ensureFolder(this.adapter, folder);
      const text = `${JSON.stringify(event, null, 2)}\n`;
      await this.adapter.write(temporary, text);
      try { await this.adapter.rename(temporary, path); }
      catch (error) { try { await this.adapter.remove(temporary); } catch {} throw error; }
      this.files.set(path, id); this.events.set(id, event);
      this.rebuild([entityId]);
      this.onChange({ entities: [entityId] });
      return event;
    };
    const next = this.writes.then(run, run);
    this.writes = next.catch(() => {});
    return next;
  }
}

async function ensureFolder(adapter, path) {
  let current = "";
  for (const part of String(path).split("/").filter(Boolean)) {
    current = current ? `${current}/${part}` : part;
    if (await adapter.exists(current)) continue;
    try { await adapter.mkdir(current); } catch (error) { if (!(await adapter.exists(current))) throw error; }
  }
}

module.exports = { CommentStore, PERSON, FIELDS, validateEvent, validatePatch, fold, coded };
