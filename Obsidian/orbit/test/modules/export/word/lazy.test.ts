import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { buildWorkers } from "../../../../scripts/build.ts";
import { renderStillToWordBytes } from "../../../../src/workers/word/render.ts";
import { validateDocxPackage } from "./ooxml-validator.ts";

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
  const outputs = Object.values(built.metafile!.outputs);
  assert.equal(outputs.some(({ inputs }) => inputs["src/workers/word/front-matter.ts"]?.bytesInOutput),
    false, "The note worker must not bundle the report cover and table of contents");
});

test("the note worker keeps title metadata and headings without a report cover or automatic contents", async () => {
  const doc = {
    meta: { title: "Atlas", subtitle: "Overview", author: "Ali", date: "January", summary: "Summary" },
    blocks: Array.from({ length: 5 }, (_, i) => ({ is: "heading" as const, level: 1 as const, content: "Section " + i })),
  };
  const result = await renderStillToWordBytes(doc);
  const report = validateDocxPackage(result.bytes);
  assert.ok(report.ok, report.errors.join("\n"));
  const xml = new TextDecoder().decode(report.parts.get("word/document.xml")!);
  for (const label of ["Atlas", "Overview", "Ali  ·  January", "Summary", "Section 4"]) assert.ok(xml.includes(label), label);
  assert.doesNotMatch(xml, /TOCHeading|<w:pageBreakBefore\/>/);
});
