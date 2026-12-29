import assert from "node:assert/strict";
import { test } from "node:test";
import { requestsOn } from "../../../src/contracts/agent.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { dropAnswer, keptWhys } from "../../../src/contracts/answer.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { placeOf, spotOf, type FileKey } from "../../../src/shared/markdown/place.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { MemoryPages, type Moment } from "../docmodel/pages.ts";
import { no, refused, SECRET, TEXT } from "./desk.ts";
import { DONE, LINE, NOTE, NOW, NoteDesk } from "./note-desk.ts";

test("the answer stands once below the passage, as one step of undo that leaves what was typed meanwhile", { tags: ["agent.answer-in-note", "agent.once"] }, async () => {
  const desk = await new NoteDesk().open(), pane = desk.notes.open(NOTE), sent = await desk.askNote();
  desk.type("Nobody", "Somebody");
  await desk.go();
  const typed = NOW.replace("Nobody", "Somebody");
  assert.equal(pane.text, DONE.replace("Nobody", "Somebody"));
  assert.deepEqual([desk.state(sent), desk.kept(sent), desk.row(sent.ask.request)?.answer?.startsWith("file:")], [["answered", null], undefined, true]);
  pane.undo();
  assert.equal(pane.text, typed);
  const [origin] = desk.notes.origins.slice(-1);
  assert.deepEqual(origin?.is === "orbit" && origin.by.agent?.id, "alphaino");
});

test("Stop places a safe partial answer under its paragraph, once, with Undo", { tags: ["agent.answer-in-note", "alphaino.keep-unfinished"] }, async () => {
  const desk = await new NoteDesk().open(), pane = desk.notes.open(NOTE), sent = await desk.askNote();
  await desk.soon(desk.port().stop(sent.ask.request));
  await desk.go();
  assert.deepEqual([pane.text, desk.became(sent)?.whole, desk.state(sent)[0]], [DONE, false, "stopped"]);
  const remove = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  await desk.soon(remove!(desk.orbit.press()));
  assert.equal(pane.text, NOW);
});

test("a note finds the request about a paragraph by its file, while it works and when its answer is kept because the paragraph is gone", { tags: ["agent.progress", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), pane = desk.notes.open(NOTE), sent = await desk.askNote();
  const { out: { file } } = await desk.soon(desk.orbit.me.call(ensureFile, { path: NOTE })), found: unknown[] = [];
  requestsOn(desk.orbit.me, file, all => { found.push(all.map(({ request, state }) => [request, state])); });
  await desk.pass();
  pane.type({ from: pane.text.indexOf(LINE), to: pane.text.indexOf(LINE) + LINE.length + 2, insert: "" });
  await desk.go();
  assert.deepEqual([found[0], found.at(-1)], [[[sent.ask.request, "working"]], [[sent.ask.request, "failed"]]]);
  assert.equal(desk.kept(sent)?.text, TEXT);
});

test("a passage that changed since the question gets nothing; each further edit asks for another look, and the new text is shown", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open();
  desk.notes.open(NOTE);
  const sent = await desk.askNote();
  desk.type("30", "31");
  await desk.go();
  assert.deepEqual([desk.count(), desk.state(sent), desk.kept(sent)?.why], [0, ["failed", "not-placed"], "changed"]);
  const first = await desk.look(sent);
  assert.deepEqual([first.was, first.now, first.text], [LINE, "The limit is 31 days.", TEXT]);
  desk.type("31", "32");
  await assert.rejects(desk.place(sent, first.seen!), refused("moved"));
  assert.equal(desk.count(), 0);
  const second = await desk.look(sent);
  assert.equal(second.now, "The limit is 32 days.");
  await desk.place(sent, second.seen!);
  assert.equal(desk.text, DONE.replace("30", "32"));
  await assert.rejects(desk.place(sent, second.seen!), refused("no-answer"));
  assert.equal(desk.count(), 1);
});

test("an edit between the last look and the write is refused by the same turn that writes", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), notes = desk.notes;
  notes.open(NOTE);
  const sent = await desk.askNote();
  notes.meanwhile = moment => { if (moment === "read" && desk.kept(sent)?.state === "writing") { notes.meanwhile = () => {}; desk.type("30", "45"); } };
  await desk.go();
  assert.deepEqual([desk.count(), desk.text.includes("45 days"), desk.state(sent)[1], desk.kept(sent)?.why], [0, true, "not-placed", "changed"]);
});

test("a change elsewhere, also from another device, doesn't stand in the way of a passage that nothing else reads like", { tags: ["agent.answer-in-note"] }, async () => {
  const long = "Everybody who took part in the survey of the northern harbour gets the final report before the end of October.", notes = new MemoryPages(), text = NOW.replace(LINE, long);
  notes.files.set(NOTE, text);
  const desk = await new NoteDesk(notes).open(), sent = await desk.askNote("below", long);
  desk.notes.outside(NOTE, text.replace("Nobody has", "They have"));
  await desk.go();
  assert.deepEqual([desk.text, desk.state(sent)[0]], [text.replace(long, long + "\n\n" + TEXT).replace("Nobody has", "They have"), "answered"]);
});

test("where the document model is unsure after another device's change, the answer waits and is offered with the heading over the place", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), sent = await desk.askNote(), now = NOW.replace("Nobody has", "They have");
  desk.notes.outside(NOTE, now);
  await desk.go();
  assert.deepEqual([desk.text, desk.state(sent), desk.kept(sent)?.why], [now, ["failed", "not-placed"], "unsure"]);
  const view = await desk.look(sent);
  assert.deepEqual([view.was, view.now, view.over], [LINE, LINE, "# Delta"]);
  await desk.place(sent, view.seen!);
  assert.equal(desk.text, now.replace(LINE, LINE + "\n\n" + TEXT));
});

const TWIN = NOW + "\n## Other section\n\n" + LINE + "\n";
const twins = (): MemoryPages => { const notes = new MemoryPages(); notes.files.set(NOTE, TWIN); return notes; };

test("an uncertain place is no place: while the same words stand elsewhere, what another device did to the note lets nothing be written by itself", { tags: ["agent.answer-in-note"] }, async () => {
  const cases: readonly (readonly [string, string | null])[] = [
    [TWIN.replace("30", "31"), LINE], [TWIN.replace(LINE, ""), LINE], [TWIN.replace(LINE + "\n\n", ""), LINE], [TWIN.replace("Nobody", "Somebody").replace("# Delta", "# Epsilon"), null],
  ];
  for (const [now, shown] of cases) {
    const desk = await new NoteDesk(twins()).open(), sent = await desk.askNote();
    desk.notes.outside(NOTE, now);
    await desk.go();
    assert.deepEqual([desk.text, desk.state(sent), desk.kept(sent)?.why, desk.kept(sent)?.text], [now, ["failed", "not-placed"], "unsure", TEXT]);
    const view = await desk.look(sent);
    assert.deepEqual([view.now, view.over, view.seen !== null, view.why], [shown, shown && "## Other section", shown !== null, "unsure"]);
  }
  const copied = await new NoteDesk().open(), sent = await copied.askNote();
  copied.notes.outside(NOTE, TWIN.replace("30", "31"));
  await copied.go();
  assert.deepEqual([copied.count(), copied.kept(sent) !== undefined], [0, true]);
});

test("in a note with twins the answer still stands by itself below the one that was asked about, as long as every edit was seen", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk(twins()).open();
  desk.notes.open(NOTE);
  await desk.askNote();
  desk.type("# Delta", LINE + "\n\n# Delta");
  await desk.go();
  assert.equal(desk.text, LINE + "\n\n" + TWIN.replace(LINE, LINE + "\n\n" + TEXT));
});

test("a passage that the document model finds again by its neighbours still waits while the same words stand elsewhere", { tags: ["agent.answer-in-note"] }, async () => {
  const long = "Everybody who took part in the survey of the northern harbour gets the final report before the end of October.", text = TWIN.replaceAll(LINE, long).replace("paid yet", "paid yet, says the office in its letter of the third of March"), tree = parse(text), notes = new MemoryPages();
  notes.files.set(NOTE, text);
  const desk = await new NoteDesk(notes).open(), sent = await desk.askNote("below", long, placeOf(tree, "" as FileKey, spotOf([tree.roots[1]!])));
  const now = text.replace("## Other section", "Nothing else was decided.\n\n## Other section");
  desk.notes.outside(NOTE, now);
  const { on: { place }, seen } = sent.ask.about[0] as { on: { place: string }; seen: string };
  const { out } = await desk.soon(desk.orbit.me.call(getBlocks, { file: place.split("/")[0]!, at: place, since: seen }));
  assert.equal(out.blocks[0]!.text, long);
  await desk.go();
  assert.deepEqual([desk.text, desk.kept(sent)?.why], [now, "unsure"]);
  const { now: stands, over } = await desk.look(sent);
  assert.deepEqual([stands, over], [long, "# Delta"]);
});

test("an old press never follows the words to another place: it refuses, and the next look says what stands there now", { tags: ["agent.answer-in-note"] }, async () => {
  for (const now of [TWIN.replace("30", "31"), TWIN.replace(LINE, ""), TWIN.replace("30", "31").replace("Other section", "Unrelated")]) {
    const desk = await new NoteDesk(twins()).open(), sent = await desk.askNote("instead");
    await desk.go();
    const { seen } = await desk.look(sent);
    desk.notes.outside(NOTE, now);
    await assert.rejects(desk.place(sent, seen!), refused("moved"));
    const next = await desk.look(sent);
    assert.deepEqual([desk.text, next.now, next.over, next.why, next.text], [now, LINE, now.includes("Unrelated") ? "## Unrelated" : "## Other section", "unsure", TEXT]);
    assert.notEqual(next.seen, seen);
  }
});

test("a press belongs to the version of the note it was shown with, and to the answer as it was kept", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), sent = await desk.askNote("instead");
  await desk.go();
  const { seen } = await desk.look(sent), other = NOW.replace("Nobody", "Somebody");
  desk.notes.outside(NOTE, other);
  await assert.rejects(desk.place(sent, seen!), refused("moved"));
  assert.equal(desk.text, other);
  await desk.place(sent, (await desk.look(sent)).seen!);
  assert.equal(desk.text, other.replace(LINE, TEXT));
});

test("what the run read in private stays out of a note until the person puts it there, also where it is to replace a passage", { tags: ["agent.answer-in-note"] }, async () => {
  for (const [answer, why] of [["below", "private"], ["instead", "asks"]] as const) {
    const desk = await new NoteDesk(undefined, true).open(), read = await desk.secret();
    desk.program.work = async handoff => { const draft = desk.begin(handoff); draft.say(await read(handoff)); return desk.end(draft); };
    const sent = await desk.askNote(answer);
    assert.deepEqual([desk.text, desk.kept(sent)?.why], [NOW, why]);
    const view = await desk.look(sent);
    assert.match(why === "private" ? keptWhys.private.en : view.says!.en, /private/);
    await desk.place(sent, view.seen!);
    assert.equal(desk.text, answer === "below" ? NOW.replace(LINE, LINE + "\n\n" + SECRET) : NOW.replace(LINE, SECRET));
  }
});

test("an answer counts as written when the file has it: one that only the open note has is saved first, or stays kept", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const moved = NOW.replace("Nobody", "Somebody"), race = (desk: NoteDesk, times: number): void => {
    let n = 0;
    desk.notes.meanwhile = moment => { if (moment === "decided" && n < times) desk.notes.files.set(NOTE, NOW.replace("Nobody", n++ % 2 ? "Anybody" : "Somebody")); };
  };
  const restart = async (desk: NoteDesk): Promise<void> => { desk.device.cut("power"); desk.notes.panes = () => []; desk.notes.meanwhile = () => {}; await desk.open(); await desk.pass(); };
  const once = await new NoteDesk().open();
  once.notes.open(NOTE);
  const sent = await once.askNote();
  race(once, 1);
  await once.go();
  assert.deepEqual([once.notes.files.get(NOTE), once.state(sent), once.kept(sent)], [moved.replace(LINE, LINE + "\n\n" + TEXT), ["answered", null], undefined]);
  await restart(once);
  assert.deepEqual([once.count(), once.state(sent)[0], once.kept(sent)], [1, "answered", undefined]);

  for (const wait of [2_000, 40_000]) {
    const never = await new NoteDesk().open();
    never.notes.open(NOTE);
    const asked = await never.askNote();
    race(never, Infinity);
    await never.go();
    await never.pass(wait);
    assert.ok(never.state(asked)[0] !== "answered" && never.kept(asked)?.text === TEXT, String(wait));
    if (wait > 10_000) assert.deepEqual([never.state(asked), never.kept(asked)?.state, never.kept(asked)?.why], [["failed", "unclear"], "writing", "unclear"]);
    await restart(never);
    assert.deepEqual([never.count(), never.kept(asked)?.state, never.kept(asked)?.why, never.kept(asked)?.text], [0, "writing", "unclear", TEXT]);
    assert.equal((await never.look(asked)).seen, null);
    await assert.rejects(never.place(asked, "again"), refused("uncertain"));
  }
});

test("a file that takes nothing leaves the request unclear and the answer kept, although the open note shows it", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), pane = desk.notes.open(NOTE), sent = await desk.askNote();
  desk.notes.turn = async (_path, _origin, work) => { const { write, then } = work({ path: _path, raw: pane.text, panes: [pane] }); return then(write === null); };
  await desk.go();
  await desk.pass(40_000);
  assert.deepEqual([pane.text, desk.notes.files.get(NOTE), desk.state(sent)], [DONE, NOW, ["failed", "unclear"]]);
  assert.deepEqual([desk.kept(sent)?.state, desk.kept(sent)?.why, desk.kept(sent)?.text], ["writing", "unclear", TEXT]);
  const view = await desk.look(sent);
  assert.deepEqual([view.text, view.seen], [TEXT, null]);
  await assert.rejects(desk.place(sent, "another"), refused("uncertain"));
  await assert.rejects(desk.soon(desk.orbit.me.call(dropAnswer, { request: sent.ask.request })), refused("uncertain"));
  assert.equal(await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me)), null);
});

test("instead of the passage waits for the person, and replaces it only as it was seen", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), sent = await desk.askNote("instead");
  await desk.go();
  assert.deepEqual([desk.text, desk.kept(sent)?.why, desk.state(sent)[0]], [NOW, "asks", "answered"]);
  const { seen } = await desk.look(sent);
  desk.notes.outside(NOTE, NOW.replace("30", "31"));
  await assert.rejects(desk.place(sent, seen!), refused("moved"));
  await desk.place(sent, (await desk.look(sent)).seen!);
  assert.equal(desk.text, NOW.replace(LINE, TEXT));
});

test("a passage or a right that is gone keeps the answer, and nothing can be placed without a certain place", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open();
  desk.notes.open(NOTE);
  const sent = await desk.askNote();
  desk.notes.files.delete(NOTE);
  await desk.go();
  assert.deepEqual([desk.kept(sent)?.why, desk.kept(sent)?.text, desk.state(sent)[1]], ["gone", TEXT, "not-placed"]);
  assert.equal((await desk.look(sent)).seen, null);
  await assert.rejects(desk.place(sent, "any"), refused("no-place"));
  const other = await new NoteDesk().open(), asked = await other.askNote();
  other.gate.may = no;
  await other.go();
  assert.deepEqual([other.text, other.kept(asked)?.why, other.kept(asked)?.says?.en], [NOW, "refused", "No right"]);
});

test("after a crash in the write and an edit since, nobody claims to know: nothing is written again", { tags: ["agent.once"] }, async () => {
  for (const moment of ["decided", "replaced"] satisfies Moment[]) {
    const desk = await new NoteDesk().open(), sent = await desk.askNote();
    desk.notes.meanwhile = now => { if (now === moment) { desk.device.cut("power"); throw new Error("power"); } };
    await desk.go();
    desk.notes.meanwhile = () => {};
    const written = desk.count();
    desk.notes.outside(NOTE, desk.text.replace("Nobody", "Somebody"));
    await desk.open();
    await desk.pass();
    assert.equal(desk.became(sent)?.why, "unclear");
    assert.equal((await desk.look(sent)).seen, null);
    await assert.rejects(desk.place(sent, "again"), refused("uncertain"));
    assert.equal(desk.count(), written, moment);
  }
});

test("a note that was written although its receipt failed counts as answered, not as kept", { tags: ["agent.once"] }, async () => {
  const desk = await new NoteDesk().open(), sent = await desk.askNote();
  desk.notes.meanwhile = moment => { if (moment === "replaced") desk.device.local.fails = 1; };
  await desk.go();
  assert.deepEqual([desk.text, desk.state(sent), desk.kept(sent)], [DONE, ["answered", null], undefined]);
});

test("one press takes the answer back out of the note and leaves what was typed elsewhere since", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), pane = desk.notes.open(NOTE), sent = await desk.askNote();
  await desk.go();
  desk.type("Nobody", "Somebody");
  const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  assert.equal(pane.text, DONE.replace("Nobody", "Somebody"));
  await desk.soon(undo!(desk.orbit.press()));
  assert.equal(pane.text, NOW.replace("Nobody", "Somebody"));
  assert.equal(await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me)), null);
});

const FEES = "Twelve boats lie in the harbour, and nine of them pay.";
const feesNote = "# Harbour fees\n\n" + FEES + "\n";

test("Undo after a heading edit leaves the heading and the passage, and a second press does nothing", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open();
  desk.notes.files.set(NOTE, feesNote);
  const sent = await desk.askNote("below", FEES), { request } = sent.ask;
  await desk.go();
  const undo = await desk.soon(desk.answering.undoing(request, desk.orbit.me));
  assert.ok(undo);
  desk.notes.outside(NOTE, desk.text.replace("fees", "fees of May"));
  await desk.soon(undo(desk.orbit.press()));
  assert.equal(desk.became(sent)?.state, "undone");
  await assert.rejects(desk.soon(undo(desk.orbit.press())), refused("no-answer"));
  assert.equal(desk.text, feesNote.replace("fees", "fees of May"));
  assert.equal(await desk.soon(desk.answering.undoing(request, desk.orbit.me)), null);
});

const changesAtEnd: readonly (readonly [string, (text: string) => string, string?])[] = [
  ["the passage was too short to keep the same place", text => text, LINE],
  ["the answer was edited", text => text.replace(TEXT, "Nine boats.")],
  ["the answer disappeared", text => text.replace(TEXT, "")],
  ["the answer was copied", text => text + "\n" + TEXT + "\n"],
  ["a matching passage and answer follow a person's edit", text => text.replace(TEXT, "Nine boats.") + "\n" + FEES + "\n\n" + TEXT + "\n"],
  ["the original passage was removed", text => text.replace(FEES + "\n\n", "")],
  ["a heading was removed", text => text.slice(text.indexOf(FEES))],
  ["a paragraph was added before the passage", text => text.replace(FEES, "A new paragraph.\n\n" + FEES)],
];
for (const [what, change, passage = FEES] of changesAtEnd) test(`Undo leaves the note and the placed record alone when a heading changed and ${what}`, { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open();
  desk.notes.files.set(NOTE, feesNote.replace(FEES, passage));
  const sent = await desk.askNote("below", passage), { request } = sent.ask;
  await desk.go();
  const undo = await desk.soon(desk.answering.undoing(request, desk.orbit.me)), revision = desk.became(sent)!.$.revision;
  assert.ok(undo);
  const now = change(desk.text.replace("fees", "fees of May"));
  desk.notes.outside(NOTE, now);
  desk.notes.meanwhile = moment => assert.notEqual(moment, "decided");
  await assert.rejects(desk.soon(undo(desk.orbit.press())), /can no longer identify the exact answer/);
  assert.equal(desk.text, now);
  assert.equal(desk.became(sent)?.state, "placed");
  assert.equal(desk.became(sent)!.$.revision, revision);
  assert.equal(await desk.soon(desk.answering.undoing(request, desk.orbit.me)), null);
});

for (const tracked of [true, false]) test(`Undo at the end of a changed note requires continuity (tracked: ${tracked})`, { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), before = "# Delta\n\nTwelve boats.\n\n" + LINE;
  desk.notes.files.set(NOTE, before);
  if (tracked) desk.notes.open(NOTE);
  const sent = await desk.askNote();
  await desk.go();
  const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  assert.ok(undo);
  if (tracked) desk.type("Twelve boats.", "Two boats.");
  else desk.notes.files.set(NOTE, desk.text.replace("Twelve boats.", "Two boats."));
  if (tracked) {
    await desk.soon(undo(desk.orbit.press()));
    assert.equal(desk.text, before.replace("Twelve boats.", "Two boats."));
  } else {
    const changed = desk.text;
    await assert.rejects(desk.soon(undo(desk.orbit.press())), refused("changed"));
    assert.equal(desk.text, changed);
  }
});

test("an answer that somebody has worked on since stays: a press is refused in words, and Undo is offered no more", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), pane = desk.notes.open(NOTE), sent = await desk.askNote();
  await desk.go();
  const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  desk.type("labels", "red labels");
  await assert.rejects(desk.soon(undo!(desk.orbit.press())), refused("changed"));
  assert.equal(pane.text, DONE.replace("labels", "red labels"));
  assert.equal(await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me)), null);
});

test("in a note that nobody has open, another program's edit elsewhere doesn't keep Undo away; one in the answer does, and says so", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), sent = await desk.askNote(), { files } = desk.notes;
  await desk.go();
  const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  files.set(NOTE, DONE.replace("# Delta", "# Delta, second draft").replace("labels", "red labels"));
  await assert.rejects(desk.soon(undo!(desk.orbit.press())), (error: Error & { says?: { en: string } }) => /can no longer identify the exact answer/.test(error.says!.en));
  assert.ok(files.get(NOTE)!.includes("red labels"));
  files.set(NOTE, DONE.replace("# Delta", "# Delta, second draft"));
  await desk.soon(undo!(desk.orbit.press()));
  assert.equal(files.get(NOTE), NOW.replace("# Delta", "# Delta, second draft"));
});

const TWO = "All of them pay. Nine berth here.\n\n- the ferry\n- the pilot";
const OTHERS: readonly (readonly [string, (text: string) => string])[] = [
  ["shortened to a sentence of its own", text => text.replace("All of them pay. Nine berth here.", "Nine berth here.")],
  ["shortened by its last letter", text => text.replace("Nine berth here.", "Nine berth here")],
  ["a line of its list is gone", text => text.replace("- the ferry\n", "")],
  ["repeated elsewhere", text => text + "\n" + TWO + "\n"],
  ["moved to the end", text => text.replace(TWO + "\n\n", "") + "\n" + TWO + "\n"],
  ["moved before its passage", text => text.replace(TWO + "\n\n", "").replace(LINE, TWO + "\n\n" + LINE)],
];
test("in a note that nobody has open, Undo takes nothing that isn't whole and in its place what the agent wrote", { tags: ["agent.answer-in-note"] }, async () => {
  for (const answer of ["below", "instead"] as const) for (const [what, change] of OTHERS) {
    const desk = await new NoteDesk().open(), { files } = desk.notes, by = desk.orbit.me;
    desk.words = TWO;
    const sent = await desk.askNote(answer), { request } = sent.ask;
    await desk.go();
    if (answer === "instead") await desk.place(sent, (await desk.look(sent)).seen!);
    const undo = await desk.soon(desk.answering.undoing(request, by)), written = files.get(NOTE)!, now = change("Intro.\n\n" + written);
    assert.ok(written.includes(TWO) && now !== written, what);
    files.set(NOTE, now);
    await assert.rejects(desk.soon(undo!(desk.orbit.press())), (error: Error & { says?: { en: string } }) => /can no longer identify the exact answer/.test(error.says?.en ?? String(error)), `${answer}: ${what}`);
    assert.equal(files.get(NOTE), now, `${answer}: ${what}`);
    assert.equal(await desk.soon(desk.answering.undoing(request, by)), null, `${answer}: ${what}`);
  }
});

test("in a note that nobody has open, an answer of one paragraph that somebody has shortened stays", { tags: ["agent.answer-in-note"] }, async () => {
  for (const left of ["Nine berth here.", "All of them pay. Nine berth here"]) {
    const desk = await new NoteDesk().open(), { files } = desk.notes;
    desk.words = "All of them pay. Nine berth here.";
    const sent = await desk.askNote();
    await desk.go();
    const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me)), now = files.get(NOTE)!.replace(desk.words, left);
    files.set(NOTE, now);
    await assert.rejects(desk.soon(undo!(desk.orbit.press())), refused("changed"));
    assert.equal(files.get(NOTE), now);
  }
});

test("in a note that nobody has open, Undo takes a whole answer of several blocks back although its neighbours were edited", { tags: ["agent.answer-in-note"] }, async () => {
  for (const change of [(text: string) => text.replace("Nobody", "Somebody"), (text: string) => "Intro.\n\n" + text.replace("# Delta", "# Gamma"), (text: string) => text.replace(LINE, "The limit is 31 days.")]) {
    const desk = await new NoteDesk().open(), { files } = desk.notes;
    desk.words = TWO;
    const sent = await desk.askNote();
    await desk.go();
    files.set(NOTE, change(files.get(NOTE)!));
    const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
    await desk.soon(undo!(desk.orbit.press()));
    assert.equal(files.get(NOTE), change(NOW));
  }
});
