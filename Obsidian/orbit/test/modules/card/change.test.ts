import assert from "node:assert/strict";
import { test } from "node:test";
import { cardModule, updateCard } from "../../../src/contracts/card.ts";
import { DELTA, desk, onEngine } from "../docmodel/desk.ts";

const card = { of: cardModule, load: () => import("../../../src/modules/card/index.ts") };
const url = "https://example.org/read";
const link = '[Read](' + url + ' "card")';
const wide = '[Read|440](' + url + ' "card")';
const at = { path: DELTA, line: 2, url };
const open = (text: string) => desk({ [DELTA]: text }, true, [card]);

test("card.update keeps BOM, CRLF, a repeated address and an unsaved edit in one undo step", { tags: ["card.agent", "card.width"] }, async t => {
  const one = await open("\uFEFF" + link + "\r\n> " + link + "\r\n");
  t.after(() => one.close());
  const pane = one.pages.open(DELTA);
  pane.type({ from: pane.state.doc.length, to: pane.state.doc.length, insert: "pending" });
  const before = pane.steps;
  const result = await one.world.finish(one.orbit.me.call(updateCard, { ...at, width: 440 }));
  assert.deepEqual(result.out, { changed: true, line: 2, card: true, width: 440 });
  assert.equal(one.pages.files.get(DELTA), "\uFEFF" + link + "\r\n> " + wide + "\r\npending");
  assert.equal(pane.steps, before + 1);
});

test("card.update relocates a unique link but refuses two alternatives or only fenced copies", { tags: ["card.agent", "card.respect-rules"] }, async t => {
  const one = await open("intro\nnew\n" + link);
  t.after(() => one.close());
  const call = () => one.world.finish(one.orbit.me.call(updateCard, { ...at, as: "link" }));
  assert.equal((await call()).out.line, 3);
  assert.equal(one.pages.files.get(DELTA), "intro\nnew\n[Read](" + url + ")");
  for (const tail of [link + "\n" + link, "~~~\n" + link + "\n~~~", "<!--\n" + link + "\n-->"]) {
    const text = "intro\nnew\n" + tail;
    one.pages.files.set(DELTA, text);
    await assert.rejects(call(), { code: "moved" });
    assert.equal(one.pages.files.get(DELTA), text);
  }
});

test("card.update recomputes against a pull before saving instead of overwriting a new title", { tags: ["card.agent", "card.respect-rules"] }, async t => {
  const one = await open("one\n" + link);
  t.after(() => one.close());
  const { beforeFile } = onEngine(one);
  const newer = "two\n" + link.replace('"card"', '"a title"');
  beforeFile(() => { one.pages.files.set(DELTA, newer); });
  await assert.rejects(one.world.finish(one.orbit.me.call(updateCard, { ...at, as: "link" })), { code: "titled" });
  assert.equal(one.pages.files.get(DELTA), newer);
});
