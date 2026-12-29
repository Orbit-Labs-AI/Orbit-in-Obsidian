import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryPages } from "../docmodel/pages.ts";
import { refused } from "./desk.ts";
import { NOTE, NOW, NoteDesk } from "./note-desk.ts";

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

test("an answer that ends inside an open code block is never written: the note stays, and all of the text is kept and offered, also after a press", { tags: ["agent.answer-in-note"] }, async () => {
  for (const how of ["below", "instead"] as const) for (const isWhole of [false, true]) {
    const desk = await new NoteDesk().open();
    desk.words = OPEN;
    if (!isWhole) desk.program.work = async handoff => { desk.begin(handoff).say(OPEN); return "cut"; };
    const sent = await desk.askNote(how);
    await desk.go();
    for (let press = 0; press < 2; press++) {
      const { seen, text } = await desk.look(sent);
      assert.equal(text, OPEN);
      await assert.rejects(desk.place(sent, seen!), refused("unplaced"));
      const kept = desk.kept(sent);
      assert.deepEqual([desk.text, kept?.state, kept?.text, kept?.whole, kept?.says?.en], [NOW, "kept", OPEN, isWhole, "The text would break the note."]);
    }
  }
});
