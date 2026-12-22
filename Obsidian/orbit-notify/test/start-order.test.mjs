import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTeam, page, HOUR, IDENTITY_STEPS, MINUTE, SESSION } from "./helpers/member-devices.mjs";

const [ACTOR, ...MEMBERS_AND_REMINDERS] = IDENTITY_STEPS;
const RELEASE = "Agent/collaboration/releases/orbit-collab-v0.2.0.json";
const plan = (...lines) => ({ "Notes/plan.md": page(["# Plan", ...lines], { Owner: "bob" }) });
const kinds = device => device.unread().map(row => row.kind + " " + row.sender).sort();

describe("Notify's start", () => {
  it("a change that another tool pulled is noticed and shown by itself, with nobody asking for a refresh", async t => {
    const team = createTeam(t, { files: plan() });
    const bob = await team.ready("bob");
    team.commit("alice", plan("@小鲍 please look."), { session: SESSION });
    bob.pull();
    await team.clock.advance(2 * MINUTE);
    assert.deepEqual(kinds(bob), ["edit alice", "mention alice"]);
    assert.equal(bob.banners.length, 1);
  });

  it("a release record that appears in the vault and the return to Obsidian's window each start a check", async t => {
    const team = createTeam(t, { files: plan() });
    const bob = await team.ready("bob");
    const checks = async act => {
      const before = bob.plugin.refreshCycle.lastCycleAt;
      act();
      await team.clock.advance(1000);
      return bob.plugin.refreshCycle.lastCycleAt > before;
    };
    await team.clock.advance(MINUTE);
    assert.equal(await checks(() => {}), false);
    assert.equal(await checks(() => bob.app.vault.trigger("create", { path: RELEASE, extension: "json" })), true);
    await team.clock.advance(MINUTE);
    assert.equal(await checks(() => bob.window.dispatchEvent(new bob.window.Event("focus"))), true);
  });

  it("team activity opens by itself after a start when it has something to show, unless the member turned that off", async t => {
    const team = createTeam(t, { files: plan() });
    const opened = [];
    for (const [name, bulletinOnStart] of [["desk", true], ["laptop", false]]) {
      const bob = await team.ready("bob", name);
      bob.plugin.saveDevice({ bulletinOnStart });
      await bob.restart({ identity: [] });
      Object.assign(bob.plugin, { bulletinShows: async () => true, openBulletin: async () => { opened.push(name); } });
      await bob.identityReaches(...IDENTITY_STEPS);
      await team.clock.advance(3 * MINUTE);
    }
    assert.deepEqual(opened, ["desk"]);
  });

  it("a mention by name written while Obsidian was closed is shown however long Identity needs to learn the members", async t => {
    for (const wait of [2000, 3 * MINUTE]) {
      const team = createTeam(t, { files: plan() });
      const bob = await team.ready("bob");
      team.commit("alice", plan("@小鲍 please decide before noon."));
      await team.clock.advance(8 * HOUR);
      bob.pull();
      const before = bob.cursor();
      await bob.restart({ identity: [ACTOR] });
      await team.clock.advance(wait);
      assert.deepEqual([bob.rows(), bob.cursor()], [[], before]);
      await bob.identityReaches(...MEMBERS_AND_REMINDERS);
      assert.deepEqual(kinds(bob), ["edit alice", "mention alice"]);
      assert.equal(bob.banners.length, 1);
      assert.equal(bob.cursor(), bob.head());
    }
  });

  it("what arrives while Identity cannot read its settings is shown once they are repaired", async t => {
    const team = createTeam(t, { files: plan() });
    const bob = await team.ready("bob");
    const scope = bob.api.workspace;
    const healthy = { ...scope };
    const before = bob.cursor();
    Object.assign(scope, { scopeLoaded: false, allowedSource: () => false });
    team.commit("alice", plan("@小鲍 please look."));
    bob.pull();
    await team.clock.advance(HOUR);
    assert.deepEqual([bob.rows(), bob.cursor()], [[], before]);
    Object.assign(scope, healthy);
    bob.app.workspace.trigger("orbit-identity:changed");
    await team.clock.advance(1000);
    assert.deepEqual(kinds(bob), ["edit alice", "mention alice"]);
  });
});
