import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTeam } from "../../orbit-testkit/devices.mjs";

const NOTE = "notes/a.md", GONE = "notes/gone.md", NEW = "notes/new.md";
const START = { "README.md": "init\n", [NOTE]: "one\ntwo\n", [GONE]: "gone\n" };
const CHANGE = { [NOTE]: "one by the team\ntwo\n", [GONE]: null, [NEW]: "new\n" };

async function justPulled(t, { hooks = {}, autocrlf = false } = {}) {
  const team = await createTeam(t, { devices: ["bob"], files: START, hooks }), bob = team.device("bob");
  if (autocrlf) bob.git("config", "core.autocrlf", "true");
  bob.start();
  await team.clock.advance(1000);
  assert.equal(bob.status().state, "synced");
  team.lab.push("maint", CHANGE);
  while (bob.head() !== team.lab.tip() || bob.status().running) await team.clock.advance(250);
  const commandsIn = async ms => { const from = bob.disk.log.length; await team.clock.advance(ms); return bob.disk.log.slice(from).map(entry => entry.op).filter(op => op.startsWith("git ")); };
  return { team, bob, commandsIn };
}
const eventsOf = (bob, paths) => { for (const name of paths) { bob.engine.markDirty(name); bob.engine.touch(name); } };

describe("a file that a pull has just written", () => {
  for (const autocrlf of [false, true]) {
    it(`starts no commit and no look at the whole vault when Obsidian reports it${autocrlf ? ", also where Git writes Windows line ends" : ""}`, async t => {
      const { bob, commandsIn } = await justPulled(t, { autocrlf });
      assert.equal(bob.text(NOTE), autocrlf ? CHANGE[NOTE].replace(/\n/g, "\r\n") : CHANGE[NOTE]);
      eventsOf(bob, Object.keys(CHANGE));
      const commands = await commandsIn(9000);
      assert.deepEqual(commands.filter(op => ["git status", "git push"].includes(op)), []);
      assert.ok(commands.includes("git fetch"));
    });
  }

  for (const [where, hooks] of Object.entries({ "": {}, ", also while others work on the same note": { hot: () => true } })) {
    it(`counts as the member's edit as soon as they change it, and goes out after the usual 3 s${where}`, async t => {
      const { team, bob } = await justPulled(t, { hooks });
      eventsOf(bob, Object.keys(CHANGE));
      await team.clock.advance(500);
      bob.edit(NOTE, text => `${text}three by bob\n`);
      await team.clock.advance(100);
      assert.equal(bob.engine.delivery(NOTE), "local");
      await team.clock.advance(3500);
      assert.equal(team.lab.remoteText(NOTE), `${CHANGE[NOTE]}three by bob\n`);
      assert.equal(bob.engine.delivery(NOTE), "pushed");
    });
  }

  it("checks a Windows save reported only by the raw watcher at the first poll after the pull", async t => {
    const { team, bob } = await justPulled(t, { autocrlf: true });
    bob.disk.outside.write(NOTE, bob.text(NOTE).replace("two", "新内容"));
    bob.engine.markDirty(NOTE);
    await team.clock.advance(5500);
    assert.equal(team.lab.remoteText(NOTE), CHANGE[NOTE].replace("two", "新内容"));
  });

  it("goes out again when the member brings back what the team deleted", async t => {
    const { team, bob } = await justPulled(t);
    eventsOf(bob, Object.keys(CHANGE));
    await team.clock.advance(500);
    bob.write(GONE, "back again\n");
    await team.clock.advance(3600);
    assert.equal(team.lab.remoteText(GONE), "back again\n");
  });

  it("is an edit also when the member's save and Git's own write arrive as one report", async t => {
    const { team, bob } = await justPulled(t);
    bob.edit(NOTE, text => text.replace("two", "two by bob"));
    await team.clock.advance(3600);
    assert.equal(team.lab.remoteText(NOTE), CHANGE[NOTE].replace("two", "two by bob"));
  });
});
