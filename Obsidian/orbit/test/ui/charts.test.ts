import assert from "node:assert/strict";
import { test } from "node:test";
import { formatValue, limitSeries, niceScale, stackLabels, xTickIndices } from "../../src/ui/charts.ts";

test("niceScale starts at zero by default and handles zero, single, huge, and negative values", () => {
  const zero = niceScale(0, 0);
  assert.deepEqual(zero.ticks, [0, 1]);

  const pos = niceScale(4, 16);
  assert.equal(pos.min, 0);
  assert.ok(pos.max >= 16);
  assert.equal(pos.ticks[0], 0);

  const single = niceScale(14, 14);
  assert.equal(single.min, 0);
  assert.ok(single.max > 14);

  const huge = niceScale(18_400, 1_240_000);
  assert.equal(huge.min, 0);
  assert.ok(huge.max >= 1_240_000);
  assert.ok(huge.ticks.length >= 2 && huge.ticks.length <= 8);

  const neg = niceScale(-12, 8, { fromZero: false });
  assert.ok(neg.min <= -12 && neg.max >= 8);
});

test("formatValue formats exact and compact numbers in Chinese and English with real minus sign", () => {
  assert.equal(formatValue(1_240_000, "en"), "1,240,000");
  assert.equal(formatValue(1_240_000, "zh"), "1,240,000");
  assert.match(formatValue(1_240_000, "en", { compact: true }), /1\.2M/);
  assert.match(formatValue(1_240_000, "zh", { compact: true }), /124 万/);
  assert.equal(formatValue(-42, "en"), "−42");
  assert.equal(formatValue(null, "en"), "—");
  assert.equal(formatValue(Number.NaN, "zh"), "—");
});

test("stackLabels separates overlapping end labels inside bounds", () => {
  const placed = stackLabels([{ id: "a", y: 50 }, { id: "b", y: 52 }, { id: "c", y: 54 }], 10, 120, 16);
  assert.equal(placed.length, 3);
  assert.ok(placed[1]!.y - placed[0]!.y >= 16);
  assert.ok(placed[2]!.y - placed[1]!.y >= 16);
  assert.ok(placed[0]!.y >= 10 && placed[2]!.y <= 120);

  const clamped = stackLabels([{ id: "a", y: 118 }, { id: "b", y: 119 }], 10, 120, 16);
  assert.ok(clamped[1]!.y <= 120);
  assert.ok(clamped[1]!.y - clamped[0]!.y >= 16);
});

test("limitSeries caps at four series, groups tail into Other, and assigns distinct strokes", () => {
  const one = limitSeries([{ id: "a", name: ["甲", "A"], values: [1, 2] }]);
  assert.equal(one[0]!.dash, "");

  const five = limitSeries([
    { id: "a", name: ["甲", "A"], values: [1, 2] },
    { id: "b", name: ["乙", "B"], values: [3, 4] },
    { id: "c", name: ["丙", "C"], values: [5, 6] },
    { id: "d", name: ["丁", "D"], values: [7, 8] },
    { id: "e", name: ["戊", "E"], values: [9, 10] },
  ]);
  assert.equal(five.length, 4);
  assert.deepEqual(five[3]!.name, ["其他", "Other"]);
  assert.deepEqual(five[3]!.values, [16, 18]);
  assert.equal(new Set(five.map(s => s.dash)).size, 4);
  assert.equal(new Set(five.map(s => s.shape)).size, 4);
});

test("xTickIndices keeps first and last and leaves room between adjacent ticks", () => {
  assert.deepEqual(xTickIndices(0, 400), []);
  assert.deepEqual(xTickIndices(1, 400), [0]);
  const seven = xTickIndices(7, 420, 112);
  assert.equal(seven[0], 0);
  assert.equal(seven.at(-1), 6);
  assert.ok(seven.length <= 4, JSON.stringify(seven));
  const thinned = xTickIndices(30, 480, 96);
  assert.equal(thinned[0], 0);
  assert.equal(thinned.at(-1), 29);
  assert.ok(thinned.length <= 6);
});
