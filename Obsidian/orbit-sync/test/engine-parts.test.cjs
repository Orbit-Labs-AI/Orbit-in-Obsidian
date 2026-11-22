"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { SyncEngine } = require("../src/engine");
const { PresenceBoard } = require("../src/presence");
const { fakeClock, scratchRepos, engineFor } = require("./engine-helpers.cjs");

const sha = index => index.toString(16).padStart(40, "0");

function blobGit(sizes) {
  const batches = [];
  const run = async (args, options = {}) => {
    const asked = String(options.input || "").split("\n").filter(Boolean);
    if (args[0] === "cat-file" && args[1] === "--batch-check") return { code: 0, stdout: Buffer.from(asked.map(item => (sizes.has(item) ? `${item} blob ${sizes.get(item)}` : `${item} missing`)).join("\n") + "\n"), stderr: "" };
    if (args[0] === "cat-file" && args[1] === "--batch") {
      batches.push(asked);
      const parts = asked.flatMap(item => [Buffer.from(`${item} blob ${sizes.get(item)}\n`), Buffer.alloc(sizes.get(item), 0x61), Buffer.from("\n")]);
      return { code: 0, stdout: Buffer.concat(parts), stderr: "" };
    }
    throw new Error(`unexpected ${args.join(" ")}`);
  };
  return { git: { run }, batches };
}

test("conflicted blobs are read in batches bounded by their bytes, and a blob over the size limit is never read whole", async () => {
  const sizes = new Map([[sha(1), 90], [sha(2), 90], [sha(3), 90], [sha(4), 90], [sha(5), 90], [sha(6), 90], [sha(7), 150]]);
  const { git, batches } = blobGit(sizes);
  const engine = new SyncEngine({ git, fs: fs.promises, root: os.tmpdir(), clock: fakeClock(), settings: { maxBytes: 100, blobBatchBytes: 250 } });
  const blobs = await engine.readBlobs([...sizes.keys(), sha(8)]);
  assert.deepEqual([...blobs.keys()].sort(), [1, 2, 3, 4, 5, 6].map(sha));
  assert.equal(blobs.get(sha(3)).length, 90);
  assert.ok(batches.every(batch => batch.reduce((sum, item) => sum + sizes.get(item), 0) <= 250), JSON.stringify(batches));
  assert.equal(batches.flat().includes(sha(7)), false);
  assert.equal(batches.length, 3);
});

test("a clean-up that removes a kept folder forgets the copies it held, so the next protection of the same text keeps it again", async () => {
  const gitDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-sync-kept-"));
  try {
    const clock = fakeClock(Date.parse("2026-11-22T00:00:00Z"));
    const engine = new SyncEngine({ git: { running: async () => false }, fs: fs.promises, root: path.dirname(gitDir), clock });
    engine.gitDir = gitDir;
    const old = "2026-09-01T00-00-00.000Z", recent = "2026-11-21T00-00-00.000Z";
    for (const name of [old, recent]) { fs.mkdirSync(path.join(gitDir, "orbit-sync", "kept", name, "notes"), { recursive: true }); fs.writeFileSync(path.join(gitDir, "orbit-sync", "kept", name, "notes", "p.md"), "kept\n"); }
    engine.keptHash = new Map([["notes/p.md", { sha: "a".repeat(40), folder: `.git/orbit-sync/kept/${old}` }], ["notes/q.md", { sha: "b".repeat(40), folder: `.git/orbit-sync/kept/${recent}` }]]);
    const items = await engine.cleanupLocal({ dryRun: false });
    assert.deepEqual(items.map(item => [item.kind, item.path]), [["kept", `.git/orbit-sync/kept/${old}`]]);
    assert.equal(fs.existsSync(path.join(gitDir, "orbit-sync", "kept", old)), false);
    assert.deepEqual([...engine.keptHash.keys()], ["notes/q.md"]);
  } finally { fs.rmSync(gitDir, { recursive: true, force: true }); }
});

test("presence forgets which notes others changed once that is older than the hot window", () => {
  const board = new PresenceBoard(), now = Date.parse("2026-11-22T00:00:00Z");
  const commits = Array.from({ length: 3000 }, (_, index) => ({ sha: sha(index), email: "maint@users.noreply.github.com", name: "maint", at: now, sessions: [], paths: [`notes/${index}.md`] }));
  board.ingest(commits, { login: () => "maint", now });
  assert.equal(board.touched.size, 3000);
  assert.equal(board.hot("notes/7.md", now + 60000), true);
  board.ingest([{ sha: sha(9999), email: "maint@users.noreply.github.com", name: "maint", at: now + 6 * 60000, sessions: [], paths: ["notes/new.md"] }], { login: () => "maint", now: now + 6 * 60000 });
  assert.deepEqual([...board.touched.keys()], ["notes/new.md"]);
  assert.equal(board.hot("notes/7.md", now + 6 * 60000), false);
});

test("a file set aside for a pull is looked up in HEAD's cached file list, without another ls-tree", async () => {
  const s = scratchRepos();
  try {
    const calls = [];
    const bob = engineFor(s, s.bob, { calls });
    await bob.cycle("manual");
    s.write(s.bob, ".scratch/notes.txt", "bob's own\n");
    bob.touch(".scratch/notes.txt");
    s.commitAs(s.maint, "a hidden folder by hand", { ".scratch/notes.txt": "the team's\n" });
    calls.length = 0;
    await bob.cycle("change");
    assert.equal(bob.status().state, "synced");
    assert.equal(s.read(s.bob, ".scratch/notes.txt"), "the team's\n");
    assert.equal(bob.status().setAside.length, 1);
    assert.equal(s.read(s.bob, bob.status().setAside[0].copy), "bob's own\n");
    assert.deepEqual(calls.filter(args => args[0] === "ls-tree" && args.includes("--")), []);
  } finally { s.cleanup(); }
});
