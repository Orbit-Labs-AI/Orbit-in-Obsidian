'use strict';

const FONT_SIZE = 14;              // Mermaid's base text size; the readable floor is relative to it
const CROP_PAD = 10;               // drawing units kept around the cropped drawing
const FRAME_PAD = 14;              // px; matches --orbit-diagram-pad in styles.css
const REDRAW_SHIFT = 0.06;         // width change that makes width-driven charts draw again
const MIN_CHART = 200;             // px; width-driven charts are never drawn narrower
const RECENT_MS = 5000;            // a width drawn this recently is not drawn again (see mayResize)
const SOURCE_LIMIT = 400;          // diagram sources kept for redrawing
const CHECK_ID = 'mcheck';         // render ids of the check API, whose drawings are not kept
const WIDTH_DRIVEN = new Set(['gantt', 'xychart', 'sankey', 'packet', 'heatmap']);
// The loaded plugin, for the heatmap type: Mermaid keeps the first heatmap definition it loaded for
// as long as Obsidian runs, so that definition asks for the plugin that runs now, also after a reload.
const LIVE = Symbol.for('orbit-diagrams.live');
// Plugins of the Orbit collaboration suite that this one follows when they run.
const IDENTITY_PLUGIN = 'orbit-identity';
const SYNC_PLUGIN = 'orbit-sync';
// Pictures with few labels may shrink further than graphs of boxes and text before they scroll.
const PICTURES = new Set(['pie', 'quadrantChart', 'radar', 'venn']);
const PICTURE_FLOOR = 0.5;
const SOFT_FLOOR = 0.9;            // text may go this far below the smallest size to avoid scrolling
// Charts with a fixed drawing size keep it: only graphs of boxes and text grow.
const NO_GROW = new Set(['pie', 'quadrantChart', 'radar', 'venn', 'xychart', 'sankey', 'gantt', 'packet', 'heatmap', 'treemap', 'journey', 'timeline', 'kanban', 'architecture', 'c4', 'gitGraph']);
// Sankey colours nodes with d3's Tableau 10; they become the series colours in the same order.
const TABLEAU = ['#4e79a7', '#f28e2c', '#e15759', '#76b7b2', '#59a14f', '#edc949', '#af7aa1', '#ff9da7', '#9c755f', '#bab0ab'];
// Pele: Mermaid settings it takes as defaults; a diagram's own front matter still overrides them.
// Sequence diagrams name their actors once, at the top, as with Mermaid before.
const PELE_CONFIG = Object.freeze({ sequence: Object.freeze({ mirrorActors: false }) });
// Inline properties that Pele's zoom gives a drawing in a note; the full view's copy drops them.
const ZOOM_STYLES = ['width', 'height', 'max-width', 'margin', 'display', 'cursor', 'user-select', 'touch-action', 'outline', 'opacity'];
const BODY_CLASSES = ['orbit-diagrams', 'orbit-diagrams-theme', 'orbit-diagrams-fit', 'orbit-diagrams-pele', 'orbit-diagrams-full'];
const SVG_NS = 'http://www.w3.org/2000/svg';
// Performance (Orbit Collab 0.1.0).
const THEME_DELAY = 120;           // ms; theme changes are gathered this long before diagrams follow
const RESIZE_SETTLE = 250;         // ms; a width-driven chart is drawn again once its width stayed this long
const LAZY_MARGIN = '300px 0px';   // Pele: a diagram is drawn when it comes this close to the visible part of a note
const CACHE_CHARS = 4e6;           // Mermaid: drawings kept for notes drawn again (characters of svg text, about 8 MB)
const CACHE_ITEM = 4e5;            // Mermaid: larger drawings are not kept
const ID_TOKEN = '\u0000orbit-id\u0000';
const SLOW_MS = 100;               // a render at least this slow is reported to the suite's diagnostics

// The suite's diagnostics sink (Orbit Collab 0.1.0), when a suite plugin created it: errors and slow renders, never
// note text. Without the sink nothing is recorded.
function diagnose(plugin, level, event, ms, data) {
  const sink = plugin?.app?.orbitDiagnostics;
  if (!sink || sink.version !== 1 || typeof sink.push !== 'function') return;
  try {
    if (!plugin.diagnosticsAttached) { sink.attach?.(plugin.manifest?.id || 'orbit-diagrams'); plugin.diagnosticsAttached = sink; }
    sink.push({ plugin: plugin.manifest?.id || 'orbit-diagrams', build: plugin.manifest?.version, level, event, ms, data });
  } catch { /* diagnostics never break drawing */ }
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
  diagnose,
};
