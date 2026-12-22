'use strict';

const { Notice, TFile, TFolder } = require('obsidian');
const { BULK_CONCURRENCY, HISTORY_VERSION, UNDOABLE, YIELD_MS, cancelTimeout, runBounded, scheduleTimeout } = require('./constants');
const { cleanLines, localDate, nowMs, sameLines, sameValue } = require('./settings-core');
const { getT } = require('./strings-core');
const { t: translate } = require('../runtime/i18n');
const { isLiteralLineFor, joinText, linesForMove, parseRules, renameInRuleText, renameInRules, ruleLinesOf, ruleSection, splitText, vaultRulesForMove } = require('./rules');
const { parentOf } = require('./hidden');
const { checkOp, inside, movesOf, outermostItems, planDrop, relinkMoved, linkSources, traceOps } = require('./disk-move');
const { actionableEntry, describeEntry, entriesNewerThan, formatList, formatTime, laterNames, planRevert, planSnapshot, renamedPath, undoneIds } = require('./history');
const { describe, isNote, isRoot, kindOf, toSection } = require('./classifier');
const { moveVaultItem, removeEmptyFolderOnDisk } = require('./obsidian-hooks');

const isItem = (i) => (i instanceof TFile || i instanceof TFolder) && !isRoot(i);
const walkNotes = (i, fn) => {
  if (i instanceof TFolder) i.children.forEach((c) => walkNotes(c, fn));
  else if (isNote(i)) fn(i);
};
const canRestore = (e) => actionableEntry(e) && e.type !== 'rename';

class StalePreviewError extends Error {
  constructor(p) {
    super(`The section property of ${p} changed after the preview.`);
    this.name = 'StalePreviewError';
  }
}
class ItemChanged extends Error {
  constructor(path) {
    super(`${path} is not the item that was picked.`);
    this.path = path;
  }
}
class WriteRefused extends Error {
  constructor(reason) {
    super('Write refused.');
    this.reason = reason;
  }
}
function requireChange(reason) {
  if (reason) throw new WriteRefused(reason);
}

class MoveEngine {
  constructor({ app, history, guard, source }) {
    Object.assign(this, { app, history, guard, source });
    this.ownMoves = new Set();
    this.moveQueue = Promise.resolve();
  }

  checkRename(file, to) {
    for (const move of this.ownMoves) if (file === move.file && to === move.to) move.check();
  }

  ownsRename(oldPath, path) {
    return [...this.ownMoves].some(({ from, to }) => inside(oldPath, from) && renamedPath(oldPath, from, to) === path);
  }

  _isArchiveDrop(items, tgt) { const a = this.source.archivePath(); return Boolean(a) && inside(tgt, a) && items.some((i) => !inside(i.path, a)); }
  copyPath(file, folder) {
    const base = isRoot(folder) ? '' : `${folder.path}/`;
    const name = file.name;
    const dot = file instanceof TFolder ? -1 : name.lastIndexOf('.');
    const ext = dot > 0 && dot < name.length - 1 ? name.slice(dot + 1) : '';
    const stem = ext ? name.slice(0, dot) : name;
    return this.app.vault.getAvailablePath?.(base + stem, ext) ?? base + name;
  }

  pasteItems(folder, paths, operation, selected, enqueue) {
    const files = paths.map((path) => {
      const file = this.source.vaultItem(path);
      this._checkItem(selected.get(path) ?? file, path);
      return file;
    });
    const items = outermostItems(files);
    if (items.some((file) => file instanceof TFolder && inside(folder.path, file.path))) {
      new Notice(getT().dropSelf);
      return [];
    }
    const target = folder.path;
    const picked = items.map((file) => ({ file, path: file.path }));
    const paste = async () => {
      if (!isRoot(folder)) this._checkItem(folder, target);
      for (const { file, path } of picked) this._checkItem(file, path);
      if (operation === 'cut') {
        await this.moveToFolder(items, folder);
        return picked.filter(({ file, path }) => file.path !== path).map(({ file }) => file.path);
      }
      const check = (file, opts) => {
        const to = this.copyPath(file, folder);
        requireChange(this.guard.mayChange('copy', file, to, opts));
        return to;
      };
      for (const file of items) check(file);
      const copied = [];
      for (const { file, path } of picked) {
        if (!isRoot(folder)) this._checkItem(folder, target);
        this._checkItem(file, path);
        const to = check(file, { quiet: true });
        await this.app.vault.copy(file, to);
        copied.push(to);
      }
      return copied;
    };
    return enqueue(paste);
  }

  _usesSectionRule(item) {
    return !isNote(item) || Boolean(this.guard.usesNoteRules());
  }

  _sectionItem(item) {
    const desc = describe(item);
    if (isNote(item) && this._usesSectionRule(item)) desc.legacySection = toSection(this.source.currentProperty(item)?.value);
    return desc;
  }

  _ruleDropRefusal(items, section, folder) {
    return !this.guard.mayWriteRules() && items.some((i) => this._needsSectionRule(i, section, folder)) ? 'protected' : null;
  }

  _needsSectionRule(item, section, folder, to) {
    if (!this._usesSectionRule(item) || this.source.classifier.sectionOf(item) === section) return false;
    if (!folder || folder === item.parent) return true;
    const dest = this._sectionItem(item);
    dest.path = to ?? (isRoot(folder) ? item.name : folder.path + '/' + item.name);
    dest.name = dest.path.split('/').pop();
    return (ruleSection(this.source.classifier.rules, dest) ?? this.source.classifier.sectionOf(folder)) !== section;
  }

  _moveByRule(item, section, rules = { vault: false, device: false }) {
    const par = this.source.classifier.fallbackSection(item);
    const desc = this._sectionItem(item);
    if (isNote(item)) (rules.notes ??= []).push({ file: item, path: item.path });
    let dev;
    if (this.source.settings.moves === 'vault') {
      const nx = vaultRulesForMove(this.source.vaultText, this.source.settings.rules, desc, section, par);
      if (nx.text !== this.source.vaultText) {
        this.source.vaultText = nx.text;
        rules.vault = true;
      }
      dev = nx.device;
    } else {
      dev = linesForMove(this.source.settings.rules, desc, section, par, ruleLinesOf(this.source.vaultText));
    }
    if (!sameLines(dev, this.source.settings.rules)) {
      this.source.settings.rules = dev;
      rules.device = true;
    }
    return rules;
  }

  _moveNote(file, section, change = null) {
    const exp = this.source.classifier.inheritedSection(file) === section ? null : section;
    if (!this.source.classifier.pending.has(file) && this.source.classifier.propertySection(file) === exp) return Promise.resolve();
    const bef = this.source.currentProperty(file);
    return this.source.writeProperty(file, exp ? { key: bef?.key ?? this.source.settings.property, value: exp } : null, { section, change });
  }

  async _commitMoves(ch, rules, noteMoves, writeNote, relistItems = null, ruleOpts = {}) {
    const had = rules.vault || rules.device;
    if (had) this.source.saveRuleChanges(ch, { ...rules, ...ruleOpts }, relistItems);
    else if (relistItems?.length) this.source.relist(relistItems, { subtree: true });
    await runBounded(noteMoves, BULK_CONCURRENCY, writeNote);
    if (!had && noteMoves.length) this.source.relist(noteMoves.map((m) => m.file ?? m));
  }

  _refused(reason) {
    if (!reason) return false;
    this.guard.noticeRefusal(reason);
    return true;
  }

  _blockedWrite(err) {
    if (err instanceof WriteRefused) return this._refused(err.reason);
    if (err instanceof StalePreviewError) new Notice(getT().stalePlan);
    else if (err instanceof ItemChanged) new Notice(translate('{path} was moved, removed or replaced in the meantime, so nothing was done to it.', { path: err.path }));
    else return false;
    return true;
  }

  _checkItem(file, path) {
    if (this.source.unloading || !file || file.path !== path || this.source.vaultItem(path) !== file) throw new ItemChanged(path);
  }

  _checkEdit(file, path) {
    this._checkItem(file, path);
    requireChange(this.guard.mayChange('edit', file, null, { quiet: true }));
  }

  _opRefusal(op, file, opts = { quiet: true }) {
    if (op.kind === 'mkdir') return this.guard.mayChange('mkdir', null, op.path, opts);
    const from = op.from ?? op.path;
    const action = op.kind === 'path' ? 'move' : 'delete';
    const ref = file && this.guard.mayChange(action, file, op.to, opts);
    return ref || (file?.path !== from ? this.guard.mayChange(action, { path: from, folder: op.folder ?? true }, op.to, opts) : null);
  }

  _planSources(plan) {
    const sources = new Map();
    const prior = [];
    const pin = (op, path) => { if (path) sources.set(op, { path, file: this.source.vaultItem(path) }); };
    for (const c of plan.changes ?? []) if (c.kind === 'property') pin(c, c.path);
    for (const op of plan.ops ?? []) {
      if (op.kind !== 'mkdir') pin(op, traceOps(prior, op.from ?? op.path).path);
      prior.push(op);
    }
    return sources;
  }

  _allowPlan(plan, sources) {
    for (const { path, file } of sources.values()) {
      if (!file || this.source.vaultItem(path) !== file) {
        new Notice(getT().stalePlan);
        return false;
      }
    }
    for (const c of plan.changes ?? []) {
      if (c.kind === 'property' && !c.before && c.after && this.guard.usesNoteRules()) {
        new Notice(translate('The old section property was not added. Use a section rule instead.'));
        return false;
      }
      const ref = c.kind === 'property' ? this.guard.mayChange('edit', c.path) : !this.guard.mayWriteRules() && 'protected';
      if (this._refused(ref)) return false;
    }
    for (const op of plan.ops ?? []) {
      if (this._refused(this._opRefusal(op, sources.get(op)?.file, {}))) return false;
    }
    return true;
  }

  async moveOnDisk(op, { archive = false, expected } = {}) {
    const { from, to, folder } = op;
    if (this.source.unloading) throw new Error('Plugin is unloading.');
    const item = this.source.vaultItem(from);
    if (!item || (item instanceof TFolder) !== folder) throw new Error(`${from} is no longer there.`);
    if (this.source.kindAt(to) || await this.app.vault.adapter.exists(to)) throw new Error(`${to} is taken.`);
    if (this.source.kindAt(parentOf(to)) !== 'folder') throw new Error(`${parentOf(to)} is missing.`);
    const arch = this.source.archivePath();
    const preserveLinks = !(archive || op.archive || Boolean(arch && inside(to, arch) && !inside(from, arch)));
    const check = () => {
      this._checkItem(expected ?? item, from);
      requireChange(this._opRefusal(op, item));
    };
    check();
    const own = { from, to, file: item, check };
    this.ownMoves.add(own);
    try {
      try {
        await moveVaultItem(this.app, item, to, { preserveLinks });
      } catch (err) {
        if (item.path !== to || this.source.vaultItem(to) !== item) throw err;
        this.source.fail('move.links', 'could not update links after moving', err, { from, to }, 'warn');
        const paths = err?.code === 'LINKS_NOT_UPDATED' && Array.isArray(err.paths) ? err.paths : [];
        const message = translate('Moved {path}, but some links could not be updated.', { path: to });
        new Notice(paths.length ? `${message}\n${formatList(paths, 5)}` : message, 10e3);
        return;
      }
      if (item.path !== to) {
        await new Promise((resolve, reject) => {
          let done = false;
          let poll = null;
          let ref = null;
          const fin = (err) => {
            if (done) return;
            done = true;
            if (ref) this.app.vault.offref?.(ref);
            cancelTimeout(timer);
            cancelTimeout(poll);
            if (err) reject(err);
            else resolve();
          };
          const timer = scheduleTimeout(() => fin(new Error(`${to} did not appear.`)), 10e3);
          if (typeof this.app.vault.on === 'function') ref = this.app.vault.on('rename', (f) => { if (f === item && item.path === to) fin(); });
          const chk = () => (this.source.unloading ? fin(new Error('Plugin is unloading.')) : item.path === to ? fin() : (poll = scheduleTimeout(chk, ref ? 250 : 50)));
          chk();
        });
      }
    } finally {
      this.ownMoves.delete(own);
    }
  }

  _followMoves(paths = [], expected = null) {
    const rules = { vault: false, device: false };
    const device = !expected || sameLines(expected.get('device'), this.source.settings.rules);
    const vault = !expected || expected.get('vault') === this.source.vaultText;
    for (const op of paths) {
      const from = op.kind === 'path' ? op.from : op.kind === 'rmdir' ? op.path : null;
      const to = op.kind === 'path' ? op.to : op.kind === 'rmdir' ? op.into : null;
      if (!from || !to) continue;
      const ls = device ? renameInRules(this.source.settings.rules, from, to) : null;
      if (ls) {
        this.source.settings.rules = ls;
        rules.device = true;
      }
      const tx = !vault || this.source.vaultText === null ? null : renameInRuleText(this.source.vaultText, from, to);
      if (tx !== null) {
        this.source.vaultText = tx;
        rules.vault = true;
      }
    }
    if (rules.vault || rules.device) this.source.classifier.setRules(this.source.allRules());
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
      const v = splitText(this.source.vaultText);
      const d = [...this.source.settings.rules];
      const all = [...v, ...d];
      const named = (l) => isLiteralLineFor(l, path);
      if (!all.some(named) || sec(all.filter((l) => !named(l))) !== sec(all)) continue;
      if (v.some(named)) {
        this.source.vaultText = joinText(v.filter((l) => !named(l)), this.source.vaultText);
        rules.vault = true;
      }
      if (d.some(named)) {
        this.source.settings.rules = d.filter((l) => !named(l));
        rules.device = true;
      }
      this.source.classifier.setRules(this.source.allRules());
    }
    return rules;
  }

  _moveTarget(items, target, archive) {
    const ref = this.guard.moveRefusal(items, target, archive);
    if (ref) {
      this.guard.noticeRefusal(ref);
      return null;
    }
    if (!archive && items.some((i) => i instanceof TFolder && inside(target, i.path))) {
      new Notice(getT().dropSelf);
      return null;
    }
    return this.dropItems(items, target, { section: archive && this.source.splitActive ? this.source.sectionOfPath(this.source.archivePath()) : null, archive, notify: true });
  }

  async moveToFolder(items, f) {
    const tgt = isRoot(f) ? '' : f.path;
    return this._moveTarget(items, tgt, this._isArchiveDrop(items, tgt));
  }

  archiveItems(items) {
    const a = this.source.archivePath();
    return a ? this._moveTarget(items, a, true) : null;
  }

  dropItems(items, target, opts = {}) {
    const picked = items.filter(isItem).map((file) => ({ file, path: file.path }));
    return this.exclusive(() => this.source.timed('drop', () => this._runDrop(picked, target, opts), () => ({ items: picked.length, target, archive: Boolean(opts.archive) })));
  }

  _dropJournal() {
    return require('./drop-journal').openJournal(this.app, this.source.manifest, this.source.deviceId);
  }

  async _beginJournal(ch, plan, entry, sources) {
    ch.journal = this._dropJournal();
    try {
      entry.id = await ch.journal.begin({ ...plan, sources }, entry, this.source.settings.history, () => this._recoverDrop(ch.journal));
      if (this._planCurrent(plan, sources)) return true;
      await this._clearDrop(ch.journal);
      return false;
    } catch (err) {
      if (!this.awaitingDrop) this._journalError(err);
      return false;
    }
  }

  _journalError(err) {
    this.source.fail('drop.recovery', 'could not update the interrupted drop record', err);
    new Notice(translate('Split View could not save the move record. Check the files and restart before moving more items.'), 10e3);
  }

  _clearDrop(journal) {
    return journal?.clear().catch((err) => this.source.fail('drop.cleanup', 'could not remove the completed move record', err, {}, 'warn'));
  }

  retryDropRecovery() {
    if (this.source.unloading || (this.recovery && !this.awaitingDrop)) return;
    this.awaitingDrop = false;
    this.recovery = this.exclusive(() => this._recoverDrop()).catch((err) => {
      this.awaitingDrop = true;
      this._journalError(err);
    });
  }

  _waitForDropPermission() {
    if (this.guard.readyForRecovery() !== false) return false;
    this.awaitingDrop = true;
    new Notice(translate('Split View kept the move record and will finish recovery when permissions are known.'));
    return true;
  }

  async _recoverDrop(journal = this._dropJournal()) {
    this.awaitingDrop = false;
    const pending = await journal.read((p) => this.source.kindAt(p));
    if (!pending || this.source.unloading) return;
    if (pending.damaged) {
      this.source.report('warn', 'drop.damaged', undefined, { path: pending.damaged });
      new Notice(translate('Split View kept the damaged move record at {path} and moved no files during recovery.', { path: pending.damaged }), 10e3);
      return;
    }
    await this.history.historyWrite;
    const { paths, id, entry, final, prepared, revert } = pending;
    const history = pending.history && this.source.settings.history;
    if (history) {
      const all = await this.history.loadHistory();
      if (this.history.historyReadFailed) throw new Error('Cannot check whether the interrupted drop was recorded.');
      if (all.some((e) => e.id === id)) return this._clearDrop(journal);
    }
    if (this.source.unloading) return;
    if (!paths.length && !revert) {
      new Notice(translate('No move could be verified after the interruption. No files were moved on restart.'));
      return this._clearDrop(journal);
    }
    const moves = paths.filter((op) => op.kind === 'path');
    const record = { ...entry, id };
    if (!revert) record.items = moves.map((op) => ({ path: op.from, to: op.to, kind: kindOf(this.source.vaultItem(op.to)) }));
    if (this._waitForDropPermission()) return;
    if (this.source._followHidden(paths)) {
      if (!await this.source.persistSettings()) {
        this.awaitingDrop = true;
        return;
      }
      if (this.source.unloading || this._waitForDropPermission()) return;
    }
    const denied = !final && (!revert || revert.changes.some((c) => c.kind !== 'property')) && !this.guard.mayWriteRules();
    if (final) {
      if (history && !await this.history.record({ ...record, changes: final.changes, links: final.links })) {
        this.awaitingDrop = true;
        return;
      }
    } else {
      const links = prepared?.links ?? (history ? await pending.links() : []);
      if (this.source.unloading || this._waitForDropPermission()) return;
      const ch = this.history.beginChange();
      ch.pathsFirst = !revert;
      ch.journal = journal;
      ch.paths = paths;
      ch.links = links;
      const moved = laterNames(moves).path;
      const prior = new Map();
      const applied = new Map();
      for (const c of revert?.changes ?? prepared?.rules ?? []) {
        if (c.kind === 'property') {
          if (sameValue(c.after, this.history.currentState().property(moved(c.path)))) ch.properties.push(c);
        } else if (sameValue(c.after, this.source.rulesOf(c.kind))) {
          ch.rules.push({ change: c, saved: Promise.resolve(true) });
          applied.set(c.kind, c.after);
        } else if (sameValue(c.before, this.source.rulesOf(c.kind))) prior.set(c.kind, c.before);
      }
      if (!denied) {
        const rules = this._followMoves(paths, revert ? prior : null);
        if (revert) {
          const waiting = this._followMoves(revert.remaining, applied);
          rules.vault ||= waiting.vault;
          rules.device ||= waiting.device;
          rules.allowMerge = false;
        }
        this.source.saveRuleChanges(ch, rules);
      }
      const changes = await this.history._completedChanges(ch);
      if (this.source.unloading || ch.failed) {
        this.awaitingDrop = true;
        return;
      }
      if (history && changes.length && !await this.history._recordChange(ch, record, changes)) {
        this.awaitingDrop = true;
        return;
      }
    }
    await this._clearDrop(journal);
    new Notice(denied
      ? translate('The completed moves are safe, but you do not have permission to update the section rules.')
      : entry.partial ? translate('Split View kept the completed steps. Repeat the interrupted Undo or Restore to finish the remaining moves.')
      : translate('Split View recovered the completed moves. The remaining items were not moved.'), 10e3);
  }

  async _runDrop(picked, target, { section = null, archive = false, notify = false }) {
    const t = getT();
    const files = picked.map(({ file }) => file);
    if (!files.length) return null;
    const stale = () => {
      const gone = picked.find(({ file, path }) => this.source.vaultItem(path) !== file);
      if (!gone) return false;
      this._blockedWrite(new ItemChanged(gone.path));
      if (picked.length > 1) new Notice(t.notMoved(formatList(picked.map((i) => i.path), 5)), 8e3);
      return true;
    };
    if (archive) {
      if (stale() || this._refused(this.guard.moveRefusal(files, target, true))) return null;
      try {
        if (await this.guard.takesArchive(files)) return null;
      } catch (err) {
        this.source.fail('archive.check', 'could not check the archive', err);
        new Notice(t.moveFailed(files[0].path));
        return null;
      }
    }
    await Promise.all(this.source.writes.values());
    if (stale()) return null;
    const plan = planDrop(files.map(describe), target, {
      archive: archive ? this.source.archivePath() : null,
      kind: (x) => this.source.kindAt(x),
      realPath: (x) => this.app.vault.getAbstractFileByPathInsensitive?.(x)?.path ?? null,
      children: (x) => {
        const f = this.source.vaultItem(x);
        return f instanceof TFolder ? f.children.filter((c) => c instanceof TFile || c instanceof TFolder).map(describe) : [];
      },
      date: localDate(),
      label: t.archiveSuffix,
    });
    const sources = this._planSources(plan);
    if (!this._allowPlan(plan, sources)) return null;
    const candidates = plan.placed.map((i) => ({ ...i, file: this.source.vaultItem(i.path) }));
    if (section) {
      for (const { path, to, file } of candidates) {
        if (!file || this.source.classifier.sectionOf(file) === section) continue;
        if (isNote(file)) {
          if (this._refused(this.guard.mayChange('edit', file) || (to !== path && this.guard.mayChange('edit', to)))) return null;
        }
        if (!archive && !this.guard.mayWriteRules() && this._needsSectionRule(file, section, this.source.vaultItem(parentOf(to)), to)) {
          this.guard.noticeRefusal('protected');
          return null;
        }
      }
    }
    const change = this.history.beginChange();
    change.pathsFirst = true;
    const entry = { type: 'drop', target, ...(archive ? { archive: true } : {}), ...(section ? { section } : {}) };
    if (plan.ops.length > 1 && !await this._beginJournal(change, plan, entry, sources)) return null;
    const { kept, ok } = await this.applyOps(plan.ops, change, { archive: Boolean(archive), sources });
    if (this.source.unloading && change.journal) return null;
    if (!ok) {
      const left = candidates.filter((i) => i.to !== i.path && this.source.vaultItem(i.to) !== i.file);
      if (left.length > 1) new Notice(t.notMoved(formatList(left.map((i) => i.path), 5)), 8e3);
      if (!change.paths.length) {
        await this._clearDrop(change.journal);
        return null;
      }
    }
    if (this.source._followHidden(change.paths)) await this.source.persistSettings();
    change.links = await this.relinkMoves(change);
    change.vault = this.source.vaultText;
    change.device = [...this.source.settings.rules];
    const locked = !this.guard.mayWriteRules();
    const rules = locked ? { vault: false, device: false } : this._followMoves(change.paths);
    const placed = candidates.filter((i) => i.file && i.file === this.source.vaultItem(i.to)
      && (i.to === i.path || change.paths.some((o) => o.kind === 'path' && o.to === i.to)));
    if (!rules.vault && !rules.device) this.source.classifier.forgetMany(placed.map((x) => x.file));
    if (!locked) this._pruneLines(change.paths, rules);
    const noteMoves = [];
    const notes = new Set();
    if (section) {
      for (const { file } of placed) {
        if (this.source.classifier.sectionOf(file) === section) continue;
        if (!this._usesSectionRule(file)) noteMoves.push({ file, section });
        else if (!locked) this._moveByRule(file, section, rules);
      }
    }
    if (!this.guard.usesNoteRules()) for (const { file } of placed) {
      if (isNote(file)) notes.add(file);
      else if (file instanceof TFolder && change.paths.some((o) => o.kind === 'path' && o.to === file.path)) walkNotes(file, (n) => notes.add(n));
    }
    for (const f of notes) {
      if (this.source.writes.has(f) || this.source.classifier.pending.has(f)) continue;
      const own = this.source.classifier.propertySection(f);
      if (own && this.source.classifier.inheritedSection(f) === own && !noteMoves.some((m) => m.file === f)
        && !this.guard.mayChange('edit', f, null, { quiet: true })) noteMoves.push({ file: f, section: own });
    }
    const preparing = change.journal?.append({
      rules: ['vault', 'device'].filter((kind) => rules[kind]).map((kind) => ({ kind, before: change[kind], after: this.source.rulesOf(kind) })),
      links: change.links,
    }).catch((err) => this._journalError(err));
    await this._commitMoves(change, rules, noteMoves, ({ file, section: s }) => this._moveNote(file, s, change), placed.map((x) => x.file));
    await preparing;
    if (this.source.unloading && change.journal) return null;
    const rec = await this.history.endChange(change, {
      ...entry,
      items: placed.map(({ path: pa, to, file }) => ({ path: pa, to, kind: kindOf(file) })),
    });
    if (rec || !this.source.settings.history) await this._clearDrop(change.journal);
    if (plan.skipped.length) new Notice(t.notMoved(formatList(plan.skipped.map((i) => i.path), 5)), 8e3);
    if (kept.length) new Notice(t.keptFolders(formatList(kept, 5)), 8e3);
    const moved = change.paths.filter((o) => o.kind === 'path' || (archive && o.kind === 'rmdir')).length;
    if (notify && moved) this.source.noticeUndo(archive ? t.archivedDone(moved) : t.dropped(moved, target || t.vaultRoot), rec);
    return rec;
  }

  _sectionRefusal(items, opts = {}) {
    return this._markRefusal(items, opts) || (items.some((i) => this._usesSectionRule(i)) && !this.guard.mayWriteRules() ? 'protected' : null);
  }

  _markRefusal(items, opts = {}) {
    if (items.some((i) => !isNote(i)) && !this.guard.mayWriteRules()) return 'protected';
    return this.guard.refusalOf('edit', items.filter(isNote), undefined, opts);
  }

  async moveItems(items, section, type = 'move') {
    if (this._refused(this._sectionRefusal(items))) return null;
    const ch = this.history.beginChange();
    const moved = items.map((i) => ({ path: i.path, kind: kindOf(i), from: this.source.classifier.sectionOf(i) }));
    const notes = [];
    const rules = { vault: false, device: false };
    for (const i of items) {
      if (!this._usesSectionRule(i)) notes.push(i);
      else this._moveByRule(i, section, rules);
    }
    await this._commitMoves(ch, rules, notes, (f) => this._moveNote(f, section, ch), rules.vault || rules.device ? items : null);
    return this.history.endChange(ch, { type, section, items: moved });
  }

  exclusive(task) {
    const run = this.source._trackWork((this.moveQueue ?? Promise.resolve()).then(() => task()));
    this.moveQueue = run.catch(() => {});
    return run;
  }

  async applyOps(ops, ch, { archive = false, sources } = {}) {
    ch.paths = ch.paths ?? [];
    ch.linkSources = new Map();
    const kept = [];
    for (const [step, op] of ops.entries()) {
      const count = ch.paths.length;
      try {
        if (op.kind === 'mkdir') {
          const cur = this.source.kindAt(op.path);
          if (cur === 'folder') continue;
          if (cur || await this.app.vault.adapter.exists(op.path)) throw new Error(`${op.path} is taken.`);
          requireChange(this._opRefusal(op));
          await this.app.vault.createFolder(op.path);
          (ch.created ??= []).push(this.source.vaultItem(op.path));
          ch.paths.push({ kind: 'mkdir', path: op.path });
        } else if (op.kind === 'rmdir') {
          const f = this.source.vaultItem(op.path);
          const check = () => {
            this._checkItem(sources?.get(op)?.file ?? f, op.path);
            requireChange(this._opRefusal(op, f));
          };
          if (f instanceof TFolder && !f.children.length && await removeEmptyFolderOnDisk(this.app, f, op.path, check)) {
            ch.paths.push({ kind: 'rmdir', path: op.path, ...(op.into ? { into: op.into } : {}) });
          } else if (this.source.kindAt(op.path) === 'folder') {
            kept.push(op.path);
          }
        } else if (op.kind === 'path') {
          const files = await this._captureLinks(ch.linkSources, sources?.get(op)?.file ?? this.source.vaultItem(op.from));
          if (ch.journal && this.source.settings.history) await ch.journal.capture(step, files, ch.linkSources);
          await this.moveOnDisk(op, { archive, expected: sources?.get(op)?.file });
          ch.paths.push({ kind: 'path', from: op.from, to: op.to, folder: op.folder, ...(op.archive ? { archive: true } : {}) });
        }
      } catch (err) {
        if (!this._blockedWrite(err)) {
          this.source.fail('move.failed', 'could not move', err, { op: op.kind, path: op.from ?? op.path, to: op.to });
          new Notice(getT().moveFailed(op.from ?? op.path), 10e3);
        }
        ch.failed = true;
        return { kept, ok: false };
      }
      if (ch.journal) {
        try { await ch.journal.append({ step, done: ch.paths.length > count }); }
        catch (err) {
          this._journalError(err);
          ch.failed = true;
          return { kept, ok: false };
        }
      }
    }
    return { kept, ok: true };
  }

  async _captureLinks(notes, item) {
    const files = [];
    walkNotes(item, (f) => {
      if (notes.has(f)) return;
      const cache = this.app.metadataCache?.getFileCache?.(f);
      if (cache && ![...(cache.links ?? []), ...(cache.embeds ?? [])].some((e) => typeof e?.original === 'string' && (/^!?\[\[\.\.?\//.test(e.original) || (/^!?\[(?!\[)/.test(e.original) && e.original.includes(']('))))) return;
      files.push(f);
    });
    await runBounded(files, BULK_CONCURRENCY, async (f) => {
      const path = f.path;
      try {
        const text = await this.app.vault.cachedRead(f);
        notes.set(f, linkSources(text, (p) => this.app.metadataCache?.getFirstLinkpathDest?.(p, path)));
      } catch (err) {
        this.source.fail('relink.read', 'could not read link targets', err, { path }, 'warn');
      }
    });
    return files;
  }

  async relinkMoves(ch, undo = null) {
    const moves = (ch.paths ?? []).filter((o) => o.kind === 'path');
    if (!moves.length) return;
    const links = [];
    const fwd = (p, s = 0) => {
      let c = p;
      for (let j = s; j < moves.length; j++) c = renamedPath(c, moves[j].from, moves[j].to);
      return c;
    };
    const notes = new Map();
    moves.forEach((m, i) => walkNotes(this.source.vaultItem(fwd(m.to, i + 1)), (f) => {
      if (!notes.has(f.path)) {
        const tr = traceOps(moves, f.path);
        if (tr.path) notes.set(f.path, tr.path);
      }
    }));
    const exists = (p) => this.source.kindAt(p) !== null;
    const moved = (p) => fwd(p, 0);
    let slice = nowMs();
    for (const [p, before] of notes) {
      const file = this.source.vaultItem(p);
      const sources = ch.linkSources?.get(file);
      if (!sources?.size || parentOf(p) === parentOf(before) || (undo && !undo.has(before))) continue;
      if (nowMs() - slice > YIELD_MS) {
        await new Promise((r) => scheduleTimeout(r, 0));
        slice = nowMs();
      }
      try {
        const targets = [];
        const resolve = (path) => this.app.metadataCache?.getFirstLinkpathDest?.(path, p);
        const opts = { exists, moved, undo: undo?.get(before), changes: targets, sources, resolve };
        const text = await this.app.vault.cachedRead(file);
        if (relinkMoved(text, before, p, opts) === text) {
          if (targets.length) links.push({ path: p, targets });
          continue;
        }
        this._checkEdit(file, p);
        const { saveOpenNote, OPEN_NOTE_CHANGED } = require('../storage/open-editor');
        if (await saveOpenNote(this.app, file) === 'changed') {
          new Notice(translate(OPEN_NOTE_CHANGED));
          continue;
        }
        this._checkEdit(file, p);
        await this.app.vault.process(file, (current) => {
          this._checkEdit(file, p);
          targets.length = 0;
          return relinkMoved(current, before, p, opts);
        });
        if (targets.length) links.push({ path: p, targets });
      } catch (err) {
        if (this._blockedWrite(err)) continue;
        this.source.fail('relink.failed', `could not update the links of ${p}`, err, { path: p }, 'warn');
      }
    }
    return links;
  }

  _canUndo(e) {
    return !e.partial && actionableEntry(e) && (UNDOABLE.has(e.type) || e.type === 'undo')
      && (e.changes ?? []).some((c) => c.kind !== 'device' || e.device === this.source.deviceId);
  }

  _planOk(plan) {
    const t = getT();
    if (plan.blocked) {
      new Notice(t.historyBlocked);
      return false;
    }
    if (plan.refused?.length) {
      new Notice(t.undoRefused(formatList(plan.refused.map((i) => i.path), 5)), 10e3);
      return false;
    }
    if (!plan.changes.length && !plan.ops?.length) {
      new Notice(plan.skipped.length ? t.skipped(formatList(plan.skipped.map((i) => i.path), 5)) : t.alreadyThere);
      return false;
    }
    return true;
  }

  async _readyHistory() {
    if (this.awaitingDrop) this.retryDropRecovery();
    await this.recovery;
    if (this.awaitingDrop) return null;
    const t = getT();
    if (!this.source.settings.history) {
      new Notice(t.historyOff);
      return null;
    }
    const all = await this.history.loadHistory();
    return this.history.historyReadFailed ? (new Notice(t.historyBlocked), null) : all;
  }

  async undo(entry) {
    const all = await this._readyHistory();
    if (!all) return;
    const t = getT();
    const plan = planRevert([...entriesNewerThan(all, entry), entry], new Set([entry.id]), this.history.currentState(), { device: this.source.deviceId });
    if (!this._planOk(plan) || !(await this.applyPlan(plan, { type: 'undo', undoes: entry.id }))) return;
    const desc = describeEntry(entry, new Map(all.map((i) => [i.id, i])), this.source.deviceId);
    new Notice(`${t.undid(desc)}${plan.skipped.length ? `\n${t.skipped(formatList(plan.skipped.map((i) => i.path), 5))}` : ''}`, 8e3);
  }

  async undoLast() {
    const all = await this._readyHistory();
    if (!all) return;
    const undone = undoneIds(all);
    const entry = all.find((i) => i.device === this.source.deviceId && UNDOABLE.has(i.type) && !undone.has(i.id) && this._canUndo(i));
    if (!entry) new Notice(getT().nothingToUndo);
    else await this.undo(entry);
  }

  async restore(entry) {
    const all = await this._readyHistory();
    if (!all) return;
    const t = getT();
    const newer = entriesNewerThan(all, entry);
    if (!canRestore(entry) || newer.some((i) => !actionableEntry(i))) {
      new Notice(t.historyBlocked);
      return;
    }
    const cur = this.history.currentState();
    const snap = entry.type === 'snapshot';
    const plan = snap
      ? planSnapshot(entry, movesOf(newer), cur, { device: this.source.deviceId })
      : planRevert([...newer, entry], new Set([...newer, entry].map((i) => i.id)), cur, { device: this.source.deviceId, force: true });
    if (!this._planOk(plan)) return;
    const sources = this._planSources(plan);
    if (!this._allowPlan(plan, sources)) return;
    const notes = plan.changes.filter((c) => c.kind === 'property').length;
    const items = [
      ...(plan.ops?.length ? [t.confirmPaths(plan.ops.length)] : []),
      ...(plan.changes.some((c) => c.kind === 'vault') ? [t.confirmVault] : []),
      ...(plan.changes.some((c) => c.kind === 'device') ? [t.confirmDevice] : []),
      ...(notes ? [t.confirmNotes(notes)] : []),
    ];
    const tm = formatTime(entry.time);
    const lines = [
      snap ? t.confirmSnapshot(tm, entry.name ?? null) : t.confirmBefore(tm),
      ...(plan.skipped.length ? [t.confirmSkipped(plan.skipped.length)] : []),
      t.confirmUndo,
    ];
    this.source.confirmRestore({
      title: t.confirmTitle,
      lines,
      items,
      confirm: t.restore.replace(/…$/, ''),
      onConfirm: async () => {
        if (await this.applyPlan(plan, snap ? { type: 'restore', snapshot: entry.id } : { type: 'restore', before: entry.id }, sources)) new Notice(t.restored);
      },
    });
  }

  async applyPlan(plan, entry, sources = this._planSources(plan)) {
    const t = getT();
    if (plan.blocked) {
      new Notice(t.historyBlocked);
      return false;
    }
    if (!this._allowPlan(plan, sources)) return false;
    return this.exclusive(async () => {
      const ch = await this._runPlan(plan, sources, entry);
      if (!ch || (ch.journal && this.source.unloading)) return false;
      if (ch.failed) {
        const changes = await this.history._completedChanges(ch);
        if (!changes.length || await this._compensate(ch, changes, entry, sources)) await this._clearDrop(ch.journal);
        return false;
      }
      ch.links = await this.relinkMoves(ch, plan.links);
      const rec = await this.history.endChange(ch, entry);
      if (rec || !this.source.settings.history) await this._clearDrop(ch.journal);
      return !ch.failed && (this.source.settings.history ? Boolean(rec) : true);
    });
  }

  async _compensate(ch, changes, entry, sources) {
    const device = this.source.deviceId;
    const attempt = { v: HISTORY_VERSION, device, type: 'restore', changes, time: new Date().toISOString(), id: 'pending' };
    const inverse = planRevert([attempt], new Set([attempt.id]), this.history.currentState(), { device });
    if (!inverse.blocked && !inverse.refused?.length && !inverse.skipped.length) {
      const original = new Set([...sources.values()].map((s) => s.file));
      for (const f of ch.created ?? []) original.add(f);
      const pinned = this._planSources(inverse);
      if ([...pinned.values()].every((s) => original.has(s.file))) {
        const back = await this._runPlan(inverse, pinned);
        if (back && !back.failed && !back.kept?.length) {
          new Notice(translate('The change stopped and its completed steps were reversed. You can try again.'));
          return true;
        }
        if (back) {
          const reverted = await this.history._completedChanges(back);
          changes.push(...reverted, ...await this._followPartial(pinned, reverted));
        }
      }
    }
    const saved = await this.history.record({ ...entry, partial: true, changes });
    new Notice(translate('Only part of the change could be reversed. Check the history before trying again.'), 10e3);
    return saved || !this.source.settings.history;
  }

  async _followPartial(pinned, reverted) {
    const expected = new Map(reverted.filter((c) => c.kind === 'vault' || c.kind === 'device').map((c) => [c.kind, c.after]));
    if (!expected.size) return [];
    const moved = [];
    for (const [op, { file }] of pinned) {
      if (op.kind === 'path' && this.source.vaultItem(op.from) === file && !this.source.vaultItem(op.to)) {
        moved.push({ kind: 'path', from: op.to, to: op.from });
      }
    }
    if (!moved.length) return [];
    const ch = this.history.beginChange();
    const rules = this._followMoves(moved.reverse(), expected);
    this.source.saveRuleChanges(ch, { ...rules, allowMerge: false });
    return this.history._completedChanges(ch);
  }

  _planCurrent(plan, sources) {
    if (this.source.unloading) return false;
    const cur = this.history.currentState();
    const applied = [];
    const badOp = (plan.ops ?? []).some((op) => (checkOp(applied, op, (p) => this.source.kindAt(p)) ? true : (applied.push(op), false)));
    const stale = plan.changes?.some((i) => !sameValue(i.before, i.kind === 'vault' ? cur.vault : i.kind === 'device' ? cur.device : cur.property(i.path)));
    if (stale || badOp) {
      new Notice(getT().stalePlan);
      return false;
    }
    return this._allowPlan(plan, sources);
  }

  async _runPlan(plan, sources, entry = null) {
    const t = getT();
    await Promise.all([this.source.vaultWrite, ...this.source.writes.values()]);
    await this.source.loadVaultRules();
    if (!this._planCurrent(plan, sources)) return null;
    const ch = this.history.beginChange();
    if (entry && plan.ops?.length && !await this._beginJournal(ch, plan, entry, sources)) return null;
    const noteItems = [];
    const rules = { vault: false, device: false };
    for (const i of plan.changes) {
      if (i.kind === 'vault') {
        this.source.vaultText = i.after ?? '';
        rules.vault = true;
      } else if (i.kind === 'device') {
        this.source.settings.rules = cleanLines(i.after);
        rules.device = true;
      } else if (i.kind === 'property') {
        const f = this.source.vaultItem(i.path);
        if (f && isNote(f)) noteItems.push({ file: f, after: i.after, before: i.before });
      }
    }
    await this._commitMoves(ch, rules, noteItems, (i) => this.source.writeProperty(i.file, i.after, { change: ch, expected: i.before }), null, { allowMerge: false });
    if (ch.rules.length && (await Promise.all(ch.rules.map((r) => r.saved))).includes(false)) ch.failed = true;
    if (plan.ops?.length && !ch.failed) {
      const { kept, ok } = await this.applyOps(plan.ops, ch, { sources });
      if (this.source._followHidden(ch.paths)) await this.source.persistSettings();
      if (kept.length) new Notice(t.keptFolders(formatList(kept, 5)), 8e3);
      ch.kept = kept;
      if (!ok) ch.failed = true;
    }
    return ch;
  }
}

module.exports = { MoveEngine, ItemChanged, StalePreviewError, canRestore, isItem, requireChange };
