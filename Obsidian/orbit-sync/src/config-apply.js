"use strict";

// Applies shared Obsidian configuration to the running app without a restart. Obsidian reloads some files itself when
// they change on disk (plugin data.json through onExternalSettingsChange, hotkeys.json, types.json, core plugin
// settings, theme and snippet CSS); this module covers the rest: the enabled community and core plugins, app.json and
// appearance.json, plugin reloads that keep their open views, and the identity-based startup views. Internal Obsidian
// APIs are feature-detected; what cannot apply live is reported as pending until the next start.

const { compareVersions } = require("./config-policy");

const wait = ms => new Promise(resolve => window.setTimeout(resolve, ms));
const has = (object, name) => typeof object?.[name] === "function";

async function readJson(adapter, path) {
  try { return (await adapter.exists(path)) ? JSON.parse(await adapter.read(path)) : null; } catch { return undefined; }
}

// What identifies a plugin build on this device: the size and time of its main.js, with the manifest version. Development
// builds of one release share a version, so the version alone cannot tell a fixed build from the one that failed.
async function buildKey(app, manifest) {
  let stamp = "";
  try { const stat = await app.vault.adapter.stat(`${manifest.dir}/main.js`); if (stat) stamp = `${stat.size}:${stat.mtime}`; } catch { stamp = ""; }
  return `${manifest.version || ""}:${stamp}`;
}

// Community plugins: enable and disable the difference to the shared list without saving the list (it is already on
// disk), so Obsidian never rewrites the tracked file with another order. Returns what changed and what was skipped.
// failed: Map of plugin ID → build (buildKey) that already failed to load this session; not retried until it changes.
async function applyCommunityPlugins(app, list, { apiVersion, self, failed = new Map() }) {
  const result = { enabled: [], disabled: [], skipped: [], failed: [] };
  const plugins = app.plugins;
  if (!Array.isArray(list) || !plugins || !has(plugins, "enablePlugin")) return result;
  if (has(plugins, "isEnabled") && !plugins.isEnabled()) return result; // Restricted mode: Obsidian loads no community plugin.
  const wanted = list.filter(id => typeof id === "string");
  const set = plugins.enabledPlugins instanceof Set ? plugins.enabledPlugins : null;
  const missing = wanted.filter(id => !plugins.plugins?.[id]);
  const extra = set ? [...set].filter(id => !wanted.includes(id) && id !== self) : [];
  if (!missing.length && !extra.length) return result;
  if (missing.length && has(plugins, "loadManifests")) await plugins.loadManifests();
  for (const id of extra) {
    try { await plugins.disablePlugin(id); result.disabled.push(id); } catch (error) { result.failed.push({ id, error: String(error?.message || error) }); }
  }
  for (const id of missing) {
    const manifest = plugins.manifests?.[id];
    if (!manifest) { result.skipped.push({ id, reason: "missing" }); continue; }
    if (manifest.minAppVersion && apiVersion && compareVersions(manifest.minAppVersion, apiVersion) > 0) { result.skipped.push({ id, reason: "version", version: manifest.minAppVersion, name: manifest.name || id }); continue; }
    const key = await buildKey(app, manifest);
    if (failed.get(id) === key) { result.failed.push({ id, error: "load" }); continue; }
    let ok = false;
    try { ok = await plugins.enablePlugin(id); } catch { ok = false; }
    if (ok) { result.enabled.push(id); failed.delete(id); } else { result.failed.push({ id, error: "load" }); failed.set(id, key); }
  }
  // The intent list as Obsidian holds it after a start with this file: every listed ID, in file order.
  if (set) { set.clear(); for (const id of wanted) set.add(id); if (self && !set.has(self) && plugins.plugins?.[self]) set.add(self); }
  return result;
}

// Core plugins: core-plugins.json is an object { id: enabled } (older vaults: an array of enabled IDs).
async function applyCorePlugins(app, value) {
  const manager = app.internalPlugins, result = { enabled: [], disabled: [] };
  if (!manager || !has(manager, "getPluginById") || !value || typeof value !== "object") return result;
  const wanted = Array.isArray(value) ? Object.fromEntries(value.map(id => [id, true])) : value;
  for (const [id, on] of Object.entries(wanted)) {
    const plugin = manager.getPluginById(id);
    if (!plugin || typeof on !== "boolean" || plugin.enabled === on) continue;
    try {
      if (on && has(plugin, "enable")) { await plugin.enable(false); result.enabled.push(id); }
      else if (!on && has(plugin, "disable")) { plugin.disable(false); result.disabled.push(id); }
    } catch (error) { console.error(`Orbit Sync: core plugin ${id}`, error); }
  }
  if (manager.config && typeof manager.config === "object") Object.assign(manager.config, wanted);
  return result;
}

// app.json and appearance.json: Obsidian's own reloader compares the files with its config and fires config-changed
// per key (theme, accent, fonts, base font size, cssTheme…). The enabled CSS snippets are read only at start, so they
// are applied here.
async function applyAppConfig(app) {
  const vault = app.vault, applied = [];
  if (has(vault, "reloadConfig")) { vault.reloadConfig(); await wait(800); applied.push("config"); }
  const css = app.customCss;
  if (css && css.enabledSnippets instanceof Set) {
    const wanted = vault.getConfig?.("enabledCssSnippets");
    const next = Array.isArray(wanted) ? wanted : [];
    if (next.length !== css.enabledSnippets.size || next.some(name => !css.enabledSnippets.has(name))) {
      css.enabledSnippets = new Set(next);
      if (has(css, "readSnippets")) await css.readSnippets(true); else css.requestLoadSnippets?.();
      applied.push("snippets");
    }
    const theme = vault.getConfig?.("cssTheme") || "";
    if (css.theme !== theme && has(css, "setTheme")) { css.setTheme(theme); applied.push("theme"); }
  }
  return applied;
}

// The leaves a plugin owns, found by what its unload removed: leaves that disappeared or changed type while their
// view type is no longer registered.
// Every leaf, background tabs included: workspace.iterateAllLeaves visits only the selected tab of each tab group.
function allLeaves(app) {
  const out = [], ws = app.workspace;
  const walk = item => { if (!item) return; if (Array.isArray(item.children)) item.children.forEach(walk); else if (typeof item.getViewState === "function") out.push(item); };
  for (const split of [ws.rootSplit, ws.leftSplit, ws.rightSplit, ws.floatingSplit]) walk(split);
  return out;
}
function snapshotLeaves(app) {
  const leaves = [];
  allLeaves(app).forEach(leaf => {
    const parent = leaf.parent;
    leaves.push({ leaf, state: leaf.getViewState(), parent, index: parent?.children?.indexOf(leaf) ?? -1, side: sideOf(app, leaf), active: app.workspace.activeLeaf === leaf });
  });
  return leaves;
}
function sideOf(app, leaf) {
  const root = leaf.getRoot?.();
  return root === app.workspace.rightSplit ? "right" : root === app.workspace.leftSplit ? "left" : "tab";
}
const attached = (app, leaf) => allLeaves(app).includes(leaf);
const registered = (app, type) => !!app.viewRegistry?.getViewCreatorByType?.(type) || !!app.viewRegistry?.viewByType?.[type];

// Reloads a community plugin (new main.js and styles.css) and puts its open views back where they were. between()
// runs while the plugin is unloaded. Once the plugin is disabled it is always enabled again: a failure of between() (a
// settings file that cannot be written) is reported in the result, not thrown past the enable. When the new build does not
// load, rollback() (optional; it puts the previous build files back and returns whether it could) runs and the plugin is
// enabled once more, so a broken update leaves the plugin running as it was. Result: { reloaded, restored?, rolledBack?,
// error?: "load", betweenError? }.
async function reloadPlugin(app, id, between = null, { rollback = null } = {}) {
  const plugins = app.plugins;
  if (!plugins?.plugins?.[id]) return { reloaded: false };
  const before = snapshotLeaves(app);
  await plugins.disablePlugin(id);
  let betweenError = "", lost = [], ok = false, rolledBack = false;
  const enable = async () => {
    try { if (has(plugins, "loadManifests")) await plugins.loadManifests(); } catch { /* The manifests read before still name the plugin. */ }
    try { return Boolean(await plugins.enablePlugin(id)); } catch { return false; }
  };
  try {
    try { if (between) await between(); } catch (error) { betweenError = String(error?.message || error); }
    lost = before.filter(item => item.state?.type && !registered(app, item.state.type)
      && (!attached(app, item.leaf) || item.leaf.getViewState().type !== item.state.type));
  } finally { ok = await enable(); }
  if (!ok && rollback) {
    try { rolledBack = Boolean(await rollback()); } catch { rolledBack = false; }
    if (rolledBack) ok = await enable();
  }
  if (!ok) return { reloaded: false, error: "load", rolledBack, ...(betweenError ? { betweenError } : {}) };
  const restored = await restoreLeaves(app, lost);
  return { reloaded: true, restored, rolledBack, ...(betweenError ? { betweenError } : {}) };
}
// A plugin is busy while one of its views is the active leaf or reports unsaved work (Excalidraw keeps a drawing's
// unsaved state until its autosave), so a reload never discards it.
function pluginBusy(app, id) {
  const instance = app.plugins?.plugins?.[id];
  if (!instance) return false;
  const active = app.workspace?.activeLeaf;
  for (const leaf of allLeaves(app)) {
    const view = leaf.view;
    if (!view || view.plugin !== instance) continue;
    if (leaf === active) return true;
    try { if (view.semaphores?.dirty || view.dirty === true || (typeof view.isDirty === "function" && view.isDirty())) return true; } catch { return true; }
  }
  return false;
}

// Delays after which views whose type the plugin had not registered yet are tried again (a plugin that registers its
// views after its own startup work); what is still unregistered after the last one stays closed.
const LEAF_RETRY_MS = [300, 1000, 3000, 10000];
const leafRestoreState = new WeakMap();
function timerEntry(app) {
  if (!app || typeof app !== "object") return null;
  let entry = leafRestoreState.get(app);
  if (!entry) { entry = { gen: 0, timers: new Set() }; leafRestoreState.set(app, entry); }
  return entry;
}
function restoringLeaves(app) {
  const entry = app && typeof app === "object" ? leafRestoreState.get(app) : null;
  return Boolean(entry?.timers.size);
}
function cancelRestoreLeaves(app) {
  const entry = app && typeof app === "object" ? leafRestoreState.get(app) : null;
  if (!entry) return;
  entry.gen += 1;
  for (const id of entry.timers) window.clearTimeout(id);
  entry.timers.clear();
}
async function restoreLeaves(app, lost, attempt = 0, gen = null) {
  const entry = timerEntry(app);
  const currentGen = gen === null ? (entry?.gen ?? 0) : gen;
  if (entry && currentGen !== entry.gen) return 0;
  let restored = 0;
  const waiting = [];
  for (const item of lost) {
    if (!registered(app, item.state.type)) { waiting.push(item); continue; }
    try {
      let leaf = item.leaf;
      if (!attached(app, leaf)) {
        const parentAlive = item.parent && item.parent.containerEl?.isConnected && has(app.workspace, "createLeafInParent");
        leaf = parentAlive ? app.workspace.createLeafInParent(item.parent, Math.max(0, Math.min(item.index, item.parent.children.length)))
          : item.side === "right" ? app.workspace.getRightLeaf(false) : item.side === "left" ? app.workspace.getLeftLeaf(false) : app.workspace.getLeaf("tab");
      }
      if (!leaf) continue;
      await leaf.setViewState({ ...item.state, active: false });
      restored++;
    } catch (error) { console.error("Orbit Sync: restoring a view", error); }
  }
  if (waiting.length && attempt < LEAF_RETRY_MS.length && (!entry || currentGen === entry.gen)) {
    const id = window.setTimeout(() => {
      entry?.timers.delete(id);
      if (entry && currentGen !== entry.gen) return;
      void restoreLeaves(app, waiting, attempt + 1, currentGen).catch(() => {});
    }, LEAF_RETRY_MS[attempt]);
    entry?.timers.add(id);
  }
  return restored;
}

// Identity-based startup: open what is missing, never close or move the user's tabs.
async function runStartup(app, steps) {
  const done = [];
  for (const step of steps) {
    try {
      const place = step.place || "tab";
      if (step.view) {
        if (!registered(app, step.view) || app.workspace.getLeavesOfType(step.view).length) continue;
        const leaf = place === "right" ? app.workspace.getRightLeaf(false) : place === "left" ? app.workspace.getLeftLeaf(false) : app.workspace.getLeaf("tab");
        if (!leaf) continue;
        await leaf.setViewState({ type: step.view, active: false, ...(step.state ? { state: step.state } : {}) });
        done.push(step.view);
      } else if (step.file) {
        const file = app.vault.getFileByPath?.(step.file) ?? app.vault.getAbstractFileByPath(step.file);
        if (!file || file.children) continue;
        let open = false;
        for (const leaf of allLeaves(app)) if (leaf.getViewState()?.state?.file === step.file) open = true;
        if (open) continue;
        const leaf = place === "right" ? app.workspace.getRightLeaf(false) : place === "left" ? app.workspace.getLeftLeaf(false) : app.workspace.getLeaf("tab");
        await leaf?.openFile(file, { active: false });
        done.push(step.file);
      }
    } catch (error) { console.error("Orbit Sync: startup step", error); }
  }
  return done;
}

module.exports = { readJson, applyCommunityPlugins, applyCorePlugins, applyAppConfig, reloadPlugin, pluginBusy, runStartup, buildKey, restoreLeaves, restoringLeaves, cancelRestoreLeaves };
