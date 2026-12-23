'use strict';

const { Notice } = require('obsidian');
const { VAULT_RULES_FILE } = require('./constants');
const { cleanLines, sameLines, sameValue } = require('./settings-core');
const { getT } = require('./strings-core');
const { t: translate } = require('../runtime/i18n');
const {
  hasConflict, isLiteralLineFor, joinText, kindRulesFor, linesForMove, mergeRuleText, parseRules,
  renameInRuleText, renameInRules, ruleLinesOf, rulePath, ruleSection, shareLines, sourcedLines, splitText,
  vaultRulesForMove, withoutConflict,
} = require('./rules');
const { describe, isNote, isRoot, toSection } = require('./classifier');
const { processVaultRules } = require('./obsidian-hooks');

class StaleRulesPull extends Error {}

class RulesStore {
  constructor(source) {
    this.source = source;
    this.guard = source.guard;
    this.vaultText = this.persistedVaultText = null;
    this.vaultWrite = Promise.resolve(true);
  }

  initialize(text) {
    this.vaultText = this.persistedVaultText = text;
    this.vaultConflict = hasConflict(text);
  }

  stageVault(text) { this.vaultText = text; }
  stageDevice(lines) { this.source.settings.rules = cleanLines(lines); }
  whenWritten() { return this.vaultWrite; }
  conflicted() { return this.vaultConflict; }
  allRules() { return sourcedLines(this.vaultText, this.source.settings.rules); }
  async readVaultRules() {
    try {
      const a = this.source.app.vault.adapter;
      return (await a.exists(VAULT_RULES_FILE)) ? await a.read(VAULT_RULES_FILE) : null;
    } catch (e) {
      console.error('Orbit Split View: could not read .split-explorer', e);
      return this.vaultText;
    }
  }

  _setVaultRules(text) {
    this.vaultText = text;
    const c = hasConflict(text);
    if (c && !this.vaultConflict) new Notice(getT().conflictNotice, 10e3);
    this.vaultConflict = c;
    this.source.classifier.setRules(this.allRules());
  }

  async loadVaultRules() {
    if (this.source.unloading) return;
    await this.vaultWrite;
    if (this.source.unloading) return;
    const text = await this.readVaultRules();
    if (this.source.unloading || text === this.vaultText) return;
    this.persistedVaultText = text;
    this._setVaultRules(text);
    this.source.refresh();
    this.source.redrawSettings();
  }

  _interruptedSave() {
    new Notice(translate('Sync interrupted the save. The shared rules are unchanged; try again after syncing.'));
  }

  _checkRuleWrite(notes, verify) {
    verify?.();
    this.guard.requireChange(!this.guard.mayWriteRules() && 'protected');
    for (const { file, path } of notes ?? []) this.source._checkEdit(file, path);
  }

  writeVaultRules(text, expected, { allowMerge = false, change = null, notes, verify, quiet = false } = {}) {
    this.source.watchWindow();
    this._setVaultRules(text);
    return this.source._trackWork(this.vaultWrite = (this.vaultWrite ?? Promise.resolve(true)).then(async () => {
      try {
        await this.source._waitForRulesPull();
        const turn = this.source.pullVersion;
        const check = (exists = true) => {
          if (this.source.unloading || this.source.pullVersion !== turn || this.source.pulls.some((p) => !p.landedAt)) throw new StaleRulesPull();
          this._checkRuleWrite(notes, verify);
          if (!exists && expected) throw new Error('The vault rules were removed.');
        };
        let disk;
        let out = text;
        await processVaultRules(this.source.app.vault.adapter, (saved) => {
          check(saved !== null);
          disk = saved;
          const current = saved ?? '';
          if (expected !== undefined && current !== (expected ?? '')) {
            if (!allowMerge) throw new Error('The vault rules changed on disk. Reload before saving.');
            const m = mergeRuleText(expected ?? '', text ?? '', current);
            if (m.conflict || m.text === null) throw new Error('Concurrent changes to .split-explorer conflicted.');
            out = m.text;
          }
          return out;
        }, check);
        if (this.vaultText === text && out !== text) this._setVaultRules(out);
        if (change) Object.assign(change, { before: disk, after: out });
        this.persistedVaultText = out;
        this.source.notifyGit();
        return true;
      } catch (err) {
        if (err instanceof StaleRulesPull) {
          if (!quiet) this._interruptedSave();
        } else if (!this.source._blockedWrite(err)) {
          console.error('Orbit Split View: could not write .split-explorer', err);
          new Notice(translate('Split View could not save the section rules and left the file on disk unchanged.'));
        }
        if (this.vaultText === text) {
          this._setVaultRules(await this.readVaultRules());
          this.source.refresh();
        }
        return false;
      }
    }));
  }

  _saveRenames(paths, { hidden, verify, quiet } = {}) {
    const before = this.vaultText;
    const rules = this.guard.mayWriteRules() ? this._followMoves(paths) : {};
    const saves = [];
    if (rules.vault) saves.push(this.writeVaultRules(this.vaultText, before, { allowMerge: true, verify, quiet }));
    if (rules.device || hidden) saves.push(this.source.persistSettings({ verify }));
    return rules.vault || rules.device ? Promise.all(saves).then((saved) => !saved.includes(false)) : null;
  }

  _usesSectionRule(item) {
    return !isNote(item) || Boolean(this.guard.usesNoteRules());
  }

  _sectionItem(item) {
    const desc = describe(item);
    if (isNote(item) && this._usesSectionRule(item)) desc.legacySection = toSection(this.source.currentProperty(item)?.value);
    return desc;
  }

  _moveByRule(item, section, rules = { vault: false, device: false }) {
    const par = this.source.classifier.fallbackSection(item);
    const desc = this._sectionItem(item);
    if (isNote(item)) (rules.notes ??= []).push({ file: item, path: item.path });
    let dev;
    if (this.source.settings.moves === 'vault') {
      const nx = vaultRulesForMove(this.vaultText, this.source.settings.rules, desc, section, par);
      if (nx.text !== this.vaultText) {
        this.vaultText = nx.text;
        rules.vault = true;
      }
      dev = nx.device;
    } else {
      dev = linesForMove(this.source.settings.rules, desc, section, par, ruleLinesOf(this.vaultText));
    }
    if (!sameLines(dev, this.source.settings.rules)) {
      this.source.settings.rules = dev;
      rules.device = true;
    }
    return rules;
  }

  names(path) { return renameInRules([...splitText(this.vaultText), ...this.source.settings.rules], path, path) !== null; }

  async knowsPlaces(paths) {
    try {
      await this.source.learnPlaces?.(paths);
      return true;
    } catch (err) {
      if (err?.code !== 'NOT_READY') throw err;
      new Notice(err.message);
      return false;
    }
  }

  _followMoves(paths = [], expected = null) {
    const rules = { vault: false, device: false };
    const device = !expected || sameLines(expected.get('device'), this.source.settings.rules);
    const vault = !expected || expected.get('vault') === this.vaultText;
    for (const op of paths) {
      const from = op.kind === 'path' ? op.from : op.kind === 'rmdir' ? op.path : null;
      const to = op.kind === 'path' ? op.to : op.kind === 'rmdir' ? op.into : null;
      if (!from || !to || this.source.staysHere?.(to)) continue;
      const ls = device ? renameInRules(this.source.settings.rules, from, to) : null;
      if (ls) {
        this.source.settings.rules = ls;
        rules.device = true;
      }
      const tx = !vault || this.vaultText === null ? null : renameInRuleText(this.vaultText, from, to);
      if (tx !== null) {
        this.vaultText = tx;
        rules.vault = true;
      }
    }
    if (rules.vault || rules.device) this.source.classifier.setRules(this.allRules());
    return rules;
  }

  _pruneLines(paths = [], rules = { vault: false, device: false }) {
    for (const op of paths) {
      const path = op.kind === 'path' ? op.to : op.kind === 'rmdir' ? op.into : null;
      const item = path && this.source.vaultItem(path);
      if (!item) continue;
      const own = this._sectionItem(item);
      const fb = this.source.classifier.fallbackSection(item);
      const sec = (ls) => ruleSection(parseRules(ls), own) ?? fb;
      const v = splitText(this.vaultText);
      const d = [...this.source.settings.rules];
      const all = [...v, ...d];
      const named = (l) => isLiteralLineFor(l, path);
      if (!all.some(named) || sec(all.filter((l) => !named(l))) !== sec(all)) continue;
      if (v.some(named)) {
        this.vaultText = joinText(v.filter((l) => !named(l)), this.vaultText);
        rules.vault = true;
      }
      if (d.some(named)) {
        this.source.settings.rules = d.filter((l) => !named(l));
        rules.device = true;
      }
      this.source.classifier.setRules(this.allRules());
    }
    return rules;
  }

  markKinds(ch, others, kind, set) {
    const rules = { vault: false, device: false };
    const tgt = this.source.settings.moves === 'device' ? 'device' : 'vault';
    for (const item of others) {
      const nx = kindRulesFor(this.vaultText, this.source.settings.rules, describe(item), kind, set, this.source.classifier.kindOf(item.parent), tgt);
      let hit = false;
      if (nx.text !== this.vaultText) {
        this.vaultText = nx.text;
        rules.vault = hit = true;
      }
      if (!sameLines(nx.device, this.source.settings.rules)) {
        this.source.settings.rules = nx.device;
        rules.device = hit = true;
      }
      if (hit) this.source.classifier.setRules(this.allRules());
    }
    this.saveRuleChanges(ch, rules, others);
  }

  async resolveConflict() {
    const ch = this.source.history.beginChange();
    this.vaultText = withoutConflict(this.vaultText);
    this.saveRuleChanges(ch, { vault: true });
    await this.source.history.endChange(ch, { type: 'resolve' });
  }

  async shareDeviceRules() {
    if (!this.source.settings.rules.length) return;
    if (!this.guard.mayWriteRules()) {
      this.guard.noticeRefusal('protected');
      return false;
    }
    if (!(await this.knowsPlaces(this.source.settings.rules.map(rulePath)))) return false;
    const own = this.source.settings.rules.filter((l) => this.source.staysHere?.(rulePath(l)));
    const shared = this.source.settings.rules.filter((l) => !own.includes(l));
    if (!shared.length) {
      this.guard.noticeRefusal('stays');
      return false;
    }
    const ch = this.source.history.beginChange();
    const items = this.source.app.vault.getAllLoadedFiles().filter((i) => !isRoot(i)).map(describe);
    const change = { kind: 'vault' };
    if (!(await this.writeVaultRules(shareLines(this.vaultText, shared, items), ch.vault, { allowMerge: true, change }))) return false;
    ch.rules.push({ change, saved: Promise.resolve(true) });
    if (sameLines(this.source.settings.rules, ch.device)) {
      this.source.settings.rules = own;
      ch.rules.push({ change: { kind: 'device', before: ch.device, after: own }, saved: this.source.persistSettings() });
    }
    this.source.classifier.setRules(this.allRules());
    this.source.refresh();
    await this.source.history.endChange(ch, { type: 'share' });
    return true;
  }

  saveRuleChanges(ch, { vault = false, device = false, allowMerge = true, notes, recover } = {}, items = null) {
    if ((vault || device) && !this.guard.mayWriteRules()) {
      this.vaultText = ch.vault;
      this.source.settings.rules = [...ch.device];
      vault = device = false;
      ch.failed = true;
      this.guard.noticeRefusal('protected');
    }
    let dest = Promise.resolve(true);
    let changed = false;
    if (vault && (ch.vault ?? '') !== (this.vaultText ?? '')) {
      const change = { kind: 'vault' };
      dest = this.writeVaultRules(this.vaultText, ch.vault, { allowMerge, change, notes });
      ch.rules.push({ change, saved: dest });
      changed = true;
    }
    if (device && !sameLines(ch.device, this.source.settings.rules)) {
      ch.rules.push({ change: { kind: 'device', before: ch.device, after: [...this.source.settings.rules] }, saved: this.source.persistSettings({ prereq: dest, notes, recover }) });
      changed = true;
    }
    if (!changed) return;
    this.source.classifier.setRules(this.allRules());
    if (items) this.source.relist(items, { subtree: true });
    else this.source.refresh();
  }

  rulesOf(s) { return s === 'vault' ? this.vaultText : [...this.source.settings.rules]; }
  _stale() { new Notice(getT().staleDraft); return false; }
  async saveRulesEdit(scope, val, exp) {
    if (!sameValue(this.rulesOf(scope), exp)) return this._stale();
    const ch = this.source.history.beginChange();
    if (scope === 'vault') {
      const text = val.trim() ? `${val.replace(/\s+$/, '')}\n` : '';
      if ((this.vaultText ?? '') === text) return true;
      this.vaultText = text;
    } else {
      this.source.settings.rules = cleanLines(val.split('\n'));
    }
    this.saveRuleChanges(ch, { [scope]: true, allowMerge: false, recover: this.source._settingsForEdit() });
    await this.source.history.endChange(ch, { type: 'rules' });
    return !ch.failed;
  }
}

module.exports = { RulesStore, StaleRulesPull };
