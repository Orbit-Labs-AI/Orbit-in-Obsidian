import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

import { createTeam } from "../devices.mjs";
import { GIT_FAILURES } from "../git.mjs";

const NOTE = { "README.md": "init\n", "notes/a.md": "one\ntwo\nthree\n" };

describe("devices with the real Orbit Sync engine", () => {
  it("carries a note from one device to the others, and each device keeps its own clock", async t => {
    const team = await createTeam(t, { devices: ["maint", { name: "phone", login: "bob", offsetMs: 90_000 }], files: NOTE });
    const [maint, phone] = team.devices;
    maint.write("notes/b.md", "from maint\n");
    await team.run(["maint", "phone"]);
    assert.equal(phone.text("notes/b.md"), "from maint\n");
    phone.edit("notes/b.md", text => `${text}from the phone\n`);
    await phone.sync();
    const [author, date] = team.lab.git(team.lab.remote, "log", "-1", "--format=%an|%cI", "collab").trim().split("|");
    assert.equal(author, "bob");
    assert.equal(Date.parse(date) - Math.floor(team.clock.now() / 1000) * 1000, 90_000);
  });

  it("three devices that edit the same notes at random converge, and no line that nobody removed is lost", async t => {
    const team = await createTeam(t, { files: NOTE });
    await team.random({ seed: 4, steps: 24 });
    await team.converged();
    team.nothingLost();
    team.noLocks();
  });

  it("two edits of one line both survive: one in the note, one in a conflict record", async t => {
    const team = await createTeam(t, { devices: ["maint", "bob"], files: NOTE });
    team.device("maint").edit("notes/a.md", text => text.replace("two", "two as maint wants it"));
    team.device("bob").edit("notes/a.md", text => text.replace("two", "two as bob wants it"));
    await team.converged();
    team.nothingLost();
    assert.doesNotMatch(team.device("bob").text("notes/a.md"), /^(?:<{7}|={7}|>{7})/m);
    assert.equal(team.lab.remotePaths().filter(path => path.includes("/conflicts/")).length, 1);
  });

  it("goes on by itself after a failed push", async t => {
    const team = await createTeam(t, { devices: ["maint", "bob"], files: NOTE });
    const bob = team.device("bob");
    await bob.sync();
    bob.faults.fail("git push", { code: GIT_FAILURES.offline });
    bob.write("notes/b.md", "written offline\n");
    assert.equal((await bob.sync()).state, "offline");
    await team.converged();
    assert.equal(team.device("maint").text("notes/b.md"), "written offline\n");
    bob.faults.assertUsed();
  });

  it("ends its devices before it deletes their folders, so no running Git writes into a folder that is gone", async t => {
    const endings = [];
    const team = await createTeam({ after: work => endings.push(work) }, { devices: ["maint"], files: NOTE });
    t.after(team.lab.dispose);
    const [device] = team.devices;
    const { end } = device;
    let folderWasThere = null;
    device.end = () => { folderWasThere = existsSync(device.folder); end(); };
    assert.equal(endings.length, 1, "one hook, because Node runs the hooks in the order in which they were added");
    endings[0]();
    assert.deepEqual([folderWasThere, existsSync(team.lab.root)], [true, false]);
  });
});
