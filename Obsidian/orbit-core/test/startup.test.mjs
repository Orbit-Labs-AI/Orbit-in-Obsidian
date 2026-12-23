import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { createElement, createHost, createWindow, createClock, diagnosticsOf, drainMicrotasks, freshModule } from "./helpers/runtime-host.mjs";
import {
  STARTUP_GIT_SLOTS,
  STARTUP_IDLE_DEADLINE_MS,
  STARTUP_IDLE_WAIT_MS,
  STARTUP_MILESTONES,
  STARTUP_MILESTONE_WAIT_MS,
  STARTUP_PRIORITIES,
  STARTUP_SLICE_BUDGET_MS,
  createStartupScheduler,
  startupScheduler,
} from "../runtime/startup.js";
import { FRAME_CALLBACK_FAILED_EVENT, FRAME_SLICE_MS, frameScheduler, nextFrame } from "../runtime/frame.js";

const startupModuleUrl = new URL("../runtime/startup.js", import.meta.url);
const nothingPending = { timers: 0, frames: 0, idles: 0 };

describe("orbit-core runtime/startup", () => {
  it("names the milestones, the four priorities and two Git slots of the contract", () => {
    assert.deepEqual(STARTUP_MILESTONES, ["layout", "identity:actor", "identity:journal", "identity:workspace", "identity:reminders", "sync:first-cycle", "personal:started", "idle"]);
    assert.deepEqual(STARTUP_PRIORITIES, ["visible", "user", "background", "idle"]);
    assert.equal(STARTUP_GIT_SLOTS, 2);
    assert.equal(STARTUP_SLICE_BUDGET_MS, 8);
  });

  it("one scheduler per app is shared by every bundle copy under Symbol.for(\"orbit.startup.v1\")", async () => {
    const host = createHost();
    const firstBundle = freshModule(startupModuleUrl);
    const secondBundle = freshModule(startupModuleUrl);
    assert.notEqual(firstBundle.startupScheduler, secondBundle.startupScheduler);
    const fromFirst = firstBundle.startupScheduler(host.app);
    const fromSecond = secondBundle.startupScheduler(host.app);
    assert.equal(fromFirst, fromSecond);
    assert.equal(host.app[Symbol.for("orbit.startup.v1")], fromFirst);
    assert.ok(Object.isFrozen(fromFirst));
    assert.deepEqual(Object.keys(fromFirst).sort(), ["gitSlot", "mark", "milestones", "reached", "reset", "revision", "schedule", "signal", "slice", "when"]);
    assert.equal(fromFirst.revision, 1);
    const ran = [];
    void fromSecond.schedule(() => ran.push("second bundle"), { priority: "user" });
    void fromFirst.schedule(() => ran.push("first bundle"), { priority: "visible" });
    host.workspace.finishLayout();
    await host.clock.advance(0);
    assert.deepEqual(ran, ["first bundle", "second bundle"]);
    await host.clock.advance(STARTUP_MILESTONE_WAIT_MS);
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("startupScheduler needs the app", () => {
    assert.throws(() => startupScheduler(null), TypeError);
  });

  it("nothing runs before the layout milestone, which follows workspace.onLayoutReady", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const ran = [];
    for (const priority of STARTUP_PRIORITIES) void scheduler.schedule(() => ran.push(priority), { priority });
    await host.clock.advance(STARTUP_MILESTONE_WAIT_MS * 2);
    assert.deepEqual(ran, []);
    assert.equal(scheduler.reached("layout"), false);
    assert.deepEqual(host.clock.pending(), nothingPending);
    host.workspace.finishLayout();
    assert.equal(scheduler.reached("layout"), true);
    await host.clock.advance(0);
    assert.deepEqual(ran, ["visible", "user", "background"]);
    scheduler.dispose();
  });

  it("a workspace whose layout is already ready reaches layout at creation", () => {
    const host = createHost({ layoutReady: true });
    const scheduler = createStartupScheduler(host.app);
    assert.equal(scheduler.reached("layout"), true);
    scheduler.dispose();
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("without onLayoutReady, layout counts as reached when the scheduler is created", () => {
    const clock = createClock();
    const win = createWindow(clock);
    const scheduler = createStartupScheduler({ workspace: { containerEl: createElement(win.document) } });
    assert.equal(scheduler.reached("layout"), true);
    scheduler.dispose();
    assert.deepEqual(clock.pending(), nothingPending);
  });

  it("tasks start in priority order after layout, one per turn, and a later task of higher priority starts first", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const ran = [];
    void scheduler.schedule(() => ran.push("background 1"), { priority: "background" });
    void scheduler.schedule(() => ran.push("user 1"), { priority: "user" });
    void scheduler.schedule(() => ran.push("background 2"), { priority: "background" });
    void scheduler.schedule(() => ran.push("visible 1"), { priority: "visible" });
    host.workspace.finishLayout();
    await drainMicrotasks();
    assert.deepEqual(ran, []);
    assert.equal(await host.clock.runNext(), true);
    assert.deepEqual(ran, ["visible 1"]);
    assert.equal(await host.clock.runNext(), true);
    assert.deepEqual(ran, ["visible 1", "user 1"]);
    void scheduler.schedule(() => ran.push("visible 2"), { priority: "visible" });
    assert.equal(await host.clock.runNext(), true);
    assert.deepEqual(ran, ["visible 1", "user 1", "visible 2"]);
    await host.clock.advance(0);
    assert.deepEqual(ran, ["visible 1", "user 1", "visible 2", "background 1", "background 2"]);
    scheduler.dispose();
  });

  it("a started task never holds the next start: an unsettled task still lets the queue go on", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const ran = [];
    void scheduler.schedule(() => new Promise(() => { ran.push("never settles"); }), { priority: "visible" });
    void scheduler.schedule(() => ran.push("next"), { priority: "background" });
    host.workspace.finishLayout();
    await host.clock.advance(0);
    assert.deepEqual(ran, ["never settles", "next"]);
    scheduler.dispose();
  });

  it("the schedule promise resolves with the task's value", async () => {
    const host = createHost({ layoutReady: true });
    const scheduler = createStartupScheduler(host.app);
    const answer = scheduler.schedule(async () => "value", { priority: "user" });
    await host.clock.advance(0);
    assert.equal(await answer, "value");
    scheduler.dispose();
  });

  it("a task that throws or rejects reports to diagnostics, rejects its own promise and never stops the queue", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const unhandled = [];
    const onUnhandled = reason => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const ran = [];
      const thrown = scheduler.schedule(() => { throw new Error("sync failure"); }, { priority: "user", label: "notify:feed" });
      const rejected = scheduler.schedule(async () => { throw new Error("async failure"); }, { priority: "user", label: "board:refresh" });
      void scheduler.schedule(() => { throw new Error("nobody waits for this one"); }, { priority: "user", label: "decisions:homes" });
      const kept = scheduler.schedule(() => { ran.push("after the failures"); return 42; }, { priority: "background", label: "comments:hints" });
      host.workspace.finishLayout();
      await host.clock.advance(0);
      await assert.rejects(thrown, /sync failure/);
      await assert.rejects(rejected, /async failure/);
      assert.equal(await kept, 42);
      assert.deepEqual(ran, ["after the failures"]);
      const reports = diagnosticsOf(host.app, "startup.task-failed");
      assert.deepEqual(reports.map(report => report.data.label), ["notify:feed", "board:refresh", "decisions:homes"]);
      assert.equal(reports[0].level, "error");
      assert.equal(reports[0].data.priority, "user");
      assert.match(reports[0].data.error.message, /sync failure/);
      await drainMicrotasks(5);
      assert.deepEqual(unhandled, []);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      scheduler.dispose();
    }
  });

  it("a task with after starts once every milestone it names is signalled, with nothing missed", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const contexts = [];
    void scheduler.schedule(context => contexts.push(context), { priority: "user", after: ["identity:actor", "identity:reminders"] });
    host.workspace.finishLayout();
    await host.clock.advance(0);
    assert.equal(contexts.length, 0);
    scheduler.signal("identity:actor");
    await host.clock.advance(0);
    assert.equal(contexts.length, 0);
    scheduler.signal("identity:reminders");
    await host.clock.advance(0);
    assert.equal(contexts.length, 1);
    assert.deepEqual(contexts[0].missed, []);
    assert.equal(contexts[0].signal, null);
    scheduler.dispose();
  });

  it("a frame callback that throws in a hidden window never keeps plugins from starting, now or when they are reloaded later", async t => {
    const { app, clock, dom, start, dispose } = createObsidian();
    t.after(dispose);
    dom.hide();
    await start();
    const scheduler = createStartupScheduler(app), started = [];
    await clock.advance(STARTUP_IDLE_WAIT_MS);
    assert.equal(scheduler.reached("idle"), true);
    nextFrame(dom.window, () => { throw new Error("a view failed to draw"); });
    void scheduler.schedule(() => started.push("sync:boot"), { priority: "background", label: "sync:boot" });
    await clock.advance(0);
    assert.deepEqual(started, ["sync:boot"]);
    void scheduler.schedule(() => started.push("a reloaded plugin"), { priority: "user" });
    await clock.advance(0);
    assert.deepEqual(started, ["sync:boot", "a reloaded plugin"]);
    assert.deepEqual(diagnosticsOf(app, FRAME_CALLBACK_FAILED_EVENT).map(record => record.data.error.message), ["a view failed to draw"]);
    scheduler.dispose();
  });

  it("when() resolves true at a signal, at once for a reached milestone, and signal() is idempotent", async () => {
    const host = createHost({ layoutReady: true });
    const scheduler = createStartupScheduler(host.app);
    const answers = [];
    void scheduler.when("identity:journal").then(value => answers.push(value));
    await drainMicrotasks();
    assert.deepEqual(answers, []);
    scheduler.signal("identity:journal");
    scheduler.signal("identity:journal");
    await drainMicrotasks();
    assert.deepEqual(answers, [true]);
    assert.equal(await scheduler.when("identity:journal"), true);
    assert.equal(scheduler.reached("identity:journal"), true);
    assert.equal(await scheduler.when("layout"), true);
    scheduler.dispose();
  });

  it("a milestone that is never signalled holds nothing forever: a wait ends STARTUP_MILESTONE_WAIT_MS after layout, or after its call when that comes later, with the milestone in missed", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    let answer;
    void scheduler.when("sync:first-cycle").then(value => { answer = value; });
    const missedLists = [];
    void scheduler.schedule(context => missedLists.push(context.missed), { priority: "background", after: ["sync:first-cycle", "layout"] });
    await host.clock.advance(STARTUP_MILESTONE_WAIT_MS * 3);
    assert.equal(answer, undefined);
    host.workspace.finishLayout();
    await host.clock.advance(STARTUP_MILESTONE_WAIT_MS - 1);
    assert.equal(answer, undefined);
    assert.deepEqual(missedLists, []);
    await host.clock.advance(1);
    assert.equal(answer, false);
    assert.deepEqual(missedLists, [["sync:first-cycle"]]);
    assert.equal(scheduler.reached("sync:first-cycle"), false);
    const warnings = diagnosticsOf(host.app, "startup.milestones-missed");
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].level, "warn");
    assert.deepEqual(warnings[0].data.milestones, ["sync:first-cycle"]);
    let late;
    void scheduler.when("identity:actor").then(value => { late = value; });
    await host.clock.advance(STARTUP_MILESTONE_WAIT_MS - 1);
    assert.equal(late, undefined);
    await host.clock.advance(1);
    assert.equal(late, false);
    const ranLate = [];
    void scheduler.schedule(context => ranLate.push(context.missed), { priority: "user", after: ["personal:started"], waitMs: 0 });
    await host.clock.advance(0);
    assert.deepEqual(ranLate, [["personal:started"]]);
    scheduler.signal("sync:first-cycle");
    assert.equal(await scheduler.when("sync:first-cycle"), true);
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("when() and schedule() take a per-call waitMs, and the default wait stays STARTUP_MILESTONE_WAIT_MS", async () => {
    const host = createHost({ layoutReady: true });
    const scheduler = createStartupScheduler(host.app);
    const slowNetworkMs = STARTUP_MILESTONE_WAIT_MS * 2;
    const answers = [];
    void scheduler.when("sync:first-cycle", { waitMs: slowNetworkMs }).then(value => answers.push(["long", value]));
    void scheduler.when("sync:first-cycle").then(value => answers.push(["default", value]));
    void scheduler.when("sync:first-cycle", { waitMs: Number.NaN }).then(value => answers.push(["not a number", value]));
    const started = [];
    void scheduler.schedule(context => started.push(["long", context.missed]), { priority: "user", after: ["sync:first-cycle"], waitMs: slowNetworkMs, label: "notify:bulletin-start" });
    void scheduler.schedule(context => started.push(["default", context.missed]), { priority: "user", after: ["sync:first-cycle"] });
    await host.clock.advance(STARTUP_MILESTONE_WAIT_MS - 1);
    assert.deepEqual(answers, []);
    assert.deepEqual(started, []);
    await host.clock.advance(1);
    assert.deepEqual(answers, [["default", false], ["not a number", false]]);
    assert.deepEqual(started, [["default", ["sync:first-cycle"]]]);
    await host.clock.advance(slowNetworkMs - STARTUP_MILESTONE_WAIT_MS - 1);
    assert.equal(answers.length, 2);
    assert.equal(started.length, 1);
    await host.clock.advance(1);
    assert.deepEqual(answers.at(-1), ["long", false]);
    assert.deepEqual(started.at(-1), ["long", ["sync:first-cycle"]]);
    scheduler.dispose();
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("a wait that its milestone ends early leaves no timer behind", async () => {
    const host = createHost({ layoutReady: true });
    const scheduler = createStartupScheduler(host.app);
    const answer = scheduler.when("identity:reminders", { waitMs: 5000 });
    const started = scheduler.schedule(context => context.missed, { priority: "user", after: ["identity:reminders"], waitMs: 5000 });
    scheduler.signal("identity:reminders");
    assert.equal(await answer, true);
    await host.clock.advance(0);
    assert.deepEqual(await started, []);
    assert.deepEqual(host.clock.timerDelays().filter(delay => delay === 5000), []);
    scheduler.dispose();
  });

  it("reset() lets a milestone's owner take it back at unload: later waits hold until it is signalled again, and layout and idle cannot be reset", async () => {
    const host = createHost({ layoutReady: true });
    const scheduler = createStartupScheduler(host.app);
    scheduler.signal("identity:actor");
    assert.equal(await scheduler.when("identity:actor"), true);
    scheduler.reset("identity:actor");
    assert.equal(scheduler.reached("identity:actor"), false);
    let answer;
    void scheduler.when("identity:actor").then(value => { answer = value; });
    const contexts = [];
    void scheduler.schedule(context => contexts.push(context.missed), { priority: "user", after: ["identity:actor"] });
    await host.clock.advance(STARTUP_MILESTONE_WAIT_MS - 1);
    assert.equal(answer, undefined);
    assert.deepEqual(contexts, []);
    scheduler.signal("identity:actor");
    await host.clock.advance(0);
    assert.equal(answer, true);
    assert.deepEqual(contexts, [[]]);
    assert.equal(scheduler.reached("idle"), true);
    scheduler.reset("layout");
    scheduler.reset("idle");
    assert.equal(scheduler.reached("layout"), true);
    assert.equal(scheduler.reached("idle"), true);
    assert.deepEqual(diagnosticsOf(host.app, "startup.reset-refused").map(report => report.data.milestone), ["layout", "idle"]);
    scheduler.reset("personal:started");
    assert.equal(scheduler.reached("personal:started"), false);
    scheduler.dispose();
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("reset() is shared like the rest of the scheduler: a bundle of another plugin sees the milestone go and come back", async () => {
    const host = createHost({ layoutReady: true });
    const owner = freshModule(startupModuleUrl).startupScheduler(host.app);
    const dependent = freshModule(startupModuleUrl).startupScheduler(host.app);
    owner.signal("identity:journal");
    assert.equal(dependent.reached("identity:journal"), true);
    owner.reset("identity:journal");
    assert.equal(dependent.reached("identity:journal"), false);
    const waiting = dependent.when("identity:journal");
    owner.signal("identity:journal");
    assert.equal(await waiting, true);
    await host.clock.advance(STARTUP_MILESTONE_WAIT_MS);
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("idle comes once startup tasks have settled and the window is idle; idle tasks then start one per idle callback", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const ran = [];
    void scheduler.schedule(() => ran.push("idle 1"), { priority: "idle" });
    void scheduler.schedule(() => ran.push("idle 2"), { priority: "idle" });
    let finishStartupTask;
    void scheduler.schedule(() => new Promise(resolve => { finishStartupTask = resolve; }), { priority: "background" });
    host.workspace.finishLayout();
    await host.clock.advance(0);
    assert.equal(scheduler.reached("idle"), false);
    assert.equal(await host.clock.idle(), 0);
    finishStartupTask();
    await host.clock.advance(0);
    assert.equal(await host.clock.idle(), 1);
    assert.equal(scheduler.reached("idle"), true);
    assert.deepEqual(ran, []);
    assert.equal(await host.clock.idle(), 1);
    assert.deepEqual(ran, ["idle 1"]);
    assert.equal(await host.clock.idle(), 1);
    assert.deepEqual(ran, ["idle 1", "idle 2"]);
    assert.equal(await host.clock.idle(), 0);
    scheduler.dispose();
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("idle waits for idle time at most STARTUP_IDLE_WAIT_MS once startup work is done", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    host.workspace.finishLayout();
    await host.clock.advance(STARTUP_IDLE_WAIT_MS - 1);
    assert.equal(scheduler.reached("idle"), false);
    await host.clock.advance(1);
    assert.equal(scheduler.reached("idle"), true);
    scheduler.dispose();
  });

  it("idle comes 30 s after layout at the latest, even while a startup task never settles", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    void scheduler.schedule(() => new Promise(() => {}), { priority: "background" });
    host.workspace.finishLayout();
    await host.clock.advance(STARTUP_IDLE_DEADLINE_MS - 1);
    assert.equal(scheduler.reached("idle"), false);
    await host.clock.advance(1);
    assert.equal(scheduler.reached("idle"), true);
    scheduler.dispose();
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("the idle deadline is held only while startup work waits or runs, and work that comes later still meets idle STARTUP_IDLE_DEADLINE_MS after layout", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    host.workspace.finishLayout();
    await host.clock.advance(0);
    assert.deepEqual(host.clock.pending(), { timers: 0, frames: 0, idles: 1 });
    await host.clock.advance(STARTUP_IDLE_WAIT_MS / 2);
    void scheduler.schedule(() => new Promise(() => {}), { priority: "background" });
    await host.clock.advance(0);
    assert.deepEqual(host.clock.pending(), { timers: 1, frames: 0, idles: 1 });
    await host.clock.advance(STARTUP_IDLE_DEADLINE_MS - STARTUP_IDLE_WAIT_MS / 2 - 1);
    assert.equal(scheduler.reached("idle"), false);
    await host.clock.advance(1);
    assert.equal(scheduler.reached("idle"), true);
    scheduler.dispose();
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("tasks that an unloading plugin's signal takes out take the idle deadline and the queue's turn with them: only the app's wait for idle stays", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const lifetimeController = new AbortController();
    const lifetime = lifetimeController.signal;
    const waiting = scheduler.schedule(() => {}, { priority: "background", after: ["identity:journal"], signal: lifetime });
    const ready = scheduler.schedule(() => {}, { priority: "visible", signal: lifetime });
    host.workspace.finishLayout();
    assert.equal(host.clock.pending().timers, 3);
    lifetimeController.abort();
    await Promise.allSettled([waiting, ready]);
    assert.deepEqual(host.clock.pending(), { timers: 0, frames: 0, idles: 1 });
    await host.clock.advance(STARTUP_IDLE_WAIT_MS);
    assert.equal(scheduler.reached("idle"), true);
    assert.deepEqual(host.clock.pending(), nothingPending);
    scheduler.dispose();
  });

  it("an idle task that an unloading plugin's signal takes out after idle takes its idle callback with it", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const lifetimeController = new AbortController();
    const lifetime = lifetimeController.signal;
    const ran = [];
    const later = scheduler.schedule(() => ran.push("idle task"), { priority: "idle", signal: lifetime });
    host.workspace.finishLayout();
    await host.clock.advance(STARTUP_IDLE_WAIT_MS);
    assert.equal(scheduler.reached("idle"), true);
    assert.deepEqual(host.clock.pending(), { timers: 0, frames: 0, idles: 1 });
    lifetimeController.abort();
    await assert.rejects(later, error => error.name === "AbortError");
    assert.deepEqual(host.clock.pending(), nothingPending);
    assert.deepEqual(ran, []);
    const kept = scheduler.schedule(() => ran.push("next idle task"), { priority: "idle" });
    assert.equal(await host.clock.idle(), 1);
    await kept;
    assert.deepEqual(ran, ["next idle task"]);
    scheduler.dispose();
  });

  it("when() takes a signal: an aborted wait resolves false at once and leaves no timer or listener behind", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const lifetimeController = new AbortController();
    const lifetime = lifetimeController.signal;
    host.workspace.finishLayout();
    const waiting = scheduler.when("sync:first-cycle", { signal: lifetime });
    assert.equal(getEventListeners(lifetime, "abort").length, 1);
    assert.equal(host.clock.pending().timers, 1);
    lifetimeController.abort();
    assert.equal(await waiting, false);
    assert.equal(getEventListeners(lifetime, "abort").length, 0);
    assert.equal(host.clock.pending().timers, 0);
    assert.equal(await scheduler.when("sync:first-cycle", { signal: lifetime }), false);
    const keptController = new AbortController();
    const kept = keptController.signal;
    const reached = scheduler.when("sync:first-cycle", { signal: kept });
    scheduler.signal("sync:first-cycle");
    assert.equal(await reached, true);
    assert.equal(getEventListeners(kept, "abort").length, 0);
    scheduler.dispose();
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("layout and idle belong to the scheduler: signal() refuses them and reports the attempt", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const ran = [];
    void scheduler.schedule(() => ran.push("visible"), { priority: "visible" });
    void scheduler.schedule(() => ran.push("idle task"), { priority: "idle" });
    scheduler.signal("layout");
    scheduler.signal("idle");
    await host.clock.advance(STARTUP_MILESTONE_WAIT_MS);
    await host.clock.idle();
    assert.equal(scheduler.reached("layout"), false);
    assert.equal(scheduler.reached("idle"), false);
    assert.deepEqual(ran, []);
    assert.deepEqual(diagnosticsOf(host.app, "startup.signal-refused").map(report => report.data.milestone), ["layout", "idle"]);
    host.workspace.finishLayout();
    await host.clock.advance(STARTUP_IDLE_WAIT_MS);
    await host.clock.idle();
    assert.deepEqual(ran, ["visible", "idle task"]);
    scheduler.dispose();
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("gitSlot lets at most STARTUP_GIT_SLOTS Git processes run until idle, in arrival order, and a release is idempotent", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    host.workspace.finishLayout();
    const granted = [];
    const releases = new Map();
    for (let index = 0; index < STARTUP_GIT_SLOTS + 3; index++) {
      void scheduler.gitSlot().then(release => { granted.push(index); releases.set(index, release); });
    }
    await drainMicrotasks();
    assert.deepEqual(granted, [0, 1]);
    releases.get(0)();
    releases.get(0)();
    await drainMicrotasks();
    assert.deepEqual(granted, [0, 1, 2]);
    await host.clock.advance(STARTUP_IDLE_WAIT_MS);
    assert.equal(scheduler.reached("idle"), true);
    assert.deepEqual(granted, [0, 1, 2, 3, 4]);
    const afterIdle = await Promise.all([scheduler.gitSlot(), scheduler.gitSlot(), scheduler.gitSlot()]);
    assert.equal(afterIdle.length, 3);
    for (const release of releases.values()) release();
    scheduler.dispose();
  });

  it("a gitSlot waiter whose signal aborts rejects and gives its place to the next one", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const held = await Promise.all([scheduler.gitSlot(), scheduler.gitSlot()]);
    const signalController = new AbortController();
    const signal = signalController.signal;
    const abandoned = scheduler.gitSlot({ signal });
    let nextGranted = false;
    void scheduler.gitSlot().then(() => { nextGranted = true; });
    assert.equal(getEventListeners(signal, "abort").length, 1);
    signalController.abort();
    await assert.rejects(abandoned, error => error.name === "AbortError");
    held[0]();
    await drainMicrotasks();
    assert.equal(nextGranted, true);
    await assert.rejects(scheduler.gitSlot({ signal }), error => error.name === "AbortError");
    scheduler.dispose();
  });

  it("slice is sliceWork: it runs steps until its budget is spent, yields to the next frame of the app's window, and reports what it completed", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const stepsPerTurn = [0];
    const items = Array.from({ length: 10 }, (_, index) => index);
    const seen = [];
    const result = scheduler.slice(items, (item, index) => {
      host.clock.tick(3);
      seen.push([item, index]);
      stepsPerTurn[stepsPerTurn.length - 1] += 1;
    });
    assert.deepEqual(stepsPerTurn, [3]);
    while (seen.length < items.length) {
      stepsPerTurn.push(0);
      assert.equal(await host.clock.frame(), 1);
    }
    assert.deepEqual(stepsPerTurn, [3, 3, 3, 1]);
    assert.deepEqual(await result, { done: true, completed: 10 });
    assert.deepEqual(seen.map(([item, index]) => item === index), Array(10).fill(true));
    scheduler.dispose();
  });

  it("slice is sliceWork: inside a frame scheduler turn its first slice takes only what the turn has left", async () => {
    const host = createHost({ layoutReady: true });
    const scheduler = createStartupScheduler(host.app);
    let steps = 0;
    const done = frameScheduler(host.win).task(() => {
      host.clock.tick(FRAME_SLICE_MS - 2);
      return scheduler.slice(Array.from({ length: 10 }, (_, index) => index), () => { host.clock.tick(1); steps += 1; });
    });
    await host.clock.frame();
    await host.clock.advance(0);
    assert.equal(steps, 2);
    while (steps < 10) assert.equal(await host.clock.frame(), 1);
    assert.deepEqual(await done, { done: true, completed: 10 });
    scheduler.dispose();
  });

  it("slice stops when its signal aborts and says how far it came", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const controller = new AbortController();
    const result = scheduler.slice(Array.from({ length: 10 }, (_, index) => index), item => {
      host.clock.tick(3);
      if (item === 4) controller.abort();
    }, { signal: controller.signal });
    assert.equal(await host.clock.frame(), 1);
    assert.deepEqual(await result, { done: false, completed: 5 });
    assert.deepEqual(host.clock.pending(), nothingPending);
    scheduler.dispose();
  });

  it("an aborted signal takes a queued task out and rejects it with an AbortError; a started task drops its abort listener", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const ran = [];
    const stoppedController = new AbortController();
    const stopped = stoppedController.signal;
    const cancelled = scheduler.schedule(() => ran.push("cancelled"), { priority: "user", signal: stopped });
    assert.equal(getEventListeners(stopped, "abort").length, 1);
    stoppedController.abort();
    await assert.rejects(cancelled, error => error.name === "AbortError");
    assert.equal(getEventListeners(stopped, "abort").length, 0);
    const alreadyStopped = scheduler.schedule(() => ran.push("already stopped"), { signal: stopped });
    await assert.rejects(alreadyStopped, error => error.name === "AbortError");
    const runningController = new AbortController();
    const running = runningController.signal;
    const contexts = [];
    void scheduler.schedule(context => contexts.push(context), { priority: "user", signal: running });
    host.workspace.finishLayout();
    await host.clock.advance(0);
    assert.deepEqual(ran, []);
    assert.equal(contexts.length, 1);
    assert.equal(contexts[0].signal, running);
    assert.equal(getEventListeners(running, "abort").length, 0);
    scheduler.dispose();
  });

  it("mark writes performance.mark(\"orbit:<label>\"); milestones and labelled tasks mark themselves until idle", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    scheduler.mark("board:onload-end");
    void scheduler.schedule(() => {}, { priority: "visible", label: "board:paint" });
    void scheduler.schedule(() => {}, { priority: "visible" });
    host.workspace.finishLayout();
    await host.clock.advance(0);
    scheduler.signal("identity:actor");
    scheduler.signal("identity:actor");
    await host.clock.advance(STARTUP_IDLE_WAIT_MS);
    assert.equal(scheduler.reached("idle"), true);
    void scheduler.schedule(() => {}, { priority: "user", label: "notify:rows" });
    await host.clock.advance(0);
    assert.deepEqual(host.win.marks, ["orbit:board:onload-end", "orbit:layout", "orbit:board:paint", "orbit:identity:actor", "orbit:idle"]);
    scheduler.dispose();
  });

  it("schedule refuses a missing task and an unknown priority", () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    assert.throws(() => scheduler.schedule(null), TypeError);
    assert.throws(() => scheduler.schedule(() => {}, { priority: "soon" }), RangeError);
    scheduler.dispose();
  });

  it("dispose leaves no timer, frame, idle callback or listener, rejects queued tasks and releases waiters", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const signalController = new AbortController();
    const signal = signalController.signal;
    const queued = scheduler.schedule(() => {}, { priority: "user", after: ["identity:reminders"], signal });
    const waiting = scheduler.when("identity:reminders");
    await Promise.all([scheduler.gitSlot(), scheduler.gitSlot()]);
    const gitWaiter = scheduler.gitSlot();
    host.workspace.finishLayout();
    await host.clock.advance(0);
    assert.notDeepEqual(host.clock.pending(), nothingPending);
    scheduler.dispose();
    assert.deepEqual(host.clock.pending(), nothingPending);
    await assert.rejects(queued, error => error.name === "AbortError");
    assert.equal(await waiting, false);
    assert.equal(typeof (await gitWaiter), "function");
    assert.equal(getEventListeners(signal, "abort").length, 0);
    await assert.rejects(scheduler.schedule(() => {}), error => error.name === "AbortError");
  });

  it("each labelled task and each milestone before idle leaves a kept perf record of its time for the device's local tier", async () => {
    const host = createHost();
    const scheduler = createStartupScheduler(host.app);
    const done = scheduler.schedule(() => {
      host.clock.tick(40);
      return "rows";
    }, { priority: "user", label: "notify:rows" });
    host.clock.tick(250);
    host.workspace.finishLayout();
    await host.clock.advance(0);
    assert.equal(await done, "rows");
    scheduler.signal("identity:actor");
    const tasks = diagnosticsOf(host.app, "startup.task.");
    assert.deepEqual(tasks.map(record => [record.event, record.level, record.ms, record.data.priority]), [["startup.task.notify:rows", "perf", 40, "user"]]);
    const milestones = diagnosticsOf(host.app, "startup.milestone.");
    assert.deepEqual(milestones.map(record => record.event), ["startup.milestone.layout", "startup.milestone.identity:actor"]);
    assert.equal(milestones[0].ms, 1250);
    assert.equal(host.app.orbitDiagnostics.stats().pending, 3);
    await host.clock.advance(STARTUP_IDLE_DEADLINE_MS);
    assert.equal(scheduler.reached("idle"), true);
    const late = scheduler.schedule(() => "late", { priority: "user", label: "notify:late" });
    await host.clock.advance(0);
    assert.equal(await late, "late");
    assert.equal(diagnosticsOf(host.app, "startup.task.notify:late").length, 0);
    scheduler.dispose();
  });
});
