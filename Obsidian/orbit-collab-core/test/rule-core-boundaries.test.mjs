import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { CORE_LAYERS, coreFolderOf, importGraph, keepsLayerOrder, pathBetween, sourceTree } from "./helpers/import-graph.mjs";
import { COLLAB_PLUGINS, checkSites, javaScriptOf, listFiles, requiresOf, resolveSpecifier, rootOf } from "./helpers/source-walk.mjs";

const CORE_BOUNDARY_RULE = "Core modules never require a plugin folder, and orbit-core never requires orbit-collab-core or Orbit in Obsidian Personal: both editions ship the whole of orbit-core.";
const LAYER_ORDER_RULE = `A module of orbit-core imports from its own folder and from the folders before it: ${CORE_LAYERS.map(folders => folders.join(", ")).join(" -> ")}. Folders of one step never import each other: what two of them need goes into a step before both, or the caller hands it in.`;
const PLUGIN_BOUNDARY_RULE = "No plugin requires another plugin's files: what two plugins share lives in orbit-core or orbit-collab-core.";
const SHARED_DISCUSSION_RULE = "The comment discussion and the links of notices are bundled by both editions, so they never load the Team's records, permissions, store places or review options.";
const SHARED_DISCUSSION = Object.freeze(["orbit-core/comments/discussion.js", "orbit-core/collab/notification-links.js"]);
const TEAM_RECORDS = Object.freeze(["core-constants", "permissions", "store-layout", "review-options"].map(name => `orbit-core/collab/${name}.js`));
const MODULE_EXTENSIONS = Object.freeze([".js", ".mjs", ".cjs"]);
const SKIPPED = new Set(["node_modules", "test", "e2e", "docs", "coverage", "dist"]);
const PLUGIN_ROOTS = new Set([...COLLAB_PLUGINS, "orbit-personal"]);
const TOOL_FOLDER = "build";

const modulesOf = root => listFiles(root, { extensions: MODULE_EXTENSIONS, skipFolders: SKIPPED }).filter(rel => !/^[^/]+\/main\.js$/.test(rel));

function targetsOf(model) {
  return requiresOf(model).map(reference => ({ ...reference, target: resolveSpecifier(model.rel, reference.specifier) })).filter(reference => reference.target);
}

function sitesWhere(model, breaks) {
  return targetsOf(model).filter(reference => breaks(reference.target)).map(reference => ({ file: model.rel, line: reference.line, key: `requires ${reference.specifier}` }));
}

const coreBoundarySites = model => sitesWhere(model, target => PLUGIN_ROOTS.has(rootOf(target)) || (rootOf(model.rel) === "orbit-core" && rootOf(target) === "orbit-collab-core"));
const layerOrderSites = model => sitesWhere(model, target => rootOf(target) === "orbit-core" && !keepsLayerOrder(model.rel, target));
const pluginBoundarySites = model => sitesWhere(model, target => PLUGIN_ROOTS.has(rootOf(target)) && rootOf(target) !== rootOf(model.rel));

describe("module boundaries between the core and the plugins", () => {
  it("the checks find planted requires across the boundaries and pass the allowed ones", () => {
    const core = javaScriptOf("orbit-core/ui/planted.js", [
      "const workspace = require(\"../../orbit-collab-core/workspace\");",
      "const ui = require(\"../../orbit-board/src/ui\");",
      "const kit = require(\"./ui-kit\");",
    ].join("\n"));
    assert.deepEqual(coreBoundarySites(core).map(site => site.key), ["requires ../../orbit-collab-core/workspace", "requires ../../orbit-board/src/ui"]);
    const collab = javaScriptOf("orbit-core/collab/planted.js", "const workspace = () => require(\"../../orbit-collab-core/workspace\");");
    assert.deepEqual(coreBoundarySites(collab).map(site => site.key), ["requires ../../orbit-collab-core/workspace"]);
    const teamCore = javaScriptOf("orbit-collab-core/planted.js", "const store = require(\"../orbit-core/storage/store-layout\");\nconst view = require(\"../orbit-notify/src/view\");");
    assert.deepEqual(coreBoundarySites(teamCore).map(site => site.key), ["requires ../orbit-notify/src/view"]);
    const plugin = javaScriptOf("orbit-board/src/planted.js", [
      "const view = require(\"../../orbit-notify/src/view\");",
      "const rows = require(\"./rows\");",
      "const kit = require(\"../../orbit-core/ui/ui-kit\");",
    ].join("\n"));
    assert.deepEqual(pluginBoundarySites(plugin).map(site => site.key), ["requires ../../orbit-notify/src/view"]);
  });

  it("the check finds planted imports from a later folder, from a folder of the same step and from the build tools, also inside a function, and passes the folders before", () => {
    const middle = javaScriptOf("orbit-core/ui/planted.js", [
      "const levels = require(\"../stats/levels\");",
      "const sanitize = require(\"../markdown/safe-markdown\");",
      "const kit = require(\"./ui-kit\");",
      "const words = () => require(\"../locales/shared/common\");",
      "const sheet = () => require(\"../styles/panel.css\");",
      "const journal = () => require(\"../collab/journal\");",
      "const bundler = require(\"../build/bundler.mjs\");",
      "const obsidian = require(\"obsidian\");",
    ].join("\n"));
    assert.deepEqual(layerOrderSites(middle).map(site => `${site.line} ${site.key}`), ["1 requires ../stats/levels", "6 requires ../collab/journal", "7 requires ../build/bundler.mjs"]);
    const peer = javaScriptOf("orbit-core/comments/planted.js", "const engine = require(\"../projects/engine\");\nconst journal = require(\"../collab/journal\");");
    assert.deepEqual(layerOrderSites(peer).map(site => site.key), ["requires ../projects/engine"]);
    const words = javaScriptOf("orbit-core/locales/shared/planted.js", "const { t } = require(\"../../runtime/i18n\");");
    assert.deepEqual(layerOrderSites(words).map(site => site.key), ["requires ../../runtime/i18n"]);
  });

  it("every folder of orbit-core has one place in the order of the layers", () => {
    const placed = CORE_LAYERS.flat();
    const folders = new Set(modulesOf("orbit-core").map(coreFolderOf));
    folders.delete(TOOL_FOLDER);
    assert.equal(new Set(placed).size, placed.length, "a folder stands in one step only");
    assert.deepEqual([...folders].filter(folder => !placed.includes(folder)), [], "a new folder of orbit-core takes its place in CORE_LAYERS (helpers/import-graph.mjs)");
  });

  it(SHARED_DISCUSSION_RULE, () => {
    const graph = importGraph(sourceTree());
    for (const file of [...SHARED_DISCUSSION, ...TEAM_RECORDS]) assert.ok(graph.has(file), `${file} is a module`);
    assert.deepEqual(SHARED_DISCUSSION.flatMap(from => TEAM_RECORDS.map(to => pathBetween(graph, from, to)?.join(" -> ")).filter(Boolean)), []);
  });

  it(CORE_BOUNDARY_RULE, t => {
    const sites = ["orbit-core", "orbit-collab-core"].flatMap(modulesOf).flatMap(rel => coreBoundarySites(javaScriptOf(rel)));
    const result = checkSites(t, { check: "core-requires-suite", rule: CORE_BOUNDARY_RULE, sites });
    assert.ok(result.ok, result.message);
  });

  it(LAYER_ORDER_RULE, t => {
    const sites = modulesOf("orbit-core").flatMap(rel => layerOrderSites(javaScriptOf(rel)));
    const result = checkSites(t, { check: "core-layer-order", rule: LAYER_ORDER_RULE, sites });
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
