import { describe, it } from "node:test";
import assert from "node:assert/strict";

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { createTeam } from "../../orbit-testkit/devices.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";
import { GitRecords } from "../src/git-records.js";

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

  it("what nothing else could tell again is kept twice: the copy takes the place of a damaged file, which stays beside it", async t => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "git-records-")), at = rel => path.join(folder, rel), logged = [];
    t.after(() => fs.rmSync(folder, { recursive: true }));
    let now = 0;
    const records = new GitRecords({ fs: fs.promises, at, now: () => (now += 1000), log: (level, name) => logged.push(name) });
    for (const rel of ["pull", "held-merges", "half-moves"].map(name => `orbit-sync/${name}.json`)) {
      await records.write(rel, { of: rel });
      for (const damaged of ["", "\0".repeat(40), "{\"of\":"]) {
        fs.writeFileSync(at(rel), damaged);
        assert.deepEqual([await records.open(rel), JSON.parse(fs.readFileSync(at(rel), "utf8"))], [{ value: { of: rel } }, { of: rel }]);
      }
      for (const name of [rel, `${rel}.copy`]) fs.writeFileSync(at(name), "{");
      assert.equal((await records.open(rel)).value, null);
      await records.write(rel, { of: rel });
      await records.remove(rel);
      assert.deepEqual([await records.read(rel), fs.existsSync(at(`${rel}.copy`))], [{ missing: true }, false]);
    }
    assert.deepEqual([logged.length, new Set(logged)], [12, new Set(["sync.record-set-aside"])]);
    await records.write("orbit-sync/maintenance.json", { at: 1 });
    assert.equal(fs.existsSync(at("orbit-sync/maintenance.json.copy")), false, "what can be made again is not");
  });

  describe("is known at every moment while the copy takes the place of a damaged file", () => {
    const RECORD = "orbit-sync/pull.json", value = { of: RECORD }, files = { [RECORD]: "{", [`${RECORD}.copy`]: JSON.stringify(value) };
    const ways = { read: async records => { const { failed, ...found } = await records.read(RECORD); return failed ? failed.code : found; }, open: records => records.open(RECORD).catch(err => err.code) };

    for (const [way, ask] of Object.entries(ways)) {
      const look = ({ source, disk, time }) => { const { GitRecords } = source("orbit-sync/src/git-records.js"); return ask(new GitRecords({ fs: disk.fs.promises, at: rel => disk.at(rel), now: time.now, log() {} })); };

      it(`also when Obsidian ends in between (${way})`, () => everyCrash({ files, run: look, check: async world => assert.deepEqual(await look(world), { value }) }));

      it(`also when the disk refuses one step: then whoever asks waits and asks again (${way})`, async () => {
        const whole = createProgram({ files });
        assert.deepEqual(await whole.clock.until(look(whole)), { value });
        for (const code of ["ENOSPC", "EBUSY"]) for (const [step, { op, label }] of [...whole.disk.log].entries()) {
          const program = createProgram({ files });
          program.disk.faults.fail("*", { nth: step + 1, times: op === "readFile" ? 2 : 1, code });
          const first = await program.clock.until(look(program));
          program.disk.faults.clear();
          assert.ok(first === code || first.value?.of === RECORD, `${code} at ${label}: ${JSON.stringify(first)}`);
          assert.deepEqual(await program.clock.until(look(program)), { value }, `${code} at ${label}`);
        }
      });
    }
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
