import test from "node:test";
import assert from "node:assert/strict";
import { createTeam, release, file, syncFile, SYNC, LIST, APP } from "./held-device.mjs";
import { require } from "./config-fixtures.mjs";

const { t } = require("../../orbit-core/runtime/i18n");
const MAIN = file("tasks"), alpha = { alpha: { policy: "local" } }, beta = { beta: { policy: "local" } };
const members = ["maint", "carol", "dave", "erin", "bob"].map(id => ({ id, label: id })), tasks = policy => ({ tasks: { policy } });
const OTHER_NAMES = "The list of maintainers in {path} does not match the people in charge ({maintainers}). One of them has to save the file with exactly these names; after that, the list can be changed again.";

function teamOf(test, start, plugins) {
  const team = createTeam({ [SYNC]: syncFile(start, plugins), [LIST]: JSON.stringify(["tasks"]), ...release({ tasks: "v1" }), [APP]: "{\"a\":1}" });
  test.after(() => team.cleanup());
  const everywhere = devices => async read => { for (let round = 0; round < 2; round++) for (const device of devices) await device.cycle(); return devices.map(read); };
  return { team, everywhere, open: (name, login = name) => team.device(name, { login, enabled: ["tasks"], members }) };
}
async function meeting(test, { start, onBranch: [author, list], offline: [other, ...theirs], inCharge }) {
  const { team, everywhere, open } = teamOf(test, start), late = open("late", other);
  team.push("on the team's branch", { [SYNC]: syncFile(list) }, author);
  late.write(SYNC, syncFile(...theirs));
  team.s.env.GIT_COMMITTER_DATE = new Date(Date.now() + 60000).toISOString();
  team.s.git(late.dir, "commit", "-qam", "written later, while this device was offline");
  delete team.s.env.GIT_COMMITTER_DATE;
  const maintainer = await open("maintainer", inCharge).start(), member = await open("member", "bob").start(), devices = [await late.start(), maintainer, member];
  return { team, maintainer, devices, everywhere: everywhere(devices) };
}
const maintainers = device => device.config.trustedMaintainers().join(), all = value => [value, value, value], problems = device => [...device.config.problems.values()];
const parsed = text => { const { maintainers, plugins } = JSON.parse(text); return [maintainers.join(), Object.keys(plugins).join()]; };
const asks = people => all([t(OTHER_NAMES, { path: SYNC, maintainers: people })]);

test("a hand-over stays in force on every device when the former maintainer's other device had changed the same file offline", async t => {
  const { team, maintainer, everywhere } = await meeting(t, { start: ["maint"], onBranch: ["maint", ["dave"]], offline: ["maint", ["maint"], alpha], inCharge: "dave" });
  assert.deepEqual(await everywhere(maintainers), all("dave"));
  assert.deepEqual(parsed(team.remote(SYNC)), ["dave", "alpha"], "both changes stay");
  const seen = JSON.parse(maintainer.read(SYNC));
  maintainer.write(SYNC, syncFile(seen.maintainers, { ...seen.plugins, ...beta }));
  team.push("the new maintainer's release", release({ tasks: "v2" }), "dave");
  assert.deepEqual(await everywhere(maintainers), all("dave"));
  assert.deepEqual(parsed(team.remote(SYNC)), ["dave", "alpha,beta"]);
  assert.deepEqual(await everywhere(device => device.read(MAIN)), all("tasks v2\n"));
});

for (const [who, start, onBranch, stays, online] of [
  ["maintainer hands over to his co-maintainer", ["maint", "carol"], ["maint", ["carol"]], "carol"],
  ["co-maintainer steps down", ["maint", "carol"], ["carol", ["maint"]], "maint"],
  ["maintainer is taken off by the other one", ["maint", "carol"], ["maint", ["maint"], "carol"], "maint"],
  ["maintainer is replaced, and only the new one is online", ["maint", "carol"], ["maint", ["maint", "dave"], "carol"], "maint,dave", "dave"],
]) {
  test(`when a ${who}, a change of the file from the former maintainer's other device neither brings the name back nor gets lost`, async t => {
    const { team, everywhere } = await meeting(t, { start, onBranch, offline: [onBranch[2] || onBranch[0], start, alpha], inCharge: online || stays });
    assert.deepEqual(await everywhere(maintainers), all(stays));
    assert.deepEqual(parsed(team.remote(SYNC)), [stays, "alpha"]);
    assert.deepEqual(await everywhere(device => [parsed(device.read(SYNC)).join(), ...problems(device)]), all([`${stays},alpha`]));
  });
}

test("somebody whom a maintainer took on while he was being taken off is in charge, every device names those in charge, and the first one who saves the list settles it", async t => {
  const { team, maintainer, everywhere } = await meeting(t, { start: ["maint", "carol"], onBranch: ["maint", ["maint"]], offline: ["carol", ["maint", "carol", "erin"]], inCharge: "maint" });
  assert.deepEqual((await everywhere(maintainers)).map(list => list.split(",").sort().join()), all("erin,maint"));
  assert.deepEqual(await everywhere(problems), asks(`@${maintainer.config.trustedMaintainers().join(", @")}`));
  maintainer.write(SYNC, syncFile(["maint"]));
  assert.deepEqual(await everywhere(maintainers), all("maint"));
  assert.deepEqual([parsed(team.remote(SYNC)), await everywhere(problems)], [["maint", ""], all([])]);
});

test("two maintainers who took each other off both stay in charge, no device decides it by itself, every device says so also after a restart, and doing what it asks settles it", async test => {
  const { team, maintainer, devices, everywhere } = await meeting(test, { start: ["maint", "carol"], onBranch: ["maint", ["maint"]], offline: ["carol", ["carol"], alpha], inCharge: "maint" });
  assert.deepEqual(await everywhere(maintainers), all("carol,maint"));
  assert.deepEqual(await everywhere(problems), asks("@carol, @maint"));
  assert.deepEqual(parsed(team.remote(SYNC)), ["carol", "alpha"], "the file stays as it was merged");
  for (const device of devices) await device.restart();
  assert.deepEqual(devices.map(problems), asks("@carol, @maint"));
  maintainer.write(SYNC, syncFile(["maint", "carol"], alpha));
  assert.deepEqual(await everywhere(maintainers), all("carol,maint"));
  assert.deepEqual(await everywhere(problems), all([]));
  maintainer.write(SYNC, syncFile(["maint"], alpha));
  assert.deepEqual(await everywhere(maintainers), all("maint"));
  assert.deepEqual([parsed(team.remote(SYNC)), await everywhere(problems)], [["maint", "alpha"], all([])]);
});

test("the last maintainer cannot empty the list: he stays in charge, every device says so, and nobody writes the file for him", async t => {
  const { team, everywhere, open } = teamOf(t, ["maint"]), maint = await open("maintainer", "maint").start(), devices = [maint, await open("carol").start(), await open("bob").start()], on = everywhere(devices);
  maint.write(SYNC, syncFile([], alpha));
  assert.deepEqual(await on(maintainers), all("maint"));
  assert.deepEqual([await on(problems), parsed(team.remote(SYNC))], [asks("@maint"), ["", "alpha"]]);
  maint.write(SYNC, syncFile(["carol"], alpha));
  assert.deepEqual(await on(maintainers), all("carol"), "naming a successor hands over");
  assert.deepEqual(await on(problems), all([]));
});

test("while the list differs from those in charge, what a member writes into the file is refused, and every device goes on naming those in charge, also when he takes it back", async t => {
  const { team, everywhere, open } = teamOf(t, ["maint"]), maint = await open("maintainer", "maint").start(), on = everywhere([maint, await open("carol").start(), await open("bob").start()]);
  maint.write(SYNC, syncFile([], alpha));
  assert.deepEqual(await on(problems), asks("@maint"));
  const atOdds = team.remote(SYNC), plugins = device => Object.keys(device.config.sync.plugins).join();
  team.push("a member adds a plugin", { [SYNC]: syncFile([], { ...alpha, ...beta }) }, "bob");
  assert.deepEqual([await on(problems), await on(plugins), await on(maintainers)], [asks("@maint"), all("alpha"), all("maint")]);
  team.push("he takes it back", { [SYNC]: atOdds }, "bob");
  assert.deepEqual([await on(problems), await on(plugins), await on(maintainers)], [asks("@maint"), all("alpha"), all("maint")]);
});

test("an older text of the file that a member commits is not approved by the automatic merge on a maintainer's busy device", async test => {
  const { team, open } = teamOf(test, ["maint"], tasks("shared")), policies = device => device.config.sync.plugins.tasks.policy;
  team.push("tasks keeps its settings on each device", { [SYNC]: syncFile(["maint"], tasks("local")) });
  const maint = await open("maintainer", "maint").start(), bob = await open("member", "bob").start();
  team.push("a member commits an old copy of the file", { [SYNC]: syncFile(["maint"], tasks("shared")) }, "bob");
  maint.write("note.md", "written meanwhile\n");
  team.s.git(maint.dir, "add", "note.md");
  team.s.git(maint.dir, "commit", "-qm", "a note, not pushed yet");
  for (let round = 0; round < 3; round++) for (const device of [maint, bob]) await device.cycle();
  assert.deepEqual([maint, bob].map(policies), ["local", "local"]);
  assert.equal(JSON.parse(team.remote(SYNC)).plugins.tasks.policy, "local", "the maintainers' version is back for the team");
});
