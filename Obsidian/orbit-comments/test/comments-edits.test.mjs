import { test } from "node:test";
import assert from "node:assert/strict";

import { commentRecord, errorsOf, press, rowOf, threadScene, toastAction } from "./helpers-threads.mjs";

const CHANGED = "This comment changed while you were editing it. Compare your text with the latest version, then save again.";
const LATEST = "The latest version of this comment:";
const TOPIC_CHANGED = "This topic changed while you were editing. Read its latest version, then save again.";
const CONFIRM_FIRST = "Confirm every comment conflict before saving.";
const pressIn = (view, id, label) => press({ root: rowOf(view, id) }, label);
const thread = () => [commentRecord("t1", { owner: "bob" }), commentRecord("c1", { parentId: "t1", text: "Short", at: "2026-11-20T11:00:00.000Z" })];
const savedEdits = scene => scene.state.calls.filter(([name]) => name === "edit").map(([, id, patch]) => [id, patch.text]);
const changeElsewhere = (scene, patch, heads) => { const own = scene.records[1]; Object.assign(own.values, patch); own.heads = heads; scene.state.revision++; };

for (const edition of ["team", "personal"]) test(`Undo expires in every ${edition} discussion without another edit`, async t => {
  const now = "2026-12-01T12:00:00Z", records = thread();
  records[1].values.deleted = true;
  records[1].history.push({ at: now, by: "alice", patch: { deleted: true } });
  const scene = threadScene(t, { records }), { clock } = scene;
  if (edition === "personal") {
    const events = ["orbit-personal:comments"];
    t.after(scene.box.core("edition.js").useEdition({ edition, service: () => scene.api, events: { thread: events, posted: events } }));
  }
  const views = [scene.open(new Map()), scene.open(new Map())];
  t.after(() => views.forEach(view => view()));
  const counts = () => views.map(view => view.root.querySelectorAll(".orbit-discussion-undo").length);
  await clock.advance(7900);
  assert.deepEqual(counts(), [1, 1]);
  await clock.advance(400);
  assert.deepEqual(counts(), [0, 0]);
});

async function editing(t, options = {}) {
  const scene = threadScene(t, { records: thread(), ...options }), device = scene.device(), view = scene.open(device.replies);
  press(view, "Edit");
  await scene.clock.settle();
  device.saveWhenDue();
  return { scene, device, view, save: async () => { scene.composer().submit(); await scene.clock.settle(); } };
}

test("an edit whose comment was rewritten elsewhere shows the latest version beside the kept text and saves at the second press", async t => {
  const { scene, view, save } = await editing(t);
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

test("an edit is saved at once when the comment's words stayed the same meanwhile", async t => {
  const { scene, view, save } = await editing(t);
  scene.composer().type("Short, now rewritten at length");
  changeElsewhere(scene, { resolved: true }, ["h-resolved"]);
  await save();
  assert.deepEqual(savedEdits(scene), [["c1", "Short, now rewritten at length"]]);
  assert.deepEqual(errorsOf(view), []);
});

test("an edit of a reply is saved although its thread changed meanwhile", async t => {
  const { scene, view, save } = await editing(t, {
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

test("words typed while an edit is being written are saved by the next press", async t => {
  let written = null;
  const { scene, view, save } = await editing(t, { edit: (id, patch, write) => new Promise(resolve => { written = () => resolve(write(id, patch)); }) });
  scene.composer().type("First version");
  await save();
  scene.composer().type("First version, and a sentence typed while it was saving");
  written();
  await scene.clock.settle();
  assert.equal(scene.composer().getValue(), "First version, and a sentence typed while it was saving");
  changeElsewhere(scene, { resolved: true }, ["h-resolved"]);
  await save();
  written();
  await scene.clock.settle();
  assert.deepEqual(errorsOf(view), []);
  assert.equal(scene.records[1].values.text, "First version, and a sentence typed while it was saving");
});

test("an edit in progress is offered again after Obsidian closes, with the latest version when the comment changed in between", async t => {
  const { scene, device, view } = await editing(t);
  scene.composer().type("Short, now rewritten at length");
  device.saveWhenDue();
  view();
  const later = scene.open(scene.device().replies);
  press(later, "Edit");
  await scene.clock.settle();
  assert.equal(scene.composer().getValue(), "Short, now rewritten at length");
  assert.equal(later.root.textContent.includes(LATEST), false);
  later();
  changeElsewhere(scene, { text: "Short, from the laptop" }, ["h-laptop"]);
  const changed = scene.open(scene.device().replies);
  press(changed, "Edit");
  await scene.clock.settle();
  assert.equal(scene.composer().getValue(), "Short, now rewritten at length");
  assert.ok(changed.root.textContent.includes(LATEST));
  assert.ok(changed.root.textContent.includes("Short, from the laptop"));
});

test("leaving an edit with Escape or Cancel offers the words back", async t => {
  for (const leave of [scene => scene.composer().escape(), (_scene, view) => press({ root: view.root.querySelector(".orbit-discussion-edit") }, "Cancel")]) {
    const { scene, device, view } = await editing(t);
    scene.composer().type("Short, now rewritten at length");
    device.saveWhenDue();
    leave(scene, view);
    device.saveWhenDue();
    assert.equal(scene.stored(), null);
    await scene.clock.frame();
    toastAction(scene.doc).click();
    await scene.clock.settle();
    assert.equal(scene.composer().getValue(), "Short, now rewritten at length");
    device.saveWhenDue();
    assert.ok(JSON.stringify(scene.stored()).includes("now rewritten at length"));
  }
});

test("an edit that a view still holds from the build before the update opens with its words", async t => {
  const scene = threadScene(t, { records: thread() }), held = new Map([["document:t1", { text: "", open: true, parentId: "", editDrafts: { c1: "Short, half rewritten" } }]]);
  const view = scene.open(held);
  press(view, "Edit");
  await scene.clock.settle();
  assert.equal(scene.composer().getValue(), "Short, half rewritten");
});

test("an edit that cannot be saved leaves the focus where the reader went meanwhile, and takes it back only when nothing has it", async t => {
  for (const [away, returns] of [[true, false], [false, true]]) {
    let refuse = null;
    const { scene, save } = await editing(t, { edit: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) }), elsewhere = scene.doc.createElement("input");
    scene.doc.body.appendChild(elsewhere);
    scene.composer().type("Short, now rewritten at length");
    await save();
    if (away) elsewhere.focus(); else scene.doc.activeElement.blur();
    refuse();
    await scene.clock.settle();
    assert.equal(scene.composer().hasFocus(), returns);
    assert.equal(scene.doc.activeElement === elsewhere, away);
  }
});

test("each of two views saves the words of its own form, also when both comments began with the same words", async t => {
  const scene = threadScene(t, { records: [commentRecord("t1", { owner: "bob" }), ...["c1", "c2"].map(id => commentRecord(id, { parentId: "t1", text: "Same words" }))] });
  const device = scene.device(), left = scene.open(device.replies), right = scene.open(device.replies);
  pressIn(left, "c1", "Edit");
  scene.form(left).type("Meant for the first comment");
  pressIn(right, "c2", "Edit");
  scene.form(right).type("Meant for the second comment");
  scene.form(left).submit();
  await scene.clock.settle();
  assert.deepEqual(savedEdits(scene), [["c1", "Meant for the first comment"]]);
  assert.equal(scene.form(right).getValue(), "Meant for the second comment");
  scene.form(right).submit();
  await scene.clock.settle();
  assert.deepEqual(savedEdits(scene), [["c1", "Meant for the first comment"], ["c2", "Meant for the second comment"]]);
  device.saveWhenDue();
  assert.equal(scene.stored(), null);
});

test("Save publishes the words that stood in the form when it was pressed, and words typed after that stay unpublished", async t => {
  let refreshed = null;
  const { scene, device, view, save } = await editing(t, { refresh: () => new Promise(resolve => { refreshed = resolve; }) });
  scene.form(view).type("Approved wording");
  await save();
  scene.form(view).type("Approved wording, and an unfinished private sentence");
  refreshed();
  await scene.clock.settle();
  assert.deepEqual(savedEdits(scene), [["c1", "Approved wording"]]);
  assert.equal(scene.form(view).getValue(), "Approved wording, and an unfinished private sentence");
  device.saveWhenDue();
  assert.ok(JSON.stringify(scene.stored()).includes("unfinished private sentence"));
  await save();
  refreshed();
  await scene.clock.settle();
  assert.deepEqual(errorsOf(view), []);
  assert.deepEqual(savedEdits(scene).at(-1), ["c1", "Approved wording, and an unfinished private sentence"]);
});

test("Undo of a discarded edit ends with the first new words and never replaces them, also when the account changed in between", async t => {
  for (const between of [() => {}, device => { device.keeper.useAccount("bob"); device.keeper.useAccount("alice"); }]) {
    const { scene, device, view, save } = await editing(t);
    scene.form(view).type("Abandoned first attempt");
    scene.form(view).escape();
    await scene.clock.frame();
    const undo = toastAction(scene.doc);
    between(device);
    view.refresh();
    press(view, "Edit");
    await scene.clock.settle();
    scene.form(view).type("The attempt that matters");
    assert.equal(toastAction(scene.doc) === null, between.length === 0);
    undo.click();
    await scene.clock.settle();
    assert.equal(scene.form(view).getValue(), "The attempt that matters");
    device.keeper.flush();
    assert.equal(JSON.stringify(scene.stored()).includes("Abandoned"), false);
    await save();
    assert.deepEqual(savedEdits(scene), [["c1", "The attempt that matters"]]);
  }
});

test("Undo brings a discarded edit back into a form that was opened again and not changed", async t => {
  const { scene, view, save } = await editing(t);
  scene.form(view).type("Worth keeping after all");
  scene.form(view).escape();
  await scene.clock.frame();
  press(view, "Edit");
  await scene.clock.settle();
  assert.equal(scene.form(view).getValue(), "Short");
  toastAction(scene.doc).click();
  await scene.clock.settle();
  assert.equal(scene.form(view).getValue(), "Worth keeping after all");
  await save();
  assert.deepEqual(savedEdits(scene), [["c1", "Worth keeping after all"]]);
});

test("the consent to resolve a conflict counts only for the versions that were shown with it", async t => {
  const clash = (own, heads, words) => Object.assign(own, { heads, conflicts: { text: words.map(value => ({ value })) } });
  const records = thread(), { scene, view, save } = await editing(t, { records: [records[0], clash(records[1], ["h1", "h2"], ["Mine", "From the laptop"])] });
  const box = () => view.root.querySelector(".orbit-discussion-edit").querySelector("input:last-of-type"), agree = () => box().click();
  scene.form(view).type("Both joined");
  agree();
  clash(scene.records[1], ["h1", "h3"], ["Mine", "From the phone"]);
  scene.state.revision++;
  await save();
  assert.deepEqual(savedEdits(scene), []);
  assert.ok(view.root.textContent.includes("From the phone"));
  assert.equal(Boolean(box().checked), false);
  await save();
  assert.deepEqual(savedEdits(scene), []);
  assert.deepEqual(errorsOf(view), [CONFIRM_FIRST]);
  agree();
  await save();
  assert.deepEqual(savedEdits(scene), [["c1", "Both joined"]]);
  assert.deepEqual([scene.state.calls.at(-1)[3].expectedHeads, scene.state.calls.at(-1)[3].resolve], [["h1", "h3"], true]);
});

test("an edit of a reply asks once when the discussion's first comment was rewritten meanwhile, and shows it", async t => {
  for (const during of ["the typing", "the save"]) {
    let late = null;
    const { scene, view, save } = await editing(t, { refresh: async () => { late?.(); late = null; } });
    const rewrite = () => { scene.records[0].values.text = "Quite another question"; scene.records[0].heads = ["h-rewritten"]; scene.state.revision++; };
    scene.form(view).type("My answer, reworded");
    if (during === "the typing") { rewrite(); view.refresh(); } else late = rewrite;
    await save();
    assert.deepEqual(savedEdits(scene), [], during);
    assert.deepEqual(errorsOf(view), [TOPIC_CHANGED], during);
    assert.ok(view.root.querySelector(".orbit-discussion-edit").textContent.includes("Quite another question"), during);
    assert.equal(scene.form(view).getValue(), "My answer, reworded");
    await save();
    assert.deepEqual(savedEdits(scene), [["c1", "My answer, reworded"]], during);
    assert.deepEqual(scene.state.calls.at(-1)[3].expectedTopicHeads, ["h-rewritten"]);
  }
});

test("an edit that cannot be saved leaves the focus in a reply that is being written in the same discussion", async t => {
  let refuse = null;
  const { scene, view, save } = await editing(t, { edit: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) });
  scene.form(view).type("Short, now rewritten at length");
  await save();
  view.compose();
  scene.reply(view).focus();
  scene.reply(view).type("A fresh reply");
  refuse();
  await scene.clock.settle();
  assert.equal(scene.reply(view).hasFocus(), true);
  assert.equal(scene.form(view).hasFocus(), false);
});

test("an edit in progress is open again with its words, without taking the focus, when its thread is shown after Obsidian closed", async t => {
  const { scene, device, view } = await editing(t);
  scene.form(view).type("Short, half rewritten");
  device.saveWhenDue();
  view();
  scene.doc.activeElement.blur();
  const later = scene.open(scene.device().replies);
  await scene.clock.settle();
  assert.equal(scene.form(later)?.getValue(), "Short, half rewritten");
  assert.equal(scene.form(later).hasFocus(), false);
});

test("an edit that reached the journal before Obsidian closed is not offered again", async t => {
  let finish = null;
  const { scene, device, view, save } = await editing(t, { edit: (id, patch, write) => { write(id, patch); return new Promise(resolve => { finish = resolve; }); } });
  scene.form(view).type("Saved after all");
  await save();
  device.saveWhenDue();
  view();
  const next = scene.device(), later = scene.open(next.replies);
  await scene.clock.settle();
  assert.equal(scene.form(later) === undefined, true);
  press(later, "Edit");
  await scene.clock.settle();
  assert.equal(scene.form(later).getValue(), "Saved after all");
  assert.equal(later.root.textContent.includes(LATEST), false);
  next.saveWhenDue();
  assert.equal(scene.stored(), null);
  finish();
  await scene.clock.settle();
});

test("an edit stays open when its comment is deleted elsewhere, and saving it brings the comment back", async t => {
  const { scene, view, save } = await editing(t);
  scene.form(view).type("Short, now rewritten at length");
  changeElsewhere(scene, { deleted: true }, ["h-deleted"]);
  await save();
  assert.deepEqual(savedEdits(scene), []);
  assert.deepEqual(errorsOf(view), [CHANGED]);
  assert.equal(scene.form(view)?.getValue(), "Short, now rewritten at length");
  await save();
  assert.deepEqual(scene.state.calls.at(-1)[2], { text: "Short, now rewritten at length", deleted: false });
});

test("an edit that was shown the latest version is not asked again when only the comment's state changes after that", async t => {
  const { scene, view, save } = await editing(t);
  scene.form(view).type("Short, now rewritten at length");
  changeElsewhere(scene, { text: "Short, from the laptop" }, ["h-laptop"]);
  await save();
  changeElsewhere(scene, { resolved: true }, ["h-resolved"]);
  await save();
  assert.deepEqual(savedEdits(scene), [["c1", "Short, now rewritten at length"]]);
  assert.deepEqual(scene.state.calls.at(-1)[3].expectedHeads, ["h-resolved"]);
});

for (const focused of [false, true]) test(`the words of an edit whose comment was deleted for good move before the reply in a ${focused ? "focused" : "blurred"} box`, async t => {
  const { scene, device, view } = await editing(t);
  scene.form(view).type("Short, now rewritten at length");
  view.compose();
  scene.reply(view).type("A reply begun meanwhile");
  if (focused) scene.reply(view).focus(); else scene.doc.activeElement.blur();
  scene.records.splice(1, 1);
  scene.api.hidden = (_kind, id) => (id === "c1" ? { receipt: "gone", actor: "bob", at: new Date(0).toISOString() } : null);
  scene.state.revision++;
  view.refresh();
  assert.equal(scene.form(view) === undefined, true);
  assert.equal(scene.reply(view).getValue(), "Short, now rewritten at length\n\nA reply begun meanwhile");
  assert.deepEqual(errorsOf(view), ["The comment you were editing was deleted. Your text is in the reply box."]);
  if (focused) {
    assert.ok(scene.reply(view).hasFocus());
    scene.reply(view).type(`${scene.reply(view).getValue()}!`);
    assert.equal(scene.reply(view).getValue(), "Short, now rewritten at length\n\nA reply begun meanwhile!");
  }
  device.keeper.flush();
  assert.equal(scene.stored().length, 1);
});

test("Escape while an edit is being saved discards nothing, and its words are offered again only if the save fails", async t => {
  for (const fails of [false, true]) {
    let finish = null;
    const { scene, device, view, save } = await editing(t, { edit: (id, patch, write) => new Promise((resolve, reject) => { finish = () => (fails ? reject(new Error("offline")) : resolve(write(id, patch))); }) });
    scene.form(view).type("Short, now rewritten at length");
    await save();
    scene.form(view).escape();
    await scene.clock.frame();
    assert.equal(toastAction(scene.doc) === null, true);
    assert.equal(scene.form(view) === undefined, true);
    finish();
    await scene.clock.settle();
    device.saveWhenDue();
    assert.equal(scene.stored() !== null, fails);
    press(view, "Edit");
    await scene.clock.settle();
    assert.equal(scene.form(view).getValue(), "Short, now rewritten at length");
  }
});

test("Edit in a second view of a discussion continues the edit there, and one view shows its form", async t => {
  const { scene, device, view } = await editing(t), second = scene.open(device.replies);
  scene.form(view).type("Half a sentence");
  press(second, "Edit");
  await scene.clock.settle();
  assert.equal(scene.form(second).getValue(), "Half a sentence");
  assert.equal(scene.form(view) === undefined, true);
  scene.form(second).type("Half a sentence, now whole");
  second();
  await scene.clock.settle();
  assert.equal(scene.form(view)?.getValue(), "Half a sentence, now whole");
});

test("a second view that opens later never takes the form from the view in which an edit is being typed", async t => {
  const { scene, device, view } = await editing(t);
  scene.form(view).type("Half a sentence");
  const editor = scene.form(view), second = scene.open(device.replies);
  await scene.clock.settle();
  assert.ok(scene.form(view) === editor);
  assert.equal(scene.form(second) === undefined, true);
});

test("an edit that fails after its thread was closed says so, and its words are there when the thread opens again", async t => {
  let refuse = null;
  const { scene, device, view, save } = await editing(t, { edit: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) });
  scene.form(view).type("Short, now rewritten at length");
  await save();
  view();
  refuse();
  await scene.clock.settle();
  await scene.clock.frame();
  assert.ok(scene.doc.body.querySelector(".orbit-ui-toast")?.textContent.includes("What you wrote in “a” was not saved. The text is kept there."));
  const later = scene.open(device.replies);
  await scene.clock.settle();
  assert.equal(scene.form(later)?.getValue(), "Short, now rewritten at length");
});

test("a thread that is closed and opened again while an edit is being written closes its form when the edit lands", async t => {
  let land = null;
  const { scene, device, view, save } = await editing(t, { edit: (id, patch, write) => new Promise(resolve => { land = () => resolve(write(id, patch)); }) });
  scene.form(view).type("Short, now rewritten at length");
  await save();
  view();
  const again = scene.open(device.replies);
  await scene.clock.settle();
  land();
  await scene.clock.settle();
  assert.equal(scene.records[1].values.text, "Short, now rewritten at length");
  assert.equal(scene.form(again) === undefined, true);
  assert.ok(scene.doc.body.querySelector(".orbit-ui-toast") === null);
  device.keeper.flush();
  assert.equal(scene.stored(), null);
});

test("leaving an edit without a change asks nothing", async t => {
  const { scene } = await editing(t);
  scene.composer().escape();
  await scene.clock.frame();
  assert.equal(toastAction(scene.doc) === null, true);
});
