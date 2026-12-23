import test from "node:test";
import assert from "node:assert/strict";
import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { configSyncFor, installWindow, notices, pluginManager, policy, syncFile } from "./config-fixtures.mjs";

const DATA = ".obsidian/plugins/alpha/data.json", SHARED = "Tools/obsidian/plugins/alpha.json", MINE = "/Users/me/Exports", OTHER = "C:\\Exports";
const ROLES = ["maintainer", "member"], ENTRY = { policy: "shared", local: [], defaults: {} };

function device(t, role, { team, local, base = team }) {
  const disk = createMemoryDisk({ [SHARED]: JSON.stringify(team), [DATA]: JSON.stringify(local) }), told = notices.length, restore = installWindow();
  const plugins = pluginManager(["alpha"]), { config, app } = configSyncFor(disk.base, { plugins });
  t.after(() => { config.stop(); restore(); disk.end(); });
  app.vault.adapter = createAdapter(disk);
  Object.assign(config, { role, sync: policy.parseSync(syncFile(["maint"], { alpha: { policy: "shared" } })), trustedJson: async () => JSON.parse(disk.text(SHARED)), idle: () => true });
  if (base) config.state.base.alpha = base;
  const at = { config, loads: 0, team: () => JSON.parse(disk.text(SHARED)), data: () => JSON.parse(disk.text(DATA)), texts: () => [disk.text(SHARED), disk.text(DATA)], told: () => notices.slice(told) };
  plugins.plugins.alpha.onExternalSettingsChange = async () => { at.loads++; };
  at.look = async () => { for (let i = 0; i < 3; i++) await config.applySettings("alpha"); };
  at.pull = async value => { disk.outside.write(SHARED, JSON.stringify(value)); await at.look(); };
  at.save = async value => { disk.outside.write(DATA, JSON.stringify(value)); await at.look(); };
  return at;
}

for (const role of ROLES) {
  for (const [name, team, local] of [
    ["a path in a list", { folders: ["Notes", "Work"] }, { folders: ["Notes", MINE, "Work", OTHER] }],
    ["a list of nothing but paths", { folders: [] }, { folders: [MINE, OTHER] }],
    ["a path and a key in the objects of a list", { targets: [{ id: 1, format: "pdf" }, { format: "a4" }] }, { targets: [{ id: 1, format: "pdf", folder: MINE }, { format: "a4", apiToken: "synthetic" }] }],
    ["a key in the place of an empty one", { servers: [{ login: { token: "", user: "x" } }] }, { servers: [{ login: { token: "synthetic", user: "x" } }] }],
    ["a path in a list inside a list", { groups: [{ name: "a", folders: ["Notes"] }, ["x"]] }, { groups: [{ name: "a", folders: [MINE, "Notes"] }, ["x", OTHER]] }],
  ]) test(`${name} stays on a ${role}'s device: nothing is written, sent or told`, async t => {
    const at = device(t, role, { team, local }), before = at.texts();
    await at.look();
    assert.deepEqual([at.texts(), at.loads, at.told()], [before, 0, []]);
    assert.equal(at.config.problems.has("unsafe-alpha"), role === "maintainer", "the status names what a maintainer did not share");
  });

  test(`a path in a list stays on a ${role}'s device when a pull changes the list, and the colleague's change stays with the team`, async t => {
    const at = device(t, role, { team: { folders: ["Notes", "Old"], size: 1 }, local: { folders: ["Notes", MINE, "Old"], size: 1 } }), next = { folders: ["New", "Notes", "Work"], size: 2 };
    await at.pull(next);
    assert.deepEqual([at.data(), at.team(), at.loads, at.told()], [{ folders: ["New", "Notes", MINE, "Work"], size: 2 }, next, 1, []]);
  });

  test(`when the team removes a list, a ${role}'s device keeps only its own paths of it and the list does not come back`, async t => {
    const at = device(t, role, { team: { folders: ["Notes"], other: ["x"], size: 1 }, local: { folders: ["Notes", MINE], other: ["x"], size: 1 } });
    await at.pull({ size: 1 });
    assert.deepEqual([at.data(), at.team(), at.told()], [{ folders: [MINE], size: 1 }, { size: 1 }, []]);
    await at.pull({ size: 1, folders: ["Work"] });
    assert.deepEqual([at.data(), at.team()], [{ folders: [MINE, "Work"], size: 1 }, { size: 1, folders: ["Work"] }]);
  });
}

for (const role of ROLES) test(`a value that a colleague shares stays with the team when a ${role}'s device holds a path or a key of its own under the same name, and the device keeps its own`, async t => {
  const mine = { exportFolder: MINE, apiKey: "synthetic", print: { folder: MINE } }, team = { exportFolder: "Exports", apiKey: "", print: { folder: "Print" }, size: 2 };
  const at = device(t, role, { team: { size: 1 }, local: { ...mine, size: 1 } });
  await at.pull(team);
  assert.deepEqual([at.team(), at.data(), at.told()], [team, { ...mine, size: 2 }, []]);
  const { exportFolder, ...rest } = team;
  await at.pull(rest);
  assert.deepEqual([at.team(), at.data(), at.told()], [rest, { ...mine, size: 2 }, []]);
  await at.save({ ...mine, exportFolder: "Mine", size: 2 });
  assert.deepEqual(at.team(), role === "maintainer" ? { ...rest, exportFolder: "Mine" } : rest);
});

for (const role of ROLES) test(`with named keys, a ${role}'s device keeps its own paths under them, and the team keeps its values, through a change and a removal`, async t => {
  const team = { print: { folder: "Print" }, folders: ["Notes"], group: { size: 1 } }, mine = { folder: MINE, margin: 2 }, other = OTHER;
  const at = device(t, role, { team, local: { print: mine, folders: ["Notes", MINE], group: { size: 1, folder: MINE }, other } });
  at.config.sync = policy.parseSync(syncFile(["maint"], { alpha: { policy: "keys", keys: ["print.folder", "folders", "group"] } }));
  await at.look();
  assert.deepEqual(at.team(), team);
  const next = { print: { folder: "Out" }, folders: ["Work", "Notes"], group: { size: 2 } };
  await at.pull(next);
  assert.deepEqual([at.team(), at.data()], [next, { print: mine, folders: ["Work", "Notes", MINE], group: { size: 2, folder: MINE }, other }]);
  await at.pull({ folders: [] });
  assert.deepEqual([at.team(), at.data(), at.told()], [{ folders: [] }, { print: mine, folders: [MINE], group: { folder: MINE }, other }, []]);
});

test("a maintainer's own change of a list goes out without the paths of the device, and the device keeps them", async t => {
  const at = device(t, "maintainer", { team: { folders: ["Notes"] }, local: { folders: ["Notes"] } });
  await at.save({ folders: [MINE, "Notes", "Work"] });
  assert.deepEqual([at.team(), at.data()], [{ folders: ["Notes", "Work"] }, { folders: [MINE, "Notes", "Work"] }]);
  assert.match(at.config.problems.get("unsafe-alpha"), /folders\[0\]/);
  await at.save({ folders: [MINE, "Work"] });
  assert.deepEqual([at.team(), at.data()], [{ folders: ["Work"] }, { folders: [MINE, "Work"] }]);
  await at.save({ folders: ["Work"] });
  assert.deepEqual([at.team(), at.data(), at.config.problems.has("unsafe-alpha")], [{ folders: ["Work"] }, { folders: ["Work"] }, false]);
});

test("a maintainer's change of one entry of a list leaves the value that a colleague shares in another entry, where this device has a path of its own", async t => {
  const own = { id: 1, format: "pdf", folder: MINE }, shared = { ...own, folder: "Exports" }, second = { id: 2, format: "a4" };
  const at = device(t, "maintainer", { team: { targets: [{ id: 1, format: "pdf" }, second] }, local: { targets: [own, second] } });
  await at.pull({ targets: [shared, second] });
  await at.save({ targets: [own, { ...second, format: "png" }] });
  assert.deepEqual([at.team(), at.data()], [{ targets: [shared, { ...second, format: "png" }] }, { targets: [own, { ...second, format: "png" }] }]);
  const texts = at.texts();
  await at.look();
  assert.deepEqual([at.texts(), at.told()], [texts, []]);
  await at.save({ targets: [{ ...own, folder: "Mine" }, second] });
  assert.deepEqual(at.team(), { targets: [{ ...own, folder: "Mine" }, second] });
});

const pdf = { id: 1, format: "pdf" }, a4 = { id: 2, format: "a4" }, TEAM = [{ ...pdf, folder: "Exports" }, a4];
for (const [name, team, local, result] of [
  ["the changed entry itself keeps the team's value", TEAM, [{ ...pdf, format: "png", folder: MINE }, a4], [{ ...pdf, format: "png", folder: "Exports" }, a4]],
  ["the team's value follows its entry to a new place", TEAM, [a4, { id: 3 }, { ...pdf, folder: MINE }], [a4, { id: 3 }, { ...pdf, folder: "Exports" }]],
  ["an entry without a name keeps the team's value when another one is added", [{ format: "pdf", folder: "Exports" }], [{ format: "a4" }, { format: "pdf", folder: MINE }], [{ format: "a4" }, { format: "pdf", folder: "Exports" }]],
  ["the empty field that the team lists for a key stays empty", [{ url: "a", apiKey: "" }], [{ url: "a", apiKey: "synthetic" }, { url: "b" }], [{ url: "a", apiKey: "" }, { url: "b" }]],
  ["a value in a list inside an entry stays", [{ id: 1, to: [{ id: 7, folder: "Exports" }] }], [{ id: 1, to: [{ id: 7, folder: MINE }, { id: 8 }] }], [{ id: 1, to: [{ id: 7, folder: "Exports" }, { id: 8 }] }]],
  ["the value goes with an entry that is removed, and never into another one", TEAM, [a4, { id: 3, format: "pdf", folder: MINE }], [a4, { id: 3, format: "pdf" }]],
  ["a field that is cleared here is cleared for the team", TEAM, [{ ...pdf, folder: "" }, a4], [{ ...pdf, folder: "" }, a4]],
]) test(`in a list that a maintainer changes, ${name}`, async t => {
  const at = device(t, "maintainer", { team: { list: team }, local: { list: team } });
  await at.save({ list: local });
  assert.deepEqual([at.team(), at.data()], [{ list: result }, { list: local }]);
});

test("a list that a member changes goes back with a notice, and a path of the device stays in it", async t => {
  const team = { folders: ["Notes"] }, at = device(t, "member", { team, local: team });
  await at.save({ folders: ["Notes", MINE, "Work"] });
  assert.deepEqual([at.team(), at.data(), at.told().length], [team, { folders: ["Notes", MINE] }, 1]);
});

test("a path that stands in the team's list by mistake leaves the team's file and stays on the device it belongs to", async t => {
  const at = device(t, "maintainer", { team: { folders: ["Notes", MINE] }, local: { folders: ["Notes", MINE] }, base: null });
  await at.look();
  assert.deepEqual([at.team(), at.data()], [{ folders: ["Notes"] }, { folders: ["Notes", MINE] }]);
});

const merged = (local, team) => policy.merge({ list: local }, { list: team }, ENTRY, { list: policy.scrub({ list: local }).value.list }).list;

for (const [name, local, team, result] of [
  ["a path follows the entry before it", ["a", MINE, "b"], ["b", "new", "a"], ["b", "new", "a", MINE]],
  ["a path at the start stays at the start", [MINE, "a"], ["b"], [MINE, "b"]],
  ["a path goes to the end when the entry before it is gone", ["a", MINE], ["b", "c"], ["b", "c", MINE]],
  ["equal entries keep their order and their paths", ["a", MINE, "a", OTHER], ["a", "a"], ["a", MINE, "a", OTHER]],
  ["what an entry keeps here follows it to its new place", [{ ...pdf, folder: MINE }, a4], [a4, pdf], [a4, { ...pdf, folder: MINE }]],
  ["what an entry keeps here stays when the team changes the entry", [a4, { ...pdf, folder: MINE }], [{ id: 1, format: "png" }], [{ id: 1, format: "png", folder: MINE }]],
  ["an entry without a name is known by its place while the list is as long as before", [{ format: "pdf", size: 1, folder: MINE }, MINE], [{ format: "pdf", size: 2 }], [{ format: "pdf", size: 2, folder: MINE }, MINE]],
  ["a key stays in an entry for which the team lists an empty one", [{ url: "a", apiKey: "synthetic" }], [{ url: "b", apiKey: "" }, { url: "a", apiKey: "" }], [{ url: "b", apiKey: "" }, { url: "a", apiKey: "synthetic" }]],
  ["what an entry keeps here goes with the entry, and never into another one", [{ ...pdf, apiToken: "synthetic" }], [{ id: 3, format: "pdf" }], [{ id: 3, format: "pdf" }]],
  ["a program that belongs to an entry stays here", [{ ...pdf, command: "run" }], [a4, pdf], [a4, { ...pdf, command: "run" }]],
]) test(`in a list that comes from the team, ${name}`, () => assert.deepEqual(merged(local, team), result));

test("a group whose name stands for a secret leaves the team's file with what was shared of it", () => {
  const entry = { ...ENTRY, policy: "keys", keys: ["credentials.user"] }, team = { credentials: { user: "synthetic", note: "x" } };
  assert.deepEqual(policy.merge(team, {}, entry, policy.project(team, entry)), { credentials: { note: "x" } });
});

test("a list whose name stands for a secret stays on the device as a whole", () => {
  assert.deepEqual(policy.merge({ tokens: ["synthetic"] }, { tokens: [] }, ENTRY, { tokens: [] }), { tokens: ["synthetic"] });
});

test("a group that the team removes does not come back from a device that keeps a path in it", async t => {
  const at = device(t, "maintainer", { team: { print: { format: "pdf" }, size: 1 }, local: { print: { format: "pdf", folder: MINE }, size: 1 } });
  await at.pull({ size: 1 });
  assert.deepEqual([at.data(), at.team()], [{ print: { folder: MINE }, size: 1 }, { size: 1 }]);
});
