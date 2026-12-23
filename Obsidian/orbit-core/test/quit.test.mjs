import { it } from "node:test";
import assert from "node:assert/strict";

import { createComponentClasses } from "../../orbit-testkit/obsidian/components.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

it("all bundles in an app share one bounded quit wait, and only while a save is pending", async t => {
  const first = createProgram(), second = createProgram({ clock: first.clock });
  t.after(() => { first.end(); second.end(); });
  const { clock } = first, { Events } = createComponentClasses(clock);
  const app = { workspace: new Events() }, waits = [];
  const quit = () => app.workspace.trigger("quit", { addPromise: promise => waits.push(promise) });
  const listen = (program, callback) => program.source("orbit-core/runtime/quit.js").onQuit(app, callback);
  const offIdle = listen(first, () => null);
  quit();
  assert.equal(waits.length, 0);
  const offFailed = listen(first, () => Promise.reject(new Error("locked")));
  const stuck = Promise.withResolvers();
  const offSlow = listen(second, () => stuck.promise);
  assert.equal(app.workspace._.quit.length, 1);
  quit();
  assert.equal(waits.length, 1);
  let finished = false;
  void waits[0].then(() => { finished = true; });
  await clock.advance(2999);
  assert.equal(finished, false);
  await clock.advance(1);
  assert.equal(finished, true);
  stuck.resolve();
  offSlow();
  quit();
  await waits[1];
  clock.assertIdle();
  offFailed();
  offIdle();
  offIdle();
  assert.equal(app.workspace._.quit, undefined);
});
