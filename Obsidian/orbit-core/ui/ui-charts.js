"use strict";
const { t, language } = require("../runtime/i18n");
const { el, docOf, winOf, clampNum, SVG_NS } = require("./ui-kit");
const { parseDay: parseIsoDay, dayKey, addDays, mondayIndex, cachedDtf } = require("./dates");
const { chartTip, tipRow, tipTitle, formatNumber, legend } = require("./ui-widgets");
const { uiState } = require("./state");
const { levelsOf, levelOf } = require("../stats/levels");
let chartStyles = false;
function ensureKitStyles(target, layer) {
  const rt = require("./kit-styles-runtime");
  if (!chartStyles) {
    chartStyles = true;
    rt.registerKitLayer("charts", [() => require("../styles/charts.css")]);
  }
  return rt.ensureKitStyles(target, layer);
}

const CHART_RESIZE_REDRAW_MS = 100, BURST_DRAWS = 2, LEGEND_PX = 26, FALLBACK_FONT = "sans-serif";
const ACCENT = "var(--orbit-ui-data-accent)";
const frameScheduler = win => require("../runtime/frame").frameScheduler(win);
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const rnd = v => Math.round(v * 10) / 10;
const sameInputs = (a, b) => Array.isArray(a) && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
const hiddenKey = c => [...c.hidden].map(String).sort().join("\0");
const boxOf = s => { const w = Math.round(num(s?.width)), h = Math.round(num(s?.height)); return w > 0 ? { width: w, height: Math.max(0, h) } : null; };
const parseDay = k => parseIsoDay(k) || new Date(1970, 0, 1, 12);
const plain = v => formatNumber(v, { compact: false });
const fmtVal = (o, v) => v === null ? "–" : (o.format || o.yFormat || plain)(v);
const lineValue = v => v == null ? null : num(v);

function svgNode(doc, tag, attrs = {}, cls = "") {
  const n = doc.createElementNS(SVG_NS, tag);
  if (cls) n.setAttribute("class", cls);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, typeof v === "number" ? String(rnd(v)) : String(v));
  return n;
}
function svg(parent, tag, attrs = {}, cls) { const n = svgNode(docOf(parent), tag, attrs, cls); parent.appendChild(n); return n; }
function label(parent, x, y, text, cls, anchor = "start", dy) { const n = svg(parent, "text", { x, y, "text-anchor": anchor, dy }, cls); n.textContent = text ?? ""; return n; }
function setNumAttrs(node, attrs) { for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(rnd(v))); }
function makeWash(doc, defs, id, color, op) {
  const g = svgNode(doc, "linearGradient", { id, x1: 0, y1: 0, x2: 0, y2: 1 });
  const s0 = svgNode(doc, "stop", { offset: 0 }), s1 = svgNode(doc, "stop", { offset: 1 });
  if (color) { s0.style.cssText = `stop-color: ${color}; stop-opacity: ${op}`; s1.style.cssText = `stop-color: ${color}; stop-opacity: 0`; }
  g.appendChild(s0);
  g.appendChild(s1);
  defs.appendChild(g);
  return [s0, s1];
}

const fontFamilies = new WeakMap(), fontReads = new WeakSet(), contexts = new WeakMap();
function chartFont(root) {
  const doc = docOf(root);
  if (!fontFamilies.has(doc)) fontFamilies.set(doc, winOf(root).getComputedStyle(root).fontFamily || FALLBACK_FONT);
  return fontFamilies.get(doc);
}
function refreshChartFont(root) {
  const doc = docOf(root), win = winOf(root);
  if (fontReads.has(doc)) return;
  fontReads.add(doc);
  frameScheduler(win).read(() => { fontReads.delete(doc); if (root.isConnected) fontFamilies.set(doc, win.getComputedStyle(root).fontFamily || FALLBACK_FONT); });
}
function measurer(root) {
  const doc = docOf(root), fam = chartFont(root);
  let st = contexts.get(doc);
  if (!st) contexts.set(doc, st = { ctx: doc.createElement("canvas").getContext?.("2d") || null, widths: new Map(), font: "" });
  return (content, size = 11, weight = 400) => {
    const text = String(content ?? ""), key = `${weight}\0${fam}\0${text}`;
    let w = st.widths.get(key);
    if (w === undefined) {
      if (st.ctx) { const f = `${weight} 100px ${fam}`; if (st.font !== f) { st.ctx.font = f; st.font = f; } w = st.ctx.measureText(text).width; }
      else w = text.length * 56;
      if (st.widths.size >= 4000) st.widths.clear();
      st.widths.set(key, w);
    }
    return (w * size) / 100;
  };
}
function truncate(measure, content, width, size, weight) {
  const text = String(content ?? "");
  if (measure(text, size, weight) <= width) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (measure(`${text.slice(0, mid)}…`, size, weight) <= width) lo = mid; else hi = mid - 1; }
  if (lo > 0 && text.charCodeAt(lo - 1) >= 0xD800 && text.charCodeAt(lo - 1) <= 0xDBFF) lo--;
  return `${text.slice(0, lo)}…`;
}
const empty = plot => el(plot, "div", "orbit-ui-chart-empty", t("No data"));
const dateText = (date, opts) => { const lang = language(); return cachedDtf(`${lang}:${JSON.stringify(opts)}`, lang, opts).format(date); };
const weekdayNames = (names, form = "short") => (Array.isArray(names) && names.length === 7 ? names.map(String)
  : Array.from({ length: 7 }, (_, i) => dateText(new Date(2024, 0, 1 + i, 12), { weekday: form })));

function chartShell(parent, kind, options, { draw, fallback = 180, focusable = false, controls = () => false, legendShape = null } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", `orbit-ui-chart mod-${kind}`), plot = el(root, "div", "orbit-ui-chart-plot"), win = winOf(root);
  root.setAttribute("role", "group");
  const chart = { root, plot, options: { ...options }, tip: chartTip(root), width: 0, height: 0, uid: ++uiState(docOf(root)).chartSerial, active: null, hidden: new Set(), layout: null, keys: null, plotRect: null };
  let observer = null, observed = null, hinted = boxOf(options.size), drawn = null, stale = true, done = false, fallen = false;
  let resizedAt = -Infinity, burst = 0, settleTimer = null, measuring = null, settling = null;
  const clock = () => (typeof win.performance?.now === "function" ? win.performance.now() : Date.now());
  const fixedHeight = () => num(chart.options.height) > 0 || fallen;
  function dress() {
    const o = chart.options;
    if (o.label) root.setAttribute("aria-label", o.label); else root.removeAttribute("aria-label");
    if (controls(o)) { plot.removeAttribute("role"); plot.removeAttribute("aria-label"); }
    else { plot.setAttribute("role", "img"); if (o.label) plot.setAttribute("aria-label", o.label); else plot.removeAttribute("aria-label"); }
    if (num(o.height) > 0) { root.style.height = `${num(o.height)}px`; root.classList.add("has-height"); fallen = false; }
    else if (root.classList.contains("has-height")) { root.classList.remove("has-height"); root.style.height = ""; fallen = false; }
    if (!(num(o.height) > 0) && hinted?.height > 0) { root.style.height = `${hinted.height}px`; fallen = true; }
    if (kind === "heatmap") { if (o.color) root.style.setProperty("--orbit-ui-heat", o.color); else root.style.removeProperty("--orbit-ui-heat"); }
  }
  function plotSize() {
    if (observed) return observed;
    if (!hinted) return null;
    const h = num(chart.options.height) > 0 ? num(chart.options.height) : hinted.height;
    return { width: hinted.width, height: Math.max(0, h - (chart.keys ? LEGEND_PX : 0)) };
  }
  function paint() {
    if (done) return;
    if (settleTimer !== null) { win.clearTimeout(settleTimer); settleTimer = null; }
    chart.plotRect = null;
    const size = plotSize();
    if (!size || !(size.width > 0) || !(size.height > 0)) { stale = true; return; }
    chart.width = size.width;
    chart.height = size.height;
    drawn = size;
    stale = false;
    draw(chart);
  }
  function adopt(box, fromObs) {
    if (done) return;
    let size = box;
    if (size.width > 0 && !(size.height > 0) && !fixedHeight()) {
      if (fromObs) { settling ??= frameScheduler(win).write(() => { settling = null; adopt(box, false); }); return; }
      root.style.height = `${fallback}px`;
      fallen = true;
      size = { width: size.width, height: fallback };
    }
    observed = size;
    chart.plotRect = null;
    if (!(size.width > 0 && size.height > 0)) { chart.tip.hide(); return; }
    if (!stale && drawn && drawn.width === size.width && drawn.height === size.height) return;
    if (fromObs) {
      const now = clock(), quick = now - resizedAt < CHART_RESIZE_REDRAW_MS;
      if (quick && burst >= BURST_DRAWS) {
        if (settleTimer === null) settleTimer = win.setTimeout(() => { settleTimer = null; if (!done) { resizedAt = clock(); paint(); } }, Math.max(0, resizedAt + CHART_RESIZE_REDRAW_MS - now));
        return;
      }
      burst = quick ? burst + 1 : 1;
      resizedAt = now;
    }
    paint();
  }
  function measure() {
    if (measuring || done) return;
    const sched = frameScheduler(win);
    measuring = sched.read(() => {
      measuring = null;
      if (done) return;
      const box = { width: plot.clientWidth, height: plot.clientHeight };
      sched.write(() => adopt(box, false));
    });
  }
  function arm() {
    if (observer || done) return;
    if (typeof win.ResizeObserver !== "function") { measure(); return; }
    observer = new win.ResizeObserver(entries => {
      if (done) return;
      const e = Array.isArray(entries) ? entries.find(x => x?.target === plot && x.contentRect) : null;
      if (!e) { measure(); return; }
      adopt({ width: Math.round(e.contentRect.width), height: Math.round(e.contentRect.height) }, true);
    });
    observer.observe(plot);
  }
  const api = {
    el: root,
    update(next = {}) {
      if (done) return api;
      Object.assign(chart.options, next);
      if ("size" in next) hinted = boxOf(next.size);
      dress();
      if ("series" in next || "legend" in next) chart.syncKeys?.();
      arm();
      paint();
      return api;
    },
    destroy() {
      if (done) return;
      done = true;
      observer?.disconnect();
      observer = null;
      measuring?.();
      settling?.();
      measuring = settling = null;
      if (settleTimer !== null) { win.clearTimeout(settleTimer); settleTimer = null; }
      chart.tip.destroy();
      root.remove();
      plot.replaceChildren();
      chart.layout = chart.keys = chart.plotRect = null;
      chart.options = {};
    },
  };
  if (focusable) root.tabIndex = 0;
  chart.syncKeys = legendShape ? () => {
    const list = chart.options.series || [], want = chart.options.legend ?? list.length >= 2;
    if (!want) { chart.keys?.el.remove(); chart.keys = null; return; }
    if (!chart.keys) {
      chart.keys = legend(root, { items: [], onToggle: (id, on) => { if (on) chart.hidden.delete(id); else chart.hidden.add(id); chart.redraw(); } });
      root.insertBefore(chart.keys.el, plot);
    }
    chart.keys.set(list.map(x => ({ id: x.id, label: x.label, color: x.color, shape: x.dashed ? "dash" : legendShape, icon: x.icon, value: x.value, on: !chart.hidden.has(x.id) })));
  } : null;
  chart.syncKeys?.();
  dress();
  arm();
  refreshChartFont(root);
  chart.redraw = paint;
  chart.api = api;
  return chart;
}

const plotRectOf = c => (c.plotRect ||= c.plot.getBoundingClientRect());
const screen = (c, x, y) => { const b = c.plot.getBoundingClientRect(); return [b.left + x, b.top + y]; };
const pointerIn = (c, e) => { const b = plotRectOf(c); return [e.clientX - b.left, e.clientY - b.top]; };

function niceScale(min, max, count, whole) {
  const lo0 = Math.min(0, min), hi0 = Math.max(0, max) === lo0 ? lo0 + 1 : Math.max(0, max);
  const raw = (hi0 - lo0) / Math.max(1, count), pow = 10 ** Math.floor(Math.log10(raw)), u = raw / pow;
  let step = (u <= 1 ? 1 : u <= 2 ? 2 : u <= 5 ? 5 : 10) * pow;
  if (whole) step = Math.max(1, Math.round(step));
  const bottom = lo0 < 0 ? Math.floor(lo0 / step + 1e-9) * step : 0;
  const top = hi0 > 0 ? Math.max(step, Math.ceil(hi0 / step - 1e-9) * step) : 0;
  const ticks = [];
  for (let v = bottom; v <= top + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { bottom, top, ticks };
}

function axes(chart, layer, { count, min = 0, max, whole, band, endRoom = 8, labels = [], xTicks, yFormat }) {
  const { width, height, root } = chart, measure = measurer(root);
  const scale = niceScale(min, max, clampNum(Math.floor((height - 30) / 30), 1, 5), whole);
  const maxAbs = Math.max(Math.abs(scale.bottom), Math.abs(scale.top));
  const fmt = yFormat || (maxAbs >= 10000 ? v => formatNumber(v, { compact: "always" }) : plain);
  const texts = scale.ticks.map(fmt);
  const left = Math.ceil(Math.max(...texts.map(s => measure(s, 11)))) + 10, top = 8, bottom = height - 22, right = width - endRoom, span = Math.max(1, right - left);
  const x = band ? i => left + ((i + 0.5) * span) / count : i => (count <= 1 ? left + span / 2 : left + (i * span) / (count - 1));
  const ySpan = Math.max(1e-9, scale.top - scale.bottom), y = v => bottom - ((v - scale.bottom) / ySpan) * (bottom - top);
  const grid = svg(layer, "g", {}, "orbit-ui-chart-grid");
  scale.ticks.forEach((v, i) => {
    const at = Math.round(y(v)) + 0.5;
    svg(grid, "line", { x1: left, x2: right, y1: at, y2: at }, v === 0 ? "orbit-ui-chart-base" : "orbit-ui-chart-rule");
    label(grid, left - 8, at, texts[i], "orbit-ui-chart-tick", "end", ".32em");
  });
  let marks = [];
  if (typeof xTicks === "function") for (let i = 0; i < count; i++) { const s = xTicks(i); if (s != null && s !== false && s !== "") marks.push([i, String(s)]); }
  else if (Array.isArray(xTicks)) marks = xTicks.filter(i => i >= 0 && i < count).map(i => [i, String(labels[i] ?? "")]);
  else {
    const widest = Math.max(0, ...labels.map(s => measure(s ?? "", 11))), pitch = span / Math.max(1, band ? count : count - 1);
    let step = Math.max(1, Math.ceil((widest + 16) / Math.max(1, pitch)));
    if (num(xTicks) > 0) step = Math.max(step, Math.ceil(count / num(xTicks)));
    for (let i = count - 1; i >= 0; i -= step) marks.push([i, String(labels[i] ?? "")]);
  }
  let limit = Infinity;
  for (const [i, text] of marks.sort((a, b) => b[0] - a[0])) {
    const w = measure(text, 11), c = clampNum(x(i), w / 2, width - w / 2);
    if (c + w / 2 + 8 > limit) continue;
    label(grid, c, height - 6, text, "orbit-ui-chart-tick mod-x", "middle");
    limit = c - w / 2;
  }
  return { left, right, top, bottom, zero: clampNum(y(0), top, bottom), x, y, format: fmt };
}

function curve(pts) {
  const n = pts.length;
  if (!n) return "";
  if (n < 3) return pts.map(([x, y], i) => `${i ? "L" : "M"}${rnd(x)},${rnd(y)}`).join("");
  const sgn = v => (v < 0 ? -1 : 1);
  const s3 = ([x0, y0], [x1, y1], [x2, y2]) => {
    const h0 = x1 - x0, h1 = x2 - x1, a = (y1 - y0) / (h0 || (h1 < 0 && -0)), b = (y2 - y1) / (h1 || (h0 < 0 && -0));
    return (sgn(a) + sgn(b)) * Math.min(Math.abs(a), Math.abs(b), 0.5 * Math.abs((a * h1 + b * h0) / (h0 + h1))) || 0;
  };
  const s2 = ([x0, y0], [x1, y1], tg) => (x1 - x0 ? ((3 * (y1 - y0)) / (x1 - x0) - tg) / 2 : tg);
  const tg = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) tg[i] = s3(pts[i - 1], pts[i], pts[i + 1]);
  tg[0] = s2(pts[0], pts[1], tg[1]);
  tg[n - 1] = s2(pts[n - 2], pts[n - 1], tg[n - 2]);
  const out = [`M${rnd(pts[0][0])},${rnd(pts[0][1])}`];
  for (let i = 1; i < n; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], dx = (x1 - x0) / 3;
    out.push(`C${rnd(x0 + dx)},${rnd(y0 + dx * tg[i - 1])},${rnd(x1 - dx)},${rnd(y1 - dx * tg[i])},${rnd(x1)},${rnd(y1)}`);
  }
  return out.join("");
}

function linePaths(points, floor) {
  let line = "", area = "", start = 0;
  for (let i = 0; i <= points.length; i++) {
    if (points[i]) continue;
    if (i > start) {
      const segment = curve(points.slice(start, i));
      line += i - start === 1 ? segment + "h0" : segment;
      if (floor != null) area += `${segment}L${rnd(points[i - 1][0])},${rnd(floor)}L${rnd(points[start][0])},${rnd(floor)}Z`;
    }
    start = i + 1;
  }
  return { line, area };
}

function hoverPoint(mark, point) {
  if (point) setNumAttrs(mark, { cx: point[0], cy: point[1] });
  mark.classList.toggle("is-shown", Boolean(point));
}

function dot(parent, x, y, color, cls = "") {
  const n = svg(parent, "circle", { cx: x, cy: y, r: 4 }, `orbit-ui-chart-dot ${cls}`.trim());
  if (color) n.style.fill = color;
  return n;
}

function keyboard(chart, { steps, count, start, show, pick, clear }) {
  const { root } = chart;
  root.addEventListener("keydown", e => {
    const total = count();
    if (!total) return;
    if (e.key === "Escape") { if (chart.active !== null) { e.stopPropagation(); chart.active = null; clear(); } return; }
    if ((e.key === "Enter" || e.key === " ") && chart.active !== null) { e.preventDefault(); pick(chart.active); return; }
    const step = steps[e.key] ?? (e.key === "Home" ? -Infinity : e.key === "End" ? Infinity : null);
    if (step == null) return;
    e.preventDefault();
    chart.active = clampNum((chart.active ?? start()) + (chart.active === null && Number.isFinite(step) ? 0 : step), 0, total - 1);
    show(chart.active);
  });
  root.addEventListener("focus", () => { if (root.matches(":focus-visible") && count()) { chart.active ??= start(); show(chart.active); } });
  root.addEventListener("blur", () => { chart.active = null; clear(); });
}

function bindHit(chart, hit, { nearest, show, clear, onPick }) {
  hit.addEventListener("pointerenter", () => { chart.plotRect = null; });
  hit.addEventListener("pointermove", e => {
    if (chart.active !== null && docOf(chart.root).activeElement !== chart.root) chart.active = null;
    const target = nearest(e);
    if (target != null) show(target, e.clientX, e.clientY);
    else if (chart.active === null) clear();
    else show(chart.active);
  });
  hit.addEventListener("pointerleave", () => { chart.plotRect = null; if (chart.active === null) clear(); else show(chart.active); });
  if (onPick) hit.addEventListener("click", e => { const target = nearest(e); if (target != null) onPick(target); });
}

function seriesCanvas(chart) {
  const o = chart.options, { width: w, height: h, plot } = chart;
  const all = o.series || [], series = all.filter(s => !chart.hidden.has(s.id));
  const n = Math.max(o.x?.length || 0, ...all.map(s => s.values?.length || 0));
  plot.replaceChildren();
  chart.layout = null;
  const layer = svg(plot, "svg", { width: w, height: h, viewBox: `0 0 ${w} ${h}` }, "orbit-ui-chart-svg");
  if (!n || !series.length) { empty(plot); return null; }
  return { o, w, h, series, n, layer };
}
const horizKeyboard = (chart, show, clear) => keyboard(chart, {
  steps: { ArrowLeft: -1, ArrowRight: 1 }, count: () => chart.layout?.n || 0,
  start: () => (Number.isInteger(chart.options.selected) ? chart.options.selected : (chart.layout?.n || 1) - 1),
  show: i => show(i), pick: i => chart.options.onPick?.(i), clear,
});

function sparkline(parent, options = {}) {
  const chart = chartShell(parent, "spark", { area: true, height: 32, highlightLast: true, ...options }, { draw, fallback: 32 });
  const { plot, tip } = chart, doc = docOf(chart.root);
  let live = null, shown = -1;
  function applyGeometry(values) {
    const { width: w, height: h } = chart, n = values.length, pad = chart.options.highlightLast ? 6 : 2;
    let hi = 0, lo = 0;
    for (const v of values) { if (v === null) continue; if (v > hi) hi = v; if (v < lo) lo = v; }
    const sy = hi - lo || 1, sx = w - 2 * pad, ih = h - 2 * pad;
    const pts = values.map((v, i) => v === null ? null : [pad + (i * sx) / (n - 1), h - pad - ((v - lo) / sy) * ih]);
    const color = chart.options.color || ACCENT, paths = linePaths(pts, live.areaPath ? h : null);
    Object.assign(live, { values, points: pts, pad, color });
    shown = -1;
    live.linePath.setAttribute("d", paths.line);
    live.linePath.style.stroke = color;
    if (live.areaPath) {
      live.areaPath.setAttribute("d", paths.area);
      live.stop0.style.cssText = `stop-color: ${color}; stop-opacity: .22`;
      live.stop1.style.cssText = `stop-color: ${color}; stop-opacity: 0`;
    }
    if (live.endDot) {
      const end = pts[n - 1];
      live.endDot.setAttribute("visibility", end ? "visible" : "hidden");
      if (end) setNumAttrs(live.endDot, { cx: end[0], cy: end[1] });
      live.endDot.style.fill = color;
    }
    live.hoverDot.style.fill = color;
    live.hoverDot.classList.remove("is-shown");
  }
  function draw() {
    const o = chart.options, { width: w, height: h } = chart, values = (o.values || []).map(lineValue), n = values.length;
    const inputs = [w, h, o.values, o.color, o.area, o.highlightLast];
    if (live && live.layer.parentNode === plot && sameInputs(live.inputs, inputs)) return;
    if (live && n >= 2 && live.area === Boolean(o.area) && live.highlightLast === Boolean(o.highlightLast) && live.w === w && live.h === h && live.layer.parentNode === plot) {
      applyGeometry(values);
      live.inputs = inputs;
      return;
    }
    plot.replaceChildren();
    live = null;
    const layer = svgNode(doc, "svg", { width: w, height: h, viewBox: `0 0 ${w} ${h}` }, "orbit-ui-chart-svg");
    if (n < 2) { plot.appendChild(layer); return; }
    const frag = typeof doc.createDocumentFragment === "function" ? doc.createDocumentFragment() : null, dst = frag || layer;
    let areaPath = null, stop0 = null, stop1 = null, endDot = null;
    if (o.area) {
      const id = `orbit-ui-chart-${chart.uid}-wash`, defs = svgNode(doc, "defs");
      [stop0, stop1] = makeWash(doc, defs, id);
      dst.appendChild(defs);
      areaPath = svgNode(doc, "path", { fill: `url(#${id})` }, "orbit-ui-chart-area");
      dst.appendChild(areaPath);
    }
    const linePath = svgNode(doc, "path", {}, "orbit-ui-chart-line");
    dst.appendChild(linePath);
    if (o.highlightLast) { endDot = svgNode(doc, "circle", { r: 4 }, "orbit-ui-chart-dot mod-spark"); dst.appendChild(endDot); }
    const hoverDot = svgNode(doc, "circle", { cx: 0, cy: 0, r: 4 }, "orbit-ui-chart-dot mod-spark is-hover");
    const hit = svgNode(doc, "rect", { x: 0, y: 0, width: w, height: h }, "orbit-ui-chart-hit");
    dst.appendChild(hoverDot);
    dst.appendChild(hit);
    if (frag) layer.appendChild(frag);
    plot.appendChild(layer);
    live = { layer, areaPath, stop0, stop1, linePath, endDot, hoverDot, area: Boolean(o.area), highlightLast: Boolean(o.highlightLast), w, h, values: [], points: [], pad: 6, color: "", inputs };
    applyGeometry(values);
    hit.addEventListener("pointerenter", () => { chart.plotRect = null; });
    hit.addEventListener("pointermove", e => {
      if (!live || live.values.length < 2) return;
      const [px] = pointerIn(chart, e), len = live.values.length;
      const i = clampNum(Math.round(((px - live.pad) / Math.max(1, live.w - 2 * live.pad)) * (len - 1)), 0, len - 1);
      hoverPoint(live.hoverDot, live.points[i]);
      tip.show(e.clientX, e.clientY, i === shown ? null : p => {
        const cur = chart.options;
        if (cur.x?.[i] !== undefined) tipTitle(p, String(cur.x[i]));
        tipRow(p, { color: live.color, label: cur.seriesLabel ?? "", value: fmtVal(cur, live.values[i]) });
      });
      shown = i;
    });
    hit.addEventListener("pointerleave", () => { chart.plotRect = null; if (live) live.hoverDot.classList.remove("is-shown"); tip.hide(); shown = -1; });
  }
  chart.redraw();
  return chart.api;
}

function lineChart(parent, options = {}) {
  const chart = chartShell(parent, "line", { area: false, endLabels: "auto", ...options }, { draw, fallback: 220, focusable: true, legendShape: "line" });
  const { root, tip } = chart, doc = docOf(root);
  function placeSel() {
    const l = chart.layout, idx = chart.options.selected;
    if (!l) return;
    if (!(Number.isInteger(idx) && idx >= 0 && idx < l.n)) { l.sel?.remove(); l.sel = null; return; }
    const at = Math.round(l.axis.x(idx)) + 0.5;
    l.sel ||= svgNode(doc, "line", { y1: l.axis.top, y2: l.axis.bottom }, "orbit-ui-chart-selected");
    setNumAttrs(l.sel, { x1: at, x2: at });
    if (l.sel.parentNode !== l.layer) l.layer.insertBefore(l.sel, l.defs);
  }
  function draw() {
    const o = chart.options, inputs = [chart.width, chart.height, o.x, o.series, o.area, o.endLabels, o.xTicks, o.yFormat, hiddenKey(chart)];
    if (chart.layout && sameInputs(chart.layout.inputs, inputs)) { placeSel(); return; }
    const base = seriesCanvas(chart);
    if (!base) return;
    const { w, series, n, layer } = base, measure = measurer(root);
    const vals = series.map(s => Array.from({ length: n }, (_, i) => lineValue(s.values?.[i]))), flat = vals.flat().filter(v => v !== null);
    const ends = o.endLabels !== false && o.endLabels !== "none" && series.length <= 4 && (o.endLabels === true || o.endLabels === "always" || w >= 360);
    const room = ends ? Math.min(w * 0.22, Math.max(...series.map(s => measure(s.label ?? "", 11.5)))) : 0;
    const axis = axes(chart, layer, {
      count: n, min: Math.min(0, ...flat), max: Math.max(0, ...flat), whole: flat.every(Number.isInteger),
      band: false, endRoom: ends ? room + 18 : 8, labels: (o.x || []).map(String), xTicks: o.xTicks, yFormat: o.yFormat,
    });
    const pts = vals.map(list => list.map((v, i) => v === null ? null : [axis.x(i), axis.y(v)])), defs = svg(layer, "defs");
    chart.layout = { n, axis, series, vals, pts, layer, defs, sel: null, cross: null, marks: [], shown: -1, inputs };
    placeSel();
    series.forEach((s, k) => {
      const col = s.color || ACCENT, paths = linePaths(pts[k], o.area ? axis.zero : null);
      if (o.area) {
        const id = `orbit-ui-chart-${chart.uid}-wash-${k}`;
        makeWash(doc, defs, id, col, series.length > 1 ? 0.1 : 0.18);
        svg(layer, "path", { d: paths.area, fill: `url(#${id})` }, "orbit-ui-chart-area");
      }
      svg(layer, "path", { d: paths.line }, `orbit-ui-chart-line${s.dashed ? " is-dashed" : ""}`).style.stroke = col;
    });
    const items = [];
    series.forEach((s, k) => {
      const end = pts[k][n - 1];
      if (!end) return;
      dot(layer, end[0], end[1], s.color || ACCENT);
      if (ends) items.push({ s, x: end[0], y: end[1] });
    });
    if (ends) {
      items.sort((a, b) => a.y - b.y);
      let at = -Infinity, floor = axis.bottom;
      for (const e of items) { e.ly = Math.max(axis.top, e.y, at + 13); at = e.ly; }
      for (let i = items.length - 1; i >= 0; i--) { items[i].ly = Math.max(axis.top, Math.min(items[i].ly, floor)); floor = items[i].ly - 13; }
      for (const e of items) {
        if (Math.abs(e.ly - e.y) > 2) svg(layer, "path", { d: `M${rnd(e.x + 6)},${rnd(e.y)}L${rnd(e.x + 12)},${rnd(e.ly)}` }, "orbit-ui-chart-leader");
        label(layer, e.x + 14, e.ly, truncate(measure, e.s.label, room, 11.5), "orbit-ui-chart-end", "start", ".32em");
      }
    }
    chart.layout.cross = svg(layer, "line", { x1: 0, x2: 0, y1: axis.top, y2: axis.bottom }, "orbit-ui-chart-crosshair");
    chart.layout.marks = series.map(s => dot(layer, 0, 0, s.color || ACCENT, "is-hover"));
    const hit = svg(layer, "rect", { x: Math.max(0, axis.left - 6), y: 0, width: axis.right - axis.left + 12, height: axis.bottom + 4 }, "orbit-ui-chart-hit");
    bindHit(chart, hit, {
      nearest: e => clampNum(Math.round(((pointerIn(chart, e)[0] - axis.left) / Math.max(1, axis.right - axis.left)) * (n - 1)), 0, n - 1),
      show, clear, onPick: i => chart.options.onPick?.(i),
    });
  }
  function show(i, cx, cy) {
    const l = chart.layout;
    if (!l) return;
    const { axis, series, vals, pts, cross, marks } = l, at = Math.round(axis.x(i)) + 0.5;
    if (cx === undefined) [cx, cy] = screen(chart, axis.x(i), Math.min(...pts.map(p => p[i]?.[1] ?? axis.bottom)));
    setNumAttrs(cross, { x1: at, x2: at });
    cross.classList.add("is-shown");
    marks.forEach((m, k) => hoverPoint(m, pts[k][i]));
    tip.show(cx, cy, i === l.shown ? null : p => {
      const o = chart.options;
      tipTitle(p, o.tipTitle ? o.tipTitle(i) : String(o.x?.[i] ?? ""));
      series.forEach((s, k) => tipRow(p, { color: s.color || ACCENT, shape: s.dashed ? "dash" : "line", label: s.label ?? "", value: fmtVal(o, vals[k][i]) }));
    });
    l.shown = i;
  }
  function clear() { tip.hide(); const l = chart.layout; if (!l?.cross) return; l.cross.classList.remove("is-shown"); for (const m of l.marks) m.classList.remove("is-shown"); l.shown = -1; }
  horizKeyboard(chart, show, clear);
  chart.redraw();
  return chart.api;
}

function columnChart(parent, options = {}) {
  const chart = chartShell(parent, "columns", { stacked: true, ...options }, { draw, fallback: 220, focusable: true, legendShape: "square" });
  const { root, tip } = chart, doc = docOf(root);
  const colPath = (x, y, w, h, r) => {
    const rad = Math.min(r, w / 2, h);
    return `M${rnd(x)},${rnd(y + h)}V${rnd(y + rad)}Q${rnd(x)},${rnd(y)} ${rnd(x + rad)},${rnd(y)}H${rnd(x + w - rad)}Q${rnd(x + w)},${rnd(y)} ${rnd(x + w)},${rnd(y + rad)}V${rnd(y + h)}Z`;
  };
  function syncSel() {
    const l = chart.layout, sel = chart.options.selected;
    if (!l) return;
    if (Number.isInteger(sel) && sel >= 0 && sel < l.n) {
      if (!l.selRect) {
        l.selRect = svgNode(doc, "rect", { y: l.axis.top - 4, height: l.axis.bottom - l.axis.top + 4, width: l.band, rx: 4 }, "orbit-ui-chart-band is-selected");
        l.bands.appendChild(l.selRect);
      }
      setNumAttrs(l.selRect, { x: l.axis.left + sel * l.band, width: l.band });
    } else if (l.selRect) { l.selRect.remove(); l.selRect = null; }
  }
  function draw() {
    const o = chart.options, inputs = [chart.width, chart.height, o.x, o.series, o.stacked, o.xTicks, o.yFormat, hiddenKey(chart)];
    if (chart.layout && sameInputs(chart.layout.inputs, inputs)) { syncSel(); return; }
    const base = seriesCanvas(chart);
    if (!base) return;
    const { series, n, layer } = base, kc = series.length, vals = new Array(kc), totals = new Array(n).fill(0);
    let maxVal = 0, whole = true;
    for (let k = 0; k < kc; k++) {
      const src = series[k].values, arr = new Array(n);
      for (let i = 0; i < n; i++) {
        const v = Math.max(0, num(src?.[i]));
        arr[i] = v;
        totals[i] += v;
        if (v > maxVal) maxVal = v;
        if (whole && !Number.isInteger(v)) whole = false;
      }
      vals[k] = arr;
    }
    const stacked = o.stacked !== false, max = stacked ? Math.max(0, ...totals) : maxVal;
    const axis = axes(chart, layer, { count: n, min: 0, max, whole, band: true, endRoom: 4, labels: (o.x || []).map(String), xTicks: o.xTicks, yFormat: o.yFormat });
    const { left, top, bottom } = axis, span = Math.max(1, axis.right - left), band = span / n;
    const bands = svg(layer, "g", {}, "orbit-ui-chart-bands"), hover = svg(bands, "rect", { y: top - 4, height: bottom - top + 4, width: band, rx: 4 }, "orbit-ui-chart-band");
    const marks = svg(layer, "g", {}, "orbit-ui-chart-columns"), dParts = Array.from({ length: kc }, () => []), gap = 2;
    if (stacked) {
      const wide = clampNum(band * 0.62, 1, 24);
      for (let i = 0; i < n; i++) {
        if (!(totals[i] > 0)) continue;
        const x = axis.x(i) - wide / 2;
        let baseV = 0, last = -1;
        for (let k = 0; k < kc; k++) if (vals[k][i] > 0) last = k;
        for (let k = 0; k < kc; k++) {
          const v = vals[k][i];
          if (!(v > 0)) continue;
          const y0 = axis.y(baseV), y1 = axis.y(baseV + v), lift = baseV > 0 ? gap : 0;
          baseV += v;
          const high = Math.max(1, y0 - y1 - lift);
          dParts[k].push(colPath(x, y0 - lift - high, wide, high, k === last ? 4 : 0));
        }
      }
    } else {
      const wide = clampNum((band * 0.8 - gap * (kc - 1)) / kc, 1, 24);
      for (let i = 0; i < n; i++) {
        const start = axis.x(i) - (wide * kc + gap * (kc - 1)) / 2;
        for (let k = 0; k < kc; k++) {
          const v = vals[k][i];
          if (!(v > 0)) continue;
          const high = Math.max(1, bottom - axis.y(v));
          dParts[k].push(colPath(start + k * (wide + gap), bottom - high, wide, high, 4));
        }
      }
    }
    for (let k = 0; k < kc; k++) if (dParts[k].length) svg(marks, "path", { d: dParts[k].join("") }, "orbit-ui-chart-column").style.fill = series[k].color || ACCENT;
    const hit = svg(layer, "rect", { x: left, y: 0, width: span, height: bottom + 4 }, "orbit-ui-chart-hit");
    chart.layout = { n, axis, band, bands, selRect: null, series, vals, totals, hover, shown: -1, inputs };
    syncSel();
    bindHit(chart, hit, { nearest: e => clampNum(Math.floor((pointerIn(chart, e)[0] - left) / band), 0, n - 1), show, clear, onPick: i => chart.options.onPick?.(i) });
  }
  function show(i, cx, cy) {
    const l = chart.layout;
    if (!l) return;
    const o = chart.options, { axis, band, series, vals, totals, hover } = l;
    if (cx === undefined) [cx, cy] = screen(chart, axis.x(i), axis.y(o.stacked === false ? Math.max(...vals.map(v => v[i])) : totals[i]));
    hover.setAttribute("x", String(rnd(axis.left + i * band)));
    hover.classList.add("is-shown");
    tip.show(cx, cy, i === l.shown ? null : p => {
      tipTitle(p, o.tipTitle ? o.tipTitle(i) : String(o.x?.[i] ?? ""));
      series.forEach((s, k) => tipRow(p, { color: s.color || ACCENT, shape: "square", label: s.label ?? "", value: fmtVal(o, vals[k][i]) }));
      if (o.stacked !== false && series.length > 1) tipRow(p, { label: t("Total"), value: fmtVal(o, totals[i]) }).classList.add("is-total");
    });
    l.shown = i;
  }
  function clear() { tip.hide(); if (chart.layout) { chart.layout.hover.classList.remove("is-shown"); chart.layout.shown = -1; } }
  horizKeyboard(chart, show, clear);
  chart.redraw();
  return chart.api;
}

function calendarHeatmap(parent, options = {}) {
  const chart = chartShell(parent, "heatmap", { weeks: "fit", weekStart: 1, ...options }, { draw, fallback: 150, focusable: true });
  const { root, plot, tip } = chart;
  function draw() {
    const o = chart.options, values = new Map();
    for (const x of o.days || []) if (x?.day) values.set(String(x.day), num(x.value));
    const measure = measurer(root), height = chart.height - 22, end = parseDay(o.end || dayKey(new Date())), sun = Number(o.weekStart) === 0;
    const rowOf = d => (sun ? d.getDay() : mondayIndex(d)), names = weekdayNames(o.labels?.weekdays), nameOf = r => names[sun ? (r + 6) % 7 : r];
    const shownRows = sun ? [1, 3, 5] : [0, 2, 4], side = Math.ceil(Math.max(...shownRows.map(r => measure(nameOf(r), 10.5)))) + 8, top = 17, room = Math.max(0, chart.width - side);
    const lastStart = addDays(end, -rowOf(end)), known = [...values.keys()].filter(k => parseDay(k) <= end).sort();
    const firstKnown = known.length ? parseDay(known[0]) : end;
    const spanned = Math.max(1, Math.round((lastStart - addDays(firstKnown, -rowOf(firstKnown))) / 86400000 / 7) + 1);
    let gap = 3, cell, weeks;
    const tallest = Math.floor((height - top + gap) / 7) - gap;
    if (num(o.weeks) > 0) { weeks = Math.round(num(o.weeks)); cell = clampNum(Math.min(Math.floor((room + gap) / weeks) - gap, tallest), 6, 16); }
    else if (o.weeks === "fill") { cell = clampNum(tallest, 6, clampNum(num(o.cell) || 18, 6, 32)); if (cell < 10) gap = 2; weeks = clampNum(Math.floor((room + gap) / (cell + gap)), 1, 53); }
    else {
      cell = clampNum(Math.min(14, tallest, Math.floor((room + gap) / spanned) - gap), 10, 14);
      if (tallest < 10) { gap = 2; cell = Math.max(6, Math.floor((height - top + gap) / 7) - gap); }
      weeks = clampNum(Math.floor((room + gap) / (cell + gap)), 1, 53);
    }
    if (gap === 3 && cell < 10) gap = 2;
    const pitch = cell + gap, gw = side + weeks * pitch - gap, gh = top + 7 * pitch - gap, first = addDays(lastStart, -(weeks - 1) * 7);
    const months = Array.isArray(o.labels?.months) && o.labels.months.length === 12
      ? o.labels.months
      : Array.from({ length: 12 }, (_, m) => dateText(new Date(2024, m, 1, 12), { month: "short" }));
    const less = o.labels?.less ?? t("Less"), more = o.labels?.more ?? t("More");
    const key = [chart.width, chart.height, dayKey(end), sun ? 0 : 1, weeks, cell, gap, side, names.join("\x01"), months.join("\x01"), less, more].join("\0");
    if (chart.layout?.key !== key) build({ key, measure, end, nameOf, shownRows, side, top, gap, cell, weeks, pitch, gw, gh, first, months, less, more });
    paint(values, dayKey(first), dayKey(end));
  }
  function build(g) {
    const { measure, end, nameOf, shownRows, side, top, gap, cell, weeks, pitch, gw, gh, first, months, less, more } = g;
    plot.replaceChildren();
    chart.layout = null;
    const layer = svg(plot, "svg", { width: gw, height: gh, viewBox: `0 0 ${gw} ${gh}` }, "orbit-ui-chart-svg mod-static");
    const cells = [], byKey = new Map(), group = svg(layer, "g", {}, "orbit-ui-heat-cells");
    for (let c = 0; c < weeks; c++) for (let r = 0; r < 7; r++) {
      const date = addDays(first, c * 7 + r);
      if (date > end) continue;
      const k = dayKey(date), x = side + c * pitch, y = top + r * pitch;
      const rect = svg(group, "rect", { x, y, width: cell, height: cell, rx: cell >= 10 ? 2 : 1.5 }, "orbit-ui-heat-cell");
      rect.dataset.day = k;
      const entry = { key: k, date, col: c, row: r, x, y, value: null, level: -1, rect, index: cells.length };
      cells.push(entry);
      byKey.set(k, entry);
    }
    const placed = [];
    for (let c = 0; c < weeks; c++) {
      const m = addDays(first, c * 7).getMonth();
      if (c && addDays(first, (c - 1) * 7).getMonth() === m) continue;
      const text = months[m], x = side + c * pitch, wide = measure(text, 10.5), prev = placed.at(-1);
      if (prev && prev.x + prev.wide + 6 > x) { if (prev.col === 0) placed.pop(); else continue; }
      if (x + wide <= gw + 2) placed.push({ col: c, x, wide, text });
    }
    for (const p of placed) label(layer, p.x, 10, p.text, "orbit-ui-chart-tick mod-heat");
    for (const r of shownRows) label(layer, 0, top + r * pitch + cell / 2, nameOf(r), "orbit-ui-chart-tick mod-heat", "start", ".32em");
    const ring = svg(layer, "rect", { width: cell + 3, height: cell + 3, rx: 3.5 }, "orbit-ui-heat-ring");
    const hit = svg(layer, "rect", { x: side - gap / 2, y: top - gap / 2, width: weeks * pitch, height: 7 * pitch }, "orbit-ui-chart-hit");
    const foot = el(plot, "div", "orbit-ui-heat-foot");
    foot.setAttribute("aria-hidden", "true");
    foot.style.width = `${gw}px`;
    foot.style.setProperty("--orbit-ui-heat-cell", `${Math.min(cell, 11)}px`);
    el(foot, "span", "orbit-ui-heat-word", less);
    for (let lv = 0; lv <= 4; lv++) el(foot, "span", "orbit-ui-heat-swatch").dataset.level = String(lv);
    el(foot, "span", "orbit-ui-heat-word", more);
    chart.layout = { key: g.key, cells, byKey, ring, picked: null, cell, layer, layerRect: null, shown: -1 };
    const at = e => {
      const b = (chart.layout.layerRect ||= layer.getBoundingClientRect());
      const c = Math.floor((e.clientX - b.left - side + gap / 2) / pitch), r = Math.floor((e.clientY - b.top - top + gap / 2) / pitch);
      return c < 0 || c >= weeks || r < 0 || r > 6 ? null : byKey.get(dayKey(addDays(first, c * 7 + r)))?.index ?? null;
    };
    hit.addEventListener("pointerenter", () => { if (chart.layout) chart.layout.layerRect = null; });
    hit.addEventListener("pointerleave", () => { if (chart.layout) chart.layout.layerRect = null; });
    bindHit(chart, hit, { nearest: at, show, clear, onPick: idx => chart.options.onPick?.(cells[idx]?.key) });
  }
  function paint(values, firstKey, endKey) {
    const o = chart.options, l = chart.layout, winVals = [];
    l.layerRect = null;
    for (const [k, v] of values) if (k >= firstKey && k <= endKey) winVals.push(v);
    const thr = Array.isArray(o.thresholds) ? o.thresholds : levelsOf(winVals);
    for (const e of l.cells) {
      const known = values.has(e.key), v = known ? values.get(e.key) : null, lv = known ? levelOf(v, thr) : -1, text = lv < 0 ? "none" : String(lv);
      e.value = v;
      e.level = lv;
      if (e.rect.dataset.level !== text) e.rect.dataset.level = text;
    }
    l.shown = -1;
    const picked = o.selected ? l.byKey.get(String(o.selected)) : null;
    if (!picked) { l.picked?.remove(); l.picked = null; return; }
    l.picked ||= svgNode(docOf(root), "rect", { width: l.cell + 3, height: l.cell + 3, rx: 3.5 }, "orbit-ui-heat-ring is-selected");
    setNumAttrs(l.picked, { x: picked.x - 1.5, y: picked.y - 1.5 });
    if (l.picked.parentNode !== l.layer) l.layer.insertBefore(l.picked, l.ring);
  }
  function show(i, cx, cy) {
    const l = chart.layout, e = l?.cells[i];
    if (!e) return;
    if (cx === undefined) { const b = l.layer.getBoundingClientRect(); [cx, cy] = [b.left + e.x + l.cell, b.top + e.y + l.cell]; }
    setNumAttrs(l.ring, { x: e.x - 1.5, y: e.y - 1.5 });
    l.ring.classList.add("is-shown");
    const o = chart.options;
    tip.show(cx, cy, i === l.shown ? null : p => {
      if (o.color) p.style.setProperty("--orbit-ui-heat", o.color); else p.style.removeProperty("--orbit-ui-heat");
      tipTitle(p, dateText(e.date, { year: "numeric", month: "short", day: "numeric", weekday: "short" }));
      if (e.value === null) { tipRow(p, { label: t("No data"), value: "" }); return; }
      const rows = o.tip ? o.tip(e.key, e.value) : null;
      if (typeof rows === "string") tipRow(p, { label: rows, value: "" });
      else if (Array.isArray(rows)) for (const item of rows) tipRow(p, { color: item.color, shape: item.shape || "square", label: item.label ?? "", value: item.value ?? "" });
      else tipRow(p, { color: `var(--orbit-ui-heat-${e.level})`, shape: "square", label: "", value: fmtVal(o, e.value) });
    });
    l.shown = i;
  }
  function clear() { tip.hide(); if (chart.layout) { chart.layout.ring.classList.remove("is-shown"); chart.layout.shown = -1; } }
  keyboard(chart, {
    steps: { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 },
    count: () => chart.layout?.cells.length || 0,
    start: () => chart.layout?.byKey.get(String(chart.options.selected))?.index ?? (chart.layout?.cells.length || 1) - 1,
    show: i => show(i), pick: i => chart.options.onPick?.(chart.layout?.cells[i]?.key), clear,
  });
  chart.redraw();
  return chart.api;
}

function punchCard(parent, options = {}) {
  const chart = chartShell(parent, "punch", options, { draw, fallback: 200, focusable: true });
  const { root, plot, tip } = chart;
  const hourText = h => { const hrs = chart.options.labels?.hours; return Array.isArray(hrs) ? String(hrs[h] ?? h) : typeof hrs === "function" ? String(hrs(h)) : String(h); };
  function draw() {
    const o = chart.options, names = weekdayNames(o.labels?.weekdays), hours = Array.from({ length: 24 }, (_, h) => hourText(h));
    const key = [chart.width, chart.height, names.join("\x01"), hours.join("\x01")].join("\0");
    if (chart.layout?.key !== key) build(key, names, hours);
    paint(Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => Math.max(0, num(o.matrix?.[d]?.[h])))));
  }
  function build(key, names, hours) {
    const { width: w, height: h } = chart, measure = measurer(root);
    plot.replaceChildren();
    chart.layout = null;
    const side = Math.ceil(Math.max(...names.map(s => measure(s, 11)))) + 10, bottom = 18;
    const px = (w - side) / 24, py = (h - bottom) / 7, reach = Math.max(2, Math.min(px, py) / 2 - 1.5);
    const layer = svg(plot, "svg", { width: w, height: h, viewBox: `0 0 ${w} ${h}` }, "orbit-ui-chart-svg");
    const grid = svg(layer, "g", {}, "orbit-ui-chart-grid"), every = py >= 13 ? 1 : 2;
    names.forEach((s, d) => { if (d % every === 0) label(grid, 0, (d + 0.5) * py, s, "orbit-ui-chart-tick", "start", ".32em"); });
    const step = [1, 2, 3, 4, 6, 12].find(sz => sz * px >= measure(hours[23], 11) + 8) || 12;
    for (let hr = 0; hr < 24; hr += step) label(grid, side + (hr + 0.5) * px, h - 4, hours[hr], "orbit-ui-chart-tick mod-x", "middle");
    const dots = svg(layer, "g", {}, "orbit-ui-punch-dots"), cells = [];
    for (let d = 0; d < 7; d++) for (let hr = 0; hr < 24; hr++) {
      const x = side + (hr + 0.5) * px, y = (d + 0.5) * py;
      cells.push({ day: d, hour: hr, value: 0, share: 0, x, y, r: 1.1, node: svg(dots, "circle", { cx: x, cy: y, r: 1.1 }, "orbit-ui-punch-dot is-empty") });
    }
    const ring = svg(layer, "circle", { r: 0 }, "orbit-ui-punch-ring");
    const hit = svg(layer, "rect", { x: side, y: 0, width: w - side, height: h - bottom }, "orbit-ui-chart-hit");
    chart.layout = { key, cells, ring, dots, reach, names, shown: -1 };
    bindHit(chart, hit, { nearest: e => { const [x, y] = pointerIn(chart, e); return clampNum(Math.floor(y / py), 0, 6) * 24 + clampNum(Math.floor((x - side) / px), 0, 23); }, show, clear });
  }
  function paint(matrix) {
    const o = chart.options, l = chart.layout, max = Math.max(0, ...matrix.flat());
    if (o.color) l.dots.style.setProperty("--orbit-ui-punch", o.color); else l.dots.style.removeProperty("--orbit-ui-punch");
    for (const e of l.cells) {
      const v = matrix[e.day][e.hour], share = max ? Math.sqrt(v / max) : 0;
      if (e.value === v && e.share === share) continue;
      const r = v > 0 ? Math.max(1.75, share * l.reach) : 1.1;
      e.value = v;
      e.share = share;
      e.r = r;
      e.node.setAttribute("r", String(rnd(r)));
      e.node.setAttribute("class", v > 0 ? "orbit-ui-punch-dot" : "orbit-ui-punch-dot is-empty");
      e.node.style.opacity = v > 0 ? String(rnd(0.45 + 0.55 * share)) : "";
    }
    l.shown = -1;
  }
  function show(i, cx, cy) {
    const l = chart.layout, e = l?.cells[i];
    if (!e) return;
    if (cx === undefined) [cx, cy] = screen(chart, e.x, e.y);
    setNumAttrs(l.ring, { cx: e.x, cy: e.y, r: Math.max(e.r + 2.5, 5) });
    l.ring.classList.add("is-shown");
    const hh = n => String(n).padStart(2, "0");
    tip.show(cx, cy, i === l.shown ? null : p => {
      tipTitle(p, `${l.names[e.day]} ${hh(e.hour)}:00–${hh(e.hour + 1)}:00`);
      tipRow(p, { color: chart.options.color || ACCENT, shape: "dot", label: "", value: fmtVal(chart.options, e.value) });
    });
    l.shown = i;
  }
  function clear() { tip.hide(); if (chart.layout) { chart.layout.ring.classList.remove("is-shown"); chart.layout.shown = -1; } }
  keyboard(chart, {
    steps: { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -24, ArrowDown: 24 },
    count: () => chart.layout?.cells.length || 0,
    start: () => (chart.layout?.cells || []).reduce((b, e, i, arr) => (e.value > (arr[b]?.value ?? -1) ? i : b), 0),
    show: i => show(i), pick: () => {}, clear,
  });
  chart.redraw();
  return chart.api;
}

function network(parent, options = {}) {
  const chart = chartShell(parent, "network", options, { draw, fallback: 260, focusable: true });
  const { root, plot, tip } = chart;
  function draw() {
    const o = chart.options, { width: w, height: h } = chart, measure = measurer(root), inputs = [w, h, o.nodes, o.links, o.selected];
    if (chart.layout && sameInputs(chart.layout.inputs, inputs)) return;
    plot.replaceChildren();
    chart.layout = null;
    const nodes = (o.nodes || []).filter(n => n?.id != null).map((n, index) => ({ ...n, index }));
    if (!nodes.length) { empty(plot); return; }
    const byId = new Map(nodes.map(n => [n.id, n])), byKey = new Map(nodes.map(n => [String(n.id), n]));
    const links = (o.links || [])
      .filter(l => byId.has(l.source) && byId.has(l.target) && l.source !== l.target && num(l.value) > 0)
      .map(l => ({ ...l, value: num(l.value), a: byId.get(l.source), b: byId.get(l.target) }))
      .sort((p, q) => p.value - q.value);
    const topN = Math.max(0, ...nodes.map(n => num(n.value))) || 1, topL = Math.max(0, ...links.map(l => l.value)) || 1;
    const withIcons = nodes.some(n => n.icon?.nodeType === 1), largest = clampNum(Math.min(w, h) * 0.07, 12, 22), smallest = withIcons ? 11 : 5;
    const longest = clampNum(w * 0.24, 48, 120), count = nodes.length, cx = w / 2, cy = h / 2;
    for (const n of nodes) {
      n.r = smallest + (largest - smallest) * Math.sqrt(Math.max(0, num(n.value)) / topN);
      n.text = truncate(measure, n.label ?? String(n.id), longest, 11.5, 500);
      n.wide = measure(n.text, 11.5, 500);
      n.angle = count === 1 ? 0 : -Math.PI / 2 + (2 * Math.PI * n.index) / count;
    }
    let ring = count === 1 ? 0 : Math.min(cx, cy) - largest;
    for (const n of count === 1 ? [] : nodes) {
      const c = Math.cos(n.angle), s = Math.sin(n.angle), pad = n.r + 6;
      if (c > 0.3) ring = Math.min(ring, (w - 4 - cx - pad - n.wide) / c);
      else if (c < -0.3) ring = Math.min(ring, (cx - 4 - pad - n.wide) / -c);
      else if (Math.abs(c) > 0.01) ring = Math.min(ring, (cx - 4 - n.wide / 2) / Math.abs(c));
      if (Math.abs(c) <= 0.3 && s > 0) ring = Math.min(ring, (h - 4 - cy - pad - 13) / s);
      else if (Math.abs(c) <= 0.3 && s < 0) ring = Math.min(ring, (cy - 4 - pad - 13) / -s);
      else if (Math.abs(s) > 0.01) ring = Math.min(ring, (s > 0 ? h - 4 - cy - n.r : cy - 4 - n.r) / Math.abs(s));
    }
    const minRing = count <= 1 ? 0 : Math.min(Math.max(16, Math.min(cx, cy) - smallest), Math.max(16, (smallest * 2.4) / (2 * Math.sin(Math.PI / count))));
    ring = Math.max(ring, minRing);
    for (const n of nodes) { n.x = cx + ring * Math.cos(n.angle); n.y = cy + ring * Math.sin(n.angle); }
    const layer = svg(plot, "svg", { width: w, height: h, viewBox: `0 0 ${w} ${h}` }, "orbit-ui-chart-svg");
    const linkGroup = svg(layer, "g", {}, "orbit-ui-net-links"), hitGroup = svg(layer, "g", {}, "orbit-ui-net-hits");
    links.forEach((lk, i) => {
      const mx = (lk.a.x + lk.b.x) / 2, my = (lk.a.y + lk.b.y) / 2, qx = mx + (cx - mx) * 0.45, qy = my + (cy - my) * 0.45;
      const d = `M${rnd(lk.a.x)},${rnd(lk.a.y)}Q${rnd(qx)},${rnd(qy)} ${rnd(lk.b.x)},${rnd(lk.b.y)}`, share = lk.value / topL;
      lk.path = svg(linkGroup, "path", { d }, "orbit-ui-net-link");
      lk.path.style.strokeWidth = `${rnd(1 + 4.5 * Math.sqrt(share))}px`;
      lk.path.style.setProperty("--orbit-ui-net-alpha", String(rnd(0.16 + 0.44 * share)));
      svg(hitGroup, "path", { d, "data-link": i }, "orbit-ui-net-hit");
    });
    const nodeGroup = svg(layer, "g", {}, "orbit-ui-net-nodes"), overlay = el(plot, "div", "orbit-ui-net-icons");
    for (const n of nodes) {
      const g = svg(nodeGroup, "g", {}, "orbit-ui-net-node");
      g.dataset.id = String(n.id);
      if (String(n.id) === String(o.selected)) svg(g, "circle", { cx: n.x, cy: n.y, r: n.r + 4 }, "orbit-ui-net-selected");
      svg(g, "circle", { cx: n.x, cy: n.y, r: n.r }, "orbit-ui-net-dot").style.fill = n.color || ACCENT;
      const c = Math.cos(n.angle), s = Math.sin(n.angle), pad = n.r + 6;
      const [lx, ly, anc] = count === 1 ? [n.x, n.y + n.r + 14, "middle"] : c > 0.3 ? [n.x + pad, n.y, "start"] : c < -0.3 ? [n.x - pad, n.y, "end"] : [n.x, s < 0 ? n.y - pad - 2 : n.y + pad + 4, "middle"];
      label(g, lx, ly, n.text, "orbit-ui-net-label", anc, ".32em");
      svg(g, "circle", { cx: n.x, cy: n.y, r: Math.max(n.r + 4, 12) }, "orbit-ui-net-target");
      if (n.icon?.nodeType === 1) {
        const box = el(overlay, "div", "orbit-ui-net-icon");
        box.dataset.id = String(n.id);
        box.style.cssText = `left: ${rnd(n.x - n.r)}px; top: ${rnd(n.y - n.r)}px; width: ${rnd(n.r * 2)}px; height: ${rnd(n.r * 2)}px;`;
        box.appendChild(typeof n.icon.cloneNode === "function" ? n.icon.cloneNode(true) : n.icon);
      }
    }
    layer.addEventListener("pointermove", e => {
      const ng = e.target?.closest?.(".orbit-ui-net-node"), lkEl = !ng && e.target?.closest?.(".orbit-ui-net-hit");
      if (!ng && !lkEl) { if (chart.active === null) clear(); else showNode(nodes[chart.active]); return; }
      if (chart.active !== null && docOf(root).activeElement !== root) chart.active = null;
      if (ng) { const n = byKey.get(ng.dataset.id); if (n) showNode(n, e.clientX, e.clientY); }
      else { const lk = links[Number(lkEl.getAttribute("data-link"))]; if (lk) showLink(lk, e.clientX, e.clientY); }
    });
    layer.addEventListener("pointerleave", () => { if (chart.active === null) clear(); else showNode(nodes[chart.active]); });
    layer.addEventListener("click", e => { const ng = e.target?.closest?.(".orbit-ui-net-node"), n = ng && byKey.get(ng.dataset.id); if (n) chart.options.onPick?.(n.id); });
    chart.layout = { nodes, links, layer, overlay, shown: null, inputs };
    if (o.selected != null && byId.has(o.selected)) emphasise(byId.get(o.selected), "is-picked");
  }
  function emphasise(node, mode = "is-focus") {
    const { layer, overlay, links } = chart.layout, near = new Set([String(node.id)]);
    layer.classList.add(mode);
    overlay.classList.add(mode);
    for (const lk of links) {
      const on = lk.a === node || lk.b === node;
      lk.path.classList.toggle(`${mode}-on`, on);
      if (on) {
        near.add(String(lk.a.id));
        near.add(String(lk.b.id));
        lk.path.style.setProperty(mode === "is-focus" ? "--orbit-ui-net-focus" : "--orbit-ui-net-pick", node.color || ACCENT);
      }
    }
    for (const g of [...layer.querySelectorAll(".orbit-ui-net-node"), ...overlay.children]) g.classList.toggle(`${mode}-near`, near.has(g.dataset.id));
  }
  function showNode(n, cx, cy) {
    const l = chart.layout;
    if (!l) return;
    if (cx === undefined) [cx, cy] = screen(chart, n.x + n.r, n.y);
    if (l.shown !== n) { clear(false); emphasise(n); }
    const top = l.links.filter(lk => lk.a === n || lk.b === n).sort((p, q) => q.value - p.value).slice(0, 4);
    tip.show(cx, cy, l.shown === n ? null : p => {
      tipTitle(p, n.label ?? String(n.id));
      tipRow(p, { color: n.color || ACCENT, shape: "dot", label: t("Total"), value: fmtVal(chart.options, num(n.value)) });
      for (const lk of top) { const o = lk.a === n ? lk.b : lk.a; tipRow(p, { color: o.color, shape: "line", label: o.label ?? String(o.id), value: fmtVal(chart.options, lk.value) }); }
    });
    l.shown = n;
  }
  function showLink(lk, cx, cy) {
    const l = chart.layout;
    if (!l) return;
    if (l.shown !== lk) {
      clear(false);
      l.layer.classList.add("is-focus");
      l.overlay.classList.add("is-focus");
      lk.path.classList.add("is-focus-on");
      lk.path.style.setProperty("--orbit-ui-net-focus", "var(--text-muted)");
      for (const g of [...l.layer.querySelectorAll(".orbit-ui-net-node"), ...l.overlay.children]) {
        g.classList.toggle("is-focus-near", g.dataset.id === String(lk.a.id) || g.dataset.id === String(lk.b.id));
      }
    }
    tip.show(cx, cy, l.shown === lk ? null : p => {
      tipTitle(p, `${lk.a.label ?? lk.a.id} ↔ ${lk.b.label ?? lk.b.id}`);
      const parts = Array.isArray(lk.parts) ? lk.parts.filter(x => num(x.value) > 0) : [];
      for (const x of parts) tipRow(p, { label: x.label ?? "", value: fmtVal(chart.options, num(x.value)) });
      tipRow(p, { label: t("Total"), value: fmtVal(chart.options, lk.value) }).classList.toggle("is-total", parts.length > 0);
    });
    l.shown = lk;
  }
  function clear(hide = true) {
    if (hide) tip.hide();
    const l = chart.layout;
    if (!l) return;
    l.layer.classList.remove("is-focus");
    l.overlay.classList.remove("is-focus");
    for (const n of [...l.layer.querySelectorAll(".is-focus-on, .is-focus-near"), ...l.overlay.querySelectorAll(".is-focus-near")]) {
      n.classList.remove("is-focus-on", "is-focus-near");
    }
    l.shown = null;
  }
  keyboard(chart, {
    steps: { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 },
    count: () => chart.layout?.nodes.length || 0,
    start: () => Math.max(0, chart.layout?.nodes.findIndex(n => String(n.id) === String(chart.options.selected)) ?? 0),
    show: i => { const n = chart.layout?.nodes[i]; if (n) showNode(n); },
    pick: i => chart.options.onPick?.(chart.layout?.nodes[i]?.id),
    clear: () => clear(),
  });
  chart.redraw();
  return chart.api;
}

const cloudLru = new Map();
const bitMask32 = (lo, hi) => (lo > hi ? 0 : hi - lo >= 31 ? 0xFFFFFFFF : (((1 << (hi - lo + 1)) - 1) << lo)) >>> 0;

function placeCloud(words, width, height, minSize, maxSize, scale, measure) {
  const cover = new Uint32Array(64), inner = new Uint32Array(64), boxes = [], out = [];
  const cx = width / 2, cy = height / 2, sx = 64 / Math.max(1, width), sy = 32 / Math.max(1, height);
  const stretch = Math.sqrt(clampNum(width / Math.max(1, height), 0.5, 4)), top = num(words[0].value), maxR = Math.max(width, height);
  words.forEach((word, rank) => {
    const tier = rank < words.length / 3 ? 1 : rank < (words.length * 2) / 3 ? 2 : 3, weight = tier === 1 ? 600 : tier === 2 ? 500 : 400;
    const size = Math.max(10, (minSize + (maxSize - minSize) * Math.sqrt(num(word.value) / top)) * scale);
    const wide = Math.ceil(measure(word.text, size, weight)) + 8, high = Math.ceil(size * 1.22) + 2;
    for (let step = 0; step < 1600; step++) {
      const ang = step * 0.32 + rank * 0.7, reach = 2.4 * step * 0.32;
      if (reach > maxR) break;
      const x = cx + reach * Math.cos(ang) * stretch - wide / 2, y = cy + reach * Math.sin(ang) / stretch - high / 2;
      if (x < 0 || y < 0 || x + wide > width || y + high > height) continue;
      const gx0 = Math.floor(x * sx), gx1 = Math.min(63, Math.floor((x + wide - 0.01) * sx));
      const gy0 = Math.floor(y * sy), gy1 = Math.min(31, Math.floor((y + high - 0.01) * sy));
      const mLo = bitMask32(gx0, Math.min(31, gx1)), mHi = bitMask32(Math.max(0, gx0 - 32), gx1 - 32);
      let solid = false, touched = false;
      for (let r = gy0; r <= gy1; r++) {
        const i = r * 2;
        if ((inner[i] & mLo) | (inner[i + 1] & mHi)) { solid = true; break; }
        if ((cover[i] & mLo) | (cover[i + 1] & mHi)) touched = true;
      }
      if (solid || (touched && boxes.some(b => x < b.x + b.w && x + wide > b.x && y < b.y + b.h && y + high > b.y))) continue;
      for (let r = gy0; r <= gy1; r++) { const i = r * 2; cover[i] |= mLo; cover[i + 1] |= mHi; }
      const ix0 = Math.ceil(x * sx), ix1 = Math.min(63, Math.floor((x + wide) * sx) - 1);
      const iy0 = Math.ceil(y * sy), iy1 = Math.min(31, Math.floor((y + high) * sy) - 1);
      if (ix0 <= ix1 && iy0 <= iy1) {
        const iLo = bitMask32(ix0, Math.min(31, ix1)), iHi = bitMask32(Math.max(0, ix0 - 32), ix1 - 32);
        for (let r = iy0; r <= iy1; r++) { const i = r * 2; inner[i] |= iLo; inner[i + 1] |= iHi; }
      }
      boxes.push({ x, y, w: wide, h: high });
      out.push({ text: word.text, value: word.value, rank, tier, size, weight, x, y, w: wide, h: high });
      break;
    }
  });
  return out;
}

function wordCloud(parent, options = {}) {
  const chart = chartShell(parent, "cloud", { max: 60, minSize: 12, maxSize: 34, ...options }, {
    draw, fallback: 220, controls: o => typeof o.onPick === "function" || (Array.isArray(o.words) && o.words.length > 0),
  });
  const { root, plot, tip } = chart;
  function draw() {
    const o = chart.options, measure = measurer(root);
    const inputs = [chart.width, chart.height, o.words, o.max, o.minSize, o.maxSize, o.color, typeof o.onPick === "function"];
    if (chart.layout && sameInputs(chart.layout.inputs, inputs)) return;
    plot.replaceChildren();
    chart.layout = null;
    const words = (o.words || [])
      .filter(w => w && String(w.text ?? "").trim() && num(w.value) > 0)
      .map(w => ({ text: String(w.text), value: num(w.value) }))
      .sort((p, q) => q.value - p.value || p.text.localeCompare(q.text))
      .slice(0, Math.max(1, num(o.max) || 60));
    if (!words.length) { empty(plot); return; }
    const key = `${chart.width}x${chart.height}:${num(o.minSize)}:${num(o.maxSize)}:${chartFont(root)}:${words.map(w => `${w.text}\0${w.value}`).join("\x01")}`;
    let placed = cloudLru.get(key);
    if (placed) { cloudLru.delete(key); cloudLru.set(key, placed); }
    else {
      let scale = 1;
      placed = [];
      for (let a = 0; a < 6; a++) {
        placed = placeCloud(words, chart.width, chart.height, num(o.minSize), num(o.maxSize), scale, measure);
        if (placed.length >= Math.ceil(words.length * 0.9)) break;
        scale *= 0.88;
      }
      placed.sort((p, q) => p.rank - q.rank);
      cloudLru.set(key, placed);
      if (cloudLru.size > 8) cloudLru.delete(cloudLru.keys().next().value);
    }
    const box = el(plot, "div", "orbit-ui-cloud"), byNode = new Map();
    if (o.color) box.style.setProperty("--orbit-ui-cloud", o.color);
    let described = null;
    const items = placed.map((item, i) => {
      const node = el(box, o.onPick ? "button" : "span", `orbit-ui-cloud-word is-tier-${item.tier}`, item.text);
      node.style.cssText = `left: ${rnd(item.x)}px; top: ${rnd(item.y)}px; width: ${item.w}px; height: ${item.h}px; font-size: ${rnd(item.size)}px; font-weight: ${item.weight};`;
      node.tabIndex = i ? -1 : 0;
      if (o.onPick) node.type = "button";
      byNode.set(node, item);
      return node;
    });
    const describe = (item, x, y) => {
      tip.show(x, y, described === item ? null : p => { tipTitle(p, item.text); tipRow(p, { label: "", value: fmtVal(chart.options, item.value) }); });
      described = item;
    };
    const leave = () => { tip.hide(); described = null; };
    box.addEventListener("pointermove", e => { const item = byNode.get(e.target); if (item) describe(item, e.clientX, e.clientY); });
    box.addEventListener("pointerleave", leave);
    if (o.onPick) box.addEventListener("click", e => { const item = byNode.get(e.target); if (item) chart.options.onPick?.(item.text); });
    box.addEventListener("focusin", e => { const item = byNode.get(e.target); if (!item) return; const r = e.target.getBoundingClientRect(); describe(item, r.left + r.width / 2, r.bottom); });
    box.addEventListener("focusout", leave);
    box.addEventListener("keydown", e => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], i = items.indexOf(e.target);
      if (!step || i < 0) return;
      e.preventDefault();
      const next = items[(i + step + items.length) % items.length];
      items.forEach(n => { n.tabIndex = n === next ? 0 : -1; });
      next.focus();
    });
    chart.layout = { placed, inputs };
  }
  chart.redraw();
  return chart.api;
}

module.exports = { CHART_RESIZE_REDRAW_MS, sparkline, lineChart, columnChart, calendarHeatmap, punchCard, network, wordCloud };
