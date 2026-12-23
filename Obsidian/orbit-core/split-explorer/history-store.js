'use strict';

const { Notice } = require('obsidian');
const { GIT_ATTRIBUTES, HISTORY_DIR, HISTORY_KEEP_MONTHS, HISTORY_VERSION, UNION_LINE } = require('./constants');
const { sameValue } = require('./settings-core');
const { getT } = require('./strings-core');
const { t: translate } = require('../runtime/i18n');
const { joinText, splitText } = require('./rules');
const { parentOf } = require('./hidden');
const { historyFile, historyFileInfo, insertSortedEntry, keptSince, namedPaths, namesPath, parentIdsOf, parseHistory, shouldSuppressPulledRename, sortEntries } = require('./history');
const { isNote } = require('./classifier');
const { OwnHistory, pathsIn, teamPart } = require('./own-history');

const PRUNED_KEY = 'split-explorer-history-pruned';
const MAX_REFS = 8;
const utf8Len = typeof TextEncoder === 'function' ? ((e) => (s) => e.encode(s).length)(new TextEncoder()) : (s) => String(s).length;

class HistoryStore {
  constructor(source) {
    this.source = source;
    this.own = new OwnHistory(source.app);
    this.unshared = new Set();
    this.historyCache = this.historyNames = this.historyExists = this.historyLoading = null;
    this.historyTails = new Map();
    this.ownHistoryWrites = new Map();
    this.historyHeads = [];
    this.historyWrite = Promise.resolve();
    this.historyGeneration = this.historyClock = this.sequence = this.historyTime = 0;
    this.historyBasisFresh = false;
  }

  shouldRecordRename(oldPath, file, changed, dir) {
    return this.historyExists
      && !(Array.isArray(this.historyCache) && shouldSuppressPulledRename(this.historyCache.filter((e) => e?.device !== this.source.deviceId), oldPath, file.path))
      && (changed || (this.historyNames ? namesPath(this.historyNames, oldPath) : dir || isNote(file)));
  }
  _adoptBasis(sorted) {
    let clk = this.historyClock ?? 0;
    const refs = new Set();
    for (const e of sorted) {
      if (Number.isSafeInteger(e.clock) && e.clock > clk) clk = e.clock;
      if (!this.unshared.has(e.id)) for (const id of parentIdsOf(e)) refs.add(id);
    }
    this.historyClock = clk;
    this.historyHeads = sorted.filter((e) => !refs.has(e.id)).slice(0, MAX_REFS).map((e) => e.id);
    this.historyNames = namedPaths(sorted);
    if (sorted.length) this.historyExists = true;
    this.historyBasisFresh = true;
  }
  beginChange() {
    if (this.source.settings.history && this.historyExists !== true && !this.initialBaseline) this.initialBaseline = this.captureState();
    return {
      vault: this.source.vaultText,
      device: [...this.source.settings.rules],
      properties: [],
      rules: [],
      baseline: this.source.settings.history && this.historyExists !== true ? this.initialBaseline : null,
    };
  }
  async _completedChanges(ch) {
    const changes = [];
    for (const r of ch.rules) {
      if (!(await r.saved)) ch.failed = true;
      else if (!sameValue(r.change.before, r.change.after)) changes.push(r.change);
    }
    changes.push(...ch.properties);
    const moves = ch.paths ?? [];
    if (ch.pathsFirst) changes.unshift(...moves);
    else changes.push(...moves);
    return changes;
  }
  async endChange(ch, entry) {
    return this._recordChange(ch, entry, await this._completedChanges(ch));
  }
  async _recordChange(ch, entry, changes) {
    if (!changes.length || (this.source.unloading && ch.journal)) return null;
    await ch.journal?.append({ changes, links: ch.links }).catch((err) => this.source._journalError(err));
    if (ch.baseline) await this.record({ type: 'snapshot', auto: 'first', state: ch.baseline });
    const rec = await this.record({ ...entry, changes, ...(ch.links ? { links: ch.links } : {}) });
    if (this.source.settings.history && !rec) ch.failed = true;
    return rec;
  }
  captureState() {
    const properties = {};
    for (const f of this.source.app.vault.getMarkdownFiles()) {
      const v = this.source.currentProperty(f);
      if (v != null) properties[f.path] = v;
    }
    return { vault: this.source.vaultText, device: [...this.source.settings.rules], property: this.source.settings.property, properties };
  }
  currentState() {
    return {
      key: this.source.settings.property,
      vault: this.source.vaultText,
      device: [...this.source.settings.rules],
      property: (p) => {
        const f = this.source.vaultItem(p);
        return f && isNote(f) ? this.source.currentProperty(f) : undefined;
      },
      notes: () => this.source.app.vault.getMarkdownFiles().filter((f) => this.source.currentProperty(f)).map((f) => f.path),
      kind: (p) => this.source.kindAt(p),
      staysHere: this.source.staysHere,
    };
  }
  async _teamPart(entry) {
    try { await this.source.learnPlaces?.(pathsIn(entry)); }
    catch (err) {
      if (err?.code !== 'NOT_READY') throw err;
      return null;
    }
    return this.source.staysHere ? teamPart(entry, this.source.staysHere) : entry;
  }
  async record(entry, { onlyIf = null } = {}) {
    if (!this.source.settings.history) return null;
    this.source.watchWindow();
    const time = (this.historyTime = Math.max(Date.now(), (this.historyTime ?? 0) + 1));
    const seq = this.sequence++;
    const actor = this.source.historyActorField?.();
    let full = null;
    this.historyWrite = this.historyWrite.then(async () => {
      if (!this.historyBasisFresh) {
        if (Array.isArray(this.historyCache)) this._adoptBasis(this.historyCache);
        else await this.loadHistory();
      }
      if ((entry.auto === 'first' && this.historyExists) || (onlyIf && !onlyIf())) return false;
      this.historyClock = (this.historyClock ?? 0) + 1;
      const refs = Array.isArray(this.historyHeads) && this.historyHeads.length ? [...this.historyHeads] : [];
      full = {
        v: HISTORY_VERSION,
        id: `${time.toString(36)}-${this.source.deviceId}-${seq.toString(36)}`,
        time: new Date(time).toISOString(),
        sequence: seq,
        clock: this.historyClock,
        ...(refs.length ? { refs } : {}),
        device: this.source.deviceId,
        ...(actor ? { [actor.key]: actor.value } : {}),
        ...entry,
      };
      const team = await this._teamPart(full);
      if (team !== full) this.own.keep(full);
      if (team) await this.appendHistory(historyFile(full, this.source.historyStore, this.source.historyPlace()), [JSON.stringify(team)]);
      else this.unshared.add(full.id);
      this.historyExists = true;
      this.historyHeads = team ? [full.id] : [full.id, ...refs].slice(0, MAX_REFS);
      if (this.historyLoading) this.historyGeneration++;
      if (!this.historyReadFailed && Array.isArray(this.historyCache)) this.historyCache = insertSortedEntry(this.historyCache, full);
      if (this.historyNames) namedPaths([full], this.historyNames);
      if (team) this.source.notifyGit();
      return true;
    }).catch((err) => {
      console.error('Orbit Split View: could not write the history', err);
      new Notice(getT().historyWriteFailed);
      this.historyFolder = null;
      this.forgetHistory();
      return false;
    });
    const ok = await this.source._trackWork(this.historyWrite);
    if (ok) this.source.notifyHistoryViews();
    return ok ? full : null;
  }
  async onHistoryRaw(p) {
    const now = Date.now();
    if (this.ownHistoryDirs?.get(p) > now) return;
    if (this.ownHistoryWrites?.get(p) > now) {
      try {
        const st = await this.source.app.vault?.adapter?.stat?.(p);
        const exp = this.historyTails?.get(p);
        if (!st || (Number.isFinite(st.size) && Number.isFinite(exp) && st.size <= exp)) return;
      } catch {}
    }
    this.forgetHistory();
  }
  async appendHistory(p, lines) {
    const { adapter } = this.source.app.vault;
    const tails = (this.historyTails ??= new Map());
    const own = (this.ownHistoryWrites ??= new Map());
    const dir = parentOf(p);
    if (this.historyFolder !== dir) {
      const dirs = (this.ownHistoryDirs ??= new Map());
      const until = Date.now() + 1500;
      for (let c = dir; c; c = parentOf(c)) dirs.set(c, until);
      for (let i = 1, ps = dir.split('/'); i <= ps.length; i++) {
        const e = ps.slice(0, i).join('/');
        if (!(await adapter.exists(e))) await adapter.mkdir(e);
      }
      this.historyFolder = dir;
    }
    const stat = await adapter.stat(p);
    const size = Number.isFinite(stat?.size) ? stat.size : 0;
    let sep = '';
    if (stat && size !== tails.get(p)) {
      const prev = await adapter.read(p);
      sep = prev && !prev.endsWith('\n') ? '\n' : '';
    }
    const text = `${sep}${lines.join('\n')}\n`;
    tails.set(p, size + utf8Len(text));
    own.set(p, Date.now() + 1500);
    try { await adapter.append(p, text); } catch (err) { tails.delete(p); throw err; }
    own.set(p, Date.now() + 1500);
  }
  async historyFiles() {
    const { adapter } = this.source.app.vault;
    const list = async (p) => ((await adapter.exists(p)) ? adapter.list(p) : { files: [], folders: [] });
    const fs = [...(await list(HISTORY_DIR)).files];
    if (this.source.historyStore) {
      for (const m of (await list(`${this.source.historyStore}/${this.source.historyPlace()}`)).folders ?? []) {
        fs.push(...(await list(m)).files);
      }
    }
    return fs.filter((p) => p.endsWith('.jsonl'));
  }
  async hasHistory() { try { return (await this.historyFiles()).length > 0; } catch { return false; } }
  forgetHistory() {
    this.historyCache = null;
    this.historyBasisFresh = false;
    this.historyGeneration++;
    this.source.historyChanged?.();
  }
  loadHistory() {
    if (this.historyCache) return Promise.resolve(this.historyCache);
    return (this.historyLoading ??= this._readHistory().finally(() => { this.historyLoading = null; }));
  }
  async _readHistory() {
    const gen = this.historyGeneration;
    const { adapter } = this.source.app.vault;
    const entries = [];
    let failed = false;
    let files = null;
    try { files = await this.historyFiles(); }
    catch (e) { console.error('Orbit Split View: could not read the history', e); failed = true; }
    for (const fp of files ?? []) {
      try {
        const raw = await adapter.read(fp);
        if (typeof raw !== 'string') throw new Error('Missing history file.');
        const parsed = parseHistory(raw);
        entries.push(...parsed);
        const missing = splitText(raw).filter((l) => l.trim()).length - parsed.length;
        if (missing && !(this.historyWarnings ??= new Set()).has(fp)) {
          this.historyWarnings.add(fp);
          this.source.report('warn', 'history.skipped', undefined, { path: fp, count: missing });
          new Notice(translate('Skipped damaged entries in {path}; the rest of the history is still available.', { path: fp }), 10e3);
        }
      } catch (e) {
        console.error('Orbit Split View: could not read the history', fp, e);
        failed = true;
      }
    }
    if (gen !== this.historyGeneration) return this._readHistory();
    const shared = new Set(entries.map((e) => e.id));
    const own = this.own.list();
    this.unshared = new Set(own.map((e) => e.id).filter((id) => !shared.has(id)));
    const sorted = sortEntries([...entries.filter((e) => e.type !== 'moved'), ...own]);
    this.historyReadFailed = failed;
    if (files && this.historyExists !== true) this.historyExists = files.length > 0;
    if (!failed) {
      this._adoptBasis(sorted);
      this.historyCache = sorted;
    } else this.historyBasisFresh = false;
    return sorted;
  }
  async tidyHistory() {
    try {
      await this.source.timed('history.tidy', async () => {
        await this.historyWrite;
        const since = keptSince(new Date(), this.source.historyKeepMonths() ?? HISTORY_KEEP_MONTHS);
        if (this.source.app.loadLocalStorage?.(PRUNED_KEY) !== since) {
          await this.pruneHistory(since);
          this.source.app.saveLocalStorage?.(PRUNED_KEY, since);
        }
        await this.source.markMoved();
        await this.loadHistory();
      });
    } catch (err) {
      this.source.fail('history.tidy', 'could not tidy the history', err, undefined, 'warn');
    }
  }
  async pruneHistory(since = keptSince(new Date(), this.source.historyKeepMonths() ?? HISTORY_KEEP_MONTHS)) {
    const { adapter } = this.source.app.vault;
    this.own.prune(since);
    const own = (await this.historyFiles()).map((p) => ({ path: p, ...historyFileInfo(p) })).filter((f) => f.device === this.source.deviceId);
    const old = own.filter((f) => f.month < since);
    if (!old.length) return;
    const named = [];
    for (const f of old) named.push(...parseHistory(await adapter.read(f.path)).filter((e) => e.type === 'snapshot' && e.name));
    const newest = own
      .filter((f) => f.month >= since && (!this.source.historyStore || this.source.isHistoryPath(f.path)))
      .sort((a, b) => a.month.localeCompare(b.month))
      .pop()?.path
      ?? historyFile({ time: new Date().toISOString(), device: this.source.deviceId }, this.source.historyStore, this.source.historyPlace());
    if (named.length) await this.appendHistory(newest, named.map((e) => JSON.stringify(e)));
    for (const f of old) await this.source.removeHistory(f.path);
    this.forgetHistory();
    this.source.report('info', 'history.pruned', undefined, { files: old.length, snapshots: named.length });
  }
  async hasUnionLine() {
    try {
      const a = this.source.app.vault.adapter;
      return (await a.exists(GIT_ATTRIBUTES)) && splitText(await a.read(GIT_ATTRIBUTES)).some((l) => /^\s*\/?\.split-explorer\s+(?:.*\s)?merge=union(?:\s|$)/.test(l));
    } catch {
      return false;
    }
  }
  async addUnionLine() {
    const { adapter } = this.source.app.vault;
    try {
      if (await this.hasUnionLine()) return;
      const text = (await adapter.exists(GIT_ATTRIBUTES)) ? await adapter.read(GIT_ATTRIBUTES) : '';
      const ls = splitText(text);
      ls.push('# Orbit Split View: keep the rule lines from both sides when two devices change them.', UNION_LINE);
      const ref = this.source.mayChange('edit', GIT_ATTRIBUTES);
      if (ref) return this.source.noticeRefusal(ref);
      await adapter.write(GIT_ATTRIBUTES, joinText(ls, text));
      this.source.notifyGit();
    } catch (err) {
      console.error('Orbit Split View: could not update .gitattributes', err);
      new Notice(getT().unionFailed);
    }
  }
}

module.exports = { HistoryStore };
