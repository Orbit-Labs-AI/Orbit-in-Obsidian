import assert from "node:assert/strict";
import { test } from "node:test";
import { connectProject, createProject, fitsProject, listSuggestions, makeProject, openProject, projects } from "../../../src/contracts/project.ts";
import { repositoryName } from "../../../src/modules/project/repositories.ts";
import { open, says } from "./fixture.ts";

test("repositories accept GitHub addresses, not a lookalike host, and the page reports its current count", { tags: ["project.binding"] }, async t => {
  assert.equal(repositoryName(" https://github.com/Orbit-Labs/Docs.git "), "Orbit-Labs/Docs");
  assert.equal(repositoryName("owner/Repo"), "owner/Repo");
  assert.equal(repositoryName("https://github.com.example/other/repo"), null);
  const at = await open();
  t.after(() => at.device.close());
  const { project } = (await at.call(createProject, { name: "Book", repositories: ["Lab/Guide"] })).out;
  const page = await at.show(project);
  assert.equal(says(page, "project.repositories"), "1 repository");
});

test("a folder may belong to a parent but only a free folder of its own can start a project", { tags: ["project.open-from-folder"] }, async t => {
  const at = await open({ team: true, notes: { "Book/": 0, "Book/New/": 0, "Book/N.md": 1, "Free/": 0, "Archive/": 0 } });
  t.after(() => at.device.close());
  const menu = (path: string) => [fitsProject("open")({ path }, at.me), fitsProject("make")({ path }, at.me)];
  assert.deepEqual(menu("Free"), [false, false]);
  await assert.rejects(at.call(makeProject, { path: "Free" }), { code: "not-allowed" });
  at.orbit.setRole("maintainer");
  await at.call(createProject, { name: "A book", folders: ["Book"] });
  await at.world.run();
  assert.deepEqual(menu("Book"), [true, false]);
  assert.deepEqual(menu("Book/New"), [true, true]);
  assert.deepEqual(menu("Book/N.md"), [true, false]);
  assert.deepEqual(menu("Archive"), [false, false]);
  assert.deepEqual(menu("Free"), [false, true]);
  await assert.rejects(at.call(makeProject, { path: "Book" }), { code: "folder-taken" });
  await assert.rejects(at.call(makeProject, { path: "Book/N.md" }), { code: "no-folder" });
  await assert.rejects(at.call(makeProject, { path: "Archive" }), { code: "kept" });
  await assert.rejects(at.call(openProject, { path: "Free" }), { code: "no-project" });
  assert.equal([...at.me.all(projects)].length, 1);
});

test("names keep Chinese letters; aliases match an available workspace repository but never an excluded one or a claimed folder", { tags: ["project.suggest"] }, async t => {
  const at = await open({ team: true, notes: { "Docs/": 0, "Docs/开 发-册/": 0, "开发册/": 0, "Alias/": 0, "Old/": 0, "Hidden/": 0, "Off/": 0, "Private/开发册/": 0 } });
  t.after(() => at.device.close());
  at.orbit.setRole("maintainer");
  at.vault.seed("Tools/workspace.json", JSON.stringify({
    organization: "Lab", default_repositories: ["Docs", "Old", "Hidden"], optional_repositories: ["Off"],
    local_directory_aliases: { Docs: ["Alias"] }, excluded_repositories: ["hidden"], archived_repositories: ["Old"], inactive_repositories: ["Off"],
  }));
  await at.call(createProject, { name: "Existing", folders: ["Docs"] });
  const { project } = (await at.call(createProject, { name: "开 发 册" })).out;
  const all = (await at.call(listSuggestions, {})).out.suggestions;
  assert.deepEqual(all.map(one => [one.folder, one.project, one.repository]).sort(), [["Alias", null, "Lab/Docs"], ["开发册", project, null]]);
  assert.deepEqual((await at.call(listSuggestions, { project })).out.suggestions.map(s => s.folder), ["开发册"]);
  const page = await at.show(project);
  assert.equal(says(page, "project.suggestions"), "1 suggested folder");
  const row = at.me.get(projects, project)!;
  assert.deepEqual(row.folders, {});
  await at.call(connectProject, { project, folders: { add: ["开发册"] } }, { expect: row.$.revision });
  await at.world.run();
  assert.equal(says(page, "project.suggestions"), undefined);
  assert.deepEqual(Object.values(at.me.get(projects, project)!.folders), ["开发册"]);
});
