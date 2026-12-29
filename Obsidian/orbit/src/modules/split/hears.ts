import { setSort, settingNewestFirst, type ListHears } from "../../contracts/split.ts";
import type { Stay } from "../../kernel/index.ts";
import type { SplitEngine } from "./engine.ts";
import { newestFirst } from "./newest.ts";

export const hearsOf = (engine: SplitEngine, person: () => Stay, extra?: Partial<ListHears>): ListHears => ({
  order(rows) {
    return engine.context.setting(settingNewestFirst) ? newestFirst(rows) : rows;
  },
  sorted() {
    if (Object.keys(engine.readDeviceState(engine.context).sortOrder).length) void person().call(setSort, {});
  },
  ...extra,
});
