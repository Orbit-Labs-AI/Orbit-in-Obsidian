'use strict';

const { PluginSettingTab, Setting, setTooltip } = require('obsidian');
const { DEFAULTS, LIMITS } = require('./settings');
const { STRINGS } = require('./strings');

function teamOf(plugin) {
  const info = plugin.pluginApi('orbit-sync')?.teamSettings?.(plugin.manifest.id);
  if (!info?.managed) return null;
  const list = (val) => (Array.isArray(val) ? val.filter((x) => typeof x === 'string') : []);
  const local = list(info.local);
  const keys = info.policy === 'keys' ? list(info.keys) : null;
  const shared = Object.keys(DEFAULTS).filter((k) => (!keys || keys.includes(k)) && !local.includes(k));
  return shared.length ? { shared, editable: info.editable !== false, maintainers: list(info.maintainers) } : null;
}

class DiagramsSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl: el, plugin } = this;
    const s = plugin.settings;
    const t = plugin.t();
    const team = teamOf(plugin);
    const top = el.scrollTop;
    el.empty();
    if (team) {
      const who = team.maintainers.map((l) => `@${l}`).join(t === STRINGS.zh ? '、' : ', ') || t.team;
      el.createDiv({ cls: 'orbit-diagrams-team-note', text: team.editable ? t.teamMaintainer : t.teamIntro(who) });
    }
    const mark = (setting, ...keys) => {
      if (!team || !keys.some((k) => team.shared.includes(k))) return setting;
      setTooltip(setting.nameEl.createSpan({ cls: 'orbit-diagrams-team', text: t.team }), t.teamTip);
      if (!team.editable) {
        setting.setDisabled(true);
        setting.settingEl.addClass('orbit-diagrams-locked');
      }
      return setting;
    };
    const save = async (next, redraw = true) => {
      const prev = { ...plugin.settings };
      plugin.settings = next;
      await plugin.saveSettings(prev);
      if (redraw) this.display();
    };
    const toggle = (k, name, desc) => mark(
      new Setting(el).setName(name).setDesc(desc).addToggle((c) => c.setValue(s[k]).onChange((v) => save({ ...s, [k]: v }))),
      k,
    );
    const slider = (k, name, desc, step) => mark(
      new Setting(el).setName(name).setDesc(desc(DEFAULTS[k]))
        .addSlider((c) => c.setLimits(LIMITS[k][0], LIMITS[k][1], step).setValue(s[k]).setDynamicTooltip().onChange((v) => save({ ...s, [k]: v }, false))),
      k,
    );

    new Setting(el).setName(t.look).setHeading();
    toggle('theme', t.theme, t.themeDesc);
    toggle('fullView', t.fullViewName, t.fullViewDesc);
    if (!plugin.peleMode) {
      new Setting(el).setName(t.size).setHeading();
      for (const [k, n, d] of [['fit', t.fitName, t.fitDesc], ['wide', t.wide, t.wideDesc], ['reflow', t.reflow, t.reflowDesc]]) {
        toggle(k, n, d);
      }
      for (const [k, n, d, step] of [['grow', t.grow, t.growDesc, 5], ['maxHeight', t.maxHeight, t.maxHeightDesc, 5], ['minFont', t.minFont, t.minFontDesc, 1]]) {
        slider(k, n, d, step);
      }
    }
    new Setting(el).setName(t.other).setHeading();
    const suite = plugin.identityLanguage();
    const names = { auto: t.languageAuto, en: 'English', zh: '简体中文' };
    const langSetting = new Setting(el).setName(t.language).setDesc(suite ? t.languageSuite(names[suite]) : t.languageDesc)
      .addDropdown((d) => d.addOptions(names).setValue(suite ?? s.language).setDisabled(Boolean(suite)).onChange((v) => save({ ...s, language: v })));
    if (!suite) mark(langSetting, 'language');
    mark(
      new Setting(el).setName(t.reset).setDesc(t.resetDesc).addButton((btn) => {
        btn.buttonEl.classList.add('orbit-diagrams-btn');
        btn.setButtonText(t.resetButton).onClick(() => save({ ...DEFAULTS }));
      }),
      ...Object.keys(DEFAULTS),
    );
    el.scrollTop = top;
  }
}

module.exports = { DiagramsSettingTab };
