'use strict';

const { createLogger } = require('../../../orbit-core/runtime/diagnostics');
const { orbitOf } = require('../../../orbit-core/runtime/capabilities');
const { layoutAt, layoutOf, storeRootName, within } = require('../../../orbit-core/collab/store-layout');
const { HISTORY_DIR, HISTORY_VERSION, PLUGIN_ID, cancelTimeout, scheduleTimeout } = require('../../../orbit-core/split-explorer/constants');
const { splitText } = require('../../../orbit-core/split-explorer/rules');
const { historyFile, historyFileInfo, isEntry, parseHistory } = require('../../../orbit-core/split-explorer/history');
const { errorInfo } = require('../../../orbit-core/split-explorer/settings-core');
const { DEVICES_PLACE, HISTORY_MOVE_BUILD, HISTORY_MOVE_RECHECK_MS, HISTORY_MOVED_DONE, HISTORY_MOVED_KEY, HISTORY_PLACE, IDENTITY_PLUGIN, MENU_SOURCES } = require('./constants');
const { PolicyController } = require('./policy');
const { ReviewController } = require('./reviews');

const IGNORED_RMDIR = new Set(['ENOENT', 'ENOTEMPTY', 'EEXIST']);

function resolvePropertyOrder(app) {
  const c = orbitOf(app).capability('identity')?.properties?.order;
  if (Array.isArray(c) && c.length) return c;
  const p = app?.plugins?.getPlugin?.(IDENTITY_PLUGIN)?.api?.properties?.order;
  return Array.isArray(p) && p.length ? p : require('../../../orbit-core/collab/property-order').ORDER;
}

function buildAtLeast(build, min) {
  const parse = (s) => { const m = /^(\d+)\.(\d+)\.(\d+)\+(\d{4})\.(\d{2})\.(\d{2})(?:-dev\.(\d+))?$/.exec(String(s ?? '').trim()); return m ? [...m.slice(1, 7).map(Number), m[7] === undefined ? 1 : 0, m[7] === undefined ? 0 : Number(m[7])] : null; };
  const a = parse(build), b = parse(min);
  if (!a || !b) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

class CollabSuite {
  constructor(plugin) {
    this.plugin = plugin;
    this.movingHistory = this.legacyHistoryGone = this.awaitingDeviceBuilds = false;
    this.historyMoveTimer = this.providers = this.logger = null;
    this.policy = new PolicyController(plugin, { onLoginResolved: async () => { this.plugin.applySections?.(); this.reviews.loadReviews(); await this.policy.showMemberFolders(); }, report: (lvl, ev, ms, d) => this.report(lvl, ev, ms, d) });
    this.reviews = new ReviewController(plugin, this.policy);
  }

  get app() { return this.plugin.app; }
  onLoad() { this.logger = createLogger(this.app, { plugin: PLUGIN_ID, build: this.plugin.manifest?.version ?? '' }); }
  onStart() { this.providers = this.policy.providers(); this.policy.loadConfigs(); this.refreshIdentity(); void this._moveWhenReady(); }

  onUnload() {
    this.reviews.dispose(); this.policy.dispose();
    cancelTimeout(this.historyMoveTimer); this.historyMoveTimer = null;
    const logger = this.logger;
    this.logger = null;
    logger?.dispose?.()?.catch?.(() => {});
  }

  onPluginEnabled() {
    const next = this.policy.providers();
    if (this.providers && next.every((p, i) => p === this.providers[i])) return;
    this.providers = next; this.policy.forgetOwners(); this.policy.loadConfigs(); this.refreshIdentity(); void this._moveWhenReady();
  }

  refreshIdentity() { this.policy.refreshLogin().catch((e) => this.report('warn', 'identity.refresh', undefined, { error: errorInfo(e) })); }
  _followLang() { this.policy.forgetOwners(); if (this.plugin.applyLanguage()) this.plugin.refresh(); this.plugin.redrawSettings(); }
  _onId() { this._followLang(); this.refreshIdentity(); void this.moveHistory(); }

  registerCommands() {
    const t = require('../../../orbit-core/split-explorer/strings-core').getT();
    this.plugin.addCommand({
      id: 'show-review', name: t.reviewCommand,
      checkCallback: (chk) => {
        const v = this.plugin.paneView(this.plugin.lastPane === 'agent' ? 'upper' : this.plugin.lastPane) ?? this.plugin.paneView('upper');
        return Boolean(v && this.reviews.reviewable(v)) && (!chk && this.reviews.setReview(v, !this.plugin.modeOf(v).review), true);
      },
    });
  }

  attachEvents() {
    const ws = this.app.workspace;
    if (!ws?.on) return;
    for (const [ev, fn] of [
      ['orbit-identity:changed', () => this._onId()], ['orbit-identity:loaded', () => this._onId()],
      ['orbit-identity:preferences', () => this._followLang()], ['orbit-language:changed', () => this._followLang()],
      ['orbit-reviews:changed', (p) => this.reviews.onReviewEvent(p)], ['orbit-collab:changed', () => this.reviews.onCollabChanged()],
      ['orbit-access:changed', () => this.policy.forgetOwners()],
      ['orbit-sync:team-settings', () => { this.policy.forgetOwners(); this.policy.loadConfigs(); this.plugin.redrawSettings(); }],
      ['orbit-store:changed', () => void this._followStore()],
    ]) this.plugin.registerEvent(ws.on(ev, fn));
  }

  report(lvl, ev, ms, d) {
    const l = this.logger;
    if (!l) return;
    const n = String(ev || '');
    try { if (lvl === 'perf') l.perf(n, ms, d); else if (lvl === 'warn') l.warn(n, d); else if (lvl === 'error') l.error(n, d?.error, d); else l.info(n, d); } catch {}
  }

  menuSources() { return MENU_SOURCES; }
  syncsGit() { return Boolean(this.policy.syncPlugin()); }
  historyPlace() { return HISTORY_PLACE; }
  propertyOrder() { return resolvePropertyOrder(this.app); }
  pruneViews(vs) { for (const v of [...this.reviews.reviewLists.keys()]) if (!vs.includes(v)) this.reviews.closeReviewList(v); }
  isHistoryPath(p) { const s = this.plugin.historyStore; return Boolean(s) && typeof p === 'string' && within(p, `${s}/${HISTORY_PLACE}`); }

  onRawPath(p) {
    if (typeof p !== 'string' || !p) return;
    this.policy.onRawPath(p);
    if (this.legacyHistoryGone && within(p, HISTORY_DIR)) this.legacyHistoryGone = false;
    const s = this.plugin.historyStore;
    if (this.awaitingDeviceBuilds && s && p.endsWith('.json') && within(p, `${s}/${DEVICES_PLACE}`) && this.historyMoveTimer === null && !this.plugin.unloading) {
      this.historyMoveTimer = scheduleTimeout(() => { this.historyMoveTimer = null; void this.moveHistory(); }, HISTORY_MOVE_RECHECK_MS);
    }
  }

  async findStore() { try { return layoutOf(this.app) === 2 || (await layoutAt(this.app?.vault?.adapter)) === 2 ? storeRootName() : null; } catch (e) { this.report('warn', 'history.store', undefined, { error: errorInfo(e) }); return null; } }

  async _followStore() {
    try {
      const store = await this.findStore();
      if (store === this.plugin.historyStore) return;
      this.plugin.historyStore = store; this.plugin.historyCache = null; this.plugin.historyExists = await this.plugin.hasHistory();
      this.legacyHistoryGone = false; this.plugin.notifyHistoryViews?.(); await this.moveHistory();
    } catch (e) { this.report('warn', 'history.store', undefined, { error: errorInfo(e) }); }
  }

  async _moveWhenReady() { await this.plugin.tidying; await this.policy.teamConfigReady; await this.moveHistory(); }

  async moveHistory() {
    const store = this.plugin.historyStore;
    if (!store || this.movingHistory || this.legacyHistoryGone || this.plugin.unloading || !this.policy.isMaintainer()) return false;
    this.movingHistory = true;
    try {
      const { adapter } = this.app.vault;
      if (!(await adapter.exists(HISTORY_DIR))) { this.legacyHistoryGone = true; this.awaitingDeviceBuilds = false; return false; }
      const ddir = `${store}/${DEVICES_PLACE}`, recs = (await adapter.exists(ddir)) ? ((await adapter.list(ddir)).files ?? []).filter((p) => p.endsWith('.json')) : [];
      let ready = recs.length > 0;
      for (const p of recs) { let b; try { b = JSON.parse(await adapter.read(p))?.build; } catch { ready = false; break; } if (!buildAtLeast(b, HISTORY_MOVE_BUILD)) { ready = false; break; } }
      if ((this.awaitingDeviceBuilds = !ready)) return false;
      await this.plugin.historyWrite;
      let files = 0, unreadable = 0;
      for (const p of (await adapter.list(HISTORY_DIR)).files ?? []) {
        const info = historyFileInfo(p);
        if (!info || !p.endsWith('.jsonl')) continue;
        if (this.plugin.unloading) return files > 0;
        const tgt = historyFile({ time: `${info.month}-01T00:00:00.000Z`, device: info.device }, store, HISTORY_PLACE);
        const present = (await adapter.exists(tgt)) ? new Set(parseHistory(await adapter.read(tgt)).map((e) => e.id)) : new Set(), lines = [];
        for (const l of splitText(await adapter.read(p))) { if (!l.trim()) continue; let e = null; try { e = JSON.parse(l); } catch {} if (!isEntry(e)) unreadable++; else if (e.type !== 'moved' && !present.has(e.id)) lines.push(l); }
        if (lines.length) await this.plugin.appendHistory(tgt, lines);
        await adapter.remove(p); files++;
      }
      const left = await adapter.list(HISTORY_DIR);
      if (!left.files?.length && !left.folders?.length) {
        try {
          if (typeof adapter.fsPromises?.rmdir === 'function' && typeof adapter.getFullPath === 'function' && typeof adapter.queue === 'function' && typeof adapter.reconcileInternalFile === 'function') {
            await adapter.queue(async () => { await adapter.fsPromises.rmdir(adapter.getFullPath(HISTORY_DIR)); await adapter.reconcileInternalFile(HISTORY_DIR); });
          } else await adapter.rmdir?.(HISTORY_DIR, false);
          this.legacyHistoryGone = true;
        } catch (err) { if (!IGNORED_RMDIR.has(err?.code)) throw err; }
      }
      if (files) { this.plugin.historyCache = null; this.plugin.historyExists = await this.plugin.hasHistory(); this.plugin.notifyHistoryViews?.(); }
      this.report('info', 'history.moved', undefined, { files, unreadable });
      return files > 0;
    } catch (e) { this.report('warn', 'history.move', undefined, { error: errorInfo(e) }); return false; }
    finally { this.movingHistory = false; }
  }

  async markMoved() {
    const store = this.plugin.historyStore;
    if (!store || this.app.loadLocalStorage?.(HISTORY_MOVED_KEY) === HISTORY_MOVED_DONE) return;
    const { adapter } = this.app.vault;
    if (await adapter.exists(HISTORY_DIR)) {
      const time = Date.now(), device = this.plugin.deviceId;
      const e = { v: HISTORY_VERSION + 1, id: `${time.toString(36)}-${device}-moved`, time: new Date(time).toISOString(), device, type: 'moved', to: `${store}/${HISTORY_PLACE}` };
      const own = ((await adapter.list(HISTORY_DIR)).files ?? []).filter((p) => historyFileInfo(p)?.device === device).sort();
      await this.plugin.appendHistory(own.pop() ?? historyFile(e), [JSON.stringify(e)]);
    }
    this.app.saveLocalStorage?.(HISTORY_MOVED_KEY, HISTORY_MOVED_DONE);
  }

  paintRowActions(v, _r, action) { this.reviews.paintRowActions(v, action); }
  closeSpecialList(v) { this.reviews.setReview(v, false); }
  onFileRenamed(f) { this.policy.onFileRenamed(f); this.reviews.moveReview(f); }
  onFileDeleted(f) { this.policy.onFileDeleted(f); this.reviews.forgetReview(f); }
}

const bind = (prop, spec) => { for (const p of spec.split(' ')) { const [m, to = m] = p.split(':'); CollabSuite.prototype[m] = function (...a) { return this[prop][to](...a); }; } };
bind('policy', 'policyState markSetting renderStatusNote switcherExamples renderSwitchExtras renderHistoryActor renderLanguageSetting suiteLanguage:identityLanguage historyActorField:actorField entryActorName protects moveRefusal mayChange refusalOf mayWriteRules protectedText refusalText noticeRefusal allowRootTarget topText fallbackFolder guardMenu addSingleItemMenus paintRowMeta onScopeChanged expandOwnFolders:showMemberFolders');
bind('reviews', 'updateRowActions isSpecialListOpen:isOpen teardownSpecialList:closeReviewList syncSpecialList:syncReviewList onFileOpen:markReviewActive onNoteMetadata:noteReview');

module.exports = { resolvePropertyOrder, CollabSuite };
