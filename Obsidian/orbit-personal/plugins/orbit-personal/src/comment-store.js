"use strict";
const { place, recordPath, monthFolder, ensureFolder } = require("../../../core/store-layout");
const { newId } = require("../../../core/constants");
const { validateAnchor, anchorHash } = require("../../../../orbit-core/collab/comment-anchor");
const { validateOrigin, validateRange } = require("../../../../orbit-core/collab/comment-records");
const { validateAuthors, validateAgent, agentAuthored } = require("../../../../orbit-core/collab/agent-identity");
const { storeRetry } = require("../../../../orbit-core/storage/store-retry");

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
const PERSON = "me", EVENT_KEYS = "at,entity,entityId,id,parents,patch,schema";
const FIELDS = Object.freeze(["documentId", "parentId", "anchor", "text", "resolved", "deleted", "authors", "agent", "origin", "range"]);
const CREATION = Object.freeze(["documentId", "parentId", "origin"]);
const CHANGES = Object.freeze(["text", "resolved", "deleted", "anchor", "range"]);
const REVIEWED = Object.freeze(["text", "deleted"]);
const TEXT_MAX = 20000, PARENTS_MAX = 16, EVENT_BYTES = 65536, READ_BATCH = 16;
const LOCKED = Object.freeze(["EBUSY", "EPERM", "EACCES"]), LOCK_WAITS = Object.freeze([50, 200, 600]);

const plain = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isoTime = v => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && new Date(v).toISOString() === v;
const order = (a, b) => (Date.parse(a.at) - Date.parse(b.at)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const coded = (message, code) => Object.assign(new Error(message), { code });

function validatePatch(patch, { genesis, root }) {
  if (!plain(patch)) throw coded("A comment event needs a patch.", "INVALID_EVENT");
  const keys = Object.keys(patch);
  if (keys.some(k => !FIELDS.includes(k))) throw coded(`A comment event names a field this build does not know: ${keys.filter(k => !FIELDS.includes(k)).join(", ")}.`, "NEWER_BUILD");
  const authors = validateAuthors(patch.authors);
  if (agentAuthored(authors)) validateAgent(patch.agent);
  else if (patch.agent !== undefined) throw coded("Only agent content names an agent.", "INVALID_EVENT");
  if (patch.text !== undefined && (typeof patch.text !== "string"
    || patch.text.length > TEXT_MAX)) throw coded("A comment's text is a string of at most 20,000 characters.", "INVALID_EVENT");
  for (const k of ["resolved", "deleted"]) if (patch[k] !== undefined && typeof patch[k] !== "boolean") throw coded(`${k} is true or false.`, "INVALID_EVENT");
  if (patch.anchor !== undefined) validateAnchor(patch.anchor);
  if (patch.range !== undefined) validateRange(patch.range);
  if (genesis) {
    if (typeof patch.text !== "string" || !patch.text.trim()) throw coded("A new comment needs its text.", "INVALID_EVENT");
    if (!ID.test(patch.documentId || "")) throw coded("A comment names its thread.", "INVALID_EVENT");
    validateOrigin(patch.origin);
    if (root ? Boolean(patch.parentId) || !patch.anchor : !ID.test(patch.parentId || "") || patch.anchor !== undefined
      || patch.range !== undefined) throw coded("A thread starts with an anchor; a reply names its parent and no anchor.", "INVALID_EVENT");
    if (patch.range !== undefined && patch.anchor?.kind !== "range") throw coded("Only a range anchor carries a range.", "INVALID_EVENT");
  } else {
    if (CREATION.some(k => patch[k] !== undefined)) throw coded("A later change keeps the thread, the parent and the origin of a comment.", "INVALID_EVENT");
    if (!CHANGES.some(k => patch[k] !== undefined)) throw coded("A later change changes something.", "INVALID_EVENT");
  }
  return patch;
}
function validateEvent(v) {
  if (!plain(v) || Object.keys(v).sort().join(",") !== EVENT_KEYS || v.schema !== 1
    || v.entity !== "comment") throw coded("Not a comment event of this build.", v?.schema > 1 ? "NEWER_BUILD" : "INVALID_EVENT");
  if (!ID.test(v.id) || !ID.test(v.entityId) || !isoTime(v.at)) throw coded("A comment event needs IDs and a time.", "INVALID_EVENT");
  if (!Array.isArray(v.parents) || v.parents.length > PARENTS_MAX || v.parents.some(p => !ID.test(p))
    || new Set(v.parents).size !== v.parents.length) throw coded("A comment event names its parents by ID.", "INVALID_EVENT");
  const genesis = v.parents.length === 0;
  validatePatch(v.patch, { genesis, root: genesis && v.patch?.documentId === v.entityId });
  return v;
}
function topological(events) {
  const byId = new Map(events.map(e => [e.id, e])), indeg = new Map(), children = new Map();
  for (const e of events) { indeg.set(e.id, 0); children.set(e.id, []); }
  for (const e of events) for (const p of e.parents) if (byId.has(p)) { indeg.set(e.id, indeg.get(e.id) + 1); children.get(p).push(e); }
  const ready = events.filter(e => indeg.get(e.id) === 0).sort(order), out = [];
  while (ready.length) {
    const next = ready.shift(); out.push(next);
    for (const c of children.get(next.id)) {
      indeg.set(c.id, indeg.get(c.id) - 1);
      if (indeg.get(c.id) === 0) {
        ready.push(c);
        ready.sort(order);
      } }
  }
  return { out, children };
}
function supersededBy(out) {
  const above = new Map();
  for (const e of out) above.set(e.id, new Set(e.parents.flatMap(p => [p, ...above.get(p)])));
  return (a, b) => above.get(b.id).has(a.id);
}
function rangeOfAnchor({ anchor, range }, out) {
  if (!anchor || !range) return undefined;
  const key = anchorHash(anchor);
  if (range.anchor === key) return range;
  const chosen = out.find(e => e.patch.anchor && anchorHash(e.patch.anchor) === range.anchor)?.patch.anchor;
  return chosen && anchorHash({ ...chosen, path: anchor.path }) === key ? { ...range, anchor: key } : undefined;
}
function fold(entityId, events) {
  const genesis = events.filter(e => e.parents.length === 0), ids = new Set(events.map(e => e.id));
  const missing = events.flatMap(e => e.parents.filter(p => !ids.has(p)));
  if (genesis.length !== 1 || missing.length) return {
    id: entityId, held: genesis.length > 1 ? "ambiguous-creation" : missing.length ? "missing-parent" : "no-creation", events };
  const { out, children } = topological(events);
  if (out.length !== events.length) return { id: entityId, held: "cycle", events };
  const root = genesis[0].patch.documentId === entityId, conflicts = {};
  if (!root && events.some(e => e.parents.length && ["anchor", "range", "resolved"].some(k => e.patch[k] !== undefined))) return {
    id: entityId, held: "reply-with-thread-field", events };
  const heads = out.filter(e => children.get(e.id).length === 0), headIds = heads.map(e => e.id), writers = new Map();
  const superseded = heads.length > 1 || out.some(e => e.parents.length > 1) ? supersededBy(out) : () => false;
  const standing = (field, ids) => {
    const found = [...new Set(ids.map(id => writers.get(id)[field]))];
    return found.filter(w => !found.some(other => superseded(w, other))).sort(order);
  };
  for (const e of out) writers.set(e.id, Object.fromEntries(CHANGES.map(k => [k, !e.parents.length || e.patch[k] !== undefined ? e : standing(k, e.parents).at(-1)])));
  const values = { ...genesis[0].patch };
  for (const k of CHANGES) {
    const found = standing(k, headIds), seen = new Map(found.map(w => [JSON.stringify(w.patch[k] ?? null), { id: w.id, at: w.at, value: w.patch[k] }]));
    values[k] = found.at(-1).patch[k];
    if (REVIEWED.includes(k) && seen.size > 1) conflicts[k] = [...seen.values()];
  }
  if (heads.length > 1 && values.deleted && !conflicts.deleted) {
    const removed = standing("deleted", headIds).at(-1), kept = standing("text", headIds).find(w => w !== removed && !superseded(w, removed) && !superseded(removed, w));
    if (kept) conflicts.deleted = [{ id: kept.id, at: kept.at, value: false }, { id: removed.id, at: removed.at, value: true }];
  }
  const range = rangeOfAnchor(values, out);
  if (range) values.range = range; else delete values.range;
  values.owner = PERSON;
  values.resolved = Boolean(values.resolved);
  values.deleted = Boolean(values.deleted);
  values.parentId = values.parentId || "";
  if (!root) delete values.anchor;
  return { id: entityId, values, history: out.map(e => ({ id: e.id, at: e.at, actor: PERSON, parents: [...e.parents], patch: e.patch })),
    heads: heads.map(e => e.id).sort(), conflicts };
}

class CommentStore {
  constructor(app, { onChange = () => {}, logger = null, now = () => new Date() } = {}) {
    Object.assign(this, { app, onChange, logger, now, files: new Map(), events: new Map(), byEntity: new Map(), records: new Map(),
      rootIds: new Set(), repliesByRoot: new Map(), held: new Map(), setAside: new Map(), arrived: new Map(), unread: new Set(),
      disposed: false, loaded: false, loading: null, revision: 0, writes: Promise.resolve(), sleep: ms => new Promise(done => setTimeout(done, ms)) });
    this.retry = storeRetry(() => this.readAgain());
  }
  get adapter() { return this.app.vault.adapter; }
  owns(p) {
    const prefix = `${place("comments")}/`;
    if (typeof p !== "string" || !p.startsWith(prefix)) return false;
    const parts = p.slice(prefix.length).split("/");
    return parts.length === 2 && monthFolder(parts[0]) && FILE.test(parts[1]);
  }
  load() { return (this.loading ||= this.readAll().then(() => this.catchUp()).catch(err => { this.loading = null; throw err; })); }
  async catchUp() {
    this.loaded = true;
    const arrived = [...this.arrived];
    this.arrived.clear();
    for (const [p, removed] of arrived) await this.fileChanged(p, removed, { reread: true });
  }
  async readAgain() {
    for (const p of [...this.unread]) await this.fileChanged(p, false, { reread: true });
    if (!this.unread.size) this.retry.reset();
  }
  dispose() { this.disposed = true; this.retry.reset(); this.unread.clear(); }
  indexEvent(event) {
    this.events.set(event.id, event);
    let set = this.byEntity.get(event.entityId);
    if (!set) { set = new Set(); this.byEntity.set(event.entityId, set); }
    set.add(event.id);
  }
  unindexEvent(event) {
    this.events.delete(event.id);
    const set = this.byEntity.get(event.entityId);
    if (set) { set.delete(event.id); if (!set.size) this.byEntity.delete(event.entityId); }
  }
  async readAll() {
    const adapter = this.adapter, root = place("comments");
    if (!(await adapter.exists(root))) return;
    const months = (await adapter.list(root)).folders.filter(f => monthFolder(f.slice(f.lastIndexOf("/") + 1)));
    const paths = [];
    for (const m of months) for (const p of (await adapter.list(m)).files) if (FILE.test(p.slice(p.lastIndexOf("/") + 1))) paths.push(p);
    for (let i = 0; i < paths.length; i += READ_BATCH) await Promise.all(paths.slice(i, i + READ_BATCH).map(p => this.readFile(p)));
    this.rebuild([...this.byEntity.keys()]);
  }
  async notRead(p, error) {
    const there = await this.adapter.exists(p).catch(() => true), known = this.events.get(this.files.get(p)) || null;
    if (!there) this.unread.delete(p);
    else if (!this.disposed) {
      if (!this.unread.has(p)) this.logger?.warn?.("comments.event-unread", { path: p, reason: error?.code || error?.name || "Error" });
      this.unread.add(p);
      if (!known) this.setAside.set(p, { path: p, reason: error?.code || "UNREADABLE" });
      this.retry.schedule();
    }
    return known;
  }
  async readFile(p) {
    let event = null, entityId = "", text;
    try { text = await this.adapter.read(p); } catch (error) { return this.notRead(p, error); }
    this.unread.delete(p);
    try {
      if (text.length > EVENT_BYTES) throw coded("A comment event is at most 64 KiB.", "INVALID_EVENT");
      const value = JSON.parse(text);
      if (typeof value?.entityId === "string") entityId = value.entityId;
      event = validateEvent(value);
      if (`${event.id}.json` !== p.slice(p.lastIndexOf("/") + 1)) throw coded("A comment event's file is named by its ID.", "INVALID_EVENT");
    } catch (error) {
      this.setAside.set(p, { path: p, reason: error?.code || "INVALID_EVENT", ...(entityId ? { entityId } : {}) });
      this.logger?.warn?.("comments.event-set-aside", { path: p, reason: error?.code || error?.name || "Error" });
      this.dropFile(p);
      return null;
    }
    this.setAside.delete(p);
    const known = this.events.get(event.id);
    if (known && !same(known, event)) { this.setAside.set(p, { path: p, reason: "DUPLICATE_ID", entityId: event.entityId }); return null; }
    this.files.set(p, event.id);
    this.indexEvent(event);
    return event;
  }
  dropFile(p) {
    const id = this.files.get(p);
    if (!id) return null;
    this.files.delete(p);
    const event = this.events.get(id);
    if (event && ![...this.files.values()].includes(id)) this.unindexEvent(event);
    return event?.entityId || null;
  }
  unindexRecord(id) {
    const prev = this.records.get(id);
    if (!prev) return;
    this.rootIds.delete(id);
    const docId = prev.values?.documentId;
    if (docId && docId !== id) {
      const reps = this.repliesByRoot.get(docId);
      if (reps) { reps.delete(id); if (!reps.size) this.repliesByRoot.delete(docId); }
    }
    this.records.delete(id);
  }
  rebuild(entityIds) {
    for (const entityId of entityIds) {
      this.unindexRecord(entityId);
      this.held.delete(entityId);
      const ids = this.byEntity.get(entityId);
      if (!ids || !ids.size) continue;
      const events = [];
      for (const eid of ids) { const ev = this.events.get(eid); if (ev) events.push(ev); }
      if (!events.length) continue;
      const record = fold(entityId, events);
      if (record.held) this.held.set(entityId, record);
      else {
        this.records.set(entityId, record);
        const docId = record.values.documentId;
        if (docId === entityId && !record.values.parentId) this.rootIds.add(entityId);
        else if (docId && docId !== entityId) {
          let reps = this.repliesByRoot.get(docId);
          if (!reps) { reps = new Set(); this.repliesByRoot.set(docId, reps); }
          reps.add(entityId);
        }
      }
    }
    this.revision++;
  }
  async fileChanged(p, removed = false, { reread = false } = {}) {
    if (!this.owns(p) || this.disposed) return false;
    if (!this.loaded) { if (this.loading) this.arrived.set(p, removed); return false; }
    if (!removed && !reread && this.files.has(p)) return false;
    if (removed) { this.setAside.delete(p); this.unread.delete(p); }
    const before = this.files.get(p) ? this.events.get(this.files.get(p))?.entityId : null;
    const entity = removed ? this.dropFile(p) : (await this.readFile(p))?.entityId || null;
    const touched = [...new Set([before, entity].filter(Boolean))];
    if (!touched.length && !removed) return false;
    this.rebuild(touched);
    this.onChange({ entities: touched });
    return true;
  }
  get(id) { return this.records.get(id) || null; }
  list() { return [...this.records.values()]; }
  roots() { const out = []; for (const id of this.rootIds) { const r = this.records.get(id); if (r) out.push(r); } return out; }
  repliesOf(rootId) {
    const ids = this.repliesByRoot.get(rootId);
    if (!ids) return [];
    const out = [];
    for (const id of ids) { const r = this.records.get(id); if (r) out.push(r); }
    return out;
  }
  enqueueWrite(run) {
    const next = this.writes.then(run, run);
    this.writes = next.catch(() => {});
    return next;
  }
  append(entityId, patch, { parents = [] } = {}) {
    return this.enqueueWrite(() => this.writeEvent(entityId, patch, parents));
  }
  create(entityId, patch) {
    return this.enqueueWrite(async () => { if (!this.byEntity.has(entityId)) await this.writeEvent(entityId, patch, []); });
  }
  async putInPlace(tmp, p) {
    for (const wait of [...LOCK_WAITS, 0]) {
      try { await this.adapter.rename(tmp, p); return; }
      catch (error) { if (!wait || !LOCKED.includes(error?.code)) throw error; }
      await this.sleep(wait);
    }
  }
  async writeEvent(entityId, patch, parents) {
    const at = this.now().toISOString(), id = newId();
    const event = validateEvent({ schema: 1, id, entity: "comment", entityId, at, parents: [...parents], patch });
    const p = recordPath(1, "comments", id, at), folder = p.slice(0, p.lastIndexOf("/")), tmp = `${folder}/.${id}.json.part`;
    await ensureFolder({ adapter: this.adapter }, folder);
    try {
      await this.adapter.write(tmp, `${JSON.stringify(event, null, 2)}\n`);
      await this.putInPlace(tmp, p);
    } catch (error) { try { await this.adapter.remove(tmp); } catch {} throw error; }
    this.files.set(p, id);
    this.indexEvent(event);
    this.rebuild([entityId]);
    this.onChange({ entities: [entityId] });
    return event;
  }
}
module.exports = { CommentStore, PERSON, FIELDS, validateEvent, validatePatch, fold, coded };
