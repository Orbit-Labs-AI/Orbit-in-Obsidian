"use strict";
const { t } = require("../../orbit-core/runtime/i18n");
// Preferences in this plugin's data.json, never written to the journal. Orbit Sync can share them as team settings
// (tools/obsidian/sync.json); a change it writes applies live through the plugin's onExternalSettingsChange.
// marginAutoFold folds the margin to markers at the right edge while it is not in use (off: always open, as before).
// The margin's 未解决/全部 switch (showResolved) is this device's own choice, kept in local storage, so viewing resolved
// threads never changes a team setting; a value an older build left in data.json is its first default.
const DEFAULT_SETTINGS = Object.freeze({ margin: true, marginAutoFold: true, marginWidth: 280, showResolved: false });
const MARGIN_WIDTH = Object.freeze({ min: 220, max: 400, step: 10 });
const SHOW_RESOLVED = "orbit-comments-show-resolved";
// Each missing or invalid value falls back to its default; unknown keys are dropped.
function settingsFrom(data) {
  const source = data && typeof data === "object" && !Array.isArray(data) ? data : {}, width = source.marginWidth;
  return {
    margin: typeof source.margin === "boolean" ? source.margin : DEFAULT_SETTINGS.margin,
    marginAutoFold: typeof source.marginAutoFold === "boolean" ? source.marginAutoFold : DEFAULT_SETTINGS.marginAutoFold,
    marginWidth: Number.isInteger(width) && width >= MARGIN_WIDTH.min && width <= MARGIN_WIDTH.max ? width : DEFAULT_SETTINGS.marginWidth,
    showResolved: typeof source.showResolved === "boolean" ? source.showResolved : DEFAULT_SETTINGS.showResolved,
  };
}
// The settings that live in data.json (and so may be the team's).
function teamValues(settings) { const { showResolved, ...team } = settings; return team; }
// This device's own settings: { showResolved } from local storage, else from `data` (an older build's data.json).
function deviceSettings(app, data) {
  let stored = null;
  try { stored = app?.loadLocalStorage?.(SHOW_RESOLVED); } catch { stored = null; }
  return { showResolved: typeof stored === "boolean" ? stored : settingsFrom(data).showResolved };
}
// Keeps this device's own settings from `settings` in local storage and returns them.
function saveDeviceSettings(app, settings) {
  const showResolved = Boolean(settings?.showResolved);
  try { app?.saveLocalStorage?.(SHOW_RESOLVED, showResolved); } catch { /* This session keeps it. */ }
  return { showResolved };
}
// Orbit Sync's view of a plugin's team settings ({managed, editable, maintainers, local}), or null without Orbit Sync.
function teamSettings(app, id) {
  try { const value = app?.plugins?.plugins?.["orbit-sync"]?.api?.teamSettings?.(id); return value && typeof value === "object" ? value : null; }
  catch { return null; }
}
// Defined on demand: hosts without PluginSettingTab (and offline fixtures) simply get no tab.
function addSettingsTab(plugin) {
  const { PluginSettingTab, Setting } = require("obsidian");
  if (typeof PluginSettingTab !== "function" || typeof Setting !== "function" || typeof plugin.addSettingTab !== "function") return null;
  class CommentsSettingsTab extends PluginSettingTab {
    display() {
      const el = this.containerEl, settings = plugin.settings, save = patch => { void plugin.updateSettings(patch); };
      el.replaceChildren(); el.classList.add("orbit-comments-settings");
      // A member under team settings: shared controls are read-only (keys the policy keeps local stay editable).
      const team = teamSettings(plugin.app, "orbit-comments"), locked = Boolean(team?.managed && !team.editable);
      const local = new Set(Array.isArray(team?.local) ? team.local : []), lock = (key, control) => { if (locked && !local.has(key)) control.setDisabled?.(true); return control; };
      if (locked) {
        const maintainers = (Array.isArray(team.maintainers) ? team.maintainers : []).map(login => `@${login}`).join(", ");
        el.createEl?.("p", { cls: "setting-item-description orbit-comments-team-note", text: t("Team settings · managed by {maintainers}", { maintainers: maintainers || "—" }) });
      }
      new Setting(el).setName(t("Comments in the margin"))
        .setDesc(t("Show sticky notes beside the text in Live Preview, Source mode and Reading view. When off, threads open in a popover beside their passage and the Comments button lists them on the Board."))
        .addToggle(toggle => lock("margin", toggle.setValue(settings.margin).onChange(value => save({ margin: value }))));
      new Setting(el).setName(t("Fold comments when not in use"))
        .setDesc(t("Comments shrink to small markers at the right edge, so the text stays centered. They open when the pointer nears the right edge, the cursor enters commented text or you start a comment."))
        .addToggle(toggle => lock("marginAutoFold", toggle.setValue(settings.marginAutoFold).onChange(value => save({ marginAutoFold: value }))));
      new Setting(el).setName(t("Margin width"))
        .setDesc(t("Width of the comment margin in pixels, from {min} to {max}. A narrower pane moves the text aside or shows small markers instead.", { min: MARGIN_WIDTH.min, max: MARGIN_WIDTH.max }))
        .addSlider(slider => lock("marginWidth", slider.setLimits(MARGIN_WIDTH.min, MARGIN_WIDTH.max, MARGIN_WIDTH.step).setValue(settings.marginWidth).setDynamicTooltip().onChange(value => save({ marginWidth: value }))));
      // This device's own choice: never locked, never shared.
      new Setting(el).setName(t("Show resolved threads"))
        .setDesc(t("Keep resolved threads as notes in the margin on this device. Board's Posts lists them either way."))
        .addToggle(toggle => toggle.setValue(settings.showResolved).onChange(value => save({ showResolved: value })));
      el.createEl?.("p", { cls: "setting-item-description", text: t("Where Orbit Sync shares the team settings, the maintainers' values apply to every member and arrive here on their own; otherwise these settings stay on this device.") });
    }
  }
  const tab = new CommentsSettingsTab(plugin.app, plugin);
  plugin.addSettingTab(tab);
  return tab;
}
module.exports = { DEFAULT_SETTINGS, MARGIN_WIDTH, settingsFrom, teamValues, deviceSettings, saveDeviceSettings, addSettingsTab };
