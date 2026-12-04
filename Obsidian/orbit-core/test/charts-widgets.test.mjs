import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { chartsEnv, ORBIT_CORE_ROOT } from "./helpers/charts-env.mjs";
import { parseCss } from "./helpers/kit-css-rules.mjs";

function setup(options) {
  const env = chartsEnv(options);
  return { env, widgets: env.orbit("ui/ui-widgets.js") };
}

const cellTexts = table => table.el.querySelectorAll(".orbit-ui-row").map(row => row.querySelectorAll(".orbit-ui-cell").map(cell => cell.textContent));

describe("data table", () => {
  it("set() formats every drawn cell again, also when a format reads state beyond its value (B-core-ui-11)", () => {
    const { env, widgets } = setup();
    let estimated = false;
    const rows = [{ day: "2026-11-20", value: 3 }, { day: "2026-11-21", value: 5 }];
    const table = widgets.dataTable(env.host(), { rows, columns: [{ id: "day", label: "Day", format: day => (estimated ? `≈ ${day}` : day) }, { id: "value", label: "Value" }] });
    assert.deepEqual(cellTexts(table).map(cells => cells[0]), ["2026-11-20", "2026-11-21"]);
    estimated = true;
    table.set(rows);
    assert.deepEqual(cellTexts(table).map(cells => cells[0]), ["≈ 2026-11-20", "≈ 2026-11-21"]);
  });
});

const dayRows = count => Array.from({ length: count }, (_, index) => ({ day: `2026-${String(Math.floor(index / 28) % 12 + 1).padStart(2, "0")}-${String((index % 28) + 1).padStart(2, "0")}`, value: (index * 7) % 13 }));
const drawnRows = table => table.el.querySelectorAll(".orbit-ui-row");

describe("data table pages", () => {
  it("a long table draws its first page and a Show more row, and the sentinel draws the next page", async () => {
    const { env, widgets } = setup();
    env.resetCounts();
    const table = widgets.dataTable(env.host(), { rows: dayRows(365), columns: [{ id: "day", label: "Day" }, { id: "value", label: "Value" }], sort: { id: "day", dir: "desc" } });
    assert.equal(drawnRows(table).length, 30);
    assert.ok(env.counts.created < 30 * 4 + 40, `${env.counts.created} elements for the first page`);
    assert.equal(table.el.getAttribute("aria-rowcount"), "366");
    assert.deepEqual(drawnRows(table).slice(0, 2).map(row => row.getAttribute("aria-rowindex")), ["2", "3"]);
    const more = table.el.querySelector(".orbit-ui-data-table-more");
    assert.equal(table.el.lastElementChild, more);
    assert.equal(more.hidden, false);
    assert.equal(more.querySelector(".orbit-ui-sentinel-more").textContent, "Show more +335");
    const sentinel = more.querySelector(".orbit-ui-sentinel");
    await env.drain();
    assert.equal(drawnRows(table).length, 30);
    env.intersect(sentinel, true);
    env.task();
    sentinel.intersecting = false;
    await env.drain();
    assert.equal(drawnRows(table).length, 60);
    assert.equal(table.el.lastElementChild, more);
    table.el.querySelectorAll(".orbit-ui-th")[1].dispatchEvent(env.event("click"));
    assert.equal(drawnRows(table).length, 60);
    table.set(dayRows(12));
    assert.equal(drawnRows(table).length, 12);
    assert.equal(more.hidden, true);
    table.destroy();
    assert.equal(table.el.querySelector(".orbit-ui-data-table-more"), null);
  });

  it("re-sorting formats only the cells whose value moved", () => {
    const { env, widgets } = setup();
    let calls = 0;
    const table = widgets.dataTable(env.host(), { rows: [{ name: "b", value: 1 }, { name: "a", value: 1 }], columns: [{ id: "name", label: "Name", format: name => { calls += 1; return name; } }, { id: "value", label: "Value" }] });
    calls = 0;
    table.el.querySelectorAll(".orbit-ui-th")[1].dispatchEvent(env.event("click"));
    assert.equal(calls, 0);
    table.el.querySelectorAll(".orbit-ui-th")[0].dispatchEvent(env.event("click"));
    assert.equal(calls, 2);
  });
});

describe("chart tooltip", () => {
  it("moving the pointer reads no layout and no viewport size: the panel's observer reports its size", () => {
    const { env, widgets } = setup();
    const host = env.host();
    const tip = widgets.chartTip(host);
    tip.show(40, 40, panel => { panel.textContent = "Tuesday"; });
    env.resetCounts();
    env.viewportReads = 0;
    for (let step = 0; step < 50; step++) tip.show(40 + step * 7, 40 + step, step % 10 ? null : panel => { panel.textContent = `Day ${step}`; });
    assert.equal(env.counts.layoutReads, 0);
    assert.equal(env.viewportReads, 0);
    tip.el.layoutWidth = 120;
    tip.el.layoutHeight = 60;
    env.frame();
    assert.equal(env.viewportReads, 2);
    tip.show(1250, 780);
    assert.equal(tip.el.style.transform, `translate(${1250 - 14 - 120}px, ${780 - 14 - 60}px)`);
    tip.hide();
    assert.equal(env.observers(), 0);
  });

  it("a line chart answers pointer moves without forcing a layout when frames run between them", () => {
    const { env, charts } = { ...setup(), charts: null };
    const lineCharts = env.orbit("ui/ui-charts.js");
    const line = lineCharts.lineChart(env.host(), { x: Array.from({ length: 20 }, (_, i) => String(i)), series: [{ id: "a", label: "A", values: Array.from({ length: 20 }, (_, i) => i % 5) }], size: { width: 400, height: 200 } });
    const hit = env.plotOf(line).querySelector(".orbit-ui-chart-hit");
    env.frame();
    env.resetCounts();
    for (let step = 0; step < 20; step++) {
      env.frame();
      env.pointer(hit, "pointermove", { clientX: 40 + step * 15, clientY: 80 });
    }
    assert.equal(env.counts.forcedLayouts, 0);
    assert.ok(env.doc.body.querySelector(".orbit-ui-chart-tip"));
    assert.equal(charts, null);
  });

  it("the word cloud and the segment bar build a tooltip once per word or part, not once per pointer move", () => {
    const { env, widgets } = setup();
    const charts = env.orbit("ui/ui-charts.js");
    const cloud = charts.wordCloud(env.host(), { words: [{ text: "alpha", value: 9 }, { text: "beta", value: 4 }], size: { width: 400, height: 200 } });
    const [alpha, beta] = cloud.el.querySelectorAll(".orbit-ui-cloud-word");
    const bar = widgets.segmentBar(env.host(), { parts: [{ id: "a", label: "A", value: 3 }, { id: "b", label: "B", value: 5 }] });
    const [first, second] = bar.el.querySelectorAll(".orbit-ui-segbar-part");
    for (const [one, two] of [[alpha, beta], [first, second]]) {
      env.pointer(one, "pointermove", { clientX: 10, clientY: 10 });
      env.resetCounts();
      for (let step = 0; step < 12; step++) env.pointer(one, "pointermove", { clientX: 10 + step, clientY: 10 });
      assert.equal(env.counts.created, 0);
      env.pointer(two, "pointermove", { clientX: 60, clientY: 10 });
      assert.ok(env.counts.created > 0);
    }
  });
});

describe("figures", () => {
  it("a tall segment bar builds without reading layout, then measures in a frame's read phase and writes after it", async () => {
    const { env, widgets } = setup();
    env.resetCounts();
    const bar = widgets.segmentBar(env.host(), { tall: true, parts: [{ id: "a", label: "A", value: 3, color: "rgb(250, 250, 250)" }, { id: "b", label: "B", value: 5, color: "rgb(20, 20, 20)" }] });
    assert.equal(env.counts.layoutReads, 0);
    const texts = bar.el.querySelectorAll(".orbit-ui-segbar-text");
    assert.ok(texts.every(text => text.classList.contains("is-clipped")));
    const [narrow, wide] = bar.el.querySelectorAll(".orbit-ui-segbar-part");
    Object.assign(narrow, { layoutWidth: 30 });
    Object.assign(wide, { layoutWidth: 200 });
    for (const text of texts) text.layoutWidth = 36;
    await env.drain();
    assert.equal(env.counts.layoutReadsOutsideFrame, 0);
    assert.equal(env.counts.thrash, 0);
    assert.deepEqual(texts.map(text => text.classList.contains("is-clipped")), [true, false]);
    bar.destroy();
  });

  it("a segment part's ink follows its own colour over the surface behind the bar", async () => {
    const { env, widgets } = setup();
    env.win.getComputedStyle = node => ({ backgroundColor: node.style.getPropertyValue("--orbit-ui-part") || (node === env.doc.body ? "rgb(255, 255, 255)" : "rgba(0, 0, 0, 0)"), getPropertyValue: () => "" });
    const bar = widgets.segmentBar(env.host(), { tall: true, parts: [{ id: "a", label: "A", value: 3, color: "rgb(250, 250, 250)" }, { id: "b", label: "B", value: 5, color: "color(srgb 0.05 0.05 0.1)" }] });
    await env.drain();
    const [light, dark] = bar.el.querySelectorAll(".orbit-ui-segbar-part");
    assert.equal(light.classList.contains("is-light"), true);
    assert.equal(dark.classList.contains("is-light"), false);
  });

  it("a meter moves its fill by a transform ratio and never sets a width", () => {
    const { env, widgets } = setup();
    const meter = widgets.meter(env.host(), { value: 30, max: 120 });
    const fill = meter.el.querySelector(".orbit-ui-meter-fill");
    assert.equal(fill.style.getPropertyValue("--orbit-ui-meter-ratio"), "0.25");
    meter.set(240);
    assert.equal(fill.style.getPropertyValue("--orbit-ui-meter-ratio"), "1");
    assert.equal(fill.style.width, "");
    const rules = parseCss(fs.readFileSync(path.join(ORBIT_CORE_ROOT, "styles/charts.css"), "utf8")).rules.filter(rule => !rule.context.length && rule.selectors.some(selector => selector.trim() === ".orbit-ui-meter-fill"));
    const declarations = Object.fromEntries(rules.flatMap(rule => rule.declarations.map(item => [item.property, item.value])));
    assert.match(declarations.transform, /var\(--orbit-ui-meter-ratio/);
    assert.match(declarations.transition, /^transform var\(--orbit-ui-fast\)/);
  });

  it("a meter fill without a ratio stays where an inline width of an older build puts it", () => {
    const rules = parseCss(fs.readFileSync(path.join(ORBIT_CORE_ROOT, "styles/charts.css"), "utf8")).rules.filter(rule => !rule.context.length && rule.selectors.some(selector => selector.includes(".orbit-ui-meter-fill") && !selector.includes("[hidden]")));
    const transforms = rules.flatMap(rule => rule.declarations.filter(item => item.property === "transform").map(item => item.value));
    assert.equal(transforms.length, 2);
    for (const value of transforms) assert.match(value, /var\(--orbit-ui-meter-ratio, 1\)/);
  });

  it("formatting numbers builds no options key and makes one formatter per language and style", () => {
    const { widgets } = setup();
    const { stringify } = JSON;
    const NumberFormat = Intl.NumberFormat;
    let keys = 0, made = 0;
    JSON.stringify = (...args) => { keys += 1; return stringify(...args); };
    Intl.NumberFormat = function CountingNumberFormat(...args) { made += 1; return new NumberFormat(...args); };
    try {
      const texts = [];
      for (let value = 0; value < 300; value++) texts.push(widgets.formatNumber(value * 97.5), widgets.formatNumber(value * 1000, { compact: "always" }), widgets.formatPercent(value / 300));
      assert.equal(keys, 0);
      assert.ok(made <= 4, `${made} formatters`);
      assert.equal(texts[0], "0");
    } finally {
      JSON.stringify = stringify;
      Intl.NumberFormat = NumberFormat;
    }
  });
});

describe("widget grid", () => {
  it("a grid first laid out at width 0 tells onFit its columns once the observer reports a width", () => {
    const { env, widgets } = setup();
    const fits = [];
    const host = env.host();
    const grid = widgets.widgetGrid(host, { onFit: (columns, width) => fits.push([columns, width]) });
    grid.el.layoutWidth = 0;
    grid.fit();
    assert.deepEqual(fits, []);
    grid.el.layoutWidth = 900;
    env.resize(grid.el, 400);
    env.frame();
    assert.deepEqual(fits, [[4, 900]]);
    env.resetCounts();
    env.resize(grid.el, 420);
    env.frame();
    assert.deepEqual(fits, [[4, 900]]);
    assert.equal(env.counts.layoutReads, 0);
    assert.equal(grid.el.style.getPropertyValue("--orbit-ui-widget-cols"), "4");
    grid.destroy();
  });

  it("a tile's More opens a menu: its button announces a menu, and the caller's rows are menu items, a single choice as radio items", () => {
    const { env, widgets } = setup();
    const kit = env.orbit("ui/ui-kit.js");
    const grid = widgets.widgetGrid(env.host());
    const tile = widgets.widget(grid, { id: "a", title: "A", menu: (panel, close) => {
      kit.popRow(kit.popSection(panel, "Show"), { label: "Words", checked: true, choice: "radio", onClick: close });
      kit.popRow(kit.popSection(panel), { label: "Copy", onClick: close });
    } });
    const more = tile.el.querySelector("[data-action=\"menu\"]");
    assert.equal(more.getAttribute("aria-haspopup"), "menu");
    env.pointer(more, "click");
    const menu = env.doc.body.querySelector(".orbit-ui-overlay");
    assert.equal(menu.getAttribute("role"), "menu");
    assert.equal(more.getAttribute("aria-expanded"), "true");
    assert.deepEqual(menu.querySelectorAll(".orbit-ui-pop-row").map(row => [row.getAttribute("role"), row.getAttribute("aria-checked")]), [["menuitemradio", "true"], ["menuitem", null]]);
    grid.destroy();
  });

  it("removing or destroying a busy tile ends its busy state, so no spinner appears later", () => {
    const { env, widgets } = setup();
    const grid = widgets.widgetGrid(env.host());
    const tiles = ["a", "b"].map(id => widgets.widget(grid, { id, title: id }));
    tiles[0].setBusy(true);
    tiles[1].setBusy(true);
    grid.remove("a");
    assert.equal(env.pending().timers, 1);
    grid.destroy();
    assert.equal(env.pending().timers, 0);
    env.advance(1000);
    assert.equal(env.doc.body.querySelectorAll(".orbit-ui-spinner").length, 0);
    assert.equal(tiles[1].el.hasAttribute("aria-busy"), false);
  });

  it("delta, stat, and barList render SVG marks and bar rows cleanly without throwing", () => {
    const { env, widgets } = setup();
    assert.ok(Object.keys(widgets).length >= 14);
    const host = env.host();
    const up = widgets.delta(host, { value: 0.25, against: "last week" });
    assert.equal(up.dataset.trend, "good");
    assert.equal(up.dataset.direction, "up");
    const mark = up.querySelector("svg.orbit-ui-delta-mark");
    assert.ok(mark);
    assert.equal(mark.getAttribute("aria-hidden"), "true");
    const down = widgets.delta(host, { value: -0.1, good: "down" });
    assert.equal(down.dataset.trend, "good");
    assert.equal(down.dataset.direction, "down");
    const card = widgets.stat(host, { label: "Pages", value: 1240, delta: { value: 0.18 } });
    assert.ok(card.el.querySelector("svg.orbit-ui-delta-mark"));
    const list = widgets.barList(host, {
      limit: 2,
      items: [
        { id: "a", label: "Alpha", value: 100, hint: "10 pages", icon: "folder" },
        { id: "b", label: "Beta", value: 50, hint: "5 pages" },
        { id: "c", label: "Gamma", value: 25, hint: "2 pages" },
      ],
    });
    assert.equal(list.el.querySelectorAll(".orbit-ui-barlist-row").length, 2);
    const more = list.el.querySelector(".orbit-ui-barlist-more");
    assert.ok(more);
    more.dispatchEvent(env.event("click"));
    assert.equal(list.el.querySelectorAll(".orbit-ui-barlist-row").length, 3);
  });
});
