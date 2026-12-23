import assert from "node:assert/strict";

import { createClock } from "./clock.mjs";
import { createMemoryDisk } from "./disk.mjs";
import { createGate, createNames, inActivity } from "./gate.mjs";
import { createProgram } from "./program.mjs";
import { createRandom, defaultSeed, shrinkSequence, SEED_VARIABLE } from "./random.mjs";

export const DEFAULT_SWAPS = 2;
export const DEFAULT_RUNS = 400;
export const DEFAULT_RANDOM_RUNS = 200;
export const SLOWEST_OPERATION_MS = 30_000;
const MAX_STEPS = 20_000;
const TRACE_LINES = 60;

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
const quoted = value => JSON.stringify(value);
const fingerprint = error => `${error?.name}: ${String(error?.message ?? error).split("\n")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "id").replace(/\d+/g, "0")}`;

function createSchedule() {
  const waiting = [];
  return {
    waiting,
    async pass(entry, work) {
      const go = deferred();
      const finished = deferred();
      waiting.push({ entry, label: entry.label, owner: entry.owner, go: go.resolve, finished: finished.promise });
      await go.promise;
      const result = await work();
      finished.resolve();
      return result;
    },
  };
}

function createContext({ clock, random, schedule, activities, cleanups }) {
  const names = createNames();
  const gate = createGate({ clock, names });
  gate.control(schedule);
  const control = target => {
    (target.gate ?? target.disk.gate).control(schedule);
    return target;
  };
  const context = {
    clock,
    random,
    gate,
    faults: gate.faults,
    control,
    disk: (files, options) => control(createMemoryDisk(files, { clock, names, ...options })),
    program: (options = {}) => {
      const disk = options.disk ?? context.disk(options.files, { platform: options.platform });
      return createProgram({ clock, random, ...options, disk });
    },
    step: (label, work = () => undefined) => gate.perform({ op: label }, { whole: async () => work() }),
    run(name, work) {
      if (activities.has(name)) throw new Error(`Two activities are called ${quoted(name)}`);
      activities.set(name, "running");
      return inActivity(name, async () => {
        try {
          await context.step("start");
          return await work();
        } finally {
          activities.set(name, "done");
        }
      });
    },
    after: cleanup => { cleanups.push(cleanup); },
  };
  return context;
}

function byPreference(options, current) {
  const own = options.filter(option => !option.time && option.owner === current);
  return [...own, ...options.filter(option => !option.time && option.owner !== current), ...options.filter(option => option.time)];
}

async function playOnce(scenario, choose, { seed, timers, stay = true }) {
  const clock = createClock();
  clock.govern();
  const random = createRandom(seed);
  const schedule = createSchedule();
  const activities = new Map();
  const cleanups = [];
  const trace = [];
  const context = createContext({ clock, random, schedule, activities, cleanups });
  const timeLabels = new Map();
  let outcome = null;
  let current = null;
  Promise.resolve().then(() => scenario(context)).then(() => { outcome = { error: null }; }, error => { outcome = { error: error ?? new Error("The scenario rejected without a reason") }; });

  const timerOption = () => {
    const next = clock.pending().find(entry => Number.isFinite(entry.inMs));
    if (!next || (schedule.waiting.length && (!timers || next.inMs > SLOWEST_OPERATION_MS))) return [];
    return [{ time: true, owner: "time", label: `time: ${next.kind} after ${next.waitMs} ms` }];
  };
  const numbered = option => {
    if (!option.time) return option;
    const count = (timeLabels.get(option.label) ?? 0) + 1;
    return { ...option, plain: option.label, label: count > 1 ? `${option.label} #${count}` : option.label };
  };

  try {
    for (;;) {
      await clock.settle();
      if (outcome) break;
      if (trace.length >= MAX_STEPS) throw new Error(`The scenario did not end after ${MAX_STEPS} operations; the last one: ${trace.at(-1).label}`);
      const arrived = [...schedule.waiting, ...timerOption().map(numbered)];
      const options = stay ? byPreference(arrived, current) : arrived;
      if (!options.length) {
        const open = [...activities].filter(([, state]) => state === "running").map(([name]) => name);
        throw new Error(`The scenario stands still: nothing it waits for can happen any more${open.length ? `; unfinished: ${open.join(", ")}` : ""}`);
      }
      const index = choose(options, trace.length);
      const chosen = options[index];
      trace.push({ label: chosen.label, index, options: options.map(({ label, owner, time }) => ({ label, owner, time: Boolean(time) })) });
      if (chosen.time) {
        timeLabels.set(chosen.plain, (timeLabels.get(chosen.plain) ?? 0) + 1);
        await clock.next();
        continue;
      }
      current = chosen.owner;
      schedule.waiting.splice(schedule.waiting.indexOf(chosen), 1);
      chosen.go();
      await chosen.finished;
    }
  } catch (error) {
    outcome ??= { error };
  } finally {
    clock.dispose();
    for (const cleanup of cleanups.reverse()) await cleanup();
  }
  return { error: outcome.error, trace };
}

const usual = () => 0;

function following(swaps) {
  const wanted = new Map(swaps.map(({ step, index }) => [step, index]));
  return (options, step) => wanted.get(step) ?? 0;
}

function honouring(pairs) {
  const done = new Set();
  const missed = new Set();
  const choose = options => {
    const labels = new Set(options.map(option => option.label));
    const holds = option => pairs.some(([first, second]) => second === option.label && !done.has(first) && !missed.has(`${first}\n${second}`));
    let index = options.findIndex(option => !holds(option) && !option.time);
    if (index < 0) {
      const named = options.findIndex(option => option.time && pairs.some(([first]) => first === option.label));
      index = named >= 0 ? named : 0;
      if (named < 0) for (const [first, second] of pairs) if (second === options[0].label && !done.has(first) && !labels.has(first)) missed.add(`${first}\n${second}`);
    }
    done.add(options[index].label);
    return index;
  };
  return { choose, missed: () => pairs.filter(([first, second]) => missed.has(`${first}\n${second}`) || !done.has(first)) };
}

function pairsOf(trace) {
  const order = new Map(trace.map(({ label }, step) => [label, step]));
  let current = null;
  return trace.flatMap(({ label, options }) => {
    const chosen = options.find(option => option.label === label);
    const passed = byPreference(options, current);
    if (!chosen.time) current = chosen.owner;
    return passed.slice(0, passed.indexOf(chosen)).filter(option => order.get(option.label) !== undefined || !option.time).map(option => [label, option.label]);
  });
}

function swapsAfter(trace, from) {
  const found = [];
  for (let step = from; step < trace.length; step += 1) {
    const { options } = trace[step];
    const seen = new Set([options[0].owner]);
    options.forEach((option, index) => {
      if (index === 0) return;
      const rank = option.time ? 1 : seen.has(option.owner) ? 2 : 0;
      seen.add(option.owner);
      found.push({ step, index, rank });
    });
  }
  return found;
}

function assertSamePast(expected, trace, steps) {
  for (let step = 0; step < steps; step += 1) {
    const [before, now] = [expected[step], trace[step]];
    if (before && now && before.options.map(option => option.label).join("\n") === now.options.map(option => option.label).join("\n")) continue;
    throw new Error([
      `The scenario is not repeatable, so its orders cannot be explored. The same choices led to different operations at step ${step + 1}:`,
      `  first:  ${before?.options.map(option => option.label).join(" | ") ?? "the end"}`,
      `  now:    ${now?.options.map(option => option.label).join(" | ") ?? "the end"}`,
      "Take the time, the timers and random values from the scenario's clock, random and program, not from the process.",
    ].join("\n"));
  }
}

export function replayText(pairs) {
  return pairs.length ? ["replay: [", ...pairs.map(pair => `  [${pair.map(quoted).join(", ")}],`), "],"].join("\n") : "replay: [],";
}

function traceText(trace) {
  const lines = trace.map(({ label, index, options }) => (index ? `  ${label}      <- overtakes ${options.slice(0, index).map(option => option.label).join(" and ")}` : `  ${label}`));
  if (lines.length <= TRACE_LINES) return lines.join("\n");
  const cut = lines.length - TRACE_LINES;
  return [...lines.slice(0, TRACE_LINES / 2), `  ... ${cut} more ...`, ...lines.slice(-TRACE_LINES / 2)].join("\n");
}

function failureOf({ error, trace, pairs, where }) {
  const message = [
    `${where} fails: ${error?.message ?? error}`,
    "",
    "The order of the operations:",
    traceText(trace),
    "",
    pairs.length ? "To keep this order as a fixed test, pass explore() this option (in each pair the first operation runs before the second):" : "This is the usual order, one activity after the other. To keep it as a fixed test, pass explore() this option:",
    replayText(pairs),
  ].join("\n");
  const failure = new assert.AssertionError({ message, operator: "explore" });
  failure.cause = error;
  failure.replay = pairs;
  return failure;
}

function createExplorer(scenario, seed, timers) {
  const settings = { seed, timers };
  const play = choose => playOnce(scenario, choose, settings);
  const playPairs = async pairs => {
    const { choose, missed } = honouring(pairs);
    return { ...(await play(choose)), missed: missed() };
  };
  const fail = async ({ error, trace }, where) => {
    const wanted = fingerprint(error);
    const same = result => result.error && fingerprint(result.error) === wanted;
    let pairs = pairsOf(trace);
    let shown = { error, trace };
    if (pairs.length && same(await playPairs(pairs))) {
      const alone = await playPairs([]);
      pairs = same(alone) ? [] : pairs.length > 1 ? await shrinkSequence(pairs, async list => same(await playPairs(list))) : pairs;
      shown = await playPairs(pairs);
    }
    throw failureOf({ ...shown, pairs, where });
  };

  const first = async () => {
    const result = await play(usual);
    if (result.error) await fail(result, "The usual order, one activity after the other,");
    return result.trace;
  };
  const arrival = async () => {
    const result = await playOnce(scenario, usual, { ...settings, stay: false });
    if (result.error) await fail(result, "The order first come, first served");
  };
  const swap = async ({ path, from }, number) => {
    const result = await play(following(path));
    assertSamePast(from, result.trace, path.at(-1).step + 1);
    if (result.error) await fail(result, `Order ${number}, with ${path.length} ${path.length === 1 ? "operation" : "operations"} overtaking,`);
    return { path, trace: result.trace };
  };
  return { play, playPairs, fail, first, arrival, swap };
}

function orderedSwaps(level, room, picker) {
  const branches = level.flatMap(({ path, trace }) => swapsAfter(trace, path.length ? path.at(-1).step + 1 : 0).map(swap => ({ path: [...path, swap], rank: swap.rank, from: trace })));
  return [0, 1, 2].flatMap(rank => {
    const list = branches.filter(branch => branch.rank === rank);
    return branches.length > room ? picker.shuffle(list) : list;
  });
}

export function oneSwapCases(scenario, { runs, seed = defaultSeed(), timers = true } = {}) {
  if (!Number.isSafeInteger(runs) || runs < 2) throw new RangeError("One-swap cases need at least two runs");
  const { first, arrival, swap } = createExplorer(scenario, seed, timers);
  let plan;
  const orders = () => plan ??= first().then(trace => orderedSwaps([{ path: [], trace }], runs - 2, createRandom(seed)).slice(0, runs - 2));
  const cases = [["one activity after another", async () => { await orders(); }], ["first come, first served", arrival]];
  for (let i = 0; i < runs - 2; i++) {
    cases.push([`single swap ${i + 1}`, async () => {
      const branch = (await orders())[i];
      if (!branch) throw new Error(`No swap ${i + 1} is available in this scenario`);
      await swap(branch, i + 3);
    }]);
  }
  return cases;
}

export async function explore(scenario, { orders = "all", swaps = DEFAULT_SWAPS, runs, replay, seed = defaultSeed(), timers = true, onReplay } = {}) {
  const { play, playPairs, fail, first, arrival, swap } = createExplorer(scenario, seed, timers);
  if (replay) {
    const result = await playPairs(replay);
    onReplay?.({ followed: result.missed.length === 0, missed: result.missed });
    if (result.error) throw failureOf({ ...result, pairs: replay, where: "The replayed order" });
    return { runs: 1, complete: false, followed: result.missed.length === 0, missed: result.missed };
  }

  const trace = await first();
  await arrival();
  let played = 2;

  if (orders === "random") {
    const limit = runs ?? DEFAULT_RANDOM_RUNS;
    for (let turn = 1; turn < limit; turn += 1) {
      played = turn + 1;
      const picker = createRandom((seed + turn * 1013904223) >>> 0);
      const result = await play(options => picker.int(0, options.length - 1));
      if (result.error) await fail(result, `Random order ${turn} (${SEED_VARIABLE}=${seed})`);
    }
    return { runs: played, complete: false };
  }
  if (orders !== "all") throw new Error(`orders is "all" or "random", not ${quoted(orders)}`);

  const limit = runs ?? DEFAULT_RUNS;
  const picker = createRandom(seed);
  let level = [{ path: [], trace }];
  for (let depth = 1; depth <= swaps; depth += 1) {
    const room = limit - played;
    const ordered = orderedSwaps(level, room, picker);
    const next = [];
    for (const branch of ordered.slice(0, room)) next.push(await swap(branch, ++played));
    if (ordered.length > room) return { runs: played, complete: false, swaps: depth - 1 };
    level = next;
    if (!level.length) break;
  }
  return { runs: played, complete: true, swaps };
}
