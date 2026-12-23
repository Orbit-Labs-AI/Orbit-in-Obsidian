"use strict";

const { codeSpanEnd } = require("./fences");
const { codeLines } = require("./code-lines");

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
const TAG_START = /[A-Za-z/!?]/, MATH_LT = "\\lt ";
const BREAK = "\u2060", TAG_OR_IMAGE = /<(?=[a-z/!?])|!(?=\[)/gi, BREAK_IN_LINK = /(?<=!)(?:\u2060|%E2%81%A0)(?=\[|%5B)/gi;
const EMBED = /!\[\[(?:(?!\[\[|\]\]|!\[)[^<\n\r\u2028\u2029])+\]\]/y;
const CONTAINERS = /^(?:[ \t>]|(?:[-*+]|\d+[.)])(?=[ \t])|\[[^\]\n]\](?=[ \t])|\[[\^!][^\]\n]*\][:+-]?)*/;
const REFERENCE = /\[((?:\\[^]|[^\[\]\\])+)\]:\s*(?:<([^>\[\]]*)>|([^\s\[\]]+))/g;
const ITEM_OR_HEADING = /^[ \t>]*(?:[-*+]|\d+[.)]|#{1,6})(?:[ \t]|$)/, HEADING = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*#{1,6}(?:[ \t]|$)/;
const NAMED_ENTITIES = Object.freeze({ colon: ":", sol: "/", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", tab: "\t", newline: "\n" });

const getObsidian = () => { try { return require("obsidian"); } catch { return null; } };
const referenceKey = label => label.replace(/\s+/g, " ").trim().toLowerCase().toUpperCase();
const startsTagOrImage = (last, next) => last === "!" ? next === "[" : last === "<" && TAG_START.test(next);
const keptApart = text => text.replace(TAG_OR_IMAGE, found => found + BREAK);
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
function leavesVault(url, policy) {
  const address = decodeEntities(url).replace(/\\([!-/:-@[-`{-~])/g, "$1").replace(/[\u0000- ]+/g, "");
  return Boolean((/:|^[\\/]{2}/.test(address) && !SAFE_DATA_IMAGE.test(address)) || policy.blockImage?.(address));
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
    if (text[at] === "[") stack.push(at);
    else if (text[at] === "]" && stack.length) ends.set(stack.pop(), at);
  }
  return ends;
}
function destinationAt(text, at, unclosed) {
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
  const url = text.slice(from, at);
  if (angle) at++;
  while (/\s/.test(text[at] || "")) at++;
  if (text[at] === '"' || text[at] === "'" || text[at] === "(") {
    const close = text[at] === "(" ? ")" : text[at];
    if (unclosed.has(close)) return { url, end: -1 };
    for (at++; at < text.length && text[at] !== close; at++) if (text[at] === "\\") at++;
    if (at >= text.length) unclosed.add(close);
    at++;
    while (/\s/.test(text[at] || "")) at++;
  }
  return { url, end: text[at] === ")" ? at + 1 : -1 };
}
function readImage(text, start, ends, references, policy, unclosed) {
  const altEnd = ends.get(start + 1), key = (from, to) => referenceKey(text.slice(from, to));
  if (altEnd !== undefined) {
    const alt = key(start + 2, altEnd), { url, end } = text[altEnd + 1] === "(" ? destinationAt(text, altEnd + 2, unclosed) : { end: -1 };
    if (end > 0 && leavesVault(url, policy)) return { altEnd, end };
    const labelEnd = text[altEnd + 1] === "[" ? ends.get(altEnd + 1) : undefined;
    const name = end < 0 && labelEnd && key(altEnd + 2, labelEnd) || alt;
    if (end < 0 && references.get(name)) return { altEnd, end: (labelEnd || altEnd) + 1 };
    if (!references.get(alt) && (end > 0 || references.has(name))) return { local: true };
  }
  EMBED.lastIndex = start;
  return { local: EMBED.test(text) };
}
function escapeInlineParagraph(text, references, policy) {
  if (!text.includes("<") && !text.includes("![")) return text;
  const ends = text.includes("![") ? imageBrackets(text) : null;
  const skip = new Map(), unclosed = new Set();
  let out = "", last = "", i = 0;
  const add = piece => {
    if (!piece) return;
    out += (startsTagOrImage(last, piece[0]) ? BREAK : "") + piece;
    last = piece.at(-1);
  };
  while (i < text.length) {
    if (skip.has(i)) { add(BREAK); i = skip.get(i); continue; }
    const ch = text[i];
    if (ch === "\\") { add(text.slice(i, i + 2)); i += 2; continue; }
    if (ch === "`") { const end = codeSpanEnd(text, i); add(keptApart(text.slice(i, end))); i = end; continue; }
    if (ch === "$") { const end = inlineMathEnd(text, i); if (end > 0) { add(keptApart(policy.math(text.slice(i, end)))); i = end; continue; } }
    if (ch === "!" && text[i + 1] === "[") {
      const { altEnd, end, local } = readImage(text, i, ends, references, policy, unclosed);
      if (end) skip.set(altEnd, end);
      add(end ? BREAK : local ? "![" : "!");
      i += end || local ? 2 : 1;
      continue;
    }
    if (ch === "<" && TAG_START.test(text[i + 1] || "")) {
      const tag = policy.tag && /^<[^<>]*>/.exec(text.slice(i))?.[0];
      if (tag && !tag.includes("![")) { add(policy.tag(tag)); i += tag.length; continue; }
      add("&lt;");
    } else add(ch);
    i++;
  }
  return out;
}
function referencesOf(lines, kinds, policy) {
  const references = new Map(), text = lines.map((line, i) => kinds[i] === "kept" ? "" : line.replace(CONTAINERS, "")).join("\n");
  for (const [, label, angle, plain] of text.matchAll(REFERENCE)) {
    const key = referenceKey(label);
    references.set(key, Boolean(references.get(key)) || leavesVault(angle ?? plain, policy));
  }
  return references;
}
function readLines(text) {
  const parts = text.split(/(\r\n|\n|\r)/), lines = parts.filter((_, index) => index % 2 === 0), kinds = codeLines(lines);
  return { parts, lines, kinds, kept: lines.filter((_, index) => kinds[index] === "kept").join("\n") };
}
function escapeLines({ parts, lines, kinds }, policy) {
  const references = referencesOf(lines, kinds, policy), out = [];
  let chunk = [], quoted = 0;
  const flush = () => { if (chunk.length) { out.push(escapeInlineParagraph(chunk.join(""), references, policy)); chunk = []; } };
  lines.forEach((line, index) => {
    const eol = parts[2 * index + 1] || "", kind = kinds[index];
    if (kind !== "text") {
      flush();
      out.push(kind === "kept" ? line : keptApart(kind === "math" ? policy.math(line) : line), eol);
      return;
    }
    const depth = (/^[ \t>]*/.exec(line)[0].match(/>/g) || []).length;
    if (depth !== quoted || ITEM_OR_HEADING.test(line)) flush();
    quoted = depth;
    chunk.push(line, eol);
    if (/^[ \t]*$/.test(line) || HEADING.test(line)) flush();
  });
  flush();
  return out.join("");
}
function escapeHtmlOutsideCode(markdown, policy = { math: text => text.replaceAll("<", MATH_LT) }) {
  const text = String(markdown ?? "");
  if (!text.includes("<") && !text.includes("![")) return text;
  const source = readLines(text), escaped = escapeLines(source, policy);
  if (!source.kept || readLines(escaped).kept === source.kept) return escaped;
  return escapeLines({ ...source, kinds: source.kinds.map(kind => kind === "kept" ? "code" : kind) }, policy);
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
function joinBreaks(root) {
  for (const link of root.querySelectorAll?.("a") || []) for (const { name, value } of [...link.attributes || []]) {
    const written = String(value).replace(BREAK_IN_LINK, "");
    if (written !== value) link.setAttribute?.(name, written);
  }
  if (!root.textContent?.includes(BREAK)) return;
  for (const nodes = [...root.childNodes || []]; nodes.length;) {
    const node = nodes.pop();
    if (node.nodeType !== 3) nodes.push(...node.childNodes || []);
    else if (node.textContent.includes(BREAK)) node.textContent = node.textContent.replaceAll(BREAK, "");
  }
}
function renderEscaped(app, escaped, container, sourcePath, component) {
  const { MarkdownRenderer, MarkdownPreviewRenderer: steps } = getObsidian(), first = root => joinBreaks(root);
  steps?.registerPostProcessor(first, -Infinity);
  try { return MarkdownRenderer.render(app, escaped, container, sourcePath, component); } finally { steps?.unregisterPostProcessor(first); }
}
function sanitizeRenderedDom(root, { extraBlockedTags = [], policy = "default", vaultMedia = false } = {}) {
  if (!root || typeof root.querySelectorAll !== "function") return root;
  joinBreaks(root);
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
  options?.ensureStyles?.(container);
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
    if (typeof mr?.render === "function") { replaceContent(container, []); await renderEscaped(app, escaped, container, String(sourcePath || ""), component); rendered = true; }
    else if (typeof mr?.renderMarkdown === "function") { replaceContent(container, []); await mr.renderMarkdown(escaped, container, String(sourcePath || ""), component); rendered = true; }
  } catch { rendered = false; }
  if (!rendered && typeof doc?.createElement === "function") { const p = doc.createElement("p"); p.textContent = source; replaceContent(container, [p]); }
  sanitizeRenderedDom(container, options);
  return container;
}
function liveMarkdown(app, owner, target, sourcePath = "", { className = "orbit-markdown-render markdown-rendered", sanitize = {}, ensureStyles } = {}) {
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
    try { await renderSafeMarkdown(app, source, scratch, typeof sourcePath === "function" ? sourcePath() : sourcePath, comp || owner, { ...sanitize, ensureStyles }); }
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

module.exports = { sanitizeRenderedDom, renderSafeMarkdown, liveMarkdown, escapeHtmlOutsideCode, renderEscaped, safeUrl, splitPlainTextParagraphs, BLOCKED_TAGS };
