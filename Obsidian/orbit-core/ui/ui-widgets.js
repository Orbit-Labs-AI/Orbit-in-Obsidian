"use strict";
// The Orbit UI kit's widgets and figures (round Feature 13, 0.1.0-dev.7): a home-screen grid of tiles, the tile, and the
// figures that fill tiles (stat, delta chip, bar list, segmented bar, meter, legend, chart tooltip, data table). The SVG
// charts in ui-charts.js share the tooltip and the number formats. What the look takes from where:
//   Apple WidgetKit and the iOS home screen: size families on a grid of equal cells (small 1×1, medium 2×1 and 2×2, large
//     4×2), one idea per tile, content first and chrome on demand, an edit mode that rearranges and resizes tiles, the
//     remove badge on a tile's corner;
//   Material 3 tonal surfaces: a tile is a soft tint of the text colour, with no border and no shadow at rest;
//   Tremor: the KPI card, BadgeDelta (delta), BarList (barList), CategoryBar (segmentBar), ProgressBar (meter);
//   Ant Design's Statistic: the value is the hero, its unit smaller and muted beside it;
//   shadcn/ui charts: one tooltip that lists every series with line keys, the value strong and the name muted;
//   Linear Insights and Vercel Geist: dense type, hairlines rather than boxes, controls quiet until hovered.
// Like ui-kit.js, a helper returns DOM, adds nothing to the document or the window while nothing is open, and keeps no
// timer while idle. The grid has one ResizeObserver, which lets go when the grid leaves the document (fit() takes it up
// again); a drag listens on the tile it captured, and for Escape on the document, only until the release; a chart
// tooltip listens to the document only while it shows. Both suites share this file verbatim, so it speaks only of
// tiles, series, items and nodes.
//
//   formatNumber(value, { compact = true, digits = 1, sign = false }) → "1,284", "1.2 万", "12K"; compact "always" (axes)
//     shortens below 10,000 too, false never shortens. Negative numbers take a true minus sign.
//   formatPercent(ratio, { digits = 0, sign = false }) → "46%", "<1%", ">99%", "+12%"
//   widgetGrid(parent, { label?, editing?, onReorder?(ids), even = true }) → { el, add(widget), remove(id), order(),
//     setEditing(on), fit(), move(id, index), destroy() }: equal cells (columns = clamp(floor((width + gap) / (164 +
//     gap)), 2, 12), from five up rounded down to an even count unless even is false; rows of --orbit-ui-widget-row)
//     filled densely in DOM order. In edit mode a tile drags anywhere but its controls (or by its handle), the others
//     glide out of its way, Escape puts everything back, and Alt+←/→ moves the focused tile one place; onReorder gets the
//     ids after a drag that changed the order and after each keyboard move.
//   widget(grid | parent, { id, title, icon?, size = "2x2", sizes?, caption?, tone?, onResize?(size), onRemove?(), menu?(panel,
//     close), actions? }) → { el, head, body, foot, id, size, setSize, setTitle, setCaption, setBusy, setEmpty }. size is
//     "<columns>x<rows>". The head shows the icon, the title and the caption; hover or focus shows the actions and ⋯;
//     edit mode shows the handle, the sizes as grid glyphs and the remove badge (onRemove returning false keeps the tile).
//   stat(parent, { label?, value, unit?, delta?, caption?, size? }) → { el, set(changes) }: size "s" (16px, a figure in a
//     row of facts), "m" (28px), "l" (40px), "hero" (56px) or, by default, 28px in a one-cell tile and 40px in a larger one.
//   delta(parent, { value, format = "percent" | "number", good = "up" | "down" | "none", against? }) → chip
//   barList(parent, { items: [{ id, label, value, hint?, icon?, color?, onClick? }], max?, format?, limit? }) → { el, set }
//   segmentBar(parent, { parts: [{ id, label, value, color }], tall?, format?, print?, label?, focusable = true }) → { el,
//     set, destroy }: focusable false keeps the parts out of the tab order (a bar inside a row that is itself the control)
//   meter(parent, { value, max = 100, color?, label? }) → { el, set(value) }
//   legend(parent, { items: [{ id, label, color, shape?, value?, icon?, on? }], onToggle?(id, on) }) → { el, set(items) }
//   chartTip(host) → { show(clientX, clientY, build?(panel)), hide(), el }; tipTitle(panel, text); tipRow(panel, { color?,
//     shape?, label, value })
//   dataTable(parent, { columns: [{ id, label, align?, format?, width? }], rows, sticky?, onRow?, sort?, onSort?,
//     decorate?(rowElement, row) }) → { el, set }: decorate marks a drawn row (a data- hook, is-selected)
const { setIcon } = require("obsidian");
const { t, language } = require("../runtime/i18n");
const { frameBatched } = require("../runtime/schedule");
const { el, iconButton, popover, rows: kitRows, row: kitRow, cell: kitCell, spinner } = require("./ui-kit");
const { uiState } = require("./state");
const { ensureKitStyles } = require("./kit-styles");

// A node's document and window: Obsidian's node.doc and node.win follow popout windows; elsewhere the document that
// holds the node, else the global one.
const docOf = node => node?.doc || (node?.getRootNode?.()?.nodeType === 9 ? node.getRootNode() : null) || globalThis.activeDocument || globalThis.document;
const winOf = node => node?.win || docOf(node).defaultView || globalThis;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const isNumber = value => value !== null && value !== undefined && value !== "" && typeof value !== "boolean" && Number.isFinite(Number(value));
const MINUS = "−";
function iconInto(box, icon) {
  box.setAttribute("aria-hidden", "true");
  if (typeof icon === "string") { try { setIcon?.(box, icon); } catch { /* Icons are decoration. */ } }
  else if (icon?.nodeType === 1) box.appendChild(icon);
  return box;
}
const SVG_NS = "http://www.w3.org/2000/svg";
function drawSvg(parent, width, height, shapes, className) {
  const doc = docOf(parent), svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`); svg.setAttribute("width", String(width)); svg.setAttribute("height", String(height)); svg.setAttribute("aria-hidden", "true");
  // Inline sizes: a control's rule for its icons (14px or 16px squares) must not stretch a drawn mark.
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

// Number formats, made once per language and options.
const formats = new Map();
function numberFormat(lang, options) {
  const key = `${lang}:${JSON.stringify(options)}`;
  if (!formats.has(key)) formats.set(key, new Intl.NumberFormat(lang, options));
  return formats.get(key);
}
const signed = (text, number, sign) => {
  const shown = /[1-9]/.test(text);
  return number < 0 && shown ? MINUS + text : sign && number > 0 && shown ? `+${text}` : text;
};
function formatNumber(value, { compact = true, digits = 1, sign = false } = {}) {
  if (!isNumber(value)) return "–";
  const number = Number(value), lang = language(), size = Math.abs(number);
  const short = compact === "always" || (compact && size >= 10000);
  let text = numberFormat(lang, short ? { notation: "compact", maximumFractionDigits: digits } : { maximumFractionDigits: Number.isInteger(number) ? 0 : digits }).format(size);
  // 1.2万 → 1.2 万: Chinese puts a space between a number and its unit, as the rest of the interface does.
  if (short && lang !== "en") text = text.replace(/(\d)(?=[^\d\s.,])/u, "$1 ");
  return signed(text, number, sign);
}
// A share that rounds to 0% or 100% while it is neither reads "<1%" or ">99%".
function formatPercent(ratio, { digits = 0, sign = false } = {}) {
  if (!isNumber(ratio)) return "–";
  const number = Number(ratio), format = numberFormat(language(), { style: "percent", maximumFractionDigits: digits }), step = 10 ** -(digits + 2);
  if (!sign && number > 0 && number < step / 2) return `<${format.format(step)}`;
  if (!sign && number < 1 && number > 1 - step / 2) return `>${format.format(1 - step)}`;
  return signed(format.format(Math.abs(number)), number, sign);
}

// --- Chart tooltip ------------------------------------------------------------------------------------------------
// One floating panel per host, fixed to the window beside the pointer (14px right and below, flipped to the other side
// at the window's edge) and kept inside it. It joins the document only while it shows; meanwhile a capturing pointer
// listener hides it once the pointer leaves the host or the host leaves the document, and a scroll hides it.
// show(x, y) without build only moves it. Rows are built with textContent: labels are data.
function chartTip(host) {
  ensureKitStyles(host, "charts");
  const doc = docOf(host), win = winOf(host);
  const panel = doc.createElement("div");
  panel.className = "orbit-ui-chart-tip"; panel.setAttribute("role", "tooltip"); panel.setAttribute("aria-hidden", "true");
  const away = event => { if (!host.isConnected || !host.contains(event.target)) hide(); };
  const scrolled = event => { if (!panel.contains(event.target)) hide(); };
  function place(x, y) {
    const margin = 8, offset = 14, wide = panel.offsetWidth, tall = panel.offsetHeight;
    let left = x + offset, top = y + offset;
    if (left + wide > win.innerWidth - margin) left = x - offset - wide;
    if (top + tall > win.innerHeight - margin) top = y - offset - tall;
    left = clamp(left, margin, Math.max(margin, win.innerWidth - margin - wide));
    top = clamp(top, margin, Math.max(margin, win.innerHeight - margin - tall));
    panel.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }
  function show(clientX, clientY, build) {
    if (!host.isConnected) { hide(); return; }
    if (!panel.isConnected) {
      doc.body.appendChild(panel);
      doc.addEventListener("pointermove", away, true); doc.addEventListener("pointerdown", away, true); doc.addEventListener("scroll", scrolled, true);
    }
    if (build) { panel.replaceChildren(); build(panel); }
    place(clientX, clientY);
  }
  function hide() {
    if (!panel.isConnected) return;
    panel.remove();
    doc.removeEventListener("pointermove", away, true); doc.removeEventListener("pointerdown", away, true); doc.removeEventListener("scroll", scrolled, true);
  }
  return { show, hide, el: panel };
}
function tipTitle(panel, text) { return el(panel, "div", "orbit-ui-chart-tip-title", text ?? ""); }
// A row: a key in the series colour (a short line by default; "square", "dot" or "dash"), the name muted, the value
// strong and tabular. A number value is formatted.
function tipRow(panel, { color, shape = "line", label = "", value = "" } = {}) {
  const line = el(panel, "div", "orbit-ui-chart-tip-row");
  const key = el(line, "span", "orbit-ui-chart-tip-key");
  key.dataset.shape = shape;
  if (color) key.style.setProperty("--orbit-ui-key", color); else key.classList.add("is-empty");
  el(line, "span", "orbit-ui-chart-tip-label", label);
  el(line, "span", "orbit-ui-chart-tip-value", typeof value === "number" ? formatNumber(value) : value);
  return line;
}

// --- Figures ------------------------------------------------------------------------------------------------------
// A change chip: a small triangle and the signed change, green when it goes the good way, red when not, grey when it
// is zero, unknown or neither way is good. A rise of ten times or more reads as a multiple ("×36" rather than
// "+3,500%"). The accessible name (Obsidian's tooltip) adds the period it compares with.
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

// A figure: the label (often left to the tile's head), the value as the hero in proportional figures with its unit
// smaller and muted beside it, the change chip beside or under it, and a caption in faint ink. A number value is
// shortened from 10,000; in Chinese the 万 or 亿 of a shortened number joins the unit. set() changes the given fields.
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

// Ranked bars on one baseline (Tremor's BarList): each row a tinted bar under its name, the value at the row's end in
// tabular figures, a hint before it when the tile is wide enough. Bars are as long as value / max (the largest value by
// default); the caller orders the items. Past `limit` rows a quiet button shows the rest. Values take one style per
// list: all shortened once the largest reaches 10,000.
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

// A resolved CSS colour as [r, g, b, a] (0–255), read back from a one-pixel canvas so every colour syntax works.
// Cache key includes the document body theme classes/inline style so dark/light theme flips auto-invalidate (`PERF-15`).
const pixels = new Map();
let pixelContext = null;
function themeSignature(doc) {
  return `${doc?.body?.className || ""}|${doc?.body?.style?.cssText || ""}`;
}
function rgbaOf(doc, color, themeKey = themeSignature(doc)) {
  const cacheKey = `${themeKey}\u0000${color}`;
  if (pixels.has(cacheKey)) return pixels.get(cacheKey);
  let rgba = null;
  try {
    pixelContext ||= doc.createElement("canvas").getContext("2d", { willReadFrequently: true });
    pixelContext.clearRect(0, 0, 1, 1); pixelContext.fillStyle = "rgba(0, 0, 0, 0)"; pixelContext.fillStyle = color; pixelContext.fillRect(0, 0, 1, 1);
    rgba = [...pixelContext.getImageData(0, 0, 1, 1).data];
  } catch { rgba = null; }
  if (pixels.size >= 512) pixels.clear();
  pixels.set(cacheKey, rgba);
  return rgba;
}
// The colour a node shows: its background laid over its ancestors' down to the first opaque one (a tint of a tile, a
// translucent part of a bar), so text on it can pick white or near-black.
function shownColor(node, knownBg) {
  const doc = docOf(node), win = winOf(node), themeKey = themeSignature(doc), layers = [];
  if (knownBg) {
    const rgba = rgbaOf(doc, knownBg, themeKey);
    if (rgba && rgba[3] > 0) layers.push(rgba);
  }
  const start = knownBg ? node.parentElement : node;
  for (let at = start; at?.nodeType === 1; at = at.parentElement) {
    const rgba = rgbaOf(doc, win.getComputedStyle(at).backgroundColor, themeKey);
    if (rgba && rgba[3] > 0) layers.push(rgba);
    if (rgba && rgba[3] >= 255) break;
  }
  const bodyRgba = doc?.body ? rgbaOf(doc, win.getComputedStyle(doc.body).backgroundColor, themeKey) : null;
  let color = bodyRgba && bodyRgba[3] >= 255 ? [bodyRgba[0], bodyRgba[1], bodyRgba[2]]
    : doc?.body?.classList?.contains("theme-dark") ? [30, 30, 30] : [255, 255, 255];
  for (const [r, g, b, a] of layers.reverse()) color = color.map((v, i) => v + ([r, g, b][i] - v) * (a / 255));
  return color;
}
const luminance = ([r, g, b]) => [r, g, b].map(v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);

// One whole split into parts (Tremor's CategoryBar, the dataviz segmented bar): thin (8px, rounded ends, no text) or
// tall (28px blocks with 4px corners and each part's share printed inside where it fits, in white or near-black by the
// fill), parts in the given order with 2px gaps; a part at zero draws nothing. One tab stop: the arrows walk the parts,
// and hover or focus shows a part's name, amount and share. A tall bar measures its labels when its width changes
// (one ResizeObserver, released when the bar leaves the document or on destroy()). `print` "value" prints amounts. With
// focusable false the parts take no tab stop (hover still shows them): for a bar inside a row that is itself the control.
function segmentBar(parent, { parts = [], tall = false, format = value => formatNumber(value), print = "share", label, focusable = true } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", `orbit-ui-segbar${tall ? " mod-tall" : ""}`);
  root.setAttribute("role", "group");
  if (label) root.setAttribute("aria-label", label);
  const tip = chartTip(root), win = winOf(root);
  let list = [], total = 0, active = 0, observer = null, width = -1;
  const blocks = () => [...root.children];
  function describe(block, clientX, clientY) {
    const part = list[blocks().indexOf(block)];
    if (!part) return;
    const share = total ? part.value / total : 0;
    tip.show(clientX, clientY, panel => {
      tipTitle(panel, part.label ?? "");
      tipRow(panel, { color: part.color, shape: "square", label: formatPercent(share), value: format(part.value, part) });
    });
  }
  function layout() {
    if (!tall || !root.isConnected) return;
    // Phase 1: unhide labels before measuring (`PERF-15`).
    const measured = [];
    for (const block of blocks()) {
      const text = block.firstElementChild;
      if (!text) continue;
      text.hidden = false;
      measured.push({ block, text });
    }
    // Phase 2: read widths and colours in one pass.
    width = root.clientWidth;
    for (const item of measured) {
      item.overflow = item.text.scrollWidth + 12 > item.block.clientWidth;
      item.light = luminance(shownColor(item.block)) > 0.42;
    }
    // Phase 3: apply classes and hidden flags without intervening layout reads.
    for (const item of measured) {
      item.text.hidden = item.overflow;
      item.block.classList.toggle("is-light", item.light);
    }
  }
  const scheduleLayout = frameBatched(() => {
    if (!root.isConnected) { destroy(); return; }
    if (root.clientWidth !== width) layout();
  }, () => win);
  function arm() {
    if (!tall || observer || !win.ResizeObserver) return;
    observer = new win.ResizeObserver(() => scheduleLayout());
    observer.observe(root);
  }
  function destroy() { scheduleLayout.cancel(); observer?.disconnect(); observer = null; width = -1; tip.hide(); }
  function set(next) {
    list = (Array.isArray(next) ? next : []).filter(part => Number(part.value) > 0).map(part => ({ ...part, value: Number(part.value) }));
    total = list.reduce((sum, part) => sum + part.value, 0);
    active = Math.min(active, Math.max(0, list.length - 1));
    root.replaceChildren();
    list.forEach((part, index) => {
      const block = el(root, "span", "orbit-ui-segbar-part"), share = total ? part.value / total : 0;
      block.style.flexGrow = String(part.value);
      if (part.color) block.style.setProperty("--orbit-ui-part", part.color);
      if (part.id !== undefined) block.dataset.id = String(part.id);
      block.setAttribute("role", "img");
      block.setAttribute("aria-label", `${part.label ?? ""}: ${format(part.value, part)} (${formatPercent(share)})`);
      if (focusable) block.tabIndex = index === active ? 0 : -1;
      if (tall) el(block, "span", "orbit-ui-segbar-text", print === "value" ? format(part.value, part) : formatPercent(share));
      block.addEventListener("pointermove", event => describe(block, event.clientX, event.clientY));
      block.addEventListener("pointerleave", () => tip.hide());
      block.addEventListener("focus", () => { const box = block.getBoundingClientRect(); describe(block, box.left + box.width / 2, box.bottom); });
      block.addEventListener("blur", () => tip.hide());
    });
    arm(); layout();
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

// A single ratio against its limit: the fill in `color` (the accent by default) on a track that is a lighter step of the
// same colour, so the state reads across the whole bar.
function meter(parent, { value = 0, max = 100, color, label } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", "orbit-ui-meter");
  root.setAttribute("role", "meter"); root.setAttribute("aria-valuemin", "0"); root.setAttribute("aria-valuemax", String(max));
  if (label) root.setAttribute("aria-label", label);
  if (color) root.style.setProperty("--orbit-ui-meter", color);
  const fill = el(root, "span", "orbit-ui-meter-fill");
  function set(next) {
    const number = clamp(Number(next) || 0, 0, max > 0 ? max : 0), ratio = max > 0 ? number / max : 0;
    fill.style.width = `${ratio * 100}%`;
    root.setAttribute("aria-valuenow", String(number)); root.setAttribute("aria-valuetext", formatPercent(ratio));
  }
  set(value);
  return { el: root, set };
}

// Keys that name the series of a chart: a line key for lines, a square for bars and areas, a dot for nodes, then the
// name in muted ink and an optional value. With onToggle each key is a toggle (aria-pressed) that hides its series.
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

// --- Data table -----------------------------------------------------------------------------------------------------
// The kit's rows and sticky head (28px rows) with table roles. A column formats its cells (format(value, row) returns
// text or a node); numbers align at the end in tabular figures, zeros in faint ink. Every header sorts: a header cell is
// the columnheader (with aria-sort) around a sort button; the table sorts its rows itself (numbers by value, text by the
// language's order, empty cells last) and tells onSort(id, dir).
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function dataTable(parent, { columns = [], rows = [], sticky = true, onRow, sort, onSort, decorate } = {}) {
  ensureKitStyles(parent, "charts");
  const doc = docOf(parent);
  const tracks = columns.map((column, index) => (typeof column.width === "number" ? `${column.width}px` : column.width) || (index ? "minmax(52px, 1fr)" : "minmax(0, 1.6fr)"));
  const list = kitRows(parent, { cols: tracks.join(" ") });
  list.classList.add("orbit-ui-table", "orbit-ui-data-table", "mod-compact");
  list.classList.toggle("mod-static", !sticky);
  list.setAttribute("role", "table");
  const head = el(list, "div", "orbit-ui-thead");
  head.setAttribute("role", "row");
  let data = [];
  let order = sort?.id !== undefined ? { id: sort.id, dir: /^asc/.test(sort.dir) ? "asc" : "desc" } : null;
  const numeric = column => (column.align ? column.align === "end" : data.some(row => typeof row[column.id] === "number"));
  // Each header cell is the column header (it carries aria-sort) and holds a real button that sorts.
  const headers = new Map();
  for (const column of columns) {
    const cell = el(head, "div", "orbit-ui-th-cell");
    cell.setAttribute("role", "columnheader");
    // The label in a span of its own, which ends in an ellipsis when the column is narrower than it.
    const th = el(cell, "button", "orbit-ui-th");
    el(th, "span", "orbit-ui-th-label", column.label ?? "");
    th.type = "button"; th.dataset.column = String(column.id);
    th.addEventListener("click", () => {
      const dir = order?.id === column.id ? (order.dir === "asc" ? "desc" : "asc") : numeric(column) ? "desc" : "asc";
      order = { id: column.id, dir };
      render(); onSort?.(column.id, dir);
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

  function render() {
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
    const frag = items.length > pool.length && typeof doc?.createDocumentFragment === "function" ? doc.createDocumentFragment() : null;
    for (let i = 0; i < items.length; i++) {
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
      for (let c = 0; c < columns.length; c++) {
        const column = columns[c];
        const cell = rec.cells[c];
        if (rec.prevNum[c] !== numbers[c]) {
          cell.classList.toggle("mod-num", numbers[c]);
          rec.prevNum[c] = numbers[c];
        }
        const value = item[column.id];
        const pureFormat = !column.format || column.format.length <= 1;
        if (pureFormat && rec.prevValues[c] === value && rec.lang === curLang) continue;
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
    for (let i = items.length; i < pool.length; i++) {
      if (pool[i].line.parentNode) pool[i].line.remove();
    }
  }

  const set = next => { data = Array.isArray(next) ? next : []; render(); };
  set(rows);
  return { el: list, set };
}

// --- Widget grid and tiles ------------------------------------------------------------------------------------------
const sizeOf = size => { const match = /^(\d{1,2})x(\d{1,2})$/.exec(String(size ?? "")); return match ? [Math.max(1, Number(match[1])), Math.max(1, Number(match[2]))] : null; };
// The grid a tile is in, by the tile's element: its internals for the tile's drag, keyboard moves, sizes and removal.
const homes = new WeakMap();
const FLIP = "orbit-ui-flip";

function widgetGrid(parent, { label, editing = false, onReorder, even = true } = {}) {
  ensureKitStyles(parent, "charts");
  const root = el(parent, "div", "orbit-ui-widget-grid");
  root.setAttribute("role", "list");
  if (label) root.setAttribute("aria-label", label);
  const win = winOf(root);
  const tiles = new Map(), byElement = new Map();
  // Announces keyboard moves; out of the flow, like every .orbit-ui-sr.
  const status = el(root, "div", "orbit-ui-sr");
  status.setAttribute("role", "status");
  let columns = 0, width = -1, observer = null, editingOn = false, drag = null;

  const motion = () => {
    const style = win.getComputedStyle(root);
    return { reduce: Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches),
      duration: parseFloat(style.getPropertyValue("--orbit-ui-slow")) || 180, easing: style.getPropertyValue("--orbit-ui-ease").trim() || "ease" };
  };
  const elements = () => [...root.children].filter(node => byElement.has(node));
  const order = () => elements().map(node => byElement.get(node).id);
  function place(tile) {
    const [wide, high] = sizeOf(tile.size) || [2, 2], span = columns ? Math.min(wide, columns) : wide;
    tile.el.style.gridColumn = `span ${span}`; tile.el.style.gridRow = `span ${high}`;
  }
  function fit() {
    arm();
    const box = root.clientWidth;
    if (!box) return;
    width = box;
    const style = win.getComputedStyle(root), gap = parseFloat(style.columnGap) || 12, cell = parseFloat(style.getPropertyValue("--orbit-ui-widget-min")) || 164;
    columns = clamp(Math.floor((box + gap) / (cell + gap)), 2, 12);
    // From five up an odd count drops to the even one below it, so tiles two and four cells wide pack without holes
    // (seven cells of 164px leave a column of gaps beside every 4 + 2 row); even: false keeps the count as it is.
    if (even && columns > 4 && columns % 2) columns--;
    root.style.setProperty("--orbit-ui-widget-cols", String(columns));
    // Tiles are a tint over whatever lies under the grid; the opaque things in them (a lifted tile, a table's sticky
    // head, the rings around dots) mix the same tint into the surface: Obsidian's sidebars are the secondary one.
    if (!style.getPropertyValue("--orbit-ui-widget-page").trim() || root.style.getPropertyValue("--orbit-ui-widget-page")) {
      root.style.setProperty("--orbit-ui-widget-page", root.closest(".mod-left-split, .mod-right-split, .workspace-drawer") ? "var(--background-secondary)" : "var(--background-primary)");
    }
    for (const tile of tiles.values()) place(tile);
  }
  function arm() {
    if (observer || !win.ResizeObserver) return;
    observer = new win.ResizeObserver(() => {
      if (!root.isConnected) { stop(); return; }
      if (root.clientWidth !== width) fit();
    });
    observer.observe(root);
  }
  function stop() { endDrag(false); observer?.disconnect(); observer = null; width = -1; }

  // The others glide from where they were to where they are now (FLIP), in --orbit-ui-slow; a glide still running starts
  // from where it is. With reduced motion they move at once.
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
  // Puts `node` at `index` among the tiles by moving the tiles between, never `node` itself: a moved element would lose
  // the pointer it captured and the focus inside it.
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

  // Dragging: the tile captures the pointer and follows it (lifted: --orbit-ui-shadow-pop, 2% larger), a dashed slot
  // marks where it will land, and the tile under the pointer's middle trades places with it (the DOM order follows,
  // the others glide). Near the scrolling container's top or bottom edge the container scrolls (one animation frame
  // at a time, only while there).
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
    drag = { tile, pointer: event.pointerId, x0: event.clientX, y0: event.clientY, x: event.clientX, y: event.clientY, lifted: false, start: order(), last: null, frame: 0 };
    for (const [type, listener] of DRAG_EVENTS) tile.el.addEventListener(type, listener);
    // Escape cancels wherever the focus is, so the drag leaves the focus alone; the listener lives as long as the drag.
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
    // The slot appears in place; only its later moves glide.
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
    // Below every tile: the end of the grid.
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
    if (!push) { win.cancelAnimationFrame(drag.frame); drag.frame = 0; return; }
    if (drag.frame) return;
    drag.frame = win.requestAnimationFrame(() => {
      if (!drag) return;
      drag.frame = 0;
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
  // Ends a drag: keep the new order (a drop) or go back to the order it started from (Escape). The tile lands from where
  // it hangs into its slot.
  function endDrag(keep) {
    if (!drag) return;
    const { tile, lifted, start, pointer, frame, slot } = drag, node = tile.el;
    drag = null;
    win.cancelAnimationFrame(frame);
    for (const [type, listener] of DRAG_EVENTS) node.removeEventListener(type, listener);
    docOf(root).removeEventListener("keydown", onKey, true);
    try { if (node.hasPointerCapture?.(pointer)) node.releasePointerCapture(pointer); } catch { /* Already released. */ }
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
  const destroy = () => { stop(); root.remove(); };
  arm();
  setEditing(editing);
  return { el: root, add, remove, order, setEditing, fit, move, destroy };
}

// The size control's glyph: the tile's footprint as a little grid of cells.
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
    const more = iconButton(tools, { icon: "more-horizontal", label: t("More"), size: "small", onClick: () => popover(more, menu, { placement: "bottom-end" }) });
    more.setAttribute("aria-haspopup", "dialog"); more.dataset.action = "menu";
  }
  // The sizes: a radio group of footprints (one tab stop, arrows choose).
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
  // An empty tile says so in place of its body (which stays, so a chart in it keeps its state for later).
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
  // Alt+←/→ moves the tile in edit mode, from wherever the focus is inside it.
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
