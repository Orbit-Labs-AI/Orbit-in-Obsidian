"use strict";

const { parseFenceOpen, isFenceClose, opensMathBlock, closesMathBlock } = require("./fences");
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

const TAG_START = /[A-Za-z/!?]/;
const INDENTED_CODE = /^(?: {4}|\t)/;
const CONTAINER_START = /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)|\[\^[^\]\n]+\]:)/;
const REFERENCE_DEFINITION = /^ {0,3}\[([^\]\n]+)\]:[ \t]*(?:<([^>\n]*)>|(\S+))/;
const REMOTE_URL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const MATH_LESS_THAN = "\\lt ";

const referenceKey = label => label.trim().replace(/\s+/g, " ").toLowerCase();

function isRemoteImageUrl(url) {
  const cleaned = String(url ?? "").trim().replace(/[\u0000- ]+/g, "");
  return REMOTE_URL.test(cleaned) && !SAFE_DATA_IMAGE.test(cleaned);
}

function closingRun(text, from, run) {
  for (let at = text.indexOf("`", from); at >= 0; at = text.indexOf("`", at)) {
    let end = at;
    while (end < text.length && text[end] === "`") end++;
    if (end - at === run) return end;
    at = end;
  }
  return -1;
}

function inlineMathEnd(text, start) {
  if (text.startsWith("$$", start)) {
    const close = text.indexOf("$$", start + 2);
    return close > start + 2 && text[close - 1] !== "\\" ? close + 2 : -1;
  }
  const first = text[start + 1];
  if (!first || /\s|\$/.test(first)) return -1;
  for (let at = start + 1; at < text.length && text[at] !== "\n"; at++) {
    if (text[at] === "\\") { at++; continue; }
    if (text[at] !== "$") continue;
    if (/\s/.test(text[at - 1]) || /\d/.test(text[at + 1] || "")) return -1;
    return at + 1;
  }
  return -1;
}

function bracketEnd(text, open) {
  let depth = 0;
  for (let at = open; at < text.length; at++) {
    if (text[at] === "\\") { at++; continue; }
    if (text[at] === "[") depth++;
    else if (text[at] === "]" && --depth === 0) return at;
    else if (text[at] === "\n" && text[at + 1] === "\n") return -1;
  }
  return -1;
}

function imageDestination(target) {
  if (target.startsWith("<")) {
    const close = target.indexOf(">");
    return close >= 0 ? target.slice(1, close) : target.slice(1);
  }
  return target.split(/\s+/)[0];
}

function remoteImageAt(text, start, remoteReferences) {
  if (text[start + 2] === "[") return null;
  const altEnd = bracketEnd(text, start + 1);
  if (altEnd < 0) return null;
  const alt = text.slice(start + 2, altEnd);
  if (text[altEnd + 1] === "(") {
    const close = text.indexOf(")", altEnd + 2);
    if (close < 0) return null;
    return isRemoteImageUrl(imageDestination(text.slice(altEnd + 2, close).trim())) ? { end: close + 1, alt } : null;
  }
  if (text[altEnd + 1] === "[") {
    const labelEnd = text.indexOf("]", altEnd + 2);
    if (labelEnd < 0) return null;
    const label = text.slice(altEnd + 2, labelEnd) || alt;
    return remoteReferences.has(referenceKey(label)) ? { end: labelEnd + 1, alt } : null;
  }
  return remoteReferences.has(referenceKey(alt)) ? { end: altEnd + 1, alt } : null;
}

function escapeInlineParagraph(text, remoteReferences) {
  if (!text.includes("<") && !text.includes("![")) return text;
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      out += text.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === "`") {
      let end = i;
      while (end < text.length && text[end] === "`") end++;
      const close = closingRun(text, end, end - i);
      out += text.slice(i, close >= 0 ? close : end);
      i = close >= 0 ? close : end;
      continue;
    }
    if (ch === "$") {
      const end = inlineMathEnd(text, i);
      if (end > 0) {
        out += text.slice(i, end).replaceAll("<", MATH_LESS_THAN);
        i = end;
        continue;
      }
    }
    if (ch === "!" && text[i + 1] === "[") {
      const image = remoteImageAt(text, i, remoteReferences);
      if (image) {
        out += image.alt;
        i = image.end;
        continue;
      }
    }
    out += ch === "<" && TAG_START.test(text[i + 1] || "") ? "&lt;" : ch;
    i++;
  }
  return out;
}

function remoteReferencesOf(lines) {
  const remote = new Set();
  let fence = null;
  for (const line of lines) {
    if (fence) { if (isFenceClose(line, fence)) fence = null; continue; }
    fence = parseFenceOpen(line);
    if (fence) continue;
    const definition = REFERENCE_DEFINITION.exec(line);
    if (definition && isRemoteImageUrl(definition[2] ?? definition[3])) remote.add(referenceKey(definition[1]));
  }
  return remote;
}

function escapeHtmlOutsideCode(markdown) {
  const text = String(markdown ?? "");
  if (!text.includes("<") && !text.includes("![")) return text;
  const parts = text.split(/(\r?\n)/);
  const remoteReferences = text.includes("![") ? remoteReferencesOf(parts.filter((_, index) => index % 2 === 0)) : new Set();
  const out = [];
  let fence = null;
  let math = false;
  let chunk = [];
  let previousBlank = true;
  let inList = false;
  let inCode = false;

  const flushChunk = () => {
    if (!chunk.length) return;
    out.push(escapeInlineParagraph(chunk.join(""), remoteReferences));
    chunk = [];
  };

  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i];
    const eol = parts[i + 1] || "";
    const blank = !line.trim();
    if (fence) {
      out.push(line, eol);
      if (isFenceClose(line, fence)) fence = null;
      previousBlank = false;
      continue;
    }
    if (math) {
      out.push(line.replaceAll("<", MATH_LESS_THAN), eol);
      if (closesMathBlock(line)) math = false;
      previousBlank = false;
      continue;
    }
    if (!blank) inCode = INDENTED_CODE.test(line) && !inList && (previousBlank || inCode);
    if (inCode && !blank) {
      flushChunk();
      out.push(line, eol);
      previousBlank = false;
      continue;
    }
    const open = blank ? null : parseFenceOpen(line);
    if (open || (!blank && opensMathBlock(line))) {
      flushChunk();
      if (open) { fence = open; out.push(line, eol); }
      else { math = true; out.push(line.replaceAll("<", MATH_LESS_THAN), eol); }
      previousBlank = false;
      continue;
    }
    if (!blank) inList = CONTAINER_START.test(line) || (inList && /^\s/.test(line));
    chunk.push(line, eol);
    if (blank) flushChunk();
    previousBlank = blank;
  }
  flushChunk();
  return out.join("");
}

const STRICT_BLOCKED_TAGS = new Set(["SVG", "MATH", "AUDIO", "VIDEO", "SOURCE", "TRACK", "PICTURE", "CANVAS", "INPUT", "BUTTON", "TEXTAREA", "SELECT", "OPTION"]);
const STRICT_REMOVED_ATTRS = new Set(["srcdoc", "formaction", "xlink:href", "action", "ping", "background", "poster", "srcset", "style"]);
const STRICT_LINK_ATTRS = new Set(["href", "data-href"]);

function urlScheme(value) {
  const cleaned = String(value ?? "").replace(/[\u0000- \u007f]+/g, "");
  if (cleaned.startsWith("//") || cleaned.startsWith("\\\\")) return "network";
  return /^([a-z][a-z0-9+.-]*):/i.exec(cleaned)?.[1].toLowerCase() || "";
}

function replaceContent(container, nodes) {
  if (typeof container.replaceChildren === "function") container.replaceChildren(...nodes);
  else {
    container.textContent = "";
    for (const node of nodes) container.appendChild?.(node);
  }
}

function sanitizeStrictNode(node, tag) {
  if (tag === "IMG" && urlScheme(node.getAttribute?.("src"))) {
    const alt = node.getAttribute?.("alt") || "";
    if (alt && node.ownerDocument?.createTextNode && node.parentNode?.insertBefore) node.parentNode.insertBefore(node.ownerDocument.createTextNode(alt), node);
    node.remove();
    return false;
  }
  for (const attr of Array.from(node.attributes || [])) {
    const name = String(attr.name || "").toLowerCase();
    if (STRICT_REMOVED_ATTRS.has(name)) node.removeAttribute(attr.name);
    else if (STRICT_LINK_ATTRS.has(name)) {
      const scheme = urlScheme(attr.value);
      if (scheme && !ALLOWED_PROTOCOLS.has(scheme)) {
        node.removeAttribute(attr.name);
        if (tag === "A") {
          node.removeAttribute("href");
          node.removeAttribute("data-href");
          node.removeAttribute("target");
          node.classList?.remove?.("external-link", "internal-link");
        }
      }
    } else if ((name === "src" || name === "data") && urlScheme(attr.value)) node.removeAttribute(attr.name);
  }
  return true;
}

function sanitizeRenderedDom(root, { extraBlockedTags = [], policy = "default" } = {}) {
  if (!root || typeof root.querySelectorAll !== "function") return root;
  const strict = policy === "strict";
  const blocked = extraBlockedTags.length || strict
    ? new Set([...BLOCKED_TAGS, ...(strict ? STRICT_BLOCKED_TAGS : []), ...extraBlockedTags.map(t => String(t).toUpperCase())])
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
    if (strict && !sanitizeStrictNode(node, tag)) continue;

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

async function renderSafeMarkdown(app, markdown, container, sourcePath = "", component = null, options = {}) {
  ensureKitStyles(container, "base");
  const source = String(markdown ?? "");
  const doc = container?.ownerDocument;
  if (!options?.extraBlockedTags?.length && typeof doc?.createElement === "function") {
    const plainParagraphs = splitPlainTextParagraphs(source);
    if (plainParagraphs) {
      replaceContent(container, plainParagraphs.map(text => {
        const paragraph = doc.createElement("p");
        paragraph.textContent = text;
        return paragraph;
      }));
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

  if (!rendered && typeof doc?.createElement === "function") {
    const paragraph = doc.createElement("p");
    paragraph.textContent = source;
    replaceContent(container, [paragraph]);
  }

  sanitizeRenderedDom(container, options);
  return container;
}

function liveMarkdown(app, owner, target, sourcePath = "", { className = "orbit-markdown-render markdown-rendered", sanitize = {} } = {}) {
  let latest = 0;
  let currentJob = null;
  let disposed = false;

  const release = component => {
    if (component && owner?.removeChild) {
      try { owner.removeChild(component); } catch { return; }
    }
  };

  const dispose = () => {
    disposed = true;
    latest++;
    release(currentJob?.component);
    currentJob = null;
  };

  async function update(text) {
    const gen = ++latest;
    release(currentJob?.component);
    const obsidian = getObsidianModule();
    const Comp = obsidian?.Component;
    const component = typeof Comp === "function" ? new Comp() : null;
    if (component && owner?.addChild) owner.addChild(component);
    const doc = target.ownerDocument || globalThis.document;
    const scratch = doc.createElement("div");
    scratch.className = className;
    currentJob = { gen, target: scratch, component };

    const source = String(text || "");
    let failed = false;
    try {
      const resolvedPath = typeof sourcePath === "function" ? sourcePath() : sourcePath;
      await renderSafeMarkdown(app, source, scratch, resolvedPath, component || owner, sanitize);
    } catch {
      failed = true;
    }

    if (disposed || gen !== latest) {
      release(component);
      return;
    }
    if (!target.className && className) target.className = className;
    if (failed) {
      replaceContent(target, []);
      target.textContent = source;
      return;
    }
    const nodes = scratch.childNodes?.length
      ? [...scratch.childNodes]
      : (scratch.children?.length ? [...scratch.children] : null);
    if (nodes) replaceContent(target, nodes);
    else {
      replaceContent(target, []);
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
  splitPlainTextParagraphs,
  BLOCKED_TAGS,
};
