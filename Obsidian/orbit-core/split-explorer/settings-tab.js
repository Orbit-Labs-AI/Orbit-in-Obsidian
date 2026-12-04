'use strict';

const { PluginSettingTab, Setting, SettingGroup, debounce, normalizePath } = require('obsidian');
const { AGENT, HISTORY_DIR, HUMAN, RECENT_CHANGES, TRASH_DIR } = require('./constants');
const { protectedPath } = require('./hidden');
const { ruleLinesOf } = require('./rules');
const { CORE_DEFAULTS, CORE_SWITCHER_EXAMPLES, DEVICE_EXAMPLES, VAULT_EXAMPLES, errorInfo, isHiddenPath, parseExtensions } = require('./settings-core');
const { STRINGS, getT } = require('./strings-core');
const { HistoryModal, PathSuggest, hasListedEntries, loadingKit } = require('./modals');

function settingGroup(el, heading, cls = null) {
  const g = new SettingGroup(el).setHeading(heading);
  if (cls) (typeof g.addClass === 'function' ? g.addClass(cls) : g.groupEl?.addClass?.(cls));
  return (fn) => { let s; g.addSetting((x) => { s = x; fn(x); }); return s; };
}

const settled = new WeakMap();
function busyAction(p, btn, task, done) {
  const run = loadingKit().runBusy(btn?.buttonEl, task);
  return settled.get(run) ?? (settled.set(run, run.catch((e) => { console.error('Orbit Split View: settings action failed', e); p?.report?.('warn', 'settings.action', undefined, { error: errorInfo(e) }); }).finally(done)), settled.get(run));
}

function addHelp(el, { value = '', codes = null, examples = [], open = false }) {
  const t = getT(), line = el.createDiv({ cls: 'split-explorer-default' });
  line.appendText(t.defaultIs);
  if (codes) codes.forEach((c, i) => { if (i) line.appendText(' '); line.createEl('code', { text: c }); });
  else line.appendText(value);
  if (!examples.length) return;
  const d = el.createEl('details', { cls: 'split-explorer-help' });
  d.open = open; d.createEl('summary', { text: t.examples });
  const tbl = d.createEl('table');
  for (const [ex, mean] of examples) { const tr = tbl.createEl('tr'); tr.createEl('td').createEl('code', { text: ex }); tr.createEl('td', { text: mean }); }
}

class SplitExplorerSettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; this.icon = 'rows-2'; this.drafts = {}; this.saves = new Set(); this.recentLoad = this.recentSurface = null; }
  defaults() { return this.plugin?.defaults?.() ?? CORE_DEFAULTS; }
  markShared(s, ...k) { return this.plugin?.suite?.markSetting?.(s, this.policy, ...k) ?? s; }
  deferSave(cb, ms) { const fn = debounce(cb, ms, true); this.saves.add(fn); return fn; }
  cancelSaves(flush = false) { for (const fn of this.saves) { if (flush) fn.run?.(); fn.cancel?.(); } this.saves.clear(); }
  stopRecent() { this.recentLoad?.destroy(); this.recentSurface?.destroy(); this.recentLoad = this.recentSurface = null; }

  display() {
    const el = this.containerEl, top = el.scrollTop, p = this.plugin;
    this.cancelSaves(true); this.stopRecent(); el.empty(); el.addClass('split-explorer-settings');
    this.policy = p?.suite?.policyState?.() ?? null;
    this.renderStatus(el); this.renderCore(el);
    if (p.isPanes()) this.renderSwitch(el);
    this.renderClassification(el); this.renderHidden(el); this.renderHistory(el);
    if (p.suite?.showGitSettings?.() !== false) this.renderGit(el);
    this.renderLanguage(el);
    el.scrollTop = top;
  }

  hide() { this.cancelSaves(true); this.stopRecent(); this.plugin.historyViews.delete(this.redrawRecent); this.plugin.settleGit?.(); super.hide?.(); }

  renderStatus(el) {
    const t = getT(), p = this.plugin, card = el.createDiv({ cls: 'split-explorer-status' }), head = card.createDiv({ cls: 'split-explorer-status-head' });
    head.createSpan({ cls: p.splitActive ? 'split-explorer-status-dot is-on' : 'split-explorer-status-dot' });
    head.createSpan({ text: !p.splitActive ? t.statusOff : p.isPanes() ? t.statusSwitch : t.statusOn(t.place[p.settings.position]) });
    const c = p.sectionCounts(), stats = card.createDiv({ cls: 'split-explorer-stats' });
    const stat = (v, lbl) => { const d = stats.createDiv({ cls: 'split-explorer-stat' }); d.createDiv({ cls: 'split-explorer-stat-value', text: v.toLocaleString() }); d.createDiv({ cls: 'split-explorer-stat-label', text: lbl }); };
    if (p.splitActive) { stat(c[AGENT], t.statAgent); stat(c[HUMAN], t.statHuman); const k = p.kindCounts(); if (k.record) stat(k.record, t.statRecords); if (k.audit) stat(k.audit, t.statAudits); }
    if (p.hiddenSupported) stat(c.hidden, t.statHidden);
    if (!stats.hasChildNodes()) stats.remove();
    card.createDiv({ cls: 'split-explorer-small', text: t.intro });
    p.suite?.renderStatusNote?.(card, this.policy);
  }

  renderCore(el) {
    const t = getT(), p = this.plugin, cfg = p.settings, add = settingGroup(el, t.groupCore, 'split-explorer-core');
    const upd = (k, draw) => async (v) => { await p.updateSettings({ [k]: v }); if (draw) this.display(); };
    const row = (n, d, fn, ...k) => add((s) => { s.setName(n).setDesc(d); fn(s); if (k.length) this.markShared(s, ...k); });
    row(t.split, t.splitDesc, (s) => s.addToggle((c) => c.setValue(p.splitActive).onChange(async (v) => { if (p.isPanes()) await p.setSplitOff(!v); else if (v) await p.showAgentSection(true); else p.hideAgentSection(); this.display(); })));
    row(t.layout, t.layoutDesc, (s) => s.addDropdown((d) => d.addOptions(t.layoutChoice).setValue(cfg.layout).onChange(upd('layout', true))), 'layout');
    row(t.newestFirst, t.newestFirstDesc, (s) => s.addToggle((c) => c.setValue(cfg.newestFirst).onChange(upd('newestFirst'))), 'newestFirst');
    row(t.hiddenExtensions, t.hiddenExtensionsDesc, (s) => { addHelp(s.descEl, { value: t.defaultEmpty }); s.addText((x) => x.setPlaceholder('json').setValue(cfg.hiddenExtensions.join(' ')).onChange(this.deferSave((v) => p.updateSettings({ hiddenExtensions: parseExtensions(v) }), 500))); }, 'hiddenExtensions');
    row(t.showHidden, p.hiddenSupported ? t.showHiddenDesc : t.hiddenUnsupported, (s) => {
      if (!p.hiddenSupported) return;
      s.addDropdown((d) => d.addOptions(t.hiddenSectionChoice).setValue(cfg.hiddenSection).setDisabled(!cfg.showHidden).onChange(upd('hiddenSection', true)));
      s.addToggle((c) => c.setValue(cfg.showHidden).onChange(upd('showHidden', true)));
    }, ...(p.hiddenSupported ? ['showHidden', 'hiddenSection'] : []));
    row(t.history, t.historyDesc, (s) => s.addToggle((c) => c.setValue(cfg.history).onChange(upd('history', true))));
    if (p.isPanes()) return;
    row(t.labels, t.labelsDesc, (s) => s.addToggle((c) => c.setValue(cfg.labels).onChange(upd('labels'))), 'labels');
    row(t.position, t.positionDesc, (s) => s.addDropdown((d) => d.addOptions(t.positionChoice).setValue(cfg.position).onChange(async (v) => { await p.updateSettings({ position: v }); await p.placeAgentSection(); this.display(); })), 'position');
  }

  renderSwitch(el) {
    const t = getT(), p = this.plugin, add = settingGroup(el, t.groupSwitch);
    add((s) => {
      s.setName(t.switcher).setDesc(t.switcherDesc).setClass('split-explorer-rules');
      addHelp(s.descEl, { value: t.defaultEmpty, examples: [...t.switcherExamples, ...(p.suite?.switcherExamples?.() ?? CORE_SWITCHER_EXAMPLES)] });
      this.draftArea(s, 'switcher', p.settings.switcher, 8);
      this.markShared(s, 'switcher');
    });
    p.suite?.renderSwitchExtras?.(add, (s, ...k) => this.markShared(s, ...k), this.deferSave.bind(this));
  }

  renderClassification(el) {
    const t = getT(), p = this.plugin, cfg = p.settings, defs = this.defaults(), add = settingGroup(el, t.groupClassify);
    add((s) => s.setDesc(t.classifyIntro).settingEl.addClass('split-explorer-text'));
    add((s) => {
      s.setName(t.property);
      const help = s.descEl.createDiv();
      const draw = () => { const open = help.querySelector('details')?.open ?? false; help.empty(); help.createDiv({ text: t.propertyDesc(cfg.property) }); addHelp(help, { codes: [defs.property], examples: t.propertyExamples(cfg.property), open }); };
      draw();
      s.addText((x) => x.setPlaceholder(defs.property).setValue(cfg.property).onChange(this.deferSave(async (v) => { await p.updateSettings({ property: v.trim() || defs.property }); draw(); }, 500)));
      this.markShared(s, 'property');
    });
    add((s) => { s.setName(t.moves).setDesc(t.movesDesc); addHelp(s.descEl, { value: t.movesChoice[defs.moves], examples: t.movesExamples }); s.addDropdown((d) => d.addOptions(t.movesChoice).setValue(cfg.moves).onChange((v) => p.updateSettings({ moves: v }))); this.markShared(s, 'moves'); });
    add((s) => { s.setName(t.archive).setDesc(t.archiveDesc); addHelp(s.descEl, { codes: [defs.archive], examples: t.archiveExamples }); s.addText((x) => x.setPlaceholder(defs.archive).setValue(cfg.archive).onChange(this.deferSave((v) => p.updateSettings({ archive: v }), 500))); this.markShared(s, 'archive'); });
    add((s) => {
      s.setName(t.vaultRules).setDesc(t.vaultRulesDesc).setClass('split-explorer-rules');
      addHelp(s.descEl, { value: t.defaultNoFile, examples: VAULT_EXAMPLES.map((i) => t.patterns[i]) });
      this.draftArea(s, 'vault', p.vaultText, 8);
      const st = s.controlEl.createDiv({ cls: 'split-explorer-rule-status' });
      if (p.vaultConflict) { st.addClass('split-explorer-warning'); st.setText(t.conflict); s.addButton((b) => b.setButtonText(t.resolve).setWarning().onClick(() => busyAction(p, b, () => p.resolveConflict(), () => this.display()))); }
      else st.setText(p.vaultText === null ? t.vaultNone : t.vaultCount(ruleLinesOf(p.vaultText).filter((l) => l[0] !== '#').length));
    });
    add((s) => { s.setName(t.rules).setDesc(t.rulesDesc).setClass('split-explorer-rules'); addHelp(s.descEl, { codes: defs.rules, examples: DEVICE_EXAMPLES.map((i) => t.patterns[i]) }); this.draftArea(s, 'device', cfg.rules, 6); this.markShared(s, 'rules'); });
    const n = cfg.rules.filter((l) => l[0] !== '#').length;
    if (n) add((s) => this.markShared(s.setName(t.shareName).setDesc(t.shareDesc(n)).addButton((b) => b.setButtonText(t.share).onClick(() => busyAction(p, b, () => p.shareDeviceRules(), () => this.display()))), 'rules'));
    add((s) => {
      s.setName(t.check).setDesc(t.checkDesc);
      const out = s.descEl.createDiv({ cls: 'split-explorer-check-result' }), chk = (v) => out.setText(v.trim() ? this.explainPath(v.trim()) : '');
      s.addText((x) => { x.setPlaceholder(t.checkPlaceholder).onChange(chk); new PathSuggest(this.app, x.inputEl, chk); });
    });
  }

  explainPath(raw) {
    const t = getT(), e = t.explain, p = this.plugin, clean = normalizePath(raw.replace(/\/+$/, '')), item = p.vaultItem(clean);
    if (!item) {
      if (!isHiddenPath(clean)) return e.missing;
      if (!p.hiddenSupported) return t.hiddenUnsupported;
      const v = p.hiddenVisibility(clean);
      return v.by === 'protected' ? e.protected : v.by === 'line' ? e.hiddenLine(v.rule.text) : v.by === 'off' ? e.hiddenOff : e.missing;
    }
    const r = p.classifier.explain(item), s = t.section[r.section], wh = (rl) => t.where[rl.source] ?? t.where.device;
    const kr = p.classifier.explainKind(item);
    const rec = kr.only ? e.kindOnly : kr.tag ? e.kindTag(kr.kind, kr.tag) : kr.type ? (kr.kind ? e.kindType(kr.kind, kr.type) : e.ordinaryType(kr.type))
      : !kr.rule ? null : kr.kind ? (kr.folder ? e.kindFolder(kr.kind, kr.folder, kr.rule.text, wh(kr.rule), kr.rule.line) : e.kind(kr.kind, kr.rule.text, wh(kr.rule), kr.rule.line))
        : (kr.folder ? e.ordinaryFolder(kr.folder, kr.rule.text, wh(kr.rule), kr.rule.line) : e.ordinary(kr.rule.text, wh(kr.rule), kr.rule.line));
    const base = {
      pending: () => e.pending(s), property: () => e.property(s, p.settings.property, r.value),
      rule: () => e.rule(s, r.rule.text, wh(r.rule), r.rule.line), folder: () => e.folder(s, r.folder, r.rule.text, wh(r.rule), r.rule.line),
      hidden: () => (r.folder ? e.hiddenFolder(s, r.folder) : e.hidden(s)), store: () => (r.folder ? e.storeFolder(s, r.folder) : e.store(s)),
    }[r.by]?.() ?? ((l) => (l ? e.listed(s, l) : e.default))(p.listedHidden(item.path));
    return rec ? `${base}${t === STRINGS.zh ? '' : ' '}${rec}` : base;
  }

  renderHidden(el) {
    const t = getT(), p = this.plugin, add = settingGroup(el, t.groupHidden);
    add((s) => { s.settingEl.addClass('split-explorer-text'); s.setDesc(p.hiddenSupported ? t.hiddenIntro : t.hiddenUnsupported); if (p.hiddenSupported) s.descEl.createDiv({ cls: 'split-explorer-small', text: t.hiddenProtected(p.app.vault.configDir || '.obsidian') }); });
    if (!p.hiddenSupported) return;
    const anchor = add((s) => s.settingEl.addClass('split-explorer-text'));
    p.hiddenRootFolders().then((names) => {
      if (!anchor.settingEl.isConnected) return;
      const cfg = p.app.vault.configDir;
      const never = (n) => { const l = n.toLowerCase(); return l === cfg?.toLowerCase() ? t.hiddenConfig : l === HISTORY_DIR ? t.hiddenHistory : l === TRASH_DIR ? t.hiddenTrash : l === '.git' ? t.hiddenGit : protectedPath(n, cfg) ? t.explain.protected : null; };
      const opts = { default: t.hiddenDefaultChoice[p.settings.showHidden ? p.settings.hiddenSection : 'hidden'], [AGENT]: t.hiddenChoice[AGENT], [HUMAN]: t.hiddenChoice[HUMAN], hidden: t.hiddenChoice.hidden };
      for (const n of names) {
        const msg = never(n);
        anchor.settingEl.before(add((s) => (msg ? s.setName(n).setDesc(msg).setDisabled(true)
          : this.markShared(s.setName(n).addDropdown((d) => d.addOptions(opts).setValue(p.hiddenChoice(n)).onChange(async (c) => { await p.setHiddenFolder(n, c); this.display(); })), 'hidden'))).settingEl);
      }
      if (names.some((n) => !never(n))) anchor.settingEl.remove(); else anchor.setDesc(t.hiddenNone);
    });
    add((s) => { s.setName(t.hiddenList).setDesc(t.hiddenListDesc).setClass('split-explorer-rules'); addHelp(s.descEl, { value: t.defaultEmpty, examples: t.hiddenListExamples }); this.draftArea(s, 'hidden', p.settings.hidden, 4); this.markShared(s, 'hidden'); });
    add((s) => s.setDesc(t.hiddenNote).settingEl.addClass('split-explorer-text'));
  }

  renderHistory(el) {
    const t = getT(), p = this.plugin, add = settingGroup(el, t.groupHistory);
    add((s) => { s.settingEl.addClass('split-explorer-text'); s.setDesc(t.historyIntro); if (!p.settings.history) s.descEl.createDiv({ cls: 'split-explorer-warning', text: t.historyOffNote }); });
    p.suite?.renderHistoryActor?.(add, this.deferSave.bind(this));
    add((s) => s.setName(t.historyOpen).setDesc(t.historyOpenDesc).addButton((b) => b.setButtonText(t.show).onClick(() => new HistoryModal(this.app, p).open())));
    add((s) => s.setName(t.saveSplit).setDesc(t.saveSplitDesc).addButton((b) => b.setButtonText(t.save).setDisabled(!p.settings.history).onClick(() => p.promptSnapshot())));
    const recentEl = el.createDiv({ cls: 'split-explorer-recent' });
    p.historyViews.delete(this.redrawRecent);
    this.redrawRecent = () => this.recentLoad?.request(() => p.loadHistory(), { quiet: true });
    p.historyViews.add(this.redrawRecent);
    const { createLoadState, loadSurface } = loadingKit();
    this.stopRecent();
    const s = (this.recentSurface = loadSurface(recentEl, { skeleton: { shape: 'rows', count: RECENT_CHANGES }, render: (c, es) => this.drawRecent(c, es), renderEmpty: (b) => this.drawRecent(b, []), label: t.recent }));
    this.recentLoad = createLoadState({ isEmpty: (e) => !hasListedEntries(e), onChange: (snap) => s.update(snap) });
    this.recentLoad.request(() => p.loadHistory());
  }

  drawRecent(c, es) {
    const t = getT(), p = this.plugin, listed = es.filter((e) => e.type !== 'rename');
    c.empty();
    const grp = settingGroup(c, t.recent);
    if (p.historyReadFailed) grp((s) => s.setDesc(t.historyBlocked));
    else if (!listed.length) grp((s) => s.setDesc(t.recentNone));
    else p.renderEntries(grp, listed.slice(0, RECENT_CHANGES), es);
  }

  renderGit(el) {
    const t = getT(), p = this.plugin, add = settingGroup(el, t.groupGit), st = p.gitState();
    add((s) => s.setDesc(st === 'on' ? t.gitOn : st === 'off' ? t.gitOff : t.gitMissing).settingEl.addClass('split-explorer-text'));
    const u = add((s) => s.setName(t.union).setDesc(t.unionDesc));
    p.hasUnionLine().then((ok) => {
      if (!u.controlEl?.isConnected) return;
      if (ok) u.controlEl.createDiv({ cls: 'split-explorer-rule-status', text: t.unionDone });
      else u.addButton((b) => b.setButtonText(t.unionAdd).onClick(() => busyAction(p, b, () => p.addUnionLine(), () => this.display())));
    });
  }

  renderLanguage(el) {
    const t = getT(), f = el.createDiv({ cls: 'split-explorer-footer' });
    if (this.plugin.suite?.renderLanguageSetting?.(f, Setting, (s, ...k) => this.markShared(s, ...k), () => this.display())) return;
    this.markShared(new Setting(f).setName(t.language).setDesc(t.languageDesc).addDropdown((d) => d.addOptions(t.languageChoice).setValue(this.plugin.settings.language).onChange(async (v) => { await this.plugin.updateSettings({ language: v }); this.display(); })), 'language');
  }

  async saveDraft(scope, draft) {
    const p = this.plugin;
    const ok = scope === 'hidden' ? await p.saveHiddenEdit(draft.value, draft.before) : scope === 'switcher' ? await p.saveSwitcherEdit(draft.value, draft.before) : await p.saveRulesEdit(scope, draft.value, draft.before);
    if (ok && this.drafts[scope] === draft) delete this.drafts[scope];
    return ok;
  }

  draftArea(s, scope, cur, rows) {
    const t = getT();
    let saveB, discB;
    s.descEl.createDiv({ cls: 'split-explorer-rule-status', text: t.draftHelp });
    s.addTextArea((a) => {
      a.setValue(this.drafts[scope]?.value ?? (Array.isArray(cur) ? cur.join('\n') : cur ?? '')).onChange((v) => { this.drafts[scope] = { value: v, before: this.drafts[scope] ? this.drafts[scope].before : cur }; saveB?.setDisabled(false); discB?.setDisabled(false); });
      a.inputEl.rows = rows; a.inputEl.spellcheck = false;
    });
    s.addButton((b) => { saveB = b; b.setButtonText(t.save).setCta().setDisabled(!this.drafts[scope]).onClick(() => (this.drafts[scope] ? busyAction(this.plugin, b, () => this.saveDraft(scope, this.drafts[scope]), () => this.display()) : undefined)); });
    s.addButton((b) => { discB = b; b.setButtonText(t.discard).setDisabled(!this.drafts[scope]).onClick(() => { delete this.drafts[scope]; this.display(); }); });
  }
}

module.exports = { settingGroup, addHelp, SplitExplorerSettingTab };
