import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { archiveNote, deleteNote, impact, lifecycleModule, listFinds, moves, outcomes, retryMove } from "../../../src/contracts/lifecycle.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { createTask, tasks } from "../../../src/contracts/task.ts";
import { undo } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";
import { taskModules } from "../task/fixture.ts";

const lifecycle = { of: lifecycleModule, load: () => import("../../../src/modules/lifecycle/index.ts") };
const note = "Plans/Launch.md";
const folder = "Plans";

async function open(t: TestContext, world = new World(821)) {
  const device = new VaultDevice(world, [...taskModules, lifecycle]);
  const { vault } = device;
  vault.seedFolder(folder);
  vault.seed(note, "original");
  const orbit = await device.open();
  t.after(() => device.close());
  const { me } = orbit;
  await world.finish(me.call(ensureFile, { path: note }));
  return { world, device, vault, orbit, me };
}

test("one approval covers selected folders, their nested notes only once, and standalone binary files; late files stay", { tags: ["lifecycle.archive", "lifecycle.preview-impact", "lifecycle.crash-safe"] }, async t => {
  const { world, vault, me } = await open(t);
  vault.seed("Plans/Deck.pdf", "slides");
  vault.seed("Sketch.canvas", "{}");
  vault.seedFolder("Archive");
  vault.seedFolder("Archive/plans");
  vault.seed("Archive/plans/launch.md", "existing");
  const paths = [note, folder, "Sketch.canvas"];
  const page = (await world.finish(me.call(impact, { action: "archive", paths }))).out;
  assert.equal(page.roots.length, 2);
  assert.equal(page.roots.find(row => row.path === folder)?.files, 2);
  const move = vault.service.move;
  let first = true;
  vault.service.move = async (from, to, options) => {
    assert.equal(options?.links, "stay");
    if (first) { vault.seed("Plans/Late.md", "stay"); first = false; }
    return move(from, to, options);
  };
  const { out: { tickets } } = await world.finish(me.call(archiveNote, { paths, stamp: page.stamp }, { expect: page.expect }));
  await world.run();
  assert.equal(tickets.length, 2);
  assert.equal(vault.textOf("Archive/plans/launch.md"), "existing");
  assert.equal(vault.textOf("Archive/plans/Deck.pdf"), "slides");
  assert.equal(vault.textOf("Archive/Sketch.canvas"), "{}");
  assert.equal(vault.textOf("Plans/Late.md"), "stay");
  assert.equal(vault.has(note), false);
  assert.ok([...vault.service.all()].some(file => /^Archive\/plans\/Launch \(archived \d{4}-\d\d-\d\d\)\.md$/.test(file.path)));
  assert.ok(tickets.some(ticket => me.get(outcomes, ticket)?.left.includes("Plans/Late.md")));
});

test("an occupied case or Unicode variant and a collision on disk use successive dated names, never a lock", { tags: ["lifecycle.archive", "lifecycle.crash-safe"] }, async t => {
  const { world, vault, me } = await open(t);
  const path = "Café.md", occupied = "Archive/CAFE\u0301.md";
  vault.seed(path, "new");
  vault.seed(occupied, "old");
  const page = (await world.finish(me.call(impact, { path, action: "archive" }))).out;
  const first = page.roots[0]!.destination;
  assert.match(first, /^Archive\/Café \(archived \d{4}-\d\d-\d\d\)\.md$/);
  const move = vault.service.move;
  vault.service.move = async (from, to, options) => to === first ? false : move(from, to, options);
  const { out: { tickets: [ticket] } } = await world.finish(me.call(archiveNote, { path, stamp: page.stamp }));
  await world.run();
  const second = first.slice(0, -3) + " 2.md";
  assert.equal(vault.textOf(occupied), "old");
  assert.equal(vault.textOf(second), "new");
  assert.equal(me.get(outcomes, ticket!)?.destination, second);
  assert.equal(me.get(outcomes, ticket!)?.state, "applied");
});

test("a note renamed while waiting for trash is changed, not deleted; undo during a retry cancels the effect", { tags: ["lifecycle.crash-safe", "lifecycle.delete"] }, async t => {
  for (const rename of [true, false]) {
    const { world, me, orbit, vault } = await open(t);
    const page = (await world.finish(me.call(impact, { action: "delete", path: note }))).out;
    const trash = vault.service.trash;
    let attempts = 0;
    vault.service.trash = async path => {
      if (++attempts === 1) {
        if (rename) vault.rename(note, "Later.md");
        else await me.call(undo, { act: [...me.all(moves)][0]!.$.made.act }, { press: orbit.press() });
        throw new Error("locked");
      }
      return trash(path);
    };
    const { out: { tickets: [ticket] } } = await world.finish(me.call(deleteNote, { path: note, stamp: page.stamp }));
    await world.run();
    assert.equal(vault.textOf(rename ? "Later.md" : note), "original");
    assert.equal(attempts, 1);
    if (rename) assert.equal(me.get(outcomes, ticket!)?.state, "changed");
    else assert.equal(me.get(moves, ticket!) === undefined, true);
  }
});

test("a blocked move after restart is listed and retries only the unfinished files", { tags: ["lifecycle.archive", "lifecycle.crash-safe", "lifecycle.settle-and-retry"] }, async t => {
  const { world, vault, device, me } = await open(t);
  vault.seed("Plans/Busy.md", "locked");
  for (let i = 0; i < 498; i++) vault.seed("Plans/" + i + ".md", String(i));
  const page = (await world.finish(me.call(impact, { action: "archive", path: folder }))).out;
  assert.equal(page.roots[0]?.files, 500);
  const move = vault.service.move;
  const moved = new Set<string>();
  vault.service.move = async (from, to, options) => {
    if (from === "Plans/Busy.md") throw new Error("held open");
    assert.equal(moved.has(from), false);
    moved.add(from);
    return move(from, to, options);
  };
  const { out: { tickets: [ticket] } } = await world.finish(me.call(archiveNote, { path: folder, stamp: page.stamp }));
  await world.run();
  assert.equal(me.get(outcomes, ticket!)?.state, "blocked");
  assert.equal(moved.size, 499);
  device.cut("killed");
  vault.service.move = move;
  const after = await device.open();
  await world.finish(after.part("lifecycle").start());
  await world.run();
  const list = (await world.finish(after.me.call(listFinds, { of: "stopped" }))).out;
  assert.ok(list.files.some(issue => issue.ticket === ticket));
  await world.finish(after.me.call(retryMove, { ticket: ticket! }));
  await world.run();
  assert.equal(after.me.get(outcomes, ticket!)?.state, "applied");
  assert.equal(vault.textOf("Archive/Plans/Busy.md"), "locked");
  assert.equal(vault.textOf("Archive/" + note), "original");
});

test("a foreign pending approval does not move or trash the local file, even for the same person", { tags: ["lifecycle.crash-safe", "lifecycle.delete"] }, async t => {
  const world = new World(317), hub = new Hub(world);
  const a = await open(t, world), b = await open(t, world);
  const page = (await world.finish(a.me.call(impact, { path: note, action: "delete" }))).out;
  let sent = false;
  a.vault.service.trash = async () => {
    if (!sent) { sent = true; await hub.meet(a.device, "sync"); }
    throw new Error("held open");
  };
  const { out: { tickets: [ticket] } } = await world.finish(a.me.call(deleteNote, { path: note, stamp: page.stamp }));
  await world.finish(hub.meet(b.device, "sync"));
  await world.run();
  assert.equal(b.me.get(moves, ticket!)?.path, note);
  assert.equal(b.me.get(outcomes, ticket!)?.state ?? "pending", "pending");
  assert.equal(b.vault.textOf(note), "original");
  assert.equal(b.vault.has("Archive/" + note), false);
});

test("a private archive keeps the approval and outcome private and refuses a mixed batch without moving either file", { tags: ["lifecycle.archive", "lifecycle.preview-impact"] }, async t => {
  const { world, vault, me, device } = await open(t);
  const path = "Private/Nightjar.md";
  vault.seed(path, "secret");
  await assert.rejects(world.finish(me.call(impact, { action: "archive", paths: [path, note] })), { code: "private" });
  const page = (await world.finish(me.call(impact, { path, action: "archive" }))).out;
  const { out: { tickets: [ticket] } } = await world.finish(me.call(archiveNote, { path, stamp: page.stamp }));
  await world.run();
  assert.equal(me.get(moves, ticket!)?.$.private, true);
  assert.equal(me.get(outcomes, ticket!)?.$.private, true);
  assert.equal(vault.textOf("Archive/" + path), "secret");
  assert.equal(vault.textOf(note), "original");
  const logs = await world.finish(device.disk.list("log"));
  for (const name of logs) {
    const data = await world.finish(device.disk.read(name));
    assert.ok(!data?.includes("Nightjar") && !data?.includes(ticket!));
  }
});

test("deleting a parent task follows the task operation's open-subtask rule", { tags: ["lifecycle.delete", "task.follows-page"] }, async t => {
  const { world, me } = await open(t);
  const { out: { file } } = await world.finish(me.call(ensureFile, { path: note }));
  const { out: { tasks: [parent] } } = await world.finish(me.call(createTask, { title: "Parent", files: [file], subtasks: [{ title: "Carry this" }] }));
  const child = [...me.all(tasks)].find(row => row.parent === parent)!;
  const page = (await world.finish(me.call(impact, { action: "delete", path: note }))).out;
  assert.ok(page.records.find(row => row.id === parent)?.along.some(line => line.en.includes(child.title)));
  await world.finish(me.call(deleteNote, { path: note, stamp: page.stamp }, { expect: page.expect }));
  await world.run();
  assert.equal(me.fate(tasks, child.key), "deleted");
});

test("Undo after a failed archive move of a renamed note keeps its bytes and adds no entry", { tags: ["lifecycle.archive", "lifecycle.restore"] }, async t => {
  const world = new World(824), device = new VaultDevice(world, [...taskModules, lifecycle]);
  const { vault } = device;
  const original = "Scratch/Disposable.md", renamed = "Scratch/Renamed.md";
  const body = "Exact bytes of a disposable synthetic note.\nSecond line.\n";
  vault.seed(original, body, 1000);
  const orbit = await device.open();
  t.after(() => device.close());
  const { me } = orbit;
  vault.rename(original, renamed);
  await world.finish(orbit.still());
  const preview = (await world.finish(me.call(impact, { action: "archive", path: renamed }))).out;
  vault.service.move = async () => { throw new Error("locked"); };
  const { act } = await world.finish(me.call(archiveNote, { path: renamed, stamp: preview.stamp }, { expect: preview.expect }));
  await world.run();
  await world.finish(me.call(undo, { act }, { press: orbit.press() }));
  await world.run();
  assert.equal(vault.textOf(renamed), body);
  assert.deepEqual([...vault.service.all()].filter(file => !file.folder).map(file => file.path), [renamed]);
});
