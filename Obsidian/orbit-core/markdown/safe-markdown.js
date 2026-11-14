"use strict";

/**
 * Safe Obsidian Markdown rendering and DOM sanitization (`V3-22`).
 */

const BLOCKED_TAGS = new Set([
  "SCRIPT", "IFRAME", "OBJECT", "EMBED", "APPLET", "FRAME", "FRAMESET",
  "FORM", "STYLE", "LINK", "META", "BASE", "NOSCRIPT", "TEMPLATE",
]);
const URL_ATTRS = new Set(["href", "src", "xlink:href", "action", "formaction", "poster", "data"]);
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,[a-z0-9+/=]+$/i;
const DANGEROUS_SCHEME = /^(?:javascript|vbscript|data):/i;
const UNSAFE_CSS = /expression\s*\(|javascript:|vbscript:|data:|@import|behavior\s*:|-moz-binding\s*:|url\s*\(/i;

function safeUrl(value, attrName, tagName) {
  const raw = String(value ?? "").trim();
  const decoded = raw.replace(/[\u0000-\u001f\u007f\s]+/g, "");
  if (tagName === "IMG" && attrName === "src" && SAFE_DATA_IMAGE.test(decoded)) return true;
  if (DANGEROUS_SCHEME.test(decoded)) return false;
  return true;
}

/**
 * Walks rendered DOM nodes and strips scripts, event handlers, unsafe URI schemes,
 * and executable CSS expressions in place (`V3-22`).
 */
function sanitizeRenderedDom(root, { extraBlockedTags = [] } = {}) {
  if (!root || typeof root.querySelectorAll !== "function") return root;
  const blocked = extraBlockedTags.length
    ? new Set([...BLOCKED_TAGS, ...extraBlockedTags.map(t => String(t).toUpperCase())])
    : BLOCKED_TAGS;

  const nodes = Array.from(root.querySelectorAll("*"));
  for (const node of nodes) {
    if (!node || !node.parentNode) continue;
    const tag = String(node.tagName || "").toUpperCase();
    if (blocked.has(tag)) {
      node.remove();
      continue;
    }

    const attrs = Array.from(node.attributes || []);
    for (const attr of attrs) {
      const name = String(attr.name || "").toLowerCase();
      const val = String(attr.value || "");
      if (name.startsWith("on") || name === "srcdoc") {
        node.removeAttribute(attr.name);
        continue;
      }
      if (name === "style" && UNSAFE_CSS.test(val)) {
        node.removeAttribute(attr.name);
        continue;
      }
      if (URL_ATTRS.has(name) && !safeUrl(val, name, tag)) {
        node.removeAttribute(attr.name);
        continue;
      }
      if (name === "srcset") {
        const candidates = val.split(",").map(part => part.trim().split(/\s+/)[0]).filter(Boolean);
        if (candidates.some(url => !safeUrl(url, "src", tag))) {
          node.removeAttribute(attr.name);
        }
      }
    }
  }
  return root;
}

/**
 * Renders Markdown via Obsidian's `MarkdownRenderer.render` and immediately sanitizes the DOM.
 */
async function renderSafeMarkdown(app, markdown, container, sourcePath = "", component = null, options = {}) {
  const source = String(markdown ?? "");
  let rendered = false;
  try {
    const obsidian = require("obsidian");
    if (typeof obsidian?.MarkdownRenderer?.render === "function") {
      await obsidian.MarkdownRenderer.render(app, source, container, String(sourcePath || ""), component);
      rendered = true;
    } else if (typeof obsidian?.MarkdownRenderer?.renderMarkdown === "function") {
      await obsidian.MarkdownRenderer.renderMarkdown(source, container, String(sourcePath || ""), component);
      rendered = true;
    }
  } catch {
    rendered = false;
  }

  if (!rendered && container?.ownerDocument) {
    const p = container.ownerDocument.createElement("p");
    p.textContent = source;
    container.replaceChildren(p);
  }

  sanitizeRenderedDom(container, options);
  return container;
}

/**
 * Renders Markdown incrementally off-DOM via `renderSafeMarkdown`, cancelling superseded jobs so
 * stale async renders never overwrite newer text (`V3-22`).
 */
function liveMarkdown(app, owner, target, sourcePath = "", { className = "orbit-markdown-render markdown-rendered", sanitize = {} } = {}) {
  let latest = 0;
  let currentJob = null;
  let disposed = false;

  const dispose = () => {
    disposed = true;
    latest++;
    if (currentJob?.component && owner?.removeChild) {
      try { owner.removeChild(currentJob.component); } catch { /* Already unloaded. */ }
    }
    currentJob = null;
  };

  async function update(text) {
    const gen = ++latest;
    const prev = currentJob;
    if (prev?.component && owner?.removeChild) {
      try { owner.removeChild(prev.component); } catch { /* Already unloaded. */ }
    }
    const obsidian = (() => { try { return require("obsidian"); } catch { return null; } })();
    const Comp = obsidian?.Component;
    const component = typeof Comp === "function" ? new Comp() : null;
    if (component && owner?.addChild) owner.addChild(component);
    const doc = target.ownerDocument || globalThis.document;
    const scratch = doc.createElement("div");
    scratch.className = className;
    const job = { gen, target: scratch, component };
    currentJob = job;

    const resolvedPath = typeof sourcePath === "function" ? sourcePath() : sourcePath;
    await renderSafeMarkdown(app, text || "", scratch, resolvedPath, component || owner, sanitize);

    if (disposed || gen !== latest) {
      if (component && owner?.removeChild) {
        try { owner.removeChild(component); } catch { /* Already unloaded. */ }
      }
      return;
    }
    if (!target.className && className) target.className = className;
    const nodes = scratch.childNodes?.length
      ? [...scratch.childNodes]
      : (scratch.children?.length ? [...scratch.children] : null);
    if (nodes) {
      if (typeof target.replaceChildren === "function") target.replaceChildren(...nodes);
      else {
        target.textContent = "";
        for (const node of nodes) target.appendChild?.(node);
      }
    } else {
      if (typeof target.replaceChildren === "function") target.replaceChildren();
      target.textContent = scratch.textContent || "";
    }
  }

  return { update, dispose };
}

module.exports = {
  sanitizeRenderedDom,
  renderSafeMarkdown,
  liveMarkdown,
  BLOCKED_TAGS,
};
