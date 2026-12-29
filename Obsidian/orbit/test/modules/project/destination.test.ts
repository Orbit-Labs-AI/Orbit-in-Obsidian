import assert from "node:assert/strict";
import { test } from "node:test";
import { connectProject, createProject, getDestination, projects, sameDestination, updateProject } from "../../../src/contracts/project.ts";
import type { OldSource } from "../../../src/contracts/old-records.ts";
import { oldProjects } from "../../../src/modules/project/old/import.ts";
import { open } from "./fixture.ts";

test("only a project's own repositories accept destinations; removing one keeps its notes and every other destination", { tags: ["project.binding"] }, async t => {
  const path = "Book/Intro.md", at = await open({ notes: { "Book/": 0, [path]: 1 } });
  t.after(() => at.device.close());
  const { project } = (await at.call(createProject, { name: "Book", folders: ["Book"], repositories: ["Lab/One", "Lab/Two"] })).out;
  const row = () => at.me.get(projects, project)!;
  await at.call(connectProject, { project, branches: { "LAB/One": "release/v1" }, targets: { "Lab/One": "Docs", "lab/two": "guides/New" } });
  assert.deepEqual(row().branches, { "lab/one": "release/v1" });
  for (const target of ["a/../b", ".", ".git", "a/.hidden", "a\\.private", "a/./b"]) {
    await assert.rejects(at.call(connectProject, { project, targets: { "lab/one": target } }), { code: "invalid" });
  }
  await assert.rejects(at.call(connectProject, { project, branches: { "else/where": "main" } }), { code: "invalid" });
  await at.call(connectProject, { project, targets: { "LAB/TWO": null } });
  assert.deepEqual(row().targets, { "lab/one": "Docs" });
  await at.call(connectProject, { project, targets: { "lab/two": "guides" } });
  await at.call(updateProject, { project, set: { repositories: { remove: ["LAB/ONE"] } } });
  assert.deepEqual([row().repositories, row().branches, row().targets, Object.values(row().folders)], [["Lab/Two"], {}, { "lab/two": "guides" }, ["Book"]]);
  assert.equal(at.vault.service.get(path)?.folder, false);
});

test("the deepest project wins, a personal root supplies defaults, and an agent proposes rather than changing the branch", { tags: ["project.binding"] }, async t => {
  const path = "Book/Chapter/Intro.md", at = await open({ notes: { "Book/": 0, "Book/Chapter/": 0, [path]: 1, "Other.md": 1 } });
  t.after(() => at.device.close());
  const find = async (path: string, repository?: string) => (await at.call(getDestination, { path, ...repository && { repository } })).out;
  await assert.rejects(find(path), { code: "no-destination" });
  const root = (await at.call(createProject, { name: "Root", folders: [""], repositories: ["lab/root"] })).out.project;
  await at.call(createProject, { name: "Book", folders: ["Book"], repositories: ["lab/outer"] });
  const { project } = (await at.call(createProject, { name: "Chapter", folders: ["Book/Chapter"], repositories: ["lab/one", "lab/two"] })).out;
  await at.call(connectProject, { project, branches: { "lab/two": "next" }, targets: { "lab/two": "docs/Pages" } });
  assert.deepEqual(await find(path, "Lab/TWO"), { project, repository: "lab/two", branch: "next", path: "docs/Pages/Intro.md" });
  const shown = await find(path);
  assert.deepEqual(shown, { project, repository: "lab/one", branch: null, path: null });
  assert.ok(sameDestination(shown, await find(path)));
  for (const change of [{ project: root }, { repository: "lab/two" }, { branch: "other" }, { path: "other.md" }]) {
    assert.ok(!sameDestination(shown, { ...shown, ...change }));
  }
  assert.deepEqual(await find("Other.md"), { project: root, repository: "lab/root", branch: null, path: null });
  await assert.rejects(find(path, "lab/root"), { code: "no-destination" });
  await assert.rejects(find(".hidden/Intro.md"), { code: "hidden" });
  const agent = at.orbit.as({ person: "ada", agent: { id: "alphaino" } }, "agent");
  await assert.rejects(at.world.finish(agent.call(connectProject, { project, branches: { "lab/two": null } })), { code: "ask-first" });
  assert.equal((await find(path, "lab/two")).branch, "next");
});

test("a GitHub destination migrates once, while a different server stays in the import remarks", { tags: ["project.legacy-records", "project.binding"] }, async t => {
  const at = await open();
  t.after(() => at.device.close());
  const reader = oldProjects(at.me);
  const source: OldSource = {
    edition: "team", roster: [], async pause() {}, file: () => null, project: () => null, person: () => null, isHere: () => true, private: () => false,
    async *files() {
      yield { path: "Tools/obsidian/projects.json", text: JSON.stringify({ schema: 1, projects: {
        one: { name: "One", repo: "Lab/Guide", branch: "next", docs: "docs/Pages" },
        two: { name: "Two", repo: "Lab/Other", host: "git.example.org", branch: "offline" },
      } }) };
    },
  };
  const lookup = await reader.projects!(source, new Set()), remarks: string[] = [], destinations = [];
  for await (const item of reader.read({ ...source, project: lookup })) {
    if ("remark" in item) { if (item.remark.is === "later") remarks.push(item.remark.words!); continue; }
    const values = item.record.values!;
    destinations.push([values.repositories, values.branches, values.targets]);
  }
  assert.deepEqual(destinations, [[["Lab/Guide"], { "lab/guide": "next" }, { "lab/guide": "docs/Pages" }], [[], {}, {}]]);
  assert.equal(remarks.length, 1);
  assert.match(remarks[0]!, /git\.example\.org\/Lab\/Other.*offline/);
});
