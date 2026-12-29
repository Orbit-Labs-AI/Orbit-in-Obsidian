import { deepStrictEqual, match, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { piecesOf } from "../../../src/workers/index/cut.ts";
import { sheetOf } from "../../../src/workers/index/note.ts";

const tags = { tags: ["search.meaning"] };
const cut = (text: string, most = 400, title = "Whales") => [...piecesOf(title, sheetOf(`${title}.md`, text, () => null), most)];
const sentences = (count: number, word = "whale") => Array.from({ length: count }, (_, i) => `The ${word} number ${i} dives.`).join(" ");

test("each piece says of what it speaks: the title and the headings above it stand in front", tags, () => {
  const pieces = cut("Intro.\n\n# Food\n\nThey eat krill.\n\n## Winter\n\nThey fast.\n\n# Sleep\n\nThey rest.");
  deepStrictEqual(pieces.map(({ words }) => words), [
    "Whales\nIntro.", "Whales › Food\nThey eat krill.", "Whales › Food › Winter\nThey fast.", "Whales › Sleep\nThey rest.",
  ]);
});

test("neighbours below one heading go together, a long paragraph is parted at the end of a sentence, and no word is lost", tags, () => {
  strictEqual(cut("One.\n\nTwo.\n\n- three\n- four").length, 1);
  const text = `${sentences(60)}\n\n${sentences(3, "seal")}`, pieces = cut(text);
  ok(pieces.length > 3);
  ok(pieces.every(({ words }) => words.length <= 400));
  ok(pieces.slice(0, -2).every(({ words }) => /[.]$/.test(words)));
  strictEqual(pieces.map(({ from, to }) => text.slice(from, to)).join(" ").replace(/\s+/g, " ").trim(), text.replace(/\s+/g, " "));
  ok(cut("鲸鱼睡觉时只有一半的大脑休息。".repeat(60)).every(({ words }) => words.length <= 400 && words.endsWith("。")));
});

test("properties and where links lead stay out of it, the words of a link stay in", tags, () => {
  const [piece, ...more] = cut("---\nsecret: 1234\n---\nSee [the paper](https://example.org/a_(b)?token=abc \"A title\") and https://example.org/x?key=1 and [[Sleep|how they rest]].");
  strictEqual(more.length, 0);
  match(piece!.words, /the paper/);
  match(piece!.words, /how they rest/);
  ok(!/1234|token|key=1|example\.org/.test(piece!.words));
});

test("a note that is only a title is found by it, and an empty one has nothing to send", tags, () => {
  deepStrictEqual(cut("").map(({ words }) => words), ["Whales"]);
  deepStrictEqual(cut("---\na: 1\n---\n").map(({ words }) => words), ["Whales"]);
  deepStrictEqual(cut("", 400, "–"), []);
});

test("the same words have the same digest, and an edit changes only that of its own piece", tags, () => {
  const text = (food: string) => `# Food\n\n${food}\n\n# Sleep\n\nThey rest.`, digests = (food: string) => cut(text(food)).map(({ digest }) => digest);
  const [food, sleep] = digests("Krill."), [later, same] = digests("Krill, and small fish.");
  deepStrictEqual([sleep === same, food === later, new Set([food, sleep, later]).size], [true, false, 3]);
});

test("whatever a note holds, its pieces go forward, none is longer than allowed, and it ends", tags, () => {
  let seed = 24;
  const next = (below: number) => { seed = (seed * 48_271) % 2_147_483_647; return seed % below; };
  const parts = ["# ", "## Title\n", "\n\n", "- [ ] item\n", "word ", "鲸鱼", "。", "| a | b |\n|---|---|\n| 1 | 2 |\n", "```\ncode\n```\n", "> quote\n", "[a](b", "](", "🐋", "\u0000", "x".repeat(300), "https://e.org/", "%%", "---\n"];
  for (let round = 0; round < 400; round++) {
    const text = Array.from({ length: next(40) }, () => parts[next(parts.length)]).join(""), most = 60 + next(600);
    let at = 0;
    for (const { from, to, words } of cut(text, most)) {
      ok(words.length <= most && from >= at && to >= from && to <= text.length, JSON.stringify({ text, most, from, to }));
      at = to;
    }
  }
});
