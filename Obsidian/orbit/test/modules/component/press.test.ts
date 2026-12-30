import assert from "node:assert/strict";
import { test } from "node:test";
import { addRow, blockDrafts, dropDraft, keepDraft } from "../../../src/contracts/component.ts";
import { getBlocks, patchNote } from "../../../src/contracts/docmodel.ts";
import { contract, implement, Refusal, type Module } from "../../../src/kernel/index.ts";
import { ballots, bench, Bench, click, count, hands, jot, LINE, PAGE, publish, published, row, TEXT, vote } from "./press-desk.ts";

const presses = { tags: ["component.add-row"] }, drafts = { tags: ["component.drafts"] };
const plainly = ({ done, ...more }: { done: boolean; why?: string }) => done ? "done" : more.why;

test("a press writes one row into the table that was shown, also inside a quote, and the draft is gone", presses, async () => {
  const one = await bench(), form = await one.form(1);
  await one.type(form);
  assert.deepEqual(one.left, [["Dunlin", "typing"]]);
  const outcome = await one.submit(form, await one.table(1));
  assert.deepEqual([outcome.done, outcome.says], [true, `已完成：${addRow.id}`]);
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
  const again = await one.form();
  assert.deepEqual([again.draft.values, plainly(await one.submit(again, await one.table())), count(one.file), one.left], [row, "done", 1, []], "and he can send them once more");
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

test("after a refusal the form can be typed into again, and whoever draws it hears of it", drafts, async () => {
  const one = await bench(), owner = {}, form = await one.form(0, owner), table = await one.table(), all = await one.ready(), states: string[] = [];
  one.pages.outside(PAGE, one.file.replace("| Species | Count |", "| Species | Number |"));
  const stop = all.drafts.heard(() => { states.push(one.draw(all, 0, owner).draft.state); });
  assert.equal(plainly(await one.submit(form, table)), "stale");
  assert.deepEqual([states[0], states.at(-1)], ["sending", "typing"], states.join(", "));
  stop();
  await one.close();
});

test("a refused attempt leaves the words that he typed last, and only them", drafts, async () => {
  const one = await bench(), form = await one.form(), table = await one.table(), all = await one.ready(), other = { Species: "Dunlin", Count: "3" };
  one.pages.outside(PAGE, one.file.replace("| Species | Count |", "| Species | Number |"));
  const sent = one.send(all, form, table);
  form.keep(other);
  assert.equal(plainly(await one.world.finish(sent)), "stale");
  await one.world.run();
  assert.deepEqual([...one.orbit.me.all(blockDrafts)].map(({ values }) => values), [other]);
  await one.close();
});

test("the device can't note the attempt: nothing is sent, nobody says that it may have been done, and the words stay", drafts, async () => {
  const one = await bench(), form = await one.form(), all = await one.ready();
  all.drafts.send = async () => { throw new Refusal("failed", "the disk is full"); };
  assert.equal(plainly(await one.submit(form, await one.table())), "failed");
  assert.deepEqual([one.file, one.left], [TEXT, [["Dunlin", "typing"]]]);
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

/** Rights that can be taken away from the person between drawing a block and pressing it. */
function revocable() {
  let may = true;
  const says = { zh: "这篇笔记现在是只读，没有添加行。", en: "This note is read-only now, so no row was added." };
  const rights = contract({ id: "demo-rights", name: { zh: "演示权限", en: "Demo rights" }, guards: true });
  const module: Module = { of: rights, load: async () => ({ default: implement(rights, () => ({ guard: {
    may: (asked: { readonly operation: { readonly id: string } }) => may || asked.operation.id !== addRow.id ? { yes: true } : { yes: false, code: "read-only", says },
    sees: () => true,
  } })) }) };
  return { module, says, revoke: () => { may = false; } };
}

test("a form drawn while its caller could add a row is refused by the kernel gate once that right is gone before the press", presses, async () => {
  const right = revocable(), one = new Bench(undefined, [right.module]);
  one.pages.files.set(PAGE, TEXT);
  await one.open();
  const form = await one.form(), table = await one.table(), all = await one.ready();
  const stay = one.orbit.stay(one.orbit.as({ person: "ada" }, "note"), new AbortController().signal);
  const input = { table, row };
  assert.deepEqual([form.draft.state, stay.may(addRow, input).yes], ["typing", true], "the form is enabled while the caller still has the right");
  right.revoke();
  const refused = stay.may(addRow, input);
  assert.equal(refused.yes, false);
  if (refused.yes) throw new Error("the revoked right must not stand");
  assert.deepEqual(refused.says, right.says, "a fresh draw reads the revoked right");
  const outcome = await one.world.finish(one.send(all, form, table));
  assert.equal(outcome.done, false);
  if (outcome.done) throw new Error("the press must be refused after the right was revoked");
  assert.deepEqual([outcome.why, outcome.says], ["not-allowed", right.says.zh]);
  assert.deepEqual([one.file, one.left, count(one.file)], [TEXT, [["Dunlin", "typing"]], 0], "no row is written and the words stay in the form");
  await one.close();
});
/** The app is ended at this moment of the write. */
async function killed(one: Bench, moment: "decided" | "replaced", isOpen = false): Promise<void> {
  const form = await one.form(), table = await one.table(), all = await one.ready();
  if (isOpen) one.pages.open(PAGE);
  one.dies(moment);
  void one.send(all, form, table).catch(() => {});
  await one.world.run(one.world.now + 200);
}
for (const [when, moment, inFile] of [["before the file is written", "decided", 0], ["after the file is written and before anybody was told", "replaced", 1]] as const) for (const isOpen of [false, true]) {
  test(`the app dies ${when}, the note ${isOpen ? "open" : "closed"}: after the next start the row stands there once`, presses, async () => {
    const one = await bench();
    await killed(one, moment, isOpen);
    assert.deepEqual([count(one.file), one.left], [inFile, [["Dunlin", "sent"]]]);
    await one.reopen();
    assert.deepEqual([count(one.file), one.left], [1, []]);
    await one.close();
  });
}

test("the app dies between the mark on the device and the attempt itself: nothing was sent, and the words are back", drafts, async () => {
  const one = await bench(), form = await one.form(), { columns: _, ...table } = await one.table(), all = await one.ready();
  assert.equal(await one.world.finish(all.drafts.send(form, row, { key: "k1", does: addRow.id, with: { table, row } })), true);
  await one.reopen();
  assert.deepEqual([count(one.file), one.left], [0, [["Dunlin", "typing"]]]);
  await one.close();
});

/** Somebody else writes the file whenever ours is decided, so the row reaches only the open note. */
function onlyInTheOpenNote(one: Bench, times = Infinity) {
  let seen = 0;
  one.pages.open(PAGE);
  one.pages.meanwhile = moment => { if (moment === "decided" && seen < times) one.pages.files.set(PAGE, TEXT.replace("# Birds", `# Birds seen ${++seen}`)); };
}
test("somebody else writes the file in the same moment: both changes stand in it, and Undo takes only the row", presses, async () => {
  const one = await bench(), form = await one.form(), table = await one.table();
  onlyInTheOpenNote(one, 1);
  const outcome = await one.submit(form, table);
  assert.deepEqual([plainly(outcome), count(one.file), count(one.file, "# Birds seen 1"), one.left], ["done", 1, 1, []]);
  if (outcome.done && outcome.undo) assert.equal(plainly(await one.world.finish(outcome.undo(click()))), "done");
  assert.deepEqual([count(one.now(), "# Birds seen 1"), outcome.done && !!outcome.undo ? count(one.now()) : 0], [1, 0]);
  await one.close();
});

test("a row that stands only in the open note is no success; once Obsidian has saved it, the form is free, and no second row comes", presses, async () => {
  const one = await bench(), owner = {}, form = await one.form(0, owner), table = await one.table();
  onlyInTheOpenNote(one);
  assert.equal(plainly(await one.submit(form, table)), "pending");
  assert.deepEqual([count(one.now()), count(one.file), one.left, (await one.form(0, owner)).draft.state], [1, 0, [["Dunlin", "sent"]], "sending"]);
  one.pages.meanwhile = () => {};
  one.pages.save(PAGE);
  await one.fileChanged(PAGE);
  assert.deepEqual([count(one.file), one.left, (await one.form(0, owner)).draft.state], [1, [], "typing"]);
  await one.close();
});

test("the app dies while the row stands only in the open note: that is found out, the words are back, and the next press writes one row", drafts, async () => {
  const one = await bench(), form = await one.form(), table = await one.table();
  onlyInTheOpenNote(one);
  assert.equal(plainly(await one.submit(form, table)), "pending");
  await one.reopen();
  assert.deepEqual([count(one.file), one.left], [0, [["Dunlin", "typing"]]]);
  const again = await one.form();
  assert.deepEqual([again.draft.values, plainly(await one.submit(again, await one.table())), count(one.file), one.left], [row, "done", 1, []]);
  await one.close();
});

for (const [what, change, rows] of [
  ["its columns have other names by now", (text: string) => text.replace("| Species | Count |\n| --- | --- |\n| Godwit", "| Kind | How many |\n| --- | --- |\n| Godwit"), 1],
  ["somebody has written elsewhere in the note", (text: string) => text + "\nMore.\n", 1],
  ["the note is gone", () => null, 0],
] as const) test(`killed after the write, and ${what}: a person is asked, and nothing is tried again behind his back`, presses, async () => {
  const one = await bench();
  await killed(one, "replaced");
  const next = change(one.file);
  if (next === null) one.pages.files.delete(PAGE); else one.pages.files.set(PAGE, next);
  await one.reopen();
  assert.deepEqual([one.left, count(one.file ?? "")], [[["Dunlin", "asked"]], rows]);
  if (next !== null) {
    assert.equal((await one.form()).draft.state, "uncertain");
    one.pages.files.set(PAGE, TEXT);
    await one.fileChanged(PAGE);
    await one.reopen();
    assert.deepEqual([one.left, count(one.file)], [[["Dunlin", "asked"]], 0], "he may have added it by hand meanwhile");
  }
  await one.close();
});

test("“it is there already” clears the form; “not there, add it again” gives the words a new attempt", drafts, async () => {
  for (const isThere of [true, false]) {
    const one = await bench();
    await killed(one, "replaced");
    one.pages.files.set(PAGE, one.file + "\nMore.\n");
    await one.reopen();
    const { draft, keep, drop } = await one.form();
    assert.equal(draft.state, "uncertain");
    if (isThere) drop(draft.id!); else keep(draft.values);
    await one.world.run();
    assert.deepEqual(one.left, isThere ? [] : [["Dunlin", "typing"]]);
    if (!isThere) assert.deepEqual([plainly(await one.submit(await one.form(), await one.table())), count(one.file), one.left], ["done", 2, []]);
    await one.close();
  }
});

test("nobody but the module touches a draft: no agent, no tool list, no view, not even the person's own voice", drafts, async () => {
  const one = await bench(), form = await one.form();
  await one.type(form);
  const [draft] = one.drafts, seen = one.orbit.me.get(blockDrafts, draft!)!.$.revision;
  for (const by of [one.agent, one.orbit.me, one.orbit.as({ person: "ada" }, "note")]) {
    await assert.rejects(one.world.finish(by.call(dropDraft, { draft: draft! }, { expect: seen })));
    await assert.rejects(one.world.finish(by.call(keepDraft, { draft: draft!, note: PAGE, asks: "a", block: null, table: null, values: {}, sent: null })));
  }
  assert.deepEqual(one.orbit.offered({ person: "ada", agent: { id: "alphaino" } } as never, "tool").map(({ id }) => id).filter(id => id.startsWith("component.")), ["component.add-row", "component.check", "component.get", "component.list-kinds", "component.to-text"]);
  assert.deepEqual([one.left, (await one.form()).draft.values], [[["Dunlin", "typing"]], row]);
  await one.close();
});

test("an agent adds a row with what docmodel.get gave it; a note itself may name neither docmodel.patch nor a read", presses, async () => {
  const one = await bench(), { version, blocks } = await one.read({ file: PAGE }), table = blocks.find(block => block.kind === "table")!;
  const done = await one.finish(one.agent.call(addRow, { table: { file: PAGE, since: version, at: table.at }, row: { Count: "2", Species: "Dunlin" } }));
  assert.equal(count(one.file), 1);
  await one.world.finish(one.orbit.me.call(patchNote, { file: PAGE, since: done.since, edits: done.back }));
  assert.equal(one.file, TEXT, "one undo takes it back");
  for (const [operation, input] of [[patchNote, { file: PAGE, edits: [{ do: "insert", text: "x" }] }], [getBlocks, { file: PAGE }]] as const) {
    const { by, press } = one.press();
    await assert.rejects(one.world.finish(by.call(operation as never, input as never, { press })), { code: "not-allowed" });
  }
  await one.close();
});

test("asked first is only what leaves the vault or wakes somebody else's agent; a no does nothing, and a block that changes meanwhile stops it", { tags: ["component.block"] }, async () => {
  const one = await bench(), all = await one.ready(), asked: string[] = [], plan = { words: "Hello" };
  const to = (does: { readonly id: string }, answer: boolean, more: object = {}, stands: () => boolean = () => true) => one.world.finish(all.press(one.act(does, plan, more), one.press(), null,
    { stands: async () => stands(), look: async (says, { reaches }) => { asked.push(`${says}, ${reaches ? "out" : "here"}`); return answer; } })).then(plainly);
  assert.deepEqual([await to(jot, false), asked.splice(0)], ["done", []]);
  assert.deepEqual([await to(publish, false), asked.splice(0), published.splice(0)], ["left", ["Hello, out"], []]);
  assert.deepEqual([await to(publish, true), asked.splice(0), published.splice(0)], ["done", ["Hello, out"], ["Hello"]]);
  let looks = 0;
  assert.deepEqual([await to(publish, true, {}, () => looks++ === 0), asked.splice(0), published.splice(0)], ["stale", ["Hello, out"], []]);
  assert.deepEqual([await to(jot, true, { agent: true }), asked.splice(0)], ["done", ["Hello, here"]]);
  await one.close();
});

test("what only a person does is taken back only by his press on Undo", { tags: ["component.block"] }, async () => {
  const one = await bench(), all = await one.ready(), votes = () => [...one.orbit.me.all(ballots)].length;
  const outcome = await one.world.finish(all.press(one.act(vote, { words: "Yes" }), one.press(), null, hands()));
  assert.ok(outcome.done && outcome.undo && votes() === 1);
  assert.deepEqual([plainly(await one.world.finish(outcome.undo(new Event("click")))), votes()], ["failed", 1]);
  assert.deepEqual([plainly(await one.world.finish(outcome.undo(click()))), votes()], ["done", 0]);
  await one.close();
});
