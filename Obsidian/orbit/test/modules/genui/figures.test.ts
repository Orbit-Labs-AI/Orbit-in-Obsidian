import assert from "node:assert/strict";
import { test } from "node:test";
import type { CellTable, Here, Kind } from "../../../src/contracts/component.ts";
import { chartKind, contentsKind, numbersKind } from "../../../src/contracts/genui.ts";
import { chartCode } from "../../../src/modules/genui/chart.ts";
import { numbersCode } from "../../../src/modules/genui/numbers.ts";
import { contentsCode } from "../../../src/modules/genui/contents.ts";
import { read } from "../../../src/shared/block/read.ts";
import { place } from "../../../src/shared/block/place.ts";

const kinds: Kind[] = [{ ...contentsKind.data, ...contentsCode }, { ...chartKind.data, ...chartCode }, { ...numbersKind.data, ...numbersCode }];
const here: Here = { note: "Birds.md", archived: false, workspace: "alone", me: "ada", myAgents: [], today: "2026-12-29", language: "en", nameOf: id => id };
function parsed(source: string, table: CellTable | null = null) {
  const act = () => null;
  return place(read(source, { kinds, workspace: here.workspace, act, acts: () => [] }), here, {
    act, names: () => null, table: () => table && { table, target: null },
  });
}

test("genui.contents follows the shallowest level and keeps repeated headings distinct by line", () => {
  const block = parsed("contents: Birds\ndepth: 2");
  assert.deepEqual(block.findings, []);
  assert.deepEqual(block.kind?.wants(block.values, here), { headings: true });
  const headings = [2, 3, 4, 2].map((level, line) => ({ level, line, text: "Birds" }));
  const part = block.kind?.shows(block.values, { headings, table: null, answer: null }, here, block.title).parts[0];
  assert.ok(part?.part === "outline");
  assert.deepEqual(part.items.map(item => [item.level, item.line]), [[0, 0], [1, 1], [0, 3]]);
  assert.equal(new Set(part.items.map(item => item.id)).size, 3);
});

function shown(source: string, table: CellTable) {
  const block = parsed(source, table);
  assert.deepEqual(block.findings, []);
  assert.ok(block.kind);
  return block.kind.shows(block.values, { table: block.table, answer: null }, here, block.title);
}

test("genui.numbers and genui.chart use the changed cell, including zero, and leave missing values blank", () => {
  for (const value of [2, 0, 7]) {
    const table = { columns: ["Bird", "Count"], rows: [["Knot", "3"], ["Dunlin", String(value)], ["Plover", ""]] };
    const numbers = shown("numbers: Birds\nshow: sum of Count\ngoal: at least 5", table).parts[0];
    assert.ok(numbers?.part === "numbers");
    assert.equal(numbers.items[0]?.value, String(value + 3));
    assert.equal(numbers.items[0]?.goal?.met, value >= 2);
    const chart = shown("chart: Birds", table).parts[0];
    assert.ok(chart?.part === "chart");
    assert.deepEqual(chart.series[0]?.values, [3, value, null]);
  }
});

test("genui.chart keeps 120 places from 10,000 and reports how many rows it drew", () => {
  const rows = Array.from({ length: 10_000 }, (_, i) => [String(i), String(i + 1)]);
  const result = shown("chart: Birds", { columns: ["No", "Count"], rows });
  const part = result.parts[0];
  assert.ok(part?.part === "chart");
  assert.equal(part.across.length, 120);
  assert.equal(part.series[0]?.values.at(-1), 120);
  assert.match(String(result.notes?.[0]), /first 120 of 10000/);
});

test("genui.numbers and genui.chart refuse metrics without a name source", () => {
  for (const kind of ["chart", "numbers"]) {
    const block = parsed(kind + ": Done\nshow: task.done");
    assert.ok(block.findings.some(item => item.says.zh.includes("这里还没有统计")));
  }
});
