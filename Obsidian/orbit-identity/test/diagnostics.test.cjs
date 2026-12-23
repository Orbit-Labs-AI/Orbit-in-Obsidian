"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createIdentityHost, deferred } = require("./helpers/identity-host.cjs");

test("Identity unload drains reports that arrive during a write even while another plugin stays attached", async t => {
  const host = await createIdentityHost(t);
  await host.plugin.load();
  const sink = host.plugin.logger.sink, started = deferred(), release = deferred(), events = [];
  sink.attach("orbit-sync");
  sink.configure({ host: host.plugin, write: async (month, text, rows) => {
    started.resolve();
    await release.promise;
    events.push(...rows.map(r => r.event));
  } });
  sink.push({ level: "warn", event: "before.unload" });
  const running = sink.flush();
  await started.promise;
  host.plugin.unload();
  sink.push({ level: "error", event: "during.unload" });
  release.resolve();
  await running;
  await host.settle();
  assert.ok(events.includes("during.unload"));
  assert.equal(sink.stats().pending, 0);
  assert.equal(sink.configured(), false);
  await sink.detach("orbit-sync");
});

test("an update keeps sharing errors when the previous Identity finishes its last write late", async t => {
  const host = await createIdentityHost(t, { files: { "Collaboration/store.json": "{\"schema\":1}\n" } });
  const sink = host.source("orbit-collab-core/diagnostics.js").sinkOf(host.app);
  const previous = {}, started = deferred(), release = deferred();
  sink.orbitOwner = previous;
  sink.configure({ write: () => { started.resolve(); return release.promise; } });
  sink.push({ level: "warn", event: "before.update" });
  const leaving = sink.flush().finally(() => {
    if (sink.orbitOwner === previous) { sink.orbitOwner = null; sink.configure({}); }
  });
  t.after(() => release.resolve());
  await started.promise;
  await host.plugin.load();
  await host.layout();
  for (let step = 0; step < 10 && !host.plugin.diagnosticsKey; step++) await host.clock.advance(1000);
  assert.ok(host.plugin.diagnosticsKey);
  release.resolve();
  await leaving;
  assert.equal(sink.configured(), true);
  host.plugin.logger.warn("after.update");
  await sink.flush();
  assert.ok(host.disk.paths().some(path => path.endsWith(".jsonl") && host.disk.text(path).includes("after.update")));
});

test("an old month of this device's diagnostics goes with a note that Orbit removed it, so that Orbit Sync asks nobody", async t => {
  const host = await createIdentityHost(t, { files: { ".git/": "" } }), { app, disk, source, plugin } = host;
  await plugin.load();
  const storeLayout = source("orbit-collab-core/store-layout.js"), { storeRemovals } = source("orbit-core/collab/store-removals.js");
  storeLayout.setStoreRoot("Collaboration");
  storeLayout.setLayout(2);
  Object.assign(plugin, { layoutStarted: true, layoutConfirmed: true, actor: "octocat" });
  const old = "Collaboration/log/diagnostics/2020-01/octocat--" + plugin.deviceId() + ".jsonl";
  disk.outside.write(old, "{}\n");
  plugin.configureDiagnostics();
  plugin.logger.warn("diag.warning", { detail: "check" });
  await plugin.logger.sink.flush();
  await host.settle();
  assert.equal(disk.exists(old), false);
  assert.deepEqual([...storeRemovals(app).explained(new Map([[old, "{}\n"]]))], [old]);
});

test("performance records stay in .git while warnings and errors reach the shared diagnostics log", async t => {
  const host = await createIdentityHost(t, { files: { ".git/": "" } });
  const { disk, source, plugin } = host;
  await plugin.load();
  const storeLayout = source("orbit-collab-core/store-layout.js");
  storeLayout.setStoreRoot("Collaboration");
  storeLayout.setLayout(2);
  Object.assign(plugin, { layoutStarted: true, layoutConfirmed: true, actor: "octocat" });
  const before = new Set(disk.paths()), logger = plugin.logger;
  plugin.configureDiagnostics();
  logger.perf("startup.phase", 42, { phase: "boot" });
  logger.perf("startup.slow", 300, { phase: "boot" });
  logger.warn("diag.warning", { detail: "check" });
  logger.error("diag.error", new Error("failed"));
  await logger.sink.flush();
  await host.settle();

  const sharedEntries = disk.paths().filter(file => !before.has(file) && !file.startsWith(".git/")).map(file => [file, disk.text(file)]);
  assert.ok(sharedEntries.length > 0, "warn/error must flush to place('diagnostics')");
  for (const [trackedPath, raw] of sharedEntries) {
    assert.ok(trackedPath.startsWith("Collaboration/log/diagnostics/"));
    assert.match(raw, /diag\.warning/);
    assert.match(raw, /diag\.error/);
    assert.doesNotMatch(raw, /startup\.phase/);
    assert.doesNotMatch(raw, /startup\.slow/);
    assert.doesNotMatch(raw, /perf\.summary/);
  }

  const localFiles = disk.paths(".git/orbit-sync/diagnostics").map(file => file.split("/").at(-1));
  assert.ok(localFiles.some(name => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)));
  const todayFile = ".git/orbit-sync/diagnostics/" + localFiles.find(name => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name));
  const localLines = disk.text(todayFile).trim().split("\n").map(line => JSON.parse(line));
  assert.ok(localLines.some(entry => entry.level === "perf" && entry.event === "startup.slow"));
  assert.ok(localLines.some(entry => entry.level === "perf" && entry.event === "perf.summary" && entry.data?.["startup.phase"]?.n === 1));
  assert.equal(localLines.some(entry => entry.level === "warn" || entry.level === "error"), false);

  const escapeTarget = "escape.jsonl";
  disk.outside.write(escapeTarget, "sentinel\n");
  disk.outside.remove(todayFile);
  disk.outside.symlink(disk.at(escapeTarget), todayFile);
  logger.perf("startup.phase.blocked", 99);
  await logger.sink.flush();
  assert.equal(disk.text(escapeTarget), "sentinel\n");
});
