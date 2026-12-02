"use strict";
const DEFAULT_SETTINGS = Object.freeze({ margin: true, marginAutoFold: true, marginWidth: 280, showResolved: false });
const MARGIN_WIDTH = Object.freeze({ min: 220, max: 400, step: 10 });
const SHOW_RESOLVED = "orbit-comments-show-resolved";
const showResolvedKey = login => (login ? `${SHOW_RESOLVED}:${login}` : SHOW_RESOLVED);
function settingsFrom(data) {
  const source = data && typeof data === "object" && !Array.isArray(data) ? data : {}, width = source.marginWidth;
  return {
    margin: typeof source.margin === "boolean" ? source.margin : DEFAULT_SETTINGS.margin,
    marginAutoFold: typeof source.marginAutoFold === "boolean" ? source.marginAutoFold : DEFAULT_SETTINGS.marginAutoFold,
    marginWidth: Number.isInteger(width) && width >= MARGIN_WIDTH.min && width <= MARGIN_WIDTH.max ? width : DEFAULT_SETTINGS.marginWidth,
    showResolved: typeof source.showResolved === "boolean" ? source.showResolved : DEFAULT_SETTINGS.showResolved,
  };
}
function teamValues(settings) { const { showResolved: _showResolved, ...team } = settings; return team; }
function storedChoice(app, key) {
  try { return app?.loadLocalStorage?.(key); } catch { return null; }
}
function deviceSettings(app, data, login = "") {
  const own = login ? storedChoice(app, showResolvedKey(login)) : null, stored = typeof own === "boolean" ? own : storedChoice(app, SHOW_RESOLVED);
  return { showResolved: typeof stored === "boolean" ? stored : settingsFrom(data).showResolved };
}
function saveDeviceSettings(app, settings, login = "") {
  const showResolved = Boolean(settings?.showResolved);
  try { app?.saveLocalStorage?.(showResolvedKey(login), showResolved); } catch { return { showResolved }; }
  return { showResolved };
}
function addSettingsTab(plugin) {
  const { PluginSettingTab, Setting } = require("obsidian");
  if (typeof PluginSettingTab !== "function" || typeof Setting !== "function" || typeof plugin.addSettingTab !== "function") return null;
  class CommentsSettingsTab extends PluginSettingTab {
    display() { require("./settings-tab").displaySettings(this, plugin, patch => { void plugin.updateSettings(patch); }); }
  }
  const tab = new CommentsSettingsTab(plugin.app, plugin);
  plugin.addSettingTab(tab);
  return tab;
}
module.exports = { MARGIN_WIDTH, settingsFrom, teamValues, deviceSettings, saveDeviceSettings, addSettingsTab };
