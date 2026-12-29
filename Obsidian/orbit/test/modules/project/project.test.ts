import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { archiveProject, createProject, deleteProject, getProject, listProjects, projects, restoreProject, setPeople, updateProject, type Project, type ProjectKey } from "../../../src/contracts/project.ts";
import { createTask, getTask, listTasks, type TaskKey } from "../../../src/contracts/task.ts";
import { Device as Team, detail, editor, people, project } from "../task/fixture.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { undo } from "../../../src/kernel/index.ts";
import { open } from "./fixture.ts";

const loaded = [project, detail, editor];

for (const action of ["rename", "archive", "delete"] as const) {
  test(`a member cannot undo another lead's project ${action}`, { tags: ["project.record", "project.end"] }, async t => {
    const { call, orbit, me, world, device } = await open({ team: true, person: "gh-alice" });
    t.after(() => device.close());
    const { out: { project } } = await call(createProject, { name: "Plan A" });
    const bob = orbit.as({ person: "gh-bob" }, "window");
    await assert.rejects(world.finish(bob.call(updateProject, { project, set: { name: "Bob" } }, { press: orbit.press() })), { code: "not-allowed" });
    const { act } = action === "rename" ? await call(updateProject, { project, set: { name: "Plan B" } })
      : action === "archive" ? await call(archiveProject, { project })
      : await call(deleteProject, { project }, { expect: [me.get(projects, project)!.$.revision] });
    await assert.rejects(world.finish(bob.call(undo, { act: act! }, { press: orbit.press() })), { code: "not-allowed" });
    const row = me.get(projects, project);
    assert.equal(action === "rename" ? row?.name : action === "archive" ? row?.archived : Boolean(row), action === "rename" ? "Plan B" : action === "archive");
    await call(undo, { act: act! });
    assert.equal(me.get(projects, project)?.name, "Plan A");
    assert.equal(me.get(projects, project)?.archived, false);
  });
}

test("a project may have several repository names, compared without case but displayed as written", async () => {
  const world = new World(), device = new Device(world, loaded, "ada");
  const { me } = await device.open();
  const { out: { project } } = await world.finish(me.call(createProject, { name: "Guide", repositories: ["Orbit/Tools", "Orbit/Docs"] }));
  const repos = async () => (await world.finish(me.call(getProject, { project }))).out.repositories;
  assert.deepEqual(await repos(), ["Orbit/Tools", "Orbit/Docs"]);
  await world.finish(me.call(updateProject, { project, set: { repositories: { remove: ["orbit/tools"], add: ["Owner/Some.Name"] } } }));
  assert.deepEqual(await repos(), ["Orbit/Docs", "Owner/Some.Name"]);
  for (const repositories of [["x/Y", "X/y"], ["a/" + "x".repeat(199)], ["repo"], ["owner/.."], ["https://example.com/path"]]) {
    await assert.rejects(world.finish(me.call(createProject, { name: "Other", repositories })), { code: "invalid" });
  }
  await assert.rejects(world.finish(me.call(updateProject, { project, set: { repositories: { add: ["../bad"] } } })), { code: "invalid" });
  assert.deepEqual(await repos(), ["Orbit/Docs", "Owner/Some.Name"]);
});

test("the key survives changes of name and archive; a current name takes priority over a former one", async () => {
  const world = new World(), device = new Device(world, loaded, "ada");
  const { me } = await device.open();
  const { out: { project } } = await world.finish(me.call(createProject, { name: "Spring Guide" }));
  await assert.rejects(world.finish(me.call(createProject, { name: "Ｓpring  Guide" })), { code: "name-taken" });
  await world.finish(me.call(updateProject, { project, set: { name: "Summer" } }));
  await world.finish(me.call(updateProject, { project, set: { name: " Summer " } }));
  const called = async (called: string) => (await world.finish(me.call(listProjects, { called }))).out.projects.map(row => row.key);
  assert.deepEqual(await called("spring GUIDE"), [project]);
  await assert.rejects(world.finish(me.call(createProject, { name: "spring guide" })), { code: "former-name" });
  const { out } = await world.finish(me.call(createProject, { name: "Spring Guide", again: true }));
  assert.deepEqual(await called("Spring Guide"), [out.project]);
  await world.finish(me.call(createProject, { name: project }));
  assert.deepEqual(await called(project), [project]);
  await world.finish(me.call(archiveProject, { project }));
  assert.deepEqual(await called("Summer"), []);
  const archived = (await world.finish(me.call(getProject, { project }))).out;
  assert.deepEqual([archived.name, archived.formerNames, archived.archived], ["Summer", ["Spring Guide"], true]);
  await world.finish(me.call(restoreProject, { project }, { expect: me.get(projects, project)!.$.revision }));
  await world.finish(me.call(deleteProject, { project }, { expect: me.get(projects, project)!.$.revision }));
  await world.finish(me.call(restoreProject, { project }, { expect: device.orbit.store.table(projects).revision(project) }));
  assert.equal(me.get(projects, project)?.name, "Summer");
  await device.close();
});

test("offline projects with the same name do not combine, even beside a name with a numeric suffix", async () => {
  const world = new World(9), hub = new Hub(world);
  const devices = [new Device(world, loaded, "ada"), new Device(world, loaded, "bob")];
  for (const device of devices) {
    const orbit = await device.open();
    await world.finish(orbit.me.call(createProject, { name: "Guide" }));
  }
  await world.finish(devices[0]!.orbit.me.call(createProject, { name: "Guide#2" }));
  for (let i = 0; i < 2; i++) for (const device of devices) await world.finish(hub.meet(device, "sync"));
  for (const device of devices) {
    const { out } = await world.finish(device.orbit.me.call(listProjects, { called: "Guide" }));
    assert.equal(new Set(out.projects.map(p => p.key)).size, 2);
    assert.equal([...device.orbit.me.all(projects)].length, 3);
    await device.close();
  }
});

test("an agent creates freely alone; naming its owner as a team project lead requires one confirmation", async () => {
  const world = new World();
  const team = new Team(world, loaded, "gh-ada");
  const orbit = await team.open(), { me } = orbit;
  const { out: { project } } = await world.finish(me.call(createProject, { name: "Guide", note: "file:unknown", files: ["file:other"] }));
  const read = (await world.finish(me.call(getProject, { project }))).out;
  assert.deepEqual([read.lead, read.note, read.files], ["gh-ada", null, []]);
  assert.equal((await world.finish(me.call(listProjects, {}))).out.projects[0]?.note, null);
  await world.finish(me.call(deleteProject, { project }, { expect: me.get(projects, project)!.$.revision }));
  await world.finish(me.call(restoreProject, { project }, { expect: orbit.store.table(projects).revision(project) }));
  await world.finish(me.call(setPeople, { project, set: { lead: "gh-bob" } }));
  await assert.rejects(world.finish(me.call(deleteProject, { project }, { expect: me.get(projects, project)!.$.revision })), { code: "not-allowed" });
  const agent = orbit.as({ person: "gh-ada", agent: { id: "alpha" } }, "agent");
  const input = { name: "Handbook" };
  const { out } = await world.finish(agent.call(createProject, input));
  assert.equal(me.get(projects, out.project)?.lead, "gh-ada");
  await world.finish(agent.call(setPeople, { project: out.project, set: { members: { add: ["gh-bob"] } } }));
  await world.finish(agent.call(archiveProject, { project: out.project }, { expect: me.get(projects, out.project)!.$.revision }));
  assert.equal(me.get(projects, out.project)?.archived, true);
  await world.finish(agent.call(restoreProject, { project: out.project }, { expect: me.get(projects, out.project)!.$.revision }));
  assert.equal(me.get(projects, out.project)?.archived, false);
  await world.finish(agent.call(deleteProject, { project: out.project }, { expect: me.get(projects, out.project)!.$.revision }));
  assert.equal(me.get(projects, out.project), undefined);
  await world.finish(agent.call(restoreProject, { project: out.project }, { expect: orbit.store.table(projects).revision(out.project) }));
  assert.equal(me.get(projects, out.project)?.name, "Handbook");
  await assert.rejects(world.finish(agent.call(deleteProject, { project }, { expect: me.get(projects, project)!.$.revision })), { code: "not-allowed" });
  await team.close();
  const solo = new Device(world, loaded, "ada");
  const local = await solo.open();
  const ownAgent = local.as({ person: "ada", agent: { id: "alpha" } }, "agent");
  const created = await world.finish(ownAgent.call(createProject, { name: "Manual" }));
  assert.equal(local.me.get(projects, created.out.project)?.lead, null);
  await solo.close();
});

test("lead and members are stored as who they mean, so every device of a person and every teammate reads the same", async () => {
  const world = new World(), hub = new Hub(world), devices = ["gh-ada", "gh-ada", "gh-bob"].map(name => new Team(world, loaded, name));
  for (const device of devices) { await device.open(); await world.finish(device.orbit.part("project").start()); }
  const [ada, phone] = devices as [Team, Team], { me } = ada.orbit;
  const { out: { project } } = await world.finish(me.call(createProject, { name: "Guide" }));
  await world.finish(me.call(setPeople, { project, set: { lead: "me", members: { add: ["me", "gh-bob"] } } }));
  for (let round = 0; round < 2; round++) for (const device of devices) await world.finish(hub.meet(device, "sync"));
  for (const { orbit } of devices) {
    const { out } = await world.finish(orbit.me.call(getProject, { project }));
    assert.deepEqual([out.lead, out.members.toSorted()], ["gh-ada", ["gh-ada", "gh-bob"]]);
  }
  for (const set of [{ lead: "" }, { lead: " " }, { members: { add: [""] } }]) {
    await assert.rejects(world.finish(me.call(setPeople, { project, set })), { code: "unknown-person" });
  }
  await world.finish(phone.orbit.me.call(setPeople, { project, set: { members: { remove: ["me"] } } }));
  assert.deepEqual(phone.orbit.me.get(projects, project)!.members, ["gh-bob"]);
  await world.finish(phone.orbit.me.call(archiveProject, { project }));
  await assert.rejects(world.finish(phone.orbit.me.call(archiveProject, { project })), { code: "unavailable" });
  await world.finish(phone.orbit.me.call(restoreProject, { project }, { expect: phone.orbit.me.get(projects, project)!.$.revision }));
  await world.finish(phone.orbit.me.call(deleteProject, { project }, { expect: phone.orbit.me.get(projects, project)!.$.revision }));
  for (const device of devices) await device.close();
});

test("a team device cannot claim an identically named local lead on another device", async () => {
  const world = new World(), hub = new Hub(world);
  const a = new Team(world, loaded, "me"), b = new Team(world, loaded, "me");
  await a.open();
  await b.open();
  const { out: { project } } = await world.finish(a.orbit.me.call(createProject, { name: "Guide" }));
  await world.finish(b.orbit.part("project").start());
  for (const device of [a, b]) await world.finish(hub.meet(device, "sync"));
  const reader = b.orbit.me;
  assert.equal((await world.finish(reader.call(getProject, { project }))).out.lead, null);
  await assert.rejects(world.finish(reader.call(setPeople, { project, set: { lead: "gh-bob" } })), { code: "not-allowed" });
  await assert.rejects(world.finish(reader.call(updateProject, { project, set: { name: "Claimed" } })), { code: "not-allowed" });
  await a.close();
  await b.close();
});

test("padded names are refused and re-adding a team member replaces legacy raw me", async () => {
  const world = new World(), hub = new Hub(world);
  const a = new Team(world, loaded, "gh-ada"), phone = new Team(world, loaded, "gh-ada");
  await a.open();
  await phone.open();
  await world.finish(phone.orbit.part("project").start());
  const { out: { project } } = await world.finish(a.orbit.me.call(createProject, { name: "Legacy" }));
  await assert.rejects(world.finish(a.orbit.me.call(setPeople, { project, set: { lead: " gh-bob " } })), { code: "unknown-person" });
  await assert.rejects(world.finish(a.orbit.me.call(setPeople, { project, set: { members: { add: [" me "] } } })), { code: "unknown-person" });
  const table = a.orbit.store.table(projects);
  await world.finish(a.orbit.store.commit({
    by: { person: "gh-ada" }, via: "window", op: "project.people",
    do: [table.change(project, { "members/me": true })],
  }));
  for (const d of [a, phone]) await world.finish(hub.meet(d, "sync"));
  assert.deepEqual((await world.finish(phone.orbit.me.call(getProject, { project }))).out.members, []);
  await world.finish(a.orbit.me.call(setPeople, { project, set: { members: { add: ["gh-ada"] } } }));
  for (const d of [a, phone]) await world.finish(hub.meet(d, "sync"));
  assert.deepEqual((await world.finish(phone.orbit.me.call(getProject, { project }))).out.members, ["gh-ada"]);
  await a.close();
  await phone.close();
});

test("an imported project without a known author never grants maker rights to its importer", async () => {
  const world = new World(), team = new Team(world, loaded, "gh-bob");
  const orbit = await team.open();
  await world.finish(orbit.part("project").start());
  const project = "project:old-unknown" as ProjectKey;
  const set = { name: "Imported", archived: false, lead: "gh-alice" };
  const sum = await orbit.store.hash(["p.md", null, null, null, set]);
  await world.finish(orbit.store.commit({
    by: { person: "gh-bob" }, via: "window", op: "project.import",
    do: [{ in: projects.id, id: project, made: true, seen: [], set, old: { from: "dev23", place: "p.md", sum } }],
  }));
  await assert.rejects(world.finish(orbit.me.call(updateProject, { project, set: { name: "Stolen" } })), { code: "not-allowed" });
  await team.close();
});

async function projectPair(t: TestContext, second = "gh-ada") {
  const { all, meet } = await people("gh-ada", second);
  for (const at of all) t.after(() => at.device.close());
  return { both: [all[0]!, all[1]!] as const, meet };
}

for (const kind of ["git", "sync"] as const) {
  test(`${kind}: offline project edits merge, stale updates fail and conflicting names survive on both devices`, { tags: ["project.fresh-table"] }, async t => {
    const { both, meet } = await projectPair(t), [laptop, phone] = both;
    for (const at of both) at.orbit.setRole("maintainer");
    const { out: { project } } = await laptop.me(createProject, { name: "Guide", about: "The harbour", repositories: ["Orbit/Docs", "Orbit/Old"] });
    const row = (at: typeof laptop): Project => at.orbit.me.get(projects, project)!;
    await meet([0, 1], kind);
    const before = row(phone).$.revision;
    await laptop.me(updateProject, { project, set: { about: "The harbour in winter", repositories: { add: ["Orbit/Tools"], remove: ["orbit/old"] } } });
    await phone.me(updateProject, { project, set: { name: "Handbook", repositories: { add: ["Orbit/Site"] } } });
    await phone.me(setPeople, { project, set: { members: { add: ["gh-bob"] } } });
    await meet([1, 0], kind);
    for (const at of both) {
      const { out } = await at.me(getProject, { project });
      assert.deepEqual([out.name, out.formerNames, out.about, out.repositories.toSorted(), out.members, out.lead], ["Handbook", ["Guide"], "The harbour in winter", ["Orbit/Docs", "Orbit/Site", "Orbit/Tools"], ["gh-bob"], "gh-ada"]);
      assert.deepEqual(row(at).$.open, []);
    }
    await assert.rejects(phone.me(updateProject, { project, set: { about: "Written over it" } }, { expect: before }), { code: "changed" });
    assert.equal((await phone.me(getProject, { project })).out.about, "The harbour in winter");

    await laptop.me(updateProject, { project, set: { name: "Harbour" } });
    await phone.me(updateProject, { project, set: { name: "Port" } });
    await meet([0, 1], kind);
    assert.equal(row(laptop).name, row(phone).name);
    for (const at of both) {
      const others = row(at).$.open.map(one => one.is === "other-value" && one.field === "name" ? one.value : one.is);
      assert.deepEqual([row(at).name, ...others].toSorted(), ["Harbour", "Port"]);
      await assert.rejects(at.me(updateProject, { project, set: { name: "Quay" } }), { code: "conflict" });
      assert.deepEqual((await at.me(listProjects, { called: "handbook" })).out.projects.map((one: { key: string }) => one.key), [project]);
    }
  });
}

test("restoring a project reconnects its tasks, including one a colleague added offline", { tags: ["project.end"] }, async t => {
  const { both, meet } = await projectPair(t, "gh-bob"), [ada, bob] = both;
  const { out: { project } } = await ada.me(createProject, { name: "Guide" });
  const { out: { tasks: [print] } } = await ada.me(createTask, { title: "Print", project });
  await meet();
  const saw = (at: typeof ada) => ({ expect: at.orbit.store.table(projects).revision(project) });
  const homes = async (at: typeof ada, tasks: readonly TaskKey[]) => Promise.all(tasks.map(async task => {
    const { out } = await at.me(getTask, { task });
    return out.project?.name ?? null;
  }));
  const listed = async (at: typeof ada, scope?: "archive" | "all") => (await at.me(listProjects, scope ? { in: scope } : {})).out.projects.length;
  const open = async (at: typeof ada) => (await at.me(listTasks, {})).out.tasks.map((one: { title: string }) => one.title).toSorted();

  await assert.rejects(bob.me(deleteProject, { project }, saw(bob)), { code: "not-allowed" });
  await ada.me(deleteProject, { project }, saw(ada));
  const { out: { tasks: [bind] } } = await bob.me(createTask, { title: "Bind", project });
  await meet();
  for (const at of both) {
    assert.equal(await listed(at, "all"), 0);
    assert.deepEqual(await homes(at, [print, bind]), [null, null]);
    assert.deepEqual([at.get(print).project, at.get(bind).project], [project, project]);
    assert.deepEqual(await open(at), ["Bind", "Print"]);
  }
  await assert.rejects(bob.me(restoreProject, { project }, saw(bob)), { code: "not-allowed" });
  await ada.me(restoreProject, { project }, saw(ada));
  await meet();
  for (const at of both) assert.deepEqual(await homes(at, [print, bind]), ["Guide", "Guide"]);

  await ada.me(archiveProject, { project });
  await meet();
  for (const at of both) {
    assert.deepEqual([await listed(at), await listed(at, "archive")], [0, 1]);
    assert.deepEqual(await homes(at, [print, bind]), ["Guide", "Guide"]);
    assert.deepEqual(await open(at), ["Bind", "Print"]);
  }
});

test("a project edited offline survives deletion until the person deleting it sees the edit", { tags: ["project.end", "project.fresh-table"] }, async t => {
  const { both, meet } = await projectPair(t), [laptop, phone] = both;
  const { out: { project } } = await laptop.me(createProject, { name: "Guide" });
  await meet();
  await laptop.me(deleteProject, { project }, { expect: laptop.orbit.me.get(projects, project)!.$.revision });
  await phone.me(updateProject, { project, set: { about: "Still at work" } });
  await meet();
  for (const at of both) {
    assert.equal((await at.me(getProject, { project })).out.about, "Still at work");
    const row: Project = at.orbit.me.get(projects, project)!;
    assert.deepEqual(row.$.open.map(one => one.is), ["deleted-unseen"]);
  }
  await laptop.me(deleteProject, { project }, { expect: laptop.orbit.me.get(projects, project)!.$.revision });
  await meet();
  for (const at of both) assert.equal(at.orbit.me.get(projects, project), undefined);
});
