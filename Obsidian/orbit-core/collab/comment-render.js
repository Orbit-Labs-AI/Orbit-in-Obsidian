"use strict";

const { Component, MarkdownRenderer } = require("obsidian");
const { t } = require("../runtime/i18n");
const { sanitizeRenderedDom, safeUrl, escapeHtmlOutsideCode } = require("../markdown/safe-markdown");
const ensureKitStyles = (doc, layer) => require("../ui/kit-styles-runtime").ensureKitStyles(doc, layer);

const SAFE_AUTOLINK = /^<(?:https?:\/\/|mailto:)[^\s<>]+>$/i;
const MEDIA_TAGS = new Set(["IMG", "SOURCE", "PICTURE", "VIDEO", "AUDIO", "TRACK"]);
const URL_ATTRIBUTES = new Set(["href", "xlink:href", "src", "action", "formaction", "poster", "data", "background", "srcset"]);
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

const urlOutsideVault = value => {
  const url = String(value ?? "").replace(/[\u0000-\u001f\u007f\s]+/g, "");
  return url.startsWith("//") || url.startsWith("\\\\") || (URL_SCHEME.test(url) && !/^mailto:/i.test(url));
};

const commentText = {
  tag: angle => SAFE_AUTOLINK.test(angle) ? angle : `&lt;${angle.slice(1, -1)}&gt;`,
  math: text => text.replace(/<(?=[a-z/!?])/gi, "\\lt "),
  blockImage: urlOutsideVault,
};

const escapeInlineHtml = markdown => escapeHtmlOutsideCode(markdown, commentText);

function collectElements(root) {
  const seen = new Set(), out = [], stack = Array.from(root.children || []).reverse();
  while (stack.length) {
    const el = stack.pop();
    if (!el || seen.has(el)) continue;
    seen.add(el); out.push(el);
    for (let i = (el.children?.length || 0) - 1; i >= 0; i--) stack.push(el.children[i]);
  }
  if (!out.length && typeof root.querySelectorAll === "function") for (const el of root.querySelectorAll("*")) if (el && !seen.has(el)) { seen.add(el); out.push(el); }
  return out;
}

function attributeNames(node) {
  const attrs = node.attributes;
  if (attrs && typeof attrs.length === "number") return Array.from(attrs, a => a.name);
  if (attrs && typeof attrs === "object") return Object.keys(attrs);
  return [...URL_ATTRIBUTES].filter(name => node.getAttribute?.(name) != null);
}

function vaultMediaBase(app) {
  try {
    const probe = String(app?.vault?.adapter?.getResourcePath?.("orbit-vault-probe") || ""), at = probe.lastIndexOf("/orbit-vault-probe");
    return at > 0 && URL_SCHEME.test(probe) ? probe.slice(0, at + 1) : "";
  } catch { return ""; }
}

function sanitizeCommentDom(root, { keepMedia = null } = {}) {
  if (!root || (typeof root.querySelectorAll !== "function" && !root.children)) return sanitizeRenderedDom(root);
  const held = [];
  for (const node of collectElements(root)) {
    if (!node?.parentNode) continue;
    const tag = String(node.tagName || "").toUpperCase(), media = MEDIA_TAGS.has(tag);
    if (media && typeof keepMedia === "function" && !node.hasAttribute?.("srcset")) {
      const src = String(node.getAttribute?.("src") ?? "");
      if (src && keepMedia(src)) { held.push([node, src]); node.removeAttribute?.("src"); }
    }
    let outsideMedia = false;
    for (const attr of attributeNames(node)) {
      const name = String(attr || "").toLowerCase();
      if (!URL_ATTRIBUTES.has(name)) continue;
      const val = String(node.getAttribute?.(attr) ?? "");
      const urls = name === "srcset" ? val.split(",").map(p => p.trim().split(/\s+/)[0]).filter(Boolean) : [val];
      const out = media && urls.some(urlOutsideVault);
      if (out || urls.some(u => !safeUrl(u, name === "srcset" ? "src" : name, tag))) node.removeAttribute?.(attr);
      outsideMedia ||= out;
    }
    if (outsideMedia) node.remove?.();
  }
  const result = sanitizeRenderedDom(root);
  for (const [node, src] of held) if (node.parentNode) node.setAttribute?.("src", src);
  return result;
}

function liveMarkdown(app, owner, target, sourcePath = "", { vaultMedia = false } = {}) {
  ensureKitStyles(target, "base");
  let current = null, shown = null, alive = true;
  const release = job => { if (job) { owner.removeChild(job.component); job.target.replaceChildren(); } };
  const swap = job => { if (shown && shown !== job) release(shown); shown = job; };
  async function update(text) {
    if (!alive) return false;
    if (current && current !== shown) release(current);
    const job = { component: new Component(), target: target.ownerDocument.createElement("div") };
    job.target.className = "orbit-comment-render markdown-rendered";
    current = job; owner.addChild(job.component);
    try {
      const path = typeof sourcePath === "function" ? sourcePath() : sourcePath;
      await MarkdownRenderer.render(app, escapeInlineHtml(text || ""), job.target, path, job.component);
      const base = vaultMedia ? vaultMediaBase(app) : "";
      sanitizeCommentDom(job.target, base ? { keepMedia: url => url.startsWith(base) && !/(?:^|\/)\.\.?(?:\/|$)|%2e/i.test(url.slice(base.length).split("?")[0]) } : undefined);
      if (!alive || current !== job) { release(job); return false; }
      target.replaceChildren(); target.appendChild(job.target); swap(job);
      return true;
    } catch {
      if (alive && current === job) { target.textContent = t("Preview unavailable. Your text is kept."); swap(null); }
      release(job); return false;
    }
  }
  function dispose() {
    if (!alive) return;
    alive = false;
    if (current !== shown) release(current);
    release(shown); current = shown = null;
  }
  owner.register(dispose);
  return { update, dispose };
}

module.exports = { liveMarkdown, escapeInlineHtml, sanitizeCommentDom };
