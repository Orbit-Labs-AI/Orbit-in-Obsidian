import assert from "node:assert/strict";
import { test } from "node:test";
import { identityWith, team } from "./vault-device.mjs";

class Node {}

async function dragging(t, options) {
  const { d, identity } = await team(t, { globals: { Node, Element: Node }, ...options });
  const { access } = identity.plugin.api;
  const { can } = access;
  const listeners = new Map();
  const labels = [];
  const row = new Node();
  const list = { contains: node => node === row };
  const container = { addEventListener: (type, run) => listeners.set(type, run), removeEventListener() {} };
  const drag = { d, identity, labels, questions: 0, target: "" };
  access.can = (...args) => { drag.questions += 1; return can(...args); };
  d.plugin.containerOf = () => container;
  d.plugin._dropPlace = () => ({ folder: d.item(drag.target), el: row, area: false });
  d.plugin.watchDrops({ navFileContainerEl: list, fileItems: {} });
  Object.assign(d.app.dragManager, { setAction: label => labels.push(label), updateHover() {} });
  drag.start = path => { d.app.dragManager.draggable = { type: "file", file: d.item(path) }; };
  drag.send = async type => {
    listeners.get(type)({ type, target: row, dataTransfer: {}, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
    await d.settle();
  };
  drag.over = async (path, times = 1) => {
    drag.target = path;
    for (let index = 0; index < times; index += 1) listeners.get("dragover")({ type: "dragover", target: row, dataTransfer: {}, preventDefault() {}, stopImmediatePropagation() {} });
    return labels.at(-1);
  };
  return drag;
}

test("a drag asks for the rights once for each folder it passes, however long it hovers, and the drop asks again", async t => {
  const pages = Object.fromEntries(Array.from({ length: 40 }, (_, index) => ["Work/Plan/p" + index + ".md", "text " + index]));
  const drag = await dragging(t, { files: { ...pages, "Third/c.md": "c" } });
  const { d, identity } = drag;
  drag.start("Work/Plan");
  await drag.over("Other");
  const first = drag.questions;
  assert.ok(first > 40, "the pages inside are asked for");
  await drag.over("Other", 50);
  await drag.over("Third");
  await drag.over("Other", 50);
  assert.ok(drag.questions <= first * 2, drag.questions + " questions");
  identity.state.rules = { "Other/": { owners: ["ann"], editors: [] } };
  await drag.send("drop");
  assert.equal(d.text("Work/Plan/p1.md"), "text 1", "rights lost during the drag count");
  assert.match(d.lastNotice().message, /ann/);
  drag.start("Work/Plan");
  assert.match(await drag.over("Other"), /ann/, "the next drag asks anew");
});

test("dragging a legacy note onto the archive needs no section rule, but other cross-section drops still do", async t => {
  const note = "---\nworkspace: human\n---\nKeep";
  const rules = "/Archive\n/Other\n";
  const drag = await dragging(t, { files: { ".split-explorer": rules, "Work/a.md": note, "Archive/log/x.md": "x" } });
  const { d } = drag;
  d.plugin.viewSection = () => "agent";
  drag.start("Work/a.md");
  assert.match(await drag.over("Other"), /maint/);
  await drag.over("Archive");
  await drag.send("drop");
  assert.equal(d.text("Archive/Work/a.md"), note);
  assert.equal(d.text(".split-explorer"), rules);
});

test("a drop where the item already is says so at the pointer only, and other refused drops say why", async t => {
  const { d, ...drag } = await dragging(t, { identity: identityWith({ actor: "maint" }), files: { "Work/Plan/p.md": "p" } });
  drag.start("Work/a.md");
  assert.equal(await drag.over("Work"), "Already here");
  await drag.send("drop");
  assert.deepEqual(d.notices(), []);
  drag.start("Work");
  assert.match(await drag.over("Work/Plan"), /into itself/);
  await drag.send("drop");
  assert.match(d.lastNotice().message, /into itself/);
});
