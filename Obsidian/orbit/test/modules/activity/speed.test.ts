import assert from "node:assert/strict";
import { test } from "node:test";
import { createTask, updateTask } from "../../../src/contracts/task.ts";
import { decode, encode } from "../../kernel/store/adapter.ts";
import { World } from "../../kit/world/world.ts";
import { desk } from "./fixture.ts";

const ACTS = 100_000, TASKS = 4_000, FILE = 2_500;

/** A log as the kernel writes it: one act to make each task, then one change after the other, each a minute later. */
async function log() {
  const world = new World(31), { me, device, orbit } = await desk(world), { tasks: [task] } = await me(createTask, { title: "Sample", due: null });
  await me(updateTask, { tasks: [task!], set: { due: "2027-01-02" } }, { expect: orbit.me.get((await import("../../../src/contracts/task.ts")).tasks, task!)!.$.revision });
  const acts = device.disk.names("log").flatMap(name => decode([name, device.disk.peek(name)!] as never)), make = acts.find(one => one.op === "task.create")!, change = acts.find(one => one.op === "task.update")!;
  const made = make.do.find(one => one.id === task)!, changed = change.do.find(one => one.id === task)!, writer = make.act.split(".")[0], begin = Date.parse(make.at) - ACTS * 60_000;
  const all = Array.from({ length: ACTS }, (_, at) => {
    const n = at + 1, id = `task:it${String(at % TASKS).padStart(14, "0")}`, one = at < TASKS ? make : change;
    return {
      ...one, n, act: `${writer}.${n}`, at: new Date(begin + at * 60_000).toISOString(), by: at % 3 ? make.by : { ...make.by, agent: { id: "alphaino" } },
      do: [at < TASKS ? { ...made, id, set: { ...made.set, title: `Task ${at}` } } : { ...changed, id, seen: [`${writer}.${n - TASKS}`], set: { due: `2027-01-${String(at % 28 + 1).padStart(2, "0")}` } }],
    };
  });
  return Array.from({ length: ACTS / FILE }, (_, at) => { const some = all.slice(at * FILE, (at + 1) * FILE); return encode(some, `log/import/${writer}-${some[0]!.n}-${some.at(-1)!.n}`); });
}

test("with 100,000 acts the first page is there within 200 ms, and reading on stays as quick", { timeout: 70_000 }, async t => {
  const { list, orbit } = await desk(new World(32), { person: "ada", files: await log() });
  const timed = async (asked: Parameters<typeof list>[0]) => { const from = performance.now(), found = await list({ each: true, soon: true, limit: 100, ...asked }); return { ms: performance.now() - from, found }; };
  const first = await timed({}), again = await timed({}), older = await timed({ before: first.found.next! }), agents = await timed({ who: ["agents"] });
  t.diagnostic(JSON.stringify({ first: first.ms, again: again.ms, older: older.ms, agents: agents.ms }));
  assert.equal(first.found.lines.length, 100);
  assert.equal(new Set([...first.found.lines, ...older.found.lines].map(one => one.line)).size, 200);
  assert.ok(first.found.lines.every(one => one.title.startsWith("Task ") && one.says.en === "Task changed"));
  assert.ok(agents.found.lines.length > 0 && agents.found.lines.every(one => one.by?.agent === "alphaino"));
  assert.equal(orbit.problems.length, 0);
  for (const [name, { ms }] of Object.entries({ first, again, older, agents })) assert.ok(ms < 200, `${name}: ${ms} ms`);
});
