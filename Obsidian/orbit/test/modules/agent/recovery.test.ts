import assert from "node:assert/strict";
import { test } from "node:test";
import { dropAnswer, placeAnswer } from "../../../src/contracts/answer.ts";
import { Desk, refused, SECRET, TEXT } from "./desk.ts";
import { DONE, LINE, NOTE, NOW, NoteDesk } from "./note-desk.ts";

for (const undo of [false, true]) for (const crash of [true, false]) test(`an open pane cannot hide a saved ${undo ? "withdrawal" : "answer"} after ${crash ? "a cut" : "one failed receipt"}`, { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open();
  desk.notes.open(NOTE);
  const sent = await desk.askNote();
  if (undo) await desk.go();
  const take = undo && await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  let hit = false;
  desk.notes.meanwhile = moment => {
    if (moment !== "replaced" || hit) return;
    hit = true;
    if (!crash) { desk.device.local.fails = 1; return; }
    desk.device.cut("power");
    throw new Error("cut");
  };
  if (take) await desk.soon(take(desk.orbit.press()), 30_000).catch(error => assert.ok(hit, String(error)));
  else await desk.go();
  assert.ok(hit);
  assert.equal(desk.notes.files.get(NOTE), undo ? NOW : DONE);
  if (!crash) {
    await desk.pass(40_000);
    assert.equal(desk.became(sent)?.state, undo ? "undone" : "placed");
    desk.device.cut("power");
  }
  desk.notes.open(NOTE);
  await desk.open();
  await desk.pass();
  assert.equal(desk.became(sent)?.state, undo ? "undone" : "placed");
});

for (const undo of [false, true]) test(`a later file save settles a pending ${undo ? "Undo" : "answer"} without a press or restart`, { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), pane = desk.notes.open(NOTE), sent = await desk.askNote();
  if (undo) await desk.go();
  const take = undo && await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  const turn = desk.notes.turn.bind(desk.notes);
  desk.notes.turn = async (_path, _origin, work) => {
    const { write, then } = work({ path: _path, raw: desk.notes.files.get(NOTE)!, panes: [pane] });
    return then(write === null);
  };
  if (take) await assert.rejects(desk.soon(take(desk.orbit.press()), 30_000));
  else await desk.go();
  await desk.pass(40_000);
  assert.equal(desk.became(sent)?.why, "unclear");
  assert.equal(desk.became(sent)?.text, TEXT);
  const view = await desk.look(sent);
  assert.deepEqual([view.text, view.seen], [TEXT, null]);
  await assert.rejects(desk.soon(desk.orbit.me.call(dropAnswer, { request: sent.ask.request })));
  desk.notes.turn = turn;
  if (undo) desk.notes.save(NOTE);
  else desk.notes.files.set(NOTE, pane.text);
  assert.equal(desk.notes.files.get(NOTE), pane.text);
  await desk.pass();
  assert.equal(desk.became(sent)?.state, undo ? "undone" : "placed");
  assert.equal(desk.notes.files.get(NOTE), undo ? NOW : DONE);
});

for (const action of ["automatic", "place", "undo"]) test(`a note deleted just before ${action} leaves readable, discardable text`, { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), sent = await desk.askNote(action === "place" ? "instead" : "below");
  if (action !== "automatic") await desk.go();
  const take = action === "undo" && await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  const disk = desk.device.local, write = disk.write.bind(disk);
  let hit = false;
  disk.write = async (path, text) => {
    await write(path, text);
    if (!hit && path.includes("device.agent.answers")) {
      hit = desk.notes.files.delete(NOTE);
    }
  };
  if (take) await assert.rejects(desk.soon(take(desk.orbit.press())));
  else if (action === "place") await assert.rejects(desk.place(sent, (await desk.look(sent)).seen!));
  else await desk.go();
  assert.ok(hit);
  await desk.pass();
  assert.deepEqual([desk.became(sent)?.state, desk.became(sent)?.why, desk.became(sent)?.text], ["kept", "gone", TEXT]);
  desk.device.cut("power");
  await desk.open();
  const view = await desk.look(sent);
  assert.deepEqual([view.text, view.seen], [TEXT, null]);
  await desk.soon(desk.orbit.me.call(dropAnswer, { request: sent.ask.request }, { expect: desk.became(sent)!.$.revision }));
  assert.equal(desk.became(sent)?.state, "dropped");
});

test("a kept unclear row from before Undo settles when its note is gone", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), sent = await desk.askNote("instead");
  await desk.go();
  const path = desk.device.local.names("kernel/device.agent.answers/")[0]!, snapshot = JSON.parse(desk.device.local.peek(path)!), row = snapshot.rows[0];
  const fields = new Map<string, unknown>(row[4]);
  fields.delete("inverse");
  fields.set("why", [[0, { value: "unclear" }]]);
  row[4] = [...fields];
  await desk.soon(desk.device.local.write(path, JSON.stringify(snapshot)));
  desk.notes.files.delete(NOTE);
  desk.device.cut("killed");
  await desk.open();
  await desk.pass();
  assert.deepEqual([desk.became(sent)?.state, desk.became(sent)?.why, (await desk.look(sent)).text], ["kept", "gone", TEXT]);
});

for (const words of ["Approved.", "Yes, as stated:\n\n" + LINE + "\n\nTotal due: 420."]) test(`a pre-existing ${words === "Approved." ? "twin" : "quotation"} does not prove a lost editor write`, { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), initial = NOW + "\n## Marina B\n\nApproved.\n", synced = initial.replace("Nobody", "Somebody");
  desk.words = words;
  desk.notes.files.set(NOTE, initial);
  desk.notes.open(NOTE);
  const sent = await desk.askNote();
  desk.notes.meanwhile = moment => {
    if (moment !== "decided") return;
    desk.notes.files.set(NOTE, synced);
    desk.notes.panes = () => [];
  };
  await desk.go();
  await desk.pass(40_000);
  assert.equal(desk.notes.files.get(NOTE), synced);
  assert.deepEqual([desk.became(sent)?.why, desk.became(sent)?.text, (await desk.look(sent)).seen], ["unclear", words, null]);
  await assert.rejects(desk.place(sent, "again"), refused("uncertain"));
});

for (const which of ["below", "instead", "start"] as const) test(`Undo refuses a human twin at the boundary: ${which}`, { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open();
  desk.words = "Approved.";
  desk.notes.files.set(NOTE, which === "start" ? LINE + "\n\n## Fees\n\nBody A.\n" : "# Section A\n\n## Summary\n\n" + LINE + "\n");
  const sent = await desk.askNote(which === "below" ? "below" : "instead");
  await desk.go();
  if (which !== "below") await desk.place(sent, (await desk.look(sent)).seen!);
  const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me)), edited = desk.text.replace("Approved.", "Rejected.");
  const synced = which === "start" ? "Approved.\n\n## Fees\n\nBody B.\n\n" + edited : edited + "\n# Section B\n\n" + (which === "below" ? LINE : "## Summary") + "\n\nApproved.\n";
  desk.notes.files.set(NOTE, synced);
  assert.ok(undo);
  await assert.rejects(desk.soon(undo(desk.orbit.press())), refused("changed"));
  assert.equal(desk.text, synced);
  assert.equal(await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me)), null);
});

for (const note of [true, false]) for (const action of ["place-place", "place-drop", "drop-place", "undo-undo"]) test(`only one press commits: ${note ? "note" : "private reply"} ${action}`, { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk(undefined, !note).open();
  if (!note) {
    const read = await desk.secret();
    desk.program.work = async h => { const d = desk.begin(h); d.say(await read(h)); return desk.end(d); };
  }
  const sent = note ? await desk.askNote("instead") : await desk.ask(await desk.question()), { request } = sent.ask;
  if (note) await desk.go();
  const { seen } = await desk.look(sent), expect = desk.became(sent)!.$.revision;
  assert.ok(seen);
  const place = () => desk.orbit.me.call(placeAnswer, { request, seen }, { press: desk.orbit.press() });
  const drop = () => desk.orbit.me.call(dropAnswer, { request }, { expect, press: desk.orbit.press() });
  if (action === "undo-undo") await desk.soon(place());
  const undo = action === "undo-undo" && await desk.soon(desk.answering.undoing(request, desk.orbit.me));
  const pair = undo ? [undo(desk.orbit.press()), undo(desk.orbit.press())] : action === "drop-place" ? [drop(), place()] : [place(), action === "place-drop" ? drop() : place()];
  const results = await desk.soon(Promise.allSettled(pair));
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  const dropped = action.includes("drop") && results[action === "drop-place" ? 0 : 1]!.status === "fulfilled";
  const state = dropped ? "dropped" : undo ? "undone" : "placed";
  for (const restart of [false, true]) {
    if (restart) { desk.device.cut("power"); await desk.open(); }
    assert.equal(desk.became(sent)?.state, state);
    assert.equal(note ? desk.count() : desk.by(SECRET).length, Number(state === "placed"));
  }
});

for (const userEvent of ["input.paste", "input.type", "plugin.replace"]) test(`Undo keeps an unrelated ${userEvent} in an open note`, { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), pane = desk.notes.open(NOTE), sent = await desk.askNote();
  await desk.go();
  const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  const from = pane.text.indexOf("Nobody");
  pane.type({ from, to: from + 6, insert: "Somebody" }, { userEvent });
  assert.ok(undo);
  await desk.soon(undo(desk.orbit.press()));
  assert.equal(desk.text, NOW.replace("Nobody", "Somebody"));
});

const big = Array.from({ length: 260 }, (_, n) => [
  "### 港口费用明细（第一批）", "| 船号 | 费用（元） | 状态 |\n| --- | --- | --- |\n| 沪渔-01 | 1200 | 已缴 |\n| 沪渔-02 | 1800 | 待核对 |",
  "```ts\nexport const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);\n```",
  "核对结论：十二艘船均已登记，其中九艘按期缴费。" + "说明文字。".repeat(45) + " ^blk" + n,
].join("\n\n")).join("\n\n");
for (const how of ["below", "instead"] as const) for (const pane of [true, false]) test(`a long answer with Chinese, tables, code and IDs has a usable Undo: ${how}, open ${pane}`, { tags: ["agent.answer-in-note"] }, async () => {
  assert.ok(big.length > 100_000);
  const desk = await new NoteDesk().open();
  desk.words = big;
  if (pane) desk.notes.open(NOTE);
  const sent = await desk.askNote(how);
  await desk.go();
  if (how === "instead") await desk.place(sent, (await desk.look(sent)).seen!);
  assert.ok(desk.text.includes("^blk259"));
  const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  assert.ok(undo);
  await desk.soon(undo(desk.orbit.press()));
  assert.equal(desk.text, NOW);
});
