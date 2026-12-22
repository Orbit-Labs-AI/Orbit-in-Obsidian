import { it } from "node:test";
import assert from "node:assert/strict";

import { createTeam, page } from "./helpers/member-devices.mjs";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

async function lockedDevice(t) {
  const team = createTeam(t, { files: { "Notes/plan.md": page(["# Plan"], { Owner: "bob" }) } });
  const bob = await team.ready("bob");
  bob.plugin.store().set("t:seen-before", 1);
  await team.clock.until(bob.flush());
  const path = bob.plugin.store().path;
  bob.end();
  bob.disk.faults.fail("readFile", { path, code: "EBUSY", times: Infinity });
  await bob.start();
  const redraws = [];
  bob.app.workspace.on("orbit-notify:changed", () => { redraws.push(team.clock.now()); });
  const reads = () => bob.disk.gate.log.filter(entry => entry.op === "readFile" && entry.path === path).length;
  return { team, bob, redraws, reads };
}

it("Notify waits between its attempts while another program holds the account file, instead of reading and redrawing without a pause", async t => {
  const { team, redraws, reads } = await lockedDevice(t), before = reads();
  await team.clock.advance(MINUTE);
  assert.ok(reads() - before <= 10, `${reads() - before} reads of the locked file in a minute`);
  assert.ok(redraws.length <= 10, `${redraws.length} redraws in a minute`);
});

it("Notify shows its rows and its marks by itself soon after the account file can be read again", async t => {
  const { team, bob, redraws } = await lockedDevice(t);
  await team.clock.advance(5 * SECOND);
  bob.disk.faults.clear();
  redraws.length = 0;
  await team.clock.advance(30 * SECOND);
  assert.equal(bob.plugin.store().get("t:seen-before"), 1);
  assert.equal(bob.plugin.lastError, "");
  assert.ok(redraws.length > 0, "the inbox hears that it can draw");
});
