"use strict";

const TAKEOVER = Object.freeze({ autoSaveInterval: 0, autoPullInterval: 0, autoPushInterval: 0, autoPullOnBoot: false, autoBackupAfterFileChange: false });
const GIT = "obsidian-git", devicePath = app => `${app.vault.configDir}/plugins/orbit-sync/device.json`, gitPath = app => `${app.vault.configDir}/plugins/${GIT}/data.json`;
const readJson = async (app, p) => { try { return JSON.parse(await app.vault.adapter.read(p)); } catch { return null; } };
const fileStore = app => ({ read: async () => (await readJson(app, devicePath(app))) || {}, write: async v => app.vault.adapter.write(devicePath(app), `${JSON.stringify(v, null, 2)}\n`) });

async function applyValues(app, values) {
  const plugin = app.plugins?.plugins?.[GIT];
  if (plugin?.settings && typeof plugin.saveSettings === "function") {
    Object.assign(plugin.settings, values); await plugin.saveSettings();
    if (typeof plugin.automaticsManager?.reload === "function") plugin.automaticsManager.reload("commit", "push", "pull");
    else if (app.plugins.enabledPlugins?.has(GIT) && await require("./config-apply").pluginsSettled(app.plugins)) { await app.plugins.disablePlugin(GIT); await app.plugins.enablePlugin(GIT); }
    return true;
  }
  const data = await readJson(app, gitPath(app));
  if (!data) return false;
  await app.vault.adapter.write(gitPath(app), JSON.stringify({ ...data, ...values }, null, 2));
  return true;
}

async function takeOver(app, store = fileStore(app)) {
  const local = await store.read();
  if (local.letObsidianGit) return false;
  const cur = app.plugins?.plugins?.[GIT]?.settings || await readJson(app, gitPath(app));
  if (!cur || Object.entries(TAKEOVER).every(([k, v]) => cur[k] === undefined || cur[k] === v)) return false;
  if (!local.obsidianGit) {
    local.obsidianGit = Object.fromEntries(Object.keys(TAKEOVER).filter(k => cur[k] !== undefined).map(k => [k, cur[k]]));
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

const restoreValues = async (app, values) => (values ? applyValues(app, values) : false);
module.exports = { takeOver, restoreObsidianGit, restoreValues, fileStore, TAKEOVER };
