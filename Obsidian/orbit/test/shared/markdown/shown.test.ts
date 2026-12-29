import assert from "node:assert/strict";
import { assertSteps, countSteps } from "../../kit/count-steps.ts";
import test from "node:test";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { drawnFrom, FORMULA, lettersIn, wordsOf } from "../../../src/shared/markdown/shown.ts";

/** What stands in the note for these words of the drawing; `nth` counts them where they are drawn more than once. */
function chosen(source: string, drawing: string, words: string, nth = 0): string | null {
  let at = -1;
  for (let left = nth; left >= 0; left--) at = drawing.indexOf(words, at + 1);
  assert.ok(at >= 0, `"${words}" is drawn`);
  const found = drawnFrom(parse(source), { from: 0, to: source.length }, drawing).toSource(at, at + words.length);
  return found && source.slice(found.from, found.to);
}

test("words selected in the reading view are exactly those words in the note", { tags: ["comment.exact-selection"] }, () => {
  const text = "The **fee** is `40` crowns, see [[Tide Table|the table]] or [the web](https://a.b/fee) ==now== ^p1";
  const drawing = "The fee is 40 crowns, see the table or the web now";
  assert.equal(chosen(text, drawing, "is 40 crowns"), "is `40` crowns");
  assert.equal(chosen(text, drawing, "fee is"), "fee** is");
  assert.equal(chosen(text, drawing, "the table"), "the table");
  assert.equal(chosen(text, drawing, "web now"), "web](https://a.b/fee) ==now");
  assert.equal(chosen(text, drawing, " fee "), "fee");
});

test("the same word twice is the one that was selected", { tags: ["comment.exact-selection"] }, () => {
  const text = "fee and *fee* and **fee**", found = drawnFrom(parse(text), { from: 0, to: text.length }, "fee and fee and fee");
  assert.deepEqual([found.toSource(0, 3), found.toSource(8, 11), found.toSource(16, 19)], [{ from: 0, to: 3 }, { from: 9, to: 12 }, { from: 20, to: 23 }]);
});

test("lists, tables, callouts and code are found by their words, whatever marks them up", { tags: ["comment.exact-selection"] }, () => {
  assert.equal(chosen("- [ ] one ==hi==\n  - two\n- three", "\none hi\ntwo\nthree\n", "two"), "two");
  assert.equal(chosen("| a | b |\n|---|---|\n| c d | ~~a~~ |", "a b c d a", "a", 1), "a");
  assert.equal(chosen("| a | b |\n|---|---|\n| c d | ~~e~~ |", "abc de", "c de"), "c d | ~~e");
  assert.equal(chosen("> [!note]\n> The fee\n> is due", "NoteThe fee is due", "fee is"), "fee\n> is");
  assert.equal(chosen("```js\nlet a = 1\n```", "let a = 1Copy", "a = 1"), "a = 1");
  assert.equal(chosen("Mass $m^2$ grows[^1] fast", "Mass  grows[1] fast", "grows[1] fast"), "grows[^1] fast");
});

test("Chinese words, emoji and what is not from the note", { tags: ["comment.exact-selection"] }, () => {
  assert.equal(chosen("港务**费用**为四十🐋克朗。", "港务费用为四十🐋克朗。", "费用为四十🐋"), "费用**为四十🐋");
  assert.equal(chosen("> [!tip]\n> Look", "TipLook", "Tip"), null);
});

test("a span of the note leads back to where it is drawn, and a formula to nothing", { tags: ["comment.marks"] }, () => {
  const text = "The **fee** is $a^2$ now", drawing = "The fee is  now", found = drawnFrom(parse(text), { from: 0, to: text.length }, drawing);
  assert.deepEqual(found.toDrawn(6, 14), { from: 4, to: 10 });
  assert.equal(found.toDrawn(16, 19), null);
});

test("the words of each block are told letter by letter with their places, a formula as one, and without what isn't drawn as these words", { tags: ["comment.marks"] }, () => {
  const source = "- The **fee** is $a^2$ &amp; [[Tide#Low|low]][^1] ![[Map]]\n- <u>two</u>\n\n> ```js\n> a < b\n> ```", all = wordsOf(parse(source));
  assert.deepEqual(all.map(({ text }) => text), ["Thefeeis" + FORMULA + "low", "two", "ab"]);
  for (const { text, from, to } of all) assert.deepEqual([...text].map((letter, at) => letter === FORMULA ? "$a^2$" : letter), from.map((start, at) => source.slice(start, to[at])));
  const [first] = all, fee = source.indexOf("fee**"), formula = source.indexOf("^2");
  assert.deepEqual([lettersIn(first!, { from: fee, to: fee + 5 }), lettersIn(first!, { from: formula, to: formula + 1 })], [{ from: 3, to: 6 }, { from: 8, to: 9 }]);
});

test("a section of 60 kB that differs in every paragraph is mapped in one walk", { tags: ["comment.exact-selection"] }, t => {
  const line = "The **fee** is `40` crowns and $x^2$ more, see [[Tide|the table]].\n", text = line.repeat(900), drawing = "The fee is 40 crowns and  more, see the table.\n".repeat(900), tree = parse(text);
  const steps = countSteps();
  const found = drawnFrom(tree, { from: 0, to: text.length }, drawing);
  assertSteps(t, steps() / 900, 2_500, "mapping 900 paragraphs, for each paragraph");
  assert.equal(text.slice(...Object.values(found.toSource(drawing.length - 11, drawing.length - 2)!) as [number, number]), "the table");
});
