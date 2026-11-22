"use strict";

const { assertPhysicalPath, within } = require("./vault-paths");

const SCHEMA = 1;
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const DEVICE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NAMESPACE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const KEY = /^[A-Za-z0-9._:@#/-]{1,200}$/;
const FILE = /^([a-z][a-z0-9]*(?:-[a-z0-9]+)*)--([0-9a-f-]{36})\.json$/;

const DAY = 864e5;
const MAX_BYTES = 1048576;
const FIT_BYTES = 900000;
const MAX_ENTRIES = 20000;
const MAX_VALUE = 32768;
const FUTURE = DAY;
const REMOTE_CEILING_BUFFER = 60000;
const DEBOUNCE = 1500;
const READ_BATCH = 16;
const STATE_READ_COALESCE_MS = 50;
const RETRY_MS = Object.freeze([5000, 30000, 120000, 300000]);

const textEncoder = typeof TextEncoder === "function" ? new TextEncoder() : null;

function utf8Bytes(text) {
  if (typeof text !== "string") return 0;
  if (typeof Buffer !== "undefined" && typeof Buffer.byteLength === "function") {
    return Buffer.byteLength(text, "utf8");
  }
  return textEncoder ? textEncoder.encode(text).length : text.length * 3;
}

const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function validNamespace(namespace) {
  return typeof namespace === "string" && namespace.length > 0 && namespace.length <= 32 && NAMESPACE.test(namespace);
}

function validValue(value) {
  if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return true;
  if (typeof value === "string" && value.length <= 4000 && value.length * 6 + 2 <= MAX_VALUE) return true;
  try {
    const text = JSON.stringify(value);
    return typeof text === "string" && utf8Bytes(text) <= MAX_VALUE && JSON.stringify(JSON.parse(text)) === text;
  } catch {
    return false;
  }
}

function validateStateFile(value, name = "", { requireLogin = null } = {}) {
  const fail = () => { throw new Error("Invalid state file."); };
  if (!isObject(value) || value.schema !== SCHEMA || !validNamespace(value.namespace) || !DEVICE.test(value.device) || !isObject(value.entries)) {
    fail();
  }
  const hasLogin = Object.prototype.hasOwnProperty.call(value, "login");
  if (requireLogin === true && !hasLogin) fail();
  if (requireLogin === false && hasLogin) fail();
  if (hasLogin) {
    if (!LOGIN.test(value.login || "")) fail();
    if (Object.keys(value).sort().join(",") !== "device,entries,login,namespace,schema") fail();
  } else if (Object.keys(value).sort().join(",") !== "device,entries,namespace,schema") {
    fail();
  }
  if (name) {
    const match = FILE.exec(name);
    if (!match || match[1] !== value.namespace || match[2] !== value.device) fail();
  }
  const entries = Object.entries(value.entries);
  if (entries.length > MAX_ENTRIES) fail();
  for (const [key, entry] of entries) {
    if (!KEY.test(key) || !Array.isArray(entry) || entry.length !== 2 || !Number.isSafeInteger(entry[1]) || entry[1] <= 0 || !validValue(entry[0])) {
      fail();
    }
  }
  return value;
}

function newer(a, b) {
  return !b || a.at > b.at || (a.at === b.at && a.device > b.device);
}

function sameEntry(a, b) {
  return Boolean(a && b)
    && a.at === b.at
    && (a.value === b.value || (typeof a.value === "object" && JSON.stringify(a.value) === JSON.stringify(b.value)));
}

function changedKeys(before, after) {
  const keys = new Set();
  for (const [key, entry] of after || []) if (!sameEntry(entry, before?.get(key))) keys.add(key);
  for (const key of before?.keys() || []) if (!after?.has(key)) keys.add(key);
  return keys;
}

function clampAt(rawAt, clockNow) {
  const numeric = Number.isFinite(rawAt) ? Math.trunc(rawAt) : Math.trunc(clockNow);
  const ceiling = Math.trunc(clockNow) + FUTURE;
  return Math.max(1, Math.min(numeric, ceiling));
}

const LIVE = new Set();

class ReplicatedState {
  constructor(app, options = {}) {
    const {
      login = "",
      actor = "",
      namespace = "",
      device = "",
      folder = null,
      folderOf = null,
      statePathOf = null,
      onChange = () => {},
      onError = () => {},
      retentionDays = 180,
      keep = [],
      forever = [],
      clock = () => Date.now(),
      debounce = DEBOUNCE,
    } = options || {};

    const accountLogin = String(login || actor || "").trim();
    if (accountLogin && !LOGIN.test(accountLogin)) throw new Error("Account state needs a valid login.");
    if (!validNamespace(namespace)) throw new Error("State needs a valid namespace.");
    if (!DEVICE.test(device || "")) throw new Error("State needs this device's ID.");
    if (typeof folder !== "function" && typeof folderOf !== "function") {
      throw new Error("State requires a folder or folderOf resolver.");
    }

    this.app = app;
    this.login = accountLogin;
    this.namespace = namespace;
    this.device = device;
    this.folderResolver = typeof folderOf === "function" ? () => folderOf(accountLogin) : folder;
    this.pathResolver = typeof statePathOf === "function"
      ? () => statePathOf(accountLogin, namespace, device)
      : () => `${this.folderResolver()}/${this.fileName}`;
    this.onChange = onChange;
    this.onError = onError;
    this.clock = clock;
    this.debounce = debounce;

    const days = isObject(retentionDays) ? retentionDays : { default: retentionDays };
    this.retention = Math.max(1, Number(days.default) || 180) * DAY;
    this.prefixes = Object.entries(isObject(days.prefixes) ? days.prefixes : {})
      .filter(([prefix, value]) => prefix && Number(value) > 0)
      .map(([prefix, value]) => [prefix, Math.max(1, Number(value)) * DAY])
      .sort((a, b) => b[0].length - a[0].length);
    this.forever = Array.isArray(forever) ? forever.filter(prefix => typeof prefix === "string" && prefix) : [];
    this.keep = [...(Array.isArray(keep) ? keep.filter(prefix => typeof prefix === "string" && prefix) : []), ...this.forever];

    this.lastError = null;
    this.trimmed = false;
    this.readOnly = false;
    this.failures = 0;
    this.retrying = false;
    this.foldedAt = 0;
    this.ownText = null;
    this.ownStat = null;
    this.own = new Map();
    this.others = new Map();
    this.merged = new Map();
    this.generations = new Map();
    this.loading = null;
    this.timer = null;
    this.readTimer = null;
    this.queuedReads = new Set();
    this.fileDevices = new Map();
    this.readyFolder = "";
    this.writing = Promise.resolve();
    this.dirty = false;
    this.disposed = false;
    this.refs = [];
    LIVE.add(this);
  }

  get folder() {
    return this.folderResolver();
  }

  get fileName() {
    return `${this.namespace}--${this.device}.json`;
  }

  get path() {
    return this.pathResolver();
  }

  get writable() {
    return !this.disposed && !this.readOnly;
  }

  inFolder(path) {
    return within(path, this.folder);
  }

  nameOf(path) {
    if (!this.inFolder(path)) return "";
    const file = path.slice(this.folder.length + 1);
    if (file.includes("/")) return "";
    const match = FILE.exec(file);
    return match && match[1] === this.namespace ? file : "";
  }

  retentionFor(key) {
    for (const [prefix, duration] of this.prefixes) {
      if (key.startsWith(prefix)) return duration;
    }
    return this.retention;
  }

  isForeverKey(key) {
    return this.forever.some(prefix => key.startsWith(prefix));
  }

  isImmortal(key, entry) {
    return Boolean(entry) && entry.value !== null && this.isForeverKey(key);
  }

  keepEntry(key, entry, cutoffTime = this.clock()) {
    if (!entry) return false;
    if (this.isImmortal(key, entry)) return true;
    const age = entry.at >= cutoffTime - this.retentionFor(key);
    return age;
  }

  isKeepPrefix(key) {
    return this.keep.some(prefix => key.startsWith(prefix));
  }

  async reload() {
    if (this.disposed) return;
    for (const name of this.others.keys()) {
      this.generations.set(name, (this.generations.get(name) || 0) + 1);
    }
    const before = new Map(this.merged);
    this.others.clear();
    this.loading = null;
    await this.load();
    if (this.disposed) return;
    const changed = new Set();
    for (const [key, entry] of this.merged) {
      if (!sameEntry(entry, before.get(key)) || entry.device !== before.get(key)?.device) changed.add(key);
    }
    for (const key of before.keys()) if (!this.merged.has(key)) changed.add(key);
    if (changed.size) this.onChange(changed);
  }

  async load() {
    if (this.disposed) return this;
    if (!this.loading) {
      this.loading = (async () => {
        this.watch();
        const adapter = this.app?.vault?.adapter;
        const folder = this.folder;
        if (!adapter || !(await adapter.exists(folder))) {
          this.fold();
          return this;
        }
        const listing = await adapter.list(folder);
        const files = (listing.files || []).filter(file => this.nameOf(file));
        for (let i = 0; i < files.length; i += READ_BATCH) {
          await Promise.all(files.slice(i, i + READ_BATCH).map(file => this.read(file, { report: false })));
          if (this.disposed) return this;
        }
        this.fold();
        return this;
      })().catch(error => {
        this.loading = null;
        throw error;
      });
    }
    return this.loading;
  }

  watch() {
    if (this.refs.length || !this.app?.vault?.on) return;
    const vault = this.app.vault;
    const changed = path => { if (this.nameOf(path)) this.queueRead(path); };
    const renamed = (file, oldPath) => {
      if (this.nameOf(oldPath)) this.removed(oldPath);
      if (this.nameOf(file?.path)) this.queueRead(file.path);
    };
    this.refs.push(
      vault.on("create", file => changed(file?.path)),
      vault.on("modify", file => changed(file?.path)),
      vault.on("delete", file => { if (this.nameOf(file?.path)) this.removed(file.path); }),
      vault.on("rename", renamed),
      vault.on("raw", path => changed(path)),
    );
  }

  queueRead(path) {
    if (this.disposed) return;
    this.queuedReads.add(path);
    if (this.readTimer) return;
    this.readTimer = setTimeout(() => {
      this.readTimer = null;
      const paths = [...this.queuedReads];
      this.queuedReads.clear();
      for (const queued of paths) void this.read(queued, { report: true });
    }, STATE_READ_COALESCE_MS);
    this.readTimer?.unref?.();
  }

  async read(path, { report = true } = {}) {
    if (this.disposed) return;
    const name = this.nameOf(path);
    const adapter = this.app?.vault?.adapter;
    if (!name || !adapter) return;

    const generation = (this.generations.get(name) || 0) + 1;
    this.generations.set(name, generation);
    const stale = () => this.disposed || this.generations.get(name) !== generation;
    const isOwn = name === this.fileName;

    try {
      assertPhysicalPath(adapter.getBasePath?.(), path);
      if (!(await adapter.exists(path))) {
        if (!stale()) {
          if (isOwn) this.readOnly = false;
          this.removed(path);
        }
        return;
      }
      const stat = typeof adapter.stat === "function" ? await adapter.stat(path) : null;
      if (stale()) return;
      if (isOwn && this.ownStat && stat && stat.size === this.ownStat.size && stat.mtime === this.ownStat.mtime) return;
      if (stat && stat.size > MAX_BYTES) {
        if (isOwn) {
          this.enterReadOnly("State file exceeds the 1 MiB limit and is now read-only.");
        }
        return;
      }
      const text = await adapter.read(path);
      if (stale()) return;
      if (isOwn && text === this.ownText) return;
      if (utf8Bytes(text) > MAX_BYTES) {
        if (isOwn) {
          this.enterReadOnly("State file exceeds the 1 MiB UTF-8 byte limit and is now read-only.");
        }
        return;
      }
      const parsed = validateStateFile(JSON.parse(text), name, { requireLogin: Boolean(this.login) });
      if (this.login && parsed.login !== this.login) return;

      const entries = new Map();
      const nowMs = this.clock();
      const ceiling = nowMs + (isOwn ? FUTURE : FUTURE - REMOTE_CEILING_BUFFER);
      for (const [key, entry] of Object.entries(parsed.entries)) {
        const at = Math.min(entry[1], ceiling);
        const item = { value: entry[0], at };
        if (this.keepEntry(key, item, nowMs)) entries.set(key, item);
      }

      if (isOwn) {
        this.ownText = text;
        this.ownStat = stat || null;
        this.readOnly = false;
        const fromOwn = new Map();
        for (const [key, entry] of entries) {
          const current = this.own.get(key);
          if (!current || entry.at > current.at) {
            this.own.set(key, entry);
            fromOwn.set(key, entry);
          }
        }
        if (fromOwn.size) {
          const changed = this.applyFold(fromOwn.keys());
          if (report && changed.size) this.onChange(changed);
        }
        return;
      }

      const previous = this.others.get(name);
      this.others.set(name, entries);
      const changed = this.applyFold(changedKeys(previous, entries));
      if (report && changed.size) this.onChange(changed);
    } catch (error) {
      if (isOwn && report) this.fail(error);
    }
  }

  removed(path) {
    const name = this.nameOf(path);
    if (!name) return;
    this.generations.set(name, (this.generations.get(name) || 0) + 1);
    if (name === this.fileName) {
      this.ownText = null;
      this.ownStat = null;
      this.readOnly = false;
      this.readyFolder = "";
      return;
    }
    const previous = this.others.get(name);
    if (!previous) return;
    this.others.delete(name);
    const changed = this.applyFold(previous.keys());
    if (changed.size) this.onChange(changed);
  }

  fold(time = this.clock()) {
    this.merged.clear();
    this.foldedAt = time;
    this.applyFold(this.allKeys(), time);
  }

  allKeys() {
    const keys = new Set(this.own.keys());
    for (const entries of this.others.values()) {
      for (const key of entries.keys()) keys.add(key);
    }
    return keys;
  }

  applyFold(keys, time = this.clock()) {
    const changed = new Set();
    for (const key of keys) {
      let winner = null;
      const own = this.own.get(key);
      if (own && this.keepEntry(key, own, time)) {
        winner = { value: own.value, at: own.at, device: this.device };
      }
      for (const [name, entries] of this.others) {
        const entry = entries.get(key);
        if (!entry || !this.keepEntry(key, entry, time)) continue;
        const candidate = { value: entry.value, at: entry.at, device: this.deviceOfFile(name) };
        if (newer(candidate, winner)) winner = candidate;
      }
      const previous = this.merged.get(key);
      if (winner) this.merged.set(key, winner);
      else this.merged.delete(key);
      if (!sameEntry(winner, previous) || winner?.device !== previous?.device) changed.add(key);
    }
    return changed;
  }

  deviceOfFile(name) {
    let device = this.fileDevices.get(name);
    if (device === undefined) {
      device = FILE.exec(name)[2];
      this.fileDevices.set(name, device);
    }
    return device;
  }

  trimMerged() {
    const time = this.clock();
    if (time - this.foldedAt < DAY) return;
    this.foldedAt = time;
    for (const [key, entry] of this.merged) {
      if (!this.keepEntry(key, entry, time)) this.merged.delete(key);
    }
  }

  get(key) {
    this.trimMerged();
    const entry = this.merged.get(key);
    if (!entry || !this.keepEntry(key, entry, this.clock())) return undefined;
    return entry.value === null ? undefined : entry.value;
  }

  has(key) {
    return this.get(key) !== undefined;
  }

  stamp(key) {
    this.trimMerged();
    const entry = this.merged.get(key);
    return entry && this.keepEntry(key, entry, this.clock()) && entry.value !== null ? entry.at : 0;
  }

  entries(prefix = "") {
    this.trimMerged();
    const time = this.clock();
    const out = new Map();
    for (const [key, entry] of this.merged) {
      if ((!prefix || key.startsWith(prefix)) && this.keepEntry(key, entry, time) && entry.value !== null) {
        out.set(key, entry.value);
      }
    }
    return out;
  }

  set(key, value, at) {
    return this.setMany([[key, value]], at);
  }

  setMany(values, at) {
    if (this.disposed) return this;
    if (this.readOnly) {
      const err = new Error("State file is read-only because the persisted file exceeds 1 MiB.");
      this.fail(err);
      throw err;
    }
    const items = values instanceof Map ? [...values] : Array.isArray(values) ? values : Object.entries(values || {});
    if (!items.length) return this;
    const explicit = at !== undefined && at !== null;
    const nowMs = this.clock();
    const time = clampAt(explicit ? at : nowMs, nowMs);

    for (const [key, value] of items) {
      if (typeof key !== "string" || !KEY.test(key)) throw new Error("Invalid state key.");
      if (!validValue(value)) throw new Error("Invalid state value.");
    }
    let changed = false;
    const keys = [];
    for (const [key, value] of items) {
      const current = this.own.get(key);
      const currentMerged = explicit ? null : this.merged.get(key);
      if (current && current.at >= time && (!currentMerged || current.at >= currentMerged.at) && sameEntry(current, { value, at: current.at })) {
        continue;
      }
      const baseline = Math.max(time, current ? current.at + 1 : 0, currentMerged ? currentMerged.at + 1 : 0);
      const next = { value, at: Math.min(baseline, nowMs + FUTURE) };
      this.own.set(key, next);
      keys.push(key);
      changed = true;
    }
    if (!changed) return this;
    this.applyFold(keys);
    this.dirty = true;
    this.failures = 0;
    this.retrying = false;
    this.schedule(this.debounce);
    return this;
  }

  delete(key, at) {
    return this.set(key, null, at);
  }

  touch(key, at) {
    const value = this.get(key);
    return value === undefined ? this : this.set(key, value, at);
  }

  enterReadOnly(message) {
    this.readOnly = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.dirty = false;
    this.retrying = false;
    if (message) this.fail(new Error(message));
  }

  schedule(delay) {
    if (this.disposed || this.readOnly || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush().catch(() => {});
    }, delay);
    this.timer?.unref?.();
  }

  async flush() {
    if (this.disposed) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.readOnly) {
      this.dirty = false;
      this.retrying = false;
      await this.writing;
      return;
    }
    if (!this.dirty) return this.writing;
    this.dirty = false;
    let failed;
    let hasError = false;
    const run = this.writing.then(() => this.write());
    const queued = run.catch(error => {
      failed = error;
      hasError = true;
      this.fail(error);
      if (this.readOnly) {
        this.dirty = false;
        this.retrying = false;
      } else {
        this.dirty = true;
        this.retrying = true;
        this.schedule(RETRY_MS[Math.min(this.failures++, RETRY_MS.length - 1)]);
      }
    });
    this.writing = queued;
    await queued;
    if (hasError) throw failed;
  }

  fail(error) {
    this.lastError = error instanceof Error ? error : new Error(String(error));
    try { this.onError(this.lastError); } catch {}
  }

  pruneOwn(time = this.clock()) {
    this.trimmed = false;
    let entries = [...this.own].filter(([key, entry]) => this.keepEntry(key, entry, time));
    this.own = new Map(entries);
    if (entries.length > MAX_ENTRIES) {
      const kept = entries.filter(([key, entry]) => this.isImmortal(key, entry));
      if (kept.length > MAX_ENTRIES) {
        this.readOnly = true;
        throw new Error("Immortal state entries alone exceed the maximum entry limit.");
      }
      const candidates = entries
        .filter(([key, entry]) => !this.isImmortal(key, entry))
        .sort((a, b) => (this.isKeepPrefix(a[0]) - this.isKeepPrefix(b[0])) || a[1].at - b[1].at);
      const room = Math.max(0, MAX_ENTRIES - kept.length);
      entries = [...kept, ...candidates.slice(Math.max(0, candidates.length - room))];
      this.own = new Map(entries);
      this.trimmed = true;
    }

    const encode = list => {
      const payload = { schema: SCHEMA };
      if (this.login) payload.login = this.login;
      payload.namespace = this.namespace;
      payload.device = this.device;
      payload.entries = {};
      const sorted = [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      for (const [k, entry] of sorted) payload.entries[k] = [entry.value, entry.at];
      return `${JSON.stringify(payload)}\n`;
    };

    let text = encode(entries);
    if (utf8Bytes(text) > FIT_BYTES) {
      const kept = entries.filter(([key, entry]) => this.isImmortal(key, entry));
      const baseText = encode(kept);
      let used = utf8Bytes(baseText);
      if (used > MAX_BYTES) {
        this.readOnly = true;
        throw new Error("Immortal state entries alone exceed the 1 MiB file limit.");
      }
      const candidates = entries
        .filter(([key, entry]) => !this.isImmortal(key, entry))
        .sort((a, b) => (this.isKeepPrefix(a[0]) - this.isKeepPrefix(b[0])) || a[1].at - b[1].at);
      const selected = [...kept];
      for (let i = candidates.length - 1; i >= 0; i--) {
        const pair = candidates[i];
        const est = utf8Bytes(JSON.stringify(pair[0])) + utf8Bytes(JSON.stringify([pair[1].value, pair[1].at])) + 2;
        if (used + est <= FIT_BYTES) {
          used += est;
          selected.push(pair);
        } else {
          this.trimmed = true;
        }
      }
      while (utf8Bytes(text = encode(selected)) > FIT_BYTES && selected.length > kept.length) {
        selected.pop();
        this.trimmed = true;
      }
      this.own = new Map(selected);
    }

    if (utf8Bytes(text) > MAX_BYTES) {
      this.readOnly = true;
      throw new Error("Serialized state file exceeds the 1 MiB limit.");
    }
    if (this.trimmed) this.fail(new Error("State file exceeded its size budget; old entries were trimmed."));
    return text;
  }

  async write() {
    if (this.readOnly) {
      throw new Error("State file is read-only because the persisted file exceeds 1 MiB.");
    }
    const adapter = this.app?.vault?.adapter;
    const path = this.path;
    if (!adapter) return;
    const base = adapter.getBasePath?.();
    assertPhysicalPath(base, path);
    await this.ensureFolder(adapter, path);

    const text = this.pruneOwn();
    if (text === this.ownText && await this.ownFileUnchanged(adapter, path)) return;

    this.ownText = text;
    this.ownStat = null;
    let written = false;
    if (base) {
      try {
        const fs = require("node:fs");
        const paths = require("node:path");
        const target = paths.join(base, ...path.split("/"));
        const temporary = `${target}.tmp`;
        await fs.promises.writeFile(temporary, text, "utf8");
        try {
          await fs.promises.rename(temporary, target);
          written = true;
        } finally {
          if (!written) await fs.promises.rm(temporary, { force: true }).catch(() => {});
        }
      } catch {
        written = false;
        this.readyFolder = "";
      }
    }
    if (!written) {
      try {
        await adapter.write(path, text);
      } catch (error) {
        this.ownText = null;
        this.readyFolder = "";
        throw error;
      }
    }
    this.generations.set(this.fileName, (this.generations.get(this.fileName) || 0) + 1);
    try {
      this.ownStat = typeof adapter.stat === "function" ? await adapter.stat(path) || null : null;
    } catch {
      this.ownStat = null;
    }
    if (!this.trimmed && !this.readOnly) this.lastError = null;
    this.failures = 0;
    this.retrying = false;
  }

  async ensureFolder(adapter, path) {
    const folder = path.slice(0, Math.max(0, path.lastIndexOf("/")));
    if (!folder || this.readyFolder === folder) return;
    const parts = folder.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const current = parts.slice(0, i).join("/");
      if (!(await adapter.exists(current))) await adapter.mkdir(current);
    }
    this.readyFolder = folder;
  }

  async ownFileUnchanged(adapter, path) {
    if (!this.ownStat || typeof adapter.stat !== "function") return false;
    try {
      const stat = await adapter.stat(path);
      return Boolean(stat) && stat.size === this.ownStat.size && stat.mtime === this.ownStat.mtime;
    } catch {
      return false;
    }
  }

  async dispose() {
    if (this.disposed) return;
    try {
      if (this.dirty && !this.readOnly) await this.flush();
      else await this.writing;
    } catch {}
    this.disposed = true;
    LIVE.delete(this);
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.readTimer) {
      clearTimeout(this.readTimer);
      this.readTimer = null;
    }
    this.queuedReads.clear();
    for (const ref of this.refs) {
      try { this.app.vault.offref(ref); } catch {}
    }
    this.refs = [];
    this.others.clear();
    this.merged.clear();
  }
}

function reloadLiveStates(predicate = null) {
  const list = [...LIVE].filter(state => !predicate || predicate(state));
  return Promise.all(list.map(state => state.reload().catch(() => {})));
}

module.exports = {
  ReplicatedState,
  reloadLiveStates,
  validateStateFile,
  utf8Bytes,
  SCHEMA,
  MAX_BYTES,
  MAX_ENTRIES,
  FUTURE,
  STATE_READ_COALESCE_MS,
  DEVICE,
  LOGIN,
  NAMESPACE,
};
