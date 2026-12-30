import assert from "node:assert/strict";
import { test } from "node:test";
import { listWaiting } from "../../../src/contracts/inbox.ts";
import { assignTask, createTask, deleteTask, finishTask, getTask, listTasks, nameOfAssignee, restoreTask, setAcceptor, setPermission, splitTask, submitTask, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import type { Of } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device as Team, helper, only, people, proofSeat, taskModules, two } from "./fixture.ts";

for (const [mac, phone] of [["me", "me"], ["local:mac", "local:phone"], ["gh-bob", "gh-alice"]] as const)
  test(`the solo owner on ${phone} manages tasks created on ${mac}, without meeting another person`, async () => {
    const world = new World(204), hub = new Hub(world), team = mac === "gh-bob";
    const author = new (team ? Team : Device)(world, [...taskModules], mac);
    const reader = new Device(world, [...taskModules], phone);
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

test("a subtask inherits the parent’s assignees and editors when a device card is still being read", { tags: ["task.create", "task.split"] }, async t => {
  const world = new World(7), assignees = [{ to: "person", person: "gh-bob" }] as const, editors = ["gh-cia"];
  let loading = false, arriving = Promise.resolve();
  const proof = proofStandIn(() => loading ? { state: "unknown", why: "loading" } : "proven");
  const device = new Team(world, [...taskModules, proofSeat("gh-ada", proof, undefined, () => arriving)], "gh-ada");
  t.after(() => device.close());
  const orbit = await device.open();
  await world.finish(orbit.part("task").start());
  const make = (input: Of<typeof createTask.input>) => orbit.me.call(createTask, input, { press: orbit.press() });
  const parent = (await world.finish(make({ title: "Parent", assignees, editors }))).out.tasks[0]!;
  const split = () => orbit.me.call(splitTask, { task: parent, into: [{ title: "Part" }] });
  const child = () => make({ title: "Child", parent });
  loading = true;
  await assert.rejects(world.finish(child()), only("changed"));
  await assert.rejects(world.finish(split()), only("changed"));
  assert.equal([...orbit.me.all(tasks)].length, 1);
  await world.finish(make({ title: "Own people", parent, assignees: [], editors: [] }));
  loading = false;
  const arrival = Promise.withResolvers<void>();
  arriving = arrival.promise;
  void orbit.part("identity").stop();
  await world.run(world.now + 100);
  const pending = Promise.all([child(), split()]);
  await world.run(world.now + 100);
  assert.equal([...orbit.me.all(tasks)].length, 2);
  arrival.resolve();
  for (const { out } of await world.finish(pending)) {
    const row = orbit.me.get(tasks, out.tasks[0]!)!;
    assert.deepEqual([row.assignees, row.editors], [assignees, editors]);
  }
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
    const world = new World(), device = new Local(world, [...taskModules], "ada");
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

test("the solo owner can return and accept work submitted on the other device, even with different local IDs", async () => {
  const world = new World(), hub = new Hub(world);
  const mac = new Device(world, [...taskModules], "local:mac");
  const phone = new Device(world, [...taskModules], "local:phone");
  const a = await mac.open(), b = await phone.open();
  await world.finish(b.part("task").start());
  const key = (await world.finish(a.me.call(createTask, { title: "Review the guide" }))).out.tasks[0]!;
  const input = { tasks: [key] };
  await world.finish(a.me.call(submitTask, input));
  for (const device of [mac, phone]) await world.finish(hub.meet(device, "sync"));
  const seen = (await world.finish(b.me.call(getTask, { task: key }))).out;
  assert.equal(seen.step, "accept");
  await world.finish(b.me.call(updateTask, { ...input, status: "in-progress" }, { expect: seen.revision }));
  assert.equal(b.me.get(tasks, key)?.status, "in-progress");
  await world.finish(b.me.call(submitTask, input));
  for (const device of [phone, mac]) await world.finish(hub.meet(device, "sync"));
  await world.finish(a.me.call(finishTask, input, { expect: a.me.get(tasks, key)!.$.revision, press: a.press() }));
  assert.equal(a.me.get(tasks, key)?.accepted, true);
  await mac.close();
  await phone.close();
});

test("the submitting agent follows the writer identity of me, never a matching raw spelling in a team", async () => {
  for (const team of [true, false]) {
    const world = new World(), hub = new Hub(world);
    const Local = team ? Team : Device;
    const mac = new Local(world, [...taskModules], "me");
    const phone = new Local(world, [...taskModules], team ? "me" : "local:phone");
    const a = await mac.open(), b = await phone.open();
    await world.finish(b.part("task").start());
    const key = (await world.finish(a.me.call(createTask, { title: "Print" }))).out.tasks[0]!;
    const author = a.as({ person: mac.person, agent: { id: "alpha" } }, "agent");
    await world.finish(author.call(submitTask, { tasks: [key] }, { expect: a.me.get(tasks, key)!.$.revision }));
    for (const device of [mac, phone]) await world.finish(hub.meet(device, "sync"));
    const caller = b.as({ person: phone.person, agent: { id: "alpha" } }, "agent");
    const { out } = await world.finish(caller.call(getTask, { task: key }));
    assert.equal(out.step, team ? null : "send-back");
    const withdraw = () => world.finish(caller.call(updateTask, { tasks: [key], status: "todo" }, { expect: out.revision }));
    if (team) await assert.rejects(withdraw(), only("not-allowed"));
    else await withdraw();
    await mac.close();
    await phone.close();
  }
});

test("names with leading or trailing spaces are rejected instead of stored verbatim", async () => {
  const { alice, key } = await two();
  await assert.rejects(alice.me(setAcceptor, { tasks: [key], acceptor: " me " }), only("unknown-person"));
  await assert.rejects(alice.me(setAcceptor, { tasks: [key], acceptor: " gh-bob " }), only("unknown-person"));
  await assert.rejects(alice.me(setPermission, { tasks: [key], add: [" gh-bob "] }), only("unknown-person"));
  await assert.rejects(alice.me(assignTask, { tasks: [key], add: [{ to: "person", person: " me " }] }), only("unknown-person"));
  await assert.rejects(alice.me(createTask, { title: "Bad", assignees: [{ to: "person", person: " gh-bob " }] }), only("unknown-person"));
});

test("re-adding a member in a team replaces legacy raw me in task editors so every device reads it", async () => {
  const { all: [alice, , phone], meet, world } = await people("gh-alice", "gh-bob", "gh-alice");
  const key = (await alice!.me(createTask, { title: "Legacy" })).out.tasks[0]!;
  const table = alice!.orbit.store.table(tasks);
  await world.finish(alice!.orbit.store.commit({
    by: { person: "gh-alice" }, via: "window", op: "task.permission",
    do: [table.change(key, { "editors/me": true })],
  }));
  await meet();
  assert.deepEqual(phone!.get(key).editors, ["me"]);
  await alice!.me(setPermission, { tasks: [key], add: ["gh-alice"] });
  await meet();
  assert.deepEqual(phone!.get(key).editors, ["gh-alice"]);
});

test("an imported task without a known author or time never credits its importer and reports unknown time cleanly", async () => {
  const world = new World(), team = new Team(world, [...taskModules], "gh-bob");
  const orbit = await team.open();
  await world.finish(orbit.part("task").start());
  const key = "task:old-unknown" as TaskKey;
  const set = { title: "Old words", status: "in-review", priority: "none", rank: "m", archived: false, editing: "asker" };
  const sum = await orbit.store.hash(["old.md", null, null, null, set]);
  await world.finish(orbit.store.commit({
    by: { person: "gh-bob" }, via: "window", op: "task.import",
    do: [{ in: tasks.id, id: key, made: true, seen: [], set, old: { from: "dev23", place: "old.md", sum } }],
  }));
  assert.deepEqual(orbit.me.get(tasks, key)!.$.made.old?.broughtBy, { person: "gh-bob" });
  assert.equal(orbit.me.get(tasks, key)!.$.made.by, undefined);
  await assert.rejects(world.finish(orbit.me.call(updateTask, { tasks: [key], set: { title: "Claimed" } })), only("not-allowed"));
  const { out } = await world.finish(orbit.me.call(getTask, { task: key }));
  assert.equal(out.fields?.created, null);
  assert.equal(out.people, null);
  const listed = await world.finish(orbit.me.call(listTasks, { filters: { created: [null] } }));
  assert.deepEqual(listed.out.tasks.map(one => one.key), [key]);
  await team.close();
});

test("quality-60: imported dev.23 team tasks keep roles, allow removing imported editors and assignees, and surface in waiting inbox", async t => {
  const world = new World(209);
  const withInbox = [...taskModules, ...modules.filter(m => m.of.id === "inbox")];
  const team = new Team(world, withInbox, "gh-bob");
  const orbit = await team.open();
  t.after(() => team.close());
  await world.finish(orbit.part("task").start());
  await world.finish(orbit.part("inbox").start());
  const key = "task:old-team-owned" as TaskKey;
  const bobAssignee = { to: "person" as const, person: "gh-bob" };
  const set = {
    title: "Imported sprint work", status: "todo", priority: "high", rank: "m", archived: false,
    askedBy: "gh-alice", editing: "participants", "editors/gh-carol": true,
    [`assignees/${nameOfAssignee(bobAssignee)}`]: bobAssignee,
  };
  const sum = await orbit.store.hash(["old.md", "2026-09-01T10:00:00.000Z", { person: "gh-alice" }, null, set]);
  await world.finish(orbit.store.commit({
    by: { person: "gh-alice" }, via: "window", op: "task.import",
    do: [{ in: tasks.id, id: key, made: true, seen: [], set, old: { from: "dev23", place: "old.md", at: "2026-09-01T10:00:00.000Z", by: { person: "gh-alice" }, sum } }],
  }));
  const alice = orbit.as({ person: "gh-alice" }, "window"), bob = orbit.me, carol = orbit.as({ person: "gh-carol" }, "window"), dan = orbit.as({ person: "gh-dan" }, "window");
  const shown = (await world.finish(alice.call(getTask, { task: key }))).out;
  assert.equal(shown.people?.askedBy, "gh-alice");
  assert.equal(shown.people?.acceptor, "gh-alice");
  assert.deepEqual(shown.assignees.rows, [{ to: "person", person: "gh-bob" }]);
  assert.deepEqual(orbit.me.get(tasks, key)?.editors, ["gh-carol"]);

  const inbox = (await world.finish(bob.call(listWaiting, {}))).out;
  assert.ok(inbox.entries.some(one => one.item === key && one.kind === "assigned"));

  await assert.rejects(world.finish(dan.call(updateTask, { tasks: [key], set: { title: "Denied" } })), only("not-allowed"));
  await world.finish(carol.call(updateTask, { tasks: [key], set: { title: "Carol edited" } }));
  assert.equal(orbit.me.get(tasks, key)?.title, "Carol edited");

  await world.finish(bob.call(updateTask, { tasks: [key], status: "in-progress" }));
  assert.equal(orbit.me.get(tasks, key)?.status, "in-progress");
  await world.finish(alice.call(setPermission, { tasks: [key], remove: ["gh-carol"] }));
  assert.deepEqual(orbit.me.get(tasks, key)?.editors, []);
  await world.finish(alice.call(assignTask, { tasks: [key], remove: [{ to: "person", person: "gh-bob" }] }));
  assert.deepEqual(orbit.me.get(tasks, key)?.assignees, []);
});
