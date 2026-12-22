"use strict";

const { getShared } = require("../orbit-core/runtime/shared");
const { asideName, readRecord } = require("../orbit-core/runtime/record-file");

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
  const look = async () => {
    const [text, present] = await Promise.allSettled([adapter.read(file), adapter.exists?.(file)]);
    if (text.status === "fulfilled") return text.value;
    if (text.reason?.code === "ENOENT" && present.status === "fulfilled" && present.value === false) return null;
    throw text.reason;
  };
  const read = async () => {
    const found = await readRecord({ read: look }, file, checked);
    if (found.unreadable) throw Object.assign(unreadable(found.failed), { damaged: !found.failed });
    return found.value ?? null;
  };
  const save = async (former, patch) => {
    const value = checked({ ...former, ...patch });
    const { atomicWriteFile } = require("../orbit-core/storage/vault-paths");
    await atomicWriteFile(adapter, file, `${JSON.stringify(value, null, 2)}\n`, { allowHiddenRoots: [configDir], flush: true });
    return value;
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
    write: (patch, initial = { enabled: true }) => serial(async () => save(await read() || initial, patch)),
    decide: (choice, initial) => serial(async () => {
      let former, aside = "";
      try { former = await read(); }
      catch (err) {
        if (!err.damaged) throw err;
        aside = asideName(file);
        await adapter.copy(file, aside);
      }
      return { value: await save(former || initial, choice), aside };
    }),
  };
}

module.exports = { syncDevice };
