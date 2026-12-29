import assert from "node:assert/strict";
import test from "node:test";
import { checkForget } from "../../../src/contracts/memory.ts";
import { reviewForget } from "../../../src/modules/memory/page/actions.ts";
import { batches, fromSelection, inItem, recentlyRemembered, sumUp, timeline } from "../../../src/modules/memory/page/presentation.ts";
import { desk } from "./fixture.ts";

test("Remember this keeps the exact quote and a long selection without splitting the last character", () => {
  const words = "京".repeat(299) + "🌊" + "岸".repeat(101);
  const selected = fromSelection("task:some", "Tide", words);
  assert.equal(selected.text, "京".repeat(299));
  assert.equal(selected.details, words);
  assert.equal(selected.sources?.[0]?.words, words.slice(0, 400));
  assert.equal(fromSelection("comment:one", "Question", "Short").details, undefined);
});

test("Task sources and project subjects lead back to the same entry; a summary draft names its basis", async t => {
  const here = await desk();
  t.after(() => here.close());
  const entry = await here.write({ text: "Approve the proof", sources: [{ at: "task:proof", title: "Printer" }] });
  const row = here.row(entry)!;
  assert.ok(inItem(row, "task:proof"));
  assert.ok(inItem({ ...row, about: ["project:atlas"] }, "project:atlas"));
  assert.ok(!inItem(row, "project:atlas"));
  const draft = sumUp("Atlas", [entry], "en");
  assert.equal(draft.about?.[0]?.on.to, "item");
  assert.match(draft.words!, /open/);
  assert.match(draft.words!, /sources/);
});

test("A timeline includes both ends; the agent line belongs only to its author, run and private copy", async t => {
  const here = await desk();
  t.after(() => here.close());
  const entry = await here.write("On leave");
  const row = here.row(entry)!, shown = await here.read(entry);
  const months = timeline([{ ...shown, since: "2026-12-01", until: "2027-01-08" }]);
  assert.deepEqual(months.map(one => one.month), ["2027-01", "2026-12"]);
  const made = { ...row.$.made, by: { person: "ada", agent: { id: "alphaino", session: "run:one" } } };
  const own = { ...row, $: { ...row.$, made } };
  assert.ok(recentlyRemembered(own, "ada", "run:one"));
  assert.ok(!recentlyRemembered(own, "ada", "run:two"));
  assert.ok(!recentlyRemembered(own, "lin", "run:one"));
  assert.ok(!recentlyRemembered({ ...own, $: { ...own.$, private: false } }, "ada", "run:one"));
});

test("Forget keeps the exact revisions and separates the private summaries from shared entries", async t => {
  const here = await desk();
  t.after(() => here.close());
  const a = await here.write("A"), b = await here.write({ text: "B", sources: [{ at: a, title: "A" }] });
  const { out } = await here.call(checkForget, { entries: [a] });
  const groups = batches(out.goes.map(one => ({ ...one, shared: one.entry === a })));
  assert.deepEqual(groups.map(group => group.entries), [[b], [a]]);
  assert.deepEqual(groups.map(group => group.expect), [here.revision(b), here.revision(a)]);
});

test("Private forget previews dependent summaries first, rejects a stale approval and prompts for hidden details", async t => {
  const here = await desk();
  t.after(() => here.close());
  const original = await here.write("Invoice");
  const summary = await here.write({ text: "Total", sources: [{ at: original, title: "Invoice" }] });
  const review = (entry: typeof original) => here.world.finish(reviewForget(here.me, [{ entry, revision: here.row(entry)!.$.revision }], () => {}));
  const dialog = await review(original);
  assert.ok(dialog);
  assert.deepEqual(dialog.items, ["Total", "Invoice"]);
  assert.ok(here.row(original) && here.row(summary));
  await here.correct(summary, { text: "Revised total" });
  await assert.rejects(here.world.finish(dialog.act.onPress()), { code: "changed" });
  assert.ok(here.row(original) && here.row(summary));
  const next = await review(original);
  assert.ok(next);
  await here.world.finish(next.act.onPress());
  assert.ok(!here.row(original) && !here.row(summary));
  const detailed = await here.write({ text: "Terms", details: "Do not erase without reviewing." });
  assert.ok(await review(detailed));
  assert.ok(here.row(detailed));
});

test("An explicitly chosen private sentence without dependencies still has one-press Undo and no Git warning", async t => {
  const here = await desk();
  t.after(() => here.close());
  const entry = await here.write("Single entry");
  const undo: string[] = [];
  const result = await here.world.finish(reviewForget(here.me, [{ entry, revision: here.row(entry)!.$.revision }], (_text, act, detail) => {
    assert.equal(detail, undefined);
    if (act) undo.push(act);
  }));
  assert.equal(result, undefined);
  assert.ok(!here.row(entry));
  assert.equal(undo.length, 1);
  await here.undo(undo[0]!);
  assert.equal(here.row(entry)?.text, "Single entry");
});
