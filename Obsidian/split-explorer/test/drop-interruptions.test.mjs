import assert from "node:assert/strict";
import test from "node:test";
import { team, identityWith, syncWith } from "./vault-device.mjs";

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

const pending = d => d.disk.paths().find(path => /\/pending-drop-.*\.jsonl$/.test(path));

async function interrupted(t, options) {
  const made = await open(t, options);
  const { d } = made;
  const hold = d.faults.hold("rename", { path: "Work/a.md" });
  void drop(d).catch(() => {});
  await d.on(hold.reached);
  assert.equal(d.text("Other/Specs/n.md"), "n");
  return made;
}

for (const [what, event, unknown, known] of [
  ["the account", "orbit-identity:changed", state => { state.actor = null; }, state => { state.actor = "maint"; }],
  ["the access rules", "orbit-access:changed", state => { state.loading = true; }, state => { state.loading = false; }],
  ["the team settings", "orbit-sync:team-settings", state => { state.editable = false; }, state => { state.editable = true; }],
]) test("recovery waits for " + what + " without holding up the move queue", async t => {
  const sync = syncWith();
  const { d, identity } = await interrupted(t, { sync });
  const state = what === "the team settings" ? sync.state : identity.state;
  unknown(state);
  await d.restart();
  assert.equal(d.text(".split-explorer"), RULES);
  assert.ok(pending(d));
  assert.equal((await d.history()).some(entry => entry.type === "drop"), false);
  assert.doesNotMatch(d.notices().join(" "), /recovered the completed moves/);
  assert.ok(await d.on(d.plugin.exclusive(() => true)));
  known(state);
  d.app.workspace.trigger(event);
  d.app.workspace.trigger(event);
  await d.settle();
  assert.equal(d.text(".split-explorer"), "/Other/Specs\n/Tools\n");
  assert.equal(pending(d), undefined);
  const drops = (await d.history()).filter(entry => entry.type === "drop");
  assert.deepEqual(drops.map(e => e.author), ["maint"]);
  await d.on(d.plugin.undoLast());
  assert.deepEqual(places(d), ["n", "a", "last"]);
  assert.equal(d.text(".split-explorer"), RULES);
});

test("recovery keeps the interrupted drop for another try if the rule could not be saved", async t => {
  const { d } = await interrupted(t);
  d.faults.fail("writeFile", { path: /^\.split-explorer\..*\.tmp$/, code: "EBUSY" });
  await d.restart();
  d.faults.assertUsed();
  assert.ok(pending(d));
  assert.doesNotMatch(d.notices().join(" "), /recovered the completed moves/);
  d.app.workspace.trigger("orbit-access:changed");
  await d.settle();
  assert.equal(d.text(".split-explorer"), "/Other/Specs\n/Tools\n");
  assert.equal((await d.history()).filter(e => e.type === "drop").length, 1);
  await d.on(d.plugin.undoLast());
  assert.equal(d.text(".split-explorer"), RULES);
});

for (const edited of [false, true]) test("Undo after an interrupted move " + (edited ? "keeps a later link edit" : "restores the original relative link"), async t => {
  const path = "Other/Specs/n.md";
  const original = "Private text. [keep](../keep.md#part) [web](https://example.org)";
  const changed = "Typed later. [other](../b.md#part)";
  const { d } = await open(t, {
    config: { alwaysUpdateLinks: true, newLinkFormat: "relative" },
    files: { "Work/Specs/n.md": original, "Work/keep.md": "kept" },
  });
  const hold = d.faults.hold("rename", { path: "Work/a.md" });
  void drop(d).catch(() => {});
  await d.on(hold.reached);
  assert.equal(d.text(path), original.replace("../keep.md", "../../Work/keep.md"));
  assert.doesNotMatch(d.text(pending(d)), /Private text|example\.org/);
  if (edited) d.disk.outside.write(path, changed);
  await d.restart();
  const drops = (await d.history()).filter(e => e.type === "drop");
  assert.equal(drops.length, 1);
  assert.doesNotMatch(JSON.stringify(drops), /Private text|example\.org|Typed later/);
  if (edited) assert.deepEqual(drops[0].links, []);
  assert.equal(d.text(path), edited ? changed : original.replace("../keep.md", "../../Work/keep.md"));
  await d.on(d.plugin.undoLast());
  await d.settle();
  assert.equal(d.text("Work/Specs/n.md"), edited ? changed.replace("../b.md", "../../Other/b.md") : original);
});

test("a quit during the rule write leaves only complete rules, including unrelated sections", async t => {
  const before = RULES + "/Lab\n";
  const { d } = await open(t, { files: { ".split-explorer": before } });
  let cut = false;
  d.disk.gate.cutWith(entry => {
    if (cut || entry.op !== "writeFile" || !entry.label.includes(".split-explorer")) return null;
    cut = true;
    return "inside";
  });
  void drop(d).catch(() => {});
  await d.clock.advance(3000);
  assert.ok(cut);
  assert.equal(d.text(".split-explorer"), before);
  await d.restart();
  assert.equal(d.text(".split-explorer"), "/Other/Specs\n/Tools\n/Lab\n");
  await d.on(d.plugin.undoLast());
  assert.equal(d.text(".split-explorer"), before);
});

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
  d.faults.fail("writeFile", { path: /^\.split-explorer\..*\.tmp$/, code: "EBUSY" });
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
