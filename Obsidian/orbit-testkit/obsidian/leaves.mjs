import { printsAs } from "../print.mjs";

export function createLeafClasses(workspace, views, { nextId, track }) {
  class WorkspaceItem {
    dimension = null;
    constructor(parent, containerEl, id = nextId()) {
      Object.assign(this, { parent, workspace, containerEl, id });
      parent?.children.push(this);
    }
    setDimension(value) {
      this.dimension = value > 0 && value < 100 ? value : null;
      this.containerEl.style.flexGrow = this.dimension === null ? "" : String(this.dimension);
    }
    getRoot() { return this.parent?.getRoot() ?? this; }
    getContainer() { return this.getRoot(); }
    remove() {
      const { parent } = this;
      parent?.children.splice(parent.children.indexOf(this), 1);
      this.parent = null;
      this.containerEl.remove();
      parent?.closeUp();
    }
  }
  printsAs(WorkspaceItem, item => item.type + " " + item.id);

  class WorkspaceSplit extends WorkspaceItem {
    children = [];
    constructor(parent, el, state = {}) {
      super(parent, el, state.id);
      const { children, dimension, ...props } = state;
      this.props = props;
      this.type = state.type ?? "split";
      this.direction = state.direction ?? "vertical";
      if (dimension) this.setDimension(dimension);
      if (this.type === "tabs") {
        this.resizeHandleEl = el.createEl("hr", "workspace-leaf-resize-handle");
        this.tabHeaderContainerEl = el.createDiv("workspace-tab-header-container");
        this.tabsInnerEl = this.tabHeaderContainerEl.createDiv("workspace-tab-header-container-inner");
      }
      this.currentTab = state.currentTab ?? 0;
      this.collapsed = Boolean(state.collapsed);
      this.win = el.ownerDocument.defaultView;
    }
    closeUp() {
      const { parent, children: [last, second] } = this;
      if (!parent || second || (last && this.type === "tabs")) return;
      if (!last) {
        this.remove();
        return;
      }
      parent.children.splice(parent.children.indexOf(this), 1, last);
      parent.containerEl.insertBefore(last.containerEl, this.containerEl);
      Object.assign(last, { parent }).setDimension(this.dimension);
      this.parent = null;
      this.containerEl.remove();
    }
    expand() { this.collapsed = false; this.containerEl.show(); }
    collapse() { this.collapsed = true; this.containerEl.hide(); }
    layout() {
      const node = { ...this.props, id: this.id, type: this.type, children: this.children.map(child => child.layout()) };
      if (this.type === "tabs") node.currentTab = this.currentTab;
      if (this.dimension) node.dimension = this.dimension;
      if (this.collapsed || "collapsed" in node) node.collapsed = this.collapsed;
      return node;
    }
  }

  class Placeholder extends views.View {
    constructor(leaf, type, state) { super(leaf); Object.assign(this, { type, state, navigation: type === "empty" }); }
    getViewType() { return this.type; }
    getState() { return this.state; }
    async setState(state) { this.state = state; }
  }

  class WorkspaceLeaf extends WorkspaceItem {
    type = "leaf";
    isDeferred = false;
    #serial = Promise.resolve();
    #detaching;
    #state = { type: "empty" };
    constructor(parent, id) {
      super(parent, parent.containerEl.createDiv("workspace-leaf"), id);
      this.view = new Placeholder(this, "empty", {});
    }
    layout() { return { id: this.id, type: "leaf", state: this.getViewState() }; }
    getViewState() { return { ...this.#state, state: this.view.getState() }; }
    getEphemeralState() { return this.view.getEphemeralState(); }
    setEphemeralState(state) { this.view.setEphemeralState(state); }
    updateHeader() { this.view.titleEl?.setText(this.view.getDisplayText()); }
    #queue(work) {
      const result = this.#serial.then(work);
      this.#serial = result.catch(() => {});
      return track(result);
    }
    async #close() {
      const view = this.view;
      await view.onClose();
      view.unload();
      view.containerEl.remove();
    }
    setViewState(state, ephemeral = null, { deferred = false, rebuild = false } = {}) {
      return this.#queue(async () => {
        if (!this.parent) throw new Error("Detached leaf");
        const { type, state: data = {}, active, ...rest } = state;
        if (this.view.getViewType() !== type || this.isDeferred !== deferred || rebuild) {
          await this.#close();
          const make = !deferred && workspace.app.viewRegistry.getViewCreatorByType(type);
          this.isDeferred = deferred;
          this.view = make ? make(this) : new Placeholder(this, type, data);
          this.view.containerEl.setAttribute("data-type", type);
          await this.view.load();
          if (!deferred) await this.view.onOpen();
        }
        this.#state = { type, ...rest };
        await this.view.setState(data, { history: false });
        this.updateHeader();
        if (active) workspace.setActiveLeaf(this);
        if (ephemeral) this.setEphemeralState(ephemeral);
        workspace.trigger("layout-change");
      });
    }
    rebuildView() { return this.setViewState(this.getViewState(), this.getEphemeralState(), { rebuild: true, deferred: this.isDeferred }); }
    async loadIfDeferred() {
      if (this.isDeferred) await this.setViewState(this.getViewState());
    }
    async openFile(file, options = {}) {
      const { viewRegistry } = workspace.app, type = viewRegistry.getTypeByExtension(file.extension);
      await this.setViewState({ type: viewRegistry.getViewCreatorByType(type) ? type : "markdown", state: { ...options.state, file: file.path }, active: options.active !== false });
      if (options.eState) this.setEphemeralState(options.eState);
    }
    async #leave() {
      await this.#close();
      const root = this.getRoot();
      this.remove();
      workspace.afterDetach(this, root);
    }
    detach() {
      return this.#detaching ??= this.#queue(() => this.#leave()).catch(error => { this.#detaching = null; throw error; });
    }
    dropFile(file) {
      return this.#queue(async () => {
        if (this.view.file !== file) return;
        await this.#close();
        this.#state = { type: "empty" };
        this.view = new Placeholder(this, "empty", {});
        if (this.parent.children.length > 1) { await this.#leave(); return; }
        if (workspace.activeLeaf === this) workspace.setActiveLeaf(this);
        workspace.trigger("layout-change");
      });
    }
  }
  return { WorkspaceItem, WorkspaceSplit, WorkspaceLeaf };
}

export function createViewRegistry(workspace) {
  const viewByType = {};
  const rebuild = type => Promise.all(workspace.getLeavesOfType(type).map(leaf => leaf.rebuildView()));
  const extensions = new Map([["md", "markdown"], ["pdf", "pdf"], ["canvas", "canvas"], ["base", "bases"],
    ...["png", "jpg", "jpeg", "svg", "webp", "gif"].map(ext => [ext, "image"])]);
  return Object.assign(new workspace.app.vault.classes.Events(), {
    isExtensionRegistered: ext => extensions.has(ext),
    getTypeByExtension: ext => extensions.get(ext) ?? null,
    registerExtensions(names, type) {
      if (names.some(name => extensions.has(name))) throw new Error("Attempting to register an existing extension");
      for (const name of names) extensions.set(name, type);
      this.trigger("extensions-updated");
    },
    unregisterExtensions(names) {
      for (const name of names) extensions.delete(name);
      this.trigger("extensions-updated");
    },
    viewByType,
    getViewCreatorByType: type => viewByType[type],
    registerView(type, make) {
      if (Object.hasOwn(viewByType, type)) throw new Error("Attempting to register an existing view type: " + type);
      viewByType[type] = make;
      return rebuild(type);
    },
    unregisterView(type) {
      if (!Object.hasOwn(viewByType, type)) return undefined;
      delete viewByType[type];
      return rebuild(type);
    },
  });
}
