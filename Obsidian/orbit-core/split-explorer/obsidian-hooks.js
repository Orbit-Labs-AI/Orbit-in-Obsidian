'use strict';

const {
  FileSystemAdapter,
  FuzzySuggestModal,
  TFile,
  TFolder,
  debounce,
  normalizePath,
} = require('obsidian');
const {
  ADAPTER_METHODS,
  AGENT,
  CORE_VIEW,
  EXPLORER_METHODS,
  GIT_PLUGIN,
  YIELD_MS,
  yieldToFrame,
} = require('./constants');
const { parentOf, revealHidden } = require('./hidden');
const { errorInfo, isHiddenPath } = require('./settings-core');
const { isRoot } = require('./classifier');

const MODIFIED_TIME_ORDERS = new Set(['byModifiedTime', 'byModifiedTimeReverse']);
const reportedHookFailures = new WeakMap();

function reportHookFailure(plugin, hook, error) {
  const reporter = plugin && typeof plugin === 'object' ? plugin : reportHookFailure;
  let reported = reportedHookFailures.get(reporter);
  if (!reported) reportedHookFailures.set(reporter, (reported = new Set()));
  if (reported.has(hook)) return;
  reported.add(hook);
  console.error("Orbit Split View: a hook failed; Obsidian's own behaviour applies", hook, error);
  try {
    plugin?.report?.('error', 'hook.failed', undefined, { hook, error: errorInfo(error) });
  } catch {}
}

function guarded(plugin, hook, decide, fallback) {
  try {
    return decide();
  } catch (error) {
    reportHookFailure(plugin, hook, error);
    return fallback;
  }
}

function assignableMethod(object, name) {
  for (let level = object; level; level = Object.getPrototypeOf(level)) {
    const descriptor = Object.getOwnPropertyDescriptor(level, name);
    if (!descriptor) continue;
    if (!('value' in descriptor) || descriptor.writable === false) return false;
    return level === object || Object.isExtensible(object);
  }
  return false;
}

function wrapMethod(object, name, factory) {
  if (!object || typeof object[name] !== 'function' || !assignableMethod(object, name)) return () => {};
  const original = object[name];
  const hadOwn = Object.prototype.hasOwnProperty.call(object, name);
  const replacement = factory(original);
  let active = true;
  const wrapper = function (...args) {
    return (active ? replacement : original).apply(this, args);
  };
  try {
    object[name] = wrapper;
  } catch {
    return () => {};
  }
  if (object[name] !== wrapper) return () => {};
  return () => {
    active = false;
    if (object[name] !== wrapper) return;
    try {
      if (hadOwn) object[name] = original;
      else delete object[name];
    } catch {}
  };
}

let FolderPicker = null;

function folderPicker() {
  if (FolderPicker || typeof FuzzySuggestModal !== 'function') return FolderPicker;
  FolderPicker = class extends FuzzySuggestModal {
    constructor(app, options) {
      super(app);
      this.options = options;
      this.limit = 400;
      this.setPlaceholder?.(options.placeholder);
    }

    getItems() { return this.options.folders; }

    getItemText(folder) { return this.options.text(folder); }

    onChooseItem(folder) { this.options.choose(folder); }
  };
  return FolderPicker;
}

function adapterSupported(adapter) {
  return typeof FileSystemAdapter === 'function'
    && adapter instanceof FileSystemAdapter
    && ADAPTER_METHODS.every((name) => typeof adapter[name] === 'function')
    && typeof adapter.fsPromises?.readdir === 'function';
}

function installHiddenAdapter(adapter, showsHidden, onOriginal) {
  if (!adapterSupported(adapter)) return () => {};
  return wrapMethod(adapter, 'reconcileDeletion', (original) => {
    onOriginal?.(original);
    return revealHidden(original, showsHidden);
  });
}

async function reconcileHiddenOnAdapter(plugin, originalReconcileDeletion) {
  if (plugin.hiddenActive === false) return;
  const { vault } = plugin.app;
  const adapter = vault?.adapter;
  if (!adapter || !adapterSupported(adapter) || !originalReconcileDeletion) return;

  const stale = vault.getAllLoadedFiles()
    .filter((item) => isHiddenPath(item.path) && !plugin.showsHidden(item.path))
    .sort((a, b) => a.path.length - b.path.length);
  for (const item of stale) {
    if (vault.getAbstractFileByPath(item.path) !== item) continue;
    await adapter.queue(() => originalReconcileDeletion.call(adapter, adapter.getRealPath(item.path), item.path, true));
  }
  if (!plugin.settings.showHidden && (plugin.showRules ?? []).length === 0) return;

  const deep = plugin.settings.showHidden
    || (plugin.showRules ?? []).some((rule) => !rule.anchored || rule.text.replace(/^!?\s*\/*/, '').includes('/'));
  const folders = vault.getAllLoadedFiles()
    .filter((item) => item instanceof TFolder && (deep || isRoot(item) || isHiddenPath(item.path)));
  let slice = typeof performance !== 'undefined' ? performance.now() : Date.now();
  for (const folder of folders) {
    if (plugin.hiddenActive === false) return;
    const insideHidden = !isRoot(folder) && isHiddenPath(folder.path);
    let names;
    try {
      names = await adapter.fsPromises.readdir(adapter.getFullPath(folder.path));
    } catch {
      continue;
    }
    for (const name of names) {
      if (!insideHidden && !name.startsWith('.')) continue;
      const itemPath = normalizePath(isRoot(folder) ? name : `${folder.path}/${name}`);
      if (!plugin.showsHidden(itemPath) || plugin.vaultItem(itemPath)) continue;
      await adapter.queue(() => adapter.reconcileInternalFile(itemPath));
    }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - slice > YIELD_MS) {
      await yieldToFrame();
      slice = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
  }
}

function restoreHiddenOnUnload(app, originalReconcileDeletion) {
  const adapter = app?.vault?.adapter;
  if (!adapterSupported(adapter) || !originalReconcileDeletion) return;
  const hidden = app.vault.getAllLoadedFiles()
    .filter((item) => isHiddenPath(item.path) && !isHiddenPath(parentOf(item.path)));
  for (const item of hidden) {
    adapter.queue(() => originalReconcileDeletion.call(adapter, adapter.getRealPath(item.path), item.path, true))
      .catch((error) => console.error('Orbit Split View: could not hide', item.path, error));
  }
}

function hasExplorerHooks(proto) {
  return Boolean(proto) && EXPLORER_METHODS.every((name) => typeof proto[name] === 'function');
}

function listingKey(plugin, view, section, scope, targetFolder) {
  const { classifier, settings } = plugin;
  const reveals = plugin.reveals?.size ? [...plugin.reveals].join('|') : '';
  const mode = plugin.modeOf(view);
  return [
    typeof classifier?.listingStamp === 'function' ? classifier.listingStamp(targetFolder) : classifier?.generation ?? 0,
    reveals ? classifier?.generation ?? 0 : 0,
    MODIFIED_TIME_ORDERS.has(view.sortOrder) ? plugin.sortVersion ?? 0 : 0,
    section,
    scope ? scope.path : '',
    view.sortOrder ?? '',
    (mode.record ? 1 : 0) | (mode.audit ? 2 : 0) | (mode.review ? 4 : 0),
    Boolean(settings?.newestFirst),
    reveals,
    settings?.hiddenExtensions?.length ? settings.hiddenExtensions.join(',') : '',
    settings?.switcher ?? '',
    settings?.layout ?? '',
  ];
}

function sameListingKey(a, b) {
  if (!a || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

function sortedFolderItems(plugin, view, folder, original, viewFolderCaches) {
  const section = plugin.viewSection(view);
  if (!section) {
    const items = original.call(view, folder);
    if (!Array.isArray(items)) return items;
    const kept = items.filter((item) => !plugin.hidesExtension(item.file));
    return plugin.settings.newestFirst ? plugin.newestFirst(kept) : kept;
  }
  const scope = plugin.scopeFolder(view);
  if (scope && folder === scope) return [];
  const root = isRoot(folder);
  if (!root && !plugin.mayList(view, folder, section, scope)) return [];
  const targetFolder = scope && root ? scope : folder;
  const activeFilter = Boolean(view.tree?.filter);
  const children = targetFolder?.children;
  const canCache = !activeFilter && Array.isArray(children) && Boolean(view.fileItems);
  let viewCache = null;
  let stateKey = null;
  if (canCache) {
    viewCache = viewFolderCaches.get(view);
    if (!viewCache) {
      viewCache = new WeakMap();
      viewFolderCaches.set(view, viewCache);
    }
    stateKey = listingKey(plugin, view, section, scope, targetFolder);
    const hit = viewCache.get(folder);
    const len = children.length;
    if (hit
      && sameListingKey(hit.key, stateKey)
      && hit.target === targetFolder
      && hit.fileItems === view.fileItems
      && hit.len === len
      && hit.first === (len ? children[0] : null)
      && hit.last === (len ? children[len - 1] : null)) {
      for (let i = 0; i < hit.shown.length; i++) plugin.markKind(hit.shown[i], section);
      if (section === AGENT && root) markEmpty(plugin, view, hit.shown.length === 0);
      if (root && plugin.rows.has(view)) plugin.paintRow(view);
      return hit.sorted.slice();
    }
  }
  const items = original.call(view, targetFolder);
  if (!Array.isArray(items)) return items;
  const shown = items.filter((item) => !plugin.hidesExtension(item.file) && plugin.listed(view, item.file, section, scope));
  for (let i = 0; i < shown.length; i++) plugin.markKind(shown[i], section);
  if (section === AGENT && root) markEmpty(plugin, view, shown.length === 0 && !activeFilter);
  if (root && plugin.rows.has(view)) plugin.paintRow(view);
  const sorted = plugin.settings.newestFirst ? plugin.newestFirst(shown) : shown;
  if (canCache) {
    const len = children.length;
    viewCache.set(folder, {
      key: stateKey,
      target: targetFolder,
      fileItems: view.fileItems,
      len,
      first: len ? children[0] : null,
      last: len ? children[len - 1] : null,
      shown,
      sorted,
    });
  }
  return canCache ? sorted.slice() : sorted;
}

function markEmpty(plugin, view, empty) {
  const container = plugin.containerOf(view);
  if (container && container._orbitEmpty !== empty) {
    container._orbitEmpty = empty;
    container.toggleClass?.('split-explorer-is-empty', empty);
  }
}

function patchExplorerPrototype(plugin, proto) {
  if (!hasExplorerHooks(proto)) {
    const missing = proto ? EXPLORER_METHODS.filter((name) => typeof proto[name] !== 'function') : [...EXPLORER_METHODS];
    reportHookFailure(plugin, 'explorer', new Error(`The file explorer lacks ${missing.join(', ')}.`));
    return false;
  }

  const outside = (view, item) => Boolean(plugin.viewSection(view) && item && !plugin.listed(view, item));
  const viewFolderCaches = new WeakMap();

  plugin.register(wrapMethod(proto, 'getSortedFolderItems', (original) => function (folder) {
    try {
      return sortedFolderItems(plugin, this, folder, original, viewFolderCaches);
    } catch (error) {
      reportHookFailure(plugin, 'getSortedFolderItems', error);
      return original.call(this, folder);
    }
  }));

  plugin.register(wrapMethod(proto, 'onFileOpen', (original) => function (file) {
    return original.call(this, guarded(plugin, 'onFileOpen', () => (outside(this, file) ? null : file), file));
  }));

  const revealing = (original) => function (...args) {
    const before = plugin.revealing;
    plugin.revealing = true;
    try {
      return original.apply(this, args);
    } finally {
      plugin.revealing = before;
    }
  };

  plugin.register(wrapMethod(proto, 'revealActiveFile', (original) => function () {
    const skip = guarded(plugin, 'revealActiveFile', () => outside(this, this.activeDom?.file) || Boolean(plugin.isSpecialListOpen?.(this)), false);
    if (skip) return undefined;
    return revealing(original).call(this);
  }));

  plugin.register(wrapMethod(proto, 'revealInFolder', (original) => function (file) {
    if (guarded(plugin, 'revealInFolder', () => outside(this, file), false)) {
      if (!plugin.routingReveal) {
        plugin.routingReveal = true;
        void revealInPane(plugin, file).then((revealed) => {
          if (revealed) return;
          const view = plugin.paneView('upper');
          if (view && !outside(view, file)) revealing(original).call(view, file);
        }).catch((error) => reportHookFailure(plugin, 'revealInFolder', error)).finally(() => { plugin.routingReveal = false; });
      }
      return undefined;
    }
    guarded(plugin, 'revealInFolder', () => {
      if (plugin.isSpecialListOpen?.(this)) plugin.closeSpecialList?.(this);
    });
    return revealing(original).call(this, file);
  }));

  plugin.register(wrapMethod(proto, 'afterCreate', (original) => function (file, newLeaf) {
    const ownerNode = guarded(plugin, 'afterCreate', () => (file ? plugin.created.get(file) ?? null : null), null);
    const redirect = guarded(plugin, 'afterCreate', () => Boolean(ownerNode && ownerNode !== this && plugin.explorerViews().includes(ownerNode)), false);
    if (redirect) return ownerNode.afterCreate(file, newLeaf);
    guarded(plugin, 'afterCreate', () => {
      if (plugin.isSpecialListOpen?.(this)) plugin.closeSpecialList?.(this);
      const section = plugin.viewSection(this);
      if (section && file) {
        if (plugin.isPanes() && plugin.paneOf(this) !== AGENT) plugin.scopeTo(this, file);
        plugin.uncover(this, file, section);
      }
    });
    return original.call(this, file, newLeaf);
  }));

  if (typeof proto.startRenameFile === 'function') {
    plugin.register(wrapMethod(proto, 'startRenameFile', (original) => function (file, ...rest) {
      const refusal = plugin.splitActive && file ? plugin.mayChange('rename', file) : null;
      if (refusal) {
        plugin.noticeRefusal(refusal);
        return Promise.resolve();
      }
      guarded(plugin, 'startRenameFile', () => {
        if (plugin.isSpecialListOpen?.(this)) plugin.closeSpecialList?.(this);
      });
      return original.call(this, file, ...rest);
    }));
  }

  if (typeof proto.saveRename === 'function') {
    plugin.register(wrapMethod(proto, 'saveRename', (original) => async function (...args) {
      const file = this.fileBeingRenamed;
      const item = file ? this.fileItems?.[file.path] : null;
      const name = item?.innerEl?.getText?.()?.trim?.();
      if (plugin.splitActive && file && name && typeof file.getNewPathAfterRename === 'function') {
        const to = file.getNewPathAfterRename(name);
        const refusal = to === file.path ? null : plugin.mayChange('rename', file, to);
        if (refusal) {
          if (typeof this.displayError === 'function') this.displayError(plugin.refusalText(refusal), item);
          else plugin.noticeRefusal(refusal);
          return false;
        }
      }
      return original.apply(this, args);
    }));
  }

  if (typeof proto.createAbstractFile === 'function') {
    plugin.register(wrapMethod(proto, 'createAbstractFile', (original) => function (kind, parent, ...rest) {
      if (kind !== 'folder' && kind !== 'file') return original.call(this, kind, parent, ...rest);
      const section = plugin.splitActive ? plugin.viewSection(this) : null;
      const create = (folder) => {
        const refusal = plugin.createRefusal(kind, folder, section);
        if (refusal) {
          plugin.noticeRefusal(refusal);
          return Promise.resolve();
        }
        return original.call(this, kind, folder, ...rest);
      };
      if (!section) return create(parent);
      const hostParent = parent;
      if (plugin.headerClick === this || !parent || isRoot(parent)) {
        parent = guarded(plugin, 'createAbstractFile', () => plugin.targetFolder(plugin.paneOf(this), { picked: true }), hostParent);
      } else guarded(plugin, 'createAbstractFile', () => plugin.setTarget(this, parent));
      if (parent) return create(parent);
      plugin.choosePaneFolder(this, kind, create);
      return Promise.resolve();
    }));
  }

  return true;
}

async function revealInPane(plugin, file) {
  if (!plugin.splitActive || plugin.isUnified() || !file) return false;
  const section = plugin.classifier.revealSection(file);
  const pane = section === AGENT ? AGENT : plugin.isPanes() ? plugin.paneOfPath(file.path) : 'upper';
  const view = plugin.paneView(pane);
  if (!view) return false;
  if (plugin.isPanes() && pane !== AGENT) plugin.scopeTo(view, file);
  plugin.uncover(view, file, section);
  if (pane === 'upper') {
    view.sort?.();
    return false;
  }
  await plugin.app.workspace.revealLeaf(view.leaf);
  plugin.app.workspace.setActiveLeaf(view.leaf, { focus: true });
  view.sort?.();
  view.revealInFolder?.(file);
  return true;
}

function patchCoreRevealCommand(plugin) {
  const instance = plugin.app?.internalPlugins?.plugins?.[CORE_VIEW]?.instance;
  if (typeof instance?.revealInFolder !== 'function') return () => {};
  return wrapMethod(instance, 'revealInFolder', (original) => async function (file) {
    let revealed = false;
    try {
      revealed = await revealInPane(plugin, file);
    } catch (error) {
      reportHookFailure(plugin, 'revealInFolder', error);
    }
    if (revealed) return undefined;
    return original.call(this, file);
  });
}

function watchFileManagerCreation(plugin) {
  const manager = plugin.app?.fileManager;
  if (!manager) return;
  if (typeof manager.getNewFileParent === 'function') {
    plugin.register(wrapMethod(manager, 'getNewFileParent', (original) => function (...args) {
      const target = guarded(plugin, 'getNewFileParent', () => {
        const pane = plugin.activePane();
        return pane ? plugin.targetFolder(pane, { picked: true }) : null;
      }, null);
      return plugin.allowedParent(target || original.apply(this, args));
    }));
  }
  const watch = (name, kindOf) => {
    if (typeof manager[name] !== 'function') return;
    plugin.register(wrapMethod(manager, name, (original) => async function (parent, ...rest) {
      const { pane, view, section } = guarded(plugin, name, () => {
        const active = plugin.activePane();
        const paneView = active ? plugin.paneView(active) : null;
        return { pane: active, view: paneView, section: paneView ? plugin.viewSection(paneView) : null };
      }, { pane: null, view: null, section: null });
      const chosen = parent == null && Boolean(pane);
      const target = parent ?? (pane ? guarded(plugin, name, () => plugin.targetFolder(pane, { picked: true }), null) : null);
      const folder = plugin.allowedParent(target ?? null);
      const refusal = plugin.createRefusal(kindOf(rest), folder, section);
      if (refusal) {
        plugin.noticeRefusal(refusal);
        throw new Error(plugin.refusalText(refusal));
      }
      const item = await original.call(this, folder, ...rest);
      if (item instanceof TFile || item instanceof TFolder) guarded(plugin, name, () => plugin.claimCreated(item, chosen ? view : null, chosen ? section : null));
      return item;
    }));
  };
  watch('createNewFile', ([name, extension]) => String(extension || (String(name ?? '').includes('.') ? String(name).split('.').pop() : '') || 'md').toLowerCase());
  watch('createNewFolder', () => 'folder');
}

async function moveVaultItem(app, item, to, { preserveLinks = true } = {}) {
  if (!preserveLinks && typeof app?.vault?.rename === 'function') {
    return app.vault.rename(item, to);
  }
  if (typeof app?.fileManager?.renameFile === 'function') {
    return app.fileManager.renameFile(item, to);
  }
  if (typeof app?.vault?.rename === 'function') {
    return app.vault.rename(item, to);
  }
  throw new Error('No vault rename method is available.');
}

async function removeEmptyFolderOnDisk(app, folder, path) {
  const { adapter } = app.vault;
  try {
    const listed = await adapter.list(path);
    if (listed.files.length || listed.folders.length) return false;
    if (typeof adapter.fsPromises?.rmdir === 'function' && typeof adapter.getFullPath === 'function'
      && typeof adapter.queue === 'function' && typeof adapter.reconcileInternalFile === 'function') {
      await adapter.queue(async () => {
        await adapter.fsPromises.rmdir(adapter.getFullPath(path));
        await adapter.reconcileInternalFile(path);
      });
    } else {
      await app.vault.delete(folder, true);
    }
    return true;
  } catch (error) {
    if (error?.code !== 'ENOTEMPTY' && error?.code !== 'EEXIST') console.error('Orbit Split View: could not remove', path, error);
    return false;
  }
}

function watchTreeSearch(view, wrappedTrees, onToggle) {
  const tree = view?.tree;
  if (!tree || typeof tree.setSearchFilter !== 'function' || wrappedTrees.has(tree)) return () => {};
  wrappedTrees.add(tree);
  return wrapMethod(tree, 'setSearchFilter', (original) => function (...args) {
    const prevFilter = this.filter;
    const before = Boolean(prevFilter);
    const result = original.apply(this, args);
    const after = this.filter !== prevFilter ? Boolean(this.filter) : Boolean(args[0]);
    if (before !== after) guarded(null, 'setSearchFilter', () => onToggle?.(view, after));
    return result;
  });
}

async function expandAllNonBlocking(view, collapsed, isCanceled = () => false) {
  const tree = view?.tree;
  if (!tree) return;
  if (collapsed) {
    tree.setCollapseAll?.(true);
    return;
  }
  const fileItems = view.fileItems && typeof view.fileItems === 'object' ? Object.values(view.fileItems) : [];
  const expandable = fileItems.filter((fi) => fi && typeof fi.setCollapsed === 'function' && fi.collapsed);
  if (expandable.length === 0) {
    tree.setCollapseAll?.(false);
    return;
  }
  let slice = typeof performance !== 'undefined' ? performance.now() : Date.now();
  for (const fi of expandable) {
    if (isCanceled()) return;
    await fi.setCollapsed(false);
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - slice > YIELD_MS) {
      await yieldToFrame();
      slice = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
  }
}

function iconicApi(app) {
  const plugin = app?.plugins?.getPlugin?.('iconic');
  const manager = plugin?.fileIconManager;
  if (typeof manager?.refreshChildIcons !== 'function' || typeof plugin?.getFileItems !== 'function') return null;
  return { plugin, manager };
}

function attachIconicPlugin(app, state, onRepaintAll) {
  const info = iconicApi(app);
  if (!info) return null;
  const { plugin, manager } = info;
  if (state.manager !== manager) {
    state.unwrap?.();
    state.unwrap = wrapMethod(manager, 'refreshIcons', (original) => function (...args) {
      const result = original.apply(this, args);
      guarded(null, 'refreshIcons', () => onRepaintAll({ plugin, manager }, args[0] === true));
      return result;
    });
    state.manager = manager;
  }
  return info;
}

function paintIconicView(view, iconic, unloading = false) {
  const root = view?.navFileContainerEl?.querySelector?.(':scope > div');
  if (!iconic || !root) return;
  try {
    const rows = Array.from(root.children).filter((el) => el.classList.contains('tree-item'));
    iconic.manager.refreshChildIcons(iconic.plugin.getFileItems(unloading), rows, unloading);
  } catch (error) {
    console.error('Orbit Split View: could not draw Iconic icons', error);
  }
}

function observeIconicView(app, view, watches, onPaintNeeded) {
  if (watches.has(view) || !iconicApi(app)) return;
  const root = view?.navFileContainerEl?.querySelector?.(':scope > div');
  if (!root || typeof MutationObserver !== 'function') return;
  const repaint = debounce(() => onPaintNeeded(view), 50, true);
  const observer = new MutationObserver((mutations) => {
    const relevant = mutations.some((mutation) => mutation.type === 'attributes'
      || Array.from(mutation.addedNodes).some((node) => node instanceof HTMLElement && node.classList.contains('tree-item')));
    if (relevant) repaint();
  });
  observer.observe(root, { subtree: true, childList: true, attributeFilter: ['data-path'] });
  watches.set(view, { observer, repaint });
  onPaintNeeded(view);
}

function nudgeGitPlugin(app) {
  const git = app?.plugins?.getPlugin?.(GIT_PLUGIN);
  if (!git) return;
  const debouncer = git.autoCommitDebouncer;
  if (typeof debouncer === 'function') {
    const previous = typeof window !== 'undefined' ? window.activeWindow : undefined;
    try {
      if (previous) window.activeWindow = window;
      debouncer.cancel?.();
      debouncer.call(git);
    } catch (error) {
      console.error('Orbit Split View: could not notify the Git plugin', error);
    } finally {
      if (previous) window.activeWindow = previous;
    }
  }
  app?.workspace?.trigger?.('obsidian-git:refresh');
}

function watchPluginEnable(app, callback) {
  const plugins = app?.plugins;
  if (typeof plugins?.enablePlugin !== 'function') return () => {};
  return wrapMethod(plugins, 'enablePlugin', (original) => async function (...args) {
    const result = await original.apply(this, args);
    guarded(null, 'enablePlugin', callback);
    return result;
  });
}

module.exports = {
  wrapMethod,
  folderPicker,
  adapterSupported,
  installHiddenAdapter,
  reconcileHiddenOnAdapter,
  restoreHiddenOnUnload,
  hasExplorerHooks,
  patchExplorerPrototype,
  patchCoreRevealCommand,
  watchFileManagerCreation,
  moveVaultItem,
  removeEmptyFolderOnDisk,
  watchTreeSearch,
  expandAllNonBlocking,
  iconicApi,
  attachIconicPlugin,
  paintIconicView,
  observeIconicView,
  nudgeGitPlugin,
  watchPluginEnable,
};
