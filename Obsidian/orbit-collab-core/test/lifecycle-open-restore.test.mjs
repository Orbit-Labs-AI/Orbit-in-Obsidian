import { it } from "node:test";
import assert from "node:assert/strict";

import { connect, decisionAbout, startDevice, taskAbout, threadOn, uuid, whileWaitingForSync } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Notes/plan.md", OTHER = "Notes/other.md", DECISION = uuid(1), TASK = uuid(2);
const files = { [PLAN]: "Plan\n", [OTHER]: "Other\n" };
const team = { members: ["alice", "bob", "maint"].map(id => ({ id })), admins: ["maint"] };
const partials = async device => (await device.service.scan()).counts["partial-operation"] || 0;

async function archive(t, paths = [PLAN]) {
  const alice = await startDevice(t, files, team), bob = await startDevice(t, files, { ...team, login: "bob" });
  const sync = connect(alice, bob);
  await alice.journal.mutate("decision", DECISION, decisionAbout(PLAN));
  const { operation } = await alice.service.apply({ action: "archive", paths });
  sync();
  await bob.settle();
  return { alice, bob, sync, operation, path: operation.documents.find(d => d.path === PLAN).to };
}

it("the archive owner's next start finishes another member's restore without rewriting it", async t => {
  const { alice, bob, sync, path, operation } = await archive(t);
  const { operations: [partial] } = await bob.service.restore({ path });
  assert.equal(partial.state, "partial");
  assert.equal(bob.service.facts().revived.get(operation.id)?.has("decision:" + DECISION) || false, false);
  assert.equal(await partials(bob), 1);
  assert.equal(bob.shows("decision", DECISION), false);
  sync();
  await alice.restart();
  assert.equal(alice.shows("decision", DECISION), true);
  assert.deepEqual(alice.service.operations().find(o => o.id === partial.id), partial);
  assert.equal(alice.service.operations().filter(o => o.action === "restore" && o.state === "applied").length, 1);
  assert.deepEqual(sync(), []);
  await bob.settle();
  await alice.settle();
  assert.deepEqual([await partials(alice), await partials(bob), bob.shows("decision", DECISION), alice.operations().length], [0, 0, true, 3]);
  assert.equal(alice.issues.has("lifecycle-partial"), false);
});

it("retry takes only the open step of the restored page, never the other page or a later flag", async t => {
  const { alice, bob, sync, path, operation } = await archive(t, [PLAN, OTHER]);
  const { operations: [partial] } = await bob.service.restore({ path });
  await assert.rejects(bob.service.retry(partial.id), /member who ran it|maintainer/);
  sync();
  await alice.journal.refresh();
  await alice.service.load();
  assert.deepEqual(alice.service.partials().map(o => o.id), [partial.id]);
  await alice.plugin.api.unarchive("decision", DECISION);
  await alice.plugin.api.archive("decision", DECISION, { expectedHeads: alice.journal.get("decision", DECISION).heads });
  const later = alice.journal.get("decision", DECISION).archived.flag;
  assert.notEqual(later, operation.items.find(i => i.kind === "decision").ref);
  const retried = await alice.service.retry(partial.id);
  assert.deepEqual([retried.state, retried.items.map(i => i.id), retried.documents.map(d => d.path)], ["applied", [DECISION], [PLAN]]);
  assert.equal(alice.journal.get("decision", DECISION).archived.flag, later);
  assert.deepEqual([alice.has(PLAN), alice.has(OTHER), await partials(alice)], [true, false, 0]);
  await alice.service.restore({ operation: operation.id });
  assert.equal(alice.journal.get("decision", DECISION).archived.flag, later);
});

it("a maintainer waits a day before taking over an open restore and can finish it without the owner", async t => {
  const { bob, path, operation } = await archive(t);
  await bob.service.restore({ path });
  const maint = await startDevice(t, Object.fromEntries(bob.paths().map(p => [p, bob.textOf(p)])), { ...team, login: "maint" });
  assert.equal(maint.shows("decision", DECISION), false);
  const key = "orbit-lifecycle-reverted:maint";
  assert.ok(maint.storage.get(key)?.[operation.id] > 0);
  maint.storage.set(key, { [operation.id]: Date.now() - 86400001 });
  await maint.settle();
  assert.deepEqual([maint.shows("decision", DECISION), await partials(maint)], [true, 0]);
});

it("repeated refusal writes no extra operation; a successful retry clears the issue and the finding", async t => {
  const { alice, bob, sync, path } = await archive(t);
  const { operations: [partial] } = await bob.service.restore({ path });
  const unarchive = alice.plugin.api.unarchive;
  alice.plugin.api.unarchive = async () => { throw new Error("Read only"); };
  sync();
  await alice.settle();
  await alice.settle();
  assert.deepEqual([alice.operations().length, await partials(alice), alice.issues.has("lifecycle-partial")], [2, 1, true]);
  await assert.rejects(alice.service.retry(partial.id), /Read only/);
  assert.equal(alice.operations().length, 2);
  alice.plugin.api.unarchive = unarchive;
  await alice.service.retry(partial.id);
  assert.deepEqual([alice.shows("decision", DECISION), await partials(alice), alice.issues.has("lifecycle-partial")], [true, 0, false]);
});

it("a retry stops when the account changes while waiting for sync, even to a maintainer", async t => {
  const { alice, bob, sync, path } = await archive(t);
  const { operations: [partial] } = await bob.service.restore({ path });
  sync();
  await alice.service.load();
  whileWaitingForSync(alice, () => alice.as("maint"));
  await assert.rejects(alice.service.retry(partial.id), /no longer signed in/);
  assert.equal(alice.shows("decision", DECISION), false);
});

it("when one receipt is still locked, a retry saves only the receipt it lifted and tries the rest later", async t => {
  const d = await startDevice(t, files), thread = uuid(3);
  await d.journal.mutate("decision", DECISION, decisionAbout(PLAN));
  await d.journal.mutate("comment", thread, threadOn(thread, PLAN));
  const { operation } = await d.service.apply({ action: "delete", paths: [PLAN], choices: { ["decision:" + DECISION]: "delete", ["comment:" + thread]: "delete" } });
  const restore = d.plugin.api.restore;
  d.plugin.api.restore = async () => { throw new Error("Read only"); };
  d.put(PLAN, files[PLAN]);
  await d.settle();
  const partial = d.service.partials()[0];
  assert.equal(partial.items.filter(i => !i.done).length, 2);
  const locked = operation.items.find(i => i.id === thread).ref;
  d.plugin.api.restore = async id => { if (id === locked) throw new Error("Still locked"); return restore(id); };
  await assert.rejects(d.service.retry(partial.id), /Still locked/);
  const progress = d.service.operations().find(o => o.action === "restore" && o.state === "applied");
  assert.deepEqual(progress.items.map(i => i.id), [DECISION]);
  assert.deepEqual([d.shows("decision", DECISION), d.shows("comment", thread), await partials(d)], [true, false, 1]);
  d.plugin.api.restore = restore;
  const last = await d.service.retry(partial.id);
  assert.deepEqual(last.items.map(i => i.id), [thread]);
  assert.deepEqual([d.shows("comment", thread), await partials(d)], [true, 0]);
});

it("an unrelated task edit survives a delayed restore without keeping the task archived", async t => {
  const device = await startDevice(t, files);
  await device.journal.mutate("task", TASK, taskAbout(PLAN));
  const { operation } = await device.service.apply({ action: "archive", paths: [PLAN] });
  await device.plugin.api.mutate("task", TASK, { title: "New title" });
  await device.service.restore({ operation: operation.id });
  const { archived, title } = device.journal.get("task", TASK).values;
  assert.deepEqual([archived, title], [false, "New title"]);
});

it("retry never exchanges an archived attachment for the file that took its place", async t => {
  const picture = "Attachments/chart.png";
  const device = await startDevice(t, { [PLAN]: "![[Attachments/chart.png]]\n", [picture]: "the original" });
  const { operation } = await device.service.apply({ action: "archive", paths: [PLAN] });
  const archived = operation.attachments[0].to;
  device.put(picture, "a different chart");
  const { operations: [partial] } = await device.service.restore({ operation: operation.id });
  assert.deepEqual([partial.state, partial.attachments[0].done], ["partial", false]);
  await assert.rejects(device.service.retry(partial.id), /chart.png/);
  assert.deepEqual([device.textOf(archived), device.textOf(picture)], ["the original", "a different chart"]);
  device.drop(picture);
  await device.service.retry(partial.id);
  assert.deepEqual([device.has(archived), device.textOf(picture), await partials(device)], [false, "the original", 0]);
});

it("an old retry cannot undo a later archive of the same task", async t => {
  const device = await startDevice(t, files);
  await device.journal.mutate("task", TASK, taskAbout(PLAN));
  const { operation } = await device.service.apply({ action: "archive", paths: [PLAN] });
  const mutate = device.plugin.api.mutate;
  device.plugin.api.mutate = async () => { throw new Error("Offline"); };
  const { operations: [partial] } = await device.service.restore({ operation: operation.id });
  assert.equal(partial.state, "partial");
  device.plugin.api.mutate = mutate;
  await mutate("task", TASK, { archived: false });
  await mutate("task", TASK, { archived: true });
  await device.service.retry(partial.id);
  assert.equal(device.journal.get("task", TASK).values.archived, true);
  assert.equal(await partials(device), 0);
});
