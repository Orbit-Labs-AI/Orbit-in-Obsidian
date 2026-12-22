"use strict";

const { parseFenceOpen, isFenceClose } = require("../markdown/fences");
const { parseParenTarget } = require("../markdown/link-target");

const MAX_HTML = 256 * 1024;
const MAX_DEPTH = 64;
const DROP = new Set([
  "script", "style", "iframe", "object", "embed", "svg", "math", "form", "textarea",
  "select", "button", "video", "audio", "source", "picture", "noscript", "template", "base", "meta", "link",
]);
const KEEP = new Set([
  "p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "del", "s",
  "code", "pre", "blockquote", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td",
  "details", "summary", "kbd", "sup", "sub",
]);
const INLINE_RE = /`([^`\n]+)`|\[([^\[\]\n]+)\]\(|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\*([^*\n]+)\*/g;
const BLOCK_START = /^#{1,6}(?:\s|$)|^\s*>\s?|^\s*[-*+]\s+|^\s*\d+[.)]\s+/;

function httpsUrl(raw) {
  try {
    const v = String(raw || "").trim();
    if (!v || /[\u0000-\u001f\u007f]/.test(v)) return null;
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}

function plainTextOf(html) {
  if (!html) return "";
  let text = "", from = 0;
  while (true) {
    const open = html.indexOf("<", from);
    if (open < 0) break;
    const close = html.indexOf(">", open + 1);
    if (close < 0) break;
    text += html.slice(from, open) + " ";
    from = close + 1;
  }
  return text + html.slice(from);
}

function linkNode(doc, href, text) {
  const a = Object.assign(doc.createElement("a"), { href, className: "external-link", rel: "noopener noreferrer", target: "_blank" });
  a.setAttribute?.("href", href);
  if (text !== undefined) a.textContent = text;
  return a;
}

function checkboxNode(doc, checked) {
  return Object.assign(doc.createElement("input"), {
    type: "checkbox", className: "task-list-item-checkbox", disabled: true, checked: Boolean(checked),
  });
}

function copyNode(doc, node, out, inLink, depth) {
  if (!node) return;
  if (node.nodeType === 3) { out.appendChild(doc.createTextNode(node.nodeValue || "")); return; }
  if (node.nodeType !== 1) return;
  const tag = String(node.localName || node.tagName || "").toLowerCase();
  if (DROP.has(tag)) return;
  if (depth >= MAX_DEPTH) { if (node.textContent) out.appendChild(doc.createTextNode(node.textContent)); return; }
  if (tag === "img") {
    const label = `[${(node.getAttribute?.("alt") || "image").trim() || "image"}]`;
    const href = !inLink && httpsUrl(node.getAttribute?.("src"));
    out.appendChild(href ? linkNode(doc, href, label) : doc.createTextNode(label));
    return;
  }
  if (tag === "input") {
    if (String(node.getAttribute?.("type") || "").toLowerCase() !== "checkbox") return;
    out.appendChild(checkboxNode(doc, node.checked || node.hasAttribute?.("checked")));
    return;
  }
  if (tag === "a") {
    const href = !inLink && httpsUrl(node.getAttribute?.("href"));
    const tgt = href ? linkNode(doc, href) : out;
    for (const c of node.childNodes || []) copyNode(doc, c, tgt, Boolean(href) || inLink, depth + 1);
    if (href && tgt.childNodes.length) out.appendChild(tgt);
    return;
  }
  const tgt = KEEP.has(tag) ? doc.createElement(tag) : out;
  if (tag === "details" && (node.open || node.hasAttribute?.("open"))) tgt.open = true;
  for (const c of node.childNodes || []) copyNode(doc, c, tgt, inLink, depth + 1);
  if (tgt !== out) out.appendChild(tgt);
}

function safeFragment(doc, html) {
  const frag = doc.createDocumentFragment();
  const src = String(html || "");
  if (!src) return frag;
  const Parser = doc.defaultView?.DOMParser || globalThis.DOMParser;
  if (src.length > MAX_HTML || typeof Parser !== "function") {
    frag.appendChild(Object.assign(doc.createElement("p"), { className: "op-p", textContent: plainTextOf(src) }));
    return frag;
  }
  for (const c of new Parser().parseFromString(src, "text/html")?.body?.childNodes || []) copyNode(doc, c, frag, false, 0);
  return frag;
}

function appendInline(doc, parent, text) {
  const inline = new RegExp(INLINE_RE);
  let last = 0;
  for (let m; (m = inline.exec(text));) {
    const link = m[2] !== undefined ? parseParenTarget(text, inline.lastIndex - 1) : null;
    if (m[2] !== undefined && !link) {
      while (inline.lastIndex < text.length && !/\s/.test(text[inline.lastIndex])) inline.lastIndex++;
      continue;
    }
    if (m.index > last) parent.appendChild(doc.createTextNode(text.slice(last, m.index)));
    if (link) {
      inline.lastIndex = link.end;
      const href = httpsUrl(link.target);
      parent.appendChild(href ? linkNode(doc, href, m[2]) : doc.createTextNode(m[2]));
    } else {
      const [tag, val] = m[1] !== undefined ? ["code", m[1]]
        : m[3] !== undefined ? ["strong", m[3]]
        : m[4] !== undefined ? ["del", m[4]]
        : ["em", m[5]];
      const el = doc.createElement(tag);
      el.textContent = val;
      parent.appendChild(el);
    }
    last = inline.lastIndex;
  }
  if (last < text.length) parent.appendChild(doc.createTextNode(text.slice(last)));
}

function renderLines(doc, host, lines, depth = 0) {
  for (let i = 0; i < lines.length;) {
    if (!lines[i].trim()) { i++; continue; }
    const fence = parseFenceOpen(lines[i]);
    if (fence) {
      i++;
      const code = [];
      while (i < lines.length && !isFenceClose(lines[i], fence)) code.push(lines[i++]);
      if (i < lines.length) i++;
      const pre = doc.createElement("pre");
      pre.appendChild(Object.assign(doc.createElement("code"), { textContent: code.join("\n") }));
      host.appendChild(pre);
      continue;
    }
    const h = /^(#{1,6})(?:\s+(.*))?$/.exec(lines[i]);
    if (h) {
      i++;
      const txt = (h[2] || "").trim();
      if (txt) {
        const el = doc.createElement(`h${h[1].length}`);
        appendInline(doc, el, txt);
        host.appendChild(el);
      }
      continue;
    }
    if (/^\s*>\s?/.test(lines[i]) && depth < 4) {
      const quote = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ""));
      const bq = doc.createElement("blockquote");
      renderLines(doc, bq, quote, depth + 1);
      host.appendChild(bq);
      continue;
    }
    const isUl = /^\s*[-*+]\s+/.test(lines[i]);
    const isOl = !isUl && /^\s*\d+[.)]\s+/.test(lines[i]);
    if (isUl || isOl) {
      const re = isUl ? /^\s*[-*+]\s+/ : /^\s*\d+[.)]\s+/;
      const list = doc.createElement(isUl ? "ul" : "ol");
      while (i < lines.length && re.test(lines[i])) {
        const li = doc.createElement("li");
        let txt = lines[i++].replace(re, "");
        const task = isUl ? /^\[([ xX])\]\s+(.*)$/.exec(txt) : null;
        if (task) {
          li.appendChild(checkboxNode(doc, task[1].toLowerCase() === "x"));
          txt = task[2];
        }
        appendInline(doc, li, txt);
        list.appendChild(li);
      }
      host.appendChild(list);
      continue;
    }
    const block = [];
    while (i < lines.length && lines[i].trim() && !BLOCK_START.test(lines[i]) && !parseFenceOpen(lines[i])) block.push(lines[i++]);
    if (!block.length) block.push(lines[i++]);
    const p = Object.assign(doc.createElement("p"), { className: "op-p" });
    appendInline(doc, p, block.join("\n"));
    host.appendChild(p);
  }
}

function renderBody(host, { body_html: html, body } = {}) {
  host.classList?.add?.("orbit-ui-markdown", "orbit-projects-html", "op-md");
  if (typeof host.replaceChildren === "function") host.replaceChildren();
  else while (host.firstChild) host.removeChild(host.firstChild);
  const doc = host.ownerDocument;
  if (typeof html === "string" && html.trim()) {
    host.appendChild(safeFragment(doc, html));
    return;
  }
  renderLines(doc, host, String(body || "").replace(/\r\n?/g, "\n").split("\n"));
}

module.exports = { MAX_HTML, MAX_DEPTH, DROP, KEEP, httpsUrl, plainTextOf, safeFragment, renderBody };
