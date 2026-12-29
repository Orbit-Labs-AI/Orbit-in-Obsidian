import { TFile, type App } from "obsidian";
import type { GuideHost, GuidePlace } from "../../contracts/system-guide.ts";

const hasRibbon = (workspace: object, name: string): boolean => {
  if (!("leftRibbon" in workspace) || typeof workspace.leftRibbon !== "object" || workspace.leftRibbon === null) return false;
  if (!("items" in workspace.leftRibbon) || !Array.isArray(workspace.leftRibbon.items)) return false;
  return workspace.leftRibbon.items.some(item => typeof item === "object" && item !== null && "title" in item && item.title === name);
};

/** What the tour points at. Obsidian draws the signs in the first window only; a phone keeps them in a menu, a tablet in its sidebar. */
export function createGuideHost(app: App, page: Document, previousGuide: GuideHost["previousGuide"]): GuideHost {
  const { workspace, vault } = app;
  const seen = (selector: string, fits: (one: HTMLElement) => boolean = () => true) =>
    [...page.querySelectorAll<HTMLElement>(selector)].find(one => one.isShown() && fits(one)) ?? null;
  return {
    previousGuide,
    hasNote: path => Boolean(vault.getFileByPath(path)),
    places(name) {
      const kept = hasRibbon(workspace, name), tab = workspace.getMostRecentLeaf()?.view.containerEl;
      const sign = seen(".side-dock-ribbon-action", one => one.getAttribute("aria-label") === name), menu = kept ? seen(".mobile-navbar-action-menu") : null;
      const sidebar = kept ? seen(".sidebar-toggle-button.mod-left .clickable-icon") : null, bar = seen(".mobile-navbar"), head = seen(".view-header", one => tab?.contains(one) === true);
      const all: readonly (GuidePlace | null)[] = [
        sign && { at: sign, side: "after", sign },
        menu && { at: menu, side: "above", sign: menu, inside: "menu" },
        head && sidebar && { at: head, side: "below", sign: sidebar, inside: "sidebar" },
        bar && { at: bar, side: "above", sign: null },
        head && { at: head, side: "below", sign: null },
        tab?.isShown() ? { at: tab, side: "below", sign: null } : null,
      ];
      return all.filter(place => place !== null);
    },
    lastNote: () => workspace.getLastOpenFiles().find(path => path.endsWith(".md") && vault.getFileByPath(path))
      ?? vault.getRoot().children.find(one => one instanceof TFile && one.extension === "md")?.path ?? null,
  };
}
