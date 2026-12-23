"use strict";

const { Notice } = require("obsidian");
const { t, registerCatalogs } = require("../runtime/i18n");
const { iconButton } = require("./ui-kit");

registerCatalogs([() => require("../locales/shared/comment-copy")]);

async function copyText(win, text) {
  try {
    await win.navigator.clipboard.writeText(text);
    new Notice(t("Copied"));
  } catch {
    new Notice(t("Could not copy the comment."));
  }
}

const copyAction = (win, text) => ({ label: t("Copy comment"), onClick: () => { void copyText(win, text); } });

function copyCommentButton(parent, textOf) {
  const label = t("Copy comment");
  const button = iconButton(parent, { icon: "copy", label, size: "small", onClick: async event => {
    event.stopPropagation();
    const text = textOf();
    if (typeof text === "string" && text.length) await copyText(parent.ownerDocument.defaultView, text);
  } });
  button.title = label;
  button.dataset.action = "copy-comment";
  return button;
}

function hasSelectedText(element) {
  const selection = element?.ownerDocument.getSelection?.();
  return Boolean(selection && !selection.isCollapsed && element.contains(selection.anchorNode) && element.contains(selection.focusNode));
}

module.exports = { copyAction, copyCommentButton, hasSelectedText };
