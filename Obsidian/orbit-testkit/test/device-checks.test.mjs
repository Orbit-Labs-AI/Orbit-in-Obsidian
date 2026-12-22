import { describe, it } from "node:test";
import assert from "node:assert/strict";
import nodeFs from "node:fs";
import nodePath from "node:path";

import { createTeam } from "../devices.mjs";
import { GIT_FAILURES } from "../git.mjs";

const NOTE = { "README.md": "init\n", "notes/a.md": "one\ntwo\nthree\n" };

describe("the checks of a team notice what went wrong", () => {
  const pair = t => createTeam(t, { devices: ["maint", "bob"], files: NOTE });

  it("a line that a program dropped, and not one that a member removed", async t => {
    const team = await pair(t);
    const bob = team.device("bob");
    bob.edit("notes/a.md", text => `${text}a line of bob\nanother one\n`);
    bob.edit("notes/a.md", text => text.replace("another one\n", ""));
    await team.converged();
    team.nothingLost();
    for (const device of team.devices) device.disk.outside.write("notes/a.md", NOTE["notes/a.md"]);
    assert.throws(() => team.nothingLost(), /bob wrote \\?"a line of bob\\?" in notes\/a\.md/);
  });

  it("devices that do not agree, with the state of each", async t => {
    const team = await pair(t);
    team.device("bob").faults.fail("git push", { times: Infinity, code: GIT_FAILURES.auth });
    team.device("bob").write("notes/b.md", "never leaves\n");
    await assert.rejects(team.settle({ rounds: 2 }), /do not agree after 2 rounds[\s\S]*bob: \{"state":"auth"/);
  });

  it("a lock, an unfinished merge and a file that must not change", async t => {
    const team = await pair(t);
    await team.converged();
    team.unchanged("notes/a.md", NOTE["notes/a.md"]);
    assert.throws(() => team.unchanged("notes/a.md", "something else"), /notes\/a\.md changed in the team's repository/);
    const inside = nodePath.join(team.device("bob").folder, ".git");
    nodeFs.writeFileSync(nodePath.join(inside, "MERGE_HEAD"), "");
    assert.throws(() => team.noLocks(), /bob left an unfinished step behind/);
    nodeFs.writeFileSync(nodePath.join(inside, "index.lock"), "");
    assert.throws(() => team.noLocks(), /A Git lock was left/);
  });

  it("a failing random walk names its seed and tells its story", async t => {
    const team = await pair(t);
    const act = device => { throw new Error(`${device.name} met the planted defect`); };
    await assert.rejects(team.random({ seed: 3, steps: 30, act }), /ORBIT_SEED=3, 30 steps\)[\s\S]*met the planted defect[\s\S]*The story:/);
  });
});
