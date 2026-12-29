import type { App, Events, TAbstractFile, TFolder, View, WorkspaceLeaf } from "obsidian";
import type { NativeLists, PaneId, SplitHostAdapter } from "../../contracts/split.ts";

function replace<T extends object, K extends keyof T>(object: T, key: K, method: T[K]) {
  const before = Object.getOwnPropertyDescriptor(object, key);
  object[key] = method;
  return () => {
    if (object[key] !== method) return;
    if (before) Object.defineProperty(object, key, before);
    else Reflect.deleteProperty(object, key);
  };
}

type Reconcile = (real: string, path: string, recursive?: boolean) => Promise<void>;
interface DesktopAdapter {
  reconcileDeletion: Reconcile;
  reconcileFileInternal: Reconcile;
  reconcileInternalFile(path: string): Promise<void>;
  queue(run: () => Promise<void>): Promise<void>;
  getFullPath(path: string): string;
  getRealPath(path: string): string;
  fsPromises: { readdir(path: string): Promise<string[]> };
}

export function desktopFolders(app: App): SplitHostAdapter["dots"] {
  const a = app.vault.adapter as unknown as DesktopAdapter;
  if (![a.reconcileDeletion, a.reconcileFileInternal, a.reconcileInternalFile, a.queue, a.getFullPath,
    a.getRealPath, a.fsPromises?.readdir].every(fn => typeof fn === "function")) return;
  return (show, report) => {
    const original = a.reconcileDeletion, added = new Set<string>();
    let active = true;
    const dotted = /(?:^|\/)\./;
    const wanted = (path: string) => active && typeof path === "string" && dotted.test(path) && show(path);
    const reconcile: Reconcile = async (real, path, deep) => {
      if (wanted(path)) {
        const own = !app.vault.getAbstractFileByPath(path);
        try {
          await a.reconcileFileInternal(real, path);
          if (wanted(path)) {
            if (own) added.add(path);
            return;
          }
        } catch (error) {
          if ((error as { code?: string })?.code !== "ENOENT") report(error);
        }
      }
      await original.call(a, real, path, deep);
    };
    const restore = replace(a, "reconcileDeletion", reconcile);
    async function visit(folder: TFolder) {
      if (!active || (dotted.test(folder.path) && !show(folder.path))) return;
      const prefix = folder.path === "/" ? "" : folder.path + "/";
      const names = await a.fsPromises.readdir(a.getFullPath(folder.path));
      for (const name of names) {
        const path = prefix + name;
        if (!wanted(path) || app.vault.getAbstractFileByPath(path)) continue;
        await a.queue(async () => {
          if (!active) return;
          await a.reconcileInternalFile(path);
          if (app.vault.getAbstractFileByPath(path)) added.add(path);
        });
      }
      for (const file of folder.children) if ("children" in file && active) await visit(file as TFolder);
    }
    const ready = visit(app.vault.getRoot()).catch(report);
    return { ready, async stop() {
      active = false;
      restore();
      await ready;
      for (const path of added) if (app.vault.getAbstractFileByPath(path)) {
        await a.queue(() => original.call(a, a.getRealPath(path), path, true));
      }
    } };
  };
}

interface Row { file: TAbstractFile; sort?(): void }
interface Explorer extends View {
  navFileContainerEl: HTMLElement;
  fileItems: Record<string, Row>;
  sortOrder: string;
  requestSort(): void;
  onCreate(file: TAbstractFile): void;
  sort(): void;
  getSortedFolderItems(folder: TFolder): Row[];
  revealInFolder(file: TAbstractFile): void;
  tree: {
    id: string;
    setCollapseAll(value: boolean): void;
    infinityScroll: {
      rootEl: { vChildren: { setChildren(rows: Row[]): void } };
      invalidate(item: unknown, deep: boolean): void;
      queueCompute(): void;
    };
  };
}

function supported(v: Explorer) {
  const sc = v?.tree?.infinityScroll;
  return v?.navFileContainerEl?.parentElement && v.fileItems &&
    [v.load, v.unload, v.onCreate, v.requestSort, v.sort, v.getSortedFolderItems, v.tree?.setCollapseAll, sc?.rootEl?.vChildren?.setChildren,
      sc?.invalidate, sc?.queueCompute].every(fn => typeof fn === "function");
}

type Factory = (leaf: WorkspaceLeaf) => Explorer;

function listsOf(app: App, main: Explorer, create: Factory): NativeLists {
  const root = app.vault.getRoot(), area = main.navFileContainerEl.parentElement!;
  const find = (path: string) => path ? app.vault.getAbstractFileByPath(path) : root;
  function relist(view: Explorer, folders: ReadonlySet<string>) {
    const scroll = view.tree.infinityScroll;
    for (const path of folders) {
      if (!path) {
        scroll.rootEl.vChildren.setChildren(view.getSortedFolderItems(root));
        scroll.invalidate(scroll.rootEl, true);
      } else {
        const item = view.fileItems[path];
        if (typeof item?.sort !== "function") continue;
        item.sort();
        scroll.invalidate(item, true);
      }
    }
    scroll.queueCompute();
  }
  return { root, find, attach(ids, primary, includes) {
    const doc = area.ownerDocument, stack = doc.createElement("div"), original = main.navFileContainerEl;
    stack.className = "orbit-split";
    original.before(stack);
    const undo: (() => void)[] = [];
    let closed = false, changing = false;
    const filtered = new Set<string>();
    const close = () => {
      if (closed) return;
      closed = true;
      for (const end of undo.splice(0).reverse()) end();
      stack.replaceWith(original);
      if (filtered.size) relist(main, filtered);
    };
    try {
      const trigger = app.vault.trigger;
      undo.push(replace(app.vault, "trigger", function(this: App["vault"], name: string, ...args: unknown[]) {
        const previous = changing;
        changing = !closed && ["create", "rename", "modify", "delete"].includes(name);
        try { return trigger.call(this, name, ...args); }
        finally { changing = previous; }
      }));
      const views = new Map<PaneId, Explorer>();
      const panes = ids.map(id => {
        const v = id === primary ? main : create(main.leaf);
        if (v !== main && v.containerEl !== main.containerEl) v.containerEl.remove();
        if (!supported(v) || v !== main && v.containerEl === main.containerEl) throw Error("File explorer unavailable");
        views.set(id, v);
        const head = doc.createElement("div"), body = v === main ? original : v.containerEl;
        head.className = "orbit-split-head";
        body.dataset.orbitPane = id;
        stack.append(head, body);
        if (v !== main) {
          body.replaceChildren(v.navFileContainerEl);
          for (const event of ["contextmenu", "click", "dblclick"]) body.addEventListener(event, e => e.stopPropagation());
          const add = v.onCreate;
          v.onCreate = function(file) {
            if (file === root || includes(id, file)) return add.call(this, file);
          };
          v.tree.id = "orbit-split-" + id;
          v.sortOrder = main.sortOrder;
          undo.push(() => v.unload());
        }
        undo.push(replace(v, "requestSort", new Proxy(v.requestSort, {
          apply(sort, receiver, args) {
            if (!changing || closed) return Reflect.apply(sort, receiver, args);
          },
        })));
        const sorted = v.getSortedFolderItems;
        const list = (folder: TFolder) => {
          if (closed) return sorted.call(v, folder);
          if (v !== main) {
            for (const file of folder.children) if (!v.fileItems[file.path] && includes(id, file)) v.onCreate(file);
          }
          const all = sorted.call(v, folder);
          const rows = all.filter(row => includes(id, row.file));
          if (v === main && rows.length !== all.length) filtered.add(folder === root ? "" : folder.path);
          if (folder === root) body.toggleAttribute("data-empty", !rows.length);
          return rows;
        };
        undo.push(() => {
          delete body.dataset.orbitPane;
          delete body.dataset.empty;
          delete body.dataset.folded;
          body.style.removeProperty("--orbit-share");
        });
        undo.push(replace(v, "getSortedFolderItems", list));
        if (v !== main) v.load();
        return { head, body, collapse: () => v.tree.setCollapseAll(true) };
      });
      if (typeof main.revealInFolder === "function") {
        const reveal = main.revealInFolder;
        const route = (file: TAbstractFile) => {
          if (closed) return reveal.call(main, file);
          const pane = ids.find(id => includes(id, file));
          const owner = pane && views.get(pane);
          if (!owner || owner === main || typeof owner.revealInFolder !== "function") return reveal.call(main, file);
          return owner.revealInFolder(file);
        };
        undo.push(replace(main, "revealInFolder", route));
      }
      return { panes, close, refresh(folders) {
        for (const view of views.values()) relist(view, folders);
      } };
    } catch (error) { close(); throw error; }
  } };
}

export function explorerHooks(app: App, desktop: boolean): Pick<SplitHostAdapter, "dots" | "explorer" | "moveActiveFile" | "watchLegacyRules"> {
  return {
    explorer: explorer(app),
    dots: desktop ? desktopFolders(app) : undefined,
    moveActiveFile(path) {
      const commands = (app as App & { commands: { executeCommandById(id: string): boolean } }).commands;
      return app.workspace.getActiveFile()?.path === path && !!commands?.executeCommandById?.("file-explorer:move-file");
    },
    watchLegacyRules(changed) {
      const ref = (app.vault as Events).on("raw", path => { if (path === ".split-explorer") changed(); });
      return () => app.vault.offref(ref);
    },
  };
}

function explorer(app: App): NonNullable<SplitHostAdapter["explorer"]> {
  return (mount, unavailable) => {
    const { workspace } = app;
    let watching: View | undefined, end: (() => void) | undefined, closed = false;
    let observer: IntersectionObserver | undefined;
    const visible: IntersectionObserverCallback = (entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting || entry.target !== watching?.containerEl || closed) continue;
        observer.unobserve(entry.target);
        const registry = (app as App & { viewRegistry?: { getViewCreatorByType?(type: string): Factory } }).viewRegistry;
        const create = registry?.getViewCreatorByType?.("file-explorer");
        if (typeof create !== "function" || typeof app.vault.trigger !== "function" || !supported(watching as Explorer)) { unavailable(); return; }
        end = mount(listsOf(app, watching as Explorer, create));
      }
    };
    const observe = () => {
      if (closed || !workspace.layoutReady) return;
      const leaf = workspace.getLeavesOfType("file-explorer")[0];
      if (leaf?.view === watching && watching) return;
      observer?.disconnect();
      end?.();
      end = undefined;
      watching = leaf?.view;
      if (!watching) unavailable(true);
      else if (leaf?.isDeferred) watching = undefined;
      else if (typeof IntersectionObserver === "undefined") unavailable();
      else (observer ??= new IntersectionObserver(visible)).observe(watching.containerEl);
    };
    const ref = workspace.on("layout-change", observe), active = workspace.on("active-leaf-change", observe);
    workspace.onLayoutReady(observe);
    return () => { closed = true; workspace.offref(ref); workspace.offref(active); observer?.disconnect(); end?.(); };
  };
}
