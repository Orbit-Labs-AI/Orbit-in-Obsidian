'use strict';

// Settings: defaults, sanitising and the settings tab. Every key in DEFAULTS is a team setting while Orbit Sync's policy
// does not list it as local; the switch that stops requests is the device's own (the plugin keeps it outside data.json).

const { PluginSettingTab, Setting, setTooltip } = require('obsidian');
const { STRINGS, lang } = require('./strings');
const { emptyPost, renderPost } = require('./providers/x');

const DEFAULTS = Object.freeze({
  livePreview: true,
  readingView: true,
  namedLinks: false,
  skipArchive: true,
  pasteLinks: true,
  width: 550,
  mediaHeight: 440,
  align: 'left',
  scheme: 'auto',
  density: 'comfortable',
  language: 'zh',
  dateStyle: 'datetime',
  showMedia: true,
  playInline: true,
  blurSensitive: true,
  showQuotes: true,
  showPreviews: true,
  showNotes: true,
  showReplyTo: true,
  showMetrics: true,
  refreshHours: 12,
  cacheSize: 300,
});

// Settings that decide which links are cards: a change renders open notes again, not only their cards.
const DETECT_KEYS = ['livePreview', 'readingView', 'namedLinks', 'skipArchive'];

const LIMITS = { width: [320, 800], mediaHeight: [160, 900], refreshHours: [1, 168], cacheSize: [0, 1000] };
const CHOICES = {
  align: ['left', 'center'],
  scheme: ['auto', 'light', 'dark'],
  density: ['comfortable', 'compact'],
  language: ['auto', 'en', 'zh'],
  dateStyle: ['datetime', 'date'],
};

// Keeps known keys only, with values of the right type and in range.
function sanitizeSettings(saved) {
  const settings = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS)) {
    const value = saved?.[key];
    if (typeof DEFAULTS[key] === 'boolean' && typeof value === 'boolean') settings[key] = value;
    else if (LIMITS[key] && Number.isFinite(value)) settings[key] = Math.round(Math.min(Math.max(value, LIMITS[key][0]), LIMITS[key][1]));
    else if (CHOICES[key] && CHOICES[key].includes(value)) settings[key] = value;
  }
  return settings;
}

const SAMPLE_IMAGE = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='1600' height='900'>"
  + "<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='%231d9bf0'/>"
  + "<stop offset='1' stop-color='%237856ff'/></linearGradient></defs><rect width='1600' height='900' fill='url(%23g)'/></svg>";

// A local post for the settings preview; it makes no network requests.
function samplePost() {
  const post = emptyPost('0', 'https://x.com');
  post.created = new Date().toISOString();
  post.user = { name: lang.T.sample, handle: 'sample', avatar: '', square: false, badge: 'blue' };
  post.segments = [{ text: lang.T.sampleText }];
  post.media = [{ kind: 'photo', src: SAMPLE_IMAGE, href: '', alt: '', w: 1600, h: 900 }];
  post.replies = 12;
  post.likes = 345;
  return post;
}

class TweetCardSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl, plugin } = this;
    const settings = plugin.settings;
    const team = plugin.teamSettings();
    const scroll = containerEl.scrollTop;
    containerEl.empty();
    containerEl.addClass('tweet-card-settings');
    // Team settings (Orbit Sync): who manages them; on a member's device their controls are off.
    if (team) {
      const who = team.maintainers.map((login) => `@${login}`).join(lang.T === STRINGS.zh ? '、' : ', ') || lang.T.team;
      containerEl.createDiv({ cls: 'tweet-card-settings__team-note', text: team.editable ? lang.T.teamMaintainer : lang.T.teamIntro(who) });
    }
    this.previewEl = containerEl.createDiv({ cls: 'tweet-card-settings__preview' });
    this.drawPreview();

    const mark = (setting, ...keys) => {
      if (!team || !keys.some((key) => team.shared.includes(key))) return setting;
      setTooltip(setting.nameEl.createSpan({ cls: 'tweet-card-settings__team', text: lang.T.team }), lang.T.teamTip);
      if (!team.editable) {
        setting.setDisabled(true);
        setting.settingEl.addClass('tweet-card-settings__locked');
      }
      return setting;
    };
    const heading = (name) => new Setting(containerEl).setName(name).setHeading();
    const toggle = (key, name, desc) => mark(new Setting(containerEl).setName(name).setDesc(desc || '')
      .addToggle((control) => control.setValue(settings[key]).onChange((value) => this.change(key, value))), key);
    const slider = (key, name, desc, step, apply) => mark(new Setting(containerEl).setName(name).setDesc(desc(DEFAULTS[key]))
      .addSlider((control) => control.setLimits(LIMITS[key][0], LIMITS[key][1], step).setValue(settings[key])
        .setDynamicTooltip().onChange((value) => this.change(key, value, apply))), key);
    const dropdown = (key, name, desc, labels, apply) => mark(new Setting(containerEl).setName(name).setDesc(desc || '')
      .addDropdown((control) => control.addOptions(Object.fromEntries(CHOICES[key].map((value, i) => [value, labels[i]])))
        .setValue(settings[key]).onChange((value) => this.change(key, value, apply))), key);

    heading(lang.T.display);
    toggle('livePreview', lang.T.livePreview, lang.T.livePreviewDesc);
    toggle('readingView', lang.T.readingView, lang.T.readingViewDesc);
    toggle('namedLinks', lang.T.namedLinks, lang.T.namedLinksDesc);
    toggle('skipArchive', lang.T.skipArchive, lang.T.skipArchiveDesc);
    toggle('pasteLinks', lang.T.pasteLinks, lang.T.pasteLinksDesc);
    slider('width', lang.T.width, lang.T.widthDesc, 10, 'style');
    slider('mediaHeight', lang.T.mediaHeight, lang.T.mediaHeightDesc, 20, 'style');
    dropdown('align', lang.T.align, '', [lang.T.alignLeft, lang.T.alignCenter], 'style');
    dropdown('scheme', lang.T.scheme, '', [lang.T.schemeAuto, lang.T.schemeLight, lang.T.schemeDark], 'style');
    dropdown('density', lang.T.density, '', [lang.T.comfortable, lang.T.compact], 'style');
    // While Orbit Identity runs, the words follow the suite's language, set there.
    const suite = plugin.identityLanguage();
    const names = { auto: lang.T.languageAuto, en: 'English', zh: '简体中文' };
    const language = new Setting(containerEl).setName(lang.T.language).setDesc(suite ? lang.T.languageSuite(names[suite]) : lang.T.languageDesc)
      .addDropdown((control) => control.addOptions(names).setValue(suite ?? settings.language).setDisabled(Boolean(suite))
        .onChange((value) => this.change('language', value)));
    if (!suite) mark(language, 'language');
    dropdown('dateStyle', lang.T.dateStyle, '', [lang.T.dateTime, lang.T.dateOnly]);

    heading(lang.T.content);
    toggle('showMedia', lang.T.showMedia);
    toggle('playInline', lang.T.playInline, lang.T.playInlineDesc);
    toggle('blurSensitive', lang.T.blurSensitive);
    toggle('showQuotes', lang.T.showQuotes);
    toggle('showPreviews', lang.T.showPreviews);
    toggle('showNotes', lang.T.showNotes);
    toggle('showReplyTo', lang.T.showReplyTo, lang.T.showReplyToDesc);
    toggle('showMetrics', lang.T.showMetrics);

    heading(lang.T.data);
    slider('refreshHours', lang.T.refreshHours, lang.T.refreshHoursDesc, 1, 'data');
    slider('cacheSize', lang.T.cacheSize, lang.T.cacheSizeDesc, 50, 'data');
    if (typeof plugin.app.loadLocalStorage === 'function') {
      new Setting(containerEl).setName(lang.T.offline).setDesc(lang.T.offlineDesc)
        .addToggle((control) => control.setValue(plugin.offline).onChange((value) => plugin.setOffline(value)));
    }
    new Setting(containerEl).setName(lang.T.cached(plugin.store.entries.size)).setDesc(lang.T.cachedDesc)
      .addButton((button) => button.setButtonText(lang.T.clear).onClick(() => {
        plugin.store.clear();
        this.display();
      }));
    mark(new Setting(containerEl).setName(lang.T.reset).setDesc(lang.T.resetDesc)
      .addButton((button) => button.setButtonText(lang.T.resetButton).setWarning().onClick(() => {
        plugin.settings = { ...DEFAULTS };
        plugin.applySettings();
        plugin.restyle();
        plugin.refreshViews('detect');
        plugin.saveSettings();
        this.display();
      })), ...Object.keys(DEFAULTS));
    containerEl.scrollTop = scroll;
  }

  drawPreview() {
    this.previewEl.empty();
    const host = this.previewEl.createDiv({ cls: 'tweet-card-host' });
    renderPost(host, samplePost(), this.plugin.settings);
  }

  // `style` only restyles existing cards, `data` changes nothing shown; a setting that decides which links are cards
  // renders open notes again, and anything else changes what cards contain, so the cards are mounted again.
  // (Not named `update`: Obsidian's SettingTab already has a method by that name.)
  change(key, value, apply) {
    const { plugin } = this;
    plugin.settings[key] = value;
    plugin.saveSettings();
    plugin.applySettings();
    if (apply === 'style') plugin.restyle();
    else if (apply !== 'data') plugin.refreshViews(DETECT_KEYS.includes(key) ? 'detect' : 'content');
    if (key === 'language') this.display();
    else this.drawPreview();
  }
}

module.exports = { DEFAULTS, DETECT_KEYS, LIMITS, CHOICES, sanitizeSettings, samplePost, TweetCardSettingTab };
