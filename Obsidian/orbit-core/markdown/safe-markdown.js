"use strict";

/**
 * Safe Obsidian Markdown rendering and DOM sanitization (`V3-22`).
 */

const { parseFenceOpen, isFenceClose } = require("./fences");
const { ensureKitStyles } = require("../ui/kit-styles");

const BLOCKED_TAGS = new Set([
  "SCRIPT", "IFRAME", "OBJECT", "EMBED", "APPLET", "FRAME", "FRAMESET",
  "FORM", "STYLE", "LINK", "META", "BASE", "NOSCRIPT", "TEMPLATE",
]);
const URL_ATTRS = new Set(["href", "src", "xlink:href", "action", "formaction", "poster", "data", "background"]);
const ALLOWED_PROTOCOLS = new Set(["https", "http", "mailto"]);
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,[a-z0-9+/=]+$/i;
const UNSAFE_CSS = /expression\s*\(|javascript:|vbscript:|data:|@import|behavior\s*:|-moz-binding\s*:|url\s*\(/i;
const PLAIN_TEXT_DISALLOWED = /[*_~`[\]!<>#|\\$&^=%]|https?:|mailto:|obsidian:|www\./i;
const PLAIN_LINE_BLOCK_TRIGGER = /^ {4,}|\t|^ {0,3}(?:[-+](?:[ \t]|$)|-(?:[ \t]*-){2,}[ \t]*$|\d+[.)](?:[ \t]|$))/;

function getObsidianModule() {
  try {
    return require("obsidian");
  } catch {
    return null;
  }
}

function splitPlainTextParagraphs(source) {
  if (!source || PLAIN_TEXT_DISALLOWED.test(source)) return null;
  const normalized = source.includes("\r") ? source.replace(/\r\n/g, "\n") : source;
  const trimmed = normalized.trim();
  if (!trimmed) return null;
  if (!normalized.includes("\n")) {
    return PLAIN_LINE_BLOCK_TRIGGER.test(normalized) ? null : [normalized];
  }
  const paragraphs = trimmed.split(/\n{2,}/);
  for (let i = 0; i < paragraphs.length; i++) {
    const para = paragraphs[i];
    if (!para || para.includes("\n") || PLAIN_LINE_BLOCK_TRIGGER.test(para)) return null;
  }
  return paragraphs;
}

function safeUrl(value, attrName = "", tagName = "") {
  const raw = String(value ?? "").trim();
  const decoded = raw.replace(/[\u0000-\u001f\u007f\s]+/g, "");
  if (!decoded) return true;
  const upperTag = String(tagName || "").toUpperCase();
  const lowerAttr = String(attrName || "").toLowerCase();
  if ((upperTag === "IMG" || upperTag === "IMAGE") && lowerAttr === "src" && SAFE_DATA_IMAGE.test(decoded)) {
    return true;
  }
  if (decoded.startsWith("//") || decoded.startsWith("\\\\")) return false;
  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(decoded);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (!ALLOWED_PROTOCOLS.has(scheme)) return false;
    return (!lowerAttr || lowerAttr === "href") && (!upperTag || upperTag === "A" || upperTag === "AREA");
  }
  return true;
}

function escapeInlineParagraph(text) {
  if (!text.includes("<")) return text;
  if (!text.includes("`")) return text.replaceAll("<", "&lt;");
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === "`") {
      let bs = 0;
      while (i - 1 - bs >= 0 && text[i - 1 - bs] === "\\") bs++;
      let end = i;
      while (end < text.length && text[end] === "`") end++;
      const ticks = end - i;
      if (bs % 2 === 1) {
        out += text.slice(i, end);
        i = end;
        continue;
      }
      let closeAt = -1;
      let search = end;
      while (search < text.length) {
        const idx = text.indexOf("`", search);
        if (idx < 0) break;
        let cEnd = idx;
        while (cEnd < text.length && text[cEnd] === "`") cEnd++;
        if (cEnd - idx === ticks) {
          closeAt = cEnd;
          break;
        }
        search = cEnd;
      }
      if (closeAt >= 0) {
        out += text.slice(i, closeAt);
        i = closeAt;
        continue;
      }
      out += text.slice(i, end);
      i = end;
      continue;
    }
    const ch = text[i];
    out += ch === "<" ? "&lt;" : ch;
    i++;
  }
  return out;
}

/**
 * Escapes raw HTML `<` characters outside fenced code blocks and inline backtick code spans (`V3-22`).
 */
function escapeHtmlOutsideCode(markdown) {
  const text = String(markdown ?? "");
  if (!text.includes("<")) return text;
  if (!text.includes("`") && !text.includes("~")) return text.replaceAll("<", "&lt;");
  const parts = text.split(/(\r?\n)/);
  const out = [];
  let fence = null;
  let chunk = [];

  const flushChunk = () => {
    if (!chunk.length) return;
    out.push(escapeInlineParagraph(chunk.join("")));
    chunk = [];
  };

  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i];
    const eol = parts[i + 1] || "";
    if (!fence) {
      const open = parseFenceOpen(line);
      if (open) {
        flushChunk();
        fence = open;
        out.push(line, eol);
        continue;
      }
      if (!line.trim()) {
        chunk.push(line, eol);
        flushChunk();
        continue;
      }
      chunk.push(line, eol);
    } else {
      out.push(line, eol);
      if (isFenceClose(line, fence)) fence = null;
    }
  }
  flushChunk();
  return out.join("");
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

  const nodes = root.querySelectorAll("*");
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (!node || !node.parentNode) continue;
    const tag = String(node.tagName || "").toUpperCase();
    if (blocked.has(tag)) {
      node.remove();
      continue;
    }

    const rawAttrs = node.attributes;
    if (!rawAttrs) continue;
    const attrCount = typeof rawAttrs.length === "number" ? rawAttrs.length : rawAttrs.size;
    if (attrCount === 0) continue;
    const attrs = Array.from(rawAttrs);
    if (!attrs.length) continue;
    for (const attr of attrs) {
      const name = String(attr.name || "").toLowerCase();
      const val = String(attr.value || "");
      if (name.startsWith("on") || name === "srcdoc" || name === "ping") {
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
  ensureKitStyles(container, "base");
  const source = String(markdown ?? "");
  if (!component
    && !options?.extraBlockedTags?.length
    && container?.ownerDocument
    && typeof container.ownerDocument.createElement === "function"
    && typeof container.replaceChildren === "function") {
    const plainParagraphs = splitPlainTextParagraphs(source);
    if (plainParagraphs) {
      if (plainParagraphs.length === 1) {
        const p = container.ownerDocument.createElement("p");
        p.textContent = plainParagraphs[0];
        container.replaceChildren(p);
      } else {
        const nodes = new Array(plainParagraphs.length);
        for (let i = 0; i < plainParagraphs.length; i++) {
          const p = container.ownerDocument.createElement("p");
          p.textContent = plainParagraphs[i];
          nodes[i] = p;
        }
        container.replaceChildren(...nodes);
      }
      return container;
    }
  }
  const escapedSource = escapeHtmlOutsideCode(source);
  let rendered = false;
  try {
    const obsidian = getObsidianModule();
    if (typeof obsidian?.MarkdownRenderer?.render === "function") {
      await obsidian.MarkdownRenderer.render(app, escapedSource, container, String(sourcePath || ""), component);
      rendered = true;
    } else if (typeof obsidian?.MarkdownRenderer?.renderMarkdown === "function") {
      await obsidian.MarkdownRenderer.renderMarkdown(escapedSource, container, String(sourcePath || ""), component);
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
  escapeHtmlOutsideCode,
  safeUrl,
  BLOCKED_TAGS,
};
