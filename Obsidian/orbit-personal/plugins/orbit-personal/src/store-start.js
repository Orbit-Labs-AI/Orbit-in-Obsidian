"use strict";
const { place, markerText } = require("../../../core/store-layout");
const { storeReadme } = require("./store-pages");
const { serialize } = require("./properties");

const pad = value => String(value).padStart(2, "0");
const localDate = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

async function ensureFolder(adapter, path) {
  let current = "";
  for (const part of String(path).split("/").filter(Boolean)) {
    current = current ? `${current}/${part}` : part;
    if (await adapter.exists(current)) continue;
    try { await adapter.mkdir(current); } catch (error) { if (!await adapter.exists(current)) throw error; }
  }
}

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

async function holdsOldStore(app) {
  for (const child of app.vault.getRoot?.()?.children || []) {
    if (Array.isArray(child?.children) && child.name.toLowerCase() === "collaboration" && await app.vault.adapter.exists(`${child.path}/store.json`)) return true;
  }
  return false;
}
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
    try { report?.(error); } catch {}
  });
}

module.exports = { settled, ensureStore, ensureFolder, localDate };
