import { at, isOpen } from "./relations.ts";
import type { Network } from "./network.ts";

export type WorkingDay = (day: string, signedWorkingDayOffset: number) => string;
export type GraphOptions = {
  readonly today: string;
  readonly calendar?: WorkingDay;
  readonly due?: string;
  readonly soonThrough?: string;
  readonly deleted?: ReadonlySet<string>;
};

export type PlanMissing =
  | { readonly code: "estimate" | "start" | "unresolved" | "cycle"; readonly ids: readonly string[] }
  | { readonly code: "calendar" };
export type Timing = { readonly start: string; readonly end: string; readonly slack: number };
export type Plan = {
  readonly kind: "criticalPath" | "longestOpenChain";
  readonly chain: readonly string[];
  readonly deciding: readonly string[];
  readonly missing: readonly PlanMissing[];
  readonly timing: ReadonlyMap<string, Timing>;
  readonly expectedEnd?: string;
  readonly due?: string;
  readonly margin?: number;
};

const REL = 1e-10;
const tol = (scale: number) => Math.abs(scale) * REL;
const same = (a: number, b: number) => Math.abs(a - b) <= tol(Math.max(Math.abs(a), Math.abs(b)));
const more = (a: number, b: number) => a - b > tol(Math.max(Math.abs(a), Math.abs(b)));

function snapInt(value: number) {
  const rounded = Math.round(value);
  return Math.abs(value - rounded) <= tol(Math.abs(value)) ? rounded : value;
}

function clean(value: number, scale: number) {
  return Math.abs(value) <= tol(scale) ? 0 : Number(value.toPrecision(12));
}

function workdays(origin: string, calendar: WorkingDay) {
  const cache = new Map<number, string>(), offsets = new Map<string, number>();
  function day(offset: number) {
    let result = cache.get(offset);
    if (!result) cache.set(offset, result = calendar(origin, offset));
    return result;
  }
  function onOrAfter(date: string) {
    const known = offsets.get(date);
    if (known !== undefined) return known;
    if (date === day(0)) return 0;
    let low = -1, high = 0;
    if (date > day(0)) {
      high = 1;
      while (day(high) < date) {
        if (day(high) <= day(low < 0 ? 0 : low)) throw new RangeError("Working days must advance");
        low = high;
        high *= 2;
      }
    } else {
      while (day(low) >= date) {
        if (day(low) >= day(high)) throw new RangeError("Working days must advance");
        high = low;
        low *= 2;
      }
    }
    while (high - low > 1) {
      const mid = Math.floor((high + low) / 2);
      if (day(mid) < date) low = mid;
      else high = mid;
    }
    offsets.set(date, high);
    return high;
  }
  return { day, onOrAfter };
}

function inputs(network: Network, options: GraphOptions, scope?: Set<number>) {
  const { tasks } = network.relations;
  const missing: PlanMissing[] = [];
  const estimate: string[] = [], start: string[] = [], unresolved: string[] = [], cycle: string[] = [];
  let origin = options.today, count = 0;
  for (let i = 0; i < tasks.length; i++) {
    if (scope && !scope.has(i)) continue;
    const task = at(tasks, i);
    if (network.gaps.has(i)) unresolved.push(task.id);
    if (network.cyclic.has(i)) cycle.push(task.id);
    if (!network.action[i]) continue;
    count++;
    if (typeof task.estimate !== "number" || !Number.isFinite(task.estimate) || task.estimate <= 0) {
      estimate.push(task.id);
    }
  }
  if (!options.today) for (const id of network.beginnings) {
    const i = network.relations.index.get(id)!;
    if (scope && !scope.has(i)) continue;
    const day = network.starts[i];
    if (!day) start.push(id);
    else if (!origin || day < origin) origin = day;
  }
  if (estimate.length) missing.push(Object.freeze({ code: "estimate", ids: Object.freeze(estimate) }));
  if (start.length) missing.push(Object.freeze({ code: "start", ids: Object.freeze(start) }));
  if (count && !options.calendar) missing.push(Object.freeze({ code: "calendar" }));
  if (unresolved.length) missing.push(Object.freeze({ code: "unresolved", ids: Object.freeze(unresolved) }));
  if (cycle.length) missing.push(Object.freeze({ code: "cycle", ids: Object.freeze(cycle) }));
  return { missing, origin };
}

export function planFor(network: Network, options: GraphOptions, goal?: string): Plan {
  const { index, tasks } = network.relations, size = network.before.length;
  const target = goal === undefined ? undefined : index.get(goal);
  let scope: Set<number> | undefined;
  if (goal !== undefined) {
    const task = target === undefined ? undefined : at(tasks, target);
    scope = target === undefined || !task || !isOpen(task)
      ? new Set() : network.walk(network.exit(target), network.before);
  }
  const { missing, origin } = inputs(network, options, scope);
  if (goal !== undefined && target === undefined) {
    missing.push(Object.freeze({ code: "unresolved", ids: Object.freeze([goal]) }));
  }
  const dates = !missing.length && origin && options.calendar ? workdays(origin, options.calendar) : undefined;
  const begin = new Float64Array(size), duration = new Float64Array(size), finish = new Float64Array(size);
  const last = new Int32Array(size).fill(-1), prior = new Int32Array(tasks.length).fill(-1);
  let end = -1;
  for (const i of network.order) {
    if (scope && !scope.has(i)) continue;
    let earliest = 0, previous = -1;
    for (const j of at(network.before, i)) {
      const value = at(finish, j), tail = at(last, j);
      if (more(value, earliest)) {
        earliest = value;
        previous = tail;
      } else if (same(value, earliest)) {
        if (value > earliest) earliest = value;
        if (previous < 0 || (tail >= 0 && tail < previous)) previous = tail;
      }
    }
    if (network.action[i]) {
      const start = network.starts[i];
      if (dates && start && start > origin && at(tasks, i).state !== "running") {
        const release = dates.onOrAfter(start);
        if (more(release, earliest)) {
          earliest = release;
          previous = -1;
        } else if (same(release, earliest) && release > earliest) {
          earliest = release;
        }
      }
      duration[i] = dates ? at(tasks, i).estimate! : 1;
      prior[i] = previous;
      last[i] = i;
    } else last[i] = previous;
    begin[i] = earliest;
    const value = earliest + at(duration, i);
    finish[i] = value;
    if (duration[i] && (end < 0 || more(value, at(finish, end)) || (same(value, at(finish, end)) && i < end))) end = i;
  }

  const chain: string[] = [], deciding: string[] = [], timing = new Map<string, Timing>();
  for (let i = end; i >= 0; i = at(prior, i)) chain.push(at(tasks, i).id);
  chain.reverse();
  const frozenMissing = Object.freeze(missing);
  if (end < 0) {
    return Object.freeze({
      kind: "longestOpenChain",
      chain: Object.freeze(chain),
      deciding: Object.freeze(deciding),
      missing: frozenMissing,
      timing,
    });
  }

  // Addition-only backward pass avoids cancellation error from repeated subtraction off total.
  const total = at(finish, end);
  const after = new Float64Array(size);
  for (let k = network.order.length - 1; k >= 0; k--) {
    const i = network.order[k]!;
    if (scope && !scope.has(i)) continue;
    const through = at(after, i) + at(duration, i);
    for (const j of at(network.before, i)) if (through > at(after, j)) after[j] = through;
  }
  for (let i = 0; i < tasks.length; i++) {
    if (!duration[i]) continue;
    const value = at(finish, i), id = at(tasks, i).id;
    const rawSlack = total - (value + at(after, i));
    const slack = rawSlack <= tol(total) ? 0 : clean(rawSlack, total);
    if (slack === 0) deciding.push(id);
    if (dates) {
      timing.set(id, Object.freeze({
        start: dates.day(Math.floor(snapInt(at(begin, i)))),
        end: dates.day(Math.ceil(snapInt(value)) - 1),
        slack,
      }));
    }
  }

  let expectedEnd: string | undefined;
  let due: string | undefined;
  let margin: number | undefined;
  if (dates) {
    expectedEnd = dates.day(Math.ceil(snapInt(total)) - 1);
    const singleEnd = network.ends.length === 1 ? at(tasks, index.get(network.ends[0]!)!).due : undefined;
    due = target === undefined ? options.due ?? singleEnd : at(tasks, target).due ?? options.due;
    if (due) {
      const offset = dates.onOrAfter(due);
      const rawMargin = offset + Number(dates.day(offset) === due) - total;
      margin = clean(rawMargin, Math.max(Math.abs(offset) + 1, total));
    }
  }
  return Object.freeze({
    kind: dates ? "criticalPath" : "longestOpenChain",
    chain: Object.freeze(chain),
    deciding: Object.freeze(deciding),
    missing: frozenMissing,
    timing,
    ...(expectedEnd !== undefined ? { expectedEnd } : {}),
    ...(due !== undefined ? { due } : {}),
    ...(margin !== undefined ? { margin } : {}),
  });
}
