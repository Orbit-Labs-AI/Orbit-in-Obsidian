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
const { assertCanEdit, canEdit, isAdmin } = require("./permissions");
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

const JOURNAL_OPTIONS = Object.freeze([
  "adapter", "actor", "onChange", "externalTask", "externalDocument", "fileStat", "limits", "checkIgnore", "team", "isAdmin",
  "logger", "configDir", "storeEvents", "nextFrame", "comments",
]);
const commentRecords = () => require("./comment-records");
const COMMENT_FORMAT_OFF = "Comment format 2 is off for the team. A maintainer turns it on in Orbit Comments' settings.";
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
  if (Object.keys(value).some((key) => !ENVELOPE_KEYS.has(key))) return true;
  if (typeof value.schema === "number" && value.schema > VERSION) return true;
  if (typeof value.entity === "string" && !has(FIELDS, value.entity)) return true;
  return has(FIELDS, value.entity) && plain(value.patch) && Object.keys(value.patch).some((key) => key !== "owner" && !FIELDS[value.entity].includes(key));
}

function eventProblem(error, value) {
  const newer = newerEvent(value);
  return { kind: newer ? "newer" : "invalid", reason: newer ? HELD_NEWER : String(error?.message || error || "Invalid event."), key: plain(value) ? safeKey(value.entity, value.entityId) : "", actor: plain(value) && typeof value.actor === "string" ? value.actor : "" };
}

function flagProblem(error, value) {
  const listed = plain(value) && Array.isArray(value.entities) && Array.isArray(value.entities[0]) ? value.entities[0] : [];
  const newer = plain(value) && (Object.keys(value).some((key) => !FLAG_KEYS.has(key)) || (typeof value.schema === "number" && value.schema > VERSION)
    || (typeof value.flag === "string" && !has(FLAGGABLE, value.flag)));
  return { kind: newer ? "newer" : "invalid", reason: newer ? HELD_NEWER : String(error?.message || error || "Invalid record flag."), key: newer ? safeKey(listed[0], listed[1]) : "", actor: plain(value) && typeof value.actor === "string" ? value.actor : "" };
}

function entitledBy(kind, id, actor, record) {
  if (kind === "ballot") return Boolean(actor) && actor === (/--([^/]+)$/.exec(id)?.[1] || "");
  const values = record?.values || {};
  if (typeof values.owner !== "string" || !values.owner) return true;
  if (actor === values.owner || isAdmin(actor)) return true;
  if (kind === "comment" || kind === "reaction") return false;
  return canEdit({ values }, actor);
}

function heldProblem(message, kind, key = "", actor = "") {
  return Object.assign(new Error(message), { held: { kind, reason: message, key, actor } });
}

function gitOutput(basePath, args) {
  return new Promise((resolve) => {
    execFile("git", ["-C", basePath, ...args], { timeout: 5000, maxBuffer: 8192, windowsHide: true },
      (error, stdout) => resolve({ error, stdout }));
  });
}

async function readIdentity(basePath) {
  const [top, email] = await Promise.all([
    gitOutput(basePath, ["rev-parse", "--show-toplevel"]),
    gitOutput(basePath, ["config", "--get", "user.email"]),
  ]);
  if (top.error) throw new Error("Cannot read this vault's Git repository. Git must be installed and the vault must be a repository.");
  ensure(fs.realpathSync(paths.resolve(top.stdout.trim())) === fs.realpathSync(paths.resolve(basePath)), "The vault must be the Git repository root.");
  if (email.error && email.error.code !== 1) throw new Error("Git user.email could not be read. No identity was selected.");
  return loginFromEmail(email.stdout);
}

class Journal {
  constructor(options) {
    const unknown = Object.keys(plain(options) ? options : {}).filter((key) => !JOURNAL_OPTIONS.includes(key));
    ensure(plain(options) && !unknown.length, `Unknown journal option: ${unknown.join(", ") || "options"}.`);
    const { adapter, actor, onChange = () => {}, externalTask = () => false, externalDocument = () => null, fileStat = null, limits = {}, checkIgnore = null, team = null, isAdmin = null, logger = null, configDir = ".obsidian", storeEvents = false, nextFrame = null } = options;
    this.logger = logger;
    this.adapter = adapter;
    this.actor = actor;
    this.adminOf = typeof isAdmin === "function" ? isAdmin : () => false;
    this.storeEvents = storeEvents === true;
    this.nextFrame = typeof nextFrame === "function" ? nextFrame : null;
    this.storeEpoch = 0; this.unnamedEpoch = 0; this.listingEpoch = -1; this.stalePaths = new Map(); this.lastListing = null; this.forced = null;
    this.nextWarm = null; this.warmBatches = new Map(); this.warmFailures = new Map(); this.overlays = new WeakMap(); this.signatureParts = null;
    this.adminReceipts = new Map();
    this.team = typeof team === "function" ? team : () => null;
    this.comments = typeof options.comments === "function" ? options.comments : () => null;
    this.onChange = onChange;
    this.externalTask = externalTask;
    this.externalDocument = externalDocument;
    this.fileStat = typeof fileStat === "function" ? fileStat : null;
    this.checkIgnore = typeof checkIgnore === "function" ? checkIgnore : (paths) => gitIgnores(this.adapter.getBasePath?.(), paths);
    const active = limits?.activeEvents;
    this.limits = Object.freeze({ activeEvents: Number.isSafeInteger(active) && active > 0 ? active : MAX_ACTIVE_EVENTS });
    this.records = new Map();
    this.purged = new Set();
    this.receipts = new Map();
    this.hiddenBy = new Map();
    this.hiddenRecords = new Map();
    this.flagged = new Map();
    this.diagnostics = [];
    this.signature = "";
    this.queue = Promise.resolve();
    this.loading = Promise.resolve();
    this.looseFiles = new Map(); this.metaFiles = new Map(); this.bodies = new Map(); this.projections = new Map();
    this.generations = { loose: 0, meta: 0, thawed: 0, ids: 0, content: 0 };
    this.loads = 0; this.lastIds = new Set(); this.snapshot = null; this.verified = new WeakMap(); this.packListing = ""; this.coldCache = null;
    this.listed = null;
    this.configDir = typeof configDir === "string" && configDir ? configDir : ".obsidian";
    this.cacheGroups = new Map(); this.cacheLayout = ""; this.cacheListed = false; this.cacheTimer = null; this.cacheFailure = ""; this.disposed = false;
    this.links = new Set(); this.unverified = 0; this.verifyTimer = null; this.verifying = false; this.counts = { read: 0, cached: 0 };
    this.copies = new WeakMap(); this.byKind = null; this.receiptIndex = null;
    this.notes = []; this.passNotes = []; this.packFailures = new Map(); this.skippedReceipts = new Set();
    this.thawed = new Set();
    this.groups = new Map(); this.loaded = new Map(); this.loose = new Map(); this.rootPaths = new Map(); this.legacyIds = new Set();
    this.packedEvents = new Map(); this.packedTopics = new Map(); this.listings = new WeakMap(); this.packFiles = new Map(); this.coldTopicInfo = new Map();
    this.recordTopics = new Map(); this.warm = new Set();
    this.heldState = { files: [], records: [], ignored: [] }; this.heldKeys = new Map(); this.heldRefs = new Set(); this.heldLogged = new Set(); this.failedFiles = new Map(); this.heldSignature = "";
    this.stats = { active: 0, hidden: 0, loose: 0, packs: 0 }; this.lastLoose = null;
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
  revision() {
    if (this.revisionOf?.records !== this.records || this.revisionOf.admin !== this.adminReceipts) {
      this.revisionOf = { records: this.records, admin: this.adminReceipts, value: (this.revisionOf?.value || 0) + 1 };
    }
    return this.revisionOf.value;
  }
  attributed(record) {
    const receipts = this.adminReceipts.size ? this.receiptsOf(`${record.kind}/${record.id}`) : NONE;
    const authors = receipts.map((receipt) => this.authorOf(receipt.event)), key = authors.join(","), hit = this.copies.get(record);
    if (hit && hit.key === key) return hit.copy;
    const by = new Map();
    receipts.forEach((receipt, index) => { if (authors[index]) by.set(receipt.event, authors[index]); });
    const signed = (item, id) => (by.has(id) ? { ...item, by: by.get(id) } : item);
    const history = by.size && Array.isArray(record.history) ? record.history.map((event) => signed(event, event.id)) : record.history;
    const conflicts = by.size && record.conflicts
      ? Object.fromEntries(Object.entries(record.conflicts).map(([field, list]) => [field, list.map((item) => signed(item, item.event))])) : record.conflicts;
    const copy = freeze({ ...record, history, conflicts });
    this.copies.set(record, { key, copy });
    return copy;
  }
  receiptsOf(key) {
    if (this.receiptIndex?.source !== this.adminReceipts) {
      const map = new Map();
      for (const receipt of this.adminReceipts.values()) { const name = `${receipt.entity}/${receipt.entityId}`; if (!map.has(name)) map.set(name, []); map.get(name).push(receipt); }
      this.receiptIndex = { source: this.adminReceipts, map };
    }
    return this.receiptIndex.map.get(key) || NONE;
  }
  teamSettings() { try { return teamOf(this.team()); } catch { return teamOf(null); } }
  commentFormat() { try { return this.comments()?.format === commentRecords().COMMENT_FORMAT ? commentRecords().COMMENT_FORMAT : 1; } catch { return 1; } }
  notices() { return clone([...this.notes, ...this.passNotes]); }
  list(kind) {
    if (this.byKind?.source !== this.records) {
      const map = new Map();
      for (const record of this.records.values()) { if (!map.has(record.kind)) map.set(record.kind, []); map.get(record.kind).push(record); }
      this.byKind = { source: this.records, map };
    }
    return (this.byKind.map.get(kind) || NONE).map((record) => this.attributed(record));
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
      batch.done = new Promise((resolve) => { batch.finish = resolve; });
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
    }).catch((error) => this.logger?.warn?.("journal.warm-failed", { keys: batch.keys.size, error: error?.message || "Error" }))
      .finally(() => this.endWarm(batch));
  }
  endWarm(batch) {
    if (this.nextWarm === batch) this.nextWarm = null;
    for (const key of batch.keys) if (this.warmBatches.get(key) === batch) this.warmBatches.delete(key);
    batch.finish();
  }
  async warmBatch(batch) {
    if (this.diagnostics.length) return;
    const names = new Set();
    for (const key of batch.keys) for (const name of namesOf(this.recordTopics.get(key))) if (!this.warm.has(name)) names.add(name);
    if (!names.size) return;
    try { await this.thawNames([...names]); }
    catch (error) {
      if (error?.code === "ORBIT_PACK") for (const key of batch.keys) if (this.isColdKey(key)) this.warmFailures.set(key, this.packListing);
      throw error;
    }
  }
  warming(keys) {
    const list = Array.isArray(keys) ? keys.filter((key) => typeof key === "string") : [];
    const batches = new Set();
    for (const key of list) { const batch = this.warmBatches.get(key); if (batch) batches.add(batch.done); }
    return Promise.all(batches).then(() => list.every((key) => !this.isColdKey(key)));
  }
  isColdKey(key) { return namesOf(this.recordTopics.get(key)).some((name) => !this.warm.has(name)); }
  isCold(kind, id) { return this.isColdKey(`${kind}/${id}`); }
  async packedEvent(id, key, batch) {
    if (!this.recordTopics.has(key) && (batch === undefined || batch !== this.packedBatch)) {
      this.packedBatch = batch;
      try { await this.serialize(() => this.catchUp()); } catch {}
    }
    const packs = new Set();
    for (const name of namesOf(this.recordTopics.get(key))) for (const pack of this.coldTopicInfo.get(name)?.packs || []) packs.add(pack);
    if (!packs.size) return null;
    const { out } = await this.packEvents(new Map([...packs].map((pack) => [pack, new Set([key])])), this.packFiles);
    for (const entry of out.values()) for (const event of entry.events.get(key) || []) if (event.id === id) return clone(event);
    return null;
  }
  storeChanged(paths) {
    if (!Array.isArray(paths)) { this.unnamedEpoch = ++this.storeEpoch; return true; }
    let stale = false;
    for (const path of paths) {
      const file = this.storeFileOf(path);
      if (!file || (!file.owed && this.holds(file.path))) continue;
      stale = true;
      if (file.owed) this.unnamedEpoch = ++this.storeEpoch;
      else this.stalePaths.set(file.path, ++this.storeEpoch);
    }
    return stale;
  }
  holds(path) {
    const hit = this.looseFiles.get(path) || this.metaFiles.get(path), info = hit && this.fileStat ? this.syncStat(path) : undefined;
    return Boolean(info) && hit.size === info.size && hit.mtime === info.mtime;
  }
  storeFileOf(path) {
    if (typeof path !== "string" || !path) return null;
    const monthly = currentLayout() === 2;
    for (const [place, root] of [["legacy", LEGACY_ROOT], ["events", ROOT_OF()], ["purged", PURGED_OF()], ["flags", FLAGS_OF()], ["packs", PACKS_OF()], ["admin", ADMIN_OF()]]) {
      if (!within(path, root)) continue;
      if (path.length === root.length) return { place, owed: true };
      const rest = path.slice(root.length + 1), parts = rest.split("/"), name = parts[parts.length - 1];
      if (UNLISTED_FILES.includes(name) || (place === "admin" && name.startsWith(".")) || (place === "packs" && parts.length === 1 && PACK_TEMPORARY.test(name))) return null;
      const shaped = monthly && (place === "events" || place === "admin") ? parts.length === 2 && monthFolder(parts[0]) : parts.length === 1;
      const named = place === "packs" ? PACK_FILE.test(name) : JOURNAL_FILE.test(name);
      return shaped && named ? { place, path: `${root}/${rest}` } : { place, owed: true };
    }
    return null;
  }
  layoutKey() { return `${currentLayout()}:${ROOT_OF()}`; }
  incremental() {
    return Boolean(this.lastListing) && this.lastListing.key === this.layoutKey() && !this.diagnostics.length && this.unnamedEpoch <= this.listingEpoch;
  }
  reassemblable() {
    return this.incremental() && Boolean(this.listed) && this.lastLoose?.generation === this.generations.loose;
  }
  catchUp() {
    if (!this.storeEvents || !this.incremental()) return this.load();
    if (this.stalePaths.size) return this.load({ paths: [...this.stalePaths.keys()] });
    return Promise.resolve();
  }
  refresh(options = {}) {
    return this.serialize(() => {
      ensure(plain(options) && Object.keys(options).every((key) => key === "paths"), INVALID_REFRESH);
      if (options.paths === undefined) return this.load();
      ensure(Array.isArray(options.paths) && options.paths.every((path) => typeof path === "string"), INVALID_REFRESH);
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
      this.scheduleCache(); this.scheduleVerify();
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
        const snapshot = this.snapshot;
        if (!errors.length && snapshot && snapshot.meta === this.generations.meta && snapshot.loose === this.generations.loose && snapshot.thawed === this.generations.thawed
          && snapshot.team === teamKey && snapshot.readerHeld === readerHeld) {
          this.loadMode = mode;
          this.diagnostics = [];
          this.notes = [...notes, ...snapshot.notes];
          this.settleRead(mode, epoch, listing.named);
          if (snapshot.signature !== this.signature) {
            this.signature = snapshot.signature;
            this.signatureParts = snapshot.parts;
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
      flags: JSON.stringify([...flagged.values()].flat().map((flag) => flag.id).sort()),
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
      this.records = next.records; this.purged = purged; this.receipts = receipts; this.adminReceipts = adminReceipts; this.hiddenBy = hiddenBy; this.hiddenRecords = next.hidden; this.flagged = flagged;
      this.groups = next.groups; this.loaded = next.events; this.loose = loose.events; this.rootPaths = loose.rootPaths; this.legacyIds = loose.legacy;
      this.packedEvents = next.packed; this.packedTopics = next.packedTopics; this.packFiles = packs; this.coldTopicInfo = next.cold.topics; this.recordTopics = next.cold.byRecord;
      this.warm = next.warm; this.stats = next.stats;
      this.adoptHeld(held);
      this.snapshot = { meta: this.generations.meta, loose: this.generations.loose, thawed: this.generations.thawed, team: teamKey, signature, parts, notes: next.notes, readerHeld };
      this.settleRead(mode, epoch, listing?.named);
    } else if (errors.length) this.listingEpoch = -1;
    if (signature !== this.signature) {
      const errorsChanged = parts.errors !== before.parts?.errors, heldChanged = parts.held !== before.parts?.held;
      const keys = errorsChanged || errors.length ? null : [...new Set([...this.changedKeys(before, next), ...(heldChanged ? this.heldKeyChanges(before.heldKeys) : [])])];
      const places = this.changedPlaces(before.parts, parts);
      const detail = { keys, places: heldChanged && !places.includes("events") ? [...places, "events"] : places };
      this.signature = signature;
      this.signatureParts = parts;
      this.onChange(detail);
    }
    const failure = errors.length ? errors[0].message : "";
    if (failure !== this.loggedFailure) { this.loggedFailure = failure; if (failure) this.logger?.warn?.("journal.load-failed", { count: errors.length, path: errors[0].path, error: failure }); }
    if (errors.length) throw new Error(`Collaboration journal needs attention: ${errors[0].message}`);
  }
  settleRead(mode, epoch, named) {
    if (mode === "listing") {
      this.listingEpoch = epoch;
      for (const [path, at] of this.stalePaths) if (at <= epoch) this.stalePaths.delete(path);
    } else if (mode === "paths") {
      for (const path of named || []) { const at = this.stalePaths.get(path); if (at !== undefined && at <= epoch) this.stalePaths.delete(path); }
    }
  }
  changedKeys(before, next) {
    const keys = new Set();
    for (const [now, then] of [[next.records, before.records], [next.hidden, before.hidden]]) {
      for (const [key, record] of now) if (then.get(key) !== record) keys.add(key);
      for (const key of then.keys()) if (!now.has(key)) keys.add(key);
    }
    return [...keys];
  }
  changedPlaces(before, after) {
    return ["events", "purged", "flags", "packs", "admin"].filter((place) => !before || before[place] !== after[place]);
  }
  heldKeyChanges(before) {
    const keys = [];
    for (const key of this.heldKeys.keys()) if (!before?.has(key)) keys.push(key);
    for (const key of before?.keys() || []) if (!this.heldKeys.has(key)) keys.push(key);
    return keys;
  }
  copyHeld(held) {
    return { files: (held?.files || []).map((entry) => ({ ...entry })), ignored: (held?.ignored || []).map((entry) => ({ ...entry })),
      keys: new Map([...(held?.keys || [])].map(([key, entry]) => [key, { ...entry, paths: [...entry.paths] }])), refs: new Set(held?.refs || []),
      pending: (held?.pending || []).map((entry) => ({ ...entry, refs: [...(entry.refs || [])] })) };
  }
  heldText(held) {
    return stable([held.files.map(({ path, kind, reason, key }) => [path, kind, reason, key]).sort(), held.ignored.map(({ path, reason }) => [path, reason]).sort(),
      [...held.keys].map(([key, entry]) => [key, entry.kind, entry.reason, [...entry.paths].sort()]).sort(),
      (held.pending || []).map(({ path, kind, reason, key, actor }) => [path, kind, reason, key, actor]).sort()]);
  }
  adoptHeld(held) {
    const unique = (list, keyOfEntry) => [...new Map(list.map((entry) => [keyOfEntry(entry), entry])).values()].sort((a, b) => a.path.localeCompare(b.path));
    const files = unique(held.files, (entry) => `${entry.path}\0${entry.kind}`).map(({ path, kind, reason, key }) => ({ path, kind, reason, key }));
    const ignored = unique(held.ignored, (entry) => entry.path).map(({ path, reason }) => ({ path, reason }));
    const records = [...held.keys].map(([key, entry]) => ({ key, kind: splitKey(key)[0], id: splitKey(key)[1], hold: entry.kind, reason: entry.reason, paths: [...entry.paths].sort() }))
      .sort((a, b) => a.key.localeCompare(b.key));
    const refs = new Set([...held.refs, ...held.keys.keys()]);
    for (const key of held.keys.keys()) {
      const [kind, id] = splitKey(key), cut = id.indexOf("--");
      if (cut > 0 && kind === "ballot") refs.add(`decision/${id.slice(0, cut)}`);
      if (cut > 0 && kind === "reaction") refs.add(`comment/${id.slice(0, cut)}`);
    }
    this.heldState = freeze({ files, records, ignored });
    this.heldIndex = new Map(this.heldState.records.map((entry) => [entry.key, entry]));
    this.heldKeys = new Map(held.keys); this.heldRefs = refs;
    for (const entry of [...files, ...ignored]) {
      const mark = `${entry.path}\0${entry.reason}`;
      if (this.heldLogged.has(mark)) continue;
      this.heldLogged.add(mark);
      this.logger?.warn?.(entry.kind ? "journal.held" : "journal.ignored", { path: entry.path, kind: entry.kind || "ignored", reason: entry.reason });
    }
  }
  async listStore() {
    const listing = { key: this.layoutKey(), purged: [], flags: [], packs: [], admin: null, adminError: "", legacy: [], events: [], ignored: [] };
    listing.purged = (await this.listing(PURGED_OF(), NESTED_RECEIPTS, undefined, listing.ignored)).sort();
    listing.flags = (await this.listing(FLAGS_OF(), NESTED_FLAGS, undefined, listing.ignored)).sort();
    listing.packs = (await this.listing(PACKS_OF(), NESTED_PACKS, undefined, listing.ignored)).sort();
    try {
      const admin = currentLayout() === 2 ? await this.monthListing(ADMIN_OF(), NESTED_ADMIN) : await this.listing(ADMIN_OF(), NESTED_ADMIN);
      listing.admin = admin.filter((path) => !path.slice(path.lastIndexOf("/") + 1).startsWith(".")).sort();
    } catch (error) { listing.adminError = error.message; }
    listing.legacy = await this.listing(LEGACY_ROOT, NESTED_EVENTS, LEGACY_LISTING, listing.ignored);
    listing.events = currentLayout() !== 2 ? await this.listing(ROOT_OF(), NESTED_EVENTS, LEGACY_LISTING, listing.ignored) : await this.monthListing(ROOT_OF(), NESTED_EVENTS, listing.ignored);
    listing.ignored.sort((a, b) => a.path.localeCompare(b.path));
    return listing;
  }
  async listingWith(paths) {
    const base = this.lastListing, lists = { purged: base.purged, flags: base.flags, packs: base.packs, admin: base.admin, legacy: base.legacy, events: base.events };
    const files = new Map();
    for (const path of paths) {
      const file = this.storeFileOf(path);
      if (!file) continue;
      if (file.owed || !lists[file.place]) return null;
      files.set(file.path, file);
    }
    try { await inBatches([...files.values()], READ_BATCH, async (file) => { file.present = await this.onDisk(file.path); }); } catch { return null; }
    const forced = new Set([...files.values()].filter((file) => file.present).map((file) => file.path));
    for (const place of new Set([...files.values()].map((file) => file.place))) {
      const known = new Set(lists[place]), named = [...files.values()].filter((file) => file.place === place);
      const gone = new Set(named.filter((file) => !file.present).map((file) => file.path));
      const list = [...lists[place].filter((path) => !gone.has(path)), ...named.filter((file) => file.present && !known.has(file.path)).map((file) => file.path)];
      lists[place] = place === "legacy" || place === "events" ? list : list.sort();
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
  async monthListing(root, nested, ignored = null) {
    assertPhysicalPath(this.adapter.getBasePath?.(), root);
    const listing = await this.entries(root), out = [];
    if (!listing) return out;
    const months = listing.folders.filter((folder) => monthFolder(folder.slice(root.length + 1)));
    if (months.length !== listing.folders.length) {
      ensure(ignored, nested);
      for (const folder of listing.folders) if (!months.includes(folder)) ignored.push({ path: folder, reason: nested });
    }
    out.push(...listing.files.filter((path) => path !== `${root}/.DS_Store` && path !== `${root}/README.md`));
    for (const folder of [...months].sort()) out.push(...await this.listing(folder, nested, undefined, ignored));
    return out;
  }
  async listing(root, nested, options, ignored = null) {
    assertPhysicalPath(this.adapter.getBasePath?.(), root, options);
    const listing = await this.entries(root);
    if (!listing) return [];
    if (listing.folders.length) {
      ensure(ignored, nested);
      for (const folder of listing.folders) ignored.push({ path: folder, reason: nested });
    }
    return listing.files.filter((path) => path !== `${root}/.DS_Store` && path !== `${root}/README.md`);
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
          group.entries = new Map(Object.entries(value.entries).filter(([, entry]) => Array.isArray(entry) && entry.length === 3 && Number.isFinite(entry[0]) && Number.isFinite(entry[1])));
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
    return entry && entry[0] === info.size && entry[1] === info.mtime ? entry : null;
  }
  touch(path) { const group = this.cacheGroups.get(parentOf(path)); if (group) group.dirty = true; }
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
      for (const cache of [this.looseFiles, this.metaFiles]) for (const [path, entry] of cache) if (entry.unverified) items.push([path, entry, cache === this.looseFiles ? entry.event : entry.value]);
      this.unverified = 0;
      const mustRead = [], matching = [];
      await inBatches(items, READ_BATCH, async (item) => {
        const [path, entry] = item;
        delete entry.unverified;
        let info = null;
        try {
          info = (this.adapter.stat ? await this.adapter.stat(path) : null) || (this.fileStat ? this.syncStat(path) : null);
        } catch { info = null; }
        const mtime = info?.mtime ?? info?.mtimeMs;
        const sameStat = Boolean(info && Number.isFinite(entry.size) && Number.isFinite(entry.mtime) && info.size === entry.size && mtime === entry.mtime);
        if (sameStat) matching.push(item);
        else mustRead.push(item);
      });
      const sampleCount = Math.min(VERIFY_SAMPLE_FILES, Math.floor(matching.length / VERIFY_SAMPLE_EVERY));
      if (sampleCount > 0) {
        const step = matching.length / sampleCount;
        for (let i = 0; i < sampleCount; i++) mustRead.push(matching[Math.floor(i * step)]);
      }
      checked = mustRead.length;
      await inBatches(mustRead, READ_BATCH, async ([path, entry, value]) => {
        let text;
        try { text = await this.adapter.read(path); } catch { return; }
        let same = false;
        try { same = stable(JSON.parse(text)) === stable(value); } catch { same = false; }
        if (!same) { differing++; entry.size = NaN; this.touch(path); }
      });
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
    if (!forced && hit && info && hit.size === info.size && hit.mtime === info.mtime) { hit.load = load; return hit.value; }
    const cached = cacheable && !hit && !forced && info?.size <= limit ? this.cachedValue(path, info) : null;
    let value, unverified = false;
    if (cached) { try { value = check(cached[2], null); unverified = true; } catch { unverified = false; } }
    if (!unverified) { const text = await this.readFile(path, limit, tooLarge, info); value = check(JSON.parse(text), text); }
    if (hit && stable(hit.value) === stable(value)) { Object.assign(hit, { size: info?.size, mtime: info?.mtime, load }); this.touch(path); return hit.value; }
    this.metaFiles.set(path, { size: info?.size, mtime: info?.mtime, value, load, ...(unverified ? { unverified } : {}), ...(cacheable ? {} : { local: true }) });
    this.generations.meta++;
    this.adopt(path, unverified);
    return value;
  }
  adopt(path, unverified) {
    if (!unverified) { this.touch(path); return; }
    const group = this.cacheGroups.get(parentOf(path));
    if (group) group.adopted++;
    this.unverified++; this.counts.cached++;
  }
  async metaBatch(list, read) {
    const out = new Map();
    await inBatches(list, READ_BATCH, async (path) => { try { out.set(path, { value: await read(path) }); } catch (error) { out.set(path, { error }); } });
    return out;
  }
  sweep(cache, load, generation) {
    let gone = false;
    for (const [path, entry] of cache) if (entry.load !== load) { cache.delete(path); this.touch(path); gone = true; }
    if (gone) this.generations[generation]++;
  }
  async readReceipts(errors, load, list, receipts, purged, hiddenBy, notes = [], held = null) {
    const root = PURGED_OF();
    if (list.length) await this.cacheGroup(root, "purged");
    const skip = (path, message) => {
      notes.push({ path, message });
      if (!this.skippedReceipts.has(path)) {
        this.skippedReceipts.add(path);
        this.logger?.warn?.("journal.receipt-skipped", { path, message });
      }
    };
    const read = await this.metaBatch(list, (path) => {
      const file = within(path, root) ? path.slice(root.length + 1) : "";
      if (!within(path, root) || !/^[0-9a-f-]{36}\.json$/.test(file)) {
        return { skipped: true, message: "Unexpected deletion-receipt filename; keep it for review." };
      }
      return this.cachedMeta(path, load, MAX_BYTES * 8, "Deletion receipt is too large.", (value) => {
        receiptEnvelope(value);
        ensure(file === `${value.id}.json`, "Deletion receipt ID does not match filename.");
        return value;
      });
    });
    for (const path of list) {
      const entry = read.get(path);
      if (entry?.error) {
        const message = entry.error.message || "Malformed deletion receipt; skipped.";
        if (/conflict/i.test(message) && held) held.files.push({ path, kind: "invalid", reason: message, key: "" });
        else if (/conflict/i.test(message)) errors.push({ path, message });
        else skip(path, message);
        continue;
      }
      if (entry?.value?.skipped) {
        skip(path, entry.value.message);
        continue;
      }
      const receipt = entry.value;
      receipts.set(receipt.id, receipt);
      for (const [entity, entityId] of receipt.entities) {
        const key = `${entity}/${entityId}`;
        purged.add(key);
        if (!hiddenBy.has(key) || receipts.get(hiddenBy.get(key)).at > receipt.at) hiddenBy.set(key, receipt.id);
      }
    }
  }
  async readFlags(errors, load, list, flagged, held = null) {
    if (list.length) await this.cacheGroup(FLAGS_OF(), "flags");
    const read = await this.metaBatch(list, (path) => {
      const file = path.slice(FLAGS_OF().length + 1);
      if (held && !(path.startsWith(`${FLAGS_OF()}/`) && /^[0-9a-f-]{36}\.json$/.test(file))) return { ignored: true };
      ensure(path.startsWith(`${FLAGS_OF()}/`) && /^[0-9a-f-]{36}\.json$/.test(file), UNEXPECTED_FLAG_NAME);
      return this.cachedMeta(path, load, MAX_BYTES, "Flag is too large.", (value) => {
        if (value && value.flag === "extension") extensionFlagEnvelope(value);
        else flagEnvelope(value);
        ensure(file === `${value.id}.json`, "Flag ID does not match filename.");
        return value;
      });
    });
    for (const path of list) {
      const { value: flag, error } = read.get(path);
      if (flag?.ignored) { held.ignored.push({ path, reason: UNEXPECTED_FLAG_NAME }); continue; }
      if (error && held) {
        let value = null;
        try { value = JSON.parse(await this.adapter.read(path)); } catch { value = null; }
        const problem = flagProblem(error, value);
        if (problem.key) held.pending.push({ path, kind: problem.kind, reason: problem.reason, key: problem.key, actor: problem.actor, refs: [] });
        else held.files.push({ path, kind: problem.kind, reason: problem.reason, key: "" });
        continue;
      }
      if (error) { errors.push({ path, message: error.message }); continue; }
      const key = `${flag.entities[0][0]}/${flag.entities[0][1]}`;
      flagged.set(key, [...(flagged.get(key) || []), flag].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)));
    }
  }
  async readAdminReceipts(load, listing, adminReceipts, notes) {
    const root = ADMIN_OF(), list = listing.admin || [];
    try {
      ensure(!listing.adminError, listing.adminError);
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
  async readPacks(errors, load, list, packs, notes, held = null) {
    const names = [];
    if (list.length) await this.cacheGroup(PACKS_OF(), "packs");
    for (const path of list) {
      const file = path.slice(PACKS_OF().length + 1), match = /^([0-9a-f-]{36})(\.index)?\.json$/.exec(file);
      if (path.startsWith(`${PACKS_OF()}/`) && /^[0-9a-f-]{36}(?:\.index)?\.json\.tmp$/.test(file)) continue;
      if (!path.startsWith(`${PACKS_OF()}/`) || !match) {
        if (held) held.ignored.push({ path, reason: UNEXPECTED_PACK_NAME }); else errors.push({ path, message: UNEXPECTED_PACK_NAME });
        continue;
      }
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
  async cachedPack(path, load, limit, tooLarge, check, cacheable = true) {
    const forced = Boolean(this.forced?.has(path)), trusted = Boolean(this.forced) && !forced, failed = this.packFailures.get(path);
    if (trusted && failed) throw new Error(failed.message);
    const info = trusted ? undefined : forced ? await this.diskStat(path) : await this.statOf(path);
    if (!forced && failed && info && failed.size === info.size && failed.mtime === info.mtime) throw new Error(failed.message);
    try { const value = await this.cachedMeta(path, load, limit, tooLarge, check, cacheable); this.packFailures.delete(path); return value; }
    catch (error) { this.packFailures.set(path, { size: info?.size, mtime: info?.mtime, message: error.message }); throw error; }
  }
  async readLoose(errors, load, listed, held = null) {
    const failures = [], pending = [], forced = this.forced;
    let files = 0, kept = 0;
    listed.forEach((list, index) => {
      const root = index === 0 ? LEGACY_ROOT : ROOT_OF();
      for (const path of list) {
        files++;
        const hit = this.looseFiles.get(path);
        if (forced && hit && !forced.has(path)) { hit.load = load; kept++; continue; }
        const info = this.fileStat && !forced?.has(path) ? this.syncStat(path) : undefined;
        if (hit && info && hit.size === info.size && hit.mtime === info.mtime) { hit.load = load; kept++; continue; }
        pending.push({ root, path, hit, info });
      }
    });
    for (const folder of new Set(pending.map((item) => parentOf(item.path)))) await this.cacheGroup(folder, this.eventsCacheName(folder));
    await inBatches(pending, READ_BATCH, async (item) => {
      try { await this.readEvent(item, load); kept++; this.failedFiles.delete(item.path); }
      catch (error) {
        if (held && error?.held) failures.push({ path: item.path, ...error.held, refs: error.refs || [] });
        else failures.push({ path: item.path, message: error.message });
        if (this.looseFiles.delete(item.path)) this.generations.loose++;
      }
    });
    if (kept !== this.looseFiles.size) this.sweep(this.looseFiles, load, "loose");
    for (const path of this.failedFiles.keys()) if (!listed.some((list) => list.includes(path))) this.failedFiles.delete(path);
    failures.sort((a, b) => a.path.localeCompare(b.path));
    const failKey = stable(failures);
    if (this.lastLoose?.generation === this.generations.loose && this.lastLoose.failKey === failKey && (held || !failures.length)) {
      if (held) this.noteLooseFailures(this.lastLoose, held);
      return this.lastLoose;
    }
    const events = new Map(), rootPaths = new Map(), legacy = new Set(), duplicates = [];
    listed.forEach((list, index) => {
      for (const path of list) {
        const hit = this.looseFiles.get(path);
        if (hit?.load !== load) continue;
        const event = hit.event, copy = events.get(event.id);
        if (index === 0) legacy.add(event.id); else rootPaths.set(event.id, path);
        if (!copy) events.set(event.id, event);
        else if (copy !== event && this.verified.get(copy) !== event) {
          if (stable(copy) === stable(event)) this.verified.set(copy, event);
          else duplicates.push({ path, kind: "duplicate", reason: "Legacy and Agent event copies disagree; preserve both and review.", key: keyOf(event) });
        }
      }
    });
    duplicates.sort((a, b) => a.path.localeCompare(b.path));
    if (!held) {
      errors.push(...failures, ...duplicates.map(({ path, reason }) => ({ path, message: reason })));
      const plainResult = { generation: this.generations.loose, events, rootPaths, legacy, files, failKey, failures, duplicates };
      this.lastLoose = failures.length || duplicates.length ? null : plainResult;
      return plainResult;
    }
    const result = { generation: this.generations.loose, events, rootPaths, legacy, files, failKey, failures, duplicates };
    this.lastLoose = result;
    this.noteLooseFailures(result, held);
    return result;
  }
  noteLooseFailures(result, held) {
    for (const failure of [...result.failures, ...result.duplicates]) {
      if (failure.kind === "ignored") { held.ignored.push({ path: failure.path, reason: failure.reason }); continue; }
      if (failure.key && failure.kind !== "duplicate") { held.pending.push({ path: failure.path, kind: failure.kind, reason: failure.reason, key: failure.key, actor: failure.actor || "", refs: [...(failure.refs || [])] }); continue; }
      held.files.push({ path: failure.path, kind: failure.kind, reason: failure.reason, key: failure.key || "" });
      for (const ref of failure.refs || []) held.refs.add(ref);
      if (!failure.key) continue;
      const entry = held.keys.get(failure.key);
      if (entry) { if (!entry.paths.includes(failure.path)) entry.paths.push(failure.path); }
      else held.keys.set(failure.key, { kind: failure.kind, reason: failure.reason, paths: [failure.path] });
    }
  }
  eventsCacheName(folder) { return folder === LEGACY_ROOT ? "legacy" : folder === ROOT_OF() ? "events" : folder.slice(folder.lastIndexOf("/") + 1); }
  checkEvent(event, file) {
    ensure(plain(event) && typeof event.id === "string" && Array.isArray(event.parents) && event.parents.every((parent) => typeof parent === "string"), "Invalid event envelope.");
    envelope(event);
    ensure(file === `${event.id}.json`, "Event ID does not match filename.");
  }
  async readEvent({ root, path, hit, info }, load) {
    const file = root === LEGACY_ROOT ? path.slice(root.length + 1) : recordName("events", path);
    if (!(path.startsWith(`${root}/`) && /^[0-9a-f-]{36}\.json$/.test(file) && !file.includes("/"))) throw heldProblem(UNEXPECTED_EVENT_NAME, "ignored");
    if (this.links.has(path)) assertPhysicalPath(this.adapter.getBasePath?.(), path, { allowHiddenRoots: [".orbit-collab"] });
    const forced = Boolean(this.forced?.has(path));
    if (!info && this.adapter.stat) info = await this.adapter.stat(path) || undefined;
    if (!forced && hit && info && hit.size === info.size && hit.mtime === info.mtime) { hit.load = load; return; }
    const failed = this.failedFiles.get(path);
    if (!forced && failed && info && failed.size === info.size && failed.mtime === info.mtime) throw failed.error;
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
          throw Object.assign(heldProblem(problem.reason, problem.kind, problem.key, problem.actor), { refs });
        }
        event = value;
      }
      if (hit && stable(hit.event) === stable(event)) { Object.assign(hit, { size: info?.size, mtime: info?.mtime, load }); this.touch(path); return; }
      if (hit) this.generations.content++;
      this.looseFiles.set(path, { size: info?.size, mtime: info?.mtime, event, load, ...(unverified ? { unverified } : {}) });
      this.generations.loose++;
      this.adopt(path, unverified);
    } catch (error) {
      const problem = error?.held ? error : heldProblem(error?.message || String(error), "invalid");
      if (info && error?.held && !error.transient) this.failedFiles.set(path, { size: info.size, mtime: info.mtime, error: problem });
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
  async assemble({ purged, flagged, packs, loose, team = teamOf(null), held = null }, errors) {
    const cold = this.coldMaps(packs), warm = new Set();
    for (const name of this.thawed) if (cold.topics.has(name)) warm.add(name);
    if (cold.byRecord.size) {
      const looseKeys = new Set();
      for (const event of loose.events.values()) looseKeys.add(keyOf(event));
      const warmRecord = (key) => { for (const name of namesOf(cold.byRecord.get(key))) warm.add(name); };
      for (const key of looseKeys) warmRecord(key);
      for (const event of loose.events.values()) references(event).forEach(warmRecord);
      for (const map of [this.records, this.hiddenRecords]) for (const key of map.keys()) {
        if (looseKeys.has(key) || !cold.byRecord.has(key)) continue;
        for (const name of namesOf(cold.byRecord.get(key))) {
          warm.add(name);
          if (!this.thawed.has(name)) { this.thawed.add(name); this.generations.thawed++; }
        }
      }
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
    for (const { id, path, message } of failures) {
      if (!held) { errors.push({ path, message }); continue; }
      held.files.push({ path, kind: "pack", reason: message, key: "" });
      for (const key of needs.get(id) || []) this.holdKey(held, key, "pack", message, path);
    }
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
            else if (held) this.holdKey(held, keyOf(event), "duplicate", "Event copies disagree; preserve both and review.", `${PACKS_OF()}/${pack}.json`);
            else errors.push({ path: `${PACKS_OF()}/${pack}.json`, message: "Event copies disagree; preserve both and review." });
          }
          if (!packed.has(event.id)) packed.set(event.id, event);
          const name = listing.get(key), current = packedTopics.get(event.id);
          if (name && current === undefined) packedTopics.set(event.id, name);
          else if (name && current !== name && !(Array.isArray(current) && current.includes(name))) packedTopics.set(event.id, [].concat(current, name));
        }
      }
    }
    const waiting = new Map();
    for (const entry of held?.pending || []) { if (!waiting.has(entry.key)) waiting.set(entry.key, []); waiting.get(entry.key).push(entry); }
    const listWaiting = (key, list) => { for (const entry of list) held.files.push({ path: entry.path, kind: entry.kind, reason: entry.reason, key }); };
    const groups = new Map();
    for (const event of events.values()) {
      const key = keyOf(event);
      if (held?.keys.has(key)) { for (const ref of references(event)) held.refs.add(ref); continue; }
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(event);
    }
    const records = new Map(), hidden = new Map(), notes = [];
    for (const [key, group] of groups) {
      if (group.length > MAX_SAFE_EVENTS) { if (!purged.has(key)) notes.push({ path: key, message: RECORD_LEFT_OUT }); continue; }
      if (group.length > MAX_RECORD_EVENTS && !purged.has(key)) notes.push({ path: key, message: RECORD_FULL });
      if (group.length > 1) group.sort(byId);
      const result = this.projection(key, group), target = purged.has(key) ? hidden : records;
      const pending = held ? waiting.get(key) : null;
      if (pending) {
        waiting.delete(key);
        if (result.record && target === records) {
          const [kind, id] = splitKey(key);
          const holding = pending.filter((entry) => entitledBy(kind, id, entry.actor, result.record));
          for (const entry of pending) if (!holding.includes(entry)) held.ignored.push({ path: entry.path, reason: NOT_ENTITLED });
          if (holding.length) {
            listWaiting(key, holding);
            for (const entry of holding) { this.holdKey(held, key, entry.kind, entry.reason, entry.path); for (const ref of entry.refs) held.refs.add(ref); }
            for (const event of group) for (const ref of references(event)) held.refs.add(ref);
            continue;
          }
        } else {
          listWaiting(key, pending);
          if (!result.record && target === records) for (const entry of pending) this.holdKey(held, key, "projection", result.error, entry.path);
        }
      }
      if (result.record) target.set(key, result.record);
      else if (target === records && held) {
        this.holdKey(held, key, "projection", result.error, "");
        for (const event of group) for (const ref of references(event)) held.refs.add(ref);
      } else if (target === records) errors.push({ path: ROOT_OF(), message: `${key}: ${result.error}` });
    }
    for (const [key, pending] of waiting) {
      const [kind, id] = splitKey(key);
      if (kind === "ballot" && !held.keys.has(key)) {
        const holding = pending.filter((entry) => entitledBy(kind, id, entry.actor, null));
        for (const entry of pending) if (!holding.includes(entry)) held.ignored.push({ path: entry.path, reason: NOT_ENTITLED });
        listWaiting(key, holding);
        for (const entry of holding) { this.holdKey(held, key, entry.kind, entry.reason, entry.path); for (const ref of entry.refs) held.refs.add(ref); }
        continue;
      }
      listWaiting(key, pending);
      if (held.keys.has(key)) for (const entry of pending) this.holdKey(held, key, entry.kind, entry.reason, entry.path);
    }
    if (this.projections.size > groups.size) for (const key of this.projections.keys()) if (!groups.has(key)) this.projections.delete(key);
    let ballots = null;
    const ballotsOf = (id) => {
      if (!ballots) { ballots = new Map(); for (const [ballotKey, ballot] of records) if (ballot.kind === "ballot") { const owner = ballotKey.slice(7, 43); if (!ballots.has(owner)) ballots.set(owner, []); ballots.get(owner).push(ballot); } }
      return ballots.get(id) || [];
    };
    for (const [key, flags] of flagged) {
      const record = records.get(key);
      if (!record) continue;
      const archived = flags.find((flag) => flag.flag === "archived");
      const extension = flags.some((flag) => flag.flag === "extension") ? extensionOf(record, flags) : null;
      const base = extension ? { ...record, extension } : record;
      const tiebreak = flags.some((flag) => flag.flag === "tiebreak") ? tiebreakOf(base, flags, team, notes, ballotsOf(record.id)) : null;
      if (archived || tiebreak || extension) records.set(key, this.overlay(record, { ...(archived ? { archived: { flag: archived.id, actor: archived.actor, at: archived.at } } : {}), ...(tiebreak ? { tiebreak } : {}), ...(extension ? { extension } : {}) }));
    }
    let active = 0, hiddenEvents = 0;
    for (const event of loose.events.values()) if (purged.has(keyOf(event))) hiddenEvents++; else active++;
    return { records, hidden, groups, events, packed, packedTopics, cold, warm, notes, stats: { active, hidden: hiddenEvents, loose: loose.files, packs: packs.size } };
  }
  async addedBy(paths) {
    const base = this.adapter.getBasePath?.(), out = {};
    if (typeof base !== "string" || !base || !Array.isArray(paths)) return out;
    this.authorCache ||= new Map();
    for (const path of paths.slice(0, ADDED_BY_MAX)) {
      if (typeof path !== "string" || !path) continue;
      if (!this.authorCache.has(path)) {
        const { error, stdout } = await gitOutput(base, ["log", "--diff-filter=A", "-1", "--format=%an%x09%ae", "--", path]);
        const [name = "", email = ""] = error ? [] : String(stdout || "").trim().split("\t");
        const login = /^\d+\+([^@]+)@users\.noreply\.github\.com$/i.exec(email)?.[1] || "";
        const who = login ? "@" + login : name;
        if (!who) { out[path] = ""; continue; }
        if (this.authorCache.size >= ADDED_BY_MAX * 4) this.authorCache.clear();
        this.authorCache.set(path, who);
      }
      out[path] = this.authorCache.get(path);
    }
    return out;
  }
  holdKey(held, key, kind, reason, path) {
    const entry = held.keys.get(key);
    if (entry) { if (path && !entry.paths.includes(path)) entry.paths.push(path); return; }
    held.keys.set(key, { kind, reason, paths: path ? [path] : [] });
  }
  overlay(record, fields) {
    const signature = stable(fields), hit = this.overlays.get(record);
    if (hit?.signature === signature) return hit.record;
    const overlaid = { ...record, ...fields };
    this.overlays.set(record, { signature, record: overlaid });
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
    if (hit && hit.events.length === group.length && hit.events.every((event, index) => event === group[index])) return hit;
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
  closure(names) {
    const all = new Set(names), queue = [...names];
    while (queue.length) {
      for (const key of this.coldTopicInfo.get(queue.pop())?.records || []) {
        for (const name of namesOf(this.recordTopics.get(key))) if (!all.has(name)) { all.add(name); queue.push(name); }
      }
    }
    return [...all];
  }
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
  async thawNames(names) {
    const added = await this.warmTopics(names);
    try { await this.load({ reassemble: true }); }
    catch (error) {
      for (const name of added) this.thawed.delete(name);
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
      for (const key of keysFor()) if (this.isColdKey(key)) for (const name of namesOf(this.recordTopics.get(key))) if (!this.warm.has(name)) names.add(name);
      if (!names.size) return;
      await this.thawNames([...names]);
    }
  }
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
      if (hidden ? (info.kind === "hidden" && this.receipts.has(info.id)) || deleted > 0
        : kind ? info.kind === kind && deleted < info.records.size && (path === undefined || info.path === path) && (review === undefined || info.review === review)
          : true) names.add(name);
    }
    return [...names];
  }
  coldTopics(spec = {}) {
    const topics = this.selectTopics(spec, false).map((name) => {
      const info = this.coldTopicInfo.get(name);
      return { kind: info.kind, id: info.id, last: info.last, records: [...info.records].map(splitKey),
        ...(info.kind === "decision" ? { status: info.status, review: info.review } : info.kind === "thread" ? { path: info.path, taskId: info.taskId } : {}) };
    }).sort((a, b) => b.last.localeCompare(a.last) || a.id.localeCompare(b.id));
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
      return names.filter((name) => this.warm.has(name)).length;
    });
  }
  joinWarm(spec) {
    if (!plain(spec) || Object.keys(spec).length !== 1 || !Array.isArray(spec.keys) || !spec.keys.length) return null;
    const batches = new Set();
    for (const key of spec.keys) { const batch = this.warmBatches.get(key); if (!batch) return null; batches.add(batch.done); }
    let names;
    try { names = this.selectTopics(spec, true); } catch { return null; }
    return Promise.all(batches).then(() => names.filter((name) => this.warm.has(name)).length);
  }
  capacity() {
    const { active, hidden, loose, packs } = this.stats, limit = this.limits.activeEvents;
    let coldTopics = 0;
    for (const name of this.coldTopicInfo.keys()) if (!this.warm.has(name)) coldTopics++;
    return { active, limit, hidden, loose, packs, coldTopics, settleDays: settleTimes(active, limit).days,
      warning: active >= limit ? "full" : active >= limit * 0.6 ? "near" : loose > 100000 ? "files" : "" };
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
  latestTiebreakAt(id) {
    const record = this.records.get(`decision/${id}`);
    if (!record) return "";
    const breaker = this.teamSettings().tieBreaker || record.values.owner, since = tiebreakSince(record);
    let latest = "";
    for (const flag of this.flagged.get(`decision/${id}`) || []) if (flag.flag === "tiebreak" && flag.actor === breaker && flag.at > since && flag.at > latest) latest = flag.at;
    return latest;
  }
  decisionBallots(id) {
    const ballots = [];
    for (const record of this.records.values()) if (record.kind === "ballot" && (record.values.decisionId === id || record.id.startsWith(`${id}--`))) ballots.push(record);
    return ballots;
  }
  mutate(kind, id, patch, options = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys(kind, id, { ...this.records.get(`${kind}/${id}`)?.values, ...(plain(patch) ? patch : {}) }));
      const previous = this.records.get(`${kind}/${id}`), actor = this.actor();
      const policy = kind === "task" && plain(patch) && previous && !Object.keys(previous.conflicts || {}).length && previous.values.owner !== actor && this.isAdmin(actor)
        ? Object.keys(patch).filter((field) => ["permission", "editors"].includes(field)) : [];
      if (policy.length && policy.length < Object.keys(patch).length) {
        const first = this.planRecord(kind, id, Object.fromEntries(Object.entries(patch).filter(([field]) => !policy.includes(field))), options);
        const second = this.planRecord(kind, id, Object.fromEntries(policy.map((field) => [field, patch[field]])), { ...options, expectedHeads: undefined }, first);
        return this.commitRecords([first, second], options);
      }
      return this.commitRecords([this.planRecord(kind, id, patch, options)], options);
    });
  }
  planRecord(kind, id, patch, { resolve = false, expectedHeads, notBefore, provenance } = {}, after = null) {
    const actor = this.actor();
    ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
    ensure(has(FIELDS, kind) && validId(kind, id), "Invalid record kind or ID.");
    this.assertNotHeld(`${kind}/${id}`);
    validateFields(kind, patch);
    ensure(!has(patch, "owner") && Object.keys(patch).length > 0, "Supply changed fields only; owner is managed by identity.");
    const previous = after ? after.projected : this.get(kind, id);
    ensure(!this.purged.has(`${kind}/${id}`), "This item was deleted. Refresh to see the current list.");
    if (kind === "decision") patch = this.decisionPatch(patch, previous);
    ensure(Object.keys(patch).length > 0, "Supply changed fields only; owner is managed by identity.");
    if (kind === "reaction") ensure(Array.isArray(expectedHeads), "Provide expectedHeads for your reaction.");
    if (kind === "comment") ensure(!commentRecords().FORMAT_FIELDS.some((field) => has(patch, field)) || this.commentFormat() >= commentRecords().COMMENT_FORMAT, COMMENT_FORMAT_OFF);
    if (expectedHeads !== undefined) {
      ensure(Array.isArray(expectedHeads) && stable([...expectedHeads].sort()) === stable(previous?.heads || []), "This record changed during your action. Refresh and review before saving; your draft is not discarded.");
    }
    const conflicts = Object.keys(previous?.conflicts || {});
    ensure(!conflicts.length || (resolve && conflicts.every((field) => has(patch, field))), "Review and explicitly resolve every conflicting field before writing.");
    const foreign = Boolean(previous) && previous.values.owner !== actor, admin = foreign && this.isAdmin(actor);
    const reviewTransition = kind === "decision" && foreign && !admin && canTransitionReviewDecision(previous.values, actor, patch, previous.conflicts);
    const onBehalf = admin && (kind === "task" ? ["permission", "editors"].some((field) => has(patch, field)) : ADMIN_KINDS.includes(kind));
    if (previous && kind !== "task" && !(admin && ADMIN_KINDS.includes(kind)) && !reviewTransition) ensure(previous.values.owner === actor, "You can edit only your own record.");
    if (onBehalf && kind === "comment") ensure(!has(patch, "text"), ADMIN_WORDS);
    if (kind === "member") ensure(id === actor, "You can edit only your own member card.");
    const values = { ...(previous?.values || { owner: actor }), ...clone(patch) };
    validateFields(kind, values, true);
    validateRecord(kind, id, values);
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
    const settling = Boolean(previous) && (kind === "decision" ? patch.status === "closed" && Object.keys(patch).every((field) => ["status", "outcome", "rationale"].includes(field))
      : kind === "comment" && Object.entries(patch).every(([field, value]) => ["resolved", "deleted"].includes(field) && value === true));
    ensure(this.stats.active + (after ? 1 : 0) < this.limits.activeEvents || settling, ACTIVE_FULL);
    ensure(!previous || previous.history.length < MAX_RECORD_EVENTS, RECORD_FULL);
    ensure(notBefore === undefined || (typeof notBefore === "number" && Number.isFinite(notBefore)) || iso(notBefore), "Invalid write time.");
    const decision = kind === "ballot" ? this.get("decision", values.decisionId) : null, format = this.teamSettings().decisionFormat;
    const voteInfo = decision && !Object.keys(decision.conflicts).length ? (time) => voteDeadline(decision, this.decisionBallots(decision.id), format, time) : null;
    const ends = (time) => voteInfo?.(time).deadline;
    let ballotFloor = decision ? definitionChangedAt(decision) : "";
    const deadline = ballotFloor ? ends(Date.now()) : "";
    if (ballotFloor && deadline && Date.parse(ballotFloor) >= Date.parse(deadline) - 1) ballotFloor = Date.parse(deadline) - 2;
    const at = stampAfter(notBefore, kind === "decision" && previous && (patch.status === "open" || DEFINITION.some((field) => has(patch, field))) ? this.latestTiebreakAt(id) : "", ballotFloor, after?.event.at || "");
    let extensionInfo = null, extFlag = null;
    if (kind === "ballot") {
      ensure(id === `${values.decisionId}--${actor}`, "You can write only your own ballot.");
      ensure(decision && decision.values.status === "open", "Decision missing or closed.");
      extensionInfo = voteInfo ? voteInfo(Date.parse(at)) : null;
      validateBallot(decision, values, actor, at, extensionInfo?.deadline);
      if (format >= DECISION_FORMAT && extensionInfo && extensionInfo.extensions > 0) {
        const persisted = extensionOf(decision, this.flagged.get(`decision/${decision.id}`) || []);
        if (!persisted || persisted.extensions < extensionInfo.extensions) {
          extFlag = {
            schema: VERSION,
            id: newId(),
            actor,
            at,
            flag: "extension",
            entities: [["decision", decision.id]],
            deadline: extensionInfo.deadline,
            extensions: extensionInfo.extensions,
            reason: extensionInfo.unanswered || "quorum",
            since: extensionSince(decision),
          };
          extensionFlagEnvelope(extFlag);
        }
      }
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
    const companion = typeof provenance === "function" ? this.provenanceOf(provenance(event), event) : null;
    const body = `${JSON.stringify(event, null, 2)}\n`;
    ensure(Buffer.byteLength(body, "utf8") <= MAX_BYTES, "Event is too large.");
    const projected = project(kind, id, [...(previous?.history || []), event]);
    const recheck = (afterBeforeWrite) => {
      ensure(this.actor() === actor, IDENTITY_CHANGED);
      if (!afterBeforeWrite && previous && kind === "task" && !admin) assertCanEdit({ ...previous, conflicts: resolve ? {} : previous.conflicts }, actor, patch);
      checkComment(); checkReaction();
    };
    return { kind, id, values, event, receipt, extFlag, companion, body, projected, recheck };
  }
  provenanceOf(record, event) {
    ensure(plain(record) && record.event === event.id && record.entity === event.entity && record.entityId === event.entityId && record.actor === event.actor && record.at === event.at, "Invalid provenance record.");
    const body = `${JSON.stringify(record, null, 2)}\n`;
    ensure(Buffer.byteLength(body, "utf8") <= MAX_BYTES, "Provenance record is too large.");
    return { path: recordAt("provenance", event.id, event.at), body };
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
    const written = await this.unpack([...new Set(plans.flatMap((plan) => touchKeys(plan.kind, plan.id, plan.values)))]);
    for (const plan of plans) written.push(...await this.writePlan(plan));
    return this.settleWrite(written, () => this.get(last.kind, last.id), pending);
  }
  async writePlan({ event, receipt, extFlag, companion, path, body }) {
    const written = [];
    try {
      if (companion) await this.stageWrite("provenance", companion.path, companion.body, written);
      if (receipt) await this.stageWrite("receipt", recordAt("admin", event.id, event.at), `${JSON.stringify(receipt, null, 2)}\n`, written);
      if (extFlag) await this.stageWrite("flag", `${FLAGS_OF()}/${extFlag.id}.json`, `${JSON.stringify(extFlag, null, 2)}\n`, written);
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
  async removeQuietly(files) {
    for (const path of files) { try { await this.adapter.remove?.(path); } catch {} }
  }
  pendingCopy({ projected, receipt, event }) {
    const copy = clone(projected);
    if (receipt) for (const entry of copy.history) if (entry.id === event.id) entry.by = receipt.admin;
    return freeze(copy);
  }
  async settleWrite(files, loaded, fallback) {
    try { await this.load({ paths: files }); } catch { return fallback(); }
    return loaded() ?? fallback();
  }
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
  hidden(kind, id) {
    const receipt = this.receipts.get(this.hiddenBy.get(`${kind}/${id}`));
    return receipt ? { receipt: receipt.id, actor: receipt.actor, at: receipt.at } : null;
  }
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
  async writeBack(keys) {
    const base = this.adapter.getBasePath?.(), written = [];
    for (const key of keys) for (const event of causalOrder(this.groups.get(key) || [])) {
      if (this.loose.has(event.id)) continue;
      const path = eventPath(event), body = `${JSON.stringify(event, null, 2)}\n`;
      assertPhysicalPath(base, path);
      if (await this.adapter.exists(path)) continue;
      ensure(Buffer.byteLength(body, "utf8") <= MAX_BYTES, "Event is too large.");
      await this.ensureFolder(parentOf(path));
      await this.adapter.write(path, body);
      written.push(path);
    }
    return written;
  }
  async unpack(keys) {
    const records = new Set();
    for (const key of keys) for (const name of namesOf(this.recordTopics.get(key))) for (const record of this.coldTopicInfo.get(name)?.records || []) records.add(record);
    return records.size ? this.writeBack([...records]) : [];
  }
  restore(receiptId, { beforeWrite } = {}) {
    return this.serialize(async () => {
      const named = () => (this.receipts.get(receiptId)?.entities || []).map(([kind, id]) => `${kind}/${id}`);
      await this.prepare(named);
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      const receipt = this.receipts.get(receiptId);
      ensure(receipt, "This deletion no longer exists. Refresh to see the current list.");
      ensure(receipt.actor === actor || this.isAdmin(actor), "Only the member who deleted these items can restore them.");
      ensure(receipt.entities.some(([kind, id]) => this.hiddenRecords.has(`${kind}/${id}`) || this.isColdKey(`${kind}/${id}`)), "These items' events are no longer in the vault. Restore them from Git history.");
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before the restore.");
      const path = `${PURGED_OF()}/${receipt.id}.json`;
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      ensure(await this.adapter.exists(path), "This deletion no longer exists. Refresh to see the current list.");
      const unpacked = await this.unpack(named());
      await this.adapter.remove(path);
      const keys = receipt.entities.map(([kind, id]) => `${kind}/${id}`);
      return this.settleWrite([...unpacked, path], () => keys.filter((key) => this.records.has(key)), () => this.restoredKeys(receipt, keys));
    });
  }
  restoredKeys(receipt, keys) {
    const hidden = new Set();
    for (const other of this.receipts.values()) if (other.id !== receipt.id) for (const [kind, id] of other.entities) hidden.add(`${kind}/${id}`);
    return keys.filter((key) => !hidden.has(key) && (this.hiddenRecords.has(key) || this.records.has(key)));
  }
  archive(kind, id, { expectedHeads, beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys(kind, id, this.records.get(`${kind}/${id}`)?.values));
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      ensure(FLAGGABLE.archived.includes(kind) && validId(kind, id), "Only decisions can be archived.");
      this.assertNotHeld(`${kind}/${id}`);
      const record = this.get(kind, id);
      ensure(record, "This item no longer exists. Refresh to see the current list.");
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
      return this.settleWrite([path], () => this.get(kind, id), () => freeze({ ...record, archived: { flag: flag.id, actor: flag.actor, at: flag.at } }));
    });
  }
  unarchive(kind, id, { beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys(kind, id, this.records.get(`${kind}/${id}`)?.values));
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      this.assertNotHeld(`${kind}/${id}`);
      const record = this.get(kind, id);
      ensure(record?.archived, "This decision is not archived. Refresh to see the current list.");
      ensure(record.values.owner === actor || this.isAdmin(actor), "You can restore only your own decisions.");
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before restoring.");
      const removed = [];
      for (const flag of this.flagged.get(`${kind}/${id}`) || []) {
        if (flag.flag !== "archived") continue;
        const path = `${FLAGS_OF()}/${flag.id}.json`;
        assertPhysicalPath(this.adapter.getBasePath?.(), path);
        if (await this.adapter.exists(path)) await this.adapter.remove(path);
        removed.push(path);
      }
      return this.settleWrite(removed, () => this.get(kind, id), () => freeze(Object.fromEntries(Object.entries(record).filter(([field]) => field !== "archived"))));
    });
  }
  tiebreak(id, choice, { beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys("decision", id, this.records.get(`decision/${id}`)?.values));
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      ensure(isUuid(id) && typeof choice === "string" && OPTION_ID.test(choice), "Invalid tie-break.");
      const team = this.teamSettings();
      ensure(team.decisionFormat >= DECISION_FORMAT, EDITING_OFF);
      this.assertNotHeld(`decision/${id}`);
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
      return this.settleWrite([path], () => this.get("decision", id), () => this.get("decision", id));
    });
  }
  persistExtension(id, { now = Date.now(), beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys("decision", id, this.records.get(`decision/${id}`)?.values));
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      ensure(isUuid(id), "Invalid decision ID.");
      const team = this.teamSettings();
      this.assertNotHeld(`decision/${id}`);
      const record = this.get("decision", id);
      ensure(record, "This item no longer exists. Refresh to see the current list.");
      if (team.decisionFormat < DECISION_FORMAT || record.values.status !== "open" || !record.values.closesAt
        || record.archived || Object.keys(record.conflicts || {}).length) {
        return { extended: false, extensions: record.extension?.extensions || 0, deadline: record.values.closesAt || "", record };
      }
      const info = voteDeadline(record, this.decisionBallots(id), team.decisionFormat, now);
      const persisted = extensionOf(record, this.flagged.get(`decision/${id}`) || []);
      if (info.extensions <= 0 || (persisted && persisted.extensions >= info.extensions)) {
        return { extended: false, extensions: persisted?.extensions || info.extensions, deadline: info.deadline, record };
      }
      const at = new Date(now instanceof Date ? now.getTime() : Number(now)).toISOString();
      const flag = {
        schema: VERSION,
        id: newId(),
        actor,
        at,
        flag: "extension",
        entities: [["decision", id]],
        deadline: info.deadline,
        extensions: info.extensions,
        reason: info.unanswered || "quorum",
        since: extensionSince(record),
      };
      extensionFlagEnvelope(flag);
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before recording the deadline extension.");
      await this.ensureFolder(FLAGS_OF());
      const path = `${FLAGS_OF()}/${flag.id}.json`;
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      ensure(!await this.adapter.exists(path), "UUID collision: no file was overwritten. Retry the action.");
      await this.adapter.write(path, `${JSON.stringify(flag, null, 2)}\n`);
      const extended = () => ({ extended: true, extensions: info.extensions, deadline: info.deadline, record: this.get("decision", id) });
      return this.settleWrite([path], extended, extended);
    });
  }
  purge(kind, id, { expectedHeads, beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys(kind, id, this.records.get(`${kind}/${id}`)?.values));
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      ensure(PURGEABLE.includes(kind) && validId(kind, id), "Only comments and decisions can be deleted.");
      this.assertNotHeld(`${kind}/${id}`);
      const record = this.get(kind, id);
      ensure(record, "This item no longer exists. Refresh to see the current list.");
      ensure(record.values.owner === actor || this.isAdmin(actor), "You can delete only your own comments and decisions.");
      ensure(Array.isArray(expectedHeads) && stable([...expectedHeads].sort()) === stable(record.heads), "This item changed during your action. Review it before deleting.");
      const keys = this.purgeTargets(kind, id);
      const receipt = { schema: VERSION, id: newId(), actor, at: new Date().toISOString(), entities: keys.map((key) => [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)]) };
      receiptEnvelope(receipt);
      await beforeWrite?.();
      ensure(this.actor() === actor, "Identity changed before the deletion.");
      const unpacked = await this.unpack(keys);
      await this.ensureFolder(PURGED_OF());
      const receiptPath = `${PURGED_OF()}/${receipt.id}.json`;
      assertPhysicalPath(this.adapter.getBasePath?.(), receiptPath);
      ensure(!await this.adapter.exists(receiptPath), "UUID collision: no file was overwritten. Retry the action.");
      await this.adapter.write(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
      return this.settleWrite([...unpacked, receiptPath], () => keys, () => keys);
    });
  }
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
    for (const key of this.hiddenRecords.keys()) {
      const name = `hidden:${this.hiddenBy.get(key)}`;
      if (!topics.has(name)) topics.set(name, { kind: "hidden", id: this.hiddenBy.get(key), keys: [] });
      topics.get(name).keys.push(key);
    }
    return topics;
  }
  settledTopics(now, settle) {
    const result = [], team = this.teamSettings();
    for (const [name, topic] of this.topicMap()) {
      if (topic.keys.some((key) => this.heldRefs.has(key))) continue;
      const records = topic.keys.map((key) => this.records.get(key) || this.hiddenRecords.get(key)), events = records.flatMap((record) => record.history);
      if (events.some((event) => this.legacyIds.has(event.id))) continue;
      const last = events.reduce((latest, event) => event.at > latest ? event.at : latest, "");
      const settled = (decision) => {
        const state = decisionState(decision, records.filter((record) => record.kind === "ballot"), { team, now });
        if (state.phase === "draft" || state.phase === "closed") return "";
        if (state.phase !== "ended" || state.waiting) return null;
        return state.decidedBy === "tiebreak" && decision.tiebreak.at > state.deadline ? decision.tiebreak.at : state.deadline;
      };
      let owner, since = last, threshold = settle.topics, entry;
      if (topic.kind === "hidden") {
        const receipt = this.receipts.get(topic.id);
        if (!receipt) continue;
        owner = receipt.actor; since = receipt.at; threshold = settle.hidden;
        entry = { kind: "hidden", id: topic.id, last, records: [] };
      } else {
        if (records.some((record) => Object.keys(record.conflicts).length)) continue;
        const head = this.records.get(`${topic.kind === "decision" ? "decision" : "comment"}/${topic.id}`).values;
        if (topic.kind === "thread" && head.taskId) continue;
        const ended = topic.kind === "decision" ? settled(this.records.get(`decision/${topic.id}`)) : "";
        if (topic.kind === "decision" ? ended === null : head.resolved !== true && head.deleted !== true) continue;
        if (ended > since) since = ended;
        owner = head.owner;
        if (topic.kind === "decision" && head.status === "draft") threshold = Math.max(settle.topics, 30 * DAY);
        entry = topic.kind === "decision" ? { kind: "decision", id: topic.id, last, records: [], status: head.status, ...(isReviewDecision(head) ? { review: true } : {}) }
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
      .map((topic) => ({ ...topic, loose: topic.events.filter((event) => this.rootPaths.has(event.id)).sort(byId) }))
      .filter((topic) => topic.loose.length)
      .sort((a, b) => a.since.localeCompare(b.since) || a.name.localeCompare(b.name));
    const count = topics.reduce((sum, topic) => sum + topic.loose.length, 0);
    if (!topics.length || (!force && count < 20 && !topics.some((topic) => topic.since.slice(0, 7) < monthNow || Date.parse(topic.since) <= now - topic.threshold - 7 * DAY))) return null;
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
    const holders = new Set(topics.filter((topic) => this.coldTopicInfo.has(topic.name)).flatMap((topic) => [...this.coldTopicInfo.get(topic.name).packs]));
    return { topics: topics.length, packed, holders, packs: this.planPacks(fresh) };
  }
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
  async removeTemporary(now) {
    const base = this.adapter.getBasePath?.(), staging = place("staging");
    let removed = 0;
    if (await this.adapter.exists(staging)) {
      for (const path of (await this.adapter.list(staging)).files) {
        if (!/^(?:event|receipt|flag|provenance)-[0-9a-f-]{36}\.json\.tmp$/.test(path.slice(staging.length + 1))) continue;
        const info = await this.statOf(path);
        if (!info || !(now - info.mtime > DAY)) continue;
        assertPhysicalPath(base, path);
        await this.adapter.remove(path);
        removed++;
      }
    }
    if (!await this.adapter.exists(PACKS_OF())) return removed;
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
    const written = keys.size ? (await this.unpack([...keys])).length : 0;
    if (written) await this.load();
    return written;
  }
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
  async repair() {
    const restored = [...this.coldTopicInfo].filter(([, info]) => info.kind === "hidden" && !this.receipts.has(info.id));
    if (!restored.length) return 0;
    const gone = new Set(restored.map(([name]) => name)), keys = new Set();
    for (const [, info] of restored) for (const key of info.records) {
      if (!this.purged.has(key) && !namesOf(this.recordTopics.get(key)).some((name) => !gone.has(name))) keys.add(key);
    }
    if (!keys.size) return 0;
    const cold = [...new Set([...keys].flatMap((key) => namesOf(this.recordTopics.get(key))))].filter((name) => !this.warm.has(name));
    if (cold.length) { try { await this.thawNames(cold); } catch { return 0; } }
    const written = (await this.writeBack([...keys])).length;
    if (written) await this.load();
    return written;
  }
  async packProvenance(written, summary) {
    const base = this.adapter.getBasePath?.(), folder = place("provenancePacks");
    for (const pack of written) {
      const records = [], loose = [];
      for (const event of pack.events) {
        const path = recordAt("provenance", event.id, event.at);
        let value = null;
        try { if (await this.adapter.exists(path)) value = JSON.parse(await this.adapter.read(path)); } catch { value = null; }
        if (!plain(value) || value.event !== event.id || value.entity !== event.entity || value.entityId !== event.entityId || value.actor !== event.actor || value.at !== event.at) continue;
        records.push(value); loose.push(path);
      }
      if (!records.length) continue;
      const path = `${folder}/${pack.id}.json`, body = `${JSON.stringify({ schema: VERSION, pack: pack.id, records })}\n`;
      let ignored = false;
      try { ignored = (await this.checkIgnore([path])) === true; } catch { ignored = false; }
      if (ignored) continue;
      await this.ensureFolder(folder);
      assertPhysicalPath(base, path);
      ensure(!await this.adapter.exists(path), UUID_COLLISION);
      if (typeof this.adapter.rename === "function") { await this.adapter.write(`${path}.tmp`, body); await this.adapter.rename(`${path}.tmp`, path); }
      else await this.adapter.write(path, body);
      ensure(stable(JSON.parse(await this.adapter.read(path)).records) === stable(records), "The written provenance pack differs from its records; nothing was removed.");
      for (const file of loose) { assertPhysicalPath(base, file); await this.adapter.remove(file); }
      summary.provenance += loose.length;
    }
  }
  compact({ now = Date.now(), force = false } = {}) {
    return this.serialize(async () => {
      const summary = { packs: [], topics: 0, events: 0, removed: 0, repaired: 0, healed: 0, temporary: 0, provenance: 0 };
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
        const files = [...written.flatMap((pack) => pack.files), ...[...plan.holders].flatMap((id) => [`${PACKS_OF()}/${id}.json`, `${PACKS_OF()}/${id}.index.json`])];
        let ignored = false;
        try { ignored = (await this.checkIgnore(files)) === true; } catch { ignored = false; }
        this.passNotes = ignored ? [{ path: `${PACKS_OF()}/`, message: PACKS_IGNORED() }] : [];
        if (ignored) return { ...summary, reason: "ignored" };
        await this.removeLoose([...written.flatMap((pack) => pack.events), ...plan.packed], summary);
        try { await this.packProvenance(written, summary); } catch (error) { this.logger?.warn?.("journal.provenance-pack-failed", { error: error?.message || "Error" }); }
        summary.topics = plan.topics;
        return summary;
      } finally {
        try { await this.load(); } catch {}
      }
    });
  }
}

module.exports = {
  Journal,
  loginFromEmail,
  readIdentity,
};
