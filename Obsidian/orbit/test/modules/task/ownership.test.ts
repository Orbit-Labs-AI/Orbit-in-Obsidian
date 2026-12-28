import assert from "node:assert/strict";
import { test } from "node:test";
import { assignTask, createTask, deleteTask, finishTask, getTask, restoreTask, splitTask, submitTask, tasks, updateTask } from "../../../src/contracts/task.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device as Team, helper, module, only, people, project, two } from "./fixture.ts";

for (const [mac, phone] of [["me", "me"], ["local:mac", "local:phone"], ["gh-bob", "gh-alice"]] as const)
  test(`the solo owner on ${phone} manages tasks created on ${mac}, without meeting another person`, async () => {
    const world = new World(204), hub = new Hub(world), team = mac === "gh-bob";
    const author = new (team ? Team : Device)(world, [project, module], mac);
    const reader = new Device(world, [project, module], phone);
    const first = await author.open(), second = await reader.open();
    await world.finish(second.part("task").start());
    const key = (await world.finish(first.me.call(createTask, {
      title: "My task", assignees: [helper(mac)], ...(team && { editing: "asker" as const }),
    }))).out.tasks[0]!;
    for (const device of [author, reader]) await world.finish(hub.meet(device, "sync"));
    const { out } = await world.finish(second.me.call(getTask, { task: key }));
    assert.equal(out.people, null);
    if (!team) {
      assert.deepEqual(out.assignees.rows, [helper(phone)]);
      await world.finish(second.me.call(assignTask, { tasks: [key], remove: [helper(phone)] }));
      assert.equal(second.me.get(tasks, key)!.assignees.length, 0);
    }
    if (team) assert.deepEqual(out.assignees.rows, []);
    await world.finish(second.me.call(updateTask, { tasks: [key], set: { title: "Edited alone" } }));
    await world.finish(second.me.call(deleteTask, { tasks: [key] }, { expect: second.me.get(tasks, key)!.$.revision }));
    await world.finish(second.me.call(restoreTask, { tasks: [key] }, { expect: second.store.table(tasks).revision(key) }));
    assert.equal(second.me.get(tasks, key)?.title, "Edited alone");
    await author.close();
    await reader.close();
  });

test("a team split does not reassign the former device's me to its new writer", async () => {
  const { all, meet } = await people("me", "me");
  const a = all[0]!, b = all[1]!;
  const [key] = (await a.me(createTask, {
    title: "Guide", editors: ["me"], assignees: [helper("me"), helper("gh-alice")],
  })).out.tasks;
  await meet();
  const [child] = (await b.me(splitTask, { task: key, into: [{ title: "Print" }] })).out.tasks;
  assert.deepEqual(b.get(child).editors, []);
  assert.deepEqual(b.get(child).assignees, [helper("gh-alice")]);
});

test("only the submitting agent can withdraw an agent submission; it cannot send back a person's work", async () => {
  for (const writer of ["owner", "other", "self"]) {
    const { alice, bob, key, meet } = await two();
    const tasks = [key];
    if (writer === "self") await alice.agent(submitTask, { tasks }, { expect: alice.get(key).$.revision });
    else await (writer === "owner" ? alice : bob).me(submitTask, { tasks });
    await meet();
    const step = (await alice.agent(getTask, { task: key })).out.step;
    const back = () => alice.agent(updateTask, { tasks, status: "in-progress" }, { expect: alice.get(key).$.revision });
    if (writer === "self") {
      assert.equal(step, "send-back");
      await back();
    } else {
      assert.equal(step, null);
      await assert.rejects(back(), only("not-allowed"));
    }
    assert.equal(alice.get(key).status, writer === "self" ? "in-progress" : "in-review");
  }
});

test("a personal assignment on a locked task does not give the person's agent an assignment", async () => {
  const { bob, key } = await two({ editing: "asker", assignees: [{ to: "person", person: "gh-bob" }] });
  await assert.rejects(bob.agent(updateTask, { tasks: [key], status: "in-progress" }, { expect: bob.get(key).$.revision }), only("not-allowed"));
});

test("solo explanations do not mention team roles or another person", async () => {
  for (const language of ["en", "zh"] as const) {
    class Local extends Device { override setup() { return { ...super.setup(), language }; } }
    const world = new World(), device = new Local(world, [project, module], "ada");
    const orbit = await device.open();
    const { out } = await world.finish(orbit.me.call(createTask, { title: "Book" }));
    const profile = await world.finish(orbit.me.call(getTask, { task: out.tasks[0]! }));
    assert.doesNotMatch(JSON.stringify(profile.out.mayNot), /team|role|colleague|asker|acceptor|团队|同事|角色|提出人|验收人/i);
    assert.equal(profile.out.people, null);
    const parent = out.tasks[0]!;
    const child = (await world.finish(orbit.me.call(createTask, { title: "Page", parent }))).out.tasks[0]!;
    await world.finish(orbit.me.call(deleteTask, { tasks: [child] }, { expect: orbit.me.get(tasks, child)!.$.revision }));
    await world.finish(orbit.me.call(finishTask, { tasks: [parent] }, { expect: profile.out.revision, press: orbit.press() }));
    await assert.rejects(world.finish(orbit.me.call(restoreTask, { tasks: [child] }, { expect: orbit.store.table(tasks).revision(child) })),
      { code: "parent-closed", says: { zh: "请先重新打开上级任务“Book”。", en: "Reopen the parent “Book” first." } });
    await device.close();
  }
});
