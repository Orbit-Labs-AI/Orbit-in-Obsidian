"use strict";

// Position hints: where a comment thread's passage is now, written by any member whose editor followed the text
// (R4, R7). The journal anchor is owner-only (core.js projects only the owner's comment events), so another member's
// edit could never move it; a hint can. Each thread, writer and device has one file, `<topicId>--<login>--<device>.json`,
// so no two devices ever write the same file and Git never conflicts on it. Old builds ignore this folder. A hint is a
// resolve basis (comment-anchor.js resolveAnchor), never a journal record, and a bad one only ever costs a fallback.
//
// `source` says how the place was learned: "selected" (a member chose the range by hand with the re-select tool; it
// retires the anchor and every older hint, see resolveAnchor) outranks "mapped" (an editor followed the member's own
// typing), which outranks "confirmed" (the thread owner's device saw the same content match twice). Builds before
// 0.0.3 of Orbit Comments reject "selected" files and simply keep showing the earlier range. `anchorHash` binds the hint to one revision of the
// thread's anchor, so a reattach retires every older hint whatever the writers' clocks say.
const { safePath, digest, assertPhysicalPath } = require("./markdown");
const { place, within } = require("./store-layout");
const { normalized, anchorHash } = require("./comment-anchor");

const HINTS_ROOT_OF = () => place("anchors");
const HASH = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/, DEVICE = /^[0-9a-f]{8}$/;
const FILE = /^([0-9a-f-]{36})--([a-z0-9-]{1,39})--([0-9a-f]{8})\.json$/;
const KEYS = "anchorHash,at,device,documentHash,documentKey,from,path,prefix,quote,schema,source,suffix,textHash,to,topicId,writer";
const SOURCES = new Set(["selected", "mapped", "confirmed"]);
const MAX_OFFSET = 1048576, MAX_QUOTE = 4000, CONTEXT = 64, MAX_BYTES = 16384, DAY = 864e5, READ_BATCH = 16;

const hintPath = (topicId, writer, device) => `${HINTS_ROOT_OF()}/${topicId}--${writer}--${device}.json`;
// Canonical ISO time (the journal's rule), never more than a day ahead of this device's clock.
function canonicalTime(value, now = Date.now()) {
  try { return typeof value === "string" && new Date(value).toISOString() === value && Date.parse(value) <= now + DAY; } catch { return false; }
}
// Strict: exactly these keys and types, a point (from === to, empty quote) or a range whose quote is its length.
function validateHint(value, name = "") {
  const fail = () => { throw new Error("Invalid comment position hint."); };
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== KEYS) fail();
  if (value.schema !== 1 || !UUID.test(value.topicId) || !LOGIN.test(value.writer) || !DEVICE.test(value.device) || !SOURCES.has(value.source) || !canonicalTime(value.at)) fail();
  if (!safePath(value.path) || !(value.documentKey === "" || UUID.test(value.documentKey)) || ![value.documentHash, value.textHash, value.anchorHash].every(hash => HASH.test(hash))) fail();
  if (!Number.isInteger(value.from) || !Number.isInteger(value.to) || value.from < 0 || value.to < value.from || value.to > MAX_OFFSET) fail();
  if (["quote", "prefix", "suffix"].some(key => typeof value[key] !== "string" || value[key].includes("\0"))) fail();
  if (value.quote.length > MAX_QUOTE || value.prefix.length > CONTEXT || value.suffix.length > CONTEXT || value.to - value.from !== value.quote.length) fail();
  if (name) { const match = FILE.exec(name); if (!match || match[1] !== value.topicId || match[2] !== value.writer || match[3] !== value.device) fail(); }
  return value;
}
// A hint for offsets `from`..`to` of the LF-normalized, BOM-free text of `raw`, for the thread whose anchor is `anchor`;
// null when the note or the passage is too long to keep (such notes simply get no hints).
function makeHint({ topicId, writer, device, source = "mapped", anchor, path, documentKey = "", raw, from, to, at = new Date().toISOString() }) {
  const text = normalized(raw);
  if (text.length > MAX_OFFSET || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > text.length || to - from > MAX_QUOTE) return null;
  try {
    return validateHint({ schema: 1, topicId, writer, device, source, anchorHash: anchorHash(anchor), at, path, documentKey, documentHash: digest(raw), textHash: digest(text), from, to,
      quote: text.slice(from, to), prefix: text.slice(Math.max(0, from - CONTEXT), from), suffix: text.slice(to, to + CONTEXT) });
  } catch { return null; }
}
const fileName = path => {
  const root = HINTS_ROOT_OF();
  return typeof path === "string" && path.length > root.length && within(path, root) ? path.slice(root.length + 1) : "";
};
async function ensureDir(adapter, folder) {
  if (await adapter.exists(folder)) return;
  let current = "";
  for (const part of String(folder).split("/").filter(Boolean)) {
    current = current ? `${current}/${part}` : part;
    if (!await adapter.exists(current)) { try { await adapter.mkdir(current); } catch { /* Created meanwhile. */ } }
  }
}

// The hints of the vault, kept in memory and updated from vault events. `onChange` runs after any change.
class AnchorHints {
  constructor(app, { onChange = () => {} } = {}) {
    this.app = app; this.onChange = onChange; this.byTopic = new Map(); this.loading = null; this.disposed = false;
    this.epoch = 0;
    // Reads of one file may finish out of order: only the newest started read may store its result.
    this.generations = new Map();
    // A counter per thread that moves whenever one of its hints changes, so the service re-resolves only those threads.
    this.revisions = new Map();
  }
  get adapter() { return this.app.vault.adapter; }
  // Hints of one thread (resolveAnchor orders them).
  get(topicId) { return [...(this.byTopic.get(topicId)?.values() || [])]; }
  revision(topicId) { return this.revisions.get(topicId) || 0; }
  bump(topicId) { this.revisions.set(topicId, this.revision(topicId) + 1); }
  set(name, hint) {
    if (!this.byTopic.has(hint.topicId)) this.byTopic.set(hint.topicId, new Map());
    const files = this.byTopic.get(hint.topicId), old = files.get(name);
    if (old && JSON.stringify(old) === JSON.stringify(hint)) return false;
    files.set(name, hint); this.bump(hint.topicId); return true;
  }
  drop(name) {
    const match = FILE.exec(name), files = match && this.byTopic.get(match[1]);
    if (!files?.delete(name)) return false;
    if (!files.size) this.byTopic.delete(match[1]);
    this.bump(match[1]);
    return true;
  }
  /** Drop cached hint state so the next load scans the current store layout cleanly. */
  reset() {
    this.epoch++; this.byTopic.clear(); this.revisions.clear(); this.generations.clear(); this.loading = null;
  }
  // Reads every hint once, a few files at a time; later changes arrive through `changed`.
  load() {
    if (!this.loading) {
      const epoch = this.epoch;
      this.loading = (async () => {
        if (this.disposed || this.epoch !== epoch || !await this.adapter.exists(HINTS_ROOT_OF())) return;
        const files = ((await this.adapter.list(HINTS_ROOT_OF())).files || []).filter(path => FILE.test(fileName(path)));
        for (let index = 0; index < files.length && !this.disposed && this.epoch === epoch; index += READ_BATCH) await Promise.all(files.slice(index, index + READ_BATCH).map(path => this.read(path, false)));
        if (!this.disposed && this.epoch === epoch) this.onChange();
      })().catch(() => { if (this.epoch === epoch) this.loading = null; });
    }
    return this.loading;
  }
  // An oversized, invalid, unreadable or orphan-named file is ignored (and forgotten if it held a hint before).
  async read(path, notify = true) {
    const name = fileName(path), epoch = this.epoch;
    if (!FILE.test(name) || this.disposed) return;
    const generation = (this.generations.get(name) || 0) + 1;
    this.generations.set(name, generation);
    let hint = null;
    try {
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      const stat = typeof this.adapter.stat === "function" ? await this.adapter.stat(path) : null;
      if (stat && !(stat.size <= MAX_BYTES)) throw new Error("Hint too large.");
      const raw = await this.adapter.read(path);
      if (raw.length > MAX_BYTES) throw new Error("Hint too large.");
      hint = validateHint(JSON.parse(raw), name);
    } catch { hint = null; }
    if (this.disposed || this.epoch !== epoch || this.generations.get(name) !== generation) return;
    const changed = hint ? this.set(name, hint) : this.drop(name);
    if (changed && notify) this.onChange();
  }
  // Vault events: create, modify, delete, rename (with the old path).
  changed(path, removed = false) {
    const name = fileName(path);
    if (!FILE.test(name) || this.disposed) return;
    if (removed) { this.generations.set(name, (this.generations.get(name) || 0) + 1); if (this.drop(name)) this.onChange(); return; }
    void this.read(path);
  }
  // Replaces this device's hint of a thread. The text goes to a temporary name first (`*.tmp` stays out of Git), then
  // replaces the file in one rename, so a reader never sees half a hint.
  async write(hint) {
    validateHint(hint);
    const adapter = this.adapter, path = hintPath(hint.topicId, hint.writer, hint.device), text = `${JSON.stringify(hint, null, 2)}\n`;
    const base = adapter.getBasePath?.();
    assertPhysicalPath(base, path);
    await ensureDir(adapter, HINTS_ROOT_OF());
    let written = false;
    if (base) {
      // Obsidian's adapter.rename refuses an existing target; the file system replaces it atomically (also on Windows).
      try {
        const fs = require("node:fs"), paths = require("node:path"), target = paths.join(base, ...path.split("/")), temporary = `${target}.tmp`;
        await fs.promises.mkdir(paths.dirname(target), { recursive: true });
        await fs.promises.writeFile(temporary, text, "utf8");
        try { await fs.promises.rename(temporary, target); written = true; }
        finally { if (!written) await fs.promises.rm(temporary, { force: true }).catch(() => {}); }
      } catch { written = false; }
    }
    if (!written) await adapter.write(path, text);
    const name = fileName(path);
    this.generations.set(name, (this.generations.get(name) || 0) + 1);
    this.set(name, hint);
    return path;
  }
  // Removes one hint file: this device's own when it no longer serves, or any device's under the service's clean-up rules
  // (comments.js cleanHints).
  async remove(topicId, writer, device, { notify = true } = {}) {
    const path = hintPath(topicId, writer, device), name = fileName(path);
    assertPhysicalPath(this.adapter.getBasePath?.(), path);
    this.generations.set(name, (this.generations.get(name) || 0) + 1);
    if (await this.adapter.exists(path)) await this.adapter.remove(path);
    const dropped = this.drop(name);
    if (dropped && notify) this.onChange();
    return dropped;
  }
  dispose() { this.disposed = true; this.epoch++; this.byTopic.clear(); this.revisions.clear(); this.generations.clear(); this.loading = null; }
}
module.exports = { AnchorHints, hintPath, validateHint, makeHint, canonicalTime };
// Read at access time: the place follows the vault's store layout.
Object.defineProperty(module.exports, "HINTS_ROOT", { get: HINTS_ROOT_OF, enumerable: true });
