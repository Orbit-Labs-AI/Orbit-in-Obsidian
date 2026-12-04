"use strict";

const { Notice } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { button, runBusy, messageOf } = require("./ui");

const OBSIDIAN_GIT_ID = "obsidian-git";
const OBSIDIAN_GIT_KEYS = Object.freeze(["autoSaveInterval", "autoPullInterval", "autoPushInterval", "autoPullOnBoot", "autoBackupAfterFileChange"]);
const OBSIDIAN_GIT_TIMERS = Object.freeze(["commit", "push", "pull"]);

async function readJson(adapter, path) {
  try { return (await adapter.exists(path)) ? JSON.parse(await adapter.read(path)) : null; }
  catch { return null; }
}

async function ensureFolder(adapter, folder) {
  const parts = String(folder || "").split("/").filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const dir = parts.slice(0, i + 1).join("/");
    if (await adapter.exists(dir)) continue;
    try { await adapter.mkdir(dir); }
    catch (err) { if (!await adapter.exists(dir)) throw err; }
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

async function restoreObsidianGit(app) {
  const adapter = app?.vault?.adapter;
  if (typeof adapter?.read !== "function" || typeof adapter?.write !== "function") return false;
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
    if (existingGit && typeof existingGit === "object" && !Array.isArray(existingGit) && copySavedKeys(existingGit, saved)) {
      await ensureFolder(adapter, `${configDir}/plugins/${OBSIDIAN_GIT_ID}`);
      await adapter.write(gitDataPath, `${JSON.stringify(existingGit, null, 2)}\n`);
      applied = true;
    }
    const gitPlugin = app.plugins?.plugins?.[OBSIDIAN_GIT_ID];
    if (gitPlugin?.settings && typeof gitPlugin.settings === "object" && copySavedKeys(gitPlugin.settings, saved)) {
      applied = true;
      if (typeof gitPlugin.saveSettings === "function") await gitPlugin.saveSettings();
      else if (typeof gitPlugin.onExternalSettingsChange === "function") await gitPlugin.onExternalSettingsChange();
      if (typeof gitPlugin.automaticsManager?.reload === "function") {
        await gitPlugin.automaticsManager.reload(...OBSIDIAN_GIT_TIMERS);
      } else {
        const plugins = app.plugins;
        if (plugins?.enabledPlugins?.has?.(OBSIDIAN_GIT_ID) && typeof plugins.disablePlugin === "function" && typeof plugins.enablePlugin === "function") {
          await plugins.disablePlugin(OBSIDIAN_GIT_ID);
          await plugins.enablePlugin(OBSIDIAN_GIT_ID);
        }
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

function reportSyncNotLoaded(plugin) {
  const text = t("Orbit Sync is turned on but did not load, so this device does not sync. Let Obsidian Git sync it until Orbit Sync is fixed.");
  plugin.setIssue("sync-bootstrap", new Error(text));
  const doc = typeof document !== "undefined" ? document : (typeof window !== "undefined" ? window.document : null);
  if (!doc?.createDocumentFragment) return;
  const frag = doc.createDocumentFragment();
  frag.createSpan({ text });
  const action = button(frag, t("Let Obsidian Git sync"), () => void runBusy(action, () => letObsidianGitSync(plugin, notice)), { primary: true, hook: "obsidian-git" });
  const notice = new Notice(frag, 0);
  plugin.syncNotice = notice;
}

async function letObsidianGitSync(plugin, notice) {
  try {
    await restoreObsidianGit(plugin.app);
    plugin.setIssue("sync-bootstrap", new Error(t("Orbit Sync did not load; Obsidian Git syncs this device.")));
    notice?.hide();
    if (plugin.syncNotice === notice) plugin.syncNotice = null;
  } catch (err) {
    plugin.setIssue("sync-bootstrap", new Error(t("Orbit could not turn on Obsidian Git's sync: {error}", { error: messageOf(err) })));
  }
}

module.exports = { restoreObsidianGit, reportSyncNotLoaded, letObsidianGitSync };
