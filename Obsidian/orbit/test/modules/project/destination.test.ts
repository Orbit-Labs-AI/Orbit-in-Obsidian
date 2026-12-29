import assert from "node:assert/strict";
import { test } from "node:test";
import { connectProject, createProject, getDestination, getHome, moveFolder, projects, sameDestination, updateProject } from "../../../src/contracts/project.ts";
import type { OldSource } from "../../../src/contracts/old-records.ts";
import { oldProjects } from "../../../src/modules/project/old/import.ts";
import { World } from "../../kit/world/world.ts";
import { meet, open } from "./fixture.ts";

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

test("creating a project at the vault root requires approval and a refused call leaves the root free", { tags: ["project.binding"] }, async t => {
  const at = await open({});
  t.after(() => at.device.close());
  const agent = at.orbit.as({ person: "ada", agent: { id: "writer" } }, "agent");
  const input = { name: "Whole vault", folders: [""] };
  await assert.rejects(at.world.finish(agent.call(createProject, input)), { code: "ask-first" });
  assert.equal([...at.me.all(projects)].length, 0);
  const { project } = (await at.call(createProject, input)).out;
  assert.deepEqual(Object.values(at.me.get(projects, project)!.folders), [""]);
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
  await assert.rejects(at.world.finish(agent.call(connectProject, { project, branches: { "lab/two": null } }, { expect: at.me.get(projects, project)!.$.revision })), { code: "ask-first" });
  assert.equal((await find(path, "lab/two")).branch, "next");
  at.vault.moveFolder("Book/Chapter", "New");
  await at.world.run();
  assert.ok(!sameDestination(shown, await find(path)));
});

test("both devices recheck the current rights of the deciding writers, including a branch cleared offline", { tags: ["project.binding"] }, async t => {
  const world = new World(42), path = "Notes/Start.md", notes = { "Notes/": 0, [path]: 1 };
  const verified = new Set(["ada", "bob"]);
  const a = await open({ team: true, world, notes, verified }), b = await open({ team: true, world, notes, verified, person: "bob" });
  t.after(async () => { await a.device.close(); await b.device.close(); });
  for (const at of [a, b]) at.orbit.setRole("maintainer");
  const { project } = (await a.call(createProject, { name: "Guide", folders: ["Notes"], repositories: ["lab/docs", "lab/other"] })).out;
  await a.call(connectProject, { project, branches: { "lab/docs": "v1" } });
  await meet(a, b);
  assert.equal((await b.call(getDestination, { path })).out.branch, "v1");
  await b.call(connectProject, { project, branches: { "lab/docs": null } });
  await b.call(updateProject, { project, set: { repositories: { add: ["lab/bob"] } } });
  verified.delete("bob");
  await meet(a, b);
  await assert.rejects(a.call(getDestination, { path }), { code: "unconfirmed" });
  await assert.rejects(a.call(getDestination, { path, repository: "lab/bob" }), { code: "unconfirmed" });
  assert.equal((await a.call(getDestination, { path, repository: "lab/other" })).out.branch, null);
  verified.add("bob");
  assert.equal((await a.call(getDestination, { path })).out.branch, null);
  verified.delete("ada");
  await assert.rejects(b.call(getDestination, { path }), { code: "unconfirmed" });
  await assert.rejects(a.call(getDestination, { path: "Notes/Private/Secret.md" }), { code: "private" });
});

test("a project lead without maintainer rights cannot change even the default repositories", { tags: ["project.binding"] }, async t => {
  const path = "Work/Public.md", at = await open({ team: true, notes: { "Work/": 0, [path]: 1 }, verified: new Set(["ada"]) });
  t.after(() => at.device.close());
  at.orbit.setRole("maintainer");
  const { project } = (await at.call(createProject, { name: "Book", folders: ["Work"], repositories: ["Lab/Primary", "Lab/Secondary"] })).out;
  at.orbit.setRole(null);
  await at.call(updateProject, { project, set: { about: "Still editable" } });
  for (const repositories of [{ remove: ["Lab/Primary"] }, { add: ["Lab/Other"] }, { order: ["Lab/Secondary", "Lab/Primary"] }]) {
    await assert.rejects(at.call(updateProject, { project, set: { repositories } }), { code: "not-allowed" });
  }
  await assert.rejects(at.call(createProject, { name: "Other", repositories: ["Lab/Other"] }), { code: "not-allowed" });
  assert.equal((await at.call(getDestination, { path })).out.repository, "Lab/Primary");
});

for (const team of [true, false]) test(`${team ? "Team" : "Solo"}: agents ask before replacing repositories or shadowing a shared folder`, { tags: ["project.binding"] }, async t => {
  const at = await open({ team, notes: { "Work/": 0, "Work/Sub/": 0, "Free/": 0 } });
  t.after(() => at.device.close());
  if (team) at.orbit.setRole("maintainer");
  const { project } = (await at.call(createProject, { name: "Book", folders: ["Work"], repositories: ["Lab/Primary"] })).out;
  await at.call(connectProject, { project, branches: { "Lab/Primary": "release" } });
  const expect = at.me.get(projects, project)!.$.revision;
  const agent = at.orbit.as({ person: "ada", agent: { id: "writer" } }, "agent");
  const repositories = { remove: ["Lab/Primary"], add: ["Other/Repo"] };
  await assert.rejects(at.world.finish(agent.call(updateProject, { project, set: { repositories } }, { expect })), { code: "ask-first" });
  for (const binding of [{ folders: ["Work/Sub"] }, { repositories: ["Other/Repo"] }]) {
    await assert.rejects(at.world.finish(agent.call(createProject, { name: "Shadow", ...binding })), { code: "ask-first" });
  }
  await assert.rejects(at.world.finish(agent.call(moveFolder, { from: "Work", to: "Free" }, { expect })), { code: "ask-first" });
  assert.equal(at.me.get(projects, project)!.$.revision, expect);
  assert.equal([...at.me.all(projects)].length, 1);
});

test("two offline claims for the same folder cannot pick a publishing project by key", { tags: ["project.binding"] }, async t => {
  const world = new World(), notes = { "Book/": 0, "Book/Intro.md": 1 };
  const a = await open({ world, notes }), b = await open({ world, notes });
  t.after(async () => { await a.device.close(); await b.device.close(); });
  for (const [at, name] of [[a, "One"], [b, "Two"]] as const) {
    await at.call(createProject, { name, folders: ["Book"], repositories: ["Lab/" + name] });
  }
  await meet(a, b);
  const path = "Book/Intro.md";
  assert.equal((await a.call(getHome, { path })).out.rivals.length, 1);
  await assert.rejects(a.call(getDestination, { path }), { code: "unconfirmed" });
});

test("unresolved branches and targets block only the affected destinations", { tags: ["project.binding"] }, async t => {
  const world = new World(), path = "Book/Intro.md", notes = { "Book/": 0, [path]: 1 };
  const a = await open({ world, notes }), b = await open({ world, notes });
  t.after(async () => { await a.device.close(); await b.device.close(); });
  const { project } = (await a.call(createProject, { name: "Book", folders: ["Book"], repositories: ["lab/a", "lab/b", "lab/c"] })).out;
  await meet(a, b);
  for (const [at, value] of [[a, "staging"], [b, "production"]] as const) {
    await at.call(connectProject, { project, branches: { "lab/a": value }, targets: { "lab/b": value } });
  }
  await meet(a, b);
  await assert.rejects(a.call(getDestination, { path }), { code: "unconfirmed" });
  await assert.rejects(b.call(getDestination, { path, repository: "LAB/B" }), { code: "unconfirmed" });
  assert.equal((await a.call(getDestination, { path, repository: "lab/c" })).out.repository, "lab/c");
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
