"use strict";

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const paths = require("node:path");
const { newId, isUuid } = require("../runtime/ids");
const { loginFromEmail } = require("../runtime/login");
const { frameBatched } = require("../runtime/schedule");
const { assertPhysicalPath, statMtimeMs } = require("../storage/vault-paths");
const { monthFolder } = require("../storage/store-layout");
const { currentLayout, within, recordAt, recordName, place } = require("./store-layout");
const C = require("./core-constants");
const { assertCanEdit, canEdit } = require("./permissions");
const T = require("./decisions-tally");
const P = require("./pack");
const { gitIgnores } = require("../node/git-ignores");

const { has, plain, ensure, validLogin, iso, stable, validId, clone, freeze, inBatches, keyOf, splitKey, namesOf, byId } = C;
const agentId = () => require("./agent-identity");
let _ast, _git, _staged;
const cmpTime = (a, b) => (_ast ||= require("../markdown/doc-ast")).compareIsoTime(a, b);
const mtimeOf = statMtimeMs;
const gitHist = () => (_git ||= require("../node/git-history"));
const stagedFiles = () => (_staged ||= require("../storage/staged-files"));

const OPTS = new Set([
  "adapter", "actor", "onChange", "onRemoved", "externalTask", "externalDocument", "fileStat", "limits",
  "checkIgnore", "team", "isAdmin", "logger", "configDir", "storeEvents", "nextFrame",
]);
const J_FILE = /^[0-9a-f-]{36}\.json$/;
const P_FILE = /^[0-9a-f-]{36}(?:\.index)?\.json$/;
const P_TMP = /^[0-9a-f-]{36}(?:\.index)?\.json\.tmp$/;
const SKIP_NAMES = new Set(["README.md", ".DS_Store"]);
const ENV_KEYS = new Set(["schema", "id", "entity", "entityId", "actor", "at", "parents", "patch", "admin"]);
const FLAG_KEYS = new Set(["schema", "id", "actor", "at", "flag", "entities", "choice"]);
const LEGACY_OPT = Object.freeze({ allowHiddenRoots: [".orbit-collab"] });
const ITEM_GONE = "This item no longer exists. Refresh to see the current list.";
const HELD_NEWER = "Written by a newer Orbit build; update Orbit on this device to read it.";
const NOT_ENTITLED = "Written in the name of someone who may not change this record; set aside, the record stays as it was.";
const UUID_COL = "UUID collision: no file was overwritten. Retry the action.";
const CLOSED = "Orbit was turned off or updated before this was saved, so nothing was changed. Try again.";
const ACCOUNT_CHANGED = "Your account changed before this was saved, so nothing was changed. Check the account in Orbit Identity and try again.";
const ADMIN_LOST = "You are no longer an admin of this team, so your change to someone else's item was not saved.";
const NOT_READABLE = "A file of the shared log cannot be read at the moment, so nothing was changed. Try again shortly.";
const READ_AGAIN = "A file of the shared log cannot be read at the moment. Orbit reads it again by itself.";
const READ_AGAIN_MS = Object.freeze([2000, 10000, 60000]), UNREAD_STOPS_MS = 120000;
const DECIDING = new Set(["legacy", "events", "purged", "flags"]);
const DISAGREE = "Event copies disagree; preserve both and review.";
const BAD_FLAG = "Unexpected flag filename; keep it for review.";
const BAD_PACK = "Unexpected history pack filename; keep it for review.";
const NESTED_EV = "Unexpected nested journal folder. Preserve it and inspect before writing.";
const PLACES = [["legacy", () => C.LEGACY_ROOT], ["events", C.ROOT_OF], ["purged", C.PURGED_OF], ["flags", C.FLAGS_OF], ["packs", C.PACKS_OF], ["admin", C.ADMIN_OF]];

const pushMap = (m, k, v) => { let l = m.get(k); if (!l) m.set(k, (l = [])); l.push(v); };
const addMulti = (m, k, v) => {
  const c = m.get(k);
  if (c === undefined) m.set(k, v);
  else if (c !== v && !(Array.isArray(c) && c.includes(v))) m.set(k, [].concat(c, v));
};
const sameStat = (h, i) => { const m = mtimeOf(i); return Boolean(h && i) && h.size === i.size && Number.isFinite(m) && h.mtime === m; };
const statPair = i => { const m = mtimeOf(i); return { size: i?.size, mtime: Number.isFinite(m) ? m : undefined }; };
const baseName = p => p.slice(p.lastIndexOf("/") + 1);
const relName = (p, root) => (within(p, root) ? p.slice(root.length + 1) : "");
const reading = async work => {
  try { return await work(); }
  catch (err) { throw Object.assign(new Error(err?.message || String(err)), { unread: true }); }
};
const jsonLine = v => `${JSON.stringify(v, null, 2)}\n`;
const heldRecords = held => [...held.keys].map(([k, e]) => {
  const [kind, id] = splitKey(k);
  return { key: k, kind, id, hold: e.kind, reason: e.reason, paths: [...e.paths].sort() };
}).sort((a, b) => a.key.localeCompare(b.key));
const heldErr = (msg, kind, key = "", actor = "", creation = false) =>
  Object.assign(new Error(msg), { held: { kind, reason: msg, key, actor, creation } });
const safeKey = (e, id) => {
  try { return typeof e === "string" && typeof id === "string" && has(C.FIELDS, e) && validId(e, id) ? `${e}/${id}` : ""; }
  catch { return ""; }
};

function deletionLinks(maps) {
  const children = new Map();
  for (const records of maps) for (const [key, { kind, id, values }] of records) {
    if (kind !== "comment" && kind !== "reaction" && kind !== "ballot") continue;
    for (const parent of P.references({ entity: kind, entityId: id, patch: values })) {
      if (parent !== key) pushMap(children, parent, key);
    }
  }
  return children;
}

function deletionCascade(children, roots) {
  const covered = new Map();
  for (const [root, receipt] of roots) {
    const queue = [root];
    for (let i = 0; i < queue.length; i++) {
      const key = queue[i];
      if (covered.has(key)) continue;
      covered.set(key, receipt);
      for (const child of children.get(key) || C.NONE) queue.push(child);
    }
  }
  return covered;
}

function checkExtFlag(f) {
  ensure(plain(f) && Object.keys(f).sort().join(",") === "actor,at,deadline,entities,extensions,flag,id,reason,schema,since", "Invalid record flag.");
  ensure(f.schema === C.VERSION && isUuid(f.id) && validLogin(f.actor) && iso(f.at) && f.flag === "extension", "Invalid record flag.");
  ensure(Array.isArray(f.entities) && f.entities.length === 1 && Array.isArray(f.entities[0]) && f.entities[0].length === 2
    && f.entities[0][0] === "decision" && validId("decision", f.entities[0][1]), "A flag must name exactly one record of a supported kind.");
  ensure(iso(f.deadline) && Number.isInteger(f.extensions) && f.extensions >= 1 && f.extensions <= C.MAX_EXTENSIONS, "Invalid extension flag.");
  ensure(["empty", "quorum"].includes(f.reason) && typeof f.since === "string" && (f.since === "" || iso(f.since)), "Invalid extension flag.");
}

function makeExtFlag(dec, actor, at, info) {
  const f = {
    schema: C.VERSION, id: newId(), actor, at, flag: "extension", entities: [["decision", dec.id]],
    deadline: info.deadline, extensions: info.extensions, reason: info.unanswered || "quorum", since: T.extensionSince(dec),
  };
  checkExtFlag(f);
  return f;
}

function fileProblem(err, val, isFlag) {
  const ok = plain(val);
  let newer = false, key = "";
  if (ok) {
    const ks = Object.keys(val);
    const overV = typeof val.schema === "number" && val.schema > C.VERSION;
    if (isFlag) {
      const pair = Array.isArray(val.entities) && Array.isArray(val.entities[0]) ? val.entities[0] : [];
      newer = ks.some(k => !FLAG_KEYS.has(k)) || overV || (typeof val.flag === "string" && !has(C.FLAGGABLE, val.flag));
      if (newer) key = safeKey(pair[0], pair[1]);
    } else {
      newer = ks.some(k => !ENV_KEYS.has(k)) || overV || (typeof val.entity === "string" && !has(C.FIELDS, val.entity))
        || (has(C.FIELDS, val.entity) && plain(val.patch) && Object.keys(val.patch).some(k => k !== "owner" && !C.FIELDS[val.entity].includes(k)));
      key = safeKey(val.entity, val.entityId);
    }
  }
  return {
    kind: newer ? "newer" : "invalid",
    reason: newer ? HELD_NEWER : String(err?.message || err || (isFlag ? "Invalid record flag." : "Invalid event.")),
    key,
    actor: ok && typeof val.actor === "string" ? val.actor : "",
    creation: !isFlag && ok && Array.isArray(val.parents) && val.parents.length === 0,
  };
}

function entitledBy(kind, id, actor, rec, adminCheck = null) {
  if (kind === "ballot") return Boolean(actor) && actor === (/--([^/]+)$/.exec(id)?.[1] || "");
  const values = rec?.values || {};
  if (typeof values.owner !== "string" || !values.owner) return true;
  if (actor === values.owner || (typeof adminCheck === "function" && adminCheck(actor))) return true;
  return kind !== "comment" && kind !== "reaction" && canEdit({ values }, actor);
}

function gitOut(basePath, args) {
  const { resolveGitShim, gitEnv } = gitHist();
  const opts = { timeout: 5000, maxBuffer: 8192, windowsHide: true, env: gitEnv() };
  return new Promise(res => {
    execFile(resolveGitShim("git"), ["-C", basePath, ...args], opts, (error, stdout) => res({ error, stdout }));
  });
}

async function readIdentity(basePath) {
  const [top, email] = await Promise.all([gitOut(basePath, ["rev-parse", "--show-toplevel"]), gitOut(basePath, ["config", "--get", "user.email"])]);
  if (top.error) throw new Error("Cannot read this vault's Git repository. Git must be installed and the vault must be a repository.");
  const [rt, rb] = await Promise.all([fs.promises.realpath(paths.resolve(top.stdout.trim())), fs.promises.realpath(paths.resolve(basePath))]);
  ensure(rt === rb, "The vault must be the Git repository root.");
  if (email.error && email.error.code !== 1) throw new Error("Git user.email could not be read. No identity was selected.");
  return loginFromEmail(email.stdout);
}

class Journal {
  constructor(options) {
    const unknown = Object.keys(plain(options) ? options : {}).filter(k => !OPTS.has(k));
    ensure(plain(options) && !unknown.length, `Unknown journal option: ${unknown.join(", ") || "options"}.`);
    const o = options, fn = (v, d) => (typeof v === "function" ? v : d);
    Object.assign(this, {
      logger: o.logger ?? null, adapter: o.adapter, actor: o.actor,
      onChange: o.onChange ?? (() => {}), onRemoved: fn(o.onRemoved, null), externalTask: o.externalTask ?? (() => false), externalDocument: o.externalDocument ?? (() => null),
      _adminOf: fn(o.isAdmin, () => false), storeEvents: o.storeEvents === true, _nextFrame: fn(o.nextFrame, null),
      team: fn(o.team, () => null), _fileStat: fn(o.fileStat, null),
      _checkIgnore: fn(o.checkIgnore, list => gitIgnores(this._base(), list)),
      limits: Object.freeze({ activeEvents: Number.isSafeInteger(o.limits?.activeEvents) && o.limits.activeEvents > 0 ? o.limits.activeEvents : C.MAX_ACTIVE_EVENTS }),
      configDir: typeof o.configDir === "string" && o.configDir ? o.configDir : ".obsidian",
      diagnostics: [], notes: [], passNotes: [],
      generations: { loose: 0, meta: 0, thawed: 0, ids: 0, content: 0 },
      counts: { read: 0, cached: 0 },
      _q: Promise.resolve(), _lq: Promise.resolve(), _cq: Promise.resolve(),
      _sEpoch: 0, _uEpoch: 0, _lEpoch: -1, _loads: 0, _cGen: 0, _unver: 0,
      _sig: "", _packList: "", _cLayout: "", _cFail: "",
      _cListed: false, _disposed: false, _verifying: false, _againTries: 0,
      _held: { files: [], records: [], ignored: [] },
      _stats: { active: 0, hidden: 0, loose: 0, packs: 0 },
    });
    for (const k of [
      "records", "receipts", "adminReceipts", "coldTopicInfo", "loaded", "looseFiles",
      "_metaF", "_stale", "_warmB", "_warmF", "_hiddenBy", "_hidden", "_flagged", "_bodies", "_proj",
      "_cGroups", "_packF", "_groups", "_loose", "_rootP", "_packed", "_packedT", "_packs", "_recT", "_heldK", "_failF", "_unread",
    ]) this[k] = new Map();
    for (const k of ["purged", "warm", "_lastIds", "_links", "_skipR", "_thawed", "_legacy", "_heldR", "_heldL", "_askAgain"]) this[k] = new Set();
    for (const k of ["_ov", "_ver", "_copies", "_listW"]) this[k] = new WeakMap();
    this._adminCheck = l => this.isAdmin(l);
  }

  _base() { return this.adapter.getBasePath?.(); }
  _chain(slot, fn) {
    const p = this[slot].then(fn);
    this[slot] = p.catch(() => {});
    return p;
  }
  _idx(slot, src, keyFn) {
    if (this[slot]?.src !== src) {
      const map = new Map();
      for (const v of src.values()) pushMap(map, keyFn(v), v);
      this[slot] = { src, map };
    }
    return this[slot].map;
  }
  _coldNames(keys) {
    const out = new Set();
    for (const k of keys) for (const n of namesOf(this._recT.get(k))) if (!this.warm.has(n)) out.add(n);
    return out;
  }
  _dedup(events, ev, onDup) {
    const copy = events.get(ev.id);
    if (!copy) {
      events.set(ev.id, ev);
      return;
    }
    if (copy !== ev && this._ver.get(copy) !== ev) {
      if (stable(copy) === stable(ev)) this._ver.set(copy, ev);
      else onDup();
    }
  }
  _notHeld(key) {
    const e = this._heldK.get(key);
    ensure(!e, e ? `This item cannot be changed on this device until Orbit is updated or its files are repaired: ${e.reason}` : "");
  }

  serialize(fn) { return this._chain("_q", fn); }
  _assertOpen() { ensure(!this._disposed, CLOSED); }
  _change(fn) { return this.serialize(() => { this._assertOpen(); return fn(); }); }
  _assertActor(actor) { ensure(this.actor() === actor, ACCOUNT_CHANGED); }
  _assertOwnerOrAdmin(owner, actor) { ensure(owner === actor || this.isAdmin(actor), ADMIN_LOST); }
  get stats() { return this._stats; }
  errors() { return clone(this.diagnostics); }
  held() { return clone(this._held); }
  heldRecord(kind, id) {
    const e = this._heldIdx?.get(`${kind}/${id}`);
    return e ? clone(e) : null;
  }
  isAdmin(login) { try { return validLogin(login) && this._adminOf(login) === true; } catch { return false; } }
  requireActor() {
    const a = this.actor();
    ensure(validLogin(a), "Configure and refresh a GitHub noreply identity before writing.");
    return a;
  }
  teamSettings() { try { return C.teamOf(this.team()); } catch { return C.teamOf(null); } }
  notices() { return clone([...this.notes, ...this.passNotes]); }
  list(kind) {
    const cache = this._byKindAttr;
    if (cache && cache.r === this.records && cache.a === this.adminReceipts) {
      return cache.m.get(kind) || C.NONE;
    }
    const by = this._idx("_byKind", this.records, r => r.kind), m = new Map();
    const hasAdmin = this.adminReceipts.size > 0;
    for (const [k, arr] of by) {
      m.set(k, Object.freeze(hasAdmin ? arr.map(r => this.attributed(r)) : arr.map(r => (Object.isFrozen(r) ? r : freeze(r)))));
    }
    this._byKindAttr = { r: this.records, a: this.adminReceipts, m };
    return m.get(kind) || C.NONE;
  }
  revision() {
    if (this._rev?.r !== this.records || this._rev.a !== this.adminReceipts) {
      this._rev = { r: this.records, a: this.adminReceipts, v: (this._rev?.v || 0) + 1 };
    }
    return this._rev.v;
  }
  attributed(rec) {
    if (!this.adminReceipts.size) return Object.isFrozen(rec) ? rec : freeze(rec);
    const recs = this._idx("_recIdx", this.adminReceipts, r => `${r.entity}/${r.entityId}`).get(`${rec.kind}/${rec.id}`) || C.NONE;
    if (!recs.length) return Object.isFrozen(rec) ? rec : freeze(rec);
    const authors = recs.map(r => {
      const ev = this.loaded.get(r.event);
      if (!ev || ev.admin === true || !ev.parents.length || r.entity !== ev.entity || r.entityId !== ev.entityId || r.at !== ev.at || r.owner !== ev.actor) return "";
      const k = `${ev.entity}/${ev.entityId}`, target = this.records.get(k) || this._hidden.get(k);
      return target && target.values.owner === r.owner && this.isAdmin(r.admin) ? r.admin : "";
    });
    const key = authors.join(","), hit = this._copies.get(rec);
    if (hit && hit.key === key) return hit.copy;
    const by = new Map();
    recs.forEach((r, i) => { if (authors[i]) by.set(r.event, authors[i]); });
    const sign = (x, id) => (by.has(id) ? { ...x, by: by.get(id) } : x);
    const copy = freeze({
      ...rec,
      history: by.size && Array.isArray(rec.history) ? rec.history.map(e => sign(e, e.id)) : rec.history,
      conflicts: by.size && rec.conflicts ? Object.fromEntries(Object.entries(rec.conflicts).map(([f, l]) => [f, l.map(i => sign(i, i.event))])) : rec.conflicts,
    });
    this._copies.set(rec, { key, copy });
    return copy;
  }
  get(kind, id) {
    const k = `${kind}/${id}`, rec = this.records.get(k);
    if (rec) return this.attributed(rec);
    if (this._isColdKey(k)) this._queueWarm(k);
    return null;
  }

  _queueWarm(key) {
    if (this.diagnostics.length || this._disposed || this._warmB.has(key)) return;
    if (this._warmF.has(key)) {
      if (this._warmF.get(key) === this._packList) return;
      this._warmF.delete(key);
    }
    let b = this._nextW;
    if (!b) {
      b = this._nextW = { keys: new Set(), cancel: null };
      b.done = new Promise(res => { b.finish = res; });
      const run = () => this.serialize(async () => {
        if (this._nextW === b) this._nextW = null;
        if (this._disposed || this.diagnostics.length) return;
        const names = this._coldNames(b.keys);
        if (!names.size) return;
        try {
          await this._thawNames([...names]);
        } catch (err) {
          if (err?.code === "ORBIT_PACK") for (const k of b.keys) if (this._isColdKey(k)) {
            this._warmF.set(k, this._packList);
            if (err.unread) this._askAgain.add(k);
          }
          this._planReading();
          throw err;
        }
      }).catch(e => this.logger?.warn?.("journal.warm-failed", { keys: b.keys.size, error: e?.message || "Error" }))
        .finally(() => this._endWarm(b));
      if (this._nextFrame) b.cancel = this._nextFrame(run);
      else {
        const s = frameBatched(run);
        s();
        b.cancel = s.cancel;
      }
    }
    b.keys.add(key);
    this._warmB.set(key, b);
  }
  _endWarm(b) {
    if (this._nextW === b) this._nextW = null;
    for (const k of b.keys) if (this._warmB.get(k) === b) this._warmB.delete(k);
    b.finish();
  }
  warming(keys) {
    const list = Array.isArray(keys) ? keys.filter(k => typeof k === "string") : [], bs = new Set();
    for (const k of list) { const b = this._warmB.get(k); if (b) bs.add(b.done); }
    return Promise.all(bs).then(() => list.every(k => !this._isColdKey(k)));
  }
  _isColdKey(key) { return namesOf(this._recT.get(key)).some(n => !this.warm.has(n)); }
  isCold(kind, id) { return this._isColdKey(`${kind}/${id}`); }
  async packedEvent(id, key, batch) {
    if (!this._recT.has(key) && (batch === undefined || batch !== this._pBatch)) {
      this._pBatch = batch;
      try { await this.serialize(() => this.catchUp()); } catch {}
    }
    const packs = new Set();
    for (const n of namesOf(this._recT.get(key))) for (const p of this.coldTopicInfo.get(n)?.packs || []) packs.add(p);
    if (!packs.size) return null;
    const { out } = await this._packEvents(new Map([...packs].map(p => [p, new Set([key])])), this._packs);
    for (const e of out.values()) for (const ev of e.events.get(key) || []) if (ev.id === id) return clone(ev);
    return null;
  }

  storeChanged(list) {
    if (!Array.isArray(list)) {
      this._uEpoch = ++this._sEpoch;
      return true;
    }
    let stale = false;
    for (const p of list) {
      const f = this._storeFile(p);
      if (!f || (!f.owed && this.holds(f.path))) continue;
      stale = true;
      if (f.owed) this._uEpoch = ++this._sEpoch;
      else this._stale.set(f.path, ++this._sEpoch);
    }
    return stale;
  }
  holds(p) {
    const h = this.looseFiles.get(p) || this._metaF.get(p);
    return sameStat(h, h && this._fileStat ? this._syncStat(p) : undefined);
  }
  _storeFile(p) {
    if (typeof p !== "string" || !p) return null;
    const monthly = currentLayout() === 2;
    for (const [k, rootFn] of PLACES) {
      const root = rootFn();
      if (!within(p, root)) continue;
      if (p.length === root.length) return { place: k, owed: true };
      const rest = p.slice(root.length + 1), parts = rest.split("/"), name = parts.at(-1);
      if (SKIP_NAMES.has(name) || (k === "admin" && name.startsWith(".")) || (k === "packs" && parts.length === 1 && P_TMP.test(name))) return null;
      const shaped = monthly && (k === "events" || k === "admin") ? parts.length === 2 && monthFolder(parts[0]) : parts.length === 1;
      return shaped && (k === "packs" ? P_FILE : J_FILE).test(name) ? { place: k, path: `${root}/${rest}` } : { place: k, owed: true };
    }
    return null;
  }
  layoutKey() { return `${currentLayout()}:${C.ROOT_OF()}`; }
  _inc() { return Boolean(this._lastList) && this._lastList.key === this.layoutKey() && !this.diagnostics.length && this._uEpoch <= this._lEpoch; }
  catchUp() { return !this.storeEvents || !this._inc() ? this.load() : this._stale.size ? this.load({ paths: [...this._stale.keys()] }) : Promise.resolve(); }
  refresh(options = {}) {
    return this.serialize(() => {
      ensure(plain(options) && Object.keys(options).every(k => k === "paths"), "Invalid journal refresh: paths must be a list of store paths.");
      if (options.paths === undefined) return this.load();
      ensure(Array.isArray(options.paths) && options.paths.every(p => typeof p === "string"), "Invalid journal refresh: paths must be a list of store paths.");
      const named = new Set([...options.paths, ...this._stale.keys()]);
      return named.size ? this.load({ paths: [...named] }) : this._inc() ? undefined : this.load();
    });
  }
  load(req = null) { return this._chain("_lq", () => this._loadOnce(req)); }
  async _loadOnce(req) {
    const span = this.logger?.span?.("journal.load");
    this.counts = { read: 0, cached: 0 };
    this._loadMode = "listing";
    try { return await this._loadInner(req); }
    finally {
      span?.end({ events: this._loose?.size ?? 0, ...this.counts, trigger: this._loadMode });
      this._planReading();
      if (!this._cTimer && !this._disposed && this._cacheDir() && [...this._cGroups.values()].some(g => g.dirty)) {
        this._cTimer = setTimeout(() => {
          this._cTimer = null;
          void this.writeCache();
        }, C.CACHE_WRITE_MS);
        this._cTimer.unref?.();
      }
      if (!this._vTimer && !this._verifying && !this._disposed && this._unver) {
        this._vTimer = setTimeout(() => {
          this._vTimer = null;
          void this.verify();
        }, C.VERIFY_MS);
        this._vTimer.unref?.();
      }
    }
  }
  _planReading() {
    if (this._unread.size || this._askAgain.size) {
      if (this._againTimer || this._disposed) return;
      const wait = READ_AGAIN_MS[Math.min(this._againTries++, READ_AGAIN_MS.length - 1)];
      this._againTimer = setTimeout(() => { this._againTimer = null; void this._readAgain(); }, wait);
      this._againTimer.unref?.();
      return;
    }
    clearTimeout(this._againTimer);
    this._againTimer = null;
    this._againTries = 0;
  }
  async _readAgain() {
    const asked = [...this._askAgain], paths = [...this._unread.keys()];
    this._askAgain.clear();
    for (const k of asked) this._warmF.delete(k);
    for (const p of paths) if (!this._isListedRead(p)) this._unread.delete(p);
    try { await (paths.length ? this.refresh({ paths }) : this.serialize(() => this._planReading())); } catch {}
    if (asked.length && !this._disposed) this.onChange({ keys: asked, places: ["packs"] });
  }
  _isListedRead(p) { return this._storeFile(p)?.place !== "packs" || p.endsWith(".index.json"); }
  _noteUnread(p) { if (!this._unread.has(p)) this._unread.set(p, Date.now()); }
  _oweUnread(listing, epoch) {
    const lists = [listing.legacy, listing.events, listing.purged, listing.flags, listing.packs, listing.admin || C.NONE];
    for (const p of this._unread.keys()) {
      if (lists.some(list => list.includes(p))) this._stale.set(p, epoch);
      else this._unread.delete(p);
    }
  }
  _isIncomplete() {
    const now = Date.now();
    return [...this._unread].some(([p, since]) => now - since < UNREAD_STOPS_MS && DECIDING.has(this._storeFile(p)?.place));
  }
  async _loadInner(req = null) {
    const errors = [], load = ++this._loads, notes = [], epoch = this._sEpoch;
    let held = { files: [], ignored: [], keys: new Map(), refs: new Set(), pending: [] }, readerHeld = "";
    let purged = new Set(), receipts = new Map(), hiddenBy = new Map(), flagged = new Map(), packs = new Map(), adminReceipts = new Map();
    const team = this.teamSettings(), teamKey = `${team.tieBreaker}:${team.decisionFormat}`;
    const before = { records: this.records, hidden: this._hidden, parts: this._sigParts, heldKeys: this._heldK };
    let loose = null, next = null, listing = null, mode = "listing";
    const settle = () => {
      if (mode === "listing") {
        this._lEpoch = epoch;
        for (const [p, at] of this._stale) if (at <= epoch) this._stale.delete(p);
      } else if (mode === "paths") {
        for (const p of listing?.named || []) {
          const at = this._stale.get(p);
          if (at !== undefined && at <= epoch) this._stale.delete(p);
        }
      }
      if (mode !== "warm") this._oweUnread(listing, epoch);
    };
    try {
      if (req?.reassemble && this._inc() && this._listed && this._lastLoose?.generation === this.generations.loose) {
        mode = "warm";
        ({ purged, receipts, hiddenBy, flagged, packs, adminReceipts } = this._listed);
        notes.push(...this._listed.notes);
        held = this._copyHeld(this._listed.held);
        readerHeld = this._heldText(held);
        loose = this._lastLoose;
      } else {
        const layout = this.layoutKey();
        if (layout !== this._cLayout) {
          this._cLayout = layout;
          this._cGroups.clear();
          this._cListed = false;
        }
        if (Array.isArray(req?.paths) && (this._inc() || (req.trustListing && this._lastList?.key === layout))) {
          listing = await this._listingWith(req.paths);
        }
        if (listing) mode = "paths";
        else {
          this._links = new Set();
          listing = await this._listStore();
        }
        this._forced = listing.forced || null;
        try {
          await this._readReceipts(errors, load, listing.purged, receipts, purged, hiddenBy, notes, held);
          await this._readFlags(errors, load, listing.flags, flagged, held);
          await this._readPacks(errors, load, listing.packs, packs, notes, held);
          await this._readAdmin(load, listing, adminReceipts, notes);
          this._sweep(this._metaF, load, "meta");
          loose = await this._readLoose(errors, load, [listing.legacy, listing.events], held);
          held.ignored.push(...(listing.ignored || []));
          readerHeld = this._heldText(held);
          if (mode === "listing") this._cListed = true;
        } finally {
          for (const g of this._cGroups.values()) {
            if (g.entries && g.adopted !== g.entries.size) g.dirty = true;
            g.entries = null;
          }
          this._forced = null;
        }
        if (!errors.length) {
          this._listed = { purged, receipts, hiddenBy, flagged, packs, adminReceipts, notes: [...notes], held: this._copyHeld(held) };
          const { key, purged: pu, flags, packs: pa, admin, adminError, legacy, events, ignored = [] } = listing;
          this._lastList = { key, purged: pu, flags, packs: pa, admin, adminError, legacy, events, ignored };
        }
        const snap = this._snap;
        if (!errors.length && snap && snap.meta === this.generations.meta && snap.loose === this.generations.loose
          && snap.thawed === this.generations.thawed && snap.team === teamKey && snap.readerHeld === readerHeld) {
          this._loadMode = mode;
          this.diagnostics = [];
          this.notes = [...notes, ...snap.notes];
          settle();
          if (snap.signature !== this._sig) {
            this._sig = snap.signature;
            this._sigParts = snap.parts;
            this.onChange({ keys: null, places: [] });
          }
          return;
        }
      }
      next = await this._assemble({ purged, hiddenBy, receipts, flagged, packs, loose, team, held }, errors);
    } catch (err) { errors.push({ path: C.ROOT_OF(), message: err.message }); }
    this._loadMode = mode;
    const ids = next?.events || new Map();
    if (ids.size !== this._lastIds.size || [...ids.keys()].some(id => !this._lastIds.has(id))) {
      this._lastIds = new Set(ids.keys());
      this.generations.ids++;
    }
    const parts = {
      events: `${this.generations.ids}:${this.generations.content}`,
      errors: JSON.stringify(errors.map(({ path, message }) => [path, message])),
      purged: JSON.stringify([...receipts.keys()].sort()),
      flags: JSON.stringify([...flagged.values()].flat().map(f => f.id).sort()),
      packs: JSON.stringify([...packs.keys()].sort()),
      warm: JSON.stringify(next ? [...next.warm].sort() : []),
      team: teamKey,
      admin: JSON.stringify([...adminReceipts.keys()].sort()),
      held: errors.length ? this._sigParts?.held || "" : this._heldText(held),
    };
    const sig = JSON.stringify(parts);
    this.diagnostics = errors;
    this.notes = [...notes, ...(next?.notes || this._snap?.notes || [])];
    if (!errors.length && next) {
      Object.assign(this, {
        records: next.records, purged: next.purged, receipts, adminReceipts, _hiddenBy: next.hiddenBy, _hidden: next.hidden, _flagged: flagged,
        _groups: next.groups, loaded: next.events, _loose: loose.events, _rootP: loose.rootPaths, _legacy: loose.legacy,
        _packed: next.packed, _packedT: next.packedTopics, _packs: packs, coldTopicInfo: next.cold.topics,
        _recT: next.cold.byRecord, warm: next.warm, _stats: next.stats,
      });
      this._adoptHeld(held);
      this._snap = next.whole ? { meta: this.generations.meta, loose: this.generations.loose, thawed: this.generations.thawed, team: teamKey, signature: sig, parts, notes: next.notes, readerHeld } : null;
      settle();
    } else if (errors.length) this._lEpoch = -1;
    if (sig !== this._sig) {
      const errDiff = parts.errors !== before.parts?.errors, heldDiff = parts.held !== before.parts?.held;
      let keys = null;
      if (!errDiff && !errors.length) {
        const ks = new Set();
        for (const [now, then] of [[next.records, before.records], [next.hidden, before.hidden]]) {
          for (const [k, r] of now) if (then.get(k) !== r) ks.add(k);
          for (const k of then.keys()) if (!now.has(k)) ks.add(k);
        }
        if (heldDiff) {
          for (const k of this._heldK.keys()) if (!before.heldKeys?.has(k)) ks.add(k);
          for (const k of before.heldKeys?.keys() || []) if (!this._heldK.has(k)) ks.add(k);
        }
        keys = [...ks];
      }
      const places = ["events", "purged", "flags", "packs", "admin"].filter(p => !before.parts || before.parts[p] !== parts[p]);
      this._sig = sig; this._sigParts = parts;
      this.onChange({ keys, places: heldDiff && !places.includes("events") ? [...places, "events"] : places });
    }
    const fail = errors.length ? errors[0].message : "";
    if (fail !== this._logFail) { this._logFail = fail; if (fail) this.logger?.warn?.("journal.load-failed", { count: errors.length, path: errors[0].path, error: fail }); }
    if (errors.length) throw new Error(`Collaboration journal needs attention: ${errors[0].message}`);
  }

  _copyHeld(h) {
    return {
      files: (h?.files || []).map(e => ({ ...e })), ignored: (h?.ignored || []).map(e => ({ ...e })),
      keys: new Map([...(h?.keys || [])].map(([k, e]) => [k, { ...e, paths: [...e.paths] }])),
      refs: new Set(h?.refs || []), pending: (h?.pending || []).map(e => ({ ...e, refs: [...(e.refs || [])] })),
    };
  }
  _heldText(h) {
    return stable([
      h.files.map(({ path, kind, reason, key }) => [path, kind, reason, key]).sort(),
      h.ignored.map(({ path, reason }) => [path, reason]).sort(),
      [...h.keys].map(([k, e]) => [k, e.kind, e.reason, [...e.paths].sort()]).sort(),
      (h.pending || []).map(({ path, kind, reason, key, actor }) => [path, kind, reason, key, actor]).sort(),
    ]);
  }
  _adoptHeld(held) {
    const uniq = (list, fn) => [...new Map(list.map(e => [fn(e), e])).values()].sort((a, b) => a.path.localeCompare(b.path));
    const files = uniq(held.files, e => `${e.path}\0${e.kind}`).map(({ path, kind, reason, key }) => ({ path, kind, reason, key }));
    const ignored = uniq(held.ignored, e => e.path).map(({ path, reason }) => ({ path, reason }));
    const records = heldRecords(held);
    const refs = new Set([...held.refs, ...held.keys.keys()]);
    for (const k of held.keys.keys()) {
      const [kind, id] = splitKey(k), cut = id.indexOf("--");
      if (cut > 0 && kind === "ballot") refs.add(`decision/${id.slice(0, cut)}`);
      if (cut > 0 && kind === "reaction") refs.add(`comment/${id.slice(0, cut)}`);
    }
    this._held = freeze({ files, records, ignored });
    this._heldIdx = new Map(this._held.records.map(e => [e.key, e]));
    this._heldK = new Map(held.keys);
    this._heldR = refs;
    for (const e of [...files, ...ignored]) {
      const mark = `${e.path}\0${e.reason}`;
      if (this._heldL.has(mark)) continue;
      this._heldL.add(mark);
      this.logger?.warn?.(e.kind ? "journal.held" : "journal.ignored", { path: e.path, kind: e.kind || "ignored", reason: e.reason });
    }
  }

  async _listStore() {
    const m = currentLayout() === 2, ign = [];
    const out = { key: this.layoutKey(), purged: [], flags: [], packs: [], admin: null, adminError: "", legacy: [], events: [], ignored: ign };
    out.purged = (await this._listDir(C.PURGED_OF(), "Unexpected nested deletion-receipt folder. Preserve it and inspect before writing.", undefined, ign)).sort();
    out.flags = (await this._listDir(C.FLAGS_OF(), "Unexpected nested flag folder. Preserve it and inspect before writing.", undefined, ign)).sort();
    out.packs = (await this._listDir(C.PACKS_OF(), "Unexpected nested history pack folder. Preserve it and inspect before writing.", undefined, ign)).sort();
    try { out.admin = (await this._listDir(C.ADMIN_OF(), "Unexpected nested admin receipt folder.", undefined, null, m)).filter(p => !baseName(p).startsWith(".")).sort(); }
    catch (err) { out.adminError = err.message; }
    out.legacy = await this._listDir(C.LEGACY_ROOT, NESTED_EV, LEGACY_OPT, ign);
    out.events = await this._listDir(C.ROOT_OF(), NESTED_EV, m ? undefined : LEGACY_OPT, ign, m);
    ign.sort((a, b) => a.path.localeCompare(b.path));
    return out;
  }
  async _listingWith(list) {
    const base = this._lastList, lists = { purged: base.purged, flags: base.flags, packs: base.packs, admin: base.admin, legacy: base.legacy, events: base.events };
    const files = new Map();
    for (const p of list) {
      const f = this._storeFile(p);
      if (!f) continue;
      if (f.owed || !lists[f.place]) return null;
      files.set(f.path, f);
    }
    try { await inBatches([...files.values()], C.READ_BATCH, async f => { f.present = await this._onDisk(f.path); }); } catch { return null; }
    const forced = new Set([...files.values()].filter(f => f.present).map(f => f.path));
    for (const pk of new Set([...files.values()].map(f => f.place))) {
      const known = new Set(lists[pk]), named = [...files.values()].filter(f => f.place === pk);
      const gone = new Set(named.filter(f => !f.present).map(f => f.path));
      const merged = [...lists[pk].filter(p => !gone.has(p)), ...named.filter(f => f.present && !known.has(f.path)).map(f => f.path)];
      lists[pk] = pk === "legacy" || pk === "events" ? merged : merged.sort();
    }
    return { key: base.key, ...lists, adminError: base.adminError, ignored: base.ignored || [], forced, named: [...files.keys()] };
  }
  async _onDisk(p) {
    const base = this._diskBase(), folder = C.parentOf(p);
    assertPhysicalPath(this._base(), folder, folder.startsWith(".orbit-collab") ? LEGACY_OPT : undefined);
    if (!base) return Boolean(await this.adapter.exists(p));
    try {
      const info = await fs.promises.lstat(paths.join(base, ...p.split("/")));
      if (info.isSymbolicLink()) this._links.add(p); else this._links.delete(p);
      return true;
    } catch (err) { if (err?.code === "ENOENT" || err?.code === "ENOTDIR") return false; throw err; }
  }
  _syncStat(p) { try { return this._fileStat(p) || undefined; } catch { return undefined; } }
  async _stat(p, disk = false) {
    if (!disk && this._fileStat) { const s = this._syncStat(p); if (s) return s; }
    return this.adapter.stat ? await this.adapter.stat(p) || undefined : undefined;
  }
  async _readFile(p, limit, tooLarge, info) {
    if (info || this.adapter.stat) ensure((info || await reading(() => this.adapter.stat(p)))?.size <= limit, tooLarge);
    const body = await reading(() => this.adapter.read(p));
    ensure(Buffer.byteLength(body, "utf8") <= limit, tooLarge);
    this.counts.read++;
    return body;
  }
  _diskBase() {
    if (this._disk === undefined) {
      try { const b = this._base(); this._disk = typeof b === "string" && b && fs.existsSync(b) ? b : ""; } catch { this._disk = ""; }
    }
    return this._disk;
  }
  async _listDir(root, nested, options, ignored = null, monthly = false) {
    assertPhysicalPath(this._base(), root, options);
    const base = this._diskBase();
    let files = [], folders = [];
    if (!base) {
      if (!await this.adapter.exists(root)) return [];
      ({ files, folders } = await this.adapter.list(root));
    } else {
      let ents;
      try { ents = await fs.promises.readdir(paths.join(base, ...root.split("/")), { withFileTypes: true }); }
      catch (err) { if (err?.code === "ENOENT" || err?.code === "ENOTDIR") return []; throw err; }
      for (const e of ents) {
        const p = `${root}/${e.name}`;
        let dir = e.isDirectory();
        if (e.isSymbolicLink()) {
          this._links.add(p);
          try { dir = (await fs.promises.stat(paths.join(base, ...p.split("/")))).isDirectory(); } catch { dir = false; }
        }
        (dir ? folders : files).push(p);
      }
    }
    const months = monthly ? folders.filter(f => monthFolder(f.slice(root.length + 1))) : [];
    if (months.length !== folders.length) {
      ensure(ignored, nested);
      for (const f of folders) if (!months.includes(f)) ignored.push({ path: f, reason: nested });
    }
    const out = files.filter(p => !SKIP_NAMES.has(baseName(p)));
    for (const f of [...months].sort()) out.push(...await this._listDir(f, nested, undefined, ignored));
    return out;
  }

  _cacheDir() {
    if (this._cRoot === undefined) {
      this._cRoot = "";
      try {
        const b = this._diskBase(), home = b ? paths.join(b, ...this.configDir.split("/"), "plugins", "orbit-identity") : "";
        if (home && fs.existsSync(home)) this._cRoot = paths.join(home, "journal-cache");
      } catch {}
    }
    return this._cRoot;
  }
  async _cacheGroup(folder, name) {
    let g = this._cGroups.get(folder);
    if (g) return g;
    g = { name, entries: null, adopted: 0, dirty: false };
    this._cGroups.set(folder, g);
    const dir = this._cacheDir();
    if (dir) {
      try {
        const v = JSON.parse(await fs.promises.readFile(paths.join(dir, `${name}.json`), "utf8"));
        ensure(plain(v) && v.schema === C.CACHE_SCHEMA && v.folder === folder && plain(v.entries), "Unexpected cache file.");
        g.entries = new Map(Object.entries(v.entries).filter(([, e]) => Array.isArray(e) && e.length === 3 && Number.isFinite(e[0]) && Number.isFinite(e[1])));
      } catch (err) {
        g.dirty = true;
        if (err?.code !== "ENOENT") this.logger?.warn?.("journal.cache-ignored", { file: `${name}.json`, error: err?.name || "Error" });
      }
    }
    return g;
  }
  _cachedVal(p, info) {
    const e = info && this._cGroups.get(C.parentOf(p))?.entries?.get(baseName(p)), m = mtimeOf(info);
    return e && e[0] === info.size && Number.isFinite(m) && e[1] === m ? e : null;
  }
  _touch(p) { const g = this._cGroups.get(C.parentOf(p)); if (g) g.dirty = true; }
  _adopt(p, unver) {
    if (!unver) { this._touch(p); return; }
    const g = this._cGroups.get(C.parentOf(p));
    if (g) g.adopted++;
    this._unver++;
    this.counts.cached++;
  }
  _sweep(cache, load, gen) {
    let gone = false;
    for (const [p, e] of cache) if (e.load !== load) { cache.delete(p); this._touch(p); gone = true; }
    if (gone) this.generations[gen]++;
  }
  writeCache() { return this._chain("_cq", () => this._flushCache()); }
  async _flushCache() {
    const dir = this._cacheDir(), gen = this._cGen;
    if (!dir) return;
    try {
      const texts = new Map();
      for (const [cache, key] of [[this.looseFiles, "event"], [this._metaF, "value"]]) {
        for (const [p, e] of cache) {
          const folder = C.parentOf(p);
          if (!this._cGroups.get(folder)?.dirty || e.local || !Number.isFinite(e.size) || !Number.isFinite(e.mtime)) continue;
          if (!texts.has(folder)) texts.set(folder, {});
          texts.get(folder)[p.slice(folder.length + 1)] = [e.size, e.mtime, e[key]];
        }
      }
      const groups = [...this._cGroups].filter(([, g]) => g.dirty), names = new Set([...this._cGroups.values()].map(g => `${g.name}.json`));
      if (!groups.length && !this._cListed) return;
      for (const [f, g] of groups) {
        g.dirty = false;
        texts.set(f, texts.has(f) ? JSON.stringify({ schema: C.CACHE_SCHEMA, folder: f, entries: texts.get(f) }) : "");
      }
      await fs.promises.mkdir(dir, { recursive: true });
      for (const [f, g] of groups) {
        if (gen !== this._cGen) return;
        const file = paths.join(dir, `${g.name}.json`);
        if (!texts.get(f)) {
          await fs.promises.rm(file, { force: true });
          continue;
        }
        const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`;
        try {
          await fs.promises.writeFile(tmp, texts.get(f), "utf8");
          if (gen !== this._cGen) {
            await fs.promises.rm(tmp, { force: true });
            return;
          }
          await fs.promises.rename(tmp, file);
        } catch (err) {
          await fs.promises.rm(tmp, { force: true }).catch(() => {});
          throw err;
        }
      }
      if (gen === this._cGen && this._cListed) {
        for (const n of await fs.promises.readdir(dir)) {
          if (!names.has(n)) await fs.promises.rm(paths.join(dir, n), { force: true, recursive: true });
        }
      }
      this._cFail = "";
    } catch (err) {
      const msg = err?.code || err?.name || "Error";
      if (msg !== this._cFail) {
        this._cFail = msg;
        this.logger?.warn?.("journal.cache-write-failed", { error: msg });
      }
    }
  }
  async verify() {
    if (this._verifying || this._disposed) return 0;
    this._verifying = true;
    const span = this.logger?.span?.("journal.verify"), items = [];
    let diff = 0, checked = 0;
    try {
      for (const [cache, key] of [[this.looseFiles, "event"], [this._metaF, "value"]]) {
        for (const [p, e] of cache) if (e.unverified) items.push([p, e, e[key]]);
      }
      this._unver = 0;
      const must = [], match = [];
      await inBatches(items, C.READ_BATCH, async item => {
        if (this._disposed) return;
        const [p, e] = item;
        delete e.unverified;
        let info = null;
        try { info = (this.adapter.stat ? await this.adapter.stat(p) : null) || (this._fileStat ? this._syncStat(p) : null); } catch {}
        (sameStat(e, info) ? match : must).push(item);
      });
      if (this._disposed) return 0;
      const sample = Math.min(C.VERIFY_SAMPLE_FILES, Math.floor(match.length / C.VERIFY_SAMPLE_EVERY));
      for (let i = 0; i < sample; i++) must.push(match[Math.floor(i * match.length / sample)]);
      checked = must.length;
      await inBatches(must, C.READ_BATCH, async ([p, e, val]) => {
        if (this._disposed) return;
        let text, same = false;
        try { text = await this.adapter.read(p); } catch { return; }
        try { same = stable(JSON.parse(text)) === stable(val); } catch {}
        if (!same) {
          diff++;
          e.size = NaN;
          this._touch(p);
        }
      });
      if (!this._disposed && diff) {
        this.logger?.warn?.("journal.cache-mismatch", { files: diff, checked });
        try { await this.refresh(); } catch {}
      }
    } finally {
      this._verifying = false;
      span?.end({ files: items.length, checked, differing: diff });
    }
    return diff;
  }
  async dispose() {
    this._disposed = true;
    clearTimeout(this._vTimer);
    clearTimeout(this._cTimer);
    clearTimeout(this._againTimer);
    this._vTimer = this._cTimer = this._againTimer = null;
    if (this._nextW) {
      this._nextW.cancel?.();
      this._endWarm(this._nextW);
    }
    await this.writeCache();
  }
  resetCache() {
    return this.serialize(async () => {
      clearTimeout(this._cTimer);
      this._cTimer = null;
      this._cGen++;
      await this._cq;
      const dir = this._cacheDir();
      if (dir) await fs.promises.rm(dir, { recursive: true, force: true });
      for (const m of [this._cGroups, this.looseFiles, this._metaF, this._bodies, this._packF, this._unread]) m.clear();
      this._lastLoose = this._snap = this._listed = this._lastList = null;
      this._unver = 0;
      this._lEpoch = -1;
      this.generations.loose++;
      this.generations.meta++;
      this.generations.content++;
      await this.load();
    });
  }

  async _cachedRead(path, load, opts) {
    try {
      const val = await this._readKnown(path, load, opts);
      this._unread.delete(path);
      return val;
    } catch (err) {
      if (!err?.unread) { this._unread.delete(path); throw err; }
      this._noteUnread(path);
      const hit = (opts.map || this._metaF).get(path);
      if (!hit) throw err;
      hit.load = load;
      return hit[opts.key || "value"];
    }
  }
  async _readKnown(path, load, opts) {
    const {
      map = this._metaF, key = "value", gen = "meta", limit, tooLarge, check,
      cacheable = true, failMap = null, info: given, onCheckErr = null, bumpContent = false, expectedFile = "",
    } = opts;
    const forced = Boolean(this._forced?.has(path)), hit = map.get(path);
    if (this._forced && !forced && hit) {
      hit.load = load;
      return hit[key];
    }
    const failed = failMap?.get(path);
    if (this._forced && !forced && failed) throw failed.error || new Error(failed.message);
    const info = given ?? (await reading(() => this._stat(path, forced)));
    if (!forced && sameStat(hit, info)) {
      hit.load = load;
      return hit[key];
    }
    if (!forced && sameStat(failed, info)) throw failed.error || new Error(failed.message);
    try {
      if (info || this.adapter.stat) ensure(info?.size <= limit, tooLarge);
      const cached = cacheable && !hit && !forced && info?.size <= limit ? this._cachedVal(path, info) : null;
      let val, unver = false;
      if (cached) {
        try {
          val = check(cached[2], null, expectedFile);
          unver = true;
        } catch {
          unver = false;
        }
      }
      if (!unver) {
        let text, raw;
        try { text = await this._readFile(path, limit, tooLarge, info); }
        catch (err) { throw onCheckErr ? Object.assign(heldErr(err?.message || String(err), "invalid"), { unread: err?.unread === true }) : err; }
        try { raw = JSON.parse(text); } catch (err) { throw onCheckErr ? heldErr(err.message, "invalid") : err; }
        try { val = check(raw, text, expectedFile); } catch (err) {
          if (onCheckErr) onCheckErr(err, raw);
          throw err;
        }
      }
      failMap?.delete(path);
      const st = statPair(info);
      if (hit && stable(hit[key]) === stable(val)) {
        Object.assign(hit, { ...st, load });
        this._touch(path);
        return hit[key];
      }
      if (bumpContent && hit) this.generations.content++;
      map.set(path, { ...st, [key]: val, load, ...(unver ? { unverified: true } : {}), ...(cacheable ? {} : { local: true }) });
      this.generations[gen]++;
      this._adopt(path, unver);
      return val;
    } catch (err) {
      if (failMap) {
        if (onCheckErr) {
          const prob = err?.held ? err : heldErr(err?.message || String(err), "invalid");
          if (info && err?.held && !err.unread) failMap.set(path, { ...statPair(info), error: prob });
          throw prob;
        }
        if (!err?.unread) failMap.set(path, { ...statPair(info), message: err.message });
      }
      throw err;
    }
  }
  async _batch(list, fn) {
    const out = new Map();
    await inBatches(list, C.READ_BATCH, async p => { try { out.set(p, { value: await fn(p) }); } catch (error) { out.set(p, { error }); } });
    return out;
  }

  async _readReceipts(errors, load, list, receipts, purged, hiddenBy, notes, held) {
    const root = C.PURGED_OF();
    if (list.length) await this._cacheGroup(root, "purged");
    const skip = (p, message) => {
      notes.push({ path: p, message });
      if (!this._skipR.has(p)) { this._skipR.add(p); this.logger?.warn?.("journal.receipt-skipped", { path: p, message }); }
    };
    const read = await this._batch(list, p => {
      const f = relName(p, root);
      if (!f || !J_FILE.test(f)) return { skipped: true, message: "Unexpected deletion-receipt filename; keep it for review." };
      return this._cachedRead(p, load, {
        limit: C.MAX_BYTES * 8, tooLarge: "Deletion receipt is too large.",
        check: v => { C.receiptEnvelope(v); ensure(f === `${v.id}.json`, "Deletion receipt ID does not match filename."); return v; },
      });
    });
    for (const p of list) {
      const e = read.get(p);
      if (e?.error) {
        const msg = e.error.unread ? READ_AGAIN : e.error.message || "Malformed deletion receipt; skipped.";
        if (/conflict/i.test(msg)) (held ? held.files.push({ path: p, kind: "invalid", reason: msg, key: "" }) : errors.push({ path: p, message: msg }));
        else skip(p, msg);
        continue;
      }
      if (e?.value?.skipped) {
        skip(p, e.value.message);
        continue;
      }
      const r = e.value;
      receipts.set(r.id, r);
      for (const [ent, id] of r.entities) {
        const k = `${ent}/${id}`;
        purged.add(k);
        if (!hiddenBy.has(k) || cmpTime(receipts.get(hiddenBy.get(k)).at, r.at) > 0) hiddenBy.set(k, r.id);
      }
    }
  }
  async _readFlags(errors, load, list, flagged, held) {
    const root = C.FLAGS_OF();
    if (list.length) await this._cacheGroup(root, "flags");
    const read = await this._batch(list, p => {
      const f = relName(p, root);
      if (held && !(f && J_FILE.test(f))) return { ignored: true };
      ensure(f && J_FILE.test(f), BAD_FLAG);
      return this._cachedRead(p, load, {
        limit: C.MAX_BYTES, tooLarge: "Flag is too large.",
        check: v => {
          v?.flag === "extension" ? checkExtFlag(v) : C.flagEnvelope(v);
          ensure(f === `${v.id}.json`, "Flag ID does not match filename.");
          return v;
        },
      });
    });
    for (const p of list) {
      const { value: flag, error } = read.get(p);
      if (flag?.ignored) {
        held.ignored.push({ path: p, reason: BAD_FLAG });
        continue;
      }
      if (error) {
        if (!held) {
          errors.push({ path: p, message: error.message });
          continue;
        }
        let val = null;
        if (!error.unread) try { val = JSON.parse(await this.adapter.read(p)); } catch {}
        const prob = fileProblem(error, val, true);
        if (prob.key) held.pending.push({ path: p, kind: prob.kind, reason: prob.reason, key: prob.key, actor: prob.actor, refs: [] });
        else held.files.push({ path: p, kind: prob.kind, reason: prob.reason, key: "" });
        continue;
      }
      const k = `${flag.entities[0][0]}/${flag.entities[0][1]}`;
      flagged.set(k, [...(flagged.get(k) || []), flag].sort((a, b) => cmpTime(a.at, b.at) || a.id.localeCompare(b.id)));
    }
  }
  async _readAdmin(load, listing, adminReceipts, notes) {
    const root = C.ADMIN_OF(), list = listing.admin || [];
    try {
      ensure(!listing.adminError, listing.adminError);
      for (const f of new Set(list.map(C.parentOf))) await this._cacheGroup(f, f === root ? "admin" : `admin-${f.slice(root.length + 1)}`);
    } catch (err) { notes.push({ path: root, message: C.ADMIN_RECEIPT_SKIPPED, detail: err.message }); return; }
    const read = await this._batch(list, p => {
      const f = baseName(p);
      ensure(J_FILE.test(f), "Unexpected admin receipt filename.");
      return this._cachedRead(p, load, {
        limit: C.MAX_BYTES, tooLarge: "Admin receipt is too large.",
        check: v => {
          C.adminReceiptEnvelope(v);
          ensure(f === `${v.event}.json` && p === recordAt("admin", v.event, v.at), "Admin receipt is not filed under its event.");
          return v;
        },
      });
    });
    for (const p of list) {
      const { value: r, error } = read.get(p);
      if (error) notes.push({ path: p, message: C.ADMIN_RECEIPT_SKIPPED, detail: error.message });
      else if (!adminReceipts.has(r.event)) adminReceipts.set(r.event, r);
    }
  }
  async _readPacks(errors, load, list, packs, notes, held) {
    const root = C.PACKS_OF(), names = [];
    if (list.length) await this._cacheGroup(root, "packs");
    for (const p of list) {
      const f = relName(p, root), m = /^([0-9a-f-]{36})(\.index)?\.json$/.exec(f);
      if (f && P_TMP.test(f)) continue;
      if (!f || !m) {
        held ? held.ignored.push({ path: p, reason: BAD_PACK }) : errors.push({ path: p, message: BAD_PACK });
        continue;
      }
      names.push(f);
      if (!packs.has(m[1])) packs.set(m[1], {});
      const pack = packs.get(m[1]);
      if (!m[2]) {
        pack.body = true;
        continue;
      }
      try {
        pack.index = await this._cachedRead(p, load, {
          limit: C.MAX_INDEX_BYTES + 1, tooLarge: "History pack index is too large.",
          check: v => P.packIndex(v, f), failMap: this._packF,
        });
      } catch (err) { notes.push({ path: p, message: C.PACK_SKIPPED, detail: err.message }); }
    }
    if (names.join("|") !== this._packList) {
      this._packList = names.join("|");
      this.generations.meta++;
    }
    for (const [id, pack] of packs) {
      if (!pack.body || pack.index) continue;
      const p = `${root}/${id}.json`;
      try {
        pack.index = await this._cachedRead(p, load, {
          limit: C.MAX_PACK_BYTES + 1, tooLarge: "History pack is too large.", cacheable: false, failMap: this._packF,
        check: (v, text) => {
          const b = P.packBody(v, text, `${id}.json`);
          return { schema: C.VERSION, id, actor: b.actor, at: b.at, topics: b.topics, count: b.events.length, bytes: P.textBytes(text) };
        },
        });
        pack.derived = true;
      } catch (err) { notes.push({ path: p, message: C.PACK_SKIPPED, detail: err.message }); }
    }
  }
  async _readLoose(errors, load, listed, held) {
    const failures = [], pending = [], forced = this._forced;
    let files = 0, kept = 0;
    listed.forEach((list, idx) => {
      const root = idx === 0 ? C.LEGACY_ROOT : C.ROOT_OF();
      for (const p of list) {
        files++;
        const hit = this.looseFiles.get(p);
        if (forced && hit && !forced.has(p)) {
          hit.load = load;
          kept++;
          continue;
        }
        const info = this._fileStat && !forced?.has(p) ? this._syncStat(p) : undefined;
        if (sameStat(hit, info)) {
          hit.load = load;
          kept++;
          continue;
        }
        pending.push({ root, path: p, info });
      }
    });
    for (const f of new Set(pending.map(i => C.parentOf(i.path)))) {
      await this._cacheGroup(f, f === C.LEGACY_ROOT ? "legacy" : f === C.ROOT_OF() ? "events" : baseName(f));
    }
    const onLooseErr = (err, val) => {
      const prob = fileProblem(err, val, false);
      let refs = [];
      try { refs = plain(val) && plain(val.patch) ? P.references(val) : []; } catch {}
      throw Object.assign(heldErr(prob.reason, prob.kind, prob.key, prob.actor, prob.creation), { refs });
    };
    const checkLoose = (ev, _text, expectedFile) => {
      ensure(plain(ev) && typeof ev.id === "string" && Array.isArray(ev.parents) && ev.parents.every(x => typeof x === "string"), "Invalid event envelope.");
      C.envelope(ev);
      ensure(expectedFile === `${ev.id}.json`, "Event ID does not match filename.");
      return ev;
    };
    await inBatches(pending, C.READ_BATCH, async ({ root, path: p, info }) => {
      try {
        const file = root === C.LEGACY_ROOT ? relName(p, root) : recordName("events", p);
        if (!(within(p, root) && J_FILE.test(file) && !file.includes("/"))) throw heldErr("Unexpected journal filename; keep conflicting files for review.", "ignored");
        if (this._links.has(p)) assertPhysicalPath(this._base(), p, LEGACY_OPT);
        await this._cachedRead(p, load, {
          map: this.looseFiles, key: "event", gen: "loose", limit: C.MAX_BYTES, tooLarge: "Event is too large.",
          failMap: this._failF, info, bumpContent: true, expectedFile: file, check: checkLoose, onCheckErr: onLooseErr,
        });
        kept++;
      } catch (err) {
        failures.push(held && err?.held ? { path: p, ...err.held, refs: err.refs || [] } : { path: p, message: err.message });
        if (this.looseFiles.delete(p)) this.generations.loose++;
      }
    });
    if (kept !== this.looseFiles.size) this._sweep(this.looseFiles, load, "loose");
    if (this._failF.size) {
      const listedSet = new Set();
      for (const l of listed) for (const p of l) listedSet.add(p);
      for (const p of this._failF.keys()) if (!listedSet.has(p)) this._failF.delete(p);
    }
    failures.sort((a, b) => a.path.localeCompare(b.path));
    const failKey = stable(failures);
    const noteFailures = res => {
      for (const f of [...res.failures, ...res.duplicates]) {
        if (f.kind === "ignored") {
          held.ignored.push({ path: f.path, reason: f.reason });
          continue;
        }
        if (f.key && f.kind !== "duplicate") {
          held.pending.push({ path: f.path, kind: f.kind, reason: f.reason, key: f.key, actor: f.actor || "", creation: f.creation === true, refs: [...(f.refs || [])] });
          continue;
        }
        held.files.push({ path: f.path, kind: f.kind, reason: f.reason, key: f.key || "" });
        for (const r of f.refs || []) held.refs.add(r);
        if (f.key) this._holdKey(held, f.key, f.kind, f.reason, f.path);
      }
    };
    if (this._lastLoose?.generation === this.generations.loose && this._lastLoose.failKey === failKey && (held || !failures.length)) {
      if (held) noteFailures(this._lastLoose);
      return this._lastLoose;
    }
    const events = new Map(), rootPaths = new Map(), legacy = new Set(), duplicates = [];
    listed.forEach((list, idx) => {
      for (const p of list) {
        const hit = this.looseFiles.get(p);
        if (hit?.load !== load) continue;
        const ev = hit.event;
        if (idx === 0) legacy.add(ev.id); else rootPaths.set(ev.id, p);
        this._dedup(events, ev, () => duplicates.push({ path: p, kind: "duplicate", reason: "Legacy and Agent event copies disagree; preserve both and review.", key: keyOf(ev) }));
      }
    });
    duplicates.sort((a, b) => a.path.localeCompare(b.path));
    const res = { generation: this.generations.loose, events, rootPaths, legacy, files, failKey, failures, duplicates };
    if (!held) {
      errors.push(...failures, ...duplicates.map(({ path, reason }) => ({ path, message: reason })));
      this._lastLoose = failures.length || duplicates.length ? null : res;
      return res;
    }
    this._lastLoose = res;
    noteFailures(res);
    return res;
  }

  _coldMaps(packs) {
    if (this._coldC?.meta === this.generations.meta) return this._coldC;
    const topics = new Map(), byRecord = new Map();
    for (const id of [...packs.keys()].sort()) {
      const idx = packs.get(id).index;
      if (!idx) continue;
      for (const e of idx.topics) {
        const name = `${e.kind}:${e.id}`;
        if (!topics.has(name)) topics.set(name, { kind: e.kind, id: e.id, last: "", status: "", review: false, path: "", taskId: "", records: new Set(), packs: new Set() });
        const info = topics.get(name);
        if (cmpTime(e.last, info.last) >= 0) {
          info.last = e.last;
          if (e.kind === "decision") { info.status = e.status; info.review = e.review === true; }
          if (e.kind === "thread") { info.path = e.path; info.taskId = e.taskId; }
        }
        info.packs.add(id);
        for (const [k, rid] of e.records) { const rk = `${k}/${rid}`; info.records.add(rk); addMulti(byRecord, rk, name); }
      }
    }
    return (this._coldC = { meta: this.generations.meta, topics, byRecord });
  }
  _expand(tMap, byRec, seeds) {
    const all = new Set(seeds), q = [...seeds];
    while (q.length) for (const k of tMap.get(q.pop())?.records || []) for (const n of namesOf(byRec.get(k))) if (!all.has(n)) { all.add(n); q.push(n); }
    return all;
  }
  _needs(names, tMap) {
    const needs = new Map();
    for (const n of names) {
      const info = tMap.get(n);
      for (const pack of info?.packs || []) { if (!needs.has(pack)) needs.set(pack, new Set()); for (const k of info.records) needs.get(pack).add(k); }
    }
    return needs;
  }

  async _assemble({ purged, hiddenBy, receipts, flagged, packs, loose, team = C.teamOf(null), held = null }, errors) {
    const cold = this._coldMaps(packs);
    let warm = new Set([...this._thawed].filter(n => cold.topics.has(n)));
    if (cold.byRecord.size) {
      const looseKs = new Set([...loose.events.values()].map(keyOf));
      const addW = k => { for (const n of namesOf(cold.byRecord.get(k))) warm.add(n); };
      looseKs.forEach(addW);
      for (const ev of loose.events.values()) P.references(ev).forEach(addW);
      for (const map of [this.records, this._hidden]) for (const k of map.keys()) {
        if (looseKs.has(k) || !cold.byRecord.has(k)) continue;
        for (const n of namesOf(cold.byRecord.get(k))) { warm.add(n); if (!this._thawed.has(n)) { this._thawed.add(n); this.generations.thawed++; } }
      }
      warm = this._expand(cold.topics, cold.byRecord, warm);
    }
    const needs = this._needs(warm, cold.topics);
    const { out, failures } = await this._packEvents(needs, packs);
    for (const { id, path, message } of failures) {
      if (!held) { errors.push({ path, message }); continue; }
      held.files.push({ path, kind: "pack", reason: message, key: "" });
      for (const k of needs.get(id) || []) this._holdKey(held, k, "pack", message, path);
    }
    const events = out.size ? new Map(loose.events) : loose.events, packed = new Map(), packedTopics = new Map();
    for (const [pack, entry] of out) {
      const wanted = needs.get(pack), idx = packs.get(pack)?.index;
      let listMap = idx ? this._listW.get(idx) : null;
      if (idx && !listMap) {
        listMap = new Map();
        for (const t of idx.topics) for (const [k, id] of t.records) listMap.set(`${k}/${id}`, `${t.kind}:${t.id}`);
        this._listW.set(idx, listMap);
      }
      for (const [k, list] of entry.events) {
        if (!wanted.has(k)) continue;
        for (const ev of list) {
          this._dedup(events, ev, () => {
            const p = `${C.PACKS_OF()}/${pack}.json`;
            held ? this._holdKey(held, keyOf(ev), "duplicate", DISAGREE, p) : errors.push({ path: p, message: DISAGREE });
          });
          if (!packed.has(ev.id)) packed.set(ev.id, ev);
          const name = listMap?.get(k);
          if (name) addMulti(packedTopics, ev.id, name);
        }
      }
    }
    const waiting = new Map(), groups = new Map();
    for (const e of held?.pending || []) pushMap(waiting, e.key, e);
    const applyPending = (k, pending, holding) => {
      for (const e of pending) {
        if (!holding.includes(e)) held.ignored.push({ path: e.path, reason: NOT_ENTITLED });
        else {
          held.files.push({ path: e.path, kind: e.kind, reason: e.reason, key: k });
          this._holdKey(held, k, e.kind, e.reason, e.path);
          for (const r of e.refs) held.refs.add(r);
        }
      }
    };
    for (const ev of events.values()) {
      const k = keyOf(ev);
      if (held?.keys.has(k)) { for (const r of P.references(ev)) held.refs.add(r); continue; }
      pushMap(groups, k, ev);
    }
    const records = new Map(), hidden = new Map(), notes = [];
    for (const [k, group] of groups) {
      if (group.length > C.MAX_SAFE_EVENTS) { if (!purged.has(k)) notes.push({ path: k, message: C.RECORD_LEFT_OUT }); continue; }
      if (group.length > C.MAX_RECORD_EVENTS && !purged.has(k)) notes.push({ path: k, message: C.RECORD_FULL });
      if (group.length > 1) group.sort(byId);
      let res = this._proj.get(k);
      if (!res || res.events.length !== group.length || !res.events.every((e, i) => e === group[i])) {
        const [kind, id] = splitKey(k);
        try { res = { events: group, record: C.project(kind, id, group) }; } catch (err) { res = { events: group, error: err.message }; }
        this._proj.set(k, res);
      }
      const target = purged.has(k) ? hidden : records, pending = held ? waiting.get(k) : null;
      if (pending) {
        waiting.delete(k);
        if (res.record && target === records) {
          const [kind, id] = splitKey(k), holding = pending.filter(e => entitledBy(kind, id, e.actor, res.record, this._adminCheck));
          applyPending(k, pending, holding);
          if (holding.length) { for (const ev of group) for (const r of P.references(ev)) held.refs.add(r); continue; }
        } else {
          for (const e of pending) {
            held.files.push({ path: e.path, kind: e.kind, reason: e.reason, key: k });
            if (!res.record && target === records) this._holdKey(held, k, "projection", res.error, e.path);
          }
        }
      }
      if (res.record) target.set(k, res.record);
      else if (target === records && held) { this._holdKey(held, k, "projection", res.error, ""); for (const ev of group) for (const r of P.references(ev)) held.refs.add(r); }
      else if (target === records) errors.push({ path: C.ROOT_OF(), message: `${k}: ${res.error}` });
    }
    for (const [k, pending] of waiting) {
      const [kind, id] = splitKey(k);
      if (!held.keys.has(k) && (kind === "ballot" || pending.some(e => e.creation))) {
        applyPending(k, pending, pending.filter(e => (kind === "ballot" ? entitledBy(kind, id, e.actor, null, this._adminCheck) : e.creation)));
      } else {
        for (const e of pending) {
          held.files.push({ path: e.path, kind: e.kind, reason: e.reason, key: k });
          if (held.keys.has(k)) this._holdKey(held, k, e.kind, e.reason, e.path);
        }
      }
    }
    if (this._proj.size > groups.size) for (const k of this._proj.keys()) if (!groups.has(k)) this._proj.delete(k);
    if (hiddenBy.size) {
      const roots = [...hiddenBy].sort(([, a], [, b]) => cmpTime(receipts.get(a).at, receipts.get(b).at) || a.localeCompare(b));
      hiddenBy = deletionCascade(deletionLinks([records, hidden]), roots);
      purged = new Set(hiddenBy.keys());
      for (const key of purged) if (records.has(key)) {
        hidden.set(key, records.get(key));
        records.delete(key);
      }
    }
    let ballots = null;
    const ballotsOf = id => {
      if (!ballots) { ballots = new Map(); for (const [bk, b] of records) if (b.kind === "ballot") pushMap(ballots, bk.slice(7, 43), b); }
      return ballots.get(id) || [];
    };
    const pendingVotes = held?.keys.size && flagged.size ? { records: heldRecords(held) } : null;
    for (const [k, flags] of flagged) {
      const rec = records.get(k);
      if (!rec) continue;
      const arch = flags.find(f => f.flag === "archived");
      const ext = flags.some(f => f.flag === "extension") ? T.extensionOf(rec, flags) : null;
      const tb = flags.some(f => f.flag === "tiebreak") && !T.heldBallotsOf(pendingVotes, rec.id) ? T.tiebreakOf(ext ? { ...rec, extension: ext } : rec, flags, team, notes, ballotsOf(rec.id)) : null;
      if (arch || tb || ext) {
        const fields = { ...(arch ? { archived: { flag: arch.id, actor: arch.actor, at: arch.at } } : {}), ...(tb ? { tiebreak: tb } : {}), ...(ext ? { extension: ext } : {}) };
        const sig = stable(fields), hit = this._ov.get(rec);
        const overlaid = hit?.sig === sig ? hit.rec : { ...rec, ...fields };
        if (hit?.sig !== sig) this._ov.set(rec, { sig, rec: overlaid });
        records.set(k, overlaid);
      }
    }
    let active = 0, hiddenEv = 0;
    for (const ev of loose.events.values()) if (purged.has(keyOf(ev))) hiddenEv++; else active++;
    return { records, hidden, purged, hiddenBy, groups, events, packed, packedTopics, cold, warm, notes, whole: !failures.length, stats: { active, hidden: hiddenEv, loose: loose.files, packs: packs.size } };
  }

  async addedBy(list) {
    const base = this._base(), out = {};
    if (typeof base !== "string" || !base || !Array.isArray(list)) return out;
    this._authorC ||= new Map();
    const wanted = list.slice(0, 100).filter(p => typeof p === "string" && p);
    await inBatches([...new Set(wanted.filter(p => !this._authorC.has(p)))], 8, async p => {
      const { error, stdout } = await gitOut(base, ["log", "--diff-filter=A", "-1", "--format=%an%x09%ae", "--", p]);
      const [name = "", email = ""] = error ? [] : String(stdout || "").trim().split("\t");
      const login = /^\d+\+([^@]+)@users\.noreply\.github\.com$/i.exec(email)?.[1] || "", who = login ? `@${login}` : name;
      if (!who) return;
      if (this._authorC.size >= 400) this._authorC.clear();
      this._authorC.set(p, who);
    });
    for (const p of wanted) out[p] = this._authorC.get(p) || "";
    return out;
  }

  _holdKey(held, key, kind, reason, path) {
    const e = held.keys.get(key);
    if (e) { if (path && !e.paths.includes(path)) e.paths.push(path); return; }
    held.keys.set(key, { kind, reason, paths: path ? [path] : [] });
  }
  async _packEvents(needs, packs) {
    const out = new Map(), failures = [], base = this._base();
    for (const [id, keys] of needs) {
      const p = `${C.PACKS_OF()}/${id}.json`;
      try {
        let info; try { info = await this._stat(p); } catch {}
        const hit = this._bodies.get(id), same = sameStat(hit, info);
        if (same && [...keys].every(k => hit.keys.has(k))) { out.set(id, hit); continue; }
        let text, body;
        try { assertPhysicalPath(base, p); text = await this._readFile(p, C.MAX_PACK_BYTES + 1, C.PACK_MISSING, info); body = JSON.parse(text); }
        catch (err) { throw Object.assign(new Error(C.PACK_MISSING), { unread: err?.unread === true }); }
        const pack = packs.get(id);
        P.packBody(body, text, `${id}.json`, pack?.derived ? null : pack?.index || null);
        const keep = new Set(keys), events = new Map();
        if (same) for (const [k, l] of hit.events) { keep.add(k); events.set(k, l); }
        for (const ev of body.events) { const k = keyOf(ev); if (keep.has(k) && !(same && hit.events.has(k))) pushMap(events, k, ev); }
        const entry = { ...statPair(info), keys: keep, events };
        this._bodies.set(id, entry); out.set(id, entry);
        this._unread.delete(p);
      } catch (err) {
        if (err.unread) this._noteUnread(p); else this._unread.delete(p);
        failures.push({ id, path: p, message: err.message, unread: err.unread === true });
      }
    }
    for (const id of this._bodies.keys()) if (!packs.has(id)) this._bodies.delete(id);
    return { out, failures };
  }
  async _thawNames(names) {
    const all = [...this._expand(this.coldTopicInfo, this._recT, names)].filter(n => !this._thawed.has(n));
    const { failures } = await this._packEvents(this._needs(all, this.coldTopicInfo), this._packs);
    if (failures.length) throw Object.assign(new Error(failures[0].message), { code: "ORBIT_PACK", unread: failures.some(f => f.unread) });
    for (const n of all) this._thawed.add(n);
    this.generations.thawed++;
    try { await this.load({ reassemble: true }); }
    catch (err) {
      for (const n of all) this._thawed.delete(n);
      this.generations.thawed++;
      try { await this.load({ reassemble: true }); } catch {}
      throw Object.assign(err, { code: "ORBIT_PACK" });
    }
    return all;
  }
  async prepare(keysFor) {
    await this.catchUp();
    ensure(!this._isIncomplete(), NOT_READABLE);
    for (let r = 0; r < 3; r++) {
      const names = this._coldNames(keysFor());
      if (!names.size) return;
      await this._thawNames([...names]);
    }
  }
  _selectTopics(spec, req) {
    ensure(plain(spec) && Object.keys(spec).every(k => ["keys", "kind", "path", "review", "hidden"].includes(k)), C.INVALID_REQUEST);
    const { keys, kind, path, review, hidden } = spec, modes = [keys, kind, hidden].filter(v => v !== undefined).length;
    ensure(modes <= 1 && (modes === 1 || !req) && (kind === undefined || ["decision", "thread"].includes(kind))
      && (hidden === undefined || hidden === true) && (path === undefined || (kind === "thread" && typeof path === "string"))
      && (review === undefined || (kind === "decision" && typeof review === "boolean")), C.INVALID_REQUEST);
    if (keys !== undefined) {
      ensure(Array.isArray(keys) && keys.length > 0 && keys.length <= 1000 && keys.every(k => typeof k === "string" && k.includes("/")
        && has(C.FIELDS, splitKey(k)[0]) && validId(...splitKey(k))), C.INVALID_REQUEST);
      return [...this._coldNames(keys)];
    }
    const out = [];
    for (const [n, i] of this.coldTopicInfo) {
      if (this.warm.has(n)) continue;
      let del = 0;
      if (hidden || kind) for (const k of i.records) if (this.purged.has(k)) del++;
      const ok = hidden ? (i.kind === "hidden" && this.receipts.has(i.id)) || del > 0
        : kind ? i.kind === kind && del < i.records.size && (path === undefined || i.path === path) && (review === undefined || i.review === review) : true;
      if (ok) out.push(n);
    }
    return out;
  }
  coldTopics(spec = {}) {
    const topics = this._selectTopics(spec, false).map(n => {
      const i = this.coldTopicInfo.get(n);
      return {
        kind: i.kind, id: i.id, last: i.last, records: [...i.records].map(splitKey),
        ...(i.kind === "decision" ? { status: i.status, review: i.review } : i.kind === "thread" ? { path: i.path, taskId: i.taskId } : {}),
      };
    }).sort((a, b) => cmpTime(b.last, a.last) || a.id.localeCompare(b.id));
    return { count: topics.length, topics };
  }
  thaw(spec) {
    if (plain(spec) && Object.keys(spec).length === 1 && Array.isArray(spec.keys) && spec.keys.length) {
      const bs = new Set();
      if (spec.keys.every(k => { const b = this._warmB.get(k); if (b) bs.add(b.done); return Boolean(b); })) {
        try { const names = this._selectTopics(spec, true); return Promise.all(bs).then(() => names.filter(n => this.warm.has(n)).length); } catch {}
      }
    }
    return this.serialize(async () => {
      this._selectTopics(spec, true);
      if (!this._snap) await this.load(); else if (this.storeEvents) await this.catchUp();
      const names = this._selectTopics(spec, true);
      if (!names.length) return 0;
      await this._thawNames(names);
      return names.filter(n => this.warm.has(n)).length;
    });
  }
  capacity() {
    const { active, hidden, loose, packs } = this._stats, limit = this.limits.activeEvents;
    let coldTopics = 0;
    for (const n of this.coldTopicInfo.keys()) if (!this.warm.has(n)) coldTopics++;
    return {
      active, limit, hidden, loose, packs, coldTopics,
      settleDays: P.settleTimes(active, limit).days,
      warning: active >= limit ? "full" : active >= limit * 0.6 ? "near" : loose > 100000 ? "files" : "",
    };
  }

  _decisionPatch(patch, prev) {
    const fmt = this.teamSettings().decisionFormat, cur = prev?.values || {};
    let res = patch;
    if (has(patch, "links") && fmt < C.DECISION_FORMAT) {
      ensure(!patch.links.length && !C.fieldValue("decision", cur, "links").length, C.EDITING_OFF);
      res = { ...patch }; delete res.links;
    }
    if (!prev) return res;
    const vers = f => (has(prev.conflicts, f) ? prev.conflicts[f].map(e => stable(e.value)) : [stable(C.fieldValue("decision", cur, f))]);
    const edits = C.DEFINITION.filter(f => has(patch, f) && !vers(f).includes(stable(patch[f])));
    if (edits.length) ensure(fmt >= C.DECISION_FORMAT, C.EDITING_OFF);
    if (edits.includes("options")) {
      const kept = new Set((has(prev.conflicts, "options") ? prev.conflicts.options.map(e => e.value) : [cur.options || []]).flat().map(i => i.id));
      const used = new Set(prev.history.flatMap(e => (Array.isArray(e.patch.options) ? e.patch.options.map(i => i.id) : [])));
      ensure(patch.options.every(i => kept.has(i.id) || !used.has(i.id)), "A new option needs a new ID: the IDs of removed options cannot be used again.");
    }
    return res;
  }
  _latestTiebreak(id) {
    const rec = this.records.get(`decision/${id}`);
    if (!rec) return "";
    const brk = this.teamSettings().tieBreaker || rec.values.owner, since = T.tiebreakSince(rec);
    let lat = "";
    for (const f of this._flagged.get(`decision/${id}`) || []) if (f.flag === "tiebreak" && f.actor === brk && cmpTime(f.at, since) > 0 && cmpTime(f.at, lat) > 0) lat = f.at;
    return lat;
  }
  decisionBallots(id) {
    const out = [];
    for (const r of this.records.values()) if (r.kind === "ballot" && (r.values.decisionId === id || r.id.startsWith(`${id}--`))) out.push(r);
    return out;
  }
  mutate(kind, id, patch, options = {}) {
    return this._change(async () => {
      await this.prepare(() => P.refKeys(kind, id, { ...this.records.get(`${kind}/${id}`)?.values, ...(plain(patch) ? patch : {}) }));
      const prev = this.records.get(`${kind}/${id}`), actor = this.actor();
      const policy = kind === "task" && plain(patch) && prev && !Object.keys(prev.conflicts || {}).length && prev.values.owner !== actor && this.isAdmin(actor)
        ? Object.keys(patch).filter(f => ["permission", "editors"].includes(f)) : [];
      if (policy.length && policy.length < Object.keys(patch).length) {
        const p1 = this._plan(kind, id, Object.fromEntries(Object.entries(patch).filter(([f]) => !policy.includes(f))), options);
        const p2 = this._plan(kind, id, Object.fromEntries(policy.map(f => [f, patch[f]])), { ...options, expectedHeads: undefined }, p1);
        return this._commit([p1, p2], options);
      }
      return this._commit([this._plan(kind, id, patch, options)], options);
    });
  }
  _plan(kind, id, patch, { resolve = false, expectedHeads, notBefore, agent = null } = {}, after = null) {
    const actor = this.requireActor();
    ensure(has(C.FIELDS, kind) && validId(kind, id), "Invalid record kind or ID.");
    this._notHeld(`${kind}/${id}`);
    C.validateFields(kind, patch);
    ensure(!has(patch, "owner") && Object.keys(patch).length > 0, "Supply changed fields only; owner is managed by identity.");
    const prev = after ? after.projected : this.get(kind, id);
    ensure(!this.purged.has(`${kind}/${id}`), "This item was deleted. Refresh to see the current list.");
    if (kind === "decision") patch = this._decisionPatch(patch, prev);
    ensure(Object.keys(patch).length > 0, "Supply changed fields only; owner is managed by identity.");
    if (kind === "reaction") ensure(Array.isArray(expectedHeads), "Provide expectedHeads for your reaction.");
    ensure(!["authors", "agent"].some(f => has(patch, f)), "Supply changed fields only; owner and authors are managed by identity.");
    ensure(agent == null || kind === "comment", "Only comments record the agent that wrote them.");
    const auth = kind === "comment" ? this.authorship(actor, agent) : null;
    if (expectedHeads !== undefined) {
      ensure(
        Array.isArray(expectedHeads) && stable([...expectedHeads].sort()) === stable(prev?.heads || []),
        "This record changed during your action. Refresh and review before saving; your draft is not discarded.",
      );
    }
    const conflicts = Object.keys(prev?.conflicts || {});
    ensure(!conflicts.length || (resolve && conflicts.every(f => has(patch, f))), "Review and explicitly resolve every conflicting field before writing.");
    const foreign = Boolean(prev) && prev.values.owner !== actor, admin = foreign && this.isAdmin(actor);
    const revTr = kind === "decision" && foreign && !admin && C.canTransitionReviewDecision(prev.values, actor, patch, prev.conflicts);
    const onBehalf = admin && (kind === "task" ? ["permission", "editors"].some(f => has(patch, f)) : C.ADMIN_KINDS.includes(kind));
    if (prev && kind !== "task" && !(admin && C.ADMIN_KINDS.includes(kind)) && !revTr) ensure(prev.values.owner === actor, "You can edit only your own record.");
    if (onBehalf && kind === "comment") ensure(!has(patch, "text"), C.ADMIN_WORDS);
    if (kind === "member") ensure(id === actor, "You can edit only your own member card.");
    const values = { ...(prev?.values || { owner: actor }), ...clone(patch), ...(prev ? {} : auth || {}) };
    C.validateFields(kind, values, true);
    C.validateRecord(kind, id, values);
    ensure(!this.archived(kind, id) && !(["ballot", "comment"].includes(kind) && values.decisionId && this.archived("decision", values.decisionId)), C.ARCHIVED);
    if (prev) {
      for (const f of C.frozenFields(kind)) {
        if (has(patch, f)) ensure(stable(patch[f]) === stable(C.fieldValue(kind, prev.values, f)), `${f} is immutable. Create a new record for a revised definition.`);
      }
      if (kind === "task" && !admin) assertCanEdit({ ...prev, conflicts: resolve ? {} : prev.conflicts }, actor, patch);
    }
    if (kind === "member") {
      const norm = v => v.normalize("NFKC").toLowerCase(), toks = [values.label, ...(values.aliases || [])].map(norm);
      for (const m of this.list("member")) if (m.id !== id) {
        const other = [m.id, m.values.label, ...(m.values.aliases || [])].filter(Boolean).map(norm);
        ensure(!toks.some(v => other.includes(v)), "This alias already belongs to another member.");
      }
    }
    const settling = Boolean(prev) && (kind === "decision" ? patch.status === "closed" && Object.keys(patch).every(f => ["status", "outcome", "rationale"].includes(f))
      : kind === "comment" && Object.entries(patch).every(([f, v]) => ["resolved", "deleted"].includes(f) && v === true));
    ensure(this._stats.active + (after ? 1 : 0) < this.limits.activeEvents || settling, C.ACTIVE_FULL);
    ensure(!prev || prev.history.length < C.MAX_RECORD_EVENTS, C.RECORD_FULL);
    ensure(notBefore === undefined || (typeof notBefore === "number" && Number.isFinite(notBefore)) || iso(notBefore), "Invalid write time.");
    const dec = kind === "ballot" ? this.get("decision", values.decisionId) : null, fmt = this.teamSettings().decisionFormat;
    const held = dec ? T.heldBallotsOf(this._held, dec.id) : 0;
    const voteInfo = dec && !Object.keys(dec.conflicts).length ? t => T.voteDeadline(dec, this.decisionBallots(dec.id), fmt, t, { held }) : null;
    let bFloor = dec ? T.definitionChangedAt(dec) : "";
    const dl = bFloor ? voteInfo?.(Date.now()).deadline : "";
    if (bFloor && dl && Date.parse(bFloor) >= Date.parse(dl) - 1) bFloor = Date.parse(dl) - 2;
    const tbFloor = kind === "decision" && prev && (patch.status === "open" || C.DEFINITION.some(f => has(patch, f))) ? this._latestTiebreak(id) : "";
    const ballotTimes = kind === "decision" && prev ? T.timesBeforeEnd(patch, this.decisionBallots(id)) : C.NONE;
    const at = C.stampAfter(notBefore, tbFloor, bFloor, ...ballotTimes, after?.event.at || "");
    let extFlag = null;
    if (kind === "ballot") {
      ensure(id === `${values.decisionId}--${actor}`, "You can write only your own ballot.");
      ensure(dec && dec.values.status === "open", "Decision missing or closed.");
      const ei = voteInfo ? voteInfo(Date.parse(at)) : null;
      T.validateBallot(dec, values, actor, at, ei?.deadline, held);
      if (fmt >= C.DECISION_FORMAT && ei && ei.extensions > 0) {
        const per = T.extensionOf(dec, this._flagged.get(`decision/${dec.id}`) || []);
        if (!per || per.extensions < ei.extensions) extFlag = makeExtFlag(dec, actor, at, ei);
      }
    }
    const reqRec = (type, tgt) => {
      const l = this.get(type, tgt) || (type === "task" && this.externalTask(tgt));
      ensure(l && !Object.keys(l.conflicts || {}).length, `Linked ${type} is missing or conflicted.`);
      return l;
    };
    const walkChain = (start, msg, step) => { for (let p = start, seen = new Set([id]); p;) { ensure(!seen.has(p), msg); seen.add(p); p = step(p); } };
    if (kind === "task") {
      ensure(!values.blockedBy.includes(id), "A task cannot block itself.");
      const seen = new Set();
      const dfs = t => {
        ensure(t !== id, "Task dependencies would form a cycle.");
        if (seen.has(t)) return;
        seen.add(t);
        for (const p of this.get("task", t)?.values.blockedBy || []) dfs(p);
      };
      for (const t of values.blockedBy) { reqRec("task", t); dfs(t); }
      if (values.decisionId && !this.purged.has(`decision/${values.decisionId}`)) reqRec("decision", values.decisionId);
      walkChain(values.parentId, "Subtasks would form a cycle.", p => reqRec("task", p).values?.parentId);
    }
    if (kind === "decision" && has(patch, "taskId") && values.taskId) reqRec("task", values.taskId);
    const checkTopic = (v, cid) => {
      const topic = v.documentId ? this.externalDocument(v, cid) : reqRec(v.decisionId ? "decision" : "task", v.decisionId || v.taskId);
      if (!topic || Object.keys(topic.conflicts || {}).length || !this.isAdmin(actor)) assertCanEdit(topic, actor);
    };
    const checkLinked = () => {
      if (kind === "comment") {
        checkTopic(values, id);
        if (values.documentId) {
          ensure(values.parentId ? values.documentId !== id : values.documentId === id, "A document topic ID must be its root comment ID.");
          if (values.parentId) {
            const root = reqRec("comment", values.documentId);
            ensure(root.values.documentId === values.documentId && !root.values.parentId, "Document thread root is unavailable.");
          }
        }
        walkChain(values.parentId, "Comment parents would form a cycle.", pid => {
          const par = reqRec("comment", pid);
          ensure(["taskId", "decisionId", "documentId"].every(k => (par.values[k] || "") === (values[k] || "")), "Reply must belong to the same topic.");
          if (!prev) ensure(!par.values.resolved, "Reopen the resolved thread before replying.");
          return par.values.parentId;
        });
      } else if (kind === "reaction") {
        ensure(id === `${values.commentId}--${actor}`, "You can write only your own reaction.");
        const cm = reqRec("comment", values.commentId);
        ensure(!cm.values.deleted, "Cannot react to a deleted comment.");
        ensure(!cm.values.decisionId || !this.archived("decision", cm.values.decisionId), C.ARCHIVED);
        checkTopic(cm.values, cm.id);
      }
    };
    checkLinked();
    const event = {
      schema: C.VERSION, id: newId(), entity: kind, entityId: id,
      actor: onBehalf ? prev.values.owner : actor, at,
      parents: prev?.heads || [], patch: prev ? { ...clone(patch), ...(auth || {}) } : values,
    };
    C.envelope(event);
    const receipt = onBehalf ? { schema: C.VERSION, event: event.id, entity: kind, entityId: id, admin: actor, owner: event.actor, at } : null;
    if (receipt) C.adminReceiptEnvelope(receipt);
    const body = jsonLine(event);
    ensure(Buffer.byteLength(body, "utf8") <= C.MAX_BYTES, "Event is too large.");
    const projected = C.project(kind, id, [...(prev?.history || []), event]);
    return {
      kind, id, values, event, receipt, extFlag, body, projected,
      recheck: () => {
        this._assertActor(actor);
        const still = admin && this.isAdmin(actor);
        ensure(still || !onBehalf, ADMIN_LOST);
        if (prev && kind === "task" && !still) assertCanEdit({ ...prev, conflicts: resolve ? {} : prev.conflicts }, actor, patch);
        checkLinked();
      },
    };
  }
  authorship(actor, agent) {
    const ai = agentId(), known = agent == null ? null : ai.normalizeAgent(agent);
    ensure(agent == null || Boolean(known), ai.INVALID_AGENT);
    return { authors: [...ai.authorsFor(actor, known)], ...(known ? { agent: { harness: known.harness, model: known.model } } : {}) };
  }
  async _publish({ files = [], gone = [], right = () => {}, guard = null }) {
    const base = this._base(), allowed = () => { this._assertOpen(); right(); };
    allowed();
    if (typeof this.adapter.rename === "function") for (const f of files) f.temporary ||= `${place("staging")}/${f.kind}-${baseName(f.path)}.tmp`;
    const named = files.flatMap(f => [f.path, f.temporary].filter(Boolean));
    for (const folder of new Set(named.map(C.parentOf))) await this.ensureFolder(folder);
    for (const p of [...named, ...gone]) assertPhysicalPath(base, p);
    for (const f of files) ensure(f.torn || !await this.adapter.exists(f.path), UUID_COL);
    const removals = new Map();
    if (this.onRemoved) for (const p of gone) removals.set(p, await this.adapter.read(p));
    await guard?.();
    const published = await stagedFiles().publishFiles(this.adapter, {
      files, gone, allowed, left: (path, err) => this.logger?.warn?.("journal.file-left", { path, error: err?.code || err?.name || "Error" }),
    });
    for (const [p, source] of removals) {
      try { this.onRemoved(p, source); } catch (err) { this.logger?.warn?.("journal.removal-notice", { path: p, error: err?.name }); }
    }
    return published;
  }
  async _commit(plans, { beforeWrite, onPending } = {}) {
    const last = plans.at(-1), right = () => { for (const p of plans) p.recheck(); };
    let copy = null;
    const pending = () => {
      if (!copy) {
        const c = clone(last.projected);
        if (last.receipt) for (const e of c.history) if (e.id === last.event.id) e.by = last.receipt.admin;
        copy = freeze(c);
      }
      return copy;
    };
    if (typeof onPending === "function") try { onPending(pending()); } catch (err) { this.logger?.warn?.("journal.pending-failed", { error: err?.message || "Error" }); }
    right();
    const { files } = await this._looseCopies(this._packedWith(plans.flatMap(p => P.touchKeys(p.kind, p.id, p.values))));
    for (const p of plans) {
      if (p.receipt) files.push({ kind: "receipt", path: recordAt("admin", p.event.id, p.event.at), text: jsonLine(p.receipt) });
      if (p.extFlag) files.push(this._flagFile(p.extFlag));
      files.push({ kind: "event", path: C.eventPath(p.event), text: p.body });
    }
    return this._settleWrite(await this._publish({ files, right, guard: beforeWrite }), () => this.get(last.kind, last.id), pending);
  }
  _flagFile(flag) { return { kind: "flag", path: `${C.FLAGS_OF()}/${flag.id}.json`, text: jsonLine(flag) }; }
  async _settleWrite(files, loaded, fb) {
    try { await this.load({ paths: files }); }
    catch { return fb(); }
    return loaded() ?? fb();
  }

  purgeTargets(kind, id) {
    if (this._purgeIndex?.src !== this.records) this._purgeIndex = { src: this.records, links: deletionLinks([this.records]) };
    return [...deletionCascade(this._purgeIndex.links, [[`${kind}/${id}`, null]]).keys()];
  }
  async ensureFolder(root) {
    const parts = root.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const f = parts.slice(0, i).join("/");
      if (!await this.adapter.exists(f)) try { await this.adapter.mkdir(f); } catch (err) { if (!await this.adapter.exists(f)) throw err; }
    }
  }
  archived(kind, id) { return this.records.get(`${kind}/${id}`)?.archived || null; }
  hidden(kind, id) { const r = this.receipts.get(this._hiddenBy.get(`${kind}/${id}`)); return r ? { receipt: r.id, actor: r.actor, at: r.at } : null; }
  hiddenRecord(kind, id) { return this._hidden.get(`${kind}/${id}`) || null; }
  written(kind, id, name) { return this.receipts.get(name) || (this._flagged.get(`${kind}/${id}`) || []).find(f => f.id === name) || null; }
  receiptList() {
    return [...this.receipts.values()].sort((a, b) => cmpTime(b.at, a.at) || a.id.localeCompare(b.id)).map(r => {
      const entities = r.entities.map(([kind, id]) => {
        const v = this._hidden.get(`${kind}/${id}`)?.values, lbl = String(v?.title || v?.text || "").replace(/\s+/g, " ").trim().slice(0, 80);
        return { kind, id, available: Boolean(v) || this._isColdKey(`${kind}/${id}`), ...(lbl ? { label: lbl } : {}) };
      });
      return { id: r.id, actor: r.actor, at: r.at, entities, restorable: entities.some(e => e.available) };
    });
  }
  async _isTorn(p) {
    const text = await this.adapter.read(p);
    try { JSON.parse(text); return false; } catch { return true; }
  }
  async _looseCopies(keys) {
    const base = this._base(), files = [], unread = [];
    for (const k of keys) for (const ev of C.causalOrder(this._groups.get(k) || [])) {
      if (this._loose.has(ev.id)) continue;
      const path = C.eventPath(ev), text = jsonLine(ev);
      let torn = false;
      assertPhysicalPath(base, path);
      if (await this.adapter.exists(path)) {
        try { torn = await this._isTorn(path); } catch { unread.push(path); }
        if (!torn) continue;
      }
      ensure(Buffer.byteLength(text, "utf8") <= C.MAX_BYTES, "Event is too large.");
      files.push({ kind: "event", path, text, torn });
    }
    return { files, unread };
  }
  _packedWith(keys) {
    const recs = new Set();
    for (const k of keys) for (const n of namesOf(this._recT.get(k))) for (const r of this.coldTopicInfo.get(n)?.records || []) recs.add(r);
    return [...recs];
  }
  _recOp(kind, id, { check, ownerMsg, heads, headsMsg, needRec = true }, fn) {
    return this._change(async () => {
      await this.prepare(() => P.refKeys(kind, id, this.records.get(`${kind}/${id}`)?.values));
      const actor = this.requireActor();
      check?.(actor);
      this._notHeld(`${kind}/${id}`);
      const rec = this.get(kind, id);
      if (needRec) ensure(rec, ITEM_GONE);
      if (ownerMsg) ensure(rec.values.owner === actor || this.isAdmin(actor), ownerMsg);
      if (headsMsg) ensure(Array.isArray(heads) && stable([...heads].sort()) === stable(rec.heads), headsMsg);
      return fn(actor, rec, () => {
        this._assertActor(actor);
        if (ownerMsg) this._assertOwnerOrAdmin(rec.values.owner, actor);
      });
    });
  }

  restore(receiptId, { beforeWrite } = {}) {
    return this._change(async () => {
      const named = () => (this.receipts.get(receiptId)?.entities || []).map(([k, i]) => `${k}/${i}`);
      await this.prepare(named);
      const actor = this.requireActor(), r = this.receipts.get(receiptId);
      ensure(r, "This deletion no longer exists. Refresh to see the current list.");
      ensure(r.actor === actor || this.isAdmin(actor), "Only the member who deleted these items can restore them.");
      ensure(r.entities.some(([k, i]) => this._hidden.has(`${k}/${i}`) || this._isColdKey(`${k}/${i}`)), "These items' events are no longer in the vault. Restore them from Git history.");
      const p = `${C.PURGED_OF()}/${r.id}.json`;
      assertPhysicalPath(this._base(), p);
      ensure(await this.adapter.exists(p), "This deletion no longer exists. Refresh to see the current list.");
      const right = () => { this._assertActor(actor); this._assertOwnerOrAdmin(r.actor, actor); };
      const { files, unread } = await this._looseCopies(this._packedWith(named()));
      ensure(!unread.length, NOT_READABLE);
      const changed = await this._publish({ files, gone: [p], right, guard: beforeWrite });
      const keys = r.entities.map(([k, i]) => `${k}/${i}`);
      return this._settleWrite(changed, () => keys.filter(k => this.records.has(k)), () => {
        const still = new Set();
        for (const o of this.receipts.values()) if (o.id !== r.id) for (const [k, i] of o.entities) still.add(`${k}/${i}`);
        return keys.filter(k => !still.has(k) && (this._hidden.has(k) || this.records.has(k)));
      });
    });
  }
  archive(kind, id, { expectedHeads, beforeWrite, flag = newId() } = {}) {
    return this._recOp(kind, id, {
      check: () => ensure(C.FLAGGABLE.archived.includes(kind) && validId(kind, id), "Only decisions can be archived."),
      ownerMsg: "You can archive only your own decisions.", heads: expectedHeads, headsMsg: "This item changed during your action. Review it before archiving.",
    }, async (actor, rec, right) => {
      ensure(!rec.archived, "This decision is already archived.");
      const f = { schema: C.VERSION, id: flag, actor, at: new Date().toISOString(), flag: "archived", entities: [[kind, id]] };
      C.flagEnvelope(f);
      const files = await this._publish({ files: [this._flagFile(f)], right, guard: beforeWrite });
      return this._settleWrite(files, () => this.get(kind, id), () => freeze({ ...rec, archived: { flag: f.id, actor: f.actor, at: f.at } }));
    });
  }
  unarchive(kind, id, { beforeWrite, flag = "" } = {}) {
    return this._recOp(kind, id, { needRec: false }, async (actor, rec) => {
      const named = flag ? this.written(kind, id, flag) : rec?.archived;
      ensure(named, "This decision is not archived. Refresh to see the current list.");
      const owner = flag && named.actor === actor ? actor : rec?.values.owner;
      ensure(owner === actor || this.isAdmin(actor), "You can restore only your own decisions.");
      const right = () => { this._assertActor(actor); this._assertOwnerOrAdmin(owner, actor); };
      const flags = (this._flagged.get(`${kind}/${id}`) || []).filter(f => f.flag === "archived" && (!flag || f.id === flag)).map(f => `${C.FLAGS_OF()}/${f.id}.json`);
      return this._settleWrite(await this._publish({ gone: flags, right, guard: beforeWrite }), () => this.get(kind, id), () => rec && freeze(Object.fromEntries(Object.entries(rec).filter(([k]) => k !== "archived"))));
    });
  }
  tiebreak(id, choice, { beforeWrite } = {}) {
    return this._recOp("decision", id, {
      check: () => {
        ensure(isUuid(id) && typeof choice === "string" && C.OPTION_ID.test(choice), "Invalid tie-break.");
        ensure(this.teamSettings().decisionFormat >= C.DECISION_FORMAT, C.EDITING_OFF);
      },
    }, async (actor, rec) => {
      const team = this.teamSettings();
      const right = () => {
        this._assertActor(actor);
        ensure(actor === (this.teamSettings().tieBreaker || rec.values.owner), "Only the tie-breaker can break this tie.");
      };
      ensure(!rec.archived, C.ARCHIVED);
      ensure(!Object.keys(rec.conflicts).length, "Decision has unresolved conflicts.");
      right();
      const st = T.decisionState(rec, this.decisionBallots(id), { team, heldBallots: key => T.heldBallotsOf(this._held, key) });
      if (st.result.incomplete) throw T.heldVoteError();
      ensure(st.phase !== "closed", "Its owner has already ended this vote.");
      ensure(st.phase === "ended", "Voting has not ended yet, so there is no tie to break.");
      ensure(st.result.kind === "single" && (st.result.tied || []).includes(choice), "Only a tied single-choice vote can be broken, with one of its tied options.");
      ensure(st.waiting === "tiebreak", "This tie is already broken.");
      const f = {
        schema: C.VERSION, id: newId(), actor,
        at: C.stampAfter(T.tiebreakSince(rec), this._latestTiebreak(id), Date.parse(st.deadline) - 1),
        flag: "tiebreak", entities: [["decision", id]], choice,
      };
      C.flagEnvelope(f);
      const files = await this._publish({ files: [this._flagFile(f)], right, guard: beforeWrite });
      return this._settleWrite(files, () => this.get("decision", id), () => this.get("decision", id));
    });
  }
  persistExtension(id, { now = Date.now(), beforeWrite } = {}) {
    return this._recOp("decision", id, { check: () => ensure(isUuid(id), "Invalid decision ID.") }, async (actor, rec, right) => {
      const fmt = this.teamSettings().decisionFormat;
      if (fmt < C.DECISION_FORMAT || rec.values.status !== "open" || !rec.values.closesAt || rec.archived || Object.keys(rec.conflicts || {}).length) {
        return { extended: false, extensions: rec.extension?.extensions || 0, deadline: rec.values.closesAt || "", record: rec };
      }
      const info = T.voteDeadline(rec, this.decisionBallots(id), fmt, now, { held: T.heldBallotsOf(this._held, id) });
      const per = T.extensionOf(rec, this._flagged.get(`decision/${id}`) || []);
      if (info.extensions <= 0 || (per && per.extensions >= info.extensions)) return { extended: false, extensions: per?.extensions || info.extensions, deadline: info.deadline, record: rec };
      const f = makeExtFlag(rec, actor, new Date(now instanceof Date ? now.getTime() : Number(now)).toISOString(), info);
      const out = () => ({ extended: true, extensions: info.extensions, deadline: info.deadline, record: this.get("decision", id) });
      return this._settleWrite(await this._publish({ files: [this._flagFile(f)], right, guard: beforeWrite }), out, out);
    });
  }
  purge(kind, id, { expectedHeads, beforeWrite, receipt = newId() } = {}) {
    return this._recOp(kind, id, {
      check: () => ensure(C.PURGEABLE.includes(kind) && validId(kind, id), "Only comments and decisions can be deleted."),
      ownerMsg: "You can delete only your own comments and decisions.", heads: expectedHeads, headsMsg: "This item changed during your action. Review it before deleting.",
    }, async (actor, _rec, right) => {
      const keys = this.purgeTargets(kind, id), r = { schema: C.VERSION, id: receipt, actor, at: new Date().toISOString(), entities: keys.map(splitKey) };
      C.receiptEnvelope(r);
      const file = { kind: "receipt", path: `${C.PURGED_OF()}/${r.id}.json`, text: jsonLine(r) };
      const { files } = await this._looseCopies(this._packedWith(keys));
      return this._settleWrite(await this._publish({ files: [...files, file], right, guard: beforeWrite }), () => keys, () => keys);
    });
  }

  _topicMap() {
    const topics = new Map(), topicOf = new Map(), children = new Map(), comments = [];
    const add = (name, key) => {
      if (!topics.has(name)) { const cut = name.indexOf(":"); topics.set(name, { kind: name.slice(0, cut), id: name.slice(cut + 1), keys: [] }); }
      topics.get(name).keys.push(key); topicOf.set(key, name);
    };
    for (const [k, r] of this.records) {
      if (r.kind === "decision") add(`decision:${r.id}`, k);
      else if (r.kind === "comment") { comments.push(r); if (r.values.parentId) pushMap(children, r.values.parentId, r); }
    }
    for (const [k, r] of this.records) if (r.kind === "ballot") { const d = r.values.decisionId || r.id.slice(0, 36); if (topics.has(`decision:${d}`)) add(`decision:${d}`, k); }
    for (const r of comments) {
      const { decisionId, documentId, parentId, taskId } = r.values, k = `comment/${r.id}`;
      if (decisionId) { if (topics.has(`decision:${decisionId}`)) add(`decision:${decisionId}`, k); }
      else if (documentId) { const root = this.records.get(`comment/${documentId}`); if (root && root.values.documentId === root.id && !root.values.parentId) add(`thread:${documentId}`, k); }
      else if (!parentId && taskId) {
        for (const q = [r]; q.length;) {
          const cur = q.shift();
          add(`thread:${r.id}`, `comment/${cur.id}`);
          for (const ch of children.get(cur.id) || []) if (!topicOf.has(`comment/${ch.id}`) && !ch.values.decisionId && !ch.values.documentId) q.push(ch);
        }
      }
    }
    for (const [k, r] of this.records) { const n = r.kind === "reaction" && topicOf.get(`comment/${r.values.commentId}`); if (n) add(n, k); }
    for (const k of this._hidden.keys()) {
      const id = this._listed?.hiddenBy.get(k);
      if (!id) continue;
      const n = `hidden:${id}`;
      if (!topics.has(n)) topics.set(n, { kind: "hidden", id, keys: [] });
      topics.get(n).keys.push(k);
    }
    return topics;
  }
  _retirement(now, settle, { force = false } = {}) {
    const team = this.teamSettings(), settled = [];
    for (const [name, topic] of this._topicMap()) {
      if (topic.keys.some(k => this._heldR.has(k))) continue;
      const recs = topic.keys.map(k => this.records.get(k) || this._hidden.get(k)), events = recs.flatMap(r => r.history);
      if (events.some(e => this._legacy.has(e.id))) continue;
      const last = events.reduce((lat, e) => (cmpTime(e.at, lat) > 0 ? e.at : lat), "");
      let since = last, threshold = settle.topics, entry;
      if (topic.kind === "hidden") {
        const r = this.receipts.get(topic.id);
        if (!r) continue;
        since = r.at; threshold = settle.hidden; entry = { kind: "hidden", id: topic.id, last, records: [] };
      } else {
        if (recs.some(r => Object.keys(r.conflicts).length)) continue;
        const headRec = this.records.get(`${topic.kind === "decision" ? "decision" : "comment"}/${topic.id}`), head = headRec.values;
        if (topic.kind === "thread" && head.taskId) continue;
        let ended = "";
        if (topic.kind === "decision") {
          const st = T.decisionState(headRec, recs.filter(r => r.kind === "ballot"), { team, now });
          if (st.phase !== "draft" && st.phase !== "closed") {
            if (st.phase !== "ended" || st.waiting) continue;
            ended = st.decidedBy === "tiebreak" && cmpTime(headRec.tiebreak.at, st.deadline) > 0 ? headRec.tiebreak.at : st.deadline;
          }
          if (head.status === "draft") threshold = Math.max(settle.topics, 30 * C.DAY);
        } else if (head.resolved !== true && head.deleted !== true) continue;
        if (ended && cmpTime(ended, since) > 0) since = ended;
        entry = topic.kind === "decision"
          ? { kind: "decision", id: topic.id, last, records: [], status: head.status, ...(C.isReviewDecision(head) ? { review: true } : {}) }
          : { kind: "thread", id: topic.id, last, records: [], path: head.documentId ? head.anchor?.path || "" : "", taskId: head.taskId || "" };
      }
      if (!last || Date.parse(since) > now - threshold) continue;
      const loose = events.filter(e => this._rootP.has(e.id)).sort(byId);
      if (loose.length) settled.push({ name, since, threshold, entry, loose });
    }
    settled.sort((a, b) => cmpTime(a.since, b.since) || a.name.localeCompare(b.name));
    const monthNow = new Date(now).toISOString().slice(0, 7), count = settled.reduce((s, t) => s + t.loose.length, 0);
    if (!settled.length || (!force && count < 20 && !settled.some(t => t.since.slice(0, 7) < monthNow || Date.parse(t.since) <= now - t.threshold - 7 * C.DAY))) return null;
    const packed = [], fresh = [];
    for (const t of settled) {
      const own = new Map();
      for (const ev of t.loose) {
        const copy = this._packed.get(ev.id);
        if (copy && namesOf(this._packedT.get(ev.id)).includes(t.name)) { ensure(stable(copy) === stable(ev), DISAGREE); packed.push(copy); continue; }
        pushMap(own, keyOf(ev), ev);
      }
      if (own.size) fresh.push({ ...t, own });
    }
    const packs = [], size = v => Buffer.byteLength(JSON.stringify(v), "utf8") + 1;
    const BODY = C.MAX_PACK_BYTES - 4096, IDX = C.MAX_INDEX_BYTES - 4096;
    let pack = null;
    const open = () => { pack = { entries: new Map(), listed: new Set(), events: [], tB: 0, eB: 0 }; packs.push(pack); };
    const room = (n, eB, tB) => Boolean(pack) && pack.events.length + n <= C.MAX_PACK_EVENTS && pack.tB + tB + pack.eB + eB <= BODY && pack.tB + tB <= IDX;
    for (const t of fresh) {
      const base = size(t.entry);
      for (const [k, evs] of t.own) {
        const pair = splitKey(k), bs = evs.map(size), cost = () => (pack?.listed.has(k) ? 0 : size(pair)) + (pack?.entries.has(t.name) ? 0 : base);
        if (!room(evs.length, bs.reduce((s, v) => s + v, 0), cost())) open();
        for (let s = 0; s < evs.length;) {
          let e = s, used = 0;
          while (e < evs.length && room(e - s + 1, used + bs[e], cost())) used += bs[e++];
          if (e === s) { ensure(pack.events.length, "History pack is too large."); open(); continue; }
          if (!pack.entries.has(t.name)) { pack.entries.set(t.name, { ...t.entry, records: [] }); pack.tB += base; }
          if (!pack.listed.has(k)) { pack.entries.get(t.name).records.push(pair); pack.listed.add(k); pack.tB += size(pair); }
          pack.events.push(...evs.slice(s, e)); pack.eB += used; s = e;
        }
      }
    }
    const holders = new Set(settled.filter(t => this.coldTopicInfo.has(t.name)).flatMap(t => [...this.coldTopicInfo.get(t.name).packs]));
    return { topics: settled.length, packed, holders, packs: packs.map(i => ({ topics: [...i.entries.values()], events: i.events.sort(byId) })) };
  }
  async _writePack({ topics, events }, actor) {
    const id = newId(), at = new Date().toISOString();
    const bTxt = `${JSON.stringify({ schema: C.VERSION, id, actor, at, topics, events })}\n`;
    const iTxt = `${JSON.stringify({ schema: C.VERSION, id, actor, at, topics, count: events.length, bytes: P.textBytes(bTxt) })}\n`;
    ensure(P.textBytes(bTxt) <= C.MAX_PACK_BYTES && P.textBytes(iTxt) <= C.MAX_INDEX_BYTES, "History pack is too large.");
    P.packBody(JSON.parse(bTxt), bTxt, `${id}.json`, P.packIndex(JSON.parse(iTxt), `${id}.index.json`));
    const bP = `${C.PACKS_OF()}/${id}.json`, iP = `${C.PACKS_OF()}/${id}.index.json`, beside = typeof this.adapter.rename === "function";
    const pair = [[bP, bTxt], [iP, iTxt]].map(([path, text]) => ({ path, text, ...(beside ? { temporary: `${path}.tmp` } : {}) }));
    await this._publish({ files: pair, right: () => this._assertActor(actor) });
    const bB = await this.adapter.read(bP), iB = await this.adapter.read(iP);
    const body = P.packBody(JSON.parse(bB), bB, `${id}.json`, P.packIndex(JSON.parse(iB), `${id}.index.json`));
    ensure(body.events.length === events.length && body.events.every((e, i) => stable(e) === stable(events[i])), "The written history pack differs from its events; nothing was removed.");
    return { id, events: body.events, files: [bP, iP] };
  }
  async heal() {
    const keys = new Set();
    for (const k of this.records.keys()) {
      const evs = this._groups.get(k) || [], loose = evs.filter(e => this._loose.has(e.id));
      if (!loose.length || loose.length === evs.length) continue;
      const ids = new Set(loose.map(e => e.id));
      if (!loose.some(e => !e.parents.length) || loose.some(e => e.parents.some(p => !ids.has(p)))) keys.add(k);
    }
    for (const t of this._topicMap().values()) if (t.kind !== "hidden") {
      let fresh = false, packedOnly = false;
      for (const k of t.keys) for (const ev of this._groups.get(k) || []) { if (!this._loose.has(ev.id)) packedOnly = true; else if (!this._packed.has(ev.id)) fresh = true; }
      if (fresh && packedOnly) for (const k of t.keys) keys.add(k);
    }
    const written = keys.size ? (await this._publish(await this._looseCopies(this._packedWith(keys)))).length : 0;
    if (written) await this.load();
    return written;
  }
  async repair() {
    const restored = [...this.coldTopicInfo].filter(([, i]) => i.kind === "hidden" && !this.receipts.has(i.id));
    if (!restored.length) return 0;
    const gone = new Set(restored.map(([n]) => n)), keys = new Set();
    for (const [, i] of restored) for (const k of i.records) if (!this.purged.has(k) && !namesOf(this._recT.get(k)).some(n => !gone.has(n))) keys.add(k);
    if (!keys.size) return 0;
    const cold = [...this._coldNames(keys)];
    if (cold.length) try { await this._thawNames(cold); } catch { return 0; }
    const written = (await this._publish(await this._looseCopies(keys))).length;
    if (written) await this.load();
    return written;
  }
  async _dropTorn() {
    const torn = new Map(this._held.files.filter(f => f.kind === "invalid" && !f.key).map(f => [recordName("events", f.path).slice(0, -5), f.path]).filter(([id]) => isUuid(id)));
    let dropped = 0;
    for (const [pack, { index, derived }] of torn.size ? this._packs : []) {
      let events = C.NONE;
      try {
        const text = await this._readFile(`${C.PACKS_OF()}/${pack}.json`, C.MAX_PACK_BYTES + 1, C.PACK_MISSING);
        if ([...torn.keys()].some(id => text.includes(id))) ({ events } = P.packBody(JSON.parse(text), text, `${pack}.json`, derived ? null : index || null));
      } catch {}
      for (const ev of events) {
        const p = torn.get(ev.id);
        if (p !== C.eventPath(ev) || !await this._isTorn(p).catch(() => false)) continue;
        this._assertOpen();
        await this.adapter.remove(p);
        torn.delete(ev.id);
        dropped++;
      }
    }
    return dropped;
  }
  compact({ now = Date.now(), force = false } = {}) {
    return this.serialize(async () => {
      const summary = { packs: [], topics: 0, events: 0, removed: 0, repaired: 0, healed: 0, temporary: 0 };
      try { await this.load(); } catch { return { ...summary, reason: "diagnostics" }; }
      if (this._isIncomplete()) return { ...summary, reason: "diagnostics" };
      const actor = this.actor(), base = this._base();
      if (!validLogin(actor)) return { ...summary, reason: "identity" };
      if (typeof this.adapter.remove !== "function") return { ...summary, reason: "unsupported" };
      const touched = [];
      try {
        for (const [folder, pat] of [[place("staging"), /^(?:event|receipt|flag)-[0-9a-f-]{36}\.json\.tmp$/], [C.PACKS_OF(), P_TMP]]) {
          if (!await this.adapter.exists(folder)) continue;
          for (const p of (await this.adapter.list(folder)).files) {
            if (!pat.test(p.slice(folder.length + 1))) continue;
            const m = mtimeOf(await this._stat(p));
            if (!Number.isFinite(m) || !(now - m > C.DAY)) continue;
            assertPhysicalPath(base, p);
            this._assertOpen();
            await this.adapter.remove(p);
            summary.temporary++;
          }
        }
        summary.healed = await this.heal();
        summary.repaired = await this.repair();
        const dropped = await this._dropTorn();
        summary.temporary += dropped;
        if (dropped) await this.load();
        const plan = this._retirement(now, P.settleTimes(this._stats.active, this.limits.activeEvents), { force });
        if (!plan) return summary.repaired || summary.healed || summary.temporary ? summary : { ...summary, reason: "not-ready" };
        const written = [];
        for (const pack of plan.packs) written.push(await this._writePack(pack, actor));
        for (const pack of written) {
          summary.packs.push(pack.id);
          summary.events += pack.events.length;
          touched.push(...pack.files);
        }
        const files = [...written.flatMap(p => p.files), ...[...plan.holders].flatMap(id => [`${C.PACKS_OF()}/${id}.json`, `${C.PACKS_OF()}/${id}.index.json`])];
        let ignored = false;
        try { ignored = (await this._checkIgnore(files)) === true; } catch {}
        this.passNotes = ignored ? [{ path: `${C.PACKS_OF()}/`, message: C.PACKS_IGNORED() }] : [];
        if (ignored) return { ...summary, reason: "ignored" };
        const ordered = C.retireOrder([...written.flatMap(p => p.events), ...plan.packed]);
        const byEntity = new Map();
        for (const ev of ordered) {
          const k = `${ev.entity}/${ev.entityId}`;
          let chain = byEntity.get(k);
          if (!chain) byEntity.set(k, (chain = []));
          chain.push(ev);
        }
        const retireOne = async ev => {
          const p = this._rootP.get(ev.id) || C.eventPath(ev);
          assertPhysicalPath(base, p);
          let body;
          try { body = await this.adapter.read(p); }
          catch (err) {
            if (!await this.adapter.exists(p)) return;
            throw err;
          }
          ensure(stable(JSON.parse(body)) === stable(ev), DISAGREE);
          this._assertOpen();
          await this.adapter.remove(p);
          touched.push(p);
          summary.removed++;
        };
        await inBatches([...byEntity.values()], C.READ_BATCH, async chain => {
          for (const ev of chain) await retireOne(ev);
        });
        summary.topics = plan.topics;
        return summary;
      } finally {
        if (touched.length || summary.healed || summary.repaired) {
          const fast = touched.length && !summary.healed && !summary.repaired ? { paths: touched, trustListing: true } : null;
          try { await this.load(fast); } catch {}
        }
      }
    });
  }
}

module.exports = { Journal, loginFromEmail, readIdentity };
