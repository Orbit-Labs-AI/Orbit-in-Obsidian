/** Colors as plain sRGB, each part from 0 to 1. */
export interface Color { readonly rgb: readonly [number, number, number]; readonly a: number }
type Three = readonly [number, number, number];

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const toLinear = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const toGamma = (c: number) => c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
const each = (rgb: Three, change: (c: number, at: number) => number): Three => [change(rgb[0], 0), change(rgb[1], 1), change(rgb[2], 2)];

export function parse(value: string): Color {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return { rgb: each([0, 2, 4], at => parseInt(hex[1]!.slice(at, at + 2), 16) / 255), a: 1 };
  const parts = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)$/i.exec(value);
  if (parts) return { rgb: each([1, 2, 3], at => Number(parts[at]) / 255), a: parts[4] === undefined ? 1 : Number(parts[4]) };
  const srgb = /^color\(srgb ([-\d.e]+) ([-\d.e]+) ([-\d.e]+)(?: \/ ([\d.e-]+))?\)$/.exec(value);
  if (srgb) return { rgb: each([1, 2, 3], at => clamp(Number(srgb[at]))), a: srgb[4] === undefined ? 1 : Number(srgb[4]) };
  throw new Error("not a color: " + value);
}

export function write({ rgb, a }: Color): string {
  const bytes = rgb.map(c => Math.round(clamp(c) * 255));
  return a === 1 ? "#" + bytes.map(b => b.toString(16).padStart(2, "0")).join("") : `rgba(${bytes.join(", ")}, ${Number(a.toFixed(3))})`;
}

export const over = (top: Color, ground: Color): Color => ({ rgb: each(top.rgb, (c, at) => c * top.a + ground.rgb[at]! * (1 - top.a)), a: 1 });
export const mix = (one: Color, two: Color, share: number): Color => ({ rgb: each(one.rgb, (c, at) => c * (1 - share) + two.rgb[at]! * share), a: 1 });

function luminance({ rgb }: Color): number {
  const [r, g, b] = each(rgb, toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast of WCAG 2, of a color as it is seen on its ground. */
export function contrast(top: Color, ground: Color): number {
  const seen = luminance(over(top, ground)), below = luminance(ground);
  return (Math.max(seen, below) + 0.05) / (Math.min(seen, below) + 0.05);
}

function toOklab({ rgb }: Color): Three {
  const [r, g, b] = each(rgb, toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, A, B]: Three): Three {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** The same hue, darker or lighter by the smallest step that reaches this contrast on the ground. Its strength gives way only where the screen can't show it. */
export function reach(color: Color, least: number, ground: Color): Color {
  if (contrast(color, ground) >= least) return color;
  for (let a = color.a + 0.01; color.a < 1 && a <= 1; a += 0.01) if (contrast({ ...color, a }, ground) >= least) return { ...color, a };
  const [L, A, B] = toOklab(color), down = luminance(ground) > 0.18;
  const at = (l: number): Color => {
    for (let strength = 1; ; strength -= 0.01) {
      const linear = fromOklab([l, A * strength, B * strength]);
      if (linear.every(c => c > -0.0005 && c < 1.0005) || strength <= 0) return parse(write({ rgb: each(linear, c => toGamma(clamp(c))), a: 1 }));
    }
  };
  for (let step = 1; step < 1000; step++) {
    const next = at(L + (down ? -step : step) / 1000);
    if (contrast(next, ground) >= least) return next;
  }
  throw new Error("no step of this hue reaches " + least);
}

export function hsl({ rgb: [r, g, b] }: Color): { readonly h: number; readonly s: number; readonly l: number } {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const turn = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: turn * 60, s: d / (1 - Math.abs(2 * l - 1)), l };
}

/** Machado, Oliveira and Fernandes 2009, full strength, on linear light. */
const cones: Readonly<Record<"green" | "red", readonly [Three, Three, Three]>> = {
  green: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  red: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
};
/** How a color looks to somebody without the cones for green or for red. */
export const without = (cone: keyof typeof cones, { rgb }: Color): Color => {
  const [r, g, b] = each(rgb, toLinear);
  return { rgb: each([0, 1, 2], at => { const [x, y, z] = cones[cone][at as 0 | 1 | 2]; return toGamma(clamp(x * r + y * g + z * b)); }), a: 1 };
};
/** 100 is the way from black to white. */
export const distance = (one: Color, two: Color): number => {
  const x = toOklab(one), y = toOklab(two);
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};
