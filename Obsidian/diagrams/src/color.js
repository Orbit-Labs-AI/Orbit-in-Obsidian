'use strict';

let probeContext = null;

function parseCssFallback(css) {
  const s = String(css || '').trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const raw = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1];
    const n = parseInt(raw, 16);
    return { r: n >> 16, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(s);
  if (rgb) {
    return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: rgb[4] === undefined ? 1 : Number(rgb[4]) };
  }
  return { r: 0, g: 0, b: 0, a: 1 };
}

// Any CSS colour → { r, g, b, a } (0–255, alpha 0–1), through a 1×1 canvas so every syntax the
// browser knows (color-mix, oklch, color(srgb …)) is resolved.
function parseColor(css) {
  if (!probeContext && typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    if (canvas && typeof canvas.getContext === 'function') {
      canvas.width = canvas.height = 1;
      probeContext = canvas.getContext('2d', { willReadFrequently: true });
    }
  }
  const ctx = probeContext;
  if (!ctx) return parseCssFallback(css);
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

module.exports = {
  parseColor,
  toHex,
  rgbOf,
  flatten,
  linear,
  gamma,
  toOklab,
  fromOklab,
  mix,
  luminance,
  contrast,
  inkOn,
  ramp,
};
