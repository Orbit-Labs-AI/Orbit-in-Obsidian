"use strict";

const { t } = require("../runtime/i18n");
const { nextFrame } = require("../runtime/frame");

const kit = () => require("../collab/ui-kit");
const liveMarkdown = (...args) => require("../collab/comment-render").liveMarkdown(...args);
const INTERACTIVE = "a, button, input, textarea, select, summary, label, [contenteditable='true'], .copy-code-button, .callout-fold, .orbit-ui-agent-tags";
const SLACK_PX = 2;
let serial = 0;

function foldQuote(box, { expanded: initial = false, onToggle = null } = {}) {
  if (!box) return null;
  if (box.orbitQuoteFold) return box.orbitQuoteFold;
  const doc = box.ownerDocument, win = doc.defaultView;
  let expanded = Boolean(initial), foldable = false, disposed = false, frame = null, toggleButton = null;
  box.classList.add("orbit-comments-quote-fold");
  box.classList.toggle("is-expanded", expanded);
  if (!box.id) box.id = `orbit-comments-quote-${++serial}`;
  const label = () => t(expanded ? "Fold the passage" : "Show the whole passage");
  const sync = () => {
    box.classList.toggle("is-foldable", foldable);
    if (!toggleButton) return;
    toggleButton.hidden = !foldable;
    toggleButton.setAttribute("aria-expanded", String(expanded));
    const text = toggleButton.querySelector(".orbit-ui-btn-label");
    if (text && text.textContent !== label()) text.textContent = label();
  };
  const placeToggle = () => {
    const parent = box.parentNode;
    if (toggleButton || typeof parent?.insertBefore !== "function") return;
    toggleButton = kit().button(parent, { label: label(), icon: "chevron-down", variant: "link", size: "small", onClick: event => { event.stopPropagation(); set(!expanded, true); } });
    toggleButton.classList.add("orbit-comments-quote-toggle");
    toggleButton.dataset.action = "quote-fold";
    toggleButton.setAttribute("aria-controls", box.id);
    parent.insertBefore(toggleButton, box.nextSibling);
  };
  const measure = () => {
    frame = null;
    if (disposed || !box.isConnected) return;
    const on = expanded || box.scrollHeight > box.clientHeight + SLACK_PX;
    if (on && !toggleButton) placeToggle();
    if (on !== foldable || (toggleButton && toggleButton.hidden === on)) { foldable = on; sync(); }
  };
  const schedule = () => { if (!disposed && frame === null) frame = nextFrame(win, measure); };
  const set = (on, user = false) => {
    const next = Boolean(on), changed = next !== expanded;
    expanded = next;
    box.classList.toggle("is-expanded", expanded);
    sync();
    schedule();
    if (changed) { try { onToggle?.(expanded, { user }); } catch {} }
    return expanded;
  };
  const toggle = event => {
    if (!foldable || event.target?.closest?.(INTERACTIVE)) return;
    const selection = win?.getSelection?.();
    if (selection && !selection.isCollapsed && box.contains(selection.anchorNode)) return;
    event.preventDefault(); event.stopPropagation();
    set(!expanded, true);
  };
  box.addEventListener("click", toggle);
  box.addEventListener("load", schedule, true);
  const Mutations = win?.MutationObserver, Resize = win?.ResizeObserver;
  const mutations = Mutations ? new Mutations(schedule) : null, resize = Resize ? new Resize(schedule) : null;
  mutations?.observe(box, { childList: true, subtree: true, characterData: true });
  resize?.observe(box);
  schedule();
  const api = Object.freeze({
    expand: on => set(on === undefined ? true : on),
    get expanded() { return expanded; },
    get foldable() { return foldable; },
    get toggle() { return toggleButton; },
    refresh: schedule,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (typeof frame === "function") frame();
      frame = null;
      mutations?.disconnect(); resize?.disconnect();
      box.removeEventListener("click", toggle); box.removeEventListener("load", schedule, true);
      toggleButton?.remove(); toggleButton = null;
      delete box.orbitQuoteFold;
    },
  });
  box.orbitQuoteFold = api;
  return api;
}

function quoteRenderer(app, owner, box, { sourcePath = "", markdown = "", full = "", expanded = false, onToggle = null } = {}) {
  let text = String(markdown ?? ""), whole = String(full || ""), shown = null;
  const preview = liveMarkdown(app, owner, box, sourcePath, { vaultMedia: true });
  const wanted = () => ((fold.expanded || (shown !== null && shown === whole)) && whole && whole !== text ? whole : text);
  const render = (force = false) => {
    const next = wanted();
    if (!force && next === shown) return Promise.resolve(box);
    shown = next;
    return Promise.resolve(preview.update(next)).then(() => { fold.refresh(); return box; }, () => box);
  };
  const fold = foldQuote(box, { expanded, onToggle: (on, info) => { void render(); onToggle?.(on, info); } });
  if (owner?.register) owner.register(() => fold.dispose());
  return {
    fold,
    update(nextMarkdown, nextFull = "") { text = String(nextMarkdown ?? ""); whole = String(nextFull || ""); return render(true); },
    expand: on => fold.expand(on),
    get expanded() { return fold.expanded; },
    dispose() { fold.dispose(); },
  };
}

function renderQuote(app, owner, parent, { markdown = "", full = "", sourcePath = "", className = "", expanded = false, onToggle = null } = {}) {
  const box = parent.ownerDocument.createElement("div");
  box.className = `orbit-comments-quote-box${className ? ` ${className}` : ""}`;
  parent.appendChild(box);
  const quote = quoteRenderer(app, owner, box, { sourcePath, markdown, full, expanded, onToggle });
  void quote.update(markdown, full);
  return { el: box, update: (text, fuller) => quote.update(text, fuller), expand: on => quote.expand(on), get expanded() { return quote.expanded; }, dispose: () => { quote.dispose(); box.remove(); } };
}

module.exports = { foldQuote, quoteRenderer, renderQuote };
