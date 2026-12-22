import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { COLLAB_PLUGINS, checkSites, javaScriptOf, listFiles, requiresOf, resolveSpecifier, rootOf } from "./helpers/source-walk.mjs";

const CORE_BOUNDARY_RULE = "Core modules never require a plugin folder, and orbit-core outside collab/ and locales/collab/ never requires orbit-collab-core or Orbit in Obsidian Personal: Orbit in Obsidian Personal ships the rest of orbit-core.";
const PLUGIN_BOUNDARY_RULE = "No plugin requires another plugin's files: what two plugins share lives in orbit-core or orbit-collab-core.";
const MODULE_EXTENSIONS = Object.freeze([".js", ".mjs", ".cjs"]);
const SKIPPED = new Set(["node_modules", "test", "e2e", "docs", "coverage", "dist"]);
const PLUGIN_ROOTS = new Set([...COLLAB_PLUGINS, "orbit-personal"]);
const COLLAB_ONLY_CORE = Object.freeze(["orbit-core/collab/", "orbit-core/locales/collab/"]);

const modulesOf = root => listFiles(root, { extensions: MODULE_EXTENSIONS, skipFolders: SKIPPED }).filter(rel => !/^[^/]+\/main\.js$/.test(rel));

function targetsOf(model) {
  return requiresOf(model).map(reference => ({ ...reference, target: resolveSpecifier(model.rel, reference.specifier) })).filter(reference => reference.target);
}

function coreBoundarySites(model) {
  const collabOnly = COLLAB_ONLY_CORE.some(folder => model.rel.startsWith(folder)) || rootOf(model.rel) === "orbit-collab-core";
  return targetsOf(model).filter(reference => {
    const root = rootOf(reference.target);
    if (PLUGIN_ROOTS.has(root)) return true;
    return !collabOnly && root === "orbit-collab-core";
  }).map(reference => ({ file: model.rel, line: reference.line, key: `requires ${reference.specifier}` }));
}

function pluginBoundarySites(model) {
  const own = rootOf(model.rel);
  return targetsOf(model).filter(reference => PLUGIN_ROOTS.has(rootOf(reference.target)) && rootOf(reference.target) !== own)
    .map(reference => ({ file: model.rel, line: reference.line, key: `requires ${reference.specifier}` }));
}

describe("module boundaries between the core and the plugins", () => {
  it("the checks find planted requires across the boundaries and pass the allowed ones", () => {
    const core = javaScriptOf("orbit-core/ui/planted.js", [
      "const workspace = require(\"../../orbit-collab-core/workspace\");",
      "const ui = require(\"../../orbit-board/src/ui\");",
      "const kit = require(\"./ui-kit\");",
    ].join("\n"));
    assert.deepEqual(coreBoundarySites(core).map(site => site.key), ["requires ../../orbit-collab-core/workspace", "requires ../../orbit-board/src/ui"]);
    const collab = javaScriptOf("orbit-core/collab/planted.js", "const workspace = require(\"../../orbit-collab-core/workspace\");");
    assert.deepEqual(coreBoundarySites(collab), []);
    const plugin = javaScriptOf("orbit-board/src/planted.js", [
      "const view = require(\"../../orbit-notify/src/view\");",
      "const rows = require(\"./rows\");",
      "const kit = require(\"../../orbit-core/ui/ui-kit\");",
    ].join("\n"));
    assert.deepEqual(pluginBoundarySites(plugin).map(site => site.key), ["requires ../../orbit-notify/src/view"]);
  });

  it(CORE_BOUNDARY_RULE, t => {
    const sites = ["orbit-core", "orbit-collab-core"].flatMap(modulesOf).flatMap(rel => coreBoundarySites(javaScriptOf(rel)));
    const result = checkSites(t, { check: "core-requires-suite", rule: CORE_BOUNDARY_RULE, sites });
    assert.ok(result.ok, result.message);
  });

  it("only Identity bundles task edits and comment projection; readers and Sync share the note format", () => {
    const modules = new Set(COLLAB_PLUGINS.filter(plugin => plugin !== "orbit-identity").map(plugin => `${plugin}/src/plugin.js`));
    for (const rel of modules) {
      for (const { target } of targetsOf(javaScriptOf(rel))) {
        assert.notEqual(target, "orbit-core/collab/personal-tasks.js", `${rel} must use task-note-format.js`);
        if (target.endsWith(".js")) modules.add(target);
      }
    }
  });

  it(PLUGIN_BOUNDARY_RULE, t => {
    const sites = COLLAB_PLUGINS.flatMap(modulesOf).flatMap(rel => pluginBoundarySites(javaScriptOf(rel)));
    const result = checkSites(t, { check: "plugin-requires-plugin", rule: PLUGIN_BOUNDARY_RULE, sites });
    assert.ok(result.ok, result.message);
  });
});
