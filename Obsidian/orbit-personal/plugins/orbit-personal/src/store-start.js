"use strict";
const { place, markerText, MIGRATED_SCHEMA, ensureFolder: ensureVaultFolder } = require("../../../core/store-layout");
const { isAbsent } = require("../../../../orbit-core/storage/absent");
const { storeReadme } = require("./store-pages");
const { serialize } = require("./properties");

const pad = v => String(v).padStart(2, "0");
const localDate = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const ensureFolder = (adapter, folder) => ensureVaultFolder({ adapter }, folder);

async function ensureStore(app, { today = localDate } = {}) {
  const adapter = app.vault.adapter;
  if (!await isAbsent(adapter, place("marker"))) return false;
  await ensureFolder(adapter, place("root"));
  if (!await adapter.exists(place("readme"))) {
    const date = today();
    await adapter.write(place("readme"), `${serialize({ added: date, updated: date, workspace: "agent" })}\n${storeReadme()}`);
  }
  await adapter.write(place("marker"), markerText({ migratedSchema: MIGRATED_SCHEMA }));
  return true;
}
async function markerSchema(app) {
  const adapter = app?.vault?.adapter;
  try {
    if (!adapter || !await adapter.exists(place("marker"))) return 0;
    const parsed = JSON.parse(await adapter.read(place("marker")));
    return Number.isInteger(parsed?.migratedSchema) ? parsed.migratedSchema : 0;
  } catch { return 0; }
}
async function markMigrated(app) {
  const adapter = app?.vault?.adapter;
  if (!adapter) return;
  try {
    const cur = await adapter.exists(place("marker")) ? JSON.parse(await adapter.read(place("marker"))) : {};
    if (cur.migratedSchema >= MIGRATED_SCHEMA) return;
    await adapter.write(place("marker"), markerText({ ...cur, migratedSchema: MIGRATED_SCHEMA }));
  } catch {}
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
function settled(app, { clock = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)), report = null, first = false } = {}) {
  return Promise.resolve().then(() => waitForSync(app, clock, sleep, first)).catch(e => { try { report?.(e); } catch {} });
}
module.exports = { settled, ensureStore, ensureFolder, localDate, markerSchema, markMigrated };
