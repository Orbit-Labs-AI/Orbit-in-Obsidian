"use strict";

const { digest } = require("../orbit-core/markdown/markdown");
const { assertPhysicalPath, atomicWriteFile, queueFileChange } = require("../orbit-core/storage/vault-paths");
const { commentPath, normalized, anchorHash, safeSlice, ANCHOR_CONTEXT: CONTEXT } = require("./comment-anchor");
const { place, within } = require("./store-layout");
const { removeRecord } = require("../orbit-core/collab/store-removals");

const HINTS_ROOT_OF = () => place("anchors");
const missingFolder = error => error?.code === "ENOENT" || /\bENOENT\b|no such file or directory/i.test(String(error?.message || ""));
const HASH = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const DEVICE = /^[0-9a-f]{8}$/;
const FILE = /^([0-9a-f-]{36})--([a-z0-9-]{1,39})--([0-9a-f]{8})\.json$/;
const KEYS = "anchorHash,at,device,documentHash,documentKey,from,path,prefix,quote,schema,source,suffix,textHash,to,topicId,writer";
const SOURCES = new Set(["selected", "mapped", "confirmed"]);
const MAX_OFFSET = 1048576;
const MAX_QUOTE = 4000;
const MAX_BYTES = 16384;
const DAY = 864e5;

const hintPath = (topicId, writer, device) => `${HINTS_ROOT_OF()}/${topicId}--${writer}--${device}.json`;

function canonicalTime(value, now = Date.now()) {
  try { return typeof value === "string" && new Date(value).toISOString() === value && Date.parse(value) <= now + DAY; }
  catch { return false; }
}

function validateHint(v, name = "") {
  const m = name ? FILE.exec(name) : null;
  const bad = !v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).sort().join(",") !== KEYS
    || v.schema !== 1 || !UUID.test(v.topicId) || !LOGIN.test(v.writer) || !DEVICE.test(v.device)
    || !SOURCES.has(v.source) || !canonicalTime(v.at) || !commentPath(v.path)
    || !(v.documentKey === "" || UUID.test(v.documentKey))
    || ![v.documentHash, v.textHash, v.anchorHash].every(h => HASH.test(h))
    || !Number.isInteger(v.from) || !Number.isInteger(v.to) || v.from < 0 || v.to < v.from || v.to > MAX_OFFSET
    || ["quote", "prefix", "suffix"].some(k => typeof v[k] !== "string" || v[k].includes("\0"))
    || v.quote.length > MAX_QUOTE || v.prefix.length > CONTEXT || v.suffix.length > CONTEXT || v.to - v.from !== v.quote.length
    || (name && (!m || m[1] !== v.topicId || m[2] !== v.writer || m[3] !== v.device));
  if (bad) throw new Error("Invalid comment position hint.");
  return v;
}

function makeHint({ topicId, writer, device, source = "mapped", anchor, path, documentKey = "", raw, from, to, at = new Date().toISOString() }) {
  const text = normalized(raw);
  if (text.length > MAX_OFFSET || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > text.length || to - from > MAX_QUOTE) return null;
  try {
    const hint = validateHint({
      schema: 1, topicId, writer, device, source, anchorHash: anchorHash(anchor), at, path, documentKey,
      documentHash: digest(raw), textHash: digest(text), from, to,
      quote: text.slice(from, to), prefix: safeSlice(text, from - CONTEXT, from), suffix: safeSlice(text, to, to + CONTEXT),
    });
    return Buffer.byteLength(`${JSON.stringify(hint, null, 2)}\n`, "utf8") <= MAX_BYTES ? hint : null;
  } catch { return null; }
}

const fileName = path => {
  const root = HINTS_ROOT_OF();
  return typeof path === "string" && path.length > root.length && within(path, root) ? path.slice(root.length + 1) : "";
};

class AnchorHints {
  constructor(app, { onChange = () => {}, onRemoved = () => {}, onError = () => {} } = {}) {
    Object.assign(this, {
      app, onChange, onRemoved, onError, byTopic: new Map(), loading: null, disposed: false,
      epoch: 0, version: 0, failed: false, generations: new Map(), revisions: new Map(),
    });
  }

  get adapter() { return this.app.vault.adapter; }
  get(topicId) { return [...(this.byTopic.get(topicId)?.values() || [])]; }
  revision(topicId) { return this.revisions.get(topicId) || 0; }
  bump(topicId) { this.revisions.set(topicId, this.revision(topicId) + 1); this.version++; }
  nextGen(name) { const g = (this.generations.get(name) || 0) + 1; this.generations.set(name, g); return g; }

  set(name, hint) {
    let files = this.byTopic.get(hint.topicId);
    if (!files) this.byTopic.set(hint.topicId, (files = new Map()));
    const old = files.get(name);
    if (old && JSON.stringify(old) === JSON.stringify(hint)) return false;
    files.set(name, hint);
    this.bump(hint.topicId);
    return true;
  }

  drop(name) {
    const m = FILE.exec(name), files = m && this.byTopic.get(m[1]), hint = files?.get(name) || null;
    if (!hint) return null;
    files.delete(name);
    if (!files.size) this.byTopic.delete(m[1]);
    this.bump(m[1]);
    return hint;
  }

  clearState() {
    this.epoch++;
    this.version++;
    this.byTopic.clear();
    this.revisions.clear();
    this.generations.clear();
    this.loading = null;
  }
  reset() { this.clearState(); this.failed = false; }

  load() {
    if (!this.loading) {
      const epoch = this.epoch;
      this.loading = (async () => {
        const root = HINTS_ROOT_OF();
        if (this.disposed || this.epoch !== epoch || !await this.adapter.exists(root)) return;
        const listed = await this.adapter.list(root).catch(error => { if (missingFolder(error)) return { files: [] }; throw error; });
        const files = (listed.files || []).filter(p => FILE.test(fileName(p)));
        for (let i = 0; i < files.length && !this.disposed && this.epoch === epoch; i += 16) {
          await Promise.all(files.slice(i, i + 16).map(p => this.read(p, false)));
        }
        if (!this.disposed && this.epoch === epoch) { this.failed = false; this.onChange(); }
      })().catch(error => {
        if (this.epoch === epoch && !this.disposed) {
          this.loading = null;
          this.failed = true;
          try { this.onError(error); } catch {}
        }
      });
    }
    return this.loading;
  }

  async read(path, notify = true) {
    const name = fileName(path), epoch = this.epoch;
    if (!FILE.test(name) || this.disposed) return;
    const gen = this.nextGen(name);
    let hint = null;
    try {
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      const stat = typeof this.adapter.stat === "function" ? await this.adapter.stat(path) : null;
      if (stat && !(stat.size <= MAX_BYTES)) throw new Error("Hint too large.");
      const raw = await this.adapter.read(path);
      if (Buffer.byteLength(raw, "utf8") > MAX_BYTES) throw new Error("Hint too large.");
      hint = validateHint(JSON.parse(raw), name);
    } catch { hint = null; }
    if (this.disposed || this.epoch !== epoch || this.generations.get(name) !== gen) return;
    if ((hint ? this.set(name, hint) : this.drop(name)) && notify) this.onChange();
  }

  changed(path, removed = false) {
    const name = fileName(path);
    if (!FILE.test(name) || this.disposed) return;
    if (!removed) { void this.read(path); return; }
    this.nextGen(name);
    const dropped = this.drop(name);
    if (dropped) try { this.onRemoved(dropped); } finally { this.onChange(); }
  }

  async write(hint, { current = () => true } = {}) {
    validateHint(hint);
    const path = hintPath(hint.topicId, hint.writer, hint.device), text = `${JSON.stringify(hint, null, 2)}\n`, epoch = this.epoch;
    if (Buffer.byteLength(text, "utf8") > MAX_BYTES) throw new Error("Hint too large.");
    const live = () => !this.disposed && this.epoch === epoch && current();
    if (await atomicWriteFile(this.adapter, path, text, { current: live }) === false) return null;
    if (!this.disposed && this.epoch === epoch) {
      const name = fileName(path);
      this.nextGen(name);
      this.set(name, hint);
    }
    return path;
  }

  remove(topicId, writer, device, { notify = true, current = () => true, expected } = {}) {
    const path = hintPath(topicId, writer, device), name = fileName(path), epoch = this.epoch;
    const get = () => this.byTopic.get(topicId)?.get(name);
    const prior = expected || get();
    return queueFileChange(path, async () => {
      assertPhysicalPath(this.adapter.getBasePath?.(), path);
      const exists = await this.adapter.exists(path);
      if (this.disposed || this.epoch !== epoch || prior !== get() || !current()) return false;
      this.nextGen(name);
      const dropped = this.drop(name);
      try { if (exists) await removeRecord(this.app, path); }
      catch (error) { if (dropped && !this.disposed && this.epoch === epoch && !get()) this.set(name, dropped); throw error; }
      if (dropped && notify) this.onChange();
      return Boolean(dropped);
    });
  }

  dispose() { this.disposed = true; this.clearState(); }
}

module.exports = { AnchorHints, hintPath, validateHint, makeHint, canonicalTime };
Object.defineProperty(module.exports, "HINTS_ROOT", { get: HINTS_ROOT_OF, enumerable: true });
