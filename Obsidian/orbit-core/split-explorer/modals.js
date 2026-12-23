'use strict';

const { AbstractInputSuggest, ItemView, Modal, Setting, TFolder } = require('obsidian');
const { AGENT, HISTORY_PAGE, HISTORY_SKELETON_ROWS, ICONS, PATH_SUGGESTION_LIMIT, scheduleTimeout } = require('./constants');
const { isRoot } = require('./classifier');
const { getT, prepareKitText } = require('./strings-core');
const { composingKey, typingModal } = require('../ui/composition');

const loadingKit = () => {
  prepareKitText();
  return { ...require('../ui/load-state'), ...require('../ui/loading') };
};
const hasListedEntries = (es) => Array.isArray(es) && es.some((e) => e.type !== 'rename');
const cmp = (a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path);

function modalFooter(el, confirm, onConfirm, close) {
  new Setting(el)
    .addButton((b) => b.setButtonText(getT().cancel).onClick(close))
    .addButton((b) => b.setButtonText(confirm).setCta().onClick(onConfirm));
}

function mountHistoryLoad(el, plugin, { count, label, render }) {
  const { createLoadState, loadSurface } = loadingKit();
  const surface = loadSurface(el, {
    skeleton: { shape: 'rows', count },
    render,
    renderEmpty: (b) => render(b, []),
    label,
  });
  const load = createLoadState({
    isEmpty: (e) => !hasListedEntries(e),
    onChange: (snap) => surface.update(snap),
  });
  load.request(() => plugin.loadHistory());
  return {
    load,
    surface,
    refresh: () => load.request(() => plugin.loadHistory(), { quiet: true }),
    destroy: () => { load.destroy(); surface.destroy(); },
  };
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
    if (lines[0]) this.contentEl.createEl('p', { text: lines[0] });
    if (items.length) {
      this.contentEl.createEl('p', { text: t.confirmChanges });
      const ul = this.contentEl.createEl('ul');
      for (const i of items) ul.createEl('li', { text: i });
    }
    for (const l of lines.slice(1)) this.contentEl.createEl('p', { cls: 'setting-item-description', text: l });
    modalFooter(this.contentEl, confirm, async () => { this.close(); await onConfirm(); }, () => this.close());
  }

  onClose() { this.contentEl.empty(); }
}

class SnapshotModal extends typingModal(Modal) {
  constructor(app, onSave) {
    super(app);
    this.onSave = onSave;
    this.name = '';
  }

  onOpen() {
    const t = getT();
    const save = async () => { this.close(); await this.onSave(this.name.trim()); };
    this.titleEl.setText(t.snapshotTitle);
    this.contentEl.createEl('p', { cls: 'setting-item-description', text: t.saveSplitDesc });
    new Setting(this.contentEl).setName(t.snapshotName).addText((x) => {
      x.setPlaceholder(t.snapshotPlaceholder).onChange((v) => { this.name = v; });
      x.inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !composingKey(e)) { e.preventDefault(); save(); }
      });
      scheduleTimeout(() => x.inputEl.focus(), 0);
    });
    modalFooter(this.contentEl, t.save, save, () => this.close());
  }

  onClose() { this.contentEl.empty(); }
}

class HistoryModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    this.limit = HISTORY_PAGE;
    this.loader = null;
    this.refresh = () => this.loader?.refresh();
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
    this.loader?.destroy();
    this.loader = null;
  }

  render() {
    const t = getT();
    const el = this.contentEl;
    this.stopLoading();
    el.empty();
    el.createEl('p', { cls: 'setting-item-description', text: t.modalDesc });
    if (!this.plugin.settings.history) el.createEl('p', { cls: 'split-explorer-warning', text: t.historyOffNote });
    new Setting(el).setName(t.saveSplit).setDesc(t.saveSplitDesc).addButton((b) => b.setButtonText(t.save).onClick(() => this.plugin.promptSnapshot()));
    const list = el.createDiv({ cls: 'split-explorer-history-list' });
    const more = el.createDiv();
    this.loader = mountHistoryLoad(list, this.plugin, {
      count: HISTORY_SKELETON_ROWS,
      label: t.modalTitle,
      render: (c, es) => this.drawEntries(c, more, es),
    });
  }

  drawEntries(c, more, es) {
    const t = getT();
    c.empty();
    more.empty();
    if (this.plugin.historyReadFailed) c.createEl('p', { cls: 'split-explorer-warning', text: t.historyBlocked });
    const listed = es.filter((e) => e.type !== 'rename');
    if (!listed.length) {
      c.createEl('p', { cls: 'setting-item-description', text: t.recentNone });
      return;
    }
    this.plugin.renderEntries((fn) => { const s = new Setting(c); fn(s); return s; }, listed.slice(0, this.limit), es);
    if (listed.length > this.limit) {
      new Setting(more).addButton((b) => b.setButtonText(t.more).onClick(() => {
        this.limit += HISTORY_PAGE;
        this.drawEntries(c, more, es);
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
    return (this.paths ??= this.vault.getAllLoadedFiles().filter((i) => !isRoot(i)).map((i) => ({ i, l: i.path.toLowerCase() })));
  }

  getSuggestions(q) {
    const w = q.trim().toLowerCase();
    const best = [];
    for (const { i, l } of this.pathIndex()) {
      if (!l.includes(w) || (best.length === PATH_SUGGESTION_LIMIT && cmp(i, best[PATH_SUGGESTION_LIMIT - 1]) >= 0)) continue;
      let lo = 0;
      let hi = best.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (cmp(best[m], i) <= 0) lo = m + 1;
        else hi = m;
      }
      best.splice(lo, 0, i);
      if (best.length > PATH_SUGGESTION_LIMIT) best.pop();
    }
    return best;
  }

  close() {
    this.paths = null;
    super.close?.();
  }

  renderSuggestion(i, el) { el.setText(i instanceof TFolder ? `${i.path}/` : i.path); }

  selectSuggestion(i) {
    this.setValue(i.path);
    this.onPick(i.path);
    this.close();
  }
}

module.exports = { loadingKit, hasListedEntries, mountHistoryLoad, UnavailableView, ConfirmModal, SnapshotModal, HistoryModal, PathSuggest };
