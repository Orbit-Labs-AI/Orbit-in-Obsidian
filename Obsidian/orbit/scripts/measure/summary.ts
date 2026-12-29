import type { Variant } from "./launch.ts";
import { range } from "./sample.ts";

type Limit = { overBare: number } | { absolute: number };
type Limits = Record<string, Limit>;
interface Sample { variant: Variant; values: Record<string, number> }

export function summarize(samples: Sample[], limits: Limits) {
  return Object.fromEntries(Object.entries(limits).map(([key, limit]) => {
    const numbers = (variant: Variant) => samples.filter(row => row.variant === variant).map(row => row.values[key] ?? NaN);
    const floor = numbers("bare"), current = numbers("candidate");
    const bare = range(floor), candidate = range(current), legacy = range(numbers("legacy"));
    const relative = "overBare" in limit;
    const worst = !candidate || relative && (!bare || current.length !== floor.length) ? null :
      Math.max(...current.map((value, i) => relative ? value - floor[i]! : value));
    const passed = worst === null ? null : worst <= (relative ? limit.overBare : limit.absolute);
    return [key, { bare, legacy, candidate, limit, worst, passed }] as const;
  }));
}

const MiB = 1024 ** 2;
const startup = (prefix: string, usable: number, answer: number, quiet: number): Limits => ({
  [prefix + ".usableMs"]: { overBare: usable }, [prefix + ".answerMs"]: { overBare: answer },
  [prefix + ".quietMs"]: { overBare: quiet }, [prefix + ".heap"]: { overBare: 15 * MiB },
  [prefix + ".footprint"]: { overBare: 64 * MiB },
});

export function budgets(exercising: boolean, minutes: number) {
  const retained = { retainedHeap: { overBare: 30 * MiB }, retainedFootprint: { overBare: 100 * MiB } };
  if (minutes) return {
    ...retained,
    cpuMs: { overBare: minutes * 20 }, wakeups: { overBare: minutes * 2 }, interrupts: { overBare: minutes * 12 },
    reads: { overBare: minutes * 2 }, programs: { overBare: 0 },
    heapGrowth: { absolute: 2 * MiB }, footprintGrowth: { absolute: 10 * MiB },
  } satisfies Limits;
  const limits = { ...startup("cold", 150, 450, 2000), ...startup("warm", 30, 150, 300) };
  if (exercising) {
    Object.assign(limits, retained);
    limits.boardElements = { absolute: 1000 };
    for (const [name, absolute] of Object.entries({ board: 150, task: 100, write: 35, comment: 200, settings: 120, search: 100 })) {
      limits[name + ".visibleMs"] = { absolute };
      limits[name + ".blockMs"] = { absolute: 50 };
    }
    limits.heapGrowth = { absolute: 5 * MiB };
    limits.footprintGrowth = { absolute: 20 * MiB };
  }
  return limits;
}

interface IdleReceipt {
  time: number;
  corpus: string;
  machine: object;
  sizes: { candidate: { sha256: string } };
  plan: { mode: string; minutes: number };
  observations: readonly [Sample];
  rows: readonly [{ warm: { version: string }; quiet: { elapsedMs: number } }];
}

export function combineIdle(files: IdleReceipt[]) {
  const first = files[0];
  if (!first) throw new Error("No idle receipts");
  const { minutes } = first.plan;
  const board = files.some(file => file.plan.mode === "board");
  const identity = (file: IdleReceipt) => JSON.stringify([file.sizes.candidate.sha256, file.machine, file.corpus, file.rows[0].warm.version, file.plan.minutes]);
  const times = new Set<number>(), samples: Sample[] = [];
  for (const file of files.toSorted((a, b) => a.time - b.time)) {
    if (times.has(file.time) || !Number.isFinite(file.time)) throw new Error("Missing or duplicate run time");
    times.add(file.time);
    const observation = file.observations[0];
    const expected = board && observation.variant !== "bare" ? "board" : "closed";
    if (identity(file) !== identity(first) || file.plan.mode !== expected ||
      ![5, 10].includes(minutes) || Math.abs(file.rows[0].quiet.elapsedMs - 60_000 * minutes) > 1000) {
      throw new Error("Cannot compare different builds, machines, corpora, board states or durations");
    }
    if (observation.variant !== ["legacy", "candidate", "bare"][samples.length % 3]) throw new Error("Out-of-order idle sample");
    samples.push(observation);
  }
  return { board, minutes, machine: first.machine, corpus: first.corpus, summary: summarize(samples, budgets(false, minutes)) };
}
