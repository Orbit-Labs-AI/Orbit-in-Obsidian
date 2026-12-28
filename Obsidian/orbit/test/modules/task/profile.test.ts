import assert from "node:assert/strict";
import { test } from "node:test";
import { createProject, updateProject } from "../../../src/contracts/project.ts";
import { archiveTask, createTask, getDescription, getTask, limits, listTasks, moveTask, submitTask, tasks, updateTask, type TaskProfile } from "../../../src/contracts/task.ts";
import { Device, World } from "../../kit/world/world.ts";
import { module, only, project, two } from "./fixture.ts";

test("solo task rows use the current project name, inherited waits and no team fields", async () => {
  const world = new World(), device = new Device(world, [module, project], "ada");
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

test("a profile and its cursors stay bounded in UTF-8, with a lossless description and no repeated continuation rows", async () => {
  const description = "🙂".repeat(4400);
  const { alice, key } = await two({
    description, tags: Array.from({ length: 100 }, (_, i) => String(i) + "岭".repeat(90)),
    subtasks: Array.from({ length: 24 }, (_, i) => ({ title: String(i) + "桥".repeat(290) })),
  });
  const read = async (extra = {}): Promise<TaskProfile> => (await alice.me(getTask, { task: key, ...extra })).out;
  const first = await read();
  assert.ok(Buffer.byteLength(JSON.stringify(first)) < limits.profileBytes);
  assert.equal(first.fields?.description.more, true);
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

test("an agent can send back or submit but never accept; task.list continues from the same position after a new row arrives", async () => {
  const { alice, key } = await two();
  await alice.me(submitTask, { tasks: [key] });
  assert.equal((await alice.me(getTask, { task: key })).out.step, "accept");
  const agent = (await alice.agent(getTask, { task: key })).out;
  assert.equal(agent.step, "send-back");
  assert.equal(agent.mayNot["task.finish"], "目前不能执行此操作");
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

test("moving a branch or adding a wait cannot create a circle or a ninth level", async () => {
  const { alice, key } = await two();
  let last = key;
  for (let n = 1; n < limits.levels; n++) last = (await alice.me(createTask, { title: "Page", parent: last })).out.tasks[0];
  await assert.rejects(alice.me(createTask, { title: "Too deep", parent: last }), only("too-deep"));
  await assert.rejects(alice.me(moveTask, { tasks: [key], parent: last }), only("circle"));
  await assert.rejects(alice.me(updateTask, { tasks: [key], set: { prerequisites: { add: [last] } } }), only("circle"));
  assert.equal(alice.get(key).parent, null);
});
