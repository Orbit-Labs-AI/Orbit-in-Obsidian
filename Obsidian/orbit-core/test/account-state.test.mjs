import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  FUTURE,
  MAX_BYTES,
  MAX_ENTRIES,
  ReplicatedState,
  utf8Bytes,
  validateStateFile,
} = require("../storage/account-state.js");

function makeMemoryApp() {
  const files = new Map();
  const events = new Map();
  return {
    files,
    vault: {
      adapter: {
        exists: async p => files.has(p) || [...files.keys()].some(k => k.startsWith(`${p}/`)),
        mkdir: async () => {},
        list: async dir => ({
          files: [...files.keys()].filter(k => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes("/")),
          folders: [],
        }),
        stat: async p => ({ size: utf8Bytes(files.get(p) || ""), mtime: 1 }),
        read: async p => files.get(p),
        write: async (p, text) => { files.set(p, text); },
      },
      on: (evt, fn) => { events.set(evt, fn); return evt; },
      offref: () => {},
    },
  };
}

const DEV1 = "11111111-1111-4111-8111-111111111111";

describe("orbit-core storage/account-state", () => {
  it("measures UTF-8 byte lengths cleanly for CJK payloads (V3-08)", () => {
    const cjk = "中".repeat(12000); // 12k UTF-16 code units, 36k UTF-8 bytes > 32768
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

    // Advance 20 days: live forever entry survives, tombstone of forever key expires.
    clockMs += 20 * 864e5;
    store.set("visit:ping", 1);
    await store.flush();
    const persisted = JSON.parse(app.files.get(store.path));
    assert.equal(persisted.entries["visit:home"][0], true);
    assert.equal("visit:gone" in persisted.entries, false);

    // Oversized own file puts store in read-only mode instead of silently overwriting.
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

    const { AccountState, accountPath } = require("../../orbit-collab-core/account-state.js");
    const collabStore = new AccountState(app, {
      login: "al",
      namespace: "board",
      device: localDev,
      clock: () => nowMs,
    });
    const collabRemote = accountPath("al", "board", remoteDev);
    app.files.set(collabRemote, JSON.stringify({
      schema: 1,
      login: "al",
      namespace: "board",
      device: remoteDev,
      entries: { "task:pin": ["remote", nowMs + FUTURE] },
    }));
    await collabStore.read(collabRemote);
    assert.equal(collabStore.get("task:pin"), "remote");
    assert.equal(collabStore.set("task:pin", "local"), true);
    assert.equal(collabStore.get("task:pin"), "local");
    assert.ok(collabStore.stamp("task:pin") > nowMs + FUTURE - 60_000);
    await collabStore.dispose();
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
    // Subsequent flush is a clean no-op without scheduling background retries.
    await store.flush();
    assert.equal(store.timer, null);
    assert.equal(store.retrying, false);
    await store.dispose();
  });
});
