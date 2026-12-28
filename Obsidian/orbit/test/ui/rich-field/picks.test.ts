import assert from "node:assert/strict";
import { test } from "node:test";
import { history, undo } from "@codemirror/commands";
import { EditorState, Text } from "@codemirror/state";
import { addPicks, dropPicks, picked, picksOf, pickStands, repicked } from "../../../src/ui/rich-field/picks.ts";
import type { Picked } from "../../../src/ui/rich-field/types.ts";

function makePick(id: string, text: string, from: number): Picked {
  return { id, trigger: "mention.name", value: `agent:${text.slice(1)}`, text, from, to: from + text.length };
}

test("pickStands rejects word or address prefix before a picked name while keeping Chinese and punctuation prefixes", () => {
  const docEmail = Text.of(["foo@AlphainO "]);
  assert.equal(pickStands(docEmail, makePick("p1", "@AlphainO", 3)), false);

  for (const prefix of ["a", "9", "_", "@", "/", "\\", ".", "+", "-"]) {
    const doc = Text.of([`${prefix}@AlphainO `]);
    assert.equal(pickStands(doc, makePick("p", "@AlphainO", prefix.length)), false, prefix);
  }

  for (const prefix of ["", " ", "请", "（", "，", "**", "|", "《"]) {
    const doc = Text.of([`${prefix}@AlphainO `]);
    assert.equal(pickStands(doc, makePick("p", "@AlphainO", prefix.length)), true, prefix);
  }
});

test("pickStands rejects lengthening suffix right after a picked name", () => {
  const doc = Text.of(["@AlphainOx"]);
  assert.equal(pickStands(doc, makePick("p1", "@AlphainO", 0)), false);

  const docSpace = Text.of(["@AlphainO x"]);
  assert.equal(pickStands(docSpace, makePick("p1", "@AlphainO", 0)), true);

  const docChinese = Text.of(["@AlphainO你好"]);
  assert.equal(pickStands(docChinese, makePick("p1", "@AlphainO", 0)), true);
});

test("typing word characters immediately before a pick drops the pick and undo restores it", () => {
  let state = EditorState.create({ doc: "@AlphainO ", extensions: [history(), picked] });
  const pick = makePick("p1", "@AlphainO", 0);
  state = state.update({ effects: addPicks.of([pick]) }).state;
  assert.equal(picksOf(state).length, 1);

  const prefixed = state.update({ changes: { from: 0, insert: "foo" }, userEvent: "input.type" });
  state = prefixed.state;
  assert.equal(state.doc.toString(), "foo@AlphainO ");
  assert.equal(picksOf(state).length, 0);

  let undone: EditorState | null = null;
  undo({
    state,
    dispatch(tr) {
      undone = tr.state;
    },
  });
  assert.ok(undone);
  assert.equal((undone as EditorState).doc.toString(), "@AlphainO ");
  assert.equal(picksOf(undone as EditorState).length, 1);
  assert.equal(picksOf(undone as EditorState)[0]?.id, "p1");
});

test("typing Chinese or space before a pick shifts its range and preserves it", () => {
  let state = EditorState.create({ doc: "@AlphainO ", extensions: [picked] });
  state = state.update({ effects: addPicks.of([makePick("p1", "@AlphainO", 0)]) }).state;
  state = state.update({ changes: { from: 0, insert: "请 " }, userEvent: "input.type" }).state;
  const picks = picksOf(state);
  assert.equal(picks.length, 1);
  assert.equal(picks[0]?.from, 2);
  assert.equal(picks[0]?.to, 11);
});

test("whole-table rewrite preserves a pick whose text survives outside the minimal diff", () => {
  const initial = "| a | @陈一 |\n| --- | --- |\n| 1 | 2 |";
  const from = initial.indexOf("@陈一");
  let state = EditorState.create({ doc: initial, extensions: [picked] });
  state = state.update({ effects: addPicks.of([makePick("p1", "@陈一", from)]) }).state;

  const rewritten = "| x a | @陈一 |\n| --- | --- |\n| 1 | 2 |";
  state = state.update({ changes: { from: 0, to: initial.length, insert: rewritten }, userEvent: "input" }).state;
  const picks = picksOf(state);
  assert.equal(picks.length, 1);
  assert.equal(state.doc.sliceString(picks[0]!.from, picks[0]!.to), "@陈一");
});

test("deleting a picked name while an identical pasted name remains leaves zero picks", () => {
  let state = EditorState.create({ doc: "@陈一 ", extensions: [picked] });
  state = state.update({ effects: addPicks.of([makePick("p1", "@陈一", 0)]) }).state;
  state = state.update({ changes: { from: 4, insert: "and @陈一" }, userEvent: "input.paste" }).state;
  assert.equal(picksOf(state).length, 1);

  state = state.update({ changes: { from: 0, to: 4 }, userEvent: "delete" }).state;
  assert.equal(state.doc.toString(), "and @陈一");
  assert.equal(picksOf(state).length, 0);
});

test("addPicks replaces same id, dropPicks removes by id, and repicked detects both effects", () => {
  let state = EditorState.create({ doc: "@AlphainO ", extensions: [picked] });
  const trAdd = state.update({ effects: addPicks.of([makePick("p1", "@AlphainO", 0)]) });
  assert.equal(repicked([trAdd]), true);
  state = trAdd.state;

  const updated: Picked = { ...makePick("p1", "@AlphainO", 0), value: "agent:AlphainO/opus" };
  state = state.update({ effects: addPicks.of([updated]) }).state;
  assert.equal(picksOf(state).length, 1);
  assert.equal(picksOf(state)[0]?.value, "agent:AlphainO/opus");

  const trDrop = state.update({ effects: dropPicks.of([updated]) });
  assert.equal(repicked([trDrop]), true);
  assert.equal(picksOf(trDrop.state).length, 0);

  const trPlain = state.update({ changes: { from: state.doc.length, insert: "x" } });
  assert.equal(repicked([trPlain]), false);
});

test("random edit sequences preserve pick invariants across inserts, deletes, pastes and undos", () => {
  let seed = 0x12345678;
  const nextInt = (max: number): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % max;
  };
  const pieces = [" ", "请", "a", "x", "@AlphainO", "@陈一", "\n", "|", "，", "foo"];
  let state = EditorState.create({ doc: "hi @AlphainO and @陈一 ", extensions: [history(), picked] });
  state = state.update({
    effects: addPicks.of([
      makePick("p1", "@AlphainO", 3),
      makePick("p2", "@陈一", 17),
    ]),
  }).state;

  for (let step = 0; step < 300; step++) {
    const op = nextInt(4);
    const len = state.doc.length;
    if (op === 0) {
      const at = nextInt(len + 1);
      const insert = pieces[nextInt(pieces.length)]!;
      const userEvent = nextInt(3) === 0 ? "input.paste" : "input.type";
      state = state.update({ changes: { from: at, insert }, userEvent }).state;
    } else if (op === 1 && len > 0) {
      const a = nextInt(len);
      const b = Math.min(len, a + 1 + nextInt(Math.min(6, len - a)));
      state = state.update({ changes: { from: a, to: b }, userEvent: "delete" }).state;
    } else if (op === 2) {
      const at = nextInt(len + 1);
      const text = nextInt(2) === 0 ? "@AlphainO" : "@陈一";
      const prefix = at > 0 ? " " : "";
      const insert = `${prefix}${text} `;
      const pickFrom = at + prefix.length;
      state = state.update({
        changes: { from: at, insert },
        userEvent: "input.complete",
        effects: addPicks.of([makePick(`p${step}`, text, pickFrom)]),
      }).state;
    } else {
      undo({
        state,
        dispatch(tr) {
          state = tr.state;
        },
      });
    }
    for (const pick of picksOf(state)) {
      assert.equal(pickStands(state.doc, pick), true, `step ${step}: ${JSON.stringify(pick)}`);
    }
  }
});
