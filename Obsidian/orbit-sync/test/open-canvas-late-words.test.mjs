import assert from "node:assert/strict";
import { test } from "node:test";
import { WATCH_DELAY_MS } from "../../orbit-testkit/disk.mjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { canvasText } from "../../orbit-testkit/obsidian/canvas-view.mjs";

const PATH = "Board.canvas", CARD_DELAY = 2000;
const card = id => ({ id, type: "text", text: "text of " + id, x: 0, y: 0, width: 250, height: 60 });

function writesLate(clock, node) {
  const editor = node.startEditing(), before = node.text, { child, canvas } = node;
  const save = () => { if (child.timer === undefined) return; clock.clearTimeout(child.timer); child.timer = undefined; node.text = editor.getValue(); canvas.requestSave(); };
  child.requestSave = { run: save };
  return words => { editor.replaceRange(words, { line: 0, ch: Infinity }, undefined, "input.type"); node.text = before; canvas.data = canvas.getData(); canvas.view.dirty = false; child.timer = clock.setTimeout(save, CARD_DELAY); };
}

for (const [what, change] of [["rewrites", nodes => nodes.map(node => (node.id === "a" ? { ...node, text: "text of a, theirs" } : node))], ["removes", nodes => nodes.filter(node => node.id !== "a")]]) {
  test("what a member writes in a card stays when a colleague " + what + " that card before Obsidian 1.15 has taken the words into the canvas", async t => {
    const host = createObsidian({ canvas: true, files: { [PATH]: canvasText({ nodes: [card("a"), card("b")], edges: [] }) } });
    t.after(() => host.dispose());
    const { app, vault, disk, clock, obsidian } = await host.start(), { OpenNotes } = host.sandbox().source("orbit-sync/src/open-notes.js"), records = [];
    const heldConflicts = { open: async (path, disputes) => disputes.map(({ other }) => String(records.push(other))), close: async () => {} };
    const release = new OpenNotes({ app, active: true, log: null, engine: { heldConflicts, locate: async () => {}, markDirty() {} } }).guard(obsidian.MarkdownView);
    t.after(() => release());
    const leaf = app.workspace.getLeaf("tab");
    await clock.until(leaf.openFile(vault.getFileByPath(PATH)));
    writesLate(clock, leaf.view.canvas.nodes.get("a"))(", mine");
    const value = JSON.parse(disk.text(PATH));
    disk.outside.write(PATH, canvasText({ ...value, nodes: change(value.nodes) }));
    await clock.advance(WATCH_DELAY_MS + 100);
    await clock.advance(10000);
    assert.equal(JSON.parse(disk.text(PATH)).nodes.find(node => node.id === "a")?.text, "text of a, mine");
  });
}
