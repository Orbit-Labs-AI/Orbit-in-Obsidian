"use strict";
const { Setting } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { MARGIN_WIDTH } = require("./settings");
const kit = require("../../orbit-collab-core/ui-kit");
const commentFormat = () => require("../../orbit-collab-core/comment-format");

function formatSection(el, plugin) {
  const identity = plugin.app?.plugins?.plugins?.["orbit-identity"];
  if (!identity?.journal) return;
  new Setting(el).setName(t("Comment format")).setHeading();
  const setting = new Setting(el).setName(t("Authors in comment records"));
  const box = el.createDiv?.({ cls: "orbit-comments-format" }) || el.appendChild(el.ownerDocument.createElement("div"));
  let confirming = false;
  const draw = async () => {
    let info;
    try { info = await commentFormat().commentFormatInfo(identity); } catch (error) { setting.setDesc(error?.message || t("The comment format could not be read.")); return; }
    const on = info.format === 2, admin = Boolean(identity.isAdmin?.(identity.getActor?.()));
    setting.setDesc(on ? t("Comment format 2 is on for the team since {date}, turned on by @{login}: comments and replies carry their authors and agent in the record.", { date: new Date(info.formatAt).toLocaleDateString(), login: info.formatBy })
      : t("Comment format 1: the authors and agents of comments are kept beside the records, so devices on builds before this one keep working. A maintainer turns on format 2 once every device reads it."));
    setting.controlEl.replaceChildren(); box.replaceChildren();
    if (!on) {
      for (const member of info.members) {
        const line = box.createEl?.("p", { cls: "setting-item-description" }) || box.appendChild(box.ownerDocument.createElement("p"));
        const devices = member.devices.map(item => `${item.build}${item.reads ? " ✓" : item.recent ? " ✗" : ` (${t("not seen for 60 days")})`}`).join(", ") || t("no device record");
        line.textContent = `@${member.login}: ${devices}`;
      }
      if (!admin) return;
      const blocked = info.blocking.length > 0;
      const button = kit.button(setting.controlEl, { label: t(confirming ? "Turn on anyway" : "Turn on comment format 2"), variant: confirming ? "danger" : "primary", size: "small", onClick: () => {
        if (blocked && !confirming) { confirming = true; void draw(); return; }
        void commentFormat().setCommentFormat(identity, { format: 2, force: blocked }).then(() => { confirming = false; void draw(); }, error => setting.setDesc(error?.message || t("The comment format could not be changed.")));
      } });
      button.dataset.action = "comment-format";
      if (blocked && confirming) setting.setDesc(t("{count} device(s) seen in the last 60 days still run a build that cannot read comment format 2; they would stop reading comments written after the switch until they update.", { count: info.blocking.length }));
    }
  };
  void draw();
}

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
  formatSection(el, plugin);
}

module.exports = { teamSettings, displaySettings };
