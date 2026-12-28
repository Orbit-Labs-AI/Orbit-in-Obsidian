import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("adding Ann's reaction cannot decide between Ben's two offline reactions", async () => {
  const a = await open(1), b = await open(2, { person: "ben" }), phone = await open(3, { person: "ben" });
  const { out: { id } } = await a.post("discuss");
  await b.receive(a.files());
  await phone.receive(a.files());
  await b.react(id, "agree");
  await phone.react(id, "disagree");
  await a.receive([...b.files(), ...phone.files()]);
  assert.equal(a.commentConflicts(id).length, 1);
  const mine = await a.react(id, "noted");
  const changed = await a.changedPaths(mine.act!);
  assert.equal(a.commentConflicts(id).length, 1, "Ann's act changed " + changed.join(", "));
});
