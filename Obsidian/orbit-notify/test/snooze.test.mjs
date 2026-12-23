import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { createTeam, page, HOUR, MINUTE } from "./helpers/member-devices.mjs";

const TASK = { id: createHash("sha256").update("a task").digest("hex"), kind: "task", targetId: "t-1", category: "assignment", title: "Plan the trip", reason: "Assigned to you" };

async function announced(t, ...names) {
  const team = createTeam(t, { files: { "Notes/a.md": page(["a"]) } });
  const listed = [];
  const devices = [];
  for (const name of names) devices.push(await team.ready("bob", name, { reminders: () => listed }));
  listed.push(TASK);
  for (const device of devices) {
    device.app.workspace.trigger("orbit-reminders:changed");
    await team.clock.advance(1000);
    await team.share(...devices);
  }
  assert.deepEqual(devices.map(device => device.banners.length), devices.map((_, index) => (index ? 0 : 1)));
  await team.clock.advance(4 * MINUTE);
  return { team, devices };
}
const open = device => device.plugin.markTodos([TASK.id], true, { actor: device.login });

it("review banners arrive after each two-minute grace on an idle device, even when a later snooze is set", async t => {
  const team = createTeam(t, { files: { "Notes/a.md": page(["a"]) } });
  const listed = [], plugins = { "orbit-sync": { api: { version: 1, status: () => ({ paused: false }) } } };
  const bob = await team.ready("bob", "desk", { plugins, reminders: () => listed });
  const review = name => ({
    id: createHash("sha256").update(name).digest("hex"), kind: "page", targetId: `Notes/${name}.md`,
    category: "page-review", reason: "Agent page waits for your review", title: name,
  });
  listed.push(TASK, review("First"));
  await bob.cycle({ force: true });
  assert.equal(bob.banners.length, 1);
  await team.clock.advance(MINUTE);
  listed.push(review("Second"));
  await bob.cycle({ force: true });
  await team.clock.until(bob.plugin.snooze(TASK.id, HOUR));
  await team.clock.advance(MINUTE - 1000);
  assert.equal(bob.banners.length, 1);
  await team.clock.advance(4000);
  assert.equal(bob.banners.length, 2);
  assert.match(bob.banners[1], /^First/);
  await team.clock.advance(MINUTE);
  assert.equal(bob.banners.length, 3);
  assert.match(bob.banners[2], /^Second/);
  await team.clock.advance(HOUR);
  assert.equal(bob.banners.length, 4);
  assert.match(bob.banners[3], /^Plan the trip/);
});

describe("a to-do that the member put off", () => {
  it("reminds at the end of the snooze although it had been opened before", async t => {
    const { team, devices: [desk] } = await announced(t, "desk");
    open(desk);
    await team.clock.until(desk.plugin.snooze(TASK.id, HOUR));
    await team.clock.advance(HOUR - MINUTE);
    assert.equal(desk.banners.length, 1);
    await team.clock.advance(2 * MINUTE);
    assert.equal(desk.banners.length, 2);
    assert.match(desk.banners[1], /^Plan the trip/);
  });

  it("stays silent when it was opened after the snooze was set, on this device or another one", async t => {
    const { team, devices: [desk, laptop] } = await announced(t, "desk", "laptop");
    await team.clock.until(desk.plugin.snooze(TASK.id, HOUR));
    await team.clock.advance(MINUTE);
    await team.share(desk, laptop);
    open(laptop);
    await team.share(desk, laptop);
    await team.clock.advance(2 * HOUR);
    assert.deepEqual([desk.banners.length, laptop.banners.length], [1, 0]);
  });

  it("stays silent when the member opens an already read to-do again during the snooze", async t => {
    const { team, devices: [desk] } = await announced(t, "desk");
    open(desk);
    await team.clock.advance(MINUTE);
    await team.clock.until(desk.plugin.snooze(TASK.id, HOUR));
    await team.clock.advance(MINUTE);
    desk.plugin.markTodos([TASK.id], true, { quiet: true, actor: desk.login });
    await team.clock.advance(HOUR);
    assert.equal(desk.banners.length, 1);
  });

  it("stays silent across devices when the other device reopens the to-do just after the snooze", async t => {
    const { team, devices: [desk, laptop] } = await announced(t, "desk", "laptop");
    open(desk);
    await team.clock.advance(MINUTE);
    await team.clock.until(desk.plugin.snooze(TASK.id, HOUR));
    await team.share(desk, laptop);
    open(laptop);
    await team.share(desk, laptop);
    await desk.restart();
    await team.clock.advance(2 * HOUR);
    assert.deepEqual([desk.banners.length, laptop.banners.length], [1, 0]);
  });

  it("rings once: a device that is opened hours later knows that another one has reminded", async t => {
    const { team, devices: [desk, laptop] } = await announced(t, "desk", "laptop");
    open(desk);
    await team.clock.until(desk.plugin.snooze(TASK.id, HOUR));
    await team.share(desk, laptop);
    laptop.end();
    await team.clock.advance(HOUR + MINUTE);
    assert.equal(desk.banners.length, 2);
    await team.clock.until(desk.flush());
    team.copyAccount(desk, laptop);
    await team.clock.advance(4 * HOUR);
    await laptop.start();
    await team.clock.advance(5 * MINUTE);
    assert.equal(laptop.banners.length, 0);
  });

  it("rings on the device that is open when the one where it was put off is closed", async t => {
    const { team, devices: [desk, laptop] } = await announced(t, "desk", "laptop");
    open(desk);
    await team.clock.until(desk.plugin.snooze(TASK.id, HOUR));
    await team.share(desk, laptop);
    desk.end();
    await team.clock.advance(HOUR + MINUTE);
    assert.equal(laptop.banners.length, 1);
  });
});
