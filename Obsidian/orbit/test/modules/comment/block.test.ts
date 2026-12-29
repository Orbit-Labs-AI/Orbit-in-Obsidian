import assert from "node:assert/strict";
import { test } from "node:test";
import { Blocks, type Chosen, type Step } from "../../../src/modules/comment/block/choose.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";

const NOTE = [
  "# Harbour", "", "Boats leave before noon.", "", "## Fees", "- one boat", "  - in winter", "- two boats", "", "The fee is due.", "",
  "| Boat | Fee |", "| --- | --- |", "| Anna | 40 |", "", "> [!note] Mind", "> the gate", "", "```js", "pay();", "", "leave();", "```", "", "$$", "a^2", "$$", "", "## Crew", "![[anna.png]]", "",
].join("\n");
const blocks = new Blocks(parse(NOTE)), on = (words: string, from = blocks) => from.at(from.tree.text.indexOf(words))!;
const words = (chosen: Chosen | null, from = blocks) => { if (!chosen) return null; const { from: start, to } = from.span(chosen); return from.tree.text.slice(start, to); };
const alone = (text: string, from = blocks): Chosen => ({ first: on(text, from), last: on(text, from) });
const walk = (from: Chosen | null, ...steps: readonly (Step | "more" | "less")[]) => steps.reduce<Chosen | null>((now, step) => step === "more" ? blocks.step(now, "next", true) : step === "less" ? blocks.step(now, "before", true) : blocks.step(now, step), from);

test("each line belongs to the block that a reader sees there, and an empty one between two blocks to none", { tags: ["comment.write"] }, () => {
  assert.equal(blocks.at(NOTE.indexOf("\n\nBoats") + 1), null);
  assert.equal(on("# Harbour").kind, "heading");
  assert.equal(words(alone("two boats")), "- two boats");
  assert.equal(words(alone("in winter")), "- in winter", "the inner item, not the one around it");
  assert.equal(words(alone("one boat")), "- one boat\n  - in winter");
  assert.equal(blocks.at(NOTE.indexOf("pay();\n") + 7)?.kind, "code", "an empty line in the code");
  for (const line of ["| Boat", "| ---", "| Anna"]) assert.equal(on(line).kind, "table", line);
  for (const line of ["> [!note]", "the gate"]) assert.equal(on(line).kind, "callout", line);
  assert.equal(words({ first: blocks.at(NOTE.indexOf("noon.") + 5)!, last: on("Boats") }), "Boats leave before noon.", "right behind the last word");
});

test("a heading stands for its section, and the arrows walk in the order of the text", { tags: ["comment.write"] }, () => {
  assert.equal(words(alone("## Fees")), NOTE.slice(NOTE.indexOf("## Fees"), NOTE.indexOf("\n\n## Crew")));
  const seen = [];
  for (let now = blocks.step(null, "next"); now; now = blocks.step(now, "next")) seen.push(now.first.kind);
  assert.deepEqual(seen, ["heading", "paragraph", "heading", "item", "item", "item", "paragraph", "table", "callout", "code", "formula", "heading", "paragraph"]);
  assert.equal(words(walk(alone("two boats"), "before")), "- in winter");
  assert.equal(words(walk(null, "last")), "![[anna.png]]");
  assert.equal(walk(null, "last", "next"), null, "behind the last one there is nothing");
  assert.equal(blocks.near(NOTE.indexOf("\n\nThe fee") + 1)!.first, on("The fee"), "between two blocks it begins with the next");
});

test("outwards leads to the item, the list, the section and the one around it; inwards to the first inside", { tags: ["comment.write"] }, () => {
  const inner = alone("in winter"), list = "- one boat\n  - in winter\n- two boats";
  assert.equal(words(walk(inner, "out")), "- one boat\n  - in winter", "past the list that holds this item alone");
  assert.equal(words(walk(inner, "out", "out")), list);
  assert.equal(walk(inner, "out", "out", "out")!.first, on("## Fees"));
  assert.equal(walk(inner, "out", "out", "out", "out")!.first, on("# Harbour"));
  assert.equal(walk(inner, "out", "out", "out", "out", "out"), null);
  assert.equal(words(walk(inner, "out", "out", "in")), "- one boat\n  - in winter");
  assert.equal(words(walk(inner, "out", "out", "next")), "The fee is due.", "a list is left at its end");
  assert.equal(words(walk(alone("## Fees"), "in")), "- one boat\n  - in winter");
});

test("with Shift the choice grows and shrinks at its end, and every press is seen", { tags: ["comment.write"] }, () => {
  const items = walk(alone("one boat"), "more")!;
  assert.equal(words(items), "- one boat\n  - in winter\n- two boats", "the inner item is in it already");
  assert.equal(blocks.count(items), 2);
  assert.equal(words(walk(items, "more")), "- one boat\n  - in winter\n- two boats\n\nThe fee is due.");
  assert.equal(words(walk(items, "more", "less")), words(items));
  assert.equal(words(walk(alone("two boats"), "less")), "- in winter\n- two boats", "the other way round it is the same");
  assert.deepEqual(blocks.trail(items), ["Harbour", "Fees"]);
  assert.deepEqual(blocks.trail(alone("## Crew")), ["Harbour"]);
});

test("after an edit the same blocks are chosen again, and what was deleted no longer is", { tags: ["comment.write"] }, () => {
  const text = NOTE.replace("Boats leave", "Some words more. Boats leave"), later = new Blocks(parse(text)), by = text.length - NOTE.length;
  for (const chosen of [alone("two boats"), alone("## Fees"), walk(alone("one boat"), "more")!, walk(alone("in winter"), "out", "out")!]) {
    const { from, to } = blocks.span(chosen);
    assert.equal(words(later.again({ from: from + by, to: to + by }), later), words(chosen));
  }
  assert.equal(later.again({ from: 30, to: 30 }), null);
});

test("five thousand lines are walked without a pause", { tags: ["comment.write"] }, () => {
  const long = new Blocks(parse(Array.from({ length: 5_000 }, (_, at) => at % 50 ? "- item " + at : "\n## Part " + at + "\n").join("\n")));
  let now = long.near(long.tree.text.length / 2), worst = 0;
  for (const step of ["next", "out", "out", "out", "in", "before", "last", "first"] as const) {
    const begun = performance.now();
    now = long.step(now, step) ?? now;
    long.trail(now!);
    worst = Math.max(worst, performance.now() - begun);
  }
  assert.ok(worst < 50, Math.round(worst) + " ms for one key");
});
