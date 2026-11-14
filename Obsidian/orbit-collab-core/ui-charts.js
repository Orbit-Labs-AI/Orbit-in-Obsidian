"use strict";

const coreCharts = require("../orbit-core/ui/ui-charts");
const { t } = require("../orbit-core/runtime/i18n");
const { frameBatched } = require("../orbit-core/runtime/schedule");
const { el } = require("../orbit-core/ui/ui-kit");
const { chartTip, tipRow, tipTitle, formatNumber, legend } = require("../orbit-core/ui/ui-widgets");
const { uiState } = require("../orbit-core/ui/state");
const { levelsOf, levelOf } = require("../orbit-core/stats/levels");

const docOf = node => node?.doc || (node?.getRootNode?.()?.nodeType === 9 ? node.getRootNode() : null) || globalThis.activeDocument || globalThis.document;
const winOf = node => node?.win || docOf(node).defaultView || globalThis;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const num = value => { const number = Number(value); return Number.isFinite(number) ? number : 0; };
const round = value => Math.round(value * 10) / 10;
const SVG_NS = "http://www.w3.org/2000/svg";

function svgNode(doc, tag, attributes = {}, className = "") {
  const node = doc.createElementNS(SVG_NS, tag);
  if (className) node.setAttribute("class", className);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined && value !== null) node.setAttribute(name, typeof value === "number" ? String(round(value)) : String(value));
  }
  return node;
}

const contexts = new WeakMap(), MEASURED = 4000;
function measurer(root) {
  const doc = docOf(root), family = winOf(root).getComputedStyle(root).fontFamily || "sans-serif";
  let state = contexts.get(doc);
  if (!state) { state = { context: doc.createElement("canvas").getContext?.("2d") || null, widths: new Map(), font: "" }; contexts.set(doc, state); }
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
  const tangents = new Array(n);
  tangents[0] = 0; tangents[n - 1] = 0;
  for (let i = 1; i < n - 1; i++) tangents[i] = slope3(points[i - 1], points[i], points[i + 1]);
  tangents[0] = slope2(points[0], points[1], tangents[1]);
  tangents[n - 1] = slope2(points[n - 2], points[n - 1], tangents[n - 2]);
  const parts = [`M${round(points[0][0])},${round(points[0][1])}`];
  for (let i = 1; i < n; i++) {
    const [x0, y0] = points[i - 1], [x1, y1] = points[i], dx = (x1 - x0) / 3;
    parts.push(`C${round(x0 + dx)},${round(y0 + dx * tangents[i - 1])},${round(x1 - dx)},${round(y1 - dx * tangents[i])},${round(x1)},${round(y1)}`);
  }
  return parts.join("");
}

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

function sparkline(parent, options = {}) {
  const doc = docOf(parent);
  const root = el(parent, "div", "orbit-ui-chart mod-spark");
  root.setAttribute("role", "group");
  const plot = el(root, "div", "orbit-ui-chart-plot");
  const tip = chartTip(root);
  const uid = ++uiState(doc).chartSerial;
  const win = winOf(root);
  const o = { area: true, height: 32, highlightLast: true, ...options };
  let width = 0, height = 0, observer = null, done = false, live = null, shown = -1;

  const dress = () => {
    if (o.label) { root.setAttribute("aria-label", o.label); plot.setAttribute("aria-label", o.label); }
    else { root.removeAttribute("aria-label"); plot.removeAttribute("aria-label"); }
    plot.setAttribute("role", "img");
    if (num(o.height) > 0) { root.style.height = `${num(o.height)}px`; root.classList.add("has-height"); }
  };

  function computePoints(values, w, h) {
    const n = values.length, pad = o.highlightLast ? 6 : 2;
    let high = 0, low = 0;
    for (let i = 0; i < n; i++) { if (values[i] > high) high = values[i]; if (values[i] < low) low = values[i]; }
    const spanY = high - low || 1, spanX = w - 2 * pad, innerH = h - 2 * pad;
    const pts = new Array(n);
    for (let i = 0; i < n; i++) pts[i] = [pad + (i * spanX) / (n - 1), h - pad - ((values[i] - low) / spanY) * innerH];
    return { pts, pad };
  }

  function applyGeometry(values) {
    const { pts, pad } = computePoints(values, width, height);
    const n = values.length, color = o.color || "var(--orbit-ui-data-accent)", d = curve(pts);
    live.values = values; live.points = pts; live.pad = pad; live.color = color; shown = -1;
    live.linePath.setAttribute("d", d);
    live.linePath.style.stroke = color;
    if (live.areaPath) {
      live.areaPath.setAttribute("d", `${d}L${round(pts[n - 1][0])},${height}L${round(pts[0][0])},${height}Z`);
      live.stop0.style.cssText = `stop-color: ${color}; stop-opacity: .22`;
      live.stop1.style.cssText = `stop-color: ${color}; stop-opacity: 0`;
    }
    if (live.endDot) {
      live.endDot.setAttribute("cx", String(round(pts[n - 1][0])));
      live.endDot.setAttribute("cy", String(round(pts[n - 1][1])));
      live.endDot.style.fill = color;
    }
    live.hoverDot.style.fill = color;
    live.hoverDot.classList.remove("is-shown");
  }

  function draw() {
    const values = (o.values || []).map(num), n = values.length;
    if (live && n >= 2 && live.area === Boolean(o.area) && live.highlightLast === Boolean(o.highlightLast) && live.w === width && live.h === height && live.layer.parentNode === plot) {
      applyGeometry(values);
      return;
    }
    plot.replaceChildren();
    live = null;
    const layer = svgNode(doc, "svg", { width, height, viewBox: `0 0 ${width} ${height}` }, "orbit-ui-chart-svg");
    if (n < 2) { plot.appendChild(layer); return; }
    const frag = typeof doc.createDocumentFragment === "function" ? doc.createDocumentFragment() : null;
    const dst = frag || layer;
    let areaPath = null, stop0 = null, stop1 = null, endDot = null;
    if (o.area) {
      const id = `orbit-ui-chart-${uid}-wash`, defs = svgNode(doc, "defs"), grad = svgNode(doc, "linearGradient", { id, x1: 0, y1: 0, x2: 0, y2: 1 });
      stop0 = svgNode(doc, "stop", { offset: 0 }); stop1 = svgNode(doc, "stop", { offset: 1 });
      grad.appendChild(stop0); grad.appendChild(stop1); defs.appendChild(grad); dst.appendChild(defs);
      areaPath = svgNode(doc, "path", { fill: `url(#${id})` }, "orbit-ui-chart-area");
      dst.appendChild(areaPath);
    }
    const linePath = svgNode(doc, "path", {}, "orbit-ui-chart-line");
    dst.appendChild(linePath);
    if (o.highlightLast) {
      endDot = svgNode(doc, "circle", { r: 4 }, "orbit-ui-chart-dot mod-spark");
      dst.appendChild(endDot);
    }
    const hoverDot = svgNode(doc, "circle", { cx: 0, cy: 0, r: 4 }, "orbit-ui-chart-dot mod-spark is-hover");
    const hit = svgNode(doc, "rect", { x: 0, y: 0, width, height }, "orbit-ui-chart-hit");
    dst.appendChild(hoverDot);
    dst.appendChild(hit);
    if (frag) layer.appendChild(frag);
    plot.appendChild(layer);
    live = { layer, areaPath, stop0, stop1, linePath, endDot, hoverDot, area: Boolean(o.area), highlightLast: Boolean(o.highlightLast), w: width, h: height, values: [], points: [], pad: 6, color: "" };
    applyGeometry(values);
    hit.addEventListener("pointermove", event => {
      if (!live || live.values.length < 2) return;
      const box = plot.getBoundingClientRect(), px = event.clientX - box.left, len = live.values.length;
      const index = clamp(Math.round(((px - live.pad) / Math.max(1, width - 2 * live.pad)) * (len - 1)), 0, len - 1);
      live.hoverDot.setAttribute("cx", String(round(live.points[index][0])));
      live.hoverDot.setAttribute("cy", String(round(live.points[index][1])));
      live.hoverDot.classList.add("is-shown");
      tip.show(event.clientX, event.clientY, index === shown ? null : panel => {
        if (o.x?.[index] !== undefined) tipTitle(panel, String(o.x[index]));
        tipRow(panel, { color: live.color, label: o.seriesLabel ?? "", value: (o.format || (v => formatNumber(v, { compact: false })))(live.values[index]) });
      });
      shown = index;
    });
    hit.addEventListener("pointerleave", () => { if (live) live.hoverDot.classList.remove("is-shown"); tip.hide(); shown = -1; });
  }

  function redraw(force) {
    const w = plot.clientWidth;
    let h = plot.clientHeight;
    if (w && !h && !root.classList.contains("has-height") && !root.style.height) { root.style.height = "32px"; h = 32; }
    if (!force && w === width && h === height) return;
    width = w; height = h;
    if (width > 0 && height > 0) draw();
  }
  const scheduleRedraw = frameBatched(() => { if (!root.isConnected) { pause(); return; } redraw(false); }, () => win);
  const arm = () => { if (!observer && !done && win.ResizeObserver) { observer = new win.ResizeObserver(() => scheduleRedraw()); observer.observe(plot); } };
  const pause = () => { scheduleRedraw.cancel(); observer?.disconnect(); observer = null; tip.hide(); };
  dress(); arm();
  const api = {
    el: root,
    update(next = {}) {
      const sameValues = next.values !== undefined && next.values === o.values;
      const sameColor = (next.color ?? o.color) === o.color;
      const sameHeight = (next.height ?? o.height) === o.height;
      const sameArea = (next.area ?? o.area) === o.area && (next.highlightLast ?? o.highlightLast) === o.highlightLast;
      Object.assign(o, next);
      dress(); arm();
      if (sameValues && sameColor && sameHeight && sameArea && live && plot.clientWidth === width && plot.clientHeight === height) return api;
      redraw(true);
      return api;
    },
    destroy() { done = true; pause(); root.remove(); },
  };
  return api;
}

function columnChart(parent, options = {}) {
  const doc = docOf(parent), root = el(parent, "div", "orbit-ui-chart mod-columns");
  root.setAttribute("role", "group"); root.tabIndex = 0;
  const plot = el(root, "div", "orbit-ui-chart-plot"), tip = chartTip(root), win = winOf(root);
  const o = { stacked: true, ...options };
  let width = 0, height = 0, observer = null, done = false, active = null, layout = null;
  const hidden = new Set();
  let keys = null;

  const syncKeys = () => {
    const list = o.series || [], want = o.legend ?? list.length >= 2;
    if (!want) { keys?.el.remove(); keys = null; return; }
    if (!keys) {
      keys = legend(root, { items: [], onToggle: (id, on) => { if (on) hidden.delete(id); else hidden.add(id); redraw(true); } });
      root.insertBefore(keys.el, plot);
    }
    keys.set(list.map(item => ({ id: item.id, label: item.label, color: item.color, shape: item.dashed ? "dash" : "square", icon: item.icon, value: item.value, on: !hidden.has(item.id) })));
  };
  const dress = () => {
    if (o.label) { root.setAttribute("aria-label", o.label); plot.setAttribute("aria-label", o.label); }
    else { root.removeAttribute("aria-label"); plot.removeAttribute("aria-label"); }
    plot.setAttribute("role", "img");
    if (num(o.height) > 0) { root.style.height = `${num(o.height)}px`; root.classList.add("has-height"); }
  };
  syncKeys();

  const valueText = value => (o.format || o.yFormat || (v => formatNumber(v, { compact: false })))(value);
  const colPath = (x, y, w, h, r) => {
    const rad = Math.min(r, w / 2, h);
    return `M${round(x)},${round(y + h)}V${round(y + rad)}Q${round(x)},${round(y)} ${round(x + rad)},${round(y)}H${round(x + w - rad)}Q${round(x + w)},${round(y)} ${round(x + w)},${round(y + rad)}V${round(y + h)}Z`;
  };

  function syncSelected() {
    if (!layout) return;
    const sel = o.selected;
    if (Number.isInteger(sel) && sel >= 0 && sel < layout.n) {
      if (!layout.selectedRect) {
        layout.selectedRect = svgNode(doc, "rect", { y: layout.top - 4, height: layout.bottom - layout.top + 4, width: layout.band, rx: 4 }, "orbit-ui-chart-band is-selected");
        layout.bands.appendChild(layout.selectedRect);
      }
      layout.selectedRect.setAttribute("x", String(round(layout.left + sel * layout.band)));
      layout.selectedRect.setAttribute("width", String(round(layout.band)));
    } else if (layout.selectedRect) {
      layout.selectedRect.remove();
      layout.selectedRect = null;
    }
  }

  function draw() {
    const all = o.series || [], series = all.filter(item => !hidden.has(item.id));
    const n = Math.max(o.x?.length || 0, ...all.map(item => item.values?.length || 0));
    plot.replaceChildren(); layout = null;
    const layer = svgNode(doc, "svg", { width, height, viewBox: `0 0 ${width} ${height}` }, "orbit-ui-chart-svg");
    if (!n || !series.length) { plot.appendChild(layer); el(plot, "div", "orbit-ui-chart-empty", t("No data")); return; }
    const kCount = series.length, values = new Array(kCount), totals = new Array(n).fill(0);
    let maxVal = 0, whole = true;
    for (let k = 0; k < kCount; k++) {
      const src = series[k].values, arr = new Array(n);
      for (let i = 0; i < n; i++) {
        const v = Math.max(0, num(src?.[i]));
        arr[i] = v; totals[i] += v;
        if (v > maxVal) maxVal = v;
        if (whole && !Number.isInteger(v)) whole = false;
      }
      values[k] = arr;
    }
    const stacked = o.stacked !== false;
    let max = stacked ? 0 : maxVal;
    if (stacked) for (let i = 0; i < n; i++) if (totals[i] > max) max = totals[i];

    const measure = measurer(root), scale = niceScale(0, max, clamp(Math.floor((height - 30) / 30), 1, 5), whole);
    const maxAbs = Math.max(Math.abs(scale.bottom), Math.abs(scale.top));
    const yFmt = o.yFormat || (maxAbs >= 10000 ? v => formatNumber(v, { compact: "always" }) : v => formatNumber(v, { compact: false }));
    const texts = scale.ticks.map(v => yFmt(v));
    let maxTickW = 0;
    for (let i = 0; i < texts.length; i++) { const tw = measure(texts[i], 11); if (tw > maxTickW) maxTickW = tw; }
    const left = Math.ceil(maxTickW) + 10, top = 8, bottom = height - 22, right = width - 4, span = Math.max(1, right - left);
    const scaleSpan = Math.max(1e-9, scale.top - scale.bottom);
    const xAt = index => left + ((index + 0.5) * span) / n;
    const yAt = value => bottom - ((value - scale.bottom) / scaleSpan) * (bottom - top);

    const grid = svgNode(doc, "g", {}, "orbit-ui-chart-grid"), gridFrag = doc.createDocumentFragment();
    for (let i = 0; i < scale.ticks.length; i++) {
      const value = scale.ticks[i], at = Math.round(yAt(value)) + 0.5;
      gridFrag.appendChild(svgNode(doc, "line", { x1: left, x2: right, y1: at, y2: at }, value === 0 ? "orbit-ui-chart-base" : "orbit-ui-chart-rule"));
      const lbl = svgNode(doc, "text", { x: left - 8, y: at, "text-anchor": "end", dy: ".32em" }, "orbit-ui-chart-tick");
      lbl.textContent = texts[i] ?? "";
      gridFrag.appendChild(lbl);
    }
    const labels = o.x || [];
    let marks = [];
    if (typeof o.xTicks === "function") {
      for (let i = 0; i < n; i++) { const txt = o.xTicks(i); if (txt !== null && txt !== undefined && txt !== false && txt !== "") marks.push([i, String(txt)]); }
    } else if (Array.isArray(o.xTicks)) {
      marks = o.xTicks.filter(i => i >= 0 && i < n).map(i => [i, String(labels[i] ?? "")]);
    } else {
      let widest = 0;
      const sampleStep = Math.max(1, Math.floor(labels.length / 24));
      for (let i = 0; i < labels.length; i += sampleStep) { const w = measure(labels[i] ?? "", 11); if (w > widest) widest = w; }
      if (labels.length) widest = Math.max(widest, measure(labels[labels.length - 1] ?? "", 11));
      const pitch = span / Math.max(1, n);
      let step = Math.max(1, Math.ceil((widest + 16) / Math.max(1, pitch)));
      if (num(o.xTicks) > 0) step = Math.max(step, Math.ceil(n / num(o.xTicks)));
      for (let i = n - 1; i >= 0; i -= step) marks.push([i, String(labels[i] ?? "")]);
    }
    let limit = Infinity;
    for (const [index, text] of marks.sort((a, b) => b[0] - a[0])) {
      const wide = measure(text, 11), centre = clamp(xAt(index), wide / 2, width - wide / 2);
      if (centre + wide / 2 + 8 > limit) continue;
      const lbl = svgNode(doc, "text", { x: centre, y: height - 6, "text-anchor": "middle" }, "orbit-ui-chart-tick mod-x");
      lbl.textContent = text;
      gridFrag.appendChild(lbl);
      limit = centre - wide / 2;
    }
    grid.appendChild(gridFrag);

    const band = span / n, bands = svgNode(doc, "g", {}, "orbit-ui-chart-bands");
    const hover = svgNode(doc, "rect", { y: top - 4, height: bottom - top + 4, width: band, rx: 4 }, "orbit-ui-chart-band");
    bands.appendChild(hover);

    // Batch all columns of each series into a single compound <path> element.
    const marksGroup = svgNode(doc, "g", {}, "orbit-ui-chart-columns"), gap = 2;
    const dParts = Array.from({ length: kCount }, () => []);
    if (stacked) {
      const wide = clamp(band * 0.62, 1, 24);
      for (let i = 0; i < n; i++) {
        if (!(totals[i] > 0)) continue;
        const x = xAt(i) - wide / 2;
        let base = 0, last = -1;
        for (let k = 0; k < kCount; k++) if (values[k][i] > 0) last = k;
        for (let k = 0; k < kCount; k++) {
          const val = values[k][i];
          if (!(val > 0)) continue;
          const y0 = yAt(base), y1 = yAt(base + val), lift = base > 0 ? gap : 0;
          base += val;
          const high = Math.max(1, y0 - y1 - lift);
          dParts[k].push(colPath(x, y0 - lift - high, wide, high, k === last ? 4 : 0));
        }
      }
    } else {
      const wide = clamp((band * 0.8 - gap * (kCount - 1)) / kCount, 1, 24);
      for (let i = 0; i < n; i++) {
        const start = xAt(i) - (wide * kCount + gap * (kCount - 1)) / 2;
        for (let k = 0; k < kCount; k++) {
          const val = values[k][i];
          if (!(val > 0)) continue;
          const high = Math.max(1, bottom - yAt(val));
          dParts[k].push(colPath(start + k * (wide + gap), bottom - high, wide, high, 4));
        }
      }
    }
    for (let k = 0; k < kCount; k++) {
      if (!dParts[k].length) continue;
      const p = svgNode(doc, "path", { d: dParts[k].join("") }, "orbit-ui-chart-column");
      p.style.fill = series[k].color || "var(--orbit-ui-data-accent)";
      marksGroup.appendChild(p);
    }

    const hit = svgNode(doc, "rect", { x: left, y: 0, width: span, height: bottom + 4 }, "orbit-ui-chart-hit");
    layer.appendChild(grid);
    layer.appendChild(bands);
    layer.appendChild(marksGroup);
    layer.appendChild(hit);
    plot.appendChild(layer);
    layout = { n, left, right, top, bottom, xAt, yAt, band, bands, selectedRect: null, series, values, totals, hover, shown: -1 };
    syncSelected();

    const nearest = event => { const box = plot.getBoundingClientRect(); return clamp(Math.floor((event.clientX - box.left - left) / band), 0, n - 1); };
    hit.addEventListener("pointermove", event => {
      if (active !== null && doc.activeElement !== root) active = null;
      show(nearest(event), event.clientX, event.clientY);
    });
    hit.addEventListener("pointerleave", () => { if (active === null) clear(); else show(active); });
    hit.addEventListener("click", event => o.onPick?.(nearest(event)));
  }

  function show(index, clientX, clientY) {
    if (!layout) return;
    const { left, xAt, yAt, band, series, values, totals, hover } = layout;
    hover.setAttribute("x", String(round(left + index * band))); hover.classList.add("is-shown");
    if (clientX === undefined) {
      const box = plot.getBoundingClientRect();
      const topVal = o.stacked === false ? Math.max(...values.map(list => list[index])) : totals[index];
      clientX = box.left + xAt(index); clientY = box.top + yAt(topVal);
    }
    tip.show(clientX, clientY, index === layout.shown ? null : panel => {
      tipTitle(panel, o.tipTitle ? o.tipTitle(index) : String(o.x?.[index] ?? ""));
      series.forEach((item, k) => tipRow(panel, { color: item.color || "var(--orbit-ui-data-accent)", shape: "square", label: item.label ?? "", value: valueText(values[k][index]) }));
      if (o.stacked !== false && series.length > 1) tipRow(panel, { label: t("Total"), value: valueText(totals[index]) }).classList.add("is-total");
    });
    layout.shown = index;
  }
  function clear() {
    tip.hide();
    if (!layout) return;
    layout.hover.classList.remove("is-shown");
    layout.shown = -1;
  }

  root.addEventListener("keydown", event => {
    const total = layout?.n || 0;
    if (!total) return;
    if (event.key === "Escape") { if (active !== null) { event.stopPropagation(); active = null; clear(); } return; }
    if ((event.key === "Enter" || event.key === " ") && active !== null) { event.preventDefault(); o.onPick?.(active); return; }
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? (event.key === "Home" ? -Infinity : event.key === "End" ? Infinity : null);
    if (step === null || step === undefined) return;
    event.preventDefault();
    const start = Number.isInteger(o.selected) ? o.selected : total - 1;
    active = clamp((active ?? start) + (active === null && Number.isFinite(step) ? 0 : step), 0, total - 1);
    show(active);
  });
  root.addEventListener("focus", () => { if (root.matches(":focus-visible") && layout?.n) { active ??= Number.isInteger(o.selected) ? o.selected : layout.n - 1; show(active); } });
  root.addEventListener("blur", () => { active = null; clear(); });

  function redraw(force) {
    const w = plot.clientWidth;
    let h = plot.clientHeight;
    if (w && !h && !root.classList.contains("has-height") && !root.style.height) { root.style.height = "220px"; h = 220; }
    if (!force && w === width && h === height) return;
    width = w; height = h;
    if (width > 0 && height > 0) draw();
  }
  const scheduleRedraw = frameBatched(() => { if (!root.isConnected) { pause(); return; } redraw(false); }, () => win);
  const arm = () => { if (!observer && !done && win.ResizeObserver) { observer = new win.ResizeObserver(() => scheduleRedraw()); observer.observe(plot); } };
  const pause = () => { scheduleRedraw.cancel(); observer?.disconnect(); observer = null; tip.hide(); };
  dress(); arm();

  let lastX = o.x, lastSeries = o.series, lastStacked = o.stacked, lastLegend = o.legend, lastXTicks = o.xTicks, lastYFormat = o.yFormat, lastHeight = o.height;
  const api = {
    el: root,
    update(next = {}) {
      const fastSelected = layout && plot.clientWidth === width && plot.clientHeight === height
        && (next.x === undefined || next.x === lastX)
        && (next.series === undefined || next.series === lastSeries)
        && (next.stacked === undefined || next.stacked === lastStacked)
        && (next.legend === undefined || next.legend === lastLegend)
        && (next.xTicks === undefined || next.xTicks === lastXTicks)
        && (next.yFormat === undefined || next.yFormat === lastYFormat)
        && (next.height === undefined || next.height === lastHeight);
      Object.assign(o, next);
      dress(); arm();
      if (fastSelected) {
        syncSelected();
        return api;
      }
      if ("series" in next || "legend" in next) syncKeys();
      lastX = o.x; lastSeries = o.series; lastStacked = o.stacked; lastLegend = o.legend; lastXTicks = o.xTicks; lastYFormat = o.yFormat; lastHeight = o.height;
      redraw(true);
      return api;
    },
    destroy() { done = true; pause(); root.remove(); },
  };
  return api;
}

function lineChart(parent, options = {}) {
  const doc = docOf(parent), state = { area: false, endLabels: "auto", ...options };
  const forwarded = () => ({
    ...state,
    onPick: index => state.onPick?.(index),
    tipTitle: index => (state.tipTitle ? state.tipTitle(index) : String(state.x?.[index] ?? "")),
    format: state.format ? value => state.format(value) : undefined,
  });
  const inner = coreCharts.lineChart(parent, forwarded());
  const plot = inner.el.querySelector(".orbit-ui-chart-plot");
  let lastX = state.x, lastSeries = state.series, lastArea = state.area, lastEndLabels = state.endLabels, lastLegend = state.legend, lastXTicks = state.xTicks, lastYFormat = state.yFormat, lastHeight = state.height;
  let lastW = plot?.clientWidth || 0, lastH = plot?.clientHeight || 0;

  function syncLineSelected() {
    const svgEl = plot?.querySelector(".orbit-ui-chart-svg");
    const cross = svgEl?.querySelector(".orbit-ui-chart-crosshair");
    const rule = svgEl?.querySelector(".orbit-ui-chart-grid line");
    if (!svgEl || !cross || !rule) return false;
    const all = state.series || [], n = Math.max(state.x?.length || 0, ...all.map(item => item.values?.length || 0));
    let selLine = svgEl.querySelector(".orbit-ui-chart-selected");
    const sel = state.selected;
    if (Number.isInteger(sel) && sel >= 0 && sel < n) {
      const left = Number(rule.getAttribute("x1")), right = Number(rule.getAttribute("x2"));
      const axisX = n <= 1 ? left + (right - left) / 2 : left + (sel * (right - left)) / (n - 1);
      const xStr = String(round(Math.round(axisX) + 0.5));
      if (!selLine) {
        selLine = svgNode(doc, "line", { x1: xStr, x2: xStr, y1: cross.getAttribute("y1"), y2: cross.getAttribute("y2") }, "orbit-ui-chart-selected");
        const defs = svgEl.querySelector("defs");
        svgEl.insertBefore(selLine, defs || cross);
      } else {
        selLine.setAttribute("x1", xStr);
        selLine.setAttribute("x2", xStr);
      }
    } else if (selLine) {
      selLine.remove();
    }
    return true;
  }

  return {
    el: inner.el,
    update(next = {}) {
      const w = plot?.clientWidth || 0, h = plot?.clientHeight || 0;
      const fast = w > 0 && h > 0 && w === lastW && h === lastH
        && (next.x === undefined || next.x === lastX)
        && (next.series === undefined || next.series === lastSeries)
        && (next.area === undefined || next.area === lastArea)
        && (next.endLabels === undefined || next.endLabels === lastEndLabels)
        && (next.legend === undefined || next.legend === lastLegend)
        && (next.xTicks === undefined || next.xTicks === lastXTicks)
        && (next.yFormat === undefined || next.yFormat === lastYFormat)
        && (next.height === undefined || next.height === lastHeight);
      Object.assign(state, next);
      if (state.label) { inner.el.setAttribute("aria-label", state.label); plot?.setAttribute("aria-label", state.label); }
      if (fast && syncLineSelected()) return this;
      inner.update(forwarded());
      lastX = state.x; lastSeries = state.series; lastArea = state.area; lastEndLabels = state.endLabels; lastLegend = state.legend; lastXTicks = state.xTicks; lastYFormat = state.yFormat; lastHeight = state.height;
      lastW = plot?.clientWidth || 0; lastH = plot?.clientHeight || 0;
      return this;
    },
    destroy() { inner.destroy(); },
  };
}

function calendarHeatmap(parent, options = {}) {
  const doc = docOf(parent), state = { weeks: "fit", weekStart: 1, ...options };
  let dayMap = new Map();
  const rebuildDayMap = days => {
    const m = new Map();
    for (const item of days || []) if (item && item.day) m.set(String(item.day), num(item.value));
    dayMap = m;
  };
  rebuildDayMap(state.days);

  const forwarded = () => ({
    ...state,
    onPick: day => state.onPick?.(day),
    tip: state.tip ? day => state.tip(day, dayMap.has(day) ? dayMap.get(day) : null) : undefined,
  });
  const inner = coreCharts.calendarHeatmap(parent, forwarded());
  const plot = inner.el.querySelector(".orbit-ui-chart-plot");
  let cellMap = null, firstKey = "", endKey = "";
  let lastDaysRef = state.days;
  let lastGeom = "";

  const geomKey = () => `${plot?.clientWidth || 0}x${plot?.clientHeight || 0}:${state.end || ""}:${state.weeks}:${state.cell || ""}:${state.weekStart}:${Array.isArray(state.thresholds) ? state.thresholds.join(",") : ""}`;

  function ensureCells() {
    if (cellMap) return cellMap;
    const svgEl = plot?.querySelector(".orbit-ui-chart-svg");
    if (!svgEl) return null;
    const rects = svgEl.querySelectorAll(".orbit-ui-heat-cell[data-day]");
    if (!rects.length) return null;
    cellMap = new Map();
    firstKey = ""; endKey = "";
    for (const rect of rects) {
      const k = rect.dataset.day;
      cellMap.set(k, rect);
      if (!firstKey || k < firstKey) firstKey = k;
      if (!endKey || k > endKey) endKey = k;
    }
    return cellMap;
  }

  function syncHeatSelected() {
    const map = ensureCells();
    const svgEl = plot?.querySelector(".orbit-ui-chart-svg");
    if (!map || !svgEl) return false;
    let selRing = svgEl.querySelector(".orbit-ui-heat-ring.is-selected");
    const selKey = state.selected ? String(state.selected) : "";
    const target = selKey ? map.get(selKey) : null;
    if (target) {
      const x = Number(target.getAttribute("x")) - 1.5, y = Number(target.getAttribute("y")) - 1.5, cellW = Number(target.getAttribute("width")) + 3;
      if (!selRing) {
        selRing = svgNode(doc, "rect", { x, y, width: cellW, height: cellW, rx: 3.5 }, "orbit-ui-heat-ring is-selected");
        const hoverRing = svgEl.querySelector(".orbit-ui-heat-ring:not(.is-selected)");
        svgEl.insertBefore(selRing, hoverRing || svgEl.lastElementChild);
      } else {
        selRing.setAttribute("x", String(round(x)));
        selRing.setAttribute("y", String(round(y)));
      }
    } else if (selRing) {
      selRing.remove();
    }
    return true;
  }

  lastGeom = geomKey();

  return {
    el: inner.el,
    update(next = {}) {
      const prevGeom = lastGeom;
      const prevDaysRef = lastDaysRef;
      Object.assign(state, next);
      if (state.color) inner.el.style.setProperty("--orbit-ui-heat", state.color);
      else inner.el.style.removeProperty("--orbit-ui-heat");
      if (state.label) { inner.el.setAttribute("aria-label", state.label); plot?.setAttribute("aria-label", state.label); }

      const nowGeom = geomKey();
      if (nowGeom === prevGeom && (plot?.clientWidth || 0) > 0 && !next.labels) {
        if (state.days === prevDaysRef && syncHeatSelected()) return this;
        const map = ensureCells();
        if (map) {
          const prevMap = dayMap;
          rebuildDayMap(state.days);
          let samePresence = true;
          for (const k of map.keys()) {
            if (prevMap.has(k) !== dayMap.has(k)) { samePresence = false; break; }
          }
          if (samePresence) {
            let thresholds = state.thresholds;
            if (!Array.isArray(thresholds)) {
              const winVals = [];
              for (const [k, v] of dayMap) if (k >= firstKey && k <= endKey) winVals.push(v);
              thresholds = levelsOf(winVals);
            }
            for (const [k, rect] of map) {
              const lvl = dayMap.has(k) ? String(levelOf(dayMap.get(k), thresholds)) : "none";
              if (rect.dataset.level !== lvl) rect.dataset.level = lvl;
            }
            lastDaysRef = state.days;
            syncHeatSelected();
            return this;
          }
        }
      }

      rebuildDayMap(state.days);
      cellMap = null;
      inner.update(forwarded());
      lastDaysRef = state.days;
      lastGeom = geomKey();
      return this;
    },
    destroy() { cellMap = null; inner.destroy(); },
  };
}

function punchCard(parent, options = {}) {
  const state = { ...options };
  const inner = coreCharts.punchCard(parent, state);
  const plot = inner.el.querySelector(".orbit-ui-chart-plot");
  let lastMatrix = state.matrix, lastColor = state.color, lastW = plot?.clientWidth || 0, lastH = plot?.clientHeight || 0;
  return {
    el: inner.el,
    update(next = {}) {
      const w = plot?.clientWidth || 0, h = plot?.clientHeight || 0;
      if (w > 0 && w === lastW && h === lastH && (next.matrix === undefined || next.matrix === lastMatrix) && (next.color ?? lastColor) === lastColor && !next.labels) {
        Object.assign(state, next);
        return this;
      }
      Object.assign(state, next);
      inner.update(state);
      lastMatrix = state.matrix; lastColor = state.color; lastW = plot?.clientWidth || 0; lastH = plot?.clientHeight || 0;
      return this;
    },
    destroy() { inner.destroy(); },
  };
}

module.exports = { ...coreCharts, sparkline, columnChart, lineChart, calendarHeatmap, punchCard };
