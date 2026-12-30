import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { type AnchorKey, type Shown } from "../../../src/contracts/anchor.ts";
import {
  collapseMargin, commentModule, createComment, deleteThread, draftOf, listThreads, marginWidth, openNew, openThread,
  replyTo, resolveThread, retired, showInMargin, showResolved, threads, toggleMargin,
  type Comment, type CommentKey, type ThreadKey,
} from "../../../src/contracts/comment.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { drafts, setDraft } from "../../../src/contracts/editor.ts";
import { identityChanged, listDevices, openIdentity, type DeviceRow } from "../../../src/contracts/identity.ts";
import { mentionReads } from "../../../src/contracts/mention.ts";
import { contract, give, implement, updateSettings } from "../../../src/kernel/index.ts";
import { cardOf, reactionFacts, reactionsByThread } from "../../../src/modules/comment/margin/cards.ts";
import type { TalkOf } from "../../../src/modules/comment/side/list.ts";
import { buttons } from "../../../src/modules/mention/buttons.ts";
import { Names } from "../../../src/modules/mention/names.ts";
import { reader } from "../../../src/modules/mention/reads.ts";
import { LEGACY_COMMAND_ENTRIES } from "../../../src/modules/transfer/commands.ts";
import { mount, state, type Line, type Live, type MarginOwner, type NoteMargin } from "../../../src/ui/index.ts";
import type { Room } from "../../../src/ui/parts/margin/layout.ts";
import { SINCE, watched } from "./anchor-stand.ts";
import { A, C, reactionButton, reactionSign, side, TEAM, TEXTS } from "./side-stand.ts";

const located = (from: number, to: number): Shown => ({
  standing: { is: "here", proven: true, words: "same", at: { words: "same" } },
  now: { is: "here", words: "same", around: "same" },
  span: { from, to },
}) as unknown as Shown;

const gonePassage = (): Shown => ({
  standing: { is: "gone" },
  now: { is: "gone" },
  span: null,
}) as unknown as Shown;

async function withMargin(t: TestContext, options: Parameters<typeof side>[1] = {}, focus: () => void = () => {}) {
  let setupFn = undefined as ((margin: NoteMargin) => MarginOwner) | undefined;
  const menuLines: Line[] = [{ id: "history.open", label: ["笔记历史", "Note history"], onPress: () => {} }];
  const h = await side(t, {
    ...options,
    noteMargin: setup => { setupFn = setup; return () => { setupFn = undefined; }; },
    menuLines: place => place === "comment.margin" ? menuLines : [],
  });
  assert.ok(setupFn, "wireCommentModule must register noteMargin");

  const path = state(A);
  const room = state<Room>("free");
  const inUse = state(false);
  const rests = state(false);
  const scrolled: string[] = [];
  const life = h.dom.host.life.child();
  const owner = setupFn({
    path,
    room,
    inUse,
    rests,
    ground: h.dom.host.home,
    life,
    roomNow: () => room.peek(),
    scrollTo: card => { scrolled.push(card); },
    focus,
  });
  t.after(() => { life.end(); });

  const hostEl = h.dom.win.document.createElement("div");
  h.dom.win.document.body.append(hostEl);
  t.after(() => { hostEl.remove(); });

  const renderPart = (draw: () => unknown) => {
    const box = h.dom.win.document.createElement("div");
    hostEl.append(box);
    const mounted = mount(h.dom.host, box, draw as never);
    t.after(() => { mounted.end(); box.remove(); });
    return box;
  };

  const shownByFile = new Map<string, Map<AnchorKey, Shown>>();
  const pushShown = async (file: string, anchor: AnchorKey, shown: Shown) => {
    const map = shownByFile.get(file) ?? new Map<AnchorKey, Shown>();
    map.set(anchor, shown);
    shownByFile.set(file, map);
    await h.settle();
    for (const tell of watched.get(file) ?? []) tell(new Map(map));
    await h.settle();
  };

  const sayOn = async (notePath: string, words: string | null, ...said: readonly string[]): Promise<ThreadKey> => {
    const file = await h.keyOf(notePath);
    if (words === null) return h.say(file, ...said);
    const text = TEXTS[notePath as keyof typeof TEXTS] ?? "";
    const from = text.indexOf(words);
    assert.ok(from >= 0, `passage "${words}" must exist in ${notePath}`);
    const { thread } = (await h.world.finish(h.me.call(createComment, {
      on: { passages: [{ at: file, since: SINCE, span: { from, to: from + words.length } }] },
      text: said[0]!,
    }))).out;
    for (const reply of said.slice(1)) await h.world.finish(h.me.call(replyTo, { thread, text: reply }));
    const anchor = h.me.get(threads, thread)!.anchors[0]!;
    await pushShown(file, anchor, located(from, from + words.length));
    return thread;
  };

  await h.go(A);
  const content = () => owner.content.value;
  return { ...h, path, room, inUse, rests, scrolled, owner, content, renderPart, sayOn, pushShown };
}

async function withNames(t: TestContext, roster: Live<Names>) {
  const of = contract({ id: "names", gives: [give(mentionReads, { id: "names.read", feature: "mention.names", data: {} })] });
  const h = await withMargin(t, { ...TEAM, extra: [...TEAM.extra!, {
    of, load: async () => ({ default: implement(of, () => ({ gives: { "names.read": reader(() => roster.value) } })) }),
  }] });
  await h.share("");
  return h;
}

test("folded names match finished buttons even for rich names, duplicate people and old links", { tags: ["comment.margin", "comment.side-view", "mention.name-button"] }, async t => {
  const roster = state(new Names([
    { address: { to: "person", person: "anne" }, names: ["Anne Lee", "Robin"] },
    { address: { to: "person", person: "pat" }, names: ["Pat", "Robin"] },
    { address: { to: "agent", person: "anne", agent: "scribe" }, names: ["笔记 [A] | 🌔", "scribe"] },
  ], true));
  const h = await withNames(t, roster);
  const token = "@{Anne Lee@scribe}", doc = h.dom.win.document, buttonsIn = buttons(roster, () => {});
  const link = "obsidian://orbit?agent=anne%2Fscribe";
  const samples = [
    { tag: "strong", text: token, raw: "**" + token + "**" },
    { tag: "strong", text: token, raw: "__" + token + "__" },
    { tag: "span", text: "prefix_" + token, raw: "prefix_" + token },
    { tag: "span", text: "prefix" + token, raw: "prefix" + token },
    { tag: "a", text: "@Old", href: link, raw: "[@Old](" + link + ")" },
    { tag: "a", text: token, href: "elsewhere", raw: "[" + token + "](elsewhere)" },
    { tag: "code", text: token, raw: "`" + token + "`" },
    { tag: "span", text: "@Robin @{Former Member}", raw: "@Robin @{Former Member}" },
  ];
  const compared = [];
  for (const sample of samples) {
    const root = doc.createElement("p"), element = doc.createElement(sample.tag);
    if (sample.href) element.setAttribute("href", sample.href);
    element.textContent = sample.text;
    root.append(element);
    buttonsIn.rendered(root);
    const thread = await h.sayOn(A, null, sample.raw);
    const card = h.content()?.cards.find(card => card.id === thread)?.brief.text;
    compared.push({ thread, raw: sample.raw, name: root.textContent!, card });
  }
  const list = await h.open();
  const mismatches = compared.flatMap(({ thread, raw, name, card }) => {
    const row = list.row(thread).textContent;
    return name === card && row?.includes(name) ? [] : [{ raw, name, card, row }];
  });
  await list.close();
  assert.deepEqual(mismatches, []);
});

test("the folded margin card and sidebar show the open thread's agent name, without rewriting code", { tags: ["comment.margin", "comment.side-view"] }, async t => {
  const directory = (name: string) => new Names([
    { address: { to: "person", person: "alice" }, names: ["Alice"] },
    { address: { to: "agent", person: "alice", agent: "alphaino" }, names: [name, "alphaino"] },
  ], true);
  const roster = state(directory("Alice’s helper"));
  const h = await withNames(t, roster);
  const thread = await h.sayOn(A, null, "@{Alice@alphaino} **check** `@{Alice@alphaino}`");
  const first = () => h.content()?.cards.find(card => card.id === thread)?.brief.text;
  const expected = "@Alice/Alice’s helper check @{Alice@alphaino}";
  assert.equal(first(), expected);
  assert.equal(h.content()?.cards.find(card => card.id === thread)?.brief.by, "Me");
  const list = await h.open();
  assert.ok(list.row(thread).textContent?.includes(expected));
  roster.value = directory("Harbour");
  await h.settle();
  assert.ok(list.row(thread).textContent?.includes("@Alice/Harbour check"));
  await list.close();
  assert.equal(first(), "@Alice/Harbour check @{Alice@alphaino}");
});

test("cards stand at their passage offsets, hide self-author and peer reaction counts when alone, and show colleagues in a team", { tags: ["comment.margin"] }, async t => {
  const solo = await withMargin(t);
  const whole = await solo.sayOn(A, null, "Whole-note comment");
  const atWords = await solo.sayOn(A, "40 crowns", "Check the **40 crowns** fee", "Verified in ledger");

  const content = solo.content();
  assert.ok(content, "margin content must exist once threads exist");
  assert.equal(content.collapsed, false, "wide free pane expands cards by default");
  const byId = new Map(content.cards.map(c => [c.id, c]));
  assert.equal(byId.get(whole)?.at, null, "whole-note thread stands at top (at: null)");
  assert.equal(byId.get(atWords)?.at, TEXTS[A].indexOf("40 crowns"), "passage thread stands at its words");
  const listed = (await solo.world.finish(solo.me.call(listThreads, { on: [await solo.keyOf(A)] }))).out.threads.find(one => one.thread === atWords)!;
  const atWordsCard = byId.get(atWords)!;
  assert.equal(atWordsCard.brief.by, null, "alone: never names self or colleagues");
  assert.equal(atWordsCard.brief.at, listed.first?.at, "the time beside the author is the first comment's own");
  assert.deepEqual(atWordsCard.brief.facts, [["1 条回复", "1 reply"]]);

  const fakeComments = [{
    comment: "comment:1" as CommentKey,
    thread: atWords,
    reactions: { me: "like", lin: "like", bob: "dislike" },
  }] as unknown as readonly Comment[];
  const totals = reactionsByThread(fakeComments, "me").get(atWords);
  assert.deepEqual(reactionFacts(totals, true), [["已赞同", "Liked"]], "solo shows only own reaction without peer counts");
  assert.deepEqual(reactionFacts(totals, false), [["赞同 2", "2 likes"], ["不赞同 1", "1 dislike"]], "team shows reaction counts");

  const team = await withMargin(t, TEAM);
  await team.share("");
  const ta = await team.keyOf(A);
  const lin = await team.lin(), { thread: linThread } = await lin.call(createComment, { on: { item: ta }, text: "Lin asks about the harbour" });
  await lin.meet();
  await team.settle();
  const teamCard = team.content()?.cards.find(c => c.id === linThread);
  assert.equal(teamCard?.brief.by, "Lin Qiao", "team: names the colleague who wrote it");
});

test("a brief card shows the first author's time only once and counts replies without a second clock", { tags: ["comment.margin"] }, () => {
  const firstAt = new Date(2026, 11, 28, 16, 20).toISOString();
  const lastAt = new Date(2026, 11, 29, 8, 55).toISOString();
  const by = { person: "yining", agent: null, name: "Yining Shen" };
  const talkWith = (count: number) => ({
    thread: "thread:brief" as ThreadKey,
    row: {
      on: "file:note", state: undefined, passages: [],
      first: { comment: "comment:1" as CommentKey, by, at: firstAt, start: "7 个有空斑的样方" },
      last: { comment: "comment:2" as CommentKey, by, at: lastAt, start: "同意" },
    },
    first: "7 个有空斑的样方", passage: null, count, last: { who: ["Yining Shen", "Yining Shen"], at: lastAt }, state: null,
  }) as unknown as TalkOf;
  const options = { solo: false, alone: () => false, draw: () => null };

  const oneReply = cardOf(talkWith(2), 0, undefined, options);
  assert.equal(oneReply.brief.by, "Yining Shen");
  assert.equal(oneReply.brief.at, firstAt, "the name carries the time of the first comment, not the last reply");
  assert.deepEqual(oneReply.brief.facts, [["1 条回复", "1 reply"]]);

  const twoReplies = cardOf(talkWith(3), 0, undefined, options);
  assert.equal(twoReplies.brief.at, firstAt);
  assert.deepEqual(twoReplies.brief.facts, [["2 条回复", "2 replies"]]);

  const fresh = cardOf(talkWith(1), 0, undefined, options);
  assert.equal(fresh.brief.at, firstAt, "without replies the time is still the first comment's own");
  assert.deepEqual(fresh.brief.facts, [], "no reply count without replies");
});

test("an unidentified note hides counts and writing, leads to the former device and recovers its comments in place", { tags: ["comment.side-view", "comment.margin"] }, async t => {
  const visits: string[] = [];
  const device = (source: string, former: boolean): DeviceRow => ({
    source, former, name: source, form: "computer", code: "123456", is: "waiting", whose: null, person: former ? "me" : "lin",
    stoppedBy: [], knowsMe: false, removedMe: false, removedBefore: false, remembered: former, elsewhere: [], lastSeen: null,
  });
  let setWaiting!: (waiting: boolean) => void;
  const of = contract({ id: "identity", operations: { listDevices, openIdentity }, signals: [identityChanged] });
  const h = await withMargin(t, { ...TEAM, extra: [...TEAM.extra!, {
    of, load: async () => ({ default: implement(of, context => {
      let waiting = false;
      setWaiting = next => { waiting = next; context.emit(identityChanged, null); };
      return { operations: {
        listDevices: () => [device("other", false), ...waiting ? [device("former", true)] : []],
        openIdentity: ({ source }) => { visits.push(source ?? ""); },
      } };
    }) }),
  }] });
  await h.share("");
  const thread = await h.sayOn(A, null, "Existing comment");
  const view = await h.open();
  assert.deepEqual(view.rows(), [thread]);
  await h.share(null);
  h.dom.clock.pass(1000);
  await h.settle();
  assert.doesNotMatch(view.text(), /Show the devices|No comments/);
  assert.match(view.text(), /Orbit can't tell yet which note this is, so its comments aren't listed\./);
  assert.doesNotMatch(view.text(), /No comments|Write a comment|Existing comment|\b0\b/);
  assert.ok(!h.content());
  const filtered = await h.open({ typed: "Existing" });
  assert.doesNotMatch(filtered.text(), /Existing|Write a comment|No comments/);
  assert.equal(filtered.all("input").length, 0);
  await filtered.close();
  setWaiting(true);
  await h.settle();
  assert.match(view.text(), /Confirm your former device and they appear\./);
  await view.press("Show the devices");
  assert.deepEqual(visits, ["former"]);
  setWaiting(false);
  await h.settle();
  assert.doesNotMatch(view.text(), /Show the devices|Confirm your former device|No comments/);
  await h.share("");
  assert.deepEqual(view.rows(), [thread]);
  assert.equal(h.content()?.cards[0]?.id, thread);
  await h.go(C);
  assert.match(view.text(), /No comments on this note yet/);
  await view.close();
});

test("deleted and hidden threads never appear in the margin", { tags: ["comment.margin"] }, async t => {
  const h = await withMargin(t);
  const kept = await h.sayOn(A, "40 crowns", "Still open");
  const gone = await h.sayOn(A, null, "Delete me");
  await h.world.finish(h.me.call(deleteThread, { thread: gone }, { expect: h.me.get(threads, gone)!.$.revision }));
  await h.settle();
  const ids = h.content()?.cards.map(c => c.id) ?? [];
  assert.deepEqual(ids, [kept]);
});

test("pressing a card opens the full thread in place; new comments open as a card at their words even on a note without prior threads", { tags: ["comment.margin", "comment.write"] }, async t => {
  const h = await withMargin(t);
  assert.equal(h.content(), null, "note without threads has no margin content");

  h.activeNote.value = { path: A, selected: true };
  h.picked.now = [{ from: TEXTS[A].indexOf("40 crowns"), to: TEXTS[A].indexOf("40 crowns") + "40 crowns".length }];
  await h.world.finish(h.me.call(openNew, {}));
  await h.settle();
  assert.equal(h.openedDialogs.length, 0, "new comment opens inside the margin, not a dialog");
  const draftContent = h.content();
  assert.ok(draftContent);
  assert.equal(draftContent.open, "new");
  assert.equal(draftContent.cards[0]?.at, TEXTS[A].indexOf("40 crowns"));

  const cardBox = h.renderPart(draftContent.cards[0]!.draw);
  await h.settle();
  assert.equal(h.write.here.length, 1, "new comment composer mounts inside the card");
  void cardBox;

  const thread = await h.sayOn(A, "40 crowns", "Open in place");
  h.owner.onOpen(thread, { at: h.dom.win.document.body, event: new h.dom.win.Event("click"), ground: h.dom.host.home, life: h.dom.host.life });
  await h.settle();
  assert.equal(h.content()?.open, thread);
  const openBox = h.renderPart(h.content()!.cards.find(c => c.id === thread)!.draw);
  await h.settle();
  assert.match(openBox.textContent ?? "", /Open in place/);
});

test("head shows open count, resolved filter in More, Everywhere, comment.margin menu lines, and jump to unlocated threads", { tags: ["comment.margin"] }, async t => {
  const h = await withMargin(t);
  const file = await h.keyOf(A);
  const openThreadId = await h.sayOn(A, "40 crowns", "Open question");
  const resolvedId = await h.sayOn(A, null, "Already settled");
  await h.world.finish(h.me.call(resolveThread, { thread: resolvedId }, { expect: h.me.get(threads, resolvedId)!.$.revision }));
  const { thread: lostThread } = (await h.world.finish(h.me.call(createComment, {
    on: { passages: [{ at: file, since: SINCE, span: { from: 11, to: 20 } }] },
    text: "Where did the eels go?",
  }))).out;
  const lostAnchor = h.me.get(threads, lostThread)!.anchors[0]!;
  await h.pushShown(file, lostAnchor, gonePassage());

  const content = h.content()!;
  assert.equal(content.cards.map(c => c.id).includes(openThreadId), true);
  assert.equal(content.cards.map(c => c.id).includes(resolvedId), false, "resolved hidden by default");
  assert.equal(content.cards.map(c => c.id).includes(lostThread), false, "lost thread stands in foot, not cards");
  assert.ok(content.foot, "foot renders unlocated threads");

  const headBox = h.renderPart(content.head!);
  const footBox = h.renderPart(content.foot!);
  await h.settle();
  assert.match(headBox.textContent ?? "", /2 open/);
  assert.doesNotMatch(headBox.textContent ?? "", /Unresolved/);
  assert.equal(headBox.querySelectorAll(".orbit-action-row").length, 2);
  assert.equal(headBox.querySelectorAll('.orbit-action-row-end [data-words="icon"]').length, 3);
  assert.match(headBox.textContent ?? "", /1 passage not found/);
  assert.match(footBox.textContent ?? "", /Where did the eels go?/);

  const jumpBtn = [...headBox.querySelectorAll("button")].find(b => b.textContent?.includes("1 passage not found"))!;
  jumpBtn.click();
  await h.settle();
  assert.deepEqual(h.scrolled, ["foot:"], "jump button scrolls to the unlocated foot");

  const moreBtn = [...headBox.querySelectorAll("button")].find(b => b.textContent?.includes("More"))!;
  moreBtn.click();
  await h.settle();
  assert.match(h.dom.win.document.body.textContent ?? "", /Note history/);
  const filter = [...h.dom.win.document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(b => b.textContent?.includes("Show resolved threads too"));
  assert.ok(filter);
  filter.click();
  await h.settle();
  assert.equal(h.me.setting(showResolved), true);
  assert.equal(h.content()!.cards.some(c => c.id === resolvedId), true);
  const chip = headBox.querySelector<HTMLButtonElement>(".orbit-filter-chip[data-removable]");
  assert.ok(chip);
  chip.click();
  await h.settle();
  assert.equal(h.me.setting(showResolved), false);

  const lostRow = footBox.querySelector<HTMLElement>(`[data-id="${lostThread}"]`)!;
  lostRow.click();
  await h.settle();
  assert.equal(h.openedDialogs.at(-1)?.id, "comment.window");
  assert.equal(h.activeNote.value?.path, A);
});

test("toggleMargin, four settings, retired old settings page, and dev.23 hotkey migration hold", { tags: ["comment.margin"] }, async t => {
  const h = await withMargin(t);
  await h.sayOn(A, "40 crowns", "Keep toggling");

  assert.ok(LEGACY_COMMAND_ENTRIES.some(e => e.oldFullId === "orbit-comments:toggle-margin" && e.newFullId === "orbit:comment.toggle-margin"));
  assert.ok(LEGACY_COMMAND_ENTRIES.some(e => e.oldFullId === "orbit-personal:toggle-margin" && e.newFullId === "orbit:comment.toggle-margin"));
  assert.ok(retired.some(r => r.key === "team/orbit-comments/view/settings:orbit-comments"));
  assert.ok(commentModule.settings.includes(showInMargin));
  assert.ok(commentModule.settings.includes(collapseMargin));
  assert.ok(commentModule.settings.includes(marginWidth));
  assert.ok(commentModule.settings.includes(showResolved));

  assert.equal(h.content()?.collapsed, false);
  await h.world.finish(h.me.call(toggleMargin, {}));
  await h.settle();
  assert.equal(h.content()?.collapsed, true);
  await h.world.finish(h.me.call(toggleMargin, {}));
  await h.settle();
  assert.equal(h.content()?.collapsed, false);

  await h.world.finish(h.me.call(openNew, {}));
  await h.settle();
  assert.equal(h.content()?.open, "new");
  await h.world.finish(h.me.call(toggleMargin, {}));
  await h.settle();
  assert.equal(h.content()?.collapsed, false, "toggleMargin must not collapse a comment being written");

  h.owner.onWidth(340);
  await h.settle();
  assert.equal(h.content()?.width, 340);
  assert.equal(h.me.setting(marginWidth), 340);

  await h.world.finish(h.me.call(updateSettings, { for: "device", set: { [showInMargin.id]: false } }));
  await h.settle();
  assert.equal(h.content(), null);
  await h.world.finish(h.me.call(updateSettings, { for: "device", set: { [showInMargin.id]: true } }));
  await h.settle();

  h.room.value = "none";
  await h.settle();
  assert.equal(h.content()?.collapsed, true);
  await h.world.finish(h.me.call(toggleMargin, {}));
  await h.settle();
  assert.equal(h.openedDialogs.at(-1)?.id, "comment.side");

  await h.go(null);
  await assert.rejects(h.world.finish(h.me.call(toggleMargin, {})), { code: "no-note" });
});

test("pointer rest expands collapsed margin when auto-collapse is on, never collapses over a draft or active control, and yields to the sidebar", { tags: ["comment.margin"] }, async t => {
  const h = await withMargin(t);
  const thread = await h.sayOn(A, "40 crowns", "Auto-fold thread");
  h.room.value = "moves";
  await h.settle();
  assert.equal(h.content()?.collapsed, true, "auto-collapsed on moves pane by default");

  h.rests.value = true;
  await h.settle();
  assert.equal(h.content()?.collapsed, false, "mouse rest opens collapsed margin");
  h.rests.value = false;

  h.inUse.value = true;
  await h.settle();
  h.dom.clock.pass(2000);
  await h.settle();
  assert.equal(h.content()?.collapsed, false, "stays open while inUse");

  h.inUse.value = false;
  h.owner.onOpen(thread, { at: h.dom.win.document.body, event: new h.dom.win.Event("click"), ground: h.dom.host.home, life: h.dom.host.life });
  await h.world.finish(h.me.call(setDraft, { draft: JSON.stringify(draftOf(h.me.me, { reply: thread })), module: "comment", parts: [...draftOf(h.me.me, { reply: thread })], preview: "Unsent", text: "Unsent", sending: "k-margin" }));
  await h.settle();
  h.dom.clock.pass(2000);
  await h.settle();
  assert.equal(h.content()?.collapsed, false, "stays open while card/draft is open");

  h.owner.onOpen(null, { at: h.dom.win.document.body, event: new h.dom.win.Event("click"), ground: h.dom.host.home, life: h.dom.host.life });
  await h.settle();
  h.dom.clock.pass(1500);
  await h.settle();
  assert.equal(h.content()?.collapsed, true, "auto-collapses once closed and unused");

  await h.world.finish(h.me.call(updateSettings, { for: "device", set: { [collapseMargin.id]: false } }));
  await h.settle();
  assert.equal(h.content()?.collapsed, false, "stays expanded when collapseMargin is off");
  await h.world.finish(h.me.call(toggleMargin, {}));
  await h.settle();
  assert.equal(h.content()?.collapsed, true);
  h.rests.value = true;
  await h.settle();
  assert.equal(h.content()?.collapsed, true, "pointer rest does not unfold when collapseMargin is off");
  h.rests.value = false;

  await h.world.finish(h.me.call(updateSettings, { for: "device", set: { [collapseMargin.id]: true } }));
  h.room.value = "free";
  await h.settle();
  assert.equal(h.content()?.collapsed, false);
  const view = await h.open();
  await h.settle();
  assert.equal(h.content()?.collapsed, true, "sidebar visible -> only signs stand in margin");
  await h.world.finish(h.me.call(openThread, { thread }));
  await h.settle();
  assert.equal(view.entries().length, 1);
  assert.equal(h.content()?.open, null);
  await view.close();
  await h.settle();
  assert.equal(h.content()?.collapsed, false, "cards return when sidebar closes");
});
test("the command puts the keyboard into the new comment box in the margin; a card drawn again and an opened thread never do", { tags: ["comment.margin", "comment.write"] }, async t => {
  const h = await withMargin(t);
  const file = await h.keyOf(A);
  const note = h.dom.win.document.createElement("input");
  h.dom.win.document.body.append(note);
  t.after(() => note.remove());
  note.focus();

  await h.world.finish(h.me.call(openNew, {}));
  await h.settle();
  assert.equal(h.content()?.open, "new", "the command opens the new comment in the margin");
  h.renderPart(h.content()!.cards[0]!.draw);
  await h.settle();
  assert.equal(h.write.here.length, 1, "the box for the new comment stands in the card");
  assert.deepEqual(h.write.here[0]!.options.draft, draftOf(h.me.me, { on: file }));
  assert.equal(h.dom.win.document.activeElement === h.write.here[0]!.area, true, "the command puts the keyboard into the box");

  note.focus();
  await h.world.finish(h.me.call(openNew, {}));
  await h.settle();
  assert.equal(h.write.here.length, 1, "the box that stands open stays the one of the note");
  assert.equal(h.dom.win.document.activeElement === h.write.here[0]!.area, true, "the command again puts the keyboard into the box that stands open");

  note.focus();
  const thread = await h.sayOn(A, null, "Something else entirely");
  h.renderPart(h.content()!.cards.find(c => c.id === "new")!.draw);
  await h.settle();
  assert.deepEqual(h.write.here.at(-1)!.options.draft, draftOf(h.me.me, { on: file }), "the box drawn again keeps the draft of the note");
  assert.equal(h.write.here.at(-1)!.focused, 0, "a card drawn again takes no keyboard");
  assert.equal(h.dom.win.document.activeElement === note, true, "the keyboard stays in the note");

  h.owner.onOpen(thread, { at: h.dom.win.document.body, event: new h.dom.win.Event("click"), ground: h.dom.host.home, life: h.dom.host.life });
  await h.settle();
  h.renderPart(h.content()!.cards.find(c => c.id === thread)!.draw);
  await h.settle();
  assert.deepEqual(h.write.here.at(-1)!.options.draft, draftOf(h.me.me, { reply: thread }));
  assert.equal(h.write.here.at(-1)!.focused, 0, "an opened thread takes no keyboard");
  assert.equal(h.dom.win.document.activeElement === note, true, "the keyboard stays in the note");
});
test("an agent's command to open a new comment is offered and takes no keyboard; the press on the offer opens the box with the keyboard in it", { tags: ["comment.margin", "comment.write"] }, async t => {
  const h = await withMargin(t);
  const note = h.dom.win.document.createElement("input");
  h.dom.win.document.body.append(note);
  t.after(() => note.remove());
  note.focus();
  const agent = h.device.orbit.as({ person: "me", agent: { id: "alphaino" } }, "agent");
  await h.world.finish(agent.call(ensureFile, { path: A }));

  const asked = await h.world.finish(agent.call(openNew, {}));
  await h.settle();
  assert.deepEqual(asked.out, { shown: "offered" }, "an agent's command is offered, not opened");
  assert.equal(h.content()?.open ?? null, null, "no card stands open for an agent's command");
  assert.equal(h.write.here.length, 0, "no box stands for an agent's command");
  assert.equal(h.dom.win.document.activeElement === note, true, "the person keeps the keyboard");

  const press = h.dom.win.document.querySelector<HTMLElement>(".orbit-toast-card button");
  assert.ok(press, "the offer stands until somebody decides");
  press.click();
  await h.settle();
  assert.equal(h.content()?.open, "new", "the press opens the new comment in the margin");
  h.renderPart(h.content()!.cards[0]!.draw);
  await h.settle();
  assert.equal(h.dom.win.document.activeElement === h.write.here[0]!.area, true, "the press opens the box with the keyboard in it");
});
test("a touch menu in an open margin card keeps a solo edit through a new reply", { tags: ["comment.margin", "comment.edit", "comment.react"] }, async t => {
  const h = await withMargin(t);
  const thread = await h.sayOn(A, "40 crowns", "沿岸巡查");
  h.owner.onOpen(thread, { at: h.dom.win.document.body, event: new h.dom.win.Event("click"), ground: h.dom.host.home, life: h.dom.host.life });
  await h.settle();
  const card = h.renderPart(h.content()!.cards.find(one => one.id === thread)!.draw);
  await h.settle();
  const entry = card.querySelector<HTMLElement>("[data-entry]")!;
  entry.dispatchEvent(new h.dom.win.PointerEvent("pointerdown", { pointerType: "touch", pointerId: 3, bubbles: true }));
  h.dom.clock.pass(550);
  await h.settle();
  const edit = [...card.ownerDocument.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === "Edit");
  assert.ok(edit, "long press offers Edit");
  assert.deepEqual([...card.ownerDocument.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(item => item.textContent?.trim()).filter(name => name?.endsWith("ike")), ["Like", "Dislike"], "a finger finds both reactions there");
  edit.click();
  await h.settle();
  const box = h.write.here.find(one => one.options.draft[2] === "edit")!;
  assert.equal(box.options.base?.text, "沿岸巡查");
  box.area.value = "明天沿岸巡查";
  box.area.focus();
  await h.world.finish(h.me.call(replyTo, { thread, text: "从哪儿开始？" }));
  await h.settle();
  assert.equal(box.area.isConnected, true);
  assert.equal(box.area.value, "明天沿岸巡查");
  assert.ok(h.dom.win.document.activeElement === box.area);
  box.options.onCancel!();
  await h.settle();
  reactionButton(entry, "Dislike").click();
  await h.settle();
  const vote = reactionSign(entry, "Dislike");
  assert.equal(vote?.getAttribute("aria-pressed"), "true");
  assert.doesNotMatch(vote!.textContent!, /\d/);
  assert.equal(entry.querySelector('[aria-label="Who reacted"]'), null);
});

test("Escape closes the new comment card, keeps its draft and returns the keyboard to the note; an outside press leaves it open", { tags: ["comment.margin", "comment.write"] }, async t => {
  let note: HTMLInputElement | null = null;
  const h = await withMargin(t, {}, () => note?.focus());
  note = h.dom.win.document.createElement("input");
  h.dom.win.document.body.append(note);
  t.after(() => note?.remove());
  const file = await h.keyOf(A);
  const press = (event: Event) => h.owner.onOpen(null, { at: h.dom.win.document.body, event, ground: h.dom.host.home, life: h.dom.host.life });

  await h.world.finish(h.me.call(openNew, {}));
  await h.settle();
  h.renderPart(h.content()!.cards[0]!.draw);
  await h.settle();
  const draft = draftOf(h.me.me, { on: file });
  await h.world.finish(h.me.call(setDraft, { draft: JSON.stringify(draft), module: "comment", parts: [...draft], preview: "Unsent", text: "Unsent", sending: "k-margin-escape" }));
  await h.settle();

  press(new h.dom.win.Event("pointerdown"));
  await h.settle();
  assert.equal(h.content()?.open, "new", "an outside press leaves the new card open");
  assert.equal(h.dom.win.document.activeElement === h.write.here[0]!.area, true, "an outside press takes no keyboard");

  press(new h.dom.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await h.settle();
  assert.equal(h.content()?.open ?? null, null, "Escape closes the new card");
  assert.equal([...h.me.all(drafts)].some(row => row.preview === "Unsent" && row.parts[2] === "on"), true, "the draft of the closed card stays");
  assert.equal(h.dom.win.document.activeElement === note, true, "typing goes back to the note");
});
