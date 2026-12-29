import assert from "node:assert/strict";
import { test } from "node:test";
import { contract, implement, offer, Orbit, updateSettings, collection, key, text, files, type Json, type Module } from "../../../src/kernel/index.ts";
import { oldKinds, oldWriter, type OldKind } from "../../../src/contracts/old-records.ts";
import { listRemarks, oldVersion, start, transferStatus, transferModule } from "../../../src/contracts/transfer.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { surroundings } from "../../../src/contracts/services.ts";
import { transport } from "../../../src/contracts/sync.ts";
import { hostDevice } from "../../../src/platform/host/form.ts";
import { modules } from "../../../src/modules/index.ts";
import { Switch } from "../../../src/modules/transfer/engine.ts";
import { TEAM_LEGACY_PLUGINS, PERSONAL_LEGACY_PLUGINS } from "../../../src/modules/transfer/plugins.ts";
import { planLegacySettings } from "../../../src/modules/transfer/legacy-settings.ts";
import { World, Device as TestDevice } from "../../kit/world/world.ts";

const findSetting = (id: string) => modules.flatMap(m => m.of.settings ?? []).find(s => s.id === id)!;

const obsidianLocal = (entries: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, JSON.stringify(value)]));

function makeTransferDevice(ids: readonly string[], initFiles: Record<string, unknown> = {}, initStorage: Record<string, string> = {}) {
  const map = new Map<string, string>([[".obsidian/community-plugins.json", JSON.stringify(["outside", "orbit"])]]);
  for (const [k, v] of Object.entries(initFiles)) map.set(k, typeof v === "string" ? v : JSON.stringify(v));
  const storage: Record<string, string> = { ...initStorage };
  let local: import("../../../src/contracts/transfer.ts").Kept | undefined;
  const machine = {
    config: ".obsidian", installed: () => [...ids], live: () => [] as string[], unsupported: () => false, desktop: true,
    support: {}, busy: () => "", current: () => true,
    read: async (p: string) => map.get(p) ?? null,
    exists: async (p: string) => map.has(p) || [...map.keys()].some(k => k.startsWith(p + "/")),
    async replace(p: string, _b: string, a: string, check: () => void) { check(); map.set(p, a); },
    async save(v: import("../../../src/contracts/transfer.ts").Kept) { local = structuredClone(v); },
    async saved() { return structuredClone(local); },
    local: (fn: (k: string) => boolean) => Object.fromEntries(Object.entries(storage).filter(([k]) => fn(k))),
    reload: () => {}, refreshKeys: async () => {},
  };
  return { map, storage, machine, getSaved: () => local };
}

async function openFull(kind: "team" | "solo", person: string, role?: "maintainer", extraServices: readonly unknown[] = []) {
  const world = new World(17), dev = new TestDevice(world, modules, person);
  const orbit = await world.finish(Orbit.open(dev.host(), modules, {
    ...dev.setup(), workspace: { kind, name: "Test" }, person, language: "en",
    environment: { device: "computer", ...(role ? { role } : {}) },
    services: [...(dev.setup().services ?? []), ...extraServices] as never,
  }));
  await world.finish(orbit.still());
  return { world, orbit, close: () => world.finish(orbit.close()) };
}

const fakeTransport = {
  state: { phase: "settled" as const, waiting: 0, since: "2026-09-15T12:00:00.000Z", says: null, cause: null },
  watch: () => () => {}, held: () => new Map(), choices: () => null, choose: async () => false, keepBranch: async () => false,
  followAgain: async () => false, place: () => null, use() {}, nudge() {}, suspend() {}, async drained() {}, async now() {},
};

test("B1: clean dev.23 team and Personal vaults complete whole and done without unknown remarks", { tags: ["transfer.import-records"] }, async t => {
  const teamSource = new Map([
    ["Collaboration/store.json", JSON.stringify({ schema: 1, layout: 2 })],
    ["Collaboration/team/members.json", JSON.stringify({ schema: 1, members: [{ id: "ada", label: "Ada" }] })],
    ["Collaboration/team/scope.json", JSON.stringify({ version: 1, rosterSource: "", watchedFolders: [""], excludedFolders: ["Templates"] })],
    ["Collaboration/team/team.json", JSON.stringify({ schema: 1, tieBreaker: "", decisionFormat: 2 })],
    ["Collaboration/state/devices/dev1.json", JSON.stringify({ schema: 1, device: "dev1", login: "ada", build: "0.1.0-dev.23", decisionFormat: 2 })],
    ["Collaboration/records/tasks.base", "views: []"],
    ["Notes/plan.md", "# Plan\n"],
  ]);
  const vault = {
    *all() { for (const [path, text] of teamSource) yield { path, bytes: text.length, changed: 1, folder: false }; },
    get(path: string) { return teamSource.has(path) ? { path, bytes: 10, changed: 1, folder: false } : undefined; },
    read: async (p: string) => teamSource.get(p), bytes: async (p: string) => new TextEncoder().encode(teamSource.get(p)),
    write: async () => true, move: async () => false, trash: async () => {},
  };
  const k = await openFull("team", "gh-ada", "maintainer", [
    offer(files, { for: () => vault as never }),
    offer(surroundings, { ...hostDevice({ isPhone: false }), app: "1.16", language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier: "git" }),
    offer(transport, fakeTransport as never),
    offer(oldVersion, {
      records: async () => ({ store: "team" as const, host: { paths: () => teamSource.keys(), roster: [{ login: "ada", label: "Ada" }], read: async (p: string) => teamSource.get(p) } }),
      read: async (p: string) => teamSource.get(p) ?? null, devices: async () => [],
    }),
  ]);
  t.after(() => k.close());
  await k.world.finish(k.orbit.part("sync").start());
  await k.world.finish(k.orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  await k.world.finish(k.orbit.me.call(updateSettings, { set: { [privateFolder.id]: "Private" }, for: "team" }));
  const r1 = (await k.world.finish(k.orbit.me.call(start, {}, { press: k.orbit.press() }))).out;
  assert.equal(r1.whole, true);
  assert.equal(r1.looks, 0);
  assert.equal((await k.world.finish(k.orbit.me.call(transferStatus, {}))).out.is, "done");
  const r2 = (await k.world.finish(k.orbit.me.call(start, {}, { press: k.orbit.press() }))).out;
  assert.equal(r2.whole, true);
  assert.equal((await k.world.finish(k.orbit.me.call(transferStatus, {}))).out.is, "done");

  const personalSource = new Map([
    ["Orbit/store.json", JSON.stringify({ schema: 1, layout: 1, store: "orbit-personal" })],
    ["Orbit/data/scope.json", JSON.stringify({ version: 1, watchedFolders: [""], excludedFolders: [] })],
    ["Orbit/data/devices/dev1.json", JSON.stringify({ schema: 1, device: "dev1", build: "0.0.12" })],
    ["Notes/note.md", "# Note\n"],
  ]);
  const kp = await openFull("solo", "me", undefined, [
    offer(oldVersion, {
      records: async () => ({ store: "personal" as const, host: { paths: () => personalSource.keys(), roster: [], read: async (p: string) => personalSource.get(p) } }),
      read: async (p: string) => personalSource.get(p) ?? null, devices: async () => [],
    }),
  ]);
  t.after(() => kp.close());
  const rp = (await kp.world.finish(kp.orbit.me.call(start, {}, { press: kp.orbit.press() }))).out;
  assert.equal(rp.whole, true);
  assert.equal((await kp.world.finish(kp.orbit.me.call(transferStatus, {}))).out.is, "done");
});

test("B2: non-maintainer team member migrates person/device settings cleanly and saves sources without team writes", { tags: ["transfer.plugin-takeover"] }, async t => {
  const dA = makeTransferDevice(TEAM_LEGACY_PLUGINS, {
    "Tools/obsidian/access.json": { schema: 1, enforce: true, rules: {} },
    ".obsidian/plugins/orbit-diagrams/data.json": { theme: false },
    ".obsidian/plugins/orbit-comments/data.json": { marginWidth: 340 },
  });
  const kA = await openFull("team", "gh-bob", undefined);
  t.after(() => kA.close());
  await kA.world.finish(new Switch(dA.machine).awake(kA.orbit.me));
  assert.ok(dA.getSaved()?.sources?.length);
  assert.equal(kA.orbit.me.setting(findSetting("diagram.orbit-theme")), false);
  assert.equal(kA.orbit.me.setting(findSetting("comment.margin-width")), 340);
  assert.equal(kA.orbit.me.explain(findSetting("access.enforce-rules")).from, "normal");

  const dB = makeTransferDevice(TEAM_LEGACY_PLUGINS, {
    ".obsidian/plugins/orbit-tweet-card/data.json": { settings: { width: 640, skipArchive: true } },
    ".obsidian/plugins/orbit-diagrams/data.json": { theme: false },
  });
  const kB = await openFull("team", "gh-bob", undefined);
  t.after(() => kB.close());
  await kB.world.finish(new Switch(dB.machine).awake(kB.orbit.me));
  assert.ok(dB.getSaved()?.sources?.length);
  assert.equal(kB.orbit.me.setting(findSetting("card.width")), 640);
  assert.equal(kB.orbit.me.setting(findSetting("diagram.orbit-theme")), false);
  assert.equal(kB.orbit.me.explain(findSetting("card.show-in-archive")).from, "normal");
});

test("B3: authentic dev.23 localStorage settings migrate from their real storage keys scoped to the active account", { tags: ["transfer.plugin-takeover"] }, async t => {
  const d = makeTransferDevice(TEAM_LEGACY_PLUGINS, {
    ".obsidian/plugins/orbit-notify/data.json": { schema: 1, enabled: true, previews: true, foldMinutes: 45, kinds: { mention: false } },
    ".obsidian/plugins/orbit-projects/data.json": { source: "", openIn: "tab", lastProject: "" },
    ".obsidian/plugins/orbit-comments/data.json": { margin: true, marginAutoFold: true, marginWidth: 320 },
    ".obsidian/plugins/orbit-identity/data.json": { guidePage: "", language: "zh-CN", textWidthDefault: 0, textWidthSlider: false },
  }, obsidianLocal({
    "orbit-notify-device": { openIn: "tab", bulletinOnStart: true },
    "orbit-projects:apiBase": "https://ghe.example.com/api/v3",
    "orbit-projects:device:ada": JSON.stringify({ source: "gh", openIn: "tab", lastProject: "" }),
    "orbit-projects:device:other": JSON.stringify({ source: "token", openIn: "tab" }),
    "orbit-comments-show-resolved:ada": true,
    "orbit-comments-show-resolved:other": false,
    "orbit-identity-text-width": 80,
  }));
  const k = await openFull("team", "gh-ada", "maintainer");
  t.after(() => k.close());
  await k.world.finish(new Switch(d.machine).awake(k.orbit.me));
  assert.equal(k.orbit.me.setting(findSetting("detail.open-notes")), "new");
  assert.equal(k.orbit.me.setting(findSetting("forge.api-address")), "https://ghe.example.com/api/v3");
  assert.equal(k.orbit.me.setting(findSetting("forge.auth-source")), "gh");
  assert.equal(k.orbit.me.setting(findSetting("comment.show-resolved")), true);
  assert.equal(k.orbit.me.setting(findSetting("layout.text-width-default")), 1500);
  assert.equal(d.getSaved()?.localGuide, undefined);
});

test("B4: unverified protection.json never sets guard.private-folder and solo never takes team-only settings", { tags: ["transfer.plugin-takeover"] }, async t => {
  const d = makeTransferDevice(["orbit-identity", "orbit-split-explorer"], {
    "Tools/obsidian/protection.json": { schema: 1, privateFolder: "" },
    ".obsidian/plugins/orbit-identity/data.json": { memberRoot: "LeftoverTeamMembers", weeklyFolder: "Leftover/{name}" },
    ".obsidian/plugins/orbit-split-explorer/data.json": { archive: "LeftoverArchive", property: "leftover_prop" },
  });
  const k = await openFull("solo", "me", undefined);
  t.after(() => k.close());
  await k.world.finish(new Switch(d.machine).awake(k.orbit.me));
  assert.ok(d.getSaved()?.sources?.length);
  assert.equal(k.orbit.me.explain(findSetting("guard.private-folder")).from, "normal");
  assert.equal(k.orbit.me.explain(findSetting("identity.member-folder")).from, "normal");
  assert.equal(k.orbit.me.explain(findSetting("lifecycle.archive-folder")).from, "normal");
  assert.equal(k.orbit.me.explain(findSetting("split.section-property")).from, "normal");

  const team = makeTransferDevice(TEAM_LEGACY_PLUGINS, { "Tools/obsidian/protection.json": { schema: 1, privateFolder: "EvilUnverified" } });
  const kt = await openFull("team", "gh-ada", "maintainer");
  t.after(() => kt.close());
  await kt.world.finish(new Switch(team.machine).awake(kt.orbit.me));
  assert.equal(kt.orbit.me.explain(findSetting("guard.private-folder")).from, "normal");
});

test("Shoulds: invalid archive, malformed width storage and shared blocked values refuse atomically; defaults preserved", { tags: ["transfer.plugin-takeover"] }, () => {
  const base = { sync: new Map(), local: {}, ids: ["orbit-split-explorer"], team: true, line: "team" as const };
  assert.throws(() => planLegacySettings({ ...base, data: new Map([["orbit-split-explorer", { archive: "../outside" }]]) }), { code: "unreadable" });
  assert.throws(() => planLegacySettings({
    data: new Map(), sync: new Map(), local: obsidianLocal({ "orbit-text-width": "not-a-number" }), ids: ["orbit-personal"], team: false, line: "personal",
  }), { code: "unreadable" });
  assert.throws(() => planLegacySettings({
    ...base, ids: ["orbit-board"], data: new Map(), teamScope: { rosterSource: "/Users/alice/roster.md" },
  }), { code: "unreadable" });

  const emptyScope = planLegacySettings({
    data: new Map(), sync: new Map(), personalScope: { version: 1, watchedFolders: [""], excludedFolders: [] },
    local: {}, ids: ["orbit-personal"], team: false, line: "personal",
  });
  assert.equal(emptyScope.settings.some(s => s.option.id === "document.excluded-folders"), false);

  const soloTeamOnly = planLegacySettings({
    data: new Map([["orbit-identity", { memberRoot: "People", guidePage: "" }]]), sync: new Map(), local: {},
    ids: ["orbit-identity"], team: false, line: "personal",
  });
  assert.equal(soloTeamOnly.settings.some(s => s.option.when?.workspace === "team"), false);
});

test("Should: private deferred later fields never report a run whole and done", { tags: ["transfer.import-records"] }, async t => {
  const feature = "transfer.import-records", name = { zh: "原记录", en: "Previous records" };
  const rows = collection({ id: "sample.later", feature, oldRights: {}, key: { entry: key("entry") }, fields: { title: text(200) } });
  const writer = oldWriter(rows, feature);
  const { give } = await import("../../../src/kernel/index.ts");
  const sample = contract({ id: "samplelater", name, collections: [rows], operations: { team: writer.team, solo: writer.solo },
    gives: [give(oldKinds, { id: "sample.later.old", feature, data: { feature } })] });
  const one: OldKind<typeof rows> = {
    feature, writer, accepts: path => path === "Orbit/data/later.json",
    async *read() {
      yield { key: "entry:later", private: true, later: { repeat: "weekly" }, record: { from: "personal", place: "Orbit/data/later.json", values: { title: "Private recurring" } } };
    },
  };
  const world = new World(), device = new TestDevice(world, [
    { of: transferModule, load: () => import("../../../src/modules/transfer/index.ts") },
    { of: sample, load: async () => ({ default: implement(sample, () => ({ operations: { team: writer.take, solo: writer.take }, gives: { "sample.later.old": one } })) }) },
  ] as Module[]);
  device.setup = () => ({ person: "me", workspace: { kind: "solo", name: "Test" }, services: [offer(oldVersion, {
    async records() { return { store: "personal" as const, host: { paths: () => ["Orbit/data/later.json"], roster: [], read: async () => "{}" } }; },
    read: async () => "{}", devices: async () => [],
  })] });
  const orbit = await device.open();
  t.after(() => device.close());
  const res = (await world.finish(orbit.me.call(start, {}, { press: orbit.press() }))).out;
  assert.equal(res.whole, false);
  assert.notEqual((await world.finish(orbit.me.call(transferStatus, {}))).out.is, "done");
});

function scanVaultFixture(source: Map<string, string>) {
  return {
    *all() { for (const [path, text] of source) yield { path, bytes: text.length, changed: 1, folder: false }; },
    get(path: string) { return source.has(path) ? { path, bytes: 10, changed: 1, folder: false } : undefined; },
    read: async (p: string) => source.get(p), bytes: async (p: string) => new TextEncoder().encode(source.get(p)),
    write: async () => true, move: async () => false, trash: async () => {},
  };
}

async function runTeamScan(t: import("node:test").TestContext, source: Map<string, string>, person = "gh-ada") {
  const k = await openFull("team", person, "maintainer", [
    offer(files, { for: () => scanVaultFixture(source) as never }),
    offer(surroundings, { ...hostDevice({ isPhone: false }), app: "1.16", language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier: "git" }),
    offer(transport, fakeTransport as never),
    offer(oldVersion, {
      records: async () => ({ store: "team" as const, host: { paths: () => source.keys(), roster: [{ login: "ada", label: "Ada" }], read: async (p: string) => source.get(p) } }),
      read: async (p: string) => source.get(p) ?? null, devices: async () => [],
    }),
  ]);
  t.after(() => k.close());
  await k.world.finish(k.orbit.part("sync").start());
  await k.world.finish(k.orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  await k.world.finish(k.orbit.me.call(updateSettings, { set: { [privateFolder.id]: "Private" }, for: "team" }));
  const res = (await k.world.finish(k.orbit.me.call(start, {}, { press: k.orbit.press() }))).out;
  const st = (await k.world.finish(k.orbit.me.call(transferStatus, {}))).out;
  const rem = (await k.world.finish(k.orbit.me.call(listRemarks, {}))).out.remarks;
  return { res, st, rem };
}

test("R2 rule 1: every old localStorage value goes through Obsidian JSON decode, double-encoded strings and null resets", { tags: ["transfer.plugin-takeover"] }, async t => {
  const d = makeTransferDevice(TEAM_LEGACY_PLUGINS, {
    ".obsidian/plugins/orbit-projects/data.json": { source: "", openIn: "tab" },
  }, obsidianLocal({
    "orbit-projects:apiBase": "https://ghe.example.com/api/v3",
    "orbit-projects:device:ada": JSON.stringify({ source: "gh", openIn: "tab", expectedLogin: "ada" }),
    "orbit-identity-text-width": null,
    "orbit-text-width": null,
  }));
  const k = await openFull("team", "gh-ada", "maintainer");
  t.after(() => k.close());
  await k.world.finish(new Switch(d.machine).awake(k.orbit.me));
  assert.equal(k.orbit.me.setting(findSetting("forge.auth-source")), "gh");
  assert.equal(k.orbit.me.setting(findSetting("forge.api-address")), "https://ghe.example.com/api/v3");
  assert.equal(k.orbit.me.explain(findSetting("layout.text-width-default")).from, "normal");

  const dReset = makeTransferDevice(TEAM_LEGACY_PLUGINS, {}, obsidianLocal({
    "orbit-identity-text-width": null, "orbit-text-width": null, "orbit-projects:apiBase": null,
    "orbit-projects:device:ada": null, "orbit-comments-show-resolved:ada": null, "orbit-notify-device": null,
    "orbit-tweet-card-offline": null, "split-explorer-off": null,
  }));
  const kr = await openFull("team", "gh-ada", "maintainer");
  t.after(() => kr.close());
  await kr.world.finish(new Switch(dReset.machine).awake(kr.orbit.me));
  assert.ok(dReset.getSaved()?.sources?.length);
  assert.equal(kr.orbit.me.explain(findSetting("layout.text-width-default")).from, "normal");
  assert.equal(kr.orbit.me.explain(findSetting("forge.api-address")).from, "normal");
});

test("R2 rule 2: account keys only read for the signed-in person on a shared device in both orders", { tags: ["transfer.plugin-takeover"] }, async t => {
  for (const annFirst of [true, false]) {
    const pairs: [string, unknown][] = [
      ["orbit-projects:device:ann", JSON.stringify({ source: "token" })],
      ["orbit-projects:device:bob", JSON.stringify({ source: "gh" })],
      ["orbit-comments-show-resolved:ann", true],
      ["orbit-comments-show-resolved:bob", false],
    ];
    const ordered = annFirst ? pairs : [...pairs].reverse();
    const storage = obsidianLocal({
      ...Object.fromEntries(ordered),
      "orbit-projects-last-login": annFirst ? "bob" : "ann",
    });
    for (const [person, expectedSource, expectedResolved] of [["gh-bob", "gh", false], ["gh-ann", "token", true]] as const) {
      const d = makeTransferDevice(TEAM_LEGACY_PLUGINS, {}, storage);
      const k = await openFull("team", person, undefined);
      await k.world.finish(new Switch(d.machine).awake(k.orbit.me));
      assert.equal(k.orbit.me.setting(findSetting("forge.auth-source")), expectedSource, person + " annFirst=" + annFirst);
      assert.equal(k.orbit.me.setting(findSetting("comment.show-resolved")), expectedResolved, person + " annFirst=" + annFirst);
      await k.close();
    }
  }

  for (const withDefault of [true, false]) {
    const d = makeTransferDevice(TEAM_LEGACY_PLUGINS, {}, obsidianLocal({
      "orbit-projects-last-login": "ann",
      "orbit-projects:device:ann": JSON.stringify({ source: "token" }),
      ...(withDefault ? { "orbit-projects:device:default": JSON.stringify({ source: "git" }) } : {}),
      "orbit-comments-show-resolved:ann": true,
      "orbit-comments-show-resolved": false,
    }));
    const k = await openFull("team", "gh-bob", undefined);
    await k.world.finish(new Switch(d.machine).awake(k.orbit.me));
    assert.equal(k.orbit.me.setting(findSetting("forge.auth-source")), withDefault ? "git" : "auto");
    assert.equal(k.orbit.me.setting(findSetting("comment.show-resolved")), false);
    await k.close();
  }

  const unknownWho = planLegacySettings({
    data: new Map(), sync: new Map(),
    local: obsidianLocal({ "orbit-projects:device:ann": JSON.stringify({ source: "token" }) }),
    ids: ["orbit-projects"], team: true, line: "team",
  });
  const auth = unknownWho.settings.find(s => s.option.id === "forge.auth-source");
  assert.equal(auth?.value, undefined);
});

test("R2 rule 3: unknown events in .orbit-collab are not hidden, and Agent/collaboration metadata is clean", { tags: ["transfer.import-records"] }, async t => {
  const evId = "12121212-1212-4121-8121-121212121212";
  const alienSource = new Map([
    ["Collaboration/store.json", JSON.stringify({ schema: 1, layout: 2 })],
    ["Collaboration/team/members.json", JSON.stringify({ schema: 1, members: [{ id: "ada", label: "Ada" }] })],
    [".orbit-collab/events/" + evId + ".json", JSON.stringify({
      schema: 1, id: evId, actor: "ada", at: "2026-08-01T10:00:00Z",
      entity: "alien-unknown-record", entityId: "9999", parents: [], patch: { secret: "lost" },
    })],
  ]);
  const alien = await runTeamScan(t, alienSource);
  assert.equal(alien.res.whole, false);
  assert.equal(alien.st.is, "stopped");
  assert.ok(alien.rem.some(r => r.words.includes("alien-unknown-record")), JSON.stringify(alien.rem.map(r => r.words)));

  const agentSource = new Map([
    ["Agent/collaboration/store.json", JSON.stringify({ schema: 1, layout: 1 })],
    ["Agent/collaboration/members.json", JSON.stringify({ schema: 1, members: [{ id: "ada", label: "Ada" }] })],
    ["Agent/collaboration/team/scope.json", JSON.stringify({ version: 1, rosterSource: "", watchedFolders: [""], excludedFolders: ["Templates"] })],
    ["Agent/collaboration/team/team.json", JSON.stringify({ schema: 1, tieBreaker: "", decisionFormat: 2 })],
    ["Agent/collaboration/state/devices/dev1.json", JSON.stringify({ schema: 1, device: "dev1", login: "ada", build: "0.1.0-dev.22", decisionFormat: 2 })],
    ["Agent/collaboration/records/tasks.base", "views: []"],
    ["Notes/plan.md", "# Plan\n"],
  ]);
  const agent = await runTeamScan(t, agentSource);
  assert.equal(agent.res.whole, true);
  assert.equal(agent.st.is, "done");
  assert.equal(agent.rem.filter(r => r.is === "unknown").length, 0);
});

test("R3: unclaimed files are named and stop takeover; team lastLogin never names an account", { tags: ["transfer.import-records", "transfer.plugin-takeover"] }, async t => {
  const conflictId = "73000000-0000-4000-8000-000000000001", pubId = "71000000-0000-4000-8000-000000000001";
  const source = new Map([
    ["Agent/collaboration/store.json", JSON.stringify({ schema: 1, layout: 1 })],
    ["Agent/collaboration/team/members.json", JSON.stringify({ schema: 1, members: [{ id: "ada", label: "Ada" }] })],
    ["Agent/collaboration/state/conflicts/" + conflictId + ".json", JSON.stringify({ schema: 1, id: conflictId })],
    ["collaboration/records/publications/" + pubId + ".json", JSON.stringify({ schema: 1, id: pubId })],
  ]);
  const r = await runTeamScan(t, source);
  assert.equal(r.res.whole, false);
  assert.equal(r.st.is, "stopped");
  const unknownPaths = r.rem.filter(row => row.is === "unknown").map(row => row.path);
  for (const p of [
    "Agent/collaboration/team/members.json",
    "Agent/collaboration/state/conflicts/" + conflictId + ".json",
    "collaboration/records/publications/" + pubId + ".json",
  ]) assert.ok(unknownPaths.includes(p), "expected unknown remark for " + p + ", got " + JSON.stringify(unknownPaths));

  const teamUnknown = planLegacySettings({
    data: new Map(), sync: new Map(),
    local: obsidianLocal({
      "orbit-projects-last-login": "alice",
      "orbit-projects:device:alice": JSON.stringify({ source: "token" }),
      "orbit-comments-show-resolved:alice": true,
    }),
    ids: ["orbit-projects", "orbit-comments"], team: true, line: "team",
  });
  assert.equal(teamUnknown.settings.some(s => s.option.id === "forge.auth-source"), false);
  assert.equal(teamUnknown.settings.some(s => s.option.id === "comment.show-resolved"), false);

  const soloUnknown = planLegacySettings({
    data: new Map(), sync: new Map(),
    local: obsidianLocal({ "orbit-projects-last-login": "alice", "orbit-projects:device:alice": JSON.stringify({ source: "token" }) }),
    ids: ["orbit-projects"], team: false, line: "personal",
  });
  assert.equal(soloUnknown.settings.find(s => s.option.id === "forge.auth-source")?.value, "token");
});
