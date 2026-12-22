"use strict";

const { t } = require("../orbit-core/runtime/i18n");
const { requestRefusal } = require("../orbit-core/runtime/request-errors");

const NOT_SYNCING = Object.freeze(["off", "unsupported"]);
const NOTHING_TO_HOLD = Object.freeze({ release: async () => {}, leave() {} });

function syncRuns(app) {
  try { return !NOT_SYNCING.includes(app.plugins.plugins["orbit-sync"].api.status().state); } catch { return false; }
}

async function takeHold(app, { reason, operation = null, required = false } = {}) {
  if (typeof reason !== "string" || !reason) throw new TypeError("withSyncHold needs a reason.");
  if (operation && (typeof operation.id !== "string" || !operation.id || typeof operation.isOver !== "function")) throw new TypeError("An operation needs an id and isOver().");
  const installed = app?.plugins?.plugins?.["orbit-sync"] || null, sync = installed?.api;
  if (installed && !sync) throw requestRefusal(t("Orbit Sync has not started yet. Try again in a moment; if this message stays, restart Obsidian."), "NOT_READY");
  if (required && !syncRuns(app)) {
    throw requestRefusal(t("Orbit Sync has to sync this device for this, so that the team receives the change as a whole. Turn it on, then try again."), "PLUGIN_DISABLED");
  }
  if (!installed) return NOTHING_TO_HOLD;
  if (typeof sync.hold !== "function") {
    throw requestRefusal(t("Nothing was changed: this needs the new Orbit Sync, and its update has not finished. Restart Obsidian to finish it, then try again."), "PLUGIN_DISABLED");
  }
  return sync.hold(reason, { operationId: operation?.id || "" });
}

async function isOver(operation) {
  try { return await operation.isOver() === true; } catch { return false; }
}

function sayThatSyncWaits(error) {
  if (!error || typeof error !== "object") return;
  const text = String(error.message || error.name || "Error");
  error.syncWaits = true;
  try {
    error.message = t("{error} Sync stays paused until this is finished, so that the team does not receive half of it.", { error: /[.!?。！？]$/.test(text) ? text : `${text}.` });
  } catch {}
}

async function withSyncHold(app, options, work) {
  const operation = options?.operation || null;
  let hold, failure = null;
  try { hold = await takeHold(app, options); } catch (error) { throw Object.assign(error, { beforeWork: true }); }
  try { return await work(); }
  catch (error) { failure = error; throw error; }
  finally {
    if (!operation || await isOver(operation)) await hold.release();
    else {
      await hold.leave();
      if (failure && syncRuns(app)) sayThatSyncWaits(failure);
    }
  }
}

async function settleHold(app, operation) {
  if (await isOver(operation)) await app?.plugins?.plugins?.["orbit-sync"]?.api?.releaseHold?.(operation.id);
}

async function whyNotSettled(app) {
  if (!syncRuns(app)) return "";
  const sync = app.plugins.plugins["orbit-sync"].api;
  if (sync.status().paused) return "sync-paused";
  try { await sync.syncNow(); } catch { return "sync-failed"; }
  const { state, behind, paused } = sync.status();
  return state !== "synced" || behind || paused ? "sync-not-settled" : "";
}

module.exports = { syncRuns, withSyncHold, settleHold, whyNotSettled };
