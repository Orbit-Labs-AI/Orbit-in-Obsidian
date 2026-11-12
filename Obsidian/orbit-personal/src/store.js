"use strict";
// Orbit Personal: where a new vault keeps the suite's records. Upstream starts a vault without a store in layout 1
// (Agent/collaboration/) and moves it to layout 2 (collaboration/ at the vault root, marked by store.json) only through
// a team migration that needs Orbit Sync. A personal vault has neither, so the record service marks layout 2 itself,
// before it resolves its first store path, when the vault holds no store at all. An existing store, in either layout,
// and a folder named "collaboration" that is not a store are left as they are.
const layout = require("@upstream/orbit-collab-core/store-layout");
const { ACCOUNT } = require("./account");

const ROOT = "Collaboration";
// The layout to start with; `indexed` is upstream's answer from Obsidian's index (layoutOf).
async function startLayout(app, indexed) {
  const fallback = () => indexed(app);
  try {
    const adapter = app?.vault?.adapter;
    if (typeof adapter?.list !== "function") return fallback();
    const names = ((await adapter.list("/"))?.folders || []).map(path => String(path).split("/").filter(Boolean).at(-1)).filter(Boolean);
    const found = names.find(name => name.toLowerCase() === layout.ROOT.toLowerCase());
    if (found) {
      if (!(await adapter.exists(`${found}/store.json`))) return fallback();
      layout.setStoreRoot(found);
      return 2;
    }
    if (await adapter.exists(layout.LEGACY_ROOT)) return fallback();
    await adapter.mkdir(ROOT);
    await adapter.write(`${ROOT}/store.json`, `${JSON.stringify({ schema: 1, layout: 2, from: layout.LEGACY_ROOT, movedBy: ACCOUNT, movedAt: new Date().toISOString() }, null, 2)}\n`);
    layout.setStoreRoot(ROOT);
    return 2;
  } catch (error) {
    console.error("Orbit Personal: the store's layout could not be prepared", error);
    return fallback();
  }
}

// Before the record service registers the account and creates the task folder. On a second device of the person those
// arrive through their sync; a device that creates its own first ends with two task lists and two ownership records of
// one folder. With Obsidian Sync set up for the vault, and while this device has no folder record of the account yet,
// the start therefore waits until Sync has connected and has nothing left to download: at most MAX_WAIT_MS, and
// FALLBACK_MS when Sync's state cannot be read (it is not a public interface). Every other case starts at once:
// no Obsidian Sync, or the folder record is here. Never rejects.
const MAX_WAIT_MS = 60000, FALLBACK_MS = 20000, SETTLE_MS = 3000, STEP_MS = 1000;
async function settled(app, { clock = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  try {
    const sync = app?.internalPlugins?.plugins?.sync, adapter = app?.vault?.adapter;
    if (!sync?.enabled || !sync.instance?.vaultId || typeof adapter?.exists !== "function") return;
    const started = clock();
    while (clock() - started < MAX_WAIT_MS) {
      // Looked up each time: the store's root and layout follow the vault while files arrive.
      const record = `${layout.storePath(await adapter.exists(layout.markerPath()) ? 2 : 1, "memberFolders")}/${ACCOUNT}.json`;
      if (await adapter.exists(record)) return;
      const state = sync.instance, waited = clock() - started;
      const readable = state && typeof state.ready === "boolean" && Array.isArray(state.newServerFiles);
      if (readable ? waited >= SETTLE_MS && state.ready && state.initial !== true && state.newServerFiles.length === 0 : waited >= FALLBACK_MS) return;
      await sleep(STEP_MS);
    }
  } catch (error) {
    console.error("Orbit Personal: could not wait for the sync", error);
  }
}

module.exports = { startLayout, settled, ROOT };
