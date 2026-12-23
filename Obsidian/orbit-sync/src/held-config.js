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
  if (!isObj(value) || value.schema !== HELD_SCHEMA || !isObj(value.paths)) return null;
  const listed = source => Object.entries(isObj(source) ? source : {}).filter(([p]) => p), entries = new Map(), strange = new Map();
  for (const [p, v] of listed(value.paths)) {
    const entry = readEntry(v);
    if (entry) entries.set(p, entry); else strange.set(p, v);
  }
  return {
    entries, strange,
    ran: new Map(listed(value.ran).filter(([, v]) => isBlob(v)).map(([p, v]) => [p, blobOf(v)])),
    pending: new Map(listed(value.pending).map(([p, v]) => [p, blobOf(v)])),
  };
}
const pathsOf = held => [...held.entries.keys(), ...held.pending.keys(), ...held.strange.keys()];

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
  constructor({ shared = new Set(), read, write, failed = () => {}, recovered = () => {}, lost = () => {} }) {
    Object.assign(this, { shared, read, write, failed, recovered, lost, entries: new Map(), ran: new Map(), pending: new Map(), strange: new Map(),
      known: false, unsaved: false, blocked: "", saving: Promise.resolve(), unnamed: null });
  }
  get size() { return this.entries.size + this.pending.size; }
  has(p) { return this.entries.has(p); }
  get(p) { return this.entries.get(p) || null; }
  list() { return [...this.entries]; }
  get left() { return [...new Set([...this.strange.keys(), ...(this.unnamed || [])])].filter(p => !this.entries.has(p) && !this.pending.has(p)); }
  open() { return this.refresh().catch(() => {}); }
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
    try { found = await this.read(HELD_FILE, readHeld); } catch (e) { this.fail("read", e); }
    if (!found) this.fail("read");
    const first = !this.unnamed;
    if (found.value) this.follow(found.value);
    this.ready();
    if (first) this.unnamed = [...this.shared].filter(p => !pathsOf(this).includes(p));
    if (found.value) return;
    if (pathsOf(this).length || this.ran.size) await this.save();
    else if (first || found.aside) { this.known = false; this.lost(); }
  }
  follow(held) {
    const now = new Set(pathsOf(held));
    for (const p of pathsOf(this)) if (!now.has(p)) this.shared.delete(p);
    for (const p of now) this.shared.add(p);
    Object.assign(this, held, { known: true });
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
  async settleLeft(paths, entries) {
    this.check();
    const rewrite = paths.filter(p => this.strange.delete(p)).length > 0;
    this.unnamed = this.unnamed.filter(p => !paths.includes(p));
    for (const p of paths) if (!this.entries.has(p) && !this.pending.has(p)) this.shared.delete(p);
    await this.put(entries);
    if (rewrite && !entries.length) await this.save();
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
    return { schema: HELD_SCHEMA, paths: sorted(new Map([...this.strange, ...this.entries])), ...(this.ran.size ? { ran: sorted(this.ran) } : {}),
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
