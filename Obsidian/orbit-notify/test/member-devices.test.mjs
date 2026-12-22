import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTeam, page, DAY, MINUTE, SESSION } from "./helpers/member-devices.mjs";

const plan = (...lines) => ({ "Notes/plan.md": page(["# Plan", ...lines], { Owner: "bob" }) });

describe("the devices of a member that these tests drive", () => {
  it("a mention arrives once: held while its author may go on, then one row and one banner, and a restart stays silent", async t => {
    const team = createTeam(t, { files: plan() });
    const bob = await team.ready("bob");
    team.commit("alice", plan("@小鲍 please look."), { session: SESSION });
    await bob.pulled();
    assert.deepEqual([bob.rows(), bob.plugin.feed.heldPaths("bob")], [[], ["Notes/plan.md"]]);
    await team.clock.advance(MINUTE);
    await bob.cycle();
    assert.deepEqual(bob.unread().map(row => row.kind + " " + row.sender).sort(), ["edit alice", "mention alice"]);
    assert.equal(bob.banners.length, 1);
    assert.equal(bob.cursor(), bob.head());
    await bob.restart();
    await bob.cycle();
    assert.equal(bob.banners.length, 1);
    assert.deepEqual(bob.warnings(), []);
  });

  it("a read mark reaches the member's other device with the account file", async t => {
    const team = createTeam(t, { files: plan() });
    const desk = await team.ready("bob", "desk");
    const laptop = await team.ready("bob", "laptop");
    team.commit("alice", plan("@小鲍 please look."), { session: SESSION });
    for (const device of [desk, laptop]) await device.pulled();
    await team.clock.advance(MINUTE);
    for (const device of [desk, laptop]) await device.cycle();
    desk.read(...desk.rows().map(row => row.id));
    assert.equal(laptop.unread().length, 2);
    await team.share(desk, laptop);
    assert.deepEqual(laptop.unread(), []);
  });

  it("rebuilding delivery after six months keeps the account's original start and leaves recent activity unread", async t => {
    const team = createTeam(t, { files: plan() });
    const bob = await team.ready("bob");
    const start = bob.plugin.store().get("feed:readBefore");
    assert.ok(Number.isSafeInteger(start));
    await team.clock.until(bob.flush());
    bob.end();
    await team.clock.advance(185 * DAY);
    team.commit("alice", plan("@小鲍 please look."), { session: SESSION, at: team.clock.now() - DAY });
    bob.pull();
    bob.disk.outside.write(bob.stateFile, "");
    await bob.start();
    await bob.cycle();
    assert.equal(bob.plugin.store().get("feed:readBefore"), start);
    assert.deepEqual(bob.unread().map(row => row.kind).sort(), ["edit", "mention"]);
  });

  it("a Git command that a test plans to fail is met once and answers like a timeout", async t => {
    const team = createTeam(t, { files: plan() });
    const bob = await team.ready("bob");
    team.commit("alice", plan("@小鲍 please look."), { session: SESSION });
    const failure = bob.commands.fail("log");
    await bob.pulled();
    assert.equal(failure.met, 1);
    assert.equal(bob.plugin.feed.status.state, "unavailable");
    assert.match(bob.plugin.feed.status.reason, /timed out/);
  });
});
