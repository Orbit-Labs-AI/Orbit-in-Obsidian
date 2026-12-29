import assert from "node:assert/strict";
import { test } from "node:test";
import { Orbit, offer, settingsParts, updateSettings, type Host, type Item, type Line, type Lines, type PageData } from "../../../src/kernel/index.ts";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import { syncModule } from "../../../src/contracts/sync.ts";
import {
  enableConflictCopies, enableObsidianSyncOtherTypes,
  obsidianSync,
  obsidianSyncModule,
  openObsidianSyncSettings,
  type ObsidianSyncAdapter,
} from "../../../src/contracts/obsidian-sync.ts";
import { linesFromReport } from "../../../src/modules/obsidian-sync/index.ts";
import { createObsidianSyncAdapter } from "../../../src/platform/obsidian-sync/adapter.ts";
import { createFakeClock, createFakeObsidianSyncApp } from "../../platform/obsidian-sync/fake-app.ts";

function memoryDisk(): Host["disk"] {
  const files = new Map<string, string>();
  return {
    async list(folder) {
      const prefix = folder ? folder + "/" : "";
      return [...files.keys()].filter(k => k.startsWith(prefix));
    },
    async read(path) { return files.get(path); },
    async write(path, text) { files.set(path, text); },
    async writeWhole(path, text) { files.set(path, text); },
    async flush() {},
    async rename(from, to) {
      const text = files.get(from);
      if (text !== undefined) { files.set(to, text); files.delete(from); }
    },
    async remove(path) { files.delete(path); },
    watch() {},
  };
}

function makeHost(clock = createFakeClock()): Host {
  return {
    disk: memoryDisk(),
    local: memoryDisk(),
    clock,
    random: n => "a".repeat(n),
    async hash(text) { return String(text.length).padStart(20, "0"); },
  };
}

test("obsidian-sync module renders truthful settings line and updates live when other types is enabled", { tags: ["obsidian-sync.settings-status"] }, async () => {
  const clock = createFakeClock();
  const fake = createFakeObsidianSyncApp({
    allowTypes: ["image", "audio", "pdf", "video"],
  });
  const adapter = createObsidianSyncAdapter({ app: fake.app, clock });
  const orbit = await Orbit.open(
    makeHost(clock),
    [{ of: obsidianSyncModule, load: () => import("../../../src/modules/obsidian-sync/index.ts") }],
    {
      workspace: { kind: "solo", name: "TestVault" },
      services: [offer<ObsidianSyncAdapter>(obsidianSync, adapter)],
    },
  );

  try {
    let partLines: readonly Line[] = [];
    let entry: Item<PageData, Lines> | undefined;
    const stopItems = orbit.me.items(settingsParts, items => {
      entry = items.find(item => item.id === "obsidian-sync.state");
    });
    stopItems();
    assert.ok(entry);
    const draw = await entry.load();
    const stopLines = draw(orbit.me, next => { partLines = next; });

    const firstBefore: Line | undefined = partLines[0];
    assert.equal(firstBefore?.kind, "state");
    if (firstBefore?.kind === "state") {
      assert.equal(firstBefore.tone, "warn");
      assert.match(firstBefore.says?.en ?? "", /Sync all other types/);
      assert.match(firstBefore.says?.zh ?? "", /同步所有其他文件类型/);
      assert.equal(firstBefore.act && "by" in firstBefore.act ? firstBefore.act.by.id : null, "obsidian-sync.enable-other-types");
    }

    await assert.rejects(async () => { await orbit.me.call(enableObsidianSyncOtherTypes, {}); }, { code: "person-only" });

    await orbit.me.call(enableObsidianSyncOtherTypes, {}, { press: orbit.press() });
    const firstAfter: Line | undefined = partLines[0];
    assert.equal(firstAfter?.kind, "state");
    if (firstAfter?.kind === "state") {
      assert.equal(firstAfter.tone, "good");
      assert.equal(firstAfter.name.en, "Obsidian Sync is connected");
      assert.equal(firstAfter.name.zh, "Obsidian Sync 已连接");
    }

    let saves = 0;
    fake.instance.conflictAction = "merge";
    fake.instance.forceSaveData = () => { saves++; };
    fake.emit("status-change");
    assert.equal(partLines.at(-1)?.id, "obsidian-sync.conflict-copies");
    await assert.rejects(async () => { await orbit.me.call(enableConflictCopies, {}); }, { code: "person-only" });
    assert.equal(fake.instance.conflictAction, "merge");
    assert.equal(saves, 0);
    await orbit.me.call(enableConflictCopies, {}, { press: orbit.press() });
    assert.equal(fake.instance.conflictAction, "conflict");
    assert.equal(saves, 1);
    assert.equal(partLines.some(line => line.id === "obsidian-sync.conflict-copies"), false);
    fake.instance.filter.ignoreFolders = ["Orbit-Ob/log"];
    fake.instance.filter.allowTypes.clear();
    fake.emit("status-change");
    await orbit.me.call(enableObsidianSyncOtherTypes, {}, { press: orbit.press() });
    const excluded = partLines.slice()[0];
    assert.equal(excluded?.kind, "state");
    if (excluded?.kind === "state") {
      assert.equal(excluded.tone, "warn");
      assert.match(excluded.says?.en ?? "", /excludes.*task.*comment/);
      assert.match(excluded.says?.zh ?? "", /任务.*评论/);
    }
    await orbit.me.call(openObsidianSyncSettings, {});
    assert.equal(fake.openSettingsCount, 1);

    if (typeof stopLines === "function") stopLines();
  } finally {
    await orbit.close();
    adapter.dispose();
  }
  assert.equal(fake.listenerCount(), 0);
});

test("a quiet line for no Sync and for ordinary activity; only a repairable problem gets a warning", { tags: ["obsidian-sync.settings-status"] }, () => {
  const expected = [
    [{ vaultId: null }, "off"],
    [{ syncing: true }, "busy"],
    [{ initial: true }, "busy"],
    [{ pause: true }, "warn"],
  ] as const;
  for (const [options, tone] of expected) {
    const fake = createFakeObsidianSyncApp({ allowTypes: ["unsupported"], ...options });
    const sync = createObsidianSyncAdapter({ app: fake.app, clock: createFakeClock() });
    const lines = linesFromReport(sync.inspect());
    assert.equal(lines[0]?.kind, "state");
    if (lines[0]?.kind === "state") {
      assert.equal(lines[0].tone, tone);
      if ("vaultId" in options) assert.equal(lines[0].act && "by" in lines[0].act ? lines[0].act.by.id : null, "obsidian-sync.open-settings");
    }
    sync.dispose();
  }
});

test("native Sync reports only its own state when Git transport is switched on and off", { tags: ["obsidian-sync.settings-status"] }, async () => {
  const clock = createFakeClock();
  const fake = createFakeObsidianSyncApp({ enabled: true, vaultId: null });
  const adapter = createObsidianSyncAdapter({ app: fake.app, clock });
  const orbit = await Orbit.open(
    makeHost(clock),
    [
      { of: obsidianSyncModule, load: () => import("../../../src/modules/obsidian-sync/index.ts") },
      { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
      { of: syncModule, load: () => import("../../../src/modules/sync/index.ts") },
    ],
    {
      workspace: { kind: "solo", name: "TestVault" },
      services: [offer<ObsidianSyncAdapter>(obsidianSync, adapter)],
    },
  );
  try {
    let partLines: readonly Line[] = [];
    let entry: Item<PageData, Lines> | undefined;
    orbit.me.items(settingsParts, items => { entry = items.find(item => item.id === "obsidian-sync.state"); })();
    assert.ok(entry);
    const stop = (await entry.load())(orbit.me, next => { partLines = next; });
    const nativeState = () => {
      const line = partLines[0];
      assert.ok(line?.kind === "state");
      assert.equal(line.name.en, "Obsidian Sync is not set up");
      assert.doesNotMatch(line.says?.en ?? "", /Git|only on this device/);
      assert.doesNotMatch(line.says?.zh ?? "", /Git|只保存在/);
    };
    nativeState();
    for (const enabled of [true, false]) {
      await orbit.me.call(updateSettings, { set: { "sync.git": enabled }, for: "device" });
      nativeState();
    }
    stop?.();
  } finally {
    await orbit.close();
    adapter.dispose();
  }
});

test("obsidian-sync module shows not-set-up truthfully and refuses actions when borrowed APIs are missing", { tags: ["obsidian-sync.settings-status"] }, async () => {
  const clock = createFakeClock();
  const fake = createFakeObsidianSyncApp({ enabled: true, vaultId: null });
  fake.omitMember("syncOpenSettings");
  const adapter = createObsidianSyncAdapter({ app: fake.app, clock });
  const orbit = await Orbit.open(
    makeHost(clock),
    [{ of: obsidianSyncModule, load: () => import("../../../src/modules/obsidian-sync/index.ts") }],
    {
      workspace: { kind: "solo", name: "TestVault" },
      services: [offer<ObsidianSyncAdapter>(obsidianSync, adapter)],
    },
  );

  try {
    await assert.rejects(async () => { await orbit.me.call(openObsidianSyncSettings, {}); }, { code: "off" });
    await assert.rejects(async () => { await orbit.me.call(enableObsidianSyncOtherTypes, {}, { press: orbit.press() }); }, { code: "off" });
  } finally {
    await orbit.close();
    adapter.dispose();
  }
});
