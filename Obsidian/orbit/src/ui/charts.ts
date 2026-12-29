import type { Language, Words } from "./words.ts";

export type ChartTone = "ink" | "here" | "ai" | "warn" | "good" | "crit" | "soft";
export type ValueFormat = "number" | "percent" | "hours" | ((value: number, language: Language, opts?: { readonly compact?: boolean; readonly digits?: number }) => string);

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

export function formatValue(value: number | null | undefined, language: Language, { compact = false, digits = 1, format = "number" }: { compact?: boolean; digits?: number; format?: ValueFormat } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (typeof format === "function") return format(value, language, { compact, digits });
  if (format === "percent") return `${formatValue(value * 100, language, { compact: false, digits })}%`;
  if (format === "hours") return `${formatValue(value, language, { compact: false, digits })}${language === "zh" ? " 小时" : " h"}`;
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const useCompact = compact && abs >= 10_000;
  const frac = useCompact ? digits : Number.isInteger(value) ? 0 : digits;
  let text = getFormat(language, useCompact, frac).format(abs);
  if (useCompact && language === "zh") text = text.replace(/(\d)(?=[^\d\s.,])/u, "$1 ");
  return value < 0 && /[1-9]/.test(text) ? `${MINUS}${text}` : text;
}

export type Scale = { readonly min: number; readonly max: number; readonly step: number; readonly ticks: readonly number[] };

export function niceScale(rawMin: number, rawMax: number, { count = 4, fromZero = true }: { count?: number; fromZero?: boolean } = {}): Scale {
  let lo = Number.isFinite(rawMin) ? rawMin : 0;
  let hi = Number.isFinite(rawMax) ? rawMax : 0;
  if (fromZero) {
    if (lo > 0) lo = 0;
    if (hi < 0) hi = 0;
  }
  if (lo === hi) {
    if (hi === 0) return { min: 0, max: 1, step: 1, ticks: [0, 1] };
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
  return { min, max, step, ticks };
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

export type HeatScale = { readonly stops: readonly [number, number, number, number]; readonly level: (value: number) => 0 | 1 | 2 | 3 | 4 };

export function heatScale(values: readonly number[]): HeatScale {
  const pos = values.filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (!pos.length) return { stops: [1, 2, 3, 4], level: () => 0 };
  const max = pos.at(-1)!;
  const pick = (p: number) => pos[Math.min(pos.length - 1, Math.floor(p * (pos.length - 1)))]!;
  let s1 = Math.max(1, Math.round(pick(0.25)));
  let s2 = Math.max(s1, Math.round(pick(0.5)));
  let s3 = Math.max(s2, Math.round(pick(0.75)));
  const s4 = Math.max(s3, Math.ceil(max));
  if (s1 === s4 && max >= 4) {
    s1 = Math.ceil(max * 0.25);
    s2 = Math.ceil(max * 0.5);
    s3 = Math.ceil(max * 0.75);
  }
  const stops: readonly [number, number, number, number] = [s1, s2, s3, s4];
  return {
    stops,
    level(value: number) {
      if (!Number.isFinite(value) || value <= 0) return 0;
      if (value <= s1) return 1;
      if (value <= s2) return 2;
      if (value <= s3) return 3;
      return 4;
    },
  };
}

export type CalendarInstead = { readonly value: number; readonly unit: Words };
export type CalendarCell = { readonly date: string; readonly value: number | null; readonly instead?: CalendarInstead; readonly week: number; readonly day: number; readonly month: number };

export function buildCalendar(days: readonly { readonly date: string; readonly value: number | null; readonly instead?: CalendarInstead }[]): { readonly weeks: number; readonly cells: readonly CalendarCell[]; readonly monthStarts: readonly { readonly week: number; readonly month: number }[] } {
  const parsed = days
    .map(item => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(item.date);
      if (!m) return null;
      const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
      if (Number.isNaN(dt.getTime())) return null;
      const value = item.value === null ? null : Number.isFinite(item.value) ? item.value : null;
      return { date: item.date, value, instead: item.instead, time: dt.getTime(), dow: (dt.getUTCDay() + 6) % 7, month: dt.getUTCMonth() };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.time - b.time);
  if (!parsed.length) return { weeks: 0, cells: [], monthStarts: [] };
  const byDate = new Map(parsed.map(p => [p.date, p]));
  const first = parsed[0]!, last = parsed.at(-1)!;
  const startMs = first.time - first.dow * 86_400_000;
  const endMs = last.time + (6 - last.dow) * 86_400_000;
  const totalDays = Math.round((endMs - startMs) / 86_400_000) + 1;
  const weeks = Math.max(1, Math.ceil(totalDays / 7));
  const cells: CalendarCell[] = [];
  const monthStarts: { week: number; month: number }[] = [];
  let prevMonth = -1;
  for (let i = 0; i < weeks * 7; i += 1) {
    const dt = new Date(startMs + i * 86_400_000);
    const iso = dt.toISOString().slice(0, 10);
    const week = Math.floor(i / 7);
    const day = i % 7;
    const month = dt.getUTCMonth();
    if (day === 0 && month !== prevMonth) {
      monthStarts.push({ week, month });
      prevMonth = month;
    }
    const found = byDate.get(iso);
    cells.push({ date: iso, value: found ? found.value : 0, ...(found?.instead ? { instead: found.instead } : {}), week, day, month });
  }
  return { weeks, cells, monthStarts };
}

const URL_REF = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g;
let svgCopySerial = 0;

function rewriteStyleId(css: string, from: string, to: string): string {
  if (!css || !from || from === to) return css;
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return css.replace(new RegExp(`#${escaped}(?![\\w-])`, "g"), `#${to}`);
}

/** Isolates DOM id, url(#...), href, aria-labelledby, and <style> references across duplicate SVG copies. */
export function isolateSvgText(svg: string, tag = `orbit-svg-c${++svgCopySerial}`): string {
  const map = new Map<string, string>();
  const out = svg.replace(/(<[^>]*?\s)id=(["'])([^"']+)\2/g, (_match, pre: string, q: string, id: string) => {
    const next = id.startsWith(`${tag}-`) ? id : `${tag}-${id}`;
    map.set(id, next);
    return `${pre}id=${q}${next}${q}`;
  });
  if (!map.size) return svg;
  return out
    .replace(URL_REF, (m, id: string) => (map.has(id) ? `url(#${map.get(id)})` : m))
    .replace(/(\b(?:xlink:)?href=["'])#([^"']+)(["'])/g, (m, a: string, id: string, b: string) => (map.has(id) ? `${a}#${map.get(id)}${b}` : m))
    .replace(/(\baria-(?:labelledby|describedby)=["'])([^"']+)(["'])/g, (_m, a: string, v: string, b: string) => `${a}${v.split(/\s+/).map(id => map.get(id) ?? id).join(" ")}${b}`)
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_m, a: string, css: string, b: string) => {
      let nextCss = css;
      for (const [from, to] of map) nextCss = rewriteStyleId(nextCss, from, to);
      return `${a}${nextCss}${b}`;
    });
}

export function toCsv(rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  const escape = (cell: string | number | null | undefined) => {
    const text = cell === null || cell === undefined ? "" : String(cell);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return rows.map(row => row.map(escape).join(",")).join("\n");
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
