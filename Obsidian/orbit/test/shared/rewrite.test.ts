import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { riskOf, riskSays } from "../../src/shared/rewrite.ts";

const makeLines = (count: number, bodyLength = 70, sep = "\n"): string =>
  Array.from({ length: count }, (_, i) => `line-${String(i + 1).padStart(4, "0")}-${"x".repeat(bodyLength)}`).join(sep);

test("returns null below 600 characters and checks at exactly 600 characters", { tags: ["tool.rewrite-warning"] }, () => {
  const shortNote = "a".repeat(599);
  assert.equal(riskOf({ note: shortNote, goes: [shortNote], comes: [] }), null);

  const borderNote = "a".repeat(600);
  const hit = riskOf({ note: borderNote, goes: [borderNote], comes: [] });
  assert.deepEqual(hit, { lost: 1, kept: 0 });
});

test("tests the 25% character loss border from both sides", { tags: ["tool.rewrite-warning"] }, () => {
  const note = "a".repeat(600);
  assert.equal(riskOf({ note, goes: ["a".repeat(149)], comes: [] }), null);

  const exact = riskOf({ note, goes: ["a".repeat(150)], comes: [] });
  assert.ok(exact);
  assert.equal(exact.lost, 0.25);
  assert.equal(exact.kept, 1);
  const said = riskSays(exact);
  assert.match(said.zh, /25%/);
  assert.match(said.en, /25%/);
});

test("tests the 60% preserved lines border from both sides", { tags: ["tool.rewrite-warning"] }, () => {
  const lines = Array.from({ length: 10 }, (_, i) => `Section ${i + 1}: ${"k".repeat(60)}`);
  const note = lines.join("\n");

  const keep60 = riskOf({
    note,
    goes: lines.slice(0, 4),
    comes: lines.slice(0, 4).map((_, i) => `Replacement ${i + 1}: ${"r".repeat(60)}`),
  });
  assert.equal(keep60, null);

  const keep50 = riskOf({
    note,
    goes: lines.slice(0, 5),
    comes: lines.slice(0, 5).map((_, i) => `Replacement ${i + 1}: ${"r".repeat(60)}`),
  });
  assert.ok(keep50);
  assert.equal(keep50.lost, 0);
  assert.equal(keep50.kept, 0.5);
  const said = riskSays(keep50);
  assert.match(said.zh, /50%/);
  assert.match(said.en, /50%/);
});

test("a moved paragraph is neither character loss nor line loss", { tags: ["tool.rewrite-warning"] }, () => {
  const lines = Array.from({ length: 10 }, (_, i) => `Paragraph ${i + 1}: ${"m".repeat(70)}`);
  const note = lines.join("\n");
  const moved = lines.slice(0, 6).join("\n");
  assert.equal(riskOf({ note, goes: [moved], comes: [moved] }), null);
});

test("Windows CRLF line ends count identically to LF", { tags: ["tool.rewrite-warning"] }, () => {
  const lines = Array.from({ length: 10 }, (_, i) => `Row ${i + 1}: ${"w".repeat(60)}`);
  const lfNote = lines.join("\n");
  const crlfNote = lines.join("\r\n");

  const goes = [lines.slice(0, 5).join("\r\n")];
  const comes = [lines.slice(0, 5).map((_, i) => `New ${i + 1}: ${"n".repeat(60)}`).join("\n")];

  const lfRisk = riskOf({ note: lfNote, goes: [lines.slice(0, 5).join("\n")], comes });
  const crlfRisk = riskOf({ note: crlfNote, goes, comes });
  assert.deepEqual(crlfRisk, lfRisk);

  const nearBorder = "x".repeat(590) + "\r\n".repeat(9);
  assert.equal(riskOf({ note: nearBorder, goes: [nearBorder], comes: [] }), null);
  const atBorder = "x".repeat(590) + "\r\n".repeat(10);
  assert.ok(riskOf({ note: atBorder, goes: [atBorder], comes: [] }));
});

test("Chinese text without blanks counts characters and lines accurately", { tags: ["tool.rewrite-warning"] }, () => {
  const zhLines = Array.from({ length: 10 }, (_, i) => `第${i + 1}段${"港".repeat(60)}`);
  const note = zhLines.join("\n");
  assert.equal(riskOf({ note, goes: [zhLines[0]!], comes: ["新段落" + "海".repeat(60)] }), null);

  const heavy = riskOf({
    note,
    goes: zhLines.slice(0, 5),
    comes: ["新内容" + "海".repeat(10)],
  });
  assert.ok(heavy);
  assert.ok(heavy.lost >= 0.25);
  assert.equal(heavy.kept, 0.5);
  const said = riskSays(heavy);
  assert.match(said.zh, /原有行/);
  assert.match(said.en, /lines/);
});

test("handles a one-million-character note swiftly without stalling", { tags: ["tool.rewrite-warning"] }, () => {
  const note = makeLines(12_500, 72);
  assert.ok(note.length >= 1_000_000);
  const firstHalf = note.slice(0, note.indexOf("\n", 500_000));
  const started = performance.now();
  const risk = riskOf({ note, goes: [firstHalf], comes: [] });
  const elapsed = performance.now() - started;
  assert.ok(risk);
  assert.ok(risk.lost >= 0.45);
  assert.ok(elapsed < 500, `expected fast evaluation for 1M chars, took ${elapsed.toFixed(1)}ms`);
});
