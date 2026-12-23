import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";

const { FoldersOnTheWay } = createRequire(import.meta.url)("../src/folders-on-the-way.js");

function wayIn(files, { goesThrough = [] } = {}) {
  const disk = createMemoryDisk(files), asked = [];
  const run = async args => {
    assert.deepEqual(args.slice(0, 3), ["check-ignore", "-q", "--"]);
    asked.push(args[3]);
    return { code: goesThrough.some(folder => args[3] === `./${folder}/x`) ? 1 : 128 };
  };
  return { disk, asked, folders: new FoldersOnTheWay({ fs: disk.fs.promises, git: { run }, root: disk.at("") }) };
}

describe("the folders on the way to a file", () => {
  it("are no obstacle when they are folders or do not exist yet, and Git is not asked", async () => {
    const { folders, asked } = wayIn({ "team/deep/a.md": "a\n" });
    for (const name of ["top.md", "team/a.md", "team/deep/a.md", "team/new/a.md", "new/deep/a.md"]) assert.equal(await folders.obstacle(name), null, name);
    assert.deepEqual(asked, []);
  });

  it("are an obstacle where a file has the place of a folder", async () => {
    const { folders } = wayIn({ "team/plan": "a file\n" });
    assert.deepEqual(await folders.obstacle("team/plan/deep/a.md"), { path: "team/plan", isLink: false });
  });

  it("are passed through a link exactly where Git goes through it, as it does through a junction on Windows, and Git is asked once", async () => {
    const { disk, folders, asked } = wayIn({ "elsewhere/deep/a.md": "a\n" }, { goesThrough: ["junction"] });
    for (const name of ["junction", "link"]) disk.outside.symlink("elsewhere", name);
    for (const name of ["a.md", "b.md", "deep/a.md"]) {
      assert.equal(await folders.obstacle(`junction/${name}`), null);
      assert.deepEqual(await folders.obstacle(`link/${name}`), { path: "link", isLink: true });
    }
    assert.deepEqual(asked, ["./junction/x", "./link/x"]);
  });

  it("are an obstacle where a link leads nowhere, as a junction to a disk that is not connected", async () => {
    const { disk, folders } = wayIn({ "a.md": "a\n" }, { goesThrough: ["junction"] });
    disk.outside.symlink("not here", "junction");
    assert.deepEqual(await folders.obstacle("junction/a.md"), { path: "junction", isLink: true });
  });

  it("are not guessed when the disk refuses to say what they are", async () => {
    const { disk, folders } = wayIn({ "team/a.md": "a\n" });
    disk.faults.fail("lstat", { path: "team", code: "EACCES" });
    await assert.rejects(folders.obstacle("team/a.md"), { code: "EACCES" });
    assert.equal(await folders.obstacle("team/a.md"), null, "the next look asks again");
  });
});
