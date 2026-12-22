import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { MINUTE, PAGE, pageText, reviewTeam } from "./helpers/review-team.mjs";

async function asked(t, reviewers, { authors = ["alice"], devices = [["alice"], ["bob"], ["carol"]] } = {}) {
  const team = reviewTeam(t, { files: { [PAGE]: pageText(reviewers, { authors }) } }), all = [];
  for (const [login, options] of devices) all.push(await team.device(login, options));
  await all[0].run(reviews => reviews.request(PAGE));
  await team.sync();
  return [team, ...all];
}
const states = team => team.devices.map(device => device.review());
const everywhere = (team, state) => assert.deepEqual(states(team), team.devices.map(() => state));
const conflictsOf = device => Object.keys(device.decision().conflicts);

describe("a page's review on several devices", () => {
  it("Reading view can approve the text just pulled, but not while another pane has unsaved text", async t => {
    const [team, alice, bob] = await asked(t, ["bob"], { devices: [["alice"], ["bob"]] });
    const file = bob.app.vault.getAbstractFileByPath(PAGE), old = bob.text();
    bob.leaves.push({ view: {
      file, getMode: () => "preview", getViewData: () => bob.text(), editor: { getValue: () => old },
      get lastSavedData() { return bob.text(); },
    } });
    alice.edit(text => text + "New paragraph.\n");
    assert.deepEqual(await team.sync(), []);
    assert.match(bob.text(), /New paragraph/);
    const second = bob.open(PAGE, "Unsaved text");
    await assert.rejects(bob.step("approved"), /unsaved or newer text/);
    assert.equal(bob.row().state, "pending");
    second.type("");
    await bob.step("approved");
    await team.sync();
    everywhere(team, "approved, round 1");
    assert.match(alice.text(), /New paragraph/);
  });

  it("two verdicts given before the devices synced show one state everywhere, wait for the author, and end with the next step", async t => {
    for (const [first, second] of [["approved", "changes-requested"], ["changes-requested", "approved"]]) {
      const [team, alice, bob, carol] = await asked(t, ["bob", "carol"]);
      await bob.step(first);
      await team.pass(MINUTE);
      await carol.step(second);
      await team.sync();
      everywhere(team, "changes-requested, round 1");
      assert.deepEqual([alice, bob, carol].map(device => device.row().waiting), [true, false, false]);
      assert.deepEqual(conflictsOf(alice), ["outcome"]);
      await alice.step("revised");
      await team.sync();
      everywhere(team, "revised, round 2");
      assert.deepEqual(conflictsOf(bob), []);
      await carol.step("approved");
      await team.sync();
      everywhere(team, "approved, round 2");
    }
  });

  it("after two such verdicts a page written by an agent waits for the member who asked, and either reviewer may decide", async t => {
    const [team, alice, bob] = await asked(t, ["bob", "carol"], { authors: ["agent"] }), carol = team.devices[2];
    await bob.step("approved");
    await carol.step("changes-requested");
    await team.sync();
    assert.deepEqual([alice.row().requester, alice.row().waiting, alice.row().next], ["alice", true, ["revised"]]);
    await bob.step("approved");
    await team.sync();
    everywhere(team, "approved, round 2");
  });

  it("an approval of the version before does not touch the round that began meanwhile", async t => {
    const [team, alice, bob, carol] = await asked(t, ["bob", "carol"]);
    await bob.step("changes-requested");
    await team.sync();
    await carol.step("approved");
    await team.pass(MINUTE);
    await alice.step("revised");
    await team.sync(alice, bob);
    await team.sync();
    everywhere(team, "revised, round 2");
    assert.deepEqual([bob.row().waiting, carol.row().waiting], [true, true]);
    await bob.step("approved");
    await team.sync();
    everywhere(team, "approved, round 2");
    assert.deepEqual(conflictsOf(carol), []);
  });

  it("a reviewer whose two devices gave opposite verdicts decides again", async t => {
    const [team, alice, bob, laptop] = await asked(t, ["bob"], { devices: [["alice"], ["bob"], ["bob"]] });
    await bob.step("approved");
    await laptop.step("changes-requested");
    await team.sync();
    everywhere(team, "changes-requested, round 1");
    await laptop.step("approved");
    await team.sync();
    everywhere(team, "approved, round 2");
    assert.deepEqual(Object.keys(alice.journal.get("ballot", `${alice.decision().id}--bob`).conflicts), []);
  });

  it("a request for changes from a computer whose clock is behind counts, and its records are dated after what it answers, as builds that sort by time need", async t => {
    const [team, alice, bob] = await asked(t, ["bob"], { devices: [["alice"], ["bob", { offsetMs: -5 * MINUTE }]] });
    await bob.step("changes-requested");
    await team.sync();
    await alice.step("revised");
    await team.sync();
    await team.pass(1000);
    await bob.step("changes-requested");
    await team.sync();
    everywhere(team, "changes-requested, round 2");
    assert.equal(alice.row().waiting, true);
    const { history } = alice.decision(), vote = alice.journal.get("ballot", `${alice.decision().id}--bob`).history.at(-1);
    assert.deepEqual(history.map(event => event.patch.status), ["open", "closed", "open", "closed"]);
    assert.ok(history.every((event, at) => !at || event.at > history[at - 1].at), JSON.stringify(history.map(event => event.at)));
    assert.ok(vote.at > history[2].at && vote.at < history[3].at, vote.at);
  });

  it("another field changed on two devices: the decision's owner settles it with the next step, a reviewer reads who can", async t => {
    const [team, alice, desk, bob] = await asked(t, ["bob"], { devices: [["alice"], ["alice"], ["bob"]] }), { id } = alice.decision();
    await bob.step("approved");
    await team.sync();
    await alice.run(() => alice.plugin.api.mutate("decision", id, { priority: "low" }));
    await team.pass(MINUTE);
    await desk.run(() => desk.plugin.api.mutate("decision", id, { priority: "high" }));
    await team.sync();
    everywhere(team, "approved, round 1");
    assert.match(await bob.refused(reviews => reviews.transition(PAGE, "pending", {})), /@alice or a maintainer can settle them/);
    assert.deepEqual(conflictsOf(bob), ["priority"]);
    await alice.run(reviews => reviews.request(PAGE));
    await team.sync();
    everywhere(team, "pending, round 2");
    assert.deepEqual([conflictsOf(bob), bob.decision().values.priority], [[], "high"]);
  });
});
