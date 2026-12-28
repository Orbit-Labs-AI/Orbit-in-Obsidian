import assert from "node:assert/strict";
import { test } from "node:test";
import { history, isolateHistory, moveLineDown, moveLineUp, redo, undo } from "@codemirror/commands";
import { EditorState, Text, Transaction, type TransactionSpec } from "@codemirror/state";
import {
  addPicks,
  dropPicks,
  lapsedOf,
  picked,
  pickIntact,
  picksOf,
  pickStands,
  repicked,
  retiredPicks,
} from "../../../src/ui/rich-field/picks.ts";
import { remapAllPicks } from "../../../src/ui/rich-field/remap.ts";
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
    for (const pick of lapsedOf(state)) {
      assert.equal(pickIntact(state.doc, pick), true, `step ${step} lapsed intact: ${JSON.stringify(pick)}`);
      assert.equal(pickStands(state.doc, pick), false, `step ${step} lapsed !stands: ${JSON.stringify(pick)}`);
    }
  }
});

test("pickStands: whole links count beside letters but lapse on odd backslashes or unescaped !, while bare names keep boundary rules", () => {
  const link = "[@Bob@AlphainO](orbit://agent/gh-bob/alphaino)";
  const wiki = "[[Bob]]";
  for (const target of [link, wiki]) {
    for (const [before, after, expected] of [
      ["", "", true],
      ["请", "看", true],
      ["ask", "", true],
      ["", "x", true],
      ["_", "_", true],
      ["\\\\", "", true],
      ["\\!", "", true],
      ["\\", "", false],
      ["\\\\\\", "", false],
      ["!", "", false],
      ["\\\\!", "", false],
    ] as const) {
      const doc = Text.of([`${before}${target}${after}`]);
      assert.equal(
        pickStands(doc, makePick("p", target, before.length)),
        expected,
        `${before}${target}${after}`,
      );
    }
  }

  const pick = makePick("p1", link, 0);
  let state = EditorState.create({ doc: link, extensions: [history(), picked] });
  state = state.update({ effects: addPicks.of([pick]) }).state;
  assert.equal(picksOf(state).length, 1);
  assert.equal(lapsedOf(state).length, 0);

  state = state.update({ changes: { from: 0, insert: "\\" }, userEvent: "input.type" }).state;
  assert.equal(picksOf(state).length, 0);
  assert.deepEqual(lapsedOf(state), [{ ...pick, from: 1, to: 1 + link.length }]);

  state = state.update({ changes: { from: 0, to: 1 }, userEvent: "delete.backward" }).state;
  assert.deepEqual(picksOf(state), [pick]);
  assert.equal(lapsedOf(state).length, 0);

  state = state.update({ changes: { from: 0, insert: "!" }, userEvent: "input.type" }).state;
  assert.equal(picksOf(state).length, 0);
  assert.deepEqual(lapsedOf(state), [{ ...pick, from: 1, to: 1 + link.length }]);

  state = state.update({ changes: { from: 0, to: 1 }, userEvent: "delete.backward" }).state;
  assert.deepEqual(picksOf(state), [pick]);
  assert.equal(lapsedOf(state).length, 0);

  const bare = makePick("b1", "@AlphainO", 0);
  let bareState = EditorState.create({ doc: "@AlphainO", extensions: [picked] });
  bareState = bareState.update({ effects: addPicks.of([bare]) }).state;
  bareState = bareState.update({
    changes: [{ from: 0, insert: "<!--" }, { from: 9, insert: "-->" }],
    userEvent: "input.type",
  }).state;
  assert.equal(picksOf(bareState).length, 0);
  assert.deepEqual(lapsedOf(bareState), [{ ...bare, from: 4, to: 13 }]);
});

test("editor line moves and whole-table rewrites keep a pick on a unique match and lapse it on multiple matches", () => {
  const link = "[@Bob@AlphainO](orbit://agent/gh-bob/alphaino)";
  const runCmd = (cmd: typeof moveLineUp, s: EditorState): EditorState => {
    let next = s;
    cmd({ state: s, dispatch(tr) { next = tr.state; } });
    return next;
  };
  const runUndo = (s: EditorState): EditorState => {
    let next = s;
    undo({ state: s, dispatch(tr) { next = tr.state; } });
    return next;
  };
  const runRedo = (s: EditorState): EditorState => {
    let next = s;
    redo({ state: s, dispatch(tr) { next = tr.state; } });
    return next;
  };

  let twoLines = EditorState.create({ doc: `${link} please\nsecond`, extensions: [history(), picked] });
  twoLines = twoLines.update({
    effects: addPicks.of([makePick("p1", link, 0)]),
    selection: { anchor: link.length + 9 },
  }).state;
  const movedNeighbour = runCmd(moveLineUp, twoLines);
  assert.equal(movedNeighbour.doc.toString(), `second\n${link} please`);
  assert.equal(picksOf(movedNeighbour).length, 1);
  assert.equal(picksOf(movedNeighbour)[0]?.from, 7);
  assert.equal(lapsedOf(movedNeighbour).length, 0);

  const movedBack = runCmd(moveLineDown, movedNeighbour.update({ selection: { anchor: 0 } }).state);
  assert.equal(movedBack.doc.toString(), `${link} please\nsecond`);
  assert.equal(picksOf(movedBack).length, 1);
  assert.equal(picksOf(movedBack)[0]?.from, 0);

  const tableBefore = `| a |\n| - |\n| ${link} |\n| x |`;
  const tableAfter = `| a |\n| - |\n| x |\n| ${link} |`;
  let table = EditorState.create({ doc: tableBefore, extensions: [history(), picked] });
  table = table.update({ effects: addPicks.of([makePick("p1", link, tableBefore.indexOf(link))]) }).state;
  const tableMoved = table.update({
    changes: { from: 0, to: tableBefore.length, insert: tableAfter },
    userEvent: "input",
  }).state;
  assert.equal(picksOf(tableMoved).length, 1);
  assert.equal(picksOf(tableMoved)[0]?.from, tableAfter.indexOf(link));
  assert.equal(lapsedOf(tableMoved).length, 0);

  const tableColBefore = `| a |\n| - |\n| ${link} |`;
  const tableColAfter = `| a |  |\n| - | - |\n| ${link} |  |`;
  let tableCol = EditorState.create({ doc: tableColBefore, extensions: [history(), picked] });
  tableCol = tableCol.update({ effects: addPicks.of([makePick("p1", link, tableColBefore.indexOf(link))]) }).state;
  const tableColMoved = tableCol.update({
    changes: { from: 0, to: tableColBefore.length, insert: tableColAfter },
    userEvent: "input",
  }).state;
  assert.equal(picksOf(tableColMoved).length, 1);
  assert.equal(picksOf(tableColMoved)[0]?.from, tableColAfter.indexOf(link));

  let dup = EditorState.create({ doc: `x ${link} y`, extensions: [history(), picked] });
  dup = dup.update({ effects: addPicks.of([makePick("p1", link, 2)]), annotations: isolateHistory.of("full") }).state;
  const duplicated = dup.update({
    changes: { from: 0, to: dup.doc.length, insert: `a ${link} and ${link} b` },
    userEvent: "input",
    annotations: isolateHistory.of("full"),
  }).state;
  assert.equal(picksOf(duplicated).length, 0);
  assert.equal(lapsedOf(duplicated).length, 1);
  assert.equal(lapsedOf(duplicated)[0]?.id, "p1");
  const afterMoreTyping = duplicated.update({
    changes: { from: duplicated.doc.length, insert: " more" },
    userEvent: "input.type",
  }).state;
  assert.equal(picksOf(afterMoreTyping).length, 0);
  assert.equal(lapsedOf(afterMoreTyping).length, 1);
  const dupUndone = runUndo(duplicated);
  assert.equal(picksOf(dupUndone).length, 1);
  assert.equal(lapsedOf(dupUndone).length, 0);
  const dupRedone = runRedo(dupUndone);
  assert.equal(picksOf(dupRedone).length, 0);
  assert.equal(lapsedOf(dupRedone).length, 1);
});

test("dragging a picked name with move.drop makes it lapsed at its new place and never wakes it, while dragging beside it preserves it", () => {
  const link = "[@Bob@AlphainO](orbit://agent/gh-bob/alphaino)";
  const runUndo = (s: EditorState): EditorState => {
    let next = s;
    undo({ state: s, dispatch(tr) { next = tr.state; } });
    return next;
  };
  const runRedo = (s: EditorState): EditorState => {
    let next = s;
    redo({ state: s, dispatch(tr) { next = tr.state; } });
    return next;
  };

  let state = EditorState.create({ doc: `${link} x`, extensions: [history(), picked] });
  state = state.update({ effects: addPicks.of([makePick("p1", link, 0)]), annotations: isolateHistory.of("full") }).state;

  const dragged = state.update({
    changes: [{ from: 0, to: link.length }, { from: link.length + 2, insert: link }],
    userEvent: "move.drop",
    annotations: isolateHistory.of("full"),
  }).state;
  assert.equal(dragged.doc.toString(), ` x${link}`);
  assert.equal(picksOf(dragged).length, 0);
  assert.equal(lapsedOf(dragged).length, 1);
  assert.equal(lapsedOf(dragged)[0]?.from, 2);
  assert.equal(lapsedOf(dragged)[0]?.to, 2 + link.length);

  const afterTyping = dragged.update({ changes: { from: 0, insert: "hi" }, userEvent: "input.type" }).state;
  assert.equal(picksOf(afterTyping).length, 0);
  assert.equal(lapsedOf(afterTyping).length, 1);
  assert.equal(lapsedOf(afterTyping)[0]?.from, 4);

  const undone = runUndo(dragged);
  assert.equal(picksOf(undone).length, 1);
  assert.equal(picksOf(undone)[0]?.from, 0);
  assert.equal(lapsedOf(undone).length, 0);

  const redone = runRedo(undone);
  assert.equal(picksOf(redone).length, 0);
  assert.equal(lapsedOf(redone).length, 1);
  assert.equal(lapsedOf(redone)[0]?.from, 2);

  let beside = EditorState.create({ doc: `foo ${link} end`, extensions: [history(), picked] });
  beside = beside.update({ effects: addPicks.of([makePick("p1", link, 4)]) }).state;
  const movedBeside = beside.update({
    changes: [{ from: 0, to: 3 }, { from: beside.doc.length, insert: "foo" }],
    userEvent: "move.drop",
  }).state;
  assert.equal(picksOf(movedBeside).length, 1);
  assert.equal(picksOf(movedBeside)[0]?.from, 1);
  assert.equal(lapsedOf(movedBeside).length, 0);
});

test("paste or external drop over a picked name ends it even with identical text, while typing or pasting beside it does not", () => {
  const link = "[@Bob@AlphainO](orbit://agent/gh-bob/alphaino)";
  const runUndo = (s: EditorState): EditorState => {
    let next = s;
    undo({ state: s, dispatch(tr) { next = tr.state; } });
    return next;
  };
  const runRedo = (s: EditorState): EditorState => {
    let next = s;
    redo({ state: s, dispatch(tr) { next = tr.state; } });
    return next;
  };

  for (const event of ["input.paste", "input.drop"] as const) {
    const doc = `hi ${link} end`;
    const from = 3;
    const to = from + link.length;
    const pick = makePick("p1", link, from);
    let state = EditorState.create({ doc, extensions: [history(), picked] });
    state = state.update({ effects: addPicks.of([pick]) }).state;

    const afterExact = state.update({ changes: { from, to, insert: link }, userEvent: event }).state;
    assert.equal(picksOf(afterExact).length, 0, `${event} exact`);
    assert.equal(lapsedOf(afterExact).length, 0, `${event} exact lapsed`);

    const undone = runUndo(afterExact);
    assert.deepEqual(picksOf(undone), [pick], `${event} undo`);
    const redone = runRedo(undone);
    assert.equal(picksOf(redone).length, 0, `${event} redo`);
    assert.equal(lapsedOf(redone).length, 0, `${event} redo lapsed`);

    const afterSuperset = state.update({ changes: { from: 0, to: doc.length, insert: doc }, userEvent: event }).state;
    assert.equal(picksOf(afterSuperset).length, 0, `${event} superset`);
    assert.equal(lapsedOf(afterSuperset).length, 0, `${event} superset lapsed`);

    const afterPartial = state.update({ changes: { from: 0, to: from + 2, insert: doc.slice(0, from + 2) }, userEvent: event }).state;
    assert.equal(picksOf(afterPartial).length, 0, `${event} partial`);
    assert.equal(lapsedOf(afterPartial).length, 0, `${event} partial lapsed`);

    const afterBeside = state.update({ changes: { from: 0, to: 0, insert: "ok " }, userEvent: event }).state;
    assert.deepEqual(picksOf(afterBeside), [{ ...pick, from: from + 3, to: to + 3 }], `${event} beside`);

    const afterDisjointReplace = state.update({ changes: { from: 0, to: 2, insert: "yo" }, userEvent: event }).state;
    assert.deepEqual(picksOf(afterDisjointReplace), [pick], `${event} disjoint replace`);

    const lapsedState = state.update({ changes: { from, insert: "\\" }, userEvent: "input.type" }).state;
    assert.equal(lapsedOf(lapsedState).length, 1);
    const pasteOverLapsed = lapsedState.update({ changes: { from: from + 1, to: to + 1, insert: link }, userEvent: event }).state;
    assert.equal(picksOf(pasteOverLapsed).length, 0, `${event} over lapsed`);
    assert.equal(lapsedOf(pasteOverLapsed).length, 0, `${event} over lapsed gone`);
    const undoOverLapsed = runUndo(pasteOverLapsed);
    assert.equal(lapsedOf(undoOverLapsed).length, 1, `${event} undo over lapsed`);
    assert.equal(picksOf(undoOverLapsed).length, 0);
  }
});

test("undo and redo restore exact counts, lapsed, and gone states across delete, escape, and revalue", () => {
  const link = "[@Bob@AlphainO](orbit://agent/gh-bob/alphaino)";
  const pick = makePick("p1", link, 0);
  const runUndo = (s: EditorState): EditorState => {
    let next = s;
    undo({ state: s, dispatch(tr) { next = tr.state; } });
    return next;
  };
  const runRedo = (s: EditorState): EditorState => {
    let next = s;
    redo({ state: s, dispatch(tr) { next = tr.state; } });
    return next;
  };

  let state = EditorState.create({ doc: "", extensions: [history(), picked] });
  state = state.update({
    changes: { from: 0, insert: `${link} ` },
    effects: addPicks.of([pick]),
    userEvent: "input.complete",
    annotations: isolateHistory.of("full"),
  }).state;
  assert.deepEqual(picksOf(state), [pick]);

  state = state.update({
    changes: { from: 0, insert: "\\" },
    userEvent: "input.type",
    annotations: isolateHistory.of("full"),
  }).state;
  assert.equal(picksOf(state).length, 0);
  assert.equal(lapsedOf(state).length, 1);

  state = state.update({
    changes: { from: 1, to: 1 + link.length },
    userEvent: "delete",
    annotations: isolateHistory.of("full"),
  }).state;
  assert.equal(picksOf(state).length, 0);
  assert.equal(lapsedOf(state).length, 0);

  state = runUndo(state);
  assert.equal(picksOf(state).length, 0);
  assert.deepEqual(lapsedOf(state), [{ ...pick, from: 1, to: 1 + link.length }]);

  state = runUndo(state);
  assert.deepEqual(picksOf(state), [pick]);
  assert.equal(lapsedOf(state).length, 0);

  state = runUndo(state);
  assert.equal(picksOf(state).length, 0);
  assert.equal(lapsedOf(state).length, 0);

  state = runRedo(state);
  assert.deepEqual(picksOf(state), [pick]);
  state = runRedo(state);
  assert.deepEqual(lapsedOf(state), [{ ...pick, from: 1, to: 1 + link.length }]);
  state = runRedo(state);
  assert.equal(picksOf(state).length, 0);
  assert.equal(lapsedOf(state).length, 0);

  let revalued = EditorState.create({ doc: `${link} `, extensions: [history(), picked] });
  revalued = revalued.update({ effects: addPicks.of([pick]), annotations: isolateHistory.of("full") }).state;
  revalued = revalued.update({
    effects: addPicks.of([{ ...pick, value: "agent:AlphainO/opus" }]),
    annotations: isolateHistory.of("full"),
  }).state;
  assert.equal(picksOf(revalued)[0]?.value, "agent:AlphainO/opus");
  revalued = runUndo(revalued);
  assert.equal(picksOf(revalued)[0]?.value, pick.value);
  revalued = runRedo(revalued);
  assert.equal(picksOf(revalued)[0]?.value, "agent:AlphainO/opus");

  const untickedPick = makePick("p-untick", "@Bob", 0);
  let unticked = EditorState.create({ doc: "", extensions: [history(), picked] });
  unticked = unticked.update({
    changes: { from: 0, insert: "@Bob " },
    effects: addPicks.of([untickedPick]),
    annotations: isolateHistory.of("full"),
  }).state;
  unticked = unticked.update({
    effects: addPicks.of([{ ...untickedPick, value: "agent:Bob/opus" }]),
    annotations: isolateHistory.of("full"),
  }).state;
  unticked = unticked.update({
    effects: dropPicks.of([untickedPick]),
    userEvent: "set",
    annotations: [Transaction.addToHistory.of(false)],
  }).state;
  assert.equal(picksOf(unticked).length, 0);
  const afterUndo = runUndo(unticked);
  assert.equal(picksOf(afterUndo).length, 0);
  assert.equal(lapsedOf(afterUndo).length, 0);

  let droppedInHistory = EditorState.create({ doc: "@Bob ", extensions: [history(), picked] });
  droppedInHistory = droppedInHistory.update({
    effects: addPicks.of([untickedPick]),
    annotations: isolateHistory.of("full"),
  }).state;
  droppedInHistory = droppedInHistory.update({
    effects: dropPicks.of([untickedPick]),
    annotations: isolateHistory.of("full"),
  }).state;
  assert.equal(picksOf(droppedInHistory).length, 0);
  const afterDropUndo = runUndo(droppedInHistory);
  assert.equal(picksOf(afterDropUndo).length, 0);
  assert.equal(lapsedOf(afterDropUndo).length, 0);
});

test("random run: independent model predicts exact counts, lapsed, and gone across edits, drags, line moves, table rewrites, undo, redo and reopen", () => {
  type ModelToken = { readonly s: string; readonly id?: string; readonly forced?: boolean };
  const BEF = /[A-Za-z0-9_@/\\.+-]/;
  const AFT = /^[A-Za-z0-9_-]/;
  const BARE = "@Bob";
  const LINK = "[@Bob@AlphainO](orbit://agent/gh-bob/alphaino)";
  const words = ["\\", "!", "\\\\", "%%", "`", "<code>", "</code>", " ", "x", "请", "\n", "<!--", "-->", "_", "."];
  const quiet = { userEvent: "set", annotations: [Transaction.addToHistory.of(false)] };

  let seed = 0x2468ace1;
  const rnd = (n: number): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  };
  const texts = (tokens: readonly ModelToken[]): string => tokens.map(x => x.s).join("");
  const oddBackslashes = (doc: string, pos: number): boolean => {
    let count = 0;
    while (pos > count && doc[pos - 1 - count] === "\\") count++;
    return (count & 1) === 1;
  };
  const modelExpect = (tokens: readonly ModelToken[]): string => {
    const doc = texts(tokens);
    let at = 0;
    const c: string[] = [];
    const l: string[] = [];
    for (const tok of tokens) {
      if (tok.id) {
        let stands: boolean;
        if (tok.forced) {
          stands = false;
        } else if (tok.s.startsWith("[") && tok.s.endsWith(")")) {
          const prev = at > 0 ? doc[at - 1] : "";
          if (prev === "\\") stands = !oddBackslashes(doc, at);
          else if (prev === "!") stands = oddBackslashes(doc, at - 1);
          else stands = true;
        } else {
          const b = at > 0 ? doc[at - 1]! : "";
          const a = doc.slice(at + tok.s.length, at + tok.s.length + 1);
          stands = !((b && BEF.test(b)) || AFT.test(a));
        }
        (stands ? c : l).push(`${tok.id}@${at}`);
      }
      at += tok.s.length;
    }
    return `${c.sort().join(",")}| ${l.sort().join(",")}`;
  };
  const got = (s: EditorState): string =>
    `${picksOf(s).map(p => `${p.id}@${p.from}`).sort().join(",")}| ${lapsedOf(s).map(p => `${p.id}@${p.from}`).sort().join(",")}`;

  const splitLines = (tokens: readonly ModelToken[]): ModelToken[][] => {
    const lines: ModelToken[][] = [[]];
    for (const tok of tokens) {
      if (tok.s === "\n") lines.push([]);
      else lines[lines.length - 1]!.push(tok);
    }
    return lines;
  };
  const joinLines = (lines: readonly (readonly ModelToken[])[]): ModelToken[] => {
    const out: ModelToken[] = [];
    for (let idx = 0; idx < lines.length; idx++) {
      if (idx > 0) out.push({ s: "\n" });
      out.push(...lines[idx]!);
    }
    return out;
  };

  let lineMoves = 0;
  let tableRewrites = 0;
  let drags = 0;

  for (let run = 0; run < 150; run++) {
    let t: ModelToken[] = [{ s: "a" }, { s: " " }, { s: "\n" }, { s: "b" }];
    let n = 0;
    let A = EditorState.create({ doc: texts(t), extensions: [history({ newGroupDelay: 0 }), picked] });
    let B = EditorState.create({ doc: texts(t), extensions: [picked] });
    const past: ModelToken[][] = [];
    const future: ModelToken[][] = [];

    const mirrorFrom = (tr: Transaction): void => {
      const eff = [...tr.effects.filter(e => e.is(addPicks) || e.is(dropPicks)), ...retiredPicks(tr)];
      B = B.update({ changes: tr.changes, effects: eff, ...quiet }).state;
    };
    const apply = (spec: TransactionSpec): void => {
      const tr = A.update(spec);
      A = tr.state;
      mirrorFrom(tr);
    };

    for (let step = 0; step < 50; step++) {
      let label = "";
      const i = rnd(t.length + 1);
      const at = texts(t.slice(0, i)).length;
      const op = rnd(12);
      const prev = t;
      const ids = t.map((x, j) => (x.id ? j : -1)).filter(j => j >= 0);
      const iso = { annotations: isolateHistory.of("full") };

      if (op === 0) {
        const id = `p${++n}`;
        const s = rnd(2) === 0 ? BARE : LINK;
        t = [...t.slice(0, i), { s, id }, ...t.slice(i)];
        label = "pick";
        apply({
          changes: { from: at, insert: s },
          effects: addPicks.of([makePick(id, s, at)]),
          userEvent: "input.complete",
          ...iso,
        });
      } else if (op <= 2) {
        const w = words[rnd(words.length)]!;
        t = [...t.slice(0, i), { s: w }, ...t.slice(i)];
        label = `type ${w}`;
        apply({ changes: { from: at, insert: w }, userEvent: "input.type", ...iso });
      } else if (op === 3 && t.length) {
        const j = Math.min(t.length, i + 1 + rnd(2));
        if (j === i) continue;
        const to = texts(t.slice(0, j)).length;
        if (to === at) continue;
        t = [...t.slice(0, i), ...t.slice(j)];
        label = "delete";
        apply({ changes: { from: at, to }, userEvent: "delete", ...iso });
      } else if (op === 4 && ids.length) {
        const j = ids[rnd(ids.length)]!;
        const tok = t[j]!;
        const f = texts(t.slice(0, j)).length;
        t = t.map((x, q) => (q === j ? { s: tok.s } : x));
        label = "paste same";
        apply({ changes: { from: f, to: f + tok.s.length, insert: tok.s }, userEvent: "input.paste", ...iso });
      } else if (op === 5) {
        const s = rnd(2) === 0 ? BARE : LINK;
        t = [...t.slice(0, i), { s }, ...t.slice(i)];
        label = "paste beside";
        apply({ changes: { from: at, insert: s }, userEvent: "input.paste", ...iso });
      } else if (op === 6 && ids.length) {
        const j = ids[rnd(ids.length)]!;
        const dest = rnd(t.length + 1);
        if (dest === j || dest === j + 1) continue;
        const tok = t[j]!;
        const f = texts(t.slice(0, j)).length;
        const d = texts(t.slice(0, dest)).length;
        const movedTok: ModelToken = { s: tok.s, id: tok.id!, forced: true };
        const without = [...t.slice(0, j), ...t.slice(j + 1)];
        const insertIdx = dest > j ? dest - 1 : dest;
        t = [...without.slice(0, insertIdx), movedTok, ...without.slice(insertIdx)];
        label = "drag";
        drags++;
        apply({
          changes: [{ from: f, to: f + tok.s.length }, { from: d, insert: tok.s }],
          userEvent: "move.drop",
          ...iso,
        });
      } else if (op === 7) {
        const lines = splitLines(t);
        if (lines.length < 2) continue;
        const up = rnd(2) === 0;
        const lineIdx = up ? 1 + rnd(lines.length - 1) : rnd(lines.length - 1);
        const targetIdx = up ? lineIdx - 1 : lineIdx + 1;
        const neighbourText = texts(lines[targetIdx]!);
        const dupInNeighbour = lines[targetIdx]!.some(
          tok => tok.id && neighbourText.indexOf(tok.s) !== neighbourText.lastIndexOf(tok.s),
        );
        if (dupInNeighbour) continue;
        const lineObj = A.doc.line(lineIdx + 1);
        A = A.update({ selection: { anchor: lineObj.from }, annotations: isolateHistory.of("full") }).state;
        let movedTr: Transaction | undefined;
        (up ? moveLineUp : moveLineDown)({
          state: A,
          dispatch(tr) {
            movedTr = tr;
          },
        });
        if (!movedTr || !movedTr.docChanged) continue;
        movedTr = A.update({ changes: movedTr.changes, userEvent: "move.line", ...iso });
        const swapped = [...lines];
        const tmp = swapped[lineIdx]!;
        swapped[lineIdx] = swapped[targetIdx]!;
        swapped[targetIdx] = tmp;
        t = joinLines(swapped);
        A = movedTr.state;
        mirrorFrom(movedTr);
        label = up ? "moveLineUp" : "moveLineDown";
        lineMoves++;
      } else if (op === 8) {
        const lines = splitLines(t);
        if (lines.length < 2) continue;
        const fullDoc = texts(t);
        const hasDupPick = t.some(tok => tok.id && fullDoc.indexOf(tok.s) !== fullDoc.lastIndexOf(tok.s));
        if (hasDupPick) continue;
        const nextLines = lines.map((line, idx) =>
          idx === 0 ? [{ s: "| " }, ...line, { s: " |" }] : [{ s: "| " }, ...line, { s: " |  |" }],
        );
        const last = nextLines.pop()!;
        nextLines.unshift(last);
        const nextTokens = joinLines(nextLines);
        if (texts(nextTokens) === A.doc.toString()) continue;
        t = nextTokens;
        label = "table rewrite";
        tableRewrites++;
        apply({ changes: { from: 0, to: A.doc.length, insert: texts(t) }, userEvent: "input", ...iso });
      } else if (op === 9) {
        if (!past.length) continue;
        future.push(t);
        t = past.pop()!;
        label = "undo";
        let tr: Transaction | undefined;
        undo({ state: A, dispatch(x) { tr = x; } });
        assert.ok(tr, `run ${run} step ${step}: expected undo transaction`);
        A = tr.state;
        mirrorFrom(tr);
      } else if (op === 10) {
        if (!future.length) continue;
        past.push(t);
        t = future.pop()!;
        label = "redo";
        let tr: Transaction | undefined;
        redo({ state: A, dispatch(x) { tr = x; } });
        assert.ok(tr, `run ${run} step ${step}: expected redo transaction`);
        A = tr.state;
        mirrorFrom(tr);
      } else if (op === 11) {
        if (t.some(tok => tok.forced)) continue;
        const r = remapAllPicks(A.doc.toString(), A.doc.toString(), [...picksOf(A), ...lapsedOf(A)]);
        B = EditorState.create({ doc: A.doc, extensions: [picked] }).update({
          effects: addPicks.of([...r.picks, ...r.lapsed]),
        }).state;
        label = "reopen B";
      }

      if (op <= 8 && label) {
        past.push(prev);
        future.length = 0;
      }

      assert.equal(A.doc.toString(), texts(t), `run ${run} step ${step} (${label}): A doc`);
      assert.equal(B.doc.toString(), texts(t), `run ${run} step ${step} (${label}): B doc`);
      const exp = modelExpect(t);
      assert.equal(got(A), exp, `run ${run} step ${step} (${label}): A picks on ${JSON.stringify(A.doc.toString())}`);
      assert.equal(got(B), exp, `run ${run} step ${step} (${label}): B picks on ${JSON.stringify(B.doc.toString())}`);
    }
  }

  assert.ok(lineMoves > 100, `expected line moves, got ${lineMoves}`);
  assert.ok(tableRewrites > 100, `expected table rewrites, got ${tableRewrites}`);
  assert.ok(drags > 100, `expected drags, got ${drags}`);
});
