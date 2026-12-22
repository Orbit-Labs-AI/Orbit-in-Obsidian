"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { Notice } = require("obsidian");
const { LEGACY_ROOT, rootOf, markerPath, place, currentLayout, setLayout } = require("../../orbit-collab-core/store-layout");
const { moveStore, tidyLegacy, walk } = require("../../orbit-collab-core/store-move");
const { reloadAccountStates } = require("../../orbit-collab-core/account-state");
const { assertPhysicalPath } = require("../../orbit-collab-core/markdown");
const properties = require("../../orbit-collab-core/properties");
const { sinkOf, fileWriter } = require("../../orbit-core/runtime/diagnostics");
const { catalogText } = require("../../orbit-collab-core/store-catalog");
const { t } = require("../../orbit-core/runtime/i18n");
const { fail, refuse, pluginApi, messageOf } = require("./ui");
const { parentFolders } = require("./team-admin");

const LOCAL_PERF_MAX_BYTES = 2 * 1048576, LOCAL_PERF_KEEP_DAYS = 14, DAY_MS = 86400000;
const LOCAL_PERF_FILE_RE = /^(\d{4}-\d{2}-\d{2})(?:\.1)?\.jsonl$/;
const foldCase = p => (process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p);
const lstatOrNull = p => fs.promises.lstat(p).catch(err => (err?.code === "ENOENT" ? null : Promise.reject(err)));

async function waitForSyncPause(sync, plugin, timeoutMs, timeoutMessage) {
  const deadline = Date.now() + timeoutMs, signal = plugin.lifetime?.signal;
  const check = () => { if (plugin.disposed || signal?.aborted) fail("Orbit Identity is unavailable. Enable the plugin and try again."); };
  while (!sync.status?.()?.paused) {
    check();
    if (Date.now() >= deadline) throw new Error(timeoutMessage);
    await new Promise(resolve => {
      let done = false;
      const finish = () => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener?.("abort", finish); resolve(); };
      const timer = setTimeout(finish, 500);
      timer?.unref?.();
      signal?.addEventListener?.("abort", finish, { once: true });
    });
  }
  check();
}

async function getStoreStatus(plugin) {
  plugin.assertActive();
  if (!plugin.storeMoving) { await plugin.readTeam(); await plugin.readDevices(); }
  const adapter = plugin.app.vault.adapter, layout = currentLayout(), { ready, waiting, members, devices } = plugin.storeReadiness(), state = plugin.storeState;
  let legacy = 0, marker = null, unfinished = false;
  if (plugin.storeMoving) legacy = Math.max(0, state.total - state.done);
  else { try { legacy = (await walk(adapter, LEGACY_ROOT)).files.filter(p => !/(?:^|\/)(?:\.DS_Store|Thumbs\.db)$/.test(p)).length; } catch {} }
  if (layout === 2) { try { marker = JSON.parse(await adapter.read(markerPath())); } catch {} }
  else if (!plugin.storeMoving) unfinished = await unfinishedMove(plugin);
  return {
    layout, ready, waiting, waitingDevices: devices, legacy, members, unfinished, tieBreaker: plugin.team().tieBreaker,
    moving: plugin.storeMoving, progress: plugin.storeMoving ? { done: state.done, total: state.total } : null,
    movedBy: marker?.movedBy || "", movedAt: marker?.movedAt || "",
    last: state.result ? { ...state.result, kept: state.result.kept.slice(0, 50), failed: (state.result.failed || []).slice(0, 50), unresolved: (state.result.unresolved || []).slice(0, 50) } : null,
    error: state.error,
  };
}

async function unfinishedMove(plugin) {
  if (currentLayout() === 2) return false;
  try { return (await walk(plugin.app.vault.adapter, rootOf(2))).files.length > 0; } catch { return false; }
}

async function noteUnfinishedMove(plugin) {
  const unfinished = !plugin.storeMoving && await unfinishedMove(plugin);
  plugin.setIssue("store-move", unfinished ? new Error(t("A store move stopped before it finished, so Orbit Sync stays paused on the tie-breaker's device.")) : null);
}

async function migrateStoreLayout(plugin, args = {}) {
  plugin.assertActive();
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some(k => k !== "force") || (Object.hasOwn(args, "force") && typeof args.force !== "boolean")) {
    throw refuse(t("store.migrate takes only force (true or false)."), "INVALID_ARGUMENT");
  }
  if (plugin.storeClaimed || plugin.storeMoving) throw refuse(t("The store is already moving. Please wait."), "CONFLICT");
  if (currentLayout() === 2) throw refuse(t("The shared records are already in {path}.", { path: `${rootOf(2)}/` }), "CONFLICT");
  plugin.storeClaimed = true;
  try { await moveClaimedStore(plugin, args); } finally { plugin.storeClaimed = false; }
  return getStoreStatus(plugin);
}

async function moveClaimedStore(plugin, args) {
  const unfinished = await unfinishedMove(plugin);
  if (unfinished) { try { await plugin.refresh(); } catch {} } else await plugin.refresh();
  plugin.assertActive();
  const actor = plugin.getActor(), team = plugin.team();
  if (!actor) throw refuse(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."), "NOT_READY");
  if (!team.tieBreaker) throw refuse(t("Choose the team's tie-breaker first: only the tie-breaker moves the store."), "NOT_READY");
  if (actor !== team.tieBreaker) throw refuse(t("Only the tie-breaker @{login} can move the store.", { login: team.tieBreaker }), "FORBIDDEN");
  if (!unfinished && plugin.journal.errors().length) throw refuse(t("Fix the collaboration journal's diagnostics before moving the store."), "NOT_READY");
  if (!unfinished && !plugin.getMembers().length) throw refuse(t("Orbit knows no team members yet, so it cannot check that everyone is ready. The store stays where it is."), "NOT_READY");
  const { waiting } = plugin.storeReadiness();
  if (!unfinished && waiting.length && args.force !== true) {
    throw refuse(t("Not every member runs Orbit Collab 0.0.6 or later yet: {members}. Wait until they update Orbit, or pass force: true.", { members: waiting.map(l => `@${l}`).join(", ") }), "NOT_READY");
  }
  const sync = pluginApi(plugin.app, "orbit-sync");
  if (typeof sync?.pause !== "function" || typeof sync?.resume !== "function") fail("Orbit Sync must sync this device to move the store, so the team receives the move as one commit.");
  plugin.storeMoving = true;
  plugin.storeState = { phase: "pausing", done: 0, total: 0, result: null, error: "" };
  plugin.storeChanged();
  let resume = false, started = false;
  try {
    await sync.pause(0);
    await waitForSyncPause(sync, plugin, 30000, t("Orbit Sync did not pause, so the store did not move."));
    plugin.storeState.phase = "moving";
    plugin.storeChanged();
    const targetPath = `${rootOf(2)}/`, notice = new Notice(t("Moving Orbit's shared records to {path}…", { path: targetPath }), 0);
    let last = 0;
    started = true;
    const result = await plugin.withJournal(async () => {
      const moved = await moveStore(plugin.app, {
        actor,
        progress: ({ done, total }) => {
          if (plugin.disposed) fail("Orbit Identity was reloaded while it moved the store, so the move stopped. Orbit Sync stays paused; move the store again to finish it.");
          Object.assign(plugin.storeState, { done, total });
          if (Date.now() - last > 500 || done === total) {
            last = Date.now();
            notice.setMessage?.(t("Moving Orbit's shared records: {done} of {total} files…", { done, total }));
            plugin.storeChanged();
          }
        },
      });
      if (moved.marker) setLayout(2);
      return moved;
    });
    notice.hide();
    plugin.storeState.result = result;
    if (!result.marker) {
      fail("{count} file(s) could not be moved, so the store keeps its old layout and Orbit Sync stays paused: {files}. Fix them, then move the store again.", {
        count: result.failed.length, files: result.failed.slice(0, 3).map(i => i.path).join(", "),
      });
    }
    resume = true;
    await onLayoutSwitched(plugin, 2);
    const doneMsg = result.kept.length
      ? t("Orbit moved its shared records to {path}. {count} file(s) kept both copies because of a name clash; see Identity's settings.", { path: targetPath, count: result.kept.length })
      : result.unresolved?.length
        ? t("Orbit moved its shared records to {path}. {count} link(s) in moved notes point to no file; see Identity's settings.", { path: targetPath, count: result.unresolved.length })
        : t("Orbit moved its shared records to {path}.", { path: targetPath });
    new Notice(doneMsg, 10000);
  } catch (error) {
    plugin.storeState.error = messageOf(error);
    if (!started || (plugin.storeState.result && !plugin.storeState.result.moved && !plugin.storeState.result.removed)) resume = true;
    new Notice(plugin.storeState.error, 15000);
    throw error;
  } finally {
    plugin.storeMoving = false;
    plugin.storeState.phase = "";
    if (plugin.storeState.result?.marker) { try { await plugin.workspaceService.ensureStore(); } catch {} }
    if (resume) {
      try { await sync.resume(); }
      catch (error) { plugin.setIssue("store", new Error(t("Resume Orbit Sync by hand: {error}", { error: messageOf(error) }))); }
    }
    await noteUnfinishedMove(plugin);
    plugin.storeChanged();
  }
}

async function onLayoutSwitched(plugin, layout) {
  if (plugin.disposed || !plugin.workspaceService) return;
  const ws = plugin.workspaceService;
  plugin.teamState = { ...plugin.teamState, stat: undefined };
  plugin.devices.clear();
  ws.persisted = null;
  await reloadAccountStates();
  try { await ws.loadScope(); } catch {}
  if (plugin.getActor() && !plugin.storeMoving) { try { await ws.ensureStore(); } catch {} }
  ws.schedule();
  ws.schedulePacking?.();
  try { await plugin.refresh(); } catch {}
  plugin.app.workspace.trigger("orbit-workspace:changed");
  plugin.storeChanged();
  if (layout === 2) plugin.scheduleTidy(2000);
  plugin.lifecycle?.layoutSwitched();
  plugin.references?.layoutSwitched?.();
}

async function tidyLegacyStore(plugin) {
  if (plugin.disposed || plugin.storeMoving || currentLayout() !== 2 || !plugin.getActor()) return;
  try {
    const result = await plugin.withJournal(() => tidyLegacy(plugin.app));
    const kept = result.kept.filter(i => i.reason === "clash" || i.reason === "time");
    plugin.setIssue("store", kept.length ? new Error(t("{count} file(s) in {legacy} differ from their copy in {path} and stay where they are for review: {files}", {
      count: kept.length, legacy: `${LEGACY_ROOT}/`, path: `${rootOf(2)}/`, files: kept.slice(0, 3).map(i => i.path).join(", "),
    })) : null);
    if (result.moved || result.removed) { try { await plugin.refresh(); } catch {} plugin.storeChanged(); }
  } catch (error) {
    plugin.setIssue("store", new Error(t("Orbit could not tidy the old store folder: {error}", { error: messageOf(error) })));
  }
}

function perfDayKey(text, month) {
  const first = String(text || "").split("\n", 1)[0];
  if (first) { try { const ts = JSON.parse(first)?.ts; if (typeof ts === "string" && /^\d{4}-\d{2}-\d{2}/.test(ts)) return ts.slice(0, 10); } catch {} }
  const today = new Date().toISOString().slice(0, 10);
  return typeof month === "string" && /^\d{4}-\d{2}$/.test(month) && !today.startsWith(month) ? `${month}-01` : today;
}

async function ensureLocalPerfDir(base) {
  if (typeof base !== "string" || !base || !fs?.promises?.lstat) return null;
  const realBase = await fs.promises.realpath(base).catch(() => null);
  if (!realBase || !(await fs.promises.stat(realBase).catch(() => null))?.isDirectory()) return null;
  let current = realBase;
  for (const seg of [".git", "orbit-sync", "diagnostics"]) {
    current = path.join(current, seg);
    let st = await lstatOrNull(current);
    if (!st) {
      try { await fs.promises.mkdir(current); } catch (err) { if (err?.code !== "EEXIST") throw err; }
      st = await fs.promises.lstat(current).catch(() => null);
    }
    if (!st || st.isSymbolicLink() || !st.isDirectory()) return null;
  }
  const realTarget = await fs.promises.realpath(current).catch(() => null);
  const rel = realTarget ? path.relative(foldCase(realBase), foldCase(realTarget)) : "";
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? current : null;
}

function localPerfWriter(adapter) {
  let queue = Promise.resolve(), prunedDay = "";
  return (month, text) => {
    if (typeof text !== "string" || !text) return Promise.resolve();
    const run = queue.then(async () => {
      const dir = await ensureLocalPerfDir(adapter.getBasePath?.());
      if (!dir) return;
      const day = perfDayKey(text, month), target = path.join(dir, `${day}.jsonl`), st = await lstatOrNull(target);
      if (st && (st.isSymbolicLink() || !st.isFile())) return;
      if (st && st.size + Buffer.byteLength(text, "utf8") > LOCAL_PERF_MAX_BYTES) {
        const backup = path.join(dir, `${day}.1.jsonl`), bSt = await lstatOrNull(backup);
        if (bSt && (bSt.isSymbolicLink() || !bSt.isFile())) return;
        await fs.promises.rename(target, backup);
      }
      await fs.promises.appendFile(target, text, "utf8");
      if (prunedDay !== day) {
        prunedDay = day;
        const cutoff = Date.parse(`${day}T00:00:00Z`) - LOCAL_PERF_KEEP_DAYS * DAY_MS;
        for (const name of await fs.promises.readdir(dir)) {
          const m = LOCAL_PERF_FILE_RE.exec(name), ms = m ? Date.parse(`${m[1]}T00:00:00Z`) : NaN;
          if (!Number.isFinite(ms) || ms >= cutoff) continue;
          const file = path.join(dir, name), fst = await fs.promises.lstat(file).catch(() => null);
          if (fst && !fst.isSymbolicLink() && fst.isFile()) await fs.promises.unlink(file).catch(() => {});
        }
      }
    });
    queue = run.catch(() => {});
    return run;
  };
}

function configureDiagnosticsSink(plugin) {
  const actor = plugin.getActor(), device = plugin.deviceId();
  if (plugin.disposed || !actor || !device || !plugin.layoutStarted || !plugin.layoutConfirmed) return;
  const key = `${actor}:${device}:${currentLayout()}:${rootOf(2)}`;
  if (plugin.diagnosticsKey === key) return;
  plugin.diagnosticsKey = key;
  const sink = sinkOf(plugin.app), adapter = plugin.app.vault.adapter;
  const write = fileWriter({
    adapter, folder: () => place("diagnostics"), login: actor, device,
    check: p => { if (plugin.storeMoving) throw new Error("The store is moving; diagnostics wait for the next flush."); assertPhysicalPath(adapter.getBasePath?.(), p); },
    mkdir: p => plugin.ensureFolders(parentFolders(p)),
  });
  sink.configure({ host: plugin, login: actor, device, write, writePerf: localPerfWriter(adapter), shared: true, base: adapter.getBasePath?.() || "" });
  if ("orbitOwner" in sink) sink.orbitOwner = plugin;
  void writeStoreCatalog(plugin).catch(err => plugin.logger?.warn("catalog.write-failed", { error: messageOf(err) }));
  void writeMissingPropertyTypes(plugin).catch(err => plugin.logger?.warn("properties.types-failed", { error: messageOf(err) }));
}

async function writeMissingPropertyTypes(plugin) {
  const actor = plugin.getActor();
  if (plugin.typesChecked || plugin.disposed || !actor || !plugin.isAdmin(actor)) return 0;
  plugin.typesChecked = true;
  const canonical = new Map(properties.ORDER.map(k => [k.toLowerCase(), k]));
  const nameOf = k => canonical.get(k.toLowerCase()) ?? k;
  const pageKeys = new Set(properties.KINDS.human.required.map(k => k.toLowerCase()));
  const manager = plugin.app.metadataTypeManager;
  if (typeof manager?.setType === "function" && manager.types && typeof manager.types === "object") {
    const known = new Set(Object.keys(manager.types).map(k => k.toLowerCase()));
    const added = Object.entries(properties.TYPES).filter(([k]) => !known.has(k.toLowerCase()));
    for (const [k, type] of added) manager.setType(nameOf(k), type);
    return added.length;
  }
  const adapter = plugin.app.vault.adapter, file = `${plugin.app.vault.configDir}/types.json`;
  const value = await adapter.exists(file) ? JSON.parse(await adapter.read(file)) : { types: {} };
  if (!value || typeof value.types !== "object" || Array.isArray(value.types)) return 0;
  const present = new Map(Object.keys(value.types).map(k => [k.toLowerCase(), k]));
  let changed = 0;
  for (const [k, type] of Object.entries(properties.TYPES)) {
    const name = nameOf(k), found = present.get(k.toLowerCase());
    if (found === name || (found !== undefined && !pageKeys.has(k.toLowerCase()))) continue;
    value.types[name] = found === undefined ? type : value.types[found];
    if (found !== undefined) delete value.types[found];
    changed++;
  }
  if (!changed) return 0;
  await adapter.write(file, `${JSON.stringify(value, null, 2)}\n`);
  return changed;
}

async function writeStoreCatalog(plugin) {
  const actor = plugin.getActor();
  if (!actor || !plugin.isAdmin(actor) || plugin.storeMoving || plugin.disposed) return false;
  const adapter = plugin.app.vault.adapter, file = place("catalog"), text = catalogText(currentLayout());
  assertPhysicalPath(adapter.getBasePath?.(), file);
  if (await adapter.exists(file) && await adapter.read(file) === text) return false;
  await plugin.ensureFolders(parentFolders(file));
  await adapter.write(file, text);
  return true;
}

module.exports = {
  getStoreStatus, migrateStoreLayout, noteUnfinishedMove, onLayoutSwitched, tidyLegacyStore,
  configureDiagnosticsSink, writeMissingPropertyTypes, writeStoreCatalog, waitForSyncPause,
};
