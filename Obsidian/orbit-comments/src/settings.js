"use strict";
const { t } = require("../../orbit-collab-core/i18n");
// Device-local preferences in this plugin's data.json; never shared and never written to the journal.
// listFilter/listSort are the comments page's state filter and order; the margin's 未解决/全部 toggle is showResolved.
// marginAutoFold folds the margin to markers at the right edge while it is not in use (off: always open, as before).
const LIST_FILTERS = Object.freeze(["open", "resolved", "all"]), LIST_SORTS = Object.freeze(["position", "recent"]);
const DEFAULT_SETTINGS = Object.freeze({ margin: true, marginAutoFold: true, marginWidth: 280, showResolved: false, listFilter: "open", listSort: "position" });
const MARGIN_WIDTH = Object.freeze({ min: 220, max: 400, step: 10 });
// Each missing or invalid value falls back to its default; unknown keys are dropped.
function settingsFrom(data) {
  const source = data && typeof data === "object" && !Array.isArray(data) ? data : {}, width = source.marginWidth;
  return {
    margin: typeof source.margin === "boolean" ? source.margin : DEFAULT_SETTINGS.margin,
    marginAutoFold: typeof source.marginAutoFold === "boolean" ? source.marginAutoFold : DEFAULT_SETTINGS.marginAutoFold,
    marginWidth: Number.isInteger(width) && width >= MARGIN_WIDTH.min && width <= MARGIN_WIDTH.max ? width : DEFAULT_SETTINGS.marginWidth,
    showResolved: typeof source.showResolved === "boolean" ? source.showResolved : DEFAULT_SETTINGS.showResolved,
    listFilter: LIST_FILTERS.includes(source.listFilter) ? source.listFilter : DEFAULT_SETTINGS.listFilter,
    listSort: LIST_SORTS.includes(source.listSort) ? source.listSort : DEFAULT_SETTINGS.listSort,
  };
}
// Defined on demand: hosts without PluginSettingTab (and offline fixtures) simply get no tab.
function addSettingsTab(plugin) {
  const { PluginSettingTab, Setting } = require("obsidian");
  if (typeof PluginSettingTab !== "function" || typeof Setting !== "function" || typeof plugin.addSettingTab !== "function") return null;
  class CommentsSettingsTab extends PluginSettingTab {
    display() {
      const el = this.containerEl, settings = plugin.settings, save = patch => { void plugin.updateSettings(patch); };
      el.replaceChildren(); el.classList.add("orbit-comments-settings");
      new Setting(el).setName(t("Comments in the margin"))
        .setDesc(t("Show sticky notes beside the text in Live Preview, Source mode and Reading view. When off, the floating Comments button and the sidebar remain."))
        .addToggle(toggle => toggle.setValue(settings.margin).onChange(value => save({ margin: value })));
      new Setting(el).setName(t("Fold comments when not in use"))
        .setDesc(t("Comments shrink to small markers at the right edge, so the text stays centered. They open when the pointer nears the right edge, the cursor enters commented text or you start a comment."))
        .addToggle(toggle => toggle.setValue(settings.marginAutoFold).onChange(value => save({ marginAutoFold: value })));
      new Setting(el).setName(t("Margin width"))
        .setDesc(t("Width of the comment margin in pixels, from {min} to {max}. A narrower pane moves the text aside or shows small markers instead.", { min: MARGIN_WIDTH.min, max: MARGIN_WIDTH.max }))
        .addSlider(slider => slider.setLimits(MARGIN_WIDTH.min, MARGIN_WIDTH.max, MARGIN_WIDTH.step).setValue(settings.marginWidth).setDynamicTooltip().onChange(value => save({ marginWidth: value })));
      new Setting(el).setName(t("Show resolved threads"))
        .setDesc(t("Keep resolved threads as notes in the margin. The comments sidebar can still list them with its filter."))
        .addToggle(toggle => toggle.setValue(settings.showResolved).onChange(value => save({ showResolved: value })));
      el.createEl?.("p", { cls: "setting-item-description", text: t("Stored only on this device, in this plugin's data.json. Keep it out of shared sync.") });
    }
  }
  const tab = new CommentsSettingsTab(plugin.app, plugin);
  plugin.addSettingTab(tab);
  return tab;
}
module.exports = { DEFAULT_SETTINGS, MARGIN_WIDTH, LIST_FILTERS, LIST_SORTS, settingsFrom, addSettingsTab };
