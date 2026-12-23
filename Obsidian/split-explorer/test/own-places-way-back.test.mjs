import test from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";
import { createDevice, identityWith, team } from "./vault-device.mjs";

const { OwnPlaces } = loader.createSandbox({}).source("orbit-core/collab/own-places.js");
const WORD = "secret name", LOG = "Collaboration/log/explorer/";
const identity = actor => identityWith({ actor, enforce: true, places: new OwnPlaces() });
const log = d => d.shared().filter(path => path.startsWith(LOG)).map(path => d.text(path)).join("\n");
const drop = (d, target, ...paths) => d.on(d.plugin.moveToFolder(d.items(...paths), d.item(target)));
const undoLast = async d => { await d.on(d.plugin.undoLast()); await d.settle(); };

test("a colleague can undo the shared part of a move that also took a page out of 私有", async t => {
  const { d } = await team(t, { identity: identity("bob"), files: { [`私有/${WORD}.md`]: "text", "Work/keep.md": "k" } });
  await drop(d, "Other", "Work/a.md", `私有/${WORD}.md`);
  await d.settle();
  const files = Object.fromEntries(d.shared().filter(path => !path.startsWith("私有/")).map(path => [path, d.text(path)]));
  const other = await createDevice({ deviceId: "bbbbbbbb", identity: identity("carol"), files });
  t.after(() => other.dispose());
  const move = (await other.history()).find(entry => entry.type === "drop");
  await other.on(other.plugin.undo(move));
  assert.deepEqual([other.text("Work/a.md"), other.text(`Other/${WORD}.md`)], ["a", "text"], other.lastNotice());
});

test("a move into 私有 whose record could not be saved is recorded after the restart, without its names for the team", async t => {
  const { d } = await team(t, { identity: identity("bob"), files: { "私有/first.md": "x", [`Work/${WORD}.md`]: "text", "Work/c.md": "c" } });
  const save = d.app.saveLocalStorage.bind(d.app);
  d.app.saveLocalStorage = (key, value) => {
    if (key === "split-explorer-own-history") throw new Error("The local storage is full.");
    return save(key, value);
  };
  await drop(d, "私有", `Work/${WORD}.md`, "Work/c.md");
  await d.settle();
  assert.equal((await d.history()).filter(entry => entry.type === "drop").length, 0);
  await d.restart();
  assert.ok(!log(d).includes(WORD), log(d));
  await undoLast(d);
  assert.deepEqual([d.text(`Work/${WORD}.md`), d.text("Work/c.md")], ["text", "c"], d.lastNotice());
  assert.ok(!log(d).includes(WORD), log(d));
});
