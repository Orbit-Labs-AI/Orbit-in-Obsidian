import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { FRAME_MS } from "../../orbit-testkit/clock.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { countWork, countingCrypto } from "./helpers/count-work.mjs";

const { hashed, builtins } = countingCrypto();
const sandbox = loader.createSandbox({}, { builtins });
const reveal = sandbox.source("orbit-core/collab/reveal.js");
const excerpt = sandbox.source("orbit-core/collab/excerpt.js");

function hashesDuring(run) {
  hashed.length = 0;
  run();
  return hashed.length;
}

const splitsOfWholeText = (text, run) => countWork(String.prototype, "split", () => { run(); }, (whole, [separator]) => (separator === "\n" && whole.length === text.length ? 1 : 0));

function page(t) {
  const host = createObsidian({ files: { "Notes/n.md": "One\n" } }), { source } = host.sandbox();
  t.after(host.dispose);
  return { ...host, flash: source("orbit-core/collab/flash.js"), reveal: source("orbit-core/collab/reveal.js") };
}

async function readingView(t) {
  const host = page(t), { dom, vault, workspace } = host, sections = [], scrolledTo = [];
  await host.start();
  const leaf = workspace.getLeaf();
  await leaf.openFile(vault.getFileByPath("Notes/n.md"));
  const { view } = leaf;
  await view.setMode(view.previewMode);
  Object.assign(view.previewMode, { renderer: { sections }, applyScroll: line => scrolledTo.push(line) });
  const render = (lineStart, lineEnd) => {
    const el = view.previewMode.containerEl.createDiv({ text: "Rendered" });
    sections.push({ lineStart, lineEnd, el });
    return el;
  };
  return { ...host, dom, view, render, scrolledTo };
}

function longNote(lines) {
  return Array.from({ length: lines }, (_, index) => (index % 10 === 0 ? `## Heading ${index}` : `- item ${index} with words`)).join("\n");
}

describe("flash leaf module", () => {
  it("flashElement lives in a module that loads no other module, and reveal.js hands out the same function", () => {
    const own = loader.createSandbox({}), { flashElement } = own.source("orbit-core/collab/flash.js");
    assert.deepEqual(own.loaded().map(file => path.basename(file)), ["flash.js"]);
    assert.ok(own.source("orbit-core/collab/reveal.js").flashElement === flashElement, "both modules share one function");
  });

  it("flashing the same element twice restarts its animation and keeps it for the whole second flash", t => {
    const { dom, clock, flash } = page(t), element = dom.document.body.createDiv(), marked = [];
    const isMarked = () => element.hasClass(flash.FLASH), duration = () => element.style.getPropertyValue(flash.FLASH_DURATION_PROPERTY);
    Object.defineProperty(element, "offsetWidth", { get() { marked.push(isMarked()); return 10; } });
    const start = () => {
      flash.flashElement(element, { flashMs: 1000, scroll: false });
      assert.equal(isMarked(), true);
    };
    start();
    clock.advanceSync(600);
    start();
    assert.deepEqual(marked, [false, false]);
    clock.advanceSync(999);
    assert.deepEqual([isMarked(), duration()], [true, "1000ms"]);
    clock.advanceSync(1);
    assert.deepEqual([isMarked(), duration()], [false, ""]);
  });

  it("a flash takes its rules from the kit's flash layer, inserted once per document, and injects no style of its own", t => {
    const { dom: { document }, flash } = page(t);
    const style = flash.ensureFlashStyle(document);
    assert.equal(style.getAttribute("data-orbit-kit"), flash.FLASH_LAYER);
    assert.ok(flash.ensureFlashStyle(document) === style, "the document keeps its style element");
    assert.ok(flash.flashElement(document.body.createDiv(), { scroll: false }));
    const layers = [...document.head.querySelectorAll("style")].map(node => node.getAttribute("data-orbit-kit"));
    assert.equal(layers.filter(layer => layer === flash.FLASH_LAYER).length, 1);
    assert.ok(layers.every(Boolean));
  });

  it("an element that cannot scroll into view still flashes", t => {
    const { dom, flash } = page(t), element = dom.document.body.createDiv();
    element.scrollIntoView = () => { throw new Error("detached"); };
    assert.equal(flash.flashElement(element), true);
    assert.equal(element.hasClass(flash.FLASH), true);
  });
});

describe("reading view flashes", () => {
  it("in a hidden window a reading-view flash returns at once and leaves no frame or timer behind", async t => {
    const { dom, clock, flash, reveal, view, render, scrolledTo } = await readingView(t), element = render(0, 3);
    dom.hide();
    const planned = clock.pending().length;
    assert.equal(await reveal.flashSections(view, [1]), 0);
    assert.equal(clock.pending().length, planned);
    assert.equal(element.hasClass(flash.CHANGE), false);
    assert.deepEqual(scrolledTo, [1]);
  });

  it("a section that renders after the first frame is flashed, through the window's frames", async t => {
    const { clock, flash, reveal, view, render } = await readingView(t), above = render(0, 3);
    const pending = reveal.flashSections(view, [5]);
    await clock.frame();
    const element = render(4, 6);
    await clock.frame();
    assert.deepEqual([above, element].map(section => section.hasClass(flash.CHANGE)), [false, true]);
    assert.equal(await clock.until(pending), 1);
  });

  it("a reading-view flash whose sections never render stops after SECTION_WAIT_MS", async t => {
    const { clock, reveal, view } = await readingView(t);
    let flashed = null;
    void reveal.flashSections(view, [2]).then(count => { flashed = count; });
    await clock.advance(reveal.SECTION_WAIT_MS - 1);
    assert.equal(flashed, null);
    await clock.advance(FRAME_MS);
    assert.equal(flashed, 0);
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
    assert.equal(splitsOfWholeText(texts.at(-1), () => excerpt.blocks(texts.at(-1))), 0, "a note that is too large for the cache pushes no other note out");
  });

  it("an excerpt never turns a nested item into code, closes what its cut left open and leaves Orbit's markers out", () => {
    const text = "- parent\n  - child item <!-- orbit-id:11111111-1111-4111-8111-111111111111 -->\n    more ^orbit-abc\n\n```js\nconst a = 1;\n";
    assert.equal(excerpt.excerptLines(text, 1).markdown, "- child item \n  more");
    assert.equal(excerpt.excerptLines(text, 5).markdown, "```js\nconst a = 1;\n```");
    assert.equal(excerpt.quoteMarkdown("$$\na + b\n$$\n", 3, 8), "$$\na + b\n$$");
  });
});
