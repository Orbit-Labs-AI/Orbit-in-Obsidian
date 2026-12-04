'use strict';

const { TFile, TFolder } = require('obsidian');
const { AGENT, HUMAN, SECTIONS, BIT, TAG_KINDS, TYPE_KINDS, DEFAULT_TYPES } = require('./constants');
const { parseRules, parseKindRules, ruleMatch, ruleSection, ruleKind, dateKey } = require('./rules');

const CORE_PROPERTY_ORDER = Object.freeze('added updated created Author Owner Agent Reviewer Types orbit_kind status workspace aliases tags cssclasses sources editor-width'.split(' '));
const DESC_CACHE = new WeakMap();
const isRoot = (i) => i instanceof TFolder && (typeof i.isRoot === 'function' ? i.isRoot() : i.path === '/');
const isNote = (i) => i instanceof TFile && i.extension === 'md';
const kindOf = (i) => (isNote(i) ? 'note' : i instanceof TFolder ? 'folder' : 'file');
const describe = (i) => ({ path: i.path, name: i.name, folder: i instanceof TFolder });

function describeFast(i) {
  const mk = () => {
    const folder = i instanceof TFolder;
    const path = String(i?.path ?? '');
    const name = String(i?.name ?? '');
    const lp = path.toLowerCase();
    const slash = path.indexOf('/');
    return {
      path, name, folder,
      isNote: !folder && i instanceof TFile && i.extension === 'md',
      isRoot: folder && (typeof i.isRoot === 'function' ? Boolean(i.isRoot()) : path === '/'),
      lowerPath: lp, lowerPrefix: `${lp}/`, lowerName: name.toLowerCase(),
      top: slash < 0 ? path : path.slice(0, slash), slash,
    };
  };
  if (!i || typeof i !== 'object') return mk();
  let c = DESC_CACHE.get(i);
  if (!c || c.path !== i.path || c.name !== i.name) DESC_CACHE.set(i, (c = mk()));
  return c;
}

function findKey(fm, key) {
  if (!fm || typeof fm !== 'object') return null;
  if (Object.hasOwn(fm, key)) return key;
  const lo = key.toLowerCase();
  if (lo !== key && Object.hasOwn(fm, lo)) return lo;
  for (const n in fm) if (Object.hasOwn(fm, n) && n.toLowerCase() === lo) return n;
  return null;
}

const propertyValue = (fm, k) => { const a = findKey(fm, k); return a === null ? undefined : fm[a]; };
const propertyEntry = (fm, k) => { const a = findKey(fm, k); return a === null ? null : { key: a, value: fm[a] }; };
const listValues = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\s]+/).filter(Boolean) : v == null ? [] : [v]);
const normTag = (v) => (typeof v === 'string' ? v.trim().replace(/^#+/, '').toLowerCase() : null);
const pageType = (v) => { const t = normTag(v); return t ? TYPE_KINDS.find(([n]) => n.toLowerCase() === t) ?? null : null; };
const kindOfTag = (v) => { const t = normTag(v); return t ? TAG_KINDS.find(([n]) => t === n || t.startsWith(`${n}/`))?.[1] ?? null : null; };
const toSection = (v) => {
  if (Array.isArray(v) && v.length === 1) v = v[0];
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return SECTIONS.includes(s) ? s : null;
};

function placeProperty(fm, key, value, order = null) {
  if (Object.hasOwn(fm, key)) { fm[key] = value; return; }
  const es = Object.entries(fm);
  const tbl = (order?.length ? order : CORE_PROPERTY_ORDER).map((n) => String(n).toLowerCase());
  const rk = (n) => { const i = tbl.indexOf(n.toLowerCase()); return i < 0 ? tbl.length : i; };
  const kr = rk(key);
  let at = 0;
  es.forEach(([n], i) => { if (kr === tbl.length || rk(n) < kr) at = i + 1; });
  es.splice(at, 0, [key, value]);
  for (const [n] of es) delete fm[n];
  for (const [n, v] of es) fm[n] = v;
}

function typeOf(fm) {
  const k = findKey(fm, 'Types');
  if (!k) return null;
  let state = null;
  for (const v of listValues(fm[k])) {
    const f = pageType(v);
    if (f && f[1] !== 'none') return { kind: f[1], type: f[0] };
    if (f) state = { kind: 'none', type: f[0] };
  }
  return state;
}

function tagKindOf(fm) {
  if (!fm || typeof fm !== 'object') return null;
  const tp = typeOf(fm);
  if (tp) return tp.kind;
  const raw = propertyValue(fm, 'tags') ?? propertyValue(fm, 'tag');
  return raw == null || raw === '' ? null : listValues(raw).map(kindOfTag).find(Boolean) ?? null;
}

function setKindTag(fm, kind, set, order = null) {
  const tk = findKey(fm, 'tags') ?? findKey(fm, 'tag');
  if (tk) {
    const ls = listValues(fm[tk]);
    const kept = ls.filter((v) => !kindOfTag(v));
    if (kept.length !== ls.length) {
      if (kept.length) placeProperty(fm, tk, kept, order);
      else delete fm[tk];
    }
  }
  const k = findKey(fm, 'Types') ?? 'Types';
  const kept = listValues(fm[k]).filter((v) => {
    const own = pageType(v)?.[1];
    return !own || (set ? own === kind : own !== kind);
  });
  if (set && !kept.some((v) => pageType(v)?.[1] === kind)) kept.push(DEFAULT_TYPES[kind]);
  if (kept.length) placeProperty(fm, k, kept, order);
  else delete fm[k];
  return fm;
}

function treeOrder(a, b, newest = true) {
  const l = String(a).split('/');
  const r = String(b).split('/');
  for (let i = 0; i < Math.min(l.length, r.length); i++) {
    if (l[i] === r[i]) continue;
    const lf = i < l.length - 1;
    const rf = i < r.length - 1;
    if (lf !== rf) return lf ? -1 : 1;
    const x = lf ? l[i] : l[i].replace(/\.md$/i, '');
    const y = rf ? r[i] : r[i].replace(/\.md$/i, '');
    const dx = newest ? dateKey(x) : null;
    const dy = newest ? dateKey(y) : null;
    if (dx !== null && dy !== null && dx !== dy) return dx < dy ? 1 : -1;
    return x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' }) || (x < y ? -1 : 1);
  }
  return l.length - r.length;
}

class Classifier {
  constructor({ readProperty, isDisplayable, hiddenDefault = () => null, readTagKind = () => null, readType = () => null, isStoreRoot = () => false }) {
    this._epoch = 1;
    this._slots = new WeakMap();
    this._stamps = new WeakMap();
    this._clock = this._base = this.generation = 0;
    Object.assign(this, { readProperty, isDisplayable, hiddenDefault, readTagKind, isStoreRoot });
    this.readType = (f) => { try { return readType(f) ?? null; } catch { return null; } };
    this.tagKinds = new WeakMap();
    this.properties = new WeakMap();
    this.pending = new Map();
    this.kindMasks = new Map();
    this.rules = [];
    this.kinds = [];
  }

  _slot(i) {
    let s = this._slots.get(i);
    if (!s || s.e !== this._epoch) this._slots.set(i, (s = { e: this._epoch, s: null, k: undefined, d: undefined }));
    return s;
  }

  _dropDir(f, c) { this.kindMasks.delete(f); this._stamps.set(f, c); }
  listingStamp(f) { const own = f ? this._stamps.get(f) : undefined; return own > this._base ? own : this._base; }

  setRules(ls) {
    this.rules = parseRules(ls);
    this.kinds = parseKindRules(ls);
    this.invalidate();
  }

  invalidate() {
    this._epoch++;
    this.kindMasks.clear();
    this._base = ++this._clock;
    this.generation++;
  }

  _forgetBatch(items, extra = []) {
    const clk = ++this._clock;
    const seen = new Set();
    const drop = (x) => {
      if (!x || seen.has(x)) return;
      seen.add(x);
      this._slots.delete(x);
      if (x instanceof TFolder) {
        this._dropDir(x, clk);
        for (const c of x.children) drop(c);
      } else {
        this.kindMasks.delete(x);
      }
    };
    const up = (f) => {
      for (; f && (this._stamps.get(f) !== clk || this.kindMasks.has(f)); f = f.parent) this._dropDir(f, clk);
    };
    for (const i of items) if (i) { drop(i); up(i.parent); }
    for (const f of extra) up(f);
    this.generation++;
  }

  forget(i, fs = []) { this._forgetBatch(i ? [i] : [], fs); }
  forgetMany(is) { if (is?.length) this._forgetBatch(is); }

  propertySection(f) {
    const s = toSection(this.readProperty(f));
    this.properties.set(f, s);
    return s;
  }

  ownSection(i, { property = true, skipPath = null } = {}, d = describeFast(i)) {
    if (this.isStoreRoot(d.path)) return AGENT;
    if (property) {
      const p = this.pending.size ? this.pending.get(i) : null;
      if (p) return p.section;
      if (d.isNote) { const s = this.propertySection(i); if (s) return s; }
    }
    return ruleSection(this.rules, d, skipPath);
  }

  parentSection(i) { return !i.parent || describeFast(i.parent).isRoot ? HUMAN : this.sectionOf(i.parent); }
  fallbackSection(i) { return this.hiddenDefault(i) ?? this.parentSection(i); }
  sectionOf(i) { const d = i && describeFast(i); return !d || d.isRoot ? HUMAN : (this._slot(i).s ??= this.ownSection(i, undefined, d) ?? this.fallbackSection(i)); }
  inheritedSection(i) { return this.ownSection(i, { property: false }) ?? this.fallbackSection(i); }

  explain(i) {
    const section = this.sectionOf(i);
    if (this.pending.has(i)) return { section, by: 'pending' };
    if (isNote(i)) { const value = this.propertySection(i); if (value) return { section, by: 'property', value }; }
    for (let lv = i; lv && !isRoot(lv); lv = lv.parent) {
      const folder = lv === i ? null : lv.path;
      if (this.isStoreRoot(lv.path)) return { section, by: 'store', folder };
      const rule = ruleMatch(this.rules, describeFast(lv));
      if (rule) return { section, by: lv === i ? 'rule' : 'folder', rule, folder };
      if (this.hiddenDefault(lv)) return { section, by: 'hidden', folder };
    }
    return { section, by: 'default' };
  }

  maskOf(f) { const m = this.masksOf(f); return m.none | m.record | m.audit; }
  shows(i, s) { return Boolean(i) && (describeFast(i).folder ? (this.maskOf(i) & BIT[s]) !== 0 : this.sectionOf(i) === s); }
  revealSection(i) { return !i || !describeFast(i).folder ? this.sectionOf(i) : this.shows(i, HUMAN) ? HUMAN : AGENT; }

  kindOf(i) {
    const d = i && describeFast(i);
    if (!d || d.isRoot) return null;
    const sl = this._slot(i);
    if (sl.k === undefined) {
      const tag = d.isNote ? this.tagKindOf(i) : null;
      if (tag === 'none') sl.k = null;
      else if (tag) sl.k = tag;
      else { const o = ruleKind(this.kinds, d); sl.k = o === undefined ? this.kindOf(i.parent) : o; }
    }
    return sl.k;
  }

  tagKindOf(f) {
    let k = null;
    try { k = this.readTagKind(f) ?? null; } catch {}
    if (k !== 'record' && k !== 'audit' && k !== 'none') k = null;
    this.tagKinds.set(f, k);
    return k;
  }

  canDisplayFile(f) { return (this._slot(f).d ??= Boolean(this.isDisplayable(f))); }

  masksOf(f) {
    let m = this.kindMasks.get(f);
    if (m) return m;
    m = { none: 0, record: 0, audit: 0 };
    for (const c of f.children) {
      if (describeFast(c).folder) {
        const x = this.masksOf(c);
        m.none |= x.none;
        m.record |= x.record;
        m.audit |= x.audit;
      } else if (this.canDisplayFile(c)) {
        m[this.kindOf(c) ?? 'none'] |= BIT[this.sectionOf(c)];
      }
    }
    if (!f.children.length) m[this.kindOf(f) ?? 'none'] = BIT[this.sectionOf(f)];
    this.kindMasks.set(f, m);
    return m;
  }

  visible(i, s, mode = null) {
    return Boolean(i) && (describeFast(i).folder ? (this.masksOf(i)[mode ?? 'none'] & BIT[s]) !== 0 : this.sectionOf(i) === s && (this.kindOf(i) ?? null) === (mode ?? null));
  }

  explainKind(i) {
    const kind = this.kindOf(i);
    if (isNote(i)) {
      const tag = this.tagKinds.get(i);
      if (tag === 'none') return { kind: null, type: this.readType(i)?.type || 'State' };
      if (kind && tag === kind) {
        const tp = this.readType(i);
        return tp ? { kind, type: tp.type } : { kind, tag: TAG_KINDS.find(([, e]) => e === kind)[0] };
      }
    }
    for (let lv = i; lv && !isRoot(lv); lv = lv.parent) {
      const rule = ruleMatch(this.kinds, describeFast(lv));
      if (rule) return { kind, rule, folder: lv === i ? null : lv.path };
    }
    const s = this.revealSection(i);
    return i instanceof TFolder && this.shows(i, s) && !this.visible(i, s) ? { kind, only: true } : { kind };
  }
}

module.exports = {
  CORE_PROPERTY_ORDER, isRoot, isNote, kindOf, describe, describeFast, propertyValue, propertyEntry,
  placeProperty, kindOfTag, tagKindOf, typeOf, setKindTag, treeOrder, toSection, Classifier,
};
