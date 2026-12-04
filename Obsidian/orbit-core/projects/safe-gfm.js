"use strict";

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
  return String(html || "").replace(/<[^>]*>/g, " ");
}

function linkNode(doc, href, text) {
  const a = Object.assign(doc.createElement("a"), { href, className: "external-link", rel: "noopener noreferrer", target: "_blank" });
  if (text !== undefined) a.textContent = text;
  return a;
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
    out.appendChild(Object.assign(doc.createElement("input"), {
      type: "checkbox", className: "task-list-item-checkbox", disabled: true,
      checked: Boolean(node.checked || node.hasAttribute?.("checked")),
    }));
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
  let last = 0;
  for (const m of text.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*/g)) {
    if (m.index > last) parent.appendChild(doc.createTextNode(text.slice(last, m.index)));
    const el = doc.createElement(m[1] !== undefined ? "code" : "strong");
    el.textContent = m[1] ?? m[2];
    parent.appendChild(el);
    last = m.index + m[0].length;
  }
  if (last < text.length) parent.appendChild(doc.createTextNode(text.slice(last)));
}

function renderBody(host, { body_html: html, body } = {}) {
  if (typeof host.replaceChildren === "function") host.replaceChildren();
  else while (host.firstChild) host.removeChild(host.firstChild);
  const doc = host.ownerDocument;
  if (typeof html === "string" && html.trim()) { host.appendChild(safeFragment(doc, html)); return; }
  const lines = String(body || "").replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length;) {
    if (!lines[i].trim()) { i++; continue; }
    if (/^```/.test(lines[i])) {
      i++;
      const code = [];
      while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
      if (i < lines.length) i++;
      const pre = doc.createElement("pre");
      pre.appendChild(Object.assign(doc.createElement("code"), { textContent: code.join("\n") }));
      host.appendChild(pre);
    } else if (/^(#{1,6})\s+(.+)$/.test(lines[i])) {
      const [, hashes, txt] = /^(#{1,6})\s+(.+)$/.exec(lines[i++]);
      const el = doc.createElement(`h${hashes.length}`);
      appendInline(doc, el, txt);
      host.appendChild(el);
    } else if (/^\s*[-*]\s+/.test(lines[i])) {
      const ul = doc.createElement("ul");
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const li = doc.createElement("li");
        appendInline(doc, li, lines[i++].replace(/^\s*[-*]\s+/, ""));
        ul.appendChild(li);
      }
      host.appendChild(ul);
    } else {
      const block = [];
      while (i < lines.length && lines[i].trim() && !/^```|^#{1,6}\s|^\s*[-*]\s+/.test(lines[i])) block.push(lines[i++]);
      const p = Object.assign(doc.createElement("p"), { className: "op-p" });
      appendInline(doc, p, block.join("\n"));
      host.appendChild(p);
    }
  }
}

module.exports = { MAX_HTML, MAX_DEPTH, DROP, KEEP, httpsUrl, plainTextOf, safeFragment, renderBody };
