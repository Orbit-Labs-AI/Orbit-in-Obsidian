import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { createVault, fileOf, FOLDER, lineOf, openDevice, turns } from "./helpers/document-host.mjs";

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

  it("keep the next permission and report one damaged line when another write tears between the read and the append", async t => {
    const path = "Plan.md", host = createObsidian({ files: { [path]: "---\nOwner: alice\n---\nPlan" } });
    const { app, disk } = host, warnings = [];
    let close;
    t.after(async () => { try { await close?.(); } finally { await host.dispose(); } });
    await host.start();
    await host.metadataCache.flush();
    const open = async () => {
      const { openTaskStore, taskStoreOf } = host.sandbox().source("orbit-core/collab/document-store.js");
      close = openTaskStore(app, {
        actor: () => "alice", device: () => "one", folder: () => FOLDER,
        logger: { warn: (event, data) => warnings.push({ event, ...data }) },
      });
      const store = taskStoreOf(app);
      await store.whenReady();
      return store;
    };
    const store = await open();
    await store.saveDocument(path, { priority: "high" });
    const [file] = disk.paths(FOLDER);
    disk.faults.before("appendFile", { path: file }, async () => {
      disk.faults.tear("appendFile", { path: file, code: "ENOSPC" });
      await assert.rejects(disk.fs.promises.appendFile(disk.at(file), disk.text(file)), { code: "ENOSPC" });
    });
    assert.equal((await store.saveDocument(path, { permission: "owner" })).permission, "owner");
    await close();
    const reopened = await open();
    await reopened.reload();
    const page = reopened.read(path);
    assert.deepEqual([page.priority, page.permission], ["high", "owner"]);
    assert.deepEqual(warnings, [{ event: "documents.lines-skipped", path: file, damaged: 1, foreign: 0 }]);
    assert.equal(foldDocuments(disk.tree(FOLDER)).read(path, "alice").permission, "owner");
  });

  it("keep a page closed at every moment while another program repeats one of its properties, while it is renamed and after a restart, but not a new page under its old name", async t => {
    const path = "Plan.md", moved = "Moved.md", whole = "---\nOwner: alice\n---\nPlan\n", broken = `\uFEFF${whole.replace("Owner", "tags: a\ntags: b\nOwner").replaceAll("\n", "\r\n")}`;
    const host = createObsidian({ files: { [path]: whole } }), { app, disk, clock } = host, openToBob = new Set();
    let close;
    t.after(async () => { try { await close?.(); } finally { await host.dispose(); } });
    await host.start();
    await host.metadataCache.flush();
    const open = async () => {
      const { source } = host.sandbox(), { openTaskStore, taskStoreOf, readDocument } = source("orbit-core/collab/document-store.js"), { canEdit } = source("orbit-core/collab/permissions.js");
      close = openTaskStore(app, { actor: () => "alice", device: () => "one", folder: () => FOLDER });
      await taskStoreOf(app).whenReady();
      const may = (page, login) => canEdit(readDocument(app, page), login);
      return { store: taskStoreOf(app), may, async watch(page) { for (let turn = 0; turn < 40; turn++) { if (may(page, "bob")) openToBob.add(page); await clock.advance(50); } return may(page, "alice"); } };
    };
    const first = await open();
    await first.store.saveDocument(path, { permission: "owner" });
    disk.outside.replace(path, broken);
    assert.equal(await first.watch(path), true, "its owner may edit the damaged page");
    await clock.until(app.fileManager.renameFile(host.vault.getFileByPath(path), moved));
    assert.equal(await first.watch(moved), true, "and the renamed one");
    await close();
    const second = await open();
    assert.equal(await second.watch(moved), true, "also after a restart");
    await host.vault.create(path, whole.replace("alice", "bob"));
    await host.metadataCache.flush();
    assert.deepEqual([[...openToBob], second.may(path, "bob"), second.may(path, "carol")], [[], true, true]);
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
