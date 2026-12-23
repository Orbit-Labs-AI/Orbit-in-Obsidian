import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTeam } from "../../orbit-testkit/devices.mjs";
import { SyncPlugin, makeApp } from "./shell-host.mjs";

const PAGE = "notes/plan.md", OLD = "The plan.\n", NEXT = "The plan, approved.\n", LOCK = ".git/orbit-sync.lock", PAUSE = ".git/orbit-sync.pause", TAKEN = ".git/orbit-sync/landing/taken";
const manifest = { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync", version: "test" };

async function endsWhileThePageIsAway(t) {
  const team = await createTeam(t, { devices: ["bob"], files: { "README.md": "init\n", [PAGE]: OLD } }), bob = team.device("bob");
  await bob.sync();
  team.lab.push("maint", { [PAGE]: NEXT });
  bob.gate.cutWith(entry => (entry.op === "rename" && entry.path === PAGE ? "after" : null));
  const ended = new Promise(resolve => bob.gate.program.endings.add(resolve));
  void bob.engine.cycle("timer");
  await team.clock.until(ended);
  bob.gate.cutWith(null);
  bob.restart();
  assert.deepEqual([bob.text(PAGE), bob.disk.exists(LOCK)], [null, true]);
  return bob;
}

async function loadedPlugin(t, bob, local = { enabled: true }) {
  const app = makeApp();
  app.vault.adapter.getBasePath = () => bob.folder;
  app.files.set(`${manifest.dir}/device.json`, JSON.stringify(local));
  const plugin = Object.assign(new SyncPlugin(app, manifest), { restartEngine: async () => {} });
  t.after(() => plugin.unloadAll());
  await plugin.onload();
}

describe("a page that a pull had just taken away when Obsidian ended", () => {
  for (const [when, prepare, local] of [
    ["while sync is on", () => {}],
    ["while the member has paused sync", bob => bob.disk.outside.write(PAUSE, `${JSON.stringify({ until: 0, by: "bob", at: 1 })}\n`)],
    ["while sync is off on this device", () => {}, { enabled: false }],
  ]) {
    it(`is back once Orbit Sync has loaded, before Obsidian lists the vault and opens its tabs, ${when}`, async t => {
      const bob = await endsWhileThePageIsAway(t);
      prepare(bob);
      await loadedPlugin(t, bob, local);
      assert.deepEqual([bob.text(PAGE), bob.disk.paths(TAKEN), bob.disk.exists(LOCK)], [OLD, [], false]);
      if (bob.disk.exists(PAUSE)) bob.disk.outside.remove(PAUSE);
      await bob.sync("startup");
      assert.deepEqual([bob.text(PAGE), bob.status().state, bob.disk.exists(".git/orbit-sync/landing")], [NEXT, "synced", false]);
    });
  }

  for (const paused of [false, true]) {
    it(`takes what the member types in it before the first sync, and the team's change is joined with it${paused ? ", also after a pause" : ""}`, async t => {
      const typed = `${OLD}\n\nA line of Bob's.\n`, bob = await endsWhileThePageIsAway(t);
      if (paused) bob.disk.outside.write(PAUSE, `${JSON.stringify({ until: 0, by: "bob", at: 1 })}\n`);
      await loadedPlugin(t, bob);
      assert.equal(bob.text(PAGE), OLD);
      bob.write(PAGE, typed);
      if (paused) {
        await bob.sync("startup");
        assert.equal(bob.text(PAGE), typed);
        bob.disk.outside.remove(PAUSE);
      }
      for (const reason of ["startup", "timer"]) await bob.sync(reason);
      assert.deepEqual([bob.text(PAGE), bob.git("show", `@{upstream}:${PAGE}`), bob.status().state], [typed.replace(OLD, NEXT), typed.replace(OLD, NEXT), "synced"]);
    });
  }

  it("does not take the place of what somebody has written there since: the sync decides about it", async t => {
    const bob = await endsWhileThePageIsAway(t);
    bob.disk.outside.write(PAGE, "Another plan.\n");
    await loadedPlugin(t, bob);
    assert.deepEqual([bob.text(PAGE), bob.disk.paths(TAKEN).length], ["Another plan.\n", 1]);
    await bob.sync("startup");
    assert.match(bob.text(PAGE), /Another plan\./);
    assert.deepEqual(bob.disk.paths(".git/orbit-sync/kept").map(name => bob.text(name)), [OLD]);
  });

  it("is left to a second Obsidian that is still at work in this vault", async t => {
    const bob = await endsWhileThePageIsAway(t);
    bob.disk.outside.write(LOCK, JSON.stringify({ pid: process.ppid, token: "the other one" }));
    await loadedPlugin(t, bob);
    assert.deepEqual([bob.text(PAGE), bob.disk.paths(TAKEN).length, bob.disk.exists(LOCK)], [null, 1, true]);
  });
});
