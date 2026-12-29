import type { ChartTone } from "./charts.ts";
import type { Words } from "./words.ts";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY = 86_400_000;
export const MONTHS: readonly Words[] = [
  ["1月", "Jan"], ["2月", "Feb"], ["3月", "Mar"], ["4月", "Apr"], ["5月", "May"], ["6月", "Jun"],
  ["7月", "Jul"], ["8月", "Aug"], ["9月", "Sep"], ["10月", "Oct"], ["11月", "Nov"], ["12月", "Dec"],
];

function parseIsoDate(date: string): Date | null {
  const m = ISO_DATE.exec(date);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}

function monday(date: Date): number {
  return date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY;
}

export type HeatInstead = { readonly value: number; readonly unit: Words };
export type HeatDay = { readonly date: string; readonly value: number | null; readonly instead?: HeatInstead };
type CalendarCell = HeatDay & {
  readonly inInput: boolean;
  readonly week: number;
  readonly day: number;
  readonly month: number;
};

export function buildCalendar(days: readonly HeatDay[]): {
  readonly weeks: number;
  readonly cells: readonly CalendarCell[];
  readonly monthStarts: readonly { readonly week: number; readonly month: number }[];
  readonly invalidCount: number;
} {
  let invalidCount = 0;
  const byDate = new Map<string, HeatDay>();
  let startMs = Infinity, lastWeek = -Infinity;
  for (const item of days) {
    const dt = parseIsoDate(item.date);
    if (!dt) { invalidCount += 1; continue; }
    const week = monday(dt);
    startMs = Math.min(startMs, week);
    lastWeek = Math.max(lastWeek, week);
    byDate.set(item.date, item);
  }
  if (!byDate.size) return { weeks: 0, cells: [], monthStarts: [], invalidCount };
  const weeks = (lastWeek - startMs) / (7 * DAY) + 1;
  const cells: CalendarCell[] = [];
  const monthStarts: { week: number; month: number }[] = [];
  let prevMonth = -1;
  for (let i = 0; i < weeks * 7; i += 1) {
    const dt = new Date(startMs + i * DAY);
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
      value: !found ? 0 : Number.isFinite(found.value) ? found.value : null,
      ...(found?.instead ? { instead: found.instead } : {}),
      inInput: Boolean(found),
      week,
      day,
      month,
    });
  }
  return { weeks, cells, monthStarts, invalidCount };
}

export type BarPart = {
  readonly id: string;
  readonly name: Words;
  readonly value: number;
  readonly tone?: ChartTone;
};

export type BarItem = {
  readonly id: string;
  readonly label: Words;
  readonly short?: Words;
  readonly value: number;
  readonly share?: number;
  readonly tone?: ChartTone;
  readonly parts?: readonly BarPart[];
  readonly date?: string;
};

export function binDateBars(items: readonly BarItem[], period: "week" | "month"): readonly BarItem[] | null {
  if (!items.length) return null;
  const groups = new Map<string, {
    key: string;
    startIso: string;
    startDt: Date;
    endDt: Date;
    value: number;
    tone?: ChartTone;
    parts: Map<string, Omit<BarPart, "value"> & { value: number }>;
  }>();
  for (const item of items) {
    const iso = item.date ?? item.id;
    const dt = parseIsoDate(iso);
    if (!dt) return null;
    const startDt = period === "week" ? new Date(monday(dt)) : new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1));
    const key = period === "week"
      ? startDt.toISOString().slice(0, 10)
      : `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, startIso: iso, startDt, endDt: dt, value: 0, ...(item.tone ? { tone: item.tone } : {}), parts: new Map() };
      groups.set(key, g);
    }
    if (iso < g.startIso) { g.startIso = iso; }
    if (dt > g.endDt) g.endDt = dt;
    g.value += Number.isFinite(item.value) ? item.value : 0;
    for (const p of item.parts ?? []) {
      const cur = g.parts.get(p.id);
      const pv = Number.isFinite(p.value) ? p.value : 0;
      if (cur) cur.value += pv;
      else g.parts.set(p.id, { id: p.id, name: p.name, value: pv, ...(p.tone ? { tone: p.tone } : {}) });
    }
  }
  return [...groups.values()].map(g => {
    const sm = g.startDt.getUTCMonth() + 1, sd = g.startDt.getUTCDate();
    const em = g.endDt.getUTCMonth() + 1, ed = g.endDt.getUTCDate();
    const startMonth = MONTHS[sm - 1]!;
    const label: Words = period === "week"
      ? [`${sm}月${sd}日–${em === sm ? `${ed}日` : `${em}月${ed}日`}`, `${startMonth[1]} ${sd}–${em === sm ? ed : `${MONTHS[em - 1]![1]} ${ed}`}`]
      : [`${g.startDt.getUTCFullYear()}年${sm}月`, `${startMonth[1]} ${g.startDt.getUTCFullYear()}`];
    const short: Words = period === "week"
      ? [`${sm}/${sd}`, `${sm}/${sd}`]
      : startMonth;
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
