"use strict";

const { OID_RE, isObj } = require("./git");

const HELD_FILE = "orbit-sync/held-config.json", HELD_SCHEMA = 1;
const REASONS = new Set(["untrusted", "manifest", "unverified", "load-failed", "waiting"]);
const blobOf = v => (typeof v === "string" && OID_RE.test(v) ? v.toLowerCase() : "");
const isBlob = v => v === "" || Boolean(blobOf(v));

function readEntry(v) {
  if (!isObj(v) || !REASONS.has(v.reason) || !isBlob(v.head) || !isBlob(v.disk)) return null;
  return {
    head: blobOf(v.head), disk: blobOf(v.disk), reason: v.reason, at: Number(v.at) || 0,
    ...(v.found === true ? { found: true } : {}), ...(typeof v.app === "string" && v.app ? { app: v.app } : {}),
  };
}

function readHeld(value) {
  if (!isObj(value) || value.schema !== HELD_SCHEMA) return null;
  let invalid = !isObj(value.paths);
  const read = (source, parse) => {
    const out = new Map();
    if (source !== undefined && !isObj(source)) invalid = true;
    for (const [p, v] of Object.entries(isObj(source) ? source : {})) {
      const item = parse(v);
      if (!p || item === null) invalid = true;
      else out.set(p, item);
    }
    return out;
  };
  const oid = v => isBlob(v) ? blobOf(v) : null;
  return { entries: read(value.paths, readEntry), ran: read(value.ran, oid), pending: read(value.pending, oid), invalid };
}

const standsAt = (entry, head, app = "") => entry.head === head
  && (entry.reason === "waiting" || (entry.reason === "load-failed" && (entry.app || "") === app));

function nextStep(entry, { head, disk, atHead = disk === head, own = false, build = false, app = "", verdict = null }) {
  const stands = standsAt(entry, head, app), ours = !entry.found && disk === entry.disk;
  const wanted = !stands && Boolean(verdict?.passes), unknown = !stands && !wanted && (!verdict || Boolean(verdict.unverifiable));
  const stale = !stands && !wanted && !unknown && (entry.head !== head || entry.reason !== verdict.reason);
  if (!ours && !atHead) {
    if (own === null) return "keep";
    if (own) return build || entry.found ? "forget" : unknown ? "keep" : wanted ? "merge" : "forget";
    if (wanted) return "forget";
    if (stale) return "judge";
    return build && !entry.found ? "restore" : "keep";
  }
  if (wanted) return "accept";
  if (stale) return "judge";
  if (!ours && !entry.found) return "restore";
  return own && ours && !stands && verdict?.publish && entry.reason === "untrusted" ? "publish" : "keep";
}

class HeldConfig {
  constructor({ shared = new Set(), read, write, failed = () => {}, recovered = () => {} }) {
    Object.assign(this, { shared, read, write, failed, recovered, entries: new Map(), ran: new Map(), pending: new Map(),
      known: false, unsaved: false, blocked: "", saving: Promise.resolve(), left: [] });
  }
  get size() { return this.entries.size + this.pending.size; }
  has(p) { return this.entries.has(p); }
  get(p) { return this.entries.get(p) || null; }
  list() { return [...this.entries]; }
  async open() {
    try { await this.refresh(); } catch { return; }
    this.left = [...this.shared].filter(p => !this.entries.has(p) && !this.pending.has(p));
  }
  fail(kind, error = new Error(HELD_FILE)) {
    this.blocked = kind;
    this.failed(kind, error);
    throw error;
  }
  ready() {
    if (this.blocked) this.recovered();
    this.blocked = "";
  }
  check() { if (this.blocked) throw new Error(HELD_FILE); }
  async refresh() {
    if (this.unsaved) return this.save();
    let found;
    try { found = await this.read(HELD_FILE); } catch (e) { this.fail("read", e); }
    if (found?.missing) {
      this.ready();
      if (this.size || this.ran.size) await this.save();
      return;
    }
    const held = !found?.unreadable && readHeld(found?.value);
    if (!held) this.fail("read");
    for (const p of [...this.entries.keys(), ...this.pending.keys()]) if (!held.entries.has(p) && !held.pending.has(p)) this.shared.delete(p);
    for (const p of [...held.entries.keys(), ...held.pending.keys()]) this.shared.add(p);
    Object.assign(this, held, { known: true });
    if (held.invalid) this.fail("read");
    this.ready();
  }
  async defer(paths, before) {
    this.check();
    for (const p of paths) {
      if (!this.pending.has(p)) this.pending.set(p, before);
      this.shared.add(p);
    }
    await this.save();
  }
  async checked(paths) {
    this.check();
    let changed = false;
    for (const p of paths) if (this.pending.delete(p)) {
      if (!this.has(p)) this.shared.delete(p);
      changed = true;
    }
    if (changed) await this.save();
  }
  async put(entries) {
    this.check();
    const at = Date.now();
    for (const [p, entry] of entries) { this.entries.set(p, { ...entry, at }); this.shared.add(p); }
    if (entries.length) await this.save();
  }
  async drop(paths) {
    this.check();
    const removed = new Map();
    for (const p of paths) {
      if (!this.pending.has(p)) this.shared.delete(p);
      if (this.has(p)) { removed.set(p, this.get(p)); this.entries.delete(p); }
    }
    if (!removed.size) return;
    try { await this.save(); }
    catch (e) {
      for (const [p, entry] of removed) { this.entries.set(p, entry); this.shared.add(p); }
      throw e;
    }
  }
  remember(p, blob) {
    this.check();
    if (!isBlob(blob) || this.ran.has(p)) return;
    this.ran.set(p, blobOf(blob));
    this.unsaved = true;
  }
  async ranInstead(versions) {
    this.check();
    let changed = false;
    for (const [p, oid] of versions) {
      if (oid === null) changed = this.ran.delete(p) || changed;
      else if (isBlob(oid) && this.ran.get(p) !== oid) { this.ran.set(p, oid); changed = true; }
    }
    if (changed) await this.save();
  }
  toJSON() {
    const sorted = map => Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    return { schema: HELD_SCHEMA, paths: sorted(this.entries), ...(this.ran.size ? { ran: sorted(this.ran) } : {}),
      ...(this.pending.size ? { pending: sorted(this.pending) } : {}) };
  }
  save() {
    if (this.blocked === "read") return Promise.reject(new Error(HELD_FILE));
    this.unsaved = true;
    const save = async () => {
      if (!this.unsaved) return;
      this.unsaved = false;
      try {
        if (await this.write(HELD_FILE, this.toJSON()) === false) throw new Error(HELD_FILE);
        this.known = true;
        this.ready();
      } catch (e) { this.unsaved = true; this.fail("write", e); }
    };
    return (this.saving = this.saving.then(save, save));
  }
}

module.exports = { HeldConfig, HELD_FILE, HELD_SCHEMA, readHeld, standsAt, nextStep };
