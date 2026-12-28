import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { createTeam } from "../../orbit-testkit/devices.mjs";

const NOTE = "note.md", A = "bob works on still\n", B = "the folder is back\n";

async function cached(t, exact = false) {
  const team = await createTeam(t, { devices: ["bob"], files: { [NOTE]: A } }), bob = team.device("bob");
  const stamp = () => {
    const s = fs.statSync(path.join(bob.folder, NOTE), { bigint: true });
    return [s.mtimeNs, s.ctimeNs, s.size].map(String);
  };
  const copies = () => [bob.text(NOTE), bob.git("show", `:${NOTE}`), bob.git("show", `HEAD:${NOTE}`), team.lab.remoteText(NOTE)];
  const check = reason => {
    assert.deepEqual(copies(), [B, B, B, B], `file, index, HEAD and remote after ${reason}`);
    assert.equal(bob.engine.delivery(NOTE), "pushed");
    assert.equal(bob.status().state, "synced", bob.status().detail);
  };
  const options = exact ? { mtimeMs: team.clock.now() } : {};
  if (exact) bob.git("config", "core.trustctime", "false");
  bob.disk.outside.write(NOTE, A, options);
  await team.clock.until(bob.engine.start());
  assert.deepEqual(copies(), [A, A, A, A]);
  const before = stamp(), index = bob.git("ls-files", "--debug", "--", NOTE);
  assert.match(index, new RegExp(`mtime: ${before[0].slice(0, -9)}:`));
  bob.disk.outside.write(NOTE, B, options);
  const after = stamp();
  assert.deepEqual([before[0].slice(0, -9), before[2]], [after[0].slice(0, -9), after[2]]);
  t.diagnostic(JSON.stringify({ before, after, index }));
  return { team, bob, check };
}

describe("a same-length save with a preserved modification time", () => {
  for (const empty of [true, false]) {
    it(`shares the saved bytes on the edit timer and keeps them on manual sync with ${empty ? "an empty candidate list" : "real Git status"}`, async t => {
      const { team, bob, check } = await cached(t);
      const { git } = bob.engine, { text } = git;
      const listings = [];
      git.text = async (args, opts) => {
        if (args[0] !== "status") return text(args, opts);
        const result = empty ? "" : await text(args, opts);
        listings.push(result);
        return result;
      };
      bob.engine.touch(NOTE);
      await team.clock.advance(3100);
      assert.equal(bob.status().lastCycle.reason, "change");
      assert.equal(listings.length, 1);
      t.diagnostic(JSON.stringify({ listings }));
      check("the automatic sync");
      await team.clock.until(bob.engine.sync("manual"));
      check("manual sync");
    });
  }

  for (const reason of ["startup", "manual"]) {
    it(`finds an unreported save on ${reason} even when Git trusts the cached whole second`, async t => {
      const { bob, check } = await cached(t, true);
      if (reason === "startup") bob.restart();
      assert.equal(bob.git("status", "--porcelain=v1", "-z"), "");
      await bob.sync(reason);
      check(reason);
    });
  }

  it("waits for a hidden edit that the editor is still writing and sends it once the editor finishes", async t => {
    const { team, bob, check } = await cached(t, true);
    let writing = true;
    bob.engine.hooks.notes = { composing: () => [], paths: () => [], isHalfWritten: p => writing && p === NOTE };
    bob.engine.touch(NOTE);
    await team.clock.advance(3100);
    assert.equal(team.lab.remoteText(NOTE), A);
    assert.equal(bob.engine.delivery(NOTE), "local");
    assert.equal(bob.status().state, "waiting");
    writing = false;
    await team.clock.until(bob.engine.sync("manual"));
    check("the editor finishes");
  });

  it("checks a raw watcher report against a compressed index even when another file is listed", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: { [NOTE]: A, "other.md": "old\n" } }), bob = team.device("bob");
    await bob.sync();
    bob.git("update-index", "--index-version", "4");
    bob.disk.outside.write(NOTE, B);
    bob.engine.markDirty(NOTE);
    bob.write("other.md", "changed\n");
    const { git } = bob.engine, { text } = git;
    git.text = (args, opts) => args[0] === "status" ? " M other.md\0" : text(args, opts);
    await bob.sync("change");
    assert.deepEqual([team.lab.remoteText(NOTE), team.lab.remoteText("other.md")], [B, "changed\n"]);
  });

  it("recognizes the same indexed text with Windows line ends without another commit", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: { [NOTE]: A, ".gitattributes": "*.md text eol=crlf\n" } }), bob = team.device("bob");
    await bob.sync();
    const before = bob.head();
    bob.write(NOTE, A.replace("\n", "\r\n"));
    await bob.sync("change");
    assert.equal(bob.head(), before);
    assert.equal(bob.engine.delivery(NOTE), "pushed");
    assert.equal(bob.status().state, "synced");
  });

  it("does not announce success over an edit saved after the commit", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: { [NOTE]: "start\n" } }), bob = team.device("bob");
    await bob.sync();
    bob.write(NOTE, A);
    bob.faults.before("git push", {}, () => bob.write(NOTE, B));
    await bob.sync("change");
    assert.equal(team.lab.remoteText(NOTE), A);
    assert.equal(bob.engine.delivery(NOTE), "local");
    assert.equal(bob.status().state, "waiting");
    await bob.sync("manual");
    assert.equal(team.lab.remoteText(NOTE), B);
    assert.equal(bob.engine.delivery(NOTE), "pushed");
    assert.equal(bob.status().state, "synced");
  });

  it("sends a same-length preserved-time edit over a staged version while keeping unrelated files and other staged edits intact", async t => {
    const team = await createTeam(t, { devices: ["bob"], files: { [NOTE]: "original version 0\n", "unrelated.md": "stay\n", "staged.md": "v0\n" } }), bob = team.device("bob");
    bob.git("config", "core.trustctime", "false");
    await bob.sync();
    bob.disk.outside.write("staged.md", "v1 staged\n");
    bob.git("add", "staged.md");
    const options = { mtimeMs: team.clock.now() };
    bob.disk.outside.write(NOTE, A, options);
    bob.git("add", NOTE);
    bob.disk.outside.write(NOTE, B, options);
    assert.equal(bob.git("status", "--porcelain=v1", "-z"), `M  ${NOTE}\0M  staged.md\0`);
    await bob.sync("manual");
    assert.deepEqual([bob.text(NOTE), bob.git("show", `:${NOTE}`), bob.git("show", `HEAD:${NOTE}`), team.lab.remoteText(NOTE)], [B, B, B, B]);
    assert.deepEqual([bob.text("staged.md"), bob.git("show", "HEAD:staged.md"), team.lab.remoteText("staged.md")], ["v1 staged\n", "v1 staged\n", "v1 staged\n"]);
    assert.deepEqual([bob.text("unrelated.md"), team.lab.remoteText("unrelated.md")], ["stay\n", "stay\n"]);
    assert.equal(bob.engine.delivery(NOTE), "pushed");
    assert.equal(bob.status().state, "synced");
  });
});
