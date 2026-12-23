import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { connect, decisionAbout, startDevice, taskAbout, threadOn, uuid } from "./helpers/lifecycle-devices.mjs";

const DECISION = uuid(1), THREAD = uuid(2), TASK = uuid(3), REPLY = uuid(5), PLAN = "Notes/plan.md", OTHER = "Notes/other.md";
const FILES = { [PLAN]: "first\n", [OTHER]: "other\n" };
const removeAll = { ["decision:" + DECISION]: "delete", ["comment:" + THREAD]: "delete" };
const reply = { text: "A new point", deleted: false, taskId: "", decisionId: "", documentId: THREAD, parentId: THREAD };

describe("bringing a page back lifts only what its own operation wrote", () => {
  it("a decision that somebody deletes or archives while its page goes stays deleted or archived when the page comes back", async t => {
    for (const act of ["purge", "archive"]) {
      const device = await startDevice(t, FILES);
      await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
      device.gate.faults.after("trash", { path: PLAN }, () => device.plugin.api[act]("decision", DECISION, { expectedHeads: device.journal.get("decision", DECISION).heads }));
      await device.service.apply({ action: "delete", paths: [PLAN], choices: act === "purge" ? removeAll : {} });
      device.put(PLAN, FILES[PLAN]);
      await device.settle();
      assert.deepEqual([device.shows("decision", DECISION), device.operations()], [false, ["delete:applied", "restore:applied"]], act);
    }
  });

  it("a task that somebody archives while its page goes stays archived when the page comes back", async t => {
    const device = await startDevice(t, FILES);
    await device.journal.mutate("task", TASK, taskAbout(PLAN));
    device.gate.faults.after("trash", { path: PLAN }, () => device.plugin.api.mutate("task", TASK, { archived: true }));
    await device.service.apply({ action: "delete", paths: [PLAN] });
    device.put(PLAN, FILES[PLAN]);
    await device.settle();
    assert.equal(device.journal.get("task", TASK).values.archived, true);
  });

  it("a task that somebody archives between two attempts, or takes back and archives again later, stays archived when the page comes back", async t => {
    const archived = value => device => device.plugin.api.mutate("task", TASK, { archived: value });
    for (const [what, isBusy, changes] of [["between two attempts", true, [archived(true)]], ["later", false, [archived(false), archived(true)]]]) {
      const device = await startDevice(t, FILES);
      await device.journal.mutate("task", TASK, taskAbout(PLAN));
      if (isBusy) device.gate.faults.fail("trash", { path: PLAN, code: "EBUSY" });
      const { operation } = await device.service.apply({ action: "delete", paths: [PLAN] });
      assert.equal(operation.state, isBusy ? "partial" : "applied");
      for (const change of changes) await change(device);
      if (isBusy) await device.service.retry(operation.id);
      assert.equal(device.has(PLAN), false);
      device.put(PLAN, FILES[PLAN]);
      await device.settle();
      assert.equal(device.journal.get("task", TASK).values.archived, true, what);
    }
  });

  it("an archive mark is lifted although another member's deletion hides the decision at that moment", async t => {
    const members = [{ id: "alice" }, { id: "bob" }], options = { members, admins: ["alice", "bob"] };
    const alice = await startDevice(t, FILES, options), bob = await startDevice(t, FILES, { ...options, login: "bob" }), sync = connect(alice, bob);
    await alice.journal.mutate("decision", DECISION, decisionAbout(PLAN));
    const settle = async () => { sync(); await alice.settle(); await bob.settle(); };
    await settle();
    await alice.service.apply({ action: "delete", paths: [PLAN], choices: { ["decision:" + DECISION]: "archive" } });
    await bob.service.apply({ action: "delete", paths: [PLAN], choices: removeAll });
    await settle();
    alice.put(PLAN, FILES[PLAN]);
    for (let round = 0; round < 3; round += 1) await settle();
    assert.deepEqual([alice.shows("decision", DECISION), bob.shows("decision", DECISION)], [true, true]);
  });
});

describe("what is deleted for good is what the member saw", () => {
  it("a decision or a thread that changed while the dialog was open asks for another look", async t => {
    for (const change of [
      device => device.plugin.api.mutate("decision", DECISION, { title: "Which one? With one more proposal" }),
      device => device.journal.mutate("comment", REPLY, reply),
    ]) {
      const device = await startDevice(t, FILES);
      await device.journal.mutate("decision", DECISION, decisionAbout(PLAN));
      await device.journal.mutate("comment", THREAD, threadOn(THREAD, PLAN));
      const shown = await device.service.impact({ action: "delete", paths: [PLAN] });
      await change(device);
      await assert.rejects(device.service.apply({ action: "delete", paths: [PLAN], choices: removeAll, shown }), /1 decision\(s\) or thread\(s\) that would be deleted changed/);
      assert.deepEqual([device.has(PLAN), device.shows("decision", DECISION), device.shows("comment", THREAD), device.operations()], [true, true, true, []]);
    }
  });

  it("a thread that gets a reply while its page goes to the trash is kept with the reply", async t => {
    const device = await startDevice(t, FILES);
    await device.journal.mutate("comment", THREAD, threadOn(THREAD, PLAN));
    device.gate.faults.after("trash", { path: PLAN }, () => device.journal.mutate("comment", REPLY, reply));
    const { operation } = await device.service.apply({ action: "delete", paths: [PLAN], choices: removeAll });
    assert.deepEqual([operation.state, operation.errors[0]?.target, device.shows("comment", THREAD), device.shows("comment", REPLY)], ["applied", "comment:" + THREAD, true, true]);
  });
});
