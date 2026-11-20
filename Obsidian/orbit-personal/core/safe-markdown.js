"use strict";

// Shared safe Markdown renderer for Orbit Personal views (`V3-22`).
// Escapes raw HTML `<` outside protected code/math fences and inline code spans before MarkdownRenderer sees it,
// delegates rendering and DOM sanitization to orbit-core, and strips disallowed external protocols (`obsidian://`, etc.).
const { scanLineProtection } = require("../../orbit-core/markdown/fences");
const { renderSafeMarkdown } = require("../../orbit-core/markdown/safe-markdown");

const INLINE_PROTECTED = /(`+)([^`\n]*?)\1|\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g;
const URL_ATTRS = ["href", "src", "xlink:href", "action", "formaction", "poster", "data"];
const URL_SELECTOR = URL_ATTRS.map(attr => `[${attr}]`).join(",");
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

/**
 * Escapes raw `<` outside fenced code/math blocks and inline code/math spans so Obsidian never fetches or parses
 * injected HTML tags (`<img>`, `<style>`, `<iframe>`, etc.) while keeping code snippets verbatim.
 */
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

/**
 * Strips any URI attribute whose scheme is outside `http:`, `https:`, `mailto:` (or safe `IMG` data image).
 */
function stripUnsafeProtocols(root) {
  if (!root || typeof root.querySelectorAll !== "function") return root;
  for (const node of Array.from(root.querySelectorAll(URL_SELECTOR))) {
    const tag = String(node.tagName || "").toUpperCase();
    for (const attr of Array.from(node.attributes || [])) {
      const name = String(attr.name || "").toLowerCase();
      if (!URL_ATTRS.includes(name)) continue;
      if (!allowedExternalUrl(attr.value, name, tag)) node.removeAttribute(attr.name);
    }
  }
  return root;
}

/**
 * Renders Markdown safely into `container`: escapes raw HTML outside code, renders & sanitizes via `orbit-core`,
 * and strips disallowed URL schemes (`obsidian://`, etc.).
 */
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
