import { deepStrictEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { Reload } from "../../../../src/modules/system/build/reload.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { Work } from "../../../../src/kernel/work.ts";

test("reload waits for an idle event, saves tabs first and never restarts during a new edit", {
  tags: ["system.deferred-reload"],
}, async () => {
  const world = new World();
  const trace: string[] = [];
  let busy = true, changed: (() => void) | undefined;
  const reload = new Reload({
    once: run => { world.later(1, run); },
    retry: (ms, run) => { world.later(ms, run); },
    idle: run => { changed = run; return () => { changed = undefined; }; },
    deadline: () => () => {},
    blocked: () => busy ? "work" : undefined,
    async save() { trace.push("tabs"); if (trace.length === 1) busy = true; },
    async verify() { trace.push("verify"); },
    restart() { trace.push("restart"); return true; },
  }, () => {});
  reload.request();
  await world.run();
  equal(trace.length, 0);
  busy = false;
  changed!();
  await world.run();
  deepStrictEqual(trace, ["tabs"]);
  busy = false;
  changed!();
  await world.run();
  deepStrictEqual(trace, ["tabs", "tabs", "verify", "restart"]);
  equal(changed, undefined);
});

test("a minute of activity stops the restart until the person asks again, and cancellation releases the idle listener", {
  tags: ["system.deferred-reload"],
}, async () => {
  for (const cancel of [true, false]) {
    const world = new World(), seen: string[] = [];
    let wake: (() => void) | undefined;
    const reload = new Reload({
      once: run => { world.later(1, run); },
      idle: fn => { wake = fn; return () => { wake = undefined; }; },
      deadline: fn => world.later(60_000, fn),
      retry: () => { throw Error("must not poll"); },
      blocked: () => "draft",
      async save() { throw Error("do not save while blocked"); },
      async verify() { throw Error("do not verify while blocked"); },
      restart() { throw Error("must not restart"); },
    }, (phase, why) => seen.push(phase + ":" + why));
    reload.request();
    await world.run(world.now + 59_999);
    equal(typeof wake, "function");
    equal(seen.at(-1), "waiting:draft");
    if (cancel) reload.stop();
    await world.run();
    equal(wake, undefined);
    equal(seen.at(-1), cancel ? "waiting:draft" : "paused:draft");
  }
});

test("the restart job sees other jobs and explicit holds, never itself; releasing one window does not release another", {
  tags: ["system.deferred-reload"],
}, async () => {
  const world = new World(), work = new Work(new Device(world, []).clock, (_, error) => { throw error; });
  const signal = new AbortController();
  let wakes = 0;
  const off = work.onActivity(() => { if (!work.activity("system:restart")) wakes++; });
  const done = work.hold("export:pdf"), other = work.hold("agent:answer", signal.signal);
  equal(work.activity("system:restart"), "export:pdf");
  done();
  equal(work.activity("system:restart"), "agent:answer");
  signal.abort();
  other();
  equal(wakes, 1);
  await world.finish(work.once("system:restart", "idle", async () => {
    equal(work.activity("system:restart"), undefined);
    const release = work.hold("editor:draft");
    equal(work.activity("system:restart"), "editor:draft");
    release();
  }));
  off();
  work.end();
});

test("there are at most three transient retries; a failed verification or a stop cannot retry into an activation", {
  tags: ["system.deferred-reload", "system.verified-build-delivery"],
}, async () => {
  for (const reason of ["busy", "changed", "cancel"]) {
    const world = new World();
    let attempts = 0, checks = 0, final = "";
    const reload = new Reload({
      once: run => { world.later(1, run); },
      retry: (ms, run) => { world.later(ms, run); },
      idle: () => () => {},
      deadline: () => () => {},
      blocked: () => undefined,
      async save() {},
      async verify() { checks++; if (reason === "changed") throw new Error("replaced"); },
      restart() { attempts++; return false; },
    }, outcome => { final = outcome; });
    reload.request();
    if (reason === "cancel") reload.stop();
    await world.run();
    equal(attempts, reason === "busy" ? 4 : 0);
    equal(checks, reason === "busy" ? 4 : reason === "changed" ? 1 : 0);
    if (reason !== "cancel") equal(final, "failed");
  }
});
