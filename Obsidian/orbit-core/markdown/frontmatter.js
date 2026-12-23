"use strict";

const MAX_FRONTMATTER_LINE = 4096;
const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function unquoteScalar(raw) {
  const s = String(raw ?? "").trim();
  if (s.length >= 2 && s[0] === '"' && s.at(-1) === '"') { try { return JSON.parse(s); } catch { return s.slice(1, -1); } }
  if (s.length >= 2 && s[0] === "'" && s.at(-1) === "'") return s.slice(1, -1).replace(/''/g, "'");
  return s;
}
function parseYamlKeyLine(line) {
  const text = String(line ?? "");
  if (!text || text.length > MAX_FRONTMATTER_LINE || /^\s*(?:#|$)/.test(text) || /^\s/.test(text)) return null;
  let colon = -1;
  if (text[0] === '"' || text[0] === "'") {
    const q = text[0];
    for (let i = 1; i < text.length; i++) {
      if (q === '"' && text[i] === "\\") { i++; continue; }
      if (text[i] === q) { const after = /^\s*:/.exec(text.slice(i + 1)); if (after) colon = i + after[0].length; break; }
    }
  } else colon = text.indexOf(":");
  if (colon <= 0) return null;
  const key = unquoteScalar(text.slice(0, colon));
  return !key || PROTO_KEYS.has(key) ? null : { key, rest: text.slice(colon + 1).trim() };
}
function splitFlowItems(inner) {
  const out = [];
  let cur = "", quote = "", escaped = false;
  for (const ch of inner) {
    if (escaped) { cur += ch; escaped = false; continue; }
    if (quote === '"' && ch === "\\") { cur += ch; escaped = true; continue; }
    if (quote) { cur += ch; if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === ",") { const v = unquoteScalar(cur); if (v) out.push(v); cur = ""; continue; }
    cur += ch;
  }
  const last = unquoteScalar(cur);
  if (last) out.push(last);
  return out;
}
function parseSimpleFrontmatterYaml(yamlText) {
  const result = {}, lines = String(yamlText ?? "").split(/\r?\n/);
  let currentListKey = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > MAX_FRONTMATTER_LINE) { currentListKey = null; continue; }
    const item = /^\s+-\s*(.*)$/.exec(line) || /^-(?:\s+(.*))?$/.exec(line);
    if (item && currentListKey && !PROTO_KEYS.has(currentListKey)) {
      if (!Array.isArray(result[currentListKey])) result[currentListKey] = [];
      result[currentListKey].push(unquoteScalar(item[1] || ""));
      continue;
    }
    const kv = parseYamlKeyLine(line);
    if (!kv) { if (!/^\s*(?:#|$)/.test(line)) currentListKey = null; continue; }
    const { key, rest } = kv;
    if (PROTO_KEYS.has(key)) { currentListKey = null; continue; }
    if (rest === "" || rest === "[]") { result[key] = []; currentListKey = rest === "" ? key : null; continue; }
    currentListKey = null;
    if (/^[|>][+-]?\d*$/.test(rest)) {
      const folded = rest[0] === ">", blockLines = [];
      let baseIndent = -1;
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (!next.trim()) { blockLines.push(""); i++; continue; }
        const indent = /^ +/.exec(next)?.[0].length || 0;
        if (!indent) break;
        if (baseIndent < 0) baseIndent = indent;
        blockLines.push(next.slice(Math.min(indent, baseIndent)));
        i++;
      }
      while (blockLines.length && blockLines.at(-1) === "") blockLines.pop();
      result[key] = folded ? blockLines.join(" ").replace(/\s+/g, " ").trim() : blockLines.join("\n");
      continue;
    }
    result[key] = rest === "true" ? true : rest === "false" ? false : (rest === "null" || rest === "~") ? null
      : /^-?\d+(?:\.\d+)?$/.test(rest) ? Number(rest)
      : rest.startsWith("[") && rest.endsWith("]") ? splitFlowItems(rest.slice(1, -1)) : unquoteScalar(rest);
  }
  return result;
}
const closesFrontmatter = line => /^(?:---|\.\.\.)[ \t]*\r?$/.test(line);
const opensFrontmatter = line => /^\uFEFF?---\r?$/.test(line ?? "");
const frontmatterLastLine = lines => (opensFrontmatter(lines[0]) ? lines.findIndex((line, at) => at > 0 && closesFrontmatter(line)) : -1);
function frontmatterEnd(doc) {
  if (doc.lines < 2 || !opensFrontmatter(doc.line(1).text)) return 0;
  for (let n = 2, last = Math.min(doc.lines, 2000); n <= last; n++) if (closesFrontmatter(doc.line(n).text)) return doc.line(n).to;
  return 0;
}
function textFrontmatterEnd(text) {
  const src = String(text ?? ""), nl0 = src.indexOf("\n");
  if (nl0 < 0 || !opensFrontmatter(src.slice(0, nl0))) return 0;
  for (let n = 1, off = nl0 + 1; n < 2000 && off <= src.length; n++) {
    const nl = src.indexOf("\n", off), end = nl < 0 ? src.length : nl;
    if (closesFrontmatter(src.slice(off, end))) return end;
    if (nl < 0) break;
    off = nl + 1;
  }
  return 0;
}
const withoutBlock = (source, bomLen) => ({ properties: {}, frontmatter: "", hasFrontmatter: false, body: source.slice(bomLen), prefix: "", offset: 0 });
function splitFrontmatter(raw, parseYaml = parseSimpleFrontmatterYaml) {
  const source = String(raw ?? ""), bomLen = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (source.charCodeAt(bomLen) !== 45 || source.charCodeAt(bomLen + 1) !== 45 || source.charCodeAt(bomLen + 2) !== 45) return withoutBlock(source, bomLen);
  const firstNl = source.indexOf("\n", bomLen);
  if (firstNl < 0) return withoutBlock(source, bomLen);
  let firstEnd = firstNl;
  if (firstEnd > bomLen && source.charCodeAt(firstEnd - 1) === 13) firstEnd--;
  for (let i = bomLen + 3; i < firstEnd; i++) {
    const c = source.charCodeAt(i);
    if (c !== 32 && c !== 9) return withoutBlock(source, bomLen);
  }
  let at = firstNl + 1, lineIdx = 1, closeStart = -1, prefixEnd = -1;
  while (at <= source.length) {
    const nl = source.indexOf("\n", at), end = nl < 0 ? source.length : nl;
    let trimEnd = end;
    if (trimEnd > at && source.charCodeAt(trimEnd - 1) === 13) trimEnd--;
    if (trimEnd - at >= 3) {
      const c0 = source.charCodeAt(at);
      if ((c0 === 45 && source.charCodeAt(at + 1) === 45 && source.charCodeAt(at + 2) === 45)
        || (c0 === 46 && source.charCodeAt(at + 1) === 46 && source.charCodeAt(at + 2) === 46)) {
        let onlyWs = true;
        for (let i = at + 3; i < trimEnd; i++) { const c = source.charCodeAt(i); if (c !== 32 && c !== 9) { onlyWs = false; break; } }
        if (onlyWs) { closeStart = at; prefixEnd = nl < 0 ? source.length : nl + 1; break; }
      }
    }
    if (nl < 0) break;
    at = nl + 1;
    lineIdx++;
  }
  if (closeStart < 0) return withoutBlock(source, bomLen);
  const from = firstNl + 1, to = closeStart;
  let fmSlice = source.slice(from, to);
  if (fmSlice.endsWith("\n")) fmSlice = fmSlice.slice(0, -1);
  if (fmSlice.endsWith("\r")) fmSlice = fmSlice.slice(0, -1);
  const fmText = fmSlice.includes("\r") ? fmSlice.replace(/\r\n/g, "\n") : fmSlice;
  const prefix = source.slice(0, prefixEnd), body = source.slice(prefixEnd), offset = lineIdx + 1;
  if (!fmText) return { properties: {}, frontmatter: "", hasFrontmatter: true, body, prefix, offset, from, to };
  const properties = typeof parseYaml === "function" ? parseYaml(fmText) || {} : {};
  if (!properties || Array.isArray(properties) || typeof properties !== "object") throw new Error("Frontmatter must be an object.");
  return { properties, frontmatter: fmText, hasFrontmatter: true, body, prefix, offset, from, to };
}
function bodyEquivalent(a, b, parseYaml = null) {
  const norm = text => splitFrontmatter(text, parseYaml).body.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\n+$/, "");
  return norm(a) === norm(b);
}

module.exports = { MAX_FRONTMATTER_LINE, parseYamlKeyLine, parseSimpleFrontmatterYaml, opensFrontmatter, closesFrontmatter, frontmatterLastLine, frontmatterEnd, textFrontmatterEnd, splitFrontmatter, bodyEquivalent };
