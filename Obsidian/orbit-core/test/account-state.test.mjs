import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  FUTURE,
  MAX_BYTES,
  MAX_ENTRIES,
  ReplicatedState,
  STATE_READ_COALESCE_MS,
  utf8Bytes,
  validateStateFile,
} = require("../storage/account-state.js");

function makeMemoryApp() {
  const files = new Map();
  const events = new Map();
  const calls = { exists: 0, mkdir: 0, read: 0, write: 0, stat: 0 };
  return {
    files,
    calls,
    emit: (evt, ...args) => events.get(evt)?.(...args),
    vault: {
      adapter: {
        exists: async p => { calls.exists += 1; return files.has(p) || [...files.keys()].some(k => k.startsWith(`${p}/`)); },
        mkdir: async () => { calls.mkdir += 1; },
        list: async dir => ({
          files: [...files.keys()].filter(k => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes("/")),
          folders: [],
        }),
        stat: async p => { calls.stat += 1; return { size: utf8Bytes(files.get(p) || ""), mtime: 1 }; },
        read: async p => { calls.read += 1; return files.get(p); },
        write: async (p, text) => { calls.write += 1; files.set(p, text); },
      },
      on: (evt, fn) => { events.set(evt, fn); return evt; },
      offref: () => {},
    },
  };
}

async function settle(turns = 5) {
  for (let turn = 0; turn < turns; turn++) await new Promise(resolve => setImmediate(resolve));
}

const REMOTE = "22222222-2222-4222-8222-222222222222";
const remoteFile = (device, entries) => JSON.stringify({ schema: 1, login: "al", namespace: "board", device, entries });

const DEV1 = "11111111-1111-4111-8111-111111111111";

describe("orbit-core storage/account-state", () => {
  it("measures UTF-8 byte lengths cleanly for CJK payloads (V3-08)", () => {
    const cjk = "中".repeat(12000);
    assert.equal(utf8Bytes(cjk), 36000);
    assert.throws(
      () => validateStateFile({
        schema: 1,
        namespace: "board",
        device: DEV1,
        entries: { k: [cjk, 1000] },
      }),
      /Invalid state file/,
    );
  });

  it("expires tombstones of forever keys and guards oversized files read-only (V3-32)", async () => {
    const app = makeMemoryApp();
    let clockMs = 1_000_000;
    const errors = [];
    const store = new ReplicatedState(app, {
      login: "alice",
      namespace: "notify",
      device: DEV1,
      folderOf: l => `Collaboration/team/accounts/${l}`,
      forever: ["visit:"],
      retentionDays: 10,
      clock: () => clockMs,
      onError: err => errors.push(err),
    });

    await store.load();
    store.set("visit:home", true);
    store.set("visit:gone", true);
    store.delete("visit:gone", clockMs);
    await store.flush();

    clockMs += 20 * 864e5;
    store.set("visit:ping", 1);
    await store.flush();
    const persisted = JSON.parse(app.files.get(store.path));
    assert.equal(persisted.entries["visit:home"][0], true);
    assert.equal("visit:gone" in persisted.entries, false);

    app.files.set(store.path, "x".repeat(MAX_BYTES + 10));
    await store.read(store.path, { report: true });
    assert.equal(store.readOnly, true);
    assert.throws(() => store.set("visit:after", 2), /read-only/);
    assert.ok(errors.length >= 1);
    await store.dispose();
  });

  it("clamps future timestamps to +24h and uses segment boundaries for folders (V3-37)", async () => {
    const app = makeMemoryApp();
    const nowMs = 10_000_000;
    const store = new ReplicatedState(app, {
      login: "al",
      namespace: "board",
      device: DEV1,
      folderOf: l => `accounts/${l}`,
      clock: () => nowMs,
    });
    assert.equal(store.nameOf(`accounts/alice/board--${DEV1}.json`), "");
    assert.equal(store.nameOf(`accounts/al/board--${DEV1}.json`), `board--${DEV1}.json`);

    store.set("key:skewed", "v", nowMs + 365 * 864e5);
    assert.equal(store.stamp("key:skewed"), nowMs + FUTURE);
    await store.dispose();
  });

  it("caps inbound remote stamps strictly below local +24h ceiling so local edits beat any device UUID (V3-37)", async () => {
    const app = makeMemoryApp();
    const nowMs = 50_000_000;
    const localDev = "00000000-0000-4000-8000-000000000000";
    const remoteDev = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const remotePath = `accounts/al/board--${remoteDev}.json`;
    app.files.set(remotePath, JSON.stringify({
      schema: 1,
      login: "al",
      namespace: "board",
      device: remoteDev,
      entries: { "task:pin": ["remote", nowMs + FUTURE] },
    }));

    const store = new ReplicatedState(app, {
      login: "al",
      namespace: "board",
      device: localDev,
      folderOf: l => `accounts/${l}`,
      clock: () => nowMs,
    });
    await store.load();
    assert.equal(store.get("task:pin"), "remote");
    assert.ok(store.stamp("task:pin") < nowMs + FUTURE);

    store.set("task:pin", "local");
    assert.equal(store.get("task:pin"), "local");
    assert.ok(store.stamp("task:pin") > nowMs + FUTURE - 60_000);
    await store.dispose();
  });

  it("halts retries on readOnly overflow or when immortal entries exceed MAX_ENTRIES (V3-08)", async () => {
    const app = makeMemoryApp();
    const errors = [];
    const store = new ReplicatedState(app, {
      login: "alice",
      namespace: "notify",
      device: DEV1,
      folderOf: l => `Collaboration/team/accounts/${l}`,
      forever: ["visit:"],
      clock: () => 1_000_000,
      onError: err => errors.push(err),
    });
    for (let i = 0; i <= MAX_ENTRIES; i++) {
      store.own.set(`visit:${i}`, { value: 1, at: 1_000_000 });
    }
    store.dirty = true;
    await assert.rejects(() => store.flush(), /maximum entry limit/);
    assert.equal(store.readOnly, true);
    assert.equal(store.dirty, false);
    assert.equal(store.retrying, false);
    assert.equal(store.timer, null);
    await store.flush();
    assert.equal(store.timer, null);
    assert.equal(store.retrying, false);
    await store.dispose();
  });

  it("reload reports exactly the keys a remote device changed, and nothing when nothing changed", async () => {
    const app = makeMemoryApp();
    const remotePath = `accounts/al/board--${REMOTE}.json`;
    app.files.set(remotePath, remoteFile(REMOTE, { k: ["first", 1000], other: ["same", 1000] }));
    const changes = [];
    const store = new ReplicatedState(app, {
      login: "al",
      namespace: "board",
      device: DEV1,
      folderOf: l => `accounts/${l}`,
      clock: () => 2000,
      onChange: keys => changes.push([...keys]),
    });
    await store.load();
    app.files.set(remotePath, remoteFile(REMOTE, { k: ["second", 1500], other: ["same", 1000] }));
    await store.reload();
    assert.deepEqual(changes, [["k"]]);
    assert.equal(store.get("k"), "second");
    assert.equal(store.merged.get("k").device, REMOTE);
    await store.reload();
    assert.deepEqual(changes, [["k"]]);
    await store.dispose();
  });

  it("a change that Obsidian reports as both modify and raw checks and reads the file once", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const app = makeMemoryApp();
      const remotePath = `accounts/al/board--${REMOTE}.json`;
      app.files.set(remotePath, remoteFile(REMOTE, { k: ["first", 1000] }));
      const changes = [];
      const store = new ReplicatedState(app, {
        login: "al",
        namespace: "board",
        device: DEV1,
        folderOf: l => `accounts/${l}`,
        clock: () => 2000,
        onChange: keys => changes.push([...keys]),
      });
      await store.load();
      const before = { ...app.calls };
      app.files.set(remotePath, remoteFile(REMOTE, { k: ["second", 1500] }));
      app.emit("modify", { path: remotePath });
      app.emit("raw", remotePath);
      mock.timers.tick(STATE_READ_COALESCE_MS);
      await settle();
      assert.deepEqual(
        { exists: app.calls.exists - before.exists, stat: app.calls.stat - before.stat, read: app.calls.read - before.read },
        { exists: 0, stat: 1, read: 1 },
      );
      assert.deepEqual(changes, [["k"]]);
      assert.equal(store.get("k"), "second");
      await store.dispose();
    } finally {
      mock.timers.reset();
    }
  });

  it("a write neither re-reads the state file nor checks its folders again, and an unchanged state is not rewritten", async () => {
    const app = makeMemoryApp();
    const store = new ReplicatedState(app, {
      login: "al",
      namespace: "board",
      device: DEV1,
      folderOf: l => `accounts/${l}`,
      clock: () => 5000,
    });
    await store.load();
    store.set("a", 1);
    await store.flush();
    const before = { ...app.calls };
    store.set("b", 2);
    await store.flush();
    store.set("c", 3);
    await store.flush();
    assert.equal(app.calls.read - before.read, 0);
    assert.equal(app.calls.exists - before.exists, 0);
    assert.equal(app.calls.write - before.write, 2);
    store.dirty = true;
    await store.flush();
    assert.equal(app.calls.write - before.write, 2);
    assert.deepEqual(Object.keys(JSON.parse(app.files.get(store.path)).entries), ["a", "b", "c"]);
    await store.dispose();
  });

  it("a read-only state says it is not writable, so best-effort upkeep can skip it", async () => {
    const app = makeMemoryApp();
    const store = new ReplicatedState(app, {
      login: "al",
      namespace: "board",
      device: DEV1,
      folderOf: l => `accounts/${l}`,
      clock: () => 5000,
    });
    assert.equal(store.writable, true);
    store.enterReadOnly();
    assert.equal(store.writable, false);
    await store.dispose();
    assert.equal(store.writable, false);
  });
});
