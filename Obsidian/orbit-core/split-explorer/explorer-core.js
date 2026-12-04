'use strict';

const obsidian = require('obsidian');
const { Notice, Plugin, TFile, TFolder, debounce, moment, normalizePath, setIcon, setTooltip } = obsidian;
const {
  AGENT, AGENT_VIEW, BIT, CORE_MENU_SOURCES, CORE_VIEW, DEVICE_KEY, HISTORY_DIR, HUMAN, ICONS, KINDS, KIND_ICONS,
  LEGACY_RECORDS_KEY, MIDDLE_VIEW, RELIST_MS, REVEALS_KEY, SCOPE_KEY, SECTIONS, SET_UP_KEY, SPLIT_OFF_KEY, UNIFIED_KEY,
  VAULT_EVENTS, VAULT_RULES_FILE, cancelTimeout, createDetachedDiv, scheduleTimeout,
} = require('./constants');
const { CORE_DEFAULTS, errorInfo, isHiddenPath, nowMs, safeVaultPath, sameLines, sameValue, sanitizeCoreSettings, setDomFlag, setDomTip } = require('./settings-core');
const { getT, setLanguage } = require('./strings-core');
const { hasConflict, isLiteralLineFor, newestFirst, parseRules, renameInRuleText, renameInRules, ruleKind, ruleSection, sourcedLines, splitText } = require('./rules');
const { hiddenVisibility, linesForShow, parentOf, parseShowList } = require('./hidden');
const { inside } = require('./disk-move');
const { namesPath, renamedPath, shouldSuppressPulledRename } = require('./history');
const { CORE_PROPERTY_ORDER, Classifier, describe, describeFast, isNote, isRoot, propertyValue, tagKindOf, typeOf } = require('./classifier');
const {
  adapterSupported, attachIconicPlugin, installHiddenAdapter, observeIconicView, paintIconicView,
  patchCoreRevealCommand, patchExplorerPrototype, reconcileHiddenOnAdapter, restoreHiddenOnUnload,
  watchFileManagerCreation, watchPluginEnable, watchTreeSearch, wrapMethod,
} = require('./obsidian-hooks');
const { HistoryModal, UnavailableView } = require('./modals');
const { SplitExplorerSettingTab } = require('./settings-tab');
const { ensureKitStyles } = require('../ui/kit-styles');

const SLOW_TASK_REPORT_MS = 100, PULL_ECHO_DRAIN_MS = 2000, PULL_IN_FLIGHT_MAX_MS = 60e3, OWN_HISTORY_WRITE_MS = 1500;
const refusalKind = (r) => (typeof r === 'string' ? r : r?.kind ?? null);
const pulledPaths = (ls) => (Array.isArray(ls) ? new Set(ls.filter((e) => typeof e === 'string' && e).map((e) => e.toLowerCase())) : null);
const cssEsc = (s) => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&'));
const clampScroll = (el, dx) => Math.max(0, Math.min(Math.max(0, (Number(el.scrollWidth) || 0) - (Number(el.clientWidth) || 0)), (Number(el.scrollLeft) || 0) + dx));

function pullAppliesRename(pull, fromRaw, toRaw) {
  if (!pull.deleted || !pull.added || typeof fromRaw !== 'string' || typeof toRaw !== 'string') return false;
  const from = fromRaw.toLowerCase(), to = toRaw.toLowerCase();
  if (pull.deleted.has(from)) return pull.added.has(to);
  const pre = `${from}/`;
  let n = 0;
  for (const p of pull.deleted) if (p.startsWith(pre)) { if (!pull.added.has(`${to}/${p.slice(pre.length)}`)) return false; n++; }
  return n > 0;
}

function bindLazy(proto, load, names) {
  let mod;
  for (const n of names.split(' ')) proto[n] = function (...a) { return (mod ??= load())[n].apply(this, a); };
}

class SplitExplorerCorePlugin extends Plugin {
  constructor(app, manifest) {
    super(app, manifest);
    for (const k of 'suite vaultText persistedVaultText historyCache historyNames historyStore historyExists historyLoading sectionLayout contextView contextTimer splitSignature _hiddenExtList _hiddenExtSet'.split(' ')) this[k] = null;
    for (const k of 'writes historyTails ownHistoryWrites viewHooks rows modeButtons rowObservers iconicWatches switcherMeasures dirtyFolders'.split(' ')) this[k] = new Map();
    for (const k of 'ownMoves historyViews markedPaneGroups reveals relisting'.split(' ')) this[k] = new Set();
    for (const k of 'historyHeads pulls localizedCommands carried'.split(' ')) this[k] = [];
    this.agentViews = new WeakSet(); this.middleViews = new WeakSet(); this.created = new WeakMap();
    this.settings = this.sanitize(undefined); this.savedSettings = this.sanitize(undefined);
    this.settingsWrite = this.vaultWrite = Promise.resolve(true);
    this.historyWrite = this.moveQueue = Promise.resolve();
    this.historyGeneration = this.historyClock = this.sequence = this.historyTime = this.sortVersion = 0;
    this.historyBasisFresh = false; this.middleOpen = true;
    this.modes = { upper: {}, middle: {}, agent: {} }; this.targets = {}; this.scopes = {};
    this.lastPane = 'upper'; this.historyChanged = this.notifyGit = () => {};
  }

  defaults() { return CORE_DEFAULTS; }
  sanitize(saved) { return sanitizeCoreSettings(saved); }
  fail(tag, msg, err, data, lvl = 'error') { console.error(`Orbit Split View: ${msg}`, err); this.report(lvl, tag, undefined, { ...data, error: errorInfo(err) }); }

  async onload() {
    this.lifetime = new AbortController();
    this.register(() => this.lifetime.abort());
    const ls = (k) => this.app.loadLocalStorage(k), ss = (k, v) => this.app.saveLocalStorage(k, v), su = ls(SET_UP_KEY);
    this.firstRun = su === 'pending' || (su == null && ls(DEVICE_KEY) == null);
    if (this.firstRun && su !== 'pending') ss(SET_UP_KEY, 'pending');
    const savedId = ls(DEVICE_KEY);
    if (typeof savedId === 'string' && /^[0-9a-f]{6,16}$/.test(savedId)) this.deviceId = savedId;
    else { const bs = new Uint8Array(8); window.crypto.getRandomValues(bs); ss(DEVICE_KEY, (this.deviceId = Array.from(bs, (b) => b.toString(16).padStart(2, '0')).join(''))); }
    if (ls(LEGACY_RECORDS_KEY) != null) ss(LEGACY_RECORDS_KEY, null);
    const sc = ls(SCOPE_KEY), rv = ls(REVEALS_KEY);
    this.scopes = {};
    for (const p of ['upper', 'middle']) { const v = sc?.[p]; if (v === '' || (typeof v === 'string' && !v.includes('/') && safeVaultPath(v))) this.scopes[p] = v; }
    this.splitOff = ls(SPLIT_OFF_KEY) === '1';
    this.reveals = new Set(Array.isArray(rv) ? rv.filter((k) => typeof k === 'string' && /^(?:record|audit):/.test(k)) : []);
    this.unified = ls(UNIFIED_KEY) === '1';
    this.splitActive = this.patched = this.dropping = this.gitTimerAway = false;
    this.dragSection = this.headerClick = this.relistTimer = this.paneCache = this.hover = null;
    this.classifier = this.createClassifier();
    const walkApi = (raw, isSec) => {
      if (typeof raw !== 'string') return null;
      const clean = isSec ? raw.replace(/^\/+|\/+$/g, '') : normalizePath(raw.replace(/\/+$/, ''));
      if (!clean) return isSec ? HUMAN : null;
      if (!safeVaultPath(clean)) return null;
      const item = this.vaultItem(clean);
      if (item) return isSec ? this.classifier.sectionOf(item) : { kind: this.classifier.kindOf(item) };
      const match = (p, folder) => (isSec ? ruleSection(this.classifier.rules, { path: p, name: p.split('/').pop(), folder }) : ruleKind(this.classifier.kinds, { path: p, name: p.split('/').pop(), folder }));
      const own = match(clean, false);
      if (isSec ? own : own !== undefined) return isSec ? own : { kind: own };
      for (let f = parentOf(clean); f; f = parentOf(f)) {
        const ex = this.vaultItem(f);
        if (isSec ? ex instanceof TFolder : ex) return isSec ? this.classifier.sectionOf(ex) : { kind: this.classifier.kindOf(ex) };
        const r = match(f, true);
        if (isSec ? r : r !== undefined) return isSec ? r : { kind: r };
      }
      return isSec ? (this.hiddenDefaultSection(clean) ?? HUMAN) : { kind: null };
    };
    this.api = Object.freeze({
      version: 3,
      sectionOf: (p) => walkApi(p, true),
      isRecord: (p) => { const s = walkApi(p, false); return s ? s.kind === 'record' : null; },
      kindOf: (p) => walkApi(p, false)?.kind ?? null,
      paneFolders: () => (!this.isPanes() || !this.splitActive ? null : {
        upper: this.paneFolders('upper').map((e) => e.folder.path),
        middle: this.paneFolders('middle').map((e) => e.folder.path),
        agent: this.app.vault.getRoot().children.filter((i) => i instanceof TFolder && !isHiddenPath(i.path) && this.classifier.sectionOf(i) === AGENT).map((f) => f.path).sort((a, b) => a.localeCompare(b)),
      }),
    });
    this.historyChanged = debounce(() => this.forgetHistory(), 200, true);
    this.notifyGit = debounce(() => this.nudgeGit(), 1000, true);
    this.reloadVaultRules = debounce(() => this.loadVaultRules(), 100, true);
    this.applyLanguage();
    this.registerView(AGENT_VIEW, (l) => this.createPaneView(l, AGENT));
    this.registerView(MIDDLE_VIEW, (l) => this.createPaneView(l, 'middle'));
    this.registerCommands();
    const [saved, vaultText, store] = await Promise.all([this.loadData(), this.readVaultRules(), this.findStore()]);
    if (this.unloading || this.lifetime.signal.aborted) return;
    this.setUpAwaitsTeamSettings = Boolean(this.firstRun) && saved == null;
    this.settings = this.sanitize(saved); this.savedSettings = this.sanitize(this.settings);
    this.settingsWrite = this.vaultWrite = Promise.resolve(true);
    this.applyLanguage();
    this.vaultText = this.persistedVaultText = vaultText; this.vaultConflict = hasConflict(vaultText); this.historyStore = store;
    this.classifier.setRules(this.allRules());
    this.suite?.onLoad?.();
    const adapter = this.app.vault.adapter;
    this.showRules = parseShowList(this.settings.hidden); this.hiddenActive = true; this.hiddenSync = Promise.resolve();
    this.hiddenSupported = adapterSupported(adapter);
    if (this.hiddenSupported) this.register(installHiddenAdapter(adapter, (p) => this.showsHidden(p), (o) => { this.reconcileDeletion = o; }));
    this.settingTab = new SplitExplorerSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
    this.startup().schedule(({ signal }) => this.start({ signal }), { priority: 'visible', label: 'split-explorer:start', signal: this.lifetime.signal });
  }

  createClassifier() {
    const fmOf = (f) => this.app.metadataCache.getFileCache(f)?.frontmatter;
    return new Classifier({
      readProperty: (f) => propertyValue(fmOf(f), this.settings.property),
      isDisplayable: (f) => !this.hidesExtension(f) && (this.app.viewRegistry.isExtensionRegistered(f.extension) || Boolean(this.app.vault.getConfig('showUnsupportedFiles'))),
      hiddenDefault: (i) => this.hiddenDefaultSection(i.path),
      readTagKind: (f) => tagKindOf(fmOf(f)),
      readType: (f) => typeOf(fmOf(f)),
      isStoreRoot: (p) => (this.suite?.isStoreRoot ? Boolean(this.suite.isStoreRoot(p)) : Boolean(this.historyStore) && p.length === this.historyStore.length && String(p).toLowerCase() === String(this.historyStore).toLowerCase()),
    });
  }

  startup() { return require('../runtime/startup').startupScheduler(this.app); }
  frameOf(t) { return require('../runtime/visibility').windowOf(t); }
  allRules() { return sourcedLines(this.vaultText, this.settings.rules); }
  async readVaultRules(strict = false) { try { const a = this.app.vault.adapter; return (await a.exists(VAULT_RULES_FILE)) ? await a.read(VAULT_RULES_FILE) : null; } catch (e) { if (strict) throw e; console.error('Orbit Split View: could not read .split-explorer', e); return this.vaultText; } }
  async findStore() { try { return (await this.suite?.findStore?.()) ?? null; } catch (e) { this.fail('history.store', 'could not find the store', e, undefined, 'warn'); return null; } }
  get sections() { return (this.sectionLayout ??= new (require('./sections').SectionLayout)(this, { strings: getT })); }
  get agentFolded() { return this.sections.isFolded(AGENT); }
  set agentFolded(f) { if (f) this.sections.folded.add(AGENT); else this.sections.folded.delete(AGENT); }

  registerCommands() {
    const cmd = (id, name, fn) => {
      const label = name(), added = this.addCommand({ id, name: label, ...(fn.length ? { checkCallback: fn } : { callback: fn }) });
      if (added && typeof added.name === 'string' && added.name.endsWith(label)) this.localizedCommands.push({ command: added, prefix: added.name.slice(0, added.name.length - label.length), name });
    };
    cmd('show-agent-section', () => getT().showAgent, () => this.showAgent());
    for (const s of SECTIONS) cmd(`move-to-${s}`, () => getT().moveActive[s], (c) => { const f = this.app.workspace.getActiveFile(); return Boolean(this.splitActive && f && this.classifier.sectionOf(f) !== s) && (!c && this.moveItems([f], s), true); });
    for (const k of KINDS) cmd(k === 'record' ? 'show-records' : 'show-audits', () => getT().modeCommand[k], (c) => Boolean(this.splitActive) && (!c && ((v) => v && this.setMode(v, k, !this.modeOf(v)[k]))(this.paneView(this.lastPane) ?? this.paneView('upper')), true));
    this.suite?.registerCommands?.();
    cmd('toggle-unified-view', () => getT().viewSwitchCommand, (c) => (this.isPanes() && !this.splitOff) && (!c && this.setUnified(!this.unified), true));
    cmd('move-to-folder', () => getT().moveToCommand, (c) => { const f = this.app.workspace.getActiveFile(); return Boolean(f) && (!c && this.pickFolder([f]), true); });
    for (const k of ['upper', 'middle', AGENT]) cmd(`toggle-section-${k}`, () => getT().sectionCommand[k], (c) => this.canFoldSection(k) && (!c && this.setSectionFolded(k, !this.sections.isFolded(k)), true));
    cmd('undo-last-change', () => getT().undoLast, () => this.undoLast());
    cmd('show-history', () => getT().showHistory, () => new HistoryModal(this.app, this).open());
    cmd('save-split', () => getT().saveSplit, () => this.promptSnapshot());
  }

  onunload() {
    this.hiddenActive = false; this.unloading = true;
    for (const t of [...(this.timers ?? []), this.relistTimer, this.carryTimer, this.listsRepair, this.contextTimer, this.hover?.timer]) cancelTimeout(t);
    this.cancelDirtyFrame?.(); this.cancelDirtyFrame = this.contextTimer = this.contextView = this.hover = null;
    for (const m of [this.switcherMeasures, this.markScopes]) { for (const fn of m?.values() ?? []) fn(); m?.clear(); }
    for (const o of this.rowObservers?.values() ?? []) o.disconnect();
    this.rowObservers?.clear();
    this.topSwitch?.remove();
    document?.body?.removeClass?.('split-explorer-unified');
    for (const [s, cls] of [[this.unifiedHidden, 'split-explorer-unified-hidden'], [this.unifiedAbove, 'split-explorer-unified-above'], [this.markedPaneGroups, 'split-explorer-pane-group']]) { for (const el of s ?? []) el.removeClass?.(cls); s?.clear(); }
    this.suite?.onUnload?.(); this.settingTab?.cancelSaves();
    for (const d of [this.reloadVaultRules, this.historyChanged, this.notifyGit]) d?.cancel?.();
    for (const { observer, repaint } of this.iconicWatches.values()) { observer.disconnect(); repaint.cancel?.(); }
    this.iconicState?.unwrap?.();
    for (const { timer } of this.classifier?.pending?.values() ?? []) cancelTimeout(timer);
    for (const v of this.explorerViews()) { this.undecorate(v); v.requestSort(); }
    for (const v of [...this.viewHooks.keys()]) this.releaseView(v);
    this.sectionLayout?.dispose();
    if (this.hiddenSupported && this.reconcileDeletion) restoreHiddenOnUnload(this.app, this.reconcileDeletion);
  }

  start({ signal } = {}) {
    if (this.unloading || signal?.aborted) return;
    const phase = (name, run) => { const f = (e) => this.fail(`start.${name}`, `could not start ${name}`, e); try { const r = run(); r?.then?.(undefined, f); } catch (e) { f(e); } };
    const watchIconicAll = () => { for (const v of this.explorerViews()) if (this.agentViews.has(v) || this.middleViews.has(v)) observeIconicView(this.app, v, this.iconicWatches, (tv) => paintIconicView(tv, this.iconic(), false)); };
    phase('patch', () => { const v = this.explorerViews()[0]; if (v) this.patchExplorer(Object.getPrototypeOf(v)); });
    phase('styles', () => ensureKitStyles(this.app.workspace?.containerEl ?? globalThis.document, 'explorer'));
    phase('events', () => {
      const v = this.app.vault;
      if (typeof v?.trigger === 'function' && !this.vaultEventsWatched) {
        this.vaultEventsWatched = true;
        const p = this;
        this.register(wrapMethod(v, 'trigger', (o) => function (name, ...data) {
          if (!VAULT_EVENTS.has(name)) return o.call(this, name, ...data);
          const prev = p.vaultEvent; p.vaultEvent = { name, data };
          try { return o.call(this, name, ...data); } finally { p.vaultEvent = prev; }
        }));
      }
      this.registerEvents();
    });
    phase('reveal', () => this.register(patchCoreRevealCommand(this)));
    phase('creation', () => watchFileManagerCreation(this));
    phase('split', () => { this.sections.load(); this.updateSplit(true); });
    phase('folders', () => this.suite?.expandOwnFolders?.());
    if (this.vaultConflict) new Notice(getT().conflictNotice, 10e3);
    const st = this.startup(), idle = (l) => ({ priority: 'idle', label: `split-explorer:${l}`, signal: this.lifetime?.signal });
    this.tidying = st.schedule(() => this.tidyHistory(), idle('history')).catch(() => {});
    st.schedule(async () => {
      if (!this.firstRun || this.unloading) return;
      this.firstRun = false;
      if (this.isPanes()) { if (!this.splitOff && !this.app.workspace.getLeavesOfType(AGENT_VIEW).length) await this.ensurePanes(); }
      else if (!this.app.workspace.getLeavesOfType(AGENT_VIEW).length) await this.showAgentSection(false);
      if (!this.unloading) this.app.saveLocalStorage(SET_UP_KEY, '1');
    }, idle('set-up'));
    st.schedule(() => this.syncHidden({ invalidate: false }), idle('hidden'));
    st.schedule(watchIconicAll, idle('iconic'));
    phase('suite', () => this.suite?.onStart?.());
    this.register(watchPluginEnable(this.app, () => this.later(() => { watchIconicAll(); this.suite?.onPluginEnabled?.(); }, 500)));
  }

  later(cb, delay) { const ts = (this.timers ??= new Set()), id = scheduleTimeout(() => { ts.delete(id); if (!this.unloading) cb(); }, delay); ts.add(id); return id; }
  notifyHistoryViews() { this.historyExists = true; for (const fn of this.historyViews) fn(); }

  timed(ev, task, data) {
    const s = nowMs(), done = () => { const ms = nowMs() - s; if (ms >= SLOW_TASK_REPORT_MS) this.report('perf', ev, ms, typeof data === 'function' ? data() : data); };
    let r; try { r = task(); } catch (e) { done(); throw e; }
    return typeof r?.then === 'function' ? r.finally(done) : (done(), r);
  }

  registerEvents() {
    const { vault: v, metadataCache: mc, workspace: ws, viewRegistry: vr } = this.app;
    for (const [src, ev, fn] of [
      [v, 'create', (f) => this.onVaultChange(f, 'create')], [v, 'delete', (f) => this.onVaultChange(f, 'delete')],
      [v, 'rename', (f, o) => this.onRename(f, o)], [v, 'modify', () => { this.sortVersion = (this.sortVersion ?? 0) + 1; }],
      [v, 'raw', (p) => (p === VAULT_RULES_FILE ? this.reloadVaultRules() : p === HISTORY_DIR || p.startsWith(`${HISTORY_DIR}/`) || this.isHistoryPath(p) ? void this.onHistoryRaw(p) : this.suite?.onRawPath?.(p))],
      [mc, 'changed', (f) => this.onMetadataChanged(f)], [mc, 'resolved', () => this.flushRelist()],
      [v, 'config-changed', (k) => { if (k === 'showUnsupportedFiles') this.refresh(); }], [vr, 'extensions-updated', () => this.refresh()],
      [ws, 'layout-change', () => this.updateSplit()], [ws, 'active-leaf-change', (l) => { if (l?.view && this.explorerViews().includes(l.view)) this.lastPane = this.paneOf(l.view); }],
      [ws, 'window-close', () => this.settleGit()], [ws, 'file-open', (f) => { this.suite?.onFileOpen?.(f); if (this.splitActive) for (const x of this.explorerViews()) if (this.earlyViews?.has(x)) x.onFileOpen(f); }],
      [ws, 'file-menu', (m, f, s, l) => { if (this.menuSources().has(s)) this.addMenuItems(m, [f], s, l); }],
      [ws, 'files-menu', (m, fs, s, l) => { if (this.menuSources().has(s)) this.addMenuItems(m, fs, s, l); }],
    ]) this.registerEvent(src.on(ev, fn));
    if (typeof document !== 'undefined') this.registerDomEvent(document, 'dragend', () => this.endDrag(), true);
    this.watchSyncPulls();
    this.suite?.attachEvents?.();
  }

  watchSyncPulls() {
    const ws = this.app.workspace;
    if (typeof ws?.on !== 'function') return;
    const note = (d, landed) => {
      const now = Date.now(), target = (landed ? d?.target ?? d?.after : d?.target) ?? null, before = typeof d?.before === 'string' && d.before ? d.before : null;
      const opens = (e) => (before && e.before ? e.before === before : !e.target || !target || e.target === target);
      let pull = landed ? this.pulls.find((e) => !e.landedAt && opens(e)) : null;
      if (!landed) this.pulls = this.pulls.filter((e) => e.landedAt);
      if (!pull) this.pulls.push((pull = { target, before, startedAt: now, landedAt: null, deleted: null, added: null }));
      pull.deleted = pulledPaths(d?.deleted) ?? pull.deleted; pull.added = pulledPaths(d?.added) ?? pull.added;
      if (landed) pull.landedAt = now;
      this.pulls = this.pulls.filter((p) => (p.landedAt ? now - p.landedAt <= PULL_ECHO_DRAIN_MS : now - p.startedAt <= PULL_IN_FLIGHT_MAX_MS));
    };
    this.registerEvent(ws.on('orbit-sync:pulling', (d) => note(d, false)));
    this.registerEvent(ws.on('orbit-sync:pulled', (d) => note(d, true)));
  }

  menuSources() { return this.suite?.menuSources?.() ?? new Set(CORE_MENU_SOURCES); }

  createPaneView(leaf, pane) {
    const type = pane === AGENT ? AGENT_VIEW : MIDDLE_VIEW, create = this.app.viewRegistry.getViewCreatorByType(CORE_VIEW);
    if (!create) return new UnavailableView(leaf, type);
    const v = create(leaf), gs = v.getState;
    v.getViewType = () => type; v.getDisplayText = () => (pane === AGENT ? getT().section[AGENT] : getT().paneMiddle);
    v.icon = pane === AGENT ? ICONS[AGENT] : 'folders';
    v.getState = function (...a) { return { ...gs?.apply(this, a), splitPane: pane }; };
    if (v.tree) v.tree.id = type;
    (pane === AGENT ? this.agentViews : this.middleViews).add(v);
    this.patchExplorer(Object.getPrototypeOf(v));
    return v;
  }

  paneLeaves() { const ws = this.app.workspace; return [...ws.getLeavesOfType(MIDDLE_VIEW), ...ws.getLeavesOfType(AGENT_VIEW)]; }
  explorerViews() { return [...this.app.workspace.getLeavesOfType(CORE_VIEW), ...this.paneLeaves()].map((l) => l.view).filter((v) => typeof v?.getSortedFolderItems === 'function' && typeof v.requestSort === 'function'); }
  paneOf(v) { return this.agentViews.has(v) ? AGENT : this.middleViews.has(v) ? 'middle' : 'upper'; }
  paneView(pane) { return this.explorerViews().find((v) => this.paneOf(v) === pane) ?? null; }
  viewSection(v) { return this.agentViews.has(v) ? AGENT : !this.splitActive ? null : this.middleViews.has(v) ? (this.isPanes() ? HUMAN : null) : this.isUnified() ? null : HUMAN; }
  isPanes() { return this.settings.layout === 'panes'; }
  isUnified() { return Boolean(this.unified) && this.isPanes() && !this.splitOff; }
  containerOf(v) { return v.navFileContainerEl?.parentElement ?? null; }
  propertyOrder() { return this.suite?.propertyOrder?.() ?? CORE_PROPERTY_ORDER; }

  paintTopSwitch() {
    const t = getT(), grp = this.unloading || !this.isPanes() || this.splitOff ? null : this.topTabGroup(), box = grp?.tabHeaderContainerEl ?? null;
    let el = this.topSwitch;
    if (el && (!box || el.parentElement !== box)) el.remove();
    if (!box) return;
    if (!el) {
      el = createDetachedDiv({ cls: 'workspace-tab-header tappable split-explorer-view-switch', attr: { role: 'button', tabindex: '0' } }, box);
      if (!el) return;
      this.topSwitch = el;
      el.createDiv({ cls: 'workspace-tab-header-inner' }).createDiv({ cls: 'workspace-tab-header-inner-icon' });
      const toggle = (e) => { e.preventDefault(); e.stopPropagation(); this.setUnified(!this.unified); };
      el.addEventListener('click', toggle); el.addEventListener('mousedown', (e) => e.stopPropagation());
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') toggle(e); });
    }
    const inn = grp.tabsInnerEl ?? box.querySelector(':scope > .workspace-tab-header-container-inner'), after = inn?.parentElement === box ? inn : null;
    if (el.parentElement !== box || (after && el.previousElementSibling !== after)) box.insertBefore(el, after ? after.nextSibling : box.firstChild);
    const u = this.isUnified();
    if (setDomTip(el, u ? t.viewSwitch.split : t.viewSwitch.unified, setTooltip, 'bottom')) {
      const ic = el.querySelector('.workspace-tab-header-inner-icon');
      if (ic) { setIcon(ic, u ? 'rows-3' : 'list-tree'); if (!ic.querySelector('svg')) setIcon(ic, u ? 'layout-list' : 'folder-tree'); }
    }
    el.toggleClass('is-on', u); el.setAttribute('aria-pressed', String(u));
  }

  refresh() { this.classifier.invalidate(); this.paneCache = null; const a = this.app.workspace.getActiveFile(); for (const v of this.explorerViews()) { this.decorate(v); v.requestSort(); v.onFileOpen(a); } this.paintTopSwitch(); }
  viewHookState(v) { return this.viewHooks.get(v) ?? (this.viewHooks.set(v, { disposers: [], events: false, drops: null, header: null, search: null }), this.viewHooks.get(v)); }
  holdForView(v, fn) { if (typeof fn === 'function') this.viewHookState(v).disposers.push(fn); }
  listenOn(v, el, tp, fn, opts) { el.addEventListener(tp, fn, opts); this.holdForView(v, () => el.removeEventListener?.(tp, fn, opts)); }
  releaseView(v) { const s = this.viewHooks.get(v); if (!s) return; this.viewHooks.delete(v); for (const fn of s.disposers.reverse()) try { fn(); } catch (e) { console.error('Orbit Split View: could not release a pane', e); } }

  watchEvents(v) {
    const st = this.viewHookState(v);
    if (st.events || typeof v.requestSort !== 'function') return;
    st.events = true;
    const p = this, orig = v.requestSort;
    const held = function (...a) {
      if (p.vaultEvent && !p.unloading) {
        const { name, data: [file, oldPath] } = p.vaultEvent;
        if (p.unseen(file, name, oldPath)) return undefined;
        if (p.canRelist(v) && typeof file?.path === 'string') {
          const set = p.dirtyFolders.get(v) ?? (p.dirtyFolders.set(v, new Set()), p.dirtyFolders.get(v));
          set.add(parentOf(file.path));
          if (name === 'rename' && typeof oldPath === 'string') set.add(parentOf(oldPath));
          if (!p.cancelDirtyFrame) p.cancelDirtyFrame = require('../runtime/frame').nextFrame(p.frameOf(p.app), () => p.flushDirty());
          return undefined;
        }
      }
      return orig.apply(this, a);
    };
    held.cancel = (...a) => orig.cancel?.(...a); held.run = (...a) => orig.run?.(...a);
    v.requestSort = held;
    this.holdForView(v, () => { if (v.requestSort === held) v.requestSort = orig; });
    const tree = v.tree;
    if (typeof tree?.handleDeleteSelectedItems === 'function') {
      this.holdForView(v, wrapMethod(tree, 'handleDeleteSelectedItems', (rem) => function (e, ...r) {
        const fs = [...(this.selectedDoms ?? [])].map((d) => d?.file).filter(Boolean);
        if (!fs.length && this.focusedItem?.file) fs.push(this.focusedItem.file);
        const ref = p.refusalOf('delete', fs);
        if (ref && (p.splitActive || refusalKind(ref) === 'top')) { e?.preventDefault?.(); p.noticeRefusal(ref); return undefined; }
        return rem.call(this, e, ...r);
      }));
    }
    if (typeof tree?.setFocusedItem === 'function') {
      this.holdForView(v, wrapMethod(tree, 'setFocusedItem', (os) => function (item, ...r) { if (item?.file && !v.fileBeingRenamed && !p.revealing) p.setTarget(v, item.file); return os.call(this, item, ...r); }));
    }
  }

  canRelist(v) { return v?.ready !== false && !v?._sortQueued && Boolean(v?.tree?.infinityScroll?.rootEl?.vChildren) && Boolean(v.navFileContainerEl) && v.containerEl?.isShown?.() !== false; }

  _relistView(v, folders, tag) {
    if (!this.canRelist(v)) { v.requestSort(); return false; }
    try { this.refreshFolders(v, folders); return true; }
    catch (err) { this.fail(tag, 'could not list the changed folders again', err); v.requestSort(); return false; }
  }

  flushDirty() {
    this.cancelDirtyFrame?.(); this.cancelDirtyFrame = null;
    const work = this.dirtyFolders; this.dirtyFolders = new Map();
    if (!work.size || this.unloading) return;
    let folders = 0;
    this.timed('list.events', () => {
      for (const [v, paths] of work) {
        const ls = this.foldersOf(paths); folders += ls.length;
        if (this._relistView(v, ls, 'list.events') && v.autoRevealFile && !v.fileBeingRenamed) v.revealActiveFile?.();
      }
    }, () => ({ views: work.size, folders }));
  }

  foldersOf(paths) {
    const all = new Set(), out = [];
    for (const p of paths) for (let at = p; !all.has(at); at = parentOf(at)) { all.add(at); if (!at) break; }
    for (const p of all) { const f = p ? this.app.vault.getAbstractFileByPath(p) : this.app.vault.getRoot(); if (f instanceof TFolder) out.push(f); }
    return out;
  }

  relist(items, { subtree = false } = {}) {
    const paths = new Set();
    for (const i of items) {
      if (!i || (!i.parent && !isRoot(i))) continue;
      paths.add(isRoot(i) ? '' : parentOf(i.path));
      if (subtree && i instanceof TFolder) { const w = (f) => { paths.add(isRoot(f) ? '' : f.path); for (const c of f.children) if (c instanceof TFolder) w(c); }; w(i); }
    }
    if (!paths.size) return;
    const active = this.app.workspace.getActiveFile?.(), rev = active && items.includes(active);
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
    cancelTimeout(this.relistTimer); this.relistTimer = this.relistSince = null;
    const items = [...this.relisting]; this.relisting.clear();
    if (items.length && !this.unloading) { this.classifier.forgetMany(items); this.relist(items); }
  }

  refreshFolders(v, folders) {
    const sc = v.tree?.infinityScroll, el = v.navFileContainerEl;
    if (!sc || !el || typeof v.getSortedFolderItems !== 'function') { v.requestSort?.(); return; }
    const cr = el.getBoundingClientRect();
    let anchor = null;
    const hit = el.ownerDocument?.elementFromPoint?.(cr.left + Math.min(24, cr.width / 2), cr.top + 8)?.closest?.('.tree-item-self[data-path]');
    if (hit && el.contains(hit)) { const r = hit.getBoundingClientRect(); if (r.height && r.bottom > cr.top) anchor = { path: hit.dataset.path, offset: r.top - cr.top }; }
    if (!anchor) {
      const rows = el.querySelectorAll('.tree-item-self[data-path]');
      let lo = 0, hi = rows.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (rows[m].getBoundingClientRect().bottom <= cr.top) lo = m + 1; else hi = m; }
      for (let i = lo; i < rows.length; i++) { const r = rows[i].getBoundingClientRect(); if (r.height && r.bottom > cr.top) { anchor = { path: rows[i].dataset.path, offset: r.top - cr.top }; break; } }
    }
    const root = this.scopeFolder(v) ?? this.app.vault.getRoot();
    for (const f of folders) {
      if (f === root || isRoot(f)) { if (sc.rootEl?.vChildren) { sc.rootEl.vChildren.setChildren(v.getSortedFolderItems(this.app.vault.getRoot())); sc.invalidate(sc.rootEl, true); } continue; }
      const item = v.fileItems?.[f.path];
      if (typeof item?.sort === 'function') { item.sort(); sc.invalidate(item, true); }
    }
    if (v.tree?.filter) v.tree.applySearchFilter?.();
    sc.compute();
    const row = anchor && el.querySelector(`.tree-item-self[data-path="${cssEsc(anchor.path)}"]`);
    if (row) el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.offset;
  }

  decorate(v) {
    const t = getT(), s = this.viewSection(v), list = v.navFileContainerEl, el = list?.parentElement;
    if (!el) return;
    ensureKitStyles(el, 'explorer');
    const slot = (cls, on) => { let n = el.querySelector(`:scope > .${cls}`); if (!on) { n?.remove(); return null; } if (!n && (n = createDetachedDiv({ cls }, el))) el.insertBefore(n, list); return n; };
    const hadLbl = Boolean(el.querySelector(':scope > .split-explorer-label')), lbl = slot('split-explorer-label', Boolean(s && this.settings.labels && !this.isPanes()));
    if (lbl) {
      if (!hadLbl) this.dropTarget(lbl, (is, over) => { const sec = lbl.dataset.section; if (!sec) return null; if (!over) { this.endDrag(); this.moveItems(is, sec); } return getT().moveTo[sec]; });
      if (lbl.dataset.section !== s || lbl.dataset.text !== t.section[s]) {
        lbl.dataset.section = s; lbl.dataset.text = t.section[s]; lbl.empty();
        setIcon(lbl.createSpan({ cls: 'split-explorer-label-icon' }), ICONS[s]);
        lbl.createSpan({ cls: 'split-explorer-label-text', text: t.section[s] });
      }
    }
    const hint = slot('split-explorer-empty', s === AGENT);
    if (hint) { const txt = (this.isPanes() ? t.emptySwitch : t.empty)(this.settings.property); if (hint._orbitText !== txt) { hint._orbitText = txt; hint.setText?.(txt); } }
    else if (s !== AGENT) el.removeClass('split-explorer-is-empty');
    if (s && this.isPanes()) this.paintRow(v); else this.removeRow(v);
    if (s && !this.isPanes()) this.paintModeButtons(v); else this.removeModeButtons(v);
    this.suite?.syncSpecialList?.(v);
    if (s && (this.agentViews.has(v) || this.middleViews.has(v))) observeIconicView(this.app, v, this.iconicWatches, (tv) => paintIconicView(tv, this.iconic(), false));
    this.watchDrops(v); this.watchEvents(v);
    if (!s) return;
    const st = this.viewHookState(v);
    if (v.containerEl && st.header !== v.containerEl) {
      st.header = v.containerEl;
      this.listenOn(v, v.containerEl, 'click', (e) => { if (e.target instanceof Element && e.target.closest('.nav-header .nav-action-button')) { this.headerClick = v; scheduleTimeout(() => { if (this.headerClick === v) this.headerClick = null; }, 0); } }, true);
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
    this.removeRow(v); this.removeModeButtons(v);
    const el = v.navFileContainerEl?.parentElement;
    if (!el) return;
    el._orbitEmpty = undefined; el._orbitPane = false;
    el.querySelector(':scope > .split-explorer-label')?.remove();
    el.querySelector(':scope > .split-explorer-empty')?.remove();
    el.removeClass('split-explorer-is-empty', 'split-explorer-drop-target');
  }

  patchExplorer(proto) {
    if (this.patched || !proto) return;
    this.patched = true;
    if (!patchExplorerPrototype(this, proto)) { new Notice(getT().unsupported); return; }
    this.earlyViews = new WeakSet(this.explorerViews());
  }

  paintRow(v) {
    const t = getT(), box = this.containerOf(v);
    if (!box) return;
    const pane = this.paneOf(v);
    if (!box._orbitPane) { box._orbitPane = true; box.addClass('split-explorer-pane'); }
    let row = this.rows.get(v);
    if (!row || row.parentElement !== box) {
      this.unwatchRowResize(v); row?.remove();
      row = createDetachedDiv({ cls: 'split-explorer-row' }, box);
      if (!row) return;
      const hdr = v.headerDom?.navHeaderEl;
      box.insertBefore(row, hdr?.parentElement === box ? hdr : box.firstChild);
      this.rows.set(v, row);
    }
    const folders = this.paneFolders(pane), foldable = this.isPanes();
    let key = `${pane}\0${foldable ? 1 : 0}\0${t.sectionName[pane]}\0${t.actionNew}\0${t.switcherPrev}\0${t.switcherNext}`;
    for (const { folder, icon } of folders) key += `\0${folder.path}=${icon}`;
    if (row.dataset.key !== key) {
      this.unwatchRowResize(v); row.dataset.key = key; row.empty();
      let markEl = null, left = null, prevBtn = null, nextBtn = null;
      const wrap = row.createDiv({ cls: 'split-explorer-switcher-wrap' }), showNav = pane !== AGENT && folders.length > 0, switches = [], modeButtons = [];
      const onKey = (fn) => (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(e); } };
      const wire = (el, ic, fn) => { setIcon(el, ic); el.addEventListener('click', fn); el.addEventListener('keydown', onKey(fn)); };
      if (foldable) {
        markEl = wrap.createDiv({ cls: 'clickable-icon split-explorer-pane-mark', attr: { role: 'button', tabindex: '0', 'data-action': 'fold-section', 'data-section': pane } });
        wire(markEl, ICONS[pane === AGENT ? AGENT : HUMAN], () => this.setSectionFolded(pane, !this.sections.isFolded(pane)));
        const sec = require('./sections');
        (this.markScopes ||= new Map()).set(v, sec.markKeyScope(this.app, markEl));
        sec.followLayers(markEl.ownerDocument, [markEl]);
        this.sections.watchLayers();
      }
      const step = (dx) => { if (!left) return; if (typeof left.scrollBy === 'function') left.scrollBy({ left: dx, behavior: 'smooth' }); else left.scrollLeft = clampScroll(left, dx); this.syncSwitcherOverflow(v); };
      if (showNav) {
        prevBtn = wrap.createDiv({ cls: 'clickable-icon split-explorer-switcher-nav is-prev is-hidden', attr: { role: 'button', tabindex: '0', 'aria-label': t.switcherPrev, 'aria-hidden': 'true' } });
        prevBtn._orbitHidden = true; wire(prevBtn, 'chevron-left', () => step(-84));
      }
      left = wrap.createDiv({ cls: 'split-explorer-switcher', attr: { role: 'toolbar' } });
      left.addEventListener('scroll', () => this.syncSwitcherOverflow(v));
      left.addEventListener('wheel', (e) => {
        if (left.scrollWidth <= left.clientWidth + 1 || !e.deltaY || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
        e.preventDefault(); left.scrollLeft = clampScroll(left, e.deltaY); this.syncSwitcherOverflow(v);
      }, { passive: false });
      for (const { folder, icon } of folders) {
        const p = folder.path, el = left.createDiv({ cls: 'clickable-icon split-explorer-switch', attr: { role: 'button', tabindex: '0', 'aria-label': folder.name } });
        el.dataset.scope = p; el.dataset.name = folder.name;
        wire(el, icon, () => this.setScope(v, p, { toggle: true }));
        if (!el.querySelector('svg')) setIcon(el, 'folder');
        setTooltip?.(el, folder.name, { placement: 'bottom' });
        el.addEventListener('contextmenu', (e) => this.folderMenu(v, this.vaultItem(p) ?? folder, e));
        this.dropTarget(el, (items, over) => this.dropOnFolderIcon(items, p, over));
        switches.push(el);
      }
      if (showNav) {
        nextBtn = wrap.createDiv({ cls: 'clickable-icon split-explorer-switcher-nav is-next is-hidden', attr: { role: 'button', tabindex: '0', 'aria-label': t.switcherNext, 'aria-hidden': 'true' } });
        nextBtn._orbitHidden = true; wire(nextBtn, 'chevron-right', () => step(84));
      }
      const right = row.createDiv({ cls: 'split-explorer-actions' });
      const action = (icon, label, cb, cls = '') => {
        const el = right.createDiv({ cls: `clickable-icon split-explorer-action ${cls}`.trim(), attr: { role: 'button', tabindex: '0', 'aria-label': label } });
        wire(el, icon, (e) => cb(e, el)); setTooltip?.(el, label, { placement: 'bottom' });
        return el;
      };
      const create = action('square-pen', t.actionNew, (e) => this.createItem(v, 'file', e));
      create.dataset.action = 'new';
      create.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); this.newMenu(v, e); });
      if (pane !== AGENT) {
        this.suite?.paintRowActions?.(v, right, (ic, lb, cb, cls = '') => { const el = action(ic, lb, cb, cls); if (el && String(cls).split(/\s+/).includes('split-explorer-mode-button')) modeButtons.push(el); return el; });
        for (const k of KINDS) {
          const el = action(KIND_ICONS[k], t.modeButton[k], () => this.setMode(v, k, !this.modeOf(v)[k]), 'split-explorer-mode-button');
          el.dataset.kind = k; if (!el.querySelector('svg')) setIcon(el, k === 'audit' ? 'file-search' : 'history');
          modeButtons.push(el);
        }
      }
      row._refs = { wrap, left, prevBtn, nextBtn, mark: markEl, switches, modeButtons };
    }
    const refs = row._refs, leftEl = refs?.left ?? row.querySelector?.('.split-explorer-switcher');
    if (typeof ResizeObserver === 'function' && leftEl && !this.rowObservers?.has(v)) {
      const obs = new ResizeObserver(() => this.syncSwitcherOverflow(v));
      obs.observe(row); obs.observe(leftEl); (this.rowObservers ??= new Map()).set(v, obs);
    }
    const mark = refs ? refs.mark : row.querySelector('.split-explorer-pane-mark');
    if (mark) {
      const fd = this.sections.isFolded(pane);
      if (mark._orbitFolded !== fd) { mark._orbitFolded = fd; mark.toggleClass('is-active', fd); mark.setAttribute('aria-expanded', String(!fd)); }
      setDomTip(mark, t.sectionFold[fd ? 'unfold' : 'fold'](t.sectionName[pane]), setTooltip, 'bottom');
    }
    const cur = this.scopeFolder(v)?.path ?? '', prev = row.dataset.activeScope;
    if (prev !== cur) row.dataset.activeScope = cur;
    let activeEl = null;
    for (const el of refs?.switches ?? row.querySelectorAll('.split-explorer-switch')) {
      const a = Boolean(cur) && el.dataset.scope === cur;
      if (a) activeEl = el;
      setDomFlag(el, '_orbitActive', 'is-active', a, 'aria-pressed');
    }
    if (activeEl && prev !== cur) activeEl.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    const sp = this.isSpecialListOpen(v), ms = this.modeOf(v);
    for (const el of refs?.modeButtons ?? row.querySelectorAll('.split-explorer-mode-button')) {
      setDomFlag(el, '_orbitActive', 'is-active', Boolean(ms[el.dataset.kind]), 'aria-pressed');
      setDomFlag(el, '_orbitOff', 'is-disabled', sp && el.dataset.kind !== 'review', 'aria-disabled');
    }
    this.suite?.updateRowActions?.(v, row);
    this.measureSwitcherSoon(v);
  }

  noticeUndo(msg, entry) {
    if (!entry || typeof document === 'undefined') { new Notice(msg, 5e3); return; }
    const frag = document.createDocumentFragment(), btn = document.createElement('button');
    btn.className = 'split-explorer-notice-undo'; btn.textContent = getT().undo;
    frag.append(document.createTextNode(msg), btn);
    const n = new Notice(frag, 8e3);
    btn.addEventListener('click', (e) => { e.stopPropagation(); n.hide?.(); this.undo(entry); });
  }

  hidesExtension(file) {
    if (!(file instanceof TFile)) return false;
    const ls = this.settings?.hiddenExtensions;
    if (ls?.length) {
      if (this._hiddenExtList !== ls || !this._hiddenExtSet) { this._hiddenExtList = ls; this._hiddenExtSet = new Set(ls.map((e) => String(e).toLowerCase())); }
      const ext = file.extension;
      if (this._hiddenExtSet.has(ext) || (typeof ext === 'string' && this._hiddenExtSet.has(ext.toLowerCase()))) return true;
    }
    return this.isHistoryPath(file.path);
  }

  markKind(item, s) {
    const el = item?.el;
    if (!el?.toggleClass) return;
    const f = item.file, gen = this.classifier.generation;
    if (el._orbitKindGen === gen && el._orbitKindSection === s && el._orbitKindFile === f) return;
    el._orbitKindGen = gen; el._orbitKindSection = s; el._orbitKindFile = f;
    let next = '';
    if (s && f) {
      if (describeFast(f).folder) { const m = this.classifier.masksOf(f), b = BIT[s]; if (!(m.none & b)) next = (m.record & b) ? 'record' : (m.audit & b) ? 'audit' : ''; }
      else if (this.classifier.sectionOf(f) === s) next = this.classifier.kindOf(f) ?? '';
    }
    if (el._orbitKind === next) return;
    el._orbitKind = next;
    el.toggleClass('split-explorer-record', next === 'record'); el.toggleClass('split-explorer-audit', next === 'audit');
  }

  newestFirst(items) { return newestFirst(items, (i) => i?.file instanceof TFolder, (i) => (i?.file instanceof TFile ? i.file.basename : i?.file?.name)); }

  onVaultChange(file, name) {
    if (name === 'delete') { this.suite?.onFileDeleted?.(file); for (const p of Object.keys(this.targets)) if (inside(this.targets[p], file.path)) delete this.targets[p]; }
    if (!this.unseen(file, name)) this.classifier.forget(file, [this.parentFolder(file.path)]);
  }

  unseen(file, name, oldPath = null) {
    if (!(file instanceof TFile) || this.classifier.isDisplayable(file)) return false;
    const cnt = (p) => this.parentFolder(p)?.children?.length ?? 0;
    return name === 'create' ? cnt(file.path) > 1 : name === 'delete' ? cnt(file.path) > 0 : name !== 'rename' || (cnt(file.path) > 1 && (typeof oldPath !== 'string' || cnt(oldPath) > 0));
  }

  parentFolder(p) { const par = parentOf(p), f = par ? this.vaultItem(par) : this.app.vault.getRoot?.(); return f instanceof TFolder ? f : null; }

  onMetadataChanged(file) {
    if (!isNote(file)) return;
    this.suite?.onNoteMetadata?.(file);
    const c = this.classifier, k = c.properties.has(file), b = c.properties.get(file), a = c.propertySection(file), pd = c.pending.get(file);
    if (pd && pd.expect === a) this.clearPending(file);
    const tk = c.tagKinds.has(file), tb = c.tagKinds.get(file), ta = c.tagKindOf(file);
    if ((k ? b !== a : a !== null) || (tk ? tb !== ta : ta !== null)) { c.forget(file, [file.parent]); this.relistSoon([file]); }
  }

  onRename(file, oldPath) {
    if (typeof oldPath !== 'string') return;
    const lo = oldPath.toLowerCase(), dir = file instanceof TFolder;
    const carried = (this.carried ?? []).some(({ from, to }) => lo.startsWith(`${from.toLowerCase()}/`) && `${to}${oldPath.slice(from.length)}` === file.path);
    if (dir) { (this.carried ??= []).push({ from: oldPath, to: file.path }); if (!this.carryTimer) this.carryTimer = scheduleTimeout(() => { this.carryTimer = null; this.carried = []; }, 0); }
    this.suite?.onFileRenamed?.(file);
    for (const pane of Object.keys(this.targets ?? {})) { const p = this.targets[pane]; if (p && inside(p, oldPath)) this.targets[pane] = file.path + p.slice(oldPath.length); }
    const forget = () => { if (!this.unseen(file, 'rename', oldPath)) this.classifier.forget(file, [file.parent, this.parentFolder(oldPath)]); };
    if (carried) { forget(); return; }
    const sameCase = lo === file.path.toLowerCase();
    if (dir && this.reveals) this.renameReveals(oldPath, file.path);
    if (dir && this.scopes && oldPath && !oldPath.includes('/')) {
      let ch = false;
      for (const pane of Object.keys(this.scopes)) if (this.scopes[pane] === oldPath) { this.scopes[pane] = !sameCase && file.path.includes('/') ? '' : file.path; ch = true; }
      if (ch) this.saveScopes();
    }
    if (sameCase) { forget(); return; }
    const own = [...(this.ownMoves ?? [])].some(({ from, to }) => inside(oldPath, from) && renamedPath(oldPath, from, to) === file.path), now = Date.now();
    this.pulls = this.pulls.filter((p) => (p.landedAt ? now - p.landedAt <= PULL_ECHO_DRAIN_MS : now - p.startedAt <= PULL_IN_FLIGHT_MAX_MS));
    const echo = this.pulls.some((p) => pullAppliesRename(p, oldPath, file.path)), locked = !this.mayWriteRules() || echo;
    const next = own || locked ? null : renameInRules(this.settings.rules, oldPath, file.path), hidden = own || echo ? null : renameInRules(this.settings.hidden, oldPath, file.path);
    if (next) this.settings.rules = next;
    if (hidden) { this.settings.hidden = hidden; this.syncHidden(); }
    if (own) { if (hidden) this.persistSettings(); forget(); return; }
    if (next || hidden) this.persistSettings();
    const text = locked || this.vaultText === null ? null : renameInRuleText(this.vaultText, oldPath, file.path);
    if (text !== null) this.writeVaultRules(text, this.vaultText, { allowMerge: true });
    if (next) this.classifier.setRules(this.allRules());
    forget();
    if (!echo) {
      this.record({ type: 'rename', from: oldPath, to: file.path }, {
        onlyIf: () => this.historyExists && !(Array.isArray(this.historyCache) && shouldSuppressPulledRename(this.historyCache.filter((e) => e?.device !== this.deviceId), oldPath, file.path))
          && (Boolean(next) || text !== null || (this.historyNames ? namesPath(this.historyNames, oldPath) : dir || isNote(file))),
      });
    }
  }

  _showRule(p, name = p.split('/').pop()) { return ruleSection(this.showRules ?? [], { path: p, name, folder: true }); }
  showsHidden(p) { return this.hiddenActive !== false && this.hiddenVisibility(p).shown; }
  hiddenVisibility(p) { return hiddenVisibility(p, this.showRules ?? [], this.app.vault.configDir, this.settings.showHidden); }

  hiddenDefaultSection(p) {
    if (!this.settings.showHidden) return null;
    const s = String(p), sl = s.lastIndexOf('/');
    if (s.charCodeAt(sl + 1) !== 46 || (sl > 0 && isHiddenPath(s.slice(0, sl)))) return null;
    return this._showRule(s, sl < 0 ? s : s.slice(sl + 1)) === AGENT ? null : this.settings.hiddenSection;
  }

  listedHidden(p) {
    if (!this.settings.showHidden) return null;
    const ps = String(p).split('/'), i = ps.findIndex((n) => n[0] === '.');
    if (i < 0) return null;
    const o = ps.slice(0, i + 1).join('/');
    return this._showRule(o, ps[i]) === AGENT ? o : null;
  }

  syncHidden({ invalidate = true } = {}) {
    this.showRules = parseShowList(this.settings.hidden);
    if (invalidate) this.classifier?.invalidate();
    if (!this.hiddenSupported) return this.hiddenSync;
    this.watchWindow();
    return (this.hiddenSync = this.hiddenSync.then(() => reconcileHiddenOnAdapter(this, this.reconcileDeletion)).catch((e) => console.error('Orbit Split View: could not update hidden folders', e)));
  }

  async hiddenRootFolders() { try { return (await this.app.vault.adapter.list('/')).folders.map((p) => p.split('/').pop()).filter((n) => n[0] === '.').sort((a, b) => a.localeCompare(b)); } catch { return []; } }

  async setHiddenFolder(p, choice) {
    if (!(await this.updateSettings({ hidden: linesForShow(this.settings.hidden, p, choice === 'default' ? null : choice !== 'hidden') })) || choice === 'hidden') return;
    await this.hiddenSync;
    const f = this.vaultItem(p);
    if (!f) return;
    if (choice !== 'default') { if (this.classifier.sectionOf(f) !== choice) await this.moveItems([f], choice); return; }
    const named = (l) => isLiteralLineFor(l, p);
    if (splitText(this.vaultText).some(named) || this.settings.rules.some(named)) {
      await this.moveItems([f], ruleSection(parseRules(sourcedLines(this.vaultText, this.settings.rules).filter((l) => !named(l.text))), describe(f)) ?? this.classifier.fallbackSection(f));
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
      const ok = i instanceof TFolder || this.classifier.isDisplayable(i);
      if (ok && isHiddenPath(i.path)) c.hidden++;
      if (ok && i instanceof TFile) c[this.classifier.sectionOf(i)]++;
    }
    return c;
  }

  vaultItem(p) { const i = this.app.vault.getAbstractFileByPath(p); return i instanceof TFile || i instanceof TFolder ? i : null; }
  sectionOfPath(p) { const i = this.vaultItem(p); return i ? this.classifier.sectionOf(i) : ruleSection(this.classifier.rules, { path: p, name: p.split('/').pop(), folder: true }) ?? this.hiddenDefaultSection(p) ?? HUMAN; }

  applyLanguage() {
    const bef = getT();
    setLanguage(this.suite?.suiteLanguage?.() ?? (this.settings.language === 'auto' ? moment?.locale() : this.settings.language));
    const ch = getT() !== bef;
    if (ch) for (const { command, prefix, name } of this.localizedCommands) command.name = `${prefix}${name()}`;
    return ch;
  }

  applySettingsReset() { this.showRules = parseShowList(this.settings.hidden); this.classifier.properties = new WeakMap(); this.classifier.setRules(this.allRules()); }

  async onExternalSettingsChange() {
    await this.settingsWrite;
    let data; try { data = await this.loadData(); } catch (e) { console.error('Orbit Split View: could not read the settings', e); return; }
    const next = this.sanitize(data), fin = async () => {
      if (!this.setUpAwaitsTeamSettings) return;
      this.setUpAwaitsTeamSettings = false;
      if (this.firstRun || this.unloading) return;
      await this.ensuring;
      if (!this.unloading && this.isPanes() && !this.splitOff && this.app.workspace.getLeavesOfType(AGENT_VIEW).length) await this.ensurePanes();
    };
    if (sameValue(next, this.settings) && sameValue(next, this.savedSettings)) return fin();
    const bef = this.settings;
    this.settings = next; this.savedSettings = this.sanitize(next);
    this.applySettingsReset(); this.applyLanguage();
    if (bef.layout !== next.layout || bef.switcher !== next.switcher) this.updateSplit(true); else this.refresh();
    if (!sameLines(bef.hidden, next.hidden) || bef.showHidden !== next.showHidden) this.syncHidden({ invalidate: false });
    this.publishChange(); this.redrawSettings();
    await fin();
  }

  redrawSettings() { if (this.settingTab?.containerEl?.isShown?.()) this.settingTab.display(); }
  watchWindow() { if (typeof window !== 'undefined' && window.activeWindow && window.activeWindow !== window) this.gitTimerAway = true; }
  settleGit() { if (this.gitTimerAway) { this.gitTimerAway = false; this.nudgeGit(); } }
  iconic() { this.iconicState ??= { manager: null, unwrap: null }; return attachIconicPlugin(this.app, this.iconicState, (info, unl) => { for (const [v, { repaint }] of this.iconicWatches) { if (unl) paintIconicView(v, info, true); else repaint(); } }); }
}

for (const [m, d] of [
  ['protects', false], ['moveRefusal', null], ['mayChange', null], ['refusalOf', null], ['mayWriteRules', true],
  ['protectedText', ''], ['refusalText', ''], ['noticeRefusal', undefined], ['allowRootTarget', true], ['topText', ''],
  ['isSpecialListOpen', false], ['closeSpecialList', undefined], ['historyActorField', null],
  ['historyPlace', 'log/explorer'], ['isHistoryPath', false], ['report', undefined], ['markMoved', undefined],
]) SplitExplorerCorePlugin.prototype[m] = function (...a) { return this.suite?.[m]?.(...a) ?? d; };

bindLazy(SplitExplorerCorePlugin.prototype, () => require('./pane-layout'),
  'setUnified applyUnified topTabGroup showAgent setSplitOff applyLayout ensurePanes showAgentSection hideAgentSection placeAgentSection updateSplit pruneViews setAgentFolded setSectionFolded canFoldSection applySections removeRow');
bindLazy(SplitExplorerCorePlugin.prototype, () => require('./switcher')(obsidian),
  'saveScopes paneFolders paneTops computePaneFolders paneOfPath scopeFolder targetFolder setTarget mayList activePane choosePaneFolder createRefusal allowedParent claimCreated modeOf modePane listed setScope scopeTo measureSwitcherSoon cancelSwitcherMeasure unwatchRowResize syncSwitcherOverflow paintModeButtons removeModeButtons setMode revealIn uncover renameReveals kindCounts createItem newMenu moreMenu folderMenu addMenuItems pickFolder');
bindLazy(SplitExplorerCorePlugin.prototype, () => require('./dnd-moves')(obsidian),
  'dropTarget watchDrops endDrag dropOnFolderIcon moveToFolder archivePath kindAt archiveItems dropItems moveItems exclusive writeProperty currentProperty setPending clearPending assignCreated markItems writeKindTag applyOps relinkMoves');
bindLazy(SplitExplorerCorePlugin.prototype, () => require('./history-ops')(obsidian),
  'loadVaultRules writeVaultRules resolveConflict shareDeviceRules saveRuleChanges persistSettings updateSettings publishChange saveSwitcherEdit saveHiddenEdit saveRulesEdit beginChange endChange captureState currentState record onHistoryRaw appendHistory historyFiles hasHistory loadHistory forgetHistory tidyHistory pruneHistory undo undoLast restore applyPlan promptSnapshot saveSnapshot renderEntries nudgeGit gitState hasUnionLine addUnionLine');

module.exports = { OWN_HISTORY_WRITE_MS, PULL_ECHO_DRAIN_MS, PULL_IN_FLIGHT_MAX_MS, SLOW_TASK_REPORT_MS, SplitExplorerCorePlugin };
