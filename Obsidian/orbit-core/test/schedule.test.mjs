import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { FRAME_BATCH_FALLBACK_MS, HIDDEN_DELAY_MS, WAKE_RECHECK_MS, frameBatched, wakeDelay } = require("../runtime/schedule.js");

function fakeWindow({ hidden = false, frames = true } = {}) {
  const callbacks = new Map();
  const listeners = new Set();
  let nextId = 1;
  const doc = {
    hidden,
    addEventListener(type, fn) { if (type === "visibilitychange") listeners.add(fn); },
    removeEventListener(type, fn) { if (type === "visibilitychange") listeners.delete(fn); },
  };
  const win = {
    document: doc,
    closed: false,
    listeners,
    pendingFrames: () => callbacks.size,
    frame() {
      const due = [...callbacks.values()];
      callbacks.clear();
      for (const fn of due) fn();
      return due.length;
    },
    show() {
      doc.hidden = false;
      for (const fn of [...listeners]) fn({ type: "visibilitychange" });
    },
  };
  if (frames) {
    win.requestAnimationFrame = fn => { const id = nextId++; callbacks.set(id, fn); return id; };
    win.cancelAnimationFrame = id => { callbacks.delete(id); };
  }
  return win;
}

function withTimers(t) {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
}

describe("orbit-core runtime/schedule frameBatched", () => {
  it("bursts run at most once per frame, with the arguments of the latest call", t => {
    withTimers(t);
    const win = fakeWindow();
    const runs = [];
    const batched = frameBatched(value => runs.push(value), () => win);
    batched(1);
    batched(2);
    batched(3);
    assert.equal(win.pendingFrames(), 1);
    win.frame();
    assert.deepEqual(runs, [3]);
    mock.timers.tick(FRAME_BATCH_FALLBACK_MS);
    assert.deepEqual(runs, [3]);
    batched();
    win.frame();
    assert.deepEqual(runs, [3, undefined]);
  });

  it("a window that stops delivering frames still runs the batch, and later calls are never swallowed", t => {
    withTimers(t);
    const win = fakeWindow();
    let runs = 0;
    const batched = frameBatched(() => { runs += 1; }, () => win);
    batched();
    batched();
    mock.timers.tick(FRAME_BATCH_FALLBACK_MS);
    assert.equal(runs, 1);
    assert.equal(batched.pending(), false);
    batched();
    mock.timers.tick(FRAME_BATCH_FALLBACK_MS);
    assert.equal(runs, 2);
  });

  it("a call after the view moved to another window, or after its window closed, schedules the batch there", t => {
    withTimers(t);
    const first = fakeWindow();
    const second = fakeWindow();
    let current = first;
    let runs = 0;
    const batched = frameBatched(() => { runs += 1; }, () => current);
    batched();
    current = second;
    batched();
    assert.equal(first.pendingFrames(), 0);
    second.frame();
    assert.equal(runs, 1);

    current = first;
    batched();
    first.closed = true;
    current = second;
    batched();
    second.frame();
    assert.equal(runs, 2);
    mock.timers.tick(FRAME_BATCH_FALLBACK_MS);
    assert.equal(runs, 2);
  });

  it("a hidden window gathers calls for HIDDEN_DELAY_MS but runs them as soon as it shows", t => {
    withTimers(t);
    const win = fakeWindow({ hidden: true });
    let runs = 0;
    const batched = frameBatched(() => { runs += 1; }, () => win);
    batched();
    batched();
    assert.equal(win.pendingFrames(), 0);
    assert.equal(win.listeners.size, 1);
    win.show();
    assert.equal(runs, 1);
    assert.equal(win.listeners.size, 0);
    mock.timers.tick(HIDDEN_DELAY_MS);
    assert.equal(runs, 1);

    const hidden = fakeWindow({ hidden: true });
    const slow = frameBatched(() => { runs += 1; }, () => hidden);
    slow();
    mock.timers.tick(HIDDEN_DELAY_MS - 1);
    assert.equal(runs, 1);
    mock.timers.tick(1);
    assert.equal(runs, 2);
    assert.equal(hidden.listeners.size, 0);
  });

  it("without a window of its own a batch follows Obsidian's active window", t => {
    withTimers(t);
    const popout = fakeWindow();
    const previous = globalThis.activeWindow;
    globalThis.activeWindow = popout;
    t.after(() => {
      if (previous === undefined) delete globalThis.activeWindow;
      else globalThis.activeWindow = previous;
    });
    let runs = 0;
    const batched = frameBatched(() => { runs += 1; });
    batched();
    assert.equal(popout.pendingFrames(), 1);
    popout.frame();
    assert.equal(runs, 1);
  });

  it("cancel drops a waiting batch with its arguments, and flush runs it at once", t => {
    withTimers(t);
    const win = fakeWindow();
    const runs = [];
    const batched = frameBatched(value => runs.push(value), () => win);
    batched("dropped");
    batched.cancel();
    assert.equal(batched.pending(), false);
    win.frame();
    mock.timers.tick(FRAME_BATCH_FALLBACK_MS);
    assert.deepEqual(runs, []);
    batched("now");
    batched.flush();
    assert.deepEqual(runs, ["now"]);
    assert.equal(win.pendingFrames(), 0);
  });
});

describe("orbit-core runtime/schedule: waiting for a moment", () => {
  it("a moment is noticed at most WAKE_RECHECK_MS after the computer wakes, however long its timer stood still during sleep", () => {
    const HOUR = 3600000, deadline = 10 * HOUR, asleepFrom = 2 * HOUR + 60000, awakeAgain = asleepFrom + 9 * HOUR;
    let wall = 0, waits = 0;
    for (let delay = wakeDelay(deadline, wall); delay > 0; delay = wakeDelay(deadline, wall)) {
      const start = wall;
      wall += delay;
      if (start <= asleepFrom && wall > asleepFrom) wall += awakeAgain - asleepFrom;
      waits += 1;
      assert.ok(waits < 100);
    }
    assert.ok(wall >= deadline);
    assert.ok(wall - awakeAgain <= WAKE_RECHECK_MS, `noticed ${(wall - awakeAgain) / 60000} minutes after waking`);
  });

  it("a near moment is waited for exactly, a passed one is due at once, and without a moment there is nothing to wait for", () => {
    assert.equal(wakeDelay(5000, 2000), 3000);
    assert.equal(wakeDelay(2000, 5000), 0);
    assert.equal(wakeDelay(365 * 86400000, 0), WAKE_RECHECK_MS);
    for (const nothing of [NaN, Infinity, null, undefined, "2026-12-24"]) assert.equal(wakeDelay(nothing, 0), null);
  });
});
