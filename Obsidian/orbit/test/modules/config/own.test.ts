import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { loadSettingDefaults } from "../../../scripts/docs/values.ts";
import { checkSettings, type RegisterSetting } from "../../../scripts/check-settings.ts";
import { declared, pendingSettings, rowOf } from "../../../scripts/settings/all.ts";
import { declarations } from "../../../scripts/settings/code.ts";
import { folderTemplates, templateLimits } from "../../../src/contracts/template.ts";
import { replaceBuiltinPdf } from "../../../src/contracts/export.ts";

test("a module's own setting must have a place, a sentence for each value and words for the search", { tags: ["config.unified-settings", "config.search"] }, () => {
  const bad = { ...replaceBuiltinPdf, at: "writing/nowhere" as const, words: [], says: { ...replaceBuiltinPdf.says!, off: { zh: "", en: "" } } };
  const owners = declared.map(one => one.id === bad.id ? bad : one);
  const { errors } = checkSettings({ checkSources: false, overrides: { declared: owners } });
  for (const problem of ["writing/nowhere", "words must", 'no sentence for "off"']) {
    assert.ok(errors.some(line => line.includes(replaceBuiltinPdf.id) && line.includes(problem)), problem);
  }
});

test("a tested feature needs a declaration or the name of what is missing; the row goes when the module takes it", { tags: ["config.unified-settings"] }, () => {
  const old = rowOf(replaceBuiltinPdf);
  const tested = new Set([old.feature]);
  const check = (data: RegisterSetting) => checkSettings({ checkSources: false, overrides: { tested, register: [{ data, num: 1 }] } }).errors;
  const pending = { ...old, id: "export.another" };
  assert.ok(check(pending).some(line => line.includes(pending.id) && line.includes(old.feature)));
  assert.ok(!check({ ...pending, waits: "Exporting a selection." }).some(line => line.includes("has tests")));
  assert.ok(check(old).some(line => line.includes(old.id) && line.includes("already declared")));
});

test("a guide's default stays up to date when the declaration leaves the register", async () => {
  const defaults = await loadSettingDefaults(resolve(import.meta.dirname, "../../../../.."));
  assert.equal(defaults.get(replaceBuiltinPdf.id), String(replaceBuiltinPdf.normal));
  assert.ok(!pendingSettings().some(row => row.id === replaceBuiltinPdf.id));
});

test("a folder template declaration keeps both path limits and the pair limit", () => {
  const code = declarations("template", [rowOf(folderTemplates)]);
  assert.ok(code.includes(`named(text(${templateLimits.path}), ${templateLimits.folders}, text(${templateLimits.folder}))`));
  assert.match(code, /kind: "folder-templates"/);
});

test("a module can print just its pending settings, with their labels, places, search words and old keys", { tags: ["config.search"] }, () => {
  const rows = pendingSettings().filter(row => row.id.startsWith("sync."));
  assert.ok(rows.length > 0);
  const code = declarations("sync");
  assert.doesNotMatch(code, /"card\.|\bwaits:|\bwhy:/);
  for (const row of rows) {
    assert.ok(code.includes(`id: "${row.id}"`));
    assert.ok(code.includes(`at: "${row.page}/${row.group}"`));
    assert.ok(code.includes(`words: ${JSON.stringify(row.words)}`));
    assert.ok(code.includes(`says: ${JSON.stringify(row.says)}`));
    for (const old of row.replaces) assert.ok(code.includes(`/${old.plugin}/setting/${old.key}`));
  }
});
