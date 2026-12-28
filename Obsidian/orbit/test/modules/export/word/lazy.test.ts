import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

test("Word exporter loads docx and docx/math lazily only on exportWord()", () => {
  const wordDir = resolve(import.meta.dirname, "../../../../src/modules/export/word");
  const files = globSync("**/*.ts", { cwd: wordDir });
  assert.ok(files.length > 0);
  for (const file of files) {
    const src = readFileSync(resolve(wordDir, file), "utf8");
    const staticDocx = /^\s*import\s+(?!type\b)[^;]*["']docx(?:\/[^"']*)?["']/m;
    assert.equal(staticDocx.test(src), false, file + " must not statically import docx or docx/math");
  }
});
