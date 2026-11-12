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

module.exports = { startLayout, ROOT };
