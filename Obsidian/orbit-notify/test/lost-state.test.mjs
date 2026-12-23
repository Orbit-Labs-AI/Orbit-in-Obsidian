import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { createTeam, PLUGIN_FOLDER, page, DAY, HOUR, MINUTE, SESSION, OTHER_SESSION } from "./helpers/member-devices.mjs";

const plan = (...lines) => ({ "Notes/plan.md": page(["# Plan", ...lines], { Owner: "bob" }) });
const TASK = { id: createHash("sha256").update("a task").digest("hex"), kind: "task", targetId: "t-1", category: "assignment", title: "Plan the trip", reason: "Assigned to you" };
const shown = device => device.rows().map(row => [row.id, row.read]).sort();

async function readAndUnread(t) {
  const team = createTeam(t, { files: plan() });
  const bob = await team.ready("bob", "bob", { reminders: () => [TASK] });
  for (const [session, line] of [[SESSION, "@小鲍 please look."], [OTHER_SESSION, "@小鲍 and sign it."]]) {
    team.commit("alice", plan(line), { session });
    await bob.pulled();
    await team.clock.advance(2 * MINUTE);
    if (session === SESSION) bob.read(...bob.rows().map(row => row.id));
  }
  assert.deepEqual([...new Set(bob.rows().map(row => row.read))].sort(), [false, true]);
  await team.clock.advance(20 * MINUTE);
  return { team, bob };
}

it("an unreadable preferences file stays intact through a restart and ordinary reminders, then a restored file takes effect", async t => {
  let pending = [];
  const team = createTeam(t, { files: plan() });
  const bob = await team.ready("bob", "bob", { reminders: () => pending });
  const file = `${PLUGIN_FOLDER}/data.json`, broken = '{"foldMinutes":120,"kinds":';
  await team.clock.until(bob.plugin.delivery.settings({ foldMinutes: 120, kinds: { edit: false } }));
  const original = bob.disk.text(file);
  bob.disk.outside.write(file, broken);
  await bob.restart();
  pending = [TASK];
  await bob.cycle({ force: true });
  assert.ok(JSON.parse(bob.disk.text(bob.stateFile)).actors.bob.receipts[TASK.id]);
  assert.equal(bob.disk.text(file), broken);
  assert.ok(bob.disk.paths(PLUGIN_FOLDER).some(p => p.includes("data.unreadable-") && bob.disk.text(p) === broken));
  bob.disk.outside.write(file, original);
  await team.clock.until(bob.plugin.onExternalSettingsChange());
  assert.equal(bob.plugin.delivery.state.foldMinutes, 120);
  assert.equal(bob.plugin.delivery.state.kinds.edit, false);
  bob.disk.faults.fail("writeFile", { path: file, code: "ENOSPC" });
  await assert.rejects(team.clock.until(bob.plugin.delivery.settings({ foldMinutes: 45 })), { code: "ORBIT_SETTINGS_NOT_SAVED" });
  assert.equal(bob.plugin.delivery.state.foldMinutes, 120);
  bob.disk.faults.assertUsed();
});

it("a save followed immediately by another settings write picks up the newer preferences", async t => {
  const team = createTeam(t, { files: plan() });
  const bob = await team.ready("bob"), file = `${PLUGIN_FOLDER}/data.json`;
  const write = bob.plugin.saveData.bind(bob.plugin);
  bob.plugin.saveData = async data => {
    await write(data);
    bob.disk.outside.write(file, JSON.stringify({ ...data, foldMinutes: 75 }));
  };
  await team.clock.until(bob.plugin.delivery.settings({ foldMinutes: 55 }));
  await team.clock.settle();
  assert.equal(bob.plugin.delivery.state.foldMinutes, 75);
  assert.equal(JSON.parse(bob.disk.text(file)).foldMinutes, 75);
});

it("an unreadable account is not a new inbox and retries before setting the first read time", async t => {
  const team = createTeam(t, { files: plan() });
  const bob = await team.ready("bob");
  const stamp = team.clock.now() - HOUR;
  bob.plugin.store().set("feed:readBefore", stamp);
  bob.plugin.store().delete("feed:parts");
  await team.clock.until(bob.flush());
  const path = bob.plugin.store().path, before = bob.disk.text(path);
  bob.end();
  await bob.start({ identity: [] });
  bob.plugin.pendingStart = { bob: team.clock.now() };
  bob.disk.faults.fail("readFile", { path, code: "EBUSY" });
  await assert.rejects(team.clock.until(bob.plugin.ensureAccount("bob", bob.api)), /could not read/i);
  assert.equal(bob.disk.text(path), before);
  assert.equal(bob.plugin.store().get("feed:parts"), undefined);
  await assert.rejects(team.clock.until(bob.plugin.ensureAccount("bob", bob.api)), /could not read/i);
  await team.clock.advance(2000);
  const store = await team.clock.until(bob.plugin.ensureAccount("bob", bob.api));
  assert.equal(store.get("feed:readBefore"), stamp);
  assert.ok(store.get("feed:parts") > stamp);
  assert.equal(bob.plugin.pendingStart.bob, undefined);
  bob.disk.faults.assertUsed();
});

describe("a delivery state that a power cut left without content", () => {
  it("is rebuilt from Git and the account: the inbox comes back with its read marks, without a banner, and Notify goes on", async t => {
    for (const left of ["", "\0".repeat(4096), "\n"]) {
      const { team, bob } = await readAndUnread(t);
      const before = shown(bob);
      const banners = bob.banners.length;
      await team.clock.until(bob.flush());
      bob.end();
      bob.disk.outside.write(bob.stateFile, left);
      await bob.start();
      await team.clock.advance(5 * MINUTE);
      assert.equal(bob.plugin.lastError, "");
      assert.deepEqual(shown(bob), before);
      assert.equal(bob.banners.length, banners);
      assert.deepEqual(bob.warnings().map(entry => entry.event), ["notify.state-empty"]);
      team.commit("carol", plan("@小鲍 one more."), { session: "c3d4e5f6a1b2" });
      await bob.pulled();
      await team.clock.advance(2 * MINUTE);
      assert.equal(bob.banners.length, banners + 1);
      await bob.restart();
      assert.equal(bob.cursor(), bob.head());
      assert.deepEqual(bob.warnings(), []);
    }
  });

  it("and a new device of the account still remind at the end of a snooze that runs", async t => {
    const { team, bob } = await readAndUnread(t);
    await team.clock.until(bob.plugin.snooze(TASK.id, HOUR));
    await team.clock.until(bob.flush());
    bob.end();
    bob.disk.outside.write(bob.stateFile, "");
    await bob.start();
    const laptop = await team.device("bob", "laptop", { reminders: () => [TASK] });
    await team.share(bob, laptop);
    await team.clock.advance(MINUTE);
    const before = [bob.banners.length, laptop.banners.length];
    await team.clock.advance(HOUR);
    assert.deepEqual([bob.banners.length, laptop.banners.length], [before[0] + 1, before[1] + 1]);
  });

  it("is told apart from a state that holds something: that one stays as it is and stops the delivery", async t => {
    const { team, bob } = await readAndUnread(t);
    await team.clock.until(bob.flush());
    bob.end();
    bob.disk.outside.write(bob.stateFile, "{ \"format\": 1, \"seq\"");
    await bob.start();
    await team.clock.advance(DAY);
    assert.equal(bob.plugin.delivery, undefined);
    assert.match(bob.plugin.lastError, /^Notification state could not be loaded/);
    assert.equal(bob.disk.text(bob.stateFile), "{ \"format\": 1, \"seq\"");
  });
});
