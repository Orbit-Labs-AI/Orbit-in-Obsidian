import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createClock } from "../../orbit-testkit/clock.mjs";

const require = createRequire(import.meta.url);
const { FUTURE, utf8Bytes, validateStateFile } = require("../../orbit-core/storage/account-state.js");
const { AccountState, accountFileExpired, accountPath } = require("../account-state.js");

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

function clockAccount(t) {
  const app = makeMemoryApp(), now = 1_800_000_000_000, clock = createClock({ now });
  const local = "11111111-1111-4111-8111-111111111111", peer = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const open = async (device = local, time = clock.now) => {
    const state = new AccountState(app, { login: "al", namespace: "notify", device, clock: time });
    t.after(() => state.dispose());
    await state.load();
    return state;
  };
  const pull = async (state, entries) => {
    const path = accountPath("al", "notify", peer);
    app.files.set(path, JSON.stringify({ schema: 1, login: "al", namespace: "notify", device: peer, entries }));
    await state.read(path);
  };
  return { app, now, clock, peer, open, pull };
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

  it("starting two days behind never erases read marks when saving an unrelated choice", async t => {
    const { app, now, clock, open } = clockAccount(t), before = await open();
    for (let i = 0; i < 20; i++) before.set(`r:${i}`, 1);
    await before.dispose();
    clock.setWallClock(now - 2 * FUTURE);
    const state = await open();
    assert.equal(state.entries("r:").size, 0);
    state.set("ui:tab", "todo");
    await state.flush();
    const saved = JSON.parse(app.files.get(state.path)).entries;
    assert.equal(Object.keys(saved).filter(k => k.startsWith("r:")).length, 20);
    assert.equal(state.set("r:0", 0, clock.now() - 1), false);
    clock.setWallClock(now + 60000);
    assert.equal(state.entries("r:").size, 20);
    assert.equal(state.stamp("r:0"), now);
  });

  it("a peer's marks return at the future cutoff and a corrected clock counts them before a write", async t => {
    const { now, clock, peer, open } = clockAccount(t), before = await open(peer);
    for (let i = 0; i < 20; i++) before.set(`r:${i}`, 1);
    await before.dispose();
    clock.setWallClock(now - 2 * FUTURE);
    const state = await open();
    assert.equal(state.entries("r:").size, 0);
    clock.setWallClock(now - FUTURE);
    assert.equal(state.entries("r:").size, 20);
    clock.setWallClock(now - FUTURE - 1);
    assert.equal(state.has("r:0"), false);
    clock.setWallClock(now + 60000);
    assert.equal(state.set("r:0", 0, now - 1), false);
    assert.equal(state.entries("r:").size, 20);
  });

  it("a correction of less than a day can make a waiting entry current", async t => {
    const { now, clock, open, pull } = clockAccount(t), state = await open();
    await pull(state, { "r:0": [1, now + FUTURE + 1] });
    assert.equal(state.has("r:0"), false);
    clock.setWallClock(now + 1);
    assert.equal(state.get("r:0"), 1);
  });

  it("choosing the same tab again after correcting a fast clock overrides the peer's choice, even across a reread", async t => {
    const { app, now, clock, peer, open } = clockAccount(t);
    clock.setWallClock(now + 3 * FUTURE);
    const state = await open();
    state.set("ui:tab", "todo");
    await state.flush();
    const watcher = await open(), other = await open(peer, () => now);
    other.set("ui:tab", "activity");
    await other.dispose();
    clock.setWallClock(now + 60000);
    await state.read(other.path);
    assert.equal(state.get("ui:tab"), "activity");
    assert.equal(state.set("ui:tab", "todo"), true);
    assert.equal(state.stamp("ui:tab"), clock.now());
    const previous = JSON.parse(app.files.get(state.path));
    previous.entries["r:0"] = [1, now];
    app.files.set(state.path, JSON.stringify(previous));
    await state.read(state.path);
    assert.equal(state.get("r:0"), 1);
    assert.equal(state.get("ui:tab"), "todo");
    await state.dispose();
    clock.setWallClock(now + 4 * FUTURE);
    await watcher.read(watcher.path);
    assert.equal(watcher.stamp("ui:tab"), now + 60000);
    assert.equal((await open()).get("ui:tab"), "todo");
  });

  it("clearing a snooze again after a pull also clears the version on a fast clock", async t => {
    const { now, clock, open, pull } = clockAccount(t), state = await open();
    state.delete("z:task");
    await pull(state, { "z:task": [now + 7 * FUTURE, now + 3 * FUTURE] });
    clock.setWallClock(now + 60000);
    assert.equal(state.delete("z:task"), true);
    assert.equal(state.delete("z:task"), false);
    await state.dispose();
    clock.setWallClock(now + 4 * FUTURE);
    assert.equal((await open()).has("z:task"), false);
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

  const DAY = 864e5, peerFile = (namespace, entries) => JSON.stringify({ schema: 1, login: "al", namespace, device: "ffffffff-ffff-4fff-8fff-ffffffffffff", entries });
  for (const [namespace, key, permanent] of [["identity", "onboarding.v1", true], ["notify", "visit:at", true], ["notify", "feed:readBefore", true], ["notify", "r:item", false], ["identity", "reminder.ack:x", false], ["workspace", "main", false]]) {
    it(`${namespace}'s ${key} is ${permanent ? "still read after two years, so its file is never used up" : "read by nobody after two years, so its file is used up"}`, async t => {
      const { app, now, clock, peer } = clockAccount(t), path = accountPath("al", namespace, peer), text = peerFile(namespace, { [key]: ["kept", now - 730 * DAY] });
      app.files.set(path, text);
      const state = new AccountState(app, { login: "al", namespace, device: "11111111-1111-4111-8111-111111111111", clock: clock.now });
      t.after(() => state.dispose());
      await state.load();
      assert.deepEqual([state.get(key), accountFileExpired(text, path, now)], permanent ? ["kept", false] : [undefined, true]);
    });
  }

  it("an account file counts as in use while any of it may still matter, or cannot be judged", () => {
    const now = 1_800_000_000_000, old = now - 200 * DAY, path = accountPath("al", "notify", "ffffffff-ffff-4fff-8fff-ffffffffffff"), whole = peerFile("notify", { "r:a": [1, old] });
    const judge = (text, at = path) => accountFileExpired(text, at, now);
    assert.equal(judge(whole), true);
    assert.equal(judge(peerFile("notify", { "r:a": [1, old], "r:b": [0, now - 179 * DAY] })), false, "one entry is younger");
    assert.equal(judge(peerFile("notify", { "r:a": [1, old], "feed:readBefore": [null, old] })), false, "a deleted permanent key still hides an older value");
    assert.equal(judge(peerFile("board", { "r:a": [1, old] }), accountPath("al", "board", "ffffffff-ffff-4fff-8fff-ffffffffffff")), false, "another build's namespace");
    for (const [what, text] of [["cut", whole.slice(0, 40)], ["empty", ""], ["with a newer schema", whole.replace("\"schema\":1", "\"schema\":2")]]) assert.equal(judge(text), false, what);
    assert.equal(judge(whole, path.replace("/al/", "/bo/")), false, "in another member's folder");
    assert.equal(judge(whole, path.replace(".json", " 2.json")), false, "a copy under another name");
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
