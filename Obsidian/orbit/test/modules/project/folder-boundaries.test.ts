import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { ensureFile } from "../../../src/contracts/document.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { connectProject, createProject, getDestination, getHome, makeProject, moveFolder, openProject, projects, updateProject, type ProjectKey } from "../../../src/contracts/project.ts";
import { createTask, tasks } from "../../../src/contracts/task.ts";
import { agentEntry, contract, implement, offer, Refusal, undo, updateSettings, type AgentEntry, type Module, type Of, type Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { folderKey } from "../../../src/shared/home.ts";
import { screens } from "../../../src/ui/index.ts";
import { Hub, type Kind } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";

const parts = modules.filter(m => ["access", "anchor", "guard", "project", "task", "detail", "editor"].includes(m.of.id));

class Desk extends VaultDevice {
  readonly team: boolean;
  constructor(t: TestContext, world: World, person = "ada", team = true, extra: readonly Module[] = []) {
    super(world, [...parts, ...extra], person);
    this.team = team;
    t.after(() => this.close());
  }
  override setup(): Setup {
    const base = super.setup();
    return this.team ? { ...base, workspace: { kind: "team", name: "Maps" }, environment: { role: "maintainer" } } : base;
  }
  async start() {
    await this.open();
    if (this.team && !this.orbit.me.setting(privateFolder)) {
      await this.world.finish(this.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Journals" } }, { press: this.orbit.press() }));
    }
    await this.world.finish(this.orbit.part("project").start());
    await this.settle();
  }
  settle() { return this.world.finish(this.orbit.still()); }
  async make(name: string, folders: string[] = []) {
    return (await this.world.finish(this.orbit.me.call(createProject, { name, folders }))).out.project;
  }
  bind(project: ProjectKey, add: string[], remove: string[] = []) {
    return this.world.finish(this.orbit.me.call(connectProject, { project, folders: { add, remove } }));
  }
  row(project: ProjectKey) { return this.orbit.me.get(projects, project)!; }
  paths(project: ProjectKey) { return Object.values(this.row(project).folders).sort(); }
  async home(path: string) { return (await this.world.finish(this.orbit.me.call(getHome, { path }))).out; }
  async registerNote(path: string) { return (await this.world.finish(this.orbit.me.call(ensureFile, { path }))).out.file; }
}

function pair(t: TestContext, kind: Kind) {
  const world = new World(24), hub = new Hub(world);
  const a = new Desk(t, world), b = new Desk(t, world, "bob");
  async function meet() {
    for (const desk of [a, b, a, b]) {
      await world.finish(hub.meet(desk, kind));
      await desk.settle();
    }
  }
  return { a, b, meet };
}

test("two offline spellings of a folder make one removable assignment, including after restart", async t => {
  const { a, b, meet } = pair(t, "git");
  a.vault.seedFolder("Guides/Café");
  b.vault.seedFolder("guides/Cafe\u0301");
  await a.start();
  await b.start();
  const guide = await a.make("Guide");
  await meet();
  await a.bind(guide, ["Guides/Café"]);
  await b.bind(guide, ["guides\\Cafe\u0301"]);
  await meet();
  await b.close();
  await b.start();
  for (const desk of [a, b]) assert.deepEqual(desk.paths(guide).map(folderKey), ["guides/café"]);
  b.vault.moveFolder("guides/Cafe\u0301", "guides/Tea");
  await b.settle();
  assert.deepEqual(b.paths(guide), ["guides/Tea"]);
  await b.bind(guide, [], ["GUIDES/Tea"]);
  await meet();
  assert.deepEqual(a.paths(guide), []);
  assert.ok(b.vault.has("guides/Tea"));
});

test("rival offline claims stay visible on both devices but an already known owner blocks a third", async t => {
  const { a, b, meet } = pair(t, "sync");
  for (const desk of [a, b]) {
    desk.vault.seedFolder("Guides");
    desk.vault.seedFolder("Guides/Maps");
    desk.vault.seed("Guides/Maps/A.md", "Route");
    await desk.start();
  }
  const outer = await a.make("Guide", ["Guides"]);
  const left = await a.make("Map A", ["Guides/Maps"]);
  const right = await b.make("Map B", ["Guides/Maps"]);
  await meet();
  const [winner, rival] = [left, right].sort();
  for (const desk of [a, b]) {
    const claim = await desk.home("Guides/Maps/A.md");
    assert.equal(claim.home, winner);
    assert.deepEqual(claim.rivals, [rival]);
  }
  await assert.rejects(a.bind(outer, ["Guides/Maps"], ["Guides"]), { code: "folder-taken" });
  assert.deepEqual(a.paths(outer), ["Guides"]);
});

for (const team of [true, false]) test(`${team ? "Team" : "Solo"}: an agent cannot use private folders or distinguish a missing one`, { tags: ["project.safe-folders"] }, async t => {
  const world = new World(), d = new Desk(t, world, "ada", team), path = team ? "Work/Journals" : "Work/Private";
  for (const folder of ["Work", path]) d.vault.seedFolder(folder);
  await d.start();
  const project = await d.make("Book", ["Work"]), expect = d.row(project).$.revision;
  const agent = d.orbit.as({ person: "ada", agent: { id: "writer" } }, "agent");
  assert.equal((await world.finish(agent.call(getHome, { path }))).out.home, null);
  await assert.rejects(world.finish(agent.call(getDestination, { path })), { code: "private" });
  for (const folder of [path, path + "/Absent"]) {
    await assert.rejects(world.finish(agent.call(makeProject, { path: folder })), { code: "private" });
    await assert.rejects(world.finish(agent.call(createProject, { name: "Leak", folders: [folder] })), { code: "private" });
  }
  assert.deepEqual((await world.finish(agent.call(moveFolder, { from: "Work", to: path }, { expect }))).out.projects, []);
  assert.deepEqual(d.paths(project), ["Work"]);
  assert.equal([...d.orbit.me.all(projects)].length, 1);
});

test("looking up and opening shared paths in an own-chat run never reads private content", { tags: ["project.open-from-folder", "project.of-file"] }, async t => {
  const world = new World(), of = contract({ id: "agent", name: { en: "Agent", zh: "智能体" }, uses: [agentEntry] });
  let entry!: AgentEntry;
  const d = new Desk(t, world, "ada", true, [{ of, load: async () => ({ default: implement(of, context => {
    entry = context.use(agentEntry);
    return {};
  }) }) }]);
  const setup = d.setup.bind(d);
  d.setup = () => {
    const base = setup();
    return { ...base, services: [...base.services ?? [], offer(screens, { here: { host: { life: { ended: true } } } } as never)] };
  };
  const path = "Work/Public.md";
  d.vault.seed(path, "Shared");
  d.vault.seedFolder("Work");
  d.vault.seedFolder("Free");
  await d.start();
  const project = await d.make("Book", ["Work"]);
  await world.finish(d.orbit.part("agent").start());
  const end = new AbortController();
  t.after(() => end.abort());
  const run = entry.open({ from: d.orbit.me, agent: { id: "writer" }, signal: end.signal, answer: { at: "own-chat" }, bounds: () => ({ yes: true }) });
  assert.equal((await world.finish(run.call(getHome, { path }))).out.home, project);
  assert.equal(entry.drew(run), false);
  assert.equal((await world.finish(run.call(openProject, { path }))).out.shown, "offered");
  assert.equal((await world.finish(run.call(makeProject, { path: "Free" }))).out.shown, "offered");
  assert.equal(entry.drew(run), false);
});

test("a missing or fifty-first folder leaves the entire project alone and removing a folder leaves its notes", async t => {
  const d = new Desk(t, new World(), "ada", false);
  const names = Array.from({ length: 51 }, (_, i) => "Area " + i);
  for (const name of names) d.vault.seedFolder(name);
  for (let i = 0; i < 10_000; i++) d.vault.seedMeta("Area 0/" + i + ".md", 40, 1_000 + i);
  d.vault.seed("Area 0/Draft.md", "Original words");
  await d.start();
  const { reads, bytes } = d.vault.counts;
  const id = await d.make("Areas", names.slice(0, 50));
  const revision = d.row(id).$.revision;
  await assert.rejects(d.bind(id, ["Missing"], ["Area 0"]), { code: "no-folder" });
  await assert.rejects(d.bind(id, ["Area 50"]), { code: "too-many" });
  assert.equal(d.row(id).$.revision, revision);
  assert.equal((await d.home("Area 0/Draft.md")).home, id);
  await d.bind(id, [], ["Area 0"]);
  assert.equal((await d.home("Area 0/Draft.md")).home, null);
  assert.equal(d.vault.textOf("Area 0/Draft.md"), "Original words");
  assert.ok(d.vault.has("Area 0"));
  assert.ok(d.vault.counts.reads - reads + d.vault.counts.bytes - bytes < 10);

  const inbox = await d.make("Inbox", ["Area 0"]);
  d.vault.remove("Area 1");
  await d.settle();
  assert.ok(d.paths(id).includes("Area 1"));
  d.vault.moveFolder("Area 0", "Area 1");
  await d.settle();
  assert.equal(d.vault.textOf("Area 1/Draft.md"), "Original words");
  const claim = await d.home("Area 1/Draft.md");
  assert.deepEqual([claim.home, ...claim.rivals], [id], "A local move cannot add a second owner to an already bound path");
  assert.ok(!d.paths(inbox).includes("Area 1"));
});

test("two rapid folder renames, a repeated notification and the reverse move keep the folder key and never claim private paths", async t => {
  const d = new Desk(t, new World());
  d.vault.seedFolder("A");
  d.vault.seedFolder("A/Maps");
  d.vault.seed("A/Maps/N.md", "Map");
  await d.start();
  const id = await d.make("Maps", ["A/Maps"]);
  const keys = Object.keys(d.row(id).folders);
  d.vault.moveFolder("A", "B");
  d.vault.moveFolder("B", "C");
  await d.settle();
  assert.deepEqual(d.paths(id), ["C/Maps"]);
  const revision = d.row(id).$.revision;
  await d.world.finish(d.orbit.me.call(moveFolder, { from: "B", to: "C" }));
  assert.equal(d.row(id).$.revision, revision);
  d.vault.moveFolder("C", "A");
  await d.settle();
  assert.deepEqual(d.paths(id), ["A/Maps"]);
  assert.deepEqual(Object.keys(d.row(id).folders), keys);
  d.vault.moveFolder("A", "Private/Work");
  await d.settle();
  assert.deepEqual(d.paths(id), ["A/Maps"]);
  await assert.rejects(d.bind(id, ["Private/Work/Maps"]), { code: "private" });
  d.vault.seedFolder("Guides/Journals");
  d.vault.seed("Guides/Journals/Personal.md", "Not for the team");
  assert.equal((await d.register()).privacy("Guides/Journals/Personal.md", d.orbit.me), "private");
  await assert.rejects(d.bind(id, ["Guides/Journals"]), { code: "private" });
});

test("a parent renamed on one device includes a subfolder added on another before either saw the other change", async t => {
  const { a, b, meet } = pair(t, "sync");
  for (const desk of [a, b]) {
    desk.vault.seedFolder("Guides");
    desk.vault.seedFolder("Guides/Maps");
    desk.vault.seed("Guides/Maps/Port.md", "The harbour", 1_000);
    await desk.start();
  }
  const guide = await a.make("Guide", ["Guides"]), maps = await a.make("Maps");
  await a.registerNote("Guides/Maps/Port.md");
  await meet();
  a.vault.moveFolder("Guides", "Books");
  await a.settle();
  await b.bind(maps, ["Guides/Maps"]);
  b.vault.moveFolder("Guides", "Books", { is: "other" });
  await b.settle();
  await meet();
  for (const desk of [a, b]) {
    assert.deepEqual(desk.paths(guide), ["Books"]);
    assert.deepEqual(desk.paths(maps), ["Books/Maps"]);
    assert.equal((await desk.home("Books/Maps/Port.md")).home, maps);
  }
});

test("a closed vault follows a whole move but not two notes that went different ways", async t => {
  const d = new Desk(t, new World());
  for (const folder of ["Together", "Apart"]) {
    d.vault.seedFolder(folder);
    for (const n of [1, 2]) d.vault.seed(folder + "/" + n + ".md", folder + " note " + n, 1000 + n);
  }
  await d.start();
  const id = await d.make("Reference", ["Together", "Apart"]);
  const first = await d.registerNote("Together/1.md"), second = await d.registerNote("Together/2.md");
  await d.registerNote("Apart/1.md");
  await d.registerNote("Apart/2.md");
  await d.close();
  d.vault.moveFolderSilent("Together", "Moved");
  d.vault.moveFolderSilent("Apart", "Left");
  d.vault.seedFolder("Right");
  assert.ok(d.vault.renameSilent("Left/2.md", "Right/2.md"));
  await d.start();
  const register = await d.register();
  assert.equal(register.keyOf("Moved/1.md", d.orbit.me), first);
  assert.equal(register.keyOf("Moved/2.md", d.orbit.me), second);
  assert.deepEqual(d.paths(id), ["Apart", "Moved"]);
  assert.equal((await d.home("Moved/1.md")).home, id);
  assert.equal((await d.home("Left/1.md")).home, null);
});

test("a member who loses the maintainer role cannot change folders directly, through an agent or by Undo", async t => {
  const d = new Desk(t, new World());
  for (const path of ["A", "B"]) d.vault.seedFolder(path);
  await d.start();
  const { orbit, world } = d;
  const project = await d.make("Area");
  const { act } = await d.bind(project, ["A"]);
  assert.ok(act);
  orbit.setRole(null);
  const input = { project, folders: { add: ["B"] } };
  const denials: string[] = [];
  const refused = (error: unknown) => {
    assert.ok(error instanceof Refusal);
    assert.equal(error.code, "not-allowed");
    denials.push(error.says.en);
    return true;
  };
  await assert.rejects(world.finish(orbit.me.call(connectProject, input, { press: orbit.press() })), refused);
  const agent = orbit.as({ person: "ada", agent: { id: "alphaino" } }, "agent");
  await assert.rejects(world.finish(agent.call(connectProject, input)), refused);
  for (const source of ["command", "link"]) {
    const caller = orbit.as({ person: "ada" }, source);
    await assert.rejects(world.finish(caller.call(connectProject, input, { press: orbit.press() })), refused);
  }
  await assert.rejects(world.finish(orbit.me.call(undo, { act })), refused);
  assert.deepEqual(d.paths(project), ["A"]);
  const rename = await world.finish(orbit.me.call(updateProject, { project, set: { name: "Renamed" } }));
  assert.ok(rename.act);
  const bob = orbit.as({ person: "bob" }, "window");
  await assert.rejects(world.finish(bob.call(undo, { act: rename.act })));
  assert.equal(d.row(project).name, "Renamed");
  for (const text of denials) assert.match(text, /maintainer/i);
});

test("a new task takes its note's deepest project only when no project or parent was named", async t => {
  const d = new Desk(t, new World(), "ada", false);
  d.vault.seedFolder("Maps");
  d.vault.seed("Maps/A.md", "A");
  await d.start();
  const root = await d.make("All", [""]), maps = await d.make("Maps", ["Maps"]);
  const file = await d.registerNote("Maps/A.md"), { me } = d.orbit;
  const make = async (input: Of<typeof createTask.input>) => {
    const { out } = await d.world.finish(me.call(createTask, input));
    return out.tasks[0]!;
  };
  const note = await make({ title: "Note", home: { as: "note", file, at: "1", words: "A" } });
  const linked = await make({ title: "Linked", files: [file] });
  const explicit = await make({ title: "Parent", files: [file], project: root });
  const child = await make({ title: "Child", files: [file], parent: explicit });
  assert.equal(me.get(tasks, note)?.project, maps);
  assert.equal(me.get(tasks, linked)?.project, maps);
  assert.equal(me.get(tasks, explicit)?.project, root);
  assert.notEqual(me.get(tasks, child)?.project, maps);
  assert.ok(d.vault.rename("Maps/A.md", "A.md"));
  await d.settle();
  assert.equal((await d.home("A.md")).home, root);
  assert.equal(me.get(tasks, note)?.project, maps);
});
