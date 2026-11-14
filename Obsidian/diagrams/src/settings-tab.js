'use strict';

const { PluginSettingTab, Setting, setTooltip } = require('obsidian');
const { DEFAULTS, LIMITS } = require('./settings');
const { STRINGS } = require('./strings');

class DiagramsSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    const plugin = this.plugin;
    const s = plugin.settings;
    const t = plugin.t();
    const team = plugin.teamSettings();
    const scroll = containerEl.scrollTop;
    containerEl.empty();
    // Team settings (Orbit Sync): who manages them; on a member's device their controls are off.
    if (team) {
      const who = team.maintainers.map((login) => `@${login}`).join(t === STRINGS.zh ? '、' : ', ') || t.team;
      containerEl.createDiv({ cls: 'orbit-diagrams-team-note', text: team.editable ? t.teamMaintainer : t.teamIntro(who) });
    }
    const mark = (setting, ...keys) => {
      if (!team || !keys.some((key) => team.shared.includes(key))) return setting;
      setTooltip(setting.nameEl.createSpan({ cls: 'orbit-diagrams-team', text: t.team }), t.teamTip);
      if (!team.editable) {
        setting.setDisabled(true);
        setting.settingEl.addClass('orbit-diagrams-locked');
      }
      return setting;
    };
    const update = async (key, value, redisplay = true) => {
      const before = { ...plugin.settings };
      plugin.settings[key] = value;
      await plugin.saveSettings(before);
      if (redisplay) this.display();
    };
    const toggle = (key, name, desc) => mark(new Setting(containerEl).setName(name).setDesc(desc)
      .addToggle(c => c.setValue(s[key]).onChange((v) => update(key, v))), key);
    const slider = (key, name, desc, step) => mark(new Setting(containerEl).setName(name).setDesc(desc(DEFAULTS[key]))
      .addSlider(c => c.setLimits(LIMITS[key][0], LIMITS[key][1], step).setValue(s[key]).setDynamicTooltip()
        .onChange((v) => update(key, v, false))), key);

    new Setting(containerEl).setName(t.look).setHeading();
    toggle('theme', t.theme, t.themeDesc);
    toggle('fullView', t.fullViewName, t.fullViewDesc);
    // Pele (Obsidian 1.15) fits each diagram to its width and zooms it itself when autoFit is active,
    // so the size settings apply only when autoFit is off; their saved values are always preserved.
    if (!plugin.peleCapabilities?.autoFit) {
      new Setting(containerEl).setName(t.size).setHeading();
      toggle('fit', t.fitName, t.fitDesc);
      toggle('wide', t.wide, t.wideDesc);
      toggle('reflow', t.reflow, t.reflowDesc);
      slider('grow', t.grow, t.growDesc, 5);
      slider('maxHeight', t.maxHeight, t.maxHeightDesc, 5);
      slider('minFont', t.minFont, t.minFontDesc, 1);
    }
    new Setting(containerEl).setName(t.other).setHeading();
    // While Orbit Identity runs, the words follow the suite's language, set there.
    const suite = plugin.identityLanguage();
    const names = { auto: t.languageAuto, en: 'English', zh: '简体中文' };
    const language = new Setting(containerEl).setName(t.language).setDesc(suite ? t.languageSuite(names[suite]) : t.languageDesc)
      .addDropdown(d => d.addOptions(names).setValue(suite ?? s.language).setDisabled(Boolean(suite))
        .onChange((v) => update('language', v)));
    if (!suite) mark(language, 'language');
    // A secondary button with the Orbit UI kit's measures and states (styles.css).
    mark(new Setting(containerEl).setName(t.reset).setDesc(t.resetDesc)
      .addButton(b => { b.buttonEl.classList.add('orbit-diagrams-btn'); b.setButtonText(t.resetButton).onClick(async () => {
        const before = { ...plugin.settings };
        plugin.settings = { ...DEFAULTS };
        await plugin.saveSettings(before);
        this.display();
      }); }), ...Object.keys(DEFAULTS));
    containerEl.scrollTop = scroll;
  }
}

module.exports = { DiagramsSettingTab };
