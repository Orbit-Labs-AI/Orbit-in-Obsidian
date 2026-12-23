"use strict";

const { splitFrontmatter, parseYamlKeyLine } = require("../../../../orbit-core/markdown/frontmatter");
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
const inUse = name => ORDER.includes(name) || /^orbit_/i.test(name);
const KIND_TAGS = Object.freeze([
  { tag: "orbit/log", type: "Log", same: ["Log", "Changelog"] },
  { tag: "orbit/agent", type: "Research", same: ["Research", "Summary"] },
]);
const MAX_LINES = 2000;
const KEY_LINE = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s"'#[\]{}&*!|>%@`,?-][^:]*):(?:[ \t]|$)/;
const QUOTED = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')$/;
const UNCERTAIN = /^[[\]{}&*!|>%@`#"']|^[-?](?:[ \t]|$)|[ \t]#|:(?:[ \t]|$)/;
const NOTHING = /^(?:~|null|Null|NULL)?$/;
const INLINE_ITEM = /[ \t]*("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^"',[\]{}][^,[\]{}]*)[ \t]*(,|$)/y;
const TEMPLATE = /<%|\{\{/;
const BLOCK_TEXT = /(?:^|[ \t])[|>][-+\d]*[ \t]*(?:#.*)?$/;
const OBSIDIAN_BLOCK = /^\uFEFF?---\r?\n(?:[\s\S]*\n)?---[ \t]*(?:\r?\n)?$/;
const REFUSALS = Object.freeze({
  duplicate: "a property stands there twice",
  comment: "a comment stands among the properties",
  syntax: "a line is no property",
  long: "the properties are too long to read",
  unreadable: "Obsidian cannot read these properties",
  locked: "the file cannot be read",
  different: "Obsidian would read another value afterwards",
});

function entriesOf(yaml) {
  const entries = [], names = new Set(), lines = yaml.split("\n");
  if (lines.length > MAX_LINES) return { refused: "long" };
  let blank = [];
  const endBlock = () => { if (entries.at(-1)?.lines.some(line => BLOCK_TEXT.test(line))) entries.at(-1).lines.push(...blank); blank = []; };
  for (const line of lines) {
    if (!line.trim()) { blank.push(line); continue; }
    if (/^[ \t]/.test(line) || /^-(?:[ \t]|$)/.test(line)) {
      if (!entries.length) return { refused: "syntax" };
      entries.at(-1).lines.push(...blank, line);
      blank = [];
      continue;
    }
    endBlock();
    if (line.startsWith("#")) return { refused: "comment" };
    const found = KEY_LINE.test(line) ? parseYamlKeyLine(line) : null;
    if (!found) return { refused: "syntax" };
    if (names.has(found.key)) return { refused: "duplicate" };
    names.add(found.key);
    entries.push({ name: found.key, rest: found.rest, lines: [line] });
  }
  endBlock();
  return { entries, refused: "" };
}

function scalarOf(text) {
  const plain = text.trim();
  if (NOTHING.test(plain)) return "";
  if (!QUOTED.test(plain)) return UNCERTAIN.test(plain) ? undefined : plain;
  if (plain[0] === "'") return plain.slice(1, -1).replace(/''/g, "'");
  try { return JSON.parse(plain); } catch { return undefined; }
}
function inlineItems(inner) {
  const items = [];
  for (let at = 0; inner.slice(at).trim(); at = INLINE_ITEM.lastIndex) {
    INLINE_ITEM.lastIndex = at;
    const found = INLINE_ITEM.exec(inner);
    if (!found) return undefined;
    items.push(found[1]);
  }
  return items;
}
function valueOf({ rest, lines }) {
  const more = lines.slice(1).filter(line => line.trim());
  if (!rest && !more.length) return null;
  if (lines.some(line => TEMPLATE.test(line))) return undefined;
  if (rest && more.length) return undefined;
  if (rest && !rest.startsWith("[")) return scalarOf(rest);
  if (rest && !rest.endsWith("]")) return undefined;
  const written = rest ? inlineItems(rest.slice(1, -1)) : more.map(line => /^[ \t]*-(?:[ \t]+(.*))?$/.exec(line)).map(item => item && (item[1] ?? ""));
  const items = written?.map(item => (item === null ? undefined : scalarOf(item)));
  return !items || items.includes(undefined) ? undefined : items.filter(Boolean);
}

function dateOf(text) {
  const found = /^(\d{4})([-/.])(\d{2})\2(\d{2})(?:(?:T|[ \t]+)\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:[ \t]*(?:Z|[AP]M|[-+]\d{2}(?::?\d{2})?))?)?$/i.exec(text.trim());
  if (!found) return undefined;
  const [, year, , month, day] = found, date = new Date(Date.UTC(+year, +month - 1, +day));
  return date.getUTCMonth() === +month - 1 && date.getUTCDate() === +day ? `${year}-${month}-${day}` : undefined;
}
const tagText = text => text.trim().replace(/^#+/, "");
const tagKey = text => tagText(String(text)).normalize("NFC").toLowerCase();
const pageType = text => PAGE_TYPES.find(type => type.toLowerCase() === tagKey(text));
const once = (items, key) => items.filter((item, at) => items.findIndex(other => key(other) === key(item)) === at);
const wordsIn = value => (Array.isArray(value) ? value : value.split(/[\s,]+/));

function tidy(field, value) {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (DATES.has(field)) return typeof value === "string" ? dateOf(value) : undefined;
  if (field === "tags") return once(wordsIn(value).map(tagText).filter(Boolean), tagKey);
  if (field === "cssclasses") return once(wordsIn(value).filter(Boolean), String);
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
  const found = new Map(), fields = new Map(), others = new Set(), renamed = [], emptied = [], kept = [];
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
      if (next !== null || MODEL.includes(field)) renamed.push({ from: entry.name, to: field });
      else emptied.push(entry.name);
    }
    if (own || value !== null || (MODEL.includes(field) && list.some(entry => !others.has(entry)))) fields.set(field, { value, own });
  }
  for (const { tag, type, same } of KIND_TAGS) {
    const tags = fields.get("tags"), types = fields.get("Types"), marks = (tags?.value || []).filter(item => tagKey(item) === tag || tagKey(item).startsWith(`${tag}/`));
    if (!marks.length || types?.lines) continue;
    tags.value = tags.value.filter(item => !marks.includes(item));
    if (!types?.value?.some(item => same.includes(item))) fields.set("Types", { value: tidy("Types", [...(types?.value || []), type]), own: types?.own });
    renamed.push(...marks.map(from => ({ from: `#${from}`, to: "Types" })));
  }
  return { fields, others: entries.filter(entry => others.has(entry)), renamed, emptied, kept };
}

function linesOf(field, { value, own }) {
  const before = own ? valueOf(own) : undefined;
  if (isEmpty(value)) return !MODEL.includes(field) || (own && !isEmpty(before)) ? [] : own?.lines || [`${field}:`];
  const inForm = LISTS.has(field) ? !own?.rest && Array.isArray(before) : typeof before === "string";
  return inForm && JSON.stringify(before) === JSON.stringify(value) ? own.lines : serialize({ [field]: value }).split("\n").slice(1, -2);
}

function valuesOf(yaml, read) {
  if (!read) return {};
  try {
    const values = read(`${yaml}\n`) ?? {};
    return typeof values === "object" && !Array.isArray(values) ? values : null;
  } catch { return null; }
}

function planProperties(text, { tags: dropped = new Set(), fields: unwanted = new Set(), set = {}, read: readYaml = null } = {}) {
  const source = String(text ?? ""), page = splitFrontmatter(source, null);
  const same = { changed: false, text: source, before: page.prefix, after: page.prefix, changes: [], tags: [], types: [], agents: [], others: [], kept: [], refused: "" };
  if (!page.hasFrontmatter && !Object.keys(set).length) return same;
  if (page.hasFrontmatter && !OBSIDIAN_BLOCK.test(page.prefix)) return { ...same, refused: "unreadable" };
  const read = page.hasFrontmatter ? entriesOf(page.frontmatter) : { entries: [], refused: "" };
  if (read.refused) return { ...same, refused: read.refused };
  if (read.entries.some(entry => entry.name === "excalidraw-plugin")) return { ...same, refused: "drawing" };
  const was = valuesOf(page.frontmatter, readYaml);
  if (!was) return { ...same, refused: "unreadable" };
  const { fields, others, renamed, emptied, kept } = gather(read.entries);
  const changes = [...renamed.map(({ from, to }) => ({ what: "renamed", from, to })), ...emptied.map(field => ({ what: "removed", field }))], named = new Set(renamed.map(({ to }) => to));
  const put = (field, value, what) => { fields.set(field, { value, own: fields.get(field)?.own }); changes.push({ what, field }); named.add(field); };
  for (const [field, value] of Object.entries(set)) put(field, value, "set");
  const added = fields.get("added")?.value, last = fields.get("updated");
  if (added && !last?.lines && !last?.value && !others.some(entry => fieldOf(entry.name) === "updated")) put("updated", added, "filled");
  if (renamed.some(({ from }) => from.startsWith("#"))) named.add("tags");
  const listed = fields.get("tags")?.value || [], keys = listed.map(tagKey);
  const gone = listed.filter(tag => dropped.has(tagKey(tag)) || keys.some(key => key.startsWith(`${tagKey(tag)}/`)));
  if (gone.length) {
    fields.get("tags").value = listed.filter(tag => !gone.includes(tag));
    changes.push(...gone.map(tag => ({ what: "tag", tag })));
    named.add("tags");
  }
  const lines = [], untouched = [];
  for (const field of ORDER.filter(name => fields.has(name))) {
    const { own, lines: asWritten } = fields.get(field), written = asWritten || linesOf(field, fields.get(field));
    if (asWritten) untouched.push(field);
    if (own && !named.has(field) && written.join("\n") !== own.lines.join("\n")) changes.push({ what: written.length ? "format" : "removed", field });
    lines.push(...written);
  }
  for (const entry of others) {
    if (unwanted.has(entry.name) && !inUse(entry.name)) changes.push({ what: "removed", field: entry.name });
    else { lines.push(...entry.lines); untouched.push(entry.name); }
  }
  const now = valuesOf(lines.join("\n"), readYaml);
  if (!now || untouched.some(name => JSON.stringify(was[name]) !== JSON.stringify(now[name]))) return { ...same, refused: "different" };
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
  others: others.filter(entry => !inUse(entry.name)).map(entry => ({ name: entry.name, value: entry.rest || entry.lines.slice(1).map(line => line.trim().replace(/^-\s*/, "")).filter(Boolean).join(", ") })),
});
function restoreProperties(text, { before, after }) {
  const source = String(text ?? ""), page = splitFrontmatter(source, null), now = page.hasFrontmatter ? page.prefix : source.startsWith("\uFEFF") ? "\uFEFF" : "";
  return now === after ? before + source.slice(after.length) : null;
}

const HAN = /^\p{Script=Han}/u;
const OTHER_SIGN = /[^\p{L}\p{M}\p{N}\s/_-]/u;
const SEGMENTS = new Intl.Segmenter("zh", { granularity: "word" });
const wordsOf = text => String(text).normalize("NFKC").toLowerCase().match(/\p{Script=Han}+|\p{N}+(?:\.\p{N}+)*|(?:(?!\p{Script=Han})\p{L}\p{M}*)+/gu) || [];
function holds(run, word, { first, last }) {
  if (run === undefined || !HAN.test(word) || run === word) return run === word;
  const edges = new Set([run.length, ...[...SEGMENTS.segment(run)].map(part => part.index)]);
  for (let at = run.indexOf(word); at >= 0; at = run.indexOf(word, at + 1)) {
    const end = at + word.length;
    if (edges.has(at) && edges.has(end) && (first || at === 0) && (last || end === run.length)) return true;
  }
  return false;
}
function says(text, tag) {
  const words = wordsOf(text), wanted = wordsOf(tag), whole = wanted.join("");
  if (!whole || OTHER_SIGN.test(tag)) return false;
  return words.some((_, at) => {
    if (wanted.every((word, i) => holds(words[at + i], word, { first: i === 0, last: i === wanted.length - 1 }))) return true;
    for (let i = at, joined = ""; i < words.length && joined.length < whole.length; i++) if ((joined += words[i]) === whole) return true;
    return false;
  });
}
function saidBy(tag, { path, types = [], agents = [] }) {
  const parts = path.split("/"), title = parts.pop().replace(/\.md$/i, "");
  return says(title, tag) || says(parts.join("/"), tag) || [...types, ...agents].some(value => says(value, tag));
}

module.exports = { MODEL, PAGE_TYPES, REFUSALS, FIELD_OF, inUse, planProperties, restoreProperties, tidy, tagKey, saidBy };
