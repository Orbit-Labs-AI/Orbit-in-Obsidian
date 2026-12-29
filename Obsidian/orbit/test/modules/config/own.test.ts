import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSettings, type CheckOptions } from "../../../scripts/check-settings.ts";
import { replaceBuiltinPdf } from "../../../src/contracts/export.ts";

test("a module's own setting must have a place, a sentence for each value and words for the search", { tags: ["config.unified-settings", "config.search"] }, () => {
  const bad = { ...replaceBuiltinPdf, at: "writing/nowhere" as const, words: [], says: { on: replaceBuiltinPdf.says!.on } };
  const { errors } = checkSettings({ checkSources: false, overrides: { declared: [bad] } } as CheckOptions);
  for (const problem of ["writing/nowhere", "words must", 'no sentence for "off"']) {
    assert.ok(errors.some(line => line.includes(replaceBuiltinPdf.id) && line.includes(problem)), problem);
  }
});
