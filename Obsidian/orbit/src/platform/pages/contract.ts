import { pages, type Origin, type PageNow, type Pages, type Pane } from "../../kernel/index.ts";
import { pageChanged, type PageChange } from "../../contracts/services.ts";

export { pageChanged, pages };
export type { Origin, PageChange, PageNow, Pages, Pane };

const renaming = new WeakMap<Origin, string>();

export function isRenameTurn(path: string, origin: Origin): boolean {
  return renaming.get(origin) === path;
}

export async function turnForRename<T>(
  pages: Pages, rename: boolean, path: string, origin: Origin, work: (now: PageNow) => PageWork<T>, signal: AbortSignal,
): Promise<T | null> {
  if (!rename) return await pages.turn(path, origin, work, signal);
  const turn = { ...origin };
  renaming.set(turn, path);
  try {
    return await pages.turn(path, turn, work, signal);
  } finally {
    renaming.delete(turn);
  }
}

export interface PageWork<T> {
  readonly write: string | null;
  then(saved: boolean): T;
}
