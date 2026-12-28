import assert from "node:assert/strict";
import { test } from "node:test";
import type { CarrierPort, CarrierState } from "../../../src/contracts/transport.ts";
import {
  createObsidianSyncAdapter,
  parseConflictCopyPath,
  SYNC_BORROWED,
  type HoldRecord,
  type HoldStore,
} from "../../../src/platform/obsidian-sync/index.ts";
import { createFakeClock, createFakeObsidianSyncApp, sha256Hex } from "./fake-app.ts";

function createMemoryHoldStore(initial: HoldRecord | null = null): HoldStore & { current: HoldRecord | null; writes: HoldRecord[] } {
  let current = initial;
  const writes: HoldRecord[] = [];
  return {
    get current() { return current; },
    set current(v) { current = v; },
    writes,
    async read() { return current; },
    async write(record) { current = record; writes.push(record); },
    async clear() { current = null; },
  };
}

function createRecordingPort() {
  const states: CarrierState[] = [];
  const broughtCalls: Array<{ files: readonly { readonly path: string; readonly gone?: true; readonly author?: string }[]; whole: boolean }> = [];
  const clashes: Array<{ path: string; base: Uint8Array | null; ours: Uint8Array; theirs: Uint8Array }> = [];
  let provenCount = 0;
  const port: CarrierPort = {
    brought(files, whole) { broughtCalls.push({ files, whole }); },
    clashed(path, base, ours, theirs) { clashes.push({ path, base, ours, theirs }); },
    proven() { provenCount++; },
    state(now) { states.push(now); },
  };
  return {
    port,
    states,
    broughtCalls,
    clashes,
    get provenCount() { return provenCount; },
  };
}

test("reports not-set-up when Obsidian Sync is off or has no remote vault connected", { tags: ["obsidian-sync.adapter"] }, async () => {
  const clock = createFakeClock();
  const offFake = createFakeObsidianSyncApp({ enabled: false, vaultId: null, vaultName: null });
  const offAdapter = createObsidianSyncAdapter({ app: offFake.app, clock });
  assert.equal(offAdapter.kind, "obsidian-sync");
  assert.equal(offAdapter.state.phase, "not-set-up");
  assert.equal(offAdapter.arrived({ path: "Notes/a.md", bytes: 10, sum: "0".repeat(20) }), "never");
  assert.equal(offAdapter.inspect().carriesOrbitRecords, false);
  offAdapter.dispose();

  const noVaultFake = createFakeObsidianSyncApp({ enabled: true, vaultId: null, vaultName: null });
  const noVaultAdapter = createObsidianSyncAdapter({ app: noVaultFake.app, clock });
  assert.equal(noVaultAdapter.state.phase, "not-set-up");
  assert.equal(noVaultAdapter.vaultInfo().enabled, true);
  assert.equal(noVaultAdapter.vaultInfo().connected, false);
  assert.equal(noVaultAdapter.inspect().canOpenSettings, true);
  noVaultAdapter.dispose();
});

test("first download transitions from working to settled and waitForFirstDownload settles on event without polling", { tags: ["obsidian-sync.first-start-wait", "obsidian-sync.adapter"] }, async () => {
  const clock = createFakeClock();
  const fake = createFakeObsidianSyncApp({
    initial: true,
    ready: false,
    syncing: true,
    allowTypes: ["image", "audio", "pdf", "video", "unsupported"],
  });
  fake.instance.newServerFiles.push({ path: "Orbit/log/d1/a.jsonl", uid: 1, size: 120 });

  const adapter = createObsidianSyncAdapter({ app: fake.app, clock });
  const rec = createRecordingPort();
  const stop = new AbortController();
  await adapter.start(rec.port, stop.signal);

  assert.equal(adapter.state.phase, "working");
  assert.equal(adapter.state.waiting, 1);

  const waitPromise = adapter.waitForFirstDownload({ timeoutMs: 60_000 }, stop.signal);
  await Promise.resolve();

  fake.pushServerFile("Orbit/log/d1/a.jsonl", '{"a":1}\n', { uid: 1 });
  fake.instance.newServerFiles.length = 0;
  fake.instance.initial = false;
  fake.instance.ready = true;
  fake.instance.syncing = false;
  fake.emit("status-change");

  const waitResult = await waitPromise;
  assert.equal(waitResult.settled, true);
  assert.equal(waitResult.reason, "settled");
  assert.equal(adapter.state.phase, "settled");
  assert.equal(adapter.state.waiting, 0);
  assert.equal(rec.states.at(-1)?.phase, "settled");

  stop.abort();
  adapter.dispose();
  assert.equal(fake.listenerCount(), 0);
});

test("waitForFirstDownload reports timeout after 60s without claiming settled", { tags: ["obsidian-sync.first-start-wait"] }, async () => {
  const clock = createFakeClock();
  const fake = createFakeObsidianSyncApp({ initial: true, ready: false, syncing: true });
  fake.instance.newServerFiles.push({ path: "Notes/big.md", uid: 2, size: 1000 });
  const adapter = createObsidianSyncAdapter({ app: fake.app, clock });
  const stop = new AbortController();

  const waitPromise = adapter.waitForFirstDownload({ timeoutMs: 60_000 }, stop.signal);
  await clock.advance(60_000);
  const res = await waitPromise;
  assert.equal(res.settled, false);
  assert.equal(res.reason, "timeout");
  assert.equal(res.waitedMs, 60_000);

  stop.abort();
  adapter.dispose();
});

test("delivers single files in any order and represents renames as deletion plus new file", { tags: ["obsidian-sync.adapter"] }, async () => {
  const clock = createFakeClock();
  const fake = createFakeObsidianSyncApp({
    allowTypes: ["image", "audio", "pdf", "video", "unsupported"],
  });
  fake.pushServerFile("Notes/old.md", "hello", { uid: 10, device: "Mac" });

  const adapter = createObsidianSyncAdapter({ app: fake.app, clock });
  const rec = createRecordingPort();
  const stop = new AbortController();
  await adapter.start(rec.port, stop.signal);

  fake.pushServerFile("Notes/second.md", "two", { uid: 11, device: "iPhone", user: 42 });
  fake.pushServerFile("Notes/first.md", "one", { uid: 12, device: "iPhone", user: 42 });
  fake.emit("status-change");

  assert.equal(rec.broughtCalls.length, 1);
  assert.equal(rec.broughtCalls[0]?.whole, false);
  const paths = rec.broughtCalls[0]!.files.map(f => f.path).sort();
  assert.deepEqual(paths, ["Notes/first.md", "Notes/second.md"]);
  assert.ok(rec.provenCount >= 1);

  fake.pushServerFile("Notes/old.md", null, { uid: 13, device: "iPhone" });
  fake.pushServerFile("Notes/renamed.md", "hello", { uid: 14, device: "iPhone" });
  fake.emit("status-change");

  const renameBatch = rec.broughtCalls.at(-1)!;
  assert.equal(renameBatch.whole, false);
  assert.ok(renameBatch.files.some(f => f.path === "Notes/old.md" && f.gone === true));
  assert.ok(renameBatch.files.some(f => f.path === "Notes/renamed.md" && !f.gone));
  assert.equal(adapter.pageVersion("Notes/old.md")?.deleted, true);
  assert.equal(adapter.pageVersion("Notes/renamed.md")?.uid, 14);
  assert.equal(adapter.vaultInfo().version, 14);

  stop.abort();
  adapter.dispose();
});

test("arrived proves delivery only when server hash and byte size match a carried piece", { tags: ["obsidian-sync.adapter"] }, async () => {
  const clock = createFakeClock();
  const fake = createFakeObsidianSyncApp({
    allowTypes: ["image", "audio", "pdf", "video", "unsupported"],
  });
  const body = '{"act":"1"}\n';
  const bytes = new TextEncoder().encode(body).byteLength;
  const fullHash = sha256Hex(body);
  const shortSum = fullHash.slice(0, 20);

  fake.putLocalFile("Orbit/log/dev1/a.jsonl", body);
  const adapter = createObsidianSyncAdapter({ app: fake.app, clock });

  assert.equal(adapter.arrived({ path: "Orbit/log/dev1/a.jsonl", bytes, sum: shortSum }), "not-yet");

  fake.pushServerFile("Orbit/log/dev1/a.jsonl", body, { uid: 5 });
  assert.equal(adapter.arrived({ path: "Orbit/log/dev1/a.jsonl", bytes, sum: shortSum }), "yes");
  assert.equal(adapter.arrived({ path: "Orbit/log/dev1/a.jsonl", bytes: bytes + 1, sum: shortSum }), "not-yet");
  assert.equal(adapter.arrived({ path: "Orbit/log/dev1/a.jsonl", bytes, sum: "f".repeat(20) }), "not-yet");

  fake.instance.setSyncType("unsupported", false);
  assert.equal(adapter.arrived({ path: "Orbit/log/dev1/a.jsonl", bytes, sum: shortSum }), "never");

  adapter.dispose();
});

test("carries classifies type-off, too-large, hidden, excluded, and invalid names accurately", { tags: ["obsidian-sync.adapter", "obsidian-sync.settings-status"] }, () => {
  const clock = createFakeClock();
  const fake = createFakeObsidianSyncApp({
    allowTypes: ["image", "pdf"],
    ignoreFolders: ["Archive", "Drafts/Private"],
    perFileMax: 5 * 1024 * 1024,
  });
  const adapter = createObsidianSyncAdapter({ app: fake.app, clock });

  assert.equal(adapter.most, 5 * 1024 * 1024);
  assert.deepEqual(adapter.carries("Notes/hello.md", 1024), { yes: true });
  assert.deepEqual(adapter.carries("Board.canvas", 2048), { yes: true });
  assert.deepEqual(adapter.carries("Table.base", 512), { yes: true });
  assert.deepEqual(adapter.carries("pic.png", 4096), { yes: true });

  const jsonl = adapter.carries("Orbit/log/d1/act.jsonl", 512);
  assert.equal(jsonl.yes, false);
  assert.equal(jsonl.why, "type-off");
  assert.equal(jsonl.way?.id, "obsidian-sync.enable-other-types");

  const audio = adapter.carries("clip.mp3", 1024);
  assert.equal(audio.yes, false);
  assert.equal(audio.why, "type-off");
  assert.equal(audio.way?.id, "obsidian-sync.open-settings");

  const pluginMain = adapter.carries(".obsidian/plugins/orbit/main.js", 100_000);
  assert.equal(pluginMain.yes, false);
  assert.equal(pluginMain.why, "type-off");

  const tooBig = adapter.carries("Notes/huge.md", 5 * 1024 * 1024 + 1);
  assert.equal(tooBig.yes, false);
  assert.equal(tooBig.why, "too-large");

  const hidden = adapter.carries(".git/HEAD", 30);
  assert.equal(hidden.yes, false);
  assert.equal(hidden.why, "hidden");

  const hiddenDot = adapter.carries(".hidden/note.md", 30);
  assert.equal(hiddenDot.yes, false);
  assert.equal(hiddenDot.why, "hidden");

  const workspace = adapter.carries(".obsidian/workspace.json", 30);
  assert.equal(workspace.yes, false);
  assert.equal(workspace.why, "hidden");

  const excluded = adapter.carries("Archive/old.md", 100);
  assert.equal(excluded.yes, false);
  assert.equal(excluded.why, "excluded");

  const badName = adapter.carries("Notes/../escape.md", 100);
  assert.equal(badName.yes, false);
  assert.equal(badName.why, "name");

  const reportBefore = adapter.inspect();
  assert.equal(reportBefore.carriesOrbitRecords, false);
  assert.equal(reportBefore.otherTypesEnabled, false);
  assert.ok(reportBefore.warning !== null);

  assert.equal(adapter.enableOtherTypes(), true);
  assert.deepEqual(adapter.carries("Orbit/log/d1/act.jsonl", 512), { yes: true });
  assert.equal(adapter.inspect().carriesOrbitRecords, true);
  assert.equal(adapter.inspect().warning, null);

  adapter.dispose();
});

test("paused, offline, and expired subscription states are distinguished truthfully", { tags: ["obsidian-sync.adapter", "obsidian-sync.settings-status"] }, async () => {
  const clock = createFakeClock();
  let online = true;
  const fake = createFakeObsidianSyncApp({
    allowTypes: ["image", "audio", "pdf", "video", "unsupported"],
  });
  const adapter = createObsidianSyncAdapter({ app: fake.app, clock, isOnline: () => online });
  const rec = createRecordingPort();
  const stop = new AbortController();
  await adapter.start(rec.port, stop.signal);

  assert.equal(adapter.state.phase, "settled");

  fake.instance.setPause(true);
  assert.equal(adapter.state.phase, "paused");
  fake.instance.setPause(false);
  assert.equal(adapter.state.phase, "settled");

  online = false;
  adapter.refreshOnline();
  assert.equal(adapter.state.phase, "offline");
  online = true;
  adapter.refreshOnline();
  assert.equal(adapter.state.phase, "settled");

  fake.instance.error = true;
  fake.logEntry({ info: "Your subscription to Obsidian Sync has expired. Please renew.", error: true });
  fake.emit("status-change");
  assert.equal(adapter.state.phase, "failed");
  const report = adapter.inspect();
  assert.equal(report.subscriptionExpired, true);
  assert.match(report.summary.en, /subscription/i);
  assert.match(report.summary.zh, /订阅/);

  stop.abort();
  adapter.dispose();
});

test("hold writes persistence before pausing, caps at two minutes, and crash recovery resumes only Orbit's pause", { tags: ["obsidian-sync.adapter"] }, async () => {
  const clock = createFakeClock();
  const fake = createFakeObsidianSyncApp({
    allowTypes: ["image", "audio", "pdf", "video", "unsupported"],
  });
  const store = createMemoryHoldStore();
  const order: string[] = [];
  const origWrite = store.write.bind(store);
  store.write = async record => { order.push("write-store"); await origWrite(record); };
  const origSetPause = fake.instance.setPause.bind(fake.instance);
  fake.instance.setPause = (p: boolean) => { order.push(`setPause:${p}`); origSetPause(p); };

  const adapter = createObsidianSyncAdapter({ app: fake.app, clock, holdStore: store });
  const holdCtrl = new AbortController();
  const holdPromise = adapter.hold({ en: "Bulk archive", zh: "批量归档" }, holdCtrl.signal);
  for (let i = 0; i < 6; i++) await Promise.resolve();

  assert.deepEqual(order.slice(0, 2), ["write-store", "setPause:true"]);
  assert.equal(fake.instance.pause, true);
  assert.ok(store.current !== null);

  holdCtrl.abort();
  await holdPromise;
  assert.equal(fake.instance.pause, false);
  assert.equal(store.current, null);

  const capCtrl = new AbortController();
  const capPromise = adapter.hold({ en: "Long move", zh: "大移动" }, capCtrl.signal);
  for (let i = 0; i < 6; i++) await Promise.resolve();
  assert.equal(fake.instance.pause, true);
  await clock.advance(120_000);
  await capPromise;
  assert.equal(fake.instance.pause, false);
  assert.equal(store.current, null);
  adapter.dispose();

  const crashFake = createFakeObsidianSyncApp({ pause: true });
  const crashStore = createMemoryHoldStore({
    id: "hold-crashed",
    why: { en: "Interrupted migration", zh: "中断的迁移" },
    startedAt: clock.now() - 5_000,
    pausedByOrbit: true,
  });
  const recovered = createObsidianSyncAdapter({ app: crashFake.app, clock, holdStore: crashStore });
  const rec = createRecordingPort();
  const stop = new AbortController();
  await recovered.start(rec.port, stop.signal);
  assert.equal(crashFake.instance.pause, false);
  assert.equal(crashStore.current, null);
  stop.abort();
  recovered.dispose();

  const userPausedFake = createFakeObsidianSyncApp({ pause: true });
  const emptyStore = createMemoryHoldStore(null);
  const respectful = createObsidianSyncAdapter({ app: userPausedFake.app, clock, holdStore: emptyStore });
  const stop2 = new AbortController();
  await respectful.start(createRecordingPort().port, stop2.signal);
  assert.equal(userPausedFake.instance.pause, true);
  stop2.abort();
  respectful.dispose();
});

test("reads conflict mode, merge logs, conflict copy filenames, and version history across renames", { tags: ["obsidian-sync.versions", "obsidian-sync.adapter"] }, async () => {
  const clock = createFakeClock();
  const fake = createFakeObsidianSyncApp({ conflictAction: "conflict" });
  fake.addHistoryEntry("Notes/new.md", { uid: 22, ts: 2000, size: 12, path: "Notes/new.md", device: "Mac", user: 42 }, "new text v2");
  fake.addHistoryEntry("Notes/new.md", { uid: 21, ts: 1500, size: 10, path: "Notes/new.md", relatedpath: "Notes/old.md", device: "Mac", user: 42 }, "moved text");
  fake.addHistoryEntry("Notes/old.md", { uid: 20, ts: 1000, size: 8, path: "Notes/old.md", device: "iPhone", user: 42 }, "old text");
  fake.logEntry({ file: "Notes/new.md", info: "Conflicted copy stored", type: "merge" });

  const adapter = createObsidianSyncAdapter({ app: fake.app, clock });
  assert.equal(adapter.conflictMode(), "conflict");
  const conflicts = adapter.conflicts();
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0]?.path, "Notes/new.md");

  const parsed1 = parseConflictCopyPath("Notes/Plan (Conflicted copy iPhone 202612290730).md");
  assert.deepEqual(parsed1, {
    originalPath: "Notes/Plan.md",
    copyPath: "Notes/Plan (Conflicted copy iPhone 202612290730).md",
    device: "iPhone",
    stamp: "202612290730",
  });
  const parsed2 = parseConflictCopyPath("Diagram (Conflicted copy).canvas");
  assert.deepEqual(parsed2, {
    originalPath: "Diagram.canvas",
    copyPath: "Diagram (Conflicted copy).canvas",
    device: null,
    stamp: null,
  });
  assert.equal(parseConflictCopyPath("Notes/Regular.md"), null);

  const history = await adapter.versions("Notes/new.md", { limit: 10 });
  assert.equal(history.ok, true);
  if (history.ok) {
    assert.deepEqual(history.items.map(i => i.uid), [22, 21, 20]);
    assert.equal(history.items[2]?.path, "Notes/old.md");
  }

  const content = await adapter.readVersion(20);
  assert.equal(content.ok, true);
  if (content.ok) assert.equal(content.text, "old text");

  const restored = await adapter.restoreVersion(20, "Notes/new.md");
  assert.equal(restored.ok, true);
  assert.deepEqual(fake.restoredCalls, [{ uid: 20, path: "Notes/new.md" }]);

  const users = await adapter.usernames();
  assert.deepEqual(users, { "42": "Alice" });
  adapter.dispose();
});

test("lacking any single borrowed member degrades only that capability and never crashes", { tags: ["obsidian-sync.adapter", "obsidian-sync.versions"] }, async () => {
  const clock = createFakeClock();
  for (const member of SYNC_BORROWED) {
    const fake = createFakeObsidianSyncApp({
      allowTypes: ["image", "audio", "pdf", "video", "unsupported"],
    });
    fake.pushServerFile("Notes/a.md", "hello", { uid: 1 });
    fake.omitMember(member.id);

    const adapter = createObsidianSyncAdapter({ app: fake.app, clock });
    const rec = createRecordingPort();
    const stop = new AbortController();

    await adapter.start(rec.port, stop.signal);
    const state = adapter.state;
    assert.ok(["not-set-up", "settled", "working", "offline", "paused", "stopped", "failed"].includes(state.phase), `valid phase when ${member.id} missing`);
    const carries = adapter.carries("Notes/a.md", 5);
    assert.equal(typeof carries.yes, "boolean");
    const arrived = adapter.arrived({ path: "Notes/a.md", bytes: 5, sum: sha256Hex("hello").slice(0, 20) });
    assert.ok(["yes", "not-yet", "never"].includes(arrived));
    adapter.nudge();
    adapter.vaultInfo();
    adapter.pageVersion("Notes/a.md");
    adapter.conflictMode();
    adapter.conflicts();
    const report = adapter.inspect();
    assert.ok(report.missingMembers.includes(member.id) || (member.id !== "syncPlugin" && report.missingMembers.includes("syncPlugin")),
      `missing member ${member.id} must be reported`);
    const hist = await adapter.versions("Notes/a.md");
    assert.equal(typeof hist.ok, "boolean");
    const txt = await adapter.readVersion(1);
    assert.equal(typeof txt.ok, "boolean");
    await adapter.usernames();
    adapter.openSettings();

    stop.abort();
    adapter.dispose();
  }
});

test("a quiet hour costs zero wake-ups and schedules zero timers while idle", { tags: ["obsidian-sync.adapter"] }, async () => {
  const clock = createFakeClock();
  const fake = createFakeObsidianSyncApp({
    allowTypes: ["image", "audio", "pdf", "video", "unsupported"],
  });
  const adapter = createObsidianSyncAdapter({ app: fake.app, clock });
  const rec = createRecordingPort();
  const stop = new AbortController();
  await adapter.start(rec.port, stop.signal);

  const statesBefore = rec.states.length;
  const watches: number[] = [];
  const unwatch = adapter.watch(() => { watches.push(clock.now()); });

  await clock.advance(60 * 60 * 1000);

  assert.equal(clock.activeTimers, 0);
  assert.equal(clock.totalWaitsScheduled, 0);
  assert.equal(clock.totalWakeUps, 0);
  assert.equal(rec.states.length, statesBefore);
  assert.equal(watches.length, 0);

  unwatch();
  stop.abort();
  adapter.dispose();
  assert.equal(fake.listenerCount(), 0);
});

test("throwing borrowed member self-disables without breaking sibling capabilities", { tags: ["obsidian-sync.adapter"] }, () => {
  const clock = createFakeClock();
  let calls = 0;
  const fake = createFakeObsidianSyncApp({
    allowTypes: ["image", "audio", "pdf", "video", "unsupported"],
  });
  fake.instance.getStatus = () => {
    calls++;
    throw new Error("boom in newer Obsidian");
  };
  const adapter = createObsidianSyncAdapter({ app: fake.app, clock });
  assert.equal(adapter.state.phase, "settled");
  assert.equal(adapter.state.phase, "settled");
  assert.equal(calls, 1);
  assert.ok(adapter.inspect().missingMembers.includes("syncStatus"));
  assert.equal(adapter.carries("Orbit/log/d1/a.jsonl", 64).yes, true);
  assert.equal(adapter.vaultInfo().connected, true);
  adapter.dispose();
});

test("nested holds keep Sync paused until every caller finishes and resume once", { tags: ["obsidian-sync.adapter"] }, async () => {
  const clock = createFakeClock();
  const fake = createFakeObsidianSyncApp({});
  const store = createMemoryHoldStore();
  const adapter = createObsidianSyncAdapter({ app: fake.app, clock, holdStore: store });

  const c1 = new AbortController();
  const c2 = new AbortController();
  const h1 = adapter.hold({ en: "First", zh: "第一个" }, c1.signal);
  const h2 = adapter.hold({ en: "Second", zh: "第二个" }, c2.signal);
  for (let i = 0; i < 6; i++) await Promise.resolve();

  assert.equal(fake.instance.pause, true);
  c1.abort();
  await h1;
  assert.equal(fake.instance.pause, true);
  assert.ok(store.current !== null);

  c2.abort();
  await h2;
  assert.equal(fake.instance.pause, false);
  assert.equal(store.current, null);
  adapter.dispose();
});

test("versions guards against rename cycles and reports paused, offline, and aborted states", { tags: ["obsidian-sync.versions"] }, async () => {
  const clock = createFakeClock();
  let online = true;
  const fake = createFakeObsidianSyncApp({});
  fake.addHistoryEntry("A.md", { uid: 10, ts: 2000, size: 5, path: "A.md", relatedpath: "B.md" });
  fake.addHistoryEntry("B.md", { uid: 9, ts: 1000, size: 5, path: "B.md", relatedpath: "A.md" });
  fake.pushServerFile("Plan (Conflicted copy iPad 202612290800).md", "conflict text", { uid: 11 });

  const adapter = createObsidianSyncAdapter({ app: fake.app, clock, isOnline: () => online });
  const hist = await adapter.versions("A.md");
  assert.equal(hist.ok, true);
  if (hist.ok) assert.deepEqual(hist.items.map(i => i.uid), [10, 9]);

  const conflictList = adapter.conflicts();
  assert.ok(conflictList.some(c => c.kind === "conflict-copy" && c.path === "Plan.md" && c.device === "iPad"));

  fake.instance.setPause(true);
  const pausedRes = await adapter.versions("A.md");
  assert.equal(pausedRes.ok, false);
  if (!pausedRes.ok) assert.equal(pausedRes.reason, "paused");
  fake.instance.setPause(false);

  online = false;
  const offlineRes = await adapter.versions("A.md");
  assert.equal(offlineRes.ok, false);
  if (!offlineRes.ok) assert.equal(offlineRes.reason, "offline");
  online = true;

  const aborted = new AbortController();
  aborted.abort();
  const abortedRes = await adapter.versions("A.md", {}, aborted.signal);
  assert.equal(abortedRes.ok, false);
  if (!abortedRes.ok) assert.equal(abortedRes.reason, "aborted");

  adapter.dispose();
});
