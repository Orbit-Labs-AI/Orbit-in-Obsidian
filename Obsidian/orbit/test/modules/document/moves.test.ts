import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { ensureFile, registerChanged, updateRegister, type FileKey, type RegisterChange } from "../../../src/contracts/document.ts";
import { coalesceFileEvents } from "../../../src/platform/services/files.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { expectState, VaultDevice } from "./harness.ts";

test("follows single renames from typed, other and orbit origins and emits registerChanged", async () => {
  const world = new World(20);
  const device = new VaultDevice(world);
  device.vault.seed("Notes/A.md", "alpha");
  device.vault.seed("Notes/B.md", "beta");
  device.vault.seed("Notes/C.md", "gamma");
  await device.open();
  const reg = await device.register();

  const changes: RegisterChange[] = [];
  let watched = 0;
  const unwatch = reg.watch(() => { watched++; });
  device.orbit.me.on(registerChanged, change => { changes.push(change); });

  const kA = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/A.md" }))).out.file;
  const kB = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/B.md" }))).out.file;
  const kC = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/C.md" }))).out.file;
  await world.finish(device.orbit.still());

  device.vault.rename("Notes/A.md", "Notes/A-renamed.md", { is: "typed" });
  await world.finish(device.orbit.still());
  device.vault.rename("Notes/B.md", "Notes/B-renamed.md", { is: "other" });
  await world.finish(device.orbit.still());
  device.vault.rename("Notes/C.md", "Notes/C-renamed.md", { is: "orbit", by: { person: "ada" }, module: "lifecycle" });
  await world.finish(device.orbit.still());

  strictEqual(reg.keyOf("Notes/A.md"), undefined);
  strictEqual(reg.keyOf("Notes/A-renamed.md"), kA);
  strictEqual(expectState(reg.about(kA), "here").path, "Notes/A-renamed.md");
  strictEqual(reg.keyOf("Notes/B-renamed.md"), kB);
  strictEqual(reg.keyOf("Notes/C-renamed.md"), kC);
  ok(watched > 0);
  ok(changes.some(c => c.moved.some(m => m.key === kA && m.from === "Notes/A.md" && m.to === "Notes/A-renamed.md")));
  unwatch();
});

test("moving a folder of 500 notes updates all 500 keys in one act, leaves sibling prefix folders untouched, and never keys unregistered files", async () => {
  const world = new World(21);
  const device = new VaultDevice(world);
  const expected = new Map<FileKey, string>();
  for (let i = 0; i < 500; i++) {
    const sub = i % 5 === 0 ? "sub/" : "";
    const path = `Projects/Old/${sub}note-${String(i).padStart(3, "0")}.md`;
    device.vault.seed(path, `note content ${i}`);
  }
  device.vault.seed("Projects/Old/unregistered.md", "never keyed");
  device.vault.seed("Projects/Old2/sibling.md", "sibling folder");
  await device.open();
  const reg = await device.register();

  for (let i = 0; i < 500; i++) {
    const sub = i % 5 === 0 ? "sub/" : "";
    const path = `Projects/Old/${sub}note-${String(i).padStart(3, "0")}.md`;
    const { out } = await world.finish(device.orbit.me.call(ensureFile, { path }));
    expected.set(out.file, `Archive/New/${sub}note-${String(i).padStart(3, "0")}.md`);
  }
  const siblingKey = (await world.finish(device.orbit.me.call(ensureFile, { path: "Projects/Old2/sibling.md" }))).out.file;
  await world.finish(device.orbit.still());

  const actsBefore = await device.countActs();
  device.vault.moveFolder("Projects/Old", "Archive/New", { is: "typed" });
  await world.finish(device.orbit.still());
  const actsAfter = await device.countActs();

  strictEqual(actsAfter - actsBefore, 1);
  for (const [k, nextPath] of expected) {
    const state = reg.about(k);
    strictEqual(state.is, "here");
    strictEqual(state.path, nextPath);
    strictEqual(reg.keyOf(nextPath), k);
  }
  strictEqual(reg.keyOf("Archive/New/unregistered.md"), undefined);
  strictEqual(expectState(reg.about(siblingKey), "here").path, "Projects/Old2/sibling.md");
  strictEqual(device.vault.counts.reads, 0);
  strictEqual(device.vault.counts.writes, 0);
});

test("a rename that arrived from another device via carrier is not written a second time, in either log-first or file-first order", async () => {
  const world = new World(22);
  const hub = new Hub(world);
  const mac = new VaultDevice(world, [], "ada");
  const mini = new VaultDevice(world, [], "bob");
  mac.vault.seed("Notes/Shared1.md", "first shared");
  mac.vault.seed("Notes/Shared2.md", "second shared");
  mini.vault.seed("Notes/Shared1.md", "first shared");
  mini.vault.seed("Notes/Shared2.md", "second shared");
  await mac.open();
  await mini.open();

  const syncLogs = async () => {
    for (const d of [mac, mini, mac]) {
      await world.finish(hub.meet(d, "sync"));
      await world.finish(d.orbit.still());
    }
  };

  const k1 = (await world.finish(mac.orbit.me.call(ensureFile, { path: "Notes/Shared1.md" }))).out.file;
  const k2 = (await world.finish(mac.orbit.me.call(ensureFile, { path: "Notes/Shared2.md" }))).out.file;
  await syncLogs();
  const miniReg = await mini.register();
  strictEqual(miniReg.about(k1).is, "here");
  strictEqual(miniReg.about(k2).is, "here");

  mac.vault.rename("Notes/Shared1.md", "Notes/Shared1-moved.md", { is: "typed" });
  await world.finish(mac.orbit.still());
  const actsBeforeLogFirst = await mini.countActs();
  await syncLogs();
  const actsAfterLogSync = await mini.countActs();
  strictEqual(actsAfterLogSync, actsBeforeLogFirst + 1);
  strictEqual((await world.finish(mini.orbit.me.call(ensureFile, { path: "Notes/Shared1.md" }))).out.file, k1);
  mini.vault.rename("Notes/Shared1.md", "Notes/Shared1-moved.md", { is: "carrier" });
  await world.finish(mini.orbit.still());
  strictEqual(await mini.countActs(), actsAfterLogSync);
  strictEqual(expectState(miniReg.about(k1), "here").path, "Notes/Shared1-moved.md");

  mac.vault.rename("Notes/Shared2.md", "Notes/Shared2-moved.md", { is: "typed" });
  await world.finish(mac.orbit.still());
  const actsBeforeFileFirst = await mini.countActs();
  mini.vault.rename("Notes/Shared2.md", "Notes/Shared2-moved.md", { is: "carrier" });
  await world.finish(mini.orbit.still());
  strictEqual(await mini.countActs(), actsBeforeFileFirst);
  await syncLogs();
  strictEqual(await mini.countActs(), actsBeforeFileFirst + 1);
  strictEqual(expectState(miniReg.about(k2), "here").path, "Notes/Shared2-moved.md");
});

for (const closed of [true, false]) test(`an inferred edit survives restart without blocking the delayed rename, closed: ${closed}`, async () => {
  const world = new World(49);
  const hub = new Hub(world);
  const a = new VaultDevice(world, [], "ada"), b = new VaultDevice(world, [], "bob");
  for (const d of [a, b]) {
    d.vault.seed("Plan.md", "old", 1000);
    await d.open();
  }
  const key = (await world.finish(a.orbit.me.call(ensureFile, { path: "Plan.md" }))).out.file;
  const sync = async () => {
    for (const d of [a, b]) {
      await world.finish(hub.meet(d, "sync"));
      await world.finish(d.orbit.still());
    }
  };
  await sync();
  a.vault.rename("Plan.md", "Archive.md");
  await world.finish(a.orbit.still());
  if (closed) {
    await b.close();
    b.vault.seed("Plan.md", "new plan", 2000);
    b.vault.seed("Archive.md", "old", 3000);
    await b.open();
  } else {
    b.vault.edit("Plan.md", "new plan", { is: "other" }, 2000);
    b.vault.create("Archive.md", "old", { is: "other" }, 3000);
  }
  await world.finish(b.orbit.still());
  await b.close();
  await b.open();
  await sync();
  const reg = await b.register();
  strictEqual(expectState(reg.about(key), "here").path, "Archive.md");
  strictEqual((await world.finish(b.orbit.me.call(ensureFile, { path: "Archive.md" }))).out.file, key);
});

test("a carrier move onto a deleted note cannot link the two keys before the log arrives", async () => {
  const world = new World(47);
  const hub = new Hub(world);
  const a = new VaultDevice(world, [], "ada");
  const b = new VaultDevice(world, [], "bob");
  for (const d of [a, b]) {
    d.vault.seed("From.md", "mover", 1000);
    d.vault.seed("To.md", "displaced", 2000);
    await d.open();
  }
  const sync = async () => {
    for (const d of [a, b]) {
      await world.finish(hub.meet(d, "sync"));
      await world.finish(d.orbit.still());
    }
  };
  const mover = (await world.finish(a.orbit.me.call(ensureFile, { path: "From.md" }))).out.file;
  const displaced = (await world.finish(a.orbit.me.call(ensureFile, { path: "To.md" }))).out.file;
  await sync();
  for (const d of [a, b]) {
    const origin = d === a ? { is: "typed" } as const : { is: "carrier" } as const;
    d.vault.removeSilent("To.md");
    d.vault.renameSilent("From.md", "To.md");
    const batch = coalesceFileEvents([
      { kind: "deleted", path: "To.md", folder: false, bytes: 9, origin },
      { kind: "moved", from: "From.md", to: "To.md", folder: false, origin },
    ]);
    ok(batch);
    d.vault.emitRaw(batch);
    await world.finish(d.orbit.still());
  }
  const reg = await b.register();
  strictEqual(reg.same(mover, displaced), false);
  strictEqual(reg.about(displaced).is, "on-its-way");
  await sync();
  strictEqual(reg.about(displaced).is, "deleted");
  strictEqual(expectState(reg.about(mover), "here").path, "To.md");
  strictEqual(reg.same(mover, displaced), false);
});

for (const order of ["log first", "files first"]) test(`a carrier swap waits for both files and log: ${order}`, async () => {
  const world = new World(46);
  const hub = new Hub(world);
  const a = new VaultDevice(world, [], "ada");
  const b = new VaultDevice(world, [], "bob");
  for (const d of [a, b]) {
    d.vault.seed("A.md", "alpha", 1000);
    d.vault.seed("B.md", "beta", 2000);
    await d.open();
  }
  const sync = async () => {
    for (const d of [a, b]) {
      await world.finish(hub.meet(d, "sync"));
      await world.finish(d.orbit.still());
    }
  };
  const alpha = (await world.finish(a.orbit.me.call(ensureFile, { path: "A.md" }))).out.file;
  const beta = (await world.finish(a.orbit.me.call(ensureFile, { path: "B.md" }))).out.file;
  await sync();
  const swap = async (d: VaultDevice, origin: { is: "typed" | "carrier" }) => {
    const moves = [["A.md", "T.md"], ["B.md", "A.md"], ["T.md", "B.md"]] as const;
    for (const [from, to] of moves) d.vault.renameSilent(from, to);
    const batch = coalesceFileEvents(moves.map(([from, to]) => ({ kind: "moved", from, to, folder: false, origin })));
    ok(batch);
    d.vault.emitRaw(batch);
    await world.finish(d.orbit.still());
  };
  await swap(a, { is: "typed" });
  const reg = await b.register();
  if (order === "log first") await sync();
  else await swap(b, { is: "carrier" });
  strictEqual(reg.about(alpha).is, "on-its-way");
  strictEqual(reg.about(beta).is, "on-its-way");
  if (order === "log first") await swap(b, { is: "carrier" });
  else await sync();
  strictEqual(expectState(reg.about(alpha), "here").path, "B.md");
  strictEqual(expectState(reg.about(beta), "here").path, "A.md");
  strictEqual(reg.same(alpha, beta), false);
});

test("while Orbit was closed: clear single rename and clear 500-note folder move are followed without reading notes; ambiguous cases become deleted and new", async () => {
  const world = new World(23);
  const device = new VaultDevice(world);

  device.vault.seed("Notes/Solo.md", "unique content length 24!", 1000);
  device.vault.seed("Notes/TwinA.md", "same 12 byte", 2000);
  device.vault.seed("Notes/TwinB.md", "same 12 byte", 2000);
  device.vault.seed("Notes/Gone.md", "deleted offline", 3000);
  device.vault.seed("Notes/ComeBack.md", "will vanish then return", 4000);
  for (let i = 0; i < 500; i++) {
    device.vault.seed(`Docs/Pack/file-${String(i).padStart(3, "0")}.md`, `pack file ${i} body`, 5000 + i);
  }
  await device.open();

  const kSolo = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Solo.md" }))).out.file;
  const kTwinA = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/TwinA.md" }))).out.file;
  const kTwinB = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/TwinB.md" }))).out.file;
  const kGone = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Gone.md" }))).out.file;
  const kComeBack = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/ComeBack.md" }))).out.file;
  const peer = new VaultDevice(world, [], "peer");
  peer.vault.seed("Notes/StillSyncing.md", "not here yet", 4200);
  await peer.open();
  const kNeverSeen = (await world.finish(peer.orbit.me.call(ensureFile, { path: "Notes/StillSyncing.md" }))).out.file;
  const hub = new Hub(world);
  for (const d of [peer, device]) await world.finish(hub.meet(d, "sync"));
  const packKeys: [FileKey, string][] = [];
  for (let i = 0; i < 500; i++) {
    const oldPath = `Docs/Pack/file-${String(i).padStart(3, "0")}.md`;
    const newPath = `Archive/Pack/file-${String(i).padStart(3, "0")}.md`;
    const k = (await world.finish(device.orbit.me.call(ensureFile, { path: oldPath }))).out.file;
    packKeys.push([k, newPath]);
  }
  device.vault.remove("Notes/ComeBack.md", { is: "typed" });
  await world.finish(device.orbit.still());
  await device.close();

  device.vault.renameSilent("Notes/Solo.md", "Notes/Solo-renamed.md");
  device.vault.renameSilent("Notes/TwinA.md", "Notes/TwinA-moved.md");
  device.vault.renameSilent("Notes/TwinB.md", "Notes/TwinB-moved.md");
  device.vault.removeSilent("Notes/Gone.md");
  device.vault.seed("Notes/BrandNew.md", "completely different size and time", 9999);
  device.vault.seed("Notes/ComeBack.md", "restored while closed", 4500);
  device.vault.moveFolderSilent("Docs/Pack", "Archive/Pack");

  await device.open();
  const reg = await device.register();

  strictEqual(device.vault.counts.reads, 0);
  strictEqual(device.vault.counts.bytes, 0);
  strictEqual(device.vault.counts.writes, 0);

  strictEqual(expectState(reg.about(kSolo), "here").path, "Notes/Solo-renamed.md");
  strictEqual(reg.keyOf("Notes/Solo-renamed.md"), kSolo);

  for (const [k, newPath] of packKeys) {
    strictEqual(expectState(reg.about(k), "here").path, newPath);
    strictEqual(reg.keyOf(newPath), k);
  }

  strictEqual(reg.about(kTwinA).is, "deleted");
  strictEqual(reg.about(kTwinB).is, "deleted");
  strictEqual(reg.keyOf("Notes/TwinA-moved.md"), undefined);
  strictEqual(reg.keyOf("Notes/TwinB-moved.md"), undefined);

  strictEqual(reg.about(kGone).is, "deleted");
  strictEqual(reg.keyOf("Notes/BrandNew.md"), undefined);

  strictEqual(expectState(reg.about(kComeBack), "here").path, "Notes/ComeBack.md");
  strictEqual(reg.keyOf("Notes/ComeBack.md"), kComeBack);

  strictEqual(expectState(reg.about(kNeverSeen), "on-its-way").path, "Notes/StillSyncing.md");
  deepStrictEqual(device.orbit.problems, []);
});

test("an offline edit stays put if no other file carries the earlier size and time", async () => {
  const world = new World(45);
  const d = new VaultDevice(world);
  d.vault.seed("A.md", "first", 1000);
  await d.open();
  const { out } = await world.finish(d.orbit.me.call(ensureFile, { path: "A.md" }));
  await world.finish(d.orbit.still());
  await d.close();
  d.vault.seed("A.md", "revision", 2000);
  await d.open();
  strictEqual((await d.register()).keyOf("A.md"), out.file);
  await d.close();
  d.vault.renameSilent("A.md", "B.md");
  await d.open();
  strictEqual((await d.register()).keyOf("B.md"), out.file);
});

test("external delete+create pair in one filesChanged batch with matching unique metadata is recognized as a move", async () => {
  const world = new World(24);
  const device = new VaultDevice(world);
  device.vault.seed("Notes/Raw.md", "external editor rename body", 7777);
  await device.open();
  const reg = await device.register();

  const k = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Raw.md" }))).out.file;
  await world.finish(device.orbit.still());

  device.vault.removeSilent("Notes/Raw.md");
  device.vault.seed("Notes/MovedExternally.md", "external editor rename body", 7777);
  device.vault.emitRaw({
    files: [
      { path: "Notes/Raw.md", is: "deleted", origin: { is: "other" } },
      { path: "Notes/MovedExternally.md", is: "created", origin: { is: "other" } },
    ],
    moved: [],
  });
  await world.finish(device.orbit.still());

  strictEqual(expectState(reg.about(k), "here").path, "Notes/MovedExternally.md");
  strictEqual(reg.keyOf("Notes/MovedExternally.md"), k);
});

test("same-batch swap, delete-then-move onto replaced path, and move-then-delete preserve distinct keys without false merges", async () => {
  const world = new World(25);
  const device = new VaultDevice(world);
  device.vault.seed("Notes/Alpha.md", "alpha body", 1000);
  device.vault.seed("Notes/Beta.md", "beta body", 1100);
  device.vault.seed("Notes/Keep.md", "keep body", 1200);
  device.vault.seed("Notes/Replaced.md", "replaced body", 1300);
  device.vault.seed("Notes/ShortLived.md", "short lived", 1400);
  await device.open();
  const reg = await device.register();

  const kAlpha = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Alpha.md" }))).out.file;
  const kBeta = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Beta.md" }))).out.file;
  const kKeep = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Keep.md" }))).out.file;
  const kReplaced = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Replaced.md" }))).out.file;
  const kShort = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/ShortLived.md" }))).out.file;
  await world.finish(device.orbit.still());

  device.vault.renameSilent("Notes/Alpha.md", "Notes/SwapTmp.md");
  device.vault.renameSilent("Notes/Beta.md", "Notes/Alpha.md");
  device.vault.renameSilent("Notes/SwapTmp.md", "Notes/Beta.md");
  device.vault.removeSilent("Notes/Replaced.md");
  device.vault.renameSilent("Notes/Keep.md", "Notes/Replaced.md");
  device.vault.removeSilent("Notes/ShortLived.md");
  const origin = { is: "typed" } as const;
  const move = (from: string, to: string) => ({ kind: "moved", from, to, folder: false, origin } as const);
  const remove = (path: string) => ({ kind: "deleted", path, folder: false, bytes: 0, origin } as const);
  const batch = coalesceFileEvents([
    move("Notes/Alpha.md", "Notes/SwapTmp.md"),
    move("Notes/Beta.md", "Notes/Alpha.md"),
    move("Notes/SwapTmp.md", "Notes/Beta.md"),
    remove("Notes/Replaced.md"),
    move("Notes/Keep.md", "Notes/Replaced.md"),
    move("Notes/ShortLived.md", "Notes/ShortLivedGone.md"),
    remove("Notes/ShortLivedGone.md"),
  ]);
  ok(batch);
  device.vault.emitRaw(batch);
  await world.finish(device.orbit.still());

  strictEqual(expectState(reg.about(kAlpha), "here").path, "Notes/Beta.md");
  strictEqual(expectState(reg.about(kBeta), "here").path, "Notes/Alpha.md");
  strictEqual(reg.keyOf("Notes/Beta.md"), kAlpha);
  strictEqual(reg.keyOf("Notes/Alpha.md"), kBeta);
  strictEqual(reg.same(kAlpha, kBeta), false);

  strictEqual(expectState(reg.about(kKeep), "here").path, "Notes/Replaced.md");
  strictEqual(reg.keyOf("Notes/Replaced.md"), kKeep);
  strictEqual(reg.about(kReplaced).is, "deleted");
  strictEqual(reg.same(kKeep, kReplaced), false);

  strictEqual(reg.about(kShort).is, "deleted");
});

test("carrier rename in log-first order updates device snapshot so later offline rename and delete reconcile cleanly", async () => {
  const world = new World(26);
  const hub = new Hub(world);
  const mac = new VaultDevice(world, [], "ada");
  const mini = new VaultDevice(world, [], "bob");
  mac.vault.seed("Notes/CarrierMove.md", "carrier moved body 1", 2001);
  mac.vault.seed("Notes/CarrierDel.md", "carrier deleted body 2", 2002);
  mini.vault.seed("Notes/CarrierMove.md", "carrier moved body 1", 2001);
  mini.vault.seed("Notes/CarrierDel.md", "carrier deleted body 2", 2002);
  await mac.open();
  await mini.open();

  const syncLogs = async () => {
    for (const d of [mac, mini, mac]) {
      await world.finish(hub.meet(d, "sync"));
      await world.finish(d.orbit.still());
    }
  };

  const kMove = (await world.finish(mac.orbit.me.call(ensureFile, { path: "Notes/CarrierMove.md" }))).out.file;
  const kDel = (await world.finish(mac.orbit.me.call(ensureFile, { path: "Notes/CarrierDel.md" }))).out.file;
  await syncLogs();

  mac.vault.rename("Notes/CarrierMove.md", "Notes/CarrierMove-v2.md", { is: "typed" });
  mac.vault.rename("Notes/CarrierDel.md", "Notes/CarrierDel-v2.md", { is: "typed" });
  await world.finish(mac.orbit.still());

  await syncLogs();
  mini.vault.rename("Notes/CarrierMove.md", "Notes/CarrierMove-v2.md", { is: "carrier" });
  mini.vault.rename("Notes/CarrierDel.md", "Notes/CarrierDel-v2.md", { is: "carrier" });
  await world.finish(mini.orbit.still());
  await mini.close();

  mini.vault.renameSilent("Notes/CarrierMove-v2.md", "Notes/CarrierMove-v3.md");
  mini.vault.removeSilent("Notes/CarrierDel-v2.md");
  await mini.open();
  const miniReg = await mini.register();

  strictEqual(expectState(miniReg.about(kMove), "here").path, "Notes/CarrierMove-v3.md");
  strictEqual(miniReg.keyOf("Notes/CarrierMove-v3.md"), kMove);
  strictEqual(miniReg.about(kDel).is, "deleted");
});

test("registerChanged emits moved entries for >200-file folder moves and even when keyOf runs before the live frame ticks", async () => {
  const world = new World(27);
  const device = new VaultDevice(world);
  device.vault.seed("Notes/Single.md", "single");
  device.vault.seed("Notes/Untouched.md", "untouched");
  for (let i = 0; i < 250; i++) {
    device.vault.seed(`Batch/Old/doc-${String(i).padStart(3, "0")}.md`, `body ${i}`, 3000 + i);
  }
  await device.open();
  const reg = await device.register();

  const kSingle = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Single.md" }))).out.file;
  const kUntouched = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Untouched.md" }))).out.file;
  const batchKeys: FileKey[] = [];
  for (let i = 0; i < 250; i++) {
    const path = `Batch/Old/doc-${String(i).padStart(3, "0")}.md`;
    batchKeys.push((await world.finish(device.orbit.me.call(ensureFile, { path }))).out.file);
  }
  await world.finish(device.orbit.still());

  const changes: RegisterChange[] = [];
  device.orbit.me.on(registerChanged, change => { changes.push(change); });

  device.vault.renameSilent("Notes/Single.md", "Notes/Single-v2.md");
  await world.finish(device.orbit.me.call(updateRegister, { moved: [{ from: "Notes/Single.md", to: "Notes/Single-v2.md" }] }));
  strictEqual(reg.keyOf("Notes/Single-v2.md"), kSingle);
  await world.finish(device.orbit.still());

  ok(changes.some(c => c.moved.some(m => m.key === kSingle && m.from === "Notes/Single.md" && m.to === "Notes/Single-v2.md")));

  changes.length = 0;
  device.vault.moveFolder("Batch/Old", "Batch/New", { is: "typed" });
  await world.finish(device.orbit.still());

  const allMoved = changes.flatMap(c => c.moved);
  const allKeys = new Set(changes.flatMap(c => c.keys));
  strictEqual(allMoved.length, 250);
  for (const k of batchKeys) ok(allKeys.has(k));
  strictEqual(allKeys.has(kUntouched), false);
});

test("macOS NFD and NFC equivalent paths resolve to the same registered file during live events and startup", async () => {
  const world = new World(28);
  const device = new VaultDevice(world);
  const nfc = "Notes/caf\u00e9.md";
  const nfd = "Notes/cafe\u0301.md";
  device.vault.seed(nfd, "espresso notes", 4100);
  await device.open();
  const reg = await device.register();

  const k = (await world.finish(device.orbit.me.call(ensureFile, { path: nfc }))).out.file;
  await world.finish(device.orbit.still());
  strictEqual(reg.keyOf(nfc), k);
  strictEqual(reg.keyOf(nfd), k);
  strictEqual(expectState(reg.about(k), "here").key, k);

  await device.close();
  await device.open();
  const regAfter = await device.register();
  strictEqual(regAfter.keyOf(nfc), k);
  strictEqual(regAfter.keyOf(nfd), k);

  device.vault.rename(nfd, "Notes/latte.md", { is: "typed" });
  await world.finish(device.orbit.still());
  strictEqual(expectState(regAfter.about(k), "here").path, "Notes/latte.md");
  strictEqual(regAfter.keyOf("Notes/latte.md"), k);
});
