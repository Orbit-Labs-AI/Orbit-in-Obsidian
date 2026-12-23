import assert from "node:assert/strict";
import { test } from "node:test";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { WATCH_DELAY_MS } from "../../orbit-testkit/disk.mjs";

const PATH = "Plan.md", TEXT = "---\nadded: 2026-12-01\n---\nPlan\n\nLast line\n", LIVE = { mode: "source", source: false };
const signed = text => text.replace("---\n", "---\nAuthor: bob\n"), pulled = text => text.replace("Last line\n", "Last line\n\nA paragraph of the team\n"), typed = text => text.replace("Plan\n", "Plan typed\n");

async function open(t, panes) {
  const host = createObsidian({ files: { [PATH]: TEXT } });
  t.after(() => host.dispose());
  const { app, vault, disk, clock } = await host.start(), file = vault.getFileByPath(PATH), box = host.sandbox(), views = [];
  for (let i = 0; i < panes; i++) {
    const leaf = app.workspace.getLeaf("tab");
    await leaf.openFile(file, { state: LIVE });
    views.push(leaf.view);
  }
  const { OpenNotes } = box.source("orbit-sync/src/open-notes.js"), { rewriteNote } = box.source("orbit-core/storage/open-editor.js");
  t.after(new OpenNotes({ app, active: true, log: null, engine: null }).guard(views[0].constructor));
  return {
    views, disk, clock, onDisk: () => disk.text(PATH), shown: () => views.map(view => view.getViewData()),
    type: ({ editor }, word) => editor.replaceRange(word, { line: editor.getValue().split("\n").indexOf("Plan"), ch: 4 }, undefined, "input.type"),
    orbit: edit => clock.until(rewriteNote(app, file, edit)),
    async pull(edit) { disk.outside.write(PATH, edit(disk.text(PATH))); await clock.advance(WATCH_DELAY_MS + 100); },
  };
}

for (const [name, order] of [["Orbit writes and the team's pull lands", ["orbit", "pull"]], ["the team's pull lands and Orbit writes", ["pull", "orbit"]]]) {
  test(`with Orbit Sync on, one undo after ${name} takes back what the member typed and nothing else, and redo brings it again`, async t => {
    const h = await open(t, 1), [view] = h.views, all = pulled(signed(TEXT));
    h.type(view, " typed");
    await h.clock.advance(2500);
    for (const step of order) await h[step](step === "orbit" ? signed : pulled);
    assert.deepEqual([h.onDisk(), h.shown()], [typed(all), [typed(all)]]);
    view.editor.undo();
    assert.deepEqual(h.shown(), [all]);
    view.editor.redo();
    assert.deepEqual(h.shown(), [typed(all)]);
    view.editor.undo();
    await h.clock.advance(3000);
    assert.deepEqual([h.onDisk(), h.shown()], [all, [all]]);
  });
}

test("with Orbit Sync on, what the team and Orbit write while the note is in Reading view stays when the member goes back to editing, where each undo takes back one thing the member did", async t => {
  const h = await open(t, 1), [view] = h.views, { source, preview } = view.modes, all = pulled(signed(TEXT)), marked = text => text.replace("added: 2026-12-01", "added: 2026-12-02");
  h.type(view, " typed");
  await h.clock.advance(2500);
  await h.clock.until(view.setMode(preview));
  await h.pull(pulled);
  preview.set(marked(view.getViewData()));
  view.onInternalDataChange();
  await h.clock.until(view.save());
  await h.orbit(signed);
  assert.deepEqual([h.onDisk(), h.shown()], [marked(typed(all)), [marked(typed(all))]]);
  await h.clock.until(view.setMode(source));
  view.editor.undo();
  assert.deepEqual(h.shown(), [typed(all)], "the property that was changed in Reading view");
  view.editor.undo();
  assert.deepEqual(h.shown(), [all], "the words typed before");
  view.editor.undo();
  await h.clock.advance(3000);
  assert.deepEqual([h.onDisk(), h.shown()], [all, [all]], "and nothing else");
});

test("with Orbit Sync on, neither pane of a note can undo what Orbit wrote into both while the member was still typing", async t => {
  const h = await open(t, 2), [first, second] = h.views;
  h.type(first, " typed");
  await h.clock.advance(20);
  await h.orbit(signed);
  assert.deepEqual([h.onDisk(), h.shown()], [typed(signed(TEXT)), Array(2).fill(typed(signed(TEXT)))]);
  second.editor.undo();
  assert.equal(second.getViewData(), typed(signed(TEXT)), "nothing was typed in this pane");
  first.editor.undo();
  await h.clock.advance(3000);
  assert.deepEqual([h.onDisk(), h.shown()], [signed(TEXT), Array(2).fill(signed(TEXT))]);
});
