"use strict";
// Orbit PDF's settings. The options of an export are chosen in the export dialog, which remembers them; this tab holds
// only what belongs to the plugin as a whole.
const { PluginSettingTab, Setting, debounce } = require("obsidian");
const { t } = require("../../../core/i18n");

class PdfSettingsTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const plugin = this.plugin, container = this.containerEl;
    container.empty();
    container.addClass("orbit-pdf-settings");
    const save = debounce(() => { void plugin.saveSettings(); }, 400, true);

    new Setting(container).setName(t("Replace Obsidian's own export"))
      .setDesc(t("Export to PDF in a note's menu, in the File menu and in the command list opens Orbit PDF. When off, those open Obsidian's export and Orbit PDF has a menu entry of its own."))
      .addToggle(toggle => toggle.setValue(plugin.settings.replaceBuiltin).onChange(value => { plugin.settings.replaceBuiltin = value; save(); }));

    const css = new Setting(container).setName(t("Extra CSS for the PDF"))
      .setDesc(t("Added after all other styles. It applies to exported files only, never to the app."));
    css.settingEl.addClass("orbit-pdf-css-setting");
    css.addTextArea(area => {
      area.inputEl.rows = 6; area.inputEl.spellcheck = false;
      area.setValue(plugin.settings.customCss).onChange(value => { plugin.settings.customCss = value; save(); });
    });

    container.createEl("p", { cls: "orbit-pdf-settings-note", text: t("Paper, content, header, footer and fonts are chosen in the export dialog. The dialog remembers what you used last.") });
  }
}

module.exports = { PdfSettingsTab };
