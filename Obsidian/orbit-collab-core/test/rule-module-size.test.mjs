import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { plantedTree, sourceTree } from "./helpers/import-graph.mjs";
import { checkSites } from "./helpers/source-walk.mjs";

const LINE_LIMIT = 1000;
const SIZE_RULE = `A module has at most ${LINE_LIMIT.toLocaleString("en-US")} lines, the word catalogs apart: what has its own state or its own rule becomes a module of its own, with a test that loads it without its host.`;

const linesOf = text => text.split("\n").length - (text.endsWith("\n") ? 1 : 0);

function sizeSites(tree) {
  return tree.files.filter(rel => !rel.includes("/locales/")).flatMap(file => {
    const lines = linesOf(tree.modelOf(file).text);
    return lines > LINE_LIMIT ? [{ file, line: lines, key: `more than ${LINE_LIMIT} lines` }] : [];
  });
}

describe("the size of a module", () => {
  it("the check finds a planted module of one line too many and passes one at the limit and a catalog", () => {
    const lines = count => `${"x();\n".repeat(count)}`;
    const tree = plantedTree({
      "orbit-board/src/at-the-limit.js": lines(LINE_LIMIT),
      "orbit-board/src/one-more.js": lines(LINE_LIMIT + 1),
      "orbit-core/locales/collab/words.js": lines(LINE_LIMIT + 1),
    });
    assert.deepEqual(sizeSites(tree), [{ file: "orbit-board/src/one-more.js", line: LINE_LIMIT + 1, key: "more than 1000 lines" }]);
  });

  it(SIZE_RULE, t => {
    const result = checkSites(t, { check: "module-size", rule: SIZE_RULE, sites: sizeSites(sourceTree()) });
    assert.ok(result.ok, result.message);
  });
});
