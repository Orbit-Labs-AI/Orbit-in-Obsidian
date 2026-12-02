import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { loadOrbitModule } from "./helpers/kit-dom.mjs";

const { mergeRuleText } = loadOrbitModule("split-explorer/rules.js");

describe("split-explorer merge of concurrent rule edits", () => {
  it("the same edit of one line on two devices merges into that edit once", () => {
    assert.deepEqual(mergeRuleText("/A\n/C\n", "/B\n/C\n/D\n", "/B\n/C\n"), { text: "/B\n/C\n/D\n", conflict: false });
  });

  it("the same deletion on two devices merges, beside an edit that only one device made", () => {
    assert.deepEqual(mergeRuleText("/A\n/B\n/C\n", "/A\n/C\n/D\n", "/A\n/C\n"), { text: "/A\n/C\n/D\n", conflict: false });
  });

  it("different edits of the same line stay a conflict", () => {
    assert.deepEqual(mergeRuleText("/A\n/C\n", "/B\n/C\n", "/X\n/C\n"), { text: null, conflict: true });
    assert.deepEqual(mergeRuleText("/A\n/B\n/C\n", "/A\n/C\n", "/A\n/Z\n/C\n"), { text: null, conflict: true });
  });

  it("insertions at the same place on two devices keep each new line once", () => {
    assert.deepEqual(mergeRuleText("/A\n", "/A\n/B\n", "/A\n/B\n/C\n"), { text: "/A\n/B\n/C\n", conflict: false });
  });
});
