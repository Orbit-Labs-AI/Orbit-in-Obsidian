import { test } from "node:test";
import assert from "node:assert/strict";
import { serviceScene } from "./helpers-service.mjs";

const PLAN = "Notes/plan.md";
const FORMULA = '<span class="math math-inline is-loaded"><mjx-container><mjx-math><mjx-mi></mjx-mi></mjx-math><mjx-assistive-mml><math><mi>x</mi></math></mjx-assistive-mml></mjx-container></span>';
const PICTURE = '<span class="internal-embed image-embed is-loaded"><img></span>';
const SECTIONS = [
  ["## Costs", '<h2 id="heading">Costs</h2>'],
  ["The budget is **1.2 million**.", '<p id="budget">The budget is <strong>1.2 million</strong>.</p>\n'],
  ["Li buys the parts.", '<p id="parts">Li buys the parts.</p>\n'],
  [
    "- First\n  - Part of the first\n- Second\n- The price is $x$\n- $x$ counts twice\n- Third",
    `<ul>\n<li id="first">First\n<ul>\n<li id="inner">Part of the first</li>\n</ul>\n</li>\n<li id="second">Second</li>\n<li id="price">The price is ${FORMULA}</li>\n<li id="twice">${FORMULA} counts twice</li>\n<li id="third">Third</li>\n</ul>\n`,
  ],
  [
    "> [!note] Hint\n> Ask Li.\n>\n> Then Wang.",
    '<div class="callout"><div class="callout-title"><div class="callout-icon"><svg></svg></div><div class="callout-title-inner" id="hint">Hint</div></div><div class="callout-content">\n<p id="ask">Ask Li.</p>\n<p id="then">Then Wang.</p>\n</div></div>\n',
  ],
  ["As drawn: ![[plan.png]]", `<p id="drawn">As drawn: ${PICTURE}</p>\n`],
  ["![[plan.png]] shows it.", `<p id="shows">${PICTURE} shows it.</p>\n`],
  ["We ship on Friday.", '<p id="ship">We ship on Friday.</p>\n'],
];
const PASSAGES = {
  heading: "Costs", budget: "The budget is **1.2 million**.", parts: "Li buys the parts.", first: "First", inner: "Part of the first", second: "Second",
  price: "The price is $x$", twice: "$x$ counts twice", third: "Third", hint: "Hint", ask: "Ask Li.", then: "Then Wang.", drawn: "As drawn: ![[plan.png]]", shows: "![[plan.png]] shows it.", ship: "We ship on Friday.",
};
const BLOCKS = [...Object.keys(PASSAGES), "linked"];

async function readingScene(t, sections = SECTIONS) {
  const text = sections.map(([source]) => source).join("\n\n") + "\n", scene = await serviceScene(t, { [PLAN]: text }), { host, app, vault, clock, plugin, api } = scene, { doc } = host, file = vault.getFileByPath(PLAN);
  const leaf = app.workspace.getLeaf("tab"), owner = new host.obsidian.Component();
  await leaf.openFile(file, { state: { mode: "preview" } });
  app.workspace.setActiveLeaf(leaf);
  const view = leaf.view.previewMode.containerEl, sizer = view.createDiv("markdown-preview-sizer");
  owner.load();
  host.cleanup.push(() => owner.unload());
  let line = 0;
  for (const [source, html] of sections) {
    const el = sizer.createDiv(), lineStart = line, lineEnd = line + source.split("\n").length - 1;
    el.innerHTML = html;
    line = lineEnd + 2;
    for (const run of host.postProcessors) run(el, { docId: "page", sourcePath: PLAN, addChild: child => owner.addChild(child), getSectionInfo: () => ({ text, lineStart, lineEnd }) });
  }
  sizer.createDiv("mod-footer").innerHTML = '<div>Linked mentions</div><div id="linked">Another page</div>';
  const settle = async () => { plugin.scheduleBubbles(); await clock.settle(); await clock.advance(300); };
  await settle();
  const block = id => view.querySelector("#" + id), words = id => [...block(id).childNodes].find(node => node.nodeType === 3 && node.data.trim());
  const range = (from, to) => { const made = doc.createRange(); made.setStart(...from); made.setEnd(...to); return made; };
  return {
    plugin, block, words, range,
    tripleClick: (id, end = [block(BLOCKS[BLOCKS.indexOf(id) + 1]), 0]) => range([block(id).firstChild, 0], end),
    async commentOn(chosen) {
      const selection = doc.getSelection();
      selection.removeAllRanges();
      selection.addRange(chosen);
      doc.dispatchEvent(new doc.defaultView.Event("pointerup"));
      if (!plugin.toolbars.get(doc)?.snapshot) return null;
      app.commands.executeCommandById("orbit-comments:comment-selection");
      await clock.settle();
      const open = plugin.composers(), taken = open.map(({ capture: { anchor } }) => text.slice(anchor.from, anchor.to));
      for (const composer of open) composer.close();
      return taken.join(" and ");
    },
    async threadOn(passage) {
      const { documentHash } = api.comments.document(PLAN), from = text.indexOf(passage), anchor = await api.comments.capture({ path: PLAN, expectedHash: documentHash, from, to: from + passage.length });
      const { id } = await clock.until(api.comments.add({ topicKind: "document", anchor, text: "Is this right?", expectedSourceHash: documentHash, expectedTopicHeads: [] }));
      await settle();
      return id;
    },
    threadsAt: chosen => host.core("reading-selection.js").readingThreadsAt(plugin, PLAN, chosen).map(({ id }) => id),
  };
}

test("In Reading view a triple click on a heading, a paragraph, a list item or a line of a callout comments on exactly that block", async t => {
  const scene = await readingScene(t), taken = {};
  for (const id of Object.keys(PASSAGES)) taken[id] = await scene.commentOn(scene.tripleClick(id));
  assert.deepEqual(taken, PASSAGES);
});

test("A selection in Reading view that ends inside a formula takes the whole formula and nothing behind it", async t => {
  const scene = await readingScene(t);
  assert.equal(await scene.commentOn(scene.tripleClick("price", [scene.block("price").querySelector("mi"), 0])), PASSAGES.price);
});

test("A formula or a picture that begins, ends or fills a list item is commented on with its own item only", async t => {
  const scene = await readingScene(t, [
    [
      "1. Area $x$\n2. ![[plan.png]]\n3. [ ] $x$ is open\n4. Sum\n   $$\n   x\n   $$\n5. Rest",
      `<ol>\n<li id="area">Area ${FORMULA}</li>\n<li id="picture">${PICTURE}</li>\n<li id="open"><input type="checkbox">${FORMULA} is open</li>\n<li id="sum"><p>Sum</p><div class="math math-block">${FORMULA}</div></li>\n<li id="rest">Rest</li>\n</ol>\n`,
    ],
  ]), taken = {}, whole = id => scene.range([scene.block(id), 0], [scene.block(id), scene.block(id).childNodes.length]);
  for (const id of ["area", "open", "sum", "rest"]) taken[id] = await scene.commentOn(whole(id));
  assert.deepEqual(taken, { area: "Area $x$", open: "$x$ is open", sum: "Sum\n   $$\n   x\n   $$", rest: "Rest" });
});

test("A selection in Reading view begins with the first character that it shows, not with the passage before it", async t => {
  const scene = await readingScene(t), end = id => [scene.words(id), scene.words(id).length];
  assert.equal(await scene.commentOn(scene.range(end("heading"), end("parts"))), PASSAGES.budget + "\n\n" + PASSAGES.parts);
  assert.equal(await scene.commentOn(scene.range(end("second"), end("price"))), PASSAGES.price.replace(" $x$", ""));
});

test("A selection in Reading view that shows no character offers no comment", async t => {
  const scene = await readingScene(t), { words, block, range } = scene;
  assert.equal(await scene.commentOn(range([words("parts"), words("parts").length], [block("first"), 0])), null);
});

test("The margin points to a thread in the selected list item, not to one in the items after it", async t => {
  const scene = await readingScene(t), id = await scene.threadOn("Third");
  assert.deepEqual(scene.threadsAt(scene.tripleClick("second")), []);
  assert.deepEqual(scene.threadsAt(scene.tripleClick("third")), [id]);
});
