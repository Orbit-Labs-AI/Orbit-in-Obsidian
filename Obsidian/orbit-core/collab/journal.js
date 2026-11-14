"use strict";

/**
 * Journal persistence engine for Orbit Collab (`V2-ARCH-02`, `V3-34`).
 */

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const paths = require("node:path");
const { newId, isUuid } = require("../runtime/ids");
const { safePath, safeNotePath, assertPhysicalPath } = require("../storage/vault-paths");
const { monthFolder } = require("../storage/store-layout");
const { place, currentLayout, within, recordAt, recordName } = require("./store-layout");
const coreConst = require("./core-constants");
const { assertCanEdit } = require("./permissions");
const tallyMod = require("./decisions-tally");
const packMod = require("./pack");
const { gitIgnores } = require("../node/git-ignores");

const {
  ROOT_OF, LEGACY_ROOT, PURGED_OF, PURGEABLE, FLAGS_OF, FLAGGABLE, TEAM_OF, DEVICES_OF, ADMIN_OF, PACKS_OF,
  DECISION_FORMAT, EDITING_OFF, ARCHIVED, ADMIN_WORDS, ADMIN_RECEIPT_SKIPPED, eventPath, parentOf,
  VERSION, MAX_ACTIVE_EVENTS, MAX_SAFE_EVENTS, MAX_RECORD_EVENTS, MAX_BYTES, MAX_PACK_EVENTS, MAX_PACK_BYTES, MAX_INDEX_BYTES, DAY,
  PACK_MISSING, INVALID_REQUEST, ACTIVE_FULL, RECORD_FULL, RECORD_LEFT_OUT, PACK_SKIPPED, PACKS_IGNORED,
  UUID, STATUSES, PRIORITIES, FIELDS, OPTIONAL, DEFINITION, RECHECK_FIELDS, TALLY_FIELDS,
  EXTENSION_DAYS, MAX_EXTENSIONS, VOTE_GRACE_MS, frozenFields, OPTION_ID, LINK_RELATIONS,
  has, fieldValue, clone, freeze, READ_BATCH, CACHE_SCHEMA, CACHE_WRITE_MS, VERIFY_MS, NONE, inBatches,
  plain, ensure, validLogin, text, array, iso, stampAfter, stable, validId,
  validateFields, validateRecord, ADMIN_KINDS, adminReceiptEnvelope, envelope, receiptEnvelope, flagEnvelope,
  TEAM_DEFAULTS, validateTeam, teamOf, validateDevice, project,
  isReviewDecision, canTransitionReviewDecision, byId, keyOf, splitKey, namesOf, causalOrder, retireOrder,
} = coreConst;

const {
  validateBallot, definitionChangedAt, tallyDecision, voteDeadline, extensionSince, extensionOf, latestWith,
  decisionState, tiebreakSince, tiebreakOf, parseDecisionBlock,
} = tallyMod;

const {
  textBytes, packIndex, packBody, references, refKeys, touchKeys, settleTimes,
} = packMod;

function extensionFlagEnvelope(flag) {
  const keys = "actor,at,deadline,entities,extensions,flag,id,reason,schema,since";
  ensure(plain(flag) && Object.keys(flag).sort().join(",") === keys, "Invalid record flag.");
  ensure(flag.schema === VERSION && isUuid(flag.id) && validLogin(flag.actor) && iso(flag.at) && flag.flag === "extension", "Invalid record flag.");
  ensure(Array.isArray(flag.entities) && flag.entities.length === 1 && Array.isArray(flag.entities[0]) && flag.entities[0].length === 2
    && flag.entities[0][0] === "decision" && validId("decision", flag.entities[0][1]), "A flag must name exactly one record of a supported kind.");
  ensure(iso(flag.deadline) && Number.isInteger(flag.extensions) && flag.extensions >= 1 && flag.extensions <= MAX_EXTENSIONS, "Invalid extension flag.");
  ensure(["empty", "quorum"].includes(flag.reason) && typeof flag.since === "string" && (flag.since === "" || iso(flag.since)), "Invalid extension flag.");
}

function loginFromEmail(email) {
  if (typeof email !== "string") return null;
  const match = /^(?:[0-9]+\+)?([a-z0-9-]+)@users\.noreply\.github\.com$/i.exec(email.trim());
  const login = match?.[1]?.toLowerCase();
  return validLogin(login) ? login : null;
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
    // earlier session: <vault>/<configDir>/plugins/orbit-identity/journal-cache/, one file per store folder (a month of
    // events is one file, which is rewritten only when a file of that month changes). `cacheGroups` holds one group per
    // store folder of this load's layout; `links` the symbolic links among the files listed by the current load; and
    // `unverified` counts the files taken from the cache that verify() has not read again yet.
    this.configDir = typeof configDir === "string" && configDir ? configDir : ".obsidian";
    this.cacheGroups = new Map(); this.cacheLayout = ""; this.cacheListed = false; this.cacheTimer = null; this.cacheFailure = ""; this.disposed = false;
    this.links = new Set(); this.unverified = 0; this.verifyTimer = null; this.verifying = false; this.counts = { read: 0, cached: 0 };
    // Copies for callers by record object (attributed), and the records by kind (list); both follow the projections.
    this.copies = new WeakMap(); this.byKind = null; this.receiptIndex = null;
    // Non-blocking notices: of the last load (skipped pack files, oversized records) and of the last packing pass.
    this.notes = []; this.passNotes = []; this.packFailures = new Map(); this.skippedReceipts = new Set();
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
        if (written.flag) {
          const list = [...(flagged.get(written.flagKey) || []), written.flag].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
          flagged = new Map(flagged).set(written.flagKey, list);
          this.listed = { ...this.listed, flagged };
        }
        loose = this.insertLoose(written, load);
      } else {
        this.links = new Set();
        // A layout switch or a store root spelled another way moves every folder: the cache groups start again.
        const layout = `${currentLayout()}:${ROOT_OF()}`;
        if (layout !== this.cacheLayout) { this.cacheLayout = layout; this.cacheGroups.clear(); this.cacheListed = false; }
        try {
          await this.readReceipts(errors, load, receipts, purged, hiddenBy, notes);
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
        const base = this.diskBase(), home = base ? paths.join(base, ...this.configDir.split("/"), "plugins", "orbit-identity") : "";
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
    const VERIFY_SAMPLE = 8;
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
      const sampleCount = Math.min(VERIFY_SAMPLE, Math.floor(matching.length / 8));
      if (sampleCount > 0) {
        const step = matching.length / sampleCount;
        for (let i = 0; i < sampleCount; i++) mustRead.push(matching[Math.floor(i * step)]);
      }
      checked = mustRead.length;
      await inBatches(mustRead, READ_BATCH, async ([path, entry, value]) => {
        let text;
        // A file that went or cannot be read now is the next load's matter.
        try { text = await this.adapter.read(path); } catch { return; }
        let same = false;
        try { same = stable(JSON.parse(text)) === stable(value); } catch { same = false; }
        // No stat equals NaN, so the next load reads the file.
        if (!same) { differing++; entry.size = NaN; this.touch(path); }
      });
      if (differing) {
        this.logger?.warn?.("journal.cache-mismatch", { files: differing, checked });
        try { await this.refresh(); } catch { /* Diagnostics stay visible to the next refresh. */ }
      }
    } finally { this.verifying = false; span?.end({ files: items.length, checked, differing }); }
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
  async readReceipts(errors, load, receipts, purged, hiddenBy, notes = []) {
    const root = PURGED_OF();
    const list = (await this.listing(root, "Unexpected nested deletion-receipt folder. Preserve it and inspect before writing.")).sort();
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
        if (/conflict/i.test(message)) errors.push({ path, message });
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
  async readFlags(errors, load, flagged) {
    const list = (await this.listing(FLAGS_OF(), "Unexpected nested flag folder. Preserve it and inspect before writing.")).sort();
    if (list.length) await this.cacheGroup(FLAGS_OF(), "flags");
    const read = await this.metaBatch(list, (path) => {
      const file = path.slice(FLAGS_OF().length + 1);
      ensure(path.startsWith(`${FLAGS_OF()}/`) && /^[0-9a-f-]{36}\.json$/.test(file), "Unexpected flag filename; keep it for review.");
      return this.cachedMeta(path, load, MAX_BYTES, "Flag is too large.", (value) => {
        if (value && value.flag === "extension") extensionFlagEnvelope(value);
        else flagEnvelope(value);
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
      const archived = flags.find((flag) => flag.flag === "archived");
      const extension = flags.some((flag) => flag.flag === "extension") ? extensionOf(record, flags) : null;
      const base = extension ? { ...record, extension } : record;
      const tiebreak = flags.some((flag) => flag.flag === "tiebreak") ? tiebreakOf(base, flags, team, notes, ballotsOf(record.id)) : null;
      // Cached projections are shared across loads: per-load fields go on a shallow copy.
      if (archived || tiebreak || extension) records.set(key, { ...record, ...(archived ? { archived: { flag: archived.id, actor: archived.actor, at: archived.at } } : {}), ...(tiebreak ? { tiebreak } : {}), ...(extension ? { extension } : {}) });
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
      const reviewTransition = kind === "decision" && foreign && !admin && canTransitionReviewDecision(previous.values, actor, patch, previous.conflicts);
      const onBehalf = admin && (kind === "task" ? ["permission", "editors"].some((field) => has(patch, field)) : ADMIN_KINDS.includes(kind));
      if (previous && kind !== "task" && !(admin && ADMIN_KINDS.includes(kind)) && !reviewTransition) ensure(previous.values.owner === actor, "You can edit only your own record.");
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
      const voteInfo = decision && !Object.keys(decision.conflicts).length ? (time) => voteDeadline(decision, this.decisionBallots(decision.id), format, time) : null;
      const ends = (time) => voteInfo?.(time).deadline;
      let ballotFloor = decision ? definitionChangedAt(decision) : "";
      const deadline = ballotFloor ? ends(Date.now()) : "";
      if (ballotFloor && deadline && Date.parse(ballotFloor) >= Date.parse(deadline) - 1) ballotFloor = Date.parse(deadline) - 2;
      const at = stampAfter(notBefore, kind === "decision" && previous && (patch.status === "open" || DEFINITION.some((field) => has(patch, field))) ? this.latestTiebreakAt(id) : "", ballotFloor);
      let extensionInfo = null, extFlag = null;
      if (kind === "ballot") {
        ensure(id === `${values.decisionId}--${actor}`, "You can write only your own ballot.");
        ensure(decision && decision.values.status === "open", "Decision missing or closed.");
        // Under decision format 2 voting can run past the stored deadline (voteDeadline), as of the ballot's time.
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
      let extPath = "";
      if (extFlag) {
        extPath = `${FLAGS_OF()}/${extFlag.id}.json`;
        await this.ensureFolder(FLAGS_OF());
        assertPhysicalPath(this.adapter.getBasePath?.(), extPath);
        ensure(!await this.adapter.exists(extPath), "UUID collision: no file was overwritten. Retry the action.");
        try { await this.adapter.write(extPath, `${JSON.stringify(extFlag, null, 2)}\n`); }
        catch (error) {
          if (receiptPath) { try { await this.adapter.remove?.(receiptPath); } catch { /* Best effort cleanup. */ } }
          throw error;
        }
      }
      try { await this.adapter.write(path, body); }
      catch (error) {
        if (receiptPath) { try { await this.adapter.remove?.(receiptPath); } catch { /* An orphan receipt names no loaded event and counts for nothing. */ } }
        if (extPath) { try { await this.adapter.remove?.(extPath); } catch { /* Best effort cleanup. */ } }
        throw error;
      }
      // The load that validated this write is seconds old at most: the new event joins it without a second listing,
      // unless packed events went back to loose files, which only a listing finds.
      let info;
      try { info = this.adapter.stat ? await this.adapter.stat(path) || undefined : undefined; } catch { info = undefined; }
      const joins = !unpacked && this.listed && this.lastLoose?.generation === this.generations.loose && !this.looseFiles.has(path);
      await this.load(joins ? { path, event: JSON.parse(body), info, receipt, ...(extFlag ? { flag: extFlag, flagKey: `decision/${decision.id}` } : {}) } : null);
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
  // Persists any active Format 2 quorum auto-extension on `id` as an idempotent flag record so late-syncing offline
  // votes never retroactively shrink the extended deadline (`S4-05`).
  persistExtension(id, { now = Date.now(), beforeWrite } = {}) {
    return this.serialize(async () => {
      await this.prepare(() => refKeys("decision", id, this.records.get(`decision/${id}`)?.values));
      const actor = this.actor();
      ensure(validLogin(actor), "Configure and refresh a GitHub noreply identity before writing.");
      ensure(isUuid(id), "Invalid decision ID.");
      const team = this.teamSettings();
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
      await this.load();
      return { extended: true, extensions: info.extensions, deadline: info.deadline, record: this.get("decision", id) };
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
        if (topic.kind === "decision" && head.status === "draft") threshold = Math.max(settle.topics, 30 * DAY);
        entry = topic.kind === "decision" ? { kind: "decision", id: topic.id, last, records: [], status: head.status, ...(isReviewDecision(head) ? { review: true } : {}) }
          : { kind: "thread", id: topic.id, last, records: [], path: head.documentId ? head.anchor?.path || "" : "", taskId: head.taskId || "" };
      }
      if (!last || Date.parse(since) > now - threshold) continue;
      result.push({ name, keys: topic.keys, owner, since, threshold, entry, events });
    }
    return result;
  }
  // The retirement plan, or null when it is not worth writing yet: any settled topic past its settle threshold leaves
  // once eligible topics hold at least 20 loose events, any eligible topic falls in a finished prior calendar month, or
  // one is 7 days past its threshold (or when `force` is true). An event that a pack already holds under this same topic
  // only leaves the loose files; one held only under another topic goes into a new pack so its topic can be found again.
  retirement(now, settle, _actor, { force = false } = {}) {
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
        const plan = this.retirement(now, settle, actor, { force });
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

module.exports = {
  Journal,
  gitIgnores,
  loginFromEmail,
  readIdentity,
};
