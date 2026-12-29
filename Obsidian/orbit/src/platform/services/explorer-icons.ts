import type { App } from "obsidian";
import type { ListPart } from "./explorer-parts.ts";
import { replace } from "./patch.ts";
import type { Explorer } from "./obsidian-explorer.ts";

interface IconicManager {
  refreshIcons?(unloading?: boolean): unknown;
  refreshChildIcons(items: unknown, elements: HTMLElement[], unloading: boolean): void;
}

interface IconicPlugin {
  fileIconManager?: IconicManager;
  getFileItems?(unloading: boolean): unknown;
}

interface AppWithPlugins extends App {
  plugins?: {
    getPlugin?(id: string): unknown;
    enablePlugin?(id: string): Promise<unknown>;
    disablePlugin?(id: string): Promise<unknown>;
  };
}

interface IconicHandle {
  readonly plugin: IconicPlugin;
  readonly manager: IconicManager;
}

function iconicApi(app: App): IconicHandle | null {
  const plugin = (app as AppWithPlugins).plugins?.getPlugin?.("iconic") as IconicPlugin | undefined;
  const manager = plugin?.fileIconManager;
  if (typeof manager?.refreshChildIcons !== "function" || typeof plugin?.getFileItems !== "function") return null;
  return { plugin, manager };
}

function paintIconicView(view: Explorer, api: IconicHandle, unloading = false): void {
  const root = view.navFileContainerEl?.querySelector?.(":scope > div");
  if (!root) return;
  try {
    const items = Array.from(root.children).filter((el): el is HTMLElement => el.classList.contains("tree-item"));
    api.manager.refreshChildIcons(api.plugin.getFileItems!(unloading), items, unloading);
  } catch {
    return;
  }
}

export function iconicPart(app: App): ListPart {
  const views = new Set<Explorer>();
  const observers = new Map<Explorer, { observer: MutationObserver; timer: ReturnType<typeof setTimeout> | null }>();
  let manager: IconicManager | null = null;
  let unwrapRefresh: (() => void) | null = null;
  let unwrapEnable: (() => void) | null = null;
  let unwrapDisable: (() => void) | null = null;

  const paintAll = (unloading = false) => {
    const api = iconicApi(app);
    if (!api) return;
    for (const view of views) paintIconicView(view, api, unloading);
  };

  const attachManager = () => {
    const api = iconicApi(app);
    if (!api) {
      unwrapRefresh?.();
      unwrapRefresh = null;
      manager = null;
      return null;
    }
    if (manager !== api.manager) {
      unwrapRefresh?.();
      unwrapRefresh = null;
      const origRefresh = api.manager.refreshIcons;
      if (typeof origRefresh === "function") {
        unwrapRefresh = replace(api.manager, "refreshIcons", function(this: IconicManager, unloading?: boolean) {
          const result = origRefresh.call(this, unloading);
          paintAll(unloading === true);
          return result;
        });
      }
      manager = api.manager;
    }
    return api;
  };

  const stopObserve = (view: Explorer) => {
    const entry = observers.get(view);
    if (!entry) return;
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.observer.disconnect();
    observers.delete(view);
  };

  const observeView = (view: Explorer) => {
    const api = attachManager();
    if (!api) return;
    paintIconicView(view, api, false);
    if (observers.has(view) || typeof MutationObserver !== "function") return;
    const root = view.navFileContainerEl?.querySelector?.(":scope > div");
    if (!root) return;
    const entry: { observer: MutationObserver; timer: ReturnType<typeof setTimeout> | null } = {
      timer: null,
      observer: new MutationObserver(mutations => {
        const relevant = mutations.some(m =>
          m.type === "attributes"
          || Array.from(m.addedNodes).some(node => node instanceof HTMLElement && node.classList.contains("tree-item")),
        );
        if (!relevant) return;
        if (entry.timer !== null) clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
          entry.timer = null;
          const current = iconicApi(app);
          if (current && views.has(view)) paintIconicView(view, current, false);
        }, 50);
      }),
    };
    entry.observer.observe(root, { subtree: true, childList: true, attributeFilter: ["data-path"] });
    observers.set(view, entry);
  };

  const watchPlugins = () => {
    const plugins = (app as AppWithPlugins).plugins;
    if (!plugins) return;
    if (!unwrapEnable && typeof plugins.enablePlugin === "function") {
      const orig = plugins.enablePlugin;
      unwrapEnable = replace(plugins, "enablePlugin", async function(this: NonNullable<AppWithPlugins["plugins"]>, id: string) {
        const result = await orig.call(this, id);
        if (id === "iconic") for (const view of views) observeView(view);
        return result;
      });
    }
    if (!unwrapDisable && typeof plugins.disablePlugin === "function") {
      const orig = plugins.disablePlugin;
      unwrapDisable = replace(plugins, "disablePlugin", async function(this: NonNullable<AppWithPlugins["plugins"]>, id: string) {
        if (id === "iconic") {
          paintAll(true);
          unwrapRefresh?.();
          unwrapRefresh = null;
          manager = null;
          for (const view of views) stopObserve(view);
        }
        return await orig.call(this, id);
      });
    }
  };

  return ({ view }) => {
    views.add(view);
    watchPlugins();
    observeView(view);
    return () => {
      views.delete(view);
      stopObserve(view);
      if (views.size === 0) {
        unwrapRefresh?.();
        unwrapRefresh = null;
        manager = null;
        unwrapEnable?.();
        unwrapEnable = null;
        unwrapDisable?.();
        unwrapDisable = null;
      }
    };
  };
}
