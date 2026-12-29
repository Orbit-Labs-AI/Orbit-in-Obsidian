import assert from "node:assert/strict";
import { test } from "node:test";
import { nameOfAssignee, steps, taskRights, tasks, type Assignee, type Task, type TaskAction, type TaskKey } from "../../../src/contracts/task.ts";
import { allows, assignments, eligible, mayChangeTask, stored, type GuardActor, type Held, type TaskRecordChange } from "../../../src/modules/task/rights.ts";
import { identities, acceptance, acceptorOf, concerns, heldOf, type Who } from "../../../src/shared/held.ts";

const agentOf = (person: string, agent = "alphaino"): Assignee => ({ to: "agent", person: person, agent: agent });
const personOf = (person: string): Assignee => ({ to: "person", person: person });
const held = (more: Partial<Held> = {}): Held => ({ askedBy: "gh-alice", acceptor: null, madeBy: "gh-alice", assignees: [], editing: null, editors: [], status: "todo", ...more });

test("A1: the asker is a fact; an unknown asker stays unknown and the maker accepts", () => {
  const asked = held({ askedBy: "gh-bob", madeBy: "gh-alice", assignees: [agentOf("gh-alice")] });
  assert.equal(acceptorOf(asked), "gh-bob");
  assert.equal(acceptorOf({ ...asked, acceptor: "gh-chen" }), "gh-chen");
  assert.equal(acceptorOf(held({ askedBy: null })), "gh-alice");
  assert.deepEqual(concerns({ ...asked, acceptance: "asked" }), ["gh-alice", "gh-bob"]);
  assert.deepEqual(Object.keys(tasks.fields).filter(name => /accept|asked/.test(name)), ["accepted", "askedBy", "acceptor"]);
});

test("2a.6, 2b.3: checks read the table, distinguishing the task, its destination, the action and state", () => {
  const task = held({ editing: "asker", acceptor: "gh-dan", editors: ["gh-chen"], assignees: [personOf("gh-bob")] });
  const may = (action: TaskAction, person: string, extra: Partial<Held> = {}) => allows(action, { person }, { ...task, ...extra });
  assert.deepEqual(["gh-alice", "gh-bob", "gh-chen"].map(who => may("update", who)), [true, false, false]);
  assert.equal(may("update", "gh-chen", { editing: "participants" }), true);
  for (const action of ["start", "submit"] as const) assert.equal(may(action, "gh-bob"), true);
  for (const action of ["update", "move", "attach", "finish", "permission", "put-off", "send-back", "acceptor", "archive"] as const)
    assert.equal(may(action, "gh-bob"), false, action);
  assert.equal(may("finish", "gh-dan"), true);
  assert.equal(may("start", "gh-dan"), false);
  assert.equal(may("send-back", "gh-dan", { status: "in-review" }), true);
  assert.equal(may("send-back", "gh-bob", { status: "in-review" }), false);
  assert.equal(may("unarchive", "gh-chen", { editing: "participants", archived: true }), true);
  assert.equal(may("restore", "gh-chen", { editing: "participants", deleted: true }), false);
  assert.equal(may("restore", "gh-alice", { deleted: true }), true);
  assert.equal(allows("giveBack", { person: "gh-bob" }, task, task.assignees), true);
  const actor = { person: "gh-alice", agent: "alphaino" };
  for (const [one, yes] of [[agentOf(actor.person), true], [agentOf(actor.person, "pi"), false], [personOf(actor.person), false], [agentOf("gh-bob"), false]] as const)
    assert.equal(allows("assign", actor, held({ assignees: [one] }), [one]), yes);
  for (const step of Object.values(steps)) assert.ok(Object.values(taskRights).some(rule => "id" in rule && rule.id === step.by.id && rule.from === step.from));
});

test("2a.2, 2b.2: three solo agents, two devices called me and one join", async () => {
  const alice = "gh-alice", mac = "mac", phone = "phone", ME = "me";
  const who: Who = (id, { device }) => id !== ME ? id : device === mac ? alice : null;
  const raw = ["a1", "a2", "a3"].map(agent => stored(agentOf(ME, agent), mac, id => id));
  assert.notEqual(nameOfAssignee(raw[0]!), nameOfAssignee(stored(agentOf(ME, "a1"), phone, id => id)));
  const wrote = (field: string) => ({ device: field === "editors" ? phone : mac });
  const current = assignments(raw, who, wrote);
  assert.deepEqual(current.visible, ["a1", "a2", "a3"].map(agent => agentOf(alice, agent)));
  assert.deepEqual(current.change(mac, [agentOf(alice, "a1")]), { add: [], remove: [] });
  assert.deepEqual(current.change(mac, [], [agentOf(alice, "a1")]).remove, [raw[0]]);
  const task = heldOf({ ...held(), $: { made: { by: { person: ME }, device: mac } }, askedBy: ME, editing: "asker", assignees: raw, editors: [ME] } as unknown as Task, who, wrote, nameOfAssignee);
  assert.deepEqual([task.askedBy, task.madeBy, task.editors, concerns({ ...task, acceptance: "asked" })], [alice, alice, [], [alice]]);
  for (const action of ["update", "delete", "permission", "acceptor"] as const) {
    assert.equal(allows(action, { person: alice }, task), true);
    assert.equal(allows(action, { person: "gh-bob" }, task), false);
  }
});

test("whose list: whoever has it, plus the acceptor while it is his turn", () => {
  const task = held({ assignees: [personOf("gh-bob")] });
  assert.deepEqual(concerns({ ...task, acceptance: null }), ["gh-bob"]);
  assert.deepEqual(concerns({ ...task, acceptance: "again" }), ["gh-bob", "gh-alice"]);
  assert.deepEqual(concerns({ ...held(), acceptance: null }), ["gh-alice"]);
  assert.deepEqual(concerns({ ...held(), acceptance: null, archived: true }), []);
});

test("A8, 2b.6: a later open descendant questions an acceptance, not a direct tick", () => {
  assert.equal(acceptance("done", true, []), "accepted");
  assert.equal(acceptance("done", true, [], true), "again");
  assert.equal(acceptance("done", null, [], true), null);
  assert.equal(acceptance("todo", true, ["title"]), null);
});

test("the maker can repair a missing asker without replacing a known one", () => {
  for (const action of ["permission", "acceptor", "update"] as const) {
    assert.ok(allows(action, { person: "gh-alice" }, held({ editing: "asker", askedBy: null })));
    assert.ok(!allows(action, { person: "gh-alice" }, held({ editing: "asker", askedBy: "gh-bob" })));
  }
});

test("undo can check who may judge a result independently of whether the task can be submitted now", () => {
  const done = held({ status: "done" });
  assert.ok(eligible("accept", { person: "gh-alice" }, done));
  assert.ok(!allows("accept", { person: "gh-alice" }, done));
  assert.ok(!eligible("accept", { person: "gh-alice", agent: "alpha" }, done));
});

test("team maintenance by itself gives no right to return work", () => {
  const review = held({ status: "in-review", submitted: { person: "gh-chen" } });
  assert.equal(allows("send-back", { person: "gh-bob", maintains: true }, review), false);
});

test("old, unknown and unnamed task authors confer no right, even when the ID is mine", () => {
  const who = identities("team", "alice", "mac");
  const here = { device: "mac" };
  assert.deepEqual([
    who("alice", here), who("alice", { ...here, old: {} }), who("unknown", here), who("", here),
    who("alice", { device: null }), who("me", { device: "uncredited" }), who("me", here),
  ], ["alice", null, null, null, null, null, "alice"]);
});

test("work-13: mayChangeTask refuses unauthorized delete/restore via undo or conflict and refuses restoring an open child under a closed or archived parent", () => {
  const mkTask = (key: TaskKey, more: Partial<Task> = {}, madeBy?: string): Task => ({
    key, title: key, description: { length: 0 }, status: "todo", priority: "none", start: null, due: null, estimate: null,
    parent: null, project: null, beforeMove: null, rank: "m", archived: false, tags: [], assignees: [], prerequisites: [], related: [], files: [],
    askedBy: madeBy ?? null, acceptor: null, accepted: null, editing: null, editors: [], home: null,
    $: { revision: "r", private: false, open: [], made: { act: "a.1", n: 1, device: "d1", ...(madeBy ? { by: { person: madeBy } } : {}) }, last: { act: "a.1", n: 1, device: "d1" } },
    ...more,
  } as unknown as Task);
  const alice: GuardActor = { person: "gh-alice", device: "d1", maintains: false, solo: false, now: 0, restores: false };
  const bob: GuardActor = { person: "gh-bob", device: "d2", maintains: false, solo: false, now: 0, restores: false };
  const bobAgent: GuardActor = { person: "gh-bob", agent: { id: "alpha" }, device: "d2", maintains: false, solo: false, now: 0, restores: false };
  const aliceSolo: GuardActor = { person: "gh-alice", device: "d1", maintains: true, solo: true, now: 0, restores: false };
  const T = mkTask("task:t" as TaskKey, { title: "Alice task" }, "gh-alice");
  const GP = mkTask("task:gp" as TaskKey, { title: "Parent GP", status: "done" }, "gh-bob");
  const GPArc = mkTask("task:gpa" as TaskKey, { title: "Archived GP", archived: true }, "gh-bob");
  const P = mkTask("task:p" as TaskKey, { title: "Child P", parent: GP.key }, "gh-alice");
  const PArc = mkTask("task:pa" as TaskKey, { title: "Child PA", parent: GPArc.key }, "gh-alice");
  const closedChild = mkTask("task:pc" as TaskKey, { title: "Done child", status: "done", parent: GP.key }, "gh-alice");
  const byKey = new Map<TaskKey, Task>([[T.key, T], [GP.key, GP], [GPArc.key, GPArc], [P.key, P], [PArc.key, PArc], [closedChild.key, closedChild]]);
  const wrote = () => ({ act: "a.1", n: 1, device: "d1" });
  const other = ((_: typeof tasks, key: TaskKey) => {
    const row = byKey.get(key);
    return row ? { before: row, wrote } : null;
  }) as TaskRecordChange["other"];

  assert.equal(mayChangeTask({ key: T.key, is: "delete", before: T, wrote, other }, bob).yes, false);
  assert.equal(mayChangeTask({ key: T.key, is: "delete", before: T, wrote, other }, alice).yes, true);
  assert.equal(mayChangeTask({ key: T.key, is: "restore", before: T, wrote, other }, bob).yes, false);
  assert.equal(mayChangeTask({ key: T.key, is: "restore", before: T, wrote, other }, bobAgent).yes, false);
  assert.equal(mayChangeTask({ key: T.key, is: "restore", before: T, wrote, other }, alice).yes, true);

  const belowDone = mayChangeTask({ key: P.key, is: "restore", before: P, wrote, other }, alice);
  assert.equal(belowDone.yes, false);
  if (!belowDone.yes) {
    assert.equal(belowDone.code, "parent-closed");
    assert.ok(belowDone.says.en.includes("Parent GP"));
  }
  const belowDoneSolo = mayChangeTask({ key: P.key, is: "restore", before: P, wrote, other }, aliceSolo);
  assert.equal(belowDoneSolo.yes, false);
  if (!belowDoneSolo.yes) {
    assert.equal(belowDoneSolo.code, "parent-closed");
    assert.equal(belowDoneSolo.says.en, "Reopen the parent “Parent GP” first.");
  }
  const belowArchived = mayChangeTask({ key: PArc.key, is: "restore", before: PArc, wrote, other }, alice);
  assert.equal(belowArchived.yes, false);
  if (!belowArchived.yes) assert.equal(belowArchived.code, "parent-archived");
  assert.equal(mayChangeTask({ key: closedChild.key, is: "restore", before: closedChild, wrote, other }, alice).yes, true);

  const imported = mkTask("task:old" as TaskKey, { title: "Imported", status: "in-review", editing: "asker" });
  assert.equal(mayChangeTask({ key: imported.key, is: "change", field: "title", old: "Imported", new: "X", before: imported, wrote: () => ({ act: "a.1", n: 1, device: null }), other }, bob).yes, false);
});

test("mayChangeTask treats closed-to-review and clearing accepted as reopen, and allows files on submit", async t => {
  const mkTask = (key: TaskKey, more: Partial<Task> = {}): Task => ({
    key, title: key, description: { length: 0 }, status: "todo", priority: "none", start: null, due: null, estimate: null,
    parent: null, project: null, beforeMove: null, rank: "m", archived: false, tags: [],
    assignees: [{ to: "person", person: "gh-bob" }, { to: "agent", person: "gh-bob", agent: "alpha" }],
    prerequisites: [], related: [], files: [],
    askedBy: "gh-alice", acceptor: null, accepted: null, editing: "asker", editors: [], home: null,
    $: { revision: "r", private: false, open: [], made: { act: "a.1", n: 1, device: "d1", by: { person: "gh-alice" } }, last: { act: "a.1", n: 1, device: "d1" } },
    ...more,
  } as unknown as Task);
  const wrote = () => ({ act: "a.1", n: 1, device: "d1", by: { person: "gh-alice" } });
  const other: TaskRecordChange["other"] = () => null;
  const alice: GuardActor = { person: "gh-alice", device: "d1", maintains: false, solo: false, now: 0, restores: false };
  const aliceAgent: GuardActor = { person: "gh-alice", agent: { id: "alpha" }, device: "d1", maintains: false, solo: false, now: 0, restores: false };
  const bob: GuardActor = { person: "gh-bob", device: "d2", maintains: false, solo: false, now: 0, restores: false };
  const bobAgent: GuardActor = { person: "gh-bob", agent: { id: "alpha" }, device: "d2", maintains: false, solo: false, now: 0, restores: false };
  const dan: GuardActor = { person: "gh-dan", device: "d3", maintains: false, solo: false, now: 0, restores: false };

  await t.test("done or canceled to in-review requires reopen, not submit", () => {
    for (const from of ["done", "canceled"] as const) {
      const closedRow = mkTask("task:c" as TaskKey, { status: from });
      for (const actor of [bob, bobAgent]) {
        assert.equal(mayChangeTask({ key: closedRow.key, is: "change", field: "status", old: from, new: "in-review", before: closedRow, wrote, other }, actor).yes, false);
      }
      assert.equal(mayChangeTask({ key: closedRow.key, is: "change", field: "status", old: from, new: "in-review", before: closedRow, wrote, other }, alice).yes, true);
    }
  });

  await t.test("only a person with edit rights can withdraw acceptance, including through Undo", () => {
    const acceptedRow = mkTask("task:a" as TaskKey, { status: "done", accepted: true });
    const withdraw = { key: acceptedRow.key, is: "change", field: "accepted", old: true, new: null, before: acceptedRow, wrote, other } as const;
    assert.equal(mayChangeTask(withdraw, alice).yes, true);
    for (const by of [aliceAgent, bob, bobAgent]) {
      assert.equal(mayChangeTask(withdraw, by).yes, false);
      assert.equal(mayChangeTask(withdraw, { ...by, restores: true }).yes, false);
    }
    assert.equal(mayChangeTask({ key: acceptedRow.key, is: "change", field: "accepted", old: null, new: true, before: acceptedRow, wrote, other }, aliceAgent).yes, false);
  });

  await t.test("files change is allowed for whoever may submit", () => {
    const openRow = mkTask("task:o" as TaskKey, { status: "in-progress" });
    assert.equal(mayChangeTask({ key: openRow.key, is: "change", field: "files", old: [], new: ["file:result"], before: openRow, wrote, other }, bob).yes, true);
    assert.equal(mayChangeTask({ key: openRow.key, is: "change", field: "files", old: [], new: ["file:result"], before: openRow, wrote, other }, bobAgent).yes, true);
    assert.equal(mayChangeTask({ key: openRow.key, is: "change", field: "files", old: [], new: ["file:result"], before: openRow, wrote, other }, dan).yes, false);
  });
});
