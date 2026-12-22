'use strict';

const { Notice, Plugin, PluginSettingTab, Setting, debounce, loadMermaid, moment, requireApiVersion, setIcon, setTooltip } = require('obsidian');

const { configureI18n, t: translate } = require('../../orbit-core/runtime/i18n');
const { readPluginData, savePluginData, SETTINGS_NOT_SAVED } = require('../../orbit-core/runtime/plugin-data');

const LIVE = Symbol.for('orbit-diagrams.live');
const SVG_NS = 'http://www.w3.org/2000/svg';
const ID_TOKEN = '\0oid\0';
const LAZY_MARGIN = '300px 0px';
const FOLDER_MAP = 'orbit-folders';
const FRONT_MATTER = /^-{3}\s*[\n\r][\s\S]*?[\n\r]-{3}\s*[\n\r]+/;
const BODY_CLASSES = ['', '-theme', '-fit', '-pele', '-full'].map((s) => `orbit-diagrams${s}`);
const DEFAULTS = Object.freeze({ theme: true, fit: true, fullView: true, language: 'zh' });
const SUITE_EVENTS = ['identity:preferences', 'language:changed', 'identity:loaded', 'identity:changed', 'sync:team-settings'];

const WORDS = {
  fullView: ['Full size', '全尺寸'],
  copyImage: ['Copy image', '复制图片'],
  copiedImage: ['Image copied to clipboard', '已复制图片到剪贴板'],
  copyFailed: ['Unable to copy image to clipboard', '无法复制图片到剪贴板'],
  fit: ['Fit', '适应'],
  actual: ['Actual', '原尺寸'],
  zoomIn: ['Zoom in', '放大'],
  zoomOut: ['Zoom out', '缩小'],
  redraw: ['Redraw diagrams', '重绘图表'],
  look: ['Look', '外观'],
  size: ['Size', '尺寸'],
  other: ['Other', '其他'],
  theme: ['Orbit theme', 'Orbit 主题'],
  themeDesc: ['Theme colours and frame.', '跟随主题与边框。'],
  fitName: ['Fit space', '适应空间'],
  fitDesc: ['Scale diagrams to fit.', '按空间缩放图表。'],
  fullViewName: ['Full-size', '全尺寸按钮'],
  fullViewDesc: ['Zoom and pan modal.', '缩放拖动查看。'],
  language: ['Language', '语言'],
  languageDesc: ['UI language.', '界面语言。'],
  languageAuto: ['Auto', '跟随 Obsidian'],
  languageSuite: ['Orbit Identity: %', '跟随 Orbit Identity：%'],
  team: ['Team', '团队'],
  teamTip: ['Orbit Sync', '团队共享'],
  teamIntro: ['Managed by %', '由 % 管理'],
  teamMaintainer: ['Synced by maintainers.', '维护者修改自动同步。'],
  reset: ['Reset', '恢复默认'],
  resetDesc: ['Restore defaults.', '恢复默认项。'],
  resetButton: ['Reset', '恢复'],
  mapUpper: ['Upper', '上层'],
  mapMiddle: ['Middle', '中层'],
  mapAgent: ['Lower (Agent)', '下层（智能体）'],
};

const STRINGS = { en: {}, zh: {} };
for (const [key, [en, zh]] of Object.entries(WORDS)) {
  STRINGS.en[key] = en;
  STRINGS.zh[key] = zh;
}

const frame = () => require('../../orbit-core/runtime/frame');
const winOf = (el) => el?.ownerDocument?.defaultView || window;
const isPeleRenderer = (v) => Boolean(v) && typeof v.mount === 'function' && typeof v.render === 'function';
const peleOf = (m) => (typeof m?.registerExternalDiagrams === 'function' ? null : isPeleRenderer(globalThis.pele) ? globalThis.pele : null);
const distFromView = (r, h) => (!r ? 0 : r.bottom < 0 ? -r.bottom : r.top > h ? r.top - h : 0);

function unquote(str) {
  const text = String(str ?? '').trim();
  return text.length > 1 && text[0] === '"' && text.endsWith('"') ? text.slice(1, -1) : text;
}

function sanitizeSettings(saved) {
  const out = { ...DEFAULTS };
  for (const k of ['theme', 'fit', 'fullView']) if (typeof saved?.[k] === 'boolean') out[k] = saved[k];
  if (/^(auto|en|zh)$/.test(saved?.language)) out.language = saved.language;
  return out;
}

function hashKey(input) {
  const str = String(input ?? '');
  let a = 2166136261;
  let b = 2654435769;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b ^ (code + i), 2246822519);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}-${str.length}`;
}

function lruGet(map, key) {
  const v = map.get(key);
  if (v !== undefined) { map.delete(key); map.set(key, v); }
  return v;
}

function lruSet(map, key, val, limit) {
  map.delete(key);
  map.set(key, val);
  if (map.size > limit) map.delete(map.keys().next().value);
}

function createByteLru() {
  const map = new Map();
  const cache = {
    map, bytes: 0,
    get: (k) => lruGet(map, k)?.value ?? null,
    put(k, value, len) {
      if (!len || len > 4e5) return;
      const old = map.get(k);
      if (old) cache.bytes -= old.len;
      map.delete(k);
      map.set(k, { value, len });
      cache.bytes += len;
      for (const [ek, v] of map) {
        if (cache.bytes <= 4e6) break;
        map.delete(ek);
        cache.bytes -= v.len;
      }
    },
    clear() { map.clear(); cache.bytes = 0; },
  };
  return cache;
}

function parseSvg(doc, html) {
  if (typeof DOMParser === 'undefined' || !doc?.importNode) return null;
  const n = new DOMParser().parseFromString(html, 'text/html').body?.firstElementChild;
  return n ? doc.importNode(n, true) : null;
}

function showErr(el, err) {
  const b = el.ownerDocument.createElement('div');
  b.className = 'pele pele-error';
  b.textContent = String(err?.message || err);
  el.replaceChildren(b);
}

function heatmapSource(text) {
  const head = FRONT_MATTER.exec(text);
  const body = head ? text.slice(head[0].length) : text;
  const first = body.split(/\r?\n/).find((l) => l.trim() && !/^\s*%%/.test(l));
  if (!first || !/^\s*heatmap\b/i.test(first)) return null;
  const title = head ? /^\s*title\s*:\s*(.+?)\s*$/m.exec(head[0])?.[1] : '';
  return { body, title: title ? unquote(title) : '' };
}

function diagnose(plugin, level, event, ms, data) {
  const sink = plugin?.app?.orbitDiagnostics;
  if (!sink || Number(sink.version) < 1 || typeof sink.push !== 'function') return;
  const id = plugin.manifest?.id || 'orbit-diagrams';
  try {
    if (!plugin.diagnosticsAttached && !plugin.unloaded) { sink.attach?.(id); plugin.diagnosticsAttached = sink; }
    sink.push({ plugin: id, build: plugin.manifest?.version, level, event, ms, data });
  } catch {}
}

const warn = (p, ev, data) => diagnose(p, 'warn', `diagrams.${ev}`, undefined, data);
const perf = (p, ev, t0, data) => { const ms = performance.now() - t0; if (ms >= 100) diagnose(p, 'perf', `diagrams.${ev}`, ms, data); };

function releaseDiagnostics(plugin) {
  const sink = plugin.diagnosticsAttached;
  if (!sink) return;
  plugin.diagnosticsAttached = null;
  try { Promise.resolve(sink.detach?.(plugin.manifest?.id || 'orbit-diagrams')).catch(() => {}); } catch {}
}

function peleKey(plugin, text, options) {
  if (options?.math || options?.sanitize || /^\s*click\s/m.test(text)) return null;
  try {
    const key = JSON.stringify(options ?? {}, (_, value) => {
      if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'number' && !Number.isFinite(value)) throw new TypeError();
      if (value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) throw new TypeError();
      return value;
    });
    return hashKey(`p\0${Number(plugin.settings.theme)}\0${key}\0${text}`);
  } catch { return null; }
}

const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < (el.ownerDocument.defaultView?.innerHeight || 0); };

function isPele() {
  if (isPeleRenderer(globalThis.pele)) return true;
  try { return requireApiVersion?.('1.15.0') === true; } catch { return false; }
}

function installPeleWrapper(plugin, pele) {
  plugin.peleOriginal = pele;
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'pele');
  const caps = plugin.peleCapabilities = Object.freeze({
    canMount: typeof pele?.mount === 'function',
    canWrapGlobal: !desc || desc.writable === true || Boolean(desc.set),
  });
  if (!caps.canMount || !caps.canWrapGlobal) {
    warn(plugin, 'pele-capabilities', { caps });
    return false;
  }
  const mount = (el, text, opts) => {
    if (plugin.unloaded) return pele.mount(el, text, opts);
    return new DiagramHandle(plugin, el, text, opts);
  };
  const render = (text, opts) => {
    const key = plugin.unloaded ? null : peleKey(plugin, text, opts);
    if (!key) return pele.render(text, opts);
    const hit = plugin.svgLru.get(key);
    if (hit) return { ...hit, svg: require('./full-view').isolateSvgText(hit.svg) };
    const result = pele.render(text, opts);
    if (typeof result?.svg === 'string' && result.svg) plugin.svgLru.put(key, { ...result }, result.svg.length);
    return result;
  };
  globalThis.pele = plugin.peleWrapped = Object.create(pele, {
    mount: { value: mount, enumerable: true, writable: true, configurable: true },
    render: { value: render, enumerable: true, writable: true, configurable: true },
  });
  return true;
}

function watchPeleGlobal(plugin, arrived) {
  if (Object.getOwnPropertyDescriptor(globalThis, 'pele')) return false;
  const trap = {
    configurable: true,
    enumerable: true,
    get() {},
    set(value) {
      Object.defineProperty(globalThis, 'pele', { value, writable: true, configurable: true, enumerable: true });
      plugin.peleTrap = null;
      try {
        arrived(value);
      } catch (err) {
        warn(plugin, 'pele-capabilities', { name: err?.name });
      }
    },
  };
  try {
    Object.defineProperty(globalThis, 'pele', trap);
  } catch {
    return false;
  }
  plugin.peleTrap = trap;
  return true;
}

class DiagramHandle {
  constructor(plugin, element, text, opts) {
    Object.assign(this, { plugin, element, given: opts || {}, inner: null });
    this.options = this.wrapOpts(opts);
    plugin.handles.get(element)?.destroy();
    if (plugin.deferrable(element)) {
      this.pending = text;
      plugin.defer(this);
    } else {
      this.begin(text);
      if (element.isConnected) plugin.mountedHandles.add(this);
    }
    plugin.handles.set(element, this);
  }

  live() {
    return !this.destroyed && !this.plugin.unloaded && this.element.isConnected
      && this.plugin.handles.get(this.element) === this;
  }

  wrapOpts(opts = {}) {
    const { plugin, element } = this;
    return {
      ...opts,
      onRender(result) {
        try { plugin.decorate(element); } catch (err) { warn(plugin, 'tools-error', { name: err?.name }); }
        opts.onRender?.(result);
      },
    };
  }

  begin(text) {
    const { plugin, element: el } = this;
    const engine = plugin.peleOriginal;
    if (plugin.unloaded) {
      this.heatmap = false;
      this.inner = engine.mount(el, text, this.given);
      this.pending = undefined;
      return;
    }
    const t0 = performance.now();
    const hm = Boolean(heatmapSource(text));
    if (hm) {
      this.inner = new (require('./heatmap').HeatmapMount)(plugin, el, text, this.options);
    } else {
      const opts = plugin.mountOptions(this.options);
      const { onRender, ...drawing } = opts;
      const cacheKey = opts.zoom === false ? peleKey(plugin, text, drawing) : null;
      const hit = cacheKey && plugin.svgLru.get(cacheKey);
      const node = hit && parseSvg(el.ownerDocument, hit.svg);
      if (node) {
        require('./full-view').isolateCopy(node);
        el.replaceChildren(node);
        const result = { ...hit, svg: node.outerHTML || hit.svg };
        onRender?.(result);
        this.inner = {
          source: text,
          result,
          update: (nextText, nextOpts) => {
            this.inner = engine.mount(el, nextText, nextOpts || opts);
          },
          refresh() {},
          destroy() {},
        };
      } else {
        this.inner = engine.mount(el, text, opts);
        const svg = this.inner?.result?.svg;
        if (cacheKey && typeof svg === 'string' && svg) plugin.svgLru.put(cacheKey, { ...this.inner.result }, svg.length);
      }
    }
    this.heatmap = hm;
    this.pending = this.failure = undefined;
    perf(plugin, 'mount', t0, { engine: 'pele', heatmap: hm, lines: text.split('\n').length });
  }

  start() {
    if (!this.live()) return;
    if (this.pending !== undefined) {
      this.plugin.undefer(this);
      try {
        this.begin(this.pending);
      } catch (err) {
        this.inner = null;
        this.pending = undefined;
        this.failure = err;
        warn(this.plugin, 'mount-error', { engine: 'pele', name: err?.name });
        showErr(this.element, err);
      }
    } else if (this.stale) {
      this.plugin.undefer(this);
      this.restyle();
    }
  }

  get result() { return this.inner?.result; }
  get source() { return this.inner ? this.inner.source : this.pending; }
  get error() { return this.inner ? this.inner.error : this.failure; }
  get zoom() { return this.inner?.zoom; }

  update(text, opts) {
    const plugin = this.plugin;
    if (this.destroyed && !plugin.unloaded) return;
    if (opts) {
      this.given = opts;
      this.options = this.wrapOpts(opts);
    }
    if (!this.inner) {
      if (plugin.unloaded) return this.begin(text);
      this.pending = text;
      if (this.failure !== undefined) {
        this.failure = undefined;
        if (plugin.deferrable(this.element)) plugin.defer(this);
        else this.start();
      }
      return;
    }
    if ((this.heatmap && plugin.unloaded) || (!plugin.unloaded && Boolean(heatmapSource(text)) !== this.heatmap)) {
      this.inner.destroy();
      return this.begin(text);
    }
    const nextOpts = this.heatmap
      ? (opts ? this.options : undefined)
      : (plugin.unloaded ? this.given : plugin.mountOptions(this.options));
    this.inner.update(text, nextOpts);
  }

  restyle() {
    if (!this.live() || !this.inner) return;
    this.stale = false;
    if (this.heatmap) this.inner.update(this.source, this.options);
    else this.update(this.source);
  }

  refresh() {
    if (this.destroyed && !this.inner) return;
    if (this.live()) this.plugin.mountedHandles.add(this);
    if (!this.inner) {
      if (this.failure === undefined) {
        if (this.plugin.unloaded) this.begin(this.pending);
        else this.plugin.defer(this);
      }
      return;
    }
    if (this.stale && !this.plugin.unloaded) this.plugin.defer(this);
    this.inner.refresh();
  }

  destroy() {
    this.destroyed = true;
    this.plugin.undefer(this);
    this.plugin.mountedHandles?.delete(this);
    if (this.plugin.handles.get(this.element) === this) this.plugin.handles.delete(this.element);
    const inner = this.inner;
    this.inner = null;
    inner?.destroy();
  }
}

class DiagramsSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl: el, plugin } = this;
    const s = plugin.settings;
    const t = plugin.t();
    const info = plugin.pluginApi('orbit-sync')?.teamSettings?.(plugin.manifest.id);
    const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
    const shared = info?.managed
      ? Object.keys(DEFAULTS).filter((k) => (info.policy !== 'keys' || list(info.keys).includes(k)) && !list(info.local).includes(k))
      : [];
    const team = shared.length ? { shared, editable: info.editable !== false, maintainers: list(info.maintainers) } : null;
    const top = el.scrollTop;
    el.empty();
    if (team) {
      const who = team.maintainers.map((l) => `@${l}`).join(t === STRINGS.zh ? '、' : ', ') || t.team;
      el.createDiv({ cls: 'orbit-diagrams-team-note', text: team.editable ? t.teamMaintainer : t.teamIntro.replace('%', who) });
    }
    const add = (name, desc) => {
      const row = new Setting(el).setName(name);
      return desc ? row.setDesc(desc) : row;
    };
    const mark = (setting, ...keys) => {
      if (!team || !keys.some((k) => team.shared.includes(k))) return setting;
      setTooltip(setting.nameEl.createSpan({ cls: 'orbit-diagrams-team', text: t.team }), t.teamTip);
      if (!team.editable) {
        setting.setDisabled(true);
        setting.settingEl.addClass('orbit-diagrams-locked');
      }
      return setting;
    };
    const save = async (change) => {
      if (plugin.unloaded) return;
      if (plugin.settingsUnreadable) return this.display();
      const prev = plugin.settings;
      const next = plugin.settings = { ...prev, ...change };
      plugin.settingsChanged(prev);
      try {
        const result = await savePluginData(plugin, next);
        if (result === 'changed' && plugin.settings === next) await plugin.onExternalSettingsChange();
      } catch (error) {
        if (plugin.unloaded) return;
        new Notice(error?.code === SETTINGS_NOT_SAVED ? translate(error.message) : translate('The settings were not saved: the settings file could not be written.'));
        if (plugin.settings === next) await plugin.onExternalSettingsChange();
      }
      if (!plugin.unloaded && plugin.settings === next) this.display();
    };
    const toggle = (k, name, desc) => mark(
      add(name, desc).addToggle((c) => c.setValue(s[k]).onChange((v) => save({ [k]: v }))),
      k,
    );

    add(t.look).setHeading();
    toggle('theme', t.theme, t.themeDesc);
    toggle('fullView', t.fullViewName, t.fullViewDesc);
    if (!plugin.peleMode) {
      add(t.size).setHeading();
      toggle('fit', t.fitName, t.fitDesc);
    }
    add(t.other).setHeading();
    const suite = plugin.identityLanguage();
    const names = { auto: t.languageAuto, en: 'English', zh: '简体中文' };
    const lang = add(t.language, suite ? t.languageSuite.replace('%', names[suite]) : t.languageDesc)
      .addDropdown((d) => d.addOptions(names).setValue(suite ?? s.language).setDisabled(Boolean(suite)).onChange((v) => save({ language: v })));
    if (!suite) mark(lang, 'language');
    mark(
      add(t.reset, t.resetDesc).addButton((btn) => {
        btn.buttonEl.classList.add('orbit-diagrams-btn');
        btn.setButtonText(t.resetButton).onClick(() => save(DEFAULTS));
      }),
      ...Object.keys(DEFAULTS),
    );
    el.scrollTop = top;
  }
}

class DiagramsPlugin extends Plugin {
  async onload() {
    configureI18n(() => this.t() === STRINGS.zh ? 'zh' : 'en');
    this.shownWords = this.t();
    this.redrawCmd = this.addCommand({
      id: 'redraw', name: this.shownWords.redraw,
      callback: () => { if (this.settings && !this.unloaded) this.redrawAll(true); },
    });
    const { state, data } = await readPluginData(this);
    if (this.unloaded) return;
    this.settings = sanitizeSettings(data);
    this.settingsUnreadable = state === 'unreadable';
    for (const k of ['sources', 'heatmapTargets', 'watchers', 'deferred', 'lazyObservers', 'folderTexts']) this[k] = new Map();
    for (const k of ['mountedHandles', 'heatmaps', 'queued', 'folderMaps']) this[k] = new Set();
    const svgLru = createByteLru();
    Object.assign(this, {
      handles: new WeakMap(), palettes: new WeakMap(), fontsWatched: new WeakSet(),
      svgLru, renderCache: svgLru.map, styleVersion: 0, themeEpoch: 0, fontEpoch: 0,
      checkRunId: 0, checkQueue: Promise.resolve(), api: { check: (path) => this.check(path) },
      lifetime: new AbortController(), folderRevision: 0, peleMode: isPele(),
    });
    globalThis[LIVE] = this;

    const ws = this.app.workspace;
    const on = (event, fn) => this.registerEvent(ws.on(event, fn));

    this.registerMarkdownCodeBlockProcessor(FOLDER_MAP, (source, el, ctx) => {
      ctx.addChild(new (require('./folder-map').FolderMap)(this, el, source, ctx.sourcePath));
    });

    this.redrawFolderMaps = debounce(() => {
      for (const map of [...this.folderMaps]) map.changed();
    }, 400, true);
    this.register(() => this.redrawFolderMaps.cancel?.());
    on('orbit-split-view:changed', () => this.foldersChanged());
    on('file-menu', (menu, file) => this.handleFileMenu(menu, file));

    this.watch(document);
    on('window-open', (win, opened) => {
      const doc = win?.doc || opened?.document;
      if (doc) this.watch(doc);
    });
    on('window-close', (win, closed) => {
      const doc = win?.doc || closed?.document;
      if (doc) this.unwatch(doc, win?.win || closed);
    });

    if (this.peleMode) on('layout-change', () => this.pruneDeferred());
    else for (const ev of ['layout-change', 'active-leaf-change']) on(ev, () => this.mc().syncWatchers(this));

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

    this.followLanguage();
    this.settingTab = new DiagramsSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
    for (const event of SUITE_EVENTS) on(`orbit-${event}`, () => this.suiteChanged());

    if (this.peleMode) {
      const pele = globalThis.pele;
      if (pele !== undefined) this.attachPele(pele);
      else if (!watchPeleGlobal(this, (value) => this.attachPele(value))) this.loadRenderer();
    } else {
      this.loadRenderer();
    }
    ws.onLayoutReady(() => this.startAfterLayout());
  }

  onunload() {
    this.unloaded = true;
    if (globalThis[LIVE] === this) delete globalThis[LIVE];
    this.lifetime?.abort();
    this.restyles?.abort();
    for (const map of this.folderMaps || []) map.onunload?.();
    this.cancelQueuedFrame?.();
    this.cancelThemeFrame?.();
    if (this.peleMode) {
      if (this.peleTrap) {
        const trap = this.peleTrap;
        this.peleTrap = null;
        if (Object.getOwnPropertyDescriptor(globalThis, 'pele')?.set === trap.set) delete globalThis.pele;
      }
      if (this.peleWrapped && globalThis.pele === this.peleWrapped) globalThis.pele = this.peleOriginal;
      for (const hm of [...this.heatmaps]) hm.destroy();
    } else if (this.mermaidStarted) {
      if (this.mermaid.render === this.wrappedRender) this.mermaid.render = this.originalRender;
      this.mermaid.initialize(this.mc().obsidianConfig());
    }
    for (const obs of this.lazyObservers?.values() || []) obs.disconnect();
    this.deferred?.clear();
    this.sources?.clear();
    this.heatmapTargets?.clear();
    if (this.heatmapParses) this.heatmapParses.length = 0;
    this.svgLru?.clear();
    this.checkCache?.clear();
    if (!this.peleMode && this.watchers?.size) {
      for (const state of this.watchers.values()) this.mc().stopWatch(state);
    }
    this.watchers?.clear();
    for (const doc of this.documents()) {
      for (const cls of BODY_CLASSES) doc.body.removeClass(cls);
    }
    releaseDiagnostics(this);
    if (this.peleWrapped || this.mermaidStarted) {
      this.purge();
      this.app.workspace.trigger('post-processor-change');
    }
  }

  mc() { return (this._mc ||= require('./mermaid-config')); }
  pluginApi(id) { try { return this.app.plugins?.plugins?.[id]?.api ?? null; } catch { return null; } }
  claim() { if (!this.unloaded && this.purge({ unknownOnly: true })) this.app.workspace.trigger('post-processor-change'); }
  scan(root) { for (const div of root?.getElementsByClassName?.('mermaid') || []) this.queue(div); }
  sig() { return JSON.stringify([this.paletteFor(document).palette, this.settings.theme, this.settings.fit]); }
  attachPele(pele) { if (!this.unloaded && !this.peleOriginal && installPeleWrapper(this, pele) && this.layoutStarted) this.claim(); }
  foldersChanged() { this.folderRevision += 1; this.redrawFolderMaps(); }
  folderMapError() {
    const key = 'The folder map could not be drawn; the note is unchanged.';
    return this.t() === STRINGS.zh ? require('../../orbit-core/locales/shared/diagrams')[key] : key;
  }
  folderMapText(src) { return require('./folder-map').folderMapTextFor(this, src); }
  check(path) { return require('./folder-map').runCheck(this, path); }

  watchFonts(doc) {
    const fonts = doc?.fonts;
    if (!fonts || fonts.status !== 'loading' || this.fontsWatched.has(doc)) return;
    this.fontsWatched.add(doc);
    Promise.resolve(fonts.ready).then(() => {
      this.fontsWatched.delete(doc);
      if (this.unloaded) return;
      this.fontEpoch += 1;
      require('./heatmap').forgetTextWidths();
      for (const hm of [...this.heatmaps]) if (hm.element.ownerDocument === doc) this.refreshHeatmap(hm, true);
    }).catch(() => this.fontsWatched.delete(doc));
  }

  loadRenderer() {
    return (this.rendererLoad ||= this.startRenderer().catch((err) => {
      warn(this, 'renderer-error', { name: err?.name });
      return false;
    }));
  }

  async startRenderer() {
    if (this.peleMode && this.peleOriginal) return true;
    const mermaid = await loadMermaid();
    if (this.unloaded) return false;
    this.mermaid = mermaid;
    const pele = peleOf(mermaid);
    if (this.peleMode) {
      if (!this.peleOriginal && pele) this.attachPele(pele);
      if (!this.peleOriginal) warn(this, 'renderer-mismatch', { engine: 'pele' });
      return Boolean(this.peleOriginal);
    }
    if (pele || typeof mermaid?.registerExternalDiagrams !== 'function') {
      warn(this, 'renderer-mismatch', { engine: 'mermaid' });
      return false;
    }
    const mc = this.mc();
    mc.patchRender(this);
    mermaid.registerExternalDiagrams([require('./heatmap').heatmapDefinition()]);
    this.mermaidStarted = true;
    this.applySettings(false);
    if (this.layoutStarted) {
      mc.syncWatchers(this);
      this.purge({ unknownOnly: true });
    }
    this.registerMarkdownPostProcessor(require('../../orbit-core/runtime/post-processor').guardedPostProcessor(this.app, this.manifest?.id || 'orbit-diagrams', (el) => {
      if (this.unloaded) return;
      if (el.classList?.contains('mermaid')) this.queue(el);
      this.scan(el);
    }));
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
      if (!this.peleMode) this.mc().syncWatchers(this);
      this.claim();
    }
  }

  t() {
    const ch = this.settings?.language ?? DEFAULTS.language;
    return STRINGS[this.identityLanguage() ?? (ch === 'auto' ? (moment.locale().startsWith('zh') ? 'zh' : 'en') : ch)] || STRINGS.en;
  }

  identityLanguage() {
    const l = this.pluginApi('orbit-identity')?.preferences?.()?.language;
    return typeof l === 'string' && l ? (/^zh/i.test(l) ? 'zh' : 'en') : null;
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
    if (this.redrawCmd) this.redrawCmd.name = (this.manifest?.name ? `${this.manifest.name}: ` : '') + words.redraw;
    for (const doc of this.documents()) {
      for (const btn of doc.body.querySelectorAll('.orbit-diagrams-tools button')) {
        btn.setAttribute('aria-label', btn.getAttribute('data-action') === 'copy' ? words.copyImage : words.fullView);
      }
    }
    for (const map of [...(this.folderMaps || [])]) map.changed();
    return true;
  }

  settingsChanged(before) {
    const redraw = !before || before.theme !== this.settings.theme || (!this.peleMode && before.fit !== this.settings.fit);
    this.applySettings(redraw);
    if (!redraw) {
      for (const doc of this.documents()) {
        if (this.peleMode) {
          for (const div of doc.body.getElementsByClassName('mermaid')) this.decorate(div);
        } else {
          this.scan(doc.body);
        }
      }
    }
    this.followLanguage();
  }

  async onExternalSettingsChange() {
    if (this.unloaded || !this.settings) return;
    const { state, data } = await readPluginData(this);
    if (this.unloaded) return;
    this.settingsUnreadable = state === 'unreadable';
    if (this.settingsUnreadable) return;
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
    BODY_CLASSES.forEach((cls, idx) => doc.body.toggleClass(cls, flags[idx]));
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
      this.sources.clear();
      this.svgLru.clear();
      const mc = this.mc();
      this.mermaid.initialize(this.settings.theme ? mc.mermaidConfig(this.paletteFor(document).palette) : mc.obsidianConfig());
    }
    if (redraw) this.redrawAll(true);
  }

  mountOptions(opts = {}) {
    if (!this.settings.theme) return opts;
    return { ...opts, fontSize: opts.fontSize ?? 14, config: { ...opts.config, sequence: { mirrorActors: false, ...opts.config?.sequence } } };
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
    this.mountedHandles.add(handle);
    const win = winOf(el);
    let obs = this.lazyObservers.get(win);
    if (!obs) {
      obs = new win.IntersectionObserver((entries) => this.cameNear(win, entries), { rootMargin: LAZY_MARGIN });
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
      if (entry.isIntersecting) near.set(handle, distFromView(entry.boundingClientRect, height));
      else near.delete(handle);
    }
    if (near.size) this.inSlices(win, [...near].sort((a, b) => a[1] - b[1]).map(([h]) => h), (h) => {
      if (this.deferred.get(h.element) === h && winOf(h.element) === win) h.start();
    });
  }

  inSlices(win, handles, step, signal = this.lifetime.signal) {
    if (this.unloaded || !handles.length) return Promise.resolve();
    const fail = (err) => warn(this, 'mount-error', { engine: 'pele', name: err?.name });
    return frame().sliceWork(handles, (h) => { try { step(h); } catch (err) { fail(err); } }, { win, signal }).catch(fail);
  }

  pruneSoon() {
    if (this.pruneQueued || this.unloaded) return;
    this.pruneQueued = true;
    frame().frameScheduler(window).task(() => { this.pruneQueued = false; this.pruneDeferred(); }, { priority: 'background', signal: this.lifetime.signal })
      .catch((err) => { if (err?.name !== 'AbortError') warn(this, 'mount-error', { engine: 'pele', name: err?.name }); })
      .finally(() => { this.pruneQueued = false; });
  }

  pruneDeferred() {
    for (const [el, handle] of [...this.deferred]) if (!el.isConnected) this.undefer(handle);
    for (const h of [...this.mountedHandles]) {
      if (this.deferred.has(h.element) || h.element?.isConnected) continue;
      if (h.heatmap) h.inner?.park();
      this.mountedHandles.delete(h);
    }
  }

  undefer(handle) {
    if (this.deferred.get(handle.element) !== handle) return;
    this.deferred.delete(handle.element);
    this.lazyObservers.get(winOf(handle.element))?.unobserve(handle.element);
  }

  paletteFor(doc) {
    const cached = this.palettes.get(doc);
    if (cached?.epoch === this.themeEpoch) return cached;
    const { readTheme, buildPalette } = require('./heatmap');
    const palette = buildPalette(readTheme(doc));
    const entry = { epoch: this.themeEpoch, palette, key: JSON.stringify(palette) };
    this.palettes.set(doc, entry);
    return entry;
  }

  drawHeatmap(model, id) {
    const target = this.heatmapTargets.get(id);
    for (const doc of target?.doc ? [target.doc, ...this.documents()] : this.documents()) {
      const svg = doc.getElementById(id);
      if (svg) return require('./heatmap').drawHeatmap(model, svg, this.paletteFor(doc).palette, target?.width || 640);
    }
  }

  watch(doc) {
    if (this.watchers.has(doc)) return;
    this.markBody(doc);
    if (this.peleMode) this.watchers.set(doc, null);
    else this.mc().watchDoc(this, doc);
  }

  unwatch(doc, win) {
    if (this.cancelQueuedFrame && this.queuedFrameWindow === win) {
      this.cancelQueuedFrame();
      this.flushOnFrameOf(window);
    }
    if (!this.peleMode) this.mc().stopWatch(this.watchers.get(doc));
    this.watchers.delete(doc);
    this.lazyObservers.get(win)?.disconnect();
    this.lazyObservers.delete(win);
    for (const el of [...this.deferred.keys()]) if (el.ownerDocument === doc) this.deferred.delete(el);
    for (const hm of [...this.heatmaps]) if (hm.element?.ownerDocument === doc) hm.park();
    for (const h of [...this.mountedHandles]) if (h.element?.ownerDocument === doc) this.mountedHandles.delete(h);
  }

  queue(div) {
    if (this.unloaded || div.parentElement === div.ownerDocument.body || div.classList.contains('orbit-diagrams-temp')) return;
    if (!this.peleMode && this.watchers.has(div.ownerDocument)) {
      const mc = this.mc();
      const container = div.closest?.(mc.SCOPED);
      if (container) mc.observeContainer(this, div.ownerDocument, this.watchers.get(div.ownerDocument), container);
    }
    this.queued.add(div);
    if (!this.cancelQueuedFrame) this.flushOnFrameOf(winOf(div));
  }

  flushOnFrameOf(win) {
    this.queuedFrameWindow = win;
    this.cancelQueuedFrame = frame().nextFrame(win, () => {
      this.cancelQueuedFrame = this.queuedFrameWindow = null;
      const list = [...this.queued].filter((el) => el.isConnected);
      this.queued.clear();
      if (this.peleMode) for (const el of list) this.decorate(el);
      else this.layoutAll(list);
    });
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
        require('./full-view').isolateIds(svg, svg.id);
      }
      this.syncTools(div, true);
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

  handleFileMenu(menu, file) {
    if (this.unloaded || !file?.extension) return;
    const ext = String(file.extension).toLowerCase();
    if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'md') return;
    const clip = require('../../orbit-core/ui/image-clipboard');
    const doc = menu?.dom?.ownerDocument || document;
    clip.patchImageCopyMenu(menu, file, {
      doc,
      win: doc.defaultView || window,
      onCopied: () => new Notice(this.t().copiedImage),
      onFailed: () => new Notice(this.t().copyFailed),
    });
  }

  copyDiagram(svg) {
    if (this.unloaded || !svg) return Promise.resolve(false);
    const clip = require('../../orbit-core/ui/image-clipboard');
    const doc = svg.ownerDocument || document;
    return clip.copySvgElement(svg, {
      doc,
      win: winOf(svg),
      onCopied: () => new Notice(this.t().copiedImage),
      onFailed: () => new Notice(this.t().copyFailed),
    });
  }

  iconBtn(parent, cls, icon, label, onClick) {
    const btn = parent.createEl('button', { cls, attr: { type: 'button', 'aria-label': label } });
    setIcon(btn, icon);
    btn.addEventListener('click', onClick);
    return btn;
  }

  syncTools(div, hasSvg) {
    if (!hasSvg) return div.querySelector(':scope > .orbit-diagrams-tools')?.remove();
    let tools = div.querySelector(':scope > .orbit-diagrams-tools');
    if (!tools) {
      tools = div.createDiv({ cls: 'orbit-diagrams-tools' });
      for (const event of ['pointerdown', 'dblclick']) tools.addEventListener(event, (e) => e.stopPropagation());
    }
    const stopMouse = (event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (!tools.querySelector('[data-action="copy"]')) {
      const copy = this.iconBtn(tools, 'orbit-diagrams-icon-btn mod-small', 'copy', this.t().copyImage, (event) => {
        stopMouse(event);
        const svg = div.querySelector(':scope > svg');
        if (svg) void this.copyDiagram(svg);
      });
      copy.setAttribute('data-action', 'copy');
      copy.addEventListener('mousedown', stopMouse);
    }
    const existingFull = tools.querySelector('[data-action="full"]');
    if (this.settings.fullView && !existingFull) {
      const open = this.iconBtn(tools, 'orbit-diagrams-icon-btn mod-small', 'maximize-2', this.t().fullView, (event) => {
        stopMouse(event);
        const svg = div.querySelector(':scope > svg');
        if (svg) new (require('./full-view').FullView)(this, svg).open();
      });
      open.setAttribute('data-action', 'full');
      open.addEventListener('mousedown', stopMouse);
    } else if (!this.settings.fullView && existingFull) {
      existingFull.remove();
    }
  }

  redrawAll(all) {
    if (this.peleMode) return this.restyleAll(all);
    if (this.purge() || all) this.app.workspace.trigger('post-processor-change');
  }

  restyleAll(all) {
    this.styleVersion += 1;
    if (this.unloaded) return;
    const run = (this.restyles ||= frame().createRenderRun()).begin();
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
        this.mountedHandles.add(handle);
        if (this.deferrable(div) && !onScreen(div)) {
          handle.stale = true;
          this.defer(handle);
          continue;
        }
        const win = winOf(div);
        if (!now.has(win)) now.set(win, []);
        now.get(win).push(handle);
      }
    }
    for (const [win, handles] of now) this.inSlices(win, handles, (handle) => {
      if (this.mountedHandles.has(handle) && winOf(handle.element) === win) handle.restyle();
    }, run.signal);
    if (unknown && this.peleWrapped) this.claim();
  }

  refreshTheme() {
    if (this.unloaded) return;
    if (this.peleMode) for (const hm of [...this.heatmaps]) this.refreshHeatmap(hm);
    else if (this.mermaidStarted && this.sig() !== this.signature) this.applySettings(true);
  }

  refreshHeatmap(hm, force = false) {
    try { hm.refresh(force); } catch (err) { warn(this, 'heatmap-error', { engine: 'pele', name: err?.name }); }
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

DiagramsPlugin.C = {
  LIVE, SVG_NS, ID_TOKEN, LAZY_MARGIN, FOLDER_MAP, FRONT_MATTER,
  winOf, unquote, hashKey, lruGet, lruSet, parseSvg, showErr, heatmapSource, diagnose, warn, perf,
};
DiagramsPlugin.DiagramsSettingTab = DiagramsSettingTab;
DiagramsPlugin.DiagramHandle = DiagramHandle;
module.exports = DiagramsPlugin;
module.exports.default = DiagramsPlugin;
