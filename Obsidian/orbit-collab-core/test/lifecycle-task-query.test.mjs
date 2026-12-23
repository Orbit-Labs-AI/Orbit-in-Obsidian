import { it } from "node:test";
import assert from "node:assert/strict";

import { startDevice } from "./helpers/lifecycle-devices.mjs";

const PLAN = "Notes/计划.md", TEXT = "# Plan\r\n";

async function planWithTasks(t) {
  const device = await startDevice(t, { [PLAN]: TEXT, "Notes/other.md": "Other\n" }, { members: [{ id: "alice" }, { id: "bob" }] });
  const connect = () => { device.plugin.api.references = { version: 1, ready: () => true, recordState: (kind, id) => device.service.recordState(kind, id) }; };
  connect();
  for (const values of [{ title: "Open", note: PLAN }, { title: "Finished", note: PLAN, status: "done" }, { title: "Elsewhere", note: "Notes/other.md" }]) await device.workspace.createTask({ assignees: ["bob"], ...values });
  await device.settle();
  return {
    device,
    titles: options => device.workspace.query({ member: "bob", ...options }).map(task => task.values.title).sort(),
    archived: () => device.workspace.query({ includeArchived: true }).filter(task => task.values.archived).map(task => [task.values.title, task.lifecycle?.by]).sort(),
    async restart() { await device.restart(); connect(); await device.settle(); },
  };
}

for (const action of ["archive", "delete"]) {
  it(`a query leaves out the tasks that went with their page after a real ${action}, also after a restart, and answers them again when the page is back`, async t => {
    const { device, titles, archived, restart } = await planWithTasks(t);
    assert.deepEqual(titles(), ["Elsewhere", "Finished", "Open"]);
    const shown = await device.service.impact({ action, paths: [PLAN] }), { operation } = await device.service.apply({ action, paths: [PLAN], shown });
    for (const again of [() => device.settle(), restart]) {
      await again();
      assert.deepEqual([titles(), titles({ status: "done" })], [["Elsewhere"], []]);
      assert.deepEqual(archived(), [["Finished", "alice"], ["Open", "alice"]]);
    }
    if (action === "archive") await device.service.restore({ path: operation.documents[0].to }); else device.put(PLAN, TEXT);
    await device.settle();
    assert.deepEqual([titles(), archived()], [["Elsewhere", "Finished", "Open"], []]);
  });
}
