import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createFolderDisk, createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

function vault(t, { count = 12, diskOf = createMemoryDisk } = {}) {
  const notes = Array.from({ length: count }, (_, index) => `Notes/n${index}.md`), listed = [...notes, "Plans/p.md"];
  const disk = diskOf(Object.fromEntries([...listed, "../outside.md"].map(path => [path, "Synthetic note"])));
  const host = createObsidian({ disk });
  t.after(() => host.dispose());
  const looks = (paths, list) => {
    const from = disk.log.length;
    for (const path of list) paths.assertPhysicalPath(disk.base, path);
    return disk.log.slice(from).filter(entry => entry.op === "lstat").length;
  };
  return { disk, notes, listed, looks, bundle: () => host.sandbox().source("orbit-core/storage/vault-paths.js") };
}

describe("orbit-core storage/vault-paths", () => {
  it("forgetting one path checks only that path again; every other cached check stays", t => {
    const { notes, listed, looks, bundle } = vault(t), paths = bundle();
    assert.equal(looks(paths, listed), listed.length);
    assert.equal(looks(paths, listed), 0);
    paths.forgetPhysicalPaths(notes[3]);
    assert.equal(looks(paths, listed), 1);
  });

  it("forgetting a folder checks everything under it again and nothing outside it", t => {
    const { notes, listed, looks, bundle } = vault(t), paths = bundle();
    looks(paths, [...listed, "Notes/later/new.md"]);
    paths.forgetPhysicalPaths("Notes/");
    assert.equal(looks(paths, listed), notes.length);
    paths.forgetPhysicalPaths("Note");
    assert.equal(looks(paths, listed), 0);
  });

  it("every bundle's copy shares one cache: a check made by one serves the other, and one copy's invalidation reaches both", t => {
    const realFolder = files => createFolderDisk(t, files);
    for (const diskOf of process.platform === "win32" ? [createMemoryDisk] : [createMemoryDisk, realFolder]) {
      const { disk, looks, bundle } = vault(t, { diskOf }), first = bundle(), second = bundle(), late = ["Notes/late.md"];
      assert.ok(first !== second, "each bundle has a copy of its own");
      assert.ok(looks(first, late) > 0);
      assert.equal(looks(second, late), 0);
      disk.outside.symlink(disk.at("../outside.md"), late[0]);
      second.forgetPhysicalPaths(late[0]);
      assert.throws(() => looks(first, late), /outside.*protected/);
      assert.throws(() => looks(second, late), /outside.*protected/, "a reused failure still throws");
    }
  });

  it("forgetting a list of paths, as Identity passes a rename's both names, checks each of them and what lies under them again, and a list that names no usable path forgets everything", t => {
    const { notes, listed, looks, bundle } = vault(t, { count: 6 }), paths = bundle();
    looks(paths, listed);
    paths.forgetPhysicalPaths([notes[1], "Plans"]);
    assert.equal(looks(paths, listed), 2);
    for (const unnamed of [[], [notes[2], ""], [notes[2], null]]) {
      paths.forgetPhysicalPaths(unnamed);
      assert.equal(looks(paths, listed), listed.length);
    }
  });

  it("forgetting without a path clears every cached check, as maintenance asks", t => {
    const { notes, looks, bundle } = vault(t, { count: 4 }), paths = bundle();
    assert.equal(looks(paths, notes), notes.length);
    paths.forgetPhysicalPaths();
    assert.equal(looks(paths, notes), notes.length);
  });

  it("exports the archive and excluded folder patterns that its own checks use", () => {
    const paths = loader.createSandbox({}).source("orbit-core/storage/vault-paths.js");
    assert.equal(paths.ARCHIVE_FOLDER_SEGMENT.test("归档"), true);
    assert.equal(paths.EXCLUDED_FOLDER_SEGMENT.test("Private"), true);
    assert.equal(paths.archivedPath("Team/Archive/old.md"), true);
    assert.equal(paths.protectedPath("Team/私有/x.md"), true);
  });
});

describe("orbit-core collab/vault-paths", () => {
  it("a folder listing never maps a dot folder at any depth, the top-level Archive or the top-level 私有, in any letter case", () => {
    const { isNeverMappedPath, ROOT_FOLDERS_NEVER_MAPPED } = loader.createSandbox({}).source("orbit-core/collab/vault-paths.js");
    assert.deepEqual(ROOT_FOLDERS_NEVER_MAPPED, ["Archive", "私有"]);
    for (const path of [".obsidian", "Notes/.trash/x", "Archive", "archive/2025", "ARCHIVE/x", "私有", "私有/日记"]) assert.equal(isNeverMappedPath(path), true, path);
    for (const path of ["", "Notes", "Notes/Archive", "Projects/私有", "Archived", "知识与指南/私有笔记"]) assert.equal(isNeverMappedPath(path), false, path);
  });
});
