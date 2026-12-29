import assert from "node:assert/strict";
import { test } from "node:test";
import { binDateBars, buildCalendar } from "../../src/ui/chart-dates.ts";
import {
  estimateTextWidth,
  formatTicks,
  formatValue,
  heatScale,
  isSafeImageHref,
  isSafeLinkHref,
  isolateSvgText,
  limitSeries,
  niceScale,
  normalizeSvgForeignObjects,
  pickXTicks,
  scopeSvgCss,
  stackLabels,
  stepDigits,
  toCsv,
  truncateText,
  wrapText,
  xTickIndices,
} from "../../src/ui/charts.ts";

test("niceScale starts at zero by default and handles zero, single, huge, tiny, and negative values", () => {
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

  const tiny = niceScale(0.01, 0.04);
  assert.equal(tiny.min, 0);
  assert.ok(tiny.max >= 0.04);
  assert.ok(tiny.step <= 0.02);

  const neg = niceScale(-12, 8, { fromZero: false });
  assert.ok(neg.min <= -12 && neg.max >= 8);

  const negFromZero = niceScale(-7, 12, { fromZero: true });
  assert.ok(negFromZero.min <= -7 && negFromZero.max >= 12);
  assert.ok(negFromZero.ticks.includes(0));
});

test("formatValue and formatTicks preserve fraction digits, step digits, percent, hours, and real minus sign", () => {
  assert.equal(formatValue(1_240_000, "en"), "1,240,000");
  assert.equal(formatValue(1_240_000, "zh"), "1,240,000");
  assert.match(formatValue(1_240_000, "en", { compact: true }), /1\.2M/);
  assert.match(formatValue(1_240_000, "zh", { compact: true }), /124 万/);
  assert.equal(formatValue(-42, "en"), "−42");
  assert.equal(formatValue(-7, "zh"), "−7");
  assert.equal(formatValue(0.96, "en"), "0.96");
  assert.equal(formatValue(0.03, "en"), "0.03");
  assert.equal(formatValue(0.96, "en", { format: "percent" }), "96%");
  assert.equal(formatValue(0.025, "en", { format: "percent" }), "2.5%");
  assert.equal(formatValue(2.5, "en", { format: "hours" }), "2.5 h");
  assert.equal(formatValue(2.5, "zh", { format: "hours" }), "2.5 小时");
  assert.equal(formatValue(null, "en"), "—");
  assert.equal(formatValue(Number.NaN, "zh"), "—");

  assert.equal(stepDigits(0.02), 2);
  assert.equal(stepDigits(0.25), 2);
  assert.equal(stepDigits(0.2, "percent"), 0);
  const tinyScale = niceScale(0.01, 0.04);
  const tinyLabels = formatTicks(tinyScale.ticks, tinyScale.step, "en");
  assert.equal(new Set(tinyLabels).size, tinyScale.ticks.length);
  assert.ok(tinyLabels.includes("0.02") || tinyLabels.includes("0.01"));

  const pctScale = niceScale(0, 1);
  const pctLabels = formatTicks(pctScale.ticks, pctScale.step, "en", { format: "percent" });
  assert.ok(pctLabels.every(l => l.endsWith("%")));
});

test("truncateText, wrapText, and pickXTicks measure words and prevent overlaps and clipping", () => {
  const measure = (text: string, px = 13, weight = 400) => estimateTextWidth(text, px, weight);
  const short = truncateText(measure, "核对 2026 年秋季环志数据里缺少环号的记录", 90);
  assert.ok(short.endsWith("…"));
  assert.ok(measure(short) <= 90);

  const lines = wrapText(measure, "Check the autumn ringing data for missing ring numbers", 100, 2);
  assert.equal(lines.length, 2);
  for (const line of lines) assert.ok(measure(line) <= 100.5, line);

  const labels = ["Handbook", "Product & Engineering", "Meeting notes", "Decisions", "Archive"];
  const picked = pickXTicks(labels, i => 40 + i * 70, { minX: 1, maxX: 360, minGap: 10, edgeAnchors: true }, measure, 13);
  assert.ok(picked.length >= 2);
  for (let i = 1; i < picked.length; i += 1) {
    const prev = picked[i - 1]!, cur = picked[i]!;
    const prevW = measure(prev.text, 13), curW = measure(cur.text, 13);
    const prevR = prev.anchor === "start" ? prev.x + prevW : prev.anchor === "end" ? prev.x : prev.x + prevW / 2;
    const curL = cur.anchor === "start" ? cur.x : cur.anchor === "end" ? cur.x - curW : cur.x - curW / 2;
    assert.ok(curL >= prevR + 8, `overlap: ${prev.text} vs ${cur.text}`);
  }
});

test("binDateBars gathers daily bars into ISO weeks and calendar months while preserving stacked parts", () => {
  const days = Array.from({ length: 90 }, (_, i) => {
    const iso = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    return {
      id: iso,
      date: iso,
      label: [iso, iso] as const,
      value: 3,
      parts: [
        { id: "human", name: ["成员", "Member"] as const, value: 2 },
        { id: "ai", name: ["Agent", "Agent"] as const, value: 1 },
      ],
    };
  });
  const weekly = binDateBars(days, "week")!;
  assert.ok(weekly.length >= 13 && weekly.length <= 15);
  assert.equal(weekly.reduce((s, b) => s + b.value, 0), 270);
  assert.equal(weekly.reduce((s, b) => s + (b.parts?.find(p => p.id === "human")?.value ?? 0), 0), 180);

  const monthly = binDateBars(days, "month")!;
  assert.equal(monthly.length, 3);
  assert.equal(monthly.reduce((s, b) => s + b.value, 0), 270);

  assert.equal(binDateBars([{ id: "a", label: ["甲", "A"], value: 1 }], "week"), null);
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

test("heatScale maps zero to level 0 and positive/negative magnitudes monotonically into levels 1..4", () => {
  const empty = heatScale([0, 0, 0]);
  assert.equal(empty.level(0), 0);
  const one = heatScale([0, 50]);
  assert.equal(one.level(0), 0);
  assert.ok(one.level(50) >= 1 && one.level(50) <= 4);
  const spread = heatScale([1, 2, 3, 5, 8, 13, 21, 500]);
  assert.equal(spread.level(0), 0);
  assert.equal(spread.level(1), 1);
  assert.equal(spread.level(500), 4);
  assert.ok(spread.level(5) <= spread.level(21));
  assert.equal(heatScale([-7]).level(-7), 4);
});

test("weeks start on Monday across New Year; repeated dates replace calendar values but add to bar totals", () => {
  const dates = ["2026-01-05", "2025-12-31", "2026-01-02", "2025-12-31"];
  const days = dates.map((date, i) => ({ date, value: i + 1 }));
  const calendar = buildCalendar([...days, { date: "2026-02-29", value: 8 }]);
  assert.equal(calendar.invalidCount, 1);
  assert.deepEqual(calendar.monthStarts, [{ week: 0, month: 11 }, { week: 1, month: 0 }]);
  assert.deepEqual(calendar.cells.slice(0, 8).map(cell => cell.value), [0, 0, 4, 0, 3, 0, 0, 1]);
  const bars = days.map(({ date, value }) => ({
    id: date, label: [date, date] as const, value,
    parts: [{ id: "a", name: ["甲", "A"] as const, value }],
  }));
  const weekly = binDateBars(bars, "week")!;
  assert.deepEqual(weekly.map(bar => [bar.id, bar.date, bar.value, bar.parts?.[0]?.value]), [
    ["2026-01-05", "2026-01-05", 1, 1], ["2025-12-29", "2025-12-31", 9, 9],
  ]);
  assert.equal(binDateBars([...bars, { ...bars[0]!, date: "2026-02-29" }], "month"), null);
});

test("buildCalendar aligns Monday-start weeks, preserves null and instead days, and counts invalid dates", () => {
  assert.equal(buildCalendar([]).weeks, 0);
  const one = buildCalendar([
    { date: "2026-12-28", value: null, instead: { value: 3, unit: ["篇笔记", "notes"] } },
    { date: "2026-12-29", value: 7 },
    { date: "2026/12/30", value: 2 },
  ]);
  assert.equal(one.weeks, 1);
  assert.equal(one.invalidCount, 1);
  assert.equal(one.cells.length, 7);
  const d28 = one.cells.find(c => c.date === "2026-12-28")!;
  assert.equal(d28.value, null);
  assert.equal(d28.inInput, true);
  assert.deepEqual(d28.instead, { value: 3, unit: ["篇笔记", "notes"] });
  assert.equal(one.cells.find(c => c.date === "2026-12-29")?.value, 7);
});

test("SVG helpers isolate ids, normalize foreignObject void tags, validate URLs, and scope styles", () => {
  const src = '<svg id="d1" aria-labelledby="t1"><style>#n1 { fill: red; }</style><defs><marker id="arr"/></defs><g id="n1" marker-end="url(#arr)"><use href="#arr"/></g><title id="t1">Flow</title></svg>';
  const a = isolateSvgText(src, "copyA");
  const b = isolateSvgText(src, "copyB");
  assert.notEqual(a, b);
  assert.match(a, /id="copyA-arr"/);
  assert.match(a, /url\(#copyA-arr\)/);
  assert.match(a, /href="#copyA-arr"/);
  assert.match(a, /aria-labelledby="copyA-t1"/);
  assert.match(a, /#copyA-n1 \{ fill: red; \}/);

  const fo = normalizeSvgForeignObjects('<svg><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">发布<br>到团队&nbsp;</div></foreignObject></svg>');
  assert.match(fo, /<br\/>/);
  assert.match(fo, /&#160;/);

  assert.equal(isSafeLinkHref("https://example.com"), true);
  assert.equal(isSafeLinkHref("http://example.com"), true);
  assert.equal(isSafeLinkHref("mailto:a@b.c"), true);
  assert.equal(isSafeLinkHref("#section"), true);
  assert.equal(isSafeLinkHref("javascript:alert(1)"), false);
  assert.equal(isSafeLinkHref("  java\tscript:window.hacked=1"), false);
  assert.equal(isSafeLinkHref("data:text/html,<script>"), false);

  assert.equal(isSafeImageHref("http://192.0.2.1/x.png"), false);
  assert.equal(isSafeImageHref("data:image/svg+xml;base64,abc"), false);
  assert.equal(isSafeImageHref("data:image/png;base64,iVBORw0KGgo="), true);

  const scoped = scopeSvgCss(
    '@import url("http://evil.test/x.css"); body { outline: 3px solid red; } #s1 .node { fill: url(#g1); background: url(http://evil.test/bg.png); }',
    '[data-diagram-scope="s1"]',
    "s1",
  );
  assert.doesNotMatch(scoped, /@import/);
  assert.doesNotMatch(scoped, /evil\.test/);
  assert.match(scoped, /\[data-diagram-scope="s1"\] body/);
  assert.match(scoped, /\[data-diagram-scope="s1"\] \.node\{.*url\(#g1\)/);
});

test("toCsv quotes commas, quotes, and newlines per RFC 4180", () => {
  assert.equal(toCsv([["Name", "Count"], ["A, B", 12], ['Say "hi"', null]]), 'Name,Count\n"A, B",12\n"Say ""hi""",');
});
