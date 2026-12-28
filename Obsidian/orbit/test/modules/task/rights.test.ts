import assert from "node:assert/strict";
import { test } from "node:test";
import { nameOfAssignee, steps, taskRights, tasks, type Assignee, type Task, type TaskAction } from "../../../src/contracts/task.ts";
import { allows, assignments, eligible, stored, type Held } from "../../../src/modules/task/rights.ts";
import { acceptance, acceptorOf, concerns, heldOf, type Who } from "../../../src/shared/held.ts";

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
