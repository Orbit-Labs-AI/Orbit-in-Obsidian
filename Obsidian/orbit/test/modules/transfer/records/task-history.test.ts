import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { places } from "../../../../src/contracts/graph.ts";
import { tasks } from "../../../../src/contracts/task.ts";
import { taskCounts } from "../../task/fixture.ts";
import { setup } from "./work.ts";

const task = "30000000-0000-4000-8000-000000000004";
test("finishing a task and later editing its title have two different days, even when the finish is in a pack", { tags: ["task.legacy-records"] }, async () => {
  const { files, orbit, device, run, world } = await setup("team-dev23");
  const page = [...files.keys()].find(path => path.endsWith("已完成任务 2026 Q3.md"))!;
  const updated = "2026-09-12T08:00:00.000Z";
  files.set(page, Buffer.from(files.get(page)!.toString().replace("2026-08-25T10:00:00.000Z", updated)));
  await run();
  const row = orbit.me.get(tasks, `task:${task}`);
  ok(row);
  equal(row.$.last.at, updated);
  const source = await taskCounts(world, orbit.me);
  const done = (await source.read(orbit.me)).filter(x => x.metric === "task.done");
  ok(done.some(x => x.at === "2026-08-25T10:05:00.000Z" && x.by?.person === "linwei"));
  equal(done.some(x => x.at === updated), false);
  await device.close();
});

test("a day without a time in old history cannot make the completed task disappear", { tags: ["task.legacy-records"] }, async t => {
  const { files, device, orbit, run } = await setup("team-dev23");
  t.after(() => device.close());
  const pack = [...files.keys()].find(p => p.includes("/packs/history/") && !p.endsWith(".index.json"))!;
  files.set(pack, Buffer.from(files.get(pack)!.toString().replace("2026-08-25T10:05:00.000Z", "2026-08-26")));
  await run();
  const row = orbit.me.get(tasks, `task:${task}`);
  equal(row?.status, "done");
  equal(row?.oldFinish?.at, "2026-08-26T00:00:00.000Z");
});

test("the first Team layout keeps the positions under Agent/collaboration/boards", { tags: ["graph.positions"] }, async t => {
  const { files, device, orbit, run } = await setup("team-dev23", undefined, "linwei", false, ["board", "graph"]);
  t.after(() => device.close());
  const path = [...files.keys()].find(p => p.includes("/boards/default/"))!;
  files.set(path.replace("Collaboration/state/", "Agent/collaboration/"), files.get(path)!);
  files.delete(path);
  await run();
  equal([...orbit.me.all(places)].length, 3);
});

for (const [store, id, x] of [["team-dev23", "30000000-0000-4000-8000-000000000001", 120], ["personal-0.0.12", "80000000-0000-4000-8000-000000000001", 100]] as const) {
  test(store + " reads each card at the latest move and never takes the index for a second move", { tags: ["graph.positions"] }, async () => {
    const { files, orbit, device, run } = await setup(store, undefined, "linwei", false, ["board", "graph"]);
    const path = [...files.keys()].find(path => path.includes(store === "team-dev23" ? "/boards/default/" : "/whiteboard--"))!;
    files.set(path, Buffer.from(files.get(path)!.toString() + JSON.stringify({ id, x: 0, y: 0, at: "2026-08-15T00:00:00.000Z" }) + "\n"));
    await run();
    await run();
    equal([...orbit.me.all(places)].length, 3);
    const row = orbit.me.get(places, `card:${id}`)!;
    deepStrictEqual([row.at.x, row.at.y, row.$.last.at], [x, 80, "2026-09-12T09:00:00.000Z"]);
    await device.close();
  });
}
