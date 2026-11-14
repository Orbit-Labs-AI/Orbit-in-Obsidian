'use strict';

const {
  FileSystemAdapter,
  FuzzySuggestModal,
  TFile,
  TFolder,
  debounce,
  normalizePath,
  setIcon,
} = require('obsidian');
const {
  ADAPTER_METHODS,
  AGENT,
  CORE_VIEW,
  EXPLORER_METHODS,
  GIT_PLUGIN,
  YIELD_MS,
  createDetachedDiv,
  yieldToFrame,
} = require('./constants');
const { parentOf, revealHidden } = require('./hidden');
const { isHiddenPath } = require('./settings-core');
const { isRoot } = require('./classifier');
const { getT } = require('./strings-core');

// Replaces object[name] with factory(original) and returns an uninstaller. If something
// else wraps the method after us, uninstalling keeps its wrapper and turns ours into a
// pass-through, so neither change is lost.
function wrapMethod(object, name, factory) {
  if (!object || typeof object[name] !== 'function') return () => {};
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

let FolderPicker = null;

// Lazily builds Obsidian's fuzzy folder picker class once needed.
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

// Wraps adapter.reconcileDeletion so allowed hidden entries enter Obsidian's vault index.
function installHiddenAdapter(adapter, showsHidden, onOriginal) {
  if (!adapterSupported(adapter)) return () => {};
  return wrapMethod(adapter, 'reconcileDeletion', (original) => {
    onOriginal?.(original);
    return revealHidden(original, showsHidden);
  });
}

// Syncs hidden items on disk into or out of Obsidian's in-memory vault index.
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

// Removes injected hidden items from Obsidian's vault index on unload without touching disk.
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

// Feature-guards and patches File Explorer prototype methods.
function patchExplorerPrototype(plugin, proto) {
  if (!hasExplorerHooks(proto)) return false;

  const outside = (view, item) => Boolean(plugin.viewSection(view) && item && !plugin.listed(view, item));

  plugin.register(wrapMethod(proto, 'getSortedFolderItems', (original) => function (folder) {
    const section = plugin.viewSection(this);
    if (!section) {
      const items = original.call(this, folder).filter((item) => !plugin.hidesExtension(item.file));
      return plugin.settings.newestFirst ? plugin.newestFirst(items) : items;
    }
    const scope = plugin.scopeFolder(this);
    if (scope && folder === scope) return [];
    const root = isRoot(folder);
    if (!root && !plugin.mayList(this, folder, section, scope)) return [];
    const items = original.call(this, scope && root ? scope : folder);
    const shown = items.filter((item) => !plugin.hidesExtension(item.file) && plugin.listed(this, item.file, section, scope));
    for (const item of shown) plugin.markKind(item, section);
    if (section === AGENT && root) {
      plugin.containerOf(this)?.toggleClass?.('split-explorer-is-empty', shown.length === 0 && !this.tree?.filter);
    }
    if (root && plugin.rows.has(this)) plugin.paintRow(this);
    return plugin.settings.newestFirst ? plugin.newestFirst(shown) : shown;
  }));

  plugin.register(wrapMethod(proto, 'onFileOpen', (original) => function (file) {
    return original.call(this, outside(this, file) ? null : file);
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
    if (outside(this, this.activeDom?.file) || plugin.isSpecialListOpen?.(this)) return undefined;
    return revealing(original).call(this);
  }));

  plugin.register(wrapMethod(proto, 'revealInFolder', (original) => function (file) {
    if (outside(this, file)) return undefined;
    if (plugin.isSpecialListOpen?.(this)) plugin.closeSpecialList?.(this);
    return revealing(original).call(this, file);
  }));

  plugin.register(wrapMethod(proto, 'afterCreate', (original) => function (file, newLeaf) {
    const ownerNode = file ? plugin.created.get(file) : null;
    if (ownerNode && ownerNode !== this && plugin.explorerViews().includes(ownerNode)) {
      return ownerNode.afterCreate(file, newLeaf);
    }
    if (plugin.isSpecialListOpen?.(this)) plugin.closeSpecialList?.(this);
    const section = plugin.viewSection(this);
    if (section && file) {
      if (ownerNode !== this) plugin.assignCreated(file, section);
      if (plugin.isPanes() && plugin.paneOf(this) !== AGENT) plugin.scopeTo(this, file);
      plugin.uncover(this, file, section);
    }
    return original.call(this, file, newLeaf);
  }));

  if (typeof proto.startRenameFile === 'function') {
    plugin.register(wrapMethod(proto, 'startRenameFile', (original) => function (file, ...rest) {
      const refusal = plugin.splitActive && file ? plugin.mayChange('rename', file) : null;
      if (refusal) {
        plugin.noticeRefusal(refusal);
        return Promise.resolve();
      }
      if (plugin.isSpecialListOpen?.(this)) plugin.closeSpecialList?.(this);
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
      if (plugin.headerClick === this || !parent || isRoot(parent)) parent = plugin.targetFolder(plugin.paneOf(this), { picked: true });
      else plugin.setTarget(this, parent);
      if (parent) return create(parent);
      plugin.choosePaneFolder(this, kind, create);
      return Promise.resolve();
    }));
  }

  return true;
}

// Routes Obsidian's "Reveal file in navigation" command to whichever pane lists the file.
function patchCoreRevealCommand(plugin) {
  const instance = plugin.app?.internalPlugins?.plugins?.[CORE_VIEW]?.instance;
  if (typeof instance?.revealInFolder !== 'function') return () => {};
  return wrapMethod(instance, 'revealInFolder', (original) => async function (file) {
    if (plugin.splitActive && !plugin.isUnified() && file) {
      const section = plugin.classifier.revealSection(file);
      const pane = section === AGENT ? AGENT : plugin.isPanes() ? plugin.paneOfPath(file.path) : 'upper';
      const view = plugin.paneView(pane);
      if (view) {
        if (plugin.isPanes() && pane !== AGENT) plugin.scopeTo(view, file);
        plugin.uncover(view, file, section);
        if (pane !== 'upper') {
          await plugin.app.workspace.revealLeaf(view.leaf);
          plugin.app.workspace.setActiveLeaf(view.leaf, { focus: true });
          view.sort?.();
          view.revealInFolder?.(file);
          return;
        }
        view.sort?.();
      }
    }
    return original.call(this, file);
  });
}

// Wraps fileManager creation hooks so notes/folders created from a focused pane land in its target.
function watchFileManagerCreation(plugin) {
  const manager = plugin.app?.fileManager;
  if (!manager) return;
  if (typeof manager.getNewFileParent === 'function') {
    plugin.register(wrapMethod(manager, 'getNewFileParent', (original) => function (...args) {
      const pane = plugin.activePane();
      return plugin.allowedParent((pane && plugin.targetFolder(pane, { picked: true })) || original.apply(this, args));
    }));
  }
  const watch = (name, kindOf) => {
    if (typeof manager[name] !== 'function') return;
    plugin.register(wrapMethod(manager, name, (original) => async function (parent, ...rest) {
      const pane = plugin.activePane();
      const view = pane ? plugin.paneView(pane) : null;
      const section = view ? plugin.viewSection(view) : null;
      const folder = plugin.allowedParent(parent ?? (pane && plugin.targetFolder(pane, { picked: true })) ?? null);
      const refusal = plugin.createRefusal(kindOf(rest), folder, section);
      if (refusal) {
        plugin.noticeRefusal(refusal);
        throw new Error(plugin.refusalText(refusal));
      }
      const item = await original.call(this, folder, ...rest);
      if (item instanceof TFile || item instanceof TFolder) plugin.claimCreated(item, view, section);
      return item;
    }));
  };
  watch('createNewFile', ([name, extension]) => String(extension || (String(name ?? '').includes('.') ? String(name).split('.').pop() : '') || 'md').toLowerCase());
  watch('createNewFolder', () => 'folder');
}

// Moves a vault file or folder on disk. When preserveLinks is false (archiving), uses vault.rename
// so active vault notes never have their links rewritten into Archive/.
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

// Deletes a folder only when empty on both vault and disk caches.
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

// Wraps view.tree.setSearchFilter cleanly so records/audits become searchable while active.
function watchTreeSearch(view, wrappedTrees, onToggle) {
  const tree = view?.tree;
  if (!tree || typeof tree.setSearchFilter !== 'function' || wrappedTrees.has(tree)) return () => {};
  wrappedTrees.add(tree);
  return wrapMethod(tree, 'setSearchFilter', (original) => function (filter, ...rest) {
    const before = Boolean(this.filter);
    const result = original.call(this, filter, ...rest);
    if (before !== Boolean(filter)) onToggle?.(view, Boolean(filter));
    return result;
  });
}

// Expands or collapses all folders in `view` without stalling the UI thread on large vaults.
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

function scrollToExplorerItem(app, view, item, offset = 4) {
  if (!item) return;
  const scroll = () => view?.tree?.infinityScroll?.scrollIntoView?.(item, offset);
  if (typeof app?.nextFrame === 'function') app.nextFrame(scroll);
  else if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(scroll);
  else scroll();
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
      onRepaintAll({ plugin, manager }, args[0] === true);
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

// Restarts obsidian-git's autoCommitDebouncer in the main window after settings modal closes.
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
    callback();
    return result;
  });
}

// Applies filter text safely to an explorer view and triggers re-sort.
function applyExplorerFilter(view, text) {
  const tree = view?.tree;
  if (!tree || typeof tree.setSearchFilter !== 'function') return false;
  tree.setSearchFilter(text || '');
  view.requestSort?.();
  return true;
}

// Builds or toggles an inline filter input bar inside the explorer pane below its header row.
function syncInlineFilterBar(container, view, barState, { onOpen, onClose } = {}) {
  const t = getT();
  if (!container || !view?.tree || typeof view.tree.setSearchFilter !== 'function') return null;
  let bar = barState.get(view);
  if (!bar) {
    const wrap = createDetachedDiv({ cls: 'split-explorer-filter is-hidden' }, container);
    if (!wrap) return null;
    const input = wrap.createEl('input', {
      cls: 'split-explorer-filter-input',
      attr: { type: 'search', placeholder: t.filterPlaceholder, 'aria-label': t.actionFilter },
    });
    const clearBtn = wrap.createEl('button', {
      cls: 'clickable-icon split-explorer-filter-clear is-hidden',
      attr: { type: 'button', 'aria-label': t.filterClear },
    });
    setIcon?.(clearBtn, 'x');
    input.addEventListener('input', () => {
      applyExplorerFilter(view, input.value);
      clearBtn.toggleClass?.('is-hidden', !input.value);
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        input.value = '';
        applyExplorerFilter(view, '');
        wrap.addClass('is-hidden');
        onClose?.(view);
      }
    });
    clearBtn.addEventListener('click', () => {
      input.value = '';
      applyExplorerFilter(view, '');
      clearBtn.addClass?.('is-hidden', true);
      input.focus();
    });
    bar = { wrap, input, clearBtn };
    barState.set(view, bar);
  }
  return bar;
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
  scrollToExplorerItem,
  iconicApi,
  attachIconicPlugin,
  paintIconicView,
  observeIconicView,
  nudgeGitPlugin,
  watchPluginEnable,
  applyExplorerFilter,
  syncInlineFilterBar,
};
