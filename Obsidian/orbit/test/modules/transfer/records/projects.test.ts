import assert from "node:assert/strict";
import { test } from "node:test";
import { deleteProject, oldProjectWriter, projects, updateProject } from "../../../../src/contracts/project.ts";
import { tasks, type TaskKey } from "../../../../src/contracts/task.ts";
import { Hub } from "../../../kit/world/carriers.ts";
import { World } from "../../../kit/world/world.ts";
import { old, pageOf, path, uuid } from "../../task/old/old-build.ts";
import { setup } from "./work.ts";

const bindings = "Tools/obsidian/projects.json";
const key = (n: number): TaskKey => `task:${uuid(n)}`;
const page = (...names: string[]) => Buffer.from(pageOf(names.map((project, i) => ({ data: old(80 + i, { project }) }))));
const note = (name: string) => Buffer.from(`---\norbit_project: ${name}\n---\n`);

test("project roles remain an explicit decision after the first import", { tags: ["project.legacy-records"] }, async () => {
  const { files, run, device, orbit, world } = await setup("team-dev23", undefined, "linwei");
  files.clear();
  files.set(bindings, Buffer.from(JSON.stringify({ projects: { ref: { name: "Reference" } } })));
  await run();
  const key = "project:ref" as const;
  const { key: _key, $: _about, about: _words, ...values } = orbit.me.get(projects, key)!;
  const result = await world.finish(orbit.me.call(oldProjectWriter.team, {
    key, record: { from: "orbit-collab", place: bindings, values: { ...values, members: ["eve"], lead: "eve" } },
  }, { press: orbit.press() }));
  assert.equal(result.out, "review");
  const row = orbit.me.get(projects, key)!;
  assert.deepEqual([row.lead, row.members], [null, []]);
  await device.close();
});

test("project names are settled across both editions before either reader writes", { tags: ["project.legacy-records"] }, async () => {
  for (const reverse of [false, true]) {
    const { request, files, reads, run, device, orbit } = await setup("team-dev23", undefined, "linwei", reverse);
    files.clear();
    request.edition = "mixed";
    files.set(path, page("Alpha"));
    files.set("Orbit/projects.json", Buffer.from(JSON.stringify({ projects: [{ id: "alpha", name: "Alpha", folder: "Alpha" }] })));
    files.set("Orbit/data/tasks/2026-09/local--one.jsonl", Buffer.from(JSON.stringify({
      schema: 1, id: uuid(91), op: "create", rev: 1, at: "2026-09-01T00:00:00Z", values: { title: "Check", project: "alpha" },
    })));
    await run();
    assert.deepEqual([...orbit.me.all(projects)].map(row => row.key), ["project:alpha"]);
    for (const n of [80, 91]) assert.equal(orbit.me.get(tasks, key(n))?.project, "project:alpha");
    assert.equal(reads.filter(p => p === path).length, 1);
    assert.deepEqual((await run()).added, []);
    await device.close();
  }
});

test("two old definitions of the same folded name keep both sources and resolve both IDs", { tags: ["project.legacy-records"] }, async () => {
  const { request, files, run, device, reports, orbit } = await setup("team-dev23");
  files.clear();
  request.edition = "mixed";
  files.set(path, page("One", "alpha", "two"));
  files.set(bindings, Buffer.from(JSON.stringify({ projects: { One: { name: "Alpha", folder: "Docs" } } })));
  files.set("Orbit/projects.json", Buffer.from(JSON.stringify({ projects: [{ id: "two", name: "ALPHA", folder: "Extra" }] })));
  await run();
  assert.deepEqual([...orbit.me.all(projects)].map(one => one.name), ["Alpha"]);
  for (const n of [80, 81, 82]) assert.equal(orbit.me.get(tasks, key(n))?.project, "project:One");
  assert.deepEqual(Object.values(orbit.me.get(projects, "project:One")!.folders).sort(), ["Docs", "Extra"]);
  await device.close();
});

test("a project first mentioned in tasks keeps its identity and spellings when defined later", { tags: ["project.legacy-records"] }, async () => {
  const { files, run, reports, orbit, world, device } = await setup("team-dev23", undefined, "linwei");
  files.clear();
  files.set(path, page("Garden", "garden"));
  await run();
  const project = orbit.me.get(tasks, key(80))!.project!;
  await world.finish(orbit.me.call(updateProject, { project, set: { name: "Botanical" } }));
  files.set(path, page("Atlas", "garden"));
  await run();
  const row = orbit.me.get(projects, project)!;
  assert.equal(row.name, "Botanical");
  assert.ok(row.formerNames.includes("garden"));
  assert.equal(row.$.open.length, 0);
  files.set(bindings, Buffer.from(JSON.stringify({ projects: { beds: { name: "Garden", folder: "Outside" } } })));
  files.set(path, page("Atlas", "garden", "beds"));
  await run();
  const live = [...orbit.me.all(projects)];
  assert.equal(live.length, 2);
  assert.equal(orbit.me.get(tasks, key(81))?.project, project);
  assert.equal(orbit.me.get(tasks, key(82))?.project, project);
  assert.deepEqual(Object.values(orbit.me.get(projects, project)!.folders), ["Outside"]);
  assert.ok(!reports.at(-1)!.remarks.some(one => one.is === "missing"));
  assert.deepEqual((await run()).added, []);
  files.set(bindings, Buffer.from(JSON.stringify({ projects: { beds: { name: "Plants", folder: "Inside" } } })));
  files.set(path, page("Atlas", "Plants", "beds"));
  await run();
  assert.equal([...orbit.me.all(projects)].length, 2);
  assert.deepEqual(Object.values(orbit.me.get(projects, project)!.folders).sort(), ["Inside"]);
  await device.close();
});

test("a moved private page cannot disclose its project through preparation", { tags: ["project.legacy-records"] }, async () => {
  const { files, host, run, orbit, device } = await setup("team-dev23");
  files.clear();
  files.set("Docs/Old.md", note("Private work"));
  files.set("Docs/Here.md", note("Public work"));
  host.file = p => p === "Docs/Old.md" ? null : `file:${p}`;
  host.moved = p => p === "Docs/Old.md" ? "Secret/Current.md" : null;
  host.private = p => p.startsWith("Secret/");
  await run();
  assert.deepEqual([...orbit.me.all(projects, "shared")].map(row => row.name), ["Public work"]);
  assert.ok(!device.disk.names("log").some(path => device.disk.peek(path)?.includes("Private work")));
  await device.close();
});

test("two maintainers import the same projects from bindings, tasks, journal and ordinary pages in either reader and file order", { tags: ["project.legacy-records", "task.legacy-records"] }, async () => {
  const world = new World(), hub = new Hub(world);
  const a = await setup("team-dev23", world, "first"), b = await setup("team-dev23", world, "second", true);
  const byName = ({ orbit }: typeof a) => [...orbit.me.all(projects)].map(p => [p.name, p.key]).sort();
  b.host.paths = () => [...b.files.keys()].reverse();
  for (const side of [a, b]) {
    const { files, reads, run, reports, orbit } = side;
    files.set(bindings, Buffer.from(JSON.stringify({ schema: 1, projects: { ref: { name: "Guide", folder: "Docs", repo: "example/reference", docs: "public", branch: "next" } } })));
    files.set(path, page("ref", "Ｇuide", "Garden", "garden"));
    files.set("Handbook.md", note("Atlas"));
    files.set("Collaboration/log/events/2026-09/" + uuid(90) + ".json", Buffer.from(JSON.stringify({
      schema: 1, id: uuid(90), entity: "task", entityId: uuid(91), parents: [], actor: "linwei", at: "2026-09-01T00:00:00Z",
      patch: { title: "Journal", owner: "linwei", project: "Flowers" },
    })));
    await run();
    assert.deepEqual(byName(side).map(([name]) => name), ["Atlas", "Flowers", "Garden", "Guide"]);
    assert.deepEqual([80, 81].map(n => orbit.me.get(tasks, key(n))?.project), ["project:ref", "project:ref"]);
    for (const [n, name] of [[82, "Garden"], [83, "Garden"], [91, "Flowers"]] as const) {
      assert.equal(orbit.me.get(tasks, key(n))?.project, byName(side).find(([title]) => title === name)![1]);
    }
    assert.deepEqual(Object.values(orbit.me.get(projects, "project:ref")!.folders), ["Docs"]);
    const project = orbit.me.get(projects, "project:ref")!;
    assert.deepEqual(project.repositories, ["example/reference"]);
    assert.equal(project.branches["example/reference"], "next");
    assert.equal(project.targets["example/reference"], "public");
    assert.equal(reports[0]!.later.has(project.key), false);
    for (const file of [bindings, path, "Handbook.md"]) assert.equal(reads.filter(p => p === file).length, 1);
    assert.deepEqual((await run()).added, []);
  }
  assert.deepEqual(byName(a), byName(b));
  for (const { device } of [a, b, a, b]) {
    await world.finish(hub.meet(device, "sync"));
    await world.finish(device.orbit.still());
  }
  for (const side of [a, b]) {
    assert.equal(byName(side).length, 4);
    assert.deepEqual([...side.orbit.me.all(projects)].flatMap(p => p.$.open), []);
    const { me } = side.orbit;
    await world.finish(me.call(updateProject, { project: "project:ref" as const, set: { name: "Revised" } }));
    assert.deepEqual((await side.run()).added, []);
    assert.equal(me.get(projects, "project:ref")?.name, "Revised");
    assert.equal(me.get(tasks, key(81))?.project, "project:ref");
    await side.device.close();
  }
});

test("in a personal store a project from the task log stays renamed and a deleted binding stays deleted", { tags: ["project.legacy-records", "project.end"] }, async () => {
  const { orbit: { me }, world, run, reports, device, host, files } = await setup("personal-0.0.12");
  const bound = "project:orbit-synthetic/personal-notes";
  await run();
  const rows = [...me.all(projects)];
  assert.deepEqual(rows.map(p => p.name).sort(), ["Personal Notes", "个人知识库"]);
  const written = rows.find(p => p.name === "个人知识库")!.key;
  assert.equal(me.get(tasks, "task:80000000-0000-4000-8000-000000000004")?.project, written);
  assert.deepEqual(rows.flatMap(p => [p.lead, ...p.members]), [null, null]);
  const report = reports[0]!;
  assert.deepEqual(Object.values(me.get(projects, bound)!.folders).sort(), ["", "Docs"]);
  const project = me.get(projects, bound)!;
  assert.deepEqual(project.repositories, ["orbit-synthetic/personal-notes"]);
  assert.equal(project.branches["orbit-synthetic/personal-notes"], "main");
  assert.equal(report.later.has(bound), false);
  assert.ok(!report.remarks.some(r => r.is === "unknown" && r.path === "Orbit/projects.json"));
  for (const r of report.remarks.filter(r => r.path === "Orbit/projects.json")) assert.doesNotMatch(r.says.en + r.says.zh, /team|member|assign|maintainer|成员|团队|分配/i);
  await world.finish(me.call(updateProject, { project: written, set: { name: "Notebook" } }));
  await world.finish(me.call(deleteProject, { project: bound }, { expect: me.get(projects, bound)!.$.revision }));
  host.paths = () => [...files.keys()].reverse();
  assert.deepEqual((await run()).added, []);
  assert.equal(me.get(projects, written)?.name, "Notebook");
  assert.equal(me.fate(projects, bound), "deleted");
  await device.close();
});

test("shared IDs and names stay unresolved with the old words; a shared folder has one holder and a remark", { tags: ["project.legacy-records"] }, async () => {
  const { orbit: { me }, run, files, reports, device } = await setup("team-dev22");
  files.set(bindings, Buffer.from(JSON.stringify({ projects: [
    { id: "twice", name: "First", folder: "Guide" }, { id: "twice", name: "Second", folder: "Drawings" },
    { id: "north", name: "Maps", folder: "Guide" }, { id: "south", name: "Maps", folder: "South" }, 42,
  ] })));
  files.set(path, page("twice", "Maps", "north", "Second"));
  await run();
  const report = reports[0]!, rows = [...me.all(projects)];
  assert.equal(rows.length, 4);
  for (const [n, words] of [[80, "twice"], [81, "Maps"]] as const) {
    assert.equal(me.get(tasks, key(n))?.project, null);
    assert.equal((report.later.get(key(n)) as { project: string }).project, words);
    assert.ok(report.remarks.some(r => r.field === "project" && r.is === "guess" && r.words === words));
  }
  assert.equal(me.get(tasks, key(82))?.project, "project:north");
  assert.equal(me.get(tasks, key(83))?.project, rows.find(p => p.name === "Second")!.key);
  assert.ok(report.remarks.some(r => r.field === "folder" && r.words === "Guide"));
  assert.deepEqual(rows.flatMap(p => Object.values(p.folders)).sort(), ["Drawings", "South"]);
  assert.equal(report.counts.find(row => row.kind === projects.id)?.unread, 1);
  assert.deepEqual((await run()).added, []);
  await device.close();
});

test("a private task or page cannot make a public project from its words", { tags: ["project.legacy-records"] }, async () => {
  const { orbit: { me }, run, files, host, device } = await setup("team-dev20");
  files.set(path, page("Not shared"));
  files.set("Private.md", note("Hidden"));
  files.set("Public.md", note("Published"));
  host.private = p => p === path || p === "Private.md";
  await run();
  assert.deepEqual([...me.all(projects)].map(p => p.name), ["Published"]);
  await device.close();
});
