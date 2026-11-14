'use strict';

const {
  AbstractInputSuggest,
  ItemView,
  Modal,
  Setting,
  TFolder,
} = require('obsidian');
const { AGENT, HISTORY_PAGE, ICONS } = require('./constants');
const { isRoot } = require('./classifier');
const { getT } = require('./strings-core');

// Shown in place of the Agent section when the core Files plugin is off.
class UnavailableView extends ItemView {
  constructor(leaf, type = 'split-explorer-agent') {
    super(leaf);
    this.type = type;
  }

  getViewType() { return this.type; }
  getDisplayText() { return getT().section[AGENT]; }
  getIcon() { return ICONS[AGENT]; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.createDiv({ cls: 'split-explorer-unavailable', text: getT().coreDisabled });
  }
}

// Asks before a restore, listing what it changes.
class ConfirmModal extends Modal {
  constructor(app, options) {
    super(app);
    this.options = options;
  }

  onOpen() {
    const t = getT();
    const { title, lines, items = [], confirm, onConfirm } = this.options;
    this.titleEl.setText(title);
    for (const line of lines.slice(0, 1)) this.contentEl.createEl('p', { text: line });
    if (items.length) {
      this.contentEl.createEl('p', { text: t.confirmChanges });
      const list = this.contentEl.createEl('ul');
      for (const item of items) list.createEl('li', { text: item });
    }
    for (const line of lines.slice(1)) this.contentEl.createEl('p', { cls: 'setting-item-description', text: line });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(t.cancel).onClick(() => this.close()))
      .addButton((button) => button.setButtonText(confirm).setCta().onClick(async () => {
        this.close();
        await onConfirm();
      }));
  }

  onClose() {
    this.contentEl.empty();
  }
}

// Asks for an optional name before saving the current split.
class SnapshotModal extends Modal {
  constructor(app, onSave) {
    super(app);
    this.onSave = onSave;
    this.name = '';
  }

  onOpen() {
    const t = getT();
    this.titleEl.setText(t.snapshotTitle);
    this.contentEl.createEl('p', { cls: 'setting-item-description', text: t.saveSplitDesc });
    const save = async () => {
      this.close();
      await this.onSave(this.name.trim());
    };
    new Setting(this.contentEl)
      .setName(t.snapshotName)
      .addText((text) => {
        text.setPlaceholder(t.snapshotPlaceholder).onChange((value) => { this.name = value; });
        text.inputEl.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && !event.isComposing) {
            event.preventDefault();
            save();
          }
        });
        window.setTimeout(() => text.inputEl.focus(), 0);
      });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(t.cancel).onClick(() => this.close()))
      .addButton((button) => button.setButtonText(t.save).setCta().onClick(save));
  }

  onClose() {
    this.contentEl.empty();
  }
}

// Every recorded change, newest first, with Undo and Restore.
class HistoryModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    this.limit = HISTORY_PAGE;
    this.refresh = () => this.render();
  }

  onOpen() {
    this.modalEl.addClass('split-explorer-history-modal');
    this.titleEl.setText(getT().modalTitle);
    this.plugin.historyViews.add(this.refresh);
    this.render();
  }

  onClose() {
    this.plugin.historyViews.delete(this.refresh);
    this.contentEl.empty();
    this.plugin.settleGit?.();
  }

  async render() {
    const t = getT();
    const entries = await this.plugin.loadHistory();
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl('p', { cls: 'setting-item-description', text: t.modalDesc });
    if (!this.plugin.settings.history) contentEl.createEl('p', { cls: 'split-explorer-warning', text: t.historyOffNote });
    if (this.plugin.historyReadFailed) contentEl.createEl('p', { cls: 'split-explorer-warning', text: t.historyBlocked });
    new Setting(contentEl)
      .setName(t.saveSplit)
      .setDesc(t.saveSplitDesc)
      .addButton((button) => button.setButtonText(t.save).onClick(() => this.plugin.promptSnapshot()));
    const listed = entries.filter((entry) => entry.type !== 'rename');
    const list = contentEl.createDiv({ cls: 'split-explorer-history-list' });
    if (listed.length === 0) list.createEl('p', { cls: 'setting-item-description', text: t.recentNone });
    const add = (build) => {
      const setting = new Setting(list);
      build(setting);
      return setting;
    };
    this.plugin.renderEntries(add, listed.slice(0, this.limit), entries);
    if (listed.length > this.limit) {
      new Setting(contentEl).addButton((button) => button.setButtonText(t.more).onClick(() => {
        this.limit += HISTORY_PAGE;
        this.render();
      }));
    }
  }
}

// Suggests the vault's files and folders while a path is typed.
class PathSuggest extends AbstractInputSuggest {
  constructor(app, inputEl, onPick) {
    super(app, inputEl);
    this.vault = app.vault;
    this.onPick = onPick;
  }

  getSuggestions(query) {
    const wanted = query.trim().toLowerCase();
    return this.vault.getAllLoadedFiles()
      .filter((item) => !isRoot(item) && item.path.toLowerCase().includes(wanted))
      .sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))
      .slice(0, 30);
  }

  renderSuggestion(item, el) {
    el.setText(item instanceof TFolder ? `${item.path}/` : item.path);
  }

  selectSuggestion(item) {
    this.setValue(item.path);
    this.onPick(item.path);
    this.close();
  }
}

module.exports = {
  UnavailableView,
  ConfirmModal,
  SnapshotModal,
  HistoryModal,
  PathSuggest,
};
