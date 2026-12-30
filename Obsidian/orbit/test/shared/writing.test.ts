import assert from "node:assert/strict";
import { test } from "node:test";
import { assertSteps, countSteps } from "../kit/count-steps.ts";
import { changeOf, linesOf, wordsIn } from "../../src/shared/writing/change.ts";
import { FEWEST, keywords, termsIn, termsOfDay } from "../../src/shared/writing/terms.ts";
import { countWords, visible } from "../../src/shared/writing/words.ts";

const change = (before: string, after: string) => changeOf(linesOf(before), linesOf(after));
const counts = (before: string, after: string) => { const { plus, minus, touched } = change(before, after); return [plus, minus, touched]; };

test("Chinese counts by character, other words by word, an address as one and the mark of a list as none", { tags: ["metrics.words"] }, () => {
  for (const [words, n] of [
    ["今天写了三页", 6], ["Walk the quay", 3], ["用 Obsidian 写作", 4], ["It’s a well-known path_name", 4], ["- [ ] Call the printer", 3], ["> 2. zwei", 1],
    ["See https://example.org/a-b?c=1 today", 3], ["ひらがな", 4], ["한국어", 3], ["—— …", 0], ["", 0], ["3.14 pages", 3],
  ] as const) assert.equal(countWords(words), n, words);
});

test("a curly apostrophe still joins a word after the character cache turns over", { tags: ["metrics.words"] }, () => {
  assert.equal(countWords("It’s"), 1);
  countWords(Array.from({ length: 4_097 }, (_, i) => String.fromCodePoint(0x10000 + i)).join(""));
  assert.equal(countWords("It’s"), 1);
});

test("a line counts as a reader sees it", { tags: ["metrics.words"] }, () => {
  assert.equal(visible("See [[Notes/Harbour map.md#North|the map]] and [[Notes/Quay.md]]"), "See the map and Quay");
  assert.equal(visible("[Fees](https://example.org/x) <b>now</b> ^abc-1").trim(), "Fees  now");
  assert.equal(wordsIn(linesOf("---\r\ntitle: Ten words that nobody counts\r\n---\r\nOne %% hidden\r\nstill hidden %% two\r\n<!-- three --> four")), 3);
  assert.equal(wordsIn(linesOf("\uFEFF---\n---\nOne two")), 2);
});

test("what was rewritten counts both ways, what moved or only looks different counts neither", { tags: ["metrics.personal-word-delta", "metrics.git-word-delta"] }, () => {
  const text = "First the maps.\n\nThen the quay walls.\n\nLast the bill.";
  assert.deepEqual(counts(text, "Last the bill.\n\nFirst the maps.\n\nThen the quay walls."), [0, 0, false]);
  assert.deepEqual(counts(text, text.replace("quay walls", "harbour")), [1, 2, true]);
  assert.deepEqual(counts(text, text.replace("maps.", "maps!")), [0, 0, true]);
  assert.deepEqual(counts("---\nstatus: open\n---\nOne", "---\nstatus: done and more\n---\nOne"), [0, 0, false]);
  assert.deepEqual(counts("See [[Old name]]", "See [[New name]]"), [0, 0, false]);
  assert.deepEqual(counts("", text), [10, 0, true]);
  assert.deepEqual(counts(text, ""), [0, 10, true]);
  assert.deepEqual(counts("一二三四", "一二五三四"), [1, 0, true]);
});

test("a note that is replaced as a whole is counted in steps that grow with its length", { tags: ["metrics.bulk-writing"] }, t => {
  const lines = (word: string) => Array.from({ length: 20_000 }, (_, n) => word + " " + n).join("\n"), before = linesOf(lines("old")), after = linesOf(lines("new"));
  const steps = countSteps(), { plus, minus } = changeOf(before, after);
  assertSteps(t, steps() / 40_000, 50, "counting 40,000 lines, for each line");
  assert.deepEqual([plus, minus], [40_000, 40_000]);
});

test("a name that somebody writes goes along whole, so that it is known whom the words name", { tags: ["metrics.collaboration"] }, () => {
  assert.equal(change("Ask  about it", "Ask @{Alice Chen} about it").text, "@{Alice Chen}");
  assert.equal(change("Ask @{Alice} about it", "Ask @{Alice Chen} about it").text, "@{Alice Chen}");
  assert.equal(change("Ask about it", "Ask @bob about it").text, "@bob");
});

test("a word is a keyword when three notes hold it, however often and on however many days it was written", { tags: ["metrics.keywords"] }, () => {
  const note = (id: string, title: string, text: string) => ({ note: id, title, terms: termsIn(text) });
  const monday = termsOfDay([note("a", "Harbour", "鲸鱼 whales whales"), note("b", "Untitled 2", "whales and the quay")], 100), tuesday = termsOfDay([note("a", "Harbour", "whales again"), note("c", "Fees", "whales, 鲸鱼")], 100);
  assert.equal(FEWEST, 3);
  assert.deepEqual(keywords([monday, tuesday], { most: 10 }), [{ word: "whales", notes: 3 }]);
  assert.deepEqual(keywords([monday, tuesday], { most: 10, titled: true }), [{ word: "whales", notes: 3 }, { word: "fees", notes: 1 }, { word: "harbour", notes: 1 }]);
  assert.deepEqual(keywords([monday, tuesday], { most: 10, without: new Set(["whales"]) }), []);
});

test("what fits any subject, a number, a version, code or a name in an address is no keyword", { tags: ["metrics.keywords"] }, () => {
  assert.deepEqual([...termsIn("因为 the 2026 v1.2.3 a1b2c3d4 `const x` https://example.org/whales [Fees](https://example.org/harbour) @{Alice Chen} [[Notes/Quay|the quay]]")].sort(), ["fees", "quay"]);
});
