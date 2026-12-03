'use strict';

const { TFile, TFolder } = require('obsidian');
const { AGENT, HUMAN, SECTIONS, BIT, TAG_KINDS, TYPE_KINDS, DEFAULT_TYPES } = require('./constants');
const { parseRules, parseKindRules, ruleMatch, ruleSection, ruleKind, dateKey } = require('./rules');

const CORE_PROPERTY_ORDER = Object.freeze([
  'added',
  'updated',
  'created',
  'Author',
  'Owner',
  'Agent',
  'Reviewer',
  'Types',
  'orbit_kind',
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

const ITEM_DESC_CACHE = new WeakMap();

function describe(item) {
  return { path: item.path, name: item.name, folder: item instanceof TFolder };
}

function buildDesc(item) {
  const folder = item instanceof TFolder;
  const p = String(item?.path ?? '');
  const n = String(item?.name ?? '');
  const lowerPath = p.toLowerCase();
  const slash = p.indexOf('/');
  return {
    path: p,
    name: n,
    folder,
    isNote: !folder && item instanceof TFile && item.extension === 'md',
    isRoot: folder && (typeof item.isRoot === 'function' ? Boolean(item.isRoot()) : p === '/'),
    lowerPath,
    lowerPrefix: `${lowerPath}/`,
    lowerName: n.toLowerCase(),
    top: slash < 0 ? p : p.slice(0, slash),
    slash,
  };
}

function describeFast(item) {
  if (!item || typeof item !== 'object') return buildDesc(item);
  let cached = ITEM_DESC_CACHE.get(item);
  if (cached === undefined || cached.path !== item.path || cached.name !== item.name) {
    cached = buildDesc(item);
    ITEM_DESC_CACHE.set(item, cached);
  }
  return cached;
}

function propertyValue(frontmatter, key) {
  if (!frontmatter || typeof frontmatter !== 'object') return undefined;
  if (Object.hasOwn(frontmatter, key)) return frontmatter[key];
  const wanted = key.toLowerCase();
  if (wanted !== key && Object.hasOwn(frontmatter, wanted)) return frontmatter[wanted];
  for (const name in frontmatter) {
    if (Object.hasOwn(frontmatter, name) && name.toLowerCase() === wanted) return frontmatter[name];
  }
  return undefined;
}

function propertyEntry(frontmatter, key) {
  if (!frontmatter) return null;
  const wanted = key.toLowerCase();
  const actual = Object.keys(frontmatter).find((name) => name.toLowerCase() === wanted);
  return actual === undefined ? null : { key: actual, value: frontmatter[actual] };
}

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

function listValues(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') return raw.split(/[,\s]+/).filter(Boolean);
  return raw == null ? [] : [raw];
}

function pageType(value) {
  const name = typeof value === 'string' ? value.trim().replace(/^#+/, '').toLowerCase() : '';
  return TYPE_KINDS.find(([type]) => type.toLowerCase() === name) || null;
}

function typesKey(frontmatter) {
  return Object.keys(frontmatter).find((name) => name.toLowerCase() === 'types');
}

function typeOf(frontmatter) {
  if (!frontmatter || typeof frontmatter !== 'object') return null;
  const key = typesKey(frontmatter);
  if (!key) return null;
  let state = null;
  for (const value of listValues(frontmatter[key])) {
    const found = pageType(value);
    if (found && found[1] !== 'none') return { kind: found[1], type: found[0] };
    if (found) state = { kind: 'none', type: found[0] };
  }
  return state;
}

function tagKindOf(frontmatter) {
  if (!frontmatter || typeof frontmatter !== 'object') return null;
  const typed = typeOf(frontmatter);
  if (typed) return typed.kind;
  let raw = Object.hasOwn(frontmatter, 'tags') ? frontmatter.tags : undefined;
  if (raw === undefined) raw = Object.hasOwn(frontmatter, 'tag') ? frontmatter.tag : undefined;
  if (raw === undefined) raw = propertyValue(frontmatter, 'tags') ?? propertyValue(frontmatter, 'tag');
  if (raw == null) return null;
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i++) {
      const kind = kindOfTag(raw[i]);
      if (kind) return kind;
    }
    return null;
  }
  if (typeof raw === 'string') {
    if (!raw) return null;
    const list = raw.split(/[,\s]+/);
    for (let i = 0; i < list.length; i++) {
      const kind = kindOfTag(list[i]);
      if (kind) return kind;
    }
  }
  return null;
}

function dropKindTags(frontmatter, order) {
  const keys = Object.keys(frontmatter);
  const key = keys.find((name) => name.toLowerCase() === 'tags') ?? keys.find((name) => name.toLowerCase() === 'tag');
  if (!key) return;
  const list = listValues(frontmatter[key]), kept = list.filter((value) => !kindOfTag(value));
  if (kept.length === list.length) return;
  if (kept.length) placeProperty(frontmatter, key, kept, order);
  else delete frontmatter[key];
}

function setKindTag(frontmatter, kind, set, order = null) {
  dropKindTags(frontmatter, order);
  const key = typesKey(frontmatter) ?? 'Types';
  const list = listValues(frontmatter[key]);
  const kept = list.filter((value) => {
    const own = pageType(value)?.[1];
    if (!own) return true;
    return set ? own === kind : own !== kind;
  });
  if (set && !kept.some((value) => pageType(value)?.[1] === kind)) kept.push(DEFAULT_TYPES[kind]);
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

class Classifier {
  constructor({ readProperty, isDisplayable, hiddenDefault = () => null, readTagKind = () => null, readType = () => null, isStoreRoot = () => false }) {
    this._epoch = 1;
    this._slots = new WeakMap();
    this._listingClock = 0;
    this._listingBase = 0;
    this._listingStamps = new WeakMap();
    this.readProperty = readProperty;
    this.readTagKind = readTagKind;
    this.readType = (file) => { try { return readType(file) ?? null; } catch { return null; } };
    this.tagKinds = new WeakMap();
    this.isDisplayable = isDisplayable;
    this.hiddenDefault = hiddenDefault;
    this.isStoreRoot = isStoreRoot;
    this.rules = [];
    this.kinds = [];
    this.pending = new Map();
    this.properties = new WeakMap();
    this.kindMasks = new Map();
    this.generation = 0;
  }

  _slot(item) {
    let slot = this._slots.get(item);
    if (slot === undefined) {
      slot = { epoch: this._epoch, section: null, kind: undefined, displayable: undefined };
      this._slots.set(item, slot);
    } else if (slot.epoch !== this._epoch) {
      slot.epoch = this._epoch;
      slot.section = null;
      slot.kind = undefined;
      slot.displayable = undefined;
    }
    return slot;
  }

  _forgetFolderListing(folder, clock) {
    this.kindMasks.delete(folder);
    this._listingStamps.set(folder, clock);
  }

  listingStamp(folder) {
    const own = folder ? this._listingStamps.get(folder) : undefined;
    return own !== undefined && own > this._listingBase ? own : this._listingBase;
  }

  setRules(lines) {
    this.rules = parseRules(lines);
    this.kinds = parseKindRules(lines);
    this.invalidate();
  }

  invalidate() {
    this._epoch += 1;
    this.kindMasks.clear();
    this._listingClock += 1;
    this._listingBase = this._listingClock;
    this.generation += 1;
  }

  forget(item, folders = []) {
    const clock = ++this._listingClock;
    const drop = (each) => {
      this._slots.delete(each);
      if (each instanceof TFolder) {
        this._forgetFolderListing(each, clock);
        for (const child of each.children) drop(child);
      } else this.kindMasks.delete(each);
    };
    if (item) drop(item);
    for (const start of [item?.parent, ...folders]) {
      for (let folder = start; folder; folder = folder.parent) {
        if (this._listingStamps.get(folder) === clock && !this.kindMasks.has(folder)) break;
        this._forgetFolderListing(folder, clock);
      }
    }
    this.generation += 1;
  }

  forgetMany(items) {
    if (!items || !items.length) return;
    const clock = ++this._listingClock;
    const dropped = new Set();
    const drop = (each) => {
      if (dropped.has(each)) return;
      dropped.add(each);
      this._slots.delete(each);
      if (each instanceof TFolder) {
        this._forgetFolderListing(each, clock);
        for (const child of each.children) drop(child);
      } else this.kindMasks.delete(each);
    };
    for (const item of items) {
      if (!item) continue;
      drop(item);
      for (let folder = item.parent; folder; folder = folder.parent) {
        if (this._listingStamps.get(folder) === clock && !this.kindMasks.has(folder)) break;
        this._forgetFolderListing(folder, clock);
      }
    }
    this.generation += 1;
  }

  propertySection(file) {
    const section = toSection(this.readProperty(file));
    this.properties.set(file, section);
    return section;
  }

  ownSection(item, { property = true, skipPath = null } = {}, desc = null) {
    const d = desc ?? describeFast(item);
    if (this.isStoreRoot(d.path)) return AGENT;
    if (property) {
      if (this.pending.size > 0) {
        const pending = this.pending.get(item);
        if (pending) return pending.section;
      }
      if (d.isNote) {
        const section = this.propertySection(item);
        if (section) return section;
      }
    }
    return ruleSection(this.rules, d, skipPath);
  }

  parentSection(item) {
    const parent = item.parent;
    if (!parent) return HUMAN;
    const pd = describeFast(parent);
    return pd.isRoot ? HUMAN : this.sectionOf(parent);
  }

  fallbackSection(item) {
    return this.hiddenDefault(item) ?? this.parentSection(item);
  }

  sectionOf(item) {
    if (!item) return HUMAN;
    const desc = describeFast(item);
    if (desc.isRoot) return HUMAN;
    const slot = this._slot(item);
    let section = slot.section;
    if (!section) {
      section = this.ownSection(item, undefined, desc) ?? this.fallbackSection(item);
      slot.section = section;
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
      const rule = ruleMatch(this.rules, describeFast(level));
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
    if (!item) return false;
    return describeFast(item).folder ? (this.maskOf(item) & BIT[section]) !== 0 : this.sectionOf(item) === section;
  }

  revealSection(item) {
    if (!item || !describeFast(item).folder) return this.sectionOf(item);
    return this.shows(item, HUMAN) ? HUMAN : AGENT;
  }

  kindOf(item) {
    if (!item) return null;
    const desc = describeFast(item);
    if (desc.isRoot) return null;
    const slot = this._slot(item);
    let kind = slot.kind;
    if (kind === undefined) {
      const tagged = desc.isNote ? this.tagKindOf(item) : null;
      if (tagged === 'none') kind = null;
      else if (tagged) kind = tagged;
      else {
        const own = ruleKind(this.kinds, desc);
        kind = own === undefined ? this.kindOf(item.parent) : own;
      }
      slot.kind = kind;
    }
    return kind;
  }

  tagKindOf(file) {
    let kind = null;
    try { kind = this.readTagKind(file) ?? null; } catch { kind = null; }
    if (kind !== 'record' && kind !== 'audit' && kind !== 'none') kind = null;
    this.tagKinds.set(file, kind);
    return kind;
  }

  canDisplayFile(file) {
    const slot = this._slot(file);
    let shown = slot.displayable;
    if (shown === undefined) {
      shown = Boolean(this.isDisplayable(file));
      slot.displayable = shown;
    }
    return shown;
  }

  masksOf(folder) {
    let masks = this.kindMasks.get(folder);
    if (masks === undefined) {
      masks = { none: 0, record: 0, audit: 0 };
      const children = folder.children;
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (describeFast(child).folder) {
          const inner = this.masksOf(child);
          masks.none |= inner.none;
          masks.record |= inner.record;
          masks.audit |= inner.audit;
        } else if (this.canDisplayFile(child)) {
          masks[this.kindOf(child) ?? 'none'] |= BIT[this.sectionOf(child)];
        }
      }
      if (children.length === 0) masks[this.kindOf(folder) ?? 'none'] = BIT[this.sectionOf(folder)];
      this.kindMasks.set(folder, masks);
    }
    return masks;
  }

  visible(item, section, mode = null) {
    if (!item) return false;
    if (describeFast(item).folder) return (this.masksOf(item)[mode ?? 'none'] & BIT[section]) !== 0;
    return this.sectionOf(item) === section && (this.kindOf(item) ?? null) === (mode ?? null);
  }

  propertyReason(item, kind) {
    const tagged = this.tagKinds.get(item);
    if (tagged === 'none') return { kind: null, type: this.readType(item)?.type || 'State' };
    if (!kind || tagged !== kind) return null;
    const typed = this.readType(item);
    return typed ? { kind, type: typed.type } : { kind, tag: TAG_KINDS.find(([, each]) => each === kind)[0] };
  }

  explainKind(item) {
    const kind = this.kindOf(item), own = isNote(item) ? this.propertyReason(item, kind) : null;
    if (own) return own;
    for (let level = item; level && !isRoot(level); level = level.parent) {
      const rule = ruleMatch(this.kinds, describeFast(level));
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
  describeFast,
  propertyValue,
  propertyEntry,
  placeProperty,
  kindOfTag,
  tagKindOf,
  typeOf,
  setKindTag,
  treeOrder,
  toSection,
  Classifier,
};
