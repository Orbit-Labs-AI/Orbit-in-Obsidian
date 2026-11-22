"use strict";
const { Setting } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { MARGIN_WIDTH } = require("./settings");

function teamSettings(app, id) {
  try { const value = app?.plugins?.plugins?.["orbit-sync"]?.api?.teamSettings?.(id); return value && typeof value === "object" ? value : null; }
  catch { return null; }
}

function displaySettings(tab, plugin, save) {
  const el = tab.containerEl, settings = plugin.settings;
  el.replaceChildren(); el.classList.add("orbit-comments-settings");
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
  new Setting(el).setName(t("Show resolved threads"))
    .setDesc(t("Keep resolved threads as notes in the margin on this device. Board's Posts lists them either way."))
    .addToggle(toggle => toggle.setValue(settings.showResolved).onChange(value => save({ showResolved: value })));
  el.createEl?.("p", { cls: "setting-item-description", text: t("Where Orbit Sync shares the team settings, the maintainers' values apply to every member and arrive here on their own; otherwise these settings stay on this device.") });
}

module.exports = { teamSettings, displaySettings };
