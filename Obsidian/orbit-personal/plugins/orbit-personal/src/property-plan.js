"use strict";

const { splitFrontmatter, parseYamlKeyLine, parseSimpleFrontmatterYaml } = require("../../../../orbit-core/markdown/frontmatter");
const { ORDER } = require("../../../core/property-order");
const { serialize } = require("./properties");

const PAGE_TYPES = Object.freeze(["Guide", "Plan", "Design", "Meeting", "Report", "Content", "Board", "Note", "Changelog", "Log", "Research", "Summary"]);
const MODEL = Object.freeze(["added", "updated", "Agent", "Types"]);
const DATES = new Set(["added", "updated"]);
const LISTS = new Set(["Agent", "Types", "aliases", "tags", "cssclasses", "sources"]);
const OTHER_NAMES = Object.freeze({
  added: ["created", "captured", "created_at", "created at", "date created", "date_created", "creation date", "creation_date", "date added", "date_added", "创建", "创建日期", "创建时间", "添加日期", "添加时间"],
  updated: ["modified", "updated_at", "updated at", "modified_at", "date modified", "date_modified", "last modified", "last_modified", "lastmod", "last updated", "last_updated", "更新", "更新日期", "更新时间", "修改日期", "修改时间"],
  Agent: ["agents"],
  Types: ["type"],
  aliases: ["alias"],
  tags: ["tag", "标签"],
  cssclasses: ["cssclass"],
});
const FIELD_OF = new Map([...DATES, ...LISTS].flatMap(field => [field, ...(OTHER_NAMES[field] || [])].map(name => [name.toLowerCase(), field])));
const fieldOf = name => FIELD_OF.get(name.toLowerCase()) || (ORDER.includes(name) ? name : "");
const KIND_TAGS = Object.freeze([
  { tag: "orbit/log", type: "Log", same: ["Log", "Changelog"] },
  { tag: "orbit/agent", type: "Research", same: ["Research", "Summary"] },
]);
const MAX_LINES = 2000;
const KEY_LINE = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s"'#[\]{}&*!|>%@`,?-][^:]*):(?:[ \t]|$)/;
const QUOTED = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')$/;
const UNCERTAIN = /^[[\]{}&*!|>%@`#]|[ \t]#|:(?:[ \t]|$)/;
const REFUSALS = Object.freeze({
  duplicate: "a property stands there twice",
  comment: "a comment stands among the properties",
  syntax: "a line is no property",
  long: "the properties are too long to read",
});

function entriesOf(yaml) {
  const entries = [], names = new Set(), lines = yaml.split("\n");
  if (lines.length > MAX_LINES) return { refused: "long" };
  let blank = [];
  for (const line of lines) {
    if (!line.trim()) { blank.push(line); continue; }
    if (/^[ \t]/.test(line) || /^-(?:[ \t]|$)/.test(line)) {
      if (!entries.length) return { refused: "syntax" };
      entries.at(-1).lines.push(...blank, line);
      blank = [];
      continue;
    }
    blank = [];
    if (line.startsWith("#")) return { refused: "comment" };
    const found = KEY_LINE.test(line) ? parseYamlKeyLine(line) : null;
    if (!found) return { refused: "syntax" };
    if (names.has(found.key)) return { refused: "duplicate" };
    names.add(found.key);
    entries.push({ name: found.key, rest: found.rest, lines: [line] });
  }
  return { entries, refused: "" };
}

function scalarOf(text) {
  const plain = text.trim();
  if (!plain) return "";
  if (!QUOTED.test(plain) && UNCERTAIN.test(plain)) return undefined;
  const value = parseSimpleFrontmatterYaml(`value: ${plain}`).value;
  return value === null || value === undefined ? "" : QUOTED.test(plain) ? String(value) : plain;
}
function valueOf({ rest, lines }) {
  const more = lines.slice(1).filter(line => line.trim());
  if (!rest && !more.length) return null;
  if (!rest) {
    const items = more.map(line => /^[ \t]*-(?:[ \t]+(.*))?$/.exec(line)).map(item => (item ? scalarOf(item[1] ?? "") : undefined));
    return items.includes(undefined) ? undefined : items.filter(Boolean);
  }
  if (more.length) return undefined;
  if (!rest.startsWith("[")) return scalarOf(rest);
  const inner = rest.endsWith("]") ? rest.slice(1, -1) : null;
  return inner === null || /[[\]{}]|(?:^|[ \t])#/.test(inner) ? undefined : parseSimpleFrontmatterYaml(`value: [${inner}]`).value.map(String);
}

function dateOf(text) {
  const found = /^(\d{4})([-/.])(\d{2})\2(\d{2})(?:[T ].*)?$/.exec(text.trim());
  if (!found) return undefined;
  const [, year, , month, day] = found, date = new Date(Date.UTC(+year, +month - 1, +day));
  return date.getUTCMonth() === +month - 1 && date.getUTCDate() === +day ? `${year}-${month}-${day}` : undefined;
}
const tagText = text => text.trim().replace(/^#+/, "");
const tagKey = text => tagText(String(text)).normalize("NFC").toLowerCase();
const pageType = text => PAGE_TYPES.find(type => type.toLowerCase() === tagKey(text));
const once = (items, key) => [...new Map(items.map(item => [key(item), item]).reverse()).values()].reverse();

function tidy(field, value) {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (DATES.has(field)) return typeof value === "string" ? dateOf(value) : undefined;
  if (field === "tags") return once((Array.isArray(value) ? value : value.split(/[\s,]+/)).map(tagText).filter(Boolean), tagKey);
  if (field === "aliases" && typeof value === "string" && value.includes(",")) return undefined;
  const items = Array.isArray(value) ? value : [value];
  if (field !== "Types") return once(items, String);
  const types = items.map(pageType);
  return types.includes(undefined) ? undefined : PAGE_TYPES.filter(type => types.includes(type));
}
const namesWork = value => (Array.isArray(value) ? value : [value]).every(item => typeof item === "string" && item.split(" · ").filter(part => part.trim()).length > 1);

const isEmpty = value => value === null || value.length === 0;
const rankOf = (field, name) => (name.toLowerCase() === field.toLowerCase() ? -1 : OTHER_NAMES[field].indexOf(name.toLowerCase()));

function gather(entries) {
  const found = new Map(), fields = new Map(), others = new Set(), renamed = [], kept = [];
  for (const entry of entries) {
    const field = fieldOf(entry.name);
    if (!field) others.add(entry);
    else if (!FIELD_OF.has(field.toLowerCase())) fields.set(field, { lines: entry.lines });
    else found.set(field, [...(found.get(field) || []), entry]);
  }
  for (const [field, list] of found) {
    const own = list.find(entry => entry.name === field), rest = list.filter(entry => entry !== own).sort((a, b) => rankOf(field, a.name) - rankOf(field, b.name));
    let value = own ? tidy(field, valueOf(own)) : null;
    if (value === undefined) {
      fields.set(field, { lines: own.lines });
      kept.push(field);
      for (const entry of rest) others.add(entry);
      continue;
    }
    for (const entry of rest) {
      const read = valueOf(entry), next = field === "Agent" && !namesWork(read) ? undefined : tidy(field, read);
      if (next === undefined || !(next === null || value === null || LISTS.has(field) || value === next)) { others.add(entry); continue; }
      if (next !== null) value = value !== null && LISTS.has(field) ? tidy(field, [...value, ...next]) : next;
      renamed.push({ from: entry.name, to: field });
    }
    if (own || value !== null) fields.set(field, { value, own });
  }
  for (const { tag, type, same } of KIND_TAGS) {
    const tags = fields.get("tags"), types = fields.get("Types"), marks = (tags?.value || []).filter(item => tagKey(item) === tag || tagKey(item).startsWith(`${tag}/`));
    if (!marks.length || types?.lines) continue;
    tags.value = tags.value.filter(item => !marks.includes(item));
    if (!types?.value?.some(item => same.includes(item))) fields.set("Types", { value: tidy("Types", [...(types?.value || []), type]), own: types?.own });
    renamed.push(...marks.map(from => ({ from: `#${from}`, to: "Types" })));
  }
  return { fields, others: entries.filter(entry => others.has(entry)), renamed, kept };
}

function linesOf(field, { value, own }) {
  const before = own ? valueOf(own) : undefined;
  if (isEmpty(value)) return own && MODEL.includes(field) && isEmpty(before) ? own.lines : [];
  const inForm = LISTS.has(field) ? !own?.rest && Array.isArray(before) : typeof before === "string";
  return inForm && JSON.stringify(before) === JSON.stringify(value) ? own.lines : serialize({ [field]: value }).split("\n").slice(1, -2);
}

function planProperties(text, { tags: dropped = new Set(), fields: unwanted = new Set(), set = {} } = {}) {
  const source = String(text ?? ""), page = splitFrontmatter(source, null);
  const same = { changed: false, text: source, before: page.prefix, after: page.prefix, changes: [], tags: [], types: [], agents: [], others: [], kept: [], refused: "" };
  if (!page.hasFrontmatter && !Object.keys(set).length) return same;
  const read = page.hasFrontmatter ? entriesOf(page.frontmatter) : { entries: [], refused: "" };
  if (read.refused) return { ...same, refused: read.refused };
  if (read.entries.some(entry => entry.name === "excalidraw-plugin")) return { ...same, refused: "drawing" };
  const { fields, others, renamed, kept } = gather(read.entries);
  const changes = renamed.map(({ from, to }) => ({ what: "renamed", from, to })), named = new Set(renamed.map(({ to }) => to));
  const put = (field, value, what) => { fields.set(field, { value, own: fields.get(field)?.own }); changes.push({ what, field }); named.add(field); };
  for (const [field, value] of Object.entries(set)) put(field, value, "set");
  const added = fields.get("added")?.value, last = fields.get("updated");
  if (added && !last?.lines && !last?.value) put("updated", added, "filled");
  if (renamed.some(({ from }) => from.startsWith("#"))) named.add("tags");
  const listed = fields.get("tags")?.value || [], keys = listed.map(tagKey);
  const gone = listed.filter(tag => dropped.has(tagKey(tag)) || keys.some(key => key.startsWith(`${tagKey(tag)}/`)));
  if (gone.length) {
    fields.get("tags").value = listed.filter(tag => !gone.includes(tag));
    changes.push(...gone.map(tag => ({ what: "tag", tag })));
    named.add("tags");
  }
  const lines = [];
  for (const field of ORDER.filter(name => fields.has(name))) {
    const { own, lines: asWritten } = fields.get(field), written = asWritten || linesOf(field, fields.get(field));
    if (own && !named.has(field) && written.join("\n") !== own.lines.join("\n")) changes.push({ what: written.length ? "format" : "removed", field });
    lines.push(...written);
  }
  for (const entry of others) {
    if (unwanted.has(entry.name)) changes.push({ what: "removed", field: entry.name });
    else lines.push(...entry.lines);
  }
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "", eol = /^\uFEFF?[^\n]*\r\n/.test(page.hasFrontmatter ? page.prefix : source) ? "\r\n" : "\n";
  const end = page.hasFrontmatter && !page.prefix.endsWith("\n") ? "" : eol, needed = lines.length > 0 || splitFrontmatter(bom + page.body, null).hasFrontmatter;
  const after = needed ? `${bom}---${eol}${lines.map(line => line + eol).join("")}---${end}` : bom;
  const before = page.hasFrontmatter ? page.prefix : bom;
  if (after === before) return { ...same, ...facts(fields, others, listed, kept) };
  if (!changes.length) changes.push({ what: "order" });
  return { ...same, ...facts(fields, others, listed, kept), changed: true, text: after + page.body, before, after, changes };
}
const facts = (fields, others, tags, kept) => ({
  tags, kept, types: fields.get("Types")?.value || [], agents: fields.get("Agent")?.value || [],
  others: others.map(entry => ({ name: entry.name, value: entry.rest || entry.lines.slice(1).map(line => line.trim().replace(/^-\s*/, "")).filter(Boolean).join(", ") })),
});
function restoreProperties(text, { before, after }) {
  const source = String(text ?? ""), page = splitFrontmatter(source, null), now = page.hasFrontmatter ? page.prefix : source.startsWith("\uFEFF") ? "\uFEFF" : "";
  return now === after ? before + source.slice(after.length) : null;
}

const HAN = /^\p{Script=Han}/u;
const wordsOf = text => String(text).normalize("NFKC").toLowerCase().match(/\p{Script=Han}+|\p{N}+|(?:(?!\p{Script=Han})\p{L})+/gu) || [];
function says(text, tag) {
  const words = wordsOf(text), wanted = wordsOf(tag), whole = wanted.join("");
  if (!whole) return false;
  return words.some((_, at) => {
    if (wanted.every((word, i) => words[at + i] !== undefined && (HAN.test(word) ? words[at + i].includes(word) : words[at + i] === word))) return true;
    for (let i = at, joined = ""; i < words.length && joined.length < whole.length; i++) if ((joined += words[i]) === whole) return true;
    return false;
  });
}
function saidBy(tag, { path, types = [], agents = [] }) {
  const parts = path.split("/"), title = parts.pop().replace(/\.md$/i, "");
  return says(title, tag) || says(parts.join("/"), tag) || [...types, ...agents].some(value => says(value, tag));
}

module.exports = { MODEL, PAGE_TYPES, REFUSALS, FIELD_OF, planProperties, restoreProperties, tidy, tagKey, saidBy };
