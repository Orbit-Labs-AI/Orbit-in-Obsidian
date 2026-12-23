import test from "node:test";
import assert from "node:assert/strict";
import { startDiagrams, settingsPath } from "./load-plugin.mjs";

function fakeMermaid(calls) {
  return {
    detectType: (text) => (/^\s*heatmap\b/i.test(text) ? "heatmap" : "flowchart-v2"),
    initialize() {},
    registerExternalDiagrams() {},
    async render(id, text, container) {
      calls.push({ id, width: container?.clientWidth || 0 });
      return { svg: `<svg id="${id}" width="300" height="180"></svg>`, diagramType: this.detectType(text) };
    },
  };
}

test("in Obsidian 1.14 a tooltip, menu or notice added to the body costs no query of the whole document, while popovers are still watched", async t => {
  const { plugin, doc, layout, clock } = await startDiagrams(t, { mermaid: fakeMermaid([]) });
  assert.ok(await plugin.loadRenderer());
  await layout();
  const queries = t.mock.method(doc.body, "querySelectorAll");
  for (const cls of ["tooltip", "menu", "notice-container"]) doc.body.createDiv(cls).remove();
  await clock.settle();
  assert.equal(queries.mock.callCount(), 0);
  const queued = [];
  const queue = plugin.queue.bind(plugin);
  plugin.queue = div => { queued.push(div); queue(div); };
  const popover = doc.body.createDiv("hover-popover");
  const diagram = popover.createDiv("mermaid");
  await clock.settle();
  assert.equal(queued.length, 1);
  assert.ok(queued[0] === diagram);
  popover.remove();
  await clock.settle();
  assert.equal(plugin.watchers.get(doc).containers.has(popover), false, "a removed popover is no longer watched");
  assert.equal(queries.mock.callCount(), 0);
});

test("a kept Mermaid drawing is keyed by its source, and by its width only for width-driven charts while fitting is on", async t => {
  const calls = [];
  const mermaid = fakeMermaid(calls);
  const { plugin, doc, dom } = await startDiagrams(t, { mermaid, files: { [settingsPath]: '{"fit":false}' } });
  assert.ok(await plugin.loadRenderer());
  const container = width => {
    const el = doc.body.createDiv();
    dom.place(el, { width });
    return el;
  };
  const heatmap = "heatmap\n  columns [A, B]\n  row R [1, 2]";
  await mermaid.render("id-aaaaaaaa", heatmap, container(400));
  await mermaid.render("id-bbbbbbbb", heatmap, container(800));
  assert.equal(calls.length, 1, "without fitting a heatmap is drawn the same at any width");
  for (const key of plugin.renderCache.keys()) assert.equal(key.includes(plugin.signature), false, "the palette signature is not part of the key");
});

test("Mermaid remembers only the last 400 successful drawings under the current theme", async t => {
  const mermaid = fakeMermaid([]);
  const slow = Promise.withResolvers();
  const original = mermaid.render;
  mermaid.render = async function (id, text, el) {
    if (text === "pending") await slow.promise;
    if (text === "broken") throw new Error("broken");
    return original.call(this, id, text, el);
  };
  t.after(() => slow.resolve());
  const { plugin, doc, unload } = await startDiagrams(t, { mermaid });
  assert.ok(await plugin.loadRenderer());
  const pending = mermaid.render("stale-id", "pending");
  doc.body.classList.add("theme-dark");
  plugin.themeEpoch++;
  plugin.refreshTheme();
  slow.resolve();
  await pending;
  assert.equal(plugin.sources.has("stale-id"), false);
  await assert.rejects(mermaid.render("failed-id", "broken"), /broken/);
  assert.equal(plugin.sources.has("failed-id"), false);
  for (let i = 0; i <= 400; i++) await mermaid.render(`diagram-${i}`, "flowchart LR\nA-->B");
  assert.equal(plugin.sources.size, 400);
  assert.equal(plugin.sources.has("diagram-0"), false);
  assert.equal(plugin.sources.has("diagram-400"), true);
  const late = mermaid.render("late-answer", "flowchart LR\nB-->D");
  await unload();
  await late;
  assert.equal(plugin.sources.size, 0);
  assert.equal(plugin.renderCache.size, 0);
});

test("heatmaps use the palette of the window that contains the SVG, including cached draws", async t => {
  const calls = [];
  const mermaid = fakeMermaid(calls);
  const { plugin, source, doc, workspace } = await startDiagrams(t, { mermaid });
  const { parseHeatmap } = source("diagrams/src/heatmap.js");
  const popout = workspace.getLeaf("window").view.containerEl.ownerDocument;
  popout.body.classList.add("theme-dark");
  assert.ok(await plugin.loadRenderer());
  const src = "heatmap\ncolumns [A]\nrow R [2]";
  const svg = popout.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("id", "popout-id");
  popout.body.appendChild(svg);
  const palette = plugin.paletteFor.bind(plugin);
  let dark;
  plugin.paletteFor = doc => {
    const entry = palette(doc);
    dark = entry.palette.dark;
    return entry;
  };
  plugin.drawHeatmap(parseHeatmap(src), "popout-id");
  assert.equal(dark, true);
  await mermaid.render("main-render", src, doc.createElement("div"));
  await mermaid.render("popout-render", src, popout.createElement("div"));
  assert.equal(calls.length, 2);
});

test("identical heatmap bodies keep their own front matter when the second drawing finishes first", async (t) => {
  const mermaid = fakeMermaid([]);
  const first = Promise.withResolvers(), parsed = Promise.withResolvers();
  let definition;
  mermaid.detectType = () => "heatmap";
  mermaid.registerExternalDiagrams = ([type]) => { definition = type; };
  mermaid.render = async (id, text) => {
    const { diagram } = await definition.loader();
    const body = text.split("---\n").at(-1);
    diagram.db.clear();
    diagram.db.setDiagramTitle(/title: (.*)/.exec(text)[1]);
    await diagram.parser.parse(body);
    if (id === "first-id") { parsed.resolve(); await first.promise; }
    diagram.renderer.draw(body, id, "1", diagram);
    return { svg: `<svg id="${id}"></svg>` };
  };
  t.after(() => first.resolve());
  const { plugin } = await startDiagrams(t, { mermaid });
  assert.ok(await plugin.loadRenderer());
  const titles = {};
  plugin.drawHeatmap = (model, id) => { titles[id] = model.title; };
  const draw = (id, title) => mermaid.render(id, `---\ntitle: ${title}\n---\nheatmap\ncolumns [A]\nrow R [2]`);
  const pending = draw("first-id", "Sales");
  await parsed.promise;
  await draw("second-id", "Costs");
  first.resolve();
  await pending;
  assert.deepEqual(titles, { "first-id": "Sales", "second-id": "Costs" });
});

test("Mermaid layout runs in the next frame of the diagram's own window", async t => {
  const { plugin, dom, win, clock } = await startDiagrams(t, { mermaid: fakeMermaid([]) });
  assert.ok(await plugin.loadRenderer());
  const popout = dom.openWindow();
  const mainFrames = t.mock.method(win, "requestAnimationFrame");
  const popoutFrames = t.mock.method(popout, "requestAnimationFrame");
  const laidOut = [];
  plugin.layoutAll = list => laidOut.push(...list);
  const diagram = popout.document.body.createDiv("markdown-preview-view").createDiv("mermaid");
  plugin.queue(diagram);
  plugin.queue(diagram);
  assert.equal(laidOut.length, 0);
  assert.equal(mainFrames.mock.callCount(), 0);
  assert.equal(popoutFrames.mock.callCount(), 1);
  await clock.frame();
  assert.equal(laidOut.length, 1);
  assert.ok(laidOut[0] === diagram);
});

test("a layout waiting for the frame of a popout window that closes runs on the main window instead, so later layouts are not held up", async t => {
  const { plugin, doc, workspace, clock, win } = await startDiagrams(t, { mermaid: fakeMermaid([]) });
  assert.ok(await plugin.loadRenderer());
  const leaf = workspace.getLeaf("window");
  const popout = leaf.view.containerEl.ownerDocument;
  const laidOut = [];
  plugin.layoutAll = list => laidOut.push(...list);
  const inPopout = popout.body.createDiv("markdown-preview-view").createDiv("mermaid");
  plugin.queue(inPopout);
  await clock.settle();
  assert.equal(laidOut.length, 0);
  assert.ok(plugin.queuedFrameWindow === popout.defaultView);
  await leaf.detach();
  assert.ok(plugin.queuedFrameWindow === win);
  await clock.frame();
  assert.equal(laidOut.length, 1);
  assert.ok(laidOut[0] === inPopout);
  const inMain = doc.body.createDiv("markdown-preview-view").createDiv("mermaid");
  plugin.queue(inMain);
  await clock.frame();
  assert.equal(laidOut.length, 2);
  assert.ok(laidOut[0] === inPopout && laidOut[1] === inMain);
});
