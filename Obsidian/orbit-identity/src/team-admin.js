"use strict";
// Team settings (team.json), device readiness tracking, and admin (maintainer) resolution.

const { validLogin } = require("../../orbit-core/runtime/login");
const { validateTeam, validateDevice, TEAM_DEFAULTS, DECISION_FORMAT } = require("../../orbit-core/collab/core-constants");
const { place } = require("../../orbit-collab-core/store-layout");
const { assertPhysicalPath } = require("../../orbit-collab-core/markdown");
const vaultPaths = require("../../orbit-collab-core/vault-paths");
const { t } = require("../../orbit-core/runtime/i18n");
const { teamSettings, messageOf } = require("./ui");

const TEAM_KEY = "orbit-identity-team";
const TEAM_BYTES = 16384;
const DEVICE_BYTES = 4096;
const SYNC_BYTES = 262144;
const STORE_BUILD = [0, 0, 6];

function parentFolders(path) {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

function buildAtLeast(build, minimum) {
  const parts = String(build || "").split("+")[0].split("-")[0].split(".").map(Number);
  for (let index = 0; index < 3; index++) {
    if (!Number.isInteger(parts[index])) return false;
    if (parts[index] !== minimum[index]) return parts[index] > minimum[index];
  }
  return true;
}

const readsLayout2 = build => buildAtLeast(build, STORE_BUILD);
const syncFileOf = app => vaultPaths.teamConfigPath(vaultPaths.rootNames(app), "sync.json");
const isSyncFile = path => typeof path === "string" && vaultPaths.agentFolderOf(path) === "tools" && path.slice(path.indexOf("/") + 1) === `${vaultPaths.TEAM_CONFIG}/sync.json`;
const adminLogins = list => Array.isArray(list) ? [...new Set(list.filter(item => typeof item === "string").map(item => item.trim().toLowerCase()).filter(validLogin))].sort() : [];

function keptTieBreaker(plugin) {
  const kept = plugin.localValue(TEAM_KEY)?.tieBreaker;
  return typeof kept === "string" && validLogin(kept) ? kept : "";
}

/** Read team.json if stat changed; keep last tie-breaker on missing or invalid file. */
async function readTeamState(plugin) {
  if (plugin.disposed) return;
  let file = plugin.app.vault.getAbstractFileByPath?.(place("team")) || null;
  if (!file && !plugin.layoutStarted && typeof plugin.app.vault.adapter?.stat === "function") {
    const disk = await plugin.app.vault.adapter.stat(place("team")).catch(() => null);
    if (disk?.type === "file") file = { stat: { size: disk.size, mtime: disk.mtime } };
  }
  const stat = file ? file.stat ? `${file.stat.size}:${file.stat.mtime}` : null : "";
  if (stat !== null && stat === plugin.teamState.stat) return;
  let settings = { ...TEAM_DEFAULTS }, problem = "";
  if (file) {
    try {
      if (Array.isArray(file.children) || file.stat?.size > TEAM_BYTES) throw new Error(t("Team settings must be one small JSON file."));
      assertPhysicalPath(plugin.app.vault.adapter.getBasePath?.(), place("team"));
      let text;
      try { text = await plugin.app.vault.adapter.read(place("team")); } catch { return; }
      settings = validateTeam(JSON.parse(text));
    } catch (error) { problem = messageOf(error); }
  }
  if (plugin.disposed) return;
  const kept = keptTieBreaker(plugin);
  if (problem || !file) settings = { ...TEAM_DEFAULTS, tieBreaker: kept };
  else if (plugin.localValue(TEAM_KEY)?.tieBreaker !== settings.tieBreaker) plugin.saveLocalValue(TEAM_KEY, { tieBreaker: settings.tieBreaker });
  const before = JSON.stringify([plugin.teamState.settings, plugin.teamState.problem]);
  plugin.teamState = { settings, stat, problem };
  plugin.setIssue("team", problem ? new Error(settings.tieBreaker
    ? t("The team settings in {path} are invalid, so Orbit keeps the last valid tie-breaker (@{login}) and turns decision editing off until the file is repaired: {error}", { path: place("team"), login: settings.tieBreaker, error: problem })
    : t("The team settings in {path} are invalid, so Orbit uses the defaults (no tie-breaker, decision editing off): {error}", { path: place("team"), error: problem }))
    : !file && kept ? new Error(t("The team settings file {path} is missing, so Orbit keeps the last valid tie-breaker (@{login}) and turns decision editing off until the file is restored.", { path: place("team"), login: kept }))
      : null);
  if (JSON.stringify([settings, problem]) !== before) plugin.teamChanged();
}

/** Read changed device readiness records from the devices store folder. */
async function readDevicesState(plugin) {
  if (plugin.disposed) return;
  const folder = plugin.app.vault.getAbstractFileByPath?.(place("devices")), seen = new Set(), problems = [];
  let changed = false;
  for (const child of Array.isArray(folder?.children) ? folder.children : []) {
    const path = child.path, name = path.slice(place("devices").length + 1);
    if (name === "README.md" || name === ".DS_Store") continue;
    seen.add(path);
    const stat = child.stat ? `${child.stat.size}:${child.stat.mtime}` : null, cached = plugin.devices.get(path);
    if (cached && stat !== null && cached.stat === stat) { if (cached.problem) problems.push(cached.problem); continue; }
    let record = null, problem = "";
    try {
      if (Array.isArray(child.children) || child.stat?.size > DEVICE_BYTES) throw new Error(t("A device readiness record must be one small JSON file."));
      assertPhysicalPath(plugin.app.vault.adapter.getBasePath?.(), path);
      let text;
      try { text = await plugin.app.vault.adapter.read(path); } catch { continue; }
      record = validateDevice(JSON.parse(text), name);
    } catch (error) { problem = `${messageOf(error)} (${path})`; }
    plugin.devices.set(path, { stat, record, problem });
    changed = true;
    if (problem) problems.push(problem);
  }
  for (const path of [...plugin.devices.keys()]) if (!seen.has(path)) { plugin.devices.delete(path); changed = true; }
  if (plugin.disposed) return;
  plugin.setIssue("devices", problems.length ? new Error(t("{count} device readiness record(s) could not be read and are ignored: {files}", { count: problems.length, files: problems.slice(0, 3).join(" ") })) : null);
  if (changed) plugin.app.workspace.trigger("orbit-team:changed");
}

function buildReadinessSummary(plugin) {
  const devices = [...plugin.devices.values()].map(entry => entry.record).filter(Boolean)
    .map(({ login, device, build, decisionFormat, at }) => ({ login, device, build, decisionFormat, at }))
    .sort((a, b) => a.login.localeCompare(b.login) || b.at.localeCompare(a.at));
  const members = plugin.getMembers().map(member => member.id), ready = new Set(devices.filter(item => item.decisionFormat >= DECISION_FORMAT).map(item => item.login));
  return {
    ready: members.filter(login => ready.has(login)),
    waiting: members.filter(login => !ready.has(login)),
    devices,
    members: members.map(login => ({
      login,
      ready: ready.has(login),
      devices: devices.filter(item => item.login === login).map(({ device, build, decisionFormat, at }) => ({ device, build, decisionFormat, recordedAt: at })),
    })),
  };
}

/** Persist tie-breaker or decision format changes to team.json. */
async function saveTeamPatch(plugin, patch) {
  plugin.assertActive();
  if (!patch || typeof patch !== "object" || Array.isArray(patch) || Object.keys(patch).some(key => !["tieBreaker", "decisionFormat", "force"].includes(key))
    || (Object.hasOwn(patch, "tieBreaker") && patch.tieBreaker !== "" && !validLogin(patch.tieBreaker))
    || (Object.hasOwn(patch, "decisionFormat") && patch.decisionFormat !== 1 && patch.decisionFormat !== 2)
    || (Object.hasOwn(patch, "force") && typeof patch.force !== "boolean")) {
    throw new Error(t("Team settings take tieBreaker (a lowercase GitHub login or an empty text), decisionFormat (1 or 2) and force (true or false)."));
  }
  if (plugin.teamSaving) throw new Error(t("Team settings are already being saved. Please wait."));
  plugin.teamSaving = true;
  try {
    const actor = plugin.getActor(), adapter = plugin.app.vault.adapter, at = new Date().toISOString();
    if (!actor) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    assertPhysicalPath(adapter.getBasePath?.(), place("team"));
    const exists = await adapter.exists(place("team"));
    let current = { ...TEAM_DEFAULTS, tieBreaker: exists ? "" : keptTieBreaker(plugin) };
    if (exists) {
      try { current = validateTeam(JSON.parse(await adapter.read(place("team")))); }
      catch (error) { throw new Error(t("The team settings in {path} are invalid. Repair or remove the file before changing them: {error}", { path: place("team"), error: messageOf(error) })); }
    }
    if (current.tieBreaker && actor !== current.tieBreaker) throw new Error(t("Only the tie-breaker @{login} can change the team settings.", { login: current.tieBreaker }));
    const next = { ...current };
    if (Object.hasOwn(patch, "tieBreaker")) next.tieBreaker = patch.tieBreaker;
    if (Object.hasOwn(patch, "decisionFormat") && patch.decisionFormat !== current.decisionFormat) {
      if (patch.decisionFormat < current.decisionFormat) throw new Error(t("Decision editing stays on once the team uses decision format 2."));
      if (!plugin.getMembers().length) throw new Error(t("Orbit knows no team members yet, so it cannot check that everyone is ready. Decision format 2 stays off."));
      if (plugin.journal.errors().length) throw new Error(t("Fix the collaboration journal's diagnostics before switching the decision format."));
      await readDevicesState(plugin);
      const { waiting } = buildReadinessSummary(plugin);
      if (waiting.length && patch.force !== true) throw new Error(t("Not every member runs a build that reads decision format 2 yet: {members}. Wait until they update Orbit, or pass force: true.", { members: waiting.map(login => `@${login}`).join(", ") }));
      Object.assign(next, { decisionFormat: patch.decisionFormat, decisionFormatBy: actor, decisionFormatAt: at });
    }
    if (exists && JSON.stringify(next) === JSON.stringify(current)) return plugin.team();
    const value = { schema: 1, tieBreaker: next.tieBreaker, decisionFormat: next.decisionFormat,
      ...(next.decisionFormatBy ? { decisionFormatBy: next.decisionFormatBy, decisionFormatAt: next.decisionFormatAt } : {}), changedBy: actor, changedAt: at };
    const settings = validateTeam(value);
    await plugin.ensureFolders(parentFolders(place("team")));
    assertPhysicalPath(adapter.getBasePath?.(), place("team"));
    if (plugin.disposed || plugin.getActor() !== actor) throw new Error(t("Your Git identity changed. Review it and try again."));
    await adapter.write(place("team"), `${JSON.stringify(value, null, 2)}\n`);
    const before = JSON.stringify([plugin.teamState.settings, plugin.teamState.problem]);
    plugin.teamState = { settings, stat: null, problem: "" };
    plugin.saveLocalValue(TEAM_KEY, { tieBreaker: settings.tieBreaker });
    plugin.setIssue("team", null);
    if (JSON.stringify([settings, ""]) !== before) plugin.teamChanged();
    try { await plugin.withJournal(() => plugin.journal.refresh()); } catch { /* Diagnostics stay visible as before. */ }
    return plugin.team();
  } finally {
    plugin.teamSaving = false;
    if (!plugin.disposed) plugin.changed();
  }
}

function buildReadiness(plugin, reads, now = Date.now(), { lasting = false } = {}) {
  const all = [...plugin.devices.values()].map(entry => entry.record).filter(Boolean);
  const recent = all.filter(item => now - Date.parse(item.at) <= 30 * 86400000);
  const blocking = recent.filter(item => !reads(item.build));
  const members = plugin.getMembers().map(member => member.id);
  const ready = new Set(members.filter(login => (lasting ? all : recent).some(item => item.login === login && reads(item.build)) && !blocking.some(item => item.login === login)));
  const devices = blocking.map(item => ({ login: item.login, device: item.device.slice(0, 8), build: item.build, at: item.at }))
    .sort((a, b) => a.login.localeCompare(b.login) || a.device.localeCompare(b.device));
  return {
    ready: members.filter(login => ready.has(login)),
    waiting: members.filter(login => !ready.has(login)),
    devices,
    members: members.map(login => ({
      login,
      ready: ready.has(login),
      builds: [...new Set(recent.filter(item => item.login === login).map(item => item.build))],
      waiting: devices.filter(item => item.login === login),
    })),
  };
}

/** Resolve admins from sync.json when present; fall back to team.json tie-breaker during partial enablement. */
async function readSyncFileAdmins(plugin) {
  try {
    const adapter = plugin.app.vault.adapter;
    const file = syncFileOf(plugin.app);
    if (await adapter.exists(file)) {
      const text = await adapter.read(file);
      if (text.length <= SYNC_BYTES) {
        const admins = adminLogins(JSON.parse(text)?.maintainers);
        if (admins.length) return admins;
      }
    }
    if (!plugin.teamState?.settings?.tieBreaker && plugin.teamState?.stat === null) await readTeamState(plugin);
    const tieBreaker = plugin.teamState?.settings?.tieBreaker;
    return tieBreaker && validLogin(tieBreaker) ? [tieBreaker] : [];
  } catch {
    return [];
  }
}

async function refreshAdminList(plugin) {
  if (plugin.disposed) return;
  const team = teamSettings(plugin.app, "orbit-identity");
  let next;
  if (team?.managed === true) next = adminLogins(team.maintainers);
  else {
    if (plugin.syncFileAdmins === null) plugin.syncFileAdmins = await readSyncFileAdmins(plugin);
    next = plugin.syncFileAdmins;
  }
  if (plugin.disposed || JSON.stringify(next) === JSON.stringify(plugin.adminList)) return;
  plugin.adminList = next;
  plugin.changed();
  plugin.settingTab?.settingsChanged?.();
  if (plugin.diagnosticsKey) {
    void plugin.writeCatalog().catch(error => plugin.logger?.warn("catalog.write-failed", { error: messageOf(error) }));
    void plugin.writePropertyTypes().catch(error => plugin.logger?.warn("properties.types-failed", { error: messageOf(error) }));
  }
}

module.exports = {
  TEAM_KEY,
  parentFolders,
  readsLayout2,
  isSyncFile,
  adminLogins,
  readTeamState,
  keptTieBreaker,
  readDevicesState,
  buildReadinessSummary,
  saveTeamPatch,
  buildReadiness,
  refreshAdminList,
  readSyncFileAdmins,
};
