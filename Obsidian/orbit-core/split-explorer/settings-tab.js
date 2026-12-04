'use strict';

const {
  PluginSettingTab,
  Setting,
  SettingGroup,
  debounce,
  normalizePath,
} = require('obsidian');
const {
  AGENT,
  HISTORY_DIR,
  HUMAN,
  RECENT_CHANGES,
  TRASH_DIR,
} = require('./constants');
const { protectedPath } = require('./hidden');
const { ruleLinesOf } = require('./rules');
const {
  CORE_DEFAULTS,
  CORE_SWITCHER_EXAMPLES,
  DEVICE_EXAMPLES,
  VAULT_EXAMPLES,
  errorInfo,
  isHiddenPath,
  parseExtensions,
} = require('./settings-core');
const { STRINGS, getT } = require('./strings-core');
const { HistoryModal, PathSuggest, hasListedEntries, loadingKit } = require('./modals');

function settingGroup(containerEl, heading, cls = null) {
  const group = new SettingGroup(containerEl).setHeading(heading);
  if (cls) {
    if (typeof group.addClass === 'function') group.addClass(cls);
    else group.groupEl?.addClass?.(cls);
  }
  return (build) => {
    let added;
    group.addSetting((setting) => {
      added = setting;
      build(setting);
    });
    return added;
  };
}

const settledActions = new WeakMap();

function busyAction(plugin, button, task, settle) {
  const { runBusy } = loadingKit();
  const running = runBusy(button?.buttonEl, task);
  if (!settledActions.has(running)) {
    settledActions.set(running, running
      .catch((error) => {
        console.error('Orbit Split View: a settings action failed', error);
        plugin?.report?.('warn', 'settings.action', undefined, { error: errorInfo(error) });
      })
      .finally(settle));
  }
  return settledActions.get(running);
}

function addHelp(el, { value = '', codes = null, examples = [], open = false }) {
  const t = getT();
  const line = el.createDiv({ cls: 'split-explorer-default' });
  line.appendText(t.defaultIs);
  if (codes) {
    codes.forEach((code, index) => {
      if (index) line.appendText(' ');
      line.createEl('code', { text: code });
    });
  } else line.appendText(value);
  if (examples.length === 0) return;
  const details = el.createEl('details', { cls: 'split-explorer-help' });
  details.open = open;
  details.createEl('summary', { text: t.examples });
  const table = details.createEl('table');
  for (const [example, meaning] of examples) {
    const row = table.createEl('tr');
    row.createEl('td').createEl('code', { text: example });
    row.createEl('td', { text: meaning });
  }
}

class SplitExplorerSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.icon = 'rows-2';
    this.drafts = {};
    this.saves = new Set();
    this.recentLoad = null;
    this.recentSurface = null;
  }

  defaults() {
    return this.plugin?.defaults?.() ?? CORE_DEFAULTS;
  }

  markShared(setting, ...keys) {
    return this.plugin?.suite?.markSetting?.(setting, this.policy, ...keys) ?? setting;
  }

  display() {
    const { containerEl } = this;
    const scroll = containerEl.scrollTop;
    this.cancelSaves(true);
    this.stopRecent();
    containerEl.empty();
    containerEl.addClass('split-explorer-settings');
    this.policy = this.plugin?.suite?.policyState?.() ?? null;
    this.renderStatus(containerEl);
    this.renderCore(containerEl);
    if (this.plugin.isPanes()) this.renderSwitch(containerEl);
    this.renderClassification(containerEl);
    this.renderHidden(containerEl);
    this.renderHistory(containerEl);
    if (this.plugin.suite?.showGitSettings?.() !== false) this.renderGit(containerEl);
    this.renderLanguage(containerEl);
    containerEl.scrollTop = scroll;
  }

  hide() {
    this.cancelSaves(true);
    this.stopRecent();
    this.plugin.historyViews.delete(this.redrawRecent);
    this.plugin.settleGit?.();
    super.hide?.();
  }

  renderStatus(containerEl) {
    const t = getT();
    const { plugin } = this;
    const card = containerEl.createDiv({ cls: 'split-explorer-status' });
    const head = card.createDiv({ cls: 'split-explorer-status-head' });
    head.createSpan({ cls: plugin.splitActive ? 'split-explorer-status-dot is-on' : 'split-explorer-status-dot' });
    head.createSpan({ text: !plugin.splitActive ? t.statusOff : plugin.isPanes() ? t.statusSwitch : t.statusOn(t.place[plugin.settings.position]) });
    const counts = plugin.sectionCounts();
    const stats = card.createDiv({ cls: 'split-explorer-stats' });
    const stat = (value, label) => {
      const tile = stats.createDiv({ cls: 'split-explorer-stat' });
      tile.createDiv({ cls: 'split-explorer-stat-value', text: value.toLocaleString() });
      tile.createDiv({ cls: 'split-explorer-stat-label', text: label });
    };
    if (plugin.splitActive) {
      stat(counts[AGENT], t.statAgent);
      stat(counts[HUMAN], t.statHuman);
      const kinds = plugin.kindCounts();
      if (kinds.record) stat(kinds.record, t.statRecords);
      if (kinds.audit) stat(kinds.audit, t.statAudits);
    }
    if (plugin.hiddenSupported) stat(counts.hidden, t.statHidden);
    if (!stats.hasChildNodes()) stats.remove();
    card.createDiv({ cls: 'split-explorer-small', text: t.intro });
    plugin.suite?.renderStatusNote?.(card, this.policy);
  }

  renderCore(containerEl) {
    const t = getT();
    const { plugin } = this;
    const add = settingGroup(containerEl, t.groupCore, 'split-explorer-core');
    add((setting) => setting
      .setName(t.split)
      .setDesc(t.splitDesc)
      .addToggle((toggle) => toggle.setValue(plugin.splitActive).onChange(async (value) => {
        if (plugin.isPanes()) await plugin.setSplitOff(!value);
        else if (value) await plugin.showAgentSection(true);
        else plugin.hideAgentSection();
        this.display();
      })));
    add((setting) => this.markShared(setting
      .setName(t.layout)
      .setDesc(t.layoutDesc)
      .addDropdown((dropdown) => dropdown
        .addOptions(t.layoutChoice)
        .setValue(plugin.settings.layout)
        .onChange(async (value) => {
          await plugin.updateSettings({ layout: value });
          this.display();
        })), 'layout'));
    add((setting) => this.markShared(setting
      .setName(t.newestFirst)
      .setDesc(t.newestFirstDesc)
      .addToggle((toggle) => toggle.setValue(plugin.settings.newestFirst).onChange((value) => plugin.updateSettings({ newestFirst: value }))), 'newestFirst'));
    add((setting) => {
      setting.setName(t.hiddenExtensions).setDesc(t.hiddenExtensionsDesc);
      addHelp(setting.descEl, { value: t.defaultEmpty });
      const save = this.deferSave((value) => plugin.updateSettings({ hiddenExtensions: parseExtensions(value) }), 500);
      setting.addText((text) => text.setPlaceholder('json').setValue(plugin.settings.hiddenExtensions.join(' ')).onChange(save));
      this.markShared(setting, 'hiddenExtensions');
    });
    add((setting) => {
      setting.setName(t.showHidden).setDesc(plugin.hiddenSupported ? t.showHiddenDesc : t.hiddenUnsupported);
      if (!plugin.hiddenSupported) return;
      setting.addDropdown((dropdown) => dropdown
        .addOptions(t.hiddenSectionChoice)
        .setValue(plugin.settings.hiddenSection)
        .setDisabled(!plugin.settings.showHidden)
        .onChange(async (value) => {
          await plugin.updateSettings({ hiddenSection: value });
          this.display();
        }));
      setting.addToggle((toggle) => toggle.setValue(plugin.settings.showHidden).onChange(async (value) => {
        await plugin.updateSettings({ showHidden: value });
        this.display();
      }));
      this.markShared(setting, 'showHidden', 'hiddenSection');
    });
    add((setting) => setting
      .setName(t.history)
      .setDesc(t.historyDesc)
      .addToggle((toggle) => toggle.setValue(plugin.settings.history).onChange(async (value) => {
        await plugin.updateSettings({ history: value });
        this.display();
      })));
    if (plugin.isPanes()) return;
    add((setting) => this.markShared(setting
      .setName(t.labels)
      .setDesc(t.labelsDesc)
      .addToggle((toggle) => toggle.setValue(plugin.settings.labels).onChange((value) => plugin.updateSettings({ labels: value }))), 'labels'));
    add((setting) => this.markShared(setting
      .setName(t.position)
      .setDesc(t.positionDesc)
      .addDropdown((dropdown) => dropdown
        .addOptions(t.positionChoice)
        .setValue(plugin.settings.position)
        .onChange(async (value) => {
          await plugin.updateSettings({ position: value });
          await plugin.placeAgentSection();
          this.display();
        })), 'position'));
  }

  renderSwitch(containerEl) {
    const t = getT();
    const { plugin } = this;
    const add = settingGroup(containerEl, t.groupSwitch);
    add((setting) => {
      setting.setName(t.switcher).setDesc(t.switcherDesc).setClass('split-explorer-rules');
      const extraExamples = plugin.suite?.switcherExamples?.() ?? CORE_SWITCHER_EXAMPLES;
      addHelp(setting.descEl, { value: t.defaultEmpty, examples: [...t.switcherExamples, ...extraExamples] });
      this.draftArea(setting, 'switcher', plugin.settings.switcher, 8);
      this.markShared(setting, 'switcher');
    });
    plugin.suite?.renderSwitchExtras?.(
      add,
      (setting, ...keys) => this.markShared(setting, ...keys),
      this.deferSave.bind(this),
    );
  }

  renderClassification(containerEl) {
    const t = getT();
    const { plugin } = this;
    const defs = this.defaults();
    const add = settingGroup(containerEl, t.groupClassify);
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(t.classifyIntro);
    });
    add((setting) => {
      setting.setName(t.property);
      const help = setting.descEl.createDiv();
      const draw = () => {
        const open = help.querySelector('details')?.open ?? false;
        help.empty();
        help.createDiv({ text: t.propertyDesc(plugin.settings.property) });
        addHelp(help, { codes: [defs.property], examples: t.propertyExamples(plugin.settings.property), open });
      };
      draw();
      const save = this.deferSave(async (value) => {
        await plugin.updateSettings({ property: value.trim() || defs.property });
        draw();
      }, 500);
      setting.addText((text) => text.setPlaceholder(defs.property).setValue(plugin.settings.property).onChange(save));
      this.markShared(setting, 'property');
    });
    add((setting) => {
      setting.setName(t.moves).setDesc(t.movesDesc);
      addHelp(setting.descEl, { value: t.movesChoice[defs.moves], examples: t.movesExamples });
      setting.addDropdown((dropdown) => dropdown
        .addOptions(t.movesChoice)
        .setValue(plugin.settings.moves)
        .onChange((value) => plugin.updateSettings({ moves: value })));
      this.markShared(setting, 'moves');
    });
    add((setting) => {
      setting.setName(t.archive).setDesc(t.archiveDesc);
      addHelp(setting.descEl, { codes: [defs.archive], examples: t.archiveExamples });
      const save = this.deferSave((value) => plugin.updateSettings({ archive: value }), 500);
      setting.addText((text) => text.setPlaceholder(defs.archive).setValue(plugin.settings.archive).onChange(save));
      this.markShared(setting, 'archive');
    });

    add((setting) => {
      setting.setName(t.vaultRules).setDesc(t.vaultRulesDesc).setClass('split-explorer-rules');
      addHelp(setting.descEl, { value: t.defaultNoFile, examples: VAULT_EXAMPLES.map((index) => t.patterns[index]) });
      this.draftArea(setting, 'vault', plugin.vaultText, 8);
      const status = setting.controlEl.createDiv({ cls: 'split-explorer-rule-status' });
      if (plugin.vaultConflict) {
        status.addClass('split-explorer-warning');
        status.setText(t.conflict);
        setting.addButton((button) => button.setButtonText(t.resolve).setWarning()
          .onClick(() => busyAction(plugin, button, () => plugin.resolveConflict(), () => this.display())));
      } else {
        status.setText(plugin.vaultText === null ? t.vaultNone : t.vaultCount(ruleLinesOf(plugin.vaultText).filter((line) => !line.startsWith('#')).length));
      }
    });

    add((setting) => {
      setting.setName(t.rules).setDesc(t.rulesDesc).setClass('split-explorer-rules');
      addHelp(setting.descEl, { codes: defs.rules, examples: DEVICE_EXAMPLES.map((index) => t.patterns[index]) });
      this.draftArea(setting, 'device', plugin.settings.rules, 6);
      this.markShared(setting, 'rules');
    });
    const count = plugin.settings.rules.filter((line) => !line.startsWith('#')).length;
    if (count > 0) {
      add((setting) => this.markShared(setting
        .setName(t.shareName)
        .setDesc(t.shareDesc(count))
        .addButton((button) => button.setButtonText(t.share)
          .onClick(() => busyAction(plugin, button, () => plugin.shareDeviceRules(), () => this.display()))), 'rules'));
    }

    add((setting) => {
      setting.setName(t.check).setDesc(t.checkDesc);
      const result = setting.descEl.createDiv({ cls: 'split-explorer-check-result' });
      const check = (path) => result.setText(path.trim() ? this.explainPath(path.trim()) : '');
      setting.addText((text) => {
        text.setPlaceholder(t.checkPlaceholder).onChange(check);
        new PathSuggest(this.app, text.inputEl, check);
      });
    });
  }

  explainPath(path) {
    const t = getT();
    const { plugin } = this;
    const clean = normalizePath(path.replace(/\/+$/, ''));
    const item = plugin.vaultItem(clean);
    if (!item) {
      if (!isHiddenPath(clean)) return t.explain.missing;
      if (!plugin.hiddenSupported) return t.hiddenUnsupported;
      const visibility = plugin.hiddenVisibility(clean);
      if (visibility.by === 'protected') return t.explain.protected;
      if (visibility.by === 'line') return t.explain.hiddenLine(visibility.rule.text);
      if (visibility.by === 'off') return t.explain.hiddenOff;
      return t.explain.missing;
    }
    const reason = plugin.classifier.explain(item);
    const section = t.section[reason.section];
    const where = (rule) => t.where[rule.source] ?? t.where.device;
    const record = this.explainKind(item, where);
    const join = (text) => (record ? `${text}${t === STRINGS.zh ? '' : ' '}${record}` : text);
    switch (reason.by) {
      case 'pending': return join(t.explain.pending(section));
      case 'property': return join(t.explain.property(section, plugin.settings.property, reason.value));
      case 'rule': return join(t.explain.rule(section, reason.rule.text, where(reason.rule), reason.rule.line));
      case 'folder': return join(t.explain.folder(section, reason.folder, reason.rule.text, where(reason.rule), reason.rule.line));
      case 'hidden': return join(reason.folder ? t.explain.hiddenFolder(section, reason.folder) : t.explain.hidden(section));
      case 'store': return join(reason.folder ? t.explain.storeFolder(section, reason.folder) : t.explain.store(section));
      default: {
        const listed = plugin.listedHidden(item.path);
        return join(listed ? t.explain.listed(section, listed) : t.explain.default);
      }
    }
  }

  explainKind(item, where) {
    const t = getT();
    const reason = this.plugin.classifier.explainKind(item);
    if (reason.only) return t.explain.kindOnly;
    if (reason.tag) return t.explain.kindTag(reason.kind, reason.tag);
    if (reason.type) return reason.kind ? t.explain.kindType(reason.kind, reason.type) : t.explain.ordinaryType(reason.type);
    if (!reason.rule) return null;
    const { text, line } = reason.rule;
    if (reason.kind) return reason.folder ? t.explain.kindFolder(reason.kind, reason.folder, text, where(reason.rule), line) : t.explain.kind(reason.kind, text, where(reason.rule), line);
    return reason.folder ? t.explain.ordinaryFolder(reason.folder, text, where(reason.rule), line) : t.explain.ordinary(text, where(reason.rule), line);
  }

  renderHidden(containerEl) {
    const t = getT();
    const { plugin } = this;
    const add = settingGroup(containerEl, t.groupHidden);
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(plugin.hiddenSupported ? t.hiddenIntro : t.hiddenUnsupported);
      if (plugin.hiddenSupported) {
        setting.descEl.createDiv({ cls: 'split-explorer-small', text: t.hiddenProtected(plugin.app.vault.configDir || '.obsidian') });
      }
    });
    if (!plugin.hiddenSupported) return;
    const anchor = add((setting) => setting.settingEl.addClass('split-explorer-text'));
    plugin.hiddenRootFolders().then((names) => {
      if (!anchor.settingEl.isConnected) return;
      const insert = (build) => anchor.settingEl.before(add(build).settingEl);
      const configDir = plugin.app.vault.configDir;
      const never = (name) => {
        const lower = name.toLowerCase();
        if (lower === configDir?.toLowerCase()) return t.hiddenConfig;
        if (lower === HISTORY_DIR) return t.hiddenHistory;
        if (lower === TRASH_DIR) return t.hiddenTrash;
        if (lower === '.git') return t.hiddenGit;
        return protectedPath(name, configDir) ? t.explain.protected : null;
      };
      const options = {
        default: t.hiddenDefaultChoice[plugin.settings.showHidden ? plugin.settings.hiddenSection : 'hidden'],
        [AGENT]: t.hiddenChoice[AGENT],
        [HUMAN]: t.hiddenChoice[HUMAN],
        hidden: t.hiddenChoice.hidden,
      };
      for (const name of names) {
        if (never(name)) {
          insert((setting) => setting.setName(name).setDesc(never(name)).setDisabled(true));
          continue;
        }
        insert((setting) => this.markShared(setting
          .setName(name)
          .addDropdown((dropdown) => dropdown
            .addOptions(options)
            .setValue(plugin.hiddenChoice(name))
            .onChange(async (choice) => {
              await plugin.setHiddenFolder(name, choice);
              this.display();
            })), 'hidden'));
      }
      if (names.some((name) => !never(name))) anchor.settingEl.remove();
      else anchor.setDesc(t.hiddenNone);
    });
    add((setting) => {
      setting.setName(t.hiddenList).setDesc(t.hiddenListDesc).setClass('split-explorer-rules');
      addHelp(setting.descEl, { value: t.defaultEmpty, examples: t.hiddenListExamples });
      this.draftArea(setting, 'hidden', plugin.settings.hidden, 4);
      this.markShared(setting, 'hidden');
    });
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(t.hiddenNote);
    });
  }

  renderHistory(containerEl) {
    const t = getT();
    const { plugin } = this;
    const add = settingGroup(containerEl, t.groupHistory);
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(t.historyIntro);
      if (!plugin.settings.history) setting.descEl.createDiv({ cls: 'split-explorer-warning', text: t.historyOffNote });
    });
    plugin.suite?.renderHistoryActor?.(add, this.deferSave.bind(this));
    add((setting) => setting
      .setName(t.historyOpen)
      .setDesc(t.historyOpenDesc)
      .addButton((button) => button.setButtonText(t.show).onClick(() => new HistoryModal(this.app, plugin).open())));
    add((setting) => setting
      .setName(t.saveSplit)
      .setDesc(t.saveSplitDesc)
      .addButton((button) => button.setButtonText(t.save).setDisabled(!plugin.settings.history).onClick(() => plugin.promptSnapshot())));

    const recentEl = containerEl.createDiv({ cls: 'split-explorer-recent' });
    plugin.historyViews.delete(this.redrawRecent);
    this.redrawRecent = () => this.recentLoad?.request(() => plugin.loadHistory(), { quiet: true });
    plugin.historyViews.add(this.redrawRecent);
    this.renderRecent(recentEl);
  }

  renderRecent(recentEl) {
    const { createLoadState, loadSurface } = loadingKit();
    this.stopRecent();
    const surface = loadSurface(recentEl, {
      skeleton: { shape: 'rows', count: RECENT_CHANGES },
      render: (content, entries) => this.drawRecent(content, entries),
      renderEmpty: (box) => this.drawRecent(box, []),
      label: getT().recent,
    });
    this.recentSurface = surface;
    this.recentLoad = createLoadState({ isEmpty: (entries) => !hasListedEntries(entries), onChange: (snapshot) => surface.update(snapshot) });
    this.recentLoad.request(() => this.plugin.loadHistory());
  }

  drawRecent(content, entries) {
    const t = getT();
    const { plugin } = this;
    content.empty();
    const listed = entries.filter((entry) => entry.type !== 'rename');
    const add = settingGroup(content, t.recent);
    if (plugin.historyReadFailed) add((setting) => setting.setDesc(t.historyBlocked));
    else if (listed.length === 0) add((setting) => setting.setDesc(t.recentNone));
    else plugin.renderEntries(add, listed.slice(0, RECENT_CHANGES), entries);
  }

  stopRecent() {
    this.recentLoad?.destroy();
    this.recentSurface?.destroy();
    this.recentLoad = null;
    this.recentSurface = null;
  }

  renderGit(containerEl) {
    const t = getT();
    const { plugin } = this;
    const add = settingGroup(containerEl, t.groupGit);
    const state = plugin.gitState();
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(state === 'on' ? t.gitOn : state === 'off' ? t.gitOff : t.gitMissing);
    });
    const union = add((setting) => setting.setName(t.union).setDesc(t.unionDesc));
    plugin.hasUnionLine().then((present) => {
      if (present) {
        union.controlEl.createDiv({ cls: 'split-explorer-rule-status', text: t.unionDone });
        return;
      }
      union.addButton((button) => button.setButtonText(t.unionAdd)
        .onClick(() => busyAction(plugin, button, () => plugin.addUnionLine(), () => this.display())));
    });
  }

  renderLanguage(containerEl) {
    const t = getT();
    const footer = containerEl.createDiv({ cls: 'split-explorer-footer' });
    if (this.plugin.suite?.renderLanguageSetting?.(footer, Setting, (s, ...k) => this.markShared(s, ...k), () => this.display())) {
      return;
    }
    const setting = new Setting(footer).setName(t.language).setDesc(t.languageDesc)
      .addDropdown((dropdown) => dropdown.addOptions(t.languageChoice).setValue(this.plugin.settings.language)
        .onChange(async (value) => {
          await this.plugin.updateSettings({ language: value });
          this.display();
        }));
    this.markShared(setting, 'language');
  }

  async saveDraft(scope, draft) {
    let saved;
    if (scope === 'hidden') saved = await this.plugin.saveHiddenEdit(draft.value, draft.before);
    else if (scope === 'switcher') saved = await this.plugin.saveSwitcherEdit(draft.value, draft.before);
    else saved = await this.plugin.saveRulesEdit(scope, draft.value, draft.before);
    if (saved && this.drafts[scope] === draft) delete this.drafts[scope];
    return saved;
  }

  deferSave(callback, delay) {
    const save = debounce(callback, delay, true);
    this.saves.add(save);
    return save;
  }

  cancelSaves(flush = false) {
    for (const save of this.saves) {
      if (flush) save.run?.();
      save.cancel?.();
    }
    this.saves.clear();
  }

  draftArea(setting, scope, current, rows) {
    const t = getT();
    const text = (value) => Array.isArray(value) ? value.join('\n') : value ?? '';
    let saveButton, discardButton;
    setting.descEl.createDiv({ cls: 'split-explorer-rule-status', text: t.draftHelp });
    setting.addTextArea((area) => {
      area.setValue(this.drafts[scope]?.value ?? text(current)).onChange((value) => {
        const before = this.drafts[scope] ? this.drafts[scope].before : current;
        this.drafts[scope] = { value, before };
        saveButton?.setDisabled(false);
        discardButton?.setDisabled(false);
      });
      area.inputEl.rows = rows;
      area.inputEl.spellcheck = false;
    });
    setting.addButton((button) => {
      saveButton = button;
      button.setButtonText(t.save).setCta().setDisabled(!this.drafts[scope]).onClick(() => {
        const draft = this.drafts[scope];
        if (!draft) return undefined;
        return busyAction(this.plugin, button, () => this.saveDraft(scope, draft), () => this.display());
      });
    });
    setting.addButton((button) => {
      discardButton = button;
      button.setButtonText(t.discard).setDisabled(!this.drafts[scope]).onClick(() => {
        delete this.drafts[scope];
        this.display();
      });
    });
  }
}

module.exports = {
  settingGroup,
  addHelp,
  SplitExplorerSettingTab,
};
