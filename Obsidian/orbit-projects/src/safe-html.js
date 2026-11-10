"use strict";
// GitHub's rendered HTML (`body_html`) reduced to an allow-list of text elements (Orbit Projects 0.0.1). GitHub text is
// never given to Obsidian's Markdown renderer, which would load remote images, resolve vault embeds such as ![[x]] and run
// plugin code blocks. Instead the HTML is parsed in an inert document (DOMParser: no scripts run, nothing loads) and
// copied node by node into the target document: allowed elements are created anew without any attribute, text is copied
// as text, and everything else is dropped.
//
// - Kept: paragraphs, headings, lists, task-list checkboxes (disabled), code and pre, blockquote, tables, emphasis,
//   details/summary, line breaks and rules.
// - Links keep only an https: target and open outside Obsidian (the view handles their clicks); other links become text.
// - Images become a link to their https: source with their alt text, so nothing is fetched until a person opens it.
// - Wrappers that only arrange other elements (div, span, …) give way to their children; elements whose content is not
//   text (script, style, iframe, svg, form controls, …) go with their content.
// Pure DOM code without Obsidian: `doc` is the document the result belongs to.
const KEEP = new Set(["p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "code", "pre", "kbd", "samp", "blockquote", "table", "thead", "tbody", "tfoot",
  "tr", "th", "td", "em", "strong", "b", "i", "del", "s", "ins", "sub", "sup", "details", "summary", "dl", "dt", "dd"]);
const DROP = new Set(["script", "style", "template", "iframe", "frame", "frameset", "object", "embed", "applet", "noscript", "svg", "math", "canvas", "audio", "video",
  "source", "track", "picture", "map", "area", "form", "button", "select", "option", "optgroup", "textarea", "link", "meta", "base", "head", "title"]);
// Deep markup can come from a crafted body; past this depth the rest is kept as text only.
const MAX_DEPTH = 64;
const MAX_HTML = 512 * 1024;

// The https: address of a link or image, or "" when it has none.
function httpsUrl(value) {
  try { const url = new URL(String(value || "")); return url.protocol === "https:" && !url.username && !url.password ? url.href : ""; } catch { return ""; }
}
function link(doc, href, text) {
  const a = doc.createElement("a");
  a.href = href; a.textContent = text; a.className = "external-link"; a.rel = "noopener noreferrer"; a.target = "_blank";
  return a;
}
// Copies the children of `from` (in the inert document) into `to` (in `doc`).
function copyChildren(doc, from, to, depth) {
  for (const child of [...from.childNodes]) {
    if (child.nodeType === 3) { to.appendChild(doc.createTextNode(child.nodeValue)); continue; }
    if (child.nodeType !== 1) continue;
    const tag = child.localName;
    if (DROP.has(tag)) continue;
    if (depth >= MAX_DEPTH) { to.appendChild(doc.createTextNode(child.textContent || "")); continue; }
    if (tag === "a") {
      const href = httpsUrl(child.getAttribute("href"));
      if (href) { const a = link(doc, href, ""); copyChildren(doc, child, a, depth + 1); if (!a.textContent.trim()) a.textContent = href; to.appendChild(a); }
      else copyChildren(doc, child, to, depth + 1);
      continue;
    }
    if (tag === "img") {
      const alt = (child.getAttribute("alt") || "").trim(), src = httpsUrl(child.getAttribute("src"));
      const label = `[${alt || "image"}]`;
      to.appendChild(src ? link(doc, src, label) : doc.createTextNode(label));
      continue;
    }
    if (tag === "input") {
      // A task list item's checkbox: shown, never editable.
      if ((child.getAttribute("type") || "").toLowerCase() !== "checkbox") continue;
      const box = doc.createElement("input");
      box.type = "checkbox"; box.disabled = true; box.checked = child.hasAttribute("checked"); box.className = "task-list-item-checkbox";
      to.appendChild(box);
      continue;
    }
    if (KEEP.has(tag)) {
      const el = doc.createElement(tag);
      if (tag === "details" && child.hasAttribute("open")) el.open = true;
      copyChildren(doc, child, el, depth + 1);
      to.appendChild(el);
      continue;
    }
    copyChildren(doc, child, to, depth + 1);
  }
}
// A fragment of `doc` with the allowed part of `html`. Without a DOMParser (or for an oversized body) the text alone.
function safeFragment(doc, html) {
  const fragment = doc.createDocumentFragment(), source = String(html || "");
  const Parser = doc.defaultView?.DOMParser || (typeof DOMParser === "function" ? DOMParser : null);
  if (!Parser || source.length > MAX_HTML) { fragment.appendChild(doc.createTextNode(source.replace(/<[^>]*>/g, " "))); return fragment; }
  const inert = new Parser().parseFromString(source, "text/html");
  copyChildren(doc, inert.body, fragment, 0);
  return fragment;
}
// Plain Markdown source (an item without body_html, such as an answer of a test server) as text paragraphs: no markup is
// interpreted at all.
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
// The body of an issue, a pull request, a comment or a review: its body_html when GitHub sent one, else its plain text.
function renderBody(parent, item) {
  const doc = parent.ownerDocument;
  parent.appendChild(typeof item?.body_html === "string" ? safeFragment(doc, item.body_html) : plainFragment(doc, item?.body));
  return parent;
}

module.exports = { KEEP, DROP, httpsUrl, safeFragment, plainFragment, renderBody };
