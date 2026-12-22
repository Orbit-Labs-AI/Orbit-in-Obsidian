import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { importGraph, pathBetween, plantedTree, sourceTree } from "./helpers/import-graph.mjs";
import { checkSites } from "./helpers/source-walk.mjs";

const CYCLE_RULE = "No module imports one that leads back to it, also not with a require inside a function: what both need moves into a module that neither of them is, or the caller hands it in.";

function cycleSites(graph) {
  return [...graph.values()].flatMap(edges => {
    const targets = new Set();
    return edges.flatMap(({ from, to, specifier, line }) => {
      if (targets.has(to)) return [];
      targets.add(to);
      const back = pathBetween(graph, to, from);
      return back ? [{ file: from, line, key: `requires ${specifier}`, note: [from, ...back].map(rel => path.basename(rel)).join(" -> ") }] : [];
    });
  });
}

describe("import cycles", () => {
  it("the check finds every import of a planted cycle, also a require inside a function and a module that imports itself, and passes a shared module below", () => {
    const graph = importGraph(plantedTree({
      "orbit-board/src/view.js": "const rows = require(\"./rows\");\nconst names = require(\"./names\");",
      "orbit-board/src/rows.js": "const { label } = require(\"./names\");\nmodule.exports = () => require(\"./menu\").open();\nconst again = () => require(\"./menu\");",
      "orbit-board/src/menu.js": "const open = () => { const { View } = require(\"./view\"); return View; };",
      "orbit-board/src/names.js": "module.exports = { label: 1 };",
      "orbit-board/src/self.js": "module.exports = { again: () => require(\"./self\") };",
    }));
    assert.deepEqual(cycleSites(graph).map(site => `${path.basename(site.file)}:${site.line} ${site.key} (${site.note})`), [
      "view.js:1 requires ./rows (view.js -> rows.js -> menu.js -> view.js)",
      "rows.js:2 requires ./menu (rows.js -> menu.js -> view.js -> rows.js)",
      "menu.js:1 requires ./view (menu.js -> view.js -> rows.js -> menu.js)",
      "self.js:1 requires ./self (self.js -> self.js)",
    ]);
  });

  it(CYCLE_RULE, t => {
    const result = checkSites(t, { check: "import-cycle", rule: CYCLE_RULE, sites: cycleSites(importGraph(sourceTree())) });
    assert.ok(result.ok, result.message);
  });
});
