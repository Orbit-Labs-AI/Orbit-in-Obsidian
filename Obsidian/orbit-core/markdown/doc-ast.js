"use strict";

const { parseFenceOpen, isFenceClose, isMathFenceLine, opensMathBlock, closesMathBlock, obsidianCommentMarks, startsObsidianComment } = require("./fences");
const { splitFrontmatter } = require("./frontmatter");

const DEFAULT_CACHE_LIMIT = 64;
const astCache = new Map();

function stripBom(text) {
  const s = String(text ?? "");
  return s.charCodeAt(0) === 0xfeff ? { text: s.slice(1), hadBom: true } : { text: s, hadBom: false };
}

function lineStartsOf(text) {
  const s = String(text ?? "");
  let count = 1;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) count += 1;
  const starts = new Int32Array(count);
  starts[0] = 0;
  let k = 1;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) starts[k++] = i + 1;
  return starts;
}

function offsetToLineCol(lineStarts, offset) {
  const pos = Math.max(0, Number(offset) || 0);
  let lo = 0, hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (lineStarts[mid] <= pos) lo = mid; else hi = mid - 1;
  }
  return { line: lo, col: pos - lineStarts[lo] };
}

function safeSlice(text, start = 0, end = undefined) {
  const s = String(text ?? ""), len = s.length;
  let a = Math.max(0, Math.min(len, start < 0 ? len + start : start));
  let b = end === undefined ? len : Math.max(a, Math.min(len, end < 0 ? len + end : end));
  if (a > 0 && a < len) {
    const c = s.charCodeAt(a), prev = s.charCodeAt(a - 1);
    if (c >= 0xdc00 && c <= 0xdfff && prev >= 0xd800 && prev <= 0xdbff) a -= 1;
  }
  if (b > a && b < len) {
    const c = s.charCodeAt(b - 1), next = s.charCodeAt(b);
    if (c >= 0xd800 && c <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) b -= 1;
  }
  return s.slice(a, b);
}

function compareIsoTime(a, b) {
  const ta = typeof a === "number" ? a : Date.parse(String(a ?? ""));
  const tb = typeof b === "number" ? b : Date.parse(String(b ?? ""));
  const fa = Number.isFinite(ta), fb = Number.isFinite(tb);
  if (fa && fb) return ta - tb;
  if (fa !== fb) return fa ? 1 : -1;
  const sa = String(a ?? ""), sb = String(b ?? "");
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function fastKey(text) {
  let h = 0x811c9dc5;
  const len = text.length, step = len > 1024 ? Math.floor(len / 512) : 1;
  for (let i = 0; i < len; i += step) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${len}:${h}:${text.slice(0, 16)}:${text.slice(-16)}`;
}

function skipCodeSpan(line, i) {
  let end = i;
  while (end < line.length && line[end] === "`") end++;
  const run = end - i;
  for (let at = line.indexOf("`", end); at >= 0; at = line.indexOf("`", at)) {
    let close = at;
    while (close < line.length && line[close] === "`") close++;
    if (close - at === run) return close;
    at = close;
  }
  return end;
}

function extractLinksFromLines(lines, lineStarts, lineMask) {
  const links = [];
  for (let ln = 0; ln < lines.length; ln++) {
    if (lineMask[ln]) continue;
    const line = lines[ln], base = lineStarts[ln];
    if (!line.includes("[")) continue;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === "\\") { i++; continue; }
      if (ch === "`") { i = skipCodeSpan(line, i) - 1; continue; }
      if (ch === "%" && line[i + 1] === "%") {
        const close = line.indexOf("%%", i + 2);
        if (close >= 0) { i = close + 1; continue; }
        break;
      }
      const embed = ch === "!";
      const at = embed ? i + 1 : i;
      if (line[at] !== "[") continue;
      if (line[at + 1] === "[") {
        const close = line.indexOf("]]", at + 2);
        if (close < 0) continue;
        const inner = line.slice(at + 2, close);
        const pipe = inner.indexOf("|");
        const dest = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
        const alias = pipe >= 0 ? inner.slice(pipe + 1).trim() : "";
        const hash = dest.indexOf("#");
        const target = (hash >= 0 ? dest.slice(0, hash) : dest).trim();
        const subpath = hash >= 0 ? dest.slice(hash) : "";
        links.push(Object.freeze({
          kind: "wikilink", embed, raw: line.slice(i, close + 2), target, subpath, alias,
          line: ln, from: base + i, to: base + close + 2,
        }));
        i = close + 1;
        continue;
      }
      let depth = 0, closeB = -1;
      for (let j = at; j < line.length; j++) {
        if (line[j] === "\\") { j++; continue; }
        if (line[j] === "[") depth++;
        else if (line[j] === "]" && --depth === 0) { closeB = j; break; }
      }
      if (closeB < 0 || line[closeB + 1] !== "(") continue;
      let pDepth = 0, closeP = -1, inAngle = line[closeB + 2] === "<";
      for (let j = closeB + 2; j < line.length; j++) {
        if (line[j] === "\\") { j++; continue; }
        if (inAngle) { if (line[j] === ">") inAngle = false; continue; }
        if (line[j] === "(") pDepth++;
        else if (line[j] === ")") { if (pDepth === 0) { closeP = j; break; } pDepth--; }
      }
      if (closeP < 0) continue;
      const innerDest = line.slice(closeB + 2, closeP).trim();
      const rawUrl = innerDest.startsWith("<") && innerDest.includes(">")
        ? innerDest.slice(1, innerDest.indexOf(">"))
        : innerDest.split(/\s+/)[0] || "";
      const hash = rawUrl.indexOf("#");
      const target = hash >= 0 ? rawUrl.slice(0, hash) : rawUrl;
      const subpath = hash >= 0 ? rawUrl.slice(hash) : "";
      links.push(Object.freeze({
        kind: "markdown", embed, raw: line.slice(i, closeP + 1), target, subpath,
        alias: line.slice(at + 1, closeB), line: ln, from: base + i, to: base + closeP + 1,
      }));
      i = closeP;
    }
  }
  return Object.freeze(links);
}

function parseDocument(raw, { key = "", maxCacheEntries = DEFAULT_CACHE_LIMIT } = {}) {
  const source = String(raw ?? "");
  const cacheKey = key ? `k:${key}` : `h:${fastKey(source)}`;
  const hit = astCache.get(cacheKey);
  if (hit && hit.raw === source) {
    astCache.delete(cacheKey);
    astCache.set(cacheKey, hit);
    return hit.ast;
  }
  const { text: noBom, hadBom } = stripBom(source);
  const eol = noBom.includes("\r\n") ? "\r\n" : "\n";
  const text = eol === "\r\n" ? noBom.replace(/\r\n/g, "\n") : noBom;
  const lines = text.split("\n");
  const lineStarts = lineStartsOf(text);
  const fm = splitFrontmatter(text);
  const lineMask = new Uint8Array(lines.length);
  const fmEndLine = fm.hasFrontmatter ? fm.offset : 0;
  for (let i = 0; i < fmEndLine && i < lines.length; i++) lineMask[i] |= 1;

  let fence = null, inMath = false, inHtmlComment = false, inObsComment = false;
  const headings = [];
  for (let i = fmEndLine; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      lineMask[i] |= 2;
      if (isFenceClose(line, fence)) fence = null;
      continue;
    }
    if (inMath) {
      lineMask[i] |= 4;
      if (closesMathBlock(line)) inMath = false;
      continue;
    }
    if (inHtmlComment) {
      lineMask[i] |= 8;
      const close = line.lastIndexOf("-->");
      if (close >= 0) {
        const reopen = line.indexOf("<!--", close + 3);
        if (reopen < 0) inHtmlComment = false;
      }
      continue;
    }
    if (inObsComment) {
      lineMask[i] |= 16;
      if (obsidianCommentMarks(line) % 2) inObsComment = false;
      continue;
    }
    const open = parseFenceOpen(line);
    if (open) { lineMask[i] |= 2; fence = open; continue; }
    if (isMathFenceLine(line)) { lineMask[i] |= 4; if (opensMathBlock(line)) inMath = true; continue; }
    const htmlStart = line.indexOf("<!--");
    if (htmlStart >= 0 && !line.slice(0, htmlStart).includes("`")) {
      const rest = line.slice(htmlStart + 4);
      const close = rest.lastIndexOf("-->");
      if (/^\s*<!--/.test(line)) lineMask[i] |= 8;
      if (close < 0 || rest.indexOf("<!--", close + 3) >= 0) inHtmlComment = true;
      if (lineMask[i] & 8) continue;
    }
    if (obsidianCommentMarks(line) % 2) {
      inObsComment = true;
      if (startsObsidianComment(line)) { lineMask[i] |= 16; continue; }
    }
    const hm = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
    if (hm) headings.push(Object.freeze({ line: i, level: hm[1].length, text: hm[2].trim(), offset: lineStarts[i] }));
  }

  const links = extractLinksFromLines(lines, lineStarts, lineMask);
  const terminator = fm.hasFrontmatter ? (fm.prefix.trimEnd().endsWith("...") ? "..." : "---") : "";
  const fmData = Object.create(null);
  if (fm.properties && typeof fm.properties === "object") {
    for (const [k, v] of Object.entries(fm.properties)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      fmData[k] = v;
    }
  }
  const ast = Object.freeze({
    text, eol, hadBom, lines: Object.freeze(lines), lineStarts,
    frontmatter: Object.freeze({
      present: fm.hasFrontmatter, startLine: 0, endLine: fmEndLine, endOffset: fm.prefix.length,
      terminator, raw: fm.frontmatter, data: Object.freeze(fmData),
    }),
    lineMask,
    blocks: Object.freeze([]),
    links,
    headings: Object.freeze(headings),
  });
  const limit = Math.max(1, Number(maxCacheEntries) || DEFAULT_CACHE_LIMIT);
  if (astCache.size >= limit) astCache.delete(astCache.keys().next().value);
  astCache.set(cacheKey, { raw: source, ast });
  return ast;
}

function clearAstCache() { astCache.clear(); }

function extractLinks(textOrAst) {
  if (textOrAst && typeof textOrAst === "object" && Array.isArray(textOrAst.links)) return textOrAst.links;
  return parseDocument(String(textOrAst ?? "")).links;
}

module.exports = { parseDocument, clearAstCache, extractLinks, stripBom, lineStartsOf, offsetToLineCol, safeSlice, compareIsoTime };
