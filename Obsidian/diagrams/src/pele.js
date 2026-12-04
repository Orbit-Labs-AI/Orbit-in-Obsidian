'use strict';

const C = require('./constants');
const { FRONT_MATTER } = require('./width');
const { unquote, parseHeatmap, svgEl, drawHeatmap } = require('./heatmap');

const PELE_GLOBAL_NAME = 'pele';
const ZOOM_STYLES = [
  'width',
  'height',
  'max-width',
  'margin',
  'display',
  'cursor',
  'user-select',
  'touch-action',
  'outline',
  'opacity',
];
let hmSeq = 0;

const isPeleRenderer = (value) => Boolean(value) && typeof value.mount === 'function' && typeof value.render === 'function';

function peleOf(mermaid) {
  if (typeof mermaid?.registerExternalDiagrams === 'function') return null;
  return isPeleRenderer(globalThis.pele) ? globalThis.pele : null;
}

function peleKey(plugin, text, opts) {
  const theme = Number(Boolean(plugin.settings?.theme));
  const cfg = opts?.config ? JSON.stringify(opts.config) : '';
  return C.hashKey(`p\0${theme}\0${opts?.fontSize || ''}\0${cfg}\0${text}`);
}

const canCache = (text, opts) => !opts?.math && !opts?.sanitize && !/^\s*click\s/m.test(text);

function parseSvg(doc, html) {
  if (typeof DOMParser === 'undefined' || !doc?.importNode) return null;
  const node = new DOMParser().parseFromString(html, 'text/html').body?.firstElementChild;
  return node ? doc.importNode(node, true) : null;
}

function installPeleWrapper(plugin, pele) {
  plugin.peleOriginal = pele;
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'pele');
  const caps = plugin.peleCapabilities = Object.freeze({
    canMount: typeof pele?.mount === 'function',
    canWrapGlobal: !desc || desc.writable === true || Boolean(desc.set),
  });
  if (!caps.canMount || !caps.canWrapGlobal) {
    C.warn(plugin, 'pele-capabilities', { caps });
    return false;
  }
  const mount = (el, text, opts) => {
    if (plugin.unloaded) return pele.mount(el, text, opts);
    const handle = new DiagramHandle(plugin, el, text, opts);
    plugin.handles.set(el, handle);
    return handle;
  };
  const render = (text, opts) => {
    if (plugin.unloaded || !canCache(text, opts)) return pele.render(text, opts);
    const key = peleKey(plugin, text, opts);
    const hit = plugin.svgCacheGet(key);
    if (hit) return { ...hit };
    const result = pele.render(text, opts);
    if (typeof result?.svg === 'string' && result.svg) {
      plugin.svgCachePut(key, { ...result }, result.svg.length);
    }
    return result;
  };
  globalThis.pele = plugin.peleWrapped = Object.assign(Object.create(pele), { mount, render });
  return true;
}

function watchPeleGlobal(plugin, arrived) {
  if (Object.getOwnPropertyDescriptor(globalThis, 'pele')) return false;
  const trap = {
    configurable: true,
    enumerable: true,
    get() {},
    set(value) {
      Object.defineProperty(globalThis, 'pele', {
        value,
        writable: true,
        configurable: true,
        enumerable: true,
      });
      plugin.peleTrap = null;
      try {
        arrived(value);
      } catch (err) {
        C.warn(plugin, 'pele-capabilities', { name: err?.name });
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

function uninstallPeleWrapper(plugin) {
  if (plugin.peleTrap) {
    const trap = plugin.peleTrap;
    plugin.peleTrap = null;
    if (Object.getOwnPropertyDescriptor(globalThis, 'pele')?.set === trap.set) {
      delete globalThis.pele;
    }
  }
  if (plugin.peleWrapped && globalThis.pele === plugin.peleWrapped) {
    globalThis.pele = plugin.peleOriginal;
  }
  for (const hm of [...plugin.heatmaps]) hm.destroy();
}

function validViewBox(el) {
  const attr = el?.getAttribute?.('viewBox');
  if (attr) {
    const nums = attr.trim().split(/[\s,]+/).map(Number);
    if (nums.length === 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) {
      return { x: nums[0], y: nums[1], w: nums[2], h: nums[3] };
    }
  }
  const vb = el?.viewBox?.baseVal;
  if (vb && Number.isFinite(vb.x) && Number.isFinite(vb.y) && vb.width > 0 && vb.height > 0) {
    return { x: vb.x, y: vb.y, w: vb.width, h: vb.height };
  }
  return null;
}

function peleResetCopySvg(svg, src) {
  const vb = validViewBox(src);
  const keep = vb && (vb.x !== 0 || vb.y !== 0);
  const size = keep
    ? { w: vb.w, h: vb.h }
    : {
      w: parseFloat(src.getAttribute('width')) || vb?.w || src.clientWidth,
      h: parseFloat(src.getAttribute('height')) || vb?.h || src.clientHeight,
    };
  svg.setAttribute('viewBox', keep ? `${vb.x} ${vb.y} ${vb.w} ${vb.h}` : `0 0 ${size.w} ${size.h}`);
  for (const prop of ZOOM_STYLES) svg.style.removeProperty(prop);
  svg.removeAttribute('tabindex');
  return size;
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
  if (!found) throw new Error('Expected heatmap');
  const model = parseHeatmap(found.body);
  if (found.title && !model.title) model.title = found.title;
  return model;
}

function peleErrorText(err) {
  const lines = String(err?.message || err).split('\n').map((line) => line.trim()).filter(Boolean);
  const expect = lines.slice(1).find((line) => /^Expecting\b/.test(line));
  return expect ? `${lines[0]} ${expect}` : lines[0] || 'Error';
}

function roomOf(el) {
  const win = el.ownerDocument?.defaultView || globalThis.window || globalThis;
  const style = win.getComputedStyle(el);
  return Math.max(0, el.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0));
}

function showErr(el, err) {
  const box = el.ownerDocument.createElement('div');
  box.className = 'pele pele-error';
  box.textContent = String(err?.message || err);
  el.replaceChildren(box);
}

class HeatmapMount {
  constructor(plugin, element, source, options) {
    this.plugin = plugin;
    this.element = element;
    this.source = source;
    this.options = options || {};
    this.drawn = null;
    this.id = `orbit-heatmap-${++hmSeq}`;
    this.observe();
    this.draw();
    if (!this.parked && !this.destroyed) plugin.heatmaps.add(this);
    plugin.watchFonts(element.ownerDocument);
  }

  observe() {
    const plugin = this.plugin;
    const el = this.element;
    if (plugin.unloaded) return;
    const win = C.winOf(el);
    if (this.parked) {
      this.parked = false;
      plugin.heatmaps.add(this);
    }
    if (win === this.win || !win.ResizeObserver) return;
    this.observer?.disconnect();
    this.win = win;
    this.observer = new win.ResizeObserver((entries) => {
      if (el.isConnected) {
        const last = entries?.[entries.length - 1];
        this.refresh(false, last?.contentRect?.width);
      } else {
        this.park();
      }
    });
    this.observer.observe(el);
  }

  park() {
    this.observer?.disconnect();
    this.observer = null;
    this.win = null;
    this.parked = true;
    this.plugin.heatmaps.delete(this);
  }

  finish(svg, width, key) {
    svg.style.maxWidth = '100%';
    svg.style.height = 'auto';
    this.element.replaceChildren(svg);
    this.error = undefined;
    this.drawn = { width, palette: key };
    const result = {
      width: Number(svg.getAttribute('width')),
      height: Number(svg.getAttribute('height')),
      type: 'heatmap',
      mermaidType: 'heatmap',
      links: [],
    };
    Object.defineProperty(result, 'svg', {
      enumerable: true,
      configurable: true,
      get: () => svg.outerHTML,
    });
    this.result = result;
    this.options.onRender?.(result);
  }

  draw() {
    if (this.destroyed) return;
    const plugin = this.plugin;
    const el = this.element;
    const width = roomOf(el);
    if (!width) {
      this.drawn = null;
      return;
    }
    const doc = el.ownerDocument;
    const t0 = performance.now();
    const { palette, key } = plugin.paletteFor(doc);
    const cacheKey = C.hashKey(`hm\0${plugin.fontEpoch || 0}\0${key}\0${Math.max(200, Math.round(width))}\0${this.source}`);
    const hit = doc.fonts?.status !== 'loading' && plugin.svgCacheGet(cacheKey);
    const cached = hit && parseSvg(doc, hit.svg.split(C.ID_TOKEN).join(this.id));
    if (cached) {
      this.finish(cached, width, key);
      return;
    }
    let model;
    try {
      model = parseHeatmapSource(this.source);
    } catch (err) {
      this.fail(err);
      return;
    }
    const svg = doc.createElementNS(C.SVG_NS, 'svg');
    svg.id = this.id;
    svg.setAttribute('class', 'pele orbit-heatmap-chart');
    svg.setAttribute('role', 'img');
    if (model.accTitle || model.title) svg.setAttribute('aria-label', model.accTitle || model.title);
    try {
      drawHeatmap(model, svg, palette, Math.max(200, width));
    } catch (err) {
      this.fail(err);
      return;
    }
    if (model.accDescr) svgEl(svg, 'desc', {}, model.accDescr);
    this.finish(svg, width, key);
    if (doc.fonts?.status !== 'loading' && typeof svg.outerHTML === 'string' && svg.outerHTML.includes(this.id)) {
      const html = svg.outerHTML.split(this.id).join(C.ID_TOKEN);
      plugin.svgCachePut(cacheKey, { svg: html }, html.length);
    }
    C.perf(plugin, 'heatmap', t0, { rows: model.rows?.length, columns: model.columns?.length });
  }

  fail(err) {
    C.warn(this.plugin, 'heatmap-error', { engine: 'pele' });
    this.error = err;
    this.drawn = null;
    showErr(this.element, err);
    this.options.onError?.(err);
  }

  refresh(force = false, measured = undefined) {
    const plugin = this.plugin;
    const el = this.element;
    if (this.destroyed || plugin.unloaded) return;
    if (!el.isConnected) {
      this.park();
      return;
    }
    this.observe();
    const width = Number.isFinite(measured) ? measured : roomOf(el);
    if (!width) return;
    const needsDraw = force
      || (!this.drawn && this.error === undefined)
      || (this.drawn && (
        Math.abs(width - this.drawn.width) / this.drawn.width > 0.06
        || plugin.paletteFor(el.ownerDocument).key !== this.drawn.palette
      ));
    if (needsDraw) this.draw();
  }

  update(text, opts) {
    if (opts) this.options = opts;
    if (this.parked && this.element.isConnected) this.observe();
    if (text === this.source && this.drawn && !opts) return;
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
  constructor(plugin, element, text, opts) {
    this.plugin = plugin;
    this.element = element;
    this.given = opts || {};
    this.options = plugin.withTools(element, opts || {});
    this.inner = null;
    plugin.mountedHandles?.add(this);
    if (plugin.deferrable(element)) {
      this.pending = text;
      plugin.defer(this);
    } else {
      this.begin(text);
    }
  }

  begin(text) {
    const plugin = this.plugin;
    const engine = plugin.peleOriginal;
    const el = this.element;
    if (plugin.unloaded) {
      this.heatmap = false;
      this.inner = engine.mount(el, text, this.given);
      this.pending = undefined;
      return;
    }
    const t0 = performance.now();
    const hm = Boolean(heatmapSource(text));
    if (hm) {
      this.inner = new HeatmapMount(plugin, el, text, this.options);
    } else {
      const opts = plugin.mountOptions(this.options);
      const cacheKey = canCache(text, opts) ? peleKey(plugin, text, opts) : null;
      const hit = cacheKey && opts.zoom === false && plugin.svgCacheGet(cacheKey);
      const node = hit && parseSvg(el.ownerDocument, hit.svg);
      if (node) {
        el.replaceChildren(node);
        const result = { ...hit };
        opts.onRender?.(result);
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
        if (cacheKey && typeof this.inner?.result?.svg === 'string' && this.inner.result.svg) {
          plugin.svgCachePut(cacheKey, { ...this.inner.result }, this.inner.result.svg.length);
        }
      }
    }
    this.heatmap = hm;
    this.pending = undefined;
    this.failure = undefined;
    C.perf(plugin, 'mount', t0, { engine: 'pele', heatmap: hm, lines: text.split('\n').length });
  }

  start() {
    if (this.destroyed) return;
    if (this.pending !== undefined) {
      this.plugin.undefer(this);
      try {
        this.begin(this.pending);
      } catch (err) {
        this.fail(err);
      }
    } else if (this.stale) {
      this.plugin.undefer(this);
      this.restyle();
    }
  }

  fail(err) {
    this.inner = null;
    this.pending = undefined;
    this.failure = err;
    C.warn(this.plugin, 'mount-error', { engine: 'pele', name: err?.name });
    showErr(this.element, err);
  }

  get result() { return this.inner?.result; }
  get source() { return this.inner ? this.inner.source : this.pending; }
  get error() { return this.inner ? this.inner.error : this.failure; }
  get zoom() { return this.inner?.zoom; }

  update(text, opts) {
    const plugin = this.plugin;
    if (opts) {
      this.given = opts;
      this.options = plugin.withTools(this.element, opts);
    }
    if (!this.inner) {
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
      this.begin(text);
    } else {
      const nextOpts = this.heatmap
        ? (opts ? this.options : undefined)
        : (plugin.unloaded ? this.given : plugin.mountOptions(this.options));
      this.inner.update(text, nextOpts);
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
      if (this.failure === undefined) {
        if (this.plugin.unloaded) this.start();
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
    this.inner?.destroy();
  }
}

module.exports = {
  PELE_GLOBAL_NAME,
  isPeleRenderer,
  peleOf,
  installPeleWrapper,
  watchPeleGlobal,
  uninstallPeleWrapper,
  validViewBox,
  peleResetCopySvg,
  heatmapSource,
  parseHeatmapSource,
  peleErrorText,
  HeatmapMount,
  DiagramHandle,
};
