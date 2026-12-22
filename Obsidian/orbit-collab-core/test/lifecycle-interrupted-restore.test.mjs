import { test } from "node:test";
import assert from "node:assert/strict";

import { connect, cutAt, decisionAbout, startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Notes/plan.md", OTHER = "Notes/other.md", DECISION = uuid(1), OF_OTHER = uuid(2), files = { [PLAN]: "plan\n", [OTHER]: "other\n" };
const members = ["alice", "bob"].map(id => ({ id })), isRecord = file => file.includes("log/lifecycle/") && file.endsWith(".json");
const shown = device => [DECISION, OF_OTHER].map(id => device.shows("decision", id));
const statesOf = device => device.paths().filter(isRecord).map(file => JSON.parse(device.textOf(file))).map(({ action, state, actor }) => [action, state, actor].join(":")).sort();

async function archivedByAlice(t, options = {}) {
  const alice = await startDevice(t, files, { members }), bob = await startDevice(t, files, { members, login: "bob", ...options }), sync = connect(alice, bob);
  await alice.journal.mutate("decision", DECISION, decisionAbout(PLAN));
  await alice.journal.mutate("decision", OF_OTHER, decisionAbout(OTHER));
  const { operation } = await alice.service.apply({ action: "archive", paths: [PLAN, OTHER] });
  sync();
  await bob.settle();
  return { alice, bob, sync, operation, archived: operation.documents.map(({ to }) => to) };
}

for (const [first, stage] of [[0, "before"], [0, "after"], [1, "before"], [1, "after"]]) test("a restore of another member's pages that ends " + stage + " the move of page " + (first + 1) + " goes on at the next start and leaves one record", async t => {
  const { alice, bob, sync, operation, archived } = await archivedByAlice(t);
  await cutAt(bob, { op: "move", path: archived[first], stage }, () => bob.service.restore({ operation: operation.id }));
  await bob.restart();
  await bob.settle();
  assert.deepEqual([bob.textOf(PLAN), bob.textOf(OTHER), bob.paths("Archive/")], ["plan\n", "other\n", []]);
  assert.deepEqual(statesOf(bob), ["archive:applied:alice", "restore:partial:bob"], "only Alice may bring her decisions back");
  sync();
  await alice.settle();
  assert.deepEqual([shown(alice), alice.service.partials().length], [[true, true], 0]);
});

test("an interrupted restore keeps to what the member confirmed: a page changed in the archive comes back when it was accepted, one changed since does not", async t => {
  for (const changedSince of [false, true]) {
    const { bob, operation, archived } = await archivedByAlice(t);
    bob.put(archived[1], "other, corrected in the archive\n");
    await cutAt(bob, { op: "move", path: archived[0], stage: "after" }, () => bob.service.restore({ operation: operation.id, accept: [archived[1]] }));
    if (changedSince) bob.put(archived[1], "something else\n");
    await bob.restart();
    assert.deepEqual([bob.textOf(PLAN), bob.textOf(OTHER), bob.textOf(archived[1])], changedSince ? ["plan\n", null, "something else\n"] : ["plan\n", "other, corrected in the archive\n", null]);
    assert.equal(bob.notices.length, changedSince ? 1 : 0);
    if (changedSince) assert.match(bob.notices[0], /went on with an interrupted restore, but not everything came back: .*other\.md changed since/);
  }
});

test("a page that an interrupted restore had put beside another file is found there again", async t => {
  const { bob, operation, archived } = await archivedByAlice(t);
  bob.put(PLAN, "a new plan\n");
  await cutAt(bob, { op: "move", path: archived[1], stage: "before" }, () => bob.service.restore({ operation: operation.id }));
  assert.equal(bob.textOf("Notes/plan 2.md"), "plan\n");
  await bob.restart();
  const restore = bob.service.operations().at(-1);
  assert.deepEqual(restore.documents.map(({ path, to }) => [path, to]), [[PLAN, "Notes/plan 2.md"], [OTHER, ""]]);
  assert.deepEqual([bob.textOf(PLAN), bob.textOf(OTHER), bob.paths("Archive/")], ["a new plan\n", "other\n", []]);
});

test("an interrupted restore moves nothing for another account; what is back is recorded, and the rest stays in the archive", async t => {
  const { alice, bob, sync, operation, archived } = await archivedByAlice(t);
  await cutAt(bob, { op: "move", path: archived[0], stage: "after" }, () => bob.service.restore({ operation: operation.id }));
  bob.as("carol");
  await bob.restart();
  assert.deepEqual([bob.textOf(PLAN), bob.has(OTHER), bob.has(archived[1])], ["plan\n", false, true]);
  assert.deepEqual(statesOf(bob), ["archive:applied:alice", "restore:partial:bob"]);
  assert.match(bob.notices.join(), /interrupted restore by @bob was not finished, because another account is signed in/);
  sync();
  await alice.settle();
  assert.deepEqual([shown(alice), alice.service.restorable(archived[1])], [[true, false], true]);
});

test("a restore that ended before anything moved, and whose pages somebody else has restored since, leaves no trace", async t => {
  const { alice, bob, sync, operation, archived } = await archivedByAlice(t);
  await cutAt(bob, { op: "move", path: archived[0], stage: "before" }, () => bob.service.restore({ operation: operation.id }));
  await alice.service.restore({ operation: operation.id });
  sync();
  await bob.restart();
  assert.deepEqual(statesOf(bob), ["archive:applied:alice", "restore:applied:alice", "restore:rolled-back:bob"]);
  assert.deepEqual([bob.textOf(PLAN), bob.textOf(OTHER), bob.notices], ["plan\n", "other\n", []]);
});
