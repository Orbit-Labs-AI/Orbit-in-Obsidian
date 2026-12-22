"use strict";

const { t, registerCatalogs } = require("../runtime/i18n");

registerCatalogs?.([() => require("../locales/shared/drafts")]);

function showToAuthor(dialog, { actor, author = "", head = () => null }) {
  const { app: { workspace }, contentEl } = dialog;
  let account = author, hidden = null;
  const focusIn = () => { const { activeElement } = contentEl.ownerDocument; return activeElement && contentEl.contains(activeElement) ? activeElement : null; };

  const hide = () => {
    const kit = require("../ui/ui-kit"), top = head(), nodes = [...contentEl.children].filter(node => node !== top), focus = focusIn();
    const { el: note } = require("../ui/controls").banner(contentEl, {
      live: true, text: t("@{login} started this dialog. What that account typed stays here while the dialog is open, and shows again when it is signed in.", { login: account }),
    });
    const foot = kit.el(contentEl, "footer", "orbit-ui-modal-footer");
    kit.el(foot, "span", "orbit-ui-spacer");
    kit.button(foot, { label: t("Close"), variant: "quiet", onClick: () => dialog.close() });
    note.tabIndex = -1;
    if (focus) note.focus();
    for (const node of nodes) node.remove();
    hidden = { nodes, focus, cover: [note, foot] };
  };
  const show = () => {
    const { nodes, focus, cover } = hidden;
    hidden = null;
    for (const node of nodes) contentEl.appendChild(node);
    if (focus && focusIn()) focus.focus({ preventScroll: true });
    for (const node of cover) node.remove();
  };
  const look = () => {
    const now = actor();
    account ||= now || "";
    if (now && (now !== account) !== Boolean(hidden)) (hidden ? show : hide)();
    return !hidden;
  };

  look();
  const ref = workspace.on("orbit-identity:changed", look);
  return { get author() { return account; }, get away() { return Boolean(hidden); }, look, end: () => workspace.offref(ref) };
}

module.exports = { showToAuthor };
