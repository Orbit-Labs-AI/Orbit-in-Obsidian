import { test } from "node:test";
import assert from "node:assert/strict";
import { commentsHost } from "./helpers-host.mjs";

const before = { hash: "1", text: "One\n\nTwo" }, after = { hash: "2", text: "New\n\nOne\n\nTwo" };

function drawnSection(shown) {
  let asked = 0;
  return { el: {}, get info() { asked++; return shown.now; }, asked: () => asked };
}

test("A section says where it stands in a text only when Obsidian shows that text, is asked once for each text, and keeps its place in the earlier one", t => {
  const { linesIn } = commentsHost(t).core("rendered-sections.js"), shown = { now: { text: before.text, lineStart: 2, lineEnd: 2 } }, section = drawnSection(shown);
  assert.equal(linesIn(section, after), null);
  assert.deepEqual({ ...linesIn(section, before) }, { text: before.text, lineStart: 2, lineEnd: 2 });
  shown.now = { text: after.text, lineStart: 4, lineEnd: 4 };
  const asked = section.asked();
  for (let look = 0; look < 5; look++) {
    assert.equal(linesIn(section, after).lineStart, 4);
    assert.equal(linesIn(section, before).lineStart, 2);
  }
  assert.equal(section.asked(), asked + 1);
  shown.now = null;
  assert.equal(linesIn(section, { hash: "3", text: "Two" }), null, "a section that left the page");
});

test("A note with Windows line ends and a byte order mark shows the text that its comments are placed in", t => {
  const { linesIn } = commentsHost(t).core("rendered-sections.js");
  assert.equal(linesIn({ el: {}, info: { text: "\uFEFFOne\r\n\r\nTwo", lineStart: 2, lineEnd: 2 } }, before).lineStart, 2);
});

test("The sections of a text come in its order, without those that Obsidian shows in another text", t => {
  const { sectionsIn } = commentsHost(t).core("rendered-sections.js"), at = (text, line) => ({ el: { line }, info: { text, lineStart: line, lineEnd: line } });
  assert.deepEqual(sectionsIn([at(before.text, 2), at(after.text, 4), at(before.text, 0)], before).map(({ info }) => info.lineStart), [0, 2]);
});

test("Waiting for Obsidian to draw a text looks again less and less often, ends by itself, starts anew for the next text and stops with the plugin", async t => {
  const { core, clock } = commentsHost(t), { DrawingWait } = core("rendered-sections.js"), looks = [];
  const started = clock.now(), wait = new DrawingWait(() => { looks.push(clock.now() - started); wait.start(); });
  wait.start();
  wait.start();
  await clock.advance(60000);
  assert.deepEqual(looks, [50, 150, 350, 750, 1550, 3150, 6350, 12750]);
  wait.restart();
  wait.start();
  await clock.advance(50);
  assert.equal(looks.length, 9);
  wait.stop();
  wait.start();
  await clock.advance(60000);
  assert.equal(looks.length, 9);
});
