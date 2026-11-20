"use strict";

/**
 * Linear frontmatter splitter, equivalence checker (`V3-16`), and bounded YAML key scanner (`PERF-04`).
 */

const MAX_FRONTMATTER_LINE = 4096;

/**
 * Parses a YAML scalar/list line without catastrophic regex backtracking (`PERF-04`).
 */
function parseYamlKeyLine(line) {
  const text = String(line ?? "");
  if (!text || text.length > MAX_FRONTMATTER_LINE) return null;
  if (/^\s*(?:#|$)/.test(text) || /^\s+-\s/.test(text)) return null;
  const colon = text.indexOf(":");
  if (colon <= 0) return null;
  const rawKey = text.slice(0, colon);
  if (/^\s/.test(rawKey)) return null;
  const key = rawKey.trim().replace(/^["']|["']$/g, "");
  if (!key) return null;
  const rest = text.slice(colon + 1).trim();
  return { key, rest };
}

/**
 * Bounded linear YAML frontmatter key/scalar parser for environments without external YAML libs.
 */
function parseSimpleFrontmatterYaml(yamlText) {
  const result = {};
  const lines = String(yamlText ?? "").split(/\r?\n/);
  let currentListKey = null;
  for (const line of lines) {
    if (line.length > MAX_FRONTMATTER_LINE) {
      currentListKey = null;
      continue;
    }
    const item = /^\s+-\s*(.*)$/.exec(line);
    if (item && currentListKey) {
      const val = item[1].trim().replace(/^["']|["']$/g, "");
      if (!Array.isArray(result[currentListKey])) result[currentListKey] = [];
      result[currentListKey].push(val);
      continue;
    }
    const kv = parseYamlKeyLine(line);
    if (!kv) {
      if (!/^\s*(?:#|$)/.test(line)) currentListKey = null;
      continue;
    }
    const { key, rest } = kv;
    if (rest === "" || rest === "[]") {
      result[key] = rest === "[]" ? [] : [];
      currentListKey = rest === "" ? key : null;
      continue;
    }
    currentListKey = null;
    if (rest === "true") result[key] = true;
    else if (rest === "false") result[key] = false;
    else if (rest === "null" || rest === "~") result[key] = null;
    else if (/^-?\d+(?:\.\d+)?$/.test(rest)) result[key] = Number(rest);
    else if (rest.startsWith("[") && rest.endsWith("]")) {
      result[key] = rest
        .slice(1, -1)
        .split(",")
        .map(part => part.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
    } else {
      result[key] = rest.replace(/^["']|["']$/g, "");
    }
  }
  return result;
}

/**
 * Splits BOM + YAML frontmatter block cleanly from Markdown body.
 */
function splitFrontmatter(raw, parseYaml = parseSimpleFrontmatterYaml) {
  const source = String(raw ?? "");
  const match = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(source);
  if (!match) {
    // Handle empty frontmatter block (`---\n---`).
    const emptyMatch = /^(?:\uFEFF)?---\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(source);
    if (!emptyMatch) {
      return { properties: {}, frontmatter: "", hasFrontmatter: false, body: source, prefix: "", offset: 0 };
    }
    const body = source.slice(emptyMatch[0].length);
    return {
      properties: {},
      frontmatter: "",
      hasFrontmatter: true,
      body,
      prefix: emptyMatch[0],
      offset: emptyMatch[0].split(/\r?\n/).length - 1,
    };
  }
  const properties = typeof parseYaml === "function" ? parseYaml(match[1]) || {} : {};
  if (!properties || Array.isArray(properties) || typeof properties !== "object") {
    throw new Error("Frontmatter must be an object.");
  }
  const body = source.slice(match[0].length);
  return {
    properties,
    frontmatter: match[1],
    hasFrontmatter: true,
    body,
    prefix: match[0],
    offset: match[0].split(/\r?\n/).length - 1,
  };
}

/**
 * Compares Markdown bodies modulo frontmatter, BOM, CRLF vs LF, and trailing blank lines (`V3-16`).
 */
function bodyEquivalent(a, b, parseYaml = null) {
  const extract = text => {
    const { body } = splitFrontmatter(text, parseYaml);
    return body.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\n+$/, "");
  };
  return extract(a) === extract(b);
}

module.exports = {
  MAX_FRONTMATTER_LINE,
  parseYamlKeyLine,
  parseSimpleFrontmatterYaml,
  splitFrontmatter,
  bodyEquivalent,
};
