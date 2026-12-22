"use strict";

const { t, registerCatalogs } = require("../runtime/i18n");
const { errorFields } = require("./error-fields");
const { reportRecord } = require("./report");

registerCatalogs?.([() => require("../locales/shared/plugin-data")]);

const UNREADABLE_RETRY_MS = 200;
const SETTINGS_NOT_SAVED = "ORBIT_SETTINGS_NOT_SAVED";
const saving = new WeakMap(), mentioned = new WeakMap();

const pause = () => new Promise(resolve => setTimeout(resolve, UNREADABLE_RETRY_MS));
const folderOf = plugin => plugin.manifest?.dir || `${plugin.app.vault.configDir}/plugins/${plugin.manifest?.id}`;
const fileOf = plugin => `${folderOf(plugin)}/data.json`;
const canonical = text => { try { return JSON.stringify(JSON.parse(text)); } catch { return null; } };
const report = (plugin, event, data, error) => reportRecord(plugin.app, { plugin: plugin.manifest?.id || "orbit", level: "error", event, data }, error);

async function textOnDisk(plugin) {
  try { return await plugin.app.vault.adapter.read(fileOf(plugin)); }
  catch (error) { if (error?.code === "ENOENT") return null; throw error; }
}

const fingerprint = bytes => require("crypto").createHash("sha256").update(new Uint8Array(bytes)).digest("hex").slice(0, 12);

async function keepUnreadable(plugin) {
  const { adapter } = plugin.app.vault;
  let copy = "", key = "unopened", failure = null;
  try {
    const bytes = await adapter.readBinary(fileOf(plugin));
    key = fingerprint(bytes);
    const target = `${folderOf(plugin)}/data.unreadable-${key}.json`;
    if (!(await adapter.exists(target))) await adapter.writeBinary(target, bytes);
    copy = target;
  } catch (error) { failure = error; }
  let known = mentioned.get(plugin.app);
  if (!known) mentioned.set(plugin.app, (known = new Set()));
  const mention = `${plugin.manifest?.id}:${key}:${Boolean(copy)}`;
  if (known.has(mention)) return copy;
  known.add(mention);
  report(plugin, "settings.unreadable", { copy, ...(failure ? { error: errorFields(failure) } : {}) }, failure);
  const name = plugin.manifest?.name || plugin.manifest?.id || "Orbit";
  new (require("obsidian").Notice)(copy
    ? t("{plugin}: the settings file cannot be read, so the settings in use stay. The file was kept as {path}.", { plugin: name, path: copy })
    : t("{plugin}: the settings file cannot be read and could not be copied, so the settings in use stay and the file is left alone.", { plugin: name }), 0);
  return copy;
}

async function retryUnreadable(read, failed) {
  const first = await read();
  if (!failed(first)) return first;
  await pause();
  return read();
}

async function readPluginData(plugin) {
  const load = async () => { try { return await plugin.loadData(); } catch { return undefined; } };
  const data = await retryUnreadable(load, value => value === undefined);
  if (data === undefined) return { state: "unreadable", data: null, copy: await keepUnreadable(plugin) };
  return data === null ? { state: "missing", data: null } : { state: "ok", data };
}

function notSaved(plugin, message, data, cause) {
  report(plugin, "settings.not-saved", { ...data, ...(cause ? { error: errorFields(cause) } : {}) }, cause);
  return Object.assign(new Error(message), { code: SETTINGS_NOT_SAVED });
}

async function formerText(plugin) {
  const read = async () => { try { return { text: await textOnDisk(plugin) }; } catch (error) { return { error }; } };
  const broken = found => Boolean(found.error) || (found.text !== null && canonical(found.text) === null);
  const found = await retryUnreadable(read, broken);
  if (broken(found) && !(await keepUnreadable(plugin))) {
    throw notSaved(plugin, "The settings were not saved: the settings file cannot be read, and no copy of it could be kept.", {}, found.error);
  }
  return found.text ?? null;
}

async function hasUnreadableData(plugin) {
  const { adapter } = plugin.app.vault;
  if (!adapter?.list) return false;
  try {
    const { files } = await adapter.list(folderOf(plugin));
    return files.some(path => /\/data\.unreadable-[0-9a-f]{12}\.json$/.test(path));
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    report(plugin, "settings.list-failed", {}, error);
    return true;
  }
}

async function setAsideUnreadableData(plugin, copy) {
  const { adapter } = plugin.app.vault;
  if (!copy || canonical(await adapter.read(copy)) !== null) return "changed";
  const kept = new Uint8Array(await adapter.readBinary(copy));
  const file = fileOf(plugin), staged = `${copy}.pending-${Date.now().toString(36)}`;
  await adapter.rename(file, staged);
  let same = false;
  try {
    const bytes = new Uint8Array(await adapter.readBinary(staged));
    same = bytes.length === kept.length && bytes.every((b, i) => b === kept[i]);
  } finally {
    if (!same) await adapter.rename(staged, file);
  }
  if (!same) return "changed";
  await adapter.remove(staged);
  return "kept";
}

const pending = plugin => notSaved(plugin, "The settings were not saved: permissions are not ready yet. Your file is safe.", { state: "waiting" });

async function replacement(plugin, recover) {
  const read = await readPluginData(plugin);
  if (read.state === "ok") return null;
  if (read.state === "unreadable" && !read.copy) {
    throw notSaved(plugin, "The settings were not saved: the settings file cannot be read, and no copy of it could be kept.", {});
  }
  const policy = recover();
  if (policy === "local") return read;
  if (policy !== "sync") throw pending(plugin);
  try {
    if (read.copy && await setAsideUnreadableData(plugin, read.copy) === "changed") return null;
  } catch (error) {
    throw notSaved(plugin, "The settings were not saved: the settings file could not be written.", { state: "recovery" }, error);
  }
  throw notSaved(plugin, "The damaged file is safe. Try again after Sync restores the team settings.", { state: "restoring" });
}

async function save(plugin, data, text, { recover, check } = {}) {
  const refused = (state, cause) => notSaved(plugin, "The settings were not saved: the settings file could not be written.", { state }, cause);
  const replacing = recover && await replacement(plugin, recover);
  if (recover && !replacing) return "changed";
  const expected = replacing?.copy ? await plugin.app.vault.adapter.read(replacing.copy) : null;
  const former = await formerText(plugin), wanted = canonical(text);
  if (replacing && (former !== expected || (former !== null && canonical(former) !== null))) return "changed";
  if (recover && recover() !== "local") throw pending(plugin);
  check?.();
  await plugin.saveData(data);
  let now;
  try { now = await textOnDisk(plugin); } catch (error) { throw refused("unread", error); }
  if (now !== null && canonical(now) === wanted) return "saved";
  if (now === null || now === former) throw refused("unchanged");
  if (canonical(now) !== null) return "changed";
  if (former !== null && text.startsWith(now)) { try { await plugin.app.vault.adapter.write(fileOf(plugin), former); } catch {} }
  throw refused("partial");
}

async function savePluginData(plugin, data, options) {
  const text = JSON.stringify(data, undefined, 2);
  if (text === undefined) throw new TypeError("savePluginData needs settings that JSON can hold.");
  const run = (saving.get(plugin) || Promise.resolve()).then(() => save(plugin, data, text, options));
  saving.set(plugin, run.catch(() => {}));
  return run;
}

module.exports = { UNREADABLE_RETRY_MS, SETTINGS_NOT_SAVED, retryUnreadable, readPluginData, savePluginData, hasUnreadableData };
