import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTeam } from "../../orbit-testkit/devices.mjs";

const SINCE = ".git/orbit-sync/held-since.json", TIP = ".git/orbit-sync/remote-tip", RULED = "team/plan.md", HOUR = 3600000;
const FILES = { "README.md": "init\n", "mine.md": "mine\n", [RULED]: "the plan\n" };
const guard = { rules: { "team/": { owners: ["maint"], editors: [] } }, admins: ["maint"], actor: "bob", key: "1" };
const locked = (device, path, looks) => device.faults.fail("readFile", { path, times: looks, code: "EBUSY" });

async function alone(t, options = {}) {
  const team = await createTeam(t, { devices: ["bob"], files: FILES, ...options }), bob = team.device("bob");
  await bob.sync();
  return { team, bob };
}

describe("what Orbit Sync remembers in the Git folder of this device", () => {
  it("the time since when a change waits outlasts a file that is locked while Obsidian starts", async t => {
    const { team, bob } = await alone(t, { hooks: () => ({ access: () => guard }) });
    bob.edit(RULED, text => `${text}bob's line\n`);
    await bob.sync("change");
    const [{ since }] = bob.status().heldAccess, saved = bob.text(SINCE);
    await team.clock.advance(HOUR);
    bob.restart();
    locked(bob, SINCE, 3);
    await bob.sync("startup");
    assert.deepEqual([bob.status().heldAccess.map(item => item.path), bob.text(SINCE)], [[RULED], saved]);
    await bob.sync("manual");
    assert.deepEqual([bob.status().heldAccess[0].since, bob.text(SINCE)], [since, saved]);
  });

  it("a rewritten history is not merged back while the last known one is locked", async t => {
    const { team, bob } = await alone(t), { lab } = team;
    lab.push("maint", { "mine.md": "a secret that must go\n" });
    await bob.sync("timer");
    const elsewhere = lab.clone("maint", "cleaner"), git = (...args) => lab.git(elsewhere, ...args);
    git("reset", "-q", "--hard", "HEAD~1");
    git("push", "-q", "--force", "origin", "collab");
    const cleaned = lab.tip();
    bob.git("fetch", "-q", "origin", "+refs/heads/collab:refs/remotes/origin/collab");
    bob.restart();
    bob.edit("README.md", text => `${text}bob\n`);
    locked(bob, TIP, 2);
    await bob.sync("startup");
    assert.deepEqual([bob.status().state, lab.tip()], ["waiting", cleaned], bob.status().message);
    await bob.sync("manual");
    assert.deepEqual([bob.status().state, lab.tip()], ["blocked", cleaned]);
    assert.match(bob.status().message, /history was rewritten/);
  });

  it("a damaged note of the last known history starts again from the next one", async t => {
    const { team, bob } = await alone(t), { lab } = team;
    bob.restart();
    bob.disk.outside.write(TIP, "\0".repeat(80));
    lab.push("maint", { "mine.md": "theirs\n" });
    await bob.sync("startup");
    assert.deepEqual([bob.status().state, bob.text(TIP).split(" ")[1].trim()], ["synced", lab.tip()]);
  });
});
