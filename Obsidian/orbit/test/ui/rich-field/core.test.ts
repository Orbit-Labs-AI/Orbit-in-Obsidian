import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import {
  byOrbit,
  flattenOneLine,
  isComposingKey,
  oneLine,
  setLocked,
  unlocked,
} from "../../../src/ui/rich-field/core.ts";

test("flattenOneLine joins LF and CRLF lines and strips leading horizontal whitespace on continuations", () => {
  assert.equal(flattenOneLine("first\nsecond"), "first second");
  assert.equal(flattenOneLine("first\r\n  \tsecond\n\tthird"), "first second third");
  assert.equal(flattenOneLine("single line"), "single line");
});

test("oneLine flattens input.merge, input.complete, byOrbit, input.paste, input.type and set transactions", () => {
  const allowedEvents = ["input.merge", "input.complete", "input.paste", "input.drop", "input.type", "set"] as const;
  for (const userEvent of allowedEvents) {
    const state = EditorState.create({ doc: "Old title", extensions: [oneLine] });
    const next = state.update({
      changes: { from: 0, to: state.doc.length, insert: "New line 1\n  line 2" },
      userEvent,
    }).state;
    assert.equal(next.doc.lines, 1, userEvent);
    assert.equal(next.doc.toString(), "New line 1 line 2", userEvent);
  }

  const stateOrbit = EditorState.create({ doc: "Old title", extensions: [oneLine] });
  const nextOrbit = stateOrbit.update({
    changes: { from: 0, to: stateOrbit.doc.length, insert: "Remote 1\nRemote 2" },
    annotations: byOrbit.of("box"),
  }).state;
  assert.equal(nextOrbit.doc.toString(), "Remote 1 Remote 2");
});

test("oneLine rejects raw Enter newline insertions without an allowed userEvent or byOrbit annotation", () => {
  const state = EditorState.create({ doc: "Title", extensions: [oneLine] });
  const next = state.update({ changes: { from: 5, insert: "\n" }, userEvent: "input" }).state;
  assert.equal(next.doc.toString(), "Title");
});

test("setLocked blocks user edits while still allowing byOrbit transactions", () => {
  let state = EditorState.create({ doc: "hello", extensions: [unlocked] });
  const fakeView = {
    dispatch(spec: Parameters<EditorState["update"]>[0]) {
      state = state.update(spec).state;
    },
  };

  setLocked(fakeView as never, true);
  assert.equal(state.readOnly, true);

  const blocked = state.update({ changes: { from: 5, insert: " world" }, userEvent: "input.type" }).state;
  assert.equal(blocked.doc.toString(), "hello");

  const allowed = state.update({
    changes: { from: 5, insert: " synced" },
    annotations: byOrbit.of("box"),
  }).state;
  assert.equal(allowed.doc.toString(), "hello synced");

  setLocked(fakeView as never, false);
  assert.equal(state.readOnly, false);
  const typed = state.update({ changes: { from: 5, insert: "!" }, userEvent: "input.type" }).state;
  assert.equal(typed.doc.toString(), "hello!");
});

test("isComposingKey recognizes isComposing, keyCode 229, and EditorView.composing", () => {
  assert.equal(isComposingKey({ isComposing: true, keyCode: 13 } as KeyboardEvent), true);
  assert.equal(isComposingKey({ isComposing: false, keyCode: 229 } as KeyboardEvent), true);
  assert.equal(isComposingKey({ isComposing: false, keyCode: 13 } as KeyboardEvent, { composing: true } as never), true);
  assert.equal(isComposingKey({ isComposing: false, keyCode: 13 } as KeyboardEvent, { composing: false } as never), false);
});
