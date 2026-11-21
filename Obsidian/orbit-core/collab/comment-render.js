"use strict";

/**
 * Off-DOM serialized Markdown renderer for Collab comments and discussion threads (`V3-22`).
 * Sanitizes all rendered HTML output via `sanitizeRenderedDom`.
 */

const { Component, MarkdownRenderer } = require("obsidian");
const { t } = require("../runtime/i18n");
const { sanitizeRenderedDom } = require("../markdown/safe-markdown");
const { ensureKitStyles } = require("../ui/kit-styles");

const ALLOWED_PROTOCOLS = /^(?:https?:|mailto:)/i;
const URL_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const REMOTE_MEDIA_URL = /^(?:https?:|\/\/)/i;
const SAFE_AUTOLINK = /^<(?:https?:\/\/|mailto:)[^\s<>]+>$/i;
const MEDIA_TAGS = new Set(["IMG", "SOURCE", "PICTURE", "VIDEO", "AUDIO", "TRACK"]);
const URL_ATTRS = ["href", "xlink:href", "src", "action", "formaction", "poster", "data"];

function compactProtocol(value) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f\s]+/g, "");
}

function isUnsafeExternalUrl(value) {
  const decoded = compactProtocol(value);
  if (!decoded) return false;
  if (decoded.startsWith("//")) return true;
  return URL_SCHEME.test(decoded) && !ALLOWED_PROTOCOLS.test(decoded);
}

function isBlockedMediaUrl(value) {
  const decoded = compactProtocol(value);
  return isUnsafeExternalUrl(decoded) || REMOTE_MEDIA_URL.test(decoded);
}

function escapeTagSegment(segment) {
  if (!segment.includes("<")) return segment;
  let out = "", pos = 0, noMoreCommentEnd = false, noMoreGt = false;
  while (pos < segment.length) {
    const lt = segment.indexOf("<", pos);
    if (lt === -1) { out += segment.slice(pos); break; }
    out += segment.slice(pos, lt);
    if (segment.startsWith("<!--", lt)) {
      const end = noMoreCommentEnd ? -1 : segment.indexOf("-->", lt + 4);
      if (end !== -1) {
        out += segment.slice(lt, end + 3).replace(/</g, "&lt;").replace(/>/g, "&gt;");
        pos = end + 3;
        continue;
      }
      noMoreCommentEnd = true;
      out += "&lt;";
      pos = lt + 1;
      continue;
    }
    const gt = noMoreGt ? -1 : segment.indexOf(">", lt + 1);
    if (gt !== -1) {
      const candidate = segment.slice(lt, gt + 1);
      if (candidate.indexOf("<", 1) === -1) {
        if (SAFE_AUTOLINK.test(candidate)) { out += candidate; pos = gt + 1; continue; }
        if (/^<\/?[a-zA-Z!]|^<[^\s<>]+:[^\s<>]*>$/.test(candidate)) {
          out += `&lt;${candidate.slice(1, -1)}&gt;`;
          pos = gt + 1;
          continue;
        }
      }
    } else {
      noMoreGt = true;
    }
    out += "&lt;";
    pos = lt + 1;
  }
  return out;
}

/**
 * Escapes raw inline HTML tags and comments outside fenced code blocks, inline code spans,
 * and math delimiters (`$...$`, `$$...$$`) before passing comment Markdown to `MarkdownRenderer`.
 */
function escapeInlineHtml(markdown) {
  const source = String(markdown ?? "");
  if (!source.includes("<")) return source;
  const parts = [];
  let i = 0, plainStart = 0;
  const flushPlain = end => {
    if (end > plainStart) parts.push(escapeTagSegment(source.slice(plainStart, end)));
  };
  while (i < source.length) {
    // Line-leading code fences (``` or ~~~).
    if ((i === 0 || source[i - 1] === "\n")) {
      const fenceMatch = source.slice(i).match(/^[ \t]{0,3}(`{3,}|~{3,})/);
      if (fenceMatch) {
        const ch = fenceMatch[1][0], len = fenceMatch[1].length;
        const firstNl = source.indexOf("\n", i);
        if (ch !== "`" || !source.slice(i + fenceMatch[0].length, firstNl === -1 ? source.length : firstNl).includes("`")) {
          flushPlain(i);
          let pos = firstNl === -1 ? source.length : firstNl + 1;
          while (pos < source.length) {
            const nl = source.indexOf("\n", pos), lineEnd = nl === -1 ? source.length : nl;
            const line = source.slice(pos, lineEnd);
            const close = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/);
            if (close && close[1][0] === ch && close[1].length >= len) {
              pos = nl === -1 ? source.length : nl + 1;
              break;
            }
            pos = nl === -1 ? source.length : nl + 1;
          }
          parts.push(source.slice(i, pos));
          i = pos; plainStart = pos;
          continue;
        }
      }
    }
    if (source[i] === "\\" && i + 1 < source.length) { i += 2; continue; }
    // Inline code span (`...`).
    if (source[i] === "`") {
      let n = 1; while (i + n < source.length && source[i + n] === "`") n++;
      let close = -1;
      for (let j = i + n; j <= source.length - n; j++) {
        if (source[j] === "`") {
          let m = 0; while (j + m < source.length && source[j + m] === "`") m++;
          if (m === n) { close = j + m; break; }
          j += m - 1;
        }
      }
      if (close !== -1) {
        flushPlain(i);
        parts.push(source.slice(i, close));
        i = close; plainStart = close;
        continue;
      }
      i += n; continue;
    }
    // Display/inline math ($$...$$ or $...$).
    if (source[i] === "$") {
      if (source[i + 1] === "$") {
        let close = -1;
        for (let j = i + 2; j + 1 < source.length; j++) {
          if (source[j] === "\\") { j++; continue; }
          if (source[j] === "$" && source[j + 1] === "$") { close = j + 2; break; }
        }
        if (close !== -1) {
          flushPlain(i);
          parts.push(source.slice(i, close));
          i = close; plainStart = close;
          continue;
        }
      } else if (i + 1 < source.length && !/\s/.test(source[i + 1])) {
        let close = -1;
        for (let j = i + 1; j < source.length; j++) {
          if (source[j] === "\n") break;
          if (source[j] === "\\") { j++; continue; }
          if (source[j] === "$" && !/\s/.test(source[j - 1])) { close = j + 1; break; }
        }
        if (close !== -1) {
          flushPlain(i);
          parts.push(source.slice(i, close));
          i = close; plainStart = close;
          continue;
        }
      }
    }
    i++;
  }
  flushPlain(source.length);
  return parts.join("");
}

function collectElements(root) {
  const seen = new Set(), out = [];
  const stack = [...Array.from(root.children || [])].reverse();
  while (stack.length) {
    const el = stack.pop();
    if (!el || seen.has(el)) continue;
    seen.add(el); out.push(el);
    const kids = el.children;
    if (kids?.length) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  if (!out.length && typeof root.querySelectorAll === "function") {
    for (const el of root.querySelectorAll("*")) if (el && !seen.has(el)) { seen.add(el); out.push(el); }
  }
  return out;
}

/**
 * Enforces an `https:` / `http:` / `mailto:` allowlist on external URLs and strips
 * remote media beacons from rendered comment DOM after `sanitizeRenderedDom` runs (`V3-22`).
 */
function sanitizeCommentDom(root) {
  sanitizeRenderedDom(root);
  if (!root || (typeof root.querySelectorAll !== "function" && !root.children)) return root;
  const nodes = collectElements(root);
  for (const node of nodes) {
    if (!node || !node.parentNode) continue;
    const tag = String(node.tagName || "").toUpperCase();
    const rawAttrs = node.attributes;
    const attrs = rawAttrs && typeof rawAttrs.length === "number"
      ? Array.from(rawAttrs).map(a => a.name)
      : rawAttrs && typeof rawAttrs === "object"
        ? Object.keys(rawAttrs)
        : [...URL_ATTRS, "srcset"].filter(a => node.getAttribute?.(a) != null);
    let removeMedia = false;
    for (const attrName of attrs) {
      const name = String(attrName || "").toLowerCase();
      const val = String(node.getAttribute?.(attrName) ?? "");
      if (name === "srcset") {
        const compact = compactProtocol(val);
        const urls = val.split(",").map(part => compactProtocol(part.trim().split(/\s+/)[0])).filter(Boolean);
        const blocked = isUnsafeExternalUrl(compact) || urls.some(u => isUnsafeExternalUrl(u) || (MEDIA_TAGS.has(tag) && isBlockedMediaUrl(u)));
        if (blocked) {
          node.removeAttribute?.(attrName);
          if (MEDIA_TAGS.has(tag)) removeMedia = true;
        }
        continue;
      }
      if (!URL_ATTRS.includes(name)) continue;
      if (isUnsafeExternalUrl(val) || (MEDIA_TAGS.has(tag) && isBlockedMediaUrl(val))) {
        node.removeAttribute?.(attrName);
        if (MEDIA_TAGS.has(tag)) removeMedia = true;
      }
    }
    if (removeMedia) node.remove?.();
  }
  return root;
}

function liveMarkdown(app, owner, target, sourcePath = "") {
  ensureKitStyles(target, "base");
  let current = null;
  let shown = null;
  let alive = true;
  const release = job => {
    if (job) {
      owner.removeChild(job.component);
      job.target.replaceChildren();
    }
  };
  const replaceShown = job => {
    if (shown && shown !== job) release(shown);
    shown = job;
  };
  async function update(text) {
    if (!alive) return false;
    if (current && current !== shown) release(current);
    const job = { component: new Component(), target: target.ownerDocument.createElement("div") };
    job.target.className = "orbit-comment-render markdown-rendered";
    current = job;
    owner.addChild(job.component);
    target.setAttribute("aria-busy", "true");
    try {
      const path = typeof sourcePath === "function" ? sourcePath() : sourcePath;
      const safeSource = escapeInlineHtml(text || "");
      await MarkdownRenderer.render(app, safeSource, job.target, path, job.component);
      sanitizeCommentDom(job.target);
      if (!alive || current !== job) {
        release(job);
        return false;
      }
      target.replaceChildren();
      target.appendChild(job.target);
      replaceShown(job);
      return true;
    } catch {
      if (alive && current === job) {
        target.textContent = t("Preview unavailable. Your text is kept.");
        replaceShown(null);
      }
      release(job);
      return false;
    } finally {
      if (alive && current === job) target.setAttribute("aria-busy", "false");
    }
  }
  function dispose() {
    if (!alive) return;
    alive = false;
    if (current !== shown) release(current);
    release(shown);
    current = null;
    shown = null;
  }
  owner.register(dispose);
  return { update, dispose };
}

module.exports = { liveMarkdown, escapeInlineHtml, sanitizeCommentDom };
