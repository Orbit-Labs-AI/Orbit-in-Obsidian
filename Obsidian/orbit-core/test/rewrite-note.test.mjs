import assert from "node:assert/strict";
import { test } from "node:test";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { WATCH_DELAY_MS } from "../../orbit-testkit/disk.mjs";

const PATH = "Plan.md", TEXT = "---\nadded: 2026-12-01\n---\nPlan\n", CHANGED = /changed a moment ago/;
const LIVE = { mode: "source", source: false }, SOURCE = { mode: "source", source: true }, READING = { mode: "preview" };
const signed = text => text.replace("---\n", "---\nAuthor: bob\n");
const plain = text => text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");

async function open(t, { text = TEXT, panes = [LIVE] } = {}) {
  const host = createObsidian({ files: { [PATH]: text, "Other.md": "Other\n" } });
  t.after(() => host.dispose());
  const { app, vault, disk, clock } = await host.start(), file = vault.getFileByPath(PATH), views = [];
  for (const state of panes) {
    const leaf = app.workspace.getLeaf("tab");
    await leaf.openFile(file, { state });
    views.push(leaf.view);
  }
  const { rewriteNote, rewriteProperties } = host.sandbox().source("orbit-core/storage/open-editor.js"), [view] = views;
  return {
    ...host, app, vault, disk, clock, file, view, views, onDisk: () => disk.text(PATH), shown: () => views.map(pane => pane.getViewData()),
    type: (more, pane = view) => { const { editor } = pane; editor.replaceRange(more, editor.offsetToPos(editor.getValue().length), undefined, "input.type"); },
    change: (edit, note = file) => clock.until(rewriteNote(app, note, edit)),
    changeProperties: edit => clock.until(rewriteProperties(app, file, edit)),
  };
}

for (const [name, state] of [["Live Preview", LIVE], ["Source mode", SOURCE]]) {
  test(`in ${name} one undo after a plugin has changed the note takes back what the member typed, and redo brings it again`, async t => {
    const h = await open(t, { panes: [state] });
    h.type("typed\n");
    await h.clock.advance(2500);
    await h.change(signed);
    assert.deepEqual([h.onDisk(), h.shown()], [signed(TEXT) + "typed\n", [signed(TEXT) + "typed\n"]]);
    h.view.editor.undo();
    assert.deepEqual(h.shown(), [signed(TEXT)]);
    h.view.editor.redo();
    assert.deepEqual(h.shown(), [signed(TEXT) + "typed\n"]);
    h.view.editor.undo();
    await h.clock.advance(2500);
    assert.equal(h.onDisk(), signed(TEXT));
  });
}

test("a plugin's change of a note in Reading view stays when the member goes back to editing and presses undo, which takes back what was typed", async t => {
  const h = await open(t), { source, preview } = h.view.modes;
  h.type("typed\n");
  await h.clock.advance(2500);
  await h.clock.until(h.view.setMode(preview));
  await h.change(signed);
  await h.clock.until(h.view.setMode(source));
  h.view.editor.undo();
  await h.clock.advance(3000);
  assert.deepEqual([h.onDisk(), h.shown()], [signed(TEXT), [signed(TEXT)]]);
});

test("a change goes on top of words that are not saved yet, in one write that leaves nothing to save", async t => {
  const h = await open(t);
  let writes = 0;
  h.vault.on("modify", () => { writes++; });
  h.type("typed\n");
  await h.change((text, saved) => { assert.deepEqual([text, saved], [TEXT + "typed\n", TEXT]); return signed(text); });
  assert.equal(h.onDisk(), signed(TEXT) + "typed\n");
  assert.equal(h.view.dirty, false);
  await h.clock.advance(3000);
  assert.deepEqual([writes, h.onDisk(), h.notices.length], [1, signed(TEXT) + "typed\n", 0]);
  h.view.editor.undo();
  assert.deepEqual(h.shown(), [signed(TEXT)]);
});

test("one undo after Orbit has edited a task in whose lines the member has just typed takes back the typed word alone, and the task stays readable", async t => {
  const id = "00000001-0000-4000-8000-000000000001", stamp = "2026-12-01T08:00:00.000Z", context = { path: PATH };
  const task = { version: 1, id, owner: "bob", title: "Call the printer", status: "todo", assignees: ["bob"], editors: [], permission: "team", priority: "none", createdAt: stamp, createdBy: "bob", updatedAt: stamp, updatedBy: "bob" };
  for (const patch of [{ status: "in-progress" }, { priority: "high" }, { due: "2026-12-30" }, { labels: ["print"] }, { assignees: ["bob", "alice"] }, { title: "Call the new printer" }]) {
    for (const place of ["Call the printer ^orbit-", "Ask for the price."]) {
      const h = await open(t, { text: TEXT }), { appendTask, updatePersonalTask, parsePersonalTasks } = h.sandbox().source("orbit-core/collab/personal-tasks.js"), { editor } = h.view;
      await h.change(text => appendTask(text, task, "Ask for the price.", context));
      const at = editor.getValue().indexOf(place) + place.replace(" ^orbit-", "").length;
      editor.replaceRange(" today", editor.offsetToPos(at), undefined, "input.type");
      await h.change(text => updatePersonalTask(text, id, { ...patch, updatedAt: "2026-12-23T09:00:00.000Z" }, context));
      const edited = h.view.getViewData(), read = text => parsePersonalTasks(text).tasks.map(({ data }) => ({ ...data }));
      editor.undo();
      assert.equal(h.view.getViewData(), edited.replace(" today", ""), `${Object.keys(patch)} beside ${place}`);
      assert.deepEqual(read(h.view.getViewData()), read(edited));
    }
  }
});

test("every pane shows the change at once, and what is typed in one goes on being its own undo step", async t => {
  const h = await open(t, { panes: [LIVE, SOURCE, READING] });
  h.type("typed\n");
  await h.clock.advance(20);
  await h.change(signed);
  assert.deepEqual(h.shown(), Array(3).fill(signed(TEXT) + "typed\n"));
  h.view.editor.undo();
  await h.clock.advance(3000);
  assert.deepEqual([h.shown(), h.onDisk()], [Array(3).fill(signed(TEXT)), signed(TEXT)]);
});

test("a pane that has not noticed another program's change yet shows that change together with the plugin's", async t => {
  const h = await open(t, { panes: [LIVE, READING] });
  h.disk.outside.write(PATH, TEXT.replace("Plan", "Plan from Git"));
  await h.change(signed);
  const both = signed(TEXT).replace("Plan", "Plan from Git");
  assert.deepEqual([h.onDisk(), h.shown()], [both, [both, both]]);
  await h.clock.advance(3000);
  assert.deepEqual([h.onDisk(), h.shown(), h.notices.length], [both, [both, both], 0]);
});

test("words typed over a text that another program has replaced stop the change: nothing is written, nothing is lost, and the person hears why", async t => {
  const h = await open(t), pulled = TEXT.replace("Plan", "Plan from Git");
  h.type("typed\n");
  h.disk.outside.write(PATH, pulled);
  await assert.rejects(h.change(() => assert.fail("no text to change")), { code: "CONFLICT", message: CHANGED });
  assert.deepEqual([h.onDisk(), h.shown(), h.view.dirty], [pulled, [TEXT + "typed\n"], true]);
  await h.clock.advance(WATCH_DELAY_MS + 100);
  await h.change(signed);
  assert.equal(h.onDisk(), signed(pulled) + "typed\n");
});

test("a save of Obsidian that begins while the change waits for its turn is waited for", async t => {
  const h = await open(t);
  h.type("typed\n");
  const gate = h.disk.faults.hold("readFile", { path: PATH }), changed = h.change(signed);
  await gate.reached;
  const saved = h.view.save();
  h.type("more\n");
  gate.release();
  await Promise.all([changed, saved]);
  await h.clock.advance(3000);
  assert.deepEqual([h.onDisk(), h.shown(), h.notices.length], [signed(TEXT) + "typed\nmore\n", [signed(TEXT) + "typed\nmore\n"], 0]);
});

test("after a write that fails neither the file nor a pane holds the change, and what is typed is still there to be saved", async t => {
  for (const typed of ["", "typed\n"]) {
    const h = await open(t, { panes: [LIVE, READING] });
    if (typed) h.type(typed);
    await h.clock.advance(20);
    h.disk.faults.fail("writeFile", { path: PATH, code: "EBUSY" });
    await assert.rejects(h.change(signed), { code: "EBUSY" });
    h.disk.faults.assertUsed();
    assert.deepEqual([h.onDisk(), h.shown(), h.view.dirty], [TEXT, [TEXT + typed, TEXT + typed], Boolean(typed)]);
    await h.clock.advance(3000);
    assert.equal(h.onDisk(), TEXT + typed);
    await h.change(signed);
    assert.deepEqual([h.onDisk(), h.shown()], [signed(TEXT) + typed, Array(2).fill(signed(TEXT) + typed)]);
    h.view.editor.undo();
    assert.equal(h.view.getViewData(), signed(TEXT));
  }
});

test("a pane that missed a pull shows the pulled text, not its old one, when the write after it fails", async t => {
  const h = await open(t), pulled = TEXT.replace("Plan", "Plan from Git");
  h.disk.outside.write(PATH, pulled);
  await h.vault.read(h.file);
  h.disk.faults.fail("writeFile", { path: PATH, code: "EBUSY" });
  await assert.rejects(h.change(signed), { code: "EBUSY" });
  await h.clock.advance(3000);
  assert.deepEqual([h.onDisk(), h.shown(), h.view.dirty], [pulled, [pulled], false]);
});

test("a file cut off in the middle by a full disk is made whole by the next change", async t => {
  const h = await open(t);
  h.type("typed\n");
  h.disk.faults.tear("writeFile", { path: PATH, keep: 0.5, code: "ENOSPC" });
  await assert.rejects(h.change(signed), { code: "ENOSPC" });
  assert.notEqual(h.onDisk(), TEXT);
  await h.change(signed);
  assert.deepEqual([h.onDisk(), h.shown()], [signed(TEXT) + "typed\n", [signed(TEXT) + "typed\n"]]);
});

test("the file gets exactly what the plugin returns: its byte order mark and every line end that the change does not touch stay, and the mark goes when the plugin drops it", async t => {
  const mixed = "\uFEFF---\r\nadded: 2026-12-01\r\n---\r\nPlan\nof Windows\r\nand Mac\n", sign = text => text.replace("---\r\n", "---\r\nAuthor: bob\r\n");
  for (const panes of [[LIVE], []]) {
    const h = await open(t, { text: mixed, panes });
    await h.change(text => { assert.equal(text, mixed); return sign(text); });
    assert.equal(h.onDisk(), sign(mixed));
    await h.change(text => text.slice(1));
    assert.equal(h.onDisk(), sign(mixed).slice(1));
    assert.deepEqual(h.shown(), panes.map(() => plain(sign(mixed))));
    await h.clock.advance(3000);
    assert.equal(h.onDisk(), sign(mixed).slice(1), "Obsidian has nothing to save");
  }
});

test("words typed into a note of Windows are handed over in the line ends of its file", async t => {
  const h = await open(t, { text: "\uFEFFPlan\r\n" });
  h.type("typed\n");
  await h.change((text, saved) => { assert.deepEqual([text, saved], ["\uFEFFPlan\r\ntyped\r\n", "\uFEFFPlan\r\n"]); return text + "more\r\n"; });
  assert.deepEqual([h.onDisk(), h.shown()], ["\uFEFFPlan\r\ntyped\r\nmore\r\n", ["Plan\ntyped\nmore\n"]]);
});

test("a change that gives up or changes nothing leaves the file and what is typed alone", async t => {
  const h = await open(t);
  h.type("typed\n");
  await assert.rejects(h.change(() => { throw new Error("not mine"); }), /not mine/);
  assert.deepEqual([h.onDisk(), h.shown(), h.view.dirty], [TEXT, [TEXT + "typed\n"], true]);
  await h.change(text => text);
  await h.clock.advance(3000);
  assert.deepEqual([h.onDisk(), h.shown()], [TEXT + "typed\n", [TEXT + "typed\n"]]);
});

test("a note that is not open is changed in one step, and one that moved away in the meantime is left alone", async t => {
  const h = await open(t, { panes: [] }), other = h.vault.getFileByPath("Other.md");
  await h.change(text => text + "more\n", other);
  assert.equal(h.disk.text("Other.md"), "Other\nmore\n");
  const { process } = h.vault;
  h.vault.process = function (note, edit) { return process.call(this, note, text => { note.path = "Moved.md"; try { return edit(text); } finally { note.path = "Other.md"; } }); };
  await assert.rejects(h.change(() => assert.fail("another note stands here now"), other), { code: "CONFLICT", message: CHANGED });
  assert.equal(h.disk.text("Other.md"), "Other\nmore\n");
});

test("properties that a plugin changes with Obsidian's own writer are no undo step either, and a byte order mark hides none of them", async t => {
  for (const mark of ["", "\uFEFF"]) {
    const h = await open(t, { text: mark + TEXT }), tagged = TEXT.replace("---\nPlan", "tags:\n  - audit\n---\nPlan");
    h.type("typed\n");
    await h.changeProperties(properties => { properties.tags = ["audit"]; });
    assert.equal(h.onDisk(), mark + tagged + "typed\n");
    h.view.editor.undo();
    assert.equal(h.view.getViewData(), tagged);
  }
});
