import assert from "node:assert/strict";
import { test } from "node:test";
import { addRow, dropDraft, keepDraft } from "../../../src/contracts/component.ts";
import { getBlocks, patchNote } from "../../../src/contracts/docmodel.ts";
import { ballots, bench, click, count, hands, jot, LINE, PAGE, publish, published, row, TEXT, vote, type Bench } from "./press-desk.ts";

const presses = { tags: ["component.add-row"] }, drafts = { tags: ["component.drafts"] };
const plainly = ({ done, ...more }: { done: boolean; why?: string }) => done ? "done" : more.why;

test("a press writes one row into the table that was shown, also inside a quote, and the draft is gone", presses, async () => {
  const one = await bench(), form = await one.form(1);
  await one.type(form);
  assert.deepEqual(one.left, [["Dunlin", "typing"]]);
  assert.equal(plainly(await one.submit(form, await one.table(1))), "done");
  assert.equal(one.file, TEXT.replace("> | Knot | 7 |\n", "> | Knot | 7 |\n> | Dunlin | 2 |\n"));
  assert.deepEqual(one.left, []);
  await one.close();
});

test("Undo takes the row out again and puts the words back into the form, once, also when the block was drawn anew", presses, async () => {
  const one = await bench(), form = await one.form(), outcome = await one.submit(form, await one.table());
  assert.ok(outcome.done && outcome.undo);
  one.pages.outside(PAGE, one.file.replace("| Godwit | 1 |", "| Godwit | 100 |").replace(LINE, LINE + "\n| Curlew | 5 |"));
  const [first, second] = await one.world.finish(Promise.all([outcome.undo(click()), outcome.undo(click())]));
  assert.deepEqual([plainly(first!), plainly(second!), one.left], ["done", "done", [["Dunlin", "typing"]]]);
  assert.equal(one.file, TEXT.replace("| Godwit | 1 |", "| Godwit | 100 |\n| Curlew | 5 |"), "what others did to the table stays");
  assert.deepEqual((await one.form()).draft.values, row);
  await one.close();
});

test("a row that somebody has changed since is left alone by Undo", presses, async () => {
  const one = await bench(), outcome = await one.submit(await one.form(), await one.table());
  one.pages.outside(PAGE, one.file.replace("| Dunlin | 2 |", "| Dunlin | 200 |"));
  assert.ok(outcome.done && outcome.undo);
  assert.equal(plainly(await one.world.finish(outcome.undo(click()))), "stale");
  assert.equal(count(one.file, "| Dunlin | 200 |"), 1);
  await one.close();
});

test("two presses on one drawing are one row, at once or one after the other; the same words in the next drawing are another row", presses, async () => {
  const one = await bench(), owner = {}, form = await one.form(0, owner), table = await one.table(), all = await one.ready();
  const both = await one.world.finish(Promise.all([one.send(all, form, table), one.send(all, form, table)]));
  assert.deepEqual([both.map(plainly), count(one.file)], [["done", "done"], 1]);
  assert.deepEqual([plainly(await one.submit(form, table)), count(one.file), one.left], ["done", 1, []]);
  const next = await one.form(0, owner);
  assert.notEqual(next.id, form.id);
  assert.deepEqual([plainly(await one.submit(next, await one.table())), count(one.file)], ["done", 2]);
  await one.close();
});

test("while one attempt of a form is under way, other words are refused and nothing is lost of them", drafts, async () => {
  const one = await bench(), form = await one.form(), table = await one.table(), all = await one.ready(), other = { Species: "Dunlin", Count: "3" };
  await one.type(form);
  const first = one.send(all, form, table);
  form.keep(other);
  assert.deepEqual((await one.world.finish(Promise.all([first, one.send(all, form, table, other)]))).map(plainly), ["done", "pending"]);
  await one.world.run();
  assert.deepEqual([count(one.file), count(one.file, "| Dunlin | 3 |"), one.left], [1, 0, [["Dunlin", "typing"]]]);
  assert.deepEqual((await one.form()).draft.values, other);
  await one.close();
});

test("somebody changed the columns meanwhile: nothing is written, the words stay, and the corrected form goes through", presses, async () => {
  const one = await bench(), table = await one.table(), form = await one.form();
  one.pages.outside(PAGE, TEXT.replace("| Species | Count |\n| --- | --- |\n| Godwit | 1 |", "| Kind | Count |\n| --- | --- |\n| Godwit | 1 |"));
  assert.equal(plainly(await one.submit(form, table)), "stale");
  assert.deepEqual([count(one.file), one.left], [0, [["Dunlin", "typing"]]]);
  assert.equal(plainly(await one.submit(await one.form(), await one.table(), { Kind: "Dunlin", Count: "2" })), "done");
  assert.equal(count(one.file), 1);
  await one.close();
});

test("nothing happens without a person's press, on a blocked act, or once the block has changed", presses, async () => {
  const one = await bench(), form = await one.form(), { columns: _, ...table } = await one.table(), all = await one.ready(), act = one.act(addRow, { table, row });
  const to = (more: object, isHis = true, by = hands()) => one.world.finish(all.press({ ...act, ...more }, isHis ? one.press() : undefined, { at: form, typed: row }, by)).then(plainly);
  assert.deepEqual([await to({}, false), await to({ blocked: "read only" }), one.left], ["person-only", "not-allowed", []]);
  assert.deepEqual([await to({}, true, hands({ stands: async () => false })), one.left], ["stale", [["Dunlin", "typing"]]]);
  assert.equal(one.file, TEXT);
  await one.close();
});
void ({} as Bench);
void [ballots, jot, publish, published, vote, dropDraft, keepDraft, getBlocks, patchNote, LINE];
