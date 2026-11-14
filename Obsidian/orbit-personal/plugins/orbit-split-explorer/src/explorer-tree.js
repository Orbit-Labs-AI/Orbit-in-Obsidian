'use strict';

let Notice, setIcon, setTooltip;
try { ({ Notice, setIcon, setTooltip } = require('obsidian')); } catch {}

const {
  AGENT,
  HUMAN,
  BIT,
  KINDS,
  KIND_ICONS,
  CORE_VIEW,
  EXPLORER_METHODS,
  HOVER_OPEN_MS,
  RELIST_MS,
  REVEALS_KEY,
  SCOPE_KEY,
  VAULT_EVENTS,
} = require('./constants');
const { safeVaultPath } = require('./settings');
const { T } = require('./strings');
const { parentOf, isHiddenPath, newestFirst, parseSwitcher, ruleKind } = require('./rules');
const { inside, outermostItems, errorInfo, folderPicker } = require('./paths');
const { renamedPath } = require('./history');
const { isFileItem, isFolderItem, isRoot } = require('./frontmatter');
const { wrapMethod } = require('./modals');
const { addClass, removeClass, toggleClass, makeDiv } = require('./dom');

function escapeCss(value) {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(value)
    : String(value).replace(/["\\]/g, '\\$&');
}

const explorerTreeMethods = {
  /* ----- Listing again, folder by folder ----- */

  watchVaultEvents() {
    const vault = this.app.vault;
    if (typeof vault?.trigger !== 'function' || this.vaultEventsWatched) return;
    this.vaultEventsWatched = true;
    const plugin = this;
    this.register(wrapMethod(vault, 'trigger', (original) => function (name, ...data) {
      if (!VAULT_EVENTS.has(name)) return original.call(this, name, ...data);
      const previous = plugin.vaultEvent;
      plugin.vaultEvent = { name, data };
      try {
        return original.call(this, name, ...data);
      } finally {
        plugin.vaultEvent = previous;
      }
    }));
  },

  watchEvents(view) {
    this.eventViews = this.eventViews ?? new WeakSet();
    if (this.eventViews.has(view) || typeof view.requestSort !== 'function') return;
    this.eventViews.add(view);
    const plugin = this;
    const original = view.requestSort;
    const held = function (...args) {
      const event = plugin.vaultEvent;
      if (event && !plugin.unloading && plugin.noteEvent(view, event)) return undefined;
      return original.apply(this, args);
    };
    held.cancel = (...args) => original.cancel?.(...args);
    held.run = (...args) => original.run?.(...args);
    view.requestSort = held;
    this.register(() => { if (view.requestSort === held) view.requestSort = original; });
    const tree = view.tree;
    if (typeof tree?.setFocusedItem === 'function') {
      this.register(wrapMethod(tree, 'setFocusedItem', (orig) => function (item, ...rest) {
        if (item?.file && !view.fileBeingRenamed && !plugin.revealing) plugin.setTarget(view, item.file);
        return orig.call(this, item, ...rest);
      }));
    }
  },

  canRelist(view) {
    return view?.ready !== false && !view?._sortQueued && Boolean(view?.tree?.infinityScroll?.rootEl?.vChildren)
      && Boolean(view.navFileContainerEl) && view.containerEl?.isShown?.() !== false;
  },

  noteEvent(view, { name, data }) {
    const [file, oldPath] = data;
    if (this.unseen(file, name, oldPath)) return true;
    if (!this.canRelist(view)) return false;
    if (typeof file?.path !== 'string') return false;
    let paths = this.dirtyFolders.get(view);
    if (!paths) this.dirtyFolders.set(view, (paths = new Set()));
    paths.add(parentOf(file.path));
    if (name === 'rename' && typeof oldPath === 'string') paths.add(parentOf(oldPath));
    this.scheduleDirty();
    return true;
  },

  scheduleDirty() {
    if (this.dirtyFrame || this.dirtyTimer) return;
    const run = () => this.flushDirty();
    this.dirtyFrame = window.requestAnimationFrame?.(run) ?? null;
    this.dirtyTimer = window.setTimeout(run, 100);
  },

  flushDirty() {
    if (this.dirtyFrame) window.cancelAnimationFrame?.(this.dirtyFrame);
    window.clearTimeout(this.dirtyTimer);
    this.dirtyFrame = null;
    this.dirtyTimer = null;
    const work = this.dirtyFolders;
    this.dirtyFolders = new Map();
    if (work.size === 0 || this.unloading) return;
    let folders = 0;
    this.timed('list.events', () => {
      for (const [view, paths] of work) {
        try {
          if (!this.canRelist(view)) {
            view.requestSort();
            continue;
          }
          const list = this.foldersOf(paths);
          folders += list.length;
          this.refreshFolders(view, list);
          if (view.autoRevealFile && !view.fileBeingRenamed) view.revealActiveFile?.();
        } catch (error) {
          console.error('Orbit Split View: could not list the changed folders again', error);
          this.report('error', 'list.events', undefined, { error: errorInfo(error) });
          view.requestSort();
        }
      }
    }, () => ({ views: work.size, folders }));
  },

  foldersOf(paths) {
    const all = new Set();
    for (const path of paths) {
      for (let at = path; ; at = parentOf(at)) {
        if (all.has(at)) break;
        all.add(at);
        if (!at) break;
      }
    }
    const folders = [];
    for (const path of all) {
      const folder = path ? this.app.vault.getAbstractFileByPath(path) : this.app.vault.getRoot();
      if (isFolderItem(folder)) folders.push(folder);
    }
    return folders;
  },

  relist(items, { subtree = false } = {}) {
    const paths = new Set();
    for (const item of items) {
      if (!item || (!item.parent && !isRoot(item))) continue;
      paths.add(isRoot(item) ? '' : parentOf(item.path));
      if (subtree && isFolderItem(item)) {
        const walk = (folder) => {
          paths.add(isRoot(folder) ? '' : folder.path);
          for (const child of folder.children) if (isFolderItem(child)) walk(child);
        };
        walk(item);
      }
    }
    if (paths.size === 0) return;
    const active = this.app.workspace.getActiveFile?.();
    const reveal = active && items.includes(active);
    this.timed('list.items', () => {
      const folders = this.foldersOf(paths);
      for (const view of this.explorerViews()) {
        if (!this.canRelist(view)) {
          view.requestSort();
          continue;
        }
        try {
          this.refreshFolders(view, folders);
        } catch (error) {
          console.error('Orbit Split View: could not list the changed folders again', error);
          this.report('error', 'list.items', undefined, { error: errorInfo(error) });
          view.requestSort();
        }
        if (reveal) view.onFileOpen?.(active);
      }
    }, () => ({ items: items.length, folders: paths.size }));
  },

  relistSoon(items) {
    for (const item of items) this.relisting.add(item);
    const clearTimer = typeof window !== 'undefined' && typeof window.clearTimeout === 'function' ? window.clearTimeout.bind(window) : clearTimeout;
    const setTimer = typeof window !== 'undefined' && typeof window.setTimeout === 'function' ? window.setTimeout.bind(window) : setTimeout;
    clearTimer(this.relistTimer);
    this.relistSince = this.relistSince ?? Date.now();
    const wait = Date.now() - this.relistSince > 1000 ? 0 : RELIST_MS;
    this.relistTimer = setTimer(() => this.flushRelist(), wait);
  },

  // PERF-09: invalidate only changed items and their parent chain instead of clearing the vault cache.
  flushRelist() {
    const clearTimer = typeof window !== 'undefined' && typeof window.clearTimeout === 'function' ? window.clearTimeout.bind(window) : clearTimeout;
    clearTimer(this.relistTimer);
    this.relistTimer = null;
    this.relistSince = null;
    const items = [...this.relisting];
    this.relisting.clear();
    if (items.length === 0 || this.unloading) return;
    for (const item of items) this.classifier.forget(item, [item?.parent]);
    this.relist(items);
  },

  // Keeps filter active state synced whenever Obsidian's tree search filter turns on or off.
  watchSearch(view) {
    const tree = view.tree;
    this.searchTrees = this.searchTrees ?? new WeakSet();
    if (!tree || typeof tree.setSearchFilter !== 'function' || this.searchTrees.has(tree)) return;
    this.searchTrees.add(tree);
    const plugin = this;
    this.register(wrapMethod(tree, 'setSearchFilter', (original) => function (filter, ...rest) {
      const before = Boolean(this.filter);
      const result = original.call(this, filter, ...rest);
      plugin.syncSearchButton?.(view);
      if (before !== Boolean(filter) && plugin.viewSection(view)) view.requestSort?.();
      return result;
    }));
  },

  /* ----- Drag and drop ----- */

  createLabel() {
    const label = makeDiv('split-explorer-label');
    this.dropTarget(label, (items, over) => {
      const section = label.dataset.section;
      if (!section) return null;
      if (!over) {
        this.endDrag();
        this.moveItems(items, section);
      }
      return T.moveTo[section];
    });
    return label;
  },

  dropTarget(el, handle) {
    const run = (draggable, over) => {
      const items = this.itemsOf(draggable);
      if (items.length === 0) return null;
      const action = handle(items, over);
      return action ? { action, dropEffect: 'move', hoverEl: el, hoverClass: 'is-drop-target' } : null;
    };
    const manager = this.app.dragManager;
    if (typeof manager?.handleDrop === 'function') {
      manager.handleDrop(el, (event, draggable, over) => run(draggable, over), false);
      return;
    }
    el.addEventListener('dragover', (event) => {
      if (!run(manager?.draggable, true)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      addClass(el, 'is-drop-target');
    });
    el.addEventListener('dragleave', () => removeClass(el, 'is-drop-target'));
    el.addEventListener('drop', (event) => {
      removeClass(el, 'is-drop-target');
      if (run(manager?.draggable, false)) event.preventDefault();
    });
  },

  draggedItems() {
    return this.itemsOf(this.app.dragManager?.draggable);
  },

  itemsOf(draggable) {
    if (draggable?.type === 'file' || draggable?.type === 'folder') return draggable.file ? [draggable.file] : [];
    if (draggable?.type === 'files') return draggable.files ?? [];
    return [];
  },

  watchDrops(view) {
    const container = this.containerOf(view);
    if (!container || this.dropContainers.has(container)) return;
    this.dropContainers.add(container);
    this.registerDomEvent(container, 'dragstart', () => {
      this.dragSection = this.handlesDrops(view) ? this.viewSection(view) ?? 'all' : null;
    });
    const choose = (event) => {
      const list = view.navFileContainerEl;
      if (!(event.target instanceof Element) || !list?.contains(event.target)) return;
      const row = event.target.closest('.nav-folder-title[data-path], .nav-file-title[data-path]');
      if (row && list.contains(row)) this.setTarget(view, this.vaultItem(row.dataset.path));
      else if (event.type === 'contextmenu' && event.target === list && this.viewSection(view)) delete this.targets[this.paneOf(view)];
    };
    this.registerDomEvent(container, 'click', choose, true);
    this.registerDomEvent(container, 'contextmenu', choose, true);
    const over = (event) => {
      const list = view.navFileContainerEl;
      if (!this.handlesDrops(view) || !(event.target instanceof Node) || !list?.contains(event.target)) return;
      const outcome = this.dropOutcome(view, event.target, event);
      if (!outcome) return;
      event.preventDefault();
      const manager = this.app.dragManager;
      if (event.dataTransfer) event.dataTransfer.dropEffect = outcome.refuse ? 'none' : 'move';
      manager?.setAction?.(outcome.refuse ?? outcome.action);
      manager?.updateHover?.(outcome.refuse ? null : outcome.hoverEl, outcome.refuse ? '' : 'is-being-dragged-over');
      this.hoverOpen(view, outcome.refuse ? null : outcome.open);
    };
    this.registerDomEvent(container, 'dragover', over, true);
    this.registerDomEvent(container, 'dragenter', over, true);
    this.registerDomEvent(container, 'dragleave', (event) => {
      const list = view.navFileContainerEl;
      if (!(event.relatedTarget instanceof Node) || !list?.contains(event.relatedTarget)) this.stopHover();
    }, true);
    this.registerDomEvent(container, 'drop', (event) => {
      const list = view.navFileContainerEl;
      if (!this.handlesDrops(view) || !(event.target instanceof Node) || !list?.contains(event.target)) return;
      const outcome = this.dropOutcome(view, event.target, event);
      if (!outcome) return;
      event.preventDefault();
      event.stopPropagation();
      const items = outcome.items;
      this.endDrag();
      if (outcome.refuse) return;
      if (outcome.sectionOnly) {
        this.moveItems(items, outcome.section).then((entry) => {
          if (entry) this.noticeUndo(T.sectionOnly(items.length, T.section[outcome.section]), entry);
        }).catch((error) => {
          console.error('Orbit Split View: could not change the section', error);
          this.report('error', 'drop.section', undefined, { error: errorInfo(error) });
          if (typeof Notice === 'function') new Notice(T.sectionFailed);
        });
        return;
      }
      this.dropItems(items, outcome.target, { section: outcome.section, archive: outcome.archive, notify: outcome.cross || outcome.archive });
    }, true);
  },

  handlesDrops(view) {
    return this.splitActive && Boolean(this.viewSection(view) || (this.isUnified() && this.paneOf(view) === 'upper'));
  },

  dropPlace(view, node) {
    const list = view.navFileContainerEl;
    const items = view.fileItems && typeof view.fileItems === 'object' ? view.fileItems : {};
    let row = null;
    for (let el = node instanceof Element ? node : node?.parentElement; el && el !== list; el = el.parentElement) {
      if (!row && el.classList?.contains('nav-file')) row = el;
      if (!el.classList?.contains('nav-folder') || !el.classList.contains('tree-item')) continue;
      const path = el.querySelector(':scope > .nav-folder-title')?.dataset?.path;
      const item = path === undefined ? null : items[path];
      if (isFolderItem(item?.file) && item.el === el) return { folder: item.file, el, area: false };
    }
    const path = row?.querySelector(':scope > .nav-file-title')?.dataset?.path;
    const file = path === undefined ? null : items[path]?.file;
    if (file?.parent) return { folder: file.parent, el: list, area: false };
    if (!this.viewSection(view)) return { folder: this.app.vault.getRoot(), el: list, area: true };
    return { folder: this.targetFolder(this.paneOf(view)), el: list, area: true };
  },

  dropOutcome(view, node, event) {
    const items = this.draggedItems().filter((item) => (isFileItem(item) || isFolderItem(item)) && !isRoot(item));
    const place = this.dropPlace(view, node);
    if (items.length === 0) {
      const files = Array.from(event?.dataTransfer?.types ?? []).includes('Files');
      if (!files || !place.area || this.app.dragManager?.draggable) return null;
      if (place.folder && !isRoot(place.folder)) return null;
      return this.viewSection(view) ? { refuse: T.dropOnFolder } : null;
    }
    const section = this.viewSection(view);
    const from = this.dragSection && this.dragSection !== 'all' ? this.dragSection : null;
    const cross = Boolean(section) && (from ? from !== section : items.some((item) => this.classifier.sectionOf(item) !== section));
    if (!place.folder) {
      if (cross) return { items, section, sectionOnly: true, action: T.moveTo[section], hoverEl: place.el };
      return { refuse: T.dropOnFolder };
    }
    const folder = place.folder;
    const target = isRoot(folder) ? '' : folder.path;
    if (items.some((item) => isFolderItem(item) && inside(target, item.path) && !(cross && target.toLowerCase() === item.path.toLowerCase()))) {
      return { refuse: T.dropSelf };
    }
    const archive = this.isArchiveDrop(items, target);
    const moves = items.filter((item) => archive || parentOf(item.path).toLowerCase() !== target.toLowerCase());
    if (!cross && moves.length === 0) return { refuse: T.dropHere };
    const name = target ? folder.name : T.moveRootName;
    const item = target ? view.fileItems?.[target] : null;
    return {
      items, target, section: section ?? null, cross, archive,
      action: archive ? T.archiveMenu : T.dropInto(name),
      hoverEl: place.el,
      open: !place.area && item && item.collapsed && typeof item.setCollapsed === 'function' ? item : null,
    };
  },

  hoverOpen(view, item) {
    if (this.hover?.item === item) return;
    this.stopHover();
    if (!item) return;
    const timer = window.setTimeout(() => {
      if (this.hover?.item !== item) return;
      this.hover = null;
      if (item.collapsed) item.setCollapsed(false, true);
    }, HOVER_OPEN_MS);
    this.hover = { item, timer };
  },

  stopHover() {
    if (this.hover) window.clearTimeout(this.hover.timer);
    this.hover = null;
  },

  isArchiveDrop(items, target) {
    const archive = this.archivePath();
    return Boolean(archive) && inside(target, archive) && items.some((item) => !inside(item.path, archive));
  },

  endDrag() {
    this.dragSection = null;
    this.stopHover();
  },

  pickFolder(files) {
    const items = outermostItems(files.filter((item) => (isFileItem(item) || isFolderItem(item)) && !isRoot(item)));
    if (items.length === 0) return;
    const folders = [];
    for (const item of this.app.vault.getAllLoadedFiles()) {
      if (!isFolderItem(item) || isRoot(item)) continue;
      if (items.some((moved) => isFolderItem(moved) && inside(item.path, moved.path))) continue;
      folders.push(item);
    }
    this.openPicker(folders, T.movePlaceholder, (folder) => { void this.moveToFolder(items, folder); });
  },

  openPicker(folders, placeholder, choose) {
    const Picker = folderPicker();
    if (!Picker) return;
    const depth = (folder) => folder.path.split('/').length;
    const sorted = [...folders].sort((a, b) => (depth(a) === 1) !== (depth(b) === 1) ? (depth(a) === 1 ? -1 : 1) : a.path.localeCompare(b.path));
    sorted.unshift(this.app.vault.getRoot());
    new Picker(this.app, {
      folders: sorted,
      text: (folder) => (isRoot(folder) ? `/ (${T.moveRootName})` : folder.path),
      placeholder,
      choose,
    }).open();
  },

  async moveToFolder(items, folder) {
    const target = isRoot(folder) ? '' : folder.path;
    if (items.some((item) => isFolderItem(item) && inside(target, item.path))) {
      if (typeof Notice === 'function') new Notice(T.dropSelf);
      return null;
    }
    const archive = this.isArchiveDrop(items, target);
    const section = archive && this.splitActive ? this.sectionOfPath(this.archivePath()) : null;
    return this.dropItems(items, target, { section, archive, notify: true });
  },

  /* ----- Patches ----- */

  patchExplorer(proto) {
    if (this.patched || !proto) return;
    if (!EXPLORER_METHODS.every((name) => typeof proto[name] === 'function')) {
      this.patched = true;
      if (typeof Notice === 'function') new Notice(T.unsupported);
      return;
    }
    this.patched = true;
    this.earlyViews = new WeakSet(this.explorerViews());
    const plugin = this;
    const outside = (view, item) => Boolean(plugin.viewSection(view) && item && !plugin.listed(view, item));

    this.register(wrapMethod(proto, 'getSortedFolderItems', (original) => function (folder) {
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
        toggleClass(plugin.containerOf(this), 'split-explorer-is-empty', shown.length === 0 && !this.tree?.filter);
      }
      if (root && plugin.rows.has(this)) plugin.paintRow(this);
      return plugin.settings.newestFirst ? plugin.newestFirst(shown) : shown;
    }));

    this.register(wrapMethod(proto, 'onFileOpen', (original) => function (file) {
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

    this.register(wrapMethod(proto, 'revealActiveFile', (original) => function () {
      if (outside(this, this.activeDom?.file) || plugin.reviewLists.has(this)) return undefined;
      return revealing(original).call(this);
    }));
    this.register(wrapMethod(proto, 'revealInFolder', (original) => function (file) {
      if (outside(this, file)) return undefined;
      if (plugin.reviewLists.has(this)) plugin.setReview(this, false);
      return revealing(original).call(this, file);
    }));

    this.register(wrapMethod(proto, 'afterCreate', (original) => function (file, newLeaf) {
      const lister = file ? plugin.created.get(file) : null;
      if (lister && lister !== this && plugin.explorerViews().includes(lister)) return lister.afterCreate(file, newLeaf);
      if (plugin.reviewLists.has(this)) plugin.setReview(this, false);
      const section = plugin.viewSection(this);
      if (section && file) {
        if (lister !== this) plugin.assignCreated(file, section);
        if (plugin.isPanes() && plugin.paneOf(this) !== 'agent') plugin.scopeTo(this, file);
        plugin.uncover(this, file, section);
      }
      return original.call(this, file, newLeaf);
    }));

    if (typeof proto.startRenameFile === 'function') {
      this.register(wrapMethod(proto, 'startRenameFile', (original) => function (file, ...rest) {
        if (plugin.reviewLists.has(this)) plugin.setReview(this, false);
        return original.call(this, file, ...rest);
      }));
    }

    if (typeof proto.createAbstractFile !== 'function') return;
    this.register(wrapMethod(proto, 'createAbstractFile', (original) => function (kind, parent, ...rest) {
      if (kind !== 'folder' && kind !== 'file') return original.call(this, kind, parent, ...rest);
      const section = plugin.splitActive ? plugin.viewSection(this) : null;
      const create = (folder) => original.call(this, kind, folder, ...rest);
      if (!section) return create(parent);
      if (plugin.headerClick === this || !parent || isRoot(parent)) parent = plugin.targetFolder(plugin.paneOf(this), { picked: true });
      else plugin.setTarget(this, parent);
      if (parent) return create(parent);
      plugin.choosePaneFolder(this, kind, create);
      return Promise.resolve();
    }));
  },

  watchHeader(view) {
    const el = view.containerEl;
    this.headerViews = this.headerViews ?? new WeakSet();
    if (!el || this.headerViews.has(el)) return;
    this.headerViews.add(el);
    this.registerDomEvent(el, 'click', (event) => {
      if (!(event.target instanceof Element) || !event.target.closest('.nav-header .nav-action-button')) return;
      this.headerClick = view;
      window.setTimeout(() => { if (this.headerClick === view) this.headerClick = null; }, 0);
    }, true);
  },

  patchRevealCommand() {
    const instance = this.app.internalPlugins?.plugins?.[CORE_VIEW]?.instance;
    if (typeof instance?.revealInFolder !== 'function') return;
    const plugin = this;
    this.register(wrapMethod(instance, 'revealInFolder', (original) => async function (file) {
      if (plugin.splitActive && !plugin.isUnified() && file) {
        const section = plugin.classifier.revealSection(file);
        const pane = section === AGENT ? 'agent' : plugin.isPanes() ? plugin.paneOfPath(file.path) : 'upper';
        const view = plugin.paneView(pane);
        if (view) {
          if (plugin.isPanes() && pane !== 'agent') plugin.scopeTo(view, file);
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
    }));
  },

  containerOf(view) {
    return view.navFileContainerEl?.parentElement ?? null;
  },

  /* ----- Panes, scopes, and listing ----- */

  loadScopes() {
    const saved = this.app.loadLocalStorage?.(SCOPE_KEY);
    const scopes = {};
    for (const pane of ['upper', 'middle']) {
      const path = saved?.[pane];
      if (path === '' || (typeof path === 'string' && safeVaultPath(path) && !path.includes('/'))) scopes[pane] = path;
    }
    return scopes;
  },

  saveScopes() {
    this.app.saveLocalStorage?.(SCOPE_KEY, Object.keys(this.scopes).length ? { ...this.scopes } : null);
  },

  // PERF-09: reuse paneCache if top-level Human visibility masks have not changed across generations.
  paneFolders(pane) {
    if (pane === 'agent') return [];
    const { generation } = this.classifier;
    const { switcher } = this.settings;
    if (this.paneCache?.generation === generation && this.paneCache.switcher === switcher) {
      return this.paneCache[pane] ?? [];
    }
    const top = this.app.vault.getRoot().children.filter(isFolderItem);
    const topKey = top.map((folder) => `${folder.path}\0${this.classifier.shows(folder, HUMAN) ? 1 : 0}`).join('\n');
    if (this.paneCache?.switcher === switcher && this.paneCache.topKey === topKey) {
      this.paneCache.generation = generation;
      return this.paneCache[pane] ?? [];
    }
    const upper = this.computePaneFolders('upper');
    const middle = this.computePaneFolders('middle');
    this.paneCache = {
      generation,
      switcher,
      topKey,
      upper,
      middle,
      tops: { upper: new Set(upper.map(({ folder }) => folder.path)), middle: new Set(middle.map(({ folder }) => folder.path)) },
    };
    return this.paneCache[pane] ?? [];
  },

  paneTops(pane) {
    this.paneFolders(pane);
    return this.paneCache?.tops?.[pane] ?? new Set();
  },

  computePaneFolders(pane) {
    const top = this.app.vault.getRoot().children.filter(isFolderItem);
    const find = (name) => top.find((folder) => folder.name === name)
      ?? top.find((folder) => folder.name.toLowerCase() === name.toLowerCase());
    const used = new Set();
    const groups = [];
    for (const group of parseSwitcher(this.settings.switcher)) {
      const entries = [];
      for (const { folder: name, icon } of group) {
        const folder = find(name);
        if (!folder || used.has(folder.path)) continue;
        used.add(folder.path);
        entries.push({ folder, icon });
      }
      if (entries.length) groups.push(entries);
    }
    const rest = top.filter((folder) => !used.has(folder.path) && this.classifier.shows(folder, HUMAN))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((folder) => ({ folder, icon: 'folder' }));
    if (groups.length === 0) return pane === 'upper' ? rest : [];
    return pane === 'upper' ? groups[0] : [...groups.slice(1).flat(), ...rest];
  },

  paneOfPath(path) {
    const top = String(path).split('/')[0];
    return this.paneTops('middle').has(top) ? 'middle' : 'upper';
  },

  scopeFolder(view = null) {
    return view ? this.targetFolder(this.paneOf(view)) : null;
  },

  targetFolder(pane, { picked = false } = {}) {
    if (picked && Object.hasOwn(this.targets, pane)) {
      const path = this.targets[pane];
      const folder = path === '' ? this.app.vault.getRoot() : this.vaultItem(path);
      if (this.usableTarget(pane, folder)) return folder;
      delete this.targets[pane];
    }
    if (!this.isPanes() || !this.splitActive || pane === 'agent' || (pane === 'upper' && this.isUnified())) return null;
    let path = this.scopes[pane];
    if (path === undefined) path = '';
    if (!path) return null;
    const folder = this.vaultItem(path);
    return isFolderItem(folder) && folder.parent && isRoot(folder.parent) ? folder : null;
  },

  setTarget(view, item) {
    if (!item || !this.viewSection(view)) return;
    const folder = isFolderItem(item) ? item : item.parent;
    if (isFolderItem(folder)) this.targets[this.paneOf(view)] = isRoot(folder) ? '' : folder.path;
  },

  usableTarget(pane, folder) {
    if (!isFolderItem(folder)) return false;
    if (isRoot(folder)) return true;
    const view = this.paneView(pane);
    const section = view ? this.viewSection(view) : null;
    const archive = this.archivePath();
    if (!section || (archive && inside(folder.path, archive))) return false;
    return folder === this.targetFolder(pane) || this.listed(view, folder, section);
  },

  mayList(view, folder, section, scope = this.scopeFolder(view)) {
    if (scope) {
      if (!inside(folder.path, scope.path)) return false;
    } else if (this.isPanes() && this.paneOf(view) !== 'agent' && !this.paneTops(this.paneOf(view)).has(folder.path.split('/')[0])) {
      return false;
    }
    return (this.classifier.maskOf(folder) & BIT[section]) !== 0;
  },

  activePane() {
    const view = this.app.workspace.activeLeaf?.view;
    return this.splitActive && view && this.explorerViews().includes(view) && this.viewSection(view) ? this.paneOf(view) : null;
  },

  choosePaneFolder(view, kind, create) {
    const pane = this.paneOf(view);
    const folders = this.app.vault.getAllLoadedFiles().filter((item) => isFolderItem(item) && !isRoot(item)
      && this.usableTarget(pane, item));
    this.openPicker(folders, T.createPlaceholder, (folder) => {
      this.targets[pane] = isRoot(folder) ? '' : folder.path;
      void create(folder);
    });
  },

  watchCreation() {
    const manager = this.app.fileManager;
    const plugin = this;
    if (!manager) return;
    if (typeof manager.getNewFileParent === 'function') {
      this.register(wrapMethod(manager, 'getNewFileParent', (original) => function (...args) {
        const pane = plugin.activePane();
        return (pane && plugin.targetFolder(pane, { picked: true })) || original.apply(this, args) || plugin.app.vault.getRoot();
      }));
    }
    const watch = (name) => {
      if (typeof manager[name] !== 'function') return;
      this.register(wrapMethod(manager, name, (original) => async function (parent, ...rest) {
        const pane = plugin.activePane();
        const view = pane ? plugin.paneView(pane) : null;
        const section = view ? plugin.viewSection(view) : null;
        const folder = parent ?? (pane && plugin.targetFolder(pane, { picked: true })) ?? plugin.app.vault.getRoot();
        const item = await original.call(this, folder, ...rest);
        if (isFileItem(item) || isFolderItem(item)) plugin.claimCreated(item, view, section);
        return item;
      }));
    };
    watch('createNewFile');
    watch('createNewFolder');
  },

  claimCreated(item, view, section) {
    if (view && section) {
      this.assignCreated(item, section);
      this.uncover(view, item, section);
    }
    const listedIn = section ?? this.classifier.sectionOf(item);
    const panes = this.isPanes() && this.splitActive && !this.isUnified();
    const lister = listedIn === AGENT ? view ?? this.paneView('agent') : panes ? this.paneView(this.paneOfPath(item.path)) : view;
    if (lister) this.created.set(item, lister);
  },

  setScope(view, path, { toggle = false } = {}) {
    const pane = this.paneOf(view);
    if (pane === 'agent') return;
    if (this.reviewLists.has(view)) this.setReview(view, false);
    const current = this.scopeFolder(view)?.path ?? '';
    this.scopes[pane] = toggle && current === path ? '' : path;
    this.saveScopes();
    delete this.targets[pane];
    this.decorate(view);
    view.sort?.();
    view.onFileOpen?.(this.app.workspace.getActiveFile());
  },

  scopeTo(view, item) {
    const top = item.path.split('/')[0];
    const current = this.scopeFolder(view);
    if (!item.path.includes('/')) {
      if (current) this.setScope(view, '');
      return;
    }
    if (current && current.path !== top) this.setScope(view, top);
  },

  modeOf(view) {
    return this.modes[this.modePane(view)] ?? {};
  },

  modePane(view) {
    return this.isPanes() ? this.paneOf(view) : this.agentViews.has(view) ? 'agent' : 'upper';
  },

  listed(view, item, section = this.viewSection(view), scope = undefined) {
    if (!section || !item || !this.inPane(view, item, scope)) return false;
    if (view.tree?.filter || (this.isPanes() && this.paneOf(view) === 'agent')) return this.classifier.shows(item, section);
    if (this.classifier.visible(item, section)) return true;
    const kinds = KINDS.filter((kind) => this.classifier.visible(item, section, kind));
    if (kinds.length === 0) return false;
    const shown = this.modeOf(view);
    if (kinds.some((kind) => shown[kind])) return true;
    const home = this.homeOf(item, section);
    return kinds.some((kind) => this.reveals.has(`${kind}:${home}`));
  },

  inPane(view, item, scope = undefined) {
    const pane = this.paneOf(view);
    if (!this.isPanes() || pane === 'agent') return true;
    if (scope === undefined) scope = this.scopeFolder(view);
    if (scope) return item !== scope && inside(item.path, scope.path);
    if (isRoot(item)) return true;
    const atRoot = !item.path.includes('/') && !isFolderItem(item);
    return (atRoot && pane === 'upper') || this.paneTops(pane).has(item.path.split('/')[0]);
  },

  dropOnFolderIcon(items, path, over) {
    const folder = this.vaultItem(path);
    if (!isFolderItem(folder) || !this.splitActive || this.isUnified()) return null;
    items = items.filter((item) => (isFileItem(item) || isFolderItem(item)) && !isRoot(item));
    if (items.length === 0 || items.some((item) => isFolderItem(item) && inside(path, item.path))) return null;
    const moves = items.filter((item) => parentOf(item.path).toLowerCase() !== path.toLowerCase());
    const from = this.dragSection && this.dragSection !== 'all' ? this.dragSection : null;
    const cross = from ? from !== HUMAN : items.some((item) => this.classifier.sectionOf(item) !== HUMAN);
    if (moves.length === 0 && !cross) return null;
    if (!over) {
      const archive = this.isArchiveDrop(items, path);
      this.endDrag();
      this.dropItems(items, path, { section: HUMAN, archive, notify: cross || archive });
    }
    return T.dropInto(folder.name);
  },

  hidesExtension(file) {
    if (!isFileItem(file)) return false;
    const list = this.settings?.hiddenExtensions;
    return (Boolean(list?.length) && list.includes(String(file.extension).toLowerCase())) || this.isHistoryPath(file.path);
  },

  apiPaneFolders() {
    if (!this.isPanes() || !this.splitActive) return null;
    const paths = (pane) => this.paneFolders(pane).map(({ folder }) => folder.path);
    const agent = this.app.vault.getRoot().children
      .filter((item) => isFolderItem(item) && !isHiddenPath(item.path) && this.classifier.sectionOf(item) === AGENT)
      .map((folder) => folder.path).sort((a, b) => a.localeCompare(b));
    return { upper: paths('upper'), middle: paths('middle'), agent };
  },

  markKind(item, section) {
    const el = item?.el;
    if (!el) return;
    const ordinary = this.classifier.visible(item.file, section);
    const kind = ordinary ? null : KINDS.find((each) => this.classifier.visible(item.file, section, each)) ?? null;
    toggleClass(el, 'split-explorer-record', kind === 'record');
    toggleClass(el, 'split-explorer-audit', kind === 'audit');
  },

  newestFirst(items) {
    return newestFirst(items, (item) => isFolderItem(item?.file), (item) => (isFileItem(item?.file) ? item.file.basename : item?.file?.name));
  },

  /* ----- Records and audits ----- */

  setMode(view, kind, on) {
    const pane = this.modePane(view);
    if (!KINDS.includes(kind) || (this.isPanes() && pane === 'agent') || this.reviewLists.has(view)) return;
    this.modes[pane] = { ...this.modes[pane], [kind]: Boolean(on) };
    this.decorate(view);
    const section = this.viewSection(view);
    if (!section) return;
    this.refreshFolders(view, this.foldersWith(view, section, kind));
  },

  homeOf(item, section) {
    const path = [];
    for (let level = item; level && !isRoot(level); level = level.parent) path.unshift(level);
    const outer = path.find((level) => !this.classifier.visible(level, section)) ?? item;
    return outer.parent && !isRoot(outer.parent) ? outer.parent.path : '';
  },

  foldersWith(view, section, kind, under = null) {
    const folders = [];
    const root = this.scopeFolder(view) ?? this.app.vault.getRoot();
    const start = under ?? root;
    const walk = (folder) => {
      if (!(this.classifier.masksOf(folder)[kind] & BIT[section])) return;
      folders.push(folder);
      for (const child of folder.children) if (isFolderItem(child)) walk(child);
    };
    walk(start);
    if (!folders.includes(root) && !under) folders.unshift(root);
    return folders;
  },

  refreshFolders(view, folders) {
    const scroll = view.tree?.infinityScroll;
    const container = view.navFileContainerEl;
    if (!scroll || !container || typeof view.getSortedFolderItems !== 'function') {
      view.requestSort?.();
      return;
    }
    const anchor = this.anchorRow(container);
    const root = this.scopeFolder(view) ?? this.app.vault.getRoot();
    for (const folder of folders) {
      if (folder === root || isRoot(folder)) {
        if (scroll.rootEl?.vChildren) {
          scroll.rootEl.vChildren.setChildren(view.getSortedFolderItems(this.app.vault.getRoot()));
          scroll.invalidate(scroll.rootEl, true);
        }
        continue;
      }
      const item = view.fileItems?.[folder.path];
      if (!item || typeof item.sort !== 'function') continue;
      item.sort();
      scroll.invalidate(item, true);
    }
    if (view.tree?.filter) view.tree.applySearchFilter?.();
    scroll.compute();
    if (anchor) {
      const row = container.querySelector(`.tree-item-self[data-path="${escapeCss(anchor.path)}"]`);
      if (row) container.scrollTop += row.getBoundingClientRect().top - container.getBoundingClientRect().top - anchor.offset;
    }
  },

  anchorRow(container) {
    const top = container.getBoundingClientRect().top;
    for (const row of container.querySelectorAll('.tree-item-self[data-path]')) {
      const rect = row.getBoundingClientRect();
      if (rect.height && rect.bottom > top) return { path: row.dataset.path, offset: rect.top - top };
    }
    return null;
  },

  loadReveals() {
    const saved = this.app.loadLocalStorage?.(REVEALS_KEY);
    return new Set(Array.isArray(saved) ? saved.filter((key) => typeof key === 'string' && /^(?:record|audit):/.test(key)) : []);
  },

  saveReveals() {
    this.app.saveLocalStorage?.(REVEALS_KEY, this.reveals.size ? [...this.reveals].sort() : null);
  },

  revealIn(folder, kind, on) {
    const key = `${kind}:${folder && !isRoot(folder) ? folder.path : ''}`;
    if (on) this.reveals.add(key);
    else this.reveals.delete(key);
    this.saveReveals();
    for (const view of this.explorerViews()) {
      const section = this.viewSection(view);
      if (!section) continue;
      const folders = this.foldersWith(view, section, kind, folder);
      if (folders.length) this.refreshFolders(view, folders);
    }
  },

  uncover(view, item, section) {
    if (!section || this.listed(view, item, section)) return;
    const kind = KINDS.find((each) => this.classifier.visible(item, section, each));
    if (!kind) return;
    const home = this.homeOf(item, section);
    const folder = home ? this.vaultItem(home) : this.app.vault.getRoot();
    if (isFolderItem(folder)) this.revealIn(folder, kind, true);
  },

  renameReveals(oldPath, newPath) {
    let changed = false;
    for (const key of [...this.reveals]) {
      const at = key.indexOf(':');
      const path = key.slice(at + 1);
      if (!path || !inside(path, oldPath)) continue;
      this.reveals.delete(key);
      this.reveals.add(`${key.slice(0, at)}:${renamedPath(path, oldPath, newPath)}`);
      changed = true;
    }
    if (changed) this.saveReveals();
  },

  kindCounts() {
    const { classifier } = this;
    if (this.kindTotals?.generation !== classifier.generation) {
      const totals = { generation: classifier.generation, record: 0, audit: 0 };
      for (const file of this.app.vault.getFiles()) {
        const kind = classifier.isDisplayable(file) ? classifier.kindOf(file) : null;
        if (kind) totals[kind] += 1;
      }
      this.kindTotals = totals;
    }
    return this.kindTotals;
  },

  apiKind(path) {
    if (typeof path !== 'string') return null;
    const clean = normPath(path.replace(/\/+$/, ''));
    if (!safeVaultPath(clean)) return null;
    const item = this.vaultItem(clean);
    if (item) return { kind: this.classifier.kindOf(item) };
    const own = ruleKind(this.classifier.kinds, { path: clean, name: clean.split('/').pop(), folder: false });
    if (own !== undefined) return { kind: own };
    for (let folder = parentOf(clean); folder; folder = parentOf(folder)) {
      const existing = this.vaultItem(folder);
      if (existing) return { kind: this.classifier.kindOf(existing) };
      const rule = ruleKind(this.classifier.kinds, { path: folder, name: folder.split('/').pop(), folder: true });
      if (rule !== undefined) return { kind: rule };
    }
    return { kind: null };
  },
};

module.exports = {
  explorerTreeMethods,
};
