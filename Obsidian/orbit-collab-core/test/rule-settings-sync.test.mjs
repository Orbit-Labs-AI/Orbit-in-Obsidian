import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { checkSites, classIndex, isMemberName, isPunct, javaScriptOf, sourceFiles } from "./helpers/source-walk.mjs";

const SETTINGS_HOOK_RULE = "A plugin whose data.json Orbit Sync rewrites implements onExternalSettingsChange(), so a team setting applies without a reload (development.md, Compatibility).";
const PLUGIN_BASES = new Set(["Plugin"]);
const DATA_CALLS = new Set(["loadData", "saveData"]);

function usesDataJson(model, cls) {
  for (let index = cls.bodyStart; index < cls.bodyEnd; index += 1) {
    const token = model.tokens[index];
    if (token.type === "name" && DATA_CALLS.has(token.value) && isMemberName(model, index) && isPunct(model.tokens[index + 1], "(")) return true;
  }
  return false;
}

function lineage(index, entry) {
  const chain = [entry];
  const seen = new Set([entry.cls.name]);
  let current = entry;
  while (current && current.cls.superName && !PLUGIN_BASES.has(current.cls.superName) && !seen.has(current.cls.superName)) {
    seen.add(current.cls.superName);
    current = index.byName.get(current.cls.superName)?.[0];
    if (current) chain.push(current);
  }
  return chain;
}

function settingsHookSites(models) {
  const index = classIndex(models);
  const sites = [];
  for (const model of models) {
    for (const cls of model.classes.filter(candidate => candidate.name && index.inherits(candidate, PLUGIN_BASES))) {
      const chain = lineage(index, { cls, model });
      if (!chain.some(member => usesDataJson(member.model, member.cls))) continue;
      if (chain.some(member => member.cls.methods.has("onExternalSettingsChange"))) continue;
      sites.push({ file: model.rel, line: model.lineOf(cls.keywordIndex), key: `${cls.name} has no onExternalSettingsChange` });
    }
  }
  return sites;
}

describe("team settings apply live", () => {
  it("the check finds a planted plugin that reads data.json without the hook and passes inherited hooks", () => {
    const model = javaScriptOf("orbit-board/src/planted.js", [
      "class Reader extends Plugin { async onload() { this.settings = await this.loadData(); } }",
      "class Listener extends Plugin { async onload() { await this.loadData(); } async onExternalSettingsChange() {} }",
      "class Child extends Listener { async onload() { await this.saveData({}); } }",
      "class Quiet extends Plugin { onload() {} }",
    ].join("\n"));
    assert.deepEqual(settingsHookSites([model]).map(site => site.key), ["Reader has no onExternalSettingsChange"]);
  });

  it(SETTINGS_HOOK_RULE, t => {
    const result = checkSites(t, { check: "settings-sync-hook", rule: SETTINGS_HOOK_RULE, sites: settingsHookSites(sourceFiles().map(rel => javaScriptOf(rel))) });
    assert.ok(result.ok, result.message);
  });
});
