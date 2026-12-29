import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmAnswer, dropAnswer } from "../../../src/contracts/answer.ts";
import { checkNote } from "../../../src/modules/agent/note.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import { noteEditorLife } from "../../../src/ui/note-layer/index.ts";
import { refused, TEXT } from "./desk.ts";
import { DONE, LINE, NOTE, NOW, NoteDesk } from "./note-desk.ts";

async function uncertain(undo = false) {
  const desk = await new NoteDesk().open();
  desk.notes.open(NOTE);
  const sent = await desk.askNote(), request = sent.ask.request;
  if (undo) await desk.go();
  const take = undo && await desk.soon(desk.answering.undoing(request, desk.orbit.me));
  syncDuringSave(desk, true);
  if (take) await assert.rejects(desk.soon(take(desk.orbit.press())), refused("undo-uncertain"));
  else await desk.go();
  assert.equal(desk.became(sent)?.why, "unclear");
  const check = () => desk.soon(checkNote(desk.orbit.me, desk.became(sent)!));
  const confirm = (seen: string, present: boolean) => desk.soon(desk.orbit.me.call(confirmAnswer, { request, seen, present }, { press: desk.orbit.press() }));
  return { desk, sent, request, check, confirm };
}

for (const undo of [false, true]) for (const present of [false, true]) test(`only the person may resolve an unclear ${undo ? "Undo" : "write"} as ${present ? "present" : "absent"}; it never changes the file`, { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const { desk, sent, request, check, confirm } = await uncertain(undo);
  const { seen } = await check(), before = desk.text;
  await assert.rejects(desk.soon(desk.orbit.me.call(confirmAnswer, { request, seen, present })), refused("person-only"));
  await confirm(seen, present);
  const expected = present ? "placed" : undo ? "undone" : "kept";
  for (const restart of [false, true]) {
    if (restart) { desk.device.cut("power"); await desk.open(); }
    assert.equal(desk.text, before);
    const row = desk.became(sent);
    assert.equal(row?.state, expected);
    assert.equal(row?.text, expected === "kept" ? TEXT : "");
    await assert.rejects(confirm(seen, !present));
  }
  if (expected === "kept") {
    await desk.place(sent, (await desk.look(sent)).seen!);
    assert.equal(desk.count(), 1);
  }
});

test("a press cannot confirm the result of an earlier look once the note changes", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const { desk, sent, check, confirm } = await uncertain();
  const { seen } = await check();
  desk.notes.outside(NOTE, desk.text.replace("Nobody", "Somebody"));
  await desk.pass();
  await assert.rejects(confirm(seen, false), refused("moved"));
  assert.equal(desk.became(sent)?.why, "unclear");
  await confirm((await check()).seen, false);
  assert.equal(desk.became(sent)?.state, "kept");
});

test("the open and close events each recheck a doubtful receipt, elapsed time does not", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), pane = desk.notes.open(NOTE), sent = await desk.askNote();
  let reads = 0;
  desk.notes.turn = async (_path, _origin, work) => {
    reads++;
    const { write, then } = work({ path: _path, raw: pane.text, panes: [pane] });
    return then(write === null);
  };
  await desk.go();
  await desk.pass();
  assert.equal(desk.became(sent)?.why, "unclear");
  const before = reads;
  await desk.pass(120_000);
  assert.equal(reads, before);
  const life = noteEditorLife(pane);
  await desk.pass();
  assert.ok(reads > before);
  const after = reads;
  life.destroy();
  await desk.pass();
  assert.ok(reads > after);
  assert.equal(desk.became(sent)?.why, "unclear");
});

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
