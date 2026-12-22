"use strict";

const { parseYaml, stringifyYaml } = require("obsidian");
const { splitFrontmatter } = require("../markdown/frontmatter");
const { canonicalAuthors, documentOwner } = require("./document-metadata");
const { ORDER, AGENT_ID, pageProperties, plan, rank, serialize } = require("./properties");

const fail = msg => { throw new Error(msg); };
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function propertyLines(key, value) {
  try { return serialize({ [key]: value }).split("\n").slice(1, -2); }
  catch { return stringifyYaml({ [key]: value }).trimEnd().split(/\r?\n/); }
}

function matchTopYamlKey(line, key) {
  const m = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|([^\s#'":][^:]*))\s*:/.exec(line);
  if (!m) return false;
  if (m[1] !== undefined) { try { return JSON.parse(`"${m[1]}"`) === key; } catch { return m[1] === key; } }
  return m[2] !== undefined ? m[2].replace(/''/g, "'") === key : m[3].trim() === key;
}

function yamlValueEnd(lines, start) {
  const h = lines[start], rest = h.includes(":") ? h.slice(h.indexOf(":") + 1).trim() : "";
  const block = /^[|>][+-]?\d*(?:\s+#.*)?$/.test(rest);
  const cont = l => /^\s+\S/.test(l) || (!block && /^-\s/.test(l));
  let end = start + 1;
  while (end < lines.length) {
    if (cont(lines[end])) { end++; continue; }
    if (/^\s*$/.test(lines[end])) {
      let look = end + 1;
      while (look < lines.length && /^\s*$/.test(lines[look])) look++;
      if ((look < lines.length && cont(lines[look])) || (block && look >= lines.length)) { end = Math.min(look + 1, lines.length); continue; }
    }
    break;
  }
  return end;
}

function frontmatterBlock(parsed) {
  const open = /^(?:\uFEFF)?---\r?\n/.exec(parsed.prefix)[0], yaml = parsed.frontmatter || "";
  const tail = parsed.prefix.slice(open.length + yaml.length);
  return { open, yaml, tail, dotted: /^(?:\r?\n)?\.\.\./.test(tail) };
}

function patchProperties(raw, changes, options = {}) {
  const parsed = splitFrontmatter(raw, parseYaml), eol = raw.includes("\r\n") ? "\r\n" : "\n";
  if (!parsed.prefix) {
    try { return `${serialize(changes).replace(/\n/g, eol)}${raw}`; }
    catch { return `---${eol}${stringifyYaml(changes).trimEnd().replace(/\r?\n/g, eol)}${eol}---${eol}${raw}`; }
  }
  const block = frontmatterBlock(parsed);
  if (!block.yaml.trim().startsWith("{") && !block.dotted) {
    const planned = planProperties(raw, parsed, block, changes, eol, options);
    if (planned !== null) return planned;
  }
  return editProperties(parsed, block, changes, eol);
}

function planProperties(raw, parsed, block, changes, eol, { path = "", section = null, location = null } = {}) {
  try {
    const std = {}, other = {};
    for (const [k, v] of Object.entries(changes)) (ORDER.includes(k) ? std : other)[k] = v;
    const text = Object.keys(other).length ? editProperties(parsed, block, other, eol) : raw;
    const res = plan(text, { path, section, location, patch: std });
    if (res.refused) return null;
    const after = splitFrontmatter(res.text, parseYaml).properties;
    const touched = new Set(res.changes.filter(c => c.key && !["format", "patch"].includes(c.what)).map(c => c.key));
    for (const k of new Set([...Object.keys(parsed.properties), ...Object.keys(after), ...Object.keys(changes)])) {
      const wanted = has(changes, k) ? changes[k] : parsed.properties[k];
      if (!sameJson(after[k], wanted) && (has(changes, k) || !touched.has(k))) return null;
    }
    return res.text;
  } catch { return null; }
}

function editFlowYaml(yaml, changes) {
  const fields = new Map();
  let i = yaml.indexOf("{") + 1;
  while (i < yaml.length) {
    while (/[\s,]/.test(yaml[i] || "") && i < yaml.length) i++;
    if (yaml[i] === "}") break;
    const key = /^"(?:[^"\\]|\\.)*"\s*:/.exec(yaml.slice(i));
    if (!key) fail("Unsupported flow frontmatter; edit it in the source.");
    const name = JSON.parse(key[0].slice(0, key[0].lastIndexOf(":")).trim());
    i += key[0].length;
    while (/\s/.test(yaml[i] || "") && i < yaml.length) i++;
    const start = i;
    let depth = 0, quoted = false, escaped = false;
    for (; i < yaml.length; i++) {
      const ch = yaml[i];
      if (quoted) { escaped ? (escaped = false) : ch === "\\" ? (escaped = true) : ch === '"' && (quoted = false); continue; }
      if (ch === '"') quoted = true;
      else if (ch === "{" || ch === "[") depth++;
      else if (ch === "}" || ch === "]") { if (!depth) break; depth--; }
      else if (ch === "," && !depth) break;
    }
    if (fields.has(name)) fail("Duplicate frontmatter key; preserve it for review.");
    let end = i;
    while (/\s/.test(yaml[end - 1] || "") && end > start) end--;
    fields.set(name, { start, end });
  }
  const edits = Object.entries(changes).filter(([k]) => fields.has(k))
    .map(([k, v]) => ({ ...fields.get(k), value: JSON.stringify(v) })).sort((a, b) => b.start - a.start);
  for (const e of edits) yaml = yaml.slice(0, e.start) + e.value + yaml.slice(e.end);
  const add = Object.entries(changes).filter(([k]) => !fields.has(k));
  if (add.length) {
    const end = yaml.lastIndexOf("}");
    yaml = `${yaml.slice(0, end)}${fields.size ? "," : ""}${add.map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(",")}${yaml.slice(end)}`;
  }
  return yaml;
}

function editProperties(parsed, block, changes, eol) {
  let yaml = block.yaml;
  if (yaml.trim().startsWith("{")) {
    yaml = editFlowYaml(yaml, changes);
  } else {
    for (const [k, v] of Object.entries(changes)) {
      const lines = yaml ? yaml.split(/\r?\n/) : [];
      const hits = lines.map((line, idx) => (matchTopYamlKey(line, k) ? idx : -1)).filter(idx => idx >= 0);
      if (hits.length > 1) fail("Duplicate frontmatter key; preserve it for review.");
      const replacement = propertyLines(k, v);
      if (!hits.length) {
        const after = lines.findIndex(line => {
          const name = /^([^\s#-][^:]*):/.exec(line)?.[1]?.trim();
          return name !== undefined && rank(name) > rank(k);
        });
        lines.splice(after === -1 ? lines.length : after, 0, ...replacement);
      } else {
        const start = hits[0], end = yamlValueEnd(lines, start);
        const comment = /\s+#.*$/.exec(lines[start]);
        const rhs = lines[start].slice(lines[start].indexOf(":") + 1).trim();
        if (comment && replacement.length === 1 && !/^[|>][+-]?\d*/.test(rhs)) replacement[0] += comment[0];
        lines.splice(start, end - start, ...replacement);
      }
      yaml = lines.join(eol);
    }
  }
  const wanted = { ...parsed.properties, ...changes }, checked = parseYaml(yaml);
  for (const k of new Set([...Object.keys(wanted), ...Object.keys(checked || {})])) {
    if (!sameJson(wanted[k], checked?.[k])) fail("Cannot safely patch this frontmatter; edit the source instead.");
  }
  return `${block.open}${yaml}${block.yaml || !yaml || /^\r?\n/.test(block.tail) ? "" : eol}${block.tail}${parsed.body}`;
}

function createdProperties(input, actor, authorship) {
  const fm = { ...input }, owner = documentOwner(fm), named = has(fm, "Author") || has(fm, "orbit_author");
  delete fm.orbit_author;
  delete fm.orbit_owner;
  if (has(fm, "origin") || has(fm, "orbit_reviewers")) {
    fm.Author = named ? canonicalAuthors(fm) : [];
    if (owner && !has(fm, "Owner")) fm.Owner = owner;
    if (!fm.origin) fm.origin = "agent";
    return fm;
  }
  fm.Author = named ? canonicalAuthors(fm) : [authorship === "operator" ? actor : AGENT_ID];
  if (!has(fm, "Owner")) fm.Owner = owner || actor;
  for (const [k, v] of Object.entries(pageProperties(fm.Owner))) if (!has(fm, k)) fm[k] = v;
  return fm;
}

module.exports = { createdProperties, patchProperties };
