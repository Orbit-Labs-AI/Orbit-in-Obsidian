import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryPages } from "../docmodel/pages.ts";
import { refused } from "./desk.ts";
import { LINE, NOTE, NOW, NoteDesk } from "./note-desk.ts";

const around = (words: string) => `# Fees\n\n${words}\n\nEnd.\n`;
const OPEN = "The fees:\n\n```js\nconst boats = 12;\nconst pay = ";

test("what takes the place of a passage is written sign by sign as it was shown, with the number at its start", { tags: ["agent.answer-in-note"] }, async () => {
  for (const [was, given] of [["2. Boats pay", "10 boats pay"], ["- Boats pay", "10 boats pay"], ["Boats pay", "10 boats pay"], ["3. Boats pay", "2026 was a good year"], ["2. Boats pay", "7. Ten boats pay"], ["2) Boats pay", "10) boats pay"]] as const) {
    const notes = new MemoryPages();
    notes.files.set(NOTE, around(was));
    const desk = await new NoteDesk(notes).open();
    desk.words = given;
    const sent = await desk.askNote("instead", was);
    await desk.go();
    const { now, text, seen } = await desk.look(sent);
    assert.deepEqual([now, text, desk.text], [was, given, around(was)]);
    await desk.place(sent, seen!);
    assert.equal(desk.text, around(given));
  }
});

const unfinished: readonly [string, string, string][] = [
  ["code", OPEN, "\n```"],
  ["indented tilde fence", "First:\n\n  ~~~~~ts\n  const fee = 3;\n", "  ~~~~~"],
  ["formula", "Total:\n\n$$\nx + y", "\n$$"],
  ["comment", "First.\n\n%%\nHidden.", "\n%%"],
  ["HTML comment", "First.\n\n<!--\nHidden.", "\n-->"],
];
for (const [name, raw, end] of unfinished) test(`the ${name} closing line is previewed and inserted once without changing the model text`, { tags: ["agent.answer-in-note"] }, async () => {
  for (const how of ["below", "instead"] as const) for (const whole of [false, true]) {
    const desk = await new NoteDesk().open();
    desk.words = raw;
    if (!whole) desk.program.work = async handoff => { desk.begin(handoff).say(raw); return "cut"; };
    const sent = await desk.askNote(how);
    await desk.go();
    const { seen, text } = await desk.look(sent);
    assert.deepEqual([text, desk.kept(sent)?.text, desk.kept(sent)?.whole, desk.text], [raw + end, raw, whole, NOW]);
    assert.ok(seen);
    await desk.place(sent, seen);
    assert.equal(desk.text, NOW.replace(LINE, () => (how === "below" ? LINE + "\n\n" : "") + text));
    await assert.rejects(desk.place(sent, seen), refused("no-answer"));
    const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
    assert.ok(undo);
    await desk.soon(undo(desk.orbit.press()));
    assert.equal(desk.text, NOW);
  }
});

for (const raw of ["<pre>Open", "First. ^same\n\nSecond. ^same\n\n```js\nfoo"]) test(`an unsafe answer offers Copy without Insert: ${raw.slice(0, 5)}`, { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open();
  desk.words = raw;
  const sent = await desk.askNote();
  await desk.go();
  const view = await desk.look(sent);
  assert.equal(view.seen, null);
  assert.match(view.says?.en ?? "", /copy/i);
  assert.equal(desk.kept(sent)?.text, desk.words);
  assert.equal(desk.text, NOW);
});
