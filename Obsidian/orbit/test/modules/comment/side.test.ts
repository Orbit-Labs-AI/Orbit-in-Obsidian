import assert from "node:assert/strict";
import { test } from "node:test";
import { comments, createComment, deleteThread, draftOf, openList, openNew, openThread, reactTo, replyTo, resolveThread, threads } from "../../../src/contracts/comment.ts";
import { transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { setDraft } from "../../../src/contracts/editor.ts";
import { asking, type Asker, type AskingBox } from "../../../src/contracts/mention.ts";
import { contract, give, implement } from "../../../src/kernel/index.ts";
import { asWritten, mount, sentence } from "../../../src/ui/index.ts";
import { proofSeat } from "../task/fixture.ts";
import { A, B, C, reactionButton, side, TEAM, TEXTS } from "./side-stand.ts";

test("a Git check in a personal workspace never sends the reader to the device list", { tags: ["comment.side-view"] }, async t => {
  const h = await side(t, { withGuard: true });
  await h.go(A);
  const thread = await h.say(await h.keyOf(A), "Remember the tide.");
  const list = await h.open();
  let guard: Guard | undefined;
  const stop = h.me.items(transferGuard, items => { guard = items[0]?.code; });
  await h.settle();
  stop();
  assert.ok(guard);
  guard.ignoresChanged(() => null);
  await h.settle();
  const pending = list.text();
  h.dom.clock.pass(1000);
  await h.settle();
  assert.match(list.text(), /Orbit can't tell yet which note this is/);
  assert.doesNotMatch(list.text(), /Show the devices|No comments|\b0\b/);
  guard.ignoresChanged(() => false);
  await h.settle();
  assert.deepEqual(list.rows(), [thread]);
  await list.close();
  assert.doesNotMatch(pending, /Show the devices|Orbit can't tell yet|No comments|\b0\b/);
});

test("a team sidebar waits for the first identity read before it recommends reviewing devices", { tags: ["comment.side-view"] }, async t => {
  const gate = Promise.withResolvers<void>();
  const seat = proofSeat("me", undefined, new Map(), () => gate.promise);
  const h = await side(t, { ...TEAM, extra: [seat] });
  await h.go(C);
  const list = await h.open();
  const pending = list.text();
  gate.resolve();
  await h.share("");
  assert.match(list.text(), /No comments on this note yet/);
  await list.close();
  assert.doesNotMatch(pending, /Show the devices|Orbit can't tell yet|No comments|\b0\b/);
});

test("Escape releases a mounted reply contribution and the next thread gets a working composer", { tags: ["comment.side-view"] }, async t => {
  const mention = contract({ id: "mention", points: [asking], gives: [give(asking, { id: "mention.asker", feature: "mention.ask", data: {} })] });
  const cleared: string[] = [];
  const box: Pick<AskingBox, "send" | "under"> = {
    send: () => async () => { throw new Error("unexpected send"); },
    under(source, place) {
      const panel = mount(h.dom.host, place, () => sentence(["在 {source} 下方", "Under {source}"], { source: asWritten(source) }));
      panel.life.own(() => { cleared.push(source); });
      return panel.end;
    },
  };
  const h = await side(t, { extra: [{ of: mention, load: async () => ({ default: implement(mention, () => ({ gives: { "mention.asker": { box } as Asker } })) }) }] });
  const a = await h.keyOf(A), first = await h.say(a, "Who checks the cargo?"), second = await h.say(a, "Is 40 right?", "Yes");
  await h.go(A);
  const view = await h.open();
  view.row(first).click();
  await h.settle();
  assert.match(view.text(), /Under comment:/);
  const mounted = view.entries();
  await view.key(view.all("[data-entry]")[0]!, "Escape");
  assert.deepEqual(cleared, mounted);
  view.row(second).click();
  await h.settle();
  assert.deepEqual(h.dom.errors.map(String), []);
  assert.equal(h.write.here.length, 1);
  assert.match(view.text(), /Is 40 right\?/);
});

test("the list follows the note from one to the next, and a note without comments says what to do", { tags: ["comment.side-view"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), b = await h.keyOf(B);
  const fee = await h.say(a, "Is **40** right?", "The sheet says ==so=="), tide = await h.say(b, "Six or half past?");
  await h.go(A);
  const view = await h.open();
  assert.deepEqual([view.title(), view.rows()], ["Harbour", [fee]]);
  assert.match(view.text(), /Is 40 right\?.*The sheet says so/s, "how it began and what was said last");
  await h.go(B);
  assert.deepEqual([view.title(), view.rows()], ["Tide", [tide]]);
  await h.go(C);
  assert.deepEqual([view.title(), view.rows()], ["Quay", []]);
  assert.match(view.text(), /No comments on this note yet/);
  assert.equal([...h.me.all(threads)].length, 2);
  assert.equal(await h.services.files.service.read(C), TEXTS[C]);
  await h.go(null);
  assert.equal(view.title(), "Quay", "something that is no note covers it, and its threads stay");
  await h.go(A);
  assert.deepEqual(view.rows(), [fee]);
});

test("a reply that is being written keeps its box and its place, whatever arrives", { tags: ["comment.side-view", "comment.drafts"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), thread = await h.say(a, "Is 40 right?");
  await h.go(A);
  const view = await h.open();
  view.row(thread).click();
  await h.settle();
  assert.equal(view.entries().length, 1);
  const [box] = h.write.here;
  assert.ok(box);
  assert.equal(box.focused, 0, "reading a thread takes the keyboard nowhere");
  assert.equal(box.options.sendTone, "main", "standalone sidebar replies keep the main action");
  box.area.focus();
  box.area.dispatchEvent(new h.dom.win.FocusEvent("focusin", { bubbles: true }));
  box.area.value = "Half a rep";
  await h.world.finish(h.me.call(replyTo, { thread, text: "The sheet says so" }));
  await h.settle();
  assert.equal(view.entries().length, 2, "what arrived is there");
  await h.world.finish(h.me.call(resolveThread, { thread }, { expect: h.me.get(threads, thread)!.$.revision }));
  await h.settle();
  assert.match(view.text(), /resolved; a reply opens it again/);
  assert.equal(h.write.here[0], box, "somebody resolved it meanwhile, and the box is still the same one");
  assert.equal(h.dom.win.document.activeElement, box.area);
  assert.equal(box.area.value, "Half a rep");
  box.area.dispatchEvent(new h.dom.win.FocusEvent("focusout", { bubbles: true }));
  await h.settle();
  assert.equal(h.write.here[0]!.options.sendLabel, "Reply and reopen", "the button says what it does once nobody writes there");
});

test("each note keeps the thread that was open in it, and the way back leads to the list", { tags: ["comment.side-view"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), b = await h.keyOf(B), fee = await h.say(a, "Is 40 right?"), other = await h.say(a, "Which year?"), tide = await h.say(b, "Six or half past?");
  await h.go(A);
  const view = await h.open();
  view.row(fee).click();
  await h.settle();
  await h.go(B);
  assert.deepEqual(view.rows(), [tide]);
  await h.go(A);
  assert.deepEqual(view.entries().map(entry => h.me.get(threads, fee)!.last === entry), [true]);
  await view.back();
  assert.deepEqual(view.rows(), [fee, other]);
  view.row(other).click();
  await h.settle();
  await view.key(view.all("[data-entry]")[0]!, "Escape");
  assert.deepEqual(view.rows(), [fee, other]);
  await h.go(B);
  await h.go(A);
  assert.deepEqual(view.rows(), [fee, other], "one had left the thread");
});

test("a link, a mark and the command show their thread where the person can see the list, else in the dialog", { tags: ["comment.jump"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), b = await h.keyOf(B), fee = await h.say(a, "Is 40 right?", "The sheet says so"), tide = await h.say(b, "Six or half past?");
  await h.go(A);
  const view = await h.open(), first = [...h.me.all(threads)].find(({ thread }) => thread === fee)!;
  await h.world.finish(h.me.call(openThread, { thread: fee }));
  await h.settle();
  assert.equal(view.entries().length, 2);
  assert.equal(h.openedDialogs.length, 0);
  await h.world.finish(h.me.call(openThread, { thread: tide }));
  await h.settle();
  assert.deepEqual([view.title(), view.entries().length], ["Tide", 1]);
  assert.deepEqual(h.shownPlaces.map(({ path, quiet }) => [path, quiet]), [[B, true]], "its note comes beside it, and the keyboard stays");
  view.seen(false);
  await h.world.finish(h.me.call(openThread, { thread: fee, comment: first.last! }));
  assert.deepEqual(h.openedDialogs.map(({ id }) => id), ["comment.window"], "folded away it can't be read there");
  await view.close();
  await h.world.finish(h.me.call(openThread, { thread: fee }));
  assert.equal(h.openedDialogs.length, 2);
});

test("a new comment is written in the list that can be seen, about this note and no other", { tags: ["comment.side-view", "comment.write"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), b = await h.keyOf(B);
  await h.go(A);
  const view = await h.open();
  assert.equal(h.write.here.length, 0, "nothing to fill in stands there before somebody wants to write");
  await view.press("Write a comment");
  const [box] = h.write.here;
  assert.deepEqual([box?.focused, box?.options.draft], [1, draftOf(h.me.me, { on: a })]);
  assert.equal(h.openedDialogs.length, 0);
  await h.world.finish(h.me.call(openNew, { on: b }));
  assert.equal(h.openedDialogs.length, 1, "another note is not the one that is shown here");
  await h.go(B);
  await h.go(A);
  assert.equal(h.write.here.length, 0);
  await h.world.finish(h.me.call(setDraft, { draft: JSON.stringify(draftOf(h.me.me, { on: a })), module: "comment", parts: [...draftOf(h.me.me, { on: a })], preview: "Half", text: "Half", sending: "k1" }));
  await h.settle();
  assert.equal(h.write.here.length, 1, "words that were not sent are found again");
});

test("thread views sit above one list, and changing views never mixes resolved or deleted threads with open ones", { tags: ["comment.side-view", "comment.resolve"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), fee = await h.say(a, "Is 40 right?"), year = await h.say(a, "Which year?"), gone = await h.say(a, "Never mind");
  await h.world.finish(h.me.call(deleteThread, { thread: gone }, { expect: h.me.get(threads, gone)!.$.revision }));
  await h.go(A);
  const view = await h.open();
  assert.deepEqual(view.rows(), [fee, year]);
  assert.doesNotMatch(view.text(), /Never mind/, "nothing deleted stands among the threads");
  assert.match(view.text(), /Deleted 1/);
  await view.key(view.row(fee), "e");
  assert.equal(h.me.get(threads, fee)!.resolved, true);
  assert.deepEqual(view.rows(), [year]);
  assert.match(view.text(), /Resolved 1/);
  assert.match(view.text(), /Open 1.*Resolved 1.*Deleted 1.*Which year\?/s);
  await view.press("Resolved 1");
  assert.deepEqual(view.rows(), [fee]);
  await view.press("Deleted 1");
  assert.match(view.text(), /Never mind/);
  assert.deepEqual(view.rows(), []);
  await view.press("Open 1");
  assert.deepEqual(view.rows(), [year]);
  await view.key(view.row(year), "r");
  assert.deepEqual([h.write.here.length, h.write.here[0]?.focused], [1, 1], "R answers at once");
});

test("switching to Everywhere keeps the threads of this note in text order", { tags: ["comment.side-view", "comment.all-threads"] }, async t => {
  const h = await side(t), a = await h.keyOf(A);
  const first = await h.say(a, "Opening note");
  await h.world.run(h.world.now + 60_000);
  const second = await h.say(a, "Check the last paragraph");
  await h.go(A);
  const view = await h.open();
  assert.deepEqual(view.rows(), [first, second]);
  await view.press("Everywhere");
  assert.deepEqual(view.rows(), [first, second]);
});

test("the command opens the sidebar with this note or with all of them, and an agent only offers it", { tags: ["comment.side-view", "comment.all-threads"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), b = await h.keyOf(B), fee = await h.say(a, "Is 40 right?"), tide = await h.say(b, "Six or half past?");
  await h.go(A);
  assert.deepEqual((await h.world.finish(h.me.call(openList, { all: true }))).out, { shown: "here" });
  assert.deepEqual(h.openedDialogs.map(({ id }) => id), ["comment.side"]);
  const view = await h.open();
  assert.equal(view.title(), "All comments", "asked for before it was drawn");
  assert.deepEqual(new Set(view.rows()), new Set([fee, tide]));
  assert.match(view.text(), /Harbour.*Tide|Tide.*Harbour/s);
  await h.world.finish(h.me.call(openList, { path: B }));
  await h.settle();
  assert.deepEqual([h.shownPlaces.at(-1)?.path, view.title(), view.rows()], [B, "Tide", [tide]]);
});

test("the narrow sidebar removes my second Like but keeps a colleague's count and name", { tags: ["comment.side-view", "comment.react"] }, async t => {
  const h = await side(t, TEAM);
  await h.share("");
  const lin = await h.lin();
  const { thread, comment } = await lin.call(createComment, { on: { item: await h.keyOf(A) }, text: "Next crossing" });
  await lin.meet();
  await h.world.finish(h.device.orbit.as({ person: "lin" }, "window").call(
    reactTo, { comment, reaction: "like" }, { expect: h.me.get(comments, comment)!.$.revision },
  ));
  await h.go(A);
  const view = await h.open();
  view.row(thread).click();
  await h.settle();
  const like = () => reactionButton(view.el, "Like");
  assert.equal(like().textContent?.trim(), "1");
  for (const [count, pressed] of [["2", "true"], ["1", "false"]] as const) {
    like().click();
    await h.settle();
    assert.equal(like().getAttribute("aria-pressed"), pressed);
    assert.equal(like().textContent?.trim(), count);
    assert.equal(like().getAttribute("aria-description")?.split(" · ")[0], count);
    assert.match(like().title, /Lin Qiao/);
  }
  await view.press("Who reacted");
  assert.match(view.el.ownerDocument.body.textContent!, /Like: Lin Qiao/);
  assert.equal(h.me.get(comments, comment)?.reactions.lin, "like");
  assert.equal(h.me.get(comments, comment)?.reactions.me ?? null, null);
});

test("editing @Bo into @Bob by hand does not leave Bo addressed in the stored comment", { tags: ["comment.edit"] }, async t => {
  const h = await side(t, TEAM);
  await h.share("");
  const { comment, thread } = (await h.world.finish(h.me.call(createComment, {
    on: { item: await h.keyOf(A) }, text: "Ask @Bo",
    names: [{ from: 4, to: 7, target: { to: "person", person: "bo" } }],
  }))).out;
  await h.go(A);
  const view = await h.open();
  view.row(thread).click();
  await h.settle();
  await view.key(view.all("[data-entry]")[0]!, "ContextMenu");
  await view.press("Edit");
  const options = h.write.here.find(box => box.options.draft[2] === "edit")!.options;
  const saved = await h.world.finish(options.send("Ask @Bob", {
    key: "rename-manually", base: options.base, action: "send", question: "none", picks: [], lapsed: [],
  }));
  assert.ok("done" in saved);
  const said = h.me.get(comments, comment)!.said;
  assert.equal(said.text, "Ask @Bob");
  assert.deepEqual(said.names, [], "the old recipient is no longer the name in the text");
});

test("the threads of a private note stay with it, and what was said before a note became private is read and not answered", { tags: ["comment.side-view"] }, async t => {
  const h = await side(t, TEAM), diary = "Private/Diary.md", moved = "Private/Harbour.md";
  await h.share("");
  h.services.files.put(diary, "# Diary\n\nOnly for me.\n");
  h.services.files.flush();
  await h.settle();
  const said = await h.say(await h.keyOf(A), "Is 40 right?"), mine = await h.say(await h.keyOf(diary), "Ask the doctor");
  await h.go(diary);
  const view = await h.open();
  assert.deepEqual([view.title(), view.rows()], ["Diary", [mine]]);
  view.row(mine).click();
  await h.settle();
  assert.match(view.text(), /stays on this device/);
  assert.equal(h.write.here.length, 1, "it can be answered here");
  const shared = Object.entries(await h.commonLog()).filter(([name]) => !name.startsWith("private/")).map(([, text]) => text).join("\n");
  assert.ok(shared.includes("Is 40 right?"));
  for (const word of ["Ask the doctor", mine, "Diary"]) assert.ok(!shared.includes(word), word);
  await view.back();
  h.services.files.rename(A, moved);
  h.services.files.flush();
  await h.settle();
  await h.go(moved);
  assert.deepEqual([view.title(), view.rows()], ["Harbour", [said]]);
  view.row(said).click();
  await h.settle();
  assert.match(view.text(), /still in shared records\. You can’t reply to it or resolve it/);
  assert.equal(h.write.here.length, 0);
});
