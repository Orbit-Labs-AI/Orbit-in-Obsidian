import type { MetricId, ScorePart } from "../../contracts/metrics.ts";

export type Amounts = Partial<Record<MetricId, number>>;
type Table = readonly ScorePart[];

const amountOf = (day: Amounts, part: ScorePart) => Object.entries(part.of)
  .reduce((n, [id, weight]) => n + (day[id as MetricId] ?? 0) * weight, 0);
const capped = (n: number, part: ScorePart) => Math.min(n, part.daily ?? Infinity);
const share = (n: number, full: number) => Math.min(1, Math.sqrt(Math.max(0, n) / full));

export function scoreOf(days: readonly Amounts[], table: Table) {
  const parts = table.map(part => {
    let amount = 0, counted = 0;
    for (const day of days) {
      const n = amountOf(day, part);
      amount += n;
      counted += capped(n, part);
    }
    const week = counted * 7 / Math.max(1, days.length);
    return { id: part.id, amount, counted, week, points: part.weight * share(week, part.full) };
  });
  return { total: Math.round(parts.reduce((n, part) => n + part.points, 0)), parts };
}

export function dayScoreOf(day: Amounts, table: Table): number {
  let points = 0, weight = 0;
  for (const part of table) {
    if (part.id === "rhythm") continue;
    weight += part.weight;
    points += part.weight * share(capped(amountOf(day, part), part), part.full / 5);
  }
  return weight ? Math.round(100 * points / weight) : 0;
}

export function scoreSeries(span: readonly (Amounts | null)[], table: Table, start: number) {
  const days: (number | null)[] = [], rolling: (number | null)[] = [];
  for (let i = start; i < span.length; i++) {
    const day = span[i];
    days.push(day ? dayScoreOf(day, table) : null);
    const week = span.slice(Math.max(0, i - 6), i + 1).filter(d => d !== null);
    rolling.push(day ? scoreOf(week, table).total : null);
  }
  return { days, rolling };
}
