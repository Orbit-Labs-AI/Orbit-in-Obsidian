'use strict';

const { LIVE, SVG_NS } = require('./constants');
const { mix, inkOn, ramp } = require('./color');

// heatmap
//   title Review load (hours)
//   columns [Mon, Tue, Wed]
//   row yhyfhgs [3, 5, 0]
//   row "Second row" [1, -, 4]
//   scale 0 --> 8            optional; default: the data's range
//   colors sequential        or diverging (centre: `center 0`) or risk
//   values on                or off
//   unit h                   suffix for values and the legend

function stripHeatmapComment(raw) {
  let quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '%' && raw[i + 1] === '%') return raw.slice(0, i).trim();
  }
  return raw.trim();
}

function splitList(body, line) {
  if (!String(body || '').trim()) return [];
  const items = [];
  let cur = '', quoted = false, any = false;
  for (const ch of body) {
    if (ch === '"') { quoted = !quoted; any = true; continue; }
    if (ch === ',' && !quoted) { items.push(any ? cur : cur.trim()); cur = ''; any = false; continue; }
    if (!quoted && !any && cur === '' && /\s/.test(ch)) continue;
    cur += ch;
  }
  if (quoted) throw new Error(`Heatmap line ${line}: a quote is not closed.`);
  items.push(any ? cur : cur.trim());
  return items.map(s => s.replace(/\s+$/, ''));
}

const unquote = s => { s = s.trim(); return s.length > 1 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s; };
const NUMBER = '-?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const SCALE_RE = new RegExp(`^scale\\s+(${NUMBER})\\s*-->\\s*(${NUMBER})$`, 'i');
const CENTER_RE = new RegExp(`^center\\s+(${NUMBER})$`, 'i');
const HEATMAP_PARSE_CACHE = new Map();
const HEATMAP_PARSE_LIMIT = 128;
const TEXT_WIDTH_CACHE = new Map();
const TEXT_WIDTH_LIMIT = 2048;

function cloneHeatmapModel(m) {
  return {
    title: m.title,
    accTitle: m.accTitle,
    accDescr: m.accDescr,
    columns: m.columns.slice(),
    rows: m.rows.map((r) => ({ label: r.label, values: r.values.slice() })),
    scale: m.scale ? m.scale.slice() : null,
    colors: m.colors,
    center: m.center,
    values: m.values,
    unit: m.unit,
  };
}

// Parses `row <label> [v1, v2, ...]` where <label> may be quoted (even containing `[` or `%%`)
// or an unquoted multi-word string before the trailing bracketed value list.
function parseRowLine(line, lineNumber) {
  const head = /^row\s+/i.exec(line);
  if (!head) return null;
  const rest = line.slice(head[0].length).trimEnd();
  if (!rest.endsWith(']')) return null;
  let quoted = false;
  let bracketAt = -1;
  for (let i = 0; i < rest.length - 1; i++) {
    const ch = rest[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '[') bracketAt = i;
  }
  if (quoted) throw new Error(`Heatmap line ${lineNumber}: a quote is not closed.`);
  if (bracketAt <= 0) return null;
  const labelRaw = rest.slice(0, bracketAt).trim();
  if (!labelRaw) return null;
  if (labelRaw.startsWith('"')) {
    if (labelRaw.length < 2 || !labelRaw.endsWith('"')) return null;
  } else if (labelRaw.includes('"')) {
    return null;
  }
  const label = unquote(labelRaw);
  if (!label && !labelRaw.startsWith('"')) return null;
  return { label, body: rest.slice(bracketAt + 1, -1) };
}

function parseHeatmap(text) {
  const key = String(text ?? '');
  const cached = HEATMAP_PARSE_CACHE.get(key);
  if (cached) {
    HEATMAP_PARSE_CACHE.delete(key);
    HEATMAP_PARSE_CACHE.set(key, cached);
    return cloneHeatmapModel(cached);
  }
  const model = { title: '', accTitle: '', accDescr: '', columns: null, rows: [], scale: null, colors: 'sequential', center: null, values: null, unit: '' };
  const lines = key.split(/\r?\n/);
  let started = false;
  lines.forEach((raw, index) => {
    const n = index + 1;
    const line = stripHeatmapComment(raw);
    if (!line) return;
    if (!started) {
      if (!/^heatmap\b/i.test(line)) throw new Error(`Heatmap line ${n}: expected "heatmap".`);
      started = true;
      return;
    }
    let m, rowParsed;
    if ((m = /^title\s+(.+)$/i.exec(line))) model.title = unquote(m[1]);
    else if ((m = /^accTitle\s*:\s*(.+)$/i.exec(line))) model.accTitle = m[1].trim();
    else if ((m = /^accDescr\s*:\s*(.+)$/i.exec(line))) model.accDescr = m[1].trim();
    else if ((m = /^columns\s*\[(.*)\]$/i.exec(line))) model.columns = splitList(m[1], n);
    else if ((rowParsed = parseRowLine(line, n))) {
      const values = splitList(rowParsed.body, n).map(v => {
        if (v === '' || v === '-') return null;
        const x = Number(v);
        if (!Number.isFinite(x)) throw new Error(`Heatmap line ${n}: "${v}" is not a number.`);
        return x;
      });
      model.rows.push({ label: rowParsed.label, values });
    } else if ((m = SCALE_RE.exec(line))) model.scale = [Number(m[1]), Number(m[2])];
    else if ((m = /^colors\s+(sequential|diverging|risk)$/i.exec(line))) model.colors = m[1].toLowerCase();
    else if ((m = CENTER_RE.exec(line))) model.center = Number(m[1]);
    else if ((m = /^values\s+(on|off)$/i.exec(line))) model.values = m[1].toLowerCase() === 'on';
    else if ((m = /^unit\s+(.+)$/i.exec(line))) model.unit = unquote(m[1]);
    else throw new Error(`Heatmap line ${n}: cannot read "${line}".`);
  });
  if (!model.columns || !model.columns.length || model.columns.every(c => !c.trim())) throw new Error('Heatmap: add a "columns [a, b, …]" line.');
  if (!model.rows.length) throw new Error('Heatmap: add at least one "row Label [1, 2, …]" line.');
  for (const row of model.rows) {
    if (row.values.length !== model.columns.length) throw new Error(`Heatmap: row "${row.label}" has ${row.values.length} values for ${model.columns.length} columns.`);
  }
  HEATMAP_PARSE_CACHE.set(key, cloneHeatmapModel(model));
  if (HEATMAP_PARSE_CACHE.size > HEATMAP_PARSE_LIMIT) {
    HEATMAP_PARSE_CACHE.delete(HEATMAP_PARSE_CACHE.keys().next().value);
  }
  return model;
}

let measureContext = null;
function textWidth(text, font) {
  const s = String(text || '');
  if (!s) return 0;
  if (!measureContext && typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    if (canvas && typeof canvas.getContext === 'function') measureContext = canvas.getContext('2d');
  }
  if (!measureContext) return s.length * 7.2;
  const cacheKey = `${font}\0${s}`;
  const hit = TEXT_WIDTH_CACHE.get(cacheKey);
  if (hit !== undefined) return hit;
  measureContext.font = font;
  const w = measureContext.measureText(s).width;
  if (TEXT_WIDTH_CACHE.size >= TEXT_WIDTH_LIMIT) {
    TEXT_WIDTH_CACHE.delete(TEXT_WIDTH_CACHE.keys().next().value);
  }
  TEXT_WIDTH_CACHE.set(cacheKey, w);
  return w;
}

// Shortens a label to a width, with an ellipsis.
function fitText(text, font, width) {
  if (textWidth(text, font) <= width) return text;
  let lo = 1, hi = Math.max(1, text.length - 1), best = text.slice(0, 1);
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const candidate = text.slice(0, mid);
    if (textWidth(`${candidate}…`, font) <= width) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return `${best}…`;
}

function formatNumber(x) {
  if (x === null) return '–';
  const abs = Math.abs(x);
  if (abs !== 0 && (abs >= 1e5 || abs < 0.01)) return x.toExponential(1);
  return String(Math.round(x * 100) / 100);
}

function svgEl(parent, tag, attrs, text) {
  const doc = parent.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const el = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  parent.appendChild(el);
  return el;
}

const COS40 = Math.cos((40 * Math.PI) / 180);
const SIN40 = Math.sin((40 * Math.PI) / 180);
const MAX_ROTATED_HEAD = 140;

function drawHeatmap(model, svg, p, width) {
  const font = p.font;
  const labelFont = `13px ${font}`, smallFont = `12px ${font}`;
  const cols = model.columns.length;
  // A loop, not Math.min(...values): a large matrix would overflow the argument list.
  let lo = Infinity, hi = -Infinity;
  for (const row of model.rows) for (const v of row.values) if (v !== null) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const empty = lo > hi;
  if (model.scale) [lo, hi] = model.scale;
  else if (empty) [lo, hi] = [0, 1];
  if (!model.scale && lo > 0 && model.colors !== 'diverging') lo = 0;
  if (hi === lo) hi = lo + 1;
  const min = Math.min(lo, hi), max = Math.max(lo, hi);
  const center = model.colors === 'diverging' ? (model.center ?? (min < 0 && max > 0 ? 0 : (lo + hi) / 2)) : null;
  const stops = p[model.colors] || p.sequential;
  const asc = hi >= lo;
  const position = v => {
    if (center === null) return (v - lo) / (hi - lo);
    if (v === center) return 0.5;
    const towardsLo = asc ? v < center : v > center;
    if (towardsLo) {
      const dLo = lo - center;
      return Math.abs(dLo) < 1e-9 ? 0 : 0.5 * (1 - (v - center) / dLo);
    }
    const dHi = hi - center;
    return Math.abs(dHi) < 1e-9 ? 1 : 0.5 * (1 + (v - center) / dHi);
  };

  const rowLabelWidth = Math.min(width * 0.38, Math.max(...model.rows.map(r => textWidth(r.label, labelFont))) + 12);
  const cellW = Math.max(22, Math.min(92, (width - rowLabelWidth - 4) / cols));
  const cellH = Math.round(Math.max(26, Math.min(40, cellW * 0.62)));
  const gridW = cellW * cols;
  const colWidths = model.columns.map(c => textWidth(c, smallFont));
  const colLabelMax = Math.max(...colWidths);
  const rotate = colLabelMax > cellW - 6;
  const neededHeadH = rotate ? colLabelMax * SIN40 + 20 : 22;
  const headH = rotate ? Math.ceil(Math.min(MAX_ROTATED_HEAD, Math.max(22, neededHeadH))) : 22;
  const maxColSpan = rotate ? Math.max(24, (headH - 20) / SIN40) : Infinity;
  const colLabels = model.columns.map(c => (rotate ? fitText(c, smallFont, maxColSpan) : c));
  const colEdges = colLabels.map((label, i) => {
    const w = textWidth(label, smallFont);
    const x = rowLabelWidth + cellW * (i + 0.5);
    return rotate ? x + w * COS40 + 12 : x + w / 2 + 4;
  });
  const titleH = model.title ? 30 : 0;
  const top = titleH + headH;
  const gridH = cellH * model.rows.length;
  const legendY = top + gridH + 16;
  const totalW = Math.max(rowLabelWidth + gridW, ...colEdges, 220);
  const totalH = legendY + 34;
  const showValues = model.values ?? (cellW >= 30 && cols <= 16);

  svg.replaceChildren?.();
  svg.setAttribute('viewBox', `0 0 ${Math.ceil(totalW)} ${Math.ceil(totalH)}`);
  svg.setAttribute('width', String(Math.ceil(totalW)));
  svg.setAttribute('height', String(Math.ceil(totalH)));
  const doc = svg.ownerDocument;
  const frag = typeof doc?.createDocumentFragment === 'function' ? doc.createDocumentFragment() : null;
  if (frag && !frag.ownerDocument) {
    try { frag.ownerDocument = doc; } catch { /* native DocumentFragment already exposes ownerDocument */ }
  }
  const g = doc.createElementNS(SVG_NS, 'g');
  g.setAttribute('class', 'orbit-heatmap');
  const bodyParent = frag || g;
  if (model.title) svgEl(bodyParent, 'text', { x: totalW / 2, y: 18, 'text-anchor': 'middle', class: 'orbit-heatmap-title', fill: p.ink, 'font-size': 15, 'font-weight': 600, 'font-family': font }, model.title);

  model.columns.forEach((c, i) => {
    const x = rowLabelWidth + cellW * (i + 0.5);
    const shown = colLabels[i];
    const attrs = { fill: p.ink2, 'font-size': 12, 'font-family': font, class: 'orbit-heatmap-column' };
    const textEl = rotate
      ? svgEl(bodyParent, 'text', { ...attrs, x, y: top - 6, 'text-anchor': 'start', transform: `rotate(-40 ${x} ${top - 6})` }, shown)
      : svgEl(bodyParent, 'text', { ...attrs, x, y: top - 7, 'text-anchor': 'middle' }, shown);
    if (shown !== c) svgEl(textEl, 'title', {}, c);
  });

  model.rows.forEach((row, r) => {
    const y = top + cellH * r;
    const label = svgEl(bodyParent, 'text', { x: rowLabelWidth - 10, y: y + cellH / 2, 'text-anchor': 'end', 'dominant-baseline': 'central', fill: p.ink, 'font-size': 13, 'font-family': font, class: 'orbit-heatmap-row' }, fitText(row.label, labelFont, rowLabelWidth - 12));
    if (label.textContent !== row.label) svgEl(label, 'title', {}, row.label);
    row.values.forEach((v, c) => {
      const x = rowLabelWidth + cellW * c;
      const fill = v === null ? mix(p.bg, p.ink, 0.04) : ramp(stops, position(v));
      const cell = svgEl(bodyParent, 'rect', { x: x + 1, y: y + 1, width: cellW - 2, height: cellH - 2, rx: 3, fill, class: 'orbit-heatmap-cell' });
      svgEl(cell, 'title', {}, `${row.label} · ${model.columns[c]}: ${formatNumber(v)}${v === null ? '' : model.unit ? ' ' + model.unit : ''}`);
      if (showValues || v === null) {
        svgEl(bodyParent, 'text', {
          x: x + cellW / 2, y: y + cellH / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 12, 'font-family': font,
          fill: v === null ? p.ink3 : inkOn(fill, p.dark ? '#111111' : p.ink, '#ffffff'), class: 'orbit-heatmap-value', 'font-variant-numeric': 'tabular-nums',
        }, formatNumber(v));
      }
    });
  });

  // Legend: the colour scale with its ends (and centre), aligned with the grid's right edge.
  const legendW = Math.min(180, gridW);
  const lx = rowLabelWidth + gridW - legendW;
  const defs = svgEl(svg, 'defs');
  const gradId = `${svg.id}-heat`;
  const grad = svgEl(defs, 'linearGradient', { id: gradId, x1: 0, x2: 1, y1: 0, y2: 0 });
  for (let i = 0; i <= 8; i++) svgEl(grad, 'stop', { offset: i / 8, 'stop-color': ramp(stops, i / 8) });
  svgEl(bodyParent, 'rect', { x: lx, y: legendY, width: legendW, height: 8, rx: 4, fill: `url(#${gradId})`, class: 'orbit-heatmap-legend' });
  const unit = model.unit ? ` ${model.unit}` : '';
  const legendText = (x, anchor, text) => svgEl(bodyParent, 'text', { x, y: legendY + 24, 'text-anchor': anchor, fill: p.ink2, 'font-size': 11.5, 'font-family': font }, text);
  // Without any value and without a scale, the legend has no ends to name.
  const end = (v) => (empty && !model.scale ? formatNumber(null) : formatNumber(v) + unit);
  legendText(lx, 'start', end(lo));
  legendText(lx + legendW, 'end', end(hi));
  if (center !== null && !(empty && !model.scale)) legendText(lx + legendW / 2, 'middle', formatNumber(center));
  if (frag) g.appendChild(frag);
  svg.appendChild(g);
}

// Mermaid loads this definition once and keeps it until Obsidian quits, also when the plugin is
// turned off, turned on again or updated. Parsing and drawing therefore go to the plugin that runs
// at that moment (globalThis[LIVE]); with the plugin off, a heatmap block shows an error.
function heatmapDefinition() {
  const live = () => {
    const plugin = globalThis[LIVE];
    if (!plugin) throw new Error('Heatmaps need the Diagrams plugin. Turn it on to draw this diagram.');
    return plugin;
  };
  // Each parsed model is keyed by its diagram source so concurrent draws never share mutable db.model.
  const parsedByText = new Map();
  const keepModel = (text, model) => {
    parsedByText.delete(text);
    parsedByText.set(text, model);
    if (parsedByText.size > 128) parsedByText.delete(parsedByText.keys().next().value);
  };
  const db = {
    model: null, title: '', accTitle: '', accDescr: '',
    clear() { this.model = null; this.title = this.accTitle = this.accDescr = ''; },
    setDiagramTitle(t) { this.title = t; }, getDiagramTitle() { return this.title; },
    setAccTitle(t) { this.accTitle = t; }, getAccTitle() { return this.accTitle || this.model?.accTitle || ''; },
    setAccDescription(t) { this.accDescr = t; }, getAccDescription() { return this.accDescr || this.model?.accDescr || ''; },
  };
  const diagram = {
    db,
    parser: {
      parse: async (text) => {
        const model = live().parseHeatmap(text);
        if (db.title && !model.title) model.title = db.title;
        if (db.accTitle && !model.accTitle) model.accTitle = db.accTitle;
        if (db.accDescr && !model.accDescr) model.accDescr = db.accDescr;
        db.model = model;
        keepModel(text, model);
      },
    },
    renderer: {
      draw: (text, id, _version, diagObj) => {
        const plugin = live();
        const cached = text ? parsedByText.get(text) : null;
        if (text) parsedByText.delete(text);
        const model = cached || (text ? plugin.parseHeatmap(text) : null) || diagObj?.db?.model || db.model;
        if (model) plugin.drawHeatmap(model, id);
      },
    },
    styles: () => '',
  };
  return { id: 'heatmap', detector: (text) => /^\s*heatmap\b/i.test(text), loader: async () => ({ id: 'heatmap', diagram }) };
}

module.exports = {
  stripHeatmapComment,
  splitList,
  unquote,
  NUMBER,
  parseRowLine,
  parseHeatmap,
  textWidth,
  fitText,
  formatNumber,
  svgEl,
  drawHeatmap,
  heatmapDefinition,
};
