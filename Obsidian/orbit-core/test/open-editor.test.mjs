import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";

const { saveOpenEditor, saveOpenNote } = createRequire(import.meta.url)("../storage/open-editor.js");

function note(disk, { shown = disk, saved = disk, dirty = false } = {}) {
  const at = { disk, writes: [] };
  at.file = { path: "a.md" };
  at.read = async () => at.disk;
  at.view = {
    file: at.file, lastSavedData: saved, dirty, saving: false, savePromise: null, text: shown,
    getViewData() { return this.text; },
    async save() {
      this.dirty = false;
      if (this.text === this.lastSavedData) return;
      this.lastSavedData = this.text;
      at.writes.push(this.text);
      at.disk = this.text;
    },
  };
  at.save = () => saveOpenEditor(at.view, at.read);
  return at;
}

test("text the member has typed is saved, and a note without unsaved text is left alone", async () => {
  const typed = note("old", { shown: "old, typed", dirty: true }), untouched = note("old");
  assert.equal(await typed.save(), "saved");
  assert.equal(typed.disk, "old, typed");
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
    const at = note("new", state);
    assert.equal(await at.save(), "changed", name);
    assert.equal(at.disk, "new", name);
    assert.equal(at.view.text, state.shown, `${name}: the pane keeps its text`);
  }
});

test("a save that is still running is waited for, and a failed one is reported instead of being taken for saved", async () => {
  const running = note("old", { shown: "old, typed", saved: "old, typed" });
  running.view.saving = true;
  running.view.savePromise = new Promise(resolve => setTimeout(() => { running.disk = "old, typed"; running.view.saving = false; resolve(); }, 5));
  assert.equal(await running.save(), "clean");
  const failed = note("old", { shown: "old, typed", saved: "old" });
  failed.view.saving = true;
  failed.view.savePromise = Promise.reject(new Error("EBUSY"));
  assert.equal(await failed.save(), "changed");
  assert.equal(failed.view.text, "old, typed");
});

test("line ends and a byte-order mark alone are no unsaved text", async () => {
  const at = note("\uFEFFone\r\ntwo\r\n", { shown: "one\ntwo\n", saved: "one\r\ntwo\r\n", dirty: true });
  assert.equal(await at.save(), "clean");
  assert.deepEqual(at.writes, []);
});

test("a pane that is still loading, or that shows another note by now, writes nothing", async () => {
  const loading = note("text", { shown: "", saved: null, dirty: true });
  assert.equal(await loading.save(), "clean");
  const moved = note("text", { shown: "text, typed", dirty: true });
  moved.read = async () => { moved.view.file = { path: "b.md" }; return "text"; };
  assert.equal(await saveOpenEditor(moved.view, moved.read), "changed");
  assert.deepEqual([loading.writes, moved.writes], [[], []]);
});

test("saving a note covers every pane that shows it, and one pane in doubt stops it", async () => {
  const one = note("old", { shown: "old, typed", dirty: true }), app = views => printsAs({ vault: { adapter: { read: one.read } }, workspace: { getLeavesOfType: () => views.map(view => ({ view })) } }, describeApp);
  const twin = Object.assign(Object.create(one.view), { dirty: false });
  assert.equal(await saveOpenNote(app([one.view, twin, { file: { path: "other.md" } }]), one.file), "saved");
  assert.deepEqual(one.writes, ["old, typed"]);
  const stale = { ...one.view, text: "older", lastSavedData: one.disk, dirty: false };
  assert.equal(await saveOpenNote(app([stale]), one.file), "changed");
});
