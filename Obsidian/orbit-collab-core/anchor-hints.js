"use strict";

// Position hints: where a comment thread's passage is now, written by any member whose editor followed the text
// (R4, R7). The journal anchor is owner-only (core.js projects only the owner's comment events), so another member's
// edit could never move it; a hint can. Each thread and writer has one file, `<topicId>--<login>.json`, so two members
// never write the same file and Git never conflicts on it. Old builds ignore this folder. A hint is a resolve basis
// (comment-anchor.js resolveAnchor), never a journal record, and a bad one only ever costs a fallback to the anchor.
const { STORE, safePath, digest, assertPhysicalPath } = require("./markdown");
const { normalized } = require("./comment-anchor");

const HINTS_ROOT = `${STORE}/anchors`;
const HASH = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const FILE = /^([0-9a-f-]{36})--([a-z0-9-]{1,39})\.json$/;
const KEYS = "at,documentHash,documentKey,from,path,prefix,quote,schema,suffix,textHash,to,topicId,writer";
const MAX_OFFSET = 1048576, MAX_QUOTE = 4000, CONTEXT = 64;

const hintPath = (topicId, writer) => `${HINTS_ROOT}/${topicId}--${writer}.json`;
// Strict: exactly these keys and types, a point (from === to, empty quote) or a range whose quote is its length.
function validateHint(value, name = "") {
  const fail = () => { throw new Error("Invalid comment position hint."); };
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== KEYS) fail();
  if (value.schema !== 1 || !UUID.test(value.topicId) || !LOGIN.test(value.writer) || typeof value.at !== "string" || !Number.isFinite(Date.parse(value.at))) fail();
  if (!safePath(value.path) || !(value.documentKey === "" || UUID.test(value.documentKey)) || !HASH.test(value.documentHash) || !HASH.test(value.textHash)) fail();
  if (!Number.isInteger(value.from) || !Number.isInteger(value.to) || value.from < 0 || value.to < value.from || value.to > MAX_OFFSET) fail();
  if (["quote", "prefix", "suffix"].some(key => typeof value[key] !== "string" || value[key].includes("\0"))) fail();
  if (value.quote.length > MAX_QUOTE || value.prefix.length > CONTEXT || value.suffix.length > CONTEXT || value.to - value.from !== value.quote.length) fail();
  if (name) { const match = FILE.exec(name); if (!match || match[1] !== value.topicId || match[2] !== value.writer) fail(); }
  return value;
}
// A hint for offsets `from`..`to` of the LF-normalized, BOM-free text of `raw`; null when the passage is too long to keep.
function makeHint({ topicId, writer, path, documentKey = "", raw, from, to, at = new Date().toISOString() }) {
  const text = normalized(raw);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > text.length || to - from > MAX_QUOTE) return null;
  return validateHint({ schema: 1, topicId, writer, at, path, documentKey, documentHash: digest(raw), textHash: digest(text), from, to,
    quote: text.slice(from, to), prefix: text.slice(Math.max(0, from - CONTEXT), from), suffix: text.slice(to, to + CONTEXT) });
}
const fileName = path => typeof path === "string" && path.startsWith(`${HINTS_ROOT}/`) ? path.slice(HINTS_ROOT.length + 1) : "";

// The hints of the vault, kept in memory and updated from vault events. `onChange` runs after any change.
class AnchorHints {
  constructor(app, { onChange = () => {} } = {}) {
    this.app = app; this.onChange = onChange; this.byTopic = new Map(); this.loading = null; this.disposed = false;
  }
  get adapter() { return this.app.vault.adapter; }
  // Hints of one thread, newest first.
  get(topicId) { return [...(this.byTopic.get(topicId)?.values() || [])].sort((a, b) => b.at.localeCompare(a.at)); }
  set(hint) {
    if (!this.byTopic.has(hint.topicId)) this.byTopic.set(hint.topicId, new Map());
    const writers = this.byTopic.get(hint.topicId), old = writers.get(hint.writer);
    if (old && JSON.stringify(old) === JSON.stringify(hint)) return false;
    writers.set(hint.writer, hint); return true;
  }
  drop(name) {
    const match = FILE.exec(name), writers = match && this.byTopic.get(match[1]);
    if (!writers?.delete(match[2])) return false;
    if (!writers.size) this.byTopic.delete(match[1]);
    return true;
  }
  // Reads every hint once; later changes arrive through `changed`.
  load() {
    if (!this.loading) this.loading = (async () => {
      if (this.disposed || !await this.adapter.exists(HINTS_ROOT)) return;
      const listing = await this.adapter.list(HINTS_ROOT);
      for (const path of listing.files || []) await this.read(path, false);
      if (!this.disposed) this.onChange();
    })().catch(() => { this.loading = null; });
    return this.loading;
  }
  // An invalid, unreadable or orphan-named file is ignored (and forgotten if it held a hint before).
  async read(path, notify = true) {
    const name = fileName(path);
    if (!FILE.test(name) || this.disposed) return;
    let changed;
    try {
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      changed = this.set(validateHint(JSON.parse(await this.adapter.read(path)), name));
    } catch { changed = this.drop(name); }
    if (changed && notify && !this.disposed) this.onChange();
  }
  // Vault events: create, modify, delete, rename (with the old path).
  changed(path, removed = false) {
    const name = fileName(path);
    if (!FILE.test(name) || this.disposed) return;
    if (removed) { if (this.drop(name)) this.onChange(); return; }
    void this.read(path);
  }
  // Replaces this writer's hint of a thread. The text goes to a temporary name first (`*.tmp` stays out of Git), then
  // replaces the file in one rename, so a reader never sees half a hint.
  async write(hint) {
    validateHint(hint);
    const adapter = this.adapter, path = hintPath(hint.topicId, hint.writer), text = `${JSON.stringify(hint, null, 2)}\n`;
    const base = adapter.getBasePath?.();
    assertPhysicalPath(base, path);
    if (!await adapter.exists(HINTS_ROOT)) { try { await adapter.mkdir(HINTS_ROOT); } catch { /* Created meanwhile. */ } }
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
    this.set(hint);
    return path;
  }
  dispose() { this.disposed = true; this.byTopic.clear(); }
}
module.exports = { AnchorHints, HINTS_ROOT, hintPath, validateHint, makeHint };
