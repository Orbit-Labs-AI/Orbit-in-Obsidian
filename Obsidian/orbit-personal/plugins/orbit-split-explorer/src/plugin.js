'use strict';

let Plugin, Notice, debounce, moment;
try { ({ Plugin, Notice, debounce, moment } = require('obsidian')); } catch {}

const { getCapability } = require('../../../../orbit-core/runtime/capabilities');
const { configureI18n, registerCatalogs } = require('../../../../orbit-core/runtime/i18n');

registerCatalogs([
  require('../../../../orbit-core/locales/personal/common'),
]);
const {
  AGENT,
  SECTIONS,
  KINDS,
  AGENT_VIEW,
  MIDDLE_VIEW,
  PLUGIN_ID,
  RECORD_PLUGIN,
  SLOW_MS,
  VAULT_RULES_FILE,
  STORE_MARKER,
  HISTORY_DIR,
  MENU_SOURCES,
  SET_UP_KEY,
  AGENT_FOLD_KEY,
  AGENT_HEIGHT_KEY,
  SPLIT_OFF_KEY,
  UNIFIED_KEY,
} = require('./constants');
const { sanitizeSettings } = require('./settings');
const { T, setLanguage } = require('./strings');
const { hasConflict } = require('./rules');
const { propertyValue, tagKindOf } = require('./frontmatter');
const { Classifier } = require('./classifier');
const { HistoryModal, wrapMethod } = require('./modals');
const { SplitExplorerSettingTab } = require('./setting-tab');
const { reviewMethods } = require('./reviews');
const { historyStoreMethods } = require('./history-store');
const { vaultOpsMethods } = require('./vault-ops');
const { explorerTreeMethods } = require('./explorer-tree');
const { layoutMethods } = require('./layout');
const { removeClass } = require('./dom');

function makeDebounce(fn, wait, immediate) {
  if (typeof debounce === 'function') return debounce(fn, wait, immediate);
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; fn(...args); }, wait);
  };
  wrapped.cancel = () => { clearTimeout(timer); timer = null; };
  return wrapped;
}

const BasePlugin = Plugin ?? class {
  constructor(app, manifest) {
    this.app = app;
    this.manifest = manifest;
  }
  register() {}
  registerEvent() {}
  registerDomEvent() {}
  addCommand() {}
  addSettingTab() {}
  registerView() {}
  async loadData() { return {}; }
  async saveData() {}
};

class SplitExplorerPlugin extends BasePlugin {
  async onload() {
    registerCatalogs([require('../../../../orbit-core/locales/personal/common')]);
    configureI18n(() => {
      const lang = this.recordLanguage?.()
        ?? (this.settings?.language === 'auto' ? globalThis.moment?.locale?.() : this.settings?.language);
      return /^en/i.test(String(lang || '')) ? 'en' : 'zh-CN';
    });
    this.reloaded = Boolean(this.app.workspace?.layoutReady);
    this.settings = sanitizeSettings(await this.loadData());
    this.applyLanguage();
    this.savedSettings = sanitizeSettings(this.settings);
    this.settingsWrite = Promise.resolve(true);
    this.deviceId = this.loadDeviceId();
    this.classifier = new Classifier({
      readProperty: (file) => propertyValue(this.app.metadataCache.getFileCache(file)?.frontmatter, this.settings.property),
      isDisplayable: (file) => !this.hidesExtension(file)
        && (this.app.viewRegistry.isExtensionRegistered(file.extension) || Boolean(this.app.vault.getConfig('showUnsupportedFiles'))),
      hiddenDefault: (item) => this.hiddenDefaultSection(item.path),
      readTagKind: (file) => tagKindOf(this.app.metadataCache.getFileCache(file)?.frontmatter),
    });
    this.vaultText = await this.readVaultRules();
    this.persistedVaultText = this.vaultText;
    this.vaultConflict = hasConflict(this.vaultText);
    this.vaultWrite = Promise.resolve();
    this.reloadVaultRules = makeDebounce(() => this.loadVaultRules(), 100, true);
    this.classifier.setRules(this.allRules());
    this.agentViews = new WeakSet();
    this.middleViews = new WeakSet();
    this.splitActive = false;
    this.patched = false;
    this.writes = new Map();
    this.iconicWatches = new Map();
    this.unwrapIconic = null;
    this.dropContainers = new WeakSet();
    this.dragSection = null;
    this.ownMoves = new Set();
    this.dropping = false;
    this.moveQueue = Promise.resolve();
    this.targets = {};
    this.headerViews = new WeakSet();
    this.headerClick = null;
    this.created = new WeakMap();
    this.scopes = this.loadScopes();
    this.splitOff = this.app.loadLocalStorage?.(SPLIT_OFF_KEY) === '1';
    this.modes = { upper: {}, middle: {}, agent: {} };
    this.reviewNotes = new Map();
    this.reviewsCollected = false;
    this.reviewTimer = null;
    this.reviewVersion = 0;
    this.reviewLists = new Map();
    this.reveals = this.loadReveals();
    const folded = this.app.loadLocalStorage?.(AGENT_FOLD_KEY);
    this.agentFolded = folded === '1' || (folded == null && this.app.loadLocalStorage?.(AGENT_HEIGHT_KEY) == null);
    this.foldGuards = new Map();
    this.markedPaneGroups = new Set();
    this.foldedGroups = new Set();
    this.lastPane = 'upper';
    this.rows = new Map();
    this.modeButtons = new Map();
    this.unified = this.app.loadLocalStorage?.(UNIFIED_KEY) === '1';
    this.relisting = new Set();
    this.relistTimer = null;
    this.dirtyFolders = new Map();
    this.dirtyFrame = null;
    this.carried = [];
    this.carryTimer = null;
    this.paneCache = null;
    this.hover = null;
    this.diagnostics = this.app.orbitDiagnostics?.version >= 1 ? this.app.orbitDiagnostics : null;
    this.diagnostics?.attach?.(PLUGIN_ID);
    this.repairPanes = makeDebounce(() => this.ensurePanes(), 1000, true);

    this.api = Object.freeze({
      version: 3,
      sectionOf: (path) => this.apiSection(path),
      isRecord: (path) => {
        const state = this.apiKind(path);
        return state ? state.kind === 'record' : null;
      },
      kindOf: (path) => this.apiKind(path)?.kind ?? null,
      paneFolders: () => this.apiPaneFolders(),
    });

    this.historyCache = null;
    this.historyNames = null;
    this.historyTails = new Map();
    this.historyOwnWrites = new Map();
    this.historyOwnDirs = new Map();
    this.historyStore = await this.findStore();
    this.historyExists = await this.hasHistory();
    this.historyWrite = Promise.resolve();
    this.historyViews = new Set();
    this.sequence = 0;
    this.historyTime = 0;
    this.historyChanged = makeDebounce(() => {
      this.historyCache = null;
      this.historyExists = true;
      this.redrawHistory();
    }, 200, true);
    this.refreshStore = makeDebounce(() => { void this.updateStore(); }, 300, true);

    this.installHidden();

    this.registerView(AGENT_VIEW, (leaf) => this.createPaneView(leaf, 'agent'));
    this.registerView(MIDDLE_VIEW, (leaf) => this.createPaneView(leaf, 'middle'));
    this.settingTab = new SplitExplorerSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
    this.addCommand({ id: 'show-agent-section', name: T.showAgent, callback: () => this.showAgent() });
    for (const section of SECTIONS) {
      this.addCommand({
        id: `move-to-${section}`,
        name: T.moveActive[section],
        checkCallback: (checking) => {
          const file = this.app.workspace.getActiveFile();
          if (!this.splitActive || !file || this.classifier.sectionOf(file) === section) return false;
          if (!checking) this.moveItems([file], section);
          return true;
        },
      });
    }
    for (const kind of KINDS) {
      this.addCommand({
        id: kind === 'record' ? 'show-records' : 'show-audits',
        name: T.modeCommand[kind],
        checkCallback: (checking) => {
          if (!this.splitActive) return false;
          if (!checking) {
            const view = this.paneView(this.lastPane) ?? this.paneView('upper');
            if (view) this.setMode(view, kind, !this.modeOf(view)[kind]);
          }
          return true;
        },
      });
    }
    this.addCommand({
      id: 'show-review',
      name: T.reviewCommand,
      checkCallback: (checking) => {
        const view = this.paneView(this.lastPane === 'agent' ? 'upper' : this.lastPane) ?? this.paneView('upper');
        if (!view || !this.reviewable(view)) return false;
        if (!checking) this.setReview(view, !this.modeOf(view).review);
        return true;
      },
    });
    this.addCommand({
      id: 'toggle-unified-view',
      name: T.viewSwitchCommand,
      checkCallback: (checking) => {
        if (!this.canUnify()) return false;
        if (!checking) this.setUnified(!this.unified);
        return true;
      },
    });
    this.addCommand({
      id: 'move-to-folder',
      name: T.moveToCommand,
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return false;
        if (!checking) this.pickFolder([file]);
        return true;
      },
    });
    this.addCommand({ id: 'undo-last-change', name: T.undoLast, callback: () => this.undoLast() });
    this.addCommand({ id: 'show-history', name: T.showHistory, callback: () => new HistoryModal(this.app, this).open() });
    this.addCommand({ id: 'save-split', name: T.saveSplit, callback: () => this.promptSnapshot() });
    this.app.workspace.onLayoutReady(() => this.start());
  }

  onunload() {
    this.hiddenActive = false;
    this.unloading = true;
    const clear = typeof window !== 'undefined' && typeof window.clearTimeout === 'function' ? window.clearTimeout.bind(window) : clearTimeout;
    for (const timer of this.timers ?? []) clear(timer);
    clear(this.relistTimer);
    clear(this.reviewTimer);
    clear(this.carryTimer);
    clear(this.listsRepair);
    clear(this.dirtyTimer);
    this.carryTimer = null;
    this.listsRepair = null;
    if (this.dirtyFrame && typeof window !== 'undefined') window.cancelAnimationFrame?.(this.dirtyFrame);
    this.stopHover();
    this.topSwitch?.remove?.();
    if (typeof document !== 'undefined') removeClass(document.body, 'split-explorer-unified');
    for (const el of this.unifiedHidden ?? []) removeClass(el, 'split-explorer-unified-hidden');
    for (const el of this.markedPaneGroups ?? []) removeClass(el, 'split-explorer-pane-group');
    this.markedPaneGroups?.clear?.();
    for (const el of this.foldedGroups ?? []) {
      removeClass(el, 'split-explorer-pane-folded');
      el.style?.removeProperty?.('--split-explorer-folded-height');
      if (el.dataset) delete el.dataset.foldMeasured;
    }
    this.foldedGroups?.clear?.();
    this.diagnostics?.detach?.(PLUGIN_ID);
    this.settingTab?.cancelSaves();
    this.reloadVaultRules?.cancel?.();
    this.repairPanes?.cancel?.();
    this.historyChanged?.cancel?.();
    this.refreshStore?.cancel?.();
    for (const { observer } of this.iconicWatches?.values() ?? []) observer.disconnect();
    this.unwrapIconic?.();
    for (const { timer } of this.classifier?.pending?.values() ?? []) clear(timer);
    for (const view of this.explorerViews()) {
      this.undecorate(view);
      view.requestSort();
    }
    for (const leaf of this.paneLeaves()) {
      const el = leaf.parent?.containerEl;
      removeClass(el, 'split-explorer-pane-group', 'split-explorer-pane-folded');
      el?.style?.removeProperty?.('--split-explorer-folded-height');
      if (el?.dataset) delete el.dataset.foldMeasured;
    }
    for (const [group, uninstall] of this.foldGuards ?? []) this.unguardFold(group, uninstall);
    this.forgetHidden();
  }

  async start() {
    this.watchVaultEvents();
    this.registerEvents();
    if (this.isPanes()) {
      if (!this.splitOff) {
        if (this.reloaded) {
          await this.waitForPanes();
          this.later(() => this.updateSplit(), 2000);
        }
        await this.ensurePanes();
      }
    } else if (!this.app.loadLocalStorage?.(SET_UP_KEY)) {
      this.app.saveLocalStorage?.(SET_UP_KEY, '1');
      if (this.agentLeaves().length === 0) await this.showAgentSection(false);
    }
    const view = this.explorerViews()[0];
    if (view) this.patchExplorer(Object.getPrototypeOf(view));
    this.patchRevealCommand();
    this.watchCreation();
    this.updateSplit(true);
    if (this.vaultConflict && typeof Notice === 'function') new Notice(T.conflictNotice, 10e3);
    this.syncHidden();
    this.tidying = this.tidyHistory();
    void this.moveHistory();
    this.loadReviews();
    for (const delay of [1000, 4000, 12000]) this.later(() => this.watchIconicAll(), delay);
    const plugins = this.app.plugins;
    if (typeof plugins?.enablePlugin === 'function') {
      const plugin = this;
      this.register(wrapMethod(plugins, 'enablePlugin', (original) => async function (...args) {
        const result = await original.apply(this, args);
        plugin.later(() => plugin.watchIconicAll(), 500);
        return result;
      }));
    }
  }

  later(callback, delay) {
    this.timers = this.timers ?? new Set();
    const timer = window.setTimeout(() => {
      this.timers.delete(timer);
      if (!this.unloading) callback();
    }, delay);
    this.timers.add(timer);
    return timer;
  }

  report(level, event, ms, data) {
    try {
      this.diagnostics?.push?.({
        plugin: PLUGIN_ID,
        build: this.manifest?.version,
        level,
        event,
        ...(Number.isFinite(ms) ? { ms } : {}),
        ...(data === undefined ? {} : { data }),
      });
    } catch {
      // Diagnostics never break the explorer.
    }
  }

  timed(event, task, data) {
    const start = performance.now();
    const done = () => {
      const ms = performance.now() - start;
      if (ms >= SLOW_MS) this.report('perf', event, ms, typeof data === 'function' ? data() : data);
    };
    let result;
    try {
      result = task();
    } catch (error) {
      done();
      throw error;
    }
    if (result && typeof result.then === 'function') return result.finally(done);
    done();
    return result;
  }

  registerEvents() {
    const { vault, metadataCache, workspace } = this.app;
    this.registerEvent(vault.on('create', (file) => this.onVaultChange(file, 'create')));
    this.registerEvent(vault.on('delete', (file) => this.onVaultChange(file, 'delete')));
    this.registerEvent(vault.on('rename', (file, oldPath) => this.onRename(file, oldPath)));
    this.registerEvent(vault.on('raw', (path) => {
      if (path === VAULT_RULES_FILE) this.reloadVaultRules();
      else if (path === STORE_MARKER) this.refreshStore();
      else if (path === HISTORY_DIR || path.startsWith(`${HISTORY_DIR}/`) || this.isHistoryPath(path)) void this.onHistoryRaw(path);
    }));
    this.registerEvent(metadataCache.on('changed', (file) => this.onMetadataChanged(file)));
    this.registerEvent(metadataCache.on('resolved', () => this.flushRelist()));
    const marker = (file, oldPath) => { if (file?.path === STORE_MARKER || oldPath === STORE_MARKER) this.refreshStore(); };
    for (const name of ['create', 'modify', 'delete']) this.registerEvent(vault.on(name, (file) => marker(file)));
    this.registerEvent(vault.on('rename', marker));
    this.registerEvent(vault.on('config-changed', (key) => {
      if (key === 'showUnsupportedFiles') this.refresh();
    }));
    this.registerEvent(this.app.viewRegistry.on('extensions-updated', () => this.refresh()));
    this.registerEvent(workspace.on('layout-change', () => this.updateSplit()));
    this.registerEvent(workspace.on('active-leaf-change', (leaf) => {
      if (leaf?.view && this.explorerViews().includes(leaf.view)) this.lastPane = this.paneOf(leaf.view);
    }));
    this.registerEvent(workspace.on('file-open', (file) => {
      this.markReviewActive(file);
      if (!this.splitActive) return;
      for (const view of this.explorerViews()) if (this.earlyViews?.has(view)) view.onFileOpen(file);
    }));
    this.registerEvent(workspace.on('file-menu', (menu, file, source) => {
      if (MENU_SOURCES.has(source)) this.addMenuItems(menu, [file], source);
    }));
    this.registerEvent(workspace.on('files-menu', (menu, files, source) => {
      if (MENU_SOURCES.has(source)) this.addMenuItems(menu, files);
    }));
    if (typeof document !== 'undefined') this.registerDomEvent(document, 'dragend', () => this.endDrag(), true);
    const language = () => {
      if (this.applyLanguage()) {
        this.refresh();
        for (const leaf of this.paneLeaves()) leaf.updateHeader?.();
        this.paintTopSwitch();
      }
      this.redrawSettings();
    };
    this.registerEvent(workspace.on('orbit-language:changed', language));
    this.registerEvent(workspace.on('orbit-personal:loaded', () => {
      language();
      this.reviewsChanged();
    }));
  }

  /* ----- Orbit Personal integration ----- */

  recordService() {
    try {
      const api = this.app.plugins?.plugins?.[RECORD_PLUGIN]?.api;
      return api && typeof api === 'object' ? api : null;
    } catch {
      return null;
    }
  }

  recordLanguage() {
    try {
      const capLang = getCapability(this.app, 'store')?.preferences?.()?.language;
      if (typeof capLang === 'string' && capLang) return /^zh/i.test(capLang) ? 'zh' : 'en';
      const language = this.app.plugins?.plugins?.[RECORD_PLUGIN]?.settings?.language
        ?? this.recordService()?.preferences?.()?.language;
      return typeof language === 'string' && language ? (/^zh/i.test(language) ? 'zh' : 'en') : null;
    } catch {
      return null;
    }
  }

  applyLanguage() {
    return setLanguage(this.recordLanguage() ?? (this.settings.language === 'auto' ? moment?.locale?.() : this.settings.language));
  }
}

Object.assign(
  SplitExplorerPlugin.prototype,
  reviewMethods,
  historyStoreMethods,
  vaultOpsMethods,
  explorerTreeMethods,
  layoutMethods
);

module.exports = SplitExplorerPlugin;
