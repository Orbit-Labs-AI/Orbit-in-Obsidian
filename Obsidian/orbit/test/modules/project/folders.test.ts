import assert from "node:assert/strict";
import { test } from "node:test";
import { ensureFile } from "../../../src/contracts/document.ts";
import { archiveProject, connectProject, createProject, getHome, moveFolder, projects, type ProjectKey } from "../../../src/contracts/project.ts";
import type { OldSource } from "../../../src/contracts/old-records.ts";
import { oldProjects } from "../../../src/modules/project/old/import.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { digest, undo } from "../../../src/kernel/index.ts";
import { folderKey } from "../../../src/shared/home.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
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

for (const kind of ["git", "sync"] as const) {
  test(`${kind}: two disconnected devices give a folder one key and retain a child added during its move`, { tags: ["project.fresh-table", "project.follow-folder"] }, async t => {
    const world = new World(62), hub = new Hub(world);
    const notes = { "Notes/": 0, "Notes/Été/": 0 };
    const a = await open({ world, notes }), b = await open({ world, notes });
    t.after(async () => { await a.device.close(); await b.device.close(); });
    const sync = async () => {
      for (const at of [a, b, a, b]) { await world.finish(hub.meet(at.device, kind)); await world.run(); }
    };
    const key = await project(a, "Field"), child = await project(a, "Child");
    await sync();
    await a.call(connectProject, { project: key, folders: { add: ["Notes"] } });
    await b.call(connectProject, { project: key, folders: { add: ["NOTES"] } });
    await sync();
    assert.equal(folders(a, key).length, 1);
    a.vault.moveFolder("Notes", "Summer");
    await world.run();
    await b.call(connectProject, { project: child, folders: { add: ["Notes\\Été"] } });
    b.vault.moveFolderSilent("Notes", "Summer");
    await sync();
    for (const at of [a, b]) {
      assert.deepEqual(folders(at, key), ["Summer"]);
      assert.deepEqual(folders(at, child), ["Summer/Été"]);
      assert.equal(await home(at, "Summer/Été/Log.md"), child);
    }
  });
}

test("after a closed-device move all registered notes have to agree on the same new parent", { tags: ["project.follow-folder"] }, async t => {
  const at = await open({ notes: { "Work/": 0, "Work/A.md": 100, "Work/B.md": 200 } });
  const key = await project(at, "Work", "Work");
  for (const path of ["Work/A.md", "Work/B.md"]) await at.call(ensureFile, { path });
  await at.world.finish(at.orbit.still());
  await at.device.close();
  at.vault.moveFolderSilent("Work", "Later");
  const orbit = await at.device.open();
  t.after(() => at.device.close());
  for (const id of ["access", "project", "document"]) await at.world.finish(orbit.part(id).start());
  await at.world.run();
  await at.world.finish(orbit.still());
  assert.deepEqual(Object.values(orbit.me.get(projects, key)!.folders), ["Later"]);
  assert.equal(at.vault.counts.reads, 0);
});

test("the 51st folder fails without touching any existing folder, and 10,000 notes need no file reads", { tags: ["project.binding", "project.of-file"] }, async t => {
  const at = await open();
  t.after(() => at.device.close());
  const paths = Array.from({ length: 50 }, (_, n) => "Book" + n);
  for (const path of [...paths, "OneMore"]) at.vault.seedFolder(path);
  for (let n = 0; n < 10_000; n++) at.vault.seed("Book0/" + n + ".md", "");
  const key = await project(at, "Book", ...paths);
  await assert.rejects(at.call(connectProject, { project: key, folders: { add: ["OneMore"] } }), { code: "too-many" });
  assert.equal(folders(at, key).length, 50);
  for (const path of paths) assert.equal(await home(at, path + "/Note.md"), key);
  assert.equal(at.vault.counts.reads, 0);
});

test("legacy folder assignments keep their key while a private or contested claim stays in the import remarks", { tags: ["project.legacy-records", "project.safe-folders"] }, async t => {
  const at = await open({ team: true });
  t.after(() => at.device.close());
  const reader = oldProjects(at.me);
  const source: OldSource = {
    edition: "team", roster: [], async pause() {}, file: () => null, project: () => null, person: () => null, isHere: () => true, private: path => path.startsWith("Journals/"),
    async *files() {
      yield { path: "Tools/obsidian/projects.json", text: JSON.stringify({ schema: 1, projects: {
        one: { name: "One", folder: "Docs" }, two: { name: "Two", folder: "Other" },
        three: { name: "Three", folder: "other" }, four: { name: "Four", folder: "Journals" },
      } }) };
    },
  };
  const lookup = await reader.projects!(source, new Set());
  const claims = new Map<string, string[]>(), remarks: string[] = [];
  for await (const item of reader.read({ ...source, project: lookup })) {
    if ("remark" in item) { if (item.remark.field === "folder") remarks.push(item.remark.words!); continue; }
    claims.set(item.key, Object.values(item.record.values?.folders ?? {}));
  }
  assert.deepEqual(claims.get("project:one"), ["Docs"]);
  for (const id of ["two", "three", "four"]) assert.deepEqual(claims.get("project:" + id), []);
  assert.ok(remarks.includes("Journals") && remarks.some(word => word.toLowerCase() === "other"));
});
