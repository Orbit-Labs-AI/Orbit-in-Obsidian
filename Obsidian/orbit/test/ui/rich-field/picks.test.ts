import assert from "node:assert/strict";
import { test } from "node:test";
import { history, isolateHistory, redo, undo } from "@codemirror/commands";
import { EditorState, Text } from "@codemirror/state";
import { addPicks, dropPicks, lapsedOf, picked, pickIntact, picksOf, pickStands, repicked } from "../../../src/ui/rich-field/picks.ts";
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

test("escaped, commented, or boundary-invalidated picks move to lapsed with their range and count again when restored", () => {
  const link = "[@Bob@AlphainO](orbit://agent/gh-bob/alphaino)";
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

  state = state.update({
    changes: [{ from: 0, insert: "<!--" }, { from: link.length, insert: "-->" }],
    userEvent: "input.type",
  }).state;
  assert.equal(picksOf(state).length, 0);
  assert.deepEqual(lapsedOf(state), [{ ...pick, from: 4, to: 4 + link.length }]);

  state = state.update({
    changes: [{ from: 0, to: 4 }, { from: 4 + link.length, to: 4 + link.length + 3 }],
    userEvent: "delete",
  }).state;
  assert.deepEqual(picksOf(state), [pick]);
  assert.equal(lapsedOf(state).length, 0);
});

test("paste or drop over a picked name ends it even with identical text, while typing or pasting beside it does not", () => {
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

  for (const event of ["input.paste", "input.drop", "move.drop"] as const) {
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
});

test("random run: every pick stays in exactly one of counts, lapsed, or gone across escape, comment, wrap, paste, delete, undo and redo", () => {
  let seed = 0x2468ace1;
  const nextInt = (max: number): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % max;
  };
  const link = "[@Bob@AlphainO](orbit://agent/gh-bob/alphaino)";
  const wrappers: ReadonlyArray<readonly [string, string]> = [
    ["\\", ""],
    ["<!--", "-->"],
    ["`", "`"],
    ["<code>", "</code>"],
    ['<span title="', '">x</span>'],
    ["> ", ""],
    ["foo", ""],
    ["", "x"],
  ];

  let state = EditorState.create({ doc: `start ${link} end`, extensions: [history(), picked] });
  const knownIds = new Set<string>(["p0"]);
  state = state.update({ effects: addPicks.of([makePick("p0", link, 6)]) }).state;

  const assertThreeStates = (step: number, s: EditorState) => {
    const active = picksOf(s);
    const lapsed = lapsedOf(s);
    const activeIds = new Set(active.map(p => p.id));
    const lapsedIds = new Set(lapsed.map(p => p.id));
    assert.equal(activeIds.size, active.length, `step ${step}: duplicate active ids`);
    assert.equal(lapsedIds.size, lapsed.length, `step ${step}: duplicate lapsed ids`);
    for (const id of knownIds) {
      const inActive = activeIds.has(id) ? 1 : 0;
      const inLapsed = lapsedIds.has(id) ? 1 : 0;
      const isGone = !inActive && !inLapsed ? 1 : 0;
      assert.equal(inActive + inLapsed + isGone, 1, `step ${step}: id ${id} not in exactly one state`);
    }
    for (const p of active) {
      assert.equal(pickStands(s.doc, p), true, `step ${step}: active pick must stand`);
      assert.equal(s.doc.sliceString(p.from, p.to), p.text, `step ${step}: active text mismatch`);
    }
    for (const p of lapsed) {
      assert.equal(pickIntact(s.doc, p), true, `step ${step}: lapsed pick must be intact`);
      assert.equal(pickStands(s.doc, p), false, `step ${step}: lapsed pick must not stand`);
    }
  };

  assertThreeStates(0, state);

  for (let step = 1; step <= 600; step++) {
    const tracked = [...picksOf(state), ...lapsedOf(state)];
    const op = nextInt(8);
    if (op === 0 && tracked.length) {
      const target = tracked[nextInt(tracked.length)]!;
      const [before, after] = wrappers[nextInt(wrappers.length)]!;
      const changes = [
        ...(before ? [{ from: target.from, insert: before }] : []),
        ...(after ? [{ from: target.to, insert: after }] : []),
      ];
      state = state.update({ changes, userEvent: "input.type" }).state;
    } else if (op === 1 && tracked.length) {
      const target = tracked[nextInt(tracked.length)]!;
      const event = nextInt(3) === 0 ? "input.drop" : nextInt(2) === 0 ? "move.drop" : "input.paste";
      const insert = nextInt(2) === 0 ? target.text : "replaced";
      state = state.update({ changes: { from: target.from, to: target.to, insert }, userEvent: event }).state;
      assert.equal(picksOf(state).some(p => p.id === target.id), false, `step ${step}: paste must retire active`);
      assert.equal(lapsedOf(state).some(p => p.id === target.id), false, `step ${step}: paste must retire lapsed`);
    } else if (op === 2 && tracked.length) {
      const target = tracked[nextInt(tracked.length)]!;
      state = state.update({ changes: { from: target.from, to: target.to }, userEvent: "delete" }).state;
      assert.equal(picksOf(state).some(p => p.id === target.id), false, `step ${step}: delete must retire active`);
      assert.equal(lapsedOf(state).some(p => p.id === target.id), false, `step ${step}: delete must retire lapsed`);
    } else if (op === 3 && state.doc.length > 0) {
      const a = nextInt(state.doc.length);
      const b = Math.min(state.doc.length, a + 1 + nextInt(Math.min(8, state.doc.length - a)));
      state = state.update({ changes: { from: a, to: b }, userEvent: "delete" }).state;
    } else if (op === 4) {
      const at = nextInt(state.doc.length + 1);
      const text = nextInt(2) === 0 ? link : "@AlphainO";
      const id = `p${step}`;
      knownIds.add(id);
      const prefix = at > 0 ? " " : "";
      state = state.update({
        changes: { from: at, insert: `${prefix}${text} ` },
        effects: addPicks.of([makePick(id, text, at + prefix.length)]),
        userEvent: "input.complete",
      }).state;
    } else if (op === 5) {
      const at = nextInt(state.doc.length + 1);
      const insert = [" ", "\\", "<!--", "-->", "<code>", "</code>", "a", "\n"][nextInt(8)]!;
      const event = nextInt(2) === 0 ? "input.type" : "input.paste";
      state = state.update({ changes: { from: at, insert }, userEvent: event }).state;
    } else if (op === 6) {
      undo({ state, dispatch(tr) { state = tr.state; } });
    } else {
      redo({ state, dispatch(tr) { state = tr.state; } });
    }
    assertThreeStates(step, state);
  }
});
