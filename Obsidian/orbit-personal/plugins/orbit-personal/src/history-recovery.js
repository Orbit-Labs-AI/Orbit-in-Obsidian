"use strict";
const { changesOf } = require("./history-changes");
const { normalize } = require("../../../../orbit-core/collab/excerpt");
const { TextCache } = require("./history-cache");

const RECOVERY = "recovery", STORE = "backups", INDEX = "path", TEXT_MAX = 1048576;
const recoveryId = (ts, order) => `recovery:${ts}${order ? `.${order}` : ""}`;
const fitsText = text => Buffer.byteLength(String(text || ""), "utf8") <= TEXT_MAX;
function fingerprint(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${text.length}:${h.toString(16)}`;
}
function recoveryPlugin(app) {
  const plugins = app?.internalPlugins;
  if (typeof plugins?.getEnabledPluginById !== "function") return { state: "absent" };
  let recovery = null;
  try { recovery = plugins.getEnabledPluginById("file-recovery"); } catch { recovery = null; }
  if (!recovery) return { state: "absent" };
  if (!recovery.db) return { state: "unavailable" };
  return typeof recovery.db.transaction === "function" ? { state: "ok", db: recovery.db } : { state: "unsupported" };
}
function readIndex(db, mode = "readonly") {
  const store = db.transaction(STORE, mode)?.store, index = typeof store?.index === "function" ? store.index(INDEX) : null;
  if (!index || (typeof index.openCursor !== "function" && typeof index.getAll !== "function")) throw Object.assign(new Error("File recovery's store changed."),
    { code: "ORBIT_RECOVERY_UNSUPPORTED" });
  return { store, index };
}
const snapshotCommits = list => list.map((s, i) => ({ sha: s.id, parents: i ? [list[i - 1].id] : [], at: s.ts, login: RECOVERY, message: "",
  paths: [{ status: i ? "M" : "A", path: s.path, oldPath: i ? s.path : "" }] }));

class RecoverySource {
  constructor(app) { Object.assign(this, { app, keys: new Map(), texts: new TextCache(), reading: new Map(), disposed: false }); }
  async snapshots(db, path) {
    const { index } = readIndex(db), found = [];
    const add = (key, v) => {
      if (!v || typeof v.data !== "string" || !Number.isFinite(v.ts) || v.path !== path) return;
      found.push({ key, ts: v.ts, path, print: fingerprint(v.data), large: !fitsText(v.data) });
    };
    if (typeof index.openCursor === "function") {
      for (let c = await index.openCursor(path); c && !this.disposed; c = await c.continue()) add(c.primaryKey, c.value);
      }
    else for (const v of await index.getAll(path)) add(null, v);
    found.sort((a, b) => a.ts - b.ts);
    const kept = [], seen = new Map();
    for (const s of found) if (!kept.length || kept.at(-1).print !== s.print) kept.push(s);
    for (const s of kept) { const n = seen.get(s.ts) || 0; seen.set(s.ts, n + 1); s.id = recoveryId(s.ts, n); }
    return kept;
  }
  async history(path, limit, { apart = false } = {}) {
    const found = recoveryPlugin(this.app);
    if (found.state !== "ok") return { changes: [], full: false, revision: "", state: found.state };
    let list;
    try { list = await this.snapshots(found.db, path);
    } catch (error) {
      return {
        changes: [], full: false, revision: "", state: error?.code === "ORBIT_RECOVERY_UNSUPPORTED" ? "unsupported" : "failed" };
        }
    const recent = list.slice(-limit);
    for (const s of recent) this.keys.set(s.id, s);
    return { changes: changesOf(snapshotCommits(recent), path, { apart }).map(c => ({ ...c, editor: RECOVERY })), full: list.length > limit,
      revision: recent.at(-1)?.id || "", state: "ok" };
  }
  text(id) {
    const cached = this.texts.get(id);
    if (cached) return Promise.resolve(cached);
    if (!this.reading.has(id)) this.reading.set(id, this.fetch(id).finally(() => this.reading.delete(id)));
    return this.reading.get(id);
  }
  async fetch(id) {
    const s = this.keys.get(id), found = recoveryPlugin(this.app);
    if (!s || found.state !== "ok") return { missing: true };
    if (s.large) return { tooLarge: true };
    try {
      const { store, index } = readIndex(found.db);
      const v = s.key !== null && typeof store.get === "function"
        ? await store.get(s.key)
        : (await index.getAll(s.path)).find(x => x?.ts === s.ts && typeof x.data === "string" && fingerprint(x.data) === s.print) || null;
      if (!v || typeof v.data !== "string" || fingerprint(v.data) !== s.print) return { missing: true };
      return this.texts.set(id, { text: normalize(v.data) });
    } catch { return { missing: true }; }
  }
  dispose() { this.disposed = true; this.keys.clear(); this.texts.clear(); this.reading.clear(); }
}
module.exports = { RecoverySource, RECOVERY, recoveryId, recoveryPlugin, snapshotCommits, fingerprint, fitsText };
