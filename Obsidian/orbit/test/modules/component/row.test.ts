import assert from "node:assert/strict";
import { test } from "node:test";
import { addRow } from "../../../src/contracts/component.ts";
import type { Refusal } from "../../../src/kernel/index.ts";
import { bench, count, PAGE, TEXT, type Bench } from "./press-desk.ts";

const rows = { tags: ["component.add-row"] };
const add = (one: Bench, table: object, cells: Record<string, string>) => one.finish(one.agent.call(addRow, { table, row: cells } as never)).then(() => null, (error: Refusal) => error);
const seen = async (one: Bench) => { const { version, blocks } = await one.read({ file: PAGE }); return { file: PAGE, since: version, at: blocks.find(({ kind }) => kind === "table")!.at }; };

test("a cell holds what was typed: a bar, two lines, code and spaces don't break the table, and the row is known again as its own", rows, async () => {
  const one = await bench(), typed = { Species: " Red | black \\| knot\nsecond line ", Count: "`a|b` 2" };
  const form = await one.form(), outcome = await one.submit(form, await one.table(), typed);
  assert.equal(outcome.done, true, JSON.stringify(outcome));
  assert.match(one.file, /\| Godwit \| 1 \|\n\| Red \\\| black \\\| knot<br>second line \| `a\\\|b` 2 \|\n\n/);
  assert.deepEqual((await one.table()).columns, ["Species", "Count"]);
  await one.close();
});

test("empty cells stay empty, and a row without any word, with an unknown or a doubled column is refused in words", rows, async () => {
  const one = await bench();
  assert.equal(await add(one, await seen(one), { Count: "2", Species: "  " }), null);
  assert.equal(count(one.file, "|  | 2 |"), 1);
  const before = one.file, table = await seen(one);
  assert.deepEqual([(await add(one, table, { Species: " ", Count: "" }))?.code, (await add(one, table, { Bird: "Knot" }))?.says.en], ["empty", "The table has no column “Bird”."]);
  one.pages.outside(PAGE, before.replace("| Species | Count |", "| Count | Count |"));
  assert.equal((await add(one, await seen(one), { Count: "2" }))?.says.zh, "表格里不止一列名为“Count”，无法确定应写入哪一列。");
  assert.equal(one.file, before.replace("| Species | Count |", "| Count | Count |"));
  await one.close();
});

test("the columns change between an agent's reading and the write: nothing is written into the wrong one", rows, async () => {
  const one = await bench(), table = await seen(one), swapped = TEXT.replace("| Species | Count |\n| --- | --- |\n| Godwit | 1 |", "| Count | Species |\n| --- | --- |\n| 1 | Godwit |");
  let once = true;
  one.pages.meanwhile = moment => { if (moment === "decided" && once) { once = false; one.pages.files.set(PAGE, swapped); } };
  const refused = await add(one, table, { Species: "Dunlin", Count: "2" });
  assert.ok(refused && ["changed", "unsure", "gone"].includes(refused.code), refused?.code);
  assert.equal(one.file, swapped);
  await one.close();
});

test("a person reads why a row wasn't written in the words of the table, without places or versions", rows, async () => {
  const one = await bench(), table = await seen(one);
  one.pages.outside(PAGE, TEXT.replace("| Species | Count |\n| --- | --- |\n| Godwit | 1 |", "| Species | Number |\n| --- | --- |\n| Godwit | 1 |"));
  const refused = await add(one, table, { Species: "Dunlin" });
  assert.ok(refused && Object.values(addRow.refuses!).some(({ zh }) => zh === refused.says.zh), refused?.says.zh);
  await one.close();
});

test("a table that is gone, or a place that is no table, gets no row", rows, async () => {
  const one = await bench(), { version, blocks } = await one.read({ file: PAGE }), table = await seen(one);
  assert.equal((await add(one, { file: PAGE, since: version, at: blocks.find(({ kind }) => kind === "heading")!.at }, { Species: "Dunlin" }))?.code, "gone");
  one.pages.outside(PAGE, "# Birds\n\nNothing here.\n");
  assert.ok(["gone", "unsure"].includes((await add(one, table, { Species: "Dunlin" }))!.code));
  assert.equal((await add(one, { ...table, file: "Nowhere.md" }, { Species: "Dunlin" }))?.code, "no-note");
  assert.equal(one.file, "# Birds\n\nNothing here.\n");
  await one.close();
});

const LONG = "# Birds\n\nCounted from the dyke at high tide, east of the river.\n\n| Species | Count | Seen by |\n| --- | --- | --- |\n| Godwit | 1 | Ada |\n| Curlew | 5 | Shen |\n| Knot | 9 | Lin |\n\nThe reserve publishes these numbers in spring.\n";
for (const [what, heads] of [["are swapped", "| Count | Species | Seen by |"], ["have other names", "| Kind | Number | Seen by |"], ["became one more", "| Species | Count | Seen by | Where |"]] as const) for (const isOpen of [false, true]) {
  test(`the heads of a table ${what} meanwhile, ${isOpen ? "typed in the open note" : "in the file"}, and everything else stays: nothing is written under a wrong head`, rows, async () => {
    const one = await bench(LONG), pane = isOpen ? one.pages.open(PAGE) : null, table = await one.table(), was = "| Species | Count | Seen by |", from = LONG.indexOf(was);
    if (pane) pane.type({ from, to: from + was.length, insert: heads }); else one.pages.outside(PAGE, LONG.replace(was, heads));
    const refused = await one.finish(one.orbit.me.call(addRow, { table: { file: table.file, since: table.since, at: table.at, head: table.head }, row: { Species: "Dunlin", Count: "2" } })).then(() => null, (error: Refusal) => error);
    assert.ok(refused && ["changed", "unsure", "gone"].includes(refused.code), refused?.code ?? one.now());
    assert.equal(one.now(), LONG.replace(was, heads));
    await one.close();
  });
}
