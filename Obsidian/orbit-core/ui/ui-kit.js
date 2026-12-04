"use strict";
const { setIcon } = require("obsidian");
const { t, language, registerCatalogs } = require("../runtime/i18n");
const { uiState } = require("./state");
const { ensureKitStyles } = require("./kit-styles");

const TOOLBAR_SLACK_PX = 8;
const TOOLBAR_SEARCH_WIDTH_PX = 200;
const CONTROL_SIZE_PX = 28;
const SEGMENTED_STEP_PX = 20;
const STATUS_TONES = Object.freeze({ backlog: "gray", todo: "gray", "in-progress": "yellow", "in-review": "green", done: "accent", canceled: "gray", archived: "gray" });
const PRIORITY_TONES = Object.freeze({ urgent: "red", high: "orange", medium: "yellow", low: "blue" });
const SVG_NS = "http://www.w3.org/2000/svg";
const VARIANTS = new Set(["primary", "soft", "quiet", "danger", "link"]);
const iconTemplates = new WeakMap();
const formats = new Map();

const docOf = target => (!target || typeof target !== "object" ? null : target.nodeType === 9 ? target : target.ownerDocument || null);
const winOf = node => node?.ownerDocument?.defaultView || node?.defaultView || globalThis;
const clampNum = (value, min, max) => Math.min(max, Math.max(min, value));
const reducedMotion = view => { try { return Boolean(view?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches); } catch { return false; } };

function setAttrs(node, attrs) {
  if (!attrs) return node;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    node.setAttribute(k, v === true ? "true" : String(v));
  }
  return node;
}

function restoreAttr(node, name, prev) {
  if (prev === null || prev === undefined) node.removeAttribute(name);
  else node.setAttribute(name, prev);
}

function on(target, type, fn, opts) {
  target?.addEventListener?.(type, fn, opts);
  return () => target?.removeEventListener?.(type, fn, opts);
}

function listenBook() {
  const list = [];
  return {
    add(target, type, fn, opts) { const off = on(target, type, fn, opts); list.push(off); return off; },
    push(fn) { if (typeof fn === "function") list.push(fn); },
    clear() { while (list.length) list.pop()(); },
  };
}

function svgEl(doc, tag, attrs, parent) {
  const node = doc.createElementNS(SVG_NS, tag);
  setAttrs(node, attrs);
  parent?.appendChild(node);
  return node;
}

function useCatalogs(...loaders) {
  registerCatalogs?.(loaders);
  return () => registerCatalogs?.(loaders);
}

const alphaOf = color => {
  const text = String(color || "").trim().toLowerCase();
  if (!text || text === "transparent") return 0;
  const hex = /^#(?:([0-9a-f]{3})([0-9a-f])|([0-9a-f]{6})([0-9a-f]{2}))$/.exec(text);
  if (hex) return parseInt(hex[2] ? hex[2] + hex[2] : hex[4], 16) / 255;
  const m = /\/\s*([\d.]+)(%?)\s*\)$/.exec(text) || /^(?:rgba|hsla)\([^,]+,[^,]+,[^,]+,\s*([\d.]+)(%?)\)$/.exec(text);
  return m ? (m[2] ? +m[1] / 100 : +m[1]) : 1;
};

function backdropOf(node) {
  const view = node.ownerDocument?.defaultView;
  for (let at = node.parentElement; at; at = at.parentElement) {
    const color = view?.getComputedStyle?.(at)?.backgroundColor;
    if (color && alphaOf(color) >= 1) return color;
  }
  return "";
}

function el(parent, tag, className, text) {
  const doc = parent.ownerDocument;
  ensureKitStyles(doc, "base");
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  parent.appendChild(node);
  return node;
}

function rememberIcon(doc, name, svg) {
  if (typeof svg?.cloneNode !== "function") return;
  let map = iconTemplates.get(doc);
  if (!map) iconTemplates.set(doc, (map = new Map()));
  if (!map.has(name)) map.set(name, svg.cloneNode(true));
}

const cachedIcon = (doc, name) => iconTemplates.get(doc)?.get(name)?.cloneNode(true) || null;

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
const nameOf = node => {
  const input = node.querySelector?.("input");
  return (node.getAttribute("aria-label") || input?.getAttribute("aria-label") || input?.placeholder || node.querySelector(".orbit-ui-btn-label, .orbit-ui-segmented-label")?.textContent || node.textContent || "").trim();
};

function button(parent, { label = "", icon, trailingIcon, variant, size, onClick, tooltip, disabled = false, pressed, kbd } = {}) {
  const node = el(parent, "button", "orbit-ui-btn");
  node.type = "button";
  for (const name of String(variant || "").split(/\s+/)) if (VARIANTS.has(name)) node.classList.add(`mod-${name}`);
  if (size === "small" || size === "large") node.classList.add(`mod-${size}`);
  glyph(node, icon);
  if (label) el(node, "span", "orbit-ui-btn-label", label);
  else if (!trailingIcon) node.classList.add("mod-icon");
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
  setAttrs(node, { role: action ? "button" : "link", "aria-disabled": disabled || null, "aria-label": tooltip || null });
  node.tabIndex = disabled ? -1 : 0;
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
    cancelWrite = frameScheduler(win).write(() => { cancelWrite = null; write(measured); });
  });
  return () => { cancelRead(); cancelWrite?.(); };
}

function segmented(parent, { options = [], value, onChange, iconsOnly = false, label, collapse = false, quiet = false } = {}) {
  const root = el(parent, "div", `orbit-ui-segmented${iconsOnly ? " mod-icons" : ""}${collapse ? " mod-collapse" : ""}${quiet ? " mod-quiet" : ""}`);
  setAttrs(root, { role: "radiogroup", "aria-label": label || null });
  const items = new Map();
  let current, chosen = false, pending = null, observer = null, live = true, reveal = false, steps = null, focused = null;
  for (const opt of options) {
    const item = el(root, "button");
    item.type = "button";
    item.dataset.id = String(opt.id);
    item.setAttribute("role", "radio");
    glyph(item, opt.icon);
    if (iconsOnly) item.setAttribute("aria-label", opt.label ?? String(opt.id));
    else if (opt.label !== undefined) el(item, "span", "orbit-ui-segmented-label", opt.label);
    if (!iconsOnly && opt.count !== undefined) el(item, "span", "orbit-ui-count", countText(opt.count));
    item.addEventListener("click", () => choose(opt.id));
    items.set(opt.id, item);
  }
  const win = winOf(root);
  const isRtl = () => win.getComputedStyle?.(root)?.direction === "rtl";
  const schedule = () => { if (live && !pending) pending = readThenWrite(win, measure, draw); };
  const book = listenBook();
  book.add(root, "scroll", schedule, { passive: true });
  book.add(root, "focusin", event => {
    if (event.target?.parentNode !== root || !root.classList.contains("is-overflowing")) return;
    focused = event.target;
    reveal = true;
    schedule();
  });
  book.add(root, "wheel", event => {
    if (!root.classList.contains("is-overflowing") || event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    root.scrollLeft += isRtl() ? -event.deltaY : event.deltaY;
    event.preventDefault();
  }, { passive: false });

  const page = dir => {
    const rtl = isRtl(), view = root.clientWidth, content = root.scrollWidth;
    const limit = Math.max(0, content - view);
    const raw = Number(root.scrollLeft) || 0, pos = rtl ? Math.abs(raw) : raw;
    const boxes = [...items.values()].map(item => {
      const a = item.offsetLeft, b = a + item.offsetWidth;
      return rtl ? { start: content - b, end: content - a } : { start: a, end: b };
    }).filter(b => b.end > b.start);
    const mid = b => (b.start + b.end) / 2;
    const cut = dir > 0 ? boxes.find(b => mid(b) > pos + view - SEGMENTED_STEP_PX) : [...boxes].reverse().find(b => mid(b) < pos + SEGMENTED_STEP_PX);
    const most = pos + dir * Math.max(SEGMENTED_STEP_PX * 2, view - SEGMENTED_STEP_PX * 2);
    let target = clampNum(Math.round(cut ? (dir > 0 ? cut.start - SEGMENTED_STEP_PX : cut.end + SEGMENTED_STEP_PX - view) : most), 0, limit);
    if (dir * (target - pos) <= 0) target = clampNum(Math.round(most), 0, limit);
    const left = rtl ? -target : target;
    if (typeof root.scrollTo === "function") root.scrollTo({ left, behavior: reducedMotion(win) ? "auto" : "smooth" });
    else root.scrollLeft = left;
  };

  const step = (side, icon) => {
    const node = el(root, "span", `orbit-ui-segmented-step mod-${side}`);
    node.setAttribute("aria-hidden", "true");
    glyph(node, icon);
    node.addEventListener("pointerdown", e => e.preventDefault());
    node.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); page(side === "start" ? -1 : 1); });
    if (side === "start") root.insertBefore(node, root.firstChild);
    return node;
  };

  const measure = () => {
    if (!root.isConnected) return { gone: true };
    const item = items.get(current), target = focused?.parentNode === root ? focused : null;
    focused = null;
    const thumb = item?.offsetWidth ? { x: item.offsetLeft, width: item.offsetWidth } : null;
    const shown = target && target !== item && target.offsetWidth ? { x: target.offsetLeft, width: target.offsetWidth } : thumb;
    const view = root.clientWidth, content = root.scrollWidth;
    const overflow = view > 0 && content > view + 1 ? { view, content, left: Number(root.scrollLeft) || 0, rtl: isRtl() } : null;
    return { thumb, shown, overflow, backdrop: overflow && !steps ? backdropOf(root) : "" };
  };

  const draw = m => {
    pending = null;
    if (m.gone) { observer?.disconnect(); observer = null; return; }
    if (!m.thumb) root.classList.remove("has-thumb");
    else {
      root.style.setProperty("--orbit-ui-thumb-x", `${m.thumb.x}px`);
      root.style.setProperty("--orbit-ui-thumb-w", `${m.thumb.width}px`);
      root.classList.add("has-thumb");
    }
    if (m.backdrop) root.style.setProperty("--orbit-ui-step-backdrop", m.backdrop);
    const wanted = reveal;
    reveal = false;
    root.classList.toggle("is-overflowing", Boolean(m.overflow));
    if (!m.overflow) { root.classList.remove("can-scroll-start", "can-scroll-end"); return; }
    steps ||= { start: step("start", "chevron-left"), end: step("end", "chevron-right") };
    const { view, content, rtl } = m.overflow, limit = content - view;
    let pos = rtl ? Math.abs(m.overflow.left) : m.overflow.left;
    if (wanted && m.shown) {
      const start = rtl ? content - (m.shown.x + m.shown.width) : m.shown.x;
      const end = start + m.shown.width;
      if (start - SEGMENTED_STEP_PX < pos) pos = Math.max(0, start - SEGMENTED_STEP_PX);
      else if (end + SEGMENTED_STEP_PX > pos + view) pos = Math.min(limit, end + SEGMENTED_STEP_PX - view);
      const nextLeft = rtl ? -pos : pos;
      if (nextLeft !== m.overflow.left) root.scrollLeft = nextLeft;
    }
    root.classList.toggle("can-scroll-start", pos > 1);
    root.classList.toggle("can-scroll-end", pos < limit - 1);
  };

  function set(id) {
    if (chosen && id === current) return;
    chosen = true; current = id; reveal = true;
    for (const [key, item] of items) {
      const active = key === id;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-checked", String(active));
      item.tabIndex = active ? 0 : -1;
    }
    if (!items.has(id) && items.size) items.values().next().value.tabIndex = 0;
    schedule();
  }

  function choose(id, focus = false) {
    const changed = id !== current;
    set(id);
    if (focus) items.get(id)?.focus();
    if (changed) onChange?.(id);
  }

  function setCount(id, val) {
    const item = items.get(id);
    if (!item || iconsOnly) return;
    const node = item.querySelector(".orbit-ui-count") || el(item, "span", "orbit-ui-count"), text = countText(val);
    if (node.textContent === text) return;
    node.textContent = text;
    const order = [...items.keys()];
    if (chosen && order.indexOf(id) <= order.indexOf(current)) reveal = true;
    schedule();
  }

  root.addEventListener("keydown", event => {
    const delta = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!delta && event.key !== "Home" && event.key !== "End") return;
    const list = [...items].filter(([, item]) => !item.disabled && item.getClientRects().length);
    const index = list.findIndex(([, item]) => item === event.target);
    if (index < 0) return;
    event.preventDefault();
    const [id] = event.key === "Home" ? list[0] : event.key === "End" ? list.at(-1) : list[(index + delta + list.length) % list.length];
    choose(id, true);
  });

  if (win.ResizeObserver) { observer = new win.ResizeObserver(() => { reveal = true; schedule(); }); observer.observe(root); }
  set(value);
  return {
    el: root, set, setCount,
    destroy() { live = false; pending?.(); pending = null; observer?.disconnect(); observer = null; book.clear(); },
  };
}

function hasOpenOverlay(root) {
  return [...root.querySelectorAll("[aria-expanded='true']")].some(node => {
    const id = node.getAttribute("aria-controls");
    return Boolean(id && node.ownerDocument.getElementById?.(id)?.classList?.contains("orbit-ui-overlay"));
  });
}

function toolbar(parent, { sub = false } = {}) {
  const root = el(parent, "div", `orbit-ui-toolbar${sub ? " mod-sub" : ""}`);
  const start = el(root, "div", "orbit-ui-toolbar-start");
  el(root, "span", "orbit-ui-spacer");
  const end = el(root, "div", "orbit-ui-toolbar-end");
  let titleEl = null;
  const title = (text = "", { className = "" } = {}) => {
    if (!titleEl) titleEl = start.insertBefore(el(start, "span", "orbit-ui-toolbar-title"), start.firstChild);
    for (const name of String(className).split(/\s+/)) if (name) titleEl.classList.add(name);
    titleEl.textContent = text;
    return titleEl;
  };
  if (sub) return { el: root, start, end, title, fit() {}, destroy() {} };

  const win = winOf(root), widths = new WeakMap(), labelExtras = new WeakMap(), book = listenBook();
  let more = null, observer = null, pending = null, waiting = false, live = true, verified = false;
  const gapOf = node => { const s = win.getComputedStyle(node); return parseFloat(s.columnGap || s.gap) || 0; };
  const isFolded = node => node.classList.contains("is-folded");
  const controls = () => [...start.children, ...end.children].filter(node => node !== more && !node.hidden);

  function measure() {
    if (!root.isConnected) return { gone: true };
    if (!root.clientWidth) return null;
    if (hasOpenOverlay(root)) return { wait: true };
    const startGap = gapOf(start), endGap = gapOf(end);
    const controlSize = parseFloat(win.getComputedStyle(root).getPropertyValue?.("--orbit-ui-control")) || CONTROL_SIZE_PX;
    const gapFor = node => (node.parentNode === start ? startGap : endGap);
    let grow = 0, estimated = false, hiddenWidth = 0, scrolled = 0, squeeze = 0;
    const searchDelta = new Map();
    for (const field of root.querySelectorAll(".orbit-ui-search.mod-expand")) {
      if (field.closest(".is-folded")) continue;
      const s = win.getComputedStyle(field);
      const target = field.matches(":focus-within, .has-value")
        ? parseFloat(s.getPropertyValue("--orbit-ui-search-width")) || TOOLBAR_SEARCH_WIDTH_PX
        : parseFloat(s.getPropertyValue("--orbit-ui-control")) || controlSize;
      const delta = target - field.getBoundingClientRect().width;
      searchDelta.set(field, delta);
      grow += delta;
    }
    for (const label of root.querySelectorAll(".orbit-ui-icon-btn.mod-expand > .orbit-ui-btn-label")) {
      if (!label.parentNode.closest(".is-folded")) labelExtras.set(label.parentNode, label.scrollWidth - label.clientWidth);
    }
    const list = controls();
    const entries = list.map(node => {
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
    const moreShown = Boolean(more && !more.hidden);
    const moreWidth = moreShown ? more.getBoundingClientRect().width : (more && widths.get(more)) ?? controlSize;
    if (moreShown) widths.set(more, moreWidth);
    const expanding = list.flatMap(node => (node.matches?.(".orbit-ui-icon-btn.mod-expand") ? [node] : [...(node.querySelectorAll?.(".orbit-ui-icon-btn.mod-expand") || [])]));
    for (const strip of start.querySelectorAll(".orbit-ui-segmented")) {
      if (strip.closest(".is-folded")) continue;
      const natural = strip.scrollWidth, active = [...strip.children].find(node => node.getAttribute("aria-checked") === "true");
      if (strip.classList.contains("is-overflowing")) scrolled += Math.max(0, natural - strip.clientWidth);
      squeeze += Math.max(0, natural - Math.min(natural, (active?.offsetWidth || 0) + SEGMENTED_STEP_PX * 2 + 4));
    }
    const unfolded = start.scrollWidth + end.scrollWidth - (moreShown ? moreWidth + endGap : 0) + hiddenWidth + TOOLBAR_SLACK_PX + grow + scrolled;
    return { room: root.clientWidth, unfolded, moreWidth: moreWidth + endGap, entries, expanding, estimated, squeeze };
  }

  function apply(m) {
    pending = null;
    if (!live || !m) return;
    if (m.gone) { observer?.disconnect(); observer = null; return; }
    if (m.wait) { waiting = true; return; }
    waiting = false;
    const unknown = m.entries.filter(e => !e.known), known = m.entries.filter(e => e.known);
    const labelNeed = foldedSet => Math.max(0, ...m.expanding.filter(b => ![...foldedSet].some(n => n.contains(b))).map(b => labelExtras.get(b) ?? 0));
    const fold = new Set(unknown.map(e => e.node));
    const candidates = known.filter(e => e.foldable && !e.last).sort((a, b) => a.order - b.order);
    const lastResort = known.filter(e => e.foldable && e.last).sort((a, b) => a.order - b.order);
    if ((unknown.length || m.unfolded + labelNeed(fold) > m.room) && (candidates.length || lastResort.length || unknown.length)) {
      let rem = m.unfolded + m.moreWidth;
      for (const e of candidates) { if (rem + labelNeed(fold) <= m.room) break; fold.add(e.node); rem -= e.savedWidth; }
      let tight = rem - m.squeeze;
      for (const e of lastResort) { if (tight + labelNeed(fold) <= m.room) break; fold.add(e.node); tight -= e.savedWidth; }
    }
    let unfoldedCached = false;
    for (const e of m.entries) {
      const next = fold.has(e.node);
      if (e.folded && !next) unfoldedCached = true;
      e.node.classList.toggle("is-folded", next);
    }
    if (fold.size) {
      if (!more) {
        more = iconButton(end, { icon: "more-horizontal", label: t("More"), onClick: () => openMore(more) });
        more.classList.add("orbit-ui-toolbar-more");
        more.setAttribute("aria-haspopup", "menu");
      }
      more.hidden = false;
      const kids = [...end.children].filter(node => node !== more);
      const lastFolded = kids.filter(node => fold.has(node)).at(-1), last = kids.at(-1);
      const after = lastFolded ? kids[kids.indexOf(lastFolded) + 1] || null : null;
      const before = after?.matches?.(".orbit-ui-search") ? after : last?.matches(".orbit-ui-btn.mod-primary, .orbit-ui-btn-group") ? last : null;
      if (more.parentNode !== end || more.nextSibling !== before) end.insertBefore(more, before);
    } else if (more) more.hidden = true;
    const needVerify = unfoldedCached || m.estimated || (fold.size > 0 && !widths.has(more));
    if (needVerify && !verified) { verified = true; schedule(true); }
    else verified = false;
  }

  function schedule(followUp = false) {
    if (!followUp) verified = false;
    if (!live || pending) return;
    pending = readThenWrite(win, measure, apply);
  }

  const openMore = anchor => popover(anchor, (panel, close) => {
    const actions = popSection(panel);
    for (const node of controls().filter(isFolded)) {
      if (node.classList.contains("orbit-ui-segmented") || node.getAttribute("role") === "group") {
        const isSeg = node.classList.contains("orbit-ui-segmented");
        const groupLabel = node.getAttribute("aria-label") || "";
        const section = popSection(panel, groupLabel);
        setAttrs(section, { role: "group", "aria-label": groupLabel || null });
        for (const opt of node.querySelectorAll("button")) {
          if (isSeg && opt.parentNode !== node) continue;
          const pressed = opt.getAttribute("aria-pressed");
          popRow(section, {
            label: nameOf(opt),
            icon: opt.querySelector("svg")?.cloneNode(true),
            ...(isSeg ? { checked: opt.classList.contains("is-active"), choice: "radio" } : pressed === null ? {} : { checked: pressed === "true" }),
            onClick: () => { close(); opt.click(); },
          });
        }
      } else {
        const input = !node.matches?.("button") ? node.querySelector?.("input") : null;
        popRow(actions, {
          label: nameOf(node),
          icon: node.querySelector("svg")?.cloneNode(true),
          onClick: () => {
            close();
            if (input) { node.classList.remove("is-folded"); input.focus(); }
            else node.click();
          },
        });
      }
    }
    if (!actions.childElementCount) actions.remove();
  }, { placement: "bottom-end", kind: "menu", label: t("More") });

  const onFocus = event => { if (waiting || event.target?.closest?.(".orbit-ui-search.mod-expand")) schedule(); };
  if (win.ResizeObserver) { observer = new win.ResizeObserver(() => schedule()); observer.observe(root); }
  book.add(root, "focusin", onFocus);
  book.add(root, "focusout", onFocus);
  return {
    el: root, start, end, title, fit: () => schedule(),
    destroy() { live = false; pending?.(); pending = null; observer?.disconnect(); observer = null; book.clear(); },
  };
}

function search(parent, { placeholder = "", value = "", onInput, delay = 0 } = {}) {
  const root = el(parent, "div", "orbit-ui-search mod-expand");
  iconBox(root, "search", "orbit-ui-search-icon");
  const input = el(root, "input", "orbit-ui-search-input");
  input.type = "search"; input.placeholder = placeholder; input.spellcheck = false; input.autocomplete = "off";
  if (placeholder) input.setAttribute("aria-label", placeholder);
  const win = winOf(root);
  let timer = 0, composing = false, destroyed = false;
  const stop = () => { if (timer) win.clearTimeout(timer); timer = 0; };
  const emit = () => { stop(); if (!destroyed && root.isConnected) onInput?.(input.value); };
  const set = text => { input.value = String(text ?? ""); root.classList.toggle("has-value", Boolean(input.value)); };
  const changed = () => {
    root.classList.toggle("has-value", Boolean(input.value));
    if (composing || destroyed) return;
    stop();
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
  return { el: root, input, set, destroy() { destroyed = true; stop(); } };
}

function chipBase(parent, { className, icon, field = "", value = "", title, onOpen, onRemove, removeLabel } = {}) {
  const chip = el(parent, "span", className);
  const openTag = field || onOpen ? "button" : "span";
  const open = el(chip, openTag, "orbit-ui-filter-chip-open");
  glyph(open, icon);
  if (field) el(open, "span", "orbit-ui-filter-chip-field", field);
  el(open, "span", "orbit-ui-filter-chip-value", value);
  if (openTag === "button") open.type = "button";
  if (onOpen) {
    open.addEventListener("click", () => onOpen(open));
    if (title) open.setAttribute("aria-label", title);
  } else if (field) {
    open.disabled = true;
  } else if (title) {
    chip.title = title;
  }
  if (!field && !onOpen && !onRemove) chip.classList.add("is-static");
  if (field || onRemove) {
    const remove = el(chip, "button", "orbit-ui-filter-chip-remove");
    remove.type = "button";
    remove.setAttribute("aria-label", t("Remove {name}", { name: removeLabel }));
    glyph(remove, "x");
    remove.addEventListener("click", event => { event.stopPropagation(); onRemove?.(); });
  }
  return chip;
}

const filterChip = (parent, opts = {}) => chipBase(parent, { ...opts, className: "orbit-ui-filter-chip", removeLabel: opts.field || "" });
const valueChip = (parent, opts = {}) => chipBase(parent, { ...opts, field: "", className: "orbit-ui-filter-chip mod-value", removeLabel: opts.title || opts.value || "" });

function visibleAnchor(anchor) {
  if (anchor.getClientRects?.().length) return anchor;
  const bar = anchor.closest?.(".orbit-ui-toolbar");
  const end = [...(bar?.children || [])].find(node => node.classList?.contains("orbit-ui-toolbar-end"));
  const more = end?.querySelector?.(".orbit-ui-toolbar-more");
  return more && !more.hidden ? more : anchor;
}

function popover(anchor, build, { placement = "bottom-start", width, kind = "dialog", label = "", owner } = {}) {
  const { floating } = require("./floating");
  const entry = floating(anchor, (panel, close) => build?.(panel, () => close()), {
    kind, label: label || nameOf(anchor), placement, width, owner,
    className: "orbit-ui-popover", reference: () => visibleAnchor(anchor),
  });
  return { anchor, el: entry.el, close: ({ focus = true } = {}) => entry.close(focus ? "close" : "quiet") };
}

function popSection(panel, title) {
  const section = el(panel, "div", "orbit-ui-pop-section");
  if (title) el(section, "div", "orbit-ui-pop-title", title);
  return section;
}

function insideMenu(node) {
  for (let cur = node; cur?.nodeType === 1; cur = cur.parentNode) if (cur.getAttribute?.("role") === "menu") return true;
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
  if (checked !== undefined) {
    row.setAttribute(menu ? "aria-checked" : "aria-pressed", String(Boolean(checked)));
    glyph(row.control, "check", "orbit-ui-pop-check");
  }
  if (!onClick) row.addEventListener("click", e => { if (!row.control.contains(e.target)) row.control.querySelector(".orbit-ui-switch")?.click(); });
  return row;
}

function switchControl(parent, { value = false, onChange, label = "" } = {}) {
  const node = el(parent, "button", "orbit-ui-switch");
  node.type = "button";
  setAttrs(node, { role: "switch", "aria-checked": String(Boolean(value)) });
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
    for (const act of actions) iconButton(bar, { icon: act.icon, label: act.label, size: "small", onClick: act.onClick });
  }
  const outer = el(root, "div", "orbit-ui-group-body"), body = el(outer, "div", "orbit-ui-group-inner");
  outer.id = `orbit-ui-group-${++uiState(parent.ownerDocument).groupSerial}`;
  toggle.setAttribute("aria-controls", outer.id);
  const setOpen = next => { root.classList.toggle("is-open", Boolean(next)); toggle.setAttribute("aria-expanded", String(Boolean(next))); };
  const setCount = val => { counter.textContent = countText(val); };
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
  setAttrs(node, { role: "listitem", "aria-current": selected || null });
  if (onOpen) {
    node.tabIndex = 0; node.classList.add("is-action");
    node.addEventListener("click", event => {
      const sel = node.ownerDocument.getSelection?.();
      if (event.target.closest?.("button, a, input, select, textarea, label, [contenteditable='true']")) return;
      if (sel && !sel.isCollapsed && node.contains(sel.anchorNode)) return;
      onOpen(event);
    });
    node.addEventListener("keydown", event => { if (event.key === "Enter" && event.target === node) { event.preventDefault(); onOpen(event); } });
  }
  return node;
}

const cell = (rowNode, className, text) => el(rowNode, "span", `orbit-ui-cell${className ? ` ${className}` : ""}`, text);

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
  archived: [["rect", { x: 1.25, y: 1.75, width: 11.5, height: 3, rx: 0.75, ...OUTLINE }], ["path", { d: "M2.5 4.75v6a1.25 1.25 0 0 0 1.25 1.25h6.5a1.25 1.25 0 0 0 1.25-1.25v-6M5.75 7.5h2.5", ...OUTLINE }]],
};
const BARS = [[1.5, 8.5, 3.5], [5.75, 5.5, 6.5], [10, 2.5, 9.5]];
const PRIORITY_LEVELS = { low: 1, medium: 2, high: 3 };

function priorityShapes(p) {
  if (p === "urgent") return [["rect", { x: 1, y: 1, width: 12, height: 12, rx: 3, fill: "currentColor" }], ["path", { d: "M7 3.9v3.6", ...CUT, "stroke-width": 1.6 }], ["circle", { cx: 7, cy: 10.1, r: 0.95, class: "orbit-ui-icon-cut-fill" }]];
  if (!PRIORITY_LEVELS[p]) return [3, 7, 11].map(cx => ["circle", { cx, cy: 7, r: 1.15, fill: "currentColor" }]);
  return BARS.map(([x, y, height], i) => ["rect", { x, y, width: 2.5, height, rx: 0.75, fill: "currentColor", ...(i >= PRIORITY_LEVELS[p] ? { class: "is-off" } : {}) }]);
}

function drawIcon(parent, className, shapes, label) {
  const box = el(parent, "span", className);
  const svg = svgEl(parent.ownerDocument, "svg", { viewBox: "0 0 14 14", width: 14, height: 14, "aria-hidden": "true" }, box);
  for (const [tag, attrs] of shapes) svgEl(parent.ownerDocument, tag, attrs, svg);
  setAttrs(box, label ? { role: "img", "aria-label": label } : { "aria-hidden": "true" });
  return box;
}

function statusIcon(parent, status, { label = "" } = {}) {
  const known = Object.hasOwn(STATUS_SHAPES, status) ? status : "todo";
  const box = drawIcon(parent, "orbit-ui-status", STATUS_SHAPES[known], label);
  box.dataset.status = known; box.dataset.tone = STATUS_TONES[known];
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

function format(lang, kind) {
  const key = `${lang}:${kind}`;
  if (!formats.has(key)) {
    formats.set(key, kind === "relative"
      ? new Intl.RelativeTimeFormat(lang, { numeric: "always", style: "narrow" })
      : kind === "clock"
        ? new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        : new Intl.DateTimeFormat(lang, { month: lang === "en" ? "short" : "long", day: "numeric", ...(kind === "year" ? { year: "numeric" } : {}) }));
  }
  return formats.get(key);
}

function relativeTime(ms, now = Date.now()) {
  const time = typeof ms === "string" ? Date.parse(ms) : Number(ms);
  if (!Number.isFinite(time) || time <= 0) return "";
  const lang = language(), ago = now - time, date = new Date(time), today = new Date(now);
  if (Math.abs(ago) < 45000) return t("Just now");
  const rel = (val, unit) => { const s = format(lang, "relative").format(-val, unit); return lang === "en" ? s : s.replace(/(\d)(?=[^\d\s.,])/gu, "$1 "); };
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  try {
    if (ago > 0 && ago < 3600000) return rel(Math.max(1, Math.floor(ago / 60000)), "minute");
    if (sameDay(date, today)) return ago > 0 ? rel(Math.floor(ago / 3600000), "hour") : format(lang, "clock").format(date);
    if (sameDay(date, new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1))) return `${t("Yesterday")} ${format(lang, "clock").format(date)}`;
    return format(lang, date.getFullYear() === today.getFullYear() ? "day" : "year").format(date);
  } catch { return date.toLocaleString(); }
}

module.exports = {
  el, fillIcon, glyph, iconBox, button, iconButton, inlineLink, segmented, toolbar, search,
  filterChip, valueChip, popover, popSection, popRow, switchControl, group, rows, row, cell,
  statusIcon, priorityIcon, spinner, empty, relativeTime, STATUS_TONES, PRIORITY_TONES,
  docOf, winOf, clampNum, setAttrs, restoreAttr, on, listenBook, svgEl, reducedMotion, readThenWrite, useCatalogs, SVG_NS,
};
