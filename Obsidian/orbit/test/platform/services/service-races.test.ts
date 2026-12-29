import assert from "node:assert/strict";
import { test } from "node:test";
import type { App } from "obsidian";
import { contract, implement, Orbit, Refusal, type Module, files, filesChanged, leaving, type Files, type FileChange } from "../../../src/kernel/index.ts";
import { probeBorrowed } from "../../../src/platform/borrowed.ts";
import { printing } from "../../../src/contracts/services.ts";
import { createObsidianSurroundings } from "../../../src/platform/services/surroundings.ts";
import { createFakeProcesses, createFakeWorkers, createTestServices, MemoryFiles } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";

function batch() {
  const clock = new Device(new World(21), []).clock;
  const changes: FileChange[] = [];
  const mem = new MemoryFiles({
    clock,
    signal: new AbortController().signal,
    emit: (_, change) => changes.push(change),
  });
  return { mem, changes };
}

test("an arriving revision in the same batch as a local edit cannot wake an agent", async () => {
  const { mem, changes } = batch();
  mem.seed("a.md", "draft");
  mem.put("a.md", "typed", { is: "typed" });
  mem.put("a.md", "@agent from another device", { is: "carrier" });
  mem.flush();
  assert.equal(await mem.service.read("a.md"), "@agent from another device");
  assert.equal(changes.length, 1);
  assert.ok(changes[0]!.files.some(item => item.path === "a.md" && item.origin.is === "carrier"));
});

test("moving an old version aside and removing it does not delete the replacement", async () => {
  const { mem, changes } = batch();
  mem.seed("a.txt", "old");
  assert.ok(mem.rename("a.txt", "backup.txt"));
  mem.put("a.txt", "new");
  mem.remove("backup.txt");
  mem.flush();
  assert.equal(await mem.service.read("a.txt"), "new");
  const states = changes.flatMap(batch => batch.files).filter(item => item.path === "a.txt");
  assert.ok(states.at(-1)?.is === "changed" || states.at(-1)?.is === "created", JSON.stringify(changes));
});

test("unrelated folders with different content but identical child names and byte lengths are not moves", async () => {
  const { mem, changes } = batch();
  mem.seed("old/index.md", "red");
  mem.remove("old");
  mem.put("new/index.md", "sky");
  mem.flush();
  assert.equal(await mem.service.read("new/index.md"), "sky");
  assert.deepEqual(changes.flatMap(batch => batch.moved), []);
  assert.ok(changes.some(batch => batch.files.some(item => item.path === "new/index.md")));
});

test("a listener already watching before host attachment gets the startup change exactly once", async () => {
  const world = new World(22);
  const mac = new Device(world, []);
  const kit = createTestServices({ clock: mac.clock });
  const orbit = await world.finish(Orbit.open(mac.host(), kit.modules, kit.setup({ person: "me", workspace: { kind: "solo", name: "" } })));
  try {
    const paths: string[] = [];
    orbit.me.on(filesChanged, event => paths.push(...event.files.map(file => file.path)));
    kit.files.put("during.txt", "early");
    kit.files.flush();
    await world.finish(kit.attach(orbit));
    kit.files.put("after.txt", "late");
    kit.files.flush();
    await world.run();
    assert.deepEqual(paths, ["during.txt", "after.txt"]);
  } finally {
    await world.finish(orbit.close());
    await kit.dispose();
  }
});

test("a module can write as the device person or as the current caller without leaking either binding", async () => {
  const world = new World(26);
  const mac = new Device(world, []);
  const kit = createTestServices({ clock: mac.clock });
  const of = contract({ id: "writer" });
  const changes: FileChange[] = [];
  const actor = { person: "me", agent: { id: "helper" } };
  const life = new AbortController();
  let person!: Files;
  let agent!: Files;
  const probe: Module = {
    of,
    async load() {
      return { default: implement(of, context => {
        person = context.use(files);
        agent = context.use(files, orbit.as(actor, "agent", life.signal));
        context.hear(filesChanged, change => { changes.push(change); });
        return {};
      }) };
    },
  };
  const orbit = await world.finish(Orbit.open(mac.host(), [...kit.modules, probe], kit.setup({ person: "me", workspace: { kind: "solo", name: "" } })));
  try {
    await world.finish(kit.attach(orbit));
    await world.finish(orbit.part("writer").start());
    assert.equal(await person.write("human.txt", null, "one"), true);
    assert.equal(await agent.write("agent.txt", null, "two"), true);
    const queued = agent.write("late.txt", null, "cancelled");
    life.abort();
    await assert.rejects(queued, { code: "stopped" });
    assert.equal(person.get("late.txt"), undefined);
    assert.equal(await person.write("more.txt", null, "three"), true);
    kit.files.flush();
    await world.run();
    assert.deepEqual(changes.flatMap(batch => batch.files.map(file => file.origin)), [
      { is: "orbit", module: "writer", by: { person: "me" } },
      { is: "orbit", module: "writer", by: actor },
      { is: "orbit", module: "writer", by: { person: "me" } },
    ]);
  } finally {
    await world.finish(orbit.close());
    await kit.dispose();
  }
});

test("a missing service delivers its actual bilingual explanation to the module", async () => {
  const world = new World(23);
  const mac = new Device(world, []);
  const kit = createTestServices({ clock: mac.clock, omit: ["printing"] });
  const of = contract({ id: "absent" });
  let words;
  const probe: Module = {
    of,
    async load() {
      return { default: implement(of, context => {
        try {
          context.use(printing);
        } catch (error) {
          if (!(error instanceof Refusal) || error.code !== "off") throw error;
          words = error.says;
        }
        return {};
      }) };
    },
  };
  const orbit = await world.finish(Orbit.open(mac.host(), [...kit.modules, probe], kit.setup({ person: "me", workspace: { kind: "solo", name: "" } })));
  try {
    await world.finish(orbit.part("absent").start());
    assert.deepEqual(words, printing.missing);
  } finally {
    await world.finish(orbit.close());
    await kit.dispose();
  }
});

test("when the borrowed font preference stops working the rest of the host still loads", () => {
  const lifetime = new AbortController();
  let reads = 0;
  const app = {
    vault: { getConfig() { reads++; throw Error("obsolete preference"); } },
    workspace: { on: () => ({}), offref: () => {} },
  } as unknown as App;
  try {
    const borrowed = probeBorrowed(app, { desktop: false });
    const controller = createObsidianSurroundings({
      app, borrowed, form: "phone", signal: lifetime.signal, apiVersion: "1.18.1",
      platform: { isAndroidApp: true, isIosApp: false, isMacOS: false, isWin: false, isLinux: true },
      clock: new Device(new World(24), []).clock, emit: () => {}, getLanguage: () => "en",
    });
    assert.equal(controller.service.form, "phone");
    assert.equal(controller.service.language, "en");
    assert.equal(controller.service.system, "android");
    assert.equal(controller.service.app, "1.18");
    assert.ok(controller.service.fontSize > 0);
    controller.refresh();
    assert.equal(reads, 1);
    assert.ok(borrowed.missing.includes("vaultConfig"));
    assert.equal(borrowed.has("vaultConfig"), false);
  } finally {
    lifetime.abort();
  }
});

test("test programs share the same open limit as real programs", { tags: ["jobs.git-budget"] }, async () => {
  const life = new AbortController();
  const fake = createFakeProcesses({ maxConcurrent: 1, signal: life.signal });
  const handles = [0, 1].map(() => fake.service.open({ program: "echo", args: [] }, life.signal));
  try {
    await Promise.resolve();
    assert.equal(fake.stats.peak, 1);
  } finally {
    life.abort();
    await Promise.allSettled(handles.map(handle => handle.ended));
    await fake.dispose();
  }
});

test("a worker failure does not interpolate private payload data into module-facing errors", async () => {
  const life = new AbortController();
  const workers = createFakeWorkers({ signal: life.signal });
  workers.register("parse", api => api.onMessage(value => api.fail("unexpected input: " + String(value))));
  try {
    const channel = workers.service.start("parse", life.signal);
    const marker = "private-fixture";
    channel.post(marker);
    let exposed: boolean | undefined;
    try {
      await channel.messages[Symbol.asyncIterator]().next();
    } catch (error) {
      if (!(error instanceof Refusal) || error.code !== "failed") throw error;
      exposed = JSON.stringify([error.message, error.says, error.detail]).includes(marker);
    }
    assert.equal(exposed, false);
    assert.equal(workers.activeCount, 0);
  } finally {
    life.abort();
  }
});

test("the replacement worker transfers the buffer rather than sharing the original object", async () => {
  const life = new AbortController();
  const workers = createFakeWorkers({ signal: life.signal });
  workers.register("length", api => api.onMessage(value => api.post((value as ArrayBuffer).byteLength)));
  try {
    const channel = workers.service.start("length", life.signal);
    const buffer = new ArrayBuffer(8);
    channel.post(buffer, [buffer]);
    const result = await channel.messages[Symbol.asyncIterator]().next();
    assert.equal(result.value, 8);
    assert.equal(buffer.byteLength, 0);
  } finally {
    life.abort();
  }
});

test("the file service cannot replace a page directly instead of going through docmodel", async () => {
  const { mem } = batch();
  mem.seed("note.md", "draft");
  try {
    await mem.service.write("note.md", "draft", "replacement");
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
  }
  assert.equal(await mem.service.read("note.md"), "draft");
});

test("module listeners get the three-second window even with a slow peer", { tags: ["runtime.quit-flush"] }, async () => {
  const world = new World(25);
  const mac = new Device(world, []);
  const kit = createTestServices({ clock: mac.clock });
  const of = contract({ id: "save" });
  let saved = false;
  let slowStarted = false;
  const probe: Module = {
    of,
    async load() {
      return { default: implement(of, ctx => {
        ctx.hear(leaving, async () => {
          slowStarted = true;
          await mac.clock.wait(4000, ctx.signal);
        });
        ctx.hear(leaving, async () => {
          await mac.clock.wait(100, ctx.signal);
          saved = true;
        });
        return {};
      }) };
    },
  };
  const orbit = await world.finish(Orbit.open(mac.host(), [...kit.modules, probe], kit.setup({ person: "me", workspace: { kind: "solo", name: "" } })));
  try {
    await world.finish(kit.attach(orbit));
    await world.finish(orbit.part("save").start());
    const start = mac.clock.now();
    const result = await world.finish(kit.leaving.trigger().then(({ timedOut }) => ({
      saved, slowStarted, timedOut, waited: mac.clock.now() - start,
    })));
    assert.deepEqual(result, { saved: true, slowStarted: true, timedOut: true, waited: 3000 });
  } finally {
    await world.finish(orbit.close());
    await kit.dispose();
  }
});
