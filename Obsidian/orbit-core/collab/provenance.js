"use strict";

const { place, within, recordAt } = require("./store-layout");
const { assertPhysicalPath } = require("../storage/vault-paths");
const { FIELDS, iso, validLogin, validId, isUuid } = require("./core-constants");
const { normalizeAgent, normalizeAuthors, authorsFor } = require("./agent-identity");
const { validateOrigin, validateRange } = require("./comment-origin");

const PROVENANCE_ROOT_OF = () => place("provenance");
const PROVENANCE_PACKS_OF = () => place("provenancePacks");
const PACK_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.json$/, MAX_PACK_BYTES = 8388608, PACK_CACHE = 4;
const PROVENANCE_SCHEMA = 1, MAX_BYTES = 16384, READ_BATCH = 16;
const REQUIRED = Object.freeze(["actor", "at", "authors", "entity", "entityId", "event", "schema"]);
const OPTIONAL = Object.freeze(["agent", "origin", "range"]);
const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.json$/;
const INVALID = "Invalid provenance record.";
const has = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function provenancePath(event, at) {
  return recordAt("provenance", event, at);
}

function validateProvenance(value, path = "") {
  const fail = () => { throw new Error(INVALID); };
  if (!plain(value)) fail();
  const keys = Object.keys(value);
  if (!REQUIRED.every(key => has(value, key)) || !keys.every(key => REQUIRED.includes(key) || OPTIONAL.includes(key)) || !OPTIONAL.some(key => has(value, key))) fail();
  if (value.schema !== PROVENANCE_SCHEMA || !isUuid(value.event) || !has(FIELDS, value.entity) || !validLogin(value.actor) || !iso(value.at)) fail();
  try { if (!validId(value.entity, value.entityId)) fail(); } catch { fail(); }
  if (has(value, "agent")) { const agent = normalizeAgent(value.agent); if (!agent || agent.harness !== value.agent.harness || agent.model !== value.agent.model) fail(); }
  const authors = normalizeAuthors(value.authors), expected = authorsFor(value.actor, has(value, "agent") ? value.agent : null);
  if (!authors || authors.length !== value.authors.length || !authors.every((login, index) => login === value.authors[index] && login === expected[index]) || authors.length !== expected.length) fail();
  if ((has(value, "origin") || has(value, "range")) && value.entity !== "comment") fail();
  if (has(value, "origin")) validateOrigin(value.origin);
  if (has(value, "range")) validateRange(value.range);
  if (path && path !== provenancePath(value.event, value.at)) fail();
  return value;
}

function makeProvenance(event, { agent = null, origin = null, range = null } = {}) {
  const known = agent ? normalizeAgent(agent) : null;
  if (agent && !known) throw new Error(INVALID);
  const value = { schema: PROVENANCE_SCHEMA, event: event.id, entity: event.entity, entityId: event.entityId, actor: event.actor, at: event.at, authors: [...authorsFor(event.actor, known)] };
  if (known) value.agent = { harness: known.harness, model: known.model };
  if (origin) value.origin = origin;
  if (range) value.range = range;
  return validateProvenance(value);
}

function provenanceFor(extra) {
  if (!extra || (!extra.agent && !extra.origin && !extra.range)) return null;
  return event => makeProvenance(event, extra);
}

class ProvenanceStore {
  constructor(app, { onChange = () => {}, onError = () => {} } = {}) {
    this.app = app; this.onChange = onChange; this.onError = onError;
    this.entries = new Map(); this.waiting = new Map(); this.disposed = false; this.version = 0;
    this.packIndex = null; this.packBodies = new Map();
  }
  packs() {
    if (!this.packIndex) {
      this.packIndex = (async () => {
        const index = new Map(), folder = PROVENANCE_PACKS_OF();
        if (this.disposed || !await this.adapter.exists(folder)) return index;
        for (const path of (await this.adapter.list(folder)).files || []) {
          if (!PACK_FILE.test(path.slice(folder.length + 1))) continue;
          const body = await this.packBody(path);
          for (const record of body?.records || []) if (record && typeof record.event === "string" && !index.has(record.event)) index.set(record.event, path);
        }
        return index;
      })().catch(error => { try { this.onError(error, PROVENANCE_PACKS_OF()); } catch {} this.packIndex = null; return new Map(); });
    }
    return this.packIndex;
  }
  async packBody(path) {
    if (this.packBodies.has(path)) { const body = this.packBodies.get(path); this.packBodies.delete(path); this.packBodies.set(path, body); return body; }
    let body = null;
    try {
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      const stat = typeof this.adapter.stat === "function" ? await this.adapter.stat(path) : null;
      if (stat && !(stat.size <= MAX_PACK_BYTES)) throw new Error("Provenance pack too large.");
      const value = JSON.parse(await this.adapter.read(path));
      body = value && Array.isArray(value.records) && value.pack === path.slice(path.lastIndexOf("/") + 1, -5) ? value : null;
    } catch (error) { try { this.onError(error, path); } catch {} body = null; }
    this.packBodies.set(path, body);
    while (this.packBodies.size > PACK_CACHE) this.packBodies.delete(this.packBodies.keys().next().value);
    return body;
  }
  async packed(eventId, at) {
    const path = (await this.packs()).get(eventId);
    if (!path || this.disposed) return null;
    const record = (await this.packBody(path))?.records.find(item => item?.event === eventId) || null;
    if (!record) return null;
    try { const value = validateProvenance(record); return value.at === at ? Object.freeze(value) : null; } catch { return null; }
  }
  get adapter() { return this.app.vault.adapter; }
  get(eventId) { const entry = this.entries.get(eventId); return entry ? entry.value : undefined; }
  known(eventId) { return this.entries.has(eventId); }
  async read(eventId, at) {
    if (this.disposed) return null;
    const path = provenancePath(eventId, at);
    try {
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      if (typeof this.adapter.exists === "function" && !await this.adapter.exists(path)) return await this.packed(eventId, at);
      const stat = typeof this.adapter.stat === "function" ? await this.adapter.stat(path) : null;
      if (stat && !(stat.size <= MAX_BYTES)) throw new Error("Provenance record too large.");
      const raw = await this.adapter.read(path);
      if (raw.length > MAX_BYTES) throw new Error("Provenance record too large.");
      const value = validateProvenance(JSON.parse(raw), path);
      return value.event === eventId && value.at === at ? Object.freeze(value) : null;
    } catch (error) {
      if (error?.code !== "ENOENT") { try { this.onError(error, path); } catch {} }
      return null;
    }
  }
  load(events) {
    const wanted = (events || []).filter(event => event && isUuid(event.id) && iso(event.at) && !this.entries.has(event.id));
    if (!wanted.length || this.disposed) return Promise.resolve(false);
    const jobs = [];
    for (let index = 0; index < wanted.length; index += READ_BATCH) jobs.push(wanted.slice(index, index + READ_BATCH));
    return (async () => {
      let found = false;
      for (const batch of jobs) {
        await Promise.all(batch.map(async event => {
          if (this.entries.has(event.id)) return;
          let pending = this.waiting.get(event.id);
          if (!pending) { pending = this.read(event.id, event.at); this.waiting.set(event.id, pending); }
          const value = await pending;
          this.waiting.delete(event.id);
          if (this.disposed) return;
          this.entries.set(event.id, { value, at: event.at });
          if (value) { found = true; this.version++; }
        }));
        if (this.disposed) return false;
      }
      return found;
    })();
  }
  remember(value) {
    if (this.disposed || !value) return;
    this.entries.set(value.event, { value: Object.freeze(value), at: value.at }); this.version++;
  }
  changed(path, removed = false) {
    const root = PROVENANCE_ROOT_OF(), packs = PROVENANCE_PACKS_OF();
    if (this.disposed || typeof path !== "string") return;
    if (within(path, packs)) {
      this.packIndex = null; this.packBodies.delete(path);
      for (const [id, entry] of this.entries) if (!entry.value) this.entries.delete(id);
      this.version++;
      try { this.onChange(); } catch {}
      return;
    }
    if (!within(path, root)) return;
    const match = FILE.exec(path.slice(path.lastIndexOf("/") + 1));
    if (!match) return;
    const entry = this.entries.get(match[1]);
    if (!entry) return;
    this.entries.delete(match[1]); this.version++;
    if (removed && !entry.value) return;
    void this.load([{ id: match[1], at: entry.at }]).then(found => { if (found || removed || entry.value) { try { this.onChange(); } catch {} } }, () => {});
  }
  dispose() { this.disposed = true; this.entries.clear(); this.waiting.clear(); this.packIndex = null; this.packBodies.clear(); this.version++; }
}

module.exports = { PROVENANCE_SCHEMA, provenancePath, validateProvenance, makeProvenance, provenanceFor, ProvenanceStore };
Object.defineProperty(module.exports, "PROVENANCE_ROOT", { get: PROVENANCE_ROOT_OF, enumerable: true });
