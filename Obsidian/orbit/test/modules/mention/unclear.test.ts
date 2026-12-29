import assert from "node:assert/strict";
import { test } from "node:test";
import { checkNotes, type NoteRepair } from "../../../src/contracts/lint.ts";
import { meantKey, type Address } from "../../../src/contracts/mention.ts";
import { Names, type Look } from "../../../src/modules/mention/names.ts";
import type { Eye } from "../../../src/kernel/index.ts";
import { unclearFindings, unclearLintCode } from "../../../src/modules/mention/unclear.ts";

const ada: Address = { to: "person", person: "ada" };
const bob1: Address = { to: "person", person: "bob1" };
const bob2: Address = { to: "person", person: "bob2" };
const bot1: Address = { to: "agent", person: "ada", agent: "bot1" };
const bot2: Address = { to: "agent", person: "ada", agent: "bot2" };

function applyRepair(text: string, repair: NoteRepair): string {
  assert.ok("changes" in repair);
  let out = text;
  for (const change of [...repair.changes].sort((a, b) => b.from - a.from)) {
    out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  }
  return out;
}

const look: Look = {
  place: () => null,
  is(target) {
    if (target.to === "file" && target.file === "file:deleted") return "gone";
    if (target.to === "item" && target.item === "task:unsynced") return "coming";
    return "unknown";
  },
};

test("unclear flags several, unknown, gone, coming and broken in notes, comments and tasks with working repairs", { tags: ["mention.unclear"] }, async () => {
  const roster = new Names([
    { address: ada, names: ["Ada"] },
    { address: bob1, names: ["Bob", "BobOne"] },
    { address: bob2, names: ["Bob", "BobTwo"] },
    { address: bot1, names: ["Helper"] },
  ], true);

  const note = [
    "Ask @Bob and @Adda.",
    "[Old note](obsidian://orbit?file=file:deleted)",
    "[Pending task](obsidian://orbit?task=unsynced)",
    "[Bad link](obsidian://orbit?file=bad!id)",
  ].join("\n");

  const found = unclearFindings(note, roster, look);
  assert.equal(found.length, 5);
  assert.equal(found.every(one => one.rule === "mention.unclear"), true);
  assert.match(found[0]!.says.en, /several/i);
  assert.ok(found[0]!.repairs && found[0]!.repairs.length === 2);
  const fixedBob = applyRepair(note, found[0]!.repairs[0]!);
  assert.equal(unclearFindings(fixedBob, roster, look).length, 4);

  assert.match(found[1]!.says.en, /Unknown target/i);
  assert.ok(found[1]!.repairs && found[1]!.repairs.some(r => "changes" in r && r.changes[0]!.insert === "@Ada"));

  assert.equal(found[2]!.level, "wrong");
  assert.match(found[2]!.says.en, /deleted/i);
  assert.ok(found[2]!.repairs && "changes" in found[2]!.repairs[0]! && found[2]!.repairs[0]!.changes[0]!.insert === "Old note");

  assert.match(found[3]!.says.en, /Not on this device|not on this device/i);

  assert.equal(found[4]!.level, "wrong");
  assert.match(found[4]!.says.en, /broken/i);
  assert.ok(found[4]!.repairs && "changes" in found[4]!.repairs[0]! && found[4]!.repairs[0]!.changes[0]!.insert === "Bad link");

  const meant = { [meantKey("@Bob", bob1)]: bob1 };
  const rules = unclearLintCode(() => roster, () => look);
  const eye = { get: () => ({ names: meant }) } as unknown as Eye;
  const text = "Check @Bob", task = "task:harbour";
  assert.equal(checkNotes.input.check({ text, task }).ok, true);
  assert.deepEqual(await rules.check({ path: null, text, task }, eye), []);
  assert.equal((await rules.check({ path: null, text }, eye)).length, 1);
});

test("unclear hides colleagues in solo workspace and flags only own ambiguous agents or broken links", { tags: ["mention.unclear"] }, () => {
  const solo = new Names([
    { address: bot1, names: ["Echo"] },
    { address: bot2, names: ["Echo"] },
  ], false);

  assert.deepEqual(unclearFindings("Notes for @stranger and @Ada", solo, look), []);
  const both = unclearFindings("Ask @Echo about [Old](obsidian://orbit?file=file:deleted)", solo, look);
  assert.equal(both.length, 2);
  assert.match(both[0]!.says.en, /several/i);
  assert.equal(both[0]!.repairs?.length, 2);
  const fixed = applyRepair("Ask @Echo", both[0]!.repairs![0]!);
  assert.equal(unclearFindings(fixed, solo, look).length, 0);
});
