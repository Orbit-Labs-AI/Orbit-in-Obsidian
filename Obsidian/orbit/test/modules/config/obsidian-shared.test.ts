import assert from "node:assert/strict";
import { test } from "node:test";
import { contract, give, implement, Orbit, setting, settings, text, updateSettings, type Module } from "../../../src/kernel/index.ts";
import {
  appearanceState,
  config,
  keepOwnAppearance,
  revertAppearance,
  sharedObsidian,
  shareObsidianFile,
  type ObsidianFilesPort,
} from "../../../src/contracts/config.ts";
import {
  applyAppearance,
  classifyObsidianPath,
  diffAppearance,
  filterObsidianPaths,
  hasBlockedSharedValue,
  mergeHotkeys,
  obsidianGitignoreBlock,
  scrubSharedObject,
  withObsidianGitignoreBlock,
} from "../../../src/modules/config/policy.ts";
import { maintainers as maintainersPoint, type Maintainers } from "../../../src/contracts/maintainers.ts";
import { drawRevertAppearancePart, drawSharedPart, mayChangeSharedObsidian, ObsidianConfigSync, revertAppearanceHandler, saveAppearanceStateHandler, shareObsidianHandler } from "../../../src/modules/config/obsidian-shared.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";

const words = (en: string) => ({ en, zh: en });

const apiToken = setting({
  id: "probe.apiToken",
  agent: "may",
  feature: "config.no-secrets",
  name: words("API token"),
  what: words("API token"),
  type: text(200),
  normal: "",
  for: "person",
  level: "advanced",
});

const gitPath = setting({
  id: "probe.gitPath",
  agent: "may",
  feature: "config.no-secrets",
  name: words("Git path"),
  what: words("Git path"),
  type: text(200),
  normal: "",
  for: "person",
  level: "advanced",
});

const folderSetting = setting({
  id: "probe.folder",
  agent: "may",
  feature: "config.no-secrets",
  name: words("Folder"),
  what: words("Folder"),
  type: text(200),
  normal: "Notes",
  for: "person",
  level: "main",
});

const localBinary = setting({
  id: "probe.binary",
  agent: "may",
  feature: "config.no-secrets",
  name: words("Binary"),
  what: words("Binary"),
  type: text(200),
  normal: "",
  for: "device",
  level: "advanced",
});

const probeContract = contract({
  id: "probe",
  name: words("Probe"),
  what: words("Probe"),
  settings: [apiToken, gitPath, folderSetting, localBinary],
});

const probeModule: Module = {
  of: probeContract,
  load: async () => ({ default: implement(probeContract, () => ({})) }),
};

function memoryObsidianFiles(initial: Record<string, string> = {}, configDir = ".obsidian"): ObsidianFilesPort & { readonly data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    configDir,
    data,
    async read(path: string) { return data.get(path); },
    async write(path: string, content: string) { data.set(path, content); },
    async list(folder: string) {
      const prefix = folder.endsWith("/") ? folder : folder + "/";
      return [...data.keys()].filter(path => path.startsWith(prefix)).sort();
    },
  };
}

test("deep settings reject unexamined containers and scrub them without losing siblings", { tags: ["config.no-secrets"] }, () => {
  for (const array of [false, true]) {
    const nest = (value: unknown, count: number) => {
      for (let i = 0; i < count; i++) value = array ? [value] : { next: value };
      return value;
    };
    const safe = nest("public", 16);
    assert.equal(hasBlockedSharedValue("options", safe), null);
    assert.deepEqual(scrubSharedObject(safe).value, safe);
    const unsafe = { theme: "dark", extra: nest({ token: "private marker" }, 18) };
    assert.equal(hasBlockedSharedValue("options", unsafe), "too-deep");
    const { value, removed } = scrubSharedObject(unsafe);
    assert.equal(value.theme, "dark");
    assert.equal(removed.length, 1);
    assert.doesNotMatch(JSON.stringify(value), /private marker/);
    assert.equal(hasBlockedSharedValue("options", value), null);
  }
});

test("secrets, executable keys, and device paths are blocked from team and personal settings on write and read", { tags: ["config.no-secrets"] }, async () => {
  assert.equal(hasBlockedSharedValue("probe.apiToken", "ghp_secret123"), "secret");
  assert.equal(hasBlockedSharedValue("probe.gitPath", "git"), "executable");
  assert.equal(hasBlockedSharedValue("probe.folder", "/Users/alice/vault"), "device-path");
  assert.equal(hasBlockedSharedValue("probe.folder", "C:\\Users\\alice\\vault"), "device-path");
  assert.equal(hasBlockedSharedValue("probe.folder", "~/private/key"), "device-path");
  assert.equal(hasBlockedSharedValue("probe.folder", "Team/Notes"), null);

  const scrubbed = scrubSharedObject({
    theme: "dark",
    apiKey: "sk-1234",
    nested: { shellCommand: "rm -rf", safe: true, paths: ["/Users/alice/bin", "relative/dir"] },
  });
  assert.deepEqual(scrubbed.value, { theme: "dark", nested: { safe: true, paths: ["relative/dir"] } });
  assert.deepEqual([...scrubbed.removed].sort(), ["apiKey", "nested.paths[0]", "nested.shellCommand"]);

  for (const kind of ["solo", "team"] as const) {
    const world = new World(20);
    const dev = new Device(world, [probeModule], kind === "solo" ? "me" : "lin");
    const base = dev.setup();
    dev.setup = () => ({ ...base, workspace: { kind, name: kind === "team" ? "Team" : "" } });
    await dev.open();

    await assert.rejects(world.finish(dev.orbit.me.call(updateSettings, { set: { [apiToken.id]: "tok_secret" }, for: "person" })), { code: "invalid" });
    await assert.rejects(world.finish(dev.orbit.me.call(updateSettings, { set: { [gitPath.id]: "/usr/bin/git" }, for: "person" })), { code: "invalid" });
    await assert.rejects(world.finish(dev.orbit.me.call(updateSettings, { set: { [folderSetting.id]: "/Users/alice/notes" }, for: "person" })), { code: "invalid" });
    await assert.rejects(world.finish(dev.orbit.me.call(updateSettings, { set: { [folderSetting.id]: "~/notes" }, for: "team" })), { code: "invalid" });

    await world.finish(dev.orbit.me.call(updateSettings, { set: { [folderSetting.id]: "Team/Notes" }, for: "person" }));
    assert.equal(dev.orbit.me.setting(folderSetting), "Team/Notes");

    await world.finish(dev.orbit.me.call(updateSettings, { set: { [localBinary.id]: "/opt/homebrew/bin/git" }, for: "device" }));
    assert.equal(dev.orbit.me.setting(localBinary), "/opt/homebrew/bin/git");

    await world.finish(dev.orbit.store.commit({
      by: { person: "lin" },
      via: "window",
      op: "foreign.write",
      do: [{ in: settings.id, id: "probe", seen: [], set: { ["values/" + apiToken.id]: "leaked_token" } }],
    }));
    assert.equal(dev.orbit.me.setting(apiToken), "");
    await dev.close();
  }
});

test("Obsidian shared policy classifies team files, keeps member appearance.json out of Git, and merges member overrides", { tags: ["config.obsidian-shared", "config.own-appearance"] }, () => {
  assert.deepEqual(classifyObsidianPath(".obsidian/app.json"), { kind: "config", name: "app.json" });
  assert.deepEqual(classifyObsidianPath(".obsidian/hotkeys.json"), { kind: "config", name: "hotkeys.json" });
  assert.deepEqual(classifyObsidianPath(".obsidian/snippets/team.css"), { kind: "snippet", name: "team" });
  assert.deepEqual(classifyObsidianPath(".obsidian/themes/Orbit/theme.css"), { kind: "theme", name: "Orbit" });
  assert.equal(classifyObsidianPath(".obsidian/workspace.json"), null);
  assert.equal(classifyObsidianPath(".obsidian/plugins/foo/data.json"), null);
  assert.equal(classifyObsidianPath(".obsidian/snippets/../evil.css"), null);

  const memberFilter = filterObsidianPaths(
    [".obsidian/appearance.json", ".obsidian/app.json", ".obsidian/snippets/team.css", ".obsidian/snippets/mine.css", ".obsidian/types.json"],
    { role: "member", managed: new Set(["app.json", "appearance.json", "snippets/team.css"]) },
  );
  assert.deepEqual(memberFilter.publish, [".obsidian/types.json"]);
  assert.deepEqual(memberFilter.revert, [".obsidian/app.json", ".obsidian/snippets/team.css"]);
  assert.deepEqual(memberFilter.keepLocal, [".obsidian/appearance.json", ".obsidian/snippets/mine.css"]);

  const block = obsidianGitignoreBlock({ plugins: ["orbit"], theme: "Orbit", snippets: ["team"] });
  assert.ok(!block.includes("!.obsidian/appearance.json"), "member appearance.json must never be un-ignored in Git");
  assert.ok(block.includes("!.obsidian/app.json"));
  assert.ok(block.includes("!.obsidian/snippets/team.css"));
  const mergedGitignore = withObsidianGitignoreBlock("cache/\n", block);
  assert.equal(withObsidianGitignoreBlock(mergedGitignore, block), mergedGitignore);
  assert.ok(mergedGitignore.startsWith("cache/\n"));

  const teamApp = { cssTheme: "TeamTheme", accentColor: "#2244aa", baseFontSize: 16, enabledCssSnippets: ["team-base", "team-table"] };
  const mineApp = { cssTheme: "MyTheme", accentColor: "#2244aa", baseFontSize: 18, enabledCssSnippets: ["team-base", "my-fonts"] };
  const overrides = diffAppearance(mineApp, teamApp);
  assert.ok(overrides);
  const nextTeamApp = { cssTheme: "TeamThemeV2", accentColor: "#117733", baseFontSize: 16, enabledCssSnippets: ["team-base", "team-table", "team-new"] };
  const kept = applyAppearance(nextTeamApp, overrides, true);
  assert.equal(kept.cssTheme, "MyTheme");
  assert.equal(kept.baseFontSize, 18);
  assert.equal(kept.accentColor, "#117733");
  assert.deepEqual(kept.enabledCssSnippets, ["team-base", "team-new", "my-fonts"]);
  const followed = applyAppearance(nextTeamApp, overrides, false);
  assert.deepEqual(followed, nextTeamApp);

  const mergedKeys = mergeHotkeys(
    { "editor:toggle-bold": [{ modifiers: ["Mod"], key: "b" }], "mine:cmd": [{ modifiers: ["Alt"], key: "m" }] },
    { "editor:toggle-bold": [{ modifiers: ["Mod", "Shift"], key: "b" }], "team:cmd": [{ modifiers: ["Mod"], key: "k" }] },
    { "editor:toggle-bold": [{ modifiers: ["Mod"], key: "b" }] },
  );
  assert.deepEqual(mergedKeys["mine:cmd"], [{ modifiers: ["Alt"], key: "m" }]);
  assert.deepEqual(mergedKeys["team:cmd"], [{ modifiers: ["Mod"], key: "k" }]);
});

test("ObsidianConfigSync shares scrubbed team files, reverts unauthorized member edits with loop-stop, keeps own appearance, and reverts on demand", { tags: ["config.obsidian-shared", "config.own-appearance", "config.no-secrets", "config.loop-stop"] }, async () => {
  const world = new World(21);
  const hub = new Hub(world);
  const configMod: Module = {
    of: config,
    load: async () => ({
      default: implement(config, () => ({
        operations: {
          open: async () => {},
          beginStart: () => ({ show: false, again: false, settings: [] }),
          finishStart: () => {},
          shareObsidian: shareObsidianHandler,
          saveAppearanceState: saveAppearanceStateHandler,
          revertAppearance: revertAppearanceHandler,
        },
        gives: {
          "config.setting-rows": {
            explain() { throw new Error("Unexpected setting explanation"); },
            draw() { throw new Error("Unexpected settings view"); },
          },
          "config.shared": () => {},
          "config.revert-appearance": () => {},
        },
      })),
    }),
  };

  const teamMaintainers: Maintainers = {
    maintains: person => person === "lin",
    maintained: wrote => wrote.by?.person === "lin",
    people: () => ["lin"],
    administrator: () => "lin",
    watch: () => () => {},
  };
  const guardContract = contract({
    id: "guard",
    name: words("Guard"),
    what: words("Guard"),
    gives: [give(maintainersPoint, { id: "guard.maintainers", feature: "guard.maintainer-chain", data: {} })],
  });
  const guardMod: Module = {
    of: guardContract,
    load: async () => ({ default: implement(guardContract, () => ({ gives: { "guard.maintainers": teamMaintainers } })) }),
  };

  const makeTeamDevice = (person: string, role?: "maintainer") => {
    const d = new Device(world, [guardMod, configMod], person);
    const base = d.setup();
    d.setup = () => ({
      ...base,
      workspace: { kind: "team", name: "Team" },
      ...(role ? { environment: { ...base.environment, role } } : {}),
    });
    return d;
  };

  const maint = makeTeamDevice("lin", "maintainer");
  const member = makeTeamDevice("ann");
  await maint.open();
  await member.open();

  const maintFiles = memoryObsidianFiles({
    ".obsidian/app.json": JSON.stringify({ strictLineBreaks: true, apiKey: "secret-should-strip", binary: "/Users/lin/tool" }),
    ".obsidian/appearance.json": JSON.stringify({ cssTheme: "TeamTheme", baseFontSize: 16, enabledCssSnippets: ["team"] }),
    ".obsidian/hotkeys.json": JSON.stringify({ "team:open": [{ modifiers: ["Mod"], key: "k" }] }),
    ".obsidian/snippets/team.css": ".team { color: blue; }\n",
  });
  const memberFiles = memoryObsidianFiles({
    ".obsidian/appearance.json": JSON.stringify({ cssTheme: "AnnTheme", baseFontSize: 19, enabledCssSnippets: ["team", "ann-only"] }),
    ".obsidian/hotkeys.json": JSON.stringify({ "ann:mine": [{ modifiers: ["Alt"], key: "a" }] }),
    ".obsidian/snippets/ann-only.css": ".ann { color: green; }\n",
  });

  const authority = { maintained: (stamp: { readonly by?: { readonly person: string } }) => stamp.by?.person === "lin", watch: () => () => {} };
  const maintSync = new ObsidianConfigSync({
    authority,
    stay: maint.orbit.me,
    files: maintFiles,
    role: () => "maintainer",
    now: () => world.now,
    report: (w, e) => maint.orbit.report(w, e),
  });
  const memberSync = new ObsidianConfigSync({
    authority,
    stay: member.orbit.me,
    files: memberFiles,
    role: () => "member",
    now: () => world.now,
    report: (w, e) => member.orbit.report(w, e),
  });

  const stopMaint = maintSync.watch(), stopMember = memberSync.watch();
  await world.run();
  const shared = await world.finish(maintSync.shareAll());
  assert.ok(shared.removed.includes("apiKey") && shared.removed.includes("binary"));
  const storedApp = maint.orbit.me.get(sharedObsidian, "app.json");
  assert.ok(storedApp?.content && !storedApp.content.includes("secret-should-strip") && !storedApp.content.includes("/Users/lin/tool"));

  for (const d of [maint, member, maint]) {
    await world.finish(hub.meet(d, "sync"));
    await world.finish(d.orbit.still());
  }

  await world.finish(member.orbit.me.call(updateSettings, { set: { [keepOwnAppearance.id]: true }, for: "device" }));
  await world.finish(memberSync.reconcile());

  assert.equal(memberFiles.data.get(".obsidian/snippets/team.css"), ".team { color: blue; }\n");
  assert.equal(memberFiles.data.get(".obsidian/snippets/ann-only.css"), ".ann { color: green; }\n");
  assert.deepEqual(JSON.parse(memberFiles.data.get(".obsidian/hotkeys.json")!), {
    "ann:mine": [{ modifiers: ["Alt"], key: "a" }],
    "team:open": [{ modifiers: ["Mod"], key: "k" }],
  });
  assert.equal(JSON.parse(memberFiles.data.get(".obsidian/appearance.json")!).cssTheme, "AnnTheme");
  assert.equal(JSON.parse(member.orbit.me.get(sharedObsidian, "appearance.json")!.content!).cssTheme, "TeamTheme");

  await assert.rejects(world.finish(memberSync.shareFile("appearance.json")), { code: "not-allowed" });
  await assert.rejects(world.finish(member.orbit.me.call(shareObsidianFile, { path: "appearance.json", content: "{}" })), { code: "off" });

  memberFiles.data.set(".obsidian/snippets/team.css", "/* unauthorized member edit */");
  await world.finish(memberSync.reconcile());
  assert.equal(memberFiles.data.get(".obsidian/snippets/team.css"), ".team { color: blue; }\n");

  for (let round = 0; round < 5; round++) {
    world.now += 60_000;
    memberFiles.data.set(".obsidian/snippets/team.css", "/* fighting plugin */");
    await world.finish(memberSync.reconcile());
  }
  assert.equal(memberFiles.data.get(".obsidian/snippets/team.css"), "/* fighting plugin */");
  assert.equal(member.orbit.problems.filter(p => p.where === "config.loop-stop").length, 1);

  let sharedLines: readonly unknown[] = [], revertLines: readonly unknown[] = [];
  const stopPartA = drawSharedPart(member.orbit.me)(member.orbit.me, lines => { sharedLines = lines; });
  const stopPartB = drawRevertAppearancePart(member.orbit.me)(member.orbit.me, lines => { revertLines = lines; });
  await world.run();
  assert.equal(sharedLines.length, 1);
  assert.equal(revertLines.length, 1);
  stopPartA?.();
  stopPartB?.();

  await world.finish(member.orbit.me.call(revertAppearance, {}));
  await world.finish(memberSync.reconcile());
  assert.equal(member.orbit.me.setting(keepOwnAppearance), false);
  assert.equal(JSON.parse(memberFiles.data.get(".obsidian/appearance.json")!).cssTheme, "TeamTheme");
  assert.equal(member.orbit.me.get(appearanceState, "here")?.overrides ?? null, null);
  const dummyChange = { is: "create", key: "app.json", set: { kind: "config", content: "{}" }, other: () => null } as Parameters<typeof mayChangeSharedObsidian>[0];
  assert.deepEqual(mayChangeSharedObsidian(dummyChange, { person: "lin", device: "d1", maintains: true, solo: false, now: 0, restores: false }), { yes: true });
  assert.equal(mayChangeSharedObsidian(dummyChange, { person: "ann", device: "d2", maintains: false, solo: false, now: 0, restores: false }).yes, false);
  assert.equal(mayChangeSharedObsidian(dummyChange, { person: "me", device: "d3", maintains: true, solo: true, now: 0, restores: false }).yes, false);

  stopMaint();
  stopMember();
  await maint.close();
  await member.close();
});

test("replayed team Obsidian settings without verified maintainer authority are held and leave local files untouched", { tags: ["config.obsidian-shared"] }, async () => {
  const world = new World(22);
  let verified: Record<string, boolean | null> | null = null;
  const listeners = new Set<() => void>();
  const authority: Maintainers = {
    maintains: person => verified ? (verified[person] ?? false) : null,
    maintained: wrote => {
      const person = wrote.by?.person;
      if (!verified || !person) return null;
      return verified[person] ?? false;
    },
    people: () => verified ? Object.entries(verified).filter(([, ok]) => ok === true).map(([p]) => p) : [],
    administrator: () => null,
    watch: changed => {
      listeners.add(changed);
      return () => { listeners.delete(changed); };
    },
  };
  const guardStubContract = contract({
    id: "guard",
    name: words("Guard"),
    what: words("Guard"),
    gives: [give(maintainersPoint, { id: "guard.maintainers", feature: "guard.maintainer-chain", data: {} })],
  });
  const guardStub: Module = {
    of: guardStubContract,
    load: async () => ({ default: implement(guardStubContract, () => ({ gives: { "guard.maintainers": authority } })) }),
  };
  const configMod: Module = {
    of: config,
    load: async () => ({
      default: implement(config, () => ({
        operations: {
          open: async () => {},
          beginStart: () => ({ show: false, again: false, settings: [] }),
          finishStart: () => {},
          shareObsidian: shareObsidianHandler,
          saveAppearanceState: saveAppearanceStateHandler,
          revertAppearance: revertAppearanceHandler,
        },
        gives: { "config.setting-rows": { explain() { throw new Error("Unexpected setting explanation"); }, draw() { throw new Error("Unexpected settings view"); } }, "config.shared": () => {}, "config.revert-appearance": () => {} },
      })),
    }),
  };

  const member = new Device(world, [guardStub, configMod], "ann");
  const base = member.setup();
  member.setup = () => ({ ...base, workspace: { kind: "team", name: "Team" } });
  await member.open();

  const files = memoryObsidianFiles({ ".obsidian/app.json": JSON.stringify({ strictLineBreaks: false }) });
  const sync = new ObsidianConfigSync({
    authority,
    stay: member.orbit.me,
    files,
    role: () => "member",
    now: () => world.now,
    report: (w, e) => member.orbit.report(w, e),
  });
  const stop = sync.watch();
  await world.run();

  await world.finish(member.orbit.store.commit({
    by: { person: "mallory" },
    via: "window",
    op: "foreign.replay",
    do: [{ in: sharedObsidian.id, id: "app.json", seen: [], set: { kind: "config", content: JSON.stringify({ strictLineBreaks: true }) } }],
  }));
  await world.finish(sync.reconcile());
  assert.equal(JSON.parse(files.data.get(".obsidian/app.json")!).strictLineBreaks, false);

  verified = { lin: true, mallory: false, ann: false };
  for (const fn of listeners) fn();
  await world.run();
  await world.finish(sync.reconcile());
  assert.equal(JSON.parse(files.data.get(".obsidian/app.json")!).strictLineBreaks, false);

  const prevAct = member.orbit.me.get(sharedObsidian, "app.json")!.$.last.act;
  await world.finish(member.orbit.store.commit({
    by: { person: "lin" },
    via: "window",
    op: "foreign.replay",
    do: [{ in: sharedObsidian.id, id: "app.json", seen: [prevAct], set: { kind: "config", content: JSON.stringify({ strictLineBreaks: true }) } }],
  }));
  await world.run();
  await world.finish(sync.reconcile());
  assert.equal(JSON.parse(files.data.get(".obsidian/app.json")!).strictLineBreaks, true);

  stop();
  await member.close();
});
