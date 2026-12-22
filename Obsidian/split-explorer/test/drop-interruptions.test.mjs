import assert from "node:assert/strict";
import test from "node:test";
import { team, identityWith } from "./vault-device.mjs";

const RULES = "/Work/Specs\n/Tools\n";

function open(t, { files, ...options } = {}) {
  return team(t, {
    identity: identityWith({ actor: "maint" }),
    files: { ".split-explorer": RULES, "Work/Specs/n.md": "n", "Work/last.md": "last", ...files },
    ...options,
  });
}

const drop = d => d.plugin.moveToFolder(d.items("Work/Specs", "Work/a.md", "Work/last.md"), d.item("Other"));
const places = d => ["Work/Specs/n.md", "Work/a.md", "Work/last.md"].map(path => d.text(path));

test("a crash between a move and the note that it is done still brings the rule along and leaves one Undo", async t => {
  const { d } = await open(t);
  const hold = d.faults.hold("appendFile", { path: /pending-drop-/ });
  void drop(d).catch(() => {});
  await d.on(hold.reached);
  assert.deepEqual([d.text("Other/Specs/n.md"), d.text("Work/a.md")], ["n", "a"]);
  await d.restart();
  assert.equal(d.text(".split-explorer"), "/Other/Specs\n/Tools\n");
  assert.equal((await d.history()).filter(entry => entry.type === "drop").length, 1);
  await d.on(d.plugin.undoLast());
  await d.settle();
  assert.deepEqual(places(d), ["n", "a", "last"]);
  assert.equal(d.text(".split-explorer"), RULES);
});

test("a plugin that is loaded again in the middle of a drop records the drop once, and Undo takes all of it back", async t => {
  const { d } = await open(t);
  const hold = d.faults.hold("rename", { path: "Work/a.md" });
  const running = drop(d).catch(() => {});
  await d.on(hold.reached);
  d.plugin.unload();
  const Plugin = d.source("split-explorer/src/plugin.js");
  const again = new Plugin(d.app, { id: d.plugin.manifest.id, version: d.plugin.manifest.version });
  d.app.plugins.plugins[again.manifest.id] = again;
  const loading = again.onload();
  hold.release();
  await d.on(Promise.all([loading, running]));
  await d.clock.advance(4000);
  const lines = d.disk.paths().filter(path => path.includes("log/explorer/")).flatMap(path => d.text(path).trim().split("\n").map(line => JSON.parse(line)));
  assert.equal(lines.filter(entry => entry.type === "drop").length, 1);
  assert.equal(d.text(".split-explorer"), "/Other/Specs\n/Tools\n");
  await d.on(again.undoLast());
  await d.clock.advance(2000);
  assert.deepEqual(places(d), ["n", "a", "last"]);
  assert.equal(d.text(".split-explorer"), RULES);
  again.unload();
});

test("an Undo whose rules cannot be saved moves nothing and works on the next try", async t => {
  const { d } = await open(t);
  await d.on(drop(d));
  await d.settle();
  d.faults.fail("writeFile", { path: ".split-explorer", code: "EBUSY" });
  await d.on(d.plugin.undoLast());
  await d.settle();
  d.faults.assertUsed();
  assert.deepEqual(places(d), [null, null, null]);
  assert.equal(d.text(".split-explorer"), "/Other/Specs\n/Tools\n");
  await d.on(d.plugin.undoLast());
  await d.settle();
  assert.deepEqual(places(d), ["n", "a", "last"]);
  assert.equal(d.text(".split-explorer"), RULES);
});

test("with relative links and automatic updates a drop and its Undo leave every link on the page it meant", async t => {
  const note = "Work/多 链接.md";
  const lines = [
    "[z](z.md) [a](a.md#小节) [last](<last.md>) [n](Specs/n.md \"title\")", "[[a]] [[../Ref/r|R]] ![[logo.png]] ![](../Brand/logo.png)",
    "[z](Ref/z.md) [r](%2E%2E/Ref/r.md) [gone](gone.md)", "",
  ];
  const { d } = await open(t, {
    config: { alwaysUpdateLinks: true, newLinkFormat: "relative" },
    files: { [note]: lines.join("\r\n"), "Ref/z.md": "z", "Ref/r.md": "[多](<../Work/多 链接.md>) [n](../Work/Specs/n.md)", "Brand/logo.png": "png" },
  });
  const targets = path => d.app.metadataCache.getFileCache(d.item(path)).links.concat(d.app.metadataCache.getFileCache(d.item(path)).embeds)
    .map(link => d.app.metadataCache.getFirstLinkpathDest(link.link.split("#")[0], path)?.path ?? "nothing");
  const before = [targets(note), targets("Ref/r.md")];
  await d.on(d.plugin.moveToFolder(d.items("Work/Specs", note, "Work/a.md"), d.item("Other")));
  await d.settle();
  await d.on(d.plugin.undoLast());
  await d.settle();
  assert.deepEqual([targets(note), targets("Ref/r.md")], before);
  assert.ok(before.flat().filter(target => target !== "nothing").length >= 10);
  assert.equal(d.text(note).split("\r\n").length, lines.length);
});
