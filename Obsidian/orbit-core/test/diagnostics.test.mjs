import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  SINK_VERSION,
  capWithSummary,
  createLogger,
  createSink,
  diagnosticsFile,
  fileWriter,
  sinkOf,
  sleepGuard,
  thin,
} from "../runtime/diagnostics.js";

describe("orbit-core runtime/diagnostics", () => {
  it("routes perf to writePerf local tier and keeps shared writer for error/warn/manual export", async () => {
    const app = {};
    const sharedWrites = [];
    const localWrites = [];
    const sink = sinkOf(app);
    assert.equal(sink.version, SINK_VERSION);

    sink.configure({
      login: "alice",
      device: "dev12345",
      shared: true,
      base: "/Users/alice/Vault",
      write: async (month, text) => { sharedWrites.push({ month, text }); },
      writePerf: async (month, text) => { localWrites.push({ month, text }); },
    });

    const log = createLogger(app, { plugin: "orbit-sync", build: "0.1.0" });
    log.perf("fast.op", 10, { path: "/Users/alice/Vault/Secret/note.md" });
    log.perf("slow.op", 320, { note: "ghp_1234567890abcd" });
    log.warn("sync.warn", { msg: "email alice@example.com https://alice:secret@github.com/org/repo" });
    log.error("sync.err", new Error("failed at /Users/alice/Vault/file.md"));

    const written = await sink.flush();
    assert.ok(written >= 3);
    assert.equal(sharedWrites.length, 1);
    assert.equal(localWrites.length, 1);

    const sharedLines = sharedWrites[0].text.trim().split("\n").map(JSON.parse);
    assert.ok(sharedLines.every(r => r.level !== "perf"));
    assert.equal(sharedLines[0].data.msg, "email <email> https://<credentials>@github.com/org/repo");
    assert.ok(sharedLines[1].data.error.message.includes("<vault>/file.md"));

    const localLines = localWrites[0].text.trim().split("\n").map(JSON.parse);
    assert.ok(localLines.some(r => r.event === "slow.op" && r.data.note === "<token>"));
    assert.ok(localLines.some(r => r.event === "perf.summary"));

    // Manual export includes perf on the shared writer.
    log.perf("manual.op", 400);
    await sink.exportToShared();
    assert.equal(sharedWrites.length, 2);
    assert.ok(sharedWrites[1].text.includes("manual.op"));
    await log.dispose();
  });

  it("upgrades legacy v1 sinks while preserving buffered records and reserves slot for perf.summary", async () => {
    const legacyRecords = [{ v: 1, ts: new Date().toISOString(), plugin: "old", level: "warn", event: "old.warn" }];
    const app = {
      orbitDiagnostics: {
        version: 1,
        orbitOwner: { id: "legacy" },
        recent: () => legacyRecords,
        stats: () => ({ plugins: ["old-plugin"] }),
      },
    };
    const upgraded = sinkOf(app);
    assert.equal(upgraded.version, SINK_VERSION);
    assert.equal(app.orbitDiagnostics, upgraded);
    assert.equal(upgraded.stats().plugins.includes("old-plugin"), true);
    assert.equal(upgraded.recent(10)[0].event, "old.warn");

    const records = [];
    for (let i = 0; i < 250; i++) {
      records.push({ v: 1, ts: new Date().toISOString(), level: "warn", event: `w.${i}` });
    }
    records.push({ v: 1, ts: new Date().toISOString(), level: "perf", event: "perf.summary", data: { op: { n: 5, total: 50, max: 20 } } });
    const { batch, droppedCount } = capWithSummary(records, 200);
    assert.equal(batch.length, 200);
    assert.equal(batch.at(-1).event, "perf.summary");
    assert.equal(droppedCount, 51);
  });

  it("detects sleep via monotonic drift and powerMonitor suspend/resume hooks", () => {
    let wall = 1_000_000;
    let mono = 10_000;
    const listeners = new Map();
    const pm = {
      on(evt, fn) { listeners.set(evt, fn); },
      removeListener(evt) { listeners.delete(evt); },
    };
    const asleep = sleepGuard(() => wall, () => mono, { powerMonitor: pm, heartbeat: false });

    // Normal monotonic advance matching wall clock -> not sleep.
    wall += 500;
    mono += 500;
    assert.equal(asleep(500), false);

    // Electron powerMonitor suspend/resume catches macOS mach_continuous_time sleep where mono advances too.
    listeners.get("suspend")();
    wall += 120_000;
    mono += 120_000;
    listeners.get("resume")();
    assert.equal(asleep(120_500), true);
    asleep.stop();
  });

  it("formats safe paths for account and single-device fileWriter", async () => {
    assert.equal(diagnosticsFile("2026-11"), "diagnostics/2026-11.jsonl");
    assert.equal(diagnosticsFile("2026-11", "../alice", "dev/1"), "2026-11/.._alice--dev_1.jsonl");
    assert.throws(() => diagnosticsFile("bad"), /Invalid diagnostics month/);

    const files = new Map();
    const adapter = {
      exists: async p => files.has(p),
      stat: async p => ({ size: files.get(p)?.length || 0 }),
      write: async (p, text) => { files.set(p, text); },
      append: async (p, text) => { files.set(p, (files.get(p) || "") + text); },
      list: async () => ({ files: [], folders: [] }),
      remove: async p => { files.delete(p); },
    };
    const write = fileWriter({ adapter, folder: () => ".git/orbit-sync/diagnostics", login: "alice", device: "mac1" });
    const count = await write("2026-11", JSON.stringify({ v: 1, ts: "2026-11-14T00:00:00Z", level: "perf", event: "a", ms: 300 }) + "\n");
    assert.equal(count, 1);
    assert.ok(files.has(".git/orbit-sync/diagnostics/2026-11/alice--mac1.jsonl"));
  });

  it("propagates __ORBIT_SUITE_BUILD__ into logger records and perf.summary, and clears sink config on final detach (V3-33a, V3-34)", async () => {
    const prevBuild = globalThis.__ORBIT_SUITE_BUILD__;
    globalThis.__ORBIT_SUITE_BUILD__ = "0.1.0-dev.8+test";
    try {
      const app = {};
      const localWrites = [];
      const host = { id: "identity" };
      const sink = sinkOf(app);
      sink.configure({
        login: "alice",
        device: "dev99999",
        host,
        write: async () => {},
        writePerf: async (month, text) => { localWrites.push({ month, text }); },
      });

      const log = createLogger(app, { plugin: "orbit-sync" });
      log.perf("fast.task", 15);
      await sink.flush();

      assert.equal(localWrites.length, 1);
      const summary = JSON.parse(localWrites[0].text.trim().split("\n")[0]);
      assert.equal(summary.event, "perf.summary");
      assert.equal(summary.build, "0.1.0-dev.8+test");

      const thinned = thin([
        { v: 1, ts: "2026-11-14T00:00:00Z", device: "dev99999", plugin: "orbit-sync", level: "perf", event: "p1", ms: 10 },
        { v: 1, ts: "2026-11-14T00:00:01Z", device: "dev99999", plugin: "orbit-sync", level: "perf", event: "p1", ms: 20 },
        { v: 1, ts: "2026-11-14T00:00:02Z", device: "dev99999", plugin: "orbit-sync", level: "perf", event: "p1", ms: 30 },
        { v: 1, ts: "2026-11-14T00:00:03Z", device: "dev99999", plugin: "orbit-sync", level: "perf", event: "p1", ms: 40 },
      ]);
      const thinnedSummary = thinned.find(r => r.event === "perf.summary");
      assert.equal(thinnedSummary?.build, "0.1.0-dev.8+test");

      assert.equal(sink.configured(), true);
      await log.dispose();
      assert.equal(sink.configured(), false);
      assert.equal(sink.host, null);
    } finally {
      if (prevBuild === undefined) delete globalThis.__ORBIT_SUITE_BUILD__;
      else globalThis.__ORBIT_SUITE_BUILD__ = prevBuild;
    }
  });
});
