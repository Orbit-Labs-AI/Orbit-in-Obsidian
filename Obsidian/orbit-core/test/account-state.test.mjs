import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createClock } from "../../orbit-testkit/clock.mjs";
import { WATCH_DELAY_MS } from "../../orbit-testkit/disk.mjs";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";
import { createVault } from "../../orbit-testkit/vault.mjs";

const DAY = 864e5;
const LAPTOP = "11111111-1111-4111-8111-111111111111", DESKTOP = "22222222-2222-4222-8222-222222222222";
const LOWEST = "00000000-0000-4000-8000-000000000000", HIGHEST = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const pathOf = device => `accounts/al/board--${device}.json`;
const stateFile = (device, entries) => JSON.stringify({ schema: 1, login: "al", namespace: "board", device, entries });

function account(t, { now = 2000, files = {}, basePath = true, device = LAPTOP, ...options } = {}) {
  const program = createProgram({ files, clock: createClock({ now }) }), { clock, disk } = program;
  const vault = createVault(disk, { clock }), state = program.source("orbit-core/storage/account-state.js");
  if (!basePath) delete vault.adapter.getBasePath;
  const changes = [], errors = [];
  const store = new state.ReplicatedState(printsAs({ vault }, describeApp), {
    login: "al", namespace: "board", device, folderOf: login => `accounts/${login}`,
    onChange: keys => changes.push([...keys]), onError: error => errors.push(error), ...options,
  });
  t.after(async () => {
    await store.dispose();
    vault.adapter.unwatch();
    clock.assertIdle();
    program.end();
  });
  const seen = () => {
    const from = disk.log.length;
    return (op, path) => disk.log.slice(from).filter(entry => entry.op === op && (entry.path === path || entry.to === path)).length;
  };
  return { ...state, store, vault, clock, disk, changes, errors, seen, saved: () => JSON.parse(disk.text(store.path)).entries };
}

describe("the state of one account on several devices", () => {
  it("measures a value in UTF-8 bytes: 12,000 Chinese characters are too long although their count is below the limit", t => {
    const { utf8Bytes, validateStateFile } = account(t), text = "中".repeat(12000);
    const file = value => ({ schema: 1, namespace: "board", device: LAPTOP, entries: { k: [value, 1000] } });
    assert.equal(utf8Bytes(text), 36000);
    assert.throws(() => validateStateFile(file(text)), /Invalid state file/);
    assert.doesNotThrow(() => validateStateFile(file("a".repeat(12000))));
  });

  it("keeps a permanent key past its retention and drops the mark of a deleted one", async t => {
    const { store, clock, saved } = account(t, { forever: ["visit:"], retentionDays: 10 });
    await store.load();
    store.set("visit:home", true);
    store.set("visit:gone", true);
    store.delete("visit:gone");
    await store.flush();
    assert.deepEqual(Object.keys(saved()), ["visit:gone", "visit:home"]);
    await clock.advance(20 * DAY);
    store.set("visit:ping", 1);
    await store.flush();
    assert.deepEqual(Object.keys(saved()), ["visit:home", "visit:ping"]);
    assert.equal(saved()["visit:home"][0], true);
  });

  it("never writes over a state file above 1 MiB: it reports the file and refuses changes", async t => {
    const { store, disk, errors, MAX_BYTES } = account(t);
    await store.load();
    store.set("a", 1);
    await store.flush();
    const large = "x".repeat(MAX_BYTES + 10);
    disk.outside.write(store.path, large);
    await store.read(store.path, { report: true });
    assert.equal(store.readOnly, true);
    assert.throws(() => store.set("b", 2), /read-only/);
    assert.ok(errors.length >= 1);
    await store.flush();
    assert.equal(disk.text(store.path), large);
  });

  it("takes no file from an account whose name only starts the same", t => {
    const { store } = account(t);
    for (const other of ["accounts/alice/", "accounts/al-"]) assert.equal(store.nameOf(`${other}board--${LAPTOP}.json`), "", other);
    assert.equal(store.nameOf(pathOf(LAPTOP)), `board--${LAPTOP}.json`);
  });

  it("dates a change at most one day ahead, however far in the future its time lies", t => {
    const { store, clock, FUTURE } = account(t);
    store.set("key:skewed", "v", clock.now() + 365 * DAY);
    assert.equal(FUTURE, DAY);
    assert.equal(store.stamp("key:skewed"), clock.now() + FUTURE);
  });

  it("lets a change made here win over one that another device dated a day ahead, whichever device ID is higher", async t => {
    const now = 50_000_000;
    const { store, FUTURE } = account(t, { now, device: LOWEST, files: { [pathOf(HIGHEST)]: stateFile(HIGHEST, { "task:pin": ["remote", now + DAY] }) } });
    await store.load();
    assert.equal(store.get("task:pin"), "remote");
    assert.ok(store.stamp("task:pin") < now + FUTURE);
    store.set("task:pin", "local");
    assert.equal(store.get("task:pin"), "local");
    assert.ok(store.stamp("task:pin") > now + FUTURE - 60_000);
  });

  it("stops trying once permanent keys alone exceed the limit, and turns read-only", async t => {
    const { store, clock, MAX_ENTRIES } = account(t, { forever: ["visit:"] });
    store.setMany(Array.from({ length: MAX_ENTRIES + 1 }, (_, index) => [`visit:${index}`, 1]));
    await assert.rejects(store.flush(), /maximum entry limit/);
    const quiet = () => {
      assert.deepEqual([store.readOnly, store.dirty, store.retrying], [true, false, false]);
      clock.assertIdle();
    };
    quiet();
    await store.flush();
    quiet();
  });

  it("reports exactly the keys that another device changed, and nothing when nothing changed", async t => {
    const { store, disk, changes } = account(t, { files: { [pathOf(DESKTOP)]: stateFile(DESKTOP, { k: ["first", 1000], other: ["same", 1000] }) } });
    await store.load();
    disk.outside.write(pathOf(DESKTOP), stateFile(DESKTOP, { k: ["second", 1500], other: ["same", 1000] }));
    await store.reload();
    assert.deepEqual(changes, [["k"]]);
    assert.equal(store.get("k"), "second");
    assert.equal(store.merged.get("k").device, DESKTOP);
    await store.reload();
    assert.deepEqual(changes, [["k"]]);
  });

  it("checks and reads a file once although Obsidian reports its change as raw and as modify", async t => {
    const { store, vault, clock, disk, changes, seen, STATE_READ_COALESCE_MS } = account(t, { files: { [pathOf(DESKTOP)]: stateFile(DESKTOP, { k: ["first", 1000] }) } });
    await vault.load();
    await store.load();
    const events = [], count = seen();
    vault.on("raw", path => events.push(["raw", path]));
    vault.on("modify", file => events.push(["modify", file.path]));
    disk.outside.write(pathOf(DESKTOP), stateFile(DESKTOP, { k: ["second", 1500] }));
    await clock.advance(WATCH_DELAY_MS + STATE_READ_COALESCE_MS);
    assert.deepEqual(events, [["raw", pathOf(DESKTOP)], ["modify", pathOf(DESKTOP)]]);
    assert.deepEqual(["access", "stat", "readFile"].map(op => count(op, pathOf(DESKTOP))), [0, 1, 1]);
    assert.deepEqual(changes, [["k"]]);
    assert.equal(store.get("k"), "second");
  });

  it("neither reads its own file again for a write nor looks for its folders again, and leaves an unchanged state alone", async t => {
    for (const [basePath, write] of [[true, "rename"], [false, "writeFile"]]) {
      const { store, seen, saved } = account(t, { basePath });
      await store.load();
      store.set("a", 1);
      await store.flush();
      const count = seen();
      store.set("b", 2);
      await store.flush();
      store.set("c", 3);
      await store.flush();
      assert.deepEqual([count("readFile", store.path), count("access", "accounts"), count("access", "accounts/al")], [0, 0, 0]);
      assert.equal(count(write, store.path), 2);
      store.dirty = true;
      await store.flush();
      assert.equal(count(write, store.path), 2);
      assert.deepEqual(Object.keys(saved()), ["a", "b", "c"]);
    }
  });

  it("says that it is not writable once it is read-only or closed, so that upkeep can skip it", async t => {
    const { store } = account(t);
    assert.equal(store.writable, true);
    store.enterReadOnly();
    assert.equal(store.writable, false);
    await store.dispose();
    assert.equal(store.writable, false);
  });
});
