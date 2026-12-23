import { createDom } from "../dom.mjs";
import { describeApp, printsAs } from "../print.mjs";
import { splitLink } from "./notes.mjs";
import { createViewClasses } from "./views.mjs";
import { createLeafClasses, createViewRegistry } from "./leaves.mjs";

export function createWorkspace(vault, { app = printsAs({ vault }, describeApp), dom, ...options } = {}) {
  const { clock, classes: { Events } } = vault;
  const ownsDom = !dom;
  dom ??= createDom({ clock });
  const views = createViewClasses(vault, options);
  const leaves = new Set(), windows = new Set(), work = new Set(), timers = new Set();
  let serial = 0;
  const nextId = () => "pane-" + ++serial;
  const track = promise => {
    work.add(promise);
    const done = () => work.delete(promise);
    promise.then(done, done);
    return promise;
  };
  const whenReady = callback => {
    const id = clock.setTimeout(() => { timers.delete(id); return callback(); }, 0);
    timers.add(id);
  };

  class Workspace extends Events {
    app = app;
    containerEl = dom.document.body.createDiv("workspace");
    activeLeaf = null;
    layoutReady = false;
    #recent = null;
    #lastFile = null;
    #callbacks = [];
    #layout = {};
    #save = vault.classes.debounce(() => vault.writeConfigJson("workspace", this.getLayout()), 1000, true);
    get activeEditor() {
      const view = this.activeLeaf?.view;
      return view?.editor && view.getMode() === "source" ? view : null;
    }
    getActiveFile() { return this.activeLeaf?.view.file ?? this.#lastFile; }
    getActiveViewOfType(Type) { return this.activeLeaf?.view instanceof Type ? this.activeLeaf.view : null; }
    getMostRecentLeaf() { return this.#recent; }
    getLeavesOfType(type) { return [...leaves].filter(leaf => leaf.getViewState().type === type); }
    getLeafById(id) { return [...leaves].find(leaf => leaf.id === id) ?? null; }
    iterateAllLeaves(fn) { for (const leaf of [...leaves]) if (fn(leaf) === true) break; }
    detachLeavesOfType(type) { return Promise.all(this.getLeavesOfType(type).map(leaf => leaf.detach())); }
    async idle() { while (work.size) await Promise.all([...work]); }
    requestSaveLayout() { this.#save(); }
    readWorkspaceFile() { return vault.readConfigJson("workspace"); }
    onLayoutReady(callback) { if (this.layoutReady) callback(); else this.#callbacks.push(callback); }
    onQuickPreview(file, text) { this.trigger("quick-preview", file, text); }
    async loadLayout() {
      if (this.layoutReady) return;
      await this.changeLayout(await this.readWorkspaceFile() ?? {});
      this.layoutReady = true;
      this.trigger("layout-ready");
      for (const callback of this.#callbacks.splice(0)) whenReady(callback);
    }
    async #restore(parent, state, container, visible = true) {
      if (state.type === "leaf") {
        const leaf = new WorkspaceLeaf(parent, state.id);
        leaves.add(leaf);
        leaf.containerEl.toggle(visible);
        await leaf.setViewState(state.state, null, { deferred: !visible });
        return leaf;
      }
      const split = new WorkspaceSplit(parent, container.createDiv("workspace-" + (state.type ?? "split")), state);
      for (const [i, child] of (state.children ?? []).entries()) {
        await this.#restore(split, child, split.containerEl, visible && !state.collapsed && (split.type !== "tabs" || i === split.currentTab));
      }
      if (state.collapsed) split.collapse();
      return split;
    }
    async changeLayout(layout) {
      await this.#clear();
      const { main, left, right, active, ...extra } = structuredClone(layout);
      this.#layout = extra;
      this.rootSplit = await this.#restore(null, main ?? {}, this.containerEl);
      this.leftSplit = await this.#restore(null, { direction: "horizontal", ...left }, this.containerEl);
      this.rightSplit = await this.#restore(null, { direction: "horizontal", ...right }, this.containerEl);
      const first = this.getLeafById(active) ?? [...leaves].find(leaf => leaf.getRoot() === this.rootSplit && !leaf.isDeferred) ?? this.createLeafInParent(this.rootSplit);
      await this.revealLeaf(first);
      this.trigger("layout-change");
    }
    getLayout() {
      return structuredClone({ ...this.#layout, main: this.rootSplit?.layout(), left: this.leftSplit?.layout(), right: this.rightSplit?.layout(), active: this.activeLeaf?.id });
    }
    createLeafInParent(parent, index) {
      const leaf = new WorkspaceLeaf(parent);
      leaves.add(leaf);
      if (Number.isInteger(index) && index >= 0 && index < parent.children.length - 1) {
        parent.children.pop();
        parent.children.splice(index, 0, leaf);
        parent.containerEl.insertBefore(leaf.containerEl, parent.children[index + 1].containerEl);
      }
      return leaf;
    }
    #tab(parent, split) {
      const tabs = !split && parent.children.find(item => item.type === "tabs");
      return this.createLeafInParent(tabs || new WorkspaceSplit(parent, parent.containerEl.createDiv("workspace-tabs"), { type: "tabs" }));
    }
    #nest(item, direction) {
      const { parent, dimension } = item;
      const nested = new WorkspaceSplit(null, parent.containerEl.createDiv("workspace-split"), { direction, dimension });
      parent.children.splice(parent.children.indexOf(item), 1, nested);
      parent.containerEl.insertBefore(nested.containerEl, item.containerEl);
      nested.containerEl.appendChild(item.containerEl);
      Object.assign(nested, { parent, children: [item] });
      Object.assign(item, { parent: nested }).setDimension(null);
    }
    createLeafBySplit(source, direction = "vertical", before = false) {
      const item = source.parent.type === "tabs" ? source.parent : source;
      if (item.parent.direction !== direction) this.#nest(item, direction);
      else if (item.dimension !== null) item.setDimension(item.dimension / 2);
      const { parent, dimension } = item;
      const tabs = new WorkspaceSplit(parent, parent.containerEl.createDiv("workspace-tabs"), { type: "tabs", dimension });
      parent.children.pop();
      parent.children.splice(parent.children.indexOf(item) + Number(!before), 0, tabs);
      parent.containerEl.insertBefore(tabs.containerEl, before ? item.containerEl : item.containerEl.nextSibling);
      const leaf = this.createLeafInParent(tabs);
      this.setActiveLeaf(leaf);
      return leaf;
    }
    #popout() {
      const win = dom.openWindow();
      const root = new WorkspaceSplit(null, win.document.body.createDiv("workspace"));
      windows.add(root);
      this.trigger("window-open", root, win);
      return root;
    }
    moveLeafToPopout(leaf) {
      const root = this.#popout();
      const tabs = new WorkspaceSplit(root, root.containerEl.createDiv("workspace-tabs"), { type: "tabs" });
      leaf.remove();
      leaf.setDimension(null);
      leaf.parent = tabs;
      tabs.children.push(leaf);
      tabs.containerEl.appendChild(leaf.containerEl);
      this.trigger("layout-change");
      return root;
    }
    getLeaf(kind = false) {
      if (!kind && this.#recent && !this.#recent.getViewState().pinned) return this.#recent;
      if (kind === "window") return this.#tab(this.#popout(), true);
      return this.#tab(this.rootSplit, kind === "split");
    }
    getLeftLeaf(split) { return this.#tab(this.leftSplit, split); }
    getRightLeaf(split) { return this.#tab(this.rightSplit, split); }
    async ensureSideLeaf(type, side, options) {
      const existing = this.getLeavesOfType(type)[0];
      if (existing) return existing;
      const leaf = side === "left" ? this.getLeftLeaf(false) : this.getRightLeaf(false);
      await leaf.setViewState({ type, ...options });
      return leaf;
    }
    setActiveLeaf(leaf) {
      if (leaf && !leaves.has(leaf)) throw new Error("A leaf belongs to another workspace");
      this.activeLeaf = leaf;
      if (leaf) {
        const root = leaf.getRoot();
        if (root === this.rootSplit || windows.has(root)) this.#recent = leaf;
        if (leaf.view.file) this.#lastFile = leaf.view.file;
        if (leaf.parent.type === "tabs") {
          leaf.parent.currentTab = leaf.parent.children.indexOf(leaf);
          for (const other of leaf.parent.children) other.containerEl.toggle(leaf === other);
        }
        root.expand();
        dom.focusWindow(root.win);
      }
      this.trigger("active-leaf-change", leaf);
      this.trigger("file-open", leaf?.view.file ?? null);
    }
    async revealLeaf(leaf) {
      await leaf.loadIfDeferred();
      this.setActiveLeaf(leaf);
    }
    async openLinkText(link, source, kind, options) {
      const { path } = splitLink(link);
      const file = app.metadataCache?.getFirstLinkpathDest(path, source) ?? vault.getFileByPath(path) ?? vault.getFileByPath(path + ".md");
      if (!file) throw new Error("Cannot open unresolved link " + link);
      await this.getLeaf(kind).openFile(file, options);
    }
    afterDetach(leaf, root) {
      leaves.delete(leaf);
      if (this.#recent === leaf) this.#recent = [...leaves].find(item => item.getRoot() === this.rootSplit) ?? null;
      if (this.activeLeaf === leaf) this.setActiveLeaf(this.#recent);
      if (windows.has(root) && ![...leaves].some(item => item.getRoot() === root)) {
        this.trigger("window-close", root, root.win);
        windows.delete(root);
        dom.closeWindow(root.win);
      }
      this.trigger("layout-change");
    }
    async #clear() {
      for (const leaf of [...leaves]) await leaf.detach();
      this.containerEl.empty();
      this.#lastFile = null;
    }
    async dispose() {
      for (const timer of timers) clock.clearTimeout(timer);
      this.#callbacks.length = 0;
      await this.idle();
      await this.#clear();
      this.#save.cancel();
      this.containerEl.remove();
      if (ownsDom) dom.dispose();
    }
  }

  const workspace = printsAs(new Workspace(), () => "workspace with " + leaves.size + " leaves");
  const { WorkspaceItem, WorkspaceSplit, WorkspaceLeaf } = createLeafClasses(workspace, views, { nextId, track });
  workspace.classes = { Workspace, WorkspaceItem, WorkspaceSplit, WorkspaceLeaf, ...views };
  app.workspace = workspace;
  app.viewRegistry = createViewRegistry(workspace);
  app.viewRegistry.registerView("markdown", leaf => new views.MarkdownView(leaf));
  return workspace;
}
