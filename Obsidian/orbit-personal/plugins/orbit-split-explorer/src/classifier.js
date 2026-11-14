'use strict';

const { AGENT, HUMAN, BIT, KINDS, TAG_KINDS, isStoreRoot } = require('./constants');
const { parseRules, parseKindRules, ruleMatch, ruleSection, ruleKind } = require('./rules');
const { isFolderItem, isRoot, isNote, describe, toSection } = require('./frontmatter');

// Decides which section every file and folder belongs to, and which folders each section
// shows. Results are cached until the vault, the rules or a section property changes.
class Classifier {
  constructor({ readProperty, isDisplayable, hiddenDefault = () => null, readTagKind = () => null }) {
    this.readProperty = readProperty;     // (TFile) => the raw property value, or undefined
    this.readTagKind = readTagKind;       // (note) => 'record' or 'audit' from its front matter tags, or null
    this.tagKinds = new WeakMap();        // note => the kind its tags named when last read
    this.isDisplayable = isDisplayable;   // (TFile) => whether Files shows the file at all
    this.hiddenDefault = hiddenDefault;   // (item) => the section a hidden item takes by default, or null
    this.rules = [];
    this.kinds = [];                      // the record and audit lines: `record: <pattern>`, `audit: <pattern>`
    this.pending = new Map();             // item => { section, expect, value, timer }, until the note's property is read back
    this.properties = new WeakMap();      // note => the section its property named when last read
    this.sections = new Map();
    this.kindStates = new Map();          // item => 'record', 'audit' or null
    this.kindMasks = new Map();           // folder => { none, record, audit }: the sections it holds items of each kind for
    this.generation = 0;                  // counts invalidations, so that totals worked out elsewhere know when to redo them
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

  // Forgets only what one item's creation, deletion or rename can change: what is known about the item (and everything
  // inside it, whose paths changed with it) and the masks of `folders` (its folder now and before) and the folders above
  // them. Rules match paths, so nothing else changes.
  forget(item, folders = []) {
    const drop = (each) => {
      this.sections.delete(each);
      this.kindStates.delete(each);
      this.kindMasks.delete(each);
      if (isFolderItem(each)) for (const child of each.children) drop(child);
    };
    if (item) drop(item);
    for (const start of folders) for (let folder = start; folder; folder = folder.parent) this.kindMasks.delete(folder);
    this.generation += 1;
  }

  propertySection(file) {
    const section = toSection(this.readProperty(file));
    this.properties.set(file, section);
    return section;
  }

  // The section an item names for itself: a pending move, its property, then the rules.
  ownSection(item, { property = true, skipPath = null } = {}) {
    if (isStoreRoot(item.path)) return AGENT;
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

  // Where an item goes when nothing of its own places it: a hidden item shown by default
  // takes the default section of hidden items, anything else its folder's section.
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

  // Where a note would be without its own property: its own rules, then the defaults.
  inheritedSection(item) {
    return this.ownSection(item, { property: false }) ?? this.fallbackSection(item);
  }

  // What decides an item's section: a pending move, the note's property, a rule for the
  // item itself or the nearest folder above it, the default section of the hidden item it
  // is or is in, or nothing, which leaves it Human.
  explain(item) {
    const section = this.sectionOf(item);
    if (this.pending.has(item)) return { section, by: 'pending' };
    if (isNote(item)) {
      const value = this.propertySection(item);
      if (value) return { section, by: 'property', value };
    }
    for (let level = item; level && !isRoot(level); level = level.parent) {
      const folder = level === item ? null : level.path;
      if (isStoreRoot(level.path)) return { section, by: 'store', folder };
      const rule = ruleMatch(this.rules, describe(level));
      if (rule) return { section, by: level === item ? 'rule' : 'folder', rule, folder };
      if (this.hiddenDefault(level)) return { section, by: 'hidden', folder };
    }
    return { section, by: 'default' };
  }

  // Bit 1: the folder has something for Agent; bit 2: for Human, of any kind (see masksOf).
  maskOf(folder) {
    const masks = this.masksOf(folder);
    return masks.none | masks.record | masks.audit;
  }

  shows(item, section) {
    return isFolderItem(item) ? (this.maskOf(item) & BIT[section]) !== 0 : this.sectionOf(item) === section;
  }

  // The section that a reveal should go to: a file's own, or for a folder Human first.
  revealSection(item) {
    if (!isFolderItem(item)) return this.sectionOf(item);
    return this.shows(item, HUMAN) ? HUMAN : AGENT;
  }

  /* Records and audits keep their section and their folder; the lists show them only in their own mode. */

  // An item's kind: 'record' (a log), 'audit' (an agent document) or null for an ordinary item. A note's front matter
  // tag decides first; then the last record or audit line that matches the item itself, else its folder's kind.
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

  // The kind a note's tags give it, read again from the metadata cache and remembered for change checks.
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

  // For each kind (`none` for ordinary items), bit 1: the folder holds such an item for Agent; bit 2: for Human. An empty
  // folder counts for its own section and kind, so empty folders do not disappear; a folder that holds only files no
  // list shows (hidden file types, unsupported files) counts for nothing and is not listed.
  masksOf(folder) {
    let masks = this.kindMasks.get(folder);
    if (masks === undefined) {
      masks = { none: 0, record: 0, audit: 0 };
      for (const child of folder.children) {
        if (isFolderItem(child)) {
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

  // Whether a section lists an item in a mode: null lists ordinary items, 'record' only records and 'audit' only
  // audits, each with the folders that lead to them.
  visible(item, section, mode = null) {
    if (isFolderItem(item)) return (this.masksOf(item)[mode ?? 'none'] & BIT[section]) !== 0;
    return this.sectionOf(item) === section && (this.kindOf(item) ?? null) === (mode ?? null);
  }

  // Why an item has its kind: the line for it or for the nearest folder above it, or, for an ordinary folder, that
  // everything it holds in its section is a record or an audit.
  explainKind(item) {
    const kind = this.kindOf(item);
    if (isNote(item) && kind && this.tagKinds.get(item) === kind) return { kind, tag: TAG_KINDS.find(([, each]) => each === kind)[0] };
    for (let level = item; level && !isRoot(level); level = level.parent) {
      const rule = ruleMatch(this.kinds, describe(level));
      if (rule) return { kind, rule, folder: level === item ? null : level.path };
    }
    const section = this.revealSection(item);
    if (isFolderItem(item) && this.shows(item, section) && !this.visible(item, section)) return { kind, only: true };
    return { kind };
  }
}

module.exports = {
  Classifier,
};
