import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  LOAD_DEADLINE_MS,
  LOAD_TIMEOUT_CODE,
  LOAD_PHASES,
  createLoadState,
  loadTimeoutError,
  isBusyPhase,
} = require("../ui/load-state.js");

const settle = () => new Promise(resolve => setImmediate(resolve));

function fakeClock() {
  let time = 0;
  let serial = 0;
  const timers = new Map();
  const due = () => [...timers.values()].sort((a, b) => a.at - b.at || a.id - b.id)[0];
  return {
    now: () => time,
    setTimer(callback, ms) {
      const id = ++serial;
      timers.set(id, { id, at: time + Math.max(0, Number(ms) || 0), callback });
      return id;
    },
    clearTimer(id) { timers.delete(id); },
    get pending() { return timers.size; },
    async advance(ms) {
      const end = time + ms;
      await settle();
      for (let next = due(); next && next.at <= end; next = due()) {
        time = next.at;
        timers.delete(next.id);
        next.callback();
        await settle();
      }
      time = end;
      await settle();
    },
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function harness(options = {}) {
  const clock = fakeClock();
  const seen = [];
  const state = createLoadState({
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onChange: snapshot => {
      seen.push({ snapshot, busy: state.busy });
      options.listener?.(snapshot);
    },
    ...options.state,
  });
  return { clock, seen, state };
}

function controlledRun() {
  const calls = [];
  const run = context => {
    const step = deferred();
    calls.push({ ...step, context });
    return step.promise;
  };
  return { run, calls };
}

describe("load state: an indicator always ends (contract section 5)", () => {
  it("a load that never settles ends in error with ORBIT_LOAD_TIMEOUT at the deadline, and busy falls", async () => {
    const { clock, state } = harness();
    let calls = 0;
    const settled = state.request(() => { calls++; return new Promise(() => {}); });
    assert.equal(state.snapshot.phase, "loading");
    assert.equal(state.busy, true);
    await clock.advance(LOAD_DEADLINE_MS - 1);
    assert.equal(state.snapshot.phase, "loading");
    assert.equal(state.busy, true);
    await clock.advance(1);
    assert.equal(state.snapshot.phase, "error");
    assert.equal(state.snapshot.error.code, LOAD_TIMEOUT_CODE);
    assert.equal(state.busy, false);
    assert.equal(clock.pending, 0);
    const snapshot = await settled;
    assert.equal(snapshot, state.snapshot);
    assert.equal(calls, 1);
  });

  it("retry runs the last request again after a timeout", async () => {
    const { clock, state } = harness({ state: { deadlineMs: 50 } });
    const { run, calls } = controlledRun();
    void state.request(run, { quiet: true });
    await clock.advance(50);
    assert.equal(state.snapshot.error.code, LOAD_TIMEOUT_CODE);
    const again = state.retry();
    assert.equal(calls.length, 2);
    assert.equal(state.snapshot.phase, "loading");
    assert.equal(state.snapshot.quiet, true);
    assert.equal(calls[0].context.signal.aborted, true);
    calls[1].resolve(["row"]);
    assert.deepEqual((await again).value, ["row"]);
  });

  it("a late value of a timed-out request is applied while no newer request exists", async () => {
    const { clock, state, seen } = harness({ state: { deadlineMs: 100 } });
    const { run, calls } = controlledRun();
    void state.request(run);
    await clock.advance(100);
    assert.equal(state.snapshot.phase, "error");
    assert.equal(calls[0].context.signal.aborted, false);
    calls[0].resolve("late");
    await settle();
    assert.equal(state.snapshot.phase, "ready");
    assert.equal(state.snapshot.value, "late");
    assert.equal(state.snapshot.error, null);
    assert.equal(seen.at(-1).snapshot, state.snapshot);
  });

  it("a late value of a timed-out request is dropped once a newer request exists", async () => {
    const { clock, state } = harness({ state: { deadlineMs: 100 } });
    const first = controlledRun();
    const second = controlledRun();
    void state.request(first.run);
    await clock.advance(100);
    void state.request(second.run);
    assert.equal(first.calls[0].context.signal.aborted, true);
    first.calls[0].resolve("late");
    await settle();
    assert.equal(state.snapshot.phase, "loading");
    assert.equal(state.snapshot.value, null);
    second.calls[0].resolve("fresh");
    await settle();
    assert.equal(state.snapshot.value, "fresh");
  });

  it("the deadline is an idle deadline: each progress report restarts it, so a load that keeps reporting never times out and one that stops ends in error deadlineMs after its last report", async () => {
    const { clock, state } = harness({ state: { deadlineMs: 1000 } });
    const { run, calls } = controlledRun();
    const settled = state.request(run);
    const { progress } = calls[0].context;
    for (let report = 1; report <= 20; report++) {
      await clock.advance(999);
      progress({ done: report, total: 40, partial: [`chunk ${report}`] });
      assert.equal(state.snapshot.phase, "loading", `report ${report}`);
      assert.equal(state.busy, true);
      assert.equal(clock.pending, 1);
    }
    await clock.advance(999);
    assert.equal(state.snapshot.phase, "loading");
    await clock.advance(1);
    assert.equal(state.snapshot.phase, "error");
    assert.equal(state.snapshot.error.code, LOAD_TIMEOUT_CODE);
    assert.deepEqual(state.snapshot.value, ["chunk 20"]);
    assert.equal(state.busy, false);
    assert.equal(clock.pending, 0);
    assert.equal(await settled, state.snapshot);
    progress({ partial: ["too late"] });
    assert.equal(clock.pending, 0);
    assert.equal(calls[0].context.signal.aborted, false);
  });

  it("the deadline counts from the start of each request or its last progress report, and falls back to LOAD_DEADLINE_MS for a value that is not a positive number", async () => {
    for (const deadlineMs of [0, -5, Number.NaN, Infinity, "soon"]) {
      const { clock, state } = harness({ state: { deadlineMs } });
      void state.request(() => new Promise(() => {}));
      await clock.advance(LOAD_DEADLINE_MS - 1);
      assert.equal(state.busy, true, String(deadlineMs));
      await clock.advance(1);
      assert.equal(state.busy, false, String(deadlineMs));
    }
    const error = loadTimeoutError(250);
    assert.equal(error.code, LOAD_TIMEOUT_CODE);
    assert.equal(error.deadlineMs, 250);
    assert.ok(error instanceof Error);
  });

  it("a superseded request never changes phase, value or busy, and its signal is aborted", async () => {
    const { state, seen } = harness();
    const { run, calls } = controlledRun();
    void state.request(run);
    void state.request(run);
    const [older, newer] = calls;
    assert.equal(older.context.signal.aborted, true);
    assert.equal(newer.context.signal.aborted, false);
    const count = seen.length;
    older.context.progress({ partial: "stale partial", done: 1, total: 2 });
    older.resolve("stale");
    await settle();
    assert.equal(seen.length, count);
    assert.equal(state.snapshot.phase, "loading");
    assert.equal(state.snapshot.value, null);
    assert.equal(state.busy, true);
    newer.resolve("fresh");
    await settle();
    assert.equal(state.snapshot.phase, "ready");
    assert.equal(state.snapshot.value, "fresh");
    assert.equal(state.snapshot.requestId, 2);
    assert.equal(state.busy, false);
  });

  it("a superseded request that fails leaves the newer request in charge", async () => {
    const { state } = harness();
    const { run, calls } = controlledRun();
    void state.request(run);
    void state.request(run);
    calls[0].reject(new Error("old failure"));
    await settle();
    assert.equal(state.snapshot.phase, "loading");
    assert.equal(state.snapshot.error, null);
    assert.equal(state.busy, true);
  });

  it("busy is derived from the newest request and matches a loading or refreshing phase", async () => {
    const { state, seen } = harness();
    const { run, calls } = controlledRun();
    void state.request(run);
    calls[0].resolve(1);
    await settle();
    void state.request(run);
    calls[1].reject(new Error("no"));
    await settle();
    for (const { snapshot, busy } of seen) assert.equal(busy, isBusyPhase(snapshot.phase));
    assert.deepEqual(seen.map(entry => entry.snapshot.phase), ["loading", "ready", "refreshing", "error"]);
    assert.ok(Object.isFrozen(state.snapshot));
    assert.ok(LOAD_PHASES.includes(state.snapshot.phase));
  });

  it("stale-while-revalidate: a request with a value on screen refreshes and keeps the value", async () => {
    const { state } = harness();
    const { run, calls } = controlledRun();
    void state.request(run);
    calls[0].resolve(["a"]);
    await settle();
    const shown = state.snapshot.value;
    void state.request(run);
    assert.equal(state.snapshot.phase, "refreshing");
    assert.equal(state.snapshot.value, shown);
    calls[1].resolve(["a", "b"]);
    await settle();
    assert.equal(state.snapshot.phase, "ready");
    assert.deepEqual(state.snapshot.value, ["a", "b"]);
  });

  it("a failed refresh keeps the value and adds the error beside it, and a quiet one says it was quiet", async () => {
    const { state } = harness();
    const { run, calls } = controlledRun();
    void state.request(run);
    calls[0].resolve("shown");
    await settle();
    void state.request(run, { quiet: true });
    calls[1].reject(new Error("offline"));
    await settle();
    assert.equal(state.snapshot.phase, "error");
    assert.equal(state.snapshot.value, "shown");
    assert.equal(state.snapshot.error.message, "offline");
    assert.equal(state.snapshot.quiet, true);
    void state.request(run);
    assert.equal(state.snapshot.error, null);
    assert.equal(state.snapshot.quiet, false);
  });

  it("keepValue false drops the value and loads from nothing", async () => {
    const { state } = harness();
    const { run, calls } = controlledRun();
    void state.request(run);
    calls[0].resolve("old range");
    await settle();
    void state.request(run, { keepValue: false });
    assert.equal(state.snapshot.phase, "loading");
    assert.equal(state.snapshot.value, null);
    calls[1].reject("not a real error");
    await settle();
    assert.equal(state.snapshot.phase, "error");
    assert.equal(state.snapshot.value, null);
    assert.ok(state.snapshot.error instanceof Error);
    assert.equal(state.snapshot.error.message, "not a real error");
  });

  it("streaming: a partial result replaces the value in place, keeps the phase and reports progress", async () => {
    const { state, seen } = harness();
    const { run, calls } = controlledRun();
    void state.request(run);
    const { progress } = calls[0].context;
    progress({ partial: ["day 1"], done: 1, total: 3 });
    assert.equal(state.snapshot.phase, "loading");
    assert.deepEqual(state.snapshot.value, ["day 1"]);
    assert.deepEqual(state.snapshot.progress, { done: 1, total: 3 });
    progress({ done: 2, total: 3 });
    assert.deepEqual(state.snapshot.value, ["day 1"]);
    assert.deepEqual(state.snapshot.progress, { done: 2, total: 3 });
    progress({ partial: ["day 1", "day 2"] });
    assert.deepEqual(state.snapshot.progress, { done: 2, total: 3 });
    progress({ done: "x", total: -1 });
    assert.deepEqual(state.snapshot.progress, { done: null, total: null });
    assert.deepEqual(seen.map(entry => entry.snapshot.phase), ["loading", "loading", "loading", "loading", "loading"]);
    calls[0].resolve(["day 1", "day 2", "day 3"]);
    await settle();
    assert.equal(state.snapshot.phase, "ready");
    assert.equal(state.snapshot.progress, null);
    progress({ partial: ["after the end"] });
    assert.deepEqual(state.snapshot.value, ["day 1", "day 2", "day 3"]);
  });

  it("a stream that fails keeps its partial content beside the error", async () => {
    const { clock, state } = harness({ state: { deadlineMs: 1000 } });
    const { run, calls } = controlledRun();
    void state.request(run);
    calls[0].context.progress({ partial: ["first chunk"], done: 1, total: 4 });
    await clock.advance(1000);
    assert.equal(state.snapshot.phase, "error");
    assert.equal(state.snapshot.error.code, LOAD_TIMEOUT_CODE);
    assert.deepEqual(state.snapshot.value, ["first chunk"]);
  });

  it("coalescing: a burst of N coalesced requests during a run gives at most two runs, and busy falls after the last one", async () => {
    const { state, seen } = harness();
    const { run, calls } = controlledRun();
    const first = state.request(run, { quiet: true, coalesce: true });
    const joined = [];
    for (let index = 0; index < 10; index++) joined.push(state.request(run, { quiet: true, coalesce: true }));
    assert.equal(calls.length, 1);
    calls[0].resolve("first");
    await settle();
    assert.equal(calls.length, 2);
    assert.equal(state.busy, true);
    assert.equal(state.snapshot.phase, "refreshing");
    assert.equal(state.snapshot.value, "first");
    calls[1].resolve("trailing");
    await settle();
    assert.equal(calls.length, 2);
    assert.equal(state.busy, false);
    assert.equal(state.snapshot.value, "trailing");
    for (const settled of [first, ...joined]) assert.equal((await settled).value, "trailing");
    assert.deepEqual(seen.map(entry => entry.busy), [true, true, false]);
  });

  it("coalescing: the trailing run uses the newest run function and a coalesced request never supersedes the running one", async () => {
    const { state } = harness();
    const running = deferred();
    let runningAborted = null;
    void state.request(({ signal }) => { runningAborted = signal; return running.promise; });
    void state.request(() => "stale trigger", { coalesce: true });
    void state.request(() => "newest trigger", { coalesce: true });
    assert.equal(runningAborted.aborted, false);
    running.resolve("running");
    await settle();
    assert.equal(state.snapshot.value, "newest trigger");
    assert.equal(state.busy, false);
  });

  it("coalescing: a request that does not coalesce supersedes and drops the queued trailing run", async () => {
    const { state } = harness();
    const { run, calls } = controlledRun();
    void state.request(run);
    void state.request(run, { coalesce: true });
    void state.request(run);
    assert.equal(calls.length, 2);
    calls[1].resolve("direct");
    await settle();
    assert.equal(calls.length, 2);
    assert.equal(state.snapshot.value, "direct");
  });

  it("R5: quiet triggers every 50 ms against 80 ms loads land each result and busy falls after the last run", async () => {
    const { clock, state } = harness();
    let runs = 0;
    const loads = [];
    const run = () => {
      runs++;
      const step = deferred();
      clock.setTimer(() => step.resolve(`run ${runs}`), 80);
      loads.push(step.promise);
      return step.promise;
    };
    const opening = state.request(run);
    await clock.advance(80);
    assert.equal((await opening).value, "run 1");
    const triggerTimes = [];
    const samples = [];
    for (let index = 0; index < 8; index++) {
      await clock.advance(50);
      triggerTimes.push(clock.now());
      void state.request(run, { quiet: true, coalesce: true });
      samples.push(state.busy);
    }
    const landed = new Set();
    let lastBusyAt = clock.now();
    for (let waited = 0; waited < 400 && state.busy; waited += 10) {
      landed.add(state.snapshot.value);
      await clock.advance(10);
      if (state.busy) lastBusyAt = clock.now();
    }
    assert.equal(state.busy, false);
    assert.ok(samples.every(Boolean));
    assert.ok(runs <= 1 + triggerTimes.length);
    assert.ok(landed.size >= 2, "results land while the triggers keep coming");
    assert.ok(lastBusyAt - triggerTimes.at(-1) <= 2 * 80, "busy falls within two load times of the last trigger");
  });

  it("onChange runs exactly once per transition", async () => {
    const { state, seen } = harness();
    const { run, calls } = controlledRun();
    void state.request(run);
    assert.equal(seen.length, 1);
    calls[0].resolve("value");
    await settle();
    assert.equal(seen.length, 2);
    assert.notEqual(seen[0].snapshot, seen[1].snapshot);
    assert.equal(seen[1].snapshot, state.snapshot);
    await settle();
    assert.equal(seen.length, 2);
  });

  it("R3: a listener that throws on the settled snapshot turns it into an error and leaves no busy state", async () => {
    const failure = new Error("render failed");
    let throwOnReady = true;
    const { state, seen } = harness({ listener: snapshot => { if (snapshot.phase === "ready" && throwOnReady) { throwOnReady = false; throw failure; } } });
    const { run, calls } = controlledRun();
    const settled = state.request(run);
    calls[0].resolve("value");
    await settle();
    assert.equal(state.snapshot.phase, "error");
    assert.equal(state.snapshot.error, failure);
    assert.equal(state.snapshot.value, "value");
    assert.equal(state.busy, false);
    assert.deepEqual(seen.map(entry => [entry.snapshot.phase, entry.busy]), [["loading", true], ["ready", false], ["error", false]]);
    assert.equal((await settled).phase, "error");
  });

  it("a listener that throws on the loading transition ends the request before its run starts", async () => {
    const { clock, state } = harness({ listener: snapshot => { if (snapshot.phase === "loading") throw new Error("listener broke"); } });
    let started = 0;
    const settled = state.request(() => { started++; return "never"; });
    assert.equal(started, 0);
    assert.equal(state.snapshot.phase, "error");
    assert.equal(state.snapshot.error.message, "listener broke");
    assert.equal(state.busy, false);
    assert.equal(clock.pending, 0);
    assert.equal((await settled).phase, "error");
  });

  it("a listener that throws twice surfaces the second failure and still leaves the state settled", async () => {
    const { clock, state } = harness({ listener: () => { throw new Error("always broken"); } });
    assert.throws(() => state.request(() => "value"), /always broken/);
    assert.equal(state.snapshot.phase, "error");
    assert.equal(state.busy, false);
    assert.equal(clock.pending, 0);
  });

  it("a listener that destroys the state and then throws gets its own failure back, and the state stays frozen", async () => {
    let state = null;
    const harnessed = harness({ listener: snapshot => { if (snapshot.phase === "loading") { state.destroy(); throw new Error("after destroy"); } } });
    state = harnessed.state;
    assert.throws(() => state.request(() => "value"), /after destroy/);
    assert.equal(state.busy, false);
    assert.equal(state.snapshot.phase, "loading");
    assert.equal(harnessed.clock.pending, 0);
  });

  it("a listener that throws on a progress update ends the stream with that error", async () => {
    const { state } = harness({ listener: snapshot => { if (snapshot.progress?.done === 2) throw new Error("chunk failed"); } });
    const { run, calls } = controlledRun();
    void state.request(run);
    calls[0].context.progress({ done: 1, total: 3, partial: ["one"] });
    calls[0].context.progress({ done: 2, total: 3, partial: ["one", "two"] });
    assert.equal(state.snapshot.phase, "error");
    assert.equal(state.snapshot.error.message, "chunk failed");
    assert.equal(calls[0].context.signal.aborted, true);
    assert.equal(state.busy, false);
  });

  it("isEmpty decides between ready and empty, and an isEmpty that throws gives an error", async () => {
    const { state } = harness({ state: { isEmpty: value => { if (value === "bad") throw new Error("cannot tell"); return value.length === 0; } } });
    await state.request(() => []);
    assert.equal(state.snapshot.phase, "empty");
    await state.request(() => ["x"]);
    assert.equal(state.snapshot.phase, "ready");
    await state.request(() => "bad");
    assert.equal(state.snapshot.phase, "error");
    assert.equal(state.snapshot.error.message, "cannot tell");
  });

  it("a run that throws synchronously ends in error", async () => {
    const { state } = harness();
    const snapshot = await state.request(() => { throw new Error("sync"); });
    assert.equal(snapshot.phase, "error");
    assert.equal(snapshot.error.message, "sync");
    assert.equal(state.busy, false);
    assert.throws(() => state.request("not a function"), TypeError);
  });

  it("every request promise resolves with the snapshot that settles the surface", async () => {
    const { state } = harness();
    const { run, calls } = controlledRun();
    const older = state.request(run);
    const newer = state.request(run);
    calls[1].resolve("newest");
    const [a, b] = await Promise.all([older, newer]);
    assert.equal(a, b);
    assert.equal(a.value, "newest");
  });

  it("a seeded value starts ready, and the first request refreshes it", async () => {
    const { state } = harness({ state: { value: ["stored"] } });
    assert.equal(state.snapshot.phase, "ready");
    assert.equal(state.busy, false);
    const { run, calls } = controlledRun();
    void state.request(run);
    assert.equal(state.snapshot.phase, "refreshing");
    assert.deepEqual(state.snapshot.value, ["stored"]);
    calls[0].resolve(["fresh"]);
    await settle();
    assert.deepEqual(state.snapshot.value, ["fresh"]);
    const empty = harness({ state: { value: [], isEmpty: value => value.length === 0 } });
    assert.equal(empty.state.snapshot.phase, "empty");
    assert.equal(harness().state.snapshot.phase, "idle");
  });

  it("destroy aborts, clears every timer, resolves waiting promises and ignores later calls", async () => {
    const { clock, state, seen } = harness();
    const { run, calls } = controlledRun();
    const settled = state.request(run);
    calls[0].context.progress({ done: 1, total: 2 });
    const before = state.snapshot;
    const count = seen.length;
    state.destroy();
    assert.equal(calls[0].context.signal.aborted, true);
    assert.equal(clock.pending, 0);
    assert.equal(state.busy, false);
    assert.equal(await settled, before);
    calls[0].resolve("too late");
    calls[0].context.progress({ done: 2, total: 2 });
    await settle();
    let started = 0;
    assert.equal(await state.request(() => { started++; }), before);
    assert.equal(await state.retry(), before);
    state.destroy();
    await clock.advance(LOAD_DEADLINE_MS * 2);
    assert.equal(started, 0);
    assert.equal(seen.length, count);
    assert.equal(state.snapshot, before);
    assert.equal(clock.pending, 0);
  });

  it("whatever the order of requests, results, failures and time, busy matches the phase, and the running request with its one trailing run ends within two deadlines", async () => {
    let seed = 0x5eed;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
    for (let round = 0; round < 40; round++) {
      const { clock, state, seen } = harness({ state: { deadlineMs: 500, isEmpty: value => value === "" } });
      const { run, calls } = controlledRun();
      for (let step = 0; step < 30; step++) {
        const choice = random();
        const open = calls.filter(call => !call.done);
        const pick = open[Math.floor(random() * open.length)];
        if (choice < 0.3) void state.request(run, { coalesce: random() < 0.5, quiet: random() < 0.5, keepValue: random() < 0.8 });
        else if (choice < 0.45 && pick) { pick.done = true; pick.resolve(random() < 0.2 ? "" : `value ${step}`); }
        else if (choice < 0.55 && pick) { pick.done = true; pick.reject(new Error(`failure ${step}`)); }
        else if (choice < 0.7 && pick) pick.context.progress({ done: step, total: 30, partial: `partial ${step}` });
        else if (choice < 0.75) void state.retry();
        else await clock.advance(Math.floor(random() * 200));
        await settle();
        assert.equal(state.busy, isBusyPhase(state.snapshot.phase), `round ${round} step ${step}`);
      }
      await clock.advance(2 * 500);
      assert.equal(state.busy, false, `round ${round} ends`);
      for (const { snapshot, busy } of seen) assert.equal(busy, isBusyPhase(snapshot.phase));
      for (let index = 1; index < seen.length; index++) assert.notEqual(seen[index].snapshot, seen[index - 1].snapshot);
      state.destroy();
      assert.equal(clock.pending, 0);
    }
  });

  it("a load keeps to its own timer, whichever window is active when it starts, reports progress or ends", async () => {
    const windowOf = firstId => {
      const timers = new Map();
      let next = firstId;
      return { timers, setTimeout(run, ms) { timers.set(next, { run, ms }); return next++; }, clearTimeout(id) { timers.delete(id); } };
    };
    const names = ["activeWindow", "setTimeout", "clearTimeout"], before = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
    const main = windowOf(1), popout = windowOf(1), foreign = [main.setTimeout(() => {}, 20000), popout.setTimeout(() => {}, 20000)];
    const active = window => { globalThis.activeWindow = window; };
    try {
      globalThis.setTimeout = main.setTimeout;
      globalThis.clearTimeout = main.clearTimeout;
      active(popout);
      const state = createLoadState({ deadlineMs: 50 });
      let advance = null, finish = null;
      void state.request(({ progress }) => { advance = progress; return new Promise(resolve => { finish = resolve; }); });
      const [first] = [...main.timers.keys()].filter(id => id !== foreign[0]);
      assert.equal(popout.timers.size, 1, "a deadline must outlive a pop-out that closes");
      active(main);
      advance({ done: 1, total: 2 });
      assert.equal(main.timers.has(first), false, "progress puts the old deadline away");
      assert.equal(state.snapshot.phase, "loading");
      active(popout);
      finish("value");
      for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
      assert.equal(state.snapshot.phase, "ready");
      assert.deepEqual([[...main.timers.keys()], [...popout.timers.keys()]], [[foreign[0]], [foreign[1]]], "no timer of anybody else is touched, and none is left");
    } finally {
      names.forEach((name, index) => { if (before[index]) Object.defineProperty(globalThis, name, before[index]); else delete globalThis[name]; });
    }
  });

  it("a non-quiet timeout or error is not swallowed by a coalesced quiet trailing request", async () => {
    const { clock, state } = harness({ state: { deadlineMs: 50 } });
    const { run, calls } = controlledRun();
    void state.request(run, { quiet: false });
    void state.request(run, { quiet: true, coalesce: true });
    await clock.advance(50);
    assert.equal(state.snapshot.phase, "error");
    assert.equal(state.snapshot.quiet, false);
    assert.equal(state.snapshot.error.code, LOAD_TIMEOUT_CODE);
    assert.equal(state.busy, false);
    assert.equal(calls.length, 1);
    const retried = state.retry();
    assert.equal(calls.length, 2);
    assert.equal(state.snapshot.quiet, false);
    calls[1].resolve("ok");
    assert.equal((await retried).value, "ok");
  });
});
