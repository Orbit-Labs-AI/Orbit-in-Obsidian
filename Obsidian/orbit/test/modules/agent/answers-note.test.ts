import assert from "node:assert/strict";
import { test } from "node:test";
import { requestsOn } from "../../../src/contracts/agent.ts";
import { docmodelModule, getBlocks } from "../../../src/contracts/docmodel.ts";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import type { AnswerPlace, NewRequest } from "../../../src/contracts/mention.ts";
import type { Module } from "../../../src/kernel/index.ts";
import { MemoryPages, type Moment } from "../docmodel/pages.ts";
import { Desk, no, refused, TEXT } from "./desk.ts";

const NOTE = "Projects/Delta.md";
const LINE = "The limit is 30 days.";
const NOW = "# Delta\n\n" + LINE + "\n\nNobody has paid yet.\n";
const DONE = NOW.replace(LINE, LINE + "\n\n" + TEXT);
const modules: readonly Module[] = [
  { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
];

class NoteDesk extends Desk {
  readonly notes: MemoryPages;
  readonly #writes = Promise.withResolvers<void>();
  words = TEXT;
  constructor(notes = new MemoryPages()) {
    super({ notes, more: modules });
    this.notes = notes;
    if (!notes.files.size) notes.files.set(NOTE, NOW);
    this.program.work = async handoff => {
      const draft = this.begin(handoff);
      draft.say(this.words);
      await this.#writes.promise;
      return this.end(draft);
    };
  }
  get text() { return this.notes.panes(NOTE)[0]?.text ?? this.notes.files.get(NOTE)!; }
  async askNote(answer: AnswerPlace = "below", words = LINE): Promise<NewRequest> {
    const { out: { file } } = await this.soon(this.orbit.me.call(ensureFile, { path: NOTE }));
    const { out } = await this.soon(this.orbit.me.call(getBlocks, { file })), block = out.blocks.find(({ text }) => text.includes(words))!;
    const sent = await this.send(this.request({ answer, about: [{ on: { to: "place", place: file + block.at }, seen: out.version, words, why: "here" }] }));
    await this.pass();
    return sent;
  }
  async go() { this.#writes.resolve(); await this.pass(); }
  type(was: string, now: string) { const pane = this.notes.panes(NOTE)[0]!, from = pane.text.indexOf(was); pane.type({ from, to: from + was.length, insert: now }); }
  count() { return this.text.split(TEXT).length - 1; }
}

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

test("a change elsewhere, also from another device, doesn't stand in the way", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open(), sent = await desk.askNote();
  desk.notes.outside(NOTE, NOW.replace("Nobody has", "They have"));
  await desk.go();
  assert.deepEqual([desk.text, desk.state(sent)[0]], [DONE.replace("Nobody has", "They have"), "answered"]);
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

test("a crash at any moment of the write leaves the answer once or not at all, and the click after it never doubles it", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const outcomes = new Set<string>();
  for (let left = 0; left < 60; left++) {
    const desk = await new NoteDesk().open(), sent = await desk.askNote();
    desk.device.fuse.left = left;
    await desk.go();
    if (!desk.device.fuse.dead) { outcomes.add("done"); break; }
    desk.device.cut("power");
    await desk.open();
    await desk.pass();
    const before = desk.count(), kept = desk.kept(sent);
    assert.ok(before <= 1);
    if (before) assert.equal(kept, undefined, `after ${left}`);
    if (kept) {
      assert.equal(kept.state, "kept");
      await desk.place(sent, (await desk.look(sent)).seen!);
      assert.equal(desk.count(), 1, `after ${left}`);
    }
    outcomes.add(before ? "written" : kept ? "kept" : "nothing");
  }
  assert.deepEqual([...outcomes].sort(), ["done", "kept", "nothing", "written"]);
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
    const { seen, why } = await desk.look(sent);
    if (seen) await desk.place(sent, seen).catch(error => assert.ok(refused("uncertain")(error), String(error)));
    assert.ok(desk.count() <= 1, moment);
    if (written) assert.equal(why, "unclear");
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
  await assert.rejects(desk.soon(undo!(desk.orbit.press())), (error: Error & { says?: { en: string } }) => /changed after it was written/.test(error.says!.en));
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
    await assert.rejects(desk.soon(undo!(desk.orbit.press())), (error: Error & { says?: { en: string } }) => /changed after it was written/.test(error.says?.en ?? String(error)), `${answer}: ${what}`);
    assert.equal(files.get(NOTE), now, `${answer}: ${what}`);
    assert.equal(await desk.soon(desk.answering.undoing(request, by)), null, `${answer}: ${what}`);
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
