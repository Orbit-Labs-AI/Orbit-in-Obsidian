'use strict';

const { parseColor, toHex, flatten, mix } = require('./color');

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
  const style = doc.defaultView?.getComputedStyle(probe) || {};
  const color = (variable, fallback) => {
    probe.style.color = fallback;
    probe.style.color = `var(${variable}, ${fallback})`;
    return parseColor(style.color || fallback);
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

module.exports = { SERIES, STATUS, SEQUENTIAL, DIVERGING, readTheme, cleanFont, buildPalette };
