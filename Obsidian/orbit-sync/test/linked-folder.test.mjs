import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { createTeam } from "../../orbit-testkit/devices.mjs";

const TEAM = { "pictures/one.txt": "1\n", "pictures/two.txt": "2\n", "pictures/deep/three.txt": "3\n" };
const FILES = { "README.md": "init\n", "note.md": "note\n", ...TEAM };

async function linked(t) {
  const team = await createTeam(t, { devices: ["bob"], files: FILES }), bob = team.device("bob"), elsewhere = path.join(team.lab.root, "another disk");
  await bob.sync();
  fs.renameSync(path.join(bob.folder, "pictures"), elsewhere);
  fs.symlinkSync(elsewhere, path.join(bob.folder, "pictures"));
  bob.engine.touch("pictures");
  const isLink = () => fs.lstatSync(path.join(bob.folder, "pictures")).isSymbolicLink();
  const shared = () => Object.fromEntries(team.lab.remotePaths().filter(name => name.startsWith("pictures/")).map(name => [name, team.lab.remoteText(name)]));
  const goesOn = async (text, where) => {
    bob.write("note.md", text);
    for (const reason of ["change", "manual"]) assert.equal((await bob.sync(reason)).state, "synced", `${where}: ${bob.status().message} ${bob.status().detail}`);
    assert.equal(team.lab.remoteText("note.md"), text, where);
  };
  return { team, bob, elsewhere, isLink, shared, goesOn, behind: name => fs.readFileSync(path.join(elsewhere, name), "utf8") };
}

describe("a synced folder that a member moves elsewhere and replaces with a link", { skip: process.platform === "win32" }, () => {
  it("stays for the team as it is, and everything else of the device goes on syncing", async t => {
    const { bob, isLink, shared, goesOn } = await linked(t);
    await goesOn("bob works on\n", "after the move");
    assert.deepEqual(shared(), TEAM);
    assert.ok(isLink());
    assert.deepEqual(bob.status().skipped, [{ path: "pictures", reason: "symbolic link" }, { path: "pictures/", reason: "in a folder that is a link on this device; the team keeps it", count: 3 }]);
    assert.equal(bob.engine.dirty, false);
  });

  it("keeps its link and all its files when the team changes, adds and deletes files in it", async t => {
    const { team, bob, isLink, shared, goesOn, behind } = await linked(t);
    await goesOn("bob works on\n", "after the move");
    team.lab.push("maint", { "pictures/one.txt": "1 by the team\n", "pictures/new.txt": "new\n", "pictures/two.txt": null });
    await goesOn("bob works on still\n", "after the pull");
    assert.ok(isLink(), "the link is the member's");
    assert.deepEqual(shared(), { "pictures/deep/three.txt": "3\n", "pictures/new.txt": "new\n", "pictures/one.txt": "1 by the team\n" });
    assert.deepEqual(["one.txt", "two.txt", "deep/three.txt"].map(behind), ["1\n", "2\n", "3\n"], "nothing is written or deleted behind the link");
    assert.deepEqual(bob.paths().filter(name => /conflict|冲突/.test(name)), []);
  });

  it("follows the team again once the folder is back", async t => {
    const { team, bob, elsewhere, shared, goesOn } = await linked(t), folder = path.join(bob.folder, "pictures");
    await goesOn("bob works on\n", "after the move");
    team.lab.push("maint", { "pictures/one.txt": "1 by the team\n", "pictures/two.txt": null });
    await goesOn("bob works on still\n", "after the pull");
    fs.unlinkSync(folder);
    fs.renameSync(elsewhere, folder);
    bob.engine.touch("pictures/one.txt");
    await goesOn("the folder is back\n", "at the end");
    assert.equal(bob.text("pictures/one.txt"), "1 by the team\n");
    assert.equal(shared()["pictures/deep/three.txt"], "3\n");
    assert.equal(bob.git("status", "--porcelain", "--", "pictures/one.txt"), "");
  });
});
