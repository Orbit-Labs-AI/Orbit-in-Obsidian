import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TakeoverPhase, TargetSchemaCapabilities } from "../../../src/contracts/transfer.ts";
import { handback, inspect, recover, takeover, transferHost, transferModule, transferState } from "../../../src/contracts/transfer.ts";
import { offer, Orbit } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import transferImpl, {
  CARRYOVER_SURFACE_TABLE, CURRENT_NOON_CAPABILITIES, LEGACY_FRONTMATTER_PROPERTIES,
  TakeoverStepFault, inspectTakeover, readJournal, recoverTakeover, runHandback, runTakeover,
  suppressComeback, TEAM_MANAGED_FILES,
} from "../../../src/modules/transfer/index.ts";
import { readStore } from "../../../../orbit-testkit/old-stores/index.mjs";
import { FakeTransferHost, createFullTeamHost } from "./fake-host.ts";

const ALL_READY: TargetSchemaCapabilities = {
  taskPassages: true,
  taskRepetition: true,
  projectFolders: true,
  projectRepositories: true,
  projectBranches: true,
};

describe("transfer Q1: one-device Team takeover order, drain, surface, and comeback suppression", { tags: ["transfer.plugin-takeover"] }, () => {
  it("disables consumers first, orbit-identity before orbit-sync, suppresses obsidian-git timer restore, and never overlaps sync", async () => {
    const host = createFullTeamHost({ schemaFields: ALL_READY });
    const res = await runTakeover(host);

    assert.equal(res.ok, true);
    assert.equal(res.phase, "taken-over");
    assert.deepEqual(host.syncOverlaps, []);

    const disableEvents = host.trace.filter(entry => entry.startsWith("disable:"));
    const idxIdentity = disableEvents.indexOf("disable:orbit-identity");
    const idxSync = disableEvents.indexOf("disable:orbit-sync");
    const idxBoard = disableEvents.indexOf("disable:orbit-board");
    const idxNotify = disableEvents.indexOf("disable:orbit-notify");
    assert.ok(idxBoard >= 0 && idxBoard < idxIdentity);
    assert.ok(idxNotify >= 0 && idxNotify < idxIdentity);
    assert.ok(idxIdentity >= 0 && idxIdentity < idxSync, "orbit-identity MUST be disabled before orbit-sync");
    assert.equal(idxSync, disableEvents.length - 1, "orbit-sync MUST be disabled strictly last");

    assert.ok(!host.trace.includes("side-effect:identity-bootstrapSync-reenabled-orbit-sync"));
    assert.equal(host.trace.indexOf("newSync:on") > host.trace.indexOf("disable:orbit-sync"), true);

    const gitData = JSON.parse(host.files.get(".obsidian/plugins/obsidian-git/data.json")!) as Record<string, unknown>;
    assert.equal(gitData.autoSaveInterval, 0, "obsidian-git autoSaveInterval must stay suppressed after orbit-sync unload");
    assert.equal(gitData.autoPullOnBoot, false);

    assert.ok(host.files.has(".obsidian/plugins/orbit-identity/data.json"), "legacy plugin data must never be deleted");
    assert.ok(host.files.has(".obsidian/plugins/orbit-sync/device.json"));
    assert.ok(host.files.has("Tools/obsidian/registries.json"));
  });

  it("refuses takeover cleanly without disabling any plugin if unsaved work or an active sync hold remains after flush", async () => {
    const host = createFullTeamHost({ schemaFields: ALL_READY });
    host.plugins.get("orbit-decisions")!.busy = true;
    host.plugins.get("orbit-decisions")!.busyReasons = ["unsaved-vote"];
    host.plugins.get("orbit-sync")!.activeHolds = ["commit-hold"];

    const res = await runTakeover(host);
    assert.equal(res.ok, false);
    assert.equal(res.refused, "busy");
    assert.equal(host.trace.some(entry => entry.startsWith("disable:")), false);
    assert.equal(host.isNewSyncActive(), false);
    assert.equal(host.plugins.get("orbit-sync")!.loaded, true);
  });

  it("drains flushable work (board layouts and sync pause) before disabling", async () => {
    const host = createFullTeamHost({ schemaFields: ALL_READY });
    host.plugins.get("orbit-board")!.busy = true;
    host.plugins.get("orbit-board")!.clearBusyOnFlush = true;
    host.plugins.get("orbit-sync")!.syncRunning = true;
    host.plugins.get("orbit-sync")!.clearBusyOnFlush = true;

    const res = await runTakeover(host);
    assert.equal(res.ok, true);
    assert.ok(host.trace.includes("flush:orbit-board"));
    assert.ok(host.trace.includes("flush:orbit-sync"));
    assert.equal(host.plugins.get("orbit-sync")!.paused, true);
  });

  it("suppresses returning legacy plugins without nagging repeatedly, and stops suppressing after handback", async () => {
    const host = createFullTeamHost({ schemaFields: ALL_READY });
    await runTakeover(host);

    // Simulate legacy plugins returning via Obsidian Sync or Git pull of community-plugins.json
    host.plugins.get("orbit-identity")!.enabled = true;
    host.plugins.get("orbit-identity")!.loaded = true;
    host.plugins.get("orbit-sync")!.enabled = true;
    host.plugins.get("orbit-sync")!.loaded = true;

    const wave1 = await suppressComeback(host);
    assert.deepEqual(wave1.suppressed, ["orbit-identity", "orbit-sync"]);
    assert.equal(wave1.notified, true);
    assert.equal(host.notices.length, 1);

    // Exact same plugins return again -> suppressed silently, no repeat notice!
    host.plugins.get("orbit-identity")!.enabled = true;
    host.plugins.get("orbit-identity")!.loaded = true;
    host.plugins.get("orbit-sync")!.enabled = true;
    host.plugins.get("orbit-sync")!.loaded = true;

    const wave2 = await suppressComeback(host);
    assert.deepEqual(wave2.suppressed, ["orbit-identity", "orbit-sync"]);
    assert.equal(wave2.notified, false);
    assert.equal(host.notices.length, 1);

    // After explicit handback, Orbit never suppresses legacy plugins again
    await runHandback(host);
    const afterHandback = await suppressComeback(host);
    assert.deepEqual(afterHandback.suppressed, []);
    assert.equal(host.plugins.get("orbit-identity")!.enabled, true);
    assert.equal(host.plugins.get("orbit-sync")!.enabled, true);
  });

  it("captures every surface.md:43-56 item from the real team-dev23-device-overlay store without losing or deleting anything", async () => {
    const bundle = readStore("team-dev23-device-overlay") as { readonly files: ReadonlyMap<string, Buffer>; readonly localStorage?: Readonly<Record<string, unknown>> };
    const files: Record<string, string> = {};
    for (const [path, buffer] of bundle.files.entries()) {
      files[path] = buffer.toString("utf8");
    }
    const ls: Record<string, string> = {};
    for (const [key, value] of Object.entries(bundle.localStorage ?? {})) {
      ls[key] = typeof value === "string" ? value : JSON.stringify(value);
    }

    const host = createFullTeamHost({ files, localStorage: ls, schemaFields: ALL_READY });
    const report = await inspectTakeover(host);

    for (const managed of TEAM_MANAGED_FILES) {
      assert.ok(report.surface.teamManagedPresent.includes(managed), `Missing managed file ${managed}`);
    }
    assert.ok(report.surface.syncDeviceFiles.local !== null, "must capture orbit-sync/local.json");
    assert.ok(report.surface.syncDeviceFiles.device !== null, "must capture orbit-sync/device.json");
    assert.ok(report.surface.syncDeviceFiles.configState !== null, "must capture orbit-sync/config-state.json");
    assert.ok(report.surface.localStorage["orbit-lifecycle-retries"], "must capture orbit-lifecycle-retries");
    assert.ok(report.surface.localStorage["orbit-sync-team-layout"], "must capture orbit-sync-team-layout");
    assert.ok(report.surface.localStorage["orbit-sync-workspace-applied"], "must capture orbit-sync-workspace-applied");
    assert.ok(report.surface.localStorage["orbit-projects-last-login"], "must capture orbit-projects-last-login");
    assert.ok(report.surface.localStorage["orbit-decisions-drafts:linwei"], "must capture decision drafts");
    assert.ok(report.surface.obsidianGit.gitPath, "must capture custom git binary path");
    assert.ok(CARRYOVER_SURFACE_TABLE.length >= 16);
    assert.ok(LEGACY_FRONTMATTER_PROPERTIES.includes("orbit_folder_token"));
    assert.ok(LEGACY_FRONTMATTER_PROPERTIES.includes("orbit_document_id"));
  });
});

describe("transfer Q2: crash and failure recovery at every step boundary", { tags: ["transfer.handoff-journal"] }, () => {
  const STEPS: readonly TakeoverPhase[] = [
    "preflight", "snapshot", "quiesce", "disable-consumers", "disable-identity",
    "disable-sync", "carry-settings", "carry-hotkeys", "carry-state", "migrate-records", "commit-complete",
  ];

  for (const step of STEPS) {
    it(`recovers cleanly by resume after a crash right after ${step} with zero sync overlap`, async () => {
      const host = createFullTeamHost({ schemaFields: ALL_READY });
      await assert.rejects(
        () => runTakeover(host, { fault: { failAfterStep: step } }),
        (err: unknown) => err instanceof TakeoverStepFault && err.step === step,
      );

      assert.deepEqual(host.syncOverlaps, [], `Sync overlap happened before/at crash ${step}`);
      const journal = await readJournal(host);
      assert.ok(journal !== null, `Journal must exist on disk after ${step}`);

      // Before disable-sync finishes, old sync is still enabled and new sync is off.
      // After disable-sync finishes, old sync is off and new sync is on.
      const oldSyncEnabled = host.plugins.get("orbit-sync")!.enabled;
      const newSyncActive = host.isNewSyncActive();
      assert.equal(oldSyncEnabled && newSyncActive, false, "Never both syncs active");
      assert.equal(oldSyncEnabled || newSyncActive, true, "Never neither sync active after crash");

      const recovered = await recoverTakeover(host, { mode: "resume" });
      assert.equal(recovered.action, "resumed");
      assert.equal(recovered.phase, "taken-over");
      assert.deepEqual(host.syncOverlaps, []);
      assert.equal(host.isNewSyncActive(), true);
      assert.equal(host.plugins.get("orbit-sync")!.enabled, false);
    });

    it(`rolls back safely when Orbit fails to start after a crash at ${step}, restoring old plugins and preserving later third-party hotkey edits`, async () => {
      const host = createFullTeamHost({ schemaFields: ALL_READY });
      await assert.rejects(
        () => runTakeover(host, { fault: { failAfterStep: step } }),
        TakeoverStepFault,
      );

      // Simulate a user or external tool adding a third-party hotkey before rollback runs
      const hkPath = ".obsidian/hotkeys.json";
      const currentHk = JSON.parse(host.files.get(hkPath)!) as Record<string, unknown>;
      currentHk["unrelated-plugin:do-thing"] = [{ modifiers: ["Ctrl"], key: "y" }];
      host.files.set(hkPath, JSON.stringify(currentHk, null, 2));

      const rolled = await recoverTakeover(host, { mode: "rollback" });
      assert.equal(rolled.action, "rolled-back");
      assert.equal(rolled.phase, "rolled-back");
      assert.deepEqual(host.syncOverlaps, []);
      assert.equal(host.isNewSyncActive(), false);
      assert.equal(host.plugins.get("orbit-identity")!.enabled, true);
      assert.equal(host.plugins.get("orbit-sync")!.enabled, true);
      assert.equal(host.plugins.get("orbit-board")!.enabled, true);

      const hkAfter = JSON.parse(host.files.get(hkPath)!) as Record<string, unknown>;
      assert.ok(hkAfter["orbit-board:open-board"], "legacy hotkey must be restored");
      assert.ok(hkAfter["unrelated-plugin:do-thing"], "post-crash third-party hotkey must never be clobbered");
      assert.equal(host.notices.length >= 1, true);
    });
  }
});

describe("transfer Q5: clean handback even after a week of changes", { tags: ["transfer.plugin-takeover"] }, () => {
  it("restores all legacy plugins in boot order, preserves third-party plugins and hotkeys changed during the week, and stops new sync first", async () => {
    const host = createFullTeamHost({ schemaFields: ALL_READY });
    await runTakeover(host);

    // Simulate a week of using Orbit: user installs dataview, disables templater, edits orbit:board.open, adds dataview hotkey
    host.plugins.set("dataview", { id: "dataview", version: "0.5.68", enabled: true, loaded: true });
    host.plugins.get("templater-obsidian")!.enabled = false;
    host.plugins.get("templater-obsidian")!.loaded = false;
    await host.writeCommunityPlugins(["obsidian-git", "dataview", "orbit"]);

    const hk = JSON.parse(host.files.get(".obsidian/hotkeys.json")!) as Record<string, unknown>;
    hk["orbit:board.open"] = [{ modifiers: ["Mod", "Alt"], key: "b" }];
    hk["dataview:refresh"] = [{ modifiers: ["Ctrl"], key: "d" }];
    host.files.set(".obsidian/hotkeys.json", JSON.stringify(hk, null, 2));

    host.trace.length = 0;
    const back = await runHandback(host);

    assert.equal(back.ok, true);
    assert.deepEqual(host.syncOverlaps, []);
    assert.equal(host.isNewSyncActive(), false);

    // Boot order: newSync:off BEFORE enable:orbit-identity BEFORE enable:orbit-sync BEFORE consumers
    const idxSyncOff = host.trace.indexOf("newSync:off");
    const idxIdOn = host.trace.indexOf("enable:orbit-identity");
    const idxSyncOn = host.trace.indexOf("enable:orbit-sync");
    const idxBoardOn = host.trace.indexOf("enable:orbit-board");
    assert.ok(idxSyncOff >= 0 && idxSyncOff < idxIdOn);
    assert.ok(idxIdOn < idxSyncOn && idxSyncOn < idxBoardOn);

    const comm = await host.readCommunityPlugins();
    assert.ok(comm?.includes("orbit-identity"));
    assert.ok(comm?.includes("orbit-sync"));
    assert.ok(comm?.includes("dataview"), "third-party plugin enabled during week stays enabled");
    assert.ok(!comm?.includes("templater-obsidian"), "third-party plugin disabled during week stays disabled");
    assert.ok(!comm?.includes("orbit"), "orbit removed on handback");

    const hkAfter = JSON.parse(host.files.get(".obsidian/hotkeys.json")!) as Record<string, unknown>;
    assert.deepEqual(hkAfter["orbit-board:open-board"], [{ modifiers: ["Mod", "Alt"], key: "b" }]);
    assert.deepEqual(hkAfter["orbit-comments:comment-selection"], []);
    assert.deepEqual(hkAfter["dataview:refresh"], [{ modifiers: ["Ctrl"], key: "d" }]);
    assert.equal(hkAfter["orbit:board.open"], undefined);
  });
});

describe("transfer #3475 readiness gate, 0.0.1 preflight, and kernel module integration", {
  tags: ["transfer.plugin-takeover", "transfer.legacy-personal-preflight", "transfer.handoff-journal"],
}, () => {
  it("withholds full takeover offer until the 5 task/project fields exist, and makes second reading idempotent", async () => {
    let calls = 0;
    const host = createFullTeamHost({
      schemaFields: CURRENT_NOON_CAPABILITIES,
      migrateRecords: async input => {
        calls++;
        if (input.missingFields.length > 0) {
          return { status: "partial", keys: ["task:1", "project:1"], added: ["task:1", "project:1"], pendingFields: [...input.missingFields], warnings: [] };
        }
        return { status: "done", keys: ["task:1", "project:1"], added: ["project:1.repo"], pendingFields: [], warnings: [] };
      },
    });

    const preview = await inspectTakeover(host);
    assert.equal(preview.readiness.offered, false);
    assert.deepEqual(preview.readiness.missingIds, [
      "task.passages", "task.repetition", "project.folders", "project.repositories", "project.branches",
    ]);

    const refused = await runTakeover(host);
    assert.equal(refused.ok, false);
    assert.equal(refused.refused, "not-ready");

    const partial = await runTakeover(host, { allowPartial: true });
    assert.equal(partial.ok, true);
    assert.equal(partial.storeStatus, "partial", "store MUST NOT count as done while fields are missing");
    assert.deepEqual(partial.recordMigration.keys, ["project:1", "task:1"]);

    // Later, the 5 fields land and takeover/migration runs a second time -> same keys, adds only missing!
    host.schemaFields = ALL_READY;
    const second = await runTakeover(host);
    assert.equal(second.ok, true);
    assert.equal(second.storeStatus, "done");
    assert.deepEqual(second.recordMigration.keys, ["project:1", "task:1"]);
    assert.deepEqual(second.recordMigration.added, ["project:1.repo"]);
    assert.equal(calls, 2);
  });

  it("blocks unsupported 0.0.1 Personal vaults during preflight without mutating any file", async () => {
    const host = new FakeTransferHost({
      workspaceKind: "solo",
      plugins: [{ id: "orbit-personal", version: "0.0.1", enabled: true, loaded: true }],
      files: { "Orbit/store-v1.json": "{}" },
      schemaFields: ALL_READY,
    });

    const preview = await inspectTakeover(host);
    assert.equal(preview.detection.preflightBlocked, true);
    const res = await runTakeover(host);
    assert.equal(res.ok, false);
    assert.equal(res.refused, "unsupported");
    assert.equal(host.trace.length, 0);
  });

  it("works end-to-end through the Orbit kernel operations (inspect, takeover, handback, recover)", async () => {
    const host = createFullTeamHost({ schemaFields: ALL_READY });
    const world = new World(24);
    const modules = [{ of: transferModule, load: async () => ({ default: transferImpl }) }];
    const device = new Device(world, modules, "linwei");
    const orbit = await world.finish(Orbit.open(device.host(), modules, {
      workspace: { kind: "team", name: "Synthetic Team" },
      person: "linwei",
      language: "en",
      services: [offer(transferHost, host)],
    }));
    try {
      await world.finish(orbit.still());
      const before = (await world.finish(orbit.me.call(inspect, {}))).out;
      assert.equal(before.edition, "team");
      assert.equal(before.offered, true);
      assert.equal(before.enabledLegacy.length, 10);

      const taken = (await world.finish(orbit.me.call(takeover, {}, { press: orbit.press() }))).out;
      assert.equal(taken.ok, true);
      assert.equal(taken.phase, "taken-over");
      assert.equal(taken.disabledPlugins.length, 10);

      await world.finish(orbit.still());
      const stored = orbit.store.table(transferState).get("here");
      assert.equal(stored?.phase, "taken-over");

      const back = (await world.finish(orbit.me.call(handback, { keepOrbitEnabled: true }, { press: orbit.press() }))).out;
      assert.equal(back.ok, true);
      assert.equal(back.restoredPlugins.length, 10);

      const rec = (await world.finish(orbit.me.call(recover, {}, { press: orbit.press() }))).out;
      assert.equal(rec.action, "none");
    } finally {
      await world.finish(orbit.close());
    }
  });

  it("verifies plugins after handback wait, keeps journal open and notifies if any plugin failed to stay loaded", async () => {
    const host = createFullTeamHost({ schemaFields: ALL_READY });
    await runTakeover(host);
    host.wait = async () => {
      host.plugins.get("orbit-board")!.loaded = false;
      host.plugins.get("orbit-decisions")!.loaded = false;
    };
    const res = await runHandback(host);
    assert.equal(res.ok, false);
    const journal = await readJournal(host);
    assert.equal(journal?.phase, "handback-in-progress");
    assert.ok(host.notices.some(n => n.message.en.includes("orbit-board") && n.message.en.includes("orbit-decisions")));
  });

  it("refuses resume when no carrier is running and leaves vault untouched", async () => {
    const host = createFullTeamHost({ schemaFields: ALL_READY });
    await assert.rejects(() => runTakeover(host, { fault: { failAfterStep: "preflight" } }), TakeoverStepFault);
    host.setCarrierAvailable(false);
    const filesBefore = new Map(host.files);
    const res = await recoverTakeover(host, { mode: "resume" });
    assert.equal(res.action, "none");
    assert.equal(res.phase, "preflight");
    assert.deepEqual(host.files, filesBefore);
  });

  it("declares imports:true and passes confirmed turn to migrateRecords while startup stops before records", async () => {
    assert.equal(takeover.imports, true);
    assert.equal(takeover.agent, "never");
    assert.equal(recover.imports, true);
    assert.equal(recover.agent, "never");

    const seenTurns: unknown[] = [];
    const host = createFullTeamHost({
      schemaFields: ALL_READY,
      migrateRecords: async (_input, turn) => {
        seenTurns.push(turn);
        return { status: "done", keys: ["task:1"], added: ["task:1"], pendingFields: [], warnings: [] };
      },
    });
    await assert.rejects(() => runTakeover(host, { fault: { failAfterStep: "carry-hotkeys" } }), TakeoverStepFault);

    const startup = await recoverTakeover(host, { mode: "resume", stopBeforeRecords: true });
    assert.equal(startup.action, "none");
    assert.equal(startup.phase, "carry-state");
    assert.equal(seenTurns.length, 0);

    const world = new World(24);
    const modules = [{ of: transferModule, load: async () => ({ default: transferImpl }) }];
    const device = new Device(world, modules, "linwei");
    const orbit = await world.finish(Orbit.open(device.host(), modules, {
      workspace: { kind: "team", name: "Synthetic Team" },
      person: "linwei",
      language: "en",
      services: [offer(transferHost, host)],
    }));
    try {
      await world.finish(orbit.still());
      const resumed = (await world.finish(orbit.me.call(recover, { mode: "resume" }, { press: orbit.press() }))).out;
      assert.equal(resumed.action, "resumed");
      assert.equal(resumed.phase, "taken-over");
      assert.equal(seenTurns.length, 1);
      assert.ok(seenTurns[0] && typeof (seenTurns[0] as { call?: unknown }).call === "function");
    } finally {
      await world.finish(orbit.close());
    }
  });

  it("keeps requested rollback wording calm instead of announcing a failure of Orbit", async () => {
    const host = createFullTeamHost({ schemaFields: ALL_READY });
    await assert.rejects(() => runTakeover(host, { fault: { failAfterStep: "carry-state" } }), TakeoverStepFault);
    const rolled = await recoverTakeover(host, { mode: "rollback" });
    assert.equal(rolled.action, "rolled-back");
    assert.ok(host.notices.some(n => !/fail/i.test(n.message.en) && /as requested/i.test(n.message.en)));
  });

  it("marks carryover rows honestly: copied without reader vs readable frontmatter", () => {
    const frontmatter = CARRYOVER_SURFACE_TABLE.find(r => r.id === "frontmatter.legacy-properties");
    assert.equal(frontmatter?.reader, "document");
    const copied = CARRYOVER_SURFACE_TABLE.filter(r => r.target.startsWith("transfer.carryover."));
    assert.ok(copied.length > 0 && copied.every(r => r.reader === null));
  });
});
