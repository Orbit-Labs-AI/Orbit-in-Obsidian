import { normalizeVaultPath } from "../../shared/path.ts";
import { MarkdownView, setIcon, TFile, type App, type EventRef, type Plugin, type WorkspaceLeaf } from "obsidian";
import {
  applyTeamLayout, DEFAULT_STATUS_MAX_VISIBLE, openDeviceTabs, parseNoteWidth, ribbonRegistration,
  type LayoutHost, type RenderedStatusEntry,
  type StartupEntry, type StatusBarHandlers,
} from "../../contracts/layout.ts";
import { Refusal } from "../../kernel/index.ts";

const WIDTH_VARS = ["--file-line-width", "--line-width"] as const;
const LEGACY_KEYS = ["orbit-text-width", "orbit-sidebar-tabs", "orbit-sync-team-layout", "orbit-sync-workspace-applied", "orbit-board-view"] as const;
const OBSIDIAN_VIEW_KEYS: Readonly<Record<string, string>> = {
  "all-properties": "plugins.properties.name-global",
  "file-properties": "plugins.properties.name-local",
  graph: "plugins.graph.name",
  localgraph: "plugins.graph.local-name",
  tag: "plugins.tag-pane.short-name",
  footnotes: "plugins.footnotes-pane.short-name",
  "webviewer-history": "plugins.webviewer.history-name",
};
const IDLE_BLUR_MS = 10 * 60_000;
/** The entry that holds what has no room in the bar. */
const MORE = "more";

interface ObsidianInternals {
  dragManager?: { draggable?: unknown };
  loadLocalStorage?(key: string): unknown;
  internalPlugins?: { plugins?: Record<string, { instance?: { name?: string }; views?: Record<string, unknown> }> };
  viewRegistry?: { viewByType?: Record<string, unknown>; getViewCreatorByType?(type: string): unknown };
  workspace: App["workspace"] & {
    getLayout?(): Record<string, unknown>;
    changeLayout?(layout: Record<string, unknown>): Promise<void>;
    ensureSideLeaf?(type: string, side: string, options?: unknown): Promise<unknown>;
    leftRibbon?: { hiddenItems?: Record<string, boolean>; ribbonItems?: readonly { id?: string; el?: HTMLElement }[] };
    rightSplit?: unknown;
  };
}

const setWidthVars = (el: HTMLElement | null | undefined, px: number) => { if (el?.style) for (const k of WIDTH_VARS) el.style.setProperty(k, `${px}px`); };
const clearWidthVars = (el: HTMLElement | null | undefined) => { if (el?.style) for (const k of WIDTH_VARS) el.style.removeProperty(k); };
const bindPress = (el: HTMLElement, onPress: (event: Event) => void) => {
  el.addEventListener("click", onPress);
  el.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onPress(event); } });
};

function collectLeaves(node: unknown, out: WorkspaceLeaf[]): void {
  if (!node || typeof node !== "object") return;
  const item = node as { getViewState?: unknown; children?: unknown[] };
  if (typeof item.getViewState === "function" && !Array.isArray(item.children)) { out.push(node as WorkspaceLeaf); return; }
  if (Array.isArray(item.children)) for (const child of item.children) collectLeaves(child, out);
}

const leafTypeOf = (leaf: WorkspaceLeaf): string => {
  try { return leaf.getViewState?.()?.type || leaf.view?.getViewType?.() || ""; } catch { return ""; }
};

export function createObsidianLayoutHost(plugin: Plugin, app: App, options: { readonly desktop: boolean }): LayoutHost & { dispose(): void } {
  const internal = app as unknown as ObsidianInternals;
  let container: HTMLElement | null = null;
  const styledDocs = new Set<Document>();
  const styledLeaves = new Set<HTMLElement>();
  let deviceWidthPx: number | null = null;

  const ensureContainer = () => {
    if (container && container.isConnected) return container;
    container?.remove();
    container = plugin.addStatusBarItem();
    container.addClass("orbit-status-bar-host");
    return container;
  };
  const items = new Map<string, HTMLElement>();
  let handlers: StatusBarHandlers | null = null;
  const clearStatusBar = () => { container?.remove(); container = null; items.clear(); };
  const statusBarCapacity = () => {
    const width = (container?.ownerDocument?.defaultView ?? (typeof window !== "undefined" ? window : undefined))?.innerWidth ?? 1200;
    return width < 640 ? 2 : width < 900 ? 3 : DEFAULT_STATUS_MAX_VISIBLE;
  };

  /** An entry keeps its element while it stands in the bar: a slip that was opened from it stays, and so does the focus. */
  const itemFor = (root: HTMLElement, id: string) => {
    const known = items.get(id);
    if (known) return known;
    const item = root.ownerDocument.createElement("span");
    items.set(id, item);
    bindPress(item, event => {
      if (!handlers || !item.hasAttribute("role")) return;
      if (id === MORE) handlers.onMore(item, event); else handlers.onPress(id, item, event);
    });
    return item;
  };
  const dress = (item: HTMLElement, cls: string, attributes: Readonly<Record<string, string>>, icon: string, words: string) => {
    const now = JSON.stringify([cls, attributes, icon, words]);
    if (item.dataset.drawn === now) return;
    for (const { name } of [...item.attributes]) item.removeAttribute(name);
    item.className = cls;
    for (const [name, value] of Object.entries(attributes)) item.setAttribute(name, value);
    item.replaceChildren();
    if (icon) setIcon(item.createSpan({ cls: "orbit-status-item-icon", attr: { "aria-hidden": "true" } }), icon);
    if (words) item.createSpan({ cls: "orbit-status-item-text", text: words });
    item.dataset.drawn = now;
  };

  const renderStatusBar = (visible: readonly RenderedStatusEntry[], overflow: readonly RenderedStatusEntry[], next: StatusBarHandlers) => {
    if (!options.desktop) { clearStatusBar(); return; }
    handlers = next;
    if (!visible.length && !overflow.length) { items.clear(); if (container) { container.replaceChildren(); container.hidden = true; } return; }
    const root = ensureContainer(), zh = next.language === "zh", press = { role: "button", tabindex: "0" };
    root.hidden = false;
    const stand = visible.map(entry => {
      const item = itemFor(root, entry.id);
      dress(item, `status-bar-item orbit-status-item${entry.clickable ? " mod-clickable" : ""}`, {
        "data-status-id": entry.id, "data-tone": entry.tone, ...entry.clickable && press,
        ...entry.sign && { "aria-label": `${entry.name[next.language]}${zh ? "：" : ": "}${entry.words}`, "data-tooltip-position": "top" },
      }, entry.icon, entry.sign ? "" : entry.words);
      return item;
    });
    if (overflow.length) {
      const more = itemFor(root, MORE);
      dress(more, "status-bar-item orbit-status-item mod-clickable orbit-status-more", {
        ...press, "aria-haspopup": "menu", "data-overflow-count": String(overflow.length), "aria-label": zh ? `更多 (${overflow.length})` : `More (${overflow.length})`,
      }, "", `… ${overflow.length}`);
      stand.push(more);
    }
    for (const [id, item] of items) if (!stand.includes(item)) { item.remove(); items.delete(id); }
    if (stand.some((item, at) => root.children[at] !== item)) root.replaceChildren(...stand);
  };

  const applyDeviceWidth = (pixels: number | null) => {
    deviceWidthPx = pixels;
    if (typeof document !== "undefined" && document.body) styledDocs.add(document);
    for (const doc of [...styledDocs]) {
      if (!doc.body?.style) { styledDocs.delete(doc); continue; }
      if (pixels !== null) setWidthVars(doc.body, pixels);
      else clearWidthVars(doc.body);
    }
  };
  const noteWidthOfFile = (file: TFile | null | undefined): number | null =>
    file && file.extension === "md" ? parseNoteWidth(app.metadataCache?.getFileCache?.(file)?.frontmatter?.["editor-width"]) : null;

  const refreshLeafWidths = () => {
    const next = new Map<HTMLElement, number>();
    for (const leaf of app.workspace.getLeavesOfType("markdown")) {
      if (!(leaf.view instanceof MarkdownView)) continue;
      const el = leaf.view.containerEl, doc = el?.ownerDocument;
      if (doc?.body && !styledDocs.has(doc)) { styledDocs.add(doc); if (deviceWidthPx !== null) setWidthVars(doc.body, deviceWidthPx); }
      const w = noteWidthOfFile(leaf.view.file);
      if (w !== null && el) next.set(el, w);
    }
    for (const el of styledLeaves) if (!next.has(el)) clearWidthVars(el);
    for (const [el, w] of next) setWidthVars(el, 700 + w * 10);
    styledLeaves.clear();
    for (const el of next.keys()) styledLeaves.add(el);
    return { activeNoteWidth: noteWidthOfFile(app.workspace.getActiveFile()) };
  };

  const clearWidths = () => {
    deviceWidthPx = null;
    for (const doc of styledDocs) clearWidthVars(doc.body);
    for (const el of styledLeaves) clearWidthVars(el);
    styledDocs.clear();
    styledLeaves.clear();
  };

  const readLegacyTextWidth = (): number | null => { try { return parseNoteWidth(internal.loadLocalStorage?.("orbit-text-width")); } catch { return null; } };
  const hasStoredWorkspace = async (): Promise<boolean> => {
    try { if (await app.vault.adapter.exists(`${app.vault.configDir || ".obsidian"}/workspace.json`)) return true; } catch {}
    for (const key of LEGACY_KEYS) try { if (internal.loadLocalStorage?.(key) != null) return true; } catch {}
    return false;
  };
  const sideLeafFor = (place: StartupEntry["place"]): WorkspaceLeaf | null =>
    place === "left" ? app.workspace.getLeftLeaf(false) : place === "right" ? app.workspace.getRightLeaf(false) : app.workspace.getLeaf("tab");

  const openStartupEntry = async (entry: StartupEntry): Promise<boolean> => {
    if (entry.kind === "view") {
      if (!internal.viewRegistry?.getViewCreatorByType?.(entry.target) || app.workspace.getLeavesOfType(entry.target).length > 0) return false;
      const leaf = sideLeafFor(entry.place);
      if (!leaf) return false;
      await leaf.setViewState({ type: entry.target, active: false, ...(entry.state && typeof entry.state === "object" ? { state: entry.state as Record<string, unknown> } : {}) });
      return true;
    }
    const targetPath = normalizeVaultPath(entry.target), file = app.vault.getAbstractFileByPath(targetPath);
    if (!(file instanceof TFile)) return false;
    let already = false;
    app.workspace.iterateAllLeaves(leaf => { if (leaf.view instanceof MarkdownView && leaf.view.file?.path === targetPath) already = true; });
    if (already) return false;
    const leaf = sideLeafFor(entry.place);
    if (!leaf) return false;
    await leaf.openFile(file, { active: false });
    return true;
  };

  const getOpenMarkdownTabs = () => {
    const paths: string[] = [];
    app.workspace.iterateAllLeaves(leaf => { if (leaf.view instanceof MarkdownView && leaf.view.file?.path) paths.push(leaf.view.file.path); });
    return { paths, active: app.workspace.getActiveFile()?.path ?? null };
  };

  const openMarkdownTabs = async (
    paths: readonly string[],
    active: string | null,
    mode: "append" | "replace",
    allow?: (path: string) => boolean,
  ) => {
    const resolveTarget = (rawPath: string): { readonly path: string; readonly file: TFile } | null => {
      const clean = normalizeVaultPath(rawPath);
      if (!clean || (allow && !allow(clean))) return null;
      const file = app.vault.getAbstractFileByPath(clean);
      if (!(file instanceof TFile)) return null;
      const resolved = normalizeVaultPath(file.path);
      if (!resolved || (allow && !allow(resolved))) return null;
      return { path: resolved, file };
    };
    const prior = mode === "replace" ? [...app.workspace.getLeavesOfType("markdown")] : [];
    const targetActive = active ? normalizeVaultPath(active) : null;
    let opened = 0, skippedMissing = 0, activeLeaf: WorkspaceLeaf | null = null, activePath: string | null = null;
    const created: WorkspaceLeaf[] = [];
    try {
      for (const rawPath of paths) {
        const target = resolveTarget(rawPath);
        if (!target) { skippedMissing += 1; continue; }
        const leaf = app.workspace.getLeaf("tab");
        created.push(leaf);
        const live = resolveTarget(target.path);
        if (!live) {
          created.pop();
          try { leaf.detach(); } catch {}
          skippedMissing += 1;
          continue;
        }
        const wantActive = live.path === targetActive && (!allow || allow(live.path));
        await leaf.openFile(live.file, { active: wantActive });
        if (wantActive) { activeLeaf = leaf; activePath = live.path; }
        opened += 1;
      }
      if (opened > 0) {
        const createdSet = new Set(created);
        for (const leaf of prior) if (!createdSet.has(leaf)) leaf.detach();
        if (activeLeaf) {
          const view = activeLeaf.view;
          const viewPath = view && typeof view === "object" && "file" in view
            && view.file && typeof view.file === "object" && "path" in view.file && typeof view.file.path === "string"
            ? view.file.path
            : undefined;
          const checkPath = normalizeVaultPath(viewPath ?? activePath ?? "");
          if (checkPath && resolveTarget(checkPath)) app.workspace.setActiveLeaf(activeLeaf, { focus: true });
        }
      }
    } catch {
      for (const leaf of created) { try { leaf.detach(); } catch {} }
      throw new Refusal("open-failed", openDeviceTabs.refuses!["open-failed"]!);
    }
    return { opened, skippedMissing };
  };

  const rightLeaves = (): WorkspaceLeaf[] => { const out: WorkspaceLeaf[] = []; collectLeaves(internal.workspace.rightSplit, out); return out; };
  const rightSidebarTypes = () => rightLeaves().map(leafTypeOf);
  const otherLeafTypes = () => {
    const right = new Set(rightLeaves()), types: string[] = [];
    app.workspace.iterateAllLeaves(leaf => { if (!right.has(leaf)) { const t = leafTypeOf(leaf); if (t) types.push(t); } });
    return types;
  };
  const closeRightLeaves = (indices: readonly number[]) => {
    const leaves = rightLeaves(), close = new Set(indices);
    for (const [index, leaf] of leaves.entries()) if (close.has(index)) leaf.detach();
    return close.size;
  };
  const seedRightLeaf = async (type: string): Promise<boolean> => {
    if (typeof internal.workspace.ensureSideLeaf === "function") { await internal.workspace.ensureSideLeaf(type, "right", { reveal: false, active: false }); return true; }
    const leaf = app.workspace.getRightLeaf(false);
    if (!leaf) return false;
    await leaf.setViewState({ type, active: false });
    return true;
  };
  const guardSideLeaf = (shouldRefuse: (type: string, side: string, options: unknown) => boolean) => {
    const ws = internal.workspace as unknown as Record<string, unknown>;
    if (typeof ws.ensureSideLeaf !== "function") return () => {};
    const original = ws.ensureSideLeaf as (type: string, side: string, opts?: unknown) => Promise<unknown>;
    const own = Object.hasOwn(ws, "ensureSideLeaf");
    const wrapper = function (this: unknown, type: string, side: string, opts?: unknown) {
      return shouldRefuse(type, side, opts) ? Promise.resolve(null) : original.call(this, type, side, opts);
    };
    ws.ensureSideLeaf = wrapper;
    return () => { if (ws.ensureSideLeaf === wrapper) { if (own) ws.ensureSideLeaf = original; else delete ws.ensureSideLeaf; } };
  };
  /** Asks Obsidian for its localized panel name: first via i18next for multi-view core plugins, then single-view internal plugins. */
  const viewName = (type: string): string | null => {
    const key = OBSIDIAN_VIEW_KEYS[type];
    const i18n = (globalThis as { i18next?: { exists?(k: string): boolean; t?(k: string): unknown } }).i18next;
    if (key && i18n?.t && (!i18n.exists || i18n.exists(key))) {
      const translated = i18n.t(key);
      if (typeof translated === "string" && translated && translated !== key) return translated;
    }
    const plugin = Object.values(internal.internalPlugins?.plugins ?? {}).find(one => Object.keys(one.views ?? {}).join() === type);
    return plugin?.instance?.name || null;
  };
  plugin.register?.(() => ribbonRegistration.delete(plugin));
  const applyRibbonPrefs = (order: readonly string[], hidden: Readonly<Record<string, boolean>>) => {
    const ribbon = internal.workspace.leftRibbon as typeof internal.workspace.leftRibbon & {
      items?: readonly { buttonEl?: HTMLElement }[];
      ribbonItemsEl?: HTMLElement;
    };
    if (!ribbon) return;
    const apply = (id: string, button: HTMLElement) => {
      const index = order.indexOf(id);
      button.style.order = order.length ? String(index < 0 ? order.length : index) : "";
      button.hidden = hidden[id] === true;
      button.style.display = button.hidden ? "none" : "";
    };
    ribbonRegistration.set(plugin, apply);
    const buttons = ribbon.ribbonItemsEl?.querySelectorAll<HTMLElement>("[data-orbit-way]") ?? ribbon.items?.map(item => item.buttonEl) ?? [];
    for (const button of buttons) if (button?.dataset.orbitWay) apply(button.dataset.orbitWay, button);
    if (ribbon.hiddenItems) for (const [k, v] of Object.entries(hidden)) { if (v) ribbon.hiddenItems[k] = true; else delete ribbon.hiddenItems[k]; }
    for (const { id, el } of ribbon.ribbonItems ?? []) if (id && el) apply(id, el);
  };
  const watchWorkspace = (handlers: { onLayoutChange(): void; onActiveLeafChange(type: string | null, inRight: boolean): void; onNoteWidthChange(): void; onIdleBlur(): void }) => {
    let blurTimer: number | null = null;
    const refs: EventRef[] = [
      app.workspace.on("layout-change", () => handlers.onLayoutChange()),
      app.workspace.on("active-leaf-change", leaf => handlers.onActiveLeafChange(leaf ? leafTypeOf(leaf) : null, Boolean(leaf && rightLeaves().includes(leaf)))),
      app.workspace.on("file-open", () => handlers.onNoteWidthChange()),
      app.workspace.on("window-open", () => handlers.onNoteWidthChange()),
      app.workspace.on("window-close", win => { const doc = (win as { doc?: Document })?.doc; if (doc) styledDocs.delete(doc); }),
    ];
    const changed = app.metadataCache.on("changed", file => {
      let open = app.workspace.getActiveFile()?.path === file.path;
      if (!open) app.workspace.iterateAllLeaves(leaf => { if (leaf.view instanceof MarkdownView && leaf.view.file?.path === file.path) open = true; });
      if (open) handlers.onNoteWidthChange();
    });
    const onBlur = () => { if (typeof window !== "undefined") { if (blurTimer !== null) window.clearTimeout(blurTimer); blurTimer = window.setTimeout(() => { blurTimer = null; handlers.onIdleBlur(); }, IDLE_BLUR_MS); } };
    const onFocus = () => { if (typeof window !== "undefined" && blurTimer !== null) { window.clearTimeout(blurTimer); blurTimer = null; } };
    if (typeof window !== "undefined") { window.addEventListener("blur", onBlur); window.addEventListener("focus", onFocus); }
    return () => {
      for (const ref of refs) app.workspace.offref(ref);
      app.metadataCache.offref(changed);
      if (typeof window !== "undefined") { window.removeEventListener("blur", onBlur); window.removeEventListener("focus", onFocus); if (blurTimer !== null) window.clearTimeout(blurTimer); }
    };
  };

  return {
    desktop: options.desktop, statusBarCapacity, renderStatusBar, clearStatusBar,
    applyDeviceWidth, refreshLeafWidths, clearWidths, readLegacyTextWidth, hasStoredWorkspace,
    isDragging: () => Boolean(internal.dragManager?.draggable),
    hasUnsavedDraft: () => false,
    saveEditors: async () => {
      for (const leaf of app.workspace.getLeavesOfType("markdown")) {
        const view = leaf.view as MarkdownView & { save?(): Promise<void> };
        if (typeof view.save === "function") {
          try { await view.save(); }
          catch { throw new Refusal("save-failed", applyTeamLayout.refuses!["save-failed"]!); }
        }
      }
    },
    getWorkspaceLayout: () => { try { return internal.workspace.getLayout?.() ?? null; } catch { return null; } },
    changeWorkspaceLayout: async next => { await internal.workspace.changeLayout?.(next); },
    getOpenMarkdownTabs, openMarkdownTabs, openStartupEntry, viewName,
    hasNote: path => app.vault.getAbstractFileByPath(normalizeVaultPath(path)) instanceof TFile,
    registeredViews: () => Object.keys(internal.viewRegistry?.viewByType ?? {}),
    rightSidebarTypes, otherLeafTypes, closeRightLeaves, seedRightLeaf, guardSideLeaf,
    applyRibbonPrefs, watchWorkspace,
    dispose: () => { clearStatusBar(); clearWidths(); },
  };
}
