'use strict';

const { FONT_SIZE, MIN_CHART, REDRAW_SHIFT, SVG_NS, ZOOM_STYLES, SLOW_MS, diagnose } = require('./constants');
const { FRONT_MATTER } = require('./width');
const { unquote, parseHeatmap, svgEl, drawHeatmap, forgetTextWidths } = require('./heatmap');

const PELE_GLOBAL_NAME = 'pele';

function isPeleRenderer(value) {
  return Boolean(value) && typeof value.mount === 'function' && typeof value.render === 'function';
}

function peleOf(mermaid) {
  if (typeof mermaid?.registerExternalDiagrams === 'function') return null;
  const pele = globalThis[PELE_GLOBAL_NAME];
  return isPeleRenderer(pele) ? pele : null;
}

function probePeleCapabilities(pele) {
  if (!pele) return null;
  const desc = Object.getOwnPropertyDescriptor(globalThis, PELE_GLOBAL_NAME);
  const canWrapGlobal = !desc || desc.writable === true || Boolean(desc.set);
  return Object.freeze({
    canMount: typeof pele.mount === 'function',
    canWrapGlobal,
  });
}

function installPeleWrapper(plugin, pele) {
  plugin.peleOriginal = pele;
  const caps = probePeleCapabilities(pele);
  plugin.peleCapabilities = caps;
  if (!caps?.canMount || !caps.canWrapGlobal) {
    diagnose(plugin, 'warn', 'diagrams.pele-capabilities', undefined, { caps });
    return false;
  }
  const mount = function mount(element, text, options) {
    if (plugin.unloaded) return pele.mount(element, text, options);
    const handle = new DiagramHandle(plugin, element, text, options);
    plugin.handles.set(element, handle);
    return handle;
  };
  plugin.peleWrapped = Object.create(pele, {
    mount: { value: mount, enumerable: true, writable: true, configurable: true },
  });
  globalThis.pele = plugin.peleWrapped;
  return true;
}

function watchPeleGlobal(plugin, arrived) {
  if (Object.getOwnPropertyDescriptor(globalThis, PELE_GLOBAL_NAME)) return false;
  const trap = {
    configurable: true,
    enumerable: true,
    get() { return undefined; },
    set(value) {
      Object.defineProperty(globalThis, PELE_GLOBAL_NAME, { value, writable: true, configurable: true, enumerable: true });
      plugin.peleTrap = null;
      try {
        arrived(value);
      } catch (error) {
        diagnose(plugin, 'warn', 'diagrams.pele-capabilities', undefined, { name: error?.name });
      }
    },
  };
  try {
    Object.defineProperty(globalThis, PELE_GLOBAL_NAME, trap);
  } catch {
    return false;
  }
  plugin.peleTrap = trap;
  return true;
}

function unwatchPeleGlobal(plugin) {
  const trap = plugin.peleTrap;
  if (!trap) return;
  plugin.peleTrap = null;
  if (Object.getOwnPropertyDescriptor(globalThis, PELE_GLOBAL_NAME)?.set === trap.set) delete globalThis[PELE_GLOBAL_NAME];
}

function uninstallPeleWrapper(plugin) {
  unwatchPeleGlobal(plugin);
  if (plugin.peleWrapped && globalThis.pele === plugin.peleWrapped) {
    globalThis.pele = plugin.peleOriginal;
  }
  for (const heatmap of [...plugin.heatmaps]) heatmap.destroy();
}

function peleResetCopySvg(svg, sourceSvg) {
  const w = parseFloat(sourceSvg.getAttribute('width'));
  const h = parseFloat(sourceSvg.getAttribute('height'));
  const size = { w: w || sourceSvg.clientWidth, h: h || sourceSvg.clientHeight };
  svg.setAttribute('viewBox', `0 0 ${size.w} ${size.h}`);
  for (const name of ZOOM_STYLES) svg.style.removeProperty(name);
  svg.removeAttribute('tabindex');
  return size;
}

function withDefaults(defaults, config) {
  if (!config || typeof config !== 'object') return defaults;
  const merged = { ...defaults, ...config };
  for (const [key, value] of Object.entries(defaults)) {
    const own = config[key];
    if (own && typeof own === 'object' && !Array.isArray(own)) merged[key] = { ...value, ...own };
  }
  return merged;
}

function heatmapSource(text) {
  const head = FRONT_MATTER.exec(text);
  const body = head ? text.slice(head[0].length) : text;
  const first = body.split(/\r?\n/).find((line) => line.trim() && !/^\s*%%/.test(line));
  if (!first || !/^\s*heatmap\b/i.test(first)) return null;
  const title = head ? /^\s*title\s*:\s*(.+?)\s*$/m.exec(head[0])?.[1] : '';
  return { body, title: title ? unquote(title) : '' };
}

function parseHeatmapSource(text) {
  const found = heatmapSource(text);
  if (!found) throw new Error('Heatmap line 1: expected "heatmap".');
  const model = parseHeatmap(found.body);
  if (found.title && !model.title) model.title = found.title;
  return model;
}

function peleErrorText(error) {
  const lines = String(error?.message || error).split('\n').map((line) => line.trim()).filter(Boolean);
  const reason = lines.slice(1).find((line) => /^Expecting\b/.test(line));
  return reason ? `${lines[0]} ${reason}` : lines[0] || 'Unknown error';
}

function roomOf(element) {
  const style = (element.ownerDocument?.defaultView || globalThis.window || globalThis).getComputedStyle(element);
  const width = element.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
  return width > 0 ? width : 0;
}

let heatmapCount = 0;

function showMountError(element, error) {
  const box = element.ownerDocument.createElement('div');
  box.className = 'pele pele-error';
  box.setAttribute('style', 'margin:0;font-size:0.8em;font-family:var(--pele-font-mono,monospace);color:var(--pele-error,#e45756);white-space:pre-wrap;');
  box.textContent = String(error?.message || error);
  element.replaceChildren(box);
}

class HeatmapMount {
  constructor(plugin, element, text, options) {
    this.plugin = plugin;
    this.element = element;
    this.source = text;
    this.options = options || {};
    this.result = undefined;
    this.error = undefined;
    this.zoom = undefined;
    this.drawn = null;
    this.id = `orbit-heatmap-${++heatmapCount}`;
    this.observe();
    this.draw();
    if (!this.parked && !this.destroyed) plugin.heatmaps.add(this);
    const fonts = element.ownerDocument?.fonts;
    if (fonts?.status === 'loading') fonts.ready.then(() => { forgetTextWidths(); this.refresh(true); });
  }

  observe() {
    if (this.plugin.unloaded) return;
    const win = this.element.ownerDocument?.defaultView || window;
    if (this.parked) { this.parked = false; this.plugin.heatmaps.add(this); }
    if (win === this.win || !win.ResizeObserver) return;
    this.observer?.disconnect();
    this.win = win;
    this.observer = new win.ResizeObserver((entries) => {
      if (this.element.isConnected) this.refresh(false, entries?.[entries.length - 1]?.contentRect?.width);
      else this.park();
    });
    this.observer.observe(this.element);
  }

  park() {
    this.observer?.disconnect();
    this.observer = null;
    this.win = null;
    this.parked = true;
    this.plugin.heatmaps.delete(this);
  }

  draw() {
    if (this.destroyed) return;
    const width = roomOf(this.element);
    if (!width) { this.drawn = null; return; }
    const doc = this.element.ownerDocument;
    const started = performance.now();
    const { palette, key } = this.plugin.paletteFor(doc);
    let model;
    try {
      model = parseHeatmapSource(this.source);
    } catch (error) {
      this.fail(error);
      return;
    }
    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.id = this.id;
    svg.setAttribute('class', 'pele orbit-heatmap-chart');
    svg.setAttribute('role', 'img');
    if (model.accTitle || model.title) svg.setAttribute('aria-label', model.accTitle || model.title);
    try {
      drawHeatmap(model, svg, palette, Math.max(MIN_CHART, width));
    } catch (error) {
      this.fail(error);
      return;
    }
    if (model.accDescr) svgEl(svg, 'desc', {}, model.accDescr);
    svg.style.maxWidth = '100%';
    svg.style.height = 'auto';
    this.element.replaceChildren(svg);
    this.error = undefined;
    this.drawn = { width, palette: key };
    const result = { width: Number(svg.getAttribute('width')), height: Number(svg.getAttribute('height')), type: 'heatmap', mermaidType: 'heatmap', links: [] };
    Object.defineProperty(result, 'svg', { enumerable: true, configurable: true, get: () => svg.outerHTML });
    this.result = result;
    this.options.onRender?.(this.result);
    const ms = performance.now() - started;
    if (ms >= SLOW_MS) diagnose(this.plugin, 'perf', 'diagrams.heatmap', ms, { rows: model.rows?.length, columns: model.columns?.length });
  }

  fail(error) {
    diagnose(this.plugin, 'warn', 'diagrams.heatmap-error', undefined, { engine: 'pele' });
    this.error = error;
    this.drawn = null;
    showMountError(this.element, error);
    this.options.onError?.(error);
  }

  refresh(force = false, measuredWidth = undefined) {
    if (this.destroyed || this.plugin.unloaded) return;
    if (!this.element.isConnected) { this.park(); return; }
    this.observe();
    const width = Number.isFinite(measuredWidth) ? measuredWidth : roomOf(this.element);
    if (!width) return;
    if (force || (!this.drawn && this.error === undefined)) { this.draw(); return; }
    if (!this.drawn) return;
    const { key } = this.plugin.paletteFor(this.element.ownerDocument);
    if (Math.abs(width - this.drawn.width) / this.drawn.width > REDRAW_SHIFT || key !== this.drawn.palette) this.draw();
  }

  update(text, options) {
    if (options) this.options = options;
    if (text === this.source && this.drawn && !options) return;
    this.source = text;
    this.draw();
  }

  destroy() {
    this.destroyed = true;
    this.observer?.disconnect();
    this.plugin.heatmaps.delete(this);
  }
}

class DiagramHandle {
  constructor(plugin, element, text, options) {
    this.plugin = plugin;
    this.element = element;
    this.given = options || {};
    this.options = plugin.withTools(element, this.given);
    this.inner = null;
    if (plugin.deferrable(element)) {
      this.pending = text;
      plugin.defer(this);
    } else {
      this.begin(text);
    }
  }

  begin(text) {
    const engine = this.plugin.peleOriginal;
    if (this.plugin.unloaded) {
      this.heatmap = false;
      this.inner = engine.mount(this.element, text, this.given);
      this.pending = undefined;
      return;
    }
    const started = performance.now();
    const heatmap = Boolean(heatmapSource(text));
    this.inner = heatmap
      ? new HeatmapMount(this.plugin, this.element, text, this.options)
      : engine.mount(this.element, text, this.plugin.mountOptions(this.options));
    this.heatmap = heatmap;
    this.pending = undefined;
    this.failure = undefined;
    const ms = performance.now() - started;
    if (ms >= SLOW_MS) diagnose(this.plugin, 'perf', 'diagrams.mount', ms, { engine: 'pele', heatmap: this.heatmap, lines: text.split('\n').length });
  }

  start() {
    if (this.destroyed) return;
    if (this.pending !== undefined) {
      this.plugin.undefer(this);
      const text = this.pending;
      try {
        this.begin(text);
      } catch (error) {
        this.fail(error);
      }
      return;
    }
    if (this.stale) {
      this.plugin.undefer(this);
      this.restyle();
    }
  }

  fail(error) {
    this.inner = null;
    this.pending = undefined;
    this.failure = error;
    diagnose(this.plugin, 'warn', 'diagrams.mount-error', undefined, { engine: 'pele', name: error?.name });
    showMountError(this.element, error);
  }

  get result() { return this.inner?.result; }
  get source() { return this.inner ? this.inner.source : this.pending; }
  get error() { return this.inner ? this.inner.error : this.failure; }
  get zoom() { return this.inner?.zoom; }

  update(text, options) {
    if (options) { this.given = options; this.options = this.plugin.withTools(this.element, options); }
    if (!this.inner) {
      this.pending = text;
      if (this.failure !== undefined) {
        this.failure = undefined;
        if (this.plugin.deferrable(this.element)) this.plugin.defer(this);
        else this.start();
      }
      return;
    }
    if (this.heatmap && this.plugin.unloaded) {
      this.inner.destroy();
      this.begin(text);
    } else if (!this.plugin.unloaded && Boolean(heatmapSource(text)) !== this.heatmap) {
      this.inner.destroy();
      this.begin(text);
    } else if (this.heatmap) {
      this.inner.update(text, options ? this.options : undefined);
    } else {
      this.inner.update(text, this.plugin.unloaded ? this.given : this.plugin.mountOptions(this.options));
    }
  }

  restyle() {
    this.stale = false;
    if (!this.inner) return;
    if (this.heatmap) this.inner.update(this.source, this.options);
    else this.update(this.source);
  }

  refresh() {
    if (!this.inner) {
      if (this.failure !== undefined) return;
      if (this.plugin.unloaded) this.start();
      else this.plugin.defer(this);
      return;
    }
    if (this.stale && !this.plugin.unloaded) this.plugin.defer(this);
    this.inner.refresh();
  }

  destroy() {
    this.destroyed = true;
    this.plugin.undefer(this);
    this.inner?.destroy();
  }
}

module.exports = {
  PELE_GLOBAL_NAME,
  isPeleRenderer,
  peleOf,
  probePeleCapabilities,
  installPeleWrapper,
  watchPeleGlobal,
  unwatchPeleGlobal,
  uninstallPeleWrapper,
  peleResetCopySvg,
  withDefaults,
  heatmapSource,
  parseHeatmapSource,
  peleErrorText,
  roomOf,
  HeatmapMount,
  DiagramHandle,
};
