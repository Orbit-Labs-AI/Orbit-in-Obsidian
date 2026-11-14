'use strict';

let Notice, FileSystemAdapter, normalizePath;
try { ({ Notice, FileSystemAdapter, normalizePath } = require('obsidian')); } catch {}

const { getCapability } = require('../../../../orbit-core/runtime/capabilities');
const {
  AGENT,
  HUMAN,
  SECTIONS,
  KINDS,
  KIND_ICONS,
  ICONS,
  BIT,
  PATH_TIMEOUT,
  PENDING_TIMEOUT,
  YIELD_MS,
  VAULT_RULES_FILE,
  ADAPTER_METHODS,
} = require('./constants');
const { sanitizeSettings, cleanLines, sameLines } = require('./settings');
const { T } = require('./strings');
const {
  parentOf,
  isHiddenPath,
  parseRules,
  parseShowList,
  hiddenVisibility,
  linesForShow,
  revealHidden,
  ruleSection,
  ruleKind,
  linesForMove,
  vaultRulesForMove,
  kindRulesFor,
  renameInRules,
  renameInRuleText,
  splitText,
  joinText,
  ruleLinesOf,
  sourcedLines,
  hasConflict,
  withoutConflict,
  shareLines,
  isLiteralLineFor,
} = require('./rules');
const { inside, traceOps, invalidOp, errorInfo, planDrop, relinkMoved, localDate } = require('./paths');
const {
  isFileItem,
  isFolderItem,
  isRoot,
  isNote,
  kindOf,
  describe,
  propertyEntry,
  beforeSectionKeys,
  placeProperty,
  setKindTag,
} = require('./frontmatter');
const { renamedPath, namesPath, sameValue, compatibleProperty, formatList } = require('./history');

const MAX_WRITE_CONCURRENCY = 8;

function normPath(value) {
  if (typeof normalizePath === 'function') return normalizePath(value);
  return String(value).replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+|\/+$/g, '');
}

async function runLimited(tasks, limit = MAX_WRITE_CONCURRENCY) {
  if (!Array.isArray(tasks) || tasks.length === 0) return [];
  const cap = Math.max(1, Math.min(limit, tasks.length));
  const results = new Array(tasks.length);
  let cursor = 0;
  const worker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= tasks.length) return;
      const item = tasks[idx];
      results[idx] = typeof item === 'function' ? await item() : await item;
    }
  };
  await Promise.all(Array.from({ length: cap }, worker));
  return results;
}

const vaultOpsMethods = {
  propertyOrder() {
    try {
      const cap = getCapability(this.app, 'store')?.properties?.order;
      if (Array.isArray(cap) && cap.length) return cap;
      const legacy = this.recordService()?.properties?.order;
      return Array.isArray(legacy) && legacy.length ? legacy : null;
    } catch {
      return null;
    }
  },

  /* ----- Hidden files and folders ----- */

  installHidden() {
    const adapter = this.app.vault.adapter;
    this.showRules = parseShowList(this.settings.hidden);
    this.hiddenActive = true;
    this.hiddenSync = Promise.resolve();
    this.hiddenSupported = typeof FileSystemAdapter === 'function' && adapter instanceof FileSystemAdapter
      && ADAPTER_METHODS.every((name) => typeof adapter[name] === 'function')
      && typeof adapter.fsPromises?.readdir === 'function';
    if (!this.hiddenSupported) return;
    const plugin = this;
    const { wrapMethod } = require('./modals');
    this.register(wrapMethod(adapter, 'reconcileDeletion', (original) => {
      plugin.reconcileDeletion = original;
      return revealHidden(original, (path) => plugin.showsHidden(path));
    }));
  },

  showsHidden(path) {
    return this.hiddenActive !== false && this.hiddenVisibility(path).shown;
  },

  hiddenVisibility(path) {
    return hiddenVisibility(path, this.showRules ?? [], this.app.vault.configDir, this.settings.showHidden);
  },

  hiddenDefaultSection(path) {
    if (!this.settings.showHidden) return null;
    const name = String(path).split('/').pop();
    if (!name.startsWith('.') || isHiddenPath(parentOf(path))) return null;
    if (ruleSection(this.showRules ?? [], { path, name, folder: true }) === AGENT) return null;
    return this.settings.hiddenSection;
  },

  listedHidden(path) {
    if (!this.settings.showHidden) return null;
    const names = String(path).split('/');
    const first = names.findIndex((name) => name.startsWith('.'));
    if (first < 0) return null;
    const outer = names.slice(0, first + 1).join('/');
    return ruleSection(this.showRules ?? [], { path: outer, name: names[first], folder: true }) === AGENT ? outer : null;
  },

  syncHidden() {
    this.showRules = parseShowList(this.settings.hidden);
    this.classifier?.invalidate();
    if (!this.hiddenSupported) return this.hiddenSync;
    this.hiddenSync = this.hiddenSync
      .then(() => this.reconcileHidden())
      .catch((error) => console.error('Orbit Split View: could not update hidden folders', error));
    return this.hiddenSync;
  },

  async reconcileHidden() {
    if (this.hiddenActive === false) return;
    const { vault } = this.app;
    const adapter = vault.adapter;
    const stale = vault.getAllLoadedFiles()
      .filter((item) => isHiddenPath(item.path) && !this.showsHidden(item.path))
      .sort((a, b) => a.path.length - b.path.length);
    for (const item of stale) {
      if (vault.getAbstractFileByPath(item.path) !== item) continue;
      await adapter.queue(() => this.reconcileDeletion.call(adapter, adapter.getRealPath(item.path), item.path, true));
    }
    if (!this.settings.showHidden && this.showRules.length === 0) return;
    const deep = this.settings.showHidden
      || this.showRules.some((rule) => !rule.anchored || rule.text.replace(/^!?\s*\/*/, '').includes('/'));
    const folders = vault.getAllLoadedFiles()
      .filter((item) => isFolderItem(item) && (deep || isRoot(item) || isHiddenPath(item.path)));
    for (const folder of folders) {
      const insideHidden = !isRoot(folder) && isHiddenPath(folder.path);
      let names;
      try {
        names = await adapter.fsPromises.readdir(adapter.getFullPath(folder.path));
      } catch {
        continue;
      }
      for (const name of names) {
        if (!insideHidden && !name.startsWith('.')) continue;
        const path = normPath(isRoot(folder) ? name : `${folder.path}/${name}`);
        if (!this.showsHidden(path) || this.vaultItem(path)) continue;
        await adapter.queue(() => adapter.reconcileInternalFile(path));
      }
    }
  },

  forgetHidden() {
    this.hiddenActive = false;
    if (!this.hiddenSupported || !this.reconcileDeletion) return;
    const adapter = this.app.vault.adapter;
    const original = this.reconcileDeletion;
    const hidden = this.app.vault.getAllLoadedFiles()
      .filter((item) => isHiddenPath(item.path) && !isHiddenPath(parentOf(item.path)));
    for (const item of hidden) {
      adapter.queue(() => original.call(adapter, adapter.getRealPath(item.path), item.path, true))
        .catch((error) => console.error('Orbit Split View: could not hide', item.path, error));
    }
  },

  async hiddenRootFolders() {
    try {
      const { folders } = await this.app.vault.adapter.list('/');
      return folders.map((path) => path.split('/').pop()).filter((name) => name.startsWith('.')).sort((a, b) => a.localeCompare(b));
    } catch {
      return [];
    }
  },

  async setHiddenFolder(path, choice) {
    const show = choice === 'default' ? null : choice !== 'hidden';
    const saved = await this.updateSettings({ hidden: linesForShow(this.settings.hidden, path, show) });
    if (!saved || choice === 'hidden') return;
    await this.hiddenSync;
    const folder = this.vaultItem(path);
    if (!folder) return;
    if (choice !== 'default') {
      if (this.classifier.sectionOf(folder) !== choice) await this.moveItems([folder], choice);
      return;
    }
    const named = (line) => isLiteralLineFor(line, path);
    if (!splitText(this.vaultText).some(named) && !this.settings.rules.some(named)) return;
    const others = sourcedLines(this.vaultText, this.settings.rules).filter((line) => !named(line.text));
    await this.moveItems([folder], ruleSection(parseRules(others), describe(folder)) ?? this.classifier.fallbackSection(folder));
  },

  hiddenChoice(path) {
    const line = ruleSection(this.showRules ?? [], { path, name: path.split('/').pop(), folder: true });
    if (!this.showsHidden(path)) return line === HUMAN || this.settings.showHidden ? 'hidden' : 'default';
    const section = this.sectionOfPath(path);
    return line !== AGENT && section === this.hiddenDefaultSection(path) ? 'default' : section;
  },

  sectionCounts() {
    const counts = { [AGENT]: 0, [HUMAN]: 0, hidden: 0 };
    for (const item of this.app.vault.getAllLoadedFiles()) {
      if (isRoot(item)) continue;
      const listed = isFolderItem(item) || this.classifier.isDisplayable(item);
      if (listed && isHiddenPath(item.path)) counts.hidden += 1;
      if (listed && isFileItem(item)) counts[this.classifier.sectionOf(item)] += 1;
    }
    return counts;
  },

  vaultItem(path) {
    const item = this.app.vault.getAbstractFileByPath(path);
    return isFileItem(item) || isFolderItem(item) ? item : null;
  },

  sectionOfPath(path) {
    const item = this.vaultItem(path);
    if (item) return this.classifier.sectionOf(item);
    return ruleSection(this.classifier.rules, { path, name: path.split('/').pop(), folder: true })
      ?? this.hiddenDefaultSection(path) ?? HUMAN;
  },

  /* ----- Moving between sections ----- */

  addMenuItems(menu, files, source = null) {
    const items = files.filter((item) => (isFileItem(item) || isFolderItem(item)) && !isRoot(item));
    const view = source === 'file-explorer-context-menu' ? this.app.workspace.activeLeaf?.view : null;
    if (items.length === 1 && isFileItem(items[0]) && items[0].parent && view && this.explorerViews().includes(view)) {
      const parent = items[0].parent;
      menu.addItem((menuItem) => menuItem.setSection('action-primary').setTitle(T.newNoteHere).setIcon('square-pen')
        .onClick(() => view.createAbstractFile?.('file', parent, false)));
      menu.addItem((menuItem) => menuItem.setSection('action-primary').setTitle(T.newFolderHere).setIcon('folder-plus')
        .onClick(() => view.createAbstractFile?.('folder', parent, false)));
    }
    if (items.length) {
      menu.addItem((menuItem) => menuItem
        .setSection('action')
        .setTitle(items.length === 1 ? T.moveToMenu : T.moveManyToMenu(items.length))
        .setIcon('folder-input')
        .onClick(() => this.pickFolder(items)));
    }
    const archive = this.archivePath();
    const archivable = archive ? items.filter((item) => !inside(item.path, archive) && !inside(archive, item.path)) : [];
    if (archivable.length) {
      menu.addItem((menuItem) => menuItem
        .setSection('action')
        .setTitle(T.archiveMenu)
        .setIcon('archive')
        .onClick(() => this.archiveItems(archivable)));
    }
    if (!this.splitActive) return;
    for (const section of SECTIONS) {
      const movable = items.filter((item) => this.classifier.sectionOf(item) !== section);
      if (movable.length === 0) continue;
      menu.addItem((menuItem) => menuItem
        .setSection('action')
        .setTitle(items.length === 1 ? T.moveTo[section] : T.moveManyTo[section](movable.length))
        .setIcon(ICONS[section])
        .onClick(() => this.moveItems(movable, section)));
    }
    const folder = items.length === 1 && isFolderItem(items[0]) ? items[0] : null;
    const section = folder ? this.classifier.revealSection(folder) : null;
    if (folder && this.classifier.visible(folder, section)) {
      for (const kind of KINDS) {
        if (!(this.classifier.masksOf(folder)[kind] & BIT[section])) continue;
        const on = this.reveals.has(`${kind}:${folder.path}`);
        menu.addItem((menuItem) => menuItem
          .setSection('action')
          .setTitle(on ? T.hideHere[kind] : T.showHere[kind])
          .setIcon(KIND_ICONS[kind])
          .onClick(() => this.revealIn(folder, kind, !on)));
      }
    }
    const { classifier } = this;
    const untagged = (item) => {
      const line = ruleKind(classifier.kinds, describe(item));
      return line === undefined ? classifier.kindOf(item.parent) : line;
    };
    for (const kind of KINDS) {
      const settable = items.filter((item) => classifier.kindOf(item) !== kind);
      if (settable.length) {
        menu.addItem((menuItem) => menuItem
          .setSection('action')
          .setTitle(items.length === 1 ? T.markMenu[kind] : T.markManyMenu[kind](settable.length))
          .setIcon(KIND_ICONS[kind])
          .onClick(() => this.markItems(settable, kind, true)));
      }
      const clearable = items.filter((item) => classifier.kindOf(item) === kind
        && (!isNote(item) || (classifier.tagKinds.get(item) === kind && untagged(item) !== kind)));
      if (clearable.length) {
        menu.addItem((menuItem) => menuItem
          .setSection('action')
          .setTitle(items.length === 1 ? T.unmarkMenu[kind] : T.unmarkManyMenu[kind](clearable.length))
          .setIcon('list-restart')
          .onClick(() => this.markItems(clearable, kind, false)));
      }
    }
  },

  async markItems(items, kind, set) {
    const notes = items.filter(isNote);
    const others = items.filter((item) => !isNote(item));
    await runLimited(notes.map((note) => () => this.writeKindTag(note, kind, set)));
    if (others.length === 0) return null;
    const change = this.beginChange();
    const rules = { vault: false, device: false };
    const target = this.settings.moves === 'device' ? 'device' : 'vault';
    for (const item of others) {
      const next = kindRulesFor(this.vaultText, this.settings.rules, describe(item), kind, set,
        this.classifier.kindOf(item.parent), target);
      if (next.text !== this.vaultText) {
        this.vaultText = next.text;
        rules.vault = true;
      }
      if (!sameLines(next.device, this.settings.rules)) {
        this.settings.rules = next.device;
        rules.device = true;
      }
      this.classifier.setRules(this.allRules());
    }
    this.saveRuleChanges(change, rules, others);
    return this.endChange(change, {
      type: 'fold', record: set, ...(kind === 'audit' ? { as: 'audit' } : {}),
      items: others.map((item) => ({ path: item.path, kind: kindOf(item) })),
    });
  },

  async writeKindTag(file, kind, set) {
    try {
      const order = this.propertyOrder();
      await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
        setKindTag(frontmatter, kind, set, this.settings.property, order);
      });
    } catch (error) {
      console.error('Orbit Split View: could not update the tags of', file.path, error);
      this.report('error', 'tag.write', undefined, { path: file.path, error: errorInfo(error) });
      if (typeof Notice === 'function') new Notice(T.writeFailed(file.path));
    }
  },

  async moveItems(items, section, type = 'move') {
    const change = this.beginChange();
    const moved = items.map((item) => ({ path: item.path, kind: kindOf(item), from: this.classifier.sectionOf(item) }));
    const writes = [];
    const rules = { vault: false, device: false };
    for (const item of items) {
      if (isNote(item)) writes.push(() => this.moveNote(item, section, change));
      else this.moveByRule(item, section, rules);
    }
    this.saveRuleChanges(change, rules, items);
    await runLimited(writes);
    return this.endChange(change, { type, section, items: moved });
  },

  exclusive(task) {
    const run = (this.moveQueue ?? Promise.resolve()).then(async () => {
      this.dropping = true;
      try {
        return await task();
      } finally {
        this.dropping = false;
      }
    });
    this.moveQueue = run.catch(() => {});
    return run;
  },

  moveByRule(item, section, rules = { vault: false, device: false }) {
    const parent = this.classifier.fallbackSection(item);
    let device;
    if (this.settings.moves === 'vault') {
      const next = vaultRulesForMove(this.vaultText, this.settings.rules, describe(item), section, parent);
      if (next.text !== this.vaultText) {
        this.vaultText = next.text;
        rules.vault = true;
      }
      device = next.device;
    } else {
      device = linesForMove(this.settings.rules, describe(item), section, parent, ruleLinesOf(this.vaultText));
    }
    if (!sameLines(device, this.settings.rules)) {
      this.settings.rules = device;
      rules.device = true;
    }
    return rules;
  },

  moveNote(file, section, change = null) {
    const expect = this.classifier.inheritedSection(file) === section ? null : section;
    if (!this.classifier.pending.has(file) && this.classifier.propertySection(file) === expect) return Promise.resolve();
    const before = this.currentProperty(file);
    const value = expect ? { key: before?.key ?? this.settings.property, value: expect } : null;
    return this.writeProperty(file, value, { section, change });
  },

  writeProperty(file, value, { section = null, change = null, expected } = {}) {
    const expect = value ? String(value.value).trim().toLowerCase() : null;
    const shown = section ?? expect ?? this.classifier.inheritedSection(file);
    const property = this.settings.property;
    const beforeKeys = beforeSectionKeys(this.propertyOrder(), property);
    this.setPending(file, shown, expect, value);
    const pending = this.classifier.pending.get(file);
    let before;
    const write = (this.writes.get(file) ?? Promise.resolve())
      .then(() => this.app.fileManager.processFrontMatter(file, (frontmatter) => {
        before = propertyEntry(frontmatter, property);
        if (expected !== undefined && !sameValue(before, expected)) throw new Error('The section property changed after the preview.');
        if (value && !compatibleProperty({ before: null, after: value }, property)) throw new Error('The section property name differs.');
        if (before && (!value || before.key !== value.key)) delete frontmatter[before.key];
        if (value) placeProperty(frontmatter, value.key, value.value, beforeKeys);
      }))
      .then(() => {
        if (!sameValue(before, value)) change?.properties.push({ kind: 'property', path: file.path, before, after: value });
        return true;
      })
      .catch((error) => {
        console.error('Orbit Split View: could not update properties', error);
        if (typeof Notice === 'function') new Notice(T.writeFailed(file.path));
        if (this.classifier.pending.get(file) === pending) this.clearPending(file);
        if (change) change.failed = true;
        this.refresh();
        return false;
      })
      .finally(() => {
        if (this.writes.get(file) === write) this.writes.delete(file);
      });
    this.writes.set(file, write);
    return write;
  },

  currentProperty(file) {
    const pending = this.classifier.pending.get(file);
    if (pending && 'value' in pending) return pending.value;
    const cache = this.app.metadataCache.getFileCache(file);
    return cache ? propertyEntry(cache.frontmatter, this.settings.property) : undefined;
  },

  // PERF-09: invalidate only this note and its ancestor folders' masks, never wiping the whole vault cache.
  setPending(file, section, expect, value) {
    this.clearPending(file);
    const timer = typeof window !== 'undefined' && typeof window.setTimeout === 'function'
      ? window.setTimeout(() => {
          if (this.classifier.pending.get(file)?.timer !== timer) return;
          this.classifier.pending.delete(file);
          this.classifier.forget(file, [file?.parent]);
          this.relist?.([file]);
        }, PENDING_TIMEOUT)
      : null;
    this.classifier.pending.set(file, { section, expect, value, timer });
    this.classifier.forget(file, [file?.parent]);
  },

  clearPending(file) {
    const pending = this.classifier.pending.get(file);
    if (!pending) return;
    if (pending.timer != null && typeof window !== 'undefined') window.clearTimeout?.(pending.timer);
    this.classifier.pending.delete(file);
  },

  assignCreated(file, section) {
    this.classifier.forget(file, [file.parent]);
    if (this.classifier.sectionOf(file) === section) return;
    const change = this.beginChange();
    const moved = [{ path: file.path, kind: kindOf(file), from: this.classifier.sectionOf(file) }];
    let write = Promise.resolve();
    if (isNote(file)) write = this.moveNote(file, section, change);
    else {
      const rules = this.moveByRule(file, section);
      this.saveRuleChanges(change, rules, [file]);
    }
    write.then(() => this.endChange(change, { type: 'create', section, items: moved }));
  },

  onVaultChange(file, name) {
    if (name === 'delete') {
      this.forgetReview(file);
      for (const pane of Object.keys(this.targets ?? {})) if (inside(this.targets[pane], file.path)) delete this.targets[pane];
    }
    if (this.unseen(file, name)) return;
    this.classifier.forget(file, [this.parentFolder(file.path)]);
  },

  unseen(file, name, oldPath = null) {
    if (!isFileItem(file) || this.classifier.isDisplayable(file)) return false;
    const count = (path) => this.parentFolder(path)?.children?.length ?? 0;
    if (name === 'create') return count(file.path) > 1;
    if (name === 'delete') return count(file.path) > 0;
    if (name === 'rename') return count(file.path) > 1 && (typeof oldPath !== 'string' || count(oldPath) > 0);
    return true;
  },

  parentFolder(path) {
    const parent = parentOf(path);
    const folder = parent ? this.vaultItem(parent) : this.app.vault.getRoot?.();
    return isFolderItem(folder) ? folder : null;
  },

  // PERF-09: invalidate only this file and its ancestor folders on frontmatter/tag changes.
  onMetadataChanged(file) {
    if (!isNote(file)) return;
    this.noteReview(file);
    const { classifier } = this;
    const known = classifier.properties.has(file);
    const before = classifier.properties.get(file);
    const after = classifier.propertySection(file);
    const pending = classifier.pending.get(file);
    if (pending && pending.expect === after) this.clearPending(file);
    const tagKnown = classifier.tagKinds.has(file);
    const tagBefore = classifier.tagKinds.get(file);
    const tagAfter = classifier.tagKindOf(file);
    const section = known ? before !== after : after !== null;
    const kind = tagKnown ? tagBefore !== tagAfter : tagAfter !== null;
    if (!section && !kind) return;
    classifier.forget(file, [file?.parent]);
    this.relistSoon?.([file]);
  },

  onRename(file, oldPath) {
    if (typeof oldPath !== 'string') return;
    const carried = this.carriedRename(file, oldPath);
    if (isFolderItem(file)) this.noteCarry(oldPath, file.path);
    this.moveReview(file);
    for (const pane of Object.keys(this.targets ?? {})) {
      const path = this.targets[pane];
      if (path && inside(path, oldPath)) this.targets[pane] = file.path + path.slice(oldPath.length);
    }
    const forget = () => {
      if (!this.unseen(file, 'rename', oldPath)) this.classifier.forget(file, [file.parent, this.parentFolder(oldPath)]);
    };
    if (carried) {
      forget();
      return;
    }
    if (oldPath.toLowerCase() === file.path.toLowerCase()) {
      if (isFolderItem(file) && this.scopes && !oldPath.includes('/')) {
        let changed = false;
        for (const pane of Object.keys(this.scopes)) if (this.scopes[pane] === oldPath) { this.scopes[pane] = file.path; changed = true; }
        if (changed) this.saveScopes();
      }
      if (isFolderItem(file) && this.reveals) this.renameReveals(oldPath, file.path);
      forget();
      return;
    }
    if (isFolderItem(file) && this.reveals) this.renameReveals(oldPath, file.path);
    if (isFolderItem(file) && this.scopes && oldPath && !oldPath.includes('/')) {
      let changed = false;
      for (const pane of Object.keys(this.scopes)) {
        if (this.scopes[pane] !== oldPath) continue;
        this.scopes[pane] = file.path.includes('/') ? '' : file.path;
        changed = true;
      }
      if (changed) this.saveScopes();
    }
    const own = [...(this.ownMoves ?? [])].some(({ from, to }) => inside(oldPath, from) && renamedPath(oldPath, from, to) === file.path);
    const next = own ? null : renameInRules(this.settings.rules, oldPath, file.path);
    const hidden = renameInRules(this.settings.hidden, oldPath, file.path);
    if (next) this.settings.rules = next;
    if (hidden) {
      this.settings.hidden = hidden;
      this.syncHidden();
    }
    if (own) {
      if (hidden) this.persistSettings();
      forget();
      return;
    }
    if (next || hidden) this.persistSettings();
    const text = this.vaultText === null ? null : renameInRuleText(this.vaultText, oldPath, file.path);
    if (text !== null) this.writeVaultRules(text, this.vaultText);
    if (next) this.classifier.setRules(this.allRules());
    forget();
    if (!this.historyExists) return;
    const named = this.historyNames ? namesPath(this.historyNames, oldPath) : isFolderItem(file) || isNote(file);
    if (next || text !== null || named) this.record({ type: 'rename', from: oldPath, to: file.path });
  },

  // SLICE7-05: macrotask cleanup so async child rename events after a folder rename are still matched.
  noteCarry(from, to) {
    this.carried = this.carried ?? [];
    this.carried.push({ from, to });
    if (this.carryTimer != null) return;
    const schedule = typeof window !== 'undefined' && typeof window.setTimeout === 'function' ? window.setTimeout.bind(window) : setTimeout;
    this.carryTimer = schedule(() => {
      this.carried = [];
      this.carryTimer = null;
    }, 0);
  },

  carriedRename(file, oldPath) {
    const lower = oldPath.toLowerCase();
    return (this.carried ?? []).some(({ from, to }) => lower.startsWith(`${from.toLowerCase()}/`)
      && `${to}${oldPath.slice(from.length)}` === file.path);
  },

  /* ----- Vault rules & settings ----- */

  allRules() {
    return sourcedLines(this.vaultText, this.settings.rules);
  },

  async readVaultRules(strict = false) {
    const { adapter } = this.app.vault;
    try {
      if (!(await adapter.exists(VAULT_RULES_FILE))) return null;
      if ((await adapter.stat(VAULT_RULES_FILE))?.type !== 'file') return null;
      return await adapter.read(VAULT_RULES_FILE);
    } catch (error) {
      if (strict) throw error;
      console.error('Orbit Split View: could not read .split-explorer', error);
      return this.persistedVaultText ?? null;
    }
  },

  async loadVaultRules() {
    await this.vaultWrite;
    const text = await this.readVaultRules();
    if (text === this.vaultText) return;
    this.vaultText = text;
    this.persistedVaultText = text;
    this.noticeConflict();
    this.classifier.setRules(this.allRules());
    this.refresh();
    this.redrawSettings();
  },

  noticeConflict() {
    const conflicted = hasConflict(this.vaultText);
    if (conflicted && !this.vaultConflict && typeof Notice === 'function') new Notice(T.conflictNotice, 10e3);
    this.vaultConflict = conflicted;
  },

  writeVaultRules(text, expected) {
    this.vaultText = text;
    this.noticeConflict();
    this.classifier.setRules(this.allRules());
    this.vaultWrite = this.vaultWrite.then(async () => {
      try {
        const disk = await this.readVaultRules(true);
        if (expected !== undefined && (disk ?? '') !== (expected ?? '')) {
          throw new Error('The vault rules changed on disk. Reload before saving.');
        }
        await this.app.vault.adapter.write(VAULT_RULES_FILE, text);
        this.persistedVaultText = text;
        return true;
      } catch (error) {
        console.error('Orbit Split View: could not write .split-explorer', error);
        if (typeof Notice === 'function') new Notice(T.vaultWriteFailed);
        if (this.vaultText === text) {
          this.vaultText = await this.readVaultRules();
          this.noticeConflict();
          this.classifier.setRules(this.allRules());
          this.refresh();
        }
        return false;
      }
    });
    return this.vaultWrite;
  },

  async updateVaultRules(value) {
    if (this.vaultText === null && !value.trim()) return;
    const text = value.trim() ? `${value.replace(/\s+$/, '')}\n` : '';
    if (text === this.vaultText) return;
    const saved = await this.writeVaultRules(text, this.vaultText);
    this.refresh();
    return saved;
  },

  async resolveConflict() {
    const change = this.beginChange();
    this.vaultText = withoutConflict(this.vaultText);
    this.saveRuleChanges(change, { vault: true });
    await this.endChange(change, { type: 'resolve' });
  },

  async shareDeviceRules() {
    if (this.settings.rules.length === 0) return;
    const change = this.beginChange();
    const items = this.app.vault.getAllLoadedFiles().filter((item) => !isRoot(item)).map(describe);
    const text = shareLines(this.vaultText, this.settings.rules, items);
    const saved = await this.writeVaultRules(text, change.vault);
    if (!saved) return false;
    change.rules.push({ change: { kind: 'vault', before: change.vault, after: text }, saved: Promise.resolve(true) });
    if (sameLines(this.settings.rules, change.device)) {
      this.settings.rules = [];
      change.rules.push({ change: { kind: 'device', before: change.device, after: [] }, saved: this.persistSettings() });
    }
    this.classifier.setRules(this.allRules());
    this.refresh();
    await this.endChange(change, { type: 'share' });
    return true;
  },

  saveRuleChanges(change, { vault = false, device = false } = {}, items = null) {
    let destination = Promise.resolve(true);
    if (vault && (change.vault ?? '') !== (this.vaultText ?? '')) {
      const after = this.vaultText;
      destination = this.writeVaultRules(after, change.vault);
      change.rules.push({ change: { kind: 'vault', before: change.vault, after }, saved: destination });
    }
    if (device && !sameLines(change.device, this.settings.rules)) {
      const after = [...this.settings.rules];
      change.rules.push({ change: { kind: 'device', before: change.device, after }, saved: this.persistSettings(destination) });
    }
    this.classifier.setRules(this.allRules());
    if (items) this.relist(items, { subtree: true });
    else this.refresh();
  },

  persistSettings(prerequisite = Promise.resolve(true)) {
    const saved = sanitizeSettings(this.settings);
    const dependent = this.settingsPending === true;
    this.settingsPending = true;
    const write = (this.settingsWrite ?? Promise.resolve(true)).then(async (previousSaved) => {
      try {
        if (dependent && !previousSaved) throw new Error('An earlier settings save failed. Retry the change.');
        if (!await prerequisite) throw new Error('The destination rules were not saved.');
        await this.saveData(saved);
        this.savedSettings = saved;
        return true;
      } catch (error) {
        console.error('Orbit Split View: could not save settings', error);
        if (typeof Notice === 'function') new Notice(T.settingsWriteFailed);
        if (sameValue(this.settings, saved)) {
          this.settings = sanitizeSettings(this.savedSettings);
          this.classifier.properties = new WeakMap();
          this.classifier.setRules(this.allRules());
          this.syncHidden();
          this.refresh();
        }
        return false;
      }
    }).finally(() => {
      if (this.settingsWrite === write) this.settingsPending = false;
    });
    this.settingsWrite = write;
    return write;
  },

  async updateSettings(change) {
    const { hidden, showHidden, layout, switcher } = this.settings;
    Object.assign(this.settings, change);
    this.settings = sanitizeSettings(this.settings);
    this.showRules = parseShowList(this.settings.hidden);
    this.classifier.properties = new WeakMap();
    this.classifier.setRules(this.allRules());
    const saved = await this.persistSettings();
    this.applyLanguage();
    this.refresh();
    if (!sameLines(hidden, this.settings.hidden) || showHidden !== this.settings.showHidden) await this.syncHidden();
    if (layout !== this.settings.layout) await this.applyLayout();
    else if (switcher !== this.settings.switcher && this.isPanes() && !this.splitOff) await this.ensurePanes();
    this.app.workspace?.trigger?.('orbit-split-view:changed');
    return saved;
  },

  async saveSwitcherEdit(value, expected) {
    if (this.settings.switcher !== expected) {
      if (typeof Notice === 'function') new Notice(T.staleDraft);
      return false;
    }
    return this.updateSettings({ switcher: value });
  },

  async saveHiddenEdit(value, expected) {
    if (!sameLines(this.settings.hidden, expected)) {
      if (typeof Notice === 'function') new Notice(T.staleDraft);
      return false;
    }
    return this.updateSettings({ hidden: cleanLines(value.split('\n')) });
  },

  rulesOf(scope) {
    return scope === 'vault' ? this.vaultText : [...this.settings.rules];
  },

  async saveRulesEdit(scope, value, expected) {
    if (!sameValue(this.rulesOf(scope), expected)) {
      if (typeof Notice === 'function') new Notice(T.staleDraft);
      return false;
    }
    const change = this.beginChange();
    if (scope === 'vault') {
      const text = value.trim() ? `${value.replace(/\s+$/, '')}\n` : '';
      if ((this.vaultText ?? '') === text) return true;
      this.vaultText = text;
    } else this.settings.rules = cleanLines(value.split('\n'));
    this.saveRuleChanges(change, { [scope]: true });
    await this.endChange(change, { type: 'rules' });
    return !change.failed;
  },

  redrawSettings() {
    if (this.settingTab?.containerEl?.isShown?.()) this.settingTab.display();
  },

  async onExternalSettingsChange() {
    await this.settingsWrite;
    let data;
    try {
      data = await this.loadData();
    } catch (error) {
      console.error('Orbit Split View: could not read the settings', error);
      return;
    }
    const next = sanitizeSettings(data);
    if (sameValue(next, this.settings) && sameValue(next, this.savedSettings)) return;
    const before = this.settings;
    this.settings = next;
    this.savedSettings = sanitizeSettings(next);
    this.showRules = parseShowList(next.hidden);
    this.classifier.properties = new WeakMap();
    this.classifier.setRules(this.allRules());
    this.applyLanguage();
    this.refresh();
    if (!sameLines(before.hidden, next.hidden) || before.showHidden !== next.showHidden) this.syncHidden();
    if (before.layout !== next.layout) await this.applyLayout();
    else if (before.position !== next.position) await this.placeAgentSection();
    else if (before.switcher !== next.switcher && this.isPanes() && !this.splitOff) await this.ensurePanes();
    this.app.workspace?.trigger?.('orbit-split-view:changed');
    this.redrawSettings();
  },

  /* ----- Applying plans and moving on disk ----- */

  async applyPlan(plan, entry) {
    if (plan.blocked) {
      if (typeof Notice === 'function') new Notice(T.historyBlocked);
      return false;
    }
    return this.exclusive(async () => {
      await this.vaultWrite;
      await this.loadVaultRules();
      const current = this.currentState();
      if (plan.changes.some((item) => !sameValue(item.before, item.kind === 'vault' ? current.vault
        : item.kind === 'device' ? current.device : current.property(item.path)))
        || (plan.ops?.length && invalidOp(plan.ops, (path) => this.kindAt(path)))) {
        if (typeof Notice === 'function') new Notice(T.stalePlan);
        return false;
      }
      const change = this.beginChange();
      const writes = [];
      const rules = { vault: false, device: false };
      for (const item of plan.changes) {
        if (item.kind === 'vault') {
          this.vaultText = item.after ?? '';
          rules.vault = true;
        } else if (item.kind === 'device') {
          this.settings.rules = cleanLines(item.after);
          rules.device = true;
        } else if (item.kind === 'property') {
          const file = this.vaultItem(item.path);
          if (file && isNote(file)) writes.push(() => this.writeProperty(file, item.after, { change, expected: item.before }));
        }
      }
      this.saveRuleChanges(change, rules);
      await runLimited(writes);
      if (plan.ops?.length) {
        const { kept } = await this.applyOps(plan.ops, change);
        if (kept.length && typeof Notice === 'function') new Notice(T.keptFolders(formatList(kept, 5)), 8e3);
        await this.relinkMoves(change.paths);
      }
      const recorded = await this.endChange(change, entry);
      return !change.failed && (this.settings.history ? Boolean(recorded) : true);
    });
  },

  archivePath() {
    return this.settings.archive || null;
  },

  kindAt(path) {
    if (path === '') return 'folder';
    const { vault } = this.app;
    const item = typeof vault.getAbstractFileByPathInsensitive === 'function'
      ? vault.getAbstractFileByPathInsensitive(path) : vault.getAbstractFileByPath(path);
    if (isFolderItem(item)) return 'folder';
    return isFileItem(item) ? 'file' : null;
  },

  archiveItems(items) {
    const archive = this.archivePath();
    if (!archive) return null;
    return this.dropItems(items, archive, { section: this.splitActive ? this.sectionOfPath(archive) : null, archive: true, notify: true });
  },

  dropItems(items, target, { section = null, archive = false, notify = false } = {}) {
    return this.exclusive(() => this.timed('drop', () => this.runDrop(items, target, { section, archive, notify }),
      () => ({ items: items.length, target, archive })));
  },

  async runDrop(items, target, { section, archive, notify }) {
    const files = items.filter((item) => (isFileItem(item) || isFolderItem(item)) && !isRoot(item));
    if (files.length === 0) return null;
    await Promise.all([...this.writes.values()]);
    const plan = planDrop(files.map(describe), target, {
      archive: archive ? this.archivePath() : null,
      kind: (path) => this.kindAt(path),
      realPath: (path) => this.app.vault.getAbstractFileByPathInsensitive?.(path)?.path ?? null,
      children: (path) => {
        const folder = this.vaultItem(path);
        return isFolderItem(folder) ? folder.children.filter((child) => isFileItem(child) || isFolderItem(child)).map(describe) : [];
      },
      date: localDate(),
      label: T.archiveSuffix,
    });
    const change = this.beginChange();
    change.pathsFirst = true;
    const { kept } = await this.applyOps(plan.ops, change, { archive });
    await this.relinkMoves(change.paths);
    const rules = this.followMoves(change.paths);
    for (const op of change.paths) {
      if (op.kind !== 'path') continue;
      const movedItem = this.vaultItem(op.to);
      this.classifier.forget(movedItem, [movedItem?.parent, this.parentFolder(op.from)]);
    }
    this.pruneLines(change.paths, rules);
    for (const op of change.paths) {
      if (op.kind !== 'path') continue;
      const movedItem = this.vaultItem(op.to);
      this.classifier.forget(movedItem, [movedItem?.parent, this.parentFolder(op.from)]);
    }
    const writes = [];
    const placed = plan.placed.map((item) => ({ ...item, file: this.vaultItem(item.to) }))
      .filter((item) => item.file && (item.to === item.path || change.paths.some((op) => op.kind === 'path' && op.to === item.to)));
    if (section) {
      for (const { file } of placed) {
        if (this.classifier.sectionOf(file) === section) continue;
        if (isNote(file)) writes.push(() => this.moveNote(file, section, change));
        else this.moveByRule(file, section, rules);
      }
    }
    const notes = new Set();
    for (const { file } of placed) {
      if (isNote(file)) notes.add(file);
      else if (isFolderItem(file) && change.paths.some((op) => op.kind === 'path' && op.to === file.path)) {
        const walk = (folder) => folder.children.forEach((child) => (isFolderItem(child) ? walk(child) : isNote(child) && notes.add(child)));
        walk(file);
      }
    }
    for (const file of notes) {
      if (this.writes.has(file) || this.classifier.pending.has(file)) continue;
      const own = this.classifier.propertySection(file);
      if (own && this.classifier.inheritedSection(file) === own) writes.push(() => this.moveNote(file, own, change));
    }
    this.saveRuleChanges(change, rules, placed.map(({ file }) => file));
    await runLimited(writes);
    const recorded = await this.endChange(change, {
      type: 'drop', target, ...(archive ? { archive: true } : {}), ...(section ? { section } : {}),
      items: placed.map(({ path, to, file }) => ({ path, to, kind: kindOf(file) })),
    });
    if (plan.skipped.length && typeof Notice === 'function') new Notice(T.notMoved(formatList(plan.skipped.map((item) => item.path), 5)), 8e3);
    if (kept.length && typeof Notice === 'function') new Notice(T.keptFolders(formatList(kept, 5)), 8e3);
    const moved = change.paths.filter((op) => op.kind === 'path').length;
    if (notify && moved) this.noticeUndo(archive ? T.archivedDone(moved) : T.dropped(moved, target || T.vaultRoot), recorded);
    return recorded;
  },

  async applyOps(ops, change, { archive = false } = {}) {
    change.paths = change.paths ?? [];
    const kept = [];
    for (const op of ops) {
      try {
        if (op.kind === 'mkdir') {
          const there = this.kindAt(op.path);
          if (there === 'folder') continue;
          if (there || await this.app.vault.adapter.exists(op.path)) throw new Error(`${op.path} is taken.`);
          await this.app.vault.createFolder(op.path);
          change.paths.push({ kind: 'mkdir', path: op.path });
        } else if (op.kind === 'rmdir') {
          if (await this.removeEmptyFolder(op.path)) change.paths.push({ kind: 'rmdir', path: op.path, ...(op.into ? { into: op.into } : {}) });
          else if (this.kindAt(op.path) === 'folder') kept.push(op.path);
        } else if (op.kind === 'path') {
          await this.moveOnDisk(op, { archive });
          change.paths.push({ kind: 'path', from: op.from, to: op.to, folder: op.folder });
        }
      } catch (error) {
        console.error('Orbit Split View: could not move', op, error);
        this.report('error', 'move.failed', undefined, { op: op.kind, path: op.from ?? op.path, to: op.to, error: errorInfo(error) });
        if (typeof Notice === 'function') new Notice(T.moveFailed(op.from ?? op.path), 10e3);
        change.failed = true;
        return { kept, ok: false };
      }
    }
    return { kept, ok: true };
  },

  // SLICE7-04: archive moves use vault.rename (without rewriting inbound links from active notes into Archive/).
  async moveOnDisk({ from, to, folder }, { archive = false } = {}) {
    const item = this.vaultItem(from);
    if (!item || isFolderItem(item) !== folder) throw new Error(`${from} is no longer there.`);
    if (this.kindAt(to) || await this.app.vault.adapter.exists(to)) throw new Error(`${to} is taken.`);
    if (this.kindAt(parentOf(to)) !== 'folder') throw new Error(`${parentOf(to)} is missing.`);
    const own = { from, to };
    this.ownMoves = this.ownMoves ?? new Set();
    this.ownMoves.add(own);
    const archiveRoot = this.archivePath();
    const archiving = Boolean(archiveRoot) && (archive || (inside(to, archiveRoot) && !inside(from, archiveRoot)));
    try {
      if (archiving && typeof this.app.vault?.rename === 'function') {
        await this.app.vault.rename(item, to);
      } else {
        await this.app.fileManager.renameFile(item, to);
      }
      const until = Date.now() + PATH_TIMEOUT;
      while (item.path !== to) {
        if (Date.now() > until) throw new Error(`${to} did not appear.`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    } finally {
      this.ownMoves.delete(own);
    }
  },

  async removeEmptyFolder(path) {
    const folder = this.vaultItem(path);
    if (!isFolderItem(folder) || folder.children.length) return false;
    const { adapter } = this.app.vault;
    try {
      const listed = await adapter.list(path);
      if (listed.files.length || listed.folders.length) return false;
      if (typeof adapter.fsPromises?.rmdir === 'function' && typeof adapter.getFullPath === 'function'
        && typeof adapter.queue === 'function' && typeof adapter.reconcileInternalFile === 'function') {
        await adapter.queue(async () => {
          await adapter.fsPromises.rmdir(adapter.getFullPath(path));
          await adapter.reconcileInternalFile(path);
        });
      } else await this.app.vault.delete(folder, true);
      return true;
    } catch (error) {
      if (error?.code !== 'ENOTEMPTY' && error?.code !== 'EEXIST') console.error('Orbit Split View: could not remove', path, error);
      return false;
    }
  },

  async relinkMoves(paths = []) {
    const moves = paths.filter((op) => op.kind === 'path');
    if (moves.length === 0) return;
    const forward = (path) => moves.reduce((current, op) => renamedPath(current, op.from, op.to), path);
    const notes = new Map();
    for (const op of moves) {
      const now = forward(op.to);
      const item = this.vaultItem(now);
      const add = (file) => {
        if (!isNote(file) || notes.has(file.path)) return;
        const traced = traceOps(moves, file.path);
        if (traced.path) notes.set(file.path, traced.path);
      };
      if (isFolderItem(item)) {
        const walk = (folder) => folder.children.forEach((child) => (isFolderItem(child) ? walk(child) : add(child)));
        walk(item);
      } else if (item) add(item);
    }
    const exists = (path) => this.kindAt(path) !== null;
    let slice = performance.now();
    const tasks = [];
    for (const [path, before] of notes) {
      const file = this.vaultItem(path);
      if (!isFileItem(file) || parentOf(path) === parentOf(before) || !this.mayLinkRelatively(file)) continue;
      tasks.push(async () => {
        if (performance.now() - slice > YIELD_MS) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          slice = performance.now();
        }
        try {
          const text = await this.app.vault.cachedRead(file);
          if (relinkMoved(text, before, path, { exists, moved: forward }) === text) return;
          await this.app.vault.process(file, (current) => relinkMoved(current, before, path, { exists, moved: forward }));
        } catch (error) {
          console.error('Orbit Split View: could not update the links of', path, error);
          this.report('warn', 'relink.failed', undefined, { path, error: errorInfo(error) });
        }
      });
    }
    await runLimited(tasks);
  },

  mayLinkRelatively(file) {
    const cache = this.app.metadataCache?.getFileCache?.(file);
    if (!cache) return true;
    const markdown = (entry) => typeof entry?.original === 'string' && /^!?\[(?!\[)/.test(entry.original) && entry.original.includes('](');
    return [...(cache.links ?? []), ...(cache.embeds ?? [])].some(markdown);
  },

  apiSection(path) {
    if (typeof path !== 'string') return null;
    const clean = path.replace(/^\/+|\/+$/g, '');
    if (!clean) return HUMAN;
    if (!require('./settings').safeVaultPath(clean)) return null;
    const item = this.vaultItem(clean);
    if (item) return this.classifier.sectionOf(item);
    const own = ruleSection(this.classifier.rules, { path: clean, name: clean.split('/').pop(), folder: false });
    if (own) return own;
    let folder = parentOf(clean);
    while (folder && !isFolderItem(this.vaultItem(folder))) {
      const rule = ruleSection(this.classifier.rules, { path: folder, name: folder.split('/').pop(), folder: true });
      if (rule) return rule;
      folder = parentOf(folder);
    }
    return folder ? this.classifier.sectionOf(this.vaultItem(folder)) : (this.hiddenDefaultSection(clean) ?? HUMAN);
  },

  followMoves(paths = []) {
    const rules = { vault: false, device: false };
    for (const op of paths) {
      const from = op.kind === 'path' ? op.from : op.kind === 'rmdir' ? op.path : null;
      const to = op.kind === 'path' ? op.to : op.kind === 'rmdir' ? op.into : null;
      if (!from || !to) continue;
      const lines = renameInRules(this.settings.rules, from, to);
      if (lines) {
        this.settings.rules = lines;
        rules.device = true;
      }
      const text = this.vaultText === null ? null : renameInRuleText(this.vaultText, from, to);
      if (text !== null) {
        this.vaultText = text;
        rules.vault = true;
      }
    }
    if (rules.vault || rules.device) this.classifier.setRules(this.allRules());
    return rules;
  },

  pruneLines(paths = [], rules = { vault: false, device: false }) {
    const targets = paths.map((op) => (op.kind === 'path' ? op.to : op.kind === 'rmdir' ? op.into : null)).filter(Boolean);
    for (const path of targets) {
      const item = this.vaultItem(path);
      if (!item) continue;
      const own = describe(item);
      const fallback = this.classifier.fallbackSection(item);
      const section = (lines) => ruleSection(parseRules(lines), own) ?? fallback;
      const vault = splitText(this.vaultText);
      const device = [...this.settings.rules];
      const all = [...vault, ...device];
      const named = (line) => isLiteralLineFor(line, path);
      if (!all.some(named)) continue;
      const without = [...vault.filter((line) => !named(line)), ...device.filter((line) => !named(line))];
      if (section(without) !== section(all)) continue;
      if (vault.some(named)) {
        this.vaultText = joinText(vault.filter((line) => !named(line)), this.vaultText);
        rules.vault = true;
      }
      if (device.some(named)) {
        this.settings.rules = device.filter((line) => !named(line));
        rules.device = true;
      }
      this.classifier.setRules(this.allRules());
    }
    return rules;
  },
};

module.exports = {
  MAX_WRITE_CONCURRENCY,
  runLimited,
  vaultOpsMethods,
};
