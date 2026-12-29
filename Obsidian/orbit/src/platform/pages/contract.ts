import { pages, type Origin, type PageNow, type Pages, type PageWork, type Pane } from "../../kernel/index.ts";
import { pageChanged, type PageChange } from "../../contracts/services.ts";

export { pageChanged, pages };
export type { Origin, PageChange, PageNow, Pages, PageWork, Pane };

class RenameTurns {
  readonly #renaming = new WeakMap<Origin, string>();

  readonly isRenameTurn = (path: string, origin: Origin): boolean => {
    return this.#renaming.get(origin) === path;
  };

  readonly turnForRename = async <T>(
    pages: Pages, rename: boolean, path: string, origin: Origin, work: (now: PageNow) => PageWork<T>, signal: AbortSignal,
  ): Promise<T | null> => {
    if (!rename) return await pages.turn(path, origin, work, signal);
    const turn = { ...origin };
    this.#renaming.set(turn, path);
    try {
      return await pages.turn(path, turn, work, signal);
    } finally {
      this.#renaming.delete(turn);
    }
  };
}

export const { isRenameTurn, turnForRename } = new RenameTurns();
