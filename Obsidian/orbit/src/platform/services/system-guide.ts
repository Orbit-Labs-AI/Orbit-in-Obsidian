import { TFile, type App } from "obsidian";
import type { GuideHost, GuidePlace } from "../../contracts/system-guide.ts";

interface Inside { readonly workspace: { readonly leftRibbon?: { readonly items?: readonly { readonly title?: string }[] } } }

/** What the tour points at. Obsidian draws the signs in the first window only, and on a phone it keeps them in a menu. */
export function createGuideHost(app: App, page: Document): GuideHost {
  const { workspace, vault } = app;
  return {
    places(name) {
      const sign = [...page.querySelectorAll<HTMLElement>(".side-dock-ribbon-action")].find(one => one.getAttribute("aria-label") === name);
      const kept = (app as unknown as Inside).workspace.leftRibbon?.items?.some(({ title }) => title === name);
      const bar = page.querySelector<HTMLElement>(".mobile-navbar"), tab = workspace.getMostRecentLeaf()?.view.containerEl;
      const all: readonly (Omit<GuidePlace, "at"> & { readonly at: HTMLElement | null | undefined })[] = [
        { at: sign, side: "after", sign: true },
        { at: kept ? bar?.querySelector<HTMLElement>(".mobile-navbar-action-menu") : null, side: "above", sign: true },
        { at: bar, side: "above", sign: false },
        { at: tab?.querySelector<HTMLElement>(".view-header"), side: "below", sign: false },
        { at: tab, side: "below", sign: false },
      ];
      return all.flatMap(({ at, ...place }) => at?.isShown() ? [{ at, ...place }] : []);
    },
    lastNote: () => workspace.getLastOpenFiles().find(path => path.endsWith(".md") && vault.getFileByPath(path))
      ?? vault.getRoot().children.find(one => one instanceof TFile && one.extension === "md")?.path ?? null,
  };
}
