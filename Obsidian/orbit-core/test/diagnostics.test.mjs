import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createComponentClasses } from "../../orbit-testkit/obsidian/components.mjs";
import { createGate } from "../../orbit-testkit/gate.mjs";
import loader from "../../orbit-testkit/loader.cjs";

import {
  DEFAULTS,
  DIAGNOSTICS_FULL_CODE,
  DIAGNOSTICS_WRITE_TIMEOUT_CODE,
  FILE_BYTES,
  FILE_URGENT_RESERVE_BYTES,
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

function captureIntervals() {
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  const live = new Set();
  let created = 0;
  globalThis.setInterval = (fn, ms) => {
    const handle = { fn, ms, unref() {} };
    live.add(handle);
    created += 1;
    return handle;
  };
  globalThis.clearInterval = handle => { live.delete(handle); };
  return {
    get live() { return live.size; },
    get created() { return created; },
    fire() { for (const handle of [...live]) handle.fn(); },
    restore() {
      globalThis.setInterval = realSet;
      globalThis.clearInterval = realClear;
    },
  };
}

function memoryAdapter(files = new Map()) {
  const calls = { exists: 0, stat: 0, append: 0, write: 0 };
  return {
    files,
    calls,
    exists: async p => { calls.exists += 1; return files.has(p); },
    stat: async p => { calls.stat += 1; return { size: (files.get(p) || "").length }; },
    write: async (p, text) => { calls.write += 1; files.set(p, text); },
    append: async (p, text) => { calls.append += 1; files.set(p, (files.get(p) || "") + text); },
    list: async () => ({ files: [], folders: [] }),
    remove: async p => { files.delete(p); },
  };
}

const currentMonth = () => new Date().toISOString().slice(0, 7);

describe("orbit-core runtime/diagnostics", () => {
  it("quitting drains warnings that arrived during a write and releases the listener with the writer", async t => {
    const { Events } = createComponentClasses(globalThis);
    const app = { workspace: new Events() }, sink = sinkOf(app), saved = [], waits = [];
    const quit = () => app.workspace.trigger("quit", { addPromise: work => waits.push(work) });
    const hold = Promise.withResolvers();
    t.after(async () => { hold.resolve(); await sink.detachHost(); });
    const write = async (_month, _text, rows) => { await hold.promise; saved.push(...rows.map(row => row.event)); };
    sink.configure({ write });
    quit();
    assert.equal(waits.length, 0);
    sink.push({ level: "warn", event: "first" });
    const writing = sink.flush();
    sink.push({ level: "error", event: "second" });
    quit();
    hold.resolve();
    await Promise.all([writing, ...waits]);
    assert.equal(waits.length, 1);
    assert.deepEqual(saved, ["first", "second"]);
    quit();
    assert.equal(waits.length, 1);
    await sink.detachHost();
    assert.equal(app.workspace._.quit, undefined);
  });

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
    log.perf("slow.op", 320, { ref: "ghp_1234567890abcd" });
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
    assert.ok(localLines.some(r => r.event === "slow.op" && r.data.ref === "<token>"));
    assert.ok(localLines.some(r => r.event === "perf.summary"));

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

    wall += 500;
    mono += 500;
    assert.equal(asleep(500), false);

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

  it("a record logged before the sink knows the vault shows the vault as <vault> once configure names it", async () => {
    const base = path.join(os.homedir(), "Projects", "Team Vault");
    const app = {};
    const sink = sinkOf(app);
    const log = createLogger(app, { plugin: "orbit-identity" });
    log.warn("device.record-failed", { error: `EACCES: ${base}/Collaboration/devices/x.json` });
    log.error("early.failure", new Error(`cannot read ${base}/Notes/a.md`));
    assert.ok(sink.recent(5).every(record => !JSON.stringify(record).includes(base)));
    const writes = [];
    sink.configure({ login: "alice", device: "dev12345", shared: true, base, write: async (month, text) => { writes.push(text); } });
    await sink.flush();
    const written = writes.join("");
    assert.equal(written.includes("Team Vault"), false);
    assert.ok(written.includes("<vault>/Collaboration/devices/x.json"));
    assert.ok(written.includes("cannot read <vault>/Notes/a.md"));
    assert.ok(sink.recent(5).every(record => !JSON.stringify(record).includes("Team Vault")));
    await log.dispose();
  });

  it("content-like keys never reach a diagnostics record: text, content, body, markdown, excerpt and note", async () => {
    const app = {};
    const sink = sinkOf(app);
    const log = createLogger(app, { plugin: "orbit-notify" });
    const entry = log.warn("render.failed", {
      text: "secret",
      Content: "secret",
      body: { line: "secret" },
      markdown: "# secret",
      excerpt: "secret",
      note: "secret",
      nested: { text: "secret", count: 2 },
      notes: 3,
      path: "Notes/a.md",
    });
    assert.equal(JSON.stringify(entry.data).includes("secret"), false);
    assert.equal(entry.data.text, "<redacted>");
    assert.equal(entry.data.nested.text, "<redacted>");
    assert.equal(entry.data.nested.count, 2);
    assert.equal(entry.data.notes, 3);
    assert.equal(entry.data.path, "Notes/a.md");
    const direct = sink.push({ plugin: "tweet-card", level: "warn", event: "tweet-card.fetch-error", data: { body: "post text" } });
    assert.equal(direct.data.body, "<redacted>");
    await log.dispose();
  });

  it("every logger record carries the suite build, and a plugin's own version goes to version", async () => {
    const previous = globalThis.__ORBIT_SUITE_BUILD__;
    globalThis.__ORBIT_SUITE_BUILD__ = "0.0.9+2026.11.22-dev.12";
    try {
      const app = {};
      const notify = createLogger(app, { plugin: "orbit-notify", build: "0.0.8" });
      const identity = createLogger(app, { plugin: "orbit-identity", build: "0.0.9+2026.11.22-dev.12" });
      const plain = createLogger(app, { plugin: "orbit-projects" });
      const fromNotify = notify.warn("notify.failed", { count: 1 });
      assert.equal(fromNotify.build, "0.0.9+2026.11.22-dev.12");
      assert.equal(fromNotify.version, "0.0.8");
      const fromIdentity = identity.warn("identity.failed", {});
      assert.equal(fromIdentity.build, "0.0.9+2026.11.22-dev.12");
      assert.equal("version" in fromIdentity, false);
      assert.equal(plain.warn("projects.failed", {}).build, "0.0.9+2026.11.22-dev.12");
      for (const log of [notify, identity, plain]) await log.dispose();
    } finally {
      if (previous === undefined) delete globalThis.__ORBIT_SUITE_BUILD__;
      else globalThis.__ORBIT_SUITE_BUILD__ = previous;
    }
  });

  it("one sleep detector and one heartbeat serve every logger of an app, and none is left after the last dispose", async () => {
    const intervals = captureIntervals();
    try {
      const app = {};
      const loggers = ["orbit-board", "orbit-notify", "orbit-sync", "orbit-board"].map(plugin => createLogger(app, { plugin }));
      assert.equal(intervals.created, 1);
      assert.equal(intervals.live, 1);
      for (const log of loggers) await log.dispose();
      assert.equal(intervals.live, 0);
      const again = createLogger(app, { plugin: "orbit-board" });
      assert.equal(intervals.live, 1);
      await again.dispose();
      assert.equal(intervals.live, 0);
    } finally {
      intervals.restore();
    }
  });

  it("disposing one of two loggers with the same plugin name keeps the other attached, and a second dispose changes nothing", async () => {
    const app = {};
    const sink = sinkOf(app);
    sink.configure({ write: async () => {} });
    const plugin = createLogger(app, { plugin: "orbit-comments" });
    const service = createLogger(app, { plugin: "orbit-comments" });
    await service.dispose();
    await service.dispose();
    assert.deepEqual(sink.stats().plugins, ["orbit-comments"]);
    assert.equal(sink.configured(), true);
    await plugin.dispose();
    assert.deepEqual(sink.stats().plugins, []);
    assert.equal(sink.configured(), false);
  });

  it("a perf span across a sleep that only the heartbeat saw is dropped", () => {
    const intervals = captureIntervals();
    try {
      let wall = 1_000_000;
      let mono = 5_000;
      const asleep = sleepGuard(() => wall, () => mono, { heartbeat: true, heartbeatMs: 15_000, powerMonitor: null });
      wall += 15_000;
      mono += 15_000;
      intervals.fire();
      wall += 135_000;
      mono += 135_000;
      intervals.fire();
      assert.equal(asleep(150_000), true);
      assert.equal(asleep(500), false);
      asleep.stop();
      assert.equal(intervals.live, 0);
    } finally {
      intervals.restore();
    }
  });

  it("the ring keeps the newest records in order within a fixed capacity and never splices", () => {
    const sink = createSink({ ringSize: 4 });
    const realSplice = Array.prototype.splice;
    let splices = 0;
    Array.prototype.splice = function countedSplice(...args) {
      splices += 1;
      return realSplice.apply(this, args);
    };
    try {
      for (let i = 0; i < 1000; i++) sink.push({ level: "info", event: `e.${i}` });
    } finally {
      Array.prototype.splice = realSplice;
    }
    assert.equal(splices, 0);
    assert.equal(sink.capacity, 4);
    assert.equal(sink.stats().capacity, 4);
    assert.deepEqual(sink.recent(10).map(r => r.event), ["e.996", "e.997", "e.998", "e.999"]);
    assert.deepEqual(sink.recent(2).map(r => r.event), ["e.998", "e.999"]);
    assert.deepEqual(sink.recent(10, { event: "e.997" }).map(r => r.event), ["e.997"]);
  });

  it("an info record kept with keep: \"local\" goes to the local tier only, never to the shared writer", async () => {
    const app = {};
    const shared = [];
    const local = [];
    const sink = sinkOf(app);
    sink.configure({
      login: "alice",
      device: "dev12345",
      shared: true,
      write: async (month, text) => { shared.push(text); },
      writePerf: async (month, text) => { local.push(text); },
    });
    const log = createLogger(app, { plugin: "orbit-sync" });
    log.info("sync.summary", { pulls: 3 }, { keep: "local" });
    log.info("sync.conflict", { count: 1 }, { keep: true });
    await sink.flush();
    assert.ok(local.join("").includes("sync.summary"));
    assert.equal(shared.join("").includes("sync.summary"), false);
    assert.ok(shared.join("").includes("sync.conflict"));
    assert.equal(local.join("").includes("sync.conflict"), false);

    sink.configure({ login: "alice", device: "dev12345", shared: true, write: async (month, text) => { shared.push(text); } });
    log.info("sync.summary", { pulls: 4 }, { keep: "local" });
    await sink.flush();
    assert.equal(shared.join("").includes("sync.summary"), false);
    await log.dispose();
  });

  it("local(event, data) is an info record for the device's local tier only, the way Orbit Sync keeps its summaries and offline errors", async () => {
    const app = {};
    const shared = [];
    const local = [];
    const sink = sinkOf(app);
    sink.configure({ login: "alice", device: "dev12345", shared: true, write: async (month, text) => { shared.push(text); }, writePerf: async (month, text) => { local.push(text); } });
    const log = createLogger(app, { plugin: "orbit-sync" });
    log.local("sync.summary", { pulls: 2 });
    await sink.flush();
    const records = local.join("").trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(records.filter(record => record.event === "sync.summary").map(record => [record.level, record.data]), [["info", { pulls: 2 }]]);
    assert.equal(shared.join("").includes("sync.summary"), false);
    await log.dispose();
  });

  it("a record for the local tier stays in memory on a sink of the installed build, which knows no local tier and would write it to the shared file", async () => {
    const pushed = [];
    const app = { orbitDiagnostics: { version: 2, push: record => { pushed.push(record); return record; }, attach() {}, detach() {} } };
    const log = createLogger(app, { plugin: "orbit-sync" });
    log.local("sync.summary", { pulls: 1 });
    log.info("sync.offline", { at: 1 }, { keep: "local" });
    log.info("sync.conflict", { count: 1 }, { keep: true });
    assert.deepEqual(pushed.map(record => [record.event, record.keep]), [["sync.summary", false], ["sync.offline", false], ["sync.conflict", true]]);
    await log.dispose();
  });

  it("a fast perf record logged with keep is kept on its own for the local tier, while other fast perf is only counted", async () => {
    const app = {};
    const local = [];
    const sink = sinkOf(app);
    sink.configure({ login: "alice", device: "dev12345", shared: true, write: async () => {}, writePerf: async (month, text) => { local.push(text); } });
    const log = createLogger(app, { plugin: "orbit-identity" });
    log.perf("startup.milestone.identity:actor", 12, undefined, { keep: true });
    log.span("startup.task.notify:rows", undefined, { keep: true }).end();
    log.perf("render.fast", 12);
    await sink.flush();
    const records = local.join("").trim().split("\n").map(line => JSON.parse(line));
    assert.ok(records.some(record => record.event === "startup.milestone.identity:actor" && record.ms === 12));
    assert.ok(records.some(record => record.event === "startup.task.notify:rows"));
    assert.equal(records.some(record => record.event === "render.fast"), false);
    assert.equal(records.find(record => record.event === "perf.summary").data["render.fast"].n, 1);
    await log.dispose();
  });

  it("a transient failure retries urgent records once without another report, but never retries a full month", async t => {
    for (const failure of ["once", "always", "full"]) {
      const clock = createClock(), sandbox = loader.createSandbox({}, { globals: clock.globals() });
      const sink = sandbox.source("orbit-core/runtime/diagnostics.js").createSink({ urgentMs: 20 });
      t.after(() => sink.configure({}));
      let attempts = 0;
      sink.configure({ write: async () => {
        attempts++;
        if (attempts === 1 || failure !== "once") throw Object.assign(new Error("busy"), { code: failure === "full" ? DIAGNOSTICS_FULL_CODE : "EBUSY" });
      } });
      sink.push({ level: "error", event: "only" });
      await clock.advance(20);
      assert.equal(attempts, 1);
      await clock.advance(20);
      assert.equal(attempts, failure === "full" ? 1 : 2);
      await clock.advance(1000);
      assert.equal(attempts, failure === "full" ? 1 : 2);
      assert.equal(sink.stats().written, failure === "once" ? 1 : 0);
      assert.equal(sink.stats().pending, 0);
    }
  });

  for (const detach of ["detach", "detachHost"]) it(`${detach} drains warnings queued during the last write`, async t => {
    const sink = createSink(), owner = {}, gate = createGate(), hold = gate.faults.hold("write"), written = [];
    sink.attach("observer");
    t.after(() => sink.detach("observer"));
    sink.configure({ host: owner, write: (month, text, rows) => gate.perform({ op: "write" }, { whole: () => {
      written.push(...rows.map(r => r.event));
    } }) });
    sink.push({ level: "error", event: "first" });
    const running = sink.flush();
    await hold.reached;
    const leaving = detach === "detach" ? sink.detach("observer") : sink.detachHost(owner);
    sink.push({ level: "warn", event: "second" });
    hold.release();
    await Promise.all([running, leaving]);
    assert.deepEqual(written, ["first", "second"]);
    assert.equal(sink.stats().pending, 0);
    assert.equal(sink.configured(), false);
  });

  it("an old host cannot flush or detach the writer a new host installed during unload", async t => {
    const sink = createSink(), gate = createGate(), hold = gate.faults.hold("write"), old = {}, next = {}, events = [];
    t.after(() => sink.configure({}));
    sink.configure({ host: old, write: () => gate.perform({ op: "write" }, { whole: () => 1 }) });
    sink.push({ level: "warn", event: "leaving" });
    const leaving = sink.detachHost(old);
    await hold.reached;
    sink.configure({ host: next, write: async (month, text, rows) => { events.push(...rows.map(r => r.event)); } });
    sink.push({ level: "warn", event: "new" });
    hold.release();
    await leaving;
    await sink.detachHost(old);
    assert.equal(sink.configured(), true);
    assert.deepEqual(events, []);
    await sink.detachHost(next);
    assert.deepEqual(events, ["new"]);
  });

  it("a torn last line never swallows the next diagnostics record or changes earlier bytes", async () => {
    const month = currentMonth(), target = `log/diagnostics/${month}/alice--mac1.jsonl`;
    for (const tail of ['{"event":"cut', '{"event":"whole"}', '{"event":"whole"}\n']) {
      const adapter = memoryAdapter(new Map([[target, tail]]));
      adapter.read = async p => adapter.files.get(p);
      const write = fileWriter({ adapter, folder: () => "log/diagnostics", login: "alice", device: "mac1" });
      const row = { level: "warn", event: "after" };
      await write(month, "", [row]);
      assert.equal(adapter.files.get(target), `${tail.trimEnd()}\n${JSON.stringify(row)}\n`);
    }
  });

  it("this device's files of old months go in the way the host removes files, and nobody else's go", async () => {
    const root = "log/diagnostics", [old, other, recent] = ["2026-01/alice--mac1", "2026-01/bob--pc", "2026-11/alice--mac1"].map(name => `${root}/${name}.jsonl`), removed = [];
    const adapter = memoryAdapter(new Map([old, other, recent].map(path => [path, ""])));
    adapter.list = async folder => (folder === root ? { files: [], folders: [`${root}/2026-01`, `${root}/2026-11`] } : { files: [...adapter.files.keys()].filter(path => path.startsWith(`${folder}/`)), folders: [] });
    adapter.remove = async () => { throw new Error("removed without the host"); };
    const write = fileWriter({ adapter, folder: () => root, login: "alice", device: "mac1", remove: async path => { removed.push(path); } });
    await write("2026-12", "", [{ v: 1, ts: "2026-12-14T00:00:00Z", level: "warn", event: "w" }]);
    assert.deepEqual(removed, [old]);
  });

  it("the file writer uses the records it is given and checks the month file once per session", async () => {
    const adapter = memoryAdapter();
    const write = fileWriter({ adapter, folder: () => "log/diagnostics", login: "alice", device: "mac1" });
    const record = { v: 1, ts: "2026-11-14T00:00:00Z", level: "warn", event: "w" };
    for (let i = 0; i < 3; i++) assert.equal(await write("2026-11", "not json\n", [record]), 1);
    assert.equal(adapter.calls.exists + adapter.calls.stat, 1);
    assert.equal(adapter.calls.write, 1);
    assert.equal(adapter.calls.append, 2);
    assert.equal(adapter.files.get("log/diagnostics/2026-11/alice--mac1.jsonl").trim().split("\n").length, 3);
  });

  it("past the monthly cap only errors and warnings are written, and past the reserve the month counts as full", async () => {
    const month = currentMonth();
    const target = `log/diagnostics/${month}/alice--mac1.jsonl`;
    const ts = new Date().toISOString();
    const records = [
      { v: 1, ts, level: "warn", event: "w" },
      { v: 1, ts, level: "info", event: "i" },
      { v: 1, ts, level: "perf", event: "p", ms: 300 },
    ];
    const nearlyFull = memoryAdapter(new Map([[target, "x".repeat(FILE_BYTES + 10)]]));
    const urgentOnly = fileWriter({ adapter: nearlyFull, folder: () => "log/diagnostics", login: "alice", device: "mac1" });
    assert.equal(await urgentOnly(month, "", records), 1);
    assert.ok(nearlyFull.files.get(target).endsWith(`${JSON.stringify(records[0])}\n`));

    const full = memoryAdapter(new Map([[target, "x".repeat(FILE_BYTES + FILE_URGENT_RESERVE_BYTES + 10)]]));
    const fullWriter = fileWriter({ adapter: full, folder: () => "log/diagnostics", login: "alice", device: "mac1" });
    await assert.rejects(() => fullWriter(month, "", records), { code: DIAGNOSTICS_FULL_CODE });

    const app = {};
    const sink = sinkOf(app);
    sink.configure({ login: "alice", device: "mac1", shared: true, write: fullWriter, writePerf: async () => {} });
    const log = createLogger(app, { plugin: "orbit-sync" });
    log.warn("one", {});
    await sink.flush();
    log.warn("two", {});
    await sink.flush();
    assert.equal(sink.stats().full, month);
    assert.equal(sink.recent(20, { event: "diagnostics.file-full" }).length, 1);
    assert.equal(sink.recent(20, { event: "diagnostics.write-failed" }).length, 0);
    await log.dispose();
  });

  it("a write that never finishes ends at the write deadline, so later records are still written", async t => {
    mock.timers.enable({ apis: ["setTimeout"] });
    t.after(() => mock.timers.reset());
    const sink = createSink();
    const written = [];
    let hang = true;
    sink.configure({
      login: "alice",
      device: "dev12345",
      shared: true,
      write: (month, text) => (hang ? new Promise(() => {}) : Promise.resolve(written.push(text))),
    });
    sink.push({ plugin: "orbit-sync", level: "warn", event: "first" });
    const first = sink.flush();
    for (let turn = 0; turn < 5; turn++) await Promise.resolve();
    mock.timers.tick(DEFAULTS.writeDeadlineMs);
    assert.equal(await first, 0);
    const failure = sink.recent(10, { event: "diagnostics.write-failed" });
    assert.equal(failure.length, 1);
    assert.equal(failure[0].data.code, DIAGNOSTICS_WRITE_TIMEOUT_CODE);
    hang = false;
    sink.push({ plugin: "orbit-sync", level: "warn", event: "second" });
    assert.equal(await sink.flush(), 1);
    assert.ok(written.join("").includes("second"));
  });
});
