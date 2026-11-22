"use strict";
const { setIcon } = require("obsidian");
const { t, language } = require("../runtime/i18n");
const { el, iconButton, popover, rows: kitRows, row: kitRow, cell: kitCell, spinner } = require("./ui-kit");
const { uiState } = require("./state");
const { ensureKitStyles } = require("./kit-styles");

const TIP_OFFSET_PX = 14;
const TIP_MARGIN_PX = 8;
const SEGMENT_TEXT_ROOM_PX = 12;
const LIGHT_INK_LUMINANCE = 0.42;
const COLOR_CACHE_LIMIT = 512;
const WIDGET_GLIDE_MS = 100;
const DATA_TABLE_PAGE_ROWS = 30;

const docOf = node => node?.doc || node?.ownerDocument || (node?.nodeType === 9 ? node : null) || globalThis.activeDocument || globalThis.document;
const winOf = node => node?.win || docOf(node).defaultView || globalThis;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const isNumber = value => value !== null && value !== undefined && value !== "" && typeof value !== "boolean" && Number.isFinite(Number(value));
const MINUS = "−";
function iconInto(box, icon) {
  box.setAttribute("aria-hidden", "true");
  if (typeof icon === "string") { try { setIcon?.(box, icon); } catch {} }
  else if (icon?.nodeType === 1) box.appendChild(icon);
  return box;
}
const SVG_NS = "http://www.w3.org/2000/svg";
function drawSvg(parent, width, height, shapes, className) {
  const doc = docOf(parent), svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`); svg.setAttribute("width", String(width)); svg.setAttribute("height", String(height)); svg.setAttribute("aria-hidden", "true");
  svg.style.width = `${width}px`; svg.style.height = `${height}px`;
  if (className) svg.setAttribute("class", className);
  for (const [tag, attributes] of shapes) {
    const shape = doc.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, String(value));
    svg.appendChild(shape);
  }
  parent.appendChild(svg);
  return svg;
}

const formats = new Map();
function numberFormat(lang, style, fractionDigits) {
  const key = `${lang}\u0000${style}\u0000${fractionDigits}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(lang, style === "compact" ? { notation: "compact", maximumFractionDigits: fractionDigits }
      : style === "percent" ? { style: "percent", maximumFractionDigits: fractionDigits } : { maximumFractionDigits: fractionDigits });
    formats.set(key, format);
  }
  return format;
}
const signed = (text, number, sign) => {
  const shown = /[1-9]/.test(text);
  return number < 0 && shown ? MINUS + text : sign && number > 0 && shown ? `+${text}` : text;
};
function formatNumber(value, { compact = true, digits = 1, sign = false } = {}) {
  if (!isNumber(value)) return "–";
  const number = Number(value), lang = language(), size = Math.abs(number);
  const short = compact === "always" || (compact && size >= 10000);
  let text = numberFormat(lang, short ? "compact" : "plain", short || !Number.isInteger(number) ? digits : 0).format(size);
  if (short && lang !== "en") text = text.replace(/(\d)(?=[^\d\s.,])/u, "$1 ");
  return signed(text, number, sign);
}
function formatPercent(ratio, { digits = 0, sign = false } = {}) {
  if (!isNumber(ratio)) return "–";
  const number = Number(ratio), format = numberFormat(language(), "percent", digits), step = 10 ** -(digits + 2);
  if (!sign && number > 0 && number < step / 2) return `<${format.format(step)}`;
  if (!sign && number < 1 && number > 1 - step / 2) return `>${format.format(1 - step)}`;
  return signed(format.format(Math.abs(number)), number, sign);
}

function chartTip(host) {
  ensureKitStyles(host, "charts");
  const doc = docOf(host), win = winOf(host);
  const panel = doc.createElement("div");
  panel.className = "orbit-ui-chart-tip"; panel.setAttribute("role", "tooltip"); panel.setAttribute("aria-hidden", "true");
  const box = { width: 0, height: 0 }, pointer = { x: 0, y: 0 }, view = { width: 0, height: 0 };
  let observer = null, measuring = null;
  const away = event => { if (!host.isConnected || !host.contains(event.target)) hide(); };
  const scrolled = event => { if (!panel.contains(event.target)) hide(); };
  function place() {
    const viewWidth = view.width > 0 ? view.width : Infinity, viewHeight = view.height > 0 ? view.height : Infinity;
    let left = pointer.x + TIP_OFFSET_PX, top = pointer.y + TIP_OFFSET_PX;
    if (left + box.width > viewWidth - TIP_MARGIN_PX) left = pointer.x - TIP_OFFSET_PX - box.width;
    if (top + box.height > viewHeight - TIP_MARGIN_PX) top = pointer.y - TIP_OFFSET_PX - box.height;
    left = clamp(left, TIP_MARGIN_PX, Math.max(TIP_MARGIN_PX, viewWidth - TIP_MARGIN_PX - box.width));
    top = clamp(top, TIP_MARGIN_PX, Math.max(TIP_MARGIN_PX, viewHeight - TIP_MARGIN_PX - box.height));
    panel.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }
  function adopt(width, height) {
    box.width = width; box.height = height;
    view.width = Number(win.innerWidth) || 0; view.height = Number(win.innerHeight) || 0;
    place();
  }
  function measured(entries) {
    const entry = Array.isArray(entries) ? entries.find(item => item?.target === panel) : null;
    if (!entry || !panel.isConnected) return;
    const border = Array.isArray(entry.borderBoxSize) ? entry.borderBoxSize[0] : entry.borderBoxSize;
    adopt(Number(border?.inlineSize) || Number(entry.contentRect?.width) || 0, Number(border?.blockSize) || Number(entry.contentRect?.height) || 0);
  }
  function measureLater() {
    if (measuring) return;
    const scheduler = require("../runtime/frame").frameScheduler(win);
    measuring = scheduler.read(() => {
      measuring = null;
      if (!panel.isConnected) return;
      const width = panel.offsetWidth, height = panel.offsetHeight;
      scheduler.write(() => { if (panel.isConnected) adopt(width, height); });
    });
  }
  function show(clientX, clientY, build) {
    if (!host.isConnected) { hide(); return; }
    pointer.x = clientX; pointer.y = clientY;
    if (!panel.isConnected) {
      doc.body.appendChild(panel);
      doc.addEventListener("pointermove", away, true); doc.addEventListener("pointerdown", away, true); doc.addEventListener("scroll", scrolled, true);
      if (typeof win.ResizeObserver === "function") { observer ||= new win.ResizeObserver(measured); observer.observe(panel); } else measureLater();
    }
    if (build) { panel.replaceChildren(); build(panel); if (!observer) measureLater(); }
    place();
  }
  function hide() {
    if (!panel.isConnected) return;
    panel.remove();
    doc.removeEventListener("pointermove", away, true); doc.removeEventListener("pointerdown", away, true); doc.removeEventListener("scroll", scrolled, true);
    observer?.unobserve(panel);
    measuring?.(); measuring = null;
  }
  return { show, hide, el: panel };
}
function tipTitle(panel, text) { return el(panel, "div", "orbit-ui-chart-tip-title", text ?? ""); }
function tipRow(panel, { color, shape = "line", label = "", value = "" } = {}) {
  const line = el(panel, "div", "orbit-ui-chart-tip-row");
  const key = el(line, "span", "orbit-ui-chart-tip-key");
  key.dataset.shape = shape;
  if (color) key.style.setProperty("--orbit-ui-key", color); else key.classList.add("is-empty");
  el(line, "span", "orbit-ui-chart-tip-label", label);
  el(line, "span", "orbit-ui-chart-tip-value", typeof value === "number" ? formatNumber(value) : value);
  return line;
}

function delta(parent, { value, format = "percent", good = "up", against } = {}) {
  ensureKitStyles(parent, "charts");
  const chip = el(parent, "span", "orbit-ui-delta");
  const known = isNumber(value), number = known ? Number(value) : 0;
  const text = !known ? "–" : format === "number" ? formatNumber(number, { sign: true })
    : number >= 9 ? `×${formatNumber(number + 1, { digits: number + 1 < 100 ? 1 : 0 })}`
      : formatPercent(number, { sign: true, digits: Math.abs(number) < 0.095 ? 1 : 0 });
  const moved = known && /[1-9]/.test(text), up = number > 0;
  chip.dataset.trend = !moved || good === "none" ? "flat" : up === (good !== "down") ? "good" : "bad";
  if (moved) {
    chip.dataset.direction = up ? "up" : "down";
    drawSvg(chip, 8, 8, [["path", { d: up ? "M4 1.2 7.4 6.6H.6z" : "M4 6.8 .6 1.4h6.8z", fill: "currentColor" }]], "orbit-ui-delta-mark");
  }
  el(chip, "span", "orbit-ui-delta-text", text);
  if (against) chip.setAttribute("aria-label", `${text} ${against}`);
  return chip;
}

const STAT_SIZES = new Set(["s", "m", "l", "hero"]);
function stat(parent, { label, value, unit, delta: change, caption, size } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", `orbit-ui-stat mod-${STAT_SIZES.has(size) ? size : "auto"}`);
  const labelEl = el(root, "div", "orbit-ui-stat-label");
  const figure = el(root, "div", "orbit-ui-stat-figure");
  const number = el(figure, "span", "orbit-ui-stat-number");
  const valueEl = el(number, "span", "orbit-ui-stat-value"), unitEl = el(number, "span", "orbit-ui-stat-unit");
  const captionEl = el(root, "div", "orbit-ui-stat-caption");
  const state = { label, value, unit, delta: change, caption };
  let chip = null;
  function set(changes = {}) {
    for (const key of Object.keys(changes)) if (key in state) state[key] = changes[key];
    labelEl.textContent = state.label ?? ""; labelEl.hidden = !state.label;
    let main = state.value === undefined || state.value === null ? "–" : String(state.value), suffix = "";
    if (typeof state.value === "number") {
      main = formatNumber(state.value);
      const split = language() === "en" ? null : /^(.*\d)\s+([^\d\s]+)$/u.exec(main);
      if (split) [, main, suffix] = split;
    }
    valueEl.textContent = main;
    unitEl.textContent = [suffix, state.unit].filter(part => part !== undefined && part !== null && part !== "").join(language() === "en" ? " " : "");
    unitEl.hidden = !unitEl.textContent;
    chip?.remove(); chip = null;
    if (state.delta !== undefined && state.delta !== null) chip = delta(figure, typeof state.delta === "object" ? state.delta : { value: state.delta });
    captionEl.textContent = state.caption ?? ""; captionEl.hidden = !state.caption;
  }
  set();
  return { el: root, set };
}

function barList(parent, { items = [], max, format, limit } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", "orbit-ui-barlist");
  let list = [], open = false;
  function render() {
    root.replaceChildren();
    const values = list.map(item => Math.max(0, Number(item.value) || 0));
    const top = isNumber(max) && Number(max) > 0 ? Number(max) : Math.max(0, ...values), largest = Math.max(0, ...values);
    const formatOf = format || (value => formatNumber(value, { compact: largest >= 10000 ? "always" : false }));
    const shown = limit > 0 && !open ? list.slice(0, limit) : list, acting = list.some(item => item.onClick);
    root.setAttribute("role", acting ? "group" : "list");
    shown.forEach((item, index) => {
      const value = values[index], text = formatOf(item.value, item);
      const line = el(root, item.onClick ? "button" : "div", "orbit-ui-barlist-row");
      if (item.onClick) { line.type = "button"; line.addEventListener("click", event => item.onClick(event, item)); } else line.setAttribute("role", "listitem");
      if (item.id !== undefined) line.dataset.id = String(item.id);
      if (item.color) line.style.setProperty("--orbit-ui-bar", item.color);
      line.setAttribute("aria-label", [item.label, text, item.hint].filter(Boolean).join(" · "));
      const track = el(line, "span", "orbit-ui-barlist-track");
      el(track, "span", "orbit-ui-barlist-bar").style.width = top > 0 && value > 0 ? `max(3px, ${(value / top) * 100}%)` : "0px";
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

const resolvedColors = new Map(), readbackContexts = new WeakMap();
const RGB_PATTERN = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i;
const SRGB_PATTERN = /^color\(\s*srgb\s+([-\d.e]+)\s+([-\d.e]+)\s+([-\d.e]+)(?:\s*\/\s*([\d.]+)(%?))?\s*\)$/i;
const alphaOf = (value, percent) => (value === undefined ? 255 : Math.round(clamp(Number(value) / (percent ? 100 : 1), 0, 1) * 255));
function parsedColor(text) {
  let match = RGB_PATTERN.exec(text);
  if (match) return [Number(match[1]), Number(match[2]), Number(match[3]), alphaOf(match[4], match[5])];
  match = SRGB_PATTERN.exec(text);
  if (match) return [Number(match[1]) * 255, Number(match[2]) * 255, Number(match[3]) * 255, alphaOf(match[4], match[5])].map((value, index) => (index < 3 ? Math.round(clamp(value, 0, 255)) : value));
  return null;
}
function readBack(doc, text) {
  let context = readbackContexts.get(doc);
  if (context === undefined) {
    try { context = doc.createElement("canvas").getContext?.("2d", { willReadFrequently: true }) || null; } catch { context = null; }
    readbackContexts.set(doc, context);
  }
  if (!context) return null;
  try {
    context.clearRect(0, 0, 1, 1); context.fillStyle = "rgba(0, 0, 0, 0)"; context.fillStyle = text; context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data];
  } catch { return null; }
}
function resolvedRgba(doc, color) {
  const text = String(color ?? "").trim();
  if (resolvedColors.has(text)) return resolvedColors.get(text);
  const rgba = parsedColor(text) || readBack(doc, text);
  if (resolvedColors.size >= COLOR_CACHE_LIMIT) resolvedColors.clear();
  resolvedColors.set(text, rgba);
  return rgba;
}
const over = (base, rgba) => (rgba && rgba[3] > 0 ? base.map((value, index) => value + (rgba[index] - value) * (rgba[3] / 255)) : base);
function compositedBackground(node) {
  const doc = docOf(node), win = winOf(node), layers = [];
  for (let at = node; at?.nodeType === 1; at = at.parentElement) {
    const rgba = resolvedRgba(doc, win.getComputedStyle(at).backgroundColor);
    if (rgba && rgba[3] > 0) layers.push(rgba);
    if (rgba && rgba[3] >= 255) break;
  }
  let color = doc?.body?.classList?.contains("theme-dark") ? [30, 30, 30] : [255, 255, 255];
  for (const rgba of layers.reverse()) color = over(color, rgba);
  return color;
}
const luminance = ([r, g, b]) => [r, g, b].map(v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);

function segmentBar(parent, { parts = [], tall = false, format = value => formatNumber(value), print = "share", label, focusable = true } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", `orbit-ui-segbar${tall ? " mod-tall" : ""}`);
  root.setAttribute("role", "group");
  if (label) root.setAttribute("aria-label", label);
  const tip = chartTip(root), win = winOf(root);
  let list = [], total = 0, active = 0, observer = null, width = -1, described = null, reading = null, stale = true;
  const blocks = () => [...root.children];
  function describe(part, clientX, clientY) {
    const share = total ? part.value / total : 0;
    tip.show(clientX, clientY, described === part ? null : panel => {
      tipTitle(panel, part.label ?? "");
      tipRow(panel, { color: part.color, shape: "square", label: formatPercent(share), value: format(part.value, part) });
    });
    described = part;
  }
  function measure() {
    reading = null;
    if (!tall) return;
    if (!root.isConnected) { destroy(); return; }
    const doc = docOf(root), surface = compositedBackground(root), found = [];
    width = root.clientWidth;
    for (const block of blocks()) {
      const text = block.firstElementChild;
      if (!text) continue;
      found.push({ block, text, clipped: text.scrollWidth + SEGMENT_TEXT_ROOM_PX > block.clientWidth, light: luminance(over(surface, resolvedRgba(doc, win.getComputedStyle(block).backgroundColor))) > LIGHT_INK_LUMINANCE });
    }
    stale = false;
    require("../runtime/frame").frameScheduler(win).write(() => {
      for (const item of found) {
        item.text.classList.toggle("is-clipped", item.clipped);
        item.block.classList.toggle("is-light", item.light);
      }
    });
  }
  function scheduleLayout() {
    if (!tall || reading) return;
    reading = require("../runtime/frame").frameScheduler(win).read(measure);
  }
  function arm() {
    if (!tall || observer || typeof win.ResizeObserver !== "function") return;
    observer = new win.ResizeObserver(entries => {
      if (!root.isConnected) { destroy(); return; }
      const entry = Array.isArray(entries) ? entries.find(item => item?.target === root && item.contentRect) : null;
      if (stale || !entry || Math.round(entry.contentRect.width) !== width) scheduleLayout();
    });
    observer.observe(root);
  }
  function destroy() { reading?.(); reading = null; observer?.disconnect(); observer = null; width = -1; stale = true; tip.hide(); }
  function set(next) {
    list = (Array.isArray(next) ? next : []).filter(part => Number(part.value) > 0).map(part => ({ ...part, value: Number(part.value) }));
    total = list.reduce((sum, part) => sum + part.value, 0);
    active = Math.min(active, Math.max(0, list.length - 1));
    described = null;
    root.replaceChildren();
    list.forEach((part, index) => {
      const block = el(root, "span", "orbit-ui-segbar-part"), share = total ? part.value / total : 0;
      block.style.flexGrow = String(part.value);
      if (part.color) block.style.setProperty("--orbit-ui-part", part.color);
      if (part.id !== undefined) block.dataset.id = String(part.id);
      block.setAttribute("role", "img");
      block.setAttribute("aria-label", `${part.label ?? ""}: ${format(part.value, part)} (${formatPercent(share)})`);
      if (focusable) block.tabIndex = index === active ? 0 : -1;
      if (tall) el(block, "span", "orbit-ui-segbar-text is-clipped", print === "value" ? format(part.value, part) : formatPercent(share));
      const leave = () => { tip.hide(); described = null; };
      block.addEventListener("pointermove", event => describe(part, event.clientX, event.clientY));
      block.addEventListener("pointerleave", leave);
      block.addEventListener("focus", () => { const box = block.getBoundingClientRect(); describe(part, box.left + box.width / 2, box.bottom); });
      block.addEventListener("blur", leave);
    });
    stale = true;
    arm(); scheduleLayout();
  }
  root.addEventListener("keydown", event => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const all = blocks(), index = all.indexOf(event.target);
    if (!step || index < 0) return;
    event.preventDefault();
    active = (index + step + all.length) % all.length;
    all.forEach((block, i) => { block.tabIndex = i === active ? 0 : -1; });
    all[active].focus();
  });
  set(parts);
  return { el: root, set, destroy };
}

function meter(parent, { value = 0, max = 100, color, label } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", "orbit-ui-meter");
  root.setAttribute("role", "meter"); root.setAttribute("aria-valuemin", "0"); root.setAttribute("aria-valuemax", String(max));
  if (label) root.setAttribute("aria-label", label);
  if (color) root.style.setProperty("--orbit-ui-meter", color);
  const fill = el(root, "span", "orbit-ui-meter-fill");
  function set(next) {
    const number = clamp(Number(next) || 0, 0, max > 0 ? max : 0), ratio = max > 0 ? number / max : 0;
    fill.style.setProperty("--orbit-ui-meter-ratio", String(ratio));
    root.setAttribute("aria-valuenow", String(number)); root.setAttribute("aria-valuetext", formatPercent(ratio));
  }
  set(value);
  return { el: root, set };
}

function legend(parent, { items = [], onToggle } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", "orbit-ui-legend");
  if (!onToggle) root.setAttribute("role", "list");
  const off = new Set();
  function set(next) {
    root.replaceChildren();
    for (const item of Array.isArray(next) ? next : []) {
      if (item.on === false) off.add(item.id); else if (item.on === true) off.delete(item.id);
      const node = el(root, onToggle ? "button" : "span", "orbit-ui-legend-item");
      if (onToggle) {
        node.type = "button"; node.setAttribute("aria-pressed", String(!off.has(item.id)));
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
      if (item.value !== undefined && item.value !== null) el(node, "span", "orbit-ui-legend-value", typeof item.value === "number" ? formatNumber(item.value) : item.value);
    }
  }
  set(items);
  return { el: root, set };
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function dataTable(parent, { columns = [], rows = [], sticky = true, onRow, sort, onSort, decorate, page = DATA_TABLE_PAGE_ROWS } = {}) {
  ensureKitStyles(parent, "charts");
  const doc = docOf(parent);
  const tracks = columns.map((column, index) => (typeof column.width === "number" ? `${column.width}px` : column.width) || (index ? "minmax(52px, 1fr)" : "minmax(0, 1.6fr)"));
  const list = kitRows(parent, { cols: tracks.join(" ") });
  list.classList.add("orbit-ui-table", "orbit-ui-data-table", "mod-compact");
  list.classList.toggle("mod-static", !sticky);
  list.setAttribute("role", "table");
  const head = el(list, "div", "orbit-ui-thead");
  head.setAttribute("role", "row");
  head.setAttribute("aria-rowindex", "1");
  const pageRows = Math.max(1, Math.floor(Number(page)) || DATA_TABLE_PAGE_ROWS);
  let data = [], drawn = 0, more = null, moreRow = null;
  let order = sort?.id !== undefined ? { id: sort.id, dir: /^asc/.test(sort.dir) ? "asc" : "desc" } : null;
  const numeric = column => (column.align ? column.align === "end" : data.some(row => typeof row[column.id] === "number"));
  const headers = new Map();
  for (const column of columns) {
    const cell = el(head, "div", "orbit-ui-th-cell");
    cell.setAttribute("role", "columnheader");
    const th = el(cell, "button", "orbit-ui-th");
    el(th, "span", "orbit-ui-th-label", column.label ?? "");
    th.type = "button"; th.dataset.column = String(column.id);
    th.addEventListener("click", () => {
      const dir = order?.id === column.id ? (order.dir === "asc" ? "desc" : "asc") : numeric(column) ? "desc" : "asc";
      order = { id: column.id, dir };
      render(false); onSort?.(column.id, dir);
    });
    headers.set(column.id, { cell, th });
  }

  let collatorLang = "";
  let cachedCollator = null;
  const getCollator = () => {
    const lang = language();
    if (lang !== collatorLang || !cachedCollator) {
      collatorLang = lang;
      cachedCollator = new Intl.Collator(lang, { numeric: true, sensitivity: "base" });
    }
    return cachedCollator;
  };

  function sorted() {
    if (!order || data.length <= 1) return data;
    const sign = order.dir === "asc" ? 1 : -1;
    const id = order.id;
    let allIso = true;
    let allNum = true;
    for (let i = 0; i < data.length; i++) {
      const v = data[i][id];
      if (v === undefined || v === null || v === "") continue;
      if (typeof v === "number") { allIso = false; }
      else if (typeof v === "string" && v.length === 10 && ISO_DAY.test(v)) { allNum = false; }
      else { allIso = false; allNum = false; break; }
    }
    if (allIso) {
      let alreadySorted = true;
      for (let i = 1; i < data.length; i++) {
        const a = data[i - 1][id], b = data[i][id];
        const ae = a === undefined || a === null || a === "", be = b === undefined || b === null || b === "";
        const ok = (ae || be) ? (!ae || be) : (sign > 0 ? a <= b : a >= b);
        if (!ok) { alreadySorted = false; break; }
      }
      if (alreadySorted) return data;
    }
    const compare = (!allNum && !allIso) ? getCollator() : null;
    return data.map((row, index) => ({ row, index })).sort((a, b) => {
      const x = a.row[id], y = b.row[id];
      const xe = x === undefined || x === null || x === "", ye = y === undefined || y === null || y === "";
      if (xe || ye) return xe === ye ? a.index - b.index : xe ? 1 : -1;
      let result;
      if (typeof x === "number" && typeof y === "number") result = x - y;
      else if (allIso) result = x < y ? -1 : x > y ? 1 : 0;
      else result = compare.compare(String(x), String(y));
      return result ? result * sign : a.index - b.index;
    }).map(item => item.row);
  }

  const pool = [];
  const SENTINEL = Symbol("unset");

  function showMore(left) {
    if (left <= 0 && !more) return;
    if (!more) {
      const { sentinel, nextCount } = require("./windowed-list");
      moreRow = el(list, "div", "orbit-ui-data-table-more");
      moreRow.setAttribute("role", "row");
      const holder = el(moreRow, "div");
      holder.setAttribute("role", "cell");
      more = sentinel(holder, { more: () => { drawn = nextCount(drawn, data.length, pageRows); render(false); }, label: count => `${t("Show more")} +${count}` });
    }
    if (list.lastElementChild !== moreRow) list.appendChild(moreRow);
    moreRow.hidden = left <= 0;
    more.update(left);
  }

  function render(fresh) {
    const curLang = language();
    const numbers = columns.map(column => numeric(column));
    for (let c = 0; c < columns.length; c++) {
      const column = columns[c];
      const { cell, th } = headers.get(column.id);
      cell.classList.toggle("mod-num", numbers[c]);
      th.classList.toggle("mod-num", numbers[c]);
      if (order?.id === column.id) cell.setAttribute("aria-sort", order.dir === "asc" ? "ascending" : "descending");
      else cell.removeAttribute("aria-sort");
    }
    const items = sorted();
    const count = Math.min(items.length, Math.max(drawn, pageRows));
    drawn = count;
    list.setAttribute("aria-rowcount", String(items.length + 1));
    const frag = count > pool.length && typeof doc?.createDocumentFragment === "function" ? doc.createDocumentFragment() : null;
    for (let i = 0; i < count; i++) {
      const item = items[i];
      let rec = pool[i];
      if (!rec) {
        rec = { item, line: null, baseClass: "", cells: [], prevValues: new Array(columns.length).fill(SENTINEL), prevNum: new Array(columns.length).fill(null), lang: "" };
        const host = frag || list;
        const line = kitRow(host, { onOpen: onRow ? () => onRow(rec.item) : undefined });
        line.setAttribute("role", "row");
        rec.line = line;
        rec.baseClass = line.className;
        for (let c = 0; c < columns.length; c++) {
          const cell = kitCell(line, numbers[c] ? "mod-num" : c === 0 ? "mod-title" : "");
          cell.setAttribute("role", "cell");
          rec.cells.push(cell);
          rec.prevNum[c] = numbers[c];
        }
        pool.push(rec);
      } else {
        rec.item = item;
        if (rec.line.className !== rec.baseClass) rec.line.className = rec.baseClass;
        rec.line.removeAttribute("aria-current");
        if (!rec.line.parentNode) list.appendChild(rec.line);
      }
      const rowIndex = String(i + 2);
      if (rec.line.getAttribute("aria-rowindex") !== rowIndex) rec.line.setAttribute("aria-rowindex", rowIndex);
      for (let c = 0; c < columns.length; c++) {
        const column = columns[c];
        const cell = rec.cells[c];
        if (rec.prevNum[c] !== numbers[c]) {
          cell.classList.toggle("mod-num", numbers[c]);
          rec.prevNum[c] = numbers[c];
        }
        const value = item[column.id];
        const pureFormat = !column.format || column.format.length <= 1;
        if (!fresh && pureFormat && rec.prevValues[c] === value && rec.lang === curLang) continue;
        rec.prevValues[c] = value;
        const shown = column.format
          ? column.format(value, item)
          : typeof value === "number"
            ? formatNumber(value, { compact: false })
            : value;
        const isNode = Boolean(shown && (shown.nodeType || typeof shown.tagName === "string"));
        if (isNode) {
          cell.replaceChildren(shown);
        } else {
          const str = String(shown ?? "");
          if (cell.firstChild && (cell.firstChild.nodeType === 1 || typeof cell.firstChild.tagName === "string")) cell.replaceChildren();
          if (cell.textContent !== str) cell.textContent = str;
        }
        cell.classList.toggle("is-zero", value === 0);
      }
      rec.lang = curLang;
      decorate?.(rec.line, item);
    }
    if (frag) list.appendChild(frag);
    for (let i = count; i < pool.length; i++) {
      if (pool[i].line.parentNode) pool[i].line.remove();
    }
    showMore(items.length - count);
  }

  const set = next => { data = Array.isArray(next) ? next : []; render(true); };
  set(rows);
  return { el: list, set, destroy: () => { more?.disconnect(); more = null; moreRow?.remove(); moreRow = null; } };
}

const sizeOf = size => { const match = /^(\d{1,2})x(\d{1,2})$/.exec(String(size ?? "")); return match ? [Math.max(1, Number(match[1])), Math.max(1, Number(match[2]))] : null; };
const homes = new WeakMap();
const FLIP = "orbit-ui-flip";

function widgetGrid(parent, { label, editing = false, onReorder, onFit, even = true } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", "orbit-ui-widget-grid");
  root.setAttribute("role", "list");
  if (label) root.setAttribute("aria-label", label);
  const win = winOf(root);
  const tiles = new Map(), byElement = new Map();
  const status = el(root, "div", "orbit-ui-sr");
  status.setAttribute("role", "status");
  let columns = 0, width = -1, observer = null, editingOn = false, drag = null, metrics = null;

  const motion = () => {
    const style = win.getComputedStyle(root), duration = parseFloat(style.getPropertyValue("--orbit-ui-fast"));
    return { reduce: Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches),
      duration: Number.isFinite(duration) ? duration : WIDGET_GLIDE_MS, easing: style.getPropertyValue("--orbit-ui-ease").trim() || "ease" };
  };
  const elements = () => [...root.children].filter(node => byElement.has(node));
  const order = () => elements().map(node => byElement.get(node).id);
  function place(tile) {
    const [wide, high] = sizeOf(tile.size) || [2, 2], span = columns ? Math.min(wide, columns) : wide;
    const gridColumn = `span ${span}`, gridRow = `span ${high}`;
    if (tile.el.style.gridColumn !== gridColumn) tile.el.style.gridColumn = gridColumn;
    if (tile.el.style.gridRow !== gridRow) tile.el.style.gridRow = gridRow;
  }
  function readMetrics() {
    const style = win.getComputedStyle(root);
    metrics = { gap: parseFloat(style.columnGap) || 12, cell: parseFloat(style.getPropertyValue("--orbit-ui-widget-min")) || 164, page: style.getPropertyValue("--orbit-ui-widget-page").trim() };
  }
  function fit(measured) {
    arm();
    const box = measured ?? root.clientWidth;
    if (!box) return false;
    if (measured === undefined || !metrics) readMetrics();
    const resized = box !== width;
    width = box;
    let next = clamp(Math.floor((box + metrics.gap) / (metrics.cell + metrics.gap)), 2, 12);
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
      const entry = Array.isArray(entries) ? entries.find(item => item?.target === root && item.contentRect) : null;
      const box = entry ? Math.round(entry.contentRect.width) : root.clientWidth;
      if (box !== width && fit(box)) onFit?.(columns, width);
    });
    observer.observe(root);
  }
  function stop() { endDrag(false); observer?.disconnect(); observer = null; width = -1; }

  function flip(change, still) {
    const { reduce, duration, easing } = motion();
    const moving = elements().filter(node => node !== still && node !== drag?.tile.el);
    const before = reduce ? null : new Map(moving.map(node => [node, node.getBoundingClientRect()]));
    for (const node of moving) for (const animation of node.getAnimations?.() || []) if (animation.id === FLIP) animation.cancel();
    change();
    if (reduce) return;
    for (const node of moving) {
      if (!node.isConnected) continue;
      const from = before.get(node), to = node.getBoundingClientRect(), dx = from.left - to.left, dy = from.top - to.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration, easing, id: FLIP });
    }
  }
  function reorder(node, index) {
    const items = elements(), from = items.indexOf(node), to = clamp(index, 0, items.length - 1);
    if (from < 0 || from === to) return false;
    if (from < to) for (const other of items.slice(from + 1, to + 1)) root.insertBefore(other, node);
    else { const after = node.nextSibling; for (const other of items.slice(to, from)) root.insertBefore(other, after); }
    return true;
  }
  const announce = node => { status.textContent = t("Moved to position {index} of {count}", { index: elements().indexOf(node) + 1, count: tiles.size }); };

  function add(tile) {
    if (!tile?.el) return tile;
    const previous = tiles.get(tile.id);
    if (previous && previous !== tile) remove(previous.id);
    tiles.set(tile.id, tile); byElement.set(tile.el, tile); homes.set(tile.el, internals);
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
    flip(() => { tile.el.remove(); tiles.delete(id); byElement.delete(tile.el); homes.delete(tile.el); tile.el.removeAttribute("role"); }, tile.el);
    return tile;
  }
  function move(id, index) {
    const tile = tiles.get(id);
    if (tile) flip(() => reorder(tile.el, index), null);
    return order();
  }
  function setEditing(on) {
    editingOn = Boolean(on);
    root.classList.toggle("is-editing", editingOn);
    if (!editingOn) endDrag(false);
  }
  function moveBy(tile, step) {
    if (!editingOn) return false;
    const items = elements(), index = items.indexOf(tile.el);
    let moved = false;
    flip(() => { moved = reorder(tile.el, index + step); }, null);
    if (moved) { announce(tile.el); onReorder?.(order()); }
    return true;
  }

  const scrollerOf = node => {
    for (let at = node.parentElement; at; at = at.parentElement) {
      const style = win.getComputedStyle(at);
      if (/(auto|scroll)/.test(style.overflowY) && at.scrollHeight > at.clientHeight) return at;
    }
    return null;
  };
  function startDrag(tile, event) {
    if (!editingOn || drag || event.button !== 0 || event.target.closest?.("button:not(.orbit-ui-widget-grip), input, select, textarea, a, [contenteditable='true']")) return;
    event.preventDefault();
    try { tile.el.setPointerCapture(event.pointerId); } catch { return; }
    drag = { tile, pointer: event.pointerId, x0: event.clientX, y0: event.clientY, x: event.clientX, y: event.clientY, lifted: false, start: order(), last: null, frame: null };
    for (const [type, listener] of DRAG_EVENTS) tile.el.addEventListener(type, listener);
    docOf(root).addEventListener("keydown", onKey, true);
  }
  function follow() {
    const node = drag.tile.el, box = root.getBoundingClientRect();
    const x = drag.x - box.left - drag.grabX - node.offsetLeft, y = drag.y - box.top - drag.grabY - node.offsetTop;
    node.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(${drag.scale})`;
  }
  function mark() {
    const node = drag.tile.el;
    drag.slot.style.transform = `translate(${node.offsetLeft}px, ${node.offsetTop}px)`;
    drag.slot.style.width = `${node.offsetWidth}px`; drag.slot.style.height = `${node.offsetHeight}px`;
  }
  function lift() {
    const node = drag.tile.el, box = node.getBoundingClientRect();
    drag.lifted = true; drag.grabX = drag.x0 - box.left; drag.grabY = drag.y0 - box.top; drag.scale = motion().reduce ? 1 : 1.02;
    drag.scroller = scrollerOf(root);
    for (const animation of node.getAnimations?.() || []) animation.cancel();
    root.classList.add("is-dragging"); node.classList.add("is-lifted");
    drag.slot = el(root, "div", "orbit-ui-widget-slot");
    drag.slot.style.transition = "none";
    mark();
    void drag.slot.offsetWidth;
    drag.slot.style.transition = "";
  }
  function hover() {
    const node = drag.tile.el, box = root.getBoundingClientRect(), x = drag.x - box.left, y = drag.y - box.top;
    let target = null, end = 0;
    for (const other of elements()) {
      if (other === node) continue;
      const left = other.offsetLeft, top = other.offsetTop, wide = other.offsetWidth, high = other.offsetHeight;
      end = Math.max(end, top + high);
      const insetX = Math.min(wide * 0.2, 40), insetY = Math.min(high * 0.2, 40);
      if (x >= left + insetX && x <= left + wide - insetX && y >= top + insetY && y <= top + high - insetY) target = other;
    }
    const items = elements(), index = target ? items.indexOf(target) : y > end ? items.length - 1 : -1;
    if (index < 0) return;
    const key = target || "end";
    if (key === drag.last) return;
    drag.last = key;
    let moved = false;
    flip(() => { moved = reorder(node, index); }, node);
    if (moved) { follow(); mark(); }
  }
  function scrollEdge() {
    const scroller = drag?.scroller;
    if (!scroller) return;
    const box = scroller.getBoundingClientRect(), zone = 48;
    const push = drag.y < box.top + zone ? drag.y - box.top - zone : drag.y > box.bottom - zone ? drag.y - box.bottom + zone : 0;
    if (!push) { drag.frame?.(); drag.frame = null; return; }
    if (drag.frame) return;
    drag.frame = require("../runtime/frame").nextFrame(win, () => {
      if (!drag) return;
      drag.frame = null;
      const before = scroller.scrollTop;
      scroller.scrollTop += clamp(push / zone, -1, 1) * 14;
      if (scroller.scrollTop !== before) { follow(); hover(); mark(); }
      scrollEdge();
    });
  }
  function onMove(event) {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag.x = event.clientX; drag.y = event.clientY;
    if (!drag.lifted) { if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < 4) return; lift(); }
    follow(); hover(); scrollEdge();
  }
  const onUp = event => { if (drag && (event.pointerId === undefined || event.pointerId === drag.pointer)) endDrag(true); };
  const onKey = event => { if (drag && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); endDrag(false); } };
  const DRAG_EVENTS = [["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onUp], ["lostpointercapture", onUp]];
  function endDrag(keep) {
    if (!drag) return;
    const { tile, lifted, start, pointer, frame, slot } = drag, node = tile.el;
    drag = null;
    frame?.();
    for (const [type, listener] of DRAG_EVENTS) node.removeEventListener(type, listener);
    docOf(root).removeEventListener("keydown", onKey, true);
    try { if (node.hasPointerCapture?.(pointer)) node.releasePointerCapture(pointer); } catch {}
    slot?.remove();
    if (!lifted) return;
    if (!keep) flip(() => { for (const id of start) { const other = tiles.get(id); if (other) root.insertBefore(other.el, status); } }, null);
    root.classList.remove("is-dragging");
    const hanging = node.style.transform, { reduce, duration, easing } = motion();
    node.style.transform = "";
    if (reduce || !hanging || !node.isConnected) node.classList.remove("is-lifted");
    else {
      const landing = node.animate([{ transform: hanging }, { transform: "none" }], { duration, easing, id: FLIP });
      landing.onfinish = landing.oncancel = () => node.classList.remove("is-lifted");
    }
    const now = order();
    if (keep && now.join("\n") !== start.join("\n")) onReorder?.(now);
  }

  const internals = { startDrag, moveBy, place, flip, remove, editing: () => editingOn };
  const destroy = () => { stop(); for (const tile of tiles.values()) tile.setBusy?.(false); root.remove(); };
  arm();
  setEditing(editing);
  return { el: root, add, remove, order, setEditing, fit: () => { fit(); }, move, destroy };
}

function sizeGlyph(parent, wide, high) {
  const unit = wide > 4 || high > 3 ? 2.5 : 3.5, gap = 1, w = Math.min(wide, 6), h = Math.min(high, 4), shapes = [];
  for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) shapes.push(["rect", { x: col * (unit + gap), y: row * (unit + gap), width: unit, height: unit, rx: 0.8, fill: "currentColor" }]);
  return drawSvg(parent, w * unit + (w - 1) * gap, h * unit + (h - 1) * gap, shapes);
}
function widget(target, { id, title = "", icon, size = "2x2", sizes, caption, tone, onResize, onRemove, menu, actions = [] } = {}) {
  const grid = target && typeof target.add === "function" && target.el ? target : null, parent = grid ? grid.el : target;
  const doc = docOf(parent), root = doc.createElement("section");
  ensureKitStyles(doc, "charts");
  root.className = "orbit-ui-widget";
  const serial = ++uiState(doc).widgetSerial;
  const key = id ?? `tile-${serial}`;
  root.dataset.widget = String(key);
  let current = sizeOf(size) ? String(size) : "2x2";
  const choices = [...new Set([...(Array.isArray(sizes) ? sizes : []), current].filter(sizeOf).map(String))]
    .sort((a, b) => { const [aw, ah] = sizeOf(a), [bw, bh] = sizeOf(b); return aw * ah - bw * bh || aw - bw; });
  root.dataset.size = current;
  if (tone) root.dataset.tone = tone;
  let removeButton = null;
  if (onRemove) {
    removeButton = iconButton(root, { icon: "minus", label: t("Remove {name}", { name: title }), size: "small", onClick: () => { if (onRemove() !== false) homes.get(root)?.remove(key); } });
    removeButton.classList.add("orbit-ui-widget-remove"); removeButton.dataset.action = "remove";
  }
  const head = el(root, "header", "orbit-ui-widget-head");
  const grip = iconButton(head, { icon: "grip-vertical", label: t("Drag to rearrange"), size: "small" });
  grip.classList.add("orbit-ui-widget-grip"); grip.dataset.action = "drag"; grip.setAttribute("aria-keyshortcuts", "Alt+ArrowLeft Alt+ArrowRight");
  if (icon) iconInto(el(head, "span", "orbit-ui-widget-icon"), icon);
  const titleEl = el(head, "h3", "orbit-ui-widget-title", title);
  titleEl.id = `orbit-ui-widget-title-${serial}`;
  root.setAttribute("aria-labelledby", titleEl.id);
  const captionEl = el(head, "span", "orbit-ui-widget-caption");
  el(head, "span", "orbit-ui-spacer");
  const tools = el(head, "div", "orbit-ui-widget-actions");
  for (const action of actions || []) {
    const button = iconButton(tools, { icon: action.icon, label: action.label, size: "small", onClick: action.onClick });
    if (action.id) button.dataset.action = String(action.id);
  }
  if (menu) {
    const more = iconButton(tools, { icon: "more-horizontal", label: t("More"), size: "small", onClick: () => popover(more, menu, { placement: "bottom-end", kind: "menu" }) });
    more.setAttribute("aria-haspopup", "menu"); more.dataset.action = "menu";
  }
  const picker = el(head, "div", "orbit-ui-segmented mod-icons orbit-ui-widget-sizes");
  picker.setAttribute("role", "radiogroup"); picker.setAttribute("aria-label", t("Resize"));
  const options = new Map();
  for (const choice of choices.length > 1 ? choices : []) {
    const [wide, high] = sizeOf(choice), option = el(picker, "button");
    option.type = "button"; option.dataset.size = choice; option.setAttribute("role", "radio");
    option.setAttribute("aria-label", t("{columns} × {rows}", { columns: wide, rows: high }));
    sizeGlyph(option, wide, high);
    option.addEventListener("click", () => choose(choice));
    options.set(choice, option);
  }
  if (!options.size) picker.remove();
  picker.addEventListener("keydown", event => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key], list = [...options.keys()], index = list.indexOf(current);
    if (!step || index < 0 || event.altKey) return;
    event.preventDefault(); event.stopPropagation();
    choose(list[(index + step + list.length) % list.length]); options.get(current)?.focus();
  });
  const body = el(root, "div", "orbit-ui-widget-body");
  const foot = el(root, "footer", "orbit-ui-widget-foot");
  let emptyEl = null;

  const showSize = () => { for (const [choice, option] of options) { const on = choice === current; option.setAttribute("aria-checked", String(on)); option.tabIndex = on ? 0 : -1; } };
  function setSize(next) {
    if (!sizeOf(next) || String(next) === current) return handle;
    const apply = () => { current = String(next); root.dataset.size = current; showSize(); homes.get(root)?.place(handle); };
    const home = homes.get(root);
    if (home) home.flip(apply, null); else apply();
    return handle;
  }
  function choose(next) { if (String(next) === current) return; setSize(next); onResize?.(current); }
  function setTitle(text) {
    titleEl.textContent = text ?? "";
    removeButton?.setAttribute("aria-label", t("Remove {name}", { name: text ?? "" }));
    return handle;
  }
  function setCaption(text) { captionEl.textContent = text ?? ""; captionEl.hidden = !text; return handle; }
  let busySpinner = null, busyTimer = null;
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
    if (text === null || text === undefined || text === false) { emptyEl?.remove(); emptyEl = null; root.classList.remove("is-empty"); return handle; }
    emptyEl ||= root.insertBefore(docOf(root).createElement("div"), foot);
    emptyEl.className = "orbit-ui-widget-empty";
    emptyEl.textContent = typeof text === "string" && text ? text : t("No data");
    root.classList.add("is-empty");
    return handle;
  }
  const handle = { el: root, head, body, foot, id: key, get size() { return current; }, setSize, setTitle, setCaption, setBusy, setEmpty };
  root.addEventListener("pointerdown", event => homes.get(root)?.startDrag(handle, event));
  root.addEventListener("keydown", event => {
    if (!event.altKey || event.ctrlKey || event.metaKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    const home = homes.get(root);
    if (!home?.editing()) return;
    event.preventDefault(); event.stopPropagation();
    home.moveBy(handle, event.key === "ArrowLeft" ? -1 : 1);
  });
  setTitle(title); setCaption(caption); showSize();
  if (grid) grid.add(handle); else parent.appendChild(root);
  return handle;
}

module.exports = {
  formatNumber, formatPercent, widgetGrid, widget, stat, delta, barList, segmentBar, meter, legend, chartTip, tipRow, tipTitle, dataTable,
};
