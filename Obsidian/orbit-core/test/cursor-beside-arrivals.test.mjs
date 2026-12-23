import assert from "node:assert/strict";
import { test } from "node:test";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const { showText } = loader.createSandbox({}).source("orbit-core/storage/pane-text.js");

function arrive(text, next, from, to = from) {
  const editor = createEditor({ text });
  const view = { editor, data: text, lastSavedData: text, saving: false, dirty: false, getMode: () => "source", getViewData: () => editor.getValue(), setViewData() {} };
  editor.setSelection(editor.offsetToPos(from), editor.offsetToPos(to));
  assert.equal(showText(view, next), true);
  assert.equal(editor.getValue(), next);
  return editor;
}

function afterArrival(marked, next) {
  const [before, behind] = marked.split("|"), editor = arrive(before + behind, next, before.length);
  const at = editor.posToOffset(editor.getCursor());
  return next.slice(0, at) + "|" + next.slice(at);
}

test("a cursor stays at its words when a colleague changes this line and the one above or below", () => {
  for (const [before, next, after] of [
    ["- [ ] one\n- [ ] two|\n- [ ] three\n", "- [ ] one (Mon)\n- [ ] two (Tue)\n- [ ] three\n", "- [ ] one (Mon)\n- [ ] two| (Tue)\n- [ ] three\n"],
    ["- [ ] one\n- [ ] t|wo\n- [ ] three\n", "- [ ] one (Mon)\n- [ ] two (Tue)\n- [ ] three\n", "- [ ] one (Mon)\n- [ ] t|wo (Tue)\n- [ ] three\n"],
    ["- [ ] one|\n- [ ] two\n- [ ] three\n", "- [x] one\n- [x] two\n- [ ] three\n", "- [x] one|\n- [x] two\n- [ ] three\n"],
    ["- [ ] one\n- [ ] two|\n- [ ] three\n", "- [x] one\n- [x] two\n- [ ] three\n", "- [x] one\n- [x] two|\n- [ ] three\n"],
    ["- [ ] one\n- [ ] two|", "- [ ] one (Mon)\n- [ ] two (Tue)", "- [ ] one (Mon)\n- [ ] two| (Tue)"],
    ['<!-- orbit-task:{"id":"a","status":"todo","updatedBy":"bob"} -->\n- [ ] one| ^orbit-a\n', '<!-- orbit-task:{"id":"a","status":"done","updatedBy":"eve"} -->\n- [x] one ^orbit-a\n', '<!-- orbit-task:{"id":"a","status":"done","updatedBy":"eve"} -->\n- [x] one| ^orbit-a\n'],
    ["one\ntw|o\nthree\n", "one (Mon)\ntwo (Tue)\nthree\n", "one (Mon)\ntw|o (Tue)\nthree\n"],
  ]) assert.equal(afterArrival(before, next), after);
});

test("a cursor at the end of lines that a colleague turns into more lines stays behind their words", () => {
  for (const [before, next, after] of [
    ["one\ntwo|\n\nthree\n", "One.\n\nTwo more\n\nthree\n", "One.\n\nTwo more|\n\nthree\n"],
    ["- [ ] one\n- [ ] two|\n\nthree\n", "- [ ] One.\n- [ ] more\n- [ ] Two more\n\nthree\n", "- [ ] One.\n- [ ] more\n- [ ] Two more|\n\nthree\n"],
  ]) assert.equal(afterArrival(before, next), after);
});

test("words that a member has selected stay selected when a colleague changes their line and the one beside it", () => {
  for (const [before, next, words] of [
    ["- [ ] one\n- [ ] two\n- [ ] three\n", "- [ ] one (Mon)\n- [ ] two (Tue)\n- [ ] three\n", "two"],
    ["- [ ] 买菜\n- [ ] 开周会\n", "- [ ] 买菜（周一）\n- [ ] 开周会（周二）\n", "周会"],
  ]) {
    const from = before.indexOf(words);
    assert.equal(arrive(before, next, from, from + words.length).getSelection(), words);
  }
});
