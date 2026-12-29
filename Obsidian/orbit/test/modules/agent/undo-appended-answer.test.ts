import assert from "node:assert/strict";
import { test } from "node:test";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import { refused, TEXT } from "./desk.ts";
import { NOTE, NoteDesk } from "./note-desk.ts";

const question = "Which labels were still missing after the warehouse inspection on Tuesday?";

const before = "# Draft\n\nKeep this introduction.\n\n## Terms\n\n" + question;
const rename = (text: string) => text.replace("# Draft", "# Board minutes for June");

async function append(raw = before, words = TEXT) {
  const desk = await new NoteDesk().open();
  desk.notes.files.set(NOTE, raw);
  desk.words = words;
  const { out: { file } } = await desk.soon(desk.orbit.me.call(ensureFile, { path: NOTE }));
  const { out } = await desk.soon(desk.orbit.me.call(getBlocks, { file }));
  const sent = await desk.askNote("below", question, out.blocks.at(-1)!.at);
  await desk.go();
  const state = () => desk.became(sent)?.state;
  assert.equal(state(), "placed");
  assert.ok(desk.text.trimEnd().endsWith(words));
  const offer = (when?: "press") => desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me, when));
  const takeBack = await offer("press");
  assert.ok(takeBack);
  const press = () => desk.soon(takeBack(desk.orbit.press()));
  return { desk, state, offer, press };
}

test("a renamed heading leaves Undo available at the end; a second press cannot remove words put back by hand", { tags: ["agent.answer-in-note"] }, async () => {
  const { desk, state, offer, press } = await append();
  const changed = rename(desk.text);
  desk.notes.files.set(NOTE, changed);
  const undo = await offer();
  assert.ok(undo);
  await desk.soon(undo(desk.orbit.press()));
  assert.equal(desk.text, rename(before));
  assert.equal(state(), "undone");
  desk.notes.files.set(NOTE, changed);
  await assert.rejects(press(), refused("no-answer"));
  assert.equal(desk.text, changed);
  assert.equal(await offer(), null);
});

test("an earlier Undo button removes both paragraphs after a heading edit and preserves the final newline", { tags: ["agent.answer-in-note"] }, async () => {
  const { desk, press, state } = await append(before + "\n", TEXT + "\n\nCheck with the supplier.");
  desk.notes.files.set(NOTE, rename(desk.text));
  await press();
  assert.equal(desk.text, rename(before) + "\n");
  assert.equal(state(), "undone");
});

for (const [label, edit] of [
  ["the person adds to the last sentence", (written: string) => written.replace(TEXT, TEXT + " I checked.")],
  ["the original question and answer are duplicated", (written: string) => written + "\n\n## Copy\n\n" + written.slice(written.indexOf(question))],
  ["a different question now precedes the same answer", (written: string) => written.replace(question, "What was lost at the warehouse?")],
] as const) test(`Undo refuses without changing the note or the receipt when ${label}`, { tags: ["agent.answer-in-note"] }, async () => {
  const { desk, press, state } = await append();
  const changed = edit(desk.text);
  desk.notes.files.set(NOTE, changed);
  await assert.rejects(press(), Refusal);
  assert.equal(desk.text, changed);
  assert.equal(state(), "placed");
});

test("deleting the last section cannot turn an older identical question and answer into the target of Undo", { tags: ["agent.answer-in-note"] }, async () => {
  const older = "# May\n\n" + question + "\n\n" + TEXT;
  const { desk, press, state } = await append(older + "\n\n# June\n\n" + question);
  assert.equal(desk.count(), 2);
  desk.notes.files.set(NOTE, older);
  await assert.rejects(press(), Refusal);
  assert.equal(desk.text, older);
  assert.equal(state(), "placed");
});

test("an edit to the answer between Undo's decision and the disk write survives and the receipt never says undone", { tags: ["agent.answer-in-note"] }, async () => {
  const { desk, press, state } = await append();
  const edited = desk.text.replace("Twelve", "Twenty");
  let raced = false;
  desk.notes.meanwhile = (moment, path) => {
    if (moment !== "decided" || path !== NOTE || raced) return;
    raced = true;
    desk.notes.files.set(NOTE, edited);
  };
  await assert.rejects(press(), Refusal);
  assert.ok(raced);
  assert.equal(desk.text, edited);
  assert.notEqual(state(), "undone");
});
