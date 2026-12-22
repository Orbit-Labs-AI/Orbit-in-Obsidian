import { it } from "node:test";
import assert from "node:assert/strict";

import { connect, decisionAbout, pageLink, pageWithId, startDevice, taskAbout, threadOn, uuid, whileWaitingForSync } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Notes/plan.md", OTHER = "Notes/other.md", DECISION = uuid(1), TASK = uuid(2);
const files = { [PLAN]: "Plan\n", [OTHER]: "Other\n" };
const team = { members: ["alice", "bob", "maint"].map(id => ({ id })), admins: ["maint"] };
const partials = async device => (await device.service.scan()).counts["partial-operation"] || 0;
const leaks = async device => (await device.service.scan()).counts.leak || 0;
const archiveAgain = async (device, path = PLAN) => (await device.service.apply({ action: "archive", paths: [path] })).operation;

async function archive(t, paths = [PLAN], { text = files[PLAN], links = [pageLink(PLAN)], git = null } = {}) {
  const start = { [PLAN]: text, [OTHER]: files[OTHER] }, alice = await startDevice(t, start, { ...team, git }), bob = await startDevice(t, start, { ...team, login: "bob" });
  const sync = connect(alice, bob);
  await alice.journal.mutate("decision", DECISION, decisionAbout(PLAN, { links }));
  const { operation } = await alice.service.apply({ action: "archive", paths });
  sync();
  await bob.settle();
  return { alice, bob, sync, operation, path: operation.documents.find(d => d.path === PLAN).to };
}

it("the menu explains each restore refusal once and says whose device will retry the outstanding decisions", async t => {
  const alice = await startDevice(t, files, team), bob = await startDevice(t, files, { ...team, login: "bob" });
  const sync = connect(alice, bob);
  for (let i = 1; i <= 4; i++) await alice.journal.mutate("decision", uuid(i), decisionAbout(PLAN));
  const operation = await archiveAgain(alice);
  sync();
  await bob.settle();
  const Plugin = bob.load("orbit-identity/src/plugin.js");
  t.mock.method(bob.load("orbit-collab-core/lifecycle-dialog.js"), "openRestoreDialog", async () => true);
  await Plugin.prototype.restoreFromMenu.call({ ensureReferencesStarted: async () => bob.service }, bob.file(operation.documents[0].to));
  assert.equal(bob.service.operations().find(o => o.action === "restore").errors.length, 4);
  const message = bob.notices.join("\n");
  assert.equal(message.split("You can restore only your own decisions.").length - 1, 1);
  assert.match(message, /@alice.*try again/);
});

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

it("after both task titles change, a delayed restore lifts only the archive it still owns", async t => {
  const device = await startDevice(t, files), other = uuid(3);
  for (const id of [TASK, other]) await device.journal.mutate("task", id, taskAbout(PLAN));
  const { operation } = await device.service.apply({ action: "archive", paths: [PLAN] });
  for (const archived of [false, true]) await device.plugin.api.mutate("task", other, { archived });
  for (const id of [TASK, other]) await device.plugin.api.mutate("task", id, { title: "New title" });
  await device.service.restore({ operation: operation.id });
  for (const id of [TASK, other]) {
    const { archived, title } = device.journal.get("task", id).values;
    assert.deepEqual([archived, title], [id === other, "New title"]);
  }
});

it("an archived picture whose place another file has comes back beside it, and the member reads where it is", async t => {
  const picture = "Attachments/chart.png";
  const device = await startDevice(t, { [PLAN]: "![[Attachments/chart.png]]\n", [picture]: "the original" });
  const { operation } = await device.service.apply({ action: "archive", paths: [PLAN] });
  device.put(picture, "a different chart");
  const { operations: [restored] } = await device.service.restore({ operation: operation.id });
  assert.deepEqual([restored.state, restored.attachments], ["applied", [{ path: "Attachments/chart 2.png", to: operation.attachments[0].to, choice: "archive", done: true }]]);
  assert.deepEqual([device.textOf("Attachments/chart 2.png"), device.textOf(picture), await partials(device)], ["the original", "a different chart", 0]);
  assert.match(device.notices.join(), /Attachments\/chart\.png is taken by another file, so what was archived from there is now Attachments\/chart 2\.png/);
});

it("an archived picture that is gone, or back by hand, leaves nothing to do, and one that was replaced stays in the archive", async t => {
  const picture = "Attachments/chart.png", files = { [PLAN]: "![[Attachments/chart.png]]\n", [picture]: "the original" };
  for (const [what, change, state, notice] of [
    ["gone", (device, at) => device.drop(at), "applied", /chart\.png is no longer in the archive, so it did not come back/],
    ["back by hand", (device, at) => device.vault.rename(device.file(at), picture), "applied", null],
    ["replaced", (device, at) => { device.drop(at); device.put(at, "another picture"); }, "partial", null],
  ]) {
    const device = await startDevice(t, files), { operation } = await device.service.apply({ action: "archive", paths: [PLAN] }), archived = operation.attachments[0].to;
    await change(device, archived);
    const left = device.textOf(archived), { operations: [restored] } = await device.service.restore({ operation: operation.id });
    assert.deepEqual([restored.state, device.textOf(archived), device.has(PLAN)], [state, left, true], what);
    if (notice) assert.match(device.notices.join(), notice, what); else assert.deepEqual(device.notices, [], what);
    if (what === "replaced") assert.match(restored.errors[0].error, /is not the file that was archived there/);
    assert.equal(await partials(device), what === "replaced" ? 1 : 0, what);
  }
});

it("an open step of a restore waits while its page is away again, and is finished when the page is back", async t => {
  const { alice, bob, sync, path } = await archive(t);
  await bob.service.restore({ path });
  const again = await bob.service.apply({ action: "archive", paths: [PLAN] });
  sync();
  await alice.settle();
  assert.deepEqual([alice.shows("decision", DECISION), await partials(alice), (await alice.service.scan()).counts.leak || 0], [false, 0, 0]);
  await bob.service.restore({ path: again.operation.documents[0].to });
  sync();
  await alice.settle();
  assert.deepEqual([alice.has(PLAN), alice.shows("decision", DECISION), await partials(alice)], [true, true, 0]);
});

it("an open step waits for its own page: the other page of the same restore does not stand in for it", async t => {
  const { alice, bob, sync, operation } = await archive(t, [PLAN, OTHER]);
  const { operations: [partial] } = await bob.service.restore({ operation: operation.id });
  assert.deepEqual([partial.state, partial.documents.length], ["partial", 2]);
  const second = await archiveAgain(bob);
  sync();
  await alice.restart();
  assert.deepEqual([alice.has(OTHER), alice.has(PLAN), alice.shows("decision", DECISION), await leaks(alice), await partials(alice)], [true, false, false, 0, 0]);
  await assert.rejects(alice.service.retry(partial.id), /Only an unfinished/);
  await bob.service.restore({ operation: second.id });
  sync();
  await alice.settle();
  assert.deepEqual([alice.has(PLAN), alice.shows("decision", DECISION), await partials(alice)], [true, true, 0]);
});

it("a decision of two pages comes back with the one that is still there", async t => {
  const { alice, bob, sync, operation } = await archive(t, [PLAN, OTHER], { links: [pageLink(PLAN), pageLink(OTHER)] });
  await bob.service.restore({ operation: operation.id });
  await archiveAgain(bob);
  sync();
  await alice.settle();
  assert.deepEqual([alice.has(PLAN), alice.shows("decision", DECISION), await leaks(alice), await partials(alice)], [false, true, 0, 0]);
});

it("an open step never goes to another page at the place of its page", async t => {
  const own = pageWithId(11, "Plan\n"), other = pageWithId(12, "Unrelated\n"), plain = "Unrelated\n";
  const leave = { "archived again": archiveAgain, deleted: device => device.service.apply({ action: "delete", paths: [PLAN] }), "deleted outside Orbit": device => device.drop(PLAN) };
  for (const [how, away, text, next] of [
    ["another ID after a second archive", "archived again", own, other], ["another ID after a deletion", "deleted", own, other], ["another ID, and nothing recorded", "deleted outside Orbit", own, other],
    ["no ID after a second archive", "archived again", files[PLAN], plain], ["no ID after a deletion", "deleted", files[PLAN], plain], ["the ID is gone after a second archive", "archived again", own, plain],
  ]) {
    const { alice, bob, sync, path } = await archive(t, [PLAN], { text });
    await bob.service.restore({ path });
    await leave[away](bob);
    bob.put(PLAN, next);
    sync();
    await alice.restart();
    assert.deepEqual([alice.textOf(PLAN), alice.shows("decision", DECISION), await partials(alice), alice.issues.has("lifecycle-partial")], [next, false, 0, false], how);
  }
});

it("an older record of a folder does not say whose step is open, so the step waits until every page of the folder is back", async t => {
  const { alice, bob, sync, operation } = await archive(t, ["Notes"]);
  await alice.service.writeOp({ ...operation, documents: [{ ...operation.documents[0], documentId: "" }], items: operation.items.filter(item => item.kind === "decision") });
  sync();
  await bob.settle();
  await bob.service.restore({ operation: operation.id, accept: ["plan.md", "other.md"].map(name => operation.documents[0].to + "/" + name) });
  const second = await archiveAgain(bob, OTHER);
  sync();
  await alice.settle();
  assert.deepEqual([alice.has(PLAN), alice.has(OTHER), alice.shows("decision", DECISION), await partials(alice)], [true, false, false, 0]);
  await bob.service.restore({ operation: second.id });
  sync();
  await alice.settle();
  assert.deepEqual([alice.has(OTHER), alice.shows("decision", DECISION), await partials(alice)], [true, true, 0]);
});

it("an open step follows its page to a new name, and does not take the next page of the old name for it", async t => {
  const git = { available: async () => true, head: async () => "a".repeat(40), isAncestor: async () => true, changes: async () => [] };
  for (const isArchived of [false, true]) {
    const device = await startDevice(t, files, { git }), { unarchive } = device.plugin.api;
    await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
    const { operation } = await device.service.apply({ action: "archive", paths: [PLAN] });
    device.plugin.api.unarchive = async () => { throw new Error("Read only"); };
    await device.service.restore({ operation: operation.id });
    device.plugin.api.unarchive = unarchive;
    await new Promise(resolve => setTimeout(resolve, 5));
    await device.vault.rename(device.file(PLAN), "Notes/better name.md");
    if (isArchived) await archiveAgain(device, "Notes/better name.md");
    device.put(PLAN, "Unrelated\n");
    device.service.waits.clear();
    await device.settle();
    assert.deepEqual([device.shows("decision", DECISION), await partials(device)], [!isArchived, 0], String(isArchived));
  }
});

it("a page that is replaced while Orbit waits for the sync to stop, or that the metadata cache still knows as the old one, gets nothing", async t => {
  const { alice, bob, sync, path } = await archive(t);
  await bob.service.restore({ path });
  sync();
  await alice.service.load();
  await archiveAgain(bob);
  bob.put(PLAN, "Unrelated\n");
  whileWaitingForSync(alice, sync);
  await alice.service.reconcile();
  assert.deepEqual([alice.textOf(PLAN), alice.shows("decision", DECISION), alice.operations()], ["Unrelated\n", false, ["archive:applied", "restore:partial", "archive:applied"]]);

  const cached = await archive(t, [PLAN], { text: pageWithId(11, "Plan\n") }), device = cached.alice, { metadataCache } = device.app, read = metadataCache.getFileCache;
  const { operations: [partial] } = await cached.bob.service.restore({ path: cached.path });
  cached.sync();
  const stale = read(device.file(PLAN));
  metadataCache.getFileCache = file => (file.path === PLAN ? stale : read(file));
  device.put(PLAN, pageWithId(12, "Unrelated\n"));
  await device.settle();
  await assert.rejects(device.service.retry(partial.id), /Only an unfinished/);
  metadataCache.getFileCache = read;
  await device.settle();
  assert.deepEqual([device.shows("decision", DECISION), await partials(device), device.operations().length], [false, 0, 2]);
});

it("a task that a later operation archived with its new page stays with it, although an older record does not say who archived it", async t => {
  const device = await startDevice(t, files), { mutate } = device.plugin.api;
  await device.journal.mutate("task", TASK, taskAbout(PLAN));
  const { operation } = await device.service.apply({ action: "archive", paths: [PLAN] });
  await device.service.writeOp({ ...operation, documents: operation.documents.map(entry => ({ ...entry, documentId: "" })), items: operation.items.filter(item => item.kind === "task").map(item => ({ ...item, ref: "" })) });
  device.plugin.api.mutate = async () => { throw new Error("Offline"); };
  const { operations: [partial] } = await device.service.restore({ operation: operation.id, accept: [operation.documents[0].to] });
  assert.equal(partial.state, "partial");
  device.plugin.api.mutate = mutate;
  await mutate("task", TASK, { archived: false, note: OTHER });
  const later = await archiveAgain(device, OTHER);
  await assert.rejects(device.service.retry(partial.id), /Only an unfinished/);
  assert.deepEqual([device.has(PLAN), device.journal.get("task", TASK).values.archived, await partials(device)], [true, true, 0]);
  await device.service.restore({ operation: later.id });
  assert.equal(device.journal.get("task", TASK).values.archived, false);
});

it("a step that cannot be finished does not stop Orbit Sync again at every new note", async t => {
  let pauses = 0;
  const sync = { async hold() { pauses += 1; return { async release() {} }; } };
  const device = await startDevice(t, files, { sync });
  await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
  const { operation } = await device.service.apply({ action: "archive", paths: [PLAN] }), { unarchive } = device.plugin.api;
  device.plugin.api.unarchive = async () => { throw new Error("Read only"); };
  await device.service.restore({ operation: operation.id });
  await device.settle();
  const before = pauses;
  assert.ok(before > 0);
  for (let number = 0; number < 5; number += 1) { device.put("Notes/new " + number + ".md", "new\n"); await device.settle(); }
  assert.equal(pauses, before);
  device.plugin.api.unarchive = unarchive;
  await device.service.retry(device.service.partials()[0].id);
  assert.deepEqual([device.shows("decision", DECISION), await partials(device)], [true, 0]);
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
