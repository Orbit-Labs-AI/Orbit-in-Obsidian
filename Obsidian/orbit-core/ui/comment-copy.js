"use strict";

const { Notice } = require("obsidian");
const { t, registerCatalogs } = require("../runtime/i18n");
const { iconButton } = require("./ui-kit");

registerCatalogs([() => require("../locales/shared/comment-copy")]);

function copyCommentButton(parent, textOf) {
  const label = t("Copy comment");
  const button = iconButton(parent, { icon: "copy", label, size: "small", onClick: async event => {
    event.stopPropagation();
    const text = textOf();
    if (typeof text !== "string" || !text.length) return;
    try {
      await parent.ownerDocument.defaultView.navigator.clipboard.writeText(text);
      new Notice(t("Copied"));
    } catch {
      new Notice(t("Could not copy the comment."));
    }
  } });
  button.title = label;
  button.dataset.action = "copy-comment";
  return button;
}

function hasSelectedText(element) {
  const selection = element?.ownerDocument.getSelection?.();
  return Boolean(selection && !selection.isCollapsed && element.contains(selection.anchorNode) && element.contains(selection.focusNode));
}

module.exports = { copyCommentButton, hasSelectedText };
