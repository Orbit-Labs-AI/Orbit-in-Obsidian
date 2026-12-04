'use strict';

const { BULK_CONCURRENCY, GIT_ATTRIBUTES, GIT_PLUGIN, HISTORY_DIR, HISTORY_KEEP_MONTHS, HISTORY_VERSION, PLUGIN_ID, UNDOABLE, UNION_LINE, VAULT_RULES_FILE, runBounded } = require('./constants');
const { cleanLines, errorInfo, sameLines, sameValue } = require('./settings-core');
const { getT } = require('./strings-core');
const { hasConflict, joinText, mergeRuleText, shareLines, splitText, withoutConflict } = require('./rules');
const { parentOf } = require('./hidden');
const { checkOp, movesOf } = require('./disk-move');
const { actionableEntry, describeEntry, entriesNewerThan, formatList, formatTime, historyFile, historyFileInfo, insertSortedEntry, keptSince, namedPaths, parentIdsOf, parseHistory, planRevert, planSnapshot, sortEntries, undoneIds } = require('./history');
const { describe, isNote, isRoot } = require('./classifier');
const { nudgeGitPlugin } = require('./obsidian-hooks');
const { ConfirmModal, SnapshotModal } = require('./modals');

module.exports = ({ Notice, setTooltip }) => {
  const PRUNED_KEY = 'split-explorer-history-pruned', OWN_MS = 1500;
  const enc = typeof TextEncoder === 'function' ? new TextEncoder() : null;
  const utf8 = (s) => (enc ? enc.encode(s).length : String(s).length);

  function setVaultRules(p, text) {
    p.vaultText = text;
    const c = hasConflict(text);
    if (c && !p.vaultConflict) new Notice(getT().conflictNotice, 10e3);
    p.vaultConflict = c;
    p.classifier.setRules(p.allRules());
  }

  function adoptBasis(p, sorted) {
    let clk = p.historyClock ?? 0;
    const refs = new Set();
    for (const e of sorted) { if (Number.isSafeInteger(e.clock) && e.clock > clk) clk = e.clock; for (const id of parentIdsOf(e)) refs.add(id); }
    p.historyClock = clk;
    p.historyHeads = sorted.filter((e) => !refs.has(e.id)).slice(0, 8).map((e) => e.id);
    p.historyNames = namedPaths(sorted);
    if (sorted.length) p.historyExists = true;
    p.historyBasisFresh = true;
  }

  async function readHistory(p, gen) {
    const { adapter } = p.app.vault, entries = [];
    let failed = false, files = null;
    try { files = await p.historyFiles(); } catch (e) { console.error('Orbit Split View: could not read the history', e); failed = true; }
    for (const fp of files ?? []) {
      try {
        const clean = String(await adapter.read(fp)).replace(/^\uFEFF/, ''), parsed = parseHistory(clean);
        entries.push(...parsed);
        if (parsed.length !== splitText(clean).filter((l) => l.trim()).length) { console.warn('Orbit Split View: skipped corrupt history line(s) in', fp); failed = true; }
      } catch (e) { console.error('Orbit Split View: could not read the history', fp, e); failed = true; }
    }
    const sorted = sortEntries(entries.filter((e) => e.type !== 'moved'));
    p.historyReadFailed = failed;
    if (files && p.historyExists !== true) p.historyExists = files.length > 0;
    adoptBasis(p, sorted);
    if (!failed && gen === p.historyGeneration) p.historyCache = sorted;
    return sorted;
  }

  const canUndo = (p, e) => actionableEntry(e) && (UNDOABLE.has(e.type) || e.type === 'undo') && (e.changes ?? []).some((c) => c.kind !== 'device' || e.device === p.deviceId);
  const canRestore = (e) => actionableEntry(e) && e.type !== 'rename';

  function planOk(plan) {
    const t = getT();
    if (plan.blocked) { new Notice(t.historyBlocked); return false; }
    if (plan.refused?.length) { new Notice(t.undoRefused(formatList(plan.refused.map((i) => i.path), 5)), 10e3); return false; }
    if (!plan.changes.length && !plan.ops?.length) { new Notice(plan.skipped.length ? t.skipped(formatList(plan.skipped.map((i) => i.path), 5)) : t.alreadyThere); return false; }
    return true;
  }

  async function readyHistory(p) {
    const t = getT();
    if (!p.settings.history) { new Notice(t.historyOff); return null; }
    const all = await p.loadHistory();
    return p.historyReadFailed ? (new Notice(t.historyBlocked), null) : all;
  }

  return {
    async loadVaultRules() {
      if (this.unloading) return;
      await this.vaultWrite;
      if (this.unloading) return;
      const text = await this.readVaultRules();
      if (this.unloading || text === this.vaultText) return;
      this.persistedVaultText = text;
      setVaultRules(this, text);
      this.refresh(); this.redrawSettings();
    },

    writeVaultRules(text, expected, { allowMerge = false } = {}) {
      this.watchWindow();
      setVaultRules(this, text);
      return (this.vaultWrite = (this.vaultWrite ?? Promise.resolve(true)).then(async () => {
        try {
          let out = text;
          const disk = await this.readVaultRules(true);
          if (expected !== undefined && (disk ?? '') !== (expected ?? '')) {
            if (!allowMerge) throw new Error('The vault rules changed on disk. Reload before saving.');
            const m = mergeRuleText(expected ?? '', text ?? '', disk ?? '');
            if (m.conflict || m.text === null) throw new Error('Concurrent changes to .split-explorer conflicted.');
            out = m.text;
            if (this.vaultText === text) setVaultRules(this, out);
          }
          await this.app.vault.adapter.write(VAULT_RULES_FILE, out);
          this.persistedVaultText = out;
          this.notifyGit();
          return true;
        } catch (err) {
          console.error('Orbit Split View: could not write .split-explorer', err);
          new Notice(getT().vaultWriteFailed);
          if (this.vaultText === text) { setVaultRules(this, await this.readVaultRules()); this.refresh(); }
          return false;
        }
      }));
    },

    async resolveConflict() { const ch = this.beginChange(); this.vaultText = withoutConflict(this.vaultText); this.saveRuleChanges(ch, { vault: true }); await this.endChange(ch, { type: 'resolve' }); },

    async shareDeviceRules() {
      if (!this.settings.rules.length) return;
      if (!this.mayWriteRules()) { this.noticeRefusal('protected'); return false; }
      const ch = this.beginChange(), items = this.app.vault.getAllLoadedFiles().filter((i) => !isRoot(i)).map(describe);
      if (!(await this.writeVaultRules(shareLines(this.vaultText, this.settings.rules, items), ch.vault, { allowMerge: true }))) return false;
      ch.rules.push({ change: { kind: 'vault', before: ch.vault, after: this.vaultText }, saved: Promise.resolve(true) });
      if (sameLines(this.settings.rules, ch.device)) { this.settings.rules = []; ch.rules.push({ change: { kind: 'device', before: ch.device, after: [] }, saved: this.persistSettings() }); }
      this.classifier.setRules(this.allRules()); this.refresh();
      await this.endChange(ch, { type: 'share' });
      return true;
    },

    saveRuleChanges(ch, { vault = false, device = false, allowMerge = true } = {}, items = null) {
      if ((vault || device) && !this.mayWriteRules()) { this.vaultText = ch.vault; this.settings.rules = [...ch.device]; vault = device = false; this.noticeRefusal('protected'); }
      let dest = Promise.resolve(true), changed = false;
      if (vault && (ch.vault ?? '') !== (this.vaultText ?? '')) {
        dest = this.writeVaultRules(this.vaultText, ch.vault, { allowMerge });
        ch.rules.push({ change: { kind: 'vault', before: ch.vault, after: this.vaultText }, saved: dest });
        changed = true;
      }
      if (device && !sameLines(ch.device, this.settings.rules)) {
        ch.rules.push({ change: { kind: 'device', before: ch.device, after: [...this.settings.rules] }, saved: this.persistSettings(dest) });
        changed = true;
      }
      if (!changed) return;
      this.classifier.setRules(this.allRules());
      if (items) this.relist(items, { subtree: true }); else this.refresh();
    },

    persistSettings(prereq = Promise.resolve(true)) {
      const saved = this.sanitize(this.settings), dep = this.settingsPending === true;
      this.settingsPending = true;
      const write = (this.settingsWrite ?? Promise.resolve(true)).then(async (prev) => {
        try {
          if (dep && !prev) throw new Error('An earlier settings save failed. Retry the change.');
          if (!(await prereq)) throw new Error('The destination rules were not saved.');
          await this.saveData(saved); this.savedSettings = saved; return true;
        } catch (err) {
          console.error('Orbit Split View: could not save settings', err);
          new Notice(getT().settingsWriteFailed);
          if (sameValue(this.settings, saved)) { this.settings = this.sanitize(this.savedSettings); this.applySettingsReset(); this.syncHidden(); this.refresh(); }
          return false;
        }
      }).finally(() => { if (this.settingsWrite === write) this.settingsPending = false; });
      return (this.settingsWrite = write);
    },

    async updateSettings(patch) {
      const { hidden, showHidden, layout, switcher } = this.settings;
      this.settings = this.sanitize({ ...this.settings, ...patch });
      this.applySettingsReset();
      const saved = await this.persistSettings();
      this.applyLanguage(); this.refresh();
      if (!sameLines(hidden, this.settings.hidden) || showHidden !== this.settings.showHidden) await this.syncHidden({ invalidate: false });
      if (layout !== this.settings.layout) await this.applyLayout();
      else if (switcher !== this.settings.switcher && this.isPanes() && !this.splitOff) await this.ensurePanes();
      this.publishChange();
      return saved;
    },

    publishChange() {
      this.app.workspace?.trigger?.('orbit-split-view:changed');
      try { require('../runtime/change-bus').changeBus(this.app).publish('settings', { plugin: PLUGIN_ID }); }
      catch (err) { this.report('warn', 'settings.publish', undefined, { error: errorInfo(err) }); }
    },

    saveSwitcherEdit(v, exp) { return this.settings.switcher !== exp ? (new Notice(getT().staleDraft), Promise.resolve(false)) : this.updateSettings({ switcher: v }); },
    saveHiddenEdit(v, exp) { return !sameLines(this.settings.hidden, exp) ? (new Notice(getT().staleDraft), Promise.resolve(false)) : this.updateSettings({ hidden: cleanLines(v.split('\n')) }); },

    async saveRulesEdit(scope, val, exp) {
      if (!sameValue(scope === 'vault' ? this.vaultText : [...this.settings.rules], exp)) { new Notice(getT().staleDraft); return false; }
      const ch = this.beginChange();
      if (scope === 'vault') { const text = val.trim() ? `${val.replace(/\s+$/, '')}\n` : ''; if ((this.vaultText ?? '') === text) return true; this.vaultText = text; }
      else this.settings.rules = cleanLines(val.split('\n'));
      this.saveRuleChanges(ch, { [scope]: true, allowMerge: false });
      await this.endChange(ch, { type: 'rules' });
      return !ch.failed;
    },

    beginChange() {
      if (this.settings.history && this.historyExists !== true && !this.initialBaseline) this.initialBaseline = this.captureState();
      return { vault: this.vaultText, device: [...this.settings.rules], properties: [], rules: [], baseline: this.settings.history && this.historyExists !== true ? this.initialBaseline : null };
    },

    async endChange(ch, entry) {
      const changes = [];
      for (const r of ch.rules) if (await r.saved) changes.push(r.change); else ch.failed = true;
      changes.push(...ch.properties);
      const moves = ch.paths ?? [];
      if (ch.pathsFirst) changes.unshift(...moves); else changes.push(...moves);
      if (!changes.length) return null;
      if (ch.baseline) await this.record({ type: 'snapshot', auto: 'first', state: ch.baseline });
      const rec = await this.record({ ...entry, changes });
      if (this.settings.history && !rec) ch.failed = true;
      return rec;
    },

    captureState() {
      const properties = {};
      for (const f of this.app.vault.getMarkdownFiles()) { const v = this.currentProperty(f); if (v != null) properties[f.path] = v; }
      return { vault: this.vaultText, device: [...this.settings.rules], property: this.settings.property, properties };
    },

    currentState() {
      return {
        key: this.settings.property, vault: this.vaultText, device: [...this.settings.rules],
        property: (p) => { const f = this.vaultItem(p); return f && isNote(f) ? this.currentProperty(f) : undefined; },
        notes: () => this.app.vault.getMarkdownFiles().filter((f) => this.currentProperty(f)).map((f) => f.path),
        kind: (p) => this.kindAt(p),
      };
    },

    async record(entry, { onlyIf = null } = {}) {
      if (!this.settings.history) return null;
      this.watchWindow();
      const time = (this.historyTime = Math.max(Date.now(), (this.historyTime ?? 0) + 1)), seq = this.sequence++, actor = this.historyActorField?.();
      let full = null;
      this.historyWrite = this.historyWrite.then(async () => {
        if (!this.historyBasisFresh) { if (Array.isArray(this.historyCache)) adoptBasis(this, this.historyCache); else await this.loadHistory(); }
        if ((entry.auto === 'first' && this.historyExists) || (onlyIf && !onlyIf())) return false;
        this.historyClock = (this.historyClock ?? 0) + 1;
        const refs = Array.isArray(this.historyHeads) && this.historyHeads.length ? [...this.historyHeads] : [];
        full = {
          v: HISTORY_VERSION, id: `${time.toString(36)}-${this.deviceId}-${seq.toString(36)}`,
          time: new Date(time).toISOString(), sequence: seq, clock: this.historyClock,
          ...(refs.length ? { refs } : {}), device: this.deviceId, ...(actor ? { [actor.key]: actor.value } : {}), ...entry,
        };
        await this.appendHistory(historyFile(full, this.historyStore, this.historyPlace()), [JSON.stringify(full)]);
        this.historyExists = true; this.historyHeads = [full.id];
        if (!this.historyReadFailed && Array.isArray(this.historyCache)) this.historyCache = insertSortedEntry(this.historyCache, full);
        if (this.historyNames) namedPaths([full], this.historyNames);
        this.notifyGit();
        return true;
      }).catch((err) => {
        console.error('Orbit Split View: could not write the history', err); new Notice(getT().historyWriteFailed);
        this.historyFolder = this.historyCache = null; this.historyGeneration++; return false;
      });
      const ok = await this.historyWrite;
      if (ok) this.notifyHistoryViews();
      return ok ? full : null;
    },

    async onHistoryRaw(p) {
      const now = Date.now();
      if (this.ownHistoryDirs?.get(p) > now) return;
      if (this.ownHistoryWrites?.get(p) > now) {
        try { const st = await this.app.vault?.adapter?.stat?.(p), exp = this.historyTails?.get(p); if (!st || (Number.isFinite(st.size) && Number.isFinite(exp) && st.size <= exp)) return; } catch {}
      }
      this.historyChanged?.();
    },

    async appendHistory(p, lines) {
      const { adapter } = this.app.vault, tails = (this.historyTails ??= new Map()), own = (this.ownHistoryWrites ??= new Map()), dir = parentOf(p);
      if (this.historyFolder !== dir) {
        const dirs = (this.ownHistoryDirs ??= new Map()), until = Date.now() + OWN_MS;
        for (let c = dir; c; c = parentOf(c)) dirs.set(c, until);
        for (let i = 1, ps = dir.split('/'); i <= ps.length; i++) { const e = ps.slice(0, i).join('/'); if (!(await adapter.exists(e))) await adapter.mkdir(e); }
        this.historyFolder = dir;
      }
      const stat = await adapter.stat(p), size = Number.isFinite(stat?.size) ? stat.size : 0;
      let sep = '';
      if (stat && size !== tails.get(p)) { const prev = await adapter.read(p); sep = prev && !prev.endsWith('\n') ? '\n' : ''; }
      const text = `${sep}${lines.join('\n')}\n`;
      tails.set(p, size + utf8(text)); own.set(p, Date.now() + OWN_MS);
      try { await adapter.append(p, text); } catch (err) { tails.delete(p); throw err; }
      own.set(p, Date.now() + OWN_MS);
    },

    async historyFiles() {
      const { adapter } = this.app.vault, list = async (p) => ((await adapter.exists(p)) ? adapter.list(p) : { files: [], folders: [] });
      const fs = [...(await list(HISTORY_DIR)).files];
      if (this.historyStore) for (const m of (await list(`${this.historyStore}/${this.historyPlace()}`)).folders ?? []) fs.push(...(await list(m)).files);
      return fs.filter((p) => p.endsWith('.jsonl'));
    },

    async hasHistory() { try { return (await this.historyFiles()).length > 0; } catch { return false; } },
    loadHistory() { return this.historyCache ? Promise.resolve(this.historyCache) : (this.historyLoading ??= readHistory(this, this.historyGeneration).finally(() => { this.historyLoading = null; })); },
    forgetHistory() { this.historyCache = null; this.historyGeneration++; this.notifyHistoryViews(); },

    async tidyHistory() {
      try {
        await this.timed('history.tidy', async () => {
          await this.historyWrite;
          const since = keptSince(new Date(), this.suite?.historyKeepMonths?.() ?? HISTORY_KEEP_MONTHS);
          if (this.app.loadLocalStorage?.(PRUNED_KEY) !== since) { await this.pruneHistory(since); this.app.saveLocalStorage?.(PRUNED_KEY, since); }
          await this.markMoved(); await this.loadHistory();
        });
      } catch (err) { this.fail('history.tidy', 'could not tidy the history', err, undefined, 'warn'); }
    },

    async pruneHistory(since = keptSince(new Date(), this.suite?.historyKeepMonths?.() ?? HISTORY_KEEP_MONTHS)) {
      const { adapter } = this.app.vault;
      const own = (await this.historyFiles()).map((p) => ({ path: p, ...historyFileInfo(p) })).filter((f) => f.device === this.deviceId), old = own.filter((f) => f.month < since);
      if (!old.length) return;
      const named = [];
      for (const f of old) named.push(...parseHistory(await adapter.read(f.path)).filter((e) => e.type === 'snapshot' && e.name));
      const newest = own.filter((f) => f.month >= since && (!this.historyStore || this.isHistoryPath(f.path))).sort((a, b) => a.month.localeCompare(b.month)).pop()?.path
        ?? historyFile({ time: new Date().toISOString(), device: this.deviceId }, this.historyStore, this.historyPlace());
      if (named.length) await this.appendHistory(newest, named.map((e) => JSON.stringify(e)));
      for (const f of old) await adapter.remove(f.path);
      this.historyCache = null;
      this.report('info', 'history.pruned', undefined, { files: old.length, snapshots: named.length });
    },

    async undo(entry) {
      const all = await readyHistory(this);
      if (!all) return;
      const t = getT(), plan = planRevert([...entriesNewerThan(all, entry), entry], new Set([entry.id]), this.currentState(), { device: this.deviceId });
      if (!planOk(plan) || !(await this.applyPlan(plan, { type: 'undo', undoes: entry.id }))) return;
      new Notice(`${t.undid(describeEntry(entry, new Map(all.map((i) => [i.id, i])), this.deviceId))}${plan.skipped.length ? `\n${t.skipped(formatList(plan.skipped.map((i) => i.path), 5))}` : ''}`, 8e3);
    },

    async undoLast() {
      const all = await readyHistory(this);
      if (!all) return;
      const undone = undoneIds(all), entry = all.find((i) => i.device === this.deviceId && UNDOABLE.has(i.type) && !undone.has(i.id) && canUndo(this, i));
      if (!entry) new Notice(getT().nothingToUndo); else await this.undo(entry);
    },

    async restore(entry) {
      const all = await readyHistory(this);
      if (!all) return;
      const t = getT(), newer = entriesNewerThan(all, entry);
      if (!canRestore(entry) || newer.some((i) => !actionableEntry(i))) { new Notice(t.historyBlocked); return; }
      const cur = this.currentState(), snap = entry.type === 'snapshot';
      const plan = snap ? planSnapshot(entry, movesOf(newer), cur, { device: this.deviceId })
        : planRevert([...newer, entry], new Set([...newer, entry].map((i) => i.id)), cur, { device: this.deviceId, force: true });
      if (!planOk(plan)) return;
      const notes = plan.changes.filter((c) => c.kind === 'property').length;
      const items = [
        ...(plan.ops?.length ? [t.confirmPaths(plan.ops.length)] : []),
        ...(plan.changes.some((c) => c.kind === 'vault') ? [t.confirmVault] : []),
        ...(plan.changes.some((c) => c.kind === 'device') ? [t.confirmDevice] : []),
        ...(notes ? [t.confirmNotes(notes)] : []),
      ];
      const tm = formatTime(entry.time);
      const lines = [snap ? t.confirmSnapshot(tm, entry.name ?? null) : t.confirmBefore(tm), ...(plan.skipped.length ? [t.confirmSkipped(plan.skipped.length)] : []), t.confirmUndo];
      new ConfirmModal(this.app, {
        title: t.confirmTitle, lines, items, confirm: t.restore.replace(/…$/, ''),
        onConfirm: async () => { if (await this.applyPlan(plan, snap ? { type: 'restore', snapshot: entry.id } : { type: 'restore', before: entry.id })) new Notice(t.restored); },
      }).open();
    },

    async applyPlan(plan, entry) {
      const t = getT();
      if (plan.blocked) { new Notice(t.historyBlocked); return false; }
      if (plan.changes.some((i) => i.kind === 'vault' || i.kind === 'device') && !this.mayWriteRules()) { this.noticeRefusal('protected'); return false; }
      return this.exclusive(async () => {
        await this.vaultWrite; await this.loadVaultRules();
        const cur = this.currentState(), applied = [];
        const badOp = (plan.ops ?? []).some((op) => (checkOp(applied, op, (p) => this.kindAt(p)) ? true : (applied.push(op), false)));
        if (plan.changes.some((i) => !sameValue(i.before, i.kind === 'vault' ? cur.vault : i.kind === 'device' ? cur.device : cur.property(i.path))) || badOp) { new Notice(t.stalePlan); return false; }
        const ch = this.beginChange(), noteItems = [], rules = { vault: false, device: false };
        for (const i of plan.changes) {
          if (i.kind === 'vault') { this.vaultText = i.after ?? ''; rules.vault = true; }
          else if (i.kind === 'device') { this.settings.rules = cleanLines(i.after); rules.device = true; }
          else if (i.kind === 'property') { const f = this.vaultItem(i.path); if (f && isNote(f)) noteItems.push({ file: f, after: i.after, before: i.before }); }
        }
        const hadRules = rules.vault || rules.device;
        if (hadRules) this.saveRuleChanges(ch, { ...rules, allowMerge: false });
        await runBounded(noteItems, BULK_CONCURRENCY, (i) => this.writeProperty(i.file, i.after, { change: ch, expected: i.before }));
        if (!hadRules && noteItems.length) this.relist(noteItems.map((i) => i.file));
        if (plan.ops?.length) {
          const { kept } = await this.applyOps(plan.ops, ch);
          if (kept.length) new Notice(t.keptFolders(formatList(kept, 5)), 8e3);
          await this.relinkMoves(ch.paths);
        }
        const rec = await this.endChange(ch, entry);
        return !ch.failed && (this.settings.history ? Boolean(rec) : true);
      });
    },

    promptSnapshot() { if (!this.settings.history) new Notice(getT().historyOff); else new SnapshotModal(this.app, (n) => this.saveSnapshot(n)).open(); },

    async saveSnapshot(name) {
      if (!this.settings.history) { new Notice(getT().historyOff); return false; }
      await Promise.all([...this.writes.values(), this.vaultWrite, this.settingsWrite]);
      const saved = await this.record({ type: 'snapshot', ...(name ? { name } : {}), state: this.captureState() });
      if (saved) new Notice(getT().savedSplit);
      return Boolean(saved);
    },

    renderEntries(add, shown, all) {
      const t = getT(), byId = new Map(all.map((e) => [e.id, e])), undone = undoneIds(all);
      for (const e of shown) {
        const actor = this.suite?.entryActorName?.(e) || t.device(e.device);
        const info = [formatTime(e.time), e.device === this.deviceId ? `${actor} (${t.thisDevice})` : actor, ...(undone.has(e.id) ? [t.undone] : [])];
        const s = add((r) => r.setName(actionableEntry(e) ? describeEntry(e, byId, this.deviceId) : t.entry.unknown).setDesc(info.join(' · ')));
        s.settingEl.addClass('split-explorer-entry');
        if (canUndo(this, e) && !undone.has(e.id)) {
          const r = e.type === 'undo';
          s.addButton((b) => { b.setButtonText(r ? t.redo : t.undo).setDisabled(!this.settings.history).onClick(() => this.undo(e)); setTooltip?.(b.buttonEl, r ? t.redoTip : t.undoTip); });
        }
        if (canRestore(e)) s.addButton((b) => { b.setButtonText(t.restore).setDisabled(!this.settings.history).onClick(() => this.restore(e)); setTooltip?.(b.buttonEl, e.type === 'snapshot' ? t.restoreSnapshotTip : t.restoreTip); });
      }
    },

    nudgeGit() { if (!this.suite?.syncsGit?.()) nudgeGitPlugin(this.app); },
    gitState() { return this.app.plugins?.getPlugin?.(GIT_PLUGIN) ? 'on' : this.app.plugins?.manifests?.[GIT_PLUGIN] ? 'off' : 'missing'; },
    async hasUnionLine() { try { const a = this.app.vault.adapter; return (await a.exists(GIT_ATTRIBUTES)) && splitText(await a.read(GIT_ATTRIBUTES)).some((l) => /^\s*\/?\.split-explorer\s+(?:.*\s)?merge=union(?:\s|$)/.test(l)); } catch { return false; } },

    async addUnionLine() {
      const { adapter } = this.app.vault;
      try {
        if (await this.hasUnionLine()) return;
        const text = (await adapter.exists(GIT_ATTRIBUTES)) ? await adapter.read(GIT_ATTRIBUTES) : '', ls = splitText(text);
        ls.push('# Orbit Split View: keep the rule lines from both sides when two devices change them.', UNION_LINE);
        await adapter.write(GIT_ATTRIBUTES, joinText(ls, text));
        this.notifyGit();
      } catch (err) { console.error('Orbit Split View: could not update .gitattributes', err); new Notice(getT().unionFailed); }
    },
  };
};
