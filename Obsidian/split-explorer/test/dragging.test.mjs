import assert from "node:assert/strict";
import { test } from "node:test";
import { identityWith, team } from "./vault-device.mjs";

async function dragging(t, options) {
  const { d, identity } = await team(t, options);
  const { access } = identity.plugin.api;
  const { can } = access;
  const drag = { d, identity, questions: 0 };
  access.can = (...args) => { drag.questions += 1; return can(...args); };
  let transfer = null, source = null;
  const tell = (row, type) => {
    const event = new d.dom.window.DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: 5, clientY: 5 });
    row.dispatchEvent(event);
    return event;
  };
  drag.start = async path => {
    source = await d.reveal(path);
    transfer = new d.dom.DataTransfer();
    tell(source, "dragstart");
  };
  drag.over = async (path, times = 1) => {
    const row = await d.reveal(path);
    for (let index = 0; index < times; index += 1) tell(row, "dragover");
    const said = d.host.explorer.dragManager.action;
    await d.clock.advance(0);
    return said;
  };
  drag.drop = async path => {
    tell(await d.reveal(path), "drop");
    tell(source, "dragend");
    await d.settle();
  };
  return drag;
}

test("a drag asks for the rights once for each folder it passes, however long it hovers, and the drop asks again", async t => {
  const pages = Object.fromEntries(Array.from({ length: 40 }, (_, index) => ["Work/Plan/p" + index + ".md", "text " + index]));
  const drag = await dragging(t, { files: { ...pages, "Third/c.md": "c" } });
  const { d, identity } = drag;
  await drag.start("Work/Plan");
  drag.questions = 0;
  assert.match(await drag.over("Other"), /Other/);
  const first = drag.questions;
  assert.ok(first > 40, "the pages inside are asked for");
  await drag.over("Other", 50);
  await drag.over("Third");
  await drag.over("Other", 50);
  assert.ok(drag.questions <= first * 2, drag.questions + " questions");
  identity.state.rules = { "Other/": { owners: ["ann"], editors: [] } };
  await drag.drop("Other");
  assert.equal(d.text("Work/Plan/p1.md"), "text 1", "rights lost during the drag count");
  assert.match(d.lastNotice(), /ann/);
  await drag.start("Work/Plan");
  assert.match(await drag.over("Other"), /ann/, "the next drag asks anew");
});

test("dragging a legacy note onto the archive needs no section rule, but other cross-section drops still do", async t => {
  const note = "---\nworkspace: human\n---\nKeep";
  const rules = "/Archive\n/Other\n";
  const drag = await dragging(t, { files: { ".split-explorer": rules, "Work/a.md": note, "Archive/log/x.md": "x" } });
  const { d } = drag;
  await drag.start("Work/a.md");
  assert.ok(d.view("agent").fileItems.Other.selfEl === await d.reveal("Other"), "Other is a folder of the Agent pane");
  assert.match(await drag.over("Other"), /maint/);
  await drag.over("Archive");
  await drag.drop("Archive");
  assert.equal(d.text("Archive/Work/a.md"), note);
  assert.equal(d.text(".split-explorer"), rules);
});

test("a drop where the item already is says so at the pointer only, and other refused drops say why", async t => {
  const drag = await dragging(t, { identity: identityWith({ actor: "maint" }), files: { "Work/Plan/p.md": "p" } });
  const { d } = drag;
  await drag.start("Work/a.md");
  assert.equal(await drag.over("Work"), "Already here");
  await drag.drop("Work");
  assert.deepEqual(d.notices(), []);
  await drag.start("Work");
  assert.match(await drag.over("Work/Plan"), /into itself/);
  await drag.drop("Work/Plan");
  assert.match(d.lastNotice(), /into itself/);
});

test("the rights are asked for the place an item would really get, in the archive and on a folder of the switcher", async t => {
  const { d, identity } = await team(t, { files: { ".split-explorer": "/Archive\n", "Work/Plan/doc.md": "doc", "Archive/log/x.md": "x" } });
  const { access } = identity.plugin.api;
  const { can } = access;
  const asked = [];
  access.can = (action, path, options) => { if (options?.to) asked.push([path, options.to]); return can(action, path, options); };
  const [doc] = d.items("Work/Plan/doc.md");
  d.plugin.moveRefusal([doc], "", true, { quiet: true });
  assert.deepEqual(asked.splice(0), [["Work/Plan/doc.md", "Archive/Work/Plan/doc.md"]]);
  d.plugin.moveRefusal([doc], "Other", false, { quiet: true });
  assert.deepEqual(asked.splice(0), [["Work/Plan/doc.md", "Other/doc.md"]]);
  assert.match(d.plugin.dropOnFolderIcon([doc], "Archive", false), /Archive/);
  await d.settle();
  assert.equal(d.text("Archive/Work/Plan/doc.md"), "doc");
  assert.equal(d.plugin.api.sectionOf("Archive/Work/Plan/doc.md"), "agent");
});
