import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { javaScriptOf, requiresOf, resolveSpecifier } from "./helpers/source-walk.mjs";

const HOST_MODULES = Object.freeze(["obsidian", "electron"]);
const PURE_STATISTICS_MODULES = Object.freeze(["orbit-notify/src/stats-records.js", "orbit-notify/src/stats-build.js"]);

export function hostRequires(entry, { modelOf = javaScriptOf, resolve = resolveSpecifier } = {}) {
  const seen = new Set();
  const found = [];
  const visit = (rel, chain) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    for (const { specifier } of requiresOf(modelOf(rel))) {
      if (HOST_MODULES.includes(specifier)) found.push([...chain, rel, specifier].join(" -> "));
      const target = resolve(rel, specifier);
      if (target && /\.(?:c|m)?js$/.test(target)) visit(target, [...chain, rel]);
    }
  };
  visit(entry, []);
  return found;
}

describe("pure statistics modules", () => {
  it("the walk follows requires, also those inside functions, to a host module", () => {
    const sources = {
      "orbit-notify/src/a.js": "const b = require(\"./b\");\nmodule.exports = () => require(\"./c\");",
      "orbit-notify/src/b.js": "module.exports = 1;",
      "orbit-notify/src/c.js": "const { Notice } = require(\"obsidian\");",
    };
    const modelOf = rel => javaScriptOf(rel, sources[rel] ?? "");
    const resolve = (rel, specifier) => (specifier.startsWith(".") ? `orbit-notify/src/${specifier.slice(2)}.js` : null);
    assert.deepEqual(hostRequires("orbit-notify/src/a.js", { modelOf, resolve }), ["orbit-notify/src/a.js -> orbit-notify/src/c.js -> obsidian"]);
    assert.deepEqual(hostRequires("orbit-notify/src/b.js", { modelOf, resolve }), []);
  });

  for (const entry of PURE_STATISTICS_MODULES) {
    it(`${entry} reaches neither Obsidian nor Electron through any require, so the statistics load and run in Node`, () => {
      assert.deepEqual(hostRequires(entry), []);
    });
  }
});
