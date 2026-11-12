"use strict";

// Obsidian Git takeover, device-local. While Orbit Sync syncs this device, Obsidian Git's automatic commit, pull and push
// are off; its previous values are kept in Orbit Sync's device.json. Restoring needs only `app`, so it also works after
// Orbit Sync's own instance is gone (disabled, uninstalled) and from a timer that outlives it.
const TAKEOVER = Object.freeze({ autoSaveInterval: 0, autoPullInterval: 0, autoPushInterval: 0, autoPullOnBoot: false, autoBackupAfterFileChange: false });
const SELF = "orbit-sync", GIT = "obsidian-git";

const devicePath = app => `${app.vault.configDir}/plugins/${SELF}/device.json`;
const gitDataPath = app => `${app.vault.configDir}/plugins/${GIT}/data.json`;
async function readJson(app, path) { try { return JSON.parse(await app.vault.adapter.read(path)); } catch { return null; } }
// The default store reads and writes device.json directly; the plugin passes one backed by its loaded settings.
function fileStore(app) {
  return { read: async () => (await readJson(app, devicePath(app))) || {}, write: async local => app.vault.adapter.write(devicePath(app), JSON.stringify(local, null, 2) + "\n") };
}
async function currentValues(app) {
  const plugin = app.plugins?.plugins?.[GIT];
  return plugin?.settings || readJson(app, gitDataPath(app));
}
// Live when Obsidian Git runs (its settings, saved, and its timers restarted); otherwise its data.json, read at its next load.
async function applyValues(app, values) {
  const plugin = app.plugins?.plugins?.[GIT];
  if (plugin?.settings && typeof plugin.saveSettings === "function") {
    Object.assign(plugin.settings, values); await plugin.saveSettings();
    if (typeof plugin.automaticsManager?.reload === "function") plugin.automaticsManager.reload("commit", "push", "pull");
    else if (app.plugins.enabledPlugins?.has(GIT)) { await app.plugins.disablePlugin(GIT); await app.plugins.enablePlugin(GIT); }
    return true;
  }
  const data = await readJson(app, gitDataPath(app));
  if (!data) return false;
  await app.vault.adapter.write(gitDataPath(app), JSON.stringify({ ...data, ...values }, null, 2));
  return true;
}
// Turns Obsidian Git's timers off; the first takeover remembers the previous values. Returns whether anything changed.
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
// Gives Obsidian Git its previous timers back. Returns whether there was anything to restore.
async function restoreObsidianGit(app, store = fileStore(app)) {
  const local = await store.read();
  if (!local.obsidianGit) return false;
  await applyValues(app, local.obsidianGit);
  local.obsidianGit = null;
  await store.write(local);
  return true;
}

// Restores saved values that were copied before Orbit Sync's folder could disappear (uninstall deletes device.json).
async function restoreValues(app, values) { return values ? applyValues(app, values) : false; }

module.exports = { takeOver, restoreObsidianGit, restoreValues, fileStore, TAKEOVER };
