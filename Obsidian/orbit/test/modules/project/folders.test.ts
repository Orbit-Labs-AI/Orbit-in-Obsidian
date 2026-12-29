import assert from "node:assert/strict";
import { test } from "node:test";
import { ensureFile } from "../../../src/contracts/document.ts";
import { archiveProject, connectProject, createProject, getHome, moveFolder, projects, type ProjectKey } from "../../../src/contracts/project.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { digest, undo } from "../../../src/kernel/index.ts";
import { folderKey } from "../../../src/shared/home.ts";
import { open, type Here } from "./fixture.ts";

const folders = (at: Here, project: ProjectKey) => Object.values(at.me.get(projects, project)!.folders).sort();
const project = async (at: Here, name: string, ...folders: string[]) => (await at.call(createProject, { name, folders })).out.project;
const home = async (at: Here, path: string) => (await at.call(getHome, { path })).out.home;

test("create and connect use the same folder identity; a removed folder and its notes stay", { tags: ["project.binding", "project.of-file"] }, async t => {
  const at = await open({ notes: { "Notes/": 0, "Notes/Été/": 0, "Notes/Été/N.md": 1 } });
  t.after(() => at.device.close());
  const root = await project(at, "Default", ""), parent = await project(at, "Parent", "Notes"), child = await project(at, "Child");
  const path = "Notes/Été/N.md";
  assert.equal(await home(at, "Elsewhere.md"), root);
  assert.equal(await home(at, path), parent);
  const { act } = await at.call(connectProject, { project: child, folders: { add: ["Notes\\Été", "Notes/Été"] } });
  assert.deepEqual(Object.keys(at.me.get(projects, child)!.folders), [digest(folderKey("Notes/Été"))]);
  assert.equal(await home(at, "NOTES/e\u0301te\u0301/N.md"), child);
  await assert.rejects(project(at, "Other", "Notes/Été"), { code: "folder-taken" });
  await at.call(undo, { act: act! });
  assert.equal(await home(at, path), parent);
  assert.equal(at.vault.service.get(path)?.folder, false);
  await at.call(archiveProject, { project: parent });
  assert.equal(await home(at, path), root);
});

test("folder rights are current at the write and at undo; withheld paths, missing folders and partial batches are refused", { tags: ["project.safe-folders"] }, async t => {
  const at = await open({ team: true, notes: { "Notes/": 0, "Next/": 0 } });
  t.after(() => at.device.close());
  const key = await project(at, "Field");
  const add = (...add: string[]) => at.call(connectProject, { project: key, folders: { add } });
  await assert.rejects(add("Notes"), { code: "not-allowed" });
  await assert.rejects(project(at, "Unseen", "Next"), { code: "not-allowed" });
  at.orbit.setRole("maintainer");
  for (const [path, code] of [["", "all"], ["Archive", "kept"], [".git", "hidden"], ["Notes/Private", "private"], ["nowhere", "no-folder"]] as const) {
    await assert.rejects(add("Notes", path), { code });
    assert.deepEqual(folders(at, key), []);
  }
  const { act } = await add("Notes");
  at.orbit.setRole(null);
  await assert.rejects(at.call(undo, { act: act! }), { code: "not-allowed" });
  await at.call(moveFolder, { from: "Notes", to: "Next" });
  assert.deepEqual(folders(at, key), ["Notes"]);
});

test("a move keeps each folder key, follows a second rename and never changes a task already made", { tags: ["project.follow-folder", "project.of-file"] }, async t => {
  const at = await open({ notes: { "Work/": 0, "Work/Log/": 0, "Work/Log/A.md": 1 } });
  t.after(() => at.device.close());
  const key = await project(at, "Log", "Work/Log"), other = await project(at, "Elsewhere");
  const { file } = (await at.call(ensureFile, { path: "Work/Log/A.md" })).out;
  const one = await at.task("From a note", { home: { as: "note", file, at: "", words: "" } });
  const two = await at.task("From files", { files: [file] });
  const three = await at.task("Explicit", { files: [file], project: other });
  const sub = await at.task("Subtask", { parent: three, files: [file] });
  const keyOf = () => Object.keys(at.me.get(projects, key)!.folders);
  const before = keyOf();
  at.vault.moveFolder("Work", "Next");
  at.vault.moveFolder("Next", "Final");
  await at.world.run();
  assert.deepEqual(folders(at, key), ["Final/Log"]);
  assert.deepEqual(keyOf(), before);
  await at.call(connectProject, { project: key, folders: { remove: ["Final/Log"] } });
  assert.deepEqual([one, two, three, sub].map(k => at.me.get(tasks, k)?.project), [key, key, other, null]);
});
