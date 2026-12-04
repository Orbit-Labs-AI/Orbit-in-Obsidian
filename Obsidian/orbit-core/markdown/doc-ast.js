"use strict";

const { parseFenceOpen, isFenceClose, isMathFenceLine, opensMathBlock, closesMathBlock, codeSpanEnd, obsidianCommentMarks, startsObsidianComment } = require("./fences");
const { splitFrontmatter } = require("./frontmatter");

const DEFAULT_CACHE_LIMIT = 64, PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]), astCache = new Map();

function stripBom(text) {
  const s = String(text ?? "");
  return s.charCodeAt(0) === 0xfeff ? { text: s.slice(1), hadBom: true } : { text: s, hadBom: false };
}
function lineStartsOf(text) {
  const s = String(text ?? "");
  let count = 1;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) count++;
  const starts = new Int32Array(count);
  for (let i = 0, k = 1; i < s.length; i++) if (s.charCodeAt(i) === 10) starts[k++] = i + 1;
  return starts;
}
function offsetToLineCol(lineStarts, offset) {
  const pos = Math.max(0, Number(offset) || 0);
  let lo = 0, hi = lineStarts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >>> 1; if (lineStarts[mid] <= pos) lo = mid; else hi = mid - 1; }
  return { line: lo, col: pos - lineStarts[lo] };
}
function safeSlice(text, start = 0, end = undefined) {
  const s = String(text ?? ""), len = s.length;
  let a = Math.max(0, Math.min(len, start < 0 ? len + start : start));
  let b = end === undefined ? len : Math.max(a, Math.min(len, end < 0 ? len + end : end));
  if (a > 0 && a < len && s.charCodeAt(a) >= 0xdc00 && s.charCodeAt(a) <= 0xdfff && s.charCodeAt(a - 1) >= 0xd800 && s.charCodeAt(a - 1) <= 0xdbff) a--;
  if (b > a && b < len && s.charCodeAt(b - 1) >= 0xd800 && s.charCodeAt(b - 1) <= 0xdbff && s.charCodeAt(b) >= 0xdc00 && s.charCodeAt(b) <= 0xdfff) b--;
  return s.slice(a, b);
}
function isFastIsoUtc(s) {
  return typeof s === "string" && s.length === 24 && s.charCodeAt(23) === 90 && s.charCodeAt(10) === 84
    && s.charCodeAt(4) === 45 && s.charCodeAt(7) === 45 && s.charCodeAt(0) >= 48 && s.charCodeAt(0) <= 57;
}
function compareIsoTime(a, b) {
  if (isFastIsoUtc(a) && isFastIsoUtc(b)) return a < b ? -1 : a > b ? 1 : 0;
  const ta = typeof a === "number" ? a : Date.parse(String(a ?? "")), tb = typeof b === "number" ? b : Date.parse(String(b ?? ""));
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
const splitSubpath = url => { const hash = url.indexOf("#"); return hash >= 0 ? [url.slice(0, hash), url.slice(hash)] : [url, ""]; };

function extractLinksFromLines(lines, lineStarts, lineMask) {
  const links = [];
  for (let ln = 0; ln < lines.length; ln++) {
    if (lineMask[ln]) continue;
    const line = lines[ln], base = lineStarts[ln];
    if (!line.includes("[")) continue;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === "\\") { i++; continue; }
      if (ch === "`") { i = codeSpanEnd(line, i) - 1; continue; }
      if (ch === "%" && line[i + 1] === "%") { const close = line.indexOf("%%", i + 2); if (close >= 0) { i = close + 1; continue; } break; }
      const embed = ch === "!", at = embed ? i + 1 : i;
      if (line[at] !== "[") continue;
      if (line[at + 1] === "[") {
        const close = line.indexOf("]]", at + 2);
        if (close < 0) continue;
        const inner = line.slice(at + 2, close), pipe = inner.indexOf("|");
        const [rawT, subpath] = splitSubpath((pipe >= 0 ? inner.slice(0, pipe) : inner).trim());
        links.push(Object.freeze({
          kind: "wikilink", embed, raw: line.slice(i, close + 2), target: rawT.trim(), subpath,
          alias: pipe >= 0 ? inner.slice(pipe + 1).trim() : "", line: ln, from: base + i, to: base + close + 2,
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
      const rawUrl = innerDest.startsWith("<") && innerDest.includes(">") ? innerDest.slice(1, innerDest.indexOf(">")) : innerDest.split(/\s+/)[0] || "";
      const [target, subpath] = splitSubpath(rawUrl);
      links.push(Object.freeze({ kind: "markdown", embed, raw: line.slice(i, closeP + 1), target, subpath, alias: line.slice(at + 1, closeB), line: ln, from: base + i, to: base + closeP + 1 }));
      i = closeP;
    }
  }
  return Object.freeze(links);
}

function parseDocument(raw, { key = "", maxCacheEntries = DEFAULT_CACHE_LIMIT } = {}) {
  const source = String(raw ?? ""), cacheKey = key ? `k:${key}` : `h:${fastKey(source)}`, hit = astCache.get(cacheKey);
  if (hit && hit.raw === source) { astCache.delete(cacheKey); astCache.set(cacheKey, hit); return hit.ast; }
  const { text: noBom, hadBom } = stripBom(source), eol = noBom.includes("\r\n") ? "\r\n" : "\n";
  const text = eol === "\r\n" ? noBom.replace(/\r\n/g, "\n") : noBom, lines = text.split("\n"), lineStarts = lineStartsOf(text);
  const fm = splitFrontmatter(text), lineMask = new Uint8Array(lines.length), fmEndLine = fm.hasFrontmatter ? fm.offset : 0;
  for (let i = 0; i < fmEndLine && i < lines.length; i++) lineMask[i] |= 1;
  let fence = null, inMath = false, inHtmlComment = false, inObsComment = false;
  const headings = [];
  for (let i = fmEndLine; i < lines.length; i++) {
    const line = lines[i];
    if (fence) { lineMask[i] |= 2; if (isFenceClose(line, fence)) fence = null; continue; }
    if (inMath) { lineMask[i] |= 4; if (closesMathBlock(line)) inMath = false; continue; }
    if (inHtmlComment) {
      lineMask[i] |= 8;
      const close = line.lastIndexOf("-->");
      if (close >= 0 && line.indexOf("<!--", close + 3) < 0) inHtmlComment = false;
      continue;
    }
    if (inObsComment) { lineMask[i] |= 16; if (obsidianCommentMarks(line) % 2) inObsComment = false; continue; }
    const open = parseFenceOpen(line);
    if (open) { lineMask[i] |= 2; fence = open; continue; }
    if (isMathFenceLine(line)) { lineMask[i] |= 4; if (opensMathBlock(line)) inMath = true; continue; }
    const htmlStart = line.indexOf("<!--");
    if (htmlStart >= 0 && !line.slice(0, htmlStart).includes("`")) {
      const rest = line.slice(htmlStart + 4), close = rest.lastIndexOf("-->");
      if (/^\s*<!--/.test(line)) lineMask[i] |= 8;
      if (close < 0 || rest.indexOf("<!--", close + 3) >= 0) inHtmlComment = true;
      if (lineMask[i] & 8) continue;
    }
    if (obsidianCommentMarks(line) % 2) { inObsComment = true; if (startsObsidianComment(line)) { lineMask[i] |= 16; continue; } }
    const hm = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
    if (hm) headings.push(Object.freeze({ line: i, level: hm[1].length, text: hm[2].trim(), offset: lineStarts[i] }));
  }
  const fmData = Object.create(null);
  if (fm.properties && typeof fm.properties === "object") {
    for (const [k, v] of Object.entries(fm.properties)) if (!PROTO_KEYS.has(k)) fmData[k] = v;
  }
  const ast = Object.freeze({
    text, eol, hadBom, lines: Object.freeze(lines), lineStarts,
    frontmatter: Object.freeze({
      present: fm.hasFrontmatter, startLine: 0, endLine: fmEndLine, endOffset: fm.prefix.length,
      terminator: fm.hasFrontmatter ? (fm.prefix.trimEnd().endsWith("...") ? "..." : "---") : "",
      raw: fm.frontmatter, data: Object.freeze(fmData),
    }),
    lineMask, blocks: Object.freeze([]), links: extractLinksFromLines(lines, lineStarts, lineMask), headings: Object.freeze(headings),
  });
  if (astCache.size >= Math.max(1, Number(maxCacheEntries) || DEFAULT_CACHE_LIMIT)) astCache.delete(astCache.keys().next().value);
  astCache.set(cacheKey, { raw: source, ast });
  return ast;
}

const clearAstCache = () => astCache.clear();
const extractLinks = textOrAst => (textOrAst && typeof textOrAst === "object" && Array.isArray(textOrAst.links) ? textOrAst.links : parseDocument(String(textOrAst ?? "")).links);

module.exports = { parseDocument, clearAstCache, extractLinks, stripBom, lineStartsOf, offsetToLineCol, safeSlice, compareIsoTime };
