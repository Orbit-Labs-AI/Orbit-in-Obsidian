import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { createTeam } from "../../orbit-testkit/devices.mjs";

const PHASES = new Set(["commit", "access", "protect"]), MOST_MOMENTS = 24;
const SOURCE = "公开/原文.md", DEST = "公开/改名.md";
const plain = "请读 [[原文]]。\n", linked = "请读 [[改名]]。\n", mixed = `${linked}这段本地批注未获授权。\n`;
const guard = { rules: { "规则/": { owners: ["maint"], editors: [] } }, admins: ["maint"], actor: "bob", key: "1" };
const numbered = (name, content) => Object.fromEntries(Array.from({ length: MOST_MOMENTS }, (_, n) => [name(n + 1), content]));

async function atEveryCommand(bob, { edit, meanwhile, check }) {
  for (let moment = 1; ; moment++) {
    assert.ok(moment <= MOST_MOMENTS, "the commit step runs more Git commands than this test prepares files for");
    let command = "";
    bob.faults.before(name => name.startsWith("git ") && PHASES.has(bob.engine.phase), { nth: moment }, entry => { command = entry.op; meanwhile(moment); });
    edit(moment);
    await bob.sync("change");
    bob.faults.clear();
    await check(moment, `before command ${moment}, ${command || "none"}`, Boolean(command));
    if (!command) return moment - 1;
  }
}

describe("what Orbit Sync commits is byte for byte what it checked", () => {
  for (const staged of [false, true]) {
    it(`a link update that the member may make carries no other words that are ${staged ? "saved and staged" : "saved"} while Sync commits`, async t => {
      const page = n => `规则/链接页 ${n}.md`;
      const team = await createTeam(t, { devices: ["bob"], files: { [SOURCE]: "说明\n", ...numbered(page, plain) }, hooks: { access: () => guard } }), bob = team.device("bob");
      await bob.sync();
      bob.engine.noteRenames([[SOURCE, DEST]]);
      bob.rename(SOURCE, DEST);
      await bob.sync();
      assert.equal(team.lab.remoteText(DEST), "说明\n");
      const commands = await atEveryCommand(bob, {
        edit: n => bob.write(page(n), linked),
        meanwhile: n => { bob.write(page(n), mixed); if (staged) bob.git("add", "--", page(n)); },
        check: async (n, when, late) => {
          assert.doesNotMatch(team.lab.remoteText(page(n)), /未获授权/, when);
          await bob.sync("manual");
          assert.doesNotMatch(team.lab.remoteText(page(n)), /未获授权/, `${when}, one sync later`);
          assert.equal(bob.text(page(n)), late ? mixed : linked, when);
          assert.equal(bob.status().heldAccess.some(item => item.path === page(n)), late, when);
          if (!late) assert.equal(team.lab.remoteText(page(n)), linked);
          bob.write(page(n), team.lab.remoteText(page(n)));
          await bob.sync("manual");
        },
      });
      assert.ok(commands > 5, `the commit step ran ${commands} Git commands`);
      team.noTemporaryIndexes();
    });
  }

  it("a file that grows past the size limit while Sync commits stays on the device", async t => {
    const file = n => `media/clip ${n}.bin`, limit = 100;
    const team = await createTeam(t, { devices: ["bob"], settings: { maxBytes: limit } }), bob = team.device("bob");
    await bob.sync();
    await atEveryCommand(bob, {
      edit: n => bob.write(file(n), "x".repeat(limit)),
      meanwhile: n => bob.write(file(n), "x".repeat(limit * 3)),
      check: async (n, when, late) => {
        const [first, second] = [team.lab.remoteText(file(n)), (await bob.sync("manual"), team.lab.remoteText(file(n)))];
        for (const text of [first, second]) assert.ok((text ?? "").length <= limit, when);
        assert.equal(bob.status().skipped.some(item => item.path === file(n)), late, when);
        fs.unlinkSync(path.join(bob.folder, file(n)));
        await bob.sync("manual");
      },
    });
  });

  it("a file that another program locks, changed here and by the team, holds up nothing else and loses neither version", { skip: process.platform === "win32" || process.getuid() === 0 }, async t => {
    const sheet = "data/计划.xlsx", note = "note.md";
    const team = await createTeam(t, { devices: ["bob"], files: { "README.md": "init\n", [sheet]: "v0\n", [note]: "a\n" } }), bob = team.device("bob"), file = path.join(bob.folder, sheet);
    await bob.sync();
    bob.write(sheet, "bob\n");
    fs.chmodSync(file, 0o000);
    bob.faults.fail("rename", { path: sheet, times: Infinity, code: "EBUSY" });
    bob.write(note, "a\nbob\n");
    team.lab.push("maint", { [sheet]: "team\n", "README.md": "by the team\n" });
    for (const reason of ["change", "timer", "manual"]) assert.equal((await bob.sync(reason)).state, "synced", `${bob.status().message} ${bob.status().detail}`);
    assert.deepEqual([team.lab.remoteText(note), team.lab.remoteText(sheet), bob.text("README.md")], ["a\nbob\n", "team\n", "by the team\n"]);
    assert.ok(bob.status().skipped.some(item => item.path === sheet));
    bob.faults.clear();
    fs.chmodSync(file, 0o644);
    bob.engine.touch(sheet);
    for (const reason of ["change", "manual"]) await bob.sync(reason);
    const kept = [...bob.paths().map(name => bob.text(name)), ...team.lab.remotePaths().map(name => team.lab.remoteText(name))].join("\n");
    for (const version of ["bob", "team"]) assert.ok(kept.includes(version) || kept.includes(Buffer.from(`${version}\n`).toString("base64")), `${version}'s version of the sheet is kept`);
    assert.deepEqual(bob.status().skipped, []);
  });

  it("a note that turns into a link while Sync commits is never shared as a link", { skip: process.platform === "win32" }, async t => {
    const note = n => `notes/${n}.md`;
    const team = await createTeam(t, { devices: ["bob"], files: { "README.md": "init\n", ...numbered(note, "old\n") } }), bob = team.device("bob");
    await bob.sync();
    await atEveryCommand(bob, {
      edit: n => bob.write(note(n), "new\n"),
      meanwhile: n => { fs.unlinkSync(path.join(bob.folder, note(n))); fs.symlinkSync("../README.md", path.join(bob.folder, note(n))); },
      check: async (n, when) => {
        for (const reason of ["now", "one sync later"]) {
          assert.match(team.lab.git(team.lab.remote, "ls-tree", "collab", "--", note(n)), /^100644 blob/, `${when}, ${reason}`);
          await bob.sync("manual");
        }
      },
    });
  });
});
