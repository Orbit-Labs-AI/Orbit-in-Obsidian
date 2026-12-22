"use strict";

const { t } = require("../orbit-core/runtime/i18n");
const { requestRefusal } = require("../orbit-core/runtime/request-errors");

const NOT_SYNCING = Object.freeze(["off", "unsupported"]);
const NOTHING_TO_HOLD = Object.freeze({ release: async () => {}, leave() {} });
const installedIn = app => app?.plugins?.plugins?.["orbit-sync"] || null;
const statusOf = sync => sync?.status?.() || {};
const syncs = sync => Boolean(sync) && !NOT_SYNCING.includes(statusOf(sync).state);

async function takeHold(app, { reason, operationId = "", keep = false, required = false } = {}) {
  if (typeof reason !== "string" || !reason) throw new TypeError("withSyncHold needs a reason.");
  const installed = installedIn(app), sync = installed?.api;
  if (installed && !sync) throw requestRefusal(t("Orbit Sync is still starting. Try again in a moment."), "NOT_READY");
  if (required && !syncs(sync)) {
    throw requestRefusal(t("Orbit Sync has to sync this device for this, so that the team receives the change as a whole. Turn it on, then try again."), "PLUGIN_DISABLED");
  }
  if (!installed) return NOTHING_TO_HOLD;
  if (typeof sync.hold !== "function") {
    throw requestRefusal(t("Nothing was changed: this needs the new Orbit Sync, and its update has not finished. Restart Obsidian to finish it, then try again."), "PLUGIN_DISABLED");
  }
  return sync.hold(reason, { operationId, keep });
}

async function withSyncHold(app, options, work) {
  let hold, left = false;
  try { hold = await takeHold(app, options); } catch (error) { throw Object.assign(error, { beforeWork: true }); }
  try { return await work({ leave() { left = true; } }); }
  finally { if (left) hold.leave(); else await hold.release(); }
}

async function whyNotSettled(app) {
  const sync = installedIn(app)?.api;
  if (!syncs(sync)) return "";
  if (statusOf(sync).paused) return "sync-paused";
  try { await sync.syncNow(); } catch { return "sync-failed"; }
  const { state, behind, paused } = statusOf(sync);
  return state !== "synced" || behind || paused ? "sync-not-settled" : "";
}

module.exports = { withSyncHold, whyNotSettled };
