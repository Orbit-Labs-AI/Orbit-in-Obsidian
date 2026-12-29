import assert from "node:assert/strict";
import test from "node:test";
import { ensureFile } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import {
  archiveNote, copied, copies, deleteNote, impact, lifecycleModule, outcomes, ownWays, restoreNote,
  type Copies, type OwnWay, type OwnWays,
} from "../../../src/contracts/lifecycle.ts";
import { pathRules, type PathRule } from "../../../src/contracts/reference.ts";
import { createTask, finishTask, restoreTask, tasks } from "../../../src/contracts/task.ts";
import { contract, give, implement, offer, undo, updateSettings, type Module, type Setup } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice, type VaultFiles } from "../document/harness.ts";
import { taskModules } from "../task/fixture.ts";

const lifecycle: Module = { of: lifecycleModule, load: () => import("../../../src/modules/lifecycle/index.ts") };

function makeMemoryCopies(vault: VaultFiles, options: { readonly maxBytes?: number } = {}): Copies {
  const store = new Map<string, { readonly path: string; readonly bytes: Uint8Array }>();
  let seq = 0;
  return {
    async keep(path: string) {
      const data = await vault.service.bytes(path);
      if (options.maxBytes !== undefined && data.byteLength > options.maxBytes) return null;
      const id = `copy-${++seq}`;
      store.set(id, { path, bytes: data });
      return id;
    },
    async restore(id: string) {
      const saved = store.get(id);
      if (!saved) return "missing";
      if (vault.service.get(saved.path)) return "taken";
      vault.create(saved.path, new TextDecoder().decode(saved.bytes));
      return "back";
    },
  };
}

class LifecycleDevice extends VaultDevice {
  readonly #extra: Partial<Setup>;
  readonly #makeCopies: boolean;
  readonly #ownWays?: OwnWays | undefined;
  constructor(
    world: World,
    mods: readonly Module[],
    options: { readonly setup?: Partial<Setup>; readonly withCopies?: boolean; readonly ownWays?: OwnWays } = {},
  ) {
    super(world, mods);
    this.#extra = options.setup ?? {};
    this.#makeCopies = options.withCopies ?? true;
    this.#ownWays = options.ownWays;
  }
  override setup(): Setup {
    const base = super.setup();
    const extraServices = [
      ...(this.#makeCopies ? [offer(copies, makeMemoryCopies(this.vault))] : []),
      ...(this.#ownWays ? [offer(ownWays, this.#ownWays)] : []),
      ...(this.#extra.services ?? []),
    ];
    return { ...base, ...this.#extra, services: [...(base.services ?? []), ...extraServices] };
  }
}

test("undo brings back deleted file from 30-day copy and records together, after restart and from a second device, never overwriting an occupant", { tags: ["lifecycle.restore", "lifecycle.delete"] }, async t => {
  const world = new World(901), hub = new Hub(world);
  const a = new LifecycleDevice(world, [...taskModules, lifecycle]);
  const b = new LifecycleDevice(world, [...taskModules, lifecycle], { withCopies: false });
  const path = "Plans/Launch.md";
  a.vault.seed(path, "hello world");
  const orbitA = await a.open();
  const orbitB = await b.open();
  t.after(() => Promise.all([a.close(), b.close()]));

  const { out: { file } } = await world.finish(orbitA.me.call(ensureFile, { path }));
  const { out: { tasks: [task] } } = await world.finish(orbitA.me.call(createTask, { title: "Ship", files: [file] }));
  const prev = (await world.finish(orbitA.me.call(impact, { action: "delete", path }))).out;
  const { out: { tickets: [ticket] }, act } = await world.finish(orbitA.me.call(deleteNote, { path, stamp: prev.stamp }, { expect: prev.expect }));
  await world.run();
  assert.equal(a.vault.has(path), false);
  assert.equal(orbitA.me.fate(tasks, task!), "deleted");
  assert.equal(orbitA.me.get(copied, ticket!)?.files[0]?.path, path);

  await world.finish(hub.meet(a, "sync"));
  await world.finish(hub.meet(b, "sync"));
  await world.finish(orbitB.me.call(undo, { act }, { press: orbitB.press() }));
  await world.finish(hub.meet(b, "sync"));
  await world.finish(hub.meet(a, "sync"));
  await world.run();

  assert.equal(a.vault.textOf(path), "hello world");
  assert.equal(orbitA.me.fate(tasks, task!), "here");
  assert.equal(orbitA.me.get(outcomes, ticket!)?.state, "returned");
});

test("manual restore brings back one note out of an archived folder with its task, and refuses when destination is occupied", { tags: ["lifecycle.restore", "lifecycle.archive"] }, async t => {
  const world = new World(902);
  const dev = new LifecycleDevice(world, [...taskModules, lifecycle]);
  dev.vault.seedFolder("Plans");
  dev.vault.seed("Plans/One.md", "one");
  dev.vault.seed("Plans/Two.md", "two");
  const orbit = await dev.open();
  t.after(() => dev.close());
  const { me } = orbit;

  const f1 = (await world.finish(me.call(ensureFile, { path: "Plans/One.md" }))).out.file;
  const t1 = (await world.finish(me.call(createTask, { title: "Task One", files: [f1] }))).out.tasks[0]!;
  const prev = (await world.finish(me.call(impact, { action: "archive", path: "Plans" }))).out;
  await world.finish(me.call(archiveNote, { path: "Plans", stamp: prev.stamp }, { expect: prev.expect }));
  await world.run();
  assert.equal(dev.vault.has("Plans/One.md"), false);
  assert.equal(dev.vault.textOf("Archive/Plans/One.md"), "one");
  assert.equal(me.get(tasks, t1)?.archived, true);

  const rPrev = (await world.finish(me.call(impact, { action: "restore", path: "Archive/Plans/One.md" }))).out;
  assert.equal(rPrev.roots[0]?.destination, "Plans/One.md");
  assert.ok(rPrev.records.some(r => r.id === t1));
  await world.finish(me.call(restoreNote, { path: "Archive/Plans/One.md", stamp: rPrev.stamp }, { expect: rPrev.expect }));
  await world.run();

  assert.equal(dev.vault.textOf("Plans/One.md"), "one");
  assert.equal(dev.vault.textOf("Archive/Plans/Two.md"), "two");
  assert.equal(me.get(tasks, t1)?.archived, false);

  dev.vault.seed("Plans/Two.md", "new occupant");
  await assert.rejects(world.finish(me.call(impact, { action: "restore", path: "Archive/Plans/Two.md" })), { code: "conflict" });
});

test("returning an archived file by hand restores unchanged linked tasks once and leaves changed tasks alone", { tags: ["lifecycle.restore", "lifecycle.health-check"] }, async t => {
  const world = new World(903);
  const dev = new LifecycleDevice(world, [...taskModules, lifecycle]);
  const path = "Plans/Manual.md";
  dev.vault.seed(path, "body");
  const orbit = await dev.open();
  t.after(() => dev.close());
  const { me } = orbit;

  const { out: { file } } = await world.finish(me.call(ensureFile, { path }));
  const keepTask = (await world.finish(me.call(createTask, { title: "Auto back", files: [file] }))).out.tasks[0]!;
  const changedTask = (await world.finish(me.call(createTask, { title: "Changed later", files: [file] }))).out.tasks[0]!;
  const prev = (await world.finish(me.call(impact, { action: "archive", path }))).out;
  await world.finish(me.call(archiveNote, { path, stamp: prev.stamp }, { expect: prev.expect }));
  await world.run();
  assert.equal(me.get(tasks, keepTask)?.archived, true);
  assert.equal(me.get(tasks, changedTask)?.archived, true);

  await world.finish(me.call(restoreTask, { tasks: [changedTask] }, { expect: [me.get(tasks, changedTask)!.$.revision], press: orbit.press() }));
  await world.finish(me.call(finishTask, { tasks: [changedTask] }, { expect: [me.get(tasks, changedTask)!.$.revision], press: orbit.press() }));
  assert.equal(me.get(tasks, changedTask)?.status, "done");

  dev.vault.rename("Archive/" + path, path);
  await world.run();
  assert.equal(me.get(tasks, keepTask)?.archived, false);
  assert.equal(me.get(tasks, changedTask)?.status, "done");
});

test("team archive refuses without lifecycle.path-rule and honors rule verdicts when provided", { tags: ["lifecycle.archive", "lifecycle.preview-impact"] }, async t => {
  const world = new World(904);
  const noRules = new LifecycleDevice(world, [lifecycle], { setup: { workspace: { kind: "team", name: "Team" } } });
  noRules.vault.seed("Plans/A.md", "a");
  const orbit1 = await noRules.open();
  t.after(() => noRules.close());
  await assert.rejects(world.finish(orbit1.me.call(impact, { action: "archive", path: "Plans/A.md" })), { code: "not-allowed" });

  let allow = false;
  const ruleContract = contract({
    id: "rule-test",
    name: { en: "Rule", zh: "规则" },
    gives: [give(pathRules, { id: "rule-test.check", feature: "lifecycle.preview-impact", data: {} })],
  });
  const ruleMod: Module = {
    of: ruleContract,
    load: async () => ({
      default: implement(ruleContract, () => ({
        gives: {
          "rule-test.check": ((_by, _action, path) =>
            allow || !path.startsWith("Locked/")
              ? { yes: true }
              : { yes: false, code: "not-allowed", says: { en: "Locked folder", zh: "锁定目录" } }) as PathRule,
        },
      })),
    }),
  };
  const guardMod: Module = { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") };
  const withRules = new LifecycleDevice(world, [guardMod, ruleMod, lifecycle], { setup: { workspace: { kind: "team", name: "Team" } } });
  withRules.vault.seed("Locked/Secret.md", "x");
  const orbit2 = await withRules.open();
  t.after(() => withRules.close());
  await world.finish(orbit2.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }));
  await assert.rejects(world.finish(orbit2.me.call(impact, { action: "archive", path: "Locked/Secret.md" })), { code: "not-allowed" });
  allow = true;
  const ok = (await world.finish(orbit2.me.call(impact, { action: "archive", path: "Locked/Secret.md" }))).out;
  assert.equal(ok.roots[0]?.path, "Locked/Secret.md");
});

test("ownWays passes plain unlinked delete back to Obsidian and claims delete when a task hangs on the note", { tags: ["lifecycle.delete", "lifecycle.preview-impact"] }, async t => {
  const world = new World(905);
  let handler: ((way: OwnWay, signal: AbortSignal) => Promise<"mine" | "go on">) | undefined;
  const mockOwnWays: OwnWays = {
    watch(cb) { handler = cb; return () => { handler = undefined; }; },
  };
  const dev = new LifecycleDevice(world, [...taskModules, lifecycle], { ownWays: mockOwnWays });
  dev.vault.seed("Plain.md", "just text");
  dev.vault.seed("Linked.md", "has task");
  const orbit = await dev.open();
  t.after(() => dev.close());
  const { me } = orbit;
  await world.finish(orbit.part("lifecycle").start());

  const { out: { file } } = await world.finish(me.call(ensureFile, { path: "Linked.md" }));
  await world.finish(me.call(createTask, { title: "Attached", files: [file] }));
  assert.ok(handler);

  const ac = new AbortController();
  assert.equal(await world.finish(handler!({ action: "delete", paths: ["Plain.md"], to: null, asks: true }, ac.signal)), "go on");
  assert.equal(await world.finish(handler!({ action: "delete", paths: ["Linked.md"], to: null, asks: true }, ac.signal)), "mine");
});
