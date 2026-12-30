import assert from "node:assert/strict";
import { test } from "node:test";
import { cancelTask, createTask, deleteTask, finishSeen, finishTask, getDescription, getTask, listTasks, reopenTask, setAcceptor, skipTask, splitTask, taskModule, tasks, updateTask, type Task, type TaskKey } from "../../../src/contracts/task.ts";
import { undo } from "../../../src/kernel/index.ts";
import { localDay } from "../../../src/shared/day.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { Device as Alone, World } from "../../kit/world/world.ts";
import { Device, only, proofSeat, taskModules, two } from "./fixture.ts";

const daily = { from: "due", rule: { frequency: "daily" } } as const;
const setRepeat = taskModule.operations.repeatTask;
type Person = Awaited<ReturnType<typeof two>>["alice"];
const all = (one: Person) => [...one.orbit.me.all(tasks)] as Task[];
const seen = (one: Person, key: TaskKey) => ({ expect: one.get(key).$.revision });

test("Two offline finishers make one successor with the original rights, people and unticked Markdown steps, even after restart", { tags: ["task.repeat"] }, async () => {
  const description = "Run *both*\n- [x] A\n  1. [X] B\n- [ ] C\n- [x] Outside 🔁 every day\n\n```md\n- [x] literal\n```";
  const { alice, bob, key: parent, meet, world } = await two({ project: "Proofs" });
  const { out: { tasks: [key] } } = await alice.me(createTask, {
    title: "Review", parent, project: alice.get(parent).project, repeat: daily, description, priority: "high", tags: ["copy"],
    start: "2027-02-28", due: "2027-03-03", editing: "participants", editors: ["gh-bob"], assignees: [{ to: "person", person: "gh-alice" }],
  });
  await meet();
  for (const one of [alice, bob]) {
    const { act, out } = await one.finish([key]);
    assert.equal(one.get(key).$.last.act, act);
    const next = all(one).find(row => row.key !== key && row.key !== parent)!;
    assert.equal(next.$.made.act, act);
    assert.deepEqual(out.tasks, [next.key, key]);
  }
  await meet([1, 0], "sync");
  const rows = all(alice).filter(row => row.key !== parent && row.key !== key);
  assert.equal(rows.length, 1);
  const next = rows[0]!, original = alice.get(key);
  for (const field of ["title", "parent", "project", "priority", "tags", "askedBy", "editing", "editors", "assignees", "acceptor"] as const) {
    assert.deepEqual(next[field], original[field], field);
  }
  assert.deepEqual([next.status, next.due, next.start, next.accepted, next.archived, next.$.open.length], ["todo", "2027-03-04", null, null, false, 0]);
  assert.equal((await bob.me(getDescription, { task: next.key })).out.text, description.replace("[x] A", "[ ] A").replace("[X] B", "[ ] B"));
  assert.deepEqual(all(bob).map(row => row.key).sort(), all(alice).map(row => row.key).sort());
  await bob.device.close();
  const again = await bob.device.open();
  await world.finish(again.part("task").start());
  assert.equal(again.me.get(tasks, next.key)?.due, "2027-03-04");
  assert.equal([...again.me.all(tasks)].length, 3);
  await bob.device.close();
  await alice.device.close();
});

test("The finisher may edit but does not gain the maker's right to delete; reopening never rewrites or resurrects a successor", async () => {
  const { alice, bob, key, meet } = await two({ due: "2027-01-31", repeat: { from: "due", rule: { frequency: "monthly", monthDay: 31 } } });
  await bob.finish([key]);
  const next = all(bob).find(row => row.key !== key)!;
  assert.equal(next.due, "2027-02-28");
  await assert.rejects(bob.me(deleteTask, { tasks: [next.key] }, seen(bob, next.key)), only("not-allowed|forbidden"));
  await meet();
  await alice.me(updateTask, { tasks: [next.key], set: { title: "Already underway" } });
  await alice.me(reopenTask, { tasks: [key] });
  await alice.finish([key]);
  assert.deepEqual([all(alice).length, alice.get(next.key).title], [2, "Already underway"]);
  await alice.me(deleteTask, { tasks: [next.key] }, seen(alice, next.key));
  await alice.me(reopenTask, { tasks: [key] });
  await alice.finish([key]);
  assert.equal(alice.orbit.me.fate(tasks, next.key), "deleted");
  assert.equal(all(alice).length, 1);
});

test("Skip consumes one occurrence, cancel ends the rule, and a single undo also removes a new task", async () => {
  const { alice, key } = await two({ due: "2027-01-31", repeat: { from: "due", rule: { frequency: "monthly", end: { count: 3 } } } });
  const { act, out } = await alice.me(skipTask, { tasks: [key] }, seen(alice, key));
  const next = all(alice).find(row => row.key !== key)!;
  assert.deepEqual(out.tasks, [next.key, key]);
  assert.deepEqual([alice.get(key).status, next.due, next.$.made.act], ["canceled", "2027-02-28", act]);
  await alice.finish([next.key]);
  const last = all(alice).find(row => row.status === "todo")!;
  assert.equal(last.due, "2027-03-31");
  await alice.finish([last.key]);
  assert.equal(all(alice).length, 3);
  const { out: { tasks: [other] } } = await alice.me(createTask, { title: "Read", repeat: daily });
  const { act: finish } = await alice.finish([other]);
  assert.equal(all(alice).length, 5);
  await alice.me(undo, { act: finish }, { press: alice.orbit.press() });
  assert.deepEqual([alice.get(other).status, all(alice).length], ["todo", 4]);
  await alice.me(cancelTask, { tasks: [other] });
  assert.equal(alice.get(other).repeat, null);
  await alice.me(reopenTask, { tasks: [other] });
  await assert.rejects(alice.me(skipTask, { tasks: [other] }), only("not-repeating"));
});

test("An agent can create, split, set and end repeat rules directly while respecting rights; patch still rejects repeat", async () => {
  const { alice, bob, key, meet } = await two({ editing: "asker" });
  const { out: created } = await alice.agent(createTask, { title: "Book", repeat: daily, subtasks: [{ title: "Pay", repeat: daily }] });
  assert.deepEqual(alice.get(created.tasks[0]!).repeat, daily);
  const { out: splitOut } = await alice.agent(splitTask, { task: created.tasks[0]!, into: [{ title: "Read", repeat: daily }] });
  assert.deepEqual(alice.get(splitOut.tasks[0]!).repeat, daily);
  await assert.rejects(alice.agent(updateTask, { tasks: [key], set: { repeat: daily } }), only("invalid"));
  await assert.rejects(bob.me(setRepeat, { tasks: [key], repeat: daily }), only("not-allowed|forbidden"));
  await assert.rejects(bob.agent(setRepeat, { tasks: [key], repeat: daily }, seen(bob, key)), only("not-allowed|forbidden"));
  for (const repeat of [daily, null]) {
    const input = { tasks: [key], repeat };
    await alice.agent(setRepeat, input, seen(alice, key));
    await meet();
    assert.deepEqual((await bob.me(getTask, { task: key })).out.fields.repeat, repeat);
    const rows = (await bob.me(listTasks, { filters: { repeat: [true] } })).out.tasks.filter((one: { key: string }) => one.key === key);
    assert.equal(rows.length, repeat ? 1 : 0);
  }
  for (const rule of [{ frequency: "monthly", monthDay: 0 }, { frequency: "weekly", weekdays: [] }, { frequency: "daily", weekdays: [1] }]) {
    await assert.rejects(alice.me(setRepeat, { tasks: [key], repeat: { from: "due", rule } }), only("invalid"));
  }
});

test("Applying an unchanged rule does not restart its count or shift the nominal due day", async () => {
  const repeat = { from: "due", rule: { frequency: "monthly", monthDay: -1, onNonWorking: "next-working-day", end: { count: 3 } } };
  const { alice, key } = await two({ due: "2027-01-31", repeat });
  await alice.finish([key]);
  const next = all(alice).find(row => row.status === "todo")!;
  assert.equal(next.due, "2027-03-01");
  await alice.me(setRepeat, { tasks: [next.key], repeat });
  await alice.finish([next.key]);
  const last = all(alice).find(row => row.status === "todo")!;
  assert.equal(last.due, "2027-03-31");
  await alice.finish([last.key]);
  assert.equal(all(alice).length, 3);
});

test("Two devices finishing on different days still address one successor", async () => {
  const { alice, bob, key, meet, world } = await two({ repeat: { from: "done", rule: { frequency: "daily" } } });
  world.now = new Date(2027, 0, 5, 12).getTime();
  bob.device.skew = 86_400_000;
  await alice.finish([key]);
  await bob.finish([key]);
  const open = (one: Person) => all(one).filter(row => row.status === "todo");
  assert.notEqual(open(alice)[0]!.due, open(bob)[0]!.due);
  await meet([0, 1], "git");
  assert.equal(open(alice).length, 1);
  assert.deepEqual(open(alice).map(row => row.key), open(bob).map(row => row.key));
  assert.equal(open(alice)[0]!.due, open(bob)[0]!.due);
});

test("An absent due day and an explicit completion anchor both count from the local day of finishing", async () => {
  for (const [from, due] of [["due", null], ["done", "2027-01-01"]] as const) {
    const { alice, key, world } = await two({ due, repeat: { from, rule: { frequency: "daily", interval: 2 } } });
    world.now = new Date(2027, 2, 3, 12).getTime();
    await alice.finish([key]);
    assert.equal(localDay(world.now), "2027-03-03");
    assert.equal(all(alice).find(row => row.key !== key)?.due, "2027-03-05");
  }
});

const helpers = [{ to: "person", person: "gh-bob" }] as const;

async function seat({ team = true, when, isCurrent = () => true }: { team?: boolean; when?: () => Promise<unknown>; isCurrent?: () => boolean } = {}) {
  const world = new World(7), proven = proofStandIn("proven"), loading = proofStandIn({ state: "unknown", why: "loading" });
  const parts = [...taskModules, proofSeat("gh-ada", wrote => (isCurrent() ? proven : loading)(wrote), undefined, when, isCurrent)];
  const device = new (team ? Device : Alone)(world, parts, "gh-ada", { privacy: { tell() {} } }), orbit = await device.open();
  orbit.setRole("maintainer");
  await world.finish(orbit.part("task").start());
  const call = (operation: any, input: any, options: any = {}) => orbit.me.call(operation, input, { press: orbit.press(), ...options });
  const row = (key: TaskKey) => orbit.me.get(tasks, key)!, next = () => [...orbit.me.all(tasks)].find(one => one.repeatedFrom);
  const make = async (more: object = {}) => (await world.finish(orbit.me.call(createTask, { title: "Water the plants", due: "2027-01-31", repeat: daily, ...more }))).out.tasks[0]!;
  const close = {
    finish: (key: TaskKey) => { const seen = finishSeen([row(key)]); return call(finishTask, seen.input, seen.options); },
    skip: (key: TaskKey) => call(skipTask, { tasks: [key] }, { expect: row(key).$.revision }),
  };
  return { world, device, call, make, row, next, close };
}
const kept = (row: Task | undefined) => row && { assignees: row.assignees, askedBy: row.askedBy, acceptor: row.acceptor, maker: row.repeatedFrom?.maker };
const whole = { assignees: helpers, askedBy: "gh-ada", acceptor: "gh-bob", maker: "gh-ada" };

for (const how of ["finish", "skip"] as const) {
  test(`${how}: the next occurrence waits for an identity that arrives late and keeps all its people`, { tags: ["task.repeat"] }, async t => {
    let arriving = Promise.resolve();
    const { world, device, call, make, row, next, close } = await seat({ when: () => arriving });
    t.after(() => device.close());
    const key = await make({ assignees: helpers });
    await world.finish(call(setAcceptor, { tasks: [key], acceptor: "gh-bob" }));
    const arrival = Promise.withResolvers<void>();
    arriving = arrival.promise;
    void device.orbit.part("identity").stop();
    await world.run(world.now + 100);
    let settled = false;
    const closing = close[how](key), over = () => { settled = true; };
    void closing.then(over, over);
    await world.run(world.now + 100);
    assert.deepEqual([settled, row(key).status, next()], [false, "todo", undefined]);
    arrival.resolve();
    await world.finish(closing);
    assert.deepEqual([row(key).status, kept(next())], [how === "finish" ? "done" : "canceled", whole]);
  });

  test(`${how}: while a device card is not heard yet nothing is written, and the next press goes through whole`, { tags: ["task.repeat"] }, async t => {
    let heard = true;
    const { world, device, call, make, row, next, close } = await seat({ isCurrent: () => heard });
    t.after(() => device.close());
    const key = await make({ assignees: helpers, editing: "participants" });
    await world.finish(call(setAcceptor, { tasks: [key], acceptor: "gh-bob" }));
    heard = false;
    for (const role of ["maintainer", null] as const) {
      device.orbit.setRole(role);
      await assert.rejects(world.finish(close[how](key)), only("changed"));
      assert.deepEqual([row(key).status, next()], ["todo", undefined]);
    }
    heard = true;
    await world.finish(close[how](key));
    assert.deepEqual([row(key).status, kept(next())], [how === "finish" ? "done" : "canceled", whole]);
  });

  for (const team of [false, true]) test(`${how}: ${team ? "a private task" : "working alone"} neither waits for identity nor is refused`, { tags: ["task.repeat"] }, async t => {
    const { world, device, make, row, next, close } = await seat({ team, when: () => new Promise(() => {}), isCurrent: () => false });
    t.after(() => device.close());
    const key = await make(team ? { private: true } : {});
    await world.finish(close[how](key));
    assert.deepEqual([row(key).status, next()?.status, next()?.$.private], [how === "finish" ? "done" : "canceled", "todo", team]);
  });
}
