import assert from "node:assert/strict";
import { test } from "node:test";
import { dropAnswer } from "../../../src/contracts/answer.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import { refused, TEXT } from "./desk.ts";
import { DONE, LINE, NOTE, NOW, NoteDesk } from "./note-desk.ts";

const LIST = "# Delta\n\n- " + LINE + "\n\nNobody has paid yet.\n";
const BULLETS = "- Bullet one.\n- Bullet two.";

function syncDuringSave(desk: NoteDesk, close = false) {
  let hit = false;
  desk.notes.meanwhile = moment => {
    if (hit || moment !== "decided") return;
    hit = true;
    desk.notes.files.set(NOTE, desk.notes.files.get(NOTE)!.replace("# Delta", "# Delta Synced"));
    if (close) desk.notes.panes = () => [];
  };
  return () => assert.ok(hit);
}

async function question(note: string, answer: string) {
  const desk = await new NoteDesk().open();
  desk.words = answer;
  desk.notes.files.set(NOTE, note);
  desk.notes.open(NOTE);
  const sent = await desk.askNote("below", LINE);
  return { desk, sent, request: sent.ask.request };
}

for (const bullets of [true, false]) test(`a saved ${bullets ? "bulleted" : "numbered"} answer joined to its list never offers another insertion after a sync`, { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const { desk, sent } = await question(bullets ? LIST : LIST.replace("- ", "1. "), bullets ? BULLETS : "2. Bullet one.\n3. Bullet two.");
  const hit = syncDuringSave(desk);
  await desk.go();
  hit();
  for (const reopen of [false, true]) {
    if (reopen) { desk.device.cut("power"); await desk.open(); }
    const disk = desk.notes.files.get(NOTE)!;
    assert.match(disk, /Delta Synced/);
    assert.equal(disk.split("Bullet one.").length, 2);
    assert.deepEqual([desk.state(sent)[0], desk.became(sent)?.state], ["answered", "placed"]);
    await assert.rejects(desk.look(sent), refused("no-answer"));
    await assert.rejects(desk.place(sent, "another"), refused("no-answer"));
  }
});

test("a lost list Undo cannot succeed because no root block matches the answer", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const { desk, sent, request } = await question(LIST, BULLETS);
  await desk.go();
  const undo = await desk.soon(desk.answering.undoing(request, desk.orbit.me));
  assert.ok(undo);
  const hit = syncDuringSave(desk, true);
  await assert.rejects(desk.soon(undo(desk.orbit.press())), refused("undo-uncertain"));
  hit();
  assert.ok(desk.notes.files.get(NOTE)!.includes("Bullet one."));
  assert.deepEqual([desk.became(sent)?.state, desk.became(sent)?.why, (await desk.look(sent)).seen], ["undoing", "unclear", null]);
});

test("a synced Undo removes only the agent's approval and credits the saved removal", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const before = "# Delta\n\n" + LINE + "\n\n# Section B\n\nApproved.\n";
  const { desk, sent, request } = await question(before, "Approved.");
  await desk.go();
  const undo = await desk.soon(desk.answering.undoing(request, desk.orbit.me));
  assert.ok(undo);
  const hit = syncDuringSave(desk);
  await desk.soon(undo(desk.orbit.press()));
  hit();
  assert.equal(desk.notes.files.get(NOTE), before.replace("# Delta", "# Delta Synced"));
  assert.equal(desk.became(sent)?.state, "undone");
});

for (const how of ["below", "instead"] as const) test(`the refusal of a held Undo for 300 blocks is a sentence, not a schema error: ${how}`, { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open();
  desk.words = Array.from({ length: 300 }, (_, i) => "Chapter " + i + ".").join("\n\n");
  const sent = await desk.askNote(how);
  await desk.go();
  if (how === "instead") await desk.place(sent, (await desk.look(sent)).seen!);
  const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  assert.ok(undo);
  const changed = desk.text.replace("Nobody", "Somebody");
  desk.notes.files.set(NOTE, changed);
  await assert.rejects(desk.soon(undo(desk.orbit.press())), (error: unknown) => error instanceof Refusal && error.code === "changed" && !error.says.en.includes("edits:") && error.says.en.endsWith("."));
  assert.equal(desk.text, changed);
});

test("a press held across a failed Undo belongs to the old answer revision", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), sent = await desk.askNote(), request = sent.ask.request;
  await desk.go();
  const undo = await desk.soon(desk.answering.undoing(request, desk.orbit.me));
  assert.ok(undo);
  let hit = false;
  desk.notes.meanwhile = moment => { if (!hit && moment === "decided") { hit = true; throw new Refusal("busy", "Try later."); } };
  await assert.rejects(desk.soon(undo(desk.orbit.press())));
  assert.ok(hit);
  assert.equal(desk.became(sent)?.state, "placed");
  await assert.rejects(desk.soon(undo(desk.orbit.press())), refused("no-answer"));
  assert.equal(desk.text, DONE);
  const again = await desk.soon(desk.answering.undoing(request, desk.orbit.me));
  assert.ok(again);
  await desk.soon(again(desk.orbit.press()));
  assert.equal(desk.text, NOW);
});

test("while Undo is in progress a second writing press says exactly that", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), sent = await desk.askNote(), request = sent.ask.request;
  await desk.go();
  const undo = await desk.soon(desk.answering.undoing(request, desk.orbit.me));
  assert.ok(undo);
  const turn = desk.notes.turn.bind(desk.notes), allow = Promise.withResolvers<void>();
  desk.notes.turn = async (...args) => {
    if (desk.became(sent)?.state === "undoing") await allow.promise;
    return turn(...args);
  };
  const pending = undo(desk.orbit.press());
  await desk.pass();
  assert.deepEqual([desk.became(sent)?.state, desk.became(sent)?.text], ["undoing", TEXT]);
  await assert.rejects(desk.soon(desk.orbit.me.call(dropAnswer, { request })), refused("being-undone"));
  allow.resolve();
  await desk.soon(pending);
  assert.equal(desk.text, NOW);
});
