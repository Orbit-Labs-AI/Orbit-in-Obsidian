import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSourceWords } from "../../scripts/registry/language.ts";
import { taggedFeatures } from "../kit/features.ts";
import { fixture } from "../build/fixture.ts";

test("a source file that can hold no pair of texts is not parsed, and a pair whose key is spelled with an escape is still read", t => {
  const root = fixture(t, {
    "src/plain/none.ts": 'export const label = { title: "Save", hint: "file" };',
    "src/plain/escaped.ts": 'export const a = { "z\u0068": "保存 file", en: "Save" };',
    "src/plain/han.ts": 'export const b = ["从 Orbit open", "Open"];',
  });
  assert.deepEqual(checkSourceWords(root), [
    "src/plain/escaped.ts:1.zh: file in 保存 file",
    "src/plain/han.ts:1.zh: open in 从 Orbit open",
  ]);
});

test("tags are read from the options of the first two arguments only, whatever a later argument or an unclosed call holds", () => {
  const source = [
    'test("a", { tags: ["demo.one"] }, () => { const x = { tags: ["demo.body"] }; }, { tags: ["demo.third"] });',
    'test({ tags: ["demo.first"] }, { tags: ["demo.second"] }, () => {});',
    'test("unclosed", { tags: ["demo.open"] }',
  ].join("\n");
  assert.deepEqual(taggedFeatures(source), ["demo.first", "demo.one", "demo.open", "demo.second"]);
});
