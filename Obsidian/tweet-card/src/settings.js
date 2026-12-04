'use strict';

const { PluginSettingTab, Setting, setTooltip } = require('obsidian');
const { STRINGS, lang } = require('./strings');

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
const SAMPLE_IMG = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 9'><defs><linearGradient id='g' x2='1' y2='1'><stop stop-color='%231d9bf0'/><stop offset='1' stop-color='%237856ff'/></linearGradient></defs><rect width='16' height='9' fill='url(%23g)'/></svg>";

const LAYOUT = [
  ['h', 'display'],
  ['t', 'livePreview'], ['t', 'readingView'], ['t', 'namedLinks'], ['t', 'skipArchive'], ['t', 'pasteLinks', 'data'],
  ['s', 'width', 10, 'style'], ['s', 'mediaHeight', 20, 'style'],
  ['d', 'align', ['alignLeft', 'alignCenter'], 'style'],
  ['d', 'scheme', ['schemeAuto', 'schemeLight', 'schemeDark'], 'style'],
  ['d', 'density', ['comfortable', 'compact'], 'style'],
  ['lang'],
  ['d', 'dateStyle', ['dateTime', 'dateOnly']],
  ['h', 'content'],
  ['t', 'showMedia'], ['t', 'playInline'], ['t', 'blurSensitive'], ['t', 'showQuotes'],
  ['t', 'showPreviews'], ['t', 'showNotes'], ['t', 'showReplyTo'], ['t', 'showMetrics'],
  ['h', 'data'],
  ['s', 'refreshHours', 1, 'data'], ['s', 'cacheSize', 50, 'data'],
];

function sanitizeSettings(saved) {
  const out = { ...DEFAULTS };
  for (const k in DEFAULTS) {
    const v = saved?.[k];
    if (typeof DEFAULTS[k] === 'boolean' && typeof v === 'boolean') out[k] = v;
    else if (LIMITS[k] && Number.isFinite(v)) out[k] = Math.round(Math.min(Math.max(v, LIMITS[k][0]), LIMITS[k][1]));
    else if (CHOICES[k]?.includes(v)) out[k] = v;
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
    const row = (k, desc) => new Setting(el).setName(T[k]).setDesc(desc || '');
    for (const [kind, k, arg, act] of LAYOUT) {
      if (kind === 'h') new Setting(el).setName(T[k]).setHeading();
      else if (kind === 't') mark(row(k, T[`${k}Desc`]).addToggle((c) => c.setValue(s[k]).onChange((v) => this.change(k, v, arg))), k);
      else if (kind === 's') {
        mark(
          row(k, T[`${k}Desc`](DEFAULTS[k])).addSlider((c) => c
            .setLimits(LIMITS[k][0], LIMITS[k][1], arg)
            .setValue(s[k])
            .setDynamicTooltip()
            .onChange((v) => this.change(k, v, act))),
          k,
        );
      } else if (kind === 'd') {
        const opts = Object.fromEntries(CHOICES[k].map((val, i) => [val, T[arg[i]]]));
        mark(new Setting(el).setName(T[k]).addDropdown((c) => c.addOptions(opts).setValue(s[k]).onChange((v) => this.change(k, v, act))), k);
      } else {
        const suite = plugin.identityLanguage();
        const names = { auto: T.languageAuto, en: 'English', zh: '简体中文' };
        const set = row('language', suite ? T.languageSuite(names[suite]) : T.languageDesc).addDropdown((c) => c
          .addOptions(names)
          .setValue(suite ?? s.language)
          .setDisabled(Boolean(suite))
          .onChange((v) => this.change('language', v)));
        if (!suite) mark(set, 'language');
      }
    }
    if (typeof plugin.app.loadLocalStorage === 'function') {
      row('offline', T.offlineDesc).addToggle((c) => c.setValue(plugin.offline).onChange((v) => plugin.setOffline(v)));
    }
    new Setting(el).setName(T.cached(plugin.store.entries.size)).setDesc(T.cachedDesc).addButton((b) => b
      .setButtonText(T.clear)
      .onClick(() => {
        plugin.store.clear();
        this.display();
      }));
    mark(
      row('reset', T.resetDesc).addButton((b) => b.setButtonText(T.resetButton).setWarning().onClick(() => {
        plugin.settings = { ...DEFAULTS };
        plugin.syncUi('detect');
        plugin.saveSettings();
      })),
      ...Object.keys(DEFAULTS),
    );
    el.scrollTop = top;
  }

  drawPreview() {
    this.previewEl.empty();
    const { emptyPost, renderPost } = require('./providers/x');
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
