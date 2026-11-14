'use strict';

const { TFile, TFolder } = require('obsidian');
const { AGENT, HUMAN, SECTIONS, BIT, KINDS, TAG_KINDS } = require('./constants');
const { parseRules, parseKindRules, ruleMatch, ruleSection, ruleKind, dateKey } = require('./rules');

// Core (Personal-safe) property placement order used only when a suite canonical order array is not supplied.
const CORE_PROPERTY_ORDER = Object.freeze([
  'added',
  'updated',
  'created',
  'origin',
  'status',
  'workspace',
  'aliases',
  'tags',
  'cssclasses',
  'sources',
  'editor-width',
]);

function isRoot(item) {
  return item instanceof TFolder && (typeof item.isRoot === 'function' ? item.isRoot() : item.path === '/');
}

function isNote(item) {
  return item instanceof TFile && item.extension === 'md';
}

function kindOf(item) {
  if (isNote(item)) return 'note';
  return item instanceof TFolder ? 'folder' : 'file';
}

function describe(item) {
  return { path: item.path, name: item.name, folder: item instanceof TFolder };
}

function propertyValue(frontmatter, key) {
  if (!frontmatter) return undefined;
  const wanted = key.toLowerCase();
  const actual = Object.keys(frontmatter).find((name) => name.toLowerCase() === wanted);
  return actual === undefined ? undefined : frontmatter[actual];
}

function propertyEntry(frontmatter, key) {
  if (!frontmatter) return null;
  const wanted = key.toLowerCase();
  const actual = Object.keys(frontmatter).find((name) => name.toLowerCase() === wanted);
  return actual === undefined ? null : { key: actual, value: frontmatter[actual] };
}

// Sets a property in front matter: in place when the key is there, else right after the last key that comes before it
// in `order` (first when there is none). `order` should be supplied from the host's canonical `ORDER` array.
function placeProperty(frontmatter, key, value, order = null) {
  if (Object.hasOwn(frontmatter, key)) { frontmatter[key] = value; return; }
  const entries = Object.entries(frontmatter);
  const table = (order && order.length ? order : CORE_PROPERTY_ORDER).map((name) => String(name).toLowerCase());
  const rank = (name) => {
    const index = table.indexOf(name.toLowerCase());
    return index < 0 ? table.length : index;
  };
  const keyRank = rank(key);
  const before = keyRank === table.length ? () => true : (name) => rank(name) < keyRank;
  let at = 0;
  entries.forEach(([name], index) => { if (before(name)) at = index + 1; });
  entries.splice(at, 0, [key, value]);
  for (const [name] of entries) delete frontmatter[name];
  for (const [name, item] of entries) frontmatter[name] = item;
}

function kindOfTag(value) {
  if (typeof value !== 'string') return null;
  const tag = value.trim().replace(/^#+/, '').toLowerCase();
  for (const [name, kind] of TAG_KINDS) if (tag === name || tag.startsWith(`${name}/`)) return kind;
  return null;
}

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

function setKindTag(frontmatter, kind, set, order = null) {
  const keys = Object.keys(frontmatter);
  const key = keys.find((name) => name.toLowerCase() === 'tags') ?? keys.find((name) => name.toLowerCase() === 'tag') ?? 'tags';
  const raw = frontmatter[key];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/).filter(Boolean) : raw == null ? [] : [raw];
  const kept = list.filter((value) => {
    const own = kindOfTag(value);
    return !own || (set ? own === kind : own !== kind);
  });
  if (set && !kept.some((value) => kindOfTag(value) === kind)) kept.push(TAG_KINDS.find(([, each]) => each === kind)[0]);
  if (kept.length) placeProperty(frontmatter, key, kept, order);
  else delete frontmatter[key];
  return frontmatter;
}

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

// Decides which section every file and folder belongs to, and which folders each section
// shows. Results are cached until the vault, the rules or a section property changes.
class Classifier {
  constructor({ readProperty, isDisplayable, hiddenDefault = () => null, readTagKind = () => null, isStoreRoot = () => false }) {
    this.readProperty = readProperty;
    this.readTagKind = readTagKind;
    this.tagKinds = new WeakMap();
    this.isDisplayable = isDisplayable;
    this.hiddenDefault = hiddenDefault;
    this.isStoreRoot = isStoreRoot;
    this.rules = [];
    this.kinds = [];
    this.pending = new Map();
    this.properties = new WeakMap();
    this.sections = new Map();
    this.kindStates = new Map();
    this.kindMasks = new Map();
    this.generation = 0;
  }

  setRules(lines) {
    this.rules = parseRules(lines);
    this.kinds = parseKindRules(lines);
    this.invalidate();
  }

  invalidate() {
    this.sections.clear();
    this.kindStates.clear();
    this.kindMasks.clear();
    this.generation += 1;
  }

  // Incrementally invalidates one item (and descendants if a folder) plus ancestor folder masks (`PERF-09`).
  forget(item, folders = []) {
    const drop = (each) => {
      this.sections.delete(each);
      this.kindStates.delete(each);
      this.kindMasks.delete(each);
      if (each instanceof TFolder) for (const child of each.children) drop(child);
    };
    if (item) drop(item);
    for (const start of folders) for (let folder = start; folder; folder = folder.parent) this.kindMasks.delete(folder);
    this.generation += 1;
  }

  // Incrementally invalidates a batch of changed items with one generation bump (`PERF-09`).
  forgetMany(items) {
    if (!items || !items.length) return;
    const dropped = new Set();
    const drop = (each) => {
      if (dropped.has(each)) return;
      dropped.add(each);
      this.sections.delete(each);
      this.kindStates.delete(each);
      this.kindMasks.delete(each);
      if (each instanceof TFolder) for (const child of each.children) drop(child);
    };
    for (const item of items) {
      if (!item) continue;
      drop(item);
      for (let folder = item.parent; folder; folder = folder.parent) {
        if (dropped.has(folder) && !this.kindMasks.has(folder)) break;
        this.kindMasks.delete(folder);
      }
    }
    this.generation += 1;
  }

  propertySection(file) {
    const section = toSection(this.readProperty(file));
    this.properties.set(file, section);
    return section;
  }

  ownSection(item, { property = true, skipPath = null } = {}) {
    if (this.isStoreRoot(item.path)) return AGENT;
    if (property) {
      const pending = this.pending.get(item);
      if (pending) return pending.section;
      if (isNote(item)) {
        const section = this.propertySection(item);
        if (section) return section;
      }
    }
    return ruleSection(this.rules, describe(item), skipPath);
  }

  parentSection(item) {
    const parent = item.parent;
    return parent && !isRoot(parent) ? this.sectionOf(parent) : HUMAN;
  }

  fallbackSection(item) {
    return this.hiddenDefault(item) ?? this.parentSection(item);
  }

  sectionOf(item) {
    if (!item || isRoot(item)) return HUMAN;
    let section = this.sections.get(item);
    if (!section) {
      section = this.ownSection(item) ?? this.fallbackSection(item);
      this.sections.set(item, section);
    }
    return section;
  }

  inheritedSection(item) {
    return this.ownSection(item, { property: false }) ?? this.fallbackSection(item);
  }

  explain(item) {
    const section = this.sectionOf(item);
    if (this.pending.has(item)) return { section, by: 'pending' };
    if (isNote(item)) {
      const value = this.propertySection(item);
      if (value) return { section, by: 'property', value };
    }
    for (let level = item; level && !isRoot(level); level = level.parent) {
      const folder = level === item ? null : level.path;
      if (this.isStoreRoot(level.path)) return { section, by: 'store', folder };
      const rule = ruleMatch(this.rules, describe(level));
      if (rule) return { section, by: level === item ? 'rule' : 'folder', rule, folder };
      if (this.hiddenDefault(level)) return { section, by: 'hidden', folder };
    }
    return { section, by: 'default' };
  }

  maskOf(folder) {
    const masks = this.masksOf(folder);
    return masks.none | masks.record | masks.audit;
  }

  shows(item, section) {
    return item instanceof TFolder ? (this.maskOf(item) & BIT[section]) !== 0 : this.sectionOf(item) === section;
  }

  revealSection(item) {
    if (!(item instanceof TFolder)) return this.sectionOf(item);
    return this.shows(item, HUMAN) ? HUMAN : AGENT;
  }

  kindOf(item) {
    if (!item || isRoot(item)) return null;
    let kind = this.kindStates.get(item);
    if (kind === undefined) {
      const tagged = isNote(item) ? this.tagKindOf(item) : null;
      if (tagged) kind = tagged;
      else {
        const own = ruleKind(this.kinds, describe(item));
        kind = own === undefined ? this.kindOf(item.parent) : own;
      }
      this.kindStates.set(item, kind);
    }
    return kind;
  }

  tagKindOf(file) {
    let kind = null;
    try { kind = this.readTagKind(file) ?? null; } catch { kind = null; }
    if (!KINDS.includes(kind)) kind = null;
    this.tagKinds.set(file, kind);
    return kind;
  }

  isRecord(item) {
    return this.kindOf(item) === 'record';
  }

  masksOf(folder) {
    let masks = this.kindMasks.get(folder);
    if (masks === undefined) {
      masks = { none: 0, record: 0, audit: 0 };
      for (const child of folder.children) {
        if (child instanceof TFolder) {
          const inner = this.masksOf(child);
          for (const key of Object.keys(masks)) masks[key] |= inner[key];
        } else if (this.isDisplayable(child)) {
          masks[this.kindOf(child) ?? 'none'] |= BIT[this.sectionOf(child)];
        }
      }
      if (folder.children.length === 0) masks[this.kindOf(folder) ?? 'none'] = BIT[this.sectionOf(folder)];
      this.kindMasks.set(folder, masks);
    }
    return masks;
  }

  visible(item, section, mode = null) {
    if (item instanceof TFolder) return (this.masksOf(item)[mode ?? 'none'] & BIT[section]) !== 0;
    return this.sectionOf(item) === section && (this.kindOf(item) ?? null) === (mode ?? null);
  }

  explainKind(item) {
    const kind = this.kindOf(item);
    if (isNote(item) && kind && this.tagKinds.get(item) === kind) return { kind, tag: TAG_KINDS.find(([, each]) => each === kind)[0] };
    for (let level = item; level && !isRoot(level); level = level.parent) {
      const rule = ruleMatch(this.kinds, describe(level));
      if (rule) return { kind, rule, folder: level === item ? null : level.path };
    }
    const section = this.revealSection(item);
    if (item instanceof TFolder && this.shows(item, section) && !this.visible(item, section)) return { kind, only: true };
    return { kind };
  }
}

module.exports = {
  CORE_PROPERTY_ORDER,
  isRoot,
  isNote,
  kindOf,
  describe,
  propertyValue,
  propertyEntry,
  placeProperty,
  kindOfTag,
  tagKindOf,
  setKindTag,
  treeOrder,
  toSection,
  Classifier,
};
