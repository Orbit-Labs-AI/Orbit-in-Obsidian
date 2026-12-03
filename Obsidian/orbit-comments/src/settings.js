"use strict";
const { MARGIN_WIDTH, settingsFrom, storedValues, deviceSettings, saveDeviceSettings } = require("../../orbit-core/comments/settings");
function teamValues(settings) { return storedValues(settings); }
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
