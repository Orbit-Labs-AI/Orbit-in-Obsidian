"use strict";
const obsidian = require("obsidian");
const { t, registerCatalogs } = require("../runtime/i18n");
const kit = require("./ui-kit");

const STRUCTURES_CATALOG = () => require("../locales/shared/structures");
registerCatalogs?.([STRUCTURES_CATALOG]);

const REG_KEY = Symbol.for("orbit.structures.v1");
const DIALOG_SIZES = Object.freeze(["narrow", "default", "wide"]);
const META_BOX = ["orbit-ui-chip", "orbit-ui-kind", "orbit-ui-btn"];
const META_PLAIN = ["orbit-ui-chip", "orbit-ui-kind", "orbit-ui-meta-plain"];

const docOf = n => (n?.nodeType === 9 ? n : n?.ownerDocument || null);
const cls = (...names) => names.filter(Boolean).join(" ");
const hasAny = (n, list) => list.some(c => n?.classList?.contains(c));
const isNode = v => Boolean(v && typeof v === "object" && v.nodeType);
const DIALOG_FAILED_EVENT = "dialog.action-failed";
const nextId = (doc, k) => { const r = doc[REG_KEY] || (doc[REG_KEY] = { serial: 0 }); return `orbit-ui-${k}-${++r.serial}`; };

let stylesReady = false;
function reqLayers(parent) {
  const doc = docOf(parent);
  registerCatalogs?.([STRUCTURES_CATALOG]);
  const rt = require("./kit-styles-runtime");
  if (!stylesReady) {
    stylesReady = true;
    rt.registerKitLayer("structures", [() => require("../styles/structures.css")]);
  }
  rt.ensureKitStyles(doc, "structures");
  return doc;
}
function mk(doc, tag, className = "", text) {
  const n = doc.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined && text !== null) n.textContent = String(text);
  return n;
}
const add = (parent, tag, className = "", text) => parent.appendChild(mk(docOf(parent), tag, className, text));
const fill = (slot, content) => {
  if (content === undefined || content === null || content === false) return slot;
  if (typeof content === "function") content(slot);
  else if (isNode(content)) slot.appendChild(content);
  else slot.textContent = String(content);
  return slot;
};
const refill = (slot, content) => { slot.replaceChildren(); return fill(slot, content); };

function orderChildren(parent, nodes) {
  let cursor = parent.firstChild;
  for (const n of nodes) {
    if (cursor === n) cursor = cursor.nextSibling;
    else parent.insertBefore(n, cursor);
  }
  return cursor;
}

function meta(parent, items = [], { className = "" } = {}) {
  const doc = reqLayers(parent), line = add(parent, "div", cls("orbit-ui-meta", className));
  let drawn = [];
  const toEntry = item => {
    if (item === null || item === undefined || item === false || item === "") return null;
    if (isNode(item)) return { node: item };
    if (typeof item !== "object") return { text: String(item) };
    return isNode(item.node) ? item : item.text == null ? null : { ...item, text: String(item.text) };
  };
  function update(next = []) {
    const placed = next.map(toEntry).filter(Boolean).map((entry, i) => {
      if (entry.node) {
        if ("hidden" in entry && entry.node.hidden !== Boolean(entry.hidden)) entry.node.hidden = Boolean(entry.hidden);
        return { entry, node: entry.node, own: false, base: "" };
      }
      const prev = drawn[i], node = prev?.own ? prev.node : mk(doc, "span");
      if (node.textContent !== entry.text) node.textContent = entry.text;
      if (entry.title) node.title = String(entry.title); else if (node.title) node.removeAttribute("title");
      if (node.hidden !== Boolean(entry.hidden)) node.hidden = Boolean(entry.hidden);
      return { entry, node, own: true, base: cls(entry.plain && "orbit-ui-meta-plain", entry.className) };
    });
    let rest = orderChildren(line, placed.map(p => p.node));
    while (rest) { const n = rest.nextSibling; rest.remove(); rest = n; }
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

function dialog(host, { title = "", hero, size = "default", footer = true, status = true, className = "", primary, cancel, focus, onOpen, onClose } = {}) {
  const ownsModal = !(host?.modalEl && host?.contentEl), modal = ownsModal ? new obsidian.Modal(host) : host;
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
  function failedText(err, spec) {
    const text = require("../runtime/error-text").readableError(err, cause => {
      require("../runtime/frame").reportUncaught(docOf(modal.contentEl)?.defaultView, cause, DIALOG_FAILED_EVENT, { action: spec.action || "primary" });
    });
    if (text) return text;
    return typeof err?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,59}$/.test(err.code)
      ? t("This did not work ({code}). Orbit's diagnostics hold the details.", { code: err.code })
      : t("This did not work. Orbit's diagnostics hold the details.");
  }
  async function runPrimary(btn, spec) {
    if (pressing) return;
    pressing = true;
    const gen = openGen, open = () => gen === openGen;
    let working = "";
    handle.status?.clear?.();
    const onSlow = () => { if (open()) handle.status?.set?.((working = t("Still working. This window closes when it is done."))); };
    let res;
    try {
      const limits = { ...(Number(spec.deadlineMs) > 0 ? { deadlineMs: Number(spec.deadlineMs) } : {}), onSlow };
      res = await require("./loading").runBusy(btn, ({ signal } = {}) => spec.run?.(handle, { signal }), limits);
    } catch (err) {
      const text = failedText(err, spec);
      if (open() && handle.status) handle.status.set(text, { tone: "error" });
      else if (typeof obsidian.Notice === "function") new obsidian.Notice(text);
      return;
    } finally { pressing = false; }
    if (!open()) return;
    if (res !== false) modal.close();
    else if (working && handle.status?.el?.textContent === working) handle.status.clear();
  }
  function build() {
    if (built) return;
    built = true;
    openGen++;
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
    kit.setAttrs(modal.modalEl, { "aria-labelledby": heading.id, "aria-modal": "true" });
    if (!modal.modalEl.getAttribute("role")) modal.modalEl.setAttribute("role", "dialog");
    if (isNode(hero) || typeof hero === "function") fill(heroEl, hero);
    else if (hero != null && hero !== false && String(hero)) add(heroEl, "p", "orbit-ui-dialog-lead", hero);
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
      build();
      onOpen?.(handle);
      const target = typeof focus === "function" ? focus(handle) : focus;
      if (typeof target?.focus === "function") void Promise.resolve().then(() => { if (target.isConnected) target.focus(); });
    };
    modal.onClose = () => { try { onClose?.(handle); } finally { dispose(); built = false; modal.contentEl.replaceChildren(); } };
  } else build();
  return handle;
}

function section(parent, title = "", { className = "" } = {}) {
  const box = add(parent, "section", cls("orbit-ui-modal-section", className));
  if (title) add(box, "h3", "orbit-ui-modal-section-title", title);
  return box;
}

function props(parent, rows = [], { className = "" } = {}) {
  const doc = reqLayers(parent), list = add(parent, "dl", cls("orbit-ui-props", className)), drawn = new Map();
  const sig = row => {
    const k = typeof row.value === "function" ? "b" : isNode(row.value) ? "n" : "t";
    return JSON.stringify([row.label ?? "", k, k === "t" ? String(row.value ?? "") : "", row.sig ?? null, row.field || "",
      row.action ? [row.action.icon || "", row.action.label || "", row.action.action || ""] : null]);
  };
  function build(row, key) {
    const term = mk(doc, "dt", "", row.label ?? ""), detail = mk(doc, "dd"), v = row.value;
    term.dataset.key = detail.dataset.key = key;
    if (typeof v === "function") v(detail);
    else if (isNode(v)) detail.appendChild(v);
    else if (v != null && v !== "") detail.appendChild(mk(doc, "span", "orbit-ui-prop-text", v));
    if (row.field) detail.dataset.field = row.field;
    if (row.action) {
      const btn = kit.iconButton(detail, { icon: row.action.icon, label: row.action.label, size: "small", onClick: row.action.onClick });
      btn.classList.add("orbit-ui-prop-action");
      btn.dataset.action = row.action.action || "prop";
    }
    return { term, detail, value: v, signature: sig(row) };
  }
  function set(next = []) {
    const seen = new Set();
    const pairs = next.filter(Boolean).map((row, i) => {
      const key = String(row.key ?? row.label ?? i);
      seen.add(key);
      let e = drawn.get(key);
      const stale = !e || e.signature !== sig(row) || (typeof row.value === "function" ? row.sig == null : isNode(row.value) && e.value !== row.value);
      if (stale) { if (e) { e.term.remove(); e.detail.remove(); } e = build(row, key); drawn.set(key, e); }
      const h = Boolean(row.hidden);
      if (e.term.hidden !== h) e.term.hidden = h;
      if (e.detail.hidden !== h) e.detail.hidden = h;
      return e;
    });
    for (const [k, e] of drawn) if (!seen.has(k)) { e.term.remove(); e.detail.remove(); drawn.delete(k); }
    orderChildren(list, pairs.flatMap(e => [e.term, e.detail]));
  }
  set(rows);
  return { el: list, set, row(k) { const e = drawn.get(String(k)); return e ? { term: e.term, detail: e.detail } : null; } };
}

function disclosure(parent, { title = "", note = "", open = false, onToggle, build, className = "" } = {}) {
  reqLayers(parent);
  const root = add(parent, "details", cls("orbit-ui-section", className));
  const summary = add(root, "summary", "orbit-ui-section-header");
  const titleEl = fill(add(summary, "span", "orbit-ui-section-title"), title);
  const noteEl = add(summary, "span", "orbit-ui-section-note");
  const body = add(root, "div", "orbit-ui-section-body"), book = kit.listenBook();
  let built = false, quiet = null;
  const buildOnce = () => { if (!built && typeof build === "function") { built = true; build(body); } };
  const setNote = text => { refill(noteEl, text); noteEl.hidden = text == null || text === false || text === ""; };
  const setOpen = next => { const v = Boolean(next); if (v) buildOnce(); root.classList.remove("is-unfolding"); if (root.open !== v) { quiet = v; root.open = v; } };
  book.add(summary, "click", () => { if (!root.open) { buildOnce(); root.classList.add("is-unfolding"); } });
  book.add(root, "toggle", () => {
    if (root.open) buildOnce(); else root.classList.remove("is-unfolding");
    if (quiet !== null) { const exp = quiet; quiet = null; if (exp === root.open) return; }
    onToggle?.(root.open);
  });
  setNote(note);
  setOpen(open);
  return { el: root, summary, title: titleEl, note: noteEl, body, setOpen, setNote, setTitle: s => refill(titleEl, s), get open() { return root.open; }, get built() { return built; }, dispose: () => book.clear() };
}

module.exports = { DIALOG_SIZES, dialog, props, disclosure, meta };
