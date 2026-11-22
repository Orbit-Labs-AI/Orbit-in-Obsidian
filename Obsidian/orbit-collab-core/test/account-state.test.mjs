import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { FUTURE, utf8Bytes } = require("../../orbit-core/storage/account-state.js");
const { AccountState, accountPath } = require("../account-state.js");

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

describe("orbit-collab-core AccountState", () => {
  it("caps inbound remote stamps strictly below local +24h ceiling across Collab account files (V3-37)", async () => {
    const app = makeMemoryApp();
    const nowMs = 50_000_000;
    const localDev = "00000000-0000-4000-8000-000000000000";
    const remoteDev = "ffffffff-ffff-4fff-8fff-ffffffffffff";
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

  it("hands out the winning entry of each key with its time and device from entries(), the shape Orbit Sync's tab restore reads", async () => {
    const app = makeMemoryApp();
    const nowMs = 50_000_000;
    const localDev = "00000000-0000-4000-8000-000000000000";
    const remoteDev = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const store = new AccountState(app, { login: "al", namespace: "notify", device: localDev, clock: () => nowMs });
    app.files.set(accountPath("al", "notify", remoteDev), JSON.stringify({
      schema: 1, login: "al", namespace: "notify", device: remoteDev, entries: { "z:task": [nowMs - 1000, nowMs - 5000] },
    }));
    await store.read(accountPath("al", "notify", remoteDev));
    store.set("z:other", nowMs + 60_000);
    assert.deepEqual(store.entries("z:").get("z:task"), { value: nowMs - 1000, at: nowMs - 5000, device: remoteDev });
    assert.deepEqual(store.entries("z:").get("z:other"), { value: nowMs + 60_000, at: nowMs, device: localDev });
    assert.equal(store.get("z:task"), nowMs - 1000);
    await store.dispose();
  });

  it("folds a write of many keys once, not once per key", async () => {
    const app = makeMemoryApp();
    const store = new AccountState(app, { login: "al", namespace: "notify", device: "00000000-0000-4000-8000-000000000000", clock: () => 50_000_000 });
    const fold = store.applyFold.bind(store);
    let folds = 0;
    store.applyFold = (...args) => { folds += 1; return fold(...args); };
    const values = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`r:${index}`, index]));
    assert.equal(store.setMany(values), true);
    assert.equal(folds, 1);
    for (const [key, value] of Object.entries(values)) assert.equal(store.get(key), value);
    assert.equal(store.setMany(values), false);
    assert.equal(folds, 1);
    await store.dispose();
  });
});
