"use strict";
// The start of the store. A vault without Orbit/store.json gets the store when the record service starts: the folder
// Orbit/, its README.md (store-pages.js) and, last, the marker store.json. Before that first creation on a device,
// settled() waits for Obsidian Sync, so a second device of the person receives the store instead of creating its own.
const { place, markerText } = require("../../../core/store-layout");
const { storeReadme } = require("../../../core/store-pages");
const { serialize } = require("../../../core/properties");

const pad = value => String(value).padStart(2, "0");
// Today's local date, YYYY-MM-DD.
const localDate = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

// Creates a folder and the folders above it where they are missing.
async function ensureFolder(adapter, path) {
  let current = "";
  for (const part of String(path).split("/").filter(Boolean)) {
    current = current ? `${current}/${part}` : part;
    if (await adapter.exists(current)) continue;
    try { await adapter.mkdir(current); } catch (error) { if (!await adapter.exists(current)) throw error; }
  }
}

// Creates the store when the vault has none: Orbit/, Orbit/README.md (unless a file has that name already) and then the
// marker. A vault with Orbit/store.json has its store and is left as it is. Resolves with whether it created the store.
async function ensureStore(app, { today = localDate } = {}) {
  const adapter = app.vault.adapter;
  if (await adapter.exists(place("marker"))) return false;
  await ensureFolder(adapter, place("root"));
  if (!await adapter.exists(place("readme"))) {
    const date = today();
    await adapter.write(place("readme"), `${serialize({ added: date, updated: date, workspace: "agent" })}\n${storeReadme()}`);
  }
  await adapter.write(place("marker"), markerText());
  return true;
}

// While Obsidian Sync is set up for the vault and this device has no store yet, the start waits until Sync has connected
// and has nothing left to download, or until the marker arrives: at most MAX_WAIT_MS, and FALLBACK_MS when Sync's state
// cannot be read (it is not a public interface). Without Obsidian Sync, or with the marker here, it returns at once.
// It never rejects: a failure goes to `report` and the start goes on.
const MAX_WAIT_MS = 60000, FALLBACK_MS = 20000, SETTLE_MS = 3000, STEP_MS = 1000;
async function waitForSync(app, clock, sleep) {
  const sync = app?.internalPlugins?.plugins?.sync, adapter = app?.vault?.adapter;
  if (!sync?.enabled || !sync.instance?.vaultId || typeof adapter?.exists !== "function") return;
  const marker = place("marker"), started = clock();
  while (clock() - started < MAX_WAIT_MS) {
    if (await adapter.exists(marker)) return;
    const state = sync.instance, waited = clock() - started;
    const readable = state && typeof state.ready === "boolean" && Array.isArray(state.newServerFiles);
    if (readable ? waited >= SETTLE_MS && state.ready && state.initial !== true && state.newServerFiles.length === 0 : waited >= FALLBACK_MS) return;
    await sleep(STEP_MS);
  }
}
function settled(app, { clock = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), report = null } = {}) {
  return Promise.resolve().then(() => waitForSync(app, clock, sleep)).catch(error => {
    try { report?.(error); } catch { /* The start goes on in any case. */ }
  });
}

module.exports = { settled, ensureStore, ensureFolder, localDate };
