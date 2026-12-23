"use strict";

const { place } = require("../../orbit-collab-core/store-layout");
const { assertPhysicalPath } = require("../../orbit-collab-core/markdown");
const { accountFileExpired } = require("../../orbit-collab-core/account-state");
const { validateStateFile, MAX_BYTES, FUTURE, utf8Bytes } = require("../../orbit-core/storage/account-state");
const { statMtimeMs } = require("../../orbit-core/storage/vault-paths");

const MONTH = 30 * 86400000, SILENT = 180 * 86400000;
const DEVICE_FILE = /([^/]+)--([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
const nameOf = path => path.slice(path.lastIndexOf("/") + 1);
const isIn = (path, folder) => path.startsWith(`${folder}/`);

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

async function unchangedFor(adapter, path, interval, now) {
  const time = statMtimeMs(await adapter.stat(path).catch(() => null));
  return Number.isFinite(time) && now - time > interval;
}

const unreadRecords = (plugin, files) => files.filter(path => isIn(path, place("devices")) && path.endsWith(".json") && !plugin.devices.get(path)?.record);

async function devicesBefore(plugin, files, isOlder, now = Date.now()) {
  const found = recentDevices(plugin.devices, now).filter(record => isOlder(record.build));
  for (const path of unreadRecords(plugin, files)) {
    if (await unchangedFor(plugin.app.vault.adapter, path, MONTH, now)) continue;
    const [, login = nameOf(path), device = "?"] = DEVICE_FILE.exec(path) || [];
    found.push({ login, device, build: "?" });
  }
  return found;
}

async function silentDeviceFiles(plugin, files, now = Date.now()) {
  const { adapter } = plugin.app.vault, own = new Map(), silent = [];
  const inUse = new Set([plugin.deviceId(), ...recentDevices(plugin.devices, now, SILENT).map(record => record.device), ...unreadRecords(plugin, files).map(path => DEVICE_FILE.exec(path)?.[2])]);
  for (const path of files) {
    const device = DEVICE_FILE.exec(path)?.[2];
    if (device && !inUse.has(device) && (isIn(path, place("devices")) || isIn(path, place("accounts")))) own.set(device, [...(own.get(device) || []), path]);
  }
  for (const [device, paths] of own) {
    const traces = files.filter(path => nameOf(path).includes(device.slice(0, 8)));
    if ((await Promise.all(traces.map(path => unchangedFor(adapter, path, SILENT, now)))).includes(false)) continue;
    for (const path of paths) {
      if (isIn(path, place("devices")) || accountFileExpired(await adapter.read(path).catch(() => ""), path, now)) silent.push({ path, device: device.slice(0, 8) });
    }
  }
  return silent;
}

module.exports = { recentDevices, readDeviceActivity, devicesBefore, silentDeviceFiles };
