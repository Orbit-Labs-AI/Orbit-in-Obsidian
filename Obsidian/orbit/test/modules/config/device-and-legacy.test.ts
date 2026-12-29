import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { contract, flag, implement, Orbit, profile, setting, text, updateSettings, type Module } from "../../../src/kernel/index.ts";
import { within } from "../../../src/kernel/store/host.ts";
import {
  DEVICE_SYNC_CHOICE_FILE,
  DeviceSyncChoiceError,
  DeviceSyncChoiceStore,
  migrateLegacySyncChoice,
} from "../../../src/shared/device-sync-choice.ts";
import {
  DEFAULT_LEGACY_PROJECT_ROOT,
  DROPPED_SETTINGS,
  legacyProjectFolders,
  lookupOldSetting,
  OLD_SETTINGS,
  readLegacyProjectRoot,
} from "../../../src/shared/old-settings.ts";
import { allSettings } from "../../../scripts/settings/all.ts";
import { Device, MemoryDisk, World } from "../../kit/world/world.ts";

const words = (en: string) => ({ en, zh: en });

const localFlag = setting({
  id: "desk.compact",
  agent: "may",
  feature: "config.per-person-device",
  name: words("Compact"),
  what: words("Compact"),
  type: flag(),
  normal: false,
  for: "device",
  level: "main",
});

const localNote = setting({
  id: "desk.last-project",
  agent: "may",
  feature: "config.per-person-device",
  name: words("Last project"),
  what: words("Last project"),
  type: text(100),
  normal: "",
  for: "device",
  level: "advanced",
});

const deskContract = contract({
  id: "desk",
  name: words("Desk"),
  what: words("Desk"),
  settings: [localFlag, localNote],
});

const deskModule: Module = {
  of: deskContract,
  load: async () => ({ default: implement(deskContract, () => ({})) }),
};

test("device sync choice flushes atomically, never guesses when damaged, and preserves damaged copies on explicit decide", { tags: ["config.device-sync-choice"] }, async () => {
  const world = new World(30);
  const disk = new MemoryDisk(world);
  const store = new DeviceSyncChoiceStore(disk, { now: () => world.now });

  assert.equal(await world.finish(store.read()), null);

  const saved = await world.finish(store.write({ method: "both", branch: "main", fetchSeconds: 120 }));
  assert.deepEqual(saved, { method: "both", branch: "main", fetchSeconds: 120 });
  assert.ok(disk.count.flush >= 1);
  assert.deepEqual(await world.finish(store.read()), saved);

  const raw = await world.finish(disk.read(DEVICE_SYNC_CHOICE_FILE));
  assert.ok(raw && raw.includes('"sum"'));

  await world.finish(disk.write(DEVICE_SYNC_CHOICE_FILE, "{corrupt-json"));
  await assert.rejects(
    world.finish(store.read()),
    (err: unknown) => err instanceof DeviceSyncChoiceError && err.damaged === true,
  );
  await assert.rejects(
    world.finish(store.write({ method: "git" })),
    (err: unknown) => err instanceof DeviceSyncChoiceError && err.damaged === true,
  );
  assert.equal(await world.finish(disk.read(DEVICE_SYNC_CHOICE_FILE)), "{corrupt-json");

  const decided = await world.finish(store.decide({ method: "obsidian-sync" }));
  assert.equal(decided.value.method, "obsidian-sync");
  assert.ok(decided.aside.startsWith(DEVICE_SYNC_CHOICE_FILE + ".aside."));
  assert.equal(await world.finish(disk.read(decided.aside)), "{corrupt-json");
  assert.deepEqual(await world.finish(store.read()), { method: "obsidian-sync" });

  const tampered = (await world.finish(disk.read(DEVICE_SYNC_CHOICE_FILE)))!.replace("obsidian-sync", "none");
  await world.finish(disk.write(DEVICE_SYNC_CHOICE_FILE, tampered));
  await assert.rejects(
    world.finish(store.read()),
    (err: unknown) => err instanceof DeviceSyncChoiceError && err.damaged === true,
  );

  assert.deepEqual(migrateLegacySyncChoice({ enabled: true, branch: "dev" }, true), { method: "both", branch: "dev" });
  assert.deepEqual(migrateLegacySyncChoice({ enabled: true }, false), { method: "git" });
  assert.deepEqual(migrateLegacySyncChoice({ enabled: false }, true), { method: "obsidian-sync" });
  assert.deepEqual(migrateLegacySyncChoice({ enabled: false }, false), { method: "none" });
});

test("legacy projectRoot is read safely, filters disallowed folders via whyNoProject, and old-settings table matches register.jsonl and dropped.csv", { tags: ["config.project-root"] }, () => {
  assert.equal(readLegacyProjectRoot("产品与研发/"), "产品与研发");
  assert.equal(readLegacyProjectRoot("  "), DEFAULT_LEGACY_PROJECT_ROOT);
  assert.equal(readLegacyProjectRoot("../escape"), DEFAULT_LEGACY_PROJECT_ROOT);
  assert.equal(readLegacyProjectRoot(".hidden"), DEFAULT_LEGACY_PROJECT_ROOT);

  const folders = [
    "产品与研发/春招",
    "产品与研发/春招/子目录",
    "产品与研发/私有",
    "产品与研发/.drafts",
    "产品与研发/发布计划",
    "其他目录/忽略",
  ];
  assert.deepEqual(legacyProjectFolders("产品与研发", folders, "team"), [
    { name: "发布计划", folder: "产品与研发/发布计划" },
    { name: "春招", folder: "产品与研发/春招" },
  ]);

  const projectRootEntry = lookupOldSetting("team", "orbit-board", "projectRoot");
  assert.equal(projectRootEntry?.kind, "dropped");
  assert.equal(projectRootEntry?.entry.reason, "record-not-setting");

  const signers = lookupOldSetting("team", "orbit-sync", "signersPin");
  assert.equal(signers?.kind, "dropped");
  assert.equal(signers?.entry.reason, "record-not-setting");

  const langEntry = lookupOldSetting("team", "orbit-identity", "language");
  assert.equal(langEntry?.kind, "mapped");
  assert.equal(langEntry?.entry.to, "ui.language");

  const dataDir = path.resolve(import.meta.dirname, "../../../scripts/settings");
  const expand = (row: { edition: string; plugin: string; key: string }, to: string) =>
    (row.edition === "both" ? ["team", "personal"] : [row.edition]).map(edition => [edition, row.plugin, row.key, to].join("/"));
  const oldExpanded = OLD_SETTINGS.flatMap(row => expand(row, row.to));
  const expectedMapped = allSettings().flatMap(row => row.replaces.flatMap(key => expand(key, row.id)));
  const droppedLines = fs.readFileSync(path.join(dataDir, "dropped.csv"), "utf8").trim().split(/\r?\n/).slice(1).filter(Boolean).length;
  assert.deepEqual(oldExpanded.sort(), expectedMapped.sort());
  assert.equal(DROPPED_SETTINGS.length, droppedLines);
});

test("two people sharing one device isolate their device settings and sync choice completely", { tags: ["config.per-person-device"] }, async () => {
  const world = new World(31);
  const sharedLocal = new MemoryDisk(world);

  const openPerson = async (person: string) => {
    const dev = new Device(world, [deskModule], person);
    const prof = await world.finish(profile(sharedLocal, person, false, true));
    const host = { ...dev.host(), local: within(sharedLocal, prof.prefix), profile: prof };
    const orbit = await world.finish(Orbit.open(host, [deskModule], { ...dev.setup(), person, workspace: { kind: "team", name: "Team" } }));
    await world.finish(orbit.caughtUp());
    const syncChoice = new DeviceSyncChoiceStore(host.local, { now: () => world.now });
    return { orbit, syncChoice };
  };

  const alice = await openPerson("alice");
  await world.finish(alice.orbit.me.call(updateSettings, { set: { [localFlag.id]: true, [localNote.id]: "proj-alpha" }, for: "device" }));
  await world.finish(alice.syncChoice.write({ method: "git" }));
  await world.finish(alice.orbit.close());

  const bob = await openPerson("bob");
  assert.equal(bob.orbit.me.setting(localFlag), false);
  assert.equal(bob.orbit.me.setting(localNote), "");
  assert.equal(await world.finish(bob.syncChoice.read()), null);

  await world.finish(bob.orbit.me.call(updateSettings, { set: { [localNote.id]: "proj-beta" }, for: "device" }));
  await world.finish(bob.syncChoice.write({ method: "obsidian-sync" }));
  await world.finish(bob.orbit.close());

  const aliceAgain = await openPerson("alice");
  assert.equal(aliceAgain.orbit.me.setting(localFlag), true);
  assert.equal(aliceAgain.orbit.me.setting(localNote), "proj-alpha");
  assert.deepEqual(await world.finish(aliceAgain.syncChoice.read()), { method: "git" });
  await world.finish(aliceAgain.orbit.close());
});
