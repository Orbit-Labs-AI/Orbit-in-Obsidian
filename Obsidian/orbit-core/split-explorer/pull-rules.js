'use strict';

const { VAULT_RULES_FILE } = require('./constants');
const { parentOf } = require('./hidden');
const { safeVaultPath } = require('./settings-core');

const key = (s) => s.normalize('NFC').toLowerCase();
const paths = (ls) => Array.isArray(ls) ? new Map(ls.filter(safeVaultPath).map((p) => [key(p), p])) : null;
const changesRules = (ls) => Array.isArray(ls) && ls.some((p) => typeof p === 'string' && key(p) === VAULT_RULES_FILE);

function agree(map, from, to) {
  map.set(from, map.has(from) && map.get(from) !== to ? null : to);
}

class RulePull {
  constructor(target, before, startedAt) {
    Object.assign(this, { target, before, startedAt, landedAt: null, deleted: null, added: null });
    this.known = new Set();
    this.seen = new Map();
  }

  update(detail, landedAt, vault) {
    this.deleted = paths(detail?.deleted) ?? this.deleted;
    this.added = paths(detail?.added) ?? this.added;
    this.changed ||= [detail?.added, detail?.modified, detail?.deleted, detail?.changed].some(changesRules);
    this.landedAt = landedAt;
    if (detail?.failed) this.added = this.deleted = null;
    if (landedAt !== null || !this.eligible) return;
    for (const to of this.added.values()) {
      for (let p = parentOf(to); p && !this.known.has(key(p)); p = parentOf(p)) {
        if (vault.getAbstractFileByPath?.(p)) this.known.add(key(p));
      }
    }
  }

  get eligible() { return !this.changed && this.deleted?.size > 0 && this.added?.size > 0; }

  applies(oldPath, newPath) {
    if (!this.deleted || !this.added) return false;
    const from = key(oldPath);
    const to = key(newPath);
    if (this.deleted.has(from)) return this.added.has(to);
    let found = false;
    for (const p of this.deleted.keys()) {
      if (!p.startsWith(from + '/')) continue;
      if (!this.added.has(to + p.slice(from.length))) return false;
      found = true;
    }
    return found;
  }

  observe(from, to) {
    const source = key(from);
    if (this.deleted.has(source)) agree(this.seen, source, to);
    else for (const [p, path] of this.deleted) {
      if (p.startsWith(source + '/')) agree(this.seen, p, to + path.slice(from.length));
    }
  }

  async moves(rules, index, adapter) {
    const wanted = new Set();
    for (const rule of rules) {
      for (let p = rule.literal; p; p = parentOf(p)) wanted.add(key(p));
    }
    const sources = new Map();
    for (const [id, path] of this.deleted) {
      for (let p = path; p; p = parentOf(p)) {
        if (!wanted.has(key(p))) continue;
        if (!sources.has(p)) sources.set(p, []);
        sources.get(p).push(id);
      }
    }
    if (!sources.size) return [];
    const confirmed = new Map();
    for (const [from, to] of this.seen) {
      if (to && this.added.has(key(to))) confirmed.set(from, this.added.get(key(to)));
    }
    if ([...sources.values()].some((files) => files.some((p) => !confirmed.has(p)))) {
      if (!(await index.current())) throw new Error('The move index is not current.');
      for (const to of this.added.values()) {
        const step = index.history(to).findLast((m) => this.deleted.has(key(m.from)));
        if (step) agree(confirmed, key(step.from), to);
      }
    }
    const moves = [];
    for (const [from, files] of sources) {
      const id = key(from);
      const first = confirmed.get(files[0]);
      if (!first) continue;
      const depth = files[0].split('/').length - id.split('/').length;
      const to = depth ? first.split('/').slice(0, -depth).join('/') : first;
      const dest = key(to);
      if (!to || /[*?]/.test(to) || id === dest || this.known.has(dest)) continue;
      if (!files.every((p) => key(confirmed.get(p) ?? '') === dest + p.slice(id.length))) continue;
      if (!(await adapter.exists(to))) continue;
      if (await adapter.exists(from)) {
        if (!depth) continue;
        const left = await adapter.list(from);
        if (left.files.length || left.folders.length) continue;
      }
      moves.push({ kind: 'path', from, to });
    }
    return moves;
  }
}

module.exports = { RulePull };
