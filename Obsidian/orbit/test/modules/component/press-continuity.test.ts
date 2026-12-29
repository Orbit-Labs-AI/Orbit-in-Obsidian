import assert from "node:assert/strict";
import { test } from "node:test";
import { blockDrafts, dropDraft, keepDraft } from "../../../src/contracts/component.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import { bench, count, hands, LINE, PAGE, publish, published, row, TEXT } from "./press-desk.ts";

const next = { Species: "Sandpiper", Count: "3" };
const swapped = TEXT.replace("| Species | Count |", "| Count | Species |").replace("| Godwit | 1 |", "| 1 | Godwit |");

test("a second drawing's newer words survive submitting the first drawing of the same form", async () => {
  const one = await bench(), first = await one.form(), table = one.aim();
  await one.type(first);
  const second = await one.form();
  await one.type(second, next);
  assert.ok(one.left.some(([word]) => word === next.Species));
  await one.submit(first, table);
  await one.reopen();
  assert.ok(one.left.some(([word]) => word === next.Species));
  assert.equal(count(one.file, next.Species), 0);
  assert.ok(count(one.file) <= 1);
});

test("changing only a form's purpose while the app is closed offers its words without filling either form", async () => {
  const one = await bench();
  await one.type(await one.form());
  one.pages.files.set(PAGE, TEXT.replace("form: Seen", "form: Planned"));
  await one.reopen();
  const changed = await one.form(), unchanged = await one.form(1);
  assert.equal(changed.draft.values.Species, undefined);
  assert.equal(unchanged.draft.values.Species, undefined);
  assert.equal(changed.draft.lost?.values.Species, row.Species);
});

test("an agent cannot see, replace or dismiss a person's device draft even if it knows the key", async () => {
  const one = await bench(), form = await one.form();
  await one.type(form);
  const agent = one.agent, view = one.orbit.stay(agent, agent.signal);
  const draft = form.id;
  assert.equal(one.orbit.me.get(blockDrafts, draft)?.values.Species, row.Species);
  assert.equal(view.get(blockDrafts, draft)?.values.Species, undefined);
  assert.equal([...view.all(blockDrafts)].length, 0);
  await assert.rejects(one.world.finish(agent.call(keepDraft, { ...form.spot, draft, values: next, sent: null })), Refusal);
  await assert.rejects(one.world.finish(agent.call(dropDraft, { draft })), Refusal);
  await one.reopen();
  assert.equal((await one.form()).draft.values.Species, row.Species);
});

test("a block changed during the person's look cannot publish the obsolete act", async () => {
  const one = await bench(), presses = await one.ready(), words = "Send the count";
  let current = true;
  const outcome = await one.world.finish(presses.press(one.act(publish, { words }), one.press(), null, hands({
    stands: async () => current,
    look: async () => { current = false; return true; },
  })));
  assert.equal(current, false);
  assert.equal(published.includes(words), false);
  assert.equal(outcome.done, false);
});

test("a second device can submit after swapping the columns without taking the first device's draft", async () => {
  const first = await bench(), presses = await first.ready(), form = await first.form(), table = first.aim();
  await first.type(form);
  const second = await bench(swapped), fresh = await second.form();
  assert.equal(fresh.draft.values.Species, undefined);
  assert.ok((await second.submit(fresh, second.aim(), next)).done);
  assert.equal(count(second.file, "| 3 | Sandpiper |"), 1);
  first.pages.files.set(PAGE, second.file);
  const result = await first.world.finish(first.send(presses, form, table));
  assert.equal(result.done, false);
  assert.equal(first.file, second.file);
  await first.reopen();
  assert.deepEqual(first.left, [[row.Species, "typing"]]);
});

test("after a stop before the file write, changed columns keep the words and allow a fresh attempt", async () => {
  const one = await bench(), form = await one.form(), presses = await one.ready();
  await one.type(form);
  one.dies("decided");
  void one.send(presses, form, one.aim());
  await one.world.run();
  assert.deepEqual(one.left, [[row.Species, "sent"]]);
  assert.equal(count(one.file), 0);
  one.pages.files.set(PAGE, swapped);
  await one.reopen();
  assert.equal(one.file, swapped);
  assert.deepEqual(one.left, [[row.Species, "typing"]]);
  one.pages.files.set(PAGE, TEXT);
  await one.reopen();
  const restored = await one.form();
  assert.equal(restored.draft.values.Species, row.Species);
  assert.ok((await one.submit(restored, one.aim())).done);
  assert.equal(count(one.file), 1);
});

test("ending after replacement and then renaming columns never adds a second row or declares the first unsent", async () => {
  const one = await bench(), form = await one.form(), presses = await one.ready();
  await one.type(form);
  one.dies("replaced");
  void one.send(presses, form, one.aim());
  await one.world.run();
  assert.deepEqual(one.left, [[row.Species, "sent"]]);
  assert.equal(count(one.file), 1);
  const edited = one.file.replace("| Species | Count |", "| Bird | Number |");
  one.pages.files.set(PAGE, edited);
  await one.reopen();
  await one.fileChanged(PAGE);
  await one.reopen();
  assert.equal(one.file, edited);
  assert.ok(!one.left.some(([, state]) => state === "typing"));
});

test("an editor-only row lost on restart is recovered once, even if another note save happened first", async () => {
  const one = await bench();
  one.pages.open(PAGE);
  const form = await one.form();
  await one.type(form);
  const result = await one.submit(form, one.aim());
  assert.ok(!result.done && result.why === "pending");
  assert.equal(count(one.now()), 1);
  assert.equal(count(one.file), 0);
  one.pages.files.set(PAGE, TEXT + "\nNew field notes.\n");
  await one.reopen();
  assert.ok(one.file.endsWith("New field notes.\n"));
  assert.ok(count(one.file) === 1 || one.left.some(([word]) => word === row.Species));
  await one.fileChanged(PAGE);
  assert.ok(count(one.file, LINE) <= 1);
});
