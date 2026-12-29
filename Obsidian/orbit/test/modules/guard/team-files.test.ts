import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { HeldConfigTracker, nextHeldStep, type HeldConfigEntry } from "../../../src/modules/guard/held-config.ts";
import {
  classifyConfigPath,
  quarantineUnapprovedPluginBuild,
  validateApprovedBuildInput,
  verifyTeamPluginBuild,
  type ApprovedBuildSpec,
} from "../../../src/modules/guard/plugins.ts";

const H1 = "a".repeat(40);
const H2 = "b".repeat(40);
const D1 = "c".repeat(40);
const SHA_MAIN = "1".repeat(64);
const SHA_MANIFEST = "2".repeat(64);

test("held config retains the prior working version for untrusted, manifest-mismatched, unverified or load-failed pulls and transitions cleanly", {
  tags: ["guard.hold-unverified-config"],
}, () => {
  const tracker = new HeldConfigTracker(500);
  tracker.markRan(".obsidian/app.json", H1);

  const untrustedPull = tracker.verifyPulledObsidian(
    [{
      path: ".obsidian/app.json",
      head: H2,
      disk: H1,
      build: false,
      verdict: { passes: false, reason: "untrusted" },
    }],
    { now: 1000, app: "1.15.0" },
  );
  equal(untrustedPull.accepted.length, 0);
  equal(untrustedPull.held.length, 1);
  equal(untrustedPull.held[0]!.reason, "untrusted");
  deepStrictEqual(untrustedPull.restorePrevious, [{ path: ".obsidian/app.json", previousOid: H1 }]);

  const entry: HeldConfigEntry = tracker.get(".obsidian/app.json")!;
  equal(nextHeldStep(entry, { head: H2, disk: H1, verdict: { passes: true } }), "accept");
  equal(nextHeldStep(entry, { head: H2, disk: H1, own: true, verdict: { passes: false, reason: "untrusted", publish: true } }), "publish");

  const failed = tracker.markLoadFailed(".obsidian/plugins/team-tool/main.js", H2, H2, "1.15.0", 2000);
  equal(failed.reason, "load-failed");
  equal(nextHeldStep(failed, { head: H2, disk: H2, app: "1.15.0", verdict: { passes: true } }), "keep");
  equal(nextHeldStep(failed, { head: H2, disk: H2, app: "1.16.0", verdict: { passes: true } }), "accept");

  const acceptedPull = tracker.verifyPulledObsidian(
    [{
      path: ".obsidian/app.json",
      head: H2,
      disk: H1,
      build: false,
      verdict: { passes: true },
    }],
    { now: 3000, app: "1.15.0" },
  );
  deepStrictEqual(acceptedPull.accepted, [".obsidian/app.json"]);
  equal(tracker.get(".obsidian/app.json"), null);
  equal(tracker.lastRan(".obsidian/app.json"), H2);

  tracker.setBlocked(true);
  const failClosed = tracker.verifyPulledObsidian(
    [{ path: ".obsidian/hotkeys.json", head: D1, disk: H1, build: false, verdict: { passes: true } }],
    { now: 4000 },
  );
  equal(failClosed.accepted.length, 0);
  equal(failClosed.held[0]!.reason, "unverified");
});

test("team plugin builds require maintainer authority and approved SHA-256 digests, quarantine unapproved files via beforeWrite, and leave personal plugins untouched", {
  tags: ["guard.unapproved-plugins"],
}, async () => {
  deepStrictEqual(classifyConfigPath(".obsidian/plugins/my-tool/main.js"), {
    kind: "plugin-build",
    pluginId: "my-tool",
    asset: "main.js",
  });
  deepStrictEqual(classifyConfigPath(".obsidian/community-plugins.json"), {
    kind: "team-config",
    file: "community-plugins.json",
  });

  const validSpec = validateApprovedBuildInput({
    pluginId: "team-tool",
    version: "1.0.0",
    assets: { "main.js": SHA_MAIN, "manifest.json": SHA_MANIFEST },
  });
  equal(validSpec.ok, true);
  equal(validateApprovedBuildInput({ pluginId: "team-tool", version: "1.0.0", assets: { "main.js": "bad" } }).ok, false);

  const approved = new Map<string, ApprovedBuildSpec>([
    ["team-tool", {
      pluginId: "team-tool",
      version: "1.0.0",
      assets: { "main.js": SHA_MAIN, "manifest.json": SHA_MANIFEST },
      source: "orbit",
    }],
  ]);

  const personal = verifyTeamPluginBuild({
    pluginId: "my-personal-plugin",
    trackedByGit: false,
    commitMaintained: false,
    approvedBuilds: approved,
    presentDigests: { "main.js": "9".repeat(64) },
  });
  deepStrictEqual(personal, { ok: true, kind: "personal-untouched" });

  const approvedOk = verifyTeamPluginBuild({
    pluginId: "team-tool",
    trackedByGit: true,
    commitMaintained: true,
    approvedBuilds: approved,
    presentDigests: { "main.js": SHA_MAIN, "manifest.json": SHA_MANIFEST },
  });
  deepStrictEqual(approvedOk, { ok: true, kind: "approved-team-build" });

  const tampered = verifyTeamPluginBuild({
    pluginId: "team-tool",
    trackedByGit: true,
    commitMaintained: true,
    approvedBuilds: approved,
    presentDigests: { "main.js": "f".repeat(64), "manifest.json": SHA_MANIFEST },
  });
  equal(tampered.ok, false);
  if (!tampered.ok) equal(tampered.reason, "manifest");

  const kept: string[] = [];
  const removed: string[] = [];
  const res = await quarantineUnapprovedPluginBuild({
    pluginId: "team-tool",
    files: [
      { path: ".obsidian/plugins/team-tool/main.js", bytes: new Uint8Array([1, 2]) },
      { path: ".obsidian/plugins/team-tool/manifest.json", bytes: new Uint8Array([3, 4]) },
    ],
    verdict: tampered,
    beforeWrite: async path => { kept.push(path); },
    removeFile: async path => { removed.push(path); },
  });
  deepStrictEqual(res.quarantined, kept);
  deepStrictEqual(removed, kept);
  ok(kept.length === 2);
});
