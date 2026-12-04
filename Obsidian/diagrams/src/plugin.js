'use strict';

const { Plugin, debounce, loadMermaid, moment, requireApiVersion, setIcon } = require('obsidian');
const C = require('./constants');
const { sanitizeSettings } = require('./settings');
const { STRINGS } = require('./strings');
const {
  PELE_GLOBAL_NAME,
  isPeleRenderer,
  peleOf,
  installPeleWrapper,
  watchPeleGlobal,
  uninstallPeleWrapper,
} = require('./pele');
const { DiagramsSettingTab } = require('./settings-tab');

const SCOPED = '.markdown-preview-view,.cm-editor,.hover-popover,.canvas-wrapper,.modal-container';
const SUITE_EVENTS = [
  'identity:preferences',
  'language:changed',
  'identity:loaded',
  'identity:changed',
  'sync:team-settings',
];

const frame = () => require('../../orbit-core/runtime/frame');

function distanceFromViewport(rect, height) {
  if (!rect) return 0;
  if (rect.bottom < 0) return -rect.bottom;
  return rect.top > height ? rect.top - height : 0;
}

function isPele() {
  if (isPeleRenderer(globalThis.pele)) return true;
  try {
    return requireApiVersion?.('1.15.0') === true;
  } catch {
    return false;
  }
}

function stopWatch(state) {
  if (!state) return;
  state.rootObserver?.disconnect();
  for (const obs of state.containers.values()) obs.disconnect();
  state.containers.clear();
}

function pruneWatch(state) {
  for (const [el, obs] of [...state.containers]) {
    if (!el.isConnected) {
      obs.disconnect();
      state.containers.delete(el);
    }
  }
}

const observerClass = (doc) => doc.defaultView?.MutationObserver || MutationObserver;

class DiagramsPlugin extends Plugin {
  async onload() {
    this.settings = sanitizeSettings(await this.loadData());
    if (this.unloaded) return;
    this.widths = new Map();
    this.watchers = new Map();
    this.deferred = new Map();
    this.lazyObservers = new Map();
    this.folderTexts = new Map();
    this.sources = new Set();
    this.mountedHandles = new Set();
    this.heatmaps = new Set();
    this.queued = new Set();
    this.folderMaps = new Set();
    this.handles = new WeakMap();
    this.palettes = new WeakMap();
    this.fontsWatched = new WeakSet();
    this.svgLru = { map: new Map(), bytes: 0 };
    this.renderCache = this.svgLru.map;
    this.styleVersion = 0;
    this.themeEpoch = 0;
    this.fontEpoch = 0;
    this.checkRunId = 0;
    this.checkQueue = Promise.resolve();
    this.api = { check: (path) => this.check(path) };
    this.lifetime = new AbortController();
    this.folderRevision = 0;
    this.shownWords = this.t();
    this.peleMode = isPele();
    globalThis[C.LIVE] = this;

    const ws = this.app.workspace;
    const on = (event, fn) => this.registerEvent(ws.on(event, fn));

    this.registerMarkdownCodeBlockProcessor(C.FOLDER_MAP, (source, el, ctx) => {
      const { FolderMap } = require('./folder-map');
      ctx.addChild(new FolderMap(this, el, source, ctx.sourcePath));
    });

    this.redrawFolderMaps = debounce(() => {
      for (const map of [...this.folderMaps]) map.changed();
    }, 400, true);
    this.register(() => this.redrawFolderMaps.cancel?.());
    on('orbit-split-view:changed', () => this.foldersChanged());

    this.watch(document);
    on('window-open', (win, opened) => {
      const doc = win?.doc || opened?.document;
      if (doc) this.watch(doc);
    });
    on('window-close', (win, closed) => {
      const doc = win?.doc || closed?.document;
      if (doc) this.unwatch(doc, win?.win || closed);
    });

    if (this.peleMode) {
      on('layout-change', () => this.pruneDeferred());
    } else {
      on('layout-change', () => this.syncWatchers());
      on('active-leaf-change', () => this.syncWatchers());
    }

    const onTheme = debounce(() => {
      this.cancelThemeFrame?.();
      this.cancelThemeFrame = frame().nextFrame(window, () => {
        this.cancelThemeFrame = null;
        this.refreshTheme();
      });
    }, 120, true);
    this.register(() => onTheme.cancel?.());
    on('css-change', () => {
      this.themeEpoch += 1;
      onTheme();
    });

    this.redrawCmd = this.addCommand({
      id: 'redraw',
      name: this.t().redraw,
      callback: () => this.redrawAll(true),
    });
    this.settingTab = new DiagramsSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);

    for (const event of SUITE_EVENTS) on(`orbit-${event}`, () => this.suiteChanged());

    if (this.peleMode) {
      const pele = globalThis[PELE_GLOBAL_NAME];
      if (pele !== undefined) this.attachPele(pele);
      else if (!watchPeleGlobal(this, (value) => this.attachPele(value))) this.loadRenderer();
    } else {
      this.loadRenderer();
    }
    ws.onLayoutReady(() => this.startAfterLayout());
  }

  onunload() {
    this.unloaded = true;
    if (globalThis[C.LIVE] === this) delete globalThis[C.LIVE];
    this.lifetime?.abort();
    this.cancelQueuedFrame?.();
    this.cancelThemeFrame?.();
    if (this.peleMode) {
      uninstallPeleWrapper(this);
    } else if (this.mermaidStarted) {
      if (this.mermaid.render === this.wrappedRender) this.mermaid.render = this.originalRender;
      this.mermaid.initialize(require('./mermaid-config').obsidianConfig());
    }
    for (const obs of this.lazyObservers?.values() || []) obs.disconnect();
    this.deferred?.clear();
    this.svgLru?.map.clear();
    if (this.svgLru) this.svgLru.bytes = 0;
    this.checkCache?.clear();
    for (const state of this.watchers?.values() || []) stopWatch(state);
    this.watchers?.clear();
    for (const doc of this.documents()) {
      for (const cls of C.BODY_CLASSES) doc.body.removeClass(cls);
    }
    C.releaseDiagnostics(this);
    if (this.peleWrapped || this.mermaidStarted) {
      this.purge();
      this.app.workspace.trigger('post-processor-change');
    }
  }

  pluginApi(id) {
    try {
      return this.app.plugins?.plugins?.[id]?.api ?? null;
    } catch {
      return null;
    }
  }

  svgCacheGet(key) {
    return C.lruGet(this.svgLru.map, key)?.value ?? null;
  }

  svgCachePut(key, value, len) {
    C.byteLruPut(this.svgLru, key, { value }, len);
  }

  claim() {
    if (!this.unloaded && this.purge({ unknownOnly: true })) {
      this.app.workspace.trigger('post-processor-change');
    }
  }

  scan(root) {
    for (const div of root?.getElementsByClassName?.('mermaid') || []) this.queue(div);
  }

  sig() {
    return JSON.stringify([this.paletteFor(document).palette, this.settings.theme, this.settings.fit]);
  }

  watchFonts(doc) {
    const fonts = doc?.fonts;
    if (!fonts || fonts.status !== 'loading' || this.fontsWatched.has(doc)) return;
    this.fontsWatched.add(doc);
    Promise.resolve(fonts.ready).then(() => {
      this.fontsWatched.delete(doc);
      if (this.unloaded) return;
      this.fontEpoch += 1;
      require('./heatmap').forgetTextWidths();
      for (const hm of [...this.heatmaps]) {
        if (hm.element.ownerDocument === doc) this.refreshHeatmap(hm, true);
      }
    }).catch(() => this.fontsWatched.delete(doc));
  }

  attachPele(pele) {
    if (this.unloaded || this.peleOriginal) return;
    if (installPeleWrapper(this, pele) && this.layoutStarted) this.claim();
  }

  loadRenderer() {
    this.rendererLoad ||= this.startRenderer().catch((err) => {
      C.warn(this, 'renderer-error', { name: err?.name });
      return false;
    });
    return this.rendererLoad;
  }

  async startRenderer() {
    if (this.peleMode && this.peleOriginal) return true;
    const mermaid = await loadMermaid();
    if (this.unloaded) return false;
    this.mermaid = mermaid;
    const pele = peleOf(mermaid);
    if (this.peleMode) {
      if (!this.peleOriginal && pele) this.attachPele(pele);
      if (!this.peleOriginal) C.warn(this, 'renderer-mismatch', { engine: 'pele' });
      return Boolean(this.peleOriginal);
    }
    if (pele || typeof mermaid?.registerExternalDiagrams !== 'function') {
      C.warn(this, 'renderer-mismatch', { engine: 'mermaid' });
      return false;
    }
    this.patchRender();
    mermaid.registerExternalDiagrams([require('./heatmap').heatmapDefinition()]);
    this.mermaidStarted = true;
    this.applySettings(false);
    if (this.layoutStarted) {
      this.syncWatchers();
      this.purge({ unknownOnly: true });
    }
    this.registerMarkdownPostProcessor((el) => {
      if (this.unloaded) return;
      if (el.classList?.contains('mermaid')) this.queue(el);
      this.scan(el);
    });
    return true;
  }

  startAfterLayout() {
    if (this.unloaded) return;
    this.layoutStarted = true;
    this.folderRevision += 1;
    if (this.folderMaps.size) this.redrawFolderMaps();
    for (const event of ['create', 'delete', 'rename']) {
      this.registerEvent(this.app.vault.on(event, (file) => {
        if (Array.isArray(file?.children)) this.foldersChanged();
      }));
    }
    if (this.peleMode ? this.peleWrapped : this.mermaidStarted) {
      if (!this.peleMode) this.syncWatchers();
      this.claim();
    }
  }

  foldersChanged() {
    this.folderRevision += 1;
    this.redrawFolderMaps();
  }

  folderMapText(src) {
    const vault = this.app.vault;
    const words = this.t();
    const name = vault.getName();
    const split = this.pluginApi('orbit-split-explorer');
    const cached = this.folderTexts.get(src);
    if (cached && cached.rev === this.folderRevision && cached.w === words && cached.split === split && cached.name === name) {
      return cached.text;
    }
    const fm = require('./folder-map');
    const root = vault.getRoot();
    const text = fm.folderMapText(
      { root, name, get: (path) => vault.getAbstractFileByPath(path) ?? fm.folderByName(root, path) },
      fm.parseFolderMap(src),
      split,
      { upper: words.mapUpper, middle: words.mapMiddle, agent: words.mapAgent },
    );
    C.lruSet(this.folderTexts, src, { rev: this.folderRevision, w: words, split, name, text }, 64);
    return text;
  }

  t() {
    const choice = this.settings.language;
    const code = this.identityLanguage() ?? (choice === 'auto' ? (moment.locale().startsWith('zh') ? 'zh' : 'en') : choice);
    return STRINGS[code] || STRINGS.en;
  }

  identityLanguage() {
    const lang = this.pluginApi('orbit-identity')?.preferences?.()?.language;
    return typeof lang === 'string' && lang ? (/^zh/i.test(lang) ? 'zh' : 'en') : null;
  }

  suiteChanged() {
    if (this.unloaded) return;
    this.followLanguage();
    if (this.settingTab?.containerEl?.isConnected) this.settingTab.display();
  }

  followLanguage() {
    const words = this.t();
    if (words === this.shownWords) return false;
    this.shownWords = words;
    if (this.redrawCmd) {
      this.redrawCmd.name = (this.manifest?.name ? `${this.manifest.name}: ` : '') + words.redraw;
    }
    for (const doc of this.documents()) {
      for (const btn of doc.body.querySelectorAll('.orbit-diagrams-tools button')) {
        btn.setAttribute('aria-label', words.fullView);
      }
    }
    for (const map of [...(this.folderMaps || [])]) map.changed();
    return true;
  }

  async saveSettings(before) {
    await this.saveData(this.settings);
    this.settingsChanged(before);
  }

  settingsChanged(before) {
    const redraw = !before || before.theme !== this.settings.theme || (!this.peleMode && before.fit !== this.settings.fit);
    this.applySettings(redraw);
    if (!redraw) this.queueAll();
    this.followLanguage();
  }

  async onExternalSettingsChange() {
    if (this.unloaded || !this.settings) return;
    let data;
    try {
      data = await this.loadData();
    } catch {
      return;
    }
    const next = sanitizeSettings(data);
    if (JSON.stringify(next) === JSON.stringify(this.settings)) return;
    const prev = this.settings;
    this.settings = next;
    this.settingsChanged(prev);
    if (this.settingTab?.containerEl?.isConnected) this.settingTab.display();
  }

  markBody(doc) {
    const s = this.settings;
    const flags = [true, s.theme, s.fit && !this.peleMode, Boolean(this.peleMode), s.fullView];
    C.BODY_CLASSES.forEach((cls, idx) => doc.body.toggleClass(cls, flags[idx]));
  }

  applySettings(redraw) {
    for (const doc of this.documents()) this.markBody(doc);
    if (this.peleMode) {
      this.styleVersion += 1;
      if (redraw) this.redrawAll(true);
      return;
    }
    if (!this.mermaidStarted) return;
    const signature = this.sig();
    if (signature !== this.signature) {
      this.signature = signature;
      this.svgLru.map.clear();
      this.svgLru.bytes = 0;
      const mc = require('./mermaid-config');
      const config = this.settings.theme ? mc.mermaidConfig(this.paletteFor(document).palette) : mc.obsidianConfig();
      this.mermaid.initialize(config);
    }
    if (redraw) this.redrawAll(true);
  }

  withTools(el, opts = {}) {
    const plugin = this;
    return {
      ...opts,
      onRender(result) {
        try {
          plugin.decorate(el);
        } catch (err) {
          C.warn(plugin, 'tools-error', { name: err?.name });
        }
        opts.onRender?.(result);
      },
    };
  }

  mountOptions(opts = {}) {
    if (!this.settings.theme) return opts;
    return {
      ...opts,
      fontSize: opts.fontSize ?? 14,
      config: { ...opts.config, sequence: { mirrorActors: false, ...opts.config?.sequence } },
    };
  }

  deferrable(el) {
    return Boolean(
      el?.isConnected
      && el.ownerDocument?.defaultView?.IntersectionObserver
      && el.closest('.workspace-leaf-content .markdown-preview-view,.workspace-leaf-content .cm-editor')
      && !el.closest('.hover-popover,.canvas-node,.print,.orbit-folder-map-body.is-pending,.orbit-diagrams-temp'),
    );
  }

  defer(handle) {
    const el = handle.element;
    if (!el.isConnected) return;
    const win = C.winOf(el);
    let obs = this.lazyObservers.get(win);
    if (!obs) {
      obs = new win.IntersectionObserver((entries) => this.cameNear(win, entries), { rootMargin: C.LAZY_MARGIN });
      this.lazyObservers.set(win, obs);
    }
    this.deferred.set(el, handle);
    obs.observe(el);
    this.pruneSoon();
  }

  cameNear(win, entries) {
    const height = win.innerHeight || 0;
    const near = new Map();
    for (const entry of entries) {
      const handle = this.deferred.get(entry.target);
      if (!handle) {
        this.lazyObservers.get(win)?.unobserve(entry.target);
        continue;
      }
      if (entry.isIntersecting) near.set(handle, distanceFromViewport(entry.boundingClientRect, height));
      else near.delete(handle);
    }
    if (!near.size) return;
    const sorted = [...near].sort((a, b) => a[1] - b[1]).map(([handle]) => handle);
    this.inSlices(win, sorted, (handle) => handle.start());
  }

  inSlices(win, handles, step) {
    if (this.unloaded || !handles.length) return Promise.resolve();
    const fail = (err) => C.warn(this, 'mount-error', { engine: 'pele', name: err?.name });
    return frame().sliceWork(
      handles,
      (handle) => {
        try {
          step(handle);
        } catch (err) {
          fail(err);
        }
      },
      { win, signal: this.lifetime.signal },
    ).catch(fail);
  }

  pruneSoon() {
    if (this.pruneQueued || this.unloaded) return;
    this.pruneQueued = true;
    frame()
      .frameScheduler(window)
      .task(
        () => {
          this.pruneQueued = false;
          this.pruneDeferred();
        },
        { priority: 'background', signal: this.lifetime.signal },
      )
      .catch((err) => {
        if (err?.name !== 'AbortError') C.warn(this, 'mount-error', { engine: 'pele', name: err?.name });
      })
      .finally(() => {
        this.pruneQueued = false;
      });
  }

  pruneDeferred() {
    for (const [el, handle] of [...this.deferred]) {
      if (!el.isConnected) this.undefer(handle);
    }
  }

  undefer(handle) {
    if (this.deferred.get(handle.element) !== handle) return;
    this.deferred.delete(handle.element);
    this.lazyObservers.get(C.winOf(handle.element))?.unobserve(handle.element);
  }

  paletteFor(doc) {
    const cached = this.palettes.get(doc);
    if (cached?.epoch === this.themeEpoch) return cached;
    const { readTheme, buildPalette } = require('./palette');
    const palette = buildPalette(readTheme(doc));
    const entry = { epoch: this.themeEpoch, palette, key: JSON.stringify(palette) };
    this.palettes.set(doc, entry);
    return entry;
  }

  patchRender() {
    const { withSize } = require('./width');
    const mermaid = this.mermaid;
    const orig = this.originalRender = mermaid.render;
    const plugin = this;
    this.wrappedRender = mermaid.render = async function (id, text, el) {
      if (plugin.unloaded) return orig.call(this, id, text, el);
      const sig = plugin.signature;
      const isCheck = String(id).startsWith('mcheck');
      let type = null;
      try {
        type = mermaid.detectType(text);
      } catch {}
      const raw = parseFloat(el?.style?.width) || el?.clientWidth || 0;
      const width = raw ? Math.max(200, Math.round(raw - (plugin.settings.theme ? 30 : 0))) : 0;
      let src = text;
      if (plugin.settings.fit && width && C.WIDTH_DRIVEN.has(type)) {
        src = withSize(text, type, width);
        plugin.widths.set(id, width);
      }
      const key = typeof id === 'string' && id.length >= 8 && !isCheck && !/^\s*click\s/m.test(src)
        ? `${plugin.settings.fit && C.WIDTH_DRIVEN.has(type) ? width : ''}\0${src}`
        : null;
      const hit = key && C.lruGet(plugin.svgLru.map, key);
      try {
        if (hit) {
          return {
            svg: hit.svg.split(C.ID_TOKEN).join(id),
            diagramType: hit.diagramType,
            bindFunctions: () => {},
          };
        }
        if (document.fonts?.status === 'loading') await document.fonts.ready;
        const t0 = performance.now();
        const result = await orig.call(this, id, src, el);
        C.perf(plugin, 'render', t0, { engine: 'mermaid', type, cached: false });
        if (key && typeof result?.svg === 'string' && result.svg.includes(id) && sig === plugin.signature && document.fonts?.status !== 'loading') {
          C.byteLruPut(
            plugin.svgLru,
            key,
            { svg: result.svg.split(id).join(C.ID_TOKEN), diagramType: result.diagramType },
            result.svg.length,
          );
        }
        const host = el && !isCheck && !el.classList?.contains('orbit-diagrams-temp')
          && (el.classList?.contains('mermaid') ? el : el.closest?.('.mermaid'));
        if (host) plugin.queue(host);
        return result;
      } catch (err) {
        if (!isCheck) C.warn(plugin, 'render-error', { engine: 'mermaid', type });
        throw err;
      } finally {
        plugin.widths.delete(id);
        if (!isCheck) plugin.sources.add(id);
      }
    };
  }

  parseHeatmap(text) {
    return require('./heatmap').parseHeatmap(text);
  }

  drawHeatmap(model, id) {
    for (const doc of this.documents()) {
      const svg = doc.getElementById(id);
      if (svg) {
        require('./heatmap').drawHeatmap(model, svg, this.paletteFor(document).palette, this.widths.get(id) || 640);
        return;
      }
    }
  }

  observeContainer(doc, state, el) {
    if (!el || el === doc.body || state.containers.has(el) || state.containers.has(el.parentElement?.closest?.(SCOPED))) {
      return;
    }
    const Observer = observerClass(doc);
    const obs = new Observer((records) => {
      for (const rec of records) {
        for (const node of rec.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.classList.contains('mermaid')) this.queue(node);
          else if (node.tagName === 'svg' && node.parentElement?.classList.contains('mermaid')) this.queue(node.parentElement);
          else this.scan(node);
        }
      }
    });
    obs.observe(el, { childList: true, subtree: true });
    state.containers.set(el, obs);
    this.scan(el);
  }

  syncWatchers() {
    if (this.unloaded || this.peleMode) return;
    for (const [doc, state] of this.watchers) {
      if (!state) continue;
      pruneWatch(state);
      const targets = new Set(doc.body.querySelectorAll(SCOPED));
      this.app.workspace.iterateAllLeaves?.((leaf) => {
        const container = leaf.view?.containerEl;
        if (container?.ownerDocument === doc && container.isConnected) targets.add(container);
      });
      for (const el of targets) this.observeContainer(doc, state, el);
    }
  }

  watch(doc) {
    if (this.watchers.has(doc)) return;
    this.markBody(doc);
    if (this.peleMode) {
      this.watchers.set(doc, null);
      return;
    }
    const Observer = observerClass(doc);
    const rootObserver = new Observer((records) => {
      const state = this.watchers.get(doc);
      if (!state || this.unloaded) return;
      let removed = false;
      for (const rec of records) {
        if (rec.removedNodes.length) removed = true;
        for (const node of rec.addedNodes) {
          if (node.nodeType !== 1) continue;
          const matches = node.matches?.(SCOPED) ? [node] : node.querySelectorAll?.(SCOPED) || [];
          for (const container of matches) this.observeContainer(doc, state, container);
        }
      }
      if (removed) pruneWatch(state);
    });
    rootObserver.observe(doc.body, { childList: true, subtree: false });
    this.watchers.set(doc, { rootObserver, containers: new Map() });
    this.syncWatchers();
    this.scan(doc.body);
  }

  unwatch(doc, win) {
    if (this.cancelQueuedFrame && this.queuedFrameWindow === win) {
      this.cancelQueuedFrame();
      this.flushOnFrameOf(window);
    }
    stopWatch(this.watchers.get(doc));
    this.watchers.delete(doc);
    this.lazyObservers.get(win)?.disconnect();
    this.lazyObservers.delete(win);
    for (const el of [...this.deferred.keys()]) {
      if (el.ownerDocument === doc) this.deferred.delete(el);
    }
  }

  queue(div) {
    if (this.unloaded || div.parentElement === div.ownerDocument.body || div.classList.contains('orbit-diagrams-temp')) {
      return;
    }
    const container = !this.peleMode && this.watchers.has(div.ownerDocument) && div.closest?.(SCOPED);
    if (container) this.observeContainer(div.ownerDocument, this.watchers.get(div.ownerDocument), container);
    this.queued.add(div);
    if (!this.cancelQueuedFrame) this.flushOnFrameOf(C.winOf(div));
  }

  flushOnFrameOf(win) {
    this.queuedFrameWindow = win;
    this.cancelQueuedFrame = frame().nextFrame(win, () => {
      this.cancelQueuedFrame = null;
      this.queuedFrameWindow = null;
      const list = [...this.queued].filter((el) => el.isConnected);
      this.queued.clear();
      if (this.peleMode) {
        for (const el of list) this.decorate(el);
      } else {
        this.layoutAll(list);
      }
    });
  }

  queueAll() {
    for (const doc of this.documents()) this.scan(doc.body);
  }

  documents() {
    const docs = new Set([document]);
    this.app.workspace.iterateAllLeaves((leaf) => {
      const doc = leaf.view?.containerEl?.ownerDocument;
      if (doc) docs.add(doc);
    });
    return [...docs];
  }

  layoutAll(list) {
    if (this.unloaded) return;
    for (const div of list) {
      const svg = div.querySelector(':scope > svg');
      if (!svg) continue;
      if (!svg.__orbitIds) {
        svg.__orbitIds = true;
        require('./ids').isolateIds(svg, svg.id);
      }
      this.syncTools(div, true);
      if (this.settings.fit) require('./dom-helpers').crop(svg);
    }
  }

  decorate(div) {
    if (this.unloaded) return;
    const zoom = div.querySelector?.(':scope > .pele-zoom');
    if (zoom) {
      zoom.removeAttribute?.('style');
      for (const btn of zoom.querySelectorAll?.(':scope > button') || []) btn.removeAttribute?.('style');
    }
    this.syncTools(div, Boolean(div.querySelector(':scope > svg')));
  }

  syncTools(div, hasSvg) {
    if (!hasSvg || !this.settings.fullView) {
      div.querySelector(':scope > .orbit-diagrams-tools')?.remove();
      return;
    }
    if (div.querySelector(':scope > .orbit-diagrams-tools')) return;
    const tools = div.createDiv({ cls: 'orbit-diagrams-tools' });
    for (const event of ['pointerdown', 'dblclick']) {
      tools.addEventListener(event, (e) => e.stopPropagation());
    }
    const open = tools.createEl('button', {
      cls: 'orbit-diagrams-icon-btn mod-small',
      attr: { type: 'button', 'aria-label': this.t().fullView },
    });
    setIcon(open, 'maximize-2');
    open.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    open.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const svg = div.querySelector(':scope > svg');
      if (svg) new (require('./full-view').FullView)(this, svg).open();
    });
  }

  redrawAll(all) {
    if (this.peleMode) {
      this.restyleAll(all);
      return;
    }
    if (this.purge() || all) this.app.workspace.trigger('post-processor-change');
  }

  restyleAll(all) {
    this.styleVersion += 1;
    if (this.unloaded) return;
    const { onScreen } = require('./dom-helpers');
    const now = new Map();
    let unknown = false;
    for (const doc of this.documents()) {
      for (const div of [...doc.body.getElementsByClassName('mermaid')]) {
        const handle = this.handles.get(div);
        if (!handle) {
          if (all && div.closest('.markdown-preview-view,.cm-embed-block')) unknown = true;
          continue;
        }
        if (!handle.inner) continue;
        if (this.deferrable(div) && !onScreen(div)) {
          handle.stale = true;
          this.defer(handle);
          continue;
        }
        const win = C.winOf(div);
        if (!now.has(win)) now.set(win, []);
        now.get(win).push(handle);
      }
    }
    for (const [win, handles] of now) this.inSlices(win, handles, (handle) => handle.restyle());
    if (unknown && this.peleWrapped) this.claim();
  }

  check(path) {
    return require('./check').runCheck(this, path);
  }

  refreshTheme() {
    if (this.unloaded) return;
    if (this.peleMode) {
      for (const hm of [...this.heatmaps]) this.refreshHeatmap(hm);
    } else if (this.mermaidStarted && this.sig() !== this.signature) {
      this.applySettings(true);
    }
  }

  refreshHeatmap(hm, force = false) {
    try {
      hm.refresh(force);
    } catch (err) {
      C.warn(this, 'heatmap-error', { engine: 'pele', name: err?.name });
    }
  }

  purge({ unknownOnly = false } = {}) {
    let count = 0;
    for (const doc of this.documents()) {
      for (const div of [...doc.body.querySelectorAll('.markdown-preview-view .mermaid,.cm-embed-block .mermaid')]) {
        const known = this.peleMode ? this.handles.has(div) : this.sources.has(div.querySelector('svg')?.id);
        if (unknownOnly && known) continue;
        if (this.peleMode && !unknownOnly) this.handles.get(div)?.destroy?.();
        div.remove();
        count += 1;
      }
    }
    if (!unknownOnly && this.peleMode) {
      for (const handle of [...this.mountedHandles]) {
        handle.destroy();
        if (handle.element?.isConnected) {
          handle.element.remove();
          count += 1;
        }
      }
      this.mountedHandles.clear();
    }
    return count;
  }
}

module.exports = DiagramsPlugin;
module.exports.default = DiagramsPlugin;
