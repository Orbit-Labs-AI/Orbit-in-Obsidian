import type { TAbstractFile } from "obsidian";
import type { ListHears, ListHost, PaneId } from "../../contracts/split.ts";
import { parentOf } from "../../shared/paths.ts";
import type { Explorer } from "./obsidian-explorer.ts";

export interface OpenPane {
  readonly id: PaneId;
  readonly view: Explorer;
  readonly body: HTMLElement;
  readonly hears: ListHears;
  lists(file: TAbstractFile): boolean;
  reveal(file: TAbstractFile): void;
}
export type ListPart = (pane: OpenPane) => () => void;

export const listParts: readonly ListPart[] = [];

export function openPanes() {
  const open = new Map<PaneId, OpenPane>(), routes = new Set<(path: string) => Promise<boolean>>();
  const host: ListHost = {
    watchReveal(route) {
      routes.add(route);
      return () => { routes.delete(route); };
    },
    select(id, paths) {
      const pane = open.get(id), rows = paths.flatMap(path => pane?.view.fileItems[path] ?? []);
      if (!pane || !rows[0]) return;
      const { tree } = pane.view;
      tree.clearSelectedDoms?.();
      if (rows.length > 1) for (const row of rows) tree.selectItem?.(row);
      pane.reveal(rows[0].file);
    },
    unfold(id, folder, shown) {
      const rows = open.get(id)?.view.fileItems;
      for (let path = folder; rows && path; path = shown ? parentOf(path) : "") void rows[path]?.setCollapsed?.(!shown, false);
    },
  };
  return {
    host,
    join(pane: OpenPane) {
      open.set(pane.id, pane);
      const ends = listParts.map(part => part(pane));
      return () => {
        open.delete(pane.id);
        for (const end of ends.reverse()) end();
      };
    },
    async reveal(file: TAbstractFile, otherwise: () => void) {
      let taken = false;
      try { for (const route of routes) if (taken = await route(file.path)) break; }
      finally { if (!taken) otherwise(); }
    },
    get routed() { return routes.size > 0; },
  };
}
export type OpenPanes = ReturnType<typeof openPanes>;
