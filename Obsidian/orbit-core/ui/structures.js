"use strict";
const obsidian = require("obsidian");
const { t, registerCatalogs } = require("../runtime/i18n");
const kit = require("./ui-kit");

const STRUCTURES_CATALOG = () => require("../locales/shared/structures");
registerCatalogs?.([STRUCTURES_CATALOG]);

const REG_KEY = Symbol.for("orbit.structures.v1");
const DIALOG_SIZES = Object.freeze(["narrow", "default", "wide"]);
const CARD_TONES = new Set(["accent", "gray", "blue", "cyan", "green", "yellow", "orange", "red", "purple", "pink"]);
const PANE_MIN_HEIGHT_PX = 104;
const PANE_STEP_PX = 24;
const SPLIT_LIST_WIDTH_PX = 320;
const SPLIT_LIST_MIN_WIDTH_PX = 220;
const SPLIT_DETAIL_MIN_WIDTH_PX = 320;
const SPLIT_STEP_PX = 16;
const META_BOX = ["orbit-ui-chip", "orbit-ui-kind", "orbit-ui-btn"];
const META_PLAIN = ["orbit-ui-chip", "orbit-ui-kind", "orbit-ui-meta-plain"];
const FORM_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);
const OWN_CONTROLS = "button, a, input, select, textarea, label, summary, [contenteditable='true'], [role='button'], [role='link'], [role='checkbox'], [role='switch']";
const FOCUS_ATTRS = ["data-focus-key", "data-action", "data-field", "data-tab", "data-id", "id"];

const docOf = n => (n?.nodeType === 9 ? n : n?.ownerDocument || null);
const clampNum = kit.clampNum;
const cls = (...names) => names.filter(Boolean).join(" ");
const hasAny = (n, list) => list.some(c => n?.classList?.contains(c));
const isNode = v => Boolean(v && typeof v === "object" && v.nodeType);
const primaryPress = e => e.pointerType !== "mouse" || e.button === 0;
const msgOf = err => String(err?.message || (typeof err === "string" ? err : "") || "") || t("Something went wrong.");
const nextId = (doc, k) => { const r = doc[REG_KEY] || (doc[REG_KEY] = { serial: 0 }); return `orbit-ui-${k}-${++r.serial}`; };

function reqLayers(parent, layers = ["structures"]) {
  const doc = docOf(parent);
  registerCatalogs?.([STRUCTURES_CATALOG]);
  const { ensureKitStyles } = require("./kit-styles");
  for (const l of layers) ensureKitStyles(doc, l);
  return doc;
}

function mk(doc, tag, className = "", text) {
  const n = doc.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined && text !== null) n.textContent = String(text);
  return n;
}
const add = (parent, tag, className = "", text) => parent.appendChild(mk(docOf(parent), tag, className, text));
const drawIcon = (el, name) => { if (!name || typeof obsidian.setIcon !== "function") return false; try { obsidian.setIcon(el, name); return true; } catch { return false; } };
const fill = (slot, content) => {
  if (content === undefined || content === null || content === false) return slot;
  if (typeof content === "function") content(slot);
  else if (isNode(content)) slot.appendChild(content);
  else slot.textContent = String(content);
  return slot;
};
const refill = (slot, content) => { slot.replaceChildren(); return fill(slot, content); };
const holdPtr = (n, id) => { try { n.setPointerCapture?.(id); return true; } catch { return false; } };
const relPtr = (n, id) => { try { if (n.hasPointerCapture?.(id) !== false) n.releasePointerCapture?.(id); } catch {} };

function escapeScope(doc, onEscape) {
  const view = doc?.defaultView, app = view?.app || globalThis.app;
  if (typeof obsidian.Scope !== "function" || typeof app?.keymap?.pushScope !== "function" || !app.scope) return () => {};
  const scope = new obsidian.Scope(app.scope);
  scope.register([], "Escape", () => { onEscape(); return false; });
  app.keymap.pushScope(scope);
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    view?.removeEventListener?.("pagehide", onUnload);
    view?.removeEventListener?.("unload", onUnload);
    app.keymap.popScope(scope);
  };
  const onUnload = () => onEscape();
  view?.addEventListener?.("pagehide", onUnload);
  view?.addEventListener?.("unload", onUnload);
  return release;
}

function meta(parent, items = [], { className = "" } = {}) {
  const doc = reqLayers(parent);
  const line = add(parent, "div", cls("orbit-ui-meta", className));
  let drawn = [];
  function toEntry(item) {
    if (item === null || item === undefined || item === false || item === "") return null;
    if (isNode(item)) return { node: item };
    if (typeof item !== "object") return { text: String(item) };
    return isNode(item.node) ? item : item.text === undefined || item.text === null ? null : { ...item, text: String(item.text) };
  }
  function update(next = []) {
    const placed = next.map(toEntry).filter(Boolean).map((entry, i) => {
      if (entry.node) {
        if ("hidden" in entry && entry.node.hidden !== Boolean(entry.hidden)) entry.node.hidden = Boolean(entry.hidden);
        return { entry, node: entry.node, own: false, base: "" };
      }
      const prev = drawn[i], node = prev?.own ? prev.node : mk(doc, "span");
      if (node.textContent !== entry.text) node.textContent = entry.text;
      entry.title ? (node.title = String(entry.title)) : node.title && node.removeAttribute("title");
      if (node.hidden !== Boolean(entry.hidden)) node.hidden = Boolean(entry.hidden);
      return { entry, node, own: true, base: cls(entry.plain && "orbit-ui-meta-plain", entry.className) };
    });
    let cursor = line.firstChild;
    for (const { node } of placed) {
      if (cursor === node) cursor = cursor.nextSibling;
      else line.insertBefore(node, cursor);
    }
    while (cursor) { const n = cursor.nextSibling; cursor.remove(); cursor = n; }
    let after = null;
    for (let i = placed.length - 1; i >= 0; i--) {
      const { entry, node, own, base } = placed[i];
      const sep = !node.hidden && Boolean(after) && !(after.entry.plain || after.entry.box === true || hasAny(after.node, META_PLAIN));
      const box = sep && (entry.box === true || (entry.box !== false && hasAny(node, META_BOX)));
      if (own) { const w = cls(base, sep && "has-sep", box && "is-box"); if (node.className !== w) node.className = w; }
      else {
        if (node.classList.contains("has-sep") !== sep) node.classList.toggle("has-sep", sep);
        if (node.classList.contains("is-box") !== box) node.classList.toggle("is-box", box);
      }
      if (!node.hidden) after = placed[i];
    }
    drawn = placed;
  }
  update(items);
  return { el: line, update };
}

function card(parent, { title = "", level = 3, lead, meta: metaItems, actions, body, compact = false, tone, unread = false, highlight = false, muted = false, tag = "article", className = "", onOpen } = {}) {
  const doc = reqLayers(parent);
  const root = add(parent, tag, cls("orbit-ui-card", className));
  const header = add(root, "div", "orbit-ui-card-header");
  const leadEl = lead ? fill(add(header, "span", "orbit-ui-card-lead"), lead) : null;
  const heading = add(header, "div", "orbit-ui-card-heading");
  const titleEl = fill(add(heading, "div", "orbit-ui-card-title"), title);
  titleEl.id = nextId(doc, "card-title");
  kit.setAttrs(titleEl, { role: "heading", "aria-level": String(level) });
  root.setAttribute("aria-labelledby", titleEl.id);
  let metaLine = metaItems ? meta(heading, metaItems) : null, actionsEl = null;
  if (actions) {
    actionsEl = add(header, "div", "orbit-ui-card-actions");
    if (Array.isArray(actions)) for (const a of actions) kit.iconButton(actionsEl, { icon: a.icon, label: a.label, size: "small", onClick: a.onClick }).dataset.action = a.action || a.icon || "action";
    else fill(actionsEl, actions);
  }
  const bodyEl = body === undefined || body === null || body === false ? null : fill(add(root, "div", "orbit-ui-card-body"), body === true ? null : body);
  const book = kit.listenBook();
  if (typeof onOpen === "function") {
    root.classList.add("is-action"); root.tabIndex = 0;
    book.add(root, "click", e => {
      const ctrl = e.target?.closest?.(OWN_CONTROLS), sel = doc?.getSelection?.();
      if ((ctrl && ctrl !== root && root.contains(ctrl)) || (sel && !sel.isCollapsed && root.contains(sel.anchorNode))) return;
      onOpen(e);
    });
    book.add(root, "keydown", e => { if (e.key === "Enter" && e.target === root) { e.preventDefault(); onOpen(e); } });
  }
  function set(ch = {}) {
    if ("title" in ch) refill(titleEl, ch.title);
    for (const [k, c] of [["unread", "is-unread"], ["highlight", "is-highlight"], ["muted", "is-muted"], ["compact", "mod-compact"]]) if (k in ch) root.classList.toggle(c, Boolean(ch[k]));
    if ("tone" in ch) {
      const ok = CARD_TONES.has(ch.tone);
      root.classList.toggle("is-toned", ok);
      ok ? (root.dataset.tone = ch.tone) : delete root.dataset.tone;
    }
    if ("meta" in ch) { metaLine ? metaLine.update(ch.meta || []) : ch.meta && (metaLine = meta(heading, ch.meta)); }
  }
  set({ unread, highlight, muted, compact, tone });
  return { el: root, header, lead: leadEl, heading, title: titleEl, body: bodyEl, actions: actionsEl, set, get meta() { return metaLine; }, dispose: () => book.clear() };
}

function dialog(host, { title = "", hero, size = "default", footer = true, status = true, className = "", primary, cancel, focus, onOpen, onClose } = {}) {
  const ownsModal = !(host?.modalEl && host?.contentEl);
  const modal = ownsModal ? new obsidian.Modal(host) : host;
  let keyHandler = null, built = false, pressing = false, loading = null, openGen = 0;
  const stopLoad = () => { loading?.state.destroy(); loading?.surface.destroy(); loading = null; };
  const handle = {
    modal, el: modal.modalEl, hero: null, title: null, body: null, footer: null, status: null, primary: null,
    open() { modal.open(); return handle; },
    close: () => modal.close(),
    setTitle(text) { if (handle.title) refill(handle.title, text); },
    setPrimary(btn) { handle.primary = btn || null; },
    section: (t = "", opts = {}) => section(handle.body, t, opts),
    load(run, { skeleton: skel = { shape: "detail" }, render, renderEmpty, renderError, label = "", isEmpty, deadlineMs } = {}) {
      if (!handle.body) build();
      stopLoad();
      const { createLoadState } = require("./load-state"), { loadSurface } = require("./loading");
      let state = null;
      const surface = loadSurface(handle.body, { skeleton: skel, render, renderEmpty, renderError, label, retry: () => state?.retry() });
      state = createLoadState({ ...(deadlineMs ? { deadlineMs } : {}), ...(isEmpty ? { isEmpty } : {}), onChange: s => surface.update(s) });
      loading = { state, surface };
      void state.request(run);
      return state;
    },
    dispose,
  };
  async function runPrimary(btn, spec) {
    if (pressing) return;
    pressing = true;
    const gen = openGen;
    handle.status?.clear?.();
    let res;
    try {
      const limits = Number(spec.deadlineMs) > 0 ? { deadlineMs: Number(spec.deadlineMs) } : undefined;
      res = await require("./loading").runBusy(btn, ({ signal } = {}) => spec.run?.(handle, { signal }), limits);
    } catch (err) {
      if (gen === openGen) handle.status?.set?.(msgOf(err), { tone: "error" });
      return;
    } finally { pressing = false; }
    if (res !== false && gen === openGen) modal.close();
  }
  function build() {
    if (built) return;
    built = true; openGen++;
    const doc = reqLayers(modal.contentEl), sz = DIALOG_SIZES.includes(size) ? size : "default";
    modal.modalEl.classList.add("orbit-ui-modal");
    modal.modalEl.classList.toggle("mod-narrow", sz === "narrow");
    modal.modalEl.classList.toggle("mod-wide", sz === "wide");
    for (const c of String(className).split(/\s+/).filter(Boolean)) modal.modalEl.classList.add(c);
    if (modal.titleEl) modal.titleEl.hidden = true;
    const heroEl = add(modal.contentEl, "header", "orbit-ui-modal-hero");
    const heading = add(heroEl, "h2", "orbit-ui-dialog-title", title);
    heading.id = nextId(doc, "dialog-title");
    modal.modalEl.removeAttribute("aria-label");
    modal.modalEl.setAttribute("aria-labelledby", heading.id);
    if (!modal.modalEl.getAttribute("role")) modal.modalEl.setAttribute("role", "dialog");
    modal.modalEl.setAttribute("aria-modal", "true");
    if (isNode(hero) || typeof hero === "function") fill(heroEl, hero);
    else if (hero !== undefined && hero !== null && hero !== false && String(hero)) add(heroEl, "p", "orbit-ui-dialog-lead", hero);
    const bodyEl = add(modal.contentEl, "div", "orbit-ui-dialog-body");
    const statusLine = status ? require("./loading").statusLine(modal.contentEl) : null;
    statusLine?.el?.classList?.add("orbit-ui-dialog-status");
    Object.assign(handle, { hero: heroEl, title: heading, body: bodyEl, status: statusLine, footer: null, primary: null });
    if (footer) {
      const bar = add(modal.contentEl, "footer", "orbit-ui-modal-footer");
      const start = add(bar, "div", "orbit-ui-dialog-actions mod-start");
      add(bar, "span", "orbit-ui-spacer");
      const end = add(bar, "div", "orbit-ui-dialog-actions mod-end");
      handle.footer = { el: bar, start, end };
      if (cancel) kit.button(end, { label: typeof cancel === "string" ? cancel : t("Cancel"), variant: "quiet", onClick: () => modal.close() }).dataset.action = "cancel";
      if (primary) {
        const btn = kit.button(end, { label: primary.label, icon: primary.icon, variant: primary.danger ? "primary danger" : "primary" });
        btn.dataset.action = primary.action || "primary";
        btn.addEventListener("click", () => { void runPrimary(btn, primary); });
        handle.primary = btn;
      }
    }
    if (typeof modal.scope?.register === "function") {
      keyHandler = modal.scope.register(["Mod"], "Enter", e => {
        if (e?.isComposing || docOf(modal.contentEl)?.activeElement?.closest?.(".orbit-ui-composer, [data-mod-enter]")) return true;
        const p = handle.primary;
        if (!p || p.disabled || p.getAttribute("aria-disabled") === "true" || !modal.contentEl.contains(p)) return true;
        p.click();
        return false;
      });
    }
  }
  function dispose() {
    openGen++;
    if (keyHandler) { modal.scope?.unregister?.(keyHandler); keyHandler = null; }
    stopLoad();
    handle.status?.clear?.();
  }
  if (ownsModal) {
    modal.onOpen = () => {
      build(); onOpen?.(handle);
      const target = typeof focus === "function" ? focus(handle) : focus;
      if (typeof target?.focus === "function") void Promise.resolve().then(() => { if (target.isConnected) target.focus(); });
    };
    modal.onClose = () => { try { onClose?.(handle); } finally { dispose(); built = false; modal.contentEl.replaceChildren(); } };
  } else build();
  return handle;
}

function section(parent, title = "", { className = "" } = {}) {
  reqLayers(parent, ["base"]);
  const box = add(parent, "section", cls("orbit-ui-modal-section", className));
  if (title) add(box, "h3", "orbit-ui-modal-section-title", title);
  return box;
}

function keepFocus(container, draw) {
  const active = docOf(container)?.activeElement;
  const inside = Boolean(active && active !== container && container.contains(active));
  let key = null;
  if (inside) for (const name of FOCUS_ATTRS) { const v = active.getAttribute?.(name); if (v) { key = [name, v]; break; } }
  const caret = inside && typeof active.selectionStart === "number" ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : null;
  const res = draw();
  if (!key || (active.isConnected && container.contains(active))) return res;
  const next = [...container.querySelectorAll(`[${key[0]}]`)].find(n => n.getAttribute(key[0]) === key[1]);
  if (typeof next?.focus === "function") {
    next.focus({ preventScroll: true });
    if (caret && typeof next.setSelectionRange === "function") try { next.setSelectionRange(...caret); } catch {}
  }
  return res;
}

function props(parent, rows = [], { className = "" } = {}) {
  const doc = reqLayers(parent);
  const list = add(parent, "dl", cls("orbit-ui-props", className));
  const drawn = new Map();
  const sig = row => {
    const k = typeof row.value === "function" ? "b" : isNode(row.value) ? "n" : "t";
    return JSON.stringify([row.label ?? "", k, k === "t" ? String(row.value ?? "") : "", row.sig ?? null, row.field || "", row.action ? [row.action.icon || "", row.action.label || "", row.action.action || ""] : null]);
  };
  function build(row, key) {
    const term = mk(doc, "dt", "", row.label ?? ""), detail = mk(doc, "dd");
    term.dataset.key = detail.dataset.key = key;
    const v = row.value;
    if (typeof v === "function") v(detail);
    else if (isNode(v)) detail.appendChild(v);
    else if (v !== undefined && v !== null && v !== "") detail.appendChild(mk(doc, "span", "orbit-ui-prop-text", v));
    if (row.field) detail.dataset.field = row.field;
    if (row.action) {
      const btn = kit.iconButton(detail, { icon: row.action.icon, label: row.action.label, size: "small", onClick: row.action.onClick });
      btn.classList.add("orbit-ui-prop-action"); btn.dataset.action = row.action.action || "prop";
    }
    return { term, detail, value: v, signature: sig(row) };
  }
  function set(next = []) {
    const seen = new Set();
    const pairs = next.filter(Boolean).map((row, i) => {
      const key = String(row.key ?? row.label ?? i); seen.add(key);
      let e = drawn.get(key);
      const stale = !e || e.signature !== sig(row) || (typeof row.value === "function" ? row.sig == null : isNode(row.value) && e.value !== row.value);
      if (stale) { if (e) { e.term.remove(); e.detail.remove(); } e = build(row, key); drawn.set(key, e); }
      const h = Boolean(row.hidden);
      if (e.term.hidden !== h) e.term.hidden = h;
      if (e.detail.hidden !== h) e.detail.hidden = h;
      return e;
    });
    for (const [k, e] of drawn) if (!seen.has(k)) { e.term.remove(); e.detail.remove(); drawn.delete(k); }
    let cursor = list.firstChild;
    for (const e of pairs) for (const n of [e.term, e.detail]) { if (cursor === n) cursor = cursor.nextSibling; else list.insertBefore(n, cursor); }
  }
  set(rows);
  return { el: list, set, row(k) { const e = drawn.get(String(k)); return e ? { term: e.term, detail: e.detail } : null; } };
}

function field(parent, { label = "", help = "", control = "input", field: hook = "", wide = false, required = false, className = "" } = {}) {
  const doc = reqLayers(parent);
  const wrap = add(parent, "div", cls("orbit-ui-field", wide && "is-wide", className));
  let made = null;
  if (typeof control === "function") made = control(wrap) || null;
  else if (typeof control === "string") { const tag = control.toLowerCase(); made = add(wrap, tag, tag === "select" ? "dropdown" : ""); if (tag === "input") made.type = "text"; }
  else if (isNode(control)) made = wrap.appendChild(control);
  if (made && made.parentNode !== wrap && !wrap.contains(made)) wrap.appendChild(made);
  const single = Boolean(made?.tagName && FORM_TAGS.has(String(made.tagName).toUpperCase()));
  const labelEl = mk(doc, single ? "label" : "span", "orbit-ui-field-label", label);
  labelEl.id = nextId(doc, "field-label");
  wrap.insertBefore(labelEl, wrap.firstChild);
  if (single) { if (!made.id) made.id = nextId(doc, "field-control"); labelEl.htmlFor = made.id; }
  else kit.setAttrs(wrap, { role: "group", "aria-labelledby": labelEl.id });
  const helpEl = add(wrap, "span", "orbit-ui-field-help");
  helpEl.id = nextId(doc, "field-help"); helpEl.setAttribute("aria-live", "polite");
  const target = single ? made : null;
  if (target) target.setAttribute("aria-describedby", helpEl.id);
  if (hook) (target || wrap).dataset.field = hook;
  if (required && target) { target.required = true; target.setAttribute("aria-required", "true"); }
  let helpText = help || "", errorText = "";
  const render = () => {
    const txt = errorText || helpText;
    if (helpEl.textContent !== txt) helpEl.textContent = txt;
    helpEl.hidden = !txt; helpEl.classList.toggle("is-error", Boolean(errorText));
    if (target) errorText ? target.setAttribute("aria-invalid", "true") : target.removeAttribute("aria-invalid");
  };
  render();
  return { el: wrap, control: made, label: labelEl, help: helpEl, setHelp(s) { helpText = s ? String(s) : ""; render(); }, setError(s) { errorText = s ? String(s) : ""; render(); } };
}

function formGrid(parent, { columns, className = "" } = {}) {
  reqLayers(parent);
  const grid = add(parent, "div", cls("orbit-ui-form-grid", className));
  const n = Math.floor(Number(columns));
  if (n > 0) { grid.classList.add("mod-columns"); grid.style.setProperty("--orbit-ui-form-columns", String(n)); }
  return grid;
}

function disclosure(parent, { title = "", note = "", open = false, onToggle, build, className = "" } = {}) {
  reqLayers(parent);
  const root = add(parent, "details", cls("orbit-ui-section", className));
  const summary = add(root, "summary", "orbit-ui-section-header");
  const titleEl = fill(add(summary, "span", "orbit-ui-section-title"), title);
  const noteEl = add(summary, "span", "orbit-ui-section-note");
  const body = add(root, "div", "orbit-ui-section-body");
  const book = kit.listenBook();
  let built = false, quiet = null;
  const buildOnce = () => { if (!built && typeof build === "function") { built = true; build(body); } };
  const setNote = text => { refill(noteEl, text); noteEl.hidden = text === undefined || text === null || text === false || text === ""; };
  const setOpen = next => { const v = Boolean(next); if (v) buildOnce(); root.classList.remove("is-unfolding"); if (root.open !== v) { quiet = v; root.open = v; } };
  book.add(summary, "click", () => { if (!root.open) { buildOnce(); root.classList.add("is-unfolding"); } });
  book.add(root, "toggle", () => {
    root.open ? buildOnce() : root.classList.remove("is-unfolding");
    if (quiet !== null) { const exp = quiet; quiet = null; if (exp === root.open) return; }
    onToggle?.(root.open);
  });
  setNote(note); setOpen(open);
  return { el: root, summary, title: titleEl, note: noteEl, body, setOpen, setNote, setTitle: s => refill(titleEl, s), get open() { return root.open; }, get built() { return built; }, dispose: () => book.clear() };
}

const clampWatchers = new WeakMap();
function clampWatcher(win) {
  if (!win || typeof win.ResizeObserver !== "function") return null;
  if (clampWatchers.has(win)) return clampWatchers.get(win);
  const targets = new WeakMap();
  let count = 0;
  const observer = new win.ResizeObserver(entries => {
    const touched = new Set(), sleepers = new Set();
    for (const e of entries) {
      const hit = targets.get(e.target);
      if (!hit) continue;
      if (!e.target.isConnected) { sleepers.add(hit.state); continue; }
      const box = Array.isArray(e.borderBoxSize) ? e.borderBoxSize[0] : e.borderBoxSize;
      const sz = Number(box?.blockSize ?? e.contentRect?.height);
      hit.state.sizes[hit.role] = Number.isFinite(sz) ? sz : 0;
      touched.add(hit.state);
    }
    for (const s of sleepers) { touched.delete(s); s.sleep(); }
    for (const s of touched) s.apply();
  });
  const watcher = {
    watch(t, state, role) { if (!targets.has(t)) count++; targets.set(t, { state, role }); observer.observe(t); },
    rewatch(t) { if (targets.has(t)) { observer.unobserve(t); observer.observe(t); } },
    unwatch(t) {
      if (!targets.delete(t)) return;
      observer.unobserve(t);
      if (--count <= 0) { count = 0; observer.disconnect(); if (clampWatchers.get(win) === watcher) clampWatchers.delete(win); }
    },
  };
  clampWatchers.set(win, watcher);
  return watcher;
}

function clamp(content, { lines, expanded = false, onToggle, className = "" } = {}) {
  const doc = reqLayers(content), win = doc.defaultView || null;
  const wrap = mk(doc, "div", cls("orbit-ui-clamped", className));
  const box = add(wrap, "div", "orbit-ui-clamp"); box.id = nextId(doc, "clamp");
  const ruler = add(box, "span", "orbit-ui-clamp-ruler"); ruler.setAttribute("aria-hidden", "true");
  content.parentNode?.insertBefore(wrap, content);
  box.appendChild(content);
  if (Number(lines) > 0) { box.classList.add("mod-lines"); box.style.setProperty("--orbit-ui-clamp-lines", String(Number(lines))); }
  const more = add(wrap, "button", "orbit-ui-more");
  more.type = "button"; more.hidden = true; more.dataset.action = "clamp"; more.setAttribute("aria-controls", box.id);
  const book = kit.listenBook(), measurable = typeof win?.ResizeObserver === "function";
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
    const { content: ch, ruler: rh } = state.sizes;
    if (ch === null || rh === null) return;
    const ov = ch > rh + 4;
    if (ov !== state.overflows) { state.overflows = ov; render(); }
  }
  function watch() {
    if (state.watching) return;
    const w = clampWatcher(win);
    if (!w) return;
    state.watching = true; w.watch(content, state, "content"); w.watch(ruler, state, "ruler");
  }
  function sleep() {
    if (!state.watching) return;
    state.watching = false;
    const w = clampWatchers.get(win);
    w?.unwatch(content); w?.unwatch(ruler);
  }
  book.add(more, "click", e => { e.stopPropagation?.(); state.expanded = !state.expanded; render(); onToggle?.(state.expanded); });
  render(); watch();
  return {
    el: wrap, box, content, more,
    set(next) { const v = Boolean(next); if (v !== state.expanded) { state.expanded = v; render(); } },
    measure() { const w = state.watching ? clampWatchers.get(win) : null; if (!w) { state.watching = false; watch(); return; } w.rewatch(content); w.rewatch(ruler); },
    get expanded() { return state.expanded; },
    get overflows() { return state.overflows; },
    dispose() { sleep(); book.clear(); },
  };
}

function markdown(parent, source = "", { app, owner, sourcePath = "", clamp: clampOpts = false, className = "" } = {}) {
  const doc = reqLayers(parent);
  const content = add(parent, "div", cls("orbit-ui-markdown", "markdown-rendered", className));
  let ownedOwner = null;
  if (!owner) {
    if (typeof obsidian.Component === "function") { ownedOwner = new obsidian.Component(); ownedOwner.load?.(); }
    else ownedOwner = { addChild() {}, removeChild() {}, unload() {} };
  }
  const renderer = require("../markdown/safe-markdown").liveMarkdown(app || doc.defaultView?.app || null, owner || ownedOwner, content, sourcePath, { className: content.className });
  const clampHandle = clampOpts ? clamp(content, clampOpts === true ? {} : clampOpts) : null;
  let shown = null, disposed = false, current = Promise.resolve(content);
  function update(next) {
    const text = String(next ?? "");
    if (disposed || text === shown) return current;
    shown = text;
    let p;
    try { p = renderer.update(text); } catch (err) { p = Promise.reject(err); }
    return (current = Promise.resolve(p).then(
      () => { if (!disposed && shown === text) clampHandle?.measure(); return content; },
      () => { if (!disposed && shown === text) content.textContent = text; return content; },
    ));
  }
  const ready = update(source);
  return { el: clampHandle ? clampHandle.el : content, content, clamp: clampHandle, ready, update, dispose() { if (!disposed) { disposed = true; renderer.dispose(); clampHandle?.dispose(); ownedOwner?.unload?.(); } } };
}

function dropLine(host) {
  const doc = docOf(host);
  let line = null;
  return {
    get el() { return line; },
    place(px) {
      if (!line) { line = mk(doc, "div", "orbit-ui-drop-line"); line.setAttribute("aria-hidden", "true"); }
      if (line.parentNode !== host) host.appendChild(line);
      if (line.hidden) line.hidden = false;
      line.style.transform = `translateY(${Math.round(Number(px) || 0)}px)`;
    },
    hide() { if (line && !line.hidden) line.hidden = true; },
    dispose() { line?.remove(); line = null; },
  };
}

function list(parent, { rows = [], onMove, onRemove, removeLabel = "Remove", empty = "", run, labelledBy = "", className = "" } = {}) {
  const doc = reqLayers(parent, ["structures", "lists"]);
  const wrap = add(parent, "div", cls("orbit-ui-list-wrap", className));
  const root = add(wrap, "div", "orbit-ui-list");
  kit.setAttrs(root, { role: "list", "aria-labelledby": labelledBy || null });
  const emptyEl = add(wrap, "p", "orbit-ui-list-empty", empty);
  const errorEl = add(wrap, "p", "orbit-ui-list-error"); errorEl.setAttribute("role", "status"); errorEl.hidden = true;
  const announcer = add(wrap, "span", "orbit-ui-sr"); kit.setAttrs(announcer, { role: "status", "aria-live": "polite" });
  const line = dropLine(root), book = kit.listenBook(), drawn = new Map();
  let current = [], drag = null;
  const canRemove = typeof onRemove === "function";
  const sortableNow = () => typeof onMove === "function" && current.length > 1;
  const idsNow = () => current.map(r => String(r.id));
  const rowOf = id => current.find(r => String(r.id) === id) || null;
  const clearErr = () => { if (!errorEl.hidden) { errorEl.hidden = true; errorEl.textContent = ""; } };
  const showErr = (label, err) => { errorEl.textContent = t("{action}: {message}", { action: t(label), message: msgOf(err) }); errorEl.hidden = false; };
  function exec(label, fn, ctrl) {
    clearErr();
    let res;
    try { res = typeof run === "function" ? run(label, fn, ctrl) : ctrl?.isConnected ? require("./loading").runBusy(ctrl, fn) : fn(); }
    catch (err) { showErr(label, err); return Promise.resolve(); }
    return Promise.resolve(res).catch(err => showErr(label, err));
  }
  function moveTo(id, idx, ctrl = null) {
    const ids = idsNow(), from = ids.indexOf(id);
    if (from < 0 || !sortableNow()) return Promise.resolve();
    const order = ids.filter(x => x !== id), to = clampNum(idx, 0, order.length);
    if (to === from) return Promise.resolve();
    order.splice(to, 0, id);
    const byKey = new Map(current.map(r => [String(r.id), r.id]));
    return exec("Change order", () => Promise.resolve(onMove(order.map(k => byKey.get(k)), byKey.get(id))).then(v => {
      announcer.textContent = t("Moved to position {index} of {count}", { index: to + 1, count: order.length });
      return v;
    }), ctrl);
  }
  const removeRow = (id, ctrl) => {
    const r = rowOf(id);
    return !r || !canRemove || r.removable === false || r.removeDisabled ? Promise.resolve() : exec(removeLabel, () => onRemove(r.id), ctrl);
  };
  const rowSig = (r, sort) => JSON.stringify([
    r.title ?? "", r.meta ?? "", r.hint ?? "", r.icon ?? "", r.status ?? "", Boolean(r.unavailable),
    r.check ? [Boolean(r.check.checked), Boolean(r.check.disabled), r.check.label ?? ""] : null,
    r.chip?.text ? [r.chip.text, r.chip.tone || "gray"] : null, sort, r.sortable !== false, canRemove && r.removable !== false,
    Boolean(r.removeDisabled), r.removeHint ?? "", typeof r.onOpen === "function", r.openLabel ?? "", typeof r.render === "function", typeof r.trail === "function", r.sig ?? null,
  ]);
  function buildRow(r, sort) {
    const item = mk(doc, "div", "orbit-ui-list-row");
    item.setAttribute("role", "listitem"); item.dataset.id = String(r.id);
    if (r.status) item.dataset.status = String(r.status);
    if (r.unavailable) item.classList.add("is-unavailable");
    const movable = sort && r.sortable !== false;
    if (sort) {
      const grip = add(item, "span", movable ? "orbit-ui-list-grip" : "orbit-ui-list-grip is-placeholder");
      grip.setAttribute("aria-hidden", "true");
      if (movable) { drawIcon(grip, "grip-vertical"); grip.title = t("Drag to reorder"); grip.dataset.action = "drag"; }
    }
    if (r.check) {
      const ck = add(item, "input", "orbit-ui-list-check");
      Object.assign(ck, { type: "checkbox", checked: Boolean(r.check.checked), disabled: Boolean(r.check.disabled) });
      ck.setAttribute("aria-label", String(r.check.label || r.hint || r.title || "")); ck.dataset.action = "check";
    } else if (r.icon) { const h = add(item, "span", "orbit-ui-list-icon"); h.setAttribute("aria-hidden", "true"); drawIcon(h, r.icon); }
    const opens = typeof r.onOpen === "function", titleEl = add(item, opens ? "button" : "span", "orbit-ui-list-title");
    if (opens) { titleEl.type = "button"; titleEl.dataset.action = "open"; }
    if (r.hint) titleEl.title = String(r.hint);
    const text = add(titleEl, "span", "orbit-ui-list-text");
    typeof r.render === "function" ? r.render(text) : (text.textContent = String(r.title ?? ""));
    if (r.meta) add(titleEl, "span", "orbit-ui-list-meta", r.meta);
    if (r.chip?.text) require("./controls").chip(item, { text: r.chip.text, tone: r.chip.tone || "gray", size: "s" }).classList.add("orbit-ui-list-chip");
    if (typeof r.trail === "function") r.trail(add(item, "span", "orbit-ui-list-trail"));
    const actions = add(item, "span", "orbit-ui-list-actions");
    if (movable) {
      const more = kit.iconButton(actions, { icon: "more-horizontal", label: t("More actions"), size: "small" });
      more.classList.add("orbit-ui-list-more-btn"); more.dataset.action = "more"; more.setAttribute("aria-haspopup", "menu");
    }
    if (r.removable !== false && (canRemove || r.removeDisabled)) {
      const rm = kit.iconButton(actions, { icon: "x", label: r.removeHint ? String(r.removeHint) : t("Remove {name}", { name: String(r.title ?? "") }), size: "small" });
      rm.classList.add("orbit-ui-list-remove"); rm.dataset.action = "remove";
      if (r.removeDisabled || !canRemove) { rm.disabled = true; rm.setAttribute("aria-disabled", "true"); }
    }
    return item;
  }
  function openMenu(e, anchor, id) {
    const Menu = obsidian.Menu, r = rowOf(id);
    if (typeof Menu !== "function" || !r) return null;
    const ids = idsNow(), i = ids.indexOf(id), menu = new Menu();
    const item = (label, icon, dis, fn) => menu.addItem(m => { m.setTitle(label); m.setIcon?.(icon); if (dis) m.setDisabled?.(true); m.onClick(() => { if (!dis) void fn(); }); });
    item(t("Move up"), "arrow-up", i <= 0, () => moveTo(id, i - 1, anchor));
    item(t("Move down"), "arrow-down", i >= ids.length - 1, () => moveTo(id, i + 1, anchor));
    if (canRemove && r.removable !== false && !r.removeDisabled) { menu.addSeparator(); item(t(removeLabel), "x", false, () => removeRow(id, anchor)); }
    if (e && e.detail !== 0 && (e.clientX || e.clientY)) menu.showAtMouseEvent(e);
    else { const box = anchor.getBoundingClientRect(); menu.showAtPosition({ x: box.left, y: box.bottom + 4 }, doc); }
    return menu;
  }
  function endDrag() {
    if (!drag) return null;
    const ended = drag; drag = null;
    ended.offs.clear(); ended.releaseEscape(); relPtr(ended.grip, ended.pointerId);
    ended.item.classList.remove("is-lifted"); ended.item.style.transform = "";
    root.classList.remove("is-sorting"); line.hide();
    return ended;
  }
  book.add(root, "pointerdown", e => {
    const grip = e.target?.closest?.(".orbit-ui-list-grip");
    if (!grip || grip.classList.contains("is-placeholder") || !root.contains(grip) || drag || !sortableNow() || !primaryPress(e)) return;
    const item = grip.closest(".orbit-ui-list-row"), id = item?.dataset.id, r = id ? rowOf(id) : null;
    if (!r || r.sortable === false) return;
    e.preventDefault();
    const box = root.getBoundingClientRect();
    let anchor = null;
    const slots = [...root.children].filter(n => n !== item && n.classList?.contains("orbit-ui-list-row")).map(n => {
      const b = n.getBoundingClientRect();
      if (!anchor) anchor = { node: n, offset: b.top - box.top };
      return { top: b.top - box.top, bottom: b.bottom - box.top };
    });
    const from = idsNow().indexOf(id), offs = kit.listenBook();
    drag = { id, item, grip, pointerId: e.pointerId, startY: e.clientY, listTop: box.top, startTop: box.top, anchor, slots, from, index: from, offs, releaseEscape: escapeScope(doc, endDrag) };
    holdPtr(grip, e.pointerId); item.classList.add("is-lifted"); root.classList.add("is-sorting");
    offs.add(grip, "pointermove", mv => {
      if (!drag || mv.pointerId !== drag.pointerId) return;
      const off = mv.clientY - drag.listTop;
      const idx = drag.slots.findIndex(s => off < (s.top + s.bottom) / 2);
      drag.index = idx < 0 ? drag.slots.length : idx;
      drag.item.style.transform = `translateY(${Math.round(mv.clientY - drag.startY - (drag.listTop - drag.startTop))}px)`;
      if (drag.index === drag.from) line.hide();
      else line.place((drag.index < drag.slots.length ? drag.slots[drag.index].top : drag.slots.length ? drag.slots.at(-1).bottom : 0) - 1);
    });
    offs.add(grip, "pointerup", up => { if (drag && up.pointerId === drag.pointerId) { const ended = endDrag(); if (ended.index !== ended.from) void moveTo(ended.id, ended.index, null); } });
    offs.add(grip, "pointercancel", ev => { if (drag && (ev.pointerId === undefined || ev.pointerId === drag.pointerId)) endDrag(); });
    offs.add(grip, "lostpointercapture", ev => { if (drag && (ev.pointerId === undefined || ev.pointerId === drag.pointerId)) endDrag(); });
    offs.add(doc, "keydown", k => { if (drag && k.key === "Escape") { k.preventDefault(); k.stopPropagation(); endDrag(); } }, true);
    offs.add(doc, "scroll", ev => { if (drag) drag.listTop = ev?.target === root && drag.anchor ? drag.anchor.node.getBoundingClientRect().top - drag.anchor.offset : root.getBoundingClientRect().top; }, { capture: true, passive: true });
  });
  book.add(root, "click", e => {
    const ctrl = e.target?.closest?.("[data-action]"), item = ctrl?.closest?.(".orbit-ui-list-row");
    if (!ctrl || !item || !root.contains(item)) return;
    const id = item.dataset.id, r = rowOf(id), act = ctrl.dataset.action;
    if (!r) return;
    if (act === "open" && typeof r.onOpen === "function") void exec(r.openLabel || "Open", () => r.onOpen(r.id), ctrl);
    else if (act === "more") openMenu(e, ctrl, id);
    else if (act === "remove" && !ctrl.disabled) void removeRow(id, ctrl);
  });
  book.add(root, "change", e => {
    if (e.target?.dataset?.action !== "check") return;
    const r = rowOf(e.target.closest(".orbit-ui-list-row")?.dataset.id);
    if (r?.check?.onChange) void exec(r.check.actionLabel || "Change state", () => r.check.onChange(Boolean(e.target.checked)), e.target);
  });
  book.add(root, "keydown", e => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    const item = e.target?.closest?.(".orbit-ui-list-row"), r = item ? rowOf(item.dataset.id) : null;
    if (!r || r.sortable === false || !sortableNow()) return;
    e.preventDefault();
    void moveTo(item.dataset.id, idsNow().indexOf(item.dataset.id) + (e.key === "ArrowUp" ? -1 : 1), null);
  });
  book.add(root, "contextmenu", e => {
    const item = e.target?.closest?.(".orbit-ui-list-row");
    if (!item || e.target.closest?.("a, input") || !sortableNow()) return;
    const r = rowOf(item.dataset.id);
    if (!r || r.sortable === false) return;
    e.preventDefault(); openMenu(e, item.querySelector("[data-action='more']") || item, item.dataset.id);
  });
  function focus(id, action = "") {
    const node = drawn.get(String(id))?.node;
    const tEl = node && ((action && node.querySelector(`[data-action="${action}"]`)) || node.querySelector("button:not([disabled]), input:not([disabled]), [tabindex='0']"));
    if (!tEl) return false;
    tEl.focus({ preventScroll: true });
    return true;
  }
  function set(next = []) {
    if (drag) endDrag();
    clearErr();
    const active = doc.activeElement, activeRow = active?.closest?.(".orbit-ui-list-row");
    const focusId = activeRow && root.contains(activeRow) ? activeRow.dataset.id : null;
    const focusAct = focusId ? active.dataset?.action || "" : "";
    current = next.filter(r => r && r.id !== undefined && r.id !== null);
    const sort = sortableNow(), seen = new Set();
    const nodes = current.map(r => {
      const k = String(r.id); seen.add(k);
      const s = rowSig(r, sort), old = drawn.get(k);
      if (old && old.signature === s) return old.node;
      const n = buildRow(r, sort);
      old?.node.remove(); drawn.set(k, { node: n, signature: s });
      return n;
    });
    for (const [k, old] of drawn) if (!seen.has(k)) { old.node.remove(); drawn.delete(k); }
    let cursor = root.firstChild;
    for (const n of nodes) {
      while (cursor && !cursor.classList?.contains("orbit-ui-list-row")) cursor = cursor.nextSibling;
      if (cursor === n) cursor = cursor.nextSibling; else root.insertBefore(n, cursor);
    }
    emptyEl.hidden = current.length > 0 || !empty;
    if (focusId && !active.isConnected) focus(focusId, focusAct);
  }
  set(rows);
  return { el: wrap, list: root, set, focus, dropLine: line, dispose() { endDrag(); book.clear(); line.dispose(); } };
}

function panes(parent, { panes: specs = [], onResize, onToggle, className = "" } = {}) {
  const doc = reqLayers(parent);
  const root = add(parent, "div", cls("orbit-ui-panes", className));
  const book = kit.listenBook(), byId = new Map(), order = [], dividers = [];
  let drag = null;
  const folded = p => !p.open || p.empty;
  const setVal = (line, a, b) => line.setAttribute("aria-valuenow", String(Math.round((100 * a.share) / (a.share + b.share))));
  const pairOf = line => {
    const i = order.findIndex(p => p.el === line.nextSibling);
    if (i < 0) return null;
    const above = order.slice(0, i).reverse().find(p => !folded(p)), below = order.slice(i).find(p => !folded(p));
    return above && below ? { above, below } : null;
  };
  const refreshDividers = () => {
    for (const line of dividers) {
      const pair = pairOf(line);
      line.classList.toggle("is-inert", !pair); line.tabIndex = pair ? 0 : -1;
      if (pair) { line.removeAttribute("aria-hidden"); setVal(line, pair.above, pair.below); }
      else line.setAttribute("aria-hidden", "true");
    }
  };
  const render = p => {
    const f = folded(p);
    p.el.classList.toggle("is-folded", f); p.el.classList.toggle("is-empty", p.empty);
    p.el.style.flexGrow = f ? "" : String(p.share);
    p.header.setAttribute("aria-expanded", String(!f));
    p.empty ? (p.header.setAttribute("aria-disabled", "true"), p.header.tabIndex = -1) : (p.header.removeAttribute("aria-disabled"), p.header.tabIndex = 0);
  };
  const { chip, count } = require("./controls");
  for (const spec of specs) {
    const id = String(spec.id);
    if (order.length) {
      const line = add(root, "div", "orbit-ui-pane-divider");
      line.dataset.action = "divider"; line.dataset.pane = id;
      kit.setAttrs(line, { role: "separator", "aria-orientation": "horizontal", "aria-label": t("Drag to resize the sections"), "aria-valuemin": "0", "aria-valuemax": "100" });
      dividers.push(line);
    }
    const el = add(root, "section", "orbit-ui-pane"); el.dataset.pane = id;
    const bar = add(el, "div", "orbit-ui-pane-bar");
    const header = add(bar, "button", "orbit-ui-pane-header"); header.type = "button"; header.dataset.action = "pane"; header.dataset.pane = id;
    const title = spec.tone ? chip(header, { text: spec.title ?? id, tone: spec.tone, size: "s" }) : add(header, "span", "orbit-ui-pane-title", spec.title ?? id);
    title.classList.add("orbit-ui-pane-name"); title.id = nextId(doc, "pane-title");
    const counter = count(header, spec.count), actions = add(bar, "span", "orbit-ui-pane-actions");
    if (typeof spec.actions === "function") spec.actions(actions);
    const body = add(el, "div", "orbit-ui-pane-body"); body.id = nextId(doc, "pane-body");
    body.setAttribute("aria-labelledby", title.id); header.setAttribute("aria-controls", body.id);
    const pane = { id, el, bar, header, title, count: counter, actions, body, open: spec.open !== false, empty: Boolean(spec.empty), share: clampNum(Number(spec.share) || 1, 0.05, 20) };
    byId.set(id, pane); order.push(pane); render(pane);
  }
  refreshDividers();
  const commit = (a, b) => onResize?.({ [a.id]: a.share, [b.id]: b.share });
  const applyShare = (p, v) => { p.share = v; if (!folded(p)) p.el.style.flexGrow = String(v); };
  function resizeBy(st, delta) {
    const total = st.a + st.b, sum = st.sa + st.sb;
    if (!(total > 0) || !(sum > 0)) return;
    const minH = Math.min(PANE_MIN_HEIGHT_PX, total / 2);
    const h = clampNum(st.a + delta, minH, total - minH);
    const next = clampNum((sum * h) / total, 0.05, sum - 0.05);
    applyShare(st.above, next); applyShare(st.below, sum - next); setVal(st.line, st.above, st.below);
  }
  const measure = line => { const p = pairOf(line); return p ? { line, above: p.above, below: p.below, a: p.above.el.getBoundingClientRect().height, b: p.below.el.getBoundingClientRect().height, sa: p.above.share, sb: p.below.share } : null; };
  function endDrag(keep) {
    if (!drag) return;
    const e = drag; drag = null;
    e.offs.clear(); e.releaseEscape(); relPtr(e.line, e.pointerId);
    e.line.classList.remove("is-dragging"); root.classList.remove("is-resizing");
    if (keep) { commit(e.above, e.below); return; }
    applyShare(e.above, e.sa); applyShare(e.below, e.sb); setVal(e.line, e.above, e.below);
  }
  book.add(root, "click", e => {
    const h = e.target?.closest?.("[data-action='pane']");
    const p = h && root.contains(h) ? byId.get(h.dataset.pane) : null;
    if (!p || p.empty) return;
    p.open = !p.open; render(p); refreshDividers(); onToggle?.(p.id, p.open);
  });
  book.add(root, "pointerdown", e => {
    const line = e.target?.closest?.("[data-action='divider']");
    if (!line || !root.contains(line) || line.classList.contains("is-inert") || drag || !primaryPress(e)) return;
    const st = measure(line);
    if (!st) return;
    e.preventDefault();
    const offs = kit.listenBook();
    drag = { ...st, pointerId: e.pointerId, startY: e.clientY, offs, releaseEscape: escapeScope(doc, () => endDrag(false)) };
    holdPtr(line, e.pointerId); line.classList.add("is-dragging"); root.classList.add("is-resizing");
    offs.add(line, "pointermove", mv => { if (drag && mv.pointerId === drag.pointerId) resizeBy(drag, mv.clientY - drag.startY); });
    offs.add(line, "pointerup", up => { if (drag && up.pointerId === drag.pointerId) endDrag(true); });
    offs.add(line, "pointercancel", () => endDrag(false));
    offs.add(line, "lostpointercapture", () => endDrag(false));
    offs.add(doc, "keydown", k => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); endDrag(false); } }, true);
  });
  book.add(root, "keydown", e => {
    if (e.target?.dataset?.action !== "divider" || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    const st = measure(e.target);
    if (!st) return;
    e.preventDefault(); resizeBy(st, e.key === "ArrowUp" ? -PANE_STEP_PX : PANE_STEP_PX); commit(st.above, st.below);
  });
  book.add(root, "dblclick", e => {
    const line = e.target?.closest?.("[data-action='divider']"), pair = line && root.contains(line) ? pairOf(line) : null;
    if (!pair) return;
    const half = (pair.above.share + pair.below.share) / 2;
    applyShare(pair.above, half); applyShare(pair.below, half); setVal(line, pair.above, pair.below); commit(pair.above, pair.below);
  });
  const update = (id, ch) => {
    const p = byId.get(String(id));
    if (!p) return;
    if ("open" in ch) p.open = Boolean(ch.open);
    if ("empty" in ch) p.empty = Boolean(ch.empty);
    if ("share" in ch && Number.isFinite(Number(ch.share))) p.share = clampNum(Number(ch.share), 0.05, 20);
    render(p); refreshDividers();
  };
  return {
    el: root,
    pane(id) {
      const p = byId.get(String(id));
      return p ? { el: p.el, header: p.header, title: p.title, count: p.count, actions: p.actions, body: p.body, get open() { return p.open && !p.empty; }, get share() { return p.share; } } : null;
    },
    setOpen: (id, open) => update(id, { open }),
    setEmpty: (id, empty) => update(id, { empty }),
    setCount(id, val) { const p = byId.get(String(id)); if (p) { const s = val === undefined || val === null || val === false ? "" : String(val); if (p.count.textContent !== s) p.count.textContent = s; } },
    setShares(sh = {}) { for (const [id, v] of Object.entries(sh)) if (byId.has(String(id))) update(id, { share: v }); },
    dispose() { endDrag(false); book.clear(); },
  };
}

function splitView(parent, { list: listContent, detail: detailContent, breakpoint = 720, width, minWidth = SPLIT_LIST_MIN_WIDTH_PX, detailMinWidth = SPLIT_DETAIL_MIN_WIDTH_PX, persistKey = "", app, show: initialPane = "list", onMode, onResize, className = "" } = {}) {
  const doc = reqLayers(parent), win = doc.defaultView || null;
  const root = add(parent, "div", cls("orbit-ui-split", className));
  const listEl = add(root, "div", "orbit-ui-split-list");
  const divider = add(root, "div", "orbit-ui-split-divider");
  const detailEl = add(root, "div", "orbit-ui-split-detail");
  divider.dataset.action = "split-divider"; divider.tabIndex = 0; listEl.id = nextId(doc, "split-list");
  kit.setAttrs(divider, { role: "separator", "aria-orientation": "vertical", "aria-label": t("Drag to resize"), "aria-valuemin": "0", "aria-valuemax": "100", "aria-controls": listEl.id });
  fill(listEl, listContent); fill(detailEl, detailContent);
  const storeApp = app || win?.app, storeName = persistKey ? `orbit-ui-split:${persistKey}` : "";
  const stored = storeName && typeof storeApp?.loadLocalStorage === "function" ? Number(storeApp.loadLocalStorage(storeName)) : NaN;
  const defaultW = Number(width) > 0 ? Number(width) : SPLIT_LIST_WIDTH_PX;
  const book = kit.listenBook();
  let containerW = 0, listW = Math.max(minWidth, Number.isFinite(stored) && stored > 0 ? stored : defaultW), shown = initialPane === "detail" ? "detail" : "list", mode = "", drag = null, observer = null;
  const maxW = () => (containerW > 0 ? Math.max(minWidth, containerW - detailMinWidth) : Infinity);
  const fitW = v => clampNum(Number.isFinite(v) ? v : listW, minWidth, maxW());
  const paintW = v => { root.style.setProperty("--orbit-ui-split-width", `${Math.round(v)}px`); if (containerW > 0) divider.setAttribute("aria-valuenow", String(Math.round((100 * v) / containerW))); };
  const dirSign = () => (win?.getComputedStyle?.(root)?.direction === "rtl" ? -1 : 1);
  function applyMode() {
    const next = containerW > 0 && containerW < breakpoint ? shown : "split";
    if (next === mode) return;
    mode = next; root.dataset.mode = next;
    if (next === "split") root.classList.remove("is-switching");
    onMode?.(next);
  }
  function settleW(v, persist) {
    listW = fitW(v); paintW(listW);
    if (!persist) return;
    if (storeName) storeApp?.saveLocalStorage?.(storeName, Math.round(listW));
    onResize?.(listW);
  }
  function endDrag(keep) {
    if (!drag) return;
    const e = drag; drag = null;
    e.offs.clear(); e.releaseEscape(); relPtr(divider, e.pointerId);
    divider.classList.remove("is-dragging"); root.classList.remove("is-resizing");
    settleW(keep ? listW : e.startW, keep);
  }
  book.add(root, "animationend", () => root.classList.remove("is-switching"));
  book.add(divider, "pointerdown", e => {
    if (drag || mode !== "split" || !primaryPress(e)) return;
    e.preventDefault();
    const offs = kit.listenBook();
    drag = { pointerId: e.pointerId, startX: e.clientX, startW: listW, sign: dirSign(), offs, releaseEscape: escapeScope(doc, () => endDrag(false)) };
    holdPtr(divider, e.pointerId); divider.classList.add("is-dragging"); root.classList.add("is-resizing");
    offs.add(divider, "pointermove", mv => { if (drag && mv.pointerId === drag.pointerId) { listW = fitW(drag.startW + (mv.clientX - drag.startX) * drag.sign); paintW(listW); } });
    offs.add(divider, "pointerup", up => { if (drag && up.pointerId === drag.pointerId) endDrag(true); });
    offs.add(divider, "pointercancel", () => endDrag(false));
    offs.add(divider, "lostpointercapture", () => endDrag(false));
    offs.add(doc, "keydown", k => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); endDrag(false); } }, true);
  });
  book.add(divider, "keydown", e => {
    const step = { ArrowLeft: -SPLIT_STEP_PX, ArrowRight: SPLIT_STEP_PX }[e.key];
    if (step) { e.preventDefault(); settleW(listW + step * dirSign(), true); }
    else if (e.key === "Home" || (e.key === "End" && containerW > 0)) { e.preventDefault(); settleW(e.key === "Home" ? minWidth : maxW(), true); }
  });
  book.add(divider, "dblclick", () => settleW(defaultW, true));
  if (typeof win?.ResizeObserver === "function") {
    observer = new win.ResizeObserver(entries => {
      const e = entries.at(-1);
      if (!e || !root.isConnected) return;
      const box = Array.isArray(e.borderBoxSize) ? e.borderBoxSize[0] : e.borderBoxSize;
      const w = Number(box?.inlineSize ?? e.contentRect?.width);
      if (w > 0) { containerW = w; listW = fitW(listW); paintW(listW); applyMode(); }
    });
    observer.observe(root);
  }
  paintW(listW); applyMode();
  return {
    el: root, list: listEl, detail: detailEl, divider,
    get mode() { return mode; }, get width() { return listW; },
    show(which) { shown = which === "detail" ? "detail" : "list"; if (mode !== "split" && mode !== shown) root.classList.add("is-switching"); applyMode(); return mode; },
    setWidth: v => settleW(Number(v) || defaultW, false),
    dispose() { endDrag(false); book.clear(); observer?.disconnect(); observer = null; },
  };
}

module.exports = {
  DIALOG_SIZES, PANE_MIN_HEIGHT_PX, PANE_STEP_PX, SPLIT_LIST_WIDTH_PX, SPLIT_LIST_MIN_WIDTH_PX, SPLIT_DETAIL_MIN_WIDTH_PX, SPLIT_STEP_PX,
  card, dialog, section, keepFocus, props, field, formGrid, disclosure, meta, markdown, clamp, list, dropLine, panes, splitView,
};
