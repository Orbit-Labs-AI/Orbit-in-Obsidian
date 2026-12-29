import { TFile, type App } from "obsidian";
import type { GuideHost } from "../../contracts/system-guide.ts";

const PHONE_MENU = ".mobile-navbar-action.mod-ribbon";
const shown = (element: HTMLElement | null | undefined) => element?.isShown() ? element : null;

/** What the tour points at. Obsidian draws the signs in the first window only. */
export function createGuideHost({ workspace, vault }: App, page: Document): GuideHost {
  return {
    sign: name => shown([...page.querySelectorAll<HTMLElement>(".side-dock-ribbon-action")].find(sign => sign.getAttribute("aria-label") === name))
      ?? shown(page.querySelector<HTMLElement>(PHONE_MENU)),
    front() {
      const view = workspace.getMostRecentLeaf()?.view.containerEl;
      return shown(view?.querySelector<HTMLElement>(".view-header")) ?? shown(view);
    },
    lastNote: () => workspace.getLastOpenFiles().find(path => path.endsWith(".md") && vault.getFileByPath(path))
      ?? vault.getRoot().children.find(one => one instanceof TFile && one.extension === "md")?.path ?? null,
  };
}
