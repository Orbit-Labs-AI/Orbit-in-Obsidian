"use strict";
const { changesOf } = require("./history-changes");
const { normalize } = require("../../../../orbit-core/collab/excerpt");
const { TextCache } = require("./history-cache");

const SYNC = "sync", PAGES_MAX = 20, TEXT_MAX = 1048576, LIST_TTL_MS = 60000;
const METHODS = Object.freeze(["getRemoteVaultId", "getHistory", "getContentForVersion"]);
const syncId = uid => `sync:${uid}`;
const validUid = uid => (typeof uid === "string" && uid.length > 0 && uid.length <= 200 && !/[\0\r\n]/.test(uid)) || (Number.isSafeInteger(uid) && uid >= 0);
const validItem = item => Boolean(item) && typeof item === "object" && validUid(item.uid) && Number.isFinite(item.ts) && typeof item.path === "string" && item.path.length > 0;

function syncPlugin(app) {
  const plugins = app?.internalPlugins;
  if (typeof plugins?.getEnabledPluginById !== "function") return { state: "absent" };
  let sync = null;
  try { sync = plugins.getEnabledPluginById("sync"); } catch { sync = null; }
  if (!sync) return { state: "absent" };
  if (METHODS.some(n => typeof sync[n] !== "function")) return { state: "unsupported" };
  let remote = null;
  try { remote = sync.getRemoteVaultId(); } catch { remote = null; }
  return remote ? { state: "ok", sync } : { state: "not-connected" };
}
function versionCommits(items) {
  const commits = [];
  let prev = null, gap = false;
  for (const item of [...items].sort((a, b) => a.ts - b.ts)) {
    if (item.deleted) { gap = true; continue; }
    if (item.relatedpath) continue;
    const status = !prev || gap ? "A" : prev.path !== item.path ? "R" : "M";
    commits.push({ sha: syncId(item.uid), parents: status === "A" ? [] : [syncId(prev.uid)], at: item.ts, login: SYNC, message: "", paths: [{ status,
      path: item.path, oldPath: status === "A" ? "" : prev.path }] });
    prev = item; gap = false;
  }
  return commits;
}

class SyncSource {
  constructor(app, { now = Date.now } = {}) {
    Object.assign(this, { app, now, lists: new Map(), uids: new Map(), texts: new TextCache(), reading: new Map(), disposed: false });
  }
  async list(sync, path, limit) {
    const cached = this.lists.get(path);
    if (cached && cached.limit >= limit && this.now() - cached.at < LIST_TTL_MS) return cached;
    const items = [], seen = new Set(), seenPaths = new Set([path]);
    let at = path, last = null, more = true, pages = 0, failed = false;
    while (more && items.length < limit && pages < PAGES_MAX && !this.disposed) {
      let page;
      try { page = await sync.getHistory(at, last); } catch { failed = true; break; }
      pages++;
      const list = Array.isArray(page?.items) ? page.items.filter(item => validItem(item) && !seen.has(String(item.uid))) : [];
      if (!list.length) break;
      const cut = list.findIndex(item => item.relatedpath && !item.deleted);
      const taken = cut === -1 ? list : list.slice(0, cut + 1);
      for (const item of taken) { seen.add(String(item.uid)); items.push(item); }
      const tail = taken.at(-1);
      const nextAt = typeof tail.relatedpath === "string" && tail.relatedpath ? tail.relatedpath : tail.path;
      if (cut !== -1 && seenPaths.has(nextAt)) { more = false; break; }
      seenPaths.add(nextAt);
      more = page?.more === true || cut !== -1;
      last = tail.uid; at = nextAt;
    }
    const result = { at: this.now(), limit, items, failed, more: more && items.length >= limit };
    if (!failed) this.lists.set(path, result);
    return result;
  }
  async history(path, limit, { apart = false } = {}) {
    const found = syncPlugin(this.app);
    if (found.state !== "ok") return { changes: [], full: false, revision: "", state: found.state };
    const listed = await this.list(found.sync, path, limit);
    for (const item of listed.items) this.uids.set(syncId(item.uid), item.uid);
    const changes = changesOf(versionCommits(listed.items), path, { apart }).map(c => ({ ...c, editor: SYNC }));
    return { changes, full: listed.more, revision: listed.items[0] ? String(listed.items[0].uid) : "", state: listed.failed ? (changes.length ? "partial" : "failed") : "ok" };
  }
  text(id) {
    const cached = this.texts.get(id);
    if (cached) return Promise.resolve(cached);
    if (!this.reading.has(id)) this.reading.set(id, this.fetch(id).finally(() => this.reading.delete(id)));
    return this.reading.get(id);
  }
  async fetch(id) {
    const found = syncPlugin(this.app);
    if (found.state !== "ok" || !this.uids.has(id)) return { missing: true };
    let buf;
    try { buf = await found.sync.getContentForVersion(this.uids.get(id)); } catch { return { missing: true }; }
    const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf) : ArrayBuffer.isView(buf) ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : null;
    if (!bytes) return { missing: true };
    return this.texts.set(id, bytes.byteLength > TEXT_MAX ? { tooLarge: true } : { text: normalize(new TextDecoder("utf-8").decode(bytes)) });
  }
  forget(path) { this.lists.delete(path); }
  dispose() { this.disposed = true; this.lists.clear(); this.texts.clear(); this.uids.clear(); this.reading.clear(); }
}
module.exports = { SyncSource, SYNC, METHODS, syncId, syncPlugin, versionCommits, validItem, TEXT_MAX };
