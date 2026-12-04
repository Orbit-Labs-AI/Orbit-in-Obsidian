"use strict";

const { digest, assertPhysicalPath } = require("./markdown");
const { commentPath, normalized, anchorHash } = require("./comment-anchor");
const { place, within } = require("./store-layout");

const HINTS_ROOT_OF = () => place("anchors");
const HASH = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/, DEVICE = /^[0-9a-f]{8}$/;
const FILE = /^([0-9a-f-]{36})--([a-z0-9-]{1,39})--([0-9a-f]{8})\.json$/;
const KEYS = "anchorHash,at,device,documentHash,documentKey,from,path,prefix,quote,schema,source,suffix,textHash,to,topicId,writer";
const SOURCES = new Set(["selected", "mapped", "confirmed"]);
const MAX_OFFSET = 1048576, MAX_QUOTE = 4000, CONTEXT = 64, MAX_BYTES = 16384, DAY = 864e5, READ_BATCH = 16;

const hintPath = (topicId, writer, device) => `${HINTS_ROOT_OF()}/${topicId}--${writer}--${device}.json`;
const isLowSurrogate = c => c >= 0xdc00 && c <= 0xdfff;
const isHighSurrogate = c => c >= 0xd800 && c <= 0xdbff;

function safeSlice(text, start, end) {
  let s = Math.max(0, start), e = Math.min(text.length, end);
  if (s > 0 && s < text.length && isLowSurrogate(text.charCodeAt(s)) && isHighSurrogate(text.charCodeAt(s - 1))) s++;
  if (e > s && e < text.length && isHighSurrogate(text.charCodeAt(e - 1)) && isLowSurrogate(text.charCodeAt(e))) e--;
  return text.slice(s, e);
}

function canonicalTime(value, now = Date.now()) {
  try { return typeof value === "string" && new Date(value).toISOString() === value && Date.parse(value) <= now + DAY; } catch { return false; }
}

function validateHint(value, name = "") {
  const fail = () => { throw new Error("Invalid comment position hint."); };
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== KEYS) fail();
  if (value.schema !== 1 || !UUID.test(value.topicId) || !LOGIN.test(value.writer) || !DEVICE.test(value.device) || !SOURCES.has(value.source) || !canonicalTime(value.at)) fail();
  if (!commentPath(value.path) || !(value.documentKey === "" || UUID.test(value.documentKey)) || ![value.documentHash, value.textHash, value.anchorHash].every(h => HASH.test(h))) fail();
  if (!Number.isInteger(value.from) || !Number.isInteger(value.to) || value.from < 0 || value.to < value.from || value.to > MAX_OFFSET) fail();
  if (["quote", "prefix", "suffix"].some(k => typeof value[k] !== "string" || value[k].includes("\0"))) fail();
  if (value.quote.length > MAX_QUOTE || value.prefix.length > CONTEXT || value.suffix.length > CONTEXT || value.to - value.from !== value.quote.length) fail();
  if (name) { const m = FILE.exec(name); if (!m || m[1] !== value.topicId || m[2] !== value.writer || m[3] !== value.device) fail(); }
  return value;
}

function makeHint({ topicId, writer, device, source = "mapped", anchor, path, documentKey = "", raw, from, to, at = new Date().toISOString() }) {
  const text = normalized(raw);
  if (text.length > MAX_OFFSET || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > text.length || to - from > MAX_QUOTE) return null;
  try {
    const hint = validateHint({
      schema: 1, topicId, writer, device, source, anchorHash: anchorHash(anchor), at, path, documentKey, documentHash: digest(raw), textHash: digest(text), from, to,
      quote: text.slice(from, to), prefix: safeSlice(text, from - CONTEXT, from), suffix: safeSlice(text, to, to + CONTEXT),
    });
    return Buffer.byteLength(`${JSON.stringify(hint, null, 2)}\n`, "utf8") <= MAX_BYTES ? hint : null;
  } catch { return null; }
}

const fileName = path => { const root = HINTS_ROOT_OF(); return typeof path === "string" && path.length > root.length && within(path, root) ? path.slice(root.length + 1) : ""; };

async function ensureDir(adapter, folder) {
  if (await adapter.exists(folder)) return;
  let cur = "";
  for (const part of String(folder).split("/").filter(Boolean)) {
    cur = cur ? `${cur}/${part}` : part;
    if (!await adapter.exists(cur)) { try { await adapter.mkdir(cur); } catch {} }
  }
}

class AnchorHints {
  constructor(app, { onChange = () => {}, onRemoved = () => {}, onError = () => {} } = {}) {
    Object.assign(this, { app, onChange, onRemoved, onError, byTopic: new Map(), loading: null, disposed: false, epoch: 0, version: 0, failed: false, generations: new Map(), revisions: new Map() });
  }
  get adapter() { return this.app.vault.adapter; }
  get(topicId) { return [...(this.byTopic.get(topicId)?.values() || [])]; }
  revision(topicId) { return this.revisions.get(topicId) || 0; }
  bump(topicId) { this.revisions.set(topicId, this.revision(topicId) + 1); this.version++; }
  set(name, hint) {
    let files = this.byTopic.get(hint.topicId);
    if (!files) this.byTopic.set(hint.topicId, files = new Map());
    const old = files.get(name);
    if (old && JSON.stringify(old) === JSON.stringify(hint)) return false;
    files.set(name, hint); this.bump(hint.topicId); return true;
  }
  drop(name) {
    const m = FILE.exec(name), files = m && this.byTopic.get(m[1]), hint = files?.get(name) || null;
    if (!hint) return null;
    files.delete(name);
    if (!files.size) this.byTopic.delete(m[1]);
    this.bump(m[1]);
    return hint;
  }
  reset() { this.epoch++; this.version++; this.byTopic.clear(); this.revisions.clear(); this.generations.clear(); this.loading = null; this.failed = false; }
  load() {
    if (!this.loading) {
      const epoch = this.epoch;
      this.loading = (async () => {
        if (this.disposed || this.epoch !== epoch || !await this.adapter.exists(HINTS_ROOT_OF())) return;
        const files = ((await this.adapter.list(HINTS_ROOT_OF())).files || []).filter(p => FILE.test(fileName(p)));
        for (let i = 0; i < files.length && !this.disposed && this.epoch === epoch; i += READ_BATCH) await Promise.all(files.slice(i, i + READ_BATCH).map(p => this.read(p, false)));
        if (!this.disposed && this.epoch === epoch) { this.failed = false; this.onChange(); }
      })().catch(error => { if (this.epoch === epoch && !this.disposed) { this.loading = null; this.failed = true; try { this.onError(error); } catch {} } });
    }
    return this.loading;
  }
  async read(path, notify = true) {
    const name = fileName(path), epoch = this.epoch;
    if (!FILE.test(name) || this.disposed) return;
    const gen = (this.generations.get(name) || 0) + 1;
    this.generations.set(name, gen);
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
    if (removed) {
      this.generations.set(name, (this.generations.get(name) || 0) + 1);
      const dropped = this.drop(name);
      if (!dropped) return;
      try { this.onRemoved(dropped); } finally { this.onChange(); }
      return;
    }
    void this.read(path);
  }
  async write(hint) {
    validateHint(hint);
    const adapter = this.adapter, path = hintPath(hint.topicId, hint.writer, hint.device), text = `${JSON.stringify(hint, null, 2)}\n`;
    if (Buffer.byteLength(text, "utf8") > MAX_BYTES) throw new Error("Hint too large.");
    const base = adapter.getBasePath?.();
    assertPhysicalPath(base, path);
    await ensureDir(adapter, HINTS_ROOT_OF());
    let written = false;
    if (base) {
      try {
        const fs = require("node:fs"), paths = require("node:path"), target = paths.join(base, ...path.split("/"));
        const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
        await fs.promises.mkdir(paths.dirname(target), { recursive: true });
        await fs.promises.writeFile(tmp, text, "utf8");
        try { await fs.promises.rename(tmp, target); written = true; }
        finally { if (!written) await fs.promises.rm(tmp, { force: true }).catch(() => {}); }
      } catch { written = false; }
    }
    if (!written) await adapter.write(path, text);
    const name = fileName(path);
    this.generations.set(name, (this.generations.get(name) || 0) + 1);
    this.set(name, hint);
    return path;
  }
  async remove(topicId, writer, device, { notify = true } = {}) {
    const path = hintPath(topicId, writer, device), name = fileName(path);
    assertPhysicalPath(this.adapter.getBasePath?.(), path);
    this.generations.set(name, (this.generations.get(name) || 0) + 1);
    const dropped = this.drop(name);
    try { if (await this.adapter.exists(path)) await this.adapter.remove(path); }
    catch (error) { if (dropped && !this.disposed) this.set(name, dropped); throw error; }
    if (dropped && notify) this.onChange();
    return Boolean(dropped);
  }
  dispose() { this.disposed = true; this.epoch++; this.version++; this.byTopic.clear(); this.revisions.clear(); this.generations.clear(); this.loading = null; }
}

module.exports = { AnchorHints, hintPath, validateHint, makeHint, canonicalTime };
Object.defineProperty(module.exports, "HINTS_ROOT", { get: HINTS_ROOT_OF, enumerable: true });
