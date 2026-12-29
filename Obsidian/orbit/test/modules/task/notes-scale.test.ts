import test from "node:test";
import assert from "node:assert/strict";
import { registeredFiles } from "../../../src/contracts/document.ts";
import { listTasks, promoteCheckbox } from "../../../src/contracts/task.ts";
import { listCheckboxes, updateCheckbox } from "../../../src/contracts/task-notes.ts";
import { digest } from "../../../src/kernel/index.ts";
import { desk } from "../docmodel/desk.ts";
import { taskModules } from "./fixture.ts";

test("2,000 notes, 10,000 boxes: opening a task list reads no notes; pages are bounded and a tick touches one", { tags: ["task.checkbox", "task.documents"] }, async () => {
  const first = "- [ ] One\n- [ ] Two\n- [ ] Three 📅 2027-01-01\n- [ ] Four\n- [ ] Five\n";
  const paths = Array.from({ length: 2_000 }, (_, i) => "Notes/" + i + ".md");
  const one = await desk(Object.fromEntries(paths.map(path => [path, first])), true, taskModules);
  const { orbit, world, pages } = one;
  await world.finish(orbit.part("document").start());
  await world.finish(orbit.store.commit({
    op: "document.ensure-key", via: "window", by: orbit.me.by,
    do: paths.map(path => ({ in: registeredFiles.id, id: "file:" + digest(path).slice(0, 10), made: true, seen: [], set: { path, gone: false, sameAs: null } })),
  }));
  await one.finish(orbit.me.call(listTasks, {}));
  assert.equal(pages.origins.length, 0);
  const page = await one.finish(orbit.me.call(listCheckboxes, {}));
  assert.ok(page.more && page.rows.length && page.rows.length <= 100 && pages.origins.length <= 20);
  const size = pages.origins.length;
  const second = await one.finish(orbit.me.call(listCheckboxes, {}));
  assert.equal(pages.origins.length, size);
  assert.equal(second.rows.length, page.rows.length);
  const { file, at } = page.rows[0]!;
  const next = await one.finish(orbit.me.call(listCheckboxes, { after: page.more, marked: true }));
  assert.ok(next.rows.length > 0 && next.rows.every(box => box.due && box.file !== file));
  const read = pages.origins.length;
  await one.finish(orbit.me.call(updateCheckbox, { file, at, ticked: true }));
  assert.ok(pages.origins.length - read <= 2);
  assert.equal([...pages.files.values()].filter(text => text !== first).length, 1);
  const fresh = await one.finish(orbit.me.call(listCheckboxes, {}));
  assert.equal(fresh.rows[0]?.ticked, true);
  await one.finish(orbit.me.call(promoteCheckbox, { file, at: fresh.rows[1]!.at, priority: "high" }));
  const promoted = await one.finish(orbit.me.call(listCheckboxes, {}));
  assert.equal(promoted.rows.filter(row => row.file === file).length, 4);
  await one.close();
});
