import assert from "node:assert/strict";
import { test } from "node:test";
import { limits, openPlace, openSearch, replaceMagnifier, searchModule, searchView } from "../../../src/contracts/search.ts";
import type { Line, Stay } from "../../../src/kernel/index.ts";
import { indexState, showSearch } from "../../../src/modules/search/door.ts";
import { conditions } from "../../../src/shared/search/conditions.ts";
import { nameOf } from "../../../src/shared/markdown/place.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { hash, unitsOf } from "../../../src/shared/markdown/units.ts";

test("the magnifier is a reversible left view; both commands, a folder and the selected words open the same search", { tags: ["search.magnifier", "search.obsidian"] }, () => {
  assert.equal(searchView.place, "left");
  assert.equal(searchView.instead.type, "search");
  assert.equal(searchView.instead.when.id, replaceMagnifier.id);
  assert.ok(Object.values(searchModule.operations).some(one => one.id === openPlace.id));
  assert.ok(searchModule.settings.some(one => one.id === replaceMagnifier.id));
  const ways = searchModule.gives.flatMap(give => give.kind !== "settings" && give.kind !== "view" && give.data.invokes === openSearch ? [give.id] : []);
  assert.deepEqual(ways.sort(), ["search.folder", "search.link", "search.obsidian", "search.open", "search.selection"]);
});

test("searching a selection treats note syntax as text without rewriting an explicit query", { tags: ["search.magnifier"] }, async () => {
  const selected = async (text: string, words?: string) => {
    let shown = "";
    const ui = {
      notes: { picked: () => ({ path: "Trips/Ferry.md", text, spans: [{ from: 0, to: text.length }] }) },
      open: async (_view: unknown, ask: { words: string }) => { shown = ask.words; },
    } as unknown as Parameters<typeof showSearch>[0];
    await showSearch(ui, words === undefined ? {} : { words });
    return shown;
  };
  for (const line of ['只售船票。[[Ferry]]', 'A "ticket" (north)', 'heading:Fare', 'north OR south', '- [ ] call the harbour office']) {
    const { expression } = conditions(await selected(line));
    assert.ok(expression?.kind === "term");
    assert.equal(expression.value, line);
  }
  const long = await selected('[[船票]]' + '"'.repeat(limits.words));
  assert.ok(long.length <= limits.words);
  assert.equal(conditions(long).expression?.kind, "term");
  assert.equal(await selected("morning tide"), "morning tide");
  assert.equal(await selected("[[Ferry]]", "heading:Fare"), "heading:Fare");
});

test("a repeated paragraph opens in its own block, but a changed version never marks the wrong occurrence", { tags: ["search.open-place"] }, async () => {
  const { location } = await import("../../../src/modules/search/place.ts");
  const text = "# Tide\n\nOld **harbour**\n\nOld **harbour**";
  const tree = parse(text), version = hash(text, 10);
  const at = nameOf(tree, unitsOf(tree).all.at(-1)!.block);
  const query = { file: "Notes/Tide.md", version, at, mark: "harbour" };
  const from = text.lastIndexOf("harbour");
  assert.deepEqual(location(text, query), { from, to: from + 7 });
  assert.deepEqual(location("\uFEFF" + text.replaceAll("\n", "\r\n"), query), { from, to: from + 7 });
  assert.equal(location(text + "!", query), null);
  assert.equal(location(text, { ...query, mark: "Tide" }), null);
  assert.equal(location(text, { ...query, at: "/gone" }), null);
});
test("the settings row says how far the index and the meaning index have come", { tags: ["search.status"] }, async () => {
  const shown: (readonly Line[])[] = [];
  const beside = async (meaning: unknown) => {
    let pending: Promise<unknown> | undefined;
    const stay = {
      signal: { aborted: false }, on: () => {},
      call: () => (pending = Promise.resolve({ out: { state: "ready", notes: { read: 38, all: 200 }, meaning, characters: 0, room: 1, left: [] } })),
    } as unknown as Stay;
    indexState(stay, lines => { shown.push(lines); });
    await pending;
    const line = shown.at(-1)![0]!;
    return line.kind === "state" ? line.says : undefined;
  };
  assert.deepEqual(await beside({ model: "EmbeddingGemma 2", here: true, ready: 120, all: 200, waits: null }), { zh: "已读入 38/200 篇 · 语义 120/200", en: "Indexed 38/200 · Meaning 120/200" });
  assert.deepEqual(await beside(null), { zh: "已读入 38/200 篇笔记", en: "38 of 200 notes read" });
});
