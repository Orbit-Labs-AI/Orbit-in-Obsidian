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
  const read = (source, parse) => new Map(Object.entries(isObj(source) ? source : {}).map(([p, v]) => [p, parse(v)]).filter(([p, v]) => p && v));
  return { entries: read(value.paths, readEntry), ran: read(value.ran, blobOf) };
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
  constructor({ shared = new Set(), read, write, failed = () => {} }) {
    Object.assign(this, { shared, read, write, failed, entries: new Map(), ran: new Map(), known: false, unsaved: false, saving: Promise.resolve(), left: [] });
  }
  get size() { return this.entries.size; }
  has(p) { return this.entries.has(p); }
  get(p) { return this.entries.get(p) || null; }
  list() { return [...this.entries]; }
  async open() {
    await this.refresh();
    this.left = [...this.shared].filter(p => !this.entries.has(p));
  }
  async refresh() {
    if (this.unsaved) { await this.save(); return; }
    let found = null;
    try { found = await this.read(HELD_FILE); } catch { found = { unreadable: true }; }
    if (!found) return;
    const held = found.missing || found.unreadable ? null : readHeld(found.value);
    if (!held) {
      if (!found.missing) this.failed("read");
      else if (this.entries.size || this.ran.size) await this.save();
      return;
    }
    for (const p of this.entries.keys()) if (!held.entries.has(p)) this.shared.delete(p);
    for (const p of held.entries.keys()) this.shared.add(p);
    Object.assign(this, held, { known: true });
  }
  async put(entries) {
    const at = Date.now();
    for (const [p, entry] of entries) { this.entries.set(p, { ...entry, at }); this.shared.add(p); }
    if (entries.length) await this.save();
  }
  async drop(paths) {
    let changed = false;
    for (const p of paths) { this.shared.delete(p); if (this.entries.delete(p)) changed = true; }
    if (changed) await this.save();
  }
  remember(p, blob) {
    if (!blobOf(blob) || this.ran.has(p)) return;
    this.ran.set(p, blobOf(blob));
    this.unsaved = true;
  }
  async forgetRan(paths) {
    let changed = false;
    for (const p of paths) if (this.ran.delete(p)) changed = true;
    if (changed) await this.save();
  }
  toJSON() {
    const sorted = map => Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    return { schema: HELD_SCHEMA, paths: sorted(this.entries), ...(this.ran.size ? { ran: sorted(this.ran) } : {}) };
  }
  save() {
    this.unsaved = true;
    return (this.saving = this.saving.then(async () => {
      if (!this.unsaved) return;
      this.unsaved = false;
      try { await this.write(HELD_FILE, this.toJSON()); this.known = true; }
      catch (e) { this.unsaved = true; this.failed("write", e); }
    }));
  }
}

module.exports = { HeldConfig, HELD_FILE, HELD_SCHEMA, readHeld, standsAt, nextStep };
