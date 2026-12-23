import test from "node:test";
import assert from "node:assert/strict";
import { createTeam, build, release, listOf, file, syncFile, SYNC, LIST } from "./held-device.mjs";

const SELF = "orbit-sync", V1 = build("tasks", "v1").files, V2 = build("tasks", "v2").files, V3 = build("tasks", "v3").files, FILES = Object.keys(V1);
const base = { [SYNC]: syncFile(["maint"]), [LIST]: JSON.stringify(["tasks", SELF]), ...release({ tasks: "v1", [SELF]: "v1" }) };
const EVIL = Object.fromEntries(FILES.map(p => [p, `EVIL ${p}\n`]));
const MOST_WRITES = 20;

const afterPull = pull => async device => { await device.config.verifyPulledObsidian(pull.changed, pull.before); await device.config.afterIntegrate(pull.changed, pull.before); };
const onDisk = device => Object.fromEntries(FILES.map(p => [p, device.read(p)]));
const held = device => Object.keys(device.record()?.paths || {}).sort();

function crashes(title, { login, prepare, work = afterPull, check }) {
  test(title, { timeout: 600000 }, async () => {
    const team = createTeam(base);
    try {
      const ready = await team.device("ready", { login, enabled: ["tasks"] }).start("engine first");
      await ready.cycle();
      const pull = await prepare(team, ready), remote = Object.fromEntries(FILES.map(p => [p, team.remote(p)]));
      await ready.quit();
      for (let writes = 0, finished = false; !finished; writes++) {
        assert.ok(writes < MOST_WRITES, "the work comes to an end");
        const device = await team.copyOf(ready, `crash-${writes}`);
        await device.config.ensureState();
        const crash = device.crashBefore(writes);
        await crash.during(() => work(pull)(device));
        finished = !crash.state.dead;
        await device.restart("engine first", { clean: false });
        assert.deepEqual(Object.fromEntries(FILES.map(p => [p, team.remote(p)])), remote, "the team's version stays as it is");
        check(team, device, `a crash before write ${writes + 1}`);
        await device.quit({ clean: false });
      }
    } finally { team.cleanup(); }
  });
}

crashes("a crash anywhere after the pull of an update that the plugin list does not name yet publishes nothing old, and the device keeps what it ran", {
  login: "maint",
  prepare(team, device) { team.push("the update, before its entry in the plugin list", V2); return device.pullOnly(); },
  check(team, device, at) { assert.deepEqual([onDisk(device), held(device)], [V1, [...FILES].sort()], at); },
});

crashes("a device that missed a release keeps the listed build, then finishes the next update even if it crashes while releasing those files", {
  login: "maint",
  async prepare(team, device) {
    team.push("a complete release while the device is offline", release({ tasks: "v2", [SELF]: "v1" }));
    team.push("the next update, before its entry in the plugin list", V3);
    await device.cycle();
    assert.deepEqual(onDisk(device), V2, "the listed build is neither the running build nor HEAD");
    team.push("the plugin list follows", listOf({ tasks: "v3", [SELF]: "v1" }));
    return device.pullOnly();
  },
  check(team, device, at) { assert.deepEqual([onDisk(device), held(device), device.status()], [V3, [], []], at); },
});

crashes("a crash anywhere after the pull of a second forged build leaves none of it on a member's disk after the next start", {
  login: "carol",
  async prepare(team, device) {
    team.push("bob replaces the build", { ...EVIL, [FILES[0]]: "EVIL first\n" }, "bob");
    await device.cycle();
    team.push("bob does it again", EVIL, "bob");
    return device.pullOnly();
  },
  check(team, device, at) { assert.deepEqual(onDisk(device), V1, at); },
});

crashes("a crash anywhere in the update of Orbit Sync itself ends with the update complete and nothing waiting", {
  login: "maint",
  async prepare(team, device) { team.push("the next Orbit Sync", release({ tasks: "v1", [SELF]: "v2" })); await device.cycle("manual", { reloads: false }); },
  work: () => device => device.config.takeOwnUpdate(),
  check(team, device, at) {
    const next = build(SELF, "v2").files;
    assert.deepEqual([Object.fromEntries(Object.keys(next).map(p => [p, device.read(p)])), held(device), device.status(), team.remote(file(SELF))], [next, [], [], next[file(SELF)]], at);
  },
});
