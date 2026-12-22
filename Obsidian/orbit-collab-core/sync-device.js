"use strict";

const { getShared } = require("../orbit-core/runtime/shared");

const record = v => v && typeof v === "object" && !Array.isArray(v);
const unreadable = cause => new Error("Orbit Sync could not read device.json and left it unchanged.", { cause });

function checked(value) {
  if (!record(value)
    || !("enabled" in value || value.letObsidianGit === true || record(value.obsidianGit))
    || ["enabled", "letObsidianGit"].some(k => k in value && typeof value[k] !== "boolean")
    || ["branch", "upstream", "gitBinary"].some(k => k in value && typeof value[k] !== "string")
    || ("fetchSeconds" in value && !Number.isFinite(value.fetchSeconds))
    || (value.obsidianGit != null && !record(value.obsidianGit))) throw unreadable();
  return value;
}

function syncDevice(app, dir) {
  const { adapter, configDir = ".obsidian" } = app.vault, shared = getShared(app);
  const file = `${dir || `${configDir}/plugins/orbit-sync`}/device.json`;
  const read = async () => {
    const [text, present] = await Promise.allSettled([adapter.read(file), adapter.exists?.(file)]);
    if (text.status === "rejected") {
      if (text.reason?.code === "ENOENT" && present.status === "fulfilled" && present.value === false) return null;
      throw unreadable(text.reason);
    }
    let data;
    try { data = JSON.parse(text.value); } catch (err) { throw unreadable(err); }
    return checked(data);
  };
  const serial = work => {
    const job = Promise.resolve(shared.syncDeviceWork).catch(() => {}).then(work).finally(() => {
      if (shared.syncDeviceWork === job) delete shared.syncDeviceWork;
    });
    shared.syncDeviceWork = job;
    return job;
  };
  return {
    read: () => serial(read),
    write: (patch, initial = { enabled: true }) => serial(async () => {
      const value = checked({ ...(await read() || initial), ...patch });
      const { atomicWriteFile } = require("../orbit-core/storage/vault-paths");
      await atomicWriteFile(adapter, file, `${JSON.stringify(value, null, 2)}\n`, { allowHiddenRoots: [configDir] });
      return value;
    }),
  };
}

module.exports = { syncDevice };
