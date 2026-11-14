"use strict";
// The Orbit UI kit's charts (round Feature 13, 0.1.0-dev.7): sparkline, line, columns, calendar heatmap, punch card,
// network and word cloud, drawn by hand as SVG (HTML for the word cloud's words and for icons inside network nodes), with
// no library. They follow the dataviz rules the suite adopted, and borrow from: Tremor's SparkChart and charts (thin marks,
// a soft area wash), shadcn/ui charts (one tooltip that lists every series, line keys, the value strong), GitHub Primer's
// contribution graph (the heatmap: five steps of one hue, months above, three weekdays at the left, Less … More below),
// GitHub's punch card, Linear Insights (hairline grids, quiet axes) and Vercel Geist (hairlines in the border colour).
//   Marks: lines 2px with round joins, columns at most 24px wide with a 4px rounded data end and a square foot, 2px gaps
//   in the surface colour between stacked parts, end dots of radius 4 with a 2px ring in the surface colour. Grids and
//   axes are solid hairlines one step off the surface, never dashed. Text is in text colours, never in a series colour.
//   Two or more series get a legend (line keys for lines, squares for columns); up to four lines get labels at their ends.
//   Hover: a crosshair snaps to the nearest x on line and column charts, with one tooltip that lists every series; on
//   cells, nodes and words the mark itself answers. Keyboard focus shows the same (arrows move, Enter picks, Escape
//   clears). Every chart's numbers also go in a table (ui-widgets' dataTable), so no value is reachable only by hover.
// Every chart returns { el, update(options), destroy() }. el is a <div class="orbit-ui-chart mod-…" role="group"> named by
// options.label, and its plot, which holds only the drawing, is a role="img" of the same name (the legend's toggles sit
// outside it, and a word cloud whose words are buttons keeps its plot a plain box, so no control hides inside an image);
// it fills its parent's width and the given `height` or the height left in a flex column (else a
// default). One ResizeObserver per chart redraws it; destroy() lets it go and removes el, and a chart whose element
// leaves the document lets go by itself (update() takes it up again). Colours are CSS colour strings applied through
// style, so variables work: var(--orbit-ui-data-1), hsl(212 60% 50%). Heat steps come from --orbit-ui-heat, which a
// chart's `color` sets on its element.
//
//   sparkline(parent, { values, color?, area = true, height = 32, highlightLast = true, x?, format?, label? })
//   lineChart(parent, { x, series: [{ id, label, color, values, dashed?, icon?, value? }], height?, yFormat?, format?, xTicks?, area?,
//     endLabels = "auto", legend?, selected?, onPick?(index), tipTitle?(index), label? })
//   columnChart(parent, { x, series, stacked = true, height?, yFormat?, format?, xTicks?, legend?, selected?, onPick?,
//     tipTitle?, label? })
//   calendarHeatmap(parent, { days: [{ day, value }], end?, weeks? = "fit" | "fill" | n, cell?, weekStart = 1, color?, format?, tip?(day, value),
//     thresholds?, selected?, onPick?(day), labels?: { months, weekdays, less, more }, label? }); each cell has data-day
//   punchCard(parent, { matrix: number[7][24] (Monday first), color?, labels?: { weekdays, hours }, format?, label? })
//   network(parent, { nodes: [{ id, label, value, color, icon? }], links: [{ source, target, value, parts? }], selected?,
//     onPick?(id), format?, label? })
//   wordCloud(parent, { words: [{ text, value }], color?, max = 60, onPick?(text), minSize = 12, maxSize = 34, format?, label? })
const { t, language } = require("../runtime/i18n");
const { frameBatched } = require("../runtime/schedule");
const { el } = require("./ui-kit");
const { chartTip, tipRow, tipTitle, formatNumber, legend } = require("./ui-widgets");
const { uiState } = require("./state");
const { levelsOf, levelOf } = require("../stats/levels");

const docOf = node => node?.doc || (node?.getRootNode?.()?.nodeType === 9 ? node.getRootNode() : null) || globalThis.activeDocument || globalThis.document;
const winOf = node => node?.win || docOf(node).defaultView || globalThis;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const num = value => { const number = Number(value); return Number.isFinite(number) ? number : 0; };
const round = value => Math.round(value * 10) / 10;
const SVG_NS = "http://www.w3.org/2000/svg";

function svg(parent, tag, attributes = {}, className) {
  const node = docOf(parent).createElementNS(SVG_NS, tag);
  if (className) node.setAttribute("class", className);
  for (const [name, value] of Object.entries(attributes)) if (value !== undefined && value !== null) node.setAttribute(name, typeof value === "number" ? String(round(value)) : String(value));
  parent.appendChild(node);
  return node;
}
function label(parent, x, y, content, className, anchor = "start", dy) {
  const node = svg(parent, "text", { x, y, "text-anchor": anchor, dy }, className);
  node.textContent = content ?? "";
  return node;
}
// Text widths for layout, from a canvas in the chart's own font family. A text is measured once per family and weight at
// 100px and scaled to the size asked (widths grow with the size), and kept per document (at most MEASURED entries), so
// a word cloud that tries several sizes, or a board that redraws, measures each text once: a canvas measurement of CJK
// text through a long font list is slow.
const contexts = new WeakMap(), MEASURED = 4000;
function measurer(root) {
  const doc = docOf(root), family = winOf(root).getComputedStyle(root).fontFamily || "sans-serif";
  let state = contexts.get(doc);
  if (!state) { state = { context: doc.createElement("canvas").getContext("2d"), widths: new Map(), font: "" }; contexts.set(doc, state); }
  return (content, size = 11, weight = 400) => {
    const text = String(content ?? ""), key = `${weight}\u0000${family}\u0000${text}`;
    let width = state.widths.get(key);
    if (width === undefined) {
      if (state.context) {
        const font = `${weight} 100px ${family}`;
        if (state.font !== font) { state.context.font = font; state.font = font; }
        width = state.context.measureText(text).width;
      } else {
        width = text.length * 56;
      }
      if (state.widths.size >= MEASURED) state.widths.clear();
      state.widths.set(key, width);
    }
    return (width * size) / 100;
  };
}
function truncate(measure, content, width, size, weight) {
  const text = String(content ?? "");
  if (measure(text, size, weight) <= width) return text;
  let low = 0, high = text.length;
  while (low < high) { const mid = Math.ceil((low + high) / 2); if (measure(`${text.slice(0, mid)}…`, size, weight) <= width) low = mid; else high = mid - 1; }
  return `${text.slice(0, low)}…`;
}
const empty = plot => el(plot, "div", "orbit-ui-chart-empty", t("No data"));


// Days as local calendar dates ("YYYY-MM-DD"), held at noon so a daylight-saving change never moves a day.
const parseDay = key => { const [y, m, d] = String(key).split("-").map(Number); return new Date(y || 1970, (m || 1) - 1, d || 1, 12); };
const dayKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);
const mondayIndex = date => (date.getDay() + 6) % 7;
const dateFormats = new Map();
function dateText(date, options) {
  const lang = language(), key = `${lang}:${JSON.stringify(options)}`;
  if (!dateFormats.has(key)) dateFormats.set(key, new Intl.DateTimeFormat(lang, options));
  return dateFormats.get(key).format(date);
}
// Weekday names, Monday first: the caller's, else the language's short names (周一, Mon).
const weekdayNames = (names, form = "short") => (Array.isArray(names) && names.length === 7 ? names.map(String)
  : Array.from({ length: 7 }, (_, index) => dateText(new Date(2024, 0, 1 + index, 12), { weekday: form })));

// The frame every chart shares: the element, its plot, the tooltip and one ResizeObserver on the plot. draw(chart)
// runs when the plot's size changes and on update(); a plot without height (no flex column around it) gets `fallback`.
function frame(parent, kind, options, { draw, fallback = 180, focusable = false, changed, controls = () => false } = {}) {
  const root = el(parent, "div", `orbit-ui-chart mod-${kind}`);
  root.setAttribute("role", "group");
  const plot = el(root, "div", "orbit-ui-chart-plot");
  const chart = { root, plot, options: { ...options }, tip: chartTip(root), width: 0, height: 0, uid: ++uiState(docOf(root)).chartSerial, active: null, hidden: new Set(), layout: null };
  const win = winOf(root);
  let observer = null, done = false;
  const dress = () => {
    if (chart.options.label) root.setAttribute("aria-label", chart.options.label); else root.removeAttribute("aria-label");
    if (controls(chart.options)) { plot.removeAttribute("role"); plot.removeAttribute("aria-label"); }
    else { plot.setAttribute("role", "img"); if (chart.options.label) plot.setAttribute("aria-label", chart.options.label); else plot.removeAttribute("aria-label"); }
    if (num(chart.options.height) > 0) { root.style.height = `${num(chart.options.height)}px`; root.classList.add("has-height"); }
    if (kind === "heatmap") { if (chart.options.color) root.style.setProperty("--orbit-ui-heat", chart.options.color); else root.style.removeProperty("--orbit-ui-heat"); }
  };
  chart.redraw = force => {
    const width = plot.clientWidth;
    let height = plot.clientHeight;
    if (width && !height && !root.classList.contains("has-height") && !root.style.height) { root.style.height = `${fallback}px`; height = fallback; }
    if (!force && width === chart.width && height === chart.height) return;
    chart.width = width; chart.height = height;
    if (width > 0 && height > 0) draw(chart);
  };
  const scheduleRedraw = frameBatched(() => { if (!root.isConnected) { pause(); return; } chart.redraw(false); }, () => win);
  const arm = () => {
    if (observer || done || !win.ResizeObserver) return;
    observer = new win.ResizeObserver(() => scheduleRedraw());
    observer.observe(plot);
  };
  const pause = () => { scheduleRedraw.cancel(); observer?.disconnect(); observer = null; chart.tip.hide(); };
  const api = {
    el: root,
    update(next = {}) { Object.assign(chart.options, next); dress(); changed?.(next); arm(); chart.redraw(true); return api; },
    destroy() { done = true; pause(); root.remove(); },
  };
  if (focusable) root.tabIndex = 0;
  dress(); arm();
  chart.api = api;
  return chart;
}
// Viewport coordinates of a point in the plot.
const screen = (chart, x, y) => { const box = chart.plot.getBoundingClientRect(); return [box.left + x, box.top + y]; };
const pointerIn = (chart, event) => { const box = chart.plot.getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]; };

// Clean y ticks: steps of 1, 2 or 5 times a power of ten across [min, max] including 0 (whole steps for whole numbers).
function niceScale(min, max, count, whole) {
  const low0 = Math.min(0, min), high0 = Math.max(0, max) === Math.min(0, min) ? Math.min(0, min) + 1 : Math.max(0, max);
  const raw = (high0 - low0) / Math.max(1, count), power = 10 ** Math.floor(Math.log10(raw)), unit = raw / power;
  let step = (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
  if (whole) step = Math.max(1, Math.round(step));
  const bottom = low0 < 0 ? Math.floor(low0 / step + 1e-9) * step : 0;
  const top = high0 > 0 ? Math.max(step, Math.ceil(high0 / step - 1e-9) * step) : 0;
  const ticks = [];
  for (let value = bottom; value <= top + step / 2; value += step) ticks.push(Math.round(value * 1e6) / 1e6);
  return { bottom, top, ticks };
}
// The axes of a line or column chart: hairline rules at the y ticks (the baseline one step stronger), tick labels at
// the left in tabular figures (in full under 10,000, all compact from there), x labels thinned so they never collide,
// the newest always shown. `band` centres points in equal bands (columns); otherwise the ends touch the plot's sides.
function axes(chart, layer, { count, min = 0, max, whole, band, endRoom = 8, labels = [], xTicks, yFormat }) {
  const { width, height, root } = chart, measure = measurer(root);
  const scale = niceScale(min, max, clamp(Math.floor((height - 30) / 30), 1, 5), whole);
  const maxAbs = Math.max(Math.abs(scale.bottom), Math.abs(scale.top));
  const format = yFormat || (maxAbs >= 10000 ? value => formatNumber(value, { compact: "always" }) : value => formatNumber(value, { compact: false }));
  const texts = scale.ticks.map(value => format(value));
  const left = Math.ceil(Math.max(...texts.map(text => measure(text, 11)))) + 10, top = 8, bottom = height - 22, right = width - endRoom, span = Math.max(1, right - left);
  const x = band ? index => left + ((index + 0.5) * span) / count : index => (count <= 1 ? left + span / 2 : left + (index * span) / (count - 1));
  const scaleSpan = Math.max(1e-9, scale.top - scale.bottom);
  const y = value => bottom - ((value - scale.bottom) / scaleSpan) * (bottom - top);
  const zero = clamp(y(0), top, bottom);
  const grid = svg(layer, "g", {}, "orbit-ui-chart-grid");
  scale.ticks.forEach((value, index) => {
    const at = Math.round(y(value)) + 0.5;
    svg(grid, "line", { x1: left, x2: right, y1: at, y2: at }, value === 0 ? "orbit-ui-chart-base" : "orbit-ui-chart-rule");
    label(grid, left - 8, at, texts[index], "orbit-ui-chart-tick", "end", ".32em");
  });
  let marks = [];
  if (typeof xTicks === "function") for (let index = 0; index < count; index++) { const text = xTicks(index); if (text !== null && text !== undefined && text !== false && text !== "") marks.push([index, String(text)]); }
  else if (Array.isArray(xTicks)) marks = xTicks.filter(index => index >= 0 && index < count).map(index => [index, String(labels[index] ?? "")]);
  else {
    const widest = Math.max(0, ...labels.map(text => measure(text ?? "", 11))), pitch = span / Math.max(1, band ? count : count - 1);
    let step = Math.max(1, Math.ceil((widest + 16) / Math.max(1, pitch)));
    if (num(xTicks) > 0) step = Math.max(step, Math.ceil(count / num(xTicks)));
    for (let index = count - 1; index >= 0; index -= step) marks.push([index, String(labels[index] ?? "")]);
  }
  let limit = Infinity;
  for (const [index, text] of marks.sort((a, b) => b[0] - a[0])) {
    const wide = measure(text, 11), centre = clamp(x(index), wide / 2, width - wide / 2);
    if (centre + wide / 2 + 8 > limit) continue;
    label(grid, centre, height - 6, text, "orbit-ui-chart-tick mod-x", "middle");
    limit = centre - wide / 2;
  }
  return { left, right, top, bottom, zero, x, y, format };
}
// A monotone cubic through the points (d3's curveMonotoneX): smooth, and never above or below the values it joins.
function curve(points) {
  const n = points.length;
  if (!n) return "";
  if (n < 3) return points.map(([x, y], index) => `${index ? "L" : "M"}${round(x)},${round(y)}`).join("");
  const sign = value => (value < 0 ? -1 : 1);
  const slope3 = ([x0, y0], [x1, y1], [x2, y2]) => {
    const h0 = x1 - x0, h1 = x2 - x1, s0 = (y1 - y0) / (h0 || (h1 < 0 && -0)), s1 = (y2 - y1) / (h1 || (h0 < 0 && -0)), p = (s0 * h1 + s1 * h0) / (h0 + h1);
    return (sign(s0) + sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0;
  };
  const slope2 = ([x0, y0], [x1, y1], tangent) => { const h = x1 - x0; return h ? ((3 * (y1 - y0)) / h - tangent) / 2 : tangent; };
  const tangents = points.map((point, index) => (index && index < n - 1 ? slope3(points[index - 1], point, points[index + 1]) : 0));
  tangents[0] = slope2(points[0], points[1], tangents[1]);
  tangents[n - 1] = slope2(points[n - 2], points[n - 1], tangents[n - 2]);
  let path = `M${round(points[0][0])},${round(points[0][1])}`;
  for (let index = 1; index < n; index++) {
    const [x0, y0] = points[index - 1], [x1, y1] = points[index], dx = (x1 - x0) / 3;
    path += `C${round(x0 + dx)},${round(y0 + dx * tangents[index - 1])},${round(x1 - dx)},${round(y1 - dx * tangents[index])},${round(x1)},${round(y1)}`;
  }
  return path;
}
function dot(parent, x, y, color, className = "") {
  const node = svg(parent, "circle", { cx: x, cy: y, r: 4 }, `orbit-ui-chart-dot ${className}`.trim());
  if (color) node.style.fill = color;
  return node;
}
// The keys of a line or column chart: a toggle per series when there are two or more (or legend: true). A series' `icon`
// (an element the caller drew) sits beside its key and its `value` (a total, as text) after its name.
function seriesKeys(chart, shape) {
  let keys = null;
  return () => {
    const list = chart.options.series || [], want = chart.options.legend ?? list.length >= 2;
    if (!want) { keys?.el.remove(); keys = null; return; }
    if (!keys) {
      keys = legend(chart.root, { items: [], onToggle: (id, on) => { if (on) chart.hidden.delete(id); else chart.hidden.add(id); chart.redraw(true); } });
      chart.root.insertBefore(keys.el, chart.plot);
    }
    keys.set(list.map(item => ({ id: item.id, label: item.label, color: item.color, shape: item.dashed ? "dash" : shape, icon: item.icon, value: item.value, on: !chart.hidden.has(item.id) })));
  };
}
// Keyboard for charts with a moving focus: arrows (by `steps`), Home and End move it, Enter or Space picks, Escape and
// leaving clear; focus from the keyboard starts at the selected or the newest mark.
function keyboard(chart, { steps, count, start, show, pick, clear }) {
  const { root } = chart;
  root.addEventListener("keydown", event => {
    const total = count();
    if (!total) return;
    if (event.key === "Escape") { if (chart.active !== null) { event.stopPropagation(); chart.active = null; clear(); } return; }
    if ((event.key === "Enter" || event.key === " ") && chart.active !== null) { event.preventDefault(); pick(chart.active); return; }
    const step = steps[event.key] ?? (event.key === "Home" ? -Infinity : event.key === "End" ? Infinity : null);
    if (step === null || step === undefined) return;
    event.preventDefault();
    chart.active = clamp((chart.active ?? start()) + (chart.active === null && Number.isFinite(step) ? 0 : step), 0, total - 1);
    show(chart.active);
  });
  root.addEventListener("focus", () => { if (root.matches(":focus-visible") && count()) { chart.active ??= start(); show(chart.active); } });
  root.addEventListener("blur", () => { chart.active = null; clear(); });
}

// --- Sparkline ------------------------------------------------------------------------------------------------------
// A tiny line (2px) with a soft wash under it and the newest value marked by a dot; zero is its floor. Hover shows the
// nearest value (titled by x[index] when given).
function sparkline(parent, options = {}) {
  const chart = frame(parent, "spark", { area: true, height: 32, highlightLast: true, ...options }, { draw, fallback: 32 });
  const { plot, tip } = chart;
  function draw() {
    const o = chart.options, { width, height } = chart, values = (o.values || []).map(num), n = values.length;
    plot.replaceChildren();
    const layer = svg(plot, "svg", { width, height, viewBox: `0 0 ${width} ${height}` }, "orbit-ui-chart-svg");
    chart.layout = null;
    if (n < 2) return;
    const color = o.color || "var(--orbit-ui-data-accent)", pad = o.highlightLast ? 6 : 2, high = Math.max(...values, 0), low = Math.min(0, ...values);
    const x = index => pad + (index * (width - 2 * pad)) / (n - 1), y = value => height - pad - ((value - low) / (high - low || 1)) * (height - 2 * pad);
    const points = values.map((value, index) => [x(index), y(value)]);
    if (o.area) {
      const id = `orbit-ui-chart-${chart.uid}-wash`, gradient = svg(svg(layer, "defs"), "linearGradient", { id, x1: 0, y1: 0, x2: 0, y2: 1 });
      svg(gradient, "stop", { offset: 0 }).style.cssText = `stop-color: ${color}; stop-opacity: .22`;
      svg(gradient, "stop", { offset: 1 }).style.cssText = `stop-color: ${color}; stop-opacity: 0`;
      svg(layer, "path", { d: `${curve(points)}L${round(points[n - 1][0])},${height}L${round(points[0][0])},${height}Z`, fill: `url(#${id})` }, "orbit-ui-chart-area");
    }
    svg(layer, "path", { d: curve(points) }, "orbit-ui-chart-line").style.stroke = color;
    if (o.highlightLast) dot(layer, points[n - 1][0], points[n - 1][1], color, "mod-spark");
    const mark = dot(layer, 0, 0, color, "mod-spark is-hover");
    const hit = svg(layer, "rect", { x: 0, y: 0, width, height }, "orbit-ui-chart-hit");
    let shown = -1;
    hit.addEventListener("pointermove", event => {
      const [px] = pointerIn(chart, event), index = clamp(Math.round(((px - pad) / Math.max(1, width - 2 * pad)) * (n - 1)), 0, n - 1);
      mark.setAttribute("cx", String(round(points[index][0]))); mark.setAttribute("cy", String(round(points[index][1]))); mark.classList.add("is-shown");
      tip.show(event.clientX, event.clientY, index === shown ? null : panel => {
        if (o.x?.[index] !== undefined) tipTitle(panel, String(o.x[index]));
        tipRow(panel, { color, label: o.seriesLabel ?? "", value: (o.format || (value => formatNumber(value, { compact: false })))(values[index]) });
      });
      shown = index;
    });
    hit.addEventListener("pointerleave", () => { mark.classList.remove("is-shown"); tip.hide(); shown = -1; });
  }
  return chart.api;
}

// --- Line chart -----------------------------------------------------------------------------------------------------
function lineChart(parent, options = {}) {
  const chart = frame(parent, "line", { area: false, endLabels: "auto", ...options }, { draw, fallback: 220, focusable: true, changed: next => { if ("series" in next || "legend" in next) keys(); } });
  const { root, plot, tip } = chart;
  const keys = seriesKeys(chart, "line");
  keys();
  const valueText = value => (chart.options.format || chart.options.yFormat || (v => formatNumber(v, { compact: false })))(value);
  function draw() {
    const o = chart.options, { width, height } = chart, measure = measurer(root);
    const all = o.series || [], series = all.filter(item => !chart.hidden.has(item.id));
    const n = Math.max(o.x?.length || 0, ...all.map(item => item.values?.length || 0));
    plot.replaceChildren(); chart.layout = null;
    const layer = svg(plot, "svg", { width, height, viewBox: `0 0 ${width} ${height}` }, "orbit-ui-chart-svg");
    if (!n || !series.length) { empty(plot); return; }
    const values = series.map(item => Array.from({ length: n }, (_, index) => num(item.values?.[index])));
    const flat = values.flat(), min = Math.min(0, ...flat), max = Math.max(0, ...flat);
    const ends = o.endLabels !== false && o.endLabels !== "none" && series.length <= 4 && (o.endLabels === true || o.endLabels === "always" || width >= 360);
    const room = ends ? Math.min(width * 0.22, Math.max(...series.map(item => measure(item.label ?? "", 11.5)))) : 0;
    const axis = axes(chart, layer, { count: n, min, max, whole: flat.every(Number.isInteger), band: false, endRoom: ends ? room + 18 : 8, labels: (o.x || []).map(String), xTicks: o.xTicks, yFormat: o.yFormat });
    const points = values.map(list => list.map((value, index) => [axis.x(index), axis.y(value)]));
    if (Number.isInteger(o.selected) && o.selected >= 0 && o.selected < n) svg(layer, "line", { x1: Math.round(axis.x(o.selected)) + 0.5, x2: Math.round(axis.x(o.selected)) + 0.5, y1: axis.top, y2: axis.bottom }, "orbit-ui-chart-selected");
    const defs = svg(layer, "defs");
    series.forEach((item, k) => {
      const color = item.color || "var(--orbit-ui-data-accent)";
      if (o.area) {
        const id = `orbit-ui-chart-${chart.uid}-wash-${k}`, gradient = svg(defs, "linearGradient", { id, x1: 0, y1: 0, x2: 0, y2: 1 });
        svg(gradient, "stop", { offset: 0 }).style.cssText = `stop-color: ${color}; stop-opacity: ${series.length > 1 ? 0.1 : 0.18}`;
        svg(gradient, "stop", { offset: 1 }).style.cssText = `stop-color: ${color}; stop-opacity: 0`;
        svg(layer, "path", { d: `${curve(points[k])}L${round(points[k][n - 1][0])},${round(axis.zero)}L${round(points[k][0][0])},${round(axis.zero)}Z`, fill: `url(#${id})` }, "orbit-ui-chart-area");
      }
      svg(layer, "path", { d: curve(points[k]) }, `orbit-ui-chart-line${item.dashed ? " is-dashed" : ""}`).style.stroke = color;
    });
    series.forEach((item, k) => dot(layer, points[k][n - 1][0], points[k][n - 1][1], item.color || "var(--orbit-ui-data-accent)"));
    // Labels at the line ends, 13px apart at least; one moved off its line gets a leader to it.
    if (ends) {
      const items = series.map((item, k) => ({ item, x: points[k][n - 1][0], y: points[k][n - 1][1] })).sort((a, b) => a.y - b.y);
      let at = -Infinity;
      for (const entry of items) { entry.ly = Math.max(axis.top, entry.y, at + 13); at = entry.ly; }
      let floor = axis.bottom;
      for (const entry of [...items].reverse()) { entry.ly = Math.max(axis.top, Math.min(entry.ly, floor)); floor = entry.ly - 13; }
      for (const entry of items) {
        if (Math.abs(entry.ly - entry.y) > 2) svg(layer, "path", { d: `M${round(entry.x + 6)},${round(entry.y)}L${round(entry.x + 12)},${round(entry.ly)}` }, "orbit-ui-chart-leader");
        label(layer, entry.x + 14, entry.ly, truncate(measure, entry.item.label, room, 11.5), "orbit-ui-chart-end", "start", ".32em");
      }
    }
    const cross = svg(layer, "line", { x1: 0, x2: 0, y1: axis.top, y2: axis.bottom }, "orbit-ui-chart-crosshair");
    const marks = series.map(item => dot(layer, 0, 0, item.color || "var(--orbit-ui-data-accent)", "is-hover"));
    const hit = svg(layer, "rect", { x: Math.max(0, axis.left - 6), y: 0, width: axis.right - axis.left + 12, height: axis.bottom + 4 }, "orbit-ui-chart-hit");
    chart.layout = { n, axis, series, values, points, cross, marks, shown: -1 };
    const nearest = event => { const [px] = pointerIn(chart, event); return clamp(Math.round(((px - axis.left) / Math.max(1, axis.right - axis.left)) * (n - 1)), 0, n - 1); };
    hit.addEventListener("pointermove", event => {
      if (chart.active !== null && docOf(root).activeElement !== root) chart.active = null;
      show(nearest(event), event.clientX, event.clientY);
    });
    hit.addEventListener("pointerleave", () => { if (chart.active === null) clear(); else show(chart.active); });
    hit.addEventListener("click", event => o.onPick?.(nearest(event)));
  }
  function show(index, clientX, clientY) {
    const layout = chart.layout;
    if (!layout) return;
    const { axis, series, values, points, cross, marks } = layout, at = Math.round(axis.x(index)) + 0.5;
    cross.setAttribute("x1", String(at)); cross.setAttribute("x2", String(at)); cross.classList.add("is-shown");
    marks.forEach((mark, k) => { mark.setAttribute("cx", String(round(points[k][index][0]))); mark.setAttribute("cy", String(round(points[k][index][1]))); mark.classList.add("is-shown"); });
    if (clientX === undefined) [clientX, clientY] = screen(chart, axis.x(index), Math.min(...points.map(list => list[index][1])));
    tip.show(clientX, clientY, index === layout.shown ? null : panel => {
      tipTitle(panel, chart.options.tipTitle ? chart.options.tipTitle(index) : String(chart.options.x?.[index] ?? ""));
      series.forEach((item, k) => tipRow(panel, { color: item.color || "var(--orbit-ui-data-accent)", shape: item.dashed ? "dash" : "line", label: item.label ?? "", value: valueText(values[k][index]) }));
    });
    layout.shown = index;
  }
  function clear() {
    const layout = chart.layout;
    tip.hide();
    if (!layout) return;
    layout.cross.classList.remove("is-shown");
    for (const mark of layout.marks) mark.classList.remove("is-shown");
    layout.shown = -1;
  }
  keyboard(chart, { steps: { ArrowLeft: -1, ArrowRight: 1 }, count: () => chart.layout?.n || 0, start: () => (Number.isInteger(chart.options.selected) ? chart.options.selected : (chart.layout?.n || 1) - 1),
    show: index => show(index), pick: index => chart.options.onPick?.(index), clear });
  return chart.api;
}

// --- Column chart ---------------------------------------------------------------------------------------------------
function columnChart(parent, options = {}) {
  const chart = frame(parent, "columns", { stacked: true, ...options }, { draw, fallback: 220, focusable: true, changed: next => { if ("series" in next || "legend" in next) keys(); } });
  const { root, plot, tip } = chart;
  const keys = seriesKeys(chart, "square");
  keys();
  const valueText = value => (chart.options.format || chart.options.yFormat || (v => formatNumber(v, { compact: false })))(value);
  // A column's outline: square at the foot, the top corners rounded by `r` (the data end).
  const column = (x, y, w, h, r) => {
    const radius = Math.min(r, w / 2, h);
    return `M${round(x)},${round(y + h)}V${round(y + radius)}Q${round(x)},${round(y)} ${round(x + radius)},${round(y)}H${round(x + w - radius)}Q${round(x + w)},${round(y)} ${round(x + w)},${round(y + radius)}V${round(y + h)}Z`;
  };
  function draw() {
    const o = chart.options, { width, height } = chart;
    const all = o.series || [], series = all.filter(item => !chart.hidden.has(item.id));
    const n = Math.max(o.x?.length || 0, ...all.map(item => item.values?.length || 0));
    plot.replaceChildren(); chart.layout = null;
    const layer = svg(plot, "svg", { width, height, viewBox: `0 0 ${width} ${height}` }, "orbit-ui-chart-svg");
    if (!n || !series.length) { empty(plot); return; }
    const values = series.map(item => Array.from({ length: n }, (_, index) => Math.max(0, num(item.values?.[index]))));
    const totals = Array.from({ length: n }, (_, index) => values.reduce((sum, list) => sum + list[index], 0));
    const stacked = o.stacked !== false, flat = values.flat(), max = stacked ? Math.max(0, ...totals) : Math.max(0, ...flat);
    const axis = axes(chart, layer, { count: n, max, whole: flat.every(Number.isInteger), band: true, endRoom: 4, labels: (o.x || []).map(String), xTicks: o.xTicks, yFormat: o.yFormat });
    const band = (axis.right - axis.left) / n;
    const bands = svg(layer, "g", {}, "orbit-ui-chart-bands");
    const hover = svg(bands, "rect", { y: axis.top - 4, height: axis.bottom - axis.top + 4, width: band, rx: 4 }, "orbit-ui-chart-band");
    if (Number.isInteger(o.selected) && o.selected >= 0 && o.selected < n) svg(bands, "rect", { x: axis.left + o.selected * band, y: axis.top - 4, height: axis.bottom - axis.top + 4, width: band, rx: 4 }, "orbit-ui-chart-band is-selected");
    const marks = svg(layer, "g", {}, "orbit-ui-chart-columns");
    // Columns at most 24px wide; neighbours that would touch keep a 2px gap, and so do the parts of a stack.
    const gap = 2;
    for (let index = 0; index < n; index++) {
      if (stacked) {
        const wide = clamp(band * 0.62, 1, 24), x = axis.x(index) - wide / 2;
        let base = 0, last = -1;
        values.forEach((list, k) => { if (list[index] > 0) last = k; });
        values.forEach((list, k) => {
          const value = list[index];
          if (!(value > 0)) return;
          const y0 = axis.y(base), y1 = axis.y(base + value), lift = base > 0 ? gap : 0;
          base += value;
          const high = Math.max(1, y0 - y1 - lift);
          svg(marks, "path", { d: column(x, y0 - lift - high, wide, high, k === last ? 4 : 0) }, "orbit-ui-chart-column").style.fill = series[k].color || "var(--orbit-ui-data-accent)";
        });
      } else {
        const count = series.length, wide = clamp((band * 0.8 - gap * (count - 1)) / count, 1, 24), start = axis.x(index) - (wide * count + gap * (count - 1)) / 2;
        values.forEach((list, k) => {
          const value = list[index];
          if (!(value > 0)) return;
          const high = Math.max(1, axis.bottom - axis.y(value));
          svg(marks, "path", { d: column(start + k * (wide + gap), axis.bottom - high, wide, high, 4) }, "orbit-ui-chart-column").style.fill = series[k].color || "var(--orbit-ui-data-accent)";
        });
      }
    }
    const hit = svg(layer, "rect", { x: axis.left, y: 0, width: axis.right - axis.left, height: axis.bottom + 4 }, "orbit-ui-chart-hit");
    chart.layout = { n, axis, band, series, values, totals, hover, shown: -1 };
    const nearest = event => { const [px] = pointerIn(chart, event); return clamp(Math.floor((px - axis.left) / band), 0, n - 1); };
    hit.addEventListener("pointermove", event => {
      if (chart.active !== null && docOf(root).activeElement !== root) chart.active = null;
      show(nearest(event), event.clientX, event.clientY);
    });
    hit.addEventListener("pointerleave", () => { if (chart.active === null) clear(); else show(chart.active); });
    hit.addEventListener("click", event => o.onPick?.(nearest(event)));
  }
  function show(index, clientX, clientY) {
    const layout = chart.layout;
    if (!layout) return;
    const { axis, band, series, values, totals, hover } = layout;
    hover.setAttribute("x", String(round(axis.left + index * band))); hover.classList.add("is-shown");
    if (clientX === undefined) [clientX, clientY] = screen(chart, axis.x(index), axis.y(chart.options.stacked === false ? Math.max(...values.map(list => list[index])) : totals[index]));
    tip.show(clientX, clientY, index === layout.shown ? null : panel => {
      tipTitle(panel, chart.options.tipTitle ? chart.options.tipTitle(index) : String(chart.options.x?.[index] ?? ""));
      series.forEach((item, k) => tipRow(panel, { color: item.color || "var(--orbit-ui-data-accent)", shape: "square", label: item.label ?? "", value: valueText(values[k][index]) }));
      if (chart.options.stacked !== false && series.length > 1) tipRow(panel, { label: t("Total"), value: valueText(totals[index]) }).classList.add("is-total");
    });
    layout.shown = index;
  }
  function clear() {
    tip.hide();
    if (!chart.layout) return;
    chart.layout.hover.classList.remove("is-shown");
    chart.layout.shown = -1;
  }
  keyboard(chart, { steps: { ArrowLeft: -1, ArrowRight: 1 }, count: () => chart.layout?.n || 0, start: () => (Number.isInteger(chart.options.selected) ? chart.options.selected : (chart.layout?.n || 1) - 1),
    show: index => show(index), pick: index => chart.options.onPick?.(index), clear });
  return chart.api;
}

// --- Calendar heatmap -----------------------------------------------------------------------------------------------
// GitHub's contribution graph: a column per week (Monday on top, or Sunday with weekStart 0), a cell per day in five
// steps of one hue (--orbit-ui-heat-0 … -4; a day the data does not know is fainter still), months above, three
// weekdays at the left and "Less ▢▢▢▢▢ More" below. weeks "fit" shows every week the data covers at the largest cell
// (10–14px, 3px gaps) the width and height allow, and as many whole weeks as fit when they do not all fit; a smaller
// tile gets smaller cells. weeks "fill" makes the cells as large as the height allows, up to `cell` (18px by default),
// and shows as many whole weeks as the width holds at that size (a year at most). Days after `end` (today by default)
// are not drawn. Arrows walk the days (←/→ a week, ↑/↓ a day), Enter picks one.
function calendarHeatmap(parent, options = {}) {
  const chart = frame(parent, "heatmap", { weeks: "fit", weekStart: 1, ...options }, { draw, fallback: 150, focusable: true });
  const { root, plot, tip } = chart;
  function draw() {
    const o = chart.options, { width } = chart, measure = measurer(root), height = chart.height - 22;
    plot.replaceChildren(); chart.layout = null;
    const values = new Map();
    for (const item of o.days || []) if (item && item.day) values.set(String(item.day), num(item.value));
    const end = parseDay(o.end || dayKey(new Date())), sunday = Number(o.weekStart) === 0;
    const rowOf = date => (sunday ? date.getDay() : mondayIndex(date));
    const names = weekdayNames(o.labels?.weekdays), nameOf = row => names[sunday ? (row + 6) % 7 : row];
    const shownRows = sunday ? [1, 3, 5] : [0, 2, 4];
    const side = Math.ceil(Math.max(...shownRows.map(row => measure(nameOf(row), 10.5)))) + 8, top = 17, room = Math.max(0, width - side);
    const lastStart = addDays(end, -rowOf(end));
    const keysKnown = [...values.keys()].filter(key => parseDay(key) <= end).sort();
    const firstKnown = keysKnown.length ? parseDay(keysKnown[0]) : end;
    const spanned = Math.max(1, Math.round((lastStart - addDays(firstKnown, -rowOf(firstKnown))) / 86400000 / 7) + 1);
    let gap = 3, cell, weeks;
    const tallest = Math.floor((height - top + gap) / 7) - gap;
    if (num(o.weeks) > 0) {
      weeks = Math.round(num(o.weeks));
      cell = clamp(Math.min(Math.floor((room + gap) / weeks) - gap, tallest), 6, 16);
    } else if (o.weeks === "fill") {
      // The cells as large as the height allows (at most `cell`), then as many whole weeks as the width holds.
      cell = clamp(tallest, 6, clamp(num(o.cell) || 18, 6, 32));
      if (cell < 10) gap = 2;
      weeks = clamp(Math.floor((room + gap) / (cell + gap)), 1, 53);
    } else {
      cell = clamp(Math.min(14, tallest, Math.floor((room + gap) / spanned) - gap), 10, 14);
      if (tallest < 10) { gap = 2; cell = Math.max(6, Math.floor((height - top + gap) / 7) - gap); }
      weeks = clamp(Math.floor((room + gap) / (cell + gap)), 1, 53);
    }
    if (gap === 3 && cell < 10) gap = 2;
    const pitch = cell + gap, gridWidth = side + weeks * pitch - gap, gridHeight = top + 7 * pitch - gap;
    const layer = svg(plot, "svg", { width: gridWidth, height: gridHeight, viewBox: `0 0 ${gridWidth} ${gridHeight}` }, "orbit-ui-chart-svg mod-static");
    const first = addDays(lastStart, -(weeks - 1) * 7), firstKey = dayKey(first), endKey = dayKey(end);
    const windowValues = [];
    for (const [key, value] of values) if (key >= firstKey && key <= endKey) windowValues.push(value);
    const thresholds = Array.isArray(o.thresholds) ? o.thresholds : levelsOf(windowValues);
    const cells = [], cellsByKey = new Map();
    const group = svg(layer, "g", {}, "orbit-ui-heat-cells");
    for (let col = 0; col < weeks; col++) {
      for (let row = 0; row < 7; row++) {
        const date = addDays(first, col * 7 + row);
        if (date > end) continue;
        const key = dayKey(date), known = values.has(key), value = known ? values.get(key) : null, level = known ? levelOf(value, thresholds) : -1;
        const x = side + col * pitch, y = top + row * pitch;
        const rect = svg(group, "rect", { x, y, width: cell, height: cell, rx: cell >= 10 ? 2 : 1.5 }, "orbit-ui-heat-cell");
        rect.dataset.level = level < 0 ? "none" : String(level); rect.dataset.day = key;
        const entry = { key, date, col, row, x, y, value, level, rect, index: cells.length };
        cells.push(entry); cellsByKey.set(key, entry);
      }
    }
    // Months: above the first column that starts in a new month; a label with no room gives way, except that the
    // leftmost (a month already under way) yields to the next.
    const months = Array.isArray(o.labels?.months) && o.labels.months.length === 12 ? o.labels.months : Array.from({ length: 12 }, (_, month) => dateText(new Date(2024, month, 1, 12), { month: "short" }));
    const placed = [];
    for (let col = 0; col < weeks; col++) {
      const date = addDays(first, col * 7), month = date.getMonth();
      if (col && addDays(first, (col - 1) * 7).getMonth() === month) continue;
      const text = months[month], x = side + col * pitch, wide = measure(text, 10.5);
      const previous = placed.at(-1);
      if (previous && previous.x + previous.wide + 6 > x) { if (previous.col === 0) placed.pop(); else continue; }
      if (x + wide > gridWidth + 2) continue;
      placed.push({ col, x, wide, text });
    }
    for (const item of placed) label(layer, item.x, 10, item.text, "orbit-ui-chart-tick mod-heat");
    for (const row of shownRows) label(layer, 0, top + row * pitch + cell / 2, nameOf(row), "orbit-ui-chart-tick mod-heat", "start", ".32em");
    if (o.selected && cellsByKey.has(String(o.selected))) {
      const picked = cellsByKey.get(String(o.selected));
      svg(layer, "rect", { x: picked.x - 1.5, y: picked.y - 1.5, width: cell + 3, height: cell + 3, rx: 3.5 }, "orbit-ui-heat-ring is-selected");
    }
    const ring = svg(layer, "rect", { width: cell + 3, height: cell + 3, rx: 3.5 }, "orbit-ui-heat-ring");
    const hit = svg(layer, "rect", { x: side - gap / 2, y: top - gap / 2, width: weeks * pitch, height: 7 * pitch }, "orbit-ui-chart-hit");
    // The scale right under the grid, at its right edge.
    const foot = el(plot, "div", "orbit-ui-heat-foot");
    foot.setAttribute("aria-hidden", "true");
    foot.style.width = `${gridWidth}px`; foot.style.setProperty("--orbit-ui-heat-cell", `${Math.min(cell, 11)}px`);
    el(foot, "span", "orbit-ui-heat-word", o.labels?.less ?? t("Less"));
    for (let level = 0; level <= 4; level++) el(foot, "span", "orbit-ui-heat-swatch").dataset.level = String(level);
    el(foot, "span", "orbit-ui-heat-word", o.labels?.more ?? t("More"));
    chart.layout = { cells, cellsByKey, ring, cell, side, top, pitch, weeks, first, layer, shown: -1 };
    // The grid sits centred in a taller plot: the pointer is measured against the drawing itself.
    const at = event => {
      const box = layer.getBoundingClientRect(), px = event.clientX - box.left, py = event.clientY - box.top;
      const col = Math.floor((px - side + gap / 2) / pitch), row = Math.floor((py - top + gap / 2) / pitch);
      return col < 0 || col >= weeks || row < 0 || row > 6 ? null : cellsByKey.get(dayKey(addDays(first, col * 7 + row))) || null;
    };
    hit.addEventListener("pointermove", event => {
      if (chart.active !== null && docOf(root).activeElement !== root) chart.active = null;
      const entry = at(event);
      if (entry) show(entry.index, event.clientX, event.clientY);
      else if (chart.active === null) clear();
      else show(chart.active);
    });
    hit.addEventListener("pointerleave", () => { if (chart.active === null) clear(); else show(chart.active); });
    hit.addEventListener("click", event => { const entry = at(event); if (entry) o.onPick?.(entry.key); });
  }
  function show(index, clientX, clientY) {
    const layout = chart.layout, entry = layout?.cells[index];
    if (!entry) return;
    layout.ring.setAttribute("x", String(entry.x - 1.5)); layout.ring.setAttribute("y", String(entry.y - 1.5)); layout.ring.classList.add("is-shown");
    if (clientX === undefined) { const box = layout.layer.getBoundingClientRect(); [clientX, clientY] = [box.left + entry.x + layout.cell, box.top + entry.y + layout.cell]; }
    const o = chart.options;
    tip.show(clientX, clientY, index === layout.shown ? null : panel => {
      tipTitle(panel, dateText(entry.date, { year: "numeric", month: "short", day: "numeric", weekday: "short" }));
      if (entry.value === null) { tipRow(panel, { label: t("No data"), value: "" }); return; }
      const rows = o.tip ? o.tip(entry.key, entry.value) : null;
      if (typeof rows === "string") tipRow(panel, { label: rows, value: "" });
      else if (Array.isArray(rows)) for (const item of rows) tipRow(panel, { color: item.color, shape: item.shape || "square", label: item.label ?? "", value: item.value ?? "" });
      else tipRow(panel, { color: winOf(root).getComputedStyle(entry.rect).fill, shape: "square", label: "", value: (o.format || (value => formatNumber(value, { compact: false })))(entry.value) });
    });
    layout.shown = index;
  }
  function clear() {
    tip.hide();
    if (!chart.layout) return;
    chart.layout.ring.classList.remove("is-shown");
    chart.layout.shown = -1;
  }
  keyboard(chart, { steps: { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }, count: () => chart.layout?.cells.length || 0,
    start: () => chart.layout?.cellsByKey.get(String(chart.options.selected))?.index ?? (chart.layout?.cells.length || 1) - 1,
    show: index => show(index), pick: index => chart.options.onPick?.(chart.layout?.cells[index]?.key), clear });
  // The cells are in date order, so a step of 7 is a week.
  return chart.api;
}

// --- Punch card -----------------------------------------------------------------------------------------------------
// When things happen across the week: seven rows (Monday first) of 24 hours, a dot per hour whose area grows with the
// count, in one hue; an empty hour is a faint point, so the grid stays readable. Arrows walk the hours.
function punchCard(parent, options = {}) {
  const chart = frame(parent, "punch", options, { draw, fallback: 200, focusable: true });
  const { root, plot, tip } = chart;
  const hourText = hour => { const hours = chart.options.labels?.hours; return Array.isArray(hours) ? String(hours[hour] ?? hour) : typeof hours === "function" ? String(hours(hour)) : String(hour); };
  function draw() {
    const o = chart.options, { width, height } = chart, measure = measurer(root);
    plot.replaceChildren(); chart.layout = null;
    const matrix = Array.from({ length: 7 }, (_, day) => Array.from({ length: 24 }, (_, hour) => Math.max(0, num(o.matrix?.[day]?.[hour]))));
    const max = Math.max(0, ...matrix.flat()), names = weekdayNames(o.labels?.weekdays);
    const side = Math.ceil(Math.max(...names.map(name => measure(name, 11)))) + 10, bottom = 18;
    const px = (width - side) / 24, py = (height - bottom) / 7, reach = Math.max(2, Math.min(px, py) / 2 - 1.5);
    const layer = svg(plot, "svg", { width, height, viewBox: `0 0 ${width} ${height}` }, "orbit-ui-chart-svg");
    const grid = svg(layer, "g", {}, "orbit-ui-chart-grid");
    const every = py >= 13 ? 1 : 2;
    names.forEach((name, day) => { if (day % every === 0) label(grid, 0, (day + 0.5) * py, name, "orbit-ui-chart-tick", "start", ".32em"); });
    const widest = measure(hourText(23), 11) + 8, step = [1, 2, 3, 4, 6, 12].find(size => size * px >= widest) || 12;
    for (let hour = 0; hour < 24; hour += step) label(grid, side + (hour + 0.5) * px, height - 4, hourText(hour), "orbit-ui-chart-tick mod-x", "middle");
    const dots = svg(layer, "g", {}, "orbit-ui-punch-dots");
    if (o.color) dots.style.setProperty("--orbit-ui-punch", o.color);
    const cells = [];
    for (let day = 0; day < 7; day++) for (let hour = 0; hour < 24; hour++) {
      const value = matrix[day][hour], share = max ? Math.sqrt(value / max) : 0, x = side + (hour + 0.5) * px, y = (day + 0.5) * py;
      const node = svg(dots, "circle", { cx: x, cy: y, r: value > 0 ? Math.max(1.75, share * reach) : 1.1 }, value > 0 ? "orbit-ui-punch-dot" : "orbit-ui-punch-dot is-empty");
      if (value > 0) node.style.opacity = String(round(0.45 + 0.55 * share));
      cells.push({ day, hour, value, x, y, r: value > 0 ? Math.max(1.75, share * reach) : 1.1 });
    }
    const ring = svg(layer, "circle", { r: 0 }, "orbit-ui-punch-ring");
    const hit = svg(layer, "rect", { x: side, y: 0, width: width - side, height: height - bottom }, "orbit-ui-chart-hit");
    chart.layout = { cells, ring, px, py, side, names, shown: -1 };
    const at = event => { const [x, y] = pointerIn(chart, event); return clamp(Math.floor(y / py), 0, 6) * 24 + clamp(Math.floor((x - side) / px), 0, 23); };
    hit.addEventListener("pointermove", event => {
      if (chart.active !== null && docOf(root).activeElement !== root) chart.active = null;
      show(at(event), event.clientX, event.clientY);
    });
    hit.addEventListener("pointerleave", () => { if (chart.active === null) clear(); else show(chart.active); });
  }
  function show(index, clientX, clientY) {
    const layout = chart.layout, entry = layout?.cells[index];
    if (!entry) return;
    layout.ring.setAttribute("cx", String(round(entry.x))); layout.ring.setAttribute("cy", String(round(entry.y))); layout.ring.setAttribute("r", String(round(Math.max(entry.r + 2.5, 5)))); layout.ring.classList.add("is-shown");
    if (clientX === undefined) [clientX, clientY] = screen(chart, entry.x, entry.y);
    const hh = hour => String(hour).padStart(2, "0");
    tip.show(clientX, clientY, index === layout.shown ? null : panel => {
      tipTitle(panel, `${weekdayNames(chart.options.labels?.weekdays)[entry.day]} ${hh(entry.hour)}:00–${hh(entry.hour + 1)}:00`);
      tipRow(panel, { color: chart.options.color || "var(--orbit-ui-data-accent)", shape: "dot", label: "", value: (chart.options.format || (value => formatNumber(value, { compact: false })))(entry.value) });
    });
    layout.shown = index;
  }
  function clear() {
    tip.hide();
    if (!chart.layout) return;
    chart.layout.ring.classList.remove("is-shown");
    chart.layout.shown = -1;
  }
  keyboard(chart, { steps: { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -24, ArrowDown: 24 }, count: () => chart.layout?.cells.length || 0, start: () => {
    const cells = chart.layout?.cells || [];
    return cells.reduce((best, entry, index) => (entry.value > (cells[best]?.value ?? -1) ? index : best), 0);
  }, show: index => show(index), pick: () => {}, clear });
  return chart.api;
}

// --- Network --------------------------------------------------------------------------------------------------------
// A ring of nodes in the order given (one node sits in the middle), each as large as sqrt(value) allows, its label
// outside the ring; links curve towards the centre, wider and stronger with their value, in a neutral ink. Hovering or
// focusing a node dims what does not touch it, tints its links in its colour and lists its strongest links; a link's
// tooltip lists its parts. An `icon` (an element the caller draws) sits inside its node, over the SVG.
function network(parent, options = {}) {
  const chart = frame(parent, "network", options, { draw, fallback: 260, focusable: true });
  const { root, plot, tip } = chart;
  const valueText = value => (chart.options.format || (v => formatNumber(v, { compact: false })))(value);
  function draw() {
    const o = chart.options, { width, height } = chart, measure = measurer(root);
    for (const node of plot.querySelectorAll(".orbit-ui-net-icon")) node.replaceChildren();
    plot.replaceChildren(); chart.layout = null;
    const nodes = (o.nodes || []).filter(node => node && node.id !== undefined && node.id !== null).map((node, index) => ({ ...node, index }));
    if (!nodes.length) { empty(plot); return; }
    const byId = new Map(nodes.map(node => [node.id, node]));
    const links = (o.links || []).filter(link => byId.has(link.source) && byId.has(link.target) && link.source !== link.target && num(link.value) > 0)
      .map(link => ({ ...link, value: num(link.value), a: byId.get(link.source), b: byId.get(link.target) }));
    const topNode = Math.max(0, ...nodes.map(node => num(node.value))) || 1, topLink = Math.max(0, ...links.map(link => link.value)) || 1;
    const withIcons = nodes.some(node => node.icon?.nodeType === 1);
    const largest = clamp(Math.min(width, height) * 0.07, 12, 22), smallest = withIcons ? 11 : 5;
    const size = 11.5, longest = clamp(width * 0.24, 48, 120), count = nodes.length, cx = width / 2, cy = height / 2;
    for (const node of nodes) {
      node.r = smallest + (largest - smallest) * Math.sqrt(Math.max(0, num(node.value)) / topNode);
      node.text = truncate(measure, node.label ?? String(node.id), longest, size, 500);
      node.wide = measure(node.text, size, 500);
      node.angle = count === 1 ? 0 : -Math.PI / 2 + (2 * Math.PI * node.index) / count;
    }
    // The ring: as large as keeps every node and its label inside the plot.
    let ring = count === 1 ? 0 : Math.min(cx, cy) - largest;
    for (const node of count === 1 ? [] : nodes) {
      const c = Math.cos(node.angle), s = Math.sin(node.angle), pad = node.r + 6;
      if (c > 0.3) ring = Math.min(ring, (width - 4 - cx - pad - node.wide) / c);
      else if (c < -0.3) ring = Math.min(ring, (cx - 4 - pad - node.wide) / -c);
      else if (Math.abs(c) > 0.01) ring = Math.min(ring, (cx - 4 - node.wide / 2) / Math.abs(c));
      if (Math.abs(c) <= 0.3 && s > 0) ring = Math.min(ring, (height - 4 - cy - pad - 13) / s);
      else if (Math.abs(c) <= 0.3 && s < 0) ring = Math.min(ring, (cy - 4 - pad - 13) / -s);
      else if (Math.abs(s) > 0.01) ring = Math.min(ring, (s > 0 ? height - 4 - cy - node.r : cy - 4 - node.r) / Math.abs(s));
    }
    ring = Math.max(ring, count === 1 ? 0 : 16);
    for (const node of nodes) { node.x = cx + ring * Math.cos(node.angle); node.y = cy + ring * Math.sin(node.angle); }
    const layer = svg(plot, "svg", { width, height, viewBox: `0 0 ${width} ${height}` }, "orbit-ui-chart-svg");
    const linkGroup = svg(layer, "g", {}, "orbit-ui-net-links"), hitGroup = svg(layer, "g", {}, "orbit-ui-net-hits");
    for (const link of links.sort((p, q) => p.value - q.value)) {
      const mx = (link.a.x + link.b.x) / 2, my = (link.a.y + link.b.y) / 2, qx = mx + (cx - mx) * 0.45, qy = my + (cy - my) * 0.45;
      const d = `M${round(link.a.x)},${round(link.a.y)}Q${round(qx)},${round(qy)} ${round(link.b.x)},${round(link.b.y)}`, share = link.value / topLink;
      link.path = svg(linkGroup, "path", { d }, "orbit-ui-net-link");
      link.path.style.strokeWidth = `${round(1 + 4.5 * Math.sqrt(share))}px`;
      link.path.style.setProperty("--orbit-ui-net-alpha", String(round(0.16 + 0.44 * share)));
      const hit = svg(hitGroup, "path", { d }, "orbit-ui-net-hit");
      hit.addEventListener("pointermove", event => {
        if (chart.active !== null && docOf(root).activeElement !== root) chart.active = null;
        showLink(link, event.clientX, event.clientY);
      });
      hit.addEventListener("pointerleave", () => { if (chart.active === null) clear(); else showNode(nodes[chart.active]); });
    }
    const nodeGroup = svg(layer, "g", {}, "orbit-ui-net-nodes"), overlay = el(plot, "div", "orbit-ui-net-icons");
    for (const node of nodes) {
      const group = svg(nodeGroup, "g", {}, "orbit-ui-net-node");
      group.dataset.id = String(node.id);
      if (String(node.id) === String(o.selected)) svg(group, "circle", { cx: node.x, cy: node.y, r: node.r + 4 }, "orbit-ui-net-selected");
      svg(group, "circle", { cx: node.x, cy: node.y, r: node.r }, "orbit-ui-net-dot").style.fill = node.color || "var(--orbit-ui-data-accent)";
      const c = Math.cos(node.angle), s = Math.sin(node.angle), pad = node.r + 6;
      const [lx, ly, anchor] = count === 1 ? [node.x, node.y + node.r + 14, "middle"] : c > 0.3 ? [node.x + pad, node.y, "start"] : c < -0.3 ? [node.x - pad, node.y, "end"] : [node.x, s < 0 ? node.y - pad - 2 : node.y + pad + 4, "middle"];
      label(group, lx, ly, node.text, "orbit-ui-net-label", anchor, ".32em");
      svg(group, "circle", { cx: node.x, cy: node.y, r: Math.max(node.r + 4, 12) }, "orbit-ui-net-target");
      group.addEventListener("pointermove", event => {
        if (chart.active !== null && docOf(root).activeElement !== root) chart.active = null;
        showNode(node, event.clientX, event.clientY);
      });
      group.addEventListener("pointerleave", () => { if (chart.active === null) clear(); else showNode(nodes[chart.active]); });
      group.addEventListener("click", () => o.onPick?.(node.id));
      if (node.icon?.nodeType === 1) {
        const box = el(overlay, "div", "orbit-ui-net-icon");
        box.dataset.id = String(node.id);
        box.style.cssText = `left: ${round(node.x - node.r)}px; top: ${round(node.y - node.r)}px; width: ${round(node.r * 2)}px; height: ${round(node.r * 2)}px;`;
        box.appendChild(node.icon);
      }
    }
    chart.layout = { nodes, links, layer, overlay, shown: null };
    if (o.selected !== undefined && o.selected !== null && byId.has(o.selected)) emphasise(byId.get(o.selected), "is-picked");
  }
  // Marks a node, its links and its neighbours; everything else dims (the stylesheet reads the classes).
  function emphasise(node, mode = "is-focus") {
    const { layer, overlay, links } = chart.layout;
    layer.classList.add(mode); overlay.classList.add(mode);
    const near = new Set([String(node.id)]);
    for (const link of links) {
      const on = link.a === node || link.b === node;
      link.path.classList.toggle(`${mode}-on`, on);
      if (on) { near.add(String(link.a.id)); near.add(String(link.b.id)); link.path.style.setProperty(mode === "is-focus" ? "--orbit-ui-net-focus" : "--orbit-ui-net-pick", node.color || "var(--orbit-ui-data-accent)"); }
    }
    for (const group of [...layer.querySelectorAll(".orbit-ui-net-node"), ...overlay.children]) group.classList.toggle(`${mode}-near`, near.has(group.dataset.id));
  }
  function showNode(node, clientX, clientY) {
    const layout = chart.layout;
    if (!layout) return;
    if (layout.shown !== node) { clear(false); emphasise(node); }
    if (clientX === undefined) [clientX, clientY] = screen(chart, node.x + node.r, node.y);
    const strongest = layout.links.filter(link => link.a === node || link.b === node).sort((p, q) => q.value - p.value).slice(0, 4);
    tip.show(clientX, clientY, layout.shown === node ? null : panel => {
      tipTitle(panel, node.label ?? String(node.id));
      tipRow(panel, { color: node.color || "var(--orbit-ui-data-accent)", shape: "dot", label: t("Total"), value: valueText(num(node.value)) });
      for (const link of strongest) { const other = link.a === node ? link.b : link.a; tipRow(panel, { color: other.color, shape: "line", label: other.label ?? String(other.id), value: valueText(link.value) }); }
    });
    layout.shown = node;
  }
  function showLink(link, clientX, clientY) {
    const layout = chart.layout;
    if (!layout) return;
    if (layout.shown !== link) {
      clear(false);
      layout.layer.classList.add("is-focus"); layout.overlay.classList.add("is-focus");
      link.path.classList.add("is-focus-on"); link.path.style.setProperty("--orbit-ui-net-focus", "var(--text-muted)");
      for (const group of [...layout.layer.querySelectorAll(".orbit-ui-net-node"), ...layout.overlay.children]) group.classList.toggle("is-focus-near", group.dataset.id === String(link.a.id) || group.dataset.id === String(link.b.id));
    }
    tip.show(clientX, clientY, layout.shown === link ? null : panel => {
      tipTitle(panel, `${link.a.label ?? link.a.id} ↔ ${link.b.label ?? link.b.id}`);
      const parts = Array.isArray(link.parts) ? link.parts.filter(part => num(part.value) > 0) : [];
      for (const part of parts) tipRow(panel, { label: part.label ?? "", value: valueText(num(part.value)) });
      tipRow(panel, { label: t("Total"), value: valueText(link.value) }).classList.toggle("is-total", parts.length > 0);
    });
    layout.shown = link;
  }
  function clear(hide = true) {
    if (hide) tip.hide();
    const layout = chart.layout;
    if (!layout) return;
    layout.layer.classList.remove("is-focus"); layout.overlay.classList.remove("is-focus");
    for (const node of [...layout.layer.querySelectorAll(".is-focus-on, .is-focus-near"), ...layout.overlay.querySelectorAll(".is-focus-near")]) node.classList.remove("is-focus-on", "is-focus-near");
    layout.shown = null;
  }
  keyboard(chart, { steps: { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }, count: () => chart.layout?.nodes.length || 0,
    start: () => Math.max(0, chart.layout?.nodes.findIndex(node => String(node.id) === String(chart.options.selected)) ?? 0),
    show: index => { const node = chart.layout?.nodes[index]; if (node) showNode(node); }, pick: index => chart.options.onPick?.(chart.layout?.nodes[index]?.id), clear: () => clear() });
  const destroy = chart.api.destroy;
  // The caller's icons leave with the chart, so nothing keeps them inside a removed element.
  chart.api.destroy = () => { for (const node of plot.querySelectorAll(".orbit-ui-net-icon")) node.replaceChildren(); destroy(); };
  return chart.api;
}

// --- Word cloud -----------------------------------------------------------------------------------------------------
// Words laid horizontally on an Archimedean spiral from the centre (an ellipse as wide as the plot), the most frequent
// first and largest (sqrt of the count between minSize and maxSize), boxes measured with a canvas so none overlap; the
// same words always land in the same places, and words with no room are left out (the table holds them all). One hue in
// three strengths by rank. With onPick each word is a button (one tab stop, arrows walk them by rank).
function wordCloud(parent, options = {}) {
  const chart = frame(parent, "cloud", { max: 60, minSize: 12, maxSize: 34, ...options }, { draw, fallback: 220, controls: options => typeof options.onPick === "function" || (Array.isArray(options.words) && options.words.length > 0) });
  const { root, plot, tip } = chart;
  let placementCache = null;
  function place(words, scale, measure) {
    const o = chart.options, { width, height } = chart, boxes = [], out = [], cx = width / 2, cy = height / 2;
    const stretch = Math.sqrt(clamp(width / Math.max(1, height), 0.5, 4)), top = num(words[0].value);
    words.forEach((word, rank) => {
      const tier = rank < words.length / 3 ? 1 : rank < (words.length * 2) / 3 ? 2 : 3, weight = tier === 1 ? 600 : tier === 2 ? 500 : 400;
      const size = Math.max(10, (num(o.minSize) + (num(o.maxSize) - num(o.minSize)) * Math.sqrt(num(word.value) / top)) * scale);
      const wide = Math.ceil(measure(word.text, size, weight)) + 8, high = Math.ceil(size * 1.22) + 2;
      for (let step = 0; step < 1600; step++) {
        const angle = step * 0.32 + rank * 0.7, reach = 2.4 * step * 0.32;
        if (reach > Math.max(width, height)) break;
        const x = cx + reach * Math.cos(angle) * stretch - wide / 2, y = cy + reach * Math.sin(angle) / stretch - high / 2;
        if (x < 0 || y < 0 || x + wide > width || y + high > height) continue;
        if (boxes.some(box => x < box.x + box.w && x + wide > box.x && y < box.y + box.h && y + high > box.y)) continue;
        boxes.push({ x, y, w: wide, h: high }); out.push({ word, rank, tier, size, weight, x, y, w: wide, h: high });
        break;
      }
    });
    return out;
  }
  function draw() {
    const o = chart.options, measure = measurer(root);
    plot.replaceChildren(); chart.layout = null;
    const words = (o.words || []).filter(word => word && String(word.text ?? "").trim() && num(word.value) > 0).map(word => ({ text: String(word.text), value: num(word.value) }))
      .sort((p, q) => q.value - p.value || p.text.localeCompare(q.text)).slice(0, Math.max(1, num(o.max) || 60));
    if (!words.length) { empty(plot); return; }
    const cacheKey = `${chart.width}x${chart.height}:${num(o.minSize)}:${num(o.maxSize)}:${words.map(w => `${w.text}\u0000${w.value}`).join("\u0001")}`;
    let placed;
    if (placementCache?.key === cacheKey) {
      placed = placementCache.placed;
    } else {
      // Shrink the type a step at a time until nearly every word finds a place.
      let scale = 1;
      placed = [];
      for (let attempt = 0; attempt < 6; attempt++) {
        placed = place(words, scale, measure);
        if (placed.length >= Math.ceil(words.length * 0.9)) break;
        scale *= 0.88;
      }
      placed = [...placed].sort((p, q) => p.rank - q.rank);
      placementCache = { key: cacheKey, placed };
    }
    const box = el(plot, "div", "orbit-ui-cloud");
    if (o.color) box.style.setProperty("--orbit-ui-cloud", o.color);
    const items = placed.map((item, index) => {
      const node = el(box, o.onPick ? "button" : "span", `orbit-ui-cloud-word is-tier-${item.tier}`, item.word.text);
      node.style.cssText = `left: ${round(item.x)}px; top: ${round(item.y)}px; width: ${item.w}px; height: ${item.h}px; font-size: ${round(item.size)}px; font-weight: ${item.weight};`;
      node.tabIndex = index ? -1 : 0;
      if (o.onPick) { node.type = "button"; node.addEventListener("click", () => o.onPick(item.word.text)); }
      const describe = (x, y) => tip.show(x, y, panel => { tipTitle(panel, item.word.text); tipRow(panel, { label: "", value: (o.format || (value => formatNumber(value, { compact: false })))(item.word.value) }); });
      node.addEventListener("pointermove", event => describe(event.clientX, event.clientY));
      node.addEventListener("pointerleave", () => tip.hide());
      node.addEventListener("focus", () => { const rect = node.getBoundingClientRect(); describe(rect.left + rect.width / 2, rect.bottom); });
      node.addEventListener("blur", () => tip.hide());
      return node;
    });
    box.addEventListener("keydown", event => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key], index = items.indexOf(event.target);
      if (!step || index < 0) return;
      event.preventDefault();
      const next = items[(index + step + items.length) % items.length];
      items.forEach(node => { node.tabIndex = node === next ? 0 : -1; });
      next.focus();
    });
    chart.layout = { placed };
  }
  return chart.api;
}

module.exports = { sparkline, lineChart, columnChart, calendarHeatmap, punchCard, network, wordCloud };
