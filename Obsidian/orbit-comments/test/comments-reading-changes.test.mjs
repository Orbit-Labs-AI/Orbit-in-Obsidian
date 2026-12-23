import { test } from "node:test";
import assert from "node:assert/strict";
import { readingPage, readingScene } from "./helpers-reading.mjs";

const PLAN = "Notes/plan.md";
const PASSAGES = ["The budget is 1.2 million, paid in three parts.", "Li buys the parts, Wang accepts them.", "We ship on 15 March.", "Risk: the supplier may be two weeks late."];
const STALE = "Rendered passage is stale. Reopen the source before commenting.";
const pageOf = (...passages) => passages.join("\n\n") + "\n";
const CHANGES = {
  "a paragraph was added above": ["Legal must read the contract first.", ...PASSAGES],
  "the first paragraph was removed": PASSAGES.slice(1),
};

const planScene = (t, options) => readingScene(t, { path: PLAN, text: pageOf(...PASSAGES), ...options });

for (const [change, passages] of Object.entries(CHANGES)) {
  test(`In Reading view a comment is written on the passage that was selected or pressed after ${change}`, async t => {
    const scene = await planScene(t);
    await scene.change(pageOf(...passages));
    for (const words of passages) {
      assert.equal(await scene.comment(words), words, "selected");
      assert.equal(await scene.press(words), words, "pressed");
    }
    assert.deepEqual(scene.notices(), []);
  });

  test(`In Reading view a comment stays at its own passage, in the text and in the margin, after ${change}`, async t => {
    const scene = await planScene(t);
    await scene.commentOn(PASSAGES[2]);
    assert.deepEqual([scene.marked(), scene.cards()], [[PASSAGES[2]], [PASSAGES[2]]]);
    await scene.change(pageOf(...passages));
    assert.deepEqual([scene.marked(), scene.cards()], [[PASSAGES[2]], [PASSAGES[2]]]);
  });

  test(`In Reading view the structure that is framed is the one that is commented on after ${change}`, async t => {
    const scene = await planScene(t);
    await scene.change(pageOf(...passages));
    for (const words of passages) {
      await scene.run("comment-structure");
      await scene.choose(words);
      assert.equal(scene.boxed(), words, "framed");
      await scene.plugin.structureMode.comment();
      await scene.settle();
      assert.equal(scene.taken(), words, "commented on");
    }
  });
}

test("While Obsidian still shows the earlier text of a page no comment is written or drawn at another passage, and everything returns by itself once it has drawn the new one", async t => {
  const scene = await planScene(t), apart = PASSAGES.join("\n\n\n\n") + "\n";
  await scene.commentOn(PASSAGES[2]);
  await scene.change(apart, { drawn: false });
  assert.deepEqual([scene.marked(), scene.cards()], [[], []]);
  assert.equal(await scene.comment(PASSAGES[1]), null);
  assert.equal(await scene.press(PASSAGES[1]), null);
  assert.deepEqual(scene.notices().map(text => text.includes(STALE)), [true, true]);
  await scene.clock.advance(2000);
  scene.page.draw();
  await scene.clock.advance(5000);
  assert.deepEqual([scene.marked(), scene.cards()], [[PASSAGES[2]], [PASSAGES[2]]]);
  await scene.run("comment-selection");
  assert.equal(scene.taken(), PASSAGES[1], "the passage that was still selected");
  assert.equal(await scene.press(PASSAGES[3]), PASSAGES[3]);
});

test("Of two passages with the same words a comment is written on the one that is selected, also when a change above arrives after it was selected", async t => {
  const SAME = "To be decided.", before = pageOf(SAME, ...PASSAGES, SAME), after = pageOf("Legal must read the contract first.", SAME, ...PASSAGES, SAME);
  const scene = await planScene(t, { text: before }), { doc } = scene.host, selection = doc.getSelection();
  for (const place of ["indexOf", "lastIndexOf"]) {
    await scene.change(before);
    const same = scene.page.sections.filter(({ html }) => html === SAME), words = same.at(place === "indexOf" ? 0 : -1).el.querySelector("p").firstChild, range = doc.createRange();
    range.selectNodeContents(words);
    selection.removeAllRanges();
    selection.addRange(range);
    await scene.change(after);
    await scene.run("comment-selection");
    const [{ capture: { anchor } }] = scene.plugin.composers();
    assert.deepEqual([anchor.quote, anchor.from], [SAME, after[place](SAME)]);
    scene.taken();
  }
});

test("A Reading pane that is ahead of the file, because somebody types in another pane, keeps the comments of the passages that did not change", async t => {
  const scene = await planScene(t);
  await scene.commentOn(PASSAGES[2]);
  scene.page.draw(pageOf("A sentence that is being typed", ...PASSAGES));
  await scene.settle();
  assert.deepEqual([scene.marked(), scene.cards()], [[PASSAGES[2]], [PASSAGES[2]]]);
  assert.equal(await scene.comment("A sentence that is being typed"), null);
});

test("A passage selected in an embedded part of an open page is never commented on at another place", async t => {
  const scene = await planScene(t), { scroller, plugin } = scene;
  const inner = scroller.createDiv("markdown-embed").createDiv("markdown-preview-view"), part = readingPage(scene.host, { container: inner, path: PLAN, text: PASSAGES.slice(2).join("\n\n"), top: 400 });
  scene.host.cleanup.push(() => part.close());
  part.draw();
  await scene.settle();
  scene.selectIn(part, PASSAGES[3]);
  await scene.run("comment-selection");
  assert.equal(scene.taken(), null);
  assert.ok(scene.notices().at(-1)?.includes(STALE));
  assert.ok(plugin.active);
});

test("The margin shows the comment of a passage that was scrolled into view after the page was drawn", async t => {
  const scene = await planScene(t, { shown: 2 }), [rail] = scene.plugin.rails;
  await scene.commentOn(PASSAGES[3]);
  assert.deepEqual(scene.cards(), []);
  scene.page.show();
  rail.place();
  await scene.settle();
  assert.deepEqual(scene.cards(), [PASSAGES[3]]);
});
