"use strict";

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
const rank = key => { const index = ORDER.indexOf(key); return index === -1 ? ORDER.length : index; };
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
const resolves = text => NULL.test(text) || BOOL.test(text) || INT.test(text) || OCT.test(text) || HEX.test(text) || FLOAT.test(text) || SPECIAL.test(text);
function scalarText(value) {
  if (value === null) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = String(value);
  const plain = text !== "" && !/[\r\n]/.test(text) && !resolves(text)
    && !/^[\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|:[ \t]|[ \t]#|[\t :]$/.test(text);
  if (plain) return text;
  return text.includes('"') && !text.includes("'") ? `'${text}'` : JSON.stringify(text);
}
function entryLines(key, value) {
  if (value instanceof Date) value = Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  if (Array.isArray(value)) return value.length ? [`${key}:`, ...value.map(item => `  - ${scalarText(item)}`)] : [`${key}: []`];
  if (value !== null && typeof value === "object") throw new Error(`The property ${key} holds a nested value.`);
  const text = scalarText(value);
  return [text ? `${key}: ${text}` : `${key}:`];
}
function serialize(frontmatter = {}) {
  const lines = Object.entries(ordered(frontmatter)).flatMap(([key, value]) => entryLines(key, value));
  return `---\n${lines.map(line => `${line}\n`).join("")}---\n`;
}

module.exports = { ORDER, ordered, serialize };
