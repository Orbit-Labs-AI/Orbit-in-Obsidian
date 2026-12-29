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
import type { FieldHost, FieldOptions, Fields } from "../../../src/ui/rich-field/types.ts";

test("flattenOneLine joins LF and CRLF lines and strips leading horizontal whitespace on continuations", () => {
  assert.equal(flattenOneLine("first\nsecond"), "first second");
  assert.equal(flattenOneLine("first\r\n  \tsecond\n\tthird"), "first second third");
  assert.equal(flattenOneLine("single line"), "single line");
});

test("oneLine flattens input.merge, input.complete, byOrbit, input.paste, input.type and set transactions", { tags: ["editor.line-field", "editor.paste-in-field"] }, () => {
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

test("oneLine rejects raw Enter newline insertions without an allowed userEvent or byOrbit annotation", { tags: ["editor.line-field"] }, () => {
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

test("isComposingKey recognizes isComposing, keyCode 229, and EditorView.composing", { tags: ["editor.submit-keys"] }, () => {
  assert.equal(isComposingKey({ isComposing: true, keyCode: 13 } as KeyboardEvent), true);
  assert.equal(isComposingKey({ isComposing: false, keyCode: 229 } as KeyboardEvent), true);
  assert.equal(isComposingKey({ isComposing: false, keyCode: 13 } as KeyboardEvent, { composing: true } as never), true);
  assert.equal(isComposingKey({ isComposing: false, keyCode: 13 } as KeyboardEvent, { composing: false } as never), false);
});

test("FieldOptions requires onSubmit for enter send and shape line while allowing optional onSubmit on short and long", () => {
  const check = (api: Fields, host: FieldHost, box: HTMLElement): void => {
    const okComment: FieldOptions = { label: "Comment" };
    const okLong: FieldOptions = { label: "Desc", shape: "long", enter: "line" };
    const okChat: FieldOptions = { label: "Chat", enter: "send", onSubmit: () => {} };
    const okLine: FieldOptions = { label: "Title", shape: "line", onSubmit: () => {} };
    api.field(host, box, okComment);
    api.field(host, box, okLong);
    api.field(host, box, okChat);
    api.field(host, box, okLine);
    api.composer(host, box, {
      draft: ["chat", "1"],
      label: "Chat",
      enter: "send",
      send: async () => ({ done: true }),
    });
    api.text(host, box, {
      draft: ["title", "1"],
      label: "Title",
      shape: "line",
      base: { text: "Hello", revision: "r1" },
      send: async () => ({ done: true }),
    });
    api.show(host, box, { shape: "line", text: "Hello" });
  };
  type RequireFalse<T extends false> = T;
  type RequireTrue<T extends true> = T;
  type SendWithoutSubmit = RequireFalse<{ readonly label: string; readonly enter: "send" } extends FieldOptions ? true : false>;
  type LineWithoutSubmit = RequireFalse<{ readonly label: string; readonly shape: "line" } extends FieldOptions ? true : false>;
  type LineEnterLineWithoutSubmit = RequireFalse<
    { readonly label: string; readonly shape: "line"; readonly enter: "line" } extends FieldOptions ? true : false
  >;
  type SendWithSubmit = RequireTrue<
    { readonly label: string; readonly enter: "send"; readonly onSubmit: () => void } extends FieldOptions ? true : false
  >;
  type LineWithSubmit = RequireTrue<
    { readonly label: string; readonly shape: "line"; readonly onSubmit: () => void } extends FieldOptions ? true : false
  >;
  const proof: readonly [SendWithoutSubmit, LineWithoutSubmit, LineEnterLineWithoutSubmit, SendWithSubmit, LineWithSubmit] = [
    false,
    false,
    false,
    true,
    true,
  ];
  assert.equal(typeof check, "function");
  assert.equal(proof.length, 5);
});
