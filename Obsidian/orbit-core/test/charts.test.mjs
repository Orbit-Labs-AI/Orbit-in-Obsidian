import { describe, it } from "node:test";
import assert from "node:assert/strict";
import v8 from "node:v8";
import vm from "node:vm";

import { chartsPage } from "./helpers/charts-page.mjs";
import { QUIET } from "./helpers/page.mjs";

const days = values => Object.entries(values).map(([day, value]) => ({ day, value }));
const WEEK_A = days({ "2026-11-17": 1, "2026-11-18": 2, "2026-11-19": 3, "2026-11-20": 4, "2026-11-21": 40 });
const WEEK_B = days({ "2026-11-17": 40, "2026-11-18": 2, "2026-11-19": 3, "2026-11-20": 4, "2026-11-21": 1 });

function setup() {
  const page = chartsPage();
  return { page, charts: page.orbit("ui/ui-charts.js"), levels: page.orbit("ui/levels.js") };
}

function expectedLevels(levels, list) {
  const thresholds = levels.levelsOf(list.map(item => item.value));
  return Object.fromEntries(list.map(item => [item.day, String(levels.levelOf(item.value, thresholds))]));
}

function shownLevels(page, chart) {
  const plot = page.plotOf(chart);
  return Object.fromEntries([...plot.querySelectorAll(".orbit-ui-heat-cell")].filter(rect => WEEK_A.some(item => item.day === rect.dataset.day)).map(rect => [rect.dataset.day, rect.dataset.level]));
}

function tipValue(page) {
  return page.doc.body.querySelector(".orbit-ui-chart-tip .orbit-ui-chart-tip-value")?.textContent ?? null;
}

async function drawnHeatmap(page, charts, options = {}) {
  const heat = charts.calendarHeatmap(page.host(700, 200), { days: WEEK_A, end: "2026-11-21", label: "Activity", ...options });
  page.sizePlot(heat, 700, 200);
  await page.clock.drain();
  heat.update({});
  return heat;
}

describe("charts: an update is the chart's one source of truth", () => {
  it("a heatmap redrawn after a resize keeps the days of its last update", async () => {
    const { page, charts, levels } = setup();
    const heat = await drawnHeatmap(page, charts);
    heat.update({ days: WEEK_B });
    assert.deepEqual(shownLevels(page, heat), expectedLevels(levels, WEEK_B));
    page.sizePlot(heat, 640, 200);
    await page.clock.drain();
    assert.deepEqual(shownLevels(page, heat), expectedLevels(levels, WEEK_B));
  });

  it("a heatmap's tooltip shows the value of its last update", async () => {
    const { page, charts } = setup();
    const heat = await drawnHeatmap(page, charts);
    heat.update({ days: WEEK_B });
    heat.el.focus();
    assert.equal(tipValue(page), "1");
  });

  it("a heatmap updated after a resize out and back paints the cells on screen", async () => {
    const { page, charts, levels } = setup();
    const heat = await drawnHeatmap(page, charts);
    heat.update({ selected: "2026-11-19" });
    page.sizePlot(heat, 640, 200);
    await page.clock.drain();
    page.sizePlot(heat, 700, 200);
    await page.clock.drain();
    heat.update({ days: WEEK_B });
    assert.deepEqual(shownLevels(page, heat), expectedLevels(levels, WEEK_B));
  });

  it("a line chart redrawn after a resize keeps the day its last update selected", async () => {
    const { page, charts } = setup();
    const line = charts.lineChart(page.host(600, 200), { x: ["a", "b", "c", "d", "e"], series: [{ id: "s", label: "S", values: [1, 4, 2, 5, 3] }], selected: 1 });
    page.sizePlot(line, 600, 200);
    await page.clock.drain();
    line.update({});
    line.update({ selected: 3 });
    page.sizePlot(line, 560, 200);
    await page.clock.drain();
    const plot = page.plotOf(line), rule = plot.querySelector(".orbit-ui-chart-base");
    const left = Number(rule.getAttribute("x1")), right = Number(rule.getAttribute("x2"));
    const expected = Math.round((Math.round(left + (3 * (right - left)) / 4) + 0.5) * 10) / 10;
    assert.equal(Number(plot.querySelector(".orbit-ui-chart-selected").getAttribute("x1")), expected);
  });

  it("line and area paths break across missing days and the keyboard tooltip distinguishes a gap from zero", () => {
    const { page, charts } = setup();
    const x = ["a", "b", "c", "d", "e"], values = [10, 0, null, 20, 30];
    const chart = charts.lineChart(page.host(), { x, series: [{ id: "a", values }], area: true, selected: 2, size: SIZE, format: value => `${value} words` });
    try {
      const plot = page.plotOf(chart);
      assert.equal(plot.querySelector(".orbit-ui-chart-line").getAttribute("d").match(/M/g)?.length, 2);
      assert.equal(plot.querySelector(".orbit-ui-chart-area").getAttribute("d").match(/Z/g)?.length, 2);
      chart.el.focus();
      assert.equal(tipValue(page), "–");
      assert.ok(!plot.querySelector(".orbit-ui-chart-dot.is-shown"));
      page.dom.press("ArrowLeft");
      assert.equal(tipValue(page), "0 words");
      assert.ok(plot.querySelector(".orbit-ui-chart-dot.is-shown"));
      chart.update({ series: [{ id: "a", values: x.map(() => null) }] });
      assert.equal(plot.querySelector(".orbit-ui-chart-line").getAttribute("d"), "");
      assert.ok(!plot.querySelector(".orbit-ui-chart-end"));
    } finally { chart.destroy(); }
  });

  it("the average line keeps the same gaps as a member's estimated days", () => {
    const { page } = setup();
    const { catalog } = page.orbit("stats/stats-widgets.js");
    const model = { widgets: [{ id: "trend", metrics: ["words"] }], metrics: { words: { label: "Words" } } };
    const [def] = catalog(model), body = page.host();
    const days = [10, 12, 0, 30, 35].map((words, i) => ({ day: String(i), series: { alice: { words } } }));
    let line;
    try {
      def.draw({
        def, model, body, stats: { days }, choice: { metric: "words" }, scope: "alice", estimated: day => day === "2",
        width: () => SIZE.width, height: () => SIZE.height, chart: chart => (line = chart), dayIndex: () => -1,
        entry: () => null, color: () => "blue", series: () => [{ id: "alice", counted: true }], text: key => key, date: day => day,
      });
      const paths = [...page.plotOf(line).querySelectorAll(".orbit-ui-chart-line")];
      assert.deepEqual(paths.map(p => p.getAttribute("d").match(/M/g)?.length), [2, 2]);
    } finally { line?.destroy(); }
  });

  it("a sparkline leaves missing days blank, including its last day, and keeps the real zero", () => {
    const { page, charts } = setup();
    const values = [10, 0, null, 20, null];
    const chart = charts.sparkline(page.host(), { values, size: SIZE, format: value => `${value} words` });
    try {
      const plot = page.plotOf(chart), hit = plot.querySelector(".orbit-ui-chart-hit");
      assert.equal(plot.querySelector(".orbit-ui-chart-line").getAttribute("d").match(/M/g)?.length, 2);
      assert.equal(plot.querySelector(".orbit-ui-chart-area").getAttribute("d").match(/Z/g)?.length, 2);
      const dot = plot.querySelector(".orbit-ui-chart-dot.mod-spark:not(.is-hover)");
      assert.equal(dot.getAttribute("visibility"), "hidden");
      page.point(hit, SIZE.width / 2);
      assert.equal(tipValue(page), "–");
      assert.ok(!plot.querySelector(".orbit-ui-chart-dot.is-shown"));
      page.point(hit, SIZE.width / 4);
      assert.equal(tipValue(page), "0 words");
      chart.update({ values: [1, 2, 3, 4, 0] });
      assert.notEqual(dot.getAttribute("visibility"), "hidden");
      assert.equal(plot.querySelector(".orbit-ui-chart-line").getAttribute("d").match(/M/g)?.length, 1);
    } finally { chart.destroy(); }
  });

  it("a punch card's tooltip takes the format of its last update", async () => {
    const { page, charts } = setup();
    const matrix = Array.from({ length: 7 }, (_, day) => Array.from({ length: 24 }, (_, hour) => (day === 2 && hour === 9 ? 6 : 0)));
    const punch = charts.punchCard(page.host(600, 220), { matrix, label: "Hours" });
    page.sizePlot(punch, 600, 220);
    await page.clock.drain();
    punch.update({});
    punch.update({ format: value => `${value} h`, label: "Busy hours" });
    punch.el.focus();
    assert.equal(tipValue(page), "6 h");
    assert.equal(punch.el.getAttribute("aria-label"), "Busy hours");
  });

  it("a chart whose height is cleared lets its parent size it again", () => {
    const { page, charts } = setup();
    const spark = charts.sparkline(page.host(300, 120), { values: [1, 2, 3], height: 28 });
    assert.equal(spark.el.classList.contains("has-height"), true);
    spark.update({ height: null });
    assert.equal(spark.el.classList.contains("has-height"), false);
    assert.equal(spark.el.style.height, "");
  });
});

const SIZE = { width: 480, height: 200 };
const matrixOf = peak => Array.from({ length: 7 }, (_, day) => Array.from({ length: 24 }, (_, hour) => (day === 1 && hour === peak ? 9 : (day + hour) % 4)));
const trend = (count, shift = 0) => Array.from({ length: count }, (_, index) => ((index + shift) * 7) % 11);
const drawingOf = (page, chart) => page.plotOf(chart).querySelector(".orbit-ui-chart-svg, .orbit-ui-cloud");

function everyChart(charts, host, extra = {}) {
  return {
    sparkline: charts.sparkline(host(), { values: trend(14), ...extra }),
    lineChart: charts.lineChart(host(), { x: trend(14).map(String), series: [{ id: "a", label: "A", values: trend(14) }, { id: "b", label: "B", values: trend(14, 3) }], selected: 4, ...extra }),
    columnChart: charts.columnChart(host(), { x: trend(14).map(String), series: [{ id: "a", label: "A", values: trend(14) }], selected: 2, ...extra }),
    calendarHeatmap: charts.calendarHeatmap(host(), { days: WEEK_A, end: "2026-11-21", selected: "2026-11-19", ...extra }),
    punchCard: charts.punchCard(host(), { matrix: matrixOf(9), ...extra }),
    network: charts.network(host(), { nodes: [{ id: "a", label: "A", value: 3 }, { id: "b", label: "B", value: 5 }], links: [{ source: "a", target: "b", value: 2 }], ...extra }),
    wordCloud: charts.wordCloud(host(), { words: [{ text: "alpha", value: 9 }, { text: "beta", value: 4 }], ...extra }),
  };
}

describe("charts: sizes come from the caller or the observer, never from a layout read while drawing", () => {
  it("charts given their size by the caller draw at once and read layout at most once per document, for the interface font", () => {
    const { page, charts } = setup();
    page.reset();
    const made = everyChart(charts, () => page.host(), { size: SIZE });
    assert.ok(page.dom.counts.layoutReads <= 1, `layout reads while building: ${page.dom.counts.layoutReads}`);
    for (const [name, chart] of Object.entries(made)) assert.ok(drawingOf(page, chart), `${name} drew nothing`);
    page.reset();
    made.sparkline.update({ values: trend(14, 2) });
    made.lineChart.update({ series: [{ id: "a", label: "A", values: trend(14, 5) }] });
    made.columnChart.update({ series: [{ id: "a", label: "A", values: trend(14, 5) }], stacked: false });
    made.calendarHeatmap.update({ days: WEEK_B });
    made.punchCard.update({ matrix: matrixOf(14) });
    made.network.update({ selected: "b" });
    made.wordCloud.update({ words: [{ text: "gamma", value: 3 }] });
    for (const chart of Object.values(made)) chart.update({ size: { width: 360, height: 180 } });
    assert.equal(page.dom.counts.layoutReads, 0);
  });

  it("a chart without a size draws in the frame its ResizeObserver first reports, reading no layout outside the frame's read phase", async () => {
    const { page, charts } = setup();
    const made = everyChart(charts, () => page.host());
    for (const chart of Object.values(made)) assert.equal(drawingOf(page, chart), null);
    for (const chart of Object.values(made)) page.sizePlot(chart, 520, 220);
    page.reset();
    page.clock.frameSync();
    for (const [name, chart] of Object.entries(made)) assert.ok(drawingOf(page, chart), `${name} did not draw in the first frame`);
    await page.clock.drain();
    assert.deepEqual([page.layout.outsideFrames, page.layout.afterWrites], [0, 0]);
  });

  it("a chart given a size takes that height unless its own height option says otherwise, so what it draws never sizes its plot", () => {
    const { page, charts } = setup();
    const heat = charts.calendarHeatmap(page.host(), { days: WEEK_A, end: "2026-11-21", size: { width: 640, height: 180 } });
    assert.equal(heat.el.style.height, "180px");
    assert.equal(heat.el.classList.contains("has-height"), false);
    const spark = charts.sparkline(page.host(), { values: [1, 2, 3], size: { width: 300, height: 90 } });
    assert.equal(spark.el.style.height, "32px");
    assert.equal(spark.el.classList.contains("has-height"), true);
    spark.update({ height: null });
    assert.equal(spark.el.style.height, "90px");
    assert.equal(spark.el.classList.contains("has-height"), false);
  });

  it("a plot that has a width but no height takes the chart's fallback height in the next frame's write phase", async () => {
    const { page, charts } = setup();
    const line = charts.lineChart(page.host(), { x: ["a", "b", "c"], series: [{ id: "s", label: "S", values: [1, 2, 3] }] });
    page.sizePlot(line, 400, 0);
    page.clock.frameSync();
    assert.equal(line.el.style.height, "");
    assert.equal(drawingOf(page, line), null);
    page.clock.frameSync();
    assert.equal(line.el.style.height, "220px");
    assert.ok(drawingOf(page, line));
  });

  it("an update while the plot is hidden is drawn when the plot shows again at its old size", async () => {
    const { page, charts, levels } = setup();
    const heat = charts.calendarHeatmap(page.host(), { days: WEEK_A, end: "2026-11-21" });
    page.sizePlot(heat, 700, 200);
    await page.clock.drain();
    page.sizePlot(heat, 0, 0);
    await page.clock.drain();
    heat.update({ days: WEEK_B });
    page.sizePlot(heat, 700, 200);
    await page.clock.drain();
    assert.deepEqual(shownLevels(page, heat), expectedLevels(levels, WEEK_B));
  });

  it("a chart taken out of the document keeps observing its plot, so put back it follows its new size", async () => {
    const { page, charts } = setup();
    const host = page.host();
    const line = charts.lineChart(host, { x: ["a", "b", "c"], series: [{ id: "s", label: "S", values: [1, 2, 3] }] });
    page.sizePlot(line, 600, 200);
    await page.clock.drain();
    const observed = page.dom.observers().length;
    line.el.remove();
    page.sizePlot(line, 0, 0);
    await page.clock.drain();
    assert.equal(page.dom.observers().length, observed);
    host.appendChild(line.el);
    page.sizePlot(line, 420, 200);
    await page.clock.drain();
    assert.equal(drawingOf(page, line).getAttribute("width"), "420");
  });
});

describe("charts: updates change what changed, in place", () => {
  it("a heatmap update of the same size repaints its cells and moves its ring without creating an element", async () => {
    const { page, charts, levels } = setup();
    const heat = charts.calendarHeatmap(page.host(), { days: WEEK_A, end: "2026-11-21", selected: "2026-11-19", size: { width: 700, height: 200 } });
    const ring = page.plotOf(heat).querySelector(".orbit-ui-heat-ring.is-selected"), x = ring.getAttribute("x");
    page.reset();
    heat.update({ days: WEEK_B, selected: "2026-11-20", thresholds: undefined });
    assert.equal(page.dom.counts.created, 0);
    assert.deepEqual(shownLevels(page, heat), expectedLevels(levels, WEEK_B));
    assert.ok(page.plotOf(heat).querySelector(".orbit-ui-heat-ring.is-selected") === ring, "the ring moves, it is not made again");
    assert.notEqual(ring.getAttribute("y"), null);
    assert.equal(ring.getAttribute("x"), x);
  });

  it("a punch card update of the same size changes its dots without creating an element", () => {
    const { page, charts } = setup();
    const punch = charts.punchCard(page.host(), { matrix: matrixOf(9), size: SIZE });
    const radii = () => [...page.plotOf(punch).querySelectorAll(".orbit-ui-punch-dot")].map(dot => dot.getAttribute("r")), before = radii();
    page.reset();
    punch.update({ matrix: matrixOf(15), color: "var(--orbit-ui-data-2)" });
    assert.equal(page.dom.counts.created, 0);
    assert.notDeepEqual(radii(), before);
    assert.equal(page.plotOf(punch).querySelector(".orbit-ui-punch-dots").style.getPropertyValue("--orbit-ui-punch"), "var(--orbit-ui-data-2)");
  });

  it("selecting another index moves the line chart's mark and the column chart's band without redrawing", () => {
    const { page, charts } = setup();
    const x = trend(10).map(String), series = [{ id: "a", label: "A", values: trend(10) }];
    const line = charts.lineChart(page.host(), { x, series, selected: 2, size: SIZE });
    const columns = charts.columnChart(page.host(), { x, series, selected: 2, size: SIZE });
    const mark = page.plotOf(line).querySelector(".orbit-ui-chart-selected"), band = page.plotOf(columns).querySelector(".orbit-ui-chart-band.is-selected");
    const [lineX, bandX] = [mark.getAttribute("x1"), band.getAttribute("x")];
    page.reset();
    line.update({ x, series, selected: 7, onPick() {} });
    columns.update({ x, series, selected: 7, onPick() {} });
    assert.equal(page.dom.counts.created, 0);
    assert.ok(page.plotOf(line).querySelector(".orbit-ui-chart-selected") === mark, "the mark moves, it is not made again");
    assert.notEqual(mark.getAttribute("x1"), lineX);
    assert.notEqual(band.getAttribute("x"), bandX);
    line.update({ selected: undefined });
    assert.equal(page.plotOf(line).querySelector(".orbit-ui-chart-selected"), null);
  });

  it("a legend toggle redraws the chart without the hidden series", () => {
    const { page, charts } = setup();
    const line = charts.lineChart(page.host(), { x: ["a", "b", "c"], series: [{ id: "a", label: "A", values: [1, 2, 3] }, { id: "b", label: "B", values: [3, 2, 1] }], size: SIZE });
    assert.equal(page.plotOf(line).querySelectorAll(".orbit-ui-chart-line").length, 2);
    line.el.querySelector(".orbit-ui-legend-item").click();
    assert.equal(page.plotOf(line).querySelectorAll(".orbit-ui-chart-line").length, 1);
  });
});

describe("charts: resizes and endings", () => {
  it("a resize that keeps coming redraws a chart twice in a row, then at most once per CHART_RESIZE_REDRAW_MS, ending on the last size", async () => {
    const { page, charts } = setup();
    const line = charts.lineChart(page.host(), { x: trend(30).map(String), series: [{ id: "a", label: "A", values: trend(30) }] });
    page.sizePlot(line, 600, 200);
    await page.clock.drain();
    const drawings = new Set([drawingOf(page, line)]);
    for (let step = 1; step <= 10; step++) {
      page.clock.advanceSync(16);
      page.sizePlot(line, 600 - step * 10, 200);
      page.clock.frameSync();
      drawings.add(drawingOf(page, line));
    }
    page.clock.advanceSync(charts.CHART_RESIZE_REDRAW_MS);
    drawings.add(drawingOf(page, line));
    assert.ok(drawings.size - 1 <= 4, `${drawings.size - 1} redraws for 10 resizes`);
    assert.equal(drawingOf(page, line).getAttribute("width"), "500");
    assert.deepEqual(page.pending(), QUIET);
  });

  it("destroy() leaves no observer, frame, timer or listener, and lets go of the data the chart drew", async () => {
    v8.setFlagsFromString("--expose-gc");
    const gc = vm.runInNewContext("gc");
    const { page, charts } = setup();
    await page.clock.drain();
    const left = () => ({ observers: page.dom.observers().length, listeners: page.dom.listeners().length }), before = left();
    let days = Array.from({ length: 120 }, (_, index) => ({ day: `2026-08-${String((index % 28) + 1).padStart(2, "0")}`, value: index }));
    const data = new WeakRef(days);
    const made = { ...everyChart(charts, () => page.host()), heat: charts.calendarHeatmap(page.host(), { days, end: "2026-08-28" }) };
    days = null;
    for (const chart of Object.values(made)) page.sizePlot(chart, 480, 200);
    await page.clock.drain();
    const tip = () => page.doc.body.querySelector(".orbit-ui-chart-tip");
    made.heat.el.focus();
    const byKeyboard = tip();
    page.point(page.plotOf(made.sparkline).querySelector(".orbit-ui-chart-hit"), 100, 20);
    assert.ok(byKeyboard && tip() && tip() !== byKeyboard, "the pointer opens the tooltip of another chart");
    for (const chart of Object.values(made)) chart.destroy();
    await page.clock.drain();
    assert.deepEqual(left(), before);
    assert.deepEqual(page.pending(), QUIET);
    assert.equal(tip(), null);
    await page.clock.settle();
    gc();
    assert.equal(data.deref(), undefined);
    assert.ok(made.heat);
  });
});
