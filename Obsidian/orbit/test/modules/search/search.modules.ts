import { deleteSearch, find, forgetSearches, itemSources, keepRecent, openPlace, openSearch, recentSearches, rememberSearch, replaceMagnifier, savedSearches, saveSearch, searchModule, searchMoved, searchView, type Answer, type FindInput, type Found } from "../../../src/contracts/search.ts";
import { contract, implement, type Module, type Of } from "../../../src/kernel/index.ts";
import { kept } from "../../../src/modules/search/kept.ts";
import { page } from "../../../src/modules/search/page/index.ts";
import { screens } from "../../../src/ui/index.ts";

export type Walk = {
  asks: FindInput[];
  opened: Of<typeof openPlace.input>[];
  finish(): void;
};

const search = contract({
  id: "search", collections: [recentSearches, savedSearches], settings: [keepRecent, replaceMagnifier],
  operations: { deleteSearch, find, forgetSearches, openPlace, openSearch, rememberSearch, saveSearch }, signals: [searchMoved], points: [itemSources], gives: [searchView],
});
const note = (n: number): Found => ({
  kind: "note", file: `Harbour/${n}.md`, item: null, title: n === 199 ? "岛".repeat(300) : ["灯塔值班表", "码头维修记录", "北岸航线"][n] ?? `航海日志 · ${n}`,
  where: "Harbour", state: null, version: "v1", changed: null, matches: n === 1 ? 2 : 1,
  places: [
    { at: "/key", in: "text", excerpt: "旧港口的船只在清晨出发。", marks: [{ from: 1, to: 3 }], under: ["航行记录"] },
    ...n === 1 ? [{ at: "/other", in: "text" as const, excerpt: "港口入口处需要增设照明。", marks: [{ from: 0, to: 2 }], under: ["待办"] }] : [],
  ],
});
const answer = (found: Found[], complete: boolean): Answer => ({
  found, complete, all: { found: found.length, matches: found.reduce((total, row) => total + row.matches, 0) },
  looked: { notes: complete ? 200 : 1, of: 200 }, next: null, left: [{ why: "names-only", what: "PDF", count: 2 }],
});

const play = implement(search, context => {
  const end = Promise.withResolvers<void>();
  const walk: Walk = { asks: [], opened: [], finish: end.resolve };
  Object.assign(globalThis, { searchWalk: walk });
  return {
    operations: {
      ...kept(context),
      async *find(input) {
        walk.asks.push(input);
        yield answer([note(1)], false);
        await end.promise;
        return answer(Array.from({ length: 200 }, (_, n) => note(n)), true);
      },
      async openSearch(input) {
        await context.use(screens).open(searchView, input);
        return { shown: "here" };
      },
      openPlace(input) {
        walk.opened.push(input);
        return { shown: "here", exact: true };
      },
    },
    gives: { "search.main": page },
  };
});

export const live: readonly Module[] = [{ of: searchModule, load: () => import("../../../src/modules/search/index.ts") }];
export const modules: readonly Module[] = [{ of: search, load: async () => ({ default: play }) }];
