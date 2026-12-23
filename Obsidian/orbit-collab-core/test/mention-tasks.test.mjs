import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { connect, startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const require = createRequire(import.meta.url);
const { mergeTaskNotes } = require("../../orbit-core/collab/task-note-merge.js");
const { mergeNote, mergeText, matches } = require("../../orbit-sync/src/merge.js");
const { appendTask, parsePersonalTasks, syncComments, updatePersonalTask } = require("../../orbit-core/collab/personal-tasks.js");
const { stableId } = require("../../orbit-core/markdown/markdown.js");

const PLAN = "Notes/plan.md", ASK = "@alice @bob please prepare the slides", MEMBERS = ["alice", "bob", "carol", "dora"].map(id => ({ id }));
const noteOf = login => `团队/成员与分工/${login} (@${login})/任务与待办.md`;
const plan = text => ({ [PLAN]: `# Plan\n\n${text}\n` });
const mentionOn = device => device.workspace.list().find(r => r.nativeKind === "mention");
const convert = (device, values) => device.workspace.promote(mentionOn(device).id, values);
const made = device => device.workspace.list().filter(r => r.values.sourceId).map(r => [r.source.path, r.values.title]).sort();
const tasksIn = (device, login) => parsePersonalTasks(device.textOf(noteOf(login)))?.tasks || [];
const scanned = async (...devices) => { for (const device of devices) await device.workspace.scan(); };
const heldBy = device => device.workspace.setAside().map(entry => [entry.path, entry.stage]);

async function team(t, files, logins) {
  const devices = [];
  for (const [n, login] of logins.entries()) devices.push(await startDevice(t, files, { login, device: `${login}-${n}`, members: MEMBERS }));
  return { devices, sync: connect(...devices) };
}
async function canWorkOn(device, login) {
  const task = await device.workspace.createTask({ title: `Next task for ${login}`, assignees: [login] });
  assert.equal(task.source.path, noteOf(login));
  await device.workspace.updateTask(task.id, { status: "in-progress" }, { expectedHeads: device.workspace.get(task.id).heads });
}

for (const [name, text, logins] of [
  ["two members", ASK, ["alice", "bob"]],
  ["three members", "@alice @bob @carol please prepare the slides", ["alice", "bob", "carol"]],
  ["two members, of an ask that comes back every week,", "- [ ] @alice @bob send the numbers 🔁 every week 📅 2026-12-28\n- @alice @bob check them 🔁 every week", ["alice", "bob"]],
]) test(`${name} who convert one mention while they are offline get a task each, and every task note stays open for work`, async t => {
  const { devices, sync } = await team(t, plan(text), logins), mention = mentionOn(devices[0]).id;
  for (const device of devices) assert.equal((await convert(device)).source.path, noteOf(device.login));
  sync();
  await scanned(...devices);
  for (const device of devices) {
    assert.deepEqual(heldBy(device), []);
    assert.deepEqual(made(device).map(([path]) => path), logins.map(noteOf));
    assert.equal(device.workspace.query({ member: device.login, kind: "mention" }).length, 0, "the mention is dealt with for everybody");
    assert.equal((await convert(device).catch(error => error)).values?.sourceId, mention, "converting once more opens a task that is there");
    assert.equal(made(device).length, logins.length);
    for (const login of logins) await canWorkOn(device, login);
  }
  const [own, other] = logins.slice(0, 2).map(login => devices[0].workspace.list().find(r => r.values.sourceId && r.source.path === noteOf(login)));
  await devices[0].workspace.updateTask(own.id, { status: "in-progress" }, { expectedHeads: own.heads });
  assert.deepEqual([own, other].map(r => devices[0].workspace.get(r.id).values.status), ["in-progress", "todo"], "work on one's own task leaves the colleague's as it is");
});

test("a member who converts a mention after a colleague's task has arrived gets that task and no second one", async t => {
  const { devices: [alice, bob], sync } = await team(t, plan(ASK), ["alice", "bob"]), first = await convert(alice);
  sync();
  await scanned(alice, bob);
  assert.equal((await convert(bob)).id, first.id);
  assert.deepEqual(made(bob).map(([path]) => path), [noteOf("alice")]);
});

test("an agent of one member and another member who convert one mention at the same time get a task each", async t => {
  const { devices: [alice, bob], sync } = await team(t, plan(ASK), ["alice", "bob"]);
  const { dispatchRequest } = alice.load("orbit-identity/src/request-router.js");
  alice.plugin.assertActive = () => {};
  const accept = () => dispatchRequest(alice.plugin, { operation: "task.accept", id: mentionOn(alice).id }, {});
  const [byAgent, byBob] = [await accept(), await convert(bob)];
  assert.deepEqual([byAgent, byBob].map(r => r.source.path), ["alice", "bob"].map(noteOf));
  assert.equal((await convert(alice)).id, byAgent.id, "a member and her own agent share one task");
  sync();
  await scanned(alice, bob);
  for (const device of [alice, bob]) assert.deepEqual([heldBy(device), made(device).length], [[], 2]);
  assert.ok([byAgent.id, byBob.id].includes((await accept()).id));
});

test("two devices of one member that convert one mention while offline meet in one task", async t => {
  const { devices } = await team(t, plan(ASK), ["bob", "bob"]), [here, there] = [await convert(devices[0]), await convert(devices[1], { priority: "high" })];
  assert.equal(here.id, there.id);
  const { text, conflicts } = mergeTaskNotes("", ...devices.map(device => device.textOf(noteOf("bob"))), { path: noteOf("bob"), mergeNote, mergeText, matches });
  assert.deepEqual([parsePersonalTasks(text).tasks.map(task => task.data.id), conflicts.length > 0], [[here.id], true]);
});

test("one member who hands the mention to different people on two devices gets a task in each of their notes", async t => {
  const { devices, sync } = await team(t, plan("@carol @dora please prepare the slides"), ["bob", "bob"]);
  await convert(devices[0]);
  await convert(devices[1], { assignees: ["dora"] });
  sync();
  await scanned(...devices);
  for (const device of devices) {
    assert.deepEqual([heldBy(device), made(device).map(([path]) => path)], [[], ["carol", "dora"].map(noteOf)]);
    await canWorkOn(device, "dora");
  }
});

const sharedId = mention => stableId(`accepted\0${PLAN}\0${mention}`);
const inNote = (device, login, change) => device.put(noteOf(login), change(device.textOf(noteOf(login))));

test("a task that an earlier version made from a mention is found again, so nobody gets a second one", async t => {
  const { devices: [alice, bob], sync } = await team(t, plan(ASK), ["alice", "bob"]), { id, values: { sourceId } } = await convert(alice), older = sharedId(sourceId);
  assert.notEqual(id, older);
  inNote(alice, "alice", raw => raw.replaceAll(id, older));
  sync();
  await scanned(alice, bob);
  for (const device of [bob, alice]) assert.deepEqual([(await convert(device)).id, made(device).length], [older, 1]);
});

const STEP = uuid(41), WAITING = uuid(42), RELATED = uuid(43);
async function lockedByEarlierVersion(t, { eol = "\n", logins = ["alice", "bob"] } = {}) {
  const { devices, sync } = await team(t, plan(ASK), logins), [alice, bob] = devices;
  const ids = [await convert(alice), await convert(bob, { description: "Bob's own words." })].map(task => task.id), shared = sharedId(bob.workspace.get(ids[1]).values.sourceId);
  inNote(alice, "alice", raw => raw.replaceAll(ids[0], shared));
  inNote(bob, "bob", raw => {
    const own = extra => ({ version: 1, owner: "bob", status: "todo", assignees: ["bob"], editors: [], permission: "team", priority: "none", createdAt: "2026-12-20T08:00:00.000Z", createdBy: "bob", ...extra });
    let text = raw.replaceAll(ids[1], shared);
    text = appendTask(text, own({ id: STEP, title: "Collect the pictures", parentId: shared, note: PLAN, links: [PLAN] }), "", { path: noteOf("bob") });
    text = appendTask(text, own({ id: WAITING, title: "Print them", blockedBy: [shared] }), "Notes about the printer.", { path: noteOf("bob") });
    text = appendTask(text, own({ id: RELATED, title: "Book the room", related: [STEP, shared] }), "", { path: noteOf("bob") });
    text = syncComments(text, shared, [{ id: uuid(44), values: { taskId: shared, owner: "carol", text: "Use the new template", parentId: "" }, conflicts: {}, history: [] }]);
    return text.replaceAll("\n", eol);
  });
  sync();
  await scanned(...devices);
  return { devices, sync, shared };
}

for (const [ends, eol] of [["", "\n"], [" with Windows line ends", "\r\n"]]) test(`a task note${ends} that an earlier version locked opens again when its owner keeps both tasks, and only the ID changes`, async t => {
  const { devices: [alice, bob], sync, shared } = await lockedByEarlierVersion(t, { eol }), before = bob.textOf(noteOf("bob"));
  for (const device of [alice, bob]) {
    const [entry, ...more] = device.workspace.setAside();
    assert.deepEqual([entry.path, entry.stage, entry.owner, more.length], [noteOf("bob"), "converted-twice", "bob", 0]);
    await assert.rejects(canWorkOn(device, "bob"), /settles it with Keep both tasks/);
  }
  await assert.rejects(alice.workspace.keepBothTasks(noteOf("bob")), /Only the owner of this note/);
  assert.equal(alice.textOf(noteOf("bob")), before);
  await bob.workspace.keepBothTasks(noteOf("bob"));
  const own = tasksIn(bob, "bob").find(task => task.data.sourceId).data.id;
  assert.notEqual(own, shared);
  assert.equal(bob.textOf(noteOf("bob")), before.replaceAll(shared, own), "every other character stays");
  assert.equal(bob.workspace.get(STEP).parentId, own, "the subtask stays below the task it was made for");
  assert.deepEqual([bob.workspace.get(WAITING).values.blockedBy, bob.workspace.get(RELATED).values.related], [[own], [STEP, own]]);
  sync();
  await scanned(alice, bob);
  for (const device of [alice, bob]) {
    assert.deepEqual([heldBy(device), made(device).length, device.workspace.get(shared).source.path, device.workspace.get(own).source.path], [[], 2, noteOf("alice"), noteOf("bob")]);
    await canWorkOn(device, "bob");
  }
  await assert.rejects(bob.workspace.keepBothTasks(noteOf("bob")), /only while two tasks share an ID/);
});

test("words in a description that name the shared ID stay as they were typed when both tasks are kept", async t => {
  const { devices: [, bob], shared } = await lockedByEarlierVersion(t), words = `See [[任务与待办#^orbit-${shared}]]\n\n${shared}`;
  inNote(bob, "bob", raw => updatePersonalTask(raw, shared, { description: words }, { path: noteOf("bob") }));
  await bob.workspace.keepBothTasks(noteOf("bob"));
  assert.equal(tasksIn(bob, "bob").find(task => task.data.sourceId).description, words);
});

test("two devices of the owner that both keep both tasks write the same note", async t => {
  const { devices: [, ...bobs] } = await lockedByEarlierVersion(t, { logins: ["alice", "bob", "bob"] });
  for (const bob of bobs) await bob.workspace.keepBothTasks(noteOf("bob"));
  assert.equal(bobs[0].textOf(noteOf("bob")), bobs[1].textOf(noteOf("bob")));
});

test("a note that got the old task back from another device after its owner had kept both tasks opens with the same button, alike on two devices", async t => {
  const { devices: [alice, bob, laptop], sync, shared } = await lockedByEarlierVersion(t, { logins: ["alice", "bob", "bob"] }), path = noteOf("bob"), before = bob.textOf(path);
  await bob.workspace.keepBothTasks(path);
  const first = tasksIn(bob, "bob").find(task => task.data.sourceId).data.id, ticked = updatePersonalTask(before, shared, { status: "done" }, { path });
  const { text } = mergeTaskNotes(before, bob.textOf(path), ticked, { path, mergeNote, mergeText, matches });
  assert.deepEqual(parsePersonalTasks(text).tasks.filter(task => task.data.sourceId).map(task => task.data.id).sort(), [first, shared].sort(), "the merge keeps both");
  for (const device of [bob, laptop]) device.put(path, text);
  await scanned(bob, laptop);
  for (const device of [bob, laptop]) {
    assert.deepEqual(heldBy(device), [[path, "converted-twice"]]);
    await device.workspace.keepBothTasks(path);
    assert.deepEqual(heldBy(device), []);
  }
  assert.equal(bob.textOf(path), laptop.textOf(path));
  const kept = tasksIn(bob, "bob").filter(task => task.data.sourceId);
  assert.deepEqual([kept.length, new Set([shared, ...kept.map(task => task.data.id)]).size], [2, 3]);
  assert.equal(kept.find(task => task.data.id !== first).data.status, "done", "the change from the other device stays");
  sync();
  await scanned(alice, bob);
  for (const device of [alice, bob]) { assert.deepEqual(heldBy(device), []); await canWorkOn(device, "bob"); }
});

test("a note with Windows line ends into which the old task comes back again and again opens each time, and no two tasks in it share an ID", async t => {
  const { devices: [alice, bob], sync, shared } = await lockedByEarlierVersion(t, { eol: "\r\n" }), path = noteOf("bob"), before = bob.textOf(path), rounds = ["first", "second", "third"];
  await bob.workspace.keepBothTasks(path);
  for (const description of rounds) {
    bob.put(path, mergeTaskNotes(before, bob.textOf(path), updatePersonalTask(before, shared, { description }, { path }), { path, mergeNote, mergeText, matches }).text);
    await scanned(bob);
    assert.deepEqual(heldBy(bob), [[path, "converted-twice"]], description);
    await bob.workspace.keepBothTasks(path);
  }
  const kept = tasksIn(bob, "bob").filter(task => task.data.sourceId);
  assert.equal(new Set([shared, ...kept.map(task => task.data.id)]).size, rounds.length + 2);
  assert.deepEqual(kept.map(task => task.description).filter(text => rounds.includes(text)).sort(), [...rounds].sort(), "the words of every round stay");
  assert.doesNotMatch(bob.textOf(path), /[^\r]\n/);
  sync();
  await scanned(alice, bob);
  for (const device of [alice, bob]) { assert.deepEqual(heldBy(device), []); await canWorkOn(device, "bob"); }
});

test("a new ID that a task in another note has already is passed over when both tasks are kept", async t => {
  const { devices: [alice, bob], sync, shared } = await lockedByEarlierVersion(t), taken = stableId(`${shared}\0bob`);
  await alice.workspace.createTask({ title: "Other task", assignees: ["alice"] });
  inNote(alice, "alice", raw => raw.replaceAll(tasksIn(alice, "alice").find(task => task.data.title === "Other task").data.id, taken));
  sync();
  await scanned(alice, bob);
  await bob.workspace.keepBothTasks(noteOf("bob"));
  sync();
  await scanned(alice, bob);
  for (const device of [alice, bob]) assert.deepEqual([heldBy(device), device.workspace.get(taken).source.path], [[], noteOf("alice")]);
});

test("a note in which the owner is still typing is not rewritten to keep both tasks", async t => {
  const { devices: [, bob] } = await lockedByEarlierVersion(t), before = bob.textOf(noteOf("bob"));
  bob.leaves.push({ view: { file: bob.file(noteOf("bob")), editor: { getValue: () => `${before}and more` } } });
  await assert.rejects(bob.workspace.keepBothTasks(noteOf("bob")), /unsaved or newer text/);
  assert.equal(bob.textOf(noteOf("bob")), before);
});

test("a task that was copied by hand into a colleague's note is no second conversion, and its note offers no new ID", async t => {
  const { devices: [alice, bob], sync } = await team(t, plan(ASK), ["alice", "bob"]), { id } = await convert(alice);
  await bob.workspace.createTask({ title: "Own task", assignees: ["bob"] });
  const { data, description } = tasksIn(alice, "alice").find(task => task.data.id === id);
  inNote(bob, "bob", raw => appendTask(raw, data, description, { path: noteOf("bob") }));
  sync();
  await scanned(alice, bob);
  assert.deepEqual(heldBy(bob), [[noteOf("bob"), "duplicate-id"]]);
  await assert.rejects(bob.workspace.keepBothTasks(noteOf("bob")), /only while two tasks share an ID/);
});

test("when the colleague's half of a mention that was converted twice has moved to her page of the quarter, that page is set aside and she opens it herself", async t => {
  const { devices: [alice, bob], sync, shared } = await lockedByEarlierVersion(t), quarter = noteOf("alice").replace("任务与待办", "已完成任务 2026 Q3"), live = alice.textOf(noteOf("alice"));
  alice.put(quarter, live);
  alice.put(noteOf("alice"), live.replace(/<!-- orbit-task:\{[^]*?<!-- orbit-task:end [^\n]*\n/, ""));
  sync();
  await scanned(alice, bob);
  for (const device of [alice, bob]) assert.deepEqual(device.workspace.setAside().map(entry => [entry.path, entry.stage, entry.owner]), [[quarter, "converted-twice", "alice"]]);
  await assert.rejects(bob.workspace.keepBothTasks(quarter), /Only the owner of this note/);
  await alice.workspace.keepBothTasks(quarter);
  sync();
  await scanned(alice, bob);
  for (const device of [alice, bob]) assert.deepEqual([heldBy(device), device.workspace.get(shared).source.path, made(device).map(([path]) => path)], [[], noteOf("bob"), [quarter, noteOf("bob")].sort()]);
});
