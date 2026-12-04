"use strict";

const MAX_FRONTMATTER_LINE = 4096;
const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function unquoteScalar(raw) {
  const s = String(raw ?? "").trim();
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
    try { return JSON.parse(s); } catch { return s.slice(1, -1); }
  }
  if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'") return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

function parseYamlKeyLine(line) {
  const text = String(line ?? "");
  if (!text || text.length > MAX_FRONTMATTER_LINE || /^\s*(?:#|$)/.test(text) || /^\s+-\s/.test(text) || /^\s/.test(text)) return null;
  let colon = -1;
  if (text[0] === '"' || text[0] === "'") {
    const q = text[0];
    for (let i = 1; i < text.length; i++) {
      if (q === '"' && text[i] === "\\") { i++; continue; }
      if (text[i] === q) { const after = text.slice(i + 1).match(/^\s*:/); if (after) colon = i + 1 + after[0].length - 1; break; }
    }
  } else {
    colon = text.indexOf(":");
  }
  if (colon <= 0) return null;
  const key = unquoteScalar(text.slice(0, colon));
  if (!key || PROTO_KEYS.has(key)) return null;
  return { key, rest: text.slice(colon + 1).trim() };
}

function splitFlowItems(inner) {
  const out = [];
  let cur = "", quote = "", escaped = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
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
  const result = {};
  const lines = String(yamlText ?? "").split(/\r?\n/);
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
        if (indent === 0) break;
        if (baseIndent < 0) baseIndent = indent;
        blockLines.push(next.slice(Math.min(indent, baseIndent)));
        i++;
      }
      while (blockLines.length && blockLines[blockLines.length - 1] === "") blockLines.pop();
      result[key] = folded ? blockLines.join(" ").replace(/\s+/g, " ").trim() : blockLines.join("\n");
      continue;
    }
    if (rest === "true") result[key] = true;
    else if (rest === "false") result[key] = false;
    else if (rest === "null" || rest === "~") result[key] = null;
    else if (/^-?\d+(?:\.\d+)?$/.test(rest)) result[key] = Number(rest);
    else if (rest.startsWith("[") && rest.endsWith("]")) result[key] = splitFlowItems(rest.slice(1, -1));
    else result[key] = unquoteScalar(rest);
  }
  return result;
}

function splitFrontmatter(raw, parseYaml = parseSimpleFrontmatterYaml) {
  const source = String(raw ?? "");
  const clean = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  const openMatch = /^---[ \t]*\r?\n/.exec(clean);
  if (!openMatch) return { properties: {}, frontmatter: "", hasFrontmatter: false, body: clean, prefix: "", offset: 0 };
  const bomLen = source.length - clean.length;
  const lines = clean.split(/\r?\n/);
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[i])) { closeIdx = i; break; }
  }
  if (closeIdx < 0) return { properties: {}, frontmatter: "", hasFrontmatter: false, body: clean, prefix: "", offset: 0 };
  const fmText = lines.slice(1, closeIdx).join("\n");
  let prefixEnd = openMatch[0].length;
  for (let i = 1; i <= closeIdx; i++) {
    const nl = clean.indexOf("\n", prefixEnd);
    prefixEnd = nl >= 0 ? nl + 1 : clean.length;
  }
  const prefix = source.slice(0, bomLen + prefixEnd);
  const body = source.slice(bomLen + prefixEnd);
  const offset = closeIdx + 1;
  if (!fmText) return { properties: {}, frontmatter: "", hasFrontmatter: true, body, prefix, offset };
  const properties = typeof parseYaml === "function" ? parseYaml(fmText) || {} : {};
  if (!properties || Array.isArray(properties) || typeof properties !== "object") throw new Error("Frontmatter must be an object.");
  return { properties, frontmatter: fmText, hasFrontmatter: true, body, prefix, offset };
}

function bodyEquivalent(a, b, parseYaml = null) {
  const extract = text => splitFrontmatter(text, parseYaml).body.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\n+$/, "");
  return extract(a) === extract(b);
}

module.exports = { MAX_FRONTMATTER_LINE, parseYamlKeyLine, parseSimpleFrontmatterYaml, splitFrontmatter, bodyEquivalent };
