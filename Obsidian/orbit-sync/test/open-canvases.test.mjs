import assert from "node:assert/strict";
import { test } from "node:test";
import { WATCH_DELAY_MS } from "../../orbit-testkit/disk.mjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { canvasText, HISTORY_DELAY } from "../../orbit-testkit/obsidian/canvas-view.mjs";
import { SAVE_DELAY } from "../../orbit-testkit/obsidian/views.mjs";
import { live } from "./canvas-story.mjs";

const PATH = "Board.canvas", MOVED = "Plans/Board.canvas";
const card = (id, more = {}) => ({ id, type: "text", text: "text of " + id, x: 0, y: 0, width: 250, height: 60, ...more });
const arrow = (fromNode, toNode) => ({ id: fromNode + toNode, fromNode, fromSide: "right", toNode, toSide: "left" });
const board = (nodes, edges = [arrow("a", "b")]) => canvasText({ nodes, edges });
const START = board([card("a"), card("b")]);
const edited = change => text => { const value = JSON.parse(text); change(value); return canvasText(value); };
const adds = (...cards) => edited(({ nodes }) => { nodes.push(...cards.map(item => (typeof item === "string" ? card(item) : item))); });
const sets = (id, more) => edited(({ nodes }) => { Object.assign(nodes.find(node => node.id === id), more); });
const idsIn = text => JSON.parse(text).nodes.map(({ id }) => id).sort().join(" ");
const cardIn = (text, id) => JSON.parse(text).nodes.find(node => node.id === id);

async function open(t, { text = START, tabs = 1, guard = "first", drawn = [] } = {}) {
  const host = createObsidian({ canvas: true, files: { [PATH]: text, "Note.md": "note\n" } });
  t.after(() => host.dispose());
  const { app, vault, disk, clock, obsidian } = await host.start(), file = vault.getFileByPath(PATH), records = [], over = [];
  const { OpenNotes } = host.sandbox().source("orbit-sync/src/open-notes.js");
  const heldConflicts = {
    open: async (path, disputes) => disputes.map(({ conflict, other }) => { records.push({ path, ...conflict, other }); return String(records.length); }),
    close: async (ids, lasting) => { over.push(...ids.filter(id => !lasting.has(id))); },
  };
  const notes = new OpenNotes({ app, active: true, log: null, engine: { heldConflicts, locate: async () => {}, markDirty() {} } });
  let release = guard === "first" ? notes.guard(obsidian.MarkdownView) : () => {};
  t.after(() => release());
  const show = async (kind = "tab") => { const leaf = app.workspace.getLeaf(kind); await clock.until(leaf.openFile(file)); return leaf; }, leaves = [];
  for (let i = 0; i < tabs; i++) leaves.push(await show(i ? "window" : "tab"));
  for (const { view } of leaves) for (const id of drawn) view.canvas.createTextNode({ id, pos: { x: 0, y: 0 } });
  if (guard === "late") release = notes.guard(obsidian.MarkdownView);
  let writes = 0;
  vault.on("modify", () => { writes++; });
  const views = leaves.map(leaf => leaf.view), [view] = views;
  return {
    ...host, app, vault, disk, clock, file, notes, records, leaves, views, view, show, canvas: view?.canvas,
    release: () => release(), writes: () => writes, lasting: () => records.filter((record, i) => !over.includes(String(i + 1))),
    onDisk: () => disk.text(PATH), shown: () => views.map(item => item.getViewData()),
    draw: (id, item = view) => item.canvas.createTextNode({ id, pos: { x: 0, y: 0 }, text: "text of " + id }),
    land: change => { disk.outside.write(PATH, change(disk.text(PATH))); },
    async pull(change) { disk.outside.write(PATH, change(disk.text(PATH))); await clock.advance(WATCH_DELAY_MS + 100); },
    rest: () => clock.advance(3 * SAVE_DELAY),
  };
}

test("what a member has just drawn or written in a canvas stays, on the screen and in the file, when a colleague's change of the same canvas arrives", async t => {
  const h = await open(t), editor = h.canvas.nodes.get("b").startEditing();
  h.draw("mine");
  editor.replaceRange(", my words", { line: 0, ch: Infinity }, undefined, "input.type");
  await h.pull(adds("theirs"));
  assert.equal(idsIn(h.view.getViewData()), "a b mine theirs");
  assert.equal(cardIn(h.view.getViewData(), "b").text, "text of b, my words");
  await h.rest();
  assert.equal(h.onDisk(), h.view.getViewData());
  assert.deepEqual([h.records, h.view.dirty, h.view.saving, h.notices.length], [[], false, false, 0]);
});

test("a canvas whose save waits behind a landing pull writes both changes instead of its own text alone", async t => {
  const h = await open(t);
  h.draw("mine");
  let landed;
  const turn = new Promise(resolve => { landed = resolve; });
  void h.vault.adapter.queue(async () => { await turn; h.land(adds("theirs")); });
  const saved = h.view.save();
  h.draw("later");
  landed();
  await h.clock.until(saved);
  await h.rest();
  assert.equal(idsIn(h.onDisk()), "a b later mine theirs");
  assert.deepEqual([h.view.getViewData(), h.records], [h.onDisk(), []]);
});

test("where a member and a colleague changed the same card, the member's version stays and one record keeps the colleague's; what else changed in the card is joined", async t => {
  const h = await open(t), editor = h.canvas.nodes.get("a").startEditing();
  editor.replaceRange(", mine", { line: 0, ch: Infinity }, undefined, "input.type");
  await h.pull(sets("a", { text: "text of a, theirs", color: "4" }));
  await h.rest();
  assert.deepEqual([cardIn(h.onDisk(), "a").text, cardIn(h.onDisk(), "a").color], ["text of a, mine", "4"]);
  assert.equal(h.view.getViewData(), h.onDisk());
  assert.deepEqual(h.lasting().map(({ path, kind, pointer, ours, theirs }) => ({ path, kind, pointer: JSON.stringify(pointer), ours: JSON.parse(ours), theirs: JSON.parse(theirs) })), [
    { path: PATH, kind: "json", pointer: JSON.stringify(["nodes", { id: "a" }, "text"]), ours: "text of a, mine", theirs: "text of a, theirs" },
  ]);
});

test("a card in which a member is writing stays when a colleague removes it, and one that a colleague removes elsewhere goes", async t => {
  const h = await open(t), editor = h.canvas.nodes.get("a").startEditing();
  editor.replaceRange(", mine", { line: 0, ch: Infinity }, undefined, "input.type");
  await h.pull(edited(value => { value.nodes = []; value.edges = []; }));
  await h.rest();
  assert.equal(idsIn(h.onDisk()), "a");
  assert.equal(h.view.getViewData(), h.onDisk());
});

test("the card in which a member is writing keeps its editor and its cursor while other cards change, and nothing is typed twice", async t => {
  const h = await open(t), node = h.canvas.nodes.get("b"), editor = node.startEditing();
  editor.setCursor({ line: 0, ch: 4 });
  for (const [i, letter] of [..." or more"].entries()) {
    editor.replaceSelection(letter, "input.type");
    if (i % 2) await h.pull(sets("a", { x: 10 * i }));
  }
  await h.rest();
  assert.deepEqual([editor.getValue(), editor.getCursor(), node.isEditing], ["text or more of b", { line: 0, ch: 12 }, true]);
  assert.ok(h.canvas.nodes.get("b") === node, "the card is still the same one");
  assert.deepEqual([cardIn(h.onDisk(), "b").text, cardIn(h.onDisk(), "a").x], ["text or more of b", 70]);
});

test("two members who start drawing in a new, still empty canvas both keep their cards, without a record", async t => {
  const h = await open(t, { text: "" });
  h.draw("mine");
  await h.pull(() => board([card("theirs")], []));
  await h.rest();
  assert.equal(idsIn(h.onDisk()), "mine theirs");
  assert.deepEqual([h.view.getViewData(), h.records], [h.onDisk(), []]);
});

const indented = text => JSON.stringify(JSON.parse(text), null, 2) + "\n", withoutSides = edited(({ edges }) => { for (const edge of edges) { delete edge.fromSide; delete edge.toSide; } });
const LAYOUTS = { "Obsidian's layout": START, "another program's layout": indented(START), "an arrow without its sides, which Obsidian fills in": withoutSides(START), "an empty file": "", "an empty object": "{}" };

test("opening, looking at and closing a canvas writes nothing and adds no undo step, whatever its file looks like", async t => {
  for (const [name, text] of Object.entries(LAYOUTS)) {
    const h = await open(t, { text }), steps = h.canvas.history.data.length;
    for (let i = 0; i < 3; i++) await h.clock.until(h.notes.meetAll());
    assert.equal(h.canvas.history.data.length, steps, name);
    await h.clock.until(h.leaves[0].detach());
    await h.rest();
    assert.deepEqual([h.writes(), h.onDisk()], [0, text], name);
  }
});

test("a canvas that another program writes is joined card by card, and what Obsidian fills in by itself adds neither a write nor an undo step", async t => {
  for (const written of [indented, withoutSides]) {
    const h = await open(t, { text: written(START) });
    h.draw("mine");
    await h.pull(text => written(adds("theirs")(text)));
    await h.rest();
    assert.equal(idsIn(h.onDisk()), "a b mine theirs");
    assert.deepEqual([idsIn(h.view.getViewData()), h.records], ["a b mine theirs", []]);
    const writes = h.writes(), steps = h.canvas.history.data.length;
    await h.pull(text => written(adds("later")(text)));
    for (let i = 0; i < 3; i++) await h.clock.until(h.notes.meetAll());
    await h.rest();
    assert.deepEqual([idsIn(h.view.getViewData()), h.canvas.history.data.length, h.writes() - writes], ["a b later mine theirs", steps, 1]);
  }
});

test("a canvas file that has become unreadable leaves the open canvas alone; once the member draws, the canvas is written and a record keeps the unreadable text", async t => {
  const h = await open(t), broken = START.slice(0, -20) + "<<<<<<<";
  await h.pull(() => broken);
  await h.rest();
  assert.deepEqual([h.onDisk(), h.view.getViewData(), h.records], [broken, START, []]);
  h.draw("mine");
  await h.rest();
  assert.equal(idsIn(h.onDisk()), "a b mine");
  assert.deepEqual([h.view.getViewData(), h.lasting().map(({ other }) => other)], [h.onDisk(), [broken]]);
});

test("a canvas file that cannot be read when it is opened stays as it is", async t => {
  const broken = START.slice(0, -20), h = await open(t, { text: broken });
  await h.clock.until(h.notes.meetAll());
  await h.rest();
  assert.deepEqual([h.onDisk(), h.view.file, h.writes()], [broken, null, 0]);
});

test("a canvas that another program has emptied while the member draws gets the member's canvas back, with its arrows and a record", async t => {
  const h = await open(t);
  h.draw("mine");
  await h.pull(() => "");
  await h.rest();
  assert.equal(idsIn(h.onDisk()), "a b mine");
  assert.equal(JSON.parse(h.onDisk()).edges.length, 1);
  assert.equal(h.lasting().length, 1);
});

test("a canvas open in a tab and in a window of its own shows and saves what is drawn in both, beside a colleague's change", async t => {
  const h = await open(t, { tabs: 2 }), [first, second] = h.views;
  h.draw("first", first);
  h.draw("second", second);
  await h.pull(adds("theirs"));
  await h.rest();
  assert.equal(idsIn(h.onDisk()), "a b first second theirs");
  assert.deepEqual(h.shown().map(idsIn), Array(2).fill("a b first second theirs"));
  assert.deepEqual([h.records, first.dirty, second.dirty], [[], false, false]);
});

test("a card removed in one tab stays out although the other tab still shows it unsaved", async t => {
  const h = await open(t, { tabs: 2 }), [first, second] = h.views;
  h.draw("first", first);
  await h.rest();
  assert.deepEqual(h.shown().map(idsIn), Array(2).fill("a b first"));
  second.canvas.deleteNode(second.canvas.nodes.get("first"));
  h.draw("other", first);
  await h.pull(adds("theirs"));
  await h.rest();
  assert.deepEqual([idsIn(h.onDisk()), ...h.shown().map(idsIn)], Array(3).fill("a b other theirs"));
});

test("while a member drags a card or draws an arrow, a colleague's change does not disturb the pointer, and both are there after the drop", async t => {
  const h = await open(t), [a, b] = h.canvas.nodes.values(), drag = h.canvas.dragNode(a);
  drag.move({ x: 300, y: 200 });
  await h.pull(adds("theirs"));
  assert.deepEqual([a.x, a.y, idsIn(h.onDisk())], [300, 200, "a b theirs"]);
  drag.drop();
  await h.rest();
  assert.deepEqual([idsIn(h.onDisk()), cardIn(h.onDisk(), "a").x, h.view.getViewData()], ["a b theirs", 300, h.onDisk()]);
  const line = h.canvas.drawEdge("ba", b);
  await h.pull(adds("more"));
  line.drop(a);
  await h.rest();
  assert.deepEqual([idsIn(h.onDisk()), JSON.parse(h.onDisk()).edges.map(({ id }) => id).sort()], ["a b more theirs", ["ab", "ba"]]);
  assert.equal(h.view.getViewData(), h.onDisk());
});

test("after a drag that changes nothing, the canvas shows the colleague's change at the next commit step", async t => {
  const h = await open(t), drag = h.canvas.dragNode(h.canvas.nodes.get("b"));
  drag.move({ x: 30, y: 0 });
  await h.pull(adds("theirs"));
  drag.cancel();
  await h.clock.until(h.notes.meetAll());
  assert.deepEqual([h.view.getViewData(), h.writes()], [h.onDisk(), 1]);
});

test("closing a canvas right after drawing keeps the card, also when a colleague's change lands in that moment", async t => {
  const h = await open(t);
  h.draw("mine");
  h.land(adds("theirs"));
  await h.clock.until(h.leaves[0].detach());
  await h.rest();
  assert.equal(idsIn(h.onDisk()), "a b mine theirs");
});

test("one undo after a colleague's change takes back what the member drew and leaves the colleague's card, and redo brings it again", async t => {
  const h = await open(t);
  h.draw("one");
  await h.clock.advance(HISTORY_DELAY);
  h.draw("two");
  await h.pull(adds("theirs"));
  const seen = [];
  for (const step of ["undo", "undo", "undo", "redo", "redo", "redo"]) { h.canvas[step](); seen.push(idsIn(h.view.getViewData())); }
  assert.deepEqual(seen, ["a b one theirs", "a b theirs", "a b theirs", "a b one theirs", "a b one theirs two", "a b one theirs two"]);
  h.canvas.undo();
  await h.rest();
  assert.equal(idsIn(h.onDisk()), "a b one theirs");
});

test("undo never takes back what a colleague wrote in the member's own card, nor brings back a card that a colleague removed", async t => {
  const h = await open(t), editor = h.canvas.nodes.get("a").startEditing();
  editor.replaceRange(", mine", { line: 0, ch: Infinity }, undefined, "input.type");
  await h.clock.advance(HISTORY_DELAY);
  h.draw("one");
  await h.rest();
  await h.pull(sets("a", { text: "text of a, mine, theirs" }));
  await h.pull(sets("one", { color: "2" }));
  await h.pull(edited(value => { value.nodes = value.nodes.filter(({ id }) => id !== "b"); value.edges = []; }));
  for (const step of ["undo", "undo", "undo", "redo", "redo", "redo"]) {
    h.canvas[step]();
    assert.deepEqual([idsIn(h.view.getViewData()), cardIn(h.view.getViewData(), "a").text], ["a one", "text of a, mine, theirs"], step);
  }
});

test("a card stays in the canvas when its first save fails, and the next commit step writes it", async t => {
  for (const kind of ["read", "write"]) {
    const h = await open(t);
    h.disk.faults.fail(kind === "read" ? "readFile" : "writeFile", { path: PATH, code: "EBUSY" });
    h.draw("mine");
    await assert.rejects(h.clock.until(h.view.save()), { code: "EBUSY" });
    assert.equal(idsIn(h.view.getViewData()), "a b mine", kind);
    await h.clock.until(h.notes.meetAll());
    assert.equal(idsIn(h.onDisk()), "a b mine", kind);
    assert.equal(h.view.dirty, false, kind);
  }
});

test("when the team renames a canvas, its tab goes along with the card that is not saved yet, and the old name stays gone", async t => {
  const h = await open(t);
  h.draw("mine");
  h.notes.expect(new Map([[PATH, MOVED]]));
  const text = adds("theirs")(h.onDisk());
  h.disk.outside.mkdir("Plans");
  h.disk.outside.remove(PATH);
  h.disk.outside.write(MOVED, text);
  await h.clock.advance(WATCH_DELAY_MS + 200);
  await h.clock.until(h.notes.settle());
  await h.rest();
  assert.deepEqual([h.disk.text(PATH), idsIn(h.disk.text(MOVED))], [null, "a b mine theirs"]);
  assert.deepEqual([h.view.file?.path, h.view.getViewData()], [MOVED, h.disk.text(MOVED)]);
});

test("a canvas that the team deletes while a member draws in it comes back with the member's card", async t => {
  const h = await open(t);
  h.draw("mine");
  h.notes.expect(new Map([[PATH, ""]]));
  h.disk.outside.remove(PATH);
  await h.clock.advance(WATCH_DELAY_MS + 200);
  const gone = await h.clock.until(h.notes.settle());
  await h.rest();
  assert.equal(idsIn(h.onDisk()), "a b mine");
  assert.deepEqual(gone.map(({ path, deleted }) => ({ path, deleted })), [{ path: PATH, deleted: true }]);
});

test("a canvas is guarded with what is drawn in it when it was open before Orbit Sync started, and when it is the first one opened afterwards", async t => {
  for (const [guard, tabs] of [["late", 1], ["first", 0]]) {
    const h = await open(t, { guard, tabs, drawn: ["mine"] }), view = h.view || (await h.show()).view;
    h.draw(guard, view);
    await h.pull(adds("theirs"));
    await h.rest();
    assert.equal(idsIn(h.onDisk()), `a b ${guard}${tabs ? " mine" : ""} theirs`);
    assert.equal(view.getViewData(), h.onDisk());
  }
});

test("without Orbit Sync, saving the open pages before they are archived leaves a canvas to Obsidian", async t => {
  const h = await open(t, { text: indented(START), guard: "never" }), { saveOpenNote } = h.sandbox().source("orbit-core/storage/open-editor.js");
  assert.equal(await h.clock.until(saveOpenNote(h.app, h.file)), "clean");
  assert.deepEqual([h.writes(), h.onDisk()], [0, indented(START)]);
});

test("when Orbit Sync stops, Obsidian's canvas view is as it was", async t => {
  const h = await open(t), proto = Object.getPrototypeOf(h.view), own = ["loadFileInternal", "writeData", "setData", "save", "onDelete"].filter(name => Object.hasOwn(proto, name));
  assert.ok(own.length >= 3, "the view is guarded");
  h.release();
  assert.deepEqual(own.filter(name => Object.hasOwn(proto, name)), []);
  h.draw("mine");
  await h.pull(adds("theirs"));
  assert.equal(idsIn(h.view.getViewData()), "a b theirs");
});

for (let seed = 1; seed <= 24; seed++) {
  test(`whatever a member and a colleague do in one canvas at the same time, no card, word or arrow is lost, no removed card returns, and every tab, the disk and the team end with one canvas (story ${seed})`, () => live(seed));
}
