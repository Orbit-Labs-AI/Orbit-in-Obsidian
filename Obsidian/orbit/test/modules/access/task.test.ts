import assert from "node:assert/strict";
import { test } from "node:test";
import {
  archiveTask, assignTask, cancelTask, createTask, finishTask, getTask, moveTask, submitTask, tasks, updateTask,
} from "../../../src/contracts/task.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { resolveConflict, undo } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { helper, proven, taskModules } from "../task/fixture.ts";
import { home } from "./home.ts";

test("a deleted task home permits detaching and archiving but cannot open a locked destination", { tags: ["access.task-guards"] }, async t => {
  const one = await home({ "Work/Plan.md": "Plan", "Closed/Other.md": "Other" }, { only: ["access", "document", "guard", "task", "detail", "editor", "project"] });
  t.after(() => one.close());
  const file = (await one.press(ensureFile, { path: "Work/Plan.md" })).out.file;
  const other = (await one.press(ensureFile, { path: "Closed/Other.md" })).out.file;
  const note = { file, as: "note" as const, at: "", words: "" };
  const create = async (title: string) => (await one.press(createTask, { title, home: note })).out.tasks[0]!;
  const edit = await create("Edit"), archive = await create("Archive");
  await one.protect("Closed", { locked: true });
  one.kit.files.remove("Work/Plan.md");
  one.kit.files.flush();
  await one.world.run();
  const me = one.orbit.me;
  await one.press(updateTask, { tasks: [edit], set: { title: "Detached", home: null } });
  assert.equal(me.get(tasks, edit)?.home, null);
  assert.equal(me.get(tasks, edit)?.title, "Detached");
  assert.equal(await one.codeOf(me.call(updateTask, { tasks: [archive], set: { home: { ...note, file: other } } })), "locked");
  await one.press(archiveTask, { tasks: [archive] }, { expect: me.get(tasks, archive)!.$.revision });
  assert.equal(me.get(tasks, archive)?.archived, true);
});

test("a task checks its note and a changed destination even at conflict resolution; a standalone member task needs only its own rights", { tags: ["access.task-guards", "access.member-page-exemption", "access.conflict-right"] }, async t => {
  const one = await home({ "Work/Plan.md": "Plan", "Other.md": "Other" }, { only: ["access", "document", "guard", "task", "detail", "editor", "project"] });
  t.after(() => one.close());
  const file = (await one.press(ensureFile, { path: "Work/Plan.md" })).out.file;
  const note = { file, as: "note" as const, at: "", words: "" };
  const linked = (await one.press(createTask, { title: "Plan", home: note })).out.tasks[0]!;
  const free = (await one.press(createTask, { title: "Standalone", files: [file] })).out.tasks[0]!;
  await one.protect("Work", { locked: true });
  const me = one.orbit.me;
  const change = { tasks: [linked], set: { title: "Changed" } };
  assert.equal(one.offers(updateTask, change), false);
  assert.equal(await one.codeOf(me.call(updateTask, change)), "locked");
  assert.equal(await one.codeOf(me.call(updateTask, { tasks: [free], set: { home: note } })), "locked");
  assert.equal(await one.codeOf(me.call(resolveConflict, { of: tasks.id, key: linked, field: "title", take: "shown" },
    { expect: me.get(tasks, linked)!.$.revision, press: one.orbit.press() })), "locked");
  await one.press(updateTask, { tasks: [free], set: { title: "Done here" } });
  assert.equal(me.get(tasks, free)?.title, "Done here");
  assert.equal(me.get(tasks, linked)?.title, "Plan");
});

for (const [source, target] of [["me", "me"], ["local:mac", "local:phone"], ["local:restored", "local:restored"]] as const) {
  test(`the same solo agent can pause, return and withdraw work from ${source} on ${target}`, async () => {
    const world = new World(109), hub = new Hub(world);
    const mac = new Device(world, taskModules, source, { device: { id: "before" } });
    const phone = new Device(world, taskModules, target, { device: { id: "after" } });
    const a = await mac.open(), make = async (title: string) =>
      (await world.finish(a.me.call(createTask, { title, assignees: [helper(source)] }))).out.tasks[0]!;
    const agent = a.as({ person: source, agent: { id: "alphaino" } }, "agent");
    const draft = await make("Draft"), submitted = await make("Review");
    await world.finish(agent.call(updateTask, { tasks: [draft], status: "in-progress" }, { expect: a.me.get(tasks, draft)!.$.revision }));
    await world.finish(agent.call(submitTask, { tasks: [submitted] }, { expect: a.me.get(tasks, submitted)!.$.revision }));
    await world.finish(hub.meet(mac, "sync"));
    await mac.close();
    const b = await phone.open();
    await world.finish(b.part("task").start());
    await world.finish(hub.meet(phone, "sync"));
    const caller = b.as({ person: target, agent: { id: "alphaino" } }, "agent");
    const show = async (task: typeof draft) => (await world.finish(caller.call(getTask, { task }))).out;
    const shown = await show(draft), review = await show(submitted);
    assert.equal(review.step, "send-back");
    assert.deepEqual(shown.assignees.rows, [helper(target)]);
    await world.finish(caller.call(updateTask, { tasks: [draft], status: "todo" }, { expect: shown.revision }));
    await world.finish(caller.call(assignTask, { tasks: [draft], remove: [helper(target)] }, { expect: (await show(draft)).revision }));
    await world.finish(caller.call(updateTask, { tasks: [submitted], status: "todo" }, { expect: review.revision }));
    assert.equal(b.me.get(tasks, submitted)?.status, "todo");
    assert.equal(b.me.get(tasks, draft)?.assignees.length, 0);
    await phone.close();
  });
}

test("the verified device role covers its person, never another actor using the same kernel", { tags: ["access.admin-work"] }, async () => {
  const world = new World(), device = new Device(world, [...taskModules, proven("gh-keeper")], "gh-keeper");
  device.setup = () => ({ person: device.person, workspace: { kind: "team", name: "Press" } });
  const orbit = await device.open();
  const author = orbit.as({ person: "gh-ann" }, "window"), other = orbit.as({ person: "gh-bo" }, "window");
  const key = (await world.finish(author.call(createTask, { title: "First", editing: "asker" }))).out.tasks[0]!;
  const input = { tasks: [key], set: { title: "Revised" } };
  const { act } = await world.finish(author.call(updateTask, input));
  await assert.rejects(world.finish(orbit.me.call(updateTask, input)), { code: "not-allowed" });
  orbit.setRole("maintainer");
  await assert.rejects(world.finish(other.call(undo, { act: act! }, { press: orbit.press() })), { code: "not-allowed" });
  await world.finish(orbit.me.call(undo, { act: act! }, { press: orbit.press() }));
  assert.equal(orbit.me.get(tasks, key)?.title, "First");
  await world.finish(orbit.me.call(updateTask, input));
  assert.equal(orbit.me.get(tasks, key)?.title, "Revised");
  orbit.setRole(null);
  await assert.rejects(world.finish(orbit.me.call(updateTask, { tasks: [key], set: { title: "Again" } })), { code: "not-allowed" });
  await device.close();
});

for (const close of [finishTask, cancelTask, archiveTask] as const) test(`undoing a move restores the former parent after ${close.id}`, async () => {
  const world = new World(), device = new Device(world, taskModules), orbit = await device.open();
  const parent = (await world.finish(orbit.me.call(createTask, { title: "Print" }))).out.tasks[0]!;
  const child = (await world.finish(orbit.me.call(createTask, { title: "Proof", parent }))).out.tasks[0]!;
  const seen = (key: typeof parent) => ({ expect: orbit.me.get(tasks, key)!.$.revision, press: orbit.press() });
  if (close === finishTask) await world.finish(orbit.me.call(finishTask, { tasks: [child] }, seen(child)));
  await world.finish(orbit.me.call(close, { tasks: [parent] }, seen(parent)));
  const { act } = await world.finish(orbit.me.call(moveTask, { tasks: [child], parent: null }));
  await world.finish(orbit.me.call(undo, { act: act! }, seen(child)));
  assert.equal(orbit.me.get(tasks, child)?.parent, parent);
  await device.close();
});
