import type { Network } from "./network.ts";

export type WorkingDay = (day: string, offsetFromFirstWorkingDayOnOrAfter: number) => string;
export type GraphOptions = {
  readonly today?: string;
  readonly calendar?: WorkingDay;
  readonly due?: string;
  readonly soonThrough?: string;
  readonly deleted?: ReadonlySet<string>;
};

type Missing = { code: "estimate" | "start" | "unresolved" | "cycle"; ids: string[] } | { code: "calendar" };
type Timing = { start: string; end: string; slack: number };
export type Plan = {
  kind: "criticalPath" | "longestOpenChain";
  chain: string[];
  deciding: string[];
  missing: Missing[];
  timing: ReadonlyMap<string, Timing>;
  expectedEnd?: string;
  due?: string;
  margin?: number;
};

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
  const missing: Missing[] = [];
  const estimate: string[] = [], start: string[] = [], unresolved: string[] = [], cycle: string[] = [];
  let origin = options.today, count = 0;
  for (let i = 0; i < tasks.length; i++) {
    if (scope && !scope.has(i)) continue;
    const task = tasks[i];
    if (network.gaps.has(i)) unresolved.push(task.id);
    if (network.cyclic.has(i)) cycle.push(task.id);
    if (!network.action[i]) continue;
    count++;
    if (!task.estimate || task.estimate <= 0 || !Number.isSafeInteger(task.estimate * 4)) estimate.push(task.id);
  }
  if (!options.today) for (const id of network.beginnings) {
    const i = network.relations.index.get(id)!;
    if (scope && !scope.has(i)) continue;
    const day = network.starts[i];
    if (!day) start.push(id);
    else if (!origin || day < origin) origin = day;
  }
  if (estimate.length) missing.push({ code: "estimate", ids: estimate });
  if (start.length) missing.push({ code: "start", ids: start });
  if (count && !options.calendar) missing.push({ code: "calendar" });
  if (unresolved.length) missing.push({ code: "unresolved", ids: unresolved });
  if (cycle.length) missing.push({ code: "cycle", ids: cycle });
  return { missing, origin };
}

export function planFor(network: Network, options: GraphOptions, goal?: string): Plan {
  const { index, tasks } = network.relations, size = network.before.length;
  const target = goal === undefined ? undefined : index.get(goal);
  const scope = goal === undefined ? undefined : target === undefined || !network.live[target] || tasks[target].state === "done"
    ? new Set<number>() : network.walk(network.exit(target), network.before);
  const { missing, origin } = inputs(network, options, scope);
  if (goal !== undefined && target === undefined) missing.push({ code: "unresolved", ids: [goal] });
  const dates = !missing.length && origin && options.calendar ? workdays(origin, options.calendar) : undefined;
  const duration = new Float64Array(size), finish = new Float64Array(size);
  const last = new Int32Array(size).fill(-1), prior = new Int32Array(tasks.length).fill(-1);
  let end = -1;
  for (const i of network.order) {
    if (scope && !scope.has(i)) continue;
    let earliest = 0, previous = -1;
    for (const j of network.before[i]) {
      if (finish[j] > earliest || (finish[j] === earliest && last[j] < previous)) {
        earliest = finish[j];
        previous = last[j];
      }
    }
    if (network.action[i]) {
      const start = network.starts[i];
      if (dates && start && start > origin!) {
        const release = dates.onOrAfter(start);
        if (release > earliest) {
          earliest = release;
          previous = -1;
        }
      }
      duration[i] = dates ? tasks[i].estimate! : 1;
      prior[i] = previous;
      last[i] = i;
    } else last[i] = previous;
    finish[i] = earliest + duration[i];
    if (duration[i] && (end < 0 || finish[i] > finish[end] || (finish[i] === finish[end] && i < end))) end = i;
  }

  const chain: string[] = [], deciding: string[] = [], timing = new Map<string, Timing>();
  for (let at = end; at >= 0; at = prior[at]) chain.push(tasks[at].id);
  chain.reverse();
  const result: Plan = { kind: dates && end >= 0 ? "criticalPath" : "longestOpenChain", missing, chain, deciding, timing };
  if (end < 0) return result;
  const latest = new Float64Array(size).fill(finish[end]);
  for (let k = network.order.length - 1; k >= 0; k--) {
    const i = network.order[k];
    if (scope && !scope.has(i)) continue;
    for (const j of network.before[i]) latest[j] = Math.min(latest[j], latest[i] - duration[i]);
  }
  for (let i = 0; i < tasks.length; i++) {
    if (!duration[i]) continue;
    const slack = latest[i] - finish[i], id = tasks[i].id;
    if (!slack) deciding.push(id);
    if (dates) timing.set(id, {
      start: dates.day(Math.floor(finish[i] - duration[i])), end: dates.day(Math.ceil(finish[i]) - 1), slack,
    });
  }
  if (dates) {
    result.expectedEnd = dates.day(Math.ceil(finish[end]) - 1);
    const singleEnd = network.ends.length === 1 ? tasks[index.get(network.ends[0])!].due : undefined;
    const due = target === undefined ? options.due ?? singleEnd : tasks[target].due ?? options.due;
    if (due) {
      result.due = due;
      const offset = dates.onOrAfter(due);
      result.margin = offset + Number(dates.day(offset) === due) - finish[end];
    }
  }
  return result;
}
