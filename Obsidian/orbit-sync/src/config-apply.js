"use strict";

const { compareVersions } = require("./config-policy");
const APP_CONFIG_RELOAD_WAIT_MS = 800, PLUGIN_SETTLE_WAIT_MS = 60000, LEAF_RETRY_MS = [300, 1000, 3000, 10000];
const wait = ms => new Promise(r => window.setTimeout(r, ms)), has = (o, k) => typeof o?.[k] === "function";
const leafRestoreState = new WeakMap();

async function pluginsSettled(plugins, waitMs = PLUGIN_SETTLE_WAIT_MS) {
  const until = Date.now() + waitMs;
  while (plugins?.loadingPluginId && Date.now() < until) await wait(100);
  return !plugins?.loadingPluginId;
}

const readJson = async (adapter, p) => { try { return (await adapter.exists(p)) ? JSON.parse(await adapter.read(p)) : null; } catch { return undefined; } };
async function buildKey(app, m) {
  let stamp = "";
  try { const st = await app.vault.adapter.stat(`${m.dir}/main.js`); if (st) stamp = `${st.size}:${st.mtime}`; } catch {}
  return `${m.version || ""}:${stamp}`;
}

async function applyCommunityPlugins(app, list, { apiVersion, self, failed = new Map(), verified = null, settleMs = PLUGIN_SETTLE_WAIT_MS }) {
  const res = { enabled: [], disabled: [], skipped: [], failed: [] }, plugins = app.plugins;
  if (!Array.isArray(list) || !plugins || !has(plugins, "enablePlugin") || (has(plugins, "isEnabled") && !plugins.isEnabled())) return res;
  const settled = await pluginsSettled(plugins, settleMs), loading = settled ? "" : plugins.loadingPluginId;
  const wanted = list.filter(id => typeof id === "string"), set = plugins.enabledPlugins instanceof Set ? plugins.enabledPlugins : null;
  const absent = wanted.filter(id => !plugins.plugins?.[id] && id !== loading);
  const unverified = verified ? absent.filter(id => !verified.has(id)) : [], missing = absent.filter(id => !unverified.includes(id));
  for (const id of unverified) res.skipped.push({ id, reason: "unverified" });
  const extra = set && settled ? [...set].filter(id => !wanted.includes(id) && id !== self) : [];
  if (!missing.length && !extra.length && !unverified.length) return res;
  if (missing.length && has(plugins, "loadManifests")) await plugins.loadManifests();
  for (const id of extra) {
    try { await plugins.disablePlugin(id); res.disabled.push(id); } catch (e) { res.failed.push({ id, error: String(e?.message || e) }); }
  }
  for (const id of missing) {
    const m = plugins.manifests?.[id];
    if (!m) { res.skipped.push({ id, reason: "missing" }); continue; }
    if (m.minAppVersion && apiVersion && compareVersions(m.minAppVersion, apiVersion) > 0) { res.skipped.push({ id, reason: "version", version: m.minAppVersion, name: m.name || id }); continue; }
    const key = await buildKey(app, m);
    if (failed.get(id) === key) { res.failed.push({ id, error: "load" }); continue; }
    let ok = false;
    try { ok = await plugins.enablePlugin(id); } catch {}
    if (ok) { res.enabled.push(id); failed.delete(id); } else { res.failed.push({ id, error: "load" }); failed.set(id, key); }
  }
  if (set) { set.clear(); for (const id of wanted) set.add(id); if (self && !set.has(self) && plugins.plugins?.[self]) set.add(self); }
  return res;
}

async function applyCorePlugins(app, value) {
  const mgr = app.internalPlugins, res = { enabled: [], disabled: [] };
  if (!mgr || !has(mgr, "getPluginById") || !value || typeof value !== "object") return res;
  const wanted = Array.isArray(value) ? Object.fromEntries(value.map(id => [id, true])) : value;
  for (const [id, on] of Object.entries(wanted)) {
    const p = mgr.getPluginById(id);
    if (!p || typeof on !== "boolean" || p.enabled === on) continue;
    try {
      if (on && has(p, "enable")) { await p.enable(false); res.enabled.push(id); }
      else if (!on && has(p, "disable")) { p.disable(false); res.disabled.push(id); }
    } catch (e) { console.error("Orbit Sync: core plugin", id, e); }
  }
  if (mgr.config && typeof mgr.config === "object") Object.assign(mgr.config, wanted);
  return res;
}

async function applyAppConfig(app) {
  const vault = app.vault, applied = [], css = app.customCss;
  if (has(vault, "reloadConfig")) {
    vault.reloadConfig();
    if (has(vault.reloadConfig, "run")) await vault.reloadConfig.run(); else await wait(APP_CONFIG_RELOAD_WAIT_MS);
    applied.push("config");
  }
  if (css?.enabledSnippets instanceof Set) {
    const wanted = vault.getConfig?.("enabledCssSnippets"), next = Array.isArray(wanted) ? wanted : [];
    if (next.length !== css.enabledSnippets.size || next.some(n => !css.enabledSnippets.has(n))) {
      css.enabledSnippets = new Set(next);
      if (has(css, "readSnippets")) await css.readSnippets(true); else css.requestLoadSnippets?.();
      applied.push("snippets");
    }
    const theme = vault.getConfig?.("cssTheme") || "";
    if (css.theme !== theme && has(css, "setTheme")) { css.setTheme(theme); applied.push("theme"); }
  }
  return applied;
}

function allLeaves(app) {
  const out = [], ws = app.workspace, walk = x => { if (!x) return; if (Array.isArray(x.children)) x.children.forEach(walk); else if (has(x, "getViewState")) out.push(x); };
  for (const s of [ws.rootSplit, ws.leftSplit, ws.rightSplit, ws.floatingSplit]) walk(s);
  return out;
}
const sideLeaf = (app, place) => (place === "right" ? app.workspace.getRightLeaf(false) : place === "left" ? app.workspace.getLeftLeaf(false) : app.workspace.getLeaf("tab"));
const registered = (app, type) => Boolean(app.viewRegistry?.getViewCreatorByType?.(type) || app.viewRegistry?.viewByType?.[type]);

async function reloadPlugin(app, id, between = null, { rollback = null, settleMs = PLUGIN_SETTLE_WAIT_MS } = {}) {
  const plugins = app.plugins;
  if (!plugins?.plugins?.[id]) return { reloaded: false };
  if (!(await pluginsSettled(plugins, settleMs))) return { reloaded: false, error: "loading" };
  if (!plugins.plugins?.[id]) return { reloaded: false };
  const before = allLeaves(app).map(leaf => {
    const parent = leaf.parent, root = leaf.getRoot?.();
    return { leaf, state: leaf.getViewState(), parent, index: parent?.children?.indexOf(leaf) ?? -1, side: root === app.workspace.rightSplit ? "right" : root === app.workspace.leftSplit ? "left" : "tab" };
  });
  await plugins.disablePlugin(id);
  let betweenError = "", lost = [], ok = false, rolledBack = false;
  const enable = async () => {
    try { if (has(plugins, "loadManifests")) await plugins.loadManifests(); } catch {}
    try { return Boolean(await plugins.enablePlugin(id)); } catch { return false; }
  };
  try {
    try { if (between) await between(); } catch (e) { betweenError = String(e?.message || e); }
    const attached = new Set(allLeaves(app));
    lost = before.filter(x => x.state?.type && !registered(app, x.state.type) && (!attached.has(x.leaf) || x.leaf.getViewState().type !== x.state.type));
  } finally { ok = await enable(); }
  if (!ok && rollback) {
    try { rolledBack = Boolean(await rollback()); } catch {}
    if (rolledBack) ok = await enable();
  }
  if (!ok) return { reloaded: false, error: "load", rolledBack, ...(betweenError ? { betweenError } : {}) };
  return { reloaded: true, restored: await restoreLeaves(app, lost), rolledBack, ...(betweenError ? { betweenError } : {}) };
}

function pluginBusy(app, id) {
  const inst = app.plugins?.plugins?.[id];
  if (!inst) return false;
  try { if (has(inst, "hasUnsavedWork") && inst.hasUnsavedWork()) return true; } catch { return true; }
  const active = app.workspace?.activeLeaf;
  for (const leaf of allLeaves(app)) {
    const view = leaf.view;
    if (!view || view.plugin !== inst) continue;
    if (leaf === active) return true;
    try { if (view.semaphores?.dirty || view.dirty === true || (has(view, "isDirty") && view.isDirty())) return true; } catch { return true; }
  }
  return false;
}

function timerEntry(app, create = false) {
  if (!app || typeof app !== "object") return null;
  let e = leafRestoreState.get(app);
  if (!e && create) leafRestoreState.set(app, e = { gen: 0, timers: new Set() });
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
        const alive = x.parent?.containerEl?.isConnected && has(app.workspace, "createLeafInParent");
        leaf = alive ? app.workspace.createLeafInParent(x.parent, Math.max(0, Math.min(x.index, x.parent.children.length))) : sideLeaf(app, x.side);
      }
      if (!leaf) continue;
      await leaf.setViewState({ ...x.state, active: false });
      restored++;
    } catch (e) { console.error("Orbit Sync: restoring a view", e); }
  }
  if (waiting.length && attempt < LEAF_RETRY_MS.length && (!entry || curGen === entry.gen)) {
    const id = window.setTimeout(() => { entry?.timers.delete(id); if (!entry || curGen === entry.gen) void restoreLeaves(app, waiting, attempt + 1, curGen).catch(() => {}); }, LEAF_RETRY_MS[attempt]);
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

module.exports = { APP_CONFIG_RELOAD_WAIT_MS, pluginsSettled, readJson, applyCommunityPlugins, applyCorePlugins, applyAppConfig, reloadPlugin, pluginBusy, runStartup, restoreLeaves, restoringLeaves, cancelRestoreLeaves };
