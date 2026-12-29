import { setIcon, type App, type Plugin } from "obsidian";
import {
  DEFAULT_STATUS_MAX_VISIBLE,
  type LayoutHost,
  type RenderedStatusEntry,
  type StatusBarHandlers,
} from "../../contracts/layout.ts";

export function createObsidianLayoutHost(
  plugin: Plugin,
  _app: App,
  options: { readonly desktop: boolean },
): LayoutHost & { dispose(): void } {
  let container: HTMLElement | null = null;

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

  return {
    desktop: options.desktop,
    statusBarCapacity,
    renderStatusBar,
    clearStatusBar,
    dispose: clearStatusBar,
  };
}
