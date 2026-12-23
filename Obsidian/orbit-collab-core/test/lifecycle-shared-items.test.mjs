import { test } from "node:test";
import assert from "node:assert/strict";

import { connect, createHistory, cutAt, decisionAbout, pageLink, startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Plan/a.md", OTHER = "Other/b.md", ITEM = uuid(1), files = { [PLAN]: "alpha\n", [OTHER]: "beta\n" };
const members = ["alice", "bob", "maint"].map(id => ({ id, label: id })), team = { login: "alice", admins: ["maint"], members };
const both = { links: [pageLink(PLAN), pageLink(OTHER)] };
const makes = {
  "a decision": async device => { await device.journal.mutate("decision", ITEM, decisionAbout("", both)); return { key: "decision:" + ITEM, isActive: at => at.shows("decision", ITEM) }; },
  "a task": async device => { const { id } = await device.workspace.createTask({ title: "Prepare it", assignees: ["alice"], links: [PLAN, OTHER] }); return { id, key: "task:" + id, isActive: at => at.service.recordState("task", id) === null }; },
};
const take = async (device, action, path, choices = {}) => (await device.service.apply({ action, paths: [path], choices })).operation;
const restored = device => device.service.operations().filter(operation => operation.action === "restore").map(({ state, documents, items, restores }) => ({ state, pages: documents.map(({ path }) => path), items: items.map(({ kind, id }) => kind + ":" + id), restores }));

async function twoArchived(t, make, options = {}) {
  const device = await startDevice(t, files, { ...team, ...options }), item = await makes[make](device);
  const first = await take(device, "archive", PLAN), isActiveWithout = item.isActive(device), second = await take(device, "archive", OTHER);
  assert.deepEqual([isActiveWithout, item.isActive(device)], [true, false], "it goes with its last page");
  return { device, first, second, ...item };
}

for (const make of Object.keys(makes)) test(make + " of two archived pages is active again with the first of them that is restored, whichever it is, and the other one stays in the archive", async t => {
  for (const [back, away] of [[PLAN, OTHER], [OTHER, PLAN]]) {
    const { device, second, key, isActive } = await twoArchived(t, make);
    const preview = await device.service.restore({ path: back, dryRun: true });
    assert.deepEqual(preview.items.map(({ kind, id }) => kind + ":" + id), [key], "the dialog names it");
    await device.service.restore({ path: back });
    assert.deepEqual([device.has(back), device.has(away), isActive(device)], [true, false, true], back);
    const { state, pages, restores } = restored(device).at(-1);
    assert.deepEqual([state, pages, restores], ["applied", [back], [second.id]]);
    const count = restored(device).length;
    await device.restart();
    await device.settle();
    assert.deepEqual([isActive(device), restored(device).length], [true, count], "and it is recorded once");
    await device.service.restore({ path: away });
    assert.deepEqual([device.has(away), isActive(device), device.operations().filter(state => state.endsWith("partial"))], [true, true, []]);
  }
});

const AWAY = "Archive/" + PLAN, unrecorded = {
  "archive and is dragged out again": {
    leave: async (device, history) => {
      for (const folder of ["Archive", "Archive/Plan"]) await device.vault.createFolder(folder);
      await device.vault.rename(device.file(PLAN), AWAY);
      history.commit([["R", AWAY, files[PLAN], PLAN]]);
    },
    comeBack: device => device.vault.rename(device.file(AWAY), PLAN),
  },
  "trash and is put back": {
    leave: async (device, history) => { await device.vault.trash(device.file(PLAN), true); history.commit([["D", PLAN, files[PLAN]]]); },
    comeBack: async (device, history) => { device.put(PLAN, files[PLAN]); history.commit([["A", PLAN, files[PLAN]]]); },
  },
};
for (const [way, { leave, comeBack }] of Object.entries(unrecorded)) test("a decision comes back with a page that went without a dialog, because it had the other page then, to the " + way, async t => {
  const history = createHistory();
  history.commit([["A", PLAN, files[PLAN]], ["A", OTHER, files[OTHER]]]);
  const device = await startDevice(t, files, { ...team, git: history.git }), { isActive } = await makes["a decision"](device);
  await leave(device, history);
  await device.settle();
  await take(device, "archive", OTHER);
  assert.equal(isActive(device), false);
  await comeBack(device, history);
  await device.settle();
  assert.deepEqual([isActive(device), device.has(OTHER), restored(device).length], [true, false, 1]);
});

test("a subtask that was archived with its task comes back with it", async t => {
  const device = await startDevice(t, files, team), { id, isActive } = await makes["a task"](device);
  const child = await device.workspace.createTask({ title: "A part of it", assignees: ["alice"], parentId: id }), childIsActive = () => device.service.recordState("task", child.id) === null;
  await take(device, "archive", PLAN);
  await take(device, "archive", OTHER);
  assert.deepEqual([isActive(device), childIsActive()], [false, false]);
  await device.service.restore({ path: PLAN });
  assert.deepEqual([isActive(device), childIsActive()], [true, true]);
});

test("a colleague who restores the first page brings the task back at once, and the decision once its owner's device has seen it", async t => {
  for (const make of ["a task", "a decision"]) {
    const alice = await startDevice(t, files, team), bob = await startDevice(t, files, { ...team, login: "bob" }), sync = connect(alice, bob), { isActive } = await makes[make](alice);
    await take(alice, "archive", PLAN);
    await take(alice, "archive", OTHER);
    sync();
    await bob.settle();
    await bob.service.restore({ path: PLAN });
    assert.equal(isActive(bob), make !== "a decision", make);
    sync();
    await alice.settle();
    sync();
    await bob.settle();
    assert.deepEqual([isActive(alice), isActive(bob), await alice.service.partials().length], [true, true, 0], make);
  }
});

test("a decision that a member chose to delete with the last page stays deleted until that page is back", async t => {
  const device = await startDevice(t, files, team), { key, isActive } = await makes["a decision"](device);
  await take(device, "delete", PLAN);
  const second = await take(device, "delete", OTHER, { [key]: "delete" });
  device.put(PLAN, files[PLAN]);
  await device.settle();
  assert.deepEqual([device.journal.get("decision", ITEM), restored(device).some(({ restores }) => restores.includes(second.id))], [null, false]);
  device.put(OTHER, files[OTHER]);
  await device.settle();
  assert.equal(isActive(device), true);
});

test("a new page at the place of the first one brings nothing back, the page itself does", async t => {
  const { device, isActive } = await (async () => {
    const start = await startDevice(t, files, team), item = await makes["a decision"](start);
    await take(start, "delete", PLAN);
    await take(start, "delete", OTHER);
    return { device: start, ...item };
  })();
  device.put(PLAN, "somebody else's words\n");
  await device.settle();
  assert.deepEqual([isActive(device), restored(device)], [false, []]);
  device.drop(PLAN);
  device.put(PLAN, files[PLAN]);
  await device.settle();
  assert.equal(isActive(device), true);
});

test("a closed decision comes back with the first page also after the journal has packed it", async t => {
  const device = await startDevice(t, files, team), { key, isActive } = await makes["a decision"](device);
  await device.journal.mutate("ballot", ITEM + "--alice", { decisionId: ITEM, choices: ["a"], otherText: "", withdrawn: false });
  await device.plugin.api.mutate("decision", ITEM, { status: "closed", outcome: "a" });
  const { to } = (await take(device, "archive", PLAN)).documents[0];
  await take(device, "archive", OTHER);
  await device.journal.compact({ now: Date.now() + 9 * 86400000, force: true });
  await device.restart();
  assert.ok(device.journal.isCold("decision", ITEM));
  assert.deepEqual((await device.service.restore({ path: to, dryRun: true })).items.map(({ kind, id }) => kind + ":" + id), [key]);
  await device.restart();
  await device.service.restore({ path: to });
  await device.journal.thaw({ keys: ["decision/" + ITEM] });
  assert.equal(isActive(device), true);
});

test("Orbit's next start brings the decision back when Obsidian quits right after the first page", async t => {
  const { device, isActive, first } = await twoArchived(t, "a decision");
  await cutAt(device, { op: "move", path: first.documents[0].to, stage: "after" }, () => device.service.restore({ path: PLAN }));
  await device.restart();
  await device.settle();
  assert.deepEqual([device.has(PLAN), device.has(OTHER), isActive(device)], [true, false, true]);
});

test("a decision that was kept without its pages needs nothing when one of them comes back", async t => {
  const device = await startDevice(t, files, team), { key, isActive } = await makes["a decision"](device);
  await take(device, "archive", PLAN);
  await take(device, "archive", OTHER, { [key]: "keep" });
  await device.service.restore({ path: PLAN });
  assert.deepEqual([device.service.recordState("decision", ITEM).state, isActive(device), restored(device).length], ["kept", true, 1]);
});

for (const make of Object.keys(makes)) for (const isRestoreFirst of [false, true]) test(make + " is active on both devices when one member archives its last page and another restores the first, " + (isRestoreFirst ? "the restore" : "the archive") + " first", async t => {
  const alice = await startDevice(t, files, team), bob = await startDevice(t, files, { ...team, login: "bob" }), sync = connect(alice, bob), { isActive } = await makes[make](alice);
  await take(alice, "archive", PLAN);
  sync();
  await bob.settle();
  const steps = [() => take(alice, "archive", OTHER), () => bob.service.restore({ path: PLAN })];
  for (const step of isRestoreFirst ? steps.reverse() : steps) await step();
  for (let turn = 0; turn < 3; turn += 1) { sync(); await alice.settle(); await bob.settle(); }
  assert.deepEqual([alice, bob].map(device => [device.has(PLAN), device.has(OTHER), isActive(device)]), [[true, false, true], [true, false, true]]);
});

test("an item comes back with its first page also when another page has the old place and the first one goes beside it", async t => {
  for (const make of Object.keys(makes)) {
    const { device, first, isActive } = await twoArchived(t, make);
    device.put(PLAN, "somebody else's words\n");
    await device.settle();
    const isActiveWithout = isActive(device);
    await device.service.restore({ path: first.documents[0].to });
    assert.deepEqual([isActiveWithout, device.textOf("Plan/a 2.md"), device.textOf(PLAN), isActive(device)], [false, files[PLAN], "somebody else's words\n", true], make);
  }
});

test("a page that is dragged out of the archive brings back what went with it also when a task it shares was archived once more with its other page", async t => {
  const picture = "Assets/a.png", pages = { [PLAN]: "alpha ![[" + picture + "]]\n", [OTHER]: files[OTHER], [picture]: "picture\n" };
  const alice = await startDevice(t, pages, team), bob = await startDevice(t, pages, { ...team, login: "bob" }), sync = connect(alice, bob);
  const exchange = async () => { for (let turn = 0; turn < 3; turn += 1) { sync(); await alice.settle(); await bob.settle(); } };
  const { isActive } = await makes["a task"](alice), sees = () => [alice.has(picture), alice.shows("decision", ITEM), isActive(alice)];
  await alice.journal.mutate("decision", ITEM, decisionAbout(PLAN));
  await exchange();
  await take(bob, "archive", OTHER);
  await exchange();
  const { to } = (await take(alice, "archive", PLAN, { ["attachment:" + picture]: "archive" })).documents[0];
  await exchange();
  await bob.service.restore({ path: OTHER });
  await exchange();
  await take(bob, "archive", OTHER);
  await exchange();
  assert.deepEqual(sees(), [false, false, false]);
  await bob.vault.rename(bob.file(to), PLAN);
  await bob.settle();
  await exchange();
  assert.deepEqual([...sees(), alice.has(OTHER)], [true, true, true, false]);
});

const NEIGHBOUR = "Plan/c.md", folder = { ...files, [NEIGHBOUR]: "gamma\n" };
const removed = async (device, history, minute) => { await device.vault.trash(device.file(PLAN), true); history.commit([["D", PLAN, files[PLAN]]], { minute }); await device.settle(); };
const awayAndBack = async (device, history, path, page) => {
  const { to } = (await take(device, "archive", path)).documents.find(document => document.path === page);
  history.commit([["R", to, folder[page], page]], { minute: -40 });
  await device.settle();
  await device.service.restore({ path });
  history.commit([["R", page, folder[page], to]], { minute: 1 });
  await device.settle();
};
const restoredBefore = {
  "the page before it was restored once": async (device, history) => { await awayAndBack(device, history, PLAN, PLAN); await makes["a decision"](device); await removed(device, history, 2); },
  "its folder was restored once, when the page before it was already deleted": async (device, history) => { await makes["a decision"](device); await removed(device, history, -50); await awayAndBack(device, history, "Plan", NEIGHBOUR); },
};
for (const [when, prepare] of Object.entries(restoredBefore)) test("a new page brings back nothing that belonged to the page before it, also when " + when, async t => {
  const history = createHistory();
  history.commit(Object.entries(folder).map(([path, text]) => ["A", path, text]), { minute: -60 });
  const device = await startDevice(t, folder, { ...team, git: history.git });
  await prepare(device, history);
  await take(device, "archive", OTHER);
  const count = restored(device).length;
  assert.equal(device.shows("decision", ITEM), false);
  device.put(PLAN, "somebody else's words\n");
  await device.settle();
  assert.deepEqual([device.shows("decision", ITEM), restored(device).length], [false, count], "before the new page is committed");
  history.commit([["A", PLAN, "somebody else's words\n"]], { minute: 3 });
  await device.settle();
  assert.deepEqual([device.shows("decision", ITEM), restored(device).length], [false, count], "and after");
});

test("a decision comes back when a colleague had restored its first page just before the last one was archived elsewhere", async t => {
  const history = createHistory(), options = { ...team, git: history.git };
  history.commit(Object.entries(files).map(([path, text]) => ["A", path, text]), { minute: -60 });
  const alice = await startDevice(t, files, options), bob = await startDevice(t, files, { ...options, login: "bob" }), sync = connect(alice, bob), { isActive } = await makes["a decision"](alice);
  const { to } = (await take(alice, "archive", PLAN)).documents[0];
  history.commit([["R", to, files[PLAN], PLAN]], { minute: -40 });
  sync();
  await bob.settle();
  await bob.service.restore({ path: PLAN });
  await take(alice, "archive", OTHER);
  assert.equal(isActive(alice), false);
  history.commit([["R", PLAN, files[PLAN], to]], { login: "bob", minute: 1 });
  sync();
  await alice.settle();
  assert.deepEqual([isActive(alice), alice.has(PLAN), alice.has(OTHER)], [true, true, false]);
});

test("a decision comes back with a page of a folder that a colleague restored, also when that page was rewritten before its commit", async t => {
  const history = createHistory(), options = { ...team, git: history.git }, words = "quite other words\n";
  history.commit(Object.entries(folder).map(([path, text]) => ["A", path, text]), { minute: -60 });
  const alice = await startDevice(t, folder, options), bob = await startDevice(t, folder, { ...options, login: "bob" }), sync = connect(alice, bob), { isActive } = await makes["a decision"](alice);
  const { documents } = await take(alice, "archive", "Plan"), to = page => documents.find(({ path }) => path === page).to;
  history.commit([PLAN, NEIGHBOUR].map(page => ["R", to(page), folder[page], page]), { minute: -40 });
  sync();
  await bob.settle();
  await bob.service.restore({ path: "Plan" });
  await bob.vault.modify(bob.file(PLAN), words);
  await take(alice, "archive", OTHER);
  assert.equal(isActive(alice), false);
  history.commit([["R", NEIGHBOUR, folder[NEIGHBOUR], to(NEIGHBOUR)], ["D", to(PLAN), folder[PLAN]], ["A", PLAN, words]], { login: "bob", minute: 1 });
  sync();
  await alice.settle();
  assert.deepEqual([isActive(alice), alice.textOf(PLAN), alice.has(OTHER)], [true, words, false]);
});
