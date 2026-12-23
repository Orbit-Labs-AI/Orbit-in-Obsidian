import { test } from "node:test";
import assert from "node:assert/strict";

import loader from "../../orbit-testkit/loader.cjs";

test("a decision opens its task by the Board's route, through the api of an earlier Board whose route is not found while an update runs, and at its source without a Board", async () => {
  const { source } = loader.createSandbox({ Notice: class {} }), opened = [];
  const { canOpenTask, openLinkedTask } = source("orbit-decisions/src/providers.js"), { getRouter } = source("orbit-core/runtime/router.js");
  const plugins = {}, app = { plugins: { plugins }, vault: { getAbstractFileByPath: path => (path === "Notes/x.md" ? { path } : null) } };
  const identity = {
    get: (kind, id) => (kind === "task" && id === "t1" ? { id, source: { path: "Notes/x.md" } } : null),
    workspace: { openSource: async id => { opened.push("source " + id); } },
  };
  const open = async id => { await openLinkedTask(app, identity, id); return opened.splice(0); };
  assert.deepEqual([canOpenTask(app, identity, "t1"), canOpenTask(app, identity, "t2")], [true, false]);
  assert.deepEqual(await open("t1"), ["source t1"]);
  plugins["orbit-board"] = { api: { version: 1, openTask: async id => { opened.push("api " + id); } } };
  assert.deepEqual([canOpenTask(app, identity, "t2"), await open("t2")], [true, ["api t2"]]);
  getRouter(app).register("board.openTask", async ({ id }) => { opened.push("route " + id); });
  assert.deepEqual([canOpenTask(app, identity, "t2"), await open("t2")], [true, ["route t2"]]);
});
