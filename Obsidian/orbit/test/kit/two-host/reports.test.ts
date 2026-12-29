import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { readReports, reportFileName, writeReport } from "./reports.ts";

test("reports: writeReport writes each side's report as a file in ORBIT_GATE_OUT and readReports loads both sides", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-kit-reports-"));
  try {
    const here = join(dir, "here");
    const mini = join(dir, "mini");
    const hereReport = { journey: "paragraphs", side: "here", looks: { after: { noteSha256: "sha-a" } } };
    const miniReport = { journey: "paragraphs", side: "mini", looks: { after: { noteSha256: "sha-a" } } };
    assert.equal(await writeReport(here, hereReport as never), reportFileName("paragraphs", "here"));
    assert.equal(await writeReport(mini, miniReport as never), reportFileName("paragraphs", "mini"));
    assert.deepEqual(JSON.parse(await readFile(join(here, "report-paragraphs-here.json"), "utf8")), hereReport);
    const reports = await readReports({ here, mini }, ["paragraphs"]);
    assert.deepEqual(reports, [hereReport, miniReport]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("reports: readReports keeps the finished reports when one side directory or one report file is missing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-kit-reports-"));
  try {
    const here = join(dir, "here");
    const journey1 = { journey: "paragraphs", side: "here", marker: 1 };
    const journey2 = { journey: "same-sentence", side: "here", marker: 2 };
    await writeReport(here, journey1 as never);
    await writeReport(here, journey2 as never);
    const withoutSide = await readReports({ here }, ["paragraphs", "same-sentence"]);
    assert.deepEqual(withoutSide, [journey1, journey2]);
    const withOther = await readReports({ here, mini: join(dir, "mini-absent") }, ["paragraphs", "same-sentence"]);
    assert.deepEqual(withOther, [journey1, journey2]);
    await writeFile(join(here, reportFileName("same-sentence", "here")), "{broken");
    const withCorrupt = await readReports({ here, mini: join(dir, "mini-absent") }, ["paragraphs", "same-sentence"]);
    assert.deepEqual(withCorrupt, [journey1]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("reports: peer and run exchange oracle reports as files in ORBIT_GATE_OUT, not over the shared stderr", async () => {
  const here = resolve(import.meta.dirname);
  for (const file of ["peer.ts", "run.ts"]) {
    const source = await readFile(join(here, file), "utf8");
    assert.equal(source.includes("ORBIT_REPORT"), false, file + " still sends or parses ORBIT_REPORT on stderr");
  }
  const peer = await readFile(join(here, "peer.ts"), "utf8");
  const run = await readFile(join(here, "run.ts"), "utf8");
  assert.match(peer, /writeReport\(/);
  assert.match(run, /readReports\(/);
});
