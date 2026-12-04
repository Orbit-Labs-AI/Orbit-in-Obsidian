"use strict";

const { parseFenceOpen, isFenceClose, opensMathBlock, closesMathBlock } = require("./fences");
const { ensureKitStyles } = require("../ui/kit-styles");

const BLOCKED_TAGS = new Set([
  "SCRIPT", "IFRAME", "OBJECT", "EMBED", "APPLET", "FRAME", "FRAMESET",
  "FORM", "STYLE", "LINK", "META", "BASE", "NOSCRIPT", "TEMPLATE",
  "ANIMATE", "SET", "FOREIGNOBJECT",
]);
const STRICT_BLOCKED_TAGS = new Set([...BLOCKED_TAGS, "SVG", "MATH", "AUDIO", "VIDEO", "SOURCE", "TRACK", "PICTURE", "CANVAS", "INPUT", "BUTTON", "TEXTAREA", "SELECT", "OPTION"]);
const URL_ATTRS = new Set(["href", "data-href", "src", "xlink:href", "action", "formaction", "poster", "data", "background"]);
const ALLOWED_PROTOCOLS = new Set(["https", "http", "mailto"]);
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,[a-z0-9+/=]+$/i;
const UNSAFE_CSS = /expression\s*\(|javascript:|vbscript:|data:|@import|behavior\s*:|-moz-binding\s*:|url\s*\(|image-set\s*\(|position\s*:\s*fixed/i;
const PLAIN_TEXT_DISALLOWED = /[*_~`[\]!<>#|\\$&^=%]|https?:|mailto:|obsidian:|www\./i;
const PLAIN_LINE_BLOCK_TRIGGER = /^ {4,}|\t|^ {0,3}(?:[-+](?:[ \t]|$)|-(?:[ \t]*-){2,}[ \t]*$|\d+[.)](?:[ \t]|$))/;
const STRICT_REMOVED_ATTRS = new Set(["srcdoc", "formaction", "xlink:href", "action", "ping", "background", "poster", "srcset", "style"]);
const STRICT_LINK_ATTRS = new Set(["href", "data-href"]);
const TAG_START = /[A-Za-z/!?]/;
const INDENTED_CODE = /^(?: {4}|\t)/;
const CONTAINER_START = /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)|\[\^[^\]\n]+\]:)/;
const REMOTE_URL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const MATH_LESS_THAN = "\\lt ";
const NAMED_ENTITIES = Object.freeze({ colon: ":", sol: "/", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", tab: "\t", newline: "\n" });

const getObsidianModule = () => { try { return require("obsidian"); } catch { return null; } };
const referenceKey = label => label.trim().replace(/\s+/g, " ").toLowerCase();

function decodeEntities(text) {
  if (!String(text ?? "").includes("&")) return String(text ?? "");
  return String(text).replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, dec, hex, name) => {
    if (dec) { const cp = Number(dec); return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""; }
    if (hex) { const cp = parseInt(hex, 16); return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""; }
    return NAMED_ENTITIES[name.toLowerCase()] ?? m;
  });
}

function normalizeCss(raw) {
  return String(raw ?? "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\\([0-9a-f]{1,6})[ \t\r\n\f]?/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/\\([^\r\n\f0-9a-f])/gi, "$1");
}

function escapeRawHtml(text) {
  return String(text ?? "").replace(/<(?=[A-Za-z/!?])/g, "&lt;");
}

function splitPlainTextParagraphs(source) {
  if (!source || PLAIN_TEXT_DISALLOWED.test(source)) return null;
  const normalized = source.includes("\r") ? source.replace(/\r\n/g, "\n") : source;
  const trimmed = normalized.trim();
  if (!trimmed) return null;
  if (!normalized.includes("\n")) return PLAIN_LINE_BLOCK_TRIGGER.test(normalized) ? null : [normalized];
  const paragraphs = trimmed.split(/\n{2,}/);
  for (const para of paragraphs) if (!para || para.includes("\n") || PLAIN_LINE_BLOCK_TRIGGER.test(para)) return null;
  return paragraphs;
}

function safeUrl(value, attrName = "", tagName = "", { vaultMedia = false } = {}) {
  const decoded = decodeEntities(String(value ?? "").trim()).replace(/[\u0000-\u001f\u007f\s]+/g, "");
  if (!decoded) return true;
  const upperTag = String(tagName || "").toUpperCase(), lowerAttr = String(attrName || "").toLowerCase();
  if ((upperTag === "IMG" || upperTag === "IMAGE") && lowerAttr === "src" && SAFE_DATA_IMAGE.test(decoded)) return true;
  if (vaultMedia && upperTag === "IMG" && lowerAttr === "src" && /^app:/i.test(decoded)) return true;
  if (decoded.startsWith("//") || decoded.startsWith("\\\\")) return false;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(decoded);
  if (!m) return true;
  if (!ALLOWED_PROTOCOLS.has(m[1].toLowerCase())) return false;
  return (!lowerAttr || lowerAttr === "href" || lowerAttr === "data-href") && (!upperTag || upperTag === "A" || upperTag === "AREA");
}

function isRemoteImageUrl(url) {
  const cleaned = decodeEntities(String(url ?? "").trim()).replace(/[\u0000- ]+/g, "");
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
    return /\s/.test(text[at - 1]) || /\d/.test(text[at + 1] || "") ? -1 : at + 1;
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

function remoteImageAt(text, start, remoteRefs) {
  if (text[start + 2] === "[") return null;
  const altEnd = bracketEnd(text, start + 1);
  if (altEnd < 0) return null;
  const alt = text.slice(start + 2, altEnd);
  if (text[altEnd + 1] === "(") {
    const close = text.indexOf(")", altEnd + 2);
    if (close < 0) return null;
    const rawDest = text.slice(altEnd + 2, close).trim();
    const dest = rawDest.startsWith("<") ? rawDest.slice(1, rawDest.includes(">") ? rawDest.indexOf(">") : rawDest.length) : rawDest.split(/\s+/)[0];
    return isRemoteImageUrl(dest) ? { end: close + 1, alt } : null;
  }
  if (text[altEnd + 1] === "[") {
    const labelEnd = text.indexOf("]", altEnd + 2);
    if (labelEnd < 0) return null;
    return remoteRefs.has(referenceKey(text.slice(altEnd + 2, labelEnd) || alt)) ? { end: labelEnd + 1, alt } : null;
  }
  return remoteRefs.has(referenceKey(alt)) ? { end: altEnd + 1, alt } : null;
}

function escapeInlineParagraph(text, remoteRefs) {
  if (!text.includes("<") && !text.includes("![")) return text;
  let out = "", i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") { out += text.slice(i, i + 2); i += 2; continue; }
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
      if (end > 0) { out += text.slice(i, end).replaceAll("<", MATH_LESS_THAN); i = end; continue; }
    }
    if (ch === "!" && text[i + 1] === "[") {
      const image = remoteImageAt(text, i, remoteRefs);
      if (image) { out += escapeRawHtml(image.alt); i = image.end; continue; }
    }
    out += ch === "<" && TAG_START.test(text[i + 1] || "") ? "&lt;" : ch;
    i++;
  }
  return out;
}

function remoteReferencesOf(lines) {
  const remote = new Set();
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i], line = rawLine.replace(/^(?:[ \t]{0,3}>[ \t]?)+/, "");
    if (fence) { if (isFenceClose(line, fence)) fence = null; continue; }
    fence = parseFenceOpen(line);
    if (fence) continue;
    const def = /^ {0,3}\[([^\]\n]+)\]:[ \t]*(.*)$/.exec(line);
    if (!def) continue;
    let rest = def[2].trim();
    if (!rest && i + 1 < lines.length) {
      rest = lines[i + 1].replace(/^(?:[ \t]{0,3}>[ \t]?)+/, "").trim();
    }
    const target = rest.startsWith("<") ? rest.slice(1, rest.includes(">") ? rest.indexOf(">") : rest.length) : rest.split(/\s+/)[0];
    if (target && isRemoteImageUrl(target)) remote.add(referenceKey(def[1]));
  }
  return remote;
}

function escapeHtmlOutsideCode(markdown) {
  const text = String(markdown ?? "");
  if (!text.includes("<") && !text.includes("![")) return text;
  const parts = text.split(/(\r?\n)/);
  const remoteRefs = text.includes("![") ? remoteReferencesOf(parts.filter((_, idx) => idx % 2 === 0)) : new Set();
  const out = [];
  let fence = null, math = false, chunk = [], prevBlank = true, inList = false, inCode = false;
  const flush = () => { if (chunk.length) { out.push(escapeInlineParagraph(chunk.join(""), remoteRefs)); chunk = []; } };

  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i], eol = parts[i + 1] || "", blank = !line.trim();
    if (fence) { out.push(line, eol); if (isFenceClose(line, fence)) fence = null; prevBlank = false; continue; }
    if (math) { out.push(line.replaceAll("<", MATH_LESS_THAN), eol); if (closesMathBlock(line)) math = false; prevBlank = false; continue; }
    if (!blank) inCode = INDENTED_CODE.test(line) && !inList && (prevBlank || inCode);
    if (inCode && !blank) { flush(); out.push(line, eol); prevBlank = false; continue; }
    const open = blank ? null : parseFenceOpen(line);
    if (open || (!blank && opensMathBlock(line))) {
      flush();
      if (open) { fence = open; out.push(line, eol); }
      else { math = true; out.push(line.replaceAll("<", MATH_LESS_THAN), eol); }
      prevBlank = false;
      continue;
    }
    if (!blank) inList = CONTAINER_START.test(line) || (inList && /^\s/.test(line));
    chunk.push(line, eol);
    if (blank) flush();
    prevBlank = blank;
  }
  flush();
  return out.join("");
}

function urlScheme(value) {
  const cleaned = decodeEntities(String(value ?? "")).replace(/[\u0000- \u007f]+/g, "");
  if (cleaned.startsWith("//") || cleaned.startsWith("\\\\")) return "network";
  return /^([a-z][a-z0-9+.-]*):/i.exec(cleaned)?.[1].toLowerCase() || "";
}

function replaceContent(container, nodes) {
  if (typeof container.replaceChildren === "function") container.replaceChildren(...nodes);
  else { container.textContent = ""; for (const node of nodes) container.appendChild?.(node); }
}

function sanitizeStrictNode(node, tag, vaultMedia) {
  if (tag === "IMG") {
    const scheme = urlScheme(node.getAttribute?.("src"));
    if (scheme && !(vaultMedia && scheme === "app")) {
      const alt = node.getAttribute?.("alt") || "";
      if (alt && node.ownerDocument?.createTextNode && node.parentNode?.insertBefore) node.parentNode.insertBefore(node.ownerDocument.createTextNode(alt), node);
      node.remove();
      return false;
    }
  }
  for (const attr of Array.from(node.attributes || [])) {
    const name = String(attr.name || "").toLowerCase();
    if (STRICT_REMOVED_ATTRS.has(name)) node.removeAttribute(attr.name);
    else if (STRICT_LINK_ATTRS.has(name)) {
      const scheme = urlScheme(attr.value);
      if (scheme && !ALLOWED_PROTOCOLS.has(scheme)) {
        node.removeAttribute(attr.name);
        if (tag === "A") { node.removeAttribute("href"); node.removeAttribute("data-href"); node.removeAttribute("target"); node.classList?.remove?.("external-link", "internal-link"); }
      }
    } else if ((name === "src" || name === "data") && urlScheme(attr.value) && !(vaultMedia && tag === "IMG" && name === "src" && urlScheme(attr.value) === "app")) {
      node.removeAttribute(attr.name);
    }
  }
  return true;
}

function sanitizeRenderedDom(root, { extraBlockedTags = [], policy = "default", vaultMedia = false } = {}) {
  if (!root || typeof root.querySelectorAll !== "function") return root;
  const strict = policy === "strict";
  const blocked = extraBlockedTags.length
    ? new Set([...(strict ? STRICT_BLOCKED_TAGS : BLOCKED_TAGS), ...extraBlockedTags.map(t => String(t).toUpperCase())])
    : (strict ? STRICT_BLOCKED_TAGS : BLOCKED_TAGS);

  for (const node of root.querySelectorAll("*")) {
    if (!node || !node.parentNode) continue;
    const tag = String(node.tagName || "").toUpperCase();
    if (blocked.has(tag)) { node.remove(); continue; }
    if (strict && !sanitizeStrictNode(node, tag, vaultMedia)) continue;
    const rawAttrs = node.attributes;
    if (!rawAttrs || (typeof rawAttrs.length === "number" ? rawAttrs.length : rawAttrs.size) === 0) continue;
    for (const attr of Array.from(rawAttrs)) {
      const name = String(attr.name || "").toLowerCase(), val = String(attr.value || "");
      if (name.startsWith("on") || name === "srcdoc" || name === "ping") { node.removeAttribute(attr.name); continue; }
      if (name === "style" && UNSAFE_CSS.test(normalizeCss(val))) { node.removeAttribute(attr.name); continue; }
      if (URL_ATTRS.has(name) && !safeUrl(val, name, tag, { vaultMedia })) { node.removeAttribute(attr.name); continue; }
      if (name === "srcset" && val.split(",").map(p => p.trim().split(/\s+/)[0]).filter(Boolean).some(u => !safeUrl(u, "src", tag, { vaultMedia }))) node.removeAttribute(attr.name);
    }
  }
  return root;
}

async function renderSafeMarkdown(app, markdown, container, sourcePath = "", component = null, options = {}) {
  ensureKitStyles(container, "base");
  const source = String(markdown ?? ""), doc = container?.ownerDocument;
  if (!options?.extraBlockedTags?.length && typeof doc?.createElement === "function") {
    const plain = splitPlainTextParagraphs(source);
    if (plain) {
      replaceContent(container, plain.map(text => { const p = doc.createElement("p"); p.textContent = text; return p; }));
      return container;
    }
  }
  const escaped = escapeHtmlOutsideCode(source);
  let rendered = false;
  try {
    const obs = getObsidianModule();
    if (typeof obs?.MarkdownRenderer?.render === "function") {
      replaceContent(container, []);
      await obs.MarkdownRenderer.render(app, escaped, container, String(sourcePath || ""), component);
      rendered = true;
    } else if (typeof obs?.MarkdownRenderer?.renderMarkdown === "function") {
      replaceContent(container, []);
      await obs.MarkdownRenderer.renderMarkdown(escaped, container, String(sourcePath || ""), component);
      rendered = true;
    }
  } catch { rendered = false; }
  if (!rendered && typeof doc?.createElement === "function") {
    const p = doc.createElement("p"); p.textContent = source;
    replaceContent(container, [p]);
  }
  sanitizeRenderedDom(container, options);
  return container;
}

function liveMarkdown(app, owner, target, sourcePath = "", { className = "orbit-markdown-render markdown-rendered", sanitize = {} } = {}) {
  let latest = 0, currentJob = null, disposed = false;
  const release = comp => { if (comp && owner?.removeChild) { try { owner.removeChild(comp); } catch {} } };
  const dispose = () => { disposed = true; latest++; release(currentJob?.component); currentJob = null; };
  async function update(text) {
    const gen = ++latest;
    release(currentJob?.component);
    const Comp = getObsidianModule()?.Component;
    const comp = typeof Comp === "function" ? new Comp() : null;
    if (comp && owner?.addChild) owner.addChild(comp);
    const doc = target.ownerDocument || globalThis.document, scratch = doc.createElement("div");
    scratch.className = className;
    currentJob = { gen, target: scratch, component: comp };
    const source = String(text || "");
    let failed = false;
    try { await renderSafeMarkdown(app, source, scratch, typeof sourcePath === "function" ? sourcePath() : sourcePath, comp || owner, sanitize); }
    catch { failed = true; }
    if (disposed || gen !== latest) { release(comp); return; }
    if (className) {
      if (target.classList?.add) { for (const c of className.split(/\s+/).filter(Boolean)) target.classList.add(c); }
      else if (!target.className) target.className = className;
    }
    if (failed) { replaceContent(target, []); target.textContent = source; return; }
    const nodes = scratch.childNodes?.length ? [...scratch.childNodes] : (scratch.children?.length ? [...scratch.children] : null);
    if (nodes) replaceContent(target, nodes);
    else { replaceContent(target, []); target.textContent = scratch.textContent || ""; }
  }
  return { update, dispose };
}

module.exports = { sanitizeRenderedDom, renderSafeMarkdown, liveMarkdown, escapeHtmlOutsideCode, safeUrl, splitPlainTextParagraphs, BLOCKED_TAGS };
