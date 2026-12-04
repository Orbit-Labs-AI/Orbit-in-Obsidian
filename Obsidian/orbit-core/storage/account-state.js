"use strict";

const { assertPhysicalPath, within } = require("./vault-paths");
let _uStore = null;
const statMtimeMs = info => (_uStore ||= require("./unified-store")).statMtimeMs(info);

const SCHEMA = 1;
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const DEVICE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NAMESPACE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const KEY = /^[A-Za-z0-9._:@#/-]{1,200}$/;
const FILE = /^([a-z][a-z0-9]*(?:-[a-z0-9]+)*)--([0-9a-f-]{36})\.json$/;

const DAY = 864e5, MAX_BYTES = 1048576, FIT_BYTES = 900000, MAX_ENTRIES = 20000, MAX_VALUE = 32768;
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
  if (hasLogin) {
    if (!LOGIN.test(value.login || "") || Object.keys(value).sort().join(",") !== "device,entries,login,namespace,schema") fail();
  } else if (Object.keys(value).sort().join(",") !== "device,entries,namespace,schema") fail();
  if (name) {
    const m = FILE.exec(name);
    if (!m || m[1] !== value.namespace || m[2] !== value.device) fail();
  }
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
  for (const [k, e] of after || []) if (!sameEntry(e, before?.get(k))) keys.add(k);
  for (const k of before?.keys() || []) if (!after?.has(k)) keys.add(k);
  return keys;
}

const clampAt = (rawAt, nowMs) => Math.max(1, Math.min(Number.isFinite(rawAt) ? Math.trunc(rawAt) : Math.trunc(nowMs), Math.trunc(nowMs) + FUTURE));

function sameStat(a, b) {
  if (!a || !b || a.size !== b.size) return false;
  const ma = statMtimeMs(a), mb = statMtimeMs(b);
  return Number.isFinite(ma) && ma === mb;
}

class ReplicatedState {
  constructor(app, options = {}) {
    const {
      login = "", actor = "", namespace = "", device = "", folder = null, folderOf = null, statePathOf = null,
      onChange = () => {}, onError = () => {}, retentionDays = 180, keep = [], forever = [],
      clock = () => Date.now(), debounce = DEBOUNCE,
    } = options || {};
    const accountLogin = String(login || actor || "").trim();
    if (accountLogin && !LOGIN.test(accountLogin)) throw new Error("Account state needs a valid login.");
    if (!validNamespace(namespace)) throw new Error("State needs a valid namespace.");
    if (!DEVICE.test(device || "")) throw new Error("State needs this device's ID.");
    if (typeof folder !== "function" && typeof folderOf !== "function") throw new Error("State requires a folder or folderOf resolver.");

    this.app = app; this.login = accountLogin; this.namespace = namespace; this.device = device;
    this.folderResolver = typeof folderOf === "function" ? () => folderOf(accountLogin) : folder;
    this.pathResolver = typeof statePathOf === "function" ? () => statePathOf(accountLogin, namespace, device) : () => `${this.folderResolver()}/${this.fileName}`;
    this.onChange = onChange; this.onError = onError; this.clock = clock; this.debounce = debounce;
    const days = isObj(retentionDays) ? retentionDays : { default: retentionDays };
    this.retention = Math.max(1, Number(days.default) || 180) * DAY;
    this.prefixes = Object.entries(isObj(days.prefixes) ? days.prefixes : {})
      .filter(([p, v]) => p && Number(v) > 0).map(([p, v]) => [p, Math.max(1, Number(v)) * DAY]).sort((a, b) => b[0].length - a[0].length);
    this.forever = Array.isArray(forever) ? forever.filter(p => typeof p === "string" && p) : [];
    this.keep = [...(Array.isArray(keep) ? keep.filter(p => typeof p === "string" && p) : []), ...this.forever];
    this.lastError = null; this.trimmed = false; this.readOnly = false; this.failures = 0; this.retrying = false;
    this.foldedAt = 0; this.ownText = null; this.ownStat = null;
    this.own = new Map(); this.others = new Map(); this.merged = new Map(); this.generations = new Map();
    this.loading = null; this.timer = null; this.readTimer = null; this.queuedReads = new Set();
    this.fileDevices = new Map(); this.readyFolder = ""; this.writing = Promise.resolve();
    this.dirty = false; this.disposed = false; this.refs = [];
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
    for (const name of this.others.keys()) this.generations.set(name, (this.generations.get(name) || 0) + 1);
    const before = new Map(this.merged);
    this.others.clear(); this.loading = null;
    await this.load();
    if (this.disposed) return;
    const changed = new Set();
    for (const [k, e] of this.merged) if (!sameEntry(e, before.get(k)) || e.device !== before.get(k)?.device) changed.add(k);
    for (const k of before.keys()) if (!this.merged.has(k)) changed.add(k);
    if (changed.size) this.onChange(changed);
  }

  async load() {
    if (this.disposed) return this;
    if (!this.loading) {
      this.loading = (async () => {
        this.watch();
        const adapter = this.app?.vault?.adapter, folder = this.folder;
        if (!adapter || !(await adapter.exists(folder))) { this.fold(); return this; }
        const files = ((await adapter.list(folder)).files || []).filter(f => this.nameOf(f));
        for (let i = 0; i < files.length; i += READ_BATCH) {
          await Promise.all(files.slice(i, i + READ_BATCH).map(f => this.read(f, { report: false })));
          if (this.disposed) return this;
        }
        this.fold();
        return this;
      })().catch(error => { this.loading = null; throw error; });
    }
    return this.loading;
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
    if (this.disposed) return;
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

  async read(p, { report = true } = {}) {
    if (this.disposed) return;
    const name = this.nameOf(p), adapter = this.app?.vault?.adapter;
    if (!name || !adapter) return;
    const gen = (this.generations.get(name) || 0) + 1;
    this.generations.set(name, gen);
    const stale = () => this.disposed || this.generations.get(name) !== gen;
    const isOwn = name === this.fileName;
    try {
      assertPhysicalPath(adapter.getBasePath?.(), p);
      if (!(await adapter.exists(p))) { if (!stale()) { if (isOwn) this.readOnly = false; this.removed(p); } return; }
      const stat = typeof adapter.stat === "function" ? await adapter.stat(p) : null;
      if (stale()) return;
      if (isOwn && sameStat(stat, this.ownStat)) return;
      if (stat && stat.size > MAX_BYTES) { if (isOwn) this.enterReadOnly("State file exceeds the 1 MiB limit and is now read-only."); return; }
      const text = await adapter.read(p);
      if (stale() || (isOwn && text === this.ownText)) return;
      if (utf8Bytes(text) > MAX_BYTES) { if (isOwn) this.enterReadOnly("State file exceeds the 1 MiB UTF-8 byte limit and is now read-only."); return; }
      const parsed = validateStateFile(JSON.parse(text), name, { requireLogin: Boolean(this.login) });
      if (this.login && parsed.login !== this.login) return;
      const entries = new Map(), nowMs = this.clock(), ceiling = nowMs + (isOwn ? FUTURE : FUTURE - REMOTE_CEILING_BUFFER);
      for (const [k, e] of Object.entries(parsed.entries)) {
        const item = { value: e[0], at: Math.min(e[1], ceiling) };
        if (this.keepEntry(k, item, nowMs)) entries.set(k, item);
      }
      if (isOwn) {
        this.ownText = text; this.ownStat = stat || null; this.readOnly = false;
        const fromOwn = [];
        for (const [k, e] of entries) { const cur = this.own.get(k); if (!cur || e.at > cur.at) { this.own.set(k, e); fromOwn.push(k); } }
        if (fromOwn.length) { const ch = this.applyFold(fromOwn); if (report && ch.size) this.onChange(ch); }
        return;
      }
      const prev = this.others.get(name);
      this.others.set(name, entries);
      const ch = this.applyFold(changedKeys(prev, entries));
      if (report && ch.size) this.onChange(ch);
    } catch (error) { if (isOwn && report) this.fail(error); }
  }

  removed(p) {
    const name = this.nameOf(p);
    if (!name) return;
    this.generations.set(name, (this.generations.get(name) || 0) + 1);
    if (name === this.fileName) { this.ownText = null; this.ownStat = null; this.readOnly = false; this.readyFolder = ""; return; }
    const prev = this.others.get(name);
    if (!prev) return;
    this.others.delete(name);
    const ch = this.applyFold(prev.keys());
    if (ch.size) this.onChange(ch);
  }

  fold(time = this.clock()) {
    this.merged.clear(); this.foldedAt = time;
    const keys = new Set(this.own.keys());
    for (const m of this.others.values()) for (const k of m.keys()) keys.add(k);
    this.applyFold(keys, time);
  }

  applyFold(keys, time = this.clock()) {
    const changed = new Set();
    for (const k of keys) {
      const own = this.own.get(k);
      let winner = own && this.keepEntry(k, own, time) ? { value: own.value, at: own.at, device: this.device } : null;
      for (const [name, m] of this.others) {
        const e = m.get(k);
        if (!e || !this.keepEntry(k, e, time)) continue;
        let dev = this.fileDevices.get(name);
        if (dev === undefined) this.fileDevices.set(name, (dev = FILE.exec(name)[2]));
        const cand = { value: e.value, at: e.at, device: dev };
        if (newer(cand, winner)) winner = cand;
      }
      const prev = this.merged.get(k);
      if (winner) this.merged.set(k, winner); else this.merged.delete(k);
      if (!sameEntry(winner, prev) || winner?.device !== prev?.device) changed.add(k);
    }
    return changed;
  }

  trimMerged() {
    const time = this.clock();
    if (time - this.foldedAt < DAY) return;
    this.foldedAt = time;
    for (const [k, e] of this.merged) if (!this.keepEntry(k, e, time)) this.merged.delete(k);
  }

  get(k) { this.trimMerged(); const e = this.merged.get(k); return e && this.keepEntry(k, e, this.clock()) && e.value !== null ? e.value : undefined; }
  has(k) { return this.get(k) !== undefined; }
  stamp(k) { this.trimMerged(); const e = this.merged.get(k); return e && this.keepEntry(k, e, this.clock()) && e.value !== null ? e.at : 0; }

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
    const keys = [];
    for (const [k, v] of items) {
      const cur = this.own.get(k), curM = explicit ? null : this.merged.get(k);
      if (cur && cur.at >= time && (!curM || cur.at >= curM.at) && sameEntry(cur, { value: v, at: cur.at })) continue;
      this.own.set(k, { value: v, at: Math.min(Math.max(time, cur ? cur.at + 1 : 0, curM ? curM.at + 1 : 0), nowMs + FUTURE) });
      keys.push(k);
    }
    if (!keys.length) return this;
    this.applyFold(keys); this.dirty = true; this.failures = 0; this.retrying = false;
    this.schedule(this.debounce);
    return this;
  }

  enterReadOnly(message) {
    this.readOnly = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.dirty = false; this.retrying = false;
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
    if (this.readOnly) { this.dirty = false; this.retrying = false; await this.writing; return; }
    if (!this.dirty) return this.writing;
    this.dirty = false;
    let failed, hasError = false;
    const queued = this.writing.then(() => this.write()).catch(error => {
      failed = error; hasError = true; this.fail(error);
      if (this.readOnly) { this.dirty = false; this.retrying = false; }
      else { this.dirty = true; this.retrying = true; this.schedule(RETRY_MS[Math.min(this.failures++, RETRY_MS.length - 1)]); }
    });
    this.writing = queued;
    await queued;
    if (hasError) throw failed;
  }

  fail(error) { this.lastError = error instanceof Error ? error : new Error(String(error)); try { this.onError(this.lastError); } catch {} }

  pruneOwn(time = this.clock()) {
    this.trimmed = false;
    let entries = [...this.own].filter(([k, e]) => this.keepEntry(k, e, time));
    this.own = new Map(entries);
    if (entries.length > MAX_ENTRIES) {
      const kept = entries.filter(([k, e]) => this.isImmortal(k, e));
      if (kept.length > MAX_ENTRIES) { this.readOnly = true; throw new Error("Immortal state entries alone exceed the maximum entry limit."); }
      const cands = entries.filter(([k, e]) => !this.isImmortal(k, e)).sort((a, b) => (this.isKeepPrefix(a[0]) - this.isKeepPrefix(b[0])) || a[1].at - b[1].at);
      entries = [...kept, ...cands.slice(Math.max(0, cands.length - (MAX_ENTRIES - kept.length)))];
      this.own = new Map(entries); this.trimmed = true;
    }
    const encode = list => {
      const payload = { schema: SCHEMA };
      if (this.login) payload.login = this.login;
      payload.namespace = this.namespace; payload.device = this.device; payload.entries = {};
      for (const [k, e] of [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) payload.entries[k] = [e.value, e.at];
      return `${JSON.stringify(payload)}\n`;
    };
    let text = encode(entries);
    if (utf8Bytes(text) > FIT_BYTES) {
      const kept = entries.filter(([k, e]) => this.isImmortal(k, e));
      let used = utf8Bytes(encode(kept));
      if (used > MAX_BYTES) { this.readOnly = true; throw new Error("Immortal state entries alone exceed the 1 MiB file limit."); }
      const cands = entries.filter(([k, e]) => !this.isImmortal(k, e)).sort((a, b) => (this.isKeepPrefix(a[0]) - this.isKeepPrefix(b[0])) || a[1].at - b[1].at);
      const selected = [...kept], sizes = [];
      for (let i = cands.length - 1; i >= 0; i--) {
        const pair = cands[i], est = utf8Bytes(JSON.stringify(pair[0])) + utf8Bytes(JSON.stringify([pair[1].value, pair[1].at])) + 3;
        if (used + est <= FIT_BYTES) { used += est; selected.push(pair); sizes.push(est); }
        else this.trimmed = true;
      }
      text = encode(selected);
      let over = utf8Bytes(text) - FIT_BYTES;
      while (over > 0 && selected.length > kept.length) {
        selected.pop(); over -= sizes.pop() || 16; this.trimmed = true;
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
    if (this.readOnly) throw new Error("State file is read-only because the persisted file exceeds 1 MiB.");
    const adapter = this.app?.vault?.adapter, p = this.path;
    if (!adapter) return;
    const base = adapter.getBasePath?.();
    assertPhysicalPath(base, p);
    await this.ensureFolder(adapter, p);
    const text = this.pruneOwn();
    if (text === this.ownText && await this.ownFileUnchanged(adapter, p)) return;
    this.ownText = text; this.ownStat = null;
    let written = false;
    if (base) {
      try {
        const fs = require("node:fs"), paths = require("node:path");
        const target = paths.join(base, ...p.split("/"));
        const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`;
        await fs.promises.writeFile(tmp, text, "utf8");
        try { await fs.promises.rename(tmp, target); written = true; }
        finally { if (!written) await fs.promises.rm(tmp, { force: true }).catch(() => {}); }
      } catch { written = false; this.readyFolder = ""; }
    }
    if (!written) {
      try { await adapter.write(p, text); }
      catch (error) { this.ownText = null; this.readyFolder = ""; throw error; }
    }
    this.generations.set(this.fileName, (this.generations.get(this.fileName) || 0) + 1);
    try { this.ownStat = typeof adapter.stat === "function" ? await adapter.stat(p) || null : null; } catch { this.ownStat = null; }
    if (!this.trimmed && !this.readOnly) this.lastError = null;
    this.failures = 0; this.retrying = false;
  }

  async ensureFolder(adapter, p) {
    const folder = p.slice(0, Math.max(0, p.lastIndexOf("/")));
    if (!folder || this.readyFolder === folder) return;
    const parts = folder.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const cur = parts.slice(0, i).join("/");
      if (!(await adapter.exists(cur))) await adapter.mkdir(cur);
    }
    this.readyFolder = folder;
  }

  async ownFileUnchanged(adapter, p) {
    if (!this.ownStat || typeof adapter.stat !== "function") return false;
    try { return sameStat(await adapter.stat(p), this.ownStat); } catch { return false; }
  }

  async dispose() {
    if (this.disposed) return;
    try { if (this.dirty && !this.readOnly) await this.flush(); else await this.writing; } catch {}
    this.disposed = true;
    LIVE.delete(this);
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.readTimer) { clearTimeout(this.readTimer); this.readTimer = null; }
    this.queuedReads.clear();
    for (const ref of this.refs) { try { this.app.vault.offref(ref); } catch {} }
    this.refs = []; this.others.clear(); this.merged.clear();
  }
}

const reloadLiveStates = (predicate = null) => Promise.all([...LIVE].filter(s => !predicate || predicate(s)).map(s => s.reload().catch(() => {})));

module.exports = {
  ReplicatedState, reloadLiveStates, validateStateFile, utf8Bytes,
  SCHEMA, MAX_BYTES, MAX_ENTRIES, FUTURE, STATE_READ_COALESCE_MS, DEVICE, LOGIN, NAMESPACE,
};
