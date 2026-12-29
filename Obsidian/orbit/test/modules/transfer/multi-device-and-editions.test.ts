import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { TEAM_LEGACY_PLUGINS, isLegacyPluginId } from "../../../src/modules/transfer/plugins.ts";
import { DeviceFolder } from "../../kit/transfer/delivery.ts";

const require = createRequire(import.meta.url);
const { applyCommunityPlugins } = require("../../../../orbit-sync/src/config-apply.js") as {
  applyCommunityPlugins: (
    app: unknown,
    list: readonly string[],
    opts: { self: string; settleMs?: number },
  ) => Promise<{ enabled: string[]; disabled: string[]; skipped: Array<{ id: string; reason: string }>; failed: unknown[] }>;
};

function runGit(cwd: string, args: readonly string[]): string {
  return execFileSync("git", ["-c", "maintenance.auto=false", "-c", "gc.auto=0", ...args], {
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

    const res = await applyCommunityPlugins(fakeDev23App, ["orbit"], { self: "orbit-sync", settleMs: 10 });

    assert.equal(res.disabled.length, 9, "dev.23 disables all 9 non-sync legacy plugins");
    assert.ok(!res.disabled.includes("orbit-sync"), "dev.23 Orbit Sync never disables itself (config-apply.js:129,137)");
    assert.ok(res.skipped.some(item => item.id === "orbit" && item.reason === "missing"), "dev.23 skips orbit as missing");
    assert.equal(Boolean(loadedMap["orbit-identity"]), false, "Device B lost orbit-identity!");
    assert.equal(Boolean(loadedMap["orbit-sync"]), true, "Device B is left with only orbit-sync running");
    assert.equal(disabledCalls.length, 9);
  });

  it("Channel 2: propagating the plugin list either strands a peer or makes Orbit sleep", () => {
    const folderA = new DeviceFolder();
    const folderB = new DeviceFolder();
    const commPath = ".obsidian/community-plugins.json";
    folderA.write(commPath, Buffer.from(JSON.stringify(["orbit"])));
    folderB.write(commPath, Buffer.from(JSON.stringify([...TEAM_LEGACY_PLUGINS])));

    const deliveryAtoB = folderA.capture([commPath]).file(folderB, commPath);
    assert.equal(deliveryAtoB, "delivered");
    const listOnB = JSON.parse(Buffer.from(folderB.bytes(commPath)!).toString("utf8")) as string[];
    assert.ok(!listOnB.includes("orbit-identity"), "Obsidian Sync stripped legacy plugins on B");
    assert.ok(listOnB.includes("orbit"));

    folderB.write(commPath, Buffer.from(JSON.stringify([...TEAM_LEGACY_PLUGINS])));
    const deliveryBtoA = folderB.capture([commPath]).file(folderA, commPath);
    assert.equal(deliveryBtoA, "delivered");
    const listBackOnA = JSON.parse(Buffer.from(folderA.bytes(commPath)!).toString("utf8")) as string[];
    assert.ok(listBackOnA.some(isLegacyPluginId));
  });

  it("Channel 3 (Git tracking .obsidian/): keeping community-plugins.json unpushed protects Device B", async () => {
    const folderA = new DeviceFolder();
    const folderB = new DeviceFolder();
    const commPath = ".obsidian/community-plugins.json";
    const teamRecordPath = "Orbit-Ob/log/devA/act-1.jsonl";

    folderB.write(commPath, Buffer.from(JSON.stringify([...TEAM_LEGACY_PLUGINS])));
    folderA.write(commPath, Buffer.from(JSON.stringify(["orbit"])));
    folderA.write(teamRecordPath, Buffer.from('{"act":"a1"}\n'));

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

      runGit(root, ["clone", bare, devA]);
      runGit(root, ["clone", bare, devC]);

      writeFileSync(join(devA, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit"], null, 2));
      mkdirSync(join(devA, "Orbit-Ob", "log", "devA"), { recursive: true });
      writeFileSync(join(devA, "Orbit-Ob", "log", "devA", "day1.jsonl"), '{"act":"day1","title":"New dev.24 task"}\n');
      runGit(devA, ["add", "Orbit-Ob/"]);
      runGit(devA, ["commit", "-m", "orbit: day 1 record (community-plugins.json kept local)"]);
      runGit(devA, ["push", "origin", "main"]);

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

      runGit(devA, ["stash", "push", "--", ".obsidian/community-plugins.json"]);
      runGit(devA, ["pull", "--rebase", "origin", "main"]);
      runGit(devA, ["stash", "pop"]);
      const aDay7Legacy = JSON.parse(readFileSync(join(devA, "Collaboration", "log", "events", "2026-09", "day7.json"), "utf8")) as { id: string };
      assert.equal(aDay7Legacy.id, "ev-7");
      const aLocalPlugins = JSON.parse(readFileSync(join(devA, ".obsidian", "community-plugins.json"), "utf8")) as string[];
      assert.deepEqual(aLocalPlugins, ["orbit"]);

      runGit(devC, ["pull", "--rebase", "origin", "main"]);
      const cPlugins = JSON.parse(readFileSync(join(devC, ".obsidian", "community-plugins.json"), "utf8")) as string[];
      assert.deepEqual(cPlugins, [...TEAM_LEGACY_PLUGINS]);
      assert.equal(JSON.parse(readFileSync(join(devC, "Collaboration", "log", "events", "2026-09", "day7.json"), "utf8")).id, "ev-7");
      assert.ok(readFileSync(join(devC, "Orbit-Ob", "log", "devA", "day1.jsonl"), "utf8").includes("New dev.24 task"));
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});
