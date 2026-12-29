import { deepStrictEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { Reload } from "../../../../src/modules/system/build/reload.ts";
import { Device, World } from "../../../kit/world/world.ts";

test("reload waits for an idle event, saves tabs first and never restarts during a new edit", {
  tags: ["system.deferred-reload"],
}, async () => {
  const world = new World(), device = new Device(world, []), orbit = await device.open();
  const trace: string[] = [];
  let busy = true, changed: (() => void) | undefined;
  const reload = new Reload({
    once: run => { world.later(1, run); },
    retry: (ms, run) => { world.later(ms, run); },
    idle: run => { changed = run; return () => { changed = undefined; }; },
    blocked: () => busy,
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
  await world.finish(orbit.close());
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
      blocked: () => false,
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
