'use strict';

let AbstractInputSuggest, PluginSettingTab, Setting, SettingGroup, debounce, normalizePath;
try {
  ({ AbstractInputSuggest, PluginSettingTab, Setting, SettingGroup, debounce, normalizePath } = require('obsidian'));
} catch {}

const { AGENT, HUMAN, HISTORY_DIR, TRASH_DIR, RECENT_CHANGES } = require('./constants');
const { DEFAULTS, VAULT_EXAMPLES, DEVICE_EXAMPLES, SWITCHER_EXAMPLES, parseExtensions, isHiddenPath } = require('./settings');
const { T, isChinese } = require('./strings');
const { ruleLinesOf, protectedPath } = require('./rules');
const { isRoot } = require('./frontmatter');
const { HistoryModal, PathSuggest } = require('./modals');

function settingGroup(containerEl, heading, cls = null) {
  if (typeof SettingGroup === 'function') {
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
  const parent = cls ? containerEl.createDiv({ cls }) : containerEl;
  new Setting(parent).setName(heading).setHeading();
  return (build) => {
    const setting = new Setting(parent);
    build(setting);
    return setting;
  };
}

// Below a setting's explanation: its default value, given as `value` text or as `codes`,
// then examples folded away, each a pattern or value with what it does.
function addHelp(el, { value = '', codes = null, examples = [], open = false }) {
  const line = el.createDiv({ cls: 'split-explorer-default' });
  line.appendText(T.defaultIs);
  if (codes) {
    codes.forEach((code, index) => {
      if (index) line.appendText(' ');
      line.createEl('code', { text: code });
    });
  } else line.appendText(value);
  if (examples.length === 0) return;
  const details = el.createEl('details', { cls: 'split-explorer-help' });
  details.open = open;
  details.createEl('summary', { text: T.examples });
  const table = details.createEl('table');
  for (const [example, meaning] of examples) {
    const row = table.createEl('tr');
    row.createEl('td').createEl('code', { text: example });
    row.createEl('td', { text: meaning });
  }
}

const BaseSettingTab = typeof PluginSettingTab === 'function' ? PluginSettingTab : class {};

class SplitExplorerSettingTab extends BaseSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.icon = 'rows-2';
    this.drafts = {};  // unfinished text survives redraws and changes that arrive from other devices
    this.saves = new Set();
  }

  // A status card and the core features first; then classification, hidden items and history; the language last.
  display() {
    const { containerEl } = this;
    const scroll = containerEl.scrollTop;
    this.cancelSaves(true);
    containerEl.empty();
    containerEl.addClass('split-explorer-settings');
    this.renderStatus(containerEl);
    this.renderCore(containerEl);
    if (this.plugin.isPanes()) this.renderSwitch(containerEl);
    this.renderClassification(containerEl);
    this.renderHidden(containerEl);
    this.renderHistory(containerEl);
    this.renderLanguage(containerEl);
    containerEl.scrollTop = scroll;
  }

  hide() {
    this.cancelSaves(true);
    this.plugin.historyViews.delete(this.redrawRecent);
    super.hide?.();
  }

  // Whether the split is on, where the Agent section is, and what each section lists.
  renderStatus(containerEl) {
    const { plugin } = this;
    const card = containerEl.createDiv({ cls: 'split-explorer-status' });
    const head = card.createDiv({ cls: 'split-explorer-status-head' });
    head.createSpan({ cls: plugin.splitActive ? 'split-explorer-status-dot is-on' : 'split-explorer-status-dot' });
    head.createSpan({ text: !plugin.splitActive ? T.statusOff : plugin.isPanes() ? T.statusSwitch : T.statusOn(T.place[plugin.settings.position]) });
    const counts = plugin.sectionCounts();
    const stats = card.createDiv({ cls: 'split-explorer-stats' });
    const stat = (value, label) => {
      const tile = stats.createDiv({ cls: 'split-explorer-stat' });
      tile.createDiv({ cls: 'split-explorer-stat-value', text: value.toLocaleString() });
      tile.createDiv({ cls: 'split-explorer-stat-label', text: label });
    };
    if (plugin.splitActive) {
      stat(counts[AGENT], T.statAgent);
      stat(counts[HUMAN], T.statHuman);
      const kinds = plugin.kindCounts();
      if (kinds.record) stat(kinds.record, T.statRecords);
      if (kinds.audit) stat(kinds.audit, T.statAudits);
    }
    if (plugin.hiddenSupported) stat(counts.hidden, T.statHidden);
    if (!stats.hasChildNodes()) stats.remove();
    card.createDiv({ cls: 'split-explorer-small', text: T.intro });
  }

  // The switches that change what the explorer shows, set apart from the advanced settings.
  renderCore(containerEl) {
    const { plugin } = this;
    const add = settingGroup(containerEl, T.groupCore, 'split-explorer-core');
    add((setting) => setting
      .setName(T.split)
      .setDesc(T.splitDesc)
      .addToggle((toggle) => toggle.setValue(plugin.splitActive).onChange(async (value) => {
        if (plugin.isPanes()) await plugin.setSplitOff(!value);
        else if (value) await plugin.showAgentSection(true);
        else plugin.hideAgentSection();
        this.display();
      })));
    add((setting) => setting
      .setName(T.layout)
      .setDesc(T.layoutDesc)
      .addDropdown((dropdown) => dropdown
        .addOptions(T.layoutChoice)
        .setValue(plugin.settings.layout)
        .onChange(async (value) => {
          await plugin.updateSettings({ layout: value });
          this.display();
        })));
    add((setting) => setting
      .setName(T.newestFirst)
      .setDesc(T.newestFirstDesc)
      .addToggle((toggle) => toggle.setValue(plugin.settings.newestFirst).onChange((value) => plugin.updateSettings({ newestFirst: value }))));
    add((setting) => {
      setting.setName(T.hiddenExtensions).setDesc(T.hiddenExtensionsDesc);
      addHelp(setting.descEl, { value: T.defaultEmpty });
      const save = this.deferSave((value) => plugin.updateSettings({ hiddenExtensions: parseExtensions(value) }), 500);
      setting.addText((text) => text.setPlaceholder('json').setValue(plugin.settings.hiddenExtensions.join(' ')).onChange(save));
    });
    add((setting) => {
      setting.setName(T.showHidden).setDesc(plugin.hiddenSupported ? T.showHiddenDesc : T.hiddenUnsupported);
      if (!plugin.hiddenSupported) return;
      setting.addDropdown((dropdown) => dropdown
        .addOptions(T.hiddenSectionChoice)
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
    });
    add((setting) => setting
      .setName(T.history)
      .setDesc(T.historyDesc)
      .addToggle((toggle) => toggle.setValue(plugin.settings.history).onChange(async (value) => {
        await plugin.updateSettings({ history: value });
        this.display();
      })));
    if (plugin.isPanes()) return;
    add((setting) => setting
      .setName(T.labels)
      .setDesc(T.labelsDesc)
      .addToggle((toggle) => toggle.setValue(plugin.settings.labels).onChange((value) => plugin.updateSettings({ labels: value }))));
    add((setting) => setting
      .setName(T.position)
      .setDesc(T.positionDesc)
      .addDropdown((dropdown) => dropdown
        .addOptions(T.positionChoice)
        .setValue(plugin.settings.position)
        .onChange(async (value) => {
          await plugin.updateSettings({ position: value });
          await plugin.placeAgentSection();
          this.display();
        })));
  }

  // The folders of the panes, in the Panes layout.
  renderSwitch(containerEl) {
    const { plugin } = this;
    const add = settingGroup(containerEl, T.groupSwitch);
    add((setting) => {
      setting.setName(T.switcher).setDesc(T.switcherDesc).setClass('split-explorer-rules');
      addHelp(setting.descEl, { value: T.defaultEmpty, examples: [...T.switcherExamples, ...SWITCHER_EXAMPLES] });
      this.draftArea(setting, 'switcher', plugin.settings.switcher, 8);
    });
  }

  // The property and the rules that decide where items are listed, and a check for any path.
  renderClassification(containerEl) {
    const { plugin } = this;
    const add = settingGroup(containerEl, T.groupClassify);
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(T.classifyIntro);
    });
    add((setting) => {
      setting.setName(T.property);
      // Drawn again in place after a save, so that the text box keeps its focus.
      const help = setting.descEl.createDiv();
      const draw = () => {
        const open = help.querySelector('details')?.open ?? false;
        help.empty();
        help.createDiv({ text: T.propertyDesc(plugin.settings.property) });
        addHelp(help, { codes: [DEFAULTS.property], examples: T.propertyExamples(plugin.settings.property), open });
      };
      draw();
      const save = this.deferSave(async (value) => {
        await plugin.updateSettings({ property: value.trim() || DEFAULTS.property });
        draw();
      }, 500);
      setting.addText((text) => text.setPlaceholder(DEFAULTS.property).setValue(plugin.settings.property).onChange(save));
    });
    add((setting) => {
      setting.setName(T.moves).setDesc(T.movesDesc);
      addHelp(setting.descEl, { value: T.movesChoice[DEFAULTS.moves], examples: T.movesExamples });
      setting.addDropdown((dropdown) => dropdown
        .addOptions(T.movesChoice)
        .setValue(plugin.settings.moves)
        .onChange((value) => plugin.updateSettings({ moves: value })));
    });
    add((setting) => {
      setting.setName(T.archive).setDesc(T.archiveDesc);
      addHelp(setting.descEl, { codes: [DEFAULTS.archive], examples: T.archiveExamples });
      const save = this.deferSave((value) => plugin.updateSettings({ archive: value }), 500);
      setting.addText((text) => text.setPlaceholder(DEFAULTS.archive).setValue(plugin.settings.archive).onChange(save));
    });

    add((setting) => {
      setting.setName(T.vaultRules).setDesc(T.vaultRulesDesc).setClass('split-explorer-rules');
      addHelp(setting.descEl, { value: T.defaultNoFile, examples: VAULT_EXAMPLES.map((index) => T.patterns[index]) });
      this.draftArea(setting, 'vault', plugin.vaultText, 8);
      const status = setting.controlEl.createDiv({ cls: 'split-explorer-rule-status' });
      if (plugin.vaultConflict) {
        status.addClass('split-explorer-warning');
        status.setText(T.conflict);
        setting.addButton((button) => button.setButtonText(T.resolve).setWarning().onClick(async () => {
          await plugin.resolveConflict();
          this.display();
        }));
      } else {
        status.setText(plugin.vaultText === null ? T.vaultNone : T.vaultCount(ruleLinesOf(plugin.vaultText).filter((line) => !line.startsWith('#')).length));
      }
    });

    add((setting) => {
      setting.setName(T.rules).setDesc(T.rulesDesc).setClass('split-explorer-rules');
      addHelp(setting.descEl, { codes: DEFAULTS.rules, examples: DEVICE_EXAMPLES.map((index) => T.patterns[index]) });
      this.draftArea(setting, 'device', plugin.settings.rules, 6);
    });
    const count = plugin.settings.rules.filter((line) => !line.startsWith('#')).length;
    if (count > 0) {
      add((setting) => setting
        .setName(T.shareName)
        .setDesc(T.shareDesc(count))
        .addButton((button) => button.setButtonText(T.share).onClick(async () => {
          await plugin.shareDeviceRules();
          this.display();
        })));
    }

    add((setting) => {
      setting.setName(T.check).setDesc(T.checkDesc);
      const result = setting.descEl.createDiv({ cls: 'split-explorer-check-result' });
      const check = (path) => result.setText(path.trim() ? this.explainPath(path.trim()) : '');
      setting.addText((text) => {
        text.setPlaceholder(T.checkPlaceholder).onChange(check);
        if (typeof AbstractInputSuggest === 'function') new PathSuggest(this.app, text.inputEl, check);
      });
    });
  }

  // Why an item is listed where it is, or for a hidden item outside the vault, why it is not shown.
  explainPath(path) {
    const { plugin } = this;
    const clean = normalizePath(path.replace(/\/+$/, ''));
    const item = plugin.vaultItem(clean);
    if (!item) {
      if (!isHiddenPath(clean)) return T.explain.missing;
      if (!plugin.hiddenSupported) return T.hiddenUnsupported;
      const visibility = plugin.hiddenVisibility(clean);
      if (visibility.by === 'protected') return T.explain.protected;
      if (visibility.by === 'line') return T.explain.hiddenLine(visibility.rule.text);
      if (visibility.by === 'off') return T.explain.hiddenOff;
      return T.explain.missing;
    }
    const reason = plugin.classifier.explain(item);
    const section = T.section[reason.section];
    const where = (rule) => T.where[rule.source] ?? T.where.device;
    const record = this.explainKind(item, where);
    const join = (text) => (record ? `${text}${isChinese() ? '' : ' '}${record}` : text);
    switch (reason.by) {
      case 'pending': return join(T.explain.pending(section));
      case 'property': return join(T.explain.property(section, plugin.settings.property, reason.value));
      case 'rule': return join(T.explain.rule(section, reason.rule.text, where(reason.rule), reason.rule.line));
      case 'folder': return join(T.explain.folder(section, reason.folder, reason.rule.text, where(reason.rule), reason.rule.line));
      case 'hidden': return join(reason.folder ? T.explain.hiddenFolder(section, reason.folder) : T.explain.hidden(section));
      case 'store': return join(reason.folder ? T.explain.storeFolder(section, reason.folder) : T.explain.store(section));
      default: {
        const listed = plugin.listedHidden(item.path);
        return join(listed ? T.explain.listed(section, listed) : T.explain.default);
      }
    }
  }

  // Whether an item is a record or an audit, and the line that decides it, or null when no such line is involved.
  explainKind(item, where) {
    const reason = this.plugin.classifier.explainKind(item);
    if (reason.only) return T.explain.kindOnly;
    if (reason.tag) return T.explain.kindTag(reason.kind, reason.tag);
    if (!reason.rule) return null;
    const { text, line } = reason.rule;
    if (reason.kind) return reason.folder ? T.explain.kindFolder(reason.kind, reason.folder, text, where(reason.rule), line) : T.explain.kind(reason.kind, text, where(reason.rule), line);
    return reason.folder ? T.explain.ordinaryFolder(reason.folder, text, where(reason.rule), line) : T.explain.ordinary(text, where(reason.rule), line);
  }

  // This device's exceptions to Show hidden items: a choice per hidden folder at the vault
  // root, and pattern lines for anything deeper.
  renderHidden(containerEl) {
    const { plugin } = this;
    const add = settingGroup(containerEl, T.groupHidden);
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(plugin.hiddenSupported ? T.hiddenIntro : T.hiddenUnsupported);
      if (plugin.hiddenSupported) {
        setting.descEl.createDiv({ cls: 'split-explorer-small', text: T.hiddenProtected(plugin.app.vault.configDir || '.obsidian') });
      }
    });
    if (!plugin.hiddenSupported) return;
    // The folders are read from disk, so their rows arrive later, in this row's place.
    const anchor = add((setting) => setting.settingEl.addClass('split-explorer-text'));
    plugin.hiddenRootFolders().then((names) => {
      if (!anchor.settingEl.isConnected) return;
      const insert = (build) => anchor.settingEl.before(add(build).settingEl);
      const configDir = plugin.app.vault.configDir;
      const never = (name) => {
        const lower = name.toLowerCase();
        if (lower === configDir?.toLowerCase()) return T.hiddenConfig;
        if (lower === HISTORY_DIR) return T.hiddenHistory;
        if (lower === TRASH_DIR) return T.hiddenTrash;
        if (lower === '.git') return T.hiddenGit;
        return protectedPath(name, configDir) ? T.explain.protected : null;
      };
      // Default names what the folder gets without an exception: Show hidden items decides.
      const options = {
        default: T.hiddenDefaultChoice[plugin.settings.showHidden ? plugin.settings.hiddenSection : 'hidden'],
        [AGENT]: T.hiddenChoice[AGENT],
        [HUMAN]: T.hiddenChoice[HUMAN],
        hidden: T.hiddenChoice.hidden,
      };
      for (const name of names) {
        if (never(name)) {
          insert((setting) => setting.setName(name).setDesc(never(name)).setDisabled(true));
          continue;
        }
        insert((setting) => setting
          .setName(name)
          .addDropdown((dropdown) => dropdown
            .addOptions(options)
            .setValue(plugin.hiddenChoice(name))
            .onChange(async (choice) => {
              await plugin.setHiddenFolder(name, choice);
              this.display();
            })));
      }
      if (names.some((name) => !never(name))) anchor.settingEl.remove();
      else anchor.setDesc(T.hiddenNone);
    });
    add((setting) => {
      setting.setName(T.hiddenList).setDesc(T.hiddenListDesc).setClass('split-explorer-rules');
      addHelp(setting.descEl, { value: T.defaultEmpty, examples: T.hiddenListExamples });
      this.draftArea(setting, 'hidden', plugin.settings.hidden, 4);
    });
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(T.hiddenNote);
    });
  }

  // Tools for the change history; the switch that keeps it is among the core features.
  renderHistory(containerEl) {
    const { plugin } = this;
    const add = settingGroup(containerEl, T.groupHistory);
    add((setting) => {
      setting.settingEl.addClass('split-explorer-text');
      setting.setDesc(T.historyIntro);
      if (!plugin.settings.history) setting.descEl.createDiv({ cls: 'split-explorer-warning', text: T.historyOffNote });
    });
    add((setting) => setting
      .setName(T.historyOpen)
      .setDesc(T.historyOpenDesc)
      .addButton((button) => button.setButtonText(T.show).onClick(() => new HistoryModal(this.app, plugin).open())));
    add((setting) => setting
      .setName(T.saveSplit)
      .setDesc(T.saveSplitDesc)
      .addButton((button) => button.setButtonText(T.save).setDisabled(!plugin.settings.history).onClick(() => plugin.promptSnapshot())));

    // The latest changes, in a group of their own that redraws when the history changes.
    const recentEl = containerEl.createDiv({ cls: 'split-explorer-recent' });
    plugin.historyViews.delete(this.redrawRecent);
    this.redrawRecent = () => this.renderRecent(recentEl);
    plugin.historyViews.add(this.redrawRecent);
    this.renderRecent(recentEl);
  }

  async renderRecent(recentEl) {
    const { plugin } = this;
    const entries = await plugin.loadHistory();
    if (!recentEl.isConnected) return;
    recentEl.empty();
    const listed = entries.filter((entry) => entry.type !== 'rename');
    const add = settingGroup(recentEl, T.recent);
    if (plugin.historyReadFailed) add((setting) => setting.setDesc(T.historyBlocked));
    else if (listed.length === 0) add((setting) => setting.setDesc(T.recentNone));
    else plugin.renderEntries(add, listed.slice(0, RECENT_CHANGES), entries);
  }

  // The interface language, in a small row at the end of the page: Orbit Personal's while it runs, else this plugin's.
  renderLanguage(containerEl) {
    const footer = containerEl.createDiv({ cls: 'split-explorer-footer' });
    const service = this.plugin.recordLanguage?.();
    new Setting(footer).setName(T.language).setDesc(service ? T.languageService(T.languageChoice[service]) : T.languageDesc)
      .addDropdown((dropdown) => dropdown.addOptions(T.languageChoice).setValue(service ?? this.plugin.settings.language)
        .setDisabled(Boolean(service))
        .onChange(async (value) => {
          await this.plugin.updateSettings({ language: value });
          this.display();
        }));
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
    const text = (value) => Array.isArray(value) ? value.join('\n') : value ?? '';
    let saveButton, discardButton;
    setting.descEl.createDiv({ cls: 'split-explorer-rule-status', text: T.draftHelp });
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
      button.setButtonText(T.save).setCta().setDisabled(!this.drafts[scope]).onClick(async () => {
        const draft = this.drafts[scope];
        if (!draft) return;
        button.setDisabled(true);
        let saved;
        if (scope === 'hidden') {
          saved = await this.plugin.saveHiddenEdit(draft.value, draft.before);
        } else if (scope === 'switcher') {
          saved = await this.plugin.saveSwitcherEdit(draft.value, draft.before);
        } else saved = await this.plugin.saveRulesEdit(scope, draft.value, draft.before);
        if (saved && this.drafts[scope] === draft) delete this.drafts[scope];
        this.display();
      });
    });
    setting.addButton((button) => {
      discardButton = button;
      button.setButtonText(T.discard).setDisabled(!this.drafts[scope]).onClick(() => {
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
