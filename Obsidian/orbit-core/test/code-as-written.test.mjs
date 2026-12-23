import { test } from "node:test";
import assert from "node:assert/strict";
import { createDom } from "../../orbit-testkit/dom.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { copyCode, createMarkdownRenderer } from "./helpers/markdown-renderer.mjs";

const FENCE = "\x60\x60\x60", SHELL = "mysql team <dump.sql", PAGE = "<div>Hi</div>";
const PLACES = {
  "a numbered step": ["1. Load it:", "   "],
  "a list item indented with Tab": ["- Use this:", "\t"],
  "a quote": ["> As here:", "> "],
  "a callout": ["> [!tip] Types", "> "],
  "a quote in a list item": ["- > As here:", "  > "],
  "no list or quote": ["Use this:", ""],
};
const inside = ([first, indent], language, code) => [first, FENCE + language, ...code.split("\n"), FENCE].map((line, index) => (index ? indent : "") + line).join("\n");

class Component {
  addChild(child) { return child; }
  removeChild() {}
  register() {}
}

function reader(t, options) {
  const dom = createDom({ language: "en" }), drawing = createMarkdownRenderer(options);
  t.after(() => dom.dispose());
  const { source } = loader.createSandbox({ ...drawing.obsidian, Component });
  const { renderSafeMarkdown } = source("orbit-core/markdown/safe-markdown.js"), { liveMarkdown } = source("orbit-core/collab/comment-render.js");
  const show = draw => async text => {
    const box = dom.document.createElement("div");
    dom.document.body.append(box);
    await draw(text, box);
    return box;
  };
  return { ...drawing, dom, ways: {
    "a shared text": show((text, box) => renderSafeMarkdown({}, text, box, "Notes/a.md")),
    "a comment": show((text, box) => liveMarkdown({}, new Component(), box, "Notes/a.md").update(text)),
  } };
}

for (const [place, lines] of Object.entries(PLACES)) {
  test("the copy button of a code block copies the code that is shown, in " + place, async t => {
    const { ways } = reader(t);
    for (const [way, show] of Object.entries(ways)) for (const code of [SHELL, PAGE, "![shot](https://example.org/a.png)"]) {
      const box = await show(inside(lines, "sh", code));
      assert.deepEqual([box.querySelector("code").textContent, await copyCode(box)], [code + "\n", code], way);
    }
  });

  test("the tags of a code block are highlighted, in " + place, async t => {
    const { ways } = reader(t);
    for (const [way, show] of Object.entries(ways)) {
      const box = await show(inside(lines, "html", PAGE));
      assert.deepEqual([...box.querySelectorAll(".token.tag")].map(tag => tag.textContent), ["<div>", "</div>"], way);
    }
  });

  test("a diagram is drawn from its text as it was written, in " + place, async t => {
    const { ways, diagrams } = reader(t), diagram = "classDiagram\n<<interface>> Shape\n<<value_type2>> Size\nclass Size {\n<<value type>>\n}\nShape : <b>first</b><br/>second";
    for (const [way, show] of Object.entries(ways)) {
      await show(inside(lines, "mermaid", diagram));
      assert.equal(diagrams.pop(), diagram, way);
    }
  });
}

test("Obsidian's own steps are as before once a text is drawn, also when one of them fails", async t => {
  const { ways, steps, obsidian } = reader(t), before = [...steps];
  const text = inside(PLACES["a quote"], "html", PAGE);
  for (const show of Object.values(ways)) await show(text);
  assert.ok(steps.length === before.length && steps.every((step, index) => step === before[index]));
  const fails = () => { throw new Error("a post-processor failed"); };
  obsidian.MarkdownPreviewRenderer.registerPostProcessor(fails);
  for (const show of Object.values(ways)) assert.ok(!(await show(text)).querySelector("pre"));
  assert.equal(steps.length, before.length + 1);
});

test("a text that a step draws inside another one leaves out none of Obsidian's steps", async t => {
  const { ways, obsidian } = reader(t), text = inside(PLACES["a quote"], "html", PAGE);
  let started = false, inner = null;
  obsidian.MarkdownPreviewRenderer.registerPostProcessor(() => {
    if (started) return;
    started = true;
    inner = ways["a shared text"](text);
  });
  for (const box of [await ways["a comment"](text), await inner]) {
    assert.deepEqual([...box.querySelectorAll(".token.tag")].map(tag => tag.textContent), ["<div>", "</div>"]);
    assert.equal(await copyCode(box), PAGE);
  }
});

test("a note that is drawn while a comment waits for its highlighting keeps every character", async t => {
  let ready;
  const { ways, dom, obsidian } = reader(t, { highlighted: new Promise(resolve => { ready = resolve; }) });
  const comment = ways["a comment"](inside(PLACES["a quote"], "html", PAGE)), note = dom.document.createElement("div");
  dom.document.body.append(note);
  const drawn = obsidian.MarkdownRenderer.render({}, inside(PLACES["a quote"], "sh", "a\u2060b"), note);
  ready();
  await Promise.all([comment, drawn]);
  assert.deepEqual([note.querySelector("code").textContent, await copyCode(note)], ["a\u2060b\n", "a\u2060b"]);
});
