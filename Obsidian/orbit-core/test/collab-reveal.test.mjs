import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

import { createEnvironment } from "./helpers/kit-dom.mjs";
import { createClock, createWindow } from "./helpers/runtime-host.mjs";

const require = createRequire(import.meta.url);
const crypto = require("node:crypto");
const flash = require("../collab/flash.js");
const reveal = require("../collab/reveal.js");
const excerpt = require("../collab/excerpt.js");

function hashesDuring(run) {
  const original = crypto.Hash.prototype.update;
  let count = 0;
  crypto.Hash.prototype.update = function (...args) {
    count++;
    return original.apply(this, args);
  };
  try {
    run();
  } finally {
    crypto.Hash.prototype.update = original;
  }
  return count;
}

function splitsOfWholeText(text, run) {
  const original = String.prototype.split;
  let count = 0;
  String.prototype.split = function (...args) {
    if (args[0] === "\n" && this.length === text.length) count++;
    return original.apply(this, args);
  };
  try {
    run();
  } finally {
    String.prototype.split = original;
  }
  return count;
}

function sectionElement(ownerDocument) {
  const classes = new Set();
  return {
    ownerDocument,
    isConnected: true,
    offsetHeight: 20,
    offsetWidth: 100,
    classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    style: { setProperty() {}, removeProperty() {} },
    scrollIntoView() {},
  };
}

function readingView(win, sections) {
  let scrolls = 0;
  return {
    view: { containerEl: { ownerDocument: win.document }, previewMode: { applyScroll() { scrolls++; }, renderer: { sections } } },
    scrolls: () => scrolls,
  };
}

function longNote(lines) {
  return Array.from({ length: lines }, (_, index) => (index % 10 === 0 ? `## Heading ${index}` : `- item ${index} with words`)).join("\n");
}

describe("flash leaf module", () => {
  it("flashElement lives in a module that loads no other module, and reveal.js hands out the same function", () => {
    const source = fs.readFileSync(new URL("../collab/flash.js", import.meta.url), "utf8");
    const required = [];
    const module = { exports: {} };
    new Function("require", "module", "exports", source)(name => { required.push(name); return {}; }, module, module.exports);
    assert.deepEqual(required, []);
    assert.equal(typeof module.exports.flashElement, "function");
    assert.strictEqual(reveal.flashElement, flash.flashElement);
  });

  it("flashing the same element twice restarts its animation and keeps it for the whole second flash", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const env = createEnvironment();
    const element = env.element("div");
    let widthReads = 0;
    const steps = [];
    Object.defineProperty(element, "offsetWidth", { get() { widthReads++; steps.push("read"); return 10; } });
    const { add, remove } = element.classList;
    element.classList.add = name => { steps.push(`add ${name}`); add(name); };
    element.classList.remove = name => { steps.push(`remove ${name}`); remove(name); };
    flash.flashElement(element, { flashMs: 1000, scroll: false });
    t.mock.timers.tick(600);
    flash.flashElement(element, { flashMs: 1000, scroll: false });
    assert.deepEqual(steps.slice(-3), ["remove orbit-reveal-flash", "read", "add orbit-reveal-flash"]);
    t.mock.timers.tick(600);
    assert.equal(element.classList.contains(flash.FLASH), true);
    assert.equal(element.style[flash.FLASH_DURATION_PROPERTY], "1000ms");
    t.mock.timers.tick(400);
    assert.equal(element.classList.contains(flash.FLASH), false);
    assert.equal(element.style[flash.FLASH_DURATION_PROPERTY], undefined);
    assert.equal(widthReads, 2);
  });

  it("a flash takes its rules from the kit's flash layer, inserted once per document, and injects no style of its own", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const env = createEnvironment();
    const style = flash.ensureFlashStyle(env.doc);
    assert.equal(style.getAttribute("data-orbit-kit"), flash.FLASH_LAYER);
    assert.strictEqual(flash.ensureFlashStyle(env.doc), style);
    assert.ok(flash.flashElement(env.element("div"), { scroll: false }));
    const layers = [...env.doc.head.querySelectorAll("style")].map(node => node.getAttribute("data-orbit-kit"));
    assert.equal(layers.filter(layer => layer === flash.FLASH_LAYER).length, 1);
    assert.ok(layers.every(Boolean));
  });

  it("an element that cannot scroll into view still flashes", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const env = createEnvironment();
    const element = env.element("div");
    element.scrollIntoView = () => { throw new Error("detached"); };
    assert.equal(flash.flashElement(element), true);
    assert.equal(element.classList.contains(flash.FLASH), true);
  });
});

describe("reading view flashes", () => {
  it("in a hidden window a reading-view flash returns at once and leaves no frame or timer behind", async () => {
    const clock = createClock();
    const win = createWindow(clock, { hidden: true });
    const { view, scrolls } = readingView(win, [{ lineStart: 0, lineEnd: 3, el: sectionElement(win.document) }]);
    assert.equal(await reveal.flashSections(view, [1]), 0);
    assert.deepEqual(clock.pending(), { timers: 0, frames: 0, idles: 0 });
    assert.equal(scrolls(), 1);
  });

  it("a section that renders after the first frame is flashed, through the window's frames", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const clock = createClock();
    const win = createWindow(clock);
    const sections = [];
    const { view } = readingView(win, sections);
    const pending = reveal.flashSections(view, [5]);
    assert.equal(await clock.frame(), 1);
    const element = sectionElement(win.document);
    sections.push({ lineStart: 4, lineEnd: 6, el: element });
    assert.equal(await clock.frame(), 1);
    assert.equal(element.classList.contains(flash.CHANGE), true);
    await clock.advance(301);
    await clock.frame();
    assert.equal(await pending, 1);
  });

  it("a reading-view flash whose sections never render stops after SECTION_WAIT_MS", async () => {
    const clock = createClock();
    const win = createWindow(clock);
    const { view } = readingView(win, []);
    let settled = false;
    const pending = reveal.flashSections(view, [2]).then(result => { settled = true; return result; });
    await clock.advance(reveal.SECTION_WAIT_MS - 1);
    assert.equal(settled, false);
    await clock.advance(1);
    await clock.frame();
    assert.equal(await pending, 0);
  });
});

describe("finding a target again", () => {
  it("a target whose line still holds its text costs the hashes of that line and its block only", () => {
    const text = longNote(3000);
    const keys = reveal.contentKeys(text, 1234);
    const target = { line: 1234, ...keys };
    let found = null;
    assert.ok(hashesDuring(() => { found = reveal.resolveTarget(text, target); }) <= 2);
    assert.deepEqual([found.line, found.found, found.exact], [1234, "key", true]);
  });

  it("a note's content keys are hashed once per text, however many targets are found in it", () => {
    const text = longNote(3000);
    const keys = reveal.contentKeys(text, 2000);
    const first = hashesDuring(() => reveal.resolveTarget(text, { line: 10, ...keys }));
    const again = hashesDuring(() => reveal.resolveTarget(text, { line: 20, ...keys }));
    assert.ok(first > 0);
    assert.equal(again, 0);
    assert.equal(reveal.resolveTarget(text, { line: 20, ...keys }).line, 2000);
  });

  it("a stale quote offset still finds the nearest table row after hundreds of identical cells", () => {
    const text = Array.from({ length: 700 }, (_, i) => `Row ${i} | Pending`).join("\n");
    const quote = "Pending", line = 649, at = text.indexOf(quote, text.indexOf("Row 649 |"));
    const found = reveal.resolveTarget(text, { quote, line, from: at - 1, to: at + quote.length - 1 });
    assert.deepEqual([found.found, found.exact, found.line, found.from, found.to], ["quote", false, line, at, at + quote.length]);
  });

  it("equally near quotes choose the first offset on the earlier line, including overlapping matches", () => {
    const text = "aaaa\ngap\naaa", quote = "aaa";
    assert.equal(reveal.resolveTarget(text, { quote, from: 5 }).from, 0);
    assert.equal(reveal.resolveTarget(text, { quote, line: 2 }).from, 9);
  });

  it("a moved line is still found by its key, nearest to the hint, and marked as not exact", () => {
    const text = longNote(200);
    const keys = reveal.contentKeys(text, 51);
    const moved = `inserted\ninserted\n${text}`;
    const found = reveal.resolveTarget(moved, { line: 51, ...keys });
    assert.deepEqual([found.line, found.found, found.exact], [53, "key", false]);
  });
});

describe("note excerpts", () => {
  it("a display math block closed after content on its opening line ends on that line", () => {
    assert.deepEqual(excerpt.blocks("$$x$$ is famous\n\nNext paragraph\n").map(block => [block.type, block.start, block.end]), [["math", 0, 0], ["paragraph", 2, 2]]);
    assert.deepEqual(excerpt.blocks("$$\na\nb$$\n\nNext\n").map(block => [block.type, block.start, block.end]), [["math", 0, 2], ["paragraph", 4, 4]]);
  });

  it("the excerpts and quotes of one note text split and parse it once", () => {
    const text = `${longNote(3000)}\n`;
    const splits = splitsOfWholeText(text, () => {
      for (let index = 0; index < 50; index++) {
        excerpt.excerptLines(text, index * 50);
        excerpt.quoteMarkdown(text, index * 400, index * 400 + 30);
      }
    });
    assert.equal(splits, 1);
  });

  it("the note cache keeps the newest notes within its entry and character budgets", () => {
    const texts = Array.from({ length: excerpt.NOTE_MODEL_CACHE_ENTRIES + 1 }, (_, index) => `${longNote(50)}\nnote ${index}\n`);
    for (const text of texts) excerpt.blocks(text);
    assert.equal(splitsOfWholeText(texts.at(-1), () => excerpt.blocks(texts.at(-1))), 0);
    assert.equal(splitsOfWholeText(texts[0], () => excerpt.blocks(texts[0])), 1);
    const oversized = "x\n".repeat(excerpt.NOTE_MODEL_CACHE_MAX_CHARS / 2 + 1);
    assert.equal(splitsOfWholeText(oversized, () => { excerpt.blocks(oversized); excerpt.blocks(oversized); }), 2);
  });

  it("an excerpt never turns a nested item into code, closes what its cut left open and leaves Orbit's markers out", () => {
    const text = "- parent\n  - child item <!-- orbit-id:11111111-1111-4111-8111-111111111111 -->\n    more ^orbit-abc\n\n```js\nconst a = 1;\n";
    assert.equal(excerpt.excerptLines(text, 1).markdown, "- child item \n  more");
    assert.equal(excerpt.excerptLines(text, 5).markdown, "```js\nconst a = 1;\n```");
    assert.equal(excerpt.quoteMarkdown("$$\na + b\n$$\n", 3, 8), "$$\na + b\n$$");
  });
});
