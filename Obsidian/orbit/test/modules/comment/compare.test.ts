import assert from "node:assert/strict";
import { test } from "node:test";
import { moveAnchor, passages, type AnchorKey, type Evidence, type PassageNow, type Shown, type Spot } from "../../../src/contracts/anchor.ts";
import { addPassage, createComment, threads, type ThreadKey } from "../../../src/contracts/comment.ts";
import { choicesOf } from "../../../src/modules/anchor/rules.ts";
import { nowAround, sideBySide, thenAround } from "../../../src/modules/comment/thread/compare.ts";
import { read, SINCE, told, watched } from "./anchor-stand.ts";
import { A, side, TEAM } from "./side-stand.ts";
import type { HarnessOptions } from "./wired.ts";

const evidence = (words: string, before = "", after = ""): Evidence => ({ ...read(words), before, after });
const compared = (then: Evidence, text: string, words: string) => { const from = text.indexOf(words); return sideBySide(thenAround(then), nowAround(text, { from, to: from + words.length }, then)); };

test("a word that went beside the commented number is seen, and nothing else is", { tags: ["anchor.around-changed", "anchor.compare"] }, () => {
  const then = evidence("40 crowns", "# Fees\n\nBoats must not pay ", " in winter.\n\nAnother paragraph.");
  assert.deepEqual(compared(then, "# Fees\n\nBoats must pay 40 crowns in winter.\n\nAnother paragraph, rewritten.\n", "40 crowns"),
    { before: "Boats must not pay 40 crowns in winter.", after: "Boats must pay 40 crowns in winter." });
});

test("where a long paragraph was cut, the cut is no change", { tags: ["anchor.compare"] }, () => {
  const long = Array.from({ length: 60 }, (_, at) => `word${at}`).join(" "), text = `${long} the fee is 40 crowns and ${long}`;
  const from = text.indexOf("40"), then = evidence("40", text.slice(from - 200, from), text.slice(from + 2, from + 202));
  const { before, after } = compared(then, text.replace("word1 ", "word1 and more ").replace("the fee is", "the fee is not"), "40");
  assert.match(before, /^….*the fee is 40 crowns and.*…$/s);
  assert.equal(after, before.replace("the fee is 40", "the fee is not 40"), "only the word that came is another");
});

test("tables, formulas, code and text from right to left are compared as they are written", { tags: ["anchor.compare"] }, () => {
  for (const [then, words, now] of [
    ["| Anna | 40 |", "40", "| Anna | 45 |"], ["$a^2 + b^2 = c^2$", "b^2", "$a^2 - b^2 = c^2$"], ["if (fee !== 40) pay()", "40", "if (fee === 40) pay()"], ["الرسوم ليست 40 كرونة", "40", "الرسوم 40 كرونة"],
  ] as const) {
    const at = then.indexOf(words), found = compared(evidence(words, then.slice(0, at), then.slice(at + words.length)), now, now.includes(words) ? words : "45");
    assert.deepEqual(found, { before: then, after: now });
  }
});

test("of a long passage its beginning and its end are compared, and its middle isn't taken for new", { tags: ["anchor.compare"] }, () => {
  const start = "begin ".repeat(100), end = " end".repeat(100), then: Evidence = { ...evidence(start), end, length: 9_000 };
  const text = start + "middle ".repeat(900) + end, at = { from: 0, to: text.length };
  const now = sideBySide(thenAround(then), nowAround(text, at, then));
  assert.equal(now.after, now.before);
  const { after } = sideBySide(thenAround(then), nowAround(text.replace("begin begin", "begin  anew"), at, then));
  assert.match(after, /^begin {2}anew begin/);
  assert.doesNotMatch(after, /middle/);
});

/** What anchor says of the passages of the open note, told by the test. */
async function stand(t: Parameters<typeof side>[0], options: HarnessOptions = {}) {
  const h = await side(t, { ...options, texts: options.texts ?? { [A]: "# Harbour\n\nBoats must pay 40 crowns in winter.\n" } });
  if (options.workspace) await h.share("");
  t.after(() => { told.now = []; });
  const file = await h.keyOf(A);
  await h.go(A);
  const { thread } = (await h.world.finish(h.me.call(createComment, { on: { passages: [{ at: `${file}/p/abc`, since: SINCE, span: { from: 26, to: 35 } }] }, text: "Is 40 right?" }))).out;
  const [anchor] = h.me.get(threads, thread)!.anchors as readonly AnchorKey[];
  const tell = async (shown: Partial<Shown>) => {
    const all = new Map([[anchor!, { target: null, choices: [], at: null, span: { from: 26, to: 35 }, version: SINCE, was: null, standing: { is: "here", at: null, words: "same", around: "same", proven: true }, now: { is: "here", version: SINCE, text: "40 crowns", length: 9, headings: [], words: "same", around: "same" }, ...shown } as Shown]]);
    for (const show of watched.get(file) ?? []) show(all);
    await h.settle();
  };
  const view = await h.open();
  const open = async (id: ThreadKey) => { view.row(id).click(); await h.settle(); };
  return { ...h, file, thread, anchor: anchor!, view, tell, open };
}

test("the comment and passage counts share one line, while Resolve stays below Reply", { tags: ["comment.passage-state", "comment.resolve", "comment.side-view"] }, async t => {
  const h = await stand(t);
  await h.tell({});
  await h.open(h.thread);
  await h.world.finish(h.me.call(addPassage, { thread: h.thread, on: { passages: [{ at: h.file, since: SINCE, span: { from: 11, to: 16 } }] } }));
  await h.settle();
  const head = h.view.all(".orbit-thread-head")[0]!;
  const about = head.querySelector(".orbit-thread-about")!;
  assert.match(about.textContent!, /^1 comment · /);
  assert.equal(about.querySelector(".orbit-disclosure-word")?.textContent?.trim(), "2 passages");
  assert.equal(head.querySelector(".orbit-thread-head-tools button"), null, "no back sign beside the facts line");
  await h.view.press("More actions");
  const footItems = [...h.view.el.ownerDocument.querySelectorAll('[role="menuitem"]')].map(one => one.textContent?.trim());
  assert.ok(footItems.includes("All threads"), "All threads stands in the foot menu: " + footItems.join(", "));
  await h.view.press("More actions");
  assert.equal(h.view.all(".orbit-thread-passage").length, 0);
  await h.view.press("2 passages");
  assert.equal(h.view.all(".orbit-thread[data-pointed] .orbit-thread-passage").length, 2);
  assert.match(h.view.all('.orbit-thread-foot-extra [data-words="shown"]')[0]!.textContent!, /Resolve/);
  await h.view.press("Resolve");
  assert.match(h.view.text(), /Reopen/);
});

test("found, changed, gone and chosen anew are four different sentences, and what is unchanged says nothing", { tags: ["comment.passage-state", "anchor.not-found"] }, async t => {
  const h = await stand(t), note = () => h.view.all(".orbit-thread-passage-note").map(one => one.textContent).join();
  await h.tell({});
  await h.open(h.thread);
  assert.equal(note(), "");
  await h.tell({ now: { is: "here", version: SINCE, text: "45 crowns", length: 9, headings: [], words: "changed", around: "changed" } });
  assert.match(note(), /Passage changed/);
  await h.tell({ now: { is: "here", version: SINCE, text: "40 crowns", length: 9, headings: [], words: "same", around: "changed" } });
  assert.match(note(), /Same words, but the paragraph around them changed/);
  const answer = (now: PassageNow) => { told.now = [{ anchor: h.anchor, choices: [], now }]; };
  answer({ is: "gone", version: SINCE, last: { version: "v0", at: "2026-12-01T10:00:00.000Z", text: "words 26 and more" } });
  await h.tell({ standing: { is: "gone", near: null }, span: null, now: { is: "gone", version: SINCE, near: null, last: null, history: null } });
  assert.match(note(), /Not found again so far/);
  await h.view.press("Not found again so far");
  assert.match(h.view.text(), /Still there.*When it was last there.*words 26 and more/s, "the day and the words of the last version that had it");
  for (const [history, said] of [["no-source", /There is no edit history to check/], ["not-here-yet", /aren’t on this device yet/], ["unreadable", /can’t be read/]] as const) {
    await h.view.press("Not found again so far");
    answer({ is: "gone", version: SINCE, last: null, history });
    await h.view.press("Not found again so far");
    assert.match(h.view.text(), said, "a sentence, and no empty comparison");
    assert.equal(h.view.all(".orbit-diff").length, 0);
  }
  await h.view.press("Not found again so far");
  answer({ is: "gone", version: SINCE, last: { version: "v0", at: "2026-12-01T10:00:00.000Z", text: "words 26" }, history: null });
  await h.view.press("Not found again so far");
  assert.match(h.view.text(), /Still there/, "a recent snapshot where the words stood as they were");
  assert.equal(h.view.all(".orbit-diff").length, 0, "the same words make no comparison");
  await h.view.press("Not found again so far");
  answer({ is: "gone", version: SINCE, last: { version: "v0", at: null, text: null }, history: "no-source" });
  await h.view.press("Not found again so far");
  assert.match(h.view.text(), /There is no edit history to check/, "the history sentence stands even when an earlier version is remembered");
  assert.equal(h.view.all(".orbit-diff").length, 0);
});

test("possible places are read below their heading, a formula as it was written, and one press takes one", { tags: ["comment.passage-state", "anchor.choose-again"] }, async t => {
  const h = await stand(t), spot = (from: number): Spot => ({ blocks: [{ kind: "paragraph", children: [] }], section: false, words: { from, to: from + 5 } });
  await h.tell({ span: null, standing: { is: "unsure", why: "alike", among: [spot(11), spot(26)] },
    now: { is: "unsure", version: SINCE, why: "alike", among: [{ text: "$\\frac{a}{b}$ of the fee", headings: ["Harbour {old}"] }, { text: "$$x$$", headings: [] }] } });
  await h.open(h.thread);
  await h.view.press("The passage may be in 2 places");
  assert.ok(h.view.text().includes("\\frac{a}{b}"), h.view.text());
  assert.match(h.view.text(), /Below “Harbour {old}”/);
  await h.view.press("It's this one");
  assert.equal(h.me.get(passages, h.anchor)!.chosen?.span?.from, 11);
});

test("two people who chose at the same time are both named with what they chose, and one press ends it", { tags: ["anchor.choose-again"] }, async t => {
  const h = await stand(t, TEAM), lin = await h.lin(), to = (from: number) => ({ anchor: h.anchor, to: { at: h.file, since: SINCE, span: { from, to: from + 5 } } });
  await lin.meet();
  await lin.call(moveAnchor, to(40));
  await h.world.finish(h.me.call(moveAnchor, to(11)));
  await lin.meet();
  const row = () => h.me.get(passages, h.anchor)!;
  assert.equal(row().$.open.length, 1);
  await h.tell({ span: null, choices: choicesOf(row(), h.me.wrote(passages, h.anchor, "chosen")), standing: { is: "unsure", why: "two-choices", among: [] }, now: { is: "unsure", version: SINCE, why: "two-choices", among: [] } });
  await h.open(h.thread);
  await h.view.press("Two different passages were chosen");
  const [mine, hers] = ["words 11", "words 40"].map(words => h.view.all(".orbit-action-row").find(one => one.textContent!.includes(words))!);
  assert.doesNotMatch(mine!.textContent!, /Lin Qiao/);
  assert.match(hers!.textContent!, /Lin Qiao/);
  hers!.querySelector("button")!.click();
  await h.settle();
  assert.deepEqual([row().$.open, row().chosen?.words], [[], "words 40"]);
});

test("a chosen passage names who chose it and leads back to the original", { tags: ["anchor.choose-again"] }, async t => {
  const h = await stand(t);
  await h.world.finish(h.me.call(moveAnchor, { anchor: h.anchor, to: { at: h.file, since: SINCE, span: { from: 11, to: 16 } } }));
  await h.tell({});
  await h.open(h.thread);
  assert.match(h.view.text(), /You chose the passage again/);
  await h.view.press("You chose the passage again");
  assert.match(h.view.text(), /Original passage/);
  await h.view.press("Go back to the original");
  assert.equal(h.me.get(passages, h.anchor)!.chosen ?? null, null);
});

test("a comparison stays open and follows a live edit of the passage", { tags: ["comment.passage-state", "anchor.compare"] }, async t => {
  const text = { [A]: "# Harbour\n\nBoats must pay 40 crowns in winter.\n" };
  const h = await stand(t, { texts: text });
  const diff = () => h.view.all(".orbit-diff").map(one => one.textContent).join(" ");
  await h.tell({ now: { is: "here", version: SINCE, text: "40 crowns", length: 9, headings: [], words: "same", around: "changed" } });
  await h.open(h.thread);
  await h.view.press("Same words, but the paragraph around them changed");
  assert.equal(h.view.all(".orbit-thread-passage-more").length, 1);
  assert.match(diff(), /40/);
  text[A] = "# Harbour\n\nBoats must pay 45 crowns in winter.\n";
  await h.tell({ now: { is: "here", version: SINCE, text: "45 crowns", length: 9, headings: [], words: "changed", around: "changed" } });
  assert.equal(h.view.all(".orbit-thread-passage-more").length, 1, "a live edit keeps the comparison open");
  assert.match(diff(), /45/);
  assert.doesNotMatch(diff(), /40/);
  await h.tell({ now: { is: "rewritten", version: SINCE, text: "45 crowns", headings: [] } });
  assert.equal(h.view.all(".orbit-thread-passage-more").length, 1, "a rewritten passage keeps it open");
  assert.match(diff(), /45/);
});

test("a comparison stays open when an answer in the middle of an edit says the passage is lost", { tags: ["comment.passage-state", "anchor.compare"] }, async t => {
  const text = { [A]: "# Harbour\n\nBoats must pay 40 crowns in winter.\n" };
  const h = await stand(t, { texts: text });
  const more = () => h.view.all(".orbit-thread-passage-more").length;
  const diff = () => h.view.all(".orbit-diff").map(one => one.textContent).join(" ");
  await h.tell({ now: { is: "here", version: SINCE, text: "40 crowns", length: 9, headings: [], words: "same", around: "changed" } });
  await h.open(h.thread);
  await h.view.press("Same words, but the paragraph around them changed");
  assert.equal(more(), 1);
  text[A] = "# Harbour\n\nBoats must pay 45 crowns in winter.\n";
  await h.tell({ standing: { is: "gone", near: null }, span: null, now: { is: "gone", version: SINCE, near: null, last: null, history: null } });
  assert.equal(more(), 0, "while the passage is lost, its story is folded");
  await h.tell({ now: { is: "here", version: SINCE, text: "45 crowns", length: 9, headings: [], words: "changed", around: "changed" } });
  assert.equal(more(), 1, "the comparison is open again when the passage is found");
  assert.match(diff(), /45/);
  assert.doesNotMatch(diff(), /40/);
});

test("a cleared comparison folds and forgets its cache, while a looking answer and a filtered place keep it open", { tags: ["comment.passage-state", "anchor.compare"] }, async t => {
  const h = await stand(t);
  const more = () => h.view.all(".orbit-thread-passage-more").length;
  const around = { is: "here", version: SINCE, text: "40 crowns", length: 9, headings: [], words: "same", around: "changed" } as const;
  await h.tell({ now: around });
  await h.open(h.thread);
  await h.view.press("Same words, but the paragraph around them changed");
  assert.equal(more(), 1);
  await h.tell({});
  assert.equal(more(), 0, "when nothing differs the story is gone");
  await h.tell({ now: { is: "here", version: SINCE, text: "40 crowns", length: 9, headings: [], words: "changed", around: "changed" } });
  assert.equal(more(), 0, "a different story does not reopen itself");
  assert.equal(h.view.all(".orbit-diff").length, 0, "no cached comparison is drawn");
  await h.view.press("Passage changed");
  assert.equal(more(), 1);
  assert.ok(h.view.all(".orbit-diff").length > 0);
  await h.tell({ standing: { is: "looking" }, now: { is: "unknown" } });
  await h.tell({ now: around });
  assert.equal(more(), 1, "a transient looking answer keeps the comparison open");
  await h.tell({ version: "v2", now: around });
  await h.tell({ now: around });
  assert.equal(more(), 1, "a place filtered out while its version is checked keeps the comparison open");
  assert.ok(h.view.all(".orbit-diff").length > 0);
});

test("undoing a lost passage folds its story and drops its remembered history", { tags: ["comment.passage-state", "anchor.not-found"] }, async t => {
  const h = await stand(t);
  const more = () => h.view.all(".orbit-thread-passage-more").length;
  await h.tell({});
  await h.open(h.thread);
  told.now = [{ anchor: h.anchor, choices: [], now: { is: "gone", version: SINCE, last: { version: "v0", at: "2026-12-01T10:00:00.000Z", text: "words 26 and more" } } }];
  await h.tell({ standing: { is: "gone", near: null }, span: null, now: { is: "gone", version: SINCE, near: null, last: null, history: null } });
  await h.view.press("Not found again so far");
  assert.equal(more(), 1);
  assert.match(h.view.text(), /Still there/);
  await h.tell({});
  assert.equal(more(), 0);
  told.now = [];
  await h.tell({ standing: { is: "gone", near: null }, span: null, now: { is: "gone", version: SINCE, near: null, last: null, history: null } });
  assert.equal(more(), 0, "losing the passage again does not reopen its story");
  await h.view.press("Not found again so far");
  assert.match(h.view.text(), /Checking the edit history/);
  assert.doesNotMatch(h.view.text(), /words 26 and more/);
});

test("a comparison begins folded after leaving the thread and coming back", { tags: ["comment.passage-state", "anchor.compare"] }, async t => {
  const h = await stand(t);
  const story = "Same words, but the paragraph around them changed";
  const more = () => h.view.all(".orbit-thread-passage-more").length;
  await h.tell({ now: { is: "here", version: SINCE, text: "40 crowns", length: 9, headings: [], words: "same", around: "changed" } });
  await h.open(h.thread);
  assert.equal(more(), 0, "a story begins folded");
  await h.view.press(story);
  assert.equal(more(), 1, "one press opens it");
  await h.view.press("More actions");
  await h.view.press("All threads");
  assert.match(h.view.text(), /Is 40 right\?/);
  h.view.row(h.thread).click();
  await h.settle();
  assert.equal(more(), 0, "coming back to the thread, the story is folded again");
  await h.view.press(story);
  assert.equal(more(), 1, "one press opens it again");
  assert.ok(h.view.all(".orbit-diff").length > 0, "the comparison is drawn");
});

test("a passage chosen anew begins with its story folded after its loss is undone", { tags: ["comment.passage-state", "anchor.choose-again"] }, async t => {
  const h = await stand(t);
  const more = () => h.view.all(".orbit-thread-passage-more").length;
  await h.tell({});
  await h.open(h.thread);
  told.now = [{ anchor: h.anchor, choices: [], now: { is: "gone", version: SINCE, last: { version: "v0", at: "2026-12-01T10:00:00.000Z", text: "words 26 and more" } } }];
  await h.tell({ standing: { is: "gone", near: null }, span: null, now: { is: "gone", version: SINCE, near: null, last: null, history: null } });
  await h.view.press("Not found again so far");
  assert.equal(more(), 1, "the lost story is open");
  await h.tell({});
  assert.equal(more(), 0, "once nothing is wrong, its story has gone");
  await h.world.finish(h.me.call(moveAnchor, { anchor: h.anchor, to: { at: h.file, since: SINCE, span: { from: 11, to: 16 } } }));
  await h.tell({});
  assert.match(h.view.text(), /You chose the passage again/);
  assert.equal(more(), 0, "the story of the new choice begins folded");
  await h.view.press("You chose the passage again");
  assert.match(h.view.text(), /Original passage/);
});
