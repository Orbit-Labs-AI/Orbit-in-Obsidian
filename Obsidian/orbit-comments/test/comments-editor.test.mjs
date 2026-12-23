import { test } from "node:test";
import assert from "node:assert/strict";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { commentsHost } from "./helpers-host.mjs";
import { edit, editorScene, keystroke } from "./helpers-editor.mjs";

test("A note reloaded from disk as one replacement keeps its underline on the passage where it kept its context", t => {
  const { mapRange } = commentsHost(t).core("editor-extension.js");
  const body = "Intro line that stays the same.\nThe commented passage sits here inside a sentence.\nTail text after it.\n";
  const quote = "commented passage", from = body.indexOf(quote), to = from + quote.length, added = `${"X".repeat(299)}\n`;
  const step = edit(body, [{ fromA: 0, toA: body.length, insert: added + body }]);
  const range = mapRange({ from, to, mapped: true }, step.changes, step.before, step.after, false);
  assert.equal(step.text.slice(range.from, range.to), quote);
  assert.equal(range.from, from + added.length);
  assert.equal(range.loose, undefined);
  assert.equal(range.mapped, false);
});

test("A short phrase that was cut follows its paste to the copy beside its old context", t => {
  const { mapRange } = commentsHost(t).core("editor-extension.js");
  const original = "alpha beta ab gamma delta. More words here.", from = original.indexOf("ab "), to = from + 2;
  const cutStep = edit(original, [{ fromA: from, toA: to, insert: "" }]);
  const cut = mapRange({ from, to, mapped: true }, cutStep.changes, cutStep.before, cutStep.after, true);
  assert.equal(cut.from, cut.to);
  const paste = "zz ab qq / alpha beta ab gamma delta", at = cutStep.text.length;
  const pasteStep = edit(cutStep.text, [{ fromA: at, toA: at, insert: paste }]);
  const pasted = mapRange(cut, pasteStep.changes, pasteStep.before, pasteStep.after, true);
  assert.equal(pasted.from, at + paste.lastIndexOf("ab"));
  assert.equal(pasteStep.text.slice(pasted.from, pasted.to), "ab");
});

test("Typing at the start of a passage nested in another thread redraws the underlines instead of mapping them", t => {
  const { mapRange, decorationsFollow } = commentsHost(t).core("editor-extension.js");
  const text = "outer start inner words end of outer";
  const outer = { from: 0, to: text.length }, inner = { from: text.indexOf("inner"), to: text.indexOf("inner") + 11 };
  const step = edit(text, [{ fromA: inner.from, toA: inner.from, insert: "typed " }]);
  const previous = new Map([["outer", outer], ["inner", inner]]);
  const next = new Map([...previous].map(([id, range]) => [id, mapRange(range, step.changes, step.before, step.after, true)]));
  assert.equal(decorationsFollow(previous, next, step.changes), false);
});

test("Typing away from every passage edge maps the underlines and maps each edge once", t => {
  const { mapRange, decorationsFollow } = commentsHost(t).core("editor-extension.js");
  const text = "a".repeat(5000);
  const previous = new Map(), counts = { walks: 0, maps: 0 };
  for (let index = 0; index < 1000; index++) previous.set(`t${index}`, { from: index * 4 + 1, to: index * 4 + 3 });
  const step = edit(text, [{ fromA: 4500, toA: 4500, insert: "x" }]);
  const changes = {
    iterChanges: visit => { counts.walks++; step.changes.iterChanges(visit); },
    mapPos: (pos, assoc) => { counts.maps++; return step.changes.mapPos(pos, assoc); },
  };
  const next = new Map([...previous].map(([id, range]) => [id, mapRange(range, step.changes, step.before, step.after, true)]));
  assert.equal(decorationsFollow(previous, next, changes), true);
  assert.deepEqual(counts, { walks: 1, maps: 2000 });
});

test("A keystroke in a note without threads rebuilds no decoration and measures no margin", async t => {
  let text = "Plain note without any comment.\nSecond line.\n";
  const { instance, view, counts } = await editorScene(t, { text, threads: [] });
  const places = [];
  instance.rail = { followsText: false, place: () => places.push("place"), cursorAt() {}, cards: new Map(), destroy() {} };
  const sets = counts.sets;
  for (let index = 0; index < 20; index++) text = keystroke(instance, view, 5 + index, "k");
  assert.equal(counts.sets, sets);
  assert.deepEqual(places, []);
});

test("A keystroke inside a line of a commented note maps the underlines and leaves the margin in place", async t => {
  let text = "First line holds the passage here.\nSecond line.\nThird line.\n";
  const from = text.indexOf("passage"), to = from + 7;
  const { instance, view, counts } = await editorScene(t, { text, threads: [{ id: "t1", from, to }] });
  assert.ok(instance.anchors.has("t1"));
  const places = [];
  instance.rail = { followsText: true, place: () => places.push("place"), cursorAt() {}, cards: new Map(), destroy() {} };
  const sets = counts.sets, maps = counts.maps;
  text = keystroke(instance, view, text.indexOf("Second") + 2, "x");
  assert.equal(counts.sets, sets);
  assert.equal(counts.maps, maps + 1);
  assert.deepEqual(places, []);
  text = keystroke(instance, view, 0, "New first line\n");
  assert.deepEqual(places, ["place"]);
});

test("The editor excludes embedded live editors by their facet or by their container when no facet is available", async t => {
  const text = "hello", calls = [];
  const facet = { define(spec) { calls.push(spec); return { live: true }; } };
  const { host, plugin, view, attach, instance } = await editorScene(t, { text, facet });
  const live = host.box.source("orbit-core/ui/live-editor.js").getLiveEditorFacet();
  assert.ok(live?.live);
  assert.equal(calls.length, 1);
  const embedded = createEditor({ text, contentDOM: view.dom.createDiv("cm-editor").createDiv("cm-content") }).cm;
  embedded.state.facet = requested => requested === live;
  const sent = t.mock.method(embedded, "dispatch"), note = t.mock.method(view, "dispatch");
  const excluded = attach(embedded);
  assert.equal(excluded.embedded, true);
  assert.ok(excluded.context() === null);
  assert.equal(instance.embedded, false);
  assert.ok(instance.context());
  plugin.refreshCommentEditors();
  assert.equal(sent.mock.callCount(), 0);
  assert.ok(note.mock.callCount() > 0);

  const fallback = await editorScene(t, { text });
  assert.ok(!fallback.host.box.source("orbit-core/ui/live-editor.js").getLiveEditorFacet());
  const wrapper = fallback.view.dom.createDiv("orbit-live-editor");
  const child = createEditor({ contentDOM: wrapper.createDiv("cm-editor").createDiv("cm-content") }).cm;
  const nested = fallback.attach(child);
  assert.equal(nested.embedded, true);
  assert.ok(nested.context() === null);
});
