import assert from "node:assert/strict";
import test from "node:test";
import { ensureFile } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import {
  archiveDialog, archiveNote, copied, copies, deleteDialog, deleteNote, impact, lifecycleModule, moves, outcomes, ownWays, restoreDialog, restoreNote, retryMove,
  type Copies, type OwnWay, type OwnWays,
} from "../../../src/contracts/lifecycle.ts";
import { pathRules, type PathRule } from "../../../src/contracts/reference.ts";
import { createTask, finishTask, restoreTask, tasks } from "../../../src/contracts/task.ts";
import { contract, digest, give, implement, offer, Refusal, undo, updateSettings, ways as waysPoint, type Module, type Rec, type Setup } from "../../../src/kernel/index.ts";
import { canBringBack } from "../../../src/modules/lifecycle/back.ts";
import { linesOf, type AnyWay } from "../../../src/ui/shell/ways.ts";
import { modules } from "../../../src/modules/index.ts";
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
  readonly #copies: Copies | undefined;
  readonly #ownWays?: OwnWays | undefined;
  constructor(
    world: World,
    mods: readonly Module[],
    options: { readonly setup?: Partial<Setup>; readonly withCopies?: boolean; readonly ownWays?: OwnWays } = {},
  ) {
    super(world, mods);
    this.#extra = options.setup ?? {};
    this.#copies = options.withCopies === false ? undefined : makeMemoryCopies(this.vault);
    this.#ownWays = options.ownWays;
  }
  override setup(): Setup {
    const base = super.setup();
    const extraServices = [
      ...(this.#copies ? [offer(copies, this.#copies)] : []),
      ...(this.#ownWays ? [offer(ownWays, this.#ownWays)] : []),
      ...(this.#extra.services ?? []),
    ];
    return { ...base, ...this.#extra, services: [...(base.services ?? []), ...extraServices] };
  }
}

test("undo brings back deleted file from 30-day copy and records together, after restart and from a second device, never overwriting an occupant", { tags: ["lifecycle.restore", "lifecycle.delete"] }, async t => {
  const world = new World(901), hub = new Hub(world);
  const installed = [...taskModules, ...modules.filter(m => m.of.id === "lifecycle")];
  const a = new LifecycleDevice(world, installed, { setup: { person: "me" } });
  const b = new LifecycleDevice(world, installed, { setup: { person: "me" }, withCopies: false });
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

test("undo follows a folder member’s dated destination and never brings back the late occupant", { tags: ["lifecycle.archive", "lifecycle.restore"] }, async t => {
  const world = new World(909);
  const dev = new LifecycleDevice(world, [...taskModules, lifecycle]);
  t.after(() => dev.close());
  const { vault } = dev;
  const path = "Plans/One.md";
  const occupied = "Archive/" + path;
  vault.seedFolder("Plans");
  vault.seed(path, "approved");
  const orbit = await dev.open();
  const { me } = orbit;
  const move = vault.service.move;
  vault.service.move = async (from, to, options) => {
    if (to === occupied) vault.seed(to, "late occupant");
    return move(from, to, options);
  };
  const preview = (await world.finish(me.call(impact, { action: "archive", path: "Plans" }))).out;
  const { act } = await world.finish(me.call(archiveNote, { path: "Plans", stamp: preview.stamp }, { expect: preview.expect }));
  await world.run();
  assert.equal(vault.has(path), false);
  assert.equal(vault.textOf(occupied), "late occupant");
  dev.cut("killed");
  const after = await dev.open();
  await world.finish(after.part("lifecycle").start());
  await world.finish(after.me.call(undo, { act }, { press: after.press() }));
  await world.run();
  assert.equal(vault.textOf(path), "approved");
  assert.equal(vault.textOf(occupied), "late occupant");
});

test("undo refuses a replacement at the archived path and does not mark it returned", { tags: ["lifecycle.restore", "lifecycle.crash-safe"] }, async t => {
  const world = new World(910);
  const dev = new LifecycleDevice(world, [...taskModules, lifecycle]);
  t.after(() => dev.close());
  const path = "Plan.md";
  dev.vault.seed(path, "approved");
  const orbit = await dev.open();
  const { me } = orbit;
  const preview = (await world.finish(me.call(impact, { action: "archive", path }))).out;
  const { act, out: { tickets: [ticket] } } = await world.finish(me.call(archiveNote, { path, stamp: preview.stamp }, { expect: preview.expect }));
  await world.run();
  dev.vault.seed("Archive/" + path, "stranger");
  await world.finish(me.call(undo, { act }, { press: orbit.press() }));
  await world.run();
  assert.equal(dev.vault.has(path), false);
  assert.equal(dev.vault.textOf("Archive/" + path), "stranger");
  assert.equal(me.get(outcomes, ticket!)?.state, "not-returned");
  assert.deepEqual(me.get(outcomes, ticket!)?.back, []);
});

for (const action of ["restore", "undo"] as const) test(`archive ${action} uses fresh evidence after a timestamp change and isolates a refused sibling`, { tags: ["lifecycle.restore", "lifecycle.crash-safe"] }, async t => {
  const world = new World(916);
  const dev = new LifecycleDevice(world, [...taskModules, lifecycle]);
  t.after(() => dev.close());
  const { vault } = dev;
  const paths = ["Plans/One.md", "Plans/Two.md", "Plans/Three.md"];
  vault.seedFolder("Plans");
  for (const path of paths) vault.seed(path, path, 1000);
  const orbit = await dev.open();
  const { me } = orbit;
  const page = (await world.finish(me.call(impact, { action: "archive", path: "Plans" }))).out;
  const { act, out: { tickets: [ticket] } } = await world.finish(me.call(archiveNote, { path: "Plans", stamp: page.stamp }, { expect: page.expect }));
  const archived = paths.map(path => "Archive/" + path);
  vault.seed(archived[0]!, paths[0]!, 2000);
  const move = vault.service.move;
  vault.service.move = async (from, to, options) => {
    const file = vault.service.get(from)!;
    const expected = `${digest(await vault.service.read(from))}:${file.bytes}:${file.changed}`;
    if (options?.evidence !== expected || to === paths[1]) throw new Refusal("changed", "The file changed.");
    return move(from, to, options);
  };
  if (action === "restore") {
    const preview = (await world.finish(me.call(impact, { action: "restore", paths: archived }))).out;
    await world.finish(me.call(restoreNote, { paths: archived, stamp: preview.stamp }, { expect: preview.expect }));
  } else {
    await world.finish(me.call(undo, { act }, { press: orbit.press() }));
  }
  await world.run();
  assert.equal(vault.textOf(paths[0]!), paths[0]);
  assert.equal(vault.textOf(archived[1]!), paths[1]);
  assert.equal(vault.textOf(paths[2]!), paths[2]);
  const result = me.get(outcomes, ticket!)!;
  assert.equal(result.state, "not-returned");
  assert.deepEqual([...result.back].sort(), [paths[0], paths[2]]);
  if (action === "restore") {
    assert.deepEqual(result.returning, [paths[1]]);
    vault.service.move = move;
    await world.finish(me.call(retryMove, { ticket: ticket! }));
    await world.run();
    assert.equal(vault.textOf(paths[1]!), paths[1]);
    assert.equal(me.get(outcomes, ticket!)?.state, "returned");
    assert.deepEqual(me.get(outcomes, ticket!)?.returning, []);
  }
});

test("partial restore groups siblings, records only successful moves and retries the rest on reopen", { tags: ["lifecycle.restore", "lifecycle.crash-safe"] }, async t => {
  const world = new World(911);
  const dev = new LifecycleDevice(world, [...taskModules, lifecycle]);
  t.after(() => dev.close());
  const { vault } = dev;
  vault.seedFolder("Plans");
  for (const name of ["One", "Two", "Three"]) vault.seed("Plans/" + name + ".md", name);
  const { me } = await dev.open();
  const page = (await world.finish(me.call(impact, { action: "archive", path: "Plans" }))).out;
  const { out: { tickets: [ticket] } } = await world.finish(me.call(archiveNote, { path: "Plans", stamp: page.stamp }, { expect: page.expect }));
  await world.run();
  const paths = ["Archive/Plans/One.md", "Archive/Plans/Two.md"];
  const preview = (await world.finish(me.call(impact, { action: "restore", paths }))).out;
  const move = vault.service.move;
  vault.service.move = async (from, to, options) => to === "Plans/Two.md" ? false : move(from, to, options);
  const response = await world.finish(me.call(restoreNote, { paths, stamp: preview.stamp }, { expect: preview.expect }));
  await world.run();
  assert.equal(vault.textOf("Plans/One.md"), "One");
  assert.equal(vault.has("Plans/Two.md"), false);
  assert.deepEqual(response.out.tickets, [ticket]);
  assert.deepEqual(me.get(outcomes, ticket!)?.back, ["Plans/One.md"]);
  dev.cut("killed");
  vault.service.move = move;
  const after = await dev.open();
  await world.finish(after.part("lifecycle").start());
  await world.run();
  await world.finish(after.me.call(retryMove, { ticket: ticket! }));
  await world.run();
  assert.equal(vault.textOf("Plans/Two.md"), "Two");
  assert.equal(vault.textOf("Archive/Plans/Three.md"), "Three");
  assert.deepEqual([...after.me.get(outcomes, ticket!)!.back].sort(), ["Plans/One.md", "Plans/Two.md"]);
});

test("a delete receipt exists before trash and retries merge copies without saving a member twice", { tags: ["lifecycle.restore", "lifecycle.delete", "lifecycle.crash-safe"] }, async t => {
  const world = new World(912);
  const dev = new LifecycleDevice(world, [...taskModules, lifecycle]);
  t.after(() => dev.close());
  const { vault } = dev;
  vault.seedFolder("Plans");
  for (const name of ["One", "Two"]) vault.seed("Plans/" + name + ".md", name);
  const orbit = await dev.open();
  const { me } = orbit;
  const page = (await world.finish(me.call(impact, { action: "delete", path: "Plans" }))).out;
  const trash = vault.service.trash;
  const receipts: (string | null | undefined)[] = [];
  vault.service.trash = async path => {
    const ticket = [...me.all(moves)][0]!.ticket;
    receipts.push(me.get(copied, ticket)?.files.find(item => item.path === path)?.copy);
    if (receipts.length === 2) throw new Error("busy");
    return trash(path);
  };
  const { act, out: { tickets: [ticket] } } = await world.finish(me.call(deleteNote, { path: "Plans", stamp: page.stamp }, { expect: page.expect }));
  await world.run();
  assert.deepEqual(receipts, ["copy-1", "copy-2", "copy-2"]);
  assert.equal(me.get(copied, ticket!)?.files.length, 2);
  await world.finish(me.call(undo, { act }, { press: orbit.press() }));
  await world.run();
  assert.equal(vault.textOf("Plans/One.md"), "One");
  assert.equal(vault.textOf("Plans/Two.md"), "Two");
});

test("power loss immediately after trash still lets undo find the kept bytes", { tags: ["lifecycle.restore", "lifecycle.crash-safe"] }, async t => {
  const world = new World(914);
  const dev = new LifecycleDevice(world, [...taskModules, lifecycle]);
  t.after(() => dev.close());
  const path = "Plans/Approved.md";
  dev.vault.seed(path, "recover me");
  const { me } = await dev.open();
  const preview = (await world.finish(me.call(impact, { action: "delete", path }))).out;
  const trash = dev.vault.service.trash;
  dev.vault.service.trash = async path => {
    await trash(path);
    dev.cut("power");
    return new Promise<void>(() => {});
  };
  const { act, out: { tickets: [ticket] } } = await world.finish(me.call(deleteNote, { path, stamp: preview.stamp }, { expect: preview.expect }));
  assert.equal(dev.vault.has(path), false);
  dev.vault.service.trash = trash;
  const after = await dev.open();
  await world.finish(after.part("lifecycle").start());
  assert.equal(after.me.get(copied, ticket!)?.files[0]?.path, path);
  await world.finish(after.me.call(undo, { act }, { press: after.press() }));
  assert.equal(dev.vault.textOf(path), "recover me");
  assert.equal(after.me.get(outcomes, ticket!)?.state, "returned");
});

test("a power cut after the first sibling moves replays the other selected return without another approval", { tags: ["lifecycle.restore", "lifecycle.crash-safe"] }, async t => {
  const world = new World(915);
  const dev = new LifecycleDevice(world, [...taskModules, lifecycle]);
  t.after(() => dev.close());
  const { vault } = dev;
  vault.seedFolder("Plans");
  for (const name of ["One", "Two", "Three"]) vault.seed("Plans/" + name + ".md", name);
  const { me } = await dev.open();
  const page = (await world.finish(me.call(impact, { action: "archive", path: "Plans" }))).out;
  const { out: { tickets: [ticket] } } = await world.finish(me.call(archiveNote, { path: "Plans", stamp: page.stamp }, { expect: page.expect }));
  const paths = ["Archive/Plans/One.md", "Archive/Plans/Two.md"];
  const preview = (await world.finish(me.call(impact, { action: "restore", paths }))).out;
  const move = vault.service.move;
  vault.service.move = async (from, to, options) => {
    await move(from, to, options);
    dev.cut("power");
    return new Promise<boolean>(() => {});
  };
  await world.finish(me.call(restoreNote, { paths, stamp: preview.stamp }, { expect: preview.expect }));
  assert.equal(vault.textOf("Plans/One.md"), "One");
  assert.equal(vault.has("Plans/Two.md"), false);
  vault.service.move = move;
  const after = await dev.open();
  await world.finish(after.part("lifecycle").start());
  await world.run();
  assert.equal(vault.textOf("Plans/Two.md"), "Two");
  assert.equal(vault.textOf("Archive/Plans/Three.md"), "Three");
  assert.deepEqual([...after.me.get(outcomes, ticket!)!.back].sort(), ["Plans/One.md", "Plans/Two.md"]);
});

test("delete preview binds the actual trash setting and warns before a copy cannot fit", { tags: ["lifecycle.delete", "lifecycle.preview-impact"] }, async t => {
  const world = new World(913);
  let goes: "vault" | "system" | "gone" = "system";
  const dev = new LifecycleDevice(world, [...taskModules, lifecycle], { withCopies: false });
  t.after(() => dev.close());
  const path = "Plan.md";
  dev.vault.seed(path, "approved");
  dev.vault.service.trashDestination = () => goes;
  const { me } = await dev.open();
  const preview = (await world.finish(me.call(impact, { action: "delete", path }))).out;
  assert.equal(preview.goes, "system");
  assert.equal(preview.uncopied, 1);
  goes = "gone";
  await assert.rejects(world.finish(me.call(deleteNote, { path, stamp: preview.stamp }, { expect: preview.expect })), { code: "outdated" });
  assert.equal(dev.vault.textOf(path), "approved");
  assert.equal((await world.finish(me.call(impact, { action: "delete", path }))).out.goes, "gone");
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

test("Undo after a failed delete move of a renamed note does not bring a copy back to its old path", { tags: ["lifecycle.delete", "lifecycle.restore"] }, async t => {
  const world = new World(917);
  const dev = new LifecycleDevice(world, [...taskModules, lifecycle]);
  t.after(() => dev.close());
  const { vault } = dev;
  const path = "Scratch/Disposable.md", renamed = "Scratch/Renamed.md";
  const body = "Exact bytes of a disposable synthetic note.\nSecond line.\n";
  vault.seed(path, body, 1000);
  const orbit = await dev.open();
  const { me } = orbit;
  const preview = (await world.finish(me.call(impact, { action: "delete", path }))).out;
  vault.service.trash = async () => { vault.rename(path, renamed); throw new Error("locked"); };
  const { act } = await world.finish(me.call(deleteNote, { path, stamp: preview.stamp }, { expect: preview.expect }));
  await world.run();
  assert.equal(vault.textOf(renamed), body);
  assert.equal(vault.has(path), false);
  await world.finish(me.call(undo, { act }, { press: orbit.press() }));
  await world.run();
  assert.equal(vault.textOf(renamed), body);
  assert.equal(vault.has(path), false, "Undo must not create a new note at the old path of a renamed note");
});

test("canBringBack: the archive and the place a move went to, and the old place only while the move isn't finished", { tags: ["lifecycle.restore"] }, () => {
  const moveRec = (fields: Record<string, unknown>) => ({ ticket: "t1", folder: false, along: [], taken: [], path: "Notes/a.md", destination: "Archive/Notes/a.md", ...fields }) as unknown as Rec<typeof moves>;
  const outcomeRec = (fields: Record<string, unknown>) => ({ state: "applied", destination: "Archive/Notes/a.md", left: [], back: [], ...fields }) as unknown as Rec<typeof outcomes>;
  const decide = (path: string, archive: string, row?: Rec<typeof moves>, outcome?: Rec<typeof outcomes>) =>
    canBringBack(path, archive, row ? [row] : [], () => outcome);
  assert.equal(decide("Notes/a.md", "Archive"), false);
  assert.equal(decide("Archive/Notes/a.md", "Archive"), true);
  assert.equal(decide("archive/notes/A.md", "Archive"), true);
  assert.equal(decide("Archive-2/Notes/a.md", "Archive"), false);
  const open = moveRec({}), applied = outcomeRec({});
  assert.equal(decide("Notes/a.md", "Archive", open, applied), false, "a new note at the old place of an archived one can still be archived");
  assert.equal(decide("Archive/Notes/a.md", "Archive", open, applied), true);
  for (const state of ["pending", "retrying"] as const) {
    assert.equal(decide("Notes/a.md", "Archive", open, outcomeRec({ state })), true, state + " move still holds its old place");
  }
  assert.equal(decide("Notes/a.md", "Archive", open, undefined), true, "a move without an outcome yet still holds its old place");
  assert.equal(decide("Notes/a.md", "Archive", open, outcomeRec({ state: "returned", back: ["Notes/a.md"] })), false);
  assert.equal(decide("Notes/a.md", "Archive", open, outcomeRec({ back: ["Notes/a.md"] })), false);
  const deleted = moveRec({ action: "delete", destination: "" });
  assert.equal(decide("Notes/a.md", "Archive", deleted, outcomeRec({ destination: "" })), false, "a new note at the old place of a deleted one can still be archived");
  assert.equal(decide("Notes/a.md", "Archive", deleted, outcomeRec({ destination: "", state: "pending" })), true);
  const folder = moveRec({ folder: true, path: "Notes/dir", destination: "Archive/Notes/dir", along: [{ path: "Notes/dir/a.md", to: "Archive/Notes/dir/a.md" }, { path: "Notes/dir/b.md", to: "Archive/Notes/dir/b.md" }] });
  const partial = outcomeRec({ destination: "Archive/Notes/dir", back: ["Notes/dir/a.md"] });
  assert.equal(decide("Notes/dir", "Archive", folder, partial), false, "a new folder at the old place of an archived folder can still be archived");
  assert.equal(decide("Archive/Notes/dir", "Archive", folder, partial), true);
  assert.equal(decide("Notes/dir/a.md", "Archive", folder, partial), false);
  assert.equal(decide("Notes/dir/b.md", "Archive", folder, partial), false, "a new note at an old member path of a finished folder move can still be archived");
  assert.equal(decide("Archive/Notes/dir/b.md", "Archive", folder, partial), true);
  const pendingFolder = outcomeRec({ destination: "Archive/Notes/dir", state: "pending" });
  assert.equal(decide("Notes/dir", "Archive", folder, pendingFolder), true);
  assert.equal(decide("Notes/dir/b.md", "Archive", folder, pendingFolder), true);
  const bothBack = outcomeRec({ destination: "Archive/Notes/dir", back: ["Notes/dir/a.md", "Notes/dir/b.md"] });
  assert.equal(decide("Notes/dir", "Archive", folder, bothBack), false);
  assert.equal(decide("Archive/Notes/dir", "Archive", folder, bothBack), true);
});

test("the file menu offers archive or restore by what there is to bring back: new notes at old paths and a pending move", { tags: ["lifecycle.archive", "lifecycle.restore"] }, async t => {
  const world = new World(778), installed = [...taskModules, ...modules.filter(m => m.of.id === "lifecycle")];
  const device = new LifecycleDevice(world, installed, { setup: { person: "me" } });
  const pathA = "Notes/a.md", archiveA = "Archive/" + pathA, pathD = "Notes/draft.md", pathP = "Notes/pending.md";
  device.vault.seed(pathA, "# Old\n");
  device.vault.seed(pathD, "# Draft\n");
  device.vault.seed(pathP, "# Pending\n");
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.me.call(ensureFile, { path: pathA }));
  await world.finish(orbit.me.call(ensureFile, { path: pathD }));
  await world.finish(orbit.me.call(ensureFile, { path: pathP }));
  let entries: readonly AnyWay[] = [];
  const stop = orbit.me.items(waysPoint, items => { entries = items.filter(one => one.id === "lifecycle.archive-menu" || one.id === "lifecycle.restore-file"); });
  stop();
  const offers = { orbit, dialogs: [archiveDialog, deleteDialog, restoreDialog].map(what => ({ module: "lifecycle", what })), open: async () => {} };
  const shown = (target: string) => linesOf(offers, entries, "file", { path: target }, async () => {}).map(line => line.id);

  const pa = (await world.finish(orbit.me.call(impact, { action: "archive", path: pathA }))).out;
  const { out: { tickets: [ticketA] } } = await world.finish(orbit.me.call(archiveNote, { path: pathA, stamp: pa.stamp }, { expect: pa.expect }));
  await world.run();
  assert.equal(orbit.me.get(outcomes, ticketA!)?.state, "applied");
  device.vault.create(pathA, "# New note at old path\n");
  await world.run();
  assert.deepEqual(shown(pathA), ["lifecycle.archive-menu"]);
  assert.deepEqual(shown(archiveA), ["lifecycle.restore-file"]);

  const pd = (await world.finish(orbit.me.call(impact, { action: "delete", path: pathD }))).out;
  const { out: { tickets: [ticketD] } } = await world.finish(orbit.me.call(deleteNote, { path: pathD, stamp: pd.stamp }, { expect: pd.expect }));
  await world.run();
  assert.equal(orbit.me.get(outcomes, ticketD!)?.state, "applied");
  assert.equal(device.vault.has(pathD), false);
  device.vault.create(pathD, "# New draft at old path\n");
  await world.run();
  assert.deepEqual(shown(pathD), ["lifecycle.archive-menu"]);

  const pp = (await world.finish(orbit.me.call(impact, { action: "archive", path: pathP }))).out;
  let movedOnce = false;
  const hold = Promise.withResolvers<void>(), move = device.vault.service.move;
  device.vault.service.move = async (from, to, options) => { await hold.promise; movedOnce = true; return move(from, to, options); };
  const pending = orbit.me.call(archiveNote, { path: pathP, stamp: pp.stamp }, { expect: pp.expect });
  await world.run(world.now + 1000);
  const { out: { tickets: [ticketP] } } = await pending;
  assert.equal(movedOnce, false);
  assert.equal(device.vault.has(pathP), true, "the move waits before touching the file");
  assert.equal(orbit.me.get(outcomes, ticketP!), undefined, "the move has no outcome yet");
  assert.deepEqual(shown(pathP), ["lifecycle.restore-file"], "the old place of a move that has not finished is still restored");
  hold.resolve();
  await new Promise(resolve => setImmediate(resolve));
  await world.run(world.now + 1000);
  assert.equal(movedOnce, true);
  assert.equal(orbit.me.get(outcomes, ticketP!)?.state, "applied");
  assert.equal(device.vault.has(pathP), false);
});
