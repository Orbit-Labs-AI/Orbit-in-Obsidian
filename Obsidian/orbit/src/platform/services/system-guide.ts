import { TFile, type App } from "obsidian";
import type { GuideHost, GuidePlace } from "../../contracts/system-guide.ts";

interface Inside { readonly workspace: { readonly leftRibbon?: { readonly items?: readonly { readonly title?: string }[] } } }

type Seen = HTMLElement | false | null | undefined;

/** What the tour points at. Obsidian draws the signs in the first window only, and on a phone it keeps them in a menu. */
export function createGuideHost(app: App, page: Document): GuideHost {
  const { workspace, vault } = app;
  return {
    places(name) {
      const sign = [...page.querySelectorAll<HTMLElement>(".side-dock-ribbon-action")].find(one => one.getAttribute("aria-label") === name);
      const kept = (app as unknown as Inside).workspace.leftRibbon?.items?.some(({ title }) => title === name);
      const bar = page.querySelector<HTMLElement>(".mobile-navbar"), tab = workspace.getMostRecentLeaf()?.view.containerEl;
      const menu = kept && bar?.querySelector<HTMLElement>(".mobile-navbar-action-menu"), sidebar = kept && page.querySelector<HTMLElement>(".sidebar-toggle-button.mod-left");
      const head = tab?.querySelector<HTMLElement>(".view-header");
      const place = (at: Seen, side: GuidePlace["side"], marked?: Seen): readonly GuidePlace[] =>
        at && at.isShown() && (marked === undefined || marked && marked.isShown()) ? [{ at, side, sign: marked || null }] : [];
      return [
        ...place(sign, "after", sign ?? null), ...place(menu, "above", menu), ...place(head, "below", sidebar || null),
        ...place(bar, "above"), ...place(head, "below"), ...place(tab, "below"),
      ];
    },
    lastNote: () => workspace.getLastOpenFiles().find(path => path.endsWith(".md") && vault.getFileByPath(path))
      ?? vault.getRoot().children.find(one => one instanceof TFile && one.extension === "md")?.path ?? null,
  };
}
