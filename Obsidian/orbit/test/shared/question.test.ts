import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { Seen, Step } from "../../src/contracts/detail.ts";
import type { Key, Revision } from "../../src/kernel/index.ts";
import { asking, compared, deletionOf, looked, newsOf, questionWords, readable, unsure, type Question } from "../../src/shared/question.ts";

const seen = (title: string, revision = "1"): Seen => ({ key: `task:${title}` as Key, title, revision: revision as Revision });
const step = (item: Seen, along: readonly Seen[] = [], stays = ""): Step => ({
  id: "delete", name: { zh: "删除", en: "Delete" }, after: { zh: "已删除", en: "Deleted" }, icon: "trash-2", item, along: { name: { zh: "一起", en: "Along" }, items: along, whole: true },
  says: [{ words: { zh: "{name}留下", en: "{name} stays" }, with: { name: stays } }], act: () => undefined!,
}), every = () => true;

test("a question names what was added, changed or went since it was asked, takes no yes before one has looked, and then asks for what stands there now", () => {
  const before = asking(step(seen("Book"), [seen("Cover"), seen("Index")])), now = step(seen("Book", "2"), [seen("Cover"), seen("Map")]), asked = compared(before, now, every);
  deepStrictEqual([asked.again, asked.step === now, newsOf(asked).en], [true, true, "Something changed after the question was asked: Book changed, Map was added, Index is gone. Look at it before you decide."]);
  strictEqual(newsOf(asked).zh, "提问之后又有变化：“Book”改了、“Map”是新加的、“Index”不在了。看过再决定。");
  const later = compared(asked, step(seen("Book", "3"), [seen("Cover"), seen("Map")]), every);
  deepStrictEqual(later.differs.map(one => [one.title, one.is]), [["Map", "came"], ["Index", "went"], ["Book", "changed"]]);
  deepStrictEqual([looked(later).again, compared(looked(later), later.step, every).again], [false, false]);
});

test("what only follows from it counts too: another subtask that stays, or another task that waits, is a new question", () => {
  const asked = compared(asking(step(seen("Book"), [], "Index")), step(seen("Book"), [], "Map"), every);
  deepStrictEqual([asked.again, asked.differs.map(one => one.is)], [true, ["follows"]]);
});

test("one's own saves are no news, a step that is no longer there ends the question, and a refusal for a change that isn't here yet asks anew all the same", () => {
  const asked = asking(step(seen("Book")));
  strictEqual(compared(asked, step(seen("Book", "2")), every, revision => revision === "1" ? "2" as Revision : revision).again, false);
  const gone = compared(asked, undefined, every);
  deepStrictEqual([gone.gone, looked(gone), unsure(gone)], [true, gone, gone]);
  deepStrictEqual([unsure(asked).again, newsOf(unsure(asked)).en], [true, "Something changed after the question was asked. Look at it before you decide."]);
  deepStrictEqual(compared(unsure(asked), step(seen("Book"), [seen("Map")]), every).differs, [{ key: "task:Map", title: "Map", is: "came" }]);
});

const kept = { zh: "可以恢复。", en: "It can be restored." }, deleting = (along: readonly string[]): Step => ({
  ...step(seen("Book")), says: [{ words: { zh: "“{name}”会留下。", en: "“{name}” stays." }, with: { name: "Index" } }, { words: kept }], along: { name: { zh: "一起删除：", en: "Deleted with it:" }, items: along.map(one => seen(one)), whole: true },
});

test("the question before Delete is one for every surface: what goes along is named and counted, and a change is looked at before anybody can say yes", () => {
  const asked = asking(deleting(["Cover"])), again = deletionOf(compared(asked, deleting(["Cover", "Map"]), every));
  deepStrictEqual(deletionOf(asked), {
    title: { zh: "删除“Book”？", en: "Delete Book?" }, says: { zh: "“Index”会留下。可以恢复。一起删除：", en: "“Index” stays. It can be restored. Deleted with it:" }, items: ["Cover"],
    act: { zh: "全部删除（2 项）", en: "Delete all 2" }, news: undefined, blocked: undefined,
  });
  deepStrictEqual([again.act.en, again.items, again.news?.en, again.blocked], ["Delete all 3", ["Cover", "Map"], "Something changed after the question was asked: Map was added. Look at it before you decide.", questionWords.unsure]);
  deepStrictEqual(deletionOf(asking(step(seen("Book")))).act, { zh: "删除", en: "Delete" });
});

test("what may no longer be read is never named: no subtask that went, none that was named before, and of the task itself neither title nor number", () => {
  const hidden = new Set<string>(), reads = (key: Key) => !hidden.has(key), told = (question: Question) => JSON.stringify([deletionOf(question), newsOf(question)]);
  const came = compared(asking(deleting(["Cover", "Page"])), deleting(["Cover", "Page", "Secret"]), reads);
  ok(told(came).includes("Secret was added"));
  hidden.add("task:Secret");
  const went = compared(came, deleting(["Cover"]), reads);
  deepStrictEqual([went.again, newsOf(went).en], [true, "Something changed after the question was asked: Page is gone. Look at it before you decide."]);
  hidden.add("task:Page");
  const still = compared(went, deleting(["Cover"]), reads);
  deepStrictEqual([still.again, newsOf(still)], [true, questionWords.unsure]);
  const end = (words: object) => ({ says: kept, items: [], act: { zh: "删除", en: "Delete" }, news: words, blocked: words }), denied = compared(still, undefined, reads);
  deepStrictEqual(deletionOf(denied), { title: { zh: "删除“Book”？", en: "Delete Book?" }, ...end(questionWords.gone) });
  hidden.add("task:Book");
  const lost = compared(still, undefined, reads);
  deepStrictEqual(deletionOf(lost), { title: { zh: "删除？", en: "Delete?" }, ...end(questionWords.hidden) });
  deepStrictEqual([looked(lost), unsure(lost)], [lost, lost]);
  hidden.delete("task:Book");
  strictEqual(deletionOf(compared(lost, deleting(["Cover"]), reads)).title.en, "Delete Book?");
});

test("a record may be named while it is here or deleted, and not while it is hidden, on its way or of an unknown kind", () => {
  const collection = {} as never, look = { fate: (_of: unknown, key: string) => key.slice(5) } as never;
  deepStrictEqual(["here", "deleted", "unknown", "on-its-way"].map(fate => readable(look, collection)(`task:${fate}`)), [true, true, false, false]);
  strictEqual(readable(look, undefined)("task:here"), false);
});
