import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { FUTURE, utf8Bytes, validateStateFile } = require("../../orbit-core/storage/account-state.js");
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

  for (const days of [1, 30]) it(`a clock ${24 * days} hours ahead cannot bring back a superseded choice or snooze after a restart`, async t => {
    const app = makeMemoryApp(), start = 1_800_000_000_000;
    const device = "11111111-1111-4111-8111-111111111111", peer = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const path = accountPath("al", "notify", peer), skewed = start + days * FUTURE;
    const send = stamp => app.files.set(path, JSON.stringify({ schema: 1, login: "al", namespace: "notify", device: peer,
      entries: { "ui:tab": ["activity", stamp], "z:task": [start + FUTURE, stamp], untouched: [1, stamp] } }));
    let now = start;
    const open = async (id = device) => {
      const store = new AccountState(app, { login: "al", namespace: "notify", device: id, clock: () => now });
      t.after(() => store.dispose());
      await store.load();
      return store;
    };
    send(skewed);
    const first = await open();
    assert.equal(first.get("untouched"), days > 1 ? undefined : 1);
    first.set("ui:tab", "todo");
    first.delete("z:task");
    await first.flush();
    const written = validateStateFile(JSON.parse(app.files.get(first.path)), first.fileName, { requireLogin: true });
    assert.ok(written.entries["ui:tab"][1] <= start + FUTURE);
    assert.equal(written.entries["z:task"][0], null);
    now += 7200000;
    await first.reload();
    assert.equal(first.get("ui:tab"), "todo");
    assert.equal(first.has("z:task"), false);
    await first.dispose();
    const next = await open();
    assert.equal(next.get("ui:tab"), "todo");
    assert.equal(next.has("z:task"), false);
    now = skewed + 1;
    const third = await open("33333333-3333-4333-8333-333333333333");
    assert.equal(third.get("ui:tab"), "todo");
    assert.equal(third.has("z:task"), false);
    assert.deepEqual([...third.entries().keys()].sort(), ["ui:tab", "untouched"]);
    send(now);
    await third.read(path);
    assert.equal(third.get("ui:tab"), "activity");
    assert.equal(third.has("z:task"), true);
  });

  it("a migration with an older explicit time cannot overwrite a newer local choice or deletion", async t => {
    const app = makeMemoryApp(), device = "11111111-1111-4111-8111-111111111111";
    const state = new AccountState(app, { login: "al", namespace: "notify", device, clock: () => 5000 });
    t.after(() => state.dispose());
    await state.load();
    state.setMany({ tab: "todo", snooze: null }, 4000);
    assert.equal(state.setMany({ tab: "activity", snooze: 123 }, 3000), false);
    assert.equal(state.get("tab"), "todo");
    assert.equal(state.has("snooze"), false);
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
