import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, type Piece } from "../../../src/modules/agent/compare.ts";

const marked = (pieces: readonly Piece[]) => pieces.filter(({ differs }) => differs).map(({ text }) => text), whole = (pieces: readonly Piece[]) => pieces.map(({ text }) => text).join("");
const marks = (before: string, after: string) => { const { goes, comes, alike } = compare(before, after); return [marked(goes), marked(comes), alike]; };

test("whole words are marked, in Chinese only the signs that differ", { tags: ["agent.answer-in-note"] }, () => {
  assert.deepEqual(marks("Nine of them have paid.", "Ten of them have paid."), [["Nine"], ["Ten"], "partly"]);
  assert.deepEqual(marks("All who paid may stay here.", "All who pays may stay here."), [["paid"], ["pays"], "partly"]);
  assert.deepEqual(marks("One cat sleeps there.", "One cats sleeps there."), [["cat"], ["cats"], "partly"]);
  assert.deepEqual(marks("港口里停着十二条船，其中九条已经交了停泊费，其余三条下个月再交。", "港口里停着十三条船，其中九条已经交了停泊费，其余三条明年再交。"), [["二", "下个月"], ["三", "明年"], "partly"]);
  assert.deepEqual(marks("The flag 😀 stands there.", "The flag 😁 stands there."), [["😀"], ["😁"], "partly"]);
});

test("a scrap between two changes counts to them, but no mark reaches into the next line", { tags: ["agent.answer-in-note"] }, () => {
  assert.deepEqual(marks("Send the bill to Jon of Sales before the end of May.", "Send the bill to Ann of Legal before the end of May."), [["Jon of Sales"], ["Ann of Legal"], "partly"]);
  assert.deepEqual(marks("- one boat\n- two boats\n- the harbour stays open", "- 1 boat\n- 2 boats\n- the harbour stays open"), [["one", "two"], ["1", "2"], "partly"]);
});

test("what a drawn text hides is marked like all else", { tags: ["agent.answer-in-note"] }, () => {
  const line = "Twelve boats lie in the harbour.";
  for (const more of [" %% Ask Jon first. %%", " ^fees", ' <span title="x">*</span>', "  "]) assert.deepEqual([marked(compare(line + more, line).goes).join("").trim(), marked(compare(line + more, line).comes)], [more.trim(), []]);
  assert.deepEqual(marks("See [the list](Fees.md) for all of it.", "See [the list](Dues.md) for all of it."), [["Fees"], ["Dues"], "partly"]);
});

test("texts with little in common carry no marks, and equal ones say so", { tags: ["agent.answer-in-note"] }, () => {
  assert.deepEqual(marks("Twelve boats lie in the harbour, and nine of them pay.", "Ask the office for the list of May."), [[], [], "hardly"]);
  assert.deepEqual(marks("Nine pay.", "Nine pay."), [[], [], "same"]);
  assert.deepEqual(marks("Nine boats pay.", "Nine boats pay. " + "The others were asked in May and have not answered yet. ".repeat(4).trim())[2], "partly");
});

test("whatever the two texts are, both are shown to the last sign", { tags: ["agent.answer-in-note"] }, () => {
  const signs = ["a", "bc", " ", "\n", "中", "文", "😀", "😁", "%%", "é", "，", "\n\n", "👩‍👩‍👧", "ไทย"];
  let seed = 7;
  const below = (most: number): number => (seed = (seed * 48_271) % 2_147_483_647) % most, text = (): string => Array.from({ length: below(24) }, () => signs[below(signs.length)]).join("");
  for (let i = 0; i < 4_000; i++) {
    const before = text(), after = i % 2 ? text() : before.slice(0, below(before.length + 1)).toWellFormed() + text(), { goes, comes } = compare(before, after);
    assert.deepEqual([whole(goes), whole(comes)], [before, after]);
    assert.ok([...goes, ...comes].every(({ text }) => text.isWellFormed()), JSON.stringify([before, after]));
    const same = (pieces: readonly Piece[]) => whole(pieces.filter(({ differs }) => !differs));
    if (compare(before, after).alike === "partly") assert.equal(same(goes), same(comes));
  }
});
