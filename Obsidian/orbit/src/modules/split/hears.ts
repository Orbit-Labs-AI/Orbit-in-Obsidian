import { setSort, type ListHears } from "../../contracts/split.ts";
import type { Stay } from "../../kernel/index.ts";
import type { SplitEngine } from "./engine.ts";

export const hearsOf = (engine: SplitEngine, person: () => Stay): ListHears => ({
  sorted() {
    if (Object.keys(engine.readDeviceState(engine.context).sortOrder).length) void person().call(setSort, {});
  },
});
