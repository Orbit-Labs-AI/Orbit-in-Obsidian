import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { createTeam } from "../../orbit-testkit/devices.mjs";

const NOTE = "notes/a.md", OLD = "one\ntwo\n", NEXT = "one\ntwo by bob\nthree by the team\n";
const bytes = text => Buffer.from(text, "utf8");
const scratch = device => (device.disk.exists(".git/orbit-sync/landing") ? device.disk.paths(".git/orbit-sync/landing") : []);

async function oneDevice(t, hooks = {}) {
  const team = await createTeam(t, { devices: ["bob"], files: { "README.md": "init\n", [NOTE]: OLD }, hooks }), bob = team.device("bob");
  await bob.sync();
  return { team, bob, clock: team.clock, gate: bob.gate, restart: () => bob.restart(), dispose: () => team.dispose() };
}
const replace = ({ team, bob }, was = OLD, next = NEXT, options = {}) => team.clock.until(bob.engine.replaceText(NOTE, was === null ? null : bytes(was), next === null ? null : bytes(next), options));
const modeOf = (bob, name = NOTE) => fs.statSync(bob.disk.at(name)).mode & 0o777;

describe("a note into which Orbit Sync writes a merged text", () => {
  it("holds the whole new text, keeps its permissions, and is flushed to the disk before it takes the place of the old one", async t => {
    const device = await oneDevice(t), { bob } = device;
    fs.chmodSync(bob.disk.at(NOTE), 0o600);
    const from = bob.disk.log.length;
    assert.equal(await replace(device), true);
    assert.equal(bob.text(NOTE), NEXT);
    assert.equal(modeOf(bob), 0o600);
    const steps = bob.disk.log.slice(from).map(entry => [entry.op, entry.to ?? entry.path]);
    const at = (op, path) => steps.findIndex(([name, target]) => name === op && target.includes(path));
    assert.ok(at("handle.sync", "landing/fresh") >= 0 && at("handle.sync", "landing/fresh") < at("link", NOTE), JSON.stringify(steps));
    assert.deepEqual(scratch(bob), []);
  });

  it("is left alone when it no longer holds the text that was merged, or is gone", async t => {
    const device = await oneDevice(t), { bob } = device;
    bob.disk.outside.write(NOTE, "typed meanwhile\n");
    assert.equal(await replace(device), false);
    assert.equal(bob.text(NOTE), "typed meanwhile\n");
    bob.disk.outside.remove(NOTE);
    assert.equal(await replace(device), false);
    assert.equal(bob.text(NOTE), null);
    assert.deepEqual(scratch(bob), []);
  });

  it("is not written anew when somebody deletes it a moment before", async t => {
    const device = await oneDevice(t), { bob } = device;
    bob.faults.before("rename", { path: NOTE }, () => bob.disk.outside.remove(NOTE));
    assert.equal(await replace(device), false);
    assert.equal(bob.text(NOTE), null);
    assert.deepEqual(scratch(bob), []);
  });

  it("comes back where nothing is, never over a file that is there again", async t => {
    const device = await oneDevice(t), { bob } = device;
    assert.equal(await replace(device, null), false);
    assert.equal(bob.text(NOTE), OLD);
    bob.disk.outside.remove("notes");
    assert.equal(await replace(device, null), true);
    assert.equal(bob.text(NOTE), NEXT);
  });

  it("goes away together with the folders it leaves empty, unless it holds something else", async t => {
    const device = await oneDevice(t), { bob } = device;
    assert.equal(await replace(device, "another text\n", null), false);
    assert.equal(bob.text(NOTE), OLD);
    assert.equal(await replace(device, OLD, null), true);
    assert.equal(bob.disk.exists("notes"), false);
  });

  it("does not come back when the disk refuses for a moment to remove what was taken away", async t => {
    const device = await oneDevice(t), { team, bob } = device;
    bob.faults.fail("unlink", { path: /landing\/taken/, code: "EBUSY" });
    assert.equal(await replace(device, OLD, null), true);
    await bob.sync();
    await bob.sync();
    assert.deepEqual([bob.text(NOTE), team.lab.remoteText(NOTE), bob.status().state, bob.status().accessNotes], [null, null, "synced", []]);
    assert.deepEqual(scratch(bob), []);
  });

  it("can be kept itself instead of a copy, so that a program which still has it open goes on writing into the kept file", async t => {
    const device = await oneDevice(t), { bob } = device, KEPT = ".git/orbit-sync/kept/now/notes/a.md";
    bob.disk.outside.write(KEPT, "an earlier copy\n");
    const open = fs.openSync(bob.disk.at(NOTE), "a");
    try {
      assert.equal(await replace(device, OLD, NEXT, { kept: bob.disk.at(KEPT) }), true);
      fs.writeSync(open, "written late\n");
    } finally { fs.closeSync(open); }
    assert.deepEqual([bob.text(NOTE), bob.text(KEPT)], [NEXT, `${OLD}written late\n`]);
    bob.disk.outside.write(NOTE, "newer\n");
    assert.equal(await replace(device, NEXT, OLD, { kept: bob.disk.at(KEPT) }), false);
    assert.deepEqual([bob.text(NOTE), bob.text(KEPT)], ["newer\n", `${OLD}written late\n`], "what is not replaced is not kept either");
  });

  it("can be told to be a program or not, whatever it was", async t => {
    const device = await oneDevice(t), { bob } = device, plain = modeOf(bob);
    assert.equal(await replace(device, OLD, NEXT, { mode: "100755" }), true);
    assert.equal(modeOf(bob), plain | ((plain >> 2) & 0o111));
    assert.equal(await replace(device, NEXT, OLD), true);
    assert.equal(modeOf(bob), plain | ((plain >> 2) & 0o111), "without a word it stays what it was");
    assert.equal(await replace(device, OLD, NEXT, { mode: "100644" }), true);
    assert.equal(modeOf(bob), plain);
  });

  it("keeps the old text when the disk is full, and says so", async t => {
    const device = await oneDevice(t), { bob } = device;
    bob.faults.tear("writeFile", { path: /landing\/fresh/, keep: 5, code: "ENOSPC" });
    await assert.rejects(replace(device), { code: "ENOSPC" });
    assert.equal(bob.text(NOTE), OLD);
    assert.deepEqual(scratch(bob), []);
  });

  it("is whole wherever Obsidian ends meanwhile, once the next sync has begun", async () => {
    const { points } = await everyCrash({
      start: () => oneDevice(null),
      run: replace,
      check: async ({ team, bob }) => {
        await bob.sync("startup");
        assert.ok([OLD, NEXT].includes(bob.text(NOTE)), `neither the old nor the new text: ${bob.text(NOTE)}`);
        assert.equal(team.lab.remoteText(NOTE), bob.text(NOTE));
        assert.deepEqual(scratch(bob), []);
        assert.deepEqual(bob.status().accessNotes, []);
      },
    });
    assert.ok(points > 8, `${points} points`);
  });

  it("gives up its place to a newer file that was saved while Obsidian was closed, and the older text is kept and named", async t => {
    const { bob } = await oneDevice(t);
    bob.disk.outside.write(`.git/orbit-sync/landing/taken/1/${NOTE}`, "the older text\n");
    bob.disk.outside.write(NOTE, "the newer text\n");
    await bob.sync("startup");
    assert.equal(bob.text(NOTE), "the newer text\n");
    const [note] = bob.status().accessNotes;
    assert.deepEqual([note.path, note.kind], [NOTE, "kept"]);
    assert.equal(bob.text(`${note.kept}/${NOTE}`.replace("//", "/")), "the older text\n");
    assert.deepEqual(scratch(bob), []);
  });
});
