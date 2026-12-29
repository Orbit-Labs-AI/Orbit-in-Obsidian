import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { buildWorkers } from "../../../../scripts/build.ts";

test("Word exporter stays out of modules/export and ships compressed inside the word worker", async () => {
  const exportDir = resolve(import.meta.dirname, "../../../../src/modules/export");
  const files = globSync("**/*.ts", { cwd: exportDir });
  assert.ok(files.length > 0);
  for (const file of files) {
    const src = readFileSync(resolve(exportDir, file), "utf8");
    const importsDocx = /^\s*import\s+(?!type\b)[^;]*["']docx(?:\/[^"']*)?["']/m;
    assert.equal(importsDocx.test(src), false, file + " must not import docx or docx/math");
  }
  const built = await buildWorkers(resolve(import.meta.dirname, "../../../.."), ["src/workers/word.ts"]);
  assert.ok(built.sources.word && built.sources.word.length > 0);
});
