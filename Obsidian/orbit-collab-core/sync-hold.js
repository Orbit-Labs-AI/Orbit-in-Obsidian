"use strict";

const { t } = require("../orbit-core/runtime/i18n");
const { requestRefusal } = require("../orbit-core/runtime/request-errors");

const NOT_SYNCING = Object.freeze(["off", "unsupported"]);

async function withSyncHold(app, { reason, operationId = "", keep = false, required = false } = {}, work) {
  if (typeof reason !== "string" || !reason) throw new TypeError("withSyncHold needs a reason.");
  const installed = app?.plugins?.plugins?.["orbit-sync"] || null, sync = installed?.api || null;
  if (required && (!sync || NOT_SYNCING.includes(sync.status?.()?.state))) {
    throw requestRefusal(t("Orbit Sync has to sync this device for this, so that the team receives the change as a whole. Turn it on, then try again."), "PLUGIN_DISABLED");
  }
  if (!installed) return work({ leave() {} });
  if (typeof sync?.hold !== "function") {
    throw requestRefusal(t("Orbit Sync is older than this action needs. Wait until the update of the plugins has finished, then try again."), "PLUGIN_DISABLED");
  }
  const hold = await sync.hold(reason, { operationId, keep });
  let left = false;
  try { return await work({ leave() { left = true; } }); }
  finally { if (left) hold.leave(); else await hold.release(); }
}

module.exports = { withSyncHold };
