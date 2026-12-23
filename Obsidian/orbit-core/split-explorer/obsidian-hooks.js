'use strict';

const { FileSystemAdapter, FuzzySuggestModal, Notice, TFile, TFolder, debounce, normalizePath } = require('obsidian');
const { t: translate } = require('../runtime/i18n');
const { ADAPTER_METHODS, AGENT, CORE_VIEW, EXPLORER_METHODS, GIT_PLUGIN, VAULT_RULES_FILE, YIELD_MS, yieldToFrame } = require('./constants');
const { parentOf, revealHidden } = require('./hidden');
const { errorInfo, isHiddenPath, nowMs } = require('./settings-core');
const { isRoot } = require('./classifier');

const TIME_ORDERS = new Set(['byModifiedTime', 'byModifiedTimeReverse', 'byCreatedTime', 'byCreatedTimeReverse']);
const reported = new WeakMap();

function reportFail(p, hook, err) {
  const k = p && typeof p === 'object' ? p : reportFail;
  const set = reported.get(k) ?? reported.set(k, new Set()).get(k);
  if (set.has(hook)) return;
  set.add(hook);
  console.error("Orbit Split View: a hook failed; Obsidian's own behaviour applies", hook, err);
  try { p?.report?.('error', 'hook.failed', undefined, { hook, error: errorInfo(err) }); } catch {}
}

const guarded = (p, hook, fn, fb) => {
  try { return fn(); }
  catch (e) { reportFail(p, hook, e); return fb; }
};

function wrapMethod(obj, name, factory) {
  if (!obj || typeof obj[name] !== 'function') return () => {};
  let ok = false;
  for (let l = obj; l; l = Object.getPrototypeOf(l)) {
    const d = Object.getOwnPropertyDescriptor(l, name);
    if (d) {
      ok = 'value' in d && d.writable !== false && (l === obj || Object.isExtensible(obj));
      break;
    }
  }
  if (!ok) return () => {};
  const orig = obj[name];
  const had = Object.prototype.hasOwnProperty.call(obj, name);
  const rep = factory(orig);
  let on = true;
  const w = function (...a) { return (on ? rep : orig).apply(this, a); };
  try { obj[name] = w; } catch { return () => {}; }
  if (obj[name] !== w) return () => {};
  return () => {
    on = false;
    if (obj[name] === w) try { if (had) obj[name] = orig; else delete obj[name]; } catch {}
  };
}

let Picker = null;
function folderPicker() {
  if (!Picker && typeof FuzzySuggestModal === 'function') {
    Picker = class extends FuzzySuggestModal {
      constructor(app, o) {
        super(app);
        this.o = o;
        this.limit = 400;
        this.setPlaceholder?.(o.placeholder);
      }
      getItems() { return this.o.folders; }
      getItemText(f) { return this.o.text(f); }
      onChooseItem(f) { this.o.choose(f); }
    };
  }
  return Picker;
}

const adapterSupported = (a) => typeof FileSystemAdapter === 'function'
  && a instanceof FileSystemAdapter
  && ADAPTER_METHODS.every((m) => typeof a[m] === 'function')
  && typeof a.fsPromises?.readdir === 'function';

const installHiddenAdapter = (a, shows, onOrig) => (
  adapterSupported(a) ? wrapMethod(a, 'reconcileDeletion', (o) => { onOrig?.(o); return revealHidden(o, shows); }) : () => {}
);

async function reconcileHiddenOnAdapter(p, origDel) {
  const stop = () => p.unloading || p.hiddenActive === false;
  const v = p.app.vault;
  const a = v?.adapter;
  if (stop() || !adapterSupported(a) || !origDel) return;
  const drop = v.getAllLoadedFiles()
    .filter((x) => isHiddenPath(x.path) && !p.showsHidden(x.path))
    .sort((x, y) => x.path.length - y.path.length);
  for (const i of drop) {
    if (stop()) return;
    if (v.getAbstractFileByPath(i.path) === i) await a.queue(() => origDel.call(a, a.getRealPath(i.path), i.path, true));
  }
  if (stop() || (!p.settings.showHidden && !(p.showRules ?? []).length)) return;
  const deep = p.settings.showHidden || (p.showRules ?? []).some((r) => !r.anchored || r.text.replace(/^!?\s*\/*/, '').includes('/'));
  let t0 = nowMs();
  for (const f of v.getAllLoadedFiles().filter((i) => i instanceof TFolder && (deep || isRoot(i) || isHiddenPath(i.path)))) {
    if (stop()) return;
    const inH = !isRoot(f) && isHiddenPath(f.path);
    let names;
    try { names = await a.fsPromises.readdir(a.getFullPath(f.path)); } catch { continue; }
    for (const n of names) {
      if (stop()) return;
      if (!inH && n[0] !== '.') continue;
      const ip = normalizePath(isRoot(f) ? n : `${f.path}/${n}`);
      if (p.showsHidden(ip) && !p.vaultItem(ip)) await a.queue(() => a.reconcileInternalFile(ip));
    }
    if (nowMs() - t0 > YIELD_MS) {
      await yieldToFrame();
      if (stop()) return;
      t0 = nowMs();
    }
  }
}

function restoreHiddenOnUnload(app, origDel) {
  const a = app?.vault?.adapter;
  if (!adapterSupported(a) || !origDel) return;
  for (const i of app.vault.getAllLoadedFiles()) {
    if (isHiddenPath(i.path) && !isHiddenPath(parentOf(i.path))) {
      a.queue(() => origDel.call(a, a.getRealPath(i.path), i.path, true))
        .catch((e) => console.error('Orbit Split View: could not hide', i.path, e));
    }
  }
}

const hasExplorerHooks = (proto) => Boolean(proto) && EXPLORER_METHODS.every((m) => typeof proto[m] === 'function');

function listingKey(p, v, s, scope, target) {
  const { classifier: c, settings: cfg } = p;
  const rev = p.reveals?.size ? [...p.reveals].join('|') : '';
  const m = p.modeOf(v);
  const stamp = typeof c?.listingStamp === 'function' ? c.listingStamp(target) : c?.generation ?? 0;
  return [
    stamp,
    rev ? c?.generation ?? 0 : 0,
    TIME_ORDERS.has(v.sortOrder) ? p.sortVersion ?? 0 : 0,
    s,
    scope ? scope.path : '',
    v.sortOrder ?? '',
    (m.record ? 1 : 0) | (m.audit ? 2 : 0) | (m.review ? 4 : 0),
    cfg?.newestFirst ? 1 : 0,
    rev,
    cfg?.hiddenExtensions?.join(',') ?? '',
    cfg?.switcher ?? '',
    cfg?.layout ?? '',
  ].join('\0');
}

function sortedFolderItems(p, v, folder, orig, caches) {
  const s = p.viewSection(v);
  if (!s) {
    const items = orig.call(v, folder);
    if (!Array.isArray(items)) return items;
    const kept = items.filter((i) => !p.hidesExtension(i.file));
    return p.settings.newestFirst ? p.newestFirst(kept) : kept;
  }
  const scope = p.scopeFolder(v);
  const root = isRoot(folder);
  if ((scope && folder === scope) || (!root && !p.mayList(v, folder, s, scope))) return [];
  const tgt = scope && root ? scope : folder;
  const filt = Boolean(v.tree?.filter);
  const ch = tgt?.children;
  const can = !filt && Array.isArray(ch) && Boolean(v.fileItems);
  const fin = (shown, sorted, empty) => {
    for (const i of shown) p.markKind(i, s);
    if (s === AGENT && root) {
      const el = p.containerOf(v);
      if (el && el._orbitEmpty !== empty) {
        el._orbitEmpty = empty;
        el.toggleClass?.('split-explorer-is-empty', empty);
      }
    }
    if (root && p.rows.has(v)) p.paintRow(v);
    return can ? sorted.slice() : sorted;
  };
  let vc = null;
  let key = null;
  if (can) {
    vc = caches.get(v) ?? caches.set(v, new WeakMap()).get(v);
    key = listingKey(p, v, s, scope, tgt);
    const h = vc.get(folder);
    const len = ch.length;
    if (h && h.key === key && h.tgt === tgt && h.fi === v.fileItems && h.len === len && h.f === (len ? ch[0] : null) && h.l === (len ? ch[len - 1] : null)) {
      return fin(h.shown, h.sorted, !h.shown.length);
    }
  }
  const items = orig.call(v, tgt);
  if (!Array.isArray(items)) return items;
  const shown = items.filter((i) => !p.hidesExtension(i.file) && p.listed(v, i.file, s, scope));
  const sorted = p.settings.newestFirst ? p.newestFirst(shown) : shown;
  if (can) vc.set(folder, { key, tgt, fi: v.fileItems, len: ch.length, f: ch[0] ?? null, l: ch[ch.length - 1] ?? null, shown, sorted });
  return fin(shown, sorted, !shown.length && !filt);
}

function patchExplorerPrototype(p, proto) {
  if (!hasExplorerHooks(proto)) {
    const miss = proto ? EXPLORER_METHODS.filter((m) => typeof proto[m] !== 'function') : EXPLORER_METHODS;
    reportFail(p, 'explorer', new Error(`The file explorer lacks ${miss.join(', ')}.`));
    return false;
  }
  const out = (v, i) => Boolean(p.viewSection(v) && i && !p.listed(v, i));
  const caches = new WeakMap();
  const rev = (o) => function (...a) {
    const prev = p.revealing;
    p.revealing = true;
    try { return o.apply(this, a); } finally { p.revealing = prev; }
  };
  const closeSpecial = (v, h) => guarded(p, h, () => { if (p.isSpecialListOpen?.(v)) p.closeSpecialList?.(v); });
  const hooks = {
    getSortedFolderItems: (o) => function (f) {
      return guarded(p, 'getSortedFolderItems', () => sortedFolderItems(p, this, f, o, caches), undefined) ?? o.call(this, f);
    },
    onFileOpen: (o) => function (f) { return o.call(this, guarded(p, 'onFileOpen', () => (out(this, f) ? null : f), f)); },
    revealActiveFile: (o) => function () {
      return guarded(p, 'revealActiveFile', () => out(this, this.activeDom?.file) || Boolean(p.isSpecialListOpen?.(this)), false) ? undefined : rev(o).call(this);
    },
    revealInFolder: (o) => function (f) {
      if (guarded(p, 'revealInFolder', () => out(this, f), false)) {
        if (!p.routingReveal) {
          p.routingReveal = true;
          void revealInPane(p, f).then((ok) => {
            const v = !ok && p.paneView('upper');
            if (v && !out(v, f)) rev(o).call(v, f);
          }).catch((e) => reportFail(p, 'revealInFolder', e)).finally(() => { p.routingReveal = false; });
        }
        return undefined;
      }
      closeSpecial(this, 'revealInFolder');
      return rev(o).call(this, f);
    },
    afterCreate: (o) => function (f, nl) {
      const owner = guarded(p, 'afterCreate', () => (f ? p.created.get(f) ?? null : null), null);
      if (guarded(p, 'afterCreate', () => Boolean(owner && owner !== this && p.explorerViews().includes(owner)), false)) return owner.afterCreate(f, nl);
      guarded(p, 'afterCreate', () => {
        if (p.isSpecialListOpen?.(this)) p.closeSpecialList?.(this);
        const s = p.viewSection(this);
        if (s && f) {
          if (p.isPanes() && p.paneOf(this) !== AGENT) p.scopeTo(this, f);
          p.uncover(this, f, s);
        }
      });
      return o.call(this, f, nl);
    },
    handlePaste: (o) => async function (event) {
      const raw = p.splitActive && event.clipboardData?.getData?.('obsidian/files');
      if (!raw) return o.call(this, event);
      event.preventDefault?.();
      event.stopPropagation?.();
      try {
        const paths = await p.pasteItems(this, JSON.parse(raw));
        if (!paths?.length) return;
        for (const item of this.itemsBeingCut ?? []) item.selfEl?.removeClass?.('is-cut');
        this.itemsBeingCut = [];
        const rows = paths.map((path) => this.fileItems?.[path]).filter(Boolean);
        this.tree.clearSelectedDoms?.();
        for (const row of rows) this.tree.selectItem?.(row);
        if (rows.length) {
          this.tree.setFocusedItem?.(rows[0], true);
          this.revealInFolder(rows[0].file);
        }
      } catch (err) {
        if (!p._blockedWrite(err)) {
          p.fail('paste.failed', 'could not finish pasting', err, undefined, 'warn');
          new Notice(translate('Could not finish pasting. Your original files are safe.'));
        }
      }
    },
    startRenameFile: (o) => function (f, ...r) {
      const ref = p.splitActive && f ? p.mayChange('rename', f) : null;
      if (ref) {
        p.noticeRefusal(ref);
        return Promise.resolve();
      }
      closeSpecial(this, 'startRenameFile');
      return o.call(this, f, ...r);
    },
    saveRename: (o) => async function (...a) {
      const f = this.fileBeingRenamed;
      const item = f ? this.fileItems?.[f.path] : null;
      const name = item?.innerEl?.getText?.()?.trim?.();
      if (p.splitActive && f && name && typeof f.getNewPathAfterRename === 'function') {
        const to = f.getNewPathAfterRename(name);
        const ref = to === f.path ? null : p.mayChange('rename', f, to);
        if (ref) {
          if (typeof this.displayError === 'function') this.displayError(p.refusalText(ref), item);
          else p.noticeRefusal(ref);
          return false;
        }
      }
      return o.apply(this, a);
    },
    createAbstractFile: (o) => async function (k, par, ...r) {
      if (k !== 'folder' && k !== 'file') return o.call(this, k, par, ...r);
      const s = p.splitActive ? p.viewSection(this) : null;
      if (s) {
        if (p.headerClick === this || !par || isRoot(par)) par = guarded(p, 'createAbstractFile', () => p.targetFolder(p.paneOf(this), { picked: true }), par);
        else guarded(p, 'createAbstractFile', () => p.setTarget(this, par));
      }
      await p.whenReady();
      const make = (f) => {
        const ref = p.createRefusal(k, f, s);
        if (ref) return p.noticeRefusal(ref);
        p.creatingView = s ? this : null;
        try { return o.call(this, k, f, ...r); } finally { p.creatingView = null; }
      };
      return s && !par ? p.choosePaneFolder(this, k, make) : make(par);
    },
  };
  for (const [m, fn] of Object.entries(hooks)) if (typeof proto[m] === 'function') p.register(wrapMethod(proto, m, fn));
  return true;
}

async function revealInPane(p, f) {
  if (!p.splitActive || p.isUnified() || !f) return false;
  const s = p.classifier.revealSection(f);
  const pane = s === AGENT ? AGENT : p.isPanes() ? p.paneOfPath(f.path) : 'upper';
  const v = p.paneView(pane);
  if (!v) return false;
  if (p.isPanes() && pane !== AGENT) p.scopeTo(v, f);
  p.uncover(v, f, s);
  if (pane === 'upper') {
    v.sort?.();
    return false;
  }
  await p.app.workspace.revealLeaf(v.leaf);
  p.app.workspace.setActiveLeaf(v.leaf, { focus: true });
  v.sort?.();
  v.revealInFolder?.(f);
  return true;
}

function patchCoreRevealCommand(p) {
  const inst = p.app?.internalPlugins?.plugins?.[CORE_VIEW]?.instance;
  if (typeof inst?.revealInFolder !== 'function') return () => {};
  return wrapMethod(inst, 'revealInFolder', (o) => async function (f) {
    let ok = false;
    try { ok = await revealInPane(p, f); } catch (e) { reportFail(p, 'revealInFolder', e); }
    return ok ? undefined : o.call(this, f);
  });
}

function watchFileManagerCreation(p, guard) {
  const fm = p.app?.fileManager;
  if (!fm) return;
  const picked = (h, pane) => (pane ? guarded(p, h, () => p.targetFolder(pane, { picked: true }), null) : null);
  if (typeof fm.getNewFileParent === 'function') {
    p.register(wrapMethod(fm, 'getNewFileParent', (o) => function (...a) {
      return p.allowedParent(picked('getNewFileParent', guarded(p, 'getNewFileParent', () => p.activePane(), null)) || o.apply(this, a));
    }));
  }
  const watch = (m, kindOf) => typeof fm[m] === 'function' && p.register(wrapMethod(fm, m, (o) => async function (par, ...r) {
    const asking = p.creatingView;
    const { pane, v, s } = guarded(p, m, () => {
      const act = asking ? p.paneOf(asking) : p.activePane();
      const pv = asking ?? (act ? p.paneView(act) : null);
      return { pane: act, v: pv, s: pv ? p.viewSection(pv) : null };
    }, {});
    const named = m === 'createNewFile' && typeof r[0] === 'string' && /[/\\]/.test(r[0]);
    const chosen = !named && Boolean(pane) && (par == null || Boolean(asking));
    const wanted = named ? par : par ?? picked(m, pane);
    await p.whenReady();
    const f = named ? wanted : p.allowedParent(wanted);
    const base = f && !isRoot(f) ? `${f.path}/` : '';
    const ref = named ? guard.refusalIn(parentOf(base + normalizePath(r[0].trim()))) : p.createRefusal(kindOf(r), f, chosen ? s : null);
    if (ref) {
      p.noticeRefusal(ref);
      throw new Error(p.refusalText(ref));
    }
    const item = await guard.creating(() => o.call(this, f, ...r));
    if (item instanceof TFile || item instanceof TFolder) guarded(p, m, () => p.claimCreated(item, chosen ? v : null, chosen ? s : null));
    return item;
  }));
  watch('createNewFile', ([n, e]) => String(e || (String(n ?? '').includes('.') ? String(n).split('.').pop() : '') || 'md').toLowerCase());
  watch('createNewFolder', () => 'folder');
}

async function processVaultRules(adapter, change, check) {
  const path = VAULT_RULES_FILE;
  const exists = await adapter.exists(path);
  check(exists);
  const base = adapter.getBasePath?.();
  if (!base) {
    if (!exists) await adapter.append(path, '');
    return adapter.process(path, (text) => change(!exists && !text ? null : text));
  }
  const { assertPhysicalPath, atomicWriteFile } = require('../storage/vault-paths');
  const allowHiddenRoots = [path];
  const fs = require('node:fs');
  const read = async () => {
    assertPhysicalPath(base, path, { allowHiddenRoots });
    try { return await fs.promises.readFile(adapter.getFullPath(path), 'utf8'); }
    catch (err) { if (err.code === 'ENOENT' && fs.existsSync(base)) return null; throw err; }
  };
  await adapter.queue(async () => {
    const before = await read();
    const after = change(before);
    if (before === after) return;
    const current = async () => {
      if (await read() !== before) throw new Error('The vault rules changed on disk. Reload before saving.');
      check();
      return true;
    };
    await atomicWriteFile(adapter, path, after, { allowHiddenRoots, current });
  });
}

async function moveVaultItem(app, item, to, { preserveLinks = true } = {}) {
  if (!preserveLinks && typeof app?.vault?.rename === 'function') return app.vault.rename(item, to);
  if (typeof app?.fileManager?.renameFile === 'function') return app.fileManager.renameFile(item, to);
  if (typeof app?.vault?.rename === 'function') return app.vault.rename(item, to);
  throw new Error('No vault rename method is available.');
}

async function removeEmptyFolderOnDisk(app, f, p, check) {
  const a = app.vault.adapter;
  let refused = null;
  const allow = () => {
    try { check(); } catch (e) {
      refused = e;
      throw e;
    }
  };
  try {
    const l = await a.list(p);
    if (l.files.length || l.folders.length) return false;
    if (typeof a.fsPromises?.rmdir === 'function' && typeof a.getFullPath === 'function' && typeof a.queue === 'function' && typeof a.reconcileInternalFile === 'function') {
      return await a.queue(async () => {
        allow();
        if (f.children.length) return false;
        await a.fsPromises.rmdir(a.getFullPath(p));
        await a.reconcileInternalFile(p);
        return true;
      });
    }
    allow();
    if (f.children.length) return false;
    await app.vault.delete(f, true);
    return true;
  } catch (e) {
    if (refused) throw refused;
    if (e?.code !== 'ENOTEMPTY' && e?.code !== 'EEXIST') console.error('Orbit Split View: could not remove', p, e);
    return false;
  }
}

function watchTreeSearch(v, wrapped, onToggle) {
  const t = v?.tree;
  if (!t || typeof t.setSearchFilter !== 'function' || wrapped.has(t)) return () => {};
  wrapped.add(t);
  return wrapMethod(t, 'setSearchFilter', (o) => function (...a) {
    const prev = this.filter;
    const res = o.apply(this, a);
    if (Boolean(prev) !== (this.filter !== prev ? Boolean(this.filter) : Boolean(a[0]))) {
      guarded(null, 'setSearchFilter', () => onToggle?.(v, Boolean(this.filter)));
    }
    return res;
  });
}

async function expandAllNonBlocking(v, col, canceled = () => false) {
  const t = v?.tree;
  if (!t) return;
  if (col) {
    t.setCollapseAll?.(true);
    return;
  }
  const ls = v.fileItems && typeof v.fileItems === 'object' ? Object.values(v.fileItems).filter((fi) => typeof fi?.setCollapsed === 'function' && fi.collapsed) : [];
  if (!ls.length) {
    t.setCollapseAll?.(false);
    return;
  }
  let t0 = nowMs();
  for (const fi of ls) {
    if (canceled()) return;
    await fi.setCollapsed(false);
    if (nowMs() - t0 > YIELD_MS) {
      await yieldToFrame();
      t0 = nowMs();
    }
  }
}

function iconicApi(app) {
  const plugin = app?.plugins?.getPlugin?.('iconic');
  const manager = plugin?.fileIconManager;
  return typeof manager?.refreshChildIcons === 'function' && typeof plugin?.getFileItems === 'function' ? { plugin, manager } : null;
}

function attachIconicPlugin(app, st, onAll) {
  const info = iconicApi(app);
  if (!info) return null;
  if (st.manager !== info.manager) {
    st.unwrap?.();
    st.unwrap = wrapMethod(info.manager, 'refreshIcons', (o) => function (...a) {
      const r = o.apply(this, a);
      guarded(null, 'refreshIcons', () => onAll(info, a[0] === true));
      return r;
    });
    st.manager = info.manager;
  }
  return info;
}

function paintIconicView(v, ic, unl = false) {
  const root = v?.navFileContainerEl?.querySelector?.(':scope > div');
  if (!ic || !root) return;
  try {
    ic.manager.refreshChildIcons(ic.plugin.getFileItems(unl), Array.from(root.children).filter((e) => e.classList.contains('tree-item')), unl);
  } catch (e) {
    console.error('Orbit Split View: could not draw Iconic icons', e);
  }
}

function observeIconicView(app, v, watches, onPaint) {
  if (watches.has(v) || !iconicApi(app)) return;
  const root = v?.navFileContainerEl?.querySelector?.(':scope > div');
  if (!root || typeof MutationObserver !== 'function') return;
  const repaint = debounce(() => onPaint(v), 50, true);
  const observer = new MutationObserver((ms) => {
    if (ms.some((m) => m.type === 'attributes' || Array.from(m.addedNodes).some((n) => n instanceof HTMLElement && n.classList.contains('tree-item')))) repaint();
  });
  observer.observe(root, { subtree: true, childList: true, attributeFilter: ['data-path'] });
  watches.set(v, { observer, repaint });
  onPaint(v);
}

function nudgeGitPlugin(app) {
  const git = app?.plugins?.getPlugin?.(GIT_PLUGIN);
  if (!git) return;
  const deb = git.autoCommitDebouncer;
  if (typeof deb === 'function') {
    const prev = typeof window !== 'undefined' ? window.activeWindow : undefined;
    try {
      if (prev) window.activeWindow = window;
      deb.cancel?.();
      deb.call(git);
    } catch (e) {
      console.error('Orbit Split View: could not notify the Git plugin', e);
    } finally {
      if (prev) window.activeWindow = prev;
    }
  }
  app?.workspace?.trigger?.('obsidian-git:refresh');
}

const watchPluginEnable = (app, cb) => (
  typeof app?.plugins?.enablePlugin === 'function'
    ? wrapMethod(app.plugins, 'enablePlugin', (o) => async function (...a) {
      const r = await o.apply(this, a);
      guarded(null, 'enablePlugin', cb);
      return r;
    })
    : () => {}
);

module.exports = {
  wrapMethod, folderPicker, adapterSupported, installHiddenAdapter, reconcileHiddenOnAdapter, restoreHiddenOnUnload,
  hasExplorerHooks, patchExplorerPrototype, patchCoreRevealCommand, watchFileManagerCreation, moveVaultItem, processVaultRules,
  removeEmptyFolderOnDisk, watchTreeSearch, expandAllNonBlocking, iconicApi, attachIconicPlugin, paintIconicView,
  observeIconicView, nudgeGitPlugin, watchPluginEnable,
};
