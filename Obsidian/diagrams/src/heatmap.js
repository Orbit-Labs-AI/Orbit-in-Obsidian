'use strict';

const C = require('./constants');
const { mix, inkOn, ramp } = require('./color');

const NUM = '-?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const SCALE_RE = new RegExp(`^(${NUM})\\s*-->\\s*(${NUM})$`);
const PARSE_CACHE = new Map();
const WIDTH_CACHE = new Map();
const COS40 = Math.cos((Math.PI * 2) / 9);
const SIN40 = Math.sin((Math.PI * 2) / 9);
let ctx = null;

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
      continue;
    }
    if (ch === ',' && !quoted) {
      out.push(any ? cur : cur.trim());
      cur = '';
      any = false;
      continue;
    }
    if (!quoted && !any && !cur && /\s/.test(ch)) continue;
    cur += ch;
  }
  if (quoted) throw new Error(`L${line}: quote`);
  out.push(any ? cur : cur.trim());
  return out.map((item) => item.replace(/\s+$/, ''));
}

function unquote(str) {
  const trimmed = str.trim();
  return trimmed.length > 1 && trimmed[0] === '"' && trimmed.endsWith('"')
    ? trimmed.slice(1, -1)
    : trimmed;
}

const cloneModel = (model) => ({
  ...model,
  columns: model.columns.slice(),
  rows: model.rows.map((row) => ({ label: row.label, values: row.values.slice() })),
  scale: model.scale?.slice() || null,
});

function parseRow(line, lineNo) {
  const head = /^row\s+/i.exec(line);
  const rest = head && line.slice(head[0].length).trimEnd();
  if (!rest?.endsWith(']')) return null;
  let quoted = false;
  let at = -1;
  for (let i = 0; i < rest.length - 1; i += 1) {
    if (rest[i] === '"') quoted = !quoted;
    else if (!quoted && rest[i] === '[') at = i;
  }
  if (quoted) throw new Error(`L${lineNo}: quote`);
  const raw = at > 0 ? rest.slice(0, at).trim() : '';
  if (!raw || (raw[0] === '"' ? raw.length < 2 || !raw.endsWith('"') : raw.includes('"'))) return null;
  const label = unquote(raw);
  if (!label && raw[0] !== '"') return null;
  return { label, body: rest.slice(at + 1, -1) };
}

function parseHeatmap(text) {
  const key = String(text ?? '');
  const hit = C.lruGet(PARSE_CACHE, key);
  if (hit) return cloneModel(hit);

  const model = {
    title: '',
    accTitle: '',
    accDescr: '',
    columns: null,
    rows: [],
    scale: null,
    colors: 'sequential',
    center: null,
    values: null,
    unit: '',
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
    if (dir) {
      const name = dir[1].toLowerCase();
      const val = dir[2].trim();
      let match;
      if (name === 'title') { model.title = unquote(val); return; }
      if (name === 'unit') { model.unit = unquote(val); return; }
      if (name === 'acctitle') { model.accTitle = val; return; }
      if (name === 'accdescr') { model.accDescr = val; return; }
      if (name === 'columns' && (match = /^\[(.*)\]$/.exec(val))) { model.columns = splitList(match[1], lineNo); return; }
      if (name === 'scale' && (match = SCALE_RE.exec(val))) { model.scale = [Number(match[1]), Number(match[2])]; return; }
      if (name === 'colors' && /^(sequential|diverging|risk)$/i.test(val)) { model.colors = val.toLowerCase(); return; }
      if (name === 'center' && new RegExp(`^${NUM}$`).test(val)) { model.center = Number(val); return; }
      if (name === 'values' && /^(on|off)$/i.test(val)) { model.values = val.toLowerCase() === 'on'; return; }
    }
    const row = parseRow(line, lineNo);
    if (!row) throw new Error(`L${lineNo}: ${line}`);
    const values = splitList(row.body, lineNo).map((item) => {
      if (!item || item === '-') return null;
      const num = Number(item);
      if (!Number.isFinite(num)) throw new Error(`L${lineNo}: ${item}`);
      return num;
    });
    model.rows.push({ label: row.label, values });
  });
  if (!model.columns?.length || model.columns.every((c) => !c.trim())) throw new Error('No columns');
  if (!model.rows.length) throw new Error('No rows');
  for (const row of model.rows) {
    if (row.values.length !== model.columns.length) throw new Error(`Row ${row.label}`);
  }
  C.lruSet(PARSE_CACHE, key, cloneModel(model), 128);
  return model;
}

function measure(str, font) {
  ctx ||= typeof document !== 'undefined' ? document.createElement('canvas')?.getContext?.('2d') || null : null;
  if (!ctx) return str.length * 7.2;
  ctx.font = font;
  return ctx.measureText(str).width;
}

function textWidth(text, font) {
  const str = String(text || '');
  if (!str) return 0;
  const key = `${font}\0${str}`;
  const hit = C.lruGet(WIDTH_CACHE, key);
  if (hit !== undefined) return hit;
  const width = measure(str, font);
  if (ctx && (typeof document === 'undefined' || document.fonts?.status !== 'loading')) {
    C.lruSet(WIDTH_CACHE, key, width, 2048);
  }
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

function svgEl(parent, tag, attrs, text) {
  const el = (parent.ownerDocument || document).createElementNS(C.SVG_NS, tag);
  for (const key in attrs) el.setAttribute(key, String(attrs[key]));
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

  const center = model.colors === 'diverging'
    ? (model.center ?? (Math.min(lo, hi) < 0 && Math.max(lo, hi) > 0 ? 0 : (lo + hi) / 2))
    : null;
  const stops = palette[model.colors] || palette.sequential;
  const asc = hi >= lo;
  const position = (val) => {
    if (center === null) return (val - lo) / (hi - lo);
    if (val === center) return 0.5;
    const low = asc ? val < center : val > center;
    const span = (low ? lo : hi) - center;
    if (Math.abs(span) < 1e-9) return low ? 0 : 1;
    return 0.5 * (1 + ((low ? -1 : 1) * (val - center)) / span);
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
  svg.setAttribute('viewBox', `0 0 ${totW} ${totH}`);
  svg.setAttribute('width', String(totW));
  svg.setAttribute('height', String(totH));

  const doc = svg.ownerDocument;
  const frag = doc.createDocumentFragment();
  const group = doc.createElementNS(C.SVG_NS, 'g');
  group.setAttribute('class', 'orbit-heatmap');
  const txt = (x, y, size, fill, anchor, cls, content, extra) => svgEl(frag, 'text', {
    x,
    y,
    'font-family': font,
    'font-size': size,
    fill,
    'text-anchor': anchor,
    ...(cls ? { class: `orbit-heatmap-${cls}` } : {}),
    ...extra,
  }, content);

  if (model.title) txt(totW / 2, 18, 15, palette.ink, 'middle', 'title', model.title, { 'font-weight': 600 });

  model.columns.forEach((col, i) => {
    const x = rowW + cellW * (i + 0.5);
    const shown = colLabels[i];
    const el = txt(
      x,
      top - (rotated ? 6 : 7),
      12,
      palette.ink2,
      rotated ? 'start' : 'middle',
      'column',
      shown,
      rotated ? { transform: `rotate(-40 ${x} ${top - 6})` } : {},
    );
    if (shown !== col) svgEl(el, 'title', {}, col);
  });

  model.rows.forEach((row, r) => {
    const y = top + cellH * r;
    const cy = y + cellH / 2;
    const shown = fitText(row.label, labelFont, rowW - 12);
    const lbl = txt(rowW - 10, cy, 13, palette.ink, 'end', 'row', shown, { 'dominant-baseline': 'central' });
    if (shown !== row.label) svgEl(lbl, 'title', {}, row.label);
    row.values.forEach((val, c) => {
      const x = rowW + cellW * c;
      const fill = val === null ? mix(palette.bg, palette.ink, 0.04) : ramp(stops, position(val));
      const tip = `${row.label} · ${model.columns[c]}: ${fmt(val)}${val === null || !model.unit ? '' : ` ${model.unit}`}`;
      const rect = svgEl(frag, 'rect', {
        x: x + 1,
        y: y + 1,
        width: cellW - 2,
        height: cellH - 2,
        rx: 3,
        fill,
        class: 'orbit-heatmap-cell',
      });
      svgEl(rect, 'title', {}, tip);
      if (showValues || val === null) {
        const ink = val === null ? palette.ink3 : inkOn(fill, palette.dark ? '#111111' : palette.ink, '#ffffff');
        txt(x + cellW / 2, cy, 12, ink, 'middle', 'value', fmt(val), {
          'dominant-baseline': 'central',
          'font-variant-numeric': 'tabular-nums',
        });
      }
    });
  });

  const lw = Math.min(180, gridW);
  const lx = rowW + gridW - lw;
  const gid = `${svg.id}-heat`;
  const grad = svgEl(svgEl(svg, 'defs'), 'linearGradient', { id: gid, x1: 0, x2: 1, y1: 0, y2: 0 });
  for (let i = 0; i <= 8; i += 1) {
    svgEl(grad, 'stop', { offset: i / 8, 'stop-color': ramp(stops, i / 8) });
  }
  svgEl(frag, 'rect', {
    x: lx,
    y: legY,
    width: lw,
    height: 8,
    rx: 4,
    fill: `url(#${gid})`,
    class: 'orbit-heatmap-legend',
  });
  const unit = model.unit ? ` ${model.unit}` : '';
  const end = (val) => (empty && !model.scale ? '–' : fmt(val) + unit);
  const ticks = [
    [lx, 'start', end(lo)],
    [lx + lw, 'end', end(hi)],
    ...(center !== null && !(empty && !model.scale) ? [[lx + lw / 2, 'middle', fmt(center)]] : []),
  ];
  for (const [x, anchor, text] of ticks) txt(x, legY + 24, 11.5, palette.ink2, anchor, '', text);
  group.appendChild(frag);
  svg.appendChild(group);
}

function heatmapDefinition() {
  const live = () => {
    const plugin = globalThis[C.LIVE];
    if (!plugin) throw new Error('No Diagrams');
    return plugin;
  };
  const parsed = new Map();
  const db = {
    model: null,
    title: '',
    accTitle: '',
    accDescr: '',
    clear: () => {
      db.model = null;
      db.title = '';
      db.accTitle = '';
      db.accDescr = '';
    },
    setDiagramTitle: (t) => { db.title = t; },
    getDiagramTitle: () => db.title,
    setAccTitle: (t) => { db.accTitle = t; },
    getAccTitle: () => db.accTitle || db.model?.accTitle || '',
    setAccDescription: (t) => { db.accDescr = t; },
    getAccDescription: () => db.accDescr || db.model?.accDescr || '',
  };
  const diagram = {
    db,
    styles: () => '',
    parser: {
      parse: async (text) => {
        const model = live().parseHeatmap(text);
        for (const key of ['title', 'accTitle', 'accDescr']) {
          if (db[key] && !model[key]) model[key] = db[key];
        }
        db.model = model;
        C.lruSet(parsed, text, model, 128);
      },
    },
    renderer: {
      draw: (text, id, _ver, diag) => {
        const plugin = live();
        const hit = text && parsed.get(text);
        if (text) parsed.delete(text);
        const model = hit || (text ? plugin.parseHeatmap(text) : null) || diag?.db?.model || db.model;
        if (model) plugin.drawHeatmap(model, id);
      },
    },
  };
  return {
    id: 'heatmap',
    detector: (text) => /^\s*heatmap\b/i.test(text),
    loader: async () => ({ id: 'heatmap', diagram }),
  };
}

module.exports = {
  unquote,
  parseHeatmap,
  textWidth,
  forgetTextWidths,
  fitText,
  svgEl,
  drawHeatmap,
  heatmapDefinition,
};
