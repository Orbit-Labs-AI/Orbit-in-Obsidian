'use strict';

const { PluginSettingTab, Setting, setTooltip } = require('obsidian');
const { STRINGS, lang } = require('./strings');
const { emptyPost, renderPost } = require('./providers/x');

const DEFAULTS = Object.freeze({
  livePreview: true, readingView: true, namedLinks: false, skipArchive: true, pasteLinks: true,
  width: 550, mediaHeight: 440, align: 'left', scheme: 'auto', density: 'comfortable', language: 'zh', dateStyle: 'datetime',
  showMedia: true, playInline: true, blurSensitive: true, showQuotes: true, showPreviews: true, showNotes: true, showReplyTo: true, showMetrics: true,
  refreshHours: 12, cacheSize: 300,
});

const DETECT_KEYS = ['livePreview', 'readingView', 'namedLinks', 'skipArchive'];
const LIMITS = { width: [320, 800], mediaHeight: [160, 900], refreshHours: [1, 168], cacheSize: [0, 1000] };
const CHOICES = {
  align: ['left', 'center'],
  scheme: ['auto', 'light', 'dark'],
  density: ['comfortable', 'compact'],
  language: ['auto', 'en', 'zh'],
  dateStyle: ['datetime', 'date'],
};
const SAMPLE_IMG = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='1600' height='900'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='%231d9bf0'/><stop offset='1' stop-color='%237856ff'/></linearGradient></defs><rect width='1600' height='900' fill='url(%23g)'/></svg>";

function sanitizeSettings(saved) {
  const out = { ...DEFAULTS };
  for (const key in DEFAULTS) {
    const val = saved?.[key];
    if (typeof DEFAULTS[key] === 'boolean' && typeof val === 'boolean') out[key] = val;
    else if (LIMITS[key] && Number.isFinite(val)) out[key] = Math.round(Math.min(Math.max(val, LIMITS[key][0]), LIMITS[key][1]));
    else if (CHOICES[key]?.includes(val)) out[key] = val;
  }
  return out;
}

class TweetCardSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl: el, plugin } = this;
    if (plugin.hydrated === false) {
      el.empty();
      plugin.ready?.then(() => {
        if (el.isConnected) this.display();
      });
      return;
    }
    const s = plugin.settings;
    const T = lang.T;
    const team = plugin.teamSettings();
    const top = el.scrollTop;
    el.empty();
    el.addClass('tweet-card-settings');

    if (team) {
      const who = team.maintainers.map((l) => `@${l}`).join(T === STRINGS.zh ? '、' : ', ') || T.team;
      el.createDiv({ cls: 'tweet-card-settings__team-note', text: team.editable ? T.teamMaintainer : T.teamIntro(who) });
    }
    this.previewEl = el.createDiv({ cls: 'tweet-card-settings__preview' });
    this.drawPreview();

    const mark = (setting, ...keys) => {
      if (!team || !keys.some((k) => team.shared.includes(k))) return setting;
      setTooltip(setting.nameEl.createSpan({ cls: 'tweet-card-settings__team', text: T.team }), T.teamTip);
      if (!team.editable) {
        setting.setDisabled(true);
        setting.settingEl.addClass('tweet-card-settings__locked');
      }
      return setting;
    };
    const heading = (name) => new Setting(el).setName(name).setHeading();
    const toggle = (k, name, desc, action) => mark(
      new Setting(el).setName(name).setDesc(desc || '').addToggle((c) => c.setValue(s[k]).onChange((v) => this.change(k, v, action))),
      k,
    );
    const slider = (k, name, desc, step, action) => mark(
      new Setting(el).setName(name).setDesc(desc(DEFAULTS[k]))
        .addSlider((c) => c.setLimits(LIMITS[k][0], LIMITS[k][1], step).setValue(s[k]).setDynamicTooltip().onChange((v) => this.change(k, v, action))),
      k,
    );
    const dropdown = (k, name, labels, action) => mark(
      new Setting(el).setName(name)
        .addDropdown((c) => c.addOptions(Object.fromEntries(CHOICES[k].map((val, i) => [val, labels[i]]))).setValue(s[k]).onChange((v) => this.change(k, v, action))),
      k,
    );

    heading(T.display);
    for (const [k, d, a] of [
      ['livePreview', T.livePreviewDesc],
      ['readingView', T.readingViewDesc],
      ['namedLinks', T.namedLinksDesc],
      ['skipArchive', T.skipArchiveDesc],
      ['pasteLinks', T.pasteLinksDesc, 'data'],
    ]) toggle(k, T[k], d, a);
    slider('width', T.width, T.widthDesc, 10, 'style');
    slider('mediaHeight', T.mediaHeight, T.mediaHeightDesc, 20, 'style');
    dropdown('align', T.align, [T.alignLeft, T.alignCenter], 'style');
    dropdown('scheme', T.scheme, [T.schemeAuto, T.schemeLight, T.schemeDark], 'style');
    dropdown('density', T.density, [T.comfortable, T.compact], 'style');
    const suite = plugin.identityLanguage();
    const names = { auto: T.languageAuto, en: 'English', zh: '简体中文' };
    const langSetting = new Setting(el).setName(T.language).setDesc(suite ? T.languageSuite(names[suite]) : T.languageDesc)
      .addDropdown((c) => c.addOptions(names).setValue(suite ?? s.language).setDisabled(Boolean(suite)).onChange((v) => this.change('language', v)));
    if (!suite) mark(langSetting, 'language');
    dropdown('dateStyle', T.dateStyle, [T.dateTime, T.dateOnly]);

    heading(T.content);
    for (const [k, d] of [
      ['showMedia'], ['playInline', T.playInlineDesc], ['blurSensitive'], ['showQuotes'],
      ['showPreviews'], ['showNotes'], ['showReplyTo', T.showReplyToDesc], ['showMetrics'],
    ]) toggle(k, T[k], d);

    heading(T.data);
    slider('refreshHours', T.refreshHours, T.refreshHoursDesc, 1, 'data');
    slider('cacheSize', T.cacheSize, T.cacheSizeDesc, 50, 'data');
    if (typeof plugin.app.loadLocalStorage === 'function') {
      new Setting(el).setName(T.offline).setDesc(T.offlineDesc).addToggle((c) => c.setValue(plugin.offline).onChange((v) => plugin.setOffline(v)));
    }
    new Setting(el).setName(T.cached(plugin.store.entries.size)).setDesc(T.cachedDesc).addButton((btn) => btn.setButtonText(T.clear).onClick(() => {
      plugin.store.clear();
      this.display();
    }));
    mark(
      new Setting(el).setName(T.reset).setDesc(T.resetDesc).addButton((btn) => btn.setButtonText(T.resetButton).setWarning().onClick(() => {
        plugin.settings = { ...DEFAULTS };
        plugin.applySettings();
        plugin.restyle();
        plugin.refreshViews('detect');
        plugin.saveSettings();
        this.display();
      })),
      ...Object.keys(DEFAULTS),
    );
    el.scrollTop = top;
  }

  drawPreview() {
    this.previewEl.empty();
    const post = Object.assign(emptyPost('0', 'https://x.com'), {
      created: new Date().toISOString(),
      user: { name: lang.T.sample, handle: 'sample', avatar: '', square: false, badge: 'blue' },
      segments: [{ text: lang.T.sampleText }],
      media: [{ kind: 'photo', src: SAMPLE_IMG, href: '', alt: '', w: 1600, h: 900 }],
      replies: 12,
      likes: 345,
    });
    renderPost(this.previewEl.createDiv({ cls: 'tweet-card-host' }), post, this.plugin.settings);
  }

  change(key, value, action) {
    const p = this.plugin;
    p.settings[key] = value;
    p.saveSettings();
    p.applySettings();
    if (action === 'style') p.restyle();
    else if (action !== 'data') p.refreshViews(DETECT_KEYS.includes(key) ? 'detect' : 'content');
    if (key === 'language') this.display();
    else this.drawPreview();
  }
}

module.exports = { DEFAULTS, DETECT_KEYS, LIMITS, sanitizeSettings, TweetCardSettingTab };
