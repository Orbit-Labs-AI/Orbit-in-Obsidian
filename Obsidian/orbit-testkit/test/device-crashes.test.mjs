import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { everyCrash } from "../crash.mjs";
import { createTeam } from "../devices.mjs";

const NOTE = { "README.md": "init\n", "notes/a.md": "one\ntwo\nthree\n" };

describe("a device that ends in the middle of a sync", () => {
  const start = async () => {
    const team = await createTeam(null, { devices: ["maint", "bob"], files: NOTE });
    const [maint, bob] = team.devices;
    await team.run(["maint", "bob"]);
    maint.edit("notes/a.md", text => text.replace("one", "one by maint"));
    await maint.sync();
    bob.edit("notes/a.md", text => text.replace("three", "three by bob"));
    return { team, bob, clock: team.clock, gate: bob.gate, restart: () => bob.restart(), dispose: () => team.dispose() };
  };
  const scenario = {
    start,
    run: ({ bob }) => bob.engine.cycle("manual"),
    check: async ({ team, bob }) => {
      assert.equal(bob.disk.exists(".git/orbit-sync.lock"), true, "the interrupted writer had the vault");
      if (!await bob.clearStaleLock()) assert.equal((await bob.sync()).state, "synced", "the sync waits for the program that has ended");
      await team.converged();
      team.nothingLost();
      team.noLocks();
    },
  };

  for (const replay of ["inside bob: git write-tree", "after bob: git update-ref", "after bob: git push", "after bob: git read-tree", "after bob: git merge"]) {
    it(`agrees with the team again and has lost nothing when it ends ${replay}`, async () => {
      assert.deepEqual((await everyCrash({ ...scenario, replay })).points, 1);
    });
  }

  it("a killed Git command that held the index stops the sync until the member removes its lock", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: NOTE });
    const [bob] = team.devices;
    await bob.sync();
    bob.write("notes/b.md", "b\n");
    bob.gate.cutWith(entry => (entry.op === "git update-index" ? "inside" : null));
    const ended = new Promise(resolve => bob.gate.program.endings.add(resolve));
    void bob.engine.cycle("manual");
    await team.clock.until(ended);
    bob.gate.cutWith(null);
    bob.restart();
    assert.equal((await bob.sync()).state, "waiting");
    assert.equal(await bob.clearStaleLock(), true);
    await team.converged();
    assert.equal(team.lab.remoteText("notes/b.md"), "b\n");
  });
});
