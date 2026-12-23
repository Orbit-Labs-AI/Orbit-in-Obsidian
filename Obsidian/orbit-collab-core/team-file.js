"use strict";

const { t } = require("../orbit-core/runtime/i18n");

function teamFileUnavailable() {
  return Object.assign(new Error(t("Orbit Sync cannot verify the team settings yet; no changes were made. Try again shortly.")), { code: "NOT_READY" });
}

function teamFileReader(app) {
  const plugins = app?.plugins, sync = plugins?.plugins?.["orbit-sync"]?.api;
  if (!sync && !plugins?.enabledPlugins?.has?.("orbit-sync")) return null;
  if (typeof sync?.readTeamFile !== "function") throw teamFileUnavailable();
  return sync;
}

async function replaceTeamFile(adapter, path, expected, next, { matches = (raw, before) => raw === before, check } = {}) {
  const changed = () => Object.assign(require("../orbit-core/runtime/error-text").memberError(t("{path} changed during the save; Orbit kept the new version, so check it before trying again.", { path })), { code: "NOT_READY" });
  if (typeof adapter.process !== "function") throw teamFileUnavailable();
  if (expected === null) {
    if (await adapter.exists(path) && await adapter.read(path) !== "") throw changed();
    await require("../orbit-core/storage/vault-paths").ensureParentDirs(adapter, path);
    check?.();
    await adapter.append(path, "");
  }
  try {
    await adapter.process(path, raw => {
      if (expected === null ? raw !== "" : !matches(raw, expected)) throw changed();
      if (expected !== null) check?.();
      return typeof next === "function" ? next(raw) : next;
    });
  } catch (error) {
    if (error?.code === "ENOENT") throw changed();
    throw error;
  }
}

module.exports = { teamFileReader, teamFileUnavailable, replaceTeamFile };
