import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { SOURCE_ROOTS, checkSites, isMemberName, isName, isPunct, javaScriptOf, listFiles } from "./helpers/source-walk.mjs";

const APPENDED_CODE_RULE = "A test reaches what a module exports, through a sandbox of load.cjs that shares the module instances; it never appends code to a module to reach its private names, which breaks every test of the file when one name changes.";
const TEST_EXTENSIONS = Object.freeze([".js", ".cjs", ".mjs"]);
const LOADERS = new Set(["loadLocal"]);

export function appendedCodeSites(model) {
  const { tokens, partner, enclosing } = model;
  const sites = [];
  tokens.forEach((token, index) => {
    if (!LOADERS.has(token.value) || !isName(token) || isMemberName(model, index) || !isPunct(tokens[index + 1], "(")) return;
    const open = index + 1;
    for (let inner = open + 1; inner < partner[open]; inner += 1) {
      const object = enclosing[inner];
      const isOptionKey = isName(tokens[inner], "append") && isPunct(tokens[inner + 1], ":") && isPunct(tokens[object], "{") && enclosing[object] === open;
      if (isOptionKey) sites.push({ file: model.rel, line: model.lineOf(inner), key: `${token.value} append` });
    }
  });
  return sites;
}

function testFiles() {
  return SOURCE_ROOTS.flatMap(root => listFiles(`${root}/test`, { extensions: TEST_EXTENSIONS, skipFolders: new Set(["node_modules"]) }));
}

describe("tests load modules without appending code to them", () => {
  it("the check finds code appended through the loader and ignores other append keys and loader options", () => {
    const planted = javaScriptOf("orbit-board/test/planted.test.cjs", [
      "const Board = loadLocal(file, host, { append: \"\\nmodule.exports.test = { View };\" });",
      "const Notify = loadLocal(file, host, {",
      "  overrides,",
      "  append: `\\nmodule.exports.View = View;`,",
      "});",
      "const adapter = { append: async (p, text) => files.set(p, text) };",
      "const plain = loadLocal(file, host, { overrides: { append: 1 } });",
      "const sandbox = createSandbox(host, { onModule });",
      "helper.loadLocal(file, host, { append: \"x\" });",
    ].join("\n"));
    assert.deepEqual(appendedCodeSites(planted).map(site => `${site.line} ${site.key}`), ["1 loadLocal append", "4 loadLocal append"]);
  });

  it("the scan reads the test folders of every root", () => {
    const files = testFiles();
    for (const sample of ["orbit-collab-core/test/ui.test.cjs", "orbit-board/test/helpers/board-test-env.cjs", "orbit-notify/test/integration.test.cjs"]) assert.ok(files.includes(sample), `${sample} is scanned`);
  });

  it(APPENDED_CODE_RULE, t => {
    const sites = testFiles().flatMap(rel => appendedCodeSites(javaScriptOf(rel)));
    const result = checkSites(t, { check: "appended-test-code", rule: APPENDED_CODE_RULE, sites });
    assert.ok(result.ok, result.message);
  });
});
