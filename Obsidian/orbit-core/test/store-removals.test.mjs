import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { noteRemovals, removeRecord, storeRemovals } = require("../collab/store-removals.js");

const RECORD = "Collaboration/records/publications/a.json", MINUTE = 60000, DAY = 1440 * MINUTE;

function vaultWith(files) {
  const texts = new Map(Object.entries(files)), storage = new Map(), order = [];
  const adapter = {
    read: async path => { if (!texts.has(path)) throw new Error("ENOENT " + path); return texts.get(path); },
    remove: async path => { order.push(storeRemovals(app).noted([path]).length ? "noted" : "not noted"); texts.delete(path); },
  };
  const app = {
    vault: { adapter },
    loadLocalStorage: key => (storage.has(key) ? JSON.parse(storage.get(key)) : null),
    saveLocalStorage: (key, value) => { if (value === null) storage.delete(key); else storage.set(key, JSON.stringify(value)); },
  };
  return { app, texts, storage, order };
}

const explains = (app, path, text) => storeRemovals(app).explained(new Map([[path, text]])).has(path);

describe("what Orbit itself removes from the team's store is written down on this device", () => {
  it("before the file goes, and for exactly the version that was removed", async () => {
    const { app, texts, order } = vaultWith({ [RECORD]: "one\n" });
    await removeRecord(app, RECORD);
    assert.deepEqual([texts.has(RECORD), order], [false, ["noted"]]);
    assert.equal(explains(app, RECORD, "one\n"), true);
    assert.equal(explains(app, RECORD, "another version\n"), false);
    assert.equal(explains(app, RECORD.replace("a.json", "b.json"), "one\n"), false);
  });

  it("for a comment's position in any version, because Orbit rewrites it in place and only one device writes it", async () => {
    const anchor = "Collaboration/state/anchors/a--bob--0123abcd.json", { app } = vaultWith({ [anchor]: "the last position\n" });
    assert.equal(explains(app, anchor, "an earlier position\n"), false, "nothing was removed yet");
    await removeRecord(app, anchor);
    assert.equal(explains(app, anchor, "an earlier position\n"), true);
    assert.equal(explains(app, anchor.replace("a--bob", "b--bob"), "an earlier position\n"), false);
  });

  it("whichever line ends Git puts on the disk, and however the root folder is spelled", async () => {
    const { app } = vaultWith({ [RECORD]: "one\r\ntwo\r\n" });
    await removeRecord(app, RECORD);
    assert.equal(explains(app, RECORD.replace("Collaboration", "collaboration"), "one\ntwo\n"), true);
  });

  it("in the way the caller removes it, whose answer comes back", async () => {
    const { app, texts } = vaultWith({ [RECORD]: "one\n" });
    assert.equal(await removeRecord(app, RECORD, path => { texts.delete(path); return "in the trash"; }), "in the trash");
    assert.equal(explains(app, RECORD, "one\n"), true);
  });

  it("a file that cannot be read goes without a note, and a full storage stops no removal", async () => {
    const { app, order } = vaultWith({});
    await removeRecord(app, RECORD);
    app.saveLocalStorage = () => { throw new Error("QuotaExceededError"); };
    noteRemovals(app, [[RECORD, "one\n"]]);
    assert.deepEqual([order, storeRemovals(app).noted([RECORD])], [["not noted"], []]);
  });

  it("nothing is noted for a file outside the store or a temporary file", async () => {
    const { app, storage } = vaultWith({ "Notes/a.md": "text", "Collaboration/log/staging/event-1.json.tmp": "{" });
    for (const path of ["Notes/a.md", "Collaboration/log/staging/event-1.json.tmp"]) await removeRecord(app, path);
    assert.equal(storage.size, 0);
  });

  it("a note ends when the removal has been committed, or when its file is still there a minute later", () => {
    const { app, storage } = vaultWith({}), now = Date.now(), other = RECORD.replace("a.json", "b.json"), removals = storeRemovals(app);
    noteRemovals(app, [[RECORD, "one\n"], [other, "two\n"]], now);
    removals.settle([RECORD], now + MINUTE - 1);
    assert.deepEqual(removals.noted([RECORD, other]), [RECORD, other], "the file may be about to go");
    removals.settle([RECORD], now + MINUTE);
    assert.deepEqual(removals.noted([RECORD, other]), [RECORD]);
    removals.forget([RECORD]);
    assert.equal(storage.size, 0, "nothing is left behind");
  });

  it("a clock that was set back neither keeps the note of a file that stayed nor drops the note of one that went", () => {
    const { app } = vaultWith({}), now = Date.now(), stayed = RECORD.replace("a.json", "b.json"), removals = storeRemovals(app);
    noteRemovals(app, [[RECORD, "one\n"], [stayed, "two\n"]], now + 3600 * 1000);
    noteRemovals(app, [[RECORD.replace("a.json", "c.json"), "three\n"]], now);
    removals.settle([RECORD], now);
    assert.deepEqual(removals.noted([RECORD, stayed]), [RECORD]);
  });

  it("notes that no sync ever asks for do not pile up: they go after 90 days, and the oldest beyond 5,000", () => {
    const { app } = vaultWith({}), now = Date.now(), nth = n => RECORD.replace("a.json", n + ".json"), removals = storeRemovals(app);
    noteRemovals(app, [[nth("old"), "old"]], now - 90 * DAY);
    noteRemovals(app, [[nth("first"), "first"]], now - DAY);
    assert.deepEqual(removals.noted([nth("old"), nth("first")]), [nth("old"), nth("first")]);
    noteRemovals(app, Array.from({ length: 4999 }, (_, n) => [nth(n), String(n)]), now);
    assert.deepEqual(removals.noted([nth("old"), nth("first"), nth(0)]), [nth("first"), nth(0)]);
    noteRemovals(app, [[nth("last"), "last"]], now);
    assert.deepEqual(removals.noted([nth("first"), nth(0), nth("last")]), [nth(0), nth("last")]);
  });
});
