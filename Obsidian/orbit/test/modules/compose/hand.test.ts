import assert from "node:assert/strict";
import test from "node:test";
import { NoteList } from "../../../src/ui/parts/notes/notes.ts";
import { choice, reorder } from "../../../src/modules/compose/menu.ts";
import { drop } from "../../../src/modules/compose/drag.ts";

test("the last destination leads, headings use the same search and joining keeps the chosen order", { tags: ["compose.choose"] }, () => {
  const files = [{ path: "New.md", changed: 3 }, { path: "Bay.md", changed: 1, headings: [{ name: "Sand", from: 5 }] }];
  const list = new NoteList(files, { linked: () => [], label: { en: "Notes", zh: "笔记" }, onApply() {} }, { last: "Bay.md", headings: true });
  assert.equal([...list.find("")].at(-1)!.rows[0]!.id, "Bay.md");
  assert.deepEqual(list.place([...list.find("Sand")].at(-1)!.rows[0]!.id), { path: "Bay.md", from: 5, name: "Sand" });
  assert.deepEqual(reorder(["A", "B", "C"], 2, -1), ["A", "C", "B"]);
});

test("the handle moves whole blocks from the original selection and refuses stale text", { tags: ["compose.drag", "compose.choose"] }, () => {
  const text = "North.\n\nSouth.\n", source = { path: "A.md", text, version: "one", headings: [] };
  const picked = { path: source.path, text, spans: [{ from: 1, to: 11 }] };
  const target = { ...source, path: "B.md", text: "# Bay\n", version: "two" };
  const input = drop(source, picked, target, 2);
  assert.equal(input.blocks.length, 2);
  assert.equal(input.where, "after");
  assert.equal(input.toSince, "two");
  assert.throws(() => choice(source, { ...picked, text: "stale" }, null), { code: "changed" });
  assert.throws(() => drop(source, picked, source, 0), { code: "same" });
});
