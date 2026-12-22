"use strict";

const { assertPhysicalPath, within, statMtimeMs, atomicWriteFile } = require("./vault-paths");

const SCHEMA = 1, INITIAL_READ = "";
const READ_FAILED = "Orbit could not read the saved state on this device; the file is unchanged and Orbit will try again.";
const OTHER_READ_FAILED = "Orbit could not read the saved state from another device; the file is unchanged and Orbit will try again.";
const FILE_CHANGED = "The saved state on this device changed during the save, so Orbit kept the file and will try again.";
const unreadable = (cause, message = READ_FAILED) => Object.assign(new Error(message, { cause }), { code: cause?.code, readingState: true });
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const DEVICE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NAMESPACE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, KEY = /^[A-Za-z0-9._:@#/-]{1,200}$/;
const FILE = /^([a-z][a-z0-9]*(?:-[a-z0-9]+)*)--([0-9a-f-]{36})\.json$/;
const DAY = 864e5, MAX_BYTES = 1048576, FIT_BYTES = 900000, MAX_ENTRIES = 20000, MAX_VALUE = 32768;
const CLOCK_KEY = "@orbit:clock:";
const FUTURE = DAY, REMOTE_CEILING_BUFFER = 60000, DEBOUNCE = 1500, READ_BATCH = 16, STATE_READ_COALESCE_MS = 50;
const RETRY_MS = Object.freeze([5000, 30000, 120000, 300000]);
const LIVE_KEY = Symbol.for("orbit.accountStates.live.v1");
const LIVE = (globalThis[LIVE_KEY] instanceof Set ? globalThis[LIVE_KEY] : (globalThis[LIVE_KEY] = new Set()));
const textEncoder = typeof TextEncoder === "function" ? new TextEncoder() : null;

function utf8Bytes(text) {
  if (typeof text !== "string") return 0;
  if (typeof Buffer !== "undefined" && typeof Buffer.byteLength === "function") return Buffer.byteLength(text, "utf8");
  return textEncoder ? textEncoder.encode(text).length : text.length * 3;
}
const isObj = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const validNamespace = ns => typeof ns === "string" && ns.length > 0 && ns.length <= 32 && NAMESPACE.test(ns);

function validValue(value) {
  if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return true;
  if (typeof value === "string" && value.length <= 4000 && value.length * 6 + 2 <= MAX_VALUE) return true;
  try {
    const text = JSON.stringify(value);
    return typeof text === "string" && utf8Bytes(text) <= MAX_VALUE && JSON.stringify(JSON.parse(text)) === text;
  } catch { return false; }
}

function validateStateFile(value, name = "", { requireLogin = null } = {}) {
  const fail = () => { throw new Error("Invalid state file."); };
  if (!isObj(value) || value.schema !== SCHEMA || !validNamespace(value.namespace) || !DEVICE.test(value.device) || !isObj(value.entries)) fail();
  const hasLogin = Object.prototype.hasOwnProperty.call(value, "login");
  if ((requireLogin === true && !hasLogin) || (requireLogin === false && hasLogin)) fail();
  const expectedKeys = hasLogin ? "device,entries,login,namespace,schema" : "device,entries,namespace,schema";
  if ((hasLogin && !LOGIN.test(value.login || "")) || Object.keys(value).sort().join(",") !== expectedKeys) fail();
  if (name) { const m = FILE.exec(name); if (!m || m[1] !== value.namespace || m[2] !== value.device) fail(); }
  const entries = Object.entries(value.entries);
  if (entries.length > MAX_ENTRIES) fail();
  for (const [k, e] of entries) {
    if (!KEY.test(k) || !Array.isArray(e) || e.length !== 2 || !Number.isSafeInteger(e[1]) || e[1] <= 0 || !validValue(e[0])) fail();
  }
  return value;
}

const newer = (a, b) => !b || a.at > b.at || (a.at === b.at && a.device > b.device);
const sameEntry = (a, b) => Boolean(a && b) && a.at === b.at && (a.value === b.value || (typeof a.value === "object" && JSON.stringify(a.value) === JSON.stringify(b.value)));
function changedKeys(before, after) {
  const keys = new Set();
  for (const [k, e] of after || []) {
    const prev = before?.get(k);
    if (!sameEntry(e, prev) || ((e.skew || prev.skew) && JSON.stringify(e.skew) !== JSON.stringify(prev.skew))) keys.add(k);
  }
  for (const k of before?.keys() || []) if (!after?.has(k)) keys.add(k);
  return keys;
}
const clampAt = (rawAt, nowMs) => Math.max(1, Math.min(Number.isFinite(rawAt) ? Math.trunc(rawAt) : Math.trunc(nowMs), Math.trunc(nowMs) + FUTURE));
const knownStat = stat => Number.isFinite(stat?.size) && Number.isFinite(statMtimeMs(stat)) ? stat : null;
const present = (adapter, path, stat) => stat?.size > 0 || adapter.exists(path);
function sameStat(a, b) {
  if (!a || !b || a.size !== b.size) return false;
  const ma = statMtimeMs(a), mb = statMtimeMs(b);
  return Number.isFinite(ma) && ma === mb;
}

function clockMarks(key, entry) {
  return Object.entries(entry.skew || {}).map(([device, at]) => [[key, device, at], entry.at]);
}
const slots = ([, entry]) => 1 + (entry.skew ? Object.keys(entry.skew).length : 0);
const countSlots = list => list.reduce((total, pair) => total + slots(pair), 0);

class ReplicatedState {
  constructor(app, options = {}) {
    const { storeRetry } = require("./store-retry");
    const {
      login = "", actor = "", namespace = "", device = "", folder = null, folderOf = null, statePathOf = null,
      onChange = () => {}, onError = () => {}, onReadRecovery = () => {}, retentionDays = 180, keep = [], forever = [],
      clock = () => Date.now(), debounce = DEBOUNCE,
    } = options || {};
    const accountLogin = String(login || actor || "").trim();
    if (accountLogin && !LOGIN.test(accountLogin)) throw new Error("Account state needs a valid login.");
    if (!validNamespace(namespace)) throw new Error("State needs a valid namespace.");
    if (!DEVICE.test(device || "")) throw new Error("State needs this device's ID.");
    if (typeof folder !== "function" && typeof folderOf !== "function") throw new Error("State requires a folder or folderOf resolver.");
    const days = isObj(retentionDays) ? retentionDays : { default: retentionDays };
    const foreverList = Array.isArray(forever) ? forever.filter(p => typeof p === "string" && p) : [];
    Object.assign(this, {
      app, login: accountLogin, namespace, device, onChange, onError, onReadRecovery, clock, debounce,
      unread: new Map(), readRetry: storeRetry(() => this.retryReads()),
      folderResolver: typeof folderOf === "function" ? () => folderOf(accountLogin) : folder,
      pathResolver: typeof statePathOf === "function" ? () => statePathOf(accountLogin, namespace, device) : () => `${this.folderResolver()}/${this.fileName}`,
      retention: Math.max(1, Number(days.default) || 180) * DAY,
      prefixes: Object.entries(isObj(days.prefixes) ? days.prefixes : {}).filter(([p, v]) => p && Number(v) > 0)
        .map(([p, v]) => [p, Math.max(1, Number(v)) * DAY]).sort((a, b) => b[0].length - a[0].length),
      forever: foreverList, keep: [...(Array.isArray(keep) ? keep.filter(p => typeof p === "string" && p) : []), ...foreverList],
      lastError: null, trimmed: false, readOnly: false, failures: 0, retrying: false, foldedAt: 0, nextFold: Infinity, ownText: null, ownStat: null,
      own: new Map(), others: new Map(), merged: new Map(), generations: new Map(), loading: null, timer: null, readTimer: null,
      queuedReads: new Set(), fileDevices: new Map(), readyFolder: "", writing: null, dirty: false, disposed: false, refs: [],
    });
    const other = [...LIVE].find(s => s.app === app && s.login === this.login && s.fileName === this.fileName);
    this.file = other?.file || { tail: Promise.resolve() };
    this.ownPath = "";
    this.offQuit = require("../runtime/quit").onQuit(app, () => this.dirty ? this.flush() : this.writing);
    LIVE.add(this);
  }
  get folder() { return this.folderResolver(); }
  get fileName() { return `${this.namespace}--${this.device}.json`; }
  get path() { return this.pathResolver(); }
  get writable() { return !this.disposed && !this.readOnly; }
  inFolder(p) { return within(p, this.folder); }
  nameOf(p) {
    if (!this.inFolder(p)) return "";
    const file = p.slice(this.folder.length + 1);
    if (file.includes("/")) return "";
    const m = FILE.exec(file);
    return m && m[1] === this.namespace ? file : "";
  }
  retentionFor(key) { for (const [p, d] of this.prefixes) if (key.startsWith(p)) return d; return this.retention; }
  isForeverKey(key) { return this.forever.some(p => key.startsWith(p)); }
  isImmortal(key, entry) { return Boolean(entry) && entry.value !== null && this.isForeverKey(key); }
  keepEntry(key, entry, cutoff = this.clock()) { return Boolean(entry) && (this.isImmortal(key, entry) || entry.at >= cutoff - this.retentionFor(key)); }
  isKeepPrefix(key) { return this.keep.some(p => key.startsWith(p)); }

  async reload() {
    if (this.disposed) return;
    for (const name of this.generations.keys()) this.generations.set(name, this.generations.get(name) + 1);
    for (const [path, error] of this.unread) if (path !== INITIAL_READ) {
      this.unread.delete(path);
      if (this.lastError === error) this.lastError = null;
    }
    this.readRetry.reset();
    const before = new Map(this.merged);
    this.others.clear();
    this.removed(this.path);
    this.loading = null;
    await this.retryLoad();
    if (this.disposed) return;
    const changed = new Set();
    for (const [k, e] of this.merged) if (!sameEntry(e, before.get(k)) || e.device !== before.get(k)?.device) changed.add(k);
    for (const k of before.keys()) if (!this.merged.has(k)) changed.add(k);
    if (changed.size) this.onChange(changed);
  }
  async load() {
    if (!this.loading && !this.disposed && this.unread.has(INITIAL_READ)) throw this.unread.get(INITIAL_READ);
    return this.retryLoad();
  }
  async retryLoad() {
    if (this.disposed) return this;
    if (!this.loading) {
      const loading = (async () => {
        this.watch();
        const adapter = this.app?.vault?.adapter, folder = this.folder;
        if (!adapter) { this.fold(); return this; }
        const path = this.path;
        await this.read(path, { report: false });
        if (this.disposed || (!await adapter.exists(folder) && !await adapter.stat?.(folder))) { this.fold(); return this; }
        const files = ((await adapter.list(folder)).files || []).filter(f => f !== path && this.nameOf(f));
        for (let i = 0; i < files.length; i += READ_BATCH) {
          await Promise.all(files.slice(i, i + READ_BATCH).map(f => this.read(f, { report: false })));
          if (this.disposed) return this;
        }
        this.fold();
        return this;
      })().then(() => {
        if (this.loading !== loading) return this.load();
        this.readCompleted(INITIAL_READ);
        return this;
      }, error => {
        if (this.disposed) throw unreadable(error);
        if (this.loading !== loading) return this.load();
        this.loading = null;
        throw this.readFailed(INITIAL_READ, error);
      });
      this.loading = loading;
    }
    return this.loading;
  }
  readFailed(path, cause) {
    const error = this.unread.get(path);
    this.readRetry.schedule();
    if (error) return error;
    const failed = unreadable(cause, path && path !== this.path ? OTHER_READ_FAILED : READ_FAILED);
    this.unread.set(path, failed);
    this.fail(failed);
    return failed;
  }
  readCompleted(path) {
    const error = this.unread.get(path);
    if (!error || this.disposed) return;
    this.unread.delete(path);
    if (this.lastError === error) this.lastError = this.unread.values().next().value || null;
    if (!this.unread.size) this.readRetry.reset();
    if (!this.unread.has(INITIAL_READ)) try { this.onReadRecovery(); } catch {}
  }
  async retryReads() {
    if (this.disposed) return;
    if (this.unread.has(INITIAL_READ)) {
      try { await this.retryLoad(); } catch {}
    } else {
      const paths = [...this.unread.keys()];
      for (let i = 0; i < paths.length; i += READ_BATCH) {
        await Promise.all(paths.slice(i, i + READ_BATCH).map(path => this.read(path)));
      }
    }
    if (!this.disposed && this.unread.size) this.readRetry.schedule();
  }
  watch() {
    if (this.refs.length || !this.app?.vault?.on) return;
    const v = this.app.vault, hit = p => { if (this.nameOf(p)) this.queueRead(p); };
    this.refs.push(
      v.on("create", f => hit(f?.path)), v.on("modify", f => hit(f?.path)),
      v.on("delete", f => { if (this.nameOf(f?.path)) this.removed(f.path); }),
      v.on("rename", (f, old) => { if (this.nameOf(old)) this.removed(old); hit(f?.path); }),
      v.on("raw", p => hit(p)),
    );
  }
  queueRead(p) {
    if (this.disposed || this.unread.has(p) || (p === this.path && this.unread.has(INITIAL_READ))) return;
    this.queuedReads.add(p);
    if (this.readTimer) return;
    this.readTimer = setTimeout(() => {
      this.readTimer = null;
      const list = [...this.queuedReads];
      this.queuedReads.clear();
      for (const q of list) void this.read(q, { report: true });
    }, STATE_READ_COALESCE_MS);
    this.readTimer?.unref?.();
  }
  withFile(work) {
    const result = this.file.tail.then(work);
    this.file.tail = result.catch(() => {});
    return result;
  }
  async read(p, { report = true } = {}) {
    const name = this.nameOf(p);
    if (!name || this.disposed || !this.app?.vault?.adapter) return;
    const owed = this.unread.get(p), load = () => this.readFile(p, name, report);
    try {
      if (name === this.fileName) await this.withFile(load);
      else await load();
      if (owed && this.unread.get(p) === owed) this.readCompleted(p);
    } catch (error) {
      if (name === this.fileName && !report) throw error;
      if (!this.disposed && this.nameOf(p)) this.readFailed(p, error);
    }
  }
  async readFile(p, name, report) {
    if (this.disposed) return;
    const adapter = this.app.vault.adapter, isOwn = name === this.fileName;
    const gen = (this.generations.get(name) || 0) + 1;
    this.generations.set(name, gen);
    const stale = () => {
      if (this.disposed) return true;
      const changed = this.generations.get(name) !== gen;
      if (isOwn && (changed || this.path !== p)) throw new Error(FILE_CHANGED);
      return changed;
    };
    const missing = () => { if (!stale()) this.removed(p); };
    assertPhysicalPath(adapter.getBasePath?.(), p);
    let stat, text;
    try {
      stat = await adapter.stat?.(p);
      if (stale() || (isOwn && this.ownPath === p && sameStat(stat, this.ownStat))) return;
      if (!await present(adapter, p, stat)) return missing();
      if (stale()) return;
      if (stat && stat.size > MAX_BYTES) { if (isOwn) this.enterReadOnly("State file exceeds the 1 MiB limit and is now read-only."); return; }
      text = await adapter.read(p);
    } catch (error) {
      if (error?.code === "ENOENT") return missing();
      if (stale()) return;
      if (isOwn) this.ownStat = null;
      throw error;
    }
    if (stale()) return;
    if (typeof text !== "string") throw new Error(READ_FAILED);
    if (utf8Bytes(text) > MAX_BYTES) { if (isOwn) this.enterReadOnly("State file exceeds the 1 MiB UTF-8 byte limit and is now read-only."); return; }
    if (isOwn) {
      this.readOnly = false;
      this.ownPath = p;
      this.ownStat = knownStat(stat);
      if (text === this.ownText) return;
      this.ownText = text;
    }
    let parsed;
    try { parsed = validateStateFile(JSON.parse(text), name, { requireLogin: Boolean(this.login) }); }
    catch { return; }
    if (this.login && parsed.login !== this.login) return;
    const entries = new Map(), nowMs = this.clock(), marks = [];
    for (const [k, [value, at]] of Object.entries(parsed.entries)) {
      if (/^@orbit:clock:\d+$/.test(k) && Array.isArray(value) && value.length === 3 && typeof value[0] === "string" && typeof value[1] === "string" && DEVICE.test(value[1]) && Number.isSafeInteger(value[2])) {
        marks.push([value, at]);
        continue;
      }
      const item = { value, at };
      if (this.keepEntry(k, item, nowMs)) entries.set(k, item);
    }
    for (const [[key, device, stamp], at] of marks) {
      const item = entries.get(key);
      if (item?.at === at && stamp >= at) (item.skew ||= {})[device] = stamp;
    }
    if (isOwn) {
      const fromOwn = [];
      for (const [k, e] of entries) {
        const cur = this.own.get(k);
        if (!cur || e.skew?.[this.device] === cur.at || (e.at > cur.at && cur.skew?.[this.device] !== e.at)) {
          this.own.set(k, e);
          fromOwn.push(k);
        }
      }
      if (fromOwn.length) { const ch = this.applyFold(fromOwn); if (report && ch.size) this.onChange(ch); }
      return;
    }
    const prev = this.others.get(name);
    this.others.set(name, entries);
    const ch = this.applyFold(changedKeys(prev, entries));
    if (report && ch.size) this.onChange(ch);
  }
  removed(p) {
    const name = this.nameOf(p);
    if (!name) return;
    this.readCompleted(p);
    this.generations.set(name, (this.generations.get(name) || 0) + 1);
    if (name === this.fileName) { this.ownText = this.ownStat = null; this.readOnly = false; this.readyFolder = ""; return; }
    const prev = this.others.get(name);
    if (!prev) return;
    this.others.delete(name);
    const ch = this.applyFold(prev.keys());
    if (ch.size) this.onChange(ch);
  }
  fold(time = this.clock()) {
    this.merged.clear();
    this.foldedAt = time;
    this.nextFold = time + DAY;
    const keys = new Set(this.own.keys());
    for (const m of this.others.values()) for (const k of m.keys()) keys.add(k);
    this.applyFold(keys, time);
  }
  applyFold(keys, time = this.clock()) {
    this.foldedAt = Math.max(this.foldedAt, time);
    const changed = new Set();
    for (const k of keys) {
      const own = this.own.get(k);
      const live = e => {
        if (e?.at > time + FUTURE) {
          this.nextFold = Math.min(this.nextFold, e.at - FUTURE);
          return false;
        }
        return this.keepEntry(k, e, time);
      };
      let masked = null;
      const mask = e => {
        if (e?.skew && live(e)) for (const [device, stamp] of Object.entries(e.skew)) (masked ||= new Set()).add(`${device}:${stamp}`);
      };
      mask(own);
      for (const m of this.others.values()) mask(m.get(k));
      let winner = live(own) && !masked?.has(`${this.device}:${own.at}`) ? { value: own.value, at: own.at, device: this.device } : null;
      for (const [name, m] of this.others) {
        const e = m.get(k);
        if (!live(e)) continue;
        let dev = this.fileDevices.get(name);
        if (dev === undefined) this.fileDevices.set(name, (dev = FILE.exec(name)[2]));
        if (masked?.has(`${dev}:${e.at}`)) continue;
        const cand = { value: e.value, at: Math.min(e.at, time + FUTURE - REMOTE_CEILING_BUFFER), device: dev };
        if (newer(cand, winner)) winner = cand;
      }
      const prev = this.merged.get(k);
      if (winner) this.merged.set(k, winner); else this.merged.delete(k);
      if (!sameEntry(winner, prev) || winner?.device !== prev?.device) changed.add(k);
    }
    return changed;
  }
  trimMerged(time = this.clock()) {
    if (time < this.foldedAt || time >= this.nextFold) this.fold(time);
  }
  _live(k) { this.trimMerged(); const e = this.merged.get(k); return e && this.keepEntry(k, e, this.clock()) && e.value !== null ? e : null; }
  get(k) { return this._live(k)?.value; }
  has(k) { return this.get(k) !== undefined; }
  stamp(k) { return this._live(k)?.at || 0; }
  entries(prefix = "") {
    this.trimMerged();
    const time = this.clock(), out = new Map();
    for (const [k, e] of this.merged) if ((!prefix || k.startsWith(prefix)) && this.keepEntry(k, e, time) && e.value !== null) out.set(k, e.value);
    return out;
  }
  set(k, v, at) { return this.setMany([[k, v]], at); }
  delete(k, at) { return this.set(k, null, at); }
  touch(k, at) { const v = this.get(k); return v === undefined ? this : this.set(k, v, at); }
  setMany(values, at) {
    if (this.disposed) return this;
    if (this.readOnly) { const err = new Error("State file is read-only because the persisted file exceeds 1 MiB."); this.fail(err); throw err; }
    const items = values instanceof Map ? [...values] : Array.isArray(values) ? values : Object.entries(values || {});
    if (!items.length) return this;
    const explicit = at !== undefined && at !== null, nowMs = this.clock(), time = clampAt(explicit ? at : nowMs, nowMs);
    for (const [k, v] of items) {
      if (typeof k !== "string" || !KEY.test(k)) throw new Error("Invalid state key.");
      if (!validValue(v)) throw new Error("Invalid state value.");
    }
    this.trimMerged(nowMs);
    const keys = [];
    for (const [k, v] of items) {
      const current = this.merged.get(k), cur = this.own.get(k);
      if (explicit && (current?.at > time || cur?.at > nowMs + FUTURE)) continue;
      const prior = cur?.at <= nowMs + FUTURE ? cur.at : 0;
      const next = { value: v, at: Math.min(Math.max(time, prior + 1, !explicit && current ? current.at + 1 : 0), nowMs + FUTURE) };
      if (cur?.skew) for (const [device, stamp] of Object.entries(cur.skew)) {
        if (stamp > next.at || (stamp === next.at && device !== this.device)) (next.skew ||= {})[device] = stamp;
      }
      if (cur?.at > next.at) (next.skew ||= {})[this.device] = cur.at;
      if (!explicit) for (const [name, entries] of this.others) {
        const peer = entries.get(k);
        if (peer?.at >= next.at) (next.skew ||= {})[FILE.exec(name)[2]] = peer.at;
      }
      const unchanged = current && (current.at >= time || next.at - current.at < (this.refreshAfter || 0)) && sameEntry(current, { value: v, at: current.at });
      if (unchanged && (!next.skew || Object.entries(next.skew).every(([device, stamp]) => cur?.skew?.[device] === stamp))) continue;
      this.own.set(k, next);
      keys.push(k);
    }
    if (!keys.length) return this;
    this.applyFold(keys, nowMs);
    this.dirty = true;
    this.failures = 0;
    this.retrying = false;
    this.schedule(this.debounce);
    return this;
  }
  enterReadOnly(message) {
    this.readOnly = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.dirty = this.retrying = false;
    if (message) this.fail(new Error(message));
  }
  schedule(delay) {
    if (this.disposed || this.readOnly || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; void this.flush().catch(() => {}); }, delay);
    this.timer?.unref?.();
  }
  async flush() {
    if (this.disposed) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.readOnly) { this.dirty = this.retrying = false; await this.writing; return; }
    if (!this.dirty) return this.writing;
    this.dirty = false;
    let failed, hasError = false;
    const queued = this.withFile(() => this.write()).catch(error => {
      failed = error;
      hasError = true;
      this.fail(error);
      if (this.readOnly) { this.dirty = this.retrying = false; }
      else { this.dirty = this.retrying = true; this.schedule(RETRY_MS[Math.min(this.failures++, RETRY_MS.length - 1)]); }
    });
    this.writing = queued;
    try { await queued; } finally { if (this.writing === queued) this.writing = null; }
    if (hasError) throw failed;
  }
  fail(error) { this.lastError = error instanceof Error ? error : new Error(String(error)); try { this.onError(this.lastError); } catch {} }
  pruneOwn(time = this.clock()) {
    this.trimmed = false;
    let entries = [...this.own].filter(([k, e]) => this.keepEntry(k, e, time));
    this.own = new Map(entries);
    const split = list => [
      list.filter(([k, e]) => this.isImmortal(k, e)),
      list.filter(([k, e]) => !this.isImmortal(k, e)).sort((a, b) => (this.isKeepPrefix(a[0]) - this.isKeepPrefix(b[0])) || a[1].at - b[1].at),
    ];
    if (countSlots(entries) > MAX_ENTRIES) {
      const [kept, cands] = split(entries);
      let remaining = MAX_ENTRIES - countSlots(kept);
      if (remaining < 0) { this.readOnly = true; throw new Error("Immortal state entries alone exceed the maximum entry limit."); }
      entries = kept;
      for (const pair of cands.reverse()) if (slots(pair) <= remaining) { entries.push(pair); remaining -= slots(pair); }
      this.own = new Map(entries);
      this.trimmed = true;
    }
    const encode = list => {
      const payload = { schema: SCHEMA, ...(this.login ? { login: this.login } : {}), namespace: this.namespace, device: this.device, entries: {} };
      let index = 0;
      for (const [k, e] of [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
        payload.entries[k] = [e.value, e.at];
        if (e.skew) for (const mark of clockMarks(k, e)) {
          while (this.own.has(CLOCK_KEY + index)) index++;
          payload.entries[CLOCK_KEY + index++] = mark;
        }
      }
      return `${JSON.stringify(payload)}\n`;
    };
    let text = encode(entries);
    if (utf8Bytes(text) > FIT_BYTES) {
      const [kept, cands] = split(entries);
      let used = utf8Bytes(encode(kept));
      if (used > MAX_BYTES) { this.readOnly = true; throw new Error("Immortal state entries alone exceed the 1 MiB file limit."); }
      const selected = [...kept], sizes = [];
      for (let i = cands.length - 1; i >= 0; i--) {
        const pair = cands[i], marks = pair[1].skew ? clockMarks(...pair) : [];
        const est = utf8Bytes(JSON.stringify(pair[0])) + utf8Bytes(JSON.stringify([pair[1].value, pair[1].at])) + 3
          + marks.reduce((n, mark) => n + utf8Bytes(JSON.stringify([CLOCK_KEY + MAX_ENTRIES, mark])), 0);
        if (used + est <= FIT_BYTES) { used += est; selected.push(pair); sizes.push(est); }
        else this.trimmed = true;
      }
      text = encode(selected);
      let over = utf8Bytes(text) - FIT_BYTES;
      while (over > 0 && selected.length > kept.length) {
        selected.pop();
        over -= sizes.pop() || 16;
        this.trimmed = true;
        if (over <= 0) { text = encode(selected); over = utf8Bytes(text) - FIT_BYTES; }
      }
      if (over > 0) text = encode(selected);
      this.own = new Map(selected);
    }
    if (utf8Bytes(text) > MAX_BYTES) { this.readOnly = true; throw new Error("Serialized state file exceeds the 1 MiB limit."); }
    if (this.trimmed) this.fail(new Error("State file exceeded its size budget; old entries were trimmed."));
    return text;
  }
  async write() {
    const adapter = this.app?.vault?.adapter, p = this.path;
    if (!adapter) return;
    try { await this.readFile(p, this.fileName, false); }
    catch (error) { throw unreadable(error); }
    if (this.readOnly) throw new Error("State file is read-only because the persisted file exceeds 1 MiB.");
    const text = this.pruneOwn();
    if (text === this.ownText) return;
    const gen = this.generations.get(this.fileName);
    const current = async () => {
      const same = this.ownText === null ? !await present(adapter, p, await adapter.stat?.(p))
        : this.ownStat ? sameStat(await adapter.stat(p), this.ownStat) : await adapter.read(p) === this.ownText;
      return same && p === this.path && gen === this.generations.get(this.fileName);
    };
    try {
      if (adapter.getBasePath?.()) {
        if (await atomicWriteFile(adapter, p, text, { current }) === false) throw new Error(FILE_CHANGED);
      } else {
        await this.ensureFolder(adapter, p);
        if (!await current()) throw new Error(FILE_CHANGED);
        await adapter.write(p, text);
      }
    } catch (error) { this.ownStat = null; this.readyFolder = ""; throw error; }
    this.ownPath = p;
    this.ownText = text;
    for (const other of LIVE) if (other.file === this.file) other.ownStat = null;
    try {
      const stat = await adapter.stat?.(p);
      if (stat?.size === utf8Bytes(text)) this.ownStat = knownStat(stat);
    } catch {}
    if (!this.trimmed && !this.readOnly) this.lastError = [...this.unread].find(([path]) => path && path !== p)?.[1] || null;
    this.failures = 0;
    this.retrying = false;
  }
  async ensureFolder(adapter, p) {
    const folder = p.slice(0, Math.max(0, p.lastIndexOf("/")));
    if (!folder || this.readyFolder === folder) return;
    const parts = folder.split("/");
    for (let i = 1; i <= parts.length; i++) { const cur = parts.slice(0, i).join("/"); if (!(await adapter.exists(cur))) await adapter.mkdir(cur); }
    this.readyFolder = folder;
  }
  async dispose() {
    if (this.disposed) return;
    try { if (this.dirty && !this.readOnly) await this.flush(); else await this.writing; } catch {}
    this.disposed = true;
    this.offQuit();
    LIVE.delete(this);
    clearTimeout(this.timer);
    clearTimeout(this.readTimer);
    this.readRetry.reset();
    this.unread.clear();
    this.timer = this.readTimer = null;
    this.queuedReads.clear();
    for (const ref of this.refs) try { this.app.vault.offref(ref); } catch {}
    this.refs = [];
    this.others.clear();
    this.merged.clear();
  }
}

const reloadLiveStates = (predicate = null) => Promise.all([...LIVE].filter(s => !predicate || predicate(s)).map(s => s.reload().catch(() => {})));

module.exports = {
  ReplicatedState, reloadLiveStates, validateStateFile, utf8Bytes,
  SCHEMA, MAX_BYTES, MAX_ENTRIES, FUTURE, STATE_READ_COALESCE_MS, DEVICE, LOGIN, NAMESPACE,
};
