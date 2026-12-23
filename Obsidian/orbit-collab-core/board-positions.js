"use strict";

const { place } = require("../orbit-core/collab/store-layout");
const { armTimer, clearTimers } = require("../orbit-core/runtime/timers");
const { assertPhysicalPath, statMtimeMs, within } = require("../orbit-core/storage/vault-paths");
const { deviceIdOf } = require("./account-state");
const { stable } = require("./history-record");
const {
  MAX_NODES, fileName, fileOwner, fold: foldLayout, merge: mergeLayout, node: layoutNode, parse: parseLayout, serialize: serializeLayout,
} = require("./board-layout");

const fail = (msg, code) => { throw Object.assign(new Error(msg), code && { code }); };
const stampOf = stat => { const ms = statMtimeMs(stat); return ms > 0 ? `${stat.size}:${ms}` : ""; };

class BoardPositions {
  constructor(workspace) {
    Object.assign(this, {
      workspace, boardRevision: 0, boardKey: "", boardLists: new Map(), boardListing: null, boardGeneration: 0,
      boardQueue: Promise.resolve(), boardTimer: null,
    });
  }
  dispose() { clearTimers(this, "boardTimer"); }

  boardFolder() { return `${place("boards")}/default`; }
  async boardLayout() { const nodes = await this.foldBoardFiles(); this.noteBoardFold(nodes); return { nodes, revision: this.boardRevision }; }
  noteBoardFold(nodes) {
    const key = stable(nodes);
    if (key === this.boardKey) return false;
    this.boardKey = key;
    this.boardRevision++;
    return true;
  }
  async foldBoardFiles(onUnreadable) {
    const adapter = this.workspace.adapter, folder = this.boardFolder(), lists = [], cache = this.boardLists;
    const generation = this.boardGeneration;
    const files = this.boardListing || (await adapter.exists(folder) ? (await adapter.list(folder)).files : []);
    if (generation === this.boardGeneration) this.boardListing = files;
    const listed = new Set(files);
    for (const file of files) {
      const stat = this.workspace.fileAt(file)?.stat;
      const rel = file.startsWith(`${folder}/`) ? file.slice(folder.length + 1) : file.slice(file.lastIndexOf("/") + 1);
      if (!fileOwner(rel) || (stat?.size || 0) > 4194304) continue;
      const stamp = stampOf(stat), cached = cache.get(file);
      if (cached && (cached.written || (stamp && cached.stamp === stamp))) { lists.push(cached.list); continue; }
      assertPhysicalPath(adapter.getBasePath?.(), file);
      try {
        const list = parseLayout(await adapter.read(file));
        if (generation === this.boardGeneration) cache.set(file, { stamp, list });
        lists.push(list);
      } catch (err) {
        cache.delete(file);
        this.boardListing = null;
        onUnreadable?.(err);
      }
    }
    for (const f of [...cache.keys()]) if (!listed.has(f)) cache.delete(f);
    return foldLayout(lists, { now: Date.now() });
  }
  setBoardLayout({ nodes } = {}) {
    const actor = this.workspace.actor;
    const run = this.boardQueue.then(async () => {
      this.workspace.assertActor(actor);
      await this.workspace.indexReady();
      this.workspace.assertActor(actor);
      if (!Array.isArray(nodes) || nodes.length > MAX_NODES || nodes.some(i => !layoutNode(i))) {
        fail("Provide nodes as a list of { id, x, y, at }: a task id, two finite numbers and an ISO time.", "INVALID_ARGUMENT");
      }
      const device = deviceIdOf(this.workspace.app) || fail("This device has no Orbit device ID yet. Reload Orbit Identity, then move the card again.");
      const adapter = this.workspace.adapter, folder = this.boardFolder(), p = `${folder}/${fileName(actor, device)}`;
      assertPhysicalPath(adapter.getBasePath?.(), p);
      if (nodes.length) await this.workspace.ensureFolder(folder);
      this.workspace.assertActor(actor);
      const before = await adapter.exists(p) ? await adapter.read(p) : "";
      const generation = this.boardGeneration, conflicts = [];
      const guarded = nodes.some(n => n.base !== undefined);
      if (guarded) this.boardListing = null;
      const peers = await this.foldBoardFiles(guarded ? err => { throw err; } : undefined);
      if (guarded && generation !== this.boardGeneration) fail("The whiteboard changed while Orbit was reading it.");
      const exists = this.workspace.existenceCheck();
      const text = serializeLayout(mergeLayout(parseLayout(before), nodes, exists, {
        peers, now: Date.now(), onConflict: (id, current) => conflicts.push({ id, current }),
      }));
      this.workspace.assertActor(actor);
      if (text !== before) {
        await adapter.write(p, text);
        this.boardLists.set(p, { stamp: "", list: parseLayout(text), written: true });
        if (!this.boardListing?.includes(p)) this.boardListing = null;
      }
      await this.boardLayoutChanged();
      return { path: p, changed: text !== before, ...(conflicts.length ? { conflicts } : {}) };
    });
    this.boardQueue = run.catch(() => {});
    return run;
  }
  async boardLayoutChanged() { if (!this.workspace.disposed && this.noteBoardFold(await this.foldBoardFiles())) this.workspace.app.workspace.trigger("orbit-board-layout:changed"); }
  boardFileChanged(p) {
    if (this.workspace.disposed || typeof p !== "string" || !within(p, place("boards"))) return;
    this.boardGeneration++;
    this.boardListing = null;
    this.boardLists.delete(p);
    armTimer(this, "boardTimer", 300, () => { void this.boardLayoutChanged().catch(() => {}); });
  }
}

module.exports = { BoardPositions };
