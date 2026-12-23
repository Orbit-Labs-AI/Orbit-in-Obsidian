"use strict";

const { parseYaml, stringifyYaml } = require("obsidian");
const { splitFrontmatter } = require("../markdown/frontmatter");
const { canonicalAuthors, documentOwner } = require("./document-metadata");
const { ORDER, AGENT_ID, lineEnd, pageProperties, plan, rank, serialize } = require("./properties");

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

function remarkOf(line) {
  const reads = text => { try { return JSON.stringify(parseYaml(text)); } catch { return ""; } }, whole = reads(line);
  const found = whole && [...line.matchAll(/\s+#/g)].find(({ index }) => reads(line.slice(0, index)) === whole);
  return found ? line.slice(found.index) : "";
}

const inFlow = yaml => yaml.trimStart().startsWith("{");

function patchProperties(raw, changes, options = {}) {
  const page = splitFrontmatter(raw, parseYaml), eol = lineEnd(raw);
  if (!page.hasFrontmatter) {
    try { return `${serialize(changes).replace(/\n/g, eol)}${page.body}`; }
    catch { return `---${eol}${stringifyYaml(changes).trimEnd().replace(/\r?\n/g, eol)}${eol}---${eol}${page.body}`; }
  }
  if (!inFlow(page.frontmatter) && !raw.startsWith("...", page.to)) {
    const planned = planProperties(raw, page, changes, eol, options);
    if (planned !== null) return planned;
  }
  return editProperties(raw, page, changes, eol);
}

function planProperties(raw, page, changes, eol, { path = "", section = null, location = null } = {}) {
  try {
    const std = {}, other = {};
    for (const [k, v] of Object.entries(changes)) (ORDER.includes(k) ? std : other)[k] = v;
    const text = Object.keys(other).length ? editProperties(raw, page, other, eol) : raw;
    const res = plan(text, { path, section, location, patch: std });
    if (res.refused) return null;
    const { properties: after, body } = splitFrontmatter(res.text, parseYaml);
    if (body !== page.body) return null;
    const touched = new Set(res.changes.filter(c => c.key && !["format", "patch"].includes(c.what)).map(c => c.key));
    for (const k of new Set([...Object.keys(page.properties), ...Object.keys(after), ...Object.keys(changes)])) {
      const wanted = has(changes, k) ? changes[k] : page.properties[k];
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

function editLines(yaml, changes, eol) {
  const lines = yaml.match(/[^\n]*\n/g) || [];
  for (const [k, v] of Object.entries(changes)) {
    const hits = lines.map((line, idx) => (matchTopYamlKey(line, k) ? idx : -1)).filter(idx => idx >= 0);
    if (hits.length > 1) fail("Duplicate frontmatter key; preserve it for review.");
    const replacement = propertyLines(k, v);
    let start = hits[0], end = start;
    if (start === undefined) {
      const after = lines.findIndex(line => {
        const name = /^([^\s#-][^:]*):/.exec(line)?.[1]?.trim();
        return name !== undefined && rank(name) > rank(k);
      });
      start = end = after === -1 ? lines.length : after;
    } else {
      if (replacement.length === 1) replacement[0] += remarkOf(lines[start].replace(/\r?\n$/, ""));
      end = yamlValueEnd(lines, start);
    }
    lines.splice(start, end - start, ...replacement.map(line => line + eol));
  }
  return lines.join("");
}

function editProperties(raw, page, changes, eol) {
  const yaml = raw.slice(page.from, page.to), edited = inFlow(yaml) ? editFlowYaml(yaml, changes) : editLines(yaml, changes, eol);
  const next = raw.slice(0, page.from) + edited + raw.slice(page.to), after = splitFrontmatter(next, parseYaml), wanted = { ...page.properties, ...changes };
  const keys = [...new Set([...Object.keys(wanted), ...Object.keys(after.properties)])];
  if (after.body !== page.body || keys.some(k => !sameJson(wanted[k], after.properties[k]))) fail("Cannot safely patch this frontmatter; edit the source instead.");
  return next;
}

function createdProperties(input, actor, authorship) {
  const fm = { ...input }, owner = documentOwner(fm), named = has(fm, "Author") || has(fm, "orbit_author");
  const authors = has(fm, "Author") || fm.orbit_author ? canonicalAuthors(fm) : [];
  delete fm.orbit_author;
  delete fm.orbit_owner;
  if (has(fm, "origin") || has(fm, "orbit_reviewers")) {
    fm.Author = authors;
    if (owner && !has(fm, "Owner")) fm.Owner = owner;
    if (!fm.origin) fm.origin = "agent";
    return fm;
  }
  fm.Author = named ? authors : [authorship === "operator" ? actor : AGENT_ID];
  if (!has(fm, "Owner")) fm.Owner = owner || actor;
  for (const [k, v] of Object.entries(pageProperties(fm.Owner))) if (!has(fm, k)) fm[k] = v;
  return fm;
}

module.exports = { createdProperties, patchProperties };
