import assert from "node:assert/strict";
import test from "node:test";
import { createParentHandoff, matchesHandoff } from "../pi/handoff.mjs";

const key = "TRANSLATOR_PI_HANDOFF";
test("handoffs contain hashes, isolate concurrent tasks, and match exact chain substitution without rewriting reports", (t) => {
  const old = process.env[key];
  t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  const parent = createParentHandoff();
  parent.prepare("one", { mode: "single", tasks: [{ task: "Inspect the private fixture report." }] });
  parent.prepare("two", { mode: "chain", tasks: [{ task: "Read {previous}, compare {previous}; retain." }] });
  assert.ok(!/private|Inspect|Read|previous/.test(process.env[key]), "No original task text in process environment");
  const ticket = JSON.parse(process.env[key]);
  assert.equal(ticket.parent, process.pid);
  assert.equal(ticket.tasks.length, 2);
  assert.equal(matchesHandoff("Inspect the private fixture report.", ticket.tasks[0]), true);
  assert.equal(matchesHandoff("Inspect a different report.", ticket.tasks[0]), false);
  for (const report of ["中文原始报告。", "English result.\nA second paragraph.", ""]) {
    assert.equal(matchesHandoff(`Read ${report}, compare ${report}; retain.`, ticket.tasks[1]), true);
  }
  assert.equal(matchesHandoff("Read one, compare two; retain.", ticket.tasks[1]), false);
  assert.equal(matchesHandoff("Read one, compare one; replace.", ticket.tasks[1]), false);
  parent.finish("one");
  assert.equal(JSON.parse(process.env[key]).tasks.length, 1);
  parent.clear();
  assert.equal(process.env[key], undefined);
  for (const bad of [null, [], [{}], [{ length: -1, hash: "bad" }]]) assert.equal(matchesHandoff("x", bad), false);
});
