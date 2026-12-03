import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { textDoc, changeSet, apply } from "./helpers-editor.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(here, "../src");
const coreDir = path.resolve(srcDir, "../../orbit-core/comments");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { host, cm } = require("../../orbit-collab-core/test/comment-dom.cjs");
const { mapRange } = loadLocal(path.join(coreDir, "editor-extension.js"), host, { overrides: cm });

function edit(text, changes) {
  return { before: textDoc(text), after: textDoc(apply(text, changes)), changes: changeSet(changes), text: apply(text, changes) };
}

test("A note reloaded from disk as one replacement keeps its underline on the passage where it kept its context", () => {
  const body = "Intro line that stays the same.\nThe commented passage sits here inside a sentence.\nTail text after it.\n";
  const quote = "commented passage", from = body.indexOf(quote), to = from + quote.length, added = `${"X".repeat(299)}\n`;
  const step = edit(body, [{ fromA: 0, toA: body.length, insert: added + body }]);
  const range = mapRange({ from, to, mapped: true }, step.changes, step.before, step.after, false);
  assert.equal(step.text.slice(range.from, range.to), quote);
  assert.equal(range.from, from + added.length);
  assert.equal(range.loose, undefined);
  assert.equal(range.mapped, false);
});

test("A short phrase that was cut follows its paste to the copy beside its old context", () => {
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

const { decorationsFollow } = loadLocal(path.join(coreDir, "editor-extension.js"), host, { overrides: cm });

test("Typing at the start of a passage nested in another thread redraws the underlines instead of mapping them", () => {
  const text = "outer start inner words end of outer";
  const outer = { from: 0, to: text.length }, inner = { from: text.indexOf("inner"), to: text.indexOf("inner") + 11 };
  const step = edit(text, [{ fromA: inner.from, toA: inner.from, insert: "typed " }]);
  const previous = new Map([["outer", outer], ["inner", inner]]);
  const next = new Map([...previous].map(([id, range]) => [id, mapRange(range, step.changes, step.before, step.after, true)]));
  assert.equal(decorationsFollow(previous, next, step.changes), false);
});

test("Typing away from every passage edge maps the underlines and maps each edge once", () => {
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

function viewOf(doc, selection = { from: 0, to: 0 }) {
  return { from: selection.from, to: selection.to, empty: selection.from === selection.to, head: selection.to };
}

function editorInstance({ text, threads }) {
  const { countingCodeMirror, editorScene } = helpers;
  const fake = countingCodeMirror();
  const { createCommentsExtension } = loadLocal(path.join(coreDir, "editor-extension.js"), host, { overrides: fake.modules });
  const dom = { closest: () => null, ownerDocument: { activeElement: null } };
  const scene = editorScene({ text, threads, dom });
  const ext = createCommentsExtension(scene.plugin);
  const state = { doc: textDoc(text), selection: { ranges: [{}], main: viewOf(null) }, facet: () => false };
  const view = { dom, scrollDOM: null, state, hasFocus: false, dispatch() { fake.counts.dispatches++; }, requestMeasure() {} };
  scene.source.editor.cm = view;
  const instance = new ext.Type(view);
  return { instance, view, fake, scene };
}

const helpers = await import("./helpers-editor.mjs");

function keystroke(instance, view, text, at, insert) {
  const step = edit(text, [{ fromA: at, toA: at, insert }]);
  const startState = view.state;
  view.state = { ...view.state, doc: step.after, selection: { ranges: [{}], main: viewOf(null, { from: at + insert.length, to: at + insert.length }) } };
  const heightChanged = insert.includes("\n");
  instance.update({ docChanged: true, geometryChanged: true, heightChanged, changes: step.changes, startState, state: view.state, transactions: [{ isUserEvent: event => event === "input", effects: [] }], selectionSet: true });
  return step.text;
}

test("A keystroke in a note without threads rebuilds no decoration and measures no margin", () => {
  let text = "Plain note without any comment.\nSecond line.\n";
  const { instance, view, fake } = editorInstance({ text, threads: [] });
  const places = [];
  instance.rail = { followsText: false, place: () => places.push("place"), cursorAt() {}, cards: new Map(), destroy() {} };
  const sets = fake.counts.sets;
  for (let index = 0; index < 20; index++) text = keystroke(instance, view, text, 5 + index, "k");
  assert.equal(fake.counts.sets, sets);
  assert.deepEqual(places, []);
});

test("A keystroke inside a line of a commented note maps the underlines and leaves the margin in place", () => {
  let text = "First line holds the passage here.\nSecond line.\nThird line.\n";
  const from = text.indexOf("passage"), to = from + 7;
  const { instance, view, fake } = editorInstance({ text, threads: [{ id: "t1", from, to }] });
  assert.ok(instance.anchors.has("t1"));
  const places = [];
  instance.rail = { followsText: true, place: () => places.push("place"), cursorAt() {}, cards: new Map(), destroy() {} };
  const sets = fake.counts.sets, maps = fake.counts.maps;
  text = keystroke(instance, view, text, text.indexOf("Second") + 2, "x");
  assert.equal(fake.counts.sets, sets);
  assert.equal(fake.counts.maps, maps + 1);
  assert.deepEqual(places, []);
  text = keystroke(instance, view, text, 0, "New first line\n");
  assert.deepEqual(places, ["place"]);
});
