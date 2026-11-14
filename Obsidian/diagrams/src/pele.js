'use strict';

const { FONT_SIZE, MIN_CHART, REDRAW_SHIFT, SVG_NS, ZOOM_STYLES, SLOW_MS, diagnose } = require('./constants');
const { FRONT_MATTER } = require('./width');
const { unquote, parseHeatmap, svgEl, drawHeatmap } = require('./heatmap');

// The Pele renderer while Obsidian draws diagrams with it (1.15 and later), else null. Obsidian
// loads Pele as the global `pele`, and loadMermaid() then gives a small Mermaid-like shim around
// it; Mermaid's own build (Obsidian 1.14) has registerExternalDiagrams, which the shim lacks.
function peleOf(mermaid) {
  if (typeof mermaid?.registerExternalDiagrams === 'function') return null;
  const pele = globalThis.pele;
  return pele && typeof pele.mount === 'function' && typeof pele.render === 'function' ? pele : null;
}

// Capability fence for Pele host globals so unexpected Obsidian updates fail safely instead of crashing.
function probePeleCapabilities(pele) {
  if (!pele) return null;
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'pele');
  const canWrapGlobal = !desc || (desc.configurable !== false && desc.writable !== false) || Boolean(desc.set);
  return Object.freeze({
    canMount: typeof pele.mount === 'function',
    canRender: typeof pele.render === 'function',
    canWrapGlobal,
    autoFit: true,
    hasHandleLifecycle: true,
  });
}

function installPeleWrapper(plugin, pele) {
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
  plugin.peleOriginal = pele;
  plugin.peleWrapped = Object.create(pele, {
    mount: { value: mount, enumerable: true, writable: true, configurable: true },
  });
  globalThis.pele = plugin.peleWrapped;
  return true;
}

function uninstallPeleWrapper(plugin) {
  // Another plugin may have wrapped Pele after this one; then its copy stays and this mount
  // passes every call straight through.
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

// Mermaid settings over defaults: a section that both name is merged, the given values first.
function withDefaults(defaults, config) {
  if (!config || typeof config !== 'object') return defaults;
  const merged = { ...defaults, ...config };
  for (const [key, value] of Object.entries(defaults)) {
    const own = config[key];
    if (own && typeof own === 'object' && !Array.isArray(own)) merged[key] = { ...value, ...own };
  }
  return merged;
}

// A heatmap block's lines after its front matter, with the front matter's title; null for any
// other diagram. Pele does not know the type, so the plugin draws it.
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

// A Pele error in one line: where it is and what was expected. Its message repeats the source
// line with a caret under it, which the report leaves out.
function peleErrorText(error) {
  const lines = String(error?.message || error).split('\n').map((line) => line.trim()).filter(Boolean);
  const reason = lines.slice(1).find((line) => /^Expecting\b/.test(line));
  return reason ? `${lines[0]} ${reason}` : lines[0] || 'Unknown error';
}

// The width inside an element's padding; 0 while it has none.
function roomOf(element) {
  const style = (element.ownerDocument?.defaultView || window).getComputedStyle(element);
  const width = element.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
  return width > 0 ? width : 0;
}

let heatmapCount = 0;

// A heatmap block while Pele draws the other diagrams. It offers Obsidian what Pele's mount offers
// (result, source, error, zoom, update, refresh, destroy), is drawn for the element's width, and
// is drawn again when that width changes noticeably or the theme's colours change.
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
    plugin.heatmaps.add(this);
    this.observe();
    this.draw();
    const fonts = element.ownerDocument?.fonts;
    if (fonts?.status === 'loading') fonts.ready.then(() => this.refresh(true));
  }

  // Watched from the window the element is in now: a popout window reports only its own resizes. A heatmap whose
  // element left the page (a closed note, a section Reading view set aside) is parked: no observer, and the plugin
  // no longer holds it, so a closed note's drawing can be freed. Obsidian calls refresh() when the element is shown
  // again, which watches it again.
  observe() {
    if (this.plugin.unloaded) return;
    const win = this.element.ownerDocument?.defaultView || window;
    if (this.parked) { this.parked = false; this.plugin.heatmaps.add(this); }
    if (win === this.win || !win.ResizeObserver) return;
    this.observer?.disconnect();
    this.win = win;
    this.observer = new win.ResizeObserver(() => {
      if (this.element.isConnected) this.refresh();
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
    // A hidden block is drawn once it is shown.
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
    drawHeatmap(model, svg, palette, Math.max(MIN_CHART, width));
    if (model.accDescr) svgEl(svg, 'desc', {}, model.accDescr);
    svg.style.maxWidth = '100%';
    svg.style.height = 'auto';
    this.element.replaceChildren(svg);
    this.error = undefined;
    this.drawn = { width, palette: key };
    // Pele's result holds the drawing as text; it is made only when someone reads it.
    const result = { width: Number(svg.getAttribute('width')), height: Number(svg.getAttribute('height')), type: 'heatmap', mermaidType: 'heatmap', links: [] };
    Object.defineProperty(result, 'svg', { enumerable: true, configurable: true, get: () => svg.outerHTML });
    this.result = result;
    this.options.onRender?.(this.result);
    const ms = performance.now() - started;
    if (ms >= SLOW_MS) diagnose(this.plugin, 'perf', 'diagrams.heatmap', ms, { rows: model.rows?.length, columns: model.columns?.length });
  }

  // The error in place of the drawing, as Pele shows one.
  fail(error) {
    diagnose(this.plugin, 'warn', 'diagrams.heatmap-error', undefined, { engine: 'pele' });
    this.error = error;
    this.drawn = null;
    const box = this.element.ownerDocument.createElement('div');
    box.className = 'pele pele-error';
    box.setAttribute('style', 'margin:0;font-size:0.8em;font-family:var(--pele-font-mono,monospace);color:var(--pele-error,#e45756);white-space:pre-wrap;');
    box.textContent = String(error?.message || error);
    this.element.replaceChildren(box);
    this.options.onError?.(error);
  }

  refresh(force = false) {
    if (this.destroyed || this.plugin.unloaded) return;
    if (!this.element.isConnected) { this.park(); return; }
    this.observe();
    const width = roomOf(this.element);
    if (!width) return;
    if (force || (!this.drawn && this.error === undefined)) { this.draw(); return; }
    if (!this.drawn) return;
    const { key } = this.plugin.paletteFor(this.element.ownerDocument);
    if (Math.abs(width - this.drawn.width) / this.drawn.width > REDRAW_SHIFT || key !== this.drawn.palette) this.draw();
  }

  update(text, options) {
    if (options) this.options = options;
    // The same text with the same options draws the same heatmap.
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

// What Obsidian keeps for each diagram it mounts while the plugin runs: Pele's own mount, or a
// heatmap. Obsidian reuses a shown diagram for other text when it renders a note again, so an
// update that turns one kind into the other starts the other kind in the same element.
//
// A diagram in a note pane is drawn only when it comes near the visible part of the note (LAZY_MARGIN): Reading view
// renders sections around the visible ones, and a long note holds many diagrams nobody scrolled to. Until then the
// handle keeps the text and options; result and error are undefined, as while Pele draws. Diagrams elsewhere (hover
// previews, canvases, an export to PDF) are drawn at once.
class DiagramHandle {
  constructor(plugin, element, text, options) {
    this.plugin = plugin;
    this.element = element;
    this.given = options || {};                       // Obsidian's options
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
    this.pending = undefined;
    // A diagram still waiting when the plugin unloaded is drawn the way Obsidian draws it without the plugin, and no
    // observer is created for it.
    if (this.plugin.unloaded) {
      this.heatmap = false;
      this.inner = this.plugin.peleOriginal.mount(this.element, text, this.given);
      return;
    }
    const started = performance.now();
    this.heatmap = Boolean(heatmapSource(text));
    this.inner = this.heatmap
      ? new HeatmapMount(this.plugin, this.element, text, this.options)
      : this.plugin.peleOriginal.mount(this.element, text, this.plugin.mountOptions(this.options));
    const ms = performance.now() - started;
    if (ms >= SLOW_MS) diagnose(this.plugin, 'perf', 'diagrams.mount', ms, { engine: 'pele', heatmap: this.heatmap, lines: text.split('\n').length });
  }

  // Draws a deferred diagram now (it came into view, or the plugin needs the drawing).
  start() {
    if (this.pending === undefined || this.destroyed) return;
    this.plugin.undefer(this);
    this.begin(this.pending);
  }

  get result() { return this.inner?.result; }
  get source() { return this.inner ? this.inner.source : this.pending; }
  get error() { return this.inner?.error; }
  get zoom() { return this.inner?.zoom; }

  update(text, options) {
    if (options) { this.given = options; this.options = this.plugin.withTools(this.element, options); }
    if (!this.inner) { this.pending = text; return; }
    if (!this.plugin.unloaded && Boolean(heatmapSource(text)) !== this.heatmap) {
      this.inner.destroy();
      this.begin(text);
    } else if (this.heatmap) {
      this.inner.update(text, options ? this.options : undefined);
    } else {
      // After the plugin unloaded, Pele draws with Obsidian's own options.
      this.inner.update(text, this.plugin.unloaded ? this.given : this.plugin.mountOptions(this.options));
    }
  }

  // The same text again, with the options of now: after a setting changed.
  restyle() {
    if (!this.inner) return;
    if (this.heatmap) this.inner.update(this.source, this.options);
    else this.update(this.source);
  }

  // Obsidian calls this after a theme change and whenever the element is put back on the page. After the plugin
  // unloaded, a waiting diagram is drawn at once instead of being watched again.
  refresh() {
    if (!this.inner) {
      if (this.plugin.unloaded) this.start();
      else this.plugin.defer(this);
      return;
    }
    this.inner.refresh();
  }

  destroy() {
    this.destroyed = true;
    if (!this.inner) { this.plugin.undefer(this); return; }
    this.inner.destroy();
  }
}

module.exports = {
  peleOf,
  probePeleCapabilities,
  installPeleWrapper,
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
