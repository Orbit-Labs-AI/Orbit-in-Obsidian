import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createHost, diagnosticsOf } from "./helpers/runtime-host.mjs";
import {
  FILE_SNAPSHOT_MAX_BYTES,
  SNAPSHOT_IDLE_TIMEOUT_MS,
  VIEW_SNAPSHOT_MAX_BYTES,
  fileSnapshot,
  viewSnapshot,
} from "../storage/view-snapshot.js";

const nothingPending = { timers: 0, frames: 0, idles: 0 };
const boardTasks = { plugin: "orbit-board", view: "tasks", account: "alice", version: 3 };
const notifyStats = { plugin: "orbit-notify", name: "stats", account: "alice", version: 2, device: "0123abcd" };
const statsPath = ".obsidian/plugins/orbit-notify/snapshots/stats.0123abcd.json";

function fileWrites(host, path = statsPath) {
  return host.adapter.operations.filter(([operation, target]) => operation === "write" && target === path).length;
}

describe("orbit-core storage/view-snapshot", () => {
  it("caps a view snapshot at 256 KiB and a file snapshot at 4 MiB by default", () => {
    assert.equal(VIEW_SNAPSHOT_MAX_BYTES, 262144);
    assert.equal(FILE_SNAPSHOT_MAX_BYTES, 4194304);
  });

  it("read is synchronous from app.loadLocalStorage and gives the model with the time it was taken", async () => {
    const host = createHost();
    const snapshot = viewSnapshot(host.app, boardTasks);
    assert.equal(snapshot.read(), null);
    snapshot.write({ rows: [{ id: "task:1", title: "Plan" }], counts: { open: 1 } });
    await host.clock.idle();
    const nextSession = viewSnapshot(host.app, boardTasks);
    const result = nextSession.read();
    assert.equal(typeof result?.then, "undefined");
    assert.deepEqual(result, { model: { rows: [{ id: "task:1", title: "Plan" }], counts: { open: 1 } }, at: 1000 });
  });

  it("the snapshot lives in Obsidian's local storage under a key per plugin, view and account, never in a vault file", async () => {
    const host = createHost();
    const withAccount = viewSnapshot(host.app, boardTasks);
    const withoutAccount = viewSnapshot(host.app, { plugin: "orbit-board", view: "tasks", version: 3 });
    assert.equal(withAccount.key, "orbit-view-snapshot:orbit-board:tasks:alice");
    assert.equal(withoutAccount.key, "orbit-view-snapshot:orbit-board:tasks");
    withAccount.write({ rows: [] });
    withoutAccount.write({ rows: [] });
    await host.clock.idle();
    assert.deepEqual([...host.storage.keys()].sort(), ["orbit-view-snapshot:orbit-board:tasks", "orbit-view-snapshot:orbit-board:tasks:alice"]);
    assert.deepEqual(host.adapter.operations, []);
  });

  it("a snapshot of another version or another account reads as null", async () => {
    const host = createHost();
    const snapshot = viewSnapshot(host.app, boardTasks);
    snapshot.write({ rows: ["kept"] });
    await host.clock.idle();
    assert.equal(viewSnapshot(host.app, { ...boardTasks, version: 4 }).read(), null);
    assert.equal(viewSnapshot(host.app, { ...boardTasks, account: "bob" }).read(), null);
    assert.deepEqual(viewSnapshot(host.app, { ...boardTasks, version: "3" }).read()?.model, { rows: ["kept"] });
    const stored = JSON.parse(host.storage.get(snapshot.key));
    host.storage.set(snapshot.key, JSON.stringify({ ...stored, account: "bob" }));
    assert.equal(viewSnapshot(host.app, boardTasks).read(), null);
    host.storage.set(snapshot.key, JSON.stringify({ ...stored, v: 2 }));
    assert.equal(viewSnapshot(host.app, boardTasks).read(), null);
    host.storage.set(snapshot.key, "\"not an envelope\"");
    assert.equal(viewSnapshot(host.app, boardTasks).read(), null);
  });

  it("writes coalesce to idle time: several writes before it give one storage write with the last model", async () => {
    const host = createHost();
    const snapshot = viewSnapshot(host.app, boardTasks);
    snapshot.write({ rows: [1] });
    snapshot.write({ rows: [1, 2] });
    host.clock.tick(5);
    snapshot.write({ rows: [1, 2, 3] });
    assert.equal(host.storageWrites.length, 0);
    assert.deepEqual(host.clock.pending(), { timers: 0, frames: 0, idles: 1 });
    await host.clock.idle();
    assert.equal(host.storageWrites.length, 1);
    assert.deepEqual(viewSnapshot(host.app, boardTasks).read(), { model: { rows: [1, 2, 3] }, at: 1005 });
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("the idle write runs at the latest SNAPSHOT_IDLE_TIMEOUT_MS after the first write", async () => {
    const host = createHost();
    const snapshot = viewSnapshot(host.app, boardTasks);
    snapshot.write({ rows: [1] });
    await host.clock.advance(SNAPSHOT_IDLE_TIMEOUT_MS - 1);
    assert.equal(host.storageWrites.length, 0);
    await host.clock.advance(1);
    assert.equal(host.storageWrites.length, 1);
  });

  it("a write of an unchanged model never touches the storage, also in a later session", async () => {
    const host = createHost();
    const model = { rows: [{ id: "a", chips: ["x"] }] };
    const snapshot = viewSnapshot(host.app, boardTasks);
    snapshot.write(model);
    await host.clock.idle();
    snapshot.write(structuredClone(model));
    await host.clock.idle();
    assert.equal(host.storageWrites.length, 1);
    const nextSession = viewSnapshot(host.app, boardTasks);
    assert.ok(nextSession.read());
    nextSession.write(structuredClone(model));
    await host.clock.idle();
    assert.equal(host.storageWrites.length, 1);
    nextSession.write({ rows: [] });
    await host.clock.idle();
    assert.equal(host.storageWrites.length, 2);
  });

  it("two snapshots of the same view share what is stored, so one never skips a write after the other overwrote the key", async () => {
    const host = createHost();
    const firstLeaf = viewSnapshot(host.app, boardTasks);
    const secondLeaf = viewSnapshot(host.app, boardTasks);
    firstLeaf.write({ rows: ["first"] });
    await host.clock.idle();
    secondLeaf.write({ rows: ["second"] });
    await host.clock.idle();
    firstLeaf.write({ rows: ["first"] });
    await host.clock.idle();
    assert.equal(host.storageWrites.length, 3);
    assert.deepEqual(viewSnapshot(host.app, boardTasks).read().model, { rows: ["first"] });
    const otherVault = createHost();
    const sameKeyElsewhere = viewSnapshot(otherVault.app, boardTasks);
    sameKeyElsewhere.write({ rows: ["first"] });
    await otherVault.clock.idle();
    assert.equal(otherVault.storageWrites.length, 1);
  });

  it("a write above maxBytes keeps the previous snapshot and reports once; the cap counts UTF-8 bytes", async () => {
    const host = createHost();
    const snapshot = viewSnapshot(host.app, { ...boardTasks, maxBytes: 300 });
    snapshot.write({ text: "small" });
    await host.clock.idle();
    snapshot.write({ text: "中".repeat(80) });
    await host.clock.idle();
    snapshot.write({ text: "x".repeat(400) });
    await host.clock.idle();
    assert.equal(host.storageWrites.length, 1);
    assert.deepEqual(snapshot.read().model, { text: "small" });
    const reports = diagnosticsOf(host.app, "snapshot.too-large");
    assert.equal(reports.length, 1);
    assert.equal(reports[0].level, "warn");
    assert.equal(reports[0].plugin, "orbit-board");
    assert.equal(reports[0].data.maxBytes, 300);
    assert.ok(reports[0].data.bytes > 300);
    assert.ok(JSON.stringify({ text: "中".repeat(80) }).length < 300);
  });

  it("read before the idle write gives the pending model", () => {
    const host = createHost();
    const snapshot = viewSnapshot(host.app, boardTasks);
    snapshot.write({ rows: ["pending"] });
    assert.deepEqual(snapshot.read(), { model: { rows: ["pending"] }, at: 1000 });
    assert.equal(host.storageWrites.length, 0);
  });

  it("clear removes the snapshot and cancels a pending write", async () => {
    const host = createHost();
    const snapshot = viewSnapshot(host.app, boardTasks);
    snapshot.write({ rows: [1] });
    await host.clock.idle();
    snapshot.write({ rows: [2] });
    snapshot.clear();
    assert.equal(host.storage.has(snapshot.key), false);
    assert.deepEqual(host.clock.pending(), nothingPending);
    assert.equal(snapshot.read(), null);
    snapshot.write({ rows: [1] });
    await host.clock.idle();
    assert.deepEqual(snapshot.read().model, { rows: [1] });
  });

  it("flush writes a pending model at once; dispose writes it too and ignores later writes", async () => {
    const host = createHost();
    const snapshot = viewSnapshot(host.app, boardTasks);
    snapshot.write({ rows: [1] });
    snapshot.flush();
    assert.equal(host.storageWrites.length, 1);
    assert.deepEqual(host.clock.pending(), nothingPending);
    snapshot.write({ rows: [2] });
    snapshot.dispose();
    snapshot.write({ rows: [3] });
    await host.clock.idle();
    assert.equal(host.storageWrites.length, 2);
    assert.deepEqual(snapshot.read().model, { rows: [2] });
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("a storage that refuses the write keeps the previous snapshot, reports, and the same model is tried again later", async () => {
    const host = createHost();
    const snapshot = viewSnapshot(host.app, boardTasks);
    snapshot.write({ rows: [1] });
    await host.clock.idle();
    const save = host.app.saveLocalStorage;
    host.app.saveLocalStorage = () => { throw new Error("QuotaExceededError"); };
    snapshot.write({ rows: [2] });
    await host.clock.idle();
    assert.deepEqual(snapshot.read().model, { rows: [1] });
    assert.equal(diagnosticsOf(host.app, "snapshot.write-failed").length, 1);
    host.app.saveLocalStorage = save;
    snapshot.write({ rows: [2] });
    await host.clock.idle();
    assert.deepEqual(snapshot.read().model, { rows: [2] });
  });

  it("a model that JSON cannot hold is reported and never written", async () => {
    const host = createHost();
    const snapshot = viewSnapshot(host.app, boardTasks);
    const circular = { rows: [] };
    circular.self = circular;
    snapshot.write(circular);
    await host.clock.idle();
    assert.equal(host.storageWrites.length, 0);
    assert.equal(diagnosticsOf(host.app, "snapshot.serialize-failed").length, 1);
    assert.throws(() => snapshot.write(undefined), TypeError);
  });

  it("viewSnapshot needs the plugin, the view and the model's version", () => {
    const host = createHost();
    assert.throws(() => viewSnapshot(host.app, { view: "tasks", version: 1 }), TypeError);
    assert.throws(() => viewSnapshot(host.app, { plugin: "orbit-board", version: 1 }), TypeError);
    assert.throws(() => viewSnapshot(host.app, { plugin: "orbit-board", view: "tasks" }), TypeError);
  });

  it("fileSnapshot reads asynchronously from the plugin's own folder through vault.adapter, never local storage", async () => {
    const host = createHost();
    const snapshot = fileSnapshot(host.app, notifyStats);
    assert.equal(snapshot.path, statsPath);
    assert.equal(await snapshot.read(), null);
    snapshot.write({ tiles: [1, 2] });
    await host.clock.idle();
    await snapshot.flush();
    assert.ok(host.adapter.folders.has(".obsidian/plugins/orbit-notify/snapshots"));
    const stored = JSON.parse(host.adapter.files.get(statsPath));
    assert.deepEqual({ ...stored, sig: typeof stored.sig }, { v: 1, version: "2", account: "alice", device: "0123abcd", at: 1000, sig: "string", model: { tiles: [1, 2] } });
    const nextSession = fileSnapshot(host.app, notifyStats);
    const reading = nextSession.read();
    assert.equal(typeof reading.then, "function");
    assert.deepEqual(await reading, { model: { tiles: [1, 2] }, at: 1000 });
    assert.equal(host.storageWrites.length, 0);
  });

  it("fileSnapshot requires the device from its caller and puts it in the file name", () => {
    const host = createHost();
    const snapshot = fileSnapshot(host.app, notifyStats);
    assert.equal(snapshot.path, ".obsidian/plugins/orbit-notify/snapshots/stats.0123abcd.json");
    for (const device of [undefined, null, "", 7, "../other", "a/b"]) {
      assert.throws(() => fileSnapshot(host.app, { ...notifyStats, device }), TypeError, String(device));
    }
  });

  it("another device's snapshot reads as null: its own file name, and its device in the envelope", async () => {
    const host = createHost();
    const laptop = fileSnapshot(host.app, notifyStats);
    laptop.write({ tiles: [1] });
    await laptop.flush();
    const desktop = fileSnapshot(host.app, { ...notifyStats, device: "fedc9876" });
    assert.equal(desktop.path, ".obsidian/plugins/orbit-notify/snapshots/stats.fedc9876.json");
    assert.equal(await desktop.read(), null);
    host.adapter.files.set(desktop.path, host.adapter.files.get(statsPath));
    assert.equal(await fileSnapshot(host.app, { ...notifyStats, device: "fedc9876" }).read(), null);
    assert.deepEqual(await fileSnapshot(host.app, notifyStats).read(), { model: { tiles: [1] }, at: 1000 });
  });

  it("a snapshot file of another version or account, or a torn file, reads as null", async () => {
    const host = createHost();
    const snapshot = fileSnapshot(host.app, notifyStats);
    snapshot.write({ tiles: [1] });
    await snapshot.flush();
    assert.equal(await fileSnapshot(host.app, { ...notifyStats, version: 3 }).read(), null);
    assert.equal(await fileSnapshot(host.app, { ...notifyStats, account: "bob" }).read(), null);
    host.adapter.files.set(statsPath, host.adapter.files.get(statsPath).slice(0, 30));
    assert.equal(await fileSnapshot(host.app, notifyStats).read(), null);
  });

  it("file writes coalesce to idle time, skip an unchanged model and run one after another in order", async () => {
    const host = createHost();
    const snapshot = fileSnapshot(host.app, notifyStats);
    snapshot.write({ tiles: [1] });
    snapshot.write({ tiles: [2] });
    assert.equal(fileWrites(host), 0);
    await host.clock.idle();
    await snapshot.flush();
    assert.equal(fileWrites(host), 1);
    snapshot.write({ tiles: [2] });
    await host.clock.idle();
    await snapshot.flush();
    assert.equal(fileWrites(host), 1);
    snapshot.write({ tiles: [3] });
    await host.clock.idle();
    snapshot.write({ tiles: [4] });
    await host.clock.idle();
    await snapshot.flush();
    assert.equal(fileWrites(host), 3);
    assert.deepEqual(JSON.parse(host.adapter.files.get(statsPath)).model, { tiles: [4] });
  });

  it("a file write never starts before the one before it has finished", async () => {
    const host = createHost();
    const snapshot = fileSnapshot(host.app, notifyStats);
    const release = host.adapter.holdWrites();
    snapshot.write({ tiles: [3] });
    void snapshot.flush();
    snapshot.write({ tiles: [4] });
    const bothWritten = snapshot.flush();
    await host.clock.advance(0);
    assert.equal(fileWrites(host), 1);
    assert.equal(host.adapter.files.has(statsPath), false);
    release();
    await bothWritten;
    assert.equal(fileWrites(host), 2);
    assert.deepEqual(JSON.parse(host.adapter.files.get(statsPath)).model, { tiles: [4] });
  });

  it("two snapshots of the same file write one after another, and the last model wins", async () => {
    const host = createHost();
    const firstLeaf = fileSnapshot(host.app, notifyStats);
    const secondLeaf = fileSnapshot(host.app, notifyStats);
    const release = host.adapter.holdWrites();
    firstLeaf.write({ tiles: ["first"] });
    void firstLeaf.flush();
    secondLeaf.write({ tiles: ["second"] });
    const bothWritten = secondLeaf.flush();
    await host.clock.advance(0);
    assert.equal(fileWrites(host), 1);
    release();
    await bothWritten;
    assert.equal(fileWrites(host), 2);
    assert.deepEqual((await firstLeaf.read()).model, { tiles: ["second"] });
  });

  it("a snapshot file above maxBytes keeps the previous file and reports once", async () => {
    const host = createHost();
    const snapshot = fileSnapshot(host.app, { ...notifyStats, maxBytes: 300 });
    snapshot.write({ tiles: [1] });
    await snapshot.flush();
    snapshot.write({ tiles: "x".repeat(400) });
    await snapshot.flush();
    snapshot.write({ tiles: "y".repeat(400) });
    await snapshot.flush();
    assert.equal(fileWrites(host), 1);
    assert.deepEqual((await snapshot.read()).model, { tiles: [1] });
    assert.equal(diagnosticsOf(host.app, "snapshot.too-large").length, 1);
  });

  it("a failed file write is reported and the next write of the same model tries again", async () => {
    const host = createHost();
    const snapshot = fileSnapshot(host.app, notifyStats);
    host.adapter.failNextWrites(1);
    snapshot.write({ tiles: [1] });
    await snapshot.flush();
    assert.equal(host.adapter.files.has(statsPath), false);
    assert.equal(diagnosticsOf(host.app, "snapshot.write-failed").length, 1);
    snapshot.write({ tiles: [1] });
    await snapshot.flush();
    assert.deepEqual(JSON.parse(host.adapter.files.get(statsPath)).model, { tiles: [1] });
  });

  it("clear removes the snapshot file and cancels a pending write", async () => {
    const host = createHost();
    const snapshot = fileSnapshot(host.app, notifyStats);
    snapshot.write({ tiles: [1] });
    await snapshot.flush();
    snapshot.write({ tiles: [2] });
    await snapshot.clear();
    assert.equal(host.adapter.files.has(statsPath), false);
    assert.deepEqual(host.clock.pending(), nothingPending);
    assert.equal(await snapshot.read(), null);
    snapshot.write({ tiles: [1] });
    await snapshot.flush();
    assert.deepEqual((await snapshot.read()).model, { tiles: [1] });
  });

  it("dispose writes a pending snapshot file and leaves no idle callback", async () => {
    const host = createHost();
    const snapshot = fileSnapshot(host.app, notifyStats);
    snapshot.write({ tiles: [9] });
    await snapshot.dispose();
    snapshot.write({ tiles: [10] });
    await host.clock.idle();
    assert.deepEqual(JSON.parse(host.adapter.files.get(statsPath)).model, { tiles: [9] });
    assert.deepEqual(host.clock.pending(), nothingPending);
  });

  it("fileSnapshot refuses names that could leave the plugin's snapshot folder", () => {
    const host = createHost();
    for (const name of ["../escape", "a/b", ".hidden", "", "a\\b"]) {
      assert.throws(() => fileSnapshot(host.app, { ...notifyStats, name }), TypeError);
    }
    assert.throws(() => fileSnapshot(host.app, { ...notifyStats, plugin: "orbit/notify" }), TypeError);
    assert.throws(() => fileSnapshot(host.app, { ...notifyStats, device: "../other" }), TypeError);
    assert.throws(() => fileSnapshot(host.app, { plugin: "orbit-notify", name: "stats", device: "0123abcd" }), TypeError);
  });

  it("fileSnapshot and atomicWriteFile write into .obsidian on a real disk vault while rejecting escapes", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const { createRequire } = await import("node:module");
    const req = createRequire(import.meta.url);
    const { atomicWriteFile } = req("../storage/unified-store.js");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-snap-disk-"));
    try {
      const adapter = {
        getBasePath: () => root,
        exists: async p => fs.existsSync(path.join(root, p)),
        read: async p => fs.promises.readFile(path.join(root, p), "utf8"),
        write: async (p, text) => {
          const target = path.join(root, p);
          await fs.promises.mkdir(path.dirname(target), { recursive: true });
          await fs.promises.writeFile(target, text, "utf8");
        },
        remove: async p => fs.promises.rm(path.join(root, p), { force: true }),
      };
      const host = createHost();
      host.app.vault = { configDir: ".obsidian", adapter };
      const snapshot = fileSnapshot(host.app, notifyStats);
      snapshot.write({ tiles: [7] });
      await snapshot.flush();
      assert.equal(diagnosticsOf(host.app, "snapshot.write-failed").length, 0);
      assert.deepEqual((await snapshot.read()).model, { tiles: [7] });
      await atomicWriteFile(adapter, ".obsidian/plugins/orbit-identity/index/maint.json", "{\"schema\":1}\n", { allowHiddenRoots: [".obsidian"] });
      assert.equal(fs.readFileSync(path.join(root, ".obsidian/plugins/orbit-identity/index/maint.json"), "utf8"), "{\"schema\":1}\n");
      await assert.rejects(() => atomicWriteFile(adapter, ".obsidian/../escape.json", "x", { allowHiddenRoots: [".obsidian"] }), /outside the vault|protected/i);
      await assert.rejects(() => atomicWriteFile(adapter, ".git/config", "x", { allowHiddenRoots: [".obsidian"] }), /outside the vault|protected/i);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
