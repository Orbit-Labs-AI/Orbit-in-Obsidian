'use strict';

const { Plugin, debounce, loadMermaid, moment, setIcon } = require('obsidian');

const {
  FONT_SIZE, FRAME_PAD, REDRAW_SHIFT, MIN_CHART, RECENT_MS, SOURCE_LIMIT, CHECK_ID,
  WIDTH_DRIVEN, LIVE, IDENTITY_PLUGIN, SYNC_PLUGIN, PICTURES, PICTURE_FLOOR, SOFT_FLOOR,
  NO_GROW, TABLEAU, PELE_CONFIG, BODY_CLASSES, THEME_DELAY, RESIZE_SETTLE, LAZY_MARGIN,
  CACHE_CHARS, CACHE_ITEM, ID_TOKEN, SLOW_MS, diagnose,
} = require('./constants');
const { DEFAULTS, sanitizeSettings } = require('./settings');
const { STRINGS } = require('./strings');
const { mix } = require('./color');
const { readTheme, buildPalette } = require('./palette');
const { mermaidConfig, obsidianConfig } = require('./mermaid-config');
const { withSize, turnDown, keepTurn } = require('./width');
const { drawHeatmap, parseHeatmap, heatmapDefinition } = require('./heatmap');
const {
  peleOf, installPeleWrapper, uninstallPeleWrapper, withDefaults,
} = require('./pele');
const { isolateIds } = require('./ids');
const { FullView } = require('./full-view');
const { FOLDER_MAP, MAP_DELAY, SPLIT_PLUGIN, folderByName, parseFolderMap, folderMapText, FolderMap } = require('./folder-map');
const { crop, innerWidth, onScreen, linkLabels } = require('./dom-helpers');
const { runCheck, checkPele } = require('./check');
const { DiagramsSettingTab } = require('./settings-tab');

const SCOPED_CONTAINER_SELECTOR = '.markdown-preview-view, .cm-editor, .hover-popover, .canvas-wrapper, .modal-container';

class DiagramsPlugin extends Plugin {
  async onload() {
    this.settings = sanitizeSettings(await this.loadData());
    this.sources = new Map();
    this.widths = new Map();
    this.targets = new Map();
    this.watchers = new Map();
    this.waiters = new Map();
    this.waiting = new Set();
    this.resizers = new Map();
    this.spaces = new Set();
    this.handles = new WeakMap();
    this.heatmaps = new Set();
    this.mountCache = new WeakMap();
    this.styleVersion = 0;
    this.deferred = new Map();
    this.lazyObservers = new Map();
    this.palettes = new WeakMap();
    this.themeEpoch = 0;
    this.renderCache = new Map();
    this.renderCacheChars = 0;
    this.checkRunId = 0;
    this.checkQueue = Promise.resolve();
    this.api = { check: (pathOrText) => this.check(pathOrText) };
    this.unturnable = new Set();
    this.queued = new Set();
    this.mermaid = await loadMermaid();
    if (this.unloaded) return;
    globalThis[LIVE] = this;
    this.pele = peleOf(this.mermaid);
    if (this.pele) {
      this.wrapPele();
    } else {
      this.patchRender();
      this.mermaid.registerExternalDiagrams([heatmapDefinition()]);
    }
    this.applySettings({ redraw: false });
    this.setUpFolderMaps();

    this.watch(document);
    this.registerEvent(this.app.workspace.on('window-open', (win, windowObj) => {
      const doc = win?.doc || windowObj?.document;
      if (doc) this.watch(doc);
    }));
    this.registerEvent(this.app.workspace.on('window-close', (win, windowObj) => {
      const doc = win?.doc || windowObj?.document;
      const targetWin = win?.win || windowObj;
      if (doc) this.unwatch(doc, targetWin);
    }));
    if (!this.pele) {
      const syncAll = () => this.syncWatchers();
      this.registerEvent(this.app.workspace.on('layout-change', syncAll));
      this.registerEvent(this.app.workspace.on('active-leaf-change', syncAll));
    }
    const themeChanged = debounce(() => requestAnimationFrame(() => this.refreshTheme()), THEME_DELAY, true);
    this.register(() => themeChanged.cancel?.());
    this.registerEvent(this.app.workspace.on('css-change', () => { this.themeEpoch++; themeChanged(); }));
    if (!this.pele) {
      this.innerHeight = window.innerHeight;
      this.registerDomEvent(window, 'resize', () => {
        if (window.innerHeight === this.innerHeight) return;
        this.innerHeight = window.innerHeight;
        this.queueAll();
      });
    }
    this.addCommand({ id: 'redraw', name: this.t().redraw, callback: () => this.redrawAll(true) });
    this.addSettingTab(this.settingTab = new DiagramsSettingTab(this.app, this));
    for (const name of ['orbit-identity:preferences', 'orbit-language:changed', 'orbit-identity:loaded', 'orbit-identity:changed', 'orbit-sync:team-settings']) {
      this.registerEvent(this.app.workspace.on(name, () => this.suiteChanged()));
    }
    this.app.workspace.onLayoutReady(() => {
      if (this.unloaded) return;
      this.purge({ unknownOnly: true });
      if (this.pele) {
        this.app.workspace.trigger('post-processor-change');
      } else {
        this.syncWatchers();
        this.registerMarkdownPostProcessor((el) => {
          if (this.unloaded) return;
          if (el.classList?.contains('mermaid')) this.queue(el);
          for (const div of el.getElementsByClassName?.('mermaid') || []) this.queue(div);
        });
      }
    });
  }

  onunload() {
    this.unloaded = true;
    if (globalThis[LIVE] === this) delete globalThis[LIVE];
    if (this.frame) this.cancelFrame();
    if (this.pele) {
      uninstallPeleWrapper(this);
    } else {
      if (this.mermaid && this.mermaid.render === this.wrappedRender) this.mermaid.render = this.originalRender;
      this.mermaid?.initialize(obsidianConfig());
    }
    for (const observer of this.resizers?.values() || []) observer.disconnect();
    for (const observer of this.lazyObservers?.values() || []) observer.disconnect();
    this.deferred?.clear();
    this.renderCache?.clear();
    this.checkCache?.clear();
    for (const observer of this.waiters?.values() || []) observer.disconnect();
    this.waiting?.clear();
    for (const state of this.watchers?.values() || []) this.disconnectWatcherState(state);
    this.watchers?.clear();
    for (const doc of this.documents()) for (const cls of BODY_CLASSES) doc.body.removeClass(cls);
    if (!this.mermaid) return;
    this.purge();
    this.app.workspace.trigger('post-processor-change');
  }

  disconnectWatcherState(state) {
    if (!state) return;
    state.rootObserver?.disconnect();
    for (const observer of state.containers?.values() || []) observer.disconnect();
    state.containers?.clear();
  }

  setUpFolderMaps() {
    this.folderMaps = new Set();
    this.registerMarkdownCodeBlockProcessor(FOLDER_MAP, (source, el, ctx) => ctx.addChild(new FolderMap(this, el, source, ctx.sourcePath)));
    const redraw = debounce(() => { for (const map of [...this.folderMaps]) map.changed(); }, MAP_DELAY, true);
    this.register(() => redraw.cancel?.());
    const folderEvent = (file) => { if (Array.isArray(file?.children)) redraw(); };
    this.app.workspace.onLayoutReady(() => {
      if (this.unloaded) return;
      if (this.folderMaps.size) redraw();
      this.registerEvent(this.app.vault.on('create', folderEvent));
      this.registerEvent(this.app.vault.on('delete', folderEvent));
      this.registerEvent(this.app.vault.on('rename', folderEvent));
    });
    this.registerEvent(this.app.workspace.on('orbit-split-view:changed', redraw));
  }

  folderMapText(source) {
    const vault = this.app.vault, words = this.t();
    let split = null;
    try { split = this.app.plugins?.plugins?.[SPLIT_PLUGIN]?.api ?? null; } catch { split = null; }
    return folderMapText({ root: vault.getRoot(), name: vault.getName(), get: (path) => vault.getAbstractFileByPath(path) ?? folderByName(vault.getRoot(), path) },
      parseFolderMap(source), split, { upper: words.mapUpper, middle: words.mapMiddle, agent: words.mapAgent });
  }

  refreshFolderMaps() {
    for (const map of [...(this.folderMaps || [])]) map.changed();
  }

  t() {
    const own = this.settings.language === 'auto' ? (moment.locale().startsWith('zh') ? 'zh' : 'en') : this.settings.language;
    return STRINGS[this.identityLanguage() ?? own] || STRINGS.en;
  }

  identityLanguage() {
    let language;
    try { language = this.app.plugins?.plugins?.[IDENTITY_PLUGIN]?.api?.preferences?.()?.language; } catch { return null; }
    return typeof language === 'string' && language ? (/^zh/i.test(language) ? 'zh' : 'en') : null;
  }

  teamSettings() {
    let info;
    try { info = this.app.plugins?.plugins?.[SYNC_PLUGIN]?.api?.teamSettings?.(this.manifest.id); } catch { return null; }
    if (!info || typeof info !== 'object' || !info.managed) return null;
    const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
    const local = list(info.local), keys = info.policy === 'keys' ? list(info.keys) : null;
    const shared = Object.keys(DEFAULTS).filter((key) => (!keys || keys.includes(key)) && !local.includes(key));
    return shared.length ? { shared, editable: info.editable !== false, maintainers: list(info.maintainers) } : null;
  }

  suiteChanged() {
    if (this.unloaded) return;
    this.relabel();
    this.refreshFolderMaps();
    this.redrawSettings();
  }

  relabel() {
    const label = this.t().fullView;
    for (const doc of this.documents()) {
      for (const button of doc.body.querySelectorAll('.orbit-diagrams-tools button')) button.setAttribute('aria-label', label);
    }
  }

  redrawSettings() {
    if (this.settingTab?.containerEl?.isConnected) this.settingTab.display();
  }

  async saveSettings(before) {
    await this.saveData(this.settings);
    this.settingsChanged(before);
  }

  settingsChanged(before) {
    const drawn = !before || before.theme !== this.settings.theme || (!this.pele && before.fit !== this.settings.fit);
    this.applySettings({ redraw: drawn });
    if (!drawn) this.queueAll();
    if (before?.language !== this.settings.language) {
      this.relabel();
      this.refreshFolderMaps();
    }
  }

  async onExternalSettingsChange() {
    if (this.unloaded || !this.mermaid) return;
    let data;
    try { data = await this.loadData(); } catch (error) { console.error('[Diagrams] could not read the settings', error); return; }
    const next = sanitizeSettings(data);
    if (JSON.stringify(next) === JSON.stringify(this.settings)) return;
    const before = this.settings;
    this.settings = next;
    this.settingsChanged(before);
    this.redrawSettings();
  }

  applySettings({ redraw }) {
    const s = this.settings;
    for (const doc of this.documents()) this.markBody(doc);
    if (this.pele) {
      this.styleVersion++;
      if (redraw) this.redrawAll(true);
      return;
    }
    this.palette = this.paletteFor(document).palette;
    const signature = this.signatureOf(this.palette);
    if (signature !== this.signature) {
      this.signature = signature;
      this.renderCache.clear();
      this.renderCacheChars = 0;
      this.mermaid.initialize(s.theme ? mermaidConfig(this.palette) : obsidianConfig());
    }
    if (redraw) this.redrawAll(true);
  }

  markBody(doc) {
    const s = this.settings;
    const body = doc.body;
    body.toggleClass('orbit-diagrams', true);
    body.toggleClass('orbit-diagrams-theme', s.theme);
    body.toggleClass('orbit-diagrams-fit', s.fit && !this.pele);
    body.toggleClass('orbit-diagrams-pele', Boolean(this.pele));
    body.toggleClass('orbit-diagrams-full', s.fullView);
  }

  wrapPele() {
    installPeleWrapper(this, this.pele);
  }

  withTools(element, options = {}) {
    const plugin = this;
    return {
      ...options,
      onRender(result) {
        try { plugin.decorate(element); } catch (error) { diagnose(plugin, 'warn', 'diagrams.tools-error', undefined, { name: error?.name }); }
        options.onRender?.(result);
      },
    };
  }

  mountOptions(options = {}) {
    const kept = this.mountCache.get(options);
    if (kept && kept.version === this.styleVersion) return kept.value;
    const value = this.settings.theme
      ? { ...options, fontSize: options.fontSize ?? FONT_SIZE, config: withDefaults(PELE_CONFIG, options.config) }
      : options;
    this.mountCache.set(options, { version: this.styleVersion, value });
    return value;
  }

  deferrable(element) {
    if (!element?.isConnected) return false;
    const win = element.ownerDocument?.defaultView;
    if (!win?.IntersectionObserver) return false;
    if (!element.closest('.workspace-leaf-content .markdown-preview-view, .workspace-leaf-content .cm-editor')) return false;
    return !element.closest('.hover-popover, .canvas-node, .print, .orbit-folder-map-body.is-pending, .orbit-diagrams-temp');
  }

  defer(handle) {
    const element = handle.element;
    if (!element.isConnected) return;
    const win = element.ownerDocument.defaultView || window;
    let observer = this.lazyObservers.get(win);
    if (!observer) {
      observer = new win.IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const waiting = this.deferred.get(entry.target);
          if (waiting) waiting.start();
          else observer.unobserve(entry.target);
        }
      }, { rootMargin: LAZY_MARGIN });
      this.lazyObservers.set(win, observer);
    }
    for (const [el, other] of this.deferred) if (!el.isConnected) this.undefer(other);
    this.deferred.set(element, handle);
    observer.observe(element);
  }

  undefer(handle) {
    const element = handle.element;
    if (this.deferred.get(element) !== handle) return;
    this.deferred.delete(element);
    this.lazyObservers.get(element.ownerDocument?.defaultView || window)?.unobserve(element);
  }

  paletteFor(doc) {
    const kept = this.palettes.get(doc);
    if (kept && kept.epoch === this.themeEpoch) return kept;
    const palette = buildPalette(readTheme(doc));
    const entry = { epoch: this.themeEpoch, palette, key: JSON.stringify(palette) };
    this.palettes.set(doc, entry);
    return entry;
  }

  signatureOf(palette) {
    return JSON.stringify({ palette, theme: this.settings.theme, fit: this.settings.fit });
  }

  cacheKey(id, type, source, width, signature) {
    if (!this.cacheable(id, source)) return null;
    const cacheWidth = type === 'heatmap' || WIDTH_DRIVEN.has(type) ? (width || 0) : '';
    return `${cacheWidth}\0${signature || ''}\0${source}`;
  }

  patchRender() {
    const mermaid = this.mermaid;
    const original = mermaid.render;
    this.originalRender = original;
    const plugin = this;
    this.wrappedRender = mermaid.render = async function (id, text, container) {
      if (plugin.unloaded) return original.call(this, id, text, container);
      const signature = plugin.signature;
      let type = null;
      try { type = mermaid.detectType(text); } catch {}
      const raw = parseFloat(container?.style?.width) || container?.clientWidth || 0;
      const frame = plugin.settings.theme ? 2 * (FRAME_PAD + 1) : 0;
      const width = plugin.targets.get(id) || (raw ? Math.max(MIN_CHART, Math.round(raw - frame)) : 0);
      let source = text;
      if (plugin.settings.fit && width && WIDTH_DRIVEN.has(type)) {
        source = withSize(text, type, width);
        plugin.widths.set(id, width);
      }
      const key = plugin.cacheKey(id, type, source, width, signature);
      const kept = key && plugin.renderCache.get(key);
      try {
        if (kept) {
          plugin.renderCache.delete(key);
          plugin.renderCache.set(key, kept);
          return { svg: kept.svg.split(ID_TOKEN).join(id), diagramType: kept.diagramType, bindFunctions: () => {} };
        }
        if (document.fonts?.status === 'loading') await document.fonts.ready;
        const started = performance.now();
        const result = await original.call(this, id, source, container);
        if (type === 'sankey' && plugin.settings.theme && plugin.palette && result?.svg) {
          const p = plugin.palette;
          const colors = [...p.series, mix(p.series[1], p.ink, 0.4), mix(p.bg, p.ink, 0.4)];
          result.svg = TABLEAU.reduce((svg, hex, i) => svg.replace(new RegExp(`(="|:\\s*)${hex}(?![0-9a-f])`, 'gi'), `$1${colors[i]}`), result.svg);
        }
        const ms = performance.now() - started;
        if (ms >= SLOW_MS) diagnose(plugin, 'perf', 'diagrams.render', ms, { engine: 'mermaid', type, cached: false });
        if (key && typeof result?.svg === 'string' && signature === plugin.signature && document.fonts?.status !== 'loading') plugin.keepRender(key, id, result);
        if (container && !id.startsWith(CHECK_ID) && !container.classList?.contains('orbit-diagrams-temp')) {
          const host = container.classList?.contains('mermaid') ? container : container.closest?.('.mermaid');
          if (host) plugin.queue(host);
        }
        return result;
      } catch (error) {
        if (!id.startsWith(CHECK_ID)) diagnose(plugin, 'warn', 'diagrams.render-error', undefined, { engine: 'mermaid', type });
        throw error;
      } finally {
        plugin.widths.delete(id);
        if (!id.startsWith(CHECK_ID)) plugin.remember(id, { text, type, width, signature });
      }
    };
  }

  widthFor(id) {
    return this.widths.get(id);
  }

  cacheable(id, source) {
    return typeof id === 'string' && id.length >= 8 && !id.startsWith(CHECK_ID) && !/^\s*click\s/m.test(source);
  }

  keepRender(key, id, result) {
    const svg = result.svg;
    if (svg.length > CACHE_ITEM || !svg.includes(id)) return;
    const entry = { svg: svg.split(id).join(ID_TOKEN), diagramType: result.diagramType };
    const old = this.renderCache.get(key);
    if (old) this.renderCacheChars -= old.svg.length;
    this.renderCache.delete(key);
    this.renderCache.set(key, entry);
    this.renderCacheChars += entry.svg.length;
    for (const [oldest, value] of this.renderCache) {
      if (this.renderCacheChars <= CACHE_CHARS) break;
      this.renderCache.delete(oldest);
      this.renderCacheChars -= value.svg.length;
    }
  }

  remember(id, entry) {
    this.sources.set(id, entry);
    if (this.sources.size > SOURCE_LIMIT) this.sources.delete(this.sources.keys().next().value);
  }

  parseHeatmap(text) {
    return parseHeatmap(text);
  }

  drawHeatmap(model, id) {
    let svg = null;
    for (const doc of this.documents()) if ((svg = doc.getElementById(id))) break;
    if (svg) drawHeatmap(model, svg, this.palette || buildPalette(readTheme(document)), this.widthFor(id) || 640);
  }

  queueAddedMermaidNodes(records) {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.classList.contains('mermaid')) this.queue(node);
        else if (node.tagName === 'svg' && node.parentElement?.classList.contains('mermaid')) this.queue(node.parentElement);
        else for (const div of node.getElementsByClassName('mermaid')) this.queue(div);
      }
    }
  }

  observeContainer(doc, state, container) {
    if (!container || container === doc.body || state.containers.has(container)) return;
    const parent = container.parentElement?.closest?.(SCOPED_CONTAINER_SELECTOR);
    if (parent && state.containers.has(parent)) return;
    const WinObserver = doc.defaultView?.MutationObserver || MutationObserver;
    const observer = new WinObserver((records) => this.queueAddedMermaidNodes(records));
    observer.observe(container, { childList: true, subtree: true });
    state.containers.set(container, observer);
    for (const div of container.getElementsByClassName('mermaid')) this.queue(div);
  }

  syncDocumentWatchers(doc) {
    const state = this.watchers.get(doc);
    if (!state) return;
    for (const [container, observer] of [...state.containers]) {
      if (container.isConnected) continue;
      observer.disconnect();
      state.containers.delete(container);
    }
    const candidates = new Set(doc.body.querySelectorAll(SCOPED_CONTAINER_SELECTOR));
    this.app.workspace.iterateAllLeaves?.((leaf) => {
      const container = leaf.view?.containerEl;
      if (container && container.ownerDocument === doc && container.isConnected) candidates.add(container);
    });
    for (const container of candidates) this.observeContainer(doc, state, container);
  }

  syncWatchers() {
    if (this.unloaded || this.pele) return;
    for (const doc of this.watchers.keys()) this.syncDocumentWatchers(doc);
  }

  watch(doc) {
    if (this.watchers.has(doc)) return;
    this.markBody(doc);
    if (this.pele) { this.watchers.set(doc, null); return; }
    const WinObserver = doc.defaultView?.MutationObserver || MutationObserver;
    const rootObserver = new WinObserver((records) => {
      let dirty = false;
      for (const record of records) {
        if (record.addedNodes.length || record.removedNodes.length) {
          dirty = true;
          break;
        }
      }
      if (dirty) this.syncDocumentWatchers(doc);
    });
    rootObserver.observe(doc.body, { childList: true, subtree: false });
    const state = { rootObserver, containers: new Map() };
    this.watchers.set(doc, state);
    this.syncDocumentWatchers(doc);
    for (const div of doc.body.getElementsByClassName('mermaid')) this.queue(div);
  }

  unwatch(doc, win) {
    this.disconnectWatcherState(this.watchers.get(doc));
    this.watchers.delete(doc);
    for (const map of [this.waiters, this.resizers, this.lazyObservers]) {
      map.get(win)?.disconnect();
      map.delete(win);
    }
    for (const el of [...this.deferred.keys()]) if (el.ownerDocument === doc) this.deferred.delete(el);
    for (const set of [this.waiting, this.spaces]) for (const el of [...set]) if (el.ownerDocument === doc) set.delete(el);
  }

  wait(div) {
    if (this.unloaded || !div?.isConnected) return;
    const win = div.ownerDocument.defaultView || window;
    let observer = this.waiters.get(win);
    if (!observer) {
      observer = new win.IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          this.waiting.delete(entry.target);
          this.queue(entry.target);
        }
      });
      this.waiters.set(win, observer);
    }
    this.waiting.add(div);
    observer.observe(div);
  }

  observeSpace(space, pane = false) {
    if (!space || this.spaces.has(space)) return;
    const win = space.ownerDocument.defaultView;
    if (!win?.ResizeObserver) return;
    let observer = this.resizers.get(win);
    if (!observer) {
      observer = new win.ResizeObserver((entries) => this.resized(entries));
      this.resizers.set(win, observer);
    }
    if (pane) space.__orbitPane = true;
    this.spaces.add(space);
    observer.observe(space);
  }

  resized(entries) {
    for (const entry of entries) {
      const { width, height } = entry.contentRect;
      const size = entry.target.__orbitPane ? `${Math.round(width)}x${Math.round(height)}` : Math.round(width);
      if (entry.target.__orbitSize === size) continue;
      entry.target.__orbitSize = size;
      for (const div of entry.target.getElementsByClassName('mermaid')) this.queue(div);
    }
  }

  queue(div) {
    if (this.unloaded || div.parentElement === div.ownerDocument.body || div.classList.contains('orbit-diagrams-temp')) return;
    const container = div.closest?.(SCOPED_CONTAINER_SELECTOR);
    if (container && !this.pele && this.watchers.has(div.ownerDocument)) {
      this.observeContainer(div.ownerDocument, this.watchers.get(div.ownerDocument), container);
    }
    this.queued.add(div);
    if (this.frame) return;
    const flush = () => {
      if (!this.frame) return;
      this.cancelFrame();
      const list = [...this.queued].filter((el) => el.isConnected);
      this.queued.clear();
      if (this.pele) for (const el of list) this.decorate(el);
      else this.layoutAll(list);
      for (const d of this.waiting) {
        if (d.isConnected) continue;
        this.waiting.delete(d);
        this.waiters.get(d.ownerDocument.defaultView)?.unobserve(d);
      }
      for (const space of this.spaces) {
        if (space.isConnected) continue;
        this.spaces.delete(space);
        this.resizers.get(space.ownerDocument.defaultView)?.unobserve(space);
      }
    };
    this.frameWin = div.ownerDocument.defaultView || window;
    this.frame = this.frameWin.requestAnimationFrame(flush);
    this.frameTimer = window.setTimeout(flush, 500);
  }

  cancelFrame() {
    try { this.frameWin?.cancelAnimationFrame(this.frame); } catch {}
    window.clearTimeout(this.frameTimer);
    this.frame = this.frameTimer = null;
  }

  queueAll() {
    for (const doc of this.documents()) for (const div of doc.body.getElementsByClassName('mermaid')) this.queue(div);
  }

  documents() {
    const docs = new Set([document]);
    this.app.workspace.iterateAllLeaves((leaf) => { const d = leaf.view?.containerEl?.ownerDocument; if (d) docs.add(d); });
    return [...docs];
  }

  layoutAll(list) {
    if (this.unloaded) return;
    const later = [];
    const jobs = list.map((div) => this.prepare(div, later)).filter(Boolean);
    for (const job of jobs) this.measure(job);
    for (const job of jobs) this.place(job, later);
    for (const run of later) run();
  }

  prepare(div, later) {
    const svg = div.querySelector(':scope > svg, :scope > .orbit-diagrams-scroller > svg');
    if (!svg) return null;
    const known = this.sources.get(svg.id);
    if (known && (known.signature !== this.signature || div.__orbitStale) && !div.__orbitRedrawing) {
      div.__orbitStale = false;
      later.push(() => this.redraw(div, svg, known, keepTurn(known)));
      return null;
    }
    if (!svg.__orbitIds) { svg.__orbitIds = true; isolateIds(svg, svg.id); }
    this.observeSpace(this.spaceOf(div));
    this.observeSpace(div.closest('.markdown-preview-view, .cm-scroller'), true);
    if (this.settings.fullView) this.addTools(div);
    else div.querySelector(':scope > .orbit-diagrams-tools')?.remove();
    div.style.removeProperty('margin-inline');
    div.style.removeProperty('width');
    if (!this.settings.fit) {
      div.removeClass('orbit-diagrams-pending', 'orbit-diagrams-sparse', 'orbit-diagrams-scroll');
      this.scroller(div, svg, false);
      return null;
    }
    return { div, svg };
  }

  measure(job) {
    const { div, svg } = job;
    job.inner = innerWidth(div);
    job.ready = job.inner >= 2 && crop(svg);
    if (!job.ready) return;
    job.extra = this.settings.wide && job.inner < svg.__orbitBox.w ? this.margins(div) : 0;
    const win = div.ownerDocument.defaultView;
    job.viewH = Math.min(div.closest('.markdown-preview-view, .cm-scroller')?.clientHeight || win.innerHeight, win.innerHeight);
  }

  place({ div, svg, inner, ready, extra, viewH }, later) {
    if (!ready) { div.addClass('orbit-diagrams-pending'); this.wait(div); return; }
    div.removeClass('orbit-diagrams-pending');
    const line = div.__orbitLine = inner;
    const info = this.sources.get(svg.id);
    const box = svg.__orbitBox;
    const s = this.settings;
    const type = info?.type;
    const floor = PICTURES.has(type) ? PICTURE_FLOOR : s.minFont / FONT_SIZE;
    const grow = NO_GROW.has(type) ? 1 : s.grow / 100;
    const maxH = viewH * s.maxHeight / 100;

    let scale = Math.min(inner / box.w, grow);
    if (scale < 1 && extra > 0) {
      const add = Math.min(extra, (box.w - inner) / 2);
      if (add > 4) {
        div.style.marginInline = `-${add}px`;
        div.style.width = `calc(100% + ${2 * add}px)`;
        inner += 2 * add;
        scale = Math.min(inner / box.w, grow);
      }
    }

    if (info?.original && !s.reflow) { later.push(() => this.redraw(div, svg, { ...info, text: info.original })); return; }
    if (s.reflow && info && type === 'flowchart-v2') {
      if (!info.original && inner / box.w < floor * SOFT_FLOOR && !this.unturnable.has(info.text)) {
        const down = turnDown(info.text);
        if (down) { later.push(() => this.redraw(div, svg, { ...info, text: down }, { original: info.text, wideWidth: box.w })); return; }
      } else if (info.original && (box.w >= info.wideWidth || inner / info.wideWidth >= floor)) {
        if (box.w >= info.wideWidth) {
          this.unturnable.add(info.original);
          if (this.unturnable.size > SOURCE_LIMIT) this.unturnable.delete(this.unturnable.values().next().value);
        }
        later.push(() => this.redraw(div, svg, { ...info, text: info.original }));
        return;
      }
    }

    if (box.h * scale > maxH) scale = Math.max(Math.min(scale, maxH / box.h), Math.min(scale, floor));
    const scroll = scale < floor * SOFT_FLOOR;
    if (scroll) scale = floor;
    this.scroller(div, svg, scroll);
    const w = Math.round(box.w * scale), h = Math.round(box.h * scale);
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    svg.style.removeProperty('max-width');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    div.toggleClass('orbit-diagrams-sparse', type === 'gantt' && w < 560);

    const target = Math.max(MIN_CHART, Math.round(line));
    if (info && WIDTH_DRIVEN.has(type) && info.width && !div.__orbitRedrawing && Math.abs(target - info.width) / info.width > REDRAW_SHIFT) {
      if (div.__orbitSettled === target || !div.__orbitWidths) {
        div.__orbitSettled = null;
        if (this.mayResize(div, target)) later.push(() => this.redraw(div, svg, info, {}, target));
      } else {
        window.clearTimeout(div.__orbitSettle);
        div.__orbitSettle = window.setTimeout(() => {
          div.__orbitSettle = null;
          if (this.unloaded || !div.isConnected) return;
          div.__orbitSettled = target;
          this.queue(div);
        }, RESIZE_SETTLE);
      }
    }
  }

  mayResize(div, target) {
    const now = Date.now();
    const recent = (div.__orbitWidths || []).filter(item => now - item.at < RECENT_MS);
    if (recent.some(item => Math.abs(item.width - target) <= 2)) {
      if (!div.__orbitRecheck) div.__orbitRecheck = window.setTimeout(() => { div.__orbitRecheck = null; if (div.isConnected) this.queue(div); }, RECENT_MS);
      return false;
    }
    div.__orbitWidths = [...recent, { width: target, at: now }];
    return true;
  }

  scroller(div, svg, on) {
    const wrap = svg.parentElement.classList.contains('orbit-diagrams-scroller') ? svg.parentElement : null;
    div.toggleClass('orbit-diagrams-scroll', on);
    if (on && !wrap) {
      const scroller = div.ownerDocument.createElement('div');
      scroller.className = 'orbit-diagrams-scroller';
      svg.replaceWith(scroller);
      scroller.appendChild(svg);
    } else if (!on && wrap) {
      wrap.replaceWith(svg);
    }
  }

  spaceOf(div) {
    return div.closest('.markdown-preview-sizer, .cm-content, .markdown-embed-content, .callout-content') || div.parentElement;
  }

  margins(div) {
    if (div.closest('.markdown-embed, .hover-popover, .canvas-node, .callout, li, blockquote, table, .cm-editor')) return 0;
    const sizer = div.closest('.markdown-preview-sizer');
    const view = div.closest('.markdown-preview-view');
    if (!sizer || !view) return 0;
    const cs = getComputedStyle(view);
    const paneInner = view.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return Math.max(0, (paneInner - sizer.clientWidth) / 2);
  }

  decorate(div) {
    if (this.unloaded) return;
    if (div.querySelector(':scope > svg') && this.settings.fullView) this.addTools(div);
    else div.querySelector(':scope > .orbit-diagrams-tools')?.remove();
  }

  addTools(div) {
    if (div.querySelector(':scope > .orbit-diagrams-tools')) return;
    const t = this.t();
    const tools = div.createDiv({ cls: 'orbit-diagrams-tools' });
    for (const type of ['pointerdown', 'dblclick']) tools.addEventListener(type, (e) => e.stopPropagation());
    const open = tools.createEl('button', { cls: 'orbit-diagrams-icon-btn mod-small', attr: { type: 'button', 'aria-label': t.fullView } });
    setIcon(open, 'maximize-2');
    open.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    open.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const current = div.querySelector(':scope > svg, :scope > .orbit-diagrams-scroller > svg');
      if (current) new FullView(this, current).open();
    });
  }

  async redraw(div, oldSvg, info, extra = {}, width = null) {
    if (this.unloaded || div.__orbitRedrawing) return;
    div.__orbitRedrawing = true;
    const tmp = document.body.createDiv({ cls: 'mermaid orbit-diagrams-temp' });
    tmp.style.width = `${div.clientWidth || 640}px`;
    tmp.style.visibility = 'hidden';
    tmp.style.position = 'absolute';
    const id = 'm' + Math.random().toString(16).slice(2, 18);
    const line = div.__orbitLine ?? (div.clientWidth ? innerWidth(div) : 0);
    const target = width ?? (WIDTH_DRIVEN.has(info.type) && line ? Math.max(MIN_CHART, Math.round(line)) : null);
    if (target) this.targets.set(id, target);
    let shown = false;
    try {
      const { svg } = await this.mermaid.render(id, info.text, tmp);
      const parsed = new DOMParser().parseFromString(svg, 'text/html').body.firstElementChild;
      if (parsed && oldSvg.isConnected && !this.unloaded) {
        const fresh = div.ownerDocument.importNode(parsed, true);
        linkLabels(fresh);
        oldSvg.replaceWith(fresh);
        this.sources.delete(oldSvg.id);
        const entry = this.sources.get(id);
        if (entry) Object.assign(entry, extra);
        shown = true;
        this.queue(div);
      }
    } catch (error) {
      console.warn('[Diagrams] redraw failed', error);
    } finally {
      this.targets.delete(id);
      if (!shown) this.sources.delete(id);
      tmp.remove();
      div.__orbitRedrawing = false;
    }
  }

  redrawAll(all) {
    if (this.pele) { this.restyleAll(all); return; }
    let unknown = false;
    const known = [];
    for (const doc of this.documents()) {
      for (const div of [...doc.body.getElementsByClassName('mermaid')]) {
        if (div.parentElement === doc.body || div.classList.contains('orbit-diagrams-temp')) continue;
        const svg = div.querySelector(':scope > svg, :scope > .orbit-diagrams-scroller > svg');
        const info = svg && this.sources.get(svg.id);
        if (info) known.push({ div, svg, info, shown: onScreen(div) });
        else if (all) unknown = true;
      }
    }
    for (const { div, svg, info, shown } of known) {
      if (shown) this.redraw(div, svg, info, keepTurn(info));
      else { div.__orbitStale = true; this.wait(div); }
    }
    if (unknown) { this.purge(); this.app.workspace.trigger('post-processor-change'); }
  }

  restyleAll(all) {
    this.styleVersion++;
    let unknown = false;
    for (const doc of this.documents()) {
      for (const div of [...doc.body.getElementsByClassName('mermaid')]) {
        const handle = this.handles.get(div);
        if (handle) handle.restyle();
        else if (all && div.closest('.markdown-preview-view, .cm-embed-block')) unknown = true;
      }
    }
    if (unknown) { this.purge({ unknownOnly: true }); this.app.workspace.trigger('post-processor-change'); }
  }

  check(pathOrText) {
    return runCheck(this, pathOrText);
  }

  checkPele(source) {
    return checkPele(this, source);
  }

  refreshTheme() {
    if (this.unloaded) return;
    if (this.pele) {
      for (const heatmap of [...this.heatmaps]) heatmap.refresh();
      return;
    }
    if (this.signatureOf(this.paletteFor(document).palette) === this.signature) return;
    this.applySettings({ redraw: true });
  }

  purge({ unknownOnly = false } = {}) {
    for (const doc of this.documents()) {
      for (const div of [...doc.body.querySelectorAll('.markdown-preview-view .mermaid, .cm-embed-block .mermaid')]) {
        if (unknownOnly) {
          if (this.pele && this.handles.has(div)) continue;
          const svg = div.querySelector('svg');
          if (!this.pele && svg && this.sources.has(svg.id)) continue;
        }
        if (div.__orbitSettle) { window.clearTimeout(div.__orbitSettle); div.__orbitSettle = null; }
        if (div.__orbitRecheck) { window.clearTimeout(div.__orbitRecheck); div.__orbitRecheck = null; }
        this.waiting.delete(div);
        this.waiters.get(div.ownerDocument?.defaultView)?.unobserve(div);
        if (this.pele && !unknownOnly) this.handles.get(div)?.destroy?.();
        div.remove();
      }
    }
  }
}

module.exports = DiagramsPlugin;
module.exports.default = DiagramsPlugin;
