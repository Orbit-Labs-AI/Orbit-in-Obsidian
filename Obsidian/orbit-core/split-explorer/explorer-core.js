'use strict';

const { Menu, Notice, Plugin, TFile, TFolder, debounce, moment, normalizePath, setIcon, setTooltip } = require('obsidian');
const {
  AGENT, AGENT_VIEW, BIT, BULK_CONCURRENCY, CORE_MENU_SOURCES, CORE_VIEW, DEVICE_KEY,
  GIT_ATTRIBUTES, GIT_PLUGIN, HISTORY_DIR, HISTORY_KEEP_MONTHS, HISTORY_VERSION, HOVER_OPEN_MS,
  HUMAN, ICONS, KINDS, KIND_ICONS, MIDDLE_VIEW, PENDING_TIMEOUT, PLUGIN_ID, RELIST_MS,
  REVEALS_KEY, SCOPE_KEY, SECTIONS, SET_UP_KEY, SORT_ORDERS, SPLIT_OFF_KEY, UNDOABLE,
  UNIFIED_KEY, UNION_LINE, VAULT_EVENTS, VAULT_RULES_FILE, YIELD_MS,
  cancelTimeout, createDetachedDiv, runBounded, scheduleTimeout,
} = require('./constants');
const {
  CORE_DEFAULTS, addMenuItem, cleanLines, errorInfo, isHiddenPath, localDate, nowMs,
  safeVaultPath, sameLines, sameValue, sanitizeCoreSettings, setDomFlag, setDomTip,
} = require('./settings-core');
const { getT, setLanguage, prepareKitText } = require('./strings-core');
const { t: translate } = require('../runtime/i18n');
const {
  hasConflict, isLiteralLineFor, joinText, kindRulesFor, linesForMove, mergeRuleText,
  newestFirst, parseRules, parseSwitcher, renameInRuleText, renameInRules, ruleKind,
  ruleLinesOf, ruleSection, shareLines, sourcedLines, splitText, vaultRulesForMove, withoutConflict,
} = require('./rules');
const { hiddenVisibility, linesForShow, parentOf, parseShowList } = require('./hidden');
const { checkOp, inside, movesOf, outermostItems, planDrop, relinkMoved, linkSources, traceOps } = require('./disk-move');
const {
  actionableEntry, compatibleProperty, describeEntry, entriesNewerThan, formatList, formatTime,
  historyFile, historyFileInfo, insertSortedEntry, keptSince, namedPaths, namesPath,
  laterNames, parentIdsOf, parseHistory, planRevert, planSnapshot, renamedPath, shouldSuppressPulledRename,
  sortEntries, undoneIds,
} = require('./history');
const {
  CORE_PROPERTY_ORDER, Classifier, describe, describeFast, isNote, isRoot, kindOf,
  placeProperty, propertyEntry, propertyValue, setKindTag, tagKindOf, toSection, typeOf,
} = require('./classifier');
const {
  adapterSupported, attachIconicPlugin, expandAllNonBlocking, folderPicker, installHiddenAdapter,
  moveVaultItem, nudgeGitPlugin, observeIconicView, paintIconicView, patchCoreRevealCommand, processVaultRules,
  patchExplorerPrototype, reconcileHiddenOnAdapter, removeEmptyFolderOnDisk, restoreHiddenOnUnload,
  watchFileManagerCreation, watchPluginEnable, watchTreeSearch, wrapMethod,
} = require('./obsidian-hooks');
function ensureKitStyles(target, layer) {
  const rt = require('../ui/kit-styles-runtime');
  rt.registerKitLayer('explorer', [() => require('../styles/split-explorer.css')]);
  return rt.ensureKitStyles(target, layer);
}

const PRUNED_KEY = 'split-explorer-history-pruned';
const NEW_ITEMS = [
  ['actionNewNote', 'newNoteHere', 'square-pen', 'file'],
  ['actionNewFolder', 'newFolderHere', 'folder-plus', 'folder'],
];
const utf8Len = typeof TextEncoder === 'function' ? ((e) => (s) => e.encode(s).length)(new TextEncoder()) : (s) => String(s).length;
const isItem = (i) => (i instanceof TFile || i instanceof TFolder) && !isRoot(i);
const refusalKind = (r) => (typeof r === 'string' ? r : r?.kind ?? null);
const PULL_LIMIT_MS = 60e3;
const cssEsc = (s) => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&'));
const clampScroll = (el, dx) => Math.max(0, Math.min(Math.max(0, (Number(el.scrollWidth) || 0) - (Number(el.clientWidth) || 0)), (Number(el.scrollLeft) || 0) + dx));
const itemsOf = (d) => (d?.type === 'file' || d?.type === 'folder' ? (d.file ? [d.file] : []) : d?.type === 'files' ? d.files ?? [] : []);
const walkNotes = (i, fn) => {
  if (i instanceof TFolder) i.children.forEach((c) => walkNotes(c, fn));
  else if (isNote(i)) fn(i);
};
const initLeaf = (l) => {
  if (typeof l?.view?.sort === 'function') {
    l.view.sort();
    l.view.tree?.loadFolds?.();
  }
};
const canRestore = (e) => actionableEntry(e) && e.type !== 'rename';
const targetEl = (t) => (!t ? null : typeof t.closest === 'function' ? t : typeof t.parentElement?.closest === 'function' ? t.parentElement : null);
const modals = () => require('./modals');
const wireBtn = (el, icon, fn) => {
  setIcon(el, icon);
  el.addEventListener('click', fn);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fn(e);
    }
  });
};

function syncClass(set, next, cls) {
  for (const el of next) {
    set.add(el);
    el.addClass?.(cls);
  }
  for (const el of set) {
    if (!next.has(el)) {
      el.removeClass?.(cls);
      set.delete(el);
    }
  }
}

class StalePreviewError extends Error {
  constructor(p) {
    super(`The section property of ${p} changed after the preview.`);
    this.name = 'StalePreviewError';
  }
}

class ItemChanged extends Error {
  constructor(path) {
    super(`${path} is not the item that was picked.`);
    this.path = path;
  }
}

class StaleRulesPull extends Error {}

class WriteRefused extends Error {
  constructor(reason) {
    super('Write refused.');
    this.reason = reason;
  }
}

function requireChange(reason) {
  if (reason) throw new WriteRefused(reason);
}

class SplitExplorerCorePlugin extends Plugin {
  constructor(app, manifest) {
    super(app, manifest);
    for (const k of [
      'suite', 'vaultText', 'persistedVaultText', 'historyCache', 'historyNames', 'historyStore',
      'historyExists', 'historyLoading', 'sectionLayout', 'contextView', 'contextTimer', 'splitSignature',
      'dragSection', 'headerClick', 'relistTimer', 'paneCache', 'hover', '_hiddenExtList', '_hiddenExtSet',
    ]) this[k] = null;
    for (const k of 'writes historyTails ownHistoryWrites viewHooks rows modeButtons rowObservers iconicWatches switcherMeasures dirtyFolders'.split(' ')) this[k] = new Map();
    for (const k of 'ownMoves historyViews markedPaneGroups reveals relisting'.split(' ')) this[k] = new Set();
    for (const k of 'historyHeads pulls localizedCommands carried'.split(' ')) this[k] = [];
    this.agentViews = new WeakSet();
    this.middleViews = new WeakSet();
    this.created = new WeakMap();
    this.settings = this.sanitize(undefined);
    this.savedSettings = this.sanitize(undefined);
    this.settingsWrite = this.vaultWrite = Promise.resolve(true);
    this.historyWrite = this.moveQueue = Promise.resolve();
    this.historyGeneration = this.historyClock = this.sequence = this.historyTime = this.sortVersion = 0;
    this.historyBasisFresh = this.splitActive = this.patched = this.gitTimerAway = false;
    this.pendingWork = 0;
    this.middleOpen = true;
    this.modes = { upper: {}, middle: {}, agent: {} };
    this.targets = {};
    this.scopes = {};
    this.lastPane = 'upper';
    this.historyChanged = this.notifyGit = () => {};
  }

  defaults() { return CORE_DEFAULTS; }
  sanitize(saved) { return sanitizeCoreSettings(saved); }
  startup() { return require('../runtime/startup').startupScheduler(this.app); }
  frameOf(t) { return require('../runtime/visibility').windowOf(t); }
  allRules() { return sourcedLines(this.vaultText, this.settings.rules); }
  get sections() { return (this.sectionLayout ??= new (require('./sections').SectionLayout)(this, { strings: getT })); }
  get agentFolded() { return this.sections.isFolded(AGENT); }
  set agentFolded(f) { if (f) this.sections.folded.add(AGENT); else this.sections.folded.delete(AGENT); }
  fail(tag, msg, err, data, lvl = 'error') {
    console.error(`Orbit Split View: ${msg}`, err);
    this.report(lvl, tag, undefined, { ...data, error: errorInfo(err) });
  }

  async onload() {
    this.lifetime = new AbortController();
    this.register(() => this.lifetime.abort());
    const ls = (k) => this.app.loadLocalStorage(k);
    const ss = (k, v) => this.app.saveLocalStorage(k, v);
    const su = ls(SET_UP_KEY);
    this.firstRun = su === 'pending' || (su == null && ls(DEVICE_KEY) == null);
    if (this.firstRun && su !== 'pending') ss(SET_UP_KEY, 'pending');
    const savedId = ls(DEVICE_KEY);
    if (typeof savedId === 'string' && /^[0-9a-f]{6,16}$/.test(savedId)) {
      this.deviceId = savedId;
    } else {
      const bs = new Uint8Array(8);
      window.crypto.getRandomValues(bs);
      ss(DEVICE_KEY, (this.deviceId = Array.from(bs, (b) => b.toString(16).padStart(2, '0')).join('')));
    }
    const importChoice = (key, legacy) => {
      const value = ls(key);
      if (value != null) return value;
      const old = ls(legacy);
      if (old != null) ss(key, old);
      return old;
    };
    const sc = importChoice(SCOPE_KEY, 'split-explorer-scopes');
    const rv = ls(REVEALS_KEY);
    this.scopes = {};
    for (const p of ['upper', 'middle']) {
      if (sc?.[p] === '' || (typeof sc?.[p] === 'string' && !sc[p].includes('/') && safeVaultPath(sc[p]))) this.scopes[p] = sc[p];
    }
    this.splitOff = importChoice(SPLIT_OFF_KEY, 'split-explorer-split-off') === '1';
    this.reveals = new Set(Array.isArray(rv) ? rv.filter((k) => typeof k === 'string' && /^(?:record|audit):/.test(k)) : []);
    this.unified = ls(UNIFIED_KEY) === '1';
    this.classifier = this.createClassifier();
    this.api = Object.freeze({
      version: 3,
      isLoaded: () => this._loaded !== false,
      deviceId: () => this.deviceId,
      isSplitActive: () => this.splitActive,
      inheritedWorkspace: (file) => (this.settings.property === 'workspace' ? this.classifier.inheritedSection(file) : null),
      sectionOf: (p) => this._classifyPath(p, true),
      isRecord: (p) => {
        const s = this._classifyPath(p, false);
        return s ? s.kind === 'record' : null;
      },
      kindOf: (p) => this._classifyPath(p, false)?.kind ?? null,
      paneFolders: () => (!this.isPanes() || !this.splitActive ? null : {
        upper: this.paneFolders('upper').map((e) => e.folder.path),
        middle: this.paneFolders('middle').map((e) => e.folder.path),
        agent: this.app.vault.getRoot().children
          .filter((i) => i instanceof TFolder && !isHiddenPath(i.path) && this.classifier.sectionOf(i) === AGENT)
          .map((f) => f.path)
          .sort((a, b) => a.localeCompare(b)),
      }),
    });
    this.historyChanged = debounce(() => this.notifyHistoryViews(), 200, true);
    this.notifyGit = debounce(() => this.nudgeGit(), 1000, true);
    this.reloadVaultRules = debounce(() => this.loadVaultRules(), 100, true);
    this.applyLanguage();
    this.registerView(AGENT_VIEW, (l) => this.createPaneView(l, AGENT));
    this.registerView(MIDDLE_VIEW, (l) => this.createPaneView(l, 'middle'));
    this.registerCommands();
    const { readPluginData, hasUnreadableData } = require('../runtime/plugin-data');
    const [{ data: saved, state }, vaultText, store] = await Promise.all([readPluginData(this), this.readVaultRules(), this.findStore()]);
    this.settingsUnreadable = state === 'unreadable' || (state === 'missing' && await hasUnreadableData(this));
    if (this.unloading || this.lifetime.signal.aborted) return;
    this.setUpAwaitsTeamSettings = Boolean(this.firstRun) && saved == null;
    this.settings = this.sanitize(saved);
    this.savedSettings = this.sanitize(this.settings);
    this.applyLanguage();
    this.vaultText = this.persistedVaultText = vaultText;
    this.vaultConflict = hasConflict(vaultText);
    this.historyStore = store;
    this.classifier.setRules(this.allRules());
    this.suite?.onLoad?.();
    const adapter = this.app.vault.adapter;
    this.showRules = parseShowList(this.settings.hidden);
    this.hiddenActive = true;
    this.hiddenSync = Promise.resolve();
    this.hiddenSupported = adapterSupported(adapter);
    if (this.hiddenSupported) {
      this.register(installHiddenAdapter(adapter, (p) => this.showsHidden(p), (o) => { this.reconcileDeletion = o; }));
    }
    const { SplitExplorerSettingTab } = require('./settings-tab');
    this.settingTab = new SplitExplorerSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
    this.startup().schedule(({ signal }) => this.start({ signal }), { priority: 'visible', label: 'split-explorer:start', signal: this.lifetime.signal });
  }

  _classifyPath(raw, isSec, asFolder = false) {
    if (typeof raw !== 'string') return null;
    const clean = isSec ? raw.replace(/^\/+|\/+$/g, '') : normalizePath(raw.replace(/\/+$/, ''));
    if (!clean) return isSec ? HUMAN : null;
    if (!safeVaultPath(clean)) return null;
    const wrap = (v) => (isSec ? v : { kind: v });
    const done = (v) => (isSec ? Boolean(v) : v !== undefined);
    const item = this.vaultItem(clean);
    if (item) return wrap(isSec ? this.classifier.sectionOf(item) : this.classifier.kindOf(item));
    const hit = (p, folder) => {
      const desc = { path: p, name: p.split('/').pop(), folder };
      return isSec ? ruleSection(this.classifier.rules, desc) : ruleKind(this.classifier.kinds, desc);
    };
    const own = hit(clean, asFolder);
    if (done(own)) return wrap(own);
    if (!asFolder) {
      for (let f = parentOf(clean); f; f = parentOf(f)) {
        const ex = this.vaultItem(f);
        if (isSec ? ex instanceof TFolder : ex) return wrap(isSec ? this.classifier.sectionOf(ex) : this.classifier.kindOf(ex));
        const r = hit(f, true);
        if (done(r)) return wrap(r);
      }
    }
    return isSec ? (this.hiddenDefaultSection(clean) ?? HUMAN) : { kind: null };
  }

  createClassifier() {
    const fmOf = (f) => this.app.metadataCache.getFileCache(f)?.frontmatter;
    return new Classifier({
      readProperty: (f) => {
        const value = propertyValue(fmOf(f), this.settings.property);
        if (!value || !this._usesSectionRule(f)) return value;
        const item = this._sectionItem(f);
        return ruleSection(this.classifier.rules, item) === item.legacySection ? value : null;
      },
      isDisplayable: (f) => !this.hidesExtension(f) && (this.app.viewRegistry.isExtensionRegistered(f.extension) || Boolean(this.app.vault.getConfig('showUnsupportedFiles'))),
      hiddenDefault: (i) => this.hiddenDefaultSection(i.path),
      readTagKind: (f) => tagKindOf(fmOf(f)),
      readType: (f) => typeOf(fmOf(f)),
      isStoreRoot: (p) => (this.suite?.isStoreRoot
        ? Boolean(this.suite.isStoreRoot(p))
        : Boolean(this.historyStore) && p.length === this.historyStore.length && String(p).toLowerCase() === String(this.historyStore).toLowerCase()),
    });
  }

  async readVaultRules() {
    try {
      const a = this.app.vault.adapter;
      return (await a.exists(VAULT_RULES_FILE)) ? await a.read(VAULT_RULES_FILE) : null;
    } catch (e) {
      console.error('Orbit Split View: could not read .split-explorer', e);
      return this.vaultText;
    }
  }

  async findStore() {
    try { return (await this.suite?.findStore?.()) ?? null; }
    catch (e) { this.fail('history.store', 'could not find the store', e, undefined, 'warn'); return null; }
  }

  addLocalizedCommand({ name, ...spec }) {
    const label = name();
    const added = this.addCommand({ ...spec, name: label });
    if (added && typeof added.name === 'string' && added.name.endsWith(label)) {
      this.localizedCommands.push({ command: added, prefix: added.name.slice(0, added.name.length - label.length), name });
    }
    return added;
  }

  registerCommands() {
    const activeFile = () => this.app.workspace.getActiveFile();
    const specs = [
      ['show-agent-section', () => getT().showAgent, () => this.showAgent()],
      ...SECTIONS.map((s) => [`move-to-${s}`, () => getT().moveActive[s], (c) => {
        const f = activeFile();
        return Boolean(this.splitActive && f && this.classifier.sectionOf(f) !== s && !this._sectionRefusal([f], { quiet: true })) && (!c && this.moveItems([f], s), true);
      }]),
      ...KINDS.map((k) => [k === 'record' ? 'show-records' : 'show-audits', () => getT().modeCommand[k], (c) => {
        if (!this.splitActive) return false;
        const v = !c && (this.paneView(this.lastPane) ?? this.paneView('upper'));
        if (v) this.setMode(v, k, !this.modeOf(v)[k]);
        return true;
      }]),
      ['toggle-unified-view', () => getT().viewSwitchCommand, (c) => (this.isPanes() && !this.splitOff) && (!c && this.setUnified(!this.unified), true)],
      ['move-to-folder', () => getT().moveToCommand, (c) => {
        const f = activeFile();
        return Boolean(f) && (!c && this.pickFolder([f]), true);
      }],
      ...['upper', 'middle', AGENT].map((k) => [
        `toggle-section-${k}`,
        () => getT().sectionCommand[k],
        (c) => this.canFoldSection(k) && (!c && this.setSectionFolded(k, !this.sections.isFolded(k)), true),
      ]),
      ['undo-last-change', () => getT().undoLast, () => this.undoLast()],
      ['show-history', () => getT().showHistory, () => new (modals().HistoryModal)(this.app, this).open()],
      ['save-split', () => getT().saveSplit, () => this.promptSnapshot()],
    ];
    for (const [id, name, fn] of specs) {
      this.addLocalizedCommand({ id, name, ...(fn.length ? { checkCallback: fn } : { callback: fn }) });
    }
    this.suite?.registerCommands?.();
  }

  onunload() {
    this.hiddenActive = false;
    this.unloading = true;
    this.finishPullWait?.();
    for (const t of [...(this.timers ?? []), this.relistTimer, this.carryTimer, this.listsRepair, this.contextTimer, this.hover?.timer]) cancelTimeout(t);
    this.cancelDirtyFrame?.();
    this.cancelDirtyFrame = this.contextTimer = this.contextView = this.hover = null;
    for (const m of [this.switcherMeasures, this.markScopes]) {
      for (const fn of m?.values() ?? []) fn();
      m?.clear();
    }
    for (const o of this.rowObservers?.values() ?? []) o.disconnect();
    this.rowObservers?.clear();
    this.topSwitch?.remove();
    document?.body?.removeClass?.('split-explorer-unified');
    for (const [s, cls] of [
      [this.unifiedHidden, 'split-explorer-unified-hidden'],
      [this.unifiedAbove, 'split-explorer-unified-above'],
      [this.markedPaneGroups, 'split-explorer-pane-group'],
    ]) if (s) syncClass(s, new Set(), cls);
    this.suite?.onUnload?.();
    this.settingTab?.cancelSaves();
    for (const d of [this.reloadVaultRules, this.historyChanged, this.notifyGit]) d?.cancel?.();
    for (const { observer, repaint } of this.iconicWatches.values()) {
      observer.disconnect();
      repaint.cancel?.();
    }
    this.iconicState?.unwrap?.();
    for (const { timer } of this.classifier?.pending?.values() ?? []) cancelTimeout(timer);
    for (const v of this.explorerViews()) {
      this.undecorate(v);
      v.requestSort();
    }
    for (const v of [...this.viewHooks.keys()]) this.releaseView(v);
    this.sectionLayout?.dispose();
    if (this.hiddenSupported && this.reconcileDeletion) restoreHiddenOnUnload(this.app, this.reconcileDeletion);
  }

  start({ signal } = {}) {
    if (this.unloading || signal?.aborted) return;
    const phase = (name, run) => {
      const f = (e) => this.fail(`start.${name}`, `could not start ${name}`, e);
      try {
        const r = run();
        r?.then?.(undefined, f);
      } catch (e) {
        f(e);
      }
    };
    const watchIconicAll = () => {
      for (const v of this.explorerViews()) {
        if (this.agentViews.has(v) || this.middleViews.has(v)) {
          observeIconicView(this.app, v, this.iconicWatches, (tv) => paintIconicView(tv, this.iconic(), false));
        }
      }
    };
    phase('patch', () => {
      const v = this.explorerViews()[0];
      if (v) this.patchExplorer(Object.getPrototypeOf(v));
    });
    phase('styles', () => ensureKitStyles(this.app.workspace?.containerEl ?? globalThis.document, 'explorer'));
    phase('events', () => {
      const v = this.app.vault;
      const own = this.ownMoves;
      this.register(wrapMethod(v, 'rename', (rename) => function (file, to, ...args) {
        for (const move of own) if (file === move.file && to === move.to) move.check();
        return rename.call(this, file, to, ...args);
      }));
      if (typeof v?.trigger === 'function' && !this.vaultEventsWatched) {
        this.vaultEventsWatched = true;
        const p = this;
        this.register(wrapMethod(v, 'trigger', (o) => function (name, ...data) {
          if (!VAULT_EVENTS.has(name)) return o.call(this, name, ...data);
          const prev = p.vaultEvent;
          p.vaultEvent = { name, data };
          try { return o.call(this, name, ...data); } finally { p.vaultEvent = prev; }
        }));
      }
      this.registerEvents();
    });
    phase('reveal', () => this.register(patchCoreRevealCommand(this)));
    phase('creation', () => watchFileManagerCreation(this, require('./new-item-guard').guardNewItems(this)));
    phase('split', () => {
      this.sections.load();
      this.updateSplit(true);
    });
    phase('folders', () => this.suite?.expandOwnFolders?.());
    if (this.vaultConflict) new Notice(getT().conflictNotice, 10e3);
    const st = this.startup();
    const idle = (l) => ({ priority: 'idle', label: `split-explorer:${l}`, signal: this.lifetime?.signal });
    this.tidying = st.schedule(() => this.tidyHistory(), idle('history')).catch(() => {});
    st.schedule(async () => {
      if (!this.firstRun || this.unloading) return;
      this.firstRun = false;
      if (!this.app.workspace.getLeavesOfType(AGENT_VIEW).length) {
        if (this.isPanes()) { if (!this.splitOff) await this.ensurePanes(); }
        else await this.showAgentSection(false);
      }
      if (!this.unloading) this.app.saveLocalStorage(SET_UP_KEY, '1');
    }, idle('set-up'));
    st.schedule(() => this.syncHidden({ invalidate: false }), idle('hidden'));
    st.schedule(watchIconicAll, idle('iconic'));
    phase('suite', () => this.suite?.onStart?.());
    this.retryDropRecovery();
    this.register(watchPluginEnable(this.app, () => this.later(() => {
      watchIconicAll();
      this.suite?.onPluginEnabled?.();
    }, 500)));
  }

  later(cb, delay) {
    const ts = (this.timers ??= new Set());
    const id = scheduleTimeout(() => {
      ts.delete(id);
      if (!this.unloading) cb();
    }, delay);
    ts.add(id);
    return id;
  }

  notifyHistoryViews() {
    this.historyExists = true;
    for (const fn of this.historyViews) fn();
  }

  timed(ev, task, data) {
    const s = nowMs();
    const done = () => {
      const ms = nowMs() - s;
      if (ms >= 100) this.report('perf', ev, ms, typeof data === 'function' ? data() : data);
    };
    let r;
    try { r = task(); } catch (e) { done(); throw e; }
    return typeof r?.then === 'function' ? r.finally(done) : (done(), r);
  }

  registerEvents() {
    const { vault: v, metadataCache: mc, workspace: ws, viewRegistry: vr } = this.app;
    for (const [src, ev, fn] of [
      [v, 'create', (f) => this.onVaultChange(f, 'create')],
      [v, 'delete', (f) => this.onVaultChange(f, 'delete')],
      [v, 'rename', (f, o) => this.onRename(f, o)],
      [v, 'modify', () => { this.sortVersion = (this.sortVersion ?? 0) + 1; }],
      [v, 'raw', (p) => (p === VAULT_RULES_FILE ? this.reloadVaultRules()
        : p === HISTORY_DIR || p.startsWith(`${HISTORY_DIR}/`) || this.isHistoryPath(p) ? void this.onHistoryRaw(p)
        : this.suite?.onRawPath?.(p))],
      [mc, 'changed', (f) => this.onMetadataChanged(f)],
      [mc, 'resolved', () => this.flushRelist()],
      [v, 'config-changed', (k) => { if (k === 'showUnsupportedFiles') this.refresh(); }],
      [vr, 'extensions-updated', () => this.refresh()],
      [ws, 'layout-change', () => this.updateSplit()],
      [ws, 'active-leaf-change', (l) => { if (l?.view && this.explorerViews().includes(l.view)) this.lastPane = this.paneOf(l.view); }],
      [ws, 'window-close', () => this.settleGit()],
      [ws, 'file-open', (f) => {
        this.suite?.onFileOpen?.(f);
        if (this.splitActive) for (const x of this.explorerViews()) if (this.earlyViews?.has(x)) x.onFileOpen(f);
      }],
      [ws, 'file-menu', (m, f, s, l) => { if (this.menuSources().has(s)) this.addMenuItems(m, [f], s, l); }],
      [ws, 'files-menu', (m, fs, s, l) => { if (this.menuSources().has(s)) this.addMenuItems(m, fs, s, l); }],
    ]) this.registerEvent(src.on(ev, fn));
    if (typeof document !== 'undefined') this.registerDomEvent(document, 'dragend', () => this.endDrag(), true);
    this.watchSyncPulls();
    this.suite?.attachEvents?.();
  }

  _prunePulls(now = Date.now()) {
    this.pulls = this.pulls.filter((p) => (p.landedAt ? now - p.landedAt <= 2000 : now - p.startedAt <= PULL_LIMIT_MS));
  }

  watchSyncPulls() {
    const ws = this.app.workspace;
    if (typeof ws?.on !== 'function') return;
    const note = (d, landed) => {
      const now = Date.now();
      const target = (landed ? d?.target ?? d?.after : d?.target) ?? null;
      const before = typeof d?.before === 'string' && d.before ? d.before : null;
      let pull = landed
        ? this.pulls.find((e) => !e.landedAt && (before && e.before ? e.before === before : !e.target || !target || e.target === target))
        : null;
      if (!landed) this.pulls = this.pulls.filter((e) => e.landedAt);
      if (!pull) this.pulls.push((pull = new (require('./pull-rules').RulePull)(target, before, now)));
      pull.update(d, landed ? now : null, this.app.vault);
      this._prunePulls(now);
      this.pullVersion = (this.pullVersion ?? 0) + 1;
      if (pull.changed) this.rulePullVersion = this.pullVersion;
      if (landed) {
        if (!this.pulls.some((p) => !p.landedAt)) this.finishPullWait?.();
        pull.ruleVersion = this.rulePullVersion;
        this._followPull(pull);
      }
    };
    this.registerEvent(ws.on('orbit-sync:pulling', (d) => note(d, false)));
    this.registerEvent(ws.on('orbit-sync:pulled', (d) => note(d, true)));
  }

  menuSources() { return this.suite?.menuSources?.() ?? new Set(CORE_MENU_SOURCES); }
  paneLeaves() {
    const ws = this.app.workspace;
    return [...ws.getLeavesOfType(MIDDLE_VIEW), ...ws.getLeavesOfType(AGENT_VIEW)];
  }
  explorerViews() {
    return [...this.app.workspace.getLeavesOfType(CORE_VIEW), ...this.paneLeaves()]
      .map((l) => l.view)
      .filter((v) => typeof v?.getSortedFolderItems === 'function' && typeof v.requestSort === 'function');
  }
  paneOf(v) { return this.agentViews.has(v) ? AGENT : this.middleViews.has(v) ? 'middle' : 'upper'; }
  paneView(pane) { return this.explorerViews().find((v) => this.paneOf(v) === pane) ?? null; }
  viewSection(v) {
    return this.agentViews.has(v) ? AGENT : !this.splitActive ? null : this.middleViews.has(v) ? (this.isPanes() ? HUMAN : null) : this.isUnified() ? null : HUMAN;
  }
  isPanes() { return this.settings.layout === 'panes'; }
  isUnified() { return Boolean(this.unified) && this.isPanes() && !this.splitOff; }
  containerOf(v) { return v.navFileContainerEl?.parentElement ?? null; }
  propertyOrder() { return this.suite?.propertyOrder?.() ?? CORE_PROPERTY_ORDER; }

  createPaneView(leaf, pane) {
    const type = pane === AGENT ? AGENT_VIEW : MIDDLE_VIEW;
    const create = this.app.viewRegistry.getViewCreatorByType(CORE_VIEW);
    if (!create) return new (modals().UnavailableView)(leaf, type);
    const v = create(leaf);
    const gs = v.getState;
    v.getViewType = () => type;
    v.getDisplayText = () => (pane === AGENT ? getT().section[AGENT] : getT().paneMiddle);
    v.icon = pane === AGENT ? ICONS[AGENT] : 'folders';
    v.getState = function (...a) { return { ...gs?.apply(this, a), splitPane: pane }; };
    if (v.tree) v.tree.id = type;
    (pane === AGENT ? this.agentViews : this.middleViews).add(v);
    this.patchExplorer(Object.getPrototypeOf(v));
    return v;
  }

  paintTopSwitch() {
    const t = getT();
    const grp = this.unloading || !this.isPanes() || this.splitOff ? null : this.topTabGroup();
    const box = grp?.tabHeaderContainerEl ?? null;
    let el = this.topSwitch;
    if (el && (!box || el.parentElement !== box)) el.remove();
    if (!box) return;
    if (!el) {
      el = createDetachedDiv({ cls: 'workspace-tab-header tappable split-explorer-view-switch', attr: { role: 'button', tabindex: '0' } }, box);
      if (!el) return;
      this.topSwitch = el;
      el.createDiv({ cls: 'workspace-tab-header-inner' }).createDiv({ cls: 'workspace-tab-header-inner-icon' });
      const toggle = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.setUnified(!this.unified);
      };
      el.addEventListener('click', toggle);
      el.addEventListener('mousedown', (e) => e.stopPropagation());
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') toggle(e); });
    }
    const inn = grp.tabsInnerEl ?? box.querySelector(':scope > .workspace-tab-header-container-inner');
    const after = inn?.parentElement === box ? inn : null;
    if (el.parentElement !== box || (after && el.previousElementSibling !== after)) {
      box.insertBefore(el, after ? after.nextSibling : box.firstChild);
    }
    const u = this.isUnified();
    if (setDomTip(el, u ? t.viewSwitch.split : t.viewSwitch.unified, setTooltip, 'bottom')) {
      const ic = el.querySelector('.workspace-tab-header-inner-icon');
      if (ic) {
        setIcon(ic, u ? 'rows-3' : 'list-tree');
        if (!ic.querySelector('svg')) setIcon(ic, u ? 'layout-list' : 'folder-tree');
      }
    }
    el.toggleClass('is-on', u);
    el.setAttribute('aria-pressed', String(u));
  }

  refresh() {
    this.classifier.invalidate();
    this.paneCache = null;
    const active = this.app.workspace.getActiveFile();
    for (const v of this.explorerViews()) {
      this.decorate(v);
      v.requestSort();
      v.onFileOpen(active);
    }
    this.paintTopSwitch();
  }

  viewHookState(v) {
    let st = this.viewHooks.get(v);
    if (!st) this.viewHooks.set(v, (st = { disposers: [], events: false, drops: null, header: null, search: null }));
    return st;
  }
  holdForView(v, fn) { if (typeof fn === 'function') this.viewHookState(v).disposers.push(fn); }
  listenOn(v, el, tp, fn, opts) {
    el.addEventListener(tp, fn, opts);
    this.holdForView(v, () => el.removeEventListener?.(tp, fn, opts));
  }
  releaseView(v) {
    const s = this.viewHooks.get(v);
    if (!s) return;
    this.viewHooks.delete(v);
    for (const fn of s.disposers.reverse()) {
      try { fn(); } catch (e) { console.error('Orbit Split View: could not release a pane', e); }
    }
  }

  watchEvents(v) {
    const st = this.viewHookState(v);
    if (st.events || typeof v.requestSort !== 'function') return;
    st.events = true;
    const p = this;
    const orig = v.requestSort;
    const held = function (...a) {
      if (p.vaultEvent && !p.unloading) {
        const { name, data: [file, oldPath] } = p.vaultEvent;
        if (p.unseen(file, name, oldPath)) return undefined;
        if (p.canRelist(v) && typeof file?.path === 'string') {
          let set = p.dirtyFolders.get(v);
          if (!set) p.dirtyFolders.set(v, (set = new Set()));
          set.add(parentOf(file.path));
          if (name === 'rename' && typeof oldPath === 'string') set.add(parentOf(oldPath));
          if (!p.cancelDirtyFrame) p.cancelDirtyFrame = require('../runtime/frame').nextFrame(p.frameOf(p.app), () => p.flushDirty());
          return undefined;
        }
      }
      return orig.apply(this, a);
    };
    held.cancel = (...a) => orig.cancel?.(...a);
    held.run = (...a) => orig.run?.(...a);
    v.requestSort = held;
    this.holdForView(v, () => { if (v.requestSort === held) v.requestSort = orig; });
    const tree = v.tree;
    if (typeof tree?.handleDeleteSelectedItems === 'function') {
      this.holdForView(v, wrapMethod(tree, 'handleDeleteSelectedItems', (rem) => function (e, ...r) {
        const fs = [...(this.selectedDoms ?? [])].map((d) => d?.file).filter(Boolean);
        if (!fs.length && this.focusedItem?.file) fs.push(this.focusedItem.file);
        const ref = p.refusalOf('delete', fs);
        if (ref && (p.splitActive || refusalKind(ref) === 'top')) {
          e?.preventDefault?.();
          p.noticeRefusal(ref);
          return undefined;
        }
        return rem.call(this, e, ...r);
      }));
    }
    if (typeof tree?.setFocusedItem === 'function') {
      this.holdForView(v, wrapMethod(tree, 'setFocusedItem', (os) => function (item, ...r) {
        if (item?.file && !v.fileBeingRenamed && !p.revealing) p.setTarget(v, item.file);
        return os.call(this, item, ...r);
      }));
    }
  }

  canRelist(v) {
    return v?.ready !== false && !v?._sortQueued && Boolean(v?.tree?.infinityScroll?.rootEl?.vChildren)
      && Boolean(v.navFileContainerEl) && v.containerEl?.isShown?.() !== false;
  }

  _relistView(v, folders, tag) {
    if (!this.canRelist(v)) {
      v.requestSort();
      return false;
    }
    try {
      this.refreshFolders(v, folders);
      return true;
    } catch (err) {
      this.fail(tag, 'could not list the changed folders again', err);
      v.requestSort();
      return false;
    }
  }

  flushDirty() {
    this.cancelDirtyFrame?.();
    this.cancelDirtyFrame = null;
    const work = this.dirtyFolders;
    this.dirtyFolders = new Map();
    if (!work.size || this.unloading) return;
    let folders = 0;
    this.timed('list.events', () => {
      for (const [v, paths] of work) {
        const ls = this.foldersOf(paths);
        folders += ls.length;
        if (this._relistView(v, ls, 'list.events') && v.autoRevealFile && !v.fileBeingRenamed) v.revealActiveFile?.();
      }
    }, () => ({ views: work.size, folders }));
  }

  foldersOf(paths) {
    const all = new Set();
    for (const p of paths) {
      for (let at = p; !all.has(at); at = parentOf(at)) {
        all.add(at);
        if (!at) break;
      }
    }
    return [...all].map((p) => (p ? this.app.vault.getAbstractFileByPath(p) : this.app.vault.getRoot())).filter((f) => f instanceof TFolder);
  }

  relist(items, { subtree = false } = {}) {
    const paths = new Set();
    const walk = (f) => {
      paths.add(isRoot(f) ? '' : f.path);
      for (const c of f.children) if (c instanceof TFolder) walk(c);
    };
    for (const i of items) {
      if (!i || (!i.parent && !isRoot(i))) continue;
      paths.add(isRoot(i) ? '' : parentOf(i.path));
      if (subtree && i instanceof TFolder) walk(i);
    }
    if (!paths.size) return;
    const active = this.app.workspace.getActiveFile?.();
    const rev = active && items.includes(active);
    this.timed('list.items', () => {
      const fs = this.foldersOf(paths);
      for (const v of this.explorerViews()) if (this._relistView(v, fs, 'list.items') && rev) v.onFileOpen?.(active);
    }, () => ({ items: items.length, folders: paths.size }));
  }

  relistSoon(items) {
    for (const i of items) this.relisting.add(i);
    cancelTimeout(this.relistTimer);
    this.relistSince ??= Date.now();
    this.relistTimer = scheduleTimeout(() => this.flushRelist(), Date.now() - this.relistSince > 1000 ? 0 : RELIST_MS);
  }

  flushRelist() {
    cancelTimeout(this.relistTimer);
    this.relistTimer = this.relistSince = null;
    const items = [...this.relisting];
    this.relisting.clear();
    if (items.length && !this.unloading) {
      this.classifier.forgetMany(items);
      this.relist(items);
    }
  }

  refreshFolders(v, folders) {
    const sc = v.tree?.infinityScroll;
    const el = v.navFileContainerEl;
    if (!sc || !el || typeof v.getSortedFolderItems !== 'function') {
      v.requestSort?.();
      return;
    }
    const cr = el.getBoundingClientRect();
    const rows = el.querySelectorAll('.tree-item-self[data-path]');
    let lo = 0;
    let hi = rows.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (rows[m].getBoundingClientRect().bottom <= cr.top) lo = m + 1;
      else hi = m;
    }
    let anchor = null;
    for (let i = lo; i < rows.length; i++) {
      const r = rows[i].getBoundingClientRect();
      if (r.height && r.bottom > cr.top) {
        anchor = { path: rows[i].dataset.path, offset: r.top - cr.top };
        break;
      }
    }
    const root = this.scopeFolder(v) ?? this.app.vault.getRoot();
    for (const f of folders) {
      if (f === root || isRoot(f)) {
        if (sc.rootEl?.vChildren) {
          sc.rootEl.vChildren.setChildren(v.getSortedFolderItems(this.app.vault.getRoot()));
          sc.invalidate(sc.rootEl, true);
        }
        continue;
      }
      const item = v.fileItems?.[f.path];
      if (typeof item?.sort === 'function') {
        item.sort();
        sc.invalidate(item, true);
      }
    }
    if (v.tree?.filter) v.tree.applySearchFilter?.();
    sc.compute();
    const row = anchor && el.querySelector(`.tree-item-self[data-path="${cssEsc(anchor.path)}"]`);
    if (row) el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.offset;
  }

  _markTemp(prop, v, timerProp) {
    if (timerProp) cancelTimeout(this[timerProp]);
    this[prop] = v;
    const id = scheduleTimeout(() => { if (this[prop] === v) this[prop] = null; }, 0);
    if (timerProp) this[timerProp] = id;
  }

  decorate(v) {
    const t = getT();
    const s = this.viewSection(v);
    const list = v.navFileContainerEl;
    const el = list?.parentElement;
    if (!el) return;
    ensureKitStyles(el, 'explorer');
    const slot = (cls, on) => {
      let n = el.querySelector(`:scope > .${cls}`);
      if (!on) {
        n?.remove();
        return null;
      }
      if (!n && (n = createDetachedDiv({ cls }, el))) el.insertBefore(n, list);
      return n;
    };
    const hadLbl = Boolean(el.querySelector(':scope > .split-explorer-label'));
    const lbl = slot('split-explorer-label', Boolean(s && this.settings.labels && !this.isPanes()));
    if (lbl) {
      if (!hadLbl) {
        this.dropTarget(lbl, (is, over) => {
          const sec = lbl.dataset.section;
          if (!sec) return null;
          if (!over) {
            this.endDrag();
            this.moveItems(is, sec);
          }
          return getT().moveTo[sec];
        });
      }
      if (lbl.dataset.section !== s || lbl.dataset.text !== t.section[s]) {
        lbl.dataset.section = s;
        lbl.dataset.text = t.section[s];
        lbl.empty();
        setIcon(lbl.createSpan({ cls: 'split-explorer-label-icon' }), ICONS[s]);
        lbl.createSpan({ cls: 'split-explorer-label-text', text: t.section[s] });
      }
    }
    const hint = slot('split-explorer-empty', s === AGENT);
    if (hint) {
      const txt = (this.isPanes() ? t.emptySwitch : t.empty)(this.settings.property);
      if (hint._orbitText !== txt) {
        hint._orbitText = txt;
        hint.setText?.(txt);
      }
    } else if (s !== AGENT) {
      el.removeClass('split-explorer-is-empty');
    }
    if (s && this.isPanes()) this.paintRow(v);
    else this.removeRow(v);
    if (s && !this.isPanes()) this.paintModeButtons(v);
    else this.removeModeButtons(v);
    this.suite?.syncSpecialList?.(v);
    if (s && (this.agentViews.has(v) || this.middleViews.has(v))) {
      observeIconicView(this.app, v, this.iconicWatches, (tv) => paintIconicView(tv, this.iconic(), false));
    }
    this.watchDrops(v);
    this.watchEvents(v);
    if (!s) return;
    const st = this.viewHookState(v);
    if (v.containerEl && st.header !== v.containerEl) {
      st.header = v.containerEl;
      this.listenOn(v, v.containerEl, 'click', (e) => {
        if (e.target instanceof Element && e.target.closest('.nav-header .nav-action-button')) this._markTemp('headerClick', v);
      }, true);
    }
    if (v.tree && st.search !== v.tree) {
      st.search = v.tree;
      const set = (this.searchTrees ??= new WeakSet());
      this.holdForView(v, () => set.delete(v.tree));
      this.holdForView(v, watchTreeSearch(v, set, (tv) => { if (this.viewSection(tv)) tv.requestSort?.(); }));
    }
  }

  undecorate(v) {
    (this.suite?.teardownSpecialList ?? this.suite?.closeSpecialList)?.call(this.suite, v);
    this.removeRow(v);
    this.removeModeButtons(v);
    const el = v.navFileContainerEl?.parentElement;
    if (!el) return;
    el._orbitEmpty = undefined;
    el._orbitPane = false;
    el.querySelector(':scope > .split-explorer-label')?.remove();
    el.querySelector(':scope > .split-explorer-empty')?.remove();
    el.removeClass('split-explorer-is-empty', 'split-explorer-drop-target');
  }

  patchExplorer(proto) {
    if (this.patched || !proto || proto === Object.prototype) return;
    this.patched = true;
    if (!patchExplorerPrototype(this, proto)) {
      new Notice(getT().unsupported);
      return;
    }
    this.earlyViews = new WeakSet(this.explorerViews());
    return true;
  }

  paintRow(v) {
    const t = getT();
    const box = this.containerOf(v);
    if (!box) return;
    const pane = this.paneOf(v);
    if (!box._orbitPane) {
      box._orbitPane = true;
      box.addClass('split-explorer-pane');
    }
    let row = this.rows.get(v);
    if (!row || row.parentElement !== box) {
      this.unwatchRowResize(v);
      row?.remove();
      row = createDetachedDiv({ cls: 'split-explorer-row' }, box);
      if (!row) return;
      const hdr = v.headerDom?.navHeaderEl;
      box.insertBefore(row, hdr?.parentElement === box ? hdr : box.firstChild);
      this.rows.set(v, row);
    }
    const folders = this.paneFolders(pane);
    const foldable = this.isPanes();
    const key = [pane, foldable ? 1 : 0, t.sectionName[pane], t.actionNew, t.switcherPrev, t.switcherNext, ...folders.map((f) => `${f.folder.path}=${f.icon}`)].join('\0');
    if (row.dataset.key !== key) {
      this.unwatchRowResize(v);
      row.dataset.key = key;
      row.empty();
      let mark = null;
      let left = null;
      let prevBtn = null;
      let nextBtn = null;
      const wrap = row.createDiv({ cls: 'split-explorer-switcher-wrap' });
      const showNav = pane !== AGENT && folders.length > 0;
      const switches = [];
      const modeButtons = [];
      if (foldable) {
        mark = wrap.createDiv({
          cls: 'clickable-icon split-explorer-pane-mark',
          attr: { role: 'button', tabindex: '0', 'data-action': 'fold-section', 'data-section': pane },
        });
        wireBtn(mark, ICONS[pane === AGENT ? AGENT : HUMAN], () => this.setSectionFolded(pane, !this.sections.isFolded(pane)));
        const sec = require('./sections');
        (this.markScopes ||= new Map()).set(v, sec.markKeyScope(this.app, mark));
        sec.followLayers(mark.ownerDocument, [mark]);
        this.sections.watchLayers();
      }
      const step = (dx) => {
        if (typeof left?.scrollBy === 'function') left.scrollBy({ left: dx, behavior: 'smooth' });
        else if (left) left.scrollLeft = clampScroll(left, dx);
        this.syncSwitcherOverflow(v);
      };
      if (showNav) {
        prevBtn = wrap.createDiv({
          cls: 'clickable-icon split-explorer-switcher-nav is-prev is-hidden',
          attr: { role: 'button', tabindex: '0', 'aria-label': t.switcherPrev, 'aria-hidden': 'true' },
        });
        prevBtn._orbitHidden = true;
        wireBtn(prevBtn, 'chevron-left', () => step(-84));
      }
      left = wrap.createDiv({ cls: 'split-explorer-switcher', attr: { role: 'toolbar' } });
      left.addEventListener('scroll', () => this.syncSwitcherOverflow(v));
      left.addEventListener('wheel', (e) => {
        if (left.scrollWidth <= left.clientWidth + 1 || !e.deltaY || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
        e.preventDefault();
        left.scrollLeft = clampScroll(left, e.deltaY);
        this.syncSwitcherOverflow(v);
      }, { passive: false });
      for (const { folder, icon } of folders) {
        const p = folder.path;
        const el = left.createDiv({
          cls: 'clickable-icon split-explorer-switch',
          attr: { role: 'button', tabindex: '0', 'aria-label': folder.name },
        });
        el.dataset.scope = p;
        el.dataset.name = folder.name;
        wireBtn(el, icon, () => this.setScope(v, p, { toggle: true }));
        if (!el.querySelector('svg')) setIcon(el, 'folder');
        setTooltip?.(el, folder.name, { placement: 'bottom' });
        el.addEventListener('contextmenu', (e) => this.folderMenu(v, this.vaultItem(p) ?? folder, e));
        this.dropTarget(el, (items, over) => this.dropOnFolderIcon(items, p, over));
        switches.push(el);
      }
      if (showNav) {
        nextBtn = wrap.createDiv({
          cls: 'clickable-icon split-explorer-switcher-nav is-next is-hidden',
          attr: { role: 'button', tabindex: '0', 'aria-label': t.switcherNext, 'aria-hidden': 'true' },
        });
        nextBtn._orbitHidden = true;
        wireBtn(nextBtn, 'chevron-right', () => step(84));
      }
      const right = row.createDiv({ cls: 'split-explorer-actions' });
      const action = (icon, label, cb, cls = '') => {
        const el = right.createDiv({
          cls: `clickable-icon split-explorer-action ${cls}`.trim(),
          attr: { role: 'button', tabindex: '0', 'aria-label': label },
        });
        wireBtn(el, icon, (e) => cb(e, el));
        setTooltip?.(el, label, { placement: 'bottom' });
        return el;
      };
      const create = action('square-pen', t.actionNew, (e) => this.createItem(v, 'file', e));
      create.dataset.action = 'new';
      create.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.newMenu(v, e);
      });
      if (pane !== AGENT) {
        this.suite?.paintRowActions?.(v, right, (ic, lb, cb, cls = '') => {
          const el = action(ic, lb, cb, cls);
          if (el && String(cls).split(/\s+/).includes('split-explorer-mode-button')) modeButtons.push(el);
          return el;
        });
        for (const k of KINDS) {
          const el = action(KIND_ICONS[k], t.modeButton[k], () => this.setMode(v, k, !this.modeOf(v)[k]), 'split-explorer-mode-button');
          el.dataset.kind = k;
          if (!el.querySelector('svg')) setIcon(el, k === 'audit' ? 'file-search' : 'history');
          modeButtons.push(el);
        }
      }
      row._refs = { wrap, left, prevBtn, nextBtn, mark, switches, modeButtons };
    }
    const refs = row._refs;
    if (typeof ResizeObserver === 'function' && refs?.left && !this.rowObservers?.has(v)) {
      const obs = new ResizeObserver(() => this.syncSwitcherOverflow(v));
      obs.observe(row);
      obs.observe(refs.left);
      (this.rowObservers ??= new Map()).set(v, obs);
    }
    if (refs?.mark) {
      const fd = this.sections.isFolded(pane);
      if (refs.mark._orbitFolded !== fd) {
        refs.mark._orbitFolded = fd;
        refs.mark.toggleClass('is-active', fd);
        refs.mark.setAttribute('aria-expanded', String(!fd));
      }
      setDomTip(refs.mark, t.sectionFold[fd ? 'unfold' : 'fold'](t.sectionName[pane]), setTooltip, 'bottom');
    }
    const cur = this.scopeFolder(v)?.path ?? '';
    const prev = row.dataset.activeScope;
    if (prev !== cur) row.dataset.activeScope = cur;
    let activeEl = null;
    for (const el of refs?.switches ?? []) {
      const a = Boolean(cur) && el.dataset.scope === cur;
      if (a) activeEl = el;
      setDomFlag(el, '_orbitActive', 'is-active', a, 'aria-pressed');
    }
    if (activeEl && prev !== cur) activeEl.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    const sp = this.isSpecialListOpen(v);
    const ms = this.modeOf(v);
    for (const el of refs?.modeButtons ?? []) {
      setDomFlag(el, '_orbitActive', 'is-active', Boolean(ms[el.dataset.kind]), 'aria-pressed');
      setDomFlag(el, '_orbitOff', 'is-disabled', sp && el.dataset.kind !== 'review', 'aria-disabled');
    }
    this.suite?.updateRowActions?.(v, row);
    this.measureSwitcherSoon(v);
  }

  noticeUndo(msg, entry) {
    if (!entry || typeof document === 'undefined') {
      new Notice(msg, 5e3);
      return;
    }
    const frag = document.createDocumentFragment();
    const btn = document.createElement('button');
    btn.className = 'split-explorer-notice-undo';
    btn.textContent = getT().undo;
    frag.append(document.createTextNode(msg), btn);
    const n = new Notice(frag, 8e3);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      n.hide?.();
      this.undo(entry);
    });
  }

  hidesExtension(file) {
    if (!(file instanceof TFile)) return false;
    const ls = this.settings?.hiddenExtensions;
    if (ls?.length) {
      if (this._hiddenExtList !== ls || !this._hiddenExtSet) {
        this._hiddenExtList = ls;
        this._hiddenExtSet = new Set(ls.map((e) => String(e).toLowerCase()));
      }
      const ext = file.extension;
      if (this._hiddenExtSet.has(ext) || (typeof ext === 'string' && this._hiddenExtSet.has(ext.toLowerCase()))) return true;
    }
    return this.isHistoryPath(file.path);
  }

  markKind(item, s) {
    const el = item?.el;
    if (!el?.toggleClass) return;
    const f = item.file;
    const gen = this.classifier.generation;
    if (el._orbitKindGen === gen && el._orbitKindSection === s && el._orbitKindFile === f) return;
    el._orbitKindGen = gen;
    el._orbitKindSection = s;
    el._orbitKindFile = f;
    let next = '';
    if (s && f) {
      if (describeFast(f).folder) {
        const m = this.classifier.masksOf(f);
        const b = BIT[s];
        if (!(m.none & b)) next = (m.record & b) ? 'record' : (m.audit & b) ? 'audit' : '';
      } else if (this.classifier.sectionOf(f) === s) {
        next = this.classifier.kindOf(f) ?? '';
      }
    }
    if (el._orbitKind === next) return;
    el._orbitKind = next;
    el.toggleClass('split-explorer-record', next === 'record');
    el.toggleClass('split-explorer-audit', next === 'audit');
  }

  newestFirst(items) {
    return newestFirst(items, (i) => i?.file instanceof TFolder, (i) => (i?.file instanceof TFile ? i.file.basename : i?.file?.name));
  }

  onVaultChange(file, name) {
    if (name === 'delete') {
      this.suite?.onFileDeleted?.(file);
      for (const p of Object.keys(this.targets)) if (inside(this.targets[p], file.path)) delete this.targets[p];
    }
    if (!this.unseen(file, name)) this.classifier.forget(file, [this.parentFolder(file.path)]);
  }

  unseen(file, name, oldPath = null) {
    if (!(file instanceof TFile) || this.classifier.isDisplayable(file)) return false;
    const cnt = (p) => this.parentFolder(p)?.children?.length ?? 0;
    return name === 'create' ? cnt(file.path) > 1
      : name === 'delete' ? cnt(file.path) > 0
      : name !== 'rename' || (cnt(file.path) > 1 && (typeof oldPath !== 'string' || cnt(oldPath) > 0));
  }

  parentFolder(p) {
    const par = parentOf(p);
    const f = par ? this.vaultItem(par) : this.app.vault.getRoot?.();
    return f instanceof TFolder ? f : null;
  }

  onMetadataChanged(file) {
    if (!isNote(file)) return;
    this.suite?.onNoteMetadata?.(file);
    const c = this.classifier;
    const prevP = c.properties.has(file) ? c.properties.get(file) : undefined;
    const nextP = c.propertySection(file);
    if (c.pending.get(file)?.expect === nextP) this.clearPending(file);
    const prevT = c.tagKinds.has(file) ? c.tagKinds.get(file) : undefined;
    const nextT = c.tagKindOf(file);
    if ((prevP !== undefined ? prevP !== nextP : nextP !== null) || (prevT !== undefined ? prevT !== nextT : nextT !== null)) {
      c.forget(file, [file.parent]);
      this.relistSoon([file]);
    }
  }

  onRename(file, oldPath) {
    if (typeof oldPath !== 'string') return;
    const lo = oldPath.toLowerCase();
    const dir = file instanceof TFolder;
    const carried = (this.carried ?? []).some(({ from, to }) => lo.startsWith(`${from.toLowerCase()}/`) && `${to}${oldPath.slice(from.length)}` === file.path);
    if (dir) {
      (this.carried ??= []).push({ from: oldPath, to: file.path });
      if (!this.carryTimer) this.carryTimer = scheduleTimeout(() => { this.carryTimer = null; this.carried = []; }, 0);
    }
    this.suite?.onFileRenamed?.(file);
    for (const [pane, p] of Object.entries(this.targets ?? {})) {
      if (p && inside(p, oldPath)) this.targets[pane] = file.path + p.slice(oldPath.length);
    }
    const forget = () => { if (!this.unseen(file, 'rename', oldPath)) this.classifier.forget(file, [file.parent, this.parentFolder(oldPath)]); };
    if (carried) {
      forget();
      return;
    }
    const sameCase = lo === file.path.toLowerCase();
    if (dir && this.reveals) this.renameReveals(oldPath, file.path);
    if (dir && this.scopes && oldPath && !oldPath.includes('/')) {
      let ch = false;
      for (const pane of Object.keys(this.scopes)) {
        if (this.scopes[pane] === oldPath) {
          this.scopes[pane] = !sameCase && file.path.includes('/') ? '' : file.path;
          ch = true;
        }
      }
      if (ch) this.saveScopes();
    }
    if (sameCase) {
      forget();
      return;
    }
    const own = [...(this.ownMoves ?? [])].some(({ from, to }) => inside(oldPath, from) && renamedPath(oldPath, from, to) === file.path);
    this._prunePulls();
    if (own) return forget();
    const echo = this.pulls.findLast((p) => p.applies(oldPath, file.path));
    if (echo) {
      echo.observe(oldPath, file.path);
      if (echo.landedAt) this._followPull(echo);
      return forget();
    }
    const paths = [{ kind: 'path', from: oldPath, to: file.path }];
    const changed = this._saveRenames(paths, { hidden: this._followHidden(paths) });
    forget();
    this.record({ type: 'rename', from: oldPath, to: file.path }, {
      onlyIf: () => this.historyExists
        && !(Array.isArray(this.historyCache) && shouldSuppressPulledRename(this.historyCache.filter((e) => e?.device !== this.deviceId), oldPath, file.path))
        && (changed || (this.historyNames ? namesPath(this.historyNames, oldPath) : dir || isNote(file))),
    });
  }

  _showRule(p, name = p.split('/').pop()) { return ruleSection(this.showRules ?? [], { path: p, name, folder: true }); }
  showsHidden(p) { return this.hiddenActive !== false && this.hiddenVisibility(p).shown; }
  hiddenVisibility(p) { return hiddenVisibility(p, this.showRules ?? [], this.app.vault.configDir, this.settings.showHidden); }

  hiddenDefaultSection(p) {
    if (!this.settings.showHidden) return null;
    const s = String(p);
    const sl = s.lastIndexOf('/');
    if (s.charCodeAt(sl + 1) !== 46 || (sl > 0 && isHiddenPath(s.slice(0, sl)))) return null;
    return this._showRule(s, sl < 0 ? s : s.slice(sl + 1)) === AGENT ? null : this.settings.hiddenSection;
  }

  listedHidden(p) {
    if (!this.settings.showHidden) return null;
    const ps = String(p).split('/');
    const i = ps.findIndex((n) => n[0] === '.');
    if (i < 0) return null;
    const o = ps.slice(0, i + 1).join('/');
    return this._showRule(o, ps[i]) === AGENT ? o : null;
  }

  syncHidden({ invalidate = true } = {}) {
    this.showRules = parseShowList(this.settings.hidden);
    if (invalidate) this.classifier?.invalidate();
    if (!this.hiddenSupported) return this.hiddenSync;
    this.watchWindow();
    return (this.hiddenSync = this.hiddenSync
      .then(() => reconcileHiddenOnAdapter(this, this.reconcileDeletion))
      .catch((e) => console.error('Orbit Split View: could not update hidden folders', e)));
  }

  async hiddenRootFolders() {
    try {
      return (await this.app.vault.adapter.list('/')).folders
        .map((p) => p.split('/').pop())
        .filter((n) => n[0] === '.')
        .sort((a, b) => a.localeCompare(b));
    } catch {
      return [];
    }
  }

  async setHiddenFolder(p, choice) {
    if (!(await this.updateSettings({ hidden: linesForShow(this.settings.hidden, p, choice === 'default' ? null : choice !== 'hidden') })) || choice === 'hidden') return;
    await this.hiddenSync;
    const f = this.vaultItem(p);
    if (!f) return;
    if (choice !== 'default') {
      if (this.classifier.sectionOf(f) !== choice) await this.moveItems([f], choice);
      return;
    }
    const named = (l) => isLiteralLineFor(l, p);
    if (splitText(this.vaultText).some(named) || this.settings.rules.some(named)) {
      const rest = sourcedLines(this.vaultText, this.settings.rules).filter((l) => !named(l.text));
      await this.moveItems([f], ruleSection(parseRules(rest), describe(f)) ?? this.classifier.fallbackSection(f));
    }
  }

  hiddenChoice(p) {
    const l = this._showRule(p);
    if (!this.showsHidden(p)) return l === HUMAN || this.settings.showHidden ? 'hidden' : 'default';
    const s = this.sectionOfPath(p);
    return l !== AGENT && s === this.hiddenDefaultSection(p) ? 'default' : s;
  }

  sectionCounts() {
    const c = { [AGENT]: 0, [HUMAN]: 0, hidden: 0 };
    for (const i of this.app.vault.getAllLoadedFiles()) {
      if (isRoot(i)) continue;
      if (!(i instanceof TFolder || this.classifier.isDisplayable(i))) continue;
      if (isHiddenPath(i.path)) c.hidden++;
      if (i instanceof TFile) c[this.classifier.sectionOf(i)]++;
    }
    return c;
  }

  vaultItem(p) {
    const i = this.app.vault.getAbstractFileByPath(p);
    return i instanceof TFile || i instanceof TFolder ? i : null;
  }
  sectionOfPath(p) { return this._classifyPath(p, true, true) ?? HUMAN; }
  redrawSettings() { if (this.settingTab?.containerEl?.isShown?.()) this.settingTab.display(); }
  watchWindow() { if (typeof window !== 'undefined' && window.activeWindow && window.activeWindow !== window) this.gitTimerAway = true; }
  settleGit() { if (this.gitTimerAway) { this.gitTimerAway = false; this.nudgeGit(); } }

  applyLanguage() {
    const bef = getT();
    setLanguage(this.suite?.suiteLanguage?.() ?? (this.settings.language === 'auto' ? moment?.locale() : this.settings.language));
    prepareKitText();
    const ch = getT() !== bef;
    if (ch) for (const { command, prefix, name } of this.localizedCommands) command.name = `${prefix}${name()}`;
    return ch;
  }

  applySettingsReset() {
    this.showRules = parseShowList(this.settings.hidden);
    this.classifier.properties = new WeakMap();
    this.classifier.setRules(this.allRules());
  }

  async _applySettingsChange(prev, { external = false } = {}) {
    this.suite?.onSettingsChanged?.(prev);
    const hiddenChanged = !sameLines(prev.hidden, this.settings.hidden) || prev.showHidden !== this.settings.showHidden;
    this.applyLanguage();
    if (external) {
      if (prev.layout !== this.settings.layout || prev.switcher !== this.settings.switcher) this.updateSplit(true);
      else this.refresh();
      if (hiddenChanged) this.syncHidden({ invalidate: false });
      this.publishChange();
      this.redrawSettings();
      return;
    }
    this.refresh();
    if (hiddenChanged) await this.syncHidden({ invalidate: false });
    if (prev.layout !== this.settings.layout) await this.applyLayout();
    else if (prev.switcher !== this.settings.switcher && this.isPanes() && !this.splitOff) await this.ensurePanes();
    this.publishChange();
  }

  async onExternalSettingsChange() {
    await this.settingsWrite;
    return this._reloadSettings();
  }

  async _reloadSettings() {
    const { data, state } = await require('../runtime/plugin-data').readPluginData(this);
    if (state === 'unreadable' || (this.settingsUnreadable && state === 'missing') || this.unloading) return;
    this.settingsUnreadable = false;
    const next = this.sanitize(data);
    const fin = async () => {
      if (!this.setUpAwaitsTeamSettings) return;
      this.setUpAwaitsTeamSettings = false;
      if (this.firstRun || this.unloading) return;
      await this.ensuring;
      if (!this.unloading && this.isPanes() && !this.splitOff && this.app.workspace.getLeavesOfType(AGENT_VIEW).length) await this.ensurePanes();
    };
    if (sameValue(next, this.settings) && sameValue(next, this.savedSettings)) return fin();
    const prev = this.settings;
    this.settings = next;
    this.savedSettings = this.sanitize(next);
    this.applySettingsReset();
    await this._applySettingsChange(prev, { external: true });
    await fin();
  }

  iconic() {
    this.iconicState ??= { manager: null, unwrap: null };
    return attachIconicPlugin(this.app, this.iconicState, (info, unl) => {
      for (const [v, { repaint }] of this.iconicWatches) {
        if (unl) paintIconicView(v, info, true);
        else repaint();
      }
    });
  }

  markPaneGroups() {
    const panes = this.isPanes() && !this.splitOff;
    const keep = new Set();
    for (const l of this.paneLeaves()) {
      const g = l.parent;
      if (g?.containerEl && panes && (g.children?.length ?? 1) === 1) keep.add(g.containerEl);
    }
    syncClass((this.markedPaneGroups ??= new Set()), keep, 'split-explorer-pane-group');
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
    const leaves = this.paneLeaves();
    const kh = new Set();
    const ka = new Set();
    document?.body?.toggleClass?.('split-explorer-unified', on);
    for (const g of new Set(leaves.map((l) => l.parent).filter(Boolean))) {
      const el = g.containerEl;
      if (!on || !el || !(g.children ?? []).every((c) => leaves.includes(c))) continue;
      kh.add(el);
      const sibs = g.parent?.children;
      const idx = Array.isArray(sibs) ? sibs.indexOf(g) : -1;
      const prev = idx > 0 ? sibs[idx - 1]?.containerEl : el.previousElementSibling;
      if (prev) ka.add(prev);
    }
    syncClass((this.unifiedHidden ??= new Set()), kh, 'split-explorer-unified-hidden');
    syncClass((this.unifiedAbove ??= new Set()), ka, 'split-explorer-unified-above');
    this.paintTopSwitch();
  }

  topTabGroup() {
    const ws = this.app.workspace;
    const left = ws.leftSplit;
    if (!left) return null;
    const f = ws.getLeavesOfType(CORE_VIEW).find((l) => l.getRoot?.() === left);
    if (f?.parent?.tabHeaderContainerEl) return f.parent;
    const first = (n) => (n?.tabHeaderContainerEl ? n : (n?.children ?? []).map(first).find(Boolean) ?? null);
    return first(left);
  }

  async _openPaneLeaf(base, type, state, before = false) {
    const ws = this.app.workspace;
    const l = base ? ws.createLeafBySplit(base, 'horizontal', before) : ws.getLeftLeaf(true);
    await l.setViewState({ type, active: false, ...(state ? { state } : {}) });
    return l;
  }

  async showAgent() {
    if (!this.isPanes()) return this.showAgentSection(true);
    await this.setSplitOff(false);
    const l = this.app.workspace.getLeavesOfType(AGENT_VIEW)[0];
    if (l) await this.app.workspace.revealLeaf(l);
  }

  async setSplitOff(off) {
    this.splitOff = off;
    this.app.saveLocalStorage(SPLIT_OFF_KEY, off ? '1' : '0');
    if (off) for (const l of this.paneLeaves()) l.detach();
    else await this.ensurePanes();
    this.updateSplit();
  }

  async applyLayout() {
    const ws = this.app.workspace;
    if (this.isPanes()) {
      if (!this.splitOff) await this.ensurePanes();
    } else {
      for (const l of ws.getLeavesOfType(MIDDLE_VIEW)) l.detach();
      for (const l of this.paneLeaves()) l.parent?.containerEl?.removeClass?.('split-explorer-pane-group', 'split-explorer-pane-folded');
      if (!this.splitOff && !ws.getLeavesOfType(AGENT_VIEW).length) await this.showAgentSection(false);
    }
    this.updateSplit(true);
  }

  ensurePanes() {
    if (!this.isPanes() || this.splitOff) return Promise.resolve();
    if (this.ensuring) return this.ensuring;
    const ws = this.app?.workspace;
    const files = ws?.getLeavesOfType?.(CORE_VIEW)[0];
    if (!files) return Promise.resolve();
    return (this.ensuring = (async () => {
      const prev = ws.getMostRecentLeaf();
      for (const ls of [ws.getLeavesOfType(MIDDLE_VIEW), ws.getLeavesOfType(AGENT_VIEW)]) for (const x of ls.slice(1)) x.detach();
      const wantMid = this.computePaneFolders(true).middle.length > 0;
      let mid = ws.getLeavesOfType(MIDDLE_VIEW)[0] ?? null;
      let ag = ws.getLeavesOfType(AGENT_VIEW)[0] ?? null;
      let made = false;
      if (!wantMid && mid) {
        mid.detach();
        mid = null;
      }
      if (wantMid && !mid) {
        mid = await this._openPaneLeaf(files, MIDDLE_VIEW, { splitPane: 'middle' });
        made = true;
      }
      if (!ag) {
        ag = await this._openPaneLeaf(mid ?? files, AGENT_VIEW, { splitPane: AGENT });
        made = true;
      }
      if (made) {
        initLeaf(mid);
        initLeaf(ag);
      }
      this.markPaneGroups();
      if (made && prev && ws.getMostRecentLeaf() !== prev) ws.setActiveLeaf(prev, { focus: false });
    })()
      .catch((e) => this.fail('panes.open', 'could not open the panes', e))
      .finally(() => { this.ensuring = null; })
      .then(() => this.updateSplit()));
  }

  async showAgentSection(reveal) {
    const ws = this.app.workspace;
    let l = ws.getLeavesOfType(AGENT_VIEW)[0];
    if (!l) {
      const prev = ws.getMostRecentLeaf();
      l = await this._openPaneLeaf(ws.getLeavesOfType(CORE_VIEW)[0], AGENT_VIEW, null, this.settings.position === 'above');
      if (this.agentViews.has(l.view)) initLeaf(l);
      if (prev && prev !== l) ws.setActiveLeaf(prev, { focus: false });
    }
    if (reveal) await ws.revealLeaf(l);
    this.updateSplit();
    return l;
  }

  hideAgentSection() {
    for (const l of this.app.workspace.getLeavesOfType(AGENT_VIEW)) l.detach();
    this.updateSplit();
  }

  async placeAgentSection() {
    const ls = this.app.workspace.getLeavesOfType(AGENT_VIEW);
    if (!ls.length || this.isPanes()) return;
    for (const l of ls) l.detach();
    await this.showAgentSection(false);
  }

  updateSplit(force = false) {
    if (this.unloading) return;
    const ws = this.app.workspace;
    const views = this.explorerViews();
    if (!this.patched && views[0] && this.patchExplorer(Object.getPrototypeOf(views[0]))) force = true;
    const mids = ws.getLeavesOfType(MIDDLE_VIEW);
    this.pruneViews(views);
    if (!this.isPanes() && mids.length && !this.listsRepair) {
      this.listsRepair = scheduleTimeout(() => {
        this.listsRepair = null;
        if (!this.isPanes()) for (const l of ws.getLeavesOfType(MIDDLE_VIEW)) l.detach();
      }, 1000);
    }
    const middleOpen = mids.length > 0;
    const active = ws.getLeavesOfType(AGENT_VIEW).length > 0 && (!this.isPanes() || !this.splitOff);
    const unified = this.isUnified();
    const panesChanged = middleOpen !== this.middleOpen;
    const changed = force || panesChanged || active !== this.splitActive || unified !== this.wasUnified;
    const ids = (this.layoutIds ??= new WeakMap());
    const id = (o) => (!o || typeof o !== 'object' ? 0 : ids.get(o) ?? (ids.set(o, (this.nextLayoutId = (this.nextLayoutId ?? 0) + 1)), this.nextLayoutId));
    const pl = (l) => `${id(l)}.${id(l?.view)}.${id(l?.parent)}.${l?.parent?.children?.length ?? 0}`;
    const top = this.topTabGroup();
    const sig = [
      this.isPanes() ? 'panes' : 'lists',
      this.splitOff ? 1 : 0,
      this.sections.foldedKeys().join(','),
      active ? 1 : 0,
      unified ? 1 : 0,
      `${id(top)}.${top?.children?.length ?? 0}`,
      ...views.map((v) => `${id(v)}:${pl(v.leaf)}`),
      ...this.paneLeaves().map(pl),
    ].join('|');
    if (!changed && sig === this.splitSignature) return;
    Object.assign(this, { splitSignature: sig, splitActive: active, wasUnified: unified, middleOpen });
    this.markPaneGroups();
    this.applyUnified();
    if (changed) this.refresh();
    else for (const v of views) this.decorate(v);
    this.applySections();
    if (panesChanged && this.isPanes()) this.publishChange();
  }

  pruneViews(views) {
    const live = new Set(views);
    for (const [v, { observer, repaint }] of this.iconicWatches) {
      if (!live.has(v)) {
        observer.disconnect();
        repaint.cancel?.();
        this.iconicWatches.delete(v);
      }
    }
    for (const v of [...this.rowObservers.keys()]) if (!live.has(v)) this.unwatchRowResize(v);
    for (const [v, row] of [...this.rows.entries()]) {
      if (!live.has(v)) {
        this.unwatchRowResize(v);
        row?.remove?.();
        this.rows.delete(v);
      }
    }
    for (const v of [...this.modeButtons.keys()]) if (!live.has(v)) this.removeModeButtons(v);
    for (const v of [...this.viewHooks.keys()]) if (!live.has(v)) this.releaseView(v);
    this.suite?.pruneViews?.(views);
  }

  setAgentFolded(f) { return this.setSectionFolded(AGENT, f); }
  setSectionFolded(key, f) {
    const ch = this.sections.setFolded(key, f);
    for (const v of this.explorerViews()) if (this.rows.has(v)) this.paintRow(v);
    return ch;
  }
  canFoldSection(key) {
    return ['upper', 'middle', AGENT].includes(key) && this.isPanes() && this.splitActive && !this.isUnified() && Boolean(this.paneView(key));
  }
  applySections() { this.sections.apply(); }
  saveScopes() { this.app.saveLocalStorage(SCOPE_KEY, { ...this.scopes }); }
  _saveReveals() { this.app.saveLocalStorage(REVEALS_KEY, this.reveals.size ? [...this.reveals].sort() : null); }

  removeRow(v) {
    this.unwatchRowResize(v);
    this.cancelSwitcherMeasure(v);
    this.rows.get(v)?.remove();
    this.rows.delete(v);
    const el = this.containerOf(v);
    if (el) {
      el._orbitPane = false;
      el.removeClass('split-explorer-pane');
    }
  }

  paneFolders(pane) {
    if (pane === AGENT) return [];
    const { generation } = this.classifier;
    const { switcher } = this.settings;
    const middleOpen = this.middleOpen !== false;
    if (this.paneCache?.generation !== generation || this.paneCache.switcher !== switcher || this.paneCache.middleOpen !== middleOpen) {
      const { upper, middle } = this.computePaneFolders(middleOpen);
      this.paneCache = {
        generation, switcher, middleOpen, upper, middle,
        tops: { upper: new Set(upper.map((e) => e.folder.path)), middle: new Set(middle.map((e) => e.folder.path)) },
      };
    }
    return this.paneCache[pane] ?? [];
  }

  paneTops(pane) {
    this.paneFolders(pane);
    return this.paneCache?.tops?.[pane] ?? new Set();
  }

  computePaneFolders(middleOpen = true) {
    const top = this.app.vault.getRoot().children.filter((i) => i instanceof TFolder);
    const find = (n) => top.find((f) => f.name === n) ?? top.find((f) => f.name.toLowerCase() === n.toLowerCase());
    const used = new Set();
    const gs = [];
    for (const grp of parseSwitcher(this.settings.switcher)) {
      const ls = [];
      for (const { folder: n, icon } of grp) {
        const f = find(n);
        if (f && !used.has(f.path)) {
          used.add(f.path);
          ls.push({ folder: f, icon });
        }
      }
      if (ls.length) gs.push(ls);
    }
    const rest = top
      .filter((f) => !used.has(f.path) && this.classifier.shows(f, HUMAN))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((folder) => ({ folder, icon: 'folder' }));
    if (!gs.length) return { upper: rest, middle: [] };
    return middleOpen ? { upper: gs[0], middle: [...gs.slice(1).flat(), ...rest] } : { upper: [...gs.flat(), ...rest], middle: [] };
  }

  paneOfPath(p) { return this.paneTops('middle').has(String(p).split('/')[0]) ? 'middle' : 'upper'; }
  scopeFolder(v = null) { return v ? this.targetFolder(this.paneOf(v)) : null; }

  _usableTarget(pane, f) {
    if (!(f instanceof TFolder)) return false;
    if (isRoot(f)) return this.allowRootTarget();
    const v = this.paneView(pane);
    const s = v ? this.viewSection(v) : null;
    const a = this.archivePath();
    return Boolean(s && (!a || !inside(f.path, a))) && (f === this.targetFolder(pane) || this.listed(v, f, s));
  }

  targetFolder(pane, { picked = false } = {}) {
    if (picked && Object.hasOwn(this.targets, pane)) {
      const p = this.targets[pane];
      const f = p === '' ? this.app.vault.getRoot() : this.vaultItem(p);
      if (this._usableTarget(pane, f)) return f;
      delete this.targets[pane];
    }
    if (!this.isPanes() || !this.splitActive || pane === AGENT || (pane === 'upper' && this.isUnified())) return null;
    const p = this.scopes[pane] ?? this.paneFolders(pane)[0]?.folder.path ?? '';
    const f = p ? this.vaultItem(p) : null;
    return f instanceof TFolder && f.parent && isRoot(f.parent) ? f : null;
  }

  setTarget(v, item) {
    if (!item || !this.viewSection(v)) return;
    const f = item instanceof TFolder ? item : item.parent;
    if (f instanceof TFolder) this.targets[this.paneOf(v)] = isRoot(f) ? '' : f.path;
  }

  _inPaneScope(pane, item, d, scope, allowSelf) {
    if (scope) {
      if (!allowSelf && item === scope) return false;
      const sd = describeFast(scope);
      return d.lowerPath === sd.lowerPath || d.lowerPath.startsWith(sd.lowerPrefix);
    }
    return d.isRoot || (d.slash < 0 && !d.folder ? pane === 'upper' : this.paneTops(pane).has(d.top));
  }

  mayList(v, f, s, scope = this.scopeFolder(v)) {
    const pane = this.paneOf(v);
    return (!this.isPanes() || pane === AGENT || this._inPaneScope(pane, f, describeFast(f), scope, true)) && (this.classifier.maskOf(f) & BIT[s]) !== 0;
  }

  activePane() {
    const v = this.app.workspace.activeLeaf?.view;
    return this.splitActive && v && this.explorerViews().includes(v) && this.viewSection(v) ? this.paneOf(v) : null;
  }

  _openPicker(folders, placeholder, choose) {
    const Picker = folderPicker();
    if (!Picker) return;
    const dp = (f) => f.path.split('/').length;
    const sorted = [...folders].sort((a, b) => ((dp(a) === 1) !== (dp(b) === 1) ? (dp(a) === 1 ? -1 : 1) : a.path.localeCompare(b.path)));
    if (this.allowRootTarget()) sorted.unshift(this.app.vault.getRoot());
    new Picker(this.app, { folders: sorted, text: (f) => (isRoot(f) ? `/ (${getT().moveRootName})` : f.path), placeholder, choose }).open();
  }

  choosePaneFolder(v, kind, create) {
    const pane = this.paneOf(v);
    const s = this.viewSection(v);
    const fs = this.app.vault.getAllLoadedFiles().filter(
      (i) => i instanceof TFolder && !isRoot(i) && this._usableTarget(pane, i) && !this.createRefusal(kind, i, s, { quiet: true }),
    );
    this._openPicker(fs, getT().createPlaceholder, (f) => {
      this.targets[pane] = isRoot(f) ? '' : f.path;
      void create(f);
    });
  }

  createRefusal(kind, f, s = null, opts = {}) {
    const par = f ?? this.app.vault.getRoot();
    const r = this.mayChange('create', null, isRoot(par) ? '' : par.path, opts);
    if (r) {
      if (typeof r === 'string') return r;
      if (r.kind === 'top' || r.kind === 'protected') return r.kind;
      if (r.kind === 'access') return `access:${String(r.who || '').split(',').map((x) => x.trim()).filter(Boolean).join(',')}`;
      return String(r.kind || r);
    }
    return s && (this.suite?.usesNoteRules?.() || (kind !== 'file' && kind !== 'md')) && !this.mayWriteRules() && this.classifier.sectionOf(par) !== s ? 'protected' : null;
  }

  allowedParent(f) {
    const par = f ?? this.app.vault.getRoot();
    const ok = (x) => x && !this.mayChange('create', null, isRoot(x) ? '' : x.path, { quiet: true });
    return ok(par) ? par : [this.targetFolder('upper', { picked: true }), this.suite?.fallbackFolder?.()].find(ok) ?? par;
  }

  claimCreated(item, v, s) {
    if (v && s) {
      this.assignCreated(item, s);
      this.uncover(v, item, s);
    }
    const sec = s ?? this.classifier.sectionOf(item);
    const panes = this.isPanes() && this.splitActive && !this.isUnified();
    const owner = sec === AGENT ? v ?? this.paneView(AGENT) : panes ? this.paneView(this.paneOfPath(item.path)) : v;
    if (owner) this.created.set(item, owner);
  }

  modeOf(v) { return this.modes[this.modePane(v)] ?? {}; }
  modePane(v) { return this.isPanes() ? this.paneOf(v) : this.agentViews.has(v) ? AGENT : 'upper'; }

  _homeOf(item, s) {
    const ch = [];
    for (let c = item; c && !isRoot(c); c = c.parent) ch.unshift(c);
    const o = ch.find((c) => !this.classifier.visible(c, s)) ?? item;
    return o.parent && !isRoot(o.parent) ? o.parent.path : '';
  }

  _foldersWith(v, s, k, under = null) {
    const out = [];
    const root = this.scopeFolder(v) ?? this.app.vault.getRoot();
    const walk = (f) => {
      if (!(this.classifier.masksOf(f)[k] & BIT[s])) return;
      out.push(f);
      for (const c of f.children) if (c instanceof TFolder) walk(c);
    };
    walk(under ?? root);
    if (!out.includes(root) && !under) out.unshift(root);
    return out;
  }

  listed(v, item, s = this.viewSection(v), scope = undefined) {
    if (!s || !item) return false;
    const d = describeFast(item);
    if (!d.folder && this.classifier.sectionOf(item) !== s) return false;
    const panes = this.isPanes();
    const pane = this.paneOf(v);
    if (panes) {
      if (pane === AGENT) return d.folder ? (this.classifier.maskOf(item) & BIT[s]) !== 0 : true;
      if (!this._inPaneScope(pane, item, d, scope === undefined ? this.scopeFolder(v) : scope, false)) return false;
    }
    const shown = this.modes[panes ? pane : this.agentViews.has(v) ? AGENT : 'upper'];
    if (!d.folder) {
      const k = this.classifier.kindOf(item);
      return !k || Boolean(shown?.[k]) || (this.reveals.size > 0 && this.reveals.has(`${k}:${this._homeOf(item, s)}`));
    }
    const m = this.classifier.masksOf(item);
    const b = BIT[s];
    if (m.none & b) return true;
    const rec = (m.record & b) !== 0;
    const aud = (m.audit & b) !== 0;
    if (!rec && !aud) return false;
    if (shown && ((rec && shown.record) || (aud && shown.audit))) return true;
    if (!this.reveals.size) return false;
    const h = this._homeOf(item, s);
    return (rec && this.reveals.has(`record:${h}`)) || (aud && this.reveals.has(`audit:${h}`));
  }

  setScope(v, p, { toggle = false } = {}) {
    const pane = this.paneOf(v);
    if (pane === AGENT) return;
    if (this.isSpecialListOpen(v)) this.closeSpecialList(v);
    this.scopes[pane] = toggle && (this.scopeFolder(v)?.path ?? '') === p ? '' : p;
    this.saveScopes();
    delete this.targets[pane];
    this.suite?.onScopeChanged?.(v);
    this.decorate(v);
    v.sort?.();
    v.onFileOpen?.(this.app.workspace.getActiveFile());
    this.suite?.expandOwnFolders?.();
  }

  scopeTo(v, item) {
    const cur = this.scopeFolder(v);
    if (!item.path.includes('/')) {
      if (cur) this.setScope(v, '');
      return;
    }
    const top = item.path.split('/')[0];
    if (cur && cur.path !== top) this.setScope(v, top);
  }

  measureSwitcherSoon(v) {
    if (!this.switcherMeasures.has(v)) {
      this.switcherMeasures.set(v, require('../runtime/frame').frameScheduler(this.frameOf(v)).read(() => {
        this.switcherMeasures.delete(v);
        this.syncSwitcherOverflow(v);
      }));
    }
  }
  cancelSwitcherMeasure(v) {
    const c = this.switcherMeasures.get(v);
    if (c) {
      this.switcherMeasures.delete(v);
      c();
    }
  }
  unwatchRowResize(v) {
    this.markScopes?.get(v)?.();
    this.markScopes?.delete(v);
    this.rowObservers?.get(v)?.disconnect();
    this.rowObservers?.delete(v);
  }

  syncSwitcherOverflow(v) {
    const refs = this.rows?.get(v)?._refs;
    const left = refs?.left;
    if (!left) return;
    const { wrap, prevBtn, nextBtn, switches } = refs;
    const sw = Number(left.scrollWidth) || 0;
    const cw = Number(left.clientWidth) || 0;
    const sl = Number(left.scrollLeft) || 0;
    const ov = sw > cw + 1;
    const ovL = ov && sl > 1;
    const ovR = ov && sl + cw < sw - 1;
    for (const [k, cls, val] of [['_orbitOvLeft', 'has-overflow-left', ovL], ['_orbitOvRight', 'has-overflow-right', ovR]]) {
      if (left[k] !== val) {
        left[k] = val;
        left.toggleClass?.(cls, val);
        wrap?.toggleClass?.(cls, val);
      }
    }
    const t = getT();
    const hL = [];
    const hR = [];
    if (ov) {
      const base = left.offsetParent && Number.isFinite(left.offsetLeft) ? left.offsetLeft : 0;
      for (const el of switches ?? []) {
        const n = el.dataset?.name || el.getAttribute?.('aria-label') || el.dataset?.scope || '';
        if (!n || !Number.isFinite(el.offsetLeft) || !Number.isFinite(el.offsetWidth)) continue;
        const pos = el.offsetLeft - (el.offsetParent && el.offsetParent !== left ? base : 0);
        if (pos < sl - 2) hL.push(n);
        if (pos + el.offsetWidth > sl + cw + 2) hR.push(n);
      }
    }
    const sync = (b, hide, tip, cnt) => {
      if (!b) return;
      setDomFlag(b, '_orbitHidden', 'is-hidden', hide, 'aria-hidden');
      if (cnt !== undefined && b.dataset && b.dataset.count !== cnt) {
        b.dataset.count = cnt;
        b.setAttribute?.('data-count', cnt);
      }
      setDomTip(b, tip, setTooltip, 'bottom');
    };
    sync(prevBtn, !ovL, hL.length ? t.switcherPrevFolders(hL) : t.switcherPrev);
    sync(nextBtn, !ovR, hR.length ? t.switcherHiddenFolders(hR) : t.switcherNext, ovR && hR.length ? `+${hR.length}` : '');
  }

  paintModeButtons(v) {
    const t = getT();
    let bs = this.modeButtons.get(v);
    if (!bs || !bs.record.isConnected || !bs.audit.isConnected) {
      if (typeof v.headerDom?.addNavButton !== 'function') return;
      for (const k of KINDS) bs?.[k]?.remove();
      bs = {};
      for (const k of KINDS) {
        const el = v.headerDom.addNavButton(KIND_ICONS[k], '', () => this.setMode(v, k, !this.modeOf(v)[k]), 'split-explorer-mode-button');
        if (!el.querySelector('svg')) setIcon(el, k === 'audit' ? 'file-search' : 'history');
        bs[k] = el;
      }
      this.modeButtons.set(v, bs);
    }
    for (const k of KINDS) {
      const on = Boolean(this.modeOf(v)[k]);
      bs[k].toggleClass('is-active', on);
      bs[k].setAttribute('aria-pressed', String(on));
      setDomTip(bs[k], t.modeButton[k], setTooltip);
    }
  }

  removeModeButtons(v) {
    const b = this.modeButtons.get(v);
    for (const k of KINDS) b?.[k]?.remove();
    this.modeButtons.delete(v);
  }

  setMode(v, k, on) {
    const pane = this.modePane(v);
    if (!KINDS.includes(k) || (this.isPanes() && pane === AGENT) || this.isSpecialListOpen(v)) return;
    this.modes[pane] = { ...this.modes[pane], [k]: Boolean(on) };
    this.decorate(v);
    const s = this.viewSection(v);
    if (s) this.refreshFolders(v, this._foldersWith(v, s, k));
  }

  revealIn(f, k, on) {
    const key = `${k}:${f && !isRoot(f) ? f.path : ''}`;
    if (on) this.reveals.add(key);
    else this.reveals.delete(key);
    this._saveReveals();
    for (const v of this.explorerViews()) {
      const s = this.viewSection(v);
      const ls = s ? this._foldersWith(v, s, k, f) : [];
      if (ls.length) this.refreshFolders(v, ls);
    }
  }

  uncover(v, item, s) {
    if (!s || this.listed(v, item, s)) return;
    const k = KINDS.find((e) => this.classifier.visible(item, s, e));
    if (!k) return;
    const h = this._homeOf(item, s);
    const f = h ? this.vaultItem(h) : this.app.vault.getRoot();
    if (f instanceof TFolder) this.revealIn(f, k, true);
  }

  renameReveals(oldPath, newPath) {
    let ch = false;
    for (const key of [...this.reveals]) {
      const at = key.indexOf(':');
      const p = key.slice(at + 1);
      if (p && inside(p, oldPath)) {
        this.reveals.delete(key);
        this.reveals.add(`${key.slice(0, at)}:${renamedPath(p, oldPath, newPath)}`);
        ch = true;
      }
    }
    if (ch) this._saveReveals();
  }

  kindCounts() {
    const c = this.classifier;
    if (this.kindTotals?.generation !== c.generation) {
      const tot = { generation: c.generation, record: 0, audit: 0 };
      for (const f of this.app.vault.getFiles()) {
        const k = c.isDisplayable(f) ? c.kindOf(f) : null;
        if (k) tot[k]++;
      }
      this.kindTotals = tot;
    }
    return this.kindTotals;
  }

  createItem(v, kind, ev) {
    this._markTemp('headerClick', v);
    const fn = kind === 'folder' ? v.onCreateNewFolderClick : v.onCreateNewNoteClick;
    if (typeof fn === 'function') fn.call(v, ev ?? (typeof MouseEvent === 'function' ? new MouseEvent('click') : null));
    else v.createAbstractFile?.(kind, null, 'tab');
  }

  _paneEntries(v, incCreate) {
    const t = getT();
    const es = [];
    const sep = () => { if (es.length && es[es.length - 1]) es.push(null); };
    const add = (...a) => es.push(a);
    if (incCreate) {
      for (const [k, , ic, kind] of NEW_ITEMS) add(t[k], ic, () => this.createItem(v, kind));
      sep();
    }
    if (this.isPanes() && this.paneOf(v) !== AGENT) {
      const cur = this.scopeFolder(v)?.path ?? '';
      add(t.showAllPane, 'folders', () => this.setScope(v, ''), !cur);
      for (const { folder: f, icon } of this.paneFolders(this.paneOf(v))) {
        add(f.name, icon || 'folder', () => this.setScope(v, f.path, { toggle: true }), cur === f.path);
      }
      sep();
    }
    if (typeof v.setSortOrder === 'function') {
      for (const o of SORT_ORDERS) add(t.sortOrder[o], null, () => v.setSortOrder(o), v.sortOrder === o);
      sep();
    }
    if (typeof v.tree?.setCollapseAll === 'function' || v.fileItems) {
      add(t.collapseAll, 'chevrons-down-up', () => void expandAllNonBlocking(v, true, () => Boolean(this.unloading)));
      add(t.expandAll, 'chevrons-up-down', () => void expandAllNonBlocking(v, false, () => Boolean(this.unloading)));
    }
    if (typeof v.onToggleAutoReveal === 'function') add(t.autoReveal, 'gallery-vertical', () => v.onToggleAutoReveal(), Boolean(v.autoRevealFile));
    while (es.length && !es[es.length - 1]) es.pop();
    return es;
  }

  _fillMenu(menu, es) {
    for (const e of es) {
      if (!e) menu.addSeparator?.();
      else addMenuItem(menu, e[0], e[1], e[2], { checked: e[3] });
    }
  }

  _addNewHere(menu, v, f) {
    const t = getT();
    for (const [, k, ic, kind] of NEW_ITEMS) {
      addMenuItem(menu, t[k], ic, () => v.createAbstractFile?.(kind, f, false), { sec: 'action-primary', own: true });
    }
  }

  newMenu(v, ev) {
    if (typeof Menu !== 'function') return;
    const t = getT();
    const m = new Menu();
    for (const [k, , ic, kind] of NEW_ITEMS) addMenuItem(m, t[k], ic, () => this.createItem(v, kind));
    m.showAtMouseEvent(ev);
  }

  moreMenu(v, ev) {
    if (typeof Menu !== 'function' || !v) return;
    const m = new Menu();
    this._fillMenu(m, this._paneEntries(v, true));
    m.showAtMouseEvent(ev);
  }

  folderMenu(v, f, ev) {
    if (typeof Menu !== 'function' || !v || !(f instanceof TFolder)) return;
    ev?.preventDefault?.();
    ev?.stopPropagation?.();
    this.setTarget(v, f);
    if (this.splitActive) this._markTemp('contextView', v, 'contextTimer');
    const m = new Menu();
    this._addNewHere(m, v, f);
    this.app.workspace?.trigger?.('file-menu', m, f, 'file-explorer-context-menu', v.leaf ?? null);
    if (!m._splitExplorerHandled) this.addMenuItems(m, [f], 'file-explorer-context-menu', v.leaf ?? null);
    m.showAtMouseEvent?.(ev);
  }

  addMenuItems(menu, files, source = null, leaf = null) {
    if (menu && typeof menu === 'object') menu._splitExplorerHandled = true;
    const t = getT();
    const items = files.filter(isItem);
    const one = items.length === 1;
    const own = (mi) => ((mi.splitExplorerOwn = true), mi);
    if (this.splitActive) this.suite?.guardMenu?.(menu, items);
    const vs = source === 'file-explorer-context-menu' ? this.explorerViews() : [];
    const v = vs.length
      ? ([this.contextView, leaf?.view, this.app.workspace.activeLeaf?.view].find((x) => x && vs.includes(x)) ?? null)
      : null;
    if (one && items[0] instanceof TFile && items[0].parent && v) this._addNewHere(menu, v, items[0].parent);
    if (one) this.suite?.addSingleItemMenus?.(menu, items[0], own);
    const tops = Boolean(this.refusalOf('move', items, undefined, { quiet: true }));
    if (items.length && !tops) {
      addMenuItem(menu, one ? t.moveToMenu : t.moveManyToMenu(items.length), 'folder-input', () => this.pickFolder(items), { sec: 'action', own: true });
    }
    const arch = this.archivePath();
    const archivable = arch && !tops ? items.filter((i) => !inside(i.path, arch) && !inside(arch, i.path)) : [];
    if (archivable.length) addMenuItem(menu, t.archiveMenu, 'archive', () => this.archiveItems(archivable), { sec: 'action', own: true });
    if (!this.splitActive) return;
    const c = this.classifier;
    const writable = (list) => list.length && !this._markRefusal(list, { quiet: true });
    for (const s of SECTIONS) {
      const mv = items.filter((i) => c.sectionOf(i) !== s);
      if (mv.length && !this._sectionRefusal(mv, { quiet: true })) addMenuItem(menu, one ? t.moveTo[s] : t.moveManyTo[s](mv.length), ICONS[s], () => this.moveItems(mv, s), { sec: 'action' });
    }
    const dir = one && items[0] instanceof TFolder ? items[0] : null;
    const fSec = dir ? c.revealSection(dir) : null;
    if (dir && c.visible(dir, fSec)) {
      for (const k of KINDS) {
        if (c.masksOf(dir)[k] & BIT[fSec]) {
          const on = this.reveals.has(`${k}:${dir.path}`);
          addMenuItem(menu, on ? t.hideHere[k] : t.showHere[k], KIND_ICONS[k], () => this.revealIn(dir, k, !on), { sec: 'action' });
        }
      }
    }
    const untagged = (i) => {
      const l = ruleKind(c.kinds, describe(i));
      return l === undefined ? c.kindOf(i.parent) : l;
    };
    for (const k of KINDS) {
      const set = items.filter((i) => c.kindOf(i) !== k);
      const clr = items.filter((i) => c.kindOf(i) === k && (!isNote(i) || (c.tagKinds.get(i) === k && untagged(i) !== k)));
      if (writable(set)) addMenuItem(menu, one ? t.markMenu[k] : t.markManyMenu[k](set.length), KIND_ICONS[k], () => this.markItems(set, k, true), { sec: 'action' });
      if (writable(clr)) addMenuItem(menu, one ? t.unmarkMenu[k] : t.unmarkManyMenu[k](clr.length), 'list-restart', () => this.markItems(clr, k, false), { sec: 'action' });
    }
    if (v && this.isPanes()) {
      const es = this._paneEntries(v, false);
      const list = es.filter(Boolean);
      if (!list.length) return;
      let sub = false;
      menu.addItem((mi) => {
        own(mi).setSection?.('pane-view');
        const sm = typeof mi.setSubmenu === 'function' ? (mi.setTitle(t.paneOptions).setIcon?.('sliders-horizontal'), mi.setSubmenu()) : null;
        if (sm) {
          sub = true;
          this._fillMenu(sm, es);
          return;
        }
        const [ti, ic, fn, ch] = list[0];
        mi.setTitle(ti);
        if (ic) mi.setIcon?.(ic);
        if (ch !== undefined) mi.setChecked?.(ch);
        mi.onClick(fn);
      });
      if (!sub) for (const [ti, ic, fn, ch] of list.slice(1)) addMenuItem(menu, ti, ic, fn, { sec: 'pane-view', own: true, checked: ch });
    }
  }

  pickFolder(files) {
    const items = outermostItems(files.filter(isItem));
    if (!items.length) return;
    const r = this.refusalOf('move', items);
    if (r) {
      this.noticeRefusal(r);
      return;
    }
    const fs = this.app.vault.getAllLoadedFiles().filter(
      (i) => i instanceof TFolder && !isRoot(i) && !items.some((m) => m instanceof TFolder && inside(i.path, m.path)) && !this.protects(i.path),
    );
    this._openPicker(fs, getT().movePlaceholder, (f) => void this.moveToFolder(items, f));
  }

  _handlesDrops(v) { return this.splitActive && Boolean(this.viewSection(v) || (this.isUnified() && this.paneOf(v) === 'upper')); }
  _isArchiveDrop(items, tgt) { const a = this.archivePath(); return Boolean(a) && inside(tgt, a) && items.some((i) => !inside(i.path, a)); }
  _stopHover() { cancelTimeout(this.hover?.timer); this.hover = null; }
  endDrag() { this.dragSection = this.dragAsked = null; this._stopHover(); }
  archivePath() { return this.settings.archive || null; }

  _hoverOpen(item) {
    if (this.hover?.item === item) return;
    this._stopHover();
    if (!item) return;
    const timer = scheduleTimeout(() => {
      if (this.hover?.item === item) {
        this.hover = null;
        if (item.collapsed) item.setCollapsed(false, true);
      }
    }, HOVER_OPEN_MS);
    this.hover = { item, timer };
  }

  _dropPlace(v, node) {
    const list = v.navFileContainerEl;
    const items = v.fileItems && typeof v.fileItems === 'object' ? v.fileItems : {};
    let row = null;
    for (let el = node instanceof Element ? node : node?.parentElement; el && el !== list; el = el.parentElement) {
      if (!row && el.classList?.contains('nav-file')) row = el;
      if (!el.classList?.contains('nav-folder') || !el.classList.contains('tree-item')) continue;
      const path = el.querySelector(':scope > .nav-folder-title')?.dataset?.path;
      const it = path === undefined ? null : items[path];
      if (it?.file instanceof TFolder && it.el === el) return { folder: it.file, el, area: false };
    }
    const fp = row?.querySelector(':scope > .nav-file-title')?.dataset?.path;
    const file = fp === undefined ? null : items[fp]?.file;
    if (file?.parent) return { folder: file.parent, el: list, area: false };
    return { folder: this.viewSection(v) ? this.targetFolder(this.paneOf(v)) : this.app.vault.getRoot(), el: list, area: true };
  }

  _isCross(items, s) {
    const from = this.dragSection && this.dragSection !== 'all' ? this.dragSection : null;
    return from ? from !== s : items.some((i) => this.classifier.sectionOf(i) !== s);
  }

  copyPath(file, folder) {
    const base = isRoot(folder) ? '' : `${folder.path}/`;
    const name = file.name;
    const dot = file instanceof TFolder ? -1 : name.lastIndexOf('.');
    const ext = dot > 0 && dot < name.length - 1 ? name.slice(dot + 1) : '';
    const stem = ext ? name.slice(0, dot) : name;
    return this.app.vault.getAvailablePath?.(base + stem, ext) ?? base + name;
  }

  async pasteItems(view, { paths, operation }) {
    const focus = view.tree?.focusedItem?.file;
    const folder = focus ? (focus instanceof TFolder ? focus : focus.parent)
      : this.viewSection(view) ? this.targetFolder(this.paneOf(view), { picked: true }) : this.app.vault.getRoot();
    if (!(folder instanceof TFolder)) {
      new Notice(getT().dropOnFolder);
      return [];
    }
    if (!Array.isArray(paths) || !paths.length || !paths.every(safeVaultPath)) throw new Error('The clipboard names no items of this vault.');
    const selected = new Map((operation === 'cut' ? view.itemsBeingCut ?? [] : []).map(({ file }) => [file.path, file]));
    const files = paths.map((path) => {
      const file = this.vaultItem(path);
      this._checkItem(selected.get(path) ?? file, path);
      return file;
    });
    const items = outermostItems(files);
    if (items.some((file) => file instanceof TFolder && inside(folder.path, file.path))) {
      new Notice(getT().dropSelf);
      return [];
    }
    const target = folder.path;
    const picked = items.map((file) => ({ file, path: file.path }));
    const paste = async () => {
      if (!isRoot(folder)) this._checkItem(folder, target);
      for (const { file, path } of picked) this._checkItem(file, path);
      if (operation === 'cut') {
        await this.moveToFolder(items, folder);
        return picked.filter(({ file, path }) => file.path !== path).map(({ file }) => file.path);
      }
      const check = (file, opts) => {
        const to = this.copyPath(file, folder);
        requireChange(this.mayChange('copy', file, to, opts));
        return to;
      };
      for (const file of items) check(file);
      const copied = [];
      for (const { file, path } of picked) {
        if (!isRoot(folder)) this._checkItem(folder, target);
        this._checkItem(file, path);
        const to = check(file, { quiet: true });
        await this.app.vault.copy(file, to);
        copied.push(to);
      }
      return copied;
    };
    return typeof view.workQueue?.queue === 'function' ? view.workQueue.queue(paste) : paste();
  }

  _dropDecision(v, node, ev) {
    const t = getT();
    const items = itemsOf(this.app.dragManager?.draggable).filter(isItem);
    const place = this._dropPlace(v, node);
    if (!items.length) {
      const files = Array.from(ev?.dataTransfer?.types ?? []).includes('Files');
      if (!files || this.app.dragManager?.draggable) return null;
      if (place.area && this.viewSection(v)) return { refuse: t.dropOnFolder };
      const folder = place.area ? this.app.vault.getRoot() : place.folder;
      const opts = { quiet: ev?.type !== 'drop' };
      let ref = this.mayChange('create', null, isRoot(folder) ? '' : folder.path, opts);
      for (const file of Array.from(ev?.dataTransfer?.files ?? [])) {
        if (ref) break;
        if (file.name) ref = this.mayChange('create', null, this.copyPath(file, folder), opts);
      }
      return ref ? { refuse: this.refusalText(ref), reason: ref } : null;
    }
    const folder = place.folder;
    const target = !folder || isRoot(folder) ? '' : folder.path;
    const archive = this._isArchiveDrop(items, target);
    const s = this.viewSection(v);
    const cross = !archive && Boolean(s) && this._isCross(items, s);
    if (cross && this._ruleDropRefusal(items, s, folder)) {
      return { refuse: this.protectedText(), reason: 'protected' };
    }
    if (!folder) return cross ? { items, section: s, sectionOnly: true, action: t.moveTo[s], hoverEl: place.el } : { refuse: t.dropOnFolder };
    if (items.some((i) => i instanceof TFolder && inside(target, i.path) && !(cross && target.toLowerCase() === i.path.toLowerCase()))) return { refuse: t.dropSelf };
    const moves = items.filter((i) => archive || parentOf(i.path).toLowerCase() !== target.toLowerCase());
    if (!cross && !moves.length) return { refuse: t.dropHere, same: true };
    const ref = this._dropRefusal(moves, target, archive, ev?.type !== 'drop');
    if (ref) return { refuse: this.refusalText(ref), reason: ref };
    const item = target ? v.fileItems?.[target] : null;
    return {
      items, target, section: s ?? null, cross, archive,
      action: archive ? t.archiveMenu : t.dropInto(target ? folder.name : t.moveRootName),
      hoverEl: place.el,
      open: !place.area && item?.collapsed && typeof item.setCollapsed === 'function' ? item : null,
    };
  }

  _dropRefusal(moves, target, archive, over) {
    const dragged = over ? this.app.dragManager?.draggable : null;
    if (!dragged) return this.moveRefusal(moves, target, archive, { quiet: over });
    if (this.dragAsked?.dragged !== dragged) this.dragAsked = { dragged, refusals: new Map() };
    const { refusals } = this.dragAsked;
    if (!refusals.has(target)) refusals.set(target, this.moveRefusal(moves, target, archive, { quiet: true }));
    return refusals.get(target);
  }

  _usesSectionRule(item) {
    return !isNote(item) || Boolean(this.suite?.usesNoteRules?.());
  }

  _sectionItem(item) {
    const desc = describe(item);
    if (isNote(item) && this._usesSectionRule(item)) desc.legacySection = toSection(this.currentProperty(item)?.value);
    return desc;
  }

  _ruleDropRefusal(items, section, folder) {
    return !this.mayWriteRules() && items.some((i) => this._needsSectionRule(i, section, folder)) ? 'protected' : null;
  }

  _needsSectionRule(item, section, folder, to) {
    if (!this._usesSectionRule(item) || this.classifier.sectionOf(item) === section) return false;
    if (!folder || folder === item.parent) return true;
    const dest = this._sectionItem(item);
    dest.path = to ?? (isRoot(folder) ? item.name : folder.path + '/' + item.name);
    dest.name = dest.path.split('/').pop();
    return (ruleSection(this.classifier.rules, dest) ?? this.classifier.sectionOf(folder)) !== section;
  }

  _moveByRule(item, section, rules = { vault: false, device: false }) {
    const par = this.classifier.fallbackSection(item);
    const desc = this._sectionItem(item);
    if (isNote(item)) (rules.notes ??= []).push({ file: item, path: item.path });
    let dev;
    if (this.settings.moves === 'vault') {
      const nx = vaultRulesForMove(this.vaultText, this.settings.rules, desc, section, par);
      if (nx.text !== this.vaultText) {
        this.vaultText = nx.text;
        rules.vault = true;
      }
      dev = nx.device;
    } else {
      dev = linesForMove(this.settings.rules, desc, section, par, ruleLinesOf(this.vaultText));
    }
    if (!sameLines(dev, this.settings.rules)) {
      this.settings.rules = dev;
      rules.device = true;
    }
    return rules;
  }

  _moveNote(file, section, change = null) {
    const exp = this.classifier.inheritedSection(file) === section ? null : section;
    if (!this.classifier.pending.has(file) && this.classifier.propertySection(file) === exp) return Promise.resolve();
    const bef = this.currentProperty(file);
    return this.writeProperty(file, exp ? { key: bef?.key ?? this.settings.property, value: exp } : null, { section, change });
  }

  async _commitMoves(ch, rules, noteMoves, writeNote, relistItems = null, ruleOpts = {}) {
    const had = rules.vault || rules.device;
    if (had) this.saveRuleChanges(ch, { ...rules, ...ruleOpts }, relistItems);
    else if (relistItems?.length) this.relist(relistItems, { subtree: true });
    await runBounded(noteMoves, BULK_CONCURRENCY, writeNote);
    if (!had && noteMoves.length) this.relist(noteMoves.map((m) => m.file ?? m));
  }

  _refused(reason) {
    if (!reason) return false;
    this.noticeRefusal(reason);
    return true;
  }

  _blockedWrite(err) {
    if (err instanceof WriteRefused) return this._refused(err.reason);
    if (err instanceof StalePreviewError) new Notice(getT().stalePlan);
    else if (err instanceof ItemChanged) new Notice(translate('{path} was moved, removed or replaced in the meantime, so nothing was done to it.', { path: err.path }));
    else return false;
    return true;
  }

  _checkItem(file, path) {
    if (this.unloading || !file || file.path !== path || this.vaultItem(path) !== file) throw new ItemChanged(path);
  }

  _checkEdit(file, path) {
    this._checkItem(file, path);
    requireChange(this.mayChange('edit', file, null, { quiet: true }));
  }

  _opRefusal(op, file, opts = { quiet: true }) {
    if (op.kind === 'mkdir') return this.mayChange('mkdir', null, op.path, opts);
    const from = op.from ?? op.path;
    const action = op.kind === 'path' ? 'move' : 'delete';
    const ref = file && this.mayChange(action, file, op.to, opts);
    return ref || (file?.path !== from ? this.mayChange(action, { path: from, folder: op.folder ?? true }, op.to, opts) : null);
  }

  _planSources(plan) {
    const sources = new Map();
    const prior = [];
    const pin = (op, path) => { if (path) sources.set(op, { path, file: this.vaultItem(path) }); };
    for (const c of plan.changes ?? []) if (c.kind === 'property') pin(c, c.path);
    for (const op of plan.ops ?? []) {
      if (op.kind !== 'mkdir') pin(op, traceOps(prior, op.from ?? op.path).path);
      prior.push(op);
    }
    return sources;
  }

  _allowPlan(plan, sources) {
    for (const { path, file } of sources.values()) {
      if (!file || this.vaultItem(path) !== file) {
        new Notice(getT().stalePlan);
        return false;
      }
    }
    for (const c of plan.changes ?? []) {
      if (c.kind === 'property' && !c.before && c.after && this.suite?.usesNoteRules?.()) {
        new Notice(translate('The old section property was not added. Use a section rule instead.'));
        return false;
      }
      const ref = c.kind === 'property' ? this.mayChange('edit', c.path) : !this.mayWriteRules() && 'protected';
      if (this._refused(ref)) return false;
    }
    for (const op of plan.ops ?? []) {
      if (this._refused(this._opRefusal(op, sources.get(op)?.file, {}))) return false;
    }
    return true;
  }

  async moveOnDisk(op, { archive = false, expected } = {}) {
    const { from, to, folder } = op;
    if (this.unloading) throw new Error('Plugin is unloading.');
    const item = this.vaultItem(from);
    if (!item || (item instanceof TFolder) !== folder) throw new Error(`${from} is no longer there.`);
    if (this.kindAt(to) || await this.app.vault.adapter.exists(to)) throw new Error(`${to} is taken.`);
    if (this.kindAt(parentOf(to)) !== 'folder') throw new Error(`${parentOf(to)} is missing.`);
    const arch = this.archivePath();
    const preserveLinks = !(archive || op.archive || Boolean(arch && inside(to, arch) && !inside(from, arch)));
    const check = () => {
      this._checkItem(expected ?? item, from);
      requireChange(this._opRefusal(op, item));
    };
    check();
    const own = { from, to, file: item, check };
    (this.ownMoves ??= new Set()).add(own);
    try {
      try {
        await moveVaultItem(this.app, item, to, { preserveLinks });
      } catch (err) {
        if (item.path !== to || this.vaultItem(to) !== item) throw err;
        this.fail('move.links', 'could not update links after moving', err, { from, to }, 'warn');
        const paths = err?.code === 'LINKS_NOT_UPDATED' && Array.isArray(err.paths) ? err.paths : [];
        const message = translate('Moved {path}, but some links could not be updated.', { path: to });
        new Notice(paths.length ? `${message}\n${formatList(paths, 5)}` : message, 10e3);
        return;
      }
      if (item.path !== to) {
        await new Promise((resolve, reject) => {
          let done = false;
          let poll = null;
          let ref = null;
          const fin = (err) => {
            if (done) return;
            done = true;
            if (ref) this.app.vault.offref?.(ref);
            cancelTimeout(timer);
            cancelTimeout(poll);
            if (err) reject(err);
            else resolve();
          };
          const timer = scheduleTimeout(() => fin(new Error(`${to} did not appear.`)), 10e3);
          if (typeof this.app.vault.on === 'function') ref = this.app.vault.on('rename', (f) => { if (f === item && item.path === to) fin(); });
          const chk = () => (this.unloading ? fin(new Error('Plugin is unloading.')) : item.path === to ? fin() : (poll = scheduleTimeout(chk, ref ? 250 : 50)));
          chk();
        });
      }
    } finally {
      this.ownMoves.delete(own);
    }
  }

  _followHidden(paths) {
    const before = this.settings.hidden;
    if (!before?.length || this.suite?.mayWriteSetting?.('hidden') === false) return false;
    let lines = before;
    for (const { from, to } of paths) {
      if (from && to) lines = renameInRules(lines, from, to) ?? lines;
    }
    if (lines === before) return false;
    this.settings.hidden = lines;
    this.syncHidden();
    return true;
  }

  _followPull(pull) {
    const stale = () => this.unloading || this.vaultConflict || pull.ruleVersion !== this.rulePullVersion;
    if (!pull.eligible || pull.queued || stale() || !this.suite?.ruleMoves) return;
    pull.queued = true;
    this.exclusive(async () => {
      await this.whenReady(() => this.suite.ruleMoves()?.ready?.() === false);
      await Promise.all([this.vaultWrite, this.settingsWrite]);
      pull.queued = false;
      const index = this.suite.ruleMoves();
      if (stale() || !index || !this.mayWriteRules()) return;
      const { rules, kinds } = this.classifier;
      const paths = await pull.moves([...rules, ...kinds], index, this.app.vault.adapter);
      if (stale() || !paths.length) return;
      const verify = () => {
        if (stale()) throw new StaleRulesPull();
        requireChange(!this.suite.ruleMoves() && 'protected');
      };
      if (this._saveRenames(paths, { verify })) {
        this.refresh();
        await Promise.all([this.vaultWrite, this.settingsWrite]);
      }
    }).catch((err) => {
      this.fail('rules.rename', 'could not verify the pulled paths', err, {}, 'warn');
      new Notice(translate('Split View could not verify the rename, so it left the rules unchanged.'));
    });
  }

  _saveRenames(paths, { hidden, verify } = {}) {
    const before = this.vaultText;
    const rules = this.mayWriteRules() ? this._followMoves(paths) : {};
    if (rules.vault) this.writeVaultRules(this.vaultText, before, { allowMerge: true, verify });
    if (rules.device || hidden) this.persistSettings({ verify });
    return rules.vault || rules.device;
  }

  _followMoves(paths = [], expected = null) {
    const rules = { vault: false, device: false };
    const device = !expected || sameLines(expected.get('device'), this.settings.rules);
    const vault = !expected || expected.get('vault') === this.vaultText;
    for (const op of paths) {
      const from = op.kind === 'path' ? op.from : op.kind === 'rmdir' ? op.path : null;
      const to = op.kind === 'path' ? op.to : op.kind === 'rmdir' ? op.into : null;
      if (!from || !to) continue;
      const ls = device ? renameInRules(this.settings.rules, from, to) : null;
      if (ls) {
        this.settings.rules = ls;
        rules.device = true;
      }
      const tx = !vault || this.vaultText === null ? null : renameInRuleText(this.vaultText, from, to);
      if (tx !== null) {
        this.vaultText = tx;
        rules.vault = true;
      }
    }
    if (rules.vault || rules.device) this.classifier.setRules(this.allRules());
    return rules;
  }

  _pruneLines(paths = [], rules = { vault: false, device: false }) {
    for (const op of paths) {
      const path = op.kind === 'path' ? op.to : op.kind === 'rmdir' ? op.into : null;
      const item = path && this.vaultItem(path);
      if (!item) continue;
      const own = this._sectionItem(item);
      const fb = this.classifier.fallbackSection(item);
      const sec = (ls) => ruleSection(parseRules(ls), own) ?? fb;
      const v = splitText(this.vaultText);
      const d = [...this.settings.rules];
      const all = [...v, ...d];
      const named = (l) => isLiteralLineFor(l, path);
      if (!all.some(named) || sec(all.filter((l) => !named(l))) !== sec(all)) continue;
      if (v.some(named)) {
        this.vaultText = joinText(v.filter((l) => !named(l)), this.vaultText);
        rules.vault = true;
      }
      if (d.some(named)) {
        this.settings.rules = d.filter((l) => !named(l));
        rules.device = true;
      }
      this.classifier.setRules(this.allRules());
    }
    return rules;
  }

  dropTarget(el, handle) {
    const run = (d, over) => {
      const is = itemsOf(d);
      const action = is.length ? handle(is, over) : null;
      return action ? { action, dropEffect: 'move', hoverEl: el, hoverClass: 'is-drop-target' } : null;
    };
    const mgr = this.app.dragManager;
    if (typeof mgr?.handleDrop === 'function') {
      mgr.handleDrop(el, (_e, d, over) => run(d, over), false);
      return;
    }
    el.addEventListener('dragover', (e) => {
      if (!run(mgr?.draggable, true)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      el.addClass('is-drop-target');
    });
    el.addEventListener('dragleave', () => el.removeClass('is-drop-target'));
    el.addEventListener('drop', (e) => {
      el.removeClass('is-drop-target');
      if (run(mgr?.draggable, false)) e.preventDefault();
    });
  }

  watchDrops(v) {
    const el = this.containerOf(v);
    const st = this.viewHookState(v);
    if (!el || st.drops === el) return;
    st.drops = el;
    const choose = (e) => {
      const list = v.navFileContainerEl;
      const tg = targetEl(e.target);
      if (!tg || !list?.contains(tg)) return;
      const row = tg.closest('.nav-folder-title[data-path], .nav-file-title[data-path]');
      if (row && list.contains(row)) this.setTarget(v, this.vaultItem(row.dataset.path));
      else if (e.type === 'contextmenu' && tg === list && this.viewSection(v)) delete this.targets[this.paneOf(v)];
    };
    const decide = (e) => (this._handlesDrops(v) && e.target instanceof Node && v.navFileContainerEl?.contains(e.target) ? this._dropDecision(v, e.target, e) : null);
    const over = (e) => {
      const out = decide(e);
      if (!out) return;
      e.preventDefault();
      if (out.refuse) e.stopImmediatePropagation?.();
      const mgr = this.app.dragManager;
      if (e.dataTransfer) e.dataTransfer.dropEffect = out.refuse ? 'none' : 'move';
      mgr?.setAction?.(out.refuse ?? out.action);
      mgr?.updateHover?.(out.refuse ? null : out.hoverEl, out.refuse ? '' : 'is-being-dragged-over');
      this._hoverOpen(out.refuse ? null : out.open);
    };
    for (const [ev, fn, cap] of [
      ['dragstart', () => { this.dragSection = this._handlesDrops(v) ? this.viewSection(v) ?? 'all' : null; }],
      ['click', choose, true],
      ['contextmenu', (e) => { choose(e); if (this.splitActive) this._markTemp('contextView', v, 'contextTimer'); }, true],
      ['contextmenu', (e) => {
        if (!this.viewSection(v) || e.defaultPrevented) return;
        const tg = targetEl(e.target);
        if (tg && !tg.closest?.('[data-action="new"], .split-explorer-switch, .nav-folder-title, .nav-file-title, .tree-item-self, .split-explorer-review-row, input, textarea, [contenteditable]')) {
          e.preventDefault();
          e.stopPropagation();
          this.moreMenu(v, e);
        }
      }, false],
      ['pointerover', (e) => {
        const row = targetEl(e.target)?.closest('.nav-folder-title[data-path]') ?? null;
        if (row && v.navFileContainerEl?.contains(row)) this.suite?.paintRowMeta?.(row);
      }, true],
      ['dragover', over, true],
      ['dragenter', over, true],
      ['dragleave', (e) => { if (!(e.relatedTarget instanceof Node) || !v.navFileContainerEl?.contains(e.relatedTarget)) this._stopHover(); }, true],
      ['drop', (e) => {
        const out = decide(e);
        if (!out) return;
        e.preventDefault();
        e.stopPropagation();
        this.endDrag();
        if (out.refuse) {
          e.stopImmediatePropagation?.();
          if (out.reason) this.noticeRefusal(out.reason);
          else if (!out.same) new Notice(out.refuse);
          return;
        }
        const t = getT();
        if (out.sectionOnly) {
          this.moveItems(out.items, out.section)
            .then((en) => { if (en) this.noticeUndo(t.sectionOnly(out.items.length, t.section[out.section]), en); })
            .catch((err) => {
              this.fail('drop.section', 'could not change the section', err);
              new Notice(t.sectionFailed);
            });
          return;
        }
        this.dropItems(out.items, out.target, { section: out.section, archive: out.archive, notify: out.cross || out.archive });
      }, true],
    ]) this.listenOn(v, el, ev, fn, cap);
  }

  kindAt(p) {
    if (p === '') return 'folder';
    const v = this.app.vault;
    const i = typeof v.getAbstractFileByPathInsensitive === 'function' ? v.getAbstractFileByPathInsensitive(p) : v.getAbstractFileByPath(p);
    return i instanceof TFolder ? 'folder' : i instanceof TFile ? 'file' : null;
  }

  dropOnFolderIcon(items, p, over) {
    const f = this.vaultItem(p);
    if (!(f instanceof TFolder) || !this.splitActive || this.isUnified()) return null;
    items = items.filter(isItem);
    if (!items.length || items.some((i) => i instanceof TFolder && inside(p, i.path))) return null;
    const archive = this._isArchiveDrop(items, p);
    const moves = items.filter((i) => archive || parentOf(i.path).toLowerCase() !== p.toLowerCase());
    const s = archive ? this.sectionOfPath(p) : HUMAN;
    const cross = !archive && this._isCross(items, s);
    if (!moves.length && !cross) return null;
    const ref = (cross && this._ruleDropRefusal(items, s, f)) || this._dropRefusal(moves, p, archive, over);
    if (ref) {
      if (!over) this.noticeRefusal(ref);
      return null;
    }
    if (!over) {
      this.endDrag();
      this.dropItems(items, p, { section: s, archive, notify: cross || archive });
    }
    return archive ? getT().archiveMenu : getT().dropInto(f.name);
  }

  _moveTarget(items, target, archive) {
    const ref = this.moveRefusal(items, target, archive);
    if (ref) {
      this.noticeRefusal(ref);
      return null;
    }
    if (!archive && items.some((i) => i instanceof TFolder && inside(target, i.path))) {
      new Notice(getT().dropSelf);
      return null;
    }
    return this.dropItems(items, target, { section: archive && this.splitActive ? this.sectionOfPath(this.archivePath()) : null, archive, notify: true });
  }

  async moveToFolder(items, f) {
    const tgt = isRoot(f) ? '' : f.path;
    return this._moveTarget(items, tgt, this._isArchiveDrop(items, tgt));
  }
  archiveItems(items) {
    const a = this.archivePath();
    return a ? this._moveTarget(items, a, true) : null;
  }
  dropItems(items, target, opts = {}) {
    const picked = items.filter(isItem).map((file) => ({ file, path: file.path }));
    return this.exclusive(() => this.timed('drop', () => this._runDrop(picked, target, opts), () => ({ items: picked.length, target, archive: Boolean(opts.archive) })));
  }

  _dropJournal() {
    return require('./drop-journal').openJournal(this.app, this.manifest, this.deviceId);
  }

  async _beginJournal(ch, plan, entry, sources) {
    ch.journal = this._dropJournal();
    try {
      entry.id = await ch.journal.begin({ ...plan, sources }, entry, this.settings.history, () => this._recoverDrop(ch.journal));
      if (this._planCurrent(plan, sources)) return true;
      await this._clearDrop(ch.journal);
      return false;
    } catch (err) {
      if (!this.awaitingDrop) this._journalError(err);
      return false;
    }
  }

  _journalError(err) {
    this.fail('drop.recovery', 'could not update the interrupted drop record', err);
    new Notice(translate('Split View could not save the move record. Check the files and restart before moving more items.'), 10e3);
  }

  _clearDrop(journal) {
    return journal?.clear().catch((err) => this.fail('drop.cleanup', 'could not remove the completed move record', err, {}, 'warn'));
  }

  retryDropRecovery() {
    if (this.unloading || (this.recovery && !this.awaitingDrop)) return;
    this.awaitingDrop = false;
    this.recovery = this.exclusive(() => this._recoverDrop()).catch((err) => {
      this.awaitingDrop = true;
      this._journalError(err);
    });
  }

  _waitForDropPermission() {
    if (this.suite?.readyForRecovery?.() !== false) return false;
    this.awaitingDrop = true;
    new Notice(translate('Split View kept the move record and will finish recovery when permissions are known.'));
    return true;
  }

  async _recoverDrop(journal = this._dropJournal()) {
    this.awaitingDrop = false;
    const pending = await journal.read((p) => this.kindAt(p));
    if (!pending || this.unloading) return;
    if (pending.damaged) {
      this.report('warn', 'drop.damaged', undefined, { path: pending.damaged });
      new Notice(translate('Split View kept the damaged move record at {path} and moved no files during recovery.', { path: pending.damaged }), 10e3);
      return;
    }
    await this.historyWrite;
    const { paths, id, entry, final, prepared, revert } = pending;
    const history = pending.history && this.settings.history;
    if (history) {
      const all = await this.loadHistory();
      if (this.historyReadFailed) throw new Error('Cannot check whether the interrupted drop was recorded.');
      if (all.some((e) => e.id === id)) return this._clearDrop(journal);
    }
    if (this.unloading) return;
    if (!paths.length && !revert) {
      new Notice(translate('No move could be verified after the interruption. No files were moved on restart.'));
      return this._clearDrop(journal);
    }
    const moves = paths.filter((op) => op.kind === 'path');
    const record = { ...entry, id };
    if (!revert) record.items = moves.map((op) => ({ path: op.from, to: op.to, kind: kindOf(this.vaultItem(op.to)) }));
    if (this._waitForDropPermission()) return;
    if (this._followHidden(paths)) {
      if (!await this.persistSettings()) {
        this.awaitingDrop = true;
        return;
      }
      if (this.unloading || this._waitForDropPermission()) return;
    }
    const denied = !final && (!revert || revert.changes.some((c) => c.kind !== 'property')) && !this.mayWriteRules();
    if (final) {
      if (history && !await this.record({ ...record, changes: final.changes, links: final.links })) {
        this.awaitingDrop = true;
        return;
      }
    } else {
      const links = prepared?.links ?? (history ? await pending.links() : []);
      if (this.unloading || this._waitForDropPermission()) return;
      const ch = this.beginChange();
      ch.pathsFirst = !revert;
      ch.journal = journal;
      ch.paths = paths;
      ch.links = links;
      const moved = laterNames(moves).path;
      const prior = new Map();
      const applied = new Map();
      for (const c of revert?.changes ?? prepared?.rules ?? []) {
        if (c.kind === 'property') {
          if (sameValue(c.after, this.currentState().property(moved(c.path)))) ch.properties.push(c);
        } else if (sameValue(c.after, this.rulesOf(c.kind))) {
          ch.rules.push({ change: c, saved: Promise.resolve(true) });
          applied.set(c.kind, c.after);
        } else if (sameValue(c.before, this.rulesOf(c.kind))) prior.set(c.kind, c.before);
      }
      if (!denied) {
        const rules = this._followMoves(paths, revert ? prior : null);
        if (revert) {
          const waiting = this._followMoves(revert.remaining, applied);
          rules.vault ||= waiting.vault;
          rules.device ||= waiting.device;
          rules.allowMerge = false;
        }
        this.saveRuleChanges(ch, rules);
      }
      const changes = await this._completedChanges(ch);
      if (this.unloading || ch.failed) {
        this.awaitingDrop = true;
        return;
      }
      if (history && changes.length && !await this._recordChange(ch, record, changes)) {
        this.awaitingDrop = true;
        return;
      }
    }
    await this._clearDrop(journal);
    new Notice(denied
      ? translate('The completed moves are safe, but you do not have permission to update the section rules.')
      : entry.partial ? translate('Split View kept the completed steps. Repeat the interrupted Undo or Restore to finish the remaining moves.')
      : translate('Split View recovered the completed moves. The remaining items were not moved.'), 10e3);
  }

  async _runDrop(picked, target, { section = null, archive = false, notify = false }) {
    const t = getT();
    const files = picked.map(({ file }) => file);
    if (!files.length) return null;
    const stale = () => {
      const gone = picked.find(({ file, path }) => this.vaultItem(path) !== file);
      if (!gone) return false;
      this._blockedWrite(new ItemChanged(gone.path));
      if (picked.length > 1) new Notice(t.notMoved(formatList(picked.map((i) => i.path), 5)), 8e3);
      return true;
    };
    if (archive) {
      if (stale() || this._refused(this.moveRefusal(files, target, true))) return null;
      try {
        if (await this.takesArchive(files)) return null;
      } catch (err) {
        this.fail('archive.check', 'could not check the archive', err);
        new Notice(t.moveFailed(files[0].path));
        return null;
      }
    }
    await Promise.all(this.writes.values());
    if (stale()) return null;
    const plan = planDrop(files.map(describe), target, {
      archive: archive ? this.archivePath() : null,
      kind: (x) => this.kindAt(x),
      realPath: (x) => this.app.vault.getAbstractFileByPathInsensitive?.(x)?.path ?? null,
      children: (x) => {
        const f = this.vaultItem(x);
        return f instanceof TFolder ? f.children.filter((c) => c instanceof TFile || c instanceof TFolder).map(describe) : [];
      },
      date: localDate(),
      label: t.archiveSuffix,
    });
    const sources = this._planSources(plan);
    if (!this._allowPlan(plan, sources)) return null;
    const candidates = plan.placed.map((i) => ({ ...i, file: this.vaultItem(i.path) }));
    if (section) {
      for (const { path, to, file } of candidates) {
        if (!file || this.classifier.sectionOf(file) === section) continue;
        if (isNote(file)) {
          if (this._refused(this.mayChange('edit', file) || (to !== path && this.mayChange('edit', to)))) return null;
        }
        if (!archive && !this.mayWriteRules() && this._needsSectionRule(file, section, this.vaultItem(parentOf(to)), to)) {
          this.noticeRefusal('protected');
          return null;
        }
      }
    }
    const change = this.beginChange();
    change.pathsFirst = true;
    const entry = { type: 'drop', target, ...(archive ? { archive: true } : {}), ...(section ? { section } : {}) };
    if (plan.ops.length > 1 && !await this._beginJournal(change, plan, entry, sources)) return null;
    const { kept, ok } = await this.applyOps(plan.ops, change, { archive: Boolean(archive), sources });
    if (this.unloading && change.journal) return null;
    if (!ok) {
      const left = candidates.filter((i) => i.to !== i.path && this.vaultItem(i.to) !== i.file);
      if (left.length > 1) new Notice(t.notMoved(formatList(left.map((i) => i.path), 5)), 8e3);
      if (!change.paths.length) {
        await this._clearDrop(change.journal);
        return null;
      }
    }
    if (this._followHidden(change.paths)) await this.persistSettings();
    change.links = await this.relinkMoves(change);
    change.vault = this.vaultText;
    change.device = [...this.settings.rules];
    const locked = !this.mayWriteRules();
    const rules = locked ? { vault: false, device: false } : this._followMoves(change.paths);
    const placed = candidates.filter((i) => i.file && i.file === this.vaultItem(i.to)
      && (i.to === i.path || change.paths.some((o) => o.kind === 'path' && o.to === i.to)));
    if (!rules.vault && !rules.device) this.classifier.forgetMany(placed.map((x) => x.file));
    if (!locked) this._pruneLines(change.paths, rules);
    const noteMoves = [];
    const notes = new Set();
    if (section) {
      for (const { file } of placed) {
        if (this.classifier.sectionOf(file) === section) continue;
        if (!this._usesSectionRule(file)) noteMoves.push({ file, section });
        else if (!locked) this._moveByRule(file, section, rules);
      }
    }
    if (!this.suite?.usesNoteRules?.()) for (const { file } of placed) {
      if (isNote(file)) notes.add(file);
      else if (file instanceof TFolder && change.paths.some((o) => o.kind === 'path' && o.to === file.path)) walkNotes(file, (n) => notes.add(n));
    }
    for (const f of notes) {
      if (this.writes.has(f) || this.classifier.pending.has(f)) continue;
      const own = this.classifier.propertySection(f);
      if (own && this.classifier.inheritedSection(f) === own && !noteMoves.some((m) => m.file === f)
        && !this.mayChange('edit', f, null, { quiet: true })) noteMoves.push({ file: f, section: own });
    }
    const preparing = change.journal?.append({
      rules: ['vault', 'device'].filter((kind) => rules[kind]).map((kind) => ({ kind, before: change[kind], after: this.rulesOf(kind) })),
      links: change.links,
    }).catch((err) => this._journalError(err));
    await this._commitMoves(change, rules, noteMoves, ({ file, section: s }) => this._moveNote(file, s, change), placed.map((x) => x.file));
    await preparing;
    if (this.unloading && change.journal) return null;
    const rec = await this.endChange(change, {
      ...entry,
      items: placed.map(({ path: pa, to, file }) => ({ path: pa, to, kind: kindOf(file) })),
    });
    if (rec || !this.settings.history) await this._clearDrop(change.journal);
    if (plan.skipped.length) new Notice(t.notMoved(formatList(plan.skipped.map((i) => i.path), 5)), 8e3);
    if (kept.length) new Notice(t.keptFolders(formatList(kept, 5)), 8e3);
    const moved = change.paths.filter((o) => o.kind === 'path' || (archive && o.kind === 'rmdir')).length;
    if (notify && moved) this.noticeUndo(archive ? t.archivedDone(moved) : t.dropped(moved, target || t.vaultRoot), rec);
    return rec;
  }

  _sectionRefusal(items, opts = {}) {
    return this._markRefusal(items, opts) || (items.some((i) => this._usesSectionRule(i)) && !this.mayWriteRules() ? 'protected' : null);
  }

  _markRefusal(items, opts = {}) {
    if (items.some((i) => !isNote(i)) && !this.mayWriteRules()) return 'protected';
    return this.refusalOf('edit', items.filter(isNote), undefined, opts);
  }

  async moveItems(items, section, type = 'move') {
    if (this._refused(this._sectionRefusal(items))) return null;
    const ch = this.beginChange();
    const moved = items.map((i) => ({ path: i.path, kind: kindOf(i), from: this.classifier.sectionOf(i) }));
    const notes = [];
    const rules = { vault: false, device: false };
    for (const i of items) {
      if (!this._usesSectionRule(i)) notes.push(i);
      else this._moveByRule(i, section, rules);
    }
    await this._commitMoves(ch, rules, notes, (f) => this._moveNote(f, section, ch), rules.vault || rules.device ? items : null);
    return this.endChange(ch, { type, section, items: moved });
  }

  hasUnsavedWork() {
    return Boolean(this.pendingWork || this.settingsPending || this.writes.size);
  }

  async _trackWork(work) {
    this.pendingWork++;
    try { return await work; } finally { this.pendingWork--; }
  }

  exclusive(task) {
    const run = this._trackWork((this.moveQueue ?? Promise.resolve()).then(() => task()));
    this.moveQueue = run.catch(() => {});
    return run;
  }

  writeProperty(file, value, { section = null, change = null, expected } = {}) {
    this.watchWindow();
    const exp = toSection(value?.value);
    const shown = section ?? exp ?? this.classifier.inheritedSection(file);
    const prop = this.settings.property;
    this.setPending(file, shown, exp, value);
    const pd = this.classifier.pending.get(file);
    let bef;
    const path = file.path;
    const write = (this.writes.get(file) ?? Promise.resolve())
      .then(() => this._writeFrontMatter(file, path, (fm) => {
        bef = propertyEntry(fm, prop);
        if (expected !== undefined && !sameValue(bef, expected)) throw new StalePreviewError(file.path);
        requireChange(value && !bef && this.suite?.usesNoteRules?.() && 'protected');
        if (value && !compatibleProperty({ before: null, after: value }, prop)) throw new Error('The section property name differs.');
        if (bef && (!value || bef.key !== value.key)) delete fm[bef.key];
        if (value) placeProperty(fm, value.key, value.value, this.propertyOrder());
      }))
      .then(() => {
        if (!sameValue(bef, value)) change?.properties.push({ kind: 'property', path: file.path, before: bef, after: value });
        else if (this.classifier.pending.get(file) === pd) this.clearPending(file);
        return true;
      })
      .catch((err) => {
        if (!this._blockedWrite(err)) {
          console.error('Orbit Split View: could not update properties', err);
          new Notice(getT().writeFailed(file.path));
        }
        if (this.classifier.pending.get(file) === pd) this.clearPending(file);
        if (change) change.failed = true;
        this.refresh();
        return false;
      })
      .finally(() => { if (this.writes.get(file) === write) this.writes.delete(file); });
    this.writes.set(file, write);
    return write;
  }

  currentProperty(file) {
    const p = this.classifier.pending.get(file);
    if (p && 'value' in p) return p.value;
    const c = this.app.metadataCache.getFileCache(file);
    return c ? propertyEntry(c.frontmatter, this.settings.property) : undefined;
  }

  setPending(file, section, expect, value) {
    this.clearPending(file);
    const timer = scheduleTimeout(() => {
      if (this.classifier.pending.get(file)?.timer === timer) {
        this.classifier.pending.delete(file);
        this.classifier.forget(file, [file.parent]);
        this.relist([file]);
      }
    }, PENDING_TIMEOUT);
    this.classifier.pending.set(file, { section, expect, value, timer });
    this.classifier.forget(file, [file.parent]);
  }

  clearPending(file) {
    const p = this.classifier.pending.get(file);
    if (p) {
      cancelTimeout(p.timer);
      this.classifier.pending.delete(file);
    }
  }

  assignCreated(file, section) {
    const assign = () => {
      this.classifier.forget(file, [file.parent]);
      if (this.classifier.sectionOf(file) !== section) return this.moveItems([file], section, 'create');
    };
    if (!this._usesSectionRule(file) || !this.pulls.some((p) => !p.landedAt)) return assign();
    return this._trackWork(this._waitForRulesPull().then(() => {
      if (this.unloading) return;
      if (this.pulls.some((p) => !p.landedAt)) return this._interruptedSave();
      if (this.vaultItem(file.path) !== file) return this._blockedWrite(new ItemChanged(file.path));
      return assign();
    }));
  }

  async markItems(items, kind, set) {
    const notes = items.filter(isNote);
    const others = items.filter((i) => !isNote(i));
    if (this._refused(this._markRefusal(items))) return null;
    const saved = await runBounded(notes, BULK_CONCURRENCY, (n) => this.writeKindTag(n, kind, set));
    if (!others.length || saved.includes(false) || this._refused(this._markRefusal(others))) return null;
    const ch = this.beginChange();
    const rules = { vault: false, device: false };
    const tgt = this.settings.moves === 'device' ? 'device' : 'vault';
    for (const item of others) {
      const nx = kindRulesFor(this.vaultText, this.settings.rules, describe(item), kind, set, this.classifier.kindOf(item.parent), tgt);
      let hit = false;
      if (nx.text !== this.vaultText) {
        this.vaultText = nx.text;
        rules.vault = hit = true;
      }
      if (!sameLines(nx.device, this.settings.rules)) {
        this.settings.rules = nx.device;
        rules.device = hit = true;
      }
      if (hit) this.classifier.setRules(this.allRules());
    }
    this.saveRuleChanges(ch, rules, others);
    return this.endChange(ch, {
      type: 'fold', record: set, ...(kind === 'audit' ? { as: 'audit' } : {}),
      items: others.map((i) => ({ path: i.path, kind: kindOf(i) })),
    });
  }

  _writeFrontMatter(file, path, change) {
    this._checkEdit(file, path);
    return this.app.fileManager.processFrontMatter(file, (fm) => {
      this._checkEdit(file, path);
      return change(fm);
    });
  }

  async writeKindTag(file, kind, set) {
    this.watchWindow();
    try {
      await this._trackWork(this._writeFrontMatter(file, file.path, (fm) => setKindTag(fm, kind, set, this.propertyOrder())));
      return true;
    } catch (err) {
      if (!this._blockedWrite(err)) {
        this.fail('tag.write', `could not update the tags of ${file.path}`, err, { path: file.path });
        new Notice(getT().writeFailed(file.path));
      }
      return false;
    }
  }

  async applyOps(ops, ch, { archive = false, sources } = {}) {
    ch.paths = ch.paths ?? [];
    ch.linkSources = new Map();
    const kept = [];
    for (const [step, op] of ops.entries()) {
      const count = ch.paths.length;
      try {
        if (op.kind === 'mkdir') {
          const cur = this.kindAt(op.path);
          if (cur === 'folder') continue;
          if (cur || await this.app.vault.adapter.exists(op.path)) throw new Error(`${op.path} is taken.`);
          requireChange(this._opRefusal(op));
          await this.app.vault.createFolder(op.path);
          (ch.created ??= []).push(this.vaultItem(op.path));
          ch.paths.push({ kind: 'mkdir', path: op.path });
        } else if (op.kind === 'rmdir') {
          const f = this.vaultItem(op.path);
          const check = () => {
            this._checkItem(sources?.get(op)?.file ?? f, op.path);
            requireChange(this._opRefusal(op, f));
          };
          if (f instanceof TFolder && !f.children.length && await removeEmptyFolderOnDisk(this.app, f, op.path, check)) {
            ch.paths.push({ kind: 'rmdir', path: op.path, ...(op.into ? { into: op.into } : {}) });
          } else if (this.kindAt(op.path) === 'folder') {
            kept.push(op.path);
          }
        } else if (op.kind === 'path') {
          const files = await this._captureLinks(ch.linkSources, sources?.get(op)?.file ?? this.vaultItem(op.from));
          if (ch.journal && this.settings.history) await ch.journal.capture(step, files, ch.linkSources);
          await this.moveOnDisk(op, { archive, expected: sources?.get(op)?.file });
          ch.paths.push({ kind: 'path', from: op.from, to: op.to, folder: op.folder, ...(op.archive ? { archive: true } : {}) });
        }
      } catch (err) {
        if (!this._blockedWrite(err)) {
          this.fail('move.failed', 'could not move', err, { op: op.kind, path: op.from ?? op.path, to: op.to });
          new Notice(getT().moveFailed(op.from ?? op.path), 10e3);
        }
        ch.failed = true;
        return { kept, ok: false };
      }
      if (ch.journal) {
        try { await ch.journal.append({ step, done: ch.paths.length > count }); }
        catch (err) {
          this._journalError(err);
          ch.failed = true;
          return { kept, ok: false };
        }
      }
    }
    return { kept, ok: true };
  }

  async _captureLinks(notes, item) {
    const files = [];
    walkNotes(item, (f) => {
      if (notes.has(f)) return;
      const cache = this.app.metadataCache?.getFileCache?.(f);
      if (cache && ![...(cache.links ?? []), ...(cache.embeds ?? [])].some((e) => typeof e?.original === 'string' && (/^!?\[\[\.\.?\//.test(e.original) || (/^!?\[(?!\[)/.test(e.original) && e.original.includes(']('))))) return;
      files.push(f);
    });
    await runBounded(files, BULK_CONCURRENCY, async (f) => {
      const path = f.path;
      try {
        const text = await this.app.vault.cachedRead(f);
        notes.set(f, linkSources(text, (p) => this.app.metadataCache?.getFirstLinkpathDest?.(p, path)));
      } catch (err) {
        this.fail('relink.read', 'could not read link targets', err, { path }, 'warn');
      }
    });
    return files;
  }

  async relinkMoves(ch, undo = null) {
    const moves = (ch.paths ?? []).filter((o) => o.kind === 'path');
    if (!moves.length) return;
    const links = [];
    const fwd = (p, s = 0) => {
      let c = p;
      for (let j = s; j < moves.length; j++) c = renamedPath(c, moves[j].from, moves[j].to);
      return c;
    };
    const notes = new Map();
    moves.forEach((m, i) => walkNotes(this.vaultItem(fwd(m.to, i + 1)), (f) => {
      if (!notes.has(f.path)) {
        const tr = traceOps(moves, f.path);
        if (tr.path) notes.set(f.path, tr.path);
      }
    }));
    const exists = (p) => this.kindAt(p) !== null;
    const moved = (p) => fwd(p, 0);
    let slice = nowMs();
    for (const [p, before] of notes) {
      const file = this.vaultItem(p);
      const sources = ch.linkSources?.get(file);
      if (!sources?.size || parentOf(p) === parentOf(before) || (undo && !undo.has(before))) continue;
      if (nowMs() - slice > YIELD_MS) {
        await new Promise((r) => scheduleTimeout(r, 0));
        slice = nowMs();
      }
      try {
        const targets = [];
        const resolve = (path) => this.app.metadataCache?.getFirstLinkpathDest?.(path, p);
        const opts = { exists, moved, undo: undo?.get(before), changes: targets, sources, resolve };
        const text = await this.app.vault.cachedRead(file);
        if (relinkMoved(text, before, p, opts) === text) {
          if (targets.length) links.push({ path: p, targets });
          continue;
        }
        this._checkEdit(file, p);
        const { saveOpenNote, OPEN_NOTE_CHANGED } = require('../storage/open-editor');
        if (await saveOpenNote(this.app, file) === 'changed') {
          new Notice(translate(OPEN_NOTE_CHANGED));
          continue;
        }
        this._checkEdit(file, p);
        await this.app.vault.process(file, (current) => {
          this._checkEdit(file, p);
          targets.length = 0;
          return relinkMoved(current, before, p, opts);
        });
        if (targets.length) links.push({ path: p, targets });
      } catch (err) {
        if (this._blockedWrite(err)) continue;
        this.fail('relink.failed', `could not update the links of ${p}`, err, { path: p }, 'warn');
      }
    }
    return links;
  }

  _setVaultRules(text) {
    this.vaultText = text;
    const c = hasConflict(text);
    if (c && !this.vaultConflict) new Notice(getT().conflictNotice, 10e3);
    this.vaultConflict = c;
    this.classifier.setRules(this.allRules());
  }

  _adoptBasis(sorted) {
    let clk = this.historyClock ?? 0;
    const refs = new Set();
    for (const e of sorted) {
      if (Number.isSafeInteger(e.clock) && e.clock > clk) clk = e.clock;
      for (const id of parentIdsOf(e)) refs.add(id);
    }
    this.historyClock = clk;
    this.historyHeads = sorted.filter((e) => !refs.has(e.id)).slice(0, 8).map((e) => e.id);
    this.historyNames = namedPaths(sorted);
    if (sorted.length) this.historyExists = true;
    this.historyBasisFresh = true;
  }

  async loadVaultRules() {
    if (this.unloading) return;
    await this.vaultWrite;
    if (this.unloading) return;
    const text = await this.readVaultRules();
    if (this.unloading || text === this.vaultText) return;
    this.persistedVaultText = text;
    this._setVaultRules(text);
    this.refresh();
    this.redrawSettings();
  }

  async _waitForRulesPull() {
    this._prunePulls();
    const active = this.pulls.find((p) => !p.landedAt);
    if (!active || this.unloading) return;
    return this.waitingForPull ??= new Promise((resolve) => {
      this.finishPullWait = () => {
        cancelTimeout(timer);
        this.waitingForPull = null;
        this.finishPullWait = null;
        resolve();
      };
      const timer = scheduleTimeout(this.finishPullWait, Math.max(0, active.startedAt + PULL_LIMIT_MS - Date.now()));
    });
  }

  _interruptedSave() {
    new Notice(translate('Sync interrupted the save. The shared rules are unchanged; try again after syncing.'));
  }

  _checkRuleWrite(notes, verify) {
    verify?.();
    requireChange(!this.mayWriteRules() && 'protected');
    for (const { file, path } of notes ?? []) this._checkEdit(file, path);
  }

  writeVaultRules(text, expected, { allowMerge = false, change = null, notes, verify } = {}) {
    this.watchWindow();
    this._setVaultRules(text);
    return this._trackWork(this.vaultWrite = (this.vaultWrite ?? Promise.resolve(true)).then(async () => {
      try {
        await this._waitForRulesPull();
        const turn = this.pullVersion;
        const check = (exists = true) => {
          if (this.unloading || this.pullVersion !== turn || this.pulls.some((p) => !p.landedAt)) throw new StaleRulesPull();
          this._checkRuleWrite(notes, verify);
          if (!exists && expected) throw new Error('The vault rules were removed.');
        };
        let disk;
        let out = text;
        await processVaultRules(this.app.vault.adapter, (saved) => {
          check(saved !== null);
          disk = saved;
          const current = saved ?? '';
          if (expected !== undefined && current !== (expected ?? '')) {
            if (!allowMerge) throw new Error('The vault rules changed on disk. Reload before saving.');
            const m = mergeRuleText(expected ?? '', text ?? '', current);
            if (m.conflict || m.text === null) throw new Error('Concurrent changes to .split-explorer conflicted.');
            out = m.text;
          }
          return out;
        }, check);
        if (this.vaultText === text && out !== text) this._setVaultRules(out);
        if (change) Object.assign(change, { before: disk, after: out });
        this.persistedVaultText = out;
        this.notifyGit();
        return true;
      } catch (err) {
        if (err instanceof StaleRulesPull) {
          this._interruptedSave();
        } else if (!this._blockedWrite(err)) {
          console.error('Orbit Split View: could not write .split-explorer', err);
          new Notice(translate('Split View could not save the section rules and left the file on disk unchanged.'));
        }
        if (this.vaultText === text) {
          this._setVaultRules(await this.readVaultRules());
          this.refresh();
        }
        return false;
      }
    }));
  }

  async resolveConflict() {
    const ch = this.beginChange();
    this.vaultText = withoutConflict(this.vaultText);
    this.saveRuleChanges(ch, { vault: true });
    await this.endChange(ch, { type: 'resolve' });
  }

  async shareDeviceRules() {
    if (!this.settings.rules.length) return;
    if (!this.mayWriteRules()) {
      this.noticeRefusal('protected');
      return false;
    }
    const ch = this.beginChange();
    const items = this.app.vault.getAllLoadedFiles().filter((i) => !isRoot(i)).map(describe);
    const change = { kind: 'vault' };
    if (!(await this.writeVaultRules(shareLines(this.vaultText, this.settings.rules, items), ch.vault, { allowMerge: true, change }))) return false;
    ch.rules.push({ change, saved: Promise.resolve(true) });
    if (sameLines(this.settings.rules, ch.device)) {
      this.settings.rules = [];
      ch.rules.push({ change: { kind: 'device', before: ch.device, after: [] }, saved: this.persistSettings() });
    }
    this.classifier.setRules(this.allRules());
    this.refresh();
    await this.endChange(ch, { type: 'share' });
    return true;
  }

  saveRuleChanges(ch, { vault = false, device = false, allowMerge = true, notes, recover } = {}, items = null) {
    if ((vault || device) && !this.mayWriteRules()) {
      this.vaultText = ch.vault;
      this.settings.rules = [...ch.device];
      vault = device = false;
      ch.failed = true;
      this.noticeRefusal('protected');
    }
    let dest = Promise.resolve(true);
    let changed = false;
    if (vault && (ch.vault ?? '') !== (this.vaultText ?? '')) {
      const change = { kind: 'vault' };
      dest = this.writeVaultRules(this.vaultText, ch.vault, { allowMerge, change, notes });
      ch.rules.push({ change, saved: dest });
      changed = true;
    }
    if (device && !sameLines(ch.device, this.settings.rules)) {
      ch.rules.push({ change: { kind: 'device', before: ch.device, after: [...this.settings.rules] }, saved: this.persistSettings({ prereq: dest, notes, recover }) });
      changed = true;
    }
    if (!changed) return;
    this.classifier.setRules(this.allRules());
    if (items) this.relist(items, { subtree: true });
    else this.refresh();
  }

  persistSettings({ prereq = Promise.resolve(true), notes, recover, verify } = {}) {
    const saved = this.sanitize(this.settings);
    const dep = this.settingsPending === true;
    this.settingsPending = true;
    const write = (this.settingsWrite ?? Promise.resolve(true)).then(async (prev) => {
      try {
        if (dep && !prev) throw new Error('An earlier settings save failed. Retry the change.');
        if (!(await prereq)) throw new Error('The destination rules were not saved.');
        if (this.settingsUnreadable && !recover) throw new Error('The settings have not been read yet.');
        const check = () => {
          if (!sameLines(saved.rules, this.savedSettings?.rules)) this._checkRuleWrite(notes, verify);
          if (!sameLines(saved.hidden, this.savedSettings?.hidden)) requireChange(this.suite?.mayWriteSetting?.('hidden') === false && 'protected');
        };
        if (await require('../runtime/plugin-data').savePluginData(this, saved, { recover, check }) === 'changed') {
          await this._reloadSettings();
          return this._stale();
        }
        this.settingsUnreadable = false;
        this.savedSettings = saved;
        return true;
      } catch (err) {
        if (!this._blockedWrite(err)) {
          console.error('Orbit Split View: could not save settings', err);
          new Notice(err?.code === 'ORBIT_SETTINGS_NOT_SAVED' ? translate(err.message) : getT().settingsWriteFailed);
        }
        if (sameValue(this.settings, saved)) {
          this.settings = this.sanitize(this.savedSettings);
          this.applySettingsReset();
          this.syncHidden();
          this.refresh();
        }
        return false;
      }
    }).finally(() => { if (this.settingsWrite === write) this.settingsPending = false; });
    return (this.settingsWrite = write);
  }

  _settingsForEdit() {
    if (this.settingsUnreadable) return () => this.unloading ? 'wait' : this.suite?.settingsRecovery?.() ?? 'local';
  }

  async updateSettings(patch) {
    const prev = this.settings;
    this.settings = this.sanitize({ ...prev, ...patch });
    this.applySettingsReset();
    const saved = await this.persistSettings({ recover: this._settingsForEdit() });
    await this._applySettingsChange(prev);
    return saved;
  }

  publishChange() {
    this.app.workspace?.trigger?.('orbit-split-view:changed');
    try { require('../runtime/change-bus').changeBus(this.app).publish('settings', { plugin: PLUGIN_ID }); }
    catch (err) { this.report('warn', 'settings.publish', undefined, { error: errorInfo(err) }); }
  }

  rulesOf(s) { return s === 'vault' ? this.vaultText : [...this.settings.rules]; }
  _stale() { new Notice(getT().staleDraft); return false; }
  async saveSwitcherEdit(v, exp) { return this.settings.switcher === exp ? this.updateSettings({ switcher: v }) : this._stale(); }
  async saveHiddenEdit(v, exp) { return sameLines(this.settings.hidden, exp) ? this.updateSettings({ hidden: cleanLines(v.split('\n')) }) : this._stale(); }

  async saveRulesEdit(scope, val, exp) {
    if (!sameValue(this.rulesOf(scope), exp)) return this._stale();
    const ch = this.beginChange();
    if (scope === 'vault') {
      const text = val.trim() ? `${val.replace(/\s+$/, '')}\n` : '';
      if ((this.vaultText ?? '') === text) return true;
      this.vaultText = text;
    } else {
      this.settings.rules = cleanLines(val.split('\n'));
    }
    this.saveRuleChanges(ch, { [scope]: true, allowMerge: false, recover: this._settingsForEdit() });
    await this.endChange(ch, { type: 'rules' });
    return !ch.failed;
  }

  beginChange() {
    if (this.settings.history && this.historyExists !== true && !this.initialBaseline) this.initialBaseline = this.captureState();
    return {
      vault: this.vaultText,
      device: [...this.settings.rules],
      properties: [],
      rules: [],
      baseline: this.settings.history && this.historyExists !== true ? this.initialBaseline : null,
    };
  }

  async _completedChanges(ch) {
    const changes = [];
    for (const r of ch.rules) {
      if (!(await r.saved)) ch.failed = true;
      else if (!sameValue(r.change.before, r.change.after)) changes.push(r.change);
    }
    changes.push(...ch.properties);
    const moves = ch.paths ?? [];
    if (ch.pathsFirst) changes.unshift(...moves);
    else changes.push(...moves);
    return changes;
  }

  async endChange(ch, entry) {
    return this._recordChange(ch, entry, await this._completedChanges(ch));
  }

  async _recordChange(ch, entry, changes) {
    if (!changes.length || (this.unloading && ch.journal)) return null;
    await ch.journal?.append({ changes, links: ch.links }).catch((err) => this._journalError(err));
    if (ch.baseline) await this.record({ type: 'snapshot', auto: 'first', state: ch.baseline });
    const rec = await this.record({ ...entry, changes, ...(ch.links ? { links: ch.links } : {}) });
    if (this.settings.history && !rec) ch.failed = true;
    return rec;
  }

  captureState() {
    const properties = {};
    for (const f of this.app.vault.getMarkdownFiles()) {
      const v = this.currentProperty(f);
      if (v != null) properties[f.path] = v;
    }
    return { vault: this.vaultText, device: [...this.settings.rules], property: this.settings.property, properties };
  }

  currentState() {
    return {
      key: this.settings.property,
      vault: this.vaultText,
      device: [...this.settings.rules],
      property: (p) => {
        const f = this.vaultItem(p);
        return f && isNote(f) ? this.currentProperty(f) : undefined;
      },
      notes: () => this.app.vault.getMarkdownFiles().filter((f) => this.currentProperty(f)).map((f) => f.path),
      kind: (p) => this.kindAt(p),
    };
  }

  async record(entry, { onlyIf = null } = {}) {
    if (!this.settings.history) return null;
    this.watchWindow();
    const time = (this.historyTime = Math.max(Date.now(), (this.historyTime ?? 0) + 1));
    const seq = this.sequence++;
    const actor = this.historyActorField?.();
    let full = null;
    this.historyWrite = this.historyWrite.then(async () => {
      if (!this.historyBasisFresh) {
        if (Array.isArray(this.historyCache)) this._adoptBasis(this.historyCache);
        else await this.loadHistory();
      }
      if ((entry.auto === 'first' && this.historyExists) || (onlyIf && !onlyIf())) return false;
      this.historyClock = (this.historyClock ?? 0) + 1;
      const refs = Array.isArray(this.historyHeads) && this.historyHeads.length ? [...this.historyHeads] : [];
      full = {
        v: HISTORY_VERSION,
        id: `${time.toString(36)}-${this.deviceId}-${seq.toString(36)}`,
        time: new Date(time).toISOString(),
        sequence: seq,
        clock: this.historyClock,
        ...(refs.length ? { refs } : {}),
        device: this.deviceId,
        ...(actor ? { [actor.key]: actor.value } : {}),
        ...entry,
      };
      await this.appendHistory(historyFile(full, this.historyStore, this.historyPlace()), [JSON.stringify(full)]);
      this.historyExists = true;
      this.historyHeads = [full.id];
      if (this.historyLoading) this.historyGeneration++;
      if (!this.historyReadFailed && Array.isArray(this.historyCache)) this.historyCache = insertSortedEntry(this.historyCache, full);
      if (this.historyNames) namedPaths([full], this.historyNames);
      this.notifyGit();
      return true;
    }).catch((err) => {
      console.error('Orbit Split View: could not write the history', err);
      new Notice(getT().historyWriteFailed);
      this.historyFolder = null;
      this.forgetHistory();
      return false;
    });
    const ok = await this._trackWork(this.historyWrite);
    if (ok) this.notifyHistoryViews();
    return ok ? full : null;
  }

  async onHistoryRaw(p) {
    const now = Date.now();
    if (this.ownHistoryDirs?.get(p) > now) return;
    if (this.ownHistoryWrites?.get(p) > now) {
      try {
        const st = await this.app.vault?.adapter?.stat?.(p);
        const exp = this.historyTails?.get(p);
        if (!st || (Number.isFinite(st.size) && Number.isFinite(exp) && st.size <= exp)) return;
      } catch {}
    }
    this.forgetHistory();
  }

  async appendHistory(p, lines) {
    const { adapter } = this.app.vault;
    const tails = (this.historyTails ??= new Map());
    const own = (this.ownHistoryWrites ??= new Map());
    const dir = parentOf(p);
    if (this.historyFolder !== dir) {
      const dirs = (this.ownHistoryDirs ??= new Map());
      const until = Date.now() + 1500;
      for (let c = dir; c; c = parentOf(c)) dirs.set(c, until);
      for (let i = 1, ps = dir.split('/'); i <= ps.length; i++) {
        const e = ps.slice(0, i).join('/');
        if (!(await adapter.exists(e))) await adapter.mkdir(e);
      }
      this.historyFolder = dir;
    }
    const stat = await adapter.stat(p);
    const size = Number.isFinite(stat?.size) ? stat.size : 0;
    let sep = '';
    if (stat && size !== tails.get(p)) {
      const prev = await adapter.read(p);
      sep = prev && !prev.endsWith('\n') ? '\n' : '';
    }
    const text = `${sep}${lines.join('\n')}\n`;
    tails.set(p, size + utf8Len(text));
    own.set(p, Date.now() + 1500);
    try { await adapter.append(p, text); } catch (err) { tails.delete(p); throw err; }
    own.set(p, Date.now() + 1500);
  }

  async historyFiles() {
    const { adapter } = this.app.vault;
    const list = async (p) => ((await adapter.exists(p)) ? adapter.list(p) : { files: [], folders: [] });
    const fs = [...(await list(HISTORY_DIR)).files];
    if (this.historyStore) {
      for (const m of (await list(`${this.historyStore}/${this.historyPlace()}`)).folders ?? []) {
        fs.push(...(await list(m)).files);
      }
    }
    return fs.filter((p) => p.endsWith('.jsonl'));
  }

  async hasHistory() { try { return (await this.historyFiles()).length > 0; } catch { return false; } }
  forgetHistory() {
    this.historyCache = null;
    this.historyBasisFresh = false;
    this.historyGeneration++;
    this.historyChanged?.();
  }

  loadHistory() {
    if (this.historyCache) return Promise.resolve(this.historyCache);
    return (this.historyLoading ??= this._readHistory().finally(() => { this.historyLoading = null; }));
  }

  async _readHistory() {
    const gen = this.historyGeneration;
    const { adapter } = this.app.vault;
    const entries = [];
    let failed = false;
    let files = null;
    try { files = await this.historyFiles(); }
    catch (e) { console.error('Orbit Split View: could not read the history', e); failed = true; }
    for (const fp of files ?? []) {
      try {
        const raw = await adapter.read(fp);
        if (typeof raw !== 'string') throw new Error('Missing history file.');
        const parsed = parseHistory(raw);
        entries.push(...parsed);
        const missing = splitText(raw).filter((l) => l.trim()).length - parsed.length;
        if (missing && !(this.historyWarnings ??= new Set()).has(fp)) {
          this.historyWarnings.add(fp);
          this.report('warn', 'history.skipped', undefined, { path: fp, count: missing });
          new Notice(translate('Skipped damaged entries in {path}; the rest of the history is still available.', { path: fp }), 10e3);
        }
      } catch (e) {
        console.error('Orbit Split View: could not read the history', fp, e);
        failed = true;
      }
    }
    if (gen !== this.historyGeneration) return this._readHistory();
    const sorted = sortEntries(entries.filter((e) => e.type !== 'moved'));
    this.historyReadFailed = failed;
    if (files && this.historyExists !== true) this.historyExists = files.length > 0;
    if (!failed) {
      this._adoptBasis(sorted);
      this.historyCache = sorted;
    } else this.historyBasisFresh = false;
    return sorted;
  }

  async tidyHistory() {
    try {
      await this.timed('history.tidy', async () => {
        await this.historyWrite;
        const since = keptSince(new Date(), this.suite?.historyKeepMonths?.() ?? HISTORY_KEEP_MONTHS);
        if (this.app.loadLocalStorage?.(PRUNED_KEY) !== since) {
          await this.pruneHistory(since);
          this.app.saveLocalStorage?.(PRUNED_KEY, since);
        }
        await this.suite?.markMoved?.();
        await this.loadHistory();
      });
    } catch (err) {
      this.fail('history.tidy', 'could not tidy the history', err, undefined, 'warn');
    }
  }

  async pruneHistory(since = keptSince(new Date(), this.suite?.historyKeepMonths?.() ?? HISTORY_KEEP_MONTHS)) {
    const { adapter } = this.app.vault;
    const own = (await this.historyFiles()).map((p) => ({ path: p, ...historyFileInfo(p) })).filter((f) => f.device === this.deviceId);
    const old = own.filter((f) => f.month < since);
    if (!old.length) return;
    const named = [];
    for (const f of old) named.push(...parseHistory(await adapter.read(f.path)).filter((e) => e.type === 'snapshot' && e.name));
    const newest = own
      .filter((f) => f.month >= since && (!this.historyStore || this.isHistoryPath(f.path)))
      .sort((a, b) => a.month.localeCompare(b.month))
      .pop()?.path
      ?? historyFile({ time: new Date().toISOString(), device: this.deviceId }, this.historyStore, this.historyPlace());
    if (named.length) await this.appendHistory(newest, named.map((e) => JSON.stringify(e)));
    for (const f of old) await adapter.remove(f.path);
    this.forgetHistory();
    this.report('info', 'history.pruned', undefined, { files: old.length, snapshots: named.length });
  }

  _canUndo(e) {
    return !e.partial && actionableEntry(e) && (UNDOABLE.has(e.type) || e.type === 'undo')
      && (e.changes ?? []).some((c) => c.kind !== 'device' || e.device === this.deviceId);
  }

  _planOk(plan) {
    const t = getT();
    if (plan.blocked) {
      new Notice(t.historyBlocked);
      return false;
    }
    if (plan.refused?.length) {
      new Notice(t.undoRefused(formatList(plan.refused.map((i) => i.path), 5)), 10e3);
      return false;
    }
    if (!plan.changes.length && !plan.ops?.length) {
      new Notice(plan.skipped.length ? t.skipped(formatList(plan.skipped.map((i) => i.path), 5)) : t.alreadyThere);
      return false;
    }
    return true;
  }

  async _readyHistory() {
    if (this.awaitingDrop) this.retryDropRecovery();
    await this.recovery;
    if (this.awaitingDrop) return null;
    const t = getT();
    if (!this.settings.history) {
      new Notice(t.historyOff);
      return null;
    }
    const all = await this.loadHistory();
    return this.historyReadFailed ? (new Notice(t.historyBlocked), null) : all;
  }

  async undo(entry) {
    const all = await this._readyHistory();
    if (!all) return;
    const t = getT();
    const plan = planRevert([...entriesNewerThan(all, entry), entry], new Set([entry.id]), this.currentState(), { device: this.deviceId });
    if (!this._planOk(plan) || !(await this.applyPlan(plan, { type: 'undo', undoes: entry.id }))) return;
    const desc = describeEntry(entry, new Map(all.map((i) => [i.id, i])), this.deviceId);
    new Notice(`${t.undid(desc)}${plan.skipped.length ? `\n${t.skipped(formatList(plan.skipped.map((i) => i.path), 5))}` : ''}`, 8e3);
  }

  async undoLast() {
    const all = await this._readyHistory();
    if (!all) return;
    const undone = undoneIds(all);
    const entry = all.find((i) => i.device === this.deviceId && UNDOABLE.has(i.type) && !undone.has(i.id) && this._canUndo(i));
    if (!entry) new Notice(getT().nothingToUndo);
    else await this.undo(entry);
  }

  async restore(entry) {
    const all = await this._readyHistory();
    if (!all) return;
    const t = getT();
    const newer = entriesNewerThan(all, entry);
    if (!canRestore(entry) || newer.some((i) => !actionableEntry(i))) {
      new Notice(t.historyBlocked);
      return;
    }
    const cur = this.currentState();
    const snap = entry.type === 'snapshot';
    const plan = snap
      ? planSnapshot(entry, movesOf(newer), cur, { device: this.deviceId })
      : planRevert([...newer, entry], new Set([...newer, entry].map((i) => i.id)), cur, { device: this.deviceId, force: true });
    if (!this._planOk(plan)) return;
    const sources = this._planSources(plan);
    if (!this._allowPlan(plan, sources)) return;
    const notes = plan.changes.filter((c) => c.kind === 'property').length;
    const items = [
      ...(plan.ops?.length ? [t.confirmPaths(plan.ops.length)] : []),
      ...(plan.changes.some((c) => c.kind === 'vault') ? [t.confirmVault] : []),
      ...(plan.changes.some((c) => c.kind === 'device') ? [t.confirmDevice] : []),
      ...(notes ? [t.confirmNotes(notes)] : []),
    ];
    const tm = formatTime(entry.time);
    const lines = [
      snap ? t.confirmSnapshot(tm, entry.name ?? null) : t.confirmBefore(tm),
      ...(plan.skipped.length ? [t.confirmSkipped(plan.skipped.length)] : []),
      t.confirmUndo,
    ];
    new (modals().ConfirmModal)(this.app, {
      title: t.confirmTitle,
      lines,
      items,
      confirm: t.restore.replace(/…$/, ''),
      onConfirm: async () => {
        if (await this.applyPlan(plan, snap ? { type: 'restore', snapshot: entry.id } : { type: 'restore', before: entry.id }, sources)) new Notice(t.restored);
      },
    }).open();
  }

  async applyPlan(plan, entry, sources = this._planSources(plan)) {
    const t = getT();
    if (plan.blocked) {
      new Notice(t.historyBlocked);
      return false;
    }
    if (!this._allowPlan(plan, sources)) return false;
    return this.exclusive(async () => {
      const ch = await this._runPlan(plan, sources, entry);
      if (!ch || (ch.journal && this.unloading)) return false;
      if (ch.failed) {
        const changes = await this._completedChanges(ch);
        if (!changes.length || await this._compensate(ch, changes, entry, sources)) await this._clearDrop(ch.journal);
        return false;
      }
      ch.links = await this.relinkMoves(ch, plan.links);
      const rec = await this.endChange(ch, entry);
      if (rec || !this.settings.history) await this._clearDrop(ch.journal);
      return !ch.failed && (this.settings.history ? Boolean(rec) : true);
    });
  }

  async _compensate(ch, changes, entry, sources) {
    const device = this.deviceId;
    const attempt = { v: HISTORY_VERSION, device, type: 'restore', changes, time: new Date().toISOString(), id: 'pending' };
    const inverse = planRevert([attempt], new Set([attempt.id]), this.currentState(), { device });
    if (!inverse.blocked && !inverse.refused?.length && !inverse.skipped.length) {
      const original = new Set([...sources.values()].map((s) => s.file));
      for (const f of ch.created ?? []) original.add(f);
      const pinned = this._planSources(inverse);
      if ([...pinned.values()].every((s) => original.has(s.file))) {
        const back = await this._runPlan(inverse, pinned);
        if (back && !back.failed && !back.kept?.length) {
          new Notice(translate('The change stopped and its completed steps were reversed. You can try again.'));
          return true;
        }
        if (back) {
          const reverted = await this._completedChanges(back);
          changes.push(...reverted, ...await this._followPartial(pinned, reverted));
        }
      }
    }
    const saved = await this.record({ ...entry, partial: true, changes });
    new Notice(translate('Only part of the change could be reversed. Check the history before trying again.'), 10e3);
    return saved || !this.settings.history;
  }

  async _followPartial(pinned, reverted) {
    const expected = new Map(reverted.filter((c) => c.kind === 'vault' || c.kind === 'device').map((c) => [c.kind, c.after]));
    if (!expected.size) return [];
    const moved = [];
    for (const [op, { file }] of pinned) {
      if (op.kind === 'path' && this.vaultItem(op.from) === file && !this.vaultItem(op.to)) {
        moved.push({ kind: 'path', from: op.to, to: op.from });
      }
    }
    if (!moved.length) return [];
    const ch = this.beginChange();
    const rules = this._followMoves(moved.reverse(), expected);
    this.saveRuleChanges(ch, { ...rules, allowMerge: false });
    return this._completedChanges(ch);
  }

  _planCurrent(plan, sources) {
    if (this.unloading) return false;
    const cur = this.currentState();
    const applied = [];
    const badOp = (plan.ops ?? []).some((op) => (checkOp(applied, op, (p) => this.kindAt(p)) ? true : (applied.push(op), false)));
    const stale = plan.changes?.some((i) => !sameValue(i.before, i.kind === 'vault' ? cur.vault : i.kind === 'device' ? cur.device : cur.property(i.path)));
    if (stale || badOp) {
      new Notice(getT().stalePlan);
      return false;
    }
    return this._allowPlan(plan, sources);
  }

  async _runPlan(plan, sources, entry = null) {
    const t = getT();
    await Promise.all([this.vaultWrite, ...this.writes.values()]);
    await this.loadVaultRules();
    if (!this._planCurrent(plan, sources)) return null;
    const ch = this.beginChange();
    if (entry && plan.ops?.length && !await this._beginJournal(ch, plan, entry, sources)) return null;
    const noteItems = [];
    const rules = { vault: false, device: false };
    for (const i of plan.changes) {
      if (i.kind === 'vault') {
        this.vaultText = i.after ?? '';
        rules.vault = true;
      } else if (i.kind === 'device') {
        this.settings.rules = cleanLines(i.after);
        rules.device = true;
      } else if (i.kind === 'property') {
        const f = this.vaultItem(i.path);
        if (f && isNote(f)) noteItems.push({ file: f, after: i.after, before: i.before });
      }
    }
    await this._commitMoves(ch, rules, noteItems, (i) => this.writeProperty(i.file, i.after, { change: ch, expected: i.before }), null, { allowMerge: false });
    if (ch.rules.length && (await Promise.all(ch.rules.map((r) => r.saved))).includes(false)) ch.failed = true;
    if (plan.ops?.length && !ch.failed) {
      const { kept, ok } = await this.applyOps(plan.ops, ch, { sources });
      if (this._followHidden(ch.paths)) await this.persistSettings();
      if (kept.length) new Notice(t.keptFolders(formatList(kept, 5)), 8e3);
      ch.kept = kept;
      if (!ok) ch.failed = true;
    }
    return ch;
  }

  promptSnapshot() {
    if (!this.settings.history) new Notice(getT().historyOff);
    else new (modals().SnapshotModal)(this.app, (n) => this.saveSnapshot(n)).open();
  }

  async saveSnapshot(name) {
    if (!this.settings.history) {
      new Notice(getT().historyOff);
      return false;
    }
    await Promise.all([...this.writes.values(), this.vaultWrite, this.settingsWrite]);
    const saved = await this.record({ type: 'snapshot', ...(name ? { name } : {}), state: this.captureState() });
    if (saved) new Notice(getT().savedSplit);
    return Boolean(saved);
  }

  renderEntries(add, shown, all) {
    const t = getT();
    const byId = new Map(all.map((e) => [e.id, e]));
    const undone = undoneIds(all);
    for (const e of shown) {
      const actor = this.suite?.entryActorName?.(e) || t.device(e.device);
      const info = [formatTime(e.time), e.device === this.deviceId ? `${actor} (${t.thisDevice})` : actor, ...(undone.has(e.id) ? [t.undone] : [])];
      if (e.partial) info.push(translate('Partially completed'));
      const s = add((r) => r.setName(actionableEntry(e) ? describeEntry(e, byId, this.deviceId) : t.entry.unknown).setDesc(info.join(' · ')));
      s.settingEl.addClass('split-explorer-entry');
      if (this._canUndo(e) && !undone.has(e.id)) {
        const r = e.type === 'undo';
        s.addButton((b) => {
          b.setButtonText(r ? t.redo : t.undo).setDisabled(!this.settings.history).onClick(() => this.undo(e));
          setTooltip?.(b.buttonEl, r ? t.redoTip : t.undoTip);
        });
      }
      if (canRestore(e)) {
        s.addButton((b) => {
          b.setButtonText(t.restore).setDisabled(!this.settings.history).onClick(() => this.restore(e));
          setTooltip?.(b.buttonEl, e.type === 'snapshot' ? t.restoreSnapshotTip : t.restoreTip);
        });
      }
    }
  }

  nudgeGit() { if (!this.suite?.syncsGit?.()) nudgeGitPlugin(this.app); }
  gitState() { return this.app.plugins?.getPlugin?.(GIT_PLUGIN) ? 'on' : this.app.plugins?.manifests?.[GIT_PLUGIN] ? 'off' : 'missing'; }

  async hasUnionLine() {
    try {
      const a = this.app.vault.adapter;
      return (await a.exists(GIT_ATTRIBUTES)) && splitText(await a.read(GIT_ATTRIBUTES)).some((l) => /^\s*\/?\.split-explorer\s+(?:.*\s)?merge=union(?:\s|$)/.test(l));
    } catch {
      return false;
    }
  }

  async addUnionLine() {
    const { adapter } = this.app.vault;
    try {
      if (await this.hasUnionLine()) return;
      const text = (await adapter.exists(GIT_ATTRIBUTES)) ? await adapter.read(GIT_ATTRIBUTES) : '';
      const ls = splitText(text);
      ls.push('# Orbit Split View: keep the rule lines from both sides when two devices change them.', UNION_LINE);
      const ref = this.mayChange('edit', GIT_ATTRIBUTES);
      if (ref) return this.noticeRefusal(ref);
      await adapter.write(GIT_ATTRIBUTES, joinText(ls, text));
      this.notifyGit();
    } catch (err) {
      console.error('Orbit Split View: could not update .gitattributes', err);
      new Notice(getT().unionFailed);
    }
  }
}

for (const [m, d] of [
  ['protects', false], ['moveRefusal', null], ['mayChange', null], ['refusalOf', null], ['mayWriteRules', true],
  ['protectedText', ''], ['refusalText', ''], ['noticeRefusal', undefined], ['allowRootTarget', true], ['topText', ''],
  ['whenReady', undefined], ['takesArchive', false],
  ['isSpecialListOpen', false], ['closeSpecialList', undefined], ['historyActorField', null],
  ['historyPlace', 'log/explorer'], ['isHistoryPath', false], ['report', undefined],
]) SplitExplorerCorePlugin.prototype[m] = function (...a) { return this.suite?.[m]?.(...a) ?? d; };

module.exports = { SplitExplorerCorePlugin };
