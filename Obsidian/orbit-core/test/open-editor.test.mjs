import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";

const { saveOpenNote, unsavedTexts, hasUnsavedText } = createRequire(import.meta.url)("../storage/open-editor.js");

function open(disk, ...panes) {
  const file = { path: "a.md" }, writes = [];
  const at = { disk, file, writes, failure: null };
  let queue = Promise.resolve();
  const process = (note, change) => (queue = queue.catch(() => {}).then(async () => {
    await new Promise(resolve => setImmediate(resolve));
    const next = change(at.disk);
    if (next === at.disk) return next;
    if (at.failure) throw at.failure;
    writes.push(next);
    return (at.disk = next);
  }));
  at.views = panes.map(({ shown = disk, saved = disk, dirty = false, ...rest }) => ({ file, lastSavedData: saved, dirty, saving: false, savePromise: null, text: shown, getViewData() { return this.text; }, ...rest }));
  [at.view] = at.views;
  at.app = printsAs({ vault: { process }, workspace: { getLeavesOfType: () => [...at.views.map(view => ({ view })), { view: { file: { path: "other.md" } } }, { view: null }] } }, describeApp);
  at.save = () => saveOpenNote(at.app, file);
  return at;
}

test("the current mode supplies the text even when empty, and an unreadable pane never borrows the hidden source", () => {
  const file = { path: "a.md" }, view = { file, editor: { getValue: () => "disk\n" } };
  const unsaved = () => hasUnsavedText([{ view }], file, "\uFEFFdisk\r\n");
  assert.equal(unsaved(), false);
  view.getViewData = () => "";
  assert.equal(unsaved(), true);
  view.getViewData = () => undefined;
  assert.equal(unsaved(), true);
});

test("a note with no loaded editor never enters the vault write queue to save typing", async () => {
  for (const at of [open("text"), open("text", { shown: "", saved: null, dirty: true })]) {
    at.app.vault.process = () => assert.fail("no pane can supply text to save");
    assert.equal(await at.save(), "clean");
  }
});

test("text the member has typed is saved, and a note without unsaved text is left alone", async () => {
  const typed = open("old", { shown: "old, typed", dirty: true }), untouched = open("old", {});
  assert.equal(await typed.save(), "saved");
  assert.equal(typed.disk, "old, typed");
  assert.deepEqual([typed.view.lastSavedData, typed.view.dirty], ["old, typed", false], "Obsidian has nothing left to save");
  assert.equal(await untouched.save(), "clean");
  assert.deepEqual(untouched.writes, []);
});

test("a save never writes over text that reached the file from outside", async () => {
  const states = {
    "typed, and Obsidian has not noticed the new file": { shown: "old, typed", saved: "old", dirty: true },
    "an untouched pane that kept the old text": { shown: "old", saved: "new", dirty: false },
    "an untouched pane that has not noticed the new file": { shown: "old", saved: "old", dirty: false },
  };
  for (const [name, state] of Object.entries(states)) {
    const at = open("new", state);
    assert.equal(await at.save(), "changed", name);
    assert.equal(at.disk, "new", name);
    assert.deepEqual([at.view.text, at.view.lastSavedData, at.view.dirty], [state.shown, state.saved, state.dirty], `${name}: the pane is left as it was`);
  }
});

test("a change that another plugin makes in the same moment is never lost, whichever of the two comes first", async () => {
  const first = open("one, two", { shown: "one, two, typed", dirty: true }), second = open("one, two", { shown: "one, two, typed", dirty: true });
  const edit = at => at.app.vault.process(at.file, text => text.replace("one", "ONE"));
  const edited = edit(first), refused = first.save();
  assert.equal(await refused, "changed");
  await edited;
  assert.deepEqual([first.disk, first.view.text], ["ONE, two", "one, two, typed"]);
  const saved = second.save(), later = edit(second);
  assert.equal(await saved, "saved");
  await later;
  assert.equal(second.disk, "ONE, two, typed");
});

test("text typed while the save waits for its turn is saved with it", async () => {
  const at = open("old", { shown: "old, typed", dirty: true }), saved = at.save();
  at.view.text = "old, typed, and more";
  assert.equal(await saved, "saved");
  assert.equal(at.disk, "old, typed, and more");
});

test("a save that is still running is waited for, and a failed one is reported instead of being taken for saved", async () => {
  const running = open("old", { shown: "old, typed", saved: "old, typed", saving: true });
  running.view.savePromise = new Promise(resolve => setTimeout(() => { running.disk = "old, typed"; running.view.saving = false; resolve(); }, 5));
  assert.equal(await running.save(), "clean");
  const failed = open("old", { shown: "old, typed", saving: true, savePromise: Promise.reject(new Error("EBUSY")) });
  assert.equal(await failed.save(), "changed");
  assert.equal(failed.view.text, "old, typed");
});

test("a write that fails is reported, and the text stays unsaved in the editor", async () => {
  const at = open("old", { shown: "old, typed", dirty: true });
  at.failure = Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
  await assert.rejects(at.save(), { code: "EBUSY" });
  assert.deepEqual([at.disk, at.view.text, at.view.lastSavedData, at.view.dirty], ["old", "old, typed", "old", true]);
  at.failure = null;
  assert.equal(await at.save(), "saved");
});

test("the file keeps its line ends and its byte-order mark, and these alone are no unsaved text", async () => {
  const same = open("\uFEFFone\r\ntwo\r\n", { shown: "one\ntwo\n", saved: "one\r\ntwo\r\n", dirty: true });
  assert.equal(await same.save(), "clean");
  assert.deepEqual(same.writes, []);
  const typed = open("\uFEFFone\r\ntwo\r\n", { shown: "one\ntwo\ntyped\n", saved: "one\r\ntwo\r\n", dirty: true });
  assert.equal(await typed.save(), "saved");
  assert.equal(typed.disk, "\uFEFFone\r\ntwo\r\ntyped\r\n");
});

test("a pane that is still loading, or that shows another note by now, writes nothing", async () => {
  const loading = open("text", { shown: "", saved: null, dirty: true });
  assert.equal(await loading.save(), "clean");
  const moved = open("text", { shown: "text, typed", dirty: true }), saved = moved.save();
  moved.view.file = { path: "b.md" };
  assert.equal(await saved, "clean");
  assert.deepEqual([loading.writes, moved.writes], [[], []]);
});

test("whoever is about to take a file learns which open notes hold words that may not be on the disk", () => {
  const at = open("old", { shown: "typed", dirty: true }, { shown: "old" }, { shown: "being saved", saving: true }, { shown: "a view without the flag", dirty: null });
  at.app.workspace.iterateAllLeaves = visit => [...at.views.map(view => ({ view })), { view: null }, { view: { dirty: true, getViewData: () => "no file" } }, { view: { file: { path: "a.png" } } }].forEach(visit);
  assert.deepEqual(unsavedTexts(at.app), ["typed", "being saved", "a view without the flag"].map(text => ({ path: "a.md", text })));
  assert.deepEqual(unsavedTexts({}), []);
});

test("saving a note covers every pane that shows it, and one pane in doubt stops it", async () => {
  const typed = { shown: "old, typed", dirty: true };
  const twins = open("old", typed, { shown: "old, typed" });
  assert.equal(await twins.save(), "saved");
  assert.deepEqual(twins.writes, ["old, typed"]);
  assert.ok(twins.views.every(view => view.lastSavedData === "old, typed" && !view.dirty));
  for (const [name, other] of Object.entries({ "a pane with other typing": { shown: "old, other typing", dirty: true }, "a pane on an older text": { shown: "older", saved: "old" } })) {
    const at = open("old", typed, other);
    assert.equal(await at.save(), "changed", name);
    assert.deepEqual(at.writes, [], name);
  }
});
