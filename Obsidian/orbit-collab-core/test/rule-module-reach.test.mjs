import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { PLUGIN_ENTRIES, importGraph, plantedTree, reachedFrom, sourceTree } from "./helpers/import-graph.mjs";
import { checkSites, isName, isPunct, literalText } from "./helpers/source-walk.mjs";

const PERSONAL_CATALOGS = "orbit-core/locales/personal/";
const REACH_RULE = "Every module is loaded by a plugin, directly or through others, the word catalogs of Orbit in Obsidian Personal apart: a module that nobody loads joins with the change that uses it, or goes.";
const REEXPORT_RULE = "No module only hands on what other modules export: a caller requires the module that holds the code.";
const LISTING_PUNCTUATION = new Set(["{", "}", "=", ",", ";", ":", ".", "...", ")"]);
const OWN_CONTENT = new Set(["class", "function", "new", "this", "true", "false", "null", "undefined", "NaN", "Infinity"]);

function reachSites(tree, entries) {
  const reached = reachedFrom(importGraph(tree), entries);
  return tree.files.filter(rel => !reached.has(rel) && !rel.startsWith(PERSONAL_CATALOGS)).map(file => ({ file, line: 1, key: "no plugin loads it" }));
}

function onlyHandsOn({ tokens }) {
  let modules = 0;
  let index = literalText(tokens[0]) === "use strict" ? 2 : 0;
  while (index < tokens.length) {
    const token = tokens[index];
    if (isPunct(token, "{") && isPunct(tokens[index + 1], "}") && !isPunct(tokens[index + 2], "=")) return false;
    const specifier = isName(token, "require") && isPunct(tokens[index + 1], "(") && isPunct(tokens[index + 3], ")") ? literalText(tokens[index + 2]) : null;
    const quotedKey = token.type === "string" && isPunct(tokens[index + 1], ":");
    const lists = isName(token) ? !OWN_CONTENT.has(token.value) : quotedKey || (isPunct(token) && LISTING_PUNCTUATION.has(token.value));
    if (specifier === null && !lists && !(isPunct(token, "(") && isName(tokens[index - 1], "freeze"))) return false;
    if (specifier?.startsWith(".")) modules += 1;
    index += specifier === null ? 1 : 4;
  }
  return modules > 0;
}

const reexportSites = tree => tree.files.filter(rel => onlyHandsOn(tree.modelOf(rel))).map(file => ({ file, line: 1, key: "only re-exports" }));

describe("modules and who loads them", () => {
  it("the check finds a planted module that no entry reaches and passes one that a require inside a function loads and a catalog of the Personal edition", () => {
    const tree = plantedTree({
      "orbit-board/src/plugin.js": "const view = () => require(\"./view\");",
      "orbit-board/src/view.js": "module.exports = require(\"../../orbit-core/ui/rows\");",
      "orbit-core/ui/rows.js": "module.exports = { rows: 1 };",
      "orbit-core/ui/left-over.js": "const rows = require(\"./rows\");",
      "orbit-core/locales/collab/left-over.js": "module.exports = {};",
      "orbit-core/locales/personal/board.js": "module.exports = {};",
    });
    assert.deepEqual(reachSites(tree, ["orbit-board/src/plugin.js"]).map(site => site.file), ["orbit-core/ui/left-over.js", "orbit-core/locales/collab/left-over.js"]);
  });

  it("the check finds planted modules that only hand on others, in every form, and passes one that adds a value, a class, a call or a function", () => {
    const tree = plantedTree({
      "orbit-collab-core/whole.js": "\"use strict\";\n\nmodule.exports = require(\"../orbit-core/ui/rows\");",
      "orbit-collab-core/named.js": "\"use strict\";\nconst { rows, menu: list } = require(\"../orbit-core/ui/rows\");\nmodule.exports = { rows, list };",
      "orbit-collab-core/joined.js": "const a = require(\"./a\"), b = require(\"./b\");\nmodule.exports = Object.freeze({ ...a, ...b, first: a.first });",
      "orbit-collab-core/with-text.js": "const a = require(\"./a\");\nmodule.exports = { ...a, version: \"2\" };",
      "orbit-collab-core/with-switch.js": "const a = require(\"./a\");\nmodule.exports = { ...a, fast: true };",
      "orbit-collab-core/with-class.js": "const a = require(\"./a\");\nclass Mark {}\nmodule.exports = { ...a, Mark };",
      "orbit-collab-core/with-call.js": "const { create } = require(\"./a\");\nmodule.exports = create({ a: create });",
      "orbit-collab-core/with-function.js": "module.exports = { rows: () => require(\"../orbit-core/ui/rows\") };",
      "orbit-collab-core/host.js": "module.exports = require(\"obsidian\");",
    });
    assert.deepEqual(reexportSites(tree).map(site => site.file), ["orbit-collab-core/whole.js", "orbit-collab-core/named.js", "orbit-collab-core/joined.js"]);
  });

  it("a module that creates its own cache does more than forward imports", () => {
    const tree = plantedTree({
      "orbit-collab-core/cache.js": "const { start } = require('./a'); const cache = {}; module.exports = { start, cache };",
      "orbit-collab-core/nested.js": "const { start } = require('./a'); module.exports = { start, cache: {} };",
      "orbit-collab-core/forward.js": "const { start, cache } = require('./a'); module.exports = { start, cache };",
    });
    assert.deepEqual(reexportSites(tree).map(site => site.file), ["orbit-collab-core/forward.js"]);
  });

  it("a quoted key can forward a binding, but a quoted value is the module's own", () => {
    const tree = plantedTree({
      "orbit-collab-core/quoted.js": "module.exports = { 'start': require('./a').start };",
      "orbit-collab-core/alias.js": "const { 'start': begin } = require('./a'); module.exports = { 'start-now': begin };",
      "orbit-collab-core/value.js": "module.exports = { 'start': require('./a').start, 'mode': 'auto' };",
    });
    assert.deepEqual(reexportSites(tree).map(site => site.file), ["orbit-collab-core/quoted.js", "orbit-collab-core/alias.js"]);
  });

  it(REACH_RULE, t => {
    const result = checkSites(t, { check: "module-unreached", rule: REACH_RULE, sites: reachSites(sourceTree(), PLUGIN_ENTRIES) });
    assert.ok(result.ok, result.message);
  });

  it(REEXPORT_RULE, t => {
    const result = checkSites(t, { check: "module-only-reexports", rule: REEXPORT_RULE, sites: reexportSites(sourceTree()) });
    assert.ok(result.ok, result.message);
  });
});
