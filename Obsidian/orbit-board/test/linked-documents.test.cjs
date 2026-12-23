"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { realServiceFixture } = require("./helpers/real-service.cjs");
const { PathMoves } = require("../../orbit-collab-core/path-moves.js");
const { parsePersonalTasks } = require("../../orbit-core/collab/personal-tasks.js");

const BUDGET = "Notes/预算.md", MOVED = "Notes/去年预算.md", GUIDE = "Notes/说明.md", PLAN = "Notes/计划.md";
const PAGES = { [MOVED]: "去年的预算\n", [GUIDE]: "说明\n", [PLAN]: "计划\n" };
const sha = n => String(n).repeat(40);
const commit = (n, ...changes) => ({ sha: sha(n), login: "bob", email: "", at: Date.parse("2026-12-01T09:00:00Z") + n * 60000, changes });
const written = (path, n) => ({ status: "A", path, newBlob: sha(n) }), renamed = (oldPath, path) => ({ status: "R", oldPath, path });
const removed = (path, n) => ({ status: "D", oldPath: path, path, oldBlob: sha(n) });

async function indexed(t, f, history) {
  const git = {
    available: async () => true, head: async () => history.at(-1).sha, isAncestor: async () => true, dispose() {},
    changes: async base => history.slice(history.findIndex(c => c.sha === base) + 1),
  };
  const moves = f.identity.moves = new PathMoves({ app: f.app, git, index: null, onChange: () => f.app.workspace.trigger("orbit-moves:changed") });
  t.after(() => moves.dispose());
  f.service.listen();
  await moves.start();
  return { git, moves };
}

const editor = (f, id) => { const dialog = new f.taskModalsModule.TaskEditorModal(f.plugin, f.shown(id)); dialog.open(); return dialog; };
const details = (f, id) => { const dialog = new f.taskModalsModule.TaskDetailModal(f.plugin, id); dialog.open(); return dialog; };
const without = (list, path) => list.filter(other => other !== path);
const until = async isDone => { for (let turn = 0; turn < 500 && !isDone(); turn++) await new Promise(resolve => setImmediate(resolve)); };
const WAYS = {
  "unlinking another one in the edit dialog": async (f, id) => {
    const dialog = editor(f, id);
    return async () => { dialog.setField("links", without(dialog.links, GUIDE)); dialog.form.emit("submit"); await until(() => dialog.disposed || dialog.error); assert.ok(dialog.disposed, dialog.live.textContent); };
  },
  "unlinking another one in the task details": async (f, id) => {
    const { pane } = details(f, id);
    return async () => { pane.changeItems("links", [GUIDE], []); await f.settle(); assert.equal(pane.error, ""); };
  },
  "unlinking another one through the Board's interface": async (f, id) => {
    const { links } = f.shown(id).values;
    return () => f.plugin.publicApi().updateTask(id, { links: without(links, GUIDE) }, { shown: { links } });
  },
  "changing the order in the task details": async (f, id) => {
    const { pane } = details(f, id), rec = f.shown(id);
    return async () => { pane.saveField("links", [...rec.values.links].reverse(), null, rec, "Change order"); await f.settle(); assert.equal(pane.error, ""); };
  },
};

for (const [way, open] of Object.entries(WAYS)) {
  for (const when of ["while Git does not answer", "while the commits of the pull are being read"]) test(`${way} keeps the link that a task brought with a pull, ${when}`, async t => {
    const source = await realServiceFixture({ notes: { ...PAGES, [BUDGET]: "这期的预算\n" } });
    t.after(() => source.cleanup());
    const { id } = await source.createTask({ title: "跟进", links: [BUDGET, GUIDE] }), note = source.memberNote("alice"), text = source.memory.texts.get(note);
    const f = await realServiceFixture({ notes: PAGES });
    t.after(() => f.cleanup());
    const history = [commit(1, written(BUDGET, 1)), commit(2, renamed(BUDGET, MOVED))], { git, moves } = await indexed(t, f, history), { changes } = git;
    assert.equal(moves.resolve(BUDGET), MOVED);
    const read = Promise.withResolvers();
    git.changes = async base => { if (when.startsWith("while Git")) throw new Error("git log timed out"); await read.promise; return changes(base); };
    history.push(commit(3, written(BUDGET, 3)), commit(4, written(note, 4)), commit(5, removed(BUDGET, 3)));
    f.memory.put(note, text);
    f.app.workspace.trigger("orbit-sync:pulled", { added: [note], modified: [], deleted: [], before: sha(2), after: sha(5) });
    await f.service.scan();
    await f.settle();
    const stored = () => parsePersonalTasks(f.memory.texts.get(note)).tasks[0].data.links;
    assert.deepEqual(f.shown(id).values.links, [BUDGET, GUIDE], "the task names its page, not the one that had the name before");
    const saving = (await open(f, id))();
    await new Promise(resolve => setImmediate(resolve));
    git.changes = changes;
    read.resolve();
    await saving;
    await moves.refresh();
    await f.settle();
    await f.service.taskFiles.repairRelations();
    assert.deepEqual(stored(), way.startsWith("changing") ? [GUIDE, BUDGET] : [BUDGET]);
  });

  for (const when of ["while the task is written", "while the save waits for its turn"]) test(`${way} keeps a link that is shown at its new place, when another page turns out to stand there ${when}`, async t => {
    const f = await realServiceFixture({ notes: { ...PAGES, [BUDGET]: "预算\n" } });
    t.after(() => f.cleanup());
    const { id } = await f.createTask({ title: "跟进", links: [BUDGET, GUIDE] }), stored = () => parsePersonalTasks(f.memory.texts.get(f.memberNote("alice"))).tasks[0].data.links;
    f.app.vault.adapter.remove(BUDGET);
    const history = [commit(1, written(BUDGET, 1)), commit(2, renamed(BUDGET, MOVED))], { moves } = await indexed(t, f, history);
    await f.settle();
    assert.deepEqual([f.shown(id).values.links, stored()], [[MOVED, GUIDE], [BUDGET, GUIDE]]);
    const save = await open(f, id), turn = Promise.withResolvers();
    if (when.endsWith("turn")) void f.service.enqueue(() => turn.promise);
    history.push(commit(3, removed(MOVED, 1)), commit(4, written(MOVED, 4)));
    const saving = save();
    for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
    if (when.endsWith("turn")) await moves.refresh();
    turn.resolve();
    await saving;
    const wanted = way.startsWith("changing") ? [GUIDE, BUDGET] : [BUDGET];
    await until(() => stored().join() === wanted.join());
    assert.equal(moves.resolve(BUDGET), null);
    assert.deepEqual(stored(), wanted);
  });
}

async function renamedAndReplaced(t, links) {
  const f = await realServiceFixture({ notes: { ...PAGES, [BUDGET]: "这期的预算\n" } });
  t.after(() => f.cleanup());
  const { id } = await f.createTask({ title: "跟进", links }), note = f.memberNote("alice"), stored = () => parsePersonalTasks(f.memory.texts.get(note)).tasks[0].data.links, before = minutes => Date.now() - minutes * 60000;
  f.memory.put(note, f.memory.texts.get(note).replace(/"(created|updated)At":"[^"]+"/g, (_, step) => `"${step}At":"${new Date(before(120)).toISOString()}"`));
  await f.service.scan();
  await indexed(t, f, [commit(1, written(BUDGET, 1)), { ...commit(2, renamed(BUDGET, MOVED)), at: before(60) }, { ...commit(3, written(BUDGET, 3)), at: before(59) }]);
  const others = without(links, BUDGET);
  assert.deepEqual([f.shown(id).values.links, stored()], [[MOVED, ...others], [BUDGET, ...others]]);
  return { f, id, others, links: () => [[...f.shown(id).values.links].sort(), [...stored()].sort()] };
}

for (const [how, change] of Object.entries({
  "the edit dialog": async (f, id, gone, added) => { const dialog = editor(f, id); dialog.setField("links", [...dialog.links.filter(link => !gone.includes(link)), ...added]); dialog.form.emit("submit"); await until(() => dialog.disposed || dialog.error); assert.ok(dialog.disposed, dialog.live.textContent); },
  "the task details": async (f, id, gone, added) => { const { pane } = details(f, id), { storedLinks } = f.moduleOf("orbit-board/src/task-change.js"); for (const step of [[storedLinks(f.shown(id), gone), []], [[], added]]) { pane.changeItems("links", ...step); await f.settle(); } assert.equal(pane.error, ""); },
  "the Board's interface": async (f, id, gone, added) => { const { links } = f.shown(id).values; await f.plugin.publicApi().updateTask(id, { links: [...links.filter(link => !gone.includes(link)), ...added] }, { shown: { links } }); },
})) {
  test(`the next page of a name can be linked in ${how} beside the renamed page that the task was made for`, async t => {
    const { f, id, links } = await renamedAndReplaced(t, [BUDGET, GUIDE]), wanted = [BUDGET, GUIDE, MOVED].sort();
    await change(f, id, [], [BUDGET]);
    assert.deepEqual(links(), [wanted, wanted]);
  });
  for (const list of [[BUDGET, GUIDE], [BUDGET]]) test(`the next page of a name can take the place of the renamed page in ${how}, ${list.length > 1 ? "beside another link" : "as the only link"}`, async t => {
    const { f, id, links } = await renamedAndReplaced(t, list), wanted = [...list].sort();
    await change(f, id, [MOVED], [BUDGET]);
    assert.deepEqual(links(), [wanted, wanted]);
    await f.service.taskFiles.repairRelations();
    assert.deepEqual(links(), [wanted, wanted], "nothing puts the renamed page back later");
  });
}

for (const [way, unlink] of [
  ["the edit dialog", async (f, id, path) => { const dialog = editor(f, id); dialog.setField("links", without(dialog.links, path)); dialog.form.emit("submit"); await until(() => dialog.disposed || dialog.error); assert.ok(dialog.disposed, dialog.live.textContent); }],
  ["the Board's interface", (f, id, path) => { const { links } = f.shown(id).values; return f.plugin.publicApi().updateTask(id, { links: without(links, path) }, { shown: { links } }); }],
]) test(`of a renamed page and the next page of its name, ${way} unlinks the one that the member removed`, async t => {
  for (const both of [false, true]) for (const gone of both ? [MOVED, BUDGET] : [MOVED]) {
    const f = await realServiceFixture({ notes: { ...PAGES, [BUDGET]: "这期的预算\n" } });
    t.after(() => f.cleanup());
    const { id } = await f.createTask({ title: "跟进", links: [BUDGET, GUIDE] }), note = f.memberNote("alice"), stored = () => parsePersonalTasks(f.memory.texts.get(note)).tasks[0].data.links, before = minutes => Date.now() - minutes * 60000;
    f.memory.put(note, f.memory.texts.get(note).replace(/"(created|updated)At":"[^"]+"/g, (_, step) => `"${step}At":"${new Date(before(120)).toISOString()}"`));
    await f.service.scan();
    await indexed(t, f, [commit(1, written(BUDGET, 1)), { ...commit(2, renamed(BUDGET, MOVED)), at: before(60) }, { ...commit(3, written(BUDGET, 3)), at: before(59) }]);
    if (both) await f.plugin.publicApi().updateTask(id, { links: [MOVED, GUIDE, BUDGET] }, { shown: { links: [MOVED, GUIDE] } });
    await unlink(f, id, gone);
    const left = both ? [MOVED, GUIDE, BUDGET].filter(path => path !== gone).sort() : [GUIDE];
    assert.deepEqual([[...f.shown(id).values.links].sort(), [...stored()].sort()], [left, left], gone);
  }
});

test("an agent that names the next page of a name in place of the renamed page gets that page, and one that sends the links it read changes none", async t => {
  const { f, id, links } = await renamedAndReplaced(t, [BUDGET, GUIDE]), update = values => f.service.updateTask(id, values);
  await update({ title: "只改标题", links: f.shown(id).values.links });
  assert.deepEqual(links()[0], [MOVED, GUIDE].sort());
  const other = await renamedAndReplaced(t, [BUDGET, GUIDE]);
  await other.f.service.updateTask(other.id, { links: [BUDGET, GUIDE] });
  assert.deepEqual(other.links(), [[BUDGET, GUIDE].sort(), [BUDGET, GUIDE].sort()]);
});

test("a task in a shared record shows the page it was made for, also when another page has that page's old name", async t => {
  const f = await realServiceFixture({ notes: { ...PAGES, [BUDGET]: "这期的预算\n" } });
  t.after(() => f.cleanup());
  const { moves } = await indexed(t, f, [commit(1, written(BUDGET, 1)), commit(2, renamed(BUDGET, MOVED)), commit(3, written(BUDGET, 3))]);
  const { followTasks } = f.moduleOf("orbit-board/src/ui.js"), madeAt = minute => ({ values: { note: BUDGET }, history: [{ id: "made", at: new Date(Date.parse("2026-12-01T09:00:00Z") + minute * 60000).toISOString(), patch: { note: BUDGET } }] });
  assert.deepEqual(followTasks({ moves }, [madeAt(1.5), madeAt(4)]).map(({ values }) => values.note), [MOVED, BUDGET]);
});

test("a save stores the new place of a linked document that moved, and two links to one document become one", async t => {
  const f = await realServiceFixture({ notes: { ...PAGES, [BUDGET]: "预算\n" } });
  t.after(() => f.cleanup());
  const { id } = await f.createTask({ title: "跟进", links: [BUDGET, GUIDE, MOVED] }), stored = () => parsePersonalTasks(f.memory.texts.get(f.memberNote("alice"))).tasks[0].data.links;
  f.app.vault.adapter.remove(BUDGET);
  await indexed(t, f, [commit(1, written(BUDGET, 1)), commit(2, renamed(BUDGET, MOVED))]);
  await f.settle();
  assert.deepEqual(f.shown(id).values.links, [MOVED, GUIDE]);
  const dialog = editor(f, id);
  dialog.setField("links", [...dialog.links, PLAN]);
  dialog.form.emit("submit");
  await f.settle();
  assert.deepEqual([dialog.disposed, stored()], [true, [MOVED, GUIDE, PLAN]]);
});
