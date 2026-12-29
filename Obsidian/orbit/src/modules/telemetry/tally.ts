import type { OperationEnd } from "../../kernel/index.ts";
import {
  classOf, errorKey, floors, framesOf, kindOf, limits, useKey, type Build, type Count, type Fault, type Use,
} from "../../shared/usage.ts";
import { actorOf } from "./rules.ts";

type Times = { ms: [number, number, number, number]; bad: Record<string, number> };
export type Sums = { uses: Record<string, Times>; errors: Record<string, number> };

export const empty = (): Sums => ({ uses: {}, errors: {} });
const sum = (ns: number[]) => ns.reduce((n, value) => n + value, 0);
const amount = (value: number) => classOf(value, floors.count) as Count;
const sorted = <T>([a]: [string, T], [b]: [string, T]) => a < b ? -1 : a > b ? 1 : 0;

export function call(sums: Sums, event: OperationEnd, build: Build) {
  const key = useKey({ op: event.op, who: actorOf[event.who] });
  const row = sums.uses[key] ??= { ms: [0, 0, 0, 0], bad: {} };
  row.ms[classOf(event.ms, floors.ms)]!++;
  if (event.result === "refused" && build.reasons.includes(event.code)) {
    row.bad[event.code] = (row.bad[event.code] ?? 0) + 1;
  }
}

export function fault(sums: Sums, where: string, error: unknown, build: Build) {
  const module = where.split(".", 1)[0]!;
  const place = build.operations.includes(where) ? where : build.modules.includes(module) ? module : "orbit";
  const at = error instanceof Error && typeof error.stack === "string" ? framesOf(error.stack) : [];
  const key = errorKey({ in: place, kind: kindOf(error), at });
  const previous = sums.errors[key] ?? 0;
  if (!previous && Object.keys(sums.errors).length >= limits.errors) return false;
  sums.errors[key] = previous + 1;
  return !previous;
}

export function totals(sums: Sums) {
  return { calls: sum(Object.values(sums.uses).map(value => sum(value.ms))), errors: sum(Object.values(sums.errors)) };
}

export function previousBuild(version: string, sums: Sums): Build {
  const name = (key: string) => key.split(" ", 1)[0]!;
  return {
    version,
    operations: Object.keys(sums.uses).map(name),
    modules: Object.keys(sums.errors).map(name),
    reasons: Object.values(sums.uses).flatMap(row => Object.keys(row.bad)),
  };
}

export function grouped(sums: Sums, build: Build) {
  const uses: Use[] = Object.entries(sums.uses)
    .filter(([key]) => build.operations.includes(key.split(" ", 1)[0]!))
    .sort(([, a], [, b]) => sum(b.ms) - sum(a.ms)).slice(0, limits.uses).sort(sorted)
    .map(([key, { ms, bad }]) => {
      const [op, who] = key.split(" ") as [string, Use["who"]];
      const codes = Object.entries(bad).filter(([code]) => build.reasons.includes(code))
        .sort(([, a], [, b]) => b - a).slice(0, limits.bad).map(([code, n]) => [code, amount(n)]);
      return { op, who, ms: [amount(ms[0]), amount(ms[1]), amount(ms[2]), amount(ms[3])], bad: Object.fromEntries(codes), fresh: false };
    });
  const places = new Map<string, number>();
  for (const [key, n] of Object.entries(sums.errors)) {
    const where = key.split(" ", 1)[0]!;
    const place = build.modules.includes(where) || build.operations.includes(where) ? key : "orbit" + key.slice(where.length);
    places.set(place, (places.get(place) ?? 0) + n);
  }
  const errors: Fault[] = [...places].sort(sorted).map(([key, n]) => {
    const [where, kind, ...at] = key.split(" ") as [string, Fault["kind"], ...string[]];
    return { in: where, kind, at, times: amount(n), fresh: false };
  });
  return { uses, errors };
}
