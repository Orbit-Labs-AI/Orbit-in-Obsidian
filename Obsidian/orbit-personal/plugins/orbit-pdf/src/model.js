"use strict";
// Orbit PDF's settings and the arithmetic behind a page: paper sizes, margins, the defaults of the export dialog, the
// page geometry, page ranges and the header and footer templates. No DOM, no Obsidian: plain values and functions.

const PAPER = { // millimetres, portrait
  A3: [297, 420], A4: [210, 297], A5: [148, 210], B5: [176, 250],
  Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8],
};

const MARGIN_PRESETS = { // top, right, bottom, left in millimetres
  normal: [20, 18, 20, 18],
  narrow: [12.7, 12.7, 12.7, 12.7],
  wide: [25.4, 31.8, 25.4, 31.8],
  none: [0, 0, 0, 0],
};

const PX_PER_MM = 96 / 25.4;
const MAX_PAGE_MM = 5000; // a PDF page can be at most 200 inches long

const DEFAULT_SETTINGS = {
  replaceBuiltin: true,
  pageSize: 'A4',
  customWidth: 210,
  customHeight: 297,
  landscape: false,
  margin: 'normal',
  marginTop: 20,
  marginRight: 18,
  marginBottom: 20,
  marginLeft: 18,
  zoomMode: 'manual',
  scale: 100,
  theme: 'light',
  pageBackground: true,
  includeTitle: true,
  showProperties: false,
  outline: true,
  expandCallouts: true,
  wrapCode: true,
  fitWide: true,
  avoidBreaks: true,
  breakBefore: 'none',
  headerLeft: '',
  headerCenter: '',
  headerRight: '',
  footerLeft: '',
  footerCenter: '{{page}} / {{pages}}',
  footerRight: '',
  hfFontSize: 9,
  fontFamily: '',
  cjkFont: '',
  fontSize: 0,
  internalLinks: 'obsidian',
  usePrintStyles: false,
  customCss: '',
  openAfterExport: true,
  multiMode: 'merge',
  lastDir: '',
};

// Keys that belong to the plugin, not to one export. "Reset" keeps them.
const PLUGIN_KEYS = ['replaceBuiltin', 'customCss', 'lastDir'];

const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function num(value, fallback) {
  const n = typeof value === 'number' ? value : parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
}

function mm(value) {
  return (Math.round(value * 1000) / 1000) + 'mm';
}

function cssString(text) {
  return '"' + String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\a ') + '"';
}

// Turns "{{page}} / {{pages}}" into a CSS content value. Returns null when empty.
function templateToContent(template, vars) {
  const text = String(template || '');
  if (!text.trim()) return null;
  const parts = [];
  const pattern = /\{\{\s*(page|pages|title|date|time|vault)\s*\}\}/gi;
  let last = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parts.push(cssString(text.slice(last, match.index)));
    const key = match[1].toLowerCase();
    if (key === 'page') parts.push('counter(page)');
    else if (key === 'pages') parts.push('counter(pages)');
    else parts.push(cssString(vars[key] === undefined ? '' : vars[key]));
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(cssString(text.slice(last)));
  return parts.join(' ');
}

function normalizeHeading(text) {
  return String(text || '').replace(/[#|^:%[\]]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

// Reads "2-5, 8" into sorted ranges. "total" is the number of pages, or 0 when
// it is not known (then every range must name both ends). An empty text means
// all pages: the result has no ranges.
function parsePageRange(input, total) {
  const invalid = { ok: false, ranges: [], text: '', count: 0 };
  const clean = String(input || '').replace(/[，、;；]/g, ',').replace(/[–—－~～至到]/g, '-').replace(/\s+/g, '');
  if (!clean) return { ok: true, ranges: [], text: '', count: total };
  const found = [];
  for (const part of clean.split(',')) {
    if (!part) continue;
    const match = /^(\d*)(-?)(\d*)$/.exec(part);
    if (!match || (!match[1] && !match[3])) return invalid;
    const from = match[1] ? parseInt(match[1], 10) : 1;
    let to = match[2] ? (match[3] ? parseInt(match[3], 10) : total) : from;
    if (from < 1 || to < from) return invalid;
    if (total > 0) {
      if (from > total) return invalid;
      to = Math.min(to, total);
    }
    found.push([from, to]);
  }
  if (!found.length) return { ok: true, ranges: [], text: '', count: total };
  found.sort((a, b) => a[0] - b[0]);
  const ranges = [found[0]];
  for (const range of found.slice(1)) {
    const last = ranges[ranges.length - 1];
    if (range[0] <= last[1] + 1) last[1] = Math.max(last[1], range[1]);
    else ranges.push(range);
  }
  if (total > 0 && ranges.length === 1 && ranges[0][0] === 1 && ranges[0][1] === total) {
    return { ok: true, ranges: [], text: '', count: total };
  }
  return {
    ok: true,
    ranges,
    text: ranges.map(([from, to]) => (from === to ? String(from) : from + '-' + to)).join(', '),
    count: ranges.reduce((sum, [from, to]) => sum + to - from + 1, 0),
  };
}

function settingsKey(s) {
  const copy = Object.assign({}, s);
  for (const key of ['openAfterExport', 'multiMode', 'lastDir', 'replaceBuiltin']) delete copy[key];
  return JSON.stringify(copy);
}

function computeGeometry(s, noteWidthPx) {
  const single = s.pageSize === 'Single';
  let width;
  let height;
  if (s.pageSize === 'Custom' || single) {
    width = clamp(num(s.customWidth, 210), 30, 3000);
    height = clamp(num(s.customHeight, 297), 30, MAX_PAGE_MM);
  } else {
    const paper = PAPER[s.pageSize] || PAPER.A4;
    width = paper[0];
    height = paper[1];
    if (s.landscape) [width, height] = [height, width];
  }
  const preset = MARGIN_PRESETS[s.margin];
  let [top, right, bottom, left] = preset || [
    num(s.marginTop, 20), num(s.marginRight, 18), num(s.marginBottom, 20), num(s.marginLeft, 18),
  ];
  // Always leave room for the content.
  const maxSide = Math.max(0, (width - 20) / 2);
  const maxEnd = Math.max(0, (height - 20) / 2);
  left = clamp(left, 0, maxSide);
  right = clamp(right, 0, maxSide);
  top = clamp(top, 0, maxEnd);
  bottom = clamp(bottom, 0, maxEnd);

  const contentPx = (width - left - right) * PX_PER_MM;
  let scale = s.zoomMode === 'match' && noteWidthPx > 0 ? contentPx / noteWidthPx : num(s.scale, 100) / 100;
  scale = clamp(scale, 0.1, 2);
  return { single, width, height, top, right, bottom, left, scale, layoutWidth: contentPx / scale };
}

module.exports = {
  PAPER, MARGIN_PRESETS, PX_PER_MM, MAX_PAGE_MM, DEFAULT_SETTINGS, PLUGIN_KEYS,
  sleep, clamp, num, mm, cssString, templateToContent, normalizeHeading, parsePageRange, settingsKey, computeGeometry,
};
