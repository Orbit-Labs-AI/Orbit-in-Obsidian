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
    const { team, bob, elsewhere, shared, goesOn, behind } = await linked(t), folder = path.join(bob.folder, "pictures");
    await goesOn("bob works on\n", "after the move");
    team.lab.push("maint", { "pictures/one.txt": "1 by the team\n", "pictures/two.txt": null });
    await goesOn("bob works on still\n", "after the pull");
    assert.equal(behind("two.txt"), "2\n");
    fs.unlinkSync(folder);
    fs.renameSync(elsewhere, folder);
    bob.engine.touch("pictures/one.txt");
    await goesOn("the folder is back\n", "at the end");
    assert.equal(bob.text("pictures/one.txt"), "1 by the team\n");
    assert.deepEqual(shared(), { "pictures/deep/three.txt": "3\n", "pictures/one.txt": "1 by the team\n" }, "what the team deleted meanwhile does not come back with the folder");
    assert.equal(bob.text("pictures/two.txt"), null);
    assert.equal(bob.git("status", "--porcelain", "--", "pictures"), "");
  });
});

describe("a half copy that a quit left on a disk which was away when Orbit Sync began again", () => {
  it("stays on this device, and everything beside it goes to the team", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: FILES }), bob = team.device("bob"), half = "pictures/.orbit-sync-0b7f5b0e-6f0c-4c1a-9a53-0d8f3c1b2a4e.tmp";
    await bob.sync();
    bob.write(half, "1 by the te");
    bob.write("pictures/.orbit-sync-notes.tmp", "bob's own\n");
    bob.write("pictures/four.txt", "4\n");
    for (const reason of ["change", "manual"]) assert.equal((await bob.sync(reason)).state, "synced");
    assert.deepEqual(team.lab.remotePaths().filter(name => name.startsWith("pictures/")), ["pictures/.orbit-sync-notes.tmp", "pictures/deep/three.txt", "pictures/four.txt", "pictures/one.txt", "pictures/two.txt"]);
    assert.deepEqual([bob.status().skipped, bob.engine.dirty], [[], false]);
  });
});

function asJunction(device, name, elsewhere) {
  const own = device.engine.fs, at = path.join(device.folder, name), link = { isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true };
  const lstat = async (target, ...rest) => (String(target) === at ? Object.assign(Object.create(await own.lstat(device.folder)), link) : own.lstat(target, ...rest));
  const rmdir = async target => { if (String(target) === at) fs.renameSync(at, elsewhere); else await own.rmdir(target); };
  device.engine.fs = Object.assign(Object.create(own), own, { lstat, rmdir });
}

describe("a synced folder that is a junction on Windows, which Git takes for an ordinary folder and Node for a link", () => {
  it("follows the team in both directions: changed, new and deleted files, and it stays when its last file goes", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: FILES }), bob = team.device("bob");
    await bob.sync();
    asJunction(bob, "pictures", path.join(team.lab.root, "taken away"));
    const follows = async (change, own, shared) => {
      team.lab.push("maint", change);
      assert.equal((await bob.sync("timer")).state, "synced");
      for (const [name, text] of Object.entries(own)) bob.write(name, text);
      for (const reason of ["change", "manual"]) assert.equal((await bob.sync(reason)).state, "synced");
      assert.deepEqual(Object.fromEntries(team.lab.remotePaths().filter(name => name.startsWith("pictures/")).map(name => [name, team.lab.remoteText(name)])), shared);
      assert.deepEqual(bob.disk.tree("pictures"), shared);
      assert.deepEqual(bob.status().skipped, []);
    };
    await follows({ "pictures/one.txt": "1 by the team\n", "pictures/new/four.txt": "4\n", "pictures/two.txt": null }, { "pictures/deep/three.txt": "3 by bob\n" }, { "pictures/deep/three.txt": "3 by bob\n", "pictures/new/four.txt": "4\n", "pictures/one.txt": "1 by the team\n" });
    await follows({ "pictures/one.txt": null, "pictures/new/four.txt": null, "pictures/deep/three.txt": null }, {}, {});
    assert.ok(fs.statSync(path.join(bob.folder, "pictures")).isDirectory(), "the junction is the member's");
  });

  it("stays for the team while its disk is not connected, and goes on syncing once it is", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: FILES }), bob = team.device("bob"), folder = path.join(bob.folder, "pictures"), away = path.join(team.lab.root, "another disk");
    await bob.sync();
    asJunction(bob, "pictures", away);
    const shared = () => team.lab.remotePaths().filter(name => name.startsWith("pictures/"));
    fs.renameSync(folder, away);
    bob.engine.touch("pictures");
    bob.write("note.md", "bob works on\n");
    for (const reason of ["change", "manual"]) assert.equal((await bob.sync(reason)).state, "synced");
    assert.equal(team.lab.remoteText("note.md"), "bob works on\n");
    assert.deepEqual(shared(), Object.keys(TEAM).sort());
    assert.deepEqual(bob.status().skipped, [{ path: "pictures/", reason: "in a folder that is a link on this device; the team keeps it", count: 3 }]);
    team.lab.push("maint", { "pictures/one.txt": "1 by the team\n", "pictures/two.txt": null });
    await bob.sync("timer");
    fs.renameSync(away, folder);
    bob.remove("pictures/deep/three.txt");
    for (const reason of ["change", "manual"]) assert.equal((await bob.sync(reason)).state, "synced");
    assert.deepEqual([shared(), bob.disk.tree("pictures")], [["pictures/one.txt"], { "pictures/one.txt": "1 by the team\n" }]);
    assert.deepEqual(bob.status().skipped, []);
  });

  it("takes in what the team moved, changed and deleted while its disk was away, also after a restart, and keeps what the member had just written there", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: FILES }), bob = team.device("bob"), folder = path.join(bob.folder, "pictures"), away = path.join(team.lab.root, "another disk");
    await bob.sync();
    asJunction(bob, "pictures", away);
    bob.write("pictures/one.txt", "1\nbob adds this\n");
    fs.renameSync(folder, away);
    await bob.sync("change");
    team.lab.push("maint", { "pictures/one.txt": "the team adds this\n1\n", "pictures/two.txt": null, "two.txt": "2\n", "pictures/deep/three.txt": null });
    assert.equal((await bob.sync("timer")).state, "synced");
    bob.restart();
    asJunction(bob, "pictures", away);
    assert.equal((await bob.sync("startup")).state, "synced");
    fs.renameSync(away, folder);
    bob.engine.touch("pictures");
    for (const reason of ["change", "manual"]) assert.equal((await bob.sync(reason)).state, "synced");
    const joined = { "pictures/one.txt": "the team adds this\n1\nbob adds this\n" };
    assert.deepEqual(bob.disk.tree("pictures"), joined);
    assert.deepEqual(Object.fromEntries(team.lab.remotePaths().filter(name => name.endsWith(".txt")).map(name => [name, team.lab.remoteText(name)])), { ...joined, "two.txt": "2\n" });
    assert.deepEqual(bob.status().skipped, []);
  });
});
