import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { Seen, Step } from "../../src/contracts/detail.ts";
import type { Key, Revision } from "../../src/kernel/index.ts";
import { asking, compared, looked, newsOf, unsure } from "../../src/shared/question.ts";

const seen = (title: string, revision = "1"): Seen => ({ key: `task:${title}` as Key, title, revision: revision as Revision });
const step = (item: Seen, along: readonly Seen[] = [], stays = ""): Step => ({
  id: "delete", name: { zh: "删除", en: "Delete" }, after: { zh: "已删除", en: "Deleted" }, icon: "trash-2", item, along: { name: { zh: "一起", en: "Along" }, items: along, whole: true },
  says: [{ words: { zh: "{name}留下", en: "{name} stays" }, with: { name: stays } }], act: () => undefined!,
});

test("a question names what was added, changed or went since it was asked, takes no yes before one has looked, and then asks for what stands there now", () => {
  const before = asking(step(seen("Book"), [seen("Cover"), seen("Index")])), now = step(seen("Book", "2"), [seen("Cover"), seen("Map")]), asked = compared(before, now);
  deepStrictEqual([asked.again, asked.step === now, newsOf(asked).en], [true, true, "Something changed after the question was asked: Book changed, Map was added, Index is gone. Look at it before you decide."]);
  strictEqual(newsOf(asked).zh, "提问之后又有变化：“Book”改了、“Map”是新加的、“Index”不在了。看过再决定。");
  const later = compared(asked, step(seen("Book", "3"), [seen("Cover"), seen("Map")]));
  deepStrictEqual(later.differs.map(one => [one.title, one.is]), [["Map", "came"], ["Index", "went"], ["Book", "changed"]]);
  deepStrictEqual([looked(later).again, compared(looked(later), later.step).again], [false, false]);
});

test("what only follows from it counts too: another subtask that stays, or another task that waits, is a new question", () => {
  const asked = compared(asking(step(seen("Book"), [], "Index")), step(seen("Book"), [], "Map"));
  deepStrictEqual([asked.again, asked.differs.map(one => one.is)], [true, ["follows"]]);
});

test("one's own saves are no news, a step that is no longer there ends the question, and a refusal for a change that isn't here yet asks anew all the same", () => {
  const asked = asking(step(seen("Book")));
  strictEqual(compared(asked, step(seen("Book", "2")), revision => revision === "1" ? "2" as Revision : revision).again, false);
  const gone = compared(asked, undefined);
  deepStrictEqual([gone.gone, looked(gone), unsure(gone)], [true, gone, gone]);
  deepStrictEqual([unsure(asked).again, newsOf(unsure(asked)).en], [true, "Something changed after the question was asked. Look at it before you decide."]);
  deepStrictEqual(compared(unsure(asked), step(seen("Book"), [seen("Map")])).differs, [{ title: "Map", is: "came" }]);
});
