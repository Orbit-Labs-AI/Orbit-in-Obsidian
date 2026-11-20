"use strict";
// The start of the store. A vault without Orbit/store.json gets the store when the record service starts: the folder
// Orbit/, its README.md (store-pages.js) and, last, the marker store.json. Before that first creation on a device, and
// before the records of Orbit Personal 0.0.1 are moved, settled() waits for Obsidian Sync, so a second device of the
// person receives the store and the moved task list instead of creating its own.
const { place, markerText } = require("../../../core/store-layout");
const { storeReadme } = require("./store-pages");
const { serialize } = require("./properties");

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

// Whether the vault still holds the store of Orbit Personal 0.0.1: a folder named Collaboration (in any letter case) at
// the vault root with a store.json. The first start moves its records (migrate.js).
async function holdsOldStore(app) {
  for (const child of app.vault.getRoot?.()?.children || []) {
    if (Array.isArray(child?.children) && child.name.toLowerCase() === "collaboration" && await app.vault.adapter.exists(`${child.path}/store.json`)) return true;
  }
  return false;
}
// While Obsidian Sync is set up for the vault, the start waits until Sync has connected and has nothing left to
// download when this device would otherwise create or move something that another device may have done already: on its
// first start (`first`), without a store, or with the store of 0.0.1 still here. At most MAX_WAIT_MS, and FALLBACK_MS
// when Sync's state cannot be read (it is not a public interface). A device that started before stops waiting once the
// marker is here and the old store is gone. Without Obsidian Sync, or with nothing to wait for, it returns at once. It
// never rejects: a failure goes to `report` and the start goes on.
const MAX_WAIT_MS = 60000, FALLBACK_MS = 20000, SETTLE_MS = 3000, STEP_MS = 1000;
async function waitForSync(app, clock, sleep, first) {
  const sync = app?.internalPlugins?.plugins?.sync, adapter = app?.vault?.adapter;
  if (!sync?.enabled || !sync.instance?.vaultId || typeof adapter?.exists !== "function") return;
  const marker = place("marker"), started = clock();
  while (clock() - started < MAX_WAIT_MS) {
    if (!first && await adapter.exists(marker) && !await holdsOldStore(app)) return;
    const state = sync.instance, waited = clock() - started;
    const readable = state && typeof state.ready === "boolean" && Array.isArray(state.newServerFiles);
    if (readable ? waited >= SETTLE_MS && state.ready && state.initial !== true && state.newServerFiles.length === 0 : waited >= FALLBACK_MS) return;
    await sleep(STEP_MS);
  }
}
function settled(app, { clock = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), report = null, first = false } = {}) {
  return Promise.resolve().then(() => waitForSync(app, clock, sleep, first)).catch(error => {
    try { report?.(error); } catch { /* The start goes on in any case. */ }
  });
}

module.exports = { settled, ensureStore, ensureFolder, localDate };
