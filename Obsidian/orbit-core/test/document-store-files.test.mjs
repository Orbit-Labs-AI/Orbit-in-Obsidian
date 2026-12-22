import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createVault, fileOf, lineOf, openDevice, turns } from "./helpers/document-host.mjs";

const require = createRequire(import.meta.url);
const { readDocument, taskStoreOf } = require("../collab/document-store.js");
const { foldDocuments } = require("../collab/document-records.js");

const ready = async device => { await taskStoreOf(device.app).whenReady(); await turns(); return device; };
const closeAll = async (...devices) => { for (const device of devices) await device.close(); };

describe("the files that hold the records of the pages", () => {
  it("keep what two windows of one device write at the same moment, also after a line that a crash cut short", async () => {
    const pages = Object.fromEntries(["Notes/Plan.md", "Notes/Second.md", "Notes/Old.md"].map(path => [path, { Owner: "alice" }]));
    const vault = createVault({ pages, files: { [fileOf("alice")]: `${lineOf("alice", "Notes/Old.md", { priority: "low" })}{"schema":1,"cut` } });
    const first = await ready(openDevice(vault, "alice")), second = await ready(openDevice(vault, "alice"));
    await Promise.all([
      taskStoreOf(first.app).saveDocument("Notes/Plan.md", { permission: "owner" }),
      taskStoreOf(second.app).saveDocument("Notes/Second.md", { permission: "participants", editors: ["carol"] }),
    ]);
    const bob = await ready(openDevice(vault, "bob")), [plan, other, old] = Object.keys(pages).map(path => readDocument(bob.app, path));
    assert.deepEqual([plan.permission, other.permission, other.editors, old.priority], ["owner", "participants", ["carol"], "low"]);
    await closeAll(first, second, bob);
  });

  it("count for their page whatever their line ends, a byte order mark and the Unicode spelling of its name", async () => {
    const [composed, decomposed] = ["NFC", "NFD"].map(form => "笔记/café 计划.md".normalize(form));
    assert.notEqual(composed, decomposed);
    for (const [written, here] of [[composed, decomposed], [decomposed, composed]]) {
      const text = `\uFEFF${lineOf("alice", written, { permission: "owner" })}${lineOf("alice", written, { priority: "high" })}`.replaceAll("\n", "\r\n");
      const vault = createVault({ pages: { [here]: { Owner: "alice" } }, files: { [fileOf("alice")]: text } });
      const bob = await ready(openDevice(vault, "bob")), page = readDocument(bob.app, here), committed = foldDocuments(vault.texts).read(here, "alice");
      assert.deepEqual([page.permission, page.priority, committed.permission, committed.priority, bob.warnings], ["owner", "high", "owner", "high", []]);
      await bob.close();
    }
  });
});
