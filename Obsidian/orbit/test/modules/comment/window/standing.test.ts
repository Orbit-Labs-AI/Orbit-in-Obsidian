import assert from "node:assert/strict";
import test from "node:test";
import { quoteOf, type PassageNow, type Shown } from "../../../../src/contracts/anchor.ts";
import { drawnQuote, saysOf } from "../../../../src/modules/comment/window/standing.ts";

const says = (now: Partial<PassageNow> & Pick<PassageNow, "is">, standing = "here") => saysOf({ standing: { is: standing }, now } as unknown as Shown);

test("a passage says only what is certain: nothing while it stands, plainly when it is lost", { tags: ["comment.passage-state"] }, () => {
  assert.deepEqual(says({ is: "here", words: "same", around: "same" }), {});
  assert.deepEqual(says({ is: "here", words: "same", around: "changed" }), { says: ["原文未变，所在段落改过", "Same words, but the paragraph around them changed"] });
  assert.deepEqual(says({ is: "here", words: "changed", around: "changed" }), { says: ["原文已改", "Passage changed"] });
  assert.deepEqual(says({ is: "unsure", why: "alike", among: [{ text: "a", headings: [] }, { text: "a", headings: [] }] }), { says: ["有 2 处可能是原文", "The passage may be in 2 places"], lost: true });
  assert.deepEqual(says({ is: "unsure", why: "alike", among: [{ text: "a", headings: [] }] }), { says: ["有 1 处可能是原文", "The passage may be in 1 place"], lost: true });
  for (const is of ["rewritten", "gone", "deleted", "on-its-way", "unknown"] as const) assert.equal(says({ is }).lost, true, is);
  assert.equal(says({ is: "gone" }, "looking").lost, undefined, "while it is still being looked for it isn't lost");
});

test("an excerpt reads as it is drawn, also when it begins or ends inside bold words", { tags: ["comment.passage-state"] }, () => {
  assert.equal(drawnQuote("**fee** is `40` [crowns](https://a.b)"), "fee is 40 crowns");
  assert.equal(drawnQuote("fee** is 40"), "fee is 40");
  assert.equal(drawnQuote("- [ ] Paint the mast\n- Count"), "Paint the mast\nCount");
  assert.equal(drawnQuote("![[boat.png]]"), "boat.png");
  assert.equal(quoteOf({ words: "The beginning", end: "the end" }), "The beginning … the end");
});
