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

module.exports = { teamFileReader, teamFileUnavailable };
