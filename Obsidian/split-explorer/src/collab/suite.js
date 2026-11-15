'use strict';

const { Notice } = require('obsidian');
const { createLogger, sinkOf } = require('../../../orbit-core/runtime/diagnostics');
const { layoutAt, storeRootName, within } = require('../../../orbit-core/collab/store-layout');
const { HISTORY_DIR, PLUGIN_ID } = require('../../../orbit-core/split-explorer/constants');
const { splitText } = require('../../../orbit-core/split-explorer/rules');
const { historyFileInfo, parseHistory, shouldSuppressPulledRename } = require('../../../orbit-core/split-explorer/history');
const {
  HISTORY_MOVE_BUILD,
  HISTORY_MOVED_KEY,
  HISTORY_PLACE,
  MENU_SOURCES,
  PULL_SUPPRESS_MS,
} = require('./constants');
const { resolvePropertyOrder } = require('./properties');
const { PolicyController } = require('./policy');
const { ReviewController } = require('./reviews');

class CollabSuite {
  constructor(plugin) {
    this.plugin = plugin;
    this.pullDepth = 0;
    this.pullUntil = 0;
    this.movingHistory = false;
    this.logger = null;
    this.policy = new PolicyController(plugin, {
      onLoginResolved: async () => {
        this.reviews.loadReviews();
        await this.policy.showMemberFolders();
      },
    });
    this.reviews = new ReviewController(plugin, this.policy);
  }

  get app() {
    return this.plugin.app;
  }

  onLoad() {
    this.logger = createLogger(this.app, {
      plugin: PLUGIN_ID,
      build: this.plugin.manifest?.version ?? '',
    });
    void this.policy.loadTeamConfig();
    void this.policy.loadProtection();
  }

  onStart() {
    void this.policy.refreshLogin().then(() => {
      this.reviews.loadReviews();
      return this.policy.showMemberFolders();
    });
    void this.moveHistory();
  }

  onUnload() {
    this.reviews.dispose();
    this.logger = null;
  }

  onPluginEnabled() {
    void this.policy.loadTeamConfig();
    void this.policy.loadProtection();
    void this.policy.refreshLogin().then(() => {
      this.reviews.loadReviews();
      return this.policy.showMemberFolders();
    });
    void this.moveHistory();
  }

  registerCommands() {
    const { getT } = require('../../../orbit-core/split-explorer/strings-core');
    const t = getT();
    this.plugin.addCommand({
      id: 'show-review',
      name: t.reviewCommand,
      checkCallback: (checking) => {
        const view = this.plugin.paneView(this.plugin.lastPane === 'agent' ? 'upper' : this.plugin.lastPane)
          ?? this.plugin.paneView('upper');
        if (!view || !this.reviews.reviewable(view)) return false;
        if (!checking) this.reviews.setReview(view, !this.plugin.modeOf(view).review);
        return true;
      },
    });
  }

  attachEvents() {
    const { workspace } = this.app;
    if (!workspace?.on) return;

    this.plugin.registerEvent(workspace.on('orbit-identity:changed', () => {
      this.policy.forgetOwners();
      void this.policy.refreshLogin().then(() => {
        this.reviews.loadReviews();
        return this.policy.showMemberFolders();
      });
    }));
    this.plugin.registerEvent(workspace.on('orbit-identity:loaded', () => {
      this.policy.forgetOwners();
      void this.policy.refreshLogin().then(() => {
        this.reviews.loadReviews();
        return this.policy.showMemberFolders();
      });
    }));
    this.plugin.registerEvent(workspace.on('orbit-reviews:changed', (path) => {
      this.reviews.onReviewEvent(path);
    }));
    this.plugin.registerEvent(workspace.on('orbit-collab:changed', () => {
      this.reviews.onCollabChanged();
    }));
    this.plugin.registerEvent(workspace.on('orbit-access:changed', () => {
      this.policy.forgetOwners();
      this.plugin.refresh();
    }));
    this.plugin.registerEvent(workspace.on('orbit-language:changed', () => {
      this.policy.forgetOwners();
      if (this.plugin.applyLanguage()) this.plugin.refresh();
      this.plugin.redrawSettings();
    }));

    // Sync pull suppression prevents cross-device rename JSONL echo storms (`SLICE7-03`).
    this.plugin.registerEvent(workspace.on('orbit-sync:pulling', () => {
      this.pullDepth += 1;
      this.pullUntil = Date.now() + PULL_SUPPRESS_MS;
    }));
    const finishPull = () => {
      this.pullDepth = Math.max(0, this.pullDepth - 1);
      this.pullUntil = Date.now() + PULL_SUPPRESS_MS;
      void this.policy.refreshLogin().then(() => this.policy.showMemberFolders());
    };
    this.plugin.registerEvent(workspace.on('orbit-sync:pulled', finishPull));
    this.plugin.registerEvent(workspace.on('orbit-sync:pull-finished', finishPull));
    this.plugin.registerEvent(workspace.on('orbit-sync:changed', (info) => {
      if (info?.state === 'syncing') {
        this.pullUntil = Math.max(this.pullUntil, Date.now() + 2000);
      }
    }));
    this.plugin.registerEvent(workspace.on('orbit-sync:team-settings', () => {
      this.policy.forgetOwners();
      void this.policy.loadTeamConfig();
      void this.policy.loadProtection();
      this.plugin.redrawSettings();
    }));
    this.plugin.registerEvent(workspace.on('orbit-store:changed', async () => {
      const store = await this.findStore();
      if (store !== this.plugin.historyStore) {
        this.plugin.historyStore = store;
        this.plugin.historyCache = null;
        this.plugin.historyExists = await this.plugin.hasHistory();
        await this.moveHistory();
        this.plugin.notifyHistoryViews?.();
      }
    }));
  }

  report(level, event, ms, data) {
    try {
      const sink = this.logger?.sink ?? sinkOf(this.app);
      sink?.push?.({
        plugin: PLUGIN_ID,
        build: this.plugin.manifest?.version ?? '',
        level: level || 'info',
        event: String(event || ''),
        ...(Number.isFinite(ms) ? { ms } : {}),
        ...(data !== undefined ? { data } : {}),
      });
    } catch { /* Diagnostics never disrupt UX. */ }
  }

  menuSources() {
    return MENU_SOURCES;
  }

  pruneViews(views) {
    for (const view of [...this.reviews.reviewLists.keys()]) {
      if (!views.includes(view)) this.reviews.closeReviewList(view);
    }
  }

  isSyncPulling() {
    if (this.pullDepth > 0 || Date.now() < this.pullUntil) return true;
    const syncPlugin = this.policy.syncPlugin();
    if (!syncPlugin) return false;
    if (syncPlugin.pulling || syncPlugin.engine?.pulling || syncPlugin.engine?.integrating) return true;
    try {
      const status = syncPlugin.api?.status?.();
      if (status?.step === 'integrate' || status?.pulling) return true;
    } catch { /* ignore */ }
    return false;
  }

  shouldSuppressRename(file, oldPath) {
    if (!Array.isArray(this.plugin.historyCache)) return false;
    return shouldSuppressPulledRename(this.plugin.historyCache, oldPath, file.path);
  }

  onRawPath(path) {
    const configPath = this.policy.configPath('sync.json');
    const protectPath = this.policy.configPath('protection.json');
    if (path === configPath) void this.policy.loadTeamConfig();
    else if (path === protectPath) void this.policy.loadProtection();
  }

  async findStore() {
    try {
      const layout = await layoutAt(this.app?.vault?.adapter);
      return layout === 2 ? storeRootName() : null;
    } catch {
      return null;
    }
  }

  historyPlace() {
    return HISTORY_PLACE;
  }

  isHistoryPath(path) {
    const store = this.plugin.historyStore;
    if (!store || typeof path !== 'string') return false;
    return within(path, `${store}/${HISTORY_PLACE}`);
  }

  // Migrates `.split-explorer-history` files into store layout 2 with a synchronous
  // reentrancy guard before the first await (`SLICE7-03`).
  async moveHistory() {
    if (this.movingHistory || !this.plugin.historyStore || this.plugin.unloading) return false;
    this.movingHistory = true;
    let movedAny = false;
    try {
      const { adapter } = this.app.vault;
      if (!(await adapter.exists(HISTORY_DIR))) return false;
      const listed = await adapter.list(HISTORY_DIR);
      const ensureDir = async (dir) => {
        const parts = dir.split('/');
        for (let i = 1; i <= parts.length; i++) {
          const part = parts.slice(0, i).join('/');
          if (!(await adapter.exists(part))) await adapter.mkdir(part);
        }
      };
      for (const filePath of listed.files ?? []) {
        const info = historyFileInfo(filePath);
        if (!info || !filePath.endsWith('.jsonl')) continue;
        if (this.plugin.unloading) return movedAny;
        const targetDir = `${this.plugin.historyStore}/${HISTORY_PLACE}/${info.month}`;
        const target = `${targetDir}/${info.device}.jsonl`;
        const sourceText = await adapter.read(filePath);
        await ensureDir(targetDir);
        if (await adapter.exists(target)) {
          const existingText = await adapter.read(target);
          const existingIds = new Set(parseHistory(existingText).map((entry) => entry.id));
          const extra = splitText(sourceText).filter((line) => {
            if (!line.trim()) return false;
            try {
              const parsed = JSON.parse(line);
              return parsed?.id && !existingIds.has(parsed.id) && parsed.type !== 'moved';
            } catch {
              return true;
            }
          });
          if (extra.length) {
            const prefix = existingText && !existingText.endsWith('\n') ? '\n' : '';
            await adapter.append(target, `${prefix}${extra.join('\n')}\n`);
          }
        } else {
          const lines = splitText(sourceText).filter((line) => {
            if (!line.trim()) return false;
            try { return JSON.parse(line)?.type !== 'moved'; } catch { return true; }
          });
          await adapter.write(target, lines.length ? `${lines.join('\n')}\n` : '');
        }
        await adapter.remove(filePath);
        movedAny = true;
      }
      const left = await adapter.list(HISTORY_DIR);
      if (!(left.files?.length || left.folders?.length)) {
        try {
          if (typeof adapter.fsPromises?.rmdir === 'function' && typeof adapter.getFullPath === 'function'
            && typeof adapter.queue === 'function' && typeof adapter.reconcileInternalFile === 'function') {
            await adapter.queue(async () => {
              await adapter.fsPromises.rmdir(adapter.getFullPath(HISTORY_DIR));
              await adapter.reconcileInternalFile(HISTORY_DIR);
            });
          } else {
            await adapter.rmdir?.(HISTORY_DIR, false);
          }
        } catch (error) {
          if (error?.code !== 'ENOENT' && error?.code !== 'ENOTEMPTY' && error?.code !== 'EEXIST') throw error;
        }
      }
      if (movedAny) {
        this.plugin.historyCache = null;
        this.plugin.historyExists = await this.plugin.hasHistory();
        this.plugin.notifyHistoryViews?.();
      }
      return movedAny;
    } finally {
      this.movingHistory = false;
    }
  }

  async markMoved() {
    if (!this.plugin.historyStore || this.plugin.app.loadLocalStorage?.(HISTORY_MOVED_KEY) === HISTORY_MOVE_BUILD) return;
    await this.moveHistory();
    this.plugin.app.saveLocalStorage?.(HISTORY_MOVED_KEY, HISTORY_MOVE_BUILD);
  }

  /* ----- Delegated policy & review methods ----- */

  policyState() { return this.policy.policyState(); }
  markSetting(setting, policy, ...keys) { return this.policy.markSetting(setting, policy, ...keys); }
  renderStatusNote(card, policy) { this.policy.renderStatusNote(card, policy); }
  switcherExamples() { return this.policy.switcherExamples(); }
  renderSwitchExtras(add, mark, defer) { this.policy.renderSwitchExtras(add, mark, defer); }
  renderHistoryActor(add, defer) { this.policy.renderHistoryActor(add, defer); }
  renderLanguageSetting(footer, Setting, mark, redraw) { return this.policy.renderLanguageSetting(footer, Setting, mark, redraw); }
  suiteLanguage() { return this.policy.suiteLanguage(); }
  historyActorField() { return this.policy.actorField(); }
  entryActorName(entry) { return this.policy.entryActorName(entry); }
  propertyOrder() { return resolvePropertyOrder(this.app); }
  protects(path) { return this.policy.protects(path); }
  moveRefusal(items, target, archive, options) { return this.policy.moveRefusal(items, target, archive, options); }
  mayChange(op, from, to, options) { return this.policy.mayChange(op, from, to, options); }
  refusalOf(op, items, toOf, options) { return this.policy.refusalOf(op, items, toOf, options); }
  mayWriteRules() { return this.policy.mayWriteRules(); }
  protectedText() { return this.policy.protectedText(); }
  refusalText(reason) { return this.policy.refusalText(reason); }
  noticeRefusal(reason) { this.policy.noticeRefusal(reason); }
  allowRootTarget() { return this.policy.allowRootTarget(); }
  topText() { return this.policy.topText(); }
  fallbackFolder() { return this.policy.fallbackFolder(); }
  guardMenu(menu, items) { this.policy.guardMenu(menu, items); }
  addSingleItemMenus(menu, item, own) { this.policy.addSingleItemMenus(menu, item, own); }
  paintRowMeta(row) { this.policy.paintRowMeta(row); }
  onScopeChanged(view) { this.policy.onScopeChanged(view); }
  expandOwnFolders() { return this.policy.showMemberFolders(); }

  paintRowActions(view, right, action) { this.reviews.paintRowActions(view, right, action); }
  updateRowActions(view, row) { this.reviews.updateRowActions(view, row); }
  isSpecialListOpen(view) { return this.reviews.isOpen(view); }
  closeSpecialList(view) { this.reviews.setReview(view, false); }
  teardownSpecialList(view) { this.reviews.closeReviewList(view); }
  syncSpecialList(view) { this.reviews.syncReviewList(view); }
  onFileOpen(file) { this.reviews.onFileOpen(file); }
  onNoteMetadata(file) { this.reviews.onNoteMetadata(file); }
  onFileRenamed(file) { this.reviews.onFileRenamed(file); }
  onFileDeleted(file) { this.reviews.onFileDeleted(file); }
}

function createCollabSuite(plugin) {
  return new CollabSuite(plugin);
}

module.exports = {
  CollabSuite,
  createCollabSuite,
};
