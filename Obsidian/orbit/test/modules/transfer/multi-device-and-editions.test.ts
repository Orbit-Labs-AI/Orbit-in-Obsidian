import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { TargetSchemaCapabilities } from "../../../src/contracts/transfer.ts";
import {
  PERSONAL_LEGACY_PLUGINS, TEAM_LEGACY_PLUGINS, inspectTakeover, runHandback, runTakeover, suppressComeback,
} from "../../../src/modules/transfer/index.ts";
import { DeviceFolder } from "../../kit/transfer/delivery.ts";
import { readStore } from "../../../../orbit-testkit/old-stores/index.mjs";
import { FakeTransferHost, createFullTeamHost } from "./fake-host.ts";

const require = createRequire(import.meta.url);
const { applyCommunityPlugins } = require("../../../../orbit-sync/src/config-apply.js") as {
  applyCommunityPlugins: (
    app: unknown,
    list: readonly string[],
    opts: { self: string; settleMs?: number },
  ) => Promise<{ enabled: string[]; disabled: string[]; skipped: Array<{ id: string; reason: string }>; failed: unknown[] }>;
};

const ALL_READY: TargetSchemaCapabilities = {
  taskPassages: true,
  taskRepetition: true,
  projectFolders: true,
  projectRepositories: true,
  projectBranches: true,
};

function runGit(cwd: string, args: readonly string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Orbit Test",
      GIT_AUTHOR_EMAIL: "orbit-test@users.noreply.github.com",
      GIT_COMMITTER_NAME: "Orbit Test",
      GIT_COMMITTER_EMAIL: "orbit-test@users.noreply.github.com",
    },
  }).trim();
}

describe("transfer Q3: dev.23 peer interaction across all three community-plugins.json channels", { tags: ["transfer.plugin-takeover"] }, () => {
  it("Channel 1 (Orbit Sync team settings): proves real dev.23 applyCommunityPlugins disables 9 old plugins on Device B if Device A pushes stripped list", async () => {
    const enabledSet = new Set<string>(TEAM_LEGACY_PLUGINS);
    const loadedMap: Record<string, { _loaded: boolean }> = {};
    const manifests: Record<string, { id: string; version: string }> = {};
    for (const id of TEAM_LEGACY_PLUGINS) {
      loadedMap[id] = { _loaded: true };
      manifests[id] = { id, version: "0.0.9" };
    }

    const disabledCalls: string[] = [];
    const fakeDev23App = {
      plugins: {
        isEnabled: () => true,
        loadingPluginId: "",
        enabledPlugins: enabledSet,
        plugins: loadedMap,
        manifests,
        loadManifests: async () => {},
        disablePlugin: async (id: string) => {
          disabledCalls.push(id);
          delete loadedMap[id];
        },
        enablePlugin: async (id: string) => {
          if (!manifests[id]) return false;
          loadedMap[id] = { _loaded: true };
          return true;
        },
      },
    };

    // Real dev.23 Orbit Sync applies a maintainer-signed community-plugins.json containing only ["orbit"]
    const res = await applyCommunityPlugins(fakeDev23App, ["orbit"], { self: "orbit-sync", settleMs: 10 });

    assert.equal(res.disabled.length, 9, "dev.23 disables all 9 non-sync legacy plugins");
    assert.ok(!res.disabled.includes("orbit-sync"), "dev.23 Orbit Sync never disables itself (config-apply.js:129,137)");
    assert.ok(res.skipped.some(item => item.id === "orbit" && item.reason === "missing"), "dev.23 skips orbit as missing");
    assert.equal(Boolean(loadedMap["orbit-identity"]), false, "Device B lost orbit-identity!");
    assert.equal(Boolean(loadedMap["orbit-sync"]), true, "Device B is left with only orbit-sync running");
    assert.equal(disabledCalls.length, 9);
  });

  it("Channel 2 (Obsidian Sync active plugin list): proves DeviceFolder propagation & Device A comeback suppression", async () => {
    const hostA = createFullTeamHost({ schemaFields: ALL_READY });
    await runTakeover(hostA);

    const folderA = new DeviceFolder();
    const folderB = new DeviceFolder();
    const commPath = ".obsidian/community-plugins.json";
    folderA.write(commPath, Buffer.from(hostA.files.get(commPath)!));
    folderB.write(commPath, Buffer.from(JSON.stringify([...TEAM_LEGACY_PLUGINS])));

    // If Obsidian Sync carries community-plugins.json from A -> B while orbit is not installed on B:
    const deliveryAtoB = folderA.capture([commPath]).file(folderB, commPath);
    assert.equal(deliveryAtoB, "delivered");
    const listOnB = JSON.parse(Buffer.from(folderB.bytes(commPath)!).toString("utf8")) as string[];
    assert.ok(!listOnB.includes("orbit-identity"), "Obsidian Sync stripped legacy plugins on B");
    assert.ok(listOnB.includes("orbit"));

    // Conversely, if B restores legacy plugins and Obsidian Sync carries community-plugins.json from B -> A:
    folderB.write(commPath, Buffer.from(JSON.stringify([...TEAM_LEGACY_PLUGINS])));
    const deliveryBtoA = folderB.capture([commPath]).file(folderA, commPath);
    assert.equal(deliveryBtoA, "delivered");
    const listBackOnA = JSON.parse(Buffer.from(folderA.bytes(commPath)!).toString("utf8")) as string[];
    await hostA.writeCommunityPlugins(listBackOnA);
    for (const id of TEAM_LEGACY_PLUGINS) hostA.plugins.get(id)!.loaded = true;

    const suppressed = await suppressComeback(hostA);
    assert.equal(suppressed.suppressed.length, 10);
    assert.equal(suppressed.notified, true);
    const cleanedOnA = await hostA.readCommunityPlugins();
    assert.ok(cleanedOnA?.includes("orbit"));
    assert.ok(!cleanedOnA?.includes("orbit-sync"));
  });

  it("Channel 3 (Git tracking .obsidian/): keeping community-plugins.json unpushed protects Device B while suppressing Device B's list on Device A", async () => {
    const folderA = new DeviceFolder();
    const folderB = new DeviceFolder();
    const commPath = ".obsidian/community-plugins.json";
    const teamRecordPath = "Orbit/log/devA/act-1.jsonl";

    folderB.write(commPath, Buffer.from(JSON.stringify([...TEAM_LEGACY_PLUGINS])));
    folderA.write(commPath, Buffer.from(JSON.stringify(["orbit"])));
    folderA.write(teamRecordPath, Buffer.from('{"act":"a1"}\n'));

    // TE-02 Condition: Device A pushes Orbit/log/* WITHOUT pushing modified .obsidian/community-plugins.json
    const batch = folderA.capture([teamRecordPath]);
    assert.equal(batch.git(folderB), "delivered");

    const bComm = JSON.parse(Buffer.from(folderB.bytes(commPath)!).toString("utf8")) as string[];
    assert.deepEqual(bComm, [...TEAM_LEGACY_PLUGINS], "Device B's community-plugins.json is completely unharmed");
    assert.ok(folderB.bytes(teamRecordPath) !== null, "New Orbit record travels cleanly alongside legacy files");
  });
});

describe("transfer Q4: side-by-side for weeks on the same Git remote with a late-arriving device", { tags: ["transfer.plugin-takeover"] }, () => {
  it("runs a real bare Git remote with upgraded Device A, dev.23 Device B for a week, and late-arriving Device C with zero harm or loss", async () => {
    const root = mkdtempSync(join(tmpdir(), "orbit-q4-git-"));
    try {
      const bare = join(root, "remote.git");
      const devA = join(root, "devA");
      const devB = join(root, "devB");
      const devC = join(root, "devC");
      mkdirSync(bare);
      runGit(bare, ["init", "--bare", "-b", "main"]);

      // Initial dev.23 team repo pushed from devB
      runGit(root, ["clone", bare, devB]);
      mkdirSync(join(devB, ".obsidian"), { recursive: true });
      mkdirSync(join(devB, "Collaboration", "log", "events", "2026-09"), { recursive: true });
      mkdirSync(join(devB, "Tools", "obsidian"), { recursive: true });
      writeFileSync(join(devB, ".obsidian", "community-plugins.json"), JSON.stringify([...TEAM_LEGACY_PLUGINS], null, 2));
      writeFileSync(join(devB, "Tools", "obsidian", "sync.json"), JSON.stringify({ schema: 1, maintainers: ["linwei"], plugins: {} }, null, 2));
      writeFileSync(join(devB, "Collaboration", "log", "events", "2026-09", "day0.json"), JSON.stringify({ id: "ev-0", text: "Day 0 team task" }));
      runGit(devB, ["add", "."]);
      runGit(devB, ["commit", "-m", "dev.23 initial team vault"]);
      runGit(devB, ["push", "-u", "origin", "main"]);

      // Clone devA (goes first on day 1) and devC (stays offline until day 8)
      runGit(root, ["clone", bare, devA]);
      runGit(root, ["clone", bare, devC]);

      // Day 1: Device A takes over locally, keeps .obsidian/community-plugins.json unpushed, writes new Orbit log
      writeFileSync(join(devA, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit"], null, 2));
      mkdirSync(join(devA, "Orbit", "log", "devA"), { recursive: true });
      writeFileSync(join(devA, "Orbit", "log", "devA", "day1.jsonl"), '{"act":"day1","title":"New dev.24 task"}\n');
      runGit(devA, ["add", "Orbit/"]);
      runGit(devA, ["commit", "-m", "orbit: day 1 record (community-plugins.json kept local)"]);
      runGit(devA, ["push", "origin", "main"]);

      // Days 2..7: Device B stays on dev.23, pulls daily, keeps writing legacy Collaboration records
      runGit(devB, ["pull", "--rebase", "origin", "main"]);
      const bPluginsDay2 = JSON.parse(readFileSync(join(devB, ".obsidian", "community-plugins.json"), "utf8")) as string[];
      assert.deepEqual(bPluginsDay2, [...TEAM_LEGACY_PLUGINS], "Device B still has all 10 dev.23 plugins intact");
      for (let day = 2; day <= 7; day++) {
        writeFileSync(
          join(devB, "Collaboration", "log", "events", "2026-09", `day${day}.json`),
          JSON.stringify({ id: `ev-${day}`, text: `Day ${day} dev.23 update` }),
        );
        runGit(devB, ["add", "Collaboration/"]);
        runGit(devB, ["commit", "-m", `dev.23 day ${day} work`]);
        runGit(devB, ["push", "origin", "main"]);
      }

      // Day 7: Device A pulls all 6 days of dev.23 work cleanly (preserving local community-plugins.json)
      runGit(devA, ["stash", "push", "--", ".obsidian/community-plugins.json"]);
      runGit(devA, ["pull", "--rebase", "origin", "main"]);
      runGit(devA, ["stash", "pop"]);
      const aDay7Legacy = JSON.parse(readFileSync(join(devA, "Collaboration", "log", "events", "2026-09", "day7.json"), "utf8")) as { id: string };
      assert.equal(aDay7Legacy.id, "ev-7");
      const aLocalPlugins = JSON.parse(readFileSync(join(devA, ".obsidian", "community-plugins.json"), "utf8")) as string[];
      assert.deepEqual(aLocalPlugins, ["orbit"]);

      // Day 8: Device C comes back a week later, pulls everything without conflict, sees all dev.23 + dev.24 records intact
      runGit(devC, ["pull", "--rebase", "origin", "main"]);
      const cPlugins = JSON.parse(readFileSync(join(devC, ".obsidian", "community-plugins.json"), "utf8")) as string[];
      assert.deepEqual(cPlugins, [...TEAM_LEGACY_PLUGINS]);
      assert.equal(JSON.parse(readFileSync(join(devC, "Collaboration", "log", "events", "2026-09", "day7.json"), "utf8")).id, "ev-7");
      assert.ok(readFileSync(join(devC, "Orbit", "log", "devA", "day1.jsonl"), "utf8").includes("New dev.24 task"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("transfer Q7: Personal edition, mixed vault (both editions), and partial Team subset", { tags: ["transfer.plugin-takeover"] }, () => {
  it("takes over and hands back all 8 Personal 0.0.12 plugins using the real personal-0.0.12-device-overlay store", async () => {
    const bundle = readStore("personal-0.0.12-device-overlay");
    const files: Record<string, string> = {};
    for (const [path, buf] of bundle.files.entries()) files[path] = buf.toString("utf8");
    files[".obsidian/hotkeys.json"] = JSON.stringify({
      "orbit-personal:show-history": [{ modifiers: ["Mod", "Shift"], key: "h" }],
      "orbit-split-explorer:show-history": [{ modifiers: ["Alt"], key: "h" }],
      "orbit-pdf:export": [{ modifiers: ["Mod", "Shift"], key: "p" }],
      "orbit-personal:comment-selection": [],
    }, null, 2);

    const ls: Record<string, string> = {};
    for (const [k, v] of Object.entries(bundle.localStorage)) {
      ls[k] = typeof v === "string" ? v : JSON.stringify(v);
    }

    const host = new FakeTransferHost({
      workspaceKind: "solo",
      plugins: [
        ...PERSONAL_LEGACY_PLUGINS.map(id => ({ id, version: "0.0.12", enabled: true, loaded: true })),
        { id: "orbit", version: "0.1.0-dev.24", enabled: true, loaded: true },
      ],
      communityPlugins: [...PERSONAL_LEGACY_PLUGINS, "orbit"],
      files,
      localStorage: ls,
      schemaFields: ALL_READY,
    });

    const before = await inspectTakeover(host);
    assert.equal(before.edition, "personal");
    assert.equal(before.detection.installed.length, 8);
    assert.ok(before.surface.localStorage["orbit-projects-publications"], "Personal deleted-publication recovery cache must be captured");

    const taken = await runTakeover(host);
    assert.equal(taken.ok, true);
    assert.equal(taken.disabledPlugins.length, 8);
    assert.equal(taken.untranslatableHotkeys, 1, "orbit-split-explorer:show-history must be named as untranslatable");

    const hk = JSON.parse(host.files.get(".obsidian/hotkeys.json")!) as Record<string, unknown>;
    assert.deepEqual(hk["orbit:history.open"], [{ modifiers: ["Mod", "Shift"], key: "h" }]);
    assert.deepEqual(hk["orbit:export.open"], [{ modifiers: ["Mod", "Shift"], key: "p" }]);
    assert.deepEqual(hk["orbit:comment.open-new"], []);

    const back = await runHandback(host);
    assert.equal(back.ok, true);
    assert.equal(back.restoredPlugins.length, 8);
    assert.equal(back.restoredPlugins[0], "orbit-personal", "orbit-personal boots first on Personal handback");
  });

  it("handles a vault that once had BOTH Team and Personal plugins installed", async () => {
    const bothIds = [...new Set([...TEAM_LEGACY_PLUGINS, ...PERSONAL_LEGACY_PLUGINS])];
    const host = new FakeTransferHost({
      workspaceKind: "team",
      plugins: [
        ...bothIds.map(id => ({ id, version: "0.0.9", enabled: true, loaded: true })),
        { id: "orbit", version: "0.1.0-dev.24", enabled: true, loaded: true },
      ],
      communityPlugins: [...bothIds, "orbit"],
      files: {
        "Tools/obsidian/sync.json": JSON.stringify({ schema: 1, maintainers: ["linwei"], plugins: {} }),
        ".obsidian/plugins/orbit-sync/manifest.json": JSON.stringify({ id: "orbit-sync", version: "0.0.9" }),
      },
      schemaFields: ALL_READY,
    });

    const inspected = await inspectTakeover(host);
    assert.equal(inspected.edition, "mixed");
    assert.equal(inspected.detection.installed.length, 12);

    const taken = await runTakeover(host);
    assert.equal(taken.ok, true);
    assert.equal(taken.disabledPlugins.length, 12);
    assert.deepEqual(host.syncOverlaps, []);
    const disableEvents = host.trace.filter(e => e.startsWith("disable:"));
    assert.ok(disableEvents.indexOf("disable:orbit-identity") < disableEvents.indexOf("disable:orbit-sync"));
    assert.ok(disableEvents.indexOf("disable:orbit-personal") < disableEvents.indexOf("disable:orbit-sync"));

    const back = await runHandback(host);
    assert.equal(back.ok, true);
    assert.equal(back.restoredPlugins.length, 12);
  });

  it("handles a partial Team device that lacks some of the ten plugins without failing on missing ones", async () => {
    const subset = ["orbit-identity", "orbit-board", "orbit-sync", "orbit-diagrams"] as const;
    const host = new FakeTransferHost({
      workspaceKind: "team",
      plugins: [
        ...subset.map(id => ({ id, version: "0.0.9", enabled: true, loaded: true })),
        { id: "orbit", version: "0.1.0-dev.24", enabled: true, loaded: true },
      ],
      communityPlugins: [...subset, "orbit"],
      files: {
        "Tools/obsidian/sync.json": JSON.stringify({ schema: 1, maintainers: ["linwei"], plugins: {} }),
        ".obsidian/plugins/orbit-sync/manifest.json": JSON.stringify({ id: "orbit-sync", version: "0.0.9" }),
      },
      schemaFields: ALL_READY,
    });

    const inspected = await inspectTakeover(host);
    assert.equal(inspected.edition, "team");
    assert.equal(inspected.detection.installed.length, 4);
    assert.equal(inspected.detection.missingFromTeamSuite.length, 6);

    const taken = await runTakeover(host);
    assert.equal(taken.ok, true);
    assert.equal(taken.disabledPlugins.length, 4);

    const back = await runHandback(host);
    assert.equal(back.ok, true);
    assert.deepEqual(back.restoredPlugins, ["orbit-identity", "orbit-sync", "orbit-board", "orbit-diagrams"]);
  });
});
