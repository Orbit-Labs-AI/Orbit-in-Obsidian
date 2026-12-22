"use strict";

const { place } = require("../../orbit-collab-core/store-layout");
const { assertPhysicalPath } = require("../../orbit-collab-core/markdown");
const { validateStateFile, MAX_BYTES, FUTURE, utf8Bytes } = require("../../orbit-core/storage/account-state");

const MONTH = 30 * 86400000;

function recentDevices(devices, now, interval = MONTH) {
  return [...devices.values()].filter(entry => entry.record && (entry.activityUnknown
    || now - Math.max(Date.parse(entry.record.at), entry.activeAt || 0) <= interval)).map(entry => entry.record);
}

async function readDeviceActivity(plugin, now = Date.now()) {
  const adapter = plugin.app.vault.adapter, folders = new Map();
  for (const entry of plugin.devices.values()) {
    const record = entry.record;
    if (!record || now - Math.max(Date.parse(record.at), entry.activeAt || 0) <= MONTH) continue;
    const { login, device } = record, folder = `${place("accounts")}/${login}`;
    let activeAt = 0;
    try {
      if (!folders.has(folder)) {
        assertPhysicalPath(adapter.getBasePath?.(), folder);
        folders.set(folder, await adapter.exists(folder) ? (await adapter.list(folder)).files : []);
      }
      for (const path of folders.get(folder)) {
        if (!path.endsWith(`--${device}.json`) || path.slice(0, path.lastIndexOf("/")) !== folder) continue;
        assertPhysicalPath(adapter.getBasePath?.(), path);
        if ((await adapter.stat?.(path))?.size > MAX_BYTES) throw new Error("Account state exceeds its size limit.");
        const text = await adapter.read(path);
        if (utf8Bytes(text) > MAX_BYTES) throw new Error("Account state exceeds its size limit.");
        const state = validateStateFile(JSON.parse(text), path.slice(folder.length + 1), { requireLogin: true });
        if (state.login !== login || state.device !== device) continue;
        for (const [, at] of Object.values(state.entries)) if (at <= now + FUTURE) activeAt = Math.max(activeAt, at);
      }
      entry.activeAt = activeAt;
      entry.activityUnknown = false;
    } catch {
      entry.activityUnknown = true;
      plugin.logger?.warn("device.activity-unavailable", { login, device });
    }
  }
}

module.exports = { recentDevices, readDeviceActivity };
