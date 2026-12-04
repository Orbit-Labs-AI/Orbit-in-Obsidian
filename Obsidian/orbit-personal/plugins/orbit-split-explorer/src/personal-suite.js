'use strict';
const obs = require('obsidian');
const { getCapability: cap } = require('../../../../orbit-core/runtime/capabilities');
const { sinkOf } = require('../../../../orbit-core/runtime/diagnostics');
const { archivedPath: archived } = require('../../../../orbit-core/storage/vault-paths');
const C = require('../../../../orbit-core/split-explorer/constants');
const { kindOfTag, placeProperty, treeOrder } = require('../../../../orbit-core/split-explorer/classifier');
const { errorInfo, inside } = require('../../../../orbit-core/split-explorer/disk-move');
const { historyFileInfo: hfi, parseHistory: ph, storedEntry: se } = require('../../../../orbit-core/split-explorer/history');
const { place, inStore, isMarker } = require('../../../core/store-layout');
const { ORDER: PO } = require('../../../core/property-order');
const { PERSONAL_SWITCHER_EXAMPLES: EX, getT, isChinese } = require('./personal-strings');
const { REVIEW_MENU, createReviews } = require('./personal-reviews');

const R = place('root'), M = place('marker'), ID = 'orbit-personal', HP = place('explorer').slice(R.length + 1);
const MS = new Set([...C.CORE_MENU_SOURCES, REVIEW_MENU]);
const add = (m, own, title, icon, fn) => m.addItem(i => own(i).setSection('action').setTitle(title).setIcon(icon).onClick(fn));

function setKindTags(fm, kind, set, order = null) {
  const k = Object.keys(fm).find(n => /^tags?$/i.test(n)) ?? 'tags', r = fm[k];
  const kept = (Array.isArray(r) ? r : typeof r === 'string' ? r.split(/[,\s]+/).filter(Boolean) : r == null
    ? [] : [r]).filter(v => { const o = kindOfTag(v); return !o || (set ? o === kind : o !== kind); });
  if (set && !kept.some(v => kindOfTag(v) === kind)) kept.push(C.TAG_KINDS.find(([, e]) => e === kind)[0]);
  if (kept.length) placeProperty(fm, k, kept, order); else delete fm[k];
  return fm;
}

function PersonalSuite(p) {
  let mv = false;
  const app = () => p.app;
  if (app()?.orbitDiagnostics?.version >= 1) p.diagnostics = app().orbitDiagnostics;
  const api = id => {
    try {
      const ps = app()?.plugins, x = (ps?.getPlugin?.(id) ?? ps?.plugins?.[id])?.api;
      return x && typeof x === 'object' ? x : null;
    } catch {
      return null;
    } };
  const rec = () => api(ID);
  const rev = createReviews(p, rec, { obs, cap, archived, inside, errorInfo, C, treeOrder, getT });
  const lang = () => {
    try {
      const a = app(), l = cap(a, 'store')?.preferences?.()?.language ?? rec()?.preferences?.()?.language ?? a?.plugins?.plugins?.[ID]?.settings?.language;
      return typeof l === 'string' && l ? (/^zh/i.test(l) ? 'zh' : 'en') : null;
    } catch { return null; }
  };
  const findStore = async () => {
    const ad = app()?.vault?.adapter;
    try { const m = ad && (await ad.exists(M)) && JSON.parse(await ad.read(M)); return isMarker(m) || m?.store === ID ? R : null; }
    catch { return null; }
  };
  const moveHistory = async () => {
    const ad = app()?.vault?.adapter, d = C.HISTORY_DIR;
    if (!p.historyStore || mv || p.unloading || !ad) return false;
    mv = true;
    try {
      await p.tidying; if (!p.historyStore || !(await ad.exists(d))) return false;
      await p.historyWrite; let n = 0;
      const rd = async x => ((await ad.exists(x)) ? ph(await ad.read(x)) : []);
      for (const f of (await ad.list(d)).files ?? []) {
        const i = hfi(f); if (!i || !f.endsWith('.jsonl')) continue;
        const to = `${p.historyStore}/${HP}/${i.month}/${i.device}.jsonl`;
        const seen = new Set((await rd(to)).map(e => e.id)), ls = (await rd(f)).filter(e => e.type !== 'moved' && !seen.has(e.id)).map(e => JSON.stringify(se(e)));
        if (ls.length) await p.appendHistory(to, ls);
        await ad.remove(f); n++;
      }
      const r = await ad.list(d); if (!r.files?.length && !r.folders?.length) await ad.rmdir?.(d, true);
      if (n) { p.historyCache = null; p.historyExists = await p.hasHistory(); p.historyChanged?.(); }
      return n > 0;
    } catch { return false; } finally { mv = false; }
  };
  const updateStore = async () => {
    if (p.unloading) return;
    const st = await findStore(); if (p.unloading) return;
    if (st !== p.historyStore) {
      Object.assign(p, { historyStore: st, historyFolder: null, historyCache: null });
      p.historyExists = await p.hasHistory();
      await p.loadHistory();
      p.notifyHistoryViews?.();
      }
    if (st) await moveHistory();
  };
  const ref = obs.debounce(() => { void updateStore(); }, 300, true);
  const onStart = () => { rev.reviewsChanged(); void moveHistory(); };
  const lcMenu = (m, xs, own = z => z) => {
    const lc = cap(app(), 'lifecycle') ?? rec()?.lifecycle, ar = p.archivePath?.() || '';
    const paths = typeof lc?.apply === 'function' ? xs.filter(x => x?.path && !inStore(x.path) && !archived(x.path, app()) && !(ar && inside(x.path, ar))).map(x => x.path) : [];
    if (paths.length) add(m, own, getT().archiveSafely, 'archive-restore', () => Promise.resolve(lc.apply({ action: 'archive', paths })).catch(e => {
      p.report('warn', 'lifecycle.archive', undefined, { paths, error: errorInfo(e) });
      if (typeof obs.Notice === 'function') new obs.Notice(getT().archiveSafelyFailed(typeof e?.message === 'string' ? e.message.trim().slice(0, 200) : ''));
    }));
  };

  return {
    ...rev, plugin: p, get app() { return p.app; },
    onLoad: () => p.diagnostics?.attach?.(C.PLUGIN_ID),
    onStart, onPluginEnabled: onStart, markMoved: moveHistory, moveHistory, findStore, updateStore, suiteLanguage: lang, addLifecycleMenu: lcMenu,
    onUnload: () => { ref?.cancel?.(); rev.unloadReviews(); p.diagnostics?.detach?.(C.PLUGIN_ID); },
    showGitSettings: () => false, historyKeepMonths: () => 24, historyPlace: () => HP, isStoreRoot: x => x === R, menuSources: () => MS,
    switcherExamples: () => EX[isChinese() ? 'zh' : 'en'],
    onRawPath: x => { if (x === M) ref(); },
    isHistoryPath: x => Boolean(p.historyStore) && typeof x === 'string' && inside(x, `${p.historyStore}/${HP}`),
    renderLanguageSetting: (ft, Setting) => {
      const l = lang(), t = getT();
      return Boolean(l) && (new Setting(ft).setName(t.language).setDesc(t.languageService(t.languageChoice[l] ?? l)), true);
      },
    propertyOrder: () => {
      const o = cap(app(), 'store')?.properties?.order ?? rec()?.properties?.order;
      return Array.isArray(o) && o.length ? o : PO;
      },
    async writeKindTag(f, kind, set) {
      p.watchWindow();
      try { await app().fileManager.processFrontMatter(f, fm => setKindTags(fm, kind, set, p.propertyOrder())); }
      catch (e) { p.report('error', 'tag.write', undefined, { path: f.path, error: errorInfo(e) });
      new obs.Notice(getT().writeFailed(f.path));
      }
    },
    registerCommands() {
      const cmd = {
        id: 'show-review', name: () => getT().reviewCommand, checkCallback: ch => {
          const v = p.paneView(p.lastPane === 'agent' ? 'upper' : p.lastPane) ?? p.paneView('upper');
          return Boolean(v && rev.reviewable(v)) && (ch || rev.setReview(v, !p.modeOf(v).review), true);
        } };
      p.addLocalizedCommand ? p.addLocalizedCommand(cmd) : p.addCommand({ ...cmd, name: cmd.name() });
    },
    addSingleItemMenus(m, x, own = z => z) {
      if (!x?.path) return;
      const prj = Array.isArray(x.children) && x.path !== R && (api('orbit-projects') ?? cap(app(), 'projects'));
      if (prj) {
        const t = getT(), b = prj.projectOf?.(x.path), ex = b && (b.folder === undefined || b.folder === x.path) ? b : null;
        if (prj.openBindModal) add(m, own, ex ? t.editRepoBinding : t.bindRepo, 'git-branch', () => prj.openBindModal(ex ? { folder: x.path, existing: ex } : { folder: x.path }));
        if (b && prj.open) add(m, own, t.projectMenu, 'folder-git-2', () => prj.open({ project: b.id ?? b.key ?? b.folder ?? x.path, repo: b.repo }));
      }
      lcMenu(m, [x], own);
    },
    attachEvents() {
      const { vault, workspace } = app() ?? {}, on = (t, ns, fn) => { if (t?.on) for (const n of ns) p.registerEvent(t.on(n, fn)); };
      const sync = () => {
        if (p.applyLanguage()) {
          p.refresh();
          for (const l of p.paneLeaves()) l.updateHeader?.();
          p.paintTopSwitch();
        } p.redrawSettings();
        };
      on(vault, ['create', 'modify', 'delete', 'rename'], (f, o) => (f?.path === M || o === M) && ref());
      on(workspace, ['orbit-language:changed'], sync);
      on(workspace, ['orbit-personal:loaded'], () => { sync(); rev.reviewsChanged(); });
      on(workspace, ['orbit-personal:changed', 'orbit-reviews:changed'], rev.reviewsChanged);
      on(workspace, ['orbit-store:changed'], ref);
    },
    report(level, event, ms, data) {
      try {
        (sinkOf(app()) ?? p.diagnostics)?.push?.({ plugin: C.PLUGIN_ID, build: p.manifest?.version ?? '', level: level || 'info', event: `${event
          || ''}`, ...(Number.isFinite(ms) ? { ms } : {}), ...(data !== undefined ? { data } : {}) }); } catch {} },
  };
}

module.exports = { STORE_ROOT: R, STORE_MARKER: M, HISTORY_PLACE: HP, PersonalSuite, setKindTags };
