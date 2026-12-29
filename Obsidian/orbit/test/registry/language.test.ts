import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSettingWords, checkSourceWords, mixed } from "../../scripts/registry/language.ts";
import { fixture } from "../build/fixture.ts";

test("a language leak names the text and side, including templates, paired labels and nested choices", { tags: ["ui.language"] }, t => {
  const root = fixture(t, {
    "src/ui/test.ts": 'const a = { en: "Save 文件", zh: "保存 file" }; const b = ["从 Orbit open", "Open"]; const c = { zh: `请 retry ${name}`, en: "Try again" }',
    "src/shared/aliases.ts": 'const mean = { zh: ["平均", "均值"], en: "average of" }',
    "src/contracts/examples.ts": 'const examples = [{ zh: "chart: 统计\\nfrom: table above\\nas: lines", en: "chart: Totals\\nfrom: table above\\nas: lines" }]',
    "src/contracts/bad.ts": 'const button = { zh: "请 click", en: "Please click" }; const label = { zh: "untranslated", en: "untranslated" }',
  });
  const errors = checkSourceWords(root);
  assert.equal(errors.length, 6, errors.join("\n"));
  for (const want of ["文件", "file", "open", "retry", "click", "untranslated"]) assert.ok(errors.some(message => message.includes(want)), want);
  const choices: string[] = [];
  checkSettingWords({ options: [{ zh: "保存 Save", en: "Save" }] }, "test", error => choices.push(error));
  assert.deepEqual(choices, ["test.options.0.zh: Save in 保存 Save"]);
  const calm = fixture(t, {
    "src/contracts/block.ts": 'const example = { zh: "chart: 每月只数\\nby: 月份\\nas: lines", en: "chart: Birds each month\\nby: Month\\nas: lines" };',
    "src/shared/verbs.ts": 'const verbs = { average: { en: "average of", zh: ["平均", "均值"] } }; const language = say({ zh: "zh", en: "en" });',
  });
  assert.deepEqual(checkSourceWords(calm), [], "the syntax of a block, a list of synonyms and the names of the languages are no copy");
  const loud = fixture(t, { "src/contracts/block.ts": 'const example = { zh: "chart: 每月只数\\nby: Month", en: "chart: Birds\\nby: Time" };' });
  assert.match(checkSourceWords(loud).join(), /Month/, "a word that only the Chinese source has is still a leak");
  assert.deepEqual(mixed("用 Obsidian Sync 保存 Orbit 的 PDF。", "zh"), []);
  assert.deepEqual(mixed("旧的 Orbit Sync 插件、Orbit/README.md、Orbit/Tasks.md、user.name 和 user.email，运行 git fetch --unshallow。", "zh"), []);
  assert.deepEqual(mixed("Windows 保留了这个名称，请 retry", "zh"), ["retry"]);
  assert.deepEqual(mixed("先 fetch，后 Sync", "zh"), ["fetch", "Sync"]);
  assert.deepEqual(mixed("Orbit is not Orbiting.", "zh"), ["is", "not", "Orbiting"]);
});
