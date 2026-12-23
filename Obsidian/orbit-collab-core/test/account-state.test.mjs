import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";
import { forAll } from "../../orbit-testkit/random.mjs";
import { createVault } from "../../orbit-testkit/vault.mjs";

const NOW = 1_800_000_000_000, DAY = 864e5, FUTURE = DAY;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LOCAL = "11111111-1111-4111-8111-111111111111", THIRD = "33333333-3333-4333-8333-333333333333", PEER = "ffffffff-ffff-4fff-8fff-ffffffffffff";

const fileOf = (namespace, entries, device = PEER) => JSON.stringify({ schema: 1, login: "al", namespace, device, entries });

function accounts(t, namespace = "notify") {
  const program = createProgram(), { clock, disk } = program, app = { vault: createVault(disk, { clock }) };
  const { AccountState, accountFileExpired, accountPath } = program.source("orbit-collab-core/account-state.js");
  const { validateStateFile } = program.source("orbit-core/storage/account-state.js");
  const states = [], pathOf = device => accountPath("al", namespace, device), peerPath = pathOf(PEER);
  clock.setWallClock(NOW);
  t.after(async () => {
    for (const state of states) await state.dispose();
    disk.dispose();
  });
  return {
    clock, disk, peerPath, accountPath, accountFileExpired, validateStateFile,
    async open(device = LOCAL, options = {}) {
      const state = new AccountState(app, { login: "al", namespace, device, ...options });
      states.push(state);
      await state.load();
      return state;
    },
    send: (entries, device = PEER) => disk.outside.write(pathOf(device), fileOf(namespace, entries, device)),
    async pull(state, entries, device = PEER) {
      this.send(entries, device);
      await state.read(pathOf(device));
    },
  };
}

describe("account state that a member's devices share", () => {
  it("a choice made here wins over another device's entry that is stamped a whole day ahead", async t => {
    const account = accounts(t, "board"), state = await account.open();
    await account.pull(state, { "task:pin": ["remote", NOW + FUTURE] });
    assert.equal(state.get("task:pin"), "remote");
    assert.equal(state.set("task:pin", "local"), true);
    assert.equal(state.get("task:pin"), "local");
    assert.ok(state.stamp("task:pin") > NOW + FUTURE - 60_000);
  });

  for (const days of [1, 30]) it(`a clock ${24 * days} hours ahead cannot bring back a superseded choice or snooze after a restart`, async t => {
    const account = accounts(t), { clock, disk } = account, skewed = NOW + days * FUTURE;
    const stamped = at => ({ "ui:tab": ["activity", at], "z:task": [NOW + FUTURE, at], untouched: [1, at] });
    account.send(stamped(skewed));
    const first = await account.open();
    assert.equal(first.get("untouched"), days > 1 ? undefined : 1);
    first.set("ui:tab", "todo");
    first.delete("z:task");
    await first.flush();
    const written = account.validateStateFile(JSON.parse(disk.text(first.path)), first.fileName, { requireLogin: true });
    assert.ok(written.entries["ui:tab"][1] <= NOW + FUTURE);
    assert.equal(written.entries["z:task"][0], null);
    clock.setWallClock(NOW + 7200000);
    await first.reload();
    assert.equal(first.get("ui:tab"), "todo");
    assert.equal(first.has("z:task"), false);
    await first.dispose();
    const next = await account.open();
    assert.equal(next.get("ui:tab"), "todo");
    assert.equal(next.has("z:task"), false);
    clock.setWallClock(skewed + 1);
    const third = await account.open(THIRD);
    assert.equal(third.get("ui:tab"), "todo");
    assert.equal(third.has("z:task"), false);
    assert.deepEqual([...third.entries().keys()].sort(), ["ui:tab", "untouched"]);
    await account.pull(third, stamped(clock.now()));
    assert.equal(third.get("ui:tab"), "activity");
    assert.equal(third.has("z:task"), true);
  });

  it("starting two days behind never erases read marks when saving an unrelated choice", async t => {
    const { clock, disk, open } = accounts(t), before = await open();
    for (let i = 0; i < 20; i++) before.set(`r:${i}`, 1);
    await before.dispose();
    clock.setWallClock(NOW - 2 * FUTURE);
    const state = await open();
    assert.equal(state.entries("r:").size, 0);
    state.set("ui:tab", "todo");
    await state.flush();
    const saved = JSON.parse(disk.text(state.path)).entries;
    assert.equal(Object.keys(saved).filter(k => k.startsWith("r:")).length, 20);
    assert.equal(state.set("r:0", 0, clock.now() - 1), false);
    clock.setWallClock(NOW + 60000);
    assert.equal(state.entries("r:").size, 20);
    assert.equal(state.stamp("r:0"), NOW);
  });

  it("a peer's marks return at the future cutoff and a corrected clock counts them before a write", async t => {
    const { clock, open } = accounts(t), before = await open(PEER);
    for (let i = 0; i < 20; i++) before.set(`r:${i}`, 1);
    await before.dispose();
    clock.setWallClock(NOW - 2 * FUTURE);
    const state = await open();
    assert.equal(state.entries("r:").size, 0);
    clock.setWallClock(NOW - FUTURE);
    assert.equal(state.entries("r:").size, 20);
    clock.setWallClock(NOW - FUTURE - 1);
    assert.equal(state.has("r:0"), false);
    clock.setWallClock(NOW + 60000);
    assert.equal(state.set("r:0", 0, NOW - 1), false);
    assert.equal(state.entries("r:").size, 20);
  });

  it("a correction of less than a day can make a waiting entry current", async t => {
    const account = accounts(t), state = await account.open();
    await account.pull(state, { "r:0": [1, NOW + FUTURE + 1] });
    assert.equal(state.has("r:0"), false);
    account.clock.setWallClock(NOW + 1);
    assert.equal(state.get("r:0"), 1);
  });

  it("choosing the same tab again after correcting a fast clock overrides the peer's choice, even across a reread", async t => {
    const { clock, disk, open } = accounts(t);
    clock.setWallClock(NOW + 3 * FUTURE);
    const state = await open();
    state.set("ui:tab", "todo");
    await state.flush();
    const watcher = await open(), other = await open(PEER, { clock: () => NOW });
    other.set("ui:tab", "activity");
    await other.dispose();
    clock.setWallClock(NOW + 60000);
    await state.read(other.path);
    assert.equal(state.get("ui:tab"), "activity");
    assert.equal(state.set("ui:tab", "todo"), true);
    assert.equal(state.stamp("ui:tab"), clock.now());
    const previous = JSON.parse(disk.text(state.path)), { mtimeMs } = disk.fs.statSync(disk.at(state.path));
    previous.entries["r:0"] = [1, NOW];
    disk.outside.write(state.path, JSON.stringify(previous), { mtimeMs });
    await state.read(state.path);
    assert.equal(state.get("r:0"), 1, "a file of another size is read again although its time is the same");
    assert.equal(state.get("ui:tab"), "todo");
    await state.dispose();
    clock.setWallClock(NOW + 4 * FUTURE);
    await watcher.read(watcher.path);
    assert.equal(watcher.stamp("ui:tab"), NOW + 60000);
    assert.equal((await open()).get("ui:tab"), "todo");
  });

  it("clearing a snooze again after a pull also clears the version on a fast clock", async t => {
    const account = accounts(t), { clock } = account, state = await account.open();
    state.delete("z:task");
    await account.pull(state, { "z:task": [NOW + 7 * FUTURE, NOW + 3 * FUTURE] });
    clock.setWallClock(NOW + 60000);
    assert.equal(state.delete("z:task"), true);
    assert.equal(state.delete("z:task"), false);
    await state.dispose();
    clock.setWallClock(NOW + 4 * FUTURE);
    assert.equal((await account.open()).has("z:task"), false);
  });

  it("a migration with an older explicit time cannot overwrite a newer local choice or deletion", async t => {
    const state = await accounts(t).open();
    state.setMany({ tab: "todo", snooze: null }, NOW - 1000);
    assert.equal(state.setMany({ tab: "activity", snooze: 123 }, NOW - 2000), false);
    assert.equal(state.get("tab"), "todo");
    assert.equal(state.has("snooze"), false);
  });

  it("hands out the winning entry of each key with its time and device from entries(), the shape Orbit Sync's tab restore reads", async t => {
    const account = accounts(t), state = await account.open();
    await account.pull(state, { "z:task": [NOW - 1000, NOW - 5000] });
    state.set("z:other", NOW + 60_000);
    assert.deepEqual(state.entries("z:").get("z:task"), { value: NOW - 1000, at: NOW - 5000, device: PEER });
    assert.deepEqual(state.entries("z:").get("z:other"), { value: NOW + 60_000, at: NOW, device: LOCAL });
    assert.equal(state.get("z:task"), NOW - 1000);
  });

  for (const [namespace, key, permanent] of [["identity", "onboarding.v1", true], ["notify", "visit:at", true], ["notify", "feed:readBefore", true], ["notify", "r:item", false], ["identity", "reminder.ack:x", false], ["workspace", "main", false]]) {
    it(`${namespace}'s ${key} is ${permanent ? "still read after two years, so its file is never used up" : "read by nobody after two years, so its file is used up"}`, async t => {
      const { disk, open, send, peerPath, accountFileExpired } = accounts(t, namespace);
      send({ [key]: ["kept", NOW - 730 * DAY] });
      const state = await open();
      assert.deepEqual([state.get(key), accountFileExpired(disk.text(peerPath), peerPath, NOW)], permanent ? ["kept", false] : [undefined, true]);
    });
  }

  it("an account file counts as in use while any of it may still matter, or cannot be judged", t => {
    const { peerPath, accountPath, accountFileExpired } = accounts(t), old = NOW - 200 * DAY, whole = fileOf("notify", { "r:a": [1, old] });
    const judge = (text, at = peerPath) => accountFileExpired(text, at, NOW);
    assert.equal(judge(whole), true);
    assert.equal(judge(fileOf("notify", { "r:a": [1, old], "r:b": [0, NOW - 179 * DAY] })), false, "one entry is younger");
    assert.equal(judge(fileOf("notify", { "r:a": [1, old], "feed:readBefore": [null, old] })), false, "a deleted permanent key still hides an older value");
    assert.equal(judge(fileOf("board", { "r:a": [1, old] }), accountPath("al", "board", PEER)), false, "another build's namespace");
    for (const [what, text] of [["cut", whole.slice(0, 40)], ["empty", ""], ["with a newer schema", whole.replace("\"schema\":1", "\"schema\":2")]]) assert.equal(judge(text), false, what);
    assert.equal(judge(whole, peerPath.replace("/al/", "/bo/")), false, "in another member's folder");
    assert.equal(judge(whole, peerPath.replace(".json", " 2.json")), false, "a copy under another name");
  });

  it("shows the same entries in whatever order the files of the other devices arrive, deleted and permanent keys included", t => forAll({
    name: "order of the devices' files",
    trials: 25,
    gen: random => {
      const files = Array.from({ length: 3 }, (_, index) => {
        const entries = {};
        for (let turn = 0; turn < 12; turn++) {
          const key = random.bool(0.3) ? `visit:k${random.int(0, 4)}` : `read:k${random.int(0, 8)}`;
          entries[key] = [random.bool(0.25) ? null : `v-${index}-${turn}`, NOW - 500_000 + (turn * 3 + index) * 1000];
        }
        return { device: random.uuid(index), entries };
      });
      return [random.shuffle(files), random.shuffle(files)];
    },
    async check(orders) {
      const [one, other] = await Promise.all(orders.map(async files => {
        const account = accounts(t), state = await account.open();
        for (const { device, entries } of files) await account.pull(state, entries, device);
        return [...state.entries()].map(([key, { value, at, device }]) => [key, value, at, device]).sort();
      }));
      assert.ok(one.length > 0);
      assert.deepEqual(one, other);
    },
  }));

  it("a device finds the ID it once made in Obsidian's storage again, and keeps one for the session when that storage refuses", async t => {
    const host = createObsidian(), start = () => host.sandbox().source("orbit-collab-core/account-state.js").deviceIdOf;
    t.after(() => host.dispose());
    const first = start()(host.app), refuse = () => { throw new Error("blocked"); }, blocked = { loadLocalStorage: refuse, saveLocalStorage: refuse };
    assert.match(first, UUID);
    assert.equal(host.app.loadLocalStorage("orbit-identity-device"), first);
    assert.equal(start()(host.app), first, "the next start of Obsidian");
    const idOf = start(), session = idOf(blocked);
    assert.match(session, UUID);
    assert.equal(idOf(blocked), session);
  });

  it("folds a write of many keys once, not once per key", async t => {
    const state = await accounts(t).open(), fold = state.applyFold.bind(state);
    let folds = 0;
    state.applyFold = (...args) => { folds += 1; return fold(...args); };
    const values = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`r:${index}`, index]));
    assert.equal(state.setMany(values), true);
    assert.equal(folds, 1);
    for (const [key, value] of Object.entries(values)) assert.equal(state.get(key), value);
    assert.equal(state.setMany(values), false);
    assert.equal(folds, 1);
  });
});
