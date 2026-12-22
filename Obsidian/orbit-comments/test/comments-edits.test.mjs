import { test } from "node:test";
import assert from "node:assert/strict";

import { commentRecord, errorsOf, nextFrame, press, settle, threadScene, toastAction } from "./helpers-threads.mjs";

const CHANGED = "This comment changed while you were editing it. Compare your text with the latest version, then save again.";
const LATEST = "The latest version of this comment:";
const thread = () => [commentRecord("t1", { owner: "bob" }), commentRecord("c1", { parentId: "t1", text: "Short", at: "2026-11-20T11:00:00.000Z" })];
const savedEdits = scene => scene.state.calls.filter(([name]) => name === "edit").map(([, id, patch]) => [id, patch.text]);
const changeElsewhere = (scene, patch, heads) => { const own = scene.records[1]; Object.assign(own.values, patch); own.heads = heads; scene.state.revision++; };

async function editing(options = {}) {
  const scene = threadScene({ records: thread(), ...options }), device = scene.device(), view = scene.open(device.replies);
  press(view, "Edit");
  await settle();
  device.saveWhenDue();
  return { scene, device, view, save: async () => { scene.composer().options.onSubmit(); await settle(); } };
}

test("an edit whose comment was rewritten elsewhere shows the latest version beside the kept text and saves at the second press", async () => {
  const { scene, view, save } = await editing();
  scene.composer().type("Short, now rewritten at length");
  changeElsewhere(scene, { text: "Short, from the laptop" }, ["h-laptop"]);
  await save();
  assert.deepEqual(savedEdits(scene), []);
  assert.deepEqual(errorsOf(view), [CHANGED]);
  assert.equal(scene.composer().getValue(), "Short, now rewritten at length");
  assert.ok(view.root.textContent.includes(LATEST));
  assert.ok(view.root.textContent.includes("Short, from the laptop"));
  await save();
  assert.deepEqual(savedEdits(scene), [["c1", "Short, now rewritten at length"]]);
  assert.deepEqual(scene.state.calls.at(-1)[3].expectedHeads, ["h-laptop"]);
  assert.deepEqual(errorsOf(view), []);
});

test("an edit is saved at once when the comment's words stayed the same meanwhile", async () => {
  const { scene, view, save } = await editing();
  scene.composer().type("Short, now rewritten at length");
  changeElsewhere(scene, { resolved: true }, ["h-resolved"]);
  await save();
  assert.deepEqual(savedEdits(scene), [["c1", "Short, now rewritten at length"]]);
  assert.deepEqual(errorsOf(view), []);
});

test("an edit of a reply is saved although its thread changed meanwhile", async () => {
  const { scene, view, save } = await editing({
    edit: (id, patch, write, options) => {
      if (options.expectedTopicHeads.join() !== "h-thread") throw new Error("Document thread changed. Review it before replying.");
      return write(id, patch);
    },
  });
  scene.composer().type("Short, now rewritten at length");
  scene.records[0].heads = ["h-thread"];
  scene.state.revision++;
  await save();
  assert.deepEqual(errorsOf(view), []);
  assert.equal(scene.records[1].values.text, "Short, now rewritten at length");
});

test("words typed while an edit is being written are saved by the next press", async () => {
  let written = null;
  const { scene, view, save } = await editing({ edit: (id, patch, write) => new Promise(resolve => { written = () => resolve(write(id, patch)); }) });
  scene.composer().type("First version");
  await save();
  scene.composer().type("First version, and a sentence typed while it was saving");
  written();
  await settle();
  assert.equal(scene.composer().getValue(), "First version, and a sentence typed while it was saving");
  changeElsewhere(scene, { resolved: true }, ["h-resolved"]);
  await save();
  written();
  await settle();
  assert.deepEqual(errorsOf(view), []);
  assert.equal(scene.records[1].values.text, "First version, and a sentence typed while it was saving");
});

test("an edit in progress is offered again after Obsidian closes, with the latest version when the comment changed in between", async () => {
  const { scene, device, view } = await editing();
  scene.composer().type("Short, now rewritten at length");
  device.saveWhenDue();
  view();
  const later = scene.open(scene.device().replies);
  press(later, "Edit");
  await settle();
  assert.equal(scene.composer().getValue(), "Short, now rewritten at length");
  assert.equal(later.root.textContent.includes(LATEST), false);
  later();
  changeElsewhere(scene, { text: "Short, from the laptop" }, ["h-laptop"]);
  const changed = scene.open(scene.device().replies);
  press(changed, "Edit");
  await settle();
  assert.equal(scene.composer().getValue(), "Short, now rewritten at length");
  assert.ok(changed.root.textContent.includes(LATEST));
  assert.ok(changed.root.textContent.includes("Short, from the laptop"));
});

test("leaving an edit with Escape or Cancel offers the words back", async () => {
  for (const leave of [scene => scene.composer().options.onEscape(), (_scene, view) => press({ root: view.root.querySelector(".orbit-discussion-edit") }, "Cancel")]) {
    const { scene, device, view } = await editing();
    scene.composer().type("Short, now rewritten at length");
    device.saveWhenDue();
    leave(scene, view);
    device.saveWhenDue();
    assert.equal(scene.stored(), null);
    await nextFrame();
    toastAction(scene.doc).emit("click");
    await settle();
    assert.equal(scene.composer().getValue(), "Short, now rewritten at length");
    device.saveWhenDue();
    assert.ok(JSON.stringify(scene.stored()).includes("now rewritten at length"));
  }
});

test("an edit that a view still holds from the build before the update opens with its words", async () => {
  const scene = threadScene({ records: thread() }), held = new Map([["document:t1", { text: "", open: true, parentId: "", editDrafts: { c1: "Short, half rewritten" } }]]);
  const view = scene.open(held);
  press(view, "Edit");
  await settle();
  assert.equal(scene.composer().getValue(), "Short, half rewritten");
});

test("an edit that cannot be saved leaves the focus where the reader went meanwhile, and takes it back only when nothing has it", async () => {
  for (const [away, returns] of [[true, false], [false, true]]) {
    let refuse = null;
    const { scene, save } = await editing({ edit: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) }), elsewhere = scene.doc.createElement("input");
    scene.doc.body.appendChild(elsewhere);
    scene.composer().type("Short, now rewritten at length");
    await save();
    if (away) elsewhere.focus(); else scene.doc.activeElement = scene.doc.body;
    refuse();
    await settle();
    assert.equal(scene.composer().hasFocus(), returns);
    assert.equal(scene.doc.activeElement === elsewhere, away);
  }
});

test("leaving an edit without a change asks nothing", async () => {
  const { scene } = await editing();
  scene.composer().options.onEscape();
  await nextFrame();
  assert.equal(toastAction(scene.doc) === undefined, true);
});
