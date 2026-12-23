"use strict";

const { t } = require("../runtime/i18n");
const { nextFrame } = require("../runtime/frame");
const { LOAD_TIMEOUT_CODE: SEND_TIMEOUT_CODE } = require("../ui/load-state");

const kitMod = () => require("../collab/ui-kit");
const loadingMod = () => require("../ui/loading");
const liveMarkdown = (...a) => require("../collab/comment-render").liveMarkdown(...a);
const excerptMod = () => require("../collab/excerpt");

const POST_ERRORS = [
  "Identity or view changed. Recapture the passage; your text is kept.", "Enter a comment first.",
  "The passage changed while you were writing. Select it again; your text is kept.", "Save the source before capturing a comment.",
  "The page you wrote this for was moved, replaced or deleted. Nothing was sent; your text is kept.",
];
const BUTTON_BAND_PX = 24, FOLDED_QUOTE_CHARS = 4000, FULL_QUOTE_CHARS = 200000, CUT_MARK = "\n…\n";
const INTERACTIVE = "a, button, input, textarea, select, summary, label, [contenteditable='true'], .copy-code-button, .callout-fold, .orbit-ui-agent-tags";
const FOLLOW_REASONS = Object.freeze({
  E1: "Its text was removed.", E2: "Its structure was broken.", E3: "Its note was deleted.",
  replaced: "It was replaced together with the text around it.", ambiguous: "This passage appears more than once in the document.",
});
const resizeHubs = new WeakMap();
let quoteSerial = 0;

const safe = (fn, fb = null) => { try { return fn(); } catch { return fb; } };
const failedText = (app, err, action) => require("../ui/action-error").actionError(err, { app }, "comments.action-failed", action);
const noteName = path => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
const listen = (bag, target, ev, cb, opts) => { target?.addEventListener?.(ev, cb, opts); bag.push(() => target?.removeEventListener?.(ev, cb, opts)); };
const rectOf = anchor => safe(() => {
  const tgt = typeof anchor === "function" ? anchor() : anchor;
  if (tgt?.isConnected === false) return null;
  const r = tgt?.getBoundingClientRect ? tgt.getBoundingClientRect() : tgt;
  return r && [r.left, r.right, r.top, r.bottom].every(Number.isFinite) && r.right > r.left && r.bottom > r.top ? r : null;
});

function moveNode(parent, el, before = null) {
  if (!parent || !el) return el;
  const moved = safe(() => {
    if (typeof parent.moveBefore !== "function" || !el.isConnected || !parent.isConnected || el.ownerDocument !== parent.ownerDocument) return false;
    parent.moveBefore(el, before);
    return true;
  }, false);
  if (moved) return el;
  if (before && typeof parent.insertBefore === "function") parent.insertBefore(el, before);
  else parent.appendChild(el);
  return el;
}

function placeInOrder(container, nodes, editing = container.ownerDocument?.activeElement) {
  const kids = [...container.children];
  if (kids.length === nodes.length && kids.every((c, i) => c === nodes[i])) return;
  const wanted = new Set(nodes);
  for (const c of kids) if (!wanted.has(c)) c.remove();
  let before = container.firstChild;
  for (const el of nodes) {
    if (el !== before && !(editing && el.contains(editing))) moveNode(container, el, before);
    before = el.nextSibling;
  }
}

const reveal = el => { for (let n = el?.parentNode; n; n = n.parentNode) if (n.tagName === "DETAILS" && !n.open) n.open = true; };

function node(parent, tag, cls, opts) {
  const el = parent.ownerDocument.createElement(tag);
  if (cls) el.className = cls;
  if (typeof opts === "string") el.textContent = t(opts);
  else if (opts) {
    if (opts.text !== undefined) el.textContent = t(opts.text);
    if (opts.raw !== undefined) el.textContent = opts.raw;
    if (opts.hidden) el.hidden = true;
    if (opts.tabIndex !== undefined) el.tabIndex = opts.tabIndex;
    if (opts.type) el.type = opts.type;
    if (opts.title) el.title = t(opts.title);
    if (opts.act) el.dataset.action = opts.act;
    if (opts.role) el.setAttribute("role", opts.role);
    if (opts.label) el.setAttribute("aria-label", t(opts.label));
    if (opts.attrs) for (const [k, v] of Object.entries(opts.attrs)) el.setAttribute(k, String(v));
  }
  parent.appendChild(el);
  return el;
}

const writeText = (el, text) => { const v = String(text ?? ""); if (el.textContent !== v) el.textContent = v; };
const writeAttr = (el, k, v) => { const s = String(v); if (el.getAttribute(k) !== s) el.setAttribute(k, s); };
const relabel = (el, label) => writeAttr(el, "aria-label", t(label));
const setLabel = (btn, text) => { const l = btn.querySelector(".orbit-ui-btn-label"); writeText(l || btn, text); if (l) btn.classList.remove("mod-icon"); };
const tagEl = (el, cls, act) => { if (cls) el.classList.add(...cls.split(/\s+/).filter(Boolean)); if (act) el.dataset.action = act; return el; };
const iconAction = (parent, icon, label, onClick, cls = "", act = "", prevent = false) => tagEl(
  kitMod().iconButton(parent, { icon, label: t(label), size: "small", onClick: prevent ? e => { e.preventDefault(); onClick(e); } : onClick }),
  cls, act,
);
const kitBtn = (parent, opts, cls = "", act = "") => tagEl(kitMod().button(parent, opts), cls, act);

const buttonsShown = ({ mode = "", folded = false, handedOff = false } = {}) => mode === "compact" || Boolean(folded) || Boolean(handedOff);
const nearButtons = (pt, rects, band = BUTTON_BAND_PX) => Boolean(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y))
  && (rects || []).some(r => Boolean(r) && r.width > 0 && r.height > 0 && pt.x >= r.left - band && pt.x <= r.right + band && pt.y >= r.top - band && pt.y <= r.bottom + band);
const edgeUnfolds = ({ foldable = true, handedOff = false, gliding = false, nearButtons: near = false } = {}) => Boolean(foldable) && !handedOff && !gliding && !near;
const commentsButtonAction = ({ mode = "", commentable = true, handedOff = false } = {}) => (mode === "compact" || commentable === false || handedOff ? "sidebar" : "margin");

function createSender({ text, write, written = () => {}, shown, posted, failed, lost = () => {}, sentNode, live }) {
  let attempt = null, sending = false;
  const start = body => {
    const cur = { text: body, done: Promise.resolve().then(() => write(body)) };
    cur.ended = cur.done.then(res => { written(res); return () => (live() ? posted(res) : undefined); }, err => () => (live() ? failed(err instanceof Error ? err.message : "") : lost()))
      .then(tell => { if (attempt === cur) attempt = null; tell(); });
    return cur;
  };
  async function send() {
    if (sending || !live()) return;
    const body = attempt ? attempt.text : text();
    if (!attempt && !String(body || "").trim()) return failed("Enter a comment first.");
    sending = true;
    shown(body);
    const cur = attempt ||= start(body);
    try { await loadingMod().runBusy(null, () => cur.ended); }
    catch (err) { if (err?.code === SEND_TIMEOUT_CODE && attempt === cur && live()) loadingMod().markFailed(sentNode(), { message: t("Not saved."), retry: () => send() }); }
    finally { sending = false; }
  }
  return { send, get busy() { return sending || Boolean(attempt); } };
}

function mountComposer(parent, { app, owner, capture, plugin, actionsClass = "", onCancel, onLive, onPosted, onLayout = () => {} }) {
  const { createLiveEditor, SUBMIT_SHORTCUT } = require("../ui/live-editor"), kept = plugin.composeDrafts, path = () => capture.file?.path || capture.anchor.path;
  if (!capture.draft) Object.assign(capture, kept.open(capture));
  const { draft, spot } = capture;
  const keep = (text, now) => {
    draft.text = text;
    draft.notice?.close();
    kept.keep(draft, spot, now);
  };
  let sentPreview = null, sentText = "";
  draft.notice?.close();
  const doubt = capture.stray ? "You wrote this text for a page that had this name before. Check it before you send it." : capture.lost ? "You wrote this text for a passage that is no longer in the note." : "";
  if (doubt) node(parent, "p", "orbit-comments-follow-line", { text: doubt, role: "status" });
  const editor = createLiveEditor(app, parent, {
    owner, value: draft.text, placeholder: t("Comment… (Markdown and math supported)"), sourcePath: path,
    className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
    onChange: keep, onSubmit: () => { void sender.send(); }, onEscape: onCancel,
  });
  const sent = node(parent, "div", "orbit-comments-sent markdown-rendered", { hidden: true });
  const actions = node(parent, "div", `orbit-discussion-submit ${actionsClass}`.trim());
  node(actions, "span", "orbit-discussion-hint", { raw: SUBMIT_SHORTCUT });
  kitBtn(actions, { label: t("Cancel"), variant: "quiet", size: "small", onClick: onCancel }, "", "cancel");
  const postButton = kitBtn(actions, { label: t("Send"), variant: "primary", size: "small", onClick: () => { void sender.send(); } }, "", "send");
  postButton.setAttribute("aria-label", t("Send ({shortcut})", { shortcut: SUBMIT_SHORTCUT }));
  const error = node(parent, "p", "orbit-discussion-error", { role: "alert", hidden: true });
  const sender = createSender({
    text: () => editor.getValue(), sentNode: () => sent, live: onLive,
    write: async text => {
      draft.sending = true;
      keep(text, true);
      try { return await plugin.postCapture(capture, text); } finally { draft.sending = false; }
    },
    written: () => kept.drop(draft), lost: () => plugin.commentUnsent(capture),
    shown: text => {
      error.hidden = true;
      parent.classList.add("is-sent");
      editor.el.hidden = actions.hidden = true;
      sent.hidden = false;
      if (sentText !== text) { sentText = text; sent.replaceChildren(); sentPreview ||= liveMarkdown(app, owner, sent, path); void sentPreview.update(text); }
      loadingMod().markPending(sent);
      onLayout();
    },
    posted: res => onPosted(res, sent),
    failed: msg => {
      loadingMod().clearMark(sent);
      parent.classList.remove("is-sent");
      sent.hidden = true;
      editor.el.hidden = actions.hidden = false;
      error.textContent = t(POST_ERRORS.includes(msg) ? msg : "Not saved. Your draft is kept; review identity, source and thread revisions before retrying.");
      error.hidden = false;
      onLayout();
      if (parent.getClientRects && !parent.getClientRects().length) plugin.commentUnsent(capture);
      else editor.focus?.();
    },
  });
  return { editor, sent, actions, postButton, error, sender };
}

function sameQuote(slice, quote) {
  if (typeof slice !== "string" || typeof quote !== "string" || !quote) return false;
  if (slice === quote) return true;
  const cut = quote.indexOf(CUT_MARK);
  if (cut <= 0 || cut !== quote.lastIndexOf(CUT_MARK) || slice.length <= quote.length) return false;
  const head = quote.slice(0, cut), tail = quote.slice(cut + CUT_MARK.length);
  return tail.length > 0 && slice.length > head.length + tail.length && slice.startsWith(head) && slice.endsWith(tail);
}

function markdownOf(text, from, to) {
  const { quoteMarkdown } = excerptMod(), full = quoteMarkdown(text, from, to, { maxChars: FULL_QUOTE_CHARS });
  return full.length <= FOLDED_QUOTE_CHARS ? { markdown: full, full: "" } : { markdown: quoteMarkdown(text, from, to, { maxChars: FOLDED_QUOTE_CHARS }), full };
}

function pickQuote(text, range, fallback, source) {
  if (text !== null && range && Number.isInteger(range.from) && Number.isInteger(range.to)
    && range.from >= 0 && range.to > range.from && range.to <= text.length && (!range.match || sameQuote(text.slice(range.from, range.to), range.match))) {
    const found = markdownOf(text, range.from, range.to);
    if (found.markdown.trim()) return { ...found, source: "note" };
  }
  const found = markdownOf(fallback, 0, fallback.length);
  return { markdown: found.markdown.trim() ? found.markdown : fallback, full: found.full, source };
}

function threadQuote(anchor, noteText = null) {
  const shown = anchor?.quote || anchor?.original || "";
  if (!anchor || anchor.mode === "document" || !shown) return { markdown: "", full: "", source: "none" };
  const text = typeof noteText === "string" ? excerptMod().normalize(noteText) : null;
  return pickQuote(text, anchor.quote ? { from: anchor.from, to: anchor.to, match: anchor.quote } : null, shown, anchor.quote ? "quote" : "original");
}

function anchorQuote(anchor, snapshot = null, location = null) {
  if (anchor?.kind !== "range" || typeof anchor.quote !== "string" || !anchor.quote) return { markdown: "", full: "", source: "none" };
  const text = typeof snapshot?.text === "string" ? excerptMod().normalize(snapshot.text) : null;
  const range = location?.status === "attached" && snapshot?.hash && snapshot.hash === location.documentHash
    ? { from: location.from, to: location.to } : snapshot?.hash === anchor.documentHash ? { from: anchor.from, to: anchor.to, match: anchor.quote } : null;
  return pickQuote(text, range, anchor.quote, "quote");
}

function observeResize(win, el, cb) {
  if (!win?.ResizeObserver) return () => {};
  let hub = resizeHubs.get(win);
  if (!hub) {
    const callbacks = new WeakMap();
    resizeHubs.set(win, (hub = { observer: new win.ResizeObserver(entries => { for (const e of entries) callbacks.get(e.target)?.(); }), callbacks }));
  }
  hub.callbacks.set(el, cb);
  hub.observer.observe(el);
  return () => { hub.callbacks.delete(el); safe(() => hub.observer.unobserve(el)); };
}

function foldQuote(box, { expanded: initial = false, onToggle = null } = {}) {
  if (!box) return null;
  if (box.orbitQuoteFold) return box.orbitQuoteFold;
  const win = box.ownerDocument.defaultView;
  let expanded = Boolean(initial), foldable = false, disposed = false, frame = null, toggleButton = null;
  box.classList.add("orbit-comments-quote-fold");
  box.classList.toggle("is-expanded", expanded);
  box.id ||= `orbit-comments-quote-${++quoteSerial}`;
  const label = () => t(expanded ? "Fold the passage" : "Show the whole passage");
  const sync = () => {
    box.classList.toggle("is-foldable", foldable);
    if (!toggleButton) return;
    toggleButton.hidden = !foldable;
    toggleButton.setAttribute("aria-expanded", String(expanded));
    setLabel(toggleButton, label());
  };
  const placeToggle = () => {
    const parent = box.parentNode;
    if (toggleButton || typeof parent?.insertBefore !== "function") return;
    toggleButton = kitBtn(parent, { label: label(), icon: "chevron-down", variant: "link", size: "small", onClick: e => { e.stopPropagation(); set(!expanded, true); } }, "orbit-comments-quote-toggle", "quote-fold");
    toggleButton.setAttribute("aria-controls", box.id);
    parent.insertBefore(toggleButton, box.nextSibling);
  };
  const measure = () => {
    frame = null;
    if (disposed || !box.isConnected) return;
    const on = expanded || box.scrollHeight > box.clientHeight + 2;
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
    if (changed) safe(() => onToggle?.(expanded, { user }));
    return expanded;
  };
  const onClick = e => {
    if (!foldable || e.target?.closest?.(INTERACTIVE)) return;
    const sel = win?.getSelection?.();
    if (sel && !sel.isCollapsed && box.contains(sel.anchorNode)) return;
    e.preventDefault();
    e.stopPropagation();
    set(!expanded, true);
  };
  box.addEventListener("click", onClick);
  box.addEventListener("load", schedule, true);
  const stopResize = observeResize(win, box, schedule);
  schedule();
  return (box.orbitQuoteFold = Object.freeze({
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
      stopResize();
      box.removeEventListener("click", onClick);
      box.removeEventListener("load", schedule, true);
      toggleButton?.remove();
      toggleButton = null;
      delete box.orbitQuoteFold;
    },
  }));
}

function quoteRenderer(app, owner, box, { sourcePath = "", markdown = "", full = "", expanded = false, onToggle = null } = {}) {
  let text = String(markdown ?? ""), whole = String(full || ""), shown = null;
  const preview = liveMarkdown(app, owner, box, sourcePath, { vaultMedia: true });
  const wanted = () => ((fold.expanded || (shown !== null && shown === whole && whole.length <= FOLDED_QUOTE_CHARS)) && whole && whole !== text ? whole : text);
  const render = (force = false) => {
    const next = wanted();
    if (!force && next === shown) return Promise.resolve(box);
    shown = next;
    return Promise.resolve(preview.update(next)).then(() => { fold.refresh(); return box; }, () => box);
  };
  const fold = foldQuote(box, { expanded, onToggle: (on, info) => { void render(); onToggle?.(on, info); } });
  const dispose = () => { fold.dispose(); preview.dispose(); };
  owner?.register?.(dispose);
  return { fold, update(md, nextFull = "") { text = String(md ?? ""); whole = String(nextFull || ""); return render(true); }, expand: on => fold.expand(on), get expanded() { return fold.expanded; }, dispose };
}

function followStatus(follow) {
  if (!follow) return null;
  if (follow.state === "ended") {
    const version = String(follow.endedAt || "").slice(0, 8) || "?", key = follow.rule === "E1" && Object.hasOwn(FOLLOW_REASONS, follow.reason) ? follow.reason : follow.rule;
    return { tone: "orange", label: "Following ended", detail: t("Following ended at version {version}. {reason}", { version, reason: t(FOLLOW_REASONS[key] || FOLLOW_REASONS.E1) }) };
  }
  if (follow.state === "followed" && follow.changed) {
    const version = String(follow.since || "").slice(0, 8) || "?";
    return {
      tone: "yellow", label: "Changed since the comment",
      detail: follow.widened
        ? t("The selected text was rewritten, so the comment now covers its whole block. Followed since version {version}.", { version })
        : t("Followed through the note's history since version {version}.", { version }),
    };
  }
  return null;
}

function renderPassageChanges(parent, { before = "", after = "", ended = false } = {}) {
  const { wordRanges } = require("../ui/diff"), doc = parent.ownerDocument, box = node(parent, "div", "orbit-comments-passage-changes"), { removed, added } = wordRanges(before, after);
  for (const [label, raw, ranges, tag] of [["At the comment", before, removed, "del"], [ended ? "Last followed" : "Now", after, added, "ins"]]) {
    const row = node(box, "div", "orbit-comments-passage-version");
    node(row, "span", "orbit-comments-passage-label", label);
    const body = node(row, "span", "orbit-comments-passage-text"), text = String(raw || "");
    let at = 0;
    for (const [from, to] of ranges) {
      if (from > at) body.appendChild(doc.createTextNode(text.slice(at, from)));
      node(body, tag, "", { raw: text.slice(from, to) });
      at = to;
    }
    if (at < text.length) body.appendChild(doc.createTextNode(text.slice(at)));
  }
  return box;
}

module.exports = {
  safe, failedText, noteName, listen, rectOf, moveNode, placeInOrder, reveal, node, writeText, writeAttr, relabel, setLabel, iconAction, kitBtn,
  mountComposer, createSender, SEND_TIMEOUT_CODE,
  BUTTON_BAND_PX, buttonsShown, nearButtons, edgeUnfolds, commentsButtonAction,
  FOLDED_QUOTE_CHARS, FULL_QUOTE_CHARS, sameQuote, threadQuote, anchorQuote,
  foldQuote, quoteRenderer, followStatus, renderPassageChanges,
};
