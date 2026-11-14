'use strict';

let Notice, setTooltip;
try { ({ Notice, setTooltip } = require('obsidian')); } catch {}

function notify(message, duration) {
  if (typeof Notice !== 'function') return null;
  return new Notice(message, duration);
}

const {
  DEVICE_KEY,
  HISTORY_DIR,
  HISTORY_PLACE,
  HISTORY_VERSION,
  STORE_ID,
  STORE_MARKER,
  STORE_ROOT,
  UNDOABLE,
} = require('./constants');
const { T } = require('./strings');
const { parentOf, splitText } = require('./rules');
const { inside, errorInfo, movesOf } = require('./paths');
const { isNote, isFolderItem } = require('./frontmatter');
const {
  historyFile,
  historyFileInfo,
  keptSince,
  namedPaths,
  namesPath,
  storedEntry,
  actionableEntry,
  parseHistory,
  sortEntries,
  compareEntries,
  isNewer,
  undoneIds,
  planRevert,
  planSnapshot,
  formatList,
  formatTime,
  describeEntry,
} = require('./history');
const { ConfirmModal, SnapshotModal } = require('./modals');

const SELF_WRITE_TTL_MS = 2500;

const historyStoreMethods = {
  // A random ID for this device, kept in Obsidian's local storage for this vault.
  loadDeviceId() {
    const saved = this.app.loadLocalStorage?.(DEVICE_KEY);
    if (typeof saved === 'string' && /^[0-9a-f]{6,16}$/.test(saved)) return saved;
    const bytes = new Uint8Array(8);
    const cryptoApi = (typeof window !== 'undefined' && window.crypto) || globalThis.crypto;
    if (typeof cryptoApi?.getRandomValues === 'function') cryptoApi.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    this.app.saveLocalStorage?.(DEVICE_KEY, id);
    return id;
  },

  // What a change starts from. Before the first entry in a vault, the whole split is kept too.
  beginChange() {
    if (this.settings.history && this.historyExists === false && !this.initialBaseline) {
      this.initialBaseline = this.captureState();
    }
    return {
      vault: this.vaultText,
      device: [...this.settings.rules],
      properties: [],
      rules: [],
      baseline: this.settings.history && this.historyExists === false ? this.initialBaseline : null,
    };
  },

  async endChange(change, entry) {
    const changes = [];
    for (const rule of change.rules) {
      if (await rule.saved) changes.push(rule.change);
      else change.failed = true;
    }
    changes.push(...change.properties);
    const moves = change.paths ?? [];
    if (change.pathsFirst) changes.unshift(...moves);
    else changes.push(...moves);
    if (changes.length === 0) return null;
    if (change.baseline) await this.record({ type: 'snapshot', auto: 'first', state: change.baseline });
    const recorded = await this.record({ ...entry, changes });
    if (this.settings.history && !recorded) change.failed = true;
    return recorded;
  },

  captureState() {
    const properties = {};
    for (const file of this.app.vault.getMarkdownFiles()) {
      const value = this.currentProperty(file);
      if (value !== undefined && value !== null) properties[file.path] = value;
    }
    return { vault: this.vaultText, device: [...this.settings.rules], property: this.settings.property, properties };
  },

  currentState() {
    return {
      key: this.settings.property,
      vault: this.vaultText,
      device: [...this.settings.rules],
      property: (path) => {
        const file = this.vaultItem(path);
        return file && isNote(file) ? this.currentProperty(file) : undefined;
      },
      notes: () => this.app.vault.getMarkdownFiles().filter((file) => this.currentProperty(file)).map((file) => file.path),
      kind: (path) => this.kindAt(path),
    };
  },

  redrawHistory() {
    for (const redraw of this.historyViews ?? []) redraw();
  },

  noteOwnHistoryDir(folder) {
    this.historyOwnDirs = this.historyOwnDirs ?? new Map();
    const until = Date.now() + SELF_WRITE_TTL_MS;
    for (let current = folder; current; current = parentOf(current)) {
      this.historyOwnDirs.set(current, until);
    }
  },

  async onHistoryRaw(path) {
    const now = Date.now();
    if (this.historyOwnDirs?.get(path) > now) return;
    const writeUntil = this.historyOwnWrites?.get(path);
    if (writeUntil && writeUntil > now) {
      const expected = this.historyTails?.get(path);
      try {
        const stat = await this.app.vault.adapter?.stat?.(path);
        if (!stat || (expected !== undefined && stat.size === expected)) return;
      } catch {
        // Fall through to reload if stat fails.
      }
    }
    this.historyChanged?.();
  },

  // Appends an entry to this device's file for the month, keeping historyCache incrementally warm.
  async record(entry) {
    if (!this.settings.history) return null;
    const time = Math.max(Date.now(), (this.historyTime ?? 0) + 1);
    this.historyTime = time;
    const sequence = this.sequence++;
    const full = storedEntry({
      v: HISTORY_VERSION,
      id: `${time.toString(36)}-${this.deviceId}-${sequence.toString(36)}`,
      time: new Date(time).toISOString(),
      sequence,
      device: this.deviceId,
      ...entry,
    });
    const targetPath = historyFile(full, this.historyStore);
    this.historyOwnWrites = this.historyOwnWrites ?? new Map();
    this.historyWrite = this.historyWrite
      .then(async () => {
        if (entry.auto === 'first' && this.historyExists) return false;
        this.historyOwnWrites.set(targetPath, Date.now() + SELF_WRITE_TTL_MS);
        this.noteOwnHistoryDir(parentOf(targetPath));
        await this.appendHistory(targetPath, [JSON.stringify(full)]);
        this.historyOwnWrites.set(targetPath, Date.now() + SELF_WRITE_TTL_MS);
        this.historyExists = true;
        if (Array.isArray(this.historyCache) && !this.historyReadFailed && full.type !== 'moved') {
          this.historyCache = this.historyCache.length === 0 || compareEntries(full, this.historyCache[0]) < 0
            ? [full, ...this.historyCache]
            : sortEntries([full, ...this.historyCache]);
        }
        if (this.historyNames) namedPaths([full], this.historyNames);
        return true;
      })
      .catch((error) => {
        console.error('Orbit Split View: could not write the history', error);
        if (typeof Notice === 'function') new Notice(T.historyWriteFailed);
        this.historyFolder = null;
        return false;
      });
    const saved = await this.historyWrite;
    if (saved) this.redrawHistory();
    return saved ? full : null;
  },

  async appendHistory(path, lines) {
    const { adapter } = this.app.vault;
    this.historyTails = this.historyTails ?? new Map();
    const folder = parentOf(path);
    if (this.historyFolder !== folder) {
      this.noteOwnHistoryDir(folder);
      const parts = folder.split('/');
      for (let index = 1; index <= parts.length; index++) {
        const each = parts.slice(0, index).join('/');
        if (!(await adapter.exists(each))) await adapter.mkdir(each);
      }
      this.historyFolder = folder;
    }
    const stat = await adapter.stat(path);
    let separator = '';
    if (stat && !(Number.isFinite(stat.size) && stat.size === this.historyTails.get(path))) {
      const previous = await adapter.read(path);
      separator = previous && !previous.endsWith('\n') ? '\n' : '';
    }
    await adapter.append(path, `${separator}${lines.join('\n')}\n`);
    this.historyTails.set(path, (await adapter.stat(path))?.size);
  },

  async findStore() {
    const { adapter } = this.app.vault;
    try {
      const folders = (await adapter.list('/')).folders ?? [];
      if (!folders.some((path) => path.split('/').pop() === STORE_ROOT)) return null;
      if ((await adapter.stat(STORE_MARKER))?.type !== 'file') return null;
      return JSON.parse(await adapter.read(STORE_MARKER))?.store === STORE_ID ? STORE_ROOT : null;
    } catch (error) {
      this.report('warn', 'history.store', undefined, { error: errorInfo(error) });
      return null;
    }
  },

  async updateStore() {
    if (this.unloading) return;
    const store = await this.findStore();
    if (this.unloading) return;
    if (store !== this.historyStore) {
      this.historyStore = store;
      this.historyFolder = null;
      this.historyCache = null;
      this.historyExists = await this.hasHistory();
      await this.loadHistory();
      this.redrawHistory();
    }
    if (store) await this.moveHistory();
  },

  isHistoryPath(path) {
    return Boolean(this.historyStore) && typeof path === 'string' && inside(path, `${this.historyStore}/${HISTORY_PLACE}`);
  },

  async historyFiles() {
    const { adapter } = this.app.vault;
    const files = [];
    const list = async (path) => ((await adapter.exists(path)) ? adapter.list(path) : { files: [], folders: [] });
    files.push(...(await list(HISTORY_DIR)).files);
    if (this.historyStore) {
      for (const month of (await list(`${this.historyStore}/${HISTORY_PLACE}`)).folders ?? []) files.push(...(await list(month)).files);
    }
    return files.filter((path) => path.endsWith('.jsonl'));
  },

  async hasHistory() {
    try {
      return (await this.historyFiles()).length > 0;
    } catch {
      return false;
    }
  },

  async loadHistory() {
    if (this.historyCache) return this.historyCache;
    const { adapter } = this.app.vault;
    const entries = [];
    this.historyReadFailed = false;
    try {
      for (const path of await this.historyFiles()) {
        const text = await adapter.read(path);
        const parsed = parseHistory(text);
        entries.push(...parsed);
        if (parsed.length !== splitText(text).filter((line) => line.trim()).length) this.historyReadFailed = true;
      }
    } catch (error) {
      console.error('Orbit Split View: could not read the history', error);
      this.historyReadFailed = true;
    }
    const sorted = sortEntries(entries.filter((entry) => entry.type !== 'moved'));
    this.historyNames = namedPaths(sorted);
    if (!this.historyReadFailed) this.historyCache = sorted;
    return sorted;
  },

  async tidyHistory() {
    try {
      await this.timed('history.tidy', async () => {
        await this.historyWrite;
        await this.pruneHistory();
        await this.loadHistory();
      });
    } catch (error) {
      console.error('Orbit Split View: could not tidy the history', error);
      this.report('warn', 'history.tidy', undefined, { error: errorInfo(error) });
    }
  },

  async pruneHistory() {
    const { adapter } = this.app.vault;
    const since = keptSince();
    const own = (await this.historyFiles()).map((path) => ({ path, ...historyFileInfo(path) }))
      .filter((file) => file.device === this.deviceId);
    const old = own.filter((file) => file.month < since);
    if (old.length === 0) return;
    const named = [];
    for (const file of old) {
      named.push(...parseHistory(await adapter.read(file.path)).filter((entry) => entry.type === 'snapshot' && entry.name));
    }
    const newest = own.filter((file) => file.month >= since && (!this.historyStore || this.isHistoryPath(file.path)))
      .sort((a, b) => a.month.localeCompare(b.month)).pop()?.path
      ?? historyFile({ time: new Date().toISOString(), device: this.deviceId }, this.historyStore);
    if (named.length) await this.appendHistory(newest, named.map((entry) => JSON.stringify(storedEntry(entry))));
    for (const file of old) await adapter.remove(file.path);
    this.historyCache = null;
    this.report('info', 'history.pruned', undefined, { files: old.length, snapshots: named.length });
  },

  async moveHistory() {
    if (!this.historyStore || this.movingHistory || this.unloading) return;
    const { adapter } = this.app.vault;
    this.movingHistory = true;
    try {
      await this.tidying;
      if (!this.historyStore || !(await adapter.exists(HISTORY_DIR))) return;
      await this.historyWrite;
      let moved = 0;
      for (const path of (await adapter.list(HISTORY_DIR)).files) {
        const info = historyFileInfo(path);
        if (!info || !path.endsWith('.jsonl')) continue;
        const to = historyFile({ time: `${info.month}-01T00:00:00.000Z`, device: info.device }, this.historyStore);
        const present = (await adapter.exists(to)) ? new Set(parseHistory(await adapter.read(to)).map((entry) => entry.id)) : new Set();
        const lines = [];
        for (const line of splitText(await adapter.read(path))) {
          if (!line.trim()) continue;
          let entry = null;
          try { entry = JSON.parse(line); } catch { /* Keep unreadable line intact. */ }
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) lines.push(line);
          else if (entry.type !== 'moved' && !present.has(entry.id)) lines.push(JSON.stringify(storedEntry(entry)));
        }
        if (lines.length) await this.appendHistory(to, lines);
        await adapter.remove(path);
        moved += 1;
      }
      const rest = await adapter.list(HISTORY_DIR);
      if (!rest.files.length && !rest.folders.length) await adapter.rmdir(HISTORY_DIR, true);
      this.historyCache = null;
      this.historyChanged?.();
      this.report('info', 'history.moved', undefined, { files: moved });
    } catch (error) {
      console.error('Orbit Split View: could not move the history into Orbit’s folder', error);
      this.report('warn', 'history.move', undefined, { error: errorInfo(error) });
    } finally {
      this.movingHistory = false;
    }
  },

  canUndo(entry) {
    if (!actionableEntry(entry) || !(UNDOABLE.has(entry.type) || entry.type === 'undo')) return false;
    return (entry.changes ?? []).some((change) => change.kind !== 'device' || entry.device === this.deviceId);
  },

  canRestore(entry) {
    return actionableEntry(entry) && entry.type !== 'rename';
  },

  async undo(entry) {
    if (!this.settings.history) { notify(T.historyOff); return; }
    const all = await this.loadHistory();
    if (this.historyReadFailed) { notify(T.historyBlocked); return; }
    const newer = all.filter((other) => isNewer(other, entry));
    const plan = planRevert([...newer, entry], new Set([entry.id]), this.currentState(), { device: this.deviceId });
    const summary = describeEntry(entry, new Map(all.map((item) => [item.id, item])), this.deviceId);
    if (plan.blocked) { notify(T.historyBlocked); return; }
    if (plan.refused?.length) { notify(T.undoRefused(formatList(plan.refused.map((item) => item.path), 5)), 10e3); return; }
    if (plan.changes.length === 0 && !plan.ops?.length) {
      notify(plan.skipped.length ? T.skipped(formatList(plan.skipped.map((item) => item.path), 5)) : T.alreadyThere);
      return;
    }
    if (!await this.applyPlan(plan, { type: 'undo', undoes: entry.id })) return;
    const skipped = plan.skipped.length ? `\n${T.skipped(formatList(plan.skipped.map((item) => item.path), 5))}` : '';
    notify(`${T.undid(summary)}${skipped}`, 8e3);
  },

  async undoLast() {
    if (!this.settings.history) { notify(T.historyOff); return; }
    const all = await this.loadHistory();
    if (this.historyReadFailed) { notify(T.historyBlocked); return; }
    const undone = undoneIds(all);
    const entry = all.find((item) => item.device === this.deviceId && UNDOABLE.has(item.type) && !undone.has(item.id) && this.canUndo(item));
    if (!entry) {
      notify(T.nothingToUndo);
      return;
    }
    await this.undo(entry);
  },

  async restore(entry) {
    if (!this.settings.history) { notify(T.historyOff); return; }
    const all = await this.loadHistory();
    if (this.historyReadFailed) { notify(T.historyBlocked); return; }
    const newer = all.filter((other) => isNewer(other, entry));
    if (!this.canRestore(entry) || newer.some((item) => !actionableEntry(item))) {
      notify(T.historyBlocked);
      return;
    }
    const current = this.currentState();
    const snapshot = entry.type === 'snapshot';
    const plan = snapshot
      ? planSnapshot(entry, movesOf(newer), current, { device: this.deviceId })
      : planRevert([...newer, entry], new Set([...newer, entry].map((item) => item.id)), current, { device: this.deviceId, force: true });
    if (plan.blocked) { notify(T.historyBlocked); return; }
    if (plan.refused?.length) { notify(T.undoRefused(formatList(plan.refused.map((item) => item.path), 5)), 10e3); return; }
    if (plan.changes.length === 0 && !plan.ops?.length) {
      notify(plan.skipped.length ? T.skipped(formatList(plan.skipped.map((item) => item.path), 5)) : T.alreadyThere);
      return;
    }
    const items = [];
    if (plan.ops?.length) items.push(T.confirmPaths(plan.ops.length));
    if (plan.changes.some((change) => change.kind === 'vault')) items.push(T.confirmVault);
    if (plan.changes.some((change) => change.kind === 'device')) items.push(T.confirmDevice);
    const notes = plan.changes.filter((change) => change.kind === 'property').length;
    if (notes) items.push(T.confirmNotes(notes));
    const time = formatTime(entry.time);
    const lines = [snapshot ? T.confirmSnapshot(time, entry.name ?? null) : T.confirmBefore(time)];
    if (plan.skipped.length) lines.push(T.confirmSkipped(plan.skipped.length));
    lines.push(T.confirmUndo);
    new ConfirmModal(this.app, {
      title: T.confirmTitle,
      lines,
      items,
      confirm: T.restore.replace(/…$/, ''),
      onConfirm: async () => {
        if (await this.applyPlan(plan, snapshot ? { type: 'restore', snapshot: entry.id } : { type: 'restore', before: entry.id })) {
          notify(T.restored);
        }
      },
    }).open();
  },

  noticeUndo(message, entry) {
    if (!entry || typeof document === 'undefined') {
      notify(message, 5e3);
      return;
    }
    const content = document.createDocumentFragment();
    content.append(document.createTextNode(message));
    const button = document.createElement('button');
    button.className = 'split-explorer-notice-undo';
    button.textContent = T.undo;
    content.append(button);
    const notice = notify(content, 8e3);
    if (!notice) return;
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      notice.hide?.();
      this.undo(entry);
    });
  },

  promptSnapshot() {
    if (!this.settings.history) {
      notify(T.historyOff);
      return;
    }
    new SnapshotModal(this.app, (name) => this.saveSnapshot(name)).open();
  },

  async saveSnapshot(name) {
    if (!this.settings.history) { notify(T.historyOff); return false; }
    await Promise.all([...this.writes.values(), this.vaultWrite, this.settingsWrite]);
    const saved = await this.record({ type: 'snapshot', ...(name ? { name } : {}), state: this.captureState() });
    if (saved) notify(T.savedSplit);
    return Boolean(saved);
  },

  renderEntries(add, shown, all) {
    const byId = new Map(all.map((entry) => [entry.id, entry]));
    const undone = undoneIds(all);
    for (const entry of shown) {
      const where = T.device(entry.device);
      const details = [formatTime(entry.time), entry.device === this.deviceId ? `${where} (${T.thisDevice})` : where];
      if (undone.has(entry.id)) details.push(T.undone);
      const setting = add((row) => row
        .setName(actionableEntry(entry) ? describeEntry(entry, byId, this.deviceId) : T.entry.unknown)
        .setDesc(details.join(' · ')));
      setting.settingEl.addClass('split-explorer-entry');
      if (this.canUndo(entry) && !undone.has(entry.id)) {
        const redo = entry.type === 'undo';
        setting.addButton((button) => {
          button.setButtonText(redo ? T.redo : T.undo).setDisabled(!this.settings.history).onClick(() => this.undo(entry));
          setTooltip?.(button.buttonEl, redo ? T.redoTip : T.undoTip);
        });
      }
      if (this.canRestore(entry)) {
        setting.addButton((button) => {
          button.setButtonText(T.restore).setDisabled(!this.settings.history).onClick(() => this.restore(entry));
          setTooltip?.(button.buttonEl, entry.type === 'snapshot' ? T.restoreSnapshotTip : T.restoreTip);
        });
      }
    }
  },
};

module.exports = {
  historyStoreMethods,
};
