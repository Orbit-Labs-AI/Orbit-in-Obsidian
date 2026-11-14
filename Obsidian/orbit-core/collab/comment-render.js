"use strict";

/**
 * Off-DOM serialized Markdown renderer for Collab comments and discussion threads (`V3-22`).
 * Sanitizes all rendered HTML output via `sanitizeRenderedDom`.
 */

const { Component, MarkdownRenderer } = require("obsidian");
const { t } = require("../runtime/i18n");
const { sanitizeRenderedDom } = require("../markdown/safe-markdown");

const BLOCKED_PROTOCOLS = /^(?:obsidian|file|javascript|vbscript|data):/i;
const REMOTE_MEDIA_URL = /^(?:https?:|\/\/)/i;
const SAFE_AUTOLINK = /^<(?:https?:\/\/|mailto:)[^\s<>]+>$/i;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;
const HTML_TAG = /<\/?[a-zA-Z!][^\n<>]*?>|<[^>\s]*(?:obsidian|file|javascript|vbscript|data):[^\s<>]*>/gi;
const MEDIA_TAGS = new Set(["IMG", "SOURCE", "PICTURE", "VIDEO", "AUDIO", "TRACK"]);
const URL_ATTRS = ["href", "xlink:href", "src", "action", "formaction", "poster", "data"];

function compactProtocol(value) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f\s]+/g, "");
}

function escapeTagSegment(segment) {
  return segment
    .replace(HTML_COMMENT, match => match.replace(/</g, "&lt;").replace(/>/g, "&gt;"))
    .replace(HTML_TAG, match => SAFE_AUTOLINK.test(match) ? match : match.replace(/</g, "&lt;").replace(/>/g, "&gt;"));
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

/**
 * Strips `obsidian://` / `file:` protocol links and remote tracking image/media beacons
 * from rendered comment DOM after `sanitizeRenderedDom` runs (`V3-22`).
 */
function sanitizeCommentDom(root) {
  sanitizeRenderedDom(root);
  if (!root || typeof root.querySelectorAll !== "function") return root;
  const nodes = Array.from(root.querySelectorAll("*"));
  for (const node of nodes) {
    if (!node || !node.parentNode) continue;
    const tag = String(node.tagName || "").toUpperCase();
    const attrs = node.attributes ? Array.from(node.attributes).map(a => a.name) : URL_ATTRS.filter(a => node.getAttribute?.(a) != null);
    let removeMedia = false;
    for (const attrName of attrs) {
      const name = String(attrName || "").toLowerCase();
      const val = String(node.getAttribute?.(attrName) ?? "");
      if (name === "srcset") {
        const urls = val.split(",").map(part => compactProtocol(part.trim().split(/\s+/)[0])).filter(Boolean);
        if (urls.some(u => BLOCKED_PROTOCOLS.test(u) || REMOTE_MEDIA_URL.test(u))) {
          node.removeAttribute?.(attrName);
          if (MEDIA_TAGS.has(tag)) removeMedia = true;
        }
        continue;
      }
      if (!URL_ATTRS.includes(name)) continue;
      const decoded = compactProtocol(val);
      if (BLOCKED_PROTOCOLS.test(decoded)) {
        node.removeAttribute?.(attrName);
        if (MEDIA_TAGS.has(tag)) removeMedia = true;
      } else if (MEDIA_TAGS.has(tag) && REMOTE_MEDIA_URL.test(decoded)) {
        node.removeAttribute?.(attrName);
        removeMedia = true;
      }
    }
    if (removeMedia) node.remove?.();
  }
  return root;
}

function liveMarkdown(app, owner, target, sourcePath = "") {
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
