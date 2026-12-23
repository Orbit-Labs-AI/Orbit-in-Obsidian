"use strict";

const { validLogin } = require("../../orbit-core/runtime/login");
const { readRuleFile } = require("../../orbit-core/storage/rule-file");
const { validateTeam, validateDevice, TEAM_DEFAULTS, DECISION_FORMAT } = require("../../orbit-core/collab/core-constants");
const { place } = require("../../orbit-collab-core/store-layout");
const { assertPhysicalPath } = require("../../orbit-collab-core/markdown");
const vaultPaths = require("../../orbit-collab-core/vault-paths");
const { t } = require("../../orbit-core/runtime/i18n");
const { refuse, fail, pluginApi, teamSettings, messageOf } = require("./ui");

const TEAM_KEY = "orbit-identity-team", TEAM_BYTES = 16384, DEVICE_BYTES = 4096, SYNC_BYTES = 262144, STORE_BUILD = [0, 0, 6];
const ADMIN_RETRY_MS = 5000;
const mtimeOf = s => (typeof s?.mtimeMs === "number" ? s.mtimeMs : s?.mtime instanceof Date ? s.mtime.getTime() : s?.mtime ?? "");
const statSig = s => (s ? `${s.size}:${mtimeOf(s)}` : null);
const parentFolders = p => p.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"));
const syncFileOf = app => vaultPaths.teamConfigPath(vaultPaths.rootNames(app), "sync.json");
const isSyncFile = p => typeof p === "string" && vaultPaths.agentFolderOf(p) === "tools" && p.slice(p.indexOf("/") + 1) === `${vaultPaths.TEAM_CONFIG}/sync.json`;
const adminLogins = list => (Array.isArray(list) ? [...new Set(list.filter(x => typeof x === "string").map(x => x.trim().toLowerCase()).filter(validLogin))].sort() : []);

function readsLayout2(build) {
  const parts = String(build || "").split("+")[0].split("-")[0].split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (!Number.isInteger(parts[i])) return false;
    if (parts[i] !== STORE_BUILD[i]) return parts[i] > STORE_BUILD[i];
  }
  return true;
}

function keptTieBreaker(plugin) {
  const kept = plugin.localValue(TEAM_KEY)?.tieBreaker;
  return typeof kept === "string" && validLogin(kept) ? kept : "";
}

async function readTeamState(plugin) {
  if (plugin.disposed) return;
  const target = place("team"), adapter = plugin.app.vault.adapter;
  let file = plugin.app.vault.getAbstractFileByPath?.(target) || null;
  if (!file && !plugin.layoutStarted && typeof adapter?.stat === "function") {
    const disk = await adapter.stat(target).catch(() => null);
    if (disk?.type === "file") file = { stat: disk };
  }
  const stat = file ? statSig(file.stat) : "";
  if (stat !== null && stat === plugin.teamState.stat) return;
  let settings = { ...TEAM_DEFAULTS }, problem = "";
  if (file) {
    try {
      if (Array.isArray(file.children) || file.stat?.size > TEAM_BYTES) fail("Team settings must be one small JSON file.");
      assertPhysicalPath(adapter.getBasePath?.(), target);
      let text;
      try { text = await adapter.read(target); } catch { return; }
      settings = validateTeam(JSON.parse(text));
    } catch (error) { problem = messageOf(error); }
  }
  if (plugin.disposed) return;
  const kept = keptTieBreaker(plugin);
  if (problem || !file) settings = { ...TEAM_DEFAULTS, tieBreaker: kept };
  else if (plugin.localValue(TEAM_KEY)?.tieBreaker !== settings.tieBreaker) plugin.saveLocalValue(TEAM_KEY, { tieBreaker: settings.tieBreaker });
  const before = JSON.stringify([plugin.teamState.settings, plugin.teamState.problem]);
  plugin.teamState = { settings, stat, problem };
  plugin.setIssue("team", problem
    ? new Error(settings.tieBreaker
      ? t(
        "The team settings in {path} are invalid, so Orbit keeps the last valid tie-breaker (@{login}) and turns decision editing off until the file is repaired: {error}",
        { path: target, login: settings.tieBreaker, error: problem },
      )
      : t(
        "The team settings in {path} are invalid, so Orbit uses the defaults (no tie-breaker, decision editing off): {error}",
        { path: target, error: problem },
      ))
    : !file && kept
      ? new Error(t("The team settings file {path} is missing, so Orbit keeps the last valid tie-breaker (@{login}) and turns decision editing off until the file is restored.", { path: target, login: kept }))
      : null);
  if (JSON.stringify([settings, problem]) !== before) plugin.teamChanged();
}

async function readDevicesState(plugin) {
  if (plugin.disposed) return;
  const dir = place("devices"), adapter = plugin.app.vault.adapter, seen = new Set(), problems = [];
  let paths;
  if (typeof adapter?.list === "function") {
    try {
      const exists = typeof adapter.exists === "function" ? await adapter.exists(dir) : true;
      paths = exists ? ((await adapter.list(dir))?.files || []) : [];
    } catch { return; }
  } else {
    const folder = plugin.app.vault.getAbstractFileByPath?.(dir);
    if (!folder) return;
    paths = Array.isArray(folder.children) ? folder.children.filter(c => !Array.isArray(c.children)).map(c => c.path) : [];
  }
  let changed = false;
  for (const p of paths) {
    const name = p.slice(p.lastIndexOf("/") + 1);
    if (name === "README.md" || name === ".DS_Store") continue;
    seen.add(p);
    const cachedFile = plugin.app.vault.getAbstractFileByPath?.(p);
    const st = cachedFile?.stat || (typeof adapter?.stat === "function" ? await adapter.stat(p).catch(() => null) : null);
    const stat = statSig(st), cached = plugin.devices.get(p);
    if (cached && stat !== null && cached.stat === stat) { if (cached.problem) problems.push(cached.problem); continue; }
    let record = null, problem = "";
    try {
      if (Array.isArray(cachedFile?.children) || st?.type === "folder" || st?.size > DEVICE_BYTES) fail("A device readiness record must be one small JSON file.");
      assertPhysicalPath(adapter.getBasePath?.(), p);
      let text;
      try { text = await adapter.read(p); } catch { continue; }
      record = validateDevice(JSON.parse(text), name);
    } catch (error) { problem = `${messageOf(error)} (${p})`; }
    plugin.devices.set(p, { stat, record, problem });
    changed = true;
    if (problem) problems.push(problem);
  }
  for (const p of [...plugin.devices.keys()]) if (!seen.has(p)) { plugin.devices.delete(p); changed = true; }
  if (plugin.disposed) return;
  if (plugin.devices.size) await require("./device-activity").readDeviceActivity(plugin);
  if (plugin.disposed) return;
  plugin.setIssue("devices", problems.length ? new Error(t("{count} device readiness record(s) could not be read and are ignored: {files}", { count: problems.length, files: problems.slice(0, 3).join(" ") })) : null);
  if (changed) plugin.app.workspace.trigger("orbit-team:changed");
}

function partitionReadiness(plugin, readySet, devices, memberRow) {
  const members = plugin.getMembers().map(m => m.id);
  return { ready: members.filter(l => readySet.has(l)), waiting: members.filter(l => !readySet.has(l)), devices, members: members.map(l => ({ login: l, ready: readySet.has(l), ...memberRow(l) })) };
}

function buildReadinessSummary(plugin) {
  const devices = [...plugin.devices.values()].map(e => e.record).filter(Boolean)
    .map(({ login, device, build, decisionFormat, at }) => ({ login, device, build, decisionFormat, at }))
    .sort((a, b) => a.login.localeCompare(b.login) || b.at.localeCompare(a.at));
  const ready = new Set(devices.filter(d => d.decisionFormat >= DECISION_FORMAT).map(d => d.login));
  return partitionReadiness(plugin, ready, devices, login => ({
    devices: devices.filter(d => d.login === login).map(({ device, build, decisionFormat, at }) => ({ device, build, decisionFormat, recordedAt: at })),
  }));
}

function buildReadiness(plugin, reads, now = Date.now(), { lasting = false } = {}) {
  const all = [...plugin.devices.values()].map(e => e.record).filter(Boolean);
  const recent = require("./device-activity").recentDevices(plugin.devices, now);
  const blocking = recent.filter(d => !reads(d.build)), pool = lasting ? all.filter(d => reads(d.build) || blocking.includes(d)) : recent;
  const ready = new Set(plugin.getMembers().map(m => m.id).filter(l => pool.some(d => d.login === l && reads(d.build)) && !blocking.some(d => d.login === l)));
  const devices = blocking.map(d => ({ login: d.login, device: d.device.slice(0, 8), build: d.build, at: d.at }))
    .sort((a, b) => a.login.localeCompare(b.login) || a.device.localeCompare(b.device));
  return partitionReadiness(plugin, ready, devices, login => ({
    builds: [...new Set(pool.filter(d => d.login === login).map(d => d.build))],
    waiting: devices.filter(d => d.login === login),
  }));
}

const teamText = async (adapter, target) => (await adapter.exists(target) ? adapter.read(target) : null);

async function writeTeamPatch(plugin, patch) {
  const actor = plugin.getActor(), adapter = plugin.app.vault.adapter, target = place("team"), at = new Date().toISOString();
  if (!actor) throw refuse(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."), "NOT_READY");
  assertPhysicalPath(adapter.getBasePath?.(), target);
  let text = null, current = null;
  try {
    text = await teamText(adapter, target);
    current = text === null ? { ...TEAM_DEFAULTS, tieBreaker: keptTieBreaker(plugin) } : validateTeam(JSON.parse(text));
  } catch (error) { throw refuse(t("The team settings in {path} are invalid. Repair or remove the file before changing them: {error}", { path: target, error: messageOf(error) }), "NOT_READY"); }
  if (current.tieBreaker && actor !== current.tieBreaker) throw refuse(t("Only the tie-breaker @{login} can change the team settings.", { login: current.tieBreaker }), "FORBIDDEN");
  const next = { ...current };
  if (Object.hasOwn(patch, "tieBreaker")) next.tieBreaker = patch.tieBreaker;
  if (Object.hasOwn(patch, "decisionFormat") && patch.decisionFormat !== current.decisionFormat) {
    if (patch.decisionFormat < current.decisionFormat) throw refuse(t("Decision editing stays on once the team uses decision format 2."), "CONFLICT");
    if (!plugin.getMembers().length) throw refuse(t("Orbit knows no team members yet, so it cannot check that everyone is ready. Decision format 2 stays off."), "NOT_READY");
    if (plugin.journal.errors().length) throw refuse(t("Fix the collaboration journal's diagnostics before switching the decision format."), "NOT_READY");
    await readDevicesState(plugin);
    const { waiting } = buildReadinessSummary(plugin);
    if (waiting.length && patch.force !== true) {
      throw refuse(t(
        "Not every member runs a build that reads decision format 2 yet: {members}. Wait until they update Orbit, or pass force: true.",
        { members: waiting.map(l => `@${l}`).join(", ") },
      ), "NOT_READY");
    }
    Object.assign(next, { decisionFormat: patch.decisionFormat, decisionFormatBy: actor, decisionFormatAt: at });
  }
  if (text !== null && JSON.stringify(next) === JSON.stringify(current)) return;
  const value = {
    schema: 1, tieBreaker: next.tieBreaker, decisionFormat: next.decisionFormat,
    ...(next.decisionFormatBy ? { decisionFormatBy: next.decisionFormatBy, decisionFormatAt: next.decisionFormatAt } : {}),
    changedBy: actor, changedAt: at,
  };
  const settings = validateTeam(value);
  await plugin.ensureFolders(parentFolders(target));
  assertPhysicalPath(adapter.getBasePath?.(), target);
  const latest = await teamText(adapter, target);
  if (plugin.disposed || plugin.getActor() !== actor) throw refuse(t("Your Git identity changed. Review it and try again."), "CONFLICT");
  if (latest !== text || place("team") !== target) throw refuse(t("The team settings changed while yours were being saved. Nothing was saved; review them and try again."), "CONFLICT");
  await adapter.write(target, `${JSON.stringify(value, null, 2)}\n`);
  const before = JSON.stringify([plugin.teamState.settings, plugin.teamState.problem]);
  plugin.teamState = { settings, stat: null, problem: "" };
  plugin.saveLocalValue(TEAM_KEY, { tieBreaker: settings.tieBreaker });
  plugin.setIssue("team", null);
  if (JSON.stringify([settings, ""]) !== before) plugin.teamChanged();
}

async function saveTeamPatch(plugin, patch) {
  plugin.assertActive();
  const bad = !patch || typeof patch !== "object" || Array.isArray(patch)
    || Object.keys(patch).some(k => !["tieBreaker", "decisionFormat", "force"].includes(k))
    || (Object.hasOwn(patch, "tieBreaker") && patch.tieBreaker !== "" && !validLogin(patch.tieBreaker))
    || (Object.hasOwn(patch, "decisionFormat") && patch.decisionFormat !== 1 && patch.decisionFormat !== 2)
    || (Object.hasOwn(patch, "force") && typeof patch.force !== "boolean");
  if (bad) throw refuse(t("Team settings take tieBreaker (a lowercase GitHub login or an empty text), decisionFormat (1 or 2) and force (true or false)."), "INVALID_ARGUMENT");
  if (plugin.teamSaving) throw refuse(t("Team settings are already being saved. Please wait."), "CONFLICT");
  plugin.teamSaving = true;
  try {
    await plugin.withJournal(() => writeTeamPatch(plugin, patch));
    try { await plugin.withJournal(() => plugin.journal.refresh()); } catch {}
    return plugin.team();
  } finally {
    plugin.teamSaving = false;
    if (!plugin.disposed) plugin.changed();
  }
}

async function adminFile(plugin) {
  const path = syncFileOf(plugin.app);
  const read = await readRuleFile(plugin.app.vault.adapter, path, text => {
    const raw = text.length <= SYNC_BYTES ? JSON.parse(text) : null;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (raw.maintainers !== undefined && !Array.isArray(raw.maintainers)) return null;
    return adminLogins(raw.maintainers);
  }, { had: Boolean(plugin.adminList?.length) });
  if (read.state !== "unusable") return { admins: read.state === "missing" ? [] : read.value };
  const problem = read.text === null
    ? t("Orbit can’t read the maintainer list in {path}; your notes are unchanged and Orbit will retry.", { path })
    : t("The maintainer list in {path} is invalid; your notes are unchanged and Orbit will retry.", { path });
  return { admins: null, problem: new Error(problem) };
}

const readSyncFileAdmins = async plugin => (await adminFile(plugin)).admins;

function verifiedAdmins(plugin) {
  const team = teamSettings(plugin.app, "orbit-identity");
  return team?.managed === true || team?.maintainers?.length ? adminLogins(team.maintainers) : null;
}

function toldBySync(app, login, line) {
  const sync = pluginApi(app, "orbit-sync");
  if (!sync) return app.plugins?.enabledPlugins?.has?.("orbit-sync") ? null : undefined;
  try { return sync.wroteAsMaintainer?.(login, line); } catch { return null; }
}

function wroteAsAdmin(plugin, login, line) {
  const told = toldBySync(plugin.app, login, line);
  if (typeof told === "boolean" || (told === null && verifiedAdmins(plugin))) return told;
  return plugin.isAdmin(login) || (told === null ? null : false);
}

const nextAdminTurn = plugin => (plugin.adminTurn = (plugin.adminTurn || 0) + 1);

function syncFileChanged(plugin) {
  plugin.syncFileAdmins = null;
  nextAdminTurn(plugin);
}

async function refreshAdminList(plugin) {
  if (plugin.disposed) return;
  const turn = nextAdminTurn(plugin);
  let next = verifiedAdmins(plugin) || plugin.syncFileAdmins, problem;
  if (!next) {
    const read = await adminFile(plugin);
    if (plugin.disposed || turn !== plugin.adminTurn) return;
    plugin.syncFileAdmins = read.admins;
    next = verifiedAdmins(plugin) || read.admins;
    problem = read.problem;
  }
  plugin.setIssue?.("admins", next ? null : problem);
  if (!next) { plugin.debounce("admin", ADMIN_RETRY_MS, () => void plugin.refreshAdmins()); return; }
  if (JSON.stringify(next) === JSON.stringify(plugin.adminList)) return;
  plugin.adminList = next;
  plugin.changed();
  plugin.settingTab?.settingsChanged?.();
  if (plugin.diagnosticsKey) {
    void plugin.writeCatalog().catch(err => plugin.logger?.warn("catalog.write-failed", { error: messageOf(err) }));
    void plugin.writePropertyTypes().catch(err => plugin.logger?.warn("properties.types-failed", { error: messageOf(err) }));
  }
}

module.exports = {
  parentFolders, readsLayout2, syncFileOf, isSyncFile, adminLogins,
  readTeamState, keptTieBreaker, readDevicesState, buildReadinessSummary,
  saveTeamPatch, buildReadiness, refreshAdminList, readSyncFileAdmins, syncFileChanged, wroteAsAdmin,
};
