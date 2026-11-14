'use strict';

let AbstractInputSuggest, ItemView, Modal, Setting, TFolder;
try { ({ AbstractInputSuggest, ItemView, Modal, Setting, TFolder } = require('obsidian')); } catch {}

const { AGENT, AGENT_VIEW, ICONS, HISTORY_PAGE } = require('./constants');
const { T } = require('./strings');
const { isRoot } = require('./frontmatter');

// Replaces object[name] with factory(original) and returns an uninstaller. If something
// else wraps the method after us, uninstalling keeps its wrapper and turns ours into a
// pass-through, so neither change is lost.
function wrapMethod(object, name, factory) {
  const original = object[name];
  const hadOwn = Object.prototype.hasOwnProperty.call(object, name);
  const replacement = factory(original);
  let active = true;
  const wrapper = function (...args) {
    return (active ? replacement : original).apply(this, args);
  };
  object[name] = wrapper;
  return () => {
    active = false;
    if (object[name] !== wrapper) return;
    if (hadOwn) object[name] = original;
    else delete object[name];
  };
}

const BaseItemView = typeof ItemView === 'function' ? ItemView : class {};
const BaseModal = typeof Modal === 'function' ? Modal : class {};
const BaseSuggest = typeof AbstractInputSuggest === 'function' ? AbstractInputSuggest : class {};

// Shown in place of the Agent section when the core Files plugin is off.
class UnavailableView extends BaseItemView {
  constructor(leaf, type = AGENT_VIEW) {
    super(leaf);
    this.type = type;
  }

  getViewType() { return this.type; }
  getDisplayText() { return T.section[AGENT]; }
  getIcon() { return ICONS[AGENT]; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.createDiv({ cls: 'split-explorer-unavailable', text: T.coreDisabled });
  }
}

// Asks before a restore, listing what it changes.
class ConfirmModal extends BaseModal {
  constructor(app, options) {
    super(app);
    this.options = options;   // { title, lines, items, confirm, onConfirm }
  }

  onOpen() {
    const { title, lines, items = [], confirm, onConfirm } = this.options;
    this.titleEl.setText(title);
    for (const line of lines.slice(0, 1)) this.contentEl.createEl('p', { text: line });
    if (items.length) {
      this.contentEl.createEl('p', { text: T.confirmChanges });
      const list = this.contentEl.createEl('ul');
      for (const item of items) list.createEl('li', { text: item });
    }
    for (const line of lines.slice(1)) this.contentEl.createEl('p', { cls: 'setting-item-description', text: line });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(T.cancel).onClick(() => this.close()))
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
class SnapshotModal extends BaseModal {
  constructor(app, onSave) {
    super(app);
    this.onSave = onSave;
    this.name = '';
  }

  onOpen() {
    this.titleEl.setText(T.snapshotTitle);
    this.contentEl.createEl('p', { cls: 'setting-item-description', text: T.saveSplitDesc });
    const save = async () => {
      this.close();
      await this.onSave(this.name.trim());
    };
    new Setting(this.contentEl)
      .setName(T.snapshotName)
      .addText((text) => {
        text.setPlaceholder(T.snapshotPlaceholder).onChange((value) => { this.name = value; });
        text.inputEl.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && !event.isComposing) {
            event.preventDefault();
            save();
          }
        });
        window.setTimeout(() => text.inputEl.focus(), 0);
      });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(T.cancel).onClick(() => this.close()))
      .addButton((button) => button.setButtonText(T.save).setCta().onClick(save));
  }

  onClose() {
    this.contentEl.empty();
  }
}

// Every recorded change, newest first, with Undo and Restore.
class HistoryModal extends BaseModal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    this.limit = HISTORY_PAGE;
    this.refresh = () => this.render();
  }

  onOpen() {
    this.modalEl.addClass('split-explorer-history-modal');
    this.titleEl.setText(T.modalTitle);
    this.plugin.historyViews.add(this.refresh);
    this.render();
  }

  onClose() {
    this.plugin.historyViews.delete(this.refresh);
    this.contentEl.empty();
  }

  async render() {
    const entries = await this.plugin.loadHistory();
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl('p', { cls: 'setting-item-description', text: T.modalDesc });
    if (!this.plugin.settings.history) contentEl.createEl('p', { cls: 'split-explorer-warning', text: T.historyOffNote });
    if (this.plugin.historyReadFailed) contentEl.createEl('p', { cls: 'split-explorer-warning', text: T.historyBlocked });
    new Setting(contentEl)
      .setName(T.saveSplit)
      .setDesc(T.saveSplitDesc)
      .addButton((button) => button.setButtonText(T.save).onClick(() => this.plugin.promptSnapshot()));
    const listed = entries.filter((entry) => entry.type !== 'rename');
    const list = contentEl.createDiv({ cls: 'split-explorer-history-list' });
    if (listed.length === 0) list.createEl('p', { cls: 'setting-item-description', text: T.recentNone });
    const add = (build) => {
      const setting = new Setting(list);
      build(setting);
      return setting;
    };
    this.plugin.renderEntries(add, listed.slice(0, this.limit), entries);
    if (listed.length > this.limit) {
      new Setting(contentEl).addButton((button) => button.setButtonText(T.more).onClick(() => {
        this.limit += HISTORY_PAGE;
        this.render();
      }));
    }
  }
}

// Suggests the vault's files and folders while a path is typed.
class PathSuggest extends BaseSuggest {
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
    const isDir = (TFolder ? item instanceof TFolder : false) || Array.isArray(item?.children);
    el.setText(isDir ? `${item.path}/` : item.path);
  }

  selectSuggestion(item) {
    this.setValue(item.path);
    this.onPick(item.path);
    this.close();
  }
}

module.exports = {
  wrapMethod,
  UnavailableView,
  ConfirmModal,
  SnapshotModal,
  HistoryModal,
  PathSuggest,
};
