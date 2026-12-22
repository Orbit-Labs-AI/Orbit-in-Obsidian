import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { loadOrbitModule } from "./helpers/kit-dom.mjs";

const { mergeRuleText } = loadOrbitModule("split-explorer/rules.js");
const { RulePull } = loadOrbitModule("split-explorer/pull-rules.js");

describe("rename evidence from a pull", () => {
  const change = { deleted: ["Work/old.md"], added: ["Work/New.md"], modified: [] };

  it("a failed pull never offers a rule repair, even with the proposed paths still attached", () => {
    const pull = new RulePull("b", "a", 1);
    pull.update(change, null, {});
    pull.update({ ...change, failed: true, after: "a" }, 2, {});
    assert.equal(pull.eligible, false);
  });

  it("the names that landed decide, not ones announced only before the pull", async () => {
    const pull = new RulePull("b", "a", 1);
    pull.update(change, null, {});
    pull.observe("Work/old.md", "Work/New.md");
    pull.update({ ...change, added: ["Other/name.md"] }, 2, {});
    const index = { current: async () => true, history: () => [] };
    const adapter = { exists: async p => p === "Work/New.md" };
    const paths = await pull.moves([{ literal: "work/old.md" }], index, adapter);
    assert.equal(paths.length, 0);
  });
});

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
