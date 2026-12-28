import type { Language, Words } from "./words.ts";

export type ChartTone = "ink" | "here" | "ai" | "warn" | "good" | "crit" | "soft";

export const SERIES_TONES: readonly ChartTone[] = ["ink", "here", "ai", "warn"];
export const SERIES_DASHES: readonly string[] = ["", "6 3", "2 3", "8 3 2 3"];
export const SERIES_SHAPES: readonly ("circle" | "square" | "diamond" | "triangle")[] = ["circle", "square", "diamond", "triangle"];

export const toneVar = (tone: ChartTone): string => `var(--orbit-${tone})`;

export const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

export const round1 = (value: number): number => Math.round(value * 10) / 10;

const MINUS = "−";
const numberFormats = new Map<string, Intl.NumberFormat>();

function getFormat(language: Language, compact: boolean, digits: number): Intl.NumberFormat {
  const locale = language === "zh" ? "zh-CN" : "en-US";
  const key = `${locale}|${compact ? 1 : 0}|${digits}`;
  let fmt = numberFormats.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, compact ? { notation: "compact", maximumFractionDigits: digits } : { maximumFractionDigits: digits });
    numberFormats.set(key, fmt);
  }
  return fmt;
}

export function formatValue(value: number | null | undefined, language: Language, { compact = false, digits = 1 }: { compact?: boolean; digits?: number } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const useCompact = compact && abs >= 10_000;
  const frac = useCompact ? digits : Number.isInteger(value) ? 0 : digits;
  let text = getFormat(language, useCompact, frac).format(abs);
  if (useCompact && language === "zh") text = text.replace(/(\d)(?=[^\d\s.,])/u, "$1 ");
  return value < 0 && /[1-9]/.test(text) ? `${MINUS}${text}` : text;
}

export type Scale = { readonly min: number; readonly max: number; readonly ticks: readonly number[] };

export function niceScale(rawMin: number, rawMax: number, { count = 4, fromZero = true }: { count?: number; fromZero?: boolean } = {}): Scale {
  let lo = Number.isFinite(rawMin) ? rawMin : 0;
  let hi = Number.isFinite(rawMax) ? rawMax : 0;
  if (fromZero) {
    if (lo > 0) lo = 0;
    if (hi < 0) hi = 0;
  }
  if (lo === hi) {
    if (hi === 0) return { min: 0, max: 1, ticks: [0, 1] };
    if (hi > 0) { lo = fromZero ? 0 : hi * 0.8; hi = hi * 1.2; }
    else { hi = fromZero ? 0 : hi * 0.8; lo = lo * 1.2; }
  }
  const span = hi - lo;
  const rough = span / Math.max(1, count - 1);
  const power = 10 ** Math.floor(Math.log10(rough));
  const scaled = rough / power;
  const step = (scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 : scaled <= 5 ? 5 : 10) * power;
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = min; v <= max + step * 0.001 && ticks.length < 12; v += step) {
    const clean = Math.abs(v) < step * 1e-6 ? 0 : Math.round(v * 1e6) / 1e6;
    ticks.push(clean);
  }
  return { min, max, ticks };
}

export function xTickIndices(count: number, plotWidth: number, minGapPx = 96): readonly number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];
  const last = count - 1;
  const maxIntervals = Math.max(1, Math.floor(plotWidth / Math.max(40, minGapPx)));
  if (last <= maxIntervals) return Array.from({ length: count }, (_, i) => i);
  const step = Math.ceil(last / maxIntervals);
  const out: number[] = [0];
  const pxPerStep = plotWidth / last;
  for (let i = step; i < last; i += step) {
    if ((last - i) * pxPerStep >= minGapPx * 0.9) out.push(i);
  }
  out.push(last);
  return out;
}

export type LabelPlacement = { readonly id: string; readonly targetY: number; readonly y: number };

export function stackLabels(items: readonly { readonly id: string; readonly y: number }[], minY: number, maxY: number, minGap: number): readonly LabelPlacement[] {
  if (!items.length) return [];
  const sorted = items.map(item => ({ id: item.id, targetY: item.y, y: clamp(item.y, minY, maxY) })).sort((a, b) => a.targetY - b.targetY);
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1]!, cur = sorted[i]!;
    if (cur.y - prev.y < minGap) cur.y = prev.y + minGap;
  }
  const last = sorted.at(-1)!;
  if (last.y > maxY) {
    last.y = maxY;
    for (let i = sorted.length - 2; i >= 0; i -= 1) {
      const next = sorted[i + 1]!, cur = sorted[i]!;
      if (next.y - cur.y < minGap) cur.y = Math.max(minY, next.y - minGap);
    }
  }
  return sorted;
}

export function markerPath(shape: "circle" | "square" | "diamond" | "triangle", cx: number, cy: number, r: number): string {
  const x = round1(cx), y = round1(cy);
  if (shape === "square") return `M${round1(x - r)} ${round1(y - r)}h${round1(r * 2)}v${round1(r * 2)}h${round1(-r * 2)}Z`;
  if (shape === "diamond") return `M${x} ${round1(y - r * 1.25)}L${round1(x + r * 1.25)} ${y}L${x} ${round1(y + r * 1.25)}L${round1(x - r * 1.25)} ${y}Z`;
  if (shape === "triangle") return `M${x} ${round1(y - r * 1.25)}L${round1(x + r * 1.2)} ${round1(y + r)}H${round1(x - r * 1.2)}Z`;
  return `M${round1(x - r)} ${y}a${r} ${r} 0 1 0 ${round1(r * 2)} 0a${r} ${r} 0 1 0 ${round1(-r * 2)} 0`;
}

export function limitSeries<T extends { readonly id: string; readonly name: Words; readonly values: readonly (number | null)[]; readonly tone?: ChartTone }>(
  series: readonly T[],
  max = 4,
): readonly { readonly id: string; readonly name: Words; readonly values: readonly (number | null)[]; readonly tone: ChartTone; readonly dash: string; readonly shape: "circle" | "square" | "diamond" | "triangle" }[] {
  const grouped = series.length <= max ? series : [
    ...series.slice(0, max - 1),
    {
      id: "__other__",
      name: ["其他", "Other"] as Words,
      tone: "soft" as ChartTone,
      values: Array.from({ length: Math.max(0, ...series.map(s => s.values.length)) }, (_, i) => {
        let sum = 0, any = false;
        for (const s of series.slice(max - 1)) {
          const v = s.values[i];
          if (v !== null && v !== undefined && Number.isFinite(v)) { sum += v; any = true; }
        }
        return any ? sum : null;
      }),
    },
  ];
  return grouped.map((item, idx) => ({
    id: item.id,
    name: item.name,
    values: item.values,
    tone: item.tone ?? SERIES_TONES[idx % SERIES_TONES.length]!,
    dash: grouped.length > 1 ? SERIES_DASHES[idx % SERIES_DASHES.length]! : "",
    shape: SERIES_SHAPES[idx % SERIES_SHAPES.length]!,
  }));
}
