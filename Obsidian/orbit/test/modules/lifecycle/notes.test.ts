import assert from "node:assert/strict";
import test from "node:test";
import { ensureFile } from "../../../src/contracts/document.ts";
import { archiveNote, deleteNote, impact, lifecycleModule, moves } from "../../../src/contracts/lifecycle.ts";
import { createTask, tasks } from "../../../src/contracts/task.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";
import { only, taskModules } from "../task/fixture.ts";

const path = "Plans/Launch.md", to = "Archive/" + path;
const lifecycle = { of: lifecycleModule, load: () => import("../../../src/modules/lifecycle/index.ts") };

async function start() {
  const world = new World(29);
  const device = new VaultDevice(world, [...taskModules, lifecycle]);
  const { vault } = device;
  vault.seed(path, "![[map.png]]");
  vault.seed("map.png", "image");
  const { me } = await device.open();
  const { out: { file } } = await world.finish(me.call(ensureFile, { path }));
  const add = async (title: string) => (await world.finish(me.call(createTask, { title, files: [file] }))).out.tasks[0]!;
  const task = await add("Pack");
  const preview = async (action: "archive" | "delete") => (await world.finish(me.call(impact, { path, action }))).out;
  return { world, device, vault, me, task, add, preview };
}

test("only the tasks shown go with their note; keeping one leaves it alone and absent providers are named", { tags: ["lifecycle.preview-impact", "lifecycle.reference-registry", "lifecycle.archive", "task.follows-page"] }, async () => {
  const { world, device, vault, me, task, add, preview } = await start();
  const other = await add("Leave this one");
  const { records, unknown, stamp, expect, destination } = await preview("archive");
  assert.equal(destination, to);
  assert.deepEqual(records.map(row => row.id).sort(), [task, other].sort());
  assert.ok(unknown.includes("decision") && unknown.includes("comment"));
  assert.equal([...me.all(moves)].length, 0);
  const archive = () => world.finish(me.call(archiveNote, { path, stamp, keep: [other] }, { expect, key: "send-once" }));
  const first = await archive();
  await world.run();
  assert.equal((await archive()).act, first.act);
  assert.equal([...me.all(moves)].length, 1);
  assert.equal(me.get(tasks, task)?.archived, true);
  assert.equal(me.get(tasks, task)?.$.last.act, first.act);
  assert.equal(me.get(tasks, other)?.archived, false);
  assert.ok(vault.service.get(to) && !vault.service.get(path));
  await device.close();
});

test("a checklist goes with its note but a task used by two notes stays", { tags: ["task.follows-page", "lifecycle.reference-registry"] }, async () => {
  const { world, device, vault, me, preview } = await start();
  vault.seed("Other.md", "# Also here");
  const { out: { file } } = await world.finish(me.call(ensureFile, { path }));
  const other = await world.finish(me.call(ensureFile, { path: "Other.md" }));
  const line = await world.finish(me.call(createTask, { title: "Print", home: { file, as: "line", at: "1", words: "Print" } }));
  const shared = await world.finish(me.call(createTask, { title: "Shared", files: [file, other.out.file] }));
  const { stamp, expect, records } = await preview("delete");
  assert.equal(records.find(entry => entry.id === shared.out.tasks[0])?.keep, true);
  await world.finish(me.call(deleteNote, { path, stamp }, { expect }));
  await world.run();
  assert.equal(me.fate(tasks, line.out.tasks[0]!), "deleted");
  assert.equal(me.fate(tasks, shared.out.tasks[0]!), "here");
  await device.close();
});

test("a replacement with the same size and time or a task not shown in the dialog stops deletion", { tags: ["lifecycle.delete"] }, async () => {
  const { world, device, vault, me, task, add, preview } = await start();
  const { stamp, expect } = await preview("delete");
  const remove = () => world.finish(me.call(deleteNote, { path, stamp }, { expect }));
  const time = vault.service.get(path)!.changed;
  vault.seed(path, "![[dog.png]]", time);
  await assert.rejects(remove(), only("changed"));
  vault.seed(path, "![[map.png]]", time);
  await add("New");
  await assert.rejects(remove(), only("changed"));
  assert.ok(vault.service.get(path) && me.get(tasks, task));
  await device.close();
});

test("an agent needs the person's agreement and deleting uses Obsidian's trash once", { tags: ["lifecycle.delete", "lifecycle.crash-safe"] }, async () => {
  const { world, device, vault, task, me, preview } = await start();
  const { stamp, expect } = await preview("delete");
  const agent = device.orbit.as({ person: me.by.person, agent: { id: "alphaino" } }, "agent");
  const input = { path, stamp }, options = { expect, key: "delete-once" };
  const { plan } = await world.finish(agent.call(deleteNote, input, { ...options, dry: true }));
  await assert.rejects(world.finish(agent.call(deleteNote, input, options)), only("ask-first"));
  assert.ok(vault.service.get(path) && me.get(tasks, task));
  const trash = vault.service.trash;
  let calls = 0;
  vault.service.trash = async name => { calls++; await trash(name); };
  await world.finish(agent.call(deleteNote, input, { ...options, plan: plan!.seal, press: device.orbit.press(plan!.seal) }));
  await world.run();
  assert.equal(calls, 1);
  assert.equal(me.fate(tasks, task), "deleted");
  assert.ok(!vault.service.get(path));
  await device.close();
});

test("an archive collision after consent rolls the task back instead of overwriting either file", { tags: ["lifecycle.crash-safe", "lifecycle.archive"] }, async () => {
  const { world, device, vault, task, me, preview } = await start();
  const { stamp, expect } = await preview("archive");
  vault.service.move = async () => { vault.seed(to, "rival"); return false; };
  const { out: { ticket } } = await world.finish(me.call(archiveNote, { path, stamp }, { expect }));
  await world.run();
  assert.equal(await vault.service.read(to), "rival");
  assert.ok(vault.service.get(path));
  assert.equal(me.get(moves, ticket)?.state, "cancelled");
  assert.equal(me.get(tasks, task)?.archived, false);
  await device.close();
});

test("after consent a replaced note stays, with its task, even on restart", { tags: ["lifecycle.crash-safe", "lifecycle.delete"] }, async () => {
  const { world, device, vault, task, me, preview } = await start();
  const { stamp, expect } = await preview("delete");
  const read = vault.service.read;
  let reads = 0;
  vault.service.read = async name => {
    if (++reads === 2) vault.seed(path, "![[dog.png]]", vault.service.get(path)!.changed);
    return read(name);
  };
  const { out: { ticket } } = await world.finish(me.call(deleteNote, { path, stamp }, { expect }));
  await world.run();
  assert.equal(await read(path), "![[dog.png]]");
  assert.equal(me.get(moves, ticket)?.state, "cancelled");
  assert.equal(me.fate(tasks, task), "here");
  device.cut("killed");
  const after = await device.open();
  await world.finish(after.part("task").start());
  await world.run();
  assert.equal(await read(path), "![[dog.png]]");
  assert.equal(after.me.fate(tasks, task), "here");
  await device.close();
});

for (const action of ["archive", "delete"] as const) for (const cut of ["killed", "power"] as const)
  test(`after ${cut} at every disk boundary, ${action} takes both note and task or neither`, { tags: ["lifecycle.crash-safe"] }, async t => {
    for (let at = 0; at < 70; at++) {
      const { world, device, vault, task, me, preview } = await start();
      const { stamp, expect } = await preview(action);
      await world.run();
      device.fuse.left = at;
      let saved = false;
      void me.call(action === "archive" ? archiveNote : deleteNote, { path, stamp }, { expect, key: "first" }).then(() => { saved = true; });
      await world.run();
      const done = saved && !device.fuse.dead;
      device.cut(cut);
      const after = await device.open();
      await world.finish(after.part("task").start());
      await world.run();
      const gone = !vault.service.get(path);
      assert.equal(action === "archive" ? after.me.get(tasks, task)?.archived : after.me.fate(tasks, task) === "deleted", gone, `cut ${at}`);
      if (saved) assert.ok(gone, `cut ${at}`);
      if (action === "archive") assert.equal(!!vault.service.get(to), gone);
      await device.close();
      if (done) { t.diagnostic(`checked ${at + 1} boundaries`); return; }
    }
    assert.fail("the action never finished");
  });
