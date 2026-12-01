"use strict";

const { scanLineProtection } = require("../../orbit-core/markdown/fences");
const { renderSafeMarkdown } = require("../../orbit-core/markdown/safe-markdown");

const INLINE_PROTECTED = /(`+)([^`\n]*?)\1|\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g;
const URL_ATTRS = ["href", "src", "xlink:href", "action", "formaction", "poster", "data"];
const HAS_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const ALLOWED_SCHEME = /^(?:https?|mailto):/i;
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,[a-z0-9+/=]+$/i;

function escapeTextSegment(text) {
  return String(text || "").replace(/</g, "&lt;");
}

function escapeUnprotectedLine(line) {
  INLINE_PROTECTED.lastIndex = 0;
  let out = "";
  let cursor = 0;
  for (let match = INLINE_PROTECTED.exec(line); match; match = INLINE_PROTECTED.exec(line)) {
    if (match.index > cursor) out += escapeTextSegment(line.slice(cursor, match.index));
    out += match[0];
    cursor = match.index + match[0].length;
  }
  if (cursor < line.length) out += escapeTextSegment(line.slice(cursor));
  return out;
}

function escapeHtmlOutsideCode(markdown) {
  const source = String(markdown ?? "");
  if (!source.includes("<")) return source;
  const lines = source.split("\n");
  const flags = scanLineProtection(lines);
  return lines.map((line, idx) => (flags[idx]?.protected ? line : escapeUnprotectedLine(line))).join("\n");
}

function allowedExternalUrl(value, attr, tagName) {
  const cleaned = String(value ?? "").trim().replace(/[\u0000-\u001f\u007f\s]+/g, "");
  if (!cleaned || !HAS_SCHEME.test(cleaned)) return true;
  if (tagName === "IMG" && attr === "src" && SAFE_DATA_IMAGE.test(cleaned)) return true;
  return ALLOWED_SCHEME.test(cleaned);
}

function stripUnsafeProtocols(root) {
  if (!root || typeof root.querySelectorAll !== "function") return root;
  for (const node of Array.from(root.querySelectorAll("*"))) {
    const tag = String(node.tagName || "").toUpperCase();
    for (const name of URL_ATTRS) {
      const value = node.getAttribute?.(name);
      if (value !== null && value !== undefined && !allowedExternalUrl(value, name, tag)) node.removeAttribute(name);
    }
  }
  return root;
}

async function renderSafePersonalMarkdown(app, markdown, container, sourcePath = "", component = null, options = {}) {
  const escaped = escapeHtmlOutsideCode(markdown);
  await renderSafeMarkdown(app, escaped, container, sourcePath, component, options);
  stripUnsafeProtocols(container);
  return container;
}

module.exports = {
  escapeHtmlOutsideCode,
  stripUnsafeProtocols,
  renderSafePersonalMarkdown,
};
