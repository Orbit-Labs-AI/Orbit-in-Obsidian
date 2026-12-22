import { test } from "node:test";
import assert from "node:assert/strict";
import { startDevice } from "./helpers/lifecycle-devices.mjs";

const page = "Notes/a.md";

test("an assigned checkbox belongs to its note, appears before deletion and owns its reminder", async t => {
  const device = await startDevice(t, { [page]: "- [ ] Call the vendor @bob\n" }, { members: [{ id: "alice" }, { id: "bob" }] });
  assert.equal(device.workspace.list()[0].nativeKind, "todo");
  const result = await device.service.scan();
  assert.equal(result.counts.orphan || 0, 0);
  const impact = await device.service.impact({ action: "delete", paths: [page] });
  assert.ok(impact.affected);
  const [item] = impact.items;
  assert.deepEqual([item.kind, item.fixed, item.reason, item.dependents.todo], ["task", true, "home", 1]);
  assert.deepEqual(item.people, ["bob"]);
});

test("review to-dos follow the people whose turn it is", async t => {
  const device = await startDevice(t, { [page]: "a" });
  for (const [state, expected] of [["pending", ["bob"]], ["revised", ["bob"]], ["changes-requested", ["alice"]], ["approved", []]]) {
    device.reviews.list = () => [{ path: page, state, reviewers: ["bob"], authors: ["alice"] }];
    const graph = await device.service.graph();
    assert.deepEqual([...graph.nodes.values()].filter(n => n.kind === "todo").map(n => n.owner), expected, state);
  }
});
