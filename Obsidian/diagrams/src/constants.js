'use strict';

const FONT_SIZE = 14;
const CROP_PAD = 10;
const FRAME_PAD = 14;
const REDRAW_SHIFT = 0.06;
const MIN_CHART = 200;
const RECENT_MS = 5000;
const SOURCE_LIMIT = 400;
const CHECK_ID = 'mcheck';
const WIDTH_DRIVEN = new Set(['gantt', 'xychart', 'sankey', 'packet', 'heatmap']);
const LIVE = Symbol.for('orbit-diagrams.live');
const IDENTITY_PLUGIN = 'orbit-identity';
const SYNC_PLUGIN = 'orbit-sync';
const PICTURES = new Set(['pie', 'quadrantChart', 'radar', 'venn']);
const PICTURE_FLOOR = 0.5;
const SOFT_FLOOR = 0.9;
const NO_GROW = new Set(['pie', 'quadrantChart', 'radar', 'venn', 'xychart', 'sankey', 'gantt', 'packet', 'heatmap', 'treemap', 'journey', 'timeline', 'kanban', 'architecture', 'c4', 'gitGraph']);
const TABLEAU = ['#4e79a7', '#f28e2c', '#e15759', '#76b7b2', '#59a14f', '#edc949', '#af7aa1', '#ff9da7', '#9c755f', '#bab0ab'];
const PELE_CONFIG = Object.freeze({ sequence: Object.freeze({ mirrorActors: false }) });
const ZOOM_STYLES = ['width', 'height', 'max-width', 'margin', 'display', 'cursor', 'user-select', 'touch-action', 'outline', 'opacity'];
const BODY_CLASSES = ['orbit-diagrams', 'orbit-diagrams-theme', 'orbit-diagrams-fit', 'orbit-diagrams-pele', 'orbit-diagrams-full'];
const SVG_NS = 'http://www.w3.org/2000/svg';
const THEME_DELAY = 120;
const RESIZE_SETTLE = 250;
const LAZY_MARGIN = '300px 0px';
const CACHE_CHARS = 4e6;
const CACHE_ITEM = 4e5;
const ID_TOKEN = '\u0000orbit-id\u0000';
const SLOW_MS = 100;
const PELE_FIRST_API_VERSION = '1.15.0';
const FOLDER_MAP = 'orbit-folders';
const SPLIT_PLUGIN = 'orbit-split-explorer';
const MAP_DELAY_MS = 400;
const FOLDER_MAP_TEXT_CACHE_LIMIT = 64;
const DIAGNOSTICS_SINK_MIN_VERSION = 1;

function acceptsDiagnostics(sink) {
  return Boolean(sink) && Number(sink.version) >= DIAGNOSTICS_SINK_MIN_VERSION && typeof sink.push === 'function';
}

function diagnose(plugin, level, event, ms, data) {
  const sink = plugin?.app?.orbitDiagnostics;
  if (!acceptsDiagnostics(sink)) return;
  try {
    if (!plugin.diagnosticsAttached && !plugin.unloaded) { sink.attach?.(diagnosticsName(plugin)); plugin.diagnosticsAttached = sink; }
    sink.push({ plugin: diagnosticsName(plugin), build: plugin.manifest?.version, level, event, ms, data });
  } catch {}
}

function diagnosticsName(plugin) {
  return plugin.manifest?.id || 'orbit-diagrams';
}

function releaseDiagnostics(plugin) {
  const sink = plugin.diagnosticsAttached;
  if (!sink) return;
  plugin.diagnosticsAttached = null;
  try {
    Promise.resolve(sink.detach?.(diagnosticsName(plugin))).catch(() => {});
  } catch {}
}

module.exports = {
  FONT_SIZE,
  CROP_PAD,
  FRAME_PAD,
  REDRAW_SHIFT,
  MIN_CHART,
  RECENT_MS,
  SOURCE_LIMIT,
  CHECK_ID,
  WIDTH_DRIVEN,
  LIVE,
  IDENTITY_PLUGIN,
  SYNC_PLUGIN,
  PICTURES,
  PICTURE_FLOOR,
  SOFT_FLOOR,
  NO_GROW,
  TABLEAU,
  PELE_CONFIG,
  ZOOM_STYLES,
  BODY_CLASSES,
  SVG_NS,
  THEME_DELAY,
  RESIZE_SETTLE,
  LAZY_MARGIN,
  CACHE_CHARS,
  CACHE_ITEM,
  ID_TOKEN,
  SLOW_MS,
  PELE_FIRST_API_VERSION,
  FOLDER_MAP,
  SPLIT_PLUGIN,
  MAP_DELAY_MS,
  FOLDER_MAP_TEXT_CACHE_LIMIT,
  DIAGNOSTICS_SINK_MIN_VERSION,
  acceptsDiagnostics,
  diagnose,
  releaseDiagnostics,
};
