import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openChrome } from "../../ui/kit/chrome.ts";
import { serve } from "../../ui/kit/serve.ts";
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

test("genui.contents follows the shallowest level and keeps repeated headings distinct by line", { tags: ["genui.contents"] }, () => {
  const block = parsed("contents: Birds\ndepth: 2");
  assert.deepEqual(block.findings, []);
  assert.deepEqual(block.kind?.wants(block.values, here), { headings: true });
  const headings = [2, 3, 4, 2].map((level, line) => ({ level, line, text: "Birds" }));
  const part = block.kind?.shows(block.values, { headings, table: null, answer: null }, here, block.title).parts[0];
  assert.ok(part?.part === "outline");
  assert.deepEqual(part.items.map(item => [item.level, item.line]), [[0, 0], [1, 1], [0, 3]]);
  assert.equal(new Set(part.items.map(item => item.id)).size, 3);
});

function shown(source: string, table: CellTable, language = here.language) {
  const block = parsed(source, table);
  assert.deepEqual(block.findings, []);
  assert.ok(block.kind);
  return block.kind.shows(block.values, { table: block.table, answer: null }, { ...here, language }, block.title);
}

test("genui.numbers and genui.chart use the changed cell, including zero, and leave missing values blank", { tags: ["genui.numbers","genui.chart"] }, () => {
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

test("genui.chart keeps 120 places from 10,000 and reports how many rows it drew", { tags: ["genui.chart"] }, () => {
  const rows = Array.from({ length: 10_000 }, (_, i) => [String(i), String(i + 1)]);
  const result = shown("chart: Birds", { columns: ["No", "Count"], rows });
  const part = result.parts[0];
  assert.ok(part?.part === "chart");
  assert.equal(part.across.length, 120);
  assert.equal(part.series[0]?.values.at(-1), 120);
  assert.match(String(result.notes?.[0]), /first 120 of 10000/);
});

test("genui.numbers and genui.chart refuse metrics without a name source", { tags: ["genui.numbers","genui.chart"] }, () => {
  for (const kind of ["chart", "numbers"]) {
    const block = parsed(kind + ": Done\nshow: task.done");
    assert.ok(block.findings.some(item => item.says.zh.includes("这里还没有统计")));
  }
});

test("a Chinese label keeps a space beside a name in Latin letters and none beside a Chinese one", { tags: ["genui.numbers"] }, () => {
  const table = { columns: ["月份", "B2 岩礁", "Reef B2"], rows: [["三月", "12", "4"], ["四月", "37", "6"]] };
  const said = JSON.stringify(shown("numbers: 潮位\nshow: latest B2 岩礁, sum of B2 岩礁, sum of Reef B2, latest 月份", table, "zh"));
  for (const label of ["最近 B2 岩礁", "B2 岩礁合计", "Reef B2 合计", "最近月份"]) assert.ok(said.includes(`"${label}"`), `${label}: ${said}`);
});

test("a tap reads the middle value and a heading jumps to its line", { tags: ["genui.chart", "genui.numbers", "genui.contents"] }, async t => {
  const files = await serve();
  t.after(() => files.close());
  const chrome = await openChrome();
  t.after(() => chrome.close());
  const screen = await chrome.page(`${files.url}/test/ui/gallery/index.html?bare`);
  await screen.size(390, 844, true);
  for (let i = 0; i < 100 && !(await screen.run(() => "orbit" in window)); ++i) await screen.rest();
  const table = { columns: ["月份", "只数"], rows: [["三月", "12"], ["四月", "37"], ["五月", "18"]] };
  const blocks = [
    shown("numbers: 鸟类观测\nshow: sum of 只数, highest 只数", table, "zh"),
    shown("chart: 每月只数\nas: lines", table, "zh"),
    contentsCode.shows({}, { answer: null, table: null, headings: [{ level: 2, text: "观测地点", line: 17 }, { level: 3, text: "东滩", line: 24 }] }, { ...here, language: "zh" }, "目录"),
  ];
  await screen.run(async data => {
    const orbit = (window as any).orbit;
    orbit.clear();
    const load = (p: string): Promise<any> => import(p);
    const { drawBlock } = await load("/src/modules/component/draw/index.ts");
    const frame = { here: { language: "zh" }, jump(line: number) { document.body.dataset["line"] = String(line); } };
    orbit.stand("figures", () => data.map((shown, i) => drawBlock({ shown, frame, findings: [], placeKey: String(i) })));
  }, blocks);
  await screen.rest();
  const point = await screen.at("#figures .orbit-trend-chart-plot");
  await screen.touch("touchStart", point);
  await screen.touch("touchEnd");
  await screen.rest();
  if (process.env["ORBIT_GATE_OUT"]) await writeFile(join(process.env["ORBIT_GATE_OUT"], "figures.png"), await screen.picture());
  assert.match(await screen.run(() => document.querySelector("#figures .orbit-trend-chart-readout")?.textContent ?? ""), /37/);
  assert.match(await screen.run(() => document.querySelector("#figures .orbit-metric")?.textContent ?? ""), /67/);
  await screen.click(await screen.at("#figures .orbit-list-words", 1));
  await screen.rest();
  assert.equal(await screen.run(() => document.body.dataset["line"]), "24");
});
