import { AsyncLocalStorage } from "node:async_hooks";
import assert from "node:assert/strict";

import { printsAs } from "./print.mjs";
import { systemError } from "./system-error.mjs";

const macrotask = globalThis.setImmediate;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const RANDOM_TEMPORARY = /\.\d+\.[a-z0-9]+\.tmp\b/g;
const activities = new AsyncLocalStorage();

export const never = () => new Promise(() => {});
export const inActivity = (name, work) => activities.run(name, work);
export const currentActivity = () => activities.getStore() ?? "";

export class ProgramEnded extends Error {
  constructor(label) {
    super(`The program ended at ${label}; a synchronous operation cannot stay unanswered, so it throws`);
    this.name = "ProgramEnded";
  }
}

export function createNames() {
  const names = new Map();
  const counts = new Map();
  return (text, owner) => String(text)
    .replace(RANDOM_TEMPORARY, ".tmp")
    .replace(UUID, id => {
      const key = id.toLowerCase();
      if (!names.has(key)) {
        const count = (counts.get(owner) ?? 0) + 1;
        counts.set(owner, count);
        names.set(key, `<${owner || "id"}${count}>`);
      }
      return names.get(key);
    });
}

function matcherOf(filter) {
  if (filter === undefined || filter === null) return () => true;
  if (filter instanceof RegExp) return value => value !== undefined && new RegExp(filter.source, filter.flags.replace("g", "")).test(value);
  if (typeof filter === "function") return filter;
  if (Array.isArray(filter)) return value => filter.includes(value);
  return value => value === filter;
}

function errorOf(failure, entry) {
  if (failure instanceof Error) return failure;
  if (typeof failure === "function") return failure(entry);
  return systemError(failure, entry.op, entry.target, entry.dest);
}

export function createGate({ clock = null, owner = "", names = createNames() } = {}) {
  const log = [];
  const rules = [];
  const occurrences = new Map();
  let schedule = null;
  let program = { ended: false, endings: new Set() };

  const enter = operation => {
    const who = currentActivity() || owner;
    const path = operation.path === undefined ? undefined : names(operation.path, who);
    const to = operation.to === undefined ? undefined : names(operation.to, who);
    const plain = [who && `${who}:`, operation.op, path, to !== undefined && `-> ${to}`].filter(Boolean).join(" ");
    const occurrence = (occurrences.get(plain) ?? 0) + 1;
    occurrences.set(plain, occurrence);
    const entry = { write: false, sync: false, ...operation, n: log.length + 1, owner: who, label: occurrence > 1 ? `${plain} #${occurrence}` : plain, state: "waiting" };
    log.push(entry);
    return entry;
  };

  const planFor = entry => rules.filter(rule => {
    const fits = rule.fitsOp(entry) && (rule.fitsPath(entry.path) || rule.fitsPath(entry.to)) && rule.fitsOwner(entry.owner);
    if (!fits) return false;
    rule.seen += 1;
    if (rule.seen < rule.nth || rule.seen >= rule.nth + rule.times) return false;
    rule.used += 1;
    return true;
  });

  const endNow = (ending, entry) => {
    entry.state = "cut";
    ending.ended = true;
    for (const listener of [...ending.endings]) listener(entry);
  };

  const refusal = (plan, entry, steps) => {
    const torn = plan.find(rule => rule.action === "tear");
    if (torn) {
      if (!steps.half) throw new Error(`${entry.label} happens in one step and cannot be torn`);
      steps.half(torn.keep);
      return errorOf(torn.failure, entry);
    }
    const failing = plan.find(rule => rule.action === "fail");
    return failing ? errorOf(failing.failure, entry) : null;
  };

  const stageOf = (running, entry, steps) => {
    const stage = running.cut?.(entry, { canTear: Boolean(steps.half) }) ?? null;
    if (stage !== null && !["before", "inside", "after"].includes(stage)) throw new Error(`A program ends before, inside or after an operation, not ${JSON.stringify(stage)}`);
    return stage;
  };

  async function execute(running, entry, plan, steps) {
    for (const rule of plan) if (rule.action === "before") await rule.hook(entry);
    const stage = stageOf(running, entry, steps);
    if (stage === "before" || running.ended) {
      endNow(running, entry);
      return never();
    }
    if (stage === "inside") {
      steps.half?.(0.5);
      endNow(running, entry);
      return never();
    }
    const refused = refusal(plan, entry, steps);
    if (refused) {
      entry.state = "failed";
      throw refused;
    }
    try {
      const value = await steps.whole();
      entry.state = "done";
      for (const rule of plan) if (rule.action === "after") await rule.hook(entry);
      if (stage === "after") {
        endNow(running, entry);
        return never();
      }
      return running.ended ? never() : value;
    } catch (error) {
      if (entry.state === "waiting") entry.state = "failed";
      if (stage === "after") {
        endNow(running, entry);
        return never();
      }
      if (running.ended) return never();
      throw error;
    }
  }

  const tracked = work => (clock ? clock.track(work) : work);

  async function perform(operation, steps, running = program) {
    if (running.ended) return never();
    const entry = enter(operation);
    const plan = planFor(entry);
    for (const rule of plan) {
      if (rule.action === "hold") await rule.arrive(entry);
      if (rule.action === "delay") await new Promise(resolve => (clock ?? globalThis).setTimeout(resolve, rule.ms));
    }
    if (running.ended) return never();
    const outcome = async () => {
      if (running.ended) return { ended: true };
      const { promise, resolve } = Promise.withResolvers();
      const onEnd = () => resolve({ ended: true });
      running.endings.add(onEnd);
      try {
        return await Promise.race([execute(running, entry, plan, steps).then(value => ({ value }), error => ({ error })), promise]);
      } finally {
        running.endings.delete(onEnd);
      }
    };
    const turned = async () => {
      if (steps.turn !== false) await new Promise(resolve => macrotask(resolve));
      return outcome();
    };
    const result = await (schedule ? schedule.pass(entry, outcome) : tracked(turned()));
    if (result.ended) return never();
    if (Object.hasOwn(result, "error")) throw result.error;
    return result.value;
  }

  function performSync(operation, steps, running = program) {
    if (running.ended) throw new ProgramEnded(`${operation.op} ${operation.path ?? ""}`);
    const entry = enter({ ...operation, sync: true });
    const plan = planFor(entry);
    for (const rule of plan) {
      if (rule.action === "hold" || rule.action === "delay") throw new Error(`${entry.label} is synchronous and cannot wait for a ${rule.action}`);
      if (rule.action === "before") rule.hook(entry);
    }
    const stage = stageOf(running, entry, steps);
    if (stage === "before" || stage === "inside") {
      if (stage === "inside") steps.half?.(0.5);
      endNow(running, entry);
      throw new ProgramEnded(entry.label);
    }
    const refused = refusal(plan, entry, steps);
    if (refused) {
      entry.state = "failed";
      throw refused;
    }
    let value;
    try {
      value = steps.whole();
      entry.state = "done";
    } catch (error) {
      entry.state = "failed";
      if (stage !== "after") throw error;
    }
    for (const rule of plan) if (rule.action === "after") rule.hook(entry);
    if (stage === "after") {
      endNow(running, entry);
      throw new ProgramEnded(entry.label);
    }
    return value;
  }

  const addRule = (action, op, { path, owner: ruleOwner, nth = 1, times = 1 } = {}, extra = {}) => {
    if (!Number.isInteger(nth) || nth < 1) throw new Error(`nth counts matching operations from 1, not ${nth}`);
    const fitsName = matcherOf(op === "writes" || op === "reads" || op === "*" ? undefined : op);
    const fitsOp = entry => (op === "writes" ? entry.write : op === "reads" ? !entry.write : fitsName(entry.op));
    const rule = { action, describe: `${action} ${op instanceof RegExp || Array.isArray(op) ? String(op) : op}${path === undefined ? "" : ` ${path}`}`, fitsOp, fitsPath: matcherOf(path), fitsOwner: matcherOf(ruleOwner), nth, times, seen: 0, used: 0, ...extra };
    rules.push(rule);
    return rule;
  };

  const faults = {
    fail(op, { code = "EIO", ...filter } = {}) {
      addRule("fail", op, filter, { failure: code });
    },
    tear(op, { keep = 0.5, code = "EIO", ...filter } = {}) {
      addRule("tear", op, filter, { keep, failure: code });
    },
    delay(op, { ms, ...filter } = {}) {
      if (!Number.isFinite(ms)) throw new Error("A delay needs ms");
      addRule("delay", op, filter, { ms });
    },
    before(op, filter, hook) {
      addRule("before", op, filter, { hook });
    },
    after(op, filter, hook) {
      addRule("after", op, filter, { hook });
    },
    hold(op, filter = {}) {
      let release;
      let reach;
      const released = new Promise(resolve => { release = resolve; });
      const reached = new Promise(resolve => { reach = resolve; });
      const rule = addRule("hold", op, filter, { arrive: entry => { reach(entry); return released; } });
      return { reached, release: () => { rule.released = true; release(); } };
    },
    clear() {
      rules.length = 0;
    },
    unused: () => rules.filter(rule => rule.used === 0).map(rule => rule.describe),
    assertUsed() {
      assert.deepEqual(faults.unused(), [], "A fault that no operation met tests nothing");
    },
  };

  const gate = {
    log,
    faults,
    perform,
    performSync,
    labels: ({ writes = false } = {}) => log.filter(entry => !writes || entry.write).map(entry => entry.label),
    get program() {
      return program;
    },
    get clock() { return clock; },
    attachClock(next) {
      const source = next.source ?? next;
      if (clock && source !== clock) throw new Error("The disk already uses another clock");
      clock = source;
    },
    cutWith(cut) {
      program.cut = cut;
    },
    end() {
      if (!program.ended) endNow(program, { label: "the test", state: "cut" });
    },
    restart() {
      if (!program.ended) endNow(program, { label: "the restart", state: "cut" });
      program = { ended: false, endings: new Set() };
      occurrences.clear();
      log.length = 0;
      return program;
    },
    control(next) {
      schedule = next;
    },
  };
  return printsAs(gate, () => `gate${owner && ` of ${owner}`} after ${log.length} operations`);
}
