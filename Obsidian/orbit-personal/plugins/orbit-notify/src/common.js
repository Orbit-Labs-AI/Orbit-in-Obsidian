"use strict";
const { Platform, setIcon } = require("obsidian");
const paths = require("node:path");
const { randomBytes } = require("node:crypto");
const { t, language } = require("../../../../orbit-core/runtime/i18n");
const VIEW = "orbit-notify-inbox", DEVICE = "orbit-notify-device", HOUR = 3600000, DAY = 86400000;
const DEVICE_KEY = "orbit-personal-history-device";
const SHARE_MIN = 0.05, SHARE_MAX = 20, PANE_ID = /^[a-z]{1,16}$/, PANE_MIN = 104, PANE_STEP = 24;
const HASH = /^[a-f0-9]{64}$/;
const SETTINGS_URL = { mac: "x-apple.systempreferences:com.apple.Notifications-Settings.extension", windows: "ms-settings:notifications" };
const OPEN_IN = Object.freeze(["reuse", "current", "tab"]);

function node(parent, tag, text, className = "") {
  const element = parent.ownerDocument.createElement(tag); element.className = className;
  if (text !== undefined) element.textContent = text; parent.appendChild(element); return element;
}
function glyph(parent, name, className = "") {
  const element = node(parent, "span", undefined, className); element.setAttribute("aria-hidden", "true");
  try { setIcon(element, name); } catch {}
  return element;
}
const basename = path => String(path || "").split("/").at(-1).replace(/\.md$/i, "");
const folderOf = path => { const value = String(path || ""), at = value.lastIndexOf("/"); return at < 0 ? "" : value.slice(0, at); };
const platform = () => (Platform?.isMacOS ? "mac" : Platform?.isWin ? "windows" : "other");
const record = (api, kind, id) => { try { return id ? api?.get?.(kind, id) || null : null; } catch { return null; } };
function dueText(value) {
  const date = /^\d{4}-\d\d-\d\d$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  if (!value || Number.isNaN(date.getTime())) return value || "";
  try { return new Intl.DateTimeFormat(language(), value.length > 10 ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" }).format(date); }
  catch { return value; }
}
function priorityChip(value) {
  if (value === "urgent") return { text: t("Urgent"), tone: "red" };
  if (value === "high") return { text: t("High"), tone: "orange" };
  if (value === "medium") return { text: t("Medium"), tone: "yellow" };
  if (value === "low") return { text: t("Low"), tone: "gray" };
  return null;
}
function bannerNeeds(os) {
  if (os === "mac") return t("System banners need macOS to allow Obsidian to send notifications.");
  if (os === "windows") return t("System banners need Windows to allow Obsidian to send notifications.");
  return t("System banners need your system to allow Obsidian to send notifications.");
}
function bannerSteps(os) {
  if (os === "mac") return t("Open System Settings → Notifications → Obsidian, turn on Allow notifications and choose the Banners style.");
  if (os === "windows") return t("Open Settings → System → Notifications and turn on notifications for Obsidian.");
  return t("Allow Obsidian in your system notification settings.");
}
function localDevice(app) {
  if (typeof app?.loadLocalStorage !== "function" || typeof app.saveLocalStorage !== "function") return "device";
  let id = app.loadLocalStorage(DEVICE_KEY);
  if (typeof id !== "string" || !/^[0-9a-f]{16}$/.test(id)) { id = randomBytes(8).toString("hex"); app.saveLocalStorage(DEVICE_KEY, id); }
  return id;
}
function pluginFolder(plugin) {
  const root = plugin.app.vault.adapter?.getBasePath?.();
  return root ? paths.join(root, plugin.app.vault.configDir, "plugins", plugin.manifest?.id || "orbit-notify") : "";
}
function notifierText(result) {
  switch (result?.status) {
    case "unsupported": return t("System notifications are unavailable on this device.");
    case "permission-denied": return t("Obsidian is not allowed to send notifications.");
    case "permission-default": return t("System notifications are not on yet.");
    case "disposed": return t("Orbit Notify is unloading.");
    default: return t("The system could not show the banner. Check the notification settings of Obsidian and of your system.");
  }
}

module.exports = { VIEW, DEVICE, HOUR, DAY, SHARE_MIN, SHARE_MAX, PANE_ID, PANE_MIN, PANE_STEP, HASH, SETTINGS_URL, OPEN_IN, node, glyph, basename, folderOf, platform, record,
  dueText, priorityChip, bannerNeeds, bannerSteps, notifierText, localDevice, pluginFolder };
