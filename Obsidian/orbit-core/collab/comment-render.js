"use strict";

const { Component, MarkdownRenderer } = require("obsidian");
const { t } = require("../runtime/i18n");
const { sanitizeRenderedDom, safeUrl } = require("../markdown/safe-markdown");
const ensureKitStyles = (doc, layer) => require("../ui/kit-styles-runtime").ensureKitStyles(doc, layer);

const SAFE_AUTOLINK = /^<(?:https?:\/\/|mailto:)[^\s<>]+>$/i;
const MEDIA_TAGS = new Set(["IMG", "SOURCE", "PICTURE", "VIDEO", "AUDIO", "TRACK"]);
const URL_ATTRIBUTES = new Set(["href", "xlink:href", "src", "action", "formaction", "poster", "data", "background", "srcset"]);
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const REMOTE_MD_IMG = /!\[((?:\\.|[^\]\\])*)\]\(([^)\n]+)\)/g;

const urlOutsideVault = value => {
  const url = String(value ?? "").replace(/[\u0000-\u001f\u007f\s]+/g, "");
  return url.startsWith("//") || url.startsWith("\\\\") || (URL_SCHEME.test(url) && !/^mailto:/i.test(url));
};

function stripRemoteMdImages(segment) {
  if (!segment.includes("![")) return segment;
  return segment.replace(REMOTE_MD_IMG, (full, alt, dest) => {
    const target = dest.trim().replace(/^<([^>]*)>.*$/, "$1").split(/\s+/)[0];
    return urlOutsideVault(target) ? alt : full;
  });
}

function escapeTagSegment(raw) {
  const segment = stripRemoteMdImages(raw);
  if (!segment.includes("<")) return segment;
  let out = "", pos = 0, noEnd = false, noGt = false;
  while (pos < segment.length) {
    const lt = segment.indexOf("<", pos);
    if (lt === -1) return out + segment.slice(pos);
    out += segment.slice(pos, lt);
    if (segment.startsWith("<!--", lt)) {
      const end = noEnd ? -1 : segment.indexOf("-->", lt + 4);
      if (end !== -1) { out += segment.slice(lt, end + 3).replace(/</g, "&lt;").replace(/>/g, "&gt;"); pos = end + 3; continue; }
      noEnd = true; out += "&lt;"; pos = lt + 1; continue;
    }
    const gt = noGt ? -1 : segment.indexOf(">", lt + 1);
    if (gt !== -1) {
      const cand = segment.slice(lt, gt + 1);
      if (cand.indexOf("<", 1) === -1) {
        if (SAFE_AUTOLINK.test(cand)) { out += cand; pos = gt + 1; continue; }
        if (/^<\/?[a-zA-Z!]|^<[^\s<>]+:[^\s<>]*>$/.test(cand)) { out += `&lt;${cand.slice(1, -1)}&gt;`; pos = gt + 1; continue; }
      }
    } else noGt = true;
    out += "&lt;"; pos = lt + 1;
  }
  return out;
}

function escapeInlineHtml(markdown) {
  const src = String(markdown ?? "");
  if (!src.includes("<") && !src.includes("![")) return src;
  const parts = [];
  let i = 0, plain = 0;
  const flush = end => { if (end > plain) parts.push(escapeTagSegment(src.slice(plain, end))); };
  const keep = end => { flush(i); parts.push(src.slice(i, end)); i = plain = end; };
  while (i < src.length) {
    if (i === 0 || src[i - 1] === "\n") {
      const m = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(src.slice(i));
      if (m) {
        const ch = m[1][0], len = m[1].length, nl0 = src.indexOf("\n", i);
        if (ch !== "`" || !src.slice(i + m[0].length, nl0 === -1 ? src.length : nl0).includes("`")) {
          let pos = nl0 === -1 ? src.length : nl0 + 1;
          while (pos < src.length) {
            const nl = src.indexOf("\n", pos), close = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(src.slice(pos, nl === -1 ? src.length : nl));
            pos = nl === -1 ? src.length : nl + 1;
            if (close && close[1][0] === ch && close[1].length >= len) break;
          }
          keep(pos); continue;
        }
      }
    }
    if (src[i] === "\\" && i + 1 < src.length) { i += 2; continue; }
    if (src[i] === "`") {
      let n = 1; while (src[i + n] === "`") n++;
      let close = -1;
      for (let j = i + n; j <= src.length - n; j++) if (src[j] === "`") {
        let m = 0; while (src[j + m] === "`") m++;
        if (m === n) { close = j + m; break; }
        j += m - 1;
      }
      if (close !== -1) { keep(close); continue; }
      i += n; continue;
    }
    if (src[i] === "$") {
      let close = -1;
      if (src[i + 1] === "$") {
        for (let j = i + 2; j + 1 < src.length; j++) { if (src[j] === "\\") j++; else if (src[j] === "$" && src[j + 1] === "$") { close = j + 2; break; } }
      } else if (i + 1 < src.length && !/\s/.test(src[i + 1])) {
        for (let j = i + 1; j < src.length && src[j] !== "\n"; j++) { if (src[j] === "\\") j++; else if (src[j] === "$" && !/\s/.test(src[j - 1])) { close = j + 1; break; } }
      }
      if (close !== -1 && !/<\/?[a-zA-Z!]/.test(src.slice(i, close))) { keep(close); continue; }
    }
    i++;
  }
  flush(src.length);
  return parts.join("");
}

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
