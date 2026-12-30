import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { keptVersions, privateFolder, transferGuard, type Guard, type KeptVersions } from "../../../src/contracts/guard.ts";
import { offer, updateSettings } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { evaluatePlaceRule } from "../../../src/modules/guard/place-rule.ts";
import {
  compileProtection,
  FALLBACK_PROTECTION,
  isGitattributesPath,
  isPathProtected,
  validateProtectionPatch,
  type ProtectionRuleSet,
} from "../../../src/modules/guard/protected.ts";
import { ActiveWorld, Device } from "../../kit/world/world.ts";

const TEAM_RULES: ProtectionRuleSet = {
  paths: ["AGENTS.md", "Tools/", "memory/members/"],
  allow: ["memory/members/{login}.md", "memory/members/{person}/", "Tools/open.md"],
  topLevel: true,
  gitHook: false,
};

test("protected paths enforce static and per-login/person exceptions, solo agent .obsidian guard, and wired Guard.beforeWrite preservation", {
  tags: ["guard.protected-paths", "guard.git-attributes"],
}, async t => {
  equal(validateProtectionPatch({ paths: ["Tools/"], allow: ["memory/members/{login}.md"] }).ok, true);
  equal(validateProtectionPatch({ paths: ["../escape"] }).ok, false);
  equal(validateProtectionPatch({ paths: ["bad\\slash"] }).ok, false);

  const compiled = compileProtection(TEAM_RULES);
  equal(isPathProtected(compiled, "Tools/config.json", { login: "alice" }), true);
  equal(isPathProtected(compiled, "Tools/open.md", { login: "alice" }), false);
  equal(isPathProtected(compiled, "memory/members/alice.md", { login: "alice" }), false);
  equal(isPathProtected(compiled, "memory/members/bob.md", { login: "alice" }), true);
  equal(isPathProtected(compiled, "memory/members/p-alice/notes.md", { person: "p-alice" }), false);
  equal(isPathProtected(compiled, "TOOLS/CONFIG.JSON", { login: "alice" }), true);

  equal(isGitattributesPath(".gitattributes"), true);
  equal(isGitattributesPath("docs/sub/.GITATTRIBUTES"), true);
  equal(isGitattributesPath("docs/gitattributes.md"), false);

  const memberProtected = evaluatePlaceRule({
    workspace: "team", action: "edit", path: "Tools/config.json",
    maintains: false, verified: true, maintainers: ["lin"], login: "alice", rules: TEAM_RULES,
  });
  equal(memberProtected.allowed, false);
  equal(memberProtected.reason, "protected");
  ok(memberProtected.says.en.includes("lin"));

  const attrRefused = evaluatePlaceRule({
    workspace: "team", action: "edit", path: "assets/.gitattributes",
    maintains: false, verified: true, maintainers: ["lin"], rules: TEAM_RULES,
  });
  equal(attrRefused.allowed, false);
  equal(attrRefused.reason, "attributes");

  const soloAgent = evaluatePlaceRule({
    workspace: "solo", action: "edit", path: ".obsidian/app.json", byAgent: true,
    maintains: true, verified: true, maintainers: [], rules: null,
  });
  equal(soloAgent.allowed, false);
  equal(soloAgent.reason, "unsafe-agent-target");

  const ownPrivate = evaluatePlaceRule({
    workspace: "team", action: "edit", path: "Private/diary.md",
    maintains: false, verified: true, maintainers: ["lin"], rules: TEAM_RULES, privateFolders: ["Private"],
  });
  equal(ownPrivate.allowed, true);

  const kept: { path: string; reason: string; size: number }[] = [];
  const versions: KeptVersions = {
    async keep(path, previous, reason) { kept.push({ path, reason, size: previous.length }); },
    async list() { return { versions: [], count: 0, used: 0, limit: 100 }; },
    async show() { throw new Error("unused"); },
    async restore() { throw new Error("unused"); },
  };
  const world = new ActiveWorld();
  const guardMod = modules.find(item => item.of.id === "guard")!;
  const device = new Device(world, [guardMod], "alice");
  const baseSetup = device.setup();
  device.setup = () => ({
    ...baseSetup,
    workspace: { kind: "team", name: "Team" },
    services: [...(baseSetup.services ?? []), offer(keptVersions, versions)],
  });
  t.after(() => device.close());
  await device.open();
  device.orbit.setRole("maintainer");
  await world.finish(device.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  let check: Guard | undefined;
  device.orbit.me.items(transferGuard, items => { check = items[0]?.code; });
  await world.finish(device.orbit.still());
  ok(check);
  await check!.beforeWrite("Tools/config.json", new Uint8Array([1, 2, 3]), "carrier");
  deepStrictEqual(kept, [{ path: "Tools/config.json", reason: "carrier", size: 3 }]);
});

test("top-level folders and unverified devices restrict root/top-level actions to verified maintainers while ordinary notes keep syncing", {
  tags: ["guard.top-level-folders", "guard.unverified-device"],
}, () => {
  const existing = new Set(["Notes", "Tools"]);
  for (const action of ["create", "rename", "move", "copy", "delete"] as const) {
    const memberRoot = evaluatePlaceRule({
      workspace: "team", action, path: "NewTop", isFolder: true,
      maintains: false, verified: true, maintainers: ["lin"], rules: TEAM_RULES, existingTopLevels: existing,
    });
    equal(memberRoot.allowed, false, `expected ${action} on top-level folder to be refused for member`);
    equal(memberRoot.reason, "top-level");

    const maintainerRoot = evaluatePlaceRule({
      workspace: "team", action, path: "NewTop", isFolder: true,
      maintains: true, verified: true, maintainers: ["lin"], rules: TEAM_RULES, existingTopLevels: existing,
    });
    equal(maintainerRoot.allowed, true, `expected ${action} on top-level folder to be allowed for maintainer`);
  }

  const moveIntoNewTop = evaluatePlaceRule({
    workspace: "team", action: "move", path: "Notes/page.md", to: "BrandNew/page.md",
    maintains: false, verified: true, maintainers: ["lin"], rules: TEAM_RULES, existingTopLevels: existing,
  });
  equal(moveIntoNewTop.allowed, false);
  equal(moveIntoNewTop.reason, "top-level");

  const unverifiedProtected = evaluatePlaceRule({
    workspace: "team", action: "edit", path: FALLBACK_PROTECTION.paths[0]!,
    maintains: null, verified: null, maintainers: [], rules: null, existingTopLevels: existing,
  });
  equal(unverifiedProtected.allowed, false);
  equal(unverifiedProtected.reason, "unverified-device");

  const unverifiedNewTop = evaluatePlaceRule({
    workspace: "team", action: "create", path: "StrayRoot/note.md",
    maintains: null, verified: null, maintainers: [], rules: null, existingTopLevels: existing,
  });
  equal(unverifiedNewTop.allowed, false);
  equal(unverifiedNewTop.reason, "unverified-device");

  const unverifiedOrdinary = evaluatePlaceRule({
    workspace: "team", action: "edit", path: "Notes/daily.md",
    maintains: null, verified: null, maintainers: [], rules: null, existingTopLevels: existing,
  });
  equal(unverifiedOrdinary.allowed, true);
});
