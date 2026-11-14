"use strict";
// Self-contained Obsidian Git takeover restoration used when Orbit Sync is enabled but fails to load.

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

function copySavedKeys(target, saved) {
  let changed = false;
  for (const key of OBSIDIAN_GIT_KEYS) {
    if (!Object.hasOwn(saved, key)) continue;
    target[key] = saved[key];
    changed = true;
  }
  return changed;
}

/** Restore Obsidian Git timer settings from orbit-sync's device.json without loading orbit-sync. */
async function restoreObsidianGit(app) {
  const adapter = app?.vault?.adapter;
  if (!adapter || typeof adapter.read !== "function" || typeof adapter.write !== "function") return false;
  const configDir = app.vault.configDir || ".obsidian";
  const devicePath = `${configDir}/plugins/orbit-sync/device.json`;
  const gitDataPath = `${configDir}/plugins/obsidian-git/data.json`;
  const deviceData = await readJson(adapter, devicePath);
  const saved = deviceData?.obsidianGit && typeof deviceData.obsidianGit === "object" && !Array.isArray(deviceData.obsidianGit)
    ? deviceData.obsidianGit
    : null;
  let applied = false;
  if (saved) {
    const existingGit = await readJson(adapter, gitDataPath);
    if (existingGit && typeof existingGit === "object" && !Array.isArray(existingGit)) {
      if (copySavedKeys(existingGit, saved)) {
        await ensureFolder(adapter, `${configDir}/plugins/obsidian-git`);
        await adapter.write(gitDataPath, `${JSON.stringify(existingGit, null, 2)}\n`);
        applied = true;
      }
    }
    const gitPlugin = app.plugins?.plugins?.["obsidian-git"];
    if (gitPlugin?.settings && typeof gitPlugin.settings === "object") {
      if (copySavedKeys(gitPlugin.settings, saved)) {
        applied = true;
        if (typeof gitPlugin.saveSettings === "function") await gitPlugin.saveSettings();
        else if (typeof gitPlugin.onExternalSettingsChange === "function") await gitPlugin.onExternalSettingsChange();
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

module.exports = { OBSIDIAN_GIT_KEYS, restoreObsidianGit };
