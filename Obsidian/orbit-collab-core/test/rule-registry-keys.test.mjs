import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { isName, isPunct, javaScriptOf, literalText, sourceFiles } from "./helpers/source-walk.mjs";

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

  it("Orbit Sync keeps, letter for letter, every registry key that the installed build (0.1.0-dev.11) reads, so a reload across builds finds what the other build left", () => {
    const keys = new Set(sourceFiles({ roots: ["orbit-sync", "orbit-core", "orbit-collab-core"] }).flatMap(rel => registryKeys(javaScriptOf(rel))).map(site => site.key));
    assert.deepEqual(INSTALLED_SYNC_REGISTRY_KEYS.filter(key => !keys.has(key)), [], "a key that changes its shape takes a new name beside the old one (contract 1.6)");
  });
});
