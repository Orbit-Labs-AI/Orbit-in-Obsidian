'use strict';

const { parseColor, toHex, flatten, mix } = require('./color');

const SEQ = {
  light: ['#e8f1fd', '#9ec5f4', '#5598e7', '#256abf', '#0d366b'],
  dark: ['#1d2a3d', '#1c5cab', '#2a78d6', '#6da7ec', '#cde2fb'],
};

const DIV = {
  light: ['#1c5cab', '#86b6ef', '#f0efec', '#f0a29f', '#b8332f'],
  dark: ['#6da7ec', '#235089', '#383835', '#8c3634', '#ef8a87'],
};

const RISK = [
  ['#0ca30c', 0.35, 0.28],
  ['#fab219', 0.45, 0.5],
  ['#ec835a', 0.55, 0.62],
  ['#d03b3b', 0.7, 0.72],
];

function readTheme(doc) {
  const probe = doc.createElement('div');
  probe.className = 'markdown-rendered orbit-diagrams-probe';
  doc.body.appendChild(probe);
  const style = doc.defaultView?.getComputedStyle(probe) || {};
  const dark = doc.body.classList.contains('theme-dark');
  const col = (varName, fallback) => {
    probe.style.color = fallback;
    probe.style.color = `var(${varName},${fallback})`;
    return parseColor(style.color || fallback);
  };
  probe.style.fontFamily = 'var(--font-text)';
  const seen = new Set();
  const fonts = [];
  for (const raw of (style.fontFamily || '').match(/"[^"]*"|'[^']*'|[^,]+/g) || []) {
    const face = raw.trim();
    const key = face.replace(/^["']|["']$/g, '').toLowerCase();
    if (key && key !== '??' && !seen.has(key)) {
      seen.add(key);
      fonts.push(face);
    }
  }
  const theme = {
    dark,
    bg: col('--background-primary', dark ? '#1e1e1e' : '#fff'),
    text: col('--text-normal', dark ? '#dadada' : '#222'),
    muted: col('--text-muted', dark ? '#b3b3b3' : '#5c5c5c'),
    faint: col('--text-faint', dark ? '#666' : '#ababab'),
    accent: col('--color-accent', 'var(--interactive-accent,#7852ee)'),
    font: fonts.join(', ') || 'sans-serif',
  };
  probe.remove();
  return theme;
}

function buildPalette(theme) {
  const dark = theme.dark;
  const mode = dark ? 'dark' : 'light';
  const bg = toHex(theme.bg);
  const ink = flatten(theme.text, bg);
  const accent = flatten(theme.accent, bg);
  const shade = (darkAmt, lightAmt) => mix(bg, ink, dark ? darkAmt : lightAmt);
  return {
    dark,
    bg,
    ink,
    ink2: flatten(theme.muted, bg),
    ink3: flatten(theme.faint, bg),
    font: theme.font,
    node: shade(0.075, 0.035),
    nodeBorder: shade(0.3, 0.24),
    cluster: shade(0.035, 0.022),
    clusterBorder: shade(0.17, 0.13),
    line: shade(0.55, 0.5),
    accentFill: mix(bg, accent, dark ? 0.24 : 0.12),
    accentBorder: mix(bg, accent, dark ? 0.7 : 0.62),
    sequential: SEQ[mode],
    diverging: DIV[mode],
    risk: RISK.map(([color, darkAmt, lightAmt]) => mix(bg, color, dark ? darkAmt : lightAmt)),
  };
}

module.exports = { readTheme, buildPalette };
