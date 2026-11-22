'use strict';

const {
  AbstractInputSuggest,
  ItemView,
  Modal,
  Setting,
  TFolder,
} = require('obsidian');
const { AGENT, HISTORY_PAGE, HISTORY_SKELETON_ROWS, ICONS, PATH_SUGGESTION_LIMIT } = require('./constants');
const { isRoot } = require('./classifier');
const { getT, prepareKitText } = require('./strings-core');

function loadingKit() {
  prepareKitText();
  return { ...require('../ui/load-state'), ...require('../ui/loading') };
}

function hasListedEntries(entries) {
  return Array.isArray(entries) && entries.some((entry) => entry.type !== 'rename');
}

function comparePaths(a, b) {
  return a.path.length - b.path.length || a.path.localeCompare(b.path);
}

function keepBest(best, item, limit) {
  if (best.length === limit && comparePaths(item, best[limit - 1]) >= 0) return;
  let low = 0;
  let high = best.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (comparePaths(best[middle], item) <= 0) low = middle + 1;
    else high = middle;
  }
  best.splice(low, 0, item);
  if (best.length > limit) best.pop();
}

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

class HistoryModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    this.limit = HISTORY_PAGE;
    this.historyLoad = null;
    this.historySurface = null;
    this.refresh = () => this.historyLoad?.request(() => this.plugin.loadHistory(), { quiet: true });
  }

  onOpen() {
    this.modalEl.addClass('split-explorer-history-modal');
    this.titleEl.setText(getT().modalTitle);
    this.plugin.historyViews.add(this.refresh);
    this.render();
  }

  onClose() {
    this.plugin.historyViews.delete(this.refresh);
    this.stopLoading();
    this.contentEl.empty();
    this.plugin.settleGit?.();
  }

  stopLoading() {
    this.historyLoad?.destroy();
    this.historySurface?.destroy();
    this.historyLoad = null;
    this.historySurface = null;
  }

  render() {
    const t = getT();
    const { contentEl } = this;
    this.stopLoading();
    contentEl.empty();
    contentEl.createEl('p', { cls: 'setting-item-description', text: t.modalDesc });
    if (!this.plugin.settings.history) contentEl.createEl('p', { cls: 'split-explorer-warning', text: t.historyOffNote });
    new Setting(contentEl)
      .setName(t.saveSplit)
      .setDesc(t.saveSplitDesc)
      .addButton((button) => button.setButtonText(t.save).onClick(() => this.plugin.promptSnapshot()));
    const list = contentEl.createDiv({ cls: 'split-explorer-history-list' });
    const more = contentEl.createDiv();
    const { createLoadState, loadSurface } = loadingKit();
    const surface = loadSurface(list, {
      skeleton: { shape: 'rows', count: HISTORY_SKELETON_ROWS },
      render: (content, entries) => this.drawEntries(content, more, entries),
      renderEmpty: (box) => this.drawEntries(box, more, []),
      label: t.modalTitle,
    });
    this.historySurface = surface;
    this.historyLoad = createLoadState({ isEmpty: (entries) => !hasListedEntries(entries), onChange: (snapshot) => surface.update(snapshot) });
    this.historyLoad.request(() => this.plugin.loadHistory());
  }

  drawEntries(content, more, entries) {
    const t = getT();
    content.empty();
    more.empty();
    if (this.plugin.historyReadFailed) content.createEl('p', { cls: 'split-explorer-warning', text: t.historyBlocked });
    const listed = entries.filter((entry) => entry.type !== 'rename');
    if (listed.length === 0) {
      content.createEl('p', { cls: 'setting-item-description', text: t.recentNone });
      return;
    }
    const add = (build) => {
      const setting = new Setting(content);
      build(setting);
      return setting;
    };
    this.plugin.renderEntries(add, listed.slice(0, this.limit), entries);
    if (listed.length > this.limit) {
      new Setting(more).addButton((button) => button.setButtonText(t.more).onClick(() => {
        this.limit += HISTORY_PAGE;
        this.drawEntries(content, more, entries);
      }));
    }
  }
}

class PathSuggest extends AbstractInputSuggest {
  constructor(app, inputEl, onPick) {
    super(app, inputEl);
    this.vault = app.vault;
    this.onPick = onPick;
    this.paths = null;
  }

  pathIndex() {
    if (!this.paths) {
      this.paths = this.vault.getAllLoadedFiles()
        .filter((item) => !isRoot(item))
        .map((item) => ({ item, lower: item.path.toLowerCase() }));
    }
    return this.paths;
  }

  getSuggestions(query) {
    const wanted = query.trim().toLowerCase();
    const best = [];
    for (const { item, lower } of this.pathIndex()) {
      if (lower.includes(wanted)) keepBest(best, item, PATH_SUGGESTION_LIMIT);
    }
    return best;
  }

  close() {
    this.paths = null;
    super.close?.();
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
  loadingKit,
  hasListedEntries,
  UnavailableView,
  ConfirmModal,
  SnapshotModal,
  HistoryModal,
  PathSuggest,
};
