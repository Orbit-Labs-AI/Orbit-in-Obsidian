import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarModule } from "../../../src/contracts/calendar.ts";
import { createTask } from "../../../src/contracts/task.ts";
import { offer, Refusal, type Day, type Module, type Orbit, type Setup } from "../../../src/kernel/index.ts";
import { localDay } from "../../../src/shared/day.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";

const calendar: Module = { of: calendarModule, load: () => import("../../../src/modules/calendar/index.ts") };

class Surface {
  readonly shown: string[] = [];
  attached = false;
  orbit: Orbit | undefined;
  #session = new AbortController();
  #run: ((session: AbortSignal) => void) | undefined;
  whenAttached(run: (session: AbortSignal) => void) {
    this.#run = run;
    return () => { if (this.#run === run) this.#run = undefined; };
  }
  attach() { this.attached = true; this.#run?.(this.#session.signal); }
  detach() { this.attached = false; this.#session.abort(); this.#session = new AbortController(); }
  stay(signal: AbortSignal) {
    if (!this.attached || !this.orbit) throw new Refusal("off", { zh: "Orbit 还在启动，请稍后再试。", en: "Orbit is still starting. Try again in a moment." });
    return this.orbit.stay(this.orbit.me, signal);
  }
  get here() { this.shown.push("toast"); return { host: { life: { ended: true } } } as unknown as Screens["here"]; }
  pressed() { return undefined; }
}

class ShellDevice extends Device {
  readonly surface = new Surface();
  override setup(): Setup {
    const base = super.setup();
    return { ...base, environment: { device: "computer" }, services: [...base.services ?? [], offer(screens, this.surface as unknown as Screens)] };
  }
}

const problems = (orbit: Orbit) => orbit.problems.map(problem => problem.error instanceof Refusal ? problem.error.code : String(problem.error));

test("unread reminders before the window is attached raise no startup refusal and show once attached", { tags: ["calendar.reminders"] }, async () => {
  const world = new World(41), device = new ShellDevice(world, [...taskModules, calendar]);
  const orbit = await device.open();
  device.surface.orbit = orbit;
  await world.finish(orbit.me.call(createTask, { title: "Read the proofs", due: localDay(world.now) as Day }));
  await world.run();
  assert.deepEqual(problems(orbit), []);
  assert.deepEqual(device.surface.shown, []);
  device.surface.attach();
  await world.run();
  assert.deepEqual(problems(orbit), []);
  assert.deepEqual(device.surface.shown, ["toast"]);
  device.surface.detach();
  await world.run();
  assert.deepEqual(problems(orbit), []);
  await device.close();
});
