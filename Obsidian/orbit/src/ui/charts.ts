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
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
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

export function stepDigits(step: number, format: ValueFormat = "number"): number {
  const raw = format === "percent" ? Math.abs(step) * 100 : Math.abs(step);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  const rounded = Number(raw.toPrecision(6));
  if (Number.isInteger(rounded)) return 0;
  const text = rounded.toFixed(6).replace(/0+$/, "");
  const dot = text.indexOf(".");
  return dot < 0 ? 0 : Math.min(4, text.length - dot - 1);
}

function naturalDigits(value: number): number {
  const abs = Math.abs(value);
  if (Number.isInteger(abs)) return 0;
  if (abs < 0.01) return 4;
  if (abs < 1) return 3;
  return 2;
}

export function formatValue(
  value: number | null | undefined,
  language: Language,
  { compact = false, digits, format = "number" }: { compact?: boolean; digits?: number; format?: ValueFormat } = {},
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (typeof format === "function") return format(value, language, { compact, ...(digits !== undefined ? { digits } : {}) });
  if (format === "percent") {
    const pct = Math.round(value * 100 * 1e6) / 1e6;
    return `${formatValue(pct, language, { compact: false, digits: digits ?? naturalDigits(pct) })}%`;
  }
  if (format === "hours") {
    const h = Math.round(value * 1e6) / 1e6;
    return `${formatValue(h, language, { compact, digits: digits ?? naturalDigits(h) })}${language === "zh" ? " 小时" : " h"}`;
  }
  const clean = Math.round(value * 1e9) / 1e9;
  const abs = Math.abs(clean);
  const useCompact = compact && abs >= 10_000;
  const frac = useCompact ? (digits ?? 1) : (digits ?? naturalDigits(clean));
  let text = getFormat(language, useCompact, frac).format(abs);
  if (useCompact && language === "zh") text = text.replace(/(\d)(?=[^\d\s.,])/u, "$1 ");
  return clean < 0 && /[1-9]/.test(text) ? `${MINUS}${text}` : text;
}

export function formatTicks(
  ticks: readonly number[],
  step: number,
  language: Language,
  { compact = true, format = "number" }: { compact?: boolean; format?: ValueFormat } = {},
): readonly string[] {
  const digits = stepDigits(step, format);
  if (!compact || typeof format === "function" || format === "percent") {
    return ticks.map(tick => formatValue(tick, language, { compact: false, digits, format }));
  }
  const compactOut = ticks.map(tick => formatValue(tick, language, { compact: true, digits: Math.max(1, digits), format }));
  if (new Set(compactOut).size === ticks.length) return compactOut;
  const finer = ticks.map(tick => formatValue(tick, language, { compact: true, digits: Math.max(2, digits), format }));
  if (new Set(finer).size === ticks.length) return finer;
  return ticks.map(tick => formatValue(tick, language, { compact: false, digits, format }));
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
  const step = Number(((scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 : scaled <= 5 ? 5 : 10) * power).toPrecision(10));
  const min = Math.floor(lo / step + 1e-9) * step;
  const max = Math.ceil(hi / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = min; v <= max + step * 0.001 && ticks.length < 12; v += step) {
    const clean = Math.abs(v) < step * 1e-6 ? 0 : Math.round(v * 1e9) / 1e9;
    ticks.push(clean);
  }
  return { min: ticks[0] ?? min, max: ticks.at(-1) ?? max, step, ticks };
}

export type TextMeasure = (text: string, px?: number, weight?: number) => number;
export type ChartFont = { readonly px: number; readonly family: string };

export function estimateTextWidth(text: string, px = 13, weight = 400): number {
  let units = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x2e80 && cp <= 0x9fff || cp >= 0xf900 && cp <= 0xfaff || cp >= 0xff00 && cp <= 0xffef) units += 1.02;
    else if (cp >= 0x41 && cp <= 0x5a) units += 0.68;
    else if (ch === " ") units += 0.3;
    else units += 0.58;
  }
  return units * px * (weight >= 600 ? 1.05 : 1);
}

const canvasContexts = new WeakMap<Document, { ctx: CanvasRenderingContext2D | null; cache: Map<string, number>; font: string }>();

export function readChartFont(el: Element | null): ChartFont {
  const win = el?.ownerDocument?.defaultView;
  if (!el || !win) return { px: 13, family: "sans-serif" };
  const cs = win.getComputedStyle(el);
  const bodySize = parseFloat(cs.fontSize);
  const base = Number.isFinite(bodySize) && bodySize > 0 ? bodySize : 16;
  const px = Math.round(base * 0.8125 * 100) / 100;
  return { px: Math.max(13, px), family: cs.fontFamily || "sans-serif" };
}

function autospaceTransitions(text: string): number {
  let count = 0, prev = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const kind = (cp >= 0x2e80 && cp <= 0x9fff) || (cp >= 0xf900 && cp <= 0xfaff) ? 1 : /[A-Za-z0-9]/.test(ch) ? 2 : 0;
    if (prev && kind && prev !== kind) count += 1;
    prev = kind;
  }
  return count;
}

export function createTextMeasurer(el: Element | null, font: ChartFont): TextMeasure {
  const doc = el?.ownerDocument;
  if (!doc) return (text, px = font.px, weight = 400) => estimateTextWidth(text, px, weight);
  let entry = canvasContexts.get(doc);
  if (!entry) {
    let ctx: CanvasRenderingContext2D | null = null;
    try { ctx = doc.createElement("canvas").getContext?.("2d") ?? null; } catch { ctx = null; }
    entry = { ctx, cache: new Map(), font: "" };
    canvasContexts.set(doc, entry);
  }
  const fam = font.family || "sans-serif";
  return (text: string, px = font.px, weight = 400): number => {
    if (!text) return 0;
    if (!entry.ctx) return estimateTextWidth(text, px, weight);
    const key = `${weight}\0${fam}\0${text}`;
    let scaled = entry.cache.get(key);
    if (scaled === undefined) {
      const f = `${weight} 100px ${fam}`;
      if (entry.font !== f) { entry.ctx.font = f; entry.font = f; }
      scaled = entry.ctx.measureText(text).width;
      if (entry.cache.size >= 4000) entry.cache.clear();
      entry.cache.set(key, scaled);
    }
    return ((scaled * px) / 100) * 1.12 + autospaceTransitions(text) * px * 0.2 + 2;
  };
}

export function truncateText(measure: TextMeasure, text: string, maxWidth: number, px?: number, weight?: number): string {
  if (!text || measure(text, px, weight) <= maxWidth) return text;
  const ell = "…";
  if (measure(ell, px, weight) >= maxWidth) return ell;
  const chars = [...text];
  let lo = 0, hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(`${chars.slice(0, mid).join("")}${ell}`, px, weight) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return `${chars.slice(0, lo).join("").trimEnd()}${ell}`;
}

export function wrapText(measure: TextMeasure, text: string, maxWidth: number, maxLines = 2, px?: number, weight?: number): readonly string[] {
  const clean = text.trim();
  if (!clean) return [""];
  if (maxLines <= 1 || measure(clean, px, weight) <= maxWidth) return [truncateText(measure, clean, maxWidth, px, weight)];
  const tokens = clean.match(/\S+\s*/g) ?? [clean];
  const lines: string[] = [];
  let cur = "";
  const pushRest = (rest: string) => {
    lines.push(truncateText(measure, rest.trim(), maxWidth, px, weight));
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (lines.length === maxLines - 1) {
      pushRest(`${cur}${tokens.slice(i).join("")}`);
      return lines;
    }
    const candidate = cur ? `${cur}${tok}` : tok;
    if (measure(candidate.trimEnd(), px, weight) <= maxWidth) {
      cur = candidate;
      continue;
    }
    if (cur.trim()) {
      lines.push(cur.trimEnd());
      cur = "";
      i -= 1;
      continue;
    }
    const chars = [...tok.trimEnd()];
    let cut = 1;
    while (cut < chars.length && measure(chars.slice(0, cut + 1).join(""), px, weight) <= maxWidth) cut += 1;
    lines.push(chars.slice(0, cut).join(""));
    const rem = chars.slice(cut).join("") + tokens.slice(i + 1).join("");
    if (rem.trim()) {
      if (lines.length === maxLines - 1) { pushRest(rem); return lines; }
      tokens.splice(i + 1, 0, rem);
    }
  }
  if (cur.trim()) lines.push(truncateText(measure, cur.trim(), maxWidth, px, weight));
  return lines.length ? lines.slice(0, maxLines) : [truncateText(measure, clean, maxWidth, px, weight)];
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

export type PlacedTick = {
  readonly index: number;
  readonly x: number;
  readonly text: string;
  readonly anchor: "start" | "middle" | "end";
};

export function pickXTicks(
  labels: readonly string[],
  xAt: (index: number) => number,
  bounds: { readonly minX: number; readonly maxX: number; readonly minGap?: number; readonly edgeAnchors?: boolean },
  measure: TextMeasure,
  px?: number,
): readonly PlacedTick[] {
  const n = labels.length;
  if (n === 0) return [];
  const gap = bounds.minGap ?? 10;
  const room = Math.max(24, bounds.maxX - bounds.minX);
  const anchorOf = (i: number): "start" | "middle" | "end" => {
    if (n === 1) return "middle";
    if (bounds.edgeAnchors) return i === 0 ? "start" : i === n - 1 ? "end" : "middle";
    return "middle";
  };
  const placeOne = (i: number, maxW: number): PlacedTick & { readonly left: number; readonly right: number } => {
    let x = xAt(i);
    let anchor = anchorOf(i);
    let text = truncateText(measure, labels[i] ?? "", maxW, px, 400);
    let w = measure(text, px, 400);
    if (anchor === "middle") {
      if (x - w / 2 < bounds.minX) { anchor = "start"; x = Math.max(bounds.minX, x - w / 2); }
      else if (x + w / 2 > bounds.maxX) { anchor = "end"; x = Math.min(bounds.maxX, x + w / 2); }
    }
    if (anchor === "start" && x + w > bounds.maxX) {
      text = truncateText(measure, labels[i] ?? "", Math.max(16, bounds.maxX - x), px, 400);
      w = measure(text, px, 400);
    } else if (anchor === "end" && x - w < bounds.minX) {
      text = truncateText(measure, labels[i] ?? "", Math.max(16, x - bounds.minX), px, 400);
      w = measure(text, px, 400);
    }
    const left = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
    return { index: i, x: round1(x), text, anchor, left, right: left + w };
  };
  if (n === 1) {
    const only = placeOne(0, room);
    return [{ index: only.index, x: only.x, text: only.text, anchor: only.anchor }];
  }
  const halfRoom = Math.max(24, (room - gap) / 2);
  const first = placeOne(0, halfRoom);
  const last = placeOne(n - 1, Math.max(24, bounds.maxX - first.right - gap));
  if (last.left < first.right + gap) {
    return [{ index: first.index, x: first.x, text: first.text, anchor: first.anchor }];
  }
  const allFit = () => {
    const list = [first];
    for (let i = 1; i < n - 1; i += 1) {
      const p = placeOne(i, room);
      if (p.left < list.at(-1)!.right + gap || p.right + gap > last.left) return null;
      list.push(p);
    }
    list.push(last);
    return list;
  };
  const direct = allFit();
  if (direct) return direct.map(({ index, x, text, anchor }) => ({ index, x, text, anchor }));
  const sampleStep = Math.max(1, Math.floor(n / 24));
  let maxWidth = Math.max(measure(labels[0] ?? "", px, 400), measure(labels[n - 1] ?? "", px, 400), 24);
  for (let i = sampleStep; i < n - 1; i += sampleStep) maxWidth = Math.max(maxWidth, measure(labels[i] ?? "", px, 400));
  const estIntervals = Math.max(1, Math.floor(room / (maxWidth + gap)));
  const step = Math.max(1, Math.ceil((n - 1) / estIntervals));
  const picked = [first];
  for (let i = step; i < n - 1; i += step) {
    const p = placeOne(i, Math.max(24, last.left - picked.at(-1)!.right - gap * 2));
    if (p.left >= picked.at(-1)!.right + gap && p.right + gap <= last.left) picked.push(p);
  }
  picked.push(last);
  return picked.map(({ index, x, text, anchor }) => ({ index, x, text, anchor }));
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
  const pos = values.map(v => Math.abs(v)).filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (!pos.length) return { stops: [1, 2, 3, 4], level: () => 0 };
  const max = pos.at(-1)!;
  const pick = (p: number) => pos[Math.min(pos.length - 1, Math.floor(p * (pos.length - 1)))]!;
  let s1 = pick(0.25);
  let s2 = Math.max(s1, pick(0.5));
  let s3 = Math.max(s2, pick(0.75));
  const s4 = Math.max(s3, max);
  if (max >= 4) {
    s1 = Math.max(1, Math.round(s1));
    s2 = Math.max(s1, Math.round(s2));
    s3 = Math.max(s2, Math.round(s3));
  }
  if (s1 === s4 && max >= 4) {
    s1 = Math.ceil(max * 0.25);
    s2 = Math.ceil(max * 0.5);
    s3 = Math.ceil(max * 0.75);
  }
  const stops: readonly [number, number, number, number] = [s1, s2, s3, s4];
  return {
    stops,
    level(value: number) {
      const mag = Math.abs(value);
      if (!Number.isFinite(mag) || mag <= 0) return 0;
      if (mag <= s1) return 1;
      if (mag <= s2) return 2;
      if (mag <= s3) return 3;
      return 4;
    },
  };
}

export function parseIsoDate(date: string): Date | null {
  const m = ISO_DATE.exec(date);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}

export type CalendarInstead = { readonly value: number; readonly unit: Words };
export type CalendarCell = {
  readonly date: string;
  readonly value: number | null;
  readonly instead?: CalendarInstead;
  readonly inInput: boolean;
  readonly week: number;
  readonly day: number;
  readonly month: number;
};

export function buildCalendar(days: readonly { readonly date: string; readonly value: number | null; readonly instead?: CalendarInstead }[]): {
  readonly weeks: number;
  readonly cells: readonly CalendarCell[];
  readonly monthStarts: readonly { readonly week: number; readonly month: number }[];
  readonly invalidCount: number;
} {
  let invalidCount = 0;
  const parsed: { date: string; value: number | null; instead?: CalendarInstead; time: number; dow: number; month: number }[] = [];
  for (const item of days) {
    const dt = parseIsoDate(item.date);
    if (!dt) { invalidCount += 1; continue; }
    const value = item.value === null ? null : Number.isFinite(item.value) ? item.value : null;
    parsed.push({ date: item.date, value, ...(item.instead ? { instead: item.instead } : {}), time: dt.getTime(), dow: (dt.getUTCDay() + 6) % 7, month: dt.getUTCMonth() });
  }
  parsed.sort((a, b) => a.time - b.time);
  if (!parsed.length) return { weeks: 0, cells: [], monthStarts: [], invalidCount };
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
    cells.push({
      date: iso,
      value: found ? found.value : 0,
      ...(found?.instead ? { instead: found.instead } : {}),
      inInput: Boolean(found),
      week,
      day,
      month,
    });
  }
  return { weeks, cells, monthStarts, invalidCount };
}

export type DatedBarLike = {
  readonly id: string;
  readonly label: Words;
  readonly short?: Words;
  readonly value: number;
  readonly share?: number;
  readonly tone?: ChartTone;
  readonly date?: string;
  readonly parts?: readonly { readonly id: string; readonly name: Words; readonly value: number; readonly tone?: ChartTone }[];
};

const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function binDateBars(items: readonly DatedBarLike[], period: "week" | "month"): readonly DatedBarLike[] | null {
  const dated = items.map(item => {
    const iso = item.date ?? (ISO_DATE.test(item.id) ? item.id : undefined);
    const dt = iso ? parseIsoDate(iso) : null;
    return dt && iso ? { item, dt, iso } : null;
  });
  if (dated.some(d => d === null) || dated.length === 0) return null;
  const groups = new Map<string, {
    key: string;
    startIso: string;
    endIso: string;
    startDt: Date;
    endDt: Date;
    value: number;
    tone?: ChartTone;
    parts: Map<string, { id: string; name: Words; value: number; tone?: ChartTone }>;
  }>();
  for (const entry of dated as { item: DatedBarLike; dt: Date; iso: string }[]) {
    const { item, dt, iso } = entry;
    let key: string;
    let startDt: Date;
    if (period === "week") {
      const dow = (dt.getUTCDay() + 6) % 7;
      startDt = new Date(dt.getTime() - dow * 86_400_000);
      key = startDt.toISOString().slice(0, 10);
    } else {
      startDt = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1));
      key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
    }
    let g = groups.get(key);
    if (!g) {
      g = { key, startIso: iso, endIso: iso, startDt, endDt: dt, value: 0, ...(item.tone ? { tone: item.tone } : {}), parts: new Map() };
      groups.set(key, g);
    }
    if (iso < g.startIso) { g.startIso = iso; }
    if (iso > g.endIso) { g.endIso = iso; g.endDt = dt; }
    g.value += Number.isFinite(item.value) ? item.value : 0;
    if (item.parts) {
      for (const p of item.parts) {
        const cur = g.parts.get(p.id);
        const pv = Number.isFinite(p.value) ? p.value : 0;
        if (cur) cur.value += pv;
        else g.parts.set(p.id, { id: p.id, name: p.name, value: pv, ...(p.tone ? { tone: p.tone } : {}) });
      }
    }
  }
  return [...groups.values()].map(g => {
    const sm = g.startDt.getUTCMonth() + 1, sd = g.startDt.getUTCDate();
    const em = g.endDt.getUTCMonth() + 1, ed = g.endDt.getUTCDate();
    const label: Words = period === "week"
      ? [`${sm}月${sd}日–${em === sm ? `${ed}日` : `${em}月${ed}日`}`, `${EN_MONTHS[sm - 1]} ${sd}–${em === sm ? ed : `${EN_MONTHS[em - 1]} ${ed}`}`]
      : [`${g.startDt.getUTCFullYear()}年${sm}月`, `${EN_MONTHS[sm - 1]} ${g.startDt.getUTCFullYear()}`];
    const short: Words = period === "week"
      ? [`${sm}/${sd}`, `${sm}/${sd}`]
      : [`${sm}月`, EN_MONTHS[sm - 1]!];
    const parts = g.parts.size > 0 ? [...g.parts.values()] : undefined;
    return {
      id: g.key,
      date: g.startIso,
      label,
      short,
      value: Math.round(g.value * 1e9) / 1e9,
      ...(g.tone ? { tone: g.tone } : {}),
      ...(parts ? { parts } : {}),
    };
  });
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

/** Normalizes HTML void elements and common named entities inside <foreignObject> so strict XML SVG parsing keeps Mermaid htmlLabels intact. */
export function normalizeSvgForeignObjects(svg: string): string {
  return svg.replace(/(<foreignObject\b[^>]*>)([\s\S]*?)(<\/foreignObject>)/gi, (_m, open: string, inner: string, close: string) => {
    const fixed = inner
      .replace(/<(br|hr|wbr)(\s[^>]*)?(?<!\/)>/gi, "<$1$2/>")
      .replace(/&nbsp;/gi, "&#160;");
    return `${open}${fixed}${close}`;
  });
}

const SAFE_LINK = /^(?:#|https?:\/\/|mailto:)/i;
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i;

export function isSafeLinkHref(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const cleaned = raw.replace(/[\u0000-\u0020]+/g, "");
  return SAFE_LINK.test(cleaned);
}

export function isSafeImageHref(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const cleaned = raw.trim();
  return SAFE_DATA_IMAGE.test(cleaned);
}

export function sanitizeCssDeclarations(decls: string): string {
  return decls
    .replace(/url\(\s*(?:'([^']*)'|"([^"]*)"|([^)]*))\s*\)/gi, (_m, s1?: string, s2?: string, s3?: string) => {
      const target = (s1 ?? s2 ?? s3 ?? "").trim();
      return /^#[\w-]+$/.test(target) ? `url(${target})` : "none";
    })
    .replace(/expression\s*\([^)]*\)/gi, "none")
    .replace(/javascript\s*:/gi, "");
}

function splitSelectors(raw: string): string[] {
  const out: string[] = [];
  let cur = "", paren = 0, bracket = 0, quote = "";
  for (const ch of raw) {
    if (quote) { cur += ch; if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === "(") paren += 1;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket = Math.max(0, bracket - 1);
    if (ch === "," && paren === 0 && bracket === 0) { out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Scopes every rule in an SVG <style> block to scopeSel and strips @import, @font-face, and remote url(...) loads. */
export function scopeSvgCss(css: string, scopeSel: string, rootId = ""): string {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rootPrefix = rootId ? new RegExp(`^#${rootId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[\\s>+~.#[:]|$)`) : null;
  const scopeOne = (sel: string): string => {
    if (!sel) return "";
    if (rootPrefix && rootPrefix.test(sel)) return sel.replace(rootPrefix, scopeSel);
    if (/^svg(?=[\s>+~.#[:]|$)/i.test(sel)) return sel.replace(/^svg/i, scopeSel);
    return `${scopeSel} ${sel}`;
  };
  let pos = 0;
  const walk = (): string => {
    let out = "";
    while (pos < clean.length) {
      while (pos < clean.length && /\s/.test(clean[pos]!)) pos += 1;
      if (pos >= clean.length || clean[pos] === "}") { pos += 1; break; }
      const start = pos;
      let quote = "";
      while (pos < clean.length) {
        const ch = clean[pos]!;
        if (quote) { if (ch === quote && clean[pos - 1] !== "\\") quote = ""; pos += 1; continue; }
        if (ch === '"' || ch === "'") { quote = ch; pos += 1; continue; }
        if (ch === "{" || ch === ";" || ch === "}") break;
        pos += 1;
      }
      const head = clean.slice(start, pos).trim();
      const stop = clean[pos];
      if (stop === ";") { pos += 1; continue; }
      if (stop === "}" || stop === undefined) { pos += 1; break; }
      pos += 1;
      if (head.startsWith("@")) {
        const lower = head.toLowerCase();
        if (lower.startsWith("@media") || lower.startsWith("@supports") || lower.startsWith("@layer") || lower.startsWith("@container")) {
          out += `${head}{${walk()}}`;
        } else {
          let depth = 1;
          const bodyStart = pos;
          while (pos < clean.length && depth > 0) {
            if (clean[pos] === "{") depth += 1;
            else if (clean[pos] === "}") depth -= 1;
            pos += 1;
          }
          if (lower.startsWith("@keyframes") || lower.startsWith("@-webkit-keyframes")) {
            out += `${head}{${sanitizeCssDeclarations(clean.slice(bodyStart, pos - 1))}}`;
          }
        }
      } else {
        const bodyStart = pos;
        let depth = 1, q = "";
        while (pos < clean.length && depth > 0) {
          const ch = clean[pos]!;
          if (q) { if (ch === q && clean[pos - 1] !== "\\") q = ""; }
          else if (ch === '"' || ch === "'") q = ch;
          else if (ch === "{") depth += 1;
          else if (ch === "}") depth -= 1;
          pos += 1;
        }
        const decls = sanitizeCssDeclarations(clean.slice(bodyStart, pos - 1));
        const scoped = splitSelectors(head).map(scopeOne).filter(Boolean).join(", ");
        if (scoped && decls.trim()) out += `${scoped}{${decls}}`;
      }
    }
    return out;
  };
  return walk();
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
