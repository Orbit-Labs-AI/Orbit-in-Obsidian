"use strict";
const { escapeHtmlOutsideCode, safeUrl, renderSafeMarkdown } = require("../../orbit-core/markdown/safe-markdown");
const { vaultMediaFilter } = require("../../orbit-core/markdown/vault-media");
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
async function renderSafePersonalMarkdown(app, text, target, sourcePath = "", owner = null) {
  await renderSafeMarkdown(app, text, target, sourcePath, owner, { vaultMedia: true });
  const inVault = vaultMediaFilter(app);
  for (const image of target.querySelectorAll?.("img") || []) {
    const src = image.getAttribute("src") || "";
    if (/^app:/i.test(src) && !inVault(src)) image.removeAttribute("src");
  }
  return target;
}
module.exports = { escapeHtmlOutsideCode, stripUnsafeProtocols, renderSafePersonalMarkdown };
