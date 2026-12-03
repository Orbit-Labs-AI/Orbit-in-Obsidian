"use strict";

const { place } = require("./store-layout");
const { assertPhysicalPath } = require("./markdown");
const { validLogin } = require("../orbit-core/runtime/login");
const { t } = require("../orbit-core/runtime/i18n");
const { COMMENT_FORMAT } = require("./comment-records");

const RECENT_MS = 60 * 864e5, SETTINGS_KEYS = Object.freeze(["schema", "format", "formatBy", "formatAt", "changedBy", "changedAt"]);
const CAPABILITY_KEYS = "at,build,commentFormat,device,login,schema", CAPABILITY_FILE = /^([a-z0-9-]{1,39})--([0-9a-f-]{36})\.json$/;
const BUILD = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DEFAULTS = Object.freeze({ format: 1, formatBy: "", formatAt: "", changedBy: "", changedAt: "" });
const coded = (message, code) => Object.assign(new Error(message), { code });
const iso = value => { try { return typeof value === "string" && new Date(value).toISOString() === value; } catch { return false; } };
const has = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

function validateCommentFormat(value) {
  const fail = () => { throw new Error("Comment format settings need schema 1, format 1 or 2, and who switched it and when."); };
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !SETTINGS_KEYS.includes(key)) || value.schema !== 1) fail();
  if (value.format !== 1 && value.format !== COMMENT_FORMAT) fail();
  if (value.format === COMMENT_FORMAT && !(validLogin(value.formatBy) && iso(value.formatAt))) fail();
  if (has(value, "changedBy") !== has(value, "changedAt") || (has(value, "changedBy") && !(validLogin(value.changedBy) && iso(value.changedAt)))) fail();
  return Object.freeze({ format: value.format, formatBy: value.formatBy || "", formatAt: value.formatAt || "", changedBy: value.changedBy || "", changedAt: value.changedAt || "" });
}

function commentFormatOf(plugin) { return plugin?.commentFormatState?.settings || DEFAULTS; }

async function readCommentFormat(plugin) {
  const adapter = plugin.app.vault.adapter, path = place("commentFormat");
  let settings = DEFAULTS, problem = "";
  try {
    assertPhysicalPath(adapter.getBasePath?.(), path);
    if (await adapter.exists(path)) settings = validateCommentFormat(JSON.parse(await adapter.read(path)));
  } catch (error) { problem = error?.message || "Comment format settings could not be read."; settings = DEFAULTS; }
  const before = JSON.stringify(plugin.commentFormatState?.settings || DEFAULTS);
  plugin.commentFormatState = { settings, problem };
  if (before !== JSON.stringify(settings) && !plugin.disposed) { try { plugin.app.workspace.trigger("orbit-collab:changed"); } catch {} }
  return settings;
}

function validateCapability(value, name) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== CAPABILITY_KEYS || value.schema !== 1) throw new Error("Invalid capability record.");
  if (!validLogin(value.login) || !UUID.test(value.device) || typeof value.build !== "string" || !BUILD.test(value.build) || !Number.isInteger(value.commentFormat) || value.commentFormat < 1 || !iso(value.at)) throw new Error("Invalid capability record.");
  if (name && name !== `${value.login}--${value.device}.json`) throw new Error("A capability record is named <login>--<device>.json.");
  return value;
}

async function recordCapability(plugin) {
  const actor = plugin.getActor?.(), device = plugin.deviceId?.(), build = plugin.suiteBuild?.();
  if (plugin.disposed || !validLogin(actor) || !UUID.test(device || "") || typeof build !== "string" || !BUILD.test(build)) return false;
  const adapter = plugin.app.vault.adapter, folder = place("capabilities"), file = `${actor}--${device}.json`, path = `${folder}/${file}`;
  try {
    assertPhysicalPath(adapter.getBasePath?.(), path);
    if (await adapter.exists(path)) {
      let current = null;
      try { current = validateCapability(JSON.parse(await adapter.read(path)), file); } catch { current = null; }
      if (current?.build === build && current.commentFormat === COMMENT_FORMAT) return false;
    }
    const record = validateCapability({ schema: 1, login: actor, device, build, commentFormat: COMMENT_FORMAT, at: new Date().toISOString() }, file);
    if (!await adapter.exists(folder)) await plugin.ensureFolders?.([...parentFolders(folder), folder]);
    if (plugin.disposed || plugin.getActor?.() !== actor) return false;
    await adapter.write(path, `${JSON.stringify(record, null, 2)}\n`);
    return true;
  } catch (error) {
    plugin.logger?.error?.("comment-format.capability-failed", error, { path });
    return false;
  }
}

function parentFolders(folder) {
  const parts = folder.split("/"), out = [];
  for (let index = 1; index < parts.length; index++) out.push(parts.slice(0, index).join("/"));
  return out;
}

async function readCapabilities(plugin) {
  const adapter = plugin.app.vault.adapter, folder = place("capabilities"), found = new Map();
  if (!await adapter.exists(folder)) return found;
  for (const path of (await adapter.list(folder)).files || []) {
    const name = path.slice(folder.length + 1);
    if (!CAPABILITY_FILE.test(name)) continue;
    try { const record = validateCapability(JSON.parse(await adapter.read(path)), name); found.set(`${record.login}--${record.device}`, record); } catch {}
  }
  return found;
}

async function commentFormatInfo(plugin, { now = Date.now() } = {}) {
  await plugin.readDevices?.();
  const settings = await readCommentFormat(plugin), capabilities = await readCapabilities(plugin);
  const devices = [...(plugin.devices?.values?.() || [])].map(entry => entry?.record).filter(Boolean).map(record => {
    const capability = capabilities.get(`${record.login}--${record.device}`);
    const reads = Boolean(capability) && capability.commentFormat >= COMMENT_FORMAT && capability.build === record.build;
    const seen = Math.max(Date.parse(record.at) || 0, Date.parse(capability?.at || "") || 0);
    return { login: record.login, device: record.device, build: record.build, reads, recent: now - seen <= RECENT_MS, seenAt: new Date(seen).toISOString() };
  }).sort((a, b) => a.login.localeCompare(b.login) || b.seenAt.localeCompare(a.seenAt));
  const logins = [...new Set([...(plugin.getMembers?.() || []).map(member => member.id), ...devices.map(item => item.login)])].sort();
  const members = logins.map(login => { const own = devices.filter(item => item.login === login); return { login, ready: own.some(item => item.recent) && own.every(item => item.reads || !item.recent), devices: own }; });
  const blocking = devices.filter(item => item.recent && !item.reads);
  return { ...settings, problem: plugin.commentFormatState?.problem || "", ready: blocking.length === 0, blocking, members };
}

async function setCommentFormat(plugin, input = {}) {
  const { format, force = false } = input || {};
  if (!input || typeof input !== "object" || Object.keys(input).some(key => !["format", "force", "operation"].includes(key)) || format !== COMMENT_FORMAT || typeof force !== "boolean") {
    throw coded(t("Turn comment format 2 on with format: 2 and, after reviewing the readiness, force: true."), "INVALID_ARGUMENT");
  }
  const actor = plugin.getActor?.();
  if (!validLogin(actor) || !plugin.isAdmin?.(actor)) throw coded(t("Only a maintainer can switch the comment format for the team."), "FORBIDDEN");
  if (plugin.journal?.errors?.().length) throw coded(t("Fix the collaboration journal's diagnostics before switching the comment format."), "CONFLICT");
  const info = await commentFormatInfo(plugin);
  if (info.format === COMMENT_FORMAT) return info;
  if (info.blocking.length && force !== true) {
    throw coded(t("Not every device seen in the last 60 days runs a build that reads comment format 2 yet: {devices}. Wait until they update, or confirm with force: true.", { devices: info.blocking.map(item => `@${item.login} (${item.build})`).join(", ") }), "CONFLICT");
  }
  const at = new Date().toISOString(), value = { schema: 1, format: COMMENT_FORMAT, formatBy: actor, formatAt: at, changedBy: actor, changedAt: at };
  validateCommentFormat(value);
  const adapter = plugin.app.vault.adapter, path = place("commentFormat");
  assertPhysicalPath(adapter.getBasePath?.(), path);
  await plugin.ensureFolders?.(parentFolders(path));
  if (plugin.disposed || plugin.getActor?.() !== actor) throw coded(t("Your Git identity changed. Review it and try again."), "CONFLICT");
  await adapter.write(path, `${JSON.stringify(value, null, 2)}\n`);
  await readCommentFormat(plugin);
  return commentFormatInfo(plugin);
}

module.exports = { RECENT_MS, validateCommentFormat, validateCapability, commentFormatOf, readCommentFormat, recordCapability, readCapabilities, commentFormatInfo, setCommentFormat };
