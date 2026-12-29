import { resolveConflict, undo, updateSettings } from "../../../src/kernel/index.ts";
import { addDays, localDay } from "../../../src/shared/day.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, sift } from "../../../src/contracts/detail.ts";
import type { Task, TaskKey } from "../../../src/contracts/task.ts";
import {
  archiveTask, assignTask, cancelTask, createTask, defaultDue, deleteTask, finishTask, moveTask, reopenTask, restoreTask, setAcceptor, setPermission, splitTask, submitTask, tasks, updateTask,
} from "../../../src/contracts/task.ts";
import { helper, judged, only, people, two } from "./fixture.ts";

test("undoing a split after one child was deleted keeps the other child", { tags: ["task.split"] }, async () => {
  const { alice, key } = await two();
  const { act, out } = await alice.me(splitTask, { task: key, into: [{ title: "One" }, { title: "Two" }] });
  const [first, second] = out.tasks;
  await alice.me(deleteTask, { tasks: [first] }, { expect: alice.get(first).$.revision });
  const result = await alice.me(undo, { act }, { press: alice.orbit.press() });
  assert.equal(result.out.undone, 0);
  assert.equal(alice.get(first), undefined);
  assert.equal(alice.get(second).title, "Two");
});

test("undo a split on a shared task without needing the original step text", { tags: ["task.split"] }, async () => {
  const { alice, key } = await two();
  const { act, out } = await alice.me(splitTask, { task: key, into: [{ title: "Part" }] });
  await alice.me(undo, { act }, { press: alice.orbit.press() });
  assert.equal(alice.get(out.tasks[0]), undefined);
});

test("A1: an agent brings no task to done: not by create, split, update, import of a file, undo or the choice in a conflict", { tags: ["task.status", "task.acceptance"] }, async () => {
  const { alice, key } = await two();
  await assert.rejects(alice.agent(createTask, { title: "Mine", status: "done" }), only("person-only"));
  await assert.rejects(alice.agent(createTask, { title: "Mine", subtasks: [{ title: "Part", status: "done" }] }), only("person-only"));
  await assert.rejects(alice.agent(splitTask, { task: key, into: [{ title: "Part", status: "done" }] }), only("person-only"));
  await assert.rejects(alice.agent(updateTask, { tasks: [key], status: "done" }), only("invalid"));
  await assert.rejects(alice.agent(finishTask, { tasks: [key] }), only("person-only"));
  await alice.agent(submitTask, { tasks: [key] }, { expect: alice.get(key).$.revision });
  assert.equal(alice.get(key).status, "in-review");
  await alice.finish([key]);
  const { act } = await alice.me(reopenTask, { tasks: [key] });
  await assert.rejects(alice.agent(undo, { act }, { expect: alice.get(key).$.revision }), only("person-only|forbidden"));
  assert.equal(alice.get(key).status, "todo");
  const { alice: carol, bob, key: other, meet } = await two();
  await carol.finish([other]);
  await bob.me(updateTask, { tasks: [other], status: "in-progress" });
  await meet();
  const take = carol.get(other).status === "done" ? "shown" : carol.open(other).find((one: any) => one.field === "status" && one.value === "done").wrote.act;
  await assert.rejects(carol.agent(resolveConflict, { of: tasks.id, key: other, field: "status", take }, { expect: carol.get(other).$.revision }), only("not-allowed"));
});

test("a person takes back each step: submit, cancel, reopen, archive", async () => {
  for (const [before, operation] of [["todo", submitTask], ["todo", cancelTask], ["done", reopenTask], ["todo", archiveTask]] as const) {
    const { alice, key } = await two();
    if (before === "done") await alice.finish([key]);
    const { act } = await alice.me(operation, { tasks: [key] });
    await alice.me(undo, { act }, { press: alice.orbit.press() });
    assert.deepEqual([alice.get(key).status, alice.get(key).archived], [before, false], operation.id);
  }
});
test("A8 amended #1949: acceptance covers exact values, even when the acceptor changed them", { tags: ["task.acceptance"] }, async () => {
  const { alice, key } = await two();
  await alice.me(submitTask, { tasks: [key] });
  await alice.finish([key]);
  await alice.me(updateTask, { tasks: [key], set: { title: "Print the book." } });
  assert.equal(judged(alice, key), "again");
});
test("A8: an agent's tag isn't refused because somebody else changed the priority", { tags: ["task.safe-write"] }, async () => {
  const { alice, bob, key, meet } = await two();
  const saw = bob.get(key).$.revision;
  await alice.me(updateTask, { tasks: [key], set: { priority: "high" } });
  await meet();
  await bob.agent(updateTask, { tasks: [key], set: { tags: { add: ["print"] } } }, { expect: saw });
  assert.deepEqual([bob.get(key).priority, bob.get(key).tags], ["high", ["print"]]);
});

test("A1: a person accepts a parent and what lies in review below it in one act, with one step to undo", { tags: ["task.acceptance"] }, async () => {
  const { alice, key } = await two({ subtasks: [{ title: "Pages" }, { title: "Cover" }] });
  const parts = [...alice.orbit.me.all(tasks)].filter((row: any) => row.parent === key).map((row: any) => row.key);
  await alice.agent(submitTask, { tasks: [key, ...parts], report: "All printed" }, { expect: [key, ...parts].map(id => alice.get(id).$.revision) });
  const { plan } = await alice.finish([key, ...parts], { dry: true });
  assert.match(plan.says.en, /Print the book, (Pages, Cover|Cover, Pages)/);
  const { act } = await alice.finish([key, ...parts], { plan: plan.seal });
  assert.deepEqual([key, ...parts].map(one => alice.get(one).status), ["done", "done", "done"]);
  assert.equal(alice.get(key).accepted, true);
  await alice.me(undo, { act }, { press: alice.orbit.press() });
  assert.deepEqual([key, ...parts].map(one => alice.get(one).status), ["in-review", "in-review", "in-review"]);
});

test("A1: what comes below while the person reads the plan is not accepted with it", async () => {
  const { alice, key } = await two();
  await alice.agent(submitTask, { tasks: [key] }, { expect: alice.get(key).$.revision });
  const { plan } = await alice.finish([key], { dry: true });
  await alice.agent(splitTask, { task: key, into: [{ title: "One more" }] });
  await assert.rejects(alice.finish([key], { plan: plan.seal }), only("open-below"));
});

test("an agent can reopen a canceled task without asking, and undo only its own change", async () => {
  const { alice, key } = await two();
  await alice.me(cancelTask, { tasks: [key] });
  const current = () => ({ expect: alice.get(key).$.revision });
  const { act } = await alice.agent(reopenTask, { tasks: [key] }, current());
  assert.equal(alice.get(key).status, "todo");
  await alice.agent(undo, { act }, current());
  assert.equal(alice.get(key).status, "canceled");
});

test("an agent can reopen a direct tick but cannot withdraw a person's acceptance, even after a later edit", async () => {
  const { alice, key } = await two();
  const current = () => ({ expect: alice.get(key).$.revision });
  await alice.finish([key]);
  assert.equal(alice.get(key).accepted, null);
  await alice.agent(reopenTask, { tasks: [key] }, current());
  assert.equal(alice.get(key).status, "todo");
  await alice.agent(submitTask, { tasks: [key] }, current());
  await alice.finish([key]);
  assert.equal(alice.get(key).accepted, true);
  await assert.rejects(alice.yes(reopenTask, { tasks: [key] }, "accepted", current()), only("person-only"));
  await alice.me(updateTask, { tasks: [key], set: { title: "Changed" } });
  await assert.rejects(alice.agent(reopenTask, { tasks: [key] }, current()), only("person-only"));
  assert.equal(alice.get(key).status, "done");
});

test("agents can cancel, archive, restore, and delete directly with Undo", async () => {
  const { alice, key } = await two();
  const { act: cancelAct } = await alice.agent(cancelTask, { tasks: [key], reason: "Not this year" }, { expect: alice.get(key).$.revision });
  assert.equal(alice.get(key).status, "canceled");
  await alice.agent(undo, { act: cancelAct }, { expect: alice.get(key).$.revision });
  assert.equal(alice.get(key).status, "todo");
  await alice.agent(archiveTask, { tasks: [key] }, { expect: alice.get(key).$.revision });
  assert.equal(alice.get(key).archived, true);
  await alice.agent(restoreTask, { tasks: [key] }, { expect: alice.get(key).$.revision });
  assert.equal(alice.get(key).archived, false);
  const delRev = alice.get(key).$.revision;
  await alice.agent(deleteTask, { tasks: [key] }, { expect: delRev });
  assert.equal(alice.get(key), undefined);
  await alice.agent(restoreTask, { tasks: [key] }, { expect: alice.orbit.store.table(tasks).revision(key) });
  assert.equal(alice.get(key).status, "todo");
});

test("N1: of a person and an agent who didn't know of each other the person counts, whichever is further along", async () => {
  for (const [byPerson, status] of [[(one: any, key: TaskKey) => one.me(updateTask, { tasks: [key], status: "in-progress", reason: "Page 9 is missing" }), "in-progress"], [(one: any, key: TaskKey) => one.me(cancelTask, { tasks: [key] }), "canceled"]] as const) {
    const { alice, bob, key, meet } = await two({ status: "backlog" });
    await byPerson(alice, key);
    for (let more = 0; more < 5; more++) await bob.agent(createTask, { title: `Something else ${more}` });
    await bob.agent(submitTask, { tasks: [key] }, { expect: bob.get(key).$.revision });
    await meet();
    for (const one of [alice, bob]) {
      assert.equal(one.get(key).status, status);
      assert.deepEqual(one.open(key).map((other: any) => [other.is, other.field, other.value]), [["other-value", "status", "in-review"]]);
    }
  }
});

test("two people: one accepts while the other sends back: every device shows the same one and offers the other", async () => {
  const { alice, bob, key, meet } = await two();
  await bob.me(submitTask, { tasks: [key] });
  await meet();
  await alice.finish([key]);
  await bob.me(updateTask, { tasks: [key], status: "in-progress", reason: "Page 9 is missing" });
  await meet();
  assert.equal(alice.get(key).status, bob.get(key).status);
  const both = [alice.get(key).status, ...alice.open(key).filter((one: any) => one.field === "status").map((one: any) => one.value)].sort();
  assert.deepEqual(both, ["done", "in-progress"]);
});

test("A8: title, description, due date and subtasks changed elsewhere ask for acceptance again; a tag, a person and the priority don't", async () => {
  for (const [change, wanted, kind] of [
    [(one: any, key: TaskKey) => one.me(updateTask, { tasks: [key], set: { title: "Print 200 copies" } }), "again"],
    [(one: any, key: TaskKey) => one.me(updateTask, { tasks: [key], set: { description: "Also the appendix" } }), "again"],
    [(one: any, key: TaskKey) => one.agent(updateTask, { tasks: [key], set: { due: "2027-02-01" } }, { expect: one.get(key).$.revision }), "again"],
    [(one: any, key: TaskKey) => one.agent(splitTask, { task: key, into: [{ title: "Appendix" }] }), "again", "child"],
    [(one: any, key: TaskKey) => one.me(updateTask, { tasks: [key], set: { tags: { add: ["print"] }, priority: "high" } }), "accepted"],
    [(one: any, key: TaskKey) => one.me(assignTask, { tasks: [key], add: [helper("gh-bob")] }), "accepted"],
  ] as const) for (const later of [false, true]) {
    const { alice, bob, key, meet } = await two();
    await bob.agent(submitTask, { tasks: [key] }, { expect: bob.get(key).$.revision });
    await meet();
    if (!later) await change(bob, key);
    await alice.finish([key]);
    if (later) {
      await meet();
      if (kind === "child") {
        await assert.rejects(change(bob, key), only("closed"));
        assert.equal(judged(bob, key), "accepted");
        continue;
      }
      await change(bob, key);
    }
    await meet();
    for (const one of [alice, bob]) assert.deepEqual([one.get(key).status, judged(one, key)], ["done", wanted]);
    if (wanted === "accepted") continue;
    await alice.finish([...alice.orbit.me.all(tasks)].map((task: Task) => task.key));
    await meet();
    for (const one of [alice, bob]) assert.equal(judged(one, key), "accepted", "accepted again, now with what changed");
  }
});

test("A2: who may change it stands in the first write; no device ever shows it open, and subtasks take it over", async () => {
  const { alice, bob, key, meet } = await two({ editing: "asker", assignees: [{ to: "person", person: "gh-bob" }], subtasks: [{ title: "Pages" }] });
  const { out } = await alice.yes(splitTask, { task: key, into: [{ title: "Cover" }] }, "split-locked");
  await meet();
  for (const row of bob.orbit.me.all(tasks)) assert.equal(row.editing, "asker", row.title);
  const lines = alice.device.disk.names().flatMap((name: string) => alice.device.disk.peek(name).split("\n")).filter((line: string) => line.includes('"made":true'));
  assert.ok(lines.length >= 2 && lines.every((line: string) => line.includes('"editing":"asker"')), "each line that makes a task holds its permission");
  await assert.rejects(bob.me(updateTask, { tasks: [key], set: { title: "Mine now" } }), only("not-allowed"));
  await assert.rejects(bob.me(updateTask, { tasks: out.tasks, set: { title: "Mine now" } }), only("not-allowed"));
  await bob.me(submitTask, { tasks: [key] });
  assert.equal(bob.get(key).status, "in-review", "who has it can still submit it");
});

test("A2: a named editor rests under only the asker and counts again with participants", async () => {
  const { alice, bob, key, meet } = await two({ editing: "participants", editors: ["gh-bob"] });
  await bob.me(updateTask, { tasks: [key], set: { priority: "high" } });
  await meet();
  await alice.me(setPermission, { tasks: [key], editing: "asker" });
  await meet();
  assert.deepEqual(bob.get(key).editors, ["gh-bob"]);
  await assert.rejects(bob.me(updateTask, { tasks: [key], set: { priority: "low" } }), only("not-allowed"));
});

test("A3, N2: whoever may edit one end ties two tasks; it stands there, counts once and goes from either end that holds it", { tags: ["task.related"] }, async () => {
  for (const first of ["task:1111111111111111", "task:zzzzzzzzzzzzzzzz"]) {
    const { alice, bob, key: closed, meet } = await two({ editing: "asker" });
    const { out: { tasks: [mine] } } = await bob.me(createTask, { title: `Bob's ${first}` });
    await bob.me(updateTask, { tasks: [mine], set: { related: { add: [closed] } } });
    await assert.rejects(bob.me(updateTask, { tasks: [closed], set: { related: { add: [mine] } } }), only("not-allowed"));
    await meet();
    await alice.me(updateTask, { tasks: [closed], set: { related: { add: [mine] } } });
    const pairs = new Set([...alice.orbit.me.all(tasks)].flatMap((row: any) => row.related.map((other: string) => [row.key, other].sort().join())));
    assert.equal(pairs.size, 1);
    await alice.me(updateTask, { tasks: [closed], set: { related: { remove: [mine] } } });
    await meet();
    for (const one of [alice, bob]) assert.deepEqual([one.get(closed).related, one.get(mine).related], [[], []]);
  }
});

test("N3: a new order here doesn't bring back what was removed there", { tags: ["task.list-merge"] }, async () => {
  const bobs = { to: "person", person: "gh-bob" } as never, chens = { to: "person", person: "gh-chen" } as never;
  const { alice, bob, key, meet } = await two({ assignees: [bobs, chens], prerequisites: ["decision:a", "decision:b", "decision:c"] });
  await alice.me(assignTask, { tasks: [key], remove: [bobs] });
  await alice.me(updateTask, { tasks: [key], set: { prerequisites: { remove: ["decision:b"] } } });
  await bob.me(updateTask, { tasks: [key], set: { prerequisites: { order: ["decision:c", "decision:b", "decision:a"] } } });
  await meet();
  for (const one of [alice, bob]) assert.deepEqual([one.get(key).assignees, one.get(key).prerequisites, one.open(key)], [[chens], ["decision:c", "decision:a"], []]);
});

test("N3: both additions stay in tags and editors; a task has one note in which it lives", { tags: ["task.list-merge"] }, async () => {
  const { alice, bob, key, meet } = await two({ editing: "participants", editors: ["gh-bob"] });
  await alice.me(updateTask, { tasks: [key], set: { tags: { add: ["print"] }, home: { file: "file:one", as: "line", at: "file:one/12", words: "Print the book" } } });
  await alice.me(setPermission, { tasks: [key], add: ["gh-chen"] });
  await bob.me(updateTask, { tasks: [key], set: { tags: { add: ["spring"] }, home: { file: "file:two", as: "note", at: "file:two", words: "" } } });
  await meet();
  for (const one of [alice, bob]) {
    const row = one.get(key);
    assert.deepEqual([[...row.tags].sort(), [...row.editors].sort()], [["print", "spring"], ["gh-bob", "gh-chen"]]);
    assert.deepEqual(one.open(key).map((it: any) => [it.is, it.field]), [["other-value", "home"]], "the other note is offered, never a second line");
  }
});

test("A8: two versions of a description: neither is lost; until the kernel joins them one is shown and the other offered", { tags: ["task.description"] }, async () => {
  const { alice, bob, key, meet } = await two({ description: "one\n\ntwo\n\nthree" });
  await alice.me(updateTask, { tasks: [key], set: { description: "ONE\n\ntwo\n\nthree" } });
  await bob.me(updateTask, { tasks: [key], set: { description: "one\n\ntwo\n\nTHREE" } });
  await meet();
  const { text, clashes } = await alice.device.world.finish(alice.orbit.me.text(tasks, key, "description")) as any;
  const all = [text, ...clashes.flatMap((one: any) => [one.mine, one.theirs])].join("\n");
  assert.ok(all.includes("ONE") && all.includes("THREE"), all);
  assert.ok(text === "ONE\n\ntwo\n\nTHREE" || alice.open(key).some((one: any) => one.is === "other-value" && one.field === "description"));
});

test("A11: the same tick told twice is one act; ticked, reopened and ticked again are two", async () => {
  const { alice, key } = await two();
  const tick = () => alice.agent(submitTask, { tasks: [key] }, { key: `line:${key}:${alice.get(key).$.revision}`, expect: alice.get(key).$.revision });
  const saw = alice.get(key).$.revision, first = await tick();
  const again = await alice.agent(submitTask, { tasks: [key] }, { key: `line:${key}:${saw}`, expect: saw });
  assert.deepEqual([again.act, again.again], [first.act, true]);
  await alice.me(updateTask, { tasks: [key], status: "in-progress" });
  const second = await tick();
  assert.ok(second.act && second.act !== first.act);
  assert.equal(alice.get(key).status, "in-review");
});

test("A11: one task is archived or its whole branch, whichever is named, and comes back", { tags: ["task.archive", "task.delete"] }, async () => {
  const { alice, key } = await two({ subtasks: [{ title: "Pages" }] });
  const part = [...alice.orbit.me.all(tasks)].find((row: any) => row.parent === key)!.key;
  await alice.me(archiveTask, { tasks: [key] });
  assert.deepEqual([alice.get(key).archived, alice.get(part).archived], [true, false]);
  await alice.me(archiveTask, { tasks: [part] });
  await alice.me(deleteTask, { tasks: [key, part] }, { expect: [key, part].map(id => alice.get(id).$.revision) });
  await alice.me(restoreTask, { tasks: [key, part] }, { expect: [key, part].map(id => alice.orbit.store.table(tasks).revision(id)) });
  assert.deepEqual([alice.get(key).archived, alice.get(part).archived], [true, true], "first out of the trash");
  await alice.me(restoreTask, { tasks: [key, part] }, { expect: [key, part].map(id => alice.get(id).$.revision) });
  assert.deepEqual([alice.get(key).archived, alice.get(part).archived], [false, false], "then out of the archive");
});

test("A8: an agent that read an older state is refused what changed since", { tags: ["task.safe-write"] }, async () => {
  const { alice, bob, key, meet } = await two();
  const saw = bob.get(key).$.revision;
  await alice.me(updateTask, { tasks: [key], set: { title: "Print 200 copies" } });
  await meet();
  await assert.rejects(bob.agent(updateTask, { tasks: [key], set: { title: "Print the book (draft)" } }, { expect: saw }), only("stale|changed"));
});

test("several tasks that are put below another in one act stand there in the order that was given, each with a rank of its own", async () => {
  const { alice, key } = await two(), make = async (title: string) => (await alice.me(createTask, { title })).out.tasks[0] as TaskKey, [first, second, third] = [await make("One"), await make("Two"), await make("Three")];
  await alice.me(moveTask, { tasks: [third, first, second], parent: key, rank: "n00000001H1" });
  const ranks = [third, first, second].map(one => alice.get(one).rank);
  assert.deepEqual([...ranks].sort(), ranks);
  assert.equal(new Set(ranks).size, 3);
  await assert.rejects(alice.me(moveTask, { tasks: [first], rank: "0" }), only("invalid"));
});

test("of several that were chosen, those that would be refused stay out with the reason of the refusal, and trying writes nothing", async () => {
  const { alice, bob, key, meet, world } = await two(), make = async (title: string) => (await alice.me(createTask, { title })).out.tasks[0] as TaskKey;
  const [closed, moved, above] = [await make("Closed"), await make("Changed"), await make("Above")];
  await alice.me(moveTask, { tasks: [key], parent: above });
  await meet();
  const seen = new Map([key, closed, moved, above].map(one => [one, alice.get(one).$.revision]));
  await alice.me(cancelTask, { tasks: [closed] });
  seen.set(closed, alice.get(closed).$.revision);
  await bob.me(updateTask, { tasks: [moved], status: "backlog" });
  await meet();
  const before = [key, closed, moved, above].map(one => alice.get(one).$.revision);
  const due = await world.finish(sift(alice.orbit.me, [key, closed, moved], one => act(updateTask, { tasks: [one], status: "in-progress" }, [seen.get(one)!])));
  assert.deepEqual([due.goes, due.left.map(({ one, why }) => [one, why.en.length > 0])], [[key], [[closed, true], [moved, true]]]);
  const below = await world.finish(sift(alice.orbit.me, [moved, above], one => act(moveTask, { tasks: [one], parent: key }, [alice.get(one).$.revision])));
  assert.deepEqual([below.goes, below.left.map(({ one, why }) => [one, why.en])], [[moved], [[above, moveTask.refuses.circle.en]]]);
  const done = await world.finish(sift(alice.orbit.me, [key, above], one => act(finishTask, { tasks: [one] }, [alice.get(one).$.revision])));
  assert.deepEqual([done.goes, done.left.map(({ one, why }) => [one, why.en])], [[key], [[above, finishTask.refuses["open-below"].en]]]);
  assert.deepEqual([key, closed, moved, above].map(one => alice.get(one).$.revision), before);
  const expect = done.goes.map(one => alice.get(one).$.revision);
  await assert.rejects(world.finish(alice.orbit.me.call(finishTask, { tasks: done.goes }, { expect })), only("person-only"));
  await world.finish(alice.orbit.me.call(finishTask, { tasks: done.goes }, { expect, press: alice.orbit.press() }));
  assert.equal(alice.get(key).status, "done");
});

test("task.default-due: createTask defaults to 7 days ahead and names the day; null, explicit day, setting 0/14, subtasks and checkbox lines follow the rule", { tags: ["task.create", "task.default-due"] }, async () => {
  const { alice, key, world } = await two(), today = localDay(world.now), week = addDays(today, 7);
  const plain = (await alice.me(createTask, { title: "Default week", subtasks: [{ title: "Sub default" }] })).out;
  assert.equal(plain.due, week);
  assert.equal(alice.get(plain.tasks[0]!).due, week);
  assert.equal(alice.get(plain.tasks[1]!).due, null);

  const byAgent = (await alice.agent(createTask, { title: "Agent default" })).out;
  assert.equal(byAgent.due, week);
  assert.equal(alice.get(byAgent.tasks[0]!).due, week);

  const cleared = (await alice.me(createTask, { title: "Explicit null", due: null })).out;
  assert.equal(cleared.due, null);
  assert.equal(alice.get(cleared.tasks[0]!).due, null);

  const chosen = (await alice.me(createTask, { title: "Explicit day", due: "2027-04-15" })).out;
  assert.equal(chosen.due, "2027-04-15");
  assert.equal(alice.get(chosen.tasks[0]!).due, "2027-04-15");

  const sub = (await alice.me(createTask, { title: "Under parent", parent: key })).out;
  assert.equal(sub.due, null);
  assert.equal(alice.get(sub.tasks[0]!).due, null);

  const split = (await alice.me(splitTask, { task: key, into: [{ title: "Split child" }] })).out;
  assert.equal(alice.get(split.tasks[0]!).due, null);

  const line = (await alice.me(createTask, { title: "From box", home: { as: "line", file: "file:notes1", at: "3", words: "- [ ] From box" } })).out;
  assert.equal(line.due, null);
  assert.equal(alice.get(line.tasks[0]!).due, null);

  await alice.me(updateSettings, { for: "person", set: { [defaultDue.id]: 14 } });
  const twoWeeks = (await alice.me(createTask, { title: "Two weeks" })).out;
  assert.equal(twoWeeks.due, addDays(today, 14));

  await alice.me(updateSettings, { for: "person", set: { [defaultDue.id]: 0 } });
  const none = (await alice.me(createTask, { title: "No default" })).out;
  assert.equal(none.due, null);
});
