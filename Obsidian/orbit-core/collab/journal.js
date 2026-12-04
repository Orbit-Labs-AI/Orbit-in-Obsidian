"use strict";

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const paths = require("node:path");
const { newId, isUuid } = require("../runtime/ids");
const { loginFromEmail } = require("../runtime/login");
const { frameBatched } = require("../runtime/schedule");
const { assertPhysicalPath } = require("../storage/vault-paths");
const { monthFolder } = require("../storage/store-layout");
const { currentLayout, within, recordAt, recordName, place } = require("./store-layout");
const coreConst = require("./core-constants");
const { assertCanEdit, canEdit } = require("./permissions");
const tallyMod = require("./decisions-tally");
const packMod = require("./pack");
const { gitIgnores } = require("../node/git-ignores");

const {
  ROOT_OF, LEGACY_ROOT, PURGED_OF, PURGEABLE, FLAGS_OF, FLAGGABLE, ADMIN_OF, PACKS_OF,
  DECISION_FORMAT, EDITING_OFF, ARCHIVED, ADMIN_WORDS, ADMIN_RECEIPT_SKIPPED, eventPath, parentOf,
  VERSION, MAX_ACTIVE_EVENTS, MAX_SAFE_EVENTS, MAX_RECORD_EVENTS, MAX_BYTES, MAX_PACK_EVENTS, MAX_PACK_BYTES, MAX_INDEX_BYTES, DAY,
  PACK_MISSING, INVALID_REQUEST, ACTIVE_FULL, RECORD_FULL, RECORD_LEFT_OUT, PACK_SKIPPED, PACKS_IGNORED,
  FIELDS, DEFINITION, MAX_EXTENSIONS, frozenFields, OPTION_ID,
  has, fieldValue, clone, freeze, READ_BATCH, CACHE_SCHEMA, CACHE_WRITE_MS, VERIFY_MS, VERIFY_SAMPLE_FILES, VERIFY_SAMPLE_EVERY, NONE, inBatches,
  plain, ensure, validLogin, iso, stampAfter, stable, validId,
  validateFields, validateRecord, ADMIN_KINDS, adminReceiptEnvelope, envelope, receiptEnvelope, flagEnvelope,
  teamOf, project,
  isReviewDecision, canTransitionReviewDecision, byId, keyOf, splitKey, namesOf, causalOrder, retireOrder,
} = coreConst;

const {
  validateBallot, definitionChangedAt, voteDeadline, extensionSince, extensionOf,
  decisionState, tiebreakSince, tiebreakOf,
} = tallyMod;

const {
  textBytes, packIndex, packBody, references, refKeys, touchKeys, settleTimes,
} = packMod;

const agentIdentity = () => require("./agent-identity");
let _docAst = null;
const cmpTime = (a, b) => (_docAst ||= require("../markdown/doc-ast")).compareIsoTime(a, b);
let _uStore = null;
const mtimeOf = info => (_uStore ||= require("../storage/unified-store")).statMtimeMs(info);
let _gitHist = null;
const gitHist = () => (_gitHist ||= require("../node/git-history"));

const JOURNAL_OPTIONS = Object.freeze([
  "adapter", "actor", "onChange", "externalTask", "externalDocument", "fileStat", "limits", "checkIgnore", "team", "isAdmin",
  "logger", "configDir", "storeEvents", "nextFrame",
]);
const AUTHORS_MANAGED = "Supply changed fields only; owner and authors are managed by identity.";
const NEED_IDENTITY = "Configure and refresh a GitHub noreply identity before writing.";
const ITEM_GONE = "This item no longer exists. Refresh to see the current list.";
const JOURNAL_FILE = /^[0-9a-f-]{36}\.json$/;
const PACK_FILE = /^[0-9a-f-]{36}(?:\.index)?\.json$/;
const PACK_TEMPORARY = /^[0-9a-f-]{36}(?:\.index)?\.json\.tmp$/;
const UNLISTED_FILES = Object.freeze(["README.md", ".DS_Store"]);
const NESTED_RECEIPTS = "Unexpected nested deletion-receipt folder. Preserve it and inspect before writing.";
const NESTED_FLAGS = "Unexpected nested flag folder. Preserve it and inspect before writing.";
const NESTED_PACKS = "Unexpected nested history pack folder. Preserve it and inspect before writing.";
const NESTED_ADMIN = "Unexpected nested admin receipt folder.";
const NESTED_EVENTS = "Unexpected nested journal folder. Preserve it and inspect before writing.";
const UNEXPECTED_EVENT_NAME = "Unexpected journal filename; keep conflicting files for review.";
const UNEXPECTED_FLAG_NAME = "Unexpected flag filename; keep it for review.";
const UNEXPECTED_PACK_NAME = "Unexpected history pack filename; keep it for review.";
const HELD_NEWER = "Written by a newer Orbit build; update Orbit on this device to read it.";
const NOT_ENTITLED = "Written in the name of someone who may not change this record; set aside, the record stays as it was.";
const ADDED_BY_MAX = 100;
const HELD_REFUSAL = "This item cannot be changed on this device until Orbit is updated or its files are repaired";
const ENVELOPE_KEYS = new Set(["schema", "id", "entity", "entityId", "actor", "at", "parents", "patch", "admin"]);
const FLAG_KEYS = new Set(["schema", "id", "actor", "at", "flag", "entities", "choice"]);
const LEGACY_LISTING = Object.freeze({ allowHiddenRoots: [".orbit-collab"] });
const INVALID_REFRESH = "Invalid journal refresh: paths must be a list of store paths.";
const UUID_COLLISION = "UUID collision: no file was overwritten. Retry the action.";
const IDENTITY_CHANGED = "Identity changed before the journal append.";
const DISAGREE = "Event copies disagree; preserve both and review.";

const pushMap = (map, key, val) => {
  let list = map.get(key);
  if (!list) map.set(key, (list = []));
  list.push(val);
};
const addMulti = (map, key, val) => {
  const cur = map.get(key);
  if (cur === undefined) map.set(key, val);
  else if (cur !== val && !(Array.isArray(cur) && cur.includes(val))) map.set(key, [].concat(cur, val));
};
const sameStat = (hit, info) => {
  const m = mtimeOf(info);
  return Boolean(hit && info) && hit.size === info.size && Number.isFinite(m) && hit.mtime === m;
};
const statPair = info => {
  const m = mtimeOf(info);
  return { size: info?.size, mtime: Number.isFinite(m) ? m : undefined };
};
const tempFile = file => `${file}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`;
const jsonLine = value => `${JSON.stringify(value, null, 2)}\n`;

function extensionFlagEnvelope(flag) {
  const keys = "actor,at,deadline,entities,extensions,flag,id,reason,schema,since";
  ensure(plain(flag) && Object.keys(flag).sort().join(",") === keys, "Invalid record flag.");
  ensure(flag.schema === VERSION && isUuid(flag.id) && validLogin(flag.actor) && iso(flag.at) && flag.flag === "extension", "Invalid record flag.");
  ensure(Array.isArray(flag.entities) && flag.entities.length === 1 && Array.isArray(flag.entities[0]) && flag.entities[0].length === 2
    && flag.entities[0][0] === "decision" && validId("decision", flag.entities[0][1]), "A flag must name exactly one record of a supported kind.");
  ensure(iso(flag.deadline) && Number.isInteger(flag.extensions) && flag.extensions >= 1 && flag.extensions <= MAX_EXTENSIONS, "Invalid extension flag.");
  ensure(["empty", "quorum"].includes(flag.reason) && typeof flag.since === "string" && (flag.since === "" || iso(flag.since)), "Invalid extension flag.");
}

function safeKey(entity, entityId) {
  try { return typeof entity === "string" && typeof entityId === "string" && has(FIELDS, entity) && validId(entity, entityId) ? `${entity}/${entityId}` : ""; } catch { return ""; }
}

function newerEvent(value) {
  if (!plain(value)) return false;
  if (Object.keys(value).some(k => !ENVELOPE_KEYS.has(k))) return true;
  if (typeof value.schema === "number" && value.schema > VERSION) return true;
  if (typeof value.entity === "string" && !has(FIELDS, value.entity)) return true;
  return has(FIELDS, value.entity) && plain(value.patch) && Object.keys(value.patch).some(k => k !== "owner" && !FIELDS[value.entity].includes(k));
}

function eventProblem(error, value) {
  const newer = newerEvent(value);
  return {
    kind: newer ? "newer" : "invalid",
    reason: newer ? HELD_NEWER : String(error?.message || error || "Invalid event."),
    key: plain(value) ? safeKey(value.entity, value.entityId) : "",
    actor: plain(value) && typeof value.actor === "string" ? value.actor : "",
    creation: plain(value) && Array.isArray(value.parents) && value.parents.length === 0,
  };
}

function flagProblem(error, value) {
  const listed = plain(value) && Array.isArray(value.entities) && Array.isArray(value.entities[0]) ? value.entities[0] : [];
  const newer = plain(value) && (Object.keys(value).some(k => !FLAG_KEYS.has(k)) || (typeof value.schema === "number" && value.schema > VERSION)
    || (typeof value.flag === "string" && !has(FLAGGABLE, value.flag)));
  return {
    kind: newer ? "newer" : "invalid",
    reason: newer ? HELD_NEWER : String(error?.message || error || "Invalid record flag."),
    key: newer ? safeKey(listed[0], listed[1]) : "",
    actor: plain(value) && typeof value.actor === "string" ? value.actor : "",
  };
}

function entitledBy(kind, id, actor, record, adminCheck = null) {
  if (kind === "ballot") return Boolean(actor) && actor === (/--([^/]+)$/.exec(id)?.[1] || "");
  const values = record?.values || {};
  if (typeof values.owner !== "string" || !values.owner) return true;
  if (actor === values.owner || (typeof adminCheck === "function" && adminCheck(actor))) return true;
  if (kind === "comment" || kind === "reaction") return false;
  return canEdit({ values }, actor);
}

const heldProblem = (message, kind, key = "", actor = "", creation = false) =>
  Object.assign(new Error(message), { held: { kind, reason: message, key, actor, creation } });

function gitOutput(basePath, args) {
  const { resolveGitShim, gitEnv } = gitHist();
  return new Promise(resolve => {
    execFile(resolveGitShim("git"), ["-C", basePath, ...args], { timeout: 5000, maxBuffer: 8192, windowsHide: true, env: gitEnv() },
      (error, stdout) => resolve({ error, stdout }));
  });
}

async function readIdentity(basePath) {
  const [top, email] = await Promise.all([
    gitOutput(basePath, ["rev-parse", "--show-toplevel"]),
    gitOutput(basePath, ["config", "--get", "user.email"]),
  ]);
  if (top.error) throw new Error("Cannot read this vault's Git repository. Git must be installed and the vault must be a repository.");
  const [realTop, realBase] = await Promise.all([
    fs.promises.realpath(paths.resolve(top.stdout.trim())),
    fs.promises.realpath(paths.resolve(basePath)),
  ]);
  ensure(realTop === realBase, "The vault must be the Git repository root.");
  if (email.error && email.error.code !== 1) throw new Error("Git user.email could not be read. No identity was selected.");
  return loginFromEmail(email.stdout);
}

class Journal {
  constructor(options) {
    const unknown = Object.keys(plain(options) ? options : {}).filter(k => !JOURNAL_OPTIONS.includes(k));
    ensure(plain(options) && !unknown.length, `Unknown journal option: ${unknown.join(", ") || "options"}.`);
    const {
      adapter, actor, onChange = () => {}, externalTask = () => false, externalDocument = () => null,
      fileStat = null, limits = {}, checkIgnore = null, team = null, isAdmin = null,
      logger = null, configDir = ".obsidian", storeEvents = false, nextFrame = null,
    } = options;
    Object.assign(this, {
      logger, adapter, actor,
      adminOf: typeof isAdmin === "function" ? isAdmin : () => false,
      storeEvents: storeEvents === true,
      nextFrame: typeof nextFrame === "function" ? nextFrame : null,
      storeEpoch: 0, unnamedEpoch: 0, listingEpoch: -1, stalePaths: new Map(), lastListing: null, forced: null,
      nextWarm: null, warmBatches: new Map(), warmFailures: new Map(), overlays: new WeakMap(), signatureParts: null,
      adminReceipts: new Map(),
      team: typeof team === "function" ? team : () => null,
      onChange, externalTask, externalDocument,
      fileStat: typeof fileStat === "function" ? fileStat : null,
      checkIgnore: typeof checkIgnore === "function" ? checkIgnore : list => gitIgnores(this.adapter.getBasePath?.(), list),
      limits: Object.freeze({ activeEvents: Number.isSafeInteger(limits?.activeEvents) && limits.activeEvents > 0 ? limits.activeEvents : MAX_ACTIVE_EVENTS }),
      records: new Map(), purged: new Set(), receipts: new Map(), hiddenBy: new Map(), hiddenRecords: new Map(),
      flagged: new Map(), diagnostics: [], signature: "",
      queue: Promise.resolve(), loading: Promise.resolve(), cacheQueue: Promise.resolve(), cacheGen: 0,
      looseFiles: new Map(), metaFiles: new Map(), bodies: new Map(), projections: new Map(),
      generations: { loose: 0, meta: 0, thawed: 0, ids: 0, content: 0 },
      loads: 0, lastIds: new Set(), snapshot: null, verified: new WeakMap(), packListing: "", coldCache: null, listed: null,
      configDir: typeof configDir === "string" && configDir ? configDir : ".obsidian",
      cacheGroups: new Map(), cacheLayout: "", cacheListed: false, cacheTimer: null, cacheFailure: "", disposed: false,
      links: new Set(), unverified: 0, verifyTimer: null, verifying: false, counts: { read: 0, cached: 0 },
      copies: new WeakMap(), byKind: null, receiptIndex: null,
      notes: [], passNotes: [], packFailures: new Map(), skippedReceipts: new Set(), thawed: new Set(),
      groups: new Map(), loaded: new Map(), loose: new Map(), rootPaths: new Map(), legacyIds: new Set(),
      packedEvents: new Map(), packedTopics: new Map(), listings: new WeakMap(), packFiles: new Map(), coldTopicInfo: new Map(),
      recordTopics: new Map(), warm: new Set(),
      heldState: { files: [], records: [], ignored: [] }, heldKeys: new Map(), heldRefs: new Set(), heldLogged: new Set(),
      failedFiles: new Map(), heldSignature: "",
      stats: { active: 0, hidden: 0, loose: 0, packs: 0 }, lastLoose: null,
    });
    this.adminCheck = login => this.isAdmin(login);
  }

  serialize(action) {
    const pending = this.queue.then(action);
    this.queue = pending.catch(() => {});
    return pending;
  }
  errors() { return clone(this.diagnostics); }
  held() { return clone(this.heldState); }
  heldRecord(kind, id) { const entry = this.heldIndex?.get(`${kind}/${id}`); return entry ? clone(entry) : null; }
  assertNotHeld(key) {
    const entry = this.heldKeys.get(key);
    ensure(!entry, entry ? `${HELD_REFUSAL}: ${entry.reason}` : "");
  }
  isAdmin(login) { try { return validLogin(login) && this.adminOf(login) === true; } catch { return false; } }
  requireActor() { const actor = this.actor(); ensure(validLogin(actor), NEED_IDENTITY); return actor; }

  authorOf(eventId) {
    const event = this.loaded.get(eventId);
    if (!event || event.admin === true) return "";
    const receipt = this.adminReceipts.get(eventId);
    if (!receipt || !event.parents.length || receipt.entity !== event.entity || receipt.entityId !== event.entityId
      || receipt.at !== event.at || receipt.owner !== event.actor) return "";
    const key = `${event.entity}/${event.entityId}`, record = this.records.get(key) || this.hiddenRecords.get(key);
    return record && record.values.owner === receipt.owner && this.isAdmin(receipt.admin) ? receipt.admin : "";
  }
  revision() {
    if (this.revisionOf?.records !== this.records || this.revisionOf.admin !== this.adminReceipts) {
      this.revisionOf = { records: this.records, admin: this.adminReceipts, value: (this.revisionOf?.value || 0) + 1 };
    }
    return this.revisionOf.value;
  }
  attributed(record) {
    const receipts = this.adminReceipts.size ? this.receiptsOf(`${record.kind}/${record.id}`) : NONE;
    const authors = receipts.map(r => this.authorOf(r.event)), key = authors.join(","), hit = this.copies.get(record);
    if (hit && hit.key === key) return hit.copy;
    const by = new Map();
    receipts.forEach((r, i) => { if (authors[i]) by.set(r.event, authors[i]); });
    const signed = (item, id) => (by.has(id) ? { ...item, by: by.get(id) } : item);
    const history = by.size && Array.isArray(record.history) ? record.history.map(e => signed(e, e.id)) : record.history;
    const conflicts = by.size && record.conflicts
      ? Object.fromEntries(Object.entries(record.conflicts).map(([f, list]) => [f, list.map(i => signed(i, i.event))])) : record.conflicts;
    const copy = freeze({ ...record, history, conflicts });
    this.copies.set(record, { key, copy });
    return copy;
  }
  receiptsOf(key) {
    if (this.receiptIndex?.source !== this.adminReceipts) {
      const map = new Map();
      for (const r of this.adminReceipts.values()) pushMap(map, `${r.entity}/${r.entityId}`, r);
      this.receiptIndex = { source: this.adminReceipts, map };
    }
    return this.receiptIndex.map.get(key) || NONE;
  }
  teamSettings() { try { return teamOf(this.team()); } catch { return teamOf(null); } }
  notices() { return clone([...this.notes, ...this.passNotes]); }
  list(kind) {
    if (this.byKind?.source !== this.records) {
      const map = new Map();
      for (const r of this.records.values()) pushMap(map, r.kind, r);
      this.byKind = { source: this.records, map };
    }
    return (this.byKind.map.get(kind) || NONE).map(r => this.attributed(r));
  }
  get(kind, id) {
    const key = `${kind}/${id}`, record = this.records.get(key);
    if (record) return this.attributed(record);
    if (this.isColdKey(key)) this.queueWarm(key);
    return null;
  }

  queueWarm(key) {
    if (this.diagnostics.length || this.disposed || this.warmBatches.has(key)) return;
    if (this.warmFailures.has(key)) {
      if (this.warmFailures.get(key) === this.packListing) return;
      this.warmFailures.delete(key);
    }
    let batch = this.nextWarm;
    if (!batch) {
      batch = this.nextWarm = { keys: new Set(), cancel: null };
      batch.done = new Promise(resolve => { batch.finish = resolve; });
      batch.cancel = this.scheduleWarm(() => this.startWarm(batch));
    }
    batch.keys.add(key);
    this.warmBatches.set(key, batch);
  }
  scheduleWarm(run) {
    if (this.nextFrame) return this.nextFrame(run);
    const soon = frameBatched(run);
    soon();
    return soon.cancel;
  }
  startWarm(batch) {
    this.serialize(async () => {
      if (this.nextWarm === batch) this.nextWarm = null;
      if (!this.disposed) await this.warmBatch(batch);
    }).catch(e => this.logger?.warn?.("journal.warm-failed", { keys: batch.keys.size, error: e?.message || "Error" }))
      .finally(() => this.endWarm(batch));
  }
  endWarm(batch) {
    if (this.nextWarm === batch) this.nextWarm = null;
    for (const k of batch.keys) if (this.warmBatches.get(k) === batch) this.warmBatches.delete(k);
    batch.finish();
  }
  async warmBatch(batch) {
    if (this.diagnostics.length) return;
    const names = new Set();
    for (const k of batch.keys) for (const n of namesOf(this.recordTopics.get(k))) if (!this.warm.has(n)) names.add(n);
    if (!names.size) return;
    try { await this.thawNames([...names]); }
    catch (error) {
      if (error?.code === "ORBIT_PACK") for (const k of batch.keys) if (this.isColdKey(k)) this.warmFailures.set(k, this.packListing);
      throw error;
    }
  }
  warming(keys) {
    const list = Array.isArray(keys) ? keys.filter(k => typeof k === "string") : [], batches = new Set();
    for (const k of list) { const b = this.warmBatches.get(k); if (b) batches.add(b.done); }
    return Promise.all(batches).then(() => list.every(k => !this.isColdKey(k)));
  }
  isColdKey(key) { return namesOf(this.recordTopics.get(key)).some(n => !this.warm.has(n)); }
  isCold(kind, id) { return this.isColdKey(`${kind}/${id}`); }
  async packedEvent(id, key, batch) {
    if (!this.recordTopics.has(key) && (batch === undefined || batch !== this.packedBatch)) {
      this.packedBatch = batch;
      try { await this.serialize(() => this.catchUp()); } catch {}
    }
    const packs = new Set();
    for (const n of namesOf(this.recordTopics.get(key))) for (const p of this.coldTopicInfo.get(n)?.packs || []) packs.add(p);
    if (!packs.size) return null;
    const { out } = await this.packEvents(new Map([...packs].map(p => [p, new Set([key])])), this.packFiles);
    for (const entry of out.values()) for (const ev of entry.events.get(key) || []) if (ev.id === id) return clone(ev);
    return null;
  }

  storeChanged(list) {
    if (!Array.isArray(list)) { this.unnamedEpoch = ++this.storeEpoch; return true; }
    let stale = false;
    for (const path of list) {
      const file = this.storeFileOf(path);
      if (!file || (!file.owed && this.holds(file.path))) continue;
      stale = true;
      if (file.owed) this.unnamedEpoch = ++this.storeEpoch;
      else this.stalePaths.set(file.path, ++this.storeEpoch);
    }
    return stale;
  }
  holds(path) {
    const hit = this.looseFiles.get(path) || this.metaFiles.get(path);
    const info = hit && this.fileStat ? this.syncStat(path) : undefined;
    return sameStat(hit, info);
  }
  storeFileOf(path) {
    if (typeof path !== "string" || !path) return null;
    const monthly = currentLayout() === 2;
    for (const [placeKey, root] of [["legacy", LEGACY_ROOT], ["events", ROOT_OF()], ["purged", PURGED_OF()], ["flags", FLAGS_OF()], ["packs", PACKS_OF()], ["admin", ADMIN_OF()]]) {
      if (!within(path, root)) continue;
      if (path.length === root.length) return { place: placeKey, owed: true };
      const rest = path.slice(root.length + 1), parts = rest.split("/"), name = parts[parts.length - 1];
      if (UNLISTED_FILES.includes(name) || (placeKey === "admin" && name.startsWith(".")) || (placeKey === "packs" && parts.length === 1 && PACK_TEMPORARY.test(name))) return null;
      const shaped = monthly && (placeKey === "events" || placeKey === "admin") ? parts.length === 2 && monthFolder(parts[0]) : parts.length === 1;
      const named = placeKey === "packs" ? PACK_FILE.test(name) : JOURNAL_FILE.test(name);
      return shaped && named ? { place: placeKey, path: `${root}/${rest}` } : { place: placeKey, owed: true };
    }
    return null;
  }
  layoutKey() { return `${currentLayout()}:${ROOT_OF()}`; }
  incremental() { return Boolean(this.lastListing) && this.lastListing.key === this.layoutKey() && !this.diagnostics.length && this.unnamedEpoch <= this.listingEpoch; }
  reassemblable() { return this.incremental() && Boolean(this.listed) && this.lastLoose?.generation === this.generations.loose; }
  catchUp() {
    if (!this.storeEvents || !this.incremental()) return this.load();
    return this.stalePaths.size ? this.load({ paths: [...this.stalePaths.keys()] }) : Promise.resolve();
  }
  refresh(options = {}) {
    return this.serialize(() => {
      ensure(plain(options) && Object.keys(options).every(k => k === "paths"), INVALID_REFRESH);
      if (options.paths === undefined) return this.load();
      ensure(Array.isArray(options.paths) && options.paths.every(p => typeof p === "string"), INVALID_REFRESH);
      const named = new Set([...options.paths, ...this.stalePaths.keys()]);
      if (named.size) return this.load({ paths: [...named] });
      return this.incremental() ? undefined : this.load();
    });
  }
  load(request = null) {
    const run = this.loading.then(() => this.loadOnce(request));
    this.loading = run.catch(() => {});
    return run;
  }
  async loadOnce(request) {
    const span = this.logger?.span?.("journal.load");
    this.counts = { read: 0, cached: 0 };
    this.loadMode = "listing";
    try { return await this.loadInner(request); }
    finally {
      span?.end({ events: this.loose?.size ?? 0, ...this.counts, trigger: this.loadMode });
      this.scheduleCache();
      this.scheduleVerify();
    }
  }
  async loadInner(request = null) {
    const errors = [], load = ++this.loads, notes = [], epoch = this.storeEpoch;
    let held = { files: [], ignored: [], keys: new Map(), refs: new Set(), pending: [] }, readerHeld = "";
    let purged = new Set(), receipts = new Map(), hiddenBy = new Map(), flagged = new Map(), packs = new Map(), adminReceipts = new Map();
    const team = this.teamSettings(), teamKey = `${team.tieBreaker}:${team.decisionFormat}`;
    const before = { records: this.records, hidden: this.hiddenRecords, parts: this.signatureParts, heldKeys: this.heldKeys };
    let loose = null, next = null, listing = null, mode = "listing";
    try {
      if (request?.reassemble && this.reassemblable()) {
        mode = "warm";
        ({ purged, receipts, hiddenBy, flagged, packs, adminReceipts } = this.listed);
        notes.push(...this.listed.notes);
        held = this.copyHeld(this.listed.held);
        readerHeld = this.heldText(held);
        loose = this.lastLoose;
      } else {
        const layout = this.layoutKey();
        if (layout !== this.cacheLayout) { this.cacheLayout = layout; this.cacheGroups.clear(); this.cacheListed = false; }
        if (Array.isArray(request?.paths) && this.incremental()) listing = await this.listingWith(request.paths);
        if (listing) mode = "paths";
        else { this.links = new Set(); listing = await this.listStore(); }
        this.forced = listing.forced || null;
        try {
          await this.readReceipts(errors, load, listing.purged, receipts, purged, hiddenBy, notes, held);
          await this.readFlags(errors, load, listing.flags, flagged, held);
          await this.readPacks(errors, load, listing.packs, packs, notes, held);
          await this.readAdminReceipts(load, listing, adminReceipts, notes);
          this.sweep(this.metaFiles, load, "meta");
          loose = await this.readLoose(errors, load, [listing.legacy, listing.events], held);
          held.ignored.push(...(listing.ignored || []));
          readerHeld = this.heldText(held);
          if (mode === "listing") this.cacheListed = true;
        } finally { this.releaseCache(); this.forced = null; }
        if (!errors.length) {
          this.listed = { purged, receipts, hiddenBy, flagged, packs, adminReceipts, notes: [...notes], held: this.copyHeld(held) };
          this.lastListing = { key: listing.key, purged: listing.purged, flags: listing.flags, packs: listing.packs, admin: listing.admin, adminError: listing.adminError, legacy: listing.legacy, events: listing.events, ignored: listing.ignored || [] };
        }
        const snap = this.snapshot;
        if (!errors.length && snap && snap.meta === this.generations.meta && snap.loose === this.generations.loose
          && snap.thawed === this.generations.thawed && snap.team === teamKey && snap.readerHeld === readerHeld) {
          this.loadMode = mode;
          this.diagnostics = [];
          this.notes = [...notes, ...snap.notes];
          this.settleRead(mode, epoch, listing.named);
          if (snap.signature !== this.signature) {
            this.signature = snap.signature;
            this.signatureParts = snap.parts;
            this.onChange({ keys: null, places: [] });
          }
          return;
        }
      }
      next = await this.assemble({ purged, flagged, packs, loose, team, held }, errors);
    } catch (error) { errors.push({ path: ROOT_OF(), message: error.message }); }
    this.loadMode = mode;
    const ids = next?.events || new Map();
    let same = ids.size === this.lastIds.size;
    if (same) for (const id of ids.keys()) if (!this.lastIds.has(id)) { same = false; break; }
    if (!same) { this.lastIds = new Set(ids.keys()); this.generations.ids++; }
    const parts = {
      events: `${this.generations.ids}:${this.generations.content}`,
      errors: JSON.stringify(errors.map(({ path, message }) => [path, message])),
      purged: JSON.stringify([...receipts.keys()].sort()),
      flags: JSON.stringify([...flagged.values()].flat().map(f => f.id).sort()),
      packs: JSON.stringify([...packs.keys()].sort()),
      warm: JSON.stringify(next ? [...next.warm].sort() : []),
      team: teamKey,
      admin: JSON.stringify([...adminReceipts.keys()].sort()),
      held: errors.length ? this.signatureParts?.held || "" : this.heldText(held),
    };
    const signature = JSON.stringify(parts);
    this.diagnostics = errors;
    this.notes = [...notes, ...(next?.notes || this.snapshot?.notes || [])];
    if (!errors.length && next) {
      Object.assign(this, {
        records: next.records, purged, receipts, adminReceipts, hiddenBy, hiddenRecords: next.hidden, flagged,
        groups: next.groups, loaded: next.events, loose: loose.events, rootPaths: loose.rootPaths, legacyIds: loose.legacy,
        packedEvents: next.packed, packedTopics: next.packedTopics, packFiles: packs, coldTopicInfo: next.cold.topics,
        recordTopics: next.cold.byRecord, warm: next.warm, stats: next.stats,
      });
      this.adoptHeld(held);
      this.snapshot = { meta: this.generations.meta, loose: this.generations.loose, thawed: this.generations.thawed, team: teamKey, signature, parts, notes: next.notes, readerHeld };
      this.settleRead(mode, epoch, listing?.named);
    } else if (errors.length) this.listingEpoch = -1;
    if (signature !== this.signature) {
      const errDiff = parts.errors !== before.parts?.errors, heldDiff = parts.held !== before.parts?.held;
      const keys = errDiff || errors.length ? null : [...new Set([...this.changedKeys(before, next), ...(heldDiff ? this.heldKeyChanges(before.heldKeys) : [])])];
      const places = this.changedPlaces(before.parts, parts);
      this.signature = signature;
      this.signatureParts = parts;
      this.onChange({ keys, places: heldDiff && !places.includes("events") ? [...places, "events"] : places });
    }
    const failure = errors.length ? errors[0].message : "";
    if (failure !== this.loggedFailure) { this.loggedFailure = failure; if (failure) this.logger?.warn?.("journal.load-failed", { count: errors.length, path: errors[0].path, error: failure }); }
    if (errors.length) throw new Error(`Collaboration journal needs attention: ${errors[0].message}`);
  }

  settleRead(mode, epoch, named) {
    if (mode === "listing") {
      this.listingEpoch = epoch;
      for (const [p, at] of this.stalePaths) if (at <= epoch) this.stalePaths.delete(p);
    } else if (mode === "paths") {
      for (const p of named || []) { const at = this.stalePaths.get(p); if (at !== undefined && at <= epoch) this.stalePaths.delete(p); }
    }
  }
  changedKeys(before, next) {
    const keys = new Set();
    for (const [now, then] of [[next.records, before.records], [next.hidden, before.hidden]]) {
      for (const [k, r] of now) if (then.get(k) !== r) keys.add(k);
      for (const k of then.keys()) if (!now.has(k)) keys.add(k);
    }
    return [...keys];
  }
  changedPlaces(before, after) {
    return ["events", "purged", "flags", "packs", "admin"].filter(p => !before || before[p] !== after[p]);
  }
  heldKeyChanges(before) {
    const keys = [];
    for (const k of this.heldKeys.keys()) if (!before?.has(k)) keys.push(k);
    for (const k of before?.keys() || []) if (!this.heldKeys.has(k)) keys.push(k);
    return keys;
  }
  copyHeld(held) {
    return {
      files: (held?.files || []).map(e => ({ ...e })),
      ignored: (held?.ignored || []).map(e => ({ ...e })),
      keys: new Map([...(held?.keys || [])].map(([k, e]) => [k, { ...e, paths: [...e.paths] }])),
      refs: new Set(held?.refs || []),
      pending: (held?.pending || []).map(e => ({ ...e, refs: [...(e.refs || [])] })),
    };
  }
  heldText(held) {
    return stable([
      held.files.map(({ path, kind, reason, key }) => [path, kind, reason, key]).sort(),
      held.ignored.map(({ path, reason }) => [path, reason]).sort(),
      [...held.keys].map(([k, e]) => [k, e.kind, e.reason, [...e.paths].sort()]).sort(),
      (held.pending || []).map(({ path, kind, reason, key, actor }) => [path, kind, reason, key, actor]).sort(),
    ]);
  }
  adoptHeld(held) {
    const unique = (list, keyFn) => [...new Map(list.map(e => [keyFn(e), e])).values()].sort((a, b) => a.path.localeCompare(b.path));
    const files = unique(held.files, e => `${e.path}\0${e.kind}`).map(({ path, kind, reason, key }) => ({ path, kind, reason, key }));
    const ignored = unique(held.ignored, e => e.path).map(({ path, reason }) => ({ path, reason }));
    const records = [...held.keys].map(([k, e]) => ({ key: k, kind: splitKey(k)[0], id: splitKey(k)[1], hold: e.kind, reason: e.reason, paths: [...e.paths].sort() }))
      .sort((a, b) => a.key.localeCompare(b.key));
    const refs = new Set([...held.refs, ...held.keys.keys()]);
    for (const key of held.keys.keys()) {
      const [kind, id] = splitKey(key), cut = id.indexOf("--");
      if (cut > 0 && kind === "ballot") refs.add(`decision/${id.slice(0, cut)}`);
      if (cut > 0 && kind === "reaction") refs.add(`comment/${id.slice(0, cut)}`);
    }
    this.heldState = freeze({ files, records, ignored });
    this.heldIndex = new Map(this.heldState.records.map(e => [e.key, e]));
    this.heldKeys = new Map(held.keys);
    this.heldRefs = refs;
    for (const e of [...files, ...ignored]) {
      const mark = `${e.path}\0${e.reason}`;
      if (this.heldLogged.has(mark)) continue;
      this.heldLogged.add(mark);
      this.logger?.warn?.(e.kind ? "journal.held" : "journal.ignored", { path: e.path, kind: e.kind || "ignored", reason: e.reason });
    }
  }

  async listStore() {
    const listing = { key: this.layoutKey(), purged: [], flags: [], packs: [], admin: null, adminError: "", legacy: [], events: [], ignored: [] };
    listing.purged = (await this.listing(PURGED_OF(), NESTED_RECEIPTS, undefined, listing.ignored)).sort();
    listing.flags = (await this.listing(FLAGS_OF(), NESTED_FLAGS, undefined, listing.ignored)).sort();
    listing.packs = (await this.listing(PACKS_OF(), NESTED_PACKS, undefined, listing.ignored)).sort();
    try {
      const admin = currentLayout() === 2 ? await this.monthListing(ADMIN_OF(), NESTED_ADMIN) : await this.listing(ADMIN_OF(), NESTED_ADMIN);
      listing.admin = admin.filter(p => !p.slice(p.lastIndexOf("/") + 1).startsWith(".")).sort();
    } catch (error) { listing.adminError = error.message; }
    listing.legacy = await this.listing(LEGACY_ROOT, NESTED_EVENTS, LEGACY_LISTING, listing.ignored);
    listing.events = currentLayout() !== 2 ? await this.listing(ROOT_OF(), NESTED_EVENTS, LEGACY_LISTING, listing.ignored) : await this.monthListing(ROOT_OF(), NESTED_EVENTS, listing.ignored);
    listing.ignored.sort((a, b) => a.path.localeCompare(b.path));
    return listing;
  }
  async listingWith(list) {
    const base = this.lastListing, lists = { purged: base.purged, flags: base.flags, packs: base.packs, admin: base.admin, legacy: base.legacy, events: base.events };
    const files = new Map();
    for (const path of list) {
      const file = this.storeFileOf(path);
      if (!file) continue;
      if (file.owed || !lists[file.place]) return null;
      files.set(file.path, file);
    }
    try { await inBatches([...files.values()], READ_BATCH, async f => { f.present = await this.onDisk(f.path); }); } catch { return null; }
    const forced = new Set([...files.values()].filter(f => f.present).map(f => f.path));
    for (const placeKey of new Set([...files.values()].map(f => f.place))) {
      const known = new Set(lists[placeKey]), named = [...files.values()].filter(f => f.place === placeKey);
      const gone = new Set(named.filter(f => !f.present).map(f => f.path));
      const merged = [...lists[placeKey].filter(p => !gone.has(p)), ...named.filter(f => f.present && !known.has(f.path)).map(f => f.path)];
      lists[placeKey] = placeKey === "legacy" || placeKey === "events" ? merged : merged.sort();
    }
    return { key: base.key, ...lists, adminError: base.adminError, ignored: base.ignored || [], forced, named: [...files.keys()] };
  }
  async onDisk(path) {
    const base = this.diskBase(), folder = parentOf(path);
    assertPhysicalPath(this.adapter.getBasePath?.(), folder, folder.startsWith(".orbit-collab") ? LEGACY_LISTING : undefined);
    if (!base) return Boolean(await this.adapter.exists(path));
    try {
      const info = await fs.promises.lstat(paths.join(base, ...path.split("/")));
      if (info.isSymbolicLink()) this.links.add(path); else this.links.delete(path);
      return true;
    } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return false;
      throw error;
    }
  }
  syncStat(path) { try { return this.fileStat(path) || undefined; } catch { return undefined; } }
  async statOf(path) { return (this.fileStat && this.syncStat(path)) || (this.adapter.stat ? await this.adapter.stat(path) || undefined : undefined); }
  async diskStat(path) { return this.adapter.stat ? await this.adapter.stat(path) || undefined : undefined; }
  async readFile(path, limit, tooLarge, info) {
    if (info || this.adapter.stat) ensure((info || await this.adapter.stat(path))?.size <= limit, tooLarge);
    const body = await this.adapter.read(path);
    ensure(Buffer.byteLength(body, "utf8") <= limit, tooLarge);
    this.counts.read++;
    return body;
  }
  diskBase() {
    if (this.disk === undefined) {
      try { const base = this.adapter.getBasePath?.(); this.disk = typeof base === "string" && base && fs.existsSync(base) ? base : ""; }
      catch { this.disk = ""; }
    }
    return this.disk;
  }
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
      const p = `${root}/${entry.name}`;
      let folder = entry.isDirectory();
      if (entry.isSymbolicLink()) {
        this.links.add(p);
        try { folder = (await fs.promises.stat(paths.join(base, ...p.split("/")))).isDirectory(); } catch { folder = false; }
      }
      (folder ? folders : files).push(p);
    }
    return { files, folders };
  }
  async monthListing(root, nested, ignored = null) {
    assertPhysicalPath(this.adapter.getBasePath?.(), root);
    const listing = await this.entries(root), out = [];
    if (!listing) return out;
    const months = listing.folders.filter(f => monthFolder(f.slice(root.length + 1)));
    if (months.length !== listing.folders.length) {
      ensure(ignored, nested);
      for (const f of listing.folders) if (!months.includes(f)) ignored.push({ path: f, reason: nested });
    }
    out.push(...listing.files.filter(p => p !== `${root}/.DS_Store` && p !== `${root}/README.md`));
    for (const f of [...months].sort()) out.push(...await this.listing(f, nested, undefined, ignored));
    return out;
  }
  async listing(root, nested, options, ignored = null) {
    assertPhysicalPath(this.adapter.getBasePath?.(), root, options);
    const listing = await this.entries(root);
    if (!listing) return [];
    if (listing.folders.length) {
      ensure(ignored, nested);
      for (const f of listing.folders) ignored.push({ path: f, reason: nested });
    }
    return listing.files.filter(p => p !== `${root}/.DS_Store` && p !== `${root}/README.md`);
  }

  cacheDir() {
    if (this.cacheRoot === undefined) {
      this.cacheRoot = "";
      try {
        const base = this.diskBase(), home = base ? paths.join(base, ...this.configDir.split("/"), "plugins", "orbit-identity") : "";
        if (home && fs.existsSync(home)) this.cacheRoot = paths.join(home, "journal-cache");
      } catch { this.cacheRoot = ""; }
    }
    return this.cacheRoot;
  }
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
          group.entries = new Map(Object.entries(value.entries).filter(([, e]) => Array.isArray(e) && e.length === 3 && Number.isFinite(e[0]) && Number.isFinite(e[1])));
        } catch (error) {
          group.dirty = true;
          if (error?.code !== "ENOENT") this.logger?.warn?.("journal.cache-ignored", { file: `${name}.json`, error: error?.name || "Error" });
        }
      }
    }
    return group;
  }
  cachedValue(path, info) {
    const group = this.cacheGroups.get(parentOf(path)), entry = info && group?.entries?.get(path.slice(path.lastIndexOf("/") + 1));
    const mtime = mtimeOf(info);
    return entry && entry[0] === info.size && Number.isFinite(mtime) && entry[1] === mtime ? entry : null;
  }
  touch(path) { const g = this.cacheGroups.get(parentOf(path)); if (g) g.dirty = true; }
  releaseCache() {
    for (const g of this.cacheGroups.values()) {
      if (g.entries && g.adopted !== g.entries.size) g.dirty = true;
      g.entries = null;
    }
  }
  scheduleCache() {
    if (this.cacheTimer || this.disposed || !this.cacheDir() || ![...this.cacheGroups.values()].some(g => g.dirty)) return;
    this.cacheTimer = setTimeout(() => { this.cacheTimer = null; void this.writeCache(); }, CACHE_WRITE_MS);
    this.cacheTimer.unref?.();
  }
  writeCache() {
    const run = this.cacheQueue.then(() => this.flushCache());
    this.cacheQueue = run.catch(() => {});
    return run;
  }
  async flushCache() {
    const dir = this.cacheDir(), gen = this.cacheGen;
    if (!dir) return;
    try {
      const texts = new Map();
      for (const cache of [this.looseFiles, this.metaFiles]) for (const [p, entry] of cache) {
        const folder = parentOf(p);
        if (!this.cacheGroups.get(folder)?.dirty || entry.local || !Number.isFinite(entry.size) || !Number.isFinite(entry.mtime)) continue;
        if (!texts.has(folder)) texts.set(folder, {});
        texts.get(folder)[p.slice(folder.length + 1)] = [entry.size, entry.mtime, cache === this.looseFiles ? entry.event : entry.value];
      }
      const groups = [...this.cacheGroups].filter(([, g]) => g.dirty), names = new Set([...this.cacheGroups.values()].map(g => `${g.name}.json`));
      if (!groups.length && !this.cacheListed) return;
      for (const [folder, g] of groups) { g.dirty = false; texts.set(folder, texts.has(folder) ? JSON.stringify({ schema: CACHE_SCHEMA, folder, entries: texts.get(folder) }) : ""); }
      await fs.promises.mkdir(dir, { recursive: true });
      if (gen !== this.cacheGen) return;
      for (const [folder, g] of groups) {
        if (gen !== this.cacheGen) return;
        const file = paths.join(dir, `${g.name}.json`);
        if (!texts.get(folder)) { await fs.promises.rm(file, { force: true }); continue; }
        const tmp = tempFile(file);
        try {
          await fs.promises.writeFile(tmp, texts.get(folder), "utf8");
          if (gen !== this.cacheGen) { await fs.promises.rm(tmp, { force: true }); return; }
          await fs.promises.rename(tmp, file);
        } catch (err) {
          await fs.promises.rm(tmp, { force: true }).catch(() => {});
          throw err;
        }
      }
      if (gen !== this.cacheGen) return;
      if (this.cacheListed) for (const name of await fs.promises.readdir(dir)) if (!names.has(name)) await fs.promises.rm(paths.join(dir, name), { force: true, recursive: true });
      this.cacheFailure = "";
    } catch (error) {
      const message = error?.code || error?.name || "Error";
      if (message !== this.cacheFailure) { this.cacheFailure = message; this.logger?.warn?.("journal.cache-write-failed", { error: message }); }
    }
  }
  scheduleVerify() {
    if (this.verifyTimer || this.verifying || this.disposed || !this.unverified) return;
    this.verifyTimer = setTimeout(() => { this.verifyTimer = null; void this.verify(); }, VERIFY_MS);
    this.verifyTimer.unref?.();
  }
  async verify() {
    if (this.verifying || this.disposed) return 0;
    this.verifying = true;
    const span = this.logger?.span?.("journal.verify"), items = [];
    let differing = 0, checked = 0;
    try {
      for (const cache of [this.looseFiles, this.metaFiles]) for (const [p, e] of cache) if (e.unverified) items.push([p, e, cache === this.looseFiles ? e.event : e.value]);
      this.unverified = 0;
      const mustRead = [], matching = [];
      await inBatches(items, READ_BATCH, async item => {
        if (this.disposed) return;
        const [p, entry] = item;
        delete entry.unverified;
        let info = null;
        try { info = (this.adapter.stat ? await this.adapter.stat(p) : null) || (this.fileStat ? this.syncStat(p) : null); } catch { info = null; }
        (sameStat(entry, info) ? matching : mustRead).push(item);
      });
      if (this.disposed) return 0;
      const sampleCount = Math.min(VERIFY_SAMPLE_FILES, Math.floor(matching.length / VERIFY_SAMPLE_EVERY));
      if (sampleCount > 0) {
        const step = matching.length / sampleCount;
        for (let i = 0; i < sampleCount; i++) mustRead.push(matching[Math.floor(i * step)]);
      }
      checked = mustRead.length;
      await inBatches(mustRead, READ_BATCH, async ([p, entry, value]) => {
        if (this.disposed) return;
        let text;
        try { text = await this.adapter.read(p); } catch { return; }
        let same = false;
        try { same = stable(JSON.parse(text)) === stable(value); } catch { same = false; }
        if (!same) { differing++; entry.size = NaN; this.touch(p); }
      });
      if (this.disposed) return differing;
      if (differing) {
        this.logger?.warn?.("journal.cache-mismatch", { files: differing, checked });
        try { await this.refresh(); } catch {}
      }
    } finally { this.verifying = false; span?.end({ files: items.length, checked, differing }); }
    return differing;
  }
  async dispose() {
    this.disposed = true;
    clearTimeout(this.verifyTimer); clearTimeout(this.cacheTimer); this.verifyTimer = this.cacheTimer = null;
    const waiting = this.nextWarm;
    if (waiting) { waiting.cancel?.(); this.endWarm(waiting); }
    await this.writeCache();
  }
  resetCache() {
    return this.serialize(async () => {
      clearTimeout(this.cacheTimer); this.cacheTimer = null;
      this.cacheGen++;
      await this.cacheQueue;
      const dir = this.cacheDir();
      if (dir) await fs.promises.rm(dir, { recursive: true, force: true });
      this.cacheGroups.clear(); this.looseFiles.clear(); this.metaFiles.clear(); this.bodies.clear(); this.packFailures.clear();
      this.lastLoose = null; this.snapshot = null; this.listed = null; this.unverified = 0; this.lastListing = null; this.listingEpoch = -1;
      this.generations.loose++; this.generations.meta++; this.generations.content++;
      await this.load();
    });
  }

  async cachedMeta(path, load, limit, tooLarge, check, cacheable = true) {
    const forced = Boolean(this.forced?.has(path)), hit = this.metaFiles.get(path);
    if (this.forced && !forced && hit) { hit.load = load; return hit.value; }
    const info = forced ? await this.diskStat(path) : await this.statOf(path);
    if (!forced && sameStat(hit, info)) { hit.load = load; return hit.value; }
    const cached = cacheable && !hit && !forced && info?.size <= limit ? this.cachedValue(path, info) : null;
    let value, unverified = false;
    if (cached) { try { value = check(cached[2], null); unverified = true; } catch { unverified = false; } }
    if (!unverified) { const text = await this.readFile(path, limit, tooLarge, info); value = check(JSON.parse(text), text); }
    const st = statPair(info);
    if (hit && stable(hit.value) === stable(value)) { Object.assign(hit, { ...st, load }); this.touch(path); return hit.value; }
    this.metaFiles.set(path, { ...st, value, load, ...(unverified ? { unverified } : {}), ...(cacheable ? {} : { local: true }) });
    this.generations.meta++;
    this.adopt(path, unverified);
    return value;
  }
  adopt(path, unverified) {
    if (!unverified) { this.touch(path); return; }
    const g = this.cacheGroups.get(parentOf(path));
    if (g) g.adopted++;
    this.unverified++;
    this.counts.cached++;
  }
  async metaBatch(list, read) {
    const out = new Map();
    await inBatches(list, READ_BATCH, async p => { try { out.set(p, { value: await read(p) }); } catch (error) { out.set(p, { error }); } });
    return out;
  }
  sweep(cache, load, generation) {
    let gone = false;
    for (const [p, e] of cache) if (e.load !== load) { cache.delete(p); this.touch(p); gone = true; }
    if (gone) this.generations[generation]++;
  }

  async readReceipts(errors, load, list, receipts, purged, hiddenBy, notes = [], held = null) {
    const root = PURGED_OF();
    if (list.length) await this.cacheGroup(root, "purged");
    const skip = (p, message) => {
      notes.push({ path: p, message });
      if (!this.skippedReceipts.has(p)) { this.skippedReceipts.add(p); this.logger?.warn?.("journal.receipt-skipped", { path: p, message }); }
    };
    const read = await this.metaBatch(list, p => {
      const file = within(p, root) ? p.slice(root.length + 1) : "";
      if (!within(p, root) || !JOURNAL_FILE.test(file)) return { skipped: true, message: "Unexpected deletion-receipt filename; keep it for review." };
      return this.cachedMeta(p, load, MAX_BYTES * 8, "Deletion receipt is too large.", value => {
        receiptEnvelope(value);
        ensure(file === `${value.id}.json`, "Deletion receipt ID does not match filename.");
        return value;
      });
    });
    for (const p of list) {
      const entry = read.get(p);
      if (entry?.error) {
        const msg = entry.error.message || "Malformed deletion receipt; skipped.";
        if (/conflict/i.test(msg) && held) held.files.push({ path: p, kind: "invalid", reason: msg, key: "" });
        else if (/conflict/i.test(msg)) errors.push({ path: p, message: msg });
        else skip(p, msg);
        continue;
      }
      if (entry?.value?.skipped) { skip(p, entry.value.message); continue; }
      const receipt = entry.value;
      receipts.set(receipt.id, receipt);
      for (const [entity, entityId] of receipt.entities) {
        const key = `${entity}/${entityId}`;
        purged.add(key);
        if (!hiddenBy.has(key) || cmpTime(receipts.get(hiddenBy.get(key)).at, receipt.at) > 0) hiddenBy.set(key, receipt.id);
      }
    }
  }
  async readFlags(errors, load, list, flagged, held = null) {
    const root = FLAGS_OF();
    if (list.length) await this.cacheGroup(root, "flags");
    const read = await this.metaBatch(list, p => {
      const file = within(p, root) ? p.slice(root.length + 1) : "";
      if (held && !(within(p, root) && JOURNAL_FILE.test(file))) return { ignored: true };
      ensure(within(p, root) && JOURNAL_FILE.test(file), UNEXPECTED_FLAG_NAME);
      return this.cachedMeta(p, load, MAX_BYTES, "Flag is too large.", value => {
        if (value && value.flag === "extension") extensionFlagEnvelope(value);
        else flagEnvelope(value);
        ensure(file === `${value.id}.json`, "Flag ID does not match filename.");
        return value;
      });
    });
    for (const p of list) {
      const { value: flag, error } = read.get(p);
      if (flag?.ignored) { held.ignored.push({ path: p, reason: UNEXPECTED_FLAG_NAME }); continue; }
      if (error && held) {
        let value = null;
        try { value = JSON.parse(await this.adapter.read(p)); } catch { value = null; }
        const problem = flagProblem(error, value);
        if (problem.key) held.pending.push({ path: p, kind: problem.kind, reason: problem.reason, key: problem.key, actor: problem.actor, refs: [] });
        else held.files.push({ path: p, kind: problem.kind, reason: problem.reason, key: "" });
        continue;
      }
      if (error) { errors.push({ path: p, message: error.message }); continue; }
      const key = `${flag.entities[0][0]}/${flag.entities[0][1]}`;
      flagged.set(key, [...(flagged.get(key) || []), flag].sort((a, b) => cmpTime(a.at, b.at) || a.id.localeCompare(b.id)));
    }
  }
  async readAdminReceipts(load, listing, adminReceipts, notes) {
    const root = ADMIN_OF(), list = listing.admin || [];
    try {
      ensure(!listing.adminError, listing.adminError);
      for (const folder of new Set(list.map(parentOf))) await this.cacheGroup(folder, folder === root ? "admin" : `admin-${folder.slice(root.length + 1)}`);
    } catch (error) { notes.push({ path: root, message: ADMIN_RECEIPT_SKIPPED, detail: error.message }); return; }
    const read = await this.metaBatch(list, p => {
      const file = p.slice(p.lastIndexOf("/") + 1);
      ensure(JOURNAL_FILE.test(file), "Unexpected admin receipt filename.");
      return this.cachedMeta(p, load, MAX_BYTES, "Admin receipt is too large.", value => {
        adminReceiptEnvelope(value);
        ensure(file === `${value.event}.json` && p === recordAt("admin", value.event, value.at), "Admin receipt is not filed under its event.");
        return value;
      });
    });
    for (const p of list) {
      const { value: receipt, error } = read.get(p);
      if (error) notes.push({ path: p, message: ADMIN_RECEIPT_SKIPPED, detail: error.message });
      else if (!adminReceipts.has(receipt.event)) adminReceipts.set(receipt.event, receipt);
    }
  }
  async readPacks(errors, load, list, packs, notes, held = null) {
    const root = PACKS_OF(), names = [];
    if (list.length) await this.cacheGroup(root, "packs");
    for (const p of list) {
      const file = within(p, root) ? p.slice(root.length + 1) : "", match = /^([0-9a-f-]{36})(\.index)?\.json$/.exec(file);
      if (within(p, root) && PACK_TEMPORARY.test(file)) continue;
      if (!within(p, root) || !match) {
        if (held) held.ignored.push({ path: p, reason: UNEXPECTED_PACK_NAME });
        else errors.push({ path: p, message: UNEXPECTED_PACK_NAME });
        continue;
      }
      names.push(file);
      if (!packs.has(match[1])) packs.set(match[1], {});
      const pack = packs.get(match[1]);
      if (!match[2]) { pack.body = true; continue; }
      try { pack.index = await this.cachedPack(p, load, MAX_INDEX_BYTES + 1, "History pack index is too large.", v => packIndex(v, file)); }
      catch (error) { notes.push({ path: p, message: PACK_SKIPPED, detail: error.message }); }
    }
    if (names.join("|") !== this.packListing) { this.packListing = names.join("|"); this.generations.meta++; }
    for (const [id, pack] of packs) {
      if (!pack.body || pack.index) continue;
      const p = `${root}/${id}.json`;
      try {
        pack.index = await this.cachedPack(p, load, MAX_PACK_BYTES + 1, "History pack is too large.", (value, text) => {
          const body = packBody(value, text, `${id}.json`);
          return { schema: VERSION, id, actor: body.actor, at: body.at, topics: body.topics, count: body.events.length, bytes: textBytes(text) };
        }, false);
        pack.derived = true;
      } catch (error) { notes.push({ path: p, message: PACK_SKIPPED, detail: error.message }); }
    }
  }
  async cachedPack(path, load, limit, tooLarge, check, cacheable = true) {
    const forced = Boolean(this.forced?.has(path)), trusted = Boolean(this.forced) && !forced, failed = this.packFailures.get(path);
    if (trusted && failed) throw new Error(failed.message);
    const info = trusted ? undefined : forced ? await this.diskStat(path) : await this.statOf(path);
    if (!forced && sameStat(failed, info)) throw new Error(failed.message);
    try { const value = await this.cachedMeta(path, load, limit, tooLarge, check, cacheable); this.packFailures.delete(path); return value; }
    catch (error) { this.packFailures.set(path, { ...statPair(info), message: error.message }); throw error; }
  }
  async readLoose(errors, load, listed, held = null) {
    const failures = [], pending = [], forced = this.forced;
    let files = 0, kept = 0;
    listed.forEach((list, index) => {
      const root = index === 0 ? LEGACY_ROOT : ROOT_OF();
      for (const p of list) {
        files++;
        const hit = this.looseFiles.get(p);
        if (forced && hit && !forced.has(p)) { hit.load = load; kept++; continue; }
        const info = this.fileStat && !forced?.has(p) ? this.syncStat(p) : undefined;
        if (sameStat(hit, info)) { hit.load = load; kept++; continue; }
        pending.push({ root, path: p, hit, info });
      }
    });
    for (const folder of new Set(pending.map(i => parentOf(i.path)))) await this.cacheGroup(folder, this.eventsCacheName(folder));
    await inBatches(pending, READ_BATCH, async item => {
      try { await this.readEvent(item, load); kept++; this.failedFiles.delete(item.path); }
      catch (error) {
        if (held && error?.held) failures.push({ path: item.path, ...error.held, refs: error.refs || [] });
        else failures.push({ path: item.path, message: error.message });
        if (this.looseFiles.delete(item.path)) this.generations.loose++;
      }
    });
    if (kept !== this.looseFiles.size) this.sweep(this.looseFiles, load, "loose");
    for (const p of this.failedFiles.keys()) if (!listed.some(list => list.includes(p))) this.failedFiles.delete(p);
    failures.sort((a, b) => a.path.localeCompare(b.path));
    const failKey = stable(failures);
    if (this.lastLoose?.generation === this.generations.loose && this.lastLoose.failKey === failKey && (held || !failures.length)) {
      if (held) this.noteLooseFailures(this.lastLoose, held);
      return this.lastLoose;
    }
    const events = new Map(), rootPaths = new Map(), legacy = new Set(), duplicates = [];
    listed.forEach((list, index) => {
      for (const p of list) {
        const hit = this.looseFiles.get(p);
        if (hit?.load !== load) continue;
        const event = hit.event, copy = events.get(event.id);
        if (index === 0) legacy.add(event.id); else rootPaths.set(event.id, p);
        if (!copy) events.set(event.id, event);
        else if (copy !== event && this.verified.get(copy) !== event) {
          if (stable(copy) === stable(event)) this.verified.set(copy, event);
          else duplicates.push({ path: p, kind: "duplicate", reason: "Legacy and Agent event copies disagree; preserve both and review.", key: keyOf(event) });
        }
      }
    });
    duplicates.sort((a, b) => a.path.localeCompare(b.path));
    const result = { generation: this.generations.loose, events, rootPaths, legacy, files, failKey, failures, duplicates };
    if (!held) {
      errors.push(...failures, ...duplicates.map(({ path, reason }) => ({ path, message: reason })));
      this.lastLoose = failures.length || duplicates.length ? null : result;
      return result;
    }
    this.lastLoose = result;
    this.noteLooseFailures(result, held);
    return result;
  }
  noteLooseFailures(result, held) {
    for (const f of [...result.failures, ...result.duplicates]) {
      if (f.kind === "ignored") { held.ignored.push({ path: f.path, reason: f.reason }); continue; }
      if (f.key && f.kind !== "duplicate") { held.pending.push({ path: f.path, kind: f.kind, reason: f.reason, key: f.key, actor: f.actor || "", creation: f.creation === true, refs: [...(f.refs || [])] }); continue; }
      held.files.push({ path: f.path, kind: f.kind, reason: f.reason, key: f.key || "" });
      for (const ref of f.refs || []) held.refs.add(ref);
      if (f.key) this.holdKey(held, f.key, f.kind, f.reason, f.path);
    }
  }
  eventsCacheName(folder) { return folder === LEGACY_ROOT ? "legacy" : folder === ROOT_OF() ? "events" : folder.slice(folder.lastIndexOf("/") + 1); }
  checkEvent(event, file) {
    ensure(plain(event) && typeof event.id === "string" && Array.isArray(event.parents) && event.parents.every(p => typeof p === "string"), "Invalid event envelope.");
    envelope(event);
    ensure(file === `${event.id}.json`, "Event ID does not match filename.");
  }
  async readEvent({ root, path, hit, info }, load) {
    const file = root === LEGACY_ROOT ? (within(path, root) ? path.slice(root.length + 1) : "") : recordName("events", path);
    if (!(within(path, root) && JOURNAL_FILE.test(file) && !file.includes("/"))) throw heldProblem(UNEXPECTED_EVENT_NAME, "ignored");
    if (this.links.has(path)) assertPhysicalPath(this.adapter.getBasePath?.(), path, { allowHiddenRoots: [".orbit-collab"] });
    const forced = Boolean(this.forced?.has(path));
    if (!info && this.adapter.stat) info = await this.adapter.stat(path) || undefined;
    if (!forced && sameStat(hit, info)) { hit.load = load; return; }
    const failed = this.failedFiles.get(path);
    if (!forced && sameStat(failed, info)) throw failed.error;
    try {
      if (info || this.adapter.stat) ensure(info?.size <= MAX_BYTES, "Event is too large.");
      const cached = hit || forced ? null : this.cachedValue(path, info);
      let event = null;
      if (cached) { try { this.checkEvent(cached[2], file); event = cached[2]; } catch { event = null; } }
      const unverified = Boolean(event);
      if (!event) {
        let text;
        try { text = await this.readFile(path, MAX_BYTES, "Event is too large.", info); }
        catch (error) { throw Object.assign(heldProblem(error?.message || String(error), "invalid"), { transient: true }); }
        let value;
        try { value = JSON.parse(text); } catch (error) { throw heldProblem(error.message, "invalid"); }
        try { this.checkEvent(value, file); } catch (error) {
          const problem = eventProblem(error, value);
          let refs = [];
          try { refs = plain(value) && plain(value.patch) ? references(value) : []; } catch { refs = []; }
          throw Object.assign(heldProblem(problem.reason, problem.kind, problem.key, problem.actor, problem.creation), { refs });
        }
        event = value;
      }
      const st = statPair(info);
      if (hit && stable(hit.event) === stable(event)) { Object.assign(hit, { ...st, load }); this.touch(path); return; }
      if (hit) this.generations.content++;
      this.looseFiles.set(path, { ...st, event, load, ...(unverified ? { unverified } : {}) });
      this.generations.loose++;
      this.adopt(path, unverified);
    } catch (error) {
      const problem = error?.held ? error : heldProblem(error?.message || String(error), "invalid");
      if (info && error?.held && !error.transient) this.failedFiles.set(path, { ...statPair(info), error: problem });
      throw problem;
    }
  }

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
        if (cmpTime(entry.last, info.last) >= 0) {
          info.last = entry.last;
          if (entry.kind === "decision") { info.status = entry.status; info.review = entry.review === true; }
          if (entry.kind === "thread") { info.path = entry.path; info.taskId = entry.taskId; }
        }
        info.packs.add(id);
        for (const [kind, recordId] of entry.records) {
          const key = `${kind}/${recordId}`;
          info.records.add(key);
          addMulti(byRecord, key, name);
        }
      }
    }
    return (this.coldCache = { meta: this.generations.meta, topics, byRecord });
  }
  expandTopics(topicMap, byRecord, seeds) {
    const all = new Set(seeds), queue = [...seeds];
    while (queue.length) {
      for (const key of topicMap.get(queue.pop())?.records || []) {
        for (const n of namesOf(byRecord.get(key))) if (!all.has(n)) { all.add(n); queue.push(n); }
      }
    }
    return all;
  }
  needsFor(names, topicMap) {
    const needs = new Map();
    for (const n of names) {
      const info = topicMap.get(n);
      for (const pack of info?.packs || []) {
        if (!needs.has(pack)) needs.set(pack, new Set());
        for (const key of info.records) needs.get(pack).add(key);
      }
    }
    return needs;
  }

  async assemble({ purged, flagged, packs, loose, team = teamOf(null), held = null }, errors) {
    const cold = this.coldMaps(packs);
    let warm = new Set();
    for (const n of this.thawed) if (cold.topics.has(n)) warm.add(n);
    if (cold.byRecord.size) {
      const looseKeys = new Set();
      for (const ev of loose.events.values()) looseKeys.add(keyOf(ev));
      const warmRecord = k => { for (const n of namesOf(cold.byRecord.get(k))) warm.add(n); };
      for (const k of looseKeys) warmRecord(k);
      for (const ev of loose.events.values()) references(ev).forEach(warmRecord);
      for (const map of [this.records, this.hiddenRecords]) for (const k of map.keys()) {
        if (looseKeys.has(k) || !cold.byRecord.has(k)) continue;
        for (const n of namesOf(cold.byRecord.get(k))) {
          warm.add(n);
          if (!this.thawed.has(n)) { this.thawed.add(n); this.generations.thawed++; }
        }
      }
      warm = this.expandTopics(cold.topics, cold.byRecord, warm);
    }
    const needs = this.needsFor(warm, cold.topics);
    const { out, failures } = await this.packEvents(needs, packs);
    for (const { id, path, message } of failures) {
      if (!held) { errors.push({ path, message }); continue; }
      held.files.push({ path, kind: "pack", reason: message, key: "" });
      for (const k of needs.get(id) || []) this.holdKey(held, k, "pack", message, path);
    }
    const events = out.size ? new Map(loose.events) : loose.events, packed = new Map(), packedTopics = new Map();
    for (const [pack, entry] of out) {
      const wanted = needs.get(pack), listing = this.listingOf(packs.get(pack)?.index);
      for (const [k, list] of entry.events) {
        if (!wanted.has(k)) continue;
        for (const ev of list) {
          const copy = events.get(ev.id);
          if (!copy) events.set(ev.id, ev);
          else if (copy !== ev && this.verified.get(copy) !== ev) {
            if (stable(copy) === stable(ev)) this.verified.set(copy, ev);
            else if (held) this.holdKey(held, keyOf(ev), "duplicate", DISAGREE, `${PACKS_OF()}/${pack}.json`);
            else errors.push({ path: `${PACKS_OF()}/${pack}.json`, message: DISAGREE });
          }
          if (!packed.has(ev.id)) packed.set(ev.id, ev);
          const name = listing.get(k);
          if (name) addMulti(packedTopics, ev.id, name);
        }
      }
    }
    const waiting = new Map();
    for (const e of held?.pending || []) pushMap(waiting, e.key, e);
    const listWaiting = (k, list) => { for (const e of list) held.files.push({ path: e.path, kind: e.kind, reason: e.reason, key: k }); };
    const groups = new Map();
    for (const ev of events.values()) {
      const k = keyOf(ev);
      if (held?.keys.has(k)) { for (const ref of references(ev)) held.refs.add(ref); continue; }
      pushMap(groups, k, ev);
    }
    const records = new Map(), hidden = new Map(), notes = [];
    for (const [k, group] of groups) {
      if (group.length > MAX_SAFE_EVENTS) { if (!purged.has(k)) notes.push({ path: k, message: RECORD_LEFT_OUT }); continue; }
      if (group.length > MAX_RECORD_EVENTS && !purged.has(k)) notes.push({ path: k, message: RECORD_FULL });
      if (group.length > 1) group.sort(byId);
      const result = this.projection(k, group), target = purged.has(k) ? hidden : records;
      const pending = held ? waiting.get(k) : null;
      if (pending) {
        waiting.delete(k);
        if (result.record && target === records) {
          const [kind, id] = splitKey(k);
          const holding = pending.filter(e => entitledBy(kind, id, e.actor, result.record, this.adminCheck));
          for (const e of pending) if (!holding.includes(e)) held.ignored.push({ path: e.path, reason: NOT_ENTITLED });
          if (holding.length) {
            listWaiting(k, holding);
            for (const e of holding) { this.holdKey(held, k, e.kind, e.reason, e.path); for (const ref of e.refs) held.refs.add(ref); }
            for (const ev of group) for (const ref of references(ev)) held.refs.add(ref);
            continue;
          }
        } else {
          listWaiting(k, pending);
          if (!result.record && target === records) for (const e of pending) this.holdKey(held, k, "projection", result.error, e.path);
        }
      }
      if (result.record) target.set(k, result.record);
      else if (target === records && held) {
        this.holdKey(held, k, "projection", result.error, "");
        for (const ev of group) for (const ref of references(ev)) held.refs.add(ref);
      } else if (target === records) errors.push({ path: ROOT_OF(), message: `${k}: ${result.error}` });
    }
    for (const [k, pending] of waiting) {
      const [kind, id] = splitKey(k);
      if (!held.keys.has(k) && (kind === "ballot" || pending.some(e => e.creation))) {
        const holding = pending.filter(e => (kind === "ballot" ? entitledBy(kind, id, e.actor, null, this.adminCheck) : e.creation));
        for (const e of pending) if (!holding.includes(e)) held.ignored.push({ path: e.path, reason: NOT_ENTITLED });
        listWaiting(k, holding);
        for (const e of holding) { this.holdKey(held, k, e.kind, e.reason, e.path); for (const ref of e.refs) held.refs.add(ref); }
        continue;
      }
      listWaiting(k, pending);
      if (held.keys.has(k)) for (const e of pending) this.holdKey(held, k, e.kind, e.reason, e.path);
    }
    if (this.projections.size > groups.size) for (const k of this.projections.keys()) if (!groups.has(k)) this.projections.delete(k);
    let ballots = null;
    const ballotsOf = id => {
      if (!ballots) { ballots = new Map(); for (const [bk, b] of records) if (b.kind === "ballot") pushMap(ballots, bk.slice(7, 43), b); }
      return ballots.get(id) || [];
    };
    for (const [k, flags] of flagged) {
      const record = records.get(k);
      if (!record) continue;
      const archived = flags.find(f => f.flag === "archived");
      const extension = flags.some(f => f.flag === "extension") ? extensionOf(record, flags) : null;
      const base = extension ? { ...record, extension } : record;
      const tiebreak = flags.some(f => f.flag === "tiebreak") ? tiebreakOf(base, flags, team, notes, ballotsOf(record.id)) : null;
      if (archived || tiebreak || extension) {
        records.set(k, this.overlay(record, {
          ...(archived ? { archived: { flag: archived.id, actor: archived.actor, at: archived.at } } : {}),
          ...(tiebreak ? { tiebreak } : {}),
          ...(extension ? { extension } : {}),
        }));
      }
    }
    let active = 0, hiddenEvents = 0;
    for (const ev of loose.events.values()) if (purged.has(keyOf(ev))) hiddenEvents++; else active++;
    return { records, hidden, groups, events, packed, packedTopics, cold, warm, notes, stats: { active, hidden: hiddenEvents, loose: loose.files, packs: packs.size } };
  }

  async addedBy(list) {
    const base = this.adapter.getBasePath?.(), out = {};
    if (typeof base !== "string" || !base || !Array.isArray(list)) return out;
    this.authorCache ||= new Map();
    const wanted = list.slice(0, ADDED_BY_MAX).filter(p => typeof p === "string" && p);
    const missing = [...new Set(wanted.filter(p => !this.authorCache.has(p)))];
    await inBatches(missing, 8, async p => {
      const { error, stdout } = await gitOutput(base, ["log", "--diff-filter=A", "-1", "--format=%an%x09%ae", "--", p]);
      const [name = "", email = ""] = error ? [] : String(stdout || "").trim().split("\t");
      const login = /^\d+\+([^@]+)@users\.noreply\.github\.com$/i.exec(email)?.[1] || "";
      const who = login ? `@${login}` : name;
      if (!who) return;
      if (this.authorCache.size >= ADDED_BY_MAX * 4) this.authorCache.clear();
      this.authorCache.set(p, who);
    });
    for (const p of wanted) out[p] = this.authorCache.get(p) || "";
    return out;
  }

  holdKey(held, key, kind, reason, path) {
    const entry = held.keys.get(key);
    if (entry) { if (path && !entry.paths.includes(path)) entry.paths.push(path); return; }
    held.keys.set(key, { kind, reason, paths: path ? [path] : [] });
  }
  overlay(record, fields) {
    const sig = stable(fields), hit = this.overlays.get(record);
    if (hit?.signature === sig) return hit.record;
    const overlaid = { ...record, ...fields };
    this.overlays.set(record, { signature: sig, record: overlaid });
    return overlaid;
  }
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
    if (hit && hit.events.length === group.length && hit.events.every((e, i) => e === group[i])) return hit;
    const [kind, id] = splitKey(key);
    let result;
    try { result = { events: group, record: project(kind, id, group) }; }
    catch (error) { result = { events: group, error: error.message }; }
    this.projections.set(key, result);
    return result;
  }
  async packEvents(needs, packs) {
    const out = new Map(), failures = [], base = this.adapter.getBasePath?.();
    for (const [id, keys] of needs) {
      const p = `${PACKS_OF()}/${id}.json`;
      try {
        let info;
        try { info = await this.statOf(p); } catch { info = undefined; }
        const hit = this.bodies.get(id), same = sameStat(hit, info);
        if (same && [...keys].every(k => hit.keys.has(k))) { out.set(id, hit); continue; }
        let text, body;
        try {
          assertPhysicalPath(base, p);
          text = await this.readFile(p, MAX_PACK_BYTES + 1, PACK_MISSING, info);
          body = JSON.parse(text);
        } catch { throw new Error(PACK_MISSING); }
        const pack = packs.get(id);
        packBody(body, text, `${id}.json`, pack?.derived ? null : pack?.index || null);
        const keep = new Set(keys), events = new Map();
        if (same) for (const [k, list] of hit.events) { keep.add(k); events.set(k, list); }
        for (const ev of body.events) {
          const k = keyOf(ev);
          if (!keep.has(k) || (same && hit.events.has(k))) continue;
          pushMap(events, k, ev);
        }
        const entry = { ...statPair(info), keys: keep, events };
        this.bodies.set(id, entry);
        out.set(id, entry);
      } catch (error) { failures.push({ id, path: p, message: error.message }); }
    }
    for (const id of this.bodies.keys()) if (!packs.has(id)) this.bodies.delete(id);
    return { out, failures };
  }
  closure(names) { return [...this.expandTopics(this.coldTopicInfo, this.recordTopics, names)]; }
  async warmTopics(names) {
    const all = this.closure(names).filter(n => !this.thawed.has(n));
    const { failures } = await this.packEvents(this.needsFor(all, this.coldTopicInfo), this.packFiles);
    if (failures.length) throw Object.assign(new Error(failures[0].message), { code: "ORBIT_PACK" });
    for (const n of all) this.thawed.add(n);
    this.generations.thawed++;
    return all;
  }
  async thawNames(names) {
    const added = await this.warmTopics(names);
    try { await this.load({ reassemble: true }); }
    catch (error) {
      for (const n of added) this.thawed.delete(n);
      this.generations.thawed++;
      try { await this.load({ reassemble: true }); } catch {}
      throw Object.assign(error, { code: "ORBIT_PACK" });
    }
    return added;
  }
  async prepare(keysFor) {
    await this.catchUp();
    for (let round = 0; round < 3; round++) {
      const names = new Set();
      for (const k of keysFor()) if (this.isColdKey(k)) for (const n of namesOf(this.recordTopics.get(k))) if (!this.warm.has(n)) names.add(n);
      if (!names.size) return;
      await this.thawNames([...names]);
    }
  }
  selectTopics(spec, required) {
    ensure(plain(spec) && Object.keys(spec).every(k => ["keys", "kind", "path", "review", "hidden"].includes(k)), INVALID_REQUEST);
    const { keys, kind, path, review, hidden } = spec, modes = [keys, kind, hidden].filter(v => v !== undefined).length;
    ensure(modes <= 1 && (modes === 1 || !required) && (kind === undefined || ["decision", "thread"].includes(kind)) && (hidden === undefined || hidden === true)
      && (path === undefined || (kind === "thread" && typeof path === "string")) && (review === undefined || (kind === "decision" && typeof review === "boolean")), INVALID_REQUEST);
    const names = new Set();
    if (keys !== undefined) {
      ensure(Array.isArray(keys) && keys.length > 0 && keys.length <= 1000 && keys.every(k => typeof k === "string" && k.includes("/")
        && has(FIELDS, splitKey(k)[0]) && validId(...splitKey(k))), INVALID_REQUEST);
      for (const k of keys) for (const n of namesOf(this.recordTopics.get(k))) if (!this.warm.has(n)) names.add(n);
      return [...names];
    }
    for (const [n, info] of this.coldTopicInfo) {
      if (this.warm.has(n)) continue;
      let deleted = 0;
      if (hidden || kind) for (const k of info.records) if (this.purged.has(k)) deleted++;
      if (hidden ? (info.kind === "hidden" && this.receipts.has(info.id)) || deleted > 0
        : kind ? info.kind === kind && deleted < info.records.size && (path === undefined || info.path === path) && (review === undefined || info.review === review)
          : true) names.add(n);
    }
    return [...names];
  }
  coldTopics(spec = {}) {
    const topics = this.selectTopics(spec, false).map(n => {
      const info = this.coldTopicInfo.get(n);
      return {
        kind: info.kind, id: info.id, last: info.last, records: [...info.records].map(splitKey),
        ...(info.kind === "decision" ? { status: info.status, review: info.review } : info.kind === "thread" ? { path: info.path, taskId: info.taskId } : {}),
      };
    }).sort((a, b) => cmpTime(b.last, a.last) || a.id.localeCompare(b.id));
    return { count: topics.length, topics };
  }
  thaw(spec) {
    const joined = this.joinWarm(spec);
    if (joined) return joined;
    return this.serialize(async () => {
      this.selectTopics(spec, true);
      if (!this.snapshot) await this.load();
      else if (this.storeEvents) await this.catchUp();
      const names = this.selectTopics(spec, true);
      if (!names.length) return 0;
      await this.thawNames(names);
      return names.filter(n => this.warm.has(n)).length;
    });
  }
  joinWarm(spec) {
    if (!plain(spec) || Object.keys(spec).length !== 1 || !Array.isArray(spec.keys) || !spec.keys.length) return null;
    const batches = new Set();
    for (const k of spec.keys) { const b = this.warmBatches.get(k); if (!b) return null; batches.add(b.done); }
    let names;
    try { names = this.selectTopics(spec, true); } catch { return null; }
    return Promise.all(batches).then(() => names.filter(n => this.warm.has(n)).length);
  }
  capacity() {
    const { active, hidden, loose, packs } = this.stats, limit = this.limits.activeEvents;
    let coldTopics = 0;
    for (const n of this.coldTopicInfo.keys()) if (!this.warm.has(n)) coldTopics++;
    return {
      active, limit, hidden, loose, packs, coldTopics, settleDays: settleTimes(active, limit).days,
      warning: active >= limit ? "full" : active >= limit * 0.6 ? "near" : loose > 100000 ? "files" : "",
    };
  }

  decisionPatch(patch, previous) {
    const format = this.teamSettings().decisionFormat, current = previous?.values || {};
    let result = patch;
    if (has(patch, "links") && format < DECISION_FORMAT) {
      ensure(!patch.links.length && !fieldValue("decision", current, "links").length, EDITING_OFF);
      result = { ...patch };
      delete result.links;
    }
    if (!previous) return result;
    const versions = f => (has(previous.conflicts, f) ? previous.conflicts[f].map(e => stable(e.value)) : [stable(fieldValue("decision", current, f))]);
    const edits = DEFINITION.filter(f => has(patch, f) && !versions(f).includes(stable(patch[f])));
    if (edits.length) ensure(format >= DECISION_FORMAT, EDITING_OFF);
    if (edits.includes("options")) {
      const vers = has(previous.conflicts, "options") ? previous.conflicts.options.map(e => e.value) : [current.options || []];
      const kept = new Set(vers.flat().map(i => i.id)), used = new Set(previous.history.flatMap(e => (Array.isArray(e.patch.options) ? e.patch.options.map(i => i.id) : [])));
      ensure(patch.options.every(i => kept.has(i.id) || !used.has(i.id)), "A new option needs a new ID: the IDs of removed options cannot be used again.");
    }
    return result;
  }
  latestTiebreakAt(id) {
    const record = this.records.get(`decision/${id}`);
    if (!record) return "";
    const breaker = this.teamSettings().tieBreaker || record.values.owner, since = tiebreakSince(record);
    let latest = "";
    for (const f of this.flagged.get(`decision/${id}`) || []) if (f.flag === "tiebreak" && f.actor === breaker && cmpTime(f.at, since) > 0 && cmpTime(f.at, latest) > 0) latest = f.at;
    return latest;
  }
  decisionBallots(id) {
    const ballots = [];
    for (const r of this.records.values()) if (r.kind === "ballot" && (r.values.decisionId === id || r.id.startsWith(`${id}--`))) ballots.push(r);
    return ballots;
  }
  mutate(kind, id, patch, options = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys(kind, id, { ...this.records.get(`${kind}/${id}`)?.values, ...(plain(patch) ? patch : {}) }));
      const previous = this.records.get(`${kind}/${id}`), actor = this.actor();
      const policy = kind === "task" && plain(patch) && previous && !Object.keys(previous.conflicts || {}).length && previous.values.owner !== actor && this.isAdmin(actor)
        ? Object.keys(patch).filter(f => ["permission", "editors"].includes(f)) : [];
      if (policy.length && policy.length < Object.keys(patch).length) {
        const first = this.planRecord(kind, id, Object.fromEntries(Object.entries(patch).filter(([f]) => !policy.includes(f))), options);
        const second = this.planRecord(kind, id, Object.fromEntries(policy.map(f => [f, patch[f]])), { ...options, expectedHeads: undefined }, first);
        return this.commitRecords([first, second], options);
      }
      return this.commitRecords([this.planRecord(kind, id, patch, options)], options);
    });
  }
  planRecord(kind, id, patch, { resolve = false, expectedHeads, notBefore, agent = null } = {}, after = null) {
    const actor = this.requireActor();
    ensure(has(FIELDS, kind) && validId(kind, id), "Invalid record kind or ID.");
    this.assertNotHeld(`${kind}/${id}`);
    validateFields(kind, patch);
    ensure(!has(patch, "owner") && Object.keys(patch).length > 0, "Supply changed fields only; owner is managed by identity.");
    const previous = after ? after.projected : this.get(kind, id);
    ensure(!this.purged.has(`${kind}/${id}`), "This item was deleted. Refresh to see the current list.");
    if (kind === "decision") patch = this.decisionPatch(patch, previous);
    ensure(Object.keys(patch).length > 0, "Supply changed fields only; owner is managed by identity.");
    if (kind === "reaction") ensure(Array.isArray(expectedHeads), "Provide expectedHeads for your reaction.");
    ensure(!["authors", "agent"].some(f => has(patch, f)), AUTHORS_MANAGED);
    ensure(agent === null || agent === undefined || kind === "comment", "Only comments record the agent that wrote them.");
    const authorship = kind === "comment" ? this.authorship(actor, agent) : null;
    if (expectedHeads !== undefined) {
      ensure(Array.isArray(expectedHeads) && stable([...expectedHeads].sort()) === stable(previous?.heads || []), "This record changed during your action. Refresh and review before saving; your draft is not discarded.");
    }
    const conflicts = Object.keys(previous?.conflicts || {});
    ensure(!conflicts.length || (resolve && conflicts.every(f => has(patch, f))), "Review and explicitly resolve every conflicting field before writing.");
    const foreign = Boolean(previous) && previous.values.owner !== actor, admin = foreign && this.isAdmin(actor);
    const reviewTransition = kind === "decision" && foreign && !admin && canTransitionReviewDecision(previous.values, actor, patch, previous.conflicts);
    const onBehalf = admin && (kind === "task" ? ["permission", "editors"].some(f => has(patch, f)) : ADMIN_KINDS.includes(kind));
    if (previous && kind !== "task" && !(admin && ADMIN_KINDS.includes(kind)) && !reviewTransition) ensure(previous.values.owner === actor, "You can edit only your own record.");
    if (onBehalf && kind === "comment") ensure(!has(patch, "text"), ADMIN_WORDS);
    if (kind === "member") ensure(id === actor, "You can edit only your own member card.");
    const values = { ...(previous?.values || { owner: actor }), ...clone(patch), ...(previous ? {} : authorship || {}) };
    validateFields(kind, values, true);
    validateRecord(kind, id, values);
    ensure(!this.archived(kind, id) && !(["ballot", "comment"].includes(kind) && values.decisionId && this.archived("decision", values.decisionId)), ARCHIVED);
    if (previous) {
      for (const f of frozenFields(kind)) if (has(patch, f)) ensure(stable(patch[f]) === stable(fieldValue(kind, previous.values, f)), `${f} is immutable. Create a new record for a revised definition.`);
      if (kind === "task" && !admin) assertCanEdit({ ...previous, conflicts: resolve ? {} : previous.conflicts }, actor, patch);
    }
    if (kind === "member") {
      const tokens = [values.label, ...(values.aliases || [])].map(v => v.normalize("NFKC").toLowerCase());
      for (const m of this.list("member")) if (m.id !== id) {
        const other = [m.id, m.values.label, ...(m.values.aliases || [])].filter(Boolean).map(v => v.normalize("NFKC").toLowerCase());
        ensure(!tokens.some(v => other.includes(v)), "This alias already belongs to another member.");
      }
    }
    const settling = Boolean(previous) && (kind === "decision" ? patch.status === "closed" && Object.keys(patch).every(f => ["status", "outcome", "rationale"].includes(f))
      : kind === "comment" && Object.entries(patch).every(([f, v]) => ["resolved", "deleted"].includes(f) && v === true));
    ensure(this.stats.active + (after ? 1 : 0) < this.limits.activeEvents || settling, ACTIVE_FULL);
    ensure(!previous || previous.history.length < MAX_RECORD_EVENTS, RECORD_FULL);
    ensure(notBefore === undefined || (typeof notBefore === "number" && Number.isFinite(notBefore)) || iso(notBefore), "Invalid write time.");
    const decision = kind === "ballot" ? this.get("decision", values.decisionId) : null, format = this.teamSettings().decisionFormat;
    const voteInfo = decision && !Object.keys(decision.conflicts).length ? t => voteDeadline(decision, this.decisionBallots(decision.id), format, t) : null;
    let ballotFloor = decision ? definitionChangedAt(decision) : "";
    const deadline = ballotFloor ? voteInfo?.(Date.now()).deadline : "";
    if (ballotFloor && deadline && Date.parse(ballotFloor) >= Date.parse(deadline) - 1) ballotFloor = Date.parse(deadline) - 2;
    const at = stampAfter(notBefore, kind === "decision" && previous && (patch.status === "open" || DEFINITION.some(f => has(patch, f))) ? this.latestTiebreakAt(id) : "", ballotFloor, after?.event.at || "");
    let extFlag = null;
    if (kind === "ballot") {
      ensure(id === `${values.decisionId}--${actor}`, "You can write only your own ballot.");
      ensure(decision && decision.values.status === "open", "Decision missing or closed.");
      const extInfo = voteInfo ? voteInfo(Date.parse(at)) : null;
      validateBallot(decision, values, actor, at, extInfo?.deadline);
      if (format >= DECISION_FORMAT && extInfo && extInfo.extensions > 0) {
        const persisted = extensionOf(decision, this.flagged.get(`decision/${decision.id}`) || []);
        if (!persisted || persisted.extensions < extInfo.extensions) {
          extFlag = { schema: VERSION, id: newId(), actor, at, flag: "extension", entities: [["decision", decision.id]], deadline: extInfo.deadline, extensions: extInfo.extensions, reason: extInfo.unanswered || "quorum", since: extensionSince(decision) };
          extensionFlagEnvelope(extFlag);
        }
      }
    }
    const requireRecord = (type, target) => {
      const linked = this.get(type, target) || (type === "task" && this.externalTask(target));
      ensure(linked && !Object.keys(linked.conflicts || {}).length, `Linked ${type} is missing or conflicted.`);
      return linked;
    };
    if (kind === "task") {
      ensure(!values.blockedBy.includes(id), "A task cannot block itself.");
      for (const t of values.blockedBy) requireRecord("task", t);
      const visited = new Set();
      const checkCycle = t => {
        ensure(t !== id, "Task dependencies would form a cycle.");
        if (visited.has(t)) return;
        visited.add(t);
        for (const p of this.get("task", t)?.values.blockedBy || []) checkCycle(p);
      };
      values.blockedBy.forEach(checkCycle);
      if (values.decisionId && !this.purged.has(`decision/${values.decisionId}`)) requireRecord("decision", values.decisionId);
      const parents = new Set([id]);
      for (let p = values.parentId; p;) {
        ensure(!parents.has(p), "Subtasks would form a cycle.");
        parents.add(p);
        p = requireRecord("task", p).values?.parentId;
      }
    }
    if (kind === "decision" && values.taskId) requireRecord("task", values.taskId);
    const checkComment = () => {
      if (kind !== "comment") return;
      const topic = values.documentId ? this.externalDocument(values, id) : requireRecord(values.decisionId ? "decision" : "task", values.decisionId || values.taskId);
      if (!topic || Object.keys(topic.conflicts || {}).length || !this.isAdmin(actor)) assertCanEdit(topic, actor);
      if (values.documentId) {
        ensure(values.parentId ? values.documentId !== id : values.documentId === id, "A document topic ID must be its root comment ID.");
        if (values.parentId) {
          const root = requireRecord("comment", values.documentId);
          ensure(root.values.documentId === values.documentId && !root.values.parentId, "Document thread root is unavailable.");
        }
      }
      const seen = new Set([id]);
      for (let pid = values.parentId; pid;) {
        ensure(!seen.has(pid), "Comment parents would form a cycle.");
        seen.add(pid);
        const parent = requireRecord("comment", pid);
        ensure((parent.values.taskId || "") === (values.taskId || "") && (parent.values.decisionId || "") === (values.decisionId || "") && (parent.values.documentId || "") === (values.documentId || ""), "Reply must belong to the same topic.");
        if (!previous) ensure(!parent.values.resolved, "Reopen the resolved thread before replying.");
        pid = parent.values.parentId;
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
    const event = { schema: VERSION, id: newId(), entity: kind, entityId: id, actor: onBehalf ? previous.values.owner : actor, at, parents: previous?.heads || [], patch: previous ? { ...clone(patch), ...(authorship || {}) } : values };
    envelope(event);
    const receipt = onBehalf ? { schema: VERSION, event: event.id, entity: kind, entityId: id, admin: actor, owner: event.actor, at } : null;
    if (receipt) adminReceiptEnvelope(receipt);
    const body = jsonLine(event);
    ensure(Buffer.byteLength(body, "utf8") <= MAX_BYTES, "Event is too large.");
    const projected = project(kind, id, [...(previous?.history || []), event]);
    const recheck = afterBeforeWrite => {
      ensure(this.actor() === actor, IDENTITY_CHANGED);
      if (!afterBeforeWrite && previous && kind === "task" && !admin) assertCanEdit({ ...previous, conflicts: resolve ? {} : previous.conflicts }, actor, patch);
      checkComment(); checkReaction();
    };
    return { kind, id, values, event, receipt, extFlag, body, projected, recheck };
  }
  authorship(actor, agent) {
    const known = agent === null || agent === undefined ? null : agentIdentity().normalizeAgent(agent);
    ensure(agent === null || agent === undefined || Boolean(known), agentIdentity().INVALID_AGENT);
    return { authors: [...agentIdentity().authorsFor(actor, known)], ...(known ? { agent: { harness: known.harness, model: known.model } } : {}) };
  }
  async commitRecords(plans, { beforeWrite, onPending } = {}) {
    const base = this.adapter.getBasePath?.(), last = plans[plans.length - 1];
    let copy = null;
    const pending = () => (copy ??= this.pendingCopy(last));
    if (typeof onPending === "function") {
      try { onPending(pending()); } catch (error) { this.logger?.warn?.("journal.pending-failed", { error: error?.message || "Error" }); }
    }
    for (const plan of plans) {
      plan.path = eventPath(plan.event);
      await this.ensureFolder(parentOf(plan.path));
      assertPhysicalPath(base, plan.path);
      ensure(!await this.adapter.exists(plan.path), UUID_COLLISION);
    }
    for (const plan of plans) plan.recheck(false);
    await beforeWrite?.();
    for (const plan of plans) plan.recheck(true);
    const written = await this.unpack([...new Set(plans.flatMap(p => touchKeys(p.kind, p.id, p.values)))]);
    for (const plan of plans) written.push(...await this.writePlan(plan));
    return this.settleWrite(written, () => this.get(last.kind, last.id), pending);
  }
  async writePlan({ event, receipt, extFlag, path, body }) {
    const written = [];
    try {
      if (receipt) await this.stageWrite("receipt", recordAt("admin", event.id, event.at), jsonLine(receipt), written);
      if (extFlag) await this.stageWrite("flag", `${FLAGS_OF()}/${extFlag.id}.json`, jsonLine(extFlag), written);
      await this.stageWrite("event", path, body, written);
    } catch (error) { await this.removeQuietly(written); throw error; }
    return written;
  }
  async stageWrite(kind, path, body, written) {
    const base = this.adapter.getBasePath?.();
    await this.ensureFolder(parentOf(path));
    assertPhysicalPath(base, path);
    ensure(!await this.adapter.exists(path), UUID_COLLISION);
    if (typeof this.adapter.rename !== "function") {
      try { await this.adapter.write(path, body); }
      catch (error) { await this.removeQuietly([path]); throw error; }
      written.push(path);
      return;
    }
    const folder = place("staging"), temporary = `${folder}/${kind}-${path.slice(path.lastIndexOf("/") + 1)}.tmp`;
    await this.ensureFolder(folder);
    assertPhysicalPath(base, temporary);
    try { await this.adapter.write(temporary, body); await this.adapter.rename(temporary, path); }
    catch (error) { await this.removeQuietly([temporary]); throw error; }
    written.push(path);
  }
  async removeQuietly(files) { for (const p of files) try { await this.adapter.remove?.(p); } catch {} }
  pendingCopy({ projected, receipt, event }) {
    const copy = clone(projected);
    if (receipt) for (const e of copy.history) if (e.id === event.id) e.by = receipt.admin;
    return freeze(copy);
  }
  async settleWrite(files, loaded, fallback) {
    try { await this.load({ paths: files }); } catch { return fallback(); }
    return loaded() ?? fallback();
  }
  async writeNewJson(folder, path, value) {
    await this.ensureFolder(folder);
    assertPhysicalPath(this.adapter.getBasePath?.(), path);
    ensure(!await this.adapter.exists(path), UUID_COLLISION);
    await this.adapter.write(path, jsonLine(value));
  }

  purgeTargets(kind, id) {
    const keys = new Set([`${kind}/${id}`]), comments = this.list("comment");
    const thread = rootId => {
      const queue = [rootId];
      while (queue.length) {
        const cur = queue.shift();
        keys.add(`comment/${cur}`);
        for (const c of comments) if (c.values.parentId === cur && !keys.has(`comment/${c.id}`)) queue.push(c.id);
      }
    };
    if (kind === "comment") {
      if (this.get("comment", id)?.values.documentId === id) for (const c of comments) if (c.values.documentId === id) keys.add(`comment/${c.id}`);
      thread(id);
    }
    if (kind === "decision") {
      for (const b of this.list("ballot")) if (b.values.decisionId === id || b.id.startsWith(`${id}--`)) keys.add(`ballot/${b.id}`);
      for (const c of comments) if (c.values.decisionId === id) thread(c.id);
    }
    for (const r of this.list("reaction")) if (keys.has(`comment/${r.values.commentId}`)) keys.add(`reaction/${r.id}`);
    return [...keys];
  }
  async ensureFolder(root) {
    const parts = root.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      if (!await this.adapter.exists(folder)) {
        try { await this.adapter.mkdir(folder); }
        catch (error) { if (!await this.adapter.exists(folder)) throw error; }
      }
    }
  }
  archived(kind, id) { return this.records.get(`${kind}/${id}`)?.archived || null; }
  hidden(kind, id) {
    const r = this.receipts.get(this.hiddenBy.get(`${kind}/${id}`));
    return r ? { receipt: r.id, actor: r.actor, at: r.at } : null;
  }
  receiptList() {
    return [...this.receipts.values()].sort((a, b) => cmpTime(b.at, a.at) || a.id.localeCompare(b.id)).map(r => {
      const entities = r.entities.map(([kind, id]) => {
        const values = this.hiddenRecords.get(`${kind}/${id}`)?.values;
        const label = String(values?.title || values?.text || "").replace(/\s+/g, " ").trim().slice(0, 80);
        return { kind, id, available: Boolean(values) || this.isColdKey(`${kind}/${id}`), ...(label ? { label } : {}) };
      });
      return { id: r.id, actor: r.actor, at: r.at, entities, restorable: entities.some(e => e.available) };
    });
  }
  async writeBack(keys) {
    const base = this.adapter.getBasePath?.(), written = [];
    for (const key of keys) for (const ev of causalOrder(this.groups.get(key) || [])) {
      if (this.loose.has(ev.id)) continue;
      const p = eventPath(ev), body = jsonLine(ev);
      assertPhysicalPath(base, p);
      if (await this.adapter.exists(p)) continue;
      ensure(Buffer.byteLength(body, "utf8") <= MAX_BYTES, "Event is too large.");
      await this.ensureFolder(parentOf(p));
      await this.adapter.write(p, body);
      written.push(p);
    }
    return written;
  }
  async unpack(keys) {
    const records = new Set();
    for (const k of keys) for (const n of namesOf(this.recordTopics.get(k))) for (const r of this.coldTopicInfo.get(n)?.records || []) records.add(r);
    return records.size ? this.writeBack([...records]) : [];
  }

  restore(receiptId, { beforeWrite } = {}) {
    return this.serialize(async () => {
      const named = () => (this.receipts.get(receiptId)?.entities || []).map(([k, i]) => `${k}/${i}`);
      await this.prepare(named);
      const actor = this.requireActor(), receipt = this.receipts.get(receiptId);
      ensure(receipt, "This deletion no longer exists. Refresh to see the current list.");
      ensure(receipt.actor === actor || this.isAdmin(actor), "Only the member who deleted these items can restore them.");
      ensure(receipt.entities.some(([k, i]) => this.hiddenRecords.has(`${k}/${i}`) || this.isColdKey(`${k}/${i}`)), "These items' events are no longer in the vault. Restore them from Git history.");
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before the restore.");
      const p = `${PURGED_OF()}/${receipt.id}.json`;
      assertPhysicalPath(this.adapter.getBasePath?.(), p);
      ensure(await this.adapter.exists(p), "This deletion no longer exists. Refresh to see the current list.");
      const unpacked = await this.unpack(named());
      await this.adapter.remove(p);
      const keys = receipt.entities.map(([k, i]) => `${k}/${i}`);
      return this.settleWrite([...unpacked, p], () => keys.filter(k => this.records.has(k)), () => this.restoredKeys(receipt, keys));
    });
  }
  restoredKeys(receipt, keys) {
    const hidden = new Set();
    for (const other of this.receipts.values()) if (other.id !== receipt.id) for (const [k, i] of other.entities) hidden.add(`${k}/${i}`);
    return keys.filter(k => !hidden.has(k) && (this.hiddenRecords.has(k) || this.records.has(k)));
  }
  archive(kind, id, { expectedHeads, beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys(kind, id, this.records.get(`${kind}/${id}`)?.values));
      const actor = this.requireActor();
      ensure(FLAGGABLE.archived.includes(kind) && validId(kind, id), "Only decisions can be archived.");
      this.assertNotHeld(`${kind}/${id}`);
      const record = this.get(kind, id);
      ensure(record, ITEM_GONE);
      ensure(record.values.owner === actor || this.isAdmin(actor), "You can archive only your own decisions.");
      ensure(!record.archived, "This decision is already archived.");
      ensure(Array.isArray(expectedHeads) && stable([...expectedHeads].sort()) === stable(record.heads), "This item changed during your action. Review it before archiving.");
      const flag = { schema: VERSION, id: newId(), actor, at: new Date().toISOString(), flag: "archived", entities: [[kind, id]] };
      flagEnvelope(flag);
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before archiving.");
      const p = `${FLAGS_OF()}/${flag.id}.json`;
      await this.writeNewJson(FLAGS_OF(), p, flag);
      return this.settleWrite([p], () => this.get(kind, id), () => freeze({ ...record, archived: { flag: flag.id, actor: flag.actor, at: flag.at } }));
    });
  }
  unarchive(kind, id, { beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys(kind, id, this.records.get(`${kind}/${id}`)?.values));
      const actor = this.requireActor();
      this.assertNotHeld(`${kind}/${id}`);
      const record = this.get(kind, id);
      ensure(record?.archived, "This decision is not archived. Refresh to see the current list.");
      ensure(record.values.owner === actor || this.isAdmin(actor), "You can restore only your own decisions.");
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before restoring.");
      const removed = [];
      for (const f of this.flagged.get(`${kind}/${id}`) || []) {
        if (f.flag !== "archived") continue;
        const p = `${FLAGS_OF()}/${f.id}.json`;
        assertPhysicalPath(this.adapter.getBasePath?.(), p);
        if (await this.adapter.exists(p)) await this.adapter.remove(p);
        removed.push(p);
      }
      return this.settleWrite(removed, () => this.get(kind, id), () => freeze(Object.fromEntries(Object.entries(record).filter(([f]) => f !== "archived"))));
    });
  }
  tiebreak(id, choice, { beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys("decision", id, this.records.get(`decision/${id}`)?.values));
      const actor = this.requireActor(), team = this.teamSettings();
      ensure(isUuid(id) && typeof choice === "string" && OPTION_ID.test(choice), "Invalid tie-break.");
      ensure(team.decisionFormat >= DECISION_FORMAT, EDITING_OFF);
      this.assertNotHeld(`decision/${id}`);
      const record = this.get("decision", id);
      ensure(record, ITEM_GONE);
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
      const p = `${FLAGS_OF()}/${flag.id}.json`;
      await this.writeNewJson(FLAGS_OF(), p, flag);
      return this.settleWrite([p], () => this.get("decision", id), () => this.get("decision", id));
    });
  }
  persistExtension(id, { now = Date.now(), beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys("decision", id, this.records.get(`decision/${id}`)?.values));
      const actor = this.requireActor(), team = this.teamSettings();
      ensure(isUuid(id), "Invalid decision ID.");
      this.assertNotHeld(`decision/${id}`);
      const record = this.get("decision", id);
      ensure(record, ITEM_GONE);
      if (team.decisionFormat < DECISION_FORMAT || record.values.status !== "open" || !record.values.closesAt || record.archived || Object.keys(record.conflicts || {}).length) {
        return { extended: false, extensions: record.extension?.extensions || 0, deadline: record.values.closesAt || "", record };
      }
      const info = voteDeadline(record, this.decisionBallots(id), team.decisionFormat, now);
      const persisted = extensionOf(record, this.flagged.get(`decision/${id}`) || []);
      if (info.extensions <= 0 || (persisted && persisted.extensions >= info.extensions)) {
        return { extended: false, extensions: persisted?.extensions || info.extensions, deadline: info.deadline, record };
      }
      const flag = {
        schema: VERSION, id: newId(), actor, at: new Date(now instanceof Date ? now.getTime() : Number(now)).toISOString(),
        flag: "extension", entities: [["decision", id]], deadline: info.deadline, extensions: info.extensions,
        reason: info.unanswered || "quorum", since: extensionSince(record),
      };
      extensionFlagEnvelope(flag);
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before recording the deadline extension.");
      const p = `${FLAGS_OF()}/${flag.id}.json`;
      await this.writeNewJson(FLAGS_OF(), p, flag);
      const out = () => ({ extended: true, extensions: info.extensions, deadline: info.deadline, record: this.get("decision", id) });
      return this.settleWrite([p], out, out);
    });
  }
  purge(kind, id, { expectedHeads, beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys(kind, id, this.records.get(`${kind}/${id}`)?.values));
      const actor = this.requireActor();
      ensure(PURGEABLE.includes(kind) && validId(kind, id), "Only comments and decisions can be deleted.");
      this.assertNotHeld(`${kind}/${id}`);
      const record = this.get(kind, id);
      ensure(record, ITEM_GONE);
      ensure(record.values.owner === actor || this.isAdmin(actor), "You can delete only your own comments and decisions.");
      ensure(Array.isArray(expectedHeads) && stable([...expectedHeads].sort()) === stable(record.heads), "This item changed during your action. Review it before deleting.");
      const keys = this.purgeTargets(kind, id);
      const receipt = { schema: VERSION, id: newId(), actor, at: new Date().toISOString(), entities: keys.map(k => [k.slice(0, k.indexOf("/")), k.slice(k.indexOf("/") + 1)]) };
      receiptEnvelope(receipt);
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before the deletion.");
      const unpacked = await this.unpack(keys), p = `${PURGED_OF()}/${receipt.id}.json`;
      await this.writeNewJson(PURGED_OF(), p, receipt);
      return this.settleWrite([...unpacked, p], () => keys, () => keys);
    });
  }

  topicMap() {
    const topics = new Map(), topicOf = new Map(), children = new Map(), comments = [];
    const add = (name, key) => {
      if (!topics.has(name)) topics.set(name, { kind: name.slice(0, name.indexOf(":")), id: name.slice(name.indexOf(":") + 1), keys: [] });
      topics.get(name).keys.push(key);
      topicOf.set(key, name);
    };
    for (const [k, r] of this.records) {
      if (r.kind === "decision") add(`decision:${r.id}`, k);
      if (r.kind !== "comment") continue;
      comments.push(r);
      if (r.values.parentId) pushMap(children, r.values.parentId, r);
    }
    for (const [k, r] of this.records) {
      if (r.kind !== "ballot") continue;
      const d = r.values.decisionId || r.id.slice(0, 36);
      if (topics.has(`decision:${d}`)) add(`decision:${d}`, k);
    }
    for (const r of comments) {
      const { decisionId, documentId, parentId, taskId } = r.values, k = `comment/${r.id}`;
      if (decisionId) { if (topics.has(`decision:${decisionId}`)) add(`decision:${decisionId}`, k); }
      else if (documentId) {
        const root = this.records.get(`comment/${documentId}`);
        if (root && root.values.documentId === root.id && !root.values.parentId) add(`thread:${documentId}`, k);
      } else if (!parentId && taskId) {
        const queue = [r];
        while (queue.length) {
          const cur = queue.shift();
          add(`thread:${r.id}`, `comment/${cur.id}`);
          for (const ch of children.get(cur.id) || []) if (!topicOf.has(`comment/${ch.id}`) && !ch.values.decisionId && !ch.values.documentId) queue.push(ch);
        }
      }
    }
    for (const [k, r] of this.records) {
      const name = r.kind === "reaction" && topicOf.get(`comment/${r.values.commentId}`);
      if (name) add(name, k);
    }
    for (const k of this.hiddenRecords.keys()) {
      const id = this.hiddenBy.get(k), name = `hidden:${id}`;
      if (!topics.has(name)) topics.set(name, { kind: "hidden", id, keys: [] });
      topics.get(name).keys.push(k);
    }
    return topics;
  }
  settledTopics(now, settle) {
    const result = [], team = this.teamSettings();
    for (const [name, topic] of this.topicMap()) {
      if (topic.keys.some(k => this.heldRefs.has(k))) continue;
      const records = topic.keys.map(k => this.records.get(k) || this.hiddenRecords.get(k)), events = records.flatMap(r => r.history);
      if (events.some(e => this.legacyIds.has(e.id))) continue;
      const last = events.reduce((lat, e) => (cmpTime(e.at, lat) > 0 ? e.at : lat), "");
      const settled = decision => {
        const st = decisionState(decision, records.filter(r => r.kind === "ballot"), { team, now });
        if (st.phase === "draft" || st.phase === "closed") return "";
        if (st.phase !== "ended" || st.waiting) return null;
        return st.decidedBy === "tiebreak" && cmpTime(decision.tiebreak.at, st.deadline) > 0 ? decision.tiebreak.at : st.deadline;
      };
      let owner, since = last, threshold = settle.topics, entry;
      if (topic.kind === "hidden") {
        const r = this.receipts.get(topic.id);
        if (!r) continue;
        owner = r.actor; since = r.at; threshold = settle.hidden;
        entry = { kind: "hidden", id: topic.id, last, records: [] };
      } else {
        if (records.some(r => Object.keys(r.conflicts).length)) continue;
        const head = this.records.get(`${topic.kind === "decision" ? "decision" : "comment"}/${topic.id}`).values;
        if (topic.kind === "thread" && head.taskId) continue;
        const ended = topic.kind === "decision" ? settled(this.records.get(`decision/${topic.id}`)) : "";
        if (topic.kind === "decision" ? ended === null : head.resolved !== true && head.deleted !== true) continue;
        if (ended && cmpTime(ended, since) > 0) since = ended;
        owner = head.owner;
        if (topic.kind === "decision" && head.status === "draft") threshold = Math.max(settle.topics, 30 * DAY);
        entry = topic.kind === "decision"
          ? { kind: "decision", id: topic.id, last, records: [], status: head.status, ...(isReviewDecision(head) ? { review: true } : {}) }
          : { kind: "thread", id: topic.id, last, records: [], path: head.documentId ? head.anchor?.path || "" : "", taskId: head.taskId || "" };
      }
      if (!last || Date.parse(since) > now - threshold) continue;
      result.push({ name, keys: topic.keys, owner, since, threshold, entry, events });
    }
    return result;
  }
  retirement(now, settle, { force = false } = {}) {
    const monthNow = new Date(now).toISOString().slice(0, 7);
    const topics = this.settledTopics(now, settle)
      .map(t => ({ ...t, loose: t.events.filter(e => this.rootPaths.has(e.id)).sort(byId) }))
      .filter(t => t.loose.length)
      .sort((a, b) => cmpTime(a.since, b.since) || a.name.localeCompare(b.name));
    const count = topics.reduce((sum, t) => sum + t.loose.length, 0);
    if (!topics.length || (!force && count < 20 && !topics.some(t => t.since.slice(0, 7) < monthNow || Date.parse(t.since) <= now - t.threshold - 7 * DAY))) return null;
    const packed = [], fresh = [];
    for (const t of topics) {
      const own = new Map();
      for (const ev of t.loose) {
        const copy = this.packedEvents.get(ev.id);
        if (copy && namesOf(this.packedTopics.get(ev.id)).includes(t.name)) {
          ensure(stable(copy) === stable(ev), DISAGREE);
          packed.push(copy);
          continue;
        }
        pushMap(own, keyOf(ev), ev);
      }
      if (own.size) fresh.push({ ...t, own });
    }
    const holders = new Set(topics.filter(t => this.coldTopicInfo.has(t.name)).flatMap(t => [...this.coldTopicInfo.get(t.name).packs]));
    return { topics: topics.length, packed, holders, packs: this.planPacks(fresh) };
  }
  planPacks(topics) {
    const packs = [], size = v => Buffer.byteLength(JSON.stringify(v), "utf8") + 1;
    const BODY = MAX_PACK_BYTES - 4096, INDEX = MAX_INDEX_BYTES - 4096;
    let pack = null;
    const open = () => { pack = { entries: new Map(), listed: new Set(), events: [], topicBytes: 0, eventBytes: 0 }; packs.push(pack); };
    const room = (count, evBytes, tBytes) => Boolean(pack) && pack.events.length + count <= MAX_PACK_EVENTS
      && pack.topicBytes + tBytes + pack.eventBytes + evBytes <= BODY && pack.topicBytes + tBytes <= INDEX;
    for (const topic of topics) {
      const base = size(topic.entry);
      for (const [k, events] of topic.own) {
        const pair = splitKey(k), bytes = events.map(size);
        const cost = () => (pack?.listed.has(k) ? 0 : size(pair)) + (pack?.entries.has(topic.name) ? 0 : base);
        if (!room(events.length, bytes.reduce((s, v) => s + v, 0), cost())) open();
        for (let start = 0; start < events.length;) {
          let end = start, used = 0;
          while (end < events.length && room(end - start + 1, used + bytes[end], cost())) used += bytes[end++];
          if (end === start) { ensure(pack.events.length, "History pack is too large."); open(); continue; }
          if (!pack.entries.has(topic.name)) { pack.entries.set(topic.name, { ...topic.entry, records: [] }); pack.topicBytes += base; }
          if (!pack.listed.has(k)) { pack.entries.get(topic.name).records.push(pair); pack.listed.add(k); pack.topicBytes += size(pair); }
          pack.events.push(...events.slice(start, end));
          pack.eventBytes += used;
          start = end;
        }
      }
    }
    return packs.map(item => ({ topics: [...item.entries.values()], events: item.events.sort(byId) }));
  }
  async writePack({ topics, events }, actor) {
    const id = newId(), at = new Date().toISOString(), base = this.adapter.getBasePath?.();
    const bodyText = `${JSON.stringify({ schema: VERSION, id, actor, at, topics, events })}\n`;
    const indexText = `${JSON.stringify({ schema: VERSION, id, actor, at, topics, count: events.length, bytes: textBytes(bodyText) })}\n`;
    ensure(textBytes(bodyText) <= MAX_PACK_BYTES && textBytes(indexText) <= MAX_INDEX_BYTES, "History pack is too large.");
    packBody(JSON.parse(bodyText), bodyText, `${id}.json`, packIndex(JSON.parse(indexText), `${id}.index.json`));
    await this.ensureFolder(PACKS_OF());
    const bodyPath = `${PACKS_OF()}/${id}.json`, indexPath = `${PACKS_OF()}/${id}.index.json`;
    for (const p of [bodyPath, indexPath, `${bodyPath}.tmp`, `${indexPath}.tmp`]) {
      assertPhysicalPath(base, p);
      ensure(!await this.adapter.exists(p), UUID_COLLISION);
    }
    ensure(this.actor() === actor, IDENTITY_CHANGED);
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
    ensure(body.events.length === events.length && body.events.every((e, i) => stable(e) === stable(events[i])), "The written history pack differs from its events; nothing was removed.");
    return { id, events: body.events, files: [bodyPath, indexPath] };
  }
  async removeTemporary(now) {
    const base = this.adapter.getBasePath?.();
    let removed = 0;
    for (const [folder, pattern] of [[place("staging"), /^(?:event|receipt|flag)-[0-9a-f-]{36}\.json\.tmp$/], [PACKS_OF(), PACK_TEMPORARY]]) {
      if (!await this.adapter.exists(folder)) continue;
      for (const p of (await this.adapter.list(folder)).files) {
        if (!pattern.test(p.slice(folder.length + 1))) continue;
        const mtime = mtimeOf(await this.statOf(p));
        if (!Number.isFinite(mtime) || !(now - mtime > DAY)) continue;
        assertPhysicalPath(base, p);
        await this.adapter.remove(p);
        removed++;
      }
    }
    return removed;
  }
  async heal() {
    const keys = new Set();
    for (const k of this.records.keys()) {
      const events = this.groups.get(k) || [], loose = events.filter(e => this.loose.has(e.id));
      if (!loose.length || loose.length === events.length) continue;
      const ids = new Set(loose.map(e => e.id));
      if (!loose.some(e => !e.parents.length) || loose.some(e => e.parents.some(p => !ids.has(p)))) keys.add(k);
    }
    for (const topic of this.topicMap().values()) {
      if (topic.kind === "hidden") continue;
      let fresh = false, packedOnly = false;
      for (const k of topic.keys) for (const ev of this.groups.get(k) || []) {
        if (!this.loose.has(ev.id)) packedOnly = true;
        else if (!this.packedEvents.has(ev.id)) fresh = true;
      }
      if (fresh && packedOnly) for (const k of topic.keys) keys.add(k);
    }
    const written = keys.size ? (await this.unpack([...keys])).length : 0;
    if (written) await this.load();
    return written;
  }
  async removeLoose(events, summary) {
    const base = this.adapter.getBasePath?.();
    for (const ev of retireOrder(events)) {
      const p = this.rootPaths.get(ev.id) || eventPath(ev);
      assertPhysicalPath(base, p);
      if (!await this.adapter.exists(p)) continue;
      ensure(stable(JSON.parse(await this.adapter.read(p))) === stable(ev), DISAGREE);
      await this.adapter.remove(p);
      summary.removed++;
    }
  }
  async repair() {
    const restored = [...this.coldTopicInfo].filter(([, info]) => info.kind === "hidden" && !this.receipts.has(info.id));
    if (!restored.length) return 0;
    const gone = new Set(restored.map(([n]) => n)), keys = new Set();
    for (const [, info] of restored) for (const k of info.records) {
      if (!this.purged.has(k) && !namesOf(this.recordTopics.get(k)).some(n => !gone.has(n))) keys.add(k);
    }
    if (!keys.size) return 0;
    const cold = [...new Set([...keys].flatMap(k => namesOf(this.recordTopics.get(k))))].filter(n => !this.warm.has(n));
    if (cold.length) { try { await this.thawNames(cold); } catch { return 0; } }
    const written = (await this.writeBack([...keys])).length;
    if (written) await this.load();
    return written;
  }
  compact({ now = Date.now(), force = false } = {}) {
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
        const plan = this.retirement(now, settle, { force });
        if (!plan) return summary.repaired || summary.healed || summary.temporary ? summary : { ...summary, reason: "not-ready" };
        const written = [];
        for (const pack of plan.packs) written.push(await this.writePack(pack, actor));
        for (const pack of written) { summary.packs.push(pack.id); summary.events += pack.events.length; }
        const files = [...written.flatMap(p => p.files), ...[...plan.holders].flatMap(id => [`${PACKS_OF()}/${id}.json`, `${PACKS_OF()}/${id}.index.json`])];
        let ignored = false;
        try { ignored = (await this.checkIgnore(files)) === true; } catch { ignored = false; }
        this.passNotes = ignored ? [{ path: `${PACKS_OF()}/`, message: PACKS_IGNORED() }] : [];
        if (ignored) return { ...summary, reason: "ignored" };
        await this.removeLoose([...written.flatMap(p => p.events), ...plan.packed], summary);
        summary.topics = plan.topics;
        return summary;
      } finally { try { await this.load(); } catch {} }
    });
  }
}

module.exports = { Journal, loginFromEmail, readIdentity };
