import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { layerOf, plantedTree, sourceTree } from "./helpers/import-graph.mjs";
import { checkSites, isName, isPunct, javaScriptOf, literalText, rootOf, sourceFiles } from "./helpers/source-walk.mjs";

const KEY_OWNER_RULE = "One module owns a registry key and writes out its Symbol.for(...) name; every other module gets the key, or what stands under it, from the owner.";
const INSTALLED_SYNC_REGISTRY_KEYS = Object.freeze([
  "orbit-sync.config-handoff",
  "orbit-sync.loaded-at",
  "orbit-sync.locks",
  "orbit-sync.reloading",
  "orbit-sync.rolled-back",
  "orbit-sync.startup-done",
]);

export function registryKeys(model) {
  const { tokens } = model;
  const keys = [];
  tokens.forEach((token, index) => {
    const call = isName(token, "Symbol") && isPunct(tokens[index + 1], ".") && isName(tokens[index + 2], "for") && isPunct(tokens[index + 3], "(");
    const key = call ? literalText(tokens[index + 4]) : null;
    if (key !== null && isPunct(tokens[index + 5], ")")) keys.push({ file: model.rel, line: model.lineOf(index), key });
  });
  return keys;
}

function byOwnership(key) {
  const strangerTo = rel => (key.startsWith(rootOf(rel)) || key.startsWith(`orbit-${rootOf(rel)}`) ? 0 : 1);
  return (left, right) => layerOf(left.file) - layerOf(right.file) || strangerTo(left.file) - strangerTo(right.file) || left.file.localeCompare(right.file);
}

function keyOwnerSites(tree) {
  const uses = new Map();
  for (const site of tree.files.flatMap(rel => registryKeys(tree.modelOf(rel)))) {
    if (!uses.has(site.key)) uses.set(site.key, new Map());
    if (!uses.get(site.key).has(site.file)) uses.get(site.key).set(site.file, site);
  }
  return [...uses].flatMap(([key, byFile]) => {
    const [owner, ...others] = [...byFile.values()].sort(byOwnership(key));
    return others.map(({ file, line }) => ({ file, line, key: `Symbol.for("${key}")`, note: `belongs to ${owner.file}` }));
  });
}

describe("registry keys that plugins of two builds share", () => {
  it("the scan finds Symbol.for keys in either quote and skips strings, comments and computed keys", () => {
    const planted = javaScriptOf("orbit-sync/src/planted.js", [
      "const LOCKS = Symbol.for(\"orbit-sync.locks\");",
      "const live = Symbol.for('orbit-diagrams.live');",
      "const label = \"Symbol.for('orbit-sync.reloading')\";",
      "/* Symbol.for(\"orbit-sync.rolled-back\") */",
      "const computed = Symbol.for(prefix + \".x\");",
    ].join("\n"));
    assert.deepEqual(registryKeys(planted).map(site => `${site.line} ${site.key}`), ["1 orbit-sync.locks", "2 orbit-diagrams.live"]);
  });

  it("the check finds a planted key in a second module, names the module of the earliest layer or of the plugin in the key's name as its owner, and passes a key that one module writes twice", () => {
    const tree = plantedTree({
      "orbit-board/src/a.js": "const SHARED = Symbol.for(\"orbit.planted\");",
      "orbit-core/collab/b.js": "const SHARED = Symbol.for('orbit.planted');",
      "orbit-core/runtime/z.js": "const SHARED = Symbol.for(\"orbit.planted\");",
      "orbit-sync/src/c.js": "const LOCKS = Symbol.for(\"orbit-sync.planted\");\nconst again = () => Symbol.for(\"orbit-sync.planted\");",
      "orbit-comments/src/d.js": "const LIVE = Symbol.for(\"orbit-diagrams.planted\");",
      "diagrams/src/e.js": "const LIVE = Symbol.for(\"orbit-diagrams.planted\");",
    });
    assert.deepEqual(keyOwnerSites(tree), [
      { file: "orbit-core/collab/b.js", line: 1, key: "Symbol.for(\"orbit.planted\")", note: "belongs to orbit-core/runtime/z.js" },
      { file: "orbit-board/src/a.js", line: 1, key: "Symbol.for(\"orbit.planted\")", note: "belongs to orbit-core/runtime/z.js" },
      { file: "orbit-comments/src/d.js", line: 1, key: "Symbol.for(\"orbit-diagrams.planted\")", note: "belongs to diagrams/src/e.js" },
    ]);
  });

  it(KEY_OWNER_RULE, t => {
    const result = checkSites(t, { check: "registry-key-owner", rule: KEY_OWNER_RULE, sites: keyOwnerSites(sourceTree()) });
    assert.ok(result.ok, result.message);
  });

  it("Orbit Sync keeps, letter for letter, every registry key that the installed build (0.1.0-dev.11) reads, so a reload across builds finds what the other build left", () => {
    const keys = new Set(sourceFiles({ roots: ["orbit-sync", "orbit-core", "orbit-collab-core"] }).flatMap(rel => registryKeys(javaScriptOf(rel))).map(site => site.key));
    assert.deepEqual(INSTALLED_SYNC_REGISTRY_KEYS.filter(key => !keys.has(key)), [], "a key that changes its shape takes a new name beside the old one (contract 1.6)");
  });
});
