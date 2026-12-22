import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { getEventListeners } from "node:events";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { renderEnv, loadIsolated } from "./helpers/render-dom.mjs";
import { createClock, createWindow } from "./helpers/runtime-host.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const frameFile = path.join(here, "../runtime/frame.js");
const {
  FRAME_SLICE_MS,
  BACKGROUND_TIMEOUT_MS,
  FRAME_FALLBACK_MS,
  FRAME_IDLE_FALLBACK_MS,
  FRAME_CALLBACK_FAILED_EVENT,
  frameScheduler,
  sliceWork,
  createRenderRun,
  reportUncaught,
  nextFrame,
  nextTurn,
  windowTiming,
} = require("../runtime/frame.js");

const QUIET = { frames: 0, timers: 0, idles: 0, tasks: 0, ports: 0 };
const range = count => Array.from({ length: count }, (_, index) => index);

describe("frameScheduler: one scheduler per window", () => {
  it("one scheduler serves a window whichever bundle asks, under Symbol.for(\"orbit.frame.v1\")", () => {
    const env = renderEnv();
    const bundleA = loadIsolated(frameFile);
    const bundleB = loadIsolated(frameFile);
    assert.notEqual(bundleA.frameScheduler, bundleB.frameScheduler);
    const fromA = bundleA.frameScheduler(env.win);
    const fromB = bundleB.frameScheduler(env.win);
    assert.equal(fromA, fromB);
    assert.equal(env.win[Symbol.for("orbit.frame.v1")], fromA);
    assert.ok(Object.isFrozen(fromA));
    assert.deepEqual(Object.keys(fromA).sort(), ["budget", "read", "task", "write"]);
    assert.notEqual(bundleA.frameScheduler(renderEnv().win), fromA);
  });

  it("an idle scheduler holds no frame, timer, idle callback, message port or listener", async () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    assert.deepEqual(env.pending(), QUIET);
    const controller = new AbortController();
    scheduler.read(() => {});
    scheduler.write(() => {});
    const visible = scheduler.task(() => scheduler.task(() => "background", { priority: "background", signal: controller.signal }));
    const cancelled = scheduler.read(() => {});
    cancelled();
    await env.drain();
    assert.equal(await visible, "background");
    assert.deepEqual(env.pending(), QUIET);
    assert.equal(env.listeners(), 0);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  });
});

describe("frameScheduler: reads and writes", () => {
  it("reads run before writes within a frame, whatever order they were asked in", () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const log = [];
    scheduler.write(() => log.push("w1"));
    scheduler.read(() => log.push("r1"));
    scheduler.write(() => {
      log.push("w2");
      scheduler.read(() => log.push("r4"));
    });
    scheduler.read(() => {
      log.push("r2");
      scheduler.write(() => log.push("w3"));
      scheduler.read(() => log.push("r3"));
    });
    assert.deepEqual(log, []);
    env.frame();
    assert.deepEqual(log, ["r1", "r2", "w1", "w2", "w3"]);
    env.frame();
    assert.deepEqual(log, ["r1", "r2", "w1", "w2", "w3", "r3", "r4"]);
    assert.deepEqual(env.pending(), QUIET);
  });

  it("a cancelled read or write never runs, and cancelling the last job releases the frame", () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    let ran = 0;
    const cancelRead = scheduler.read(() => { ran += 1; });
    const cancelWrite = scheduler.write(() => { ran += 1; });
    assert.equal(env.pending().frames, 1);
    assert.equal(env.pending().timers, 1);
    cancelRead();
    assert.equal(env.pending().frames, 1);
    cancelWrite();
    cancelWrite();
    assert.deepEqual(env.pending(), QUIET);
    env.frame();
    assert.equal(ran, 0);
  });

  it("a read or write that throws is reported and the others in its frame still run", () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const log = [];
    scheduler.read(() => { throw new Error("read failed"); });
    scheduler.read(() => log.push("read"));
    scheduler.write(() => { throw new Error("write failed"); });
    scheduler.write(() => log.push("write"));
    env.frame();
    assert.deepEqual(log, ["read", "write"]);
    assert.deepEqual(env.errors.map(error => error.message), ["read failed", "write failed"]);
  });

  it("a read or write callback that throws reports to app.orbitDiagnostics when the window has it, else to reportError", () => {
    const env = renderEnv();
    const pushed = [];
    env.win.app = { orbitDiagnostics: { push: record => pushed.push(record) } };
    const scheduler = frameScheduler(env.win);
    scheduler.read(() => { throw new Error("read failed"); });
    scheduler.write(() => { throw new Error("write failed"); });
    env.frame();
    assert.deepEqual(env.errors, []);
    assert.deepEqual(pushed.map(record => [record.level, record.event, record.data.phase, record.data.error.message]), [
      ["error", FRAME_CALLBACK_FAILED_EVENT, "read", "read failed"],
      ["error", FRAME_CALLBACK_FAILED_EVENT, "write", "write failed"],
    ]);
    env.win.app = { orbitDiagnostics: { push() { throw new Error("sink broke"); } } };
    reportUncaught(env.win, new Error("still seen"));
    env.win.app = {};
    reportUncaught(env.win, new Error("no sink"));
    assert.deepEqual(env.errors.map(error => error.message), ["still seen", "no sink"]);
  });

  it("a frame that never comes is replaced after FRAME_FALLBACK_MS", () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    let ran = 0;
    scheduler.read(() => { ran += 1; });
    env.setHidden(true);
    env.advance(FRAME_FALLBACK_MS - 1);
    assert.equal(ran, 0);
    env.advance(1);
    assert.equal(ran, 1);
    assert.deepEqual(env.pending(), QUIET);
  });
});

describe("frameScheduler: tasks", () => {
  it("a visible task runs after the next frame has painted, never inside the frame", async () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const log = [];
    const result = scheduler.task(() => { log.push("task"); return 42; });
    scheduler.read(() => log.push("read"));
    env.frame();
    assert.deepEqual(log, ["read"]);
    assert.equal(env.pending().tasks, 1);
    env.tasks();
    assert.deepEqual(log, ["read", "task"]);
    assert.equal(await result, 42);
    assert.deepEqual(env.pending(), QUIET);
  });

  it("tasks share one FRAME_SLICE_MS turn and the rest wait for the next frame", () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const ran = [];
    for (const index of range(5)) scheduler.task(() => { env.spend(3); ran.push(index); });
    env.frame();
    env.tasks();
    assert.deepEqual(ran, [0, 1, 2]);
    assert.equal(env.pending().frames, 1);
    env.frame();
    env.tasks();
    assert.deepEqual(ran, [0, 1, 2, 3, 4]);
    assert.deepEqual(env.pending(), QUIET);
  });

  it("budget() reports what is left of the current turn, and a full slice outside one", () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const seen = [];
    assert.equal(scheduler.budget(), FRAME_SLICE_MS);
    scheduler.task(() => { env.spend(3); seen.push(scheduler.budget()); });
    scheduler.task(() => { env.spend(9); seen.push(scheduler.budget()); });
    env.frame();
    env.tasks();
    assert.deepEqual(seen, [FRAME_SLICE_MS - 3, 0]);
    assert.equal(scheduler.budget(), FRAME_SLICE_MS);
  });

  it("the same key coalesces: the latest function wins and every caller gets its result", async () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const ran = [];
    const first = scheduler.task(() => { ran.push("first"); return "first"; }, { key: "orbit-board:tasks:render" });
    const second = scheduler.task(() => { ran.push("second"); return "second"; }, { key: "orbit-board:tasks:render" });
    assert.equal(first, second);
    await env.drain();
    assert.deepEqual(ran, ["second"]);
    assert.equal(await first, "second");
  });

  it("a task key is compared by identity: equal-looking objects never coalesce, the same object or Symbol does", async () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const ran = [];
    const leftLeaf = { view: "tasks" };
    const rightLeaf = { view: "tasks" };
    const token = Symbol("orbit-board:tasks:render");
    const left = scheduler.task(() => ran.push("left"), { key: leftLeaf });
    const right = scheduler.task(() => ran.push("right"), { key: rightLeaf });
    assert.notEqual(left, right);
    assert.equal(scheduler.task(() => ran.push("left again"), { key: leftLeaf }), left);
    const bySymbol = scheduler.task(() => ran.push("symbol"), { key: token });
    assert.equal(scheduler.task(() => ran.push("symbol again"), { key: token }), bySymbol);
    assert.notEqual(scheduler.task(() => ran.push("other symbol"), { key: Symbol("orbit-board:tasks:render") }), bySymbol);
    await env.drain();
    assert.deepEqual(ran.sort(), ["left again", "other symbol", "right", "symbol again"]);
  });

  it("a string task key must be namespaced <plugin>:<view>:<what>, so two plugins never coalesce by accident", () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const stopped = new AbortController();
    stopped.abort();
    for (const key of ["render", "orbit-board:render", "orbit-board::render", ":tasks:render", "orbit board:tasks:render", 7, true]) {
      assert.throws(() => scheduler.task(() => {}, { key }), TypeError, String(key));
      assert.throws(() => scheduler.task(() => {}, { key, signal: stopped.signal }), TypeError, String(key));
    }
    for (const key of ["orbit-board:tasks:render", "orbit-notify:inbox:pane:open"]) {
      assert.doesNotThrow(() => scheduler.task(() => {}, { key }));
    }
    assert.equal(env.pending().frames, 1);
  });

  it("a key asked again while its task runs runs once more afterwards", async () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const ran = [];
    scheduler.task(() => {
      ran.push("first");
      scheduler.task(() => ran.push("again"), { key: "orbit-board:tasks:render" });
    }, { key: "orbit-board:tasks:render" });
    await env.drain();
    assert.deepEqual(ran, ["first", "again"]);
  });

  it("a background task given the key of a visible request is raised to visible priority", async () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const ran = [];
    scheduler.task(() => ran.push("background"), { key: "orbit-notify:inbox:refresh", priority: "background" });
    assert.equal(env.pending().idles, 1);
    scheduler.task(() => ran.push("visible"), { key: "orbit-notify:inbox:refresh" });
    assert.equal(env.pending().idles, 0);
    env.frame();
    env.tasks();
    assert.deepEqual(ran, ["visible"]);
  });

  it("an aborted signal drops a queued task, resolves it with undefined and leaves no listener", async () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const controller = new AbortController();
    let ran = 0;
    const result = scheduler.task(() => { ran += 1; return "ran"; }, { signal: controller.signal });
    assert.equal(getEventListeners(controller.signal, "abort").length, 1);
    controller.abort();
    assert.equal(await result, undefined);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    assert.deepEqual(env.pending(), QUIET);
    const early = scheduler.task(() => { ran += 1; }, { signal: controller.signal });
    assert.equal(await early, undefined);
    assert.deepEqual(env.pending(), QUIET);
    assert.equal(ran, 0);
  });

  it("a task that ran leaves no listener on its signal", async () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const controller = new AbortController();
    const result = scheduler.task(() => "done", { signal: controller.signal });
    await env.drain();
    assert.equal(await result, "done");
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  });

  it("a task that throws rejects its own promise and the queue goes on", async () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const failing = assert.rejects(scheduler.task(() => { throw new Error("task failed"); }), /task failed/);
    const next = scheduler.task(() => "next");
    await env.drain();
    await failing;
    assert.equal(await next, "next");
  });

  it("a background task waits for idle time, yields to visible work and runs by BACKGROUND_TIMEOUT_MS", () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    const ran = [];
    scheduler.task(() => ran.push("background"), { priority: "background" });
    scheduler.task(() => ran.push("visible"));
    env.idle();
    assert.deepEqual(ran, []);
    env.frame();
    env.tasks();
    assert.deepEqual(ran, ["visible"]);
    env.advance(BACKGROUND_TIMEOUT_MS - 1);
    assert.deepEqual(ran, ["visible"]);
    env.advance(1);
    assert.deepEqual(ran, ["visible", "background"]);
    assert.deepEqual(env.pending(), QUIET);
    scheduler.task(() => ran.push("idle"), { priority: "background" });
    env.idle();
    assert.deepEqual(ran, ["visible", "background", "idle"]);
    assert.deepEqual(env.pending(), QUIET);
  });

  it("without requestIdleCallback background tasks run after the visible ones", async () => {
    const env = renderEnv({ idle: false });
    const scheduler = frameScheduler(env.win);
    const ran = [];
    scheduler.task(() => ran.push("background"), { priority: "background" });
    scheduler.task(() => ran.push("visible"));
    await env.drain();
    assert.deepEqual(ran, ["visible", "background"]);
  });

  it("a hidden window still makes progress: work runs through a message channel without frames", async () => {
    for (const env of [renderEnv({ hidden: true }), renderEnv({ frames: false })]) {
      const scheduler = frameScheduler(env.win);
      const ran = [];
      scheduler.read(() => ran.push("read"));
      scheduler.write(() => ran.push("write"));
      const done = scheduler.task(() => ran.push("task"));
      assert.equal(env.pending().frames, 0);
      assert.equal(env.pending().tasks, 1);
      await env.drain();
      await done;
      assert.deepEqual(ran, ["read", "write", "task"]);
      assert.deepEqual(env.pending(), QUIET);
    }
  });

  it("a callback that throws in a hidden window is reported and never stops the window's scheduler: the work queued behind it runs, and later work too", async () => {
    const env = renderEnv({ hidden: true });
    const scheduler = frameScheduler(env.win);
    const ran = [];
    nextFrame(env.win, () => { throw new Error("margin failed"); });
    nextTurn(env.win, () => { throw new Error("turn failed"); });
    nextFrame(env.win, () => ran.push("frame behind it"));
    scheduler.read(() => ran.push("read"));
    const done = scheduler.task(() => ran.push("task"));
    await env.drain();
    await done;
    env.setHidden(false);
    scheduler.write(() => ran.push("write after the window shows"));
    env.frame();
    await env.drain();
    assert.deepEqual(ran, ["frame behind it", "read", "task", "write after the window shows"]);
    assert.deepEqual(env.errors.map(error => error.message), ["margin failed", "turn failed"]);
    assert.deepEqual(env.pending(), QUIET);
  });
});

describe("sliceWork", () => {
  it("runs steps until the budget is spent, then yields and continues", async () => {
    const env = renderEnv();
    const seen = [];
    const slices = [];
    const work = sliceWork(range(10), item => { env.spend(2); seen.push(item); }, {
      win: env.win, budgetMs: 6, onSlice: info => slices.push(info),
    });
    assert.deepEqual(seen, [0, 1, 2]);
    assert.equal(env.pending().frames, 1);
    await env.drain();
    assert.deepEqual(await work, { done: true, completed: 10 });
    assert.deepEqual(seen, range(10));
    assert.deepEqual(slices.map(info => info.completed), [3, 6, 9, 10]);
    assert.ok(slices.every(info => info.total === 10));
    assert.deepEqual(env.pending(), QUIET);
  });

  it("every slice runs at least one step, even when a step outlasts the budget", async () => {
    const env = renderEnv();
    const slices = [];
    const work = sliceWork(range(4), () => env.spend(20), { win: env.win, onSlice: info => slices.push(info.completed) });
    await env.drain();
    assert.deepEqual(await work, { done: true, completed: 4 });
    assert.deepEqual(slices, [1, 2, 3, 4]);
  });

  it("a slice never takes more than FRAME_SLICE_MS, whatever budgetMs asks", async () => {
    const env = renderEnv();
    let steps = 0;
    const work = sliceWork(range(40), () => { env.spend(1); steps += 1; }, { win: env.win, budgetMs: 50 });
    assert.equal(steps, FRAME_SLICE_MS);
    await env.drain();
    assert.equal((await work).completed, 40);
  });

  it("yields with scheduler.yield where it exists, else a frame, else a message channel", async () => {
    const cases = [
      [renderEnv({ yieldApi: true }), { frames: 0, tasks: 1 }],
      [renderEnv(), { frames: 1, tasks: 0 }],
      [renderEnv({ frames: false }), { frames: 0, tasks: 1 }],
      [renderEnv({ hidden: true }), { frames: 0, tasks: 1 }],
    ];
    for (const [env, expected] of cases) {
      const work = sliceWork(range(3), () => env.spend(FRAME_SLICE_MS), { win: env.win });
      await env.settle();
      const pending = env.pending();
      assert.deepEqual({ frames: pending.frames, tasks: pending.tasks }, expected);
      await env.drain();
      assert.deepEqual(await work, { done: true, completed: 3 });
      assert.deepEqual(env.pending(), QUIET);
    }
  });

  it("an aborted signal stops the work, also while it waits for a yield, and leaves nothing behind", async () => {
    const env = renderEnv();
    const controller = new AbortController();
    let steps = 0;
    const work = sliceWork(range(10), () => { env.spend(FRAME_SLICE_MS); steps += 1; }, { win: env.win, signal: controller.signal });
    assert.equal(steps, 1);
    assert.equal(env.pending().frames, 1);
    controller.abort();
    assert.deepEqual(await work, { done: false, completed: 1 });
    assert.deepEqual(env.pending(), QUIET);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    const none = await sliceWork(range(3), () => { steps += 1; }, { win: env.win, signal: controller.signal });
    assert.deepEqual(none, { done: false, completed: 0 });
    assert.equal(steps, 1);
  });

  it("inside a scheduler turn the first slice takes only what the turn has left", async () => {
    const env = renderEnv();
    const scheduler = frameScheduler(env.win);
    let steps = 0;
    const done = scheduler.task(() => {
      env.spend(6);
      return sliceWork(range(10), () => { env.spend(1); steps += 1; }, { win: env.win, budgetMs: 6 });
    });
    env.frame();
    env.tasks();
    assert.equal(steps, 2);
    await env.drain();
    assert.deepEqual(await done, { done: true, completed: 10 });
  });

  it("items added to the array while it runs are processed too", async () => {
    const env = renderEnv();
    const items = [0, 1];
    const seen = [];
    const work = sliceWork(items, item => {
      env.spend(FRAME_SLICE_MS);
      seen.push(item);
      if (item < 4) items.push(item + 2);
    }, { win: env.win });
    await env.drain();
    assert.deepEqual(await work, { done: true, completed: 6 });
    assert.deepEqual(seen, [0, 1, 2, 3, 4, 5]);
  });

  it("a step that throws rejects the work", async () => {
    const env = renderEnv();
    await assert.rejects(sliceWork(range(3), item => { if (item === 1) throw new Error("step failed"); }, { win: env.win }), /step failed/);
  });
});

describe("windowTiming: frame.js owns the frame, idle and turn timing of every core module", () => {
  const nothingPending = { timers: 0, frames: 0, idles: 0 };

  it("takes its timers, frames, idle time and clocks from the window it is given", async () => {
    const clock = createClock();
    const win = createWindow(clock);
    const timing = windowTiming(win);
    assert.ok(timing.win === win, "timing uses the given window");
    assert.ok(Object.isFrozen(timing));
    const ran = [];
    const cancelLater = timing.later(() => ran.push("later"), 10);
    timing.later(() => ran.push("kept"), 10);
    cancelLater();
    timing.nextFrame(() => ran.push("frame"));
    timing.whenIdle(deadline => ran.push(deadline.didTimeout ? "idle timeout" : "idle"), 500);
    await clock.frame();
    await clock.advance(500);
    assert.deepEqual(ran, ["frame", "kept", "idle timeout"]);
    assert.equal(timing.monotonicNow(), clock.now);
    assert.equal(timing.wallNow(), clock.now);
    assert.deepEqual(clock.pending(), nothingPending);
  });

  it("a frame, turn or idle callback that throws reports to diagnostics under its phase, with or without the window's own frames, channel and idle time", async () => {
    for (const options of [{}, { idle: false, frames: false, channel: false }, { hidden: true }]) {
      const env = renderEnv(options), pushed = [];
      env.win.app = { orbitDiagnostics: { push: record => pushed.push(record) } };
      const timing = windowTiming(env.win);
      for (const phase of ["nextFrame", "nextTurn", "whenIdle"]) timing[phase](() => { throw new Error(`${phase} failed`); }, 50);
      env.frame();
      await env.drain();
      env.advance(FRAME_FALLBACK_MS);
      env.idle();
      await env.drain();
      assert.deepEqual(pushed.map(record => [record.event, record.data.phase, record.data.error.message]).sort(), [
        [FRAME_CALLBACK_FAILED_EVENT, "frame", "nextFrame failed"],
        [FRAME_CALLBACK_FAILED_EVENT, "idle", "whenIdle failed"],
        [FRAME_CALLBACK_FAILED_EVENT, "turn", "nextTurn failed"],
      ]);
      assert.deepEqual(env.errors, []);
      assert.deepEqual(env.pending(), QUIET);
    }
  });

  it("waits FRAME_IDLE_FALLBACK_MS for idle time where the window has no requestIdleCallback, and turns a frame into a turn where it has no frames", async () => {
    const clock = createClock();
    const win = createWindow(clock, { idle: false, frames: false });
    const timing = windowTiming(win);
    const ran = [];
    timing.whenIdle(deadline => ran.push(["idle", deadline.didTimeout, deadline.timeRemaining()]), 5000);
    timing.nextFrame(() => ran.push(["frame"]));
    await clock.advance(0);
    assert.deepEqual(ran, [["frame"]]);
    await clock.advance(FRAME_IDLE_FALLBACK_MS - 1);
    assert.deepEqual(ran, [["frame"]]);
    await clock.advance(1);
    assert.deepEqual(ran, [["frame"], ["idle", true, 0]]);
    assert.deepEqual(clock.pending(), nothingPending);
  });

  it("a turn uses the window's MessageChannel when it has one, else the window's own timer, and a cancelled turn closes its channel", async () => {
    const clock = createClock();
    const win = createWindow(clock);
    const ran = [];
    windowTiming(win).nextTurn(() => ran.push("timer turn"));
    const cancelledTimer = windowTiming(win).nextTurn(() => ran.push("cancelled timer turn"));
    cancelledTimer();
    assert.deepEqual(clock.pending(), { timers: 1, frames: 0, idles: 0 });
    await clock.advance(0);
    assert.deepEqual(ran, ["timer turn"]);
    const posted = [];
    win.MessageChannel = class {
      constructor() {
        this.port1 = { onmessage: null, closed: false, close() { this.closed = true; } };
        this.port2 = { closed: false, close() { this.closed = true; }, postMessage: () => posted.push(this) };
      }
    };
    const timing = windowTiming(win);
    timing.nextTurn(() => ran.push("first"));
    const cancel = timing.nextTurn(() => ran.push("second"));
    cancel();
    for (const channel of posted) if (!channel.port1.closed) channel.port1.onmessage({});
    assert.deepEqual(ran, ["timer turn", "first"]);
    assert.ok(posted.every(channel => channel.port1.closed && channel.port2.closed));
    assert.deepEqual(clock.pending(), nothingPending);
  });
});

describe("createRenderRun", () => {
  it("begin() aborts the previous run and only the newest run is current", () => {
    const runs = createRenderRun();
    const first = runs.begin();
    assert.equal(first.isCurrent(), true);
    const second = runs.begin();
    assert.equal(first.signal.aborted, true);
    assert.equal(first.isCurrent(), false);
    assert.equal(second.isCurrent(), true);
    assert.equal(second.signal.aborted, false);
  });

  it("abort() aborts the current run", () => {
    const runs = createRenderRun();
    const run = runs.begin();
    runs.abort();
    assert.equal(run.signal.aborted, true);
    assert.equal(run.isCurrent(), false);
    runs.abort();
  });

  it("end() releases a run without aborting it, so work it streams goes on", () => {
    const runs = createRenderRun();
    const run = runs.begin();
    run.end();
    assert.equal(run.isCurrent(), false);
    assert.equal(run.signal.aborted, false);
    const next = runs.begin();
    runs.abort();
    assert.equal(run.signal.aborted, false);
    assert.equal(next.signal.aborted, true);
  });
});
