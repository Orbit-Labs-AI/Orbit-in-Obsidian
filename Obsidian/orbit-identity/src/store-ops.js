"use strict";
// Store layout lifecycle, legacy cleanup, diagnostics sink configuration, and catalog/property maintenance.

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
const { messageOf } = require("./ui");
const { parentFolders } = require("./team-admin");

async function getStoreStatus(plugin) {
  plugin.assertActive();
  if (!plugin.storeMoving) { await plugin.readTeam(); await plugin.readDevices(); }
  const adapter = plugin.app.vault.adapter, layout = currentLayout(), { ready, waiting, members, devices } = plugin.storeReadiness();
  let legacy = 0, marker = null;
  if (plugin.storeMoving) legacy = Math.max(0, plugin.storeState.total - plugin.storeState.done);
  else { try { legacy = (await walk(adapter, LEGACY_ROOT)).files.filter(path => !/(?:^|\/)(?:\.DS_Store|Thumbs\.db)$/.test(path)).length; } catch { legacy = 0; } }
  if (layout === 2) { try { marker = JSON.parse(await adapter.read(markerPath())); } catch { marker = null; } }
  const state = plugin.storeState;
  let unfinished = false;
  if (layout === 1 && !plugin.storeMoving) { try { unfinished = (await walk(adapter, rootOf(2))).files.length > 0; } catch { unfinished = false; } }
  return {
    layout,
    ready,
    waiting,
    waitingDevices: devices,
    legacy,
    members,
    unfinished,
    tieBreaker: plugin.team().tieBreaker,
    moving: plugin.storeMoving,
    progress: plugin.storeMoving ? { done: state.done, total: state.total } : null,
    movedBy: marker?.movedBy || "",
    movedAt: marker?.movedAt || "",
    last: state.result ? { ...state.result, kept: state.result.kept.slice(0, 50), failed: (state.result.failed || []).slice(0, 50), unresolved: (state.result.unresolved || []).slice(0, 50) } : null,
    error: state.error,
  };
}

async function migrateStoreLayout(plugin, args = {}) {
  plugin.assertActive();
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some(key => key !== "force") || (Object.hasOwn(args, "force") && typeof args.force !== "boolean")) {
    throw new Error(t("store.migrate takes only force (true or false)."));
  }
  if (plugin.storeMoving) throw new Error(t("The store is already moving. Please wait."));
  if (currentLayout() === 2) throw new Error(t("The shared records are already in {path}.", { path: `${rootOf(2)}/` }));
  let unfinished = false;
  try { unfinished = (await walk(plugin.app.vault.adapter, rootOf(2))).files.length > 0; } catch { unfinished = false; }
  if (unfinished) { try { await plugin.refresh(); } catch { /* Diagnostics are expected half way through a move. */ } }
  else await plugin.refresh();
  plugin.assertActive();
  const actor = plugin.getActor(), team = plugin.team();
  if (!actor) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
  if (!team.tieBreaker) throw new Error(t("Choose the team's tie-breaker first: only the tie-breaker moves the store."));
  if (actor !== team.tieBreaker) throw new Error(t("Only the tie-breaker @{login} can move the store.", { login: team.tieBreaker }));
  if (!unfinished && plugin.journal.errors().length) throw new Error(t("Fix the collaboration journal's diagnostics before moving the store."));
  if (!unfinished && !plugin.getMembers().length) throw new Error(t("Orbit knows no team members yet, so it cannot check that everyone is ready. The store stays where it is."));
  const { waiting } = plugin.storeReadiness();
  if (!unfinished && waiting.length && args.force !== true) throw new Error(t("Not every member runs Orbit Collab 0.0.6 or later yet: {members}. Wait until they update Orbit, or pass force: true.", { members: waiting.map(login => `@${login}`).join(", ") }));
  const sync = plugin.app.plugins?.plugins?.["orbit-sync"]?.api;
  if (typeof sync?.pause !== "function" || typeof sync?.resume !== "function") throw new Error(t("Orbit Sync must sync this device to move the store, so the team receives the move as one commit."));
  plugin.storeMoving = true;
  plugin.storeState = { phase: "pausing", done: 0, total: 0, result: null, error: "" };
  plugin.storeChanged();
  let resume = false, started = false;
  try {
    await sync.pause(0);
    for (let tries = 0; !sync.status()?.paused; tries++) {
      if (tries >= 60) throw new Error(t("Orbit Sync did not pause, so the store did not move."));
      await new Promise(resolve => window.setTimeout(resolve, 500));
    }
    plugin.storeState.phase = "moving"; plugin.storeChanged();
    const notice = new Notice(t("Moving Orbit's shared records to {path}…", { path: `${rootOf(2)}/` }), 0);
    let last = 0;
    started = true;
    const result = await plugin.withJournal(async () => {
      const moved = await moveStore(plugin.app, { actor, progress: ({ done, total }) => {
        Object.assign(plugin.storeState, { done, total });
        if (Date.now() - last > 500 || done === total) { last = Date.now(); notice.setMessage?.(t("Moving Orbit's shared records: {done} of {total} files…", { done, total })); plugin.storeChanged(); }
      } });
      if (moved.marker) setLayout(2);
      return moved;
    });
    notice.hide();
    plugin.storeState.result = result;
    if (!result.marker) {
      const failed = result.failed.slice(0, 3).map(item => item.path).join(", ");
      throw new Error(t("{count} file(s) could not be moved, so the store keeps its old layout and Orbit Sync stays paused: {files}. Fix them, then move the store again.", { count: result.failed.length, files: failed }));
    }
    resume = true;
    await onLayoutSwitched(plugin, 2);
    new Notice(result.kept.length
      ? t("Orbit moved its shared records to {path}. {count} file(s) kept both copies because of a name clash; see Identity's settings.", { path: `${rootOf(2)}/`, count: result.kept.length })
      : result.unresolved?.length ? t("Orbit moved its shared records to {path}. {count} link(s) in moved notes point to no file; see Identity's settings.", { path: `${rootOf(2)}/`, count: result.unresolved.length })
        : t("Orbit moved its shared records to {path}.", { path: `${rootOf(2)}/` }), 10000);
    return getStoreStatus(plugin);
  } catch (error) {
    plugin.storeState.error = messageOf(error);
    if (!started || (plugin.storeState.result && !plugin.storeState.result.moved && !plugin.storeState.result.removed)) resume = true;
    new Notice(plugin.storeState.error, 15000);
    throw error;
  } finally {
    plugin.storeMoving = false; plugin.storeState.phase = "";
    if (plugin.storeState.result?.marker) { try { await plugin.workspaceService.ensureStore(); } catch { /* Written with the next store write. */ } }
    if (resume) { try { await sync.resume(); } catch (error) { plugin.setIssue("store", new Error(t("Resume Orbit Sync by hand: {error}", { error: messageOf(error) }))); } }
    plugin.storeChanged();
  }
}

async function onLayoutSwitched(plugin, layout) {
  if (plugin.disposed || !plugin.workspaceService) return;
  plugin.teamState = { ...plugin.teamState, stat: undefined };
  plugin.devices.clear();
  plugin.workspaceService.persisted = null;
  await reloadAccountStates();
  try { await plugin.workspaceService.loadScope(); } catch { /* The scope problem shows as a diagnostic. */ }
  if (plugin.getActor() && !plugin.storeMoving) { try { await plugin.workspaceService.ensureStore(); } catch { /* Written with the next store write. */ } }
  plugin.workspaceService.schedule();
  plugin.workspaceService.schedulePacking?.();
  try { await plugin.refresh(); } catch { /* Problems stay in the status bar. */ }
  plugin.app.workspace.trigger("orbit-workspace:changed");
  plugin.storeChanged();
  if (layout === 2) plugin.scheduleTidy(2000);
  plugin.lifecycle?.layoutSwitched();
}

async function tidyLegacyStore(plugin) {
  if (plugin.disposed || plugin.storeMoving || currentLayout() !== 2 || !plugin.getActor()) return;
  try {
    const result = await plugin.withJournal(() => tidyLegacy(plugin.app));
    const kept = result.kept.filter(item => item.reason === "clash" || item.reason === "time");
    plugin.setIssue("store", kept.length ? new Error(t("{count} file(s) in {legacy} differ from their copy in {path} and stay where they are for review: {files}", {
      count: kept.length, legacy: `${LEGACY_ROOT}/`, path: `${rootOf(2)}/`, files: kept.slice(0, 3).map(item => item.path).join(", ") })) : null);
    if (result.moved || result.removed) { try { await plugin.refresh(); } catch { /* Shown in the status bar. */ } plugin.storeChanged(); }
  } catch (error) {
    plugin.setIssue("store", new Error(t("Orbit could not tidy the old store folder: {error}", { error: messageOf(error) })));
  }
}

const LOCAL_PERF_MAX_BYTES = 2 * 1048576;
const LOCAL_PERF_KEEP_DAYS = 14;
const LOCAL_PERF_DAY_MS = 86400000;
const LOCAL_PERF_FILE_RE = /^(\d{4}-\d{2}-\d{2})(?:\.1)?\.jsonl$/;

function perfDayKey(text, month) {
  const firstLine = String(text || "").split("\n", 1)[0];
  if (firstLine) {
    try {
      const ts = JSON.parse(firstLine)?.ts;
      if (typeof ts === "string" && /^\d{4}-\d{2}-\d{2}/.test(ts)) return ts.slice(0, 10);
    } catch { /* Fall back to UTC date below. */ }
  }
  const today = new Date().toISOString().slice(0, 10);
  if (typeof month === "string" && /^\d{4}-\d{2}$/.test(month) && !today.startsWith(month)) return `${month}-01`;
  return today;
}

async function ensureLocalPerfDir(base) {
  if (typeof base !== "string" || !base || !fs?.promises?.lstat) return null;
  const baseStat = await fs.promises.lstat(base).catch(() => null);
  if (!baseStat || baseStat.isSymbolicLink() || !baseStat.isDirectory()) return null;
  let current = base;
  for (const segment of [".git", "orbit-sync", "diagnostics"]) {
    current = path.join(current, segment);
    const stat = await fs.promises.lstat(current).catch(error => (error?.code === "ENOENT" ? null : Promise.reject(error)));
    if (stat) {
      if (stat.isSymbolicLink() || !stat.isDirectory()) return null;
    } else {
      try { await fs.promises.mkdir(current); }
      catch (error) {
        if (error?.code !== "EEXIST") throw error;
        const after = await fs.promises.lstat(current).catch(() => null);
        if (!after || after.isSymbolicLink() || !after.isDirectory()) return null;
      }
    }
  }
  const [realBase, realTarget] = await Promise.all([fs.promises.realpath(base), fs.promises.realpath(current)]);
  if (realTarget !== realBase && !realTarget.startsWith(`${realBase}${path.sep}`)) return null;
  return current;
}

function localPerfWriter(adapter) {
  let queue = Promise.resolve();
  let prunedDay = "";
  return (month, text) => {
    if (typeof text !== "string" || !text) return Promise.resolve();
    const run = queue.then(async () => {
      const dir = await ensureLocalPerfDir(adapter.getBasePath?.());
      if (!dir) return;
      const day = perfDayKey(text, month);
      const target = path.join(dir, `${day}.jsonl`);
      const targetStat = await fs.promises.lstat(target).catch(error => (error?.code === "ENOENT" ? null : Promise.reject(error)));
      if (targetStat && (targetStat.isSymbolicLink() || !targetStat.isFile())) return;
      const bytes = Buffer.byteLength(text, "utf8");
      if (targetStat && targetStat.size + bytes > LOCAL_PERF_MAX_BYTES) {
        const backup = path.join(dir, `${day}.1.jsonl`);
        const backupStat = await fs.promises.lstat(backup).catch(error => (error?.code === "ENOENT" ? null : Promise.reject(error)));
        if (backupStat?.isSymbolicLink() || (backupStat && !backupStat.isFile())) return;
        await fs.promises.rename(target, backup);
      }
      await fs.promises.appendFile(target, text, "utf8");
      if (prunedDay !== day) {
        prunedDay = day;
        const cutoffMs = Date.parse(`${day}T00:00:00Z`) - LOCAL_PERF_KEEP_DAYS * LOCAL_PERF_DAY_MS;
        for (const name of await fs.promises.readdir(dir)) {
          const match = LOCAL_PERF_FILE_RE.exec(name);
          if (!match) continue;
          const fileMs = Date.parse(`${match[1]}T00:00:00Z`);
          if (!Number.isFinite(fileMs) || fileMs >= cutoffMs) continue;
          const candidate = path.join(dir, name);
          const stat = await fs.promises.lstat(candidate).catch(() => null);
          if (stat && !stat.isSymbolicLink() && stat.isFile()) await fs.promises.unlink(candidate).catch(() => {});
        }
      }
    });
    queue = run.catch(() => {});
    return run;
  };
}

function configureDiagnosticsSink(plugin) {
  const actor = plugin.getActor(), device = plugin.deviceId();
  // Only after the store's layout has been read from the disk: the first configuration also writes the store catalog.
  if (plugin.disposed || !actor || !device || !plugin.layoutStarted || !plugin.layoutConfirmed) return;
  const key = `${actor}:${device}:${currentLayout()}:${rootOf(2)}`;
  if (plugin.diagnosticsKey === key) return;
  plugin.diagnosticsKey = key;
  const sink = sinkOf(plugin.app), adapter = plugin.app.vault.adapter;
  const write = fileWriter({
    adapter,
    folder: () => place("diagnostics"),
    login: actor,
    device,
    check: path => {
      if (plugin.storeMoving) throw new Error("The store is moving; diagnostics wait for the next flush.");
      assertPhysicalPath(adapter.getBasePath?.(), path);
    },
    mkdir: path => plugin.ensureFolders(parentFolders(path)),
  });
  const writePerf = localPerfWriter(adapter);
  sink.configure({ login: actor, device, write, writePerf, shared: true, base: adapter.getBasePath?.() || "" });
  sink.orbitOwner = plugin;
  void writeStoreCatalog(plugin).catch(error => plugin.logger?.warn("catalog.write-failed", { error: messageOf(error) }));
  void writeMissingPropertyTypes(plugin).catch(error => plugin.logger?.warn("properties.types-failed", { error: messageOf(error) }));
}

async function writeMissingPropertyTypes(plugin) {
  const actor = plugin.getActor();
  if (plugin.typesChecked || plugin.disposed || !actor || !plugin.isAdmin(actor)) return 0;
  plugin.typesChecked = true;
  const manager = plugin.app.metadataTypeManager;
  if (typeof manager?.setType === "function" && manager.types && typeof manager.types === "object") {
    const known = new Set(Object.keys(manager.types).map(key => key.toLowerCase()));
    const added = Object.entries(properties.TYPES).filter(([key]) => !known.has(key.toLowerCase()));
    for (const [key, type] of added) manager.setType(key, type);
    return added.length;
  }
  const adapter = plugin.app.vault.adapter, path = `${plugin.app.vault.configDir}/types.json`;
  const value = await adapter.exists(path) ? JSON.parse(await adapter.read(path)) : { types: {} };
  if (!value || typeof value.types !== "object" || Array.isArray(value.types)) return 0;
  const known = new Set(Object.keys(value.types).map(key => key.toLowerCase()));
  const added = Object.entries(properties.TYPES).filter(([key]) => !known.has(key.toLowerCase()));
  if (!added.length) return 0;
  for (const [key, type] of added) value.types[key] = type;
  await adapter.write(path, `${JSON.stringify(value, null, 2)}\n`);
  return added.length;
}

async function writeStoreCatalog(plugin) {
  const actor = plugin.getActor();
  if (!actor || !plugin.isAdmin(actor) || plugin.storeMoving || plugin.disposed) return false;
  const adapter = plugin.app.vault.adapter, path = place("catalog"), text = catalogText(currentLayout());
  assertPhysicalPath(adapter.getBasePath?.(), path);
  if (await adapter.exists(path) && await adapter.read(path) === text) return false;
  await plugin.ensureFolders(parentFolders(path));
  await adapter.write(path, text);
  return true;
}

module.exports = {
  getStoreStatus,
  migrateStoreLayout,
  onLayoutSwitched,
  tidyLegacyStore,
  configureDiagnosticsSink,
  writeMissingPropertyTypes,
  writeStoreCatalog,
};
