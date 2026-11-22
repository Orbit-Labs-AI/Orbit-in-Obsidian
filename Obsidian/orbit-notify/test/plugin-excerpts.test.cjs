"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { markChanges } = require("../src/excerpts");

const unmark = markdown => markdown.replace(/==/g, "");

test("a highlight never breaks Markdown: removing the marks it added gives back the text, and code, links and math stay unmarked", () => {
  const cases = [
    ["The plan ships on Friday.", "The plan ships on Monday after review."],
    ["- [ ] Write the guide", "- [ ] Write the guide and the changelog"],
    ["Use `npm test` before you push.", "Use `npm run check` before you push today."],
    ["See [[Plan]] for details.", "See [[Plan v2]] for the new details."],
    ["Area $a^2$ grows.", "Area $a^2 + b^2$ grows fast."],
    ["| a | b |", "| a | b and c |"],
    ["计划周五发布。", "计划下周一评审后发布。"],
  ];
  for (const [before, after] of cases) {
    const { markdown } = markChanges(before, after);
    assert.equal(unmark(markdown), after, `${before} → ${after}`);
    for (const span of [/`[^`]*`/g, /\[\[[^\]]*\]\]/g, /\$[^$]*\$/g]) for (const match of markdown.matchAll(span)) assert.equal(match[0].includes("=="), false, match[0]);
  }
});

test("a block of code or math is never marked, and a change that only removes text says what was removed instead", () => {
  assert.deepEqual(markChanges("x = 1", "x = 2", ["code"]), { markdown: "x = 2", removed: "" });
  const removed = markChanges("Ship it on Friday and Monday.", "Ship it on Friday.");
  assert.equal(removed.markdown, "Ship it on Friday.");
  assert.match(removed.removed, /and Monday/);
});
