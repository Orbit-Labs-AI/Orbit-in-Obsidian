import { setIcon, setTooltip } from "./controls.mjs";
import { createDragManager } from "./drag.mjs";
import { printsAs } from "../print.mjs";

export const FILE_EXPLORER = "file-explorer";
const SORT_DELAY_MS = 20;
const DRAW_DELAY_MS = 50;
const HOVER_OPEN_MS = 750;
const FOLDS_DELAY_MS = 200;
const byText = new Intl.Collator(undefined, { usage: "sort", sensitivity: "base", numeric: true }).compare;
const ORDERS = {
  alphabetical: (a, b) => byText(a.basename, b.basename),
  alphabeticalReverse: (a, b) => byText(b.basename, a.basename),
  byModifiedTime: (a, b) => b.stat.mtime - a.stat.mtime,
  byModifiedTimeReverse: (a, b) => a.stat.mtime - b.stat.mtime,
  byCreatedTime: (a, b) => b.stat.ctime - a.stat.ctime,
  byCreatedTimeReverse: (a, b) => a.stat.ctime - b.stat.ctime,
};

const childrenOf = owner => ({
  children: [],
  hasChildren() { return this.children.length > 0; },
  setChildren(rows) {
    for (const row of this.children) row.parent = null;
    this.children = rows;
    for (const row of rows) row.parent = owner;
  },
});
const walk = (owner, visit) => {
  for (const row of owner.vChildren.children) {
    visit(row);
    if (row.vChildren) walk(row, visit);
  }
};

export function createFileExplorer({ app, clock, dom, vault, workspace, obsidian: { FuzzySuggestModal, Menu, Notice, Keymap, requireApiVersion } }) {
  const { TFile, TFolder, debounce } = vault.classes;
  const isFolder = file => file instanceof TFolder;
  const isRoot = file => isFolder(file) && file.isRoot();
  const mayEnter = (file, folder) => !isRoot(file) && file !== folder && !(isFolder(file) && folder.path.startsWith(file.path + "/"));
  const outermost = files => files.filter(file => !files.some(other => other !== file && isFolder(other) && file.path.startsWith(other.path + "/")));
  const freePath = (file, folder) => {
    const stem = folder.getParentPrefix() + (isFolder(file) ? file.name : file.basename);
    return vault.getAvailablePath(stem, file.extension);
  };
  const moveInto = (files, folder) => app.fileManager.runAsyncLinkUpdate(async () => {
    for (const file of files) if (file.parent !== folder) await vault.rename(file, freePath(file, folder));
  });
  const dragManager = app.dragManager = createDragManager(dom);

  class MoveFileModal extends FuzzySuggestModal {
    constructor(files) {
      super(app);
      this.files = files;
      this.setPlaceholder("Move to folder");
    }
    getItems() { return vault.getAllFolders(true).filter(folder => this.files.every(file => mayEnter(file, folder))); }
    getItemText(folder) { return folder.path; }
    onChooseItem(folder) { void moveInto(this.files, folder); }
  }

  class Row {
    info = { computed: false };
    parent = null;
    constructor(view, file, kind) {
      Object.assign(this, { view, file });
      this.el = view.containerEl.ownerDocument.defaultView.createDiv("tree-item nav-" + kind);
      this.selfEl = this.coverEl = this.el.createDiv("tree-item-self nav-" + kind + "-title is-clickable");
      this.innerEl = this.selfEl.createDiv("tree-item-inner nav-" + kind + "-title-content");
      this.updateTitle();
      dragManager.handleDrag(this.selfEl, event => (view.fileBeingRenamed ? null : view.dragRow(event, this)));
    }
    updateTitle() {
      this.innerEl.setText(this.getTitle());
      this.selfEl.setAttribute("data-path", this.file.path);
    }
    startRename() {
      this.selfEl.addClass("is-being-renamed");
      this.innerEl.setAttribute("contenteditable", "true");
      this.innerEl.focus();
    }
    stopRename() {
      this.selfEl.removeClass("is-being-renamed");
      this.innerEl.removeAttribute("contenteditable");
    }
  }
  printsAs(Row, row => "row " + row.file.path);
  class FileRow extends Row {
    constructor(view, file) { super(view, file, "file"); }
    getTitle() { return this.file.basename; }
    onSelfClick(event) {
      if (this.view.tree.handleItemSelection(event, this)) return;
      void app.workspace.getLeaf(Keymap.isModEvent(event)).openFile(this.file);
    }
  }
  class FolderRow extends Row {
    collapsed = true;
    vChildren = childrenOf(this);
    constructor(view, file) {
      super(view, file, "folder");
      this.selfEl.addClass("mod-collapsible");
      this.el.addClass("is-collapsed");
      this.childrenEl = view.containerEl.ownerDocument.defaultView.createDiv("tree-item-children nav-folder-children");
    }
    getTitle() { return this.file.name; }
    onSelfClick(event) { if (!this.view.tree.handleItemSelection(event, this)) this.toggleCollapsed(); }
    toggleCollapsed() { return this.setCollapsed(!this.collapsed); }
    async setCollapsed(value) {
      if (this.collapsed === value) return;
      const { view } = this;
      this.collapsed = value;
      this.el.toggleClass("is-collapsed", value);
      if (value) this.childrenEl.remove();
      else this.el.appendChild(this.childrenEl);
      view.tree.infinityScroll.invalidate(this, true);
      if (!value) view.setIsAllCollapsed(false);
      if (view.ready) view.tree.requestSaveFolds();
    }
    sort() { this.vChildren.setChildren(this.view.getSortedFolderItems(this.file)); }
  }

  class InfinityScroll {
    timer = null;
    constructor(scrollEl) {
      this.scrollEl = scrollEl;
      const el = scrollEl.createDiv();
      this.rootEl = { el, childrenEl: el, info: { computed: false } };
      this.rootEl.vChildren = childrenOf(this.rootEl);
    }
    invalidate(item, below) {
      item.info.computed = false;
      if (below && item.vChildren) walk(item, row => { row.info.computed = false; });
      this.queueCompute();
    }
    invalidateAll() { this.invalidate(this.rootEl, true); }
    queueCompute() { this.timer ??= clock.setTimeout(() => this.compute(), DRAW_DELAY_MS); }
    compute() {
      this.stop();
      if (this.scrollEl.offsetParent === null) return;
      const draw = owner => {
        const rows = owner.vChildren.children.map(row => row.el);
        const shown = [...owner.childrenEl.children];
        if (rows.length !== shown.length || rows.some((el, index) => el !== shown[index])) owner.childrenEl.replaceChildren(...rows);
        owner.info.computed = true;
        for (const row of owner.vChildren.children) if (row.vChildren && !row.collapsed) draw(row);
      };
      draw(this.rootEl);
    }
    scrollIntoView(item) {
      this.compute();
      if (item.el.isConnected) item.el.scrollIntoView({ block: "nearest" });
    }
    stop() {
      clock.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  class Tree {
    activeDom = null;
    focusedItem = null;
    selectedDoms = new Set();
    filter = null;
    isAllCollapsed = true;
    id = FILE_EXPLORER;
    requestSaveFolds = debounce(() => this.saveFolds(), FOLDS_DELAY_MS);
    constructor(view) {
      this.view = view;
      this.containerEl = view.navFileContainerEl;
      this.infinityScroll = new InfinityScroll(this.containerEl);
      this.handleDeleteSelectedItems = event => view.onDeleteSelectedFiles(event);
    }
    get root() { return this.infinityScroll.rootEl; }
    setSearchFilter(filter) {
      this.filter = filter;
      this.applySearchFilter();
    }
    applySearchFilter() {
      const { filter } = this;
      let changed = false;
      const mark = owner => {
        let any = false;
        for (const row of owner.vChildren.children) {
          const own = !filter || filter(row);
          const inside = Boolean(row.vChildren) && mark(row);
          const isShown = own || inside;
          if (row.el.hasClass("is-filtered-out") === isShown) {
            row.el.toggleClass("is-filtered-out", !isShown);
            changed = true;
          }
          if (!isShown) this.deselectItem(row);
          any ||= isShown;
        }
        return any;
      };
      mark(this.root);
      if (changed) this.infinityScroll.invalidateAll();
    }
    toggleCollapseAll() { this.setCollapseAll(!this.isAllCollapsed); }
    setCollapseAll(value) {
      if (this.isAllCollapsed === value) return;
      this.isAllCollapsed = value;
      walk(this.root, row => { if (row.vChildren) void row.setCollapsed(value); });
      this.view.setIsAllCollapsed(value);
      this.requestSaveFolds();
    }
    selectItem(row) { this.selectedDoms.add(row); row.selfEl.addClass("is-selected"); }
    deselectItem(row) { this.selectedDoms.delete(row); row.selfEl.removeClass("is-selected"); }
    clearSelectedDoms() { for (const row of [...this.selectedDoms]) this.deselectItem(row); }
    getSelectedItems() { return this.selectedDoms.size ? [...this.selectedDoms] : this.focusedItem ? [this.focusedItem] : []; }
    setFocusedItem(row) {
      this.focusedItem?.selfEl.removeClass("has-focus");
      this.focusedItem = row;
      row?.selfEl.addClass("has-focus");
    }
    handleItemSelection(event, row) {
      if (event.altKey && !Keymap.isModEvent(event)) {
        if (this.selectedDoms.has(row)) this.deselectItem(row);
        else this.selectItem(row);
        this.setFocusedItem(row);
        return true;
      }
      this.clearSelectedDoms();
      this.setFocusedItem(null);
      return false;
    }
    foldKey() { return this.id + "-unfold"; }
    loadFolds() {
      const open = new Set(app.loadLocalStorage(this.foldKey()));
      walk(this.root, row => { if (row.vChildren && open.has(row.file.path)) void row.setCollapsed(false); });
    }
    saveFolds() {
      if (!app.workspace.layoutReady) return;
      const open = [];
      walk(this.root, row => { if (row.vChildren && !row.collapsed) open.push(row.file.path); });
      app.saveLocalStorage(this.foldKey(), open);
    }
  }

  class Header {
    constructor(containerEl) {
      this.navHeaderEl = containerEl.createDiv({ cls: "nav-header", prepend: true });
      this.navButtonsEl = this.navHeaderEl.createDiv("nav-buttons-container");
    }
    addNavButton(icon, title, onClick, name) {
      const button = this.navButtonsEl.createDiv("clickable-icon nav-action-button");
      if (name) button.addClass(name);
      button.addEventListener("click", onClick);
      setIcon(button, icon);
      setTooltip(button, title);
      return button;
    }
  }

  const { View, ItemView } = workspace.classes;
  class FileExplorerView extends (requireApiVersion("1.16.2") ? ItemView : View) {
    icon = "lucide-folder-closed";
    activeDom = null;
    ready = false;
    sortOrder = "alphabetical";
    autoRevealFile = false;
    fileBeingRenamed = null;
    itemsBeingCut = [];
    fileItems = {};
    files = new WeakMap();
    workQueue = { last: Promise.resolve(), queue(work) { return this.last = this.last.then(work, work); } };
    requestSort = debounce(this.sort.bind(this), SORT_DELAY_MS);
    constructor(leaf) {
      super(leaf);
      const { containerEl } = this;
      this.navFileContainerEl = (this.contentEl ?? containerEl).createDiv("nav-files-container");
      this.tree = new Tree(this);
      this.headerDom = new Header(containerEl);
      this.headerDom.addNavButton("lucide-edit", "New note", this.onCreateNewNoteClick.bind(this));
      this.headerDom.addNavButton("lucide-folder-plus", "New folder", this.onCreateNewFolderClick.bind(this));
      this.autoRevealButtonEl = this.headerDom.addNavButton("lucide-gallery-vertical", "Auto-reveal current file", this.onToggleAutoReveal.bind(this));
      const rowAt = event => {
        const title = event.target.closest(".nav-file-title, .nav-folder-title");
        return title ? this.fileItems[this.files.get(title.parentElement)?.path] : null;
      };
      containerEl.addEventListener("click", event => { if (!event.defaultPrevented) rowAt(event)?.onSelfClick(event); });
      containerEl.addEventListener("contextmenu", event => {
        const row = rowAt(event);
        if (row && this.fileBeingRenamed !== row.file) this.onFileContextMenu(event, row.file);
      });
      this.navFileContainerEl.addEventListener("contextmenu", event => {
        event.preventDefault();
        if (event.target === this.navFileContainerEl) this.onFileContextMenu(event, vault.getRoot());
      });
      containerEl.addEventListener("blur", event => { if (event.target.matches?.("[contenteditable]")) void this.onTitleBlur(); }, true);
      containerEl.addEventListener("keydown", event => {
        if (!this.fileBeingRenamed || event.isComposing || !["Enter", "Escape"].includes(event.key)) return;
        event.preventDefault();
        if (event.key === "Escape") this.exitRename();
        else void this.saveRename().then(saved => { if (saved) this.exitRename(); });
      });
    }
    getViewType() { return FILE_EXPLORER; }
    getDisplayText() { return "Files"; }
    getState() { return { ...super.getState(), sortOrder: this.sortOrder, autoReveal: this.autoRevealFile }; }
    async setState(state, result) {
      if (typeof state.autoReveal === "boolean") this.setAutoReveal(state.autoReveal);
      if (state.sortOrder && this.sortOrder !== state.sortOrder) {
        this.sortOrder = state.sortOrder;
        this.requestSort();
      }
      return super.setState(state, result);
    }
    onload() {
      super.onload();
      for (const [source, name, method] of [
        [vault, "create", "onCreate"], [vault, "delete", "onDelete"], [vault, "rename", "onRename"], [vault, "modify", "onModify"],
        [app.workspace, "file-open", "onFileOpen"], [app.viewRegistry, "extensions-updated", "requestSort"],
      ]) this.registerEvent(source.on(name, this[method], this));
      for (const file of vault.getAllLoadedFiles()) this.onCreate(file);
      this.attachDropHandler(vault.getRoot(), this.navFileContainerEl);
      app.workspace.onLayoutReady(() => {
        if (!this._loaded) return;
        this.ready = true;
        this.sort();
        this.onFileOpen(app.workspace.getActiveFile());
        this.tree.loadFolds();
      });
      this.register(() => {
        this.requestSort.cancel?.();
        this.tree.requestSaveFolds.cancel();
        this.tree.infinityScroll.stop();
        clock.clearTimeout(this.hoverTimer);
      });
    }
    onCreate(file) {
      if (isRoot(file)) return;
      if (!Object.hasOwn(this.fileItems, file.path)) {
        const row = this.fileItems[file.path] = isFolder(file) ? new FolderRow(this, file) : new FileRow(this, file);
        this.files.set(row.el, file);
        if (isFolder(file)) this.attachDropHandler(file, row.el);
      }
      this.requestSort();
    }
    onDelete(file) {
      const row = this.fileItems[file.path];
      if (row) {
        delete this.fileItems[file.path];
        if (this.activeDom === row) this.activeDom = null;
        this.tree.deselectItem(row);
        if (this.tree.focusedItem === row) this.tree.setFocusedItem(null);
      }
      this.requestSort();
    }
    onRename(file, oldPath) {
      const row = this.fileItems[oldPath];
      if (row) {
        delete this.fileItems[oldPath];
        this.fileItems[file.path] = row;
        row.updateTitle();
      }
      this.requestSort();
    }
    onModify() { if (this.sortOrder.startsWith("byModifiedTime")) this.requestSort(); }

    getSortedFolderItems(folder) {
      const order = ORDERS[this.sortOrder];
      return [...folder.children].sort((a, b) => {
        if (isFolder(a) || isFolder(b)) return Number(isFolder(b)) - Number(isFolder(a)) || byText(a.name, b.name);
        return order(a, b);
      }).map(file => this.fileItems[file.path]).filter(Boolean);
    }
    sort() {
      if (!this.ready) return;
      if (!this.containerEl.isShown()) {
        if (!this._sortQueued) this.containerEl.onNodeInserted(() => this.requestSort(), true);
        this._sortQueued = true;
        return;
      }
      this._sortQueued = false;
      const { infinityScroll } = this.tree;
      const { scrollTop } = this.navFileContainerEl;
      for (const row of Object.values(this.fileItems)) row.sort?.();
      infinityScroll.rootEl.vChildren.setChildren(this.getSortedFolderItems(vault.getRoot()));
      this.tree.applySearchFilter();
      infinityScroll.compute();
      this.navFileContainerEl.scrollTop = scrollTop;
      if (this.autoRevealFile && !this.fileBeingRenamed) this.revealActiveFile();
    }
    setSortOrder(order) {
      this.sortOrder = order;
      app.workspace.requestSaveLayout();
      this.sort();
    }
    setIsAllCollapsed(value) { this.tree.isAllCollapsed = value; }
    setAutoReveal(value) {
      this.autoRevealFile = value;
      this.autoRevealButtonEl.toggleClass("is-active", value);
    }
    onToggleAutoReveal() {
      this.setAutoReveal(!this.autoRevealFile);
      if (this.autoRevealFile) this.revealActiveFile();
      app.workspace.requestSaveLayout();
    }
    onFileOpen(file) {
      const row = file ? this.fileItems[file.path] : null;
      if (row === this.activeDom) return;
      this.activeDom?.selfEl.removeClass("is-active");
      row?.selfEl.addClass("is-active");
      this.activeDom = row;
      if (this.autoRevealFile) this.revealActiveFile();
    }
    #openFoldersAbove(file) {
      for (let folder = file.parent; folder && !folder.isRoot(); folder = folder.parent) void this.fileItems[folder.path]?.setCollapsed(false);
    }
    revealActiveFile() {
      if (!this.activeDom || !this.containerEl.isShown()) return;
      this.#openFoldersAbove(this.activeDom.file);
      this.tree.infinityScroll.scrollIntoView(this.activeDom);
    }
    revealInFolder(file) {
      const row = this.fileItems[file.path];
      if (!row) return;
      this.#openFoldersAbove(file);
      this.tree.setFocusedItem(row);
      this.containerEl.ownerDocument.defaultView.requestAnimationFrame(() => {
        this.tree.infinityScroll.scrollIntoView(row);
        if (this.leaf.parent) app.workspace.setActiveLeaf(this.leaf);
      });
    }

    onCreateNewFolderClick(event) {
      event.preventDefault();
      void this.createAbstractFile("folder", null, false);
    }
    onCreateNewNoteClick(event) {
      event.preventDefault();
      const parent = app.fileManager.getNewFileParent(app.workspace.getActiveFile()?.path ?? "");
      void this.createAbstractFile("file", parent, Keymap.isModEvent(event) || "tab");
    }
    async createAbstractFile(kind, folder, newLeaf) {
      let made = null;
      try {
        made = await (kind === "folder" ? app.fileManager.createNewFolder(folder) : app.fileManager.createNewMarkdownFile(folder));
      } catch (error) {
        new Notice(String(error));
        return;
      }
      void this.afterCreate(made, newLeaf);
    }
    async afterCreate(file, newLeaf) {
      if (!file) return;
      if (file instanceof TFile) {
        await app.workspace.getLeaf(newLeaf).openFile(file, { active: true, state: { mode: "source" }, eState: { rename: "all" } });
        return;
      }
      this.containerEl.ownerDocument.defaultView.requestAnimationFrame(() => {
        if (!this._loaded) return;
        this.sort();
        void this.startRenameFile(file);
      });
    }
    async startRenameFile(file) {
      if (isRoot(file)) return;
      await this.saveRename();
      this.exitRename();
      const row = this.fileItems[file.path];
      this.fileBeingRenamed = file;
      this.#openFoldersAbove(file);
      this.tree.infinityScroll.compute();
      this.tree.setFocusedItem(row);
      row.startRename();
    }
    async saveRename() {
      const file = this.fileBeingRenamed;
      if (!file) return true;
      const row = this.fileItems[file.path];
      const path = file.getNewPathAfterRename(row.innerEl.getText().trim());
      if (path === file.path) return true;
      try {
        await app.fileManager.renameFile(file, path);
        return true;
      } catch (error) {
        this.displayError(error.message, row);
        return false;
      }
    }
    displayError(text, row) { setTooltip(row.selfEl, text); }
    exitRename() {
      const file = this.fileBeingRenamed;
      if (!file) return;
      this.fileBeingRenamed = null;
      const row = this.fileItems[file.path];
      row?.updateTitle();
      row?.stopRename();
    }
    async onTitleBlur() {
      await this.saveRename();
      this.exitRename();
    }
    onDeleteSelectedFiles(event) {
      event.preventDefault();
      return Promise.all(this.tree.getSelectedItems().map(({ file }) => app.fileManager.trashFile(file)));
    }

    #clipboard(event, operation, rows) {
      const paths = outermost(rows.map(row => row.file)).map(file => file.path);
      if (!paths.length) return;
      event.preventDefault();
      event.clipboardData.setData("obsidian/files", JSON.stringify({ operation, paths }));
    }
    handleCopy(event) { this.#clipboard(event, "copy", this.tree.getSelectedItems()); }
    handleCut(event) {
      this.itemsBeingCut = this.tree.getSelectedItems();
      for (const row of this.itemsBeingCut) row.selfEl.addClass("is-cut");
      this.#clipboard(event, "cut", this.itemsBeingCut);
    }
    async handlePaste(event) {
      const raw = event.clipboardData.getData("obsidian/files");
      if (!raw) return;
      const { paths, operation } = JSON.parse(raw);
      const focused = this.tree.focusedItem?.file;
      const folder = focused ? (isFolder(focused) ? focused : focused.parent) : vault.getRoot();
      const files = outermost(paths.sort(byText).map(path => vault.getAbstractFileByPath(path)).filter(Boolean)).filter(file => mayEnter(file, folder));
      const placed = [];
      await this.workQueue.queue(async () => {
        if (operation === "cut") {
          await moveInto(files, folder);
          placed.push(...files.map(file => file.path));
          return;
        }
        for (const file of files) {
          const path = freePath(file, folder);
          await vault.copy(file, path);
          placed.push(path);
        }
      });
      for (const row of this.itemsBeingCut) row.selfEl.removeClass("is-cut");
      this.itemsBeingCut = [];
      this.tree.clearSelectedDoms();
      const rows = placed.map(path => this.fileItems[path]).filter(Boolean);
      for (const row of rows) this.tree.selectItem(row);
      if (!rows.length) return;
      this.tree.setFocusedItem(rows[0]);
      this.revealInFolder(rows[0].file);
    }

    dragRow(event, row) {
      const { selectedDoms } = this.tree;
      const rows = selectedDoms.size > 1 && selectedDoms.has(row) ? [...selectedDoms] : [row];
      dragManager.updateSource(rows.map(({ el, selfEl }) => (rows.length > 1 ? el : selfEl)), "is-being-dragged");
      if (rows.length > 1) return dragManager.dragFiles(event, rows.map(({ file }) => file), FILE_EXPLORER);
      return isFolder(row.file) ? dragManager.dragFolder(event, row.file, FILE_EXPLORER) : dragManager.dragFile(event, row.file, FILE_EXPLORER);
    }
    attachDropHandler(folder, element) {
      dragManager.handleDrop(element, (event, dragged, isOver) => {
        event.preventDefault();
        const row = this.fileItems[folder.path];
        clock.clearTimeout(this.hoverTimer);
        if (isOver && row) this.hoverTimer = clock.setTimeout(() => void row.setCollapsed(false), HOVER_OPEN_MS);
        const place = { hoverEl: element, hoverClass: "is-being-dragged-over" };
        if (!dragged) {
          if (!event.dataTransfer.types.includes("Files")) return undefined;
          if (!isOver) void app.importAttachments([...event.dataTransfer.files].map(attachmentOf), folder);
          return { ...place, dropEffect: "copy" };
        }
        const files = dragged.type === "files" ? dragged.files : [dragged.file].filter(Boolean);
        if (!files.length || !files.every(file => mayEnter(file, folder))) return undefined;
        if (!isOver) void moveInto(outermost(files), folder);
        return { ...place, dropEffect: "move", action: "Move into “" + (folder.name || vault.getName()) + "”" };
      }, true);
    }

    onFileContextMenu(event, file) {
      const menu = new Menu();
      const add = (section, title, icon, run) => menu.addItem(item => item.setSection(section).setTitle(title).setIcon(icon).onClick(run));
      const selected = [...this.tree.selectedDoms].map(row => row.file);
      if (selected.length > 1 && selected.includes(file)) {
        const outer = outermost(selected);
        const folder = isFolder(file) ? file : file.parent;
        add("action-primary", "New folder with selection (" + outer.length + " items)", "lucide-folder-plus", async () => {
          const made = await app.fileManager.createNewFolder(folder);
          await this.afterCreate(made, false);
          await moveInto(outer, made);
        });
        add("danger", "Delete", "lucide-trash-2", async () => { for (const each of selected) await app.fileManager.trashFile(each); });
        app.workspace.trigger("files-menu", menu, selected, "file-explorer-context-menu", null);
      } else {
        if (isFolder(file)) {
          add("action-primary", "New note", "lucide-edit", clicked => this.createAbstractFile("file", file, Keymap.isModEvent(clicked)));
          add("action-primary", "New folder", "lucide-folder-open", () => this.createAbstractFile("folder", file, false));
        }
        if (!isRoot(file)) {
          add("danger", "Rename...", "lucide-edit-3", () => this.startRenameFile(file));
          add("action", "Make a copy", "lucide-files", async () => this.afterCreate(await vault.copy(file, freePath(file, file.parent)), false));
          add("danger", "Delete", "lucide-trash-2", () => app.fileManager.trashFile(file));
          add("action", isFolder(file) ? "Move folder to..." : "Move file to...", "lucide-folder-tree", () => new MoveFileModal([file]).open());
          add("info.copy", "Copy path", "lucide-link", () => {});
          add("system", "Reveal in Finder", "lucide-arrow-up-right", () => {});
        }
        app.workspace.trigger("file-menu", menu, file, "file-explorer-context-menu", null);
      }
      const row = this.fileItems[file.path];
      if (row) this.tree.setFocusedItem(row);
      menu.showAtMouseEvent(event);
    }
  }

  const attachmentOf = file => {
    const at = file.name.lastIndexOf(".");
    return { name: at > 0 ? file.name.slice(0, at) : file.name, extension: at > 0 ? file.name.slice(at + 1) : "", data: file.arrayBuffer() };
  };
  const instance = {
    revealInFolder(file) {
      const leaf = app.workspace.getLeavesOfType(FILE_EXPLORER)[0];
      leaf?.view.revealInFolder?.(file);
    },
  };
  app.internalPlugins.plugins[FILE_EXPLORER] = { enabled: true, instance };
  void app.viewRegistry.registerView(FILE_EXPLORER, leaf => new FileExplorerView(leaf));
  return { View: FileExplorerView, Tree, dragManager, dispose: () => dragManager.dispose() };
}

export function sidebarWith(...panes) {
  const group = pane => {
    const [type, dimension] = [pane].flat();
    return { type: "tabs", ...(dimension ? { dimension } : {}), children: [{ type: "leaf", state: { type } }] };
  };
  return { left: { type: "split", direction: "horizontal", children: panes.map(group) } };
}
