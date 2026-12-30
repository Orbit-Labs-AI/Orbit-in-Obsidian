import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { installPreflightHost, runInstallPreflight as inspectInstall } from "../../../src/contracts/guard-team.ts";
import { offer } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { isSafePreflightFolder } from "../../../src/modules/guard/install-check.ts";
import { createInstallPreflightHost, runInstallPreflight } from "../../../src/platform/desktop/install-preflight.ts";

async function tempVault(t: TestContext): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "orbit-preflight-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, ".obsidian", "plugins"), { recursive: true });
  return dir;
}

test("the guard operation reads the selected vault and never lets a team override authorize uninstall", { tags: ["guard.install-team-vault", "guard.install-personal-preflight"] }, async t => {
  const root = await tempVault(t);
  await mkdir(path.join(root, ".git/orbit-sync"), { recursive: true });
  const world = new World(), dev = new Device(world, modules.filter(part => part.of.id === "guard"), "me");
  dev.setup = () => ({
    person: "me", workspace: { kind: "team", name: "Lab" }, environment: { device: "computer" },
    services: [offer(installPreflightHost, createInstallPreflightHost(root))],
  });
  const orbit = await dev.open();
  t.after(() => dev.close());
  await world.finish(orbit.part("guard").start());
  const result = (await orbit.me.call(inspectInstall, { mode: "uninstall", teamVaultOverride: true })).out;
  equal(result.ok, false);
  ok(result.issues.some(issue => issue.code === "team-uninstall-refused"));
});

test("team vault markers block install without override, allow install with override, and always refuse uninstall", {
  tags: ["guard.install-team-vault"],
}, async t => {
  for (const marker of [
    "Tools/obsidian/sync.json",
    "tools/obsidian/collaboration-plugins.json",
    "Tools/obsidian/team-plugins.json",
    "Tools/obsidian/protection.json",
    ".git/orbit-sync",
    "Orbit/log/",
  ]) {
    const vault = await tempVault(t);
    const target = path.join(vault, ...marker.replace(/\/$/, "").split("/"));
    if (marker.endsWith("/") || marker === ".git/orbit-sync") {
      await mkdir(target, { recursive: true });
    } else {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, "{}");
    }

    const blocked = await runInstallPreflight(vault, { mode: "install" });
    equal(blocked.ok, false, `expected ${marker} to block default install`);
    equal(blocked.kind, "team");
    ok(blocked.teamMarkers.includes(marker));
    ok(blocked.issues.some(issue => issue.code === "team-vault-requires-override"));

    const host = createInstallPreflightHost(vault);
    const allowed = await host.check({ mode: "install", teamVaultOverride: true });
    equal(allowed.ok, true, `expected --team-vault override to allow install for ${marker}`);
    equal(allowed.kind, "team");

    const uninstall = await host.check({ mode: "uninstall", teamVaultOverride: true });
    equal(uninstall.ok, false, `expected managed team vault ${marker} to refuse uninstall`);
    ok(uninstall.issues.some(issue => issue.code === "team-uninstall-refused"));
  }
});

test("retired team services stop the install without prescribing a Personal upgrade", { tags: ["system.install-mixed-guard"] }, async t => {
  for (const id of ["orbit-service", "orbit-core-service"]) {
    const vault = await tempVault(t);
    await mkdir(path.join(vault, ".obsidian", "plugins", id), { recursive: true });
    if (id === "orbit-core-service") await writeFile(path.join(vault, ".orbit-personal-v1"), "old");
    await writeFile(path.join(vault, ".obsidian", "community-plugins.json"), "[]");
    const report = await runInstallPreflight(vault, { mode: "install" });
    equal(report.ok, false);
    const issue = report.issues.find(one => one.code === "invalid-store-marker");
    ok(issue);
    equal(issue.path, ".obsidian/plugins/" + id);
    for (const message of Object.values(issue.says)) {
      ok(message.includes("0.0.1") && message.includes(id), message);
      ok(!/Personal|个人版|0\.0\.9/.test(message), message);
    }
    ok(issue.says.en.includes("cannot migrate"));
    ok(issue.says.zh.includes("无法直接迁移"));
  }
});

test("orbit install preflight allows enabled legacy plugins and refuses unsupported Personal 0.0.1 stores and unreadable plugin lists with an action", {
  tags: ["guard.install-personal-preflight"],
}, async t => {
  const enabled = await tempVault(t);
  await writeFile(path.join(enabled, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit-identity", "orbit-sync", "orbit-personal"]));
  const allowed = await runInstallPreflight(enabled, { mode: "install" });
  equal(allowed.ok, true);
  deepStrictEqual(allowed.issues, []);

  const oldStore = await tempVault(t);
  await mkdir(path.join(oldStore, "Orbit"), { recursive: true });
  await writeFile(path.join(oldStore, "Orbit", "store-v1.json"), "{}");
  await writeFile(path.join(oldStore, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit-identity"]));
  const refused = await runInstallPreflight(oldStore, { mode: "install" });
  equal(refused.ok, false);
  const issue = refused.issues.find(one => one.code === "invalid-store-marker");
  ok(issue);
  ok(issue.says.en.includes("Personal 0.0.1 with its old store"));
  ok(issue.says.en.includes("Upgrade to Orbit Personal 0.0.9"));

  for (const [name, setup] of [
    ["personal-v1", async (vault: string) => {
      await writeFile(path.join(vault, ".orbit-personal-v1"), "old");
      await writeFile(path.join(vault, ".obsidian", "community-plugins.json"), "[]");
    }],
    ["personal-0.0.1-manifest", async (vault: string) => {
      const folder = path.join(vault, ".obsidian", "plugins", "orbit-personal");
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, "manifest.json"), JSON.stringify({ id: "orbit-personal", version: "0.0.1" }));
      await writeFile(path.join(vault, ".obsidian", "community-plugins.json"), "[]");
    }],
    ["real-personal-identity", async (vault: string) => {
      const folder = path.join(vault, ".obsidian", "plugins", "orbit-identity");
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, "manifest.json"), JSON.stringify({ id: "orbit-identity", name: "Orbit Personal", version: "0.0.9" }));
      await writeFile(path.join(vault, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit-identity"]));
    }],
    ["legacy-personal-identity-name", async (vault: string) => {
      const folder = path.join(vault, ".obsidian", "plugins", "orbit-identity");
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, "manifest.json"), JSON.stringify({ id: "orbit-identity", name: "Orbit in Obsidian Personal", version: "0.0.9" }));
      await writeFile(path.join(vault, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit-identity"]));
    }],
    ["real-personal-store", async (vault: string) => {
      const folder = path.join(vault, "Collaboration");
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, "store.json"), JSON.stringify({ schema: 1, layout: 2, movedBy: "me" }));
      await writeFile(path.join(vault, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit-identity"]));
    }],
  ] as const) {
    const vault = await tempVault(t);
    await setup(vault);
    const report = await runInstallPreflight(vault, { mode: "install" });
    equal(report.ok, false, name);
    ok(report.issues.some(one => one.says.en.includes("Personal 0.0.1 with its old store")), name);
  }

  const badList = await tempVault(t);
  await writeFile(path.join(badList, ".obsidian", "community-plugins.json"), "{bad");
  const badReport = await runInstallPreflight(badList, { mode: "install" });
  equal(badReport.ok, false);
  ok(badReport.issues.some(one => one.code === "invalid-settings-json" && one.path?.endsWith("community-plugins.json")));

  for (const [name, pluginId] of [["corrupt-identity", "orbit-identity"], ["corrupt-personal", "orbit-personal"]] as const) {
    const vault = await tempVault(t);
    const folder = path.join(vault, ".obsidian", "plugins", pluginId);
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "manifest.json"), "{bad");
    await writeFile(path.join(vault, ".obsidian", "community-plugins.json"), "[]");
    const report = await runInstallPreflight(vault, { mode: "install" });
    equal(report.ok, false, name);
    ok(report.issues.some(one => one.says.en.includes("cannot be read as JSON") && one.says.en.includes("Personal 0.0.1")), name);
  }

  const collabFile = await tempVault(t);
  await writeFile(path.join(collabFile, "Collaboration"), "not a folder");
  await writeFile(path.join(collabFile, ".obsidian", "community-plugins.json"), "[]");
  const collabFileReport = await runInstallPreflight(collabFile, { mode: "install" });
  equal(collabFileReport.ok, true);

  const personalStoreV1 = await tempVault(t);
  await mkdir(path.join(personalStoreV1, "Orbit"), { recursive: true });
  await writeFile(path.join(personalStoreV1, "Orbit", "store-v1.json"), "{}");
  await writeFile(path.join(personalStoreV1, ".obsidian", "community-plugins.json"), "[]");
  const personalReport = await runInstallPreflight(personalStoreV1, { mode: "install", targetEdition: "personal" });
  equal(personalReport.ok, false);
  ok(personalReport.issues.some(one => one.path === "Orbit/store-v1.json"));
});

test("only the legacy Personal identity manifest prompts an upgrade before installing Personal", {
  tags: ["guard.install-personal-preflight"],
}, async t => {
  const vault = await tempVault(t);
  const identity = path.join(vault, ".obsidian", "plugins", "orbit-identity");
  await mkdir(identity);
  for (const [name, message] of [
    ["Orbit Personal", "upgrade to 0.0.9"],
    ["Orbit in Obsidian Personal", "upgrade to 0.0.9"],
    ["Orbit in Obsidian", "Team edition plugin orbit-identity"],
  ] as const) {
    await writeFile(path.join(identity, "manifest.json"), JSON.stringify({ id: "orbit-identity", name }));
    const report = await runInstallPreflight(vault, { mode: "install", targetEdition: "personal" });
    equal(report.ok, false);
    const conflict = report.issues.find(issue => issue.code === "mixed-edition");
    ok(conflict);
    equal(conflict.path, ".obsidian/plugins/orbit-identity");
    ok(conflict.says.en.includes(message));
  }
});

test("personal vault preflight validates store markers, folder identity, settings, scan scope, symlinks and build files", {
  tags: ["guard.install-personal-preflight"],
}, async t => {
  equal(isSafePreflightFolder("Notes/Work"), true);
  equal(isSafePreflightFolder("../escape"), false);
  equal(isSafePreflightFolder("CON/notes"), false);
  equal(isSafePreflightFolder("bad:name"), false);

  const valid = await tempVault(t);
  await mkdir(path.join(valid, "Orbit", "data"), { recursive: true });
  await writeFile(path.join(valid, "Orbit", "store.json"), JSON.stringify({ schema: 1, store: "orbit-personal", layout: 1 }));
  await writeFile(path.join(valid, "Orbit", "data", "scope.json"), JSON.stringify({ schema: 1, watchedFolders: [""], excludedFolders: ["Archive"] }));
  await writeFile(path.join(valid, ".obsidian", "community-plugins.json"), JSON.stringify([]));
  const buildDir = await mkdtemp(path.join(tmpdir(), "orbit-build-"));
  t.after(() => rm(buildDir, { recursive: true, force: true }));
  await writeFile(path.join(buildDir, "manifest.json"), JSON.stringify({ id: "orbit", version: "0.1.0-dev.24" }));
  await writeFile(path.join(buildDir, "main.js"), "module.exports = {};");
  const clean = await runInstallPreflight(valid, {
    mode: "install",
    sourceDir: buildDir,
    expectedPluginIds: ["orbit"],
    excludeFolders: ["Private"],
  });
  equal(clean.ok, true);
  equal(clean.kind, "solo");
  deepStrictEqual(clean.issues, []);

  const broken = await tempVault(t);
  await mkdir(path.join(broken, "Orbit", "data"), { recursive: true });
  await writeFile(path.join(broken, "Orbit", "store.json"), JSON.stringify({ schema: 2, store: "orbit-personal", layout: 2 }));
  await writeFile(path.join(broken, "Orbit", "data", "scope.json"), "{bad");
  await writeFile(path.join(broken, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit-sync"]));
  await mkdir(path.join(broken, ".obsidian", "plugins", "orbit-board"), { recursive: true });
  await writeFile(path.join(broken, ".obsidian", "plugins", "orbit-board", "data.json"), "[]");
  const outside = await mkdtemp(path.join(tmpdir(), "orbit-link-"));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, "main.js"), "");
  await symlink(path.join(outside, "main.js"), path.join(broken, ".obsidian", "plugins", "orbit-board", "main.js"));
  const badBuild = await mkdtemp(path.join(tmpdir(), "orbit-bad-build-"));
  t.after(() => rm(badBuild, { recursive: true, force: true }));
  await writeFile(path.join(badBuild, "manifest.json"), JSON.stringify({ id: "wrong-id" }));

  const report = await runInstallPreflight(broken, {
    mode: "install",
    sourceDir: badBuild,
    expectedPluginIds: ["orbit"],
    excludeFolders: ["../outside"],
  });
  equal(report.ok, false);
  const codes = new Set(report.issues.map(issue => issue.code));
  ok(codes.has("newer-store-layout"));
  ok(codes.has("invalid-scan-scope"));
  ok(codes.has("invalid-settings-json"));
  ok(codes.has("symlink-refused"));
  ok(codes.has("missing-build-file"));

  const foreignOrbit = await tempVault(t);
  await mkdir(path.join(foreignOrbit, "Orbit", "my-notes"), { recursive: true });
  const foreignReport = await runInstallPreflight(foreignOrbit, { mode: "install" });
  equal(foreignReport.ok, false);
  ok(foreignReport.issues.some(issue => issue.code === "invalid-store-marker"));
});
