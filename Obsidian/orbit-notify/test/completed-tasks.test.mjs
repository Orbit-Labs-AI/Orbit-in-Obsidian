import { it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createTeam, page, MINUTE } from "./helpers/member-devices.mjs";

const { appendTask, emptyRegion } = createRequire(import.meta.url)("../../orbit-core/collab/personal-tasks.js");
const FILE = "Team/Alice (@alice)/任务与待办.md", ID = "00000000-0000-4000-8000-000000000001";
const task = more => ({ version: 1, id: ID, status: "todo", owner: "bob", title: "Update the screenshots", assignees: ["alice"], editors: [], permission: "team", priority: "high", ...more });
const taskPage = status => ({ [FILE]: page(["Intro.", ...appendTask(emptyRegion(), task({ status }), "").split("\n")], { orbit_kind: "personal-tasks" }) });

function boardOf() {
  const opened = [];
  return { opened, plugin: { api: { version: 1, openTask: id => { opened.push(id); return true; } } } };
}

for (const [when, get, title] of [
  ["", (kind, id) => (kind === "task" && id === ID ? { id: ID, kind, values: task({ status: "done" }), assignees: ["alice"], source: { path: FILE, line: 6 } } : null), "Update the screenshots"],
  [" before the workspace has read it", () => null, ""],
]) it("a task of mine that a colleague completes" + when + " is named in the banner, and a click opens it on the Board", async t => {
  const team = createTeam(t, { files: taskPage("todo") }), board = boardOf();
  const bob = await team.ready("bob", "bob", { api: { get }, plugins: { "orbit-board": board.plugin } });
  team.commit("alice", taskPage("done"));
  await bob.pulled();
  await team.clock.advance(6 * MINUTE);
  await bob.cycle();
  const [row] = bob.plugin.activity("bob"), facts = bob.plugin.facts(row, true, bob.api);
  assert.equal(row.reason, "completed-your-task");
  assert.equal(bob.banners.length, 1);
  assert.match(bob.banners[0], /^Update the screenshots: Alice/);
  assert.deepEqual([facts.item, facts.target.kind, facts.target.unavailable], [title, "task", !title]);
  await team.clock.until(bob.plugin.openActivity("bob", row.id, bob.api));
  assert.deepEqual(board.opened, [ID]);
  assert.deepEqual(bob.unread(), []);
});
