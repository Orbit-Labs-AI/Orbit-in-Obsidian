"use strict";

const { unquoteFenceLine, parseFenceOpen, isFenceClose, opensMathBlock, closesMathBlock, codeSpanEnd } = require("./fences");
const ensureKitStyles = (doc, layer) => require("../ui/kit-styles-runtime").ensureKitStyles(doc, layer);

const BLOCKED_TAGS = new Set([
  "SCRIPT", "IFRAME", "OBJECT", "EMBED", "APPLET", "FRAME", "FRAMESET", "FORM", "STYLE",
  "LINK", "META", "BASE", "NOSCRIPT", "TEMPLATE", "ANIMATE", "SET", "FOREIGNOBJECT",
]);
const STRICT_BLOCKED_TAGS = new Set([...BLOCKED_TAGS, "SVG", "MATH", "AUDIO", "VIDEO", "SOURCE", "TRACK", "PICTURE", "CANVAS", "INPUT", "BUTTON", "TEXTAREA", "SELECT", "OPTION"]);
const URL_ATTRS = new Set(["href", "data-href", "src", "xlink:href", "action", "formaction", "poster", "data", "background"]);
const ALLOWED_PROTOCOLS = new Set(["https", "http", "mailto"]);
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,[a-z0-9+/=]+$/i;
const UNSAFE_CSS = /expression\s*\(|javascript:|vbscript:|data:|@import|behavior\s*:|-moz-binding\s*:|url\s*\(|image-set\s*\(|position\s*:\s*fixed/i;
const PLAIN_TEXT_DISALLOWED = /[*_~`[\]!<>#|\\$&^=%]|https?:|mailto:|obsidian:|www\./i;
const PLAIN_LINE_BLOCK_TRIGGER = /^ {4,}|\t|^ {0,3}(?:[-+](?:[ \t]|$)|-(?:[ \t]*-){2,}[ \t]*$|\d+[.)](?:[ \t]|$))/m;
const STRICT_REMOVED_ATTRS = new Set(["srcdoc", "formaction", "xlink:href", "action", "ping", "background", "poster", "srcset", "style"]);
const STRICT_LINK_ATTRS = new Set(["href", "data-href"]);
const TAG_START = /[A-Za-z/!?]/, INDENTED_CODE = /^(?: {4}|\t)/;
const CONTAINER_START = /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)|\[\^[^\]\n]+\]:)/;
const REMOTE_URL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i, MATH_LT = "\\lt ";
const NAMED_ENTITIES = Object.freeze({ colon: ":", sol: "/", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", tab: "\t", newline: "\n" });

const getObsidian = () => { try { return require("obsidian"); } catch { return null; } };
const referenceKey = label => label.trim().replace(/\s+/g, " ").toLowerCase();
const codePoint = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");

function decodeEntities(text) {
  const s = String(text ?? "");
  return !s.includes("&") ? s : s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, dec, hex, name) =>
    dec ? codePoint(Number(dec)) : hex ? codePoint(parseInt(hex, 16)) : (NAMED_ENTITIES[name.toLowerCase()] ?? m));
}
const normalizeCss = raw => String(raw ?? "").replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\\([0-9a-f]{1,6})[ \t\r\n\f]?/gi, (_, hex) => codePoint(parseInt(hex, 16))).replace(/\\([^\r\n\f0-9a-f])/gi, "$1");

function splitPlainTextParagraphs(source) {
  if (!source || PLAIN_TEXT_DISALLOWED.test(source)) return null;
  const normalized = source.includes("\r") ? source.replace(/\r\n/g, "\n") : source, trimmed = normalized.trim();
  if (!trimmed || PLAIN_LINE_BLOCK_TRIGGER.test(normalized)) return null;
  if (!normalized.includes("\n")) return [normalized];
  const paragraphs = trimmed.split(/\n{2,}/);
  return paragraphs.some(p => !p || p.includes("\n")) ? null : paragraphs;
}
function vaultMediaFilter(app) {
  let base = "";
  try {
    const probe = String(app?.vault?.adapter?.getResourcePath?.("orbit-vault-probe") || "");
    const at = probe.lastIndexOf("/orbit-vault-probe");
    if (at > 0 && /^app:\/\/[^/?#]+\//i.test(probe)) base = probe.slice(0, at + 1);
  } catch {}
  return url => {
    if (!base || typeof url !== "string" || !url.startsWith(base)) return false;
    const path = url.slice(base.length).split(/[?#]/, 1)[0];
    return Boolean(path) && !/(?:^|\/)\.\.?(?:\/|$)|%(?:2e|2f|5c|00)|[\\\u0000-\u001f\u007f]/i.test(path);
  };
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
  return ALLOWED_PROTOCOLS.has(m[1].toLowerCase()) && (!lowerAttr || lowerAttr === "href" || lowerAttr === "data-href") && (!upperTag || upperTag === "A" || upperTag === "AREA");
}
function isRemoteImageUrl(url, policy) {
  const cleaned = decodeEntities(String(url ?? "").trim()).replace(/\\([:/])/g, "$1").replace(/[\u0000- ]+/g, "");
  return (REMOTE_URL.test(cleaned) && !SAFE_DATA_IMAGE.test(cleaned)) || policy.blockImage?.(cleaned);
}
function inlineMathEnd(text, start) {
  if (text.startsWith("$$", start)) { const close = text.indexOf("$$", start + 2); return close > start + 2 && text[close - 1] !== "\\" ? close + 2 : -1; }
  const first = text[start + 1];
  if (!first || /\s|\$/.test(first)) return -1;
  for (let at = start + 1; at < text.length && text[at] !== "\n"; at++) {
    if (text[at] === "\\") { at++; continue; }
    if (text[at] === "$") return /\s/.test(text[at - 1]) || /\d/.test(text[at + 1] || "") ? -1 : at + 1;
  }
  return -1;
}
function imageBrackets(text) {
  const stack = [], ends = new Map();
  for (let at = 0; at < text.length; at++) {
    if (text[at] === "\\") { at++; continue; }
    if (text[at] === "`") { at = codeSpanEnd(text, at) - 1; continue; }
    if (text[at] === "[") stack.push(at);
    else if (text[at] === "]" && stack.length) ends.set(stack.pop(), at);
  }
  return ends;
}
function remoteDestinationEnd(text, at, inline, policy) {
  while (/\s/.test(text[at] || "")) at++;
  const angle = text[at] === "<";
  if (angle) at++;
  const from = at;
  let depth = 0;
  for (; at < text.length; at++) {
    const c = text[at];
    if (c === "\\") { at++; continue; }
    if (angle) { if (c === ">") break; continue; }
    if (/\s/.test(c) || (c === ")" && !depth)) break;
    if (c === "(") depth++;
    if (c === ")") depth--;
  }
  if (!isRemoteImageUrl(text.slice(from, at), policy)) return -1;
  if (!inline) return at;
  if (angle) at++;
  while (/\s/.test(text[at] || "")) at++;
  if (text[at] === '"' || text[at] === "'" || text[at] === "(") {
    const close = text[at] === "(" ? ")" : text[at];
    for (at++; at < text.length && text[at] !== close; at++) if (text[at] === "\\") at++;
    at++;
    while (/\s/.test(text[at] || "")) at++;
  }
  return text[at] === ")" ? at + 1 : -1;
}
function remoteImageEnd(text, start, altEnd, ends, remoteRefs, policy) {
  if (text[altEnd + 1] === "(") return remoteDestinationEnd(text, altEnd + 2, true, policy);
  if (!remoteRefs.size) return -1;
  const labelEnd = ends.get(altEnd + 1);
  const label = labelEnd && text.slice(altEnd + 2, labelEnd);
  const key = referenceKey(label || text.slice(start + 2, altEnd));
  return remoteRefs.has(key) ? (labelEnd || altEnd) + 1 : -1;
}
function escapeInlineParagraph(text, remoteRefs, policy) {
  if (!text.includes("<") && !text.includes("![")) return text;
  const ends = text.includes("![") ? imageBrackets(text) : null;
  const skip = new Map();
  let out = "", i = 0;
  while (i < text.length) {
    if (skip.has(i)) { i = skip.get(i); continue; }
    const ch = text[i];
    if (ch === "\\") { out += text.slice(i, i + 2); i += 2; continue; }
    if (ch === "`") { const end = codeSpanEnd(text, i); out += text.slice(i, end); i = end; continue; }
    if (ch === "$") { const end = inlineMathEnd(text, i); if (end > 0) { out += policy.math(text.slice(i, end)); i = end; continue; } }
    if (ch === "!" && ends?.has(i + 1)) {
      const altEnd = ends.get(i + 1);
      const end = remoteImageEnd(text, i, altEnd, ends, remoteRefs, policy);
      if (end > 0) { skip.set(altEnd, end); i += 2; continue; }
    }
    if (ch === "<" && TAG_START.test(text[i + 1] || "")) {
      const tag = policy.tag && /^<[^<>]*>/.exec(text.slice(i))?.[0];
      if (tag && !tag.includes("![")) { out += policy.tag(tag); i += tag.length; continue; }
      out += "&lt;";
    } else out += ch;
    i++;
  }
  return out;
}
function fenceTracker() {
  let fence = null;
  return line => {
    const { depth, rest } = unquoteFenceLine(line);
    if (fence && depth < fence.depth) fence = null;
    if (fence) {
      if (depth === fence.depth && isFenceClose(rest, fence)) fence = null;
      return true;
    }
    const open = parseFenceOpen(rest);
    if (!open || /^[ >]*\t/.test(line)) return false;
    fence = { ...open, depth };
    return true;
  };
}
const referenceContent = line => line.replace(/^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))+[ \t]*/, "");
function remoteReferencesOf(lines, policy) {
  const remote = new Set();
  const fenced = fenceTracker();
  for (let i = 0; i < lines.length; i++) {
    if (fenced(lines[i])) continue;
    const line = referenceContent(lines[i]);
    const def = /^ {0,3}\[((?:\\.|[^\]\\\n])+)\]:[ \t]*(.*)$/.exec(line);
    if (!def) continue;
    let rest = def[2].trim();
    if (!rest && i + 1 < lines.length) rest = referenceContent(lines[i + 1]);
    if (remoteDestinationEnd(rest, 0, false, policy) > 0) remote.add(referenceKey(def[1]));
  }
  return remote;
}
function escapeHtmlOutsideCode(markdown, policy = { math: text => text.replaceAll("<", MATH_LT) }) {
  const text = String(markdown ?? "");
  if (!text.includes("<") && !text.includes("![")) return text;
  const parts = text.split(/(\r?\n)/), remoteRefs = text.includes("![") ? remoteReferencesOf(parts.filter((_, idx) => idx % 2 === 0), policy) : new Set();
  const out = [];
  const fenced = fenceTracker();
  let math = false, chunk = [], prevBlank = true, inList = false, inCode = false;
  const flush = () => { if (chunk.length) { out.push(escapeInlineParagraph(chunk.join(""), remoteRefs, policy)); chunk = []; } };
  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i], eol = parts[i + 1] || "", blank = !line.trim();
    if (!math && fenced(line)) { flush(); out.push(line, eol); inCode = false; prevBlank = false; continue; }
    if (math) { out.push(policy.math(line), eol); if (closesMathBlock(line)) math = false; prevBlank = false; continue; }
    if (!blank) inCode = INDENTED_CODE.test(line) && !inList && (prevBlank || inCode);
    if (inCode && !blank) { flush(); out.push(line, eol); prevBlank = false; continue; }
    if (!blank && opensMathBlock(line)) {
      flush();
      math = true;
      out.push(policy.math(line), eol);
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
  return cleaned.startsWith("//") || cleaned.startsWith("\\\\") ? "network" : /^([a-z][a-z0-9+.-]*):/i.exec(cleaned)?.[1].toLowerCase() || "";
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
        if (tag === "A") {
          for (const k of ["href", "data-href", "target"]) node.removeAttribute(k);
          node.classList?.remove?.("external-link", "internal-link");
        }
      }
    } else if ((name === "src" || name === "data") && urlScheme(attr.value) && !(vaultMedia && tag === "IMG" && name === "src" && urlScheme(attr.value) === "app")) {
      node.removeAttribute(attr.name);
    }
  }
  return true;
}
function sanitizeRenderedDom(root, { extraBlockedTags = [], policy = "default", vaultMedia = false } = {}) {
  if (!root || typeof root.querySelectorAll !== "function") return root;
  const strict = policy === "strict", baseBlocked = strict ? STRICT_BLOCKED_TAGS : BLOCKED_TAGS;
  const blocked = extraBlockedTags.length ? new Set([...baseBlocked, ...extraBlockedTags.map(t => String(t).toUpperCase())]) : baseBlocked;
  for (const node of root.querySelectorAll("*")) {
    if (!node || !node.parentNode) continue;
    const tag = String(node.tagName || "").toUpperCase();
    if (blocked.has(tag)) { node.remove(); continue; }
    if (strict && !sanitizeStrictNode(node, tag, vaultMedia)) continue;
    const rawAttrs = node.attributes;
    if (!rawAttrs || (typeof rawAttrs.length === "number" ? rawAttrs.length : rawAttrs.size) === 0) continue;
    for (const attr of Array.from(rawAttrs)) {
      const name = String(attr.name || "").toLowerCase(), val = String(attr.value || "");
      if (name.startsWith("on") || name === "srcdoc" || name === "ping"
        || (name === "style" && UNSAFE_CSS.test(normalizeCss(val)))
        || (URL_ATTRS.has(name) && !safeUrl(val, name, tag, { vaultMedia }))
        || (name === "srcset" && val.split(",").map(p => p.trim().split(/\s+/)[0]).filter(Boolean).some(u => !safeUrl(u, "src", tag, { vaultMedia })))) {
        node.removeAttribute(attr.name);
      }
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
    const mr = getObsidian()?.MarkdownRenderer;
    if (typeof mr?.render === "function") { replaceContent(container, []); await mr.render(app, escaped, container, String(sourcePath || ""), component); rendered = true; }
    else if (typeof mr?.renderMarkdown === "function") { replaceContent(container, []); await mr.renderMarkdown(escaped, container, String(sourcePath || ""), component); rendered = true; }
  } catch { rendered = false; }
  if (!rendered && typeof doc?.createElement === "function") { const p = doc.createElement("p"); p.textContent = source; replaceContent(container, [p]); }
  sanitizeRenderedDom(container, options);
  return container;
}
function liveMarkdown(app, owner, target, sourcePath = "", { className = "orbit-markdown-render markdown-rendered", sanitize = {} } = {}) {
  let latest = 0, currentJob = null, disposed = false;
  const release = comp => { if (comp && owner?.removeChild) try { owner.removeChild(comp); } catch {} };
  const dispose = () => { disposed = true; latest++; release(currentJob?.component); currentJob = null; };
  async function update(text) {
    const gen = ++latest;
    release(currentJob?.component);
    const Comp = getObsidian()?.Component, comp = typeof Comp === "function" ? new Comp() : null;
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
      if (target.classList?.add) for (const c of className.split(/\s+/).filter(Boolean)) target.classList.add(c);
      else if (!target.className) target.className = className;
    }
    if (failed) { replaceContent(target, []); target.textContent = source; return; }
    const nodes = scratch.childNodes?.length ? [...scratch.childNodes] : (scratch.children?.length ? [...scratch.children] : null);
    if (nodes) replaceContent(target, nodes);
    else { replaceContent(target, []); target.textContent = scratch.textContent || ""; }
  }
  return { update, dispose };
}

module.exports = { sanitizeRenderedDom, renderSafeMarkdown, liveMarkdown, escapeHtmlOutsideCode, safeUrl, vaultMediaFilter, splitPlainTextParagraphs, BLOCKED_TAGS };
