import assert from "node:assert/strict";
import { test } from "node:test";
import { openPlace, openSearch, replaceMagnifier, searchModule, searchView } from "../../../src/contracts/search.ts";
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
