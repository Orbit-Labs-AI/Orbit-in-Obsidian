"use strict";
const KEEP = new Set(["p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "code", "pre", "kbd", "samp", "blockquote", "table", "thead", "tbody", "tfoot",
  "tr", "th", "td", "em", "strong", "b", "i", "del", "s", "ins", "sub", "sup", "details", "summary", "dl", "dt", "dd"]);
const DROP = new Set(["script", "style", "template", "iframe", "frame", "frameset", "object", "embed", "applet", "noscript", "svg", "math", "canvas", "audio", "video",
  "source", "track", "picture", "map", "area", "form", "button", "select", "option", "optgroup", "textarea", "link", "meta", "base", "head", "title"]);
const MAX_DEPTH = 64;
const MAX_HTML = 512 * 1024;

function httpsUrl(value) {
  try { const url = new URL(String(value || "")); return url.protocol === "https:" && !url.username && !url.password ? url.href : ""; } catch { return ""; }
}
function link(doc, href, text) {
  const a = doc.createElement("a");
  a.href = href; a.textContent = text; a.className = "external-link"; a.rel = "noopener noreferrer"; a.target = "_blank";
  return a;
}
function copyChildren(doc, from, to, depth, inLink = false) {
  for (const child of [...from.childNodes]) {
    if (child.nodeType === 3) { to.appendChild(doc.createTextNode(child.nodeValue)); continue; }
    if (child.nodeType !== 1) continue;
    const tag = child.localName;
    if (DROP.has(tag)) continue;
    if (depth >= MAX_DEPTH) { to.appendChild(doc.createTextNode(child.textContent || "")); continue; }
    if (tag === "a") {
      const href = inLink ? "" : httpsUrl(child.getAttribute("href"));
      if (href) { const a = link(doc, href, ""); copyChildren(doc, child, a, depth + 1, true); if (!a.textContent.trim()) a.textContent = href; to.appendChild(a); }
      else copyChildren(doc, child, to, depth + 1, inLink);
      continue;
    }
    if (tag === "img") {
      const alt = (child.getAttribute("alt") || "").trim(), src = inLink ? "" : httpsUrl(child.getAttribute("src"));
      const label = `[${alt || "image"}]`;
      to.appendChild(src ? link(doc, src, label) : doc.createTextNode(label));
      continue;
    }
    if (tag === "input") {
      if ((child.getAttribute("type") || "").toLowerCase() !== "checkbox") continue;
      const box = doc.createElement("input");
      box.type = "checkbox"; box.disabled = true; box.checked = child.hasAttribute("checked"); box.className = "task-list-item-checkbox";
      to.appendChild(box);
      continue;
    }
    if (KEEP.has(tag)) {
      const el = doc.createElement(tag);
      if (tag === "details" && child.hasAttribute("open")) el.open = true;
      copyChildren(doc, child, el, depth + 1, inLink);
      to.appendChild(el);
      continue;
    }
    copyChildren(doc, child, to, depth + 1, inLink);
  }
}
function plainTextOf(html) {
  const source = String(html || "");
  let text = "", from = 0;
  while (from < source.length) {
    const open = source.indexOf("<", from);
    if (open === -1) break;
    const close = source.indexOf(">", open + 1);
    if (close === -1) break;
    text += `${source.slice(from, open)} `;
    from = close + 1;
  }
  return text + source.slice(from);
}
function safeFragment(doc, html) {
  const fragment = doc.createDocumentFragment(), source = String(html || "");
  const Parser = doc.defaultView?.DOMParser || (typeof DOMParser === "function" ? DOMParser : null);
  if (!Parser || source.length > MAX_HTML) { fragment.appendChild(doc.createTextNode(plainTextOf(source))); return fragment; }
  const inert = new Parser().parseFromString(source, "text/html");
  copyChildren(doc, inert.body, fragment, 0);
  return fragment;
}
function plainFragment(doc, text) {
  const fragment = doc.createDocumentFragment();
  for (const block of String(text || "").split(/\n{2,}/)) {
    if (!block.trim()) continue;
    const p = doc.createElement("p");
    p.textContent = block; p.className = "orbit-projects-plain";
    fragment.appendChild(p);
  }
  return fragment;
}
function renderBody(parent, item) {
  const doc = parent.ownerDocument;
  parent.appendChild(typeof item?.body_html === "string" ? safeFragment(doc, item.body_html) : plainFragment(doc, item?.body));
  return parent;
}

module.exports = { KEEP, MAX_DEPTH, MAX_HTML, httpsUrl, plainTextOf, safeFragment, renderBody };
