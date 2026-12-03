'use strict';

const { createLogger } = require('../../../orbit-core/runtime/diagnostics');
const { layoutAt, layoutOf, storeRootName, within } = require('../../../orbit-core/collab/store-layout');
const { HISTORY_DIR, HISTORY_VERSION, PLUGIN_ID } = require('../../../orbit-core/split-explorer/constants');
const { splitText } = require('../../../orbit-core/split-explorer/rules');
const { historyFile, historyFileInfo, isEntry, parseHistory } = require('../../../orbit-core/split-explorer/history');
const { errorInfo } = require('../../../orbit-core/split-explorer/settings-core');
const {
  DEVICES_PLACE,
  HISTORY_MOVE_BUILD,
  HISTORY_MOVE_RECHECK_MS,
  HISTORY_MOVED_DONE,
  HISTORY_MOVED_KEY,
  HISTORY_PLACE,
  MENU_SOURCES,
} = require('./constants');
const { resolvePropertyOrder } = require('./properties');
const { PolicyController } = require('./policy');
const { ReviewController } = require('./reviews');

const IGNORED_RMDIR_CODES = new Set(['ENOENT', 'ENOTEMPTY', 'EEXIST']);

function buildKey(build) {
  const match = /^(\d+)\.(\d+)\.(\d+)\+(\d{4})\.(\d{2})\.(\d{2})(?:-dev\.(\d+))?$/.exec(String(build ?? '').trim());
  if (!match) return null;
  const release = match[7] === undefined;
  return [...match.slice(1, 7).map(Number), release ? 1 : 0, release ? 0 : Number(match[7])];
}

function buildAtLeast(build, minimum) {
  const a = buildKey(build), b = buildKey(minimum);
  if (!a || !b) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return a[index] > b[index];
  return true;
}

function quietly(result) {
  if (typeof result?.catch === 'function') result.catch(() => {});
}

function legacyLines(text, present) {
  const lines = [];
  let unreadable = 0;
  for (const line of splitText(text)) {
    if (!line.trim()) continue;
    let entry = null;
    try {
      entry = JSON.parse(line);
    } catch {
      entry = null;
    }
    if (!isEntry(entry)) {
      unreadable += 1;
      continue;
    }
    if (entry.type === 'moved' || present.has(entry.id)) continue;
    lines.push(line);
  }
  return { lines, unreadable };
}

class CollabSuite {
  constructor(plugin) {
    this.plugin = plugin;
    this.movingHistory = false;
    this.legacyHistoryGone = false;
    this.awaitingDeviceBuilds = false;
    this.historyMoveTimer = null;
    this.providers = null;
    this.logger = null;
    this.policy = new PolicyController(plugin, {
      onLoginResolved: async () => {
        this.plugin.applySections?.();
        this.reviews.loadReviews();
        await this.policy.showMemberFolders();
      },
      report: (level, event, ms, data) => this.report(level, event, ms, data),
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
  }

  onStart() {
    this.providers = this.policy.providers();
    this.policy.loadConfigs();
    this.refreshIdentity();
    void this.moveHistoryWhenReady();
  }

  onUnload() {
    this.reviews.dispose();
    this.policy.dispose();
    clearTimeout(this.historyMoveTimer);
    this.historyMoveTimer = null;
    const logger = this.logger;
    this.logger = null;
    quietly(logger?.dispose?.());
  }

  onPluginEnabled() {
    const providers = this.policy.providers();
    if (this.providers && providers.every((provider, index) => provider === this.providers[index])) return;
    this.providers = providers;
    this.policy.forgetOwners();
    this.policy.loadConfigs();
    this.refreshIdentity();
    void this.moveHistoryWhenReady();
  }

  refreshIdentity() {
    this.policy.refreshLogin().catch((error) => this.report('warn', 'identity.refresh', undefined, { error: errorInfo(error) }));
  }

  followLanguage() {
    this.policy.forgetOwners();
    if (this.plugin.applyLanguage()) this.plugin.refresh();
    this.plugin.redrawSettings();
  }

  onIdentityChanged() {
    this.followLanguage();
    this.refreshIdentity();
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
    const on = (name, callback) => this.plugin.registerEvent(workspace.on(name, callback));
    on('orbit-identity:changed', () => this.onIdentityChanged());
    on('orbit-identity:loaded', () => this.onIdentityChanged());
    on('orbit-identity:preferences', () => this.followLanguage());
    on('orbit-language:changed', () => this.followLanguage());
    on('orbit-reviews:changed', (path) => this.reviews.onReviewEvent(path));
    on('orbit-collab:changed', () => this.reviews.onCollabChanged());
    on('orbit-access:changed', () => this.policy.forgetOwners());
    on('orbit-sync:team-settings', () => {
      this.policy.forgetOwners();
      this.policy.loadConfigs();
      this.plugin.redrawSettings();
    });
    on('orbit-store:changed', () => {
      void this.followStore();
    });
  }

  report(level, event, ms, data) {
    const logger = this.logger;
    if (!logger) return;
    const name = String(event || '');
    try {
      if (level === 'perf') logger.perf(name, ms, data);
      else if (level === 'warn') logger.warn(name, data);
      else if (level === 'error') logger.error(name, data?.error, data);
      else logger.info(name, data);
    } catch {
      return;
    }
  }

  menuSources() {
    return MENU_SOURCES;
  }

  syncsGit() {
    return Boolean(this.policy.syncPlugin());
  }

  pruneViews(views) {
    for (const view of [...this.reviews.reviewLists.keys()]) {
      if (!views.includes(view)) this.reviews.closeReviewList(view);
    }
  }

  onRawPath(path) {
    if (typeof path !== 'string' || !path) return;
    this.policy.onRawPath(path);
    if (this.legacyHistoryGone && within(path, HISTORY_DIR)) this.legacyHistoryGone = false;
    if (this.awaitingDeviceBuilds && this.isDeviceRecord(path)) this.scheduleHistoryMove();
  }

  isDeviceRecord(path) {
    const store = this.plugin.historyStore;
    return Boolean(store) && path.endsWith('.json') && within(path, `${store}/${DEVICES_PLACE}`);
  }

  async findStore() {
    try {
      if (layoutOf(this.app) === 2) return storeRootName();
      return (await layoutAt(this.app?.vault?.adapter)) === 2 ? storeRootName() : null;
    } catch (error) {
      this.report('warn', 'history.store', undefined, { error: errorInfo(error) });
      return null;
    }
  }

  async followStore() {
    try {
      const store = await this.findStore();
      if (store === this.plugin.historyStore) return;
      this.plugin.historyStore = store;
      this.plugin.historyCache = null;
      this.plugin.historyExists = await this.plugin.hasHistory();
      this.legacyHistoryGone = false;
      this.plugin.notifyHistoryViews?.();
      await this.moveHistory();
    } catch (error) {
      this.report('warn', 'history.store', undefined, { error: errorInfo(error) });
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

  async moveHistoryWhenReady() {
    await this.plugin.tidying;
    await this.policy.teamConfigReady;
    await this.moveHistory();
  }

  scheduleHistoryMove() {
    if (this.historyMoveTimer !== null || this.plugin.unloading) return;
    this.historyMoveTimer = setTimeout(() => {
      this.historyMoveTimer = null;
      void this.moveHistory();
    }, HISTORY_MOVE_RECHECK_MS);
  }

  async deviceBuildsReadStore(adapter, store) {
    const devices = `${store}/${DEVICES_PLACE}`;
    if (!(await adapter.exists(devices))) return false;
    const records = ((await adapter.list(devices)).files ?? []).filter((path) => path.endsWith('.json'));
    if (!records.length) return false;
    for (const path of records) {
      let build = null;
      try {
        build = JSON.parse(await adapter.read(path))?.build;
      } catch {
        return false;
      }
      if (!buildAtLeast(build, HISTORY_MOVE_BUILD)) return false;
    }
    return true;
  }

  async moveHistory() {
    const store = this.plugin.historyStore;
    if (!store || this.movingHistory || this.legacyHistoryGone || this.plugin.unloading || !this.policy.isMaintainer()) return false;
    this.movingHistory = true;
    try {
      const { adapter } = this.app.vault;
      if (!(await adapter.exists(HISTORY_DIR))) {
        this.legacyHistoryGone = true;
        this.awaitingDeviceBuilds = false;
        return false;
      }
      this.awaitingDeviceBuilds = !(await this.deviceBuildsReadStore(adapter, store));
      if (this.awaitingDeviceBuilds) return false;
      await this.plugin.historyWrite;
      let files = 0;
      let unreadable = 0;
      for (const path of (await adapter.list(HISTORY_DIR)).files ?? []) {
        const info = historyFileInfo(path);
        if (!info || !path.endsWith('.jsonl')) continue;
        if (this.plugin.unloading) return files > 0;
        const target = historyFile({ time: `${info.month}-01T00:00:00.000Z`, device: info.device }, store, HISTORY_PLACE);
        const present = (await adapter.exists(target))
          ? new Set(parseHistory(await adapter.read(target)).map((entry) => entry.id))
          : new Set();
        const kept = legacyLines(await adapter.read(path), present);
        unreadable += kept.unreadable;
        if (kept.lines.length) await this.plugin.appendHistory(target, kept.lines);
        await adapter.remove(path);
        files += 1;
      }
      await this.removeLegacyFolder(adapter);
      if (files) {
        this.plugin.historyCache = null;
        this.plugin.historyExists = await this.plugin.hasHistory();
        this.plugin.notifyHistoryViews?.();
      }
      this.report('info', 'history.moved', undefined, { files, unreadable });
      return files > 0;
    } catch (error) {
      this.report('warn', 'history.move', undefined, { error: errorInfo(error) });
      return false;
    } finally {
      this.movingHistory = false;
    }
  }

  async removeLegacyFolder(adapter) {
    const left = await adapter.list(HISTORY_DIR);
    if (left.files?.length || left.folders?.length) return;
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
      this.legacyHistoryGone = true;
    } catch (error) {
      if (!IGNORED_RMDIR_CODES.has(error?.code)) throw error;
    }
  }

  async markMoved() {
    const store = this.plugin.historyStore;
    if (!store || this.app.loadLocalStorage?.(HISTORY_MOVED_KEY) === HISTORY_MOVED_DONE) return;
    const { adapter } = this.app.vault;
    if (await adapter.exists(HISTORY_DIR)) {
      const time = Date.now();
      const device = this.plugin.deviceId;
      const entry = {
        v: HISTORY_VERSION + 1,
        id: `${time.toString(36)}-${device}-moved`,
        time: new Date(time).toISOString(),
        device,
        type: 'moved',
        to: `${store}/${HISTORY_PLACE}`,
      };
      const own = ((await adapter.list(HISTORY_DIR)).files ?? [])
        .filter((path) => historyFileInfo(path)?.device === device)
        .sort();
      await this.plugin.appendHistory(own.pop() ?? historyFile(entry), [JSON.stringify(entry)]);
    }
    this.app.saveLocalStorage?.(HISTORY_MOVED_KEY, HISTORY_MOVED_DONE);
  }

  policyState() { return this.policy.policyState(); }
  markSetting(setting, policy, ...keys) { return this.policy.markSetting(setting, policy, ...keys); }
  renderStatusNote(card, policy) { this.policy.renderStatusNote(card, policy); }
  switcherExamples() { return this.policy.switcherExamples(); }
  renderSwitchExtras(add, mark, defer) { this.policy.renderSwitchExtras(add, mark, defer); }
  renderHistoryActor(add, defer) { this.policy.renderHistoryActor(add, defer); }
  renderLanguageSetting(footer, Setting, mark) { return this.policy.renderLanguageSetting(footer, Setting, mark); }
  suiteLanguage() { return this.policy.identityLanguage(); }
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

  paintRowActions(view, right, action) { this.reviews.paintRowActions(view, action); }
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

module.exports = {
  CollabSuite,
};
