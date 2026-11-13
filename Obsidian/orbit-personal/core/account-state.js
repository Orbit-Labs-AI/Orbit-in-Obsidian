"use strict";

// What follows the person to their other devices: read marks, archived to-dos, snoozes, delivered banners, reminder
// receipts, the last visit of the activity view. Each plugin namespace and device writes one file,
// `Orbit/data/state/<namespace>--<device>.json` (store-layout.js stateFile), so two devices never write the same file
// and a sync tool has nothing to merge. Reading folds every device's file of a namespace key by key: the newest write
// wins, a tie goes to the greater device ID, and `null` deletes a key (the deletion stays until it expires, so an older
// value on another device cannot come back). Values are small: IDs, paths, times and flags, never note text.
const { assertPhysicalPath } = require("./markdown");
const { place, stateFile, stateFileOf } = require("./store-layout");

const SCHEMA = 1;
const DEVICE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Lowercase words joined by single hyphens: the name part of a state file (store-layout.js).
const NAMESPACE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const KEY = /^[A-Za-z0-9._:@#/-]{1,200}$/;
// A file stays below FIT_BYTES: when entries would not fit, the oldest go first (reported through onError), so a busy
// file never reaches MAX_BYTES, where readers would ignore it.
const DAY = 864e5, MAX_BYTES = 1048576, FIT_BYTES = 900000, MAX_ENTRIES = 20000, MAX_VALUE = 32768, FUTURE = DAY, DEBOUNCE = 1500, READ_BATCH = 16;
// A write that failed is tried again after these delays (the last one repeats) until one succeeds.
const RETRY_MS = Object.freeze([5000, 30000, 120000, 300000]);

const validNamespace = namespace => typeof namespace === "string" && namespace.length <= 32 && NAMESPACE.test(namespace);
// The folder of every state file. A caller's first argument is ignored.
const accountFolder = () => place("state");
// A device's file of a namespace. The first parameter is ignored.
const accountPath = (ignored, namespace, device) => stateFile(namespace, device);
// The file name below the state folder.
const fileName = (namespace, device) => `${namespace}--${device}.json`;
const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
// JSON values only (no undefined, functions, NaN or Infinity), small enough to keep the files small.
function validValue(value) {
  // The common values need no round trip: flags, finite numbers and short strings are JSON as they are.
  if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)) || (typeof value === "string" && value.length * 6 + 2 <= MAX_VALUE)) return true;
  try {
    const text = JSON.stringify(value);
    return typeof text === "string" && text.length <= MAX_VALUE && JSON.stringify(JSON.parse(text)) === text;
  } catch { return false; }
}

// Strict: the file's own namespace and device (also in its name), and entries `key: [value, atMs]`.
function validateFile(value, name = "") {
  const fail = () => { throw new Error("Invalid state file."); };
  if (!isObject(value) || value.schema !== SCHEMA || !validNamespace(value.namespace) || !DEVICE.test(value.device) || !isObject(value.entries)) fail();
  if (Object.keys(value).sort().join(",") !== "device,entries,namespace,schema") fail();
  if (name && name !== fileName(value.namespace, value.device)) fail();
  const entries = Object.entries(value.entries);
  if (entries.length > MAX_ENTRIES) fail();
  for (const [key, entry] of entries) {
    if (!KEY.test(key) || !Array.isArray(entry) || entry.length !== 2 || !Number.isSafeInteger(entry[1]) || entry[1] <= 0 || !validValue(entry[0])) fail();
  }
  return value;
}

// Newest write wins; the same millisecond goes to the greater device ID, so every device folds to the same value.
function newer(a, b) { return !b || a.at > b.at || (a.at === b.at && a.device > b.device); }
// Whether two entries of one device's file are the same write.
function sameEntry(a, b) { return Boolean(a && b) && a.at === b.at && (a.value === b.value || (typeof a.value === "object" && JSON.stringify(a.value) === JSON.stringify(b.value))); }
// The keys whose entry differs between two readings of one file (either may be missing).
function changedKeys(before, after) {
  const keys = new Set();
  for (const [key, entry] of after || []) if (!sameEntry(entry, before?.get(key))) keys.add(key);
  for (const key of before?.keys() || []) if (!after?.has(key)) keys.add(key);
  return keys;
}

class AccountState {
  // app: Obsidian's App. namespace: the plugin's namespace, the name part of its state files. device: this device's ID
  // (the record service's `api.deviceId()`, a UUID). Other options are ignored. onChange(keys) runs after other
  // devices' files changed merged values; this device's own writes never call it. retentionDays: entries older than
  // this are dropped from this device's file and ignored in other files (call `touch` to keep a long-lived key); a
  // number, or { default, prefixes: { "r:": 30 } } for shorter lives of busy keys. keep: key prefixes that trimming never
  // drops (long-lived marks such as "feed:"); they still expire by age. forever: keys and key prefixes that never expire
  // and that trimming never drops (a mark that must hold for good, such as "onboarding.v1" or "visit:"), with no need to
  // `touch` them. Every store of one namespace must name the same ones on every device, because a reader applies its own
  // retention to the other devices' files.
  // onError(error) hears about a write that failed or a file that had to drop old entries; `lastError` keeps the latest
  // until a write succeeds.
  constructor(app, { namespace, device, onChange = () => {}, onError = () => {}, retentionDays = 180, keep = [], forever = [], clock = () => Date.now(), debounce = DEBOUNCE } = {}) {
    if (!validNamespace(namespace)) throw new Error("State needs a valid namespace.");
    if (!DEVICE.test(device || "")) throw new Error("State needs this device's ID.");
    Object.assign(this, { app, namespace, device, onChange, onError, clock, debounce });
    const days = isObject(retentionDays) ? retentionDays : { default: retentionDays };
    this.retention = Math.max(1, Number(days.default) || 180) * DAY;
    this.prefixes = Object.entries(isObject(days.prefixes) ? days.prefixes : {}).filter(([prefix, value]) => prefix && Number(value) > 0)
      .map(([prefix, value]) => [prefix, Math.max(1, Number(value)) * DAY]).sort((a, b) => b[0].length - a[0].length);
    this.forever = Array.isArray(forever) ? forever.filter(prefix => typeof prefix === "string" && prefix) : [];
    this.keep = [...(Array.isArray(keep) ? keep.filter(prefix => typeof prefix === "string" && prefix) : []), ...this.forever];
    this.lastError = null; this.trimmed = false; this.failures = 0; this.retrying = false; this.foldedAt = 0;
    // The text and stat of this device's file as this device last wrote it: its own write is not read back (read).
    this.ownText = null; this.ownStat = null;
    this.own = new Map();      // key -> { value, at } written by this device
    this.others = new Map();   // file name -> Map(key -> { value, at, device })
    this.merged = new Map();   // key -> { value, at, device }
    this.generations = new Map();
    this.loading = null; this.timer = null; this.writing = Promise.resolve(); this.dirty = false; this.disposed = false; this.refs = [];
    LIVE.add(this);
  }
  // Reads every file of the namespace again (after the state folder was replaced, for example by a sync tool) and
  // reports the keys whose merged value changed like changes from other devices.
  async reload() {
    if (this.disposed) return;
    for (const name of this.others.keys()) this.generations.set(name, (this.generations.get(name) || 0) + 1);
    const before = this.merged;
    this.others.clear(); this.loading = null;
    await this.load();
    if (this.disposed) return;
    const changed = new Set();
    for (const key of new Set([...before.keys(), ...this.merged.keys()])) if (JSON.stringify(before.get(key)?.value ?? null) !== JSON.stringify(this.merged.get(key)?.value ?? null)) changed.add(key);
    if (changed.size) { try { this.onChange(changed); } catch (error) { console.error("Orbit state", error); } }
  }
  get adapter() { return this.app.vault.adapter; }
  get folder() { return place("state"); }
  get path() { return stateFile(this.namespace, this.device); }
  get fileName() { return fileName(this.namespace, this.device); }
  // The file name of a state file of this namespace written by any device, or "".
  name(path) {
    const file = stateFileOf(path);
    return file && file.extension === "json" && file.name === this.namespace && DEVICE.test(file.device) ? fileName(file.name, file.device) : "";
  }
  retentionFor(key) {
    for (const prefix of this.forever) if (key.startsWith(prefix)) return Infinity;
    for (const [prefix, ms] of this.prefixes) if (key.startsWith(prefix)) return ms;
    return this.retention;
  }
  expired(key, at) { return at < this.clock() - this.retentionFor(key) || at > this.clock() + FUTURE; }

  // Reads the namespace's files once (this device's own file seeds its entries) and starts watching the folder through
  // vault events. Safe to call again: it returns the same promise.
  load() {
    if (!this.loading) this.loading = (async () => {
      this.watch();
      if (this.disposed || !await this.adapter.exists(this.folder)) return;
      const files = ((await this.adapter.list(this.folder)).files || []).filter(path => this.name(path));
      for (let index = 0; index < files.length && !this.disposed; index += READ_BATCH) await Promise.all(files.slice(index, index + READ_BATCH).map(path => this.read(path, false)));
      this.fold();
    })().catch(() => { this.loading = null; });
    return this.loading;
  }
  watch() {
    if (this.refs.length || typeof this.app.vault?.on !== "function") return;
    const changed = (file, oldPath) => {
      if (this.disposed) return;
      if (oldPath && this.name(oldPath)) void this.forget(oldPath);
      if (file?.path && this.name(file.path)) void this.read(file.path);
    };
    for (const event of ["create", "modify", "rename"]) this.refs.push(this.app.vault.on(event, changed));
    this.refs.push(this.app.vault.on("delete", file => { if (!this.disposed && file?.path && this.name(file.path)) void this.forget(file.path); }));
  }
  // An unreadable, oversized or invalid file counts as empty; it never breaks the consumer.
  async read(path, notify = true) {
    const name = this.name(path);
    if (!name || this.disposed) return;
    const generation = (this.generations.get(name) || 0) + 1;
    this.generations.set(name, generation);
    let file = null;
    try {
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      const stat = typeof this.adapter.stat === "function" ? await this.adapter.stat(path) : null;
      if (stat && !(stat.size <= MAX_BYTES)) throw new Error("State file too large.");
      // This device's own write comes back as a vault event: the file holds what memory holds, so it is not read
      // (its stat is the written one) or at least not parsed and folded again (its text is the written one).
      const own = name === this.fileName && this.ownText !== null;
      if (own && stat && this.ownStat && stat.size === this.ownStat.size && stat.mtime === this.ownStat.mtime) return;
      const raw = await this.adapter.read(path);
      if (own && raw === this.ownText) return;
      if (raw.length > MAX_BYTES) throw new Error("State file too large.");
      file = validateFile(JSON.parse(raw), name);
    } catch { file = null; }
    if (this.disposed || this.generations.get(name) !== generation) return;
    const entries = new Map();
    for (const [key, [value, at]] of Object.entries(file?.entries || {})) if (!this.expired(key, at)) entries.set(key, { value, at, device: file.device });
    if (name === this.fileName) {
      // This device's own file: its entries seed the in-memory copy once; later this device is the only writer.
      const seeded = new Set();
      for (const [key, entry] of entries) if (newer(entry, this.own.get(key) && { ...this.own.get(key), device: this.device })) { this.own.set(key, { value: entry.value, at: entry.at }); seeded.add(key); }
      if (notify) this.fold(false, seeded); return;
    }
    const before = this.others.get(name);
    this.others.set(name, entries);
    if (notify) this.fold(true, changedKeys(before, entries));
  }
  async forget(path) {
    const name = this.name(path);
    if (!name || name === this.fileName) return;
    this.generations.set(name, (this.generations.get(name) || 0) + 1);
    const gone = this.others.get(name);
    if (this.others.delete(name)) this.fold(true, new Set(gone.keys()));
  }
  // Recomputes the merged view; reports the keys whose value changed when other files caused it. With `keys` only those
  // keys are merged again (a write or one changed file touches few of up to 20,000); once a day, and without `keys`,
  // everything is, which also lets entries that expired meanwhile go.
  fold(remote = false, keys = null) {
    const now = this.clock(), changed = new Set();
    if (keys && now - this.foldedAt < DAY) {
      for (const key of keys) {
        const mine = this.own.get(key);
        let top = mine && !this.expired(key, mine.at) ? { ...mine, device: this.device } : undefined;
        for (const entries of this.others.values()) { const entry = entries.get(key); if (entry && !this.expired(key, entry.at) && newer(entry, top)) top = entry; }
        if (JSON.stringify(this.merged.get(key)?.value ?? null) !== JSON.stringify(top?.value ?? null)) changed.add(key);
        if (top) this.merged.set(key, top); else this.merged.delete(key);
      }
    } else {
      const next = new Map();
      const offer = (key, entry) => { if (!this.expired(key, entry.at) && newer(entry, next.get(key))) next.set(key, entry); };
      for (const [key, entry] of this.own) offer(key, { ...entry, device: this.device });
      for (const entries of this.others.values()) for (const [key, entry] of entries) offer(key, entry);
      for (const key of new Set([...this.merged.keys(), ...next.keys()])) {
        const a = this.merged.get(key), b = next.get(key);
        if (JSON.stringify(a?.value ?? null) !== JSON.stringify(b?.value ?? null)) changed.add(key);
      }
      this.merged = next; this.foldedAt = now;
    }
    if (remote && changed.size && !this.disposed) { try { this.onChange(changed); } catch (error) { console.error("Orbit state", error); } }
    return changed;
  }

  // Merged reads. A deleted key reads as undefined.
  get(key) { const entry = this.merged.get(key); return entry && entry.value !== null ? entry.value : undefined; }
  has(key) { return this.get(key) !== undefined; }
  stamp(key) { return this.merged.get(key)?.at || 0; }
  // Map(key -> { value, at, device }) of the live keys that start with `prefix`.
  entries(prefix = "") {
    const out = new Map();
    for (const [key, entry] of this.merged) if (entry.value !== null && key.startsWith(prefix)) out.set(key, entry);
    return out;
  }

  // Writes. null deletes. Without `at` a write is the person's action now: it wins over every value seen so far, even one
  // stamped by a device whose clock runs ahead. With an explicit `at` (a migration copying old times) a write older than
  // the merged value is ignored, so the newer one stays.
  set(key, value, at) { return this.setMany({ [key]: value }, at); }
  delete(key, at) { return this.setMany({ [key]: null }, at); }
  // Refreshes the time of a live key so retention keeps it (at most once a day).
  touch(key) { const value = this.get(key); return value === undefined ? false : this.setMany({ [key]: value }); }
  setMany(values, at) {
    if (this.disposed || !isObject(values)) return false;
    const explicit = at !== undefined && at !== null, now = this.clock();
    const changed = new Set();
    for (const [key, value] of Object.entries(values)) {
      if (!KEY.test(key)) throw new Error(`Invalid state key: ${key}`);
      if (value === undefined || !validValue(value)) throw new Error(`Invalid state value for ${key}.`);
      const current = this.merged.get(key), own = this.own.get(key)?.at || 0;
      const stamp = explicit ? Math.max(Math.floor(at), own + 1) : Math.max(now, own + 1, (current?.at || 0) + 1);
      if (explicit && current && current.at > stamp) continue;
      if (current && JSON.stringify(current.value) === JSON.stringify(value)) {
        // Same value: only a refresh when asked through touch (a later stamp), never a rewrite on every call.
        if (stamp - current.at < DAY) continue;
      }
      this.own.set(key, { value, at: stamp }); changed.add(key);
    }
    if (!changed.size) return false;
    this.fold(false, changed);
    this.schedule();
    return true;
  }
  schedule() {
    this.dirty = true;
    // A new write does not wait for a pending retry: it is written after the usual pause, with what waited.
    if ((this.timer && !this.retrying) || this.disposed) return;
    clearTimeout(this.timer); this.retrying = false;
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, this.debounce);
  }
  // Writes this device's file now if anything changed. The text goes to a temporary name first, then replaces the file
  // in one rename, so a reader never sees half a file.
  // A write that fails is tried again by itself (RETRY_MS), so a mark never waits for the person's next action; the
  // failure is reported once, not once per attempt.
  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.retrying = false;
    this.writing = this.writing.then(async () => {
      if (!this.dirty) return;
      this.dirty = false;
      const now = this.clock();
      for (const [key, entry] of this.own) if (this.expired(key, entry.at) && entry.at < now) this.own.delete(key);
      // When the file would hold too many entries or grow too large, the shortest-lived keys go first (busy read marks
      // before archive marks), oldest first within them; keys under a `keep` prefix never go. The person hears about it
      // once per session through onError, and the newest marks always stay.
      const kept = key => this.keep.some(prefix => key.startsWith(prefix));
      const byAge = [...this.own].filter(([key]) => !kept(key))
        .sort((a, b) => this.retentionFor(a[0]) - this.retentionFor(b[0]) || a[1].at - b[1].at || (a[0] < b[0] ? -1 : 1));
      const line = ([key, { value, at }]) => `    ${JSON.stringify(key)}: ${JSON.stringify([value, at])}`;
      let size = [...this.own].reduce((total, entry) => total + line(entry).length + 2, 200), dropped = 0, count = this.own.size;
      while (byAge.length && (count > MAX_ENTRIES || size > FIT_BYTES)) {
        const [key] = byAge[0]; size -= line(byAge.shift()).length + 2; this.own.delete(key); dropped++; count--;
      }
      const keys = [...this.own.keys()].sort(), entries = {};
      for (const key of keys) { const { value, at } = this.own.get(key); entries[key] = [value, at]; }
      const file = validateFile({ schema: SCHEMA, namespace: this.namespace, device: this.device, entries });
      // One entry per line, keys sorted: a change touches only its own lines.
      const lines = keys.map(key => line([key, this.own.get(key)]));
      const text = `{\n  "schema": ${file.schema},\n  "namespace": ${JSON.stringify(file.namespace)},\n  "device": ${JSON.stringify(file.device)},\n  "entries": {${lines.length ? `\n${lines.join(",\n")}\n  ` : ""}}\n}\n`;
      if (text.length > MAX_BYTES) throw new Error("State file too large.");
      await this.writeText(text);
      if (dropped) this.fold();
      // Trimming is reported once per session (the file then stays full and drops one old entry per new one).
      if (dropped && !this.trimmed) { this.trimmed = true; this.report(new Error(`Orbit kept only the newest ${keys.length} entries of ${this.namespace}: ${dropped} older ones were dropped to keep the file small.`), "warn"); }
      this.lastError = null; this.failures = 0;
    }).catch(error => {
      this.dirty = true;
      if (!this.failures || this.lastError?.message !== error?.message) this.report(error);
      this.lastError = error;
      if (!this.timer && !this.disposed) { this.retrying = true; this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, RETRY_MS[Math.min(this.failures, RETRY_MS.length - 1)]); }
      this.failures++;
    });
    return this.writing;
  }
  report(error, level = "error") {
    console[level]("Orbit state", error);
    try { this.onError(error); } catch { /* A consumer's handler must not break writes. */ }
  }
  async writeText(text) {
    const adapter = this.adapter, path = this.path, base = adapter.getBasePath?.();
    assertPhysicalPath(base, path);
    // The state folder and the folders above it, outermost first.
    const parts = this.folder.split("/");
    for (let index = 1; index <= parts.length; index++) {
      const folder = parts.slice(0, index).join("/");
      if (!await adapter.exists(folder)) { try { await adapter.mkdir(folder); } catch { /* Created meanwhile. */ } }
    }
    try { if (await adapter.exists(path) && await adapter.read(path) === text) return; } catch { /* Rewritten below. */ }
    this.ownText = text; this.ownStat = null;
    let written = false;
    if (base) {
      // Obsidian's adapter.rename refuses an existing target; the file system replaces it atomically (also on Windows).
      try {
        const fs = require("node:fs"), paths = require("node:path"), target = paths.join(base, ...path.split("/")), temporary = `${target}.tmp`;
        await fs.promises.writeFile(temporary, text, "utf8");
        try { await fs.promises.rename(temporary, target); written = true; }
        finally { if (!written) await fs.promises.rm(temporary, { force: true }).catch(() => {}); }
      } catch { written = false; }
    }
    if (!written) await adapter.write(path, text);
    this.generations.set(this.fileName, (this.generations.get(this.fileName) || 0) + 1);
    try { this.ownStat = typeof adapter.stat === "function" ? await adapter.stat(path) || null : null; } catch { this.ownStat = null; }
  }
  // Writes what is pending, then stops watching. A consumer calls it on unload.
  async dispose() {
    if (this.disposed) return;
    try { if (this.dirty) await this.flush(); else await this.writing; } catch { /* Reported by flush. */ }
    this.disposed = true; LIVE.delete(this);
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    for (const ref of this.refs) { try { this.app.vault.offref(ref); } catch { /* Already gone. */ } }
    this.refs = []; this.others.clear(); this.merged.clear();
  }
}

// This device's ID: the record service's (`api.deviceId()`), else the local-storage key it keeps the ID under.
function deviceIdOf(app) {
  try { const id = app?.plugins?.plugins?.["orbit-personal"]?.api?.deviceId?.(); if (DEVICE.test(id || "")) return id; } catch { /* The record service is not ready. */ }
  try {
    const stored = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage("orbit-personal-device") : null;
    return DEVICE.test(stored || "") ? stored : null;
  } catch { return null; }
}

// Every live state of this bundle, so they can all read their files again (reloadAccountStates).
const LIVE = new Set();
function reloadAccountStates() { return Promise.all([...LIVE].map(state => state.reload().catch(() => {}))); }
module.exports = { AccountState, reloadAccountStates, accountFolder, accountPath, validateFile, deviceIdOf };
