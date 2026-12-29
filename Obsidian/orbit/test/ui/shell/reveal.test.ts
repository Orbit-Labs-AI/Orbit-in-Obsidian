import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { codeFolding, foldedRanges, foldEffect } from "@codemirror/language";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { signal } from "@preact/signals";
import { Life } from "../../../src/ui/life.ts";
import { glow, locate, unfoldSource } from "../../../src/ui/note-layer/reveal.ts";

const note = "# Fees\n\nTwelve boats lie here.\n\nNine of them pay. ^rate\n\n## Night\n\nTwelve boats\nlie here.\n";
const at = (place: Parameters<typeof locate>[1], text = note) => { const span = locate(text, place); return span && text.slice(span.from, span.to); };

test("a line, a block and words are found, and a span is taken as it is", () => {
  strictEqual(at({ line: 2 }), "Twelve boats lie here.");
  strictEqual(at({ line: 10 }), "");
  strictEqual(at({ block: "rate" })?.startsWith("Nine of them pay."), true);
  strictEqual(at({ words: "Nine of them" }), "Nine of them");
  strictEqual(at({ span: { from: 2, to: 6 } }), "Fees");
});

test("words that have moved are found where they stand now, the nearest first, also over a line break", () => {
  const moved = "A new line.\n\nAnother.\n\n" + note;
  strictEqual(locate(moved, { line: 2, words: "Twelve boats lie here." })?.from, moved.indexOf("Twelve"));
  strictEqual(at({ line: 8, words: "Twelve boats lie here." }), "Twelve boats\nlie here.");
  strictEqual(at({ block: "rate", words: "pay" }), "pay");
  strictEqual(at({ words: "50 % (of $1)" }, "It is 50 % (of $1)."), "50 % (of $1)");
});

test("what is gone is not guessed", () => {
  for (const place of [{ line: 2, words: "Thirteen boats" }, { block: "gone" }, { line: 40 }, { span: { from: 0, to: 9_999 } }, {}]) strictEqual(locate(note, place), null, JSON.stringify(place));
});

test("only the folds that hide the place open", () => {
  let state = EditorState.create({ doc: note, extensions: [codeFolding()] });
  const fold = (from: string, to: string) => foldEffect.of({ from: note.indexOf(from) + from.length, to: note.lastIndexOf(to) + to.length });
  state = state.update({ effects: [fold("# Fees", "^rate"), fold("## Night", "lie here.\n")] }).state;
  const folds = () => { const found: number[] = []; foldedRanges(state).between(0, note.length, from => { found.push(from); }); return found; };
  strictEqual(folds().length, 2);
  unfoldSource({ get state() { return state; }, dispatch: (spec: TransactionSpec) => { state = state.update(spec).state; } } as unknown as EditorView, locate(note, { block: "rate" })!);
  deepStrictEqual(folds(), [note.indexOf("## Night") + "## Night".length]);
});

test("glow binds its highlight and timer to the owning life and cancels both when life ends", () => {
  const marks = new Map<string, unknown>();
  class FakeHighlight { range: Range; constructor(range: Range) { this.range = range; } }
  const scheduled: Array<{ ms: number; run: () => void; stopped: boolean }> = [];
  const life = new Life({
    win: signal({} as never),
    clock: {
      now: () => 0,
      after: (ms, run) => {
        const entry = { ms, run, stopped: false };
        scheduled.push(entry);
        return () => { entry.stopped = true; };
      },
    },
    report: error => { throw error; },
  });
  const range = { startContainer: { ownerDocument: { defaultView: { CSS: { highlights: marks }, Highlight: FakeHighlight } } } } as unknown as Range;
  glow(range, life);
  strictEqual(marks.has("orbit-place"), true);
  strictEqual(scheduled.length, 1);
  strictEqual(scheduled[0]!.stopped, false);
  life.end();
  strictEqual(marks.has("orbit-place"), false);
  strictEqual(scheduled[0]!.stopped, true);
  glow(range, life);
  strictEqual(marks.has("orbit-place"), false);
  strictEqual(scheduled.length, 1);
});
