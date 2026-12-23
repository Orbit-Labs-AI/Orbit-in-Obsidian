"use strict";

const { compareVersions } = require("./config-policy");
const { syncDevice: fileStore } = require("../../orbit-collab-core/sync-device");
const { atomicWriteFile } = require("../../orbit-core/storage/vault-paths");

const APP_CONFIG_RELOAD_WAIT_MS = 800, PLUGIN_SETTLE_WAIT_MS = 60000;
const LEAF_RETRY_MS = [300, 1000, 3000, 10000], GIT_PLUGIN = "obsidian-git";
const TAKEOVER = Object.freeze({
  autoSaveInterval: 0, autoPullInterval: 0, autoPushInterval: 0,
  autoPullOnBoot: false, autoBackupAfterFileChange: false,
});
const wait = ms => new Promise(r => window.setTimeout(r, ms));
const leafRestoreState = new WeakMap(), pendingCalls = new WeakMap();
const PLUGIN_WAIT_MS = 30000, PLUGIN_TIMEOUT = "ORBIT_PLUGIN_TIMEOUT";

async function pluginCall(app, id, action, signal) {
  let busy = pendingCalls.get(app);
  if (!busy) pendingCalls.set(app, (busy = new Set()));
  const timeout = pending => Object.assign(new Error("Plugin did not respond"), { code: PLUGIN_TIMEOUT, pending });
  if (busy.has(id) || signal?.aborted) throw timeout();
  busy.add(id);
  const work = Promise.resolve().then(action).finally(() => busy.delete(id));
  let timer, abort;
  const limit = new Promise((_, reject) => {
    abort = () => reject(timeout(work));
    timer = setTimeout(abort, PLUGIN_WAIT_MS);
    signal?.addEventListener("abort", abort, { once: true });
  });
  try { return await Promise.race([work, limit]); }
  finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
}
const pluginPath = (app, id, file) => `${app.vault.configDir}/plugins/${id}/${file}`;

async function pluginsSettled(plugins, waitMs = PLUGIN_SETTLE_WAIT_MS) {
  const until = Date.now() + waitMs;
  while (plugins?.loadingPluginId && Date.now() < until) await wait(100);
  return !plugins?.loadingPluginId;
}

async function readJson(adapter, p, onErr = undefined) {
  try {
    if (adapter.exists && !(await adapter.exists(p))) return null;
    const text = await adapter.read(p);
    return text === "" ? null : JSON.parse(text);
  } catch { return onErr; }
}

async function applyValues(app, values) {
  const plugin = app.plugins?.plugins?.[GIT_PLUGIN];
  if (plugin?.settings && typeof plugin.saveSettings === "function") {
    Object.assign(plugin.settings, values);
    await plugin.saveSettings();
    if (plugin.automaticsManager?.reload) plugin.automaticsManager.reload("commit", "push", "pull");
    else if (app.plugins.enabledPlugins?.has(GIT_PLUGIN) && await pluginsSettled(app.plugins)) {
      await app.plugins.disablePlugin(GIT_PLUGIN);
      await app.plugins.enablePlugin(GIT_PLUGIN);
    }
    return true;
  }
  const gp = pluginPath(app, GIT_PLUGIN, "data.json");
  const data = await readJson(app.vault.adapter, gp, null);
  if (!data) return false;
  await atomicWriteFile(app.vault.adapter, gp, JSON.stringify({ ...data, ...values }, null, 2), { allowHiddenRoots: [app.vault.configDir], flush: true });
  return true;
}

async function takeOver(app, store = fileStore(app)) {
  const local = await store.read() || {};
  if (local.letObsidianGit || local.enabled === false) return false;
  const cur = app.plugins?.plugins?.[GIT_PLUGIN]?.settings || await readJson(app.vault.adapter, pluginPath(app, GIT_PLUGIN, "data.json"), null);
  if (!cur || Object.entries(TAKEOVER).every(([k, v]) => cur[k] === undefined || cur[k] === v)) return false;
  if (!local.obsidianGit) {
    const obsidianGit = Object.fromEntries(Object.keys(TAKEOVER).filter(k => cur[k] !== undefined).map(k => [k, cur[k]]));
    await store.write({ obsidianGit });
  }
  return applyValues(app, TAKEOVER);
}

async function restoreObsidianGit(app, store = fileStore(app)) {
  const local = await store.read();
  if (!local?.obsidianGit || !await applyValues(app, local.obsidianGit)) return false;
  await store.write({ obsidianGit: null });
  return true;
}

const restoreValues = async (app, values) => (values ? applyValues(app, values) : false);

async function buildKey(app, m) {
  try {
    const st = await app.vault.adapter.stat(`${m.dir}/main.js`);
    return `${m.version || ""}:${st ? `${st.size}:${st.mtime}` : ""}`;
  } catch { return `${m.version || ""}:`; }
}

async function unloadBuild(app, id, signal) {
  const plugins = app.plugins;
  if (!plugins.plugins?.[id]) return;
  try { await pluginCall(app, id, () => plugins.disablePlugin(id), signal); }
  catch (e) { if (e?.code === PLUGIN_TIMEOUT) throw e; console.error("Orbit Sync: unloading", id, e); }
  if (plugins.plugins[id]) delete plugins.plugins[id];
}

async function enableBuild(app, id, { attempt, signal } = {}) {
  const plugins = app.plugins;
  const enable = async () => {
    await unloadBuild(app, id, signal);
    try { return Boolean(await pluginCall(app, id, () => plugins.enablePlugin(id), signal)); }
    catch (e) { if (e?.code === PLUGIN_TIMEOUT) throw e; return false; }
  };
  if (await enable()) {
    await attempt?.started();
    return { ok: true, rolledBack: false };
  }
  let back = false;
  try { back = Boolean(await attempt?.rollback()); } catch {}
  if (!back) return { ok: false, rolledBack: false };
  try { await plugins.loadManifests?.(); } catch {}
  if (await enable()) return { ok: true, rolledBack: true };
  try { await attempt?.undo(); await plugins.loadManifests?.(); } catch {}
  return { ok: false, rolledBack: false };
}

function takeList(plugins, wanted, self) {
  const set = plugins.enabledPlugins;
  if (!(set instanceof Set)) return;
  set.clear();
  for (const id of wanted) set.add(id);
  if (self && !set.has(self) && plugins.plugins?.[self]) set.add(self);
}

async function applyCommunityPlugins(app, list, { apiVersion, self, failed = new Map(), verify = null, settleMs = PLUGIN_SETTLE_WAIT_MS, capture, signal }) {
  const res = { enabled: [], disabled: [], skipped: [], failed: [], rolledBack: [] }, plugins = app.plugins;
  if (!Array.isArray(list) || !plugins?.enablePlugin || (plugins.isEnabled && !plugins.isEnabled())) return res;
  const settled = await pluginsSettled(plugins, settleMs), loading = settled ? "" : plugins.loadingPluginId;
  const wanted = list.filter(id => typeof id === "string"), set = plugins.enabledPlugins instanceof Set ? plugins.enabledPlugins : null;
  const extra = set && settled ? [...set].filter(id => !wanted.includes(id) && id !== self) : [];
  if (settled) takeList(plugins, wanted, self);
  const verified = await verify?.(), absent = wanted.filter(id => !plugins.plugins?.[id] && id !== loading);
  const unverified = verified ? absent.filter(id => !verified.has(id)) : [];
  const missing = absent.filter(id => !unverified.includes(id));
  for (const id of unverified) res.skipped.push({ id, reason: "unverified" });
  if (!missing.length && !extra.length && !unverified.length) return res;
  if (missing.length) await plugins.loadManifests?.();
  const failedCall = (id, e) => res.failed.push(e?.code === PLUGIN_TIMEOUT ? { id, error: "timeout", pending: e.pending } : { id, error: String(e?.message || e) });
  for (const id of extra) {
    try { await pluginCall(app, id, () => plugins.disablePlugin(id), signal); res.disabled.push(id); }
    catch (e) { failedCall(id, e); }
  }
  for (const id of missing) {
    const m = plugins.manifests?.[id];
    if (!m) { res.skipped.push({ id, reason: "missing" }); continue; }
    if (m.minAppVersion && apiVersion && compareVersions(m.minAppVersion, apiVersion) > 0) {
      res.skipped.push({ id, reason: "version", version: m.minAppVersion, name: m.name || id });
      continue;
    }
    const attempt = await capture?.(id);
    if (attempt === false) { res.skipped.push({ id, reason: "unverified" }); continue; }
    const key = attempt?.key || await buildKey(app, m);
    if (failed.get(id) === key) { res.failed.push({ id, error: "load" }); continue; }
    let ok, rolledBack;
    try { ({ ok, rolledBack } = await enableBuild(app, id, { attempt, signal })); }
    catch (e) {
      if (e?.code !== PLUGIN_TIMEOUT) throw e;
      failedCall(id, e);
      continue;
    }
    if (rolledBack) res.rolledBack.push(id);
    if (ok) { res.enabled.push(id); failed.delete(id); }
    else { res.failed.push({ id, error: "load" }); failed.set(id, key); }
  }
  if (!settled) takeList(plugins, wanted, self);
  return res;
}

async function applyCorePlugins(app, value) {
  const mgr = app.internalPlugins, res = { enabled: [], disabled: [] };
  if (!mgr?.getPluginById || !value || typeof value !== "object") return res;
  const wanted = Array.isArray(value) ? Object.fromEntries(value.map(id => [id, true])) : value;
  for (const [id, on] of Object.entries(wanted)) {
    const p = mgr.getPluginById(id);
    if (!p || typeof on !== "boolean" || p.enabled === on) continue;
    try {
      if (on && p.enable) { await p.enable(false); res.enabled.push(id); }
      else if (!on && p.disable) { p.disable(false); res.disabled.push(id); }
    } catch (e) { console.error("Orbit Sync: core plugin", id, e); }
  }
  if (mgr.config && typeof mgr.config === "object") Object.assign(mgr.config, wanted);
  return res;
}

async function applyAppConfig(app) {
  const vault = app.vault, applied = [], css = app.customCss;
  if (vault.reloadConfig) {
    vault.reloadConfig();
    if (vault.reloadConfig.run) await vault.reloadConfig.run();
    else await wait(APP_CONFIG_RELOAD_WAIT_MS);
    applied.push("config");
  }
  if (css?.enabledSnippets instanceof Set) {
    const wanted = vault.getConfig?.("enabledCssSnippets"), next = Array.isArray(wanted) ? wanted : [];
    if (next.length !== css.enabledSnippets.size || next.some(n => !css.enabledSnippets.has(n))) {
      css.enabledSnippets = new Set(next);
      if (css.readSnippets) await css.readSnippets(true);
      else css.requestLoadSnippets?.();
      applied.push("snippets");
    }
    const theme = vault.getConfig?.("cssTheme") || "";
    if (css.theme !== theme && css.setTheme) { css.setTheme(theme); applied.push("theme"); }
  }
  return applied;
}

function allLeaves(app) {
  const out = [], ws = app.workspace;
  const walk = x => {
    if (!x) return;
    if (Array.isArray(x.children)) x.children.forEach(walk);
    else if (x.getViewState) out.push(x);
  };
  for (const s of [ws.rootSplit, ws.leftSplit, ws.rightSplit, ws.floatingSplit]) walk(s);
  return out;
}

const sideLeaf = (app, place) => (
  place === "right" ? app.workspace.getRightLeaf(false)
    : place === "left" ? app.workspace.getLeftLeaf(false) : app.workspace.getLeaf("tab")
);
const registered = (app, type) => Boolean(app.viewRegistry?.getViewCreatorByType?.(type) || app.viewRegistry?.viewByType?.[type]);

async function reloadPlugin(app, id, between = null, { capture, busy = null, settleMs = PLUGIN_SETTLE_WAIT_MS, resume = null, signal } = {}) {
  const plugins = app.plugins;
  if (!plugins?.plugins?.[id] && !resume) return { reloaded: false, error: "gone" };
  if (!(await pluginsSettled(plugins, settleMs))) return { reloaded: false, error: "loading" };
  if (!plugins.plugins?.[id] && !resume) return { reloaded: false, error: "gone" };
  if (busy?.() || signal?.aborted) return { reloaded: false, error: "busy" };
  const before = allLeaves(app).map(leaf => {
    const parent = leaf.parent, root = leaf.getRoot?.();
    const side = root === app.workspace.rightSplit ? "right" : root === app.workspace.leftSplit ? "left" : "tab";
    return { leaf, state: leaf.getViewState(), parent, index: parent?.children?.indexOf(leaf) ?? -1, side };
  });
  await unloadBuild(app, id);
  let betweenError = "", lost = [], ok = false, rolledBack = false;
  try {
    try { if (between) await between(); } catch (e) { betweenError = String(e?.message || e); }
    const attached = new Set(allLeaves(app));
    lost = resume || before.filter(x => x.state?.type && !registered(app, x.state.type) && (!attached.has(x.leaf) || x.leaf.getViewState().type !== x.state.type));
  } finally {
    try { await plugins.loadManifests?.(); } catch {}
    const attempt = await capture?.(id);
    if (attempt !== false) ({ ok, rolledBack } = await enableBuild(app, id, { attempt }));
  }
  const extra = betweenError ? { betweenError } : {};
  return ok ? { reloaded: true, restored: await restoreLeaves(app, lost), rolledBack, ...extra } : { reloaded: false, error: "load", rolledBack, lost, ...extra };
}

function pluginBusy(app, id) {
  const inst = app.plugins?.plugins?.[id];
  if (!inst) return false;
  try { if (inst.hasUnsavedWork?.()) return true; } catch { return true; }
  const active = app.workspace?.activeLeaf;
  for (const leaf of allLeaves(app)) {
    const view = leaf.view;
    if (!view || view.plugin !== inst) continue;
    if (leaf === active) return true;
    try { if (view.semaphores?.dirty || view.dirty === true || view.isDirty?.()) return true; } catch { return true; }
  }
  return false;
}

function timerEntry(app, create = false) {
  if (!app || typeof app !== "object") return null;
  let e = leafRestoreState.get(app);
  if (!e && create) leafRestoreState.set(app, (e = { gen: 0, timers: new Set() }));
  return e || null;
}

const restoringLeaves = app => Boolean(timerEntry(app)?.timers.size);

function cancelRestoreLeaves(app) {
  const e = timerEntry(app);
  if (!e) return;
  e.gen += 1;
  for (const id of e.timers) window.clearTimeout(id);
  e.timers.clear();
}

async function restoreLeaves(app, lost, attempt = 0, gen = null) {
  const entry = timerEntry(app, true), curGen = gen === null ? (entry?.gen ?? 0) : gen;
  if (entry && curGen !== entry.gen) return 0;
  let restored = 0;
  const waiting = [], attached = new Set(allLeaves(app));
  for (const x of lost) {
    if (!registered(app, x.state.type)) { waiting.push(x); continue; }
    try {
      let leaf = x.leaf;
      if (!attached.has(leaf)) {
        const alive = x.parent?.containerEl?.isConnected && app.workspace.createLeafInParent;
        leaf = alive ? app.workspace.createLeafInParent(x.parent, Math.max(0, Math.min(x.index, x.parent.children.length))) : sideLeaf(app, x.side);
      }
      if (!leaf) continue;
      await leaf.setViewState({ ...x.state, active: false });
      restored++;
    } catch (e) { console.error("Orbit Sync: restoring a view", e); }
  }
  if (waiting.length && attempt < LEAF_RETRY_MS.length && (!entry || curGen === entry.gen)) {
    const id = window.setTimeout(() => {
      entry?.timers.delete(id);
      if (!entry || curGen === entry.gen) void restoreLeaves(app, waiting, attempt + 1, curGen).catch(() => {});
    }, LEAF_RETRY_MS[attempt]);
    entry?.timers.add(id);
  }
  return restored;
}

async function runStartup(app, steps) {
  const done = [];
  for (const s of steps) {
    try {
      const place = s.place || "tab";
      if (s.view) {
        if (!registered(app, s.view) || app.workspace.getLeavesOfType(s.view).length) continue;
        const leaf = sideLeaf(app, place);
        if (!leaf) continue;
        await leaf.setViewState({ type: s.view, active: false, ...(s.state ? { state: s.state } : {}) });
        done.push(s.view);
      } else if (s.file) {
        const file = app.vault.getFileByPath?.(s.file) ?? app.vault.getAbstractFileByPath(s.file);
        if (!file || file.children || allLeaves(app).some(l => l.getViewState()?.state?.file === s.file)) continue;
        await sideLeaf(app, place)?.openFile(file, { active: false });
        done.push(s.file);
      }
    } catch (e) { console.error("Orbit Sync: startup step", e); }
  }
  return done;
}

module.exports = {
  APP_CONFIG_RELOAD_WAIT_MS, TAKEOVER, PLUGIN_TIMEOUT, pluginCall, pluginsSettled, readJson, applyCommunityPlugins, applyCorePlugins,
  applyAppConfig, unloadBuild, enableBuild, reloadPlugin, pluginBusy, runStartup, restoreLeaves, restoringLeaves, cancelRestoreLeaves,
  takeOver, restoreObsidianGit, restoreValues, fileStore,
};
