import { test } from "node:test";
import assert from "node:assert/strict";
import type { TaskKey } from "../../../src/contracts/task.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { createTask, deleteTask, finishSeen, finishTask, getTask, moveTask, submitTask, tasks, updateTask } from "../../../src/contracts/task.ts";

import { judged, people } from "./fixture.ts";

const orders = <T>(items: T[]): T[][] => items.length ? items.flatMap((item, i) => orders(items.filter((_, at) => i !== at)).map(rest => [item, ...rest])) : [[]];
const arrivals = orders([0, 1, 2]);

test("2a.5 2b.5: three devices, Alice and Bob and his agent, all 24 orders of delete/move/create/accept, two small trees", { tags: ["task.project"] }, async () => {
  let runs = 0;
  for (const nested of [true, false]) for (const order of orders(["delete", "move", "create", "accept"] as const)) {
    const { all, meet } = await people("gh-alice", "gh-bob", "gh-alice");
    const mac = all[0]!, other = all[1]!, phone = all[2]!;
    const { out: { project } } = await mac.me(createProject, { name: "Guide" });
    const { out: { project: art } } = await mac.me(createProject, { name: "Art" });
    const { out: { tasks: [root, part] } } = await mac.me(createTask, { title: "Guide", project, subtasks: [{ title: "Chapter" }] });
    const parent = nested ? part : root;
    const { out: { tasks: [cover] } } = await mac.me(createTask, { title: "Cover", project: art });
    await mac.me(submitTask, { tasks: [cover] }); await meet();
    const shown = finishSeen([phone.get(cover)]), removed = mac.get(parent);
    let child: TaskKey | undefined;
    const run = {
      delete: () => mac.me(deleteTask, { tasks: [parent] }, { expect: removed.$.revision }),
      move: () => other.me(moveTask, { tasks: [cover], parent }),
      create: async () => { child = (await other.yes(createTask, { title: "Map", parent, editing: "asker" }, "create-locked", { expect: removed.$.revision })).out.tasks[0]; },
      accept: () => phone.me(finishTask, shown.input, shown.options),
    };
    for (const action of order) await run[action]();
    await meet(arrivals[runs % arrivals.length], runs % 2 ? "sync" : "git");
    assert.ok(child);
    for (const device of all) {
      assert.equal(device.get(parent), undefined);

      for (const key of [child, cover]) {
        const { out } = await device.me(getTask, { task: key });
        assert.deepEqual([device.get(key).parent, out.parents.at(-1)?.key ?? null, out.project?.key], [parent, nested ? root : null, project], order.join(", "));
      }
      assert.equal(judged(device, cover), "accepted");
      assert.equal(device.get(child).$.made.by.agent.id, "alphaino");
      assert.equal(device.get(child).$.made.act, device.get(child).$.last.act);
      assert.equal(device.get(child).editing, "asker");
      assert.equal(device.get(cover).beforeMove, art);
    }
    for (const device of all) await device.device.close();
    runs++;
  }
  assert.equal(runs, 48);
});

test("2a.three: each order of three description edits preserves each edit and agrees on which text to show", async () => {
  for (const order of arrivals) {
    const { all, meet, world } = await people("gh-alice", "gh-bob", "gh-alice");
    const words = ["one", "two", "three"], { out: { tasks: [key] } } = await all[0]!.me(createTask, { title: "Book", description: words.join("\n\n") });
    await meet();
    for (const n of order) await all[n]!.me(updateTask, { tasks: [key], set: { description: words.map((s, i) => i === n ? s.toUpperCase() : s).join("\n\n") } });
    await meet(order);
    const versions = new Set<string>();
    for (const device of all) {
      const { text, clashes } = await world.finish(device.orbit.me.text(tasks, key, "description")) as any;
      const offered = [text, ...clashes.map((pair: any) => pair.theirs)].join("\n");
      for (const word of words) assert.ok(offered.includes(word.toUpperCase()));
      versions.add(text); await device.device.close();
    }
    assert.equal(versions.size, 1);
  }
});
