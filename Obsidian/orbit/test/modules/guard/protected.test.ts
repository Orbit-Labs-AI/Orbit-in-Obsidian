import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { evaluatePlaceRule, guardOutOfAppWrite } from "../../../src/modules/guard/place-rule.ts";
import {
  compileProtection,
  FALLBACK_PROTECTION,
  isGitattributesPath,
  isPathProtected,
  ProtectedLoopGuard,
  validateProtectionPatch,
  type ProtectionRuleSet,
} from "../../../src/modules/guard/protected.ts";

const TEAM_RULES: ProtectionRuleSet = {
  paths: ["AGENTS.md", "Tools/", "memory/members/"],
  allow: ["memory/members/{login}.md", "memory/members/{person}/", "Tools/open.md"],
  topLevel: true,
  gitHook: false,
};

test("protected paths enforce static and per-login/person exceptions, solo agent .obsidian guard, loop hold and beforeWrite preservation", {
  tags: ["guard.protected-paths", "guard.git-attributes"],
}, async () => {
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

  const kept: { path: string; reason: string; size: number }[] = [];
  const restored: string[] = [];
  await guardOutOfAppWrite({
    path: "Tools/config.json",
    localBytes: new Uint8Array([1, 2, 3]),
    teamBytes: new Uint8Array([9]),
    verdict: memberProtected,
    beforeWrite: async (path, prev, reason) => { kept.push({ path, reason, size: prev.length }); },
    restoreTeam: async path => { restored.push(path); },
  });
  deepStrictEqual(kept, [{ path: "Tools/config.json", reason: "protected", size: 3 }]);
  deepStrictEqual(restored, ["Tools/config.json"]);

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

  const loop = new ProtectedLoopGuard(3, 600_000);
  equal(loop.record("Tools/a.md", 1_000).held, false);
  equal(loop.record("Tools/a.md", 2_000).held, false);
  equal(loop.record("Tools/a.md", 3_000).held, true);
  equal(loop.isHeld("Tools/a.md", 604_000), false);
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
