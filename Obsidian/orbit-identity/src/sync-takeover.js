"use strict";

const OBSIDIAN_GIT_KEYS = Object.freeze([
  "autoSaveInterval",
  "autoPullInterval",
  "autoPushInterval",
  "autoPullOnBoot",
  "autoBackupAfterFileChange",
]);

async function readJson(adapter, path) {
  try {
    return (await adapter.exists(path)) ? JSON.parse(await adapter.read(path)) : null;
  } catch {
    return null;
  }
}

async function ensureFolder(adapter, folder) {
  const parts = String(folder || "").split("/").filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const dir = parts.slice(0, i + 1).join("/");
    if (await adapter.exists(dir)) continue;
    try { await adapter.mkdir(dir); } catch (error) { if (!await adapter.exists(dir)) throw error; }
  }
}

const OBSIDIAN_GIT_ID = "obsidian-git";
const OBSIDIAN_GIT_TIMERS = Object.freeze(["commit", "push", "pull"]);

async function restartObsidianGitTimers(app, gitPlugin) {
  if (typeof gitPlugin.automaticsManager?.reload === "function") {
    await gitPlugin.automaticsManager.reload(...OBSIDIAN_GIT_TIMERS);
    return;
  }
  const plugins = app.plugins;
  if (!plugins?.enabledPlugins?.has?.(OBSIDIAN_GIT_ID) || typeof plugins.disablePlugin !== "function" || typeof plugins.enablePlugin !== "function") return;
  await plugins.disablePlugin(OBSIDIAN_GIT_ID);
  await plugins.enablePlugin(OBSIDIAN_GIT_ID);
}

function copySavedKeys(target, saved) {
  let changed = false;
  for (const key of OBSIDIAN_GIT_KEYS) {
    if (!Object.hasOwn(saved, key)) continue;
    target[key] = saved[key];
    changed = true;
  }
  return changed;
}

async function restoreObsidianGit(app) {
  const adapter = app?.vault?.adapter;
  if (!adapter || typeof adapter.read !== "function" || typeof adapter.write !== "function") return false;
  const configDir = app.vault.configDir || ".obsidian";
  const devicePath = `${configDir}/plugins/orbit-sync/device.json`;
  const gitDataPath = `${configDir}/plugins/${OBSIDIAN_GIT_ID}/data.json`;
  const deviceData = await readJson(adapter, devicePath);
  const saved = deviceData?.obsidianGit && typeof deviceData.obsidianGit === "object" && !Array.isArray(deviceData.obsidianGit)
    ? deviceData.obsidianGit
    : null;
  let applied = false;
  if (saved) {
    const existingGit = await readJson(adapter, gitDataPath);
    if (existingGit && typeof existingGit === "object" && !Array.isArray(existingGit)) {
      if (copySavedKeys(existingGit, saved)) {
        await ensureFolder(adapter, `${configDir}/plugins/${OBSIDIAN_GIT_ID}`);
        await adapter.write(gitDataPath, `${JSON.stringify(existingGit, null, 2)}\n`);
        applied = true;
      }
    }
    const gitPlugin = app.plugins?.plugins?.[OBSIDIAN_GIT_ID];
    if (gitPlugin?.settings && typeof gitPlugin.settings === "object") {
      if (copySavedKeys(gitPlugin.settings, saved)) {
        applied = true;
        if (typeof gitPlugin.saveSettings === "function") await gitPlugin.saveSettings();
        else if (typeof gitPlugin.onExternalSettingsChange === "function") await gitPlugin.onExternalSettingsChange();
        await restartObsidianGitTimers(app, gitPlugin);
      }
    }
  }
  if (deviceData && typeof deviceData === "object" && !Array.isArray(deviceData)) {
    deviceData.obsidianGit = null;
    deviceData.letObsidianGit = true;
    await ensureFolder(adapter, `${configDir}/plugins/orbit-sync`);
    await adapter.write(devicePath, `${JSON.stringify(deviceData, null, 2)}\n`);
  }
  return applied;
}

module.exports = { restoreObsidianGit };
