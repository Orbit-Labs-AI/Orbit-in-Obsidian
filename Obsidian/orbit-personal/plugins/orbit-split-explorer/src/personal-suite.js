'use strict';

const { debounce, Notice } = require('obsidian');
const { getCapability } = require('../../../../orbit-core/runtime/capabilities');
const { createLogger, sinkOf } = require('../../../../orbit-core/runtime/diagnostics');
const { CORE_MENU_SOURCES, HISTORY_DIR, PLUGIN_ID, TAG_KINDS } = require('../../../../orbit-core/split-explorer/constants');
const { kindOfTag, placeProperty } = require('../../../../orbit-core/split-explorer/classifier');
const { errorInfo, inside } = require('../../../../orbit-core/split-explorer/disk-move');
const { historyFile, historyFileInfo, parseHistory, storedEntry } = require('../../../../orbit-core/split-explorer/history');
const { splitText } = require('../../../../orbit-core/split-explorer/rules');
const { PERSONAL_SWITCHER_EXAMPLES, getT, isChinese } = require('./personal-strings');
const { REVIEW_MENU, PersonalReviewController } = require('./personal-reviews');
const { ORDER: PROPERTY_ORDER } = require('../../../core/property-order');

const STORE_ROOT = 'Orbit';
const STORE_MARKER = `${STORE_ROOT}/store.json`;
const STORE_ID = 'orbit-personal';
const RECORD_PLUGIN = 'orbit-personal';
const HISTORY_PLACE = 'data/explorer';
const HISTORY_KEEP_MONTHS = 24;
const MENU_SOURCES = new Set([...CORE_MENU_SOURCES, REVIEW_MENU]);

function setKindTags(frontmatter, kind, set, order = null) {
  const keys = Object.keys(frontmatter);
  const key = keys.find((name) => name.toLowerCase() === 'tags') ?? keys.find((name) => name.toLowerCase() === 'tag') ?? 'tags';
  const raw = frontmatter[key];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/).filter(Boolean) : raw == null ? [] : [raw];
  const kept = list.filter((value) => {
    const own = kindOfTag(value);
    return !own || (set ? own === kind : own !== kind);
  });
  if (set && !kept.some((value) => kindOfTag(value) === kind)) kept.push(TAG_KINDS.find(([, each]) => each === kind)[0]);
  if (kept.length) placeProperty(frontmatter, key, kept, order);
  else delete frontmatter[key];
  return frontmatter;
}

class PersonalSuite {
  constructor(plugin) {
    this.plugin = plugin;
    this.logger = null;
    this.movingHistory = false;
    this.reviews = new PersonalReviewController(plugin, this);
    this.refreshStore = debounce(() => { void this.updateStore(); }, 300, true);
  }

  get app() {
    return this.plugin.app;
  }

  onLoad() {
    this.logger = createLogger(this.app, {
      plugin: PLUGIN_ID,
      build: this.plugin.manifest?.version ?? '',
    });
    if (this.app?.orbitDiagnostics?.version >= 1) {
      this.plugin.diagnostics = this.app.orbitDiagnostics;
      this.plugin.diagnostics.attach?.(PLUGIN_ID);
    }
  }

  onStart() {
    this.reviews.loadReviews();
    void this.moveHistory();
  }

  onUnload() {
    this.refreshStore?.cancel?.();
    this.reviews.dispose();
    this.plugin.diagnostics?.detach?.(PLUGIN_ID);
    this.logger = null;
  }

  onPluginEnabled() {
    this.reviews.loadReviews();
    void this.moveHistory();
  }

  showGitSettings() {
    return false;
  }

  historyKeepMonths() {
    return HISTORY_KEEP_MONTHS;
  }

  historyPlace() {
    return HISTORY_PLACE;
  }

  isStoreRoot(path) {
    return path === STORE_ROOT;
  }

  menuSources() {
    return MENU_SOURCES;
  }

  switcherExamples() {
    return PERSONAL_SWITCHER_EXAMPLES[isChinese() ? 'zh' : 'en'];
  }

  recordService() {
    try {
      const api = (this.app?.plugins?.getPlugin?.(RECORD_PLUGIN) ?? this.app?.plugins?.plugins?.[RECORD_PLUGIN])?.api;
      return api && typeof api === 'object' ? api : null;
    } catch {
      return null;
    }
  }

  suiteLanguage() {
    try {
      const capLang = getCapability(this.app, 'store')?.preferences?.()?.language;
      if (typeof capLang === 'string' && capLang) return /^zh/i.test(capLang) ? 'zh' : 'en';
      const language = this.app?.plugins?.plugins?.[RECORD_PLUGIN]?.settings?.language
        ?? this.recordService()?.preferences?.()?.language;
      return typeof language === 'string' && language ? (/^zh/i.test(language) ? 'zh' : 'en') : null;
    } catch {
      return null;
    }
  }

  renderLanguageSetting(footer, Setting) {
    const lang = this.suiteLanguage();
    if (!lang) return false;
    const t = getT();
    new Setting(footer)
      .setName(t.language)
      .setDesc(t.languageService(t.languageChoice[lang] ?? lang));
    return true;
  }

  propertyOrder() {
    const capOrder = getCapability(this.app, 'store')?.properties?.order;
    if (Array.isArray(capOrder) && capOrder.length) return capOrder;
    const svcOrder = this.recordService()?.properties?.order;
    if (Array.isArray(svcOrder) && svcOrder.length) return svcOrder;
    return PROPERTY_ORDER;
  }

  async writeKindTag(file, kind, set) {
    const plugin = this.plugin;
    plugin.watchWindow();
    try {
      await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
        setKindTags(frontmatter, kind, set, plugin.propertyOrder());
      });
    } catch (error) {
      console.error('Orbit Split View: could not update the tags of', file.path, error);
      plugin.report('error', 'tag.write', undefined, { path: file.path, error: errorInfo(error) });
      new Notice(getT().writeFailed(file.path));
    }
  }

  registerCommands() {
    const t = getT();
    this.plugin.addCommand({
      id: 'show-review',
      name: t.reviewCommand,
      checkCallback: (checking) => {
        const view = this.plugin.paneView(this.plugin.lastPane === 'agent' ? 'upper' : this.plugin.lastPane)
          ?? this.plugin.paneView('upper');
        if (!view || !this.reviews.reviewable(view)) return false;
        if (!checking) this.reviews.setReview(view, !this.plugin.modeOf(view).review);
        return true;
      },
    });
  }

  attachEvents() {
    const { vault, workspace } = this.app ?? {};
    if (vault?.on) {
      const marker = (file, oldPath) => {
        if (file?.path === STORE_MARKER || oldPath === STORE_MARKER) this.refreshStore();
      };
      for (const name of ['create', 'modify', 'delete']) {
        this.plugin.registerEvent(vault.on(name, (file) => marker(file)));
      }
      this.plugin.registerEvent(vault.on('rename', marker));
    }
    if (!workspace?.on) return;
    const syncLanguage = () => {
      if (this.plugin.applyLanguage()) {
        this.plugin.refresh();
        for (const leaf of this.plugin.paneLeaves()) leaf.updateHeader?.();
        this.plugin.paintTopSwitch();
      }
      this.plugin.redrawSettings();
    };
    this.plugin.registerEvent(workspace.on('orbit-language:changed', syncLanguage));
    this.plugin.registerEvent(workspace.on('orbit-personal:loaded', () => {
      syncLanguage();
      this.reviews.loadReviews();
      this.reviews.reviewsChanged();
    }));
    this.plugin.registerEvent(workspace.on('orbit-reviews:changed', () => {
      this.reviews.reviewsChanged();
    }));
    this.plugin.registerEvent(workspace.on('orbit-store:changed', () => {
      this.refreshStore();
    }));
  }

  onRawPath(path) {
    if (path === STORE_MARKER) this.refreshStore();
  }

  report(level, event, ms, data) {
    try {
      const payload = {
        plugin: PLUGIN_ID,
        build: this.plugin.manifest?.version ?? '',
        level: level || 'info',
        event: String(event || ''),
        ...(Number.isFinite(ms) ? { ms } : {}),
        ...(data !== undefined ? { data } : {}),
      };
      const sink = this.logger?.sink ?? sinkOf(this.app) ?? this.plugin.diagnostics;
      sink?.push?.(payload);
    } catch {}
  }

  pruneViews(views) {
    for (const view of [...this.reviews.reviewLists.keys()]) {
      if (!views.includes(view)) this.reviews.closeReviewList(view);
    }
  }

  async findStore() {
    const adapter = this.app?.vault?.adapter;
    if (!adapter) return null;
    try {
      const folders = (await adapter.list('/')).folders ?? [];
      if (!folders.some((path) => path.split('/').pop() === STORE_ROOT)) return null;
      if ((await adapter.stat(STORE_MARKER))?.type !== 'file') return null;
      return JSON.parse(await adapter.read(STORE_MARKER))?.store === STORE_ID ? STORE_ROOT : null;
    } catch (error) {
      this.report('warn', 'history.store', undefined, { error: errorInfo(error) });
      return null;
    }
  }

  async updateStore() {
    if (this.plugin.unloading) return;
    const store = await this.findStore();
    if (this.plugin.unloading) return;
    if (store !== this.plugin.historyStore) {
      this.plugin.historyStore = store;
      this.plugin.historyFolder = null;
      this.plugin.historyCache = null;
      this.plugin.historyExists = await this.plugin.hasHistory();
      await this.plugin.loadHistory();
      this.plugin.notifyHistoryViews?.();
    }
    if (store) await this.moveHistory();
  }

  isHistoryPath(path) {
    return Boolean(this.plugin.historyStore)
      && typeof path === 'string'
      && inside(path, `${this.plugin.historyStore}/${HISTORY_PLACE}`);
  }

  async moveHistory() {
    if (!this.plugin.historyStore || this.movingHistory || this.plugin.unloading) return false;
    const adapter = this.app?.vault?.adapter;
    if (!adapter) return false;
    this.movingHistory = true;
    try {
      await this.plugin.tidying;
      if (!this.plugin.historyStore || !(await adapter.exists(HISTORY_DIR))) return false;
      await this.plugin.historyWrite;
      let moved = 0;
      for (const path of (await adapter.list(HISTORY_DIR)).files ?? []) {
        const info = historyFileInfo(path);
        if (!info || !path.endsWith('.jsonl')) continue;
        const to = historyFile({ time: `${info.month}-01T00:00:00.000Z`, device: info.device }, this.plugin.historyStore, HISTORY_PLACE);
        const present = (await adapter.exists(to))
          ? new Set(parseHistory(await adapter.read(to)).map((entry) => entry.id))
          : new Set();
        const lines = [];
        for (const line of splitText(await adapter.read(path))) {
          if (!line.trim()) continue;
          let entry = null;
          try { entry = JSON.parse(line); } catch {}
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) lines.push(line);
          else if (entry.type !== 'moved' && !present.has(entry.id)) lines.push(JSON.stringify(storedEntry(entry)));
        }
        if (lines.length) await this.plugin.appendHistory(to, lines);
        await adapter.remove(path);
        moved += 1;
      }
      const rest = await adapter.list(HISTORY_DIR);
      if (!(rest.files?.length || rest.folders?.length)) await adapter.rmdir?.(HISTORY_DIR, true);
      if (moved > 0) {
        this.plugin.historyCache = null;
        this.plugin.historyExists = await this.plugin.hasHistory();
        this.plugin.historyChanged?.();
        this.report('info', 'history.moved', undefined, { files: moved });
      }
      return moved > 0;
    } catch (error) {
      console.error('Orbit Split View: could not move the history into Orbit’s folder', error);
      this.report('warn', 'history.move', undefined, { error: errorInfo(error) });
      return false;
    } finally {
      this.movingHistory = false;
    }
  }

  async markMoved() {
    await this.moveHistory();
  }

  paintRowActions(view, right, action) { this.reviews.paintRowActions(view, right, action); }
  updateRowActions(view, row) { this.reviews.updateRowActions(view, row); }
  isSpecialListOpen(view) { return this.reviews.isOpen(view); }
  closeSpecialList(view) { this.reviews.setReview(view, false); }
  teardownSpecialList(view) { this.reviews.closeReviewList(view); }
  syncSpecialList(view) { this.reviews.syncReviewList(view); }
  onFileOpen(file) { this.reviews.onFileOpen(file); }
  onNoteMetadata(file) { this.reviews.onNoteMetadata(file); }
  onFileRenamed(file) { this.reviews.onFileRenamed(file); }
  onFileDeleted(file) { this.reviews.onFileDeleted(file); }
}

module.exports = {
  HISTORY_KEEP_MONTHS,
  HISTORY_PLACE,
  MENU_SOURCES,
  RECORD_PLUGIN,
  STORE_ID,
  STORE_MARKER,
  STORE_ROOT,
  PersonalSuite,
  setKindTags,
};
