import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";

import { createClock } from "../../orbit-testkit/clock.mjs";
import { createDom } from "../../orbit-testkit/dom.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const bundle = () => loader.createSandbox({}).source("orbit-core/runtime/frame.js");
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
} = bundle();

const QUIET = { frames: 0, timers: 0, idles: 0, turns: 0, ports: 0 };
const range = count => Array.from({ length: count }, (_, index) => index);

function openWindow({ hidden = false, frames = true, idle = true, channel = true, yields = false } = {}) {
  const clock = createClock({ now: "2026-12-01T08:00:00Z" });
  const dom = createDom({ clock });
  const { window: win } = dom, { MessageChannel } = win;
  const ports = [], errors = [];
  after(() => { dom.dispose(); dom.assertNoErrors(); });
  if (hidden) dom.hide();
  if (!frames) win.requestAnimationFrame = win.cancelAnimationFrame = undefined;
  if (!idle) win.requestIdleCallback = win.cancelIdleCallback = undefined;
  if (!yields) win.scheduler = undefined;
  win.MessageChannel = channel ? class extends MessageChannel {
    constructor() {
      super();
      ports.push(this.port1, this.port2);
    }
  } : undefined;
  win.addEventListener("error", event => {
    errors.push(event.error.message);
    event.preventDefault();
  });
  const pending = () => {
    const planned = clock.pending();
    const count = kind => planned.filter(entry => entry.kind === kind).length;
    return { frames: count("frame"), timers: count("timeout"), idles: count("idle"), turns: count("message"), ports: ports.filter(port => !port.closed).length };
  };
  const paint = () => {
    clock.frameSync();
    clock.advanceSync(0);
  };
  return { clock, dom, win, errors, pending, paint };
}

describe("frameScheduler: one scheduler per window", () => {
  it("one scheduler serves a window whichever bundle asks, under Symbol.for(\"orbit.frame.v1\")", () => {
    const { win } = openWindow();
    const first = bundle(), second = bundle();
    assert.ok(first.frameScheduler !== second.frameScheduler, "each bundle carries its own copy");
    const shared = first.frameScheduler(win);
    assert.ok(second.frameScheduler(win) === shared, "both bundles use the window's scheduler");
    assert.ok(win[Symbol.for("orbit.frame.v1")] === shared, "the scheduler is found under its shared key");
    assert.ok(Object.isFrozen(shared));
    assert.deepEqual(Object.keys(shared).sort(), ["budget", "read", "task", "write"]);
    assert.ok(first.frameScheduler(openWindow().win) !== shared, "another window has a scheduler of its own");
  });

  it("an idle scheduler holds no frame, timer, idle callback, message port or listener", async () => {
    const { win, clock, dom, pending } = openWindow();
    const before = dom.snapshot();
    const scheduler = frameScheduler(win);
    assert.deepEqual(pending(), QUIET);
    const controller = new AbortController();
    scheduler.read(() => {});
    scheduler.write(() => {});
    const visible = scheduler.task(() => scheduler.task(() => "background", { priority: "background", signal: controller.signal }));
    const cancelled = scheduler.read(() => {});
    cancelled();
    await clock.drain();
    assert.equal(await visible, "background");
    assert.deepEqual(pending(), QUIET);
    assert.deepEqual(dom.leftovers(before), []);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  });
});

describe("frameScheduler: reads and writes", () => {
  it("reads run before writes within a frame, whatever order they were asked in", () => {
    const env = openWindow();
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
    env.clock.frameSync();
    assert.deepEqual(log, ["r1", "r2", "w1", "w2", "w3"]);
    env.clock.frameSync();
    assert.deepEqual(log, ["r1", "r2", "w1", "w2", "w3", "r3", "r4"]);
    assert.deepEqual(env.pending(), QUIET);
  });

  it("a cancelled read or write never runs, and cancelling the last job releases the frame", () => {
    const env = openWindow();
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
    env.clock.frameSync();
    assert.equal(ran, 0);
  });

  it("a read or write that throws is reported and the others in its frame still run", () => {
    const env = openWindow();
    const scheduler = frameScheduler(env.win);
    const log = [];
    scheduler.read(() => { throw new Error("read failed"); });
    scheduler.read(() => log.push("read"));
    scheduler.write(() => { throw new Error("write failed"); });
    scheduler.write(() => log.push("write"));
    env.clock.frameSync();
    assert.deepEqual(log, ["read", "write"]);
    assert.deepEqual(env.errors, ["read failed", "write failed"]);
  });

  it("a read or write callback that throws reports to app.orbitDiagnostics when the window has it, else to reportError", () => {
    const env = openWindow();
    const pushed = [];
    env.win.app = { orbitDiagnostics: { push: record => pushed.push(record) } };
    const scheduler = frameScheduler(env.win);
    scheduler.read(() => { throw new Error("read failed"); });
    scheduler.write(() => { throw new Error("write failed"); });
    env.clock.frameSync();
    assert.deepEqual(env.errors, []);
    assert.deepEqual(pushed.map(record => [record.level, record.event, record.data.phase, record.data.error.message]), [
      ["error", FRAME_CALLBACK_FAILED_EVENT, "read", "read failed"],
      ["error", FRAME_CALLBACK_FAILED_EVENT, "write", "write failed"],
    ]);
    env.win.app = { orbitDiagnostics: { push() { throw new Error("sink broke"); } } };
    reportUncaught(env.win, new Error("still seen"));
    env.win.app = {};
    reportUncaught(env.win, new Error("no sink"));
    assert.deepEqual(env.errors, ["still seen", "no sink"]);
  });

  it("a frame that never comes is replaced after FRAME_FALLBACK_MS", () => {
    const env = openWindow();
    const scheduler = frameScheduler(env.win);
    let ran = 0;
    scheduler.read(() => { ran += 1; });
    env.dom.hide();
    env.clock.advanceSync(FRAME_FALLBACK_MS - 1);
    assert.equal(ran, 0);
    env.clock.advanceSync(1);
    assert.equal(ran, 1);
    assert.deepEqual(env.pending(), QUIET);
  });
});

describe("frameScheduler: tasks", () => {
  it("a visible task runs after the next frame has painted, never inside the frame", async () => {
    const env = openWindow();
    const scheduler = frameScheduler(env.win);
    const log = [];
    const result = scheduler.task(() => { log.push("task"); return 42; });
    scheduler.read(() => log.push("read"));
    env.clock.frameSync();
    assert.deepEqual(log, ["read"]);
    assert.equal(env.pending().turns, 1);
    env.clock.advanceSync(0);
    assert.deepEqual(log, ["read", "task"]);
    assert.equal(await result, 42);
    assert.deepEqual(env.pending(), QUIET);
  });

  it("tasks share one FRAME_SLICE_MS turn and the rest wait for the next frame", () => {
    const env = openWindow();
    const scheduler = frameScheduler(env.win);
    const ran = [];
    for (const index of range(5)) scheduler.task(() => { env.clock.spend(3); ran.push(index); });
    env.paint();
    assert.deepEqual(ran, [0, 1, 2]);
    assert.equal(env.pending().frames, 1);
    env.paint();
    assert.deepEqual(ran, [0, 1, 2, 3, 4]);
    assert.deepEqual(env.pending(), QUIET);
  });

  it("budget() reports what is left of the current turn, and a full slice outside one", () => {
    const env = openWindow();
    const scheduler = frameScheduler(env.win);
    const seen = [];
    assert.equal(scheduler.budget(), FRAME_SLICE_MS);
    scheduler.task(() => { env.clock.spend(3); seen.push(scheduler.budget()); });
    scheduler.task(() => { env.clock.spend(9); seen.push(scheduler.budget()); });
    env.paint();
    assert.deepEqual(seen, [FRAME_SLICE_MS - 3, 0]);
    assert.equal(scheduler.budget(), FRAME_SLICE_MS);
  });

  it("the same key coalesces: the latest function wins and every caller gets its result", async () => {
    const env = openWindow();
    const scheduler = frameScheduler(env.win);
    const ran = [];
    const first = scheduler.task(() => { ran.push("first"); return "first"; }, { key: "orbit-board:tasks:render" });
    const second = scheduler.task(() => { ran.push("second"); return "second"; }, { key: "orbit-board:tasks:render" });
    assert.equal(first, second);
    await env.clock.drain();
    assert.deepEqual(ran, ["second"]);
    assert.equal(await first, "second");
  });

  it("a task key is compared by identity: equal-looking objects never coalesce, the same object or Symbol does", async () => {
    const env = openWindow();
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
    await env.clock.drain();
    assert.deepEqual(ran.sort(), ["left again", "other symbol", "right", "symbol again"]);
  });

  it("a string task key must be namespaced <plugin>:<view>:<what>, so two plugins never coalesce by accident", () => {
    const env = openWindow();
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
    const env = openWindow();
    const scheduler = frameScheduler(env.win);
    const ran = [];
    scheduler.task(() => {
      ran.push("first");
      scheduler.task(() => ran.push("again"), { key: "orbit-board:tasks:render" });
    }, { key: "orbit-board:tasks:render" });
    await env.clock.drain();
    assert.deepEqual(ran, ["first", "again"]);
  });

  it("a background task given the key of a visible request is raised to visible priority", async () => {
    const env = openWindow();
    const scheduler = frameScheduler(env.win);
    const ran = [];
    scheduler.task(() => ran.push("background"), { key: "orbit-notify:inbox:refresh", priority: "background" });
    assert.equal(env.pending().idles, 1);
    scheduler.task(() => ran.push("visible"), { key: "orbit-notify:inbox:refresh" });
    assert.equal(env.pending().idles, 0);
    env.paint();
    assert.deepEqual(ran, ["visible"]);
  });

  it("an aborted signal drops a queued task, resolves it with undefined and leaves no listener", async () => {
    const env = openWindow();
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
    const env = openWindow();
    const scheduler = frameScheduler(env.win);
    const controller = new AbortController();
    const result = scheduler.task(() => "done", { signal: controller.signal });
    await env.clock.drain();
    assert.equal(await result, "done");
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  });

  it("a task that throws rejects its own promise and the queue goes on", async () => {
    const env = openWindow();
    const scheduler = frameScheduler(env.win);
    const failing = assert.rejects(scheduler.task(() => { throw new Error("task failed"); }), /task failed/);
    const next = scheduler.task(() => "next");
    await env.clock.drain();
    await failing;
    assert.equal(await next, "next");
  });

  it("a background task waits for idle time, yields to visible work and runs by BACKGROUND_TIMEOUT_MS", () => {
    const env = openWindow();
    const scheduler = frameScheduler(env.win);
    const ran = [];
    scheduler.task(() => ran.push("background"), { priority: "background" });
    scheduler.task(() => ran.push("visible"));
    env.clock.idleSync();
    assert.deepEqual(ran, []);
    env.paint();
    assert.deepEqual(ran, ["visible"]);
    env.dom.hide();
    env.clock.advanceSync(BACKGROUND_TIMEOUT_MS - 1);
    assert.deepEqual(ran, ["visible"]);
    env.clock.advanceSync(1);
    assert.deepEqual(ran, ["visible", "background"]);
    assert.deepEqual(env.pending(), QUIET);
    env.dom.show();
    scheduler.task(() => ran.push("idle"), { priority: "background" });
    env.clock.idleSync();
    assert.deepEqual(ran, ["visible", "background", "idle"]);
    assert.deepEqual(env.pending(), QUIET);
  });

  it("without requestIdleCallback background tasks run after the visible ones", async () => {
    const env = openWindow({ idle: false });
    const scheduler = frameScheduler(env.win);
    const ran = [];
    scheduler.task(() => ran.push("background"), { priority: "background" });
    scheduler.task(() => ran.push("visible"));
    await env.clock.drain();
    assert.deepEqual(ran, ["visible", "background"]);
    scheduler.task(() => ran.push("background alone"), { priority: "background" });
    await env.clock.drain();
    assert.deepEqual(ran, ["visible", "background", "background alone"]);
  });

  it("a hidden window still makes progress: work runs through a message channel without frames", async () => {
    for (const env of [openWindow({ hidden: true }), openWindow({ frames: false })]) {
      const scheduler = frameScheduler(env.win);
      const ran = [];
      scheduler.read(() => ran.push("read"));
      scheduler.write(() => ran.push("write"));
      const done = scheduler.task(() => ran.push("task"));
      assert.equal(env.pending().frames, 0);
      assert.equal(env.pending().turns, 1);
      await env.clock.drain();
      await done;
      assert.deepEqual(ran, ["read", "write", "task"]);
      assert.deepEqual(env.pending(), QUIET);
    }
  });

  it("a callback that throws in a hidden window is reported and never stops the window's scheduler: the work queued behind it runs, and later work too", async () => {
    const env = openWindow({ hidden: true });
    const scheduler = frameScheduler(env.win);
    const ran = [];
    nextFrame(env.win, () => { throw new Error("margin failed"); });
    nextTurn(env.win, () => { throw new Error("turn failed"); });
    nextFrame(env.win, () => ran.push("frame behind it"));
    scheduler.read(() => ran.push("read"));
    const done = scheduler.task(() => ran.push("task"));
    await env.clock.drain();
    await done;
    env.dom.show();
    scheduler.write(() => ran.push("write after the window shows"));
    env.clock.frameSync();
    await env.clock.drain();
    assert.deepEqual(ran, ["frame behind it", "read", "task", "write after the window shows"]);
    assert.deepEqual(env.errors, ["margin failed", "turn failed"]);
    assert.deepEqual(env.pending(), QUIET);
  });
});

describe("sliceWork", () => {
  it("runs steps until the budget is spent, then yields and continues", async () => {
    const env = openWindow();
    const seen = [];
    const slices = [];
    const work = sliceWork(range(10), item => { env.clock.spend(2); seen.push(item); }, {
      win: env.win, budgetMs: 6, onSlice: info => slices.push(info),
    });
    assert.deepEqual(seen, [0, 1, 2]);
    assert.equal(env.pending().frames, 1);
    await env.clock.drain();
    assert.deepEqual(await work, { done: true, completed: 10 });
    assert.deepEqual(seen, range(10));
    assert.deepEqual(slices.map(info => info.completed), [3, 6, 9, 10]);
    assert.ok(slices.every(info => info.total === 10));
    assert.deepEqual(env.pending(), QUIET);
  });

  it("every slice runs at least one step, even when a step outlasts the budget", async () => {
    const env = openWindow();
    const slices = [];
    const work = sliceWork(range(4), () => env.clock.spend(20), { win: env.win, onSlice: info => slices.push(info.completed) });
    await env.clock.drain();
    assert.deepEqual(await work, { done: true, completed: 4 });
    assert.deepEqual(slices, [1, 2, 3, 4]);
  });

  it("a slice never takes more than FRAME_SLICE_MS, whatever budgetMs asks", async () => {
    const env = openWindow();
    const slices = [];
    const work = sliceWork(range(FRAME_SLICE_MS * 3), () => env.clock.spend(1), { win: env.win, budgetMs: 50, onSlice: info => slices.push(info.completed) });
    assert.deepEqual(slices, [FRAME_SLICE_MS]);
    await env.clock.drain();
    assert.deepEqual(await work, { done: true, completed: FRAME_SLICE_MS * 3 });
    assert.deepEqual(slices, [FRAME_SLICE_MS, FRAME_SLICE_MS * 2, FRAME_SLICE_MS * 3]);
  });

  it("yields with scheduler.yield where it exists, else a frame, else a message channel", async () => {
    const cases = [
      [openWindow({ yields: true }), { frames: 0, turns: 1 }],
      [openWindow(), { frames: 1, turns: 0 }],
      [openWindow({ frames: false }), { frames: 0, turns: 1 }],
      [openWindow({ hidden: true }), { frames: 0, turns: 1 }],
    ];
    for (const [env, expected] of cases) {
      const work = sliceWork(range(3), () => env.clock.spend(FRAME_SLICE_MS), { win: env.win });
      await env.clock.settle();
      const { frames, turns } = env.pending();
      assert.deepEqual({ frames, turns }, expected);
      await env.clock.drain();
      assert.deepEqual(await work, { done: true, completed: 3 });
      assert.deepEqual(env.pending(), QUIET);
    }
  });

  it("an aborted signal stops the work, also while it waits for a yield, and leaves nothing behind", async () => {
    const env = openWindow();
    const controller = new AbortController();
    let steps = 0;
    const work = sliceWork(range(10), () => { env.clock.spend(FRAME_SLICE_MS); steps += 1; }, { win: env.win, signal: controller.signal });
    env.paint();
    await env.clock.settle();
    assert.equal(steps, 2);
    assert.equal(env.pending().frames, 1);
    assert.equal(getEventListeners(controller.signal, "abort").length, 1);
    controller.abort();
    assert.deepEqual(await work, { done: false, completed: 2 });
    assert.deepEqual(env.pending(), QUIET);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    const none = await sliceWork(range(3), () => { steps += 1; }, { win: env.win, signal: controller.signal });
    assert.deepEqual(none, { done: false, completed: 0 });
    assert.equal(steps, 2);
  });

  it("inside a scheduler turn the first slice takes only what the turn has left", async () => {
    const env = openWindow();
    const scheduler = frameScheduler(env.win);
    let steps = 0;
    const done = scheduler.task(() => {
      env.clock.spend(6);
      return sliceWork(range(10), () => { env.clock.spend(1); steps += 1; }, { win: env.win, budgetMs: 6 });
    });
    env.paint();
    assert.equal(steps, 2);
    await env.clock.drain();
    assert.deepEqual(await done, { done: true, completed: 10 });
  });

  it("items added to the array while it runs are processed too", async () => {
    const env = openWindow();
    const items = [0, 1];
    const seen = [];
    const work = sliceWork(items, item => {
      env.clock.spend(FRAME_SLICE_MS);
      seen.push(item);
      if (item < 4) items.push(item + 2);
    }, { win: env.win });
    await env.clock.drain();
    assert.deepEqual(await work, { done: true, completed: 6 });
    assert.deepEqual(seen, [0, 1, 2, 3, 4, 5]);
  });

  it("a step that throws rejects the work", async () => {
    const env = openWindow();
    await assert.rejects(sliceWork(range(3), item => { if (item === 1) throw new Error("step failed"); }, { win: env.win }), /step failed/);
  });
});

describe("windowTiming: frame.js owns the frame, idle and turn timing of every core module", () => {
  it("takes its timers, frames, idle time and clocks from the window it is given", async () => {
    const { win, clock, dom, pending } = openWindow();
    const timing = windowTiming(win);
    assert.ok(timing.win === win, "timing uses the given window");
    assert.ok(Object.isFrozen(timing));
    const ran = [];
    const idle = deadline => ran.push(deadline.didTimeout ? "idle timeout" : "idle");
    const cancelLater = timing.later(() => ran.push("later"), 10);
    timing.later(() => ran.push("kept"), 10);
    cancelLater();
    timing.nextFrame(() => ran.push("frame"));
    timing.whenIdle(idle, 500);
    await clock.frame();
    assert.deepEqual(ran, ["idle", "kept", "frame"]);
    dom.hide();
    timing.whenIdle(idle, 500);
    await clock.advance(499);
    assert.equal(ran.length, 3);
    await clock.advance(1);
    assert.deepEqual(ran, ["idle", "kept", "frame", "idle timeout"]);
    assert.equal(timing.monotonicNow(), clock.monotonic());
    assert.equal(timing.wallNow(), clock.now());
    assert.deepEqual(pending(), QUIET);
  });

  it("a frame, turn or idle callback that throws reports to diagnostics under its phase, with or without the window's own frames, channel and idle time", async () => {
    for (const options of [{}, { idle: false, frames: false, channel: false }, { hidden: true }]) {
      const { win, clock, errors, pending } = openWindow(options), pushed = [];
      win.app = { orbitDiagnostics: { push: record => pushed.push(record) } };
      const timing = windowTiming(win);
      for (const phase of ["nextFrame", "nextTurn", "whenIdle"]) timing[phase](() => { throw new Error(`${phase} failed`); }, 50);
      await clock.drain();
      assert.deepEqual(pushed.map(record => [record.event, record.data.phase, record.data.error.message]).sort(), [
        [FRAME_CALLBACK_FAILED_EVENT, "frame", "nextFrame failed"],
        [FRAME_CALLBACK_FAILED_EVENT, "idle", "whenIdle failed"],
        [FRAME_CALLBACK_FAILED_EVENT, "turn", "nextTurn failed"],
      ]);
      assert.deepEqual(errors, []);
      assert.deepEqual(pending(), QUIET);
    }
  });

  it("waits FRAME_IDLE_FALLBACK_MS for idle time where the window has no requestIdleCallback, and turns a frame into a turn where it has no frames", async () => {
    const { win, clock, pending } = openWindow({ idle: false, frames: false, channel: false });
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
    assert.deepEqual(pending(), QUIET);
  });

  it("a turn uses the window's MessageChannel when it has one, else the window's own timer, and a cancelled turn closes its channel", async () => {
    const ran = [];
    const bare = openWindow({ channel: false });
    windowTiming(bare.win).nextTurn(() => ran.push("timer turn"));
    windowTiming(bare.win).nextTurn(() => ran.push("cancelled timer turn"))();
    assert.deepEqual(bare.pending(), { ...QUIET, timers: 1 });
    await bare.clock.advance(0);
    assert.deepEqual(ran, ["timer turn"]);
    const { win, clock, pending } = openWindow();
    const timing = windowTiming(win);
    timing.nextTurn(() => ran.push("first"));
    timing.nextTurn(() => ran.push("second"))();
    assert.deepEqual(pending(), { ...QUIET, turns: 1, ports: 2 });
    await clock.advance(0);
    assert.deepEqual(ran, ["timer turn", "first"]);
    assert.deepEqual(pending(), QUIET);
    timing.nextTurn(() => ran.push("only turn"))();
    assert.equal(pending().ports, 0);
    await clock.advance(0);
    assert.deepEqual(ran, ["timer turn", "first"]);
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
