import test from "node:test";
import assert from "node:assert/strict";
import { createTeam, release, file, syncFile, SYNC, LIST, APP } from "./held-device.mjs";
import { require } from "./config-fixtures.mjs";

const { t } = require("../../orbit-core/runtime/i18n");
const MAIN = file("tasks"), alpha = { alpha: { policy: "local" } }, beta = { beta: { policy: "local" } };
const members = ["maint", "carol", "dave", "bob"].map(id => ({ id, label: id }));

async function meeting(test, { start, onBranch: [author, list], offline: [other, ...theirs], inCharge }) {
  const team = createTeam({ [SYNC]: syncFile(start), [LIST]: JSON.stringify(["tasks"]), ...release({ tasks: "v1" }), [APP]: "{\"a\":1}" });
  test.after(() => team.cleanup());
  const open = (name, login) => team.device(name, { login, enabled: ["tasks"], members }), late = open("late", other);
  team.push("on the team's branch", { [SYNC]: syncFile(list) }, author);
  late.write(SYNC, syncFile(...theirs));
  team.s.env.GIT_COMMITTER_DATE = new Date(Date.now() + 60000).toISOString();
  team.s.git(late.dir, "commit", "-qam", "written later, while this device was offline");
  delete team.s.env.GIT_COMMITTER_DATE;
  const maintainer = await open("maintainer", inCharge).start(), member = await open("member", "bob").start(), devices = [await late.start(), maintainer, member];
  const everywhere = async read => { for (let round = 0; round < 2; round++) for (const device of devices) await device.cycle(); return devices.map(read); };
  return { team, maintainer, everywhere };
}
const maintainers = device => device.config.trustedMaintainers().join(), all = value => [value, value, value];
const parsed = text => { const { maintainers, plugins } = JSON.parse(text); return [maintainers.join(), Object.keys(plugins).join()]; };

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

test("a maintainer who was taken off does not come back with his own late change of the file, and everybody gets the team's version back", async t => {
  const { team, everywhere } = await meeting(t, { start: ["maint", "carol"], onBranch: ["maint", ["maint"]], offline: ["carol", ["maint", "carol"], alpha], inCharge: "maint" });
  assert.deepEqual(await everywhere(maintainers), all("maint"));
  assert.deepEqual(parsed(team.remote(SYNC)), ["maint", ""]);
  assert.deepEqual(await everywhere(device => parsed(device.read(SYNC)).join()), all("maint,"));
});

test("a maintainer who was named in place of another one is in charge on every device once the version with his name is back, whatever the other one's late change was", async t => {
  const { team, everywhere } = await meeting(t, { start: ["maint", "carol"], onBranch: ["maint", ["maint", "dave"]], offline: ["carol", ["maint", "carol"], alpha], inCharge: "maint" });
  await everywhere(maintainers);
  assert.deepEqual(await everywhere(maintainers), all("maint,dave"));
  assert.deepEqual(parsed(team.remote(SYNC)), ["maint,dave", ""]);
});

test("two maintainers who took each other off both stay in charge, no device decides it by itself, and the first one who saves the list settles it", async test => {
  const { team, maintainer, everywhere } = await meeting(test, { start: ["maint", "carol"], onBranch: ["maint", ["maint"]], offline: ["carol", ["carol"], alpha], inCharge: "maint" });
  assert.deepEqual(await everywhere(maintainers), all("carol,maint"));
  const text = t("Two versions of {path} name different maintainers, so {maintainers} are in charge for now. One of them has to save the file with the right list.", { path: SYNC, maintainers: "@carol, @maint" });
  assert.deepEqual(await everywhere(device => [...device.config.problems.values()]), all([text]));
  assert.deepEqual(parsed(team.remote(SYNC)), ["carol", "alpha"], "the file stays as it was merged");
  maintainer.write(SYNC, syncFile(["maint", "carol"]));
  assert.deepEqual(await everywhere(maintainers), all("maint,carol"));
  assert.deepEqual(await everywhere(device => device.config.problems.size), all(0));
});
