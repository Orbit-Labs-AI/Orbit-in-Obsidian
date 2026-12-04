'use strict';

let ctx = null;

const hexByte = (value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0');
const toHex = ({ r, g, b }) => `#${hexByte(r)}${hexByte(g)}${hexByte(b)}`;
const linear = (value) => {
  const s = value / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

function hexRgb(hex) {
  const full = hex.length === 3 ? hex.replace(/./g, '$&$&') : hex;
  const num = parseInt(full, 16);
  return { r: num >> 16, g: (num >> 8) & 255, b: num & 255, a: 1 };
}

function parseColor(css) {
  if (!ctx && typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    if (canvas?.getContext) {
      canvas.width = 1;
      canvas.height = 1;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
  }
  if (ctx) {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return { r, g, b, a: a / 255 };
  }
  const str = String(css || '').trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(str);
  if (hex) return hexRgb(hex[1]);
  const rgb = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/i.exec(str);
  if (!rgb) return { r: 0, g: 0, b: 0, a: 1 };
  return {
    r: Number(rgb[1]),
    g: Number(rgb[2]),
    b: Number(rgb[3]),
    a: rgb[4] === undefined ? 1 : Number(rgb[4]),
  };
}

function rgbOf(color) {
  if (typeof color !== 'string') return color;
  return /^#[0-9a-f]{6}$/i.test(color) ? hexRgb(color.slice(1)) : parseColor(color);
}

function mix(a, b, t) {
  const x = rgbOf(a);
  const y = rgbOf(b);
  return toHex({
    r: x.r + (y.r - x.r) * t,
    g: x.g + (y.g - x.g) * t,
    b: x.b + (y.b - x.b) * t,
  });
}

function flatten(color, bg) {
  const rgb = rgbOf(color);
  return mix(bg, rgb, rgb.a ?? 1);
}

function luminance(color) {
  const { r, g, b } = rgbOf(color);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function inkOn(fill, dark, light) {
  const f = luminance(fill);
  const d = luminance(dark);
  const l = luminance(light);
  const darkRatio = (Math.max(f, d) + 0.05) / (Math.min(f, d) + 0.05);
  const lightRatio = (Math.max(f, l) + 0.05) / (Math.min(f, l) + 0.05);
  return darkRatio >= lightRatio ? dark : light;
}

function ramp(stops, t) {
  const clamped = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  return mix(stops[idx], stops[idx + 1], scaled - idx);
}

module.exports = { parseColor, toHex, flatten, mix, inkOn, ramp };
