import type { App, Events, TAbstractFile, TFolder, View, WorkspaceLeaf } from "obsidian";
import type { NativeLists, PaneId, PaneList, PaneShows, SplitHostAdapter } from "../../contracts/split.ts";
import { acceptClipboard } from "./explorer-paste.ts";
import { shareBar, type OpenPane, type OpenPanes } from "./explorer-parts.ts";
import { replace } from "./patch.ts";
import { patchCoreReveal } from "./explorer-reveal.ts";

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

function isDesktopAdapter(adapter: unknown): adapter is DesktopAdapter {
  if (typeof adapter !== "object" || adapter === null) return false;
  const calls = ["reconcileDeletion", "reconcileFileInternal", "reconcileInternalFile", "queue", "getFullPath", "getRealPath"];
  if (!calls.every(name => typeof Reflect.get(adapter, name) === "function")) return false;
  const promises: unknown = Reflect.get(adapter, "fsPromises");
  return typeof promises === "object" && promises !== null && typeof Reflect.get(promises, "readdir") === "function";
}

export function desktopFolders(app: App): SplitHostAdapter["dots"] {
  const adapter: unknown = app.vault.adapter;
  if (!isDesktopAdapter(adapter)) return;
  return dotsOf(app, adapter);
}

function dotsOf(app: App, a: DesktopAdapter): NonNullable<SplitHostAdapter["dots"]> {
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

export interface Row {
  file: TAbstractFile;
  collapsed?: boolean;
  sort?(): void;
  setCollapsed?(value: boolean, slide?: boolean): Promise<void>;
}
export interface Explorer extends View {
  navFileContainerEl: HTMLElement;
  fileItems: Record<string, Row>;
  sortOrder: string;
  autoRevealFile: boolean;
  requestSort(): void;
  onCreate(file: TAbstractFile): void;
  sort(): void;
  setSortOrder?(order: string): void;
  setAutoReveal?(on: boolean): void;
  onToggleAutoReveal?(): void;
  onFileOpen?(file: TAbstractFile | null): void;
  revealActiveFile?(): void;
  activeDom?: Row | null;
  getSortedFolderItems(folder: TFolder): Row[];
  revealInFolder(file: TAbstractFile): void;
  tree: {
    id: string;
    filter?: ((row: Row) => boolean) | null;
    setCollapseAll(value: boolean): void;
    setSearchFilter?(filter: ((row: Row) => boolean) | null): void;
    applySearchFilter?(): void;
    clearSelectedDoms?(): void;
    selectItem?(row: Row): void;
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

function listsOf(app: App, main: Explorer, create: Factory, onScreen: OpenPanes): NativeLists {
  const root = app.vault.getRoot(), area = main.navFileContainerEl.parentElement!;
  const find = (path: string) => path ? app.vault.getAbstractFileByPath(path) : root;
  const folderAt = (path: string | null) => {
    const item = path ? find(path) : null;
    return item && "children" in item ? item as TFolder : null;
  };
  function relist(view: Explorer, folders: ReadonlySet<string>, top: string | null = null) {
    const scroll = view.tree.infinityScroll;
    for (const path of folders) {
      if (!path || path === top) continue;
      const item = view.fileItems[path];
      if (typeof item?.sort !== "function") continue;
      item.sort();
      scroll.invalidate(item, true);
    }
    if (folders.has("") || top !== null && folders.has(top)) {
      scroll.rootEl.vChildren.setChildren(view.getSortedFolderItems(root));
      scroll.invalidate(scroll.rootEl, true);
    }
    if (view.tree.filter) view.tree.applySearchFilter?.();
    scroll.queueCompute();
  }
  const follows = typeof main.onToggleAutoReveal === "function" ? {
    get on() { return Boolean(main.autoRevealFile); },
    toggle() { main.onToggleAutoReveal!(); },
  } : undefined;
  return { root, find, ...follows && { follows }, attach(ids, primary, includes, hears) {
    const doc = area.ownerDocument, stack = doc.createElement("div"), original = main.navFileContainerEl;
    stack.className = "orbit-split";
    original.before(stack);
    const undo: (() => void)[] = [];
    let closed = false, changing = false;
    const filtered = new Set<string>(), shown = new Map<PaneId, PaneShows>();
    const topOf = (id: PaneId) => folderAt(shown.get(id)?.folder ?? null);
    const orderOf = (id: PaneId) => shown.get(id)?.order ?? main.sortOrder;
    const lists = (id: PaneId, file: TAbstractFile) => {
      const top = topOf(id);
      return includes(id, file) && (!top || file.path.startsWith(top.path + "/"));
    };
    const close = () => {
      if (closed) return;
      closed = true;
      const resort = orderOf(primary) !== main.sortOrder;
      for (const end of undo.splice(0).reverse()) end();
      stack.replaceWith(original);
      if (resort) main.sort();
      else if (filtered.size) relist(main, filtered);
    };
    const arranged = (rows: Row[]) => {
      if (!hears.order || rows.length < 2) return rows;
      const given = rows.map(({ file }) => ({ path: file.path, name: file.name, folder: "children" in file })), wanted = hears.order(given);
      if (wanted === given) return rows;
      const own = new Map(rows.map(row => [row.file.path, row]));
      return wanted.flatMap(({ path }) => own.get(path) ?? []);
    };
    try {
      const trigger = app.vault.trigger;
      undo.push(replace(app.vault, "trigger", function(this: App["vault"], name: string, ...args: unknown[]) {
        const previous = changing;
        changing = !closed && ["create", "rename", "modify", "delete"].includes(name);
        try { return trigger.call(this, name, ...args); }
        finally { changing = previous; }
      }));
      const views = new Map<PaneId, OpenPane>();
      const panes = ids.map((id): PaneList => {
        const v = id === primary ? main : create(main.leaf);
        if (v !== main && v.containerEl !== main.containerEl) v.containerEl.remove();
        if (!supported(v) || v !== main && v.containerEl === main.containerEl) throw Error("File explorer unavailable");
        const head = doc.createElement("div"), body = v === main ? original : v.containerEl;
        const reveal = v.revealInFolder;
        const pane: OpenPane = {
          id, view: v, head, body, hears,
          scope: () => topOf(id)?.path ?? null,
          lists: file => lists(id, file),
          reveal: file => reveal?.call(v, file),
        };
        views.set(id, pane);
        head.className = "orbit-split-head";
        body.dataset.orbitPane = id;
        undo.push(acceptClipboard(app, v, body, id));
        stack.append(head, body);
        if (v !== main) {
          body.replaceChildren(v.navFileContainerEl);
          for (const event of ["contextmenu", "click", "dblclick"]) body.addEventListener(event, e => e.stopPropagation());
          const add = v.onCreate;
          v.onCreate = function(file) {
            if (file === root || includes(id, file)) return add.call(this, file);
          };
          v.tree.id = "orbit-split-" + id;
          Object.defineProperty(v, "autoRevealFile", { configurable: true, get: () => main.autoRevealFile, set() {} });
          undo.push(() => v.unload());
        }
        undo.push(replace(v, "requestSort", new Proxy(v.requestSort, {
          apply(sort, receiver, args) {
            if (!changing || closed) return Reflect.apply(sort, receiver, args);
          },
        })));
        const native = v.getSortedFolderItems;
        const sorted = (folder: TFolder) => {
          const before = v.sortOrder;
          v.sortOrder = orderOf(id);
          try { return native.call(v, folder); }
          finally { v.sortOrder = before; }
        };
        const list = (folder: TFolder) => {
          if (closed) return native.call(v, folder);
          const from = folder === root ? topOf(id) ?? root : folder;
          if (v !== main) {
            for (const file of from.children) if (!v.fileItems[file.path] && includes(id, file)) v.onCreate(file);
          }
          const all = sorted(from), rows = all.filter(row => includes(id, row.file)), ordered = arranged(rows);
          if (v === main && (from !== folder || rows.length !== all.length || ordered !== rows)) filtered.add(folder === root ? "" : folder.path).add(from === root ? "" : from.path);
          if (folder === root) body.toggleAttribute("data-empty", from === root && !rows.length);
          return ordered;
        };
        undo.push(() => {
          delete body.dataset.orbitPane;
          delete body.dataset.empty;
          delete body.dataset.folded;
          body.style.removeProperty("--orbit-share");
        });
        undo.push(replace(v, "getSortedFolderItems", list));
        if (v !== main) v.load();
        undo.push(onScreen.join(pane));
        const collapse = v.tree.setCollapseAll;
        function* folders(from: TFolder): Generator<Row> {
          for (const file of from.children) if ("children" in file) {
            const folder = file as TFolder, row = v.fileItems[folder.path];
            if (!includes(id, folder)) continue;
            if (row?.setCollapsed) yield row;
            yield* folders(folder);
          }
        }
        return {
          head, body,
          get order() { return orderOf(id); },
          show(next) {
            const was = topOf(id), order = orderOf(id);
            shown.set(id, next);
            const top = topOf(id);
            if (orderOf(id) !== order) v.sort();
            else if (top !== was) relist(v, new Set(["", ...was ? [was.path] : []]), top?.path);
            if (top !== was) v.navFileContainerEl.scrollTop = 0;
          },
          async unfoldAll(open, breathe) {
            let changed = 0;
            for (const row of [...folders(topOf(id) ?? root)]) if (row.collapsed === open) {
              changed++;
              if (!open) continue;
              await row.setCollapsed!(false, false);
              if (!await breathe()) break;
            }
            if (!open) collapse.call(v.tree, true);
            return changed;
          },
        };
      });
      undo.push(...shareBar(main, [...views.values()].flatMap(({ view }) => view === main ? [] : [view]), {
        before() { for (const [id, what] of shown) shown.set(id, { ...what, order: null }); },
        after() { hears.sorted?.(); },
      }));
      if (typeof main.revealInFolder === "function") {
        const reveal = (file: TAbstractFile) => {
          const pane = closed ? undefined : ids.find(id => includes(id, file));
          views.get(pane ?? primary)!.reveal(file);
        };
        undo.push(replace(main, "revealInFolder", file => {
          if (closed || !onScreen.routed) reveal(file);
          else void onScreen.reveal(file, () => reveal(file));
        }));
      }
      undo.push(patchCoreReveal(app, onScreen));
      return { panes, close, refresh(folders) {
        for (const { id, view } of views.values()) relist(view, folders, topOf(id)?.path);
      } };
    } catch (error) { close(); throw error; }
  } };
}

export function explorerHooks(app: App, desktop: boolean, onScreen: OpenPanes): Pick<SplitHostAdapter, "dots" | "explorer" | "moveActiveFile"> {
  return {
    explorer: explorer(app, onScreen),
    dots: desktop ? desktopFolders(app) : undefined,
    moveActiveFile(path) {
      const commands = (app as App & { commands: { executeCommandById(id: string): boolean } }).commands;
      return app.workspace.getActiveFile()?.path === path && !!commands?.executeCommandById?.("file-explorer:move-file");
    },
  };
}

function explorer(app: App, onScreen: OpenPanes): NonNullable<SplitHostAdapter["explorer"]> {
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
        end = mount(listsOf(app, watching as Explorer, create, onScreen));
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
