import assert from "node:assert/strict";
import { test } from "node:test";
import { createProject, updateProject } from "../../../src/contracts/project.ts";
import { archiveTask, assignTask, createTask, finishTask, getDescription, getTask, limits, listTasks, moveTask, restoreTask, splitTask, submitTask, tasks, updateTask, type TaskProfile } from "../../../src/contracts/task.ts";
import { Device, World } from "../../kit/world/world.ts";
import { helper, only, taskModules, two } from "./fixture.ts";

test("solo task rows use the current project name, inherited waits and no team fields", { tags: ["task.project", "task.prerequisites"] }, async () => {
  const world = new World(), device = new Device(world, [...taskModules], "ada");
  const orbit = await device.open(), { me } = orbit;
  const id = (await world.finish(me.call(createProject, { name: "Guide" }))).out.project;
  const first = (await world.finish(me.call(createTask, { title: "Sketch" }))).out.tasks[0]!;
  const { out } = await world.finish(me.call(createTask, {
    title: "Write", project: id, prerequisites: [first], subtasks: [{ title: "Part", description: "中文 **spring**" }],
  }));
  const [parent, child] = out.tasks as [typeof first, typeof first];
  await world.finish(me.call(updateProject, { project: id, set: { name: "Revised" } }));
  const profile = (await world.finish(me.call(getTask, { task: child }))).out;
  assert.deepEqual([profile.project?.name, profile.parents.map(row => row.title), profile.people, profile.step], ["Revised", ["Write"], null, null]);
  assert.deepEqual(profile.waiting.rows, [{ on: "prerequisite", through: parent, key: first, title: "Sketch" }]);
  assert.equal(profile.facts?.ready, false);
  const matches = (await world.finish(me.call(listTasks, { search: "SPRING", filters: { parents: [parent], waits: [true] } }))).out;
  assert.deepEqual(matches.tasks.map(row => row.key), [child]);
  await assert.rejects(world.finish(me.call(createTask, { title: "No", assignees: [{ to: "person", person: "other" }] })), only("not-allowed"));
  await world.finish(me.call(moveTask, { tasks: [child], parent: null }));
  assert.equal(me.get(tasks, child)?.project, id);
  const answer = (await world.finish(me.call(getTask, { task: child }))).out;
  assert.deepEqual([answer.facts?.ready, answer.step], [true, "start"]);
  assert.ok(Buffer.byteLength(JSON.stringify(answer)) < 8000);
  await device.close();
});

test("a profile and its cursors stay bounded in UTF-8, with a lossless description and no repeated continuation rows", { tags: ["task.profile", "task.description"] }, async () => {
  const description = "🙂".repeat(4400);
  const { alice, key } = await two({
    description, tags: Array.from({ length: 100 }, (_, i) => String(i) + "岭".repeat(90)),
    subtasks: Array.from({ length: 24 }, (_, i) => ({ title: String(i) + "桥".repeat(290) })),
  });
  const read = async (extra = {}): Promise<TaskProfile> => (await alice.me(getTask, { task: key, ...extra })).out;
  const first = await read();
  assert.ok(Buffer.byteLength(JSON.stringify(first)) < limits.profileBytes);
  assert.equal(first.fields?.description, null);
  assert.equal(first.fields?.descriptionPreview?.length, description.length);
  assert.ok(first.fields?.descriptionPreview && first.fields.descriptionPreview.start.length <= limits.firstWords);
  assert.equal((await alice.me(getDescription, { task: key })).out.text, description);
  for (const part of ["tags", "subtasks"] as const) {
    let page = first[part];
    const found = new Set<string>();
    for (let n = 0; n < 100; n++) {
      assert.ok(page.rows.length <= limits.page);
      if (page.rows.length > 1) assert.ok(Buffer.byteLength(JSON.stringify(page.rows)) <= limits.pageBytes);
      for (const row of page.rows) {
        const id = typeof row === "string" ? row : row.key;
        assert.ok(!found.has(id));
        found.add(id);
      }
      if (page.more === null) break;
      const answer = await read({ part, after: page.more });
      assert.equal(answer.fields, null);
      page = answer[part];
    }
    assert.equal(found.size, part === "tags" ? 100 : 24);
  }
});

test("the acceptor and the returning agent read the current status words, through three trips between devices", { tags: ["task.history"] }, async () => {
  const { alice, bob, key, meet } = await two({ assignees: [{ to: "person", person: "gh-bob" }] });
  const tasks = [key];
  assert.equal((await alice.me(getTask, { task: key })).out.said, null);
  for (const status of ["in-progress", "todo", "backlog"]) {
    const report = "Ready for proofing: " + status;
    await bob.me(submitTask, { tasks, report });
    await meet();
    const { said, step } = (await alice.me(getTask, { task: key })).out;
    assert.deepEqual([step, said.did, said.by, said.words], ["accept", "task.submit", { person: "gh-bob", agent: null }, report]);
    assert.ok(Date.parse(said.at));
    const reason = "Please check the index: " + status;
    await alice.me(updateTask, { tasks, status, reason });
    await alice.me(updateTask, { tasks, set: { title: status }, reason: "Renamed" });
    await meet();
    const back = (await bob.agent(getTask, { task: key })).out.said;
    assert.deepEqual([back.did, back.by.person, back.words], ["task.update", "gh-alice", reason]);
  }
  await bob.me(submitTask, { tasks });
  assert.equal((await bob.agent(getTask, { task: key })).out.said, null);
});

test("an escaped report never pushes task.get over its byte budget", { tags: ["task.history"] }, async () => {
  const { alice, key } = await two();
  await alice.me(submitTask, { tasks: [key], report: "Proof" + "\u0001".repeat(19_995) });
  const { out } = await alice.me(getTask, { task: key });
  assert.ok(Buffer.byteLength(JSON.stringify(out)) < limits.profileBytes);
  assert.ok(out.said.words.startsWith("Proof"));
  assert.ok(out.partial);
});

test("an agent cannot send back or accept a human submission; task.list continues from the same position after a new row arrives", async () => {
  const { alice, key } = await two();
  await alice.me(submitTask, { tasks: [key] });
  assert.equal((await alice.me(getTask, { task: key })).out.step, "accept");
  const agent = (await alice.agent(getTask, { task: key })).out;
  assert.equal(agent.step, null);
  assert.equal(agent.mayNot["task.finish"], "当前状态下无法执行这项操作");
  await alice.me(createTask, { title: "Second" });
  const { out } = await alice.me(listTasks, { limit: 1 });
  assert.equal(out.tasks[0].title, "Second");
  await alice.me(createTask, { title: "Third" });
  const next = (await alice.me(listTasks, { limit: 1, after: out.more })).out;
  assert.deepEqual([next.tasks[0].key, next.more], [key, null]);
  await alice.me(archiveTask, { tasks: [key] });
  assert.deepEqual((await alice.me(listTasks, { in: "archive" })).out.tasks.map((row: { key: string }) => row.key), [key]);
  await assert.rejects(alice.me(getTask, { task: "task:missing" }), only("missing"));
});

test("moving a branch or adding a wait cannot create a circle or a ninth level", { tags: ["task.parent"] }, async () => {
  const { alice, key } = await two();
  let last = key;
  for (let n = 1; n < limits.levels; n++) last = (await alice.me(createTask, { title: "Page", parent: last })).out.tasks[0];
  await assert.rejects(alice.me(createTask, { title: "Too deep", parent: last }), only("too-deep"));
  await assert.rejects(alice.me(moveTask, { tasks: [key], parent: last }), only("circle"));
  await assert.rejects(alice.me(updateTask, { tasks: [key], set: { prerequisites: { add: [last] } } }), only("circle"));
  assert.equal(alice.get(key).parent, null);
});

test("archiving an open subtask releases the parent; restoring it calls for acceptance again", { tags: ["task.archive", "task.acceptance"] }, async () => {
  const { alice, key } = await two({ subtasks: [{ title: "Part" }] });
  const [child] = (await alice.me(getTask, { task: key })).out.subtasks.rows;
  await alice.me(archiveTask, { tasks: [child.key] });
  assert.equal((await alice.me(getTask, { task: key })).out.facts.next, true);
  await alice.me(submitTask, { tasks: [key] });
  await alice.finish([key]);
  assert.equal((await alice.me(getTask, { task: key })).out.facts.acceptance, "accepted");
  await alice.me(restoreTask, { tasks: [child.key] }, { expect: alice.get(child.key).$.revision });
  assert.equal((await alice.me(getTask, { task: key })).out.facts.acceptance, "again");
});

test("the nearest of two paths to a prerequisite wins across all waiting pages", async () => {
  const { alice, key } = await two();
  const needs = [];
  for (let i = 0; i < 31; i++) needs.push((await alice.me(createTask, { title: String(i) })).out.tasks[0]);
  await alice.me(updateTask, { tasks: [key], set: { prerequisites: { add: needs } } });
  const child = (await alice.me(createTask, { title: "Part", parent: key, prerequisites: needs })).out.tasks[0];
  let more: string | null = "*";
  const found = new Set();
  for (let n = 0; more && n < 5; n++) {
    const page: TaskProfile["waiting"] = (await alice.me(getTask, { task: child, part: "waiting", after: more })).out.waiting;
    for (const wait of page.rows) {
      assert.equal(wait.on, "prerequisite");
      assert.equal(wait.through, null);
      assert.ok(!found.has(wait.key));
      found.add(wait.key);
    }
    more = page.more;
  }
  assert.deepEqual([found.size, more], [31, null]);
});

test("long real revisions round-trip through the full description read", async () => {
  const { alice, key: first } = await two(), { out: { project } } = await alice.me(createProject, { name: "One" });
  const { out: { tasks: [key] } } = await alice.me(createTask, {
    title: "Print", description: "A **page**", tags: ["ink"], files: ["file:page"], start: "2026-12-12", due: "2026-12-13",
    project, rank: "b", estimate: 4, editors: ["gh-bob"], editing: "participants",
    assignees: [{ to: "person", person: "gh-bob" }], prerequisites: [first], related: [first],
  });
  const revision = alice.get(key).$.revision;
  assert.ok(revision.length > 400);
  assert.equal((await alice.me(getDescription, { task: key })).out.revision, revision);
});

test("an assignee can pause a task, the submitter can withdraw it and the acceptor can send it back to any open column", { tags: ["task.status"] }, async () => {
  const { alice, bob, key, meet } = await two({ editing: "asker", assignees: [{ to: "person", person: "gh-bob" }] });
  const tasks = [key];
  await bob.me(updateTask, { tasks, status: "in-progress" });
  await bob.me(updateTask, { tasks, status: "todo" });
  await bob.me(submitTask, { tasks });
  await bob.me(updateTask, { tasks, status: "todo" });
  await meet();
  for (const status of ["todo", "in-progress", "backlog"]) {
    await alice.me(submitTask, { tasks });
    await alice.me(updateTask, { tasks, status });
    assert.equal(alice.get(key).status, status);
  }
});

test("an agent cannot start early by changing the status before checking the date", { tags: ["task.start"] }, async () => {
  const { alice, key } = await two({ start: "2035-03-22" });
  await assert.rejects(alice.agent(updateTask, { tasks: [key], status: "in-progress" }, { expect: alice.get(key).$.revision }), only("waiting"));
  assert.equal(alice.get(key).status, "todo");
});

test("related tasks show their actual state at both ends, including submitted files", async () => {
  const { alice, key } = await two();
  const other = (await alice.me(createTask, { title: "Related", related: [key] })).out.tasks[0];
  await alice.me(submitTask, { tasks: [other], files: ["file:book"] });
  assert.deepEqual(alice.get(other).files, ["file:book"]);
  await alice.finish([other]);
  assert.equal((await alice.me(getTask, { task: key })).out.related.rows[0].state, "finished");
  assert.equal((await alice.me(getTask, { task: other })).out.related.rows[0].state, "open");
});

test("default ranks append within a project or sibling group in input order, including a split", async () => {
  const { alice, key } = await two({ project: "One", subtasks: [{ title: "A" }, { title: "B" }] });
  const another = (await alice.me(createTask, { title: "Second", project: alice.get(key).project })).out.tasks[0];
  assert.ok(alice.get(key).rank < alice.get(another).rank);
  await alice.me(splitTask, { task: key, into: [{ title: "C" }, { title: "D" }] });
  const profile: TaskProfile = (await alice.me(getTask, { task: key })).out;
  assert.deepEqual(profile.subtasks.rows.map(row => row.title), ["A", "B", "C", "D"]);
  const ranks = profile.subtasks.rows.map(row => alice.get(row.key).rank);
  assert.ok(ranks.every((rank, n) => !n || rank > ranks[n - 1]!));
  assert.equal(ranks[0].slice(0, 9), alice.get(key).rank.slice(0, 9));
});

test("a page boundary never hides an unresolved wait or exposes its key", async () => {
  const { alice, key, world } = await two(), { store } = alice.orbit;
  const links = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`prerequisites/task:unknown-${i}`, true]));
  await world.finish(store.commit({ by: { person: "gh-alice" }, via: "window", op: "task.update", do: [store.table(tasks).change(key, links)] }));
  const first: TaskProfile = (await alice.me(getTask, { task: key })).out;
  assert.equal(first.waiting.rows.length, 10);
  assert.ok(first.waiting.more);
  const second: TaskProfile = (await alice.me(getTask, { task: key, part: "waiting", after: first.waiting.more })).out;
  assert.equal(second.waiting.rows.length, 2);
  assert.equal(second.waiting.more, null);
  assert.ok(!JSON.stringify([first.waiting, second.waiting]).includes("unknown-"));
});

test("saving a form with the existing status is not a second transition", async () => {
  const { alice, key } = await two();
  await alice.me(updateTask, { tasks: [key], status: "todo", set: { title: " Updated  " } });
  assert.deepEqual([alice.get(key).title, alice.get(key).status], ["Updated", "todo"]);
});

for (const [zone, at, hour] of [["Etc/GMT-8", "2026-12-28T23:00:00Z", 7], ["Etc/GMT+8", "2026-12-30T01:00:00Z", 17]] as const)
  test(`created, finished and ready use the same local day at ${hour}:00 in ${zone}`, async t => {
    const original = process.env.TZ;
    t.after(() => {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    });
    process.env.TZ = zone;
    const world = new World(), device = new Device(world, [...taskModules], "ada");
    world.now = Date.parse(at);
    assert.equal(new Date(world.now).getHours(), hour);
    const orbit = await device.open(), { me } = orbit;
    const today = "2026-12-29";
    const task = (await world.finish(me.call(createTask, { title: "Book", start: today, due: today }))).out.tasks[0]!;
    const read = await world.finish(me.call(getTask, { task }));
    assert.deepEqual([read.out.facts?.ready, read.out.facts?.overdue], [true, false]);
    const created = await world.finish(me.call(listTasks, { filters: { created: [today] } }));
    assert.deepEqual(created.out.tasks.map(row => row.key), [task]);
    await world.finish(me.call(finishTask, { tasks: [task] }, { press: orbit.press(), expect: read.out.revision }));
    const finished = await world.finish(me.call(listTasks, { in: "closed", filters: { finished: [today] } }));
    assert.deepEqual(finished.out.tasks.map(row => row.key), [task]);
    await device.close();
  });

test("#4409: task.get clears task.assign from mayNot when a person or agent assignee may hand back", { tags: ["task.people"] }, async () => {
  for (const assignee of [{ to: "person" as const, person: "gh-bob" }, helper("gh-bob")]) {
    const { alice, bob, key } = await two({ editing: "asker", assignees: [assignee] });
    try {
      const caller = assignee.to === "person" ? bob.me : bob.agent;
      const before: TaskProfile = (await caller(getTask, { task: key })).out;
      assert.equal(before.mayNot[assignTask.id], undefined);
      await caller(assignTask, { tasks: [key], remove: [assignee] }, { expect: bob.get(key).$.revision });
      const after: TaskProfile = (await caller(getTask, { task: key })).out;
      assert.ok(after.mayNot[assignTask.id]);
    } finally {
      await bob.device.close();
      await alice.device.close();
    }
  }
});
