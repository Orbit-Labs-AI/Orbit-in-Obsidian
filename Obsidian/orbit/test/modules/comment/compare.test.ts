import assert from "node:assert/strict";
import { test } from "node:test";
import { moveAnchor, passages, type AnchorKey, type Evidence, type Shown } from "../../../src/contracts/anchor.ts";
import { createComment, threads, type ThreadKey } from "../../../src/contracts/comment.ts";
import { nowAround, sideBySide, thenAround } from "../../../src/modules/comment/thread/compare.ts";
import { read, SINCE, watched } from "./anchor-stand.ts";
import { A, side } from "./side-stand.ts";

const evidence = (words: string, before = "", after = ""): Evidence => ({ ...read(words), before, after });
const compared = (then: Evidence, text: string, words: string) => { const from = text.indexOf(words); return sideBySide(thenAround(then), nowAround(text, { from, to: from + words.length })); };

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

/** What anchor says of the passages of the open note, told by the test. */
async function stand(t: Parameters<typeof side>[0]) {
  const h = await side(t, { texts: { [A]: "# Harbour\n\nBoats must pay 40 crowns in winter.\n" } }), file = await h.keyOf(A);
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

test("found, changed, gone and chosen anew are four different sentences, and what is unchanged says nothing", { tags: ["comment.passage-state", "anchor.not-found"] }, async t => {
  const h = await stand(t), note = () => h.view.all(".orbit-thread-passage-note").map(one => one.textContent).join();
  await h.tell({});
  await h.open(h.thread);
  assert.equal(note(), "");
  await h.tell({ now: { is: "here", version: SINCE, text: "45 crowns", length: 9, headings: [], words: "changed", around: "changed" } });
  assert.match(note(), /Passage changed/);
  await h.tell({ now: { is: "here", version: SINCE, text: "40 crowns", length: 9, headings: [], words: "same", around: "changed" } });
  assert.match(note(), /Same words, but the paragraph around them changed/);
  await h.tell({ standing: { is: "gone", near: null }, span: null, now: { is: "gone", version: SINCE, near: null, last: { version: "v0", at: "2026-12-01T10:00:00.000Z", text: "40 crowns" }, history: null } });
  assert.match(note(), /Not found again so far/);
  await h.view.press("Not found again so far");
  assert.match(h.view.text(), /Still there/);
  await h.tell({ standing: { is: "gone", near: null }, span: null, now: { is: "gone", version: SINCE, near: null, last: null, history: "no-source" } });
  assert.match(h.view.text(), /There is no edit history to check/, "without a history that is what it says, and no empty comparison");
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
