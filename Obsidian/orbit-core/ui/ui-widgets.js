"use strict";
const { setIcon } = require("obsidian");
const { t, language } = require("../runtime/i18n");
const kit = require("./ui-kit");
const { el, iconButton, popover, rows: kitRows, row: kitRow, cell: kitCell, spinner, docOf, winOf, clampNum, svgEl, listenBook } = kit;
const { uiState } = require("./state");
let chartStyles = false;
function ensureKitStyles(target, layer) {
  const rt = require("./kit-styles-runtime");
  if (!chartStyles) {
    chartStyles = true;
    rt.registerKitLayer("charts", [() => require("../styles/charts.css")]);
  }
  return rt.ensureKitStyles(target, layer);
}

const TIP_OFFSET_PX = 14, TIP_MARGIN_PX = 8, SEG_ROOM_PX = 12, LIGHT_LUMA = 0.42;
const COLOR_CACHE_MAX = 512, WIDGET_GLIDE_MS = 100, PAGE_ROWS = 30;
const MINUS = "−", ISO_DAY = /^\d{4}-\d{2}-\d{2}$/, FLIP = "orbit-ui-flip";
const STAT_SIZES = new Set(["s", "m", "l", "hero"]);
const isNum = v => v != null && v !== "" && typeof v !== "boolean" && Number.isFinite(Number(v));

function iconInto(box, icon) {
  box.setAttribute("aria-hidden", "true");
  if (typeof icon === "string") { try { setIcon?.(box, icon); } catch {} }
  else if (icon?.nodeType === 1) box.appendChild(icon);
  return box;
}
function drawSvg(parent, w, h, shapes, cls) {
  const doc = docOf(parent), svg = svgEl(doc, "svg", { viewBox: `0 0 ${w} ${h}`, width: w, height: h, "aria-hidden": "true", ...(cls ? { class: cls } : {}) });
  svg.style.width = `${w}px`;
  svg.style.height = `${h}px`;
  for (const [tag, attrs] of shapes) svg.appendChild(svgEl(doc, tag, attrs));
  parent.appendChild(svg);
  return svg;
}

const formats = new Map();
function numFmt(lang, style, digits) {
  const key = `${lang}\0${style}\0${digits}`;
  let fmt = formats.get(key);
  if (!fmt) {
    const opts = style === "compact" ? { notation: "compact", maximumFractionDigits: digits }
      : style === "percent" ? { style: "percent", maximumFractionDigits: digits } : { maximumFractionDigits: digits };
    formats.set(key, fmt = new Intl.NumberFormat(lang, opts));
  }
  return fmt;
}
const signed = (text, n, sign) => {
  const shown = /[1-9]/.test(text);
  return n < 0 && shown ? MINUS + text : sign && n > 0 && shown ? `+${text}` : text;
};
function formatNumber(val, { compact = true, digits = 1, sign = false } = {}) {
  if (!isNum(val)) return "–";
  const n = Number(val), lang = language(), abs = Math.abs(n);
  const short = compact === "always" || (compact && abs >= 10000);
  let text = numFmt(lang, short ? "compact" : "plain", short || !Number.isInteger(n) ? digits : 0).format(abs);
  if (short && lang !== "en") text = text.replace(/(\d)(?=[^\d\s.,])/u, "$1 ");
  return signed(text, n, sign);
}
function formatPercent(ratio, { digits = 0, sign = false } = {}) {
  if (!isNum(ratio)) return "–";
  const n = Number(ratio), fmt = numFmt(language(), "percent", digits), step = 10 ** -(digits + 2);
  if (!sign && n > 0 && n < step / 2) return `<${fmt.format(step)}`;
  if (!sign && n < 1 && n > 1 - step / 2) return `>${fmt.format(1 - step)}`;
  return signed(fmt.format(Math.abs(n)), n, sign);
}

function chartTip(host) {
  ensureKitStyles(host, "charts");
  const doc = docOf(host), win = winOf(host), panel = doc.createElement("div"), book = listenBook();
  panel.className = "orbit-ui-chart-tip";
  kit.setAttrs(panel, { role: "tooltip", "aria-hidden": "true" });
  const box = { w: 0, h: 0 }, ptr = { x: 0, y: 0 }, view = { w: 0, h: 0 };
  let observer = null, measuring = null;
  const away = e => { if (!host.isConnected || !host.contains(e.target)) hide(); };
  const scrolled = e => { if (!host.isConnected || !panel.contains(e.target)) hide(); };
  function place() {
    const vw = view.w > 0 ? view.w : Infinity, vh = view.h > 0 ? view.h : Infinity;
    let l = ptr.x + TIP_OFFSET_PX, top = ptr.y + TIP_OFFSET_PX;
    if (l + box.w > vw - TIP_MARGIN_PX) l = ptr.x - TIP_OFFSET_PX - box.w;
    if (top + box.h > vh - TIP_MARGIN_PX) top = ptr.y - TIP_OFFSET_PX - box.h;
    l = clampNum(l, TIP_MARGIN_PX, Math.max(TIP_MARGIN_PX, vw - TIP_MARGIN_PX - box.w));
    top = clampNum(top, TIP_MARGIN_PX, Math.max(TIP_MARGIN_PX, vh - TIP_MARGIN_PX - box.h));
    panel.style.transform = `translate(${Math.round(l)}px, ${Math.round(top)}px)`;
  }
  function adopt(w, h) {
    box.w = w;
    box.h = h;
    view.w = Number(win.innerWidth) || 0;
    view.h = Number(win.innerHeight) || 0;
    place();
  }
  function measured(entries) {
    const e = Array.isArray(entries) ? entries.find(x => x?.target === panel) : null;
    if (!e || !panel.isConnected) return;
    const b = Array.isArray(e.borderBoxSize) ? e.borderBoxSize[0] : e.borderBoxSize;
    adopt(Number(b?.inlineSize) || Number(e.contentRect?.width) || 0, Number(b?.blockSize) || Number(e.contentRect?.height) || 0);
  }
  function measureLater() {
    if (measuring) return;
    const sched = require("../runtime/frame").frameScheduler(win);
    measuring = sched.read(() => {
      measuring = null;
      if (!panel.isConnected) return;
      const w = panel.offsetWidth, h = panel.offsetHeight;
      sched.write(() => { if (panel.isConnected) adopt(w, h); });
    });
  }
  function show(clientX, clientY, build) {
    if (!host.isConnected) { hide(); return; }
    ptr.x = clientX;
    ptr.y = clientY;
    if (!panel.isConnected) {
      doc.body.appendChild(panel);
      book.add(doc, "pointermove", away, true);
      book.add(doc, "pointerdown", away, true);
      book.add(doc, "scroll", scrolled, true);
      book.add(win, "pagehide", hide);
      book.add(win, "unload", hide);
      if (typeof win.ResizeObserver === "function") { observer ||= new win.ResizeObserver(measured); observer.observe(panel); }
      else measureLater();
    }
    if (build) { panel.replaceChildren(); build(panel); if (!observer) measureLater(); }
    place();
  }
  function hide() {
    book.clear();
    if (panel.isConnected) panel.remove();
    observer?.disconnect();
    observer = null;
    measuring?.();
    measuring = null;
  }
  return { show, hide, destroy: hide, el: panel };
}

const tipTitle = (panel, text) => el(panel, "div", "orbit-ui-chart-tip-title", text ?? "");
function tipRow(panel, { color, shape = "line", label = "", value = "" } = {}) {
  const line = el(panel, "div", "orbit-ui-chart-tip-row"), key = el(line, "span", "orbit-ui-chart-tip-key");
  key.dataset.shape = shape;
  if (color) key.style.setProperty("--orbit-ui-key", color); else key.classList.add("is-empty");
  el(line, "span", "orbit-ui-chart-tip-label", label);
  el(line, "span", "orbit-ui-chart-tip-value", typeof value === "number" ? formatNumber(value) : value);
  return line;
}

function delta(parent, { value, format = "percent", good = "up", against } = {}) {
  ensureKitStyles(parent, "charts");
  const chip = el(parent, "span", "orbit-ui-delta"), known = isNum(value), n = known ? Number(value) : 0;
  const text = !known ? "–" : format === "number" ? formatNumber(n, { sign: true })
    : n >= 9 ? `×${formatNumber(n + 1, { digits: n + 1 < 100 ? 1 : 0 })}` : formatPercent(n, { sign: true, digits: Math.abs(n) < 0.095 ? 1 : 0 });
  const moved = known && /[1-9]/.test(text), up = n > 0;
  chip.dataset.trend = !moved || good === "none" ? "flat" : up === (good !== "down") ? "good" : "bad";
  if (moved) {
    chip.dataset.direction = up ? "up" : "down";
    drawSvg(chip, 8, 8, [["path", { d: up ? "M4 1.2 7.4 6.6H.6z" : "M4 6.8 .6 1.4h6.8z", fill: "currentColor" }]], "orbit-ui-delta-mark");
  }
  el(chip, "span", "orbit-ui-delta-text", text);
  if (against) chip.setAttribute("aria-label", `${text} ${against}`);
  return chip;
}

function stat(parent, { label, value, unit, delta: change, caption, size } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", `orbit-ui-stat mod-${STAT_SIZES.has(size) ? size : "auto"}`);
  const labelEl = el(root, "div", "orbit-ui-stat-label"), fig = el(root, "div", "orbit-ui-stat-figure");
  const numEl = el(fig, "span", "orbit-ui-stat-number");
  const valEl = el(numEl, "span", "orbit-ui-stat-value"), unitEl = el(numEl, "span", "orbit-ui-stat-unit");
  const capEl = el(root, "div", "orbit-ui-stat-caption"), state = { label, value, unit, delta: change, caption };
  let chip = null;
  function set(changes = {}) {
    for (const k of Object.keys(changes)) if (k in state) state[k] = changes[k];
    labelEl.textContent = state.label ?? "";
    labelEl.hidden = !state.label;
    let main = state.value == null ? "–" : String(state.value), suffix = "";
    if (typeof state.value === "number") {
      main = formatNumber(state.value);
      const sp = language() === "en" ? null : /^(.*\d)\s+([^\d\s]+)$/u.exec(main);
      if (sp) [, main, suffix] = sp;
    }
    valEl.textContent = main;
    unitEl.textContent = [suffix, state.unit].filter(p => p != null && p !== "").join(language() === "en" ? " " : "");
    unitEl.hidden = !unitEl.textContent;
    chip?.remove();
    chip = state.delta != null ? delta(fig, typeof state.delta === "object" ? state.delta : { value: state.delta }) : null;
    capEl.textContent = state.caption ?? "";
    capEl.hidden = !state.caption;
  }
  set();
  return { el: root, set };
}

const colorCache = new Map();
const RGB_RE = /^rgba?\(\s*([\d.]+)(%?)[\s,]+([\d.]+)(%?)[\s,]+([\d.]+)(%?)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i;
const SRGB_RE = /^color\(\s*srgb\s+([-\d.e]+)\s+([-\d.e]+)\s+([-\d.e]+)(?:\s*\/\s*([\d.]+)(%?))?\s*\)$/i;
const HSL_RE = /^hsla?\(\s*([-\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i;
const HEX_RE = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const alpha255 = (v, pct) => (v === undefined ? 255 : Math.round(clampNum(Number(v) / (pct ? 100 : 1), 0, 1) * 255));
const ch255 = (v, pct) => Math.round(clampNum(pct ? (Number(v) / 100) * 255 : Number(v), 0, 255));

function parseColor(text) {
  if (!text || text === "transparent") return text ? [0, 0, 0, 0] : null;
  let m = RGB_RE.exec(text);
  if (m) return [ch255(m[1], m[2]), ch255(m[3], m[4]), ch255(m[5], m[6]), alpha255(m[7], m[8])];
  m = SRGB_RE.exec(text);
  if (m) return [ch255(Number(m[1]) * 255), ch255(Number(m[2]) * 255), ch255(Number(m[3]) * 255), alpha255(m[4], m[5])];
  m = HEX_RE.exec(text);
  if (m) {
    const h = m[1], short = h.length <= 4, byte = i => parseInt(short ? h[i] + h[i] : h.slice(i * 2, i * 2 + 2), 16);
    return [byte(0), byte(1), byte(2), h.length === 4 || h.length === 8 ? byte(3) : 255];
  }
  m = HSL_RE.exec(text);
  if (m) {
    const h = ((Number(m[1]) % 360) + 360) % 360, s = clampNum(Number(m[2]) / 100, 0, 1), l = clampNum(Number(m[3]) / 100, 0, 1);
    const a = s * Math.min(l, 1 - l), f = n => { const k = (n + h / 30) % 12; return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255); };
    return [f(0), f(8), f(4), alpha255(m[4], m[5])];
  }
  return null;
}
function resolvedRgba(color) {
  const text = String(color ?? "").trim().toLowerCase();
  if (colorCache.has(text)) return colorCache.get(text);
  const rgba = parseColor(text);
  if (colorCache.size >= COLOR_CACHE_MAX) colorCache.clear();
  colorCache.set(text, rgba);
  return rgba;
}
const over = (base, rgba) => (rgba && rgba[3] > 0 ? base.map((v, i) => v + (rgba[i] - v) * (rgba[3] / 255)) : base);
function compositedBg(node) {
  const doc = docOf(node), win = winOf(node), layers = [];
  for (let at = node; at?.nodeType === 1; at = at.parentElement) {
    const rgba = resolvedRgba(win.getComputedStyle(at).backgroundColor);
    if (rgba && rgba[3] > 0) layers.push(rgba);
    if (rgba && rgba[3] >= 255) break;
  }
  let col = doc?.body?.classList?.contains("theme-dark") ? [30, 30, 30] : [255, 255, 255];
  for (let i = layers.length - 1; i >= 0; i--) col = over(col, layers[i]);
  return col;
}
const luma = ([r, g, b]) => {
  const lin = v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

function segmentBar(parent, { parts = [], tall = false, format = v => formatNumber(v), print = "share", label, focusable = true } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", `orbit-ui-segbar${tall ? " mod-tall" : ""}`);
  kit.setAttrs(root, { role: "group", "aria-label": label || null });
  const tip = chartTip(root), win = winOf(root);
  let list = [], total = 0, active = 0, observer = null, width = -1, described = null, reading = null, stale = true;
  const blocks = () => [...root.children];
  function describe(part, x, y) {
    const share = total ? part.value / total : 0;
    tip.show(x, y, described === part ? null : p => { tipTitle(p, part.label ?? ""); tipRow(p, { color: part.color, shape: "square", label: formatPercent(share), value: format(part.value, part) }); });
    described = part;
  }
  function measure() {
    reading = null;
    if (!tall) return;
    if (!root.isConnected) { destroy(); return; }
    const surface = compositedBg(root), found = [];
    width = root.clientWidth;
    for (const block of blocks()) {
      const text = block.firstElementChild;
      if (!text) continue;
      found.push({ block, text, clipped: text.scrollWidth + SEG_ROOM_PX > block.clientWidth, light: luma(over(surface, resolvedRgba(win.getComputedStyle(block).backgroundColor))) > LIGHT_LUMA });
    }
    stale = false;
    require("../runtime/frame").frameScheduler(win).write(() => {
      for (const f of found) { f.text.classList.toggle("is-clipped", f.clipped); f.block.classList.toggle("is-light", f.light); }
    });
  }
  const scheduleLayout = () => { if (tall && !reading) reading = require("../runtime/frame").frameScheduler(win).read(measure); };
  function arm() {
    if (!tall || observer || typeof win.ResizeObserver !== "function") return;
    observer = new win.ResizeObserver(entries => {
      if (!root.isConnected) { destroy(); return; }
      const e = Array.isArray(entries) ? entries.find(x => x?.target === root && x.contentRect) : null;
      if (stale || !e || Math.round(e.contentRect.width) !== width) scheduleLayout();
    });
    observer.observe(root);
  }
  function destroy() { reading?.(); reading = null; observer?.disconnect(); observer = null; width = -1; stale = true; tip.destroy(); }
  function set(next) {
    list = (Array.isArray(next) ? next : []).filter(p => Number(p.value) > 0).map(p => ({ ...p, value: Number(p.value) }));
    total = list.reduce((s, p) => s + p.value, 0);
    active = Math.min(active, Math.max(0, list.length - 1));
    described = null;
    root.replaceChildren();
    list.forEach((part, i) => {
      const block = el(root, "span", "orbit-ui-segbar-part"), share = total ? part.value / total : 0;
      block.style.flexGrow = String(part.value);
      if (part.color) block.style.setProperty("--orbit-ui-part", part.color);
      if (part.id !== undefined) block.dataset.id = String(part.id);
      kit.setAttrs(block, { role: "img", "aria-label": `${part.label ?? ""}: ${format(part.value, part)} (${formatPercent(share)})` });
      if (focusable) block.tabIndex = i === active ? 0 : -1;
      if (tall) el(block, "span", "orbit-ui-segbar-text is-clipped", print === "value" ? format(part.value, part) : formatPercent(share));
      const leave = () => { tip.hide(); described = null; };
      block.addEventListener("pointermove", e => describe(part, e.clientX, e.clientY));
      block.addEventListener("pointerleave", leave);
      block.addEventListener("focus", () => { const b = block.getBoundingClientRect(); describe(part, b.left + b.width / 2, b.bottom); });
      block.addEventListener("blur", leave);
    });
    stale = true;
    arm();
    scheduleLayout();
  }
  root.addEventListener("keydown", e => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], all = blocks(), i = all.indexOf(e.target);
    if (!step || i < 0) return;
    e.preventDefault();
    active = (i + step + all.length) % all.length;
    all.forEach((b, k) => { b.tabIndex = k === active ? 0 : -1; });
    all[active].focus();
  });
  set(parts);
  return { el: root, set, destroy };
}

function meter(parent, { value = 0, max = 100, color, label } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", "orbit-ui-meter");
  kit.setAttrs(root, { role: "meter", "aria-valuemin": "0", "aria-valuemax": String(max), "aria-label": label || null });
  if (color) root.style.setProperty("--orbit-ui-meter", color);
  const fill = el(root, "span", "orbit-ui-meter-fill");
  function set(next) {
    const n = clampNum(Number(next) || 0, 0, max > 0 ? max : 0), ratio = max > 0 ? n / max : 0;
    fill.style.setProperty("--orbit-ui-meter-ratio", String(ratio));
    kit.setAttrs(root, { "aria-valuenow": String(n), "aria-valuetext": formatPercent(ratio) });
  }
  set(value);
  return { el: root, set };
}

function legend(parent, { items = [], onToggle } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", "orbit-ui-legend"), off = new Set();
  if (!onToggle) root.setAttribute("role", "list");
  function set(next) {
    root.replaceChildren();
    for (const item of Array.isArray(next) ? next : []) {
      if (item.on === false) off.add(item.id); else if (item.on === true) off.delete(item.id);
      const node = el(root, onToggle ? "button" : "span", "orbit-ui-legend-item");
      if (onToggle) {
        node.type = "button";
        node.setAttribute("aria-pressed", String(!off.has(item.id)));
        node.addEventListener("click", () => {
          const on = off.has(item.id);
          if (on) off.delete(item.id); else off.add(item.id);
          node.setAttribute("aria-pressed", String(on));
          onToggle(item.id, on);
        });
      } else node.setAttribute("role", "listitem");
      const key = el(node, "span", "orbit-ui-legend-key");
      key.dataset.shape = item.shape || "square";
      if (item.color) key.style.setProperty("--orbit-ui-key", item.color);
      if (item.icon) iconInto(el(node, "span", "orbit-ui-legend-icon"), item.icon);
      el(node, "span", "orbit-ui-legend-label", item.label ?? "");
      if (item.value != null) el(node, "span", "orbit-ui-legend-value", typeof item.value === "number" ? formatNumber(item.value) : item.value);
    }
  }
  set(items);
  return { el: root, set };
}

function dataTable(parent, { columns = [], rows = [], sticky = true, onRow, sort, onSort, decorate, page = PAGE_ROWS } = {}) {
  ensureKitStyles(parent, "charts");
  const doc = docOf(parent);
  const tracks = columns.map((c, i) => (typeof c.width === "number" ? `${c.width}px` : c.width) || (i ? "minmax(52px, 1fr)" : "minmax(0, 1.6fr)"));
  const list = kitRows(parent, { cols: tracks.join(" ") });
  list.classList.add("orbit-ui-table", "orbit-ui-data-table", "mod-compact");
  list.classList.toggle("mod-static", !sticky);
  list.setAttribute("role", "table");
  const head = el(list, "div", "orbit-ui-thead");
  kit.setAttrs(head, { role: "row", "aria-rowindex": "1" });
  const pageRows = Math.max(1, Math.floor(Number(page)) || PAGE_ROWS), headers = new Map(), pool = [], UNSET = Symbol("unset");
  let data = [], drawn = 0, more = null, moreRow = null, colLang = "", collator = null;
  let order = sort?.id !== undefined ? { id: sort.id, dir: /^asc/.test(sort.dir) ? "asc" : "desc" } : null;
  const numeric = col => (col.align ? col.align === "end" : data.some(r => typeof r[col.id] === "number"));
  for (const col of columns) {
    const cell = el(head, "div", "orbit-ui-th-cell");
    cell.setAttribute("role", "columnheader");
    const th = el(cell, "button", "orbit-ui-th");
    el(th, "span", "orbit-ui-th-label", col.label ?? "");
    th.type = "button";
    th.dataset.column = String(col.id);
    th.addEventListener("click", () => {
      const dir = order?.id === col.id ? (order.dir === "asc" ? "desc" : "asc") : numeric(col) ? "desc" : "asc";
      order = { id: col.id, dir };
      render(false);
      onSort?.(col.id, dir);
    });
    headers.set(col.id, { cell, th });
  }
  function sorted() {
    if (!order || data.length <= 1) return data;
    const sign = order.dir === "asc" ? 1 : -1, id = order.id;
    let allIso = true, allNum = true;
    for (const r of data) {
      const v = r[id];
      if (v == null || v === "") continue;
      if (typeof v === "number") allIso = false;
      else if (typeof v === "string" && v.length === 10 && ISO_DAY.test(v)) allNum = false;
      else { allIso = false; allNum = false; break; }
    }
    if (allIso && data.every((r, i) => {
      if (!i) return true;
      const a = data[i - 1][id], b = r[id], ae = a == null || a === "", be = b == null || b === "";
      return ae || be ? (!ae || be) : sign > 0 ? a <= b : a >= b;
    })) return data;
    if (!allNum && !allIso) {
      const lang = language();
      if (lang !== colLang || !collator) { colLang = lang; collator = new Intl.Collator(lang, { numeric: true, sensitivity: "base" }); }
    }
    return data.map((row, i) => ({ row, i })).sort((a, b) => {
      const x = a.row[id], y = b.row[id], xe = x == null || x === "", ye = y == null || y === "";
      if (xe || ye) return xe === ye ? a.i - b.i : xe ? 1 : -1;
      const cmp = typeof x === "number" && typeof y === "number" ? x - y : allIso ? (x < y ? -1 : x > y ? 1 : 0) : collator.compare(String(x), String(y));
      return cmp ? cmp * sign : a.i - b.i;
    }).map(x => x.row);
  }
  function showMore(left) {
    if (left <= 0 && !more) return;
    if (!more) {
      const { sentinel, nextCount } = require("./windowed-list");
      moreRow = el(list, "div", "orbit-ui-data-table-more");
      moreRow.setAttribute("role", "row");
      const holder = el(moreRow, "div");
      holder.setAttribute("role", "cell");
      more = sentinel(holder, { more: () => { drawn = nextCount(drawn, data.length, pageRows); render(false); }, label: n => `${t("Show more")} +${n}` });
    }
    if (list.lastElementChild !== moreRow) list.appendChild(moreRow);
    moreRow.hidden = left <= 0;
    more.update(left);
  }
  function render(fresh) {
    const lang = language(), nums = columns.map(numeric);
    columns.forEach((col, c) => {
      const { cell, th } = headers.get(col.id);
      cell.classList.toggle("mod-num", nums[c]);
      th.classList.toggle("mod-num", nums[c]);
      if (order?.id === col.id) cell.setAttribute("aria-sort", order.dir === "asc" ? "ascending" : "descending");
      else cell.removeAttribute("aria-sort");
    });
    const items = sorted(), count = Math.min(items.length, Math.max(drawn, pageRows));
    drawn = count;
    list.setAttribute("aria-rowcount", String(items.length + 1));
    const frag = count > pool.length && typeof doc?.createDocumentFragment === "function" ? doc.createDocumentFragment() : null;
    for (let i = 0; i < count; i++) {
      const item = items[i];
      let rec = pool[i];
      if (!rec) {
        rec = { item, line: null, baseClass: "", cells: [], prevVals: new Array(columns.length).fill(UNSET), prevNum: nums.slice(), lang: "" };
        const line = kitRow(frag || list, { onOpen: onRow ? () => onRow(rec.item) : undefined });
        line.setAttribute("role", "row");
        rec.line = line;
        rec.baseClass = line.className;
        for (let c = 0; c < columns.length; c++) { const cell = kitCell(line, nums[c] ? "mod-num" : c === 0 ? "mod-title" : ""); cell.setAttribute("role", "cell"); rec.cells.push(cell); }
        pool.push(rec);
      } else {
        rec.item = item;
        if (rec.line.className !== rec.baseClass) rec.line.className = rec.baseClass;
        rec.line.removeAttribute("aria-current");
        if (!rec.line.parentNode) list.appendChild(rec.line);
      }
      const rIdx = String(i + 2);
      if (rec.line.getAttribute("aria-rowindex") !== rIdx) rec.line.setAttribute("aria-rowindex", rIdx);
      for (let c = 0; c < columns.length; c++) {
        const col = columns[c], cell = rec.cells[c];
        if (rec.prevNum[c] !== nums[c]) { cell.classList.toggle("mod-num", nums[c]); rec.prevNum[c] = nums[c]; }
        const val = item[col.id];
        if (!fresh && (!col.format || col.format.length <= 1) && rec.prevVals[c] === val && rec.lang === lang) continue;
        rec.prevVals[c] = val;
        const shown = col.format ? col.format(val, item) : typeof val === "number" ? formatNumber(val, { compact: false }) : val;
        if (shown && (shown.nodeType || typeof shown.tagName === "string")) cell.replaceChildren(shown);
        else {
          const str = String(shown ?? "");
          if (cell.firstChild && (cell.firstChild.nodeType === 1 || typeof cell.firstChild.tagName === "string")) cell.replaceChildren();
          if (cell.textContent !== str) cell.textContent = str;
        }
        cell.classList.toggle("is-zero", val === 0);
      }
      rec.lang = lang;
      decorate?.(rec.line, item);
    }
    if (frag) list.appendChild(frag);
    for (let i = count; i < pool.length; i++) if (pool[i].line.parentNode) pool[i].line.remove();
    if (pool.length > Math.max(count, pageRows * 2)) pool.length = Math.max(count, pageRows * 2);
    showMore(items.length - count);
  }
  const set = next => { data = Array.isArray(next) ? next : []; drawn = 0; render(true); };
  set(rows);
  return { el: list, set, destroy() { more?.disconnect(); more = null; moreRow?.remove(); moreRow = null; pool.length = 0; } };
}

const sizeOf = s => { const m = /^(\d{1,2})x(\d{1,2})$/.exec(String(s ?? "")); return m ? [Math.max(1, Number(m[1])), Math.max(1, Number(m[2]))] : null; };
const homes = new WeakMap();

function widgetGrid(parent, { label, editing = false, onReorder, onFit, even = true } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", "orbit-ui-widget-grid"), win = winOf(root), tiles = new Map(), byEl = new Map();
  kit.setAttrs(root, { role: "list", "aria-label": label || null });
  const status = el(root, "div", "orbit-ui-sr");
  status.setAttribute("role", "status");
  let columns = 0, width = -1, observer = null, editingOn = false, drag = null, metrics = null;

  const motion = () => {
    const st = win.getComputedStyle(root), dur = parseFloat(st.getPropertyValue("--orbit-ui-fast"));
    return {
      reduce: Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches),
      duration: Number.isFinite(dur) ? dur : WIDGET_GLIDE_MS,
      easing: st.getPropertyValue("--orbit-ui-ease").trim() || "ease",
    };
  };
  const elements = () => [...root.children].filter(n => byEl.has(n));
  const order = () => elements().map(n => byEl.get(n).id);
  function place(tile) {
    const [w, h] = sizeOf(tile.size) || [2, 2], gc = `span ${columns ? Math.min(w, columns) : w}`, gr = `span ${h}`;
    if (tile.el.style.gridColumn !== gc) tile.el.style.gridColumn = gc;
    if (tile.el.style.gridRow !== gr) tile.el.style.gridRow = gr;
  }
  function fit(measured) {
    arm();
    const box = measured ?? root.clientWidth;
    if (!box) return false;
    if (measured === undefined || !metrics) {
      const st = win.getComputedStyle(root);
      metrics = { gap: parseFloat(st.columnGap) || 12, cell: parseFloat(st.getPropertyValue("--orbit-ui-widget-min")) || 164, page: st.getPropertyValue("--orbit-ui-widget-page").trim() };
    }
    const resized = box !== width;
    width = box;
    let next = clampNum(Math.floor((box + metrics.gap) / (metrics.cell + metrics.gap)), 2, 12);
    if (even && next > 4 && next % 2) next--;
    const regrouped = next !== columns;
    columns = next;
    if (root.style.getPropertyValue("--orbit-ui-widget-cols") !== String(columns)) root.style.setProperty("--orbit-ui-widget-cols", String(columns));
    if (!metrics.page || root.style.getPropertyValue("--orbit-ui-widget-page")) {
      root.style.setProperty("--orbit-ui-widget-page", root.closest(".mod-left-split, .mod-right-split, .workspace-drawer") ? "var(--background-secondary)" : "var(--background-primary)");
    }
    for (const tile of tiles.values()) place(tile);
    return regrouped || resized;
  }
  function arm() {
    if (observer || !win.ResizeObserver) return;
    observer = new win.ResizeObserver(entries => {
      if (!root.isConnected) { stop(); return; }
      const e = Array.isArray(entries) ? entries.find(x => x?.target === root && x.contentRect) : null;
      const box = e ? Math.round(e.contentRect.width) : root.clientWidth;
      if (box !== width && fit(box)) onFit?.(columns, width);
    });
    observer.observe(root);
  }
  const stop = () => { endDrag(false); observer?.disconnect(); observer = null; width = -1; };
  function flip(change, still) {
    const { reduce, duration, easing } = motion(), moving = elements().filter(n => n !== still && n !== drag?.tile.el);
    const before = reduce ? null : new Map(moving.map(n => [n, n.getBoundingClientRect()]));
    for (const n of moving) for (const a of n.getAnimations?.() || []) if (a.id === FLIP) a.cancel();
    change();
    if (reduce) return;
    for (const n of moving) {
      if (!n.isConnected) continue;
      const from = before.get(n), to = n.getBoundingClientRect(), dx = from.left - to.left, dy = from.top - to.top;
      if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) n.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration, easing, id: FLIP });
    }
  }
  function reorder(node, idx) {
    const items = elements(), from = items.indexOf(node), to = clampNum(idx, 0, items.length - 1);
    if (from < 0 || from === to) return false;
    if (from < to) for (const o of items.slice(from + 1, to + 1)) root.insertBefore(o, node);
    else { const after = node.nextSibling; for (const o of items.slice(to, from)) root.insertBefore(o, after); }
    return true;
  }
  function add(tile) {
    if (!tile?.el) return tile;
    const prev = tiles.get(tile.id);
    if (prev && prev !== tile) remove(prev.id);
    tiles.set(tile.id, tile);
    byEl.set(tile.el, tile);
    homes.set(tile.el, internals);
    tile.el.setAttribute("role", "listitem");
    if (tile.el.parentNode !== root) root.insertBefore(tile.el, status);
    place(tile);
    return tile;
  }
  function remove(id) {
    const tile = tiles.get(id);
    if (!tile) return null;
    tile.setBusy?.(false);
    if (drag?.tile === tile) endDrag(false);
    flip(() => { tile.el.remove(); tiles.delete(id); byEl.delete(tile.el); homes.delete(tile.el); tile.el.removeAttribute("role"); }, tile.el);
    return tile;
  }
  function move(id, idx) { const tile = tiles.get(id); if (tile) flip(() => reorder(tile.el, idx), null); return order(); }
  function setEditing(on) { editingOn = Boolean(on); root.classList.toggle("is-editing", editingOn); if (!editingOn) endDrag(false); }
  function moveBy(tile, step) {
    if (!editingOn) return false;
    let moved = false;
    flip(() => { moved = reorder(tile.el, elements().indexOf(tile.el) + step); }, null);
    if (moved) { status.textContent = t("Moved to position {index} of {count}", { index: elements().indexOf(tile.el) + 1, count: tiles.size }); onReorder?.(order()); }
    return true;
  }
  const scrollerOf = node => {
    for (let at = node.parentElement; at; at = at.parentElement) {
      if (/(auto|scroll)/.test(win.getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight) return at;
    }
    return null;
  };
  function measureDrag() {
    const node = drag.tile.el;
    drag.rootBox = root.getBoundingClientRect();
    drag.nodeLeft = node.offsetLeft;
    drag.nodeTop = node.offsetTop;
    drag.nodeW = node.offsetWidth;
    drag.nodeH = node.offsetHeight;
    let end = 0;
    drag.slots = elements().filter(n => n !== node).map(n => {
      const left = n.offsetLeft, top = n.offsetTop, wide = n.offsetWidth, high = n.offsetHeight;
      end = Math.max(end, top + high);
      return { node: n, left, top, wide, high, ix: Math.min(wide * 0.2, 40), iy: Math.min(high * 0.2, 40) };
    });
    drag.endY = end;
  }
  function follow() {
    const x = drag.x - drag.rootBox.left - drag.grabX - drag.nodeLeft, y = drag.y - drag.rootBox.top - drag.grabY - drag.nodeTop;
    drag.tile.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(${drag.scale})`;
  }
  function mark() {
    drag.slot.style.transform = `translate(${drag.nodeLeft}px, ${drag.nodeTop}px)`;
    drag.slot.style.width = `${drag.nodeW}px`;
    drag.slot.style.height = `${drag.nodeH}px`;
  }
  function lift() {
    const node = drag.tile.el, box = node.getBoundingClientRect();
    drag.lifted = true;
    drag.grabX = drag.x0 - box.left;
    drag.grabY = drag.y0 - box.top;
    drag.scale = motion().reduce ? 1 : 1.02;
    drag.scroller = scrollerOf(root);
    for (const a of node.getAnimations?.() || []) a.cancel();
    root.classList.add("is-dragging");
    node.classList.add("is-lifted");
    drag.slot = el(root, "div", "orbit-ui-widget-slot");
    drag.slot.style.transition = "none";
    measureDrag();
    mark();
    void drag.slot.offsetWidth;
    drag.slot.style.transition = "";
  }
  function hover() {
    const node = drag.tile.el, x = drag.x - drag.rootBox.left, y = drag.y - drag.rootBox.top;
    let target = null;
    for (const s of drag.slots) {
      if (x >= s.left + s.ix && x <= s.left + s.wide - s.ix && y >= s.top + s.iy && y <= s.top + s.high - s.iy) target = s.node;
    }
    const items = elements(), idx = target ? items.indexOf(target) : y > drag.endY ? items.length - 1 : -1;
    if (idx < 0 || (target || "end") === drag.last) return;
    drag.last = target || "end";
    let moved = false;
    flip(() => { moved = reorder(node, idx); }, node);
    if (moved) { measureDrag(); follow(); mark(); }
  }
  function scrollEdge() {
    const sc = drag?.scroller;
    if (!sc) return;
    const box = sc.getBoundingClientRect(), zone = 48;
    const push = drag.y < box.top + zone ? drag.y - box.top - zone : drag.y > box.bottom - zone ? drag.y - box.bottom + zone : 0;
    if (!push) { drag.frame?.(); drag.frame = null; return; }
    if (drag.frame) return;
    drag.frame = require("../runtime/frame").nextFrame(win, () => {
      if (!drag) return;
      drag.frame = null;
      const before = sc.scrollTop;
      sc.scrollTop += clampNum(push / zone, -1, 1) * 14;
      if (sc.scrollTop !== before) { drag.rootBox = root.getBoundingClientRect(); follow(); hover(); mark(); }
      scrollEdge();
    });
  }
  const onMove = e => {
    if (!drag || e.pointerId !== drag.pointer) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (!drag.lifted) { if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < 4) return; lift(); }
    follow();
    hover();
    scrollEdge();
  };
  const onUp = e => { if (drag && (e.pointerId === undefined || e.pointerId === drag.pointer)) endDrag(true); };
  const onCancel = e => { if (drag && (e.pointerId === undefined || e.pointerId === drag.pointer)) endDrag(false); };
  const onKey = e => { if (drag && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); endDrag(false); } };
  const DRAG_EVENTS = [["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onCancel], ["lostpointercapture", onCancel]];
  function startDrag(tile, e) {
    if (!editingOn || drag || e.button !== 0 || e.target.closest?.("button:not(.orbit-ui-widget-grip), input, select, textarea, a, [contenteditable='true']")) return;
    e.preventDefault();
    try { tile.el.setPointerCapture(e.pointerId); } catch { return; }
    drag = { tile, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, lifted: false, start: order(), last: null, frame: null, slots: [], endY: 0 };
    for (const [ev, fn] of DRAG_EVENTS) tile.el.addEventListener(ev, fn);
    docOf(root).addEventListener("keydown", onKey, true);
  }
  function endDrag(keep) {
    if (!drag) return;
    const { tile, lifted, start, pointer, frame, slot } = drag, node = tile.el;
    drag = null;
    frame?.();
    for (const [ev, fn] of DRAG_EVENTS) node.removeEventListener(ev, fn);
    docOf(root).removeEventListener("keydown", onKey, true);
    try { if (node.hasPointerCapture?.(pointer)) node.releasePointerCapture(pointer); } catch {}
    slot?.remove();
    if (!lifted) return;
    if (!keep) flip(() => { for (const id of start) { const o = tiles.get(id); if (o) root.insertBefore(o.el, status); } }, null);
    root.classList.remove("is-dragging");
    const hanging = node.style.transform, { reduce, duration, easing } = motion();
    node.style.transform = "";
    if (reduce || !hanging || !node.isConnected) node.classList.remove("is-lifted");
    else { const anim = node.animate([{ transform: hanging }, { transform: "none" }], { duration, easing, id: FLIP }); anim.onfinish = anim.oncancel = () => node.classList.remove("is-lifted"); }
    const now = order();
    if (keep && now.join("\n") !== start.join("\n")) onReorder?.(now);
  }
  const internals = { startDrag, moveBy, place, flip, remove, editing: () => editingOn };
  arm();
  setEditing(editing);
  return { el: root, add, remove, order, setEditing, fit() { fit(); }, move, destroy() { stop(); for (const tile of tiles.values()) tile.setBusy?.(false); root.remove(); } };
}

function sizeGlyph(parent, wide, high) {
  const unit = wide > 4 || high > 3 ? 2.5 : 3.5, gap = 1, w = Math.min(wide, 6), h = Math.min(high, 4), shapes = [];
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) shapes.push(["rect", { x: c * (unit + gap), y: r * (unit + gap), width: unit, height: unit, rx: 0.8, fill: "currentColor" }]);
  return drawSvg(parent, w * unit + (w - 1) * gap, h * unit + (h - 1) * gap, shapes);
}

function widget(target, { id, title = "", icon, size = "2x2", sizes, caption, tone, onResize, onRemove, menu, actions = [] } = {}) {
  const grid = target && typeof target.add === "function" && target.el ? target : null, parent = grid ? grid.el : target;
  const doc = docOf(parent), root = doc.createElement("section"), book = listenBook();
  ensureKitStyles(doc, "charts");
  root.className = "orbit-ui-widget";
  const serial = ++uiState(doc).widgetSerial, key = id ?? `tile-${serial}`;
  root.dataset.widget = String(key);
  let current = sizeOf(size) ? String(size) : "2x2";
  const choices = [...new Set([...(Array.isArray(sizes) ? sizes : []), current].filter(sizeOf).map(String))]
    .sort((a, b) => { const [aw, ah] = sizeOf(a), [bw, bh] = sizeOf(b); return aw * ah - bw * bh || aw - bw; });
  root.dataset.size = current;
  if (tone) root.dataset.tone = tone;
  let removeBtn = null;
  if (onRemove) {
    removeBtn = iconButton(root, { icon: "minus", label: t("Remove {name}", { name: title }), size: "small", onClick: () => { if (onRemove() !== false) homes.get(root)?.remove(key); } });
    removeBtn.classList.add("orbit-ui-widget-remove");
    removeBtn.dataset.action = "remove";
  }
  const head = el(root, "header", "orbit-ui-widget-head");
  const grip = iconButton(head, { icon: "grip-vertical", label: t("Drag to rearrange"), size: "small" });
  grip.classList.add("orbit-ui-widget-grip");
  grip.dataset.action = "drag";
  grip.setAttribute("aria-keyshortcuts", "Alt+ArrowLeft Alt+ArrowRight");
  if (icon) iconInto(el(head, "span", "orbit-ui-widget-icon"), icon);
  const titleEl = el(head, "h3", "orbit-ui-widget-title", title);
  titleEl.id = `orbit-ui-widget-title-${serial}`;
  root.setAttribute("aria-labelledby", titleEl.id);
  const capEl = el(head, "span", "orbit-ui-widget-caption");
  el(head, "span", "orbit-ui-spacer");
  const tools = el(head, "div", "orbit-ui-widget-actions");
  for (const act of actions || []) {
    const btn = iconButton(tools, { icon: act.icon, label: act.label, size: "small", onClick: act.onClick });
    if (act.id) btn.dataset.action = String(act.id);
  }
  if (menu) {
    const more = iconButton(tools, { icon: "more-horizontal", label: t("More"), size: "small", onClick: () => popover(more, menu, { placement: "bottom-end", kind: "menu" }) });
    more.setAttribute("aria-haspopup", "menu");
    more.dataset.action = "menu";
  }
  const picker = el(head, "div", "orbit-ui-segmented mod-icons orbit-ui-widget-sizes");
  kit.setAttrs(picker, { role: "radiogroup", "aria-label": t("Resize") });
  const options = new Map();
  for (const choice of choices.length > 1 ? choices : []) {
    const [w, h] = sizeOf(choice), opt = el(picker, "button");
    opt.type = "button";
    opt.dataset.size = choice;
    kit.setAttrs(opt, { role: "radio", "aria-label": t("{columns} × {rows}", { columns: w, rows: h }) });
    sizeGlyph(opt, w, h);
    opt.addEventListener("click", () => choose(choice));
    options.set(choice, opt);
  }
  if (!options.size) picker.remove();
  book.add(picker, "keydown", e => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], list = [...options.keys()], i = list.indexOf(current);
    if (!step || i < 0 || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    choose(list[(i + step + list.length) % list.length]);
    options.get(current)?.focus();
  });
  const body = el(root, "div", "orbit-ui-widget-body"), foot = el(root, "footer", "orbit-ui-widget-foot");
  let emptyEl = null, busySpinner = null, busyTimer = null;
  const showSize = () => { for (const [c, opt] of options) { const on = c === current; opt.setAttribute("aria-checked", String(on)); opt.tabIndex = on ? 0 : -1; } };
  function setSize(next) {
    if (!sizeOf(next) || String(next) === current) return handle;
    const apply = () => { current = String(next); root.dataset.size = current; showSize(); homes.get(root)?.place(handle); };
    const home = homes.get(root);
    if (home) home.flip(apply, null); else apply();
    return handle;
  }
  const choose = next => { if (String(next) !== current) { setSize(next); onResize?.(current); } };
  const setTitle = text => { titleEl.textContent = text ?? ""; removeBtn?.setAttribute("aria-label", t("Remove {name}", { name: text ?? "" })); return handle; };
  const setCaption = text => { capEl.textContent = text ?? ""; capEl.hidden = !text; return handle; };
  function setBusy(on) {
    const win = doc.defaultView || globalThis;
    if (!on) {
      if (busyTimer !== null) win.clearTimeout(busyTimer);
      busyTimer = null;
      busySpinner?.remove();
      busySpinner = null;
      root.classList.remove("is-busy");
      root.removeAttribute("aria-busy");
      return handle;
    }
    if (busySpinner || busyTimer !== null) return handle;
    busyTimer = win.setTimeout(() => {
      busyTimer = null;
      busySpinner = spinner(head);
      busySpinner.classList.add("orbit-ui-widget-busy");
      head.insertBefore(busySpinner, tools);
      root.classList.add("is-busy");
      root.setAttribute("aria-busy", "true");
    }, require("./loading").BUSY_DELAY_MS);
    return handle;
  }
  function setEmpty(text) {
    if (text == null || text === false) { emptyEl?.remove(); emptyEl = null; root.classList.remove("is-empty"); return handle; }
    emptyEl ||= root.insertBefore(docOf(root).createElement("div"), foot);
    emptyEl.className = "orbit-ui-widget-empty";
    emptyEl.textContent = typeof text === "string" && text ? text : t("No data");
    root.classList.add("is-empty");
    return handle;
  }
  const handle = { el: root, head, body, foot, id: key, get size() { return current; }, setSize, setTitle, setCaption, setBusy, setEmpty, destroy() { setBusy(false); book.clear(); homes.delete(root); } };
  book.add(root, "pointerdown", e => homes.get(root)?.startDrag(handle, e));
  book.add(root, "keydown", e => {
    if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    const home = homes.get(root);
    if (!home?.editing()) return;
    e.preventDefault();
    e.stopPropagation();
    home.moveBy(handle, e.key === "ArrowLeft" ? -1 : 1);
  });
  setTitle(title);
  setCaption(caption);
  showSize();
  if (grid) grid.add(handle); else parent.appendChild(root);
  return handle;
}

function barList(parent, { items = [], max, format, limit } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", "orbit-ui-barlist");
  let list = [], open = false;
  function render() {
    root.replaceChildren();
    const values = list.map(item => Math.max(0, Number(item.value) || 0));
    const largest = Math.max(0, ...values), top = isNum(max) && Number(max) > 0 ? Number(max) : largest;
    const formatOf = format || (v => formatNumber(v, { compact: largest >= 10000 ? "always" : false }));
    const shown = limit > 0 && !open ? list.slice(0, limit) : list, acting = list.some(item => item.onClick);
    root.setAttribute("role", acting ? "group" : "list");
    shown.forEach((item, index) => {
      const val = values[index], text = formatOf(item.value, item);
      const line = el(root, item.onClick ? "button" : "div", "orbit-ui-barlist-row");
      if (item.onClick) { line.type = "button"; line.addEventListener("click", e => item.onClick(e, item)); }
      else line.setAttribute("role", "listitem");
      if (item.id !== undefined) line.dataset.id = String(item.id);
      if (item.color) line.style.setProperty("--orbit-ui-bar", item.color);
      line.setAttribute("aria-label", [item.label, text, item.hint].filter(Boolean).join(" · "));
      const track = el(line, "span", "orbit-ui-barlist-track");
      el(track, "span", "orbit-ui-barlist-bar").style.width = top > 0 && val > 0 ? `max(3px, ${(val / top) * 100}%)` : "0px";
      if (item.icon) iconInto(el(track, "span", "orbit-ui-barlist-icon"), item.icon);
      el(track, "span", "orbit-ui-barlist-label", item.label ?? "");
      el(line, "span", "orbit-ui-barlist-hint", item.hint ?? "");
      el(line, "span", "orbit-ui-barlist-value", text);
    });
    if (limit > 0 && list.length > limit) {
      const more = el(root, "button", "orbit-ui-barlist-more", open ? t("Show less") : `${t("Show more")} +${list.length - limit}`);
      more.type = "button";
      more.addEventListener("click", () => { open = !open; render(); root.querySelector(".orbit-ui-barlist-more")?.focus(); });
    }
  }
  const set = next => { list = Array.isArray(next) ? next : []; render(); };
  set(items);
  return { el: root, set };
}

module.exports = { formatNumber, formatPercent, widgetGrid, widget, stat, delta, barList, segmentBar, meter, legend, chartTip, tipRow, tipTitle, dataTable };
