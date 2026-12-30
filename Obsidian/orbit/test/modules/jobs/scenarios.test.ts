import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { signal } from "@preact/signals";
import { contract, implement, point, type Context, type Module } from "../../../src/kernel/index.ts";
import { stoppedProcess } from "../../../src/platform/services/processes.ts";
import { Life, type Around, type Win } from "../../../src/ui/life.ts";
import { whenTabVisible } from "../../../src/ui/shell/visibility.ts";
import { createFakeProcesses } from "../../kit/services/index.ts";
import { changeTask, createTask, tasks } from "../../kit/world/contracts/tasks.ts";
import { modules } from "../../kit/world/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { fakeClock } from "../../ui/fakes.ts";

const words = { en: "Jobs", zh: "任务调度" };
const panel = point<{ title: string }>({ id: "jobs.panel", feature: "jobs.frame-batch" });

test("a scheduled job that fails sync or async is reported without stalling sibling jobs or later ticks", { tags: ["jobs.contain-failures"] }, async () => {
  const world = new World(41), ran: string[] = [];
  let context!: Context;
  const of = contract({ id: "sched", name: words });
  const part: Module = { of, load: async () => ({ default: implement(of, ctx => { context = ctx; return {}; }) }) };
  const mac = new Device(world, [part]);
  const orbit = await mac.open();
  try {
    await world.finish(orbit.part("sched").start());
    context.work.after(0, "sync", () => { ran.push("sync"); throw new Error("sync boom"); });
    context.work.after(0, "async", async () => { ran.push("async"); await world.pause(5); throw new Error("async boom"); });
    context.work.after(0, "sibling", () => { ran.push("sibling"); });
    context.work.after(0, "tick", () => {
      ran.push("tick-1");
      context.work.after(20, "tick", () => { ran.push("tick-2"); throw new Error("tick boom"); });
      context.work.after(40, "tick-later", () => { ran.push("tick-3"); });
      throw new Error("first tick boom");
    });
    context.work.once("once", "now", async () => { ran.push("once-1"); await world.pause(1); throw new Error("once boom"); });
    await world.run(world.now + 100);

    assert.deepEqual(sorted(ran), ["async", "once-1", "sibling", "sync", "tick-1", "tick-2", "tick-3"]);
    assert.deepEqual(ran.filter(one => one.startsWith("tick-")), ["tick-1", "tick-2", "tick-3"]);
    const failures = orbit.problems.map(problem => ({ where: problem.where, error: String(problem.error) }));
    assert.ok(failures.some(one => one.where === "sched:sync" && one.error.includes("sync boom")));
    assert.ok(failures.some(one => one.where === "sched:async" && one.error.includes("async boom")));
    assert.ok(failures.some(one => one.where === "sched:once" && one.error.includes("once boom")));
    assert.ok(failures.some(one => one.where === "sched:tick" && one.error.includes("first tick boom")));
    assert.ok(failures.some(one => one.where === "sched:tick" && one.error.includes("tick boom")));

    context.work.once("once", "now", async () => { ran.push("once-2"); });
    context.work.after(0, "after-failures", () => { ran.push("later"); });
    await world.run(world.now + 100);
    assert.ok(ran.includes("once-2") && ran.includes("later"));
    assert.deepEqual([world.waiting, orbit.count()["timers"], orbit.count()["jobs"]], [0, 0, 0]);
  } finally {
    await world.finish(orbit.close());
  }
});

function sorted(values: readonly string[]): string[] { return [...values].sort(); }

test("mutations within one frame coalesce into one redraw and long keyed work yields between turns without dropping final state", { tags: ["jobs.frame-batch"] }, async () => {
  const world = new World(42);
  let context!: Context, give!: (id: string, title: string) => void;
  const sectionDraws: string[][] = [], countDraws: number[] = [];
  const of = contract({ id: "batch", name: words, points: [panel] });
  const part: Module = {
    of,
    load: async () => ({
      default: implement(of, ctx => {
        context = ctx;
        context.items(panel, items => { sectionDraws.push(items.map(item => item.data.title)); });
        context.items(panel, items => { countDraws.push(items.length); });
        give = (id, title) => { ctx.give(panel, { module: "batch", id, data: { title }, code: undefined, load: async () => undefined }); };
        return {};
      }),
    }),
  };
  const mac = new Device(world, [...modules, part]);
  const orbit = await mac.open();
  try {
    await world.finish(orbit.part("batch").start());
    await world.run();
    sectionDraws.length = 0;
    countDraws.length = 0;
    give("a", "One");
    give("b", "Two");
    give("c", "Three");
    assert.deepEqual([sectionDraws.length, countDraws.length, orbit.count()["frames"]], [0, 0, 2]);
    await world.run();
    assert.deepEqual([sectionDraws, countDraws, orbit.count()["frames"]], [[["One", "Two", "Three"]], [3], 0]);
    give("d", "Four");
    await world.run();
    assert.deepEqual([sectionDraws.at(-1), countDraws.at(-1)], [["One", "Two", "Three", "Four"], 4]);

    const made = await world.finish(Promise.all(Array.from({ length: 12 }, (_, index) => orbit.me.call(createTask, { title: `Task ${index}` }))));
    const ids = made.map(done => done.out.id);
    const stop = new AbortController(), stay = orbit.stay(orbit.me, stop.signal), redraws: string[][] = [];
    stay.live(tasks, { limit: 50 }, rows => { redraws.push(rows.map(row => row.title)); });
    await world.finish(orbit.still());
    redraws.length = 0;

    const timeline: string[] = [];
    const long = context.work.run({ lane: "now", keys: ["long"] }, async caller => {
      for (let index = 0; index < ids.length; index += 3) {
        await Promise.all(ids.slice(index, index + 3).map((id, offset) => caller.call(changeTask, { id, title: `Renamed ${index + offset}` })));
        timeline.push(`slice ${index / 3}`);
        await world.pause(20);
        await context.work.breathe(caller);
      }
      timeline.push("long done");
      return "long finished";
    });
    const urgent = orbit.me.call(createTask, { title: "Urgent" }).then(done => { timeline.push("urgent"); return done; });
    const [result] = await world.finish(Promise.all([long, urgent]));
    assert.equal(result, "long finished");
    assert.ok(timeline.indexOf("urgent") >= 0 && timeline.indexOf("urgent") < timeline.indexOf("long done"));
    assert.equal(timeline.filter(entry => entry.startsWith("slice ")).length, 4);

    await world.finish(orbit.still());
    const expected = [...Array.from({ length: 12 }, (_, index) => `Renamed ${index}`), "Urgent"].sort();
    const final = [...orbit.store.table(tasks).all()].map(row => row.title).sort();
    assert.deepEqual(final, expected);
    assert.deepEqual(redraws.at(-1)!.slice().sort(), expected);
    assert.ok(redraws.length >= 1 && redraws.length <= 13);
    assert.deepEqual([orbit.count()["jobs"], orbit.count()["frames"]], [0, 0]);
    stop.abort();
  } finally {
    await world.finish(orbit.close());
  }
});

test("concurrent git jobs stay within the shared process budget, queue excess work, and release permits on throw or abort", { tags: ["jobs.git-budget"] }, async () => {
  const world = new World(61), life = new AbortController();
  let active = 0, peak = 0;
  const started: string[] = [];
  const control = new Map<string, { resolve(): void; reject(error: unknown): void }>();
  const proc = createFakeProcesses({
    signal: life.signal,
    maxConcurrent: 2,
    run: (command, signal) => {
      const id = command.args[0] ?? "";
      started.push(id);
      active += 1;
      peak = Math.max(peak, active);
      if (id === "throws") {
        active -= 1;
        throw new Error("git failed to start");
      }
      return new Promise((resolve, reject) => {
        let done = false;
        const finish = (settle: () => void) => {
          if (done) return;
          done = true;
          signal.removeEventListener("abort", onAbort);
          active -= 1;
          settle();
        };
        const onAbort = () => finish(() => reject(stoppedProcess()));
        signal.addEventListener("abort", onAbort, { once: true });
        control.set(id, {
          resolve: () => finish(() => resolve({ code: 0, out: new TextEncoder().encode(`ok:${id}`), err: "" })),
          reject: error => finish(() => reject(error)),
        });
        if (signal.aborted) onAbort();
      });
    },
  });
  try {
    const stops = { j1: new AbortController(), j2: new AbortController(), j3: new AbortController(), j4: new AbortController(), j5: new AbortController() };
    const call = (id: string, signal: AbortSignal) => proc.service.run({ program: "git", args: [id] }, signal);
    const j1 = call("j1", stops.j1.signal);
    const j2 = call("j2", stops.j2.signal);
    const j3 = call("j3", stops.j3.signal);
    const j4 = call("j4", stops.j4.signal);
    const j5 = call("j5", stops.j5.signal);
    await world.run();
    assert.deepEqual([started, proc.stats.active, proc.stats.peak, proc.stats.starts], [["j1", "j2"], 2, 2, 2]);

    const queuedStop = assert.rejects(j5, { code: "stopped" });
    stops.j5.abort();
    await queuedStop;
    assert.deepEqual(started, ["j1", "j2"]);

    control.get("j1")!.resolve();
    assert.equal(new TextDecoder().decode((await j1).out), "ok:j1");
    await world.run();
    assert.deepEqual(started, ["j1", "j2", "j3"]);
    assert.equal(proc.stats.active, 2);

    const failed = assert.rejects(j2, /git remote failed/);
    control.get("j2")!.reject(new Error("git remote failed"));
    await failed;
    await world.run();
    assert.deepEqual(started, ["j1", "j2", "j3", "j4"]);
    assert.equal(proc.stats.active, 2);

    const stopped = assert.rejects(j3, { code: "stopped" });
    stops.j3.abort();
    await stopped;
    await world.run();
    assert.equal(proc.stats.active, 1);

    const thrown = assert.rejects(call("throws", new AbortController().signal), /git failed to start/);
    await thrown;
    await world.run();
    assert.deepEqual([proc.stats.active, proc.stats.peak], [1, 2]);

    control.get("j4")!.resolve();
    assert.equal(new TextDecoder().decode((await j4).out), "ok:j4");
    await world.run();
    assert.deepEqual([started, proc.stats.active, proc.stats.peak, proc.stats.starts, proc.calls.length], [
      ["j1", "j2", "j3", "j4", "throws"], 0, 2, 5, 5,
    ]);
  } finally {
    life.abort();
    await proc.dispose();
  }
});

function tabWindow(hidden: boolean) {
  const doc = Object.assign(new EventTarget(), { hidden, defaultView: null as unknown });
  let nextId = 0, requested = 0;
  const queue = new Map<number, () => void>();
  const observers: { readonly targets: unknown[]; readonly seen: (isIntersecting: boolean) => void; disconnected: boolean }[] = [];
  const win = {
    document: doc,
    IntersectionObserver: class {
      readonly #report: (entries: { readonly isIntersecting: boolean }[]) => void;
      targets: unknown[] = [];
      disconnected = false;
      constructor(report: (entries: { readonly isIntersecting: boolean }[]) => void) { this.#report = report; observers.push(this); }
      observe(target: unknown) { this.targets.push(target); }
      unobserve() {}
      disconnect() { this.disconnected = true; }
      seen(isIntersecting: boolean) { this.#report([{ isIntersecting }]); }
    },
    requestAnimationFrame(run: () => void) {
      requested += 1;
      const id = ++nextId;
      queue.set(id, run);
      return id;
    },
    cancelAnimationFrame(id: number) { queue.delete(id); },
  };
  doc.defaultView = win;
  return {
    win: win as unknown as Win,
    doc,
    flush() {
      const due = [...queue.values()];
      queue.clear();
      for (const run of due) run();
    },
    setHidden(value: boolean) {
      doc.hidden = value;
      doc.dispatchEvent(new Event("visibilitychange"));
    },
    seen(target: unknown, isIntersecting: boolean) {
      for (const observer of observers) if (!observer.disconnected && observer.targets.includes(target)) observer.seen(isIntersecting);
    },
    get observers() { return observers; },
    get requested() { return requested; },
    get listeners() { return getEventListeners(doc, "visibilitychange").length; },
  };
}

function tab(doc: EventTarget & { readonly hidden?: boolean }, shown = true) {
  let currentDoc = doc, visible = shown, released = 0;
  const migrations: (() => void)[] = [];
  const el = {
    get ownerDocument() { return currentDoc; },
    isShown: () => visible,
    onWindowMigrated: (run: () => void) => {
      migrations.push(run);
      return () => {
        released += 1;
        const at = migrations.indexOf(run);
        if (at >= 0) migrations.splice(at, 1);
      };
    },
  };
  return {
    el,
    migrate(next: EventTarget & { readonly hidden?: boolean }) {
      currentDoc = next;
      for (const run of [...migrations]) run();
    },
    get released() { return released; },
  };
}

test("hidden tabs hold deferred drawing until visible while visible tabs draw at once, and closing cancels pending work", { tags: ["jobs.visible-work"] }, () => {
  const clock = fakeClock(), drawn: string[] = [];
  const around = (win: Win): Around => ({ win: signal(win), clock, report: error => { throw error; } });
  const report = (error: unknown) => { throw error; };

  const visible = tabWindow(false);
  whenTabVisible({ clock, report }, { ownerDocument: visible.doc, isShown: () => true }, () => { drawn.push("visible"); });
  assert.deepEqual([drawn, visible.observers.length], [["visible"], 0]);

  const hiddenA = tabWindow(true), hiddenB = tabWindow(true), hiddenC = tabWindow(true);
  const a = tab(hiddenA.doc), b = tab(hiddenB.doc), c = tab(hiddenC.doc);
  whenTabVisible({ clock, report }, a.el, () => {
    drawn.push("A");
    hiddenA.win.requestAnimationFrame(() => {});
  });
  const stopB = whenTabVisible({ clock, report }, b.el, () => { drawn.push("B"); });
  whenTabVisible({ clock, report }, c.el, () => {
    drawn.push("C");
    visible.win.requestAnimationFrame(() => {});
  });
  assert.deepEqual([drawn, hiddenA.observers.length, hiddenB.observers.length, hiddenC.observers.length], [["visible"], 1, 1, 1]);

  hiddenA.setHidden(false);
  hiddenA.seen(a.el, false);
  assert.deepEqual(drawn, ["visible"]);
  hiddenA.seen(a.el, true);
  assert.deepEqual([drawn, hiddenA.observers[0]!.disconnected], [["visible", "A"], true]);
  assert.equal(a.released, 1);

  stopB();
  hiddenB.setHidden(false);
  hiddenB.seen(b.el, true);
  assert.deepEqual([drawn, hiddenB.observers[0]!.disconnected], [["visible", "A"], true]);
  assert.equal(b.released, 1);

  c.migrate(visible.doc);
  assert.deepEqual([drawn, hiddenC.observers[0]!.disconnected, visible.observers.length], [["visible", "A"], true, 1]);
  visible.seen(c.el, true);
  visible.flush();
  assert.deepEqual(drawn, ["visible", "A", "C"]);
  assert.equal(c.released, 1);

  const hiddenFrame = tabWindow(true), visibleFrame = tabWindow(false);
  const hiddenLife = new Life(around(hiddenFrame.win)), visibleLife = new Life(around(visibleFrame.win));
  const hiddenDrawn: string[] = [], visibleDrawn: string[] = [];
  hiddenLife.frame(() => { hiddenDrawn.push("hidden"); });
  visibleLife.frame(() => { visibleDrawn.push("visible"); });
  assert.deepEqual([hiddenFrame.requested, hiddenFrame.listeners, visibleFrame.requested], [0, 1, 1]);
  hiddenLife.end();
  hiddenFrame.setHidden(false);
  visibleFrame.flush();
  assert.deepEqual([hiddenDrawn, hiddenFrame.requested, hiddenFrame.listeners, visibleDrawn], [[], 0, 0, ["visible"]]);
  visibleLife.end();
});
