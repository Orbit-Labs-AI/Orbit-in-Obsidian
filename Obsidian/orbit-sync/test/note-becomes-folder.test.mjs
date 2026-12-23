import assert from "node:assert/strict";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";

const PLAN = "notes/plan.md", INSIDE = "notes/plan.md/part.md", OLD = "The plan.\n", BY_TEAM = "The plan, approved.\n", BY_BOB = "The plan, with Bob's words.\n", COPY = /^notes\/plan \(conflict \w+ [\d -]+\)\.md$/;

async function start(t) {
  const team = await createTeam(t, { devices: ["alice", "bob"], files: { "README.md": "init\n", [PLAN]: OLD } }), [alice, bob] = team.devices;
  await team.run(["alice", "bob"]);
  return { team, alice, bob, makesFolder: device => { device.remove(PLAN); device.write(INSIDE, "A part of it.\n"); } };
}

async function bothStay({ team, alice, bob }, text, [writer, maker] = ["alice", "bob"]) {
  await team.converged();
  for (const device of [alice, bob]) {
    const notes = device.paths().filter(p => p.startsWith("notes/")), copy = notes.find(p => COPY.test(p)), records = device.paths().filter(p => /conflicts\/[^/]+\.json$/.test(p)).map(p => JSON.parse(device.text(p)));
    assert.deepEqual(notes.sort(), [copy, INSIDE].sort(), device.name);
    assert.deepEqual([device.text(copy), device.text(INSIDE)], [text, "A part of it.\n"], device.name);
    assert.deepEqual(records.map(({ path, kind, copyPath, oursLogin, theirsLogin }) => ({ path, kind, copyPath, oursLogin, theirsLogin })), [{ path: PLAN, kind: "moved", copyPath: copy, oursLogin: writer, theirsLogin: maker }], `${device.name}: the card names who made the folder`);
  }
  assert.deepEqual(bob.status().skipped, []);
}

for (const [when, step] of Object.entries({ "before the pull looks for changes": "git fetch", "after the pull has looked for changes": "git checkout-index" })) {
  test(`a note that a member replaces with a folder of its name while the team changes it stays as a copy that Obsidian shows, and the folder syncs (${when})`, async t => {
    const at = await start(t), { team, alice, bob } = at;
    alice.write(PLAN, BY_TEAM);
    await team.run(["alice"]);
    bob.faults.before(step, {}, () => at.makesFolder(bob));
    await bob.sync("timer");
    await bothStay(at, BY_TEAM);
  });
}

test("a note that waits for another program to close it, and becomes a folder meanwhile, no longer waits", async t => {
  const at = await start(t), { team, alice, bob } = at;
  alice.write(PLAN, BY_TEAM);
  await team.run(["alice"]);
  bob.faults.fail("rename", { path: PLAN, code: "EBUSY", times: Infinity });
  await bob.sync("timer");
  assert.deepEqual(bob.status().skipped.map(item => item.path), [PLAN]);
  bob.faults.clear();
  at.makesFolder(bob);
  await bothStay(at, BY_TEAM);
});

test("a note that a member writes in while the team makes a folder of its name stays as a copy that Obsidian shows", async t => {
  const at = await start(t), { team, alice, bob } = at;
  at.makesFolder(alice);
  await team.run(["alice", "alice"]);
  bob.write(PLAN, BY_BOB);
  await bothStay(at, BY_BOB, ["bob", "alice"]);
});

test("a note that a member deletes, with an empty folder in its place, comes back with the team's change like any other deleted note", async t => {
  const { team, alice, bob } = await start(t);
  alice.write(PLAN, BY_TEAM);
  await team.run(["alice"]);
  bob.faults.before("git fetch", {}, () => { bob.disk.outside.remove(PLAN); bob.disk.outside.mkdir(PLAN); });
  await bob.sync("timer");
  await team.converged();
  assert.deepEqual([bob.text(PLAN), alice.text(PLAN), bob.paths().filter(p => /conflict/.test(p))], [BY_TEAM, BY_TEAM, []]);
});
