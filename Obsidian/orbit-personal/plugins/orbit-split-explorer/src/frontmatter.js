'use strict';

let TFile, TFolder;
try { ({ TFile, TFolder } = require('obsidian')); } catch {}

const { SECTIONS, TAG_KINDS } = require('./constants');
const { DEFAULTS } = require('./settings');
const { dateKey } = require('./rules');

function isFileItem(item) {
  return (TFile ? item instanceof TFile : false) || Boolean(item && typeof item.extension === 'string');
}

function isFolderItem(item) {
  return (TFolder ? item instanceof TFolder : false) || Boolean(item && Array.isArray(item.children));
}

function isRoot(item) {
  return isFolderItem(item) && (typeof item.isRoot === 'function' ? item.isRoot() : item.path === '/');
}

function isNote(item) {
  return isFileItem(item) && item.extension === 'md';
}

function kindOf(item) {
  if (isNote(item)) return 'note';
  return isFolderItem(item) ? 'folder' : 'file';
}

function describe(item) {
  return { path: item.path, name: item.name, folder: isFolderItem(item) };
}

// Reads a front matter key without regard to case, as Obsidian's property names do.
function propertyValue(frontmatter, key) {
  if (!frontmatter) return undefined;
  const wanted = key.toLowerCase();
  const actual = Object.keys(frontmatter).find((name) => name.toLowerCase() === wanted);
  return actual === undefined ? undefined : frontmatter[actual];
}

// The same, as { key, value } with the key as the note spells it, or null.
function propertyEntry(frontmatter, key) {
  if (!frontmatter) return null;
  const wanted = key.toLowerCase();
  const actual = Object.keys(frontmatter).find((name) => name.toLowerCase() === wanted);
  return actual === undefined ? null : { key: actual, value: frontmatter[actual] };
}

// Keys before the section property in Orbit's canonical property order (orbit-personal/src/properties.js).
const DEFAULT_BEFORE_SECTION_KEYS = Object.freeze([
  'added', 'updated', 'created', 'origin', 'status',
  'orbit_review', 'orbit_reviewed', 'orbit_kind', 'orbit_period',
]);
const KEYS_BEFORE_SECTION = new Set(DEFAULT_BEFORE_SECTION_KEYS);

function beforeSectionKeys(order, key = DEFAULTS.property) {
  if (!Array.isArray(order) || !order.length) return KEYS_BEFORE_SECTION;
  const normalized = order.map((name) => String(name).toLowerCase());
  const target = String(key || DEFAULTS.property).trim().toLowerCase();
  let idx = normalized.indexOf(target);
  if (idx < 0) idx = normalized.indexOf(DEFAULTS.property.toLowerCase());
  return idx >= 0 ? new Set(normalized.slice(0, idx)) : KEYS_BEFORE_SECTION;
}

// Sets a property in front matter: in place when the key is there, else right after the last key of `before` (lower-case
// names; the keys that come before the section property by default), first when there is none. Other keys keep their
// order.
function placeProperty(frontmatter, key, value, before = KEYS_BEFORE_SECTION) {
  if (Object.hasOwn(frontmatter, key)) { frontmatter[key] = value; return; }
  const entries = Object.entries(frontmatter);
  let at = 0;
  entries.forEach(([name], index) => { if (before.has(name.toLowerCase())) at = index + 1; });
  entries.splice(at, 0, [key, value]);
  for (const [name] of entries) delete frontmatter[name];
  for (const [name, item] of entries) frontmatter[name] = item;
}

// The kind one tag names: 'record' for orbit/log and its child tags, 'audit' for orbit/agent and its, else null.
function kindOfTag(value) {
  if (typeof value !== 'string') return null;
  const tag = value.trim().replace(/^#+/, '').toLowerCase();
  for (const [name, kind] of TAG_KINDS) if (tag === name || tag.startsWith(`${name}/`)) return kind;
  return null;
}

// The kind a note's front matter tags give it: 'record' for orbit/log, 'audit' for orbit/agent, or null. Reads `tags`
// or `tag` (any case), as a list or as text separated by commas or spaces, with or without '#'; inline tags never count.
function tagKindOf(frontmatter) {
  if (!frontmatter || typeof frontmatter !== 'object') return null;
  const raw = propertyValue(frontmatter, 'tags') ?? propertyValue(frontmatter, 'tag');
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/) : [];
  for (const value of list) {
    const kind = kindOfTag(value);
    if (kind) return kind;
  }
  return null;
}

// Sets a note's kind by its tags, in place: `set` true adds the kind's tag (orbit/log or orbit/agent) unless one of its
// tags is there and drops the other kind's tags; false drops the kind's tags. Other tags stay. The list goes to the
// note's own `tags` or `tag` key (any case; a new `tags` key goes after the section property `property` and aliases);
// an empty list removes the key.
function setKindTag(frontmatter, kind, set, property = DEFAULTS.property, order = null) {
  const keys = Object.keys(frontmatter);
  const key = keys.find((name) => name.toLowerCase() === 'tags') ?? keys.find((name) => name.toLowerCase() === 'tag') ?? 'tags';
  const raw = frontmatter[key];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/).filter(Boolean) : raw == null ? [] : [raw];
  const kept = list.filter((value) => {
    const own = kindOfTag(value);
    return !own || (set ? own === kind : own !== kind);
  });
  if (set && !kept.some((value) => kindOfTag(value) === kind)) kept.push(TAG_KINDS.find(([, each]) => each === kind)[0]);
  if (kept.length) {
    let before;
    if (Array.isArray(order) && order.some((name) => String(name).toLowerCase() === 'tags')) {
      before = beforeSectionKeys(order, 'tags');
      before.add(String(property).toLowerCase());
    } else {
      before = new Set([...beforeSectionKeys(order, property), String(property).toLowerCase(), 'aliases']);
    }
    placeProperty(frontmatter, key, kept, before);
  } else delete frontmatter[key];
  return frontmatter;
}

// The step of a page that waits for review, from its front matter: 'pending' while it holds `status: review` and
// `orbit_review` is absent or `pending`, 'revised' while `orbit_review` is `revised`; null for every other page (changes
// requested, approved, or no review at all).
function reviewStateOf(frontmatter) {
  if (!frontmatter || typeof frontmatter !== 'object' || frontmatter.status !== 'review') return null;
  const step = frontmatter.orbit_review;
  if (step === undefined || step === null || step === '' || step === 'pending') return 'pending';
  return step === 'revised' ? 'revised' : null;
}

// The order in which a pane's tree lists two files, by their paths: folder by folder, folders before files, names that
// begin with a date newest first while `newest` (setting newestFirst) is on, other names alphabetically.
function treeOrder(a, b, newest = true) {
  const left = String(a).split('/'), right = String(b).split('/');
  for (let at = 0; at < Math.min(left.length, right.length); at++) {
    if (left[at] === right[at]) continue;
    const folder = at < left.length - 1, other = at < right.length - 1;
    if (folder !== other) return folder ? -1 : 1;
    const x = folder ? left[at] : left[at].replace(/\.md$/i, ''), y = other ? right[at] : right[at].replace(/\.md$/i, '');
    const dx = newest ? dateKey(x) : null, dy = newest ? dateKey(y) : null;
    if (dx !== null && dy !== null && dx !== dy) return dx < dy ? 1 : -1;
    return x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' }) || (x < y ? -1 : 1);
  }
  return left.length - right.length;
}

function toSection(value) {
  if (Array.isArray(value) && value.length === 1) value = value[0];
  if (typeof value !== 'string') return null;
  const section = value.trim().toLowerCase();
  return SECTIONS.includes(section) ? section : null;
}

module.exports = {
  isFileItem,
  isFolderItem,
  isRoot,
  isNote,
  kindOf,
  describe,
  propertyValue,
  propertyEntry,
  DEFAULT_BEFORE_SECTION_KEYS,
  KEYS_BEFORE_SECTION,
  beforeSectionKeys,
  placeProperty,
  kindOfTag,
  tagKindOf,
  setKindTag,
  reviewStateOf,
  treeOrder,
  toSection,
};
