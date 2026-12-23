import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { createTeam, page, MINUTE, SESSION } from "./helpers/member-devices.mjs";

const PLAN = "Notes/plan.md";
const TASK = { id: createHash("sha256").update("a task").digest("hex"), kind: "task", targetId: "t-1", category: "assignment", title: "Plan the trip", reason: "Assigned to you" };
const plan = (...lines) => ({ [PLAN]: page(["# Plan", ...lines], { Owner: "bob" }) });
const allow = (device, permission) => { device.window.Notification.permission = permission; };
const receipt = (device, id) => device.plugin.delivery.receipt("bob", id)?.status;

async function devicesOf(t, ...names) {
  const team = createTeam(t, { files: plan() }), listed = [], devices = [];
  for (const name of names) devices.push(await team.ready("bob", name, { reminders: () => listed }));
  const hear = async device => {
    device.app.workspace.trigger("orbit-reminders:changed");
    await team.clock.advance(2000);
  };
  return { team, devices, hear, assign: () => { listed.push(TASK); } };
}

describe("a banner that the system refuses", () => {
  it("of a to-do comes with Retry once the system allows it, and once only", async t => {
    const { team, devices: [desk], hear, assign } = await devicesOf(t, "desk");
    allow(desk, "denied");
    assign();
    await hear(desk);
    assert.deepEqual([desk.banners.length, receipt(desk, TASK.id), desk.plugin.failures("bob")], [0, "failed", 1]);
    allow(desk, "granted");
    await team.clock.until(desk.plugin.retry());
    assert.deepEqual([desk.banners.length, receipt(desk, TASK.id), desk.plugin.failures("bob")], [1, "submitted", 0]);
    assert.match(desk.banners[0], /^Plan the trip/);
    await team.clock.until(desk.plugin.retry());
    await hear(desk);
    assert.equal(desk.banners.length, 1);
  });

  it("of a mention comes with Retry as well", async t => {
    const { team, devices: [desk] } = await devicesOf(t, "desk");
    allow(desk, "denied");
    team.commit("alice", plan("@小鲍 please look."), { session: SESSION });
    await desk.pulled();
    await team.clock.advance(2 * MINUTE);
    const mention = () => desk.rows().find(row => row.kind === "mention");
    assert.deepEqual([desk.banners.length, mention().delivery], [0, "failed"]);
    allow(desk, "granted");
    await team.clock.until(desk.plugin.retry());
    assert.deepEqual([desk.banners.length, mention().delivery], [1, "submitted"]);
  });

  it("comes on the member's other computer, and the first one then has nothing left to retry", async t => {
    const { team, devices: [laptop, desk], hear, assign } = await devicesOf(t, "laptop", "desk");
    allow(laptop, "denied");
    assign();
    await hear(laptop);
    await team.share(laptop, desk);
    await hear(desk);
    assert.deepEqual([laptop.banners.length, desk.banners.length], [0, 1]);
    await team.share(laptop, desk);
    allow(laptop, "granted");
    await team.clock.until(laptop.plugin.retry());
    assert.deepEqual([laptop.banners.length, laptop.plugin.failures("bob")], [0, 0]);
  });
});
