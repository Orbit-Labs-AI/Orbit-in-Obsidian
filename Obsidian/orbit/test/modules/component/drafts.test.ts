import assert from "node:assert/strict";
import { test } from "node:test";
import { blockDrafts } from "../../../src/contracts/component.ts";
import { bench, click, FORM, PAGE, row, TEXT } from "./press-desk.ts";

const drafts = { tags: ["component.drafts"] }, DAY = 86_400_000;
const red = (text: string, change: (part: string) => string) => { const cut = text.indexOf("## Blue"); return change(text.slice(0, cut)) + text.slice(cut); };

test("every letter is on its way to the device at once, one write after the other, and the last words stand there", drafts, async () => {
  const one = await bench(), form = await one.form();
  let writes = 0;
  one.orbit.me.live(blockDrafts, {}, () => { writes++; });
  await one.world.run();
  const before = writes, word = "Limosa limosa islandica";
  for (let at = 1; at <= word.length; at++) form.keep({ Species: word.slice(0, at), Count: "" });
  await one.world.run();
  assert.deepEqual([one.left, writes - before <= 3], [[[word, "typing"]], true], `${writes - before} writes`);
  form.keep({ Species: "", Count: "4" });
  await one.world.run();
  assert.deepEqual((await one.form()).draft.values, { Species: "", Count: "4" });
  await one.close();
});

test("after a restart the words stand in their own form and in no other, also where two forms say the same and the note was changed meanwhile", drafts, async () => {
  for (const change of [
    (text: string) => text, (text: string) => text.replace("# Birds", "# Birds seen\n\nNew."),
    (text: string) => red(text, part => part.replace("| Godwit | 1 |", "| Godwit | 1 |\n| Curlew | 5 |")), (text: string) => text.replace("> | Knot | 7 |", "> | Knot | 70 |\n> | Curlew | 5 |"),
  ]) for (const nth of [0, 1]) {
    const one = await bench();
    await one.type(await one.form(nth));
    one.pages.files.set(PAGE, change(one.file));
    await one.reopen();
    const own = (await one.form(nth)).draft, other = (await one.form(1 - nth)).draft;
    assert.deepEqual([own.values, own.lost, other.values, other.lost], [row, undefined, {}, undefined], `${change} ${nth}`);
    await one.close();
  }
});

test("two forms below two empty tables that are alike to the letter: each keeps its own words, now and after a restart", drafts, async () => {
  const day = (name: string) => `## ${name}\n\n| Species | Count |\n| --- | --- |\n\n${FORM}`, one = await bench(`# Week\n\n${day("Monday")}\n${day("Tuesday")}\n${day("Wednesday")}`);
  await one.type(await one.form(1));
  const all = async () => [(await one.form(0)).draft.values, (await one.form(1)).draft.values, (await one.form(2)).draft.values];
  assert.deepEqual(await all(), [{}, row, {}]);
  await one.submit(await one.form(0), await one.table(0), { Species: "Knot", Count: "7" });
  assert.deepEqual([await all(), one.file.split("## Tuesday")[0]!.includes("| Knot | 7 |")], [[{}, row, {}], true]);
  await one.world.run();
  await one.reopen();
  assert.deepEqual(await all(), [{}, row, {}]);
  await one.close();
});

test("two different forms that ask the same for one table don't share their words", drafts, async () => {
  const one = await bench(`# Birds\n\n| Species | Count |\n| --- | --- |\n| Godwit | 1 |\n\n${FORM}\n${FORM.replace("Seen", "Heard")}`), both = async () => [(await one.form(0, {}, PAGE, 0)).draft, (await one.form(1, {}, PAGE, 0)).draft].map(({ values, lost }) => [values, lost]);
  await one.type(await one.form(0, {}, PAGE, 0));
  assert.deepEqual(await both(), [[row, undefined], [{}, undefined]]);
  await one.reopen();
  assert.deepEqual(await both(), [[row, undefined], [{}, undefined]]);
  await one.close();
});

test("while the note is open, the words stay in their form whatever is changed around it", drafts, async () => {
  const one = await bench(), owner = {};
  await one.type(await one.form(0, owner));
  for (const change of [
    (text: string) => red(text, part => part.replace("| Godwit | 1 |", "| Godwit | 1 |\n| Curlew | 5 |")), (text: string) => red(text, part => part.replace("| Curlew | 5 |", "| Curlew | 50 |")),
    (text: string) => "Before.\n\n" + text,
  ]) {
    one.pages.outside(PAGE, change(one.file));
    assert.deepEqual([(await one.form(0, owner)).draft.values, (await one.form(1)).draft.values], [row, {}], String(change));
    await one.world.run();
  }
  await one.reopen();
  assert.deepEqual((await one.form()).draft.values, row, "and its place was kept along the way");
  await one.close();
});

test("he changes the title of a form in which he has begun to type: his words stay in it", drafts, async () => {
  const one = await bench(TEXT.slice(0, TEXT.indexOf("## Blue"))), owner = {};
  await one.type(await one.form(0, owner));
  one.pages.outside(PAGE, one.file.replace("form: Seen", "form: Seen today"));
  assert.deepEqual((await one.form(0, owner)).draft.values, row, "while it is open");
  await one.world.run();
  await one.reopen();
  assert.deepEqual((await one.form()).draft.values, row);
  await one.close();
});

test("a form that asks something else by now, or that is gone, leaves its words: they are offered, never put in, until he takes them or doesn't want them", drafts, async () => {
  for (const [change, table] of [
    [(text: string) => red(text, part => part.replace("| Species | Count |", "| Species | Number |")), 0],
    [(text: string) => red(text, part => part.replace(FORM, "")), 1],
  ] as const) {
    const one = await bench();
    await one.type(await one.form());
    one.pages.outside(PAGE, change(one.file));
    const form = await one.form(0, {}, PAGE, table);
    assert.deepEqual([form.draft.values, form.draft.lost?.values, form.draft.state], [{}, row, "typing"], String(change));
    form.keep({ ...form.draft.lost!.values });
    form.drop(form.draft.lost!.id);
    await one.world.run();
    const after = await one.form(0, {}, PAGE, table);
    assert.deepEqual([after.draft.values, after.draft.lost, one.left], [row, undefined, [["Dunlin", "typing"]]]);
    await one.close();
  }
});

test("a drawing reused for different questions keeps the previous words separate", drafts, async () => {
  const one = await bench(), owner = {}, first = await one.form(0, owner);
  await one.type(first);
  one.pages.outside(PAGE, red(one.file, part => part.replace("| Species | Count |", "| Species | Number |")));
  const changed = await one.form(0, owner), current = { Species: "Ruff", Number: "4" };
  await one.type(changed, current);
  assert.deepEqual(one.orbit.me.get(blockDrafts, first.id)?.values, row);
  assert.deepEqual(one.orbit.me.get(blockDrafts, changed.id)?.values, current);
  await one.close();
});

test("the block is drawn anew in the very moment of a letter: the letter stands in the new drawing", drafts, async () => {
  const one = await bench(), all = await one.ready(), old = one.draw(all, 1), before = one.left;
  old.keep(row);
  assert.deepEqual([before, one.left, one.draw(all, 1).draft.values, one.draw(all, 0).draft.values], [[], [], row, {}]);
  one.draw(all, 1).keep({ ...row, Count: "20" });
  await one.world.run();
  assert.deepEqual([...one.orbit.me.all(blockDrafts)].map(({ values }) => values), [{ ...row, Count: "20" }]);
  await one.close();
});

test("words that he throws away can be had back; words that stand elsewhere in the note need no way back", drafts, async () => {
  const one = await bench();
  await one.type(await one.form());
  const form = await one.form(), back = await one.world.finish(form.drop(form.draft.id!));
  assert.deepEqual([one.left, (await one.form()).draft.values], [[], {}]);
  await one.world.finish(back!());
  assert.deepEqual((await one.form()).draft.values, row);
  const other = await one.form(1);
  await one.type(other);
  assert.equal(await one.world.finish(other.drop((await one.form()).draft.id!)), null);
  await one.close();
});

test("Undo doesn't cover what he has typed since, also where the note was changed around the form", drafts, async () => {
  const one = await bench(), outcome = await one.submit(await one.form(), await one.table()), newer = { Species: "Ruff", Count: "1" };
  await one.type(await one.form(), newer);
  one.pages.outside(PAGE, red(one.file, part => part.replace(FORM, "Just above it.\n\n" + FORM)));
  assert.ok(outcome.done && outcome.undo && (await one.world.finish(outcome.undo(click()))).done);
  assert.deepEqual([(await one.form()).draft.values, one.left], [newer, [["Ruff", "typing"]]]);
  await one.close();
});

test("a form in a card of a canvas keeps its words as long as the canvas is there", drafts, async () => {
  const one = await bench(), CARD = "Board.canvas", text = `${TEXT.slice(TEXT.indexOf("| Species"), TEXT.indexOf("## Blue"))}`;
  one.pages.files.set(CARD, text);
  await one.type(await one.form(0, {}, CARD));
  await one.world.run(one.world.now + 90 * DAY);
  await one.reopen();
  assert.deepEqual([one.left, (await one.form(0, {}, CARD)).draft.values], [[["Dunlin", "typing"]], row]);
  one.pages.files.delete(CARD);
  for (const days of [1, 31]) { await one.world.run(one.world.now + days * DAY); await one.reopen(); }
  assert.deepEqual(one.left, []);
  await one.close();
});

test("a draft goes along when its note is moved, and is offered again when that happened while Orbit was closed", drafts, async () => {
  const one = await bench();
  await one.type(await one.form());
  await one.move(PAGE, "Log/Birds.md");
  assert.deepEqual((await one.form(0, {}, "Log/Birds.md")).draft.values, row);
  one.pages.files.set("Log/Waders.md", one.pages.files.get("Log/Birds.md")!);
  one.pages.files.delete("Log/Birds.md");
  await one.reopen();
  const { draft } = await one.form(0, {}, "Log/Waders.md");
  assert.deepEqual([draft.values, draft.lost?.values], [{}, row]);
  await one.close();
});

test("words whose form is gone stay for 30 days after that was seen; a form that still stands keeps them for good", drafts, async () => {
  const one = await bench();
  await one.type(await one.form());
  const later = async (days: number) => { await one.world.run(one.world.now + days * DAY); await one.reopen(); };
  await later(40);
  assert.deepEqual(one.left, [["Dunlin", "typing"]]);
  one.pages.files.set(PAGE, "# Birds\n");
  await later(31);
  assert.deepEqual(one.left, [["Dunlin", "typing"]]);
  await later(29);
  assert.deepEqual(one.left, [["Dunlin", "typing"]]);
  await later(2);
  assert.deepEqual(one.left, []);
  await one.close();
});
