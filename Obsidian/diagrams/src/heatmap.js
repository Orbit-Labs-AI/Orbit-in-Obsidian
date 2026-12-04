'use strict';

const { C } = require('./plugin');

const SEQ = {
  light: ['#e8f1fd', '#9ec5f4', '#5598e7', '#256abf', '#0d366b'],
  dark: ['#1d2a3d', '#1c5cab', '#2a78d6', '#6da7ec', '#cde2fb'],
};
const DIV = {
  light: ['#1c5cab', '#86b6ef', '#f0efec', '#f0a29f', '#b8332f'],
  dark: ['#6da7ec', '#235089', '#383835', '#8c3634', '#ef8a87'],
};
const RISK = [['#0ca30c', 0.35, 0.28], ['#fab219', 0.45, 0.5], ['#ec835a', 0.55, 0.62], ['#d03b3b', 0.7, 0.72]];
const NUM = '-?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const NUM_RE = new RegExp(`^${NUM}$`);
const SCALE_RE = new RegExp(`^(${NUM})\\s*-->\\s*(${NUM})$`);
const PARSE_CACHE = new Map();
const WIDTH_CACHE = new Map();
const COS40 = Math.cos((Math.PI * 2) / 9);
const SIN40 = Math.sin((Math.PI * 2) / 9);

let colorCtx = null;
let textCtx = null;
let hmSeq = 0;

const toHex = ({ r, g, b }) => '#' + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');

function parseColor(css) {
  const str = String(css || '').trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(str);
  if (hex) {
    const num = parseInt(hex[1].length === 3 ? hex[1].replace(/./g, '$&$&') : hex[1], 16);
    return { r: num >> 16, g: (num >> 8) & 255, b: num & 255, a: 1 };
  }
  if (!colorCtx && typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    const ctx = canvas?.getContext?.('2d', { willReadFrequently: true });
    if (typeof ctx?.getImageData === 'function') {
      canvas.width = canvas.height = 1;
      colorCtx = ctx;
    }
  }
  if (colorCtx) {
    colorCtx.clearRect(0, 0, 1, 1);
    colorCtx.fillStyle = '#000';
    colorCtx.fillStyle = str;
    colorCtx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = colorCtx.getImageData(0, 0, 1, 1).data;
    return { r, g, b, a: a / 255 };
  }
  const rgb = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/i.exec(str);
  return rgb
    ? { r: +rgb[1], g: +rgb[2], b: +rgb[3], a: rgb[4] === undefined ? 1 : +rgb[4] }
    : { r: 0, g: 0, b: 0, a: 1 };
}

const rgbOf = (color) => (typeof color === 'string' ? parseColor(color) : color);

function mix(a, b, t) {
  const x = rgbOf(a);
  const y = rgbOf(b);
  return toHex({ r: x.r + (y.r - x.r) * t, g: x.g + (y.g - x.g) * t, b: x.b + (y.b - x.b) * t });
}

function flatten(color, bg) {
  const rgb = rgbOf(color);
  return mix(bg, rgb, rgb.a ?? 1);
}

function inkOn(fill, dark, light) {
  const lin = (v) => (v / 255 <= 0.04045 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const lum = (c) => {
    const { r, g, b } = rgbOf(c);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const f = lum(fill);
  return ratio(f, lum(dark)) >= ratio(f, lum(light)) ? dark : light;
}

function ramp(stops, t) {
  const scaled = (Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0) * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  return mix(stops[idx], stops[idx + 1], scaled - idx);
}

function readTheme(doc) {
  const probe = doc.createElement('div');
  probe.className = 'markdown-rendered orbit-diagrams-probe';
  doc.body.appendChild(probe);
  const style = doc.defaultView?.getComputedStyle(probe) || {};
  const dark = doc.body.classList.contains('theme-dark');
  probe.style.fontFamily = 'var(--font-text)';
  const fonts = new Map();
  for (const raw of (style.fontFamily || '').match(/"[^"]*"|'[^']*'|[^,]+/g) || []) {
    const face = raw.trim();
    const key = face.replace(/^["']|["']$/g, '').toLowerCase();
    if (key && key !== '??' && !fonts.has(key)) fonts.set(key, face);
  }
  const theme = { dark, font: [...fonts.values()].join(', ') || 'sans-serif' };
  const vars = [
    ['bg', '--background-primary', dark ? '#1e1e1e' : '#fff'],
    ['text', '--text-normal', dark ? '#dadada' : '#222'],
    ['muted', '--text-muted', dark ? '#b3b3b3' : '#5c5c5c'],
    ['faint', '--text-faint', dark ? '#666' : '#ababab'],
    ['accent', '--color-accent', 'var(--interactive-accent,#7852ee)'],
  ];
  for (const [k, v, fb] of vars) {
    probe.style.color = fb;
    probe.style.color = `var(${v},${fb})`;
    theme[k] = parseColor(style.color || fb);
  }
  probe.remove();
  return theme;
}

function buildPalette(theme) {
  const dark = theme.dark;
  const mode = dark ? 'dark' : 'light';
  const bg = toHex(theme.bg);
  const ink = flatten(theme.text, bg);
  const accent = flatten(theme.accent, bg);
  const shade = (d, l) => mix(bg, ink, dark ? d : l);
  return {
    dark, bg, ink, ink2: flatten(theme.muted, bg), ink3: flatten(theme.faint, bg), font: theme.font,
    node: shade(0.075, 0.035), nodeBorder: shade(0.3, 0.24),
    cluster: shade(0.035, 0.022), clusterBorder: shade(0.17, 0.13), line: shade(0.55, 0.5),
    accentFill: mix(bg, accent, dark ? 0.24 : 0.12), accentBorder: mix(bg, accent, dark ? 0.7 : 0.62),
    sequential: SEQ[mode], diverging: DIV[mode],
    risk: RISK.map(([color, d, l]) => mix(bg, color, dark ? d : l)),
  };
}

function stripComment(str) {
  let quoted = false;
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] === '"') quoted = !quoted;
    else if (!quoted && str[i] === '%' && str[i + 1] === '%') return str.slice(0, i).trim();
  }
  return str.trim();
}

function splitList(body, line) {
  if (!String(body || '').trim()) return [];
  const out = [];
  let cur = '';
  let quoted = false;
  let any = false;
  for (const ch of body) {
    if (ch === '"') {
      quoted = !quoted;
      any = true;
    } else if (ch === ',' && !quoted) {
      out.push((any ? cur : cur.trim()).replace(/\s+$/, ''));
      cur = '';
      any = false;
    } else if (quoted || any || cur || !/\s/.test(ch)) {
      cur += ch;
    }
  }
  if (quoted) throw new Error(`L${line}: quote`);
  out.push((any ? cur : cur.trim()).replace(/\s+$/, ''));
  return out;
}

function applyDir(model, name, val, lineNo) {
  let match;
  if (name === 'title' || name === 'unit') model[name] = C.unquote(val);
  else if (name === 'acctitle') model.accTitle = val;
  else if (name === 'accdescr') model.accDescr = val;
  else if (name === 'columns' && (match = /^\[(.*)\]$/.exec(val))) model.columns = splitList(match[1], lineNo);
  else if (name === 'scale' && (match = SCALE_RE.exec(val))) model.scale = [+match[1], +match[2]];
  else if (name === 'colors' && /^(sequential|diverging|risk)$/i.test(val)) model.colors = val.toLowerCase();
  else if (name === 'center' && NUM_RE.test(val)) model.center = +val;
  else if (name === 'values' && /^(on|off)$/i.test(val)) model.values = val.toLowerCase() === 'on';
  else return false;
  return true;
}

function parseHeatmap(text) {
  const key = String(text ?? '');
  const hit = C.lruGet(PARSE_CACHE, key);
  if (hit) return structuredClone(hit);
  const model = {
    title: '', accTitle: '', accDescr: '', columns: null, rows: [],
    scale: null, colors: 'sequential', center: null, values: null, unit: '',
  };
  let started = false;
  key.split(/\r?\n/).forEach((raw, idx) => {
    const lineNo = idx + 1;
    const line = stripComment(raw);
    if (!line) return;
    if (!started) {
      if (!/^heatmap\b/i.test(line)) throw new Error(`L${lineNo}: heatmap`);
      started = true;
      return;
    }
    const dir = /^(title|unit|colors|center|values|scale|columns|accTitle|accDescr)(?:\s*:\s*|\s+)(.+)$/i.exec(line);
    if (dir && applyDir(model, dir[1].toLowerCase(), dir[2].trim(), lineNo)) return;
    const row = /^row\s+(?:"([^"]*)"|([^"[\]]+?))\s*\[(.*)\]$/i.exec(line);
    const label = row ? (row[1] ?? row[2].trim()) : null;
    if (!row || (row[1] === undefined && !label)) throw new Error(`L${lineNo}: ${line}`);
    const values = splitList(row[3], lineNo).map((item) => {
      if (!item || item === '-') return null;
      const num = Number(item);
      if (!Number.isFinite(num)) throw new Error(`L${lineNo}: ${item}`);
      return num;
    });
    model.rows.push({ label, values });
  });
  if (!model.columns?.length || model.columns.every((c) => !c.trim())) throw new Error('No columns');
  if (!model.rows.length) throw new Error('No rows');
  for (const row of model.rows) {
    if (row.values.length !== model.columns.length) throw new Error(`Row ${row.label}`);
  }
  C.lruSet(PARSE_CACHE, key, structuredClone(model), 128);
  return model;
}

function parseHeatmapSource(text) {
  const found = C.heatmapSource(text);
  if (!found) throw new Error('Expected heatmap');
  const model = parseHeatmap(found.body);
  if (found.title && !model.title) model.title = found.title;
  return model;
}

function measure(str, font) {
  textCtx ||= typeof document !== 'undefined' ? document.createElement('canvas')?.getContext?.('2d') || null : null;
  if (!textCtx) return str.length * 7.2;
  textCtx.font = font;
  return textCtx.measureText(str).width;
}

function textWidth(text, font) {
  const str = String(text || '');
  if (!str) return 0;
  const key = `${font}\0${str}`;
  const hit = C.lruGet(WIDTH_CACHE, key);
  if (hit !== undefined) return hit;
  const width = measure(str, font);
  if (textCtx && (typeof document === 'undefined' || document.fonts?.status !== 'loading')) C.lruSet(WIDTH_CACHE, key, width, 2048);
  return width;
}

const forgetTextWidths = () => WIDTH_CACHE.clear();

function fitText(text, font, width) {
  if (textWidth(text, font) <= width) return text;
  let lo = 1;
  let hi = Math.max(1, text.length - 1);
  let best = text[0];
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const cand = text.slice(0, mid);
    if (measure(`${cand}…`, font) <= width) {
      best = cand;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return `${best}…`;
}

function fmt(val) {
  if (val === null) return '–';
  if (val && (Math.abs(val) >= 1e5 || Math.abs(val) < 0.01)) return val.toExponential(1);
  return String(Math.round(val * 100) / 100);
}

function setAttrs(el, attrs) {
  for (const key in attrs) {
    if (attrs[key] !== undefined && attrs[key] !== '') el.setAttribute(key, String(attrs[key]));
  }
  return el;
}

function svgEl(parent, tag, attrs, text) {
  const el = setAttrs((parent.ownerDocument || document).createElementNS(C.SVG_NS, tag), attrs);
  if (text !== undefined) el.textContent = text;
  parent.appendChild(el);
  return el;
}

function drawHeatmap(model, svg, palette, width) {
  const font = palette.font;
  const labelFont = `13px ${font}`;
  const smallFont = `12px ${font}`;
  const cols = model.columns.length;
  let lo = Infinity;
  let hi = -Infinity;
  for (const row of model.rows) {
    for (const val of row.values) {
      if (val === null) continue;
      if (val < lo) lo = val;
      if (val > hi) hi = val;
    }
  }
  const empty = lo > hi;
  if (model.scale) [lo, hi] = model.scale;
  else if (empty) [lo, hi] = [0, 1];
  if (!model.scale && lo > 0 && model.colors !== 'diverging') lo = 0;
  if (hi === lo) hi = lo + 1;

  const center = model.colors === 'diverging' ? (model.center ?? (Math.min(lo, hi) < 0 && Math.max(lo, hi) > 0 ? 0 : (lo + hi) / 2)) : null;
  const stops = palette[model.colors] || palette.sequential;
  const pos = (val) => {
    if (center === null) return (val - lo) / (hi - lo);
    if (val === center) return 0.5;
    const low = hi >= lo ? val < center : val > center;
    const span = (low ? lo : hi) - center;
    return Math.abs(span) < 1e-9 ? (low ? 0 : 1) : 0.5 * (1 + ((low ? -1 : 1) * (val - center)) / span);
  };

  const maxOf = (arr) => arr.reduce((a, b) => (b > a ? b : a), -Infinity);
  const rowW = Math.min(width * 0.38, maxOf(model.rows.map((r) => textWidth(r.label, labelFont))) + 12);
  const cellW = Math.max(22, Math.min(92, (width - rowW - 4) / cols));
  const cellH = Math.round(Math.max(26, Math.min(40, cellW * 0.62)));
  const gridW = cellW * cols;
  const colMax = maxOf(model.columns.map((c) => textWidth(c, smallFont)));
  const rotated = colMax > cellW - 6;
  const headH = rotated ? Math.ceil(Math.min(140, Math.max(22, colMax * SIN40 + 20))) : 22;
  const colLabels = model.columns.map((c) => (rotated ? fitText(c, smallFont, Math.max(24, (headH - 20) / SIN40)) : c));
  const edges = colLabels.map((lbl, idx) => {
    const w = textWidth(lbl, smallFont);
    const x = rowW + cellW * (idx + 0.5);
    return rotated ? x + w * COS40 + 12 : x + w / 2 + 4;
  });
  const top = (model.title ? 30 : 0) + headH;
  const legY = top + cellH * model.rows.length + 16;
  const totW = Math.ceil(Math.max(rowW + gridW, maxOf(edges), 220));
  const totH = Math.ceil(legY + 34);
  const showValues = model.values ?? (cellW >= 30 && cols <= 16);

  svg.replaceChildren();
  setAttrs(svg, { viewBox: `0 0 ${totW} ${totH}`, width: totW, height: totH });
  const group = setAttrs(svg.ownerDocument.createElementNS(C.SVG_NS, 'g'), { class: 'orbit-heatmap', 'font-family': font });
  const txt = (x, y, size, fill, anchor, cls, content, extra) => svgEl(group, 'text', {
    x, y, 'font-size': size, fill, 'text-anchor': anchor, class: cls && `orbit-heatmap-${cls}`, ...extra,
  }, content);

  if (model.title) txt(totW / 2, 18, 15, palette.ink, 'middle', 'title', model.title, { 'font-weight': 600 });

  model.columns.forEach((col, i) => {
    const x = rowW + cellW * (i + 0.5);
    const shown = colLabels[i];
    const extra = rotated && { transform: `rotate(-40 ${x} ${top - 6})` };
    const el = txt(x, top - (rotated ? 6 : 7), 12, palette.ink2, rotated ? 'start' : 'middle', 'column', shown, extra);
    if (shown !== col) svgEl(el, 'title', null, col);
  });

  model.rows.forEach((row, r) => {
    const y = top + cellH * r;
    const cy = y + cellH / 2;
    const shown = fitText(row.label, labelFont, rowW - 12);
    const lbl = txt(rowW - 10, cy, 13, palette.ink, 'end', 'row', shown, { 'dominant-baseline': 'central' });
    if (shown !== row.label) svgEl(lbl, 'title', null, row.label);
    row.values.forEach((val, c) => {
      const x = rowW + cellW * c;
      const fill = val === null ? mix(palette.bg, palette.ink, 0.04) : ramp(stops, pos(val));
      const rect = svgEl(group, 'rect', { x: x + 1, y: y + 1, width: cellW - 2, height: cellH - 2, rx: 3, fill, class: 'orbit-heatmap-cell' });
      svgEl(rect, 'title', null, `${row.label} · ${model.columns[c]}: ${fmt(val)}${val === null || !model.unit ? '' : ` ${model.unit}`}`);
      if (showValues || val === null) {
        const ink = val === null ? palette.ink3 : inkOn(fill, palette.dark ? '#111111' : palette.ink, '#ffffff');
        txt(x + cellW / 2, cy, 12, ink, 'middle', 'value', fmt(val), { 'dominant-baseline': 'central', 'font-variant-numeric': 'tabular-nums' });
      }
    });
  });

  const lw = Math.min(180, gridW);
  const lx = rowW + gridW - lw;
  const gid = `${svg.id}-heat`;
  const grad = svgEl(svgEl(svg, 'defs'), 'linearGradient', { id: gid, x1: 0, x2: 1, y1: 0, y2: 0 });
  for (let i = 0; i <= 8; i += 1) svgEl(grad, 'stop', { offset: i / 8, 'stop-color': ramp(stops, i / 8) });
  svgEl(group, 'rect', { x: lx, y: legY, width: lw, height: 8, rx: 4, fill: `url(#${gid})`, class: 'orbit-heatmap-legend' });
  const unit = model.unit ? ` ${model.unit}` : '';
  const end = (val) => (empty && !model.scale ? '–' : fmt(val) + unit);
  const ticks = [[lx, 'start', end(lo)], [lx + lw, 'end', end(hi)]];
  if (center !== null && !(empty && !model.scale)) ticks.push([lx + lw / 2, 'middle', fmt(center)]);
  for (const [x, anchor, text] of ticks) txt(x, legY + 24, 11.5, palette.ink2, anchor, '', text);
  svg.appendChild(group);
}

function heatmapDefinition() {
  const parsed = new Map();
  const db = {
    model: null, title: '', accTitle: '', accDescr: '',
    clear: () => Object.assign(db, { model: null, title: '', accTitle: '', accDescr: '' }),
    setDiagramTitle: (t) => (db.title = t),
    getDiagramTitle: () => db.title,
    setAccTitle: (t) => (db.accTitle = t),
    getAccTitle: () => db.accTitle || db.model?.accTitle || '',
    setAccDescription: (t) => (db.accDescr = t),
    getAccDescription: () => db.accDescr || db.model?.accDescr || '',
  };
  const diagram = {
    db,
    styles: () => '',
    parser: {
      parse: async (text) => {
        const model = parseHeatmap(text);
        for (const k of ['title', 'accTitle', 'accDescr']) if (db[k] && !model[k]) model[k] = db[k];
        db.model = model;
        C.lruSet(parsed, text, model, 128);
      },
    },
    renderer: {
      draw: (text, id, _ver, diag) => {
        const plugin = globalThis[C.LIVE];
        if (!plugin) throw new Error('No Diagrams');
        const hit = text && parsed.get(text);
        if (text) parsed.delete(text);
        const model = hit || (text ? parseHeatmap(text) : null) || diag?.db?.model || db.model;
        if (model) plugin.drawHeatmap(model, id);
      },
    },
  };
  return { id: 'heatmap', detector: (text) => /^\s*heatmap\b/i.test(text), loader: async () => ({ id: 'heatmap', diagram }) };
}

function roomOf(el) {
  const style = (el.ownerDocument?.defaultView || globalThis.window || globalThis).getComputedStyle(el);
  return Math.max(0, el.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0));
}

class HeatmapMount {
  constructor(plugin, element, source, options) {
    Object.assign(this, { plugin, element, source, options: options || {}, drawn: null, id: `orbit-heatmap-${++hmSeq}` });
    this.observe();
    this.draw();
    if (!this.parked && !this.destroyed) plugin.heatmaps.add(this);
    plugin.watchFonts(element.ownerDocument);
  }

  observe() {
    const { plugin, element: el } = this;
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
      if (el.isConnected) this.refresh(false, entries?.[entries.length - 1]?.contentRect?.width);
      else this.park();
    });
    this.observer.observe(el);
  }

  stop() {
    this.observer?.disconnect();
    this.observer = this.win = null;
    this.plugin.heatmaps.delete(this);
  }

  park() {
    this.stop();
    this.parked = true;
  }

  draw() {
    if (this.destroyed) return;
    const { plugin, element: el } = this;
    const width = roomOf(el);
    if (!width) {
      this.drawn = null;
      return;
    }
    const doc = el.ownerDocument;
    const t0 = performance.now();
    const { palette, key } = plugin.paletteFor(doc);
    const cacheKey = C.hashKey(`hm\0${plugin.fontEpoch || 0}\0${key}\0${Math.max(200, Math.round(width))}\0${this.source}`);
    const finish = (svg) => {
      svg.style.maxWidth = '100%';
      svg.style.height = 'auto';
      el.replaceChildren(svg);
      this.error = undefined;
      this.drawn = { width, palette: key };
      const result = {
        width: Number(svg.getAttribute('width')),
        height: Number(svg.getAttribute('height')),
        type: 'heatmap',
        mermaidType: 'heatmap',
        links: [],
        get svg() {
          return svg.outerHTML;
        },
      };
      this.result = result;
      this.options.onRender?.(result);
    };
    const hit = doc.fonts?.status !== 'loading' && plugin.svgLru.get(cacheKey);
    const cached = hit && C.parseSvg(doc, hit.svg.split(C.ID_TOKEN).join(this.id));
    if (cached) return finish(cached);
    try {
      const model = parseHeatmapSource(this.source);
      const svg = setAttrs(doc.createElementNS(C.SVG_NS, 'svg'), {
        id: this.id,
        class: 'pele orbit-heatmap-chart',
        role: 'img',
        'aria-label': model.accTitle || model.title,
      });
      drawHeatmap(model, svg, palette, Math.max(200, width));
      if (model.accDescr) svgEl(svg, 'desc', null, model.accDescr);
      finish(svg);
      if (doc.fonts?.status !== 'loading' && typeof svg.outerHTML === 'string' && svg.outerHTML.includes(this.id)) {
        const html = svg.outerHTML.split(this.id).join(C.ID_TOKEN);
        plugin.svgLru.put(cacheKey, { svg: html }, html.length);
      }
      C.perf(plugin, 'heatmap', t0, { rows: model.rows?.length, columns: model.columns?.length });
    } catch (err) {
      C.warn(plugin, 'heatmap-error', { engine: 'pele' });
      this.error = err;
      this.drawn = null;
      C.showErr(el, err);
      this.options.onError?.(err);
    }
  }

  refresh(force = false, measured = undefined) {
    const { plugin, element: el } = this;
    if (this.destroyed || plugin.unloaded) return;
    if (!el.isConnected) return this.park();
    this.observe();
    const width = Number.isFinite(measured) ? measured : roomOf(el);
    if (!width) return;
    const moved = this.drawn && (
      Math.abs(width - this.drawn.width) / this.drawn.width > 0.06
      || plugin.paletteFor(el.ownerDocument).key !== this.drawn.palette
    );
    if (force || (!this.drawn && this.error === undefined) || moved) this.draw();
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
    this.stop();
  }
}

module.exports = {
  readTheme, buildPalette, parseHeatmap, parseHeatmapSource,
  textWidth, forgetTextWidths, fitText, drawHeatmap, heatmapDefinition, HeatmapMount,
};
