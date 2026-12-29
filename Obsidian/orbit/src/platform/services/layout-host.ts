import { MarkdownView, normalizePath, setIcon, TFile, TFolder, type App, type EventRef, type Menu, type Plugin, type WorkspaceLeaf } from "obsidian";
import {
  DEFAULT_STATUS_MAX_VISIBLE,
  parseNoteWidth,
  TEXT_WIDTH_MAX,
  TEXT_WIDTH_MIN,
  type HostMenuEntry,
  type LayoutHost,
  type MenuTarget,
  type RenderedStatusEntry,
  type StartupEntry,
  type StatusBarHandlers,
  type TextWidthSliderState,
} from "../../contracts/layout.ts";
import type { Json } from "../../kernel/index.ts";

const WIDTH_VARS = ["--file-line-width", "--line-width"] as const;
const LEGACY_KEYS = [
  "orbit-text-width",
  "orbit-sidebar-tabs",
  "orbit-sync-team-layout",
  "orbit-sync-workspace-applied",
  "orbit-board-view",
] as const;
const IDLE_BLUR_MS = 10 * 60_000;

interface ObsidianInternals {
  dragManager?: { draggable?: unknown };
  loadLocalStorage?(key: string): unknown;
  viewRegistry?: { viewByType?: Record<string, unknown>; getViewCreatorByType?(type: string): unknown };
  workspace: App["workspace"] & {
    getLayout?(): Record<string, unknown>;
    changeLayout?(layout: Record<string, unknown>): Promise<void>;
    ensureSideLeaf?(type: string, side: string, options?: unknown): Promise<unknown>;
    leftRibbon?: { hiddenItems?: Record<string, boolean>; ribbonItems?: readonly { id?: string; el?: HTMLElement }[] };
    rightSplit?: unknown;
  };
}

const setWidthVars = (el: HTMLElement | null | undefined, px: number) => {
  if (!el?.style) return;
  for (const key of WIDTH_VARS) el.style.setProperty(key, `${px}px`);
};

const clearWidthVars = (el: HTMLElement | null | undefined) => {
  if (!el?.style) return;
  for (const key of WIDTH_VARS) el.style.removeProperty(key);
};

function collectLeaves(node: unknown, out: WorkspaceLeaf[]): void {
  if (!node || typeof node !== "object") return;
  const item = node as { getViewState?: unknown; children?: unknown[] };
  if (typeof item.getViewState === "function" && !Array.isArray(item.children)) {
    out.push(node as WorkspaceLeaf);
    return;
  }
  if (Array.isArray(item.children)) for (const child of item.children) collectLeaves(child, out);
}

const leafTypeOf = (leaf: WorkspaceLeaf): string => {
  try { return leaf.getViewState?.()?.type || leaf.view?.getViewType?.() || ""; }
  catch { return ""; }
};

export function createObsidianLayoutHost(
  plugin: Plugin,
  app: App,
  options: { readonly desktop: boolean },
): LayoutHost & { dispose(): void } {
  const internal = app as unknown as ObsidianInternals;
  let container: HTMLElement | null = null;
  const styledDocs = new Set<Document>();
  const styledLeaves = new Set<HTMLElement>();
  let deviceWidthPx: number | null = null;

  const ensureContainer = () => {
    if (container && container.isConnected) return container;
    container?.remove();
    const el = plugin.addStatusBarItem();
    el.addClass("orbit-status-bar-host");
    container = el;
    return el;
  };

  const clearStatusBar = () => {
    container?.remove();
    container = null;
  };

  const statusBarCapacity = () => {
    const win = container?.ownerDocument?.defaultView ?? (typeof window !== "undefined" ? window : undefined);
    const width = win?.innerWidth ?? 1200;
    if (width < 640) return 2;
    if (width < 900) return 3;
    return DEFAULT_STATUS_MAX_VISIBLE;
  };

  const mountSlider = (root: HTMLElement, entry: RenderedStatusEntry, slider: TextWidthSliderState, language: "zh" | "en") => {
    const { resolved } = slider;
    const item = root.createSpan({
      cls: "status-bar-item orbit-status-item orbit-text-width",
      attr: { "data-status-id": entry.id, "data-source": resolved.source },
    });
    const iconEl = item.createSpan({ cls: "orbit-status-item-icon", attr: { "aria-hidden": "true" } });
    setIcon(iconEl, entry.icon || "move-horizontal");

    const input = item.createEl("input", {
      cls: "orbit-text-width-slider slider",
      attr: {
        type: "range",
        min: String(TEXT_WIDTH_MIN),
        max: String(TEXT_WIDTH_MAX),
        step: "1",
        "aria-label": language === "zh"
          ? `正文宽度：${resolved.pixels} 像素（${resolved.value}）`
          : `Text width: ${resolved.pixels} px (${resolved.value})`,
        "aria-valuetext": `${resolved.pixels} px`,
      },
    });
    input.value = String(resolved.fallbackValue);

    const badge = item.createSpan({
      cls: "orbit-text-width-badge mod-clickable",
      attr: {
        role: "button",
        tabindex: "0",
        "data-source": resolved.source,
        "aria-label": language === "zh"
          ? `恢复默认正文宽度（当前 ${resolved.pixels} 像素）`
          : `Reset text width to default (now ${resolved.pixels} px)`,
      },
      text: resolved.source === "note"
        ? `${resolved.value} · ${language === "zh" ? "笔记" : "note"}`
        : String(resolved.value),
    });

    let rafId = 0;
    const win = input.ownerDocument.defaultView;
    input.addEventListener("input", () => {
      const nextVal = Number(input.value);
      badge.setText(String(nextVal));
      if (rafId || !win) return;
      rafId = win.requestAnimationFrame(() => {
        rafId = 0;
        slider.onPreview(Number(input.value));
      });
    });
    input.addEventListener("change", () => {
      if (rafId && win) { win.cancelAnimationFrame(rafId); rafId = 0; }
      slider.onCommit(Number(input.value));
    });
    input.addEventListener("dblclick", () => slider.onReset());
    badge.addEventListener("click", () => slider.onReset());
    badge.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      slider.onReset();
    });
  };

  const renderStatusBar = (
    visible: readonly RenderedStatusEntry[],
    overflow: readonly RenderedStatusEntry[],
    handlers: StatusBarHandlers,
  ) => {
    if (!options.desktop) {
      clearStatusBar();
      return;
    }
    if (!visible.length && !overflow.length) {
      if (container) {
        container.replaceChildren();
        container.hidden = true;
      }
      return;
    }
    const root = ensureContainer();
    root.hidden = false;
    root.replaceChildren();

    for (const entry of visible) {
      if (entry.slider) {
        mountSlider(root, entry, entry.slider, handlers.language);
        continue;
      }
      const item = root.createSpan({
        cls: entry.clickable ? "status-bar-item mod-clickable orbit-status-item" : "status-bar-item orbit-status-item",
        attr: {
          "data-status-id": entry.id,
          "data-tone": entry.tone,
          ...(entry.clickable ? { role: "button", tabindex: "0" } : {}),
        },
      });
      if (entry.icon) {
        const iconEl = item.createSpan({ cls: "orbit-status-item-icon", attr: { "aria-hidden": "true" } });
        setIcon(iconEl, entry.icon);
      }
      item.createSpan({ cls: "orbit-status-item-text", text: entry.words });
      if (entry.clickable) {
        const press = (event: Event) => handlers.onPress(entry.id, event);
        item.addEventListener("click", press);
        item.addEventListener("keydown", event => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          press(event);
        });
      }
    }

    if (overflow.length) {
      const moreLabel = handlers.language === "zh" ? `更多 (${overflow.length})` : `More (${overflow.length})`;
      const more = root.createSpan({
        cls: "status-bar-item mod-clickable orbit-status-item orbit-status-more",
        attr: {
          role: "button",
          tabindex: "0",
          "aria-haspopup": "menu",
          "aria-label": moreLabel,
          "data-overflow-count": String(overflow.length),
        },
      });
      more.createSpan({ text: `… ${overflow.length}` });
      const open = (event: Event) => handlers.onMore(more, event);
      more.addEventListener("click", open);
      more.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        open(event);
      });
    }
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

  const noteWidthOfFile = (file: TFile | null | undefined): number | null => {
    if (!file || file.extension !== "md") return null;
    const raw = app.metadataCache.getFileCache(file)?.frontmatter?.["editor-width"];
    return parseNoteWidth(raw);
  };

  const refreshLeafWidths = () => {
    const next = new Map<HTMLElement, number>();
    for (const leaf of app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) continue;
      const el = view.containerEl;
      const doc = el?.ownerDocument;
      if (doc?.body && !styledDocs.has(doc)) {
        styledDocs.add(doc);
        if (deviceWidthPx !== null) setWidthVars(doc.body, deviceWidthPx);
      }
      const w = noteWidthOfFile(view.file);
      if (w !== null && el) next.set(el, w);
    }
    for (const el of styledLeaves) if (!next.has(el)) clearWidthVars(el);
    for (const [el, w] of next) setWidthVars(el, 700 + w * 10);
    styledLeaves.clear();
    for (const el of next.keys()) styledLeaves.add(el);
    const activeNoteWidth = noteWidthOfFile(app.workspace.getActiveFile());
    return { activeNoteWidth };
  };

  const clearWidths = () => {
    deviceWidthPx = null;
    for (const doc of styledDocs) clearWidthVars(doc.body);
    for (const el of styledLeaves) clearWidthVars(el);
    styledDocs.clear();
    styledLeaves.clear();
  };

  const readLegacyTextWidth = (): number | null => {
    try {
      const raw = internal.loadLocalStorage?.("orbit-text-width");
      return parseNoteWidth(raw);
    } catch { return null; }
  };

  const hasStoredWorkspace = async (): Promise<boolean> => {
    try {
      const configDir = app.vault.configDir || ".obsidian";
      if (await app.vault.adapter.exists(`${configDir}/workspace.json`)) return true;
    } catch {}
    for (const key of LEGACY_KEYS) {
      try {
        if (internal.loadLocalStorage?.(key) != null) return true;
      } catch {}
    }
    return false;
  };

  const sideLeafFor = (place: StartupEntry["place"]): WorkspaceLeaf | null => {
    if (place === "left") return app.workspace.getLeftLeaf(false);
    if (place === "right") return app.workspace.getRightLeaf(false);
    return app.workspace.getLeaf("tab");
  };

  const openStartupEntry = async (entry: StartupEntry): Promise<boolean> => {
    if (entry.kind === "view") {
      if (!internal.viewRegistry?.getViewCreatorByType?.(entry.target)) return false;
      if (app.workspace.getLeavesOfType(entry.target).length > 0) return false;
      const leaf = sideLeafFor(entry.place);
      if (!leaf) return false;
      await leaf.setViewState({
        type: entry.target,
        active: false,
        ...(entry.state && typeof entry.state === "object" ? { state: entry.state as Record<string, unknown> } : {}),
      });
      return true;
    }
    const targetPath = normalizePath(entry.target);
    const file = app.vault.getAbstractFileByPath(targetPath);
    if (!(file instanceof TFile)) return false;
    let already = false;
    app.workspace.iterateAllLeaves(leaf => {
      if (leaf.view instanceof MarkdownView && leaf.view.file?.path === targetPath) already = true;
    });
    if (already) return false;
    const leaf = sideLeafFor(entry.place);
    if (!leaf) return false;
    await leaf.openFile(file, { active: false });
    return true;
  };

  const getOpenMarkdownTabs = () => {
    const paths: string[] = [];
    app.workspace.iterateAllLeaves(leaf => {
      if (leaf.view instanceof MarkdownView && leaf.view.file?.path) paths.push(leaf.view.file.path);
    });
    const active = app.workspace.getActiveFile()?.path ?? null;
    return { paths, active };
  };

  const openMarkdownTabs = async (paths: readonly string[], active: string | null, mode: "append" | "replace") => {
    if (mode === "replace") {
      for (const leaf of app.workspace.getLeavesOfType("markdown")) leaf.detach();
    }
    let opened = 0;
    let skippedMissing = 0;
    let activeLeaf: WorkspaceLeaf | null = null;
    for (const rawPath of paths) {
      const path = normalizePath(rawPath);
      const file = app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) { skippedMissing += 1; continue; }
      const leaf = app.workspace.getLeaf("tab");
      await leaf.openFile(file, { active: path === active });
      if (path === active) activeLeaf = leaf;
      opened += 1;
    }
    if (activeLeaf) app.workspace.setActiveLeaf(activeLeaf, { focus: true });
    return { opened, skippedMissing };
  };

  const rightLeaves = (): WorkspaceLeaf[] => {
    const out: WorkspaceLeaf[] = [];
    collectLeaves(internal.workspace.rightSplit, out);
    return out;
  };

  const rightSidebarTypes = () => rightLeaves().map(leafTypeOf).filter(Boolean);

  const otherLeafTypes = () => {
    const right = new Set(rightLeaves());
    const types: string[] = [];
    app.workspace.iterateAllLeaves(leaf => {
      if (!right.has(leaf)) {
        const type = leafTypeOf(leaf);
        if (type) types.push(type);
      }
    });
    return types;
  };

  const closeRightLeaves = (types: readonly string[], keepFirstOf: readonly string[] = []) => {
    const drop = new Set(types);
    const dedup = new Set(keepFirstOf);
    const seen = new Set<string>();
    let count = 0;
    for (const leaf of rightLeaves()) {
      const type = leafTypeOf(leaf);
      if (drop.has(type)) {
        try { leaf.detach(); count += 1; } catch {}
      } else if (dedup.has(type)) {
        if (seen.has(type)) {
          try { leaf.detach(); count += 1; } catch {}
        } else {
          seen.add(type);
        }
      }
    }
    return count;
  };

  const seedRightLeaf = async (type: string): Promise<boolean> => {
    if (typeof internal.workspace.ensureSideLeaf === "function") {
      await internal.workspace.ensureSideLeaf(type, "right", { reveal: false, active: false });
      return true;
    }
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
      if (shouldRefuse(type, side, opts)) return Promise.resolve(null);
      return original.call(this, type, side, opts);
    };
    ws.ensureSideLeaf = wrapper;
    return () => {
      if (ws.ensureSideLeaf !== wrapper) return;
      if (own) ws.ensureSideLeaf = original;
      else delete ws.ensureSideLeaf;
    };
  };

  const applyRibbonPrefs = (order: readonly string[], hidden: Readonly<Record<string, boolean>>) => {
    const ribbon = internal.workspace.leftRibbon;
    if (!ribbon) return;
    if (ribbon.hiddenItems) {
      for (const [key, isHidden] of Object.entries(hidden)) {
        if (isHidden) ribbon.hiddenItems[key] = true;
        else delete ribbon.hiddenItems[key];
      }
    }
    if (order.length && Array.isArray(ribbon.ribbonItems)) {
      const rank = new Map(order.map((id, i) => [id, i]));
      for (const item of ribbon.ribbonItems) {
        if (!item?.el) continue;
        const idx = item.id ? rank.get(item.id) : undefined;
        item.el.style.order = idx !== undefined ? String(idx) : "";
        item.el.hidden = Boolean(item.id && hidden[item.id]);
      }
    }
  };

  const bindContextMenus = (
    collector: (target: MenuTarget, about: Json) => readonly HostMenuEntry[],
    language: () => "zh" | "en",
  ) => {
    const addEntries = (menu: Menu, entries: readonly HostMenuEntry[]) => {
      const lang = language();
      for (const entry of entries) {
        menu.addItem(item => {
          item.setSection(`orbit-${entry.group}`).setTitle(entry.title[lang]).onClick(event => entry.onPress(event));
          if (entry.icon) item.setIcon(entry.icon);
          if (entry.group === "danger") item.setWarning(true);
        });
      }
    };
    const refs: EventRef[] = [
      app.workspace.on("file-menu", (menu, file, source) => {
        if (source === "pane-header" || source === "tab-header") {
          addEntries(menu, collector("pane-header", { path: file.path }));
        } else if (file instanceof TFolder) {
          addEntries(menu, collector("folder", { path: file.path }));
        }
      }),
      app.workspace.on("editor-menu", (menu, _editor, info) => {
        if (info.file) addEntries(menu, collector("note-editor", { path: info.file.path }));
      }),
    ];
    return () => { for (const ref of refs) app.workspace.offref(ref); };
  };

  const watchWorkspace = (handlers: {
    onLayoutChange(): void;
    onActiveLeafChange(type: string | null, inRight: boolean): void;
    onNoteWidthChange(): void;
    onIdleBlur(): void;
  }) => {
    let blurTimer: number | null = null;
    const refs: EventRef[] = [
      app.workspace.on("layout-change", () => handlers.onLayoutChange()),
      app.workspace.on("active-leaf-change", leaf => {
        handlers.onActiveLeafChange(leaf ? leafTypeOf(leaf) : null, Boolean(leaf && rightLeaves().includes(leaf)));
      }),
      app.workspace.on("file-open", () => handlers.onNoteWidthChange()),
      app.workspace.on("window-open", () => handlers.onNoteWidthChange()),
      app.workspace.on("window-close", win => {
        const doc = (win as { doc?: Document })?.doc;
        if (doc) styledDocs.delete(doc);
      }),
      app.metadataCache.on("changed", file => {
        let open = app.workspace.getActiveFile()?.path === file.path;
        if (!open) app.workspace.iterateAllLeaves(leaf => { if (leaf.view instanceof MarkdownView && leaf.view.file?.path === file.path) open = true; });
        if (open) handlers.onNoteWidthChange();
      }),
    ];
    const onBlur = () => {
      if (typeof window === "undefined") return;
      if (blurTimer !== null) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => { blurTimer = null; handlers.onIdleBlur(); }, IDLE_BLUR_MS);
    };
    const onFocus = () => {
      if (typeof window === "undefined" || blurTimer === null) return;
      window.clearTimeout(blurTimer);
      blurTimer = null;
    };
    if (typeof window !== "undefined") {
      window.addEventListener("blur", onBlur);
      window.addEventListener("focus", onFocus);
    }
    return () => {
      for (const ref of refs) app.workspace.offref(ref);
      if (typeof window !== "undefined") {
        window.removeEventListener("blur", onBlur);
        window.removeEventListener("focus", onFocus);
        if (blurTimer !== null) window.clearTimeout(blurTimer);
      }
    };
  };

  return {
    desktop: options.desktop,
    statusBarCapacity,
    renderStatusBar,
    clearStatusBar,
    applyDeviceWidth,
    refreshLeafWidths,
    clearWidths,
    readLegacyTextWidth,
    hasStoredWorkspace,
    isDragging: () => Boolean(internal.dragManager?.draggable),
    hasUnsavedDraft: () => false,
    saveEditors: async () => {
      for (const leaf of app.workspace.getLeavesOfType("markdown")) {
        const view = leaf.view as MarkdownView & { save?(): Promise<void> };
        if (typeof view.save === "function") await view.save().catch(() => {});
      }
    },
    getWorkspaceLayout: () => {
      try { return internal.workspace.getLayout?.() ?? null; }
      catch { return null; }
    },
    changeWorkspaceLayout: async next => { await internal.workspace.changeLayout?.(next); },
    getOpenMarkdownTabs,
    openMarkdownTabs,
    openStartupEntry,
    registeredViews: () => Object.keys(internal.viewRegistry?.viewByType ?? {}),
    rightSidebarTypes,
    otherLeafTypes,
    closeRightLeaves,
    seedRightLeaf,
    guardSideLeaf,
    applyRibbonPrefs,
    bindContextMenus,
    watchWorkspace,
    dispose: () => {
      clearStatusBar();
      clearWidths();
    },
  };
}
