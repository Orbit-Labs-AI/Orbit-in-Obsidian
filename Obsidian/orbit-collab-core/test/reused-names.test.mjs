import { test } from "node:test";
import assert from "node:assert/strict";

import { createBranchedHistory } from "./helpers/branched-history.mjs";
import { createHistory, decisionAbout, pageWithId, startDevice, taskAbout, threadOn, uuid } from "./helpers/lifecycle-devices.mjs";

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

const TASK = uuid(3), TASK_FILE = "团队/成员与分工/alice (@alice)/任务与待办.md";
const makeTask = { "a shared record": async device => { await device.journal.mutate("task", TASK, taskAbout(PLAN)); return TASK; }, "a member's task note": async device => (await device.workspace.createTask({ title: "Prepare it", assignees: ["alice"], links: [PLAN] })).id };
async function bothArriveInOnePull(device, commit) {
  device.put(PLAN, OTHER);
  device.put(LATER, TEXT);
  commit([["R", LATER, TEXT, PLAN]], { login: "bob", minute: 30 });
  commit([["A", PLAN, OTHER]], { login: "bob", minute: 31 });
  await settle(device);
}
async function withATask(t, kind) {
  const { git, commit } = createHistory();
  commit([["A", PLAN, TEXT]], { minute: -60 });
  const device = await startDevice(t, { [PLAN]: TEXT }, { git }), task = "task:" + await makeTask[kind](device);
  return { device, commit, task };
}

for (const kind of Object.keys(makeTask)) test("the task in " + kind + " goes with the page it was made for when one pull brings that page's new name and the next page of its old one", async t => {
  const { device, commit, task } = await withATask(t, kind);
  await bothArriveInOnePull(device, commit);
  for (const again of [false, true]) {
    if (again) await device.restart();
    for (const action of ["archive", "delete"]) assert.deepEqual([await offeredWith(device, PLAN, action), await offeredWith(device, LATER, action)], [[], [task]]);
  }
  if (kind !== "a shared record") assert.deepEqual(device.workspace.get(task.slice(5)).values.links, [LATER], "the member reads the page it was made for");
});

for (const kind of Object.keys(makeTask)) test("the task in " + kind + " that was archived with its renamed page comes back with it, and the next page of the old name never takes it along", async t => {
  const { device, commit, task } = await withATask(t, kind);
  await bothArriveInOnePull(device, commit);
  const { operation } = await device.service.apply({ action: "archive", paths: [LATER] });
  await settle(device);
  assert.deepEqual([operation.items.map(({ kind: what, id }) => what + ":" + id).includes(task), await offeredWith(device, PLAN)], [true, []]);
  await device.service.restore({ operation: operation.id });
  await settle(device);
  assert.deepEqual([await offeredWith(device, PLAN), await offeredWith(device, LATER)], [[], [task]]);
});

test("a task made for the next page of a name goes with that page", async t => {
  const { git, commit } = createHistory();
  commit([["A", PLAN, TEXT]], { minute: -60 });
  commit([["R", LATER, TEXT, PLAN]], { minute: -50 });
  commit([["A", PLAN, OTHER]], { minute: -40 });
  for (const kind of Object.keys(makeTask)) {
    const device = await startDevice(t, { [PLAN]: OTHER, [LATER]: TEXT }, { git }), task = "task:" + await makeTask[kind](device);
    assert.deepEqual([await offeredWith(device, PLAN), await offeredWith(device, LATER)], [[task], []], kind);
  }
});

const namesThePage = { "links it": page => ({ links: [page] }), "was made from it": page => ({ note: page }) };
for (const [way, values] of Object.entries(namesThePage)) test("a task that " + way + " goes with its page when the page takes a name that another page had while the task was made", async t => {
  const FIRST = "Notes/first.md", { git, commit } = createHistory();
  commit([["A", PLAN, TEXT], ["A", FIRST, OTHER]], { minute: -60 });
  commit([["R", LATER, OTHER, FIRST]], { minute: -30 });
  const device = await startDevice(t, { [PLAN]: TEXT, [LATER]: OTHER }, { git }), { id } = await device.workspace.createTask({ title: "Prepare it", assignees: ["alice"], ...values(PLAN) });
  await device.vault.rename(device.file(LATER), FIRST);
  await device.vault.rename(device.file(PLAN), LATER);
  commit([["R", FIRST, OTHER, LATER]], { minute: 30 });
  commit([["R", LATER, TEXT, PLAN]], { minute: 31 });
  await settle(device);
  const { links = [], note } = device.workspace.get(id).values;
  assert.deepEqual([...links, note].filter(Boolean), [LATER], "the member reads the page it was made for");
  for (const action of ["archive", "delete"]) assert.deepEqual([await offeredWith(device, LATER, action), await offeredWith(device, FIRST, action)], [["task:" + id], []], action);
});

test("a task that went to the archive with a page of a reused name comes back with that page, and the page that had the name before never takes it along", async t => {
  const FIRST = "Notes/first.md", { git, commit } = createHistory();
  commit([["A", PLAN, TEXT], ["A", FIRST, OTHER]], { minute: -60 });
  commit([["R", LATER, OTHER, FIRST]], { minute: -30 });
  const device = await startDevice(t, { [PLAN]: TEXT, [LATER]: OTHER }, { git }), task = "task:" + await makeTask["a member's task note"](device);
  await device.vault.rename(device.file(LATER), FIRST);
  await device.vault.rename(device.file(PLAN), LATER);
  commit([["R", FIRST, OTHER, LATER]], { minute: 30 });
  commit([["R", LATER, TEXT, PLAN]], { minute: 31 });
  await settle(device);
  const { operation } = await device.service.apply({ action: "archive", paths: [LATER] }), went = operation.items.map(({ kind, id }) => kind + ":" + id);
  await settle(device);
  assert.deepEqual([went.includes(task), await offeredWith(device, FIRST)], [true, []]);
  await device.service.restore({ operation: operation.id });
  await settle(device);
  assert.deepEqual([await offeredWith(device, LATER), await offeredWith(device, FIRST)], [[task], []]);
});

test("a task goes with a page that Git has never seen when Obsidian has rewritten the link in the task note after a move", async t => {
  const MOVED = "Work/plan.md", { git, commit } = createHistory();
  commit([["A", LATER, OTHER]], { minute: -60 });
  const device = await startDevice(t, { [PLAN]: TEXT, [LATER]: OTHER }, { git }), task = "task:" + await makeTask["a member's task note"](device), note = device.textOf(TASK_FILE);
  device.drop(PLAN);
  device.put(MOVED, TEXT);
  device.put(TASK_FILE, note.replace("(../../../" + PLAN + ")", "(../../../" + MOVED + ")"));
  await device.restart();
  await settle(device);
  for (const action of ["archive", "delete"]) assert.deepEqual([await offeredWith(device, MOVED, action), await offeredWith(device, LATER, action)], [[task], []], action);
});

test("a task whose link may mean either of two pages of a name goes with neither of them alone, and its link stays as it is", async t => {
  const { device, commit, task } = await withATask(t, "a member's task note");
  await bothArriveInOnePull(device, commit);
  const stamped = text => text.replace(/"updatedAt":"[^"]+"/, `"updatedAt":"${new Date(Date.now() + 45 * 60_000).toISOString()}"`);
  device.put(TASK_FILE, stamped(device.textOf(TASK_FILE)));
  await settle(device);
  assert.deepEqual(device.workspace.get(task.slice(5)).values.links, [PLAN]);
  assert.deepEqual([await offeredWith(device, PLAN), await offeredWith(device, LATER)], [[], []]);
  assert.deepEqual((await device.service.impact({ action: "archive", paths: [PLAN, LATER] })).items.map(({ key }) => key), [task]);
});

test("the member's own device writes the new name of the page into the task, and the link does not move again when the name had a page before", async t => {
  const { device, commit, task } = await withATask(t, "a member's task note"), id = task.slice(5), stored = () => /"links":(\[[^\]]*\])/.exec(device.textOf(TASK_FILE))[1];
  device.put(LATER, "# An earlier page of the later name\n");
  commit([["A", LATER, "# An earlier page of the later name\n"]], { minute: 20 });
  device.drop(LATER);
  commit([["D", LATER, "# An earlier page of the later name\n"]], { minute: 25 });
  await bothArriveInOnePull(device, commit);
  await device.workspace.taskFiles.repairRelations();
  assert.equal(stored(), JSON.stringify([LATER]));
  await settle(device);
  await device.workspace.taskFiles.repairRelations();
  assert.deepEqual([stored(), device.workspace.get(id).values.links], [JSON.stringify([LATER]), [LATER]]);
  assert.deepEqual([await offeredWith(device, PLAN), await offeredWith(device, LATER)], [[], [task]]);
});

const FIRST = "Notes/first.md", storedLinks = device => JSON.parse(/"links":(\[[^\]]*\])/.exec(device.textOf(TASK_FILE))[1]);
async function taskOfAPageThatTakesAUsedName(t) {
  const { git, commit } = createHistory();
  commit([["A", PLAN, TEXT], ["A", FIRST, OTHER]], { minute: -300 });
  commit([["R", LATER, OTHER, FIRST]], { minute: -200 });
  const device = await startDevice(t, { [PLAN]: TEXT, [LATER]: OTHER }, { git }), task = "task:" + await makeTask["a member's task note"](device);
  const madeAt = new Date(Date.now() - 120 * 60_000).toISOString();
  device.put(TASK_FILE, device.textOf(TASK_FILE).replace(/"(createdAt|updatedAt)":"[^"]+"/g, (_, key) => `"${key}":"${madeAt}"`));
  await settle(device);
  for (const [to, from, text, minute] of [[FIRST, LATER, OTHER, -60], [LATER, PLAN, TEXT, -59]]) {
    device.drop(from);
    device.put(to, text);
    commit([["R", to, text, from]], { minute });
  }
  await settle(device);
  return { device, commit, task, id: task.slice(5) };
}

test("the member's own device leaves the saved link of a task as it is while the page's new name could mean another page, so the task still goes with its page", async t => {
  const { device, task, id } = await taskOfAPageThatTakesAUsedName(t);
  for (const round of ["before the device looks through its tasks", "after it"]) {
    assert.deepEqual([storedLinks(device), device.workspace.get(id).values.links], [[PLAN], [LATER]], round);
    for (const action of ["archive", "delete"]) assert.deepEqual([await offeredWith(device, LATER, action), await offeredWith(device, FIRST, action)], [[task], []], `${round}: ${action}`);
    await device.workspace.taskFiles.repairRelations();
    await settle(device);
  }
});

test("the saved link of a task follows its page again as soon as the page has a name that no other page had, and the task goes with it", async t => {
  const { device, commit, task } = await taskOfAPageThatTakesAUsedName(t), free = "Notes/free.md";
  await device.workspace.taskFiles.repairRelations();
  await settle(device);
  device.drop(LATER);
  device.put(free, TEXT);
  commit([["R", free, TEXT, LATER]], { minute: -10 });
  await settle(device);
  await device.workspace.taskFiles.repairRelations();
  await settle(device);
  assert.deepEqual([storedLinks(device), await offeredWith(device, free), await offeredWith(device, FIRST)], [[free], [task], []]);
});

test("a task that is edited (its priority) after its page took a used name still shows that page, and goes with no page rather than with the wrong one", async t => {
  const { device, id } = await taskOfAPageThatTakesAUsedName(t);
  await device.workspace.updateTask(id, { priority: "high" });
  await settle(device);
  assert.deepEqual([storedLinks(device), device.workspace.get(id).values.links, await offeredWith(device, LATER), await offeredWith(device, FIRST)], [[LATER], [LATER], [], []]);
});

test("a task that is edited (its links) after its page took a used name still shows its pages and goes with them", async t => {
  const { device, task, id } = await taskOfAPageThatTakesAUsedName(t), links = [LATER, FIRST];
  await device.workspace.updateTask(id, { links });
  await settle(device);
  assert.deepEqual([device.workspace.get(id).values.links, (await device.service.impact({ action: "archive", paths: links })).items.map(({ key }) => key)], [links, [task]]);
});

test("a task that was edited after its page took a used name still shows that page when a new page gets the old name later", async t => {
  const { device, commit, id } = await taskOfAPageThatTakesAUsedName(t);
  await device.workspace.updateTask(id, { priority: "high" });
  await settle(device);
  device.put(PLAN, "# The next plan\n");
  commit([["A", PLAN, "# The next plan\n"]], { minute: 5 });
  await settle(device);
  for (const round of ["before the device looks through its tasks", "after it"]) {
    assert.deepEqual(device.workspace.get(id).values.links, [LATER], round);
    await device.workspace.taskFiles.repairRelations();
    await settle(device);
  }
});

test("a task that is edited when its page took a used name and another page the name before it still shows its page, not the other one", async t => {
  const { device, commit, id } = await taskOfAPageThatTakesAUsedName(t);
  device.put(PLAN, "# The next plan\n");
  commit([["A", PLAN, "# The next plan\n"]], { minute: -30 });
  await settle(device);
  await device.workspace.updateTask(id, { priority: "high" });
  await settle(device);
  assert.deepEqual([device.workspace.get(id).values.links, await offeredWith(device, PLAN)], [[LATER], []]);
});

const NEWEST = "Notes/newest.md";
async function taskSoonAfterTheRename(t, login) {
  const { git, commit } = createHistory();
  commit([["A", PLAN, TEXT]], { minute: -60 });
  commit([["R", LATER, TEXT, PLAN]], { minute: -3, login });
  commit([["A", PLAN, OTHER]], { minute: -3, login });
  const device = await startDevice(t, { [PLAN]: OTHER, [LATER]: TEXT }, { git }), id = await makeTask["a member's task note"](device);
  return { device, commit, id, task: "task:" + id };
}

test("a task that a member makes minutes after she gave the page before it another name goes with the page that has the name now, also when that one is renamed and another page is written there", async t => {
  const { device, commit, id, task } = await taskSoonAfterTheRename(t, "alice");
  assert.deepEqual([await offeredWith(device, PLAN), await offeredWith(device, LATER)], [[task], []]);
  await device.vault.rename(device.file(PLAN), NEWEST);
  commit([["R", NEWEST, OTHER, PLAN]], { minute: 60 });
  device.put(PLAN, TEXT + "the next one\n");
  commit([["A", PLAN, TEXT + "the next one\n"]], { minute: 61 });
  await settle(device);
  assert.deepEqual([device.workspace.get(id).values.links, await offeredWith(device, NEWEST), await offeredWith(device, PLAN)], [[NEWEST], [task], []]);
});

test("a task made minutes after a colleague gave the page before it another name may mean either page, for two clocks differ, and goes with neither of them alone", async t => {
  const { device, task } = await taskSoonAfterTheRename(t, "bob");
  assert.deepEqual([await offeredWith(device, PLAN), await offeredWith(device, LATER)], [[], []]);
  assert.deepEqual((await device.service.impact({ action: "archive", paths: [PLAN, LATER] })).items.map(({ key }) => key), [task]);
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
