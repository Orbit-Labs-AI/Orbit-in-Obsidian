import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test from "node:test";
import { getHeapStatistics, queryObjects } from "node:v8";
import { comments, commentOf, replyTo, threads } from "../../../src/contracts/comment.ts";
import { createTask, tasks } from "../../../src/contracts/task.ts";
import { Orbit } from "../../../src/kernel/index.ts";
import { team, type Desk } from "./team.ts";

function resources({ orbit, disk, local, world }: Desk) {
  const files = [disk, local].map(folder => Object.fromEntries(folder.names().map(path => [path, Buffer.byteLength(folder.peek(path)!)])));
  const rows = [tasks, threads, comments].map(of => Buffer.byteLength(orbit.store.table(of).toText()));
  return {
    files, rows, ...orbit.work.open, waiting: world.waiting,
    listeners: getEventListeners(orbit.me.signal, "abort").length,
    watchers: disk.watchers + local.watchers,
  };
}

test("seven days of opening the same work, waking and retrying an agent answer retain no extra resources", async t => {
  const { world, desks, file, meet, close } = await team(71, 2);
  const ann = desks[0]!, bob = desks[1]!;
  const heap: number[] = [];
  try {
    const { thread } = (await world.finish(ann.comment(file, "How many?"))).out;
    await meet(ann, "git");
    await meet(bob, "git");
    const task = (await world.finish(bob.orbit.me.call(createTask, { title: "Count them" }))).out.tasks[0]!;
    const agent = bob.orbit.as({ person: bob.person, agent: { id: "alphaino" } }, "agent");
    const key = "answer:count", answer = { thread, text: "Forty-one.", comment: commentOf(key) };
    const start = world.now;
    let base: ReturnType<typeof resources>[] | undefined;
    for (let day = 0; day < 7; day++) {
      for (let hour = 0; hour < 24; hour++) {
        await world.run(start + (24 * day + hour) * 3_600_000);
        const desk = world.pick(desks);
        desk.wake();
        let draws = 0;
        const stop = desk.orbit.me.live(comments, { limit: 8 }, rows => { draws += rows.length; });
        await world.run();
        stop();
        assert.ok(draws > 0);
        if (hour === 8 || hour === 17) {
          await world.finish(agent.call(replyTo, answer, { key, expect: bob.orbit.me.get(threads, thread)!.$.revision }));
          for (const one of [bob, ann, bob]) await meet(one, "git");
        }
      }
      await world.run(start + (day + 1) * 86_400_000);
      for (const desk of desks) {
        assert.equal(desk.orbit.me.get(tasks, task)?.title, "Count them");
        assert.equal(desk.orbit.me.get(comments, answer.comment)?.$.made.by?.agent?.id, "alphaino");
        assert.equal([...desk.orbit.me.all(comments)].length, 2);
      }
      const seen = desks.map(resources);
      if (base) assert.deepEqual(seen, base, `day ${day + 1}`);
      base = seen;
      assert.equal(queryObjects(Orbit, { format: "count" }), desks.length);
      heap.push(getHeapStatistics().used_heap_size);
    }
    t.diagnostic(JSON.stringify({ heap, files: base!.map(one => one.files.map(set => Object.keys(set).length)) }));
    assert.ok(Math.max(...heap.slice(-2)) <= Math.max(...heap.slice(0, 2)) * 1.15, "retained heap after warm-up");
  } finally {
    await close();
  }
  assert.equal(world.waiting, 0);
  for (const desk of desks) {
    assert.equal(desk.disk.watchers + desk.local.watchers, 0);
    assert.deepEqual(desk.orbit.work.open, { jobs: 0, timers: 0, frames: 0 });
  }
});
