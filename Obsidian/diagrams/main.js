'use strict';

/*
 * Diagrams (Orbit Labs) — calm, theme-aware Mermaid diagrams that fit their space.
 *
 * Obsidian draws every ```mermaid block with the Mermaid build it bundles. This plugin keeps
 * that renderer and changes what happens around it:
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
 * Plain CommonJS with no build step: this file is the source. Obsidian supplies `obsidian`
 * and Mermaid (loadMermaid); there are no other dependencies and no network requests.
 */

const { Plugin, PluginSettingTab, Setting, Modal, loadMermaid, setIcon, moment } = require('obsidian');

const FONT_SIZE = 14;              // Mermaid's base text size; the readable floor is relative to it
const CROP_PAD = 10;               // drawing units kept around the cropped drawing
const FRAME_PAD = 14;              // px; matches --orbit-diagram-pad in styles.css
const REDRAW_SHIFT = 0.06;         // width change that makes width-driven charts draw again
const SOURCE_LIMIT = 400;          // diagram sources kept for redrawing
const WIDTH_DRIVEN = new Set(['gantt', 'xychart', 'sankey', 'packet', 'heatmap']);
// Pictures with few labels may shrink further than graphs of boxes and text before they scroll.
const PICTURES = new Set(['pie', 'quadrantChart', 'radar', 'venn']);
const PICTURE_FLOOR = 0.5;
const SOFT_FLOOR = 0.9;            // text may go this far below the smallest size to avoid scrolling
// Charts with a fixed drawing size keep it: only graphs of boxes and text grow.
const NO_GROW = new Set(['pie', 'quadrantChart', 'radar', 'venn', 'xychart', 'sankey', 'gantt', 'packet', 'heatmap', 'treemap', 'journey', 'timeline', 'kanban', 'architecture', 'c4', 'gitGraph']);
// Sankey colours nodes with d3's Tableau 10; they become the series colours in the same order.
const TABLEAU = ['#4e79a7', '#f28e2c', '#e15759', '#76b7b2', '#59a14f', '#edc949', '#af7aa1', '#ff9da7', '#9c755f', '#bab0ab'];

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
    reset: 'Reset settings', resetDesc: 'Restore every option on this page to its default.', resetButton: 'Reset',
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
    reset: '恢复默认', resetDesc: '把本页所有选项恢复为默认值。', resetButton: '恢复',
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
    accent: color('--color-accent', color('--interactive-accent', '#7852ee')),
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
    } else if ((m = /^scale\s+(-?[\d.]+)\s*-->\s*(-?[\d.]+)$/i.exec(line))) model.scale = [Number(m[1]), Number(m[2])];
    else if ((m = /^colors\s+(sequential|diverging|risk)$/i.exec(line))) model.colors = m[1].toLowerCase();
    else if ((m = /^center\s+(-?[\d.]+)$/i.exec(line))) model.center = Number(m[1]);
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
  const values = model.rows.flatMap(r => r.values).filter(v => v !== null);
  let [lo, hi] = model.scale || [Math.min(...values), Math.max(...values)];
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
  legendText(lx, 'start', formatNumber(lo) + unit);
  legendText(lx + legendW, 'end', formatNumber(hi) + unit);
  if (center !== null) legendText(lx + legendW / 2, 'middle', formatNumber(center));
}

function heatmapDefinition(plugin) {
  const db = {
    model: null, title: '', accTitle: '', accDescr: '',
    clear() { this.model = null; this.title = this.accTitle = this.accDescr = ''; },
    setDiagramTitle(t) { this.title = t; }, getDiagramTitle() { return this.title; },
    setAccTitle(t) { this.accTitle = t; }, getAccTitle() { return this.accTitle || this.model?.accTitle || ''; },
    setAccDescription(t) { this.accDescr = t; }, getAccDescription() { return this.accDescr || this.model?.accDescr || ''; },
  };
  const diagram = {
    db,
    parser: { parse: async (text) => { db.model = parseHeatmap(text); if (db.title && !db.model.title) db.model.title = db.title; } },
    renderer: {
      draw: (text, id) => {
        const svg = (plugin.renderDocument || document).getElementById(id);
        if (!svg || !db.model) return;
        drawHeatmap(db.model, svg, plugin.palette || buildPalette(readTheme(document)), plugin.widthFor(id) || 640);
      },
    },
    styles: () => '',
  };
  return { id: 'heatmap', detector: (text) => /^\s*heatmap\b/i.test(text), loader: async () => ({ id: 'heatmap', diagram }) };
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
    isolateIds(svg, `${this.svg.id}-full`);
    const box = this.svg.viewBox.baseVal;
    this.size = { w: box.width || this.svg.clientWidth, h: box.height || this.svg.clientHeight };
    svg.setAttribute('width', String(this.size.w));
    svg.setAttribute('height', String(this.size.h));
    svg.removeAttribute('style');
    stage.appendChild(svg);
    this.stage = stage;
    this.view = svg;
    const bar = this.contentEl.createDiv({ cls: 'orbit-diagrams-zoombar' });
    const button = (icon, label, run) => {
      const b = bar.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': label } });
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
    let drag = null;
    stage.addEventListener('pointerdown', (e) => { drag = { x: e.clientX - this.x, y: e.clientY - this.y }; stage.setPointerCapture(e.pointerId); stage.addClass('is-dragging'); });
    stage.addEventListener('pointermove', (e) => { if (drag) { this.x = e.clientX - drag.x; this.y = e.clientY - drag.y; this.apply(); } });
    const end = () => { drag = null; stage.removeClass('is-dragging'); };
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

class DiagramsPlugin extends Plugin {
  async onload() {
    this.settings = sanitizeSettings(await this.loadData());
    this.sources = new Map();       // svg id → { text, type, width }
    this.widths = new Map();        // render id → width the chart was asked to fill
    this.observed = new WeakSet();
    this.waiting = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) { this.waiting.unobserve(entry.target); this.queue(entry.target); }
    });
    this.api = { check: (pathOrText) => this.check(pathOrText) };
    this.unturnable = new Set();     // flowchart sources that are no narrower top-down
    this.queued = new Set();
    this.mermaid = await loadMermaid();
    this.patchRender();
    this.mermaid.registerExternalDiagrams([heatmapDefinition(this)]);
    this.applySettings({ redraw: false });

    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) for (const div of entry.target.querySelectorAll('.mermaid')) this.queue(div);
    });
    this.watch(document);
    this.registerEvent(this.app.workspace.on('window-open', (win) => this.watch(win.doc)));
    this.registerEvent(this.app.workspace.on('css-change', () => requestAnimationFrame(() => this.refreshTheme())));
    this.registerDomEvent(window, 'resize', () => this.queueAll());
    this.addCommand({ id: 'redraw', name: this.t().redraw, callback: () => this.redrawAll(true) });
    this.addSettingTab(new DiagramsSettingTab(this.app, this));
    // A post-processor registration makes Obsidian render every open note again, now with this
    // theme (and with heatmaps known). Drawings made before the plugin ran are removed first, so
    // that Obsidian draws them again instead of recycling them.
    this.app.workspace.onLayoutReady(() => {
      this.purge({ unknownOnly: true });
      this.registerMarkdownPostProcessor(() => {});
    });
  }

  onunload() {
    if (this.originalRender) this.mermaid.render = this.originalRender;
    this.mermaid.initialize(obsidianConfig());
    this.resizeObserver?.disconnect();
    this.waiting?.disconnect();
    for (const observer of this.mutationObservers || []) observer.disconnect();
    for (const cls of ['orbit-diagrams', 'orbit-diagrams-theme', 'orbit-diagrams-fit']) document.body.removeClass(cls);
    this.purge();
    this.app.workspace.trigger('post-processor-change');
  }

  t() {
    const lang = this.settings.language === 'auto' ? (moment.locale().startsWith('zh') ? 'zh' : 'en') : this.settings.language;
    return STRINGS[lang] || STRINGS.en;
  }

  async saveSettings() {
    await this.saveData(this.settings);
    this.applySettings({ redraw: true });
  }

  applySettings({ redraw }) {
    const s = this.settings;
    document.body.toggleClass('orbit-diagrams', true);
    document.body.toggleClass('orbit-diagrams-theme', s.theme);
    document.body.toggleClass('orbit-diagrams-fit', s.fit);
    this.palette = buildPalette(readTheme(document));
    this.signature = JSON.stringify(this.palette);
    this.mermaid.initialize(s.theme ? mermaidConfig(this.palette) : obsidianConfig());
    if (redraw) this.redrawAll(true);
  }

  // Wraps mermaid.render: width-driven charts get the width they will fill, and every source is
  // kept (by svg id) so the diagram can be drawn again after a theme or width change.
  patchRender() {
    const mermaid = this.mermaid;
    const original = mermaid.render;
    this.originalRender = original;
    const plugin = this;
    mermaid.render = async function (id, text, container) {
      let type = null;
      try { type = mermaid.detectType(text); } catch { /* the render reports the error */ }
      const raw = parseFloat(container?.style?.width) || container?.clientWidth || 0;
      const width = raw ? Math.max(200, raw - 2 * (FRAME_PAD + 1)) : 0;
      let source = text;
      if (plugin.settings.fit && width && WIDTH_DRIVEN.has(type)) {
        source = withSize(text, type, width);
        plugin.widths.set(id, width);
      }
      try {
        if (document.fonts?.status === 'loading') await document.fonts.ready;
        const result = await original.call(this, id, source, container);
        if (type === 'sankey' && plugin.settings.theme && plugin.palette && result?.svg) {
          const p = plugin.palette;
          const colors = [...p.series, mix(p.series[1], p.ink, 0.4), mix(p.bg, p.ink, 0.4)];
          result.svg = TABLEAU.reduce((svg, hex, i) => svg.split(hex).join(colors[i]), result.svg);
        }
        return result;
      } finally {
        plugin.widths.delete(id);
        plugin.remember(id, { text, type, width, signature: plugin.signature });
      }
    };
  }

  widthFor(id) {
    return this.widths.get(id);
  }

  remember(id, entry) {
    this.sources.set(id, entry);
    if (this.sources.size > SOURCE_LIMIT) this.sources.delete(this.sources.keys().next().value);
  }

  // Watches a document for new diagrams.
  watch(doc) {
    if (this.observed.has(doc)) return;
    this.observed.add(doc);
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.classList.contains('mermaid')) this.queue(node);
          else if (node.getElementsByClassName('mermaid').length) for (const div of node.getElementsByClassName('mermaid')) this.queue(div);
          else if (node.tagName === 'svg' && node.parentElement?.classList.contains('mermaid')) this.queue(node.parentElement);
        }
      }
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    (this.mutationObservers ||= []).push(observer);
    for (const div of doc.body.getElementsByClassName('mermaid')) this.queue(div);
  }

  queue(div) {
    if (div.parentElement === div.ownerDocument.body || div.classList.contains('orbit-diagrams-temp')) return;
    this.queued.add(div);
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      const list = [...this.queued];
      this.queued.clear();
      for (const el of list) if (el.isConnected) this.layout(el);
    });
  }

  queueAll() {
    for (const doc of this.documents()) for (const div of doc.body.getElementsByClassName('mermaid')) this.queue(div);
  }

  documents() {
    const docs = new Set([document]);
    this.app.workspace.iterateAllLeaves((leaf) => { const d = leaf.view?.containerEl?.ownerDocument; if (d) docs.add(d); });
    return [...docs];
  }

  // Crops, sizes and decorates one rendered diagram.
  layout(div) {
    const svg = div.querySelector(':scope > svg, :scope > .orbit-diagrams-scroller > svg');
    if (!svg) return;
    const known = this.sources.get(svg.id);
    // A drawing from before a theme change (Obsidian recycles drawings) is drawn again.
    if (known && known.signature !== this.signature && !div.__orbitRedrawing) { this.redraw(div, svg, known, keepTurn(known)); return; }
    if (!svg.__orbitIds) { svg.__orbitIds = true; isolateIds(svg, svg.id); }
    const space = this.spaceOf(div);
    if (space && !space.__orbitObserved) { space.__orbitObserved = true; this.resizeObserver.observe(space); }
    if (this.settings.fullView) this.addTools(div);
    if (!this.settings.fit) return;
    div.style.removeProperty('margin-inline');
    div.style.removeProperty('width');
    let inner = innerWidth(div);
    if (inner < 2 || !crop(svg)) { div.addClass('orbit-diagrams-pending'); this.waiting.observe(div); return; }
    div.removeClass('orbit-diagrams-pending');
    const info = this.sources.get(svg.id);
    const box = svg.__orbitBox;
    const s = this.settings;
    const type = info?.type;
    const floor = PICTURES.has(type) ? PICTURE_FLOOR : s.minFont / FONT_SIZE;
    const grow = NO_GROW.has(type) ? 1 : s.grow / 100;
    const win = div.ownerDocument.defaultView;
    const viewH = Math.min(div.closest('.markdown-preview-view, .cm-scroller')?.clientHeight || win.innerHeight, win.innerHeight);
    const maxH = viewH * s.maxHeight / 100;

    // Width: the line first; a wide diagram in Reading view may extend into the pane margins.
    let scale = Math.min(inner / box.w, grow);
    const extra = s.wide ? this.margins(div) : 0;
    if (scale < 1 && extra > 0) {
      const add = Math.min(extra, (box.w - inner) / 2);
      if (add > 4) {
        div.style.marginInline = `-${add}px`;
        div.style.width = `calc(100% + ${2 * add}px)`;
        inner += 2 * add;
        scale = Math.min(inner / box.w, grow);
      }
    }

    // A left-to-right flowchart that would scroll is drawn top-down, and back when it fits.
    if (s.reflow && info && type === 'flowchart-v2') {
      if (!info.original && inner / box.w < floor * SOFT_FLOOR && !this.unturnable.has(info.text)) {
        const down = turnDown(info.text);
        if (down) { this.redraw(div, svg, { ...info, text: down }, { original: info.text, wideWidth: box.w }); return; }
      } else if (info.original && (box.w >= info.wideWidth || inner / info.wideWidth >= floor)) {
        if (box.w >= info.wideWidth) this.unturnable.add(info.original);
        this.redraw(div, svg, { ...info, text: info.original });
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

    // Width-driven charts draw again when their space changes noticeably.
    if (info && WIDTH_DRIVEN.has(type) && info.width && Math.abs(inner - info.width) / info.width > REDRAW_SHIFT) {
      this.redraw(div, svg, info);
    }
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

  addTools(div) {
    if (div.querySelector(':scope > .orbit-diagrams-tools')) return;
    const t = this.t();
    const tools = div.createDiv({ cls: 'orbit-diagrams-tools' });
    const open = tools.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': t.fullView } });
    setIcon(open, 'maximize-2');
    open.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const current = div.querySelector(':scope > svg, :scope > .orbit-diagrams-scroller > svg');
      if (current) new FullView(this, current).open();
    });
  }

  // Draws one diagram again from its source, in place; extra facts go with the new drawing.
  async redraw(div, oldSvg, info, extra = {}) {
    if (div.__orbitRedrawing) return;
    div.__orbitRedrawing = true;
    const tmp = document.body.createDiv({ cls: 'mermaid orbit-diagrams-temp' });
    tmp.style.width = `${div.clientWidth || 640}px`;
    tmp.style.visibility = 'hidden';
    tmp.style.position = 'absolute';
    try {
      const id = 'm' + Math.random().toString(16).slice(2, 18);
      const { svg } = await this.mermaid.render(id, info.text, tmp);
      const entry = this.sources.get(id);
      if (entry) Object.assign(entry, extra);
      const parsed = new DOMParser().parseFromString(svg, 'text/html').body.firstElementChild;
      if (parsed && oldSvg.isConnected) {
        const fresh = div.ownerDocument.importNode(parsed, true);
        oldSvg.replaceWith(fresh);
        this.sources.delete(oldSvg.id);
        this.queue(div);
      }
    } catch (error) {
      console.warn('[Diagrams] redraw failed', error);
    } finally {
      tmp.remove();
      div.__orbitRedrawing = false;
    }
  }

  // Redraws every diagram whose source is known; others are rendered again by Obsidian.
  redrawAll(all) {
    let unknown = false;
    for (const doc of this.documents()) {
      for (const div of [...doc.body.getElementsByClassName('mermaid')]) {
        if (div.parentElement === doc.body || div.classList.contains('orbit-diagrams-temp')) continue;
        const svg = div.querySelector(':scope > svg, :scope > .orbit-diagrams-scroller > svg');
        const info = svg && this.sources.get(svg.id);
        if (info) this.redraw(div, svg, info, keepTurn(info));
        else if (all) unknown = true;
      }
    }
    if (unknown) { this.purge(); this.app.workspace.trigger('post-processor-change'); }
  }

  // Renders every ```mermaid block of a note (path) or one source (text) the way notes do, and
  // returns one result per block. Agents call it through the Obsidian CLI; the last result also
  // stays in window.orbitDiagramsCheck, because `obsidian eval` does not wait for promises.
  async check(pathOrText) {
    let text = pathOrText;
    const file = this.app.vault.getAbstractFileByPath(pathOrText);
    if (file && 'extension' in file) text = await this.app.vault.cachedRead(file);
    const blocks = [];
    if (file) {
      const lines = text.split('\n');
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
      const tmp = document.body.createDiv({ cls: 'mermaid orbit-diagrams-temp' });
      tmp.style.cssText = 'width: 700px; visibility: hidden; position: absolute;';
      try {
        const type = this.mermaid.detectType(source);
        await this.mermaid.render('mcheck' + Math.random().toString(16).slice(2, 12), source, tmp);
        results.push({ line: block.line, ok: true, type });
      } catch (error) {
        results.push({ line: block.line, ok: false, error: String(error?.message || error).split('\n').slice(0, 3).join(' ') });
      } finally {
        tmp.remove();
      }
    }
    const report = { path: file ? file.path : null, blocks: results.length, failed: results.filter(r => !r.ok).length, results };
    window.orbitDiagramsCheck = report;
    return report;
  }

  refreshTheme() {
    const palette = buildPalette(readTheme(document));
    const signature = JSON.stringify(palette);
    if (signature === this.signature) return;
    this.applySettings({ redraw: true });
  }

  // Detaches rendered diagrams so that Obsidian draws them again instead of recycling them.
  purge({ unknownOnly = false } = {}) {
    for (const doc of this.documents()) {
      for (const div of [...doc.body.querySelectorAll('.markdown-preview-view .mermaid, .cm-embed-block .mermaid')]) {
        const svg = div.querySelector('svg');
        if (unknownOnly && svg && this.sources.has(svg.id)) continue;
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
    containerEl.empty();
    const save = async () => { await plugin.saveSettings(); this.display(); };
    const toggle = (key, name, desc) => new Setting(containerEl).setName(name).setDesc(desc)
      .addToggle(c => c.setValue(s[key]).onChange(async (v) => { s[key] = v; await save(); }));
    const slider = (key, name, desc, step) => new Setting(containerEl).setName(name).setDesc(desc(DEFAULTS[key]))
      .addSlider(c => c.setLimits(LIMITS[key][0], LIMITS[key][1], step).setValue(s[key]).setDynamicTooltip()
        .onChange(async (v) => { s[key] = v; await plugin.saveSettings(); }));

    new Setting(containerEl).setName(t.look).setHeading();
    toggle('theme', t.theme, t.themeDesc);
    toggle('fullView', t.fullViewName, t.fullViewDesc);
    new Setting(containerEl).setName(t.size).setHeading();
    toggle('fit', t.fitName, t.fitDesc);
    toggle('wide', t.wide, t.wideDesc);
    toggle('reflow', t.reflow, t.reflowDesc);
    slider('grow', t.grow, t.growDesc, 5);
    slider('maxHeight', t.maxHeight, t.maxHeightDesc, 5);
    slider('minFont', t.minFont, t.minFontDesc, 1);
    new Setting(containerEl).setName(t.other).setHeading();
    new Setting(containerEl).setName(t.language).setDesc(t.languageDesc)
      .addDropdown(d => d.addOptions({ auto: t.languageAuto, en: 'English', zh: '简体中文' }).setValue(s.language)
        .onChange(async (v) => { s.language = v; await save(); }));
    new Setting(containerEl).setName(t.reset).setDesc(t.resetDesc)
      .addButton(b => b.setButtonText(t.resetButton).onClick(async () => { plugin.settings = { ...DEFAULTS }; await save(); }));
  }
}

module.exports = DiagramsPlugin;
module.exports.default = DiagramsPlugin;
