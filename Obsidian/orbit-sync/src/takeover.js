"use strict";

const TAKEOVER = Object.freeze({ autoSaveInterval: 0, autoPullInterval: 0, autoPushInterval: 0, autoPullOnBoot: false, autoBackupAfterFileChange: false });
const SELF = "orbit-sync", GIT = "obsidian-git";
const configApply = () => require("./config-apply");

const devicePath = app => `${app.vault.configDir}/plugins/${SELF}/device.json`;
const gitDataPath = app => `${app.vault.configDir}/plugins/${GIT}/data.json`;
async function readJson(app, path) { try { return JSON.parse(await app.vault.adapter.read(path)); } catch { return null; } }
function fileStore(app) {
  return { read: async () => (await readJson(app, devicePath(app))) || {}, write: async local => app.vault.adapter.write(devicePath(app), JSON.stringify(local, null, 2) + "\n") };
}
async function currentValues(app) {
  const plugin = app.plugins?.plugins?.[GIT];
  return plugin?.settings || readJson(app, gitDataPath(app));
}
async function applyValues(app, values) {
  const plugin = app.plugins?.plugins?.[GIT];
  if (plugin?.settings && typeof plugin.saveSettings === "function") {
    Object.assign(plugin.settings, values); await plugin.saveSettings();
    if (typeof plugin.automaticsManager?.reload === "function") plugin.automaticsManager.reload("commit", "push", "pull");
    else if (app.plugins.enabledPlugins?.has(GIT) && await configApply().pluginsSettled(app.plugins)) { await app.plugins.disablePlugin(GIT); await app.plugins.enablePlugin(GIT); }
    return true;
  }
  const data = await readJson(app, gitDataPath(app));
  if (!data) return false;
  await app.vault.adapter.write(gitDataPath(app), JSON.stringify({ ...data, ...values }, null, 2));
  return true;
}
async function takeOver(app, store = fileStore(app)) {
  const local = await store.read();
  if (local.letObsidianGit) return false;
  const current = await currentValues(app);
  if (!current || Object.entries(TAKEOVER).every(([key, value]) => current[key] === undefined || current[key] === value)) return false;
  if (!local.obsidianGit) {
    local.obsidianGit = Object.fromEntries(Object.keys(TAKEOVER).filter(key => current[key] !== undefined).map(key => [key, current[key]]));
    await store.write(local);
  }
  return applyValues(app, TAKEOVER);
}
async function restoreObsidianGit(app, store = fileStore(app)) {
  const local = await store.read();
  if (!local.obsidianGit) return false;
  await applyValues(app, local.obsidianGit);
  local.obsidianGit = null;
  await store.write(local);
  return true;
}

async function restoreValues(app, values) { return values ? applyValues(app, values) : false; }

module.exports = { takeOver, restoreObsidianGit, restoreValues, fileStore, TAKEOVER };
