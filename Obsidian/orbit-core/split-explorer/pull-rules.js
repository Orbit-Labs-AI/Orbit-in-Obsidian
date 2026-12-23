'use strict';

const { Notice } = require('obsidian');
const { VAULT_RULES_FILE } = require('./constants');
const { parentOf } = require('./hidden');
const { requireChange } = require('./move-engine');
const { StaleRulesPull } = require('./rules-store');
const { safeVaultPath } = require('./settings-core');
const { t } = require('../runtime/i18n');

const LEFTOVERS = new Set(['.ds_store', 'desktop.ini', 'thumbs.db']);
const key = (s) => s.normalize('NFC').toLowerCase();
const depthOf = (path) => path.split('/').length;
const paths = (ls) => Array.isArray(ls) ? new Map(ls.filter(safeVaultPath).map((p) => [key(p), p])) : null;
const changesRules = (ls) => Array.isArray(ls) && ls.some((p) => typeof p === 'string' && key(p) === VAULT_RULES_FILE);
const isOther = (path, known) => !known.has(key(path)) && !LEFTOVERS.has(key(path.slice(path.lastIndexOf('/') + 1)));

function otherIn(folder, known) {
  for (const item of folder?.children ?? []) {
    const path = item.children ? otherIn(item, known) : isOther(item.path, known) && item.path;
    if (path) return path;
  }
  return null;
}

async function holdsOthers(vault, folder, known) {
  const { adapter } = vault;
  const listed = otherIn(vault.getAbstractFileByPath?.(folder), known);
  if (listed && await adapter.exists(listed)) return true;
  if (!(await adapter.exists(folder))) return false;
  try {
    const { files, folders } = await adapter.list(folder);
    if (files.some((path) => isOther(path, known))) return true;
    for (const child of folders) if (await holdsOthers(vault, child, known)) return true;
    return false;
  } catch { return adapter.exists(folder); }
}

class RulePull {
  constructor(target, before, startedAt) {
    Object.assign(this, { target, before, startedAt, landedAt: null, deleted: null, added: null, changed: false, isRead: false, seen: new Map() });
  }

  update(detail, landedAt) {
    this.deleted = paths(detail?.deleted) ?? this.deleted;
    this.added = paths(detail?.added) ?? this.added;
    this.changed ||= [detail?.added, detail?.modified, detail?.deleted, detail?.changed].some(changesRules);
    this.landedAt = landedAt;
    if (detail?.failed) {
      this.added = this.deleted = null;
      this.changed = false;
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
    if (this.deleted.has(source)) this.note(source, to);
    else for (const [p, path] of this.deleted) {
      if (p.startsWith(source + '/')) this.note(p, to + path.slice(from.length));
    }
  }

  note(from, to) {
    const known = this.seen.get(from);
    const place = this.added.get(key(to)) ?? to;
    if (known === undefined || (known && !this.added.has(key(known)))) this.seen.set(from, place);
    else if (known !== place) this.seen.set(from, null);
  }

  read(index) {
    if (this.isRead) return;
    for (const to of this.added.values()) {
      const step = index.history(to).findLast((m) => this.deleted.has(key(m.from)));
      if (step) this.note(key(step.from), to);
    }
    this.isRead = true;
  }

  renamed(from, to) {
    const id = key(from);
    const place = this.added.get(id);
    if (place === undefined) return false;
    this.added.delete(id);
    this.added.set(key(to), to);
    for (const [old, at] of this.seen) if (at === place) this.seen.set(old, to);
    return true;
  }
}

class PulledFiles {
  constructor(pulls) {
    Object.assign(this, { deleted: new Map(), added: new Map(), seen: new Map() });
    for (const pull of pulls) this.take(pull);
  }

  take({ deleted, added, seen }) {
    for (const [from, to] of this.seen) if (to && seen.has(key(to))) this.seen.set(from, seen.get(key(to)));
    for (const [from, to] of seen) if (!this.added.has(from)) this.seen.set(from, to);
    for (const [id, path] of deleted) if (!this.added.delete(id)) this.deleted.set(id, path);
    for (const [id, path] of added) if (!this.deleted.delete(id)) this.added.set(id, path);
  }

  async lost(rules, vault) {
    const named = new Set();
    for (const { literal } of rules) {
      for (let p = literal; p; p = parentOf(p)) named.add(key(p));
    }
    const lost = new Map();
    for (const [id, path] of this.deleted) {
      for (let p = path; p; p = parentOf(p)) {
        if (!named.has(key(p))) continue;
        if (!lost.has(p)) lost.set(p, []);
        lost.get(p).push(id);
      }
    }
    for (const [path, files] of lost) {
      if (await (files[0] === key(path) ? vault.adapter.exists(path) : holdsOthers(vault, path, new Map()))) lost.delete(path);
    }
    return lost;
  }

  async moves(rules, vault) {
    const moves = [];
    for (const [from, files] of await this.lost(rules, vault)) {
      const isFile = files[0] === key(from);
      const places = [];
      for (const place of this.placesOf(key(from), files)) if (isFile || await this.isNew(place, vault)) places.push(place);
      const [to] = places;
      if (places.length === 1 && !/[*?]/.test(to) && await vault.adapter.exists(to)) moves.push({ kind: 'path', from, to });
    }
    return moves.sort((a, b) => depthOf(b.from) - depthOf(a.from));
  }

  placesOf(from, files) {
    const votes = new Map();
    for (const file of files) {
      const to = this.seen.get(file);
      const rest = file.slice(from.length);
      if (!to || !this.added.has(key(to)) || !key(to).endsWith(rest)) continue;
      const place = rest ? to.split('/').slice(0, 1 - depthOf(rest)).join('/') : to;
      votes.set(place, (votes.get(place) ?? 0) + 1);
    }
    const most = Math.max(...votes.values());
    return [...votes.keys()].filter((place) => votes.get(place) === most);
  }

  async isNew(folder, vault) {
    for (const id of this.deleted.keys()) if (id.startsWith(key(folder) + '/')) return false;
    return !(await holdsOthers(vault, folder, this.added));
  }
}

class PulledRules {
  constructor(plugin) {
    this.plugin = plugin;
    this.waiting = [];
    this.isAsked = this.isJudging = false;
  }

  landed(pull) {
    if (pull.changed) this.waiting = [];
    else if (pull.eligible || (this.waiting.length && pull.deleted && pull.added)) this.waiting = [...this.waiting, pull];
    return this.again();
  }

  renamed(from, to) { if (this.waiting.filter((pull) => pull.renamed(from, to)).length) void this.again(); }

  again() {
    this.waiting = [...this.waiting];
    return this.follow();
  }

  finish(pulls) { this.waiting = this.waiting.filter((pull) => !pulls.includes(pull)); }

  async follow() {
    this.isAsked = true;
    if (this.isJudging) return;
    this.isJudging = true;
    try {
      while (this.isAsked && this.waiting.length) {
        this.isAsked = false;
        await this.judge(this.waiting);
      }
    } finally { this.isJudging = false; }
  }

  async judge(pulls) {
    const { plugin } = this;
    const isOver = () => plugin.unloading || this.waiting !== pulls;
    try {
      const isKnown = await plugin.whenReady();
      if (isOver()) return;
      const index = plugin.suite.ruleMoves();
      if (!index || !plugin.mayWriteRules()) {
        if (isKnown) this.finish(pulls);
        return;
      }
      const lost = await new PulledFiles(pulls).lost(this.rules(), plugin.app.vault);
      if (isOver()) return;
      if (!lost.size) this.finish(pulls);
      else if (await index.current() && !isOver()) {
        for (const pull of pulls) pull.read(index);
        await plugin.exclusive(() => this.save(pulls, isOver));
      }
    } catch (err) {
      if (plugin.unloading) return;
      this.finish(pulls);
      plugin.fail('rules.rename', 'could not verify the pulled paths', err, {}, 'warn');
      new Notice(t('Split View could not verify the rename, so it left the rules unchanged.'));
    }
  }

  rules() {
    const { rules, kinds } = this.plugin.classifier;
    return [...rules, ...kinds];
  }

  async save(pulls, isOver) {
    const { plugin } = this;
    const isInterrupted = () => isOver() || plugin.pulls.some((pull) => !pull.landedAt);
    const mustWait = () => isInterrupted() || plugin.rules.conflicted() || !plugin.suite.ruleMoves() || !plugin.mayWriteRules();
    await Promise.all([plugin.rules.whenWritten(), plugin.settingsWrite]);
    if (mustWait()) return;
    const moves = await new PulledFiles(pulls).moves(this.rules(), plugin.app.vault);
    if (mustWait()) return;
    const verify = () => {
      if (isOver()) throw new StaleRulesPull();
      requireChange(!plugin.suite.ruleMoves() && 'protected');
    };
    const saving = plugin.rules._saveRenames(moves, { verify, quiet: true });
    if (saving) plugin.refresh();
    if ((await saving) !== false || !isInterrupted()) this.finish(pulls);
  }
}

module.exports = { RulePull, PulledFiles, PulledRules };
