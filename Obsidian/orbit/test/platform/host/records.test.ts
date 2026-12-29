import assert from "node:assert/strict";
import { test } from "node:test";
import { beforeFirstStore, forRecords } from "../../../src/platform/host/records.ts";
import { createObsidianSyncAdapter } from "../../../src/platform/obsidian-sync/adapter.ts";
import { createFakeClock, createFakeObsidianSyncApp, sha256Hex } from "../obsidian-sync/fake-app.ts";

test("the store cannot open itself on timeout, and checking again observes the remaining queue", { tags: ["obsidian-sync.first-start-wait"] }, async () => {
  const clock = createFakeClock();
  const f = createFakeObsidianSyncApp({ allowTypes: ["unsupported"], initial: true, ready: false });
  const sync = createObsidianSyncAdapter({ app: f.app, clock });
  const choice = Promise.withResolvers<void>(), asked = Promise.withResolvers<void>();
  const life = new AbortController();
  let opened = false;
  const start = beforeFirstStore(sync, life.signal, () => {
    asked.resolve();
    return choice.promise;
  }).then(() => { opened = true; });
  await clock.advance(60_000);
  await asked.promise;
  assert.equal(clock.activeTimers, 0);
  assert.equal(opened, false);
  f.instance.newServerFiles.push({ path: "Note.md" });
  f.instance.initial = false;
  f.instance.ready = true;
  choice.resolve();
  await Promise.resolve();
  assert.ok(f.listenerCount() > 0);
  assert.equal(opened, false);
  f.instance.newServerFiles.length = 0;
  f.emit("status-change");
  await start;
  assert.ok(opened);
  assert.equal(clock.activeTimers + f.listenerCount(), 0);
  sync.dispose();
});

test("the default filter, paused Sync, excluded records and missing status at rest need no prompt", { tags: ["obsidian-sync.first-start-wait"] }, async () => {
  for (const options of [{ allowTypes: [] }, { pause: true }, { ignoreFolders: ["Orbit-Ob"] }, { error: true }, {}]) {
    const f = createFakeObsidianSyncApp({ allowTypes: ["unsupported"], ...options });
    if (!Object.keys(options).length) delete f.instance.getStatus;
    const clock = createFakeClock(), sync = createObsidianSyncAdapter({ app: f.app, clock });
    await beforeFirstStore(sync, new AbortController().signal, async () => assert.fail("no question at rest"));
    assert.equal(clock.totalWaitsScheduled + f.listenerCount(), 0);
    sync.dispose();
  }
});

test("Start now releases a stalled download; Wait offers no more questions and resumes automatically", { tags: ["obsidian-sync.first-start-wait"] }, async () => {
  for (const choice of ["start", "wait"] as const) {
    const f = createFakeObsidianSyncApp({ allowTypes: ["unsupported"], initial: true, ready: false });
    const clock = createFakeClock(), sync = createObsidianSyncAdapter({ app: f.app, clock });
    let asked = 0, opened = false;
    const opening = beforeFirstStore(sync, new AbortController().signal, async () => { asked++; return choice; }).then(() => { opened = true; });
    await clock.advance(60_000);
    await clock.advance(6 * 60_000);
    if (choice === "wait") {
      assert.equal(opened, false);
      f.instance.initial = false;
      f.instance.ready = true;
      clock.triggerWake();
    }
    await opening;
    assert.equal(asked, 1);
    assert.equal(f.listenerCount() + clock.activeTimers, 0);
    sync.dispose();
  }
});

test("aborting startup never grants permission to open a new store", { tags: ["obsidian-sync.first-start-wait"] }, async () => {
  const clock = createFakeClock();
  const f = createFakeObsidianSyncApp({ initial: true, allowTypes: ["unsupported"] });
  const sync = createObsidianSyncAdapter({ app: f.app, clock });
  const life = new AbortController();
  const start = beforeFirstStore(sync, life.signal, async () => assert.fail("no prompt after abort"));
  life.abort();
  await assert.rejects(start, { name: "AbortError" });
  assert.equal(clock.activeTimers + f.listenerCount(), 0);
  sync.dispose();
});

test("the same open host checks the current carrier before counting a held or arrived record", { tags: ["obsidian-sync.adapter"] }, () => {
  const f = createFakeObsidianSyncApp({ vaultId: null });
  const sync = createObsidianSyncAdapter({ app: f.app, clock: createFakeClock() });
  const records = forRecords({
    kind: "folder",
    most: 100, nudge() {}, carries: () => ({ yes: true }), arrived: () => "not-yet",
  }, sync);
  const piece = { path: "log/dev/file.jsonl", bytes: 3, sum: sha256Hex("{}\n").slice(0, 20) };
  assert.ok(records.carries(piece.path, 3).yes);
  f.instance.vaultId = "first";
  f.instance.server = { isConnected: () => true, perFileMax: 100 };
  f.instance.syncStatus = "Fully synced";
  f.pushServerFile("Orbit-Ob/" + piece.path, "{}\n");
  assert.equal(records.kind, "obsidian-sync");
  assert.equal(records.carries(piece.path, 3).yes, false);
  f.instance.setSyncType("unsupported", true);
  assert.equal(records.arrived(piece), "yes");
  f.instance.vaultId = null;
  assert.equal(records.kind, "folder");
  assert.ok(records.carries(piece.path, 3).yes);
  assert.equal(records.arrived(piece), "not-yet");
  assert.equal(sync.inspect().phase, "not-set-up");
  sync.dispose();
});

test("only the host translates a log name to the vault path used in Sync", { tags: ["obsidian-sync.adapter"] }, () => {
  const f = createFakeObsidianSyncApp({ allowTypes: ["unsupported"] });
  const sync = createObsidianSyncAdapter({ app: f.app, clock: createFakeClock() });
  const records = forRecords({ ...sync, kind: "obsidian-sync", most: 100, nudge() {} });
  const sum = sha256Hex("{}\n").slice(0, 20);
  const piece = { path: "log/dev1/abc123456789-1-1." + sum + ".jsonl", bytes: 3, sum };
  f.pushServerFile("Orbit-Ob/" + piece.path, "{}\n", { folder: false });
  assert.equal(records.arrived(piece), "yes");
  f.instance.filter.ignoreFolders = ["Orbit-Ob/log"];
  assert.equal(records.carries(piece.path, 3).yes, false);
  assert.notEqual(records.arrived(piece), "yes");
  sync.dispose();
});
