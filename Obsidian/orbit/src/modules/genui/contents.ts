import type { KindCode } from "../../contracts/component.ts";
import { say } from "../../shared/block/say.ts";
import { whole } from "../../shared/block/values.ts";
import { words } from "../../shared/block/words.ts";

export const contentsCode: KindCode = {
  lines: {
    depth: { words: words("Depth", "层数"), also: ["levels", "maxLevel", "几层"], takes: whole(1, 6), without: words("two levels", "两层") },
  },
  wants: () => ({ headings: true }),
  shows(values, { headings = [] }, here, title) {
    const top = headings.reduce((level, heading) => Math.min(level, heading.level), 6);
    const depth = (values["depth"] as number | undefined) ?? 2;
    const items = headings.filter(one => one.level < top + depth)
      .map(one => ({ ...one, id: String(one.line), level: one.level - top }));
    const says = say(here, `Contents, ${items.length} headings`, `目录，${items.length} 个标题`);
    return items.length ? { title, says, parts: [{ part: "outline", items }] }
      : { title, says, parts: [], empty: say(here, "This note has no headings yet.", "这篇笔记还没有标题。") };
  },
};
