"use strict";

const { computeChanges } = require("../../../../orbit-core/collab/changes");
const { normalize } = require("../../../../orbit-core/collab/excerpt");
const { TextCache } = require("./history-cache");

const RECOVERY = "recovery";
const STORE = "backups", INDEX = "path", TEXT_MAX = 1048576;

const recoveryId = (ts, order) => `recovery:${ts}${order ? `.${order}` : ""}`;

function fingerprint(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) { hash ^= text.charCodeAt(index); hash = Math.imul(hash, 0x01000193) >>> 0; }
  return `${text.length}:${hash.toString(16)}`;
}

function recoveryPlugin(app) {
  const plugins = app?.internalPlugins;
  if (typeof plugins?.getEnabledPluginById !== "function") return { state: "absent" };
  let recovery = null;
  try { recovery = plugins.getEnabledPluginById("file-recovery"); } catch { recovery = null; }
  if (!recovery) return { state: "absent" };
  const db = recovery.db;
  if (!db) return { state: "unavailable" };
  if (typeof db.transaction !== "function") return { state: "unsupported" };
  return { state: "ok", db };
}

function readIndex(db, mode = "readonly") {
  const transaction = db.transaction(STORE, mode), store = transaction?.store, index = typeof store?.index === "function" ? store.index(INDEX) : null;
  if (!index || (typeof index.openCursor !== "function" && typeof index.getAll !== "function")) throw Object.assign(new Error("File recovery's store changed."), { code: "ORBIT_RECOVERY_UNSUPPORTED" });
  return { store, index };
}

function snapshotCommits(snapshots) {
  return snapshots.map((snapshot, order) => ({ sha: snapshot.id, parents: order ? [snapshots[order - 1].id] : [], at: snapshot.ts, login: RECOVERY, message: "",
    paths: [{ status: order ? "M" : "A", path: snapshot.path, oldPath: order ? snapshot.path : "" }] }));
}

class RecoverySource {
  constructor(app) { this.app = app; this.keys = new Map(); this.texts = new TextCache(); this.reading = new Map(); this.disposed = false; }
  async snapshots(db, path) {
    const { index } = readIndex(db), found = [];
    const add = (key, value) => {
      if (!value || typeof value.data !== "string" || !Number.isFinite(value.ts) || value.path !== path) return;
      found.push({ key, ts: value.ts, path, print: fingerprint(value.data), large: value.data.length > TEXT_MAX });
    };
    if (typeof index.openCursor === "function") {
      for (let cursor = await index.openCursor(path); cursor && !this.disposed; cursor = await cursor.continue()) add(cursor.primaryKey, cursor.value);
    } else {
      for (const value of await index.getAll(path)) add(null, value);
    }
    found.sort((a, b) => a.ts - b.ts);
    const kept = [];
    for (const snapshot of found) if (!kept.length || kept.at(-1).print !== snapshot.print) kept.push(snapshot);
    const seen = new Map();
    for (const snapshot of kept) { const order = seen.get(snapshot.ts) || 0; seen.set(snapshot.ts, order + 1); snapshot.id = recoveryId(snapshot.ts, order); }
    return kept;
  }
  async history(path, limit) {
    const found = recoveryPlugin(this.app);
    if (found.state !== "ok") return { changes: [], full: false, revision: "", state: found.state };
    let snapshots;
    try { snapshots = await this.snapshots(found.db, path); } catch (error) { return { changes: [], full: false, revision: "", state: error?.code === "ORBIT_RECOVERY_UNSUPPORTED" ? "unsupported" : "failed" }; }
    const recent = snapshots.slice(-limit);
    for (const snapshot of recent) this.keys.set(snapshot.id, snapshot);
    const changes = computeChanges(snapshotCommits(recent), path).map(change => ({ ...change, editor: RECOVERY }));
    return { changes, full: snapshots.length > limit, revision: recent.at(-1)?.id || "", state: "ok" };
  }
  text(id) {
    const cached = this.texts.get(id);
    if (cached) return Promise.resolve(cached);
    if (!this.reading.has(id)) this.reading.set(id, this.fetch(id).finally(() => this.reading.delete(id)));
    return this.reading.get(id);
  }
  async fetch(id) {
    const snapshot = this.keys.get(id), found = recoveryPlugin(this.app);
    if (!snapshot || found.state !== "ok") return { missing: true };
    if (snapshot.large) return { tooLarge: true };
    try {
      const { store, index } = readIndex(found.db);
      let value = null;
      if (snapshot.key !== null && typeof store.get === "function") value = await store.get(snapshot.key);
      else value = (await index.getAll(snapshot.path)).find(item => item?.ts === snapshot.ts && typeof item.data === "string" && fingerprint(item.data) === snapshot.print) || null;
      if (!value || typeof value.data !== "string" || fingerprint(value.data) !== snapshot.print) return { missing: true };
      return this.texts.set(id, { text: normalize(value.data) });
    } catch { return { missing: true }; }
  }
  dispose() { this.disposed = true; this.keys.clear(); this.texts.clear(); this.reading.clear(); }
}

module.exports = { RecoverySource, RECOVERY, recoveryId, recoveryPlugin, snapshotCommits, fingerprint };
