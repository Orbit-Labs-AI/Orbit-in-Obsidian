"use strict";
const { PluginSettingTab, Setting } = require("obsidian");
const { t } = require("../../../../orbit-core/runtime/i18n");
const textWidth = require("../../../../orbit-core/ui/text-width");

class PersonalSettingsTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const plugin = this.plugin, settings = plugin.settings, container = this.containerEl;
    container.empty();
    container.addClass("orbit-personal-settings");
    const save = patch => plugin.updateSettings(patch).catch(error => plugin.notifyError(error));

    new Setting(container).setName(t("Language")).setDesc(t("Language of the Orbit plugins. Note content is not translated."))
      .addDropdown(control => control.addOption("zh-CN", t("Simplified Chinese")).addOption("en", t("English")).setValue(settings.language)
        .onChange(async value => { await save({ language: value }); if (!plugin.disposed) this.display(); }));
    new Setting(container).setName(t("Getting started")).setDesc(t("What Orbit in Obsidian Personal offers and your first steps."))
      .addButton(control => control.setButtonText(t("Open the guide")).onClick(() => { plugin.guide?.open(); }));

    new Setting(container).setName(t("Reminders")).setHeading();
    new Setting(container).setName(t("Enable local reminders"))
      .setDesc(t("Reminds you on this device of tasks that are due and of pages that wait for your review. Acknowledging a reminder clears it on all your devices."))
      .addToggle(toggle => toggle.setValue(settings.remindersEnabled).onChange(value => { void save({ remindersEnabled: value }); }));

    new Setting(container).setName(t("Document properties")).setHeading();
    new Setting(container).setName(t("Normalize all document properties"))
      .setDesc(t("Gives the notes that have properties the same ones (added, updated, Agent and Types) and takes out tags that only repeat a title or a folder. You see every change before it is made, and you can undo it."))
      .addButton(control => control.setButtonText(t("Look through the notes")).onClick(() => plugin.openProperties()));

    new Setting(container).setName(t("Text width")).setHeading();
    new Setting(container).setName(t("Show the text width slider"))
      .setDesc(t("A slider and its value in the status bar set how wide notes are on this device. Each device keeps its own width; clicking the value goes back to the default width."))
      .addToggle(toggle => toggle.setValue(settings.textWidthSlider).onChange(value => { void save({ textWidthSlider: value }); }));
    new Setting(container).setName(t("Default width"))
      .setDesc(t("The width of devices that have not chosen their own: 0 is Obsidian's 700 px, each step adds 10 px, 100 is 1700 px."))
      .addSlider(slider => slider.setLimits(textWidth.MIN, textWidth.MAX, 1).setValue(settings.textWidthDefault).setDynamicTooltip()
        .onChange(value => { void save({ textWidthDefault: value }); }));
    new Setting(container).setName(t("Slider length")).setDesc(t("Length of the status-bar slider in pixels (60–240)."))
      .addSlider(slider => slider.setLimits(textWidth.SLIDER_LENGTH.min, textWidth.SLIDER_LENGTH.max, 1).setValue(settings.textWidthSliderLength).setDynamicTooltip()
        .onChange(value => { void save({ textWidthSliderLength: value }); }));
    container.createEl("p", { cls: "orbit-personal-settings-note",
      text: t("The width applies only while Obsidian's “Readable line length” is on (Settings → Editor). A note can set its own width with the property editor-width (0–100).") });
  }

  refresh() { if (this.containerEl?.isConnected) this.display(); }
}

module.exports = { PersonalSettingsTab };
