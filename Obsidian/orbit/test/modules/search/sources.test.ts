import assert from "node:assert/strict";
import { test } from "node:test";
import { comments, threads } from "../../../src/contracts/comment.ts";
import { registeredFiles } from "../../../src/contracts/document.ts";
import { decisions } from "../../../src/contracts/decision.ts";
import { projects } from "../../../src/contracts/project.ts";
import type { ItemSource } from "../../../src/contracts/search.ts";
import { tasks } from "../../../src/contracts/task.ts";
import type { Context, Eye } from "../../../src/kernel/index.ts";
import { foundComments } from "../../../src/modules/comment/found.ts";
import { foundDecisions } from "../../../src/modules/decision/found.ts";
import { foundProjects } from "../../../src/modules/project/found.ts";
import { foundTasks } from "../../../src/modules/task/found.ts";

const context = {} as Context;
const stamp = { n: 1, at: "2026-01-01T00:00:00.000Z", act: "a", device: "d" };
const $ = { made: stamp, last: stamp, private: false, open: [] };

function fixture() {
  const people = new Map<unknown, unknown[]>();
  const groups: number[] = [];
  const eye = {
    all(of: unknown, scope: unknown) {
      assert.equal(scope, "shared");
      return people.get(of) ?? [];
    },
    get(of: unknown, key: string) {
      assert.ok(of === threads);
      return (people.get(of) as { thread: string }[]).find(row => row.thread === key);
    },
    wrote() { return null; },
    deletedOf() { return assert.fail("search may not read deleted records"); },
    texts: async (_: unknown, keys: string[], field: string) => {
      groups.push(keys.length);
      return new Map(keys.map(key => [key, field + " of " + key]));
    },
  } as unknown as Eye;
  const read = async (source: ItemSource) => {
    const entries = [];
    for await (const row of source.entries(eye, "shared", path => path.startsWith("Hidden/"))) entries.push(row);
    return entries;
  };
  return { people, read, groups };
}

test("only visible live comments about an allowed target reach search; thread and reply IDs open the original", async () => {
  const { people, read } = fixture();
  const thread = (i: number) => ({ thread: "thread:" + i, on: "file:" + i, resolved: true, $,
    covered: i === 2 ? { device: ["comment:2"] } : {} });
  people.set(threads, [1, 2, 3, 4, 5].map(thread));
  people.set(registeredFiles, [1, 2, 3, 4].map(i => ({ file: "file:" + i, path: i === 3 ? "Hidden/three.md" : "File" + i + ".md", gone: false, $ })));
  people.set(comments, [1, 2, 3, 4, 5].map(i => ({ thread: "thread:" + i, comment: "comment:" + i, said: { text: "Reply " + i }, $ })));
  const rows = await read(foundComments(context, key => key === "file:4" ? "unknown" : "shared"));
  assert.deepEqual(rows.map(row => row.item), ["thread:1"]);
  assert.equal(rows[0]?.state?.en, "Resolved");
  assert.deepEqual(rows[0]?.texts, [{ at: "comment:1", text: "Reply 1" }]);
  assert.equal((await read(foundComments(context))).length, 0);
});

test("a comment follows its canonical file and reports its latest visible edit", async () => {
  const { people, read } = fixture();
  const edited = "2026-03-01T00:00:00.000Z";
  people.set(threads, [{ thread: "thread:1", on: "file:old", resolved: false, $, covered: {} }]);
  people.set(registeredFiles, [
    { file: "file:old", path: "Hidden/Old.md", sameAs: "file:new", gone: false, $ },
    { file: "file:new", path: "Public.md", sameAs: null, gone: false, $ },
  ]);
  people.set(comments, [{ thread: "thread:1", comment: "comment:1", said: { text: "Updated" }, $: { ...$, last: { ...stamp, at: edited } } }]);
  const [item] = await read(foundComments(context, () => "shared"));
  assert.equal(item?.where, "Public.md");
  assert.equal(item.changed, edited);
});

test("project names, long fields, decision options and decisions that were replaced remain searchable", async () => {
  const { people, read } = fixture();
  people.set(projects, [{ key: "project:a", name: "Fieldwork", formerNames: ["Old name"], archived: true, about: { length: 7 }, $ }]);
  const project = (await read(foundProjects(context)))[0]!;
  assert.equal(project.state?.en, "Archived");
  assert.deepEqual(project.texts?.map(t => t.text), ["about of project:a", "Old name"]);
  const row = { key: "decision:a", question: "Where", priority: "none", background: { length: 7 }, reason: { length: 7 }, options: [{ words: "North" }], points: [], replaces: [], $ };
  people.set(decisions, [row, { ...row, key: "decision:b", replaces: [row.key] }]);
  const items = await read(foundDecisions(context));
  assert.deepEqual(items.map(item => item.state?.en), ["Replaced", "To decide"]);
  assert.deepEqual(items[0]?.texts?.map(t => t.text), ["background of decision:a", "North", "reason of decision:a"]);
});

test("a long task description is fetched only for admitted IDs, in batches of 500", async () => {
  const { people, read, groups } = fixture();
  people.set(tasks, Array.from({ length: 1201 }, (_, n) => ({
    key: "task:" + n, title: "Sample", status: "done", priority: "high", tags: ["field"], prerequisites: [], related: [], description: { length: 10 }, $,
  })));
  const rows = await read(foundTasks(context));
  assert.equal(rows.length, 1201);
  assert.deepEqual(groups, [500, 500, 201]);
  assert.deepEqual(rows[0]?.properties?.status, ["done"]);
  assert.deepEqual(rows[1200]?.texts, [{ at: "description", text: "description of task:1200" }]);
});
