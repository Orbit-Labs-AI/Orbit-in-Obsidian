"use strict";
const obsidian = require("obsidian");
const { t, registerCatalogs } = require("../runtime/i18n");
const kit = require("./ui-kit");
const structuresCatalog = require("../locales/shared/structures");

const STRUCTURES_LAYER = "structures";
const LISTS_LAYER = "lists";
const STRUCTURES_REGISTRY_KEY = Symbol.for("orbit.structures.v1");
const DIALOG_SIZES = Object.freeze(["narrow", "default", "wide"]);
const CARD_TONES = Object.freeze(["accent", "gray", "blue", "cyan", "green", "yellow", "orange", "red", "purple", "pink"]);
const CLAMP_FIT_TOLERANCE_PX = 4;
const MENU_OFFSET_PX = 4;
const PANE_MIN_HEIGHT_PX = 104;
const PANE_STEP_PX = 24;
const PANE_SHARE_MIN = 0.05;
const PANE_SHARE_MAX = 20;
const SPLIT_BREAKPOINT_PX = 720;
const SPLIT_LIST_WIDTH_PX = 320;
const SPLIT_LIST_MIN_WIDTH_PX = 220;
const SPLIT_DETAIL_MIN_WIDTH_PX = 320;
const SPLIT_STEP_PX = 16;
const SPLIT_STORAGE_PREFIX = "orbit-ui-split:";
const META_BOX_CLASSES = Object.freeze(["orbit-ui-chip", "orbit-ui-kind", "orbit-ui-btn"]);
const META_PLAIN_CLASSES = Object.freeze(["orbit-ui-chip", "orbit-ui-kind", "orbit-ui-meta-plain"]);
const FORM_CONTROL_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);
const OWN_CONTROLS = "button, a, input, select, textarea, label, summary, [contenteditable='true'], [role='button'], [role='link'], [role='checkbox'], [role='switch']";
const MOD_ENTER_OWNERS = ".orbit-ui-composer, [data-mod-enter]";

const documentOf = node => (node?.nodeType === 9 ? node : node?.ownerDocument || null);
const clampNumber = (value, low, high) => Math.min(high, Math.max(low, value));
const classNames = (...names) => names.filter(Boolean).join(" ");
const hasAnyClass = (node, names) => names.some(name => node?.classList?.contains(name));
const isNode = value => Boolean(value && typeof value === "object" && value.nodeType);
const primaryPress = event => event.pointerType !== "mouse" || event.button === 0;

function messageOf(error) {
  const text = String(error?.message || (typeof error === "string" ? error : "") || "");
  return text || t("Something went wrong.");
}

function registry(doc) {
  if (!doc[STRUCTURES_REGISTRY_KEY]) doc[STRUCTURES_REGISTRY_KEY] = { serial: 0 };
  return doc[STRUCTURES_REGISTRY_KEY];
}

function nextId(doc, kind) {
  const shared = registry(doc);
  shared.serial += 1;
  return `orbit-ui-${kind}-${shared.serial}`;
}

function requestLayers(parent, layers = [STRUCTURES_LAYER]) {
  const doc = documentOf(parent);
  registerCatalogs([structuresCatalog]);
  const { ensureKitStyles } = require("./kit-styles");
  for (const layer of layers) ensureKitStyles(doc, layer);
  return doc;
}

function create(doc, tag, className = "", text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function append(parent, tag, className = "", text) {
  const node = create(documentOf(parent), tag, className, text);
  parent.appendChild(node);
  return node;
}

function drawIcon(holder, name) {
  if (!name || typeof obsidian.setIcon !== "function") return false;
  try {
    obsidian.setIcon(holder, name);
    return true;
  } catch {
    return false;
  }
}

function fill(slot, content) {
  if (content === undefined || content === null || content === false) return slot;
  if (typeof content === "function") content(slot);
  else if (isNode(content)) slot.appendChild(content);
  else slot.textContent = String(content);
  return slot;
}

function refill(slot, content) {
  slot.replaceChildren();
  return fill(slot, content);
}

function listenerBook() {
  const offs = new Set();
  return {
    on(target, type, handler, options) {
      target.addEventListener(type, handler, options);
      const off = () => {
        if (offs.delete(off)) target.removeEventListener(type, handler, options);
      };
      offs.add(off);
      return off;
    },
    clear() {
      for (const off of [...offs]) off();
    },
    get size() {
      return offs.size;
    },
  };
}

function holdPointer(node, pointerId) {
  try {
    node.setPointerCapture?.(pointerId);
    return true;
  } catch {
    return false;
  }
}

function releasePointer(node, pointerId) {
  try {
    if (node.hasPointerCapture?.(pointerId) === false) return false;
    node.releasePointerCapture?.(pointerId);
    return true;
  } catch {
    return false;
  }
}

function escapeScope(doc, onEscape) {
  const app = doc?.defaultView?.app;
  if (typeof obsidian.Scope !== "function" || typeof app?.keymap?.pushScope !== "function" || !app.scope) return () => {};
  const scope = new obsidian.Scope(app.scope);
  scope.register([], "Escape", () => {
    onEscape();
    return false;
  });
  app.keymap.pushScope(scope);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    app.keymap.popScope(scope);
  };
}

function selectionInside(node) {
  const selection = documentOf(node)?.getSelection?.();
  return Boolean(selection && !selection.isCollapsed && node.contains(selection.anchorNode));
}

function pressedOwnControl(root, event) {
  const control = event.target?.closest?.(OWN_CONTROLS);
  return Boolean(control && control !== root && root.contains(control));
}

function metaEntry(item) {
  if (item === null || item === undefined || item === false || item === "") return null;
  if (isNode(item)) return { node: item };
  if (typeof item !== "object") return { text: String(item) };
  if (isNode(item.node)) return item;
  return item.text === undefined || item.text === null ? null : { ...item, text: String(item.text) };
}

function meta(parent, items = [], { className = "" } = {}) {
  const doc = requestLayers(parent);
  const line = append(parent, "div", classNames("orbit-ui-meta", className));
  let drawn = [];
  function placeNode(entry, index) {
    if (entry.node) {
      if ("hidden" in entry && entry.node.hidden !== Boolean(entry.hidden)) entry.node.hidden = Boolean(entry.hidden);
      return { entry, node: entry.node, own: false, base: "" };
    }
    const previous = drawn[index];
    const node = previous?.own ? previous.node : create(doc, "span");
    if (node.textContent !== entry.text) node.textContent = entry.text;
    if (entry.title) node.title = String(entry.title);
    else if (node.title) node.removeAttribute("title");
    if (node.hidden !== Boolean(entry.hidden)) node.hidden = Boolean(entry.hidden);
    return { entry, node, own: true, base: classNames(entry.plain && "orbit-ui-meta-plain", entry.className) };
  }
  function update(next = []) {
    const placed = next.map(metaEntry).filter(Boolean).map(placeNode);
    let cursor = line.firstChild;
    for (const { node } of placed) {
      if (cursor === node) {
        cursor = cursor.nextSibling;
        continue;
      }
      line.insertBefore(node, cursor);
    }
    while (cursor) {
      const following = cursor.nextSibling;
      cursor.remove();
      cursor = following;
    }
    let following = null;
    for (let index = placed.length - 1; index >= 0; index--) {
      const { entry, node, own, base } = placed[index];
      const separated = !node.hidden && Boolean(following) && !(following.entry.plain || following.entry.box === true || hasAnyClass(following.node, META_PLAIN_CLASSES));
      const boxed = separated && (entry.box === true || (entry.box !== false && hasAnyClass(node, META_BOX_CLASSES)));
      if (own) {
        const wanted = classNames(base, separated && "has-sep", boxed && "is-box");
        if (node.className !== wanted) node.className = wanted;
      } else {
        if (node.classList.contains("has-sep") !== separated) node.classList.toggle("has-sep", separated);
        if (node.classList.contains("is-box") !== boxed) node.classList.toggle("is-box", boxed);
      }
      if (!node.hidden) following = placed[index];
    }
    drawn = placed;
  }
  update(items);
  return { el: line, update };
}

function card(parent, {
  title = "", level = 3, lead, meta: metaItems, actions, body, compact = false, tone, unread = false, highlight = false, muted = false,
  tag = "article", className = "", onOpen,
} = {}) {
  const doc = requestLayers(parent);
  const root = append(parent, tag, classNames("orbit-ui-card", className));
  const header = append(root, "div", "orbit-ui-card-header");
  const leadEl = lead ? fill(append(header, "span", "orbit-ui-card-lead"), lead) : null;
  const heading = append(header, "div", "orbit-ui-card-heading");
  const titleEl = fill(append(heading, "div", "orbit-ui-card-title"), title);
  titleEl.id = nextId(doc, "card-title");
  titleEl.setAttribute("role", "heading");
  titleEl.setAttribute("aria-level", String(level));
  root.setAttribute("aria-labelledby", titleEl.id);
  let metaLine = metaItems ? meta(heading, metaItems) : null;
  let actionsEl = null;
  if (actions) {
    actionsEl = append(header, "div", "orbit-ui-card-actions");
    if (Array.isArray(actions)) {
      for (const action of actions) {
        const control = kit.iconButton(actionsEl, { icon: action.icon, label: action.label, size: "small", onClick: action.onClick });
        control.dataset.action = action.action || action.icon || "action";
      }
    } else fill(actionsEl, actions);
  }
  const bodyEl = body === undefined || body === null || body === false ? null : fill(append(root, "div", "orbit-ui-card-body"), body === true ? null : body);
  const book = listenerBook();
  if (typeof onOpen === "function") {
    root.classList.add("is-action");
    root.tabIndex = 0;
    book.on(root, "click", event => {
      if (pressedOwnControl(root, event) || selectionInside(root)) return;
      onOpen(event);
    });
    book.on(root, "keydown", event => {
      if (event.key !== "Enter" || event.target !== root) return;
      event.preventDefault();
      onOpen(event);
    });
  }
  function set(changes = {}) {
    if ("title" in changes) refill(titleEl, changes.title);
    if ("unread" in changes) root.classList.toggle("is-unread", Boolean(changes.unread));
    if ("highlight" in changes) root.classList.toggle("is-highlight", Boolean(changes.highlight));
    if ("muted" in changes) root.classList.toggle("is-muted", Boolean(changes.muted));
    if ("compact" in changes) root.classList.toggle("mod-compact", Boolean(changes.compact));
    if ("tone" in changes) {
      const toned = CARD_TONES.includes(changes.tone);
      root.classList.toggle("is-toned", toned);
      if (toned) root.dataset.tone = changes.tone;
      else delete root.dataset.tone;
    }
    if ("meta" in changes) {
      if (metaLine) metaLine.update(changes.meta || []);
      else if (changes.meta) metaLine = meta(heading, changes.meta);
    }
  }
  set({ unread, highlight, muted, compact, tone });
  return {
    el: root, header, lead: leadEl, heading, title: titleEl, body: bodyEl, actions: actionsEl, set,
    get meta() {
      return metaLine;
    },
    dispose: () => book.clear(),
  };
}

function dialog(host, options = {}) {
  const ownsModal = !(host && host.modalEl && host.contentEl);
  const modal = ownsModal ? new obsidian.Modal(host) : host;
  const { title = "", hero, size = "default", footer = true, status = true, className = "", primary, cancel, focus, onOpen, onClose } = options;
  let keyHandler = null;
  let built = false;
  let pressing = false;
  const handle = {
    modal, el: modal.modalEl, hero: null, title: null, body: null, footer: null, status: null, primary: null,
    open() {
      modal.open();
      return handle;
    },
    close: () => modal.close(),
    setTitle(text) {
      if (handle.title) refill(handle.title, text);
    },
    setPrimary(button) {
      handle.primary = button || null;
    },
    section(sectionTitle = "", { className: extra = "" } = {}) {
      return section(handle.body, sectionTitle, { className: extra });
    },
    load(run, { skeleton: skeletonSpec = { shape: "detail" }, render, renderEmpty, renderError, label = "", isEmpty, deadlineMs } = {}) {
      if (!handle.body) build();
      stopLoading();
      const { createLoadState } = require("./load-state");
      const { loadSurface } = require("./loading");
      let state = null;
      const surface = loadSurface(handle.body, { skeleton: skeletonSpec, render, renderEmpty, renderError, label, retry: () => state?.retry() });
      state = createLoadState({ ...(deadlineMs ? { deadlineMs } : {}), ...(isEmpty ? { isEmpty } : {}), onChange: snapshot => surface.update(snapshot) });
      loading = { state, surface };
      void state.request(run);
      surface.update(state.snapshot);
      return state;
    },
    dispose,
  };
  let loading = null;
  function stopLoading() {
    loading?.state.destroy();
    loading?.surface.destroy();
    loading = null;
  }
  async function runPrimary(button, spec) {
    if (pressing) return;
    pressing = true;
    handle.status?.clear?.();
    let result;
    try {
      const { runBusy } = require("./loading");
      const limits = Number(spec.deadlineMs) > 0 ? { deadlineMs: Number(spec.deadlineMs) } : undefined;
      result = await runBusy(button, ({ signal } = {}) => spec.run?.(handle, { signal }), limits);
    } catch (error) {
      handle.status?.set?.(messageOf(error), { tone: "error" });
      return;
    } finally {
      pressing = false;
    }
    if (result !== false) modal.close();
  }
  function primaryButton(parent, spec) {
    const button = kit.button(parent, { label: spec.label, icon: spec.icon, variant: spec.danger ? "primary danger" : "primary" });
    button.dataset.action = spec.action || "primary";
    button.addEventListener("click", () => {
      void runPrimary(button, spec);
    });
    return button;
  }
  function pressPrimary(event) {
    if (event?.isComposing) return true;
    const active = documentOf(modal.contentEl)?.activeElement;
    if (active?.closest?.(MOD_ENTER_OWNERS)) return true;
    const target = handle.primary;
    if (!target || target.disabled || target.getAttribute("aria-disabled") === "true" || !modal.contentEl.contains(target)) return true;
    target.click();
    return false;
  }
  function build() {
    if (built) return;
    built = true;
    const doc = requestLayers(modal.contentEl);
    const sizeName = DIALOG_SIZES.includes(size) ? size : "default";
    modal.modalEl.classList.add("orbit-ui-modal");
    modal.modalEl.classList.toggle("mod-narrow", sizeName === "narrow");
    modal.modalEl.classList.toggle("mod-wide", sizeName === "wide");
    for (const name of String(className).split(/\s+/).filter(Boolean)) modal.modalEl.classList.add(name);
    if (modal.titleEl) modal.titleEl.hidden = true;
    const heroEl = append(modal.contentEl, "header", "orbit-ui-modal-hero");
    const heading = append(heroEl, "h2", "orbit-ui-dialog-title", title);
    heading.id = nextId(doc, "dialog-title");
    modal.modalEl.removeAttribute("aria-label");
    modal.modalEl.setAttribute("aria-labelledby", heading.id);
    if (!modal.modalEl.getAttribute("role")) modal.modalEl.setAttribute("role", "dialog");
    modal.modalEl.setAttribute("aria-modal", "true");
    if (isNode(hero) || typeof hero === "function") fill(heroEl, hero);
    else if (hero !== undefined && hero !== null && hero !== false && String(hero)) append(heroEl, "p", "orbit-ui-dialog-lead", hero);
    const bodyEl = append(modal.contentEl, "div", "orbit-ui-dialog-body");
    let statusLine = null;
    if (status) {
      statusLine = require("./loading").statusLine(modal.contentEl);
      statusLine?.el?.classList?.add("orbit-ui-dialog-status");
    }
    Object.assign(handle, { hero: heroEl, title: heading, body: bodyEl, status: statusLine, footer: null, primary: null });
    if (footer) {
      const bar = append(modal.contentEl, "footer", "orbit-ui-modal-footer");
      const start = append(bar, "div", "orbit-ui-dialog-actions mod-start");
      append(bar, "span", "orbit-ui-spacer");
      const end = append(bar, "div", "orbit-ui-dialog-actions mod-end");
      handle.footer = { el: bar, start, end };
      if (cancel) {
        const button = kit.button(end, { label: typeof cancel === "string" ? cancel : t("Cancel"), variant: "quiet", onClick: () => modal.close() });
        button.dataset.action = "cancel";
      }
      if (primary) handle.primary = primaryButton(end, primary);
    }
    if (typeof modal.scope?.register === "function") keyHandler = modal.scope.register(["Mod"], "Enter", pressPrimary);
  }
  function dispose() {
    if (keyHandler) {
      modal.scope?.unregister?.(keyHandler);
      keyHandler = null;
    }
    stopLoading();
    handle.status?.clear?.();
  }
  if (ownsModal) {
    modal.onOpen = () => {
      build();
      onOpen?.(handle);
      const target = typeof focus === "function" ? focus(handle) : focus;
      if (target && typeof target.focus === "function") {
        void Promise.resolve().then(() => {
          if (target.isConnected) target.focus();
        });
      }
    };
    modal.onClose = () => {
      try {
        onClose?.(handle);
      } finally {
        dispose();
        built = false;
        modal.contentEl.replaceChildren();
      }
    };
  } else build();
  return handle;
}

function section(parent, title = "", { className = "" } = {}) {
  requestLayers(parent, ["base"]);
  const box = append(parent, "section", classNames("orbit-ui-modal-section", className));
  if (title) append(box, "h3", "orbit-ui-modal-section-title", title);
  return box;
}

const FOCUS_KEY_ATTRIBUTES = Object.freeze(["data-focus-key", "data-action", "data-field", "data-tab", "data-id", "id"]);

function focusKeyOf(node) {
  for (const name of FOCUS_KEY_ATTRIBUTES) {
    const value = node.getAttribute?.(name);
    if (value) return { name, value };
  }
  return null;
}

function keepFocus(container, draw) {
  const doc = documentOf(container);
  const active = doc?.activeElement;
  const inside = Boolean(active) && active !== container && container.contains(active);
  const key = inside ? focusKeyOf(active) : null;
  const caret = inside && typeof active.selectionStart === "number" ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : null;
  const result = draw();
  if (!key || (active.isConnected && container.contains(active))) return result;
  const next = [...container.querySelectorAll(`[${key.name}]`)].find(node => node.getAttribute(key.name) === key.value);
  if (!next || typeof next.focus !== "function") return result;
  next.focus({ preventScroll: true });
  if (caret && typeof next.setSelectionRange === "function") {
    try { next.setSelectionRange(...caret); } catch {}
  }
  return result;
}

function props(parent, rows = [], { className = "" } = {}) {
  const doc = requestLayers(parent);
  const list = append(parent, "dl", classNames("orbit-ui-props", className));
  const drawn = new Map();
  const keyOf = (row, index) => String(row.key ?? row.label ?? index);
  const kindOf = value => (typeof value === "function" ? "build" : isNode(value) ? "node" : "text");
  function signatureOf(row) {
    const kind = kindOf(row.value);
    return JSON.stringify([
      row.label ?? "", kind, kind === "text" ? String(row.value ?? "") : "", row.sig ?? null, row.field || "",
      row.action ? [row.action.icon || "", row.action.label || "", row.action.action || ""] : null,
    ]);
  }
  function build(row, key) {
    const term = create(doc, "dt", "", row.label ?? "");
    const detail = create(doc, "dd");
    term.dataset.key = key;
    detail.dataset.key = key;
    const value = row.value;
    if (typeof value === "function") value(detail);
    else if (isNode(value)) detail.appendChild(value);
    else if (value !== undefined && value !== null && value !== "") detail.appendChild(create(doc, "span", "orbit-ui-prop-text", value));
    if (row.field) detail.dataset.field = row.field;
    if (row.action) {
      const button = kit.iconButton(detail, { icon: row.action.icon, label: row.action.label, size: "small", onClick: row.action.onClick });
      button.classList.add("orbit-ui-prop-action");
      button.dataset.action = row.action.action || "prop";
    }
    return { term, detail, value, signature: signatureOf(row) };
  }
  function stale(entry, row) {
    if (!entry || entry.signature !== signatureOf(row)) return true;
    if (typeof row.value === "function") return row.sig === undefined || row.sig === null;
    return isNode(row.value) && entry.value !== row.value;
  }
  function set(next = []) {
    const seen = new Set();
    const pairs = next.filter(Boolean).map((row, index) => {
      const key = keyOf(row, index);
      seen.add(key);
      let entry = drawn.get(key);
      if (stale(entry, row)) {
        if (entry) {
          entry.term.remove();
          entry.detail.remove();
        }
        entry = build(row, key);
        drawn.set(key, entry);
      }
      const hidden = Boolean(row.hidden);
      if (entry.term.hidden !== hidden) entry.term.hidden = hidden;
      if (entry.detail.hidden !== hidden) entry.detail.hidden = hidden;
      return entry;
    });
    for (const [key, entry] of drawn) {
      if (seen.has(key)) continue;
      entry.term.remove();
      entry.detail.remove();
      drawn.delete(key);
    }
    let cursor = list.firstChild;
    for (const entry of pairs) {
      for (const node of [entry.term, entry.detail]) {
        if (cursor === node) {
          cursor = cursor.nextSibling;
          continue;
        }
        list.insertBefore(node, cursor);
      }
    }
  }
  set(rows);
  return {
    el: list, set,
    row(key) {
      const entry = drawn.get(String(key));
      return entry ? { term: entry.term, detail: entry.detail } : null;
    },
  };
}

function field(parent, { label = "", help = "", control = "input", field: hook = "", wide = false, required = false, className = "" } = {}) {
  const doc = requestLayers(parent);
  const wrap = append(parent, "div", classNames("orbit-ui-field", wide && "is-wide", className));
  let made = null;
  if (typeof control === "function") made = control(wrap) || null;
  else if (typeof control === "string") {
    const tag = control.toLowerCase();
    made = append(wrap, tag, tag === "select" ? "dropdown" : "");
    if (tag === "input") made.type = "text";
  }
  else if (isNode(control)) made = wrap.appendChild(control);
  if (made && made.parentNode !== wrap && !wrap.contains(made)) wrap.appendChild(made);
  const single = Boolean(made?.tagName && FORM_CONTROL_TAGS.has(String(made.tagName).toUpperCase()));
  const labelEl = create(doc, single ? "label" : "span", "orbit-ui-field-label", label);
  labelEl.id = nextId(doc, "field-label");
  wrap.insertBefore(labelEl, wrap.firstChild);
  if (single) {
    if (!made.id) made.id = nextId(doc, "field-control");
    labelEl.htmlFor = made.id;
  } else {
    wrap.setAttribute("role", "group");
    wrap.setAttribute("aria-labelledby", labelEl.id);
  }
  const helpEl = append(wrap, "span", "orbit-ui-field-help");
  helpEl.id = nextId(doc, "field-help");
  helpEl.setAttribute("aria-live", "polite");
  const target = single ? made : null;
  if (target) target.setAttribute("aria-describedby", helpEl.id);
  if (hook) (target || wrap).dataset.field = hook;
  if (required && target) {
    target.required = true;
    target.setAttribute("aria-required", "true");
  }
  let helpText = help || "";
  let errorText = "";
  function render() {
    const text = errorText || helpText;
    if (helpEl.textContent !== text) helpEl.textContent = text;
    helpEl.hidden = !text;
    helpEl.classList.toggle("is-error", Boolean(errorText));
    if (!target) return;
    if (errorText) target.setAttribute("aria-invalid", "true");
    else target.removeAttribute("aria-invalid");
  }
  render();
  return {
    el: wrap, control: made, label: labelEl, help: helpEl,
    setHelp(text) {
      helpText = text ? String(text) : "";
      render();
    },
    setError(text) {
      errorText = text ? String(text) : "";
      render();
    },
  };
}

function formGrid(parent, { columns, className = "" } = {}) {
  requestLayers(parent);
  const grid = append(parent, "div", classNames("orbit-ui-form-grid", className));
  const count = Math.floor(Number(columns));
  if (count > 0) {
    grid.classList.add("mod-columns");
    grid.style.setProperty("--orbit-ui-form-columns", String(count));
  }
  return grid;
}

function disclosure(parent, { title = "", note = "", open = false, onToggle, build, className = "" } = {}) {
  requestLayers(parent);
  const root = append(parent, "details", classNames("orbit-ui-section", className));
  const summary = append(root, "summary", "orbit-ui-section-header");
  const titleEl = fill(append(summary, "span", "orbit-ui-section-title"), title);
  const noteEl = append(summary, "span", "orbit-ui-section-note");
  const body = append(root, "div", "orbit-ui-section-body");
  const book = listenerBook();
  let built = false;
  let quietState = null;
  const buildOnce = () => {
    if (built || typeof build !== "function") return;
    built = true;
    build(body);
  };
  function setNote(text) {
    refill(noteEl, text);
    noteEl.hidden = text === undefined || text === null || text === false || text === "";
  }
  function setOpen(next) {
    const value = Boolean(next);
    if (value) buildOnce();
    root.classList.remove("is-unfolding");
    if (root.open === value) return;
    quietState = value;
    root.open = value;
  }
  book.on(summary, "click", () => {
    if (root.open) return;
    buildOnce();
    root.classList.add("is-unfolding");
  });
  book.on(root, "toggle", () => {
    if (root.open) buildOnce();
    else root.classList.remove("is-unfolding");
    if (quietState !== null) {
      const expected = quietState;
      quietState = null;
      if (expected === root.open) return;
    }
    onToggle?.(root.open);
  });
  setNote(note);
  setOpen(open);
  return {
    el: root, summary, title: titleEl, note: noteEl, body, setOpen, setNote,
    setTitle: text => refill(titleEl, text),
    get open() {
      return root.open;
    },
    get built() {
      return built;
    },
    dispose: () => book.clear(),
  };
}

const clampWatchers = new WeakMap();

function blockSizeOf(entry) {
  const box = Array.isArray(entry.borderBoxSize) ? entry.borderBoxSize[0] : entry.borderBoxSize;
  const size = Number(box?.blockSize ?? entry.contentRect?.height);
  return Number.isFinite(size) ? size : 0;
}

function clampWatcher(win) {
  if (!win) return null;
  const known = clampWatchers.get(win);
  if (known) return known;
  const Observer = win.ResizeObserver;
  if (typeof Observer !== "function") return null;
  const targets = new Map();
  const observer = new Observer(entries => {
    const touched = new Set();
    const sleepers = new Set();
    for (const entry of entries) {
      const hit = targets.get(entry.target);
      if (!hit) continue;
      if (!entry.target.isConnected) {
        sleepers.add(hit.state);
        continue;
      }
      hit.state.sizes[hit.role] = blockSizeOf(entry);
      touched.add(hit.state);
    }
    for (const state of sleepers) {
      touched.delete(state);
      state.sleep();
    }
    for (const state of touched) state.apply();
  });
  const watcher = {
    watch(target, state, role) {
      targets.set(target, { state, role });
      observer.observe(target);
    },
    rewatch(target) {
      if (!targets.has(target)) return;
      observer.unobserve(target);
      observer.observe(target);
    },
    unwatch(target) {
      if (!targets.delete(target)) return;
      observer.unobserve(target);
      if (targets.size) return;
      observer.disconnect();
      if (clampWatchers.get(win) === watcher) clampWatchers.delete(win);
    },
  };
  clampWatchers.set(win, watcher);
  return watcher;
}

function clamp(content, { lines, expanded = false, onToggle, className = "" } = {}) {
  const doc = requestLayers(content);
  const win = doc.defaultView || null;
  const wrap = create(doc, "div", classNames("orbit-ui-clamped", className));
  const box = append(wrap, "div", "orbit-ui-clamp");
  box.id = nextId(doc, "clamp");
  const ruler = append(box, "span", "orbit-ui-clamp-ruler");
  ruler.setAttribute("aria-hidden", "true");
  if (content.parentNode) content.parentNode.insertBefore(wrap, content);
  box.appendChild(content);
  const lineCount = Number(lines);
  if (lineCount > 0) {
    box.classList.add("mod-lines");
    box.style.setProperty("--orbit-ui-clamp-lines", String(lineCount));
  }
  const more = append(wrap, "button", "orbit-ui-more");
  more.type = "button";
  more.hidden = true;
  more.dataset.action = "clamp";
  more.setAttribute("aria-controls", box.id);
  const book = listenerBook();
  const measurable = typeof win?.ResizeObserver === "function";
  const state = { sizes: { content: null, ruler: null }, expanded: Boolean(expanded), overflows: false, watching: false, apply, sleep };
  function render() {
    box.classList.toggle("is-expanded", state.expanded || !measurable);
    box.classList.toggle("is-fit", !state.overflows);
    more.hidden = !state.overflows;
    const label = t(state.expanded ? "Show less" : "Show more");
    if (more.textContent !== label) more.textContent = label;
    more.setAttribute("aria-expanded", String(state.expanded));
  }
  function apply() {
    const { content: contentHeight, ruler: capHeight } = state.sizes;
    if (contentHeight === null || capHeight === null) return;
    const overflows = contentHeight > capHeight + CLAMP_FIT_TOLERANCE_PX;
    if (overflows === state.overflows) return;
    state.overflows = overflows;
    render();
  }
  function watch() {
    if (state.watching) return;
    const watcher = clampWatcher(win);
    if (!watcher) return;
    state.watching = true;
    watcher.watch(content, state, "content");
    watcher.watch(ruler, state, "ruler");
  }
  function sleep() {
    if (!state.watching) return;
    state.watching = false;
    const watcher = clampWatchers.get(win);
    watcher?.unwatch(content);
    watcher?.unwatch(ruler);
  }
  function set(next) {
    const value = Boolean(next);
    if (value === state.expanded) return;
    state.expanded = value;
    render();
  }
  book.on(more, "click", event => {
    event.stopPropagation?.();
    state.expanded = !state.expanded;
    render();
    onToggle?.(state.expanded);
  });
  render();
  watch();
  return {
    el: wrap, box, content, more, set,
    measure() {
      const watcher = state.watching ? clampWatchers.get(win) : null;
      if (!watcher) {
        state.watching = false;
        watch();
        return;
      }
      watcher.rewatch(content);
      watcher.rewatch(ruler);
    },
    get expanded() {
      return state.expanded;
    },
    get overflows() {
      return state.overflows;
    },
    dispose() {
      sleep();
      book.clear();
    },
  };
}

function ownComponent() {
  const Component = obsidian.Component;
  if (typeof Component !== "function") return { addChild() {}, removeChild() {}, unload() {} };
  const component = new Component();
  component.load?.();
  return component;
}

function markdown(parent, source = "", { app, owner, sourcePath = "", clamp: clampOptions = false, className = "" } = {}) {
  const doc = requestLayers(parent);
  const content = append(parent, "div", classNames("orbit-ui-markdown", "markdown-rendered", className));
  const ownedOwner = owner ? null : ownComponent();
  const { liveMarkdown } = require("../markdown/safe-markdown");
  const renderer = liveMarkdown(app || doc.defaultView?.app || null, owner || ownedOwner, content, sourcePath, { className: content.className });
  const clampHandle = clampOptions ? clamp(content, clampOptions === true ? {} : clampOptions) : null;
  let shown = null;
  let disposed = false;
  let current = Promise.resolve(content);
  function update(next) {
    const text = String(next ?? "");
    if (disposed || text === shown) return current;
    shown = text;
    let rendering;
    try {
      rendering = renderer.update(text);
    } catch (error) {
      rendering = Promise.reject(error);
    }
    current = Promise.resolve(rendering).then(() => {
      if (!disposed && shown === text) clampHandle?.measure();
      return content;
    }, () => {
      if (!disposed && shown === text) content.textContent = text;
      return content;
    });
    return current;
  }
  const ready = update(source);
  return {
    el: clampHandle ? clampHandle.el : content, content, clamp: clampHandle, ready, update,
    dispose() {
      if (disposed) return;
      disposed = true;
      renderer.dispose();
      clampHandle?.dispose();
      ownedOwner?.unload?.();
    },
  };
}

function dropLine(host) {
  const doc = documentOf(host);
  let line = null;
  return {
    get el() {
      return line;
    },
    place(offsetPx) {
      if (!line) {
        line = create(doc, "div", "orbit-ui-drop-line");
        line.setAttribute("aria-hidden", "true");
      }
      if (line.parentNode !== host) host.appendChild(line);
      if (line.hidden) line.hidden = false;
      line.style.transform = `translateY(${Math.round(Number(offsetPx) || 0)}px)`;
    },
    hide() {
      if (line && !line.hidden) line.hidden = true;
    },
    dispose() {
      line?.remove();
      line = null;
    },
  };
}

function rowSignature(row, sortableList, removable) {
  return JSON.stringify([
    row.title ?? "", row.meta ?? "", row.hint ?? "", row.icon ?? "", row.status ?? "", Boolean(row.unavailable),
    row.check ? [Boolean(row.check.checked), Boolean(row.check.disabled), row.check.label ?? ""] : null,
    row.chip?.text ? [row.chip.text, row.chip.tone || "gray"] : null,
    sortableList, row.sortable !== false, removable && row.removable !== false, Boolean(row.removeDisabled), row.removeHint ?? "",
    typeof row.onOpen === "function", row.openLabel ?? "", typeof row.render === "function", typeof row.trail === "function", row.sig ?? null,
  ]);
}

function list(parent, { rows = [], onMove, onRemove, removeLabel = "Remove", empty = "", run, labelledBy = "", className = "" } = {}) {
  const doc = requestLayers(parent, [STRUCTURES_LAYER, LISTS_LAYER]);
  const wrap = append(parent, "div", classNames("orbit-ui-list-wrap", className));
  const root = append(wrap, "div", "orbit-ui-list");
  root.setAttribute("role", "list");
  if (labelledBy) root.setAttribute("aria-labelledby", labelledBy);
  const emptyEl = append(wrap, "p", "orbit-ui-list-empty", empty);
  const errorEl = append(wrap, "p", "orbit-ui-list-error");
  errorEl.setAttribute("role", "status");
  errorEl.hidden = true;
  const announcer = append(wrap, "span", "orbit-ui-sr");
  announcer.setAttribute("role", "status");
  announcer.setAttribute("aria-live", "polite");
  const line = dropLine(root);
  const book = listenerBook();
  const drawn = new Map();
  let current = [];
  let drag = null;
  const canRemove = typeof onRemove === "function";
  const sortableNow = () => typeof onMove === "function" && current.length > 1;
  const idsNow = () => current.map(row => String(row.id));
  const rowOf = id => current.find(row => String(row.id) === id) || null;
  const rowNodes = () => [...root.children].filter(node => node.classList?.contains("orbit-ui-list-row"));
  function showError(label, error) {
    errorEl.textContent = t("{action}: {message}", { action: t(label), message: messageOf(error) });
    errorEl.hidden = false;
  }
  function clearError() {
    if (errorEl.hidden) return;
    errorEl.hidden = true;
    errorEl.textContent = "";
  }
  function execute(label, action, control) {
    clearError();
    let result;
    try {
      if (typeof run === "function") result = run(label, action, control);
      else result = control?.isConnected ? require("./loading").runBusy(control, action) : action();
    } catch (error) {
      showError(label, error);
      return Promise.resolve();
    }
    return Promise.resolve(result).catch(error => showError(label, error));
  }
  function announce(text) {
    announcer.textContent = text;
  }
  function moveTo(id, index, control = null) {
    const ids = idsNow();
    const from = ids.indexOf(id);
    if (from < 0 || !sortableNow()) return Promise.resolve();
    const order = ids.filter(item => item !== id);
    const to = clampNumber(index, 0, order.length);
    if (to === from) return Promise.resolve();
    order.splice(to, 0, id);
    const byKey = new Map(current.map(row => [String(row.id), row.id]));
    const ordered = order.map(key => byKey.get(key));
    return execute("Change order", () => Promise.resolve(onMove(ordered, byKey.get(id))).then(value => {
      announce(t("Moved to position {index} of {count}", { index: to + 1, count: order.length }));
      return value;
    }), control);
  }
  function removeRow(id, control) {
    const row = rowOf(id);
    if (!row || !canRemove || row.removable === false || row.removeDisabled) return Promise.resolve();
    return execute(removeLabel, () => onRemove(row.id), control);
  }
  function buildRow(row, sortableList) {
    const item = create(doc, "div", "orbit-ui-list-row");
    item.setAttribute("role", "listitem");
    item.dataset.id = String(row.id);
    if (row.status) item.dataset.status = String(row.status);
    if (row.unavailable) item.classList.add("is-unavailable");
    const movable = sortableList && row.sortable !== false;
    if (sortableList) {
      const grip = append(item, "span", movable ? "orbit-ui-list-grip" : "orbit-ui-list-grip is-placeholder");
      grip.setAttribute("aria-hidden", "true");
      if (movable) {
        drawIcon(grip, "grip-vertical");
        grip.title = t("Drag to reorder");
        grip.dataset.action = "drag";
      }
    }
    if (row.check) {
      const check = append(item, "input", "orbit-ui-list-check");
      check.type = "checkbox";
      check.checked = Boolean(row.check.checked);
      check.disabled = Boolean(row.check.disabled);
      check.setAttribute("aria-label", String(row.check.label || row.hint || row.title || ""));
      check.dataset.action = "check";
    } else if (row.icon) {
      const holder = append(item, "span", "orbit-ui-list-icon");
      holder.setAttribute("aria-hidden", "true");
      drawIcon(holder, row.icon);
    }
    const opens = typeof row.onOpen === "function";
    const titleEl = append(item, opens ? "button" : "span", "orbit-ui-list-title");
    if (opens) {
      titleEl.type = "button";
      titleEl.dataset.action = "open";
    }
    if (row.hint) titleEl.title = String(row.hint);
    const text = append(titleEl, "span", "orbit-ui-list-text");
    if (typeof row.render === "function") row.render(text);
    else text.textContent = String(row.title ?? "");
    if (row.meta) append(titleEl, "span", "orbit-ui-list-meta", row.meta);
    if (row.chip?.text) require("./controls").chip(item, { text: row.chip.text, tone: row.chip.tone || "gray", size: "s" }).classList.add("orbit-ui-list-chip");
    if (typeof row.trail === "function") row.trail(append(item, "span", "orbit-ui-list-trail"));
    const actions = append(item, "span", "orbit-ui-list-actions");
    if (movable) {
      const more = kit.iconButton(actions, { icon: "more-horizontal", label: t("More actions"), size: "small" });
      more.classList.add("orbit-ui-list-more-btn");
      more.dataset.action = "more";
      more.setAttribute("aria-haspopup", "menu");
    }
    if (row.removable !== false && (canRemove || row.removeDisabled)) {
      const label = row.removeHint ? String(row.removeHint) : t("Remove {name}", { name: String(row.title ?? "") });
      const remove = kit.iconButton(actions, { icon: "x", label, size: "small" });
      remove.classList.add("orbit-ui-list-remove");
      remove.dataset.action = "remove";
      if (row.removeDisabled || !canRemove) {
        remove.disabled = true;
        remove.setAttribute("aria-disabled", "true");
      }
    }
    return item;
  }
  function openMenu(event, anchor, id) {
    const Menu = obsidian.Menu;
    const row = rowOf(id);
    if (typeof Menu !== "function" || !row) return null;
    const ids = idsNow();
    const index = ids.indexOf(id);
    const menu = new Menu();
    const entry = (label, icon, disabled, action) => menu.addItem(item => {
      item.setTitle(label);
      item.setIcon?.(icon);
      if (disabled) item.setDisabled?.(true);
      item.onClick(() => {
        if (!disabled) void action();
      });
    });
    entry(t("Move up"), "arrow-up", index <= 0, () => moveTo(id, index - 1, anchor));
    entry(t("Move down"), "arrow-down", index >= ids.length - 1, () => moveTo(id, index + 1, anchor));
    if (canRemove && row.removable !== false && !row.removeDisabled) {
      menu.addSeparator();
      entry(t(removeLabel), "x", false, () => removeRow(id, anchor));
    }
    if (event && event.detail !== 0 && (event.clientX || event.clientY)) menu.showAtMouseEvent(event);
    else {
      const box = anchor.getBoundingClientRect();
      menu.showAtPosition({ x: box.left, y: box.bottom + MENU_OFFSET_PX }, doc);
    }
    return menu;
  }
  function slotIndex(slots, offset) {
    const index = slots.findIndex(slot => offset < (slot.top + slot.bottom) / 2);
    return index < 0 ? slots.length : index;
  }
  function lineOffset(slots, index) {
    if (index < slots.length) return slots[index].top - 1;
    return slots.length ? slots[slots.length - 1].bottom - 1 : 0;
  }
  function endDrag() {
    if (!drag) return null;
    const ended = drag;
    drag = null;
    ended.offs.clear();
    ended.releaseEscape();
    releasePointer(ended.grip, ended.pointerId);
    ended.item.classList.remove("is-lifted");
    ended.item.style.transform = "";
    root.classList.remove("is-sorting");
    line.hide();
    return ended;
  }
  function onDragMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const offset = event.clientY - drag.listTop;
    drag.index = slotIndex(drag.slots, offset);
    drag.item.style.transform = `translateY(${Math.round(event.clientY - drag.startY - (drag.listTop - drag.startListTop))}px)`;
    if (drag.index === drag.from) line.hide();
    else line.place(lineOffset(drag.slots, drag.index));
  }
  function onDragEnd(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const ended = endDrag();
    if (ended.index !== ended.from) void moveTo(ended.id, ended.index, null);
  }
  function onDragCancel(event) {
    if (!drag || (event.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
    endDrag();
  }
  function onDragKey(event) {
    if (!drag || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    endDrag();
  }
  function onDragScroll() {
    if (drag) drag.listTop = root.getBoundingClientRect().top;
  }
  function startDrag(event, grip) {
    if (drag || !sortableNow() || !primaryPress(event)) return;
    const item = grip.closest(".orbit-ui-list-row");
    const id = item?.dataset.id;
    const row = id ? rowOf(id) : null;
    if (!row || row.sortable === false) return;
    event.preventDefault();
    const listBox = root.getBoundingClientRect();
    const slots = rowNodes().filter(node => node !== item).map(node => {
      const box = node.getBoundingClientRect();
      return { top: box.top - listBox.top, bottom: box.bottom - listBox.top };
    });
    const from = idsNow().indexOf(id);
    drag = { id, item, grip, pointerId: event.pointerId, startY: event.clientY, listTop: listBox.top, startListTop: listBox.top, slots, from, index: from, offs: listenerBook(), releaseEscape: escapeScope(doc, endDrag) };
    holdPointer(grip, event.pointerId);
    item.classList.add("is-lifted");
    root.classList.add("is-sorting");
    drag.offs.on(grip, "pointermove", onDragMove);
    drag.offs.on(grip, "pointerup", onDragEnd);
    drag.offs.on(grip, "pointercancel", onDragCancel);
    drag.offs.on(grip, "lostpointercapture", onDragCancel);
    drag.offs.on(doc, "keydown", onDragKey, true);
    drag.offs.on(doc, "scroll", onDragScroll, { capture: true, passive: true });
  }
  book.on(root, "pointerdown", event => {
    const grip = event.target?.closest?.(".orbit-ui-list-grip");
    if (grip && !grip.classList.contains("is-placeholder") && root.contains(grip)) startDrag(event, grip);
  });
  book.on(root, "click", event => {
    const control = event.target?.closest?.("[data-action]");
    const item = control?.closest?.(".orbit-ui-list-row");
    if (!control || !item || !root.contains(item)) return;
    const id = item.dataset.id;
    const row = rowOf(id);
    if (!row) return;
    const action = control.dataset.action;
    if (action === "open" && typeof row.onOpen === "function") void execute(row.openLabel || "Open", () => row.onOpen(row.id), control);
    else if (action === "more") openMenu(event, control, id);
    else if (action === "remove" && !control.disabled) void removeRow(id, control);
  });
  book.on(root, "change", event => {
    const control = event.target;
    if (control?.dataset?.action !== "check") return;
    const row = rowOf(control.closest(".orbit-ui-list-row")?.dataset.id);
    if (!row?.check?.onChange) return;
    void execute(row.check.actionLabel || "Change state", () => row.check.onChange(Boolean(control.checked)), control);
  });
  book.on(root, "keydown", event => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    const item = event.target?.closest?.(".orbit-ui-list-row");
    const row = item ? rowOf(item.dataset.id) : null;
    if (!row || row.sortable === false || !sortableNow()) return;
    event.preventDefault();
    const index = idsNow().indexOf(item.dataset.id);
    void moveTo(item.dataset.id, index + (event.key === "ArrowUp" ? -1 : 1), null);
  });
  book.on(root, "contextmenu", event => {
    const item = event.target?.closest?.(".orbit-ui-list-row");
    if (!item || event.target.closest?.("a, input") || !sortableNow()) return;
    const row = rowOf(item.dataset.id);
    if (!row || row.sortable === false) return;
    event.preventDefault();
    openMenu(event, item.querySelector("[data-action='more']") || item, item.dataset.id);
  });
  function focus(id, action = "") {
    const node = drawn.get(String(id))?.node;
    if (!node) return false;
    const target = (action && node.querySelector(`[data-action="${action}"]`)) || node.querySelector("button:not([disabled]), input:not([disabled]), [tabindex='0']");
    if (!target) return false;
    target.focus({ preventScroll: true });
    return true;
  }
  function set(next = []) {
    if (drag) endDrag();
    clearError();
    const active = doc.activeElement;
    const activeRow = active?.closest?.(".orbit-ui-list-row");
    const focusId = activeRow && root.contains(activeRow) ? activeRow.dataset.id : null;
    const focusAction = focusId ? active.dataset?.action || "" : "";
    current = next.filter(row => row && row.id !== undefined && row.id !== null);
    const sortableList = sortableNow();
    const seen = new Set();
    const nodes = current.map(row => {
      const key = String(row.id);
      seen.add(key);
      const signature = rowSignature(row, sortableList, canRemove);
      const known = drawn.get(key);
      if (known && known.signature === signature) return known.node;
      const node = buildRow(row, sortableList);
      if (known) known.node.remove();
      drawn.set(key, { node, signature });
      return node;
    });
    for (const [key, known] of drawn) {
      if (seen.has(key)) continue;
      known.node.remove();
      drawn.delete(key);
    }
    let cursor = root.firstChild;
    for (const node of nodes) {
      while (cursor && !cursor.classList?.contains("orbit-ui-list-row")) cursor = cursor.nextSibling;
      if (cursor === node) {
        cursor = cursor.nextSibling;
        continue;
      }
      root.insertBefore(node, cursor);
    }
    emptyEl.hidden = current.length > 0 || !empty;
    if (focusId && !active.isConnected) focus(focusId, focusAction);
  }
  set(rows);
  return {
    el: wrap, list: root, set, focus, dropLine: line,
    dispose() {
      endDrag();
      book.clear();
      line.dispose();
    },
  };
}

function panes(parent, { panes: specs = [], onResize, onToggle, className = "" } = {}) {
  const doc = requestLayers(parent);
  const root = append(parent, "div", classNames("orbit-ui-panes", className));
  const book = listenerBook();
  const byId = new Map();
  const order = [];
  const dividers = [];
  let drag = null;
  const share = pane => pane.share;
  const folded = pane => !pane.open || pane.empty;
  function setValue(line, above, below) {
    line.setAttribute("aria-valuenow", String(Math.round((100 * share(above)) / (share(above) + share(below)))));
  }
  function pairOf(line) {
    const index = order.findIndex(pane => pane.el === line.nextSibling);
    if (index < 0) return null;
    const above = order.slice(0, index).reverse().find(pane => !folded(pane));
    const below = order.slice(index).find(pane => !folded(pane));
    return above && below ? { above, below } : null;
  }
  function refreshDividers() {
    for (const line of dividers) {
      const pair = pairOf(line);
      line.classList.toggle("is-inert", !pair);
      line.tabIndex = pair ? 0 : -1;
      if (pair) {
        line.removeAttribute("aria-hidden");
        setValue(line, pair.above, pair.below);
      } else line.setAttribute("aria-hidden", "true");
    }
  }
  function render(pane) {
    const isFolded = folded(pane);
    pane.el.classList.toggle("is-folded", isFolded);
    pane.el.classList.toggle("is-empty", pane.empty);
    pane.el.style.flexGrow = isFolded ? "" : String(pane.share);
    pane.header.setAttribute("aria-expanded", String(!isFolded));
    if (pane.empty) {
      pane.header.setAttribute("aria-disabled", "true");
      pane.header.tabIndex = -1;
    } else {
      pane.header.removeAttribute("aria-disabled");
      pane.header.tabIndex = 0;
    }
  }
  function buildPane(spec) {
    const id = String(spec.id);
    if (order.length) {
      const line = append(root, "div", "orbit-ui-pane-divider");
      line.dataset.action = "divider";
      line.dataset.pane = id;
      line.setAttribute("role", "separator");
      line.setAttribute("aria-orientation", "horizontal");
      line.setAttribute("aria-label", t("Drag to resize the sections"));
      line.setAttribute("aria-valuemin", "0");
      line.setAttribute("aria-valuemax", "100");
      dividers.push(line);
    }
    const el = append(root, "section", "orbit-ui-pane");
    el.dataset.pane = id;
    const bar = append(el, "div", "orbit-ui-pane-bar");
    const header = append(bar, "button", "orbit-ui-pane-header");
    header.type = "button";
    header.dataset.action = "pane";
    header.dataset.pane = id;
    const { chip, count } = require("./controls");
    const title = spec.tone ? chip(header, { text: spec.title ?? id, tone: spec.tone, size: "s" }) : append(header, "span", "orbit-ui-pane-title", spec.title ?? id);
    title.classList.add("orbit-ui-pane-name");
    title.id = nextId(doc, "pane-title");
    const counter = count(header, spec.count);
    const actions = append(bar, "span", "orbit-ui-pane-actions");
    if (typeof spec.actions === "function") spec.actions(actions);
    const body = append(el, "div", "orbit-ui-pane-body");
    body.id = nextId(doc, "pane-body");
    body.setAttribute("aria-labelledby", title.id);
    header.setAttribute("aria-controls", body.id);
    const pane = {
      id, el, bar, header, title, count: counter, actions, body,
      open: spec.open !== false, empty: Boolean(spec.empty),
      share: clampNumber(Number(spec.share) || 1, PANE_SHARE_MIN, PANE_SHARE_MAX),
    };
    byId.set(id, pane);
    order.push(pane);
    render(pane);
    return pane;
  }
  function commit(above, below) {
    onResize?.({ [above.id]: above.share, [below.id]: below.share });
  }
  function applyShare(pane, value) {
    pane.share = value;
    if (!folded(pane)) pane.el.style.flexGrow = String(value);
  }
  function resizeBy(start, delta) {
    const total = start.a + start.b;
    const sum = start.sa + start.sb;
    if (!(total > 0) || !(sum > 0)) return;
    const height = clampNumber(start.a + delta, PANE_MIN_HEIGHT_PX, Math.max(PANE_MIN_HEIGHT_PX, total - PANE_MIN_HEIGHT_PX));
    const next = clampNumber((sum * height) / total, PANE_SHARE_MIN, sum - PANE_SHARE_MIN);
    applyShare(start.above, next);
    applyShare(start.below, sum - next);
    setValue(start.line, start.above, start.below);
  }
  function measure(line) {
    const pair = pairOf(line);
    if (!pair) return null;
    return {
      line, above: pair.above, below: pair.below,
      a: pair.above.el.getBoundingClientRect().height, b: pair.below.el.getBoundingClientRect().height,
      sa: pair.above.share, sb: pair.below.share,
    };
  }
  function endDrag(keep) {
    if (!drag) return;
    const ended = drag;
    drag = null;
    ended.offs.clear();
    ended.releaseEscape();
    releasePointer(ended.line, ended.pointerId);
    ended.line.classList.remove("is-dragging");
    root.classList.remove("is-resizing");
    if (keep) {
      commit(ended.above, ended.below);
      return;
    }
    applyShare(ended.above, ended.sa);
    applyShare(ended.below, ended.sb);
    setValue(ended.line, ended.above, ended.below);
  }
  function startDrag(event, line) {
    if (drag || !primaryPress(event)) return;
    const start = measure(line);
    if (!start) return;
    event.preventDefault();
    drag = { ...start, pointerId: event.pointerId, startY: event.clientY, offs: listenerBook(), releaseEscape: escapeScope(doc, () => endDrag(false)) };
    holdPointer(line, event.pointerId);
    line.classList.add("is-dragging");
    root.classList.add("is-resizing");
    drag.offs.on(line, "pointermove", move => {
      if (drag && move.pointerId === drag.pointerId) resizeBy(drag, move.clientY - drag.startY);
    });
    drag.offs.on(line, "pointerup", up => {
      if (drag && up.pointerId === drag.pointerId) endDrag(true);
    });
    drag.offs.on(line, "pointercancel", () => endDrag(false));
    drag.offs.on(line, "lostpointercapture", () => endDrag(false));
    drag.offs.on(doc, "keydown", key => {
      if (key.key !== "Escape") return;
      key.preventDefault();
      key.stopPropagation();
      endDrag(false);
    }, true);
  }
  for (const spec of specs) buildPane(spec);
  refreshDividers();
  book.on(root, "click", event => {
    const header = event.target?.closest?.("[data-action='pane']");
    if (!header || !root.contains(header)) return;
    const pane = byId.get(header.dataset.pane);
    if (!pane || pane.empty) return;
    pane.open = !pane.open;
    render(pane);
    refreshDividers();
    onToggle?.(pane.id, pane.open);
  });
  book.on(root, "pointerdown", event => {
    const line = event.target?.closest?.("[data-action='divider']");
    if (line && root.contains(line) && !line.classList.contains("is-inert")) startDrag(event, line);
  });
  book.on(root, "keydown", event => {
    const line = event.target;
    if (line?.dataset?.action !== "divider" || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    const start = measure(line);
    if (!start) return;
    event.preventDefault();
    resizeBy(start, event.key === "ArrowUp" ? -PANE_STEP_PX : PANE_STEP_PX);
    commit(start.above, start.below);
  });
  book.on(root, "dblclick", event => {
    const line = event.target?.closest?.("[data-action='divider']");
    const pair = line && root.contains(line) ? pairOf(line) : null;
    if (!pair) return;
    const half = (pair.above.share + pair.below.share) / 2;
    applyShare(pair.above, half);
    applyShare(pair.below, half);
    setValue(line, pair.above, pair.below);
    commit(pair.above, pair.below);
  });
  function update(id, changes) {
    const pane = byId.get(String(id));
    if (!pane) return;
    if ("open" in changes) pane.open = Boolean(changes.open);
    if ("empty" in changes) pane.empty = Boolean(changes.empty);
    if ("share" in changes && Number.isFinite(Number(changes.share))) pane.share = clampNumber(Number(changes.share), PANE_SHARE_MIN, PANE_SHARE_MAX);
    render(pane);
    refreshDividers();
  }
  return {
    el: root,
    pane(id) {
      const pane = byId.get(String(id));
      if (!pane) return null;
      return {
        el: pane.el, header: pane.header, title: pane.title, count: pane.count, actions: pane.actions, body: pane.body,
        get open() {
          return pane.open && !pane.empty;
        },
        get share() {
          return pane.share;
        },
      };
    },
    setOpen: (id, open) => update(id, { open }),
    setEmpty: (id, value) => update(id, { empty: value }),
    setCount(id, value) {
      const pane = byId.get(String(id));
      if (!pane) return;
      const text = value === undefined || value === null || value === false ? "" : String(value);
      if (pane.count.textContent !== text) pane.count.textContent = text;
    },
    setShares(shares = {}) {
      for (const [id, value] of Object.entries(shares)) if (byId.has(String(id))) update(id, { share: value });
    },
    dispose() {
      endDrag(false);
      book.clear();
    },
  };
}

function widthStore(app, key) {
  if (!key || typeof app?.loadLocalStorage !== "function") return { read: () => null, write() {} };
  const name = `${SPLIT_STORAGE_PREFIX}${key}`;
  return {
    read() {
      const value = Number(app.loadLocalStorage(name));
      return Number.isFinite(value) && value > 0 ? value : null;
    },
    write(value) {
      app.saveLocalStorage?.(name, Math.round(value));
    },
  };
}

function splitView(parent, {
  list: listContent, detail: detailContent, breakpoint = SPLIT_BREAKPOINT_PX, width, minWidth = SPLIT_LIST_MIN_WIDTH_PX,
  detailMinWidth = SPLIT_DETAIL_MIN_WIDTH_PX, persistKey = "", app, show: initialPane = "list", onMode, onResize, className = "",
} = {}) {
  const doc = requestLayers(parent);
  const win = doc.defaultView || null;
  const root = append(parent, "div", classNames("orbit-ui-split", className));
  const listEl = append(root, "div", "orbit-ui-split-list");
  const divider = append(root, "div", "orbit-ui-split-divider");
  const detailEl = append(root, "div", "orbit-ui-split-detail");
  divider.dataset.action = "split-divider";
  divider.tabIndex = 0;
  divider.setAttribute("role", "separator");
  divider.setAttribute("aria-orientation", "vertical");
  divider.setAttribute("aria-label", t("Drag to resize"));
  divider.setAttribute("aria-valuemin", "0");
  divider.setAttribute("aria-valuemax", "100");
  listEl.id = nextId(doc, "split-list");
  divider.setAttribute("aria-controls", listEl.id);
  fill(listEl, listContent);
  fill(detailEl, detailContent);
  const store = widthStore(app || win?.app, persistKey);
  const defaultWidth = Number(width) > 0 ? Number(width) : SPLIT_LIST_WIDTH_PX;
  const book = listenerBook();
  let containerWidth = 0;
  let listWidth = Math.max(minWidth, store.read() ?? defaultWidth);
  let shown = initialPane === "detail" ? "detail" : "list";
  let mode = "";
  let drag = null;
  let observer = null;
  const maxWidth = () => (containerWidth > 0 ? Math.max(minWidth, containerWidth - detailMinWidth) : Infinity);
  const fitWidth = value => clampNumber(Number.isFinite(value) ? value : listWidth, minWidth, maxWidth());
  function paintWidth(value) {
    root.style.setProperty("--orbit-ui-split-width", `${Math.round(value)}px`);
    if (containerWidth > 0) divider.setAttribute("aria-valuenow", String(Math.round((100 * value) / containerWidth)));
  }
  function applyMode() {
    const next = containerWidth > 0 && containerWidth < breakpoint ? shown : "split";
    if (next === mode) return;
    mode = next;
    root.dataset.mode = next;
    onMode?.(next);
  }
  function settleWidth(value, persist) {
    listWidth = fitWidth(value);
    paintWidth(listWidth);
    if (!persist) return;
    store.write(listWidth);
    onResize?.(listWidth);
  }
  function directionSign() {
    const style = win?.getComputedStyle?.(root);
    return style?.direction === "rtl" ? -1 : 1;
  }
  function endDrag(keep) {
    if (!drag) return;
    const ended = drag;
    drag = null;
    ended.offs.clear();
    ended.releaseEscape();
    releasePointer(divider, ended.pointerId);
    divider.classList.remove("is-dragging");
    root.classList.remove("is-resizing");
    settleWidth(keep ? listWidth : ended.startWidth, keep);
  }
  book.on(divider, "pointerdown", event => {
    if (drag || mode !== "split" || !primaryPress(event)) return;
    event.preventDefault();
    drag = { pointerId: event.pointerId, startX: event.clientX, startWidth: listWidth, sign: directionSign(), offs: listenerBook(), releaseEscape: escapeScope(doc, () => endDrag(false)) };
    holdPointer(divider, event.pointerId);
    divider.classList.add("is-dragging");
    root.classList.add("is-resizing");
    drag.offs.on(divider, "pointermove", move => {
      if (!drag || move.pointerId !== drag.pointerId) return;
      listWidth = fitWidth(drag.startWidth + (move.clientX - drag.startX) * drag.sign);
      paintWidth(listWidth);
    });
    drag.offs.on(divider, "pointerup", up => {
      if (drag && up.pointerId === drag.pointerId) endDrag(true);
    });
    drag.offs.on(divider, "pointercancel", () => endDrag(false));
    drag.offs.on(divider, "lostpointercapture", () => endDrag(false));
    drag.offs.on(doc, "keydown", key => {
      if (key.key !== "Escape") return;
      key.preventDefault();
      key.stopPropagation();
      endDrag(false);
    }, true);
  });
  book.on(divider, "keydown", event => {
    const step = { ArrowLeft: -SPLIT_STEP_PX, ArrowRight: SPLIT_STEP_PX }[event.key];
    if (step) {
      event.preventDefault();
      settleWidth(listWidth + step * directionSign(), true);
    } else if (event.key === "Home" || (event.key === "End" && containerWidth > 0)) {
      event.preventDefault();
      settleWidth(event.key === "Home" ? minWidth : maxWidth(), true);
    }
  });
  book.on(divider, "dblclick", () => settleWidth(defaultWidth, true));
  const Observer = win?.ResizeObserver;
  if (typeof Observer === "function") {
    observer = new Observer(entries => {
      const entry = entries[entries.length - 1];
      if (!entry || !root.isConnected) return;
      const box = Array.isArray(entry.borderBoxSize) ? entry.borderBoxSize[0] : entry.borderBoxSize;
      const measured = Number(box?.inlineSize ?? entry.contentRect?.width);
      if (!(measured > 0)) return;
      containerWidth = measured;
      listWidth = fitWidth(listWidth);
      paintWidth(listWidth);
      applyMode();
    });
    observer.observe(root);
  }
  paintWidth(listWidth);
  applyMode();
  return {
    el: root, list: listEl, detail: detailEl, divider,
    get mode() {
      return mode;
    },
    get width() {
      return listWidth;
    },
    show(which) {
      shown = which === "detail" ? "detail" : "list";
      if (mode !== "split" && mode !== shown) root.classList.add("is-switching");
      applyMode();
      return mode;
    },
    setWidth: value => settleWidth(Number(value) || defaultWidth, false),
    dispose() {
      endDrag(false);
      book.clear();
      observer?.disconnect();
      observer = null;
    },
  };
}

module.exports = {
  STRUCTURES_LAYER, STRUCTURES_REGISTRY_KEY, DIALOG_SIZES, CARD_TONES, CLAMP_FIT_TOLERANCE_PX, MENU_OFFSET_PX,
  PANE_MIN_HEIGHT_PX, PANE_STEP_PX, PANE_SHARE_MIN, PANE_SHARE_MAX,
  SPLIT_BREAKPOINT_PX, SPLIT_LIST_WIDTH_PX, SPLIT_LIST_MIN_WIDTH_PX, SPLIT_DETAIL_MIN_WIDTH_PX, SPLIT_STEP_PX,
  card, dialog, section, keepFocus, props, field, formGrid, disclosure, meta, markdown, clamp, list, dropLine, panes, splitView,
};
