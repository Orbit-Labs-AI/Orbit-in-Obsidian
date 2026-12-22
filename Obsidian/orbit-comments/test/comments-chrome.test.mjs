import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { loadMargin, railScene, topicOf, tick } from "./helpers-margin.mjs";

const require = createRequire(import.meta.url);
const buttons = require("../../orbit-core/comments/comment-panel.js");

const WAIT_PAST_HOT_DELAY_MS = 260;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const rect = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height, width, height });

function foldedRail({ autoFold = true } = {}) {
  const { margin } = loadMargin();
  const scene = railScene({ topics: [topicOf("t1")], settings: { marginAutoFold: autoFold }, width: 1400, contentRight: 800 });
  scene.plugin.sidebarCalls = [];
  scene.plugin.showSidebar = async options => { scene.plugin.sidebarCalls.push(options); return null; };
  const rail = new margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync(); rail.write(rail.read());
  rail.chip.rect = rect(1372, 0, 24, 40);
  rail.changes.rect = rect(1372, 44, 24, 24);
  return { scene, rail };
}

function rest(rail, x, y) {
  rail.pointer = { x, y, buttons: 0, inside: true, moved: true };
  rail.track();
}

test("the history and comments buttons show while the margin is folded, in a narrow pane and whenever the Comments sidebar is shown", () => {
  assert.equal(buttons.buttonsShown({ mode: "wide", folded: true }), true);
  assert.equal(buttons.buttonsShown({ mode: "compact", folded: false }), true);
  assert.equal(buttons.buttonsShown({ mode: "wide", folded: false, handedOff: true }), true);
  assert.equal(buttons.buttonsShown({ mode: "reserve", folded: false, handedOff: true }), true);
  assert.equal(buttons.buttonsShown({ mode: "wide", folded: false, handedOff: false }), false);
});

test("a point within the band around a visible page button is near it; a missing or empty button is never near", () => {
  const history = rect(1372, 44, 24, 24);
  assert.equal(buttons.nearButtons({ x: 1384, y: 56 }, [history]), true);
  assert.equal(buttons.nearButtons({ x: 1372 - buttons.BUTTON_BAND_PX, y: 56 }, [history]), true);
  assert.equal(buttons.nearButtons({ x: 1384, y: 68 + buttons.BUTTON_BAND_PX + 1 }, [history]), false);
  assert.equal(buttons.nearButtons({ x: 1384, y: 56 }, [undefined, rect(1372, 44, 0, 0)]), false);
  assert.equal(buttons.nearButtons(null, [history]), false);
});

test("the page's right edge unfolds the margin only when it is foldable, not gliding, not handed off to the sidebar and not near the page buttons", () => {
  assert.equal(buttons.edgeUnfolds({ foldable: true }), true);
  assert.equal(buttons.edgeUnfolds({ foldable: false }), false);
  assert.equal(buttons.edgeUnfolds({ foldable: true, handedOff: true }), false);
  assert.equal(buttons.edgeUnfolds({ foldable: true, gliding: true }), false);
  assert.equal(buttons.edgeUnfolds({ foldable: true, nearButtons: true }), false);
});

test("the comments button goes to the sidebar while the sidebar is shown, in a narrow pane and outside the shared workspace, and opens the margin otherwise", () => {
  assert.equal(buttons.commentsButtonAction({ mode: "wide", handedOff: true }), "sidebar");
  assert.equal(buttons.commentsButtonAction({ mode: "compact" }), "sidebar");
  assert.equal(buttons.commentsButtonAction({ mode: "wide", commentable: false }), "sidebar");
  assert.equal(buttons.commentsButtonAction({ mode: "wide" }), "margin");
});

test("while the Comments sidebar is shown, a pointer resting at the page's right edge or on either button leaves the margin folded and both buttons shown", async () => {
  const { rail } = foldedRail();
  rail.setHandedOff(true);
  for (const [x, y] of [[1390, 300], [1384, 20], [1384, 56]]) {
    rest(rail, x, y);
    await wait(WAIT_PAST_HOT_DELAY_MS);
    assert.equal(rail.unfolded, false, `resting at ${x},${y}`);
    assert.equal(rail.chip.hidden, false, `comments button at ${x},${y}`);
    assert.equal(rail.changes.hidden, false, `history button at ${x},${y}`);
  }
  rail.destroy();
});

test("with the sidebar closed, a pointer resting on the history button keeps both buttons, and resting elsewhere on the edge still unfolds the margin", async () => {
  const { rail } = foldedRail();
  rest(rail, 1384, 56);
  await wait(WAIT_PAST_HOT_DELAY_MS);
  assert.equal(rail.unfolded, false);
  assert.equal(rail.changes.hidden, false);
  assert.equal(rail.chip.hidden, false);
  rest(rail, 1390, 400);
  await wait(WAIT_PAST_HOT_DELAY_MS);
  assert.equal(rail.unfolded, true);
  rail.destroy();
});

test("while the sidebar is shown, the comments button opens the sidebar on the note with the focus instead of unfolding the margin", async () => {
  const { scene, rail } = foldedRail();
  rail.setHandedOff(true);
  rail.chip.emit("click", { detail: 1 });
  await tick(); await tick();
  assert.equal(rail.unfolded, false);
  assert.deepEqual(scene.plugin.sidebarCalls, [{ path: "a.md", focus: true }]);
  rail.destroy();
});

test("with the margin's auto-fold off, both buttons still show while the sidebar is shown", () => {
  const { rail } = foldedRail({ autoFold: false });
  assert.equal(rail.changes.hidden, true);
  rail.setHandedOff(true);
  assert.equal(rail.chip.hidden, false);
  assert.equal(rail.changes.hidden, false);
  rail.setHandedOff(false);
  assert.equal(rail.changes.hidden, true);
  rail.destroy();
});

const path = require("node:path");
const quotes = require("../../orbit-core/comments/comment-panel.js");
const { quoteMarkdown } = require("../../orbit-core/collab/excerpt.js");
const { host, cm, documentFixture, loadLocal, coreDir } = await import("./helpers-margin.mjs");

const NOTE = ["# Title", "", "Some **bold text** and ~~gone~~ and *slanted* here.", "", "| A | B |", "| - | - |", "| 1 | 2 |", "| 3 | 4 |", "", "> [!tip] Hint", "> first", "> second", "", "$$", "x^2", "$$", "", "Tail with ![[pic.png]] inside."].join("\n");
const at = (text, needle, shift = 0) => text.indexOf(needle) + shift;
const longNote = Array.from({ length: 400 }, (_, index) => `Line ${index + 1} of a long passage.`).join("\n");

test("a quote that starts or ends inside bold, struck or slanted text grows to the whole span, so no stray markers show", () => {
  assert.equal(quoteMarkdown(NOTE, at(NOTE, "bold", 2), at(NOTE, "text", 2)), "**bold text**");
  assert.equal(quoteMarkdown(NOTE, at(NOTE, "gone", 1), at(NOTE, "gone", 3)), "~~gone~~");
  assert.equal(quoteMarkdown(NOTE, at(NOTE, "slanted", 2), at(NOTE, "slanted", 4)), "*slanted*");
  assert.equal(quoteMarkdown("snake_case_name", 2, 9), "ake_cas");
  assert.equal(quoteMarkdown("**bold `code` end** tail", at("**bold `code` end** tail", "code", 1), 25), "**bold `code` end** tail");
});

test("a thread's quote takes the note's own text when it matches the stored quote, so a cut table, callout or embed renders whole", () => {
  const from = at(NOTE, "| 3"), to = at(NOTE, "> first", 7);
  const anchor = { mode: "text", from, to, quote: NOTE.slice(from, to), original: NOTE.slice(from, to) };
  const quote = quotes.threadQuote(anchor, NOTE);
  assert.equal(quote.source, "note");
  assert.match(quote.markdown, /^\| A \| B \|\n\| - \| - \|\n\| 3 \| 4 \|/);
  assert.match(quote.markdown, /> \[!tip\] Hint\n> first$/);
  assert.equal(quote.full, "");
  const embed = quotes.threadQuote({ mode: "text", from: at(NOTE, "pic", 1), to: at(NOTE, "pic", 3), quote: "ic" }, NOTE);
  assert.equal(embed.markdown, "![[pic.png]]");
});

test("without the note's text, or when the note changed under the passage, a thread's quote renders the stored quote", () => {
  const anchor = { mode: "text", from: 0, to: 7, quote: "# Title", original: "# Title" };
  assert.deepEqual(quotes.threadQuote(anchor, null), { markdown: "# Title", full: "", source: "quote" });
  assert.equal(quotes.threadQuote({ ...anchor, quote: "# Other" }, NOTE).source, "quote");
  assert.deepEqual(quotes.threadQuote({ mode: "text", from: null, to: null, quote: "", original: "gone text" }, NOTE), { markdown: "gone text", full: "", source: "original" });
  assert.deepEqual(quotes.threadQuote({ mode: "document", quote: "", original: "" }, NOTE), { markdown: "", full: "", source: "none" });
});

test("a long passage whose stored quote was cut in the middle renders whole from the note, with the full text kept for expanding", () => {
  const to = longNote.length, cut = `${longNote.slice(0, 700)}\n…\n${longNote.slice(to - 280)}`;
  assert.equal(quotes.sameQuote(longNote, cut), true);
  assert.equal(quotes.sameQuote(longNote.replace("Line 200", "Line 2OO"), `${longNote.slice(0, 700)}\n…\n${longNote.slice(to - 280, to - 1)}X`), false);
  const quote = quotes.threadQuote({ mode: "text", from: 0, to, quote: cut }, longNote);
  assert.equal(quote.source, "note");
  assert.ok(quote.markdown.length <= quotes.FOLDED_QUOTE_CHARS + 4);
  assert.ok(quote.markdown.endsWith("…"));
  assert.equal(quote.full, longNote);
});

test("a composer's or popover's quote uses the open note only when its hash matches the passage's place, and the stored quote otherwise", () => {
  const from = at(NOTE, "| 3"), to = at(NOTE, "| 3", 7), anchor = { kind: "range", path: "n.md", from, to, quote: NOTE.slice(from, to), documentHash: "h1" };
  assert.equal(quotes.anchorQuote(anchor, { text: NOTE, hash: "h1" }).source, "note");
  assert.match(quotes.anchorQuote(anchor, { text: NOTE, hash: "h1" }).markdown, /^\| A \| B \|/);
  assert.equal(quotes.anchorQuote(anchor, { text: NOTE, hash: "h2" }).source, "quote");
  const moved = { status: "attached", from, to, documentHash: "h2" };
  assert.equal(quotes.anchorQuote({ ...anchor, from: 0, to: 3 }, { text: NOTE, hash: "h2" }, moved).source, "note");
  assert.deepEqual(quotes.anchorQuote({ kind: "document", path: "n.md" }, { text: NOTE, hash: "h1" }), { markdown: "", full: "", source: "none" });
});

function foldScene() {
  const doc = documentFixture(), box = doc.createElement("div");
  doc.body.appendChild(box);
  const { foldQuote } = loadLocal(path.join(coreDir, "comment-panel.js"), host, { overrides: cm });
  return { doc, box, foldQuote };
}

test("a thread that is no longer followed names the reason: removed, replaced with its surroundings, or found more than once", () => {
  const ended = reason => quotes.followStatus({ state: "ended", endedAt: "0123456789", rule: "E1", reason }).detail;
  assert.match(ended("removed"), /Its text was removed\./);
  assert.match(ended("replaced"), /It was replaced together with the text around it\./);
  assert.match(ended("ambiguous"), /This passage appears more than once in the document\./);
});

test("a quote taller than its clamp becomes foldable; a click on it opens it in place and a second click folds it, and each change is reported", async () => {
  const { box, foldQuote } = foldScene();
  box.scrollHeight = 300; box.clientHeight = 100;
  const changes = [];
  const fold = foldQuote(box, { onToggle: (open, info) => changes.push([open, info.user]) });
  await wait(5);
  assert.equal(fold.foldable, true);
  box.emit("click");
  assert.equal(fold.expanded, true);
  assert.equal(box.classList.contains("is-expanded"), true);
  box.emit("click");
  assert.equal(fold.expanded, false);
  assert.deepEqual(changes, [[true, true], [false, true]]);
  fold.dispose();
});

test("a quote that fits is not foldable and a click on it is left to the card", async () => {
  const { box, foldQuote } = foldScene();
  box.scrollHeight = 60; box.clientHeight = 60;
  const fold = foldQuote(box);
  await wait(5);
  assert.equal(fold.foldable, false);
  let stopped = false;
  box.emit("click", { stopPropagation() { stopped = true; } });
  assert.equal(fold.expanded, false);
  assert.equal(stopped, false);
  fold.dispose();
});

test("a quote drawn again with its remembered open state starts open", async () => {
  const { box, foldQuote } = foldScene();
  box.scrollHeight = 300; box.clientHeight = 300;
  const fold = foldQuote(box, { expanded: true });
  await wait(5);
  assert.equal(fold.expanded, true);
  assert.equal(fold.foldable, true);
  assert.equal(box.classList.contains("is-expanded"), true);
  fold.dispose();
});
