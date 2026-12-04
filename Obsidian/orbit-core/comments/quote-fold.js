"use strict";

const { t } = require("../runtime/i18n");
const { nextFrame } = require("../runtime/frame");

const liveMarkdown = (...args) => require("../collab/comment-render").liveMarkdown(...args);
const INTERACTIVE = "a, button, input, textarea, select, summary, label, [contenteditable='true'], .copy-code-button, .orbit-ui-agent-tags";
const SLACK_PX = 2;

function foldQuote(box) {
  if (!box) return null;
  if (box.orbitQuoteFold) return box.orbitQuoteFold;
  const doc = box.ownerDocument, win = doc.defaultView;
  let expanded = false, foldable = false, disposed = false, frame = null;
  box.classList.add("orbit-comments-quote-fold");
  const label = () => t(expanded ? "Fold the passage" : "Show the whole passage");
  const mark = on => {
    foldable = on;
    box.classList.toggle("is-foldable", on);
    if (on) { box.tabIndex = 0; box.setAttribute("role", "button"); box.setAttribute("aria-expanded", String(expanded)); box.title = label(); }
    else { box.removeAttribute("tabindex"); box.removeAttribute("role"); box.removeAttribute("aria-expanded"); box.removeAttribute("title"); }
  };
  const measure = () => {
    frame = null;
    if (disposed || !box.isConnected) return;
    const on = expanded || box.scrollHeight > box.clientHeight + SLACK_PX;
    if (on !== foldable) mark(on);
  };
  const schedule = () => { if (!disposed && frame === null) frame = nextFrame(win, measure); };
  const set = on => {
    expanded = Boolean(on);
    box.classList.toggle("is-expanded", expanded);
    if (foldable) { box.setAttribute("aria-expanded", String(expanded)); box.title = label(); }
    schedule();
    return expanded;
  };
  const toggle = event => {
    if (!foldable || event.target?.closest?.(INTERACTIVE)) return;
    const selection = win?.getSelection?.();
    if (event.type === "click" && selection && !selection.isCollapsed && box.contains(selection.anchorNode)) return;
    event.preventDefault(); event.stopPropagation();
    set(!expanded);
  };
  const key = event => { if (event.target === box && (event.key === "Enter" || event.key === " ")) toggle(event); };
  box.addEventListener("click", toggle);
  box.addEventListener("keydown", key);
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
    refresh: schedule,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (typeof frame === "function") frame();
      frame = null;
      mutations?.disconnect(); resize?.disconnect();
      box.removeEventListener("click", toggle); box.removeEventListener("keydown", key); box.removeEventListener("load", schedule, true);
      delete box.orbitQuoteFold;
    },
  });
  box.orbitQuoteFold = api;
  return api;
}

function renderQuote(app, owner, parent, { markdown = "", sourcePath = "", className = "" } = {}) {
  const box = parent.ownerDocument.createElement("div");
  box.className = `orbit-comments-quote-box${className ? ` ${className}` : ""}`;
  parent.appendChild(box);
  const fold = foldQuote(box), preview = liveMarkdown(app, owner, box, sourcePath);
  const update = text => Promise.resolve(preview.update(String(text ?? ""))).then(() => { fold.refresh(); return box; });
  if (owner?.register) owner.register(() => fold.dispose());
  void update(markdown);
  return { el: box, update, expand: on => fold.expand(on), dispose: () => { fold.dispose(); box.remove(); } };
}

module.exports = { foldQuote, renderQuote };
