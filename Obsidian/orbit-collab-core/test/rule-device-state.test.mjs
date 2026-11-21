import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { checkSites, classIndex, isMemberName, isName, isPunct, javaScriptOf, rootOf, sourceFiles } from "./helpers/source-walk.mjs";

const DEVICE_STATE_RULE = "A view's layout, grouping, sort, fields, density, filters and folded groups never go into saveData: outside the plugin class and its settings tab nothing calls a method that writes data.json; a view keeps its choices with saveLocalStorage (development.md, Compatibility).";
const PLUGIN_BASES = new Set(["Plugin"]);
const SETTINGS_TAB_BASES = new Set(["PluginSettingTab"]);
const LIFECYCLE_METHODS = new Set(["constructor", "onload", "onunload", "onExternalSettingsChange"]);
const MAINTAINER_TEAM_DEFAULT_WRITERS = Object.freeze({ "orbit-board/src/plugin.js": Object.freeze(["saveTeamPrefs"]) });

function callsWithin(model, fn, predicate) {
  for (let index = fn.bodyStart; index <= fn.bodyEnd; index += 1) if (predicate(model.tokens[index], index)) return true;
  return false;
}

function dataWriters(model, cls) {
  const isCall = (token, index) => token.type === "name" && isPunct(model.tokens[index + 1], "(");
  const direct = new Set();
  for (const [name, fns] of cls.methods) {
    if (fns.some(fn => callsWithin(model, fn, (token, index) => isCall(token, index) && token.value === "saveData"))) direct.add(name);
  }
  const delegating = new Set();
  for (const [name, fns] of cls.methods) {
    if (direct.has(name)) continue;
    const delegates = (token, index) => isCall(token, index) && direct.has(token.value) && isMemberName(model, index) && isName(model.tokens[index - 2], "this");
    if (fns.some(fn => callsWithin(model, fn, delegates))) delegating.add(name);
  }
  const exempt = new Set(MAINTAINER_TEAM_DEFAULT_WRITERS[model.rel] ?? []);
  return new Set(["saveData", ...direct, ...delegating].filter(name => !LIFECYCLE_METHODS.has(name) && !exempt.has(name)));
}

function scopeOf(pluginRel, subclassRoots) {
  const folder = pluginRel.startsWith("orbit-core/") ? `${pluginRel.split("/").slice(0, 2).join("/")}/` : `${rootOf(pluginRel)}/`;
  return rel => rel.startsWith(folder) || subclassRoots.has(rootOf(rel));
}

function viewWriteSites(model, writers, exemptRanges) {
  const sites = [];
  model.tokens.forEach((token, index) => {
    if (token.type !== "name" || !writers.has(token.value) || !isMemberName(model, index) || !isPunct(model.tokens[index + 1], "(")) return;
    if (!isName(model.tokens[index - 2], "plugin")) return;
    if (exemptRanges.some(([start, end]) => index > start && index < end)) return;
    sites.push({ file: model.rel, line: model.lineOf(index), key: `plugin.${token.value}(` });
  });
  return sites;
}

function deviceStateSites(files) {
  const index = classIndex(files);
  const sites = [];
  for (const pluginRel of files) {
    for (const cls of javaScriptOf(pluginRel).classes.filter(candidate => index.inherits(candidate, PLUGIN_BASES))) {
      const writers = dataWriters(javaScriptOf(pluginRel), cls);
      const subclassRoots = new Set(files.filter(rel => javaScriptOf(rel).classes.some(other => other.superName === cls.name && other !== cls)).map(rootOf));
      const inScope = scopeOf(pluginRel, subclassRoots);
      for (const rel of files.filter(inScope)) {
        const model = javaScriptOf(rel);
        const exemptRanges = model.classes
          .filter(other => (rel === pluginRel && other === cls) || index.inherits(other, SETTINGS_TAB_BASES) || index.inherits(other, PLUGIN_BASES))
          .map(other => [other.bodyStart, other.bodyEnd]);
        sites.push(...viewWriteSites(model, writers, exemptRanges));
      }
    }
  }
  return sites;
}

describe("view choices stay on the device", () => {
  it("the check finds a planted view that saves its sort through the plugin", () => {
    const plugin = javaScriptOf("orbit-board/src/plugin.js", [
      "class OrbitBoardPlugin extends Plugin {",
      "  async saveSettings() { await this.saveData(this.settings); }",
      "  async rememberSort(sort) { this.settings.sort = sort; await this.saveSettings(); }",
      "  async saveTeamPrefs(values) { await this.saveData({ ...this.data, ...values }); }",
      "}",
      "class BoardSettings extends PluginSettingTab { display() { this.plugin.saveSettings(); } }",
    ].join("\n"));
    const writers = dataWriters(plugin, plugin.classes[0]);
    assert.deepEqual([...writers].sort(), ["rememberSort", "saveData", "saveSettings"]);
    const view = javaScriptOf("orbit-board/src/view.js", [
      "function sortChanged(view, sort) { view.plugin.rememberSort(sort); view.app.saveLocalStorage(\"orbit-board-view\", sort); }",
      "function teamDefault(view) { return view.plugin.saveTeamPrefs({ sort: \"due\" }); }",
    ].join("\n"));
    assert.deepEqual(viewWriteSites(view, writers, []).map(site => site.key), ["plugin.rememberSort("]);
    const tab = plugin.classes[1];
    assert.deepEqual(viewWriteSites(plugin, writers, [[tab.bodyStart, tab.bodyEnd], [plugin.classes[0].bodyStart, plugin.classes[0].bodyEnd]]), []);
  });

  it(DEVICE_STATE_RULE, t => {
    const result = checkSites(t, { check: "view-writes-data-json", rule: DEVICE_STATE_RULE, sites: deviceStateSites(sourceFiles()) });
    assert.ok(result.ok, result.message);
  });

  it("the maintainer's team default is the one writer that a view may call", () => {
    for (const [rel, names] of Object.entries(MAINTAINER_TEAM_DEFAULT_WRITERS)) {
      const model = javaScriptOf(rel);
      for (const name of names) assert.ok(model.classes.some(cls => cls.methods.has(name)), `${rel} defines ${name}`);
    }
  });
});
