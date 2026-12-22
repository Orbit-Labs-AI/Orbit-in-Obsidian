import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createTeam, build, release, file, syncFile, SYNC, LIST, APP } from "./held-device.mjs";

const MAIN = file("tasks"), SELF = file("orbit-sync"), GALLERY = file("gallery"), SNIPPET = ".obsidian/snippets/team.css";
const both = version => release({ tasks: version, "orbit-sync": version }), versionOf = text => text?.trim().split(" ").at(-1);

function leaveEarlierRecords({ s }, device, maintainers) {
  const head = s.git(device.dir, "rev-parse", "HEAD").trim(), list = s.git(device.dir, "log", "-1", "--format=%H", "--", SYNC).trim();
  device.write(".obsidian/plugins/orbit-sync/config-state.json", JSON.stringify({ schema: 1, base: {}, reported: {}, maintainers, appearance: null }));
  device.write(".git/orbit-sync/trust-cache.json", JSON.stringify({
    schema: 1, rules: 1, scope: "1:.obsidian", head, roster: "", maintainers, headTops: null,
    who: [[SYNC, { trusted: true, login: "maint", sha: list }]], facts: [], tracked: [], manifests: null, texts: [], disk: [],
  }));
}

for (const [who, login, offline] of [["the present maintainer", "newmaint", false], ["a maintainer's device that was off during the hand-over", "newmaint", true], ["the maintainer who retired", "maint", false], ["a member", "bob", false]]) {
  test(`a device that comes from an earlier build keeps every plugin, follows the maintainers and commits nothing (${who})`, async t => {
    const team = createTeam({ [SYNC]: syncFile(["maint"]), [LIST]: JSON.stringify(["tasks", "gallery", "orbit-sync"]), ...both("v1"), [APP]: "{\"a\":1}", [SNIPPET]: ".a{}\n" });
    t.after(() => team.cleanup());
    team.push("a member builds a plugin", build("gallery", "v1").files, "carol");
    team.push("a second maintainer", { [SYNC]: syncFile(["maint", "newmaint"]) });
    const device = team.device("one", { login, enabled: ["tasks", "gallery"] });
    if (offline) leaveEarlierRecords(team, device, ["maint", "newmaint"]);
    team.push("the first maintainer retires", { [SYNC]: syncFile(["newmaint"]) });
    if (!offline) { device.pullOnly(); leaveEarlierRecords(team, device, ["newmaint"]); }
    team.push("the update", both("v2"), "newmaint");
    device.pullOnly();
    await device.start();
    for (const expected of ["v2", "v3"]) {
      if (expected === "v3") team.push("the next update", both("v3"), "newmaint");
      await device.cycle();
      assert.deepEqual([MAIN, SELF, GALLERY].map(p => versionOf(device.read(p))), [expected, expected, "v1"]);
      for (const p of [APP, SNIPPET, MAIN, SELF]) assert.equal((await device.config.authorship(p)).trusted, true, p);
      assert.deepEqual([device.config.trustedMaintainers(), device.config.role, device.config.problems.has("maintainer-history")], [["newmaint"], login === "newmaint" ? "maintainer" : "member", false]);
      await device.restart();
    }
    assert.equal(fs.existsSync(path.join(device.dir, ".git/orbit-sync/kept")), false);
    assert.equal(team.s.git(team.s.remote, "log", "-1", "--format=%s", "collab").trim(), "the next update");
  });
}
