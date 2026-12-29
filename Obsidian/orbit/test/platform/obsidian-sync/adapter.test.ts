import assert from "node:assert/strict";
import { test } from "node:test";
import { createObsidianSyncAdapter } from "../../../src/platform/obsidian-sync/adapter.ts";
import { createFakeClock, createFakeObsidianSyncApp, sha256Hex, type FakeSyncOptions } from "./fake-app.ts";

const path = "Orbit-Ob/log/dev1/abc123456789-1-1.12ab34cd56ef78012345.jsonl";
const piece = { path, bytes: 3, sum: sha256Hex("{}\n").slice(0, 20) };
const adapter = { tags: ["obsidian-sync.adapter"] };
const first = { tags: ["obsidian-sync.first-start-wait"] };

function fixture(options: FakeSyncOptions = {}, online = true) {
  const f = createFakeObsidianSyncApp({ allowTypes: ["unsupported"], ...options });
  const clock = createFakeClock();
  const a = createObsidianSyncAdapter({ app: f.app, clock, isOnline: () => online });
  return { a, clock, i: f.instance, ...f };
}

test("only a complete entry in the original vault proves the exact size and digest", adapter, () => {
  const { a, i, pushServerFile } = fixture();
  const remote = pushServerFile(path, "{}\n", { folder: false });
  assert.equal(remote.size, piece.bytes + 28);
  assert.equal(a.arrived(piece), "yes");
  assert.equal(a.arrived({ ...piece, sum: sha256Hex("{}\n") }), "yes");
  i.serverFiles[path] = { ...remote, size: piece.bytes };
  assert.equal(a.arrived(piece), "yes");
  i.serverFiles[path] = remote;
  for (const queued of [{ path, uid: 2, deleted: true }, { path, uid: 3 }, { path: "Other.md" }]) {
    i.newServerFiles.push(queued);
    assert.notEqual(a.arrived(piece), "yes");
    i.newServerFiles.length = 0;
  }
  for (const patch of [
    { size: undefined }, { size: 4 }, { size: 30 }, { size: 32 }, { hash: piece.sum }, { hash: "b".repeat(64) }, { hash: piece.sum + "?".repeat(44) },
    { path: "Elsewhere" }, { deleted: true }, { deleted: undefined }, { folder: true }, { uid: 0 }, { uid: undefined },
  ]) {
    i.serverFiles[path] = { ...remote, ...patch };
    assert.notEqual(a.arrived(piece), "yes", Object.keys(patch)[0]);
  }
  i.serverFiles[path] = remote;
  for (const sum of ["", "a", piece.sum.slice(0, 19)]) assert.notEqual(a.arrived({ ...piece, sum }), "yes");
  i.localFiles[path] = { hash: "", size: piece.bytes };
  assert.notEqual(a.arrived(piece), "yes");
  delete i.localFiles[path];
  i.vaultId = "another";
  assert.notEqual(a.arrived(piece), "yes");
  a.dispose();
});

test("native skip, excluded subfolder and a disabled type each give a reason on this device", adapter, () => {
  for (const folder of ["Orbit-Ob", "Orbit-Ob/log", "Orbit-Ob/log/dev1"]) {
    const { a } = fixture({ ignoreFolders: [folder] });
    assert.match(a.inspect().summary.en, /excludes.*task.*comment/);
    assert.doesNotMatch(a.inspect().summary.en, /Orbit-Ob\/log/);
    assert.equal(a.carries(path, 3).yes, false);
    a.dispose();
  }
  const { a, i } = fixture();
  i.skippedFiles[path] = "File too large to sync (8 MB, max 5 MB)";
  assert.match(a.inspect().summary.en, /too large/);
  assert.ok(a.inspect().summary.en.includes(path.split("/").at(-1)!));
  assert.ok(a.inspect().summary.zh.includes(path.split("/").at(-1)!));
  delete i.skippedFiles[path];
  i.filter = { ...i.filter, allowTypes: new Set() };
  assert.match(a.inspect().summary.en, /is off/);
  assert.match(a.inspect().summary.en, /tasks and comments/);
  const excluded = a.carries(path, 3);
  assert.ok(!excluded.yes && excluded.why === "other-types-off");
  assert.equal(a.enableOtherTypes(), true);
  assert.match(a.inspect().summary.en, /on this device/);
  a.dispose();
});

test("a confirmed disabled type still needs attention offline or paused, never on an unconfigured device", adapter, () => {
  for (const online of [true, false]) {
    const { a, i } = fixture({ allowTypes: [], pause: online }, online);
    assert.equal(a.inspect().otherTypesOff, true);
    assert.equal(a.enableOtherTypes(), true);
    assert.equal(a.inspect().phase, online ? "paused" : "offline");
    i.filter.allowTypes.clear();
    i.vaultId = null;
    assert.equal(a.inspect().otherTypesOff, false);
    a.dispose();
  }
});

test("a late server and a zero limit are live facts, not the default plan", adapter, () => {
  const { a, i } = fixture();
  i.server = null;
  assert.equal(a.inspect().phase, "unknown");
  for (const perFileMax of [4, 0]) {
    i.server = { perFileMax, isConnected: () => true };
    const check = a.carries(path, 10);
    assert.ok(!check.yes && check.why === "too-large");
  }
  a.dispose();
});

test("missing, throwing, stalled and changed facts never turn into a positive answer", adapter, () => {
  const never = () => new Promise(() => {});
  function broken() { throw new Error("changed"); }
  for (const change of [
    (i: any) => { i.filter.allowTypes = []; }, (i: any) => { i.filter.allowSyncFile = never; },
    (i: any) => { i.filter.ignoreFolders = [{}]; }, (i: any) => Object.defineProperty(i.filter, "ignoreFolders", { get: broken }),
    (i: any) => { i.getStatus = never; }, (i: any) => { i.getStatus = broken; }, (i: any) => { i.getStatus = () => "reconnecting"; },
    (i: any) => { delete i.ready; }, (i: any) => { delete i.initial; }, (i: any) => { delete i.newServerFiles; },
    (i: any) => { i.filter.allowTypes = new Set([{}]); },
    (i: any) => { delete i.server.perFileMax; }, (i: any) => { i.server.isConnected = never; },
    (i: any) => { i.serverFiles = new Map(); }, (i: any) => { delete i.syncStatus; },
  ]) {
    const { a, i, pushServerFile } = fixture();
    pushServerFile(path, "{}\n", { folder: false });
    change(i);
    assert.equal(a.inspect().phase, "unknown", String(change));
    assert.match(a.inspect().summary.en, /cannot|unknown/i);
    assert.notEqual(a.arrived(piece), "yes");
    a.dispose();
  }
  const { a, i, pushServerFile } = fixture({ allowTypes: [] });
  i.setSyncType = i.openSettings = never;
  assert.equal(a.enableOtherTypes(), false);
  assert.equal(a.openSettings(), false);
  i.filter.allowTypes.add("unsupported");
  Object.defineProperty(pushServerFile(path, "{}\n", { folder: false }), "hash", { get: broken });
  assert.notEqual(a.arrived(piece), "yes");
  a.dispose();
});

test("off, disconnected, paused, offline and Sync errors are distinct", adapter, async () => {
  for (const [options, online, pattern] of [
    [{ enabled: false }, true, /not set up/], [{ vaultId: null }, true, /not set up/],
    [{ pause: true }, true, /paused/], [{}, false, /offline/],
  ] as const) {
    const { a } = fixture(options, online);
    assert.match(a.inspect().summary.en, pattern);
    if (pattern.test("not set up")) assert.equal((await a.waitForFirstDownload()).reason, "not-set-up");
    a.dispose();
  }
  const { a, i } = fixture();
  i.error = true;
  assert.match(a.inspect().summary.en, /error/);
  i.error = false;
  i.syncStatus = "Fully synced";
  i.server.isConnected = () => false;
  assert.notEqual(a.inspect().phase, "settled");
  a.dispose();
});

test("disconnecting while a download is pending ends the wait without certifying anything", first, async () => {
  const { a, i, clock, emit } = fixture({ initial: true });
  const pending = a.waitForFirstDownload();
  i.initial = false;
  i.vaultId = null;
  emit("status-change");
  i.vaultId = "another";
  emit("status-change");
  await clock.advance(60_000);
  assert.equal((await pending).reason, "not-set-up");
  a.dispose();
});

test("a connected, ready client must finish the initial transfer and drain its queue", first, async () => {
  const { a, i, emit, clock, listenerCount } = fixture({ initial: true, ready: false });
  const pending = a.waitForFirstDownload();
  i.initial = false;
  emit("status-change");
  i.newServerFiles.push({ path });
  i.ready = true;
  emit("status-change");
  assert.equal(clock.activeTimers, 1);
  i.newServerFiles.length = 0;
  emit("status-change");
  assert.equal((await pending).reason, "settled");
  assert.equal(clock.activeTimers + listenerCount(), 0);
  a.dispose();
});

test("unknown parts at rest do not block startup and never prove a completed download", first, async () => {
  for (const key of ["getStatus", "serverFiles", "newServerFiles", "ready", "initial", "isConnected"]) {
    const { a, i, clock } = fixture();
    if (key === "isConnected") i.server.isConnected = () => false;
    else delete i[key];
    const pending = a.waitForFirstDownload();
    await clock.advance(60_000);
    assert.equal((await pending).reason, "unavailable", key);
    a.dispose();
  }
});

test("only download progress resets the idle minute, not repeated log messages", first, async () => {
  const { i, a, clock, emit } = fixture();
  i.newServerFiles.push({}, {}, {});
  const waiting = a.waitForFirstDownload();
  for (let n = 0; n < 2; n++) {
    await clock.advance(50_000);
    i.newServerFiles.pop();
    emit("status-change");
    assert.equal(clock.activeTimers, 1);
  }
  await clock.advance(59_999);
  emit("new-log");
  await clock.advance(1);
  assert.equal((await waiting).reason, "timeout");
  assert.equal(clock.activeTimers, 0);
  a.dispose();
});

test("an interrupted host startup disposes the shared subscriptions and the pending first download", first, async () => {
  const c = new AbortController(), clock = createFakeClock(), f = createFakeObsidianSyncApp({ initial: true, allowTypes: ["unsupported"] });
  const sync = createObsidianSyncAdapter({ clock, app: f.app, signal: c.signal });
  sync.watch(() => assert.fail("late event"));
  const wait = sync.waitForFirstDownload();
  c.abort();
  f.emit("status-change");
  assert.equal((await wait).reason, "aborted");
  assert.equal(f.listenerCount() + clock.activeTimers, 0);
});

test("a broken subscription cannot leave a green settings line that never updates", adapter, () => {
  const { a, i, listenerCount } = fixture();
  const on = i.on;
  i.on = (event: string, fn: () => void) => {
    if (event === "new-log") throw Error("removed");
    return on(event, fn);
  };
  const stop = a.watch(() => {});
  assert.equal(listenerCount(), 0);
  assert.equal(a.inspect().phase, "unknown");
  stop();
  a.dispose();
});

test("partial subscription, disposal and abort leave no listener or timer behind", first, async () => {
  for (const action of ["abort", "dispose", "broken"]) {
    const { a, i, listenerCount, clock } = fixture({ initial: true, ready: false });
    if (action === "broken") {
      const on = i.on;
      i.on = (key: string, fn: () => void) => { if (key === "new-log") throw Error("removed"); return on(key, fn); };
    }
    const c = new AbortController();
    const pending = a.waitForFirstDownload({}, c.signal);
    if (action === "broken") assert.equal(listenerCount(), 0);
    if (action === "abort") c.abort();
    else a.dispose();
    assert.equal(clock.activeTimers + listenerCount(), 0);
    assert.equal((await pending).reason, action === "broken" ? "unavailable" : "aborted");
    a.dispose();
  }
});

test("two observers share one snapshot per event, no vault scan, no quiet-hour wakeups", adapter, async () => {
  const { a, i, logEntry, clock, listenerCount } = fixture();
  let scans = 0, reads = 0;
  for (const key of ["localFiles", "serverFiles"]) {
    i[key] = new Proxy(i[key], { ownKeys(t) { scans++; return Reflect.ownKeys(t); } });
  }
  const status = i.getStatus.bind(i);
  i.getStatus = () => { reads++; return status(); };
  const off = a.watch(() => {}), also = a.watch(() => {});
  reads = 0;
  for (let n = 0; n < 10; n++) logEntry({ info: "file " + n });
  assert.equal(scans, 0);
  assert.equal(reads, 10);
  await clock.advance(3_600_000);
  off(); also();
  assert.equal(clock.totalWaitsScheduled + clock.totalWakeUps + listenerCount(), 0);
  a.dispose();
});
