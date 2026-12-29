import assert from "node:assert/strict";
import { test } from "node:test";
import { createComment, resolveThread, threads } from "../../../src/contracts/comment.ts";
import { A, B, side, TEAM } from "./side-stand.ts";

const SEARCH = ".orbit-page-find input";

test("a word of another note is found in three steps, and an empty list says what hides it", { tags: ["comment.find", "comment.all-threads"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), b = await h.keyOf(B), fee = await h.say(a, "Is 40 right?"), done = await h.say(a, "Is the fee paid?"), tide = await h.say(b, "Six or half past?", "The fee is due then");
  await h.world.finish(h.me.call(resolveThread, { thread: done }, { expect: h.me.get(threads, done)!.$.revision }));
  await h.go(A);
  const view = await h.open();
  assert.deepEqual(view.rows(), [fee]);
  await view.type(SEARCH, "fee");
  assert.deepEqual(view.rows(), []);
  assert.match(view.text(), /No thread fits/);
  assert.match(view.text(), /Resolved ones too: 1/);
  assert.match(view.text(), /In all notes and items: 1/);
  await view.press("In all notes and items: 1");
  assert.deepEqual([view.title(), view.rows()], ["All comments", [tide]]);
  assert.match(view.text(), /Tide/, "under the name of its note");
  await view.press("This note");
  assert.deepEqual([view.title(), view.rows()], ["Harbour", []]);
  await view.press("Resolved ones too: 1");
  assert.deepEqual(view.rows(), [done]);
  assert.match(view.text(), /All, “fee”/, "what is in effect stands in one sentence");
  await view.press("Clear the filter");
  assert.deepEqual(view.rows(), [fee]);
});

test("what was chosen stays with the view, and a thread opened from everywhere leads back to everywhere", { tags: ["comment.find", "comment.side-view"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), b = await h.keyOf(B), fee = await h.say(a, "Is 40 right?"), tide = await h.say(b, "Six or half past?");
  await h.go(A);
  const first = await h.open({ where: "everywhere" });
  await first.type(SEARCH, "half");
  assert.deepEqual(first.rows(), [tide]);
  const { kept } = first;
  await first.close();
  const again = await h.open(kept.at(-1));
  assert.deepEqual([again.title(), again.rows()], ["All comments", [tide]]);
  again.row(tide).click();
  await h.settle();
  assert.equal(again.title(), "Tide");
  assert.equal(h.activeNote.peek()?.path, B, "its note stands beside it");
  await again.press("All threads");
  assert.deepEqual([again.title(), again.rows()], ["All comments", [tide]]);
  await again.press("Clear the filter");
  assert.deepEqual(new Set(again.rows()), new Set([fee, tide]));
});

test("many threads come fifty at a time", { tags: ["comment.all-threads"] }, async t => {
  const h = await side(t), a = await h.keyOf(A);
  for (let at = 0; at < 120; at += 1) await h.world.finish(h.me.call(createComment, { on: { item: a }, text: `Question ${at}` }));
  await h.go(A);
  const view = await h.open({ where: "everywhere" });
  assert.match(view.text(), /The first 50 of 120/);
  await view.press("Show more");
  assert.match(view.text(), /The first 100 of 120/);
  await view.press("Show more");
  assert.doesNotMatch(view.text(), /The first/);
  await view.press("This note");
  assert.doesNotMatch(view.text(), /The first/, "of one note all are there");
});

test("whoever works alone is asked for no member, and a team can choose one", { tags: ["comment.find"] }, async t => {
  const alone = await side(t), a = await alone.keyOf(A);
  await alone.say(a, "Is 40 right?");
  await alone.go(A);
  const view = await alone.open({ person: "lin" });
  assert.equal(view.rows().length, 1, "a member chosen in a team counts for nothing here");
  await view.press("More");
  const slip = alone.dom.win.document.body.textContent!;
  assert.match(slip, /With agents/);
  assert.doesNotMatch(slip, /Member/);

  const h = await side(t, TEAM);
  await h.share("");
  const page = await h.keyOf(A), mine = await h.say(page, "Is 40 right?"), lin = await h.lin(), { thread: hers } = await lin.call(createComment, { on: { item: page }, text: "Who keeps this page?" });
  await lin.meet();
  await h.go(A);
  const together = await h.open();
  assert.deepEqual(new Set(together.rows()), new Set([mine, hers]));
  assert.match(together.row(hers).textContent!, /Lin Qiao/);
  await together.press("More");
  assert.match(h.dom.win.document.body.textContent!, /Member/);
  const { kept } = together;
  await together.close();
  const withHer = await h.open({ ...kept.at(-1) as object, person: "lin" });
  assert.deepEqual(withHer.rows(), [hers]);
  assert.match(withHer.text(), /With Lin Qiao/);
  assert.doesNotMatch(withHer.text(), /\blin\b/, "an ID is no name");
  await withHer.press("Clear the filter");
  assert.deepEqual(new Set(withHer.rows()), new Set([mine, hers]));
});

test("the threads of a deleted note are found everywhere and say so", { tags: ["comment.follow-note", "comment.all-threads"] }, async t => {
  const h = await side(t), b = await h.keyOf(B), tide = await h.say(b, "Six or half past?");
  h.services.files.remove(B);
  h.services.files.flush();
  await h.settle();
  await h.go(A);
  const view = await h.open({ where: "everywhere" });
  assert.deepEqual(view.rows(), [tide]);
  assert.match(view.text(), /deleted, can still be read/);
  view.row(tide).click();
  await h.settle();
  assert.equal(view.entries().length, 1);
  assert.equal(h.write.here.length, 0, "nobody answers there any more");
});

test("a press while the search is open reaches what it was meant for: the page moves only after it", { tags: ["comment.find"] }, async t => {
  const h = await side(t), a = await h.keyOf(A);
  await h.say(a, "Is 40 right?");
  await h.go(A);
  const view = await h.open(), { win } = h.dom, top = view.el.querySelector<HTMLElement>(".orbit-page-top")!, input = view.el.querySelector<HTMLInputElement>(SEARCH)!;
  const leave = (to: HTMLElement) => { to.focus(); input.dispatchEvent(new win.FocusEvent("focusout", { bubbles: true, relatedTarget: to })); };
  await view.key(view.row(view.rows()[0]!), "/");
  assert.equal(top.hasAttribute("data-finding"), true);
  win.dispatchEvent(new win.Event("pointerdown"));
  leave(view.row(view.rows()[0]!));
  assert.equal(top.hasAttribute("data-finding"), true, "nothing moves under the pointer");
  win.dispatchEvent(new win.Event("pointerup"));
  await h.settle();
  assert.equal(top.hasAttribute("data-finding"), false);
  await view.key(view.row(view.rows()[0]!), "/");
  leave(view.row(view.rows()[0]!));
  assert.equal(top.hasAttribute("data-finding"), false, "by keyboard it closes at once");
});
