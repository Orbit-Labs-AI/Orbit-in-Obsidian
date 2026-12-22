import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { everyCrash } from "../crash.mjs";
import { createTeam } from "../devices.mjs";

const NOTE = { "README.md": "init\n", "notes/a.md": "one\ntwo\nthree\n" };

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
  check: async ({ team, bob }, { stage }) => {
    assert.equal(bob.disk.exists(".git/orbit-sync.lock"), true, "the interrupted writer had the vault");
    if (stage !== "inside" || !await bob.clearStaleLock()) assert.equal((await bob.sync()).state, "synced", "the sync waits for the program that has ended");
    await team.converged();
    team.nothingLost();
    team.noLocks();
  },
};

async function writesOfOneSync() {
  const world = await start(), labels = [];
  world.gate.cutWith(({ write, label }) => { if (write) labels.push(label); return null; });
  await world.clock.until(scenario.run(world));
  await world.dispose();
  return labels;
}
const PULL_STEPS = [/ -> \.git\/index\.lock$/, / -> \.git\/orbit-sync\/pull\.json$/, /: rename notes\/a\.md -> /, / -> notes\/a\.md$/, / -> \.git\/index$/, /: git update-ref #2$/, /: unlink \.git\/index\.lock$/, /: unlink \.git\/orbit-sync\/pull\.json$/];
const writes = await writesOfOneSync(), places = PULL_STEPS.map(step => writes.findIndex(label => step.test(label)));

describe("a device that ends in the middle of a sync", () => {
  it("writes down the pull, replaces the note and moves the branch while it holds Git's index", () => {
    assert.ok(places.every((place, i) => place > (i ? places[i - 1] : -1)), `The writes of one sync are now:\n${writes.join("\n")}`);
  });

  for (const replay of ["inside bob: git write-tree", "after bob: git update-ref", "after bob: git push", "after bob: git read-tree", ...places.map(place => `after ${writes[place]}`)]) {
    it(`agrees with the team again and has lost nothing when it ends ${replay}`, async () => {
      assert.deepEqual((await everyCrash({ ...scenario, replay })).points, 1);
    });
  }

  for (const [label, index, state] of [["bob: git update-index", "the commit's own index needs nobody's help", "synced"], ["bob: git update-index #2", "the vault's index stops the sync until the member removes its lock", "waiting"]]) {
    it(`a killed Git command that held ${index}`, async t => {
      const team = await createTeam(t, { devices: ["bob"], files: NOTE });
      const [bob] = team.devices;
      await bob.sync();
      bob.write("notes/b.md", "b\n");
      bob.gate.cutWith(entry => (entry.label === label ? "inside" : null));
      const ended = new Promise(resolve => bob.gate.program.endings.add(resolve));
      void bob.engine.cycle("manual");
      await team.clock.until(ended);
      bob.gate.cutWith(null);
      bob.restart();
      assert.equal((await bob.sync()).state, state);
      assert.equal(await bob.clearStaleLock(), state === "waiting");
      await team.converged();
      assert.equal(team.lab.remoteText("notes/b.md"), "b\n");
    });
  }
});
