import { addDays } from "../../src/shared/day.ts";
import { mondayOf, type Build } from "../../src/shared/usage.ts";
import type { Sums, Tally } from "./sums.ts";

/** One month (UTC), because new devices and first uses are counted by month. */
export interface Report {
  readonly month: string;
  /** All months of which there are sums. */
  readonly months: readonly string[];
  readonly days: readonly Day[];
  /** Every week with a day in this month, by its Monday. */
  readonly weeks: readonly { readonly monday: string; readonly devices: number }[];
  readonly devices: number;
  readonly messages: number;
  /** Newest first. */
  readonly versions: readonly VersionRow[];
  /** Most devices first. */
  readonly operations: readonly OperationRow[];
  /** Operations of the newest release in use that nobody used this month. */
  readonly unused: readonly string[];
  /** New ones first, then by devices. */
  readonly errors: readonly ErrorRow[];
  readonly rest: number;
}
export interface Day {
  readonly day: string;
  readonly devices: number;
  readonly messages: number;
  /** Messages by version. */
  readonly versions: Tally;
  /** More than three times the messages of an ordinary day before it. */
  readonly odd: boolean;
}
export interface VersionRow {
  readonly version: string;
  readonly messages: number;
  readonly app: Tally;
  readonly system: Tally;
  readonly workspace: Tally;
  readonly carrier: Tally;
  readonly notes: Tally;
}
export interface OperationRow {
  readonly op: string;
  /** Devices that used it this month. */
  readonly devices: number;
  /** Messages that name it, by who called it. */
  readonly by: Tally;
  readonly calls: readonly [number, number, number, number];
  readonly bad: Tally;
}
export interface ErrorRow {
  readonly version: string;
  readonly in: string;
  readonly kind: string;
  readonly source: readonly string[];
  /** Devices that met it in this version, since the version came out. */
  readonly devices: number;
  /** Messages of this month that name it. */
  readonly messages: number;
  /** No earlier version has it, and there was one. */
  readonly fresh: boolean;
}

const collator = new Intl.Collator("en", { numeric: true });
/** "0.1.0-dev.9" comes before "0.1.0-dev.24", and both before "0.1.0". */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map(version => version.includes("-") ? version : version + "-zzzzzzzzz") as [string, string];
  return collator.compare(x, y);
}

function add(into: Map<string, number>, tally: Tally): void { for (const [name, count] of Object.entries(tally)) into.set(name, (into.get(name) ?? 0) + count); }
const tally = (of: ReadonlyMap<string, number>): Tally => Object.fromEntries([...of].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)));
function at<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  let value = map.get(key);
  if (value === undefined) map.set(key, value = make());
  return value;
}
const total = (numbers: Iterable<number>): number => { let sum = 0; for (const n of numbers) sum += n; return sum; };

function median(numbers: readonly number[]): number {
  const sorted = [...numbers].sort((a, b) => a - b), middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export async function reportOf(month: string, sums: AsyncIterable<Sums>, builds: ReadonlyMap<string, Build>): Promise<Report> {
  const months = new Set<string>(), weeks = new Map<string, number>(), sizes = new Map<string, number>(), days: Day[] = [];
  const parts = ["app", "system", "workspace", "carrier", "notes"] as const;
  const versions = new Map<string, { messages: number; tallies: Record<typeof parts[number], Map<string, number>> }>();
  const devices = new Map<string, number>(), uses = new Map<string, { by: Map<string, number>; calls: [number, number, number, number]; bad: Map<string, number> }>();
  const errors = new Map<string, Map<string, { in: string; kind: string; source: readonly string[]; devices: number; messages: number }>>();
  const known = new Set<string>();
  let rest = 0, monthly = 0;

  for await (const { day, versions: all } of sums) {
    const inside = day.startsWith(month), each = Object.entries(all), messages = total(each.map(([, one]) => one.messages));
    months.add(day.slice(0, 7));
    sizes.set(day, messages);
    add(weeks, { [mondayOf(day)]: total(each.map(([, one]) => one.first.week)) });
    if (inside) days.push({
      day, messages, devices: total(each.map(([, one]) => one.first.day)), versions: Object.fromEntries(each.map(([name, one]) => [name, one.messages])),
      odd: isOdd(day, messages, sizes),
    });
    for (const [version, one] of each) {
      known.add(version);
      for (const [key, error] of Object.entries(one.errors)) {
        const row = at(at(errors, key, () => new Map()), version, () => ({ in: error.in, kind: error.kind, source: error.source, devices: 0, messages: 0 }));
        if (day.slice(0, 7) <= month) row.devices += error.fresh;
        if (inside) row.messages += error.messages;
      }
      if (!inside) continue;
      rest += one.rest;
      monthly += one.first.month;
      const row = at(versions, version, () => ({ messages: 0, tallies: { app: new Map(), system: new Map(), workspace: new Map(), carrier: new Map(), notes: new Map() } }));
      row.messages += one.messages;
      for (const part of parts) add(row.tallies[part], one[part]);
      add(devices, one.fresh);
      for (const [key, use] of Object.entries(one.uses)) {
        const [op, who] = key.split(" ") as [string, string], sum = at(uses, op, () => ({ by: new Map(), calls: [0, 0, 0, 0], bad: new Map() }));
        add(sum.by, { [who]: use.messages });
        for (const i of [0, 1, 2, 3] as const) sum.calls[i]! += use.calls[i]!;
        add(sum.bad, use.bad);
      }
    }
  }

  const first = mondayOf(month + "-01"), last = days.at(-1)?.day ?? month + "-01";
  const oldest = [...known].sort(compareVersions)[0];
  const newest = [...versions.keys()].sort(compareVersions).at(-1), build = newest === undefined ? undefined : builds.get(newest);
  return {
    month, months: [...months].sort(), days, rest,
    weeks: [...weeks].filter(([monday]) => monday >= first && monday <= last).map(([monday, count]) => ({ monday, devices: count })),
    devices: monthly, messages: total(days.map(day => day.messages)),
    versions: [...versions].sort(([a], [b]) => compareVersions(b, a)).map(([version, { messages, tallies }]) => ({
      version, messages, app: tally(tallies.app), system: tally(tallies.system), workspace: tally(tallies.workspace), carrier: tally(tallies.carrier), notes: tally(tallies.notes),
    })),
    operations: [...uses].map(([op, { by, calls, bad }]) => ({ op, devices: devices.get(op) ?? 0, by: tally(by), calls, bad: tally(bad) }))
      .sort((a, b) => b.devices - a.devices || total(Object.values(b.by)) - total(Object.values(a.by)) || (a.op < b.op ? -1 : 1)),
    unused: build?.operations.filter(op => !uses.has(op)).sort() ?? [],
    errors: [...errors.values()].flatMap(rows => {
      const earliest = [...rows.keys()].sort(compareVersions)[0]!;
      return [...rows].filter(([, row]) => row.messages > 0).map(([version, row]) => ({ version, ...row, fresh: version === earliest && version !== oldest }));
    }).sort((a, b) => Number(b.fresh) - Number(a.fresh) || b.devices - a.devices || b.messages - a.messages),
  };
}

/** Compared with the days of the two weeks before that have messages, once there are seven of them. */
function isOdd(day: string, messages: number, sizes: ReadonlyMap<string, number>): boolean {
  const before = Array.from({ length: 14 }, (_, i) => sizes.get(addDays(day, -1 - i))).filter(size => size !== undefined);
  return before.length >= 7 && messages > 3 * median(before);
}
