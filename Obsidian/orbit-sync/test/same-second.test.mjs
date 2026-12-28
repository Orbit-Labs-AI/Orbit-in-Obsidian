import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { createTeam } from "../../orbit-testkit/devices.mjs";

const NOTE = "note.md", A = "bob works on still\n", B = "the folder is back\n";

async function cached(t, exact = false, note = NOTE) {
  const team = await createTeam(t, { devices: ["bob"], files: { [note]: A } }), bob = team.device("bob");
  const stamp = () => {
    const s = fs.statSync(path.join(bob.folder, note), { bigint: true });
    return [s.mtimeNs, s.ctimeNs, s.size].map(String);
  };
  const copies = () => [bob.text(note), bob.git("show", `:${note}`), bob.git("show", `HEAD:${note}`), team.lab.remoteText(note)];
  const check = reason => {
    assert.deepEqual(copies(), [B, B, B, B], `file, index, HEAD and remote after ${reason}`);
    assert.equal(bob.engine.delivery(note), "pushed");
    assert.equal(bob.status().state, "synced", bob.status().detail);
  };
  const options = exact ? { mtimeMs: team.clock.now() } : {};
  if (exact) bob.git("config", "core.trustctime", "false");
  bob.disk.outside.write(note, A, options);
  await team.clock.until(bob.engine.start());
  assert.deepEqual(copies(), [A, A, A, A]);
  const before = stamp(), index = bob.git("ls-files", "--debug", "--", note);
  assert.match(index, new RegExp(`mtime: ${before[0].slice(0, -9)}:`));
  bob.disk.outside.write(note, B, options);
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

  for (const locked of ["shut", NOTE]) {
    it(`names a locked ${locked === NOTE ? "file" : "folder's note"}, sends other edits and retries without another notification`, { skip: process.platform === "win32" || process.getuid() === 0 }, async t => {
      const note = locked === NOTE ? NOTE : `shut/${NOTE}`;
      const { team, bob, check } = await cached(t, true, note);
      const file = path.join(bob.folder, locked), mode = fs.statSync(file).mode;
      if (locked === NOTE) bob.engine.touch(note);
      bob.write("other.md", "send now\n");
      fs.chmodSync(file, 0);
      try {
        assert.throws(() => fs.readFileSync(path.join(bob.folder, note)), { code: "EACCES" });
        const status = await bob.sync("change");
        assert.equal(status.state, "synced", status.detail);
        assert.deepEqual(status.skipped.map(i => i.path), [note]);
        assert.match(status.skipped[0].reason, /cannot be read/);
        assert.equal(bob.engine.delivery(note), "local");
        assert.deepEqual([team.lab.remoteText(note), team.lab.remoteText("other.md")], [A, "send now\n"]);
      } finally { fs.chmodSync(file, mode); }
      await bob.sync("timer");
      assert.deepEqual(bob.status().skipped, []);
      check("read access returns");
    });
  }

  it("keeps Git comparisons batched when one of many filtered files cannot be opened", { skip: process.platform === "win32" || process.getuid() === 0 }, async t => {
    const notes = Array.from({ length: 12 }, (_, i) => `page-${i}.md`);
    const files = { ".gitattributes": "*.md text eol=crlf\n", ...Object.fromEntries(notes.map(p => [p, A])) };
    const team = await createTeam(t, { devices: ["bob"], files }), bob = team.device("bob");
    bob.git("config", "core.trustctime", "false");
    for (const p of notes) bob.disk.outside.write(p, A.replace("\n", "\r\n"));
    await bob.sync();
    assert.equal(bob.git("status", "--porcelain=v1", "-z"), "");
    const start = bob.gate.log.length;
    for (const p of notes) bob.engine.touch(p);
    const file = path.join(bob.folder, notes[0]), mode = fs.statSync(file).mode;
    fs.chmodSync(file, 0);
    try {
      await bob.sync("change");
      const hashes = bob.gate.log.slice(start).filter(e => e.op === "git hash-object");
      assert.ok(hashes.length > 0 && hashes.length <= 2, `started ${hashes.length} hash-object processes`);
      assert.deepEqual(bob.status().skipped.map(i => i.path), [notes[0]]);
      assert.equal(bob.engine.delivery(notes.at(-1)), "pushed");
    } finally { fs.chmodSync(file, mode); }
  });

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

  for (const raw of [false, true]) {
    it(`waits for an edit reported during push by ${raw ? "only the raw watcher" : "the editor"}`, async t => {
      const team = await createTeam(t, { devices: ["bob"], files: { [NOTE]: "start\n" } }), bob = team.device("bob");
      await bob.sync();
      bob.write(NOTE, A);
      bob.faults.before("git push", {}, () => {
        if (!raw) return bob.write(NOTE, B);
        bob.disk.outside.write(NOTE, B);
        bob.engine.markDirty(NOTE);
      });
      await bob.sync("change");
      assert.equal(team.lab.remoteText(NOTE), A);
      assert.equal(bob.engine.delivery(NOTE), "local");
      assert.equal(bob.status().state, "waiting");
      await bob.sync(raw ? "timer" : "manual");
      assert.equal(team.lab.remoteText(NOTE), B);
      assert.equal(bob.engine.delivery(NOTE), "pushed");
      assert.equal(bob.status().state, "synced");
    });
  }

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
