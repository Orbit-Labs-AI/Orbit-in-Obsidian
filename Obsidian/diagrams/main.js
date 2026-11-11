'use strict';

/*
 * Diagrams (Orbit Labs) — calm, theme-aware Mermaid diagrams that fit their space.
 *
 * Obsidian draws every ```mermaid block itself: up to 1.14 with the Mermaid build it bundles,
 * from 1.15 with Pele, its own renderer of Mermaid syntax. This plugin keeps that renderer and
 * changes what happens around it. With Mermaid (Obsidian 1.14):
 *  - Theme: one palette read from the current Obsidian theme (background, text, accent),
 *    drawn natively in light and dark mode instead of Obsidian's colour inversion. Nodes can
 *    take the classes accent, ok, warn, crit and muted; charts use a colour-blind-safe series
 *    order.
 *  - Fit: each diagram is cropped to its drawing and scaled to the space it has. Small ones
 *    grow a little, tall ones stop at the visible height, and text never shrinks below a
 *    readable size: wide diagrams first use the pane's margins in Reading view, then scroll.
 *    Width-driven charts (Gantt, XY, Sankey, packet, heatmap) are drawn again at the new width.
 *  - Full view: a button opens a diagram at full size, with zoom and pan.
 *  - Heatmap: a `heatmap` diagram type for a matrix of numbers.
 *
 * Pele (Obsidian 1.15 and later) takes its colours from CSS variables and fits each diagram to its
 * width and zooms it itself. The same look is then CSS (styles.css): the palette mixed from the
 * theme, the frame and the style classes. The plugin wraps Pele's mount, so diagrams keep the text
 * size and sequence layout of the Mermaid version and heatmaps are drawn here, and the zoom
 * buttons and the full-size button show only while the pointer is over a diagram.
 *
 * Plain CommonJS with no build step: this file is the source. Obsidian supplies `obsidian`
 * and Mermaid or Pele (loadMermaid); there are no other dependencies and no network requests.
 */

const { Plugin, PluginSettingTab, Setting, Modal, Component, MarkdownRenderChild, MarkdownRenderer, debounce, loadMermaid, setIcon, setTooltip, moment } = require('obsidian');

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

/* ---------- Settings ---------- */

const DEFAULTS = Object.freeze({
  theme: true,
  fit: true,
  wide: true,
  reflow: true,
  grow: 115,
  maxHeight: 85,
  minFont: 11,
  fullView: true,
  language: 'zh',
});

const LIMITS = { grow: [100, 160], maxHeight: [40, 100], minFont: [8, 14] };
const CHOICES = { language: ['auto', 'en', 'zh'] };

// Keeps known keys only, with values of the right type and in range.
function sanitizeSettings(saved) {
  const settings = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS)) {
    const value = saved?.[key];
    if (typeof DEFAULTS[key] === 'boolean' && typeof value === 'boolean') settings[key] = value;
    else if (LIMITS[key] && Number.isFinite(value)) settings[key] = Math.round(Math.min(Math.max(value, LIMITS[key][0]), LIMITS[key][1]));
    else if (CHOICES[key] && CHOICES[key].includes(value)) settings[key] = value;
  }
  return settings;
}

/* ---------- Strings ---------- */

const STRINGS = {
  en: {
    fullView: 'Open full size', fit: 'Fit', actual: 'Actual size', zoomIn: 'Zoom in', zoomOut: 'Zoom out',
    redraw: 'Redraw diagrams',
    look: 'Look', size: 'Size', other: 'Other',
    theme: 'Orbit theme', themeDesc: 'Draw diagrams in colours read from the current theme, in light and dark mode, inside a quiet frame.',
    fitName: 'Fit to the space', fitDesc: 'Crop each diagram to its drawing and scale it to the width and height it has.',
    wide: 'Wide diagrams use the pane', wideDesc: 'In Reading view, a diagram too wide for the line may extend into the pane margins.',
    reflow: 'Turn wide flowcharts', reflowDesc: 'Where a left-to-right flowchart would need scrolling, draw it top-down; it turns back when there is room again.',
    grow: 'Largest enlargement', growDesc: (n) => `Small diagrams grow up to this percentage. Default ${n} %.`,
    maxHeight: 'Tallest diagram', maxHeightDesc: (n) => `Percentage of the visible height. Taller diagrams shrink, down to the smallest text size. Default ${n} %.`,
    minFont: 'Smallest text size', minFontDesc: (n) => `Pixels. Below it a diagram keeps its size and its frame scrolls. Default ${n}.`,
    fullViewName: 'Full-size button', fullViewDesc: 'Show a button that opens a diagram with zoom and pan.',
    language: 'Language', languageDesc: 'Words in these settings and on buttons.', languageAuto: 'Follow Obsidian',
    languageSuite: (name) => `Follows Orbit Identity: ${name}. Change it in Orbit Identity’s settings.`,
    team: 'Team', teamTip: 'The team shares this setting: every member gets the same value.',
    teamIntro: (maintainers) => `Team settings · managed by ${maintainers}. Settings marked Team are the same for every member and can only be changed by them; Orbit Sync applies them on this device.`,
    teamMaintainer: 'Team settings: the settings marked Team are the same for every member, and as a maintainer your changes reach everyone through Orbit Sync.',
    reset: 'Reset settings', resetDesc: 'Restore every option on this page to its default.', resetButton: 'Reset',
    mapUpper: 'Upper', mapMiddle: 'Middle', mapAgent: 'Lower (Agent)',
  },
  zh: {
    fullView: '全尺寸查看', fit: '适应窗口', actual: '实际大小', zoomIn: '放大', zoomOut: '缩小',
    redraw: '重新绘制图表',
    look: '外观', size: '尺寸', other: '其他',
    theme: 'Orbit 主题', themeDesc: '按当前主题的颜色绘制图表，浅色和深色模式各自绘制，外加一个安静的边框。',
    fitName: '适应空间', fitDesc: '把每张图裁到绘制内容，并按可用的宽度和高度缩放。',
    wide: '宽图使用整个窗格', wideDesc: '阅读视图中，超出行宽的图可以伸入窗格两侧的空白。',
    reflow: '宽流程图自动转向', reflowDesc: '从左到右的流程图放不下、需要滚动时，改为从上到下绘制；空间够了再转回来。',
    grow: '最大放大比例', growDesc: (n) => `小图最多放大到这个百分比。默认 ${n} %。`,
    maxHeight: '最大高度', maxHeightDesc: (n) => `占可见高度的百分比。更高的图会缩小，但不小于最小字号。默认 ${n} %。`,
    minFont: '最小字号', minFontDesc: (n) => `像素。图再缩小就会低于它时，图保持大小，边框内可以滚动。默认 ${n}。`,
    fullViewName: '全尺寸按钮', fullViewDesc: '显示一个按钮，用来放大查看图表，可以缩放和拖动。',
    language: '语言', languageDesc: '设置页和按钮上的文字。', languageAuto: '跟随 Obsidian',
    languageSuite: (name) => `跟随 Orbit Identity：${name}。请在 Orbit Identity 的设置中修改。`,
    team: '团队', teamTip: '这是团队共享的设置：每位成员的值都相同。',
    teamIntro: (maintainers) => `团队设置 · 由 ${maintainers} 统一管理。标有“团队”的设置对每位成员都相同，只能由维护者修改，Orbit Sync 会把它们应用到本设备。`,
    teamMaintainer: '团队设置：标有“团队”的设置对每位成员都相同。你是维护者，你的修改会通过 Orbit Sync 同步给所有人。',
    reset: '恢复默认', resetDesc: '把本页所有选项恢复为默认值。', resetButton: '恢复',
    mapUpper: '上层', mapMiddle: '中层', mapAgent: '下层（智能体）',
  },
};

/* ---------- Colour ---------- */

let probeContext = null;

// Any CSS colour → { r, g, b, a } (0–255, alpha 0–1), through a 1×1 canvas so every syntax the
// browser knows (color-mix, oklch, color(srgb …)) is resolved.
function parseColor(css) {
  if (!probeContext) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    probeContext = canvas.getContext('2d', { willReadFrequently: true });
  }
  const ctx = probeContext;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = '#000000';
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return { r, g, b, a: a / 255 };
}

const toHex = ({ r, g, b }) => '#' + [r, g, b].map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');

function rgbOf(color) {
  if (typeof color !== 'string') return color;
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return parseColor(color);
  const n = parseInt(m[1], 16);
  return { r: n >> 16, g: (n >> 8) & 255, b: n & 255, a: 1 };
}

// A translucent colour laid over a background, as it shows on screen.
function flatten(color, background) {
  const c = rgbOf(color), b = rgbOf(background);
  const a = c.a ?? 1;
  return toHex({ r: c.r * a + b.r * (1 - a), g: c.g * a + b.g * (1 - a), b: c.b * a + b.b * (1 - a) });
}

const linear = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const gamma = v => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

function toOklab(color) {
  const { r, g, b } = rgbOf(color);
  const [lr, lg, lb] = [linear(r), linear(g), linear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function fromOklab([L, A, B]) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return toHex({
    r: gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  });
}

// Perceptual mix: t = 0 gives a, t = 1 gives b.
function mix(a, b, t) {
  const x = toOklab(a), y = toOklab(b);
  return fromOklab(x.map((v, i) => v + (y[i] - v) * t));
}

function luminance(color) {
  const { r, g, b } = rgbOf(color);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// The ink of the two that reads better on a fill.
const inkOn = (fill, dark, light) => (contrast(fill, dark) >= contrast(fill, light) ? dark : light);

// A colour along a list of stops, t from 0 to 1.
function ramp(stops, t) {
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  return mix(stops[i], stops[i + 1], x - i);
}

/* ---------- Palette ---------- */

// Series colours in a fixed, colour-blind-safe order (blue, orange, aqua, yellow, magenta,
// green, violet, red), stepped separately for light and dark surfaces.
const SERIES = {
  light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'],
  dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'],
};
const STATUS = { ok: '#0ca30c', warn: '#fab219', serious: '#ec835a', crit: '#d03b3b' };
const SEQUENTIAL = { light: ['#e8f1fd', '#9ec5f4', '#5598e7', '#256abf', '#0d366b'], dark: ['#1d2a3d', '#1c5cab', '#2a78d6', '#6da7ec', '#cde2fb'] };
const DIVERGING = { light: ['#1c5cab', '#86b6ef', '#f0efec', '#f0a29f', '#b8332f'], dark: ['#6da7ec', '#235089', '#383835', '#8c3634', '#ef8a87'] };

// Reads the theme in the context where notes render.
function readTheme(doc) {
  const probe = doc.createElement('div');
  probe.className = 'markdown-rendered orbit-diagrams-probe';
  doc.body.appendChild(probe);
  const style = doc.defaultView.getComputedStyle(probe);
  const color = (variable, fallback) => {
    probe.style.color = fallback;
    probe.style.color = `var(${variable}, ${fallback})`;
    return parseColor(style.color);
  };
  const dark = doc.body.classList.contains('theme-dark');
  const theme = {
    dark,
    bg: color('--background-primary', dark ? '#1e1e1e' : '#ffffff'),
    text: color('--text-normal', dark ? '#dadada' : '#222222'),
    muted: color('--text-muted', dark ? '#b3b3b3' : '#5c5c5c'),
    faint: color('--text-faint', dark ? '#666666' : '#ababab'),
    accent: color('--color-accent', 'var(--interactive-accent, #7852ee)'),
  };
  probe.style.fontFamily = 'var(--font-text)';
  theme.font = cleanFont(style.fontFamily, 'sans-serif');
  probe.style.fontFamily = 'var(--font-monospace)';
  theme.mono = cleanFont(style.fontFamily, 'monospace');
  probe.remove();
  return theme;
}

// Obsidian's stacks start with a "??" placeholder and repeat the default stack; keep each family once.
function cleanFont(stack, fallback) {
  const families = (stack || '').match(/"[^"]*"|'[^']*'|[^,]+/g) || [];
  const seen = new Set();
  const kept = [];
  for (const raw of families) {
    const family = raw.trim();
    const key = family.replace(/^["']|["']$/g, '').toLowerCase();
    if (!key || key === '??' || seen.has(key)) continue;
    seen.add(key);
    kept.push(family);
  }
  return kept.length ? kept.join(', ') : fallback;
}

function buildPalette(theme) {
  const dark = theme.dark;
  const bg = toHex(theme.bg);
  const ink = flatten(theme.text, bg);
  const ink2 = flatten(theme.muted, bg);
  const ink3 = flatten(theme.faint, bg);
  const accent = flatten(theme.accent, bg);
  const shade = t => mix(bg, ink, t);
  const tone = c => ({
    fill: mix(bg, c, dark ? 0.24 : 0.12),
    border: mix(bg, c, dark ? 0.7 : 0.62),
    ink: dark ? mix(c, '#ffffff', 0.5) : mix(c, ink, 0.5),
    solid: c,
  });
  const series = SERIES[dark ? 'dark' : 'light'];
  return {
    dark, bg, ink, ink2, ink3, accent,
    font: theme.font, mono: theme.mono,
    node: shade(dark ? 0.075 : 0.035),
    nodeBorder: shade(dark ? 0.3 : 0.24),
    cluster: shade(dark ? 0.035 : 0.022),
    clusterBorder: shade(dark ? 0.17 : 0.13),
    line: shade(dark ? 0.55 : 0.5),
    grid: shade(dark ? 0.13 : 0.1),
    axis: shade(dark ? 0.32 : 0.28),
    tones: { accent: tone(accent), ok: tone(STATUS.ok), warn: tone(STATUS.warn), crit: tone(STATUS.crit) },
    muted: { fill: bg, border: shade(dark ? 0.32 : 0.28), ink: ink2 },
    series,
    sections: series.map(c => mix(bg, c, dark ? 0.32 : 0.17)),
    sectionBorders: series.map(c => mix(bg, c, dark ? 0.6 : 0.45)),
    sequential: SEQUENTIAL[dark ? 'dark' : 'light'],
    diverging: DIVERGING[dark ? 'dark' : 'light'],
    risk: [mix(bg, STATUS.ok, dark ? 0.35 : 0.28), mix(bg, STATUS.warn, dark ? 0.45 : 0.5), mix(bg, STATUS.serious, dark ? 0.55 : 0.62), mix(bg, STATUS.crit, dark ? 0.7 : 0.72)],
  };
}

/* ---------- Mermaid configuration ---------- */

function themeVariables(p) {
  const v = {
    darkMode: p.dark, background: p.bg, fontFamily: p.font, fontSize: `${FONT_SIZE}px`,
    primaryColor: p.node, primaryTextColor: p.ink, primaryBorderColor: p.nodeBorder,
    secondaryColor: p.tones.accent.fill, secondaryTextColor: p.ink, secondaryBorderColor: p.tones.accent.border,
    tertiaryColor: p.cluster, tertiaryTextColor: p.ink, tertiaryBorderColor: p.clusterBorder,
    mainBkg: p.node, nodeBkg: p.node, nodeBorder: p.nodeBorder, nodeTextColor: p.ink, textColor: p.ink, titleColor: p.ink,
    lineColor: p.line, defaultLinkColor: p.line, arrowheadColor: p.line, border2: p.clusterBorder,
    clusterBkg: p.cluster, clusterBorder: p.clusterBorder, edgeLabelBackground: p.bg, labelBackgroundColor: p.bg,
    // Sequence
    actorBkg: p.node, actorBorder: p.nodeBorder, actorTextColor: p.ink, actorLineColor: p.axis,
    signalColor: p.ink2, signalTextColor: p.ink, labelBoxBkgColor: p.cluster, labelBoxBorderColor: p.clusterBorder,
    labelTextColor: p.ink2, loopTextColor: p.ink2, sequenceNumberColor: p.bg,
    noteBkgColor: p.tones.warn.fill, noteTextColor: p.ink, noteBorderColor: p.tones.warn.border,
    activationBkgColor: p.tones.accent.fill, activationBorderColor: p.tones.accent.border,
    // Gantt
    sectionBkgColor: mix(p.bg, p.ink, 0.03), altSectionBkgColor: p.bg, sectionBkgColor2: mix(p.bg, p.ink, 0.03),
    excludeBkgColor: mix(p.bg, p.ink, p.dark ? 0.05 : 0.04), gridColor: p.grid, todayLineColor: p.tones.crit.solid,
    taskBkgColor: p.tones.accent.fill, taskBorderColor: p.tones.accent.border, taskTextColor: p.ink,
    taskTextLightColor: p.ink, taskTextDarkColor: p.ink, taskTextOutsideColor: p.ink, taskTextClickableColor: p.accent,
    activeTaskBkgColor: mix(p.bg, p.accent, p.dark ? 0.42 : 0.3), activeTaskBorderColor: p.accent,
    doneTaskBkgColor: mix(p.bg, p.ink, p.dark ? 0.14 : 0.08), doneTaskBorderColor: mix(p.bg, p.ink, 0.28),
    critBkgColor: p.tones.crit.fill, critBorderColor: p.tones.crit.border, vertLineColor: p.ink2,
    // State, class, entity relationship, requirement
    stateBkg: p.node, stateLabelColor: p.ink, labelColor: p.ink, altBackground: p.cluster,
    compositeBackground: p.cluster, compositeBorder: p.clusterBorder, compositeTitleBackground: p.cluster,
    transitionColor: p.line, transitionLabelColor: p.ink2, specialStateColor: p.ink2, innerEndBackground: p.ink2,
    errorBkgColor: p.tones.crit.fill, errorTextColor: p.tones.crit.ink, classText: p.ink,
    attributeBackgroundColorOdd: p.bg, attributeBackgroundColorEven: mix(p.bg, p.ink, 0.03), rowOdd: p.bg, rowEven: mix(p.bg, p.ink, 0.03),
    requirementBackground: p.node, requirementBorderColor: p.nodeBorder, requirementBorderSize: '1', requirementTextColor: p.ink,
    relationColor: p.line, relationLabelBackground: p.bg, relationLabelColor: p.ink2,
    personBkg: p.node, personBorder: p.nodeBorder,
    // Pie
    pieTitleTextSize: '15px', pieTitleTextColor: p.ink, pieSectionTextSize: '13px', pieSectionTextColor: '#ffffff',
    pieLegendTextSize: '13px', pieLegendTextColor: p.ink, pieStrokeColor: p.bg, pieStrokeWidth: '2px',
    pieOuterStrokeWidth: '0px', pieOuterStrokeColor: p.bg, pieOpacity: '1',
    // Quadrant
    quadrant1Fill: mix(p.bg, p.series[0], p.dark ? 0.2 : 0.1), quadrant2Fill: mix(p.bg, p.series[2], p.dark ? 0.2 : 0.1),
    quadrant3Fill: mix(p.bg, p.ink, p.dark ? 0.06 : 0.035), quadrant4Fill: mix(p.bg, p.series[3], p.dark ? 0.2 : 0.11),
    quadrant1TextFill: p.ink2, quadrant2TextFill: p.ink2, quadrant3TextFill: p.ink2, quadrant4TextFill: p.ink2,
    quadrantPointFill: p.accent, quadrantPointTextFill: p.ink, quadrantXAxisTextFill: p.ink2, quadrantYAxisTextFill: p.ink2,
    quadrantInternalBorderStrokeFill: p.bg, quadrantExternalBorderStrokeFill: p.clusterBorder, quadrantTitleFill: p.ink,
    // Git
    commitLabelColor: p.ink, commitLabelBackground: mix(p.bg, p.ink, 0.06), commitLabelFontSize: '11px',
    tagLabelColor: p.tones.accent.ink, tagLabelBackground: p.tones.accent.fill, tagLabelBorder: p.tones.accent.border, tagLabelFontSize: '11px',
    // Architecture
    archEdgeColor: p.line, archEdgeArrowColor: p.line, archEdgeWidth: '1.5', archGroupBorderColor: p.clusterBorder, archGroupBorderWidth: '1px',
    // Venn
    vennTitleTextColor: p.ink, vennSetTextColor: p.ink,
    // Journey (its colour arrays in the config would be appended to Mermaid's, so they are set here)
    faceColor: mix(p.bg, STATUS.warn, p.dark ? 0.3 : 0.22),
    scaleLabelColor: p.ink2,
    xyChart: {
      backgroundColor: p.bg, titleColor: p.ink,
      xAxisLabelColor: p.ink2, xAxisTitleColor: p.ink2, xAxisTickColor: p.axis, xAxisLineColor: p.axis,
      yAxisLabelColor: p.ink2, yAxisTitleColor: p.ink2, yAxisTickColor: p.axis, yAxisLineColor: p.axis,
      plotColorPalette: p.series.join(','),
    },
    packet: {
      startByteColor: p.ink3, endByteColor: p.ink3, labelColor: p.ink, titleColor: p.ink, blockStrokeColor: p.nodeBorder,
      blockStrokeWidth: '1', blockFillColor: p.node, byteFontSize: '10px', labelFontSize: '12px', titleFontSize: '14px',
    },
    treemap: {
      sectionStrokeColor: p.clusterBorder, sectionStrokeWidth: '1', sectionFillColor: p.cluster, leafStrokeColor: p.bg,
      leafStrokeWidth: '2', leafFillColor: p.node, labelColor: p.ink, labelFontSize: '13px', valueColor: p.ink2,
      valueFontSize: '12px', titleColor: p.ink, titleFontSize: '15px',
    },
    radar: {
      axisColor: p.axis, axisStrokeWidth: 1, axisLabelFontSize: 12, curveOpacity: 0.22, curveStrokeWidth: 2,
      graticuleColor: p.grid, graticuleOpacity: 0, graticuleStrokeWidth: 1, legendBoxSize: 12, legendFontSize: 12,
    },
  };
  for (let i = 0; i < 12; i++) {
    const k = i % p.series.length;
    v[`cScale${i}`] = p.sections[k];
    v[`cScaleLabel${i}`] = p.ink;
    v[`cScalePeer${i}`] = p.sectionBorders[k];
    v[`cScaleInv${i}`] = p.series[k];
    v[`pie${i + 1}`] = p.series[k];
  }
  for (let i = 0; i < 6; i++) v[`actor${i}`] = p.series[i];
  for (let i = 0; i < 8; i++) {
    v[`git${i}`] = p.series[i];
    v[`gitBranchLabel${i}`] = inkOn(p.series[i], '#111111', '#ffffff');
    v[`gitInv${i}`] = p.bg;
    v[`fillType${i}`] = p.sections[i];
    v[`venn${i + 1}`] = p.series[i];
  }
  for (let i = 0; i < 5; i++) {
    v[`surface${i}`] = mix(p.bg, p.ink, 0.03 + 0.03 * i);
    v[`surfacePeer${i}`] = mix(p.bg, p.ink, 0.15 + 0.04 * i);
  }
  return v;
}

// Extra rules, scoped by Mermaid to each diagram's id. They are in place while Mermaid measures
// labels, so sizes stay exact.
function themeCss(p) {
  const tones = Object.entries(p.tones).map(([name, t]) => `
    .node.${name} > rect, .node.${name} > polygon, .node.${name} > circle, .node.${name} > ellipse, .node.${name} > path,
    .node.${name} .label-container, .node.${name} .basic { fill: ${t.fill}; stroke: ${t.border}; }
    .node.${name} .label-container > path[fill]:not([fill="none"]) { fill: ${t.fill}; }
    .node.${name} .label-container > path[stroke]:not([stroke="none"]) { stroke: ${t.border}; }
    .node.${name} .nodeLabel, .node.${name} .nodeLabel p, .node.${name} text { color: ${t.ink}; fill: ${t.ink}; }`).join('');
  return `
    .label, .nodeLabel, .edgeLabel, .cluster-label { font-family: ${p.font}; }
    .node rect, .node polygon, .node circle, .node ellipse, .node path, .node .label-container { stroke-width: 1px; }
    .cluster rect { rx: 10px; ry: 10px; stroke-width: 1px; }
    .node > rect.basic:not([rx]) { rx: 4px; ry: 4px; }
    .node > rect.basic[rx="5"] { rx: 10px; ry: 10px; }
    .cluster-label .nodeLabel, .cluster-label .nodeLabel p, .cluster-label span { color: ${p.ink2}; font-size: 12.5px; font-weight: 600; }
    .cluster text { fill: ${p.ink2}; font-weight: 600; }
    .edgeLabel, .edgeLabel p, .edgeLabel span { color: ${p.ink2}; background-color: ${p.bg}; font-size: 12.5px; }
    .edgeLabel rect, .labelBkg { fill: ${p.bg}; background-color: ${p.bg}; opacity: 1; }
    .flowchart-link, .edgePath .path, .relation, .transition, .messageLine0, .messageLine1 { stroke-linecap: round; }
    .flowchart-link { stroke-width: 1.3px; }
    marker path { stroke-width: 0; }
    .flowchartTitleText, .titleText, .pieTitleText, text.title, text[font-size="4ex"] { fill: ${p.ink}; font-weight: 600; font-size: 15px; }
    ${tones}
    .node.muted > rect, .node.muted > polygon, .node.muted > circle, .node.muted > ellipse, .node.muted > path,
    .node.muted .label-container, .node.muted .basic { fill: ${p.muted.fill}; stroke: ${p.muted.border}; stroke-dasharray: 4 3; }
    .node.muted .label-container > path[fill]:not([fill="none"]) { fill: ${p.muted.fill}; }
    .node.muted .label-container > path[stroke]:not([stroke="none"]) { stroke: ${p.muted.border}; stroke-dasharray: 4 3; }
    .node.muted .nodeLabel, .node.muted .nodeLabel p, .node.muted text { color: ${p.muted.ink}; fill: ${p.muted.ink}; }
    rect.actor, .actor-box { stroke-width: 1px; }
    text.actor > tspan { font-weight: 500; }
    .actor-line { stroke-dasharray: 2 3; }
    .loopLine { stroke: ${p.clusterBorder}; stroke-dasharray: 3 3; }
    .labelBox { rx: 3px; }
    .note { rx: 6px; ry: 6px; }
    .sequenceNumber { font-size: 11px; font-weight: 600; }
    .task { rx: 4px; ry: 4px; }
    .grid .tick line { stroke-opacity: 1; }
    .grid path { stroke-width: 0; }
    .sectionTitle { fill: ${p.ink2}; font-weight: 600; }
    .pieCircle { stroke-linejoin: round; }
    .legend text { fill: ${p.ink}; }
    .commit-label-bkg { rx: 4px; ry: 4px; }
    .mindmap-node .node-bkg, .section-root rect, .section-root path { stroke-width: 0; }
    .mindmap-node:not(.section-root) .nodeLabel, .mindmap-node:not(.section-root) span, .mindmap-node:not(.section-root) p { color: ${p.ink}; }
    .section-root .nodeLabel, .section-root span, .section-root p { color: ${inkOn(p.series[0], '#111111', '#ffffff')}; }
    ${p.series.map((c, i) => `.section-edge-${i - 1} { stroke: ${p.sectionBorders[i]}; }`).join(' ')}
    ${p.series.map((c, i) => `.radarCurve-${i}, .radarLegendBox-${i} { fill: ${c}; stroke: ${c}; }`).join(' ')}
    .radarGraticule { fill: ${p.ink}; fill-opacity: 0.018; stroke: ${p.grid}; }
    .radarAxisLabel { fill: ${p.ink2}; }
    .radarTitle { fill: ${p.ink}; font-weight: 600; font-size: 15px; }
    svg [style*="fill: #087ebf"] { fill: ${p.tones.accent.fill} !important; }
    svg [style*="stroke: #fff"] { stroke: ${p.tones.accent.ink} !important; }
    svg [style*="fill: #fff"] { fill: ${p.tones.accent.ink} !important; }
    .venn-title { font-size: 15px !important; font-weight: 600; fill: ${p.ink} !important; }
    .grid .tick line { stroke: ${p.grid}; }
    .grid .tick text { fill: ${p.ink2}; }
    .today { stroke: ${p.tones.crit.solid}; stroke-width: 1.5px; stroke-dasharray: 4 3; opacity: 0.75; }
    [stroke="#444444"] { stroke: ${p.line}; }
    text[fill="#444444"] { fill: ${p.ink2}; }
    #arrowhead path, #arrowend path { fill: ${p.line}; stroke: ${p.line}; }
    .link { mix-blend-mode: normal !important; }
    .links { stroke-opacity: ${p.dark ? 0.6 : 0.5}; }
    marker[id*="_er-zero"] circle { fill: ${p.bg}; }
    .treemapLeaf { fill-opacity: 0.9; }
    .treemapSectionHeader { fill-opacity: 0; }
  `;
}

function mermaidConfig(p) {
  const font = p.font;
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    darkMode: p.dark,
    fontFamily: font,
    fontSize: FONT_SIZE,
    htmlLabels: true,
    themeVariables: themeVariables(p),
    themeCSS: themeCss(p),
    flowchart: { useMaxWidth: false, curve: 'basis', padding: 12, nodeSpacing: 40, rankSpacing: 46, diagramPadding: 8, wrappingWidth: 190, titleTopMargin: 12 },
    sequence: {
      useMaxWidth: false, diagramMarginX: 8, diagramMarginY: 8, actorMargin: 44, width: 120, height: 42, boxMargin: 8,
      boxTextMargin: 4, noteMargin: 10, messageMargin: 32, mirrorActors: false, bottomMarginAdj: 1,
      actorFontSize: 14, actorFontFamily: font, noteFontSize: 13, noteFontFamily: font, messageFontSize: 13, messageFontFamily: font,
    },
    gantt: {
      useMaxWidth: false, titleTopMargin: 18, barHeight: 20, barGap: 6, topPadding: 44, leftPadding: 76, rightPadding: 12,
      gridLineStartPadding: 34, fontSize: 12, sectionFontSize: 12, numberSectionStyles: 4, weekday: 'monday',
    },
    journey: {
      useMaxWidth: false, diagramMarginX: 8, diagramMarginY: 8, leftMargin: 110, width: 130, height: 44, boxMargin: 8,
      taskFontSize: 13, taskFontFamily: font, titleFontFamily: font, titleFontSize: '15px', titleColor: p.ink,
    },
    timeline: { useMaxWidth: false, diagramMarginX: 8, diagramMarginY: 8, leftMargin: 110, width: 150, height: 50, taskFontSize: 13, taskFontFamily: font },
    class: { useMaxWidth: false, hideEmptyMembersBox: true },
    state: { useMaxWidth: false, padding: 8, titleTopMargin: 12 },
    er: { useMaxWidth: false, diagramPadding: 8, titleTopMargin: 12, minEntityWidth: 90, entityPadding: 12, fontSize: 13 },
    pie: { useMaxWidth: false, textPosition: 0.72 },
    quadrantChart: {
      useMaxWidth: false, chartWidth: 460, chartHeight: 460, titleFontSize: 15, titlePadding: 10, quadrantPadding: 4,
      quadrantLabelFontSize: 13, pointLabelFontSize: 12, xAxisLabelFontSize: 12, yAxisLabelFontSize: 12, pointRadius: 5,
      quadrantInternalBorderStrokeWidth: 2, quadrantExternalBorderStrokeWidth: 1,
    },
    xyChart: { useMaxWidth: false, width: 640, height: 320, titleFontSize: 15, titlePadding: 8, plotReservedSpacePercent: 50,
      xAxis: { labelFontSize: 12, titleFontSize: 13, tickLength: 4, tickWidth: 1, axisLineWidth: 1 },
      yAxis: { labelFontSize: 12, titleFontSize: 13, tickLength: 4, tickWidth: 1, axisLineWidth: 1 } },
    requirement: { useMaxWidth: false, fontSize: 13 },
    mindmap: { useMaxWidth: false, padding: 10, maxNodeWidth: 180 },
    kanban: { useMaxWidth: false, padding: 8, sectionWidth: 180 },
    gitGraph: { useMaxWidth: false, diagramPadding: 8, mainBranchName: 'main', showCommitLabel: true, rotateCommitLabel: false },
    c4: c4Config(p),
    sankey: { useMaxWidth: false, width: 640, height: 320, linkColor: 'gradient', nodeAlignment: 'justify', showValues: true },
    block: { useMaxWidth: false, padding: 8 },
    packet: { useMaxWidth: false, rowHeight: 30, bitWidth: 20, bitsPerRow: 32, showBits: true, paddingX: 4, paddingY: 4 },
    architecture: { useMaxWidth: false, padding: 30, iconSize: 56, fontSize: 13 },
    radar: { useMaxWidth: false, width: 380, height: 380, marginTop: 36, marginBottom: 36, marginLeft: 60, marginRight: 60, curveTension: 0.17 },
    venn: { useMaxWidth: false, width: 520, height: 320, padding: 12 },
    treemap: { useMaxWidth: false, padding: 6, diagramPadding: 8, showValues: true, borderWidth: 1, valueFontSize: 12, labelFontSize: 13 },
    ishikawa: { useMaxWidth: false, diagramPadding: 8 },
  };
}

// C4 draws white text on solid fills: the theme's accent darkened for people and systems,
// a neutral grey for external ones.
function c4Config(p) {
  const conf = { useMaxWidth: false, diagramMarginX: 8, diagramMarginY: 8 };
  const night = '#0b1220';
  const fills = {
    person: mix(p.accent, night, 0.45), system: mix(p.accent, night, 0.3),
    container: mix(p.accent, night, 0.22), component: mix(p.accent, night, 0.14),
  };
  const outside = mix('#7b8494', night, 0.18);
  for (const [kind, fill] of Object.entries(fills)) {
    for (const variant of kind === 'person' ? [''] : ['', '_db', '_queue']) {
      conf[`${kind}${variant}_bg_color`] = fill;
      conf[`${kind}${variant}_border_color`] = mix(fill, night, 0.2);
      conf[`external_${kind}${variant}_bg_color`] = outside;
      conf[`external_${kind}${variant}_border_color`] = mix(outside, night, 0.2);
    }
  }
  for (const kind of ['person', 'system', 'system_db', 'system_queue', 'container', 'container_db', 'container_queue', 'component', 'component_db', 'component_queue', 'boundary', 'message']) {
    conf[`${kind}FontFamily`] = p.font;
    if (kind !== 'boundary' && kind !== 'message') conf[`external_${kind}FontFamily`] = p.font;
  }
  return conf;
}

// Obsidian's own call (app.js, 1.14), restored when the plugin unloads or the theme is off.
function obsidianConfig() {
  return {
    startOnLoad: false, securityLevel: 'strict', themeVariables: { fontFamily: 'var(--font-mermaid)' },
    flowchart: { useMaxWidth: false }, sequence: { useMaxWidth: false },
    gantt: { useMaxWidth: true, axisFormatter: [['%Y-%m-%d', (d) => d.getDay() === 1]] },
    journey: { useMaxWidth: true }, class: { useMaxWidth: true }, git: { useMaxWidth: false },
    state: { useMaxWidth: true }, er: { useMaxWidth: false }, pie: { useMaxWidth: true },
  };
}

/* ---------- Width-driven charts ---------- */

const FRONT_MATTER = /^-{3}\s*[\n\r][\s\S]*?[\n\r]-{3}\s*[\n\r]+/;

// Per-diagram settings for the width a chart will have, as an init directive after the front
// matter. Sizes the author set stay: a directive is added only when the source names none.
function sizeDirective(type, width) {
  const w = Math.max(240, Math.round(width));
  switch (type) {
    case 'gantt': return { gantt: { useWidth: w } };
    case 'xychart': return { xyChart: { width: w, height: Math.round(Math.min(380, Math.max(220, w * 0.5))) } };
    case 'sankey': return { sankey: { width: w, height: Math.round(Math.min(420, Math.max(220, w * 0.5))) } };
    case 'packet': return { packet: { bitWidth: Math.max(14, Math.min(32, Math.floor((w - 12) / 32))) } };
    default: return null;
  }
}

function withSize(text, type, width) {
  const directive = sizeDirective(type, width);
  if (!directive) return text;
  const head = FRONT_MATTER.exec(text);
  const front = head ? head[0] : '';
  if (/\b(useWidth|width|height|bitWidth)\s*:/.test(front) || /%%\{[^]*?\b(useWidth|width|height|bitWidth)\b[^]*?\}%%/.test(text)) return text;
  return `${front}%%{init: ${JSON.stringify(directive)}}%%\n${text.slice(front.length)}`;
}

// The same flowchart drawn top-down, or null when it is not a left-to-right one.
function turnDown(text) {
  const head = FRONT_MATTER.exec(text);
  const start = head ? head[0].length : 0;
  const lines = text.slice(start).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || /^\s*%%/.test(line)) continue;
    const m = /^(\s*(?:flowchart|graph)\s+)(LR|RL)\b/.exec(line);
    if (!m) return null;
    lines[i] = m[1] + 'TD' + line.slice(m[0].length);
    return text.slice(0, start) + lines.join('\n');
  }
  return null;
}

// The facts that a top-down redraw of a turned flowchart keeps.
const keepTurn = (info) => (info.original ? { original: info.original, wideWidth: info.wideWidth } : {});

/* ---------- Heatmap ---------- */

// heatmap
//   title Review load (hours)
//   columns [Mon, Tue, Wed]
//   row yhyfhgs [3, 5, 0]
//   row "Second row" [1, -, 4]
//   scale 0 --> 8            optional; default: the data's range
//   colors sequential        or diverging (centre: `center 0`) or risk
//   values on                or off
//   unit h                   suffix for values and the legend

function splitList(body, line) {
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

function parseHeatmap(text) {
  const model = { title: '', accTitle: '', accDescr: '', columns: null, rows: [], scale: null, colors: 'sequential', center: null, values: null, unit: '' };
  const lines = text.split(/\r?\n/);
  let started = false;
  lines.forEach((raw, index) => {
    const n = index + 1;
    const line = raw.replace(/%%.*$/, '').trim();
    if (!line) return;
    if (!started) {
      if (!/^heatmap\b/i.test(line)) throw new Error(`Heatmap line ${n}: expected "heatmap".`);
      started = true;
      return;
    }
    let m;
    if ((m = /^title\s+(.+)$/i.exec(line))) model.title = unquote(m[1]);
    else if ((m = /^accTitle\s*:\s*(.+)$/i.exec(line))) model.accTitle = m[1].trim();
    else if ((m = /^accDescr\s*:\s*(.+)$/i.exec(line))) model.accDescr = m[1].trim();
    else if ((m = /^columns\s*\[(.*)\]$/i.exec(line))) model.columns = splitList(m[1], n);
    else if ((m = /^row\s+("[^"]*"|\S+)\s*\[(.*)\]$/i.exec(line))) {
      const values = splitList(m[2], n).map(v => {
        if (v === '' || v === '-') return null;
        const x = Number(v);
        if (!Number.isFinite(x)) throw new Error(`Heatmap line ${n}: "${v}" is not a number.`);
        return x;
      });
      model.rows.push({ label: unquote(m[1]), values });
    } else if ((m = new RegExp(`^scale\\s+(${NUMBER})\\s*-->\\s*(${NUMBER})$`, 'i').exec(line))) model.scale = [Number(m[1]), Number(m[2])];
    else if ((m = /^colors\s+(sequential|diverging|risk)$/i.exec(line))) model.colors = m[1].toLowerCase();
    else if ((m = new RegExp(`^center\\s+(${NUMBER})$`, 'i').exec(line))) model.center = Number(m[1]);
    else if ((m = /^values\s+(on|off)$/i.exec(line))) model.values = m[1].toLowerCase() === 'on';
    else if ((m = /^unit\s+(.+)$/i.exec(line))) model.unit = unquote(m[1]);
    else throw new Error(`Heatmap line ${n}: cannot read "${line}".`);
  });
  if (!model.columns || !model.columns.length) throw new Error('Heatmap: add a "columns [a, b, …]" line.');
  if (!model.rows.length) throw new Error('Heatmap: add at least one "row Label [1, 2, …]" line.');
  for (const row of model.rows) {
    if (row.values.length !== model.columns.length) throw new Error(`Heatmap: row "${row.label}" has ${row.values.length} values for ${model.columns.length} columns.`);
  }
  return model;
}

let measureContext = null;
function textWidth(text, font) {
  if (!measureContext) measureContext = document.createElement('canvas').getContext('2d');
  measureContext.font = font;
  return measureContext.measureText(text).width;
}

// Shortens a label to a width, with an ellipsis.
function fitText(text, font, width) {
  if (textWidth(text, font) <= width) return text;
  let s = text;
  while (s.length > 1 && textWidth(s + '…', font) > width) s = s.slice(0, -1);
  return s + '…';
}

function formatNumber(x) {
  if (x === null) return '–';
  const abs = Math.abs(x);
  if (abs !== 0 && (abs >= 1e5 || abs < 0.01)) return x.toExponential(1);
  return String(Math.round(x * 100) / 100);
}

function svgEl(parent, tag, attrs, text) {
  const el = parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  parent.appendChild(el);
  return el;
}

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
  const center = model.colors === 'diverging' ? (model.center ?? (lo < 0 && hi > 0 ? 0 : (lo + hi) / 2)) : null;
  const stops = p[model.colors] || p.sequential;
  const position = v => {
    if (center === null) return (v - lo) / (hi - lo);
    return v < center ? 0.5 - 0.5 * (center - v) / Math.max(center - lo, 1e-9) : 0.5 + 0.5 * (v - center) / Math.max(hi - center, 1e-9);
  };

  const rowLabelWidth = Math.min(width * 0.38, Math.max(...model.rows.map(r => textWidth(r.label, labelFont))) + 12);
  const cellW = Math.max(22, Math.min(92, (width - rowLabelWidth - 4) / cols));
  const cellH = Math.round(Math.max(26, Math.min(40, cellW * 0.62)));
  const gridW = cellW * cols;
  const colLabelMax = Math.max(...model.columns.map(c => textWidth(c, smallFont)));
  const rotate = colLabelMax > cellW - 6;
  const headH = rotate ? Math.min(90, colLabelMax * 0.72 + 14) : 22;
  const titleH = model.title ? 30 : 0;
  const top = titleH + headH;
  const gridH = cellH * model.rows.length;
  const legendY = top + gridH + 16;
  const totalW = Math.max(rowLabelWidth + gridW, 220);
  const totalH = legendY + 34;
  const showValues = model.values ?? (cellW >= 30 && cols <= 16);

  svg.setAttribute('viewBox', `0 0 ${Math.ceil(totalW)} ${Math.ceil(totalH)}`);
  svg.setAttribute('width', String(Math.ceil(totalW)));
  svg.setAttribute('height', String(Math.ceil(totalH)));
  const g = svgEl(svg, 'g', { class: 'orbit-heatmap' });
  if (model.title) svgEl(g, 'text', { x: totalW / 2, y: 18, 'text-anchor': 'middle', class: 'orbit-heatmap-title', fill: p.ink, 'font-size': 15, 'font-weight': 600, 'font-family': font }, model.title);

  model.columns.forEach((c, i) => {
    const x = rowLabelWidth + cellW * (i + 0.5);
    const attrs = { fill: p.ink2, 'font-size': 12, 'font-family': font, class: 'orbit-heatmap-column' };
    if (rotate) svgEl(g, 'text', { ...attrs, x, y: top - 6, 'text-anchor': 'start', transform: `rotate(-40 ${x} ${top - 6})` }, c);
    else svgEl(g, 'text', { ...attrs, x, y: top - 7, 'text-anchor': 'middle' }, c);
  });

  model.rows.forEach((row, r) => {
    const y = top + cellH * r;
    const label = svgEl(g, 'text', { x: rowLabelWidth - 10, y: y + cellH / 2, 'text-anchor': 'end', 'dominant-baseline': 'central', fill: p.ink, 'font-size': 13, 'font-family': font, class: 'orbit-heatmap-row' }, fitText(row.label, labelFont, rowLabelWidth - 12));
    if (label.textContent !== row.label) svgEl(label, 'title', {}, row.label);
    row.values.forEach((v, c) => {
      const x = rowLabelWidth + cellW * c;
      const fill = v === null ? mix(p.bg, p.ink, 0.04) : ramp(stops, position(v));
      const cell = svgEl(g, 'rect', { x: x + 1, y: y + 1, width: cellW - 2, height: cellH - 2, rx: 3, fill, class: 'orbit-heatmap-cell' });
      svgEl(cell, 'title', {}, `${row.label} · ${model.columns[c]}: ${formatNumber(v)}${v === null ? '' : model.unit ? ' ' + model.unit : ''}`);
      if (showValues || v === null) {
        svgEl(g, 'text', {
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
  svgEl(g, 'rect', { x: lx, y: legendY, width: legendW, height: 8, rx: 4, fill: `url(#${gradId})`, class: 'orbit-heatmap-legend' });
  const unit = model.unit ? ` ${model.unit}` : '';
  const legendText = (x, anchor, text) => svgEl(g, 'text', { x, y: legendY + 24, 'text-anchor': anchor, fill: p.ink2, 'font-size': 11.5, 'font-family': font }, text);
  // Without any value and without a scale, the legend has no ends to name.
  const end = (v) => (empty && !model.scale ? formatNumber(null) : formatNumber(v) + unit);
  legendText(lx, 'start', end(lo));
  legendText(lx + legendW, 'end', end(hi));
  if (center !== null && !(empty && !model.scale)) legendText(lx + legendW / 2, 'middle', formatNumber(center));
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
  const db = {
    model: null, title: '', accTitle: '', accDescr: '',
    clear() { this.model = null; this.title = this.accTitle = this.accDescr = ''; },
    setDiagramTitle(t) { this.title = t; }, getDiagramTitle() { return this.title; },
    setAccTitle(t) { this.accTitle = t; }, getAccTitle() { return this.accTitle || this.model?.accTitle || ''; },
    setAccDescription(t) { this.accDescr = t; }, getAccDescription() { return this.accDescr || this.model?.accDescr || ''; },
  };
  const diagram = {
    db,
    parser: { parse: async (text) => { db.model = live().parseHeatmap(text); if (db.title && !db.model.title) db.model.title = db.title; } },
    renderer: { draw: (text, id) => { if (db.model) live().drawHeatmap(db.model, id); } },
    styles: () => '',
  };
  return { id: 'heatmap', detector: (text) => /^\s*heatmap\b/i.test(text), loader: async () => ({ id: 'heatmap', diagram }) };
}

/* ---------- Pele ---------- */

// The Pele renderer while Obsidian draws diagrams with it (1.15 and later), else null. Obsidian
// loads Pele as the global `pele`, and loadMermaid() then gives a small Mermaid-like shim around
// it; Mermaid's own build (Obsidian 1.14) has registerExternalDiagrams, which the shim lacks.
function peleOf(mermaid) {
  if (typeof mermaid?.registerExternalDiagrams === 'function') return null;
  const pele = globalThis.pele;
  return pele && typeof pele.mount === 'function' && typeof pele.render === 'function' ? pele : null;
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
let copyCount = 0;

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

/* ---------- Ids ---------- */

const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Mermaid 11.13 gives some markers fixed ids (sequence arrows and numbers, C4 arrows), so two
// diagrams in one window share them and a hidden copy can blank the other's markers. Every
// referenced id inside an svg gets the svg's own prefix, in attributes and in its style rules.
function isolateIds(svg, tag) {
  const refs = new Set();
  const all = [...svg.querySelectorAll('*')];
  for (const el of all) {
    for (const a of el.attributes) {
      if ((a.name === 'href' || a.name === 'xlink:href') && a.value.startsWith('#')) refs.add(a.value.slice(1));
      else if (a.value.includes('url(')) for (const r of a.value.matchAll(/url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g)) refs.add(r[1]);
    }
  }
  const rename = new Map();
  for (const id of refs) {
    if (id.startsWith(tag)) continue;
    const target = svg.querySelector(`[id="${CSS.escape(id)}"]`);
    if (target && target !== svg) rename.set(id, `${tag}-${id}`);
  }
  if (!rename.size) return;
  for (const [from, to] of rename) svg.querySelector(`[id="${CSS.escape(from)}"]`).id = to;
  for (const el of all) {
    for (const a of [...el.attributes]) {
      let value = a.value;
      if ((a.name === 'href' || a.name === 'xlink:href') && rename.has(value.slice(1))) value = `#${rename.get(value.slice(1))}`;
      else if (value.includes('url(')) value = value.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (all2, q, id) => (rename.has(id) ? `url(#${rename.get(id)})` : all2));
      if (value !== a.value) el.setAttribute(a.name, value);
    }
  }
  for (const style of svg.querySelectorAll('style')) {
    let css = style.textContent;
    for (const [from, to] of rename) css = css.replace(new RegExp(`#${escapeRegex(from)}(?![\\w-])`, 'g'), `#${to}`);
    style.textContent = css;
  }
}

// A copy shown next to its original gets ids of its own, after isolateIds has given the referenced
// ones the copy's prefix: the svg itself (Mermaid scopes the diagram's style rules by it) and every
// other id, such as the title that aria-labelledby names or a Gantt task's.
function renameCopy(svg, suffix) {
  const prefix = `${svg.id}${suffix}`;
  const rename = new Map();
  for (const el of [svg, ...svg.querySelectorAll('[id]')]) {
    if (el.id && !el.id.startsWith(prefix)) rename.set(el, `${el.id}${suffix}`);
  }
  const names = new Map([...rename].map(([el, to]) => [el.id, to]));
  const root = svg.id;
  for (const [el, to] of rename) el.id = to;
  for (const el of [svg, ...svg.querySelectorAll('[aria-labelledby], [aria-describedby]')]) {
    for (const name of ['aria-labelledby', 'aria-describedby']) {
      const value = el.getAttribute(name);
      if (value) el.setAttribute(name, value.split(/\s+/).map(id => names.get(id) || id).join(' '));
    }
  }
  // Mermaid's style rules name only the svg itself; other ids could look like colours (#aaa).
  for (const style of svg.querySelectorAll('style')) {
    style.textContent = style.textContent.replace(new RegExp(`#${escapeRegex(root)}(?![\\w-])`, 'g'), `#${names.get(root)}`);
  }
}

/* ---------- Full view ---------- */

class FullView extends Modal {
  constructor(plugin, svg) {
    super(plugin.app);
    this.plugin = plugin;
    this.svg = svg;
  }

  onOpen() {
    const t = this.plugin.t();
    this.modalEl.addClass('orbit-diagrams-modal');
    const stage = this.contentEl.createDiv({ cls: 'orbit-diagrams-stage' });
    const svg = this.svg.cloneNode(true);
    // Pele's drawings have no id; the copy needs one for the ids it renames.
    if (!svg.id) svg.id = `orbit-diagrams-copy-${++copyCount}`;
    isolateIds(svg, `${svg.id}-full`);
    renameCopy(svg, '-full');
    if (this.plugin.pele) {
      // Pele's zoom moves the viewBox and sizes of the drawing in the note: the copy shows all of
      // it. Its style keeps the colour variables that the drawing is painted with.
      const w = parseFloat(this.svg.getAttribute('width')), h = parseFloat(this.svg.getAttribute('height'));
      this.size = { w: w || this.svg.clientWidth, h: h || this.svg.clientHeight };
      svg.setAttribute('viewBox', `0 0 ${this.size.w} ${this.size.h}`);
      for (const name of ZOOM_STYLES) svg.style.removeProperty(name);
      svg.removeAttribute('tabindex');
    } else {
      const box = this.svg.viewBox.baseVal;
      this.size = { w: box.width || this.svg.clientWidth, h: box.height || this.svg.clientHeight };
      svg.removeAttribute('style');
    }
    svg.setAttribute('width', String(this.size.w));
    svg.setAttribute('height', String(this.size.h));
    stage.appendChild(svg);
    this.stage = stage;
    this.view = svg;
    const bar = this.contentEl.createDiv({ cls: 'orbit-diagrams-zoombar' });
    // Icon buttons with the Orbit UI kit's measures and states (styles.css), named by aria-label.
    const button = (icon, label, run) => {
      const b = bar.createEl('button', { cls: 'orbit-diagrams-icon-btn', attr: { type: 'button', 'aria-label': label } });
      setIcon(b, icon);
      b.addEventListener('click', run);
    };
    button('zoom-out', t.zoomOut, () => this.zoom(1 / 1.25));
    button('maximize', t.fit, () => this.fitView());
    button('scan', t.actual, () => this.place(1));
    button('zoom-in', t.zoomIn, () => this.zoom(1.25));
    this.scale = 1; this.x = 0; this.y = 0;
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = stage.getBoundingClientRect();
      this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    // One pointer pans; two pointers (fingers on a touch screen) pinch to zoom around their midpoint.
    const pointers = new Map();
    let drag = null, pinch = null;
    const start = () => {
      const [a, b] = [...pointers.values()];
      drag = pointers.size === 1 ? { x: a.x - this.x, y: a.y - this.y } : null;
      pinch = pointers.size === 2 ? { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: this.scale } : null;
    };
    stage.addEventListener('pointerdown', (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      stage.setPointerCapture(e.pointerId);
      stage.addClass('is-dragging');
      start();
    });
    stage.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const r = stage.getBoundingClientRect();
        const factor = pinch.scale * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.distance) / this.scale;
        this.zoom(factor, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      } else if (drag) {
        this.x = e.clientX - drag.x; this.y = e.clientY - drag.y; this.apply();
      }
    });
    const end = (e) => {
      pointers.delete(e.pointerId);
      start();
      if (!pointers.size) stage.removeClass('is-dragging');
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
    stage.addEventListener('dblclick', () => (Math.abs(this.scale - 1) < 0.01 ? this.fitView() : this.place(1)));
    this.scope.register([], '=', () => { this.zoom(1.25); return false; });
    this.scope.register(['Shift'], '=', () => { this.zoom(1.25); return false; });
    this.scope.register([], '+', () => { this.zoom(1.25); return false; });
    this.scope.register([], '-', () => { this.zoom(1 / 1.25); return false; });
    this.scope.register([], '0', () => { this.fitView(); return false; });
    requestAnimationFrame(() => this.fitView());
  }

  fitView() {
    const r = this.stage.getBoundingClientRect();
    this.place(Math.min((r.width - 32) / this.size.w, (r.height - 32) / this.size.h, 2));
  }

  place(scale) {
    const r = this.stage.getBoundingClientRect();
    this.scale = scale;
    this.x = (r.width - this.size.w * scale) / 2;
    this.y = (r.height - this.size.h * scale) / 2;
    this.apply();
  }

  zoom(factor, cx, cy) {
    const r = this.stage.getBoundingClientRect();
    cx ??= r.width / 2; cy ??= r.height / 2;
    const next = Math.min(8, Math.max(0.1, this.scale * factor));
    this.x = cx - (cx - this.x) * (next / this.scale);
    this.y = cy - (cy - this.y) * (next / this.scale);
    this.scale = next;
    this.apply();
  }

  apply() {
    this.view.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.scale})`;
  }

  onClose() {
    this.contentEl.empty();
  }
}

/* ---------- Plugin ---------- */

/* ---------- Folder maps ---------- */

// A ```orbit-folders block draws the vault's folders as a left-to-right flowchart, through the same renderer as a
// ```mermaid block (Pele on Obsidian 1.15, Mermaid on 1.14), so it gets the Orbit look, fit, zoom and dark mode. It is
// drawn again when folders are created, deleted or renamed, and when Orbit Split View's panes change.
const FOLDER_MAP = 'orbit-folders';
const MAP_DELAY = 400;                      // ms; folder events are gathered this long before maps draw again
const NEVER_MAPPED = new Set(['archive', '私有']); // top-level folders a map never draws, whatever the settings say
const SPLIT_PLUGIN = 'orbit-split-explorer';
// One collator for every sort: localeCompare with options builds a new one for each comparison.
const FOLDER_ORDER = new Intl.Collator('zh-CN', { numeric: true });

// The block's options: root (a folder path, '' for the vault), depth (a number, or Infinity for all) and agent (top,
// none or all). Unknown lines are ignored.
function parseFolderMap(source) {
  const options = { root: '', depth: Infinity, agent: 'top' };
  for (const raw of String(source ?? '').split(/\r?\n/)) {
    const match = /^\s*([a-z]+)\s*:\s*(.*?)\s*$/i.exec(raw);
    if (!match) continue;
    const key = match[1].toLowerCase(), value = match[2];
    if (key === 'root') options.root = value.replace(/^\/+|\/+$/g, '');
    else if (key === 'depth') options.depth = /^all$/i.test(value) ? Infinity : Math.max(1, Math.min(20, parseInt(value, 10) || 1));
    else if (key === 'agent' && ['top', 'none', 'all'].includes(value.toLowerCase())) options.agent = value.toLowerCase();
  }
  return options;
}

// A label Mermaid and Pele both read inside ["…"]: no quotes, angle brackets or line breaks.
const mapLabel = (name) => String(name).replace(/"/g, '\'').replace(/</g, '‹').replace(/>/g, '›').replace(/[\r\n]+/g, ' ');

// Whether a folder is drawn: never a dot folder (at any depth; Orbit Split View hides no other folder), Archive or 私有
// (at the vault root).
function mappable(folder) {
  if (!folder || folder.name.startsWith('.')) return false;
  if (folder.parent && folder.parent.isRoot?.() && NEVER_MAPPED.has(folder.name.toLowerCase())) return false;
  return !folder.path.split('/').some((part) => part.startsWith('.'));
}

// A folder by its path, comparing names without regard to case: a vault may still spell an agent folder the old way
// (memory/ for Memory/) while Orbit Split View names the other spelling.
function folderByName(root, path) {
  let folder = root;
  for (const part of String(path || '').split('/').filter(Boolean)) {
    const name = part.toLowerCase();
    folder = (folder?.children || []).find((child) => Array.isArray(child.children) && child.name.toLowerCase() === name);
    if (!folder) return null;
  }
  return folder === root ? null : folder;
}

// The Mermaid flowchart text of a folder map. `vault` is { root, name, get(path) }; `split` is Orbit Split View's API or
// null; `labels` names the pane groups.
function folderMapText(vault, options, split, labels) {
  const lines = ['flowchart LR'], edges = [], kinds = [];
  let count = 0;
  const ids = new Map();
  const id = (folder) => {
    if (!ids.has(folder.path)) ids.set(folder.path, `f${count++}`);
    return ids.get(folder.path);
  };
  const kindOf = (folder) => { try { return split?.kindOf?.(folder.path) ?? null; } catch { return null; } };
  const sectionOf = (folder) => { try { return split?.sectionOf?.(folder.path) ?? null; } catch { return null; } };
  const subfolders = (folder) => (folder.children || []).filter((child) => Array.isArray(child.children) && mappable(child))
    .sort((a, b) => FOLDER_ORDER.compare(a.name, b.name));
  // A folder and, down to the depth, its subfolders; Human folders below a Human area leave out their Agent-only parts.
  const draw = (folder, level, indent, { agent = false, limit = options.depth } = {}) => {
    const node = id(folder);
    lines.push(`${indent}${node}["${mapLabel(folder.name)}"]`);
    if (kindOf(folder)) kinds.push(node);
    if (level >= limit) return;
    for (const child of subfolders(folder)) {
      if (!agent && split && sectionOf(child) === 'agent') continue;
      draw(child, level + 1, indent, { agent, limit });
      edges.push(`  ${node} --> ${id(child)}`);
    }
  };
  const top = vault.root;
  const start = options.root ? vault.get(options.root) : top;
  if (!start || !Array.isArray(start.children)) {
    lines.push(`  f0["${mapLabel(options.root || vault.name)} ?"]`);
    return lines.join('\n');
  }
  const rootNode = id(start);
  lines.push(`  ${rootNode}["${mapLabel(start === top ? vault.name : start.name)}"]`);
  let panes = null;
  try { panes = start === top ? split?.paneFolders?.() ?? null : null; } catch { panes = null; }
  const groups = [];
  if (panes) {
    const pick = (paths) => paths.map((path) => vault.get(path)).filter((folder) => folder && mappable(folder));
    groups.push({ label: labels.upper, folders: pick(panes.upper || []) });
    groups.push({ label: labels.middle, folders: pick(panes.middle || []) });
    if (options.agent !== 'none') groups.push({ label: labels.agent, folders: pick(panes.agent || []), agent: true });
  } else {
    let folders = subfolders(start);
    if (start === top && split && options.agent === 'none') folders = folders.filter((folder) => sectionOf(folder) !== 'agent');
    groups.push({ label: '', folders });
  }
  groups.forEach((group, index) => {
    if (!group.folders.length) return;
    const indent = group.label ? '    ' : '  ';
    if (group.label) lines.push(`  subgraph g${index}["${mapLabel(group.label)}"]`);
    for (const folder of group.folders) {
      const agentTop = group.agent || (split && start === top && sectionOf(folder) === 'agent');
      draw(folder, 1, indent, { agent: Boolean(agentTop), limit: agentTop && options.agent === 'top' ? 1 : options.depth });
      edges.push(`  ${rootNode} --> ${id(folder)}`);
    }
    if (group.label) lines.push('  end');
  });
  lines.push(...edges);
  if (kinds.length) lines.push('  classDef orbitKind stroke-dasharray: 4 3', `  class ${kinds.join(',')} orbitKind`);
  return lines.join('\n');
}

// One ```orbit-folders block on screen. It draws through Obsidian's own Markdown renderer as a ```mermaid block. When
// folders change it is drawn again only if its text changed, and only while it is on screen (an IntersectionObserver
// tells; a map in a background tab or scrolled far away is drawn when it comes back). With Pele the drawing is updated
// in place; with Mermaid the new drawing is laid out next to the old one and replaces it once rendered, so nothing
// flashes.
class FolderMap extends MarkdownRenderChild {
  constructor(plugin, containerEl, source, sourcePath) {
    super(containerEl);
    this.plugin = plugin;
    this.source = source;
    this.sourcePath = sourcePath;
    this.text = null;
    this.version = 0;
    this.visible = undefined; // unknown until the observer reports
    this.stale = false;
  }

  onload() {
    this.containerEl.addClass('orbit-folder-map');
    this.plugin.folderMaps.add(this);
    const win = this.containerEl.ownerDocument?.defaultView || window;
    if (win.IntersectionObserver) {
      this.observer = new win.IntersectionObserver((entries) => {
        this.visible = entries[entries.length - 1].isIntersecting;
        if (this.visible && this.stale) this.draw();
      }, { rootMargin: LAZY_MARGIN });
      this.observer.observe(this.containerEl);
    }
    this.draw();
  }

  onunload() {
    this.observer?.disconnect();
    this.plugin.folderMaps.delete(this);
    this.drawn?.unload();
  }

  // The folders changed: draw now when on screen, else when the map comes back.
  changed() {
    this.stale = true;
    if (this.containerEl.isConnected && this.visible !== false) this.draw();
  }

  // Draws the map again when its text changed.
  async draw() {
    this.stale = false;
    const started = performance.now();
    const text = this.plugin.folderMapText(this.source);
    if (text === this.text) return;
    this.text = text;
    const version = ++this.version;
    const host = this.containerEl, old = host.firstElementChild;
    // Pele: the shown drawing takes the new text; no second drawing, no new render of the block.
    const shown = this.drawn && this.plugin.pele && old?.querySelector('.mermaid');
    const handle = shown && this.plugin.handles.get(shown);
    if (handle) {
      try {
        handle.update(text);
      } catch (error) {
        diagnose(this.plugin, 'warn', 'diagrams.folder-map-error', undefined, { name: error?.name });
        console.error('[Diagrams] could not draw the folder map', error);
      }
      this.report(started, text);
      return;
    }
    const next = host.createDiv({ cls: 'orbit-folder-map-body' });
    if (old) next.addClass('is-pending');
    const component = new Component();
    component.load();
    let failed = false;
    try {
      await MarkdownRenderer.render(this.plugin.app, `\`\`\`mermaid\n${text}\n\`\`\``, next, this.sourcePath, component);
    } catch (error) {
      failed = true;
      diagnose(this.plugin, 'warn', 'diagrams.folder-map-error', undefined, { name: error?.name });
      console.error('[Diagrams] could not draw the folder map', error);
    }
    if (version !== this.version) { component.unload(); next.remove(); return; }
    // A map that left the page while it was drawn (a section Reading view set aside, a tab switched away) keeps
    // nothing of this drawing: it counts as not drawn, so it is drawn when it comes back into view.
    if (!host.isConnected) { component.unload(); next.remove(); this.forget(); return; }
    // One more frame lets Pele or Mermaid finish laying out the drawing before it takes the old one's place.
    if (old) await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (version !== this.version) { component.unload(); next.remove(); return; }
    for (const child of [...host.children]) if (child !== next) child.remove();
    next.removeClass('is-pending');
    this.drawn?.unload();
    this.drawn = component;
    // A failed drawing is tried again with the next folder change or when the map comes back into view.
    if (failed) this.forget();
    this.report(started, text);
  }

  // The shown drawing no longer matches any text: the next draw() renders again instead of returning early.
  forget() {
    this.text = null;
    this.stale = true;
  }

  report(started, text) {
    const ms = performance.now() - started;
    if (ms >= SLOW_MS) diagnose(this.plugin, 'perf', 'diagrams.folder-map', ms, { folders: (text.match(/\["/g) || []).length });
  }
}

class DiagramsPlugin extends Plugin {
  async onload() {
    this.settings = sanitizeSettings(await this.loadData());
    this.sources = new Map();       // svg id → { text, type, width, signature }
    this.widths = new Map();        // render id → width the chart was asked to fill
    this.targets = new Map();       // render id → exact width a redraw asks for
    this.watchers = new Map();      // document → its MutationObserver (null with Pele)
    this.waiters = new Map();       // window → IntersectionObserver for diagrams not laid out yet
    this.waiting = new Set();       // diagrams the waiters watch
    this.resizers = new Map();      // window → ResizeObserver of the spaces in it
    this.spaces = new Set();        // elements the resizers watch
    this.handles = new WeakMap();     // Pele: .mermaid element → its DiagramHandle
    this.heatmaps = new Set();        // Pele: heatmaps the plugin draws
    this.mountCache = new WeakMap();  // Pele: Obsidian's mount options → the plugin's
    this.styleVersion = 0;            // Pele: raised when the options for drawing change
    this.deferred = new Map();        // Pele: element → DiagramHandle waiting to come into view
    this.lazyObservers = new Map();   // Pele: window → IntersectionObserver of deferred diagrams
    this.palettes = new WeakMap();    // document → { epoch, palette, key }
    this.themeEpoch = 0;              // raised on every theme change
    this.renderCache = new Map();     // Mermaid: render key → drawing with its id taken out
    this.renderCacheChars = 0;
    this.api = { check: (pathOrText) => this.check(pathOrText) };
    this.unturnable = new Set();     // flowchart sources that are no narrower top-down
    this.queued = new Set();
    this.mermaid = await loadMermaid();
    if (this.unloaded) return;
    globalThis[LIVE] = this;
    this.pele = peleOf(this.mermaid);
    if (this.pele) {
      this.wrapPele();
    } else {
      this.patchRender();
      this.mermaid.registerExternalDiagrams([heatmapDefinition()]);
    }
    this.applySettings({ redraw: false });
    this.setUpFolderMaps();

    this.watch(document);
    this.registerEvent(this.app.workspace.on('window-open', (win) => this.watch(win.doc)));
    this.registerEvent(this.app.workspace.on('window-close', (win) => this.unwatch(win.doc, win.win)));
    // A theme change often comes as several css-change events (mode, theme, snippets); the palette is read again
    // once they stop, and only for diagrams that are drawn with it.
    const themeChanged = debounce(() => requestAnimationFrame(() => this.refreshTheme()), THEME_DELAY, true);
    this.register(() => themeChanged.cancel?.());
    this.registerEvent(this.app.workspace.on('css-change', () => { this.themeEpoch++; themeChanged(); }));
    // Mermaid: the observed panes follow the window's size; a window resize lays diagrams out again only when the
    // window's inner height changed, for diagrams outside such a pane, whose tallest size it sets.
    if (!this.pele) {
      this.innerHeight = window.innerHeight;
      this.registerDomEvent(window, 'resize', () => {
        if (window.innerHeight === this.innerHeight) return;
        this.innerHeight = window.innerHeight;
        this.queueAll();
      });
    }
    this.addCommand({ id: 'redraw', name: this.t().redraw, callback: () => this.redrawAll(true) });
    this.addSettingTab(this.settingTab = new DiagramsSettingTab(this.app, this));
    // The suite: Orbit Identity's language and Orbit Sync's team settings, when they run.
    for (const name of ['orbit-identity:preferences', 'orbit-language:changed', 'orbit-identity:loaded', 'orbit-identity:changed', 'orbit-sync:team-settings']) {
      this.registerEvent(this.app.workspace.on(name, () => this.suiteChanged()));
    }
    // A post-processor registration makes Obsidian render every open note again, now with this
    // theme (and with heatmaps known). Drawings made before the plugin ran are removed first, so
    // that Obsidian draws them again instead of recycling them. With Pele, the same event makes
    // Obsidian mount them again, now through the plugin.
    this.app.workspace.onLayoutReady(() => {
      if (this.unloaded) return;
      this.purge({ unknownOnly: true });
      if (this.pele) this.app.workspace.trigger('post-processor-change');
      else this.registerMarkdownPostProcessor(() => {});
    });
  }

  onunload() {
    this.unloaded = true;
    if (globalThis[LIVE] === this) delete globalThis[LIVE];
    if (this.frame) this.cancelFrame();
    if (this.pele) {
      // Another plugin may have wrapped Pele after this one; then its copy stays and this mount
      // passes every call straight through (see wrapPele).
      if (globalThis.pele === this.peleWrapped) globalThis.pele = this.peleOriginal;
      for (const heatmap of [...this.heatmaps]) heatmap.destroy();
    } else {
      // Another plugin may have wrapped render after this one; then the wrapper stays and passes
      // every call straight through (see patchRender).
      if (this.mermaid && this.mermaid.render === this.wrappedRender) this.mermaid.render = this.originalRender;
      this.mermaid?.initialize(obsidianConfig());
    }
    for (const observer of this.resizers?.values() || []) observer.disconnect();
    for (const observer of this.lazyObservers?.values() || []) observer.disconnect();
    this.deferred?.clear();
    this.renderCache?.clear();
    for (const observer of this.waiters?.values() || []) observer.disconnect();
    this.waiting?.clear();
    for (const observer of this.watchers?.values() || []) observer?.disconnect();
    for (const doc of this.documents()) for (const cls of BODY_CLASSES) doc.body.removeClass(cls);
    if (!this.mermaid) return;
    this.purge();
    this.app.workspace.trigger('post-processor-change');
  }

  // ```orbit-folders blocks, and what draws them again: folder events in the vault (gathered for 400 ms) and changes of
  // Orbit Split View's panes. Obsidian removes the processor and the events when the plugin unloads.
  setUpFolderMaps() {
    this.folderMaps = new Set();
    this.registerMarkdownCodeBlockProcessor(FOLDER_MAP, (source, el, ctx) => ctx.addChild(new FolderMap(this, el, source, ctx.sourcePath)));
    const redraw = debounce(() => { for (const map of [...this.folderMaps]) map.changed(); }, MAP_DELAY, true);
    this.register(() => redraw.cancel?.());
    // Only folders shape a map: events for files are ignored. While Obsidian starts, the vault reports a create event
    // for every folder it loads; the events count from layout-ready on, and one check then catches a map drawn before
    // (it draws again only if its text changed).
    const folderEvent = (file) => { if (Array.isArray(file?.children)) redraw(); };
    this.app.workspace.onLayoutReady(() => {
      if (this.unloaded) return;
      if (this.folderMaps.size) redraw();
      this.registerEvent(this.app.vault.on('create', folderEvent));
      this.registerEvent(this.app.vault.on('delete', folderEvent));
      this.registerEvent(this.app.vault.on('rename', folderEvent));
    });
    this.registerEvent(this.app.workspace.on('orbit-split-view:changed', redraw));
  }

  // The flowchart text of one block, from the vault's folders and Orbit Split View's panes when it runs.
  folderMapText(source) {
    const vault = this.app.vault, words = this.t();
    let split = null;
    try { split = this.app.plugins?.plugins?.[SPLIT_PLUGIN]?.api ?? null; } catch { split = null; }
    return folderMapText({ root: vault.getRoot(), name: vault.getName(), get: (path) => vault.getAbstractFileByPath(path) ?? folderByName(vault.getRoot(), path) },
      parseFolderMap(source), split, { upper: words.mapUpper, middle: words.mapMiddle, agent: words.mapAgent });
  }

  // Words follow the suite's language while Orbit Identity runs, else this plugin's setting.
  t() {
    const own = this.settings.language === 'auto' ? (moment.locale().startsWith('zh') ? 'zh' : 'en') : this.settings.language;
    return STRINGS[this.identityLanguage() ?? own] || STRINGS.en;
  }

  // The suite's language from Orbit Identity, 'zh' or 'en', or null without it.
  identityLanguage() {
    let language;
    try { language = this.app.plugins?.plugins?.[IDENTITY_PLUGIN]?.api?.preferences?.()?.language; } catch { return null; }
    return typeof language === 'string' && language ? (/^zh/i.test(language) ? 'zh' : 'en') : null;
  }

  // Which settings the team shares through Orbit Sync while it runs ({ shared, editable, maintainers }),
  // or null. On a member's device the shared settings are the maintainers' and cannot be changed here.
  // Policy "shared" shares every key, policy "keys" only the listed ones; keys in `local` stay on each device. The
  // settings are data.json's top-level keys, so a key's path is its name.
  teamSettings() {
    let info;
    try { info = this.app.plugins?.plugins?.[SYNC_PLUGIN]?.api?.teamSettings?.(this.manifest.id); } catch { return null; }
    if (!info || typeof info !== 'object' || !info.managed) return null;
    const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
    const local = list(info.local), keys = info.policy === 'keys' ? list(info.keys) : null;
    const shared = Object.keys(DEFAULTS).filter((key) => (!keys || keys.includes(key)) && !local.includes(key));
    return shared.length ? { shared, editable: info.editable !== false, maintainers: list(info.maintainers) } : null;
  }

  // The suite's language or team settings changed: buttons and an open settings page follow.
  suiteChanged() {
    if (this.unloaded) return;
    this.relabel();
    this.redrawSettings();
  }

  relabel() {
    const label = this.t().fullView;
    for (const doc of this.documents()) {
      for (const button of doc.body.querySelectorAll('.orbit-diagrams-tools button')) button.setAttribute('aria-label', label);
    }
  }

  redrawSettings() {
    if (this.settingTab?.containerEl?.isConnected) this.settingTab.display();
  }

  // The theme and fitting change how a diagram is drawn, so they draw every diagram again; the
  // other settings only change how a drawing is placed.
  async saveSettings(before) {
    await this.saveData(this.settings);
    this.settingsChanged(before);
  }

  settingsChanged(before) {
    // Fitting is Mermaid's only: Pele fits its drawings itself.
    const drawn = !before || before.theme !== this.settings.theme || (!this.pele && before.fit !== this.settings.fit);
    this.applySettings({ redraw: drawn });
    if (!drawn) this.queueAll();
    if (before?.language !== this.settings.language) this.relabel();
  }

  // Obsidian, and Orbit Sync after it writes the team's settings, call this when data.json changed
  // on disk. The settings are read again and applied at once; without a change it does nothing.
  async onExternalSettingsChange() {
    if (this.unloaded || !this.mermaid) return;
    let data;
    try { data = await this.loadData(); } catch (error) { console.error('[Diagrams] could not read the settings', error); return; }
    const next = sanitizeSettings(data);
    if (JSON.stringify(next) === JSON.stringify(this.settings)) return;
    const before = this.settings;
    this.settings = next;
    this.settingsChanged(before);
    this.redrawSettings();
  }

  applySettings({ redraw }) {
    const s = this.settings;
    for (const doc of this.documents()) this.markBody(doc);
    // Pele takes the theme from CSS; only the options it draws with change.
    if (this.pele) {
      if (redraw) this.redrawAll(true);
      return;
    }
    this.palette = this.paletteFor(document).palette;
    // Settings that only place a drawing leave Mermaid's configuration and the kept drawings as they are.
    const signature = this.signatureOf(this.palette);
    if (signature !== this.signature) {
      this.signature = signature;
      this.renderCache.clear();
      this.renderCacheChars = 0;
      this.mermaid.initialize(s.theme ? mermaidConfig(this.palette) : obsidianConfig());
    }
    if (redraw) this.redrawAll(true);
  }

  // The body classes that the stylesheet waits for, in a window of the app.
  markBody(doc) {
    const s = this.settings;
    const body = doc.body;
    body.toggleClass('orbit-diagrams', true);
    body.toggleClass('orbit-diagrams-theme', s.theme);
    body.toggleClass('orbit-diagrams-fit', s.fit && !this.pele);
    body.toggleClass('orbit-diagrams-pele', Boolean(this.pele));
    body.toggleClass('orbit-diagrams-full', s.fullView);
  }

  // Obsidian calls the global pele.mount for every diagram it shows (and pele.render and pele.parse through its
  // Mermaid shim); the plugin puts an object with its own mount in the global's place. That object inherits from Pele
  // instead of copying it: every other property is read from Pele when it is read, also one that Pele or Obsidian sets
  // later, and its non-enumerable ones (__esModule) are there too. Another plugin may wrap it again after this one, so
  // the mount passes every call straight through once the plugin unloads.
  wrapPele() {
    const original = this.pele;
    const plugin = this;
    const mount = function mount(element, text, options) {
      if (plugin.unloaded) return original.mount(element, text, options);
      const handle = new DiagramHandle(plugin, element, text, options);
      plugin.handles.set(element, handle);
      return handle;
    };
    this.peleOriginal = original;
    this.peleWrapped = Object.create(original, { mount: { value: mount, enumerable: true, writable: true, configurable: true } });
    globalThis.pele = this.peleWrapped;
  }

  // Pele: Obsidian's options for one diagram, with an onRender that adds the full-size button after each drawing
  // (Pele replaces what the element holds when it draws), so no observer has to look for new drawings.
  withTools(element, options = {}) {
    const plugin = this;
    return {
      ...options,
      onRender(result) {
        try { plugin.decorate(element); } catch (error) { diagnose(plugin, 'warn', 'diagrams.tools-error', undefined, { name: error?.name }); }
        options.onRender?.(result);
      },
    };
  }

  // The options Pele draws a diagram with: Obsidian's and, while the Orbit theme is on, the text
  // size and Mermaid defaults of the Mermaid version. Kept per options object, so that Pele parses
  // a diagram again only when they change.
  mountOptions(options = {}) {
    const kept = this.mountCache.get(options);
    if (kept && kept.version === this.styleVersion) return kept.value;
    const value = this.settings.theme
      ? { ...options, fontSize: options.fontSize ?? FONT_SIZE, config: withDefaults(PELE_CONFIG, options.config) }
      : options;
    this.mountCache.set(options, { version: this.styleVersion, value });
    return value;
  }

  // Pele: whether a diagram can wait until it comes into view. Only diagrams in a note pane wait (Reading view or Live
  // Preview); hover previews, canvases, folder maps being drawn again and printed notes are drawn at once.
  deferrable(element) {
    if (!element?.isConnected) return false;
    const win = element.ownerDocument?.defaultView;
    if (!win?.IntersectionObserver) return false;
    if (!element.closest('.workspace-leaf-content .markdown-preview-view, .workspace-leaf-content .cm-editor')) return false;
    return !element.closest('.hover-popover, .canvas-node, .print, .orbit-folder-map-body.is-pending, .orbit-diagrams-temp');
  }

  // Watches a deferred diagram until it comes near the visible part of its note. One observer per window: an observer
  // of the main window never sees an element of a popout window intersect.
  defer(handle) {
    const element = handle.element;
    if (!element.isConnected) return; // refresh() watches it again when Obsidian puts it back
    const win = element.ownerDocument.defaultView || window;
    let observer = this.lazyObservers.get(win);
    if (!observer) {
      observer = new win.IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const waiting = this.deferred.get(entry.target);
          if (waiting) waiting.start();
          else observer.unobserve(entry.target);
        }
      }, { rootMargin: LAZY_MARGIN });
      this.lazyObservers.set(win, observer);
    }
    // Elements that left the page stop being watched, so closed notes are not held.
    for (const [el, other] of this.deferred) if (!el.isConnected) this.undefer(other);
    this.deferred.set(element, handle);
    observer.observe(element);
  }

  undefer(handle) {
    const element = handle.element;
    if (this.deferred.get(element) !== handle) return;
    this.deferred.delete(element);
    this.lazyObservers.get(element.ownerDocument?.defaultView || window)?.unobserve(element);
  }

  // The palette of a window's theme, read once per theme change (themeEpoch) instead of once per heatmap.
  paletteFor(doc) {
    const kept = this.palettes.get(doc);
    if (kept && kept.epoch === this.themeEpoch) return kept;
    const palette = buildPalette(readTheme(doc));
    const entry = { epoch: this.themeEpoch, palette, key: JSON.stringify(palette) };
    this.palettes.set(doc, entry);
    return entry;
  }

  // What a drawing was made with: a recycled drawing with another signature is drawn again.
  signatureOf(palette) {
    return JSON.stringify({ palette, theme: this.settings.theme, fit: this.settings.fit });
  }

  // Wraps mermaid.render: width-driven charts get the width they will fill, and every source is
  // kept (by svg id) so the diagram can be drawn again after a theme or width change.
  patchRender() {
    const mermaid = this.mermaid;
    const original = mermaid.render;
    this.originalRender = original;
    const plugin = this;
    this.wrappedRender = mermaid.render = async function (id, text, container) {
      if (plugin.unloaded) return original.call(this, id, text, container);
      // The palette in use when the drawing starts, also if the theme changes before it ends.
      const signature = plugin.signature;
      let type = null;
      try { type = mermaid.detectType(text); } catch { /* the render reports the error */ }
      // A redraw names the exact width (the frame's inner width). Obsidian's first render gives a
      // container as wide as the code block; the frame, which the theme draws, takes its padding.
      const raw = parseFloat(container?.style?.width) || container?.clientWidth || 0;
      const frame = plugin.settings.theme ? 2 * (FRAME_PAD + 1) : 0;
      const width = plugin.targets.get(id) || (raw ? Math.max(MIN_CHART, Math.round(raw - frame)) : 0);
      let source = text;
      if (plugin.settings.fit && width && WIDTH_DRIVEN.has(type)) {
        source = withSize(text, type, width);
        plugin.widths.set(id, width);
      }
      // The same source drawn with the same palette and settings gives the same drawing: a note opened again, a
      // switch between Reading view and Live Preview, a chart back at an earlier width. The kept drawing gets the
      // new id. Diagrams with click handlers need Mermaid's bindFunctions and are always drawn. The source alone is the
      // key: every kept drawing has the current signature, because a new signature clears the store (applySettings)
      // and a drawing that ends after a change of signature is not kept.
      const key = plugin.cacheable(id, source) ? source : null;
      const kept = key && plugin.renderCache.get(key);
      try {
        if (kept) {
          plugin.renderCache.delete(key);
          plugin.renderCache.set(key, kept);
          return { svg: kept.svg.split(ID_TOKEN).join(id), diagramType: kept.diagramType, bindFunctions: () => {} };
        }
        if (document.fonts?.status === 'loading') await document.fonts.ready;
        const started = performance.now();
        const result = await original.call(this, id, source, container);
        if (type === 'sankey' && plugin.settings.theme && plugin.palette && result?.svg) {
          const p = plugin.palette;
          const colors = [...p.series, mix(p.series[1], p.ink, 0.4), mix(p.bg, p.ink, 0.4)];
          // Only colour values (attributes and style declarations), never label text.
          result.svg = TABLEAU.reduce((svg, hex, i) => svg.replace(new RegExp(`(="|:\\s*)${hex}(?![0-9a-f])`, 'gi'), `$1${colors[i]}`), result.svg);
        }
        const ms = performance.now() - started;
        if (ms >= SLOW_MS) diagnose(plugin, 'perf', 'diagrams.render', ms, { engine: 'mermaid', type, cached: false });
        if (key && typeof result?.svg === 'string' && signature === plugin.signature && document.fonts?.status !== 'loading') plugin.keepRender(key, id, result);
        return result;
      } catch (error) {
        if (!id.startsWith(CHECK_ID)) diagnose(plugin, 'warn', 'diagrams.render-error', undefined, { engine: 'mermaid', type });
        throw error;
      } finally {
        plugin.widths.delete(id);
        // Checks render notes only to report errors; their drawings are never shown.
        if (!id.startsWith(CHECK_ID)) plugin.remember(id, { text, type, width, signature });
      }
    };
  }

  widthFor(id) {
    return this.widths.get(id);
  }

  // Mermaid: whether a drawing may be kept for the next render of the same source. Check renders are not shown; a
  // diagram with click handlers needs Mermaid's bindFunctions; an id too short to find safely in the svg text is
  // never replaced.
  cacheable(id, source) {
    return typeof id === 'string' && id.length >= 8 && !id.startsWith(CHECK_ID) && !/^\s*click\s/m.test(source);
  }

  keepRender(key, id, result) {
    const svg = result.svg;
    if (svg.length > CACHE_ITEM || !svg.includes(id)) return;
    const entry = { svg: svg.split(id).join(ID_TOKEN), diagramType: result.diagramType };
    const old = this.renderCache.get(key);
    if (old) this.renderCacheChars -= old.svg.length;
    this.renderCache.delete(key);
    this.renderCache.set(key, entry);
    this.renderCacheChars += entry.svg.length;
    for (const [oldest, value] of this.renderCache) {
      if (this.renderCacheChars <= CACHE_CHARS) break;
      this.renderCache.delete(oldest);
      this.renderCacheChars -= value.svg.length;
    }
  }

  remember(id, entry) {
    this.sources.set(id, entry);
    if (this.sources.size > SOURCE_LIMIT) this.sources.delete(this.sources.keys().next().value);
  }

  // Heatmap parsing and drawing, for the definition that Mermaid keeps (heatmapDefinition). A
  // definition that an earlier version of this plugin registered calls these too, so their names
  // and arguments stay as they are in every later version.
  parseHeatmap(text) {
    return parseHeatmap(text);
  }

  // The drawing is looked for in every window: Mermaid draws a diagram of a popout window in that window's document.
  drawHeatmap(model, id) {
    let svg = null;
    for (const doc of this.documents()) if ((svg = doc.getElementById(id))) break;
    if (svg) drawHeatmap(model, svg, this.palette || buildPalette(readTheme(document)), this.widthFor(id) || 640);
  }

  // Watches a document for new diagrams. With Pele each diagram's handle adds its button after each drawing
  // (withTools), so only the body classes are set and nothing watches the page.
  watch(doc) {
    if (this.watchers.has(doc)) return;
    this.markBody(doc);
    if (this.pele) { this.watchers.set(doc, null); return; }
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.classList.contains('mermaid')) this.queue(node);
          else if (node.tagName === 'svg' && node.parentElement?.classList.contains('mermaid')) this.queue(node.parentElement);
          else for (const div of node.getElementsByClassName('mermaid')) this.queue(div);
        }
      }
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    this.watchers.set(doc, observer);
    for (const div of doc.body.getElementsByClassName('mermaid')) this.queue(div);
  }

  // A closed popout window takes its observers with it.
  unwatch(doc, win) {
    this.watchers.get(doc)?.disconnect();
    this.watchers.delete(doc);
    for (const map of [this.waiters, this.resizers, this.lazyObservers]) {
      map.get(win)?.disconnect();
      map.delete(win);
    }
    for (const el of [...this.deferred.keys()]) if (el.ownerDocument === doc) this.deferred.delete(el);
    for (const set of [this.waiting, this.spaces]) for (const el of [...set]) if (el.ownerDocument === doc) set.delete(el);
  }

  // Waits until a diagram that cannot be measured yet becomes visible, with an observer of its own
  // window: an observer of the main window never sees an element of a popout window intersect.
  wait(div) {
    const win = div.ownerDocument.defaultView || window;
    let observer = this.waiters.get(win);
    if (!observer) {
      observer = new win.IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          this.waiting.delete(entry.target);
          this.queue(entry.target);
        }
      });
      this.waiters.set(win, observer);
    }
    this.waiting.add(div);
    observer.observe(div);
  }

  // Mermaid: watches the space of a diagram with the ResizeObserver of its own window, which alone reports the sizes
  // of a popout window's elements. `pane` marks a scrolling pane, whose height counts too (see resized).
  observeSpace(space, pane = false) {
    if (!space || this.spaces.has(space)) return;
    const win = space.ownerDocument.defaultView;
    if (!win?.ResizeObserver) return;
    let observer = this.resizers.get(win);
    if (!observer) {
      observer = new win.ResizeObserver((entries) => this.resized(entries));
      this.resizers.set(win, observer);
    }
    if (pane) space.__orbitPane = true;
    this.spaces.add(space);
    observer.observe(space);
  }

  // For the element that holds the line (sizer, editor content, embed, callout) only a change of width counts, since
  // typing a line changes the height of the whole note. For the pane that scrolls (Reading view or editor) width and
  // height count: its width sets the margins a wide diagram may use and its height the tallest a diagram may be, and
  // both change when a sidebar moves, a pane is split or the window is resized.
  resized(entries) {
    for (const entry of entries) {
      const { width, height } = entry.contentRect;
      const size = entry.target.__orbitPane ? `${Math.round(width)}x${Math.round(height)}` : Math.round(width);
      if (entry.target.__orbitSize === size) continue;
      entry.target.__orbitSize = size;
      for (const div of entry.target.getElementsByClassName('mermaid')) this.queue(div);
    }
  }

  // Lays queued diagrams out in the next frame of the first one's window. A timer backs the frame
  // up: a covered, minimised or closing window may run its frames late or never.
  queue(div) {
    if (this.unloaded || div.parentElement === div.ownerDocument.body || div.classList.contains('orbit-diagrams-temp')) return;
    this.queued.add(div);
    if (this.frame) return;
    const flush = () => {
      if (!this.frame) return;
      this.cancelFrame();
      const list = [...this.queued].filter((el) => el.isConnected);
      this.queued.clear();
      if (this.pele) for (const el of list) this.decorate(el);
      else this.layoutAll(list);
      // Diagrams and spaces of closed notes are no longer watched, so they can be freed.
      for (const div of this.waiting) {
        if (div.isConnected) continue;
        this.waiting.delete(div);
        this.waiters.get(div.ownerDocument.defaultView)?.unobserve(div);
      }
      for (const space of this.spaces) {
        if (space.isConnected) continue;
        this.spaces.delete(space);
        this.resizers.get(space.ownerDocument.defaultView)?.unobserve(space);
      }
    };
    this.frameWin = div.ownerDocument.defaultView || window;
    this.frame = this.frameWin.requestAnimationFrame(flush);
    this.frameTimer = window.setTimeout(flush, 500);
  }

  cancelFrame() {
    try { this.frameWin?.cancelAnimationFrame(this.frame); } catch { /* the window is closed */ }
    window.clearTimeout(this.frameTimer);
    this.frame = this.frameTimer = null;
  }

  queueAll() {
    for (const doc of this.documents()) for (const div of doc.body.getElementsByClassName('mermaid')) this.queue(div);
  }

  documents() {
    const docs = new Set([document]);
    this.app.workspace.iterateAllLeaves((leaf) => { const d = leaf.view?.containerEl?.ownerDocument; if (d) docs.add(d); });
    return [...docs];
  }

  // Crops, sizes and decorates queued Mermaid diagrams in three passes, so that the browser lays the page out once for
  // all of them instead of once per diagram: the first pass only writes (it takes back the margins a diagram borrowed,
  // so that its line can be measured), the second only reads (crop measures a new drawing once, and its viewBox is the
  // one write there), the third only writes. Redraws, which measure as they start, run after the passes.
  layoutAll(list) {
    if (this.unloaded) return;
    const later = [];
    const jobs = list.map((div) => this.prepare(div, later)).filter(Boolean);
    for (const job of jobs) this.measure(job);
    for (const job of jobs) this.place(job, later);
    for (const run of later) run();
  }

  // Pass 1: whether the diagram is laid out here, and the writes that come before measuring.
  prepare(div, later) {
    const svg = div.querySelector(':scope > svg, :scope > .orbit-diagrams-scroller > svg');
    if (!svg) return null;
    const known = this.sources.get(svg.id);
    // A drawing from before a theme or settings change (Obsidian recycles drawings), or one that redrawAll left for
    // when it is seen, is drawn again.
    if (known && (known.signature !== this.signature || div.__orbitStale) && !div.__orbitRedrawing) {
      div.__orbitStale = false;
      later.push(() => this.redraw(div, svg, known, keepTurn(known)));
      return null;
    }
    if (!svg.__orbitIds) { svg.__orbitIds = true; isolateIds(svg, svg.id); }
    this.observeSpace(this.spaceOf(div));
    this.observeSpace(div.closest('.markdown-preview-view, .cm-scroller'), true);
    if (this.settings.fullView) this.addTools(div);
    else div.querySelector(':scope > .orbit-diagrams-tools')?.remove();
    div.style.removeProperty('margin-inline');
    div.style.removeProperty('width');
    if (!this.settings.fit) {
      // Without fitting, a drawing stays as Mermaid made it: no scroller and no layout classes.
      div.removeClass('orbit-diagrams-pending', 'orbit-diagrams-sparse', 'orbit-diagrams-scroll');
      this.scroller(div, svg, false);
      return null;
    }
    return { div, svg };
  }

  // Pass 2: the sizes a diagram is laid out with. The pane margins are read only for a diagram wider than its line.
  measure(job) {
    const { div, svg } = job;
    job.inner = innerWidth(div);
    job.ready = job.inner >= 2 && crop(svg);
    if (!job.ready) return;
    job.extra = this.settings.wide && job.inner < svg.__orbitBox.w ? this.margins(div) : 0;
    const win = div.ownerDocument.defaultView;
    job.viewH = Math.min(div.closest('.markdown-preview-view, .cm-scroller')?.clientHeight || win.innerHeight, win.innerHeight);
  }

  // Pass 3: scale, margins, turning, scrolling and the width a chart is drawn for.
  place({ div, svg, inner, ready, extra, viewH }, later) {
    if (!ready) { div.addClass('orbit-diagrams-pending'); this.wait(div); return; }
    div.removeClass('orbit-diagrams-pending');
    // The line's own width, before any pane margins: width-driven charts are drawn for it, so a
    // chart that borrows the margins never asks for a wider drawing because of them.
    const line = div.__orbitLine = inner;
    const info = this.sources.get(svg.id);
    const box = svg.__orbitBox;
    const s = this.settings;
    const type = info?.type;
    const floor = PICTURES.has(type) ? PICTURE_FLOOR : s.minFont / FONT_SIZE;
    const grow = NO_GROW.has(type) ? 1 : s.grow / 100;
    const maxH = viewH * s.maxHeight / 100;

    // Width: the line first; a wide diagram in Reading view may extend into the pane margins.
    let scale = Math.min(inner / box.w, grow);
    if (scale < 1 && extra > 0) {
      const add = Math.min(extra, (box.w - inner) / 2);
      if (add > 4) {
        div.style.marginInline = `-${add}px`;
        div.style.width = `calc(100% + ${2 * add}px)`;
        inner += 2 * add;
        scale = Math.min(inner / box.w, grow);
      }
    }

    // A left-to-right flowchart that would scroll is drawn top-down, and back when it fits or when
    // turning is switched off.
    if (info?.original && !s.reflow) { later.push(() => this.redraw(div, svg, { ...info, text: info.original })); return; }
    if (s.reflow && info && type === 'flowchart-v2') {
      if (!info.original && inner / box.w < floor * SOFT_FLOOR && !this.unturnable.has(info.text)) {
        const down = turnDown(info.text);
        if (down) { later.push(() => this.redraw(div, svg, { ...info, text: down }, { original: info.text, wideWidth: box.w })); return; }
      } else if (info.original && (box.w >= info.wideWidth || inner / info.wideWidth >= floor)) {
        if (box.w >= info.wideWidth) {
          this.unturnable.add(info.original);
          if (this.unturnable.size > SOURCE_LIMIT) this.unturnable.delete(this.unturnable.values().next().value);
        }
        later.push(() => this.redraw(div, svg, { ...info, text: info.original }));
        return;
      }
    }

    // Height: shrink to the visible height, never below the readable floor.
    if (box.h * scale > maxH) scale = Math.max(Math.min(scale, maxH / box.h), Math.min(scale, floor));
    const scroll = scale < floor * SOFT_FLOOR;
    if (scroll) scale = floor;
    this.scroller(div, svg, scroll);
    const w = Math.round(box.w * scale), h = Math.round(box.h * scale);
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    svg.style.removeProperty('max-width');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    div.toggleClass('orbit-diagrams-sparse', type === 'gantt' && w < 560);

    // Width-driven charts draw again when their space changes noticeably, at exactly that width, once the width has
    // stayed for RESIZE_SETTLE: dragging a sidebar would otherwise draw them again in every frame. Until then the
    // drawing is scaled to the new width. The first correction after Obsidian's own render happens at once.
    const target = Math.max(MIN_CHART, Math.round(line));
    if (info && WIDTH_DRIVEN.has(type) && info.width && !div.__orbitRedrawing && Math.abs(target - info.width) / info.width > REDRAW_SHIFT) {
      if (div.__orbitSettled === target || !div.__orbitWidths) {
        div.__orbitSettled = null;
        if (this.mayResize(div, target)) later.push(() => this.redraw(div, svg, info, {}, target));
      } else {
        window.clearTimeout(div.__orbitSettle);
        div.__orbitSettle = window.setTimeout(() => {
          div.__orbitSettle = null;
          if (this.unloaded || !div.isConnected) return;
          div.__orbitSettled = target;
          this.queue(div);
        }, RESIZE_SETTLE);
      }
    }
  }

  // A width this diagram was drawn for in the last 5 seconds is not drawn again, so a chart whose
  // drawing changes its own space (a scrollbar that comes and goes) settles; it is looked at again
  // once that time has passed.
  mayResize(div, target) {
    const now = Date.now();
    const recent = (div.__orbitWidths || []).filter(item => now - item.at < RECENT_MS);
    if (recent.some(item => Math.abs(item.width - target) <= 2)) {
      if (!div.__orbitRecheck) div.__orbitRecheck = window.setTimeout(() => { div.__orbitRecheck = null; if (div.isConnected) this.queue(div); }, RECENT_MS);
      return false;
    }
    div.__orbitWidths = [...recent, { width: target, at: now }];
    return true;
  }

  // A diagram that scrolls sits in its own scroller, so the frame keeps its border while the
  // clipped edges fade.
  scroller(div, svg, on) {
    const wrap = svg.parentElement.classList.contains('orbit-diagrams-scroller') ? svg.parentElement : null;
    div.toggleClass('orbit-diagrams-scroll', on);
    if (on && !wrap) {
      const scroller = div.ownerDocument.createElement('div');
      scroller.className = 'orbit-diagrams-scroller';
      svg.replaceWith(scroller);
      scroller.appendChild(svg);
    } else if (!on && wrap) {
      wrap.replaceWith(svg);
    }
  }

  // The element whose size decides the diagram's space.
  spaceOf(div) {
    return div.closest('.markdown-preview-sizer, .cm-content, .markdown-embed-content, .callout-content') || div.parentElement;
  }

  // Free width on each side of the line, in a top-level Reading view only.
  margins(div) {
    if (div.closest('.markdown-embed, .hover-popover, .canvas-node, .callout, li, blockquote, table, .cm-editor')) return 0;
    const sizer = div.closest('.markdown-preview-sizer');
    const view = div.closest('.markdown-preview-view');
    if (!sizer || !view) return 0;
    const cs = getComputedStyle(view);
    const paneInner = view.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return Math.max(0, (paneInner - sizer.clientWidth) / 2);
  }

  // Pele lays a diagram out and redraws it itself; the plugin adds the full-size button, again after
  // each redraw, which replaces what the element holds (withTools), and when the setting changes (queueAll).
  decorate(div) {
    if (this.unloaded) return;
    if (div.querySelector(':scope > svg') && this.settings.fullView) this.addTools(div);
    else div.querySelector(':scope > .orbit-diagrams-tools')?.remove();
  }

  addTools(div) {
    if (div.querySelector(':scope > .orbit-diagrams-tools')) return;
    const t = this.t();
    const tools = div.createDiv({ cls: 'orbit-diagrams-tools' });
    // Pele's zoom listens on the whole diagram: a press on the button is no pan and no zoom.
    for (const type of ['pointerdown', 'dblclick']) tools.addEventListener(type, (e) => e.stopPropagation());
    // A small icon button with the Orbit UI kit's measures and states (styles.css).
    const open = tools.createEl('button', { cls: 'orbit-diagrams-icon-btn mod-small', attr: { type: 'button', 'aria-label': t.fullView } });
    setIcon(open, 'maximize-2');
    // In Live Preview a press would otherwise move the cursor into the code block.
    open.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    open.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const current = div.querySelector(':scope > svg, :scope > .orbit-diagrams-scroller > svg');
      if (current) new FullView(this, current).open();
    });
  }

  // Draws one diagram again from its source, in place; extra facts go with the new drawing. A
  // width-driven chart is drawn for `width`, or else for the line width that layout measured last
  // (the frame's inner width without pane margins), the width that layout compares it with.
  async redraw(div, oldSvg, info, extra = {}, width = null) {
    if (this.unloaded || div.__orbitRedrawing) return;
    div.__orbitRedrawing = true;
    const tmp = document.body.createDiv({ cls: 'mermaid orbit-diagrams-temp' });
    tmp.style.width = `${div.clientWidth || 640}px`;
    tmp.style.visibility = 'hidden';
    tmp.style.position = 'absolute';
    const id = 'm' + Math.random().toString(16).slice(2, 18);
    const line = div.__orbitLine ?? (div.clientWidth ? innerWidth(div) : 0);
    const target = width ?? (WIDTH_DRIVEN.has(info.type) && line ? Math.max(MIN_CHART, Math.round(line)) : null);
    if (target) this.targets.set(id, target);
    let shown = false;
    try {
      const { svg } = await this.mermaid.render(id, info.text, tmp);
      const parsed = new DOMParser().parseFromString(svg, 'text/html').body.firstElementChild;
      if (parsed && oldSvg.isConnected && !this.unloaded) {
        const fresh = div.ownerDocument.importNode(parsed, true);
        linkLabels(fresh);
        oldSvg.replaceWith(fresh);
        this.sources.delete(oldSvg.id);
        const entry = this.sources.get(id);
        if (entry) Object.assign(entry, extra);
        shown = true;
        this.queue(div);
      }
    } catch (error) {
      console.warn('[Diagrams] redraw failed', error);
    } finally {
      this.targets.delete(id);
      // A drawing that never reached the note keeps no source.
      if (!shown) this.sources.delete(id);
      tmp.remove();
      div.__orbitRedrawing = false;
    }
  }

  // Redraws every diagram whose source is known; others are rendered again by Obsidian. Diagrams on screen are drawn
  // at once; the others are marked and drawn when they come into view (wait, then prepare), so that a theme change
  // does not draw every diagram of every open note at the same moment. Which diagrams are on screen is read for all of
  // them before the first redraw writes to the page.
  redrawAll(all) {
    if (this.pele) { this.restyleAll(all); return; }
    let unknown = false;
    const known = [];
    for (const doc of this.documents()) {
      for (const div of [...doc.body.getElementsByClassName('mermaid')]) {
        if (div.parentElement === doc.body || div.classList.contains('orbit-diagrams-temp')) continue;
        const svg = div.querySelector(':scope > svg, :scope > .orbit-diagrams-scroller > svg');
        const info = svg && this.sources.get(svg.id);
        if (info) known.push({ div, svg, info, shown: onScreen(div) });
        else if (all) unknown = true;
      }
    }
    for (const { div, svg, info, shown } of known) {
      if (shown) this.redraw(div, svg, info, keepTurn(info));
      else { div.__orbitStale = true; this.wait(div); }
    }
    if (unknown) { this.purge(); this.app.workspace.trigger('post-processor-change'); }
  }

  // Pele: draws every diagram mounted through the plugin again with the options of now; others
  // are mounted again by Obsidian.
  restyleAll(all) {
    this.styleVersion++;
    let unknown = false;
    for (const doc of this.documents()) {
      for (const div of [...doc.body.getElementsByClassName('mermaid')]) {
        const handle = this.handles.get(div);
        if (handle) handle.restyle();
        else if (all && div.closest('.markdown-preview-view, .cm-embed-block')) unknown = true;
      }
    }
    if (unknown) { this.purge({ unknownOnly: true }); this.app.workspace.trigger('post-processor-change'); }
  }

  // Renders every ```mermaid block of a note (path) or one source (text) the way notes do, and
  // returns one result per block. Agents call it through the Obsidian CLI; the last result also
  // stays in window.orbitDiagramsCheck, because `obsidian eval` does not wait for promises.
  async check(pathOrText) {
    let text = String(pathOrText ?? '');
    const file = this.app.vault.getAbstractFileByPath(text);
    // One line that names a note or a folder is a path, not a diagram.
    const fail = (error) => (window.orbitDiagramsCheck = { path: text, blocks: 0, failed: 1, results: [{ line: 0, ok: false, error }] });
    if (file && !('extension' in file)) return fail('This path is a folder, not a note.');
    if (!file && !text.includes('\n') && /\.(md|canvas)$/i.test(text.trim())) return fail('There is no note at this path.');
    if (!this.mermaid) return fail('Diagrams is still loading. Try again in a moment.');
    // Obsidian 1.14 draws Mermaid only in a vault this device trusts; neither does the check.
    if (!this.pele && this.app.loadLocalStorage?.('mermaid-vault-trust') !== true) return fail('Obsidian draws Mermaid diagrams in this vault only after you trust it on this device.');
    if (file) text = await this.app.vault.cachedRead(file);
    const blocks = [];
    if (file) {
      // Blocks inside callouts and quotes count too: their quote markers are left out.
      const lines = text.split('\n').map(line => line.replace(/^(?:\s*>)+ ?/, ''));
      let open = null;
      lines.forEach((line, i) => {
        const fence = /^\s*(`{3,}|~{3,})\s*([\w-]*)/.exec(line);
        if (!open && fence) { open = { fence: fence[1], lang: fence[2], line: i + 1, body: [] }; return; }
        if (open && line.trim().startsWith(open.fence) && !line.trim().replace(/[`~]/g, '')) { if (open.lang === 'mermaid') blocks.push(open); open = null; return; }
        if (open) open.body.push(line);
      });
    } else {
      blocks.push({ line: 1, body: text.split('\n') });
    }
    const results = [];
    for (const block of blocks) {
      const source = block.body.join('\n');
      if (this.pele) {
        try {
          results.push({ line: block.line, ok: true, type: this.checkPele(source) });
        } catch (error) {
          const entry = { line: block.line, ok: false, error: peleErrorText(error) };
          // Pele names the line and column of a syntax error within the source (one past its end
          // when the source ends too early); the report names the line in the note.
          if (Number.isInteger(error?.line) && error.line > 0) {
            entry.errorLine = (file ? block.line : 0) + Math.min(error.line, block.body.length);
            if (error.column > 0 && error.line <= block.body.length) entry.errorColumn = error.column;
          }
          results.push(entry);
        }
        continue;
      }
      const tmp = document.body.createDiv({ cls: 'mermaid orbit-diagrams-temp' });
      tmp.style.cssText = 'width: 700px; visibility: hidden; position: absolute;';
      try {
        const type = this.mermaid.detectType(source);
        await this.mermaid.render(CHECK_ID + Math.random().toString(16).slice(2, 12), source, tmp);
        results.push({ line: block.line, ok: true, type });
      } catch (error) {
        results.push({ line: block.line, ok: false, error: String(error?.message || error).split('\n').slice(0, 3).join(' ') });
      } finally {
        tmp.remove();
      }
    }
    const report = { path: file ? file.path : null, engine: this.pele ? 'pele' : 'mermaid', blocks: results.length, failed: results.filter(r => !r.ok).length, results };
    window.orbitDiagramsCheck = report;
    return report;
  }

  // Draws one source the way notes draw it while Pele runs, and gives its type; throws its error.
  checkPele(source) {
    if (heatmapSource(source)) {
      parseHeatmapSource(source);
      return 'heatmap';
    }
    const result = this.peleOriginal.render(source, this.mountOptions({}));
    return result.mermaidType || result.type;
  }

  refreshTheme() {
    if (this.unloaded) return;
    // Pele's diagrams follow CSS variables; heatmaps are drawn with the theme's colours.
    if (this.pele) {
      for (const heatmap of [...this.heatmaps]) heatmap.refresh();
      return;
    }
    if (this.signatureOf(this.paletteFor(document).palette) === this.signature) return;
    this.applySettings({ redraw: true });
  }

  // Detaches rendered diagrams so that Obsidian draws them again instead of recycling them.
  purge({ unknownOnly = false } = {}) {
    for (const doc of this.documents()) {
      for (const div of [...doc.body.querySelectorAll('.markdown-preview-view .mermaid, .cm-embed-block .mermaid')]) {
        if (unknownOnly) {
          if (this.pele && this.handles.has(div)) continue;
          const svg = div.querySelector('svg');
          if (!this.pele && svg && this.sources.has(svg.id)) continue;
        }
        div.remove();
      }
    }
  }
}

// Crops an svg's viewBox to its drawing once; false while it is not laid out yet.
function crop(svg) {
  if (svg.__orbitBox) return true;
  const vb = svg.viewBox?.baseVal;
  let x = 0, y = 0, w = parseFloat(svg.getAttribute('width')) || 0, h = parseFloat(svg.getAttribute('height')) || 0;
  if (vb && vb.width && vb.height) ({ x, y, width: w, height: h } = vb);
  if (!w || !h) return false;
  // Sequence lifelines are drawn far below the last message; they do not count as drawing.
  const lifelines = [...svg.querySelectorAll('line.actor-line')];
  for (const line of lifelines) line.style.display = 'none';
  let bb;
  try { bb = svg.getBBox(); } catch { bb = null; }
  for (const line of lifelines) line.style.removeProperty('display');
  if (!bb || !bb.width || !bb.height) {
    if (!svg.getClientRects().length) return false;
    bb = { x, y, width: w, height: h };
  }
  // Mermaid's own box is sometimes a little tight, so the crop may grow past it, but only by a
  // margin: drawing far outside the box is a leftover, not content.
  const slack = 48;
  const x0 = Math.max(x - slack, bb.x - CROP_PAD), y0 = Math.max(y - slack, bb.y - CROP_PAD);
  const x1 = Math.min(x + w + slack, bb.x + bb.width + CROP_PAD), y1 = Math.min(y + h + slack, bb.y + bb.height + CROP_PAD);
  const box = x1 - x0 > 24 && y1 - y0 > 24 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x, y, w, h };
  svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
  svg.__orbitBox = box;
  return true;
}

function innerWidth(div) {
  const cs = getComputedStyle(div);
  return div.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
}

// Whether an element shows within its window's height: not hidden (a background tab has no size) and not scrolled
// past the top or bottom of the window.
function onScreen(element) {
  const rect = element.getBoundingClientRect();
  const height = element.ownerDocument.defaultView?.innerHeight || 0;
  return rect.width > 0 && rect.bottom > 0 && rect.top < height;
}

// What Obsidian 1.14 does to each drawing it shows, done again for a drawing made in place: labels
// of nodes with the class internal-link become note links, and every link gets its target as an
// SVG href as well.
function linkLabels(svg) {
  for (const label of svg.querySelectorAll('[class*="internal-link"] > g.label foreignObject > div')) {
    const text = label.textContent;
    if (!text) continue;
    label.empty();
    label.createEl('a', { cls: 'internal-link', href: text, text });
  }
  for (const link of svg.querySelectorAll('a')) {
    if (link.instanceOf(SVGAElement) && link.href && !link.href.baseVal) link.href.baseVal = link.getAttribute('href');
  }
}

/* ---------- Settings tab ---------- */

class DiagramsSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    const plugin = this.plugin;
    const s = plugin.settings;
    const t = plugin.t();
    const team = plugin.teamSettings();
    const scroll = containerEl.scrollTop;
    containerEl.empty();
    // Team settings (Orbit Sync): who manages them; on a member's device their controls are off.
    if (team) {
      const who = team.maintainers.map((login) => `@${login}`).join(t === STRINGS.zh ? '、' : ', ') || t.team;
      containerEl.createDiv({ cls: 'orbit-diagrams-team-note', text: team.editable ? t.teamMaintainer : t.teamIntro(who) });
    }
    const mark = (setting, ...keys) => {
      if (!team || !keys.some((key) => team.shared.includes(key))) return setting;
      setTooltip(setting.nameEl.createSpan({ cls: 'orbit-diagrams-team', text: t.team }), t.teamTip);
      if (!team.editable) {
        setting.setDisabled(true);
        setting.settingEl.addClass('orbit-diagrams-locked');
      }
      return setting;
    };
    const update = async (key, value, redisplay = true) => {
      const before = { ...plugin.settings };
      plugin.settings[key] = value;
      await plugin.saveSettings(before);
      if (redisplay) this.display();
    };
    const toggle = (key, name, desc) => mark(new Setting(containerEl).setName(name).setDesc(desc)
      .addToggle(c => c.setValue(s[key]).onChange((v) => update(key, v))), key);
    const slider = (key, name, desc, step) => mark(new Setting(containerEl).setName(name).setDesc(desc(DEFAULTS[key]))
      .addSlider(c => c.setLimits(LIMITS[key][0], LIMITS[key][1], step).setValue(s[key]).setDynamicTooltip()
        .onChange((v) => update(key, v, false))), key);

    new Setting(containerEl).setName(t.look).setHeading();
    toggle('theme', t.theme, t.themeDesc);
    toggle('fullView', t.fullViewName, t.fullViewDesc);
    // Pele (Obsidian 1.15) fits each diagram to its width and zooms it itself, so the size
    // settings apply only while Obsidian draws with Mermaid; their values are kept.
    if (!plugin.pele) {
      new Setting(containerEl).setName(t.size).setHeading();
      toggle('fit', t.fitName, t.fitDesc);
      toggle('wide', t.wide, t.wideDesc);
      toggle('reflow', t.reflow, t.reflowDesc);
      slider('grow', t.grow, t.growDesc, 5);
      slider('maxHeight', t.maxHeight, t.maxHeightDesc, 5);
      slider('minFont', t.minFont, t.minFontDesc, 1);
    }
    new Setting(containerEl).setName(t.other).setHeading();
    // While Orbit Identity runs, the words follow the suite's language, set there.
    const suite = plugin.identityLanguage();
    const names = { auto: t.languageAuto, en: 'English', zh: '简体中文' };
    const language = new Setting(containerEl).setName(t.language).setDesc(suite ? t.languageSuite(names[suite]) : t.languageDesc)
      .addDropdown(d => d.addOptions(names).setValue(suite ?? s.language).setDisabled(Boolean(suite))
        .onChange((v) => update('language', v)));
    if (!suite) mark(language, 'language');
    // A secondary button with the Orbit UI kit's measures and states (styles.css).
    mark(new Setting(containerEl).setName(t.reset).setDesc(t.resetDesc)
      .addButton(b => { b.buttonEl.classList.add('orbit-diagrams-btn'); b.setButtonText(t.resetButton).onClick(async () => {
        const before = { ...plugin.settings };
        plugin.settings = { ...DEFAULTS };
        await plugin.saveSettings(before);
        this.display();
      }); }), ...Object.keys(DEFAULTS));
    containerEl.scrollTop = scroll;
  }
}

module.exports = DiagramsPlugin;
module.exports.default = DiagramsPlugin;
