import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { freshModule } from "./helpers/runtime-host.mjs";

const require = createRequire(import.meta.url);
const fs = require("node:fs");
const MODULE_URL = new URL("../storage/vault-paths.js", import.meta.url);

function makeVault(t, count = 12) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-vault-paths-"));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const root = path.join(temp, "vault");
  fs.mkdirSync(path.join(root, "Notes"), { recursive: true });
  fs.mkdirSync(path.join(root, "Plans"), { recursive: true });
  const notes = [];
  for (let index = 0; index < count; index++) {
    const note = `Notes/n${index}.md`;
    fs.writeFileSync(path.join(root, note), "Synthetic note");
    notes.push(note);
  }
  fs.writeFileSync(path.join(root, "Plans/p.md"), "Synthetic plan");
  fs.writeFileSync(path.join(temp, "outside.md"), "Synthetic outside file");
  return { temp, root, notes };
}

function countLstat(t) {
  const counted = t.mock.method(fs, "lstatSync");
  return () => counted.mock.callCount();
}

describe("orbit-core storage/vault-paths", () => {
  it("forgetting one path checks only that path again; every other cached check stays", t => {
    const paths = freshModule(MODULE_URL);
    paths.forgetPhysicalPaths();
    const { root, notes } = makeVault(t);
    const lstatCalls = countLstat(t);
    for (const note of [...notes, "Plans/p.md"]) paths.assertPhysicalPath(root, note);
    const first = lstatCalls();
    assert.equal(first, notes.length + 1);
    for (const note of [...notes, "Plans/p.md"]) paths.assertPhysicalPath(root, note);
    assert.equal(lstatCalls(), first);
    paths.forgetPhysicalPaths(notes[3]);
    for (const note of [...notes, "Plans/p.md"]) paths.assertPhysicalPath(root, note);
    assert.equal(lstatCalls(), first + 1);
  });

  it("forgetting a folder checks everything under it again and nothing outside it", t => {
    const paths = freshModule(MODULE_URL);
    paths.forgetPhysicalPaths();
    const { root, notes } = makeVault(t);
    const lstatCalls = countLstat(t);
    for (const note of [...notes, "Plans/p.md", "Notes/later/new.md"]) paths.assertPhysicalPath(root, note);
    const first = lstatCalls();
    paths.forgetPhysicalPaths("Notes/");
    for (const note of [...notes, "Plans/p.md"]) paths.assertPhysicalPath(root, note);
    assert.equal(lstatCalls(), first + notes.length);
    paths.forgetPhysicalPaths("Note");
    for (const note of [...notes, "Plans/p.md"]) paths.assertPhysicalPath(root, note);
    assert.equal(lstatCalls(), first + notes.length);
  });

  it("every bundle's copy shares one cache: a check made by one serves the other, and one copy's invalidation reaches both", t => {
    const first = freshModule(MODULE_URL);
    const second = freshModule(MODULE_URL);
    assert.notEqual(first, second);
    first.forgetPhysicalPaths();
    const { root, temp } = makeVault(t);
    assert.doesNotThrow(() => first.assertPhysicalPath(root, "Notes/late.md"));
    const lstatCalls = countLstat(t);
    assert.doesNotThrow(() => second.assertPhysicalPath(root, "Notes/late.md"));
    assert.equal(lstatCalls(), 0);
    fs.symlinkSync(path.join(temp, "outside.md"), path.join(root, "Notes", "late.md"));
    second.forgetPhysicalPaths("Notes/late.md");
    assert.throws(() => first.assertPhysicalPath(root, "Notes/late.md"), /outside.*protected/);
    assert.throws(() => second.assertPhysicalPath(root, "Notes/late.md"), /outside.*protected/, "a reused failure still throws");
  });

  it("forgetting a list of paths, as Identity passes a rename's both names, checks each of them and what lies under them again, and a list that names no usable path forgets everything", t => {
    const paths = freshModule(MODULE_URL);
    paths.forgetPhysicalPaths();
    const { root, notes } = makeVault(t, 6);
    const lstatCalls = countLstat(t);
    for (const note of [...notes, "Plans/p.md"]) paths.assertPhysicalPath(root, note);
    const first = lstatCalls();
    paths.forgetPhysicalPaths([notes[1], "Plans"]);
    for (const note of [...notes, "Plans/p.md"]) paths.assertPhysicalPath(root, note);
    assert.equal(lstatCalls(), first + 2);
    for (const unnamed of [[], [notes[2], ""], [notes[2], null]]) {
      const before = lstatCalls();
      paths.forgetPhysicalPaths(unnamed);
      for (const note of [...notes, "Plans/p.md"]) paths.assertPhysicalPath(root, note);
      assert.equal(lstatCalls(), before + notes.length + 1);
    }
  });

  it("forgetting without a path clears every cached check, as maintenance asks", t => {
    const paths = freshModule(MODULE_URL);
    paths.forgetPhysicalPaths();
    const { root, notes } = makeVault(t, 4);
    const lstatCalls = countLstat(t);
    for (const note of notes) paths.assertPhysicalPath(root, note);
    const first = lstatCalls();
    paths.forgetPhysicalPaths();
    for (const note of notes) paths.assertPhysicalPath(root, note);
    assert.equal(lstatCalls(), first * 2);
  });

  it("exports the archive and excluded folder patterns that its own checks use", () => {
    const paths = freshModule(MODULE_URL);
    assert.equal(paths.ARCHIVE_FOLDER_SEGMENT.test("归档"), true);
    assert.equal(paths.EXCLUDED_FOLDER_SEGMENT.test("Private"), true);
    assert.equal(paths.archivedPath("Team/Archive/old.md"), true);
    assert.equal(paths.protectedPath("Team/私有/x.md"), true);
  });
});

describe("orbit-core collab/vault-paths", () => {
  it("a folder listing never maps a dot folder at any depth, the top-level Archive or the top-level 私有, in any letter case", () => {
    const { isNeverMappedPath, ROOT_FOLDERS_NEVER_MAPPED } = require("../collab/vault-paths.js");
    assert.deepEqual(ROOT_FOLDERS_NEVER_MAPPED, ["Archive", "私有"]);
    for (const path of [".obsidian", "Notes/.trash/x", "Archive", "archive/2025", "ARCHIVE/x", "私有", "私有/日记"]) assert.equal(isNeverMappedPath(path), true, path);
    for (const path of ["", "Notes", "Notes/Archive", "Projects/私有", "Archived", "知识与指南/私有笔记"]) assert.equal(isNeverMappedPath(path), false, path);
  });
});
