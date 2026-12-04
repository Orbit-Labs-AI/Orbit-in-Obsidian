"use strict";
const { escapeHtmlOutsideCode, safeUrl, renderSafeMarkdown } = require("../../orbit-core/markdown/safe-markdown");
const URL_ATTRS = ["href", "src", "xlink:href", "action", "formaction", "poster", "data"];
function stripUnsafeProtocols(root) {
  if (!root || typeof root.querySelectorAll !== "function") return root;
  for (const node of Array.from(root.querySelectorAll("*"))) {
    const tag = String(node.tagName || "").toUpperCase();
    for (const name of URL_ATTRS) {
      const value = node.getAttribute?.(name);
      if (value !== null && value !== undefined && !safeUrl(value, name, tag)) node.removeAttribute(name);
    }
  }
  return root;
}
module.exports = { escapeHtmlOutsideCode, stripUnsafeProtocols, renderSafePersonalMarkdown: renderSafeMarkdown };
