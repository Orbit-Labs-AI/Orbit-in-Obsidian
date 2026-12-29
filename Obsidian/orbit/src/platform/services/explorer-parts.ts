import type { App, TAbstractFile } from "obsidian";
import type { ListHears, ListHost, PaneId } from "../../contracts/split.ts";
import { parentOf } from "../../shared/paths.ts";
import { dragPart } from "./explorer-drag.ts";
import { iconicPart } from "./explorer-icons.ts";
import { oneActiveMark, revealOnlyListed } from "./explorer-reveal.ts";
import type { Explorer } from "./obsidian-explorer.ts";

export function replace<T extends object, K extends keyof T>(object: T, key: K, method: T[K]) {
  const before = Object.getOwnPropertyDescriptor(object, key);
  object[key] = method;
  return () => {
    if (object[key] !== method) return;
    if (before) Object.defineProperty(object, key, before);
    else Reflect.deleteProperty(object, key);
  };
}

export interface OpenPane {
  readonly id: PaneId;
  readonly view: Explorer;
  readonly head: HTMLElement;
  readonly body: HTMLElement;
  readonly hears: ListHears;
  scope(): string | null;
  lists(file: TAbstractFile): boolean;
  reveal(file: TAbstractFile): void;
}
export type ListPart = (pane: OpenPane) => () => void;

export const listParts: readonly ListPart[] = [
  revealOnlyListed,
];

export function shareBar(main: Explorer, others: readonly Explorer[], sorted: { before(): void; after(): void }): readonly (() => void)[] {
  const { tree } = main, trees = [tree, ...others.map(view => view.tree)], ends: (() => void)[] = [];
  const { setSortOrder, setAutoReveal } = main, { setCollapseAll, setSearchFilter } = tree;
  if (typeof setSortOrder === "function") ends.push(replace(main, "setSortOrder", order => {
    sorted.before();
    setSortOrder.call(main, order);
    for (const view of others) view.sort();
    sorted.after();
  }));
  if (typeof setAutoReveal === "function") ends.push(replace(main, "setAutoReveal", on => {
    setAutoReveal.call(main, on);
    if (main.autoRevealFile) for (const view of others) view.revealActiveFile?.();
  }));
  ends.push(replace(tree, "setCollapseAll", value => { for (const one of trees) setCollapseAll.call(one, value); }));
  if (typeof setSearchFilter === "function") {
    if (tree.filter) for (const one of trees.slice(1)) setSearchFilter.call(one, tree.filter);
    ends.push(replace(tree, "setSearchFilter", filter => { for (const one of trees) setSearchFilter.call(one, filter); }));
  }
  return ends;
}

export function openPanes(app?: App, extraParts: readonly ListPart[] = []) {
  const open = new Map<PaneId, OpenPane>(), routes = new Set<(path: string) => Promise<boolean>>();
  const parts: readonly ListPart[] = [
    ...listParts,
    ...(app ? [oneActiveMark(app), iconicPart(app), dragPart(app, open)] : []),
    ...extraParts,
  ];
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
      const ends = parts.map(part => part(pane));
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
