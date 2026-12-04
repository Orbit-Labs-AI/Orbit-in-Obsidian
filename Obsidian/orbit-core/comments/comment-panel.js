"use strict";

const { t } = require("../runtime/i18n");

const POST_ERRORS = ["Identity or view changed. Recapture the passage; your text is kept.", "Enter a comment first."];

function rectOf(anchor) {
  try {
    const target = typeof anchor === "function" ? anchor() : anchor;
    if (target?.isConnected === false) return null;
    const r = target?.getBoundingClientRect ? target.getBoundingClientRect() : target;
    return r && [r.left, r.right, r.top, r.bottom].every(Number.isFinite) && r.right > r.left && r.bottom > r.top ? r : null;
  } catch { return null; }
}
function moveNode(parent, el, before = null) {
  if (!parent || !el) return el;
  try {
    if (typeof parent.moveBefore === "function" && el.isConnected && parent.isConnected && el.ownerDocument === parent.ownerDocument) { parent.moveBefore(el, before); return el; }
  } catch {}
  if (before && typeof parent.insertBefore === "function") parent.insertBefore(el, before); else parent.appendChild(el);
  return el;
}
function reveal(el) {
  for (let n = el?.parentNode; n; n = n.parentNode) if (n.tagName === "DETAILS" && !n.open) n.open = true;
}
function node(parent, tag, cls, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = t(text);
  parent.appendChild(el);
  return el;
}
const writeText = (el, text) => { const v = String(text ?? ""); if (el.textContent !== v) el.textContent = v; };
const writeAttr = (el, k, v) => { const s = String(v); if (el.getAttribute(k) !== s) el.setAttribute(k, s); };
const setLabel = (btn, text) => { const l = btn.querySelector(".orbit-ui-btn-label"); writeText(l || btn, text); };

function mountComposer(parent, { app, owner, capture, plugin, actionsClass = "", onCancel, onLive, onPosted, onLayout = () => {} }) {
  const { createLiveEditor, SUBMIT_SHORTCUT } = require("../ui/live-editor");
  const { createSender } = require("./send");
  const kit = require("../collab/ui-kit");
  const loading = () => require("../ui/loading");
  const liveMarkdown = (...a) => require("../collab/comment-render").liveMarkdown(...a);
  const path = capture.anchor.path, kept = (plugin.composeDrafts ||= new Map());
  const draftKey = typeof plugin.composeDraftKey === "function" ? plugin.composeDraftKey(capture.anchor) : path;
  let sentPreview = null, sentText = "";
  const editor = createLiveEditor(app, parent, {
    owner, value: kept.get(draftKey) || "", placeholder: t("Comment… (Markdown and math supported)"), sourcePath: path,
    className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
    onChange: text => kept.set(draftKey, text), onSubmit: () => { void sender.send(); }, onEscape: onCancel,
  });
  const sent = node(parent, "div", "orbit-comments-sent markdown-rendered"); sent.hidden = true;
  const actions = node(parent, "div", `orbit-discussion-submit ${actionsClass}`.trim());
  node(actions, "span", "orbit-discussion-hint").textContent = SUBMIT_SHORTCUT;
  const cancelBtn = kit.button(actions, { label: t("Cancel"), variant: "quiet", size: "small", onClick: onCancel });
  cancelBtn.dataset.action = "cancel";
  const postButton = kit.button(actions, { label: t("Send"), variant: "primary", size: "small", onClick: () => { void sender.send(); } });
  postButton.setAttribute("aria-label", t("Send ({shortcut})", { shortcut: SUBMIT_SHORTCUT })); postButton.dataset.action = "send";
  const error = node(parent, "p", "orbit-discussion-error"); error.setAttribute("role", "alert"); error.hidden = true;
  const sender = createSender({
    text: () => editor.getValue(), write: text => plugin.postCapture(capture, text), written: () => kept.delete(draftKey), sentNode: () => sent, live: onLive,
    shown: text => {
      error.hidden = true; parent.classList.add("is-sent"); editor.el.hidden = true; actions.hidden = true; sent.hidden = false;
      if (sentText !== text) { sentText = text; sent.replaceChildren(); sentPreview ||= liveMarkdown(app, owner, sent, path); void sentPreview.update(text); }
      loading().markPending(sent); onLayout();
    },
    posted: res => { kept.delete(draftKey); onPosted(res, sent); },
    failed: msg => {
      loading().clearMark(sent); parent.classList.remove("is-sent"); sent.hidden = true; editor.el.hidden = false; actions.hidden = false;
      error.textContent = t(POST_ERRORS.includes(msg) ? msg : "Not saved. Your draft is kept; review identity, source and thread revisions before retrying.");
      error.hidden = false; onLayout(); editor.focus?.();
    },
  });
  return { editor, sent, actions, postButton, error, sender, draftKey };
}

module.exports = { rectOf, moveNode, reveal, node, writeText, writeAttr, setLabel, mountComposer };
