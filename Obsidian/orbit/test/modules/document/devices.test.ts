import { deepStrictEqual, notStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { ensureFile, getFile, updateRegister, type FileKey } from "../../../src/contracts/document.ts";
import { undo } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { expectState, VaultDevice } from "./harness.ts";

test("two devices apart give the same file two keys: both stay valid forever, agree on canonical key, and survive rename, delete, restore and restart", { tags: ["store.note-metadata-log"] }, async () => {
  const world = new World(30);
  const hub = new Hub(world);
  const mac = new VaultDevice(world, [], "ada");
  const mini = new VaultDevice(world, [], "bob");
  mac.vault.seed("Notes/Shared.md", "same shared note", 1000);
  mini.vault.seed("Notes/Shared.md", "same shared note", 1000);
  await mac.open();
  await mini.open();

  const syncLogs = async () => {
    for (const d of [mac, mini, mac]) {
      await world.finish(hub.meet(d, "sync"));
      await world.finish(d.orbit.still());
    }
  };

  const kMac = (await world.finish(mac.orbit.me.call(ensureFile, { path: "Notes/Shared.md" }))).out.file;
  const kMini = (await world.finish(mini.orbit.me.call(ensureFile, { path: "Notes/Shared.md" }))).out.file;
  notStrictEqual(kMac, kMini);

  await syncLogs();
  const macReg = await mac.register();
  const miniReg = await mini.register();

  const canonical = macReg.canonical(kMac, mac.orbit.me);
  strictEqual(macReg.canonical(kMini, mac.orbit.me), canonical);
  strictEqual(miniReg.canonical(kMac, mini.orbit.me), canonical);
  strictEqual(miniReg.canonical(kMini, mini.orbit.me), canonical);
  strictEqual(macReg.same(kMac, kMini, mac.orbit.me), true);
  strictEqual(miniReg.same(kMac, kMini, mini.orbit.me), true);
  strictEqual(macReg.keyOf("Notes/Shared.md", mac.orbit.me), canonical);
  strictEqual(miniReg.keyOf("Notes/Shared.md", mini.orbit.me), canonical);
  deepStrictEqual([...macReg.keysOf("Notes/Shared.md", mac.orbit.me)].sort(), [kMac, kMini].sort());
  deepStrictEqual([...miniReg.keysOf(kMac, mini.orbit.me)].sort(), [kMac, kMini].sort());
  deepStrictEqual([...miniReg.keysOf(kMini, mini.orbit.me)].sort(), [kMac, kMini].sort());

  for (const [reg, owner] of [[macReg, mac.orbit.me], [miniReg, mini.orbit.me]] as const) {
    for (const k of [kMac, kMini]) {
      const state = reg.about(k, owner);
      strictEqual(state.is, "here");
      strictEqual(state.key, canonical);
      strictEqual(state.path, "Notes/Shared.md");
      deepStrictEqual([...state.keys].sort(), [kMac, kMini].sort());
    }
  }

  mac.vault.rename("Notes/Shared.md", "Notes/Renamed.md", { is: "typed" });
  await world.finish(mac.orbit.still());
  mini.vault.rename("Notes/Shared.md", "Notes/Renamed.md", { is: "carrier" });
  await syncLogs();

  await mac.close();
  await mini.close();
  await mac.open();
  await mini.open();
  const macAfter = await mac.register();
  const miniAfter = await mini.register();

  for (const [reg, owner] of [[macAfter, mac.orbit.me], [miniAfter, mini.orbit.me]] as const) {
    strictEqual(reg.keyOf("Notes/Renamed.md", owner), canonical);
    strictEqual(reg.keyOf("Notes/Shared.md", owner), undefined);
    strictEqual(reg.same(kMac, kMini, owner), true);
    for (const k of [kMac, kMini]) {
      const state = reg.about(k, owner);
      strictEqual(state.is, "here");
      strictEqual(state.key, canonical);
      strictEqual(state.path, "Notes/Renamed.md");
      deepStrictEqual([...state.keys].sort(), [kMac, kMini].sort());
    }
  }
  strictEqual(mac.orbit.me.nameOf(kMac), "Notes/Renamed.md");
  strictEqual(mac.orbit.me.nameOf(kMini), "Notes/Renamed.md");

  mac.vault.remove("Notes/Renamed.md", { is: "typed" });
  await world.finish(mac.orbit.still());
  mini.vault.remove("Notes/Renamed.md", { is: "carrier" });
  await syncLogs();

  for (const [reg, owner] of [[macAfter, mac.orbit.me], [miniAfter, mini.orbit.me]] as const) {
    for (const k of [kMac, kMini]) {
      strictEqual(reg.about(k, owner).is, "deleted");
    }
  }

  mac.vault.create("Notes/Renamed.md", "restored note", { is: "typed" });
  await world.finish(mac.orbit.still());
  mini.vault.create("Notes/Renamed.md", "restored note", { is: "carrier" });
  await syncLogs();

  for (const [reg, owner] of [[macAfter, mac.orbit.me], [miniAfter, mini.orbit.me]] as const) {
    strictEqual(reg.keyOf("Notes/Renamed.md", owner), canonical);
    for (const k of [kMac, kMini]) {
      strictEqual(expectState(reg.about(k, owner), "here").path, "Notes/Renamed.md");
    }
  }
  deepStrictEqual(mac.orbit.problems, []);
  deepStrictEqual(mini.orbit.problems, []);
});

test("three devices apart give the same file three keys and all three converge across a rename", { tags: ["store.note-metadata-log"] }, async () => {
  const world = new World(31);
  const hub = new Hub(world);
  const a = new VaultDevice(world, [], "ada");
  const b = new VaultDevice(world, [], "bob");
  const c = new VaultDevice(world, [], "cat");
  for (const d of [a, b, c]) {
    d.vault.seed("Notes/Triple.md", "three way", 1000);
    await d.open();
  }
  const keys: FileKey[] = [];
  for (const d of [a, b, c]) {
    keys.push((await world.finish(d.orbit.me.call(ensureFile, { path: "Notes/Triple.md" }))).out.file);
  }
  strictEqual(new Set(keys).size, 3);

  for (const round of [0, 1]) {
    void round;
    for (const d of [a, b, c]) {
      await world.finish(hub.meet(d, "sync"));
      await world.finish(d.orbit.still());
    }
  }
  const regA = await a.register();
  const canonical = regA.canonical(keys[0]!, a.orbit.me);
  for (const d of [a, b, c]) {
    const reg = await d.register();
    for (const k of keys) {
      strictEqual(reg.canonical(k, d.orbit.me), canonical);
      strictEqual(expectState(reg.about(k, d.orbit.me), "here").path, "Notes/Triple.md");
    }
    deepStrictEqual([...reg.keysOf("Notes/Triple.md", d.orbit.me)].sort(), [...keys].sort());
  }

  a.vault.rename("Notes/Triple.md", "Notes/Triple-v2.md", { is: "typed" });
  await world.finish(a.orbit.still());
  b.vault.rename("Notes/Triple.md", "Notes/Triple-v2.md", { is: "carrier" });
  c.vault.rename("Notes/Triple.md", "Notes/Triple-v2.md", { is: "carrier" });
  for (const d of [a, b, c, a]) {
    await world.finish(hub.meet(d, "sync"));
    await world.finish(d.orbit.still());
  }

  for (const d of [a, b, c]) {
    const reg = await d.register();
    for (const k of keys) {
      strictEqual(expectState(reg.about(k, d.orbit.me), "here").path, "Notes/Triple-v2.md");
    }
  }
});

test("two moves to one path keep separate keys and one stable choice for new comments", { tags: ["store.note-metadata-log"] }, async () => {
  const world = new World(55), hub = new Hub(world);
  const a = new VaultDevice(world, [], "ada"), b = new VaultDevice(world, [], "bob");
  for (const d of [a, b]) {
    d.vault.seed("A.md", "alpha", 1000);
    d.vault.seed("B.md", "beta", 2000);
    await d.open();
  }
  const give = async (d: VaultDevice, path: string) => (await world.finish(d.orbit.me.call(ensureFile, { path }))).out.file;
  const sync = async () => {
    for (const d of [a, b, a, b]) {
      await world.finish(hub.meet(d, "sync"));
      await world.finish(d.orbit.still());
    }
  };
  const first = await give(a, "A.md"), second = await give(a, "B.md");
  await sync();
  a.vault.rename("A.md", "Plan.md");
  b.vault.rename("B.md", "Plan.md");
  await world.finish(a.orbit.still());
  await sync();
  for (const [d, leader] of [[a, first], [b, second]] as const) {
    const reg = await d.register();
    strictEqual(reg.same(first, second, d.orbit.me), false);
    strictEqual(reg.about(leader, d.orbit.me).is, "here");
    strictEqual(reg.about(leader === first ? second : first, d.orbit.me).is, "on-its-way");
    strictEqual(reg.keyOf("Plan.md", d.orbit.me), leader);
    strictEqual(await give(d, "Plan.md"), leader);
  }
});

test("a carrier departure survives restart and a replacement key reaches a third device before the move", { tags: ["store.note-metadata-log"] }, async () => {
  const world = new World(53);
  const hub = new Hub(world);
  const a = new VaultDevice(world, [], "ada");
  const b = new VaultDevice(world, [], "bob");
  const c = new VaultDevice(world, [], "cy");
  const sync = async (...devices: VaultDevice[]) => {
    for (const d of devices) {
      await world.finish(hub.meet(d, "sync"));
      await world.finish(d.orbit.still());
    }
  };
  for (const d of [a, b, c]) {
    d.vault.seed("Plan.md", "old", 1000);
    await d.open();
  }
  const old = (await world.finish(a.orbit.me.call(ensureFile, { path: "Plan.md" }))).out.file;
  await sync(a, b, c);
  a.vault.rename("Plan.md", "Archive.md");
  await world.finish(a.orbit.still());
  const carrier = { is: "carrier" } as const;
  b.vault.rename("Plan.md", "Archive.md", carrier);
  b.vault.create("Plan.md", "new", carrier, 2000);
  await world.finish(b.orbit.still());
  await b.close();
  await b.open();
  const register = await b.register();
  strictEqual(register.about(old, b.orbit.me).is, "on-its-way");
  strictEqual(register.keyOf("Plan.md", b.orbit.me), undefined);
  strictEqual((await world.finish(b.orbit.me.call(getFile, { file: old }))).out.is, "on-its-way");
  const next = (await world.finish(b.orbit.me.call(ensureFile, { path: "Plan.md" }))).out.file;
  notStrictEqual(next, old);
  await sync(b, c, b);
  strictEqual((await c.register()).same(old, next, c.orbit.me), false);
  await sync(a, b, c, a);
  strictEqual(register.keyOf("Archive.md", b.orbit.me), old);
  strictEqual(register.keyOf("Plan.md", b.orbit.me), next);
  strictEqual(register.same(old, next, b.orbit.me), false);
  strictEqual((await c.register()).same(old, next, c.orbit.me), false);
});

test("a carrier batch detects a rename and path reuse from metadata even without a move event", async () => {
  const world = new World(54);
  const d = new VaultDevice(world);
  d.vault.seed("Plan.md", "old", 1000);
  await d.open();
  const old = (await world.finish(d.orbit.me.call(ensureFile, { path: "Plan.md" }))).out.file;
  await world.finish(d.orbit.still());
  d.vault.renameSilent("Plan.md", "Archive.md");
  d.vault.seed("Plan.md", "replacement", 2000);
  const origin = { is: "carrier" } as const;
  d.vault.emitRaw({ moved: [], files: [{ path: "Plan.md", is: "changed", origin }, { path: "Archive.md", is: "created", origin }] });
  await world.finish(d.orbit.still());
  strictEqual((await d.register()).about(old, d.orbit.me).is, "on-its-way");
  notStrictEqual((await world.finish(d.orbit.me.call(ensureFile, { path: "Plan.md" }))).out.file, old);
});

test("an explicit deletion arriving before the file leaves is not echoed as a restoration", async () => {
  const world = new World(52);
  const hub = new Hub(world);
  const ada = new VaultDevice(world, [], "ada");
  const bob = new VaultDevice(world, [], "bob");
  for (const d of [ada, bob]) {
    d.vault.seed("Old.md", "old", 1000);
    await d.open();
  }
  const { out: { file } } = await world.finish(ada.orbit.me.call(ensureFile, { path: "Old.md" }));
  for (const d of [ada, bob]) await world.finish(hub.meet(d, "sync"));
  ada.vault.remove("Old.md", { is: "typed" });
  await world.finish(ada.orbit.still());
  for (const d of [ada, bob]) await world.finish(hub.meet(d, "sync"));
  await world.finish(bob.orbit.still());
  bob.vault.remove("Old.md", { is: "carrier" });
  await world.finish(bob.orbit.still());
  strictEqual((await bob.register()).about(file, bob.orbit.me).is, "deleted");
});

test("an inferred deletion cannot hide a move whose file is still travelling", async () => {
  const world = new World(51);
  const hub = new Hub(world);
  const ada = new VaultDevice(world, [], "ada");
  const bob = new VaultDevice(world, [], "bob");
  for (const d of [ada, bob]) {
    d.vault.seed("Before.md", "before", 1000);
    await d.open();
  }
  const meet = async () => {
    for (const d of [ada, bob]) {
      await world.finish(hub.meet(d, "sync"));
      await world.finish(d.orbit.still());
    }
  };
  const { out: { file } } = await world.finish(ada.orbit.me.call(ensureFile, { path: "Before.md" }));
  await meet();
  ada.vault.rename("Before.md", "After.md");
  await world.finish(ada.orbit.still());
  bob.vault.remove("Before.md", { is: "other" });
  await world.finish(bob.orbit.still());
  await meet();
  const reg = await bob.register();
  strictEqual(expectState(reg.about(file, bob.orbit.me), "on-its-way").path, "After.md");
  bob.vault.create("After.md", "before", { is: "carrier" }, 5000);
  await world.finish(bob.orbit.still());
  strictEqual(expectState(reg.about(file, bob.orbit.me), "here").path, "After.md");
});

test("undo and crash recovery keep the register consistent", async () => {
  const world = new World(32);
  const device = new VaultDevice(world);
  device.vault.seed("Notes/Keep.md", "important", 1000);
  await device.open();
  const reg = await device.register();

  const ensured = await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Keep.md" }));
  strictEqual(reg.keyOf("Notes/Keep.md", device.orbit.me), ensured.out.file);

  const moved = await world.finish(device.orbit.me.call(updateRegister, { moved: [{ from: "Notes/Keep.md", to: "Notes/Moved.md" }] }));
  device.vault.renameSilent("Notes/Keep.md", "Notes/Moved.md");
  await world.finish(device.orbit.still());
  strictEqual(expectState(reg.about(ensured.out.file, device.orbit.me), "here").path, "Notes/Moved.md");

  device.cut("killed");
  await device.open();
  const afterKill = await device.register();
  strictEqual(expectState(afterKill.about(ensured.out.file, device.orbit.me), "here").path, "Notes/Moved.md");
  strictEqual(afterKill.keyOf("Notes/Moved.md", device.orbit.me), ensured.out.file);

  ok(moved.act);
  device.vault.renameSilent("Notes/Moved.md", "Notes/Keep.md");
  await world.finish(device.orbit.me.call(undo, { act: moved.act }));
  await world.finish(device.orbit.still());
  strictEqual(expectState(afterKill.about(ensured.out.file, device.orbit.me), "here").path, "Notes/Keep.md");
  strictEqual(afterKill.keyOf("Notes/Keep.md", device.orbit.me), ensured.out.file);
});

test("concurrent duplicate-key link on Device B and rename on Device A never leaves a ghost old path and converges nameOf", async () => {
  const world = new World(33);
  const hub = new Hub(world);
  const a = new VaultDevice(world, [], "ada");
  const b = new VaultDevice(world, [], "bob");
  a.vault.seed("Notes/Race.md", "shared content", 1000);
  b.vault.seed("Notes/BOnly.md", "advance b lamport clock", 900);
  b.vault.seed("Notes/Race.md", "shared content", 1000);
  await a.open();
  await b.open();

  await world.finish(b.orbit.me.call(ensureFile, { path: "Notes/BOnly.md" }));
  const kA = (await world.finish(a.orbit.me.call(ensureFile, { path: "Notes/Race.md" }))).out.file;
  const kB = (await world.finish(b.orbit.me.call(ensureFile, { path: "Notes/Race.md" }))).out.file;
  notStrictEqual(kA, kB);

  await world.finish(hub.meet(a, "sync"));
  await world.finish(hub.meet(b, "sync"));
  await world.finish(b.orbit.still());

  a.vault.rename("Notes/Race.md", "Notes/RaceMoved.md", { is: "typed" });
  await world.finish(a.orbit.still());

  b.vault.rename("Notes/Race.md", "Notes/RaceMoved.md", { is: "carrier" });
  for (const d of [a, b, a, b]) {
    await world.finish(hub.meet(d, "sync"));
    await world.finish(d.orbit.still());
  }

  const regA = await a.register();
  const regB = await b.register();
  for (const [dev, reg] of [[a, regA], [b, regB]] as const) {
    strictEqual(reg.canonical(kB, dev.orbit.me), kA);
    strictEqual(reg.keyOf("Notes/Race.md", dev.orbit.me), undefined);
    strictEqual(reg.keyOf("Notes/RaceMoved.md", dev.orbit.me), kA);
    strictEqual(expectState(reg.about(kA, dev.orbit.me), "here").path, "Notes/RaceMoved.md");
    strictEqual(expectState(reg.about(kB, dev.orbit.me), "here").path, "Notes/RaceMoved.md");
    strictEqual(dev.orbit.me.nameOf(kA), "Notes/RaceMoved.md");
    strictEqual(dev.orbit.me.nameOf(kB), "Notes/RaceMoved.md");
  }
});

test("pre-frame about(k1) right after syncing a remote multi-file move does not hide k2 from keyOf", async () => {
  const world = new World(34);
  const hub = new Hub(world);
  const a = new VaultDevice(world, [], "ada");
  const b = new VaultDevice(world, [], "bob");
  for (const d of [a, b]) {
    d.vault.seed("Folder/One.md", "one", 1000);
    d.vault.seed("Folder/Two.md", "two", 1001);
    await d.open();
  }
  const k1 = (await world.finish(a.orbit.me.call(ensureFile, { path: "Folder/One.md" }))).out.file;
  const k2 = (await world.finish(a.orbit.me.call(ensureFile, { path: "Folder/Two.md" }))).out.file;
  for (const d of [a, b, a]) {
    await world.finish(hub.meet(d, "sync"));
    await world.finish(d.orbit.still());
  }
  const regB = await b.register();

  a.vault.moveFolder("Folder", "Moved", { is: "typed" });
  await world.finish(a.orbit.still());
  await world.finish(hub.meet(a, "sync"));
  b.vault.moveFolderSilent("Folder", "Moved");
  await world.finish(hub.meet(b, "sync"));

  strictEqual(expectState(regB.about(k1, b.orbit.me), "here").path, "Moved/One.md");
  strictEqual(regB.keyOf("Moved/Two.md", b.orbit.me), k2);
  strictEqual(expectState(regB.about(k2, b.orbit.me), "here").path, "Moved/Two.md");
});
