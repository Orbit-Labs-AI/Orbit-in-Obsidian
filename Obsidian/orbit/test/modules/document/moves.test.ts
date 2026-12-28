import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { ensureFile, registerChanged, type FileKey, type RegisterChange } from "../../../src/contracts/document.ts";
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
  const kNeverSeen = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/StillSyncing.md" }))).out.file;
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
