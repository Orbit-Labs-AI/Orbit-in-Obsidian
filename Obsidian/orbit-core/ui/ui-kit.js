"use strict";
// The Orbit UI kit's helpers: plain DOM builders for the kit classes in the record service's stylesheet (`orbit-ui-*`,
// plugins/orbit-personal/styles.css), so every surface draws buttons, toolbars, popovers and rows the same way.
// A helper returns DOM, registers nothing on the window or the document while nothing is open, and leaves cleanup to the
// caller's view: a popover adds its listeners when it opens and removes them when it closes, and nothing keeps a timer
// while nothing is shown. Text reaches the helpers translated by the caller's t(); the kit's own words (More, Clear,
// Remove, relative times) come from the shared catalogs.
//
//   el(parent, tag, className?, text?)                                    → element
//   button(parent, { label, icon?, trailingIcon?, variant?, size?, onClick, tooltip?, disabled?, pressed?, kbd? }) → button
//     variant "primary", "soft", "quiet", "danger", "link", or "primary danger" for a red fill; size "small" or
//     "large". A button without a label is square (`mod-icon`) and is named by `tooltip`. `trailingIcon` follows the
//     label (a menu trigger's "chevron-down"). A labelled button that discloses something (a section, a thread, a
//     menu) sets aria-expanded; "true" draws it open: a pressed surface and its trailing chevron turned over.
//   inlineLink(parent, { label, onClick, action?, tooltip?, disabled? }) → span: a link inside a sentence that wraps
//     with it (role link; with `action` role button). A <button> cannot wrap: browsers lay it out as one block.
//   iconButton(parent, { icon, label, onClick, size?, pressed?, expand?, badge? }) → button
//     `label` is the aria-label, which Obsidian shows as the tooltip; with `expand` it is the label that slides out.
//   segmented(parent, { options: [{ id, label?, icon?, count? }], value, onChange, iconsOnly?, label? })
//     → { el, set(id), setCount(id, n) }: a radio group whose thumb glides to the chosen option.
//   toolbar(parent, { sub? }) → { el, start, end, fit() }: controls with data-fold="n" fold into More, lowest n first.
//   search(parent, { placeholder, value, onInput, delay? }) → { el, input, set(text) }
//   filterChip(parent, { icon?, field, value, onOpen, onRemove }) → chip; onOpen(anchor)
//   valueChip(parent, { icon?, value, title?, onOpen?, onRemove? }) → chip: a filter chip without a field name; it
//     opens only with onOpen (else its value is text) and has × only with onRemove.
//   popover(anchor, build, { placement?, width? }) → { close, el }; build(panel, close)
//   popSection(panel, title?) → section
//   popRow(section, { label, icon?, hint?, checked?, onClick? }) → row; row.control is the slot on its right
//   switchControl(parent, { value, onChange, label }) → switch
//   group(parent, { key, title, icon?, count?, open, onToggle, actions? }) → { el, header, body, setCount(n), setOpen(open) }
//   rows(parent, { cols }) → list; row(list, { selected?, onOpen? }) → row; cell(row, className?, text?) → cell
//   statusIcon(parent, status), priorityIcon(parent, priority) → element
//   spinner(parent), empty(parent, { icon, text, action? }) → element
//   relativeTime(ms, now?) → 刚刚, 5 分钟前, 2 小时前, 昨天 14:20, 11月9日
const { setIcon, Scope } = require("obsidian");
const { t, language } = require("../runtime/i18n");
const { frameBatched } = require("../runtime/schedule");
const { uiState } = require("./state");

const CORE_STYLE_ID = "orbit-ui-core-style";
const CORE_STYLE_VERSION = "2026-11-14-v1";
const CORE_FALLBACK_CSS = [
  ":where(.orbit-ui-popover,.orbit-ui-toolbar,.orbit-ui-group,.orbit-ui-rows,.orbit-ui-chart,.orbit-ui-widget){",
  "--orbit-ui-radius-s:6px;--orbit-ui-radius:8px;--orbit-ui-radius-m:10px;--orbit-ui-radius-l:12px;--orbit-ui-radius-xl:18px;",
  "--orbit-ui-control:28px;--orbit-ui-control-s:24px;--orbit-ui-control-l:32px;--orbit-ui-row:34px;--orbit-ui-row-compact:28px;",
  "--orbit-ui-fast:120ms;--orbit-ui-slow:180ms;--orbit-ui-ease:cubic-bezier(.2,.7,.3,1);",
  "--orbit-ui-border:var(--background-modifier-border);--orbit-ui-hairline:1px solid var(--background-modifier-border);",
  "--orbit-ui-raised:var(--background-secondary);--orbit-ui-hover:var(--background-modifier-hover);--orbit-ui-press:var(--background-modifier-active-hover);",
  "--orbit-ui-pop-bg:var(--background-primary);--orbit-ui-focus-color:var(--interactive-accent);--orbit-ui-chart-surface:var(--background-primary);",
  "}",
  ":where(.orbit-ui-popover,.orbit-ui-toolbar,.orbit-ui-group,.orbit-ui-chart,.orbit-ui-widget,[class^='orbit-ui-']) [hidden],.orbit-ui-popover[hidden],.orbit-ui-toolbar[hidden],.orbit-ui-group[hidden]{display:none !important;}",
  ".orbit-ui-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0;}",
  ".orbit-ui-popover{position:fixed;z-index:var(--layer-menu,65);display:flex;flex-direction:column;box-sizing:border-box;min-width:220px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);padding:4px;overflow-y:auto;overscroll-behavior:contain;border:1px solid var(--orbit-ui-border);border-radius:var(--orbit-ui-radius-m);background:var(--orbit-ui-pop-bg);box-shadow:var(--shadow-s,0 8px 24px rgba(0,0,0,.18));color:var(--text-normal);font:400 13px/1.4 var(--font-interface);text-align:start;}",
  ".orbit-ui-pop-section{display:flex;flex-direction:column;min-width:0;padding:2px 0;}",
  ".orbit-ui-pop-title{padding:6px 8px 4px;color:var(--text-muted);font:500 12px/1.3 var(--font-interface);}",
  ".orbit-ui-pop-row{display:flex;align-items:center;gap:8px;min-width:0;min-height:32px;padding:0 8px;border-radius:var(--orbit-ui-radius-s);color:var(--text-normal);}",
  ".orbit-ui-toolbar{display:flex;align-items:center;gap:8px;min-width:0;}",
  ".orbit-ui-toolbar-start,.orbit-ui-toolbar-end{display:flex;align-items:center;gap:6px;min-width:0;}",
  ".orbit-ui-toolbar-start{flex:1 1 auto;}.orbit-ui-toolbar-end{flex:none;}",
  ".orbit-ui-group{display:flex;flex-direction:column;min-width:0;}",
  ".orbit-ui-group-body{display:grid;grid-template-rows:1fr;}",
  ".orbit-ui-group:not(.is-open)>.orbit-ui-group-body{grid-template-rows:0fr;visibility:hidden;}",
  ".orbit-ui-group-inner{min-height:0;overflow:clip;}",
  ".orbit-ui-rows{--orbit-ui-cols:minmax(0,1fr);display:flex;flex-direction:column;min-width:0;}",
  ".orbit-ui-row{display:grid;grid-template-columns:var(--orbit-ui-cols);align-items:center;column-gap:8px;min-width:0;}",
  ".orbit-ui-chart{position:relative;display:flex;flex:1 1 auto;flex-direction:column;gap:8px;box-sizing:border-box;width:100%;min-width:0;min-height:0;}",
  ".orbit-ui-chart-plot{position:relative;flex:1 1 0;min-width:0;min-height:0;}",
  ".orbit-ui-chart-svg{position:absolute;inset:0;display:block;overflow:visible;}",
  ".orbit-ui-chart-svg.mod-static{position:static;}",
].join("\n");

function ensureStyles(doc) {
  const targetDoc = doc || globalThis.activeDocument || globalThis.document;
  if (!targetDoc?.head || typeof targetDoc.createElement !== "function") return null;
  let style = null;
  if (typeof targetDoc.getElementById === "function") style = targetDoc.getElementById(CORE_STYLE_ID);
  if (!style && typeof targetDoc.head.querySelector === "function") style = targetDoc.head.querySelector(`#${CORE_STYLE_ID}`);
  if (style && style.getAttribute?.("data-orbit-version") === CORE_STYLE_VERSION) return style;
  if (!style) {
    style = targetDoc.createElement("style");
    style.id = CORE_STYLE_ID;
    if (typeof style.setAttribute === "function") style.setAttribute("data-orbit-version", CORE_STYLE_VERSION);
    style.textContent = CORE_FALLBACK_CSS;
    if (typeof targetDoc.head.insertBefore === "function") {
      targetDoc.head.insertBefore(style, targetDoc.head.firstChild || null);
    } else if (typeof targetDoc.head.appendChild === "function") {
      targetDoc.head.appendChild(style);
    }
    return style;
  }
  if (typeof style.setAttribute === "function") style.setAttribute("data-orbit-version", CORE_STYLE_VERSION);
  style.textContent = CORE_FALLBACK_CSS;
  return style;
}

function el(parent, tag, className, text) {
  ensureStyles(parent?.ownerDocument);
  const node = parent.ownerDocument.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  parent.appendChild(node);
  return node;
}
// The control's icon as its own child: setIcon fills an element, so the SVG moves out of a scratch holder.
function glyph(parent, name, className) {
  if (!name) return null;
  const holder = parent.ownerDocument.createElement("span");
  try { setIcon?.(holder, name); } catch { return null; }
  const svg = holder.querySelector("svg");
  if (!svg) return null;
  if (className) svg.classList.add(className);
  svg.setAttribute("aria-hidden", "true");
  parent.appendChild(svg);
  return svg;
}
// An icon by name, or an element the caller drew (a status icon), in a box of its own.
function iconBox(parent, icon, className) {
  const box = el(parent, "span", className);
  box.setAttribute("aria-hidden", "true");
  if (typeof icon === "string") { try { setIcon?.(box, icon); } catch { /* Icons are decoration. */ } }
  else if (icon?.nodeType === 1) box.appendChild(icon);
  return box;
}
const countText = value => (value === undefined || value === null || value === false ? "" : String(value));
const nameOf = node => (node.getAttribute("aria-label") || node.querySelector(".orbit-ui-btn-label, .orbit-ui-segmented-label")?.textContent || node.textContent || "").trim();

const VARIANTS = new Set(["primary", "soft", "quiet", "danger", "link"]);
function button(parent, { label = "", icon, trailingIcon, variant, size, onClick, tooltip, disabled = false, pressed, kbd } = {}) {
  const node = el(parent, "button", "orbit-ui-btn");
  node.type = "button";
  for (const name of String(variant || "").split(/\s+/)) if (VARIANTS.has(name)) node.classList.add(`mod-${name}`);
  if (size === "small" || size === "large") node.classList.add(`mod-${size}`);
  glyph(node, icon);
  if (label) el(node, "span", "orbit-ui-btn-label", label); else if (!trailingIcon) node.classList.add("mod-icon");
  if (kbd) el(node, "kbd", "orbit-ui-kbd", kbd);
  // A trailing chevron turns over while the button is expanded (the stylesheet reads aria-expanded).
  if (trailingIcon) glyph(node, trailingIcon, "orbit-ui-btn-trail")?.classList.toggle("orbit-ui-btn-chevron", /^chevron-/.test(trailingIcon));
  // Obsidian shows an aria-label as the tooltip (its own setTooltip sets the same attribute).
  if (tooltip) node.setAttribute("aria-label", tooltip);
  if (pressed !== undefined) node.setAttribute("aria-pressed", String(Boolean(pressed)));
  node.disabled = Boolean(disabled);
  if (onClick) node.addEventListener("click", onClick);
  return node;
}

function iconButton(parent, { icon, label = "", onClick, size, pressed, expand = false, badge } = {}) {
  const node = el(parent, "button", `orbit-ui-icon-btn${size === "small" ? " mod-small" : ""}${expand ? " mod-expand" : ""}`);
  node.type = "button";
  glyph(node, icon);
  // An expanding button is named by the label it shows on hover, so no tooltip repeats it; a plain one by aria-label.
  if (expand) el(node, "span", "orbit-ui-btn-label", label);
  else if (label) node.setAttribute("aria-label", label);
  if (pressed !== undefined) node.setAttribute("aria-pressed", String(Boolean(pressed)));
  if (badge !== undefined) el(node, "span", "orbit-ui-btn-badge", countText(badge)).setAttribute("aria-hidden", "true");
  if (onClick) node.addEventListener("click", onClick);
  return node;
}

// A link inside a sentence: it takes the sentence's font and wraps with it, its underline and focus ring following each
// line. A span with role "link" (Enter follows it), or with `action` role "button" (Enter and Space), because browsers
// lay a <button> out as one inline block that moves to the next line whole.
function inlineLink(parent, { label = "", onClick, action = false, tooltip, disabled = false } = {}) {
  const node = el(parent, "span", "orbit-ui-link", label);
  node.setAttribute("role", action ? "button" : "link");
  node.tabIndex = disabled ? -1 : 0;
  if (disabled) node.setAttribute("aria-disabled", "true");
  if (tooltip) node.setAttribute("aria-label", tooltip);
  const activate = event => { if (node.getAttribute("aria-disabled") !== "true") onClick?.(event); };
  node.addEventListener("click", activate);
  node.addEventListener("keydown", event => {
    if (event.key === "Enter" || (action && event.key === " ")) { event.preventDefault(); activate(event); }
  });
  return node;
}

// A radio group with one tab stop: arrows move and choose, as native radios do. The selected option's offset and width
// go to --orbit-ui-thumb-x/-w, so the ::before thumb glides; one ResizeObserver keeps them right when counts or labels
// change the options' widths. Until it has measured, the selected option draws itself (older markup does the same).
function segmented(parent, { options = [], value, onChange, iconsOnly = false, label } = {}) {
  const root = el(parent, "div", `orbit-ui-segmented${iconsOnly ? " mod-icons" : ""}`);
  root.setAttribute("role", "radiogroup");
  if (label) root.setAttribute("aria-label", label);
  const items = new Map();
  let current;
  for (const option of options) {
    const item = el(root, "button");
    item.type = "button"; item.dataset.id = String(option.id); item.setAttribute("role", "radio");
    glyph(item, option.icon);
    if (iconsOnly) item.setAttribute("aria-label", option.label ?? String(option.id));
    else if (option.label !== undefined) el(item, "span", "orbit-ui-segmented-label", option.label);
    if (!iconsOnly && option.count !== undefined) el(item, "span", "orbit-ui-count", countText(option.count));
    item.addEventListener("click", () => choose(option.id));
    items.set(option.id, item);
  }
  const place = () => {
    const item = items.get(current);
    if (!item?.offsetWidth) { root.classList.remove("has-thumb"); return; }
    root.style.setProperty("--orbit-ui-thumb-x", `${item.offsetLeft}px`);
    root.style.setProperty("--orbit-ui-thumb-w", `${item.offsetWidth}px`);
    root.classList.add("has-thumb");
  };
  function set(id) {
    current = id;
    for (const [key, item] of items) {
      const on = key === id;
      item.classList.toggle("is-active", on); item.setAttribute("aria-checked", String(on)); item.tabIndex = on ? 0 : -1;
    }
    if (!items.has(id) && items.size) items.values().next().value.tabIndex = 0;
    if (root.isConnected) place();
  }
  function choose(id, focus = false) {
    const changed = id !== current;
    set(id);
    if (focus) items.get(id)?.focus();
    if (changed) onChange?.(id);
  }
  function setCount(id, value) {
    const item = items.get(id);
    if (!item || iconsOnly) return;
    (item.querySelector(".orbit-ui-count") || el(item, "span", "orbit-ui-count")).textContent = countText(value);
  }
  root.addEventListener("keydown", event => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step && event.key !== "Home" && event.key !== "End") return;
    const list = [...items].filter(([, item]) => !item.disabled && item.getClientRects().length);
    const index = list.findIndex(([, item]) => item === event.target);
    if (index < 0) return;
    event.preventDefault();
    const [id] = event.key === "Home" ? list[0] : event.key === "End" ? list.at(-1) : list[(index + step + list.length) % list.length];
    choose(id, true);
  });
  const win = root.ownerDocument.defaultView || globalThis;
  let observer = null;
  const schedulePlace = frameBatched(() => {
    if (!root.isConnected) { observer?.disconnect(); observer = null; return; }
    place();
  }, () => win);
  const Observer = win.ResizeObserver;
  if (Observer) { observer = new Observer(() => schedulePlace()); observer.observe(root); }
  const destroy = () => { schedulePlace.cancel(); observer?.disconnect(); observer = null; };
  set(value);
  return { el: root, set, setCount, destroy };
}

// One row: what you look at on the left (start), the actions on the right (end). When the row is too narrow, controls
// marked data-fold="n" hide (lowest n first) and a More button lists them; the row never wraps. fit() runs on resize
// (one ResizeObserver on the row) and after focus moves, because a search field widens while it has focus; call it
// after adding or relabelling controls. An expanding button's label needs room to slide out, so the widest closed label
// is kept free. A sub row (row 2) hides while it is empty and never folds.
function toolbar(parent, { sub = false } = {}) {
  const root = el(parent, "div", `orbit-ui-toolbar${sub ? " mod-sub" : ""}`);
  const start = el(root, "div", "orbit-ui-toolbar-start");
  el(root, "span", "orbit-ui-spacer");
  const end = el(root, "div", "orbit-ui-toolbar-end");
  if (sub) return { el: root, start, end, fit() {} };
  const win = root.ownerDocument.defaultView || globalThis;
  let more = null, folded = [], observer = null;
  // Measure expandable controls and foldable candidates in one read pass so folding never interleaves writes and reads.
  const measureToolbar = () => {
    const startStyle = win.getComputedStyle(start), endStyle = win.getComputedStyle(end);
    const startGap = parseFloat(startStyle.columnGap || startStyle.gap) || 0;
    const endGap = parseFloat(endStyle.columnGap || endStyle.gap) || 0;
    let grow = 0, label = 0;
    const fieldExtra = new Map();
    for (const field of root.querySelectorAll(".orbit-ui-search.mod-expand")) {
      if (field.closest(".is-folded")) continue;
      const style = win.getComputedStyle(field), open = field.matches(":focus-within, .has-value");
      const target = open ? parseFloat(style.getPropertyValue("--orbit-ui-search-width")) || 200 : parseFloat(style.getPropertyValue("--orbit-ui-control")) || 28;
      const delta = target - field.getBoundingClientRect().width;
      fieldExtra.set(field, delta);
      grow += delta;
    }
    const labelExtras = [];
    for (const text of root.querySelectorAll(".orbit-ui-icon-btn.mod-expand:not(.is-folded) > .orbit-ui-btn-label")) {
      const extra = text.scrollWidth - text.clientWidth;
      labelExtras.push({ button: text.parentElement, extra });
      label = Math.max(label, extra);
    }
    const candidates = [...start.children, ...end.children]
      .filter(node => node !== more && node.dataset.fold !== undefined && !node.hidden)
      .map(node => {
        const gap = node.parentNode === start ? startGap : endGap;
        let savedExpand = 0;
        for (const [field, delta] of fieldExtra) if (node === field || node.contains(field)) savedExpand += delta;
        return { node, order: Number(node.dataset.fold) || 0, savedWidth: node.getBoundingClientRect().width + gap + savedExpand };
      })
      .sort((a, b) => a.order - b.order);
    return { room: root.clientWidth, total: start.scrollWidth + end.scrollWidth + 8 + grow + label, candidates, labelExtras };
  };
  function fit() {
    if (!root.isConnected) { observer?.disconnect(); observer = null; return; }
    // A popover anchored in this row stays where it opened; the row fits again once focus comes back to it.
    if (!root.clientWidth || root.querySelector("[aria-expanded='true']")) return;
    for (const node of folded) node.classList.remove("is-folded");
    folded = [];
    if (more) more.hidden = true;
    const initial = measureToolbar();
    if (initial.total <= initial.room || !initial.candidates.length) return;
    more ||= moreButton();
    more.hidden = false;
    // More goes last, but before a trailing primary action, which always stays at the row's end. It moves only when it
    // is not in its place yet: a move takes it out of the document for a moment, which drops its focus and the click in
    // progress on it (a press on More moves the focus into the row, and the row fits again before the button is up).
    const last = [...end.children].filter(node => node !== more).at(-1), before = last?.matches(".orbit-ui-btn.mod-primary, .orbit-ui-btn-group") ? last : null;
    if (more.parentNode !== end || more.nextSibling !== before) end.insertBefore(more, before);
    const withMore = measureToolbar();
    const foldedSet = new Set();
    let remaining = withMore.total;
    const maxLabel = () => {
      let best = 0;
      for (const item of withMore.labelExtras) if (!foldedSet.has(item.button) && !folded.some(f => f.contains(item.button))) best = Math.max(best, item.extra);
      return best;
    };
    const baseLabel = maxLabel();
    for (const item of withMore.candidates) {
      if (remaining - (baseLabel - maxLabel()) <= withMore.room) break;
      foldedSet.add(item.node);
      folded.push(item.node);
      remaining -= item.savedWidth;
    }
    for (const node of folded) node.classList.add("is-folded");
    if (!folded.length) more.hidden = true;
  }
  const batchedFit = frameBatched(() => fit(), () => win);
  const schedule = () => batchedFit();
  function moreButton() {
    const node = iconButton(end, { icon: "more-horizontal", label: t("More"), onClick: () => openMore(node) });
    node.classList.add("orbit-ui-toolbar-more"); node.setAttribute("aria-haspopup", "dialog");
    return node;
  }
  // The folded controls as rows; a folded segmented control as a section of choices. A chosen row clicks the control,
  // and a popover that the control opens anchors to More while the control is folded.
  const openMore = anchor => popover(anchor, (panel, close) => {
    const actions = popSection(panel);
    for (const node of folded) {
      if (node.classList.contains("orbit-ui-segmented")) {
        const section = popSection(panel, node.getAttribute("aria-label") || "");
        for (const option of node.querySelectorAll(":scope > button")) {
          popRow(section, { label: nameOf(option), icon: option.querySelector("svg")?.cloneNode(true), checked: option.classList.contains("is-active"),
            onClick: () => { close(); option.click(); } });
        }
      } else popRow(actions, { label: nameOf(node), icon: node.querySelector("svg")?.cloneNode(true), onClick: () => { close(); node.click(); } });
    }
    if (!actions.childElementCount) actions.remove();
  }, { placement: "bottom-end" });
  const Observer = win.ResizeObserver;
  if (Observer) { observer = new Observer(() => schedule()); observer.observe(root); }
  root.addEventListener("focusin", schedule);
  root.addEventListener("focusout", schedule);
  return { el: root, start, end, fit, destroy: () => { batchedFit.cancel(); observer?.disconnect(); observer = null; } };
}

// An icon button that widens into a field while it has focus or text. Typing reports after `delay` ms (none by
// default) and never mid-composition, so an input method's pinyin is not searched; Escape clears, then leaves.
function search(parent, { placeholder = "", value = "", onInput, delay = 0 } = {}) {
  const root = el(parent, "div", "orbit-ui-search mod-expand");
  iconBox(root, "search", "orbit-ui-search-icon");
  const input = el(root, "input", "orbit-ui-search-input");
  input.type = "search"; input.placeholder = placeholder; input.spellcheck = false; input.autocomplete = "off";
  if (placeholder) input.setAttribute("aria-label", placeholder);
  const win = root.ownerDocument.defaultView || globalThis;
  let timer = 0, composing = false;
  const emit = () => { win.clearTimeout(timer); timer = 0; onInput?.(input.value); };
  const set = text => { input.value = String(text ?? ""); root.classList.toggle("has-value", Boolean(input.value)); };
  const changed = () => {
    root.classList.toggle("has-value", Boolean(input.value));
    if (composing) return;
    win.clearTimeout(timer);
    if (delay > 0) timer = win.setTimeout(emit, delay); else emit();
  };
  const clear = iconButton(root, { icon: "x", label: t("Clear"), size: "small", onClick: () => { set(""); emit(); input.focus(); } });
  clear.classList.add("orbit-ui-search-clear"); clear.tabIndex = -1;
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; changed(); });
  input.addEventListener("input", changed);
  input.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing || composing) return;
    event.preventDefault(); event.stopPropagation();
    if (input.value) { set(""); emit(); } else input.blur();
  });
  set(value);
  return { el: root, input, set };
}

// [icon field: value ×]; the chip opens the field's popover (onOpen receives the anchor), × removes the filter.
function filterChip(parent, { icon, field = "", value = "", onOpen, onRemove } = {}) {
  const chip = el(parent, "span", "orbit-ui-filter-chip");
  const open = el(chip, "button", "orbit-ui-filter-chip-open");
  open.type = "button";
  glyph(open, icon);
  el(open, "span", "orbit-ui-filter-chip-field", field);
  el(open, "span", "orbit-ui-filter-chip-value", value);
  if (onOpen) open.addEventListener("click", () => onOpen(open)); else open.disabled = true;
  const remove = el(chip, "button", "orbit-ui-filter-chip-remove");
  remove.type = "button"; remove.setAttribute("aria-label", t("Remove {name}", { name: field }));
  glyph(remove, "x");
  remove.addEventListener("click", event => { event.stopPropagation(); onRemove?.(); });
  return chip;
}
// [icon value ×] without a field name: a chosen value that shows what it is by itself (a label, a state).
// The value opens the popover only with onOpen, else it is text; × appears only with onRemove. `title` names the chip
// (its tooltip, and the name of its buttons).
function valueChip(parent, { icon, value = "", title, onOpen, onRemove } = {}) {
  const chip = el(parent, "span", "orbit-ui-filter-chip mod-value");
  const open = el(chip, onOpen ? "button" : "span", "orbit-ui-filter-chip-open");
  glyph(open, icon);
  el(open, "span", "orbit-ui-filter-chip-value", value);
  if (onOpen) { open.type = "button"; open.addEventListener("click", () => onOpen(open)); if (title) open.setAttribute("aria-label", title); }
  else if (title) chip.title = title;
  if (!onOpen && !onRemove) chip.classList.add("is-static");
  if (onRemove) {
    const remove = el(chip, "button", "orbit-ui-filter-chip-remove");
    remove.type = "button"; remove.setAttribute("aria-label", t("Remove {name}", { name: title || value }));
    glyph(remove, "x");
    remove.addEventListener("click", event => { event.stopPropagation(); onRemove(); });
  }
  return chip;
}

// One popover at a time, fixed to the window 8px from its anchor (above it when there is no room below), inside the
// window. It closes on Escape (a pushed keymap scope, so a dialog around it stays open), on a pointer press outside it
// and its anchor, and when its anchor leaves the document; Escape and close() return focus to the anchor. Calling
// popover() again for the open anchor closes it, so the anchor's click toggles. A folded toolbar control anchors to
// More. Listeners and the observer exist only while it is open.
const FOCUSABLE = "button, input, select, textarea, a[href], [tabindex]";
function popover(anchor, build, { placement = "bottom-start", width } = {}) {
  const doc = anchor.ownerDocument, win = doc.defaultView || globalThis, app = win.app, shared = uiState(doc);
  ensureStyles(doc);
  if (shared.popover && shared.popover.anchor === anchor) { shared.popover.close(); return shared.popover; }
  shared.popover?.close({ focus: false });
  const panel = doc.createElement("div");
  panel.className = "orbit-ui-popover"; panel.tabIndex = -1; panel.setAttribute("role", "dialog");
  if (width) panel.style.width = `${width}px`;
  let closed = false, scope = null, observer = null, composing = false;
  const target = () => (anchor.getClientRects().length ? anchor
    : anchor.closest?.(".orbit-ui-toolbar")?.querySelector(":scope > .orbit-ui-toolbar-end > .orbit-ui-toolbar-more:not([hidden])") || anchor);
  const handle = { anchor, el: panel, close };
  function place() {
    if (closed) return;
    if (!anchor.isConnected) { close({ focus: false }); return; }
    const box = target().getBoundingClientRect(), margin = 8, gap = 8, [side, align] = placement.split("-");
    const wide = panel.offsetWidth, tall = panel.offsetHeight, right = win.innerWidth - margin, bottom = win.innerHeight - margin;
    const below = box.bottom + gap, above = box.top - gap - tall, fitsBelow = below + tall <= bottom, fitsAbove = above >= margin;
    const roomier = box.top > win.innerHeight - box.bottom;
    const up = side === "top" ? fitsAbove || !fitsBelow && roomier : !fitsBelow && (fitsAbove || roomier);
    const top = Math.max(margin, Math.min(up ? above : below, bottom - tall));
    const left = Math.max(margin, Math.min(align === "end" ? box.right - wide : box.left, right - wide));
    panel.style.left = `${Math.round(left)}px`; panel.style.top = `${Math.round(top)}px`;
    panel.dataset.side = up ? "top" : "bottom";
  }
  const focusables = () => [...panel.querySelectorAll(FOCUSABLE)].filter(node => node.tabIndex >= 0 && !node.disabled && node.getClientRects().length);
  const onPointer = event => { if (!panel.contains(event.target) && !anchor.contains(event.target) && !target().contains(event.target)) close({ focus: false }); };
  const onScroll = event => { if (!panel.contains(event.target)) place(); };
  const onKey = event => {
    if (event.key === "Escape" && !scope && !event.isComposing && !composing) { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key === "Tab") {
      const items = focusables(), first = items[0], last = items.at(-1), active = doc.activeElement;
      if (!items.length) { event.preventDefault(); return; }
      if (event.shiftKey ? active === first || active === panel : active === last) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
      return;
    }
    // Up and down walk the rows of a list of choices, as in a menu.
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = [...panel.querySelectorAll("button.orbit-ui-pop-row:not(:disabled)")], index = rows.indexOf(doc.activeElement);
    if (index < 0) return;
    event.preventDefault();
    rows[(index + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length].focus();
  };
  function close({ focus = true } = {}) {
    if (closed) return;
    const back = target();
    closed = true;
    if (shared.popover === handle) shared.popover = null;
    panel.remove();
    doc.removeEventListener("pointerdown", onPointer, true);
    doc.removeEventListener("scroll", onScroll, true);
    win.removeEventListener("resize", place);
    observer?.disconnect();
    if (scope) app.keymap.popScope(scope);
    anchor.setAttribute("aria-expanded", "false");
    if (focus && back.isConnected) back.focus({ preventScroll: true });
  }
  build?.(panel, () => close());
  if (closed) return handle;
  // Inside a dialog the popover joins its modal container, like the date picker, so the dialog's scrolling body never
  // clips it and the dialog does not treat it as outside.
  (anchor.closest?.(".modal-container") || doc.body).appendChild(panel);
  shared.popover = handle;
  anchor.setAttribute("aria-expanded", "true");
  panel.addEventListener("keydown", onKey);
  panel.addEventListener("compositionstart", () => { composing = true; });
  panel.addEventListener("compositionend", () => { composing = false; });
  doc.addEventListener("pointerdown", onPointer, true);
  doc.addEventListener("scroll", onScroll, true);
  win.addEventListener("resize", place);
  // Obsidian's keymap sees keys first (a capturing window listener), so a dialog would close on Escape before the
  // popover heard it; a scope pushed on top takes Escape and passes every other key to the app's scope.
  if (typeof Scope === "function" && app?.keymap && app.scope) {
    scope = new Scope(app.scope);
    scope.register([], "Escape", event => { if (composing || event?.isComposing) return true; close(); return false; });
    app.keymap.pushScope(scope);
  }
  // The anchor can change size while it opens (an expanding label) and the content can grow; both move the panel.
  const Observer = win.ResizeObserver;
  if (Observer) { observer = new Observer(() => place()); observer.observe(panel); observer.observe(target()); }
  place();
  (focusables()[0] || panel).focus({ preventScroll: true });
  return handle;
}

function popSection(panel, title) {
  const section = el(panel, "div", "orbit-ui-pop-section");
  if (title) el(section, "div", "orbit-ui-pop-title", title);
  return section;
}
// A row of a popover: label on the left, a control on the right (row.control). With onClick the row is a button; with
// `checked` it is a choice whose check mark follows aria-pressed. A row whose control is a switch toggles it on click.
function popRow(section, { label = "", icon, hint, checked, onClick } = {}) {
  const row = el(section, onClick ? "button" : "div", "orbit-ui-pop-row");
  if (onClick) { row.type = "button"; row.addEventListener("click", onClick); }
  if (icon) iconBox(row, icon, "orbit-ui-pop-icon");
  el(row, "span", "orbit-ui-pop-label", label);
  if (hint) el(row, "span", "orbit-ui-pop-hint", hint);
  row.control = el(row, "span", "orbit-ui-pop-control");
  if (checked !== undefined) { row.setAttribute("aria-pressed", String(Boolean(checked))); glyph(row.control, "check", "orbit-ui-pop-check"); }
  if (!onClick) row.addEventListener("click", event => { if (!row.control.contains(event.target)) row.control.querySelector(".orbit-ui-switch")?.click(); });
  return row;
}

// A switch named by visually hidden text, not aria-label, so Obsidian shows no tooltip beside a visible row label.
function switchControl(parent, { value = false, onChange, label = "" } = {}) {
  const node = el(parent, "button", "orbit-ui-switch");
  node.type = "button"; node.setAttribute("role", "switch"); node.setAttribute("aria-checked", String(Boolean(value)));
  if (label) el(node, "span", "orbit-ui-sr", label);
  node.addEventListener("click", () => {
    const next = node.getAttribute("aria-checked") !== "true";
    node.setAttribute("aria-checked", String(next));
    onChange?.(next);
  });
  return node;
}

// A collapsible group: the header toggles (chevron, icon, title, count), hover actions sit on its right, and the body
// folds by its grid row (0fr ↔ 1fr). onToggle(open, key) lets the view remember the state; setOpen() folds or unfolds
// without calling it, for "fold all".
function group(parent, { key = "", title = "", icon, count, open = true, onToggle, actions = [] } = {}) {
  const root = el(parent, "section", "orbit-ui-group");
  if (key) root.dataset.key = key;
  const header = el(root, "div", "orbit-ui-group-header");
  const toggle = el(header, "button", "orbit-ui-group-toggle");
  toggle.type = "button";
  iconBox(toggle, "chevron-right", "orbit-ui-group-chevron");
  if (icon) iconBox(toggle, icon, "orbit-ui-group-icon");
  el(toggle, "span", "orbit-ui-group-title", title);
  const counter = el(toggle, "span", "orbit-ui-count");
  if (actions.length) {
    const bar = el(header, "span", "orbit-ui-group-actions");
    for (const action of actions) iconButton(bar, { icon: action.icon, label: action.label, size: "small", onClick: action.onClick });
  }
  const outer = el(root, "div", "orbit-ui-group-body"), body = el(outer, "div", "orbit-ui-group-inner");
  outer.id = `orbit-ui-group-${++uiState(parent.ownerDocument).groupSerial}`;
  toggle.setAttribute("aria-controls", outer.id);
  const setOpen = next => { root.classList.toggle("is-open", Boolean(next)); toggle.setAttribute("aria-expanded", String(Boolean(next))); };
  const setCount = value => { counter.textContent = countText(value); };
  toggle.addEventListener("click", () => { const next = !root.classList.contains("is-open"); setOpen(next); onToggle?.(next, key); });
  setOpen(open); setCount(count);
  return { el: root, header, body, setCount, setOpen };
}

// Rows on one grid: the list sets --orbit-ui-cols once and every row and header shares the columns.
function rows(parent, { cols } = {}) {
  const list = el(parent, "div", "orbit-ui-rows");
  list.setAttribute("role", "list");
  if (cols) list.style.setProperty("--orbit-ui-cols", cols);
  return list;
}
// A row opens on click and on Enter, except from its own controls and except when the click ends a text selection.
function row(list, { selected = false, onOpen } = {}) {
  const node = el(list, "div", `orbit-ui-row${selected ? " is-selected" : ""}`);
  node.setAttribute("role", "listitem");
  if (selected) node.setAttribute("aria-current", "true");
  if (onOpen) {
    node.tabIndex = 0; node.classList.add("is-action");
    node.addEventListener("click", event => {
      const selection = node.ownerDocument.getSelection?.();
      if (event.target.closest?.("button, a, input, select, textarea, label, [contenteditable='true']")) return;
      if (selection && !selection.isCollapsed && node.contains(selection.anchorNode)) return;
      onOpen(event);
    });
    node.addEventListener("keydown", event => { if (event.key === "Enter" && event.target === node) { event.preventDefault(); onOpen(event); } });
  }
  return node;
}
function cell(rowNode, className, text) { return el(rowNode, "span", `orbit-ui-cell${className ? ` ${className}` : ""}`, text); }

// Status and priority marks: inline 14px SVG drawn in currentColor, one tone each (the stylesheet picks it from
// data-status or data-priority); the check, cross and exclamation are cut out in --orbit-ui-icon-cut.
const SVG_NS = "http://www.w3.org/2000/svg";
const RING = ["circle", { cx: 7, cy: 7, r: 5.5, fill: "none", stroke: "currentColor", "stroke-width": 1.5 }];
const CUT = { fill: "none", class: "orbit-ui-icon-cut", "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" };
const STATUS_SHAPES = {
  backlog: [["circle", { cx: 7, cy: 7, r: 5.5, fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-dasharray": "1.6 1.28" }]],
  todo: [RING],
  "in-progress": [RING, ["path", { d: "M7 7V3.5a3.5 3.5 0 0 1 0 7z", fill: "currentColor" }]],
  "in-review": [RING, ["path", { d: "M7 7V3.5a3.5 3.5 0 1 1-3.5 3.5z", fill: "currentColor" }]],
  done: [["circle", { cx: 7, cy: 7, r: 6.25, fill: "currentColor" }], ["path", { d: "M4.4 7.2 6.2 9l3.4-3.6", ...CUT }]],
  canceled: [["circle", { cx: 7, cy: 7, r: 6.25, fill: "currentColor" }], ["path", { d: "m5.1 5.1 3.8 3.8m0-3.8-3.8 3.8", ...CUT }]],
};
const BARS = [[1.5, 8.5, 3.5], [5.75, 5.5, 6.5], [10, 2.5, 9.5]];
const PRIORITY_LEVELS = { low: 1, medium: 2, high: 3 };
function priorityShapes(priority) {
  if (priority === "urgent") return [["rect", { x: 1, y: 1, width: 12, height: 12, rx: 3, fill: "currentColor" }], ["path", { d: "M7 3.9v3.6", ...CUT, "stroke-width": 1.6 }], ["circle", { cx: 7, cy: 10.1, r: .95, class: "orbit-ui-icon-cut-fill" }]];
  if (!PRIORITY_LEVELS[priority]) return [3, 7, 11].map(cx => ["circle", { cx, cy: 7, r: 1.15, fill: "currentColor" }]);
  return BARS.map(([x, y, height], index) => ["rect", { x, y, width: 2.5, height, rx: .75, fill: "currentColor", ...(index >= PRIORITY_LEVELS[priority] ? { class: "is-off" } : {}) }]);
}
function drawIcon(parent, className, shapes) {
  const box = el(parent, "span", className), doc = parent.ownerDocument, svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 14 14"); svg.setAttribute("width", "14"); svg.setAttribute("height", "14"); svg.setAttribute("aria-hidden", "true");
  for (const [tag, attributes] of shapes) {
    const shape = doc.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, String(value));
    svg.appendChild(shape);
  }
  box.appendChild(svg);
  return box;
}
function statusIcon(parent, status) {
  const known = Object.hasOwn(STATUS_SHAPES, status) ? status : "todo";
  const box = drawIcon(parent, "orbit-ui-status", STATUS_SHAPES[known]);
  box.dataset.status = known;
  return box;
}
function priorityIcon(parent, priority) {
  const known = priority === "urgent" || Object.hasOwn(PRIORITY_LEVELS, priority) ? priority : "none";
  const box = drawIcon(parent, "orbit-ui-priority", priorityShapes(known));
  box.dataset.priority = known;
  return box;
}

function spinner(parent) {
  const node = el(parent, "span", "orbit-ui-spinner");
  node.setAttribute("aria-hidden", "true");
  return node;
}
// Icon, one sentence, one action ({ label, icon?, variant?, onClick }).
function empty(parent, { icon, text = "", action } = {}) {
  const box = el(parent, "div", "orbit-ui-empty");
  if (icon) iconBox(box, icon, "orbit-ui-empty-icon");
  el(box, "p", "orbit-ui-empty-text", text);
  if (action) button(box, action);
  return box;
}

// 刚刚, 5 分钟前, 2 小时前 (today), 昨天 14:20, 11月9日, 2025年11月9日; in English Just now, 5m ago, 2h ago,
// Yesterday 14:20, Nov 9, Nov 9, 2025. A later time today reads as its clock time. Formatters are made once per language.
const formats = new Map();
function format(lang, kind) {
  const key = `${lang}:${kind}`;
  if (!formats.has(key)) {
    formats.set(key, kind === "relative" ? new Intl.RelativeTimeFormat(lang, { numeric: "always", style: "narrow" })
      : kind === "clock" ? new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        : new Intl.DateTimeFormat(lang, { month: lang === "en" ? "short" : "long", day: "numeric", ...(kind === "year" ? { year: "numeric" } : {}) }));
  }
  return formats.get(key);
}
function relativeTime(ms, now = Date.now()) {
  const time = typeof ms === "string" ? Date.parse(ms) : Number(ms);
  if (!Number.isFinite(time) || time <= 0) return "";
  const lang = language(), ago = now - time, date = new Date(time), today = new Date(now);
  if (Math.abs(ago) < 45000) return t("Just now");
  // Chinese puts a space between the number and the unit, as the rest of the interface does: 5 分钟前.
  const relative = (value, unit) => { const text = format(lang, "relative").format(-value, unit); return lang === "en" ? text : text.replace(/(\d)(?=[^\d\s.,])/gu, "$1 "); };
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  try {
    if (ago > 0 && ago < 3600000) return relative(Math.max(1, Math.floor(ago / 60000)), "minute");
    if (sameDay(date, today)) return ago > 0 ? relative(Math.floor(ago / 3600000), "hour") : format(lang, "clock").format(date);
    if (sameDay(date, new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1))) return `${t("Yesterday")} ${format(lang, "clock").format(date)}`;
    return format(lang, date.getFullYear() === today.getFullYear() ? "day" : "year").format(date);
  } catch { return date.toLocaleString(); }
}

module.exports = {
  el, ensureStyles, button, iconButton, inlineLink, segmented, toolbar, search, filterChip, valueChip, popover, popSection, popRow, switchControl, group, rows, row, cell,
  statusIcon, priorityIcon, spinner, empty, relativeTime,
};
