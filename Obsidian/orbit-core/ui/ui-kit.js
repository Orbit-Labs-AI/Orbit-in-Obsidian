"use strict";
const { setIcon } = require("obsidian");
const { t, language } = require("../runtime/i18n");
const { uiState } = require("./state");
const { ensureKitStyles } = require("./kit-styles");

const TOOLBAR_SLACK_PX = 8;
const TOOLBAR_SEARCH_WIDTH_PX = 200;
const CONTROL_SIZE_PX = 28;
const SEGMENTED_STEP_PX = 20;
const alphaOf = color => {
  const text = String(color || "").trim();
  if (!text || text === "transparent") return 0;
  const match = /\/\s*([\d.]+)(%?)\s*\)$/.exec(text) || /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)(%?)\)$/.exec(text);
  if (!match) return 1;
  return match[2] ? Number(match[1]) / 100 : Number(match[1]);
};
function backdropOf(node) {
  const view = node.ownerDocument?.defaultView;
  for (let at = node.parentElement; at; at = at.parentElement) {
    const color = view?.getComputedStyle?.(at)?.backgroundColor;
    if (color && alphaOf(color) >= 1) return color;
  }
  return "";
}
const TOOLBAR_FOLLOW_UP_LIMIT = 2;
const STATUS_TONES = Object.freeze({ backlog: "gray", todo: "gray", "in-progress": "yellow", "in-review": "green", done: "accent", canceled: "gray", archived: "gray" });
const PRIORITY_TONES = Object.freeze({ urgent: "red", high: "orange", medium: "yellow", low: "blue" });
const styledDocuments = new WeakSet();
const iconTemplates = new WeakMap();

function el(parent, tag, className, text) {
  const doc = parent.ownerDocument;
  if (!styledDocuments.has(doc)) {
    ensureKitStyles(doc, "base");
    styledDocuments.add(doc);
  }
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  parent.appendChild(node);
  return node;
}
function rememberIcon(doc, name, svg) {
  if (typeof svg?.cloneNode !== "function") return;
  let byName = iconTemplates.get(doc);
  if (!byName) {
    byName = new Map();
    iconTemplates.set(doc, byName);
  }
  if (!byName.has(name)) byName.set(name, svg.cloneNode(true));
}

function cachedIcon(doc, name) {
  return iconTemplates.get(doc)?.get(name)?.cloneNode(true) || null;
}

function fillIcon(holder, name) {
  if (!name) return false;
  const doc = holder.ownerDocument;
  const cached = cachedIcon(doc, name);
  if (cached) {
    holder.replaceChildren?.();
    holder.appendChild(cached);
    return true;
  }
  try { setIcon?.(holder, name); } catch { return false; }
  const svg = holder.querySelector?.("svg") || null;
  if (svg) rememberIcon(doc, name, svg);
  return Boolean(svg);
}

function glyph(parent, name, className) {
  if (!name) return null;
  const doc = parent.ownerDocument;
  let svg = cachedIcon(doc, name);
  if (!svg) {
    const holder = doc.createElement("span");
    try { setIcon?.(holder, name); } catch { return null; }
    svg = holder.querySelector?.("svg") || null;
    if (!svg) return null;
    rememberIcon(doc, name, svg);
  }
  if (className) svg.classList.add(className);
  svg.setAttribute("aria-hidden", "true");
  parent.appendChild(svg);
  return svg;
}

function iconBox(parent, icon, className) {
  const box = el(parent, "span", className);
  box.setAttribute("aria-hidden", "true");
  if (typeof icon === "string") fillIcon(box, icon);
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
  if (trailingIcon) glyph(node, trailingIcon, "orbit-ui-btn-trail")?.classList.toggle("orbit-ui-btn-chevron", /^chevron-/.test(trailingIcon));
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
  if (expand) el(node, "span", "orbit-ui-btn-label", label);
  else if (label) node.setAttribute("aria-label", label);
  if (pressed !== undefined) node.setAttribute("aria-pressed", String(Boolean(pressed)));
  if (badge !== undefined) el(node, "span", "orbit-ui-btn-badge", countText(badge)).setAttribute("aria-hidden", "true");
  if (onClick) node.addEventListener("click", onClick);
  return node;
}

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

function readThenWrite(win, read, write) {
  const { frameScheduler } = require("../runtime/frame");
  let cancelWrite = null;
  const cancelRead = frameScheduler(win).read(() => {
    const measured = read();
    cancelWrite = frameScheduler(win).write(() => {
      cancelWrite = null;
      write(measured);
    });
  });
  return () => {
    cancelRead();
    cancelWrite?.();
  };
}

function segmented(parent, { options = [], value, onChange, iconsOnly = false, label, collapse = false, quiet = false } = {}) {
  const root = el(parent, "div", `orbit-ui-segmented${iconsOnly ? " mod-icons" : ""}${collapse ? " mod-collapse" : ""}${quiet ? " mod-quiet" : ""}`);
  root.setAttribute("role", "radiogroup");
  if (label) root.setAttribute("aria-label", label);
  const items = new Map();
  let current, chosen = false, pending = null, observer = null, live = true, reveal = false, steps = null, focused = null;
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
  const win = root.ownerDocument.defaultView || globalThis;
  const onScroll = () => schedulePlace();
  const onFocus = event => {
    if (!event.target || event.target.parentNode !== root || !root.classList.contains("is-overflowing")) return;
    focused = event.target;
    reveal = true;
    schedulePlace();
  };
  const onWheel = event => {
    if (!root.classList.contains("is-overflowing") || event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    root.scrollLeft += event.deltaY;
    event.preventDefault();
  };
  const release = () => {
    live = false;
    pending?.();
    pending = null;
    observer?.disconnect();
    observer = null;
    root.removeEventListener("scroll", onScroll);
    root.removeEventListener("wheel", onWheel);
    root.removeEventListener("focusin", onFocus);
  };
  const page = direction => {
    const view = root.clientWidth, left = Number(root.scrollLeft) || 0, limit = Math.max(0, root.scrollWidth - view);
    const boxes = [...items.values()].map(item => ({ start: item.offsetLeft, end: item.offsetLeft + item.offsetWidth })).filter(box => box.end > box.start);
    const middle = box => (box.start + box.end) / 2;
    const cut = direction > 0 ? boxes.find(box => middle(box) > left + view - SEGMENTED_STEP_PX) : [...boxes].reverse().find(box => middle(box) < left + SEGMENTED_STEP_PX);
    const most = left + direction * Math.max(SEGMENTED_STEP_PX * 2, view - SEGMENTED_STEP_PX * 2);
    let target = cut ? (direction > 0 ? cut.start - SEGMENTED_STEP_PX : cut.end + SEGMENTED_STEP_PX - view) : most;
    target = Math.min(limit, Math.max(0, Math.round(target)));
    if (direction * (target - left) <= 0) target = Math.min(limit, Math.max(0, Math.round(most)));
    const still = Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    if (typeof root.scrollTo === "function") root.scrollTo({ left: target, behavior: still ? "auto" : "smooth" });
    else root.scrollLeft = target;
  };
  const step = (side, icon) => {
    const node = el(root, "span", `orbit-ui-segmented-step mod-${side}`);
    node.setAttribute("aria-hidden", "true");
    glyph(node, icon);
    node.addEventListener("pointerdown", event => event.preventDefault());
    node.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); page(side === "start" ? -1 : 1); });
    if (side === "start") root.insertBefore(node, root.firstChild);
    return node;
  };
  const measureThumb = () => {
    if (!root.isConnected) return { gone: true };
    const item = items.get(current), target = focused?.parentNode === root ? focused : null;
    focused = null;
    const thumb = item?.offsetWidth ? { x: item.offsetLeft, width: item.offsetWidth } : null;
    const shown = target && target !== item && target.offsetWidth ? { x: target.offsetLeft, width: target.offsetWidth } : thumb;
    const view = root.clientWidth, content = root.scrollWidth, overflow = view > 0 && content > view + 1 ? { view, content, left: Number(root.scrollLeft) || 0 } : null;
    return { thumb, shown, overflow, backdrop: overflow && !steps ? backdropOf(root) : "" };
  };
  const drawOverflow = (overflow, thumb) => {
    const wanted = reveal;
    reveal = false;
    root.classList.toggle("is-overflowing", Boolean(overflow));
    if (!overflow) { root.classList.remove("can-scroll-start", "can-scroll-end"); return; }
    steps ||= { start: step("start", "chevron-left"), end: step("end", "chevron-right") };
    const limit = overflow.content - overflow.view;
    let left = overflow.left;
    if (wanted && thumb) {
      if (thumb.x - SEGMENTED_STEP_PX < left) left = Math.max(0, thumb.x - SEGMENTED_STEP_PX);
      else if (thumb.x + thumb.width + SEGMENTED_STEP_PX > left + overflow.view) left = Math.min(limit, thumb.x + thumb.width + SEGMENTED_STEP_PX - overflow.view);
      if (left !== overflow.left) root.scrollLeft = left;
    }
    root.classList.toggle("can-scroll-start", left > 1);
    root.classList.toggle("can-scroll-end", left < limit - 1);
  };
  const drawThumb = measured => {
    pending = null;
    if (measured.gone) { observer?.disconnect(); observer = null; return; }
    const geometry = measured.thumb;
    if (!geometry) root.classList.remove("has-thumb");
    else {
      root.style.setProperty("--orbit-ui-thumb-x", `${geometry.x}px`);
      root.style.setProperty("--orbit-ui-thumb-w", `${geometry.width}px`);
      root.classList.add("has-thumb");
    }
    if (measured.backdrop) root.style.setProperty("--orbit-ui-step-backdrop", measured.backdrop);
    drawOverflow(measured.overflow, measured.shown);
  };
  const schedulePlace = () => {
    if (!live || pending) return;
    pending = readThenWrite(win, measureThumb, drawThumb);
  };
  function set(id) {
    if (chosen && id === current) return;
    chosen = true;
    current = id;
    reveal = true;
    for (const [key, item] of items) {
      const on = key === id;
      item.classList.toggle("is-active", on); item.setAttribute("aria-checked", String(on)); item.tabIndex = on ? 0 : -1;
    }
    if (!items.has(id) && items.size) items.values().next().value.tabIndex = 0;
    schedulePlace();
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
    const node = item.querySelector(".orbit-ui-count") || el(item, "span", "orbit-ui-count"), text = countText(value);
    if (node.textContent === text) return;
    node.textContent = text;
    const order = [...items.keys()];
    if (chosen && order.indexOf(id) <= order.indexOf(current)) reveal = true;
    schedulePlace();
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
  root.addEventListener("scroll", onScroll, { passive: true });
  root.addEventListener("focusin", onFocus);
  root.addEventListener("wheel", onWheel, { passive: false });
  const Observer = win.ResizeObserver;
  if (Observer) { observer = new Observer(() => { reveal = true; schedulePlace(); }); observer.observe(root); }
  set(value);
  return { el: root, set, setCount, destroy: release };
}

function controlsOpenOverlay(node) {
  const id = node.getAttribute("aria-controls");
  return Boolean(id) && Boolean(node.ownerDocument.getElementById?.(id)?.classList?.contains("orbit-ui-overlay"));
}

function hasOpenOverlay(root) {
  return [...root.querySelectorAll("[aria-expanded='true']")].some(controlsOpenOverlay);
}

function toolbarTitle(start) {
  let node = null;
  return (text = "", { className = "" } = {}) => {
    if (!node) node = start.insertBefore(el(start, "span", "orbit-ui-toolbar-title"), start.firstChild);
    for (const name of String(className).split(/\s+/)) if (name) node.classList.add(name);
    node.textContent = text;
    return node;
  };
}

function toolbar(parent, { sub = false } = {}) {
  const root = el(parent, "div", `orbit-ui-toolbar${sub ? " mod-sub" : ""}`);
  const start = el(root, "div", "orbit-ui-toolbar-start");
  el(root, "span", "orbit-ui-spacer");
  const end = el(root, "div", "orbit-ui-toolbar-end");
  const title = toolbarTitle(start);
  if (sub) return { el: root, start, end, title, fit() {}, destroy() {} };
  const win = root.ownerDocument.defaultView || globalThis;
  const widths = new WeakMap();
  const labelExtras = new WeakMap();
  let more = null, observer = null, pending = null, waiting = false, live = true, followUps = 0;
  const gapOf = style => parseFloat(style.columnGap || style.gap) || 0;
  const isFolded = node => node.classList.contains("is-folded");
  const controls = () => [...start.children, ...end.children].filter(node => node !== more && !node.hidden);
  function measure() {
    if (!root.isConnected) return { gone: true };
    if (!root.clientWidth) return null;
    if (hasOpenOverlay(root)) return { wait: true };
    const startGap = gapOf(win.getComputedStyle(start)), endGap = gapOf(win.getComputedStyle(end));
    const controlSize = parseFloat(win.getComputedStyle(root).getPropertyValue?.("--orbit-ui-control")) || CONTROL_SIZE_PX;
    const gapFor = node => (node.parentNode === start ? startGap : endGap);
    let grow = 0, estimated = false;
    const searchDelta = new Map();
    for (const field of root.querySelectorAll(".orbit-ui-search.mod-expand")) {
      if (field.closest(".is-folded")) continue;
      const style = win.getComputedStyle(field), open = field.matches(":focus-within, .has-value");
      const target = open ? parseFloat(style.getPropertyValue("--orbit-ui-search-width")) || TOOLBAR_SEARCH_WIDTH_PX : parseFloat(style.getPropertyValue("--orbit-ui-control")) || controlSize;
      const delta = target - field.getBoundingClientRect().width;
      searchDelta.set(field, delta);
      grow += delta;
    }
    for (const text of root.querySelectorAll(".orbit-ui-icon-btn.mod-expand > .orbit-ui-btn-label")) {
      if (text.parentNode.closest(".is-folded")) continue;
      labelExtras.set(text.parentNode, text.scrollWidth - text.clientWidth);
    }
    let hiddenWidth = 0;
    const entries = controls().map(node => {
      const folded = isFolded(node);
      if (!folded) widths.set(node, node.getBoundingClientRect().width);
      const width = widths.get(node);
      if (folded) {
        if (width === undefined) estimated = true;
        else hiddenWidth += width + gapFor(node);
      }
      let saved = 0;
      for (const [field, delta] of searchDelta) if (node === field || node.contains(field)) saved += delta;
      return { node, folded, known: width !== undefined, foldable: node.dataset.fold !== undefined, last: node.dataset.foldLast !== undefined, order: Number(node.dataset.fold) || 0, savedWidth: (width ?? 0) + gapFor(node) + saved };
    });
    const moreShown = Boolean(more) && !more.hidden;
    const moreWidth = moreShown ? more.getBoundingClientRect().width : (more && widths.get(more)) ?? controlSize;
    if (moreShown) widths.set(more, moreWidth);
    const labelOf = node => labelExtras.get(node) ?? 0;
    const expanding = controls().flatMap(node => (node.matches?.(".orbit-ui-icon-btn.mod-expand") ? [node] : [...node.querySelectorAll?.(".orbit-ui-icon-btn.mod-expand") || []]));
    let scrolled = 0, squeeze = 0;
    for (const strip of start.querySelectorAll(".orbit-ui-segmented")) {
      if (strip.closest(".is-folded")) continue;
      const natural = strip.scrollWidth, active = [...strip.children].find(node => node.getAttribute("aria-checked") === "true");
      if (strip.classList.contains("is-overflowing")) scrolled += Math.max(0, natural - strip.clientWidth);
      squeeze += Math.max(0, natural - Math.min(natural, (active?.offsetWidth || 0) + SEGMENTED_STEP_PX * 2 + 4));
    }
    const unfolded = start.scrollWidth + end.scrollWidth - (moreShown ? moreWidth + endGap : 0) + hiddenWidth + TOOLBAR_SLACK_PX + grow + scrolled;
    return { room: root.clientWidth, unfolded, moreWidth: moreWidth + endGap, entries, expanding, labelOf, estimated, squeeze };
  }
  function plan(measured) {
    const { room, unfolded, moreWidth, entries, expanding, labelOf, squeeze = 0 } = measured;
    const unknown = entries.filter(entry => !entry.known);
    const known = entries.filter(entry => entry.known);
    const labelNeed = foldedSet => Math.max(0, ...expanding.filter(button => ![...foldedSet].some(node => node.contains(button))).map(labelOf));
    const fold = new Set(unknown.map(entry => entry.node));
    if (!unknown.length && unfolded + labelNeed(fold) <= room) return { fold, more: false };
    const candidates = known.filter(entry => entry.foldable && !entry.last).sort((a, b) => a.order - b.order);
    const lastResort = known.filter(entry => entry.foldable && entry.last).sort((a, b) => a.order - b.order);
    if (!candidates.length && !lastResort.length && !unknown.length) return { fold, more: false };
    let remaining = unfolded + moreWidth;
    for (const entry of candidates) {
      if (remaining + labelNeed(fold) <= room) break;
      fold.add(entry.node);
      remaining -= entry.savedWidth;
    }
    let tight = remaining - squeeze;
    for (const entry of lastResort) {
      if (tight + labelNeed(fold) <= room) break;
      fold.add(entry.node);
      tight -= entry.savedWidth;
    }
    return { fold, more: fold.size > 0 };
  }
  function apply(measured) {
    pending = null;
    if (!live || !measured) return;
    if (measured.gone) { observer?.disconnect(); observer = null; return; }
    if (measured.wait) { waiting = true; return; }
    waiting = false;
    const decision = plan(measured);
    let unfoldedCached = false;
    for (const entry of measured.entries) {
      const fold = decision.fold.has(entry.node);
      if (entry.folded && !fold) unfoldedCached = true;
      entry.node.classList.toggle("is-folded", fold);
    }
    if (decision.more) {
      more ||= moreButton();
      more.hidden = false;
      const kids = [...end.children].filter(node => node !== more), lastFolded = kids.filter(node => decision.fold.has(node)).at(-1), last = kids.at(-1);
      const after = lastFolded ? kids[kids.indexOf(lastFolded) + 1] || null : null;
      const before = after?.matches?.(".orbit-ui-search") ? after : last?.matches(".orbit-ui-btn.mod-primary, .orbit-ui-btn-group") ? last : null;
      if (more.parentNode !== end || more.nextSibling !== before) end.insertBefore(more, before);
    } else if (more) more.hidden = true;
    const verify = unfoldedCached || measured.estimated || (decision.more && !widths.has(more));
    if (verify && followUps < TOOLBAR_FOLLOW_UP_LIMIT) {
      followUps += 1;
      schedule(true);
    } else followUps = 0;
  }
  function schedule(followUp = false) {
    if (!live || pending) return;
    if (!followUp) followUps = 0;
    pending = readThenWrite(win, measure, apply);
  }
  function release() {
    live = false;
    pending?.();
    pending = null;
    observer?.disconnect();
    observer = null;
    root.removeEventListener("focusin", onFocusMove);
    root.removeEventListener("focusout", onFocusMove);
  }
  function moreButton() {
    const node = iconButton(end, { icon: "more-horizontal", label: t("More"), onClick: () => openMore(node) });
    node.classList.add("orbit-ui-toolbar-more"); node.setAttribute("aria-haspopup", "menu");
    return node;
  }
  const openMore = anchor => popover(anchor, (panel, close) => {
    const actions = popSection(panel);
    for (const node of controls().filter(isFolded)) {
      if (node.classList.contains("orbit-ui-segmented")) {
        const section = popSection(panel, node.getAttribute("aria-label") || "");
        section.setAttribute("role", "group");
        if (node.getAttribute("aria-label")) section.setAttribute("aria-label", node.getAttribute("aria-label"));
        for (const option of node.querySelectorAll("button")) {
          if (option.parentNode !== node) continue;
          popRow(section, { label: nameOf(option), icon: option.querySelector("svg")?.cloneNode(true), checked: option.classList.contains("is-active"), choice: "radio",
            onClick: () => { close(); option.click(); } });
        }
      } else if (node.getAttribute("role") === "group") {
        const section = popSection(panel, node.getAttribute("aria-label") || "");
        section.setAttribute("role", "group");
        if (node.getAttribute("aria-label")) section.setAttribute("aria-label", node.getAttribute("aria-label"));
        for (const option of node.querySelectorAll("button")) {
          const pressed = option.getAttribute("aria-pressed");
          popRow(section, { label: nameOf(option), icon: option.querySelector("svg")?.cloneNode(true), ...(pressed === null ? {} : { checked: pressed === "true" }), onClick: () => { close(); option.click(); } });
        }
      } else popRow(actions, { label: nameOf(node), icon: node.querySelector("svg")?.cloneNode(true), onClick: () => { close(); node.click(); } });
    }
    if (!actions.childElementCount) actions.remove();
  }, { placement: "bottom-end", kind: "menu", label: t("More") });
  const onFocusMove = event => {
    if (waiting || event.target?.closest?.(".orbit-ui-search.mod-expand")) schedule();
  };
  const Observer = win.ResizeObserver;
  if (Observer) { observer = new Observer(() => schedule()); observer.observe(root); }
  root.addEventListener("focusin", onFocusMove);
  root.addEventListener("focusout", onFocusMove);
  return { el: root, start, end, title, fit: () => schedule(), destroy: release };
}

function search(parent, { placeholder = "", value = "", onInput, delay = 0 } = {}) {
  const root = el(parent, "div", "orbit-ui-search mod-expand");
  iconBox(root, "search", "orbit-ui-search-icon");
  const input = el(root, "input", "orbit-ui-search-input");
  input.type = "search"; input.placeholder = placeholder; input.spellcheck = false; input.autocomplete = "off";
  if (placeholder) input.setAttribute("aria-label", placeholder);
  const win = root.ownerDocument.defaultView || globalThis;
  let timer = 0, composing = false, destroyed = false;
  const stopTimer = () => { if (timer) win.clearTimeout(timer); timer = 0; };
  const emit = () => {
    stopTimer();
    if (destroyed || !root.isConnected) return;
    onInput?.(input.value);
  };
  const set = text => { input.value = String(text ?? ""); root.classList.toggle("has-value", Boolean(input.value)); };
  const changed = () => {
    root.classList.toggle("has-value", Boolean(input.value));
    if (composing || destroyed) return;
    stopTimer();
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
  return { el: root, input, set, destroy: () => { destroyed = true; stopTimer(); } };
}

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

function toolbarMoreOf(anchor) {
  const bar = anchor.closest?.(".orbit-ui-toolbar");
  const endGroup = [...(bar?.children || [])].find(node => node.classList?.contains("orbit-ui-toolbar-end"));
  const more = endGroup?.querySelector?.(".orbit-ui-toolbar-more");
  return more && !more.hidden ? more : null;
}

function visibleAnchor(anchor) {
  return anchor.getClientRects?.().length ? anchor : toolbarMoreOf(anchor) || anchor;
}

function popoverHandle(entry, anchor) {
  return {
    anchor,
    el: entry.el,
    close: ({ focus = true } = {}) => entry.close(focus ? "close" : "quiet"),
  };
}

function popover(anchor, build, { placement = "bottom-start", width, kind = "dialog", label = "", owner } = {}) {
  const { floating } = require("./floating");
  const entry = floating(anchor, (panel, close) => build?.(panel, () => close()), {
    kind,
    label: label || nameOf(anchor),
    placement,
    width,
    owner,
    className: "orbit-ui-popover",
    reference: () => visibleAnchor(anchor),
  });
  return popoverHandle(entry, anchor);
}

function popSection(panel, title) {
  const section = el(panel, "div", "orbit-ui-pop-section");
  if (title) el(section, "div", "orbit-ui-pop-title", title);
  return section;
}
function insideMenu(node) {
  for (let current = node; current && current.nodeType === 1; current = current.parentNode) {
    if (current.getAttribute?.("role") === "menu") return true;
  }
  return false;
}

function popRow(section, { label = "", icon, hint, checked, onClick, choice = "check" } = {}) {
  const row = el(section, onClick ? "button" : "div", "orbit-ui-pop-row");
  const menu = Boolean(onClick) && insideMenu(section);
  if (onClick) { row.type = "button"; row.addEventListener("click", onClick); }
  if (menu) row.setAttribute("role", checked === undefined ? "menuitem" : choice === "radio" ? "menuitemradio" : "menuitemcheckbox");
  if (icon) iconBox(row, icon, "orbit-ui-pop-icon");
  el(row, "span", "orbit-ui-pop-label", label);
  if (hint) el(row, "span", "orbit-ui-pop-hint", hint);
  row.control = el(row, "span", "orbit-ui-pop-control");
  if (checked !== undefined) { row.setAttribute(menu ? "aria-checked" : "aria-pressed", String(Boolean(checked))); glyph(row.control, "check", "orbit-ui-pop-check"); }
  if (!onClick) row.addEventListener("click", event => { if (!row.control.contains(event.target)) row.control.querySelector(".orbit-ui-switch")?.click(); });
  return row;
}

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

function rows(parent, { cols, long = false } = {}) {
  const list = el(parent, "div", `orbit-ui-rows${long ? " mod-long" : ""}`);
  list.setAttribute("role", "list");
  if (cols) list.style.setProperty("--orbit-ui-cols", cols);
  return list;
}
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

const SVG_NS = "http://www.w3.org/2000/svg";
const RING = ["circle", { cx: 7, cy: 7, r: 5.5, fill: "none", stroke: "currentColor", "stroke-width": 1.5 }];
const CUT = { fill: "none", class: "orbit-ui-icon-cut", "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" };
const OUTLINE = { fill: "none", stroke: "currentColor", "stroke-width": 1.25, "stroke-linecap": "round", "stroke-linejoin": "round" };
const STATUS_SHAPES = {
  backlog: [["circle", { cx: 7, cy: 7, r: 5.5, fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-dasharray": "1.6 1.28" }]],
  todo: [RING],
  "in-progress": [RING, ["path", { d: "M7 7V3.5a3.5 3.5 0 0 1 0 7z", fill: "currentColor" }]],
  "in-review": [RING, ["path", { d: "M7 7V3.5a3.5 3.5 0 1 1-3.5 3.5z", fill: "currentColor" }]],
  done: [["circle", { cx: 7, cy: 7, r: 6.25, fill: "currentColor" }], ["path", { d: "M4.4 7.2 6.2 9l3.4-3.6", ...CUT }]],
  canceled: [["circle", { cx: 7, cy: 7, r: 6.25, fill: "currentColor" }], ["path", { d: "m5.1 5.1 3.8 3.8m0-3.8-3.8 3.8", ...CUT }]],
  archived: [["rect", { x: 1.25, y: 1.75, width: 11.5, height: 3, rx: .75, ...OUTLINE }], ["path", { d: "M2.5 4.75v6a1.25 1.25 0 0 0 1.25 1.25h6.5a1.25 1.25 0 0 0 1.25-1.25v-6M5.75 7.5h2.5", ...OUTLINE }]],
};
const BARS = [[1.5, 8.5, 3.5], [5.75, 5.5, 6.5], [10, 2.5, 9.5]];
const PRIORITY_LEVELS = { low: 1, medium: 2, high: 3 };
function priorityShapes(priority) {
  if (priority === "urgent") return [["rect", { x: 1, y: 1, width: 12, height: 12, rx: 3, fill: "currentColor" }], ["path", { d: "M7 3.9v3.6", ...CUT, "stroke-width": 1.6 }], ["circle", { cx: 7, cy: 10.1, r: .95, class: "orbit-ui-icon-cut-fill" }]];
  if (!PRIORITY_LEVELS[priority]) return [3, 7, 11].map(cx => ["circle", { cx, cy: 7, r: 1.15, fill: "currentColor" }]);
  return BARS.map(([x, y, height], index) => ["rect", { x, y, width: 2.5, height, rx: .75, fill: "currentColor", ...(index >= PRIORITY_LEVELS[priority] ? { class: "is-off" } : {}) }]);
}
function drawIcon(parent, className, shapes, label) {
  const box = el(parent, "span", className), doc = parent.ownerDocument, svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 14 14"); svg.setAttribute("width", "14"); svg.setAttribute("height", "14"); svg.setAttribute("aria-hidden", "true");
  for (const [tag, attributes] of shapes) {
    const shape = doc.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, String(value));
    svg.appendChild(shape);
  }
  box.appendChild(svg);
  if (label) { box.setAttribute("role", "img"); box.setAttribute("aria-label", label); }
  else box.setAttribute("aria-hidden", "true");
  return box;
}
function statusIcon(parent, status, { label = "" } = {}) {
  const known = Object.hasOwn(STATUS_SHAPES, status) ? status : "todo";
  const box = drawIcon(parent, "orbit-ui-status", STATUS_SHAPES[known], label);
  box.dataset.status = known;
  box.dataset.tone = STATUS_TONES[known];
  return box;
}
function priorityIcon(parent, priority, { label = "" } = {}) {
  const known = priority === "urgent" || Object.hasOwn(PRIORITY_LEVELS, priority) ? priority : "none";
  const box = drawIcon(parent, "orbit-ui-priority", priorityShapes(known), label);
  box.dataset.priority = known;
  return box;
}

function spinner(parent) {
  const node = el(parent, "span", "orbit-ui-spinner");
  node.setAttribute("aria-hidden", "true");
  return node;
}
function empty(parent, { icon, text = "", action } = {}) {
  const box = el(parent, "div", "orbit-ui-empty");
  if (icon) iconBox(box, icon, "orbit-ui-empty-icon");
  el(box, "p", "orbit-ui-empty-text", text);
  if (action) button(box, action);
  return box;
}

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
  el, fillIcon, button, iconButton, inlineLink, segmented, toolbar, search, filterChip, valueChip, popover, popSection, popRow, switchControl, group, rows, row, cell,
  statusIcon, priorityIcon, spinner, empty, relativeTime, STATUS_TONES, PRIORITY_TONES,
};
