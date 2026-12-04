"use strict";

const MAX_HTML = 256 * 1024;
const MAX_DEPTH = 64;
const DROP = new Set(["script", "style", "iframe", "object", "embed", "svg", "math", "form", "textarea", "select", "button", "video", "audio", "source", "picture", "noscript", "template", "base", "meta", "link"]);
const KEEP = new Set(["p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "del", "s", "code", "pre", "blockquote", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "details", "summary", "kbd", "sup", "sub"]);

function httpsUrl(raw) {
  try {
    const value = String(raw || "").trim();
    if (!value || /[\u0000-\u001f\u007f]/.test(value)) return null;
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function plainTextOf(html) {
  const source = String(html || "");
  if (!source.includes("<")) return source;
  let out = "", i = 0;
  while (i < source.length) {
    const open = source.indexOf("<", i);
    if (open === -1) { out += source.slice(i); break; }
    out += source.slice(i, open);
    let close = source.indexOf(">", open + 1);
    if (close === -1) { out += source.slice(open); break; }
    out += " ";
    i = close + 1;
  }
  return out;
}

function linkNode(doc, href, text) {
  const a = doc.createElement("a");
  a.href = href;
  a.className = "external-link";
  a.rel = "noopener noreferrer";
  a.target = "_blank";
  if (text !== undefined) a.textContent = text;
  return a;
}

function copyNode(doc, node, out, inLink, depth) {
  if (!node) return;
  if (node.nodeType === 3) { out.appendChild(doc.createTextNode(node.nodeValue || "")); return; }
  if (node.nodeType !== 1) return;
  const tag = String(node.localName || node.tagName || "").toLowerCase();
  if (DROP.has(tag)) return;
  if (depth >= MAX_DEPTH) { const text = node.textContent || ""; if (text) out.appendChild(doc.createTextNode(text)); return; }
  if (tag === "img") {
    const label = `[${(node.getAttribute?.("alt") || "image").trim() || "image"}]`;
    const href = !inLink && httpsUrl(node.getAttribute?.("src"));
    out.appendChild(href ? linkNode(doc, href, label) : doc.createTextNode(label));
    return;
  }
  if (tag === "input") {
    if (String(node.getAttribute?.("type") || "").toLowerCase() !== "checkbox") return;
    const box = doc.createElement("input");
    box.type = "checkbox";
    box.className = "task-list-item-checkbox";
    box.disabled = true;
    box.checked = Boolean(node.checked || node.hasAttribute?.("checked"));
    out.appendChild(box);
    return;
  }
  if (tag === "a") {
    const href = !inLink && httpsUrl(node.getAttribute?.("href"));
    if (!href) { for (const child of node.childNodes || []) copyNode(doc, child, out, inLink, depth + 1); return; }
    const a = linkNode(doc, href);
    for (const child of node.childNodes || []) copyNode(doc, child, a, true, depth + 1);
    if (a.childNodes.length) out.appendChild(a);
    return;
  }
  const target = KEEP.has(tag) ? doc.createElement(tag) : out;
  if (tag === "details" && (node.open || node.hasAttribute?.("open"))) target.open = true;
  for (const child of node.childNodes || []) copyNode(doc, child, target, inLink, depth + 1);
  if (target !== out) out.appendChild(target);
}

function safeFragment(doc, html) {
  const fragment = doc.createDocumentFragment();
  const source = String(html || "");
  if (!source) return fragment;
  if (source.length > MAX_HTML) {
    const p = doc.createElement("p");
    p.className = "orbit-projects-plain";
    p.textContent = plainTextOf(source);
    fragment.appendChild(p);
    return fragment;
  }
  const Parser = doc.defaultView?.DOMParser || globalThis.DOMParser;
  if (typeof Parser !== "function") {
    const p = doc.createElement("p");
    p.className = "orbit-projects-plain";
    p.textContent = plainTextOf(source);
    fragment.appendChild(p);
    return fragment;
  }
  const parsed = new Parser().parseFromString(source, "text/html");
  for (const child of parsed?.body?.childNodes || []) copyNode(doc, child, fragment, false, 0);
  return fragment;
}

function appendInline(doc, parent, text) {
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let last = 0, m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parent.appendChild(doc.createTextNode(text.slice(last, m.index)));
    const tok = m[0];
    const el = doc.createElement(tok[0] === "`" ? "code" : "strong");
    el.textContent = tok[0] === "`" ? tok.slice(1, -1) : tok.slice(2, -2);
    parent.appendChild(el);
    last = re.lastIndex;
  }
  if (last < text.length) parent.appendChild(doc.createTextNode(text.slice(last)));
}

function appendMarkdownFallback(doc, host, source) {
  const lines = source.split("\n");
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim()) { i++; continue; }
    if (/^```/.test(lines[i])) {
      i++;
      const code = [];
      while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
      if (i < lines.length) i++;
      const pre = doc.createElement("pre"), el = doc.createElement("code");
      el.textContent = code.join("\n");
      pre.appendChild(el);
      host.appendChild(pre);
      continue;
    }
    const h = /^(#{1,6})\s+(.+)$/.exec(lines[i]);
    if (h) {
      const el = doc.createElement(`h${h[1].length}`);
      appendInline(doc, el, h[2]);
      host.appendChild(el);
      i++;
      continue;
    }
    if (/^\s*[-*]\s+/.test(lines[i])) {
      const ul = doc.createElement("ul");
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const li = doc.createElement("li");
        appendInline(doc, li, lines[i++].replace(/^\s*[-*]\s+/, ""));
        ul.appendChild(li);
      }
      host.appendChild(ul);
      continue;
    }
    const block = [];
    while (i < lines.length && lines[i].trim() && !/^```|^#{1,6}\s|^\s*[-*]\s+/.test(lines[i])) block.push(lines[i++]);
    const p = doc.createElement("p");
    p.className = "orbit-projects-plain";
    appendInline(doc, p, block.join("\n"));
    host.appendChild(p);
  }
}

function renderBody(host, { body_html: html, body } = {}) {
  if (typeof host.replaceChildren === "function") host.replaceChildren();
  else while (host.firstChild) host.removeChild(host.firstChild);
  const doc = host.ownerDocument;
  if (typeof html === "string" && html.trim()) {
    host.appendChild(safeFragment(doc, html));
    return;
  }
  const text = String(body || "").replace(/\r\n?/g, "\n");
  if (!text.trim()) return;
  appendMarkdownFallback(doc, host, text);
}

module.exports = { MAX_HTML, MAX_DEPTH, DROP, KEEP, httpsUrl, plainTextOf, safeFragment, renderBody };
