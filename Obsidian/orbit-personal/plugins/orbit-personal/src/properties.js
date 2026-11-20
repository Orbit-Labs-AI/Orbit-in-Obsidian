"use strict";
// The order of the properties Orbit writes, and the writer of front matter for the files Orbit creates (the task list, a
// quarter page). The person's own notes are never reordered or reformatted: Split View places its `workspace` property by
// ORDER (the record service's api.properties.order), and a review step changes only its own properties through Obsidian's
// front matter writer (review.js).
//
// serialize() writes what Obsidian's own writer emits for the same values (Obsidian 1.15 writes front matter with the
// `yaml` package: block lists indented by two spaces, `[]` for an empty list, plain scalars where YAML reads them back as
// the same string, double quotes otherwise), so a later edit in the Properties panel never changes the format.

// Keys in this order come first; other keys keep their relative order after them.
const ORDER = Object.freeze([
  "added", "updated", "created",
  "origin", "status",
  "orbit_review", "orbit_reviewed",
  "orbit_kind", "orbit_period",
  "workspace",
  "aliases", "tags", "cssclasses",
  "sources",
  "editor-width",
]);
// The position of a key: its index in ORDER, or after every listed key.
const rank = key => { const index = ORDER.indexOf(key); return index === -1 ? ORDER.length : index; };
// A new object with the same entries in ORDER. Unlisted keys keep their relative order after the listed ones.
function ordered(frontmatter) {
  const keys = Object.keys(frontmatter || {});
  const sorted = keys.map((key, index) => ({ key, index })).sort((a, b) => rank(a.key) - rank(b.key) || a.index - b.index).map(item => item.key);
  const result = {};
  for (const key of sorted) result[key] = frontmatter[key];
  return result;
}

const NULL = /^(?:~|null|Null|NULL)$/, BOOL = /^(?:true|True|TRUE|false|False|FALSE)$/;
const INT = /^[-+]?[0-9]+$/, OCT = /^0o[0-7]+$/, HEX = /^0x[0-9a-fA-F]+$/;
const FLOAT = /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/, SPECIAL = /^(?:[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
// Whether YAML 1.2's core schema (Obsidian's reader) reads a plain text as something other than that text.
const resolves = text => NULL.test(text) || BOOL.test(text) || INT.test(text) || OCT.test(text) || HEX.test(text) || FLOAT.test(text) || SPECIAL.test(text);
// One value as Obsidian's writer emits it: a text that cannot be a plain scalar is double-quoted (single-quoted when it
// holds a double quote and no single quote).
function scalarText(value) {
  if (value === null) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = String(value);
  const plain = text !== "" && !/[\r\n]/.test(text) && !resolves(text)
    && !/^[\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|:[ \t]|[ \t]#|[\t :]$/.test(text);
  if (plain) return text;
  return text.includes('"') && !text.includes("'") ? `'${text}'` : JSON.stringify(text);
}
// The lines of one key. A date becomes YYYY-MM-DD; a nested value is refused.
function entryLines(key, value) {
  if (value instanceof Date) value = Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  if (Array.isArray(value)) return value.length ? [`${key}:`, ...value.map(item => `  - ${scalarText(item)}`)] : [`${key}: []`];
  if (value !== null && typeof value === "object") throw new Error(`The property ${key} holds a nested value.`);
  const text = scalarText(value);
  return [text ? `${key}: ${text}` : `${key}:`];
}
// Front matter for a new file: `---`, the keys in ORDER, `---`, each line ending in `\n`. Values are written as given; a
// nested object is refused (callers then write it with Obsidian's stringifyYaml).
function serialize(frontmatter = {}) {
  const lines = Object.entries(ordered(frontmatter)).flatMap(([key, value]) => entryLines(key, value));
  return `---\n${lines.map(line => `${line}\n`).join("")}---\n`;
}

module.exports = { ORDER, ordered, serialize };
