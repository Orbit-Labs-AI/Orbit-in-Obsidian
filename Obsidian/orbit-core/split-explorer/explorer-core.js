'use strict';

const {
  Menu,
  Notice,
  Plugin,
  TFile,
  TFolder,
  debounce,
  moment,
  normalizePath,
  setIcon,
  setTooltip,
} = require('obsidian');
const {
  AGENT,
  AGENT_FOLD_KEY,
  AGENT_HEIGHT_KEY,
  AGENT_VIEW,
  BIT,
  BULK_CONCURRENCY,
  CORE_MENU_SOURCES,
  CORE_VIEW,
  DEVICE_KEY,
  FOLDED_ROW_HEIGHT,
  GIT_ATTRIBUTES,
  GIT_PLUGIN,
  HISTORY_DIR,
  HISTORY_KEEP_MONTHS,
  HISTORY_VERSION,
  HOVER_OPEN_MS,
  HUMAN,
  ICONS,
  KINDS,
  KIND_ICONS,
  LEGACY_RECORDS_KEY,
  MIDDLE_VIEW,
  PENDING_TIMEOUT,
  PLUGIN_ID,
  RELIST_MS,
  REVEALS_KEY,
  SCOPE_KEY,
  SECTIONS,
  SET_UP_KEY,
  SORT_ORDERS,
  SPLIT_OFF_KEY,
  UNDOABLE,
  UNIFIED_KEY,
  UNION_LINE,
  VAULT_EVENTS,
  VAULT_RULES_FILE,
  YIELD_MS,
  cancelTimeout,
  createDetachedDiv,
  runBounded,
  scheduleTimeout,
} = require('./constants');
const {
  CORE_DEFAULTS,
  cleanLines,
  errorInfo,
  isHiddenPath,
  localDate,
  sameLines,
  sameValue,
  sanitizeCoreSettings,
} = require('./settings-core');
const { getT, setLanguage } = require('./strings-core');
const {
  hasConflict,
  isLiteralLineFor,
  joinText,
  kindRulesFor,
  linesForMove,
  mergeRuleText,
  newestFirst,
  parseRules,
  parseSwitcher,
  renameInRuleText,
  renameInRules,
  ruleKind,
  ruleLinesOf,
  ruleSection,
  shareLines,
  sourcedLines,
  splitText,
  vaultRulesForMove,
  withoutConflict,
} = require('./rules');
const {
  hiddenVisibility,
  linesForShow,
  parentOf,
  parseShowList,
} = require('./hidden');
const {
  inside,
  movesOf,
  outermostItems,
  planDrop,
  relinkMoved,
  traceOps,
} = require('./disk-move');
const {
  actionableEntry,
  compatibleProperty,
  describeEntry,
  entriesNewerThan,
  formatList,
  formatTime,
  historyFile,
  historyFileInfo,
  insertSortedEntry,
  keptSince,
  namedPaths,
  namesPath,
  parseHistory,
  parentIdsOf,
  planRevert,
  planSnapshot,
  renamedPath,
  sortEntries,
  shouldSuppressPulledRename,
  undoneIds,
} = require('./history');
const {
  CORE_PROPERTY_ORDER,
  Classifier,
  describe,
  describeFast,
  isNote,
  isRoot,
  kindOf,
  placeProperty,
  propertyEntry,
  propertyValue,
  setKindTag,
  tagKindOf,
  typeOf,
  toSection,
} = require('./classifier');
const {
  adapterSupported,
  attachIconicPlugin,
  expandAllNonBlocking,
  folderPicker,
  installHiddenAdapter,
  moveVaultItem,
  nudgeGitPlugin,
  observeIconicView,
  paintIconicView,
  patchCoreRevealCommand,
  patchExplorerPrototype,
  reconcileHiddenOnAdapter,
  removeEmptyFolderOnDisk,
  restoreHiddenOnUnload,
  watchFileManagerCreation,
  watchPluginEnable,
  watchTreeSearch,
  wrapMethod,
} = require('./obsidian-hooks');
const { ConfirmModal, HistoryModal, SnapshotModal, UnavailableView } = require('./modals');
const { SplitExplorerSettingTab } = require('./settings-tab');
const { ensureKitStyles } = require('../ui/kit-styles');

const SLOW_TASK_REPORT_MS = 100;
const PULL_ECHO_DRAIN_MS = 2000;
const PULL_IN_FLIGHT_MAX_MS = 60e3;
const SET_UP_PENDING = 'pending';
const HISTORY_PRUNED_KEY = 'split-explorer-history-pruned';
const OWN_HISTORY_WRITE_MS = 1500;

class StalePreviewError extends Error {
  constructor(path) {
    super(`The section property of ${path} changed after the preview.`);
    this.name = 'StalePreviewError';
  }
}

function refusalKind(refusal) {
  if (typeof refusal === 'string') return refusal;
  return refusal?.kind ?? null;
}

function pulledPaths(list) {
  if (!Array.isArray(list)) return null;
  const paths = new Set();
  for (const entry of list) if (typeof entry === 'string' && entry) paths.add(entry.toLowerCase());
  return paths;
}

function pullAppliesRename(pull, oldPath, newPath) {
  if (!pull.deleted || !pull.added || typeof oldPath !== 'string' || typeof newPath !== 'string') return false;
  const from = oldPath.toLowerCase();
  const to = newPath.toLowerCase();
  if (pull.deleted.has(from)) return pull.added.has(to);
  const inside = `${from}/`;
  let moved = 0;
  for (const path of pull.deleted) {
    if (!path.startsWith(inside)) continue;
    if (!pull.added.has(`${to}/${path.slice(inside.length)}`)) return false;
    moved += 1;
  }
  return moved > 0;
}

const textEncoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;

function utf8Length(text) {
  return textEncoder ? textEncoder.encode(text).length : String(text).length;
}

function targetElement(target) {
  if (!target) return null;
  if (typeof target.closest === 'function') return target;
  if (typeof target.parentElement?.closest === 'function') return target.parentElement;
  if (typeof Element !== 'undefined') {
    if (target instanceof Element) return target;
    return target.parentElement instanceof Element ? target.parentElement : null;
  }
  return null;
}

class SplitExplorerCorePlugin extends Plugin {
  constructor(app, manifest) {
    super(app, manifest);
    this.suite = null;
    this.settings = this.sanitize(undefined);
    this.savedSettings = this.sanitize(undefined);
    this.settingsWrite = Promise.resolve(true);
    this.vaultText = null;
    this.persistedVaultText = null;
    this.vaultWrite = Promise.resolve(true);
    this.writes = new Map();
    this.ownMoves = new Set();
    this.moveQueue = Promise.resolve();
    this.historyCache = null;
    this.historyNames = null;
    this.historyTails = new Map();
    this.ownHistoryWrites = new Map();
    this.historyStore = null;
    this.historyExists = null;
    this.historyLoading = null;
    this.historyGeneration = 0;
    this.historyBasisFresh = false;
    this.historyWrite = Promise.resolve();
    this.historyViews = new Set();
    this.historyClock = 0;
    this.historyHeads = [];
    this.sequence = 0;
    this.historyTime = 0;
    this.markedPaneGroups = new Set();
    this.foldedPaneGroups = new Set();
    this.sortVersion = 0;
    this._hiddenExtList = null;
    this._hiddenExtSet = null;
    this.agentViews = new WeakSet();
    this.middleViews = new WeakSet();
    this.viewHooks = new Map();
    this.created = new WeakMap();
    this.modes = { upper: {}, middle: {}, agent: {} };
    this.targets = {};
    this.scopes = {};
    this.reveals = new Set();
    this.rows = new Map();
    this.modeButtons = new Map();
    this.rowObservers = new Map();
    this.contextView = null;
    this.contextTimer = null;
    this.iconicWatches = new Map();
    this.switcherMeasures = new Map();
    this.splitSignature = null;
    this.middleOpen = true;
    this.pulls = [];
    this.localizedCommands = [];
    this.dirtyFolders = new Map();
    this.relisting = new Set();
    this.carried = [];
    this.lastPane = 'upper';
    this.historyChanged = () => {};
    this.notifyGit = () => {};
  }

  defaults() {
    return CORE_DEFAULTS;
  }

  sanitize(saved) {
    return sanitizeCoreSettings(saved);
  }

  async onload() {
    this.lifetime = new AbortController();
    this.register(() => this.lifetime.abort());
    this.firstRun = this.isNewDevice();
    this.deviceId = this.loadDeviceId();
    this.forgetLegacyRecords();
    this.scopes = this.loadScopes();
    this.splitOff = this.app.loadLocalStorage(SPLIT_OFF_KEY) === '1';
    this.reveals = this.loadReveals();
    this.agentFolded = this.loadAgentFolded();
    this.unified = this.app.loadLocalStorage(UNIFIED_KEY) === '1';
    this.splitActive = false;
    this.patched = false;
    this.dragSection = null;
    this.dropping = false;
    this.headerClick = null;
    this.relistTimer = null;
    this.paneCache = null;
    this.hover = null;
    this.classifier = this.createClassifier();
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
    this.historyChanged = debounce(() => this.forgetHistory(), 200, true);
    this.notifyGit = debounce(() => this.nudgeGit(), 1000, true);
    this.gitTimerAway = false;
    this.reloadVaultRules = debounce(() => this.loadVaultRules(), 100, true);
    this.applyLanguage();
    this.registerView(AGENT_VIEW, (leaf) => this.createPaneView(leaf, AGENT));
    this.registerView(MIDDLE_VIEW, (leaf) => this.createPaneView(leaf, 'middle'));
    this.registerCommands();
    const [saved, vaultText, store] = await Promise.all([this.loadData(), this.readVaultRules(), this.findStore()]);
    if (this.unloading || this.lifetime.signal.aborted) return;
    this.applyLoaded(saved, vaultText, store);
    this.settingTab = new SplitExplorerSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
    this.startup().schedule(({ signal }) => this.start({ signal }), {
      priority: 'visible',
      label: 'split-explorer:start',
      signal: this.lifetime.signal,
    });
  }

  createClassifier() {
    return new Classifier({
      readProperty: (file) => propertyValue(this.app.metadataCache.getFileCache(file)?.frontmatter, this.settings.property),
      isDisplayable: (file) => !this.hidesExtension(file)
        && (this.app.viewRegistry.isExtensionRegistered(file.extension) || Boolean(this.app.vault.getConfig('showUnsupportedFiles'))),
      hiddenDefault: (item) => this.hiddenDefaultSection(item.path),
      readTagKind: (file) => tagKindOf(this.app.metadataCache.getFileCache(file)?.frontmatter),
      readType: (file) => typeOf(this.app.metadataCache.getFileCache(file)?.frontmatter),
      isStoreRoot: (path) => {
        if (this.suite?.isStoreRoot) return Boolean(this.suite.isStoreRoot(path));
        const hs = this.historyStore;
        return Boolean(hs) && path.length === hs.length && String(path).toLowerCase() === String(hs).toLowerCase();
      },
    });
  }

  applyLoaded(saved, vaultText, store) {
    this.setUpAwaitsTeamSettings = Boolean(this.firstRun) && (saved === null || saved === undefined);
    this.settings = this.sanitize(saved);
    this.savedSettings = this.sanitize(this.settings);
    this.settingsWrite = Promise.resolve(true);
    this.applyLanguage();
    this.vaultText = vaultText;
    this.persistedVaultText = vaultText;
    this.vaultConflict = hasConflict(vaultText);
    this.vaultWrite = Promise.resolve(true);
    this.historyStore = store;
    this.classifier.setRules(this.allRules());
    this.suite?.onLoad?.();
    this.installHidden();
  }

  startup() {
    const { startupScheduler } = require('../runtime/startup');
    return startupScheduler(this.app);
  }

  frameOf(target) {
    const { windowOf } = require('../runtime/visibility');
    return windowOf(target);
  }

  isNewDevice() {
    const setUp = this.app.loadLocalStorage(SET_UP_KEY);
    const fresh = setUp === SET_UP_PENDING || (setUp == null && this.app.loadLocalStorage(DEVICE_KEY) == null);
    if (fresh && setUp !== SET_UP_PENDING) this.app.saveLocalStorage(SET_UP_KEY, SET_UP_PENDING);
    return fresh;
  }

  forgetLegacyRecords() {
    if (this.app.loadLocalStorage(LEGACY_RECORDS_KEY) != null) this.app.saveLocalStorage(LEGACY_RECORDS_KEY, null);
  }

  loadAgentFolded() {
    const folded = this.app.loadLocalStorage(AGENT_FOLD_KEY);
    return folded === '1' || (folded == null && this.app.loadLocalStorage(AGENT_HEIGHT_KEY) == null);
  }

  addLocalizedCommand({ name, ...command }) {
    const label = name();
    const added = this.addCommand({ ...command, name: label });
    if (added && typeof added === 'object' && typeof added.name === 'string' && added.name.endsWith(label)) {
      this.localizedCommands.push({ command: added, prefix: added.name.slice(0, added.name.length - label.length), name });
    }
    return added;
  }

  relabelCommands() {
    for (const { command, prefix, name } of this.localizedCommands) command.name = `${prefix}${name()}`;
  }

  registerCommands() {
    this.addLocalizedCommand({ id: 'show-agent-section', name: () => getT().showAgent, callback: () => this.showAgent() });
    for (const section of SECTIONS) {
      this.addLocalizedCommand({
        id: `move-to-${section}`,
        name: () => getT().moveActive[section],
        checkCallback: (checking) => {
          const file = this.app.workspace.getActiveFile();
          if (!this.splitActive || !file || this.classifier.sectionOf(file) === section) return false;
          if (!checking) this.moveItems([file], section);
          return true;
        },
      });
    }
    for (const kind of KINDS) {
      this.addLocalizedCommand({
        id: kind === 'record' ? 'show-records' : 'show-audits',
        name: () => getT().modeCommand[kind],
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
    this.suite?.registerCommands?.();
    this.addLocalizedCommand({
      id: 'toggle-unified-view',
      name: () => getT().viewSwitchCommand,
      checkCallback: (checking) => {
        if (!this.canUnify()) return false;
        if (!checking) this.setUnified(!this.unified);
        return true;
      },
    });
    this.addLocalizedCommand({
      id: 'move-to-folder',
      name: () => getT().moveToCommand,
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return false;
        if (!checking) this.pickFolder([file]);
        return true;
      },
    });
    this.addLocalizedCommand({ id: 'undo-last-change', name: () => getT().undoLast, callback: () => this.undoLast() });
    this.addLocalizedCommand({ id: 'show-history', name: () => getT().showHistory, callback: () => new HistoryModal(this.app, this).open() });
    this.addLocalizedCommand({ id: 'save-split', name: () => getT().saveSplit, callback: () => this.promptSnapshot() });
  }

  onunload() {
    this.hiddenActive = false;
    this.unloading = true;
    for (const timer of this.timers ?? []) window.clearTimeout(timer);
    window.clearTimeout(this.relistTimer);
    window.clearTimeout(this.carryTimer);
    window.clearTimeout(this.listsRepair);
    this.cancelDirtyFrame?.();
    this.cancelDirtyFrame = null;
    for (const cancel of this.switcherMeasures?.values() ?? []) cancel();
    this.switcherMeasures?.clear();
    this.stopHover();
    cancelTimeout(this.contextTimer);
    this.contextTimer = null;
    this.contextView = null;
    for (const observer of this.rowObservers?.values() ?? []) observer.disconnect();
    this.rowObservers?.clear();
    this.topSwitch?.remove();
    document?.body?.removeClass?.('split-explorer-unified');
    for (const el of this.unifiedHidden ?? []) el.removeClass?.('split-explorer-unified-hidden');
    for (const el of this.unifiedAbove ?? []) el.removeClass?.('split-explorer-unified-above');
    this.unifiedHidden?.clear();
    this.unifiedAbove?.clear();
    this.suite?.onUnload?.();
    this.settingTab?.cancelSaves();
    this.reloadVaultRules?.cancel?.();
    this.historyChanged?.cancel?.();
    this.notifyGit?.cancel?.();
    for (const { observer, repaint } of this.iconicWatches.values()) {
      observer.disconnect();
      repaint.cancel?.();
    }
    this.iconicState?.unwrap?.();
    for (const { timer } of this.classifier?.pending?.values() ?? []) clearTimeout(timer);
    for (const view of this.explorerViews()) {
      this.undecorate(view);
      view.requestSort();
    }
    this.releaseViews();
    for (const el of this.markedPaneGroups) el.removeClass?.('split-explorer-pane-group');
    this.markedPaneGroups.clear();
    for (const el of this.foldedPaneGroups) {
      el.removeClass?.('split-explorer-pane-folded');
      el.style?.removeProperty?.('--split-explorer-folded-height');
      if (el.dataset) delete el.dataset.foldMeasured;
    }
    this.foldedPaneGroups.clear();
    this.forgetHidden();
  }

  start({ signal } = {}) {
    if (this.unloading || signal?.aborted) return;
    this.startPhase('patch', () => {
      const view = this.explorerViews()[0];
      if (view) this.patchExplorer(Object.getPrototypeOf(view));
    });
    this.startPhase('styles', () => ensureKitStyles(this.app.workspace?.containerEl ?? globalThis.document, 'explorer'));
    this.startPhase('events', () => {
      this.watchVaultEvents();
      this.registerEvents();
    });
    this.startPhase('reveal', () => this.register(patchCoreRevealCommand(this)));
    this.startPhase('creation', () => watchFileManagerCreation(this));
    this.startPhase('split', () => this.updateSplit(true));
    this.startPhase('folders', () => this.suite?.expandOwnFolders?.());
    if (this.vaultConflict) new Notice(getT().conflictNotice, 10e3);
    this.scheduleIdleWork();
    this.startPhase('suite', () => this.suite?.onStart?.());
    this.register(watchPluginEnable(this.app, () => {
      this.later(() => {
        this.watchIconicAll();
        this.suite?.onPluginEnabled?.();
      }, 500);
    }));
  }

  startPhase(name, run) {
    const fail = (error) => {
      console.error("Orbit Split View: could not start", name, error);
      this.report('error', `start.${name}`, undefined, { error: errorInfo(error) });
    };
    try {
      const result = run();
      if (result && typeof result.then === 'function') result.then(undefined, fail);
    } catch (error) {
      fail(error);
    }
  }

  scheduleIdleWork() {
    const startup = this.startup();
    const idle = (label) => ({ priority: 'idle', label: `split-explorer:${label}`, signal: this.lifetime?.signal });
    this.tidying = startup.schedule(() => this.tidyHistory(), idle('history')).catch(() => {});
    startup.schedule(() => this.setUpDevice(), idle('set-up'));
    startup.schedule(() => this.syncHidden({ invalidate: false }), idle('hidden'));
    startup.schedule(() => this.watchIconicAll(), idle('iconic'));
  }

  async setUpDevice() {
    if (!this.firstRun || this.unloading) return;
    this.firstRun = false;
    if (this.isPanes()) {
      if (!this.splitOff && this.agentLeaves().length === 0) await this.ensurePanes();
    } else if (this.agentLeaves().length === 0) {
      await this.showAgentSection(false);
    }
    if (!this.unloading) this.app.saveLocalStorage(SET_UP_KEY, '1');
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

  notifyHistoryViews() {
    this.historyExists = true;
    for (const redraw of this.historyViews) redraw();
  }

  watchIconicAll() {
    for (const view of this.explorerViews()) {
      if (this.agentViews.has(view) || this.middleViews.has(view)) this.watchIconic(view);
    }
  }

  report(level, event, ms, data) {
    this.suite?.report?.(level, event, ms, data);
  }

  timed(event, task, data) {
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const done = () => {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const ms = now - start;
      if (ms >= SLOW_TASK_REPORT_MS) this.report('perf', event, ms, typeof data === 'function' ? data() : data);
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
    this.registerEvent(vault.on('modify', () => { this.sortVersion = (this.sortVersion ?? 0) + 1; }));
    this.registerEvent(vault.on('raw', (path) => {
      if (path === VAULT_RULES_FILE) this.reloadVaultRules();
      else if (path === HISTORY_DIR || path.startsWith(`${HISTORY_DIR}/`) || this.isHistoryPath(path)) {
        void this.onHistoryRaw(path);
      } else {
        this.suite?.onRawPath?.(path);
      }
    }));
    this.registerEvent(metadataCache.on('changed', (file) => this.onMetadataChanged(file)));
    this.registerEvent(metadataCache.on('resolved', () => this.flushRelist()));
    this.registerEvent(vault.on('config-changed', (key) => {
      if (key === 'showUnsupportedFiles') this.refresh();
    }));
    this.registerEvent(this.app.viewRegistry.on('extensions-updated', () => this.refresh()));
    this.registerEvent(workspace.on('layout-change', () => this.updateSplit()));
    this.registerEvent(workspace.on('active-leaf-change', (leaf) => {
      if (leaf?.view && this.explorerViews().includes(leaf.view)) this.lastPane = this.paneOf(leaf.view);
    }));
    this.registerEvent(workspace.on('window-close', () => this.settleGit()));
    this.registerEvent(workspace.on('file-open', (file) => {
      this.suite?.onFileOpen?.(file);
      if (!this.splitActive) return;
      for (const view of this.explorerViews()) if (this.earlyViews?.has(view)) view.onFileOpen(file);
    }));
    this.registerEvent(workspace.on('file-menu', (menu, file, source, leaf) => {
      if (this.menuSources().has(source)) this.addMenuItems(menu, [file], source, leaf);
    }));
    this.registerEvent(workspace.on('files-menu', (menu, files, source, leaf) => {
      if (this.menuSources().has(source)) this.addMenuItems(menu, files, source, leaf);
    }));
    if (typeof document !== 'undefined') this.registerDomEvent(document, 'dragend', () => this.endDrag(), true);
    this.watchSyncPulls();
    this.suite?.attachEvents?.();
  }

  watchSyncPulls() {
    const { workspace } = this.app;
    if (typeof workspace?.on !== 'function') return;
    this.registerEvent(workspace.on('orbit-sync:pulling', (detail) => this.notePull(detail, false)));
    this.registerEvent(workspace.on('orbit-sync:pulled', (detail) => this.notePull(detail, true)));
  }

  notePull(detail, landed) {
    const now = Date.now();
    const target = (landed ? detail?.target ?? detail?.after : detail?.target) ?? null;
    const before = typeof detail?.before === 'string' && detail.before ? detail.before : null;
    const opens = (each) => (before && each.before ? each.before === before : !each.target || !target || each.target === target);
    let pull = landed ? this.pulls.find((each) => !each.landedAt && opens(each)) : null;
    if (!landed) this.pulls = this.pulls.filter((each) => each.landedAt);
    if (!pull) {
      pull = { target, before, startedAt: now, landedAt: null, deleted: null, added: null };
      this.pulls.push(pull);
    }
    pull.deleted = pulledPaths(detail?.deleted) ?? pull.deleted;
    pull.added = pulledPaths(detail?.added) ?? pull.added;
    if (landed) pull.landedAt = now;
    this.prunePulls(now);
  }

  prunePulls(now) {
    this.pulls = this.pulls.filter((pull) => (pull.landedAt
      ? now - pull.landedAt <= PULL_ECHO_DRAIN_MS
      : now - pull.startedAt <= PULL_IN_FLIGHT_MAX_MS));
  }

  isPullEcho(oldPath, newPath) {
    if (!this.pulls.length) return false;
    this.prunePulls(Date.now());
    return this.pulls.some((pull) => pullAppliesRename(pull, oldPath, newPath));
  }

  menuSources() {
    return this.suite?.menuSources?.() ?? new Set(CORE_MENU_SOURCES);
  }

  createPaneView(leaf, pane) {
    const type = pane === AGENT ? AGENT_VIEW : MIDDLE_VIEW;
    const create = this.app.viewRegistry.getViewCreatorByType(CORE_VIEW);
    if (!create) return new UnavailableView(leaf, type);
    const view = create(leaf);
    view.getViewType = () => type;
    view.getDisplayText = () => (pane === AGENT ? getT().section[AGENT] : getT().paneMiddle);
    view.icon = pane === AGENT ? ICONS[AGENT] : 'folders';
    const getState = view.getState;
    view.getState = function (...args) {
      return { ...getState?.apply(this, args), splitPane: pane };
    };
    if (view.tree) view.tree.id = type;
    (pane === AGENT ? this.agentViews : this.middleViews).add(view);
    this.patchExplorer(Object.getPrototypeOf(view));
    return view;
  }

  agentLeaves() {
    return this.app.workspace.getLeavesOfType(AGENT_VIEW);
  }

  middleLeaves() {
    return this.app.workspace.getLeavesOfType(MIDDLE_VIEW);
  }

  paneLeaves() {
    return [...this.middleLeaves(), ...this.agentLeaves()];
  }

  explorerViews() {
    const { workspace } = this.app;
    return [...workspace.getLeavesOfType(CORE_VIEW), ...this.middleLeaves(), ...this.agentLeaves()]
      .map((leaf) => leaf.view)
      .filter((view) => typeof view?.getSortedFolderItems === 'function' && typeof view.requestSort === 'function');
  }

  paneOf(view) {
    if (this.agentViews.has(view)) return AGENT;
    return this.middleViews.has(view) ? 'middle' : 'upper';
  }

  paneView(pane) {
    return this.explorerViews().find((view) => this.paneOf(view) === pane) ?? null;
  }

  viewSection(view) {
    if (this.agentViews.has(view)) return AGENT;
    if (!this.splitActive) return null;
    if (this.middleViews.has(view)) return this.isPanes() ? HUMAN : null;
    return this.isUnified() ? null : HUMAN;
  }

  isPanes() {
    return this.settings.layout === 'panes';
  }

  canUnify() {
    return this.isPanes() && !this.splitOff;
  }

  isUnified() {
    return Boolean(this.unified) && this.canUnify();
  }

  setUnified(on) {
    const next = Boolean(on);
    if (next === Boolean(this.unified)) return;
    this.unified = next;
    this.app.saveLocalStorage(UNIFIED_KEY, next ? '1' : null);
    this.timed('view.switch', () => {
      this.wasUnified = this.isUnified();
      this.applyUnified();
      this.refresh();
    }, { unified: next });
  }

  applyUnified() {
    const on = this.isUnified();
    document?.body?.toggleClass?.('split-explorer-unified', on);
    const leaves = this.paneLeaves();
    const groups = new Set(leaves.map((leaf) => leaf.parent).filter(Boolean));
    this.unifiedHidden = this.unifiedHidden ?? new Set();
    this.unifiedAbove = this.unifiedAbove ?? new Set();
    const keepHidden = new Set();
    const keepAbove = new Set();
    for (const group of groups) {
      const hide = on && (group.children ?? []).every((child) => leaves.includes(child));
      const el = group.containerEl;
      if (hide && el) {
        keepHidden.add(el);
        this.unifiedHidden.add(el);
        el.addClass?.('split-explorer-unified-hidden');
        const siblings = group.parent?.children;
        const idx = Array.isArray(siblings) ? siblings.indexOf(group) : -1;
        const prevEl = idx > 0 ? siblings[idx - 1]?.containerEl : el.previousElementSibling;
        if (prevEl) {
          keepAbove.add(prevEl);
          this.unifiedAbove.add(prevEl);
          prevEl.addClass?.('split-explorer-unified-above');
        }
      }
    }
    for (const el of this.unifiedHidden) {
      if (keepHidden.has(el)) continue;
      el.removeClass?.('split-explorer-unified-hidden');
      this.unifiedHidden.delete(el);
    }
    for (const el of this.unifiedAbove) {
      if (keepAbove.has(el)) continue;
      el.removeClass?.('split-explorer-unified-above');
      this.unifiedAbove.delete(el);
    }
    this.paintTopSwitch();
  }

  topTabGroup() {
    const { workspace } = this.app;
    const left = workspace.leftSplit;
    if (!left) return null;
    const files = workspace.getLeavesOfType(CORE_VIEW).find((leaf) => leaf.getRoot?.() === left);
    if (files?.parent?.tabHeaderContainerEl) return files.parent;
    const first = (node) => (node?.tabHeaderContainerEl ? node : (node?.children ?? []).map(first).find(Boolean) ?? null);
    return first(left);
  }

  paintTopSwitch() {
    const t = getT();
    const group = this.unloading || !this.canUnify() ? null : this.topTabGroup();
    const container = group?.tabHeaderContainerEl ?? null;
    let el = this.topSwitch;
    if (el && (!container || el.parentElement !== container)) el.remove();
    if (!container) return;
    if (!el) {
      el = createDetachedDiv({ cls: 'workspace-tab-header tappable split-explorer-view-switch', attr: { role: 'button', tabindex: '0' } }, container);
      if (!el) return;
      this.topSwitch = el;
      el.createDiv({ cls: 'workspace-tab-header-inner' }).createDiv({ cls: 'workspace-tab-header-inner-icon' });
      const toggle = (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.setUnified(!this.unified);
      };
      el.addEventListener('click', toggle);
      el.addEventListener('mousedown', (event) => event.stopPropagation());
      el.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') toggle(event);
      });
    }
    const inner = group.tabsInnerEl ?? container.querySelector(':scope > .workspace-tab-header-container-inner');
    const after = inner?.parentElement === container ? inner : null;
    if (el.parentElement !== container || (after && el.previousElementSibling !== after)) {
      container.insertBefore(el, after ? after.nextSibling : container.firstChild);
    }
    const unified = this.isUnified();
    const tip = unified ? t.viewSwitch.split : t.viewSwitch.unified;
    if (el.dataset.tip !== tip) {
      el.dataset.tip = tip;
      el.setAttribute('aria-label', tip);
      setTooltip?.(el, tip, { placement: 'bottom' });
      const icon = el.querySelector('.workspace-tab-header-inner-icon');
      if (icon) {
        setIcon(icon, unified ? 'rows-3' : 'list-tree');
        if (!icon.querySelector('svg')) setIcon(icon, unified ? 'layout-list' : 'folder-tree');
      }
    }
    el.toggleClass('is-on', unified);
    el.setAttribute('aria-pressed', String(unified));
  }

  async showAgent() {
    if (!this.isPanes()) return this.showAgentSection(true);
    await this.setSplitOff(false);
    const leaf = this.agentLeaves()[0];
    if (leaf) await this.app.workspace.revealLeaf(leaf);
  }

  async setSplitOff(off) {
    this.splitOff = off;
    this.app.saveLocalStorage(SPLIT_OFF_KEY, off ? '1' : null);
    if (off) for (const leaf of this.paneLeaves()) leaf.detach();
    else await this.ensurePanes();
    this.updateSplit();
  }

  async applyLayout() {
    if (this.isPanes()) {
      if (!this.splitOff) await this.ensurePanes();
    } else {
      for (const leaf of this.middleLeaves()) leaf.detach();
      for (const leaf of this.paneLeaves()) leaf.parent?.containerEl?.removeClass?.('split-explorer-pane-group', 'split-explorer-pane-folded');
      if (!this.splitOff && this.agentLeaves().length === 0) await this.showAgentSection(false);
    }
    this.updateSplit(true);
  }

  ensurePanes() {
    if (!this.isPanes() || this.splitOff) return Promise.resolve();
    if (this.ensuring) return this.ensuring;
    const workspace = this.app?.workspace;
    const files = workspace?.getLeavesOfType?.(CORE_VIEW)[0];
    if (!files) return Promise.resolve();
    this.ensuring = this.openPanes(workspace, files)
      .catch((error) => {
        console.error('Orbit Split View: could not open the panes', error);
        this.report('error', 'panes.open', undefined, { error: errorInfo(error) });
      })
      .finally(() => {
        this.ensuring = null;
      })
      .then(() => this.updateSplit());
    return this.ensuring;
  }

  async openPanes(workspace, files) {
    const previous = workspace.getMostRecentLeaf();
    for (const leaves of [this.middleLeaves(), this.agentLeaves()]) for (const extra of leaves.slice(1)) extra.detach();
    const wantMiddle = this.wantsMiddlePane();
    let middle = this.middleLeaves()[0] ?? null;
    let agent = this.agentLeaves()[0] ?? null;
    let created = false;
    if (!wantMiddle && middle) {
      middle.detach();
      middle = null;
    }
    if (wantMiddle && !middle) {
      middle = workspace.createLeafBySplit(files, 'horizontal', false);
      await middle.setViewState({ type: MIDDLE_VIEW, active: false, state: { splitPane: 'middle' } });
      created = true;
    }
    if (!agent) {
      agent = workspace.createLeafBySplit(middle ?? files, 'horizontal', false);
      await agent.setViewState({ type: AGENT_VIEW, active: false, state: { splitPane: AGENT } });
      created = true;
    }
    for (const leaf of [middle, agent]) {
      if (!leaf) continue;
      if (created && typeof leaf.view?.sort === 'function') {
        leaf.view.sort();
        leaf.view.tree?.loadFolds?.();
      }
    }
    this.markPaneGroups();
    if (created && previous && workspace.getMostRecentLeaf() !== previous) workspace.setActiveLeaf(previous, { focus: false });
  }

  wantsMiddlePane() {
    return this.computePaneFolders(true).middle.length > 0;
  }

  markPaneGroups() {
    this.markedPaneGroups = this.markedPaneGroups ?? new Set();
    const panes = this.isPanes() && !this.splitOff;
    const active = new Set();
    for (const leaf of this.paneLeaves()) {
      const group = leaf.parent;
      const el = group?.containerEl;
      if (!el) continue;
      const solo = panes && (group.children?.length ?? 1) === 1;
      if (solo) {
        active.add(el);
        this.markedPaneGroups.add(el);
      }
      el.toggleClass?.('split-explorer-pane-group', solo);
    }
    for (const el of this.markedPaneGroups) {
      if (active.has(el)) continue;
      el.removeClass?.('split-explorer-pane-group');
      this.markedPaneGroups.delete(el);
    }
  }

  async showAgentSection(reveal) {
    const { workspace } = this.app;
    let leaf = this.agentLeaves()[0];
    if (!leaf) {
      const files = workspace.getLeavesOfType(CORE_VIEW)[0];
      const previous = workspace.getMostRecentLeaf();
      const above = this.settings.position === 'above';
      leaf = files ? workspace.createLeafBySplit(files, 'horizontal', above) : workspace.getLeftLeaf(true);
      await leaf.setViewState({ type: AGENT_VIEW, active: false });
      if (this.agentViews.has(leaf.view)) {
        leaf.view.sort();
        leaf.view.tree?.loadFolds?.();
      }
      if (previous && previous !== leaf) workspace.setActiveLeaf(previous, { focus: false });
    }
    if (reveal) await workspace.revealLeaf(leaf);
    this.updateSplit();
    return leaf;
  }

  hideAgentSection() {
    for (const leaf of this.agentLeaves()) leaf.detach();
    this.updateSplit();
  }

  async placeAgentSection() {
    const leaves = this.agentLeaves();
    if (leaves.length === 0 || this.isPanes()) return;
    for (const leaf of leaves) leaf.detach();
    await this.showAgentSection(false);
  }

  updateSplit(force = false) {
    const views = this.explorerViews();
    this.pruneViews(views);
    if (!this.isPanes() && this.middleLeaves().length) this.repairLists();
    const middleOpen = this.middleLeaves().length > 0;
    const active = this.agentLeaves().length > 0 && (!this.isPanes() || !this.splitOff);
    const unified = this.isUnified();
    const panesChanged = middleOpen !== this.middleOpen;
    const changed = force || panesChanged || active !== this.splitActive || unified !== this.wasUnified;
    const signature = this.layoutSignature(views, active, unified);
    if (!changed && signature === this.splitSignature) return;
    this.splitSignature = signature;
    this.splitActive = active;
    this.wasUnified = unified;
    this.middleOpen = middleOpen;
    this.markPaneGroups();
    this.applyUnified();
    if (changed) this.refresh();
    else for (const view of views) this.decorate(view);
    this.applyAgentFold();
    if (panesChanged && this.isPanes()) this.publishChange();
  }

  pruneViews(views) {
    const live = new Set(views);
    for (const [view, { observer, repaint }] of this.iconicWatches) {
      if (live.has(view)) continue;
      observer.disconnect();
      repaint.cancel?.();
      this.iconicWatches.delete(view);
    }
    for (const view of [...this.rowObservers.keys()]) if (!live.has(view)) this.unwatchRowResize(view);
    for (const [view, row] of [...this.rows.entries()]) {
      if (live.has(view)) continue;
      this.unwatchRowResize(view);
      row?.remove?.();
      this.rows.delete(view);
    }
    for (const view of [...this.modeButtons.keys()]) if (!live.has(view)) this.removeModeButtons(view);
    for (const view of [...this.viewHooks.keys()]) if (!live.has(view)) this.releaseView(view);
    this.suite?.pruneViews?.(views);
  }

  layoutSignature(views, active, unified) {
    const ids = this.layoutIds ?? (this.layoutIds = new WeakMap());
    const idOf = (object) => {
      if (!object || typeof object !== 'object') return 0;
      if (!ids.has(object)) ids.set(object, (this.nextLayoutId = (this.nextLayoutId ?? 0) + 1));
      return ids.get(object);
    };
    const place = (leaf) => `${idOf(leaf)}.${idOf(leaf?.view)}.${idOf(leaf?.parent)}.${leaf?.parent?.children?.length ?? 0}`;
    const top = this.topTabGroup();
    return [
      this.isPanes() ? 'panes' : 'lists',
      this.splitOff ? 1 : 0,
      this.agentFolded ? 1 : 0,
      active ? 1 : 0,
      unified ? 1 : 0,
      `${idOf(top)}.${top?.children?.length ?? 0}`,
      ...views.map((view) => `${idOf(view)}:${place(view.leaf)}`),
      ...this.paneLeaves().map(place),
    ].join('|');
  }

  repairLists() {
    if (this.listsRepair) return;
    this.listsRepair = window.setTimeout(() => {
      this.listsRepair = null;
      if (!this.isPanes()) for (const leaf of this.middleLeaves()) leaf.detach();
    }, 1000);
  }

  refresh() {
    this.classifier.invalidate();
    this.paneCache = null;
    const active = this.app.workspace.getActiveFile();
    for (const view of this.explorerViews()) {
      this.decorate(view);
      view.requestSort();
      view.onFileOpen(active);
    }
    this.paintTopSwitch();
  }

  watchVaultEvents() {
    const vault = this.app.vault;
    if (typeof vault?.trigger !== 'function' || this.vaultEventsWatched) return;
    this.vaultEventsWatched = true;
    const plugin = this;
    this.register(wrapMethod(vault, 'trigger', (original) => function (name, ...data) {
      if (!VAULT_EVENTS.has(name)) return original.call(this, name, ...data);
      const previous = plugin.vaultEvent;
      plugin.vaultEvent = { name, data };
      try {
        return original.call(this, name, ...data);
      } finally {
        plugin.vaultEvent = previous;
      }
    }));
  }

  viewHookState(view) {
    let state = this.viewHooks.get(view);
    if (!state) {
      state = { disposers: [], events: false, drops: null, header: null, search: null };
      this.viewHooks.set(view, state);
    }
    return state;
  }

  holdForView(view, dispose) {
    if (typeof dispose === 'function') this.viewHookState(view).disposers.push(dispose);
  }

  listenOn(view, el, type, listener, options) {
    el.addEventListener(type, listener, options);
    this.holdForView(view, () => el.removeEventListener?.(type, listener, options));
  }

  releaseView(view) {
    const state = this.viewHooks.get(view);
    if (!state) return;
    this.viewHooks.delete(view);
    for (const dispose of state.disposers.reverse()) {
      try {
        dispose();
      } catch (error) {
        console.error('Orbit Split View: could not release a pane', error);
      }
    }
  }

  releaseViews() {
    for (const view of [...this.viewHooks.keys()]) this.releaseView(view);
  }

  watchEvents(view) {
    const state = this.viewHookState(view);
    if (state.events || typeof view.requestSort !== 'function') return;
    state.events = true;
    const plugin = this, original = view.requestSort;
    const held = function (...args) {
      const event = plugin.vaultEvent;
      if (event && !plugin.unloading && plugin.noteEvent(view, event)) return undefined;
      return original.apply(this, args);
    };
    held.cancel = (...args) => original.cancel?.(...args);
    held.run = (...args) => original.run?.(...args);
    view.requestSort = held;
    this.holdForView(view, () => { if (view.requestSort === held) view.requestSort = original; });
    const tree = view.tree;
    if (typeof tree?.handleDeleteSelectedItems === 'function') {
      this.holdForView(view, wrapMethod(tree, 'handleDeleteSelectedItems', (remove) => function (event, ...rest) {
        const files = [...(this.selectedDoms ?? [])].map((dom) => dom?.file).filter(Boolean);
        if (files.length === 0 && this.focusedItem?.file) files.push(this.focusedItem.file);
        const refusal = plugin.refusalOf('delete', files);
        if (refusal && (plugin.splitActive || refusalKind(refusal) === 'top')) {
          event?.preventDefault?.();
          plugin.noticeRefusal(refusal);
          return undefined;
        }
        return remove.call(this, event, ...rest);
      }));
    }
    if (typeof tree?.setFocusedItem === 'function') {
      this.holdForView(view, wrapMethod(tree, 'setFocusedItem', (originalSet) => function (item, ...rest) {
        if (item?.file && !view.fileBeingRenamed && !plugin.revealing) plugin.setTarget(view, item.file);
        return originalSet.call(this, item, ...rest);
      }));
    }
  }

  canRelist(view) {
    return view?.ready !== false && !view?._sortQueued && Boolean(view?.tree?.infinityScroll?.rootEl?.vChildren)
      && Boolean(view.navFileContainerEl) && view.containerEl?.isShown?.() !== false;
  }

  noteEvent(view, { name, data }) {
    const [file, oldPath] = data;
    if (this.unseen(file, name, oldPath)) return true;
    if (!this.canRelist(view)) return false;
    if (typeof file?.path !== 'string') return false;
    let paths = this.dirtyFolders.get(view);
    if (!paths) this.dirtyFolders.set(view, (paths = new Set()));
    paths.add(parentOf(file.path));
    if (name === 'rename' && typeof oldPath === 'string') paths.add(parentOf(oldPath));
    this.scheduleDirty();
    return true;
  }

  scheduleDirty() {
    if (this.cancelDirtyFrame) return;
    const { nextFrame } = require('../runtime/frame');
    this.cancelDirtyFrame = nextFrame(this.frameOf(this.app), () => this.flushDirty());
  }

  flushDirty() {
    this.cancelDirtyFrame?.();
    this.cancelDirtyFrame = null;
    const work = this.dirtyFolders;
    this.dirtyFolders = new Map();
    if (work.size === 0 || this.unloading) return;
    let folders = 0;
    this.timed('list.events', () => {
      for (const [view, paths] of work) {
        try {
          if (!this.canRelist(view)) {
            view.requestSort();
            continue;
          }
          const list = this.foldersOf(paths);
          folders += list.length;
          this.refreshFolders(view, list);
          if (view.autoRevealFile && !view.fileBeingRenamed) view.revealActiveFile?.();
        } catch (error) {
          console.error('Orbit Split View: could not list the changed folders again', error);
          this.report('error', 'list.events', undefined, { error: errorInfo(error) });
          view.requestSort();
        }
      }
    }, () => ({ views: work.size, folders }));
  }

  foldersOf(paths) {
    const all = new Set();
    for (const path of paths) {
      for (let at = path; ; at = parentOf(at)) {
        if (all.has(at)) break;
        all.add(at);
        if (!at) break;
      }
    }
    const folders = [];
    for (const path of all) {
      const folder = path ? this.app.vault.getAbstractFileByPath(path) : this.app.vault.getRoot();
      if (folder instanceof TFolder) folders.push(folder);
    }
    return folders;
  }

  relist(items, { subtree = false } = {}) {
    const paths = new Set();
    for (const item of items) {
      if (!item || (!item.parent && !isRoot(item))) continue;
      paths.add(isRoot(item) ? '' : parentOf(item.path));
      if (subtree && item instanceof TFolder) {
        const walk = (folder) => {
          paths.add(isRoot(folder) ? '' : folder.path);
          for (const child of folder.children) if (child instanceof TFolder) walk(child);
        };
        walk(item);
      }
    }
    if (paths.size === 0) return;
    const active = this.app.workspace.getActiveFile?.();
    const reveal = active && items.includes(active);
    this.timed('list.items', () => {
      const folders = this.foldersOf(paths);
      for (const view of this.explorerViews()) {
        if (!this.canRelist(view)) {
          view.requestSort();
          continue;
        }
        try {
          this.refreshFolders(view, folders);
        } catch (error) {
          console.error('Orbit Split View: could not list the changed folders again', error);
          this.report('error', 'list.items', undefined, { error: errorInfo(error) });
          view.requestSort();
        }
        if (reveal) view.onFileOpen?.(active);
      }
    }, () => ({ items: items.length, folders: paths.size }));
  }

  relistSoon(items) {
    for (const item of items) this.relisting.add(item);
    window.clearTimeout(this.relistTimer);
    this.relistSince = this.relistSince ?? Date.now();
    const wait = Date.now() - this.relistSince > 1000 ? 0 : RELIST_MS;
    this.relistTimer = window.setTimeout(() => this.flushRelist(), wait);
  }

  flushRelist() {
    window.clearTimeout(this.relistTimer);
    this.relistTimer = null;
    this.relistSince = null;
    const items = [...this.relisting];
    this.relisting.clear();
    if (items.length === 0 || this.unloading) return;
    this.classifier.forgetMany(items);
    this.relist(items);
  }

  decorate(view) {
    const t = getT();
    const section = this.viewSection(view);
    const list = view.navFileContainerEl;
    const container = list?.parentElement;
    if (!container) return;
    ensureKitStyles(container, 'explorer');
    let label = container.querySelector(':scope > .split-explorer-label');
    if (section && this.settings.labels && !this.isPanes()) {
      if (!label) {
        label = this.createLabel(container);
        if (!label) return;
        container.insertBefore(label, list);
      }
      if (label.dataset.section !== section || label.dataset.text !== t.section[section]) {
        label.dataset.section = section;
        label.dataset.text = t.section[section];
        label.empty();
        setIcon(label.createSpan({ cls: 'split-explorer-label-icon' }), ICONS[section]);
        label.createSpan({ cls: 'split-explorer-label-text', text: t.section[section] });
      }
    } else label?.remove();

    let hint = container.querySelector(':scope > .split-explorer-empty');
    if (section === AGENT) {
      if (!hint) {
        hint = createDetachedDiv({ cls: 'split-explorer-empty' }, container);
        if (hint) container.insertBefore(hint, list);
      }
      const text = this.isPanes() ? t.emptySwitch(this.settings.property) : t.empty(this.settings.property);
      if (hint && hint._orbitText !== text) {
        hint._orbitText = text;
        hint.setText?.(text);
      }
    } else {
      hint?.remove();
      container.removeClass('split-explorer-is-empty');
    }
    if (section && this.isPanes()) this.paintRow(view);
    else this.removeRow(view);
    if (section && !this.isPanes()) this.paintModeButtons(view);
    else this.removeModeButtons(view);
    this.suite?.syncSpecialList?.(view);
    if (section && (this.agentViews.has(view) || this.middleViews.has(view))) this.watchIconic(view);
    this.watchDrops(view);
    this.watchEvents(view);
    if (section) {
      this.watchHeader(view);
      this.watchSearch(view);
    }
  }

  watchSearch(view) {
    const tree = view?.tree;
    const state = this.viewHookState(view);
    if (!tree || state.search === tree) return;
    state.search = tree;
    this.searchTrees = this.searchTrees ?? new WeakSet();
    this.holdForView(view, () => this.searchTrees.delete(tree));
    this.holdForView(view, watchTreeSearch(view, this.searchTrees, (targetView) => {
      if (this.viewSection(targetView)) targetView.requestSort?.();
    }));
  }

  undecorate(view) {
    if (typeof this.suite?.teardownSpecialList === 'function') this.suite.teardownSpecialList(view);
    else this.suite?.closeSpecialList?.(view);
    this.removeRow(view);
    this.removeModeButtons(view);
    const container = view.navFileContainerEl?.parentElement;
    if (!container) return;
    container._orbitEmpty = undefined;
    container._orbitPane = false;
    container.querySelector(':scope > .split-explorer-label')?.remove();
    container.querySelector(':scope > .split-explorer-empty')?.remove();
    container.removeClass('split-explorer-is-empty', 'split-explorer-drop-target');
  }

  createLabel(container = null) {
    const label = createDetachedDiv({ cls: 'split-explorer-label' }, container);
    if (!label) return null;
    this.dropTarget(label, (items, over) => {
      const section = label.dataset.section;
      if (!section) return null;
      if (!over) {
        this.endDrag();
        this.moveItems(items, section);
      }
      return getT().moveTo[section];
    });
    return label;
  }

  dropTarget(el, handle) {
    const run = (draggable, over) => {
      const items = this.itemsOf(draggable);
      if (items.length === 0) return null;
      const action = handle(items, over);
      return action ? { action, dropEffect: 'move', hoverEl: el, hoverClass: 'is-drop-target' } : null;
    };
    const manager = this.app.dragManager;
    if (typeof manager?.handleDrop === 'function') {
      manager.handleDrop(el, (event, draggable, over) => run(draggable, over), false);
      return;
    }
    el.addEventListener('dragover', (event) => {
      if (!run(manager?.draggable, true)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      el.addClass('is-drop-target');
    });
    el.addEventListener('dragleave', () => el.removeClass('is-drop-target'));
    el.addEventListener('drop', (event) => {
      el.removeClass('is-drop-target');
      if (run(manager?.draggable, false)) event.preventDefault();
    });
  }

  draggedItems() {
    return this.itemsOf(this.app.dragManager?.draggable);
  }

  itemsOf(draggable) {
    if (draggable?.type === 'file' || draggable?.type === 'folder') return draggable.file ? [draggable.file] : [];
    if (draggable?.type === 'files') return draggable.files ?? [];
    return [];
  }

  watchDrops(view) {
    const container = this.containerOf(view);
    const state = this.viewHookState(view);
    if (!container || state.drops === container) return;
    state.drops = container;
    this.listenOn(view, container, 'dragstart', () => {
      this.dragSection = this.handlesDrops(view) ? this.viewSection(view) ?? 'all' : null;
    });
    const choose = (event) => {
      const list = view.navFileContainerEl;
      const target = targetElement(event.target);
      if (!target || !list?.contains(target)) return;
      const row = target.closest('.nav-folder-title[data-path], .nav-file-title[data-path]');
      if (row && list.contains(row)) this.setTarget(view, this.vaultItem(row.dataset.path));
      else if (event.type === 'contextmenu' && target === list && this.viewSection(view)) delete this.targets[this.paneOf(view)];
    };
    this.listenOn(view, container, 'click', choose, true);
    this.listenOn(view, container, 'contextmenu', (event) => {
      choose(event);
      if (this.splitActive) {
        cancelTimeout(this.contextTimer);
        this.contextView = view;
        this.contextTimer = scheduleTimeout(() => {
          if (this.contextView === view) this.contextView = null;
        }, 0);
      }
    }, true);
    this.listenOn(view, container, 'contextmenu', (event) => {
      if (!this.viewSection(view) || event.defaultPrevented) return;
      const target = targetElement(event.target);
      if (!target) return;
      if (target.closest?.('[data-action="new"], .split-explorer-switch, .nav-folder-title, .nav-file-title, .tree-item-self, .split-explorer-review-row, input, textarea, [contenteditable]')) return;
      event.preventDefault();
      event.stopPropagation();
      this.moreMenu(view, event);
    }, false);
    this.listenOn(view, container, 'pointerover', (event) => {
      const row = targetElement(event.target)?.closest('.nav-folder-title[data-path]') ?? null;
      if (row && view.navFileContainerEl?.contains(row)) this.suite?.paintRowMeta?.(row);
    }, true);
    const over = (event) => {
      const list = view.navFileContainerEl;
      if (!this.handlesDrops(view) || !(event.target instanceof Node) || !list?.contains(event.target)) return;
      const outcome = this.dropDecision(view, event.target, event);
      if (!outcome) return;
      event.preventDefault();
      const manager = this.app.dragManager;
      if (event.dataTransfer) event.dataTransfer.dropEffect = outcome.refuse ? 'none' : 'move';
      manager?.setAction?.(outcome.refuse ?? outcome.action);
      manager?.updateHover?.(outcome.refuse ? null : outcome.hoverEl, outcome.refuse ? '' : 'is-being-dragged-over');
      this.hoverOpen(view, outcome.refuse ? null : outcome.open);
    };
    this.listenOn(view, container, 'dragover', over, true);
    this.listenOn(view, container, 'dragenter', over, true);
    this.listenOn(view, container, 'dragleave', (event) => {
      const list = view.navFileContainerEl;
      if (!(event.relatedTarget instanceof Node) || !list?.contains(event.relatedTarget)) this.stopHover();
    }, true);
    this.listenOn(view, container, 'drop', (event) => {
      const t = getT();
      const list = view.navFileContainerEl;
      if (!this.handlesDrops(view) || !(event.target instanceof Node) || !list?.contains(event.target)) return;
      const outcome = this.dropDecision(view, event.target, event);
      if (!outcome) return;
      event.preventDefault();
      event.stopPropagation();
      const items = outcome.items;
      this.endDrag();
      if (outcome.refuse) {
        if (outcome.top) this.noticeRefusal(outcome.reason);
        return;
      }
      if (outcome.sectionOnly) {
        this.moveItems(items, outcome.section).then((entry) => {
          if (entry) this.noticeUndo(t.sectionOnly(items.length, t.section[outcome.section]), entry);
        }).catch((error) => {
          console.error('Orbit Split View: could not change the section', error);
          this.report('error', 'drop.section', undefined, { error: errorInfo(error) });
          new Notice(t.sectionFailed);
        });
        return;
      }
      this.dropItems(items, outcome.target, { section: outcome.section, archive: outcome.archive, notify: outcome.cross || outcome.archive });
    }, true);
  }

  handlesDrops(view) {
    return this.splitActive && Boolean(this.viewSection(view) || (this.isUnified() && this.paneOf(view) === 'upper'));
  }

  dropPlace(view, node) {
    const list = view.navFileContainerEl;
    const items = view.fileItems && typeof view.fileItems === 'object' ? view.fileItems : {};
    let row = null;
    for (let el = node instanceof Element ? node : node?.parentElement; el && el !== list; el = el.parentElement) {
      if (!row && el.classList?.contains('nav-file')) row = el;
      if (!el.classList?.contains('nav-folder') || !el.classList.contains('tree-item')) continue;
      const path = el.querySelector(':scope > .nav-folder-title')?.dataset?.path;
      const item = path === undefined ? null : items[path];
      if (item?.file instanceof TFolder && item.el === el) return { folder: item.file, el, area: false };
    }
    const path = row?.querySelector(':scope > .nav-file-title')?.dataset?.path;
    const file = path === undefined ? null : items[path]?.file;
    if (file?.parent) return { folder: file.parent, el: list, area: false };
    if (!this.viewSection(view)) return { folder: this.app.vault.getRoot(), el: list, area: true };
    return { folder: this.targetFolder(this.paneOf(view)), el: list, area: true };
  }

  dropDecision(view, node, event) {
    const t = getT();
    const items = this.draggedItems().filter((item) => (item instanceof TFile || item instanceof TFolder) && !isRoot(item));
    const place = this.dropPlace(view, node);
    if (items.length === 0) {
      const files = Array.from(event?.dataTransfer?.types ?? []).includes('Files');
      if (!files || !place.area || this.app.dragManager?.draggable) return null;
      if (place.folder && !isRoot(place.folder)) return null;
      return this.viewSection(view) ? { refuse: t.dropOnFolder } : this.mayChange('create', null, '') ? { refuse: this.topText(), top: true } : null;
    }
    const section = this.viewSection(view);
    const from = this.dragSection && this.dragSection !== 'all' ? this.dragSection : null;
    const cross = Boolean(section) && (from ? from !== section : items.some((item) => this.classifier.sectionOf(item) !== section));
    if (cross && !this.mayWriteRules() && items.some((item) => !isNote(item) && this.classifier.sectionOf(item) !== section
      && (!place.folder || this.classifier.sectionOf(place.folder) !== section))) {
      return { refuse: this.protectedText(), top: true, reason: 'protected' };
    }
    if (!place.folder) {
      if (cross) return { items, section, sectionOnly: true, action: t.moveTo[section], hoverEl: place.el };
      return { refuse: t.dropOnFolder };
    }
    const folder = place.folder, target = isRoot(folder) ? '' : folder.path;
    if (items.some((item) => item instanceof TFolder && inside(target, item.path) && !(cross && target.toLowerCase() === item.path.toLowerCase()))) {
      return { refuse: t.dropSelf };
    }
    const archive = this.isArchiveDrop(items, target);
    const moves = items.filter((item) => archive || parentOf(item.path).toLowerCase() !== target.toLowerCase());
    if (!cross && moves.length === 0) return { refuse: t.dropHere };
    const refusal = this.moveRefusal(moves, target, archive, { quiet: event?.type !== 'drop' });
    if (refusal) return { refuse: this.refusalText(refusal), top: true, reason: refusal };
    const name = target ? folder.name : t.moveRootName;
    const item = target ? view.fileItems?.[target] : null;
    return {
      items,
      target,
      section: section ?? null,
      cross,
      archive,
      action: archive ? t.archiveMenu : t.dropInto(name),
      hoverEl: place.el,
      open: !place.area && item && item.collapsed && typeof item.setCollapsed === 'function' ? item : null,
    };
  }

  hoverOpen(view, item) {
    if (this.hover?.item === item) return;
    this.stopHover();
    if (!item) return;
    const timer = window.setTimeout(() => {
      if (this.hover?.item !== item) return;
      this.hover = null;
      if (item.collapsed) item.setCollapsed(false, true);
    }, HOVER_OPEN_MS);
    this.hover = { item, timer };
  }

  stopHover() {
    if (this.hover) window.clearTimeout(this.hover.timer);
    this.hover = null;
  }

  isArchiveDrop(items, target) {
    const archive = this.archivePath();
    return Boolean(archive) && inside(target, archive) && items.some((item) => !inside(item.path, archive));
  }

  endDrag() {
    this.dragSection = null;
    this.stopHover();
  }

  protects(path) {
    return this.suite?.protects?.(path) ?? false;
  }

  moveRefusal(items, target, archive = false, options = {}) {
    return this.suite?.moveRefusal?.(items, target, archive, options) ?? null;
  }

  mayChange(op, from = null, to = null, options = {}) {
    return this.suite?.mayChange?.(op, from, to, options) ?? null;
  }

  refusalOf(op, items, toOf = () => null, options = {}) {
    return this.suite?.refusalOf?.(op, items, toOf, options) ?? null;
  }

  mayWriteRules() {
    return this.suite?.mayWriteRules?.() ?? true;
  }

  protectedText() {
    return this.suite?.protectedText?.() ?? '';
  }

  refusalText(reason) {
    return this.suite?.refusalText?.(reason) ?? '';
  }

  noticeRefusal(reason) {
    this.suite?.noticeRefusal?.(reason);
  }

  allowRootTarget() {
    return this.suite?.allowRootTarget?.() ?? true;
  }

  isTopFolder(item) {
    return item instanceof TFolder && !isRoot(item) && Boolean(item.parent) && isRoot(item.parent);
  }

  topText() {
    return this.suite?.topText?.() ?? '';
  }

  isSpecialListOpen(view) {
    return this.suite?.isSpecialListOpen?.(view) ?? false;
  }

  closeSpecialList(view) {
    this.suite?.closeSpecialList?.(view);
  }

  pickFolder(files) {
    const t = getT();
    const items = outermostItems(files.filter((item) => (item instanceof TFile || item instanceof TFolder) && !isRoot(item)));
    if (items.length === 0) return;
    const refusal = this.refusalOf('move', items);
    if (refusal) {
      this.noticeRefusal(refusal);
      return;
    }
    const folders = [];
    for (const item of this.app.vault.getAllLoadedFiles()) {
      if (!(item instanceof TFolder) || isRoot(item)) continue;
      if (items.some((moved) => moved instanceof TFolder && inside(item.path, moved.path))) continue;
      if (this.protects(item.path)) continue;
      folders.push(item);
    }
    this.openPicker(folders, t.movePlaceholder, (folder) => { void this.moveToFolder(items, folder); });
  }

  openPicker(folders, placeholder, choose) {
    const t = getT();
    const Picker = folderPicker();
    if (!Picker) return;
    const depth = (folder) => folder.path.split('/').length;
    const sorted = [...folders].sort((a, b) => (depth(a) === 1) !== (depth(b) === 1) ? (depth(a) === 1 ? -1 : 1) : a.path.localeCompare(b.path));
    if (this.allowRootTarget()) sorted.unshift(this.app.vault.getRoot());
    new Picker(this.app, {
      folders: sorted,
      text: (folder) => (isRoot(folder) ? `/ (${t.moveRootName})` : folder.path),
      placeholder,
      choose,
    }).open();
  }

  async moveToFolder(items, folder) {
    const t = getT();
    const target = isRoot(folder) ? '' : folder.path;
    const refusal = this.moveRefusal(items, target, this.isArchiveDrop(items, target));
    if (refusal) {
      this.noticeRefusal(refusal);
      return null;
    }
    if (items.some((item) => item instanceof TFolder && inside(target, item.path))) {
      new Notice(t.dropSelf);
      return null;
    }
    const archive = this.isArchiveDrop(items, target);
    const section = archive && this.splitActive ? this.sectionOfPath(this.archivePath()) : null;
    return this.dropItems(items, target, { section, archive, notify: true });
  }

  patchExplorer(proto) {
    if (this.patched || !proto) return;
    this.patched = true;
    if (!patchExplorerPrototype(this, proto)) {
      new Notice(getT().unsupported);
      return;
    }
    this.earlyViews = new WeakSet(this.explorerViews());
  }

  watchHeader(view) {
    const el = view.containerEl;
    const state = this.viewHookState(view);
    if (!el || state.header === el) return;
    state.header = el;
    this.listenOn(view, el, 'click', (event) => {
      if (!(event.target instanceof Element) || !event.target.closest('.nav-header .nav-action-button')) return;
      this.headerClick = view;
      window.setTimeout(() => { if (this.headerClick === view) this.headerClick = null; }, 0);
    }, true);
  }

  containerOf(view) {
    return view.navFileContainerEl?.parentElement ?? null;
  }

  loadScopes() {
    const saved = this.app.loadLocalStorage(SCOPE_KEY);
    const scopes = {};
    for (const pane of ['upper', 'middle']) {
      const path = saved?.[pane];
      if (path === '' || (typeof path === 'string' && /^[\\\x00-\x1f]/.test(path) === false && !path.includes('/') && path !== '.' && path !== '..')) {
        scopes[pane] = path;
      }
    }
    return scopes;
  }

  saveScopes() {
    this.app.saveLocalStorage(SCOPE_KEY, Object.keys(this.scopes).length ? { ...this.scopes } : null);
  }

  paneFolders(pane) {
    if (pane === AGENT) return [];
    const { generation } = this.classifier;
    const { switcher } = this.settings;
    const middleOpen = this.middleOpen !== false;
    if (this.paneCache?.generation !== generation || this.paneCache.switcher !== switcher || this.paneCache.middleOpen !== middleOpen) {
      const { upper, middle } = this.computePaneFolders(middleOpen);
      this.paneCache = {
        generation,
        switcher,
        middleOpen,
        upper,
        middle,
        tops: { upper: new Set(upper.map(({ folder }) => folder.path)), middle: new Set(middle.map(({ folder }) => folder.path)) },
      };
    }
    return this.paneCache[pane] ?? [];
  }

  paneTops(pane) {
    this.paneFolders(pane);
    return this.paneCache?.tops?.[pane] ?? new Set();
  }

  computePaneFolders(middleOpen = true) {
    const top = this.app.vault.getRoot().children.filter((item) => item instanceof TFolder);
    const find = (name) => top.find((folder) => folder.name === name)
      ?? top.find((folder) => folder.name.toLowerCase() === name.toLowerCase());
    const used = new Set();
    const groups = [];
    for (const group of parseSwitcher(this.settings.switcher)) {
      const entries = [];
      for (const { folder: name, icon } of group) {
        const folder = find(name);
        if (!folder || used.has(folder.path)) continue;
        used.add(folder.path);
        entries.push({ folder, icon });
      }
      if (entries.length) groups.push(entries);
    }
    const rest = top.filter((folder) => !used.has(folder.path) && this.classifier.shows(folder, HUMAN))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((folder) => ({ folder, icon: 'folder' }));
    if (groups.length === 0) return { upper: rest, middle: [] };
    if (!middleOpen) return { upper: [...groups.flat(), ...rest], middle: [] };
    return { upper: groups[0], middle: [...groups.slice(1).flat(), ...rest] };
  }

  paneOfPath(path) {
    const top = String(path).split('/')[0];
    return this.paneTops('middle').has(top) ? 'middle' : 'upper';
  }

  scopeFolder(view = null) {
    return view ? this.targetFolder(this.paneOf(view)) : null;
  }

  targetFolder(pane, { picked = false } = {}) {
    if (picked && Object.hasOwn(this.targets, pane)) {
      const path = this.targets[pane];
      const folder = path === '' ? this.app.vault.getRoot() : this.vaultItem(path);
      if (this.usableTarget(pane, folder)) return folder;
      delete this.targets[pane];
    }
    if (!this.isPanes() || !this.splitActive || pane === AGENT || (pane === 'upper' && this.isUnified())) return null;
    let path = this.scopes[pane];
    if (path === undefined) path = this.paneFolders(pane)[0]?.folder.path ?? '';
    if (!path) return null;
    const folder = this.vaultItem(path);
    return folder instanceof TFolder && folder.parent && isRoot(folder.parent) ? folder : null;
  }

  setTarget(view, item) {
    if (!item || !this.viewSection(view)) return;
    const folder = item instanceof TFolder ? item : item.parent;
    if (folder instanceof TFolder) this.targets[this.paneOf(view)] = isRoot(folder) ? '' : folder.path;
  }

  usableTarget(pane, folder) {
    if (!(folder instanceof TFolder)) return false;
    if (isRoot(folder)) return this.allowRootTarget();
    const view = this.paneView(pane), section = view ? this.viewSection(view) : null;
    const archive = this.archivePath();
    if (!section || (archive && inside(folder.path, archive))) return false;
    return folder === this.targetFolder(pane) || this.listed(view, folder, section);
  }

  mayList(view, folder, section, scope = this.scopeFolder(view)) {
    if (scope) {
      if (!inside(folder.path, scope.path)) return false;
    } else if (this.isPanes() && this.paneOf(view) !== AGENT) {
      const slash = folder.path.indexOf('/');
      const top = slash < 0 ? folder.path : folder.path.slice(0, slash);
      if (!this.paneTops(this.paneOf(view)).has(top)) return false;
    }
    return (this.classifier.maskOf(folder) & BIT[section]) !== 0;
  }

  activePane() {
    const view = this.app.workspace.activeLeaf?.view;
    return this.splitActive && view && this.explorerViews().includes(view) && this.viewSection(view) ? this.paneOf(view) : null;
  }

  choosePaneFolder(view, kind, create) {
    const t = getT();
    const pane = this.paneOf(view), section = this.viewSection(view);
    const folders = this.app.vault.getAllLoadedFiles().filter((item) => item instanceof TFolder && !isRoot(item)
      && this.usableTarget(pane, item) && !this.createRefusal(kind, item, section, { quiet: true }));
    this.openPicker(folders, t.createPlaceholder, (folder) => {
      this.targets[pane] = isRoot(folder) ? '' : folder.path;
      void create(folder);
    });
  }

  createRefusal(kind, folder, section = null, options = {}) {
    const parent = folder ?? this.app.vault.getRoot();
    const refusal = this.mayChange('create', null, isRoot(parent) ? '' : parent.path, options);
    if (refusal) {
      if (typeof refusal === 'string') return refusal;
      if (refusal.kind === 'top' || refusal.kind === 'protected') return refusal.kind;
      if (refusal.kind === 'access') {
        const who = String(refusal.who || '').split(',').map((s) => s.trim()).filter(Boolean).join(',');
        return `access:${who}`;
      }
      return refusal.kind ? String(refusal.kind) : String(refusal);
    }
    const note = kind === 'file' || kind === 'md';
    return section && !note && !this.mayWriteRules() && this.classifier.sectionOf(parent) !== section ? 'protected' : null;
  }

  allowedParent(folder) {
    const parent = folder ?? this.app.vault.getRoot();
    const allowed = (each) => each && !this.mayChange('create', null, isRoot(each) ? '' : each.path, { quiet: true });
    if (allowed(parent)) return parent;
    const fallback = this.suite?.fallbackFolder?.();
    return [this.targetFolder('upper', { picked: true }), fallback].find(allowed) ?? parent;
  }

  claimCreated(item, view, section) {
    if (view && section) {
      this.assignCreated(item, section);
      this.uncover(view, item, section);
    }
    const listedIn = section ?? this.classifier.sectionOf(item);
    const panes = this.isPanes() && this.splitActive && !this.isUnified();
    const ownerView = listedIn === AGENT ? view ?? this.paneView(AGENT) : panes ? this.paneView(this.paneOfPath(item.path)) : view;
    if (ownerView) this.created.set(item, ownerView);
  }

  modeOf(view) {
    return this.modes[this.modePane(view)] ?? {};
  }

  modePane(view) {
    return this.isPanes() ? this.paneOf(view) : this.agentViews.has(view) ? AGENT : 'upper';
  }

  listed(view, item, section = this.viewSection(view), scope = undefined) {
    if (!section || !item) return false;
    const desc = describeFast(item);
    const folder = desc.folder;
    if (!folder && this.classifier.sectionOf(item) !== section) return false;
    const panes = this.settings.layout === 'panes';
    let pane = null;
    if (panes) {
      pane = this.agentViews.has(view) ? AGENT : this.middleViews.has(view) ? 'middle' : 'upper';
      if (pane !== AGENT) {
        if (scope === undefined) scope = this.scopeFolder(view);
        if (scope) {
          if (item === scope) return false;
          const sd = describeFast(scope);
          const lp = desc.lowerPath;
          if (lp !== sd.lowerPath && !lp.startsWith(sd.lowerPrefix)) return false;
        } else if (!desc.isRoot) {
          if (desc.slash < 0 && !folder) {
            if (pane !== 'upper') return false;
          } else if (!this.paneTops(pane).has(desc.top)) {
            return false;
          }
        }
      } else {
        return folder ? (this.classifier.maskOf(item) & BIT[section]) !== 0 : true;
      }
    }
    if (!folder) {
      const kind = this.classifier.kindOf(item);
      if (!kind) return true;
      const shown = this.modes[panes ? pane : this.agentViews.has(view) ? AGENT : 'upper'];
      if (shown && shown[kind]) return true;
      if (this.reveals.size === 0) return false;
      return this.reveals.has(`${kind}:${this.homeOf(item, section)}`);
    }
    const masks = this.classifier.masksOf(item);
    const bit = BIT[section];
    if (masks.none & bit) return true;
    const rec = (masks.record & bit) !== 0;
    const aud = (masks.audit & bit) !== 0;
    if (!rec && !aud) return false;
    const shown = this.modes[panes ? pane : this.agentViews.has(view) ? AGENT : 'upper'];
    if (shown && ((rec && shown.record) || (aud && shown.audit))) return true;
    if (this.reveals.size === 0) return false;
    const home = this.homeOf(item, section);
    return (rec && this.reveals.has(`record:${home}`)) || (aud && this.reveals.has(`audit:${home}`));
  }

  inPane(view, item, scope = undefined) {
    const pane = this.paneOf(view);
    if (!this.isPanes() || pane === AGENT) return true;
    if (scope === undefined) scope = this.scopeFolder(view);
    const desc = describeFast(item);
    if (scope) {
      if (item === scope) return false;
      const sd = describeFast(scope);
      return desc.lowerPath === sd.lowerPath || desc.lowerPath.startsWith(sd.lowerPrefix);
    }
    if (desc.isRoot) return true;
    if (desc.slash < 0 && !desc.folder) return pane === 'upper';
    return this.paneTops(pane).has(desc.top);
  }

  setScope(view, path, { toggle = false } = {}) {
    const pane = this.paneOf(view);
    if (pane === AGENT) return;
    if (this.isSpecialListOpen(view)) this.closeSpecialList(view);
    const current = this.scopeFolder(view)?.path ?? '';
    this.scopes[pane] = toggle && current === path ? '' : path;
    this.saveScopes();
    delete this.targets[pane];
    this.suite?.onScopeChanged?.(view);
    this.decorate(view);
    view.sort?.();
    view.onFileOpen?.(this.app.workspace.getActiveFile());
    this.suite?.expandOwnFolders?.();
  }

  scopeTo(view, item) {
    const top = item.path.split('/')[0];
    const current = this.scopeFolder(view);
    if (!item.path.includes('/')) {
      if (current) this.setScope(view, '');
      return;
    }
    if (current && current.path !== top) this.setScope(view, top);
  }

  paintRow(view) {
    const t = getT();
    const container = this.containerOf(view);
    if (!container) return;
    const pane = this.paneOf(view);
    if (!container._orbitPane) {
      container._orbitPane = true;
      container.addClass('split-explorer-pane');
    }
    let row = this.rows.get(view);
    if (!row || row.parentElement !== container) {
      this.unwatchRowResize(view);
      row?.remove();
      row = createDetachedDiv({ cls: 'split-explorer-row' }, container);
      if (!row) return;
      const header = view.headerDom?.navHeaderEl;
      container.insertBefore(row, header?.parentElement === container ? header : container.firstChild);
      this.rows.set(view, row);
    }
    const folders = this.paneFolders(pane);
    const key = JSON.stringify([pane, folders.map(({ folder, icon }) => [folder.path, icon]), t.section[AGENT], t.actionNew, t.switcherPrev, t.switcherNext]);
    if (row.dataset.key !== key) {
      this.unwatchRowResize(view);
      row.dataset.key = key;
      row.empty();
      const wrap = row.createDiv({ cls: 'split-explorer-switcher-wrap' });
      const showNav = pane !== AGENT && folders.length > 0;
      let left = null;
      let prevBtn = null;
      let nextBtn = null;
      let markEl = null;
      const switches = [];
      const modeButtons = [];
      const stepSwitcher = (delta) => {
        if (!left) return;
        if (typeof left.scrollBy === 'function') {
          left.scrollBy({ left: delta, behavior: 'smooth' });
        } else {
          const max = Math.max(0, (Number(left.scrollWidth) || 0) - (Number(left.clientWidth) || 0));
          left.scrollLeft = Math.max(0, Math.min(max, (Number(left.scrollLeft) || 0) + delta));
        }
        this.syncSwitcherOverflow(view);
      };
      if (showNav) {
        prevBtn = wrap.createDiv({
          cls: 'clickable-icon split-explorer-switcher-nav is-prev is-hidden',
          attr: { role: 'button', tabindex: '0', 'aria-label': t.switcherPrev, 'aria-hidden': 'true' },
        });
        prevBtn._orbitHidden = true;
        setIcon(prevBtn, 'chevron-left');
        prevBtn.addEventListener('click', () => stepSwitcher(-84));
        prevBtn.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          stepSwitcher(-84);
        });
      }
      left = wrap.createDiv({ cls: 'split-explorer-switcher', attr: { role: 'toolbar' } });
      left.addEventListener('scroll', () => this.syncSwitcherOverflow(view));
      left.addEventListener('wheel', (event) => {
        if (left.scrollWidth <= left.clientWidth + 1) return;
        if (!event.deltaY || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
        event.preventDefault();
        const max = Math.max(0, (Number(left.scrollWidth) || 0) - (Number(left.clientWidth) || 0));
        left.scrollLeft = Math.max(0, Math.min(max, (Number(left.scrollLeft) || 0) + event.deltaY));
        this.syncSwitcherOverflow(view);
      }, { passive: false });
      if (pane === AGENT) {
        markEl = left.createDiv({ cls: 'clickable-icon split-explorer-pane-mark', attr: { role: 'button', tabindex: '0' } });
        setIcon(markEl, ICONS[AGENT]);
        markEl.addEventListener('click', () => this.setAgentFolded(!this.agentFolded));
        markEl.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          this.setAgentFolded(!this.agentFolded);
        });
      }
      for (const { folder, icon } of folders) {
        const path = folder.path;
        const el = left.createDiv({ cls: 'clickable-icon split-explorer-switch', attr: { role: 'button', tabindex: '0', 'aria-label': folder.name } });
        el.dataset.scope = path;
        el.dataset.name = folder.name;
        setIcon(el, icon);
        if (!el.querySelector('svg')) setIcon(el, 'folder');
        setTooltip?.(el, folder.name, { placement: 'bottom' });
        el.addEventListener('click', () => this.setScope(view, path, { toggle: true }));
        el.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          this.setScope(view, path, { toggle: true });
        });
        el.addEventListener('contextmenu', (event) => {
          this.folderMenu(view, this.vaultItem(path) ?? folder, event);
        });
        this.dropTarget(el, (items, over) => this.dropOnFolderIcon(items, path, over));
        switches.push(el);
      }
      if (showNav) {
        nextBtn = wrap.createDiv({
          cls: 'clickable-icon split-explorer-switcher-nav is-next is-hidden',
          attr: { role: 'button', tabindex: '0', 'aria-label': t.switcherNext, 'aria-hidden': 'true' },
        });
        nextBtn._orbitHidden = true;
        setIcon(nextBtn, 'chevron-right');
        nextBtn.addEventListener('click', () => stepSwitcher(84));
        nextBtn.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          stepSwitcher(84);
        });
      }
      const right = row.createDiv({ cls: 'split-explorer-actions' });
      const action = (icon, label, onClick, cls = '') => {
        const el = right.createDiv({ cls: `clickable-icon split-explorer-action ${cls}`.trim(), attr: { role: 'button', tabindex: '0', 'aria-label': label } });
        setIcon(el, icon);
        setTooltip?.(el, label, { placement: 'bottom' });
        el.addEventListener('click', (event) => onClick(event, el));
        el.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          onClick(event, el);
        });
        return el;
      };
      const create = action('square-pen', t.actionNew, (event) => this.createItem(view, 'file', event));
      create.dataset.action = 'new';
      create.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.newMenu(view, event);
      });
      const suiteAction = (icon, label, onClick, cls = '') => {
        const el = action(icon, label, onClick, cls);
        if (el && String(cls).split(/\s+/).includes('split-explorer-mode-button')) modeButtons.push(el);
        return el;
      };
      if (pane !== AGENT) {
        this.suite?.paintRowActions?.(view, right, suiteAction);
        for (const kind of KINDS) {
          const el = action(KIND_ICONS[kind], t.modeButton[kind], () => this.setMode(view, kind, !this.modeOf(view)[kind]), 'split-explorer-mode-button');
          el.dataset.kind = kind;
          if (!el.querySelector('svg')) setIcon(el, kind === 'audit' ? 'file-search' : 'history');
          modeButtons.push(el);
        }
      }
      row._refs = { wrap, left, prevBtn, nextBtn, mark: markEl, switches, modeButtons };
    }
    const refs = row._refs;
    const leftEl = refs?.left ?? row.querySelector?.('.split-explorer-switcher');
    if (typeof ResizeObserver === 'function' && leftEl && !this.rowObservers?.has(view)) {
      const observer = new ResizeObserver(() => this.syncSwitcherOverflow(view));
      observer.observe(row);
      observer.observe(leftEl);
      this.rowObservers = this.rowObservers ?? new Map();
      this.rowObservers.set(view, observer);
    }
    const mark = refs ? refs.mark : row.querySelector('.split-explorer-pane-mark');
    if (mark) {
      const folded = Boolean(this.agentFolded);
      if (mark._orbitFolded !== folded) {
        mark._orbitFolded = folded;
        mark.toggleClass('is-active', folded);
        mark.setAttribute('aria-pressed', String(folded));
      }
      const tip = t.agentFold[folded ? 'unfold' : 'fold'];
      if (mark.dataset.tip !== tip) {
        mark.dataset.tip = tip;
        mark.setAttribute('aria-label', tip);
        setTooltip?.(mark, tip, { placement: 'bottom' });
      }
    }
    const current = this.scopeFolder(view)?.path ?? '';
    const prevScope = row.dataset.activeScope;
    if (prevScope !== current) row.dataset.activeScope = current;
    let activeEl = null;
    const switchEls = refs?.switches ?? row.querySelectorAll('.split-explorer-switch');
    for (const el of switchEls) {
      const active = Boolean(current) && el.dataset.scope === current;
      if (active) activeEl = el;
      if (el._orbitActive !== active) {
        el._orbitActive = active;
        el.toggleClass('is-active', active);
        el.setAttribute('aria-pressed', String(active));
      }
    }
    if (activeEl && prevScope !== current) {
      activeEl.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    const special = this.isSpecialListOpen(view);
    const modeState = this.modeOf(view);
    const modeEls = refs?.modeButtons ?? row.querySelectorAll('.split-explorer-mode-button');
    for (const el of modeEls) {
      const active = Boolean(modeState[el.dataset.kind]);
      const off = special && el.dataset.kind !== 'review';
      if (el._orbitActive !== active) {
        el._orbitActive = active;
        el.toggleClass('is-active', active);
        el.setAttribute('aria-pressed', String(active));
      }
      if (el._orbitOff !== off) {
        el._orbitOff = off;
        el.toggleClass('is-disabled', off);
        el.setAttribute('aria-disabled', String(off));
      }
    }
    this.suite?.updateRowActions?.(view, row);
    this.measureSwitcherSoon(view);
  }

  measureSwitcherSoon(view) {
    if (this.switcherMeasures.has(view)) return;
    const { frameScheduler } = require('../runtime/frame');
    const cancel = frameScheduler(this.frameOf(view)).read(() => {
      this.switcherMeasures.delete(view);
      this.syncSwitcherOverflow(view);
    });
    this.switcherMeasures.set(view, cancel);
  }

  cancelSwitcherMeasure(view) {
    const cancel = this.switcherMeasures.get(view);
    if (!cancel) return;
    this.switcherMeasures.delete(view);
    cancel();
  }

  unwatchRowResize(view) {
    const observer = this.rowObservers?.get(view);
    if (observer) {
      observer.disconnect();
      this.rowObservers.delete(view);
    }
  }

  syncSwitcherOverflow(view) {
    const row = this.rows?.get(view);
    if (!row) return;
    const refs = row._refs;
    const wrap = refs?.wrap ?? row.querySelector?.('.split-explorer-switcher-wrap');
    const left = refs?.left ?? row.querySelector?.('.split-explorer-switcher');
    if (!left) return;
    let prevBtn = refs?.prevBtn;
    let nextBtn = refs?.nextBtn;
    if (prevBtn === undefined || nextBtn === undefined) {
      const navs = [...(wrap?.querySelectorAll?.('.split-explorer-switcher-nav') ?? row.querySelectorAll?.('.split-explorer-switcher-nav') ?? [])];
      const hasCls = (el, name) => Boolean(el?.hasClass?.(name) || el?.classList?.contains?.(name));
      prevBtn = navs.find((el) => hasCls(el, 'is-prev')) ?? null;
      nextBtn = navs.find((el) => hasCls(el, 'is-next')) ?? null;
    }
    const scrollWidth = Number(left.scrollWidth) || 0;
    const clientWidth = Number(left.clientWidth) || 0;
    const scrollLeft = Number(left.scrollLeft) || 0;
    const overflow = scrollWidth > clientWidth + 1;
    const overflowLeft = overflow && scrollLeft > 1;
    const overflowRight = overflow && scrollLeft + clientWidth < scrollWidth - 1;
    if (left._orbitOvLeft !== overflowLeft) {
      left._orbitOvLeft = overflowLeft;
      left.toggleClass?.('has-overflow-left', overflowLeft);
      wrap?.toggleClass?.('has-overflow-left', overflowLeft);
    }
    if (left._orbitOvRight !== overflowRight) {
      left._orbitOvRight = overflowRight;
      left.toggleClass?.('has-overflow-right', overflowRight);
      wrap?.toggleClass?.('has-overflow-right', overflowRight);
    }
    const t = getT();
    const hiddenLeft = [];
    const hiddenRight = [];
    if (overflow) {
      const lRect = left.getBoundingClientRect?.();
      const useRect = Boolean(lRect && Number.isFinite(lRect.left) && Number.isFinite(lRect.right) && Number(lRect.width) > 0);
      const switchEls = refs?.switches ?? left.querySelectorAll?.('.split-explorer-switch') ?? [];
      for (const el of switchEls) {
        const name = el.dataset?.name || el.getAttribute?.('aria-label') || el.dataset?.scope || '';
        if (!name) continue;
        const r = useRect ? el.getBoundingClientRect?.() : null;
        if (useRect && r && Number.isFinite(r.left) && Number.isFinite(r.right) && (Number(r.width) > 0 || r.right !== r.left)) {
          if (r.left < lRect.left - 2) hiddenLeft.push(name);
          if (r.right > lRect.right + 2) hiddenRight.push(name);
        } else if (Number.isFinite(el.offsetLeft) && Number.isFinite(el.offsetWidth)) {
          if (el.offsetLeft < scrollLeft - 2) hiddenLeft.push(name);
          if (el.offsetLeft + el.offsetWidth > scrollLeft + clientWidth + 2) hiddenRight.push(name);
        }
      }
    }
    if (prevBtn) {
      const hidePrev = !overflowLeft;
      if (prevBtn._orbitHidden !== hidePrev) {
        prevBtn._orbitHidden = hidePrev;
        prevBtn.toggleClass?.('is-hidden', hidePrev);
        prevBtn.setAttribute?.('aria-hidden', String(hidePrev));
      }
      const tip = hiddenLeft.length ? t.switcherPrevFolders(hiddenLeft) : t.switcherPrev;
      if (prevBtn.dataset?.tip !== tip) {
        if (prevBtn.dataset) prevBtn.dataset.tip = tip;
        prevBtn.setAttribute?.('aria-label', tip);
        setTooltip?.(prevBtn, tip, { placement: 'bottom' });
      }
    }
    if (nextBtn) {
      const hideNext = !overflowRight;
      if (nextBtn._orbitHidden !== hideNext) {
        nextBtn._orbitHidden = hideNext;
        nextBtn.toggleClass?.('is-hidden', hideNext);
        nextBtn.setAttribute?.('aria-hidden', String(hideNext));
      }
      const countText = overflowRight && hiddenRight.length ? `+${hiddenRight.length}` : '';
      if (nextBtn.dataset && nextBtn.dataset.count !== countText) {
        nextBtn.dataset.count = countText;
        nextBtn.setAttribute?.('data-count', countText);
      }
      const tip = hiddenRight.length ? t.switcherHiddenFolders(hiddenRight) : t.switcherNext;
      if (nextBtn.dataset?.tip !== tip) {
        if (nextBtn.dataset) nextBtn.dataset.tip = tip;
        nextBtn.setAttribute?.('aria-label', tip);
        setTooltip?.(nextBtn, tip, { placement: 'bottom' });
      }
    }
  }

  setAgentFolded(folded) {
    this.agentFolded = Boolean(folded);
    this.app.saveLocalStorage(AGENT_FOLD_KEY, this.agentFolded ? '1' : '0');
    for (const leaf of this.agentLeaves()) if (leaf.view && this.rows.has(leaf.view)) this.paintRow(leaf.view);
    this.applyAgentFold();
  }

  applyAgentFold() {
    this.foldedPaneGroups = this.foldedPaneGroups ?? new Set();
    const fold = this.agentFolded && this.isPanes() && this.splitActive;
    const stillFolded = new Set();
    for (const leaf of this.agentLeaves()) {
      const group = leaf.parent, el = group?.containerEl;
      if (!el?.toggleClass) continue;
      const folded = fold && (group.children?.length ?? 1) === 1;
      if (folded && el.dataset.foldMeasured !== '1') {
        const row = leaf.view ? this.rows.get(leaf.view) : null;
        const measured = Math.ceil(row?.getBoundingClientRect?.().height || 0);
        const height = measured >= 20 ? measured + 2 : FOLDED_ROW_HEIGHT;
        el.style.setProperty('--split-explorer-folded-height', `${height}px`);
        el.dataset.foldMeasured = measured >= 20 ? '1' : '';
      }
      if (folded) {
        stillFolded.add(el);
        this.foldedPaneGroups.add(el);
        el.toggleClass('split-explorer-pane-folded', true);
      }
    }
    for (const el of this.foldedPaneGroups) {
      if (stillFolded.has(el)) continue;
      el.removeClass?.('split-explorer-pane-folded');
      el.style?.removeProperty?.('--split-explorer-folded-height');
      if (el.dataset) delete el.dataset.foldMeasured;
      this.foldedPaneGroups.delete(el);
    }
  }

  removeRow(view) {
    this.unwatchRowResize(view);
    this.cancelSwitcherMeasure(view);
    this.rows.get(view)?.remove();
    this.rows.delete(view);
    const container = this.containerOf(view);
    if (container) {
      container._orbitPane = false;
      container.removeClass('split-explorer-pane');
    }
  }

  createItem(view, kind, event) {
    this.headerClick = view;
    scheduleTimeout(() => { if (this.headerClick === view) this.headerClick = null; }, 0);
    const handler = kind === 'folder' ? view.onCreateNewFolderClick : view.onCreateNewNoteClick;
    if (typeof handler === 'function') handler.call(view, event ?? (typeof MouseEvent === 'function' ? new MouseEvent('click') : null));
    else view.createAbstractFile?.(kind, null, 'tab');
  }

  newMenu(view, event) {
    const t = getT();
    if (typeof Menu !== 'function') return;
    const menu = new Menu();
    menu.addItem((item) => item.setTitle(t.actionNewNote).setIcon('square-pen').onClick(() => this.createItem(view, 'file')));
    menu.addItem((item) => item.setTitle(t.actionNewFolder).setIcon('folder-plus').onClick(() => this.createItem(view, 'folder')));
    menu.showAtMouseEvent(event);
  }

  paneMenuEntries(view, { includeCreate = true, includeFolders = true } = {}) {
    const t = getT();
    const entries = [];
    const pushSep = () => {
      if (entries.length && !entries[entries.length - 1].separator) entries.push({ separator: true });
    };
    if (includeCreate) {
      entries.push({
        apply: (item) => {
          item.setTitle(t.actionNewNote);
          item.setIcon?.('square-pen');
          item.onClick(() => this.createItem(view, 'file'));
          return item;
        },
      });
      entries.push({
        apply: (item) => {
          item.setTitle(t.actionNewFolder);
          item.setIcon?.('folder-plus');
          item.onClick(() => this.createItem(view, 'folder'));
          return item;
        },
      });
      pushSep();
    }
    if (includeFolders && this.isPanes() && this.paneOf(view) !== AGENT) {
      const currentScope = this.scopeFolder(view)?.path ?? '';
      entries.push({
        apply: (item) => {
          item.setTitle(t.showAllPane);
          item.setIcon?.('folders');
          item.setChecked?.(!currentScope);
          item.onClick(() => this.setScope(view, ''));
          return item;
        },
      });
      for (const { folder, icon } of this.paneFolders(this.paneOf(view))) {
        const path = folder.path;
        entries.push({
          apply: (item) => {
            item.setTitle(folder.name);
            item.setIcon?.(icon || 'folder');
            item.setChecked?.(currentScope === path);
            item.onClick(() => this.setScope(view, path, { toggle: true }));
            return item;
          },
        });
      }
      pushSep();
    }
    if (typeof view.setSortOrder === 'function') {
      for (const order of SORT_ORDERS) {
        entries.push({
          apply: (item) => {
            item.setTitle(t.sortOrder[order]);
            item.setChecked?.(view.sortOrder === order);
            item.onClick(() => view.setSortOrder(order));
            return item;
          },
        });
      }
      pushSep();
    }
    const tree = view.tree;
    if (typeof tree?.setCollapseAll === 'function' || view.fileItems) {
      entries.push({
        apply: (item) => {
          item.setTitle(t.collapseAll);
          item.setIcon?.('chevrons-down-up');
          item.onClick(() => void expandAllNonBlocking(view, true, () => Boolean(this.unloading)));
          return item;
        },
      });
      entries.push({
        apply: (item) => {
          item.setTitle(t.expandAll);
          item.setIcon?.('chevrons-up-down');
          item.onClick(() => void expandAllNonBlocking(view, false, () => Boolean(this.unloading)));
          return item;
        },
      });
    }
    if (typeof view.onToggleAutoReveal === 'function') {
      entries.push({
        apply: (item) => {
          item.setTitle(t.autoReveal);
          item.setIcon?.('gallery-vertical');
          item.setChecked?.(Boolean(view.autoRevealFile));
          item.onClick(() => view.onToggleAutoReveal());
          return item;
        },
      });
    }
    while (entries.length && entries[entries.length - 1].separator) entries.pop();
    return entries;
  }

  applyMenuEntries(menu, entries) {
    for (const entry of entries) {
      if (entry.separator) menu.addSeparator?.();
      else menu.addItem((item) => entry.apply(item));
    }
  }

  populatePaneMenu(menu, view, { includeCreate = true, includeFolders = true } = {}) {
    this.applyMenuEntries(menu, this.paneMenuEntries(view, { includeCreate, includeFolders }));
  }

  addPaneOptionsMenu(menu, view, own = (item) => item) {
    const t = getT();
    const entries = this.paneMenuEntries(view, { includeCreate: false, includeFolders: true });
    const items = entries.filter((entry) => !entry.separator);
    if (items.length === 0) return;
    let usedSubmenu = false;
    menu.addItem((menuItem) => {
      if (typeof menuItem.setSubmenu === 'function') {
        own(menuItem);
        menuItem.setSection?.('pane-view');
        menuItem.setTitle(t.paneOptions);
        menuItem.setIcon?.('sliders-horizontal');
        const sub = menuItem.setSubmenu();
        if (sub) {
          usedSubmenu = true;
          this.applyMenuEntries(sub, entries);
          return;
        }
      }
      own(menuItem);
      menuItem.setSection?.('pane-view');
      items[0].apply(menuItem);
    });
    if (!usedSubmenu) {
      for (const entry of items.slice(1)) {
        menu.addItem((menuItem) => {
          own(menuItem);
          menuItem.setSection?.('pane-view');
          entry.apply(menuItem);
        });
      }
    }
  }

  moreMenu(view, event) {
    if (typeof Menu !== 'function' || !view) return;
    const menu = new Menu();
    this.populatePaneMenu(menu, view, { includeCreate: true, includeFolders: true });
    menu.showAtMouseEvent(event);
  }

  folderMenu(view, folder, event) {
    if (typeof Menu !== 'function' || !view || !(folder instanceof TFolder)) return;
    event?.preventDefault?.();
    event?.stopPropagation?.();
    this.setTarget(view, folder);
    if (this.splitActive) {
      cancelTimeout(this.contextTimer);
      this.contextView = view;
      this.contextTimer = scheduleTimeout(() => {
        if (this.contextView === view) this.contextView = null;
      }, 0);
    }
    const t = getT();
    const own = (menuItem) => { menuItem.splitExplorerOwn = true; return menuItem; };
    const menu = new Menu();
    menu.addItem((menuItem) => own(menuItem).setSection('action-primary').setTitle(t.newNoteHere).setIcon('square-pen')
      .onClick(() => view.createAbstractFile?.('file', folder, false)));
    menu.addItem((menuItem) => own(menuItem).setSection('action-primary').setTitle(t.newFolderHere).setIcon('folder-plus')
      .onClick(() => view.createAbstractFile?.('folder', folder, false)));
    this.app.workspace?.trigger?.('file-menu', menu, folder, 'file-explorer-context-menu', view.leaf ?? null);
    if (!menu._splitExplorerHandled) {
      this.addMenuItems(menu, [folder], 'file-explorer-context-menu', view.leaf ?? null);
    }
    menu.showAtMouseEvent?.(event);
  }

  dropOnFolderIcon(items, path, over) {
    const folder = this.vaultItem(path);
    if (!(folder instanceof TFolder) || !this.splitActive || this.isUnified()) return null;
    items = items.filter((item) => (item instanceof TFile || item instanceof TFolder) && !isRoot(item));
    if (items.length === 0 || items.some((item) => item instanceof TFolder && inside(path, item.path))) return null;
    const archive = this.isArchiveDrop(items, path);
    const moves = items.filter((item) => archive || parentOf(item.path).toLowerCase() !== path.toLowerCase());
    const targetSection = archive ? this.sectionOfPath(path) : HUMAN;
    const from = this.dragSection && this.dragSection !== 'all' ? this.dragSection : null;
    const cross = !archive && (from ? from !== targetSection : items.some((item) => this.classifier.sectionOf(item) !== targetSection));
    if (moves.length === 0 && !cross) return null;
    const refusal = this.moveRefusal(moves, path, archive, { quiet: over });
    if (refusal) {
      if (!over) this.noticeRefusal(refusal);
      return null;
    }
    if (!over) {
      this.endDrag();
      this.dropItems(items, path, { section: targetSection, archive, notify: cross || archive });
    }
    return archive ? getT().archiveMenu : getT().dropInto(folder.name);
  }

  hidesExtension(file) {
    if (!(file instanceof TFile)) return false;
    const list = this.settings?.hiddenExtensions;
    if (list?.length) {
      if (this._hiddenExtList !== list || !this._hiddenExtSet) {
        this._hiddenExtList = list;
        this._hiddenExtSet = new Set(list.map((ext) => String(ext).toLowerCase()));
      }
      const ext = file.extension;
      if (this._hiddenExtSet.has(ext) || (typeof ext === 'string' && this._hiddenExtSet.has(ext.toLowerCase()))) return true;
    }
    return this.isHistoryPath(file.path);
  }

  apiPaneFolders() {
    if (!this.isPanes() || !this.splitActive) return null;
    const paths = (pane) => this.paneFolders(pane).map(({ folder }) => folder.path);
    const agent = this.app.vault.getRoot().children
      .filter((item) => item instanceof TFolder && !isHiddenPath(item.path) && this.classifier.sectionOf(item) === AGENT)
      .map((folder) => folder.path).sort((a, b) => a.localeCompare(b));
    return { upper: paths('upper'), middle: paths('middle'), agent };
  }

  propertyOrder() {
    return this.suite?.propertyOrder?.() ?? CORE_PROPERTY_ORDER;
  }

  markKind(item, section) {
    const el = item?.el;
    if (!el?.toggleClass) return;
    const file = item.file;
    const gen = this.classifier.generation;
    if (el._orbitKindGen === gen && el._orbitKindSection === section && el._orbitKindFile === file) return;
    el._orbitKindGen = gen;
    el._orbitKindSection = section;
    el._orbitKindFile = file;
    let next = '';
    if (section && file) {
      const desc = describeFast(file);
      if (desc.folder) {
        const masks = this.classifier.masksOf(file);
        const bit = BIT[section];
        if (!(masks.none & bit)) {
          next = (masks.record & bit) ? 'record' : (masks.audit & bit) ? 'audit' : '';
        }
      } else if (this.classifier.sectionOf(file) === section) {
        next = this.classifier.kindOf(file) ?? '';
      }
    }
    if (el._orbitKind === next) return;
    el._orbitKind = next;
    el.toggleClass('split-explorer-record', next === 'record');
    el.toggleClass('split-explorer-audit', next === 'audit');
  }

  newestFirst(items) {
    return newestFirst(items, (item) => item?.file instanceof TFolder, (item) => (item?.file instanceof TFile ? item.file.basename : item?.file?.name));
  }

  paintModeButtons(view) {
    const t = getT();
    let buttons = this.modeButtons.get(view);
    if (!buttons || !buttons.record.isConnected || !buttons.audit.isConnected) {
      if (typeof view.headerDom?.addNavButton !== 'function') return;
      buttons?.record?.remove();
      buttons?.audit?.remove();
      buttons = {};
      for (const kind of KINDS) {
        const el = view.headerDom.addNavButton(KIND_ICONS[kind], '', () => this.setMode(view, kind, !this.modeOf(view)[kind]), 'split-explorer-mode-button');
        if (!el.querySelector('svg')) setIcon(el, kind === 'audit' ? 'file-search' : 'history');
        buttons[kind] = el;
      }
      this.modeButtons.set(view, buttons);
    }
    for (const kind of KINDS) {
      const el = buttons[kind];
      const active = Boolean(this.modeOf(view)[kind]);
      el.toggleClass('is-active', active);
      el.setAttribute('aria-pressed', String(active));
      const tip = t.modeButton[kind];
      if (el.dataset.tip !== tip) {
        el.dataset.tip = tip;
        el.setAttribute('aria-label', tip);
        setTooltip?.(el, tip);
      }
    }
  }

  removeModeButtons(view) {
    const buttons = this.modeButtons.get(view);
    buttons?.record?.remove();
    buttons?.audit?.remove();
    this.modeButtons.delete(view);
  }

  setMode(view, kind, on) {
    const pane = this.modePane(view);
    if (!KINDS.includes(kind) || (this.isPanes() && pane === AGENT) || this.isSpecialListOpen(view)) return;
    this.modes[pane] = { ...this.modes[pane], [kind]: Boolean(on) };
    this.decorate(view);
    const section = this.viewSection(view);
    if (!section) return;
    this.refreshFolders(view, this.foldersWith(view, section, kind));
  }

  homeOf(item, section) {
    const path = [];
    for (let level = item; level && !isRoot(level); level = level.parent) path.unshift(level);
    const outer = path.find((level) => !this.classifier.visible(level, section)) ?? item;
    return outer.parent && !isRoot(outer.parent) ? outer.parent.path : '';
  }

  foldersWith(view, section, kind, under = null) {
    const folders = [];
    const root = this.scopeFolder(view) ?? this.app.vault.getRoot();
    const start = under ?? root;
    const walk = (folder) => {
      if (!(this.classifier.masksOf(folder)[kind] & BIT[section])) return;
      folders.push(folder);
      for (const child of folder.children) if (child instanceof TFolder) walk(child);
    };
    walk(start);
    if (!folders.includes(root) && !under) folders.unshift(root);
    return folders;
  }

  refreshFolders(view, folders) {
    const scroll = view.tree?.infinityScroll, container = view.navFileContainerEl;
    if (!scroll || !container || typeof view.getSortedFolderItems !== 'function') {
      view.requestSort?.();
      return;
    }
    const anchor = this.anchorRow(container);
    const root = this.scopeFolder(view) ?? this.app.vault.getRoot();
    for (const folder of folders) {
      if (folder === root || isRoot(folder)) {
        if (scroll.rootEl?.vChildren) {
          scroll.rootEl.vChildren.setChildren(view.getSortedFolderItems(this.app.vault.getRoot()));
          scroll.invalidate(scroll.rootEl, true);
        }
        continue;
      }
      const item = view.fileItems?.[folder.path];
      if (!item || typeof item.sort !== 'function') continue;
      item.sort();
      scroll.invalidate(item, true);
    }
    if (view.tree?.filter) view.tree.applySearchFilter?.();
    scroll.compute();
    if (anchor) {
      const row = container.querySelector(`.tree-item-self[data-path="${CSS.escape(anchor.path)}"]`);
      if (row) container.scrollTop += row.getBoundingClientRect().top - container.getBoundingClientRect().top - anchor.offset;
    }
  }

  anchorRow(container) {
    const top = container.getBoundingClientRect().top;
    for (const row of container.querySelectorAll('.tree-item-self[data-path]')) {
      const rect = row.getBoundingClientRect();
      if (rect.height && rect.bottom > top) return { path: row.dataset.path, offset: rect.top - top };
    }
    return null;
  }

  loadReveals() {
    const saved = this.app.loadLocalStorage(REVEALS_KEY);
    return new Set(Array.isArray(saved) ? saved.filter((key) => typeof key === 'string' && /^(?:record|audit):/.test(key)) : []);
  }

  saveReveals() {
    this.app.saveLocalStorage(REVEALS_KEY, this.reveals.size ? [...this.reveals].sort() : null);
  }

  revealIn(folder, kind, on) {
    const key = `${kind}:${folder && !isRoot(folder) ? folder.path : ''}`;
    if (on) this.reveals.add(key);
    else this.reveals.delete(key);
    this.saveReveals();
    for (const view of this.explorerViews()) {
      const section = this.viewSection(view);
      if (!section) continue;
      const folders = this.foldersWith(view, section, kind, folder);
      if (folders.length) this.refreshFolders(view, folders);
    }
  }

  uncover(view, item, section) {
    if (!section || this.listed(view, item, section)) return;
    const kind = KINDS.find((each) => this.classifier.visible(item, section, each));
    if (!kind) return;
    const home = this.homeOf(item, section);
    const folder = home ? this.vaultItem(home) : this.app.vault.getRoot();
    if (folder instanceof TFolder) this.revealIn(folder, kind, true);
  }

  renameReveals(oldPath, newPath) {
    let changed = false;
    for (const key of [...this.reveals]) {
      const at = key.indexOf(':'), path = key.slice(at + 1);
      if (!path || !inside(path, oldPath)) continue;
      this.reveals.delete(key);
      this.reveals.add(`${key.slice(0, at)}:${renamedPath(path, oldPath, newPath)}`);
      changed = true;
    }
    if (changed) this.saveReveals();
  }

  kindCounts() {
    const { classifier } = this;
    if (this.kindTotals?.generation !== classifier.generation) {
      const totals = { generation: classifier.generation, record: 0, audit: 0 };
      for (const file of this.app.vault.getFiles()) {
        const kind = classifier.isDisplayable(file) ? classifier.kindOf(file) : null;
        if (kind) totals[kind] += 1;
      }
      this.kindTotals = totals;
    }
    return this.kindTotals;
  }

  apiKind(path) {
    if (typeof path !== 'string') return null;
    const clean = normalizePath(path.replace(/\/+$/, ''));
    if (!clean || /[\\\x00-\x1f]/.test(clean) || !clean.split('/').every((p) => p && p !== '.' && p !== '..')) return null;
    const item = this.vaultItem(clean);
    if (item) return { kind: this.classifier.kindOf(item) };
    const own = ruleKind(this.classifier.kinds, { path: clean, name: clean.split('/').pop(), folder: false });
    if (own !== undefined) return { kind: own };
    for (let folder = parentOf(clean); folder; folder = parentOf(folder)) {
      const existing = this.vaultItem(folder);
      if (existing) return { kind: this.classifier.kindOf(existing) };
      const rule = ruleKind(this.classifier.kinds, { path: folder, name: folder.split('/').pop(), folder: true });
      if (rule !== undefined) return { kind: rule };
    }
    return { kind: null };
  }

  async markItems(items, kind, set) {
    const notes = items.filter(isNote), others = items.filter((item) => !isNote(item));
    if (others.length && !this.mayWriteRules()) {
      this.noticeRefusal('protected');
      return null;
    }
    await runBounded(notes, BULK_CONCURRENCY, (note) => this.writeKindTag(note, kind, set));
    if (others.length === 0) return null;
    const change = this.beginChange();
    const rules = { vault: false, device: false };
    const target = this.settings.moves === 'device' ? 'device' : 'vault';
    for (const item of others) {
      const next = kindRulesFor(this.vaultText, this.settings.rules, describe(item), kind, set,
        this.classifier.kindOf(item.parent), target);
      if (next.text !== this.vaultText) {
        this.vaultText = next.text;
        rules.vault = true;
      }
      if (!sameLines(next.device, this.settings.rules)) {
        this.settings.rules = next.device;
        rules.device = true;
      }
      this.classifier.setRules(this.allRules());
    }
    this.saveRuleChanges(change, rules, others);
    return this.endChange(change, {
      type: 'fold',
      record: set,
      ...(kind === 'audit' ? { as: 'audit' } : {}),
      items: others.map((item) => ({ path: item.path, kind: kindOf(item) })),
    });
  }

  async writeKindTag(file, kind, set) {
    this.watchWindow();
    try {
      await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
        setKindTag(frontmatter, kind, set, this.propertyOrder());
      });
    } catch (error) {
      console.error('Orbit Split View: could not update the tags of', file.path, error);
      this.report('error', 'tag.write', undefined, { path: file.path, error: errorInfo(error) });
      new Notice(getT().writeFailed(file.path));
    }
  }

  installHidden() {
    const adapter = this.app.vault.adapter;
    this.showRules = parseShowList(this.settings.hidden);
    this.hiddenActive = true;
    this.hiddenSync = Promise.resolve();
    this.hiddenSupported = adapterSupported(adapter);
    if (!this.hiddenSupported) return;
    this.register(installHiddenAdapter(adapter, (path) => this.showsHidden(path), (original) => {
      this.reconcileDeletion = original;
    }));
  }

  showsHidden(path) {
    return this.hiddenActive !== false && this.hiddenVisibility(path).shown;
  }

  hiddenVisibility(path) {
    return hiddenVisibility(path, this.showRules ?? [], this.app.vault.configDir, this.settings.showHidden);
  }

  hiddenDefaultSection(path) {
    if (!this.settings.showHidden) return null;
    const s = String(path);
    const slash = s.lastIndexOf('/');
    if (s.charCodeAt(slash + 1) !== 46) return null;
    if (slash > 0 && isHiddenPath(s.slice(0, slash))) return null;
    const name = slash < 0 ? s : s.slice(slash + 1);
    if (ruleSection(this.showRules ?? [], { path: s, name, folder: true }) === AGENT) return null;
    return this.settings.hiddenSection;
  }

  listedHidden(path) {
    if (!this.settings.showHidden) return null;
    const names = String(path).split('/');
    const first = names.findIndex((name) => name.startsWith('.'));
    if (first < 0) return null;
    const outer = names.slice(0, first + 1).join('/');
    return ruleSection(this.showRules ?? [], { path: outer, name: names[first], folder: true }) === AGENT ? outer : null;
  }

  syncHidden({ invalidate = true } = {}) {
    this.showRules = parseShowList(this.settings.hidden);
    if (invalidate) this.classifier?.invalidate();
    if (!this.hiddenSupported) return this.hiddenSync;
    this.watchWindow();
    this.hiddenSync = this.hiddenSync
      .then(() => this.reconcileHidden())
      .catch((error) => console.error('Orbit Split View: could not update hidden folders', error));
    return this.hiddenSync;
  }

  async reconcileHidden() {
    await reconcileHiddenOnAdapter(this, this.reconcileDeletion);
  }

  forgetHidden() {
    this.hiddenActive = false;
    if (!this.hiddenSupported || !this.reconcileDeletion) return;
    restoreHiddenOnUnload(this.app, this.reconcileDeletion);
  }

  async hiddenRootFolders() {
    try {
      const { folders } = await this.app.vault.adapter.list('/');
      return folders.map((path) => path.split('/').pop()).filter((name) => name.startsWith('.')).sort((a, b) => a.localeCompare(b));
    } catch {
      return [];
    }
  }

  async setHiddenFolder(path, choice) {
    const show = choice === 'default' ? null : choice !== 'hidden';
    const saved = await this.updateSettings({ hidden: linesForShow(this.settings.hidden, path, show) });
    if (!saved || choice === 'hidden') return;
    await this.hiddenSync;
    const folder = this.vaultItem(path);
    if (!folder) return;
    if (choice !== 'default') {
      if (this.classifier.sectionOf(folder) !== choice) await this.moveItems([folder], choice);
      return;
    }
    const named = (line) => isLiteralLineFor(line, path);
    if (!splitText(this.vaultText).some(named) && !this.settings.rules.some(named)) return;
    const others = sourcedLines(this.vaultText, this.settings.rules).filter((line) => !named(line.text));
    await this.moveItems([folder], ruleSection(parseRules(others), describe(folder)) ?? this.classifier.fallbackSection(folder));
  }

  hiddenChoice(path) {
    const line = ruleSection(this.showRules ?? [], { path, name: path.split('/').pop(), folder: true });
    if (!this.showsHidden(path)) return line === HUMAN || this.settings.showHidden ? 'hidden' : 'default';
    const section = this.sectionOfPath(path);
    return line !== AGENT && section === this.hiddenDefaultSection(path) ? 'default' : section;
  }

  sectionCounts() {
    const counts = { [AGENT]: 0, [HUMAN]: 0, hidden: 0 };
    for (const item of this.app.vault.getAllLoadedFiles()) {
      if (isRoot(item)) continue;
      const listed = item instanceof TFolder || this.classifier.isDisplayable(item);
      if (listed && isHiddenPath(item.path)) counts.hidden += 1;
      if (listed && item instanceof TFile) counts[this.classifier.sectionOf(item)] += 1;
    }
    return counts;
  }

  vaultItem(path) {
    const item = this.app.vault.getAbstractFileByPath(path);
    return item instanceof TFile || item instanceof TFolder ? item : null;
  }

  sectionOfPath(path) {
    const item = this.vaultItem(path);
    if (item) return this.classifier.sectionOf(item);
    return ruleSection(this.classifier.rules, { path, name: path.split('/').pop(), folder: true })
      ?? this.hiddenDefaultSection(path) ?? HUMAN;
  }

  addMenuItems(menu, files, source = null, leaf = null) {
    if (menu && typeof menu === 'object') menu._splitExplorerHandled = true;
    const t = getT();
    const items = files.filter((item) => (item instanceof TFile || item instanceof TFolder) && !isRoot(item));
    const own = (menuItem) => { menuItem.splitExplorerOwn = true; return menuItem; };
    if (this.splitActive) this.suite?.guardMenu?.(menu, items);
    const views = source === 'file-explorer-context-menu' ? this.explorerViews() : [];
    const view = source === 'file-explorer-context-menu'
      ? ((this.contextView && views.includes(this.contextView) ? this.contextView : null)
        ?? (leaf?.view && views.includes(leaf.view) ? leaf.view : null)
        ?? (views.includes(this.app.workspace.activeLeaf?.view) ? this.app.workspace.activeLeaf.view : null))
      : null;
    if (items.length === 1 && items[0] instanceof TFile && items[0].parent && view) {
      const parent = items[0].parent;
      menu.addItem((menuItem) => own(menuItem).setSection('action-primary').setTitle(t.newNoteHere).setIcon('square-pen')
        .onClick(() => view.createAbstractFile?.('file', parent, false)));
      menu.addItem((menuItem) => own(menuItem).setSection('action-primary').setTitle(t.newFolderHere).setIcon('folder-plus')
        .onClick(() => view.createAbstractFile?.('folder', parent, false)));
    }
    if (items.length === 1) {
      this.suite?.addSingleItemMenus?.(menu, items[0], own);
    }
    const tops = Boolean(this.refusalOf('move', items, undefined, { quiet: true }));
    if (items.length && !tops) {
      menu.addItem((menuItem) => own(menuItem)
        .setSection('action')
        .setTitle(items.length === 1 ? t.moveToMenu : t.moveManyToMenu(items.length))
        .setIcon('folder-input')
        .onClick(() => this.pickFolder(items)));
    }
    const archive = this.archivePath();
    const archivable = archive && !tops ? items.filter((item) => !inside(item.path, archive) && !inside(archive, item.path)) : [];
    if (archivable.length) {
      menu.addItem((menuItem) => own(menuItem)
        .setSection('action')
        .setTitle(t.archiveMenu)
        .setIcon('archive')
        .onClick(() => this.archiveItems(archivable)));
    }
    if (!this.splitActive) return;
    for (const section of SECTIONS) {
      const movable = items.filter((item) => this.classifier.sectionOf(item) !== section);
      if (movable.length === 0) continue;
      menu.addItem((menuItem) => menuItem
        .setSection('action')
        .setTitle(items.length === 1 ? t.moveTo[section] : t.moveManyTo[section](movable.length))
        .setIcon(ICONS[section])
        .onClick(() => this.moveItems(movable, section)));
    }
    const folder = items.length === 1 && items[0] instanceof TFolder ? items[0] : null;
    const section = folder ? this.classifier.revealSection(folder) : null;
    if (folder && this.classifier.visible(folder, section)) {
      for (const kind of KINDS) {
        if (!(this.classifier.masksOf(folder)[kind] & BIT[section])) continue;
        const on = this.reveals.has(`${kind}:${folder.path}`);
        menu.addItem((menuItem) => menuItem
          .setSection('action')
          .setTitle(on ? t.hideHere[kind] : t.showHere[kind])
          .setIcon(KIND_ICONS[kind])
          .onClick(() => this.revealIn(folder, kind, !on)));
      }
    }
    const { classifier } = this;
    const untagged = (item) => {
      const line = ruleKind(classifier.kinds, describe(item));
      return line === undefined ? classifier.kindOf(item.parent) : line;
    };
    for (const kind of KINDS) {
      const settable = items.filter((item) => classifier.kindOf(item) !== kind);
      if (settable.length) {
        menu.addItem((menuItem) => menuItem
          .setSection('action')
          .setTitle(items.length === 1 ? t.markMenu[kind] : t.markManyMenu[kind](settable.length))
          .setIcon(KIND_ICONS[kind])
          .onClick(() => this.markItems(settable, kind, true)));
      }
      const clearable = items.filter((item) => classifier.kindOf(item) === kind
        && (!isNote(item) || (classifier.tagKinds.get(item) === kind && untagged(item) !== kind)));
      if (clearable.length) {
        menu.addItem((menuItem) => menuItem
          .setSection('action')
          .setTitle(items.length === 1 ? t.unmarkMenu[kind] : t.unmarkManyMenu[kind](clearable.length))
          .setIcon('list-restart')
          .onClick(() => this.markItems(clearable, kind, false)));
      }
    }
    if (source === 'file-explorer-context-menu' && this.splitActive && this.isPanes() && view) {
      this.addPaneOptionsMenu(menu, view, own);
    }
  }

  async moveItems(items, section, type = 'move') {
    if (items.some((item) => !isNote(item)) && !this.mayWriteRules()) {
      this.noticeRefusal('protected');
      return null;
    }
    const change = this.beginChange();
    const moved = items.map((item) => ({ path: item.path, kind: kindOf(item), from: this.classifier.sectionOf(item) }));
    const notes = [];
    const rules = { vault: false, device: false };
    for (const item of items) {
      if (isNote(item)) notes.push(item);
      else this.moveByRule(item, section, rules);
    }
    this.saveRuleChanges(change, rules, items);
    await runBounded(notes, BULK_CONCURRENCY, (file) => this.moveNote(file, section, change));
    return this.endChange(change, { type, section, items: moved });
  }

  exclusive(task) {
    const run = (this.moveQueue ?? Promise.resolve()).then(async () => {
      this.dropping = true;
      try {
        return await task();
      } finally {
        this.dropping = false;
      }
    });
    this.moveQueue = run.catch(() => {});
    return run;
  }

  moveByRule(item, section, rules = { vault: false, device: false }) {
    const parent = this.classifier.fallbackSection(item);
    let device;
    if (this.settings.moves === 'vault') {
      const next = vaultRulesForMove(this.vaultText, this.settings.rules, describe(item), section, parent);
      if (next.text !== this.vaultText) {
        this.vaultText = next.text;
        rules.vault = true;
      }
      device = next.device;
    } else {
      device = linesForMove(this.settings.rules, describe(item), section, parent, ruleLinesOf(this.vaultText));
    }
    if (!sameLines(device, this.settings.rules)) {
      this.settings.rules = device;
      rules.device = true;
    }
    return rules;
  }

  moveNote(file, section, change = null) {
    const expect = this.classifier.inheritedSection(file) === section ? null : section;
    if (!this.classifier.pending.has(file) && this.classifier.propertySection(file) === expect) return Promise.resolve();
    const before = this.currentProperty(file);
    const value = expect ? { key: before?.key ?? this.settings.property, value: expect } : null;
    return this.writeProperty(file, value, { section, change });
  }

  writeProperty(file, value, { section = null, change = null, expected } = {}) {
    this.watchWindow();
    const expect = toSection(value?.value);
    const shown = section ?? expect ?? this.classifier.inheritedSection(file);
    const property = this.settings.property;
    this.setPending(file, shown, expect, value);
    const pending = this.classifier.pending.get(file);
    let before;
    const write = (this.writes.get(file) ?? Promise.resolve())
      .then(() => this.app.fileManager.processFrontMatter(file, (frontmatter) => {
        before = propertyEntry(frontmatter, property);
        if (expected !== undefined && !sameValue(before, expected)) throw new StalePreviewError(file.path);
        if (value && !compatibleProperty({ before: null, after: value }, property)) throw new Error('The section property name differs.');
        if (before && (!value || before.key !== value.key)) delete frontmatter[before.key];
        if (value) placeProperty(frontmatter, value.key, value.value, this.propertyOrder());
      }))
      .then(() => {
        if (!sameValue(before, value)) change?.properties.push({ kind: 'property', path: file.path, before, after: value });
        return true;
      })
      .catch((error) => {
        console.error('Orbit Split View: could not update properties', error);
        new Notice(error instanceof StalePreviewError ? getT().stalePlan : getT().writeFailed(file.path));
        if (this.classifier.pending.get(file) === pending) this.clearPending(file);
        if (change) change.failed = true;
        this.refresh();
        return false;
      })
      .finally(() => {
        if (this.writes.get(file) === write) this.writes.delete(file);
      });
    this.writes.set(file, write);
    return write;
  }

  currentProperty(file) {
    const pending = this.classifier.pending.get(file);
    if (pending && 'value' in pending) return pending.value;
    const cache = this.app.metadataCache.getFileCache(file);
    return cache ? propertyEntry(cache.frontmatter, this.settings.property) : undefined;
  }

  setPending(file, section, expect, value) {
    this.clearPending(file);
    const schedule = typeof window !== 'undefined' && typeof window.setTimeout === 'function' ? window.setTimeout : setTimeout;
    const timer = schedule(() => {
      if (this.classifier.pending.get(file)?.timer !== timer) return;
      this.classifier.pending.delete(file);
      this.classifier.forget(file, [file.parent]);
      this.relist([file]);
    }, PENDING_TIMEOUT);
    this.classifier.pending.set(file, { section, expect, value, timer });
    this.classifier.forget(file, [file.parent]);
  }

  clearPending(file) {
    const pending = this.classifier.pending.get(file);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.classifier.pending.delete(file);
  }

  assignCreated(file, section) {
    this.classifier.forget(file, [file.parent]);
    if (this.classifier.sectionOf(file) === section) return;
    if (!isNote(file) && !this.mayWriteRules()) return;
    const change = this.beginChange();
    const moved = [{ path: file.path, kind: kindOf(file), from: this.classifier.sectionOf(file) }];
    let write = Promise.resolve();
    if (isNote(file)) write = this.moveNote(file, section, change);
    else {
      const rules = this.moveByRule(file, section);
      this.saveRuleChanges(change, rules, [file]);
    }
    write.then(() => this.endChange(change, { type: 'create', section, items: moved }));
  }

  onVaultChange(file, name) {
    if (name === 'delete') {
      this.suite?.onFileDeleted?.(file);
      for (const pane of Object.keys(this.targets)) if (inside(this.targets[pane], file.path)) delete this.targets[pane];
    }
    if (this.unseen(file, name)) return;
    this.classifier.forget(file, [this.parentFolder(file.path)]);
  }

  unseen(file, name, oldPath = null) {
    if (!(file instanceof TFile) || this.classifier.isDisplayable(file)) return false;
    const count = (path) => this.parentFolder(path)?.children?.length ?? 0;
    if (name === 'create') return count(file.path) > 1;
    if (name === 'delete') return count(file.path) > 0;
    if (name === 'rename') return count(file.path) > 1 && (typeof oldPath !== 'string' || count(oldPath) > 0);
    return true;
  }

  parentFolder(path) {
    const parent = parentOf(path);
    const folder = parent ? this.vaultItem(parent) : this.app.vault.getRoot?.();
    return folder instanceof TFolder ? folder : null;
  }

  onMetadataChanged(file) {
    if (!isNote(file)) return;
    this.suite?.onNoteMetadata?.(file);
    const { classifier } = this;
    const known = classifier.properties.has(file);
    const before = classifier.properties.get(file);
    const after = classifier.propertySection(file);
    const pending = classifier.pending.get(file);
    if (pending && pending.expect === after) this.clearPending(file);
    const tagKnown = classifier.tagKinds.has(file);
    const tagBefore = classifier.tagKinds.get(file);
    const tagAfter = classifier.tagKindOf(file);
    const section = known ? before !== after : after !== null;
    const kind = tagKnown ? tagBefore !== tagAfter : tagAfter !== null;
    if (!section && !kind) return;
    classifier.forget(file, [file.parent]);
    this.relistSoon([file]);
  }

  onRename(file, oldPath) {
    if (typeof oldPath !== 'string') return;
    const carried = this.carriedRename(file, oldPath);
    if (file instanceof TFolder) this.noteCarry(oldPath, file.path);
    this.suite?.onFileRenamed?.(file);
    for (const pane of Object.keys(this.targets ?? {})) {
      const path = this.targets[pane];
      if (path && inside(path, oldPath)) this.targets[pane] = file.path + path.slice(oldPath.length);
    }
    const forget = () => {
      if (!this.unseen(file, 'rename', oldPath)) this.classifier.forget(file, [file.parent, this.parentFolder(oldPath)]);
    };
    if (carried) {
      forget();
      return;
    }
    if (oldPath.toLowerCase() === file.path.toLowerCase()) {
      if (file instanceof TFolder && this.scopes && !oldPath.includes('/')) {
        let changed = false;
        for (const pane of Object.keys(this.scopes)) if (this.scopes[pane] === oldPath) { this.scopes[pane] = file.path; changed = true; }
        if (changed) this.saveScopes();
      }
      if (file instanceof TFolder && this.reveals) this.renameReveals(oldPath, file.path);
      forget();
      return;
    }
    if (file instanceof TFolder && this.reveals) this.renameReveals(oldPath, file.path);
    if (file instanceof TFolder && this.scopes && oldPath && !oldPath.includes('/')) {
      let changed = false;
      for (const pane of Object.keys(this.scopes)) {
        if (this.scopes[pane] !== oldPath) continue;
        this.scopes[pane] = file.path.includes('/') ? '' : file.path;
        changed = true;
      }
      if (changed) this.saveScopes();
    }
    const own = [...(this.ownMoves ?? [])].some(({ from, to }) => inside(oldPath, from) && renamedPath(oldPath, from, to) === file.path);
    const echo = this.isPullEcho(oldPath, file.path);
    const locked = !this.mayWriteRules() || echo;
    const next = own || locked ? null : renameInRules(this.settings.rules, oldPath, file.path);
    const hidden = own || echo ? null : renameInRules(this.settings.hidden, oldPath, file.path);
    if (next) this.settings.rules = next;
    if (hidden) {
      this.settings.hidden = hidden;
      this.syncHidden();
    }
    if (own) {
      if (hidden) this.persistSettings();
      forget();
      return;
    }
    if (next || hidden) this.persistSettings();
    const text = locked || this.vaultText === null ? null : renameInRuleText(this.vaultText, oldPath, file.path);
    if (text !== null) this.writeVaultRules(text, this.vaultText, { allowMerge: true });
    if (next) this.classifier.setRules(this.allRules());
    forget();
    if (echo) return;
    this.recordRename(oldPath, file.path, { rewrote: Boolean(next) || text !== null, kept: file instanceof TFolder || isNote(file) });
  }

  recordRename(from, to, { rewrote, kept }) {
    return this.record({ type: 'rename', from, to }, {
      onlyIf: () => {
        if (!this.historyExists) return false;
        if (Array.isArray(this.historyCache)) {
          const others = this.historyCache.filter((entry) => entry?.device !== this.deviceId);
          if (shouldSuppressPulledRename(others, from, to)) return false;
        }
        return rewrote || (this.historyNames ? namesPath(this.historyNames, from) : kept);
      },
    });
  }

  noteCarry(from, to) {
    this.carried = this.carried ?? [];
    this.carried.push({ from, to });
    if (this.carryTimer) return;
    const schedule = typeof window !== 'undefined' && typeof window.setTimeout === 'function' ? window.setTimeout : setTimeout;
    this.carryTimer = schedule(() => {
      this.carryTimer = null;
      this.carried = [];
    }, 0);
  }

  carriedRename(file, oldPath) {
    const lower = oldPath.toLowerCase();
    return (this.carried ?? []).some(({ from, to }) => lower.startsWith(`${from.toLowerCase()}/`)
      && `${to}${oldPath.slice(from.length)}` === file.path);
  }

  allRules() {
    return sourcedLines(this.vaultText, this.settings.rules);
  }

  async readVaultRules(strict = false) {
    try {
      const { adapter } = this.app.vault;
      if (!(await adapter.exists(VAULT_RULES_FILE))) return null;
      return await adapter.read(VAULT_RULES_FILE);
    } catch (error) {
      if (strict) throw error;
      console.error('Orbit Split View: could not read .split-explorer', error);
      return this.vaultText;
    }
  }

  async loadVaultRules() {
    if (this.unloading) return;
    const text = await this.readVaultRules();
    if (this.unloading || text === this.vaultText) return;
    this.vaultText = text;
    this.persistedVaultText = text;
    this.noticeConflict();
    this.classifier.setRules(this.allRules());
    this.refresh();
    this.redrawSettings();
  }

  noticeConflict() {
    const conflicted = hasConflict(this.vaultText);
    if (conflicted && !this.vaultConflict) new Notice(getT().conflictNotice, 10e3);
    this.vaultConflict = conflicted;
  }

  writeVaultRules(text, expected, { allowMerge = false } = {}) {
    this.watchWindow();
    this.vaultText = text;
    this.noticeConflict();
    this.classifier.setRules(this.allRules());
    this.vaultWrite = this.vaultWrite.then(async () => {
      try {
        let toWrite = text;
        const disk = await this.readVaultRules(true);
        if (expected !== undefined && (disk ?? '') !== (expected ?? '')) {
          if (!allowMerge) throw new Error('The vault rules changed on disk. Reload before saving.');
          const merged = mergeRuleText(expected ?? '', text ?? '', disk ?? '');
          if (merged.conflict || merged.text === null) throw new Error('Concurrent changes to .split-explorer conflicted.');
          toWrite = merged.text;
          if (this.vaultText === text) {
            this.vaultText = merged.text;
            this.noticeConflict();
            this.classifier.setRules(this.allRules());
          }
        }
        await this.app.vault.adapter.write(VAULT_RULES_FILE, toWrite);
        this.persistedVaultText = toWrite;
        this.notifyGit();
        return true;
      } catch (error) {
        console.error('Orbit Split View: could not write .split-explorer', error);
        new Notice(getT().vaultWriteFailed);
        if (this.vaultText === text) {
          this.vaultText = await this.readVaultRules();
          this.noticeConflict();
          this.classifier.setRules(this.allRules());
          this.refresh();
        }
        return false;
      }
    });
    return this.vaultWrite;
  }

  async updateVaultRules(value) {
    if (this.vaultText === null && !value.trim()) return;
    const text = value.trim() ? `${value.replace(/\s+$/, '')}\n` : '';
    if (text === this.vaultText) return;
    const saved = await this.writeVaultRules(text, this.vaultText, { allowMerge: false });
    this.refresh();
    return saved;
  }

  async resolveConflict() {
    const change = this.beginChange();
    this.vaultText = withoutConflict(this.vaultText);
    this.saveRuleChanges(change, { vault: true });
    await this.endChange(change, { type: 'resolve' });
  }

  async shareDeviceRules() {
    if (this.settings.rules.length === 0) return;
    if (!this.mayWriteRules()) {
      this.noticeRefusal('protected');
      return false;
    }
    const change = this.beginChange();
    const items = this.app.vault.getAllLoadedFiles().filter((item) => !isRoot(item)).map(describe);
    const text = shareLines(this.vaultText, this.settings.rules, items);
    const saved = await this.writeVaultRules(text, change.vault, { allowMerge: true });
    if (!saved) return false;
    change.rules.push({ change: { kind: 'vault', before: change.vault, after: this.vaultText }, saved: Promise.resolve(true) });
    if (sameLines(this.settings.rules, change.device)) {
      this.settings.rules = [];
      change.rules.push({ change: { kind: 'device', before: change.device, after: [] }, saved: this.persistSettings() });
    }
    this.classifier.setRules(this.allRules());
    this.refresh();
    await this.endChange(change, { type: 'share' });
    return true;
  }

  saveRuleChanges(change, { vault = false, device = false, allowMerge = true } = {}, items = null) {
    if ((vault || device) && !this.mayWriteRules()) {
      this.vaultText = change.vault;
      this.settings.rules = [...change.device];
      vault = device = false;
      this.noticeRefusal('protected');
    }
    let destination = Promise.resolve(true);
    if (vault && (change.vault ?? '') !== (this.vaultText ?? '')) {
      const after = this.vaultText;
      destination = this.writeVaultRules(after, change.vault, { allowMerge });
      change.rules.push({ change: { kind: 'vault', before: change.vault, after }, saved: destination });
    }
    if (device && !sameLines(change.device, this.settings.rules)) {
      const after = [...this.settings.rules];
      change.rules.push({ change: { kind: 'device', before: change.device, after }, saved: this.persistSettings(destination) });
    }
    this.classifier.setRules(this.allRules());
    if (items) this.relist(items, { subtree: true });
    else this.refresh();
  }

  persistSettings(prerequisite = Promise.resolve(true)) {
    const saved = this.sanitize(this.settings);
    const dependent = this.settingsPending === true;
    this.settingsPending = true;
    const write = (this.settingsWrite ?? Promise.resolve(true)).then(async (previousSaved) => {
      try {
        if (dependent && !previousSaved) throw new Error('An earlier settings save failed. Retry the change.');
        if (!await prerequisite) throw new Error('The destination rules were not saved.');
        await this.saveData(saved);
        this.savedSettings = saved;
        return true;
      } catch (error) {
        console.error('Orbit Split View: could not save settings', error);
        new Notice(getT().settingsWriteFailed);
        if (sameValue(this.settings, saved)) {
          this.settings = this.sanitize(this.savedSettings);
          this.classifier.properties = new WeakMap();
          this.classifier.setRules(this.allRules());
          this.syncHidden();
          this.refresh();
        }
        return false;
      }
    }).finally(() => {
      if (this.settingsWrite === write) this.settingsPending = false;
    });
    this.settingsWrite = write;
    return write;
  }

  async updateSettings(change) {
    const { hidden, showHidden, layout, switcher } = this.settings;
    Object.assign(this.settings, change);
    this.settings = this.sanitize(this.settings);
    this.showRules = parseShowList(this.settings.hidden);
    this.classifier.properties = new WeakMap();
    this.classifier.setRules(this.allRules());
    const saved = await this.persistSettings();
    this.applyLanguage();
    this.refresh();
    if (!sameLines(hidden, this.settings.hidden) || showHidden !== this.settings.showHidden) await this.syncHidden({ invalidate: false });
    if (layout !== this.settings.layout) await this.applyLayout();
    else if (switcher !== this.settings.switcher && this.isPanes() && !this.splitOff) await this.ensurePanes();
    this.publishChange();
    return saved;
  }

  publishChange() {
    this.app.workspace?.trigger?.('orbit-split-view:changed');
    try {
      const { changeBus } = require('../runtime/change-bus');
      changeBus(this.app).publish('settings', { plugin: PLUGIN_ID });
    } catch (error) {
      this.report('warn', 'settings.publish', undefined, { error: errorInfo(error) });
    }
  }

  async saveSwitcherEdit(value, expected) {
    if (this.settings.switcher !== expected) {
      new Notice(getT().staleDraft);
      return false;
    }
    return this.updateSettings({ switcher: value });
  }

  async saveHiddenEdit(value, expected) {
    if (!sameLines(this.settings.hidden, expected)) {
      new Notice(getT().staleDraft);
      return false;
    }
    return this.updateSettings({ hidden: cleanLines(value.split('\n')) });
  }

  rulesOf(scope) {
    return scope === 'vault' ? this.vaultText : [...this.settings.rules];
  }

  async saveRulesEdit(scope, value, expected) {
    if (!sameValue(this.rulesOf(scope), expected)) {
      new Notice(getT().staleDraft);
      return false;
    }
    const change = this.beginChange();
    if (scope === 'vault') {
      const text = value.trim() ? `${value.replace(/\s+$/, '')}\n` : '';
      if ((this.vaultText ?? '') === text) return true;
      this.vaultText = text;
    } else this.settings.rules = cleanLines(value.split('\n'));
    this.saveRuleChanges(change, { [scope]: true, allowMerge: false });
    await this.endChange(change, { type: 'rules' });
    return !change.failed;
  }

  redrawSettings() {
    if (this.settingTab?.containerEl?.isShown?.()) this.settingTab.display();
  }

  loadDeviceId() {
    const saved = this.app.loadLocalStorage(DEVICE_KEY);
    if (typeof saved === 'string' && /^[0-9a-f]{6,16}$/.test(saved)) return saved;
    const bytes = new Uint8Array(8);
    window.crypto.getRandomValues(bytes);
    const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    this.app.saveLocalStorage(DEVICE_KEY, id);
    return id;
  }

  beginChange() {
    if (this.settings.history && this.historyExists !== true && !this.initialBaseline) {
      this.initialBaseline = this.captureState();
    }
    return {
      vault: this.vaultText,
      device: [...this.settings.rules],
      properties: [],
      rules: [],
      baseline: this.settings.history && this.historyExists !== true ? this.initialBaseline : null,
    };
  }

  async endChange(change, entry) {
    const changes = [];
    for (const rule of change.rules) {
      if (await rule.saved) changes.push(rule.change);
      else change.failed = true;
    }
    changes.push(...change.properties);
    const moves = change.paths ?? [];
    if (change.pathsFirst) changes.unshift(...moves);
    else changes.push(...moves);
    if (changes.length === 0) return null;
    if (change.baseline) await this.record({ type: 'snapshot', auto: 'first', state: change.baseline });
    const recorded = await this.record({ ...entry, changes });
    if (this.settings.history && !recorded) change.failed = true;
    return recorded;
  }

  captureState() {
    const properties = {};
    for (const file of this.app.vault.getMarkdownFiles()) {
      const value = this.currentProperty(file);
      if (value !== undefined && value !== null) properties[file.path] = value;
    }
    return { vault: this.vaultText, device: [...this.settings.rules], property: this.settings.property, properties };
  }

  currentState() {
    return {
      key: this.settings.property,
      vault: this.vaultText,
      device: [...this.settings.rules],
      property: (path) => {
        const file = this.vaultItem(path);
        return file && isNote(file) ? this.currentProperty(file) : undefined;
      },
      notes: () => this.app.vault.getMarkdownFiles().filter((file) => this.currentProperty(file)).map((file) => file.path),
      kind: (path) => this.kindAt(path),
    };
  }

  async record(entry, { onlyIf = null } = {}) {
    if (!this.settings.history) return null;
    this.watchWindow();
    const time = Math.max(Date.now(), (this.historyTime ?? 0) + 1);
    this.historyTime = time;
    const sequence = this.sequence++;
    const actorTag = this.historyActorField?.();
    let full = null;
    this.historyWrite = this.historyWrite
      .then(async () => {
        await this.historyBasis();
        if (entry.auto === 'first' && this.historyExists) return false;
        if (onlyIf && !onlyIf()) return false;
        this.historyClock = (this.historyClock ?? 0) + 1;
        const refs = Array.isArray(this.historyHeads) && this.historyHeads.length ? [...this.historyHeads] : [];
        full = {
          v: HISTORY_VERSION,
          id: `${time.toString(36)}-${this.deviceId}-${sequence.toString(36)}`,
          time: new Date(time).toISOString(),
          sequence,
          clock: this.historyClock,
          ...(refs.length ? { refs } : {}),
          device: this.deviceId,
          ...(actorTag ? { [actorTag.key]: actorTag.value } : {}),
          ...entry,
        };
        const path = historyFile(full, this.historyStore, this.historyPlace());
        await this.appendHistory(path, [JSON.stringify(full)]);
        this.historyExists = true;
        this.historyHeads = [full.id];
        if (!this.historyReadFailed && Array.isArray(this.historyCache)) {
          this.historyCache = insertSortedEntry(this.historyCache, full);
        }
        if (this.historyNames) namedPaths([full], this.historyNames);
        this.notifyGit();
        return true;
      })
      .catch((error) => {
        console.error('Orbit Split View: could not write the history', error);
        new Notice(getT().historyWriteFailed);
        this.historyFolder = null;
        this.historyCache = null;
        this.historyGeneration += 1;
        return false;
      });
    const saved = await this.historyWrite;
    if (saved) this.notifyHistoryViews();
    return saved ? full : null;
  }

  historyActorField() {
    return this.suite?.historyActorField?.() ?? null;
  }

  historyPlace() {
    return this.suite?.historyPlace?.() ?? 'log/explorer';
  }

  noteOwnHistoryDir(folder) {
    this.ownHistoryDirs = this.ownHistoryDirs ?? new Map();
    const until = Date.now() + OWN_HISTORY_WRITE_MS;
    for (let current = folder; current; current = parentOf(current)) {
      this.ownHistoryDirs.set(current, until);
    }
  }

  async onHistoryRaw(path) {
    const now = Date.now();
    if (this.ownHistoryDirs?.get(path) > now) return;
    const until = this.ownHistoryWrites?.get(path);
    if (until && until > now && await this.isOwnHistoryWrite(path)) return;
    this.historyChanged?.();
  }

  async isOwnHistoryWrite(path) {
    let stat;
    try {
      stat = await this.app.vault?.adapter?.stat?.(path);
    } catch {
      return false;
    }
    if (!stat) return true;
    const expected = this.historyTails?.get(path);
    return Number.isFinite(stat.size) && Number.isFinite(expected) && stat.size <= expected;
  }

  async appendHistory(path, lines) {
    const { adapter } = this.app.vault;
    this.historyTails = this.historyTails ?? new Map();
    this.ownHistoryWrites = this.ownHistoryWrites ?? new Map();
    const folder = parentOf(path);
    if (this.historyFolder !== folder) {
      this.noteOwnHistoryDir(folder);
      const parts = folder.split('/');
      for (let index = 1; index <= parts.length; index++) {
        const each = parts.slice(0, index).join('/');
        if (!(await adapter.exists(each))) await adapter.mkdir(each);
      }
      this.historyFolder = folder;
    }
    const stat = await adapter.stat(path);
    const size = Number.isFinite(stat?.size) ? stat.size : 0;
    let separator = '';
    if (stat && size !== this.historyTails.get(path)) {
      const previous = await adapter.read(path);
      separator = previous && !previous.endsWith('\n') ? '\n' : '';
    }
    const text = `${separator}${lines.join('\n')}\n`;
    this.historyTails.set(path, size + utf8Length(text));
    this.ownHistoryWrites.set(path, Date.now() + OWN_HISTORY_WRITE_MS);
    try {
      await adapter.append(path, text);
    } catch (error) {
      this.historyTails.delete(path);
      throw error;
    }
    this.ownHistoryWrites.set(path, Date.now() + OWN_HISTORY_WRITE_MS);
  }

  async findStore() {
    try {
      return (await this.suite?.findStore?.()) ?? null;
    } catch (error) {
      console.error('Orbit Split View: could not find the store', error);
      this.report('warn', 'history.store', undefined, { error: errorInfo(error) });
      return null;
    }
  }

  isHistoryPath(path) {
    return this.suite?.isHistoryPath?.(path) ?? false;
  }

  async historyFiles() {
    const { adapter } = this.app.vault;
    const files = [];
    const list = async (path) => ((await adapter.exists(path)) ? adapter.list(path) : { files: [], folders: [] });
    files.push(...(await list(HISTORY_DIR)).files);
    if (this.historyStore) {
      for (const month of (await list(`${this.historyStore}/${this.historyPlace()}`)).folders ?? []) files.push(...(await list(month)).files);
    }
    return files.filter((path) => path.endsWith('.jsonl'));
  }

  async hasHistory() {
    try {
      return (await this.historyFiles()).length > 0;
    } catch {
      return false;
    }
  }

  loadHistory() {
    if (this.historyCache) return Promise.resolve(this.historyCache);
    if (!this.historyLoading) {
      const generation = this.historyGeneration;
      this.historyLoading = this.readHistory(generation).finally(() => {
        this.historyLoading = null;
      });
    }
    return this.historyLoading;
  }

  async readHistory(generation) {
    const { adapter } = this.app.vault;
    const entries = [];
    let failed = false;
    let files = null;
    try {
      files = await this.historyFiles();
      for (const path of files) {
        const text = await adapter.read(path);
        const parsed = parseHistory(text);
        entries.push(...parsed);
        if (parsed.length !== splitText(text).filter((line) => line.trim()).length) failed = true;
      }
    } catch (error) {
      console.error('Orbit Split View: could not read the history', error);
      failed = true;
    }
    const sorted = sortEntries(entries.filter((entry) => entry.type !== 'moved'));
    this.historyReadFailed = failed;
    if (files && this.historyExists !== true) this.historyExists = files.length > 0;
    this.adoptHistoryBasis(sorted);
    if (!failed && generation === this.historyGeneration) this.historyCache = sorted;
    return sorted;
  }

  adoptHistoryBasis(sorted) {
    let maxClock = this.historyClock ?? 0;
    const referenced = new Set();
    for (const entry of sorted) {
      if (Number.isSafeInteger(entry.clock) && entry.clock > maxClock) maxClock = entry.clock;
      for (const pid of parentIdsOf(entry)) referenced.add(pid);
    }
    this.historyClock = maxClock;
    this.historyHeads = sorted.filter((e) => !referenced.has(e.id)).slice(0, 8).map((e) => e.id);
    this.historyNames = namedPaths(sorted);
    if (sorted.length) this.historyExists = true;
    this.historyBasisFresh = true;
  }

  async historyBasis() {
    if (this.historyBasisFresh) return;
    if (Array.isArray(this.historyCache)) this.adoptHistoryBasis(this.historyCache);
    else await this.loadHistory();
  }

  forgetHistory() {
    this.historyCache = null;
    this.historyGeneration += 1;
    this.notifyHistoryViews();
  }

  async tidyHistory() {
    try {
      await this.timed('history.tidy', async () => {
        await this.historyWrite;
        await this.pruneHistoryMonthly();
        await this.markMoved();
        await this.loadHistory();
      });
    } catch (error) {
      console.error('Orbit Split View: could not tidy the history', error);
      this.report('warn', 'history.tidy', undefined, { error: errorInfo(error) });
    }
  }

  async pruneHistoryMonthly() {
    const since = keptSince(new Date(), this.suite?.historyKeepMonths?.() ?? HISTORY_KEEP_MONTHS);
    if (this.app.loadLocalStorage?.(HISTORY_PRUNED_KEY) === since) return;
    await this.pruneHistory(since);
    this.app.saveLocalStorage?.(HISTORY_PRUNED_KEY, since);
  }

  async pruneHistory(since = keptSince(new Date(), this.suite?.historyKeepMonths?.() ?? HISTORY_KEEP_MONTHS)) {
    const { adapter } = this.app.vault;
    const own = (await this.historyFiles()).map((path) => ({ path, ...historyFileInfo(path) }))
      .filter((file) => file.device === this.deviceId);
    const old = own.filter((file) => file.month < since);
    if (old.length === 0) return;
    const named = [];
    for (const file of old) {
      named.push(...parseHistory(await adapter.read(file.path)).filter((entry) => entry.type === 'snapshot' && entry.name));
    }
    const newest = own.filter((file) => file.month >= since && (!this.historyStore || this.isHistoryPath(file.path)))
      .sort((a, b) => a.month.localeCompare(b.month)).pop()?.path
      ?? historyFile({ time: new Date().toISOString(), device: this.deviceId }, this.historyStore, this.historyPlace());
    if (named.length) await this.appendHistory(newest, named.map((entry) => JSON.stringify(entry)));
    for (const file of old) await adapter.remove(file.path);
    this.historyCache = null;
    this.report('info', 'history.pruned', undefined, { files: old.length, snapshots: named.length });
  }

  async markMoved() {
    await this.suite?.markMoved?.();
  }

  canUndo(entry) {
    if (!actionableEntry(entry) || !(UNDOABLE.has(entry.type) || entry.type === 'undo')) return false;
    return (entry.changes ?? []).some((change) => change.kind !== 'device' || entry.device === this.deviceId);
  }

  canRestore(entry) {
    return actionableEntry(entry) && entry.type !== 'rename';
  }

  async undo(entry) {
    const t = getT();
    if (!this.settings.history) { new Notice(t.historyOff); return; }
    const all = await this.loadHistory();
    if (this.historyReadFailed) { new Notice(t.historyBlocked); return; }
    const newer = entriesNewerThan(all, entry);
    const plan = planRevert([...newer, entry], new Set([entry.id]), this.currentState(), { device: this.deviceId });
    const summary = describeEntry(entry, new Map(all.map((item) => [item.id, item])), this.deviceId);
    if (plan.blocked) { new Notice(t.historyBlocked); return; }
    if (plan.refused?.length) { new Notice(t.undoRefused(formatList(plan.refused.map((item) => item.path), 5)), 10e3); return; }
    if (plan.changes.length === 0 && !plan.ops?.length) {
      new Notice(plan.skipped.length ? t.skipped(formatList(plan.skipped.map((item) => item.path), 5)) : t.alreadyThere);
      return;
    }
    if (!await this.applyPlan(plan, { type: 'undo', undoes: entry.id })) return;
    const skipped = plan.skipped.length ? `\n${t.skipped(formatList(plan.skipped.map((item) => item.path), 5))}` : '';
    new Notice(`${t.undid(summary)}${skipped}`, 8e3);
  }

  async undoLast() {
    const t = getT();
    if (!this.settings.history) { new Notice(t.historyOff); return; }
    const all = await this.loadHistory();
    if (this.historyReadFailed) { new Notice(t.historyBlocked); return; }
    const undone = undoneIds(all);
    const entry = all.find((item) => item.device === this.deviceId && UNDOABLE.has(item.type) && !undone.has(item.id) && this.canUndo(item));
    if (!entry) {
      new Notice(t.nothingToUndo);
      return;
    }
    await this.undo(entry);
  }

  async restore(entry) {
    const t = getT();
    if (!this.settings.history) { new Notice(t.historyOff); return; }
    const all = await this.loadHistory();
    if (this.historyReadFailed) { new Notice(t.historyBlocked); return; }
    const newer = entriesNewerThan(all, entry);
    if (!this.canRestore(entry) || newer.some((item) => !actionableEntry(item))) {
      new Notice(t.historyBlocked);
      return;
    }
    const current = this.currentState();
    const snapshot = entry.type === 'snapshot';
    const plan = snapshot
      ? planSnapshot(entry, movesOf(newer), current, { device: this.deviceId })
      : planRevert([...newer, entry], new Set([...newer, entry].map((item) => item.id)), current, { device: this.deviceId, force: true });
    if (plan.blocked) { new Notice(t.historyBlocked); return; }
    if (plan.refused?.length) { new Notice(t.undoRefused(formatList(plan.refused.map((item) => item.path), 5)), 10e3); return; }
    if (plan.changes.length === 0 && !plan.ops?.length) {
      new Notice(plan.skipped.length ? t.skipped(formatList(plan.skipped.map((item) => item.path), 5)) : t.alreadyThere);
      return;
    }
    const items = [];
    if (plan.ops?.length) items.push(t.confirmPaths(plan.ops.length));
    if (plan.changes.some((change) => change.kind === 'vault')) items.push(t.confirmVault);
    if (plan.changes.some((change) => change.kind === 'device')) items.push(t.confirmDevice);
    const notes = plan.changes.filter((change) => change.kind === 'property').length;
    if (notes) items.push(t.confirmNotes(notes));
    const time = formatTime(entry.time);
    const lines = [snapshot ? t.confirmSnapshot(time, entry.name ?? null) : t.confirmBefore(time)];
    if (plan.skipped.length) lines.push(t.confirmSkipped(plan.skipped.length));
    lines.push(t.confirmUndo);
    new ConfirmModal(this.app, {
      title: t.confirmTitle,
      lines,
      items,
      confirm: t.restore.replace(/…$/, ''),
      onConfirm: async () => {
        if (await this.applyPlan(plan, snapshot ? { type: 'restore', snapshot: entry.id } : { type: 'restore', before: entry.id })) {
          new Notice(t.restored);
        }
      },
    }).open();
  }

  async applyPlan(plan, entry) {
    const t = getT();
    if (plan.blocked) { new Notice(t.historyBlocked); return false; }
    if (plan.changes.some((item) => item.kind === 'vault' || item.kind === 'device') && !this.mayWriteRules()) {
      this.noticeRefusal('protected');
      return false;
    }
    return this.exclusive(async () => {
      await this.vaultWrite;
      await this.loadVaultRules();
      const current = this.currentState();
      if (plan.changes.some((item) => !sameValue(item.before, item.kind === 'vault' ? current.vault
        : item.kind === 'device' ? current.device : current.property(item.path)))
        || (plan.ops?.length && plan.ops.some((op) => !this.checkPlanOpValid(op)))) {
        new Notice(t.stalePlan);
        return false;
      }
      const change = this.beginChange();
      const noteItems = [];
      const rules = { vault: false, device: false };
      for (const item of plan.changes) {
        if (item.kind === 'vault') {
          this.vaultText = item.after ?? '';
          rules.vault = true;
        } else if (item.kind === 'device') {
          this.settings.rules = cleanLines(item.after);
          rules.device = true;
        } else if (item.kind === 'property') {
          const file = this.vaultItem(item.path);
          if (file && isNote(file)) noteItems.push({ file, after: item.after, before: item.before });
        }
      }
      this.saveRuleChanges(change, { ...rules, allowMerge: false });
      await runBounded(noteItems, BULK_CONCURRENCY, (item) => this.writeProperty(item.file, item.after, { change, expected: item.before }));
      if (plan.ops?.length) {
        const { kept } = await this.applyOps(plan.ops, change);
        if (kept.length) new Notice(t.keptFolders(formatList(kept, 5)), 8e3);
        await this.relinkMoves(change.paths);
      }
      const recorded = await this.endChange(change, entry);
      return !change.failed && (this.settings.history ? Boolean(recorded) : true);
    });
  }

  checkPlanOpValid(op) {
    const kind = (path) => this.kindAt(path);
    if (op.kind === 'mkdir') return !kind(op.path);
    if (op.kind === 'rmdir') return kind(op.path) === 'folder';
    if (op.kind === 'path') {
      const expect = op.folder ? 'folder' : 'file';
      return kind(op.from) === expect && !kind(op.to) && kind(parentOf(op.to)) === 'folder';
    }
    return false;
  }

  archivePath() {
    return this.settings.archive || null;
  }

  kindAt(path) {
    if (path === '') return 'folder';
    const { vault } = this.app;
    const item = typeof vault.getAbstractFileByPathInsensitive === 'function'
      ? vault.getAbstractFileByPathInsensitive(path) : vault.getAbstractFileByPath(path);
    if (item instanceof TFolder) return 'folder';
    return item instanceof TFile ? 'file' : null;
  }

  archiveItems(items) {
    const archive = this.archivePath();
    if (!archive) return null;
    const refusal = this.moveRefusal(items, archive, true);
    if (refusal) {
      this.noticeRefusal(refusal);
      return null;
    }
    return this.dropItems(items, archive, { section: this.splitActive ? this.sectionOfPath(archive) : null, archive: true, notify: true });
  }

  dropItems(items, target, { section = null, archive = false, notify = false } = {}) {
    return this.exclusive(() => this.timed('drop', () => this.runDrop(items, target, { section, archive, notify }),
      () => ({ items: items.length, target, archive })));
  }

  async askLifecycle(files) {
    try {
      const service = this.app.plugins?.plugins?.['orbit-identity']?.referencesService?.();
      if (typeof service?.intercept !== 'function') return 'native';
      return (await service.intercept('archive', files)) || 'native';
    } catch { return 'native'; }
  }

  async runDrop(items, target, { section, archive, notify }) {
    const t = getT();
    const files = items.filter((item) => (item instanceof TFile || item instanceof TFolder) && !isRoot(item));
    if (files.length === 0) return null;
    if (archive && (await this.askLifecycle(files)) !== 'native') return null;
    await Promise.all(this.writes.values());
    const plan = planDrop(files.map(describe), target, {
      archive: archive ? this.archivePath() : null,
      kind: (path) => this.kindAt(path),
      realPath: (path) => this.app.vault.getAbstractFileByPathInsensitive?.(path)?.path ?? null,
      children: (path) => {
        const folder = this.vaultItem(path);
        return folder instanceof TFolder ? folder.children.filter((child) => child instanceof TFile || child instanceof TFolder).map(describe) : [];
      },
      date: localDate(),
      label: t.archiveSuffix,
    });
    const change = this.beginChange();
    change.pathsFirst = true;
    const { kept } = await this.applyOps(plan.ops, change, { archive: Boolean(archive) });
    await this.relinkMoves(change.paths);
    const locked = !this.mayWriteRules();
    const rules = locked ? { vault: false, device: false } : this.followMoves(change.paths);
    const placed = plan.placed.map((item) => ({ ...item, file: this.vaultItem(item.to) }))
      .filter((item) => item.file && (item.to === item.path || change.paths.some((op) => op.kind === 'path' && op.to === item.to)));
    if (!rules.vault && !rules.device) this.classifier.forgetMany(placed.map((p) => p.file));
    if (!locked) this.pruneLines(change.paths, rules);
    const noteMoves = [];
    if (section) {
      for (const { file } of placed) {
        if (this.classifier.sectionOf(file) === section) continue;
        if (isNote(file)) noteMoves.push({ file, section });
        else if (!locked) this.moveByRule(file, section, rules);
      }
    }
    const notes = new Set();
    for (const { file } of placed) {
      if (isNote(file)) notes.add(file);
      else if (file instanceof TFolder && change.paths.some((op) => op.kind === 'path' && op.to === file.path)) {
        const walk = (folder) => folder.children.forEach((child) => (child instanceof TFolder ? walk(child) : isNote(child) && notes.add(child)));
        walk(file);
      }
    }
    for (const file of notes) {
      if (this.writes.has(file) || this.classifier.pending.has(file)) continue;
      const own = this.classifier.propertySection(file);
      if (own && this.classifier.inheritedSection(file) === own && !noteMoves.some((m) => m.file === file)) {
        noteMoves.push({ file, section: own });
      }
    }
    this.saveRuleChanges(change, rules, placed.map(({ file }) => file));
    await runBounded(noteMoves, BULK_CONCURRENCY, ({ file, section: targetSection }) => this.moveNote(file, targetSection, change));
    const recorded = await this.endChange(change, {
      type: 'drop',
      target,
      ...(archive ? { archive: true } : {}),
      ...(section ? { section } : {}),
      items: placed.map(({ path, to, file }) => ({ path, to, kind: kindOf(file) })),
    });
    if (plan.skipped.length) new Notice(t.notMoved(formatList(plan.skipped.map((item) => item.path), 5)), 8e3);
    if (kept.length) new Notice(t.keptFolders(formatList(kept, 5)), 8e3);
    const moved = change.paths.filter((op) => op.kind === 'path' || (archive && op.kind === 'rmdir')).length;
    if (notify && moved) this.noticeUndo(archive ? t.archivedDone(moved) : t.dropped(moved, target || t.vaultRoot), recorded);
    return recorded;
  }

  noticeUndo(message, entry) {
    if (!entry || typeof document === 'undefined') {
      new Notice(message, 5e3);
      return;
    }
    const content = document.createDocumentFragment();
    content.append(document.createTextNode(message));
    const button = document.createElement('button');
    button.className = 'split-explorer-notice-undo';
    button.textContent = getT().undo;
    content.append(button);
    const notice = new Notice(content, 8e3);
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      notice.hide?.();
      this.undo(entry);
    });
  }

  async applyOps(ops, change, { archive = false } = {}) {
    change.paths = change.paths ?? [];
    const kept = [];
    for (const op of ops) {
      try {
        if (op.kind === 'mkdir') {
          const there = this.kindAt(op.path);
          if (there === 'folder') continue;
          if (there || await this.app.vault.adapter.exists(op.path)) throw new Error(`${op.path} is taken.`);
          await this.app.vault.createFolder(op.path);
          change.paths.push({ kind: 'mkdir', path: op.path });
        } else if (op.kind === 'rmdir') {
          if (await this.removeEmptyFolder(op.path)) change.paths.push({ kind: 'rmdir', path: op.path, ...(op.into ? { into: op.into } : {}) });
          else if (this.kindAt(op.path) === 'folder') kept.push(op.path);
        } else if (op.kind === 'path') {
          await this.moveOnDisk(op, { archive });
          change.paths.push({ kind: 'path', from: op.from, to: op.to, folder: op.folder });
        }
      } catch (error) {
        console.error('Orbit Split View: could not move', op, error);
        this.report('error', 'move.failed', undefined, { op: op.kind, path: op.from ?? op.path, to: op.to, error: errorInfo(error) });
        new Notice(getT().moveFailed(op.from ?? op.path), 10e3);
        change.failed = true;
        return { kept, ok: false };
      }
    }
    return { kept, ok: true };
  }

  async moveOnDisk({ from, to, folder }, { archive = false } = {}) {
    const item = this.vaultItem(from);
    if (!item || (item instanceof TFolder) !== folder) throw new Error(`${from} is no longer there.`);
    if (this.kindAt(to) || await this.app.vault.adapter.exists(to)) throw new Error(`${to} is taken.`);
    if (this.kindAt(parentOf(to)) !== 'folder') throw new Error(`${parentOf(to)} is missing.`);
    const archiveRoot = this.archivePath();
    const archivingInto = Boolean(archiveRoot && inside(to, archiveRoot) && !inside(from, archiveRoot));
    const preserveLinks = !(archive || archivingInto);
    const own = { from, to };
    this.ownMoves = this.ownMoves ?? new Set();
    this.ownMoves.add(own);
    try {
      await moveVaultItem(this.app, item, to, { preserveLinks });
      const until = Date.now() + 10e3;
      const delay = typeof window !== 'undefined' && typeof window.setTimeout === 'function' ? window.setTimeout : setTimeout;
      while (item.path !== to) {
        if (Date.now() > until) throw new Error(`${to} did not appear.`);
        await new Promise((resolve) => delay(resolve, 50));
      }
    } finally {
      this.ownMoves.delete(own);
    }
  }

  async removeEmptyFolder(path) {
    const folder = this.vaultItem(path);
    if (!(folder instanceof TFolder) || folder.children.length) return false;
    return removeEmptyFolderOnDisk(this.app, folder, path);
  }

  async relinkMoves(paths = []) {
    const moves = paths.filter((op) => op.kind === 'path');
    if (moves.length === 0) return;
    const forward = (path) => moves.reduce((current, op) => renamedPath(current, op.from, op.to), path);
    const notes = new Map();
    for (const op of moves) {
      const now = forward(op.to), item = this.vaultItem(now);
      const add = (file) => {
        if (!isNote(file) || notes.has(file.path)) return;
        const traced = traceOps(moves, file.path);
        if (traced.path) notes.set(file.path, traced.path);
      };
      if (item instanceof TFolder) {
        const walk = (folder) => folder.children.forEach((child) => (child instanceof TFolder ? walk(child) : add(child)));
        walk(item);
      } else if (item) add(item);
    }
    const exists = (path) => this.kindAt(path) !== null;
    let slice = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (const [path, before] of notes) {
      const file = this.vaultItem(path);
      if (!(file instanceof TFile) || parentOf(path) === parentOf(before) || !this.mayLinkRelatively(file)) continue;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - slice > YIELD_MS) {
        const delay = typeof window !== 'undefined' && typeof window.setTimeout === 'function' ? window.setTimeout : setTimeout;
        await new Promise((resolve) => delay(resolve, 0));
        slice = typeof performance !== 'undefined' ? performance.now() : Date.now();
      }
      try {
        const text = await this.app.vault.cachedRead(file);
        if (relinkMoved(text, before, path, { exists, moved: forward }) === text) continue;
        await this.app.vault.process(file, (current) => relinkMoved(current, before, path, { exists, moved: forward }));
      } catch (error) {
        console.error('Orbit Split View: could not update the links of', path, error);
        this.report('warn', 'relink.failed', undefined, { path, error: errorInfo(error) });
      }
    }
  }

  mayLinkRelatively(file) {
    const cache = this.app.metadataCache?.getFileCache?.(file);
    if (!cache) return true;
    const markdown = (entry) => typeof entry?.original === 'string' && /^!?\[(?!\[)/.test(entry.original) && entry.original.includes('](');
    return [...(cache.links ?? []), ...(cache.embeds ?? [])].some(markdown);
  }

  apiSection(path) {
    if (typeof path !== 'string') return null;
    const clean = path.replace(/^\/+|\/+$/g, '');
    if (!clean) return HUMAN;
    if (/[\\\x00-\x1f]/.test(clean) || !clean.split('/').every((part) => part && part !== '.' && part !== '..')) return null;
    const item = this.vaultItem(clean);
    if (item) return this.classifier.sectionOf(item);
    const own = ruleSection(this.classifier.rules, { path: clean, name: clean.split('/').pop(), folder: false });
    if (own) return own;
    let folder = parentOf(clean);
    while (folder && !(this.vaultItem(folder) instanceof TFolder)) {
      const rule = ruleSection(this.classifier.rules, { path: folder, name: folder.split('/').pop(), folder: true });
      if (rule) return rule;
      folder = parentOf(folder);
    }
    return folder ? this.classifier.sectionOf(this.vaultItem(folder)) : (this.hiddenDefaultSection(clean) ?? HUMAN);
  }

  followMoves(paths = []) {
    const rules = { vault: false, device: false };
    for (const op of paths) {
      const from = op.kind === 'path' ? op.from : op.kind === 'rmdir' ? op.path : null;
      const to = op.kind === 'path' ? op.to : op.kind === 'rmdir' ? op.into : null;
      if (!from || !to) continue;
      const lines = renameInRules(this.settings.rules, from, to);
      if (lines) {
        this.settings.rules = lines;
        rules.device = true;
      }
      const text = this.vaultText === null ? null : renameInRuleText(this.vaultText, from, to);
      if (text !== null) {
        this.vaultText = text;
        rules.vault = true;
      }
    }
    if (rules.vault || rules.device) this.classifier.setRules(this.allRules());
    return rules;
  }

  pruneLines(paths = [], rules = { vault: false, device: false }) {
    const targets = paths.map((op) => (op.kind === 'path' ? op.to : op.kind === 'rmdir' ? op.into : null)).filter(Boolean);
    for (const path of targets) {
      const item = this.vaultItem(path);
      if (!item) continue;
      const own = describe(item), fallback = this.classifier.fallbackSection(item);
      const section = (lines) => ruleSection(parseRules(lines), own) ?? fallback;
      const vault = splitText(this.vaultText), device = [...this.settings.rules];
      const all = [...vault, ...device];
      const named = (line) => isLiteralLineFor(line, path);
      if (!all.some(named)) continue;
      const without = [...vault.filter((line) => !named(line)), ...device.filter((line) => !named(line))];
      if (section(without) !== section(all)) continue;
      if (vault.some(named)) {
        this.vaultText = joinText(vault.filter((line) => !named(line)), this.vaultText);
        rules.vault = true;
      }
      if (device.some(named)) {
        this.settings.rules = device.filter((line) => !named(line));
        rules.device = true;
      }
      this.classifier.setRules(this.allRules());
    }
    return rules;
  }

  applyLanguage() {
    const before = getT();
    setLanguage(this.suite?.suiteLanguage?.() ?? (this.settings.language === 'auto' ? moment?.locale() : this.settings.language));
    const changed = getT() !== before;
    if (changed) this.relabelCommands();
    return changed;
  }

  async onExternalSettingsChange() {
    await this.settingsWrite;
    let data;
    try {
      data = await this.loadData();
    } catch (error) {
      console.error('Orbit Split View: could not read the settings', error);
      return;
    }
    const next = this.sanitize(data);
    if (sameValue(next, this.settings) && sameValue(next, this.savedSettings)) return this.finishSetUpWithTeamSettings();
    const before = this.settings;
    this.settings = next;
    this.savedSettings = this.sanitize(next);
    this.showRules = parseShowList(next.hidden);
    this.classifier.properties = new WeakMap();
    this.classifier.setRules(this.allRules());
    this.applyLanguage();
    if (before.layout !== next.layout || before.switcher !== next.switcher) this.updateSplit(true);
    else this.refresh();
    if (!sameLines(before.hidden, next.hidden) || before.showHidden !== next.showHidden) this.syncHidden({ invalidate: false });
    this.publishChange();
    this.redrawSettings();
    await this.finishSetUpWithTeamSettings();
  }

  async finishSetUpWithTeamSettings() {
    if (!this.setUpAwaitsTeamSettings) return;
    this.setUpAwaitsTeamSettings = false;
    if (this.firstRun || this.unloading) return;
    await this.ensuring;
    if (this.unloading || !this.isPanes() || this.splitOff || this.agentLeaves().length === 0) return;
    await this.ensurePanes();
  }

  promptSnapshot() {
    if (!this.settings.history) {
      new Notice(getT().historyOff);
      return;
    }
    new SnapshotModal(this.app, (name) => this.saveSnapshot(name)).open();
  }

  async saveSnapshot(name) {
    if (!this.settings.history) { new Notice(getT().historyOff); return false; }
    await Promise.all([...this.writes.values(), this.vaultWrite, this.settingsWrite]);
    const saved = await this.record({ type: 'snapshot', ...(name ? { name } : {}), state: this.captureState() });
    if (saved) new Notice(getT().savedSplit);
    return Boolean(saved);
  }

  renderEntries(add, shown, all) {
    const t = getT();
    const byId = new Map(all.map((entry) => [entry.id, entry]));
    const undone = undoneIds(all);
    for (const entry of shown) {
      const actor = this.suite?.entryActorName?.(entry) || t.device(entry.device);
      const details = [formatTime(entry.time), entry.device === this.deviceId ? `${actor} (${t.thisDevice})` : actor];
      if (undone.has(entry.id)) details.push(t.undone);
      const setting = add((row) => row
        .setName(actionableEntry(entry) ? describeEntry(entry, byId, this.deviceId) : t.entry.unknown)
        .setDesc(details.join(' · ')));
      setting.settingEl.addClass('split-explorer-entry');
      if (this.canUndo(entry) && !undone.has(entry.id)) {
        const redo = entry.type === 'undo';
        setting.addButton((button) => {
          button.setButtonText(redo ? t.redo : t.undo).setDisabled(!this.settings.history).onClick(() => this.undo(entry));
          setTooltip?.(button.buttonEl, redo ? t.redoTip : t.undoTip);
        });
      }
      if (this.canRestore(entry)) {
        setting.addButton((button) => {
          button.setButtonText(t.restore).setDisabled(!this.settings.history).onClick(() => this.restore(entry));
          setTooltip?.(button.buttonEl, entry.type === 'snapshot' ? t.restoreSnapshotTip : t.restoreTip);
        });
      }
    }
  }

  nudgeGit() {
    if (this.suite?.syncsGit?.()) return;
    nudgeGitPlugin(this.app);
  }

  watchWindow() {
    if (typeof window !== 'undefined' && window.activeWindow && window.activeWindow !== window) this.gitTimerAway = true;
  }

  settleGit() {
    if (!this.gitTimerAway) return;
    this.gitTimerAway = false;
    this.nudgeGit();
  }

  gitState() {
    if (this.app.plugins?.getPlugin?.(GIT_PLUGIN)) return 'on';
    return this.app.plugins?.manifests?.[GIT_PLUGIN] ? 'off' : 'missing';
  }

  async hasUnionLine() {
    try {
      const { adapter } = this.app.vault;
      if (!(await adapter.exists(GIT_ATTRIBUTES))) return false;
      return splitText(await adapter.read(GIT_ATTRIBUTES)).some((line) => /^\s*\/?\.split-explorer\s+(?:.*\s)?merge=union(?:\s|$)/.test(line));
    } catch {
      return false;
    }
  }

  async addUnionLine() {
    const { adapter } = this.app.vault;
    try {
      if (await this.hasUnionLine()) return;
      const text = (await adapter.exists(GIT_ATTRIBUTES)) ? await adapter.read(GIT_ATTRIBUTES) : '';
      const lines = splitText(text);
      lines.push('# Orbit Split View: keep the rule lines from both sides when two devices change them.', UNION_LINE);
      await adapter.write(GIT_ATTRIBUTES, joinText(lines, text));
      this.notifyGit();
    } catch (error) {
      console.error('Orbit Split View: could not update .gitattributes', error);
      new Notice(getT().unionFailed);
    }
  }

  iconic() {
    this.iconicState = this.iconicState ?? { manager: null, unwrap: null };
    return attachIconicPlugin(this.app, this.iconicState, (info, unloading) => {
      for (const [view, { repaint }] of this.iconicWatches) {
        if (unloading) this.paintIconic(view, info, true);
        else repaint();
      }
    });
  }

  paintIconic(view, info = this.iconic(), unloading = false) {
    paintIconicView(view, info, unloading);
  }

  watchIconic(view) {
    observeIconicView(this.app, view, this.iconicWatches, (targetView) => this.paintIconic(targetView));
  }
}

module.exports = {
  OWN_HISTORY_WRITE_MS,
  PULL_ECHO_DRAIN_MS,
  PULL_IN_FLIGHT_MAX_MS,
  SLOW_TASK_REPORT_MS,
  SplitExplorerCorePlugin,
};
