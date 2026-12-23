import { test } from "node:test";
import assert from "node:assert/strict";

import { createBranchedHistory } from "./helpers/branched-history.mjs";
import { createHistory, decisionAbout, pageWithId, startDevice, threadOn, uuid } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Notes/plan.md", LATER = "Notes/later.md", DECISION = uuid(1), KEY = "decision:" + DECISION, TEXT = pageWithId(8, "plan\n"), OTHER = "# Another plan\n";
const OWNER_ONLY = ["owner", "high", false], OPEN = ["team", "none", true], members = ["alice", "bob"].map(id => ({ id, label: id }));
const storeOf = device => device.documents.taskStoreOf(device.app);
const settingsOf = (device, path) => { const page = device.documents.readDocument(device.app, path), { canEdit } = device.load("orbit-core/collab/permissions.js"); return [page.permission, page.priority, canEdit(page, "bob")]; };
const settle = async device => { for (let round = 0; round < 3; round += 1) await device.settle(); };

async function putBackAfterAnotherPage(t, { isRestricted }) {
  const { git, commit } = createHistory();
  commit([["A", PLAN, TEXT]]);
  const device = await startDevice(t, { [PLAN]: TEXT }, { admins: ["alice"], members, git });
  if (isRestricted) await storeOf(device).saveDocument(PLAN, { permission: "owner", priority: "high" });
  await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
  await device.service.apply({ action: "delete", paths: [PLAN], choices: { ["decision:" + DECISION]: "delete" } });
  commit([["D", PLAN, TEXT]]);
  await settle(device);
  device.put(PLAN, OTHER);
  commit([["A", PLAN, OTHER]]);
  await settle(device);
  await device.vault.rename(device.file(PLAN), LATER);
  commit([["R", LATER, OTHER, PLAN]]);
  await settle(device);
  device.put(PLAN, TEXT);
  commit([["A", PLAN, TEXT]]);
  await settle(device);
  return device;
}

test("a restricted page that is put back is restricted again, and not the page that had its name in between and was renamed", async t => {
  const device = await putBackAfterAnotherPage(t, { isRestricted: true });
  assert.deepEqual([device.shows("decision", DECISION), device.operations()], [true, ["delete:applied", "restore:applied"]]);
  assert.deepEqual([settingsOf(device, PLAN), settingsOf(device, LATER)], [OWNER_ONLY, OPEN]);
});

test("what its owner sets on a page that was put back applies to it, and not to the page that had its name in between", async t => {
  const device = await putBackAfterAnotherPage(t, { isRestricted: false });
  await storeOf(device).saveDocument(PLAN, { permission: "owner", priority: "high" });
  assert.deepEqual([settingsOf(device, PLAN), settingsOf(device, LATER)], [OWNER_ONLY, OPEN]);
});

const REVIEW = { title: "审阅：plan", options: [{ id: "approve", label: "Approve" }, { id: "revise", label: "Revise" }], rationale: "审阅 [[Notes/plan|plan]] · @alice", links: [] };
const offeredWith = async (device, path, action = "archive") => (await device.service.impact({ action, paths: [path] })).items.map(({ key }) => key);

async function renamedAndReplaced(t, values = {}) {
  const { git, commit } = createHistory();
  commit([["A", PLAN, TEXT]], { minute: -5 });
  const device = await startDevice(t, { [PLAN]: TEXT }, { git });
  await device.journal.mutate("decision", DECISION, decisionAbout(PLAN, values));
  await device.vault.rename(device.file(PLAN), LATER);
  commit([["R", LATER, TEXT, PLAN]], { minute: 1 });
  device.put(PLAN, OTHER);
  commit([["A", PLAN, OTHER]], { minute: 2 });
  await settle(device);
  return { device, commit };
}

for (const [what, values] of [["decision", {}], ["review", REVIEW]]) test("the " + what + " of a page that was renamed goes with that page, and not with the next page of its name", async t => {
  const { device } = await renamedAndReplaced(t, values);
  for (const again of [false, true]) {
    if (again) await device.restart();
    for (const action of ["archive", "delete"]) assert.deepEqual([await offeredWith(device, PLAN, action), await offeredWith(device, LATER, action)], [[], [KEY]]);
  }
  await device.service.apply({ action: "archive", paths: [PLAN] });
  await settle(device);
  assert.equal(device.shows("decision", DECISION), true, "its page is still there");
});

test("a decision about the next page of a name goes with that page", async t => {
  const { git, commit } = createHistory();
  commit([["A", PLAN, TEXT]], { minute: -5 });
  commit([["R", LATER, TEXT, PLAN]], { minute: -4 });
  commit([["A", PLAN, OTHER]], { minute: -3 });
  const device = await startDevice(t, { [PLAN]: OTHER, [LATER]: TEXT }, { git });
  await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
  assert.deepEqual([await offeredWith(device, PLAN), await offeredWith(device, LATER)], [[KEY], []]);
});

test("a decision stays with a page that was deleted and written anew under its name", async t => {
  const { git, commit } = createHistory();
  commit([["A", PLAN, TEXT]], { minute: -5 });
  const device = await startDevice(t, { [PLAN]: TEXT }, { git });
  await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
  device.drop(PLAN);
  commit([["D", PLAN, TEXT]], { minute: 1 });
  device.put(PLAN, OTHER);
  commit([["A", PLAN, OTHER]], { minute: 2 });
  await settle(device);
  assert.deepEqual(await offeredWith(device, PLAN), [KEY]);
});

test("a decision whose page was renamed and then deleted goes with no page that has one of its names now, and waits to be settled while its last name is free", async t => {
  const { device, commit } = await renamedAndReplaced(t);
  device.drop(LATER);
  commit([["D", LATER, TEXT]], { minute: 3 });
  await settle(device);
  assert.deepEqual([await offeredWith(device, PLAN), (await device.service.settleImpact()).items.map(({ key, documents }) => [key, documents])], [[], [[KEY, [LATER]]]]);
  device.put(LATER, "# A third plan\n");
  commit([["A", LATER, "# A third plan\n"]], { minute: 4 });
  await settle(device);
  assert.deepEqual([await offeredWith(device, PLAN), await offeredWith(device, LATER), (await device.service.settleImpact()).items], [[], [], []]);
  assert.equal(device.shows("decision", DECISION), true);
});

test("to delete the next page of a name with everything on it leaves the comments of the page that had the name before", async t => {
  const { git, commit } = createHistory(), THREAD = uuid(2);
  commit([["A", PLAN, TEXT]], { minute: -5 });
  const device = await startDevice(t, { [PLAN]: TEXT }, { git });
  await device.journal.mutate("comment", THREAD, threadOn(THREAD, PLAN));
  await device.vault.rename(device.file(PLAN), LATER);
  commit([["R", LATER, TEXT, PLAN]], { minute: 1 });
  device.put(PLAN, OTHER);
  commit([["A", PLAN, OTHER]], { minute: 2 });
  await settle(device);
  assert.deepEqual([await offeredWith(device, PLAN, "delete"), await offeredWith(device, LATER, "delete")], [[], ["comment:" + THREAD]]);
  await device.service.apply({ action: "delete", paths: [PLAN], choices: { ["comment:" + THREAD]: "delete" } }).catch(() => {});
  await settle(device);
  assert.equal(device.shows("comment", THREAD), true);
});

test("to delete the next page of a name leaves the decision and the comments of the page before it, also when its dialog was opened while a pull was landing", async t => {
  const { git, commit } = createHistory(), THREAD = uuid(2), { changes } = git, choices = { [KEY]: "delete", ["comment:" + THREAD]: "delete" }, elsewhere = "Notes/elsewhere.md";
  let reading = null, read = () => {};
  git.changes = async (...range) => { await reading; return changes(...range); };
  commit([["A", PLAN, TEXT]], { minute: -5 });
  const device = await startDevice(t, { [PLAN]: TEXT }, { git });
  await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
  await device.journal.mutate("comment", THREAD, threadOn(THREAD, PLAN));
  await device.vault.rename(device.file(PLAN), LATER);
  commit([["R", LATER, TEXT, PLAN]], { minute: 1 });
  device.put(PLAN, OTHER);
  commit([["A", PLAN, OTHER]], { minute: 2 });
  await settle(device);
  reading = new Promise(done => { read = done; });
  commit([["A", elsewhere, OTHER]], { minute: 3 });
  device.moves.pullBegins({ target: await git.head() });
  const shown = await device.service.impact({ action: "delete", paths: [PLAN], choices });
  read();
  device.put(elsewhere, OTHER);
  device.moves.pullEnds({ after: await git.head() });
  await device.service.apply({ action: "delete", paths: [PLAN], choices, shown });
  await settle(device);
  assert.deepEqual([device.has(PLAN), device.shows("decision", DECISION), device.shows("comment", THREAD)], [false, true, true]);
});

const offered = async (device, path) => (await device.service.impact({ action: "delete", paths: [path] })).items.map(({ kind }) => kind).sort();

for (const [who, login] of [["its author", "alice"], ["another member", "bob"]]) test("a page that " + who + " puts back two hours after it was deleted has its decision and its comments again, and not the page that had its name in between and was renamed", async t => {
  const history = createBranchedHistory(), THREAD = uuid(2);
  history.add([["A", PLAN, TEXT]]);
  const device = await startDevice(t, { [PLAN]: TEXT }, { git: history.git });
  await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
  await device.journal.mutate("comment", THREAD, threadOn(THREAD, PLAN));
  history.bring(device);
  await device.service.apply({ action: "delete", paths: [PLAN] });
  history.add([["D", PLAN, TEXT]]);
  await settle(device);
  device.put(PLAN, OTHER);
  history.add([["A", PLAN, OTHER]], { minute: 5 });
  await settle(device);
  await device.vault.rename(device.file(PLAN), LATER);
  history.add([["R", LATER, OTHER, PLAN]], { minute: 10 });
  await settle(device);
  device.put(PLAN, TEXT);
  history.add([["A", PLAN, TEXT]], { minute: 120, login });
  await settle(device);
  for (const again of [false, true]) {
    if (again) await device.restart();
    assert.deepEqual([device.operations().at(-1), await offered(device, PLAN), await offered(device, LATER)], ["restore:applied", ["comment", "decision"], []]);
  }
});

test("a comment stays on the page of its writer when a colleague uses the same new name at that time and renames his page", async t => {
  const history = createBranchedHistory(), THREAD = uuid(2), base = history.add([["A", "Notes/home.md", "home"]]);
  history.add([["A", PLAN, TEXT]], { number: 50 });
  const device = await startDevice(t, { "Notes/home.md": "home", [PLAN]: TEXT }, { git: history.git });
  await device.journal.mutate("comment", THREAD, threadOn(THREAD, PLAN));
  const mine = history.bring(device, { number: 90 }), his = history.commit([["A", PLAN, OTHER]], { number: 20, parents: [base], login: "bob" });
  const renamed = history.commit([["R", LATER, OTHER, PLAN]], { number: 21, parents: [his], login: "bob" });
  device.put(LATER, OTHER);
  history.add([], { number: 99, parents: [mine, renamed] });
  await settle(device);
  assert.deepEqual([await offered(device, PLAN), await offered(device, LATER)], [["comment"], []]);
});
