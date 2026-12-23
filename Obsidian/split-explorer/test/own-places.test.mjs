import test from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";
import { identityWith, team } from "./vault-device.mjs";

const { OwnPlaces } = loader.createSandbox({}).source("orbit-core/collab/own-places.js");
const WORD = "secret name", RULES = ".split-explorer";
const FOLDERS = Object.freeze({
  "the folder 私有": "私有",
  "the private folder of protection.json": "Local",
  "a folder that Git ignores": "Work/scratch",
});
const placesOfTeam = () => new OwnPlaces({ folder: () => "Local", ignored: async paths => paths.filter(path => path.startsWith("Work/scratch/")) });
const open = (t, { actor = "bob", places = placesOfTeam(), ...options } = {}) =>
  team(t, { identity: identityWith({ actor, enforce: true, ...(places ? { places } : {}) }), ...options });
const shared = d => d.shared().filter(path => path.startsWith("Collaboration/") || path === RULES).map(path => d.text(path)).join("\n");
const entries = async d => { await d.settle(); return shared(d).split("\n").filter(line => line.startsWith("{\"v\"")).map(line => JSON.parse(line)); };
const drop = (d, target, ...paths) => d.on(d.plugin.moveToFolder(d.items(...paths), d.item(target)));

for (const [name, folder] of Object.entries(FOLDERS)) {
  test("a page dragged into " + name + " leaves no name in the shared history, and Undo and Redo work after a restart", async t => {
    const { d } = await open(t, { files: { ["Work/" + WORD + ".md"]: "text", [folder + "/first.md"]: "x" } });
    await drop(d, folder, "Work/" + WORD + ".md");
    assert.equal(d.text(folder + "/" + WORD + ".md"), "text");
    await d.settle();
    assert.ok(!shared(d).includes(WORD) && !shared(d).includes(folder + "/"), shared(d));
    await d.restart();
    await d.on(d.plugin.undoLast());
    assert.equal(d.text("Work/" + WORD + ".md"), "text", d.lastNotice());
    const [undo] = await d.history();
    await d.on(d.plugin.undo(undo));
    assert.equal(d.text(folder + "/" + WORD + ".md"), "text", d.lastNotice());
    await d.settle();
    assert.ok(!shared(d).includes(WORD), shared(d));
  });

  test("a page that comes out of " + name + " is new for the team, and Undo puts it back there", async t => {
    const { d } = await open(t, { files: { [folder + "/" + WORD + ".md"]: "text" } });
    await drop(d, "Other", folder + "/" + WORD + ".md");
    await d.settle();
    assert.ok(!shared(d).includes(WORD), shared(d));
    await d.on(d.plugin.undoLast());
    assert.equal(d.text(folder + "/" + WORD + ".md"), "text", d.lastNotice());
  });
}

test("a rename in Obsidian from or to a private place is not in the shared history", async t => {
  const { d } = await open(t, { files: { "私有/first.md": "x", [`Local/${WORD}.md`]: "text" } });
  await drop(d, "Other", "Work/a.md");
  for (const [from, to] of [["Other/a.md", `私有/${WORD}.md`], [`私有/${WORD}.md`, "Other/c.md"], [`Local/${WORD}.md`, `Local/${WORD} 2.md`]]) {
    await d.on(d.app.fileManager.renameFile(d.item(from), to));
    await d.settle();
  }
  assert.ok(!shared(d).includes(WORD), shared(d));
  assert.deepEqual((await d.history()).slice(0, 2).map(entry => entry.type), ["rename", "rename"]);
});

test("of pages dragged together the team reads those that it has, and Undo on this device takes back all", async t => {
  const { d } = await open(t, { files: { [`私有/${WORD}.md`]: "text" } });
  await drop(d, "Other", "Work/a.md", `私有/${WORD}.md`);
  const [last] = (await entries(d)).filter(entry => entry.type === "drop");
  assert.deepEqual([last.items.map(item => item.path), last.changes.map(change => [change.from, change.to])], [["Work/a.md"], [["Work/a.md", "Other/a.md"]]]);
  assert.ok(!shared(d).includes(WORD), shared(d));
  await d.restart();
  await d.on(d.plugin.undoLast());
  assert.deepEqual([d.text("Work/a.md"), d.text(`私有/${WORD}.md`)], ["a", "text"], d.lastNotice());
  assert.ok(!shared(d).includes(WORD), shared(d));
});

test("a saved split names no page of a private place, and the next change follows the last one that the team has", async t => {
  const { d } = await open(t, { files: { [`私有/${WORD}.md`]: "---\nworkspace: agent\n---\ntext", "Other/own.md": "---\nworkspace: agent\n---\ntext" } });
  await d.on(d.plugin.record({ type: "snapshot", name: "First", state: d.plugin.captureState() }));
  await drop(d, "私有", "Work/a.md");
  await drop(d, "Work", "Other/b.md");
  await d.restart();
  await drop(d, "Other", "Work/b.md");
  const all = await entries(d), ids = all.map(entry => entry.id);
  assert.ok(!shared(d).includes(WORD) && !shared(d).includes("私有/"), shared(d));
  assert.deepEqual(Object.keys(all.find(entry => entry.name === "First").state.properties), ["Other/own.md"]);
  for (const [at, entry] of all.entries()) if (at) assert.ok(entry.refs.includes(ids[at - 1]), "each entry follows the one before it");
});

test("while Git or the rules give no answer the change stays on this device, and Undo works", async t => {
  const places = new OwnPlaces({ ignored: async () => { throw new Error("Git is busy."); } });
  const { d } = await open(t, { places });
  await drop(d, "Other", "Work/a.md");
  await d.settle();
  assert.equal(d.text("Other/a.md"), "a");
  assert.ok(!shared(d).includes("a.md"), shared(d));
  await d.on(d.plugin.undoLast());
  assert.equal(d.text("Work/a.md"), "a");
});

test("without Identity Split View knows the folder 私有 and waits for nothing", async t => {
  const { d } = await team(t, { identity: null, files: { "私有/first.md": "x", "Tools/obsidian/sync.json": "{}" } });
  const places = d.plugin.suite.ownPlaces();
  await d.on(places.learn(["私有/a.md", "Work/a.md"]));
  assert.deepEqual([places.has("私有/a.md"), places.has("Work/a.md")], [true, false]);
});

test("while Identity is starting nothing is said to be shared", async t => {
  const { d } = await team(t, { identity: null, enabledPlugins: ["orbit-identity"] });
  await assert.rejects(d.plugin.learnPlaces(["Work/a.md"]), { code: "NOT_READY" });
});

for (const [name, folder] of Object.entries(FOLDERS)) {
  test("a folder with a section goes to " + name + ": the shared rules never name it there, and Undo restores its section", async t => {
    const { d } = await open(t, { actor: "maint", files: { [`Work/${WORD}/x.md`]: "x", [folder + "/first.md"]: "x", [RULES]: `/Work/${WORD}\n` } });
    assert.equal(d.plugin.classifier.sectionOf(d.item("Work/" + WORD)), "agent");
    await drop(d, folder, "Work/" + WORD);
    await d.settle();
    assert.equal(d.text(RULES), `/Work/${WORD}\n`, "for the team the folder was deleted");
    assert.ok(d.item(`${folder}/${WORD}/x.md`));
    await d.on(d.plugin.undoLast());
    await d.settle();
    assert.equal(d.plugin.classifier.sectionOf(d.item("Work/" + WORD)), "agent", d.lastNotice());
    assert.equal(d.text(RULES), `/Work/${WORD}\n`);
  });
}

test("restoring a saved split does not write the private place of a folder into the shared rules", async t => {
  const { d } = await open(t, { actor: "maint", files: { ["Work/" + WORD + "/x.md"]: "x", "私有/first.md": "x", [RULES]: `/Work/${WORD}\n` } });
  await d.on(d.plugin.record({ type: "snapshot", name: "First", state: d.plugin.captureState() }));
  await drop(d, "私有", "Work/" + WORD);
  await d.on(d.plugin.moveItems(d.items("Other"), "agent"));
  const snapshot = (await d.history()).find(entry => entry.name === "First");
  await d.on(d.plugin.restore(snapshot));
  await d.confirm();
  assert.equal(d.text(RULES), `/Work/${WORD}\n`, d.lastNotice());
});

test("a folder in a private place takes no section and no mark, and the person reads why; the private folder itself does", async t => {
  const { d } = await open(t, { actor: "maint", files: { [`私有/${WORD}/x.md`]: "x" } });
  const before = d.text(RULES);
  await d.on(d.plugin.moveItems(d.items("私有/" + WORD), "agent"));
  await d.on(d.plugin.markItems(d.items("私有/" + WORD), "record", true));
  await d.settle();
  assert.equal(d.text(RULES), before);
  assert.equal(d.notices().filter(text => text.startsWith("This item stays on this device")).length, 2);
  await d.on(d.plugin.moveItems(d.items("私有"), "agent"));
  await d.settle();
  assert.match(d.text(RULES), /^\/私有$/m);
});

test("the rules of this device go to the team without those that name a private place", async t => {
  const { d } = await open(t, { actor: "maint", settings: { rules: ["/Other", `/私有/${WORD}`] }, files: { [`私有/${WORD}/x.md`]: "x" } });
  await d.on(d.plugin.shareDeviceRules());
  assert.match(d.text(RULES), /^\/Other$/m);
  assert.ok(!shared(d).includes(WORD), shared(d));
  assert.deepEqual(d.plugin.settings.rules, [`/私有/${WORD}`]);
});
